import { interfaceLanguage, languageOptions, t } from "../editor/i18n";

export function LanguageSurface() {
  return (
    <section id="languagePanel" className="settings-card" role="tabpanel"
      aria-labelledby="languageTab" hidden>
      <h2>{t("语言")}</h2>
      <div className="language-options" role="group" aria-label={t("界面语言")}>
        {languageOptions.map(({ code, name }) => (
          <button key={code} data-interface-language={code} lang={code}
            className="button-state" type="button" aria-pressed={code === interfaceLanguage}>
            {name}
          </button>
        ))}
      </div>
      <p id="languageStatus" role="status"></p>
    </section>
  );
}
