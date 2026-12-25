"""Tests for retire-ci-node-npm.py, run by the Python test gate."""

# The file is a standalone test program that the gate runs by path, not an importable package.
# ruff: noqa: INP001
# The MIT license at the repository root covers every file, so a per-file copyright notice would only repeat it.
# ruff: noqa: CPY001
# Each assert is a test check; S101 targets asserts in shipped code, not in a test program that runs them.
# ruff: noqa: S101

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("retire-ci-node-npm.py")
WRAPPER_BODY = b"#!/bin/sh\necho stand-in launcher\n"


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
        self, selection: list[dict[str, object]] | None = None, script: Path = SCRIPT
    ) -> subprocess.CompletedProcess[str]:
        """Run the helper against the stand-in mise with the given selection records."""
        env = dict(self.env, TEST_SELECTION=json.dumps([self.selection()] if selection is None else selection))
        # The test runs the helper with the interpreter that runs the test, and a fixed argument list with no shell.
        return subprocess.run(  # noqa: S603
            ["python3", "-I", "-B", str(script), str(self.mise)],  # noqa: S607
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
        assert self.run_script().returncode == 0
        assert not ((self.image / "bin/npm").is_symlink())
        assert not ((self.image / "bin/npx").is_symlink())
        assert (self.image / "bin/node").is_file()
        assert self.run_script().returncode == 0

    def test_repin_retires_only_the_selected_image(self) -> None:
        """Retire npm from the selected image only, leaving the previous pin intact."""
        old_image = self.image
        self.version = "24.99.1"
        self.image = old_image.with_name(self.version)
        shutil.copytree(old_image, self.image, symlinks=True)
        self.write(self.image / "bin/node", "#!/bin/sh\necho v" + self.version + "\n", 0o755)
        self.write(self.config, '[tools]\nnode = "' + self.version + '"\n')
        self.env["TEST_IMAGE"] = str(self.image)
        assert self.run_script().returncode == 0
        assert not ((self.image / "bin/npm").is_symlink())
        assert not ((self.image / "lib/node_modules/npm").exists())
        assert (old_image / "bin/npm").is_symlink()
        assert (old_image / "lib/node_modules/npm").is_dir()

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
                assert self.run_script(invalid).returncode != 0
                assert (self.image / "bin/npm").is_symlink()
                assert (self.image / "lib/node_modules/npm").is_dir()

    def test_selection_install_path_must_agree_with_where(self) -> None:
        """Refuse a selection whose install path disagrees with mise where."""
        assert (self.run_script([dict(self.selection(), install_path=str(self.home))]).returncode) != 0
        assert (self.image / "bin/npm").is_symlink()
        assert (self.image / "lib/node_modules/npm").is_dir()

    def test_stale_owned_shims_are_removed_without_package(self) -> None:
        """Remove stale shims that point at mise, even when the npm package is already gone."""
        assert self.run_script().returncode == 0
        shims = self.directory(self.image.parents[2] / "shims")
        for name in ("npm", "npx"):
            (shims / name).symlink_to(self.mise)
        assert self.run_script().returncode == 0
        assert not ((shims / "npm").is_symlink())
        assert not ((shims / "npx").is_symlink())

    def test_foreign_shim_refuses_before_changes(self) -> None:
        """Refuse a foreign shim before changing anything."""
        shims = self.directory(self.image.parents[2] / "shims")
        (shims / "npm").symlink_to("/bin/sh")
        assert self.run_script().returncode != 0
        assert (self.image / "bin/npm").is_symlink()

    def test_group_writable_owned_image_is_repaired(self) -> None:
        """Repair a group-writable image directory that the user owns."""
        self.image.chmod(0o775)
        assert self.run_script().returncode == 0
        assert (self.image.stat().st_mode & 0o022) == 0

    def test_foreign_launcher_is_refused_before_changes(self) -> None:
        """Refuse a foreign launcher before changing anything."""
        (self.image / "bin/npm").unlink()
        self.write(self.image / "bin/npm", "foreign", 0o755)
        assert self.run_script().returncode != 0
        assert (self.image / "bin/npx").is_symlink()

    def test_listed_regular_file_launcher_is_retired(self) -> None:
        """Retire a regular-file launcher only when its digest is on the allow list."""
        launcher = self.image / "bin/npm"
        launcher.unlink()
        self.write(launcher, WRAPPER_BODY.decode(), 0o755)
        digest = hashlib.sha256(WRAPPER_BODY).hexdigest()
        assert self.run_script().returncode != 0, "the shipped allow-list must not hold this body"
        assert launcher.is_file()
        result = self.run_script(script=self.script_allowing(digest))
        assert result.returncode == 0, result.stderr
        assert not launcher.exists()
        assert not launcher.is_symlink()
        assert not ((self.image / "bin/npx").is_symlink())
        assert not ((self.image / "lib/node_modules/npm").exists())
        assert (self.image / "bin/node").is_file()

    def test_non_object_package_manifest_is_refused_cleanly(self) -> None:
        """Refuse a package manifest that is not a JSON object, without a traceback."""
        manifest = self.image / "lib/node_modules/npm/package.json"
        for body in ("[]", '"npm"', "1", "null", "{"):
            with self.subTest(body=body):
                self.write(manifest, body)
                result = self.run_script()
                assert result.returncode != 0
                assert ("npm retirement refused: ") in result.stderr
                assert "Traceback" not in result.stderr
                assert (self.image / "bin/npm").is_symlink()
                assert (self.image / "lib/node_modules/npm").is_dir()
        self.write(manifest, '{"name":"npm"}')

    def test_external_image_is_refused(self) -> None:
        """Refuse an image outside the configured mise data directory."""
        self.env["MISE_DATA_DIR"] = str(self.home / "other")
        assert self.run_script().returncode != 0
        assert (self.image / "bin/npx").is_symlink()

    def test_symlinked_data_ancestor_is_supported(self) -> None:
        """Accept a data directory reached through a symlinked ancestor."""
        alias = self.home / "ancestor-alias"
        alias.symlink_to(self.home / ".local", target_is_directory=True)
        self.env["MISE_DATA_DIR"] = str(alias / "share/mise")
        assert self.run_script().returncode == 0
        assert not ((self.image / "bin/npm").is_symlink())

    def test_custom_mise_data_directory_is_supported(self) -> None:
        """Accept a custom MISE_DATA_DIR."""
        old = self.home / ".local/share/mise"
        new = self.home / "custom-data"
        old.rename(new)
        self.image = new / "installs/node/24.24.0"
        self.env.update(MISE_DATA_DIR=str(new), TEST_IMAGE=str(self.image))
        shims = self.directory(new / "shims")
        (shims / "npm").symlink_to(self.mise)
        assert self.run_script().returncode == 0
        assert not ((shims / "npm").is_symlink())

    def test_foreign_shim_after_reshim_is_not_removed(self) -> None:
        """Keep a shim that a reshim step puts back as a foreign link."""
        shims = self.directory(self.image.parents[2] / "shims")
        self.write_mise('ln -s /bin/sh "$MISE_SHIMS/npm"')
        self.env["MISE_SHIMS"] = str(shims)
        assert self.run_script().returncode != 0
        # os.readlink returns the raw link text, which Path would normalise, so the comparison keeps the raw text.
        assert os.readlink(shims / "npm") == "/bin/sh"  # noqa: PTH115
        assert (self.image / ".ci-npm-retirement-pending").is_dir()

    def test_xdg_data_directory_is_supported(self) -> None:
        """Accept a data directory set by XDG_DATA_HOME."""
        old = self.home / ".local/share/mise"
        new = self.home / "xdg/mise"
        self.directory(new.parent)
        old.rename(new)
        self.image = new / "installs/node/24.24.0"
        self.env.update(XDG_DATA_HOME=str(new.parent), TEST_IMAGE=str(self.image))
        assert self.run_script().returncode == 0
        assert not ((self.image / "bin/npm").is_symlink())

    def test_failed_reshim_is_retried(self) -> None:
        """Retry a retirement whose reshim failed on an earlier run."""
        self.write_mise("exit 9")
        assert self.run_script().returncode != 0
        assert (self.image / ".ci-npm-retirement-pending").is_dir()
        self.write_mise()
        assert self.run_script().returncode == 0
        assert not ((self.image / ".ci-npm-retirement-pending").exists())

    def test_partial_quarantine_is_recovered(self) -> None:
        """Recover a retirement that stopped with its npm tree in quarantine."""
        marker = self.image / ".ci-npm-retirement-pending"
        marker.mkdir(mode=0o700)
        (self.image / "lib/node_modules/npm").rename(marker / "npm")
        (marker / "npm/package.json").unlink()
        assert self.run_script().returncode == 0
        assert not marker.exists()


if __name__ == "__main__":
    unittest.main()
