import {$,t,init,config,save,send,act,status,fillLang,fillVoices,chooseVoice,bindControls,readDocument,examples,opt} from './ui.js';
async function refresh(){
 fillLang($('lang'));$('lang').value=config.lang;$('engine').value=config.engine;fillVoices($('voice'),config.lang);
 $('voiceRow').hidden=config.engine==='system';$('systemRow').hidden=config.engine!=='system';
 if(config.engine==='system'){const r=await send('SYSTEM_VOICES');$('systemVoice').replaceChildren();opt($('systemVoice'),'',t('auto'));for(const v of r.voices.filter(v=>(v.local||config.systemRemote)&&(config.lang==='auto'||v.lang.startsWith(config.lang))))opt($('systemVoice'),v.id,v.name+(v.local?' · local':' · online'));$('systemVoice').value=config.systemVoice;}
}
await act(async()=>{await init();await refresh();bindControls();
 $('engine').onchange=()=>act(async()=>{await save({engine:$('engine').value});await refresh();});
 $('lang').onchange=()=>act(async()=>{await save({lang:$('lang').value});await refresh();});$('voice').onchange=()=>act(()=>chooseVoice($('voice').value));$('systemVoice').onchange=()=>act(()=>save({systemVoice:$('systemVoice').value}));
 for(const mode of ['article','selection','page','from','answer'])$(mode).onclick=()=>act(async()=>{await send('READ',{mode});});
 $('read').onclick=()=>act(async()=>{if(!$('text').value.trim())throw Error(t('noText'));await send('START',{text:$('text').value,config});});
 $('options').onclick=() => chrome.runtime.openOptionsPage();$('models').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('options.html#models')});
 $('import').onclick=()=>$('file').click();$('file').onchange=()=>act(async()=>{status(t('working'));$('text').value=await readDocument($('file').files[0]);status('');});
 $('preview').onclick=()=>act(async()=>{const l=config.lang==='auto'?config.fallback:config.lang;await send('START',{text:examples[l],config:{...config,lang:l}});});
});
