import {$,init,config,send,act,status,t,fillLang,fillVoices,download,readDocument} from './ui.js';
import {segmentText,languageFor,target,pcm16,resample,wavHeader,settings} from './core.js';
import {SynthClient} from './client.js';
let client,blob,exportConfig;
await act(async()=>{await init();exportConfig=config;try{const r=await send('EXPORT');$('text').value=r.text;exportConfig=settings(r.config);}catch{}fillLang($('lang'));$('lang').value=exportConfig.lang;fillVoices($('voice'),exportConfig.lang);
 $('lang').onchange=()=>fillVoices($('voice'),$('lang').value);$('import').onclick=()=>$('file').click();$('file').onchange=()=>act(async()=>{$('text').value=await readDocument($('file').files[0]);});
 $('cancel').onclick=()=>client?.close();$('download').onclick=()=>{if(blob)download(blob,'chytets-'+new Date().toISOString().slice(0,10)+'.wav');};
 $('start').onclick=()=>act(async()=>{
  if(client)return;const parts=segmentText($('text').value);if(!parts.length)throw Error(t('noText'));
  let cfg=settings({...exportConfig,lang:$('lang').value,engine:'piper'});if($('voice').value){const [l,id,speaker]=JSON.parse($('voice').value);cfg=settings({...cfg,voices:{...cfg.voices,[l]:id},speakers:{...cfg.speakers,[l]:speaker}});}
  // Pause active reading while generating another full session.
  await send('PAUSE');client=new SynthClient();blob=null;$('start').disabled=true;$('cancel').disabled=false;$('download').disabled=true;$('progress').value=0;
  const rate=24000,pieces=[];let count=0;const maxSamples=Math.floor((0xffffffff-36)/2);
  try{for(let i=0;i<parts.length;i++){const l=languageFor(parts[i].text,cfg),{id,speaker}=target(cfg,l);const r=await client.synth(id,parts[i].text,speaker),p=pcm16(resample(r.pcm,r.rate,rate));
    if(count+p.length>maxSamples)throw Error('WAV exceeds RIFF 4 GB technical limit. Split the document.');
    pieces.push(new Blob([p]));count+=p.length;if(i+1<parts.length){const pause=new Int16Array(Math.round(rate*(parts[i].paragraph===parts[i+1].paragraph ? .1 : .25)));pieces.push(new Blob([pause]));count+=pause.length;}
    $('progress').value=(i+1)/parts.length*100;$('position').textContent=(i+1)+' / '+parts.length+' · '+(count/rate).toFixed(1)+' s';
   }blob=new Blob([wavHeader(rate,count),...pieces],{type:'audio/wav'});$('download').disabled=false;status(t('exportDone'));
  }finally{client?.close();client=null;$('start').disabled=false;$('cancel').disabled=true;}
 });
});
window.addEventListener('pagehide',()=>client?.close());
