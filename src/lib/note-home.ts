import type {NoteIndex} from './notes';

export function reminderTime(row:NoteIndex):number|null{
  if(row.note?.trashedAt||row.note?.completed||!row.note?.due)return null;
  const value=Date.parse(row.note.due);
  return Number.isFinite(value)?value:null;
}

export function homeSections(rows:NoteIndex[]){
  const all=rows.filter(row=>!row.note?.trashedAt&&row.note?.importState!=='pending').sort((a,b)=>b.updated_at-a.updated_at||a.id.localeCompare(b.id));
  const pinned=all.filter(row=>row.note?.pinned);
  const recent=all.filter(row=>!row.note?.pinned).slice(0,50);
  const reminders=all.filter(row=>reminderTime(row)!==null).sort((a,b)=>reminderTime(a)!-reminderTime(b)!);
  return {all,pinned,recent,reminders};
}
