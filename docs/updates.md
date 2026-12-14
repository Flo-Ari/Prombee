# 更新

在“设置 → 更新”中查看版本、检查更新并确认安装。联网启动时会检查一次并下载、校验兼容安装包，缓存阶段不会执行安装或请求管理员密码；出现更新后，“设置”及“更新”标签显示红点。查看页面不会清除提示。

缓存位于实际数据目录的 `updates`，重启会复用已验证缓存，更高版本替换旧缓存。安装前先保存词集，确认安装后才启动系统安装流程。RPM / DEB 使用系统授权与包管理器；Windows 运行经过 SHA-256 校验的 Setup，安装到原目录后重启；Android 调用系统安装器。词集和保存位置保持不变。

源码预览不自动下载或替换程序。1.0 之前使用预览发布渠道，正式版只接收正式发布。

## 发布约定

只发布安装包，不发布便携程序或独立卸载工具。Windows Setup、Red Hat RPM、Debian DEB 及 SHA-256 清单必须来自同一提交并通过对应平台验证。

本地发布入口为 `build_tools/publish_release.py --commit COMMIT --notes-file NOTES`，支持额外传入已验证的 macOS / Android 安装包。CI 的 `stage-release.yml` 从指定成功运行中取出安装包，可选加入 Android APK；先验证产物再发布完整清单。常规构建只上传安装包构件，不会自动发布 Releases。

Windows 的 `dist/windows/Prombee.exe` 是封装进 Setup 的内部载荷，不作为下载文件。Linux 安装包直接包含 Python 与界面资源，没有单文件可执行构建目标。

发布后仅保留最新三个已发布版本及对应标签；草稿和非版本标签不清理。`release_retention.py` 默认只预览，`--apply` 才执行，发布工具只在完整发布成功后清理。

安装版均使用系统或包内卸载入口，详见 [卸载说明](UNINSTALL.md)。未获用户发布指示时，不运行发布或保留策略工具。

## 同版本修订

显示版本与安装包文件名可保持不变，内部 `__build__` 单调递增。发布说明中的隐藏 `prombee-build` 标记用于更新器比较修订；缓存随修订替换，下载附带修订参数避免旧缓存。Android versionCode、RPM Release、Debian revision 同时递增。替换发布必须显式选择 `replace_existing`，先通过四平台构建验证，再暂时隐藏旧发布、更新标签和所有文件、公开新版；原发布信息在任务中保留备份。

SHA-256 清单仍是当前更新器和已有 Linux 客户端校验所必需的资源，无需普通用户手工操作。
