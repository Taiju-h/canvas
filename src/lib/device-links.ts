import {fetchWithTimeout} from './network';
import type {Session} from './offline-session';
export type LinkedDevice={id:string;name:string;createdAt:number;expiresAt:number;revokedAt:number|null;current:boolean};
type LinkReply={code?:string;expiresInMinutes?:number;devices?:LinkedDevice[];authenticated?:boolean;accountId?:string;linkedDevice?:boolean;deviceId?:string;csrfToken?:string;error?:string};
async function request(session:Session,body?:Record<string,unknown>):Promise<LinkReply>{
  const response=await fetchWithTimeout('/canvas/api.php?path=%2Fapi%2Fdevice-links',{
    method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
    headers:body?{'Content-Type':'application/json','X-CSRF-Token':session.csrfToken||''}:{'X-Kaeru-Account':session.accountId||''},
    body:body?JSON.stringify(body):undefined,
  },15000);
  const result=await response.json().catch(()=>({})) as LinkReply;
  if(!response.ok)throw new Error(result.error||'端末連携に失敗しました。サーバーを更新してからお試しください');
  return result;
}
export async function inviteLinkedDevice(session:Session){
  const reply=await request(session,{action:'invite',accountId:session.accountId});
  if(!reply.code||!reply.expiresInMinutes)throw new Error('連携コードを発行できません');
  return {code:reply.code,expiresInMinutes:reply.expiresInMinutes};
}
export async function listLinkedDevices(session:Session){const reply=await request(session);if(!Array.isArray(reply.devices))throw new Error('連携端末を確認できません');return reply.devices;}
export async function revokeLinkedDevice(session:Session,id:string){await request(session,{action:'revoke',accountId:session.accountId,id});}
export async function freshLinkSession():Promise<Session>{
  const response=await fetchWithTimeout('/canvas/api.php?path=%2Fapi%2Fsession',{credentials:'same-origin',cache:'no-store'},4000);
  const session=await response.json() as Session;
  if(!response.ok||!session.csrfToken)throw new Error(session.error||'サーバーへの接続を確認できません');
  if(session.privateAccess)throw new Error('個人専用サーバーでは「自分の端末」から登録してください');
  return session;
}
export async function activateLinkedDevice(session:Session,action:'redeem'|'createWorkspace',code?:string):Promise<Session>{
  const reply=await request(session,{action,...(code?{code}:{})});
  if(!reply.authenticated||!reply.linkedDevice||!reply.accountId||!reply.csrfToken)throw new Error('同じ保存先への接続を確認できません');
  try{(window as Window&{CanvasApp?:{persistDeviceRegistration?:()=>void}}).CanvasApp?.persistDeviceRegistration?.();}catch{}
  // Confirm the browser accepted the persistent cookie before displaying the
  // target notebook or offering to upload any preserved originals.
  const confirmed=await freshLinkSession();
  if(!confirmed.authenticated||!confirmed.linkedDevice||confirmed.accountId!==reply.accountId)throw new Error('端末の接続情報を保存できませんでした。メモは保持しています。Cookieの設定を確認してください');
  return confirmed;
}
