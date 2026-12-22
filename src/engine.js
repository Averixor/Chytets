import {normalize} from './normalization.js';
export function validateConfig(c){
 if(!c||!['text','espeak'].includes(c.phoneme_type)||!Number.isInteger(c.audio?.sample_rate)||c.audio.sample_rate<8000||c.audio.sample_rate>96000)throw Error('MODEL_CONFIG: unsupported phoneme type or sample rate');
 if(c.phoneme_type==='espeak'&&typeof c.espeak?.voice!=='string')throw Error('MODEL_CONFIG: missing eSpeak language');
 if(!Number.isInteger(c.num_symbols)||c.num_symbols<4||c.num_symbols>100000)throw Error('MODEL_CONFIG: invalid symbol count');
 if(!Number.isInteger(c.num_speakers)||c.num_speakers<1||c.num_speakers>10000)throw Error('MODEL_CONFIG: speaker count');
 const m=c.phoneme_id_map;if(!m||!['_','^','$'].every(k=>Array.isArray(m[k])&&m[k].length))throw Error('MODEL_CONFIG: missing special tokens');
 for(const [k,v] of Object.entries(m))if(!k||!Array.isArray(v)||!v.length||v.some(x=>!Number.isInteger(x)||x<0||x>=c.num_symbols))throw Error('MODEL_CONFIG: invalid token '+k);
 for(const k of ['noise_scale','length_scale','noise_w'])if(!Number.isFinite(c.inference?.[k])||c.inference[k]<0||c.inference[k]>10)throw Error('MODEL_CONFIG: invalid inference '+k);
 for(const id of Object.values(c.speaker_id_map||{}))if(!Number.isInteger(id)||id<0||id>=c.num_speakers)throw Error('MODEL_CONFIG: invalid speaker id');
 return c;
}
export async function phonemize(create,text,voice,opts={}){
 let out='';
 // Preserve punctuation and use a separate eSpeak instance for each lexical phrase.
 for(const part of text.split(/([,.;:!?]+)/)){
  if(/^[,.;:!?]+$/.test(part)){out=out.trimEnd()+part+' ';continue;}
  if(!/[\p{L}\p{N}]/u.test(part))continue;
  const m=await create({...opts,arguments:['-q','--ipa','-v',voice,'--phonout','o.txt',part.trim()]});
  out+=m.FS.readFile('o.txt',{encoding:'utf8'}).replace(/\([\w-]+\)/g,'').replace(/\s+/g,' ').trim()+' ';
 }
 return out.trim();
}
export function tokenIds(cfg,src){
 const map=cfg.phoneme_id_map, ids=[...map['^'],...map['_']],skipped=new Set();
 // Text model is trained with composed Ukrainian letters, IPA uses decomposed phonemes.
 const str=src.normalize(cfg.phoneme_type==='text'?'NFC':'NFD').replace(/\s+/g,' ');
 const expanded=Array.from(str).flatMap(ch=>cfg.phoneme_map?.[ch]||[ch]);
 for(const ch of expanded){if(map[ch])ids.push(...map[ch],...map['_']);else skipped.add(ch);}
 if(ids.length<=map['^'].length+map['_'].length)throw Error('NO_PHONEMES: text has no supported characters');
 ids.push(...map['$']);return {ids,skipped:[...skipped]};
}
export function validateSession(session,cfg){
 const expected=['input','input_lengths','scales'];if(cfg.num_speakers>1)expected.push('sid');
 if(!expected.every(n=>session.inputNames.includes(n))||session.inputNames.some(n=>!['input','input_lengths','scales','sid'].includes(n))||session.outputNames.length!==1)throw Error('MODEL_GRAPH: incompatible Piper signature: '+session.inputNames.join(', '));
 const types={input:['int64',2],input_lengths:['int64',1],scales:['float32',1],sid:['int64',1]};
 for(const meta of session.inputMetadata||[]){const e=types[meta.name];if(e&&meta.isTensor&&((meta.type&&meta.type!==e[0])||(meta.shape&&meta.shape.length!==e[1])))throw Error('MODEL_GRAPH: unexpected tensor '+meta.name);}
}
export async function synth(ort,session,cfg,text,{speaker=0,create,opts}={}){
 validateConfig(cfg);validateSession(session,cfg);
 if(!Number.isInteger(speaker)||speaker<0||speaker>=cfg.num_speakers)throw Error('MODEL_SPEAKER: invalid speaker '+speaker);
 const t=normalize(text,cfg);
 const src=cfg.phoneme_type==='text'?t.toLowerCase():await phonemize(create,t,cfg.espeak.voice,opts);
 const {ids,skipped}=tokenIds(cfg,src);
 const i=cfg.inference;
 const feed={input:new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]),input_lengths:new ort.Tensor('int64',BigInt64Array.of(BigInt(ids.length)),[1]),scales:new ort.Tensor('float32',Float32Array.of(i.noise_scale,i.length_scale,i.noise_w),[3])};
 if(session.inputNames.includes('sid'))feed.sid=new ort.Tensor('int64',BigInt64Array.of(BigInt(speaker)),[1]);
 let out;try{
  out=await session.run(feed);const tensor=out[session.outputNames[0]];
  if(tensor.type!=='float32')throw Error('MODEL_GRAPH: expected float32 PCM');
  const pcm=new Float32Array(tensor.data),rate=cfg.audio.sample_rate;
  let peak=0;for(const x of pcm){if(!Number.isFinite(x))throw Error('AUDIO_INVALID: non-finite PCM');peak=Math.max(peak,Math.abs(x));}
  if(pcm.length<rate*.02||pcm.length>rate*180||peak<.00001)throw Error('AUDIO_INVALID: empty, silent or oversized output');
  return {pcm,rate,skipped,peak};
 }finally{for(const v of Object.values(feed))v.dispose?.();for(const v of Object.values(out||{}))v.dispose?.();}
}
