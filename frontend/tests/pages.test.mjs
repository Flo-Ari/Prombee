import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "./helpers/read-fixture.mjs";
import { waitFor } from "./helpers/wait-for.mjs";
import { JSDOM } from "jsdom";

// Exercise real app handlers against an isolated workspace, never the user's data.
const html = await readFile(
  new URL("../dist/index.html", import.meta.url),
  "utf8",
);
const dom = new JSDOM(html, { url: "http://127.0.0.1/" });
for (const key of ["window", "document", "localStorage", "navigator"])
  Object.defineProperty(globalThis, key, {
    value: dom.window[key],
    configurable: true,
  });
globalThis.setInterval = () => 0;
globalThis.requestAnimationFrame = (callback) => callback();
dom.window.requestAnimationFrame = (callback) => setTimeout(callback, 0);
dom.window.cancelAnimationFrame = clearTimeout;
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const node = (id, kind, level, html) => ({ id, kind, level, html });
const source = {
  common: {id: "common", name: "常用", defaultsVersion: 4, nodes: [node("common-h", "heading", 1, "常用"), node("common-b", "item", 1, "")]},
  current: "r2",
  dark: false,
  font: "sans-serif",
  size: 14,
  documents: [
    {
      id: "r2",
      name: "第2轮",
      nodes: [
        node("a", "heading", 1, "目标"),
        node("b", "item", 1, "新正文"),
        node("c", "heading", 2, "格式"),
      ],
    },
    {
      id: "r1",
      name: "第1轮",
      nodes: [node("d", "heading", 1, "约束"), node("e", "item", 1, "旧正文")],
    },
  ],
};
let saved;
let savedShortcuts = {};
globalThis.fetch = async (url, options) =>
  url === "/api/feedback" && !options
    ? { ok: true, json: async () => ({ repository: "Flo-Ari/Prombee", issue: 27, available: false }) }
    : url === "/api/shortcuts"
    ? {
        ok: true,
        json: async () => {
          if (options) savedShortcuts = JSON.parse(options.body).bindings;
          return { bindings: savedShortcuts };
        },
      }
    : options
      ? ((saved = JSON.parse(options.body)),
        { ok: true, json: async () => ({ revision: 1 }) })
      : {
          ok: true,
          json: async () => ({ state: structuredClone(source), revision: 0 }),
        };
await import("../src/editor/app.ts");
document.queryCommandState = () => false;
const $ = (id) => document.getElementById(id);
const { hierarchyNodes, toMarkdown } = await import("../src/editor/core.ts");
const { renderComparison } = await import("../src/editor/review.ts");

test("initial editor uses all-unordered, excludes empty entries, and has the new default shortcuts", () => {
  assert.equal($("listType").value, "all-unordered");
  assert.equal(document.querySelector('[data-select-id="listType"] .dropdown-label').textContent, "全部无序");
  assert.equal($("deleteEmpty").getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelector("#paper .row-controls"), null);
  assert.equal($("libraryTab").getAttribute("aria-label"), "文件");
  assert.match($("batchFavorite").title, /Alt\+End/);
  for (const [id, combo] of [["newDoc","Ctrl+N"],["editorTab","Ctrl+D"],["copy","Ctrl+P"]])
    assert.ok($(id).title.includes(combo), `${id}: ${$(id).title}`);
});

test("template cloning keeps fresh heading IDs and empty bodies", () => {
  const original = [...source.documents[0].nodes];
  const a = hierarchyNodes(original),
    b = hierarchyNodes(a);
  assert.deepEqual(
    a.map((n) => [n.kind, n.level, n.html]),
    [
      ["heading", 1, "目标"],
      ["item", 1, ""],
      ["heading", 2, "格式"],
      ["item", 1, ""],
    ],
  );
  assert.ok(a.every((n) => !b.some((other) => other.id === n.id)));
});

test("tabs, historical template import, new round, raw preview and undo work together", async () => {
  assert.equal(document.querySelectorAll("dialog").length, 0);
  if ($("deleteEmpty").getAttribute("aria-pressed") !== "true") $("deleteEmpty").click();
  $("template").click();
  assert.equal($("hierarchyControls").hidden, false);
  $("hierarchyRound").value = "r1";
  $("copyHierarchy").click();
  assert.equal(document.querySelector(".content").textContent, "约束");
  assert.equal(key("n", {ctrlKey:true}).defaultPrevented, true);
  assert.equal($("documents").selectedOptions[0].textContent, "第3轮");
  assert.equal($("editorPanel").hidden, false);
  assert.deepEqual(
    [...document.querySelectorAll(".content")].map((n) => n.textContent),
    ["约束", ""],
  );
  $("preview").click();
  assert.equal($("editorToolbar").hidden, true);
  assert.equal($("previewContent").querySelector("h1"), null);
  $("previewMode").value = "raw";
  $("previewMode").dispatchEvent(new window.Event("change"));
  assert.equal($("rawMarkdown").textContent, "");
  assert.equal($("rawMarkdown").hidden, false);
  $("compare").click();
  $("compareLeft").value = "r1";
  $("compareRight").value = "r2";
  $("compareRight").dispatchEvent(new window.Event("change"));
  assert.equal($("leftTitle").textContent, "第1轮");
  assert.equal($("rightTitle").textContent, "第2轮");
  assert.ok($("diffRows").querySelector(".diff-remove"));
  assert.ok($("diffRows").querySelector(".diff-add"));
  $("template").click();
  $("undo").click();
  assert.equal(document.querySelector(".content").textContent, "目标");
  $("preview").click();
  $("template").click();
  $("redo").click();
  assert.equal(document.querySelector(".content").textContent, "约束");
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(saved.state.template.nodes[0].html, "约束");
  assert.equal(
    toMarkdown(saved.state.documents.find((d) => d.name === "第3轮").nodes),
    "",
  );
  assert.equal(source.documents[0].nodes[1].html, "新正文");
});

test("common prompts have independent editing, plain-text entry copy, Markdown full copy and matching preview", async () => {
  const copied = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => copied.push(text) },
  });
  $("commonTab").click();
  assert.equal($("copyAll").hidden, false);
  assert.equal($("paper").getAttribute("aria-label"), "收藏编辑区");
  const title = document.querySelector(".content");
  title.textContent = "## 常用约束";
  title.dispatchEvent(new window.Event("input"));
  const body = document.querySelectorAll(".content")[1];
  body.textContent = "- 保留全部内容";
  body.dispatchEvent(new window.Event("input"));
  document.querySelector(".copy-branch").click();
  await Promise.resolve();
  assert.equal(copied.at(-1), "常用约束\n保留全部内容");
  $("copyAll").click();
  await Promise.resolve();
  assert.equal(copied.at(-1), "## 常用约束\n\n- 保留全部内容\n");
  $("preview").click();
  assert.equal($("rawMarkdown").textContent, toMarkdown(saved.state.documents.find((d) => d.name === "第3轮").nodes));
  assert.ok(!$("rawMarkdown").textContent.includes("常用约束"));
  assert.equal(key("p", {ctrlKey:true}).defaultPrevented, true);
  await Promise.resolve();
  assert.equal(copied.at(-1), $("rawMarkdown").textContent);
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  assert.equal(document.querySelector(".content").textContent, "约束");
  assert.equal(document.querySelector(".copy-branch"), null);
  assert.equal($("copyAll").hidden, true);
  $("commonTab").click();
  assert.equal(document.querySelector(".content").textContent, "常用约束");
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(saved.state.common.nodes[0].html, "常用约束");
});

test("preview only renders the editor round regardless of originating tab", async () => {
  const editorNode = () => document.querySelector("#paper .content");
  if (document.body.dataset.page !== "editor") $("editorTab").click();
  if ($("deleteEmpty").getAttribute("aria-pressed") !== "true") $("deleteEmpty").click();
  const field = document.querySelector("#paper .row.item .content") || editorNode();
  const original = field.textContent;
  field.textContent = "EDITOR_ONLY_PREVIEW";
  field.dispatchEvent(new window.Event("input"));
  $("commonTab").click();
  const commonField = editorNode();
  const originalCommon = commonField.textContent;
  commonField.textContent = "COMMON_SECRET_PREVIEW";
  commonField.dispatchEvent(new window.Event("input"));
  $("template").click();
  const templateField = editorNode();
  const originalTemplate = templateField.textContent;
  templateField.textContent = "TEMPLATE_SECRET_PREVIEW";
  templateField.dispatchEvent(new window.Event("input"));

  const copied = [];
  const priorClipboard = navigator.clipboard;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => copied.push(text) },
  });
  try {
    for (const from of ["editorTab", "commonTab", "template", "compare"]) {
      if (document.body.dataset.page !== (from === "editorTab" ? "editor" : from === "commonTab" ? "common" : from)) $(from).click();
      $("preview").click();
      $("previewRaw").click();
      assert.match($("rawMarkdown").textContent, /EDITOR_ONLY_PREVIEW/, from);
      assert.doesNotMatch($("rawMarkdown").textContent, /COMMON_SECRET_PREVIEW|TEMPLATE_SECRET_PREVIEW/, from);
      $("previewRendered").click();
      assert.match($("previewContent").textContent, /EDITOR_ONLY_PREVIEW/, from);
      assert.doesNotMatch($("previewContent").textContent, /COMMON_SECRET_PREVIEW|TEMPLATE_SECRET_PREVIEW/, from);
      await $("copy").onclick();
      assert.match(copied.at(-1), /EDITOR_ONLY_PREVIEW/, from);
      assert.doesNotMatch(copied.at(-1), /COMMON_SECRET_PREVIEW|TEMPLATE_SECRET_PREVIEW/, from);
    }
  } finally {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: priorClipboard });
    if (document.body.dataset.page !== "editor") $("editorTab").click();
    const restoreField = document.querySelector("#paper .row.item .content") || editorNode();
    restoreField.textContent = original;
    restoreField.dispatchEvent(new window.Event("input"));
    $("commonTab").click();
    editorNode().textContent = originalCommon;
    editorNode().dispatchEvent(new window.Event("input"));
    $("template").click();
    editorNode().textContent = originalTemplate;
    editorNode().dispatchEvent(new window.Event("input"));
    $("editorTab").click();
  }
});

test("split diff aligns left/right rows and reconstructs exact original texts", () => {
  const target = document.createElement("div");
  const left = "# A\n旧行\n共同",
    right = "# A\n新行\n共同\n尾行";
  renderComparison(left, right, target);
  for (const row of target.children) assert.equal(row.children.length, 2);
  for (const [index, text] of [
    [0, left],
    [1, right],
  ]) {
    const lines = [...target.children]
      .map((r) => r.children[index])
      .filter((c) => !c.classList.contains("diff-blank"));
    assert.equal(
      lines.map((c) => c.querySelector(".diff-text").textContent).join("\n"),
      text,
    );
    assert.deepEqual(
      lines.map((c) => c.querySelector(".line-number").textContent),
      lines.map((_, i) => String(i + 1)),
    );
  }
});

test("batch selection favorites a branch once, cancels and supports subtree deletion", () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  const contents = () => [...document.querySelectorAll("#paper .content")];
  const original = contents().map(field => field.innerHTML);
  $("multiSelect").click();
  assert.equal($("multiSelect").textContent, "全选");
  assert.equal(
    document.querySelectorAll(".row-leading input[type=checkbox]").length,
    2,
  );
  $("multiSelect").click();
  assert.equal($("multiSelect").textContent, "取消");
  $("batchFavorite").click();
  $("commonTab").click();
  assert.deepEqual(contents().slice(-original.length).map(field => field.innerHTML), original);
  $("editorTab").click();
  $("batchDelete").click();
  assert.equal(document.querySelectorAll(".row").length, 0);
  assert.ok(document.querySelector(".empty-document button"));
  $("undo").click();
  assert.equal(document.querySelectorAll(".row").length, 2);
  $("multiSelect").click();
  assert.equal($("multiSelect").textContent, "取消");
  $("multiSelect").click();
  assert.equal($("multiSelect").textContent, "选择");
});

test("favorite shortcut copies the current branch and Enter and line break can be swapped", async () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  const first = () => document.querySelector("#paper .content");
  first().focus();
  assert.equal(key("End", { altKey: true }).defaultPrevented, true);
  assert.equal($("toast").textContent, "已加入收藏");
  const count = () => document.querySelectorAll("#paper .row").length;
  const before = count();
  assert.equal(key("Enter", { shiftKey: true }).defaultPrevented, false);
  assert.equal(count(), before);
  $("shortcutsTab").click();
  for (const [action, shiftKey] of [["enterEntry", true], ["lineBreak", false]]) {
    document.querySelector(`[data-action="${action}"]`).focus();
    key("Enter", { shiftKey });
  }
  await $("saveShortcuts").onclick();
  assert.equal(savedShortcuts.enterEntry, "Shift+Enter");
  assert.equal(savedShortcuts.lineBreak, "Enter");
  $("editorTab").click();
  const field = first();
  field.focus();
  const exec = document.execCommand;
  let command;
  document.execCommand = value => { command = value; return true; };
  try {
    assert.equal(key("Enter").defaultPrevented, true);
    assert.equal(command, "insertLineBreak");
    assert.equal(count(), before);
    assert.equal(key("Enter", { shiftKey: true }).defaultPrevented, true);
    assert.notEqual(document.activeElement.dataset.id, field.dataset.id);
  } finally {
    document.execCommand = exec;
    if (count() > before) $("undo").click();
    $("shortcutsTab").click();
    $("resetShortcuts").click();
    await $("saveShortcuts").onclick();
    $("editorTab").click();
  }
});

test("folding changes visibility only; contextual add has item first and keeps ancestor levels enabled", () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  const fold = document.querySelector(".fold");
  fold.click();
  assert.equal(document.querySelectorAll(".row")[1].hidden, true);
  assert.equal(
    document.querySelector(".fold").getAttribute("aria-expanded"),
    "false",
  );
  document.querySelector(".fold").click();
  document.querySelectorAll(".content")[1].focus();
  key("q", { ctrlKey: true });
  assert.equal($("headingMenu").querySelector("button").id, "menuAddItem");
  const current = $("headingMenu").querySelector(".current-level");
  assert.equal(current.dataset.level, "1");
  assert.equal(current.disabled, false);
  $("menuAddItem").click();
  assert.equal(document.querySelectorAll(".row").length, 2);
  assert.equal($("headingMenu").hidden, true);
  assert.equal(document.querySelector("#editorToolbar #addItem"), null);
  assert.equal($("editorToolbar").querySelector("button").id, "outlineToggle");
  $("preview").click();
  assert.equal($("previewToolbar").querySelector("select"), null);
  $("previewRaw").click();
  assert.equal($("rawMarkdown").hidden, false);
  $("previewRendered").click();
  assert.equal($("previewContent").hidden, false);
});

test("new prompt set requires a selected directory and recent selector follows the loaded set", async () => {
  await new Promise((resolve) => setTimeout(resolve, 350));
  const previousFetch = globalThis.fetch;
  let registry = {
    active: "old",
    sets: [
      { id: "old", name: "原词集", path: "/chosen/原词集.txt", lastOpened: 1 },
    ],
    groups: [{ id: "ungrouped", name: "未分组", pinned: false }],
  };
  globalThis.fetch = async (url, options) => {
    if (url === "/api/library" && options) {
      const data = JSON.parse(options.body);
      if (data.action === "createSet") {
        assert.equal(data.folder, "/chosen");
        registry = {
          ...registry,
          active: "new",
          sets: [
            ...registry.sets,
            {
              id: "new",
              name: data.name,
              path: "/chosen/" + data.name + ".txt",
              lastOpened: 2,
            },
          ],
        };
      }
      return { ok: true, json: async () => registry };
    }
    if (url === "/api/library") return { ok: true, json: async () => registry };
    if (url === "/api/picker")
      return { ok: true, json: async () => ({ path: "/chosen" }) };
    if (url.startsWith("/api/state?"))
      return {
        ok: true,
        json: async () => ({
          state: structuredClone(source),
          revision: 0,
          fingerprint: "new-file",
          set: registry.sets.find((s) => s.id === registry.active),
        }),
      };
    if (options)
      return {
        ok: true,
        json: async () => ({ revision: 5, fingerprint: "saved" }),
      };
    throw Error("Unexpected URL " + url);
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  $("libraryTab").click();
  await settle();
  $("libraryName").value = "新词集";
  assert.equal($("libraryCreate").disabled, true);
  $("chooseLocation").click();
  await settle();
  assert.equal($("libraryCreate").disabled, false);
  $("libraryCreate").click();
  await settle();
  assert.equal($("recentSets").value, "new");
  assert.equal($("editorTab").getAttribute("aria-selected"), "true");
  assert.equal(document.body.inert, false);
  globalThis.fetch = previousFetch;
});

test("round deletion is reversible, numbering follows remaining rounds, and empty sets restart at round one", () => {
  const roundName = () => $("documents").selectedOptions[0]?.textContent;
  assert.equal(roundName(), "第2轮");
  const content = document.querySelector(".content").textContent;
  $("deleteRound").click();
  assert.equal(roundName(), "第1轮");
  $("undo").click();
  assert.equal(roundName(), "第2轮");
  assert.equal(document.querySelector(".content").textContent, content);
  $("redo").click();
  assert.equal(roundName(), "第1轮");
  $("newDoc").click();
  assert.equal(roundName(), "第2轮");
  $("deleteRound").click();
  $("deleteRound").click();
  assert.equal($("documents").options.length, 0);
  assert.equal(
    document.querySelector(".empty-document button").textContent,
    "＋ 新建一轮",
  );
  $("undo").click();
  assert.equal(roundName(), "第1轮");
  $("undo").click();
  assert.equal(roundName(), "第2轮");
  $("redo").click();
  $("redo").click();
  assert.equal($("documents").options.length, 0);
  $("template").click();
  assert.equal($("copyHierarchy").disabled, true);
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  $("newDoc").click();
  assert.equal(roundName(), "第1轮");
  const buttons = [...$("editorToolbar").querySelectorAll("button")];
  assert.deepEqual(
    buttons.slice(0, 3).map((b) => b.id),
    ["outlineToggle", "voiceInput", "multiSelect"],
  );
  assert.equal($("deleteRound").previousElementSibling, $("documents").parentElement);
  assert.equal($("deleteRound").parentElement.className, "window-header");
  assert.equal($("deleteRound").textContent, "−");
  assert.equal(document.querySelector("#menuContext,.menu-caption"), null);
});

test("empty Delete and Backspace remove only the current node, preserve children and undo", () => {
  $("template").click();
  let fields = [...document.querySelectorAll(".content")];
  const field = fields[0];
  field.innerHTML = "<br>";
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
  const before = fields.length;
  field.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Delete",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    }),
  );
  assert.equal(document.querySelectorAll(".content").length, before);
  field.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Delete",
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(document.querySelectorAll(".content").length, before - 1);
  $("undo").click();
  assert.equal(document.querySelectorAll(".content").length, before);
  const restored = document.querySelector(".content");
  restored.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Backspace",
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(document.querySelectorAll(".content").length, before - 1);
  $("undo").click();
});

const key = (key, options = {}, target = document.activeElement) => {
  const event = new window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
};
test("Ctrl+Q digits immediately create a heading; arrows select; Enter adds body; Escape cancels", () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  $("newDoc").click();
  let fields = [...document.querySelectorAll(".content")];
  fields[0].focus();
  const before = fields.length;
  key("q", { ctrlKey: true, isComposing: true });
  assert.equal($("headingMenu").hidden, true);
  key("q", { ctrlKey: true });
  assert.equal($("headingMenu").hidden, false);
  key("3", { ctrlKey: true });
  assert.equal($("headingMenu").hidden, true);
  assert.equal(
    document.activeElement.closest(".row").classList.contains("h3"),
    true,
  );
  const count = document.querySelectorAll(".content").length;
  assert.ok(count >= before);
  key("q", { ctrlKey: true });
  key("Enter");
  assert.equal(
    document.activeElement.closest(".row").classList.contains("item"),
    true,
  );
  assert.equal(document.querySelectorAll(".content").length, count);
  key("q", { ctrlKey: true });
  key("ArrowDown");
  key("Escape");
  assert.equal(document.querySelectorAll(".content").length, count);
  assert.equal($("headingMenu").hidden, true);
});
test("up and down switch visible entries, preserve text and skip folded children", () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  const fields = [...document.querySelectorAll(".content")];
  fields.at(-1).focus();
  key("q", { ctrlKey: true });
  key("1");
  const firstId = document.activeElement.dataset.id;
  document.activeElement.textContent = "First";
  document.activeElement.dispatchEvent(new window.Event("input"));
  key("q", { ctrlKey: true });
  key("Enter");
  key("q", { ctrlKey: true });
  key("1");
  const secondId = document.activeElement.dataset.id;
  document.querySelector(`.row[data-id="${firstId}"] .fold`).click();
  const visible = [
    ...document.querySelectorAll("#paper .row:not([hidden]) .content"),
  ];
  visible[0].focus();
  assert.equal(key("ArrowUp").defaultPrevented, false);
  assert.equal(document.activeElement, visible[0]);
  const first = visible.find((field) => field.dataset.id === firstId),
    second = visible.find((field) => field.dataset.id === secondId);
  first.focus();
  const caret = document.createRange(); caret.selectNodeContents(first); caret.collapse(false); window.getSelection().removeAllRanges(); window.getSelection().addRange(caret);
  const original = first.innerHTML;
  key("ArrowDown");
  assert.equal(document.activeElement, second);
  key("ArrowUp");
  assert.equal(document.activeElement, first);
  assert.equal(first.innerHTML, original);
  assert.equal(key("ArrowDown", { shiftKey: true }).defaultPrevented, false);
});
test("shortcut tab records, validates, saves and activates edited bindings without triggering editor commands", async () => {
  $("shortcutsTab").click();
  assert.equal($("shortcutsPanel").hidden, false);
  assert.equal($("editorToolbar").hidden, true);
  assert.equal($("settingsTab").nextElementSibling, $("theme"));
  const input = document.querySelector('[data-action="insert"]');
  input.focus();
  key("k", { ctrlKey: true });
  assert.equal(input.dataset.binding, "Ctrl+K");
  assert.equal($("headingMenu").hidden, true);
  await $("saveShortcuts").onclick();
  assert.equal(savedShortcuts.insert, "Ctrl+K");
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  document.querySelector(".content").focus();
  key("k", { ctrlKey: true });
  assert.equal($("headingMenu").hidden, false);
  key("Escape");
  assert.equal(key("q", { ctrlKey: true }).defaultPrevented, false);
  $("shortcutsTab").click();
  const bold = document.querySelector('[data-action="bold"]');
  bold.focus();
  key("k", { ctrlKey: true });
  assert.equal($("saveShortcuts").disabled, true);
  assert.match($("shortcutStatus").textContent, /冲突/);
  key("Escape");
  $("resetShortcuts").click();
  assert.equal($("saveShortcuts").disabled, false);
  // Restore and save defaults before returning to normal editing.
  await $("saveShortcuts").onclick();
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  document.querySelector(".content").focus();
  $("toast").classList.remove("show");
  key("Backspace", { ctrlKey: true, shiftKey: true });
  assert.equal($("toast").classList.contains("show"), false);
  $("undo").click();
});

test("shortcut sections follow component positions, have one redo, and tooltips follow saved keys", async () => {
  $("shortcutsTab").click();
  const sections = [...document.querySelectorAll(".shortcut-section")];
  assert.deepEqual(
    sections.map((section) => section.querySelector("h3").textContent),
    ["编辑区", "窗口栏", "顶部栏", "编辑工具栏", "状态栏"],
  );
  assert.equal(document.querySelectorAll('[data-action="redo"]').length, 1);
  assert.equal(document.querySelector('[data-action="redoAlt"]'), null);
  const editor = sections.find(
    (section) => section.dataset.section === "editor",
  );
  assert.match(editor.textContent, /收藏/);
  assert.equal(editor.querySelector('[data-action="exclude"]'), null);
  assert.match(editor.textContent, /删除本条目/);
  for (const [action, value, options] of [
    ["insert", "n", { ctrlKey: true, altKey: true }],
    ["favorite", "F10", { ctrlKey: true }],
    ["delete", "x", { ctrlKey: true, shiftKey: true }],
    ["theme", "j", { ctrlKey: true, altKey: true }],
  ]) {
    const input = document.querySelector(`[data-action="${action}"]`);
    input.focus();
    key(value, options);
  }
  await $("saveShortcuts").onclick();
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  assert.equal($("batchFavorite").title, "加入收藏（Ctrl+F10）");
  $("theme").dispatchEvent(
    new window.MouseEvent("mouseover", { bubbles: true }),
  );
  assert.equal($("theme").title, "主题（Ctrl+Alt+J）");
  assert.equal($("undo").title, "撤销（Ctrl+Z）");
  assert.equal($("redo").title, "重做（Ctrl+Shift+Z）");
  document.querySelector(".content").focus();
  assert.equal(key("y", { ctrlKey: true }).defaultPrevented, false);
  $("shortcutsTab").click();
  $("resetShortcuts").click();
  await $("saveShortcuts").onclick();
  if(document.body.dataset.page!=="editor")$("editorTab").click();
});

test("level selector converts body to every heading level and back without losing content", () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  const field = document.querySelector(".content");
  field.focus();
  const id = field.dataset.id,
    text = field.innerHTML;
  for (const value of ["0", "1", "6", "3", "0"]) {
    $("headingLevel").value = value;
    $("headingLevel").dispatchEvent(new window.Event("change"));
    const row = document.querySelector(`.row[data-id="${id}"]`);
    assert.equal(
      row.classList.contains(value === "0" ? "item" : "h" + value),
      true,
    );
    assert.equal(row.querySelector(".content").innerHTML, text);
  }
});
test("two-key level shortcut edits the active entry with arrows and Enter", () => {
  $("preview").click();
  assert.equal(key("d", {ctrlKey:true}).defaultPrevented, true);
  assert.equal(document.body.dataset.page,"editor");
  const field = document.querySelector(".content");
  field.focus(); const id = field.dataset.id, html = field.innerHTML;
  $("headingLevel").value = "0"; $("headingLevel").dispatchEvent(new window.Event("change"));
  assert.equal(key("g", {ctrlKey:true}).defaultPrevented, true);
  const trigger = document.querySelector('[data-select-id="headingLevel"] .dropdown-trigger');
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(document.activeElement, trigger);
  for (const name of ["ArrowDown", "ArrowDown", "Enter"])
    trigger.dispatchEvent(new window.KeyboardEvent("keydown", {key:name,bubbles:true,cancelable:true}));
  const current = document.querySelector(`.row[data-id="${id}"]`);
  assert.ok(current.classList.contains("h2"));
  assert.equal(current.querySelector(".content").innerHTML, html);
  assert.equal(document.activeElement, current.querySelector(".content"));
  $("undo").click();
});

test("keyboard add menu accepts arrows and creates the selected level on Enter", () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  document.querySelector(".content").focus();
  key("q", { ctrlKey: true });
  key("ArrowDown");
  key("ArrowDown");
  assert.equal(
    document.querySelector('[data-level="2"]').getAttribute("aria-current"),
    "true",
  );
  key("Enter");
  assert.equal(
    document.activeElement.closest(".row").classList.contains("h2"),
    true,
  );
});
test("keyboard sorting moves a heading and children as one block and supports cancel and undo", () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  document.querySelector(".content").focus();
  // Ensure two independent sibling subtrees at the tail.
  let ids = [];
  for (const text of ["排序 A", "排序 B"]) {
    const fields = [...document.querySelectorAll(".content")];
    fields.at(-1).focus();
    key("q", { ctrlKey: true });
    key("1");
    const heading = document.activeElement;
    heading.textContent = text;
    heading.dispatchEvent(new window.Event("input", { bubbles: true }));
    ids.push(heading.dataset.id);
    key("Enter");
    document.activeElement.textContent = text + " 的子条目";
    document.activeElement.dispatchEvent(new window.Event("input", { bubbles: true }));
  }
  const order = () =>
    [...document.querySelectorAll("#paper .row")].map((row) => row.dataset.id);
  const original = order();
  const first = () => document.querySelector(`#paper .row[data-id="${ids[0]}"]`);
  document.querySelector(`.content[data-id="${ids[0]}"]`).focus();
  key("g", { ctrlKey: true, shiftKey: true });
  assert.equal(first().nextElementSibling.hidden, true);
  key("ArrowDown");
  assert.ok(order().indexOf(ids[0]) > order().indexOf(ids[1]));
  key("Escape");
  assert.deepEqual(order(), original);
  assert.equal(first().nextElementSibling.hidden, false);
  document.querySelector(`.content[data-id="${ids[0]}"]`).focus();
  key("g", { ctrlKey: true, shiftKey: true });
  key("ArrowDown");
  key("Enter");
  assert.ok(order().indexOf(ids[0]) > order().indexOf(ids[1]));
  assert.equal(first().querySelector(".fold").getAttribute("aria-expanded"), "false");
  $("undo").click();
  assert.deepEqual(order(), original);
  assert.equal(first().nextElementSibling.hidden, false);
});

test("desktop title marker changes level through the toolbar operation and supports undo", () => {
  if (document.body.dataset.page !== "editor") $("editorTab").click();
  const marker = document.querySelector(".heading .marker-level");
  const id = marker.closest(".row").dataset.id;
  const row = () => document.querySelector(`.row[data-id="${id}"]`);
  const prior = marker.value;
  const level = prior === "5" ? "3" : "5";
  marker.value = level;
  marker.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(row().querySelector(".marker").textContent, "H" + level);
  $("undo").click();
  assert.equal(row().querySelector(".marker").textContent, "H" + prior);
});

test("editing tabs restore independent caret, scroll and multi-selection state", () => {
  const main = document.querySelector("main");
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  let field = document.querySelector(".content");
  field.focus();
  field.textContent = "保存光标和位置";
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
  const range = document.createRange();
  range.setStart(field.firstChild, 2);
  range.setEnd(field.firstChild, 5);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  document.dispatchEvent(new window.Event("selectionchange"));
  const id = field.dataset.id;
  if ($("multiSelect").getAttribute("aria-pressed") !== "true")
    $("multiSelect").click();
  const check = document.querySelector(".row input[type=checkbox]");
  check.checked = true;
  check.dispatchEvent(new window.Event("change"));
  main.scrollTop = 325;
  $("template").click();
  main.scrollTop = 140;
  $("commonTab").click();
  main.scrollTop = 75;
  $("preview").click();
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  assert.equal(main.scrollTop, 325);
  assert.equal(document.activeElement.dataset.id, id);
  assert.equal(window.getSelection().toString(), "光标和");
  assert.equal($("multiSelect").getAttribute("aria-pressed"), "true");
  assert.equal(
    document.querySelector(".row input[type=checkbox]").checked,
    true,
  );
  $("template").click();
  assert.equal(main.scrollTop, 140);
  $("commonTab").click();
  assert.equal(main.scrollTop, 75);
});

test("header follows editor and floating entry order; successful copy fills its button", async () => {
  assert.equal($("copy").previousElementSibling, $("editorTab"));
  assert.equal($("libraryTab").previousElementSibling, $("copy"));
  assert.equal($("libraryTab").nextElementSibling.dataset.selectId, "recentSets");
  assert.ok($("newDoc").previousElementSibling.matches(".header-separator"));
  assert.equal($("deleteRound").nextElementSibling, $("template"));
  assert.ok($("template").nextElementSibling.matches(".header-separator"));
  assert.equal($("template").nextElementSibling.nextElementSibling, $("compare"));
  assert.equal($("recentSets").firstElementChild.textContent, "临时词集");
  assert.equal($("floatingButton").previousElementSibling, $("shortcutsTab"));
  assert.equal($("size").nextElementSibling, $("bold"));
  assert.ok($("voiceInput").querySelector("svg"));
  assert.equal($("voiceInput").textContent.trim(), "");
  let minimized = false;
  window.addEventListener(
    "prombee-minimize",
    () => {
      minimized = true;
    },
    { once: true },
  );
  $("settingsTab").click();
  $("floatingButton").click();
  assert.equal($("floatingPanel").hidden, false);
  assert.equal($("floatingEnabled").type, "checkbox");
  assert.equal($("floatingEnabled").getAttribute("role"), "switch");
  assert.equal(minimized, false);
  $("copy").classList.remove("copied");
  await $("copy").onclick();
  assert.equal($("copy").classList.contains("copied"), true);
});

test("desktop feedback shows the fixed target and preserves the draft with sending disabled", async () => {
  $("feedbackTab").click();
  assert.equal($("feedbackPanel").hidden, false);
  assert.equal($("feedbackTab").getAttribute("aria-selected"), "true");
  const draft = $("feedbackDraft");
  assert.equal(draft.placeholder, "请编辑您使用本应用的意见和建议，我会尽快更新");
  assert.equal(draft.readOnly, false);
  draft.value = "  桌面反馈草稿\n";
  $("settingsTab").click();
  $("settingsTab").click();
  assert.equal($("feedbackPanel").hidden, false);
  assert.equal(draft.value, "  桌面反馈草稿\n");
  await waitFor(() => $("feedbackStatus").textContent === "反馈暂不可发送");
  assert.equal($("feedbackTarget"), null);
  assert.equal($("sendFeedback").textContent, "发送");
  assert.equal($("feedbackStatus").closest(".feedback-actions"), $("sendFeedback").closest(".feedback-actions"));
  assert.doesNotMatch($("feedbackPanel").textContent, /GitHub|Flo-Ari\/Prombee/);
  assert.equal($("authorizeFeedback"), null);
  assert.equal($("sendFeedback").disabled, true);
  $("editorTab").click();
});

test("empty-entry filtering is a persistent copy option and never deletes editor rows", async () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  $("newDoc").click();
  const count = document.querySelectorAll(".row").length;
  if ($("deleteEmpty").getAttribute("aria-pressed") === "true")
    $("deleteEmpty").click();
  const copied = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => copied.push(text) },
  });
  await $("copy").onclick();
  assert.match(copied.at(-1), /- /);
  $("deleteEmpty").click();
  assert.equal($("deleteEmpty").getAttribute("aria-pressed"), "true");
  await $("copy").onclick();
  assert.equal(copied.at(-1), "");
  assert.equal(document.querySelectorAll(".row").length, count);
  $("preview").click();
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  assert.equal($("deleteEmpty").getAttribute("aria-pressed"), "true");
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(saved.state.removeEmptyOnCopy, true);
  $("deleteEmpty").click();
  assert.equal($("deleteEmpty").getAttribute("aria-pressed"), "false");
  await $("copy").onclick();
  assert.match(copied.at(-1), /- /);
});

test("cut without text selection copies only this entry and preserves children; undo restores it", async () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  $("newDoc").click();
  const heading = document.querySelector(".content");
  heading.focus();
  heading.textContent = "剪切标题";
  heading.dispatchEvent(new window.Event("input", { bubbles: true }));
  const row = heading.closest(".row"),
    id = heading.dataset.id,
    count = document.querySelectorAll(".row").length;
  const childIds = [...document.querySelectorAll(".content")]
    .slice(1)
    .map((n) => n.dataset.id);
  window.getSelection().removeAllRanges();
  const range = document.createRange();
  range.selectNodeContents(heading);
  range.collapse(true);
  window.getSelection().addRange(range);
  const copies = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => copies.push(text) },
  });
  assert.equal(key("x", { ctrlKey: true }).defaultPrevented, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(copies[0], "剪切标题");
  assert.equal(document.querySelectorAll(".row").length, count - 1);
  for (const childId of childIds)
    assert.ok(document.querySelector(`.content[data-id="${childId}"]`));
  $("undo").click();
  assert.ok(document.querySelector(`.content[data-id="${id}"]`));
  const restored = document.querySelector(`.content[data-id="${id}"]`);
  restored.focus();
  const selected = document.createRange();
  selected.selectNodeContents(restored);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(selected);
  assert.equal(key("x", { ctrlKey: true }).defaultPrevented, false);
  assert.equal(document.querySelectorAll(".row").length, count);
  selected.collapse(true);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(selected);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => {
        throw Error("denied");
      },
    },
  });
  document.execCommand = () => false;
  key("x", { ctrlKey: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(document.querySelector(`.content[data-id="${id}"]`));
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => copies.push(text) },
  });
});

test("floating setting saves a persistent switch without minimizing the editor", async () => {
  const previous = globalThis.fetch;
  let payload;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "/api/floating");
    payload = JSON.parse(options.body);
    return { ok: true, json: async () => payload };
  };
  try {
    $("floatingEnabled").checked = false;
    await $("floatingEnabled").onchange();
    assert.deepEqual(payload, { enabled: false });
    assert.equal($("floatingEnabled").checked, false);
    assert.equal($("floatingEnabled").disabled, false);
    $("floatingEnabled").checked = true;
    await $("floatingEnabled").onchange();
    assert.deepEqual(payload, { enabled: true });
  } finally { globalThis.fetch = previous; }
});


test("new rounds include Markdown hierarchy typed immediately before creation", () => {
  if(document.body.dataset.page!=="editor")$("editorTab").click();
  $("newDoc").click();
  const body = document.querySelector('.content[aria-label="正文条目"]');
  const row = body.closest('.row');
  if (row.hidden) document.querySelector('.fold[aria-expanded="false"]')?.click();
  const field = document.querySelector(`.content[data-id="${body.dataset.id}"]`);
  field.focus();field.innerHTML = "## 内联新结构";field.dispatchEvent(new window.Event("input",{bubbles:true}));
  $("newDoc").click();
  assert.ok([...document.querySelectorAll('.heading .content')].some(el=>el.textContent === "内联新结构"));
});


test("outline opens a folded heading and focuses it in the editor", () => {
  if (document.body.dataset.page !== "editor") $("editorTab").click();
  const headings = [...document.querySelectorAll("#paper .heading")];
  assert.ok(headings.length >= 2);
  const parent = headings[0], target = headings[1];
  parent.querySelector(".fold").click();
  $("outlineToggle").click();
  assert.equal($("outline").dataset.open, "true");
  const targetText = target.querySelector(".content").textContent;
  const findTarget = () => [...$("outlineEntries").querySelectorAll(".outline-entry")]
    .find(button => button.textContent === targetText);
  assert.ok(findTarget(), "editor-folded headings remain listed");
  findTarget().click();
  assert.equal(findTarget().closest(".outline-row").dataset.selected, "true");
  assert.equal(document.activeElement.textContent, targetText);
  assert.equal(document.activeElement.closest(".row").hidden, false);
  $("outlineToggle").click();
  assert.equal($("outline").dataset.open, "false");
});
