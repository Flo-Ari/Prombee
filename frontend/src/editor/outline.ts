import { plain } from "./core";
import { isMobile } from "./platform";
import type { Entry } from "../types/workspace";

export function mountOutline(jump: (id: string) => void) {
  const panel = document.getElementById("outline")!;
  const entries = document.getElementById("outlineEntries")!;
  const resize = document.getElementById("outlineResize")!;
  const button = document.getElementById("outlineToggle")!;
  let open = false;
  let previous = "";
  let drag: { pointer: number; x: number; width: number } | null = null;

  function show(editing: boolean, nodes: Entry[]) {
    const visible = open && editing;
    panel.dataset.open = String(visible);
    panel.toggleAttribute("inert", !visible);
    button.setAttribute("aria-pressed", String(open));
    if (!visible) return;
    const headings = nodes.filter(node => node.kind === "heading")
      .map(node => ({ id: node.id, level: node.level, title: plain(node.html).trim() || "空标题" }));
    const signature = JSON.stringify(headings);
    if (signature === previous) return;
    previous = signature;
    entries.replaceChildren(...headings.map(heading => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "outline-entry";
      item.style.setProperty("--heading-indent", String(heading.level - 1));
      item.textContent = heading.title;
      item.title = heading.title;
      item.onclick = () => jump(heading.id);
      return item;
    }));
  }

  function setWidth(width: number) {
    const available = panel.parentElement!.clientWidth;
    const max = Math.max(72, Math.floor(available * (isMobile ? .6 : .45)));
    panel.style.setProperty("--outline-width", Math.max(72, Math.min(max, width)) + "px");
  }
  resize.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag = { pointer: event.pointerId, x: event.clientX, width: panel.getBoundingClientRect().width };
    panel.dataset.resizing = "";
    resize.setPointerCapture(event.pointerId);
  };
  resize.onpointermove = event => {
    if (drag?.pointer === event.pointerId) setWidth(drag.width + event.clientX - drag.x);
  };
  resize.onlostpointercapture = () => {
    drag = null;
    delete panel.dataset.resizing;
  };
  resize.onkeydown = event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setWidth(panel.getBoundingClientRect().width + (event.key === "ArrowRight" ? 12 : -12));
  };

  return { show, toggle() { open = !open; } };
}
