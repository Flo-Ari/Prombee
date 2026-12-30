import { t } from "./i18n";
import { isMobile } from "./platform";
// Keep native select elements as the data model; render one consistent accessible popup.
export function mountDropdowns(root = document) {
  const controls = new Map();
  const markers = new WeakMap();
  let popupId = 0;
  let unsavedSetId: string | null = null;
  function addStatusDot(button: HTMLButtonElement) {
    const dot = document.createElement("span");
    dot.className = "update-dot";
    dot.setAttribute("aria-hidden", "true");
    button.append(dot);
  }
  function paintRecentSetHint(button: HTMLButtonElement, name: string, id: string) {
    const unsaved = id === unsavedSetId;
    button.classList.toggle("has-unsaved", unsaved);
    const title = unsaved ? name + t("\n未保存") : name;
    if (title !== (button.title || button.dataset.longpressHint))
      button.title = title;
    if (unsaved) button.setAttribute("aria-description", t("未保存"));
    else button.removeAttribute("aria-description");
  }
  let opened = null,
    highlight = 0,
    search = "",
    searchTimer;
  function close() {
    if (!opened) return;
    opened.popup.remove();
    opened.trigger.setAttribute("aria-expanded", "false");
    if (opened.searchInput) {
      opened.searchInput.setAttribute("aria-expanded", "false");
      opened.searchInput.removeAttribute("aria-activedescendant");
      opened.searchInput.value = opened.select.selectedOptions[0]?.value
        ? opened.select.selectedOptions[0].textContent : "";
    }
    opened.trigger.removeAttribute("aria-activedescendant");
    opened = null;
  }
  function position() {
    if (!opened) return;
    const r = opened.trigger.parentElement.getBoundingClientRect(),
      p = opened.popup,
      id = opened.select.id;
    const baseWidth = Math.max(r.width, isMobile ? 108 : 180);
    const natural = isMobile && ["recentSets", "documents"].includes(id);
    const menuWidth = id === "copyJumpTarget" ? r.width
      : id === "recentSets" || id === "font" ? Math.max(baseWidth, 160)
      : id === "documents" || id === "listType" ? Math.max(baseWidth, 120)
      : id === "headingLevel" ? baseWidth * .6 : baseWidth;
    if (["recentSets", "documents"].includes(id))
      p.style.setProperty("--dropdown-option-size", window.getComputedStyle(opened.trigger).fontSize);
    const viewport = window.visualViewport;
    const viewWidth = viewport?.width ?? window.innerWidth;
    const viewLeft = viewport?.offsetLeft ?? 0;
    const viewTop = viewport?.offsetTop ?? 0;
    const viewHeight = viewport?.height ?? window.innerHeight;
    const availableWidth = Math.max(0, viewWidth - 16);
    p.style.maxWidth = availableWidth + "px";
    p.style.minWidth = natural ? Math.min(r.width, availableWidth) + "px" : "";
    p.style.width = natural ? "max-content" : Math.min(menuWidth, availableWidth) + "px";
    const width = p.getBoundingClientRect().width;
    p.style.left =
      Math.max(viewLeft + 8, Math.min(r.left, viewLeft + viewWidth - width - 8)) + "px";
    const below = Math.max(0, viewTop + viewHeight - r.bottom - 14),
      above = Math.max(0, r.top - viewTop - 14);
    const down = below >= Math.min(180, above);
    p.style.maxHeight =
      Math.min(300, down ? below : above) + "px";
    p.style.top =
      (down ? r.bottom + 6 : Math.max(viewTop + 8, r.top - p.getBoundingClientRect().height - 6)) + "px";
  }
  function highlightOption(index) {
    if (!opened) return;
    const options = [...opened.popup.querySelectorAll("[role=option]")];
    if (!options.length) return;
    highlight = (index + options.length) % options.length;
    options.forEach((o, i) =>
      o.classList.toggle("highlighted", i === highlight),
    );
    options[highlight].scrollIntoView?.({ block: "nearest" });
    (opened.searchInput || opened.trigger).setAttribute("aria-activedescendant", options[highlight].id);
  }
  function open(control, query = "") {
    if (control.select.disabled) return;
    if (opened !== control) close();
    const match = query.trim().toLocaleLowerCase();
    opened = control;
    control.popup.replaceChildren();
    let lastGroup = null;
    for (const option of control.select.options) {
      if (match && (!option.value || !option.textContent.toLocaleLowerCase().includes(match))) continue;
      if (
        option.parentElement.tagName === "OPTGROUP" &&
        lastGroup !== option.parentElement
      ) {
        lastGroup = option.parentElement;
        const group = document.createElement("div");
        group.className = "dropdown-group";
        group.textContent = lastGroup.label;
        control.popup.append(group);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dropdown-option";
      button.role = "option";
      button.id = control.popup.id + "-option-" + control.popup.children.length;
      button.textContent = option.textContent;
      if (control.select.id === "listType" && lastGroup) {
        const mode = option.value.replace(/^all-/, "");
        const labels = { ordered: "有序", unordered: "无序", none: "取消" };
        button.textContent = t(labels[mode]) || option.textContent;
        button.setAttribute("aria-label", option.textContent);
      }
      if (control.select.id === "recentSets") {
        addStatusDot(button);
        paintRecentSetHint(button, option.textContent, option.value);
      }
      if (option.dataset.action) button.classList.add("dropdown-action", "button-standard", "一般按钮样式");
      if (control.select.id === "font") button.style.fontFamily = option.value;
      button.disabled =
        option.disabled || option.parentElement.disabled === true;
      button.dataset.value = option.value;
      button.setAttribute(
        "aria-selected",
        String(
          option.selected &&
            !(
              control.select.id === "listType" &&
              !option.value.startsWith("all-")
            ),
        ),
      );
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => {
        control.select.value = option.value;
        control.select.dispatchEvent(
          new window.Event("change", { bubbles: true }),
        );
        control.paint();
        close();
        if (control.searchInput) control.searchInput.focus();
        else if (control.select.id !== "headingLevel" && !control.select.matches(".marker-level")) control.trigger.focus();
      };
      control.popup.append(button);
    }
    if (!control.popup.childElementCount) {
      const empty = document.createElement("div");
      empty.className = "dropdown-group";
      empty.textContent = t("没有匹配的应用或页面");
      control.popup.append(empty);
      control.searchInput?.removeAttribute("aria-activedescendant");
    }
    if (!control.popup.isConnected) document.body.append(control.popup);
    control.trigger.setAttribute("aria-expanded", "true");
    position();
    control.searchInput?.setAttribute("aria-expanded", "true");
    highlightOption(Math.max(0, [...control.popup.querySelectorAll("[role=option]")]
      .findIndex((option: HTMLElement) => option.dataset.value === control.select.value)));
  }
  function enhance(select) {
    const registry = select.matches(".marker-level") ? markers : controls;
    if (registry.has(select) || select.hasAttribute("data-native")) return;
    const shell = document.createElement("span");
    shell.className = "select-shell";
    shell.dataset.selectId = select.id;
    const width = select.getBoundingClientRect().width;
    if (width) shell.style.width = width + "px";
    if (isMobile) shell.style.setProperty("--mobile-select-width", Math.max(44, Math.round((width || 120) * .6)) + "px");
    select.before(shell);
    shell.append(select);
    select.classList.add("native-select");
    select.tabIndex = -1;
    select.setAttribute("aria-hidden", "true");
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "dropdown-trigger";
    trigger.role = "combobox";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute(
      "aria-label",
      select.getAttribute("aria-label") ||
        select.labels?.[0]?.textContent ||
        t("选择"),
    );
    const label = document.createElement("span");
    label.className = "dropdown-label";
    trigger.append(label);
    if (select.id === "recentSets") addStatusDot(trigger);
    shell.append(trigger);
    const popup = document.createElement("div");
    popup.className = "dropdown-popup";
    popup.role = "listbox";
    popup.id = (select.id || "select-" + popupId++) + "-popup";
    trigger.setAttribute("aria-controls", popup.id);
    let searchInput: HTMLInputElement | null = null;
    if (select.id === "copyJumpTarget") {
      searchInput = document.createElement("input");
      searchInput.id = "copyJumpSearch";
      searchInput.type = "text";
      searchInput.inputMode = "search";
      searchInput.autocomplete = "off";
      searchInput.placeholder = t("搜索应用或页面");
      searchInput.setAttribute("role", "combobox");
      searchInput.setAttribute("aria-autocomplete", "list");
      searchInput.setAttribute("aria-controls", popup.id);
      searchInput.setAttribute("aria-expanded", "false");
      trigger.removeAttribute("role");
      trigger.setAttribute("aria-label", t("选择跳转目标"));
      label.hidden = true;
      shell.classList.add("search-select");
      shell.insertBefore(searchInput, trigger);
    }
    const control = {
      select,
      trigger,
      popup,
      label,
      searchInput,
      paint: () => {},
    };
    registry.set(select, control);
    const paint = () => {
      const option = select.selectedOptions[0];
      label.textContent = select.id === "listType" && isMobile ? t("序号") : option?.dataset.shortLabel || option?.textContent || "";
      if (select.id === "font") label.style.fontFamily = select.value;
      trigger.classList.toggle(
        "list-state",
        select.id === "listType" && select.value.startsWith("all-"),
      );
      if (select.id === "recentSets") {
        paintRecentSetHint(trigger, label.textContent, select.value);
        if (opened === control) {
          for (const row of popup.querySelectorAll<HTMLButtonElement>(".dropdown-option"))
            paintRecentSetHint(row, row.textContent, row.dataset.value);
        }
      } else {
        trigger.title = select.id === "listType" ? t("正文序号") : select.dataset.shortcutHint || option?.textContent || "";
      }
      if (searchInput && opened !== control)
        searchInput.value = select.value ? label.textContent : "";
      trigger.disabled = select.disabled;
    };
    control.paint = paint;
    select.addEventListener("change", paint);
    new window.MutationObserver(() => {
      paint();
      if (searchInput && opened === control) open(control, searchInput.value);
    }).observe(select, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "selected", "label"],
    });
    // Keep one ordering for the whole hover gesture: opening a recent set
    // moves it to the top of the model, which must not reverse the next tick.
    if (["documents", "recentSets"].includes(select.id)) {
      let order = null,
        delta = 0;
      const available = () =>
        [...select.options].filter(
          (o) => !o.disabled && !o.parentElement.disabled && !o.dataset.action,
        );
      shell.addEventListener("pointerleave", () => {
        if (document.body.inert) return;
        order = null;
        delta = 0;
      });
      shell.addEventListener(
        "wheel",
        (event) => {
          if (
            select.disabled ||
            document.body.inert ||
            event.ctrlKey ||
            event.metaKey ||
            !event.deltaY ||
            Math.abs(event.deltaX) > Math.abs(event.deltaY)
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          const options = available();
          if (!order) order = options.map((o) => o.value);
          const valid = new Set(options.map((o) => o.value));
          order = order.filter((value) => valid.has(value));
          if (!order.includes(select.value))
            order = options.map((o) => o.value);
          if (Math.sign(delta) !== Math.sign(event.deltaY)) delta = 0;
          delta += event.deltaMode ? event.deltaY * 40 : event.deltaY;
          if (Math.abs(delta) < 40) return;
          const step = Math.sign(delta);
          delta = 0;
          const index = order.indexOf(select.value),
            next = index + step;
          if (index < 0 || next < 0 || next >= order.length) return;
          close();
          select.value = order[next];
          paint();
          select.dispatchEvent(new window.Event("change", { bubbles: true }));
        },
        { passive: false },
      );
    }
    trigger.onclick = () => (opened === control ? close() : open(control));
    const keyboard = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing)
        return;
      if (event.currentTarget === searchInput && [" ", "Home", "End"].includes(event.key)) return;
      if (
        [
          "ArrowDown",
          "ArrowUp",
          "Home",
          "End",
          "Enter",
          " ",
          "Escape",
        ].includes(event.key)
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (event.key === "Escape") {
        close();
        return;
      }
      if (!opened || opened !== control) {
        if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key))
          open(control);
        return;
      }
      const options = [...popup.querySelectorAll("[role=option]")];
      if (event.key === "ArrowDown") highlightOption(highlight + 1);
      else if (event.key === "ArrowUp") highlightOption(highlight - 1);
      else if (event.key === "Home") highlightOption(0);
      else if (event.key === "End") highlightOption(options.length - 1);
      else if (["Enter", " "].includes(event.key))
        (options[highlight] as HTMLElement)?.click();
      else if (event.key.length === 1 && event.currentTarget !== searchInput) {
        clearTimeout(searchTimer);
        search += event.key.toLowerCase();
        const index = options.findIndex((o) =>
          o.textContent.toLowerCase().startsWith(search),
        );
        if (index >= 0) highlightOption(index);
        searchTimer = setTimeout(() => (search = ""), 700);
      }
    };
    trigger.onkeydown = keyboard;
    if (searchInput) {
      searchInput.onfocus = () => searchInput.select();
      searchInput.onkeydown = keyboard;
      searchInput.oninput = () => open(control, searchInput.value);
      searchInput.onblur = () => queueMicrotask(() => {
        if (opened === control && document.activeElement !== trigger) close();
      });
    }
    paint();
  }
  for (const select of root.querySelectorAll("select")) enhance(select);
  document.addEventListener("mousedown", (event) => {
    if (
      opened &&
      !opened.popup.contains(event.target) &&
      !opened.trigger.parentElement.contains(event.target)
    )
      close();
  });
  document.addEventListener(
    "scroll",
    (event) => {
      if (opened?.searchInput && document.activeElement === opened.searchInput)
        position();
      else if (opened && !opened.popup.contains(event.target)) close();
    },
    true,
  );
  function resizePopup() {
    if (opened?.searchInput && document.activeElement === opened.searchInput) position();
    else close();
  }
  window.addEventListener("resize", resizePopup);
  window.visualViewport?.addEventListener("resize", resizePopup);
  window.addEventListener("blur", close);
  const observer = new window.MutationObserver((mutations) => {
    for (const m of mutations)
      for (const node of m.addedNodes)
        if (node.nodeType === 1) {
          if ((node as HTMLElement).matches("select")) enhance(node);
          for (const s of (node as HTMLElement).querySelectorAll("select"))
            enhance(s);
        }
  });
  observer.observe(root, { childList: true, subtree: true });
  return {
    close,
    open(select) {
      const control = controls.get(select);
      if (!control || select.disabled) return false;
      control.trigger.focus();
      open(control);
      return true;
    },
    setRecentSetUnsaved(id: string | null) {
      if (unsavedSetId === id) return;
      unsavedSetId = id;
      controls.get(root.getElementById("recentSets"))?.paint();
    },
    sync() {
      for (const control of controls.values()) control.paint();
    },
  };
}
