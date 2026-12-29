import UpdateBadge from "@/components/web-update-badge";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import NotesWorkspace from "@/components/notes-workspace";
import type { SharedAccess } from "@/lib/use-notes";
import "./styles.css";
import "./visitor.css";
import {readSession,cacheSession,cachedSession,localSession,requiresPrivateGate,type Session} from "@/lib/offline-session";
import PrivateDeviceGate from '@/components/private-device-gate';
import {setLocalMode} from "@/lib/network";
import {ensureOfflineShell} from "@/lib/offline-shell";
import {prepareWebUpdate} from "@/lib/web-update";
import {whenIdle,isIdleFor} from "@/lib/idle-sync";

const API = "/canvas/api.php?path=";
if(location.pathname==='/canvas/native-shell.html'&&!(window as Window&{CanvasApp?:unknown}).CanvasApp){
  history.replaceState(null,'','/canvas/'+location.search+location.hash);
}
function stored(key: string) { try { return localStorage.getItem(key) || ""; } catch { return ""; } }
function store(key: string, value: string) { try { localStorage.setItem(key, value); } catch {} }
function VisitorGate({ session, onReady }: { session: Session; onReady: (next: Session) => void }) {
  const [nickname, setNickname] = useState(stored("canvasVisitorNickname"));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return <main className="visitor-gate" aria-labelledby="visitor-title">
    <section className="visitor-card">
      <div className="visitor-mark">C</div>
      <h1 id="visitor-title">KaeruNoteを使う方</h1>
      <p>会員登録は不要です。ニックネームを入力して開始してください。</p>
      <form onSubmit={async event => {
        event.preventDefault();
        const name = nickname.trim();
        if (!name || name.length > 40) { setError("ニックネームは1～40文字で入力してください"); return; }
        setBusy(true); setError("");
        try {
          const response = await fetch(API + encodeURIComponent("/api/visitor"), {
            method: "POST", credentials: "same-origin", cache: "no-store",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken || "" },
            body: JSON.stringify({ nickname: name, visitorToken: stored("canvasVisitorToken") }),
          });
          const result = await response.json().catch(() => ({})) as Session & { visitorToken?: string; error?: string };
          if (!response.ok) throw new Error(result.error || "利用者情報を保存できません");
          if (result.visitorToken) store("canvasVisitorToken", result.visitorToken);
          store("canvasVisitorNickname", name);
          window.CanvasCsrf = result.csrfToken || "";
          cacheSession(result);
          onReady(result);
        } catch (err) { setError(err instanceof Error ? err.message : "利用者情報を保存できません"); }
        finally { setBusy(false); }
      }}>
        <label htmlFor="visitor-nickname">ニックネーム</label>
        <input id="visitor-nickname" value={nickname} onChange={event => setNickname(event.target.value)} maxLength={40} autoFocus required />
        <p className="visitor-note">利用状況の確認のため、ニックネーム・IPアドレス・利用日時を記録します。</p>
        {error && <p className="visitor-error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "確認中…" : "KaeruNoteを開始"}</button>
      </form>
      <button type="button" className="kn-local-open" onClick={()=>onReady(localSession())}>{cachedSession()?.authenticated?"端末に保存したノートを開く":"この端末だけで使う"}</button>
    </section>
  </main>;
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
  const [denied,setDenied]=useState<Session|null>(null);const accepted=useRef<Session|null>(null),checking=useRef(false),generation=useRef(0),hadLocal=useRef(false);
  const accept=async(next:Session)=>{
    const turn=++generation.current;
    if(requiresPrivateGate(next)){
      // Hide immediately; retain the editor until its local save succeeds.
      // Registration/revocation never deletes IndexedDB or unsynced work.
      setDenied(next);setLocalMode(true);window.CanvasCsrf='';
      if(accepted.current?.authenticated){try{await prepareWebUpdate();}catch{return;}}
    }else if(accepted.current&&accepted.current.accountId!==next.accountId){await prepareWebUpdate();}
    if(turn!==generation.current)return;
    accepted.current=next;setLocalMode(!!next.localOnly||requiresPrivateGate(next));window.CanvasCsrf=next.csrfToken||'';setSession(next);setDenied(null);setFatal('');
  };
  const reconnect=async(automatic=false)=>{if(checking.current)return;checking.current=true;setConnecting(true);try{const next=await readSession(true);if(automatic&&accepted.current?.authenticated&&!next.authenticated&&!requiresPrivateGate(next))throw new Error('オンライン接続には利用者の確認が必要です');if(automatic&&accepted.current?.authenticated&&next.authenticated&&next.accountId!==accepted.current.accountId){cacheSession(accepted.current);throw new Error('利用者が異なるため自動接続を中止しました');}await accept(next);}catch(error){setFatal(error instanceof Error?error.message:'接続できません。端末内の編集は続けられます');}finally{checking.current=false;setConnecting(false);}};
  useEffect(()=>{
    const cached=cachedSession();
    if(!shared&&cached?.authenticated){void accept(localSession());return;}
    void readSession().then(accept).catch(error=>setFatal(error instanceof Error?error.message:'接続できません'));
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
      cacheSession(next);void accept(next);void reconnect();
    };
    const visible=()=>{if(document.visibilityState==='visible')recheck();};
    addEventListener('focus',recheck);addEventListener('online',recheck);addEventListener('kaerunote-device-denied',deviceDenied);document.addEventListener('visibilitychange',visible);
    const timer=setInterval(recheck,30000);
    return()=>{clearInterval(timer);removeEventListener('focus',recheck);removeEventListener('online',recheck);removeEventListener('kaerunote-device-denied',deviceDenied);document.removeEventListener('visibilitychange',visible);};
  },[session?.privateAccess,session?.deviceId]);
  const workspace=session?.authenticated?<NotesWorkspace key={session.accountId} accountId={session.accountId||''} privateSession={session.privateAccess?session:undefined} onPrivateRevoked={()=>void reconnect()}/>:null;
  const gate=denied||(session&&requiresPrivateGate(session)?session:null);
  if(!gate&&!session&&fatal)return <main className="visitor-gate"><section className="visitor-card"><h1>端末でノートを使えます</h1><p>サーバーに接続できません。保存済みのノートを開くか、この端末で新しく書き始められます。</p><p role="status">{fatal}</p><button onClick={()=>void accept(localSession())}>{cachedSession()?.authenticated?'端末に保存したノートを開く':'この端末だけで使う'}</button><button onClick={()=>void reconnect()} disabled={connecting}>接続を再確認</button></section></main>;
  if(!gate&&!session)return <main className="hybrid-loading"><div className="hybrid-spinner"/>起動しています…</main>;
  if(!gate&&shared&&!session?.privateAccess)return <NotesWorkspace key={'shared:'+shared.id} accountId={'shared:'+shared.id} sharedAccess={shared}/>;
  if(!gate&&!session?.authenticated)return <><VisitorGate session={session!} onReady={next=>void accept(next)}/><UpdateBadge floating/></>;
  return <>
    {gate&&<PrivateDeviceGate session={{...gate,error:fatal||gate.error}} onReady={next=>void accept(next)} onRetry={()=>void reconnect()} busy={connecting}/>}
    <div className="kn-authorized-shell" hidden={!!gate} inert={!!gate}>
      <div className="kn-local-shell">{session?.localOnly&&<div className="kn-local-status" role="status"><span>{session.deviceOnly?'この端末に保存しています':'端末のノートを編集中・接続後に同期'}{fatal?'：'+fatal:''}</span><button onClick={()=>void reconnect()} disabled={connecting}>{connecting?'接続確認中…':'オンライン接続'}</button></div>}{workspace}</div>
    </div>
    {gate&&<UpdateBadge floating/>}
  </>;
}
void ensureOfflineShell().catch(error=>console.warn('KaeruNote offline cache registration failed',error));
createRoot(document.getElementById("root")!).render(<App />);
