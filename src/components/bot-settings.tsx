import {useEffect,useRef,useState} from 'react';
import {Sparkles,X} from 'lucide-react';
import {loadBotCredentials,changeBotCredentials,type KeyStatus} from '@/lib/bot-credentials';
import type {useAutoTags} from '@/lib/use-auto-tags';

export default function BotSettings({accountId,bot,onClose,onChanged}:{accountId:string;bot:ReturnType<typeof useAutoTags>;onClose:()=>void;onChanged:(configured:boolean)=>void}){
  const [status,setStatus]=useState<KeyStatus|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(false);
  const [connection,setConnection]=useState<'unknown'|'connected'|'failed'>('unknown');
  const input=useRef<HTMLInputElement>(null),alive=useRef(true);
  const [hasInput,setHasInput]=useState(false);
  const processing=bot.bulkStatus==='preparing'||bot.bulkStatus==='running';
  const remaining=bot.bulk?.remaining.length||0;
  const done=(bot.bulk?.applied||0)+(bot.bulk?.skipped||0);
  function notify(text:string,failed=false){if(alive.current){setMessage(text);setError(failed);}}
  async function load(){
    setBusy(true);notify('');
    try{
      const result=await loadBotCredentials(accountId);
      if(alive.current){setStatus(result);onChanged(result.configured);}
    }catch(e){notify(e instanceof Error?e.message:'接続できません',true);}
    finally{if(alive.current)setBusy(false);}
  }
  useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;};},[accountId]);
  async function change(action:'save'|'delete'|'test'){
    const key=input.current?.value.trim()||'';
    if(action==='save'&&!key)return;
    if(action==='delete'&&!window.confirm('登録したAPIキーをKaeruNoteから削除しますか？BOTも停止します。'))return;
    setBusy(true);notify('');
    try{
      const result=await changeBotCredentials(accountId,action==='save'?{action,key}:{action});
      if(!alive.current)return;
      if('connected' in result){
        setConnection('connected');bot.credentialsChanged();notify('OpenAI APIに接続できました。');return;
      }
      setStatus(result);onChanged(result.configured);setConnection('unknown');
      if(input.current)input.current.value='';
      setHasInput(false);
      if(action==='delete')bot.enable(false);else bot.credentialsChanged();
      notify(action==='save'?'APIキーを保存しました。次に接続テストを実行できます。':'APIキーを削除しました。');
    }catch(e){
      if(action==='test'&&alive.current)setConnection('failed');
      const detail=e instanceof Error?e.message:'通信に失敗しました';
      notify((action==='test'?'接続テスト失敗（保存済みのキーはそのままです）：':action==='save'?'保存を確認できませんでした：':'削除を確認できませんでした：')+detail,true);
      // Preserve the masked value in memory on failure only; never persist or return it.
    }finally{if(alive.current)setBusy(false);}
  }
  return <div className="notes-modal kn-bot-modal"><section role="dialog" aria-modal="true" aria-labelledby="kn-bot-settings-title">
    <div className="notes-settings-title"><h2 id="kn-bot-settings-title"><Sparkles size={20}/> ChatGPT BOT</h2><button aria-label="BOT設定を閉じる" disabled={busy} onClick={onClose}><X size={20}/></button></div>
    <p role="status"><strong>{status===null?(busy?'登録状態を確認中…':'登録状態を確認できません'):status.personal?'APIキー登録済み':status.configured?'サーバーのAPIキーを使用中':'APIキー未登録'}</strong></p>
    {status?.personal&&<p>保存したキーは安全のため表示しません。再入力は不要です。</p>}
    {message&&<p className={error?'kn-home-error':'kn-bot-status'} role={error?'alert':'status'}>{message}</p>}
    <div className="kn-bulk-tags">
      <h3>既存メモのタグを付け直す</h3>
      <p>手動タグは残し、AIタグを再生成します。従来のタグがないメモも対象です。</p>
      {bot.bulkStatus==='preparing'&&<p role="status">全メモの一覧を取得中…</p>}
      {bot.bulk&&<div role="status" className="kn-bulk-progress"><progress aria-label="一括タグ付けの進捗" max={Math.max(1,done+remaining)} value={done}/><strong>{done}/{done+remaining}件</strong><p>端末保存 {bot.bulk.applied}件・対象外または変更中 {bot.bulk.skipped}件・残り {remaining}件</p></div>}
      {bot.bulkStatus==='complete'&&<p>処理完了。端末保存したタグは通常の同期でサーバーにも反映されます。</p>}
      {bot.bulkMessage&&<p role="status">{bot.bulkMessage}</p>}
      <div className="notes-dialog-actions">
        {processing?<button onClick={()=>bot.pauseBulk()}>一時停止</button>:remaining>0?<><button className="notes-primary" disabled={busy||bot.bulkWorking||!status?.configured} onClick={bot.resumeBulk}>残りを再開</button><button disabled={bot.bulkWorking} onClick={bot.discardBulk}>残りを終了</button></>:<button className="notes-primary" disabled={busy||bot.bulkWorking||!status?.configured} onClick={()=>void bot.startBulk()}>全メモをAIで再タグ付け</button>}
      </div>
      <p>API利用料がかかる場合があります。アプリを開いている間に順次処理します。</p>
    </div>
    <form autoComplete="off" onSubmit={e=>{e.preventDefault();void change('save');}}>
      <label>OpenAI APIキー<input ref={input} type="password" aria-label="OpenAI APIキー" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={status?.personal?'変更する場合のみ貼り付け':'sk-…'} maxLength={2051} disabled={busy||processing} onChange={e=>setHasInput(!!e.target.value.trim())}/></label>
      <div className="notes-dialog-actions"><button type="submit" className="notes-primary" disabled={busy||processing||!hasInput}>{busy?'処理中…':'APIキーを保存'}</button></div>
    </form>
    <p>キーはサーバーで暗号化保存します。</p>
    {status?.configured&&<><button disabled={busy||processing} onClick={()=>void change('test')}>接続テスト</button><p>OpenAI接続：{connection==='connected'?'成功':connection==='failed'?'失敗':'未確認'}。接続テストでは日本語の送信形式とAI応答を確認します。少量のAPI利用料がかかる場合があります。</p></>}
    {status?.personal&&<button disabled={busy||processing} onClick={()=>void change('delete')}>登録したAPIキーを削除</button>}
    {status===null&&!busy&&<button onClick={()=>void load()}>登録状態を再確認</button>}
    <hr/>
    <button disabled={busy||processing||(!status?.configured&&!bot.enabled)} aria-pressed={bot.enabled} onClick={()=>bot.enable(!bot.enabled)}><Sparkles size={16}/>{bot.enabled?'自動タグを停止':'自動タグを有効にする'}</button>
    <p>入力が止まった間にBOTがタグを考えます。手動タグは上書きしません。</p>
  </section></div>;
}
