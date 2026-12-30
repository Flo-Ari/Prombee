import { shortLabel, t } from "../editor/i18n";
import { isMobile } from "../editor/platform";
// Existing markup and identifiers are preserved for desktop integration.
export function SettingsToolbar() {
  return (
    <div
      id="settingsToolbar"
      className="toolbar app-bar"
      role="tablist"
      aria-label={t("设置分类")}
      hidden={true}
    >
      <button id="shortcutsTab" role="tab" aria-controls="shortcutsPanel">
        {t("\n        快捷键\n      ")}
      </button>
      <button id="floatingButton" role="tab" aria-controls="floatingPanel" aria-label={t("悬浮球")} title={t("悬浮球")}>
        {shortLabel("悬浮球")}
      </button>
      {!isMobile && <button id="updatesTab" role="tab" aria-controls="updatesPanel">
        {t("\n        更新\n      ")}
        <span className="update-dot" aria-hidden="true"></span>
      </button>}
      <button id="rolesTab" role="tab" aria-controls="rolesPanel" aria-label={t("@ 角色")} title={t("@ 角色")}>@</button>
      <button id="languageTab" role="tab" aria-controls="languagePanel">{t("语言")}</button>
      <button id="speechSettingsTab" role="tab" aria-controls="speechSettings">{t("语音")}</button>
      <button id="feedbackTab" role="tab" aria-controls="feedbackPanel">{t("反馈")}</button>
      <button id="otherTab" role="tab" aria-controls="otherPanel">
        {t("其他")}
      </button>
    </div>
  );
}
