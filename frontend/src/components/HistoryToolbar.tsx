import { shortLabel, t } from "../editor/i18n";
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
        {shortLabel("左侧轮次")}
        <select id="compareLeft" aria-label={t("左侧轮次")}></select>
      </label>
      <label>
        {shortLabel("右侧轮次")}
        <select id="compareRight" aria-label={t("右侧轮次")}></select>
      </label>
      <span className="toolbar-note">{t("红色为删除 · 绿色为新增")}</span>
    </div>
  );
}
