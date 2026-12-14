import { isMobile } from "../editor/platform";
export function UpdatesSurface() {
  return (
    <section
      id="updatesPanel"
      className="settings-card"
      role="tabpanel"
      aria-label="版本更新"
      hidden={true}
    >
      <h2>{"版本更新"}</h2>
      <p>
        {"\n          当前版本 "}
        <strong id="currentVersion">{"—"}</strong>
      </p>
      <p id="latestVersion"></p>
      <p id="updateStatus" role="status" aria-live="polite"></p>
      <progress
        id="updateProgress"
        max="100"
        defaultValue="0"
        hidden={true}
      ></progress>
      <div className="update-actions">
        <button id="checkUpdate" hidden={isMobile}>{"更新"}</button>
        <button id="installUpdate" className="primary" hidden={!isMobile} title={isMobile ? "检查、下载并校验更新，在系统中确认安装" : undefined}>
          更新{isMobile && <span className="update-dot" aria-hidden="true" />}
        </button>
      </div>
    </section>
  );
}
