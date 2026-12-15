import { EdgeNavigation } from "./StatusFooter";

export function Outline() {
  return (
    <aside id="outline" className="outline" aria-label="目录" inert>
      <div className="outline-surface">
        <nav id="outlineEntries" aria-label="标题"></nav>
        <EdgeNavigation id="outlineEdges" label="目录跳转" />
        <div id="outlineResize" tabIndex={0} role="separator"
          aria-label="调整目录宽度" aria-orientation="vertical" aria-controls="outlineEntries"></div>
      </div>
    </aside>
  );
}
