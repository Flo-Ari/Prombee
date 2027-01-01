# 原生安装包

在仓库根目录执行下表命令。安装 stable Rust，使用工作区的 Cargo.lock。Python 3.11+ 仅用于构建和验证。安装包无需 Python、Node、WebView 或本地 HTTP 服务。

| 平台 | 构建命令 | 发布文件（V 为版本号） |
| --- | --- | --- |
| Debian / Ubuntu x86_64 | `python3 build_tools/linux/build_deb.py` | `dist/Prombee-V-Linux-Debian-all.deb` |
| Fedora x86_64 | `python3 build_tools/linux/build_rpm.py` | `dist/Prombee-V-Linux-RedHat-noarch.rpm` |
| Windows x64 | `pwsh -File build_tools/windows/build.ps1` | `dist/windows/Prombee-V-Windows-x64-Setup.exe` |
| macOS | `python3 build_tools/macos/build.py` | `dist/Prombee-V-macOS-{arm64,x86_64}-Installer.dmg` |
| Android | `python3 build_tools/android/build.py --release` | `dist/Prombee-V-Android.apk` |

## 发布脚本对接

- 版本取根 Cargo.toml 的 `workspace.package.version`，构建号取 `workspace.metadata.prombee.build`，缺省为 1，范围 1–99。替换同版本时递增构建号。保留 Android 原版本码算法、Windows 的第四位文件版本号和 Linux 包修订号。
- 五个工作流接受同一个提交 SHA，Apple 分别传入两种 runner。沿用原 artifact 名称和六个安装包名。stage-release 按表中 basename 收集并计算 SHA256，禁止将调试包、测试报告或裸程序列入清单。
- 旧版更新器按固定名称查找 Linux 文件，下载名中的 all 和 noarch 仅用于兼容。包管理器读取的架构分别是 amd64 和 x86_64。在目标发行版构建，以匹配 glibc。Debian 需要 dpkg-dev，Fedora 需要 rpm-build。安装后的程序位于 /usr/bin/prombee，卸载脚本在包管理器成功移除软件后以原用户身份运行暂存的程序。
- 桌面包依赖 `prombee` 二进制目标。入口须在打开窗口前处理 `--uninstall-data`，清理用户数据失败时返回非零。Linux 遵循 XDG，Windows 保留安装目录的 data、旧版目录和 data-location.json，macOS 使用 ~/Library/Application Support/Prombee。Windows 安装器沿用原 AppId 和 Prombee.Desktop 互斥锁，需 Windows SDK、MSVC 和 Inno Setup 6。macOS 默认本地签名，正式签名传 `--sign`，公证另传 `--notary-profile`。
- Android 需要 JDK 21、Gradle 8.14.3、SDK 36、Build Tools 36.1.0、NDK r28c、cargo-ndk 4.1.2，以及 Rust 的 aarch64-linux-android 和 x86_64-linux-android 目标。Gradle 构建 libprombee.so，保留 io.prombee.android/.MainActivity 与 files/data。设置 ANDROID_HOME 和 ANDROID_NDK_HOME，正式包沿用 PROMBEE_ANDROID_KEYSTORE、PROMBEE_ANDROID_KEY_ALIAS、PROMBEE_ANDROID_STORE_PASSWORD、PROMBEE_ANDROID_KEY_PASSWORD。省略 `--release` 生成调试包。
- Android 模拟器检查启动、恢复及冷启动。旧版 verify_attachments.py 使用 WebView 控件树，只适合旧版基线。桌面窗口检查和 Rust 测试也不能替代真机手势、剪贴板、分享和跨版本升级验收。
