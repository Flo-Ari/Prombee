import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  DEFAULT_COMMON_VERSION,
  defaultCommonSections,
  installCommonPresets,
  mergeLegacyCommonDraft,
} from "../src/editor/common-presets.ts";
import { plain } from "../src/editor/core.ts";

globalThis.document = new JSDOM("").window.document;

test("fresh initialization installs deployed default favorites with exact text, hierarchy, order and idempotence", () => {
  const collection = { nodes: [] };
  assert.equal(installCommonPresets(collection), true);
  assert.equal(collection.defaultsVersion, DEFAULT_COMMON_VERSION);
  assert.equal(collection.defaultListType, "unordered");
  const expected = defaultCommonSections.flatMap(section => [
    ["heading", 1, section.heading, section.collapsed],
    ...section.items.map(entry => {
      const text = typeof entry === "string" ? entry : entry.text;
      const raw = typeof entry === "string" ? undefined : (entry.raw ? true : undefined);
      return ["item", 1, text, raw];
    }),
  ]);
  assert.equal(collection.nodes.length, 28);
  assert.deepEqual(
    collection.nodes.filter(n => n.kind === "heading").map(n => [n.level, plain(n.html), n.collapsed]),
    [
      [1, "新项目", undefined],
      [1, "重构", undefined],
      [1, "交接", false],
      [1, "优化", false],
      [1, "AOCI", true],
    ],
  );
  assert.deepEqual(
    collection.nodes.map(n => [n.kind, n.level, plain(n.html), n.kind === "heading" ? n.collapsed : n.raw]),
    expected,
  );
  for (const item of collection.nodes.filter(n => n.kind === "item")) {
    assert.equal(item.listType, "unordered");
  }
  collection.nodes.splice(1, 1);
  const stored = JSON.parse(JSON.stringify(collection));
  assert.equal(installCommonPresets(stored), false);
  assert.deepEqual(stored, collection);
});

test("upgraded users retain existing favorites without overwriting or appending defaults", () => {
  const customV4 = {
    defaultsVersion: 4,
    nodes: [{ id: "u1", kind: "heading", level: 1, html: "我的收藏" }, { id: "u2", kind: "item", level: 1, html: "自定义内容" }],
  };
  const snapV4 = JSON.parse(JSON.stringify(customV4));
  assert.equal(installCommonPresets(customV4), false);
  assert.deepEqual(customV4, snapV4);

  const emptyV4 = { defaultsVersion: 4, nodes: [] };
  assert.equal(installCommonPresets(emptyV4), false);
  assert.deepEqual(emptyV4, { defaultsVersion: 4, nodes: [] });

  const customUnversioned = {
    nodes: [{ id: "legacy", kind: "item", level: 1, html: "旧版已有自定义收藏" }],
  };
  assert.equal(installCommonPresets(customUnversioned), true);
  assert.deepEqual(customUnversioned.nodes, [{ id: "legacy", kind: "item", level: 1, html: "旧版已有自定义收藏" }]);
  assert.equal(customUnversioned.defaultsVersion, DEFAULT_COMMON_VERSION);

  for (const version of [1, 2, 3]) {
    const existing = { defaultsVersion: version, nodes: [{ id: "keep", kind: "item", level: 1, html: `v${version} 收藏` }] };
    assert.equal(installCommonPresets(existing), true);
    assert.deepEqual(existing.nodes, [{ id: "keep", kind: "item", level: 1, html: `v${version} 收藏` }]);
    assert.equal(existing.defaultsVersion, DEFAULT_COMMON_VERSION);
  }
});

test("legacy unsaved common drafts preserve edited content and hierarchy", () => {
  const shared = { nodes: [{ id: "a", kind: "heading", level: 1, html: "A" }, { id: "b", kind: "item", level: 1, html: "saved" }] };
  const legacy = { nodes: [{ id: "x", kind: "heading", level: 1, html: "A" }, { id: "y", kind: "item", level: 1, html: "unsaved" }] };
  mergeLegacyCommonDraft(shared, legacy);
  assert.deepEqual(shared.nodes.map(n => n.html), ["A", "saved", "A", "unsaved"]);
  mergeLegacyCommonDraft(shared, legacy);
  assert.equal(shared.nodes.length, 4);
});
