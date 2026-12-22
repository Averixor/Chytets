import {validateConfig} from './engine.js';
import {validateKokoroConfig} from './kokoro.js';
const modelConfig=(meta,config)=>meta.engine==='kokoro'?validateKokoroConfig(config):validateConfig(config);
const repos=new Set(['rhasspy/piper-voices','onnx-community/Kokoro-82M-v1.0-ONNX','zaakirio/kokoro-ru']);
const catalogURL=new URL('./catalog.json',import.meta.url);
export const catalog=async()=>{const r=await fetch(catalogURL);if(!r.ok)throw Error('CATALOG: missing catalog');return r.json();};
export const sha256=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
let opening;
function db(){return opening??=new Promise((res,rej)=>{const r=indexedDB.open('chytets-models-v1',3);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('partials'))d.createObjectStore('partials');if(!d.objectStoreNames.contains('models'))d.createObjectStore('models',{keyPath:'id'});if(!d.objectStoreNames.contains('metadata')){const meta=d.createObjectStore('metadata',{keyPath:'id'});const old=r.transaction.objectStore('models').openCursor();old.onsuccess=()=>{const c=old.result;if(c){meta.put({id:c.value.id,meta:c.value.meta,pending:c.value.pending===true});c.continue();}};}};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
async function op(store,mode,fn){const d=await db();return new Promise((res,rej)=>{const t=d.transaction(store,mode),r=fn(t.objectStore(store));t.oncomplete=()=>res(r.result);t.onabort=t.onerror=()=>rej(t.error||r.error);});}
async function write(fn){const d=await db();return new Promise((res,rej)=>{const tx=d.transaction(['models','metadata'],'readwrite');fn(tx.objectStore('models'),tx.objectStore('metadata'));tx.oncomplete=()=>res();tx.onabort=tx.onerror=()=>rej(tx.error);});}
export const getModel=id=>op('models','readonly',s=>s.get(id));
export const storeModel=m=>write((a,b)=>{a.put(m);b.put({id:m.id,meta:m.meta,pending:m.pending===true});});
export const deleteModel=id=>write((a,b)=>{a.delete(id);b.delete(id);});
export const clearModels=()=>write((a,b)=>{a.clear();b.clear();});
export const modelKeys=()=>op('metadata','readonly',s=>s.getAllKeys());
export const clearPartialDownloads=()=>op('partials','readwrite',s=>s.clear());
export async function installedCatalog(){
 const list=await catalog(),stored=await op('metadata','readonly',s=>s.getAll()),out=[];
 for(const m of list)out.push({...m,installed:m.bundled||stored.some(x=>x.id===m.id&&!x.pending)});
 for(const m of stored.filter(x=>!x.pending&&!list.some(y=>y.id===x.id)))out.push({...m.meta,installed:true});return out;
}
export async function checked(buffer,file,label){if(!(buffer instanceof ArrayBuffer)||!file||buffer.byteLength!==file.size||await sha256(buffer)!==file.sha256)throw Error('MODEL_HASH: '+label+' checksum or size mismatch');return buffer;}
export async function loadModel(id){
 const meta=(await catalog()).find(x=>x.id===id);
 if(meta?.bundled){
  const read=async name=>{const r=await fetch(new URL('./model/'+id+'/'+name,import.meta.url));if(!r.ok)throw Error('MODEL_FILE: '+name);return checked(await r.arrayBuffer(),meta.files[name],name);};
  const [config,bytes]=await Promise.all([read('voice.json'),read('voice.onnx')]);const extras=Object.fromEntries(await Promise.all((meta.voiceFiles||[]).map(async n=>[n,await read(n)])));return {meta,cfg:modelConfig(meta,JSON.parse(new TextDecoder().decode(config))),bytes,extras};
 }
 const m=await getModel(id);if(!m)throw Error('MODEL_MISSING: install a voice in Settings');
 await checked(m.bytes,m.meta.files['voice.onnx'],'ONNX');
 const config=new TextEncoder().encode(m.config);
 await checked(config.buffer,m.meta.files['voice.json'],'JSON');const extras={};for(const n of m.meta.voiceFiles||[])extras[n]=await checked(m.extras?.[n],m.meta.files[n],n);return {meta:m.meta,cfg:modelConfig(m.meta,JSON.parse(m.config)),bytes:m.bytes,extras};
}
export async function importModel(onnx,json,name,lang){
 if(onnx.size>500e6||json.size>2e6)throw Error('MODEL_SIZE: maximum individual model 500 MB; JSON 2 MB');
 const [bytes,config]=await Promise.all([onnx.arrayBuffer(),json.text()]),cfg=validateConfig(JSON.parse(config));
 if(cfg.language?.family&&cfg.language.family!==lang)throw Error('MODEL_LANGUAGE: selected language does not match config');
 const hash=await sha256(bytes),id='local-'+hash.slice(0,32),configBytes=new TextEncoder().encode(config).buffer;
 const speakers=Object.keys(cfg.speaker_id_map||{}).length?cfg.speaker_id_map:Object.fromEntries(Array.from({length:cfg.num_speakers},(_,i)=>['Speaker '+i,i]));
 return {id,bytes,config,meta:{id,modelId:id,name:name.trim()||onnx.name,lang,engine:'piper',quality:cfg.audio.quality||'custom',rate:cfg.audio.sample_rate,speakers,phonemeType:cfg.phoneme_type,size:bytes.byteLength+configBytes.byteLength,license:'User-supplied; verify upstream rights',files:{'voice.onnx':{sha256:hash,size:bytes.byteLength},'voice.json':{sha256:await sha256(configBytes),size:configBytes.byteLength}},bundled:false}};
}
export async function downloadModel(meta,{signal,onProgress}={}){
 if(meta.bundled||!meta.urls||!meta.revision)throw Error('MODEL_URL: unavailable download');
 let done=0;
 async function download(name){
  const url=new URL(meta.urls[name]),repo=meta.repo||'rhasspy/piper-voices';if(!repos.has(repo)||! /^[a-f0-9]{40}$/.test(meta.revision)||url.origin!=='https://huggingface.co'||!url.pathname.startsWith('/'+repo+'/resolve/'+meta.revision+'/'))throw Error('MODEL_URL: not allowlisted');
  const key=meta.id+':'+name+':'+meta.files[name].sha256,expected=meta.files[name].size;
  const data=new Uint8Array(expected);let offset=0;
  const existing=await op('partials','readonly',s=>s.get(key));
  if(existing instanceof ArrayBuffer&&existing.byteLength<expected){data.set(new Uint8Array(existing));offset=existing.byteLength;}
  try{
   let r=await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer',headers:offset?{Range:'bytes='+offset+'-'}:{}});
   if(offset&&(r.status!==206||!r.headers.get('Content-Range')?.startsWith('bytes '+offset+'-'))){await r.body?.cancel();offset=0;await op('partials','readwrite',s=>s.delete(key));r=await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer'});}
   if(!r.ok||!r.body)throw Error('MODEL_DOWNLOAD: HTTP '+r.status);
   onProgress?.(done+offset,meta.size);const reader=r.body.getReader();
   try{while(true){const {done:end,value}=await reader.read();if(end)break;if(offset+value.length>data.length)throw Error('MODEL_SIZE: oversized response');data.set(value,offset);offset+=value.length;onProgress?.(done+offset,meta.size);}}
   finally{reader.releaseLock();}
   if(offset!==expected)throw Error('MODEL_SIZE: incomplete download');
   const result=await checked(data.buffer,meta.files[name],name);await op('partials','readwrite',s=>s.delete(key));done+=offset;return result;
  }catch(e){if(offset>0&&offset<expected&&name==='voice.onnx')await op('partials','readwrite',s=>s.put(data.slice(0,offset).buffer,key));else await op('partials','readwrite',s=>s.delete(key));throw e;}
 }
 const config=new TextDecoder().decode(await download('voice.json'));modelConfig(meta,JSON.parse(config));await download('MODEL_CARD');const extras={};for(const n of Object.keys(meta.files).filter(n=>!['voice.json','MODEL_CARD','voice.onnx'].includes(n))){const data=await download(n);if(meta.voiceFiles?.includes(n))extras[n]=data;}const bytes=await download('voice.onnx');return {id:meta.id,bytes,config,meta,extras};
}
