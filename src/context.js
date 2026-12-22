// Chrome's extension APIs may throw synchronously after reloading an unpacked extension;
// a .catch() on the return value alone cannot catch that exception.
export function createContextGuard(api,onInvalidated){
 let dead=false;
 function invalidate(){if(!dead){dead=true;try{onInvalidated();}catch{}}}
 function alive(){if(dead)return false;try{if(api()?.runtime?.id)return true;}catch{}invalidate();return false;}
 async function call(fn){
  if(!alive())throw new Error('Extension context invalidated');
  try{return await fn(api());}catch(e){if(/extension context invalidated|context.*invalidated/i.test(String(e?.message||e))||!alive())invalidate();throw e;}
 }
 return {alive,call,invalidate};
}
