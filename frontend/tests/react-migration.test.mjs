import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { readFile as reactFixture } from './helpers/read-fixture.mjs';

test('React shell preserves every existing control ID, type, label, option and native integration selector', async () => {
  const before = new JSDOM(await readFile(new URL('./fixtures/editor-compatibility.html', import.meta.url), 'utf8')).window.document;
  const after = new JSDOM(await reactFixture(new URL('../dist/index.html', import.meta.url), 'utf8')).window.document;
  const original = [...before.querySelectorAll('[id]')];
  const added = ["authorizeFeedback", "cancelFeedbackAuthorization", "cancelRole",
    "feedbackDraft", "feedbackPanel", "feedbackStatus", "feedbackTab", "feedbackTarget", "interfaceLanguage", "languagePanel",
    "languageStatus", "languageTab", "outline", "outlineEdges", "outlineEntries", "outlineResize",
    "outlineToggle", "recoverSave", "retrySave", "roleForm", "roleName", "roleStatus", "rolesList", "rolesPanel", "rolesTab",
    "saveActions", "sendFeedback", "speechCustomHelp", "speechCustomSource", "speechDownload", "speechDownloadButton",
    "speechDownloadProgress", "speechLanguage", "speechModel", "speechModelStatus", "speechModelUrl",
    "speechSettings", "speechSettingsStatus", "speechSettingsTab", "submitRole"];
  assert.deepEqual([...after.querySelectorAll('[id]:not(#root)')]
    .filter(element => !before.getElementById(element.id))
    .map(element => element.id).sort(), added);
  const updatedAttributes = {
    otherPanel: { "aria-label": null },
    installUpdate: { title: "安装已检查到的更新" },
    libraryTab: { "aria-label": "文件", title: "文件" },
    listType: { "aria-label": "正文序号" },
    clear: { "aria-label": "清除格式", title: "清除格式" },
    collapseEmptyHeadings: { "aria-label": "收起空标题" },
    compareLeft: { "aria-label": "左侧轮次" },
    compareRight: { "aria-label": "右侧轮次" },
    copyHierarchy: { "aria-label": "更新层级", title: "更新层级" },
    copyJumpEnabled: { "aria-label": "应用跳转" },
    autoSort: { "aria-label": "改变条目顺序" },
    createTemporarySet: { "aria-label": "临时词集" },
    deleteEmpty: { "aria-label": "跳过空项", title: "复制时跳过空标题和空正文；保留原始条目" },
    floatingButton: { "aria-label": "悬浮球", title: "悬浮球" },
    previewRendered: { "aria-label": "Markdown 预览", title: "Markdown 预览" },
    previewRaw: { "aria-label": "原始 Markdown", title: "原始 Markdown" },
  };
  for (const control of original) {
    const current = after.getElementById(control.id);
    assert.ok(current, control.id);
    assert.equal(current.tagName, control.tagName, control.id);
    for (const attribute of ['aria-label', 'aria-controls', 'role', 'type', 'title', 'min', 'max'])
      assert.equal(current.getAttribute(attribute),
        Object.hasOwn(updatedAttributes[control.id] ?? {}, attribute)
          ? updatedAttributes[control.id][attribute] : control.getAttribute(attribute),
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
