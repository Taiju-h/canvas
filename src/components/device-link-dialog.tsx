import {useEffect,useRef,useState} from 'react';
import {Copy,Link2,X} from 'lucide-react';
import type {Session} from '@/lib/offline-session';
import {inviteLinkedDevice,listLinkedDevices,revokeLinkedDevice,type LinkedDevice} from '@/lib/device-links';
type Props={session:Session;progress?:string;onRecover:()=>Promise<void>;source:()=>Promise<Session>;switchAccount:(action:'redeem'|'createWorkspace',code?:string)=>Promise<void>;onClose:()=>void};
export default function DeviceLinkDialog({session,progress,onRecover,source,switchAccount,onClose}:Props){
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[code,setCode]=useState(''),[expires,setExpires]=useState(0),[entered,setEntered]=useState(''),[copied,setCopied]=useState(false);
  const [devices,setDevices]=useState<LinkedDevice[]|null>(null);
  const dialog=useRef<HTMLElement>(null),close=useRef<HTMLButtonElement>(null);
  useEffect(()=>{close.current?.focus();const handler=(event:KeyboardEvent)=>{
    if(event.key==='Escape'&&!busy){event.preventDefault();onClose();}
    if(event.key==='Tab'){
      const items=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')||[]),first=items[0],last=items.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    }
  };addEventListener('keydown',handler);return()=>removeEventListener('keydown',handler);},[busy]);
  useEffect(()=>{if(!code)return;const timer=setTimeout(()=>{setCode('');setCopied(false);},Math.max(0,expires-Date.now()));return()=>clearTimeout(timer);},[code,expires]);
  async function run(job:()=>Promise<void>){if(busy)return;setBusy(true);setError('');try{await job();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
  const newCode=()=>void run(async()=>{const connected=await source();const invite=await inviteLinkedDevice(connected);setCode(invite.code);setExpires(Date.now()+invite.expiresInMinutes*60000);setCopied(false);});
  return <div className="kn-devices-backdrop kn-link-backdrop"><section className="kn-devices kn-link-dialog" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="kn-link-title">
    <header><h2 id="kn-link-title"><Link2 size={22}/>端末連携</h2><button ref={close} onClick={onClose} disabled={busy} aria-label="端末連携を閉じる"><X size={20}/></button></header>
    <p>Android・PC・iPadで同じ保存先のメモを使います。連携は初回だけです。</p>
    <section className="kn-link-choice">
      <h3>この端末のメモを他の端末で開く</h3>
      {session.deviceOnly?<><p>現在は端末だけの保存先です。先にサーバーの保存先へ接続します。</p><button disabled={busy} className="kn-link-primary" onClick={()=>void run(()=>switchAccount('createWorkspace'))}>サーバー保存を開始</button></>:
      <><button disabled={busy} className="kn-link-primary" onClick={newCode}>連携コードを発行</button>
      <button disabled={busy} className="kn-link-secondary" onClick={()=>void run(onRecover)}>端末のメモをサーバーに保存・確認</button>
      {code&&<div className="kn-device-code"><label htmlFor="kn-link-issued">連携コード（15分・1回限り）</label><input id="kn-link-issued" readOnly value={code} onFocus={e=>e.currentTarget.select()}/>
        <button onClick={()=>void navigator.clipboard.writeText(code).then(()=>setCopied(true)).catch(()=>{dialog.current?.querySelector<HTMLInputElement>('#kn-link-issued')?.select();})}><Copy size={15}/>{copied?'コピー済み':'コピー'}</button>
        <p>別端末で「端末連携」を開き、下の入力欄に貼り付けます。コードは本人以外に渡さないでください。</p></div>}</>}
    </section>
    <form className="kn-link-choice" onSubmit={event=>{event.preventDefault();void run(()=>switchAccount('redeem',entered));}}>
      <h3>別の端末のメモを開く</h3>
      <label htmlFor="kn-link-enter">連携コード</label>
      <input id="kn-link-enter" value={entered} onChange={e=>setEntered(e.target.value)} placeholder="発行したコードを入力" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={48} required disabled={busy}/>
      <p className="visitor-note">接続先を切り替えます。この端末に保存済みのメモは残り、必要なら共通の保存先へコピーできます。</p>
      <button type="submit" className="kn-link-primary" disabled={busy||!/^[a-f0-9]{32}$/i.test(entered.replace(/[-\s]/g,''))}>この保存先に接続</button>
    </form>
    {!session.deviceOnly&&<><button disabled={busy} className="kn-link-secondary" onClick={()=>void run(async()=>setDevices(await listLinkedDevices(await source())))}>連携端末の確認・解除</button>
      {devices&&<ul className="kn-device-list">{devices.length===0&&<li>追加の連携端末はありません</li>}{devices.map(device=><li key={device.id}><div><strong>{device.name}</strong><small>{device.current?'この端末 · ':''}{device.revokedAt?'解除済み':device.expiresAt<=Date.now()?'期限切れ':'連携済み'}</small></div>
        {!device.current&&!device.revokedAt&&device.expiresAt>Date.now()&&<button disabled={busy} onClick={()=>{if(confirm('この端末のサーバーへの接続を解除しますか？保存済みのメモは削除しません。'))void run(async()=>{const connected=await source();await revokeLinkedDevice(connected,device.id);setDevices(await listLinkedDevices(connected));});}}>解除</button>}</li>)}</ul>}</>}
    {busy&&<p role="status">{progress||'接続を確認しています…'}</p>}
    {error&&<p role="alert" className="visitor-error">{error}</p>}
  </section></div>;
}
