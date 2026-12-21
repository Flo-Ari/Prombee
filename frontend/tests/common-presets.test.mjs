import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { installCommonPresets, mergeLegacyCommonDraft, commonPrompts, aociPrompts } from "../src/editor/common-presets.ts";
import { plain } from "../src/editor/core.ts";
globalThis.document = new JSDOM("").window.document;
const addedPrompts = commonPrompts.slice(5);
const oldGrillMe = "本项目使用grill-me skill，如果没有请下载";
const newGrillMe = "本项目使用grill-me skill，如果没有请下载，并给我选项让我选";
test("default common prompts are literal editable content and migrate once without overwriting", () => {
  const original = {id:"mine",kind:"item",level:1,html:"已有内容"};
  const collection = {nodes:[original]};
  assert.equal(installCommonPresets(collection), true);
  assert.equal(collection.nodes.includes(original), true);
  const headings = collection.nodes.filter(n => n.kind === "heading");
  assert.deepEqual(headings.map(n => [n.level, plain(n.html)]), [[1,"AOCI"],[1,"默认"]]);
  for (const text of [...commonPrompts,...aociPrompts]) {
    const matches = collection.nodes.filter(n => plain(n.html) === text);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].raw, true);
  }
  collection.nodes.splice(collection.nodes.findIndex(n=>plain(n.html) === commonPrompts[0]), 1); // deletion is intentional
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
  assert.deepEqual(collection.nodes.map(n => plain(n.html)),["默认",...addedPrompts,...commonPrompts.slice(3,5)]);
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

test("version two groups root defaults without including AOCI or changing stored entry state", () => {
  const preset = {id:"keep-id",kind:"item",level:1,html:commonPrompts[0],excluded:true,collapsed:true};
  const aoci = {id:"aoci",kind:"heading",level:1,html:"AOCI"};
  const aociBody = {id:"aoci-body",kind:"item",level:1,html:aociPrompts[0]};
  const collection = {defaultsVersion:2,nodes:[preset,aoci,aociBody]};
  installCommonPresets(collection);
  assert.deepEqual(collection.nodes.map(n=>plain(n.html)),["默认",...addedPrompts,commonPrompts[0],"AOCI",aociPrompts[0]]);
  assert.equal(collection.nodes.at(-3),preset);
  assert.equal(collection.nodes.at(-2),aoci);
  assert.equal(collection.nodes.at(-1),aociBody);
  assert.equal(collection.defaultsVersion,4);
  assert.equal(installCommonPresets(collection),false);
});
test("grouping defaults leaves custom root text and user heading scopes unchanged", () => {
  const preset = {id:"default",kind:"item",level:1,html:commonPrompts[0]};
  const root = {id:"root",kind:"item",level:1,html:"我的根条目"};
  const heading = {id:"heading",kind:"heading",level:2,html:"我的标题"};
  const custom = {id:"custom",kind:"item",level:1,html:commonPrompts[1]};
  const collection={defaultsVersion:2,nodes:[preset,root,heading,custom]};
  installCommonPresets(collection);
  assert.deepEqual(collection.nodes.slice(0,3),[root,heading,custom]);
  assert.deepEqual(collection.nodes.slice(3).map(n=>plain(n.html)),["默认",...addedPrompts,commonPrompts[0]]);
});
test("previously deleted defaults are not recreated by the new prompt migration", () => {
  const custom = {id:"mine",kind:"item",level:1,html:"自定义"};
  const collection={defaultsVersion:3,nodes:[custom]};
  installCommonPresets(collection);
  assert.equal(collection.nodes[0],custom);
  assert.deepEqual(collection.nodes.slice(1).map(n=>plain(n.html)),["默认",...addedPrompts]);
});
test("version three adds new defaults and updates the original grill-me text in place", () => {
  const heading = {id:"default",kind:"heading",level:1,html:"默认"};
  const original = {id:"grill",kind:"item",level:1,html:oldGrillMe,raw:true,excluded:true};
  const custom = {id:"custom",kind:"item",level:1,html:`<b>${oldGrillMe}</b>`};
  const matching = {id:"matching",kind:"item",level:1,html:"性能提高100倍"};
  const collection = {defaultsVersion:3,nodes:[heading,original,custom,matching]};
  assert.equal(installCommonPresets(collection),true);
  assert.equal(addedPrompts.length,12);
  assert.equal(collection.nodes[0],heading);
  assert.deepEqual(collection.nodes.slice(1,-3).map(n=>plain(n.html)),addedPrompts.filter(text=>text!==matching.html));
  assert.deepEqual(collection.nodes.slice(-3),[original,custom,matching]);
  assert.deepEqual(original,{id:"grill",kind:"item",level:1,html:newGrillMe,raw:true,excluded:true});
  assert.equal(custom.html,`<b>${oldGrillMe}</b>`);

  collection.nodes.splice(1,1);
  const stored = JSON.parse(JSON.stringify(collection));
  assert.equal(installCommonPresets(stored),false);
  assert.deepEqual(stored,collection);
});
