#!/usr/bin/env python3
"""Prepare or inspect the dedicated local inventory signer. Prints public material only."""
import argparse
import base64
import ctypes as C
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import secrets
import sys

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

SERVICE = b'cn.zysyr.mgj.inventory-signing'
ACCOUNT = b'production-v2'
PROJECT = 'pdssrmpeiuwvxzsgschm'
PROOF_DOMAIN = b'mgj-inventory-key-proof-v1\n'
ITEM_MISSING = -25300
ITEM_EXISTS = -25299


class SignerError(RuntimeError):
    pass


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


class LoginKeychain:
    """A single generic item in the local login keychain."""
    def __init__(self):
        if sys.platform != 'darwin':
            raise SignerError('macos_login_keychain_required')
        self.security = C.CDLL('/System/Library/Frameworks/Security.framework/Security')
        self.core = C.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
        self.core.CFRelease.argtypes = [C.c_void_p]
        self.core.CFRelease.restype = None
        ptr, size, chars = C.c_void_p, C.c_uint32, C.c_char_p
        ptr_out, size_out = C.POINTER(ptr), C.POINTER(size)
        for name, types in {
            'SecKeychainSetUserInteractionAllowed': [C.c_ubyte],
            'SecKeychainCopyDefault': [ptr_out],
            'SecKeychainGetPath': [ptr, size_out, chars],
            'SecKeychainFindGenericPassword': [ptr, size, chars, size, chars, size_out, ptr_out, ptr_out],
            'SecKeychainAddGenericPassword': [ptr, size, chars, size, chars, size, chars, ptr_out],
            'SecKeychainItemFreeContent': [ptr, ptr],
        }.items():
            method = getattr(self.security, name)
            method.argtypes, method.restype = types, C.c_int32
        self._check(self.security.SecKeychainSetUserInteractionAllowed(0))
        self.handle = ptr()
        self._check(self.security.SecKeychainCopyDefault(C.byref(self.handle)))
        try:
            length = size(4096)
            name = C.create_string_buffer(length.value)
            self._check(self.security.SecKeychainGetPath(self.handle, C.byref(length), name))
            expected = Path.home()/'Library/Keychains/login.keychain-db'
            if Path(name.value.decode()) != expected:
                raise SignerError('default_login_keychain_unverified')
        except Exception:
            self.close()
            raise

    @staticmethod
    def _check(status):
        if status:
            raise SignerError('keychain_status_' + str(status))

    def close(self):
        if self.handle:
            self.core.CFRelease(self.handle)
            self.handle = C.c_void_p()

    def load(self):
        length, data = C.c_uint32(), C.c_void_p()
        status = self.security.SecKeychainFindGenericPassword(
            self.handle, len(SERVICE), SERVICE, len(ACCOUNT), ACCOUNT, C.byref(length), C.byref(data), None)
        if status == ITEM_MISSING:
            return None
        self._check(status)
        try:
            if not data or not 0 < length.value <= 512:
                raise SignerError('keychain_item_invalid')
            key = serialization.load_pem_private_key(C.string_at(data, length.value), password=None)
            if not isinstance(key, Ed25519PrivateKey):
                raise SignerError('keychain_item_invalid')
            return key
        finally:
            self.security.SecKeychainItemFreeContent(None, data)

    def create(self):
        key = Ed25519PrivateKey.generate()
        pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        status = self.security.SecKeychainAddGenericPassword(
            self.handle, len(SERVICE), SERVICE, len(ACCOUNT), ACCOUNT, len(pem), pem, None)
        if status != ITEM_EXISTS:
            self._check(status)
        # Read the persisted item, including in the case of a competing creator.
        stored = self.load()
        if stored is None:
            raise SignerError('keychain_readback_missing')
        return stored, status == 0


def inspect_signer(create=False):
    keychain = LoginKeychain()
    try:
        key = keychain.load()
        if key is not None:
            return key, False
        if not create:
            raise SignerError('inventory_keychain_signer_missing')
        return keychain.create()
    finally:
        keychain.close()


def public_identity(key):
    public = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    fingerprint = hashlib.sha256(public).hexdigest()
    return {'keyId': 'mgj-inventory-prod-' + fingerprint[:20], 'publicKey': b64(public), 'publicKeySha256': fingerprint}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare', action='store_true', help='create the dedicated login-keychain item if absent')
    args = parser.parse_args()
    try:
        key, created = inspect_signer(args.prepare)
        identity = public_identity(key)
        now = datetime.now(timezone.utc).isoformat()
        challenge = PROJECT + '\n' + identity['keyId'] + '\n' + now + '\n' + secrets.token_hex(32)
        proof = key.sign(PROOF_DOMAIN + challenge.encode('ascii'))
        print(json.dumps({'projectRef': PROJECT, **identity, 'createdLocally': created, 'publicProof': {
            'domain': PROOF_DOMAIN.decode('ascii')[:-1], 'challenge': challenge, 'signature': b64(proof),
        }}))
        return 0
    except SignerError as error:
        print(json.dumps({'ready': False, 'reason': str(error)}))
    except Exception:
        print(json.dumps({'ready': False, 'reason': 'inventory_keychain_signer_unavailable'}))
    return 1


if __name__ == '__main__':
    sys.exit(main())
