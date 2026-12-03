import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { installCommonPresets, mergeLegacyCommonDraft, commonPrompts, aociPrompts } from "../src/editor/common-presets.ts";
import { plain } from "../src/editor/core.ts";
globalThis.document = new JSDOM("").window.document;
test("default common prompts are literal editable content and migrate once without overwriting", () => {
  const original = {id:"mine",kind:"item",level:1,html:"已有内容"};
  const collection = {nodes:[original]};
  assert.equal(installCommonPresets(collection), true);
  assert.equal(collection.nodes.includes(original), true);
  const headings = collection.nodes.filter(n => n.kind === "heading");
  assert.deepEqual(headings.map(n => [n.level, plain(n.html)]), [[1,"AOCI"]]);
  for (const text of [...commonPrompts,...aociPrompts]) {
    const matches = collection.nodes.filter(n => plain(n.html) === text);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].raw, true);
  }
  collection.nodes.splice(0, 1); // deletion is intentional; don't reinstall it
  const stored = JSON.parse(JSON.stringify(collection));
  assert.equal(installCommonPresets(stored), false);
  assert.deepEqual(stored, collection);
});
test("existing matching prompts and AOCI heading are not duplicated", () => {
  const collection = {nodes:[{id:"aoci",kind:"heading",level:1,html:"AOCI"}, {id:"body",kind:"item",level:1,html:aociPrompts[1]}]};
  installCommonPresets(collection);
  assert.equal(collection.nodes.filter(n => plain(n.html) === "AOCI").length,1);
  assert.equal(collection.nodes.filter(n => plain(n.html) === aociPrompts[1]).length,1);
});

test("version one adds only the two new prompts without resurrecting deleted defaults", () => {
  const collection = {defaultsVersion:1,nodes:[]};
  assert.equal(installCommonPresets(collection),true);
  assert.deepEqual(collection.nodes.map(n => plain(n.html)),commonPrompts.slice(-2));
  assert.equal(installCommonPresets(collection),false);
});

test("legacy unsaved common drafts preserve edited content and hierarchy", () => {
  const shared={nodes:[{id:"a",kind:"heading",level:1,html:"A"},{id:"b",kind:"item",level:1,html:"saved"}]};
  const legacy={nodes:[{id:"x",kind:"heading",level:1,html:"A"},{id:"y",kind:"item",level:1,html:"unsaved"}]};
  mergeLegacyCommonDraft(shared,legacy);
  assert.deepEqual(shared.nodes.map(n=>n.html),["A","saved","A","unsaved"]);
  mergeLegacyCommonDraft(shared,legacy);
  assert.equal(shared.nodes.length,4);
});
