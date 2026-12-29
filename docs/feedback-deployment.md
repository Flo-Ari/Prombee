# Prombee 反馈部署

Prombee 部署自己的 Worker `flo-ari-prombee-feedback`，沿用 Bookee 验证的 v1 协议。Worker 只接受 `prombee`，固定提交到 Flo-Ari/Prombee #27。授权会话和去重记录保存在该 Worker 的 SQLite Durable Object，限流命名空间 `1447940903` 采用 Prombee 的 GitHub 仓库编号。[公开反馈 Issue](https://github.com/Flo-Ari/Prombee/issues/27)

## 本地验证

在 `cloud/feedback` 中运行以下命令。Workerd 测试替换了全部 GitHub 请求，验证浏览器授权、单仓库令牌权限、固定路由、原文和重试。Wrangler 的 dry run 只编译部署包。

```sh
npm ci
npm test
npm run check
```

## 免费计划部署

1. 使用部署机上已登录的 Wrangler，确认目标 Cloudflare 账户的 Workers 计划为 Free，并在 Workers & Pages 核实该账户的 `workers.dev` 子域。核对 Worker 名称及限流命名空间归 Prombee 使用。正式源地址为 `https://flo-ari-prombee-feedback.<账户子域>.workers.dev`，实际地址以 Cloudflare 部署结果为准。[Workers 子域](https://developers.cloudflare.com/api/workers/subdomains/methods/get/) · [SQLite Durable Objects 的 Free 限额](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [限流命名空间](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
2. 以 Flo-Ari 所有者身份注册专用 GitHub App，以公开注册允许普通用户授权。回调填写步骤 1 的源地址加 `/v1/auth/github`。启用短期用户令牌，关闭 Webhook、Device Flow 和安装时请求用户授权。仓库权限只设置 Issues 读写与 GitHub 所需的 Metadata 只读。安装时选择 Flo-Ari → Only select repositories → Prombee。[注册 GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) · [安装 GitHub App](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app)
3. 在部署机用专用 App 的公开 Client ID 与本地受保护的私钥文件运行 `node verify-installation.js <公开 Client ID> <本地私钥路径>`。工具检查 App 权限、唯一的安装以及安装令牌可访问的全部仓库，验证后撤销临时 Metadata 只读令牌。将工具报告的安装编号用于部署。公开注册状态在 GitHub App 设置页确认。[GitHub App 安装 API](https://docs.github.com/en/rest/apps/apps) · [安装令牌 API](https://docs.github.com/en/rest/apps/installations)
4. 把 `GITHUB_APP_CLIENT_SECRET` 和 `GITHUB_APP_PRIVATE_KEY` 放进工作区之外的受保护 JSON 文件，通过 Wrangler 上传为 Worker Secrets。私钥要求 PKCS#8 PEM，可在受保护目录中使用 `openssl pkcs8 -topk8 -nocrypt -in <私钥路径> -out <PKCS#8 路径>` 转换。部署命令只接收该文件的路径，客户端配置只包含公开源地址。[Cloudflare Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

在 `cloud/feedback` 中使用已核实的账户和变量部署。

```sh
CLOUDFLARE_ACCOUNT_ID="$prombee_account_id" npm exec -- wrangler deploy --strict \
  --var "FEEDBACK_ORIGIN:$prombee_origin" \
  --var "GITHUB_APP_CLIENT_ID:$prombee_github_client_id" \
  --var "GITHUB_INSTALLATION_ID:$prombee_github_installation_id" \
  --secrets-file "$prombee_worker_secrets_file"
```

## 启用客户端

对 Cloudflare 返回的 HTTPS 地址执行 `curl --fail --silent --show-error "$prombee_origin/healthz"`。预期为 HTTP 200 和 `{"status":"ok"}`。健康检查验证 Worker 配置已就绪，GitHub 安装范围由上一步的本地工具单独核验。发送流程通过模拟 GitHub 请求验收。

健康检查通过后，在 `backend/prombee/resources/feedback.json` 的 `origin` 填写该地址，再构建客户端。地址留空时，反馈页保留编辑并停用发送。[Prombee 生产健康检查](https://flo-ari-prombee-feedback.ari3473335390.workers.dev/healthz)
