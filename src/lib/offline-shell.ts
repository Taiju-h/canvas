let starting:Promise<boolean>|undefined;
export function ensureOfflineShell(refresh=false):Promise<boolean>{
  // The Android shell already serves a complete versioned local UI. A second
  // browser Service Worker in the same WebView can resurrect old cached HTML.
  // Retire just this app's worker registrations, never IndexedDB/cookies/data.
  const native=(window as Window&{CanvasApp?:{getAppVersion?:()=>string}}).CanvasApp;
  if(typeof native?.getAppVersion==='function'){
    document.documentElement.dataset.offlineReady='true';
    if(!starting){starting=Promise.resolve(true);void (async()=>{
      if('serviceWorker' in navigator){
        for(const registration of await navigator.serviceWorker.getRegistrations()){
          const scope=new URL(registration.scope);
          if(scope.origin===location.origin&&['/','/canvas/'].includes(scope.pathname))await registration.unregister();
        }
      }
    })().catch(()=>{});}
    return starting;
  }
  if(!('serviceWorker' in navigator))return Promise.resolve(!!(window as Window&{CanvasApp?:unknown}).CanvasApp);
  if(refresh)starting=undefined;
  if(!starting)starting=(async()=>{
    const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});
    // Cached-first navigation must switch only after the new shell has
    // installed completely, rather than reloading the previous cached HTML.
    if(refresh)await registration.update();
    const worker=registration.installing||registration.waiting||registration.active;
    if(!worker)throw new Error('画面の端末保存を開始できません');
    if(worker.state!=='activated')await new Promise<void>((resolve,reject)=>{
      const cleanup=()=>{clearTimeout(timer);worker.removeEventListener('statechange',change);};
      const timer=setTimeout(()=>{cleanup();reject(new Error('画面の端末保存を確認できませんでした。接続後に再試行できます'));},30000);
      const change=()=>{if(worker.state==='activated'){cleanup();resolve();}else if(worker.state==='redundant'){cleanup();reject(new Error('画面の端末保存に失敗しました'));}};
      worker.addEventListener('statechange',change);change();
    });
    for(const old of await navigator.serviceWorker.getRegistrations())if(new URL(old.scope).pathname==='/canvas/')await old.unregister();
    document.documentElement.dataset.offlineReady='true';
    if(navigator.onLine)void registration.update().catch(()=>{});
    return true;
  })().catch(error=>{starting=undefined;document.documentElement.dataset.offlineReady='false';throw error;});
  return starting;
}
