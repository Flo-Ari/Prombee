# Apple 平台

当前是未发布的适配实现。Linux 上完成共享 API、数据持久化、源代码打包与前端检查，尚未在 macOS / iOS 上编译和运行；不可把这些检查当作原生平台验收。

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

## iOS

使用 Briefcase + Toga 的系统 WKWebView，内嵌 CPython。`backend/prombee/adapters/mobile/` 提供安卓和 iOS 共用的认证回环 API；两者继续调用现有 services，不复制另一套词集、保存或附件业务。iOS 的 UIKit 文件提供者、剪贴板和网页跳转位于 `backend/prombee/adapters/ios/`。没有悬浮球与快捷键；移动界面每 10 秒保存修改。

iOS 不允许枚举全部已安装应用，应用跳转使用明确填写的网页地址。词集保存在应用私有数据中，文件选择使用系统文档提供者导入副本，“另存为”完成写入后打开系统导出选择器。卸载应用前先导出词集。

构建需要装有 Xcode 与 iOS SDK 的 Mac，以及支持对应 Python 版本的 Briefcase：

```sh
python3 -m venv .venv-ios
.venv-ios/bin/python -m pip install -r backend/requirements/ios-build.txt
npm --prefix frontend ci
.venv-ios/bin/python build_tools/ios/build.py --device auto
```

`--device` 可指定模拟器或已配置的真机 UDID，真机还需 `--identity "Apple Development: …"`。`--package --export-options /绝对路径/ExportOptions.plist` 在已有分发签名配置下调用 `xcodebuild archive` 和 `xcodebuild -exportArchive`，校验导出 IPA 的版本、应用标识与签名资源后复制到 `dist/Prombee-<版本>-iOS-arm64-Install.ipa`。`--stage-only` 可在 Linux 上检查源代码与资源打包，产物在 `.cache/prombee/ios-project/`，不是安装包。

iPhone 上的安装与后续更新须采用 Apple 支持的签名分发渠道，如 TestFlight / App Store 或注册设备的 Ad Hoc 分发。不能把普通 GitHub IPA 链接当作所有 iPhone 都可点击安装的通用安装器。当前没有配置 Apple 团队证书、分发描述文件或 TestFlight 链接，也没有上传 Apple 服务。

## 验收范围

发布前必须分别在 Apple Silicon、Intel Mac、iPhone 与 iPad 上验证：启动和关闭保存、原生文件选择与云盘导出、中文输入、含附件的剪贴板、前后台切换、签名覆盖升级、卸载清理本地应用数据并保留独立导出文档的策略。当前设备不能执行这些原生验证。

构建入口使用 Briefcase 0.4.8 创建和更新 Xcode 项目；不会调用不能生成 IPA 的 `briefcase package iOS`。归档使用已配置的证书和描述文件，不自动注册设备或请求生成新证书。
