"""Retire the bundled npm from the selected mise-managed CI Node image."""

# The file is a standalone program that CI runs by path, not an importable package, so it has no package directory.
# ruff: noqa: INP001
# The MIT license at the repository root covers every file, so a per-file copyright notice would only repeat it.
# ruff: noqa: CPY001

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from typing import NoReturn

WRAPPERS = {
    "b5b9e4ea55578d78472243a8c65cf0d27264a226d4596ea7203379b42a167192",
    "0a6f43cb58b81269aad0d3eff77f68b5d06ea7c241c199a63bee8b0dd337effc",
}

# The number of arguments: the program and the absolute mise executable.
ARGUMENT_COUNT = 2

# The mode of the marker directory that holds the npm tree while it is retired.
PRIVATE_DIRECTORY_MODE = 0o700


def refuse(reason: str) -> NoReturn:
    """Stop the retirement with a reason, which the entry point prints."""
    raise ValueError(reason)


def selected_node(mise: str) -> tuple[str, Path]:
    """Return the exact installed Node version that mise selects for this project, and its install path."""
    # An argument list with no shell; mise is the absolute path that main checks, and the rest are literals.
    records = json.loads(subprocess.check_output([mise, "ls", "--current", "--json", "node"], text=True))  # noqa: S603
    if not isinstance(records, list) or len(records) != 1 or not isinstance(records[0], dict):
        refuse("one active Node selection required")
    record = records[0]
    version = record.get("version")
    if (
        not isinstance(version, str)
        or not re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version)
        or record.get("requested_version") != version
        or record.get("installed") is not True
        or record.get("active") is not True
    ):
        refuse("exact installed Node selection required")
    source = record.get("source")
    if not isinstance(source, dict) or source.get("type") != "mise.toml" or not isinstance(source.get("path"), str):
        refuse("project mise configuration required")
    source_path = Path(source["path"])
    if not source_path.is_absolute() or source_path.resolve() != (Path.cwd() / ".mise.toml").resolve(strict=True):
        refuse("unexpected Node selection source")
    if not isinstance(record.get("install_path"), str) or not Path(record["install_path"]).is_absolute():
        refuse("unexpected Node install path")
    return version, Path(record["install_path"])


def owned_directory(path: Path) -> None:
    """Refuse unless the path is a directory this user owns, with no group or other write bit."""
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        refuse("unsafe directory")


def repair_owned_mode(path: Path, *, directory: bool = False) -> None:
    """Remove the group and other write bits from an owned file or directory, refusing any other target."""
    info = path.lstat()
    valid_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    if not valid_type or info.st_uid != os.getuid() or (not directory and info.st_nlink != 1):
        refuse("unsafe permission repair target")
    if not info.st_mode & 0o022:
        return
    flags = os.O_RDONLY | os.O_NOFOLLOW | (os.O_DIRECTORY if directory else 0)
    fd = os.open(path, flags)
    try:
        current = os.fstat(fd)
        if (current.st_dev, current.st_ino, current.st_mode, current.st_uid) != (
            info.st_dev,
            info.st_ino,
            info.st_mode,
            info.st_uid,
        ):
            refuse("permission repair target changed")
        os.fchmod(fd, stat.S_IMODE(info.st_mode) & ~0o022)
    finally:
        os.close(fd)


def inspect_shims(data: Path, mise: str) -> list[Path]:
    """List the npm and npx shims that point at mise, refusing any other shim."""
    root = data / "shims"
    if root.is_symlink():
        refuse("unsafe shims directory")
    if not root.exists():
        return []
    owned_directory(root)
    executable = Path(mise).resolve(strict=True)
    info = executable.stat()
    if (
        not stat.S_ISREG(info.st_mode)
        or info.st_uid not in (0, os.getuid())
        or info.st_mode & 0o022
        or not os.access(executable, os.X_OK)
    ):
        refuse("unsafe mise executable")
    found: list[Path] = []
    for name in ("npm", "npx"):
        path = root / name
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISLNK(info.st_mode) or info.st_uid != os.getuid() or path.resolve(strict=True) != executable:
            refuse("unexpected mise shim")
        found.append(path)
    return found


def data_directory(home: Path) -> Path:
    """Return the resolved mise data directory, from MISE_DATA_DIR, XDG_DATA_HOME, or the home directory."""
    data = Path(
        os.environ.get("MISE_DATA_DIR") or (Path(os.environ.get("XDG_DATA_HOME") or home / ".local/share") / "mise")
    )
    if not home.is_absolute() or not data.is_absolute() or ".." in data.parts:
        refuse("invalid mise data directory")
    return data.parent.resolve(strict=True) / data.name


def verify_install(data: Path, version: str, expected: Path) -> None:
    """Refuse unless the selected Node install is owned, private to its owner, and runs the selected version."""
    current = data
    owned_directory(current)
    for part in ("installs", "node", version):
        current /= part
        if part == version:
            repair_owned_mode(current, directory=True)
        owned_directory(current)
    for part in ("bin", "lib", "lib/node_modules"):
        owned_directory(expected / part)
    node = expected / "bin/node"
    info = node.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        refuse("unsafe Node binary")
    # An argument list with no shell; the checks above verified node as owned and not writable by group or others.
    if subprocess.check_output([str(node), "--version"], text=True).strip() != "v" + version:  # noqa: S603
        refuse("unexpected Node version")


def retirement_paths(expected: Path) -> tuple[Path, Path, Path]:
    """Return the npm tree, the marker directory, and the quarantine inside the marker for one Node install."""
    package = expected / "lib/node_modules/npm"
    marker = expected / ".ci-npm-retirement-pending"
    return package, marker, marker / "npm"


def check_marker(marker: Path) -> None:
    """Refuse a marker directory that is a symlink, or whose mode or contents this script did not create."""
    if marker.is_symlink():
        refuse("unsafe marker")
    if marker.exists():
        owned_directory(marker)
        if stat.S_IMODE(marker.stat().st_mode) != PRIVATE_DIRECTORY_MODE or any(
            p.name != "npm" for p in marker.iterdir()
        ):
            refuse("unexpected marker contents")


def check_npm_tree(package: Path) -> None:
    """Refuse an npm tree that is a symlink, or whose package manifest is not the npm package."""
    if package.is_symlink():
        refuse("unsafe package")
    if package.exists():
        owned_directory(package)
        metadata = package / "package.json"
        info = metadata.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
            refuse("unexpected npm package")
        manifest = json.loads(metadata.read_text())
        if not isinstance(manifest, dict) or manifest.get("name") != "npm":
            refuse("unexpected npm package")


def check_retirement_state(package: Path, marker: Path, quarantine: Path) -> None:
    """Refuse any leftover marker, quarantine, or npm tree that this script did not create."""
    check_marker(marker)
    if quarantine.is_symlink():
        refuse("unsafe quarantine")
    if quarantine.exists():
        owned_directory(quarantine)
        if package.exists() or package.is_symlink():
            refuse("duplicate npm tree")
    check_npm_tree(package)


def collect_launchers(expected: Path) -> list[Path]:
    """Return the npm and npx launchers to remove, refusing any launcher this script does not recognise."""
    launchers: list[Path] = []
    for name in ("npm", "npx"):
        path = expected / "bin" / name
        if path.is_symlink():
            # os.readlink returns the raw link text, which Path would normalise, so the comparison keeps the raw text.
            if os.readlink(path) != "../lib/node_modules/npm/bin/" + name + "-cli.js":  # noqa: PTH115
                refuse("unexpected launcher link")
        elif path.exists():
            info = path.lstat()
            if (
                name != "npm"
                or not stat.S_ISREG(info.st_mode)
                or info.st_uid != os.getuid()
                or info.st_nlink != 1
                or hashlib.sha256(path.read_bytes()).hexdigest() not in WRAPPERS
            ):
                refuse("unexpected launcher")
            repair_owned_mode(path)
        else:
            continue
        launchers.append(path)
    return launchers


def retire(mise: str, data: Path, expected: Path, launchers: list[Path]) -> None:
    """Remove the launchers and the npm tree through a marker, then reshim and remove the npm shims."""
    package, marker, quarantine = retirement_paths(expected)
    if not shutil.rmtree.avoids_symlink_attacks:
        refuse("safe removal unavailable")
    marker.mkdir(mode=PRIVATE_DIRECTORY_MODE, exist_ok=True)
    for launcher in launchers:
        launcher.unlink()
    if package.exists():
        package.rename(quarantine)
    if quarantine.exists():
        shutil.rmtree(quarantine)
    # An argument list with no shell; mise is the absolute path that main checks, and the rest are literals.
    subprocess.run([mise, "reshim"], check=True, timeout=60)  # noqa: S603
    for shim in inspect_shims(data, mise):
        shim.unlink()
    if inspect_shims(data, mise):
        refuse("mise shims remain")
    marker.rmdir()


def main() -> None:
    """Check the selected Node install, then retire its bundled npm if anything remains to remove."""
    if len(sys.argv) != ARGUMENT_COUNT or not Path(sys.argv[1]).is_absolute():
        refuse("absolute mise executable required")
    mise = sys.argv[1]
    home = Path(os.environ["HOME"])
    data = data_directory(home)
    version, install_path = selected_node(mise)
    expected = data / "installs/node" / version
    # An argument list with no shell; mise is the absolute path that main checks, and the rest are literals.
    selected = Path(subprocess.check_output([mise, "where", "node"], text=True).strip())  # noqa: S603
    if install_path.resolve(strict=True) != expected or selected.resolve(strict=True) != expected:
        refuse("unexpected Node install path")
    verify_install(data, version, expected)
    package, marker, quarantine = retirement_paths(expected)
    check_retirement_state(package, marker, quarantine)
    shims = inspect_shims(data, mise)
    launchers = collect_launchers(expected)
    if launchers or package.exists() or marker.exists() or shims:
        retire(mise, data, expected, launchers)
    sys.stdout.write("bundled npm retired\n")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, json.JSONDecodeError) as error:
        sys.stderr.write("npm retirement refused: " + str(error) + "\n")
        sys.exit(1)
