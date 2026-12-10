"""iOS uses the mobile transport without desktop-only binary dependencies."""
from ..mobile.host import MobileHost
from ..mobile.targets import NativeTargets


class IOSHost(MobileHost):
    def __init__(self, root, data, native):
        super().__init__(root, data, native)
        self.services.other.targets = NativeTargets(native)

    def url(self):
        return super().url() + '&platform=ios'
