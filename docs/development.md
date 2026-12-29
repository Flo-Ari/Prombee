# 开发与构建

目录职责见 [架构说明](ARCHITECTURE.md)。前端源码、依赖、配置、测试和生成界面均在 `frontend/`，Python 后端在 `backend/prombee/`，构建发布入口在 `build_tools/`。

## 浏览器迭代

在项目根目录执行：

```sh
python3 -m venv --system-site-packages .venv
.venv/bin/python -m pip install -r backend/requirements/development.txt
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend run dev
```

打开 http://127.0.0.1:5173/ 。Vite 实时处理前端修改，API 在 127.0.0.1:8765；修改后端后重启预览。默认开发数据为软件文件夹内的 `data/`，可使用 `backend/prombee/preview.py --data-dir` 指定隔离位置。现有用户数据不得加入 Git。

移动端独立调试：执行 `npm --prefix frontend run dev:mobile`，打开 http://127.0.0.1:5174/developer/mobile/ 。开发者页面源码在 `frontend/developer/mobile/`，使用独立的移动端预览数据。详见 [Android 调试说明](android.md#移动端前端调试)。

## 检查

```sh
npm --prefix frontend test
npm --prefix frontend run build
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
```

## 设置反馈

反馈页显示固定目标 Flo-Ari/Prombee #27。发送方式待定，默认可以编辑反馈，发送按钮停用。[公开反馈 Issue](https://github.com/Flo-Ari/Prombee/issues/27)

如果项目选择应用内 GitHub 授权，`backend/prombee/resources/feedback.json` 的 `clientId` 可用于配置专用 OAuth App 的公开 Client ID。现有设备授权流程仅申请 `public_repo`，由反馈者本人在 GitHub 授权，授权后再点击“公开发送”。GitHub 写入令牌只在本机服务的会话内存中使用。见 [GitHub 设备授权文档](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)。

运行 `python -m unittest discover -s tests -p 'test_feedback.py'` 可验证桌面和 Android 回环接口，测试使用替代的 GitHub 响应。

## 打包

- Red Hat 系 RPM：先构建前端，再执行 `python3 build_tools/linux/build_rpm.py`
- Debian：先构建前端，再执行 `python3 build_tools/linux/build_deb.py`
- macOS：`python build_tools/macos/build.py`，按当前 Mac 的架构生成带卸载入口的 DMG。
- Windows：`build_tools/windows/build.ps1`，还需准备经签名验证的离线 WebView2 组件，完整流程见 Windows 工作流。

构建前端会生成 `frontend/dist/`；它与 `frontend/node_modules/` 均不提交 Git。正式桌面程序使用本地 FastAPI 服务提供已编译界面，无需启动 Vite 或安装 Node.js。
