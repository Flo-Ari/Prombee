import { isMobile } from "../editor/platform";
import { interfaceLanguage, languageOptions, t } from "../editor/i18n";

export function LanguageSurface() {
  return (
    <section id="languagePanel" className="settings-card" role="tabpanel"
      aria-labelledby="languageTab" hidden>
      <h2><label htmlFor="interfaceLanguage">{t("界面语言")}</label></h2>
      <select id="interfaceLanguage" data-native={isMobile ? undefined : ""} defaultValue={interfaceLanguage}>
        {languageOptions.map(({ code, name }) => (
          <option key={code} value={code} lang={code}>{name}</option>
        ))}
      </select>
      <p id="languageStatus" role="status"></p>
    </section>
  );
}
