import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { waitFor } from "./helpers/wait-for.mjs";
import { readFile } from "./helpers/read-fixture.mjs";
const dom = new JSDOM(
  await readFile(new URL("../dist/index.html", import.meta.url), "utf8"),
  { url: "http://127.0.0.1/" },
);
for (const key of ["window", "document", "localStorage", "navigator"])
  Object.defineProperty(globalThis, key, {
    value: dom.window[key],
    configurable: true,
  });
window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
window.cancelAnimationFrame = clearTimeout;
globalThis.setInterval = () => 0;
globalThis.requestAnimationFrame = (fn) => fn();
window.HTMLElement.prototype.scrollIntoView = () => {};
const row = (id, kind, level, html) => ({ id, kind, level, html });
const initial = {
  current: "round",
  dark: false,
  font: "sans-serif",
  size: 14,
  documents: [
    {
      id: "round",
      name: "第1轮",
      nodes: [
        row("h", "heading", 1, "标题"),
        row("a", "item", 1, "甲，乙。丙"),
        row("sub", "heading", 2, "小节"),
        row("b", "item", 1, ""),
        row("tail", "heading", 1, "末尾"),
        row("c", "item", 1, "末项"),
      ],
    },
  ],
};
let saved,
  copied = [];
globalThis.fetch = async (url, options) => ({
  ok: true,
  json: async () => {
    if (url === "/api/state") {
      if (options) {
        saved = JSON.parse(options.body);
        return { revision: 1 };
      }
      return {
        state: structuredClone(initial),
        revision: 0,
        set: { id: "set", name: "测试", path: "/tmp/test.txt" },
      };
    }
    if (url === "/api/library")
      return { sets: [
        { id: "set", name: "测试词集", path: "/tmp/test.txt", groupId: "ungrouped" },
        { id: "other", name: "另一词集", path: "/tmp/other.txt", groupId: "ungrouped" },
      ], groups: [] };
    if (url === "/api/shortcuts") return { bindings: {} };
    if (url === "/api/display") return { width: 1180 };
    if (url.startsWith("/api/attachments"))
      return {
        attachment: {
          id: "asset",
          name: "附件.txt",
          path: "/tmp/附件.txt",
          type: "text/plain",
          size: 4,
        },
      };
    if (url.startsWith("/api/other"))
      return {
        recognizeMarkdown: true,
        pairDelimiters: true,
        autoSort: true,
        targetAgent: "codex",
      };
    return { sets: [], groups: [] };
  },
});
window.pywebview = {
  api: { clipboard: async (text, files) => copied.push({ text, files }) },
};
await import("../src/editor/app.ts");
const $ = (id) => document.getElementById(id),
  field = (id) => document.querySelector('.content[data-id="' + id + '"]');
const tick = () => new Promise((r) => setTimeout(r, 10));
function caret(id, end = true) {
  let f = field(id);
  f.focus();
  let r = document.createRange();
  r.selectNodeContents(f);
  r.collapse(!end);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(r);
  document.dispatchEvent(new window.Event("selectionchange"));
  return f;
}
function key(f, key, extra = {}) {
  f.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...extra,
    }),
  );
}

test("desktop Enter at the start inserts and focuses an empty row above headings and body entries", async () => {
  await waitFor(() => !!field("h"));
  for (const id of ["h", "a", "sub", "c"]) {
    const original = caret(id, false);
    const content = original.innerHTML;
    key(original, "Enter");
    const inserted = field(id).closest(".row").previousElementSibling;
    assert.ok(inserted?.classList.contains("item"));
    assert.equal(inserted.querySelector(".content").innerHTML, "");
    assert.equal(document.activeElement, inserted.querySelector(".content"));
    assert.equal(field(id).innerHTML, content);
    $("undo").click();
    assert.equal(field(inserted.dataset.id), null);
  }
  const original = caret("a");
  key(original, "Enter");
  assert.equal(document.activeElement, field("a").closest(".row").nextElementSibling.querySelector(".content"));
  $("undo").click();
});

test("list scope works on a heading subtree and all entries without an active row", () => {
  $("listType").value = "all-ordered";
  $("listType").dispatchEvent(new window.Event("change"));
  assert.match(
    field("a").closest(".row").querySelector(".marker").textContent,
    /1/,
  );
  assert.match(
    field("c").closest(".row").querySelector(".marker").textContent,
    /1/,
  );
  caret("sub");
  $("listType").value = "none";
  $("listType").dispatchEvent(new window.Event("change"));
  assert.equal($("listType").value, "all-ordered");
  const trigger = document.querySelector('[data-select-id="listType"] .dropdown-trigger');
  assert.equal(trigger.textContent, "全部有序");
  trigger.click();
  assert.deepEqual(
    [...document.querySelectorAll("#listType-popup .dropdown-option")].map(button => button.textContent),
    ["无序", "有序", "取消", "有序", "无序", "取消"],
  );
  assert.deepEqual(
    [...document.querySelectorAll("#listType-popup .dropdown-group")].map(group => group.textContent),
    ["局部", "全部"],
  );
  assert.equal(document.querySelector('.dropdown-option[aria-selected="true"]').dataset.value, "all-ordered");
  for (const button of document.querySelectorAll('.dropdown-option'))
    if (!button.dataset.value.startsWith("all-")) assert.equal(button.getAttribute("aria-selected"), "false");
  trigger.click();

  assert.equal(
    field("b").closest(".row").querySelector(".marker").textContent,
    "",
  );
  assert.match(
    field("a").closest(".row").querySelector(".marker").textContent,
    /1/,
  );
});
test("undo retains focus and caret in the same entry", () => {
  let f = caret("a");
  f.dispatchEvent(
    new window.InputEvent("beforeinput", {
      inputType: "insertText",
      data: "新",
      bubbles: true,
    }),
  );
  f.textContent += "新";
  f.dispatchEvent(new window.Event("input", { bubbles: true }));
  caret("a");
  key(f, "z", { ctrlKey: true });
  assert.equal(document.activeElement, field("a"));
  assert.equal(field("a").textContent, "甲，乙。丙");
  assert.ok(field("a").contains(window.getSelection().focusNode));
});
test("empty Backspace lands at previous End; Delete lands at following Home; undo restores row", () => {
  key(caret("b"), "Backspace");
  assert.equal(field("b"), null);
  assert.equal(document.activeElement, field("sub"));
  let r = document.createRange();
  r.selectNodeContents(field("sub"));
  r.setEnd(window.getSelection().focusNode, window.getSelection().focusOffset);
  assert.equal(r.toString(), field("sub").textContent);
  $("undo").click();
  assert.ok(field("b"));
  key(caret("b"), "Delete");
  assert.equal(document.activeElement, field("tail"));
  assert.equal(window.getSelection().getRangeAt(0).startOffset, 0);
  $("undo").click();
});
test("repeated header tabs return to editing, copy stays visible, and displays retain resize grips", () => {
  $("template").click();
  assert.equal(document.body.dataset.page, "template");
  $("template").click();
  assert.equal(document.body.dataset.page, "editor");
  $("settingsTab").click();
  assert.equal($("copy").hidden, false);
  $("settingsTab").click();
  assert.equal(document.body.dataset.page, "editor");
  assert.equal($("paper").querySelectorAll(".display-resizer").length, 2);
});
test("prompt text and real attachments have separate clipboard actions", async () => {
  document.querySelector(".attachment-add").click();
  await tick();
  assert.equal(document.querySelectorAll(".attachment-card").length, 1);
  $("copy").click();
  await tick();
  assert.deepEqual(copied.at(-1).files, []);
  assert.match(copied.at(-1).text, /甲，乙。丙/);
  assert.match(copied.at(-1).text, /附件/);
  assert.ok(!copied.at(-1).text.includes("附件.txt"));
  assert.ok(!copied.at(-1).text.includes("file:///"));
  assert.match($("documents").selectedOptions[0].textContent, /✓/);
  document.querySelector(".attachment-transfer").click();
  await tick();
  assert.deepEqual(copied.at(-1), { text: "", files: ["asset"] });
});

test("Ctrl+left/right moves to punctuation boundaries within the active entry", () => {
  const f = caret("a"),
    prefix = () => {
      const r = document.createRange();
      r.selectNodeContents(f);
      r.setEnd(
        window.getSelection().focusNode,
        window.getSelection().focusOffset,
      );
      return r.toString();
    };
  key(f, "ArrowLeft", { ctrlKey: true });
  assert.equal(prefix(), "甲，乙。");
  key(f, "ArrowLeft", { ctrlKey: true });
  assert.equal(prefix(), "甲，");
  key(f, "ArrowRight", { ctrlKey: true });
  assert.equal(prefix(), "甲，乙。");
});

test("display dragging starts at the visible paper width without a capped-width dead zone", () => {
  const paper = $("paper"),
    grip = paper.querySelector(".display-resizer.right"),
    old = paper.getBoundingClientRect;
  paper.getBoundingClientRect = () => ({ width: 800 });
  grip.setPointerCapture = () => {};
  grip.onpointerdown({
    button: 0,
    clientX: 500,
    pointerId: 1,
    preventDefault() {},
  });
  grip.onpointermove({ clientX: 480 });
  assert.equal(
    document.documentElement.style.getPropertyValue("--display-width"),
    "760px",
  );
  grip.onpointerup();
  assert.equal(document.body.classList.contains("resizing-display"), false);
  paper.getBoundingClientRect = old;
});

test("clicking the active header tab returns to the previous tab, including settings and editor", () => {
  if (document.body.dataset.page !== "editor") $("editorTab").click();
  $("commonTab").click();
  $("preview").click();
  $("preview").click();
  assert.equal(document.body.dataset.page, "common");
  $("settingsTab").click();
  assert.equal(document.body.dataset.page, "shortcuts");
  $("otherTab").click();
  $("settingsTab").click();
  assert.equal(document.body.dataset.page, "common");
  $("editorTab").click();
  $("editorTab").click();
  assert.equal(document.body.dataset.page, "common");
  $("editorTab").click();
});
test("clicking collapsed title content opens only this level and preserves child collapse state", () => {
  const h = field("h").closest(".row"),
    child = field("sub").closest(".row");
  if (child.querySelector(".fold").getAttribute("aria-expanded") === "true")
    child.querySelector(".fold").click();
  field("h").closest(".row").querySelector(".fold").click();
  assert.equal(field("sub").closest(".row").hidden, true);
  field("h").click();
  assert.equal(field("sub").closest(".row").hidden, false);
  assert.equal(
    field("sub")
      .closest(".row")
      .querySelector(".fold")
      .getAttribute("aria-expanded"),
    "false",
  );
  assert.equal(field("b").closest(".row").hidden, true);
});
test("copy receipt survives text editing undo and is persisted before copy completes", async () => {
  $("copy").click();
  for (
    let i = 0;
    i < 30 && !saved?.state.documents.find((d) => d.id === "round").copied;
    i++
  )
    await tick();
  assert.equal(
    saved.state.documents.find((d) => d.id === "round").copied,
    true,
  );
  let f = caret("a");
  f.dispatchEvent(
    new window.InputEvent("beforeinput", {
      inputType: "insertText",
      data: "x",
      bubbles: true,
    }),
  );
  f.textContent += "x";
  f.dispatchEvent(new window.Event("input", { bubbles: true }));
  $("undo").click();
  assert.match($("documents").selectedOptions[0].textContent, /✓/);
});

test("new rounds never inherit copy receipts, including pending asynchronous copies", async () => {
  const original = $("documents").value;
  const oldApi = window.pywebview.api.clipboard;
  let resolveCopy;
  window.pywebview.api.clipboard = () => new Promise(resolve => { resolveCopy = resolve; });
  $("copy").click();
  $("newDoc").click();
  const created = $("documents").value;
  assert.notEqual(created, original);
  assert.doesNotMatch($("documents").selectedOptions[0].textContent, /✓/);
  resolveCopy();
  await tick();
  await tick();
  assert.doesNotMatch($("documents").selectedOptions[0].textContent, /✓/);
  document.dispatchEvent(new window.KeyboardEvent("keydown", {key:"s",ctrlKey:true,bubbles:true}));
  for (let i=0;i<30 && !saved?.state.documents.find(d => d.id === created);i++) await tick();
  assert.equal(saved.state.documents.find(d => d.id === created).copied, false);
  window.pywebview.api.clipboard = oldApi;
});

test("unsaved set badges survive an in-flight or failed save and clear after a successful retry", async () => {
  const trigger = document.querySelector('[data-select-id="recentSets"] .dropdown-trigger');
  const dirty = () => trigger.classList.contains("has-unsaved");
  const save = () => key(document, "s", { ctrlKey: true });
  save();
  await waitFor(() => !dirty());
  const request = globalThis.fetch;
  let finishSave;
  globalThis.fetch = (url, options) =>
    url === "/api/state" && options?.method === "PUT"
      ? new Promise((resolve) => { finishSave = resolve; })
      : request(url, options);
  try {
    const field = document.querySelector("#paper .content");
    field.textContent += "未保存测试";
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
    assert.equal(trigger.title, "测试词集\n未保存");
    await waitFor(() => !!finishSave);
    trigger.click();
    const activeRow = document.querySelector('#recentSets-popup [data-value="set"]');
    const otherRow = document.querySelector('#recentSets-popup [data-value="other"]');
    assert.equal(activeRow.title, "测试词集\n未保存");
    assert.ok(activeRow.matches(".has-unsaved"));
    assert.equal(otherRow.title, "另一词集");
    assert.ok(!otherRow.matches(".has-unsaved"));
    finishSave({ ok: false, status: 500, json: async () => ({ error: "测试保存失败" }) });
    await waitFor(() => $("status").textContent.startsWith("保存失败"));
    assert.ok(dirty());
    assert.ok(activeRow.matches(".has-unsaved"));
    globalThis.fetch = request;
    save();
    await waitFor(() => !dirty());
    assert.equal(trigger.title, "测试词集");
    assert.equal(activeRow.title, "测试词集");
    assert.ok(!activeRow.matches(".has-unsaved"));
    assert.equal(trigger.getAttribute("aria-description"), null);
  } finally {
    globalThis.fetch = request;
    if (trigger.getAttribute("aria-expanded") === "true") trigger.click();
  }
});
