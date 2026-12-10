"""macOS application catalog and activation without Accessibility permissions."""
from pathlib import Path
import plistlib
import subprocess
from ...services.other import valid_url


class MacTargets:
    def catalog(self):
        applications=[]
        for folder in (Path('/Applications'),Path('/System/Applications'),Path.home()/'Applications'):
            for path in sorted(folder.glob('*.app')):
                if path.name == 'Prombee.app': continue
                try:
                    with (path/'Contents/Info.plist').open('rb') as file: info=plistlib.load(file)
                    applications.append({'kind':'application','id':'mac:'+str(path),'identity':str(path),
                                         'name':info.get('CFBundleDisplayName',info.get('CFBundleName',path.stem))})
                except (OSError,ValueError,plistlib.InvalidFileException): continue
        return {'windows':[],'applications':applications}

    def activate(self,target):
        if target.get('kind') == 'url': arguments=['/usr/bin/open',valid_url(target.get('url'))]
        else:
            found=next((app for app in self.catalog()['applications'] if app['id']==target.get('id')),None)
            if not found: raise ValueError('目标应用已不可用，请刷新')
            arguments=['/usr/bin/open','-a',found['identity']]
        result=subprocess.run(arguments,capture_output=True,timeout=10)
        if result.returncode: raise ValueError('无法打开目标应用或网页')
