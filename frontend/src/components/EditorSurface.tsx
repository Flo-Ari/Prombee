import { isMobile } from "../editor/platform";
import { Outline } from "./Outline";
export function EditorSurface() {
  return (
    <section id="editorPanel" role="tabpanel">
      {isMobile && <Outline />}
      <article id="paper" aria-label="提示词编辑区"></article>
    </section>
  );
}
