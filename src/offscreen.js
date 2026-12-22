import {message,validateMessage,settings,segmentText,languageFor,target,audioBlob,clamp} from './core.js';
import {SynthClient} from './client.js';
const audio=new Audio();audio.preload='auto';audio.preservesPitch=true;
const idle=()=>({status:'idle',sessionId:null,index:0,total:0,paragraph:0,tabId:null,elapsed:0,duration:0,estimate:0,engine:'piper',provider:'wasm',speed:1,volume:1,mute:false,model:null,speaker:0,generated:0,error:null,metrics:null});
let state=idle(),config=settings({}),text='',segments=[],remaining=[],client=null,epoch=0,url=null,paused=false,busy=false,cache=new Map(),activeIndex=-1,jobIndex=-1,startedAt=0,voice=null,pendingOffset=0;
const MAX_CACHE=32*1024*1024;
const terminal=()=>['idle','stopped','completed','error'].includes(state.status);
const snapshot=()=>({...state,elapsed:config.engine==='piper'&&activeIndex===state.index&&Number.isFinite(audio.currentTime)?audio.currentTime:0,duration:config.engine==='piper'&&activeIndex===state.index&&Number.isFinite(audio.duration)?audio.duration:state.duration,generated:cache.size});
async function send(cmd,data){try{return await chrome.runtime.sendMessage(message('bg',cmd,data));}catch{}}
function emit(){send('EVENT',{state:snapshot()});}
function checkpoint(full=false){if(state.sessionId)send('CHECKPOINT',{...(full?{text}:{}),config,state:snapshot()});}
function update(status,extra={}){Object.assign(state,{status},extra);emit();}
function closeAudio(){audio.pause();audio.removeAttribute('src');audio.load();if(url)URL.revokeObjectURL(url);url=null;activeIndex=-1;voice=null;try{speechSynthesis.cancel();}catch{}}
// An idle worker keeps its loaded model; a busy one is terminated to abort inference.
function cancel({clear=true,keepIdle=false}={}){epoch++;if(!keepIdle||busy){client?.close();client=null;}busy=false;jobIndex=-1;closeAudio();if(clear)cache.clear();}
function finalize(status,error=null){cancel();paused=false;update(status,{error,elapsed:0,duration:0});if(status==='completed'){checkpoint();return;}text='';segments=[];send('CHECKPOINT',{clear:true,sessionId:state.sessionId});}
function stop(){finalize('stopped');}
function failure(e,token=epoch){if(token!==epoch)return;finalize('error',e?.message||String(e));}
function setPosition(i){state.index=i;state.paragraph=segments[i]?.paragraph??0;state.elapsed=state.duration=0;state.estimate=(remaining[i]||0)/15/config.speed;state.error=null;checkpoint();}
function prune(){let bytes=[...cache.values()].reduce((n,x)=>n+x.pcm.byteLength,0);for(const [i,v] of cache){if(bytes<=MAX_CACHE)break;if(i>=state.index-1&&i<=state.index+2)continue;cache.delete(i);bytes-=v.pcm.byteLength;}}
function configureAudio(){audio.playbackRate=config.speed;audio.volume=config.mute?0:config.volume;Object.assign(state,{speed:config.speed,volume:config.volume,mute:config.mute});}
async function playAudio(i,offset=0){
 const token=epoch;if(paused||i!==state.index||terminal())return;
 const r=cache.get(i);if(!r&&activeIndex!==i)return;
 if(activeIndex!==i){closeAudio();url=URL.createObjectURL(audioBlob(r.pcm,r.rate));activeIndex=i;audio.src=url;configureAudio();state.duration=r.pcm.length/r.rate;state.model=r.id;state.speaker=r.speaker;}
 if(offset>0)try{audio.currentTime=Math.min(state.duration,offset);}catch{}
 try{await audio.play();if(token!==epoch||paused)return;update('playing',{firstAudioMs:state.firstAudioMs??Math.round(performance.now()-startedAt)});checkpoint();}catch(e){if(token===epoch&&!paused){paused=true;update('paused',{error:'PLAYBACK: '+e.message+'; press Resume'});checkpoint();}}
}
audio.onended=()=>{if(!terminal()&&!paused&&activeIndex===state.index)advance();};
audio.onerror=()=>{if(url&&!terminal())failure(new Error('PLAYBACK: audio decoding failed'));};
function advance(){if(state.index+1>=segments.length){finalize('completed');return;}closeAudio();setPosition(state.index+1);pump();}
function availableVoices(){const ss=globalThis.speechSynthesis;if(!ss)return Promise.resolve([]);const current=ss.getVoices();if(current.length)return Promise.resolve(current);return new Promise(res=>{const finish=()=>{ss.removeEventListener('voiceschanged',finish);clearTimeout(timer);res(ss.getVoices());};const timer=setTimeout(finish,1500);ss.addEventListener('voiceschanged',finish,{once:true});});}
async function systemPlay(){
 if(paused||terminal()||busy)return;busy=true;const token=epoch,i=state.index,l=languageFor(segments[i].text,config),lang={uk:'uk-UA',ru:'ru-RU',en:'en-US'}[l];
 const voices=await availableVoices();if(token!==epoch)return;busy=false;if(paused)return;const avail=voices.filter(v=>v.lang.toLowerCase().startsWith(l)&& (v.localService||config.systemRemote));
 const chosen=avail.find(v=>v.voiceURI===config.systemVoice)||avail[0];
 if(!chosen){failure(new Error('SYSTEM_VOICE: no allowed voice for '+lang));return;}
 voice=new SpeechSynthesisUtterance(segments[i].text);voice.voice=chosen;voice.lang=chosen.lang;voice.rate=config.speed;voice.volume=config.mute?0:config.volume;
 voice.onstart=()=>{if(token===epoch&&!paused)update('playing',{model:chosen.name,provider:chosen.localService?'system-local':'system-remote'});};
 voice.onend=()=>{if(token===epoch&&!paused)advance();};
 voice.onerror=e=>{if(token===epoch&&e.error!=='canceled'&&e.error!=='interrupted')failure(new Error('SYSTEM: '+e.error));};
 update('buffering');speechSynthesis.speak(voice);
}
function pump(){
 if(terminal()||paused)return;if(config.engine==='system'){if(!voice)systemPlay();return;}
 const i=state.index;
 if(cache.has(i)&&activeIndex!==i){const offset=pendingOffset;pendingOffset=0;void playAudio(i,offset);}
 else if(activeIndex!==i&&!cache.has(i))update(busy?'buffering':(client?'generating':'loading-model'));
 if(busy)return;
 let next=-1;for(let j=i;j<Math.min(segments.length,i+3);j++)if(!cache.has(j)){next=j;break;}
 if(next<0)return;
 if(!client?.worker)client=new SynthClient();busy=true;jobIndex=next;const token=epoch;
 const lang=languageFor(segments[next].text,config),{id,speaker}=target(config,lang);
 client.synth(id,segments[next].text,speaker).then(r=>{
  if(token!==epoch)return;busy=false;jobIndex=-1;cache.set(next,{...r,id,speaker});state.metrics={ms:Math.round(r.ms),loadMs:Math.round(r.loadMs),rtf:+r.rtf.toFixed(3),peak:r.peak,skipped:r.skipped};prune();emit();pump();
 }).catch(e=>failure(e,token));
}
function begin(data){
 if(typeof data.text!=='string'||!data.text.trim())throw Error('NO_TEXT: no readable text');
 const nextSegments=segmentText(data.text);if(!nextSegments.length)throw Error('NO_TEXT: no readable sentences');
 cancel();text=data.text;segments=nextSegments;remaining=new Array(segments.length);for(let i=segments.length-1,sum=0;i>=0;i--)remaining[i]=sum+=segments[i].text.length;config=settings(data.config);paused=data.restore===true;pendingOffset=paused?clamp(data.state?.elapsed,0,180,0):0;startedAt=performance.now();
 state={...idle(),sessionId:typeof data.sessionId==='string'?data.sessionId:crypto.randomUUID(),status:paused?'paused':'loading-model',tabId:Number.isInteger(data.tabId)?data.tabId:null,total:segments.length,engine:config.engine,provider:config.engine==='system'?'system':'wasm'};
 configureAudio();setPosition(Math.floor(clamp(data.index,0,segments.length-1,0)));emit();checkpoint(true);if(!paused)pump();
}
function pause(){if(terminal()||paused)return;paused=true;audio.pause();try{speechSynthesis.pause();}catch{}update('paused');checkpoint();}
function resume(){if(terminal()||!paused)return;paused=false;state.error=null;if(config.engine==='system'&&voice){speechSynthesis.resume();update('playing');}else if(activeIndex===state.index&&url){void playAudio(state.index,audio.currentTime);}else pump();checkpoint();}
function seek(index){if(terminal())return;pendingOffset=0;const i=Math.floor(clamp(index,0,segments.length-1,state.index));cancel({clear:false,keepIdle:true});setPosition(i);prune();update(paused?'paused':'buffering');if(!paused)pump();}
function paragraph(dir){if(terminal())return;const p=segments[state.index].paragraph+dir;let i=segments.findIndex(s=>s.paragraph===p);if(i<0)i=dir<0?0:segments.length-1;seek(i);}
function change(next){
 const old=config;config=settings({...config,...next});configureAudio();
 const resynth=old.lang!==config.lang||old.fallback!==config.fallback||old.engine!==config.engine||old.systemVoice!==config.systemVoice||old.systemRemote!==config.systemRemote||JSON.stringify(old.voices)!==JSON.stringify(config.voices)||JSON.stringify(old.speakers)!==JSON.stringify(config.speakers);
 state.engine=config.engine;
 if(!terminal()&&(resynth||(config.engine==='system'&&(old.speed!==config.speed||old.volume!==config.volume||old.mute!==config.mute)))){cancel();update(paused?'paused':'buffering');if(!paused)pump();}
 emit();if(!terminal())checkpoint();
}
setInterval(()=>{if(!terminal()&&state.status==='playing')emit();},500);
chrome.runtime.onMessage.addListener((m,s,respond)=>{
 if(s.id!==chrome.runtime.id||!validateMessage(m,'off')||s.tab||s.url&&!s.url.startsWith(chrome.runtime.getURL('')))return;
 try{const d=m.data;switch(m.cmd){
 case 'START':begin(d);break;case 'STOP':stop();break;case 'PAUSE':pause();break;case 'RESUME':resume();break;case 'TOGGLE':paused?resume():pause();break;
 case 'STEP':seek(state.index+(d.dir===-1?-1:1));break;case 'PARAGRAPH':paragraph(d.dir===-1?-1:1);break;
 case 'SEEK':if(typeof d.seconds==='number'&&activeIndex===state.index&&Number.isFinite(audio.duration))audio.currentTime=clamp(d.seconds,0,audio.duration,0);else seek(d.index);break;
 case 'CONFIG':change(d.config);break;case 'CLEAR':for(const i of cache.keys())if(i!==activeIndex)cache.delete(i);break;
 case 'EXPORT':respond({ok:true,text,config,state:snapshot()});return;
 case 'SYSTEM_VOICES':availableVoices().then(voices=>respond({ok:true,voices:voices.map(v=>({id:v.voiceURI,name:v.name,lang:v.lang,local:v.localService}))}));return true;
 case 'STATE':case 'DIAG':break;default:throw Error('COMMAND: unsupported command');
 }respond({ok:true,state:snapshot()});
 }catch(e){respond({ok:false,error:e.message});}
});
