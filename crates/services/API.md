# prombee-services 集成

所有接口都位于 `prombee_services`。下文的 `data: &Path` 是应用数据目录，`Value` 是 `serde_json::Value`，`Result` 来自 anyhow。偏好和附件索引沿用原有 JSON 文件。原生宿主负责路径选择、覆盖确认、剪贴板、窗口通知、录音与 UI 刷新。需要扫描目录、访问网络、调用系统程序或复制大文件的同步接口建议放入后台线程。

## 附件

```rust
let entry = prombee_services::attach(data, file)?;
let mut store = prombee_services::Attachments::new(data)?;
let scope = vec![entry["id"].as_str().unwrap().to_owned()];
let second = store.import(second_path, &scope)?;
```

- `attach(data, file: &Path) -> Result<Value>` 直接返回持久对象，包含 id、name、originalName、path、size、type。此入口的作用域为空。需要按当前图库重名编号时使用 `import(&mut self, file: &Path, scope: &[String])`。
- 保留同一个 Attachments 实例即可管理临时文件。`add(&mut self, name: &str, input: impl Read, size: u64, temporary: bool, scope: &[String]) -> Result<Value>` 上限为 512 MiB。临时附件含 temporary=true，实例释放时清理。
- `get(id: &str)`、`paths(ids: &[String])`、`save_as(id: &str, destination: &Path)` 分别返回 Result 包装的对象、去重路径列表、目标路径。保存前由原生对话框确认覆盖。仅向这些方法传入已登记的 ID。
- `action(&mut self, p: &Value) -> Result<Value>` 返回含 attachments 数组的对象。action 可为 lookup 或 attach（传 ids）、paths（传 paths）或 references（传 text）。可选 scope 是当前图库 ID 数组。直接调用 `references(text, None)` 可对所有登记名称匹配。
- 词集保存成功后调用 `remember(&mut self, state: &Value, set_id: &str)`，加载并合并 common 后调用 `restore(&self, state: &mut Value, set_id: &str)`。传入词集内部 state，公共临时附件跨词集共享。

## 设置和技能

`preferences::load(data, resource: &str) -> Result<Value>` 与 `preferences::write(data, resource: &str, p: &Value) -> Result<Value>` 接受以下资源。

| resource | 写入字段 |
| --- | --- |
| display | width 为 420 到 2400 的数值 |
| floating | enabled 控制悬浮球。窗口吸附、方向与位置使用 preferences::floating(data) 和 save_floating(data, patch)，完整字段为 enabled、orb_enabled、direction、position |
| shortcuts | bindings 要包含 shortcuts::IDS 所有项目，空字符串表示禁用。初始空映射由界面补默认值，旧版设置加载时迁移到 v5 |
| other | 按下方 action 写入。读取仅返回偏好，preferences::snapshot(data)? 额外返回 windows 和 applications |

other 操作沿用旧服务的请求体。

- markdown 传 recognizeMarkdown，pairs 传 pairDelimiters。autoSort、collapseEmptyHeadings、language、theme 传同名字段。
- agent 传 targetAgent，skillFolder 传 targetAgent 和 folder。role 传 operation（add、rename、delete）、name，改名时再传 replacement。
- save 传 enabled 和 target，可选 recognizeMarkdown。target 可为 null、含 kind=url 和 url 的对象、清单内窗口或应用对象。复制成功后调用 jump，检查返回的 jumped。Linux 的窗口激活使用 X11，应用和网页使用 gio，Windows 使用 Win32，macOS 支持打开应用和网页。纯 Wayland 与 macOS 无窗口枚举。
- `preferences::reset(data)?` 仅重置四类偏好，清空词集需宿主另行调用存储层。`skills::list(data, project: Option<&Path>) -> Result<Value>` 的 project 传词集所在目录。每次调用只读扫描技能元数据，不执行技能。

## 反馈

`feedback::target(data) -> Value` 返回仓库、议题、可用性和现有草稿。`feedback::action(data, p: &Value) -> Result<Value>` 支持 edit-legacy 以及 send。send 会向旧配置指定的生产 Worker 提交，必须由用户触发。传入 32 位小写十六进制 id 和最多 16384 字节的 body。服务会在提交前持久化草稿，重试同一正文会复用旧 ID。按返回的 status 处理 sent、retry、rate-limited、unavailable、rejected、conflict、legacy-pending、draft-unavailable 或 invalid。

## 语音

每个会话持有一个 `speech::Speech::new(data)`，用 `status() -> Value` 轮询，`action(&mut self, p: &Value) -> Result<Value>` 支持以下请求。

- start 和 stop 调用系统听写。Windows 使用 Win+H，Linux 优先 nerd-dictation，然后尝试已安装的 IBus 语音引擎。文字直接进入当前输入框。退出时 Drop 会停止听写。
- selectLanguage 传 language（auto、zh、en），selectModel 传 model（auto、zh、en、en-in、ja、custom）。downloadModel 传具体 model，custom 还需要 HTTP(S) ZIP 地址 url。下载在后台运行，轮询 models 下的对应项，状态有 missing、downloading、preparing、ready、error。
- `archive(id: &str) -> Result<PathBuf>` 返回兼容旧版的 tar.gz 路径，内置模型传模型键，自定义模型传 models.custom.archiveId。下载内置模型时校验固定 SHA-256，自定义模型仅检查格式和大小。
- 如宿主提供可信的 Vosk C 动态库与模型，可在后台调用 `unsafe speech::recognize(library: &Path, archive: &Path, pcm: &[i16], rate: u32) -> Result<String>`。库路径必须是宿主控制的绝对路径，输入为单声道有符号 16 位采样和 Hz。宿主选择具体模型并提供音频。此函数每次解包并识别一段音频，不随包分发 Vosk 或驱动麦克风。不要把不可信下载或用户文本直接作为动态库路径。

## 更新

持有 `updater::Updater::new(data, mode: &str, build: u32)`，使用 `snapshot() -> Value` 和 `action(&self, action: &str) -> Result<Value>`。当前版本取 workspace 版本，build 为发布修订号，首次为 1。

1. 开发版和未安装版本用 source，正式桌面安装版可调用 `updater::platform_mode()`。支持 deb、rpm、windows、macos-arm64、macos-x86_64。可显式指定 android 获取 APK 缓存，安装需交给系统包管理界面。
2. startup 启动一次后台校验、检查与缓存。source 跳过自动检查。check 手动检查，download 手动重试。轮询 status、progress、latest、latestBuild、cached、lastError。离线有已校验缓存时仍可进入 ready。
3. 只有明确确认后调用 install。Linux 经 pkexec 授权，进入 installed 后调用 restart。Windows 安装会直接进入 restart。收到 restart 时宿主应保存并退出，辅助进程会等待旧进程退出并保留 PROMBEE_DATA_DIR。macOS 进入 installer 后由用户在 DMG 窗口完成替换。关闭时调用 close 或释放实例。

## 验证

```sh
cargo test -p prombee-services
cargo clippy -p prombee-services --all-targets -- -D warnings
cargo fmt -p prombee-services --check
```

测试使用临时目录、回环 HTTP 服务和模拟响应。不会提交生产反馈、拉取正式发行包或调用系统安装授权。真实跨平台安装、桌面切换、听写及原生 Vosk 库仍需在目标设备验证。
