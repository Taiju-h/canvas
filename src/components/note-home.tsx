import {Bell, Folder, Pin, Plus, Search, Settings2, Sparkles, Tag, X} from 'lucide-react';
import {useEffect,useState} from 'react';
import type {NoteIndex} from '@/lib/notes';
import {matchesSearch,searchExcerpt} from '@/lib/note-organization';
import {homeSections, reminderTime} from '@/lib/note-home';
import {allNoteTags,groupColor} from '@/lib/auto-tags';
import {matchesFileBrowse,type FileBrowseState} from '@/lib/file-browser';
import FileBrowserTabs from './file-browser-tabs';
import {FileGroup,FileTagChips} from './note-file-tags';
import type {useAutoTags} from '@/lib/use-auto-tags';
import '../note-home.css';

export default function NoteHome({open,onDismiss,rows,ready,busy,error,onOpen,onCreate,onFolders,onSettings,onBotSettings,onBotSearch,onPin,onEditTags,onDismissError,bot,browse,onBrowse,paths,accountId,includeChildren}:{open:boolean;onDismiss:()=>void;rows:NoteIndex[];ready:boolean;busy:boolean;error:string;onOpen:(id:string)=>void;onCreate:()=>void;onFolders:()=>void;onSettings:()=>void;onBotSettings:()=>void;onBotSearch:()=>void;onPin:(id:string)=>void;onEditTags:(row:NoteIndex)=>void;onDismissError:()=>void;bot:ReturnType<typeof useAutoTags>;browse:FileBrowseState;onBrowse:(value:FileBrowseState)=>void;paths:string[];accountId:string;includeChildren:boolean}){
  const [query,setQuery]=useState('');
  const [remindersOnly,setRemindersOnly]=useState(false);
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{if(open){setQuery('');setRemindersOnly(false);setNow(Date.now());}},[open]);
  useEffect(()=>{const tick=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(tick);},[]);
  const matches=rows.filter(row=>(remindersOnly||matchesFileBrowse(row,browse,includeChildren))&&matchesSearch([row.title,row.searchText||row.excerpt||'',row.note?.category||'',...allNoteTags(row.note)].join(' '),query));
  const {pinned,recent,reminders,all}=homeSections(matches);
  const overdue=rows.some(row=>(reminderTime(row)??Infinity)<=now);
  const renderRow=(row:NoteIndex)=>{
    const due=reminderTime(row);
    return <article className="kn-home-row kn-file-card" key={row.id} style={{borderTopColor:groupColor(row.note?.category||'').accent}}>
      <button className="kn-home-open" disabled={busy} onClick={()=>onOpen(row.id)}>
        <strong>{row.title||'新しいメモ'}</strong>
        <p>{(query.trim()?searchExcerpt(row.searchText||row.excerpt||'',query):row.excerpt||row.searchText||'').trim()||'テキストのないメモ'}</p>
        <FileGroup category={row.note?.category||''}/>
        <FileTagChips meta={row.note}/>
        <small><time>{new Date(row.updated_at).toLocaleDateString('ja-JP',{month:'short',day:'numeric'})}</time>{due!==null&&<span className={due<=now?'kn-reminder-overdue':''}><Bell size={12}/>{new Date(due).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>}</small>
      </button>
      <div className="kn-file-card-actions"><button className="kn-file-tag-edit" title="タグを編集" aria-label={row.title+'のタグを編集'} disabled={busy} onClick={()=>onEditTags(row)}><Tag size={15}/>タグ</button><button className={'kn-home-pin '+(row.note?.pinned?'is-pinned':'')} aria-label={row.note?.pinned?'ピン留めを解除':'ピン留め'} title={row.note?.pinned?'ピン留めを解除':'ピン留め'} disabled={busy} onClick={()=>onPin(row.id)}><Pin size={16}/></button></div>
    </article>;
  };
  return <section className={'kn-home kn-startup-picker'+(open?' is-open':'')} aria-label="メモのホーム" aria-hidden={!open} inert={!open}>
    <div className="kn-startup-create"><button className="kn-home-fab" aria-label="新しいメモ" title="新しいメモ" disabled={busy} onClick={onCreate}><Plus size={28}/><strong>新規作成</strong></button></div>
    <div className="kn-startup-history">
    <header className="kn-home-header"><h1>履歴</h1><div>
      <button className="kn-bot-button" title="ChatGPT BOT設定" aria-label="ChatGPT BOT" aria-pressed={bot.enabled} onClick={onBotSettings}><Sparkles size={19}/><span>BOT</span>{(bot.status==='thinking'||bot.bulkStatus==='running')&&<i className="kn-bot-thinking"/>}</button>
      <button title="リマインダー" aria-label="リマインダー" aria-pressed={remindersOnly} onClick={()=>setRemindersOnly(v=>!v)}><Bell size={22}/>{overdue&&<i className="kn-home-dot"/>}</button>
      <button title="一覧を開く" aria-label="一覧を開く" onClick={onFolders}><Folder size={22}/></button>
      <button title="設定" aria-label="設定" onClick={onSettings}><Settings2 size={19}/></button><button title="閉じる" aria-label="履歴を閉じる" onClick={onDismiss}><X size={19}/></button>
    </div></header>
    <FileBrowserTabs state={browse} onChange={value=>{setRemindersOnly(false);onBrowse(value);}} paths={paths} rows={rows} scope={accountId+':home'} includeChildren={includeChildren} disabled={busy}/>
    <div className="kn-home-scroll"><div className="kn-home-inner">
      <div className="kn-home-query-row"><label className="kn-home-search"><Search size={20}/><input type="search" aria-label="全メモを検索" placeholder="メモを検索" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button aria-label="検索を消す" onClick={()=>setQuery('')}><X size={18}/></button>}</label><button className="kn-home-bot-search" onClick={onBotSearch}><Sparkles size={17}/> BOTに聞く</button></div>
      {(bot.bulkStatus==='running'||bot.bulkStatus==='preparing'||bot.bulkStatus==='paused')&&<button className="kn-bot-status kn-bulk-home-status" onClick={onBotSettings}><Sparkles size={14}/>{bot.bulkStatus==='preparing'?'メモ一覧を取得中':('一括タグ付け '+(bot.bulk?.applied||0)+'件完了・残り '+(bot.bulk?.remaining.length||0)+'件'+(bot.bulkStatus==='paused'?'（停止中）':''))}</button>}
      {bot.bulkStatus!=='running'&&bot.bulkStatus!=='preparing'&&bot.enabled&&bot.status!=='idle'&&<div className="kn-bot-status" role="status"><Sparkles size={14}/>{bot.status==='thinking'?'BOTがメモのタグを考えています':bot.status==='offline'?'オフライン・タグ付けは接続後':bot.status==='error'?'BOT：'+bot.message:'タグ付け待ち '+bot.count+'件'}</div>}
      {error&&<div className="kn-home-error" role="alert">{error}<button onClick={onDismissError} aria-label="通知を閉じる"><X size={16}/></button></div>}
      {!ready&&!rows.length?<p role="status">端末のメモを読み込み中…</p>:remindersOnly?<section><h2>リマインダー</h2>{reminders.length?<div className="kn-file-grid">{reminders.map(renderRow)}</div>:<p>設定されたリマインダーはありません。</p>}</section>:(query.trim()||browse.mode!=='all')?<section><h2>{query.trim()?'検索結果':'絞り込み結果'} ({all.length})</h2>{all.length?<div className="kn-file-grid">{all.map(renderRow)}</div>:<p>該当するメモはありません。</p>}</section>:<>
        {!!pinned.length&&<section><h2><Pin size={15}/>ピン留め</h2><div className="kn-file-grid">{pinned.map(renderRow)}</div></section>}
        <section><h2>最近のメモ</h2>{recent.length?<div className="kn-file-grid">{recent.map(renderRow)}</div>:<p>新規作成からメモを書き始められます。</p>}{all.length>pinned.length+recent.length&&<button className="kn-home-older" onClick={onFolders}>すべてのメモを表示</button>}</section>
      </>}
    </div></div>
    </div>
  </section>;
}
