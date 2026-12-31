import {useEffect,useRef,useState} from 'react';
import {api,plainText} from './notes';
import {allNoteTags,buildTagSource,enqueueTag,normalizeTags,botJSON,createBulkTagJob,advanceBulkTagJob,restoreBulkTagJob,type BulkTagJob,type TagQueueEntry} from './auto-tags';
import {isIdleFor} from './idle-sync';
import {networkAvailable} from './network';
import type {useNotes} from './use-notes';
import {loadOfflineWorkspace} from './offline-workspace';
import {noteSyncPaused} from './note-sync-pause';

export type BotStatus='off'|'idle'|'queued'|'thinking'|'offline'|'error';
const cacheKey=(accountId:string)=>'kn-auto-tag-queue:'+accountId;
const enabledKey=(accountId:string)=>'kn-auto-tag-enabled:'+accountId;
function readQueue(accountId:string):TagQueueEntry[]{
  try{const raw=JSON.parse(localStorage.getItem(cacheKey(accountId))||'[]');return Array.isArray(raw)?raw.filter(q=>q&&typeof q.id==='string'&&typeof q.basis==='string'):[];}catch{return[];}
}
const bulkKey=(accountId:string)=>'kn-bulk-tag-job:'+accountId;
function readBulk(accountId:string){
  try{return restoreBulkTagJob(JSON.parse(localStorage.getItem(bulkKey(accountId))||'null'));}catch{return null;}
}
type BulkTagStatus='idle'|'preparing'|'running'|'paused'|'complete';
function readEnabled(accountId:string){try{return localStorage.getItem(enabledKey(accountId))==='on';}catch{return false;}}
/** User opt-in is account-scoped and device-local. Queue stores IDs/change detectors, not memo text. */
export function useAutoTags(accountId:string,store:ReturnType<typeof useNotes>,allowed:boolean){
  const [enabled,setEnabledState]=useState(()=>allowed&&readEnabled(accountId));
  const [status,setStatus]=useState<BotStatus>(()=>enabled?(readQueue(accountId).length?'queued':'idle'):'off');
  const [count,setCount]=useState(()=>readQueue(accountId).length);
  const [message,setMessage]=useState('');
  const [bulk,setBulk]=useState(()=>readBulk(accountId));
  const [bulkStatus,setBulkStatus]=useState<BulkTagStatus>(()=>bulk?(bulk.remaining.length?'paused':'complete'):'idle');
  const [bulkMessage,setBulkMessage]=useState('');
  const [bulkWorking,setBulkWorking]=useState(false);
  const bulkJob=useRef(bulk),bulkActive=useRef(false),bulkRequest=useRef<AbortController|null>(null);
  const queue=useRef(readQueue(accountId)),latest=useRef(store);latest.current=store;
  const active=useRef(enabled&&allowed);active.current=enabled&&allowed;
  const live=useRef(true),running=useRef(false),controller=useRef<AbortController|null>(null),retryAt=useRef(0),lastRequest=useRef(0);
  const previous=useRef<{id:string;basis:string}|null>(null);
  function updateBulk(next:BulkTagJob|null){
    // Persist completed IDs before moving on. A failed checkpoint pauses the job.
    bulkJob.current=next;if(live.current)setBulk(next);
    if(next)localStorage.setItem(bulkKey(accountId),JSON.stringify(next));else localStorage.removeItem(bulkKey(accountId));
  }
  function pauseBulk(reason='一時停止しました。残りから再開できます。'){
    bulkActive.current=false;bulkRequest.current?.abort();
    if(live.current){setBulkStatus(bulkJob.current?.remaining.length?'paused':bulkJob.current?'complete':'idle');setBulkMessage(reason);}
  }
  function resumeBulk(){
    if(!allowed||bulkActive.current||bulkRequest.current||!bulkJob.current?.remaining.length)return;
    if(!networkAvailable()){setBulkMessage('オンラインに接続してから再開してください。');return;}
    controller.current?.abort();if(active.current)setStatus(queue.current.length?'queued':'idle');bulkActive.current=true;setBulkStatus('running');setBulkMessage('');
  }
  async function startBulk(){
    if(!allowed||bulkActive.current||bulkRequest.current||bulkJob.current?.remaining.length)return;
    if(!networkAvailable()){setBulkMessage('オンラインに接続してから開始してください。');return;}
    if(!window.confirm('既存のメモを一括でタグ付けし直しますか？\n対象の本文・タイトル・分類・タグ語彙を1件ずつOpenAI APIに送信します。AIタグのみ再生成し、手動タグ・本文・画像は保持します。AI送信を禁止したメモは除外します。\n件数に応じてAPI利用料と処理時間がかかります。途中で一時停止できます。'))return;
    controller.current?.abort();if(active.current)setStatus(queue.current.length?'queued':'idle');bulkActive.current=true;setBulkStatus('preparing');setBulkMessage('');
    const request=new AbortController();bulkRequest.current=request;setBulkWorking(true);
    try{
      if(noteSyncPaused()||loadOfflineWorkspace(accountId).pending.length)throw new Error('分類の同期完了後に開始してください。');
      // Refresh every index page so even notes not previously opened can be tagged.
      const rows=await latest.current.refresh(true,request.signal,true);
      if(!live.current||!bulkActive.current||request.signal.aborted)return;
      const next=createBulkTagJob(rows);
      updateBulk(next);setBulkStatus(next.remaining.length?'running':'complete');
      if(!next.remaining.length){bulkActive.current=false;setBulkMessage('対象のメモがありません。');}
    }catch(error){if(live.current&&!request.signal.aborted)pauseBulk(error instanceof Error?error.message:'メモ一覧を取得できません。');}
    finally{if(bulkRequest.current===request){bulkRequest.current=null;if(live.current)setBulkWorking(false);}}
  }
  function discardBulk(){
    if(bulkActive.current||bulkRequest.current)return;
    if(bulkJob.current?.remaining.length&&!window.confirm('残りの一括処理を終了しますか？既に付け直したタグは保持します。'))return;
    try{updateBulk(null);setBulkStatus('idle');setBulkMessage('');}catch{setBulkMessage('端末で処理状態を保存できません。');}
  }
  function replaceQueue(next:TagQueueEntry[]){
    queue.current=next;try{localStorage.setItem(cacheKey(accountId),JSON.stringify(next));}catch{/* the current session still retains the queue */}
    if(live.current)setCount(next.length);
  }
  function enqueue(id:string,basis:string){
    const next=enqueueTag(queue.current,{id,basis});if(next!==queue.current)replaceQueue(next);
    if(live.current&&active.current&&!running.current)setStatus(networkAvailable()?'queued':'offline');
  }
  function enable(value:boolean){
    if(!allowed)return;
    if(value&&!window.confirm('ChatGPT BOTを有効にしますか？\n入力したメモの文章・タイトル・分類・既存タグ名をOpenAI APIへ送信して自動タグを作成します。画像や添付ファイルは送信しません。API利用料がかかる場合があります。いつでも停止できます。'))return;
    active.current=value;setEnabledState(value);setStatus(value?'idle':'off');setMessage('');
    try{localStorage.setItem(enabledKey(accountId),value?'on':'off');}catch{}
    controller.current?.abort();
    if(!value){if(bulkActive.current||bulkJob.current?.remaining.length)pauseBulk('BOTを停止しました。');replaceQueue([]);return;}
    retryAt.current=0;const record=latest.current.record,source=record&&buildTagSource(record,plainText);
    if(record&&source&&record.content.note?.aiTagBasis!==source.basis)enqueue(record.id,source.basis);
  }
  function credentialsChanged(){
    if(bulkActive.current)pauseBulk('APIキーを変更しました。確認後に再開してください。');
    controller.current?.abort();retryAt.current=0;lastRequest.current=0;setMessage('');
    if(active.current)setStatus(queue.current.length?'queued':'idle');
  }
  function refresh(){
    if(!active.current)return;
    const record=latest.current.record,source=record&&buildTagSource(record,plainText);
    if(record&&source&&record.content.note?.aiTagBasis!==source.basis){retryAt.current=0;enqueue(record.id,source.basis);}
  }
  useEffect(()=>{
    if(!enabled||!allowed)return;
    const record=store.record,source=record&&buildTagSource(record,plainText);
    if(!record||!source){previous.current=null;return;}
    const before=previous.current;previous.current={id:record.id,basis:source.basis};
    const promoted=before&&before.id!==record.id&&store.resolveId(before.id)===record.id;
    if(promoted&&queue.current.some(q=>q.id===before!.id)){
      replaceQueue(queue.current.map(q=>q.id===before!.id?{...q,id:record.id}:q));
    }
    if(record.content.note?.aiTagBasis===source.basis)return;
    // Analyze notes being edited, not a bulk sweep of the existing library.
    if(record.dirty||before?.id===record.id&&before.basis!==source.basis)enqueue(record.id,source.basis);
  },[enabled,allowed,store.record?.id,store.record?.title,store.record?.content]);
  useEffect(()=>{
    live.current=true;
    const bulkTick=async()=>{
      const job=bulkJob.current;
      if(!bulkActive.current||!job?.remaining.length||running.current||bulkRequest.current)return;
      if(!networkAvailable()){pauseBulk('接続が切れました。オンラインで残りから再開できます。');return;}
      if(noteSyncPaused()||loadOfflineWorkspace(accountId).pending.length){pauseBulk('分類の同期待ちです。完了後に再開してください。');return;}
      // The server permits six AI calls per minute. Share the ordinary queue's
      // timestamp and leave extra room for occasional explicit BOT actions.
      if(Date.now()-lastRequest.current<13000)return;
      const entry=job.remaining[0],request=new AbortController();bulkRequest.current=request;running.current=true;setBulkWorking(true);
      const permitted=()=>bulkActive.current&&live.current&&!request.signal.aborted;
      try{
        let record;
        try{
          const resolved=latest.current.resolveId(entry.id);
          // The server uses the local client ID (without the prefix) when it
          // promotes a new note; this also survives closing/reopening the app.
          const index=latest.current.list.find(row=>row.id===resolved)||
            (resolved.startsWith('local-')?latest.current.list.find(row=>row.id===resolved.slice(6)):undefined);
          const target=index?.id||resolved;
          record=await latest.current.readForExport(target,Math.max(entry.revision,index?.revision??0),request.signal);
        }catch(error){
          // A removed note is no longer eligible; other read failures are retryable.
          if((error as {status?:number})?.status!==404)throw error;
        }
        if(!permitted())return;
        const source=record&&buildTagSource(record,plainText);
        let applied=false;
        if(record&&source){
          const vocabulary=normalizeTags(latest.current.list.filter(row=>!row.note?.trashedAt&&!row.note?.aiTagDisabled&&row.note?.importState!=='pending').flatMap(row=>allNoteTags(row.note)),80);
          lastRequest.current=Date.now();
          const response=await api('/api/ai/tags',{method:'POST',signal:request.signal,headers:{'Content-Type':'application/json','X-Kaeru-Account':accountId},body:botJSON({title:source.title,text:source.text,category:source.category,manualTags:normalizeTags(record.content.note?.tags,50),vocabulary})},65000);
          const result=await response.json() as {tags?:unknown};
          if(!Array.isArray(result.tags))throw new Error('AIタグの形式が不正です');
          if(!permitted())return;
          if(noteSyncPaused()||loadOfflineWorkspace(accountId).pending.length)throw new Error('分類の同期完了後に再開してください。');
          applied=await latest.current.applyAutoTags(record.id,source.basis,result.tags,permitted,true,record);
          if(!applied&&!permitted())return;
        }
        if(!live.current||!permitted()&&!applied)return;
        // Count only locally persisted results; server synchronization follows
        // the usual document save queue. Keep prior results when paused.
        const next=advanceBulkTagJob(job,entry.id,applied);
        updateBulk(next);
        if(!next.remaining.length){bulkActive.current=false;setBulkStatus('complete');setBulkMessage('');}
      }catch(error){
        if(live.current&&!request.signal.aborted)pauseBulk(error instanceof Error?error.message:'タグ付けに失敗しました。');
      }finally{running.current=false;if(bulkRequest.current===request){bulkRequest.current=null;if(live.current)setBulkWorking(false);}}
    };
    const tick=async()=>{
      if(bulkActive.current){await bulkTick();return;}
      if(!active.current||!queue.current.length||running.current||noteSyncPaused()||loadOfflineWorkspace(accountId).pending.length)return;
      if(!networkAvailable()){setStatus('offline');return;}
      if(Date.now()<retryAt.current||Date.now()-lastRequest.current<30000||!isIdleFor(12000))return;
      const entry=queue.current[0];running.current=true;
      let request:AbortController|null=null;
      try{
        const record=await latest.current.readForAutoTags(entry.id);
        if(!active.current||!live.current||bulkActive.current)return;
        const source=record&&buildTagSource(record,plainText);
        if(!record||!source||record.content.note?.aiTagBasis===source.basis){
          replaceQueue(queue.current.filter(q=>q.id!==entry.id||q.basis!==entry.basis));setStatus(queue.current.length?'queued':'idle');return;
        }
        // A newer edit may have been queued while local storage was read.
        if(queue.current.find(q=>q.id===entry.id)?.basis!==entry.basis)return;
        if(!isIdleFor(12000))return;
        request=new AbortController();controller.current=request;
        setStatus('thinking');setMessage('');lastRequest.current=Date.now();
        const vocabulary=normalizeTags(latest.current.list.filter(row=>!row.note?.trashedAt&&!row.note?.aiTagDisabled&&row.note?.importState!=='pending').flatMap(row=>allNoteTags(row.note)),80);
        const response=await api('/api/ai/tags',{method:'POST',signal:request.signal,headers:{'Content-Type':'application/json','X-Kaeru-Account':accountId},body:botJSON({title:source.title,text:source.text,category:source.category,manualTags:normalizeTags(record.content.note?.tags,50),vocabulary})},65000);
        const result=await response.json() as {tags?:unknown};
        if(!Array.isArray(result.tags))throw new Error('AIタグの形式が不正です');
        if(!active.current||!live.current||request.signal.aborted||bulkActive.current||noteSyncPaused()||loadOfflineWorkspace(accountId).pending.length)return;
        const applied=await latest.current.applyAutoTags(record.id,source.basis,result.tags,()=>active.current&&live.current&&!request?.signal.aborted&&!bulkActive.current);
        if(applied)replaceQueue(queue.current.filter(q=>q.id!==entry.id||q.basis!==entry.basis));
        else{
          const newer=await latest.current.readForAutoTags(record.id);
          const nextSource=newer&&buildTagSource(newer,plainText);
          if(nextSource&&nextSource.basis!==source.basis)enqueue(newer!.id,nextSource.basis);
          replaceQueue(queue.current.filter(q=>q.id!==entry.id||q.basis!==entry.basis));
        }
        if(active.current)setStatus(queue.current.length?'queued':'idle');
      }catch(error){
        if(!active.current||!live.current||request?.signal.aborted)return;
        const statusCode=(error as {status?:number})?.status;retryAt.current=[401,403,503].includes(statusCode||0)?Infinity:Date.now()+5*60000;setStatus('error');setMessage(error instanceof Error?error.message:'AI接続を確認してください');
      }finally{running.current=false;if(controller.current===request)controller.current=null;}
    };
    const timer=setInterval(()=>void tick(),2000);
    const online=()=>{if(active.current&&queue.current.length&&networkAvailable()){retryAt.current=0;setStatus('queued');}};
    addEventListener('online',online);addEventListener('kaerunote-session-online',online);
    return()=>{live.current=false;bulkActive.current=false;bulkRequest.current?.abort();controller.current?.abort();clearInterval(timer);removeEventListener('online',online);removeEventListener('kaerunote-session-online',online);};
  },[accountId]);
  return{enabled:enabled&&allowed,status:enabled&&allowed?status:'off' as BotStatus,count,message,enable,refresh,credentialsChanged,bulk,bulkStatus,bulkMessage,bulkWorking,startBulk,resumeBulk,pauseBulk,discardBulk};
}
