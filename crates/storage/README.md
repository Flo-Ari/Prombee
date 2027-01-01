# prombee-storage

以 Prombee 1.0.7 的 `Prombee TXT 1`、`library.json` v2 和 `提示峰常用词集.txt` 为持久化格式。初始工作区来自本包内置的 1.0.7 seed，运行时无需 Python 或旧版目录。

## 编辑器调用

```rust
use prombee_storage::{Library, data_dir};
let mut lib = Library::open(&data_dir()?)?;
let mut state = lib.load()?;
state["size"] = 16.into();
lib.save(&state)?;
# Ok::<(), anyhow::Error>(())
```

- 每个编辑窗口使用一个 `Library`。打开时创建缺失的注册表，保留旧 `workspace.json`，迁移 v1 时保留 `library-v1-backup.json` 和原文件。无效或暂不可用的词集不参与启动时收藏迁移，之后加载成功时重试。
- `load()` 返回含共享 `common` 的 Workspace，记录词集 ID、版本和 SHA-256 指纹。`save(&state)` 保存到上次载入的 ID。外部编辑或过期版本返回可用 `error.is::<ConflictError>()` 判断的错误。普通保存将收藏独立存放，临时附件仅保留在当前实例中。
- `open_file(path)`、`new_set()`、`save_as(path, &state)` 成功后调用 `load()`。另存使用编辑器快照，自动补 .txt，拒绝覆盖。共享收藏未发生并发变化时同步编辑，冲突时独立副本仍含快照，加载时按旧版收藏迁移规则合并。
- `recovery(&state)` 把未保存快照写入数据目录下的 `recovery/恢复草稿-*.txt`。`backup()` 备份当前已落盘词集和共享收藏。二者均返回独立文件路径，不改变注册表。`restore(backup, target)` 验证备份并注册为新词集，随后用 `load()` 加载。备份包含附件引用，不打包附件文件或整份注册表。
- `load_package(Option<&str>)` 读取指定或活动词集，返回带 `set`、`state`、`revision`、`fingerprint`、`commonRevision`、`commonFingerprint` 的对象。`save_package(&payload)` 接受 `setId`、`state`、`baseRevision`、`baseFingerprint`、`commonRevision`、`commonFingerprint`、可选 `writeId`，返回新版本与指纹。重试仅在写入 ID 与预期完整字节都相同的情况下幂等。这两个低层接口不更新编辑窗口的加载基线。

## 注册表和分组

`snapshot()` 返回含 `temporaryDirectory` 的当前索引。`action(&json!({...}))` 返回更新后的索引。沿用 1.0.7 请求中的 `action` 和下列字段。

| 操作 | 参数 |
| --- | --- |
| createTemporarySet / createSet | 可选 groupId，后者另需 folder、name |
| openSet / activateSet | path 和可选 groupId / id |
| createGroup / renameGroup | name / id、name |
| pinGroup / deleteGroup / reorderGroups | id / id / 全量 ids |
| assignGroup / renameSet / moveSet | id、groupId / id、name / id、folder |
| saveAsSet / recoverSet | id、path，前者复制磁盘内容且不激活，后者另传 state 并激活 |
| deleteSet | id，仅撤销登记，保留文件 |

`open_with_temporary(data, temporary)` 可指定临时词集目录。`data_dir()` 优先使用 PROMBEE_DATA_DIR，桌面端兼容安装目录和用户目录的 data-location.json、Prombee-data 和 data。macOS 无记录时使用用户 Application Support/Prombee/data。需要交互选择时由宿主提供路径，`resolve_data_folder(app, user, explicit, remember)` 支持记住显式位置。Android 宿主直接传私有目录。`application_root()`、`resource_root()` 分别定位可执行文件目录与资源目录。

`read_workspace(path)` 执行扩展名、20 MiB 限制、编码和结构检查。`encode_workspace`、`decode_workspace` 供纯文本转换，独立调用时按需使用 `valid` 检查编辑器状态。`atomic_write` 在目标目录暂存、同步后替换。词集、收藏与注册表分别原子写入，跨文件没有统一提交点。移动操作使用 .rename-pending.json 恢复中断的索引更新。

## 验证

```sh
cargo test -p prombee-storage
cargo test -p prombee-storage --test legacy -- --ignored
cargo clippy -p prombee-storage --all-targets -- -D warnings
```

第二条命令需要 crates/app/tests/fixtures 下的桌面和移动端样本、Python 3 和本地 Git 中的 v1.0.7 提交 f76777f。测试从指定提交导出旧版 backend/prombee 到临时目录，实际调用旧版 Library 和 CommonPrompts，验证双向读写、迁移去重、UTF-8 字节、注册表、跨进程文件锁与冲突。默认 Rust 测试不依赖 Python。
