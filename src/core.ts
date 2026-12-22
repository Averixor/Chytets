export type Language = 'uk'|'ru'|'en';
export type Settings = {
  lang: 'auto'|Language; fallback: Language; voices: Record<Language,string>; speakers: Record<Language,number>;
  speed: number; volume: number; mute: boolean; theme: 'auto'|'light'|'dark'; ui: 'auto'|Language;
  highlight: 'sentence'|'paragraph'|'off'; color:string; opacity:number; scroll:boolean; floating:boolean;
  engine:'piper'|'system'; systemVoice:string; systemRemote:boolean; autoRead:boolean; shortcutsEnabled:boolean; playerOpacity:number;
};
export const defaults: Settings={lang:'auto',fallback:'uk',voices:{uk:'uk',ru:'ru',en:'en'},speakers:{uk:0,ru:0,en:0},speed:1,volume:1,mute:false,theme:'auto',ui:'auto',highlight:'sentence',color:'#f59e0b',opacity:.35,scroll:true,floating:true,engine:'piper',systemVoice:'',systemRemote:false,autoRead:false,shortcutsEnabled:false,playerOpacity:1};
const obj=(v:unknown):Record<string,unknown>=>v!==null && typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const choice=<T extends string>(x:unknown,list:readonly T[],fallback:T):T=>list.includes(x as T)?x as T:fallback;
export const clamp=(v:unknown,min:number,max:number,d:number):number=>typeof v==='number'&&Number.isFinite(v)?Math.max(min,Math.min(max,v)):d;
export function settings(input:unknown):Settings {
 const x=obj(input), v=obj(x.voices), s=obj(x.speakers);
 const lang=['uk','ru','en'] as const;
 const voices={...defaults.voices},speakers={...defaults.speakers};
 for(const l of lang){if(typeof v[l]==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(v[l] as string)) voices[l]=v[l] as string; speakers[l]=Math.floor(clamp(s[l],0,9999,0));}
 return {lang:choice(x.lang,['auto',...lang],'auto'),fallback:choice(x.fallback,lang,'uk'),voices,speakers,speed:clamp(x.speed,.5,3,1),volume:clamp(x.volume,0,1,1),mute:x.mute===true,theme:choice(x.theme,['auto','light','dark'],'auto'),ui:choice(x.ui,['auto',...lang],'auto'),highlight:choice(x.highlight,['sentence','paragraph','off'],'sentence'),color:typeof x.color==='string'&&/^#[a-f0-9]{6}$/i.test(x.color)?x.color:defaults.color,opacity:clamp(x.opacity,.05,.8,.35),scroll:x.scroll!==false,floating:x.floating!==false,engine:choice(x.engine,['piper','system'],'piper'),systemVoice:typeof x.systemVoice==='string'?x.systemVoice.slice(0,500):'',systemRemote:x.systemRemote===true,autoRead:false,shortcutsEnabled:x.shortcutsEnabled===true,playerOpacity:clamp(x.playerOpacity,.4,1,1)};
}
export type Segment={text:string; paragraph:number; start:number; end:number};
export function segmentText(input:string,limit=240):Segment[]{
 const out:Segment[]=[]; let index=0,paragraph=0;
 for(const line of input.split(/((?:\r?\n)+)/)){
   if(!/\S/.test(line)){index+=line.length;continue;}
   for(const {segment,index:at} of new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(line)){
     let pos=0;
     while(pos<segment.length){
       let cut=Math.min(segment.length,pos+limit);
       if(cut<segment.length){const space=segment.lastIndexOf(' ',cut); if(space>pos+limit/2)cut=space+1; else if(/[\ud800-\udbff]/.test(segment[cut-1])) cut--;}
       const raw=segment.slice(pos,cut), text=raw.trim(); const trim=raw.length-raw.trimStart().length;
       if(/[\p{L}\p{N}]/u.test(text))out.push({text,paragraph,start:index+at+pos+trim,end:index+at+pos+trim+text.length});
       pos=cut;
     }
   }
   index+=line.length;paragraph++;
 }
 return out;
}
export function detect(text:string,fallback:Language='uk'):Language{
 const s=text.toLowerCase();
 const latin=(s.match(/[a-z]/g)||[]).length,cyr=(s.match(/[а-яіїєґё]/g)||[]).length;
 if(latin>0 && latin>=cyr*1.4)return 'en'; if(!cyr)return fallback;
 let u=(s.match(/[іїєґ]/g)||[]).length*3,r=(s.match(/[ыэъё]/g)||[]).length*3;
 for(const w of s.split(/[^\p{L}]+/u)){
   if(['це','що','який','та','від','для','якщо','дуже','також','вже','його','або','вони','було','мені','будь','добрий','день'].includes(w))u++;
   if(['это','что','который','из','для','если','очень','также','уже','его','или','они','было','мне','здравствуйте','как','работает'].includes(w))r++;
 }
 return u>r?'uk':r>u?'ru':fallback==='en'?'uk':fallback;
}
export function languageFor(text:string,s:Settings):Language{return s.lang==='auto'?detect(text,s.fallback):s.lang;}
export function target(s:Settings,l:Language){return {id:s.voices[l],speaker:s.speakers[l]};}
export type Command='STATE'|'START'|'PAUSE'|'RESUME'|'TOGGLE'|'STOP'|'SEEK'|'STEP'|'PARAGRAPH'|'CONFIG'|'READ'|'SHOW'|'EXPORT'|'DIAG'|'CLEAR'|'EVENT'|'CHECKPOINT'|'SYSTEM_VOICES'|'HIDE'|'OPEN_OPTIONS'|'OPEN_EXPORT';
const commands:Command[]=['STATE','START','PAUSE','RESUME','TOGGLE','STOP','SEEK','STEP','PARAGRAPH','CONFIG','READ','SHOW','EXPORT','DIAG','CLEAR','EVENT','CHECKPOINT','SYSTEM_VOICES','HIDE','OPEN_OPTIONS','OPEN_EXPORT'];
export type Envelope={v:1;to:'bg'|'off'|'ui';cmd:Command;requestId:string;data:Record<string,unknown>};
export const message=(to:Envelope['to'],cmd:Command,data:Record<string,unknown>={}):Envelope=>({v:1,to,cmd,requestId:crypto.randomUUID(),data});
export function validateMessage(m:unknown,to:Envelope['to']):m is Envelope{
 const x=obj(m);return x.v===1&&x.to===to&&commands.includes(x.cmd as Command)&&typeof x.requestId==='string'&&x.requestId.length<=100&&x.data!==null&&typeof x.data==='object'&&!Array.isArray(x.data);
}
export function wavHeader(rate:number,count:number):Uint8Array<ArrayBuffer>{
 if(!Number.isInteger(rate)||rate<8000||rate>192000||!Number.isInteger(count)||count<0||count*2>0xffffffff-36)throw Error('Invalid WAV size/rate');
 const a=new Uint8Array(44),d=new DataView(a.buffer);
 const tag=(p:number,s:string)=>{for(let i=0;i<s.length;i++)a[p+i]=s.charCodeAt(i);};
 tag(0,'RIFF');d.setUint32(4,count*2+36,true);tag(8,'WAVE');tag(12,'fmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,rate,true);d.setUint32(28,rate*2,true);d.setUint16(32,2,true);d.setUint16(34,16,true);tag(36,'data');d.setUint32(40,count*2,true);return a;
}
export function pcm16(pcm:Float32Array):Int16Array<ArrayBuffer>{
 const a=new Int16Array(pcm.length);for(let i=0;i<pcm.length;i++){const val=pcm[i];if(!Number.isFinite(val))throw Error('Non-finite PCM'); const ramp=Math.min(1,i/80,(pcm.length-1-i)/80);a[i]=Math.round(Math.max(-1,Math.min(1,val))*32767*ramp);}return a;
}
export function resample(pcm:Float32Array,from:number,to:number):Float32Array<ArrayBuffer>{
 if(from===to)return new Float32Array(pcm);const n=Math.round(pcm.length*to/from),a=new Float32Array(n);for(let i=0;i<n;i++){const p=i*from/to,j=Math.floor(p);a[i]=pcm[Math.min(j,pcm.length-1)]*(1-(p-j))+pcm[Math.min(j+1,pcm.length-1)]*(p-j);}return a;
}
export function audioBlob(pcm:Float32Array,rate:number):Blob{return new Blob([wavHeader(rate,pcm.length),pcm16(pcm)],{type:'audio/wav'});}
