import { shortLabel, t } from "../editor/i18n";
export function PreviewToolbar() {
  return (
    <div
      id="previewToolbar"
      className="toolbar app-bar"
      role="toolbar"
      aria-label={t("预览设置")}
      hidden={true}
    >
      <input id="previewMode" type="hidden" defaultValue="rendered" />
      <button id="previewRendered" aria-pressed="true" aria-label={t("Markdown 预览")} title={t("Markdown 预览")}>
        {shortLabel("Markdown 预览")}
      </button>
      <button id="previewRaw" aria-pressed="false" aria-label={t("原始 Markdown")} title={t("原始 Markdown")}>
        {shortLabel("原始 Markdown")}
      </button>
    </div>
  );
}
