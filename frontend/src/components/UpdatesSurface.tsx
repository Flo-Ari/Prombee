import { t } from "../editor/i18n";
export function UpdatesSurface() {
  return (
    <section
      id="updatesPanel"
      className="settings-card"
      role="tabpanel"
      aria-label={t("版本更新")}
      hidden={true}
    >
      <h2>{t("版本更新")}</h2>
      <p>
        {t("\n          当前版本 ")}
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
        <button id="checkUpdate">{t("检查更新")}</button>
        <button id="installUpdate" className="primary" disabled title={t("安装已检查到的更新")}>{t("启动更新")}</button>
      </div>
    </section>
  );
}
