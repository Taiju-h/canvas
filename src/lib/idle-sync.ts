// Let local input win over routine network work. No external dependencies.
let lastActivity=Date.now();
if(typeof window!=='undefined'){
  for(const type of ['pointerdown','keydown','input','compositionupdate','touchstart','wheel']){
    window.addEventListener(type,()=>{lastActivity=Date.now();},{passive:true,capture:true});
  }
}
export function isIdleFor(ms=15000){return Date.now()-lastActivity>=ms;}
export function whenIdle(run:()=>void,ms=15000){
  let cancelled=false;
  let timer:ReturnType<typeof setTimeout>;
  const check=()=>{
    if(cancelled)return;
    const wait=ms-(Date.now()-lastActivity);
    if(wait>0){timer=setTimeout(check,wait);return;}
    run();
  };
  timer=setTimeout(check,ms);
  return()=>{cancelled=true;clearTimeout(timer);};
}
