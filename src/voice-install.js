// Optional model downloads must be approved from a real click. Do not put a
// native confirm(), a messaging round trip, or an await before permissions.request.
export const downloadOrigins=['https://huggingface.co/*','https://*.hf.co/*','https://*.huggingface.co/*'];
const genders=['female','male'];
export const supportedVoiceLanguages=['uk','ru','en'];
export function countVoices(models,lang){
 const names=Object.fromEntries(genders.map(g=>[g,new Set()]));
 for(const m of models.filter(m=>m.lang===lang))for(const name of Object.keys(m.speakers||{})){
  names[m.genders?.[name]]?.add(name.toLowerCase());
 }
 return Object.fromEntries(genders.map(g=>[g,names[g].size]));
}
const satisfies=(models,lang)=>genders.every(g=>countVoices(models,lang)[g]>=2);
export const recommendedDownloads=models=>models.filter(m=>m.recommended&&!m.installed&&m.urls);
// Find the least-byte set of catalog models that supplies two distinct voices
// of each gender in each language. Quality variants of one person count once.
export function minimumDownloads(models){
 const installed=models.filter(m=>m.installed),result=[];
 let complete=true;
 for(const lang of supportedVoiceLanguages){
  if(satisfies(installed,lang))continue;
  const candidates=models.filter(m=>m.lang===lang&&!m.installed&&!m.bundled&&m.urls);
  let best=null,bestSize=Infinity;
  function search(i,added,bytes){
   if(bytes>=bestSize)return;
   if(satisfies([...installed,...added],lang)){best=added;bestSize=bytes;return;}
   if(i===candidates.length)return;
   const m=candidates[i];search(i+1,[...added,m],bytes+m.size);search(i+1,added,bytes);
  }
  search(0,[],0);
  if(best)result.push(...best);else complete=false;
 }
 return {models:result,complete};
}
export function bindDownloadConfirmation({dialog,summary,accept,cancel,permissions,install,onBusy,onError,denied}){
 let queued=null,busy=false;
 const dismiss=()=>{queued=null;if(dialog.open)dialog.close();};
 cancel.onclick=dismiss;
 dialog.addEventListener('cancel',()=>{queued=null;});
 accept.onclick=()=>{
  if(busy||!queued?.length)return;
  const selected=queued;queued=null;busy=true;
  let permission;
  try{
   // This is the confirm button's original call stack.
   permission=permissions.request({origins:downloadOrigins});
  }catch(e){dismiss();busy=false;onError(e);return;}
  dialog.close();
  onBusy(true);
  return Promise.resolve(permission).then(granted=>{
   if(!granted)throw Error(denied());
   return install(selected);
  }).catch(onError).finally(()=>{busy=false;onBusy(false);});
 };
 return {
  open(list,message){
   if(busy||dialog.open)return false;
   queued=list.filter(m=>!m.installed);
   if(!queued.length){queued=null;return false;}
   summary.textContent=message;dialog.showModal();return true;
  },
  dismiss
 };
}
