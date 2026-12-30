import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const source=ts.transpileModule(await readFile(new URL('../src/lib/offline-shell.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
test('an explicit update waits for the newly installed shell rather than accepting the older active worker',async()=>{
  const oldNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator'),oldDocument=globalThis.document,oldWindow=globalThis.window;
  let resolveUpdate,activated,updated=false,unregistered=false;
  const active={state:'activated'},installing={state:'installing',addEventListener:(type,fn)=>activated=fn,removeEventListener:()=>{}};
  const registration={active,installing:null,waiting:null,update:()=>{updated=true;return new Promise(resolve=>{resolveUpdate=()=>{registration.installing=installing;resolve();};});}};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false,serviceWorker:{register:async()=>registration,getRegistrations:async()=>[{scope:'https://canvas.example/canvas/',unregister:async()=>{unregistered=true;}}]}}});
  globalThis.window={};globalThis.document={documentElement:{dataset:{}}};
  try{
    const {ensureOfflineShell}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
    assert.equal(await ensureOfflineShell(),true);
    let ready=false;const update=ensureOfflineShell(true).then(()=>{ready=true;});
    await new Promise(resolve=>setImmediate(resolve));assert.equal(updated,true);assert.equal(ready,false);
    resolveUpdate();await new Promise(resolve=>setImmediate(resolve));assert.equal(ready,false,'old active worker is insufficient while a new shell is installing');
    installing.state='activated';activated();await update;
    assert.equal(ready,true);assert.equal(unregistered,true);assert.equal(document.documentElement.dataset.offlineReady,'true');
  }finally{
    if(oldNavigator)Object.defineProperty(globalThis,'navigator',oldNavigator);else delete globalThis.navigator;
    if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;
    if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;
  }
});

test('native local UI starts immediately and retires only old KaeruNote worker registrations',async()=>{
  const old=Object.fromEntries(['navigator','document','window','location'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const unregistered=[];let registerCalls=0,release;
  const registrations=new Promise(resolve=>{release=resolve;});
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false,serviceWorker:{
    register:async()=>{registerCalls++;throw Error('Native should not register another worker');},
    getRegistrations:()=>registrations,
  }}});
  Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:'https://canvas.example'}});
  globalThis.document={documentElement:{dataset:{}}};globalThis.window={CanvasApp:{getAppVersion:()=> '0.4.8-local-first'}};
  try{
    const {ensureOfflineShell}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64')+'#native');
    assert.equal(await ensureOfflineShell(),true,'native assets are immediately usable even while cleanup is pending');
    assert.equal(document.documentElement.dataset.offlineReady,'true');assert.equal(registerCalls,0);
    const scopes=['https://canvas.example/','https://canvas.example/canvas/','https://canvas.example/another-app/','https://outside.example/'];
    release(scopes.map(scope=>({scope,unregister:async()=>{unregistered.push(scope);return true;}})));await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(unregistered,scopes.slice(0,2));assert.equal(registerCalls,0);
  }finally{for(const [key,value] of Object.entries(old)){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}}
});
