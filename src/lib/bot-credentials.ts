import {fetchWithTimeout} from './network';
import {botForm} from './auto-tags';
import {privateAccessKnown,type Session} from './offline-session';

export type KeyStatus={configured:boolean;personal:boolean;server:boolean};
type Action={action:'save';key:string}|{action:'delete'}|{action:'test'};
const endpoint=(path:string)=>'/canvas/api.php?path='+encodeURIComponent(path);

async function readJSON(response:Response):Promise<Record<string,unknown>>{
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(typeof result?.error==='string'?result.error:'サーバーとの通信に失敗しました（HTTP '+response.status+'）');
  if(!result||typeof result!=='object'||Array.isArray(result))throw new Error('サーバーから設定結果を確認できませんでした');
  return result;
}
function statusOf(result:Record<string,unknown>):KeyStatus{
  if(typeof result.configured!=='boolean'||typeof result.personal!=='boolean'||typeof result.server!=='boolean')
    throw new Error('APIキーの状態を取得できません。サーバーを最新版に更新してください');
  return {configured:result.configured,personal:result.personal,server:result.server};
}
/** A deliberate settings operation may connect before the normal idle sync.
 * Never change the active account, local cache or global offline state here.
 */
export async function authorizedSession(accountId:string,signal?:AbortSignal):Promise<Session>{
  if(!navigator.onLine)throw new Error('BOTを利用するにはインターネット接続が必要です');
  const response=await fetchWithTimeout(endpoint('/api/session'),{credentials:'same-origin',cache:'no-store',signal},8000);
  const session=await readJSON(response) as Session;
  const requiresPrivate=privateAccessKnown();
  if(requiresPrivate&&(!session.privateAccess||session.deviceAuthorized!==true)||session.privateAccess&&session.deviceAuthorized!==true){
    window.dispatchEvent(new Event('kaerunote-device-denied'));
    throw new Error('端末の登録状態を確認してください');
  }
  if(!session.authenticated||session.accountId!==accountId||typeof session.csrfToken!=='string'||!session.csrfToken)
    throw new Error('現在の利用者とサーバーの登録情報が一致しません。オンライン接続を確認してください');
  return session;
}
export async function loadBotCredentials(accountId:string):Promise<KeyStatus>{
  await authorizedSession(accountId);
  return statusOf(await readJSON(await fetchWithTimeout(endpoint('/api/ai'),{credentials:'same-origin',cache:'no-store'},10000)));
}
export async function changeBotCredentials(accountId:string,operation:Action):Promise<KeyStatus|{connected:true}>{
  const session=await authorizedSession(accountId);
  const result=await readJSON(await fetchWithTimeout(endpoint('/api/ai/credentials'),{
    method:'POST',credentials:'same-origin',cache:'no-store',headers:{'X-CSRF-Token':session.csrfToken!},
    body:botForm({...operation,accountId,...(operation.action==='test'?{probe:'KaeruNote 日本語🐸'}:{})})
  },30000));
  if(operation.action==='test'){
    if(result.connected!==true||result.transport!==true)throw new Error('接続テスト結果を確認できませんでした。サーバーを更新してください。キーの保存状態は変更していません');
    return {connected:true};
  }
  const status=statusOf(result);
  if(operation.action==='save'&&!status.personal||operation.action==='delete'&&status.personal)
    throw new Error('サーバーでAPIキーの変更を確認できませんでした');
  return status;
}

/** Explicit BOT search gets a fresh account-bound session even during offline-first startup. */
export async function requestBotSearch(accountId:string,payload:Record<string,unknown>,signal:AbortSignal):Promise<Record<string,unknown>>{
  const session=await authorizedSession(accountId,signal);
  try{
    return await readJSON(await fetchWithTimeout(endpoint('/api/ai/search'),{
      method:'POST',credentials:'same-origin',cache:'no-store',signal,
      headers:{'X-CSRF-Token':session.csrfToken!,'X-Kaeru-Account':accountId},
      body:botForm({...payload,accountId})
    },65000));
  }catch(error){
    if(signal.aborted)throw error;
    throw new Error((payload.phase==='expand'?'検索語の生成：':'関連メモの解析：')+(error instanceof Error?error.message:'通信に失敗しました'));
  }
}
