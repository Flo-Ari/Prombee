import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {waitFor} from './helpers/wait-for.mjs';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/?mobile=1'});
for(const key of ['window','document','localStorage','navigator']) Object.defineProperty(globalThis,key,{value:dom.window[key],configurable:true});
globalThis.setInterval=()=>0;
globalThis.requestAnimationFrame=fn=>fn();
window.requestAnimationFrame=fn=>setTimeout(fn,0);window.cancelAnimationFrame=clearTimeout;
window.HTMLElement.prototype.scrollIntoView=()=>{};
const {AppShell}=await import('../src/components/AppShell.tsx');
document.getElementById('root').innerHTML=renderToStaticMarkup(React.createElement(AppShell));
const source={current:'round',documents:[{id:'round',name:'自定义轮次',nodes:[{id:'body',kind:'item',level:1,html:'移动端正文'}],
 attachments:[{id:'asset',name:'截图.png',type:'image/png',path:'/tmp/截图.png',size:5}]}],dark:false,font:'sans-serif',size:14};
const copies=[], shares=[];
const feedbackActions = [];
let resolveSend;
window.pywebview={api:{
 clipboard:async (text,files)=>copies.push({text,files}),
 shareAttachments:async files=>shares.push(files),
}};
globalThis.fetch=async(url,options)=>({ok:true,json:async()=>{
 if(url.startsWith('/api/other')) return {enabled:false,recognizeMarkdown:true,pairDelimiters:true,theme:'system'};
 if(url==='/api/update') return {current:'0.9.28',status:'current',canInstall:true,mode:'android'};
 if (url === '/api/feedback') {
   if (!options) return { repository: 'Flo-Ari/Prombee', issue: 27, available: true };
   const payload = JSON.parse(options.body);
   feedbackActions.push(payload);
   if (payload.action === 'send') return new Promise(resolve => { resolveSend = resolve; });
   throw new Error('Unexpected feedback action');
 }
 return options?{revision:1}:{state:structuredClone(source),revision:0};
}});
await import('../src/editor/app.ts');
const $=id=>document.getElementById(id);
test('mobile settings and updates switch independently and exclude-empty stays outside the editor toolbar',async()=>{
 assert.equal(document.body.dataset.page,'editor');
 $('settingsTab').click();assert.equal(document.body.dataset.page,'other');
 assert.equal($('otherPanel').hidden,false);assert.equal($('settingsToolbar').hidden,false);
 assert.equal($('settingsTab').getAttribute('aria-selected'),'true');
 assert.equal($('deleteEmpty').closest('#otherPanel'),$('otherPanel'));
 assert.equal($('deleteEmpty').getAttribute('aria-pressed'),'true');
 $('deleteEmpty').click();assert.equal($('deleteEmpty').getAttribute('aria-pressed'),'false');
 $('rolesTab').click();assert.equal(document.body.dataset.page,'roles');
 assert.equal($('rolesPanel').hidden,false);
 assert.equal($('settingsTab').getAttribute('aria-selected'),'true');
 $('otherTab').click();assert.equal(document.body.dataset.page,'other');
 $('updatesTab').click();assert.equal(document.body.dataset.page,'updates');
 assert.equal($('settingsTab').getAttribute('aria-selected'),'false');
 assert.equal($('updatesTab').getAttribute('aria-selected'),'true');
 $('settingsTab').click();assert.equal(document.body.dataset.page,'other');
 assert.equal($('deleteEmpty').getAttribute('aria-pressed'),'false');
 $('settingsTab').click();assert.equal(document.body.dataset.page,'updates');
 $('editorTab').click();assert.equal(document.body.dataset.page,'editor');
 assert.equal(document.querySelector('#editorToolbar #deleteEmpty'),null);
 assert.equal(document.querySelectorAll('header #updatesTab').length,1);
 document.queryCommandState=()=>false;
});

test('mobile prompts copy as text and attachments share separately with a filename hold', async () => {
 $('copy').click();
 await waitFor(()=>copies.length===1);
 assert.match(copies[0].text,/移动端正文/);
 assert.deepEqual(copies[0].files,[]);
 document.querySelector('.attachment-transfer').click();
 await waitFor(()=>shares.length===1);
 assert.deepEqual(shares[0],['asset']);
 const card=document.querySelector('.attachment-card');
 card.dispatchEvent(new window.Event('prombee-longpress'));
 await waitFor(()=>copies.length===2);
 assert.deepEqual(copies[1],{text:'截图.png',files:[]});
 card.querySelector('[aria-label="附件操作"]').click();
 const copyFile=[...document.querySelectorAll('.attachment-menu button')].find(button=>button.textContent==='复制文件');
 copyFile.click();
 await waitFor(()=>copies.length===3);
 assert.deepEqual(copies[2],{text:'',files:['asset']});
});

test('mobile sends without authorization and retries the untouched draft with the same ID', async () => {
 $('settingsTab').click();
 $('feedbackTab').click();
 assert.equal(document.body.dataset.page, 'feedback');
 assert.equal($('settingsTab').getAttribute('aria-selected'), 'true');
 assert.equal($('feedbackPanel').hidden, false);
 const draft = $('feedbackDraft');
 const send = $('sendFeedback');
 assert.equal(draft.placeholder, '请编辑您使用本应用的意见和建议，我会尽快更新');
 const original = '  安卓意见 🐝\n\n**正文**  \n';
 draft.value = original;
 draft.dispatchEvent(new window.Event('input'));
 await waitFor(() => !send.disabled);
 assert.equal($('feedbackTarget'), null);
 assert.equal(send.textContent, '发送');
 assert.equal($('feedbackStatus').parentElement, send.parentElement);
 assert.doesNotMatch($('feedbackPanel').textContent, /GitHub|Flo-Ari\/Prombee/);
 assert.equal($('authorizeFeedback'), null);
 assert.deepEqual(feedbackActions, []);

 send.click();
 send.click();
 assert.equal(send.disabled, true);
 assert.equal($('feedbackStatus').textContent, '发送中…');
 await waitFor(() => !!resolveSend);
 assert.equal(feedbackActions.length, 1);
 const payload = feedbackActions[0];
 assert.match(payload.id, /^[a-f0-9]{32}$/);
 assert.deepEqual(payload, {action: 'send', id: payload.id, body: original});
 resolveSend({status: 'retry'});
 await waitFor(() => !send.disabled);
 assert.equal($('feedbackStatus').textContent, '发送结果未确认，可重试');
 $('languageTab').click();
 $('feedbackTab').click();
 assert.equal(draft.value, original);
 resolveSend = undefined;
 send.click();
 await waitFor(() => !!resolveSend);
 assert.deepEqual(feedbackActions[1], payload);
 resolveSend({status: 'sent'});
 await waitFor(() => draft.value === '');
 assert.equal($('feedbackStatus').textContent, '已发送');
 assert.equal($('feedbackStatus').parentElement, send.parentElement);
 assert.equal(send.disabled, true);
});

test('mobile keeps the draft on rejection and retains the next ID when rate limited', async () => {
 const draft = $('feedbackDraft');
 const send = $('sendFeedback');
 draft.value = '需要保留的反馈';
 draft.dispatchEvent(new window.Event('input'));
 resolveSend = undefined;
 send.click();
 await waitFor(() => !!resolveSend);
 const rejected = feedbackActions.at(-1);
 resolveSend({status: 'rejected'});
 await waitFor(() => !send.disabled);
 assert.equal(draft.value, rejected.body);
 assert.equal(draft.readOnly, false);

 resolveSend = undefined;
 send.click();
 await waitFor(() => !!resolveSend);
 const payload = feedbackActions.at(-1);
 assert.notEqual(payload.id, rejected.id);
 resolveSend({status: 'rate-limited'});
 await waitFor(() => !send.disabled);
 assert.equal($('feedbackStatus').textContent, '发送频率受限，请稍后重试');
 assert.equal(draft.readOnly, true);
 assert.equal(draft.value, payload.body);
 resolveSend = undefined;
 send.click();
 await waitFor(() => !!resolveSend);
 assert.deepEqual(feedbackActions.at(-1), payload);
 resolveSend({status: 'sent'});
 await waitFor(() => draft.value === '');
});

test('mobile preview only displays editor round content across tabs', () => {
 if (document.body.dataset.page !== 'editor') $('editorTab').click();
 const field = () => document.querySelector('#paper .content');
 const originalEditor = field().textContent;
 field().textContent = 'MOBILE_EDITOR_ONLY';
 field().dispatchEvent(new window.Event('input'));
 $('commonTab').click();
 const originalCommon = field().textContent;
 field().textContent = 'MOBILE_COMMON_EXCLUDED';
 field().dispatchEvent(new window.Event('input'));
 $('template').click();
 assert.equal(document.body.dataset.page, 'template');
 if (!field()) {
   document.querySelector('.empty-document button').click();
 }
 const originalTemplate = field().textContent;
 field().textContent = 'MOBILE_TEMPLATE_EXCLUDED';
 field().dispatchEvent(new window.Event('input'));
 for (const [from, expected] of [['editorTab', 'editor'], ['commonTab', 'common'], ['template', 'template'], ['compare', 'compare']]) {
   if (document.body.dataset.page !== expected) $(from).click();
   $('preview').click();
   $('previewRaw').click();
   assert.match($('rawMarkdown').textContent, /MOBILE_EDITOR_ONLY/, from);
   assert.doesNotMatch($('rawMarkdown').textContent, /MOBILE_COMMON_EXCLUDED|MOBILE_TEMPLATE_EXCLUDED/, from);
   $('previewRendered').click();
   assert.match($('previewContent').textContent, /MOBILE_EDITOR_ONLY/, from);
   assert.doesNotMatch($('previewContent').textContent, /MOBILE_COMMON_EXCLUDED|MOBILE_TEMPLATE_EXCLUDED/, from);
 }
 if (document.body.dataset.page !== 'editor') $('editorTab').click();
 field().textContent = originalEditor;
 field().dispatchEvent(new window.Event('input'));
 $('commonTab').click();
 field().textContent = originalCommon;
 field().dispatchEvent(new window.Event('input'));
 $('template').click();
 field().textContent = originalTemplate;
 field().dispatchEvent(new window.Event('input'));
 $('editorTab').click();
});
