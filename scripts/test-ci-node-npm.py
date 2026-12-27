#!/usr/bin/env python3
# Copyright (c) 2026 wahidyankf
"""Tests for retire-ci-node-npm.py, run by the Python test gate."""

from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import TYPE_CHECKING
from unittest import mock

if TYPE_CHECKING:
    from collections.abc import Iterator
    from types import ModuleType

SCRIPT = Path(__file__).with_name("retire-ci-node-npm.py")
WRAPPER_BODY = b"#!/bin/sh\necho stand-in launcher\n"
REPAIRED_MODE = 0o644


@contextlib.contextmanager
def refused() -> Iterator[None]:
    """Pass only when the block raises ValueError, which is how the helper reports a refusal."""
    try:
        yield
    except ValueError:
        return
    message = "the helper must refuse this target with a ValueError"
    raise AssertionError(message)


def load_script() -> ModuleType:
    """Import the helper as a module, so a test can call its functions and reach each refusal directly."""
    spec = importlib.util.spec_from_file_location("retire_ci_node_npm", SCRIPT)
    expect(holds=spec is not None and spec.loader is not None, message="the helper must be importable")
    module = importlib.util.module_from_spec(spec)
    # Importing must not leave a bytecode cache beside the repository's script.
    previous = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


def expect(*, holds: bool, message: str) -> None:
    """Fail the running test with the message unless holds is true; unlike assert, this check survives python -O."""
    if not holds:
        raise AssertionError(message)


class Retirement(unittest.TestCase):
    """Test the retirement helper against a temporary home that holds a pinned Node image."""

    def setUp(self) -> None:
        """Create a temporary home with a pinned Node image, a mise stand-in, and a clean environment."""
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name).resolve()
        self.version = "24.24.0"
        self.config = self.home / ".mise.toml"
        self.write(self.config, '[tools]\nnode = "' + self.version + '"\n')
        self.image = self.home / ".local/share/mise/installs/node" / self.version
        self.directory(self.image / "bin")
        self.directory(self.image / "lib/node_modules/npm")
        self.directory(self.home / ".local/share/mise")
        self.write(self.image / "lib/node_modules/npm/package.json", '{"name":"npm"}')
        self.write(self.image / "bin/node", "#!/bin/sh\necho v24.24.0\n", 0o755)
        for name in ("npm", "npx"):
            (self.image / "bin" / name).symlink_to("../lib/node_modules/npm/bin/" + name + "-cli.js")
        self.mise = self.home / "mise"
        self.write_mise()
        self.env = dict(os.environ, HOME=str(self.home), TEST_IMAGE=str(self.image), PATH="/usr/bin:/bin")
        self.env.pop("MISE_DATA_DIR", None)
        self.env.pop("XDG_DATA_HOME", None)

    def directory(self, path: Path) -> Path:
        """Create path and any missing parents, each pinned to 0755 so the process umask cannot widen them."""
        missing = []
        current = path
        while not current.exists():
            missing.append(current)
            current = current.parent
        for made in reversed(missing):
            made.mkdir()
            made.chmod(0o755)
        return path

    def write(self, path: Path, text: str, mode: int = 0o644) -> None:
        """Write a fixture file and pin its mode, so the process umask cannot widen it."""
        path.write_text(text)
        path.chmod(mode)

    def write_mise(self, reshim: str = ":") -> None:
        """Write the mise stand-in, whose reshim step runs the given shell text."""
        self.write(
            self.mise,
            '#!/bin/sh\ncase "$1" in\n'
            'ls) printf "%s\\n" "$TEST_SELECTION" ;;\n'
            'where) printf "%s\\n" "$TEST_IMAGE" ;;\n'
            "reshim) " + reshim + " ;;\n"
            "*) exit 1 ;;\nesac\n",
            0o755,
        )

    def selection(self) -> dict[str, object]:
        """Return the selection record that mise reports for the pinned Node image."""
        return {
            "version": self.version,
            "requested_version": self.version,
            "install_path": str(self.image),
            "source": {"type": "mise.toml", "path": str(self.config)},
            "installed": True,
            "active": True,
        }

    def run_script(
        self,
        selection: list[dict[str, object]] | None = None,
        script: Path = SCRIPT,
        mise: str | None = None,
    ) -> subprocess.CompletedProcess[str]:
        """Run the helper against the stand-in mise, or the given mise path, with the given selection records."""
        env = dict(self.env, TEST_SELECTION=json.dumps([self.selection()] if selection is None else selection))
        # sys.executable is the interpreter that runs this test. The list has no shell, and its paths come from this
        # test's own temporary home, so none of them is untrusted input.
        return subprocess.run(  # noqa: S603
            [sys.executable, "-I", "-B", str(script), str(self.mise) if mise is None else mise],
            cwd=self.home,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )

    def script_allowing(self, *digests: str) -> Path:
        """Copy the helper with a launcher allow-list that holds only the given digests."""
        text = SCRIPT.read_text()
        start = text.index("WRAPPERS = {")
        end = text.index("\n}\n", start) + 3
        allowed = "".join("    '" + digest + "',\n" for digest in digests)
        path = self.home / "retire-with-allow-list.py"
        path.write_text(text[:start] + "WRAPPERS = {\n" + allowed + "}\n" + text[end:])
        return path

    def test_removes_bundled_tools_and_is_idempotent(self) -> None:
        """Remove the bundled npm and npx, and leave a second run a no-op."""
        expect(
            holds=self.run_script().returncode == 0,
            message="the first run must retire the bundled tools and exit 0",
        )
        expect(holds=not ((self.image / "bin/npm").is_symlink()), message="bin/npm must be removed by the first run")
        expect(holds=not ((self.image / "bin/npx").is_symlink()), message="bin/npx must be removed by the first run")
        expect(holds=(self.image / "bin/node").is_file(), message="bin/node must survive the retirement")
        expect(
            holds=self.run_script().returncode == 0,
            message="a second run over a retired image must exit 0 as a no-op",
        )

    def test_repin_retires_only_the_selected_image(self) -> None:
        """Retire npm from the selected image only, leaving the previous pin intact."""
        old_image = self.image
        self.version = "24.99.1"
        self.image = old_image.with_name(self.version)
        shutil.copytree(old_image, self.image, symlinks=True)
        self.write(self.image / "bin/node", "#!/bin/sh\necho v" + self.version + "\n", 0o755)
        self.write(self.config, '[tools]\nnode = "' + self.version + '"\n')
        self.env["TEST_IMAGE"] = str(self.image)
        expect(holds=self.run_script().returncode == 0, message="the run for the repinned image must exit 0")
        expect(holds=not ((self.image / "bin/npm").is_symlink()), message="the selected image must lose bin/npm")
        expect(
            holds=not ((self.image / "lib/node_modules/npm").exists()),
            message="the selected image must lose its npm tree",
        )
        expect(holds=(old_image / "bin/npm").is_symlink(), message="the previous pin must keep bin/npm")
        expect(holds=(old_image / "lib/node_modules/npm").is_dir(), message="the previous pin must keep its npm tree")

    def test_selection_requires_one_exact_active_project_pin(self) -> None:
        """Refuse every selection that is not one exact, installed, active project pin."""
        selection = self.selection()
        for invalid in (
            [],
            [selection, selection],
            [dict(selection, requested_version="24")],
            [dict(selection, version="24", requested_version="24")],
            [dict(selection, installed=False)],
            [dict(selection, active=False)],
            [dict(selection, source={"type": "mise.toml", "path": str(self.home / "other.toml")})],
        ):
            with self.subTest(selection=invalid):
                expect(
                    holds=self.run_script(invalid).returncode != 0,
                    message="an invalid selection must be refused with a non-zero exit",
                )
                expect(
                    holds=(self.image / "bin/npm").is_symlink(),
                    message="a refused selection must leave bin/npm in place",
                )
                expect(
                    holds=(self.image / "lib/node_modules/npm").is_dir(),
                    message="a refused selection must leave the npm tree in place",
                )

    def test_selection_install_path_must_agree_with_where(self) -> None:
        """Refuse a selection whose install path disagrees with mise where."""
        expect(
            holds=self.run_script([dict(self.selection(), install_path=str(self.home))]).returncode != 0,
            message="an install path that disagrees with mise where must be refused",
        )
        expect(
            holds=(self.image / "bin/npm").is_symlink(),
            message="a refused install path must leave bin/npm in place",
        )
        expect(
            holds=(self.image / "lib/node_modules/npm").is_dir(),
            message="a refused install path must leave the npm tree in place",
        )

    def test_stale_owned_shims_are_removed_without_package(self) -> None:
        """Remove stale shims that point at mise, even when the npm package is already gone."""
        expect(holds=self.run_script().returncode == 0, message="the first run must retire the image and exit 0")
        shims = self.directory(self.image.parents[2] / "shims")
        for name in ("npm", "npx"):
            (shims / name).symlink_to(self.mise)
        expect(holds=self.run_script().returncode == 0, message="a run over stale shims that point at mise must exit 0")
        expect(holds=not ((shims / "npm").is_symlink()), message="a stale npm shim that points at mise must be removed")
        expect(holds=not ((shims / "npx").is_symlink()), message="a stale npx shim that points at mise must be removed")

    def test_foreign_shim_refuses_before_changes(self) -> None:
        """Refuse a foreign shim before changing anything."""
        shims = self.directory(self.image.parents[2] / "shims")
        (shims / "npm").symlink_to("/bin/sh")
        expect(
            holds=self.run_script().returncode != 0,
            message="a foreign npm shim must be refused with a non-zero exit",
        )
        expect(
            holds=(self.image / "bin/npm").is_symlink(),
            message="a refused foreign shim must leave bin/npm in place",
        )

    def test_group_writable_owned_image_is_repaired(self) -> None:
        """Repair a group-writable image directory that the user owns."""
        self.image.chmod(0o775)
        expect(
            holds=self.run_script().returncode == 0,
            message="a group-writable owned image must be repaired and retired with exit 0",
        )
        expect(
            holds=(self.image.stat().st_mode & 0o022) == 0,
            message="the repaired image directory must have no group or other write bits",
        )

    def test_foreign_launcher_is_refused_before_changes(self) -> None:
        """Refuse a foreign launcher before changing anything."""
        (self.image / "bin/npm").unlink()
        self.write(self.image / "bin/npm", "foreign", 0o755)
        expect(
            holds=self.run_script().returncode != 0,
            message="a foreign launcher must be refused with a non-zero exit",
        )
        expect(
            holds=(self.image / "bin/npx").is_symlink(),
            message="a refused foreign launcher must leave bin/npx in place",
        )

    def test_launcher_link_with_an_equivalent_spelling_is_refused(self) -> None:
        """Refuse a launcher link whose raw target differs only by a doubled or a trailing slash."""
        launcher = self.image / "bin/npm"
        for target in (
            "..//lib/node_modules/npm/bin/npm-cli.js",
            "../lib/node_modules/npm/bin/npm-cli.js/",
        ):
            with self.subTest(target=target):
                launcher.unlink(missing_ok=True)
                launcher.symlink_to(target)
                result = self.run_script()
                expect(
                    holds=result.returncode != 0,
                    message="a launcher link with an equivalent spelling must be refused with a non-zero exit",
                )
                expect(
                    holds="unexpected launcher link" in result.stderr,
                    message="a refused launcher link must name the refusal on stderr",
                )
                expect(holds=launcher.is_symlink(), message="a refused launcher link must stay in place")
                expect(
                    holds=(self.image / "lib/node_modules/npm").is_dir(),
                    message="a refused launcher link must leave the npm tree in place",
                )

    def test_listed_regular_file_launcher_is_retired(self) -> None:
        """Retire a regular-file launcher only when its digest is on the allow list."""
        launcher = self.image / "bin/npm"
        launcher.unlink()
        self.write(launcher, WRAPPER_BODY.decode(), 0o755)
        digest = hashlib.sha256(WRAPPER_BODY).hexdigest()
        expect(holds=self.run_script().returncode != 0, message="the shipped allow-list must not hold this body")
        expect(holds=launcher.is_file(), message="an unlisted launcher must stay in place after the refusal")
        result = self.run_script(script=self.script_allowing(digest))
        expect(
            holds=result.returncode == 0,
            message="an allow-listed launcher must be retired with exit 0; the helper said: " + result.stderr,
        )
        expect(holds=not launcher.exists(), message="the allow-listed launcher must be removed")
        expect(holds=not launcher.is_symlink(), message="the allow-listed launcher must not remain as a link")
        expect(
            holds=not ((self.image / "bin/npx").is_symlink()),
            message="bin/npx must be removed with the allow-listed launcher",
        )
        expect(
            holds=not ((self.image / "lib/node_modules/npm").exists()),
            message="the npm tree must be removed with the allow-listed launcher",
        )
        expect(holds=(self.image / "bin/node").is_file(), message="bin/node must survive the allow-listed retirement")

    def test_non_object_package_manifest_is_refused_cleanly(self) -> None:
        """Refuse a package manifest that is not a JSON object, without a traceback."""
        manifest = self.image / "lib/node_modules/npm/package.json"
        for body in ("[]", '"npm"', "1", "null", "{"):
            with self.subTest(body=body):
                self.write(manifest, body)
                result = self.run_script()
                expect(
                    holds=result.returncode != 0,
                    message="a manifest that is not a JSON object must be refused with a non-zero exit",
                )
                expect(
                    holds="npm retirement refused: " in result.stderr,
                    message="a refused manifest must print the refusal prefix on stderr",
                )
                expect(holds="Traceback" not in result.stderr, message="a refused manifest must not print a traceback")
                expect(
                    holds=(self.image / "bin/npm").is_symlink(),
                    message="a refused manifest must leave bin/npm in place",
                )
                expect(
                    holds=(self.image / "lib/node_modules/npm").is_dir(),
                    message="a refused manifest must leave the npm tree in place",
                )
        self.write(manifest, '{"name":"npm"}')

    def test_external_image_is_refused(self) -> None:
        """Refuse an image outside the configured mise data directory."""
        self.env["MISE_DATA_DIR"] = str(self.home / "other")
        expect(
            holds=self.run_script().returncode != 0,
            message="an image outside MISE_DATA_DIR must be refused with a non-zero exit",
        )
        expect(
            holds=(self.image / "bin/npx").is_symlink(),
            message="a refused external image must leave bin/npx in place",
        )

    def test_symlinked_data_ancestor_is_supported(self) -> None:
        """Accept a data directory reached through a symlinked ancestor."""
        alias = self.home / "ancestor-alias"
        alias.symlink_to(self.home / ".local", target_is_directory=True)
        self.env["MISE_DATA_DIR"] = str(alias / "share/mise")
        expect(
            holds=self.run_script().returncode == 0,
            message="a data directory behind a symlinked ancestor must be accepted with exit 0",
        )
        expect(
            holds=not ((self.image / "bin/npm").is_symlink()),
            message="the image behind a symlinked ancestor must lose bin/npm",
        )

    def test_custom_mise_data_directory_is_supported(self) -> None:
        """Accept a custom MISE_DATA_DIR."""
        old = self.home / ".local/share/mise"
        new = self.home / "custom-data"
        old.rename(new)
        self.image = new / "installs/node/24.24.0"
        self.env.update(MISE_DATA_DIR=str(new), TEST_IMAGE=str(self.image))
        shims = self.directory(new / "shims")
        (shims / "npm").symlink_to(self.mise)
        expect(holds=self.run_script().returncode == 0, message="a custom MISE_DATA_DIR must be accepted with exit 0")
        expect(
            holds=not ((shims / "npm").is_symlink()),
            message="a stale npm shim under a custom MISE_DATA_DIR must be removed",
        )

    def test_foreign_shim_after_reshim_is_not_removed(self) -> None:
        """Keep a shim that a reshim step puts back as a foreign link."""
        shims = self.directory(self.image.parents[2] / "shims")
        self.write_mise('ln -s /bin/sh "$MISE_SHIMS/npm"')
        self.env["MISE_SHIMS"] = str(shims)
        expect(
            holds=self.run_script().returncode != 0,
            message="a foreign shim that reshim restores must be refused with a non-zero exit",
        )
        # Path.readlink() normalises the target, so the size check requires the raw text /bin/sh, seven bytes long.
        expect(
            holds=(shims / "npm").readlink() == Path("/bin/sh") and (shims / "npm").lstat().st_size == len("/bin/sh"),
            message="the restored foreign shim must keep its raw target /bin/sh",
        )
        expect(
            holds=(self.image / ".ci-npm-retirement-pending").is_dir(),
            message="a refused retirement must keep its marker directory",
        )

    def test_xdg_data_directory_is_supported(self) -> None:
        """Accept a data directory set by XDG_DATA_HOME."""
        old = self.home / ".local/share/mise"
        new = self.home / "xdg/mise"
        self.directory(new.parent)
        old.rename(new)
        self.image = new / "installs/node/24.24.0"
        self.env.update(XDG_DATA_HOME=str(new.parent), TEST_IMAGE=str(self.image))
        expect(
            holds=self.run_script().returncode == 0,
            message="an XDG_DATA_HOME data directory must be accepted with exit 0",
        )
        expect(
            holds=not ((self.image / "bin/npm").is_symlink()),
            message="the image under XDG_DATA_HOME must lose bin/npm",
        )

    def test_failed_reshim_is_retried(self) -> None:
        """Retry a retirement whose reshim failed on an earlier run."""
        self.write_mise("exit 9")
        expect(holds=self.run_script().returncode != 0, message="a failing reshim must make the run exit non-zero")
        expect(
            holds=(self.image / ".ci-npm-retirement-pending").is_dir(),
            message="a failed reshim must keep the marker directory for the retry",
        )
        self.write_mise()
        expect(holds=self.run_script().returncode == 0, message="the retry after a failed reshim must exit 0")
        expect(
            holds=not ((self.image / ".ci-npm-retirement-pending").exists()),
            message="the retry must remove the marker directory",
        )

    def test_partial_quarantine_is_recovered(self) -> None:
        """Recover a retirement that stopped with its npm tree in quarantine."""
        marker = self.image / ".ci-npm-retirement-pending"
        marker.mkdir(mode=0o700)
        (self.image / "lib/node_modules/npm").rename(marker / "npm")
        (marker / "npm/package.json").unlink()
        expect(
            holds=self.run_script().returncode == 0,
            message="a retirement stopped in quarantine must recover with exit 0",
        )
        expect(holds=not marker.exists(), message="the recovered retirement must remove the marker directory")

    def test_owned_directory_refuses_a_file_and_a_group_writable_directory(self) -> None:
        """Refuse a file where a directory is required, and a directory that another user may write."""
        module = load_script()
        with refused():
            module.owned_directory(self.image / "bin/node")
        writable = self.directory(self.home / "writable")
        writable.chmod(0o775)
        with refused():
            module.owned_directory(writable)
        module.owned_directory(self.image / "bin")

    def test_repair_owned_mode_refuses_links_hard_links_and_a_changed_target(self) -> None:
        """Refuse a repair target that is a link, a hard-linked file, or replaced during the repair."""
        module = load_script()
        link = self.home / "link"
        link.symlink_to(self.image / "bin")
        with refused():
            module.repair_owned_mode(link, directory=True)
        launcher = self.home / "launcher"
        self.write(launcher, "stand-in\n", 0o664)
        os.link(launcher, self.home / "second-name")
        with refused():
            module.repair_owned_mode(launcher)
        (self.home / "second-name").unlink()
        with mock.patch.object(module.os, "fstat", return_value=self.home.stat()), refused():
            module.repair_owned_mode(launcher)
        module.repair_owned_mode(launcher)
        expect(
            holds=stat.S_IMODE(launcher.stat().st_mode) == REPAIRED_MODE,
            message="a group-writable file must be repaired",
        )

    def test_check_marker_refuses_a_symlink_and_foreign_contents(self) -> None:
        """Refuse a marker that is a symlink, has a mode this script does not create, or holds other files."""
        module = load_script()
        marker = self.home / "marker"
        marker.symlink_to(self.home)
        with refused():
            module.check_marker(marker)
        marker.unlink()
        self.directory(marker)
        with refused():
            module.check_marker(marker)
        marker.chmod(0o700)
        self.write(marker / "other", "foreign\n")
        with refused():
            module.check_marker(marker)
        (marker / "other").unlink()
        module.check_marker(marker)

    def test_check_npm_tree_refuses_a_symlink_and_a_writable_manifest(self) -> None:
        """Refuse an npm tree that is a symlink, or whose package manifest another user may write."""
        module = load_script()
        package = self.home / "package"
        package.symlink_to(self.image)
        with refused():
            module.check_npm_tree(package)
        package.unlink()
        self.directory(package)
        self.write(package / "package.json", '{"name":"npm"}', 0o664)
        with refused():
            module.check_npm_tree(package)
        (package / "package.json").chmod(0o644)
        module.check_npm_tree(package)

    def test_check_retirement_state_refuses_a_symlinked_or_duplicate_quarantine(self) -> None:
        """Refuse a quarantine that is a symlink, and a quarantine beside a second copy of the npm tree."""
        module = load_script()
        package = self.image / "lib/node_modules/npm"
        marker = self.image / ".ci-npm-retirement-pending"
        marker.mkdir(mode=0o700)
        quarantine = marker / "npm"
        quarantine.symlink_to(self.home)
        with refused():
            module.check_retirement_state(package, marker, quarantine)
        quarantine.unlink()
        self.directory(quarantine)
        with refused():
            module.check_retirement_state(package, marker, quarantine)

    def test_data_directory_refuses_a_relative_home_or_a_parent_reference(self) -> None:
        """Refuse a relative home directory, and a mise data directory that is relative or climbs with ..."""
        module = load_script()
        with refused():
            module.data_directory(Path("relative-home"))
        for configured in ("relative-data", str(self.home) + "/../escape"):
            with (
                self.subTest(configured=configured),
                mock.patch.dict(
                    os.environ,
                    {"MISE_DATA_DIR": configured},
                ),
                refused(),
            ):
                module.data_directory(self.home)

    def test_inspect_shims_refuses_a_symlinked_root_and_an_unsafe_mise(self) -> None:
        """Refuse a shims directory that is a symlink, and a mise executable that another user may write."""
        module = load_script()
        data = self.directory(self.home / "linked-data")
        (data / "shims").symlink_to(self.home, target_is_directory=True)
        with refused():
            module.inspect_shims(data, str(self.mise))
        plain = self.directory(self.home / "plain-data")
        self.directory(plain / "shims")
        self.mise.chmod(0o775)
        try:
            with refused():
                module.inspect_shims(plain, str(self.mise))
        finally:
            self.mise.chmod(0o755)

    def test_verify_install_refuses_an_unsafe_node_binary_and_another_version(self) -> None:
        """Refuse a Node binary that another user may write, and a binary that reports another version."""
        module = load_script()
        data = self.home / ".local/share/mise"
        module.verify_install(data, self.version, self.image)
        node = self.image / "bin/node"
        node.chmod(0o775)
        with refused():
            module.verify_install(data, self.version, self.image)
        self.write(node, "#!/bin/sh\necho v1.0.0\n", 0o755)
        with refused():
            module.verify_install(data, self.version, self.image)

    def test_retire_refuses_when_safe_removal_is_unavailable(self) -> None:
        """Refuse to start a retirement when the platform cannot remove a tree without following links."""
        module = load_script()

        def unsafe_rmtree(*args: object, **kwargs: object) -> None:
            """Stand in for a removal that may follow links: it removes nothing and reports no protection."""

        unsafe_rmtree.avoids_symlink_attacks = False  # type: ignore[attr-defined]
        with mock.patch.object(module.shutil, "rmtree", unsafe_rmtree), refused():
            module.retire(str(self.mise), self.home / ".local/share/mise", self.image, [])
        expect(holds=(self.image / "lib/node_modules/npm").is_dir(), message="a refused removal must keep the npm tree")

    def test_selection_source_type_and_install_path_are_checked_exactly(self) -> None:
        """Refuse a selection whose source is not mise.toml, or whose install path is relative."""
        selection = self.selection()
        for invalid, message in (
            (dict(selection, source={"type": "other", "path": str(self.config)}), "project mise configuration"),
            (dict(selection, install_path="relative/install"), "unexpected Node install path"),
        ):
            with self.subTest(message=message):
                result = self.run_script([invalid])
                expect(holds=result.returncode != 0, message="an invalid selection must be refused")
                expect(holds=message in result.stderr, message="the refusal must name the failed check")
                expect(holds=(self.image / "bin/npm").is_symlink(), message="a refused selection must keep bin/npm")

    def test_a_relative_mise_executable_is_refused(self) -> None:
        """Refuse a mise executable given as a relative path, before any change."""
        result = self.run_script(mise="mise")
        expect(holds=result.returncode != 0, message="a relative mise executable must be refused")
        expect(holds="absolute mise executable required" in result.stderr, message="the refusal must name the rule")

    def test_a_shim_that_survives_the_removal_is_refused(self) -> None:
        """Refuse a retirement whose shim listing still finds a shim after the shims were removed."""
        module = load_script()
        data = self.home / ".local/share/mise"
        with (
            mock.patch.object(module, "inspect_shims", side_effect=[[], [self.mise]]),
            mock.patch.object(module, "run_tool"),
            refused(),
        ):
            module.retire(str(self.mise), data, self.image, [])
        expect(
            holds=(self.image / ".ci-npm-retirement-pending").exists(),
            message="a refused retirement keeps its marker",
        )

    def test_a_listed_regular_launcher_is_collected_and_repaired(self) -> None:
        """Collect a regular npm launcher whose digest is listed, and repair its group-writable mode."""
        module = load_script()
        launcher = self.image / "bin/npm"
        launcher.unlink()
        self.write(launcher, WRAPPER_BODY.decode(), 0o664)
        listed = hashlib.sha256(WRAPPER_BODY).hexdigest()
        with mock.patch.object(module, "WRAPPERS", {listed}):
            found = module.collect_launchers(self.image)
        expect(holds=launcher in found, message="a listed regular launcher must be collected for retirement")
        expect(
            holds=stat.S_IMODE(launcher.stat().st_mode) == REPAIRED_MODE,
            message="the launcher's mode must be repaired",
        )


if __name__ == "__main__":
    unittest.main()
