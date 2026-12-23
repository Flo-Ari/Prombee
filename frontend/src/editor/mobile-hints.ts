/** Mobile help uses a stationary hold; native title hover and cancelled taps stay independent. */
export function mountMobileHints(root = document, delay = 550) {
  const view = root.defaultView!;
  let timer: ReturnType<typeof setTimeout>;
  let tip: HTMLElement | null = null;
  let actionInvoked = false;
  let gesture: {target:HTMLElement,x:number,y:number,id:number} | null = null;
  let suppress: {target:HTMLElement,until:number} | null = null;
  const dismiss = () => { clearTimeout(timer); tip?.remove(); tip = null; gesture = null; actionInvoked = false; };
  const cancel = () => { dismiss(); suppress = null; };
  const captureTitle = (element: HTMLElement) => {
    if (!element.hasAttribute("title")) return;
    element.dataset.longpressHint = element.title;
    element.removeAttribute("title");
  };
  const scan = (node: Node) => {
    if (!(node instanceof view.Element) && node !== root) return;
    if (node instanceof view.HTMLElement) captureTitle(node);
    (node as Element | Document).querySelectorAll<HTMLElement>("[title]").forEach(captureTitle);
  };
  scan(root);
  const titles = new view.MutationObserver(records => {
    for (const record of records) {
      if (record.type === "attributes") captureTitle(record.target as HTMLElement);
      else record.addedNodes.forEach(scan);
    }
  });
  titles.observe(root, {subtree:true,childList:true,attributes:true,attributeFilter:["title"]});
  const down = (event: PointerEvent) => {
    cancel();
    if (event.button !== 0 || (event.target as Element).closest('[contenteditable="true"],input,textarea,select,[data-mobile-hold]')) return;
    const target = (event.target as Element).closest<HTMLElement>('[data-longpress-action],[data-longpress-hint],[aria-label],.dropdown-trigger');
    const message = target?.dataset.longpressHint || target?.getAttribute("aria-description") || target?.getAttribute("aria-label");
    const action = target?.hasAttribute("data-longpress-action");
    if (!target || (!message && !action)) return;
    gesture = {target,x:event.clientX,y:event.clientY,id:event.pointerId};
    timer = setTimeout(() => {
      if (!gesture || !target.isConnected) return;
      if (action) {
        actionInvoked = true;
        target.dispatchEvent(new view.Event("prombee-longpress"));
        return;
      }
      tip = root.createElement("div"); tip.className = "mobile-tooltip"; tip.role = "tooltip"; tip.textContent = message;
      root.body.append(tip);
      const bounds = target.getBoundingClientRect();
      tip.style.left = Math.max(8,Math.min(bounds.left,view.innerWidth-tip.offsetWidth-8))+"px";
      tip.style.top = Math.max(8,Math.min(bounds.bottom+6,view.innerHeight-tip.offsetHeight-8))+"px";
    },delay);
  };
  const move = (event: PointerEvent) => {
    if (gesture && event.pointerId === gesture.id && Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)>8) cancel();
  };
  const up = (event: PointerEvent) => {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (tip || actionInvoked) suppress = {target:gesture.target,until:Date.now()+800};
    dismiss();
  };
  const click = (event: MouseEvent) => {
    const previous = suppress; suppress = null;
    if (previous && Date.now() <= previous.until && previous.target.contains(event.target as Node)) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  };
  const context = (event: Event) => {
    if (tip || gesture?.target.hasAttribute("data-longpress-action")) event.preventDefault();
  };
  root.addEventListener("pointerdown",down);
  root.addEventListener("pointermove",move,{passive:true});
  root.addEventListener("pointerup",up); root.addEventListener("pointercancel",cancel);
  root.addEventListener("scroll",cancel,true); root.addEventListener("click",click,true); root.addEventListener("contextmenu",context);
  return () => {
    cancel(); titles.disconnect();
    root.removeEventListener("pointerdown",down); root.removeEventListener("pointermove",move);
    root.removeEventListener("pointerup",up); root.removeEventListener("pointercancel",cancel);
    root.removeEventListener("scroll",cancel,true); root.removeEventListener("click",click,true); root.removeEventListener("contextmenu",context);
    root.querySelectorAll<HTMLElement>("[data-longpress-hint]").forEach(element => { element.title = element.dataset.longpressHint!; delete element.dataset.longpressHint; });
  };
}
