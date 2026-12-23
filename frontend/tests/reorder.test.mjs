import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { bindHoldDrag, siblingTargets } from "../src/editor/reorder.ts";
test("drag handle starts immediately; long press starts sorting; ordinary selection does not", async () => {
  const dom = new JSDOM(
    "<section><button>⠿</button><div contenteditable>文字</div></section>",
  );
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  const row = document.querySelector("section"),
    handle = document.querySelector("button"),
    content = document.querySelector("div");
  const calls = [];
  bindHoldDrag(
    row,
    {
      start: () => calls.push("start"),
      move: () => calls.push("move"),
      end: (c) => calls.push(c ? "cancel" : "end"),
    },
    handle,
  );
  const pointer = (target, type, x = 0) =>
    target.dispatchEvent(
      new dom.window.MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: x,
        clientY: 20,
      }),
    );
  pointer(handle, "pointerdown");
  pointer(content, "pointermove", 30);
  pointer(content, "pointerup", 30);
  assert.deepEqual(calls, ["start", "move", "end"]);
  calls.length = 0;
  pointer(content, "pointerdown");
  pointer(content, "pointermove", 30);
  await new Promise((r) => setTimeout(r, 470));
  pointer(content, "pointerup", 30);
  assert.deepEqual(calls, []);
  pointer(content, "pointerdown");
  await new Promise((r) => setTimeout(r, 470));
  pointer(content, "pointermove", 15);
  pointer(content, "pointerup", 15);
  assert.deepEqual(calls, ["start", "move", "end"]);
  dom.window.close();
});

test("group buttons support a held drag without turning an ordinary click into sorting", async () => {
  const dom = new JSDOM(
    '<section><button class="group-name">分组</button><button class="group-menu">⋯</button></section>',
  );
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  const row = document.querySelector("section"),
    name = document.querySelector(".group-name"),
    menu = document.querySelector(".group-menu"),
    calls = [];
  bindHoldDrag(row, {
    holdSelector: ".group-name",
    start: () => calls.push("start"),
    move: () => {},
    end: (cancel) => calls.push(cancel ? "cancel" : "end"),
  });
  const send = (target, type) =>
    target.dispatchEvent(
      new dom.window.MouseEvent(type, { bubbles: true, button: 0 }),
    );
  send(name, "pointerdown");
  send(name, "pointerup");
  assert.deepEqual(calls, []);
  send(menu, "pointerdown");
  await new Promise((r) => setTimeout(r, 470));
  send(menu, "pointerup");
  assert.deepEqual(calls, []);
  send(name, "pointerdown");
  await new Promise((r) => setTimeout(r, 470));
  dom.window.dispatchEvent(new dom.window.Event("blur"));
  assert.deepEqual(calls, ["start", "cancel"]);
  dom.window.close();
});

test("touch sorting starts only on the held handle and stops on cancellation", async () => {
  const dom = new JSDOM("<section><button>⠿</button><div contenteditable>文字</div></section>");
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  const row = document.querySelector("section");
  const handle = row.querySelector("button");
  const content = row.querySelector("div");
  const calls = [];
  bindHoldDrag(row, {
    mobile: true,
    start: () => calls.push("start"),
    move: () => calls.push("move"),
    end: cancel => calls.push(cancel ? "cancel" : "drop"),
  }, handle);
  const send = (target, type, pointerId = 1, x = 0) => {
    const event = new window.MouseEvent(type, { bubbles: true, clientX: x });
    Object.assign(event, { pointerId, pointerType: "touch" });
    target.dispatchEvent(event);
  };
  send(content, "pointerdown");
  await new Promise(resolve => setTimeout(resolve, 470));
  send(content, "pointerup");
  assert.deepEqual(calls, []);
  send(handle, "pointerdown");
  send(handle, "pointermove", 1, 30);
  await new Promise(resolve => setTimeout(resolve, 470));
  send(handle, "pointerup", 1, 30);
  assert.deepEqual(calls, []);
  send(handle, "pointerdown");
  await new Promise(resolve => setTimeout(resolve, 470));
  send(handle, "pointerup", 2);
  send(handle, "pointermove", 1, 30);
  send(handle, "pointercancel");
  assert.deepEqual(calls, ["start", "move", "cancel"]);
  dom.window.close();
});

test("touch targets are headings of the same level and parent or sibling body entries", () => {
  const head = (id, level) => ({ id, kind: "heading", level });
  const body = id => ({ id, kind: "item", level: 1 });
  const nodes = [head("a", 1), head("a4", 4), body("a4a"), body("a4b"),
    head("a4peer", 4), head("b", 1), head("b4", 4), body("b4a")];
  assert.deepEqual([...siblingTargets(nodes, "a")], ["b"]);
  assert.deepEqual([...siblingTargets(nodes, "a4")], ["a4peer"]);
  assert.deepEqual([...siblingTargets(nodes, "a4a")], ["a4b"]);
});
