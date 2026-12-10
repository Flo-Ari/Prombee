"""Android service assembly over the shared authenticated mobile transport."""
from ..mobile.host import MobileHost
from .targets import AndroidTargets
from .updater import AndroidUpdater


class AndroidHost(MobileHost):
    def __init__(self, root, data, native=None):
        super().__init__(root, data, native)
        self.services.other.targets = AndroidTargets(native)
        self.services.updater.close()
        self.services.updater = AndroidUpdater(self.root, self.data, native)


def start(root, data, native):
    return AndroidHost(root, data, native)
