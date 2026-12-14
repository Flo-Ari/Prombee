from pathlib import Path
from PyInstaller.utils.hooks import collect_all
root=Path(SPECPATH).parents[1]
datas,binaries,hidden=collect_all('webview')
a=Analysis([str(root/'backend/prombee/__main__.py')],pathex=[str(root/'backend')],binaries=binaries,
 datas=datas+[(str(root/'frontend/dist'),'frontend/dist'),(str(root/'backend/prombee/resources'),'backend/prombee/resources'),
 (str(root/'LICENSE'),'.'),(str(root/'NOTICE'),'.'),(str(root/'build_tools/packaging/macos/Uninstall-Prombee.command'),'uninstall')],
 hiddenimports=hidden+['prombee.adapters.macos.host'],excludes=['gi','tkinter','PyQt5','PyQt6','PySide6'])
pyz=PYZ(a.pure)
exe=EXE(pyz,a.scripts,[],exclude_binaries=True,name='Prombee',console=False)
coll=COLLECT(exe,a.binaries,a.datas,name='Prombee')
app=BUNDLE(coll,name='Prombee.app',bundle_identifier='io.prombee.desktop',
 info_plist={'CFBundleShortVersionString':__import__('json').loads((root/'frontend/package.json').read_text(encoding='utf-8'))['version'],
 'CFBundleVersion':__import__('json').loads((root/'frontend/package.json').read_text(encoding='utf-8'))['version'],
 'LSMinimumSystemVersion':'12.0','NSHighResolutionCapable':True,'NSMicrophoneUsageDescription':'语音输入提示词','NSAppTransportSecurity':{'NSAllowsLocalNetworking':True}})
