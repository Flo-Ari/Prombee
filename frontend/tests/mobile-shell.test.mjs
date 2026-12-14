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
 for(const [button,parent,className] of [[formatting,document.getElementById('editorToolbar'),'formatting-open']]){
   assert.equal(button.getAttribute('aria-expanded'),'false');
   button.click();assert.equal(button.getAttribute('aria-expanded'),'true');assert.ok(parent.classList.contains(className));
   button.click();assert.equal(button.getAttribute('aria-expanded'),'false');assert.ok(!parent.classList.contains(className));
   assert.equal(document.getElementById('paper'),paper);assert.equal(content.textContent,'尚在编写中的内容');assert.ok(content.isConnected);
 }
 assert.ok(document.querySelector('#root > header + .mobile-workspace'));
 assert.equal(document.getElementById('outline').nextElementSibling, document.querySelector('main'));
 for(const id of ['template','libraryTab','compare','preview','commonTab','settingsTab','updatesTab']) assert.ok(document.querySelector('header #'+id),id);
 assert.ok(document.querySelector('#otherPanel #deleteEmpty'));
 assert.equal(document.querySelector('#editorToolbar #deleteEmpty'),null);
 assert.equal(document.getElementById('settingsTab').textContent.trim(),'设置');
 assert.equal(document.querySelector('#settingsTab svg'),null);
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
