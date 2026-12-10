# Windows 桌面版

从 Releases 下载 `Prombee-版本号-Windows-x64-Setup.exe` 并双击安装，支持 Windows 10 / 11 x64。安装包包含 WebView2 运行环境和系统卸载入口，不需要安装 Python。

词集以 UTF-8 TXT 保存。默认在应用旁 `data` 创建临时词集；无法写入时使用用户应用数据目录，已记住的位置继续使用。普通词集的保存位置由用户选择。

## 开发者构建

安装 Python 3.12 x64 后，在项目目录运行一次：

```powershell
powershell -ExecutionPolicy Bypass -File build_tools/windows/build.ps1
```

结果为 `dist/windows/Prombee-版本号-Windows-x64-Setup.exe`。`Prombee.exe` 是安装包内部载荷，不单独发布。

`.github/workflows/windows.yml` 在 Windows runner 上原生构建，之后直接启动打包后的程序，检查界面载入、中文和 emoji 剪贴板往返、关闭窗口前保存，并上传 Setup 安装包与测试报告。构建或测试未通过时，不发布可下载 exe 构件。

实现遵循 [pywebview Windows 引擎说明](https://pywebview.flowrl.com/guide/web_engine.html) 和 [PyInstaller 打包说明](https://pywebview.flowrl.com/guide/freezing.html)。Windows Python 桥需要动态函数，因此只在 Windows 桌面本地服务的 CSP 中启用 `unsafe-eval`；普通浏览器预览和 Linux 桌面保持原有策略。
