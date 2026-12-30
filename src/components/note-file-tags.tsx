import {useState} from 'react';
import {Folder,Tag,Sparkles,X} from 'lucide-react';
import type {NoteIndex,NoteMeta} from '@/lib/notes';
import {allNoteTags,fileColor,groupColor,tagKey,fileTagTabs,parseManualTags,type FileTagEdit} from '@/lib/auto-tags';

export function TagTabs({rows,value,onChange}:{rows:NoteIndex[];value:string;onChange:(key:string)=>void}){
  const tabs=fileTagTabs(rows),selected=tagKey(value);
  return <div className="kn-file-tag-tabs" role="group" aria-label="タグで絞り込み">
    <button aria-pressed={!selected} onClick={()=>onChange('')}>すべて</button>
    {tabs.map(t=>{const c=fileColor(t.key);return <button key={t.key} aria-pressed={selected===t.key} style={{background:c.background,color:c.foreground,borderColor:selected===t.key?c.foreground:'transparent'}} onClick={()=>onChange(t.label)} title={'#'+t.label+' '+t.count+'件'}>#{t.label}<small>{t.count}</small></button>;})}
    {!!selected&&!tabs.some(t=>t.key===selected)&&<button aria-pressed onClick={()=>onChange('')}>#{value} ×</button>}
  </div>;
}
export function FileGroup({category}:{category:string}){
  const c=groupColor(category);
  return <span className="kn-file-group" title={category||'未分類'} style={{background:c.background,color:c.foreground}}><Folder size={11}/><span>{category||'未分類'}</span></span>;
}
export function FileTagChips({meta}:{meta?:NoteMeta}){
  const tags=allNoteTags(meta);
  const distinct=[...new Map(tags.map(tag=>[tagKey(tag),tag])).values()];
  return <span className="kn-file-chips">{distinct.slice(0,3).map(tag=>{const c=fileColor(tag);return <span key={tag} title={'#'+tag} style={{background:c.background,color:c.foreground}}>#{tag}</span>;})}{distinct.length>3&&<span title={distinct.slice(3).join('、')}>+{distinct.length-3}</span>}</span>;
}
export function EditFileTags({row,onClose,onSave}:{row:NoteIndex;onClose:()=>void;onSave:(edit:FileTagEdit)=>Promise<void>}){
  const [original]=useState(()=>[...(row.note?.tags||[])]);
  const [text,setText]=useState(()=>original.join('、'));
  const [automatic]=useState(()=>allNoteTags(row.note).filter(t=>!original.some(m=>tagKey(m)===tagKey(t))));
  const [removed,setRemoved]=useState<string[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function save(){setError('');setBusy(true);try{await onSave({original,manual:parseManualTags(text),removedAI:removed});onClose();}catch(err){setError(err instanceof Error?err.message:String(err));}finally{setBusy(false);}}
  return <div className="notes-modal kn-tag-edit-modal" role="dialog" aria-modal="true" aria-label="タグを編集" onKeyDown={e=>{if(e.key==='Escape'&&!busy){e.stopPropagation();onClose();}}}>
    <section><div className="notes-settings-title"><h2><Tag size={18}/> タグを編集</h2><button disabled={busy} aria-label="タグ編集を閉じる" onClick={onClose}><X size={20}/></button></div>
    <strong className="kn-tag-edit-title">{row.title||'新しいメモ'}</strong><FileGroup category={row.note?.category||''}/>
    <form onSubmit={e=>{e.preventDefault();void save();}}>
      <label>手動タグ<textarea autoFocus aria-label="手動タグ" value={text} onChange={e=>setText(e.target.value)} placeholder="例：仕事、アイデア、確認待ち" rows={4} disabled={busy}/></label>
      <small>カンマ・読点・改行で区切ります。</small>
      {!!automatic.length&&<><h3><Sparkles size={15}/> BOTのタグ</h3><div className="kn-tag-edit-ai">{automatic.map(tag=>{const off=removed.includes(tag),c=fileColor(tag);return <button key={tag} type="button" disabled={busy} aria-pressed={off} title={off?'削除を取り消す':'今後もこのタグを除外'} onClick={()=>setRemoved(old=>off?old.filter(t=>t!==tag):[...old,tag])} style={{background:c.background,color:c.foreground,textDecoration:off?'line-through':'none',opacity:off?0.6:1}}>#{tag} <X size={13}/></button>;})}</div><small>不要なBOTタグをタップすると除外できます。</small></>}
      {error&&<p role="alert">{error}</p>}
      <div className="kn-tag-edit-actions"><button type="button" onClick={onClose} disabled={busy}>キャンセル</button><button type="submit" className="notes-primary" disabled={busy}>{busy?'保存中…':'保存'}</button></div>
    </form></section>
  </div>;
}
