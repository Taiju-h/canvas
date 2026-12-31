import {networkAvailable,fetchWithTimeout} from './network';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import TurndownService from 'turndown';
import type { CanvasDoc, Point, Layer } from './canvas';
import {migrateLegacyNoteBody} from './note-body-migration';
import type {InkBrush} from './ink-brushes';
import type {InkMask} from './ink-masks';
import type {CRMLink} from './crm-links';

export type NoteBlock = { id: string; x: number; y: number; w: number; h: number; html: string; background?: string; layerId?: string };
export type Attachment = { id: string; name: string; mime: string; size: number; sourceId?: string; pending?: boolean };
export type NoteMeta = { category: string; tags: string[]; autoTitle?:boolean; aiTags?:string[]; aiTagBasis?:string; aiTagExcluded?:string[]; aiTagDisabled?:boolean; alias?: string; relatedNotes?: {id:string;reason:string}[]; pinned?: boolean; referencePins?:string[]; crmLinks?:CRMLink[]; sourceId?: string; sourceNotebook?: string;
  deviceRecovery?:{sourceId:string;snapshot:string;stage?:'pending'|'complete';originalId?:string};
  sourceCreated?: string; sourceUpdated?: string; sourceMarkdown?: string; sourceFormat?: string; sourceTitle?: string;
  trashedAt?: string; importState?: 'pending' | 'complete'; isTodo?: boolean; completed?: boolean; due?: string;
  organizationLog?: { at: string; category: string; tags: string[] }[] };
export type NoteDoc = Omit<CanvasDoc, 'layers'> & { layers: (Layer & { rasterImageId?: string; rasterBounds?: {x:number;y:number;w:number;h:number} })[]; blocks?: NoteBlock[]; note?: NoteMeta; attachments?: Attachment[];
  fixedNote?:{html:string;visible:boolean;locked:boolean;opacity?:number}; studioOrder?:('note'|'canvas'|'layout'|'graph')[];
  legacyNoteBody?:{version:1;block:NoteBlock};
  paintStrokes?: { id: string; layerId: string; points: Point[]; color: string; width: number; opacity: number; blockId?: string; brush?: InkBrush; pressure?:boolean; rotation?: number; inkMasks?:InkMask[] }[] };
export type NoteIndex = { id: string; title: string; revision: number; updated_at: number; excerpt?: string; searchText?: string; note?: NoteMeta };
export type NoteRecord = NoteIndex & { content: NoteDoc; accountId?: string; dirty?: boolean };
export const id32 = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
export const API = '/canvas/api.php?path=';
export const fileURL = (docId: string, id: string) => API + encodeURIComponent(`/api/documents/${docId}/files/${id}`);
/** Keep only the typography and table layout CSS the note editor uses. */
const richCSS=/^(?:color|background-color|background|font-size|font-weight|font-style|font-family|text-align|text-decoration|text-decoration-line|text-decoration-style|line-height|width|max-width|min-width|height|max-height|min-height|overflow|white-space|vertical-align|border|border-color|border-width|border-style|padding|margin|margin-left|margin-right|border-collapse|table-layout)$/;
const safeCSSValue=(value:string)=>value.length<140&&!/[;{}<>]|url\s*\(|expression\s*\(|@import/i.test(value)&&
 /^[#\w\d\s.,()%+\-/]+$/.test(value);
export function cleanHTML(value: string): string {
  // The rendered image may use an IndexedDB Blob; persist its stable server URL.
  if(value.includes('data-kn-offline-src')){const template=document.createElement('template');template.innerHTML=value;for(const image of template.content.querySelectorAll('img[data-kn-offline-src],video[data-kn-offline-src]')){image.setAttribute('src',image.getAttribute('data-kn-offline-src')||'');image.removeAttribute('data-kn-offline-src');}value=template.innerHTML;}

  const sanitized = DOMPurify.sanitize(value, {
    ALLOWED_TAGS: ['p','div','br','strong','b','em','i','u','s','strike','h1','h2','h3','h4','ul','ol','li','blockquote','pre','code','a','img','video','source','table','thead','tbody','tr','th','td','span','font','input','mark','ruby','rt','rp','sup','sub','section'],
    ALLOWED_ATTR: ['href','src','alt','title','target','rel','controls','preload','poster','playsinline','color','size','type','checked','disabled','style','class','colspan','rowspan','data-kn-layout','data-kn-flow','data-kn-height','data-kn-align','data-kn-width','data-kn-list','data-kn-local-image','data-kn-local-file','data-kn-ref'],
    ALLOW_DATA_ATTR:false
  });
  const el=document.createElement('div');el.innerHTML=sanitized;
  el.querySelectorAll<HTMLElement>('[style]').forEach(node=>{
    const filtered=Array.from(node.style).filter(prop=>richCSS.test(prop)&&safeCSSValue(node.style.getPropertyValue(prop)))
      .map(prop=>prop+':'+node.style.getPropertyValue(prop)).join(';');
    if(filtered)node.setAttribute('style',filtered);else node.removeAttribute('style');
  });
  el.querySelectorAll<HTMLElement>('[class]').forEach(node=>{
    const allowed=node.className.split(/\s+/).filter(name=>/^kn-[a-z0-9-]{1,45}$/.test(name)).join(' ');
    if(allowed)node.className=allowed;else node.removeAttribute('class');
  });
  // Blob URLs belong to the current browser session. Keep stable IndexedDB
  // image IDs in HTML, never transient object URLs.
  el.querySelectorAll('img[data-kn-local-image],img[data-kn-local-file],video[data-kn-local-file]').forEach(image=>{
    if((image.getAttribute('src')||'').startsWith('blob:'))image.removeAttribute('src');
  });
  el.querySelectorAll('a[href]').forEach(anchor=>{anchor.setAttribute('rel','noopener noreferrer');anchor.setAttribute('target','_blank');});
  el.querySelectorAll('video').forEach(video=>{video.preload='metadata';video.playsInline=true;video.controls=!video.closest('a[href]');});
  el.querySelectorAll('input').forEach(input=>{
    if(input.type!=='checkbox'){input.remove();return;}
    input.removeAttribute('disabled');
    if(input.checked)input.setAttribute('checked','checked');else input.removeAttribute('checked');
  });
  return el.innerHTML;
}
export const markdownHTML = (text: string) => cleanHTML(marked.parse(text, { async: false }) as string);
export function plainText(html: string) {
  const el=document.createElement('div');el.innerHTML=cleanHTML(html);
  el.querySelectorAll('input[type=checkbox]').forEach(n=>n.replaceWith(document.createTextNode((n as HTMLInputElement).checked?'[x] ':'[ ] ')));
  el.querySelectorAll('br').forEach(n=>n.replaceWith(document.createTextNode('\n')));
  el.querySelectorAll('td,th').forEach(n=>n.append('\t'));
  el.querySelectorAll('p,div,h1,h2,h3,h4,li,tr,blockquote,pre').forEach(n=>n.append('\n'));
  return (el.textContent||'').replace(/\t\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
export function block(x = 80, y = 80, html = ''): NoteBlock { return { id: id32(), x, y, w: 660, h: 240, html }; }
export function blankNote(): NoteDoc { return { version: 1, items: [], layers: [{ id: id32(), name: '描画 1', visible: true, locked: false }], grid: 'none', snap: false,
  blocks: [], fixedNote: { html: '', visible: true, locked: false }, sheet: { visible: false, locked: false, rows: 20, cols: 10, cells: {} }, charts: [],
  note: { category: '', tags: [] }, attachments: [] } as NoteDoc; }
export function normalizeNote(input: NoteDoc): NoteDoc {
  input=migrateLegacyNoteBody(input);
  // Shift old negative-coordinate canvases into the scrollable workspace once.
  const legacy = input.items.filter(item => item.kind === 'text');
  const boxes = [...input.items, ...input.layers.flatMap(l => l.rasterBounds ? [l.rasterBounds] : [])];
  const points = [...boxes.map(b => ({x:Math.min(b.x,b.x+b.w),y:Math.min(b.y,b.y+b.h)})), ...(input.paintStrokes || []).flatMap(s => s.points), ...input.items.flatMap(i=>i.points||[])];
  const minX = Math.min(0,...points.map(p=>p.x)), minY = Math.min(0,...points.map(p=>p.y));
  const dx = !input.blocks && minX < 0 ? 80-minX : 0, dy = !input.blocks && minY < 0 ? 80-minY : 0;
  type NamedLayer=NoteDoc['layers'][number]&{studioKind?:'canvas'|'layout'};
  const layers:NamedLayer[]=input.layers.map(l=>({...l,rasterBounds:l.rasterBounds?{...l.rasterBounds,x:l.rasterBounds.x+dx,y:l.rasterBounds.y+dy}:undefined}));
  const blocks=[...(input.blocks||[]),...legacy.map(item=>({...block(item.x+dx,item.y+dy),w:Math.max(220,Math.min(item.w,1200)),html:escapeHTML(item.text||'').replaceAll('\n','<br>')}))];
  const migratedLayers=new Map<string,string>();
  const layoutFor=(id?:string)=>{
    if(layers.some(l=>l.id===id&&l.studioKind==='layout'))return id!;
    const original=layers.find(l=>l.id===id);
    if(original){
      if(migratedLayers.has(original.id))return migratedLayers.get(original.id)!;
      const next={id:id32(),name:original.name+'（レイアウト）',studioKind:'layout' as const,visible:original.visible,locked:original.locked};
      layers.push(next);migratedLayers.set(original.id,next.id);return next.id;
    }
    let layer=layers.find(l=>l.studioKind==='layout');
    if(!layer){layer={id:id32(),name:'レイアウト 1',studioKind:'layout',visible:true,locked:false};layers.push(layer);}
    return layer.id;
  };
  const items=input.items.filter(item=>item.kind!=='text').map(item=>({...item,layerId:item.keepLayer&&layers.some(l=>l.id===item.layerId)?item.layerId:layoutFor(item.layerId)}));
  const migratedBlocks=blocks.map(b=>({...b,layerId:layoutFor(b.layerId)}));
  return { ...input,
    items: items.map(i=>({...i,x:i.x+dx,y:i.y+dy,points:i.points?.map(p=>({...p,x:p.x+dx,y:p.y+dy}))})),
    layers,
    paintStrokes: input.paintStrokes?.map(s=>({...s,points:s.points.map(p=>({...p,x:p.x+dx,y:p.y+dy}))})),
    blocks: migratedBlocks,
    note: { category: '', tags: [], ...input.note }, attachments: input.attachments || [] };

}
export function escapeHTML(value: string) { return value.replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]!)); }
export function indexOf(record: NoteRecord): NoteIndex {
  const text = plainText((record.content as NoteDoc&{fixedNote?:{html:string}}).fixedNote?.html||'')+'\n'+(record.content.blocks || []).map(b => plainText(b.html)).join('\n') + '\n' + (record.content.attachments || []).map(a=>a.name).join(' ');
  const { sourceMarkdown: _, organizationLog: __, ...note } = record.content.note || { category: '', tags: [] };
  return { id: record.id, title: record.title, revision: record.revision, updated_at: record.updated_at, note, excerpt: text.slice(0,160), searchText: text };
}
export async function api(path: string, init: RequestInit = {}, timeout=30000) {
  if(!networkAvailable())throw new Error('端末に保存しています。サーバーとの同期にはオンライン接続を確認してください');
  const headers = new Headers(init.headers);
  if (init.method && !['GET','HEAD'].includes(init.method)) headers.set('X-CSRF-Token', window.CanvasCsrf || '');
  const response = await fetchWithTimeout(API + encodeURIComponent(path), { ...init, headers, credentials: 'same-origin', cache: 'no-store' },timeout);
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    const error = new Error(result.error || `通信エラー (${response.status})`) as Error & { status: number };
    error.status = response.status; throw error;
  }
  return response;
}
export async function uploadAttachment(docId: string, attachment: Attachment, blob: Blob, progress?: (done: number) => void, shareToken?: string, accountId?:string) {
  let offset = 0;
  while (offset < blob.size) {
    const form = new FormData();
    form.set('file', blob.slice(offset, offset + 1024 * 1024), attachment.name);
    form.set('offset', String(offset)); form.set('total', String(blob.size)); form.set('name', attachment.name);
    const response = await api(`/api/documents/${docId}/files/${attachment.id}`, { method: 'POST', body: form, headers:shareToken?{'X-Share-Token':shareToken}:accountId?{'X-Kaeru-Account':accountId}:undefined });
    const next = (await response.json() as { nextOffset: number }).nextOffset;
    if (next <= offset || next > blob.size) throw new Error('添付の送信位置が不正です');
    offset = next; progress?.(offset);
  }
}
const markdown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
markdown.addRule('tasks', { filter: 'input', replacement: (_content, node) => (node as HTMLInputElement).checked ? '[x] ' : '[ ] ' });
export function exportMarkdown(record: NoteRecord) {
  const meta = record.content.note || { category: '', tags: [] };
  const header = { canvas_id: record.id, title: record.title, category: meta.category, tags: meta.tags, ai_tags:meta.aiTags||[],
    source_id: meta.sourceId || null, source_notebook: meta.sourceNotebook || null, updated_at: new Date(record.updated_at).toISOString() };
  const body = [(record.content as NoteDoc&{fixedNote?:{html:string}}).fixedNote?.html||'',...(record.content.blocks||[]).map(b=>b.html)].map(html=>markdown.turndown(cleanHTML(html))).filter(Boolean).join('\n\n');
  return '---\n' + Object.entries(header).map(([k,v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n---\n\n# ' + record.title + '\n\n' + body + '\n\n' +
    (record.content.attachments || []).map(a => `- [${a.name}](${new URL(fileURL(record.id, a.id), location.origin).href})`).join('\n');
}
export function download(name: string, data: string, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([data], { type: `${type};charset=utf-8` })); const a = document.createElement('a');
  a.href = url; a.download = name.replace(/[\\/:*?"<>|]/g,'_'); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
