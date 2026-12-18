import { t } from "../editor/i18n";
export function HistoryToolbar() {
  return (
    <div
      id="compareToolbar"
      className="toolbar app-bar"
      role="toolbar"
      aria-label={t("历史设置")}
      hidden={true}
    >
      <label>
        {t("左侧轮次\n        ")}
        <select id="compareLeft"></select>
      </label>
      <label>
        {t("右侧轮次\n        ")}
        <select id="compareRight"></select>
      </label>
      <span className="toolbar-note">{t("红色为删除 · 绿色为新增")}</span>
    </div>
  );
}
