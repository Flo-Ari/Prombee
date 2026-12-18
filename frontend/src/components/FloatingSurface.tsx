import { t } from "../editor/i18n";
export function FloatingSurface() {
  return (
    <section
      id="floatingPanel"
      className="settings-card"
      role="tabpanel"
      aria-label={t("悬浮球设置")}
      hidden={true}
    >
      <h2>{t("悬浮球")}</h2>
      <div className="floating-actions">
        <label className="setting-switch">
          <input
            id="floatingEnabled"
            type="checkbox"
            role="switch"
            defaultChecked={true}
          />
          {t("启用悬浮球")}
        </label>
      </div>
      <p id="floatingStatus" role="status"></p>
    </section>
  );
}
