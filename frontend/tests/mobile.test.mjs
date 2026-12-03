import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
const dom=new JSDOM('',{url:'http://localhost/?mobile=1'});
globalThis.window=dom.window;globalThis.document=dom.window.document;
const {mountMobileBridge}=await import('../src/editor/mobile.ts');
test('mobile native clipboard and system recognition return results to the editor',async()=>{
  const calls=[];
  window.PrombeeAndroid={
    copy(text,ids,id){calls.push([text,ids]);queueMicrotask(()=>window.dispatchEvent(new window.CustomEvent('prombee-android-copy',{detail:{id,ok:true}})))},
    speech(id){queueMicrotask(()=>window.dispatchEvent(new window.CustomEvent('prombee-android-speech',{detail:{id,text:'手机听写',error:''}})))},
    stopSpeech(){},closeFinished(){calls.push('closed')}
  };
  mountMobileBridge();
  assert.equal(document.documentElement.classList.contains('mobile'),true);
  await window.pywebview.api.clipboard('提示词',['asset']);
  assert.deepEqual(calls[0],['提示词','["asset"]']);
  const recognition=new window.SpeechRecognition();
  const result=await new Promise(resolve=>{recognition.onresult=e=>resolve(e.results[0][0].transcript);recognition.start()});
  assert.equal(result,'手机听写');
  window.webkit.messageHandlers.close.postMessage();assert.equal(calls.at(-1),'closed');
});
