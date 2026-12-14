# macOS 平台

macOS 提供 Apple Silicon 与 Intel 的独立 DMG，构建时在对应架构原生验证。当前未配置 Developer ID 与 Apple 公证，安装时可能需要在系统“隐私与安全”中单独确认打开。

## macOS

使用 Cocoa + pywebview，复用桌面 React 界面和 FastAPI 服务。原生文件选择、剪贴板、应用跳转、窗口与悬浮蜂放在 `backend/prombee/adapters/macos/`。首次启动通过系统文件夹选择器指定数据目录，随后记住位置；仅位置记录保存在 Application Support，不写入签名后的 app bundle。

在 Apple Silicon Mac 上生成 arm64 包，在 Intel Mac 上生成 x86_64 包，不把单一架构标成通用包：

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements/macos-build.txt
npm --prefix frontend ci
.venv/bin/python build_tools/macos/build.py
```

输出 `dist/Prombee-<版本>-macOS-arm64-Installer.dmg` 或 `...-macOS-x86_64-Installer.dmg`。DMG 内有应用、Applications 安装入口及卸载入口。分发构建可传 `--sign "Developer ID Application: …" --notary-profile <已有钥匙串配置>`，需要维护者已有 Apple Developer 证书和公证配置；不会生成假签名或绕过系统安全提示。

macOS 应用内更新下载匹配架构的 DMG，校验后打开，用户退出旧版并拖入 Applications 覆盖安装。此操作保留外部用户数据。

## 验证范围

CI 分别在 Apple Silicon 和 Intel Mac 上验证安装包架构、应用签名完整性、真实窗口启动、剪贴板、关闭保存、悬浮球收放与本地数据清理。系统文件选择、真实中文输入法、多显示器及系统安全确认仍需人工验收。
