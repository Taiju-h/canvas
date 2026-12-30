import UpdateBadge from "@/components/web-update-badge";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import NotesWorkspace from "@/components/notes-workspace";
import type { SharedAccess } from "@/lib/use-notes";
import "./styles.css";
import "./visitor.css";
import {readSession,cacheSession,cachedSession,localSession,deviceOnlySession,repairLegacySetupGate,requiresPrivateGate,type Session} from "@/lib/offline-session";
import PrivateDeviceGate from '@/components/private-device-gate';
import DeviceLinkDialog from '@/components/device-link-dialog';
import {activateLinkedDevice,freshLinkSession} from '@/lib/device-links';
import {listLocalDocs} from '@/lib/local-docs';
import {setLocalMode,fetchWithTimeout} from "@/lib/network";
import {ensureOfflineShell} from "@/lib/offline-shell";
import {prepareWebUpdate} from "@/lib/web-update";
import {whenIdle,isIdleFor} from "@/lib/idle-sync";

if(location.pathname==='/canvas/native-shell.html'&&!(window as Window&{CanvasApp?:unknown}).CanvasApp){
  history.replaceState(null,'','/canvas/'+location.search+location.hash);
}
function sharedLink():SharedAccess|undefined{
  const token=new URLSearchParams(location.hash.replace(/^#/, '')).get('share')||'';
  const id=new URLSearchParams(location.search).get('d')||'';
  if(/^[a-f0-9]{32}$/i.test(id)&&/^[a-f0-9]{64}$/i.test(token))return{id:id.toLowerCase(),token:token.toLowerCase()};
  return undefined;
}
function App() {
  const shared=sharedLink();
  const [session,setSession]=useState<Session|null>(null),[fatal,setFatal]=useState(''),[connecting,setConnecting]=useState(false);
  const [denied,setDenied]=useState<Session|null>(null),[linkOpen,setLinkOpen]=useState(false),[linkProgress,setLinkProgress]=useState(''),[recoverAccount,setRecoverAccount]=useState('');const accepted=useRef<Session|null>(null),checking=useRef(false),switching=useRef(false),generation=useRef(0),hadLocal=useRef(false);
  const accept=async(next:Session,showRegistration=false,alreadyPrepared=false)=>{
    const turn=++generation.current;
    if(requiresPrivateGate(next)){
      // Private authentication controls synchronization, not the ability to
      // write new local notes. Never unlock a revoked owner's cached documents.
      const previous=accepted.current;
      setLocalMode(true);window.CanvasCsrf='';
      if(showRegistration||shared||previous?.privateAccess)setDenied(next);
      if(previous?.authenticated&&!previous.deviceOnly){try{await prepareWebUpdate();}catch{setDenied(next);return;}}
      if(turn!==generation.current)return;
      if(shared){accepted.current=next;setSession(next);setDenied(next);return;}
      const local=deviceOnlySession();
      accepted.current=local;setSession(local);
      setDenied(showRegistration||previous?.privateAccess?next:null);setFatal('');
      return;
    }else if(accepted.current&&accepted.current.accountId!==next.accountId&&!alreadyPrepared){await prepareWebUpdate();}
    if(turn!==generation.current)return;
    accepted.current=next;setLocalMode(!!next.localOnly);window.CanvasCsrf=next.localOnly?'':next.csrfToken||'';setSession(next);setDenied(null);setFatal('');
  };
  // Restore a previously registered visitor using its existing token, never
  // create a replacement server account when a saved token has expired.
  async function resolveRemote(force=false):Promise<Session>{
    const wasLinked=accepted.current?.linkedDevice||cachedSession()?.linkedDevice;
    const next=await readSession(force);
    if(next.authenticated||requiresPrivateGate(next)||shared||wasLinked)return next;
    const token=localStorage.getItem('canvasVisitorToken')||'';
    if(!/^[a-f0-9]{64}$/i.test(token))return next;
    const response=await fetchWithTimeout('/canvas/api.php?path=%2Fapi%2Fvisitor',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-CSRF-Token':next.csrfToken||''},body:JSON.stringify({visitorToken:token,restoreOnly:true})},4000);
    const restored=await response.json() as Session;
    if(!response.ok||!restored.authenticated||!restored.accountId)throw new Error('以前の利用者への接続を確認できません。端末のメモは保持します');
    if(accepted.current?.authenticated&&!accepted.current.deviceOnly&&accepted.current.accountId!==restored.accountId)throw new Error('利用者が異なるため接続を中止しました');
    cacheSession(restored);return restored;
  }
  const reconnect=async(automatic=false)=>{if(checking.current||switching.current)return;checking.current=true;setConnecting(true);try{
    const next=await resolveRemote(true);
    if(!next.authenticated&&!requiresPrivateGate(next)&&!shared)throw new Error('オンライン接続を確認できません。端末内の編集は続けられます');
    if(automatic&&accepted.current?.authenticated&&next.authenticated&&next.accountId!==accepted.current.accountId){
      cacheSession(accepted.current);throw new Error('利用者が異なるため接続を中止しました。端末のメモは保持します');
    }
    await accept(next,!automatic);
  }catch(error){
    // Expired/revoked connection: keep the accepted notebook as a local
    // workspace. Never silently open another browser account on reconnect.
    const previous=accepted.current;
    if(previous?.authenticated&&!previous.privateAccess){const local={...previous,localOnly:true};cacheSession(local);accepted.current=local;setLocalMode(true);window.CanvasCsrf='';setSession(local);}
    setFatal(error instanceof Error?error.message:'接続できません。端末内の編集は続けられます');
  }finally{checking.current=false;setConnecting(false);}};
  // Only an explicit device-link action can switch to a different account.
  // Preserve the previous account's IndexedDB originals before changing cookies.
  async function linkSource():Promise<Session>{
    if(checking.current||switching.current)throw new Error('接続を確認中です。もう一度お試しください');
    const previous=accepted.current;checking.current=true;
    try{
      const next=await resolveRemote(true);
      if(!previous||previous.deviceOnly||!next.authenticated||next.accountId!==previous.accountId||next.privateAccess||next.localOnly){
        if(previous)cacheSession(previous);
        throw new Error('この端末の保存先に接続できません。先にオンライン接続を確認してください');
      }
      await accept(next);return next;
    }finally{checking.current=false;}
  }
  async function linkSwitch(action:'redeem'|'createWorkspace',code?:string){
    if(checking.current||switching.current)throw new Error('接続を確認中です。もう一度お試しください');
    const previous=accepted.current;
    if(!previous)throw new Error('現在の保存先を確認できません');
    if(action==='createWorkspace'&&!previous.deviceOnly)throw new Error('すでにサーバーの保存先があります');
    switching.current=true;
    try{
      await prepareWebUpdate();
      if(action==='redeem'&&!previous.deviceOnly){
        // Keep the former account's entire notebook, not just the documents
        // that happened to be open, before consuming the one-use invitation.
        let prior:Session|undefined;
        try{prior=await resolveRemote(true);}catch{}
        if(prior?.authenticated&&prior.accountId===previous.accountId&&!prior.localOnly&&!prior.privateAccess){
          await accept(prior,false,true);
          setLinkProgress('旧保存先の原本を端末に保存しています…');
          const waits:Promise<unknown>[]=[];
          window.dispatchEvent(new CustomEvent('kaerunote-before-device-link',{detail:{
            waitUntil:(job:Promise<unknown>)=>waits.push(job),
            progress:(value:{done:number;total:number})=>setLinkProgress('旧保存先を保存中 '+value.done+' / '+value.total+'件')
          }}));
          if(!waits.length)throw new Error('旧保存先の確認を開始できませんでした。もう一度お試しください');
          await Promise.all(waits);
        }else{
          cacheSession(previous);
          if(!confirm('旧保存先に接続できません。現在この端末に保存済みのメモだけを保持して、連携を続けますか？'))return;
        }
      }
      const originals=await listLocalDocs();
      setLocalMode(true); // Pause old-account sends while the login cookie changes.
      let next:Session;
      if(action==='createWorkspace'){
        const existing=await resolveRemote(true);
        if(existing.privateAccess)throw new Error('個人専用サーバーではオンライン接続から登録してください');
        next=existing.authenticated&&!existing.deviceOnly?existing:await activateLinkedDevice(await freshLinkSession(),'createWorkspace');
      }else next=await activateLinkedDevice(await freshLinkSession(),'redeem',code);
      if(!next.authenticated||!next.accountId||next.localOnly)throw new Error('サーバーの保存先に接続できません');
      if(previous.accountId!==next.accountId){
        const url=new URL(location.href);url.searchParams.delete('d');url.searchParams.delete('view');url.hash='';history.replaceState(null,'',url);
        // Recovery is an explicit preview/confirmation, never an automatic upload
        // of an unrelated account. All old originals remain stored on the device.
        if(originals.some(n=>n.owner&&!n.shareToken&&n.accountId!==next.accountId))setRecoverAccount(next.accountId);
        else setRecoverAccount('');
      }
      cacheSession(next);await accept(next,false,true);setLinkOpen(false);
    }catch(error){
      cacheSession(previous);setLocalMode(!!previous.localOnly);throw error;
    }finally{switching.current=false;setLinkProgress('');}
  }
  useEffect(()=>{
    repairLegacySetupGate();const cached=cachedSession();
    if(!shared&&(cached?.authenticated||cached?.privateAccess)){void accept(localSession());return;}
    if(!shared&&!navigator.onLine){void accept(localSession());return;}
    void resolveRemote().then(next=>accept(!shared&&!next.authenticated&&!requiresPrivateGate(next)?localSession():next)).catch(error=>{
      if(shared){setFatal(error instanceof Error?error.message:'接続できません');return;}
      void accept(localSession());
    });
  },[]);
  useEffect(()=>{
    if(!session?.localOnly||session.deviceOnly||!navigator.onLine)return;
    const cancel=whenIdle(()=>void reconnect(true));const retry=setInterval(()=>{if(navigator.onLine&&isIdleFor())void reconnect(true);},60000);return()=>{cancel();clearInterval(retry);};
  },[session?.localOnly,session?.accountId,session?.deviceOnly]);
  useEffect(()=>{
    if(session?.authenticated&&session.localOnly)hadLocal.current=true;
    else if(session?.authenticated&&hadLocal.current){hadLocal.current=false;window.dispatchEvent(new Event('kaerunote-session-online'));}
  },[session?.authenticated,session?.localOnly,session?.accountId]);
  useEffect(()=>{const requested=()=>void reconnect();addEventListener('kaerunote-reconnect-request',requested);return()=>removeEventListener('kaerunote-reconnect-request',requested);},[]);
  useEffect(()=>{const online=()=>{if(session?.localOnly&&!session.deviceOnly)void reconnect(true);};addEventListener('online',online);return()=>removeEventListener('online',online);},[session,connecting]);
  useEffect(()=>{
    if(!session?.privateAccess)return;
    const recheck=()=>{if(navigator.onLine)void reconnect(true);};
    const deviceDenied=()=>{
      const next:Session={authenticated:false,privateAccess:true,deviceAuthorized:false};
      cacheSession(next);void accept(next);
    };
    const visible=()=>{if(document.visibilityState==='visible')recheck();};
    addEventListener('focus',recheck);addEventListener('online',recheck);addEventListener('kaerunote-device-denied',deviceDenied);document.addEventListener('visibilitychange',visible);
    const timer=setInterval(recheck,30000);
    return()=>{clearInterval(timer);removeEventListener('focus',recheck);removeEventListener('online',recheck);removeEventListener('kaerunote-device-denied',deviceDenied);document.removeEventListener('visibilitychange',visible);};
  },[session?.privateAccess,session?.deviceId]);
  const workspace=session?.authenticated?<NotesWorkspace key={session.accountId} accountId={session.accountId||''} privateSession={session.privateAccess?session:undefined} onPrivateRevoked={()=>void reconnect()} onDeviceLink={session.privateAccess?undefined:()=>setLinkOpen(true)} initialRecoveryOpen={recoverAccount===session.accountId}/>:null;
  const gate=denied||(session&&requiresPrivateGate(session)?session:null);
  if(!gate&&!session&&fatal)return <main className="visitor-gate"><section className="visitor-card"><h1>端末でノートを使えます</h1><p>サーバーに接続できません。保存済みのノートを開くか、この端末で新しく書き始められます。</p><p role="status">{fatal}</p><button onClick={()=>void reconnect()} disabled={connecting}>接続を再確認</button></section></main>;
  if(!gate&&!session)return <main className="hybrid-loading"><div className="hybrid-spinner"/>起動しています…</main>;
  if(!gate&&shared&&!session?.privateAccess)return <NotesWorkspace key={'shared:'+shared.id} accountId={'shared:'+shared.id} sharedAccess={shared}/>;
  if(!gate&&!session?.authenticated)return <main className="hybrid-loading">接続を確認しています…</main>;
  return <>
    {gate&&<PrivateDeviceGate session={{...gate,error:fatal||gate.error}} onReady={next=>void accept(next)} onRetry={()=>void reconnect()} onLocal={shared||!session?.deviceOnly?undefined:()=>{setDenied(null);setFatal('');}} busy={connecting}/>}
    <div className="kn-authorized-shell" hidden={!!gate} inert={!!gate}>
      <div className="kn-local-shell">{session?.localOnly&&<div className="kn-local-status" role="status"><span>{session.deviceOnly?'この端末に保存しています':'端末のノートを編集中・接続後に同期'}{fatal?'：'+fatal:''}</span><button onClick={()=>void reconnect()} disabled={connecting}>{connecting?'接続確認中…':'オンライン接続'}</button>{!session.privateAccess&&<button onClick={()=>setLinkOpen(true)}>端末連携</button>}</div>}{workspace}</div>
    </div>
    {!gate&&!shared&&session&&linkOpen&&<DeviceLinkDialog session={session} progress={linkProgress} onRecover={async()=>{await linkSource();setLinkOpen(false);window.dispatchEvent(new Event('kaerunote-open-device-recovery'));}} source={linkSource} switchAccount={linkSwitch} onClose={()=>setLinkOpen(false)}/>}
    {gate&&<UpdateBadge floating/>}
  </>;
}
void ensureOfflineShell().catch(error=>console.warn('KaeruNote offline cache registration failed',error));
createRoot(document.getElementById("root")!).render(<App />);
