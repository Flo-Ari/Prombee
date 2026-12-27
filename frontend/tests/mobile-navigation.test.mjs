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
window.pywebview={api:{
 clipboard:async (text,files)=>copies.push({text,files}),
 shareAttachments:async files=>shares.push(files),
}};
globalThis.fetch=async(url,options)=>({ok:true,json:async()=>{
 if(url.startsWith('/api/other')) return {enabled:false,recognizeMarkdown:true,pairDelimiters:true,theme:'system'};
 if(url==='/api/update') return {current:'0.9.28',status:'current',canInstall:true,mode:'android'};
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
