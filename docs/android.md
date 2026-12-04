# Android 移动端

移动端使用 Kotlin Activity、系统 WebView 与 Chaquopy 内嵌 Python，复用 React + TypeScript 编辑器和 `ApplicationServices` 业务层。应用离线运行，不需要电脑上的后端服务。移动端的薄 API 适配器使用 Python 标准库提供经过会话认证的本机接口，避免引入缺少 Android 二进制轮子的桌面依赖；桌面仍使用 FastAPI。

## 界面与保存

- 工具栏在顶部导航下方，附件在编辑区底部；内容纵向滚动，窄屏自动换行。
- 没有桌面悬浮球和快捷键设置。
- 每 10 秒保存修改，转入后台和主动关闭时再尝试保存。
- 私有 `files/data` 存放临时词集、共享常用词集及设置。系统文件选择器导入文件为应用内独立副本；“另存为”导出到用户选择的位置。
- Android 卸载会清除应用私有数据，卸载前请导出需要保留的词集。覆盖安装同签名 APK 保留数据。

## 本地构建

准备 JDK 17 或 21、Gradle 8.14.3、Android SDK 36（Build Tools 36.0.0）、Python 3.14、Node.js 与前端依赖。设置 `JAVA_HOME`、`ANDROID_HOME`，并将 Gradle 加入 `PATH`。也可用 `PROMBEE_GRADLE` 指定 Gradle 可执行文件路径。

在项目根目录执行：

```bash
npm --prefix frontend ci
python build_tools/android/build.py
```

输出 `dist/Prombee-<版本>-Android-arm64-x86_64-Debug.apk`，包含 ARM64 真机和 x86_64 模拟器运行库，最低 Android 8.0。Debug APK 仅用于本地验证，不应作为正式发布包。

正式包需要维护者提供固定签名密钥，设置 `PROMBEE_ANDROID_KEYSTORE`、`PROMBEE_ANDROID_STORE_PASSWORD`、`PROMBEE_ANDROID_KEY_ALIAS`、`PROMBEE_ANDROID_KEY_PASSWORD`，然后执行：

```bash
python build_tools/android/build.py --release
```

签名材料不提交到仓库。`build_tools/android/build.py` 只执行本地构建；GitHub 的 Android 工作流由维护者手动启动，先验证调试版在模拟器中启动，再用仓库 Secrets 内的固定密钥生成签名安装包。发布工作流检查同一提交上的构建结果，再上传签名 APK 和校验清单。

浏览器中可在开发服务地址后增加 `?mobile=1` 预览手机布局；它不能代替 Android 真机上的文件选择、系统剪贴板、输入法及生命周期验证。
