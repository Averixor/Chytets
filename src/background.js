import {message,validateMessage,settings} from './core.js';
import {installedCatalog} from './models.js';
const base=chrome.runtime.getURL(''),offUrl=base+'offscreen.html';
const app=async()=>settings((await chrome.storage.local.get('config')).config);
const idle={status:'idle',sessionId:null,index:0,total:0,elapsed:0,duration:0,estimate:0,provider:'wasm',error:null};
const terminal=s=>['idle','stopped','completed','error'].includes(s?.status);
let creating,checkpointChain=Promise.resolve(),commandChain=Promise.resolve(),lastEvent=null;
const menu=[['selection','readSelection',['selection']],['article','readArticle',['page','selection']],['page','readPage',['page','selection']],['from','readFrom',['page','selection']],['toggle','playPause',['all']],['stop','stop',['all']],['options','settings',['all']]];
const label=k=>chrome.i18n.getMessage(k)||k;
const gate=async()=>(await chrome.storage.session.get('manualSession')).manualSession;
const enqueue=fn=>(commandChain=commandChain.catch(()=>{}).then(fn));
async function exists(){return (await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[offUrl]})).length>0;}
async function ensure(){
 if(creating)return creating;
 creating=(async()=>{if(!await exists())await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['AUDIO_PLAYBACK','WORKERS'],justification:'Play explicitly requested local speech and run the Piper inference worker.'});})().finally(()=>{creating=null;});
 return creating;
}
async function off(cmd,data={},make=true){
 if(!await exists()){if(!make)return {ok:true,state:idle};await ensure();}
 try{return await chrome.runtime.sendMessage(message('off',cmd,data));}catch(e){if(!await exists()){if(!make)return {ok:true,state:idle};await ensure();return chrome.runtime.sendMessage(message('off',cmd,data));}throw e;}
}
// Disable 1.0.0's persistent auto-injection even after an unpacked update or a worker restart.
async function migrate(){
 const registered=await chrome.scripting.getRegisteredContentScripts();
 const legacy=registered.filter(x=>x.id==='chytets-ai').map(x=>x.id);
 if(legacy.length)await chrome.scripting.unregisterContentScripts({ids:legacy});
 const local=await chrome.storage.local.get(['config','manualOnlyMigration']);
 if(local.manualOnlyMigration!=='1.0.1'){
  await chrome.storage.session.remove(['reading','manualSession']);
  if(await exists())await chrome.offscreen.closeDocument();
  await chrome.storage.local.set({config:{...settings(local.config),autoRead:false,shortcutsEnabled:false},manualOnlyMigration:'1.0.1'});
 }else if(local.config?.autoRead===true)await chrome.storage.local.set({config:{...settings(local.config),autoRead:false}});
}
const boot=migrate().catch(e=>{console.warn('Manual-only migration failed',e.message);throw e;});
void boot.catch(()=>{});
chrome.runtime.onInstalled.addListener(()=>{chrome.contextMenus.removeAll(()=>{for(const [id,key,contexts] of menu)chrome.contextMenus.create({id,title:label(key),contexts});});});
async function readCheckpoint(){await checkpointChain;const {reading,manualSession}=await chrome.storage.session.get(['reading','manualSession']);return reading?.state?.sessionId===manualSession?.sessionId?reading:null;}
async function state(){
 const g=await gate();if(!g?.sessionId)return {ok:true,state:idle};
 const r=await off('STATE',{},false);if(r?.state?.sessionId===g.sessionId)return r;
 const cp=await readCheckpoint();return cp?.text?{ok:true,state:cp.state.status==='completed'?cp.state:{...cp.state,status:'paused',error:'Offscreen was closed; Resume restores the current sentence.'}}:{ok:true,state:idle};
}
async function restore(){const cp=await readCheckpoint();if(!cp?.text||terminal(cp.state))return false;const r=await off('START',{...cp,sessionId:cp.state.sessionId,tabId:cp.state.tabId,index:cp.state.index,restore:true});if(!r?.ok)throw Error(r?.error||'Restore failed');return true;}
function resetTab(tabId){if(Number.isInteger(tabId))void chrome.tabs.sendMessage(tabId,{v:1,action:'RESET'}).catch(()=>{});}
function relay(st){const previous=lastEvent;lastEvent=st;
 if(previous?.tabId!=null&&previous.tabId!==st.tabId)resetTab(previous.tabId);
 if(st.tabId!=null)void chrome.tabs.sendMessage(st.tabId,{v:1,action:'STATE',state:st}).catch(()=>{});
 void chrome.runtime.sendMessage(message('ui','EVENT',{state:st})).catch(()=>{});
}
async function stop(){
 const g=await gate();
 // Revoke session permission BEFORE cancelling worker. Late messages cannot revive a stopped reading.
 await chrome.storage.session.remove('manualSession');await checkpointChain;await chrome.storage.session.remove('reading');
 let r;try{r=await off('STOP',{},false);}finally{resetTab(g?.tabId);relay({...idle,status:'stopped'});}
 return {ok:true,state:{...idle,status:'stopped',error:r?.error||null}};
}
async function controls(cmd,data={}){
 if(cmd==='STATE'||cmd==='DIAG')return state();
 if(cmd==='STOP')return stop();
 if(cmd==='EXPORT'){const g=await gate();if(!g)return {ok:false,error:'Start reading before exporting.'};const r=await off('EXPORT',{},false);if(r.text&&r.state?.sessionId===g.sessionId)return r;const cp=await readCheckpoint();return cp?.text?{ok:true,text:cp.text,config:cp.config,state:cp.state}:{ok:false,error:'Start reading before exporting.'};}
 if(['RESUME','TOGGLE','SEEK','STEP','PARAGRAPH'].includes(cmd)){
  const g=await gate();if(!g)return {ok:true,state:idle};
  const current=await off('STATE',{},false);
  if(current.state?.sessionId!==g.sessionId){
   // Navigation and settings can never start a new inference worker after offscreen was closed.
   if(!['RESUME','TOGGLE'].includes(cmd)||!await restore())return state();
  }
 }
 if(cmd==='CONFIG'){
  const config=settings(data.config);await chrome.storage.local.set({config});
  const cp=await readCheckpoint();if(cp?.text)await chrome.storage.session.set({reading:{...cp,config}});
  if(!await gate())return {ok:true,state:idle};
  return off('CONFIG',{config},false);
 }
 if(cmd==='SYSTEM_VOICES')return off(cmd,data,true);
 return off(cmd,data,false);
}
async function inject(tabId){await chrome.scripting.executeScript({target:{tabId},files:['readability/Readability.js','content.js']});}
async function readTab(tabId,mode,selectionText){
 if(!Number.isInteger(tabId))throw Error('READ_NO_TAB');
 const config=await app();let result;
 try{await inject(tabId);result=await chrome.tabs.sendMessage(tabId,{v:1,action:'EXTRACT',mode,config});}
 catch(e){if(selectionText&&mode==='selection')result={text:selectionText};else throw Error('READ_PAGE_BLOCKED');}
 if(!result?.text?.trim()&&selectionText&&mode==='selection')result={text:selectionText,index:0};
 if(!result?.text?.trim())throw Error(result?.error||'READ_NO_TEXT');
 return start(result.text,config,tabId,result.index||0);
}
async function start(text,config,tabId=null,index=0){
 if(typeof text!=='string'||!text.trim())throw Error('READ_NO_TEXT');
 const sessionId=crypto.randomUUID(),prior=await gate();
 if(prior?.tabId!=null&&prior.tabId!==tabId)resetTab(prior.tabId);
 await chrome.storage.session.remove('manualSession');await checkpointChain;
 await chrome.storage.session.remove('reading');await chrome.storage.session.set({manualSession:{sessionId,tabId}});
 try{
  if(tabId!==null)await chrome.tabs.sendMessage(tabId,{v:1,action:'BIND',sessionId,config}).catch(()=>{});
  const r=await off('START',{text,config,tabId,index,sessionId});
  if(!r?.ok)throw Error(r?.error||'Cannot start');
  if(tabId!==null&&config.floating){
   try{const models=await installedCatalog();
   // Never show a stale snapshot if the worker already completed or the session was replaced.
   const current=await state();
   if(current.state?.sessionId===sessionId&&!terminal(current.state))void chrome.tabs.sendMessage(tabId,{v:1,action:'DISPLAY',state:current.state,config,models}).catch(()=>{});
   }catch(e){console.warn('Player unavailable',e.message);}
  }
  return r;
 }catch(e){await stop().catch(()=>{});throw e;}
}
async function activeTab(){return (await chrome.tabs.query({active:true,currentWindow:true}))[0];}
const uiSender=s=>typeof s.url==='string'&&['popup.html','options.html','export.html'].some(p=>s.url===base+p||s.url.startsWith(base+p+'#')||s.url.startsWith(base+p+'?'));
async function handle(m,s){
 await boot;const d=m.data,ui=uiSender(s);
 if(m.cmd==='START'){if(!ui||d.automatic)throw Error('Manual reading only');return start(d.text,settings(d.config||await app()));}
 if(m.cmd==='READ'){if(!ui||d.automatic)throw Error('Manual reading only');const tab=await activeTab();return readTab(tab?.id,['selection','article','page','from','answer'].includes(d.mode)?d.mode:'article');}
 if(m.cmd==='CHECKPOINT'){
  if(s.url!==offUrl)throw Error('Untrusted checkpoint');
  checkpointChain=checkpointChain.catch(()=>{}).then(async()=>{const g=await gate(),id=d.clear?d.sessionId:d.state?.sessionId;if(!g||id!==g.sessionId)return;
   const old=(await chrome.storage.session.get('reading')).reading;if(d.clear){if(!old||old.state?.sessionId===id)await chrome.storage.session.remove('reading');return;}
   if(typeof d.text==='string')await chrome.storage.session.set({reading:{text:d.text,config:d.config,state:d.state}});
   else if(old?.state?.sessionId===id)await chrome.storage.session.set({reading:{...old,config:d.config,state:d.state}});
  }).catch(e=>console.warn('Session checkpoint unavailable',e.message));return {ok:true};
 }
 if(m.cmd==='EVENT'){
  if(s.url!==offUrl)throw Error('Untrusted event');
  const st=d.state,g=await gate();if(g&&st?.sessionId===g.sessionId)relay(st);return {ok:true};
 }
 if(!ui){
  if(!s.tab||s.url?.startsWith(base))throw Error('Untrusted command');
  // Old content scripts do not have this session identifier and cannot control new audio.
  const g=await gate();if(!g||typeof d.sessionId!=='string'||d.sessionId!==g.sessionId)throw Error('No active reading in this player');
  if(!['TOGGLE','PAUSE','RESUME','STOP','STEP','PARAGRAPH','SEEK','CONFIG','OPEN_OPTIONS','OPEN_EXPORT'].includes(m.cmd))throw Error('Command not allowed from content');
 }
 if(m.cmd==='SHOW'){const current=await state();if(!current.state?.sessionId||terminal(current.state))throw Error('Start reading first');const tab=await activeTab();if(!tab?.id)throw Error('READ_NO_TAB');await inject(tab.id);await chrome.tabs.sendMessage(tab.id,{v:1,action:'DISPLAY',state:current.state,config:await app(),models:await installedCatalog(),explicit:true});return current;}
 if(m.cmd==='OPEN_OPTIONS'){await chrome.runtime.openOptionsPage();return {ok:true};}
 if(m.cmd==='OPEN_EXPORT'){await chrome.tabs.create({url:base+'export.html'});return {ok:true};}
 if(m.cmd==='CONFIG'&&!ui){const old=await app(),patch=settings(d.config);return controls('CONFIG',{config:{...old,speed:patch.speed,volume:patch.volume,mute:patch.mute,lang:patch.lang,voices:patch.voices,speakers:patch.speakers,fallback:patch.fallback}});}
 return controls(m.cmd,d);
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{if(s.id!==chrome.runtime.id||!validateMessage(m,'bg'))return;const execute=()=>handle(m,s);const p=['EVENT','CHECKPOINT'].includes(m.cmd)?execute():enqueue(execute);p.then(r=>reply(r??{ok:true})).catch(e=>reply({ok:false,error:e.message||String(e)}));return true;});
chrome.contextMenus.onClicked.addListener((info,tab)=>{void enqueue(async()=>{await boot;if(info.menuItemId==='options')await chrome.runtime.openOptionsPage();else if(info.menuItemId==='toggle')await controls('TOGGLE');else if(info.menuItemId==='stop')await controls('STOP');else if(['selection','article','page','from'].includes(info.menuItemId))await readTab(tab?.id,info.menuItemId,info.selectionText);}).catch(async e=>{await chrome.action.setBadgeText({text:'!'});await chrome.action.setTitle({title:e.message});});});
chrome.commands.onCommand.addListener(cmd=>{void enqueue(async()=>{await boot;if(!(await app()).shortcutsEnabled)return;const tab=await activeTab();if(cmd==='read-selection')await readTab(tab?.id,'selection');else if(cmd==='play-pause')await controls('TOGGLE');else if(cmd==='stop-reading')await controls('STOP');else if(cmd==='next-sentence')await controls('STEP',{dir:1});}).catch(e=>console.warn(e.message));});
chrome.tabs.onRemoved.addListener(id=>{void enqueue(async()=>{await boot;if((await gate())?.tabId===id)await stop();}).catch(()=>{});});

chrome.tabs.onUpdated.addListener((id,change)=>{if(change.status!=='loading'&&!change.url)return;void enqueue(async()=>{await boot;if((await gate())?.tabId===id)await stop();}).catch(()=>{});});
