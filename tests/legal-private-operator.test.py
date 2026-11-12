import importlib.util
import json
from pathlib import Path
import stat
import tempfile
import unittest
import sys
import io
from contextlib import redirect_stdout
from unittest.mock import patch
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('operator_input', 'scripts/legal-review/private-operator.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class PrivateOperator(unittest.TestCase):
    def test_validation(self):
        value = module.validate('Fictional Test Operator', 'contact@example.invalid')
        self.assertFalse(value['approved'])
        self.assertFalse(value['inbound_verified'])
        for name, email in [('a', 'x@example.invalid'), ('name\nsecret', 'x@example.invalid'), ('Test Name', 'wrong address')]:
            with self.assertRaises(ValueError):
                module.validate(name, email)
    def test_private_no_overwrite(self):
        with tempfile.TemporaryDirectory() as parent:
            root = Path(parent) / 'private'
            module.save_private(root, module.validate('Fictional Test', 'x@example.invalid'))
            self.assertEqual(stat.S_IMODE(root.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE((root/'operator.json').stat().st_mode), 0o600)
            with self.assertRaises(FileExistsError):
                module.save_private(root, {})
            self.assertFalse(json.loads((root/'operator.json').read_text())['installable'])
    def test_symlink_and_permissions_rejected(self):
        with tempfile.TemporaryDirectory() as parent:
            root=Path(parent)/'private';root.symlink_to(parent)
            with self.assertRaises(ValueError):module.save_private(root,{})
            root.unlink();root.mkdir(mode=0o755)
            with self.assertRaises(ValueError):module.save_private(root,{})

    def test_readonly_verify_never_changes_or_returns_values(self):
        with tempfile.TemporaryDirectory() as parent:
            root = Path(parent) / '.beyuno-legal'
            module.save_private(root, module.validate('Fictional Private Name', 'synthetic@example.invalid'))
            file = root / 'operator.json'
            before = file.read_bytes()
            self.assertIs(module.verify_private(root), True)
            out = io.StringIO()
            with patch.object(module.Path, 'home', return_value=Path(parent)), redirect_stdout(out):
                module.main(['--verify'])
            self.assertIn('LEGAL_PRIVATE_INPUT_VERIFIED', out.getvalue())
            self.assertNotIn('Fictional', out.getvalue())
            self.assertNotIn('synthetic@', out.getvalue())
            self.assertEqual(before, file.read_bytes())

    def test_verify_rejects_changed_permissions_without_fixing_them(self):
        with tempfile.TemporaryDirectory() as parent:
            root = Path(parent) / 'private'
            module.save_private(root, module.validate('Fictional Test', 'x@example.invalid'))
            file = root / 'operator.json'
            file.chmod(0o644)
            with self.assertRaisesRegex(ValueError, 'LEGAL_FILE_REJECTED'):
                module.verify_private(root)
            self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o644)

    def test_verify_rejects_malformed_or_unexpected_states(self):
        for bad in ['{bad json', '[]', json.dumps({'private': 'synthetic'}),
                    json.dumps({**module.validate('Fictional Test', 'x@example.invalid'), 'approved': True})]:
            with tempfile.TemporaryDirectory() as parent:
                root = Path(parent) / 'private'
                module.save_private(root, module.validate('Fictional Test', 'x@example.invalid'))
                file = root / 'operator.json'
                file.write_text(bad)
                with self.assertRaises(ValueError):
                    module.verify_private(root)
                self.assertEqual(file.read_text(), bad)

if __name__ == '__main__': unittest.main()
