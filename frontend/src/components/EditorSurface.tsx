import { t } from "../editor/i18n";
export function EditorSurface() {
  return (
    <section id="editorPanel" role="tabpanel">
      <article id="paper" aria-label={t("提示词编辑区")}></article>
    </section>
  );
}
