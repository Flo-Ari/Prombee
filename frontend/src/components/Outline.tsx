import { t } from "../editor/i18n";
import { EdgeNavigation } from "./StatusFooter";

export function Outline() {
  return (
    <aside id="outline" className="outline" aria-label={t("目录")} inert>
      <div className="outline-surface">
        <nav id="outlineEntries" aria-label={t("标题")}></nav>
        <EdgeNavigation id="outlineEdges" label={t("目录跳转")} />
        <div id="outlineResize" tabIndex={0} role="separator"
          aria-label={t("调整目录宽度")} aria-orientation="vertical" aria-controls="outlineEntries"></div>
      </div>
    </aside>
  );
}
