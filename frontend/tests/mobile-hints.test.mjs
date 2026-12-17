import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountMobileHints} from '../src/editor/mobile-hints.ts';
const delay=()=>new Promise(r=>setTimeout(r,30));
test('a hold shows help without invoking the action; movement cancels and ordinary tap still works',async()=>{
 const dom=new JSDOM('<button title="详细功能">删除</button><div contenteditable="true">正文</div>');globalThis.window=dom.window;globalThis.document=dom.window.document;
 const button=document.querySelector('button');let clicks=0;button.onclick=()=>clicks++;
 const down=()=>button.dispatchEvent(new window.MouseEvent('pointerdown',{bubbles:true,button:0,clientX:10,clientY:10}));
 const stop=mountMobileHints(document,10);
 down();await delay();assert.equal(document.querySelector('[role=tooltip]').textContent,'详细功能');
 button.dispatchEvent(new window.MouseEvent('pointerup',{bubbles:true}));button.click();assert.equal(clicks,0);assert.equal(document.querySelector('[role=tooltip]'),null);
 down();document.dispatchEvent(new window.MouseEvent('pointermove',{bubbles:true,clientX:40,clientY:40}));await delay();assert.equal(document.querySelector('[role=tooltip]'),null);
 button.dispatchEvent(new window.MouseEvent('pointerup',{bubbles:true}));button.click();assert.equal(clicks,1);
 stop();dom.window.close();
});

test('cancelled holds never block another action and changing help no longer causes native hover tips',async()=>{
 const dom=new JSDOM('<button id="first" title="原始说明">长按</button><button id="next">其他操作</button>');globalThis.window=dom.window;globalThis.document=dom.window.document;
 const first=document.getElementById('first'),next=document.getElementById('next');let clicks=0;next.onclick=()=>clicks++;
 const stop=mountMobileHints(document,5);
 assert.equal(first.hasAttribute('title'),false);
 first.dispatchEvent(new window.MouseEvent('pointerdown',{bubbles:true,button:0}));await delay();
 first.dispatchEvent(new window.Event('pointercancel',{bubbles:true}));next.click();assert.equal(clicks,1);
 first.title='新的说明';await Promise.resolve();assert.equal(first.hasAttribute('title'),false);assert.equal(first.dataset.longpressHint,'新的说明');
 first.dispatchEvent(new window.MouseEvent('pointerdown',{bubbles:true,button:0}));await delay();
 assert.equal(document.querySelector('[role=tooltip]').textContent,'新的说明');
 first.dispatchEvent(new window.MouseEvent('pointerup',{bubbles:true}));next.click();assert.equal(clicks,2);
 stop();assert.equal(first.title,'新的说明');dom.window.close();
});

test('attachment holds invoke the custom action once and scrolling cancels the gesture', async () => {
 const dom=new JSDOM('<div data-longpress-action title="复制文件名"><span>截图.png</span></div>');
 const root=dom.window.document, card=root.querySelector('div'), label=card.firstElementChild;
 let holds=0;
 card.addEventListener('prombee-longpress',()=>holds++);
 const stop=mountMobileHints(root,10);
 const pointer=(type,x)=>label.dispatchEvent(new dom.window.MouseEvent(type,{bubbles:true,button:0,clientX:x}));
 try {
  pointer('pointerdown',10); pointer('pointermove',40);
  await delay(); assert.equal(holds,0);
  pointer('pointerdown',10); await delay(); pointer('pointerup',10);
  assert.equal(holds,1);
  assert.equal(root.querySelector('[role=tooltip]'),null);
 } finally { stop(); dom.window.close(); }
});
