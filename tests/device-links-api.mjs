import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

assert.equal(process.env.CANVAS_PRIVATE_TEST_DB,'1','Run against the dedicated disposable CI database only');
const scratch=mkdtempSync(join(tmpdir(),'kaeru-link-api-')),config=join(scratch,'config.ini');
writeFileSync(config,`[mysql]\nhost=127.0.0.1\nport=${process.env.CANVAS_TEST_MYSQL_PORT||3306}\ndatabase=canvas_private_test\nuser=root\npassword=fixture-only\n[auth]\npepper=${'0'.repeat(64)}\n`);
mkdirSync(join(scratch,'sessions'));
const env={...process.env,CANVAS_CONFIG_FILE:config,CANVAS_PRIVATE_STATE_FILE:join(scratch,'unused-state.json')};
const seed=spawnSync('php',['-r','require "server/bootstrap.php"; canvas_db()->exec(file_get_contents("sql/schema.mysql.sql"));'],{env,encoding:'utf8'});
assert.equal(seed.status,0,seed.stderr);
const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
const base='http://127.0.0.1:'+port,php=spawn('php',['-d','display_errors=0','-d','session.save_path='+join(scratch,'sessions'),'-S','127.0.0.1:'+port,'tests/private-access-router.php'],{env:{...env,PHP_CLI_SERVER_WORKERS:'4'},stdio:['ignore','ignore','pipe']});
let logs='';php.stderr.on('data',b=>logs+=b.toString());
function client(){
 const jar=new Map();return {jar,async request(path,method='GET',body,csrf,account){
  const response=await fetch(base+'/canvas/api.php?path='+encodeURIComponent(path),{method,headers:{Cookie:[...jar].map(([k,v])=>k+'='+v).join(';'),...(body?{'Content-Type':'application/json'}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...(account?{'X-Kaeru-Account':account}:{})},body:body?JSON.stringify(body):undefined});
  for(const raw of response.headers.getSetCookie()){const [pair]=raw.split(';'),i=pair.indexOf('=');jar.set(pair.slice(0,i),pair.slice(i+1));}
  const text=await response.text();let data;try{data=JSON.parse(text);}catch{}return {status:response.status,headers:response.headers,data,text};
 }};
}
const check=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,r.text);return r;};
const sess=async c=>(await check(c.request('/api/session'))).data;
const action=async(c,body,status=200)=>check(c.request('/api/device-links','POST',body,(await sess(c)).csrfToken),status);
const create=async c=>(await action(c,{action:'createWorkspace'})).data;
const newNote=async(c,s,title)=> (await check(c.request('/api/documents','POST',{title,content:{version:1,grid:'none',snap:false,items:[],layers:[],fixedNote:{html:'<p>'+title+'</p>'}},revision:0},s.csrfToken,s.accountId),201)).data;
try{
 let ready=false;for(let i=0;i<100;i++){try{await sess(client());ready=true;break;}catch{await delay(40);}}assert.ok(ready,logs);
 // Existing visitor account (the Android device) must retain its ID and notes.
 const a=client(),b=client(),stranger=client();
 const anonymous=await sess(a);assert.equal(anonymous.authenticated,false);
 const owner=(await check(a.request('/api/visitor','POST',{nickname:'Existing Android'},anonymous.csrfToken),201)).data;
 const note=await newNote(a,owner,'Android original');
 // Another account may already have its own notes. Do not overwrite them on link.
 const old=await create(b),oldNote=await newNote(b,old,'PC original'),oldCookie=b.jar.get('kn_link_device');
 assert.notEqual(owner.accountId,old.accountId);
 assert.equal((await check(b.request('/api/notes-index'))).data.documents[0].id,oldNote.id);
 await action(stranger,{action:'invite',accountId:owner.accountId},401);
 await check(a.request('/api/device-links','POST',{action:'invite',accountId:owner.accountId}),403);
 await action(a,{action:'invite',accountId:old.accountId},403);
 const invite=(await action(a,{action:'invite',accountId:owner.accountId})).data;
 assert.match(invite.code,/^[A-F0-9]{8}(-[A-F0-9]{8}){3}$/);
 const linked=await action(b,{action:'redeem',code:invite.code});
 assert.equal(linked.data.accountId,owner.accountId);assert.equal(linked.data.linkedDevice,true);
 const cookie=linked.headers.getSetCookie().find(s=>s.startsWith('kn_link_device='));
 assert.match(cookie,/HttpOnly/i);assert.match(cookie,/SameSite=Lax/i);assert.match(cookie,/path=\/canvas\//i);assert.notEqual(b.jar.get('kn_link_device'),oldCookie);
 await action(stranger,{action:'redeem',code:invite.code},400);
 assert.equal((await check(b.request('/api/notes-index'))).data.documents[0].id,note.id);
 await check(b.request('/api/documents/'+oldNote.id),403);
 // Old PC data still exists, and a browser using the old credential can open it.
 const previous=client();previous.jar.set('kn_link_device',oldCookie);
 assert.equal((await sess(previous)).accountId,old.accountId);
 await check(previous.request('/api/documents/'+oldNote.id));
 // New browser session with only the persistent link cookie still resolves to Android.
 b.jar.delete('uzero_canvas_session');const reloaded=await sess(b);
 assert.equal(reloaded.accountId,owner.accountId);
 const latest={...note.content,fixedNote:{html:'<p>PC edited</p>'}};
 await check(b.request('/api/documents/'+note.id,'PUT',{title:note.title,content:latest,revision:note.revision},reloaded.csrfToken,reloaded.accountId));
 assert.match((await check(a.request('/api/documents/'+note.id))).data.content.fixedNote.html,/PC edited/);
 // Two clients race for the same one-use code; only one wins.
 const race=(await action(a,{action:'invite',accountId:owner.accountId})).data.code;
 const racers=[client(),client()];const sessions=await Promise.all(racers.map(sess));
 const results=await Promise.all(racers.map((c,i)=>c.request('/api/device-links','POST',{action:'redeem',code:race},sessions[i].csrfToken)));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
 const devices=(await check(a.request('/api/device-links','GET',undefined,undefined,owner.accountId))).data.devices;
 assert.equal(devices.length,2);assert.ok(devices.every(d=>!('token_hash' in d)));
 await action(a,{action:'revoke',accountId:owner.accountId,id:linked.data.deviceId});
 assert.equal((await sess(b)).authenticated,false);
 await check(b.request('/api/notes-index'),401);
 await check(a.request('/api/documents/'+note.id));
 console.log('PASS: ordinary device pairing, existing owner retained, separate account preserved, persistent cookie, live shared save, one-use race, CSRF/account boundaries and revocation');
}finally{php.kill('SIGTERM');await new Promise(r=>php.exitCode!==null?r():php.once('exit',r));rmSync(scratch,{recursive:true,force:true});}
