import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('retire-ci-node-npm.py')

class Retirement(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name).resolve()
        self.image = self.home / '.local/share/mise/installs/node/24.24.0'
        (self.image / 'bin').mkdir(parents=True)
        (self.image / 'lib/node_modules/npm').mkdir(parents=True)
        (self.home / '.local/share/mise').chmod(0o755)
        (self.image / 'lib/node_modules/npm/package.json').write_text('{"name":"npm"}')
        node = self.image / 'bin/node'
        node.write_text('#!/bin/sh\necho v24.24.0\n')
        node.chmod(0o755)
        for name in ('npm', 'npx'):
            (self.image / 'bin' / name).symlink_to('../lib/node_modules/npm/bin/' + name + '-cli.js')
        self.mise = self.home / 'mise'
        self.mise.write_text('#!/bin/sh\nif [ "$1" = where ]; then printf "%s\\n" "$TEST_IMAGE"; fi\n')
        self.mise.chmod(0o755)
        self.env = dict(os.environ, HOME=str(self.home), TEST_IMAGE=str(self.image), PATH='/usr/bin:/bin')
        self.env.pop('MISE_DATA_DIR', None)
        self.env.pop('XDG_DATA_HOME', None)

    def run_script(self):
        return subprocess.run(['python3', '-I', '-B', str(SCRIPT), str(self.mise)], env=self.env, capture_output=True)

    def test_removes_bundled_tools_and_is_idempotent(self):
        self.assertEqual(self.run_script().returncode, 0)
        self.assertFalse((self.image / 'bin/npm').is_symlink())
        self.assertFalse((self.image / 'bin/npx').is_symlink())
        self.assertTrue((self.image / 'bin/node').is_file())
        self.assertEqual(self.run_script().returncode, 0)

    def test_stale_owned_shims_are_removed_without_package(self):
        self.assertEqual(self.run_script().returncode, 0)
        shims = self.image.parents[2] / 'shims'
        shims.mkdir(exist_ok=True)
        for name in ('npm', 'npx'):
            (shims / name).symlink_to(self.mise)
        self.assertEqual(self.run_script().returncode, 0)
        self.assertFalse((shims / 'npm').is_symlink())
        self.assertFalse((shims / 'npx').is_symlink())

    def test_foreign_shim_refuses_before_changes(self):
        shims = self.image.parents[2] / 'shims'
        shims.mkdir(exist_ok=True)
        (shims / 'npm').symlink_to('/bin/sh')
        self.assertNotEqual(self.run_script().returncode, 0)
        self.assertTrue((self.image / 'bin/npm').is_symlink())

    def test_group_writable_owned_image_is_repaired(self):
        self.image.chmod(0o775)
        self.assertEqual(self.run_script().returncode, 0)
        self.assertEqual(self.image.stat().st_mode & 0o022, 0)

    def test_foreign_launcher_is_refused_before_changes(self):
        (self.image / 'bin/npm').unlink()
        (self.image / 'bin/npm').write_text('foreign')
        self.assertNotEqual(self.run_script().returncode, 0)
        self.assertTrue((self.image / 'bin/npx').is_symlink())

    def test_external_image_is_refused(self):
        self.env['MISE_DATA_DIR'] = str(self.home / 'other')
        self.assertNotEqual(self.run_script().returncode, 0)
        self.assertTrue((self.image / 'bin/npx').is_symlink())

    def test_symlinked_data_ancestor_is_supported(self):
        alias = self.home / 'ancestor-alias'
        alias.symlink_to(self.home / '.local', target_is_directory=True)
        self.env['MISE_DATA_DIR'] = str(alias / 'share/mise')
        self.assertEqual(self.run_script().returncode, 0)
        self.assertFalse((self.image / 'bin/npm').is_symlink())

    def test_custom_mise_data_directory_is_supported(self):
        old = self.home / '.local/share/mise'
        new = self.home / 'custom-data'
        old.rename(new)
        self.image = new / 'installs/node/24.24.0'
        self.env.update(MISE_DATA_DIR=str(new), TEST_IMAGE=str(self.image))
        shims = new / 'shims'
        shims.mkdir()
        (shims / 'npm').symlink_to(self.mise)
        self.assertEqual(self.run_script().returncode, 0)
        self.assertFalse((shims / 'npm').is_symlink())

    def test_foreign_shim_after_reshim_is_not_removed(self):
        shims = self.image.parents[2] / 'shims'
        shims.mkdir()
        self.mise.write_text('#!/bin/sh\nif [ "$1" = where ]; then printf "%s\\n" "$TEST_IMAGE"; else ln -s /bin/sh "$MISE_SHIMS/npm"; fi\n')
        self.env['MISE_SHIMS'] = str(shims)
        self.assertNotEqual(self.run_script().returncode, 0)
        self.assertEqual(os.readlink(shims / 'npm'), '/bin/sh')
        self.assertTrue((self.image / '.ci-npm-retirement-pending').is_dir())

    def test_xdg_data_directory_is_supported(self):
        old = self.home / '.local/share/mise'
        new = self.home / 'xdg/mise'
        new.parent.mkdir()
        old.rename(new)
        self.image = new / 'installs/node/24.24.0'
        self.env.update(XDG_DATA_HOME=str(new.parent), TEST_IMAGE=str(self.image))
        self.assertEqual(self.run_script().returncode, 0)
        self.assertFalse((self.image / 'bin/npm').is_symlink())

    def test_failed_reshim_is_retried(self):
        self.mise.write_text('#!/bin/sh\nif [ "$1" = where ]; then printf "%s\\n" "$TEST_IMAGE"; else exit 9; fi\n')
        self.assertNotEqual(self.run_script().returncode, 0)
        self.assertTrue((self.image / '.ci-npm-retirement-pending').is_dir())
        self.mise.write_text('#!/bin/sh\nif [ "$1" = where ]; then printf "%s\\n" "$TEST_IMAGE"; fi\n')
        self.assertEqual(self.run_script().returncode, 0)
        self.assertFalse((self.image / '.ci-npm-retirement-pending').exists())

    def test_partial_quarantine_is_recovered(self):
        marker = self.image / '.ci-npm-retirement-pending'
        marker.mkdir(mode=0o700)
        (self.image / 'lib/node_modules/npm').rename(marker / 'npm')
        (marker / 'npm/package.json').unlink()
        self.assertEqual(self.run_script().returncode, 0)
        self.assertFalse(marker.exists())

if __name__ == '__main__':
    unittest.main()
