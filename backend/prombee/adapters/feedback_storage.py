"""Store opaque feedback sessions in the operating system's credential store."""
import sys


_SERVICE = 'Prombee feedback session'


class DesktopSessionStore:
    def __init__(self, backend, origin):
        self.backend = backend
        self.origin = origin

    def load(self):
        try:
            return self.backend.get_password(_SERVICE, self.origin)
        except Exception as error:
            raise OSError('Feedback session could not be read') from error

    def save(self, secret):
        try:
            self.backend.set_password(_SERVICE, self.origin, secret)
        except Exception as error:
            raise OSError('Feedback session could not be saved') from error

    def clear(self):
        try:
            self.backend.delete_password(_SERVICE, self.origin)
        except Exception as error:
            raise OSError('Feedback session could not be removed') from error


def desktop_session_store(origin):
    # Select the native backend directly, without falling back to user-installed plaintext providers.
    try:
        if sys.platform == 'darwin':
            from keyring.backends.macOS import Keyring
        elif sys.platform == 'win32':
            from keyring.backends.Windows import WinVaultKeyring as Keyring
        elif sys.platform.startswith('linux'):
            from keyring.backends.SecretService import Keyring
        else:
            return None
        return DesktopSessionStore(Keyring(), origin)
    except ImportError:
        return None


class AndroidSessionStore:
    def __init__(self, native, origin):
        self.native = native
        self.origin = origin

    def load(self):
        return str(self.native.readFeedbackSession(self.origin)) or None

    def save(self, secret):
        if not self.native.saveFeedbackSession(self.origin, secret):
            raise OSError('Feedback session could not be saved')

    def clear(self):
        if not self.native.clearFeedbackSession(self.origin):
            raise OSError('Feedback session could not be removed')
