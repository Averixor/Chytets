import * as ort from './ort/ort.wasm.min.mjs';
import create from './espeak/espeak-ng.js';
import {synth,validateSession} from './engine.js';
import {synthKokoro,validateKokoroSession} from './kokoro.js';
import {loadModel} from './models.js';
ort.env.wasm.numThreads=1;
ort.env.wasm.proxy=false;
ort.env.wasm.wasmPaths=new URL('./ort/',import.meta.url).href;
const opts={locateFile:f=>new URL('./espeak/'+f,import.meta.url).href};
let session,active,cfg,meta,extras,chain=Promise.resolve();
async function run(m){
 if(m.cmd==='release'){await session?.release();session=active=cfg=meta=extras=null;return {released:true};}
 if(m.cmd!=='synth'||typeof m.id!=='string'||typeof m.text!=='string'||m.text.length>4000)throw Error('WORKER_REQUEST: invalid synthesis request');
 let loadMs=0;
 if(active!==m.id||!session){await session?.release();session=active=cfg=meta=extras=null;const start=performance.now();const model=await loadModel(m.id);cfg=model.cfg;meta=model.meta;extras=model.extras;session=await ort.InferenceSession.create(new Uint8Array(model.bytes),{executionProviders:['wasm'],graphOptimizationLevel:'all'});if(meta.engine==='kokoro')validateKokoroSession(session);else validateSession(session,cfg);active=m.id;loadMs=performance.now()-start;}
 const start=performance.now(),r=await (meta.engine==='kokoro'?synthKokoro(ort,session,cfg,meta,extras,m.text,{speaker:m.speaker,create,opts}):synth(ort,session,cfg,m.text,{speaker:m.speaker,create,opts})),ms=performance.now()-start;
 return {...r,ms,loadMs,rtf:ms/1000/(r.pcm.length/r.rate),provider:'wasm'};
}
self.onmessage=({data:m})=>{chain=chain.then(async()=>{try{const r=await run(m);self.postMessage({job:m.job,ok:true,...r},r.pcm?[r.pcm.buffer]:[]);}catch(e){self.postMessage({job:m?.job,ok:false,error:e instanceof Error?e.message:String(e)});}});};
