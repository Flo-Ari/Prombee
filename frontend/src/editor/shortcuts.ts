import { t } from "./i18n";
export const SHORTCUT_GROUPS = [
  {
    id: "window",
    name: t("窗口栏"),
    actions: [["collapse", t("最小化为悬浮球"), "Ctrl+M"]],
  },
  {
    id: "header",
    name: t("顶部栏"),
    actions: [
      ["library", t("文件"), "Ctrl+Alt+O"],
      ["template", t("模板"), "Ctrl+Alt+T"],
      ["newRound", t("新建一轮"), "Ctrl+N"],
      ["deleteRound", t("删除本轮"), "Ctrl+Shift+D"],
      ["editor", t("编写"), "Ctrl+D"],
      ["compare", t("历史"), "Ctrl+Alt+D"],
      ["preview", t("预览"), "Ctrl+Alt+P"],
      ["common", t("收藏"), "Ctrl+Alt+U"],
      ["settings", t("设置"), "Ctrl+Alt+H"],
      ["theme", t("主题"), "Ctrl+Shift+J"],
      ["copy", t("复制提示词"), "Ctrl+P"],
    ],
  },
  {
    id: "toolbar",
    name: t("编辑工具栏"),
    actions: [
      ["multi", t("选择／全选"), "Ctrl+Shift+M"],
      ["deleteEmpty", t("跳过空项"), "Ctrl+Alt+K"],
      ["undo", t("撤销"), "Ctrl+Z"],
      ["redo", t("重做"), "Ctrl+Shift+Z"],
      ["bold", t("粗体"), "Ctrl+B"],
      ["italic", t("斜体"), "Ctrl+I"],
      ["voice", t("语音输入"), "Ctrl+Alt+V"],
      ["copyAll", t("全部复制（收藏）"), "Ctrl+Alt+C"],
    ],
  },
  {
    id: "editor",
    name: t("编辑区"),
    actions: [
      ["previous", t("上一条目"), "ArrowUp"],
      ["next", t("下一条目"), "ArrowDown"],
      ["fold", t("折叠／展开"), "Ctrl+E"],
      ["insert", t("添加"), "Ctrl+Q"],
      ["enterEntry", t("新建或进入条目"), "Enter"],
      ["lineBreak", t("条目内换行"), "Shift+Enter"],
      ["favorite", t("加入收藏"), "Alt+End"],
      ["level", t("更改条目等级"), "Ctrl+G"],
      ["drag", t("拖动排序"), "Ctrl+Shift+G"],
      ["delete", t("删除本条目"), "Ctrl+Shift+Backspace"],
      ["cutEntry", t("剪切本条目（未选文字）"), "Ctrl+X"],
    ],
  },
  { id: "footer", name: t("状态栏"), actions: [["save", t("保存"), "Ctrl+S"]] },
];
SHORTCUT_GROUPS.unshift(
  SHORTCUT_GROUPS.splice(
    SHORTCUT_GROUPS.findIndex((g) => g.id === "editor"),
    1,
  )[0],
);
export const SHORTCUTS = SHORTCUT_GROUPS.flatMap((group) => group.actions);
export function shortcutTitle(name, action, bindings) {
  return (
    name + (bindings[action] ? `（${displayCombo(bindings[action])}）` : "")
  );
}
export const DEFAULT_SHORTCUTS = Object.fromEntries(
  SHORTCUTS.map(([id, , key]) => [id, key]),
);
export function keyCombo(event) {
  if (
    event.isComposing ||
    [
      "Control",
      "Meta",
      "Alt",
      "Shift",
      "Process",
      "Unidentified",
      "Dead",
      "AltGraph",
    ].includes(event.key) ||
    event.getModifierState?.("AltGraph")
  )
    return "";
  const key =
    event.key === " "
      ? "Space"
      : event.key.length === 1
        ? event.key.toUpperCase()
        : event.key;
  return [
    event.ctrlKey || event.metaKey ? "Ctrl" : "",
    event.altKey ? "Alt" : "",
    event.shiftKey ? "Shift" : "",
    key,
  ]
    .filter(Boolean)
    .join("+");
}
export function validateBindings(bindings) {
  const used = new Map();
  for (const [id, label] of SHORTCUTS) {
    const value = bindings[id];
    if (typeof value !== "string") return t("快捷键格式无效");
    if (!value) continue;
    if (
      !/^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|F([1-9]|1[0-2])|Arrow(Up|Down)|Backspace|Delete|Enter|Space|Home|End|PageUp|PageDown|Escape)$/.test(
        value,
      )
    )
      return t("请使用有效的组合键");
    if (
      !/Ctrl\+|Alt\+/.test(value) &&
      !/^F\d+$/.test(value) &&
      !["ArrowUp", "ArrowDown"].includes(value) &&
      !(["enterEntry", "lineBreak"].includes(id) && ["Enter", "Shift+Enter"].includes(value))
    )
      return t("请使用 Ctrl 或 Alt 组合键");
    if (
      ["Ctrl+Alt+Backspace", "Ctrl+Alt+Delete", "Alt+F4", "Alt+Tab"].includes(
        value,
      ) ||
      /^Ctrl\+Alt\+F\d+$/.test(value)
    )
      return t("该组合键由系统保留");
    if (used.has(value)) return t("与“{0}”冲突", used.get(value));
    used.set(value, label);
  }
  return "";
}
export const displayCombo = (value) =>
  value
    .replace("ArrowUp", "↑")
    .replace("ArrowDown", "↓")
    .replace("Backspace", "⌫");
export function mountShortcuts(
  root,
  {
    onChange = (_bindings: Record<string, string>) => {},
    request = fetch,
  } = {},
) {
  let bindings = { ...DEFAULT_SHORTCUTS },
    draft = { ...bindings },
    edited = false;
  const groups = root.querySelector(".shortcut-groups"),
    status = root.querySelector("[role=status]");
  const inputs = new Map();
  function refresh() {
    for (const [id, input] of inputs) {
      input.value = displayCombo(draft[id]);
      input.dataset.binding = draft[id];
      input.title = shortcutTitle(
        input.getAttribute("aria-label").replace(/快捷键$/, ""),
        id,
        draft,
      );
    }
  }
  function updateDraft() {
    edited = true;
    const error = validateBindings(draft);
    status.textContent = error || t("尚未保存");
    root.querySelector("#saveShortcuts").disabled = !!error;
  }
  for (const group of SHORTCUT_GROUPS) {
    const section = document.createElement("section");
    section.className = "shortcut-section";
    section.dataset.section = group.id;
    const heading = document.createElement("h3");
    heading.textContent = group.name;
    heading.id = "shortcut-group-" + group.id;
    section.setAttribute("aria-labelledby", heading.id);
    const rows = document.createElement("div");
    rows.className = "shortcut-rows";
    section.append(heading, rows);
    groups.append(section);
    for (const [id, label] of group.actions) {
      const row = document.createElement("label");
      row.className = "shortcut-row";
      const name = document.createElement("span");
      name.textContent = label;
      const input = document.createElement("input");
      input.className = "shortcut-key";
      input.readOnly = true;
      input.placeholder = t("未设置");
      input.dataset.action = id;
      input.setAttribute("aria-label", label + t("快捷键"));
      input.onkeydown = (event) => {
        if (event.key === "Tab") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.isComposing) return;
        if (event.key === "Escape") {
          input.blur();
          return;
        }
        const combo = keyCombo(event);
        if (!combo) return;
        draft[id] = ["Backspace", "Delete"].includes(combo) ? "" : combo;
        refresh();
        updateDraft();
      };
      row.append(name, input);
      rows.append(row);
      inputs.set(id, input);
    }
  }
  root.querySelector("#resetShortcuts").onclick = () => {
    draft = { ...DEFAULT_SHORTCUTS };
    refresh();
    updateDraft();
  };
  root.querySelector("#saveShortcuts").onclick = async () => {
    const error = validateBindings(draft);
    if (error) {
      status.textContent = error;
      return;
    }
    const snapshot = { ...draft };
    try {
      const response = await request("/api/shortcuts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bindings: snapshot }),
      });
      if (!response.ok) throw new Error(t("快捷键保存失败"));
      const saved = await response.json();
      if (validateBindings(saved.bindings || {}))
        throw new Error(t("快捷键保存失败"));
      bindings = { ...saved.bindings };
      onChange?.({ ...bindings });
      status.textContent =
        JSON.stringify(draft) === JSON.stringify(snapshot)
          ? t("已保存")
          : t("尚未保存");
    } catch (error) {
      status.textContent = error.message;
    }
  };
  refresh();
  onChange?.({ ...bindings });
  const ready = (async () => {
    try {
      const response = await request("/api/shortcuts");
      if (!response.ok) throw new Error();
      const value = await response.json();
      const saved = Object.fromEntries(
        SHORTCUTS.map(([id, , fallback]) => [
          id,
          value.bindings?.[id] ?? fallback,
        ]),
      );
      if (!saved.redo && value.bindings?.redoAlt)
        saved.redo = value.bindings.redoAlt;
      if (validateBindings(saved)) throw new Error();
      bindings = saved;
      if (!edited) {
        draft = { ...saved };
        refresh();
      }
      onChange?.({ ...bindings });
    } catch {
      status.textContent = t("快捷键设置未能载入，当前使用默认值");
    }
  })();
  return {
    ready,
    get bindings() {
      return { ...bindings };
    },
  };
}
