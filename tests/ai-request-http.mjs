import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

test('real PHP HTTP BOT request parsing accepts new form and old JSON without losing Unicode',async t=>{
  const port=await new Promise((resolve,reject)=>{
    const s=createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port));});
  });
  const php=spawn('php',['-S','127.0.0.1:'+port,fileURLToPath(new URL('./ai-request-router.php',import.meta.url))],{stdio:'ignore'});
  t.after(()=>php.kill());
  let startupError;php.once('error',error=>{startupError=error});
  const url='http://127.0.0.1:'+port;
  let ready=false;
  for(let i=0;i<80;i++){if(startupError)throw startupError;try{if((await fetch(url)).ok){ready=true;break;}}catch{}await sleep(100);}
  assert.ok(ready,'PHP fixture failed to start');
  const src={phase:'expand',question:'以前の打ち合わせで決めたことを探して🐸',vocabulary:['文字 + & % =','\\uD800','改行\nのあるデータ'],history:[]};
  const send=(body,type)=>fetch(url,{method:'POST',body,headers:type?{'Content-Type':type}:undefined});
  const form=await send(new URLSearchParams({payload:JSON.stringify(src)}));
  assert.equal(form.status,200);assert.deepEqual(await form.json(),{body:src});
  const legacy=await send(JSON.stringify(src),'application/json');
  assert.equal(legacy.status,200);assert.deepEqual(await legacy.json(),{body:src});
  // PHP rejects these isolated escape units by default. Repair neither valid
  // pairs nor a literal backslash sequence in an older client's JSON.
  const invalid=String.raw`{"broken":"\uD800","low":"\uDC00","pair":"\uD83D\uDC38","literal":"\\uD800"}`;
  const repaired=await send(invalid,'application/json');
  assert.equal(repaired.status,200);assert.deepEqual(await repaired.json(),{body:{broken:'�',low:'�',pair:'🐸',literal:'\\uD800'}});
  for(const [body,type,code] of [
    ['', 'application/json','BOT-REQ-EMPTY'],
    ['[1]', 'application/json','BOT-REQ-OBJECT'],
    ['{"question":','application/json','BOT-REQ-JSON'],
    [new URLSearchParams({'payload[]':'value'}),undefined,'BOT-REQ-FORM'],
    [new URLSearchParams({}),undefined,'BOT-REQ-EMPTY'],
  ]){
    const result=await send(body,type);assert.equal(result.status,400);assert.equal((await result.json()).code,code);
  }
});
