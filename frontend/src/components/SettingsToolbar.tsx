import { t } from "../editor/i18n";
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
      <button id="floatingButton" role="tab" aria-controls="floatingPanel">
        {t("\n        悬浮球\n      ")}
      </button>
      {!isMobile && <button id="updatesTab" role="tab" aria-controls="updatesPanel">
        {t("\n        更新\n      ")}
        <span className="update-dot" aria-hidden="true"></span>
      </button>}
      <button id="rolesTab" role="tab" aria-controls="rolesPanel">@</button>
      <button id="languageTab" role="tab" aria-controls="languagePanel">{t("语言")}</button>
      <button id="otherTab" role="tab" aria-controls="otherPanel">
        {t("其他")}
      </button>
    </div>
  );
}
