import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/?mobile=1'});
globalThis.window=dom.window;globalThis.document=dom.window.document;
const {AppShell}=await import('../src/components/AppShell.tsx');
const awaitStyles=await import('../src/editor/buttons.ts');
test('mobile keeps pages visible and formatting disclosure preserves the mounted editor',()=>{
 const root=createRoot(document.getElementById('root'));
 flushSync(()=>root.render(React.createElement(AppShell)));
 const controls=[...document.querySelectorAll('[id]')].map(e=>e.id);
 assert.equal(new Set(controls).size,controls.length);
 const paper=document.getElementById('paper');
 const content=document.createElement('div');content.contentEditable='true';content.textContent='尚在编写中的内容';paper.append(content);
 assert.equal(document.getElementById('mobileNavigation'),null);
 const formatting=document.getElementById('mobileFormatting');
 const formatControls=document.getElementById(formatting.getAttribute('aria-controls'));
 for (const selector of ['#font','#size','#bold','#italic','#color','#clear'])
   assert.ok(formatControls.querySelector(selector));
 assert.equal(formatControls.querySelector('#voiceInput'),null);
 for(const [button,parent,className] of [[formatting,document.getElementById('editorToolbar'),'formatting-open']]){
   assert.equal(button.getAttribute('aria-expanded'),'false');
   button.click();assert.equal(button.getAttribute('aria-expanded'),'true');assert.ok(parent.classList.contains(className));
   button.click();assert.equal(button.getAttribute('aria-expanded'),'false');assert.ok(!parent.classList.contains(className));
   assert.equal(document.getElementById('paper'),paper);assert.equal(content.textContent,'尚在编写中的内容');assert.ok(content.isConnected);
 }
 assert.ok(document.querySelector('#root > header + .mobile-tool-rail + .mobile-workspace'));
 assert.equal(document.getElementById('outline').nextElementSibling, document.querySelector('main'));
 for(const id of ['template','libraryTab','compare','preview','commonTab','settingsTab','updatesTab']) assert.ok(document.querySelector('header #'+id),id);
 assert.ok(document.querySelector('#otherPanel #deleteEmpty'));
 assert.equal(document.querySelector('#editorToolbar #deleteEmpty'),null);
 assert.equal(document.getElementById('settingsTab').getAttribute('aria-label'),'设置');
 assert.ok(document.querySelector('#settingsTab svg[aria-hidden="true"]'));
 const language = document.getElementById('interfaceLanguage');
 assert.equal(language.labels[0].textContent, '界面语言');
 assert.ok(language.hasAttribute('data-native'));
 assert.deepEqual([...language.options].map(option => [option.value, option.lang, option.text]),
   [['zh-CN','zh-CN','简体中文'],['zh-Hant','zh-Hant','繁體中文'],
    ['en-US','en-US','American English'],['en-GB','en-GB','British English']]);
 const {mountButtonStyles}=awaitStyles;
 const stop=mountButtonStyles();
 assert.ok(document.getElementById('settingsTab').classList.contains('button-standard'));
 assert.ok(!document.getElementById('settingsTab').classList.contains('button-frameless'));
 stop();
 flushSync(()=>root.unmount());
});

test('the mobile marker changes the select model and keeps the entry focused',async()=>{
 const {renderEntries}=await import('../src/components/EditorEntries.tsx');
 const root=createRoot(document.getElementById('root'));flushSync(()=>root.render(React.createElement(AppShell)));
 const paper=document.getElementById('paper');const model=document.getElementById('headingLevel');let requested;
 model.onchange=()=>{requested=model.value};
 const entry={id:'phone-entry',kind:'item',level:1,html:'正在编辑'};
 const props={nodes:[entry],folded:new Set(),visibility:new Map([[entry.id,{excluded:false,inherited:false}]]),selected:new Set(),multi:false,common:false,emptyLabel:'',actions:{bindContent(n,field){field.innerHTML=n.html},bindRow(){},title:x=>x}};
 renderEntries(paper,props);
 const marker=paper.querySelector('.marker-level');assert.ok(marker.hasAttribute('data-native'));
 marker.value='2';marker.dispatchEvent(new window.Event('change',{bubbles:true}));
 assert.equal(requested,'2');assert.equal(document.activeElement,paper.querySelector('.content'));
 flushSync(()=>root.unmount());
});

test('outline folds only the parent branch and selects the full row', async () => {
 const { mountOutline } = await import('../src/editor/outline.ts');
 const root = createRoot(document.getElementById('root'));
 flushSync(() => root.render(React.createElement(AppShell)));
 const panel = document.getElementById('outline');
 const paper = document.getElementById('paper');
 const visibleRow = document.createElement('section');
 visibleRow.className = 'row';
 visibleRow.getBoundingClientRect = () => ({width: 300, top: 0, bottom: 40});
 const row = document.createElement('section');
 row.className = 'row';
 row.getBoundingClientRect = () => ({width: 300, top: 800, bottom: 840});
 paper.closest('main').getBoundingClientRect = () => ({top: 0, bottom: 400, height: 400});
 paper.append(visibleRow, row);
 let jumped;
 const outline = mountOutline(id => { jumped = id; });
 outline.toggle();
 outline.show(true, [
   { id:'parent', kind:'heading', level:1, html:'父标题' },
   { id:'child', kind:'heading', level:2, html:'子标题' },
   { id:'sibling', kind:'heading', level:1, html:'同级标题' },
 ]);
 assert.equal(paper.style.getPropertyValue('--outline-row-width'), '300px');
 assert.ok(!visibleRow.hasAttribute('data-outline-row-held'));
 assert.ok(row.hasAttribute('data-outline-row-held'));
 const settled = new window.Event('transitionend');
 Object.defineProperty(settled, 'propertyName', {value: 'width'});
 panel.dispatchEvent(settled);
 assert.ok(!paper.hasAttribute('data-outline-moving'));
 assert.ok(!row.hasAttribute('data-outline-row-held'));
 const rows = () => [...document.querySelectorAll('.outline-row')];
 const stop = awaitStyles.mountButtonStyles();
 assert.ok(!rows()[0].querySelector('.outline-fold').matches('.button-standard'));
 stop();
 assert.equal(rows()[1].querySelector('.outline-fold'), null);
 rows()[0].querySelector('.outline-fold').click();
 assert.equal(rows()[1].hidden, true);
 assert.equal(rows()[2].hidden, false);
 rows()[0].querySelector('.outline-fold').click();
 assert.equal(rows()[1].hidden, false);
 rows()[1].querySelector('.outline-entry').click();
 assert.equal(rows()[1].dataset.selected, 'true');
 assert.equal(jumped, 'child');
 outline.toggle();
 outline.show(true, []);
 assert.ok(paper.hasAttribute('data-outline-moving'));
 outline.show(false, []);
 assert.ok(!paper.hasAttribute('data-outline-moving'));
 flushSync(() => root.unmount());
});
