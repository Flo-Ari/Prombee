export function Outline() {
  return (
    <aside id="outline" className="outline" aria-label="目录" inert>
      <nav id="outlineEntries" aria-label="标题"></nav>
      <div id="outlineResize" tabIndex={0} role="separator"
        aria-label="调整目录宽度" aria-orientation="vertical" aria-controls="outlineEntries"></div>
    </aside>
  );
}
