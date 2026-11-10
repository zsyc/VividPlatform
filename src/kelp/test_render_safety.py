import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name('render_manual_layout.py')

class OutputSafetyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / 'repo'
        self.script = self.root / 'src/kelp/render_manual_layout.py'
        self.script.parent.mkdir(parents=True)
        shutil.copy2(SCRIPT, self.script)
        self.output = self.root / 'src/kelp/local/output'
        self.output.mkdir(parents=True)

    def tearDown(self):
        self.tmp.cleanup()

    def run_script(self, output, prefix='example', background='/missing/background'):
        return subprocess.run([sys.executable, str(self.script), '--map-zip', '/missing/map',
            '--background', background, '--font', '/missing/font', '--output-dir', str(output),
            '--prefix', prefix], text=True, capture_output=True)

    def test_prefix_traversal_rejected(self):
        for prefix in ('../baseline/x', '/absolute/x', r'..\x'):
            with self.subTest(prefix=prefix):
                r = self.run_script(self.output, prefix)
                self.assertNotEqual(r.returncode, 0)
                self.assertIn('plain filename', r.stderr)

    def test_output_outside_allowed_local_directory_rejected(self):
        r = self.run_script(self.root / 'src/kelp/local/baseline/v15')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('only go in', r.stderr)

    def test_output_symlink_rejected(self):
        target = self.output / 'example-鲨鱼.jpg'
        target.symlink_to(self.root / 'protected.jpg')
        r = self.run_script(self.output)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('output symlink', r.stderr)

    def test_output_directory_symlink_rejected(self):
        self.output.rmdir()
        (self.output.parent / 'baseline').mkdir()
        self.output.symlink_to(self.output.parent / 'baseline', target_is_directory=True)
        r = self.run_script(self.output)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('must not be a symlink', r.stderr)

    def test_existing_input_cannot_be_overwritten(self):
        target = self.output / 'example-鲨鱼.jpg'
        target.write_bytes(b'input')
        r = self.run_script(self.output, background=str(target))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('overwrite input', r.stderr)
        self.assertEqual(target.read_bytes(), b'input')

if __name__ == '__main__':
    unittest.main()
