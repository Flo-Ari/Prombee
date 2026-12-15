import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { mountSkillCompletion } from "../src/editor/skill-completion.ts";
test("$ completion filters actual catalog entries, replaces only the query, and handles keyboard selection before editor arrows", async () => {
  const dom = new JSDOM(
    '<main><article><section class="row"><div class="content" contenteditable="true">请使用 $map</div></section></article></main>',
    { url: "http://localhost" },
  );
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.requestAnimationFrame = (fn) => fn();
  const paper = document.querySelector("article"),
    field = paper.querySelector(".content");
  field.focus();
  const r = document.createRange();
  r.selectNodeContents(field);
  r.collapse(false);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(r);
  const ui = mountSkillCompletion({
    paper,
    agent: () => "codex",
    setId: () => "set",
    request: async () => ({
      ok: true,
      json: async () => ({
        skills: [
          {
            name: "mapping",
            reference: "$mapping",
            description: "<img src=x onerror=bad>",
          },
          { name: "notes", description: "笔记" },
        ],
      }),
    }),
  });
  await ui.update();
  assert.equal(document.querySelectorAll(".skill-option").length, 1);
  assert.equal(document.querySelector(".skill-option img"), null);
  const event = new window.KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
  });
  field.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(field.textContent, "请使用 $mapping ");
  assert.equal(document.querySelector(".skill-completion").hidden, true);
});

test("@ completion filters saved role names and leaves the rest of an entry intact", async () => {
  const dom = new JSDOM('<main><article><div class="content" contenteditable="true">请 @编 完成检查</div></article></main>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  const paper = document.querySelector("article");
  const field = paper.querySelector(".content");
  field.focus();
  const range = document.createRange();
  range.setStart(field.firstChild, "请 @编".length);
  range.collapse(true);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  const ui = mountSkillCompletion({
    paper,
    agent: () => "codex",
    setId: () => "set",
    roles: () => ["编审", "测试者"],
    request: async () => assert.fail("Roles must not query the skills catalog"),
  });
  await ui.update();
  const options = document.querySelectorAll(".skill-option");
  assert.equal(options.length, 1);
  assert.equal(options[0].textContent, "@编审");
  assert.equal(options[0].getAttribute("aria-selected"), "false");
  field.dispatchEvent(new window.KeyboardEvent("keydown", {key:"Enter", bubbles:true,cancelable:true}));
  assert.equal(field.textContent, "请 @编 完成检查");
  assert.equal(document.querySelector(".skill-completion").hidden, true);
  await ui.update();
  document.querySelector(".skill-option").click();
  assert.equal(field.textContent, "请 @编审 完成检查");
  assert.equal(document.querySelector(".skill-completion").hidden, true);
  field.textContent = "@一二三四五六七八九十甲";
  range.selectNodeContents(field);
  range.collapse(false);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  await ui.update();
  assert.equal(document.querySelector(".skill-completion").hidden, true);
  dom.window.close();
});
