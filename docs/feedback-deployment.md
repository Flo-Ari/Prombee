# Prombee 免登录反馈

设置 → 反馈里的「公开发送」把编辑框中的原文和稳定请求 ID 发往专属 Worker，评论由现有 Prombee GitHub App 的安装身份发布到 Flo-Ari/Prombee #27。Worker 固定 GitHub REST API 主机、仓库与 Issue。App 安装令牌的申请范围是仓库 ID `1447940903` 和 `issues: write`，客户端只配置公开的 Worker 地址。[公开反馈 Issue](https://github.com/Flo-Ari/Prombee/issues/27) · [GitHub App 安装令牌](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) · [Issue 评论 API](https://docs.github.com/en/rest/issues/comments?apiVersion=2026-03-10)

## 协议与重试

- `POST /v2/apps/prombee/feedback` 接受 JSON `{"body":"原文"}` 和 `Idempotency-Key` 请求头。认证头、Cookie、查询参数、额外 JSON 字段和其它项目路径均会被拒绝。请求最多 100,000 字节，正文最多 16,384 个 UTF-8 字节，每个客户端出口 IP 在每个 Cloudflare 机房约 12 次请求／分钟。固定目标的 Durable Object 另设全局发送尝试上限，每 UTC 分钟 12 次、每 UTC 日 60 次。回执查询另有每分钟 12 次全局上限。限额覆盖安装令牌申请失败等可能未生成评论的尝试。公开提交可被自动化调用，共享 IP 也可能触发限流。[Cloudflare Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- Worker 复用现有 SQLite Durable Object 和实例名，v2 使用独立的键前缀。Worker 先持久化待确认状态，再请求 GitHub。评论的原文本身逐字节保留，前面附加一行服务端生成的 Markdown 隐藏回执标记，以及一个空行。GitHub 创建评论只接受正文参数。遇到超时、连接中断或不明确的结果时，重试只查询同一 Issue 的评论回执。若 GitHub 从未创建评论、评论已删除、标记被改动或回执暂时不可见，该请求保留为待确认。确认已拒绝的写入可以安全重试或重新编辑。[GitHub Issue 评论 API](https://docs.github.com/en/rest/issues/comments?apiVersion=2026-03-10) · [Durable Object 持久化与并发](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)
- 客户端在网络请求前保存草稿和 ID。发送结果未确认时，重新打开反馈页可重试同一草稿。旧版带 ID 的草稿会保留原文，并提示先核对公开 Issue。用户选择「继续编辑旧草稿」后，新提交会使用新 ID。v2 Worker 会关闭 v1 路由和 OAuth 回调。将来直接替换正式 Worker 前，需要确认可接受 v1.0.4 的反馈在切换后停止发送。

## 本地验证

```sh
npm ci --prefix frontend
npm run build --prefix frontend
npm ci --prefix cloud/feedback
npm test --prefix cloud/feedback
npm run check --prefix cloud/feedback
```

在装有后端运行依赖和 Chrome 的本机，从仓库根目录执行：

```sh
PROMBEE_PYTHON="$PWD/.venv/bin/python" PROMBEE_FEEDBACK_E2E=1 npm test --prefix cloud/feedback
```

`PROMBEE_PYTHON` 使用绝对路径，或省略它以使用 PATH 中的 Python。Workerd 测试将所有 GitHub 请求替换为本机模拟。端到端测试从新建数据目录的桌面和移动端界面提交，覆盖 GitHub 回执丢失及客户端未收到 Worker 回执。移动端默认通过 Chrome 的移动视口和 Android 使用的 Python 回环服务验证。原生模拟器可使用测试专用 Debug APK，其 Python HTTP 传输指向本机转发端口 48727，并启用 WebView 调试。设置 `PROMBEE_FEEDBACK_ANDROID_CDP` 指向该 WebView 的转发地址。Wrangler 检查只生成预览构建。

## 将来启用所需配置

1. 使用现有 Flo-Ari 专属 GitHub App。在部署机运行 `node verify-installation.js <公开 Client ID> <本地私钥路径>` 核查只安装到 Prombee、权限为 Issues 读写和 Metadata 只读，并取得现有安装编号。该工具只读核验 GitHub 资源，最后撤销临时 Metadata 令牌。v2 无需 OAuth Client Secret、用户授权和 OAuth 回调。[GitHub App JWT](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/obtaining-a-json-web-token-jwt-for-a-github-app)
2. 沿用 `flo-ari-prombee-feedback`、现有 Durable Object 绑定／迁移和限流命名空间。设置 Worker 的 `FEEDBACK_ORIGIN` 为核实过的专属 HTTPS 源地址、`GITHUB_APP_CLIENT_ID` 为现有 Client ID、`GITHUB_INSTALLATION_ID` 为核实的安装编号。把现有 App 的 PKCS#8 PEM 私钥作为 Worker Secret `GITHUB_APP_PRIVATE_KEY` 配置。必要时在受保护的目录用 `openssl pkcs8 -topk8 -nocrypt` 转换格式。[Cloudflare Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
3. 获得单独上线授权后设置 Worker 的 `FEEDBACK_ANONYMOUS_ENABLED=true`。仓库里的 Wrangler 配置默认为 `false`。检查 `GET /v2/healthz` 返回 HTTP 200 和 `{"status":"ok"}`。该探针只检查开关和配置，安装范围由步骤 1 检查。客户端 `backend/prombee/resources/feedback.json` 沿用现有公开地址。如正式源地址变化，需要同步更新客户端的公开地址。
