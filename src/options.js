import {$,t,init,config,models,save,send,act,status,fillLang,fillVoices,chooseVoice,reloadModels,examples,opt,download,defaults,languages} from './ui.js';
import {importModel,storeModel,deleteModel,downloadModel,clearPartialDownloads} from './models.js';
import {SynthClient} from './client.js';
import {bindDownloadConfirmation,countVoices,minimumDownloads,recommendedDownloads} from './voice-install.js';
let controller,probe,working=false;
let sampleAudio,confirmation;
function button(text,handler,primary=false){const b=document.createElement('button');b.textContent=text;if(primary)b.className='primary';b.onclick=()=>act(handler);return b;}
function node(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e;}
async function testInstall(m){
 await storeModel({...m,pending:true});
 try{
  if(controller?.signal.aborted)throw new DOMException('Cancelled','AbortError');
  probe=new SynthClient();
  for(const speaker of (m.meta.urls?Object.values(m.meta.speakers):Object.values(m.meta.speakers).slice(0,1))){
   if(controller?.signal.aborted)throw new DOMException('Cancelled','AbortError');
   await probe.synth(m.id,examples[m.meta.lang],speaker);
  }
  if(controller?.signal.aborted)throw new DOMException('Cancelled','AbortError');
  await storeModel({...m,pending:false});
 }catch(e){await deleteModel(m.id);throw e;}finally{probe?.close();probe=null;}
}
function setWorking(value){working=value;$('downloadProgress').hidden=!value;$('cancel').hidden=!value;$('add').disabled=value;renderModels();}
async function installed(m,speaker){await save({engine:'piper',voices:{...config.voices,[m.lang]:m.id},speakers:{...config.speakers,[m.lang]:speaker},lang:m.lang});await fillGeneral();status(t('ready'));}
function prepareInstall(list){
 if(working)return;
 list=list.filter(m=>!m.installed);if(!list.length)return;
 const size=list.reduce((n,m)=>n+m.size,0);
 confirmation.open(list,list.map(m=>m.name+' · '+languages[m.lang]+' · '+(m.size/1e6).toFixed(1)+' MB · '+m.license).join('\n')+'\n\n'+t('modelSize')+': '+(size/1e6).toFixed(1)+' MB');
}
async function installSet(list){
 const size=list.reduce((n,m)=>n+m.size,0);
 let loaded=0;
 try{
  for(const m of list){
   if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
   const data=await downloadModel(m,{signal:controller.signal,onProgress:n=>{
    $('downloadProgress').value=(loaded+n)/size*100;
    status(m.name+' · '+((loaded+n)/1e6).toFixed(1)+' / '+(size/1e6).toFixed(1)+' MB');
   }});
   status(m.name+' · '+t('working'));
   await testInstall(data);loaded+=m.size;
   await reloadModels();await fillGeneral();renderModels();
  }
  status(t('installed'));
 }finally{await reloadModels();await fillGeneral();}
}
function downloadStatus(value){
 if(value){controller=new AbortController();sampleAudio?.pause();$('downloadProgress').value=0;status(t('working'));}
 else controller=null;
 setWorking(value);
}
function showInstallError(e){status(e?.name==='AbortError'?t('downloadCancelled'):e?.message?.includes('user gesture')?t('gestureError'):e.message||String(e),e?.name!=='AbortError');}
function renderModels(){
 const q=$('search').value.toLowerCase(),l=$('filter').value,g=$('genderFilter').value,output=$('modelList');output.replaceChildren();
 const counts=Object.keys(languages).map(lang=>{
  const count=countVoices(models.filter(m=>m.installed),lang);
  return languages[lang]+': '+count.female+' ♀ / '+count.male+' ♂'+(count.female>=2&&count.male>=2?' ✓':'');
 });
 $('voiceSummary').textContent=t('readyVoices')+' · '+counts.join('  |  ');
 // Download plans deliberately ignore the presentation filters.
 const missing=recommendedDownloads(models),minimum=minimumDownloads(models);
 const setButton=(id,list,label,enabled=true)=>{
  const b=$(id);b.disabled=working||!enabled||!list.length;
  b.textContent=t(label)+(list.length?' · '+(list.reduce((n,m)=>n+m.size,0)/1e6).toFixed(0)+' MB':'');
  b.onclick=()=>act(()=>prepareInstall(list));
 };
 setButton('installSet',missing,'installSet');
 setButton('installMinimum',minimum.models,'installMinimum',minimum.complete);
 $('voiceMinimumStatus').textContent=t(minimum.complete?minimum.models.length?'minimumMissing':'minimumReady':'minimumUnavailable');
 for(const m of models.filter(x=>(!l||l==='auto'||l===x.lang)&&(g==='auto'||!g||Object.values(x.genders||{}).includes(g))&&(x.name+' '+x.modelId+' '+Object.keys(x.speakers).join(' ')).toLowerCase().includes(q))){
  const card=node('article','panel model-card'),head=node('div','row'),title=node('div','title grow',m.name),chip=node('span','chip',m.bundled?t('bundled'):m.installed?t('installed'):t('notInstalled'));head.append(title,chip);
  card.append(head,node('p','',languages[m.lang]+' · '+m.engine+' '+m.quality+' · '+m.rate+' Hz · '+(m.size/1e6).toFixed(1)+' '+t('bytes')));
  const voice=document.createElement('select');voice.setAttribute('aria-label',t('voice'));for(const [n,id] of Object.entries(m.speakers))if(g==='auto'||!g||m.genders?.[n]===g)opt(voice,String(id),n+(m.genders?.[n]?' · '+t(m.genders[n]):''));card.append(voice);if(m.recommended)card.append(node('p','mini',t('recommended')));if(m.frontend)card.append(node('p','mini',t('kokoroRU')));
  const info=document.createElement('details'),summary=node('summary','',t('modelDetails')),pre=node('pre','',m.modelId+'\n'+m.license+'\nSHA-256: '+m.files['voice.onnx'].sha256+'\n'+(m.revision||'Bundle content hash'));
  if(m.source){const a=node('a','','Source / MODEL_CARD');a.href=m.source;a.target='_blank';a.rel='noreferrer';info.append(summary,pre,a);}else info.append(summary,pre);card.append(info);
  const actions=node('div','card-actions');
  if(m.sampleFiles)actions.append(button(t('sample'),async()=>{sampleAudio?.pause();const f=m.sampleFiles[voice.value];if(!f)throw Error(t('unavailable'));sampleAudio=$('samplePlayer');sampleAudio.hidden=false;sampleAudio.src=chrome.runtime.getURL('previews/'+f);const pause=send('PAUSE'),play=sampleAudio.play();try{await Promise.all([pause,play]);}catch(e){sampleAudio.pause();throw e;}}));
  if(m.installed){actions.append(button(t('use'),()=>installed(m,+voice.value),true),button(t('preview'),async()=>{const cfg={...config,engine:'piper',lang:m.lang,voices:{...config.voices,[m.lang]:m.id},speakers:{...config.speakers,[m.lang]:+voice.value}};sampleAudio?.pause();await send('START',{text:examples[m.lang],config:cfg});status(t('playing'));}));if(!m.bundled)actions.append(button(t('remove'),async()=>{if(!confirm(t('remove')+' '+m.name+'?'))return;await send('STOP');await deleteModel(m.id);if(config.voices[m.lang]===m.id)await save({voices:{...config.voices,[m.lang]:m.lang},speakers:{...config.speakers,[m.lang]:0}});await reloadModels();await fillGeneral();renderModels();}));}
  else if(m.urls)actions.append(button(t('download'),()=>prepareInstall([m]),true));else actions.append(node('span','mini',t('unavailable')));
  for(const b of actions.querySelectorAll('button'))b.disabled=working;card.append(actions);output.append(card);
 }
}
async function fillGeneral(){fillLang($('lang'));$('lang').value=config.lang;fillLang($('fallback'),false);$('fallback').value=config.fallback;fillLang($('ui'));$('ui').value=config.ui;fillVoices($('voice'),config.lang);$('engine').value=config.engine;
 $('systemRow').hidden=config.engine!=='system';if(config.engine==='system'){const r=await send('SYSTEM_VOICES');$('systemVoice').replaceChildren();opt($('systemVoice'),'',t('auto'));for(const v of r.voices.filter(x=>x.local||config.systemRemote))opt($('systemVoice'),v.id,v.name+(v.local?' · local':' · online'));$('systemVoice').value=config.systemVoice;}}
async function renderStorage(){
 try{
  const {usage,quota}=await navigator.storage.estimate();
  const lang=document.documentElement.lang;
  const used=new Intl.NumberFormat(lang,{minimumFractionDigits:2,maximumFractionDigits:2}).format((usage||0)/1e6);
  const limit=new Intl.NumberFormat(lang,{maximumFractionDigits:0}).format((quota||0)/1e6);
  $('storage').textContent=`${t('storage')}: ${used} ${t('storageUnit')} / ${limit} ${t('storageUnit')}`;
 }catch{ $('storage').textContent=`${t('storage')}: ${t('unavailable')}`; }
}
function tab(id){if(id!=='models')sampleAudio?.pause();if(!['general','models','appearance','privacy'].includes(id))id='general';for(const x of ['general','models','appearance','privacy'])$(x).hidden=x!==id;for(const b of document.querySelectorAll('[data-tab]'))b.classList.toggle('active',b.dataset.tab===id);history.replaceState(null,'','#'+id);if(id==='models')renderModels();if(id==='privacy')void renderStorage();}
await act(async()=>{
 await init();
 confirmation=bindDownloadConfirmation({dialog:$('downloadDialog'),summary:$('downloadPlan'),accept:$('downloadAccept'),cancel:$('downloadDismiss'),permissions:chrome.permissions,install:installSet,onBusy:downloadStatus,onError:showInstallError,denied:()=>t('downloadDenied')});
 await fillGeneral();fillLang($('modelLang'),false);fillLang($('filter'));$('filter').options[0].textContent=t('all');$('search').oninput=renderModels;$('filter').onchange=renderModels;$('genderFilter').onchange=renderModels;
 for(const el of document.querySelectorAll('[data-tab]'))el.onclick=()=>tab(el.dataset.tab);tab(location.hash.slice(1));
 for(const id of ['lang','fallback','engine','ui','theme','highlight','color','systemVoice']){$(id).value=config[id];$(id).onchange=()=>act(async()=>{await save({[id]:$(id).value});await fillGeneral();renderModels();});}
 $('voice').onchange=()=>act(()=>chooseVoice($('voice').value));
 for(const id of ['scroll','floating','shortcutsEnabled','systemRemote']){$(id).checked=config[id];$(id).onchange=()=>act(async()=>{if(id==='systemRemote'&&$(id).checked&&!confirm(t('remote')+'\n'+t('confirm'))){$(id).checked=false;return;}await save({[id]:$(id).checked});if(id==='systemRemote')await fillGeneral();});}
 for(const id of ['speed','volume','opacity','playerOpacity']){$(id).value=config[id];const update=()=>{if($(id+'Val'))$(id+'Val').textContent=id==='speed'?(+$(id).value).toFixed(1)+'×':Math.round(+$(id).value*100)+'%';};update();$(id).oninput=update;$(id).onchange=()=>act(()=>save({[id]:+$(id).value}));}
 $('shortcuts').onclick=()=>chrome.tabs.create({url:'chrome://extensions/shortcuts'});
 $('cache').onclick=()=>act(async()=>{await send('CLEAR');await clearPartialDownloads();status(t('ready'));});$('clearHistory').onclick=()=>act(async()=>{await send('STOP');status(t('ready'));});
 $('reset').onclick=()=>act(async()=>{if(confirm(t('confirm'))){await save(defaults);location.reload();}});
 $('diag').onclick=()=>act(async()=>{const {state}=await send('DIAG'),storage=await navigator.storage.estimate();const safe={version:chrome.runtime.getManifest().version,runtime:{ort:'1.31.1',espeak:'1.0.2',provider:'wasm',threads:1},state:{status:state.status,engine:state.engine,provider:state.provider,model:state.model,speaker:state.speaker,total:state.total,index:state.index,firstAudioMs:state.firstAudioMs,metrics:state.metrics?{ms:state.metrics.ms,loadMs:state.metrics.loadMs,rtf:state.metrics.rtf,peak:state.metrics.peak}:null,errorCode:state.error?String(state.error).split(':')[0].slice(0,30):null},storage,models:models.map(m=>({id:m.id,installed:m.installed,size:m.size}))};download(new Blob([JSON.stringify(safe,null,2)],{type:'application/json'}),'chytets-diagnostics.json');});
 $('configExport').onclick=()=>download(new Blob([JSON.stringify(config,null,2)],{type:'application/json'}),'chytets-settings.json');$('configImport').onclick=()=>$('configFile').click();$('configFile').onchange=()=>act(async()=>{const file=$('configFile').files[0];if(file.size>100000)throw Error('Settings file exceeds 100 KB');await save(JSON.parse(await file.text()));location.reload();});
 $('cancel').onclick=()=>{controller?.abort();probe?.close();};$('add').onclick=()=>act(async()=>{const onnx=$('onnx').files[0],json=$('json').files[0];if(!onnx||!json)throw Error(t('modelWarning'));if(working)return;setWorking(true);try{status(t('working'));const m=await importModel(onnx,json,$('modelName').value,$('modelLang').value);if(models.some(x=>x.id===m.id&&x.installed))throw Error('Identical model already installed');await testInstall(m);await reloadModels();await fillGeneral();status(t('installed'));}finally{setWorking(false);}});
});
