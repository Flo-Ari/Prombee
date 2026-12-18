import { t } from "./i18n";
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
  let measuredWidth = 0;
  const workspace = panel.parentElement!;
  const paper = workspace.querySelector<HTMLElement>("#paper");
  const scroller = paper?.closest("main");
  let heldRows: HTMLElement[] = [];
  let rowWidthTimer: ReturnType<typeof setTimeout> | undefined;
  function releaseRowWidth() {
    if (!paper?.hasAttribute("data-outline-moving")) return;
    clearTimeout(rowWidthTimer);
    paper.removeAttribute("data-outline-moving");
    paper.style.removeProperty("--outline-row-width");
    for (const row of heldRows) row.removeAttribute("data-outline-row-held");
    heldRows = [];
  }
  function holdRowWidth() {
    if (!paper || !scroller) return;
    if (!paper.hasAttribute("data-outline-moving")) {
      const rows = [...paper.querySelectorAll<HTMLElement>(":scope > .row:not([hidden])")];
      const width = rows[0]?.getBoundingClientRect().width;
      if (!width) return;
      // Reflow visible entries with the moving edge. Lay out distant text once, after settling.
      const viewport = scroller.getBoundingClientRect();
      const buffer = viewport.height / 2;
      heldRows = rows.filter(row => {
        const bounds = row.getBoundingClientRect();
        return bounds.bottom < viewport.top - buffer || bounds.top > viewport.bottom + buffer;
      });
      if (!heldRows.length) return;
      paper.style.setProperty("--outline-row-width", width + "px");
      paper.setAttribute("data-outline-moving", "");
      for (const row of heldRows) row.setAttribute("data-outline-row-held", "");
    }
    clearTimeout(rowWidthTimer);
    rowWidthTimer = setTimeout(releaseRowWidth, 360);
  }
  panel.addEventListener("transitionend", event => {
    if (event.target === panel && event.propertyName === "width") releaseRowWidth();
  });
  function measureWidth() {
    const available = workspace.clientWidth;
    const limit = Math.floor(available * (isMobile ? .6 : .45));
    const sidebar = parseFloat(window.getComputedStyle(panel).getPropertyValue("--app-bar-sidebar-width")) || 90;
    const normal = isMobile ? available / 3 : sidebar * 2;
    measuredWidth = Math.min(limit, Math.max(72, preferredWidth ?? normal));
    workspace.style.setProperty("--outline-width", measuredWidth + "px");
  }
  if (window.ResizeObserver) new window.ResizeObserver(measureWidth).observe(workspace);
  let drag: { pointer: number; x: number; width: number } | null = null;

  function show(editing: boolean, nodes: Entry[]) {
    const visible = open && editing;
    if (!editing) releaseRowWidth();
    else if (visible !== (panel.dataset.open === "true")) holdRowWidth();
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
      .map(node => ({ id: node.id, level: node.level, title: plain(node.html).trim() || t("空标题") }));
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
        fold.setAttribute("aria-label", (expanded ? t("收起 ") : t("展开 ")) + heading.title);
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
    releaseRowWidth();
    drag = { pointer: event.pointerId, x: event.clientX, width: panel.getBoundingClientRect().width };
    panel.dataset.resizing = "";
    setWidth(drag.width);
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
    setWidth(measuredWidth + (event.key === "ArrowRight" ? 12 : -12));
  };

  return { show, toggle() { open = !open; } };
}
