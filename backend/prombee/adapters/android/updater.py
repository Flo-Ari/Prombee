"""Verified background APK caching; only an explicit install opens Android UI."""
from ...services.updater import Updater


class AndroidUpdater(Updater):
    def __init__(self, root, data, native):
        self.native = native
        super().__init__(root, data, dev=True, package_mode='android' if native else 'source')

    def install(self):
        self.verify()
        if not self.native: raise ValueError('请在安卓应用内安装更新')
        error = self.native.installUpdate(str(self.package.resolve()))
        if error == 'permission-required':
            self.change(status='installer',message='请在系统中允许提示蜂安装更新，然后返回再次点击安装更新',cached=True)
            return
        if error: raise ValueError(str(error))
        # The package manager owns consent, signature checks and app replacement.
        # A cancelled installer leaves the verified cache available for another attempt.
        self.change(status='installer', message='请在系统安装界面确认更新；若取消可再次点击安装', cached=True)
