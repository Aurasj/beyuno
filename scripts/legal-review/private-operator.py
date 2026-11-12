"""Owner-run local input only. No networking, publication, approval or value logging."""
import getpass
import json
import os
from pathlib import Path
import re
import stat
import sys


def validate(name, email):
    if not isinstance(name, str) or not 2 <= len(name.strip()) <= 160 or any(ord(c) < 32 for c in name):
        raise ValueError('LEGAL_IDENTITY_REJECTED')
    if not isinstance(email, str) or len(email) > 254 or not re.fullmatch(r'[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+', email):
        raise ValueError('LEGAL_CONTACT_REJECTED')
    return {'operator_full_name': name.strip(), 'contact_email': email,
            'inbound_verified': False, 'approved': False, 'installable': False}


def save_private(root, value):
    # Single private directory under the owner's home; no existing files overwritten.
    root = Path(root)
    if not root.parent.is_dir() or root.parent.resolve() != root.parent:
        raise ValueError('LEGAL_PARENT_REJECTED')
    try:
        root.mkdir(mode=0o700)
    except FileExistsError:
        pass
    st = root.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or stat.S_IMODE(st.st_mode) != 0o700:
        raise ValueError('LEGAL_DIRECTORY_REJECTED')
    directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fd = os.open('operator.json', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
        with os.fdopen(fd, 'w') as f:
            json.dump(value, f, ensure_ascii=False, indent=2)
            f.write('\n')
    finally:
        os.close(directory)


def verify_private(root):
    """Validate private input without returning or printing personal values."""
    root = Path(root)
    st = root.lstat()
    if (not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid()
            or stat.S_IMODE(st.st_mode) != 0o700 or root.resolve() != root):
        raise ValueError('LEGAL_DIRECTORY_REJECTED')
    directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fd = os.open('operator.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        with os.fdopen(fd) as f:
            info = os.fstat(f.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1
                    or info.st_size > 16384):
                raise ValueError('LEGAL_FILE_REJECTED')
            value = json.loads(f.read(16385))
        if (not isinstance(value, dict)
                or set(value) != {'operator_full_name', 'contact_email', 'inbound_verified', 'approved', 'installable'}):
            raise ValueError('LEGAL_STRUCTURE_REJECTED')
        expected = validate(value['operator_full_name'], value['contact_email'])
        if any(value[k] is not False for k in ('inbound_verified', 'approved', 'installable')):
            raise ValueError('LEGAL_REVIEW_STATE_REJECTED')
        if value != expected:
            raise ValueError('LEGAL_STRUCTURE_REJECTED')
    finally:
        os.close(directory)
    return True


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    if args == ['--verify']:
        verify_private(Path.home() / '.beyuno-legal')
        print('LEGAL_PRIVATE_INPUT_VERIFIED; independent_receiving_test:not_recorded; approved:false; installable:false')
        return
    if args:
        raise ValueError('LEGAL_ARGUMENTS_REJECTED')
    if not os.isatty(0):
        raise ValueError('LEGAL_INTERACTIVE_TERMINAL_REQUIRED')
    value = validate(getpass.getpass('Full legal name (hidden; intended for eventual public legal notice): '),
                     getpass.getpass('Receiving contact email (hidden): '))
    save_private(Path.home() / '.beyuno-legal', value)
    print('LEGAL_PRIVATE_INPUT_SAVED_UNAPPROVED; receiving verification remains pending')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, EOFError, KeyboardInterrupt) as error:
        if isinstance(error, FileExistsError):
            code = 'LEGAL_PRIVATE_INPUT_ALREADY_EXISTS; unchanged; use --verify instead of re-entering'
        elif isinstance(error, json.JSONDecodeError):
            code = 'LEGAL_PRIVATE_JSON_REJECTED'
        elif isinstance(error, ValueError) and str(error) in {
            'LEGAL_IDENTITY_REJECTED', 'LEGAL_CONTACT_REJECTED', 'LEGAL_PARENT_REJECTED',
            'LEGAL_DIRECTORY_REJECTED', 'LEGAL_FILE_REJECTED', 'LEGAL_STRUCTURE_REJECTED',
            'LEGAL_REVIEW_STATE_REJECTED', 'LEGAL_ARGUMENTS_REJECTED', 'LEGAL_INTERACTIVE_TERMINAL_REQUIRED'
        }:
            code = str(error)
        elif isinstance(error, FileNotFoundError):
            code = 'LEGAL_PRIVATE_INPUT_MISSING'
        elif isinstance(error, PermissionError):
            code = 'LEGAL_PRIVATE_INPUT_PERMISSION_DENIED'
        else:
            code = 'LEGAL_PRIVATE_INPUT_NOT_CONFIRMED'
        print(code + '; no private values displayed; no automatic retry')
        raise SystemExit(1)
