import {useEffect,useRef,useState} from 'react';
import {Sparkles,X} from 'lucide-react';
import {api} from '@/lib/notes';
import type {useAutoTags} from '@/lib/use-auto-tags';

type KeyStatus={configured:boolean;personal?:boolean;server?:boolean};
export default function BotSettings({bot,onClose,onChanged}:{bot:ReturnType<typeof useAutoTags>;onClose:()=>void;onChanged:(configured:boolean)=>void}){
  const [status,setStatus]=useState<KeyStatus|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(false);
  const input=useRef<HTMLInputElement>(null),alive=useRef(true);
  const [hasInput,setHasInput]=useState(false);
  function notify(text:string,failed=false){if(alive.current){setMessage(text);setError(failed);}}
  async function load(){
    setBusy(true);notify('');
    try{
      const result=await (await api('/api/ai')).json() as KeyStatus;
      if(alive.current){setStatus(result);onChanged(!!result.configured);}
    }catch(e){notify(e instanceof Error?e.message:'接続できません',true);}
    finally{if(alive.current)setBusy(false);}
  }
  useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;};},[]);
  async function change(action:'save'|'delete'){
    const key=input.current?.value.trim()||'';
    if(action==='save'&&!key)return;
    if(action==='delete'&&!window.confirm('登録したAPIキーをKaeruNoteから削除しますか？BOTも停止します。'))return;
    setBusy(true);notify('');
    try{
      const result=await (await api('/api/ai/credentials',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='save'?{action,key}:{action})})).json() as KeyStatus;
      if(alive.current){
        setStatus(result);onChanged(!!result.configured);
        if(action==='delete')bot.enable(false);else bot.credentialsChanged();
        notify(action==='save'?'接続テストに成功し、APIキーを登録しました。':'APIキーを削除しました。');
      }
    }catch(e){notify(e instanceof Error?e.message:'設定を保存できません',true);}
    finally{
      if(input.current)input.current.value='';
      if(alive.current){setHasInput(false);setBusy(false);}
    }
  }
  return <div className="notes-modal kn-bot-modal"><section role="dialog" aria-modal="true" aria-labelledby="kn-bot-settings-title">
    <div className="notes-settings-title"><h2 id="kn-bot-settings-title"><Sparkles size={20}/> ChatGPT BOT</h2><button aria-label="BOT設定を閉じる" disabled={busy} onClick={onClose}><X size={20}/></button></div>
    <p>{status===null?'接続状態を確認':status.personal?'APIキー登録済み':status.configured?'サーバーのAPIキーを使用中':'APIキー未登録'}</p>
    <form autoComplete="off" onSubmit={e=>{e.preventDefault();void change('save');}}>
      <label>OpenAI APIキー<input ref={input} type="password" aria-label="OpenAI APIキー" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={status?.personal?'変更する場合のみ貼り付け':'sk-…'} maxLength={2051} disabled={busy} onChange={e=>setHasInput(!!e.target.value.trim())}/></label>
      <div className="notes-dialog-actions"><button type="submit" className="notes-primary" disabled={busy||!hasInput}>{busy?'処理中…':'接続テストして保存'}</button></div>
    </form>
    <p>キーはアカウントごとにサーバーで暗号化保存します。接続テストにはごく少量のAPI利用料がかかる場合があります。</p>
    {status?.personal&&<button disabled={busy} onClick={()=>void change('delete')}>登録したAPIキーを削除</button>}
    <hr/>
    <button disabled={busy||(!status?.configured&&!bot.enabled)} aria-pressed={bot.enabled} onClick={()=>bot.enable(!bot.enabled)}><Sparkles size={16}/>{bot.enabled?'自動タグを停止':'自動タグを有効にする'}</button>
    <p>入力が止まった間にBOTがタグを考えます。手動タグは上書きしません。</p>
    {message&&<p role={error?'alert':'status'}>{message}</p>}
    {status===null&&!busy&&<button onClick={()=>void load()}>接続状態を再確認</button>}
  </section></div>;
}
