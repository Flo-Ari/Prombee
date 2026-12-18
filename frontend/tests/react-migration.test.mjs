import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { readFile as reactFixture } from './helpers/read-fixture.mjs';

test('React shell preserves every existing control ID, type, label, option and native integration selector', async () => {
  const before = new JSDOM(await readFile(new URL('./fixtures/editor-compatibility.html', import.meta.url), 'utf8')).window.document;
  const after = new JSDOM(await reactFixture(new URL('../dist/index.html', import.meta.url), 'utf8')).window.document;
  const original = [...before.querySelectorAll('[id]')];
  const added = ["cancelRole", "languagePanel", "languageStatus", "languageTab", "outline", "outlineEdges", "outlineEntries", "outlineResize", "outlineToggle", "roleForm", "roleName", "roleStatus", "rolesList", "rolesPanel", "rolesTab", "submitRole"];
  assert.deepEqual([...after.querySelectorAll('[id]:not(#root)')]
    .filter(element => !before.getElementById(element.id))
    .map(element => element.id).sort(), added);
  const updatedAttributes = {
    installUpdate: { title: "安装已检查到的更新" },
    listType: { "aria-label": "正文序号" },
    deleteEmpty: { title: "复制时排除空标题和空正文；保留原始条目" },
  };
  for (const control of original) {
    const current = after.getElementById(control.id);
    assert.ok(current, control.id);
    assert.equal(current.tagName, control.tagName, control.id);
    for (const attribute of ['aria-label', 'aria-controls', 'role', 'type', 'title', 'min', 'max'])
      assert.equal(current.getAttribute(attribute),
        updatedAttributes[control.id]?.[attribute] ?? control.getAttribute(attribute),
        `${control.id}: ${attribute}`);
    assert.equal(current.hidden, control.id === "installUpdate" ? false : control.hidden, control.id);
    if (control.tagName === 'SELECT') {
      assert.deepEqual([...current.options].map(o => [o.value, o.textContent.trim()]),
        [...control.options].map(o => [o.value, o.textContent.trim()]), control.id);
    }
  }
  assert.equal(after.querySelectorAll('.window-header').length, 1);
  assert.equal(after.querySelectorAll('main').length, 1);
  assert.equal(after.querySelector('.workspace main'), after.querySelector('main'));
});
