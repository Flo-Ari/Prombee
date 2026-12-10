"""Android launch targets behind the shared copy-jump preferences service."""
import json

from ...services.other import valid_url


class NativeTargets:
    def __init__(self, native):
        self.native = native

    def catalog(self):
        applications = json.loads(str(self.native.applications())) if self.native else []
        return {'windows': [], 'applications': applications}

    def activate(self, target):
        if not self.native:
            raise ValueError('应用跳转仅在移动设备中可用')
        if target.get('kind') == 'url':
            error = self.native.openUrl(valid_url(target.get('url')))
        elif target.get('kind') == 'application':
            found = next((app for app in self.catalog()['applications'] if app['id'] == target.get('id')), None)
            if found is None:
                raise ValueError('目标应用已移除或停用，请刷新后重新选择')
            error = self.native.launchPackage(found['identity'])
        else:
            raise ValueError('跳转目标无效，请重新选择应用或网页')
        if error:
            raise ValueError(str(error))
