import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/?mobile=1'});
globalThis.window=dom.window;globalThis.document=dom.window.document;
const {AppShell}=await import('../src/components/AppShell.tsx');
const {mountUpdates}=await import('../src/editor/updates.ts');
const $=id=>document.getElementById(id);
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
  for (const id of ['settingsTab', 'updatesTab', 'installUpdate']) {
   assert.ok($(id).matches('.has-update'));
   assert.ok($(id).querySelector('.update-dot'));
   assert.match($(id).title, /可更新至 0.9.26/);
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
  for (const id of ['settingsTab', 'updatesTab', 'installUpdate'])
   assert.ok(!$(id).matches('.has-update'));
  offline=false;await $('checkUpdate').onclick();assert.deepEqual(actions,['check','check']);
  assert.equal($('installUpdate').hidden,false);
 }finally{ui.stop();}
});
