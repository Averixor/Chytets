export class SynthClient{
 constructor(){this.pending=new Map(); this.worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
 this.worker.onmessage=({data})=>{const job=this.pending.get(data.job);if(!job)return;this.pending.delete(data.job);clearTimeout(job.timer);data.ok?job.resolve(data):job.reject(new Error(data.error));};
 this.worker.onerror=e=>this.close(new Error('WORKER: '+e.message));this.worker.onmessageerror=()=>this.close(new Error('WORKER: invalid response'));}
 synth(id,text,speaker=0){return new Promise((resolve,reject)=>{if(!this.worker)return reject(new Error('Worker closed'));const job=crypto.randomUUID(),timer=setTimeout(()=>this.close(new Error('WORKER_TIMEOUT: generation exceeded 180 seconds')),180000);this.pending.set(job,{resolve,reject,timer});this.worker.postMessage({cmd:'synth',id,text,speaker,job});});}
 close(error=new DOMException('Cancelled','AbortError')){this.worker?.terminate();this.worker=null;for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(error);}this.pending.clear();}
}
