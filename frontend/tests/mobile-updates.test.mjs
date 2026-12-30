import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {waitFor} from './helpers/wait-for.mjs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/?mobile=1'});
globalThis.window=dom.window;globalThis.document=dom.window.document;
const {AppShell}=await import('../src/components/AppShell.tsx');
const {mountUpdates}=await import('../src/editor/updates.ts');
const $=id=>document.getElementById(id);
const headerHasUpdate=()=>$('updatesTab').matches('.has-update');
function reset(){document.getElementById('root').innerHTML=renderToStaticMarkup(React.createElement(AppShell));}

test('mobile check prepares the update and start opens the installer',async()=>{
 reset();let status='idle';const actions=[];let saves=0,closed=0;
 window.addEventListener('prombee-close',()=>closed++);
 const ui=mountUpdates({beforeInstall:async()=>saves++,request:async(_,options)=>{
  const action=options&&JSON.parse(options.body).action;
  if(action){actions.push(action);status={check:'ready',install:'installer'}[action]||status;}
  return {ok:true,json:async()=>({current:'0.9.26',currentBuild:2,latest:'0.9.26',latestBuild:3,mode:'android',canInstall:true,status,cached:status==='ready',updateAvailable:!['idle','current'].includes(status)})};
 }});
 try{
  await ui.show();assert.equal($('checkUpdate').hidden,false);assert.equal($('installUpdate').hidden,false);assert.equal($('installUpdate').textContent,'启动更新');
  assert.equal($('installUpdate').disabled,true);
  await $('checkUpdate').onclick();assert.deepEqual(actions,['check']);assert.equal(saves,0);
  assert.equal($('currentVersion').textContent,'0.9.26');
  assert.equal($('latestVersion').textContent,'最新版本 0.9.26');
  assert.doesNotMatch($('settingsTab').title,/修订/);
  assert.ok(headerHasUpdate());
  assert.ok($('updatesTab').querySelector('.update-dot'));
  assert.match($('updatesTab').title, /可更新至 0.9.26/);
  for (const id of ['settingsTab', 'installUpdate']) {
   assert.ok(!$(id).matches('.has-update'));
   assert.equal($(id).querySelector('.update-dot'), null);
   assert.doesNotMatch($(id).title, /可更新至/);
  }
  await $('installUpdate').onclick();assert.deepEqual(actions,['check','install']);assert.ok(saves>=2);assert.equal(closed,0);
  assert.equal($('installUpdate').disabled,false);
  await $('installUpdate').onclick();assert.deepEqual(actions,['check','install','install']);
 }finally{ui.stop();}
});

test('mobile current and offline states keep a one-click retry and never install without confirmation',async()=>{
 reset();const actions=[];let offline=true;
 const ui=mountUpdates({beforeInstall:async()=>{},request:async(_,options)=>{
  const action=options&&JSON.parse(options.body).action;if(action)actions.push(action);
  if(action&&offline)throw Error('offline');
  return {ok:true,json:async()=>({current:'0.9.26',currentBuild:2,canInstall:true,status:'current',updateAvailable:false})};
 }});
 try{
  await ui.show();assert.equal($('checkUpdate').hidden,false);assert.equal($('installUpdate').hidden,false);assert.equal($('installUpdate').disabled,true);
  await $('checkUpdate').onclick();assert.equal($('updateStatus').textContent,'offline');assert.equal($('installUpdate').disabled,true);
  assert.ok(!headerHasUpdate());
  assert.ok(!$('installUpdate').matches('.has-update'));
  offline=false;await $('checkUpdate').onclick();assert.deepEqual(actions,['check','check']);
  assert.equal($('installUpdate').hidden,false);
 }finally{ui.stop();}
});

test('returning to the mobile app refreshes only the update tab badge', async () => {
 reset();
 const requests = [];
 let updateAvailable = false;
 const ui = mountUpdates({
  beforeInstall: async () => assert.fail('A badge refresh must not install'),
  request: async (_, options) => {
   requests.push(options && JSON.parse(options.body).action);
   return {ok:true, json:async()=>({
    current:'0.9.33', latest:updateAvailable ? '0.9.34' : undefined,
    canInstall:true, status:updateAvailable ? 'ready' : 'current', updateAvailable,
   })};
  },
 });
 const setVisible = (visible) => {
  Object.defineProperty(document, 'hidden', {value:!visible, configurable:true});
  document.dispatchEvent(new window.Event('visibilitychange'));
 };
 try {
  ui.start();
  await waitFor(() => $('currentVersion').textContent === '0.9.33');
  assert.ok(!headerHasUpdate());
  setVisible(false);
  assert.deepEqual(requests, ['startup']);
  updateAvailable = true;
  setVisible(true);
  await waitFor(headerHasUpdate);
  assert.ok(!$('settingsTab').hasAttribute('aria-description'));
  assert.match($('updatesTab').getAttribute('aria-description'), /可更新至 0.9.34/);
  assert.ok($('updatesPanel').hidden);
  assert.equal($('settingsTab').closest('header'), $('updatesTab').closest('header'));
  updateAvailable = false;
  setVisible(true);
  await waitFor(() => !headerHasUpdate());
  assert.ok(!$('settingsTab').hasAttribute('aria-description'));
  assert.ok(!$('updatesTab').hasAttribute('aria-description'));
 } finally {
  ui.stop();
  delete document.hidden;
 }
});
