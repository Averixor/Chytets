import {message,segmentText,settings} from './core.js';
import {createContextGuard} from './context.js';
if(!globalThis.__chytets){
 globalThis.__chytets=true;
 // Remove a leftover player DOM node from a previously unloaded isolated world.
 document.querySelectorAll('[data-chytets]').forEach(el=>el.remove());
 const hidden='script,style,noscript,button,input,textarea,select,nav,footer,aside,[role=navigation],[role=dialog],[aria-hidden=true],[hidden],.cookie-banner,.advertisement,.ad,.ads';
 const blockSelector='h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th,dd,dt,figcaption';
 let refs=[],segments=[],config=settings({}),modelList=[],host,root,state=null,position,resizeHandler,compact=false,closed=true,highlightStyle,manualScroll=0,lastHighlight=-1,boundSession=null,hideTimer=null;
 const guard=createContextGuard(()=>globalThis.chrome,dispose);
 function dispose(){
  clearTimeout(hideTimer);clearHighlight();host?.remove();host=root=null;refs=[];segments=[];boundSession=null;closed=true;
  if(resizeHandler)window.removeEventListener('resize',resizeHandler);
  window.removeEventListener('wheel',manual);window.removeEventListener('touchmove',manual);window.removeEventListener('pagehide',onPageHide);
  try{chrome.storage.onChanged.removeListener(onStorage);chrome.runtime.onMessage.removeListener(onMessage);}catch{}
  // Permit a fresh explicit injection after navigation or bfcache restore.
  delete globalThis.__chytets;
 }
 async function send(cmd,data={}){
  const r=await guard.call(api=>api.runtime.sendMessage(message('bg',cmd,{...data,sessionId:boundSession})));
  if(!r?.ok)throw Error(r?.error||'Command failed');return r;
 }
 const visible=el=>{if(!el||el.closest(hidden))return false;const s=getComputedStyle(el);return s.visibility!=='hidden'&&s.display!=='none'&&el.getClientRects().length>0;};
 function textNodes(el){
  const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.nodeValue?.length&&visible(n.parentElement)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT});
  const a=[];let n;while((n=walk.nextNode()))a.push(n);return a;
 }
 function block(el){const nodes=textNodes(el);let text='',ranges=[];for(const node of nodes){const val=node.nodeValue;const start=text.length;text+=val;ranges.push({node,start,end:text.length});}const start=text.length-text.trimStart().length;return {el,text:text.trim(),ranges,start};}
 function collect(scope){
  let nodes=[...scope.querySelectorAll(blockSelector)].filter(el=>visible(el)&&!el.querySelector(blockSelector));
  if(scope.matches?.(blockSelector)&&visible(scope)&&!scope.querySelector(blockSelector))nodes.unshift(scope);
  // Dynamic applications often use plain div containers rather than paragraphs.
  const extra=[...scope.querySelectorAll('div,section,span')].filter(el=>visible(el)&&!el.closest(blockSelector)&&!el.querySelector(blockSelector)&&!el.querySelector('div,section,p')&&[...el.childNodes].some(n=>n.nodeType===3&&n.nodeValue.trim().length>15));
  const parents=new Set();for(const el of extra){let p=el.parentElement;while(p&&p!==scope){parents.add(p);p=p.parentElement;}}nodes.push(...extra.filter(el=>!parents.has(el)));
  nodes.sort((a,b)=>a===b?0:a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
  if(!nodes.length&&visible(scope))nodes=[scope];
  const seen=new Set(),out=[];for(const el of nodes){if(seen.has(el))continue;seen.add(el);const b=block(el);if(b.text)out.push(b);}
  return out;
 }
 const normalize=s=>s.replace(/\s+/g,' ').trim();
 function answerElement(){const h=location.hostname;if(h==='chatgpt.com'||h.endsWith('.chatgpt.com'))return [...document.querySelectorAll('[data-message-author-role="assistant"]')].at(-1);if(h==='claude.ai')return [...document.querySelectorAll('[data-is-streaming], .font-claude-response')].filter(visible).at(-1);if(h==='gemini.google.com')return [...document.querySelectorAll('model-response')].at(-1);return null;}
 function build(blocks){
  let text='',offset=0;refs=[];for(const b of blocks){if(!b.text)continue;if(text){text+='\n\n';offset+=2;}refs.push({...b,offset,end:offset+b.text.length});text+=b.text;offset=text.length;}
  segments=segmentText(text);lastHighlight=-1;return text;
 }
 function selection(){const sel=getSelection();if(!sel?.rangeCount||!sel.toString().trim())return null;const range=sel.getRangeAt(0),text=sel.toString();refs=[];const walker=document.createTreeWalker(range.commonAncestorContainer.nodeType===3?range.commonAncestorContainer.parentElement:range.commonAncestorContainer,NodeFilter.SHOW_TEXT);let node,offset=0;while((node=walker.nextNode()))if(range.intersectsNode(node)){const v=node.nodeValue,start=node===range.startContainer?range.startOffset:0,end=node===range.endContainer?range.endOffset:v.length;if(end>start){const part=v.slice(start,end),at=text.indexOf(part,offset);if(at>=0){refs.push({el:node.parentElement,text:part,start,offset:at,end:at+part.length,ranges:[{node,start:0,end:v.length}]});offset=at+part.length;}}}segments=segmentText(text);return text;}
 function extract(mode){
  if(mode==='selection'){const text=selection();if(!text)throw Error('No selection');return {text,index:0};}
  const selected=getSelection()?.anchorNode,anchor=selected?.nodeType===3?selected.parentElement:selected;
  let scope=mode==='answer'?answerElement():mode==='article'||mode==='from'?document.querySelector('article, main, [role=main]')||document.body:document.body;
  if(!scope)throw Error('No readable content');
  let blocks=collect(scope);
  if(mode==='article'&&globalThis.Readability){
   try{const article=new Readability(document.cloneNode(true),{keepClasses:false}).parse();if(article?.textContent?.length>200){const p=document.createElement('template');p.innerHTML=article.content;const wanted=[...p.content.querySelectorAll(blockSelector)].filter(e=>!e.querySelector(blockSelector)).map(e=>normalize(e.textContent)).filter(Boolean);const all=collect(document.body),mapped=[];let last=-1;for(const t of wanted){const i=all.findIndex((b,i)=>i>last&&normalize(b.text)===t);if(i>=0){mapped.push(all[i]);last=i;}else mapped.push({el:null,text:t,ranges:[],start:0});}if(mapped.length)blocks=mapped;}}
   catch{}
  }
  const text=build(blocks);let index=0;
  if(mode==='from'&&anchor){let ref=refs.find(x=>x.el?.contains(anchor));if(!ref){const r=anchor.getBoundingClientRect?.();if(r)ref=refs.find(x=>x.el?.getBoundingClientRect().bottom>=r.top);}if(ref){let offset=ref.offset;const node=ref.ranges.find(x=>x.node===selected);if(node)offset+=Math.max(0,node.start+getSelection().anchorOffset-ref.start);const at=segments.findIndex(s=>s.end>offset);if(at>=0)index=at;}}
  return {text,index};
 }
 function clearHighlight(){if(globalThis.CSS?.highlights)CSS.highlights.delete('chytets');highlightStyle?.remove();highlightStyle=null;lastHighlight=-1;}
 function highlight(i){if(i===lastHighlight||config.highlight==='off'||!segments[i])return;clearHighlight();lastHighlight=i;
  const s=segments[i],rangeStart=config.highlight==='paragraph'?segments.find(x=>x.paragraph===s.paragraph).start:s.start,rangeEnd=config.highlight==='paragraph'?segments.findLast(x=>x.paragraph===s.paragraph).end:s.end;
  const list=[];let scrollTarget;
  for(const ref of refs){if(ref.end<=rangeStart||ref.offset>=rangeEnd)continue;const a=Math.max(rangeStart,ref.offset)-ref.offset+ref.start,b=Math.min(rangeEnd,ref.end)-ref.offset+ref.start;
   for(const x of ref.ranges){if(!x.node.isConnected||x.end<=a||x.start>=b)continue;const r=document.createRange();try{r.setStart(x.node,Math.max(0,a-x.start));r.setEnd(x.node,Math.min(x.node.length,b-x.start));list.push(r);scrollTarget??=x.node.parentElement;}catch{}}
  }
  if(list.length&&CSS.highlights&&typeof Highlight!=='undefined'){CSS.highlights.set('chytets',new Highlight(...list));highlightStyle=document.createElement('style');highlightStyle.textContent='::highlight(chytets){background:'+config.color+Math.round(config.opacity*255).toString(16).padStart(2,'0')+';color:inherit}';document.documentElement.append(highlightStyle);}
  if(scrollTarget&&config.scroll&&Date.now()-manualScroll>1800){const r=scrollTarget.getBoundingClientRect();if(r.top<80||r.bottom>innerHeight-100)scrollTarget.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}
 }
 const L={uk:['Читець','Грати / пауза','Зупинити','Попереднє речення','Наступне речення','Попередній абзац','Наступний абзац','Згорнути','Закрити','Швидкість','Гучність','Налаштування','Експорт WAV'],ru:['Читець','Играть / пауза','Стоп','Предыдущее предложение','Следующее предложение','Предыдущий абзац','Следующий абзац','Свернуть','Закрыть','Скорость','Громкость','Настройки','Экспорт WAV'],en:['Chytets','Play / pause','Stop','Previous sentence','Next sentence','Previous paragraph','Next paragraph','Minimize','Close','Speed','Volume','Settings','Export WAV']};
 const uiLang=()=>config.ui==='auto'?(navigator.language.startsWith('ru')?'ru':navigator.language.startsWith('uk')?'uk':'en'):config.ui;
 function mount(){
  if(!guard.alive())return;
  if(host?.isConnected){host.hidden=false;return;}const l=L[uiLang()];host=document.createElement('div');host.style.cssText='all:initial;position:fixed;z-index:2147483647;right:20px;bottom:20px;';host.dataset.chytets='';root=host.attachShadow({mode:'closed'});
  root.innerHTML='<style>:host{font:13px system-ui;color-scheme:dark}section.light{background:#f9faf6;color:#19373a;border-color:#adbbb5}section.light header strong{color:#195256}section.light small{color:#4f6867}section.light button:not(.primary),section.light select{background:#e1eae4;border-color:#a9bdb5;color:#19373a}section{width:min(330px,calc(100vw - 30px));box-sizing:border-box;padding:12px;background:#183137;color:#f2f5f4;border:1px solid #698279;border-radius:13px;box-shadow:0 12px 34px #0005;opacity:'+config.playerOpacity+'}header{display:flex;align-items:center;gap:6px;cursor:grab;font-weight:700}header strong{flex:1;color:#f6c57d}button,select,input{font:inherit}button{background:#29474b;color:#fff;border:1px solid #658079;border-radius:6px;cursor:pointer;padding:5px;min-width:29px}button:hover{background:#42615e}button:focus-visible,input:focus-visible{outline:2px solid #f6c57d}button.primary{background:#eab86c;color:#182e32;font-size:18px;width:50px}nav{display:flex;gap:5px;justify-content:center;margin:8px 0}small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#c1d2cf}input[type=range]{width:100%;accent-color:#eab86c;min-width:0}label{display:grid;grid-template-columns:76px 1fr 34px;align-items:center;gap:5px;margin-top:4px}select{min-width:0;background:#29474b;border:1px solid #658079;color:#fff;border-radius:5px;padding:4px;width:100%}.choices{display:grid;grid-template-columns:1fr 1.4fr;gap:6px;margin-top:7px}footer{display:flex;justify-content:space-between;gap:6px;margin-top:7px}.compact .details{display:none}.error{color:#ffb8a2;white-space:normal}button[disabled]{opacity:.4;cursor:default}</style><section><header><strong>'+l[0]+'</strong><button id="min" title="'+l[7]+'">−</button><button id="close" title="'+l[8]+'">×</button></header><small id="status">…</small><nav><button id="pp" title="'+l[5]+'">«</button><button id="prev" title="'+l[3]+'">‹</button><button id="toggle" class="primary" title="'+l[1]+'">▶</button><button id="stop" title="'+l[2]+'">■</button><button id="next" title="'+l[4]+'">›</button><button id="np" title="'+l[6]+'">»</button></nav><div class="details"><input id="progress" aria-label="Sentence" type="range" min="0" max="0" value="0"><small id="pos"></small><input id="audio" type="range" min="0" max="0" value="0" step=".1" aria-label="Audio position"><label>'+l[9]+' <input id="speed" type="range" min=".5" max="3" step=".1"><span id="sv"></span></label><label>'+l[10]+' <input id="volume" type="range" min="0" max="1" step=".05"><button id="mute" title="Mute">♪</button></label><div class="choices"><select aria-label="Language" id="lang"></select><select aria-label="Voice" id="voice"></select></div><footer><button id="settings">'+l[11]+'</button><button id="export">'+l[12]+'</button></footer></div></section>';
  document.documentElement.append(host);
  const $=id=>root.getElementById(id),section=root.querySelector('section');section.classList.toggle('light',config.theme==='light'||config.theme==='auto'&&matchMedia('(prefers-color-scheme: light)').matches);
  const add=(e,v,t)=>{const o=document.createElement('option');o.value=v;o.textContent=t;e.append(o);};
  for(const [v,t] of Object.entries({auto:'Auto',uk:'Українська',ru:'Русский',en:'English'}))add($('lang'),v,t);$('lang').value=config.lang;
  function voices(){const l=$('lang').value;$('voice').replaceChildren();for(const m of modelList.filter(m=>m.installed&&(l==='auto'||m.lang===l)))for(const [n,id] of Object.entries(m.speakers)){add($('voice'),JSON.stringify([m.lang,m.id,id]),n);if(m.lang===(l==='auto'?config.fallback:l)&&config.voices[m.lang]===m.id&&config.speakers[m.lang]===id)$('voice').lastChild.selected=true;}}voices();
  function command(cmd,data){void send(cmd,data).catch(e=>{if(guard.alive()&&root?.getElementById('status'))$('status').textContent=e.message;});}
  $('toggle').onclick=()=>command('TOGGLE');$('stop').onclick=()=>command('STOP');$('prev').onclick=()=>command('STEP',{dir:-1});$('next').onclick=()=>command('STEP',{dir:1});$('pp').onclick=()=>command('PARAGRAPH',{dir:-1});$('np').onclick=()=>command('PARAGRAPH',{dir:1});
  $('progress').onchange=()=>command('SEEK',{index:+$('progress').value});$('audio').onchange=()=>command('SEEK',{seconds:+$('audio').value});
  $('speed').onchange=()=>{config={...config,speed:+$('speed').value};command('CONFIG',{config});};$('volume').onchange=()=>{config={...config,volume:+$('volume').value,mute:false};command('CONFIG',{config});};$('mute').onclick=()=>{config={...config,mute:!config.mute};command('CONFIG',{config});};
  $('min').onclick=()=>{compact=!compact;section.classList.toggle('compact',compact);$('min').textContent=compact?'+':'−';};$('close').onclick=()=>{closed=true;host.hidden=true;};
  $('lang').onchange=()=>{config={...config,lang:$('lang').value};voices();command('CONFIG',{config});};$('voice').onchange=()=>{const [l,id,speaker]=JSON.parse($('voice').value);config={...config,voices:{...config.voices,[l]:id},speakers:{...config.speakers,[l]:speaker},fallback:l};command('CONFIG',{config});};
  $('settings').onclick=()=>command('OPEN_OPTIONS');$('export').onclick=()=>command('OPEN_EXPORT');
  void guard.call(api=>api.storage.local.get('playerPosition')).then(x=>{if(guard.alive()&&host?.isConnected&&x.playerPosition?.length===2){position=x.playerPosition;place();}}).catch(()=>{});
  const header=root.querySelector('header');let drag;
  function place(){if(!position||!host?.isConnected)return;host.style.right=host.style.bottom='auto';host.style.left=Math.max(4,Math.min(innerWidth-host.offsetWidth-4,position[0]))+'px';host.style.top=Math.max(4,Math.min(innerHeight-host.offsetHeight-4,position[1]))+'px';}
  header.onpointerdown=e=>{if(e.target.tagName==='BUTTON')return;const r=host.getBoundingClientRect();drag=[e.clientX-r.left,e.clientY-r.top];header.setPointerCapture(e.pointerId);};header.onpointermove=e=>{if(drag){position=[e.clientX-drag[0],e.clientY-drag[1]];place();}};header.onpointerup=()=>{if(drag&&position)void guard.call(api=>api.storage.local.set({playerPosition:position})).catch(()=>{});drag=null;};if(resizeHandler)window.removeEventListener('resize',resizeHandler);resizeHandler=place;window.addEventListener('resize',place);clearTimeout(hideTimer);host.addEventListener('pointerleave',()=>{clearTimeout(hideTimer);hideTimer=setTimeout(()=>{if(guard.alive()&&!compact&&state?.status==='playing')section.classList.add('compact');},8000);});host.addEventListener('pointerenter',()=>{clearTimeout(hideTimer);if(!compact)section.classList.remove('compact');});
 }
 function render(s){
  if(!s||s.sessionId!==boundSession||!guard.alive())return;state=s;
  if(['stopped','completed','idle','error'].includes(s.status))clearHighlight();else highlight(s.index);
  if(['stopped','completed','idle'].includes(s.status)){if(host)host.hidden=true;closed=true;return;}
  // State notifications are passive: only DISPLAY can create a player.
  if(closed||!host?.isConnected||host.hidden)return;const $=id=>root.getElementById(id);
  $('status').textContent=s.error||s.status+' · '+(s.model||s.provider||'Piper');$('status').className=s.error?'error':'';
  $('toggle').textContent=s.status==='playing'?'Ⅱ':'▶';$('progress').max=Math.max(0,s.total-1);if(root.activeElement!==$('progress'))$('progress').value=s.index; $('pos').textContent=s.total?((s.index+1)+' / '+s.total+' · ≈ '+Math.ceil((s.estimate||0)/60)+' min'):'—';
  $('audio').max=s.duration||0;if(root.activeElement!==$('audio'))$('audio').value=s.elapsed||0;$('audio').disabled=!s.duration;
  $('speed').value=s.speed??config.speed;$('sv').textContent=(s.speed??config.speed)+'×';$('volume').value=s.volume??config.volume;$('mute').textContent=s.mute?'×':'♪';$('export').disabled=s.engine==='system'||!s.sessionId;
 }
 function manual(){manualScroll=Date.now();if(!guard.alive())return;}
 function onPageHide(){guard.invalidate();}
 function reset(){
  clearHighlight();refs=[];segments=[];boundSession=null;state=null;closed=true;
  clearTimeout(hideTimer);if(host)host.hidden=true;
 }
 function onStorage(changes,area){if(!guard.alive())return;if(area==='local'&&changes.config){config=settings(changes.config.newValue);clearHighlight();if(boundSession&&state&&!['idle','stopped','completed','error'].includes(state.status))highlight(state.index);}}
 function onMessage(m,s,reply){
  if(!guard.alive())return;
  try{
   if(s.id!==chrome.runtime.id||m?.v!==1)return;
   if(m.action==='EXTRACT'){reset();config=settings(m.config);reply(extract(m.mode));}
   else if(m.action==='BIND'){boundSession=m.sessionId;config=settings(m.config);state=null;reply({ok:true});}
   else if(m.action==='DISPLAY'){
    if(!m.state?.sessionId){reply({ok:true});return;} // No empty unsolicited player.
    if(boundSession!==m.state.sessionId){refs=[];segments=[];clearHighlight();boundSession=m.state.sessionId;}
    config=settings(m.config);modelList=m.models||modelList;closed=false;
    if(host){host.remove();host=null;root=null;}mount();render(m.state);reply({ok:true});
   }else if(m.action==='STATE'){render(m.state);reply({ok:true});}
   else if(m.action==='RESET'){reset();reply({ok:true});}
  }catch(e){if(guard.alive())reply({error:e.message});}
 }
 window.addEventListener('wheel',manual,{passive:true});window.addEventListener('touchmove',manual,{passive:true});
 window.addEventListener('pagehide',onPageHide,{once:true});
 void guard.call(api=>{api.storage.onChanged.addListener(onStorage);api.runtime.onMessage.addListener(onMessage);return api.storage.local.get('config');}).then(x=>{if(guard.alive())config=settings(x.config);}).catch(()=>{});
}
