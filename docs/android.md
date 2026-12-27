# Android 移动端

移动端使用 Kotlin Activity、系统 WebView 与 Chaquopy 内嵌 Python，复用 React + TypeScript 编辑器和 `ApplicationServices` 业务层。应用离线运行，不需要电脑上的后端服务。移动端的薄 API 适配器使用 Python 标准库提供经过会话认证的本机接口，避免引入缺少 Android 二进制轮子的桌面依赖；桌面仍使用 FastAPI。

## 界面与保存

- 工具栏在顶部导航下方，附件在编辑区底部；内容纵向滚动，窄屏自动换行。
- 没有桌面悬浮球和快捷键设置。
- 停笔后自动保存修改，转入后台和主动关闭时再尝试保存。保存失败时可重试或另存为，重启可恢复保存在设备上的草稿。
- 私有 `files/data` 存放临时词集、共享收藏词集及设置。系统文件选择器导入文件为应用内独立副本；“另存为”导出到用户选择的位置。
- Android 卸载会清除应用私有数据，卸载前请导出需要保留的词集。覆盖安装同签名 APK 保留数据。

## 本地构建

准备 JDK 17 或 21、Gradle 8.14.3、Android SDK 36（Build Tools 36.0.0）、Python 3.14、Node.js 与前端依赖。设置 `JAVA_HOME`、`ANDROID_HOME`，并将 Gradle 加入 `PATH`。也可用 `PROMBEE_GRADLE` 指定 Gradle 可执行文件路径。

在项目根目录执行：

```bash
npm --prefix frontend ci
python build_tools/android/build.py
```

输出 `dist/Prombee-<版本>-Android-Debug.apk`，包含 ARM64 真机和 x86_64 模拟器运行库，最低 Android 8.0。Debug APK 仅用于本地验证，不应作为公开发布包。

正式包需要维护者提供固定签名密钥，设置 `PROMBEE_ANDROID_KEYSTORE`、`PROMBEE_ANDROID_STORE_PASSWORD`、`PROMBEE_ANDROID_KEY_ALIAS`、`PROMBEE_ANDROID_KEY_PASSWORD`，然后执行：

```bash
python build_tools/android/build.py --release
```

签名发布包命名为 `Prombee-<版本>-Android.apk`，包含 arm64 与 x86_64。签名材料不提交到仓库。`build_tools/android/build.py` 只执行本地构建；GitHub 的 Android 工作流由维护者手动启动，先验证调试版在模拟器中启动，再用仓库 Secrets 内的固定密钥生成签名安装包。发布工作流检查同一提交上的构建结果，再上传签名 APK 和校验清单。

浏览器中可在开发服务地址后增加 `?mobile=1` 预览手机布局；它不能代替 Android 真机上的文件选择、系统剪贴板、输入法及生命周期验证。

## 移动端前端调试

开发者入口源码在 `frontend/developer/mobile/`，直接嵌入实际移动端编辑器，不复制另一套 UI。

```bash
npm --prefix frontend run dev:mobile
```

打开 http://127.0.0.1:5174/developer/mobile/ ，可以切换手机/平板尺寸、旋转画面、检查横向溢出，也可以独立打开编辑页。前端修改沿用编辑器的保存后刷新机制。后端使用 8766 端口；数据独立保存在 `.cache/prombee/mobile-preview/data/`，与桌面调试和正式数据分离。浏览器不模拟设备上已安装的 Android 应用；应用跳转需要本地构建 APK 后在模拟器或真机验证。

## 复制后应用跳转

在“设置 → 其他”开启“应用跳转”，刷新目标列表，选择已安装且可从桌面启动的应用，随后复制提示词即可打开该应用，再自行粘贴。只检测当前安卓设备上的应用，不检测电脑上的应用。Codex 等如果以网页使用，可以选择“网页地址”并填入实际页面地址，通过默认浏览器打开。

适配层使用 `PackageManager` 查询启动入口，Manifest 通过 `MAIN/LAUNCHER` intent 声明 Android 11+ 的包可见性。共享设置服务持久保存目标，在复制成功后通过系统 Intent 启动；已卸载、停用或被系统禁止的目标会返回错误，不会报告虚假跳转成功。不申请读取全部安装包权限。

## 手机布局

移动端样式集中在 `frontend/public/mobile.css`（`mobile-surface`）。手机顶栏保留编写、复制、设置、词集与轮次，其他页面通过“页面”展开；低频格式选项通过“格式”展开。两个展开区只改变显示状态，保持编辑器节点和当前输入内容。

条目正文与紧凑操作按钮同行，点击居中的等级标记可切换正文或 H1–H6；文件卡片、设置和附件使用可换行布局，320px 小屏附件单列。历史对比按每行的“之前/之后”上下配对，并显示轮次名称。整个页面使用纵向主滚动区；选择弹层在自身范围内滚动，所有滚动条隐藏，底部至顶/至底按钮仍保留。桌面控件 ID 与业务逻辑继续复用，手机布局与桌面固定侧栏样式分开维护。

## 应用内更新

“设置 → 更新”可以检查新版本、后台下载缓存并校验 SHA256。只有点击“一键更新”才会打开安卓系统安装器；首次使用可能需要在系统中允许提示蜂安装应用，返回后再次点击安装即可。取消系统安装不会丢弃已缓存的安装包。安装前校验应用包名、递增版本号和原应用签名，覆盖安装保留数据。发布包继续使用同一维护者签名。

手机顶栏仅保留蜜蜂图标，内容不足一行时自然换行，不出现横向滚动槽。按钮采用紧凑尺寸；长按按钮显示功能说明，移动手指取消提示，长按结束不会同时执行按钮动作。主题位于“设置 → 其他 → 主题”，提供浅色、深色和根据系统三种状态，独立保存到设备设置。

本地浏览器预览支持布局和编辑逻辑，不能验证系统安装授权、签名替换、软键盘或真机文件提供者。Android SDK 缺失时不会把源码检查报告成 APK 编译通过。
