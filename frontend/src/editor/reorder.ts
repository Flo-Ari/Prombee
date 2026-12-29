import { scopeEnd } from "./core";

// Move complete subtrees without changing their levels or dropping hidden children.
export function moveSubtree(nodes, id, targetId, after = false) {
  const start = nodes.findIndex((n) => n.id === id),
    target = nodes.findIndex((n) => n.id === targetId);
  if (start < 0 || target < 0) return false;
  const end = scopeEnd(nodes, start);
  if (target >= start && target < end) return false;
  let insert = after ? scopeEnd(nodes, target) : target;
  if (insert === end || insert === start) return false;
  const block = nodes.splice(start, end - start);
  if (insert > end) insert -= block.length;
  nodes.splice(insert, 0, ...block);
  return true;
}

export function siblingTargets(nodes, id) {
  const source = nodes.find(node => node.id === id);
  const ancestors = [];
  const candidates = [];
  let parent;
  for (const node of nodes) {
    if (node.kind === "heading") {
      while (ancestors.length && ancestors.at(-1).level >= node.level) ancestors.pop();
    }
    const enclosing = ancestors.at(-1);
    if (node.id === id) parent = enclosing;
    else if (node.kind === source?.kind && (node.kind === "item" || node.level === source.level))
      candidates.push({ id: node.id, enclosing });
    if (node.kind === "heading") ancestors.push(node);
  }
  return new Set(candidates.filter(candidate => candidate.enclosing === parent).map(candidate => candidate.id));
}

// Mobile reserves the handle for a hold; elsewhere desktop text gestures stay native.
export function bindHoldDrag(
  row,
  { start, move, end, mobile = false, holdSelector = null },
  handle = null,
) {
  if (mobile) handle.addEventListener("contextmenu", event => event.preventDefault());
  row.addEventListener("pointerdown", (event) => {
    const onHandle = handle?.contains(event.target);
    if (event.button !== 0 || event.isPrimary === false) return;
    if (mobile ? !onHandle : event.pointerType === "touch") return;
    if (!onHandle && event.target.closest("button,input,select,a") &&
        !(holdSelector && event.target.closest(holdSelector))) return;
    const x = event.clientX,
      y = event.clientY,
      capture = mobile ? handle : row;
    let dragging = false,
      timer;
    const begin = () => {
      if (!row.isConnected || start(x, y) === false) return;
      dragging = true;
      window.getSelection()?.removeAllRanges();
      try {
        capture.setPointerCapture?.(event.pointerId);
      } catch {
        /* Synthetic test events have no active pointer. */
      }
    };
    const motion = (e) => {
      if (e.pointerId !== event.pointerId) return;
      if (!dragging) {
        if (Math.hypot(e.clientX - x, e.clientY - y) > 6) clearTimeout(timer);
        return;
      }
      e.preventDefault();
      move(e.clientX, e.clientY);
    };
    const finish = (e) => {
      if (e.type !== "blur" && e.pointerId !== event.pointerId) return;
      clearTimeout(timer);
      window.removeEventListener("blur", finish);
      document.removeEventListener("pointermove", motion);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", finish);
      if (dragging) {
        if (mobile && e.type === "pointerup") move(e.clientX, e.clientY);
        if (capture.hasPointerCapture?.(event.pointerId))
          capture.releasePointerCapture(event.pointerId);
        end(e.type !== "pointerup");
        if (!mobile && e.type === "pointerup") {
          const suppress = (click) => {
            click.preventDefault();
            click.stopImmediatePropagation();
          };
          row.addEventListener("click", suppress, { once: true, capture: true });
          setTimeout(() => row.removeEventListener("click", suppress, true), 0);
        }
      }
    };
    window.addEventListener("blur", finish);
    document.addEventListener("pointermove", motion);
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", finish);
    if (onHandle && !mobile) {
      event.preventDefault();
      begin();
    } else timer = setTimeout(begin, 450);
  });
}
