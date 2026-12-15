import { mountEdgeNavigation } from "./edge-navigation";
import { plain } from "./core";
import { isMobile } from "./platform";
import type { Entry } from "../types/workspace";

export function mountOutline(jump: (id: string) => void) {
  const panel = document.getElementById("outline")!;
  const entries = document.getElementById("outlineEntries")!;
  const resize = document.getElementById("outlineResize")!;
  const button = document.getElementById("outlineToggle")!;
  const edges = mountEdgeNavigation(document.getElementById("outlineEdges")!, () =>
    panel.dataset.open === "true" ? entries : null, entries);
  const collapsed = new Set<string>();
  let selected = "";
  let open = false;
  let previous = "";
  let preferredWidth: number | undefined;
  const workspace = panel.parentElement!;
  function measureWidth() {
    const available = workspace.clientWidth;
    const limit = Math.floor(available * (isMobile ? .6 : .45));
    const sidebar = parseFloat(window.getComputedStyle(panel).getPropertyValue("--app-bar-sidebar-width")) || 90;
    const normal = isMobile ? available / 3 : sidebar * 2;
    panel.style.setProperty("--outline-width", Math.min(limit, Math.max(72, preferredWidth ?? normal)) + "px");
  }
  if (window.ResizeObserver) new window.ResizeObserver(measureWidth).observe(workspace);
  let drag: { pointer: number; x: number; width: number } | null = null;

  function show(editing: boolean, nodes: Entry[]) {
    const visible = open && editing;
    if (visible && panel.dataset.open !== "true") measureWidth();
    panel.toggleAttribute("data-inactive", !editing);
    panel.dataset.open = String(visible);
    panel.toggleAttribute("inert", !visible);
    button.setAttribute("aria-pressed", String(open));
    if (!visible) {
      edges.update();
      return;
    }
    const headings = nodes.filter(node => node.kind === "heading")
      .map(node => ({ id: node.id, level: node.level, title: plain(node.html).trim() || "空标题" }));
    const signature = JSON.stringify([headings, [...collapsed], selected]);
    if (signature === previous) {
      edges.update();
      return;
    }
    previous = signature;
    const ancestors: typeof headings = [];
    const rows = headings.map((heading, index) => {
      while (ancestors.length && ancestors.at(-1)!.level >= heading.level) ancestors.pop();
      const row = document.createElement("div");
      row.className = "outline-row";
      row.hidden = ancestors.some(parent => collapsed.has(parent.id));
      ancestors.push(heading);
      row.dataset.selected = String(selected === heading.id);
      row.style.setProperty("--heading-indent", String(heading.level - 1));
      row.style.setProperty("--heading-size", 18 - heading.level + "px");
      row.style.setProperty("--heading-fade", (heading.level - 1) * 9 + "%");
      if (headings[index + 1]?.level > heading.level) {
        const fold = document.createElement("button");
        fold.type = "button";
        fold.className = "outline-fold";
        const expanded = !collapsed.has(heading.id);
        fold.setAttribute("aria-expanded", String(expanded));
        fold.setAttribute("aria-label", (expanded ? "收起 " : "展开 ") + heading.title);
        fold.textContent = expanded ? "▾" : "▸";
        fold.onclick = () => {
          if (expanded) collapsed.add(heading.id);
          else collapsed.delete(heading.id);
          show(editing, nodes);
          (entries.children[index]?.querySelector(".outline-fold") as HTMLElement)?.focus();
        };
        row.append(fold);
      }
      const item = document.createElement("button");
      item.type = "button";
      item.className = "outline-entry";
      item.textContent = heading.title;
      item.title = heading.title;
      if (selected === heading.id) item.setAttribute("aria-current", "location");
      item.onclick = () => {
        selected = heading.id;
        for (const entry of entries.querySelectorAll<HTMLElement>(".outline-row")) {
          const current = entry === row;
          entry.dataset.selected = String(current);
          const link = entry.querySelector(".outline-entry")!;
          if (current) link.setAttribute("aria-current", "location");
          else link.removeAttribute("aria-current");
        }
        jump(heading.id);
      };
      row.append(item);
      return row;
    });
    entries.replaceChildren(...rows);
    edges.update();
  }

  function setWidth(width: number) {
    preferredWidth = width;
    measureWidth();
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
