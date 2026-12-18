import { t } from "../editor/i18n";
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
      <button id="previewRendered" aria-pressed="true">
        {t("Markdown 预览")}
      </button>
      <button id="previewRaw" aria-pressed="false">
        {t("原始 Markdown")}
      </button>
    </div>
  );
}
