# 提示蜂 · Prombee

轻量级提示词编辑器，让项目每一轮迭代的要求都有条理、可复用、可对比。

提示词毫无章法，乱得自己都看不懂？使用提示蜂，爽写 Markdown！

某个地方老出错，每次都要描述修改位置？直接在模板里写提示词，不用再重新描述！

常用的提示词找半天？存入常用提示词，省心省力！

额度不够用了？保存提示词，下一次接着用！

一堆项目都要写提示词，会话切来切去直接崩溃？词集、轮次、分组管理让你只手遮天！

提示蜂，你的提示词小帮手。在等待智能体处理时，继续整理下一轮提示词。

## 安装方法

前往 [下载页面](https://github.com/Flo-Ari/Prombee/releases)，选择对应系统的安装包。文件名中的“版本号”以发布页为准。

| 系统 | 下载文件 | 安装方式 |
| --- | --- | --- |
| Windows 10 22H2 / 11，64 位 Intel / AMD | `Prombee-版本号-Windows-x64-Setup.exe` | 双击安装，包含 WebView2 运行环境与系统卸载入口 |
| Red Hat 系 Linux | `Prombee-版本号-Linux-RedHat-noarch.rpm` | `sudo dnf install ./下载文件.rpm` |
| Debian / Ubuntu | `Prombee-版本号-Linux-Debian-all.deb` | `sudo apt install ./下载文件.deb` |
| macOS，Apple Silicon（M 系列） | `Prombee-版本号-macOS-arm64-Installer.dmg` | 将应用拖入 Applications |
| macOS，Intel | `Prombee-版本号-macOS-x86_64-Installer.dmg` | 将应用拖入 Applications |
| Android，arm64 / x86_64 | `Prombee-版本号-Android.apk` | 在设备上打开 APK，按系统提示确认安装 |

Linux 需要系统仓库提供 Python 3.10+、FastAPI、Uvicorn、GTK 4、WebKitGTK 6 与 XWayland；请先确认所用发行版提供这些依赖。RPM 格式不代表兼容所有 Red Hat 系统版本。安装后从应用菜单打开“提示蜂”，也可运行 `prombee`。

macOS 安装包提供 Apple Silicon 与 Intel 两种架构，将 DMG 中的应用拖入 Applications 安装。安装包尚未经 Apple 公证，首次打开可能需要按照 [Apple 说明](https://support.apple.com/en-us/102445) 在“系统设置 → 隐私与安全”中单独确认打开。

### 更新与卸载

联网启动后自动检查并缓存可用更新，不会在下载时要求管理员密码。在“设置 → 更新”中确认安装；也可下载新安装包，覆盖原安装位置。Android 安装更新时可能需要允许安装来自本应用的软件。

Windows 在“设置 → 应用”中卸载；Linux 从应用菜单选择“卸载提示蜂”或运行 `prombee-uninstall`。完整卸载会删除本地词集、附件、设置与缓存，卸载前请另存需要保留的词集。Android 使用系统卸载功能。详见 [卸载说明](docs/UNINSTALL.md)。

## 保存与携带

词集以 UTF-8 `.txt` 单文件保存，包含轮次、模板、条目层级及编辑状态，可用记事本查看。首次启动自动创建临时词集，重启会恢复最近打开的词集、轮次和编辑位置；普通词集与另存为由你选择保存位置。

默认常用提示词包含 X 上的热门提示词、Matt 的提示词和土豆姐的提示词。常用提示词单独保存在数据目录中的 `提示峰常用词集.txt`。跨设备时，请携带词集文件、常用词集及需要的附件。

桌面优先使用软件旁的 `data` 目录或已记住的位置；安装目录不可写时使用用户应用数据目录。移动端使用应用私有数据目录，每 10 秒自动保存。超长粘贴内容可转为临时附件，需要长期保留时请右键另存。

## 具体功能

- **结构化编写**：Markdown 标题、正文列表、折叠层级、拖动排序，模板快速创建新轮次。
- **按需复制**：排除条目或空项，预览 Markdown，复制单个层级或整份提示词。
- **迭代管理**：词集分组、轮次切换、历史对比，常用提示词跨词集复用。
- **附件**：图片、文档、文件与长文本附件，支持拖入、粘贴及引用。
- **编辑工具**：字体、字号、颜色、粗体、斜体、撤销重做、语音输入与成对符号。
- **个性设置**：浅色与深色主题、自定义快捷键、复制后应用跳转；桌面提供机械蜂悬浮球。

桌面默认快捷键：`Ctrl+Q` 添加条目，`Ctrl+G` 更改条目等级，`Ctrl+D` 返回编写，`Ctrl+P` 复制提示词，`Ctrl+N` 新增轮次，`Ctrl+E` 收放条目，`Ctrl+S` 保存。可在“设置 → 快捷键”中修改。

## 许可证

[Apache License 2.0](LICENSE)。随附第三方组件保留各自许可证。
