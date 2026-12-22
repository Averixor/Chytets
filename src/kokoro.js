import {phonemize} from './engine.js';
import {normalize} from './normalization.js';
export function validateKokoroConfig(c){
 const vocab=c?.model?.vocab;
 if(!vocab||vocab['$']!==0||!Object.hasOwn(vocab,' ')||Object.values(vocab).some(x=>!Number.isInteger(x)||x<0||x>1000))throw Error('KOKORO_CONFIG: invalid vocabulary');
 return c;
}
export function validateKokoroSession(s){
 if(!['input_ids','style','speed'].every(x=>s.inputNames.includes(x))||s.inputNames.length!==3||!s.outputNames.length)throw Error('KOKORO_GRAPH: unsupported signature');
}
function reduceRussian(w){
 const chars=Array.from(w),vowels=chars.map((c,i)=>'aɑoeiuyʌəɪɐɛɨ'.includes(c)?i:-1).filter(i=>i>=0);
 if(!vowels.length)return w;
 const primary=chars.indexOf('ˈ'),stress=[];
 for(let i=0;i<chars.length;i++)if(chars[i]==='ˈ'||(chars[i]==='ˌ'&&(primary<0||i<primary))){const j=vowels.findIndex(x=>x>i);if(j>=0)stress.push(j);}
 if(!stress.length&&vowels.length===1)return w;
 for(let n=0;n<vowels.length;n++){const i=vowels[n];if(stress.includes(n)||!'aɑoʌə'.includes(chars[i]))continue;chars[i]=i>0&&'ʲj'.includes(chars[i-1])?'ɪ':stress.includes(n+1)||i===0?'ɐ':'ə';}
 return chars.filter((c,i)=>!(c==='ˌ'&&primary>=0&&i>primary)).join('');
}
export function normalizeIPA(ipa,lang){
 let t=ipa.replace(/t[͜͡]ʃ/g,'ʧ').replace(/d[͜͡]ʒ/g,'ʤ').replace(/t[͜͡]s/g,'ʦ').replace(/d[͜͡]z/g,'ʣ').replace(/[͜͡]/g,'').replace(/g/g,'ɡ');
 if(lang==='ru')return t.replace(/u"/g,'u').replace(/ɭ/g,'l').replace(/ɵ/g,'o').replace(/[ʑʐ]/g,'ʒ').replace(/ʧʲ/g,'ʧ').replace(/ɕ(?!ː)/g,'ɕː').split(' ').map(reduceRussian).join(' ');
 return t.replace(/ʲ/g,'j').replace(/r/g,'ɹ').replace(/x/g,'k').replace(/ɬ/g,'l').replace(/(?<=nˈaɪn)ti(?!ː)/g,'di');
}
export function tokenizeKokoro(cfg,ipa){
 const v=validateKokoroConfig(cfg).model.vocab,ids=[],skipped=new Set();
 for(const ch of ipa.trim()){if(Object.hasOwn(v,ch)&&v[ch]!==0)ids.push(v[ch]);else skipped.add(ch);}
 if(!ids.length)throw Error('NO_PHONEMES: text has no supported characters');return {ids,skipped:[...skipped]};
}
function chunks(text){
 const parts=[];let rest=text.trim();while(rest.length>120){let pos=rest.lastIndexOf(' ',120);if(pos<40)pos=120; if(/[\uD800-\uDBFF]/.test(rest[pos-1]))pos--;parts.push(rest.slice(0,pos).trim());rest=rest.slice(pos).trim();}if(rest)parts.push(rest);return parts;
}
export async function synthKokoro(ort,session,cfg,meta,extras,text,{speaker=0,create,opts}={}){
 validateKokoroSession(session);validateKokoroConfig(cfg);
 const file=meta.voiceFiles?.[speaker],buf=extras?.[file];if(!file||!buf||buf.byteLength%1024)throw Error('KOKORO_VOICE: invalid voicepack');
 const styles=new Float32Array(buf),pieces=[],skipped=new Set();let peak=0,amount=0;
 for(const part of chunks(normalize(text,{}))){
  const ipa=normalizeIPA(await phonemize(create,part,meta.lang==='ru'?'ru':'en-us',opts),meta.lang);
  const tokens=tokenizeKokoro(cfg,ipa);tokens.skipped.forEach(x=>skipped.add(x));
  if(tokens.ids.length>510||tokens.ids.length*256+256>styles.length)throw Error('KOKORO_LENGTH: input exceeds voicepack context');
  const nums=[0,...tokens.ids,0],style=styles.slice(tokens.ids.length*256,(tokens.ids.length+1)*256);
  const feed={input_ids:new ort.Tensor('int64',BigInt64Array.from(nums,BigInt),[1,nums.length]),style:new ort.Tensor('float32',style,[1,256]),speed:new ort.Tensor('float32',Float32Array.of(1),[1])};
  let out;try{out=await session.run(feed);const tensor=out.audio||out.waveform||out[session.outputNames[0]];
   if(tensor.type!=='float32')throw Error('KOKORO_GRAPH: invalid audio tensor');
   const pcm=new Float32Array(tensor.data);if(pcm.length<480||pcm.length>24000*180)throw Error('AUDIO_INVALID: empty or oversized output');
   for(const x of pcm){if(!Number.isFinite(x))throw Error('AUDIO_INVALID: non-finite PCM');peak=Math.max(peak,Math.abs(x));}pieces.push(pcm);amount+=pcm.length;
  }finally{for(const x of Object.values(feed))x.dispose?.();for(const x of Object.values(out||{}))x.dispose?.();}
 }
 if(peak<.00001)throw Error('AUDIO_INVALID: silent output');
 const pcm=new Float32Array(amount+Math.max(0,pieces.length-1)*1440);let offset=0;for(const p of pieces){pcm.set(p,offset);offset+=p.length+1440;}return {pcm,rate:24000,peak,skipped:[...skipped]};
}
