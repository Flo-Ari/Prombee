# Prombee v1.0.7 反馈后端发布说明

本目录是独立 Cargo 工作区。Worker 和 FeedbackLedger 由 workers-rs 构建，安装范围核验工具为原生 Rust 程序。Wrangler 入口为 worker-build 自动生成的 `build/index.js`。生成文件不入库。Node 依赖仅用于测试和打包。

## 本地复现

在 cloud/feedback 下运行，使用 Rust 1.101、Node 26 和锁文件中的依赖。

```sh
rustup target add wasm32-unknown-unknown
cargo install worker-build --version 0.10.0 --locked
npm --prefix "$PWD" ci
npm --prefix "$PWD" test
WRANGLER_SEND_METRICS=false npm --prefix "$PWD" run check
```

测试使用临时生成的 RSA 密钥、临时 SQLite 账本和本地 GitHub 替身。测试专用的读写方法只在 Miniflare 内注册。check 只做 Wrangler dry-run。单独构建可运行 `worker-build --release --no-opt`。

本次 Linux 本地验证结果如下。

- Rust 单测 4 项通过，覆盖请求字节边界、身份、计数桶及安装范围和撤销令牌的成功与失败分支。
- Miniflare 13 项通过，包括直接加载生成类、跨重启去重、读取旧 JS pending 记录、回写普通对象、并发限流和分页核对。旧桌面及移动端 E2E 依赖 Python 主机与浏览器环境，默认跳过 1 项，未验证新客户端。
- 原生和 wasm32 Clippy 均通过。Wrangler dry-run 包大小 1072.67 KiB，gzip 289.71 KiB，识别原 Durable Object 和限流绑定。
- 未连接实际 GitHub App，未使用真实密钥、发帖、部署或检查线上数据和配置。模拟测试无法证明线上迁移和真实网络超时行为。

## 发布与回退

1. 沿用原 Worker 名称、FEEDBACK 绑定、FeedbackLedger 类、SQLite 迁移 v1 和限流命名空间 1447940903。对象名仍为 `/repos/Flo-Ari/Prombee/issues/27`。无需新建对象、重放迁移或清空账本。
2. 仅在获准的部署环境用 `cargo run --locked -p verify-installation -- <公开客户端ID> <私钥文件路径>` 替代旧文档的 Node 核验命令。该命令会访问 GitHub，签发并尝试撤销临时 Metadata 只读令牌。要求 Flo-Ari 的唯一活动安装仅选 Prombee，权限仅 Issues 写和 Metadata 读。
3. 保持 FEEDBACK_ORIGIN 为原专属 workers.dev HTTPS 源，核对 GITHUB_APP_CLIENT_ID 和 GITHUB_INSTALLATION_ID。GITHUB_APP_PRIVATE_KEY 仅以 PKCS#8 PEM Secret 提供。默认 FEEDBACK_ANONYMOUS_ENABLED=false，只有授权发布时显式开启。保持预览和观测关闭。
4. 保留原版本以便回退。启用后可用 GET /v2/healthz 检查入口配置，该请求不验证上游写权限。POST /v2/apps/prombee/feedback 会公开发帖，不作生产探测。客户端仍用 32 位小写十六进制 Idempotency-Key 和唯一 body 字段。每 IP 每分钟 12 次，全局写预算每分钟 12 次、每天 60 次，核对每分钟 12 次。
5. 异常时关闭匿名开关并回退原 Worker 版本，保留同一账本及 v2:operation:*、v2:rate:*、v2:github-retry-after。pending 只按原标记回查，未确认时继续使用原提交 ID。不要删除记录或换 ID 重发。
