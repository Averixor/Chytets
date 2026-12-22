// Keep all extraction local. Never use prompts, chat history APIs or the whole page
// as a fallback for "latest AI answer".
export const hiddenSelector='script,style,noscript,button,input,textarea,select,nav,footer,aside,svg,canvas,[role=navigation],[role=dialog],[role=toolbar],[role=button],[aria-hidden=true],[hidden],[data-no-copy],.cookie-banner,.advertisement,.ad,.ads,[data-chytets]';
export const blockSelector='h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th,dd,dt,figcaption';
const containerSelector='div,section,article,main,[role=main]';
const hostMatches=(host,domain)=>host===domain||host.endsWith('.'+domain);
const explicit='[data-testid="assistant-message"],[data-message-author-role="assistant"],[data-message-role="assistant"],[data-turn="assistant"],[data-author="assistant"],[data-message-type="assistant"],[data-message-author="assistant"]';
const user='[data-testid="user-message"],[data-message-author-role="user"],[data-message-role="user"],[data-author="user"],[data-turn="user"],[data-message-type="user"],[data-message-author="user"],[data-user-message],[class~="group/user-message"],.chat-content-item-user,.user-content,.segment-user,user-query,.VndcI';
const reasoning='.thinking-container,.ds-think-content,[class*="think-content"],[class*="thinking-content"],[data-testid="thinking-content"],[data-message-role="reasoning"],[data-markdown-text-tone="tertiary"],.toolcall-container,.tool-call-container';
const grokContent='[data-response-markdown],.response-content-markdown';
const platforms={
 chatgpt:{turn:explicit+',article[data-turn="assistant"],[data-markdown-text-style="assistant-message"]:not([data-markdown-text-tone="tertiary"])',content:'.markdown,[data-markdown-text-style="assistant-message"]'},
 claude:{turn:explicit+',[data-cds="AssistantMessage"],.font-claude-response',content:'[data-perf-reply-text],.font-claude-response'},
 gemini:{turn:explicit+',model-response,.model-response-text',content:'.model-response-text,message-content,.response-content .markdown'},
 grok:{turn:explicit+',.message-bubble.assistant,[data-message-bubble][aria-label="Grok" i],.message-bubble[aria-label="Grok" i],.message-bubble[role="article"][aria-label^="Grok" i]',content:grokContent},
 deepseek:{turn:explicit+',.ds-message:has(.ds-markdown),.ds-assistant-message-main-content',content:'.ds-markdown',required:true},
 meta:{turn:explicit+',[class~="group/assistant-message"],[data-message-item]:not([data-user-message]):not([data-message-type="user"])',content:'.markdown,[data-response-markdown]'},
 kimi:{turn:explicit+',.chat-content-item-assistant,.chat-content-item:not(.chat-content-item-user):has(.markdown)',content:'.markdown',required:true},
 google:{turn:'.CKgc1d,[data-subtree="aimc"] [data-container-id="main-col"],#m-x-content',content:'.mZJni,[data-container-id="main-col"],#m-x-content',required:true}
};
export function aiPlatform(host){
 host=String(host||'').toLowerCase();
 if(hostMatches(host,'grok.com'))return 'grok';
 if(hostMatches(host,'chatgpt.com')||hostMatches(host,'chat.openai.com'))return 'chatgpt';
 if(hostMatches(host,'claude.ai'))return 'claude';
 if(hostMatches(host,'gemini.google.com'))return 'gemini';
 if(hostMatches(host,'chat.deepseek.com'))return 'deepseek';
 if(hostMatches(host,'meta.ai'))return 'meta';
 if(hostMatches(host,'kimi.com')||hostMatches(host,'kimi.ai')||hostMatches(host,'kimi.moonshot.cn'))return 'kimi';
 if(['google.com','www.google.com','google.com.ua','www.google.com.ua'].includes(host))return 'google';
 return null;
}
const outer=nodes=>nodes.filter(el=>!nodes.some(other=>other!==el&&other.contains(el)));
export function assistantScopes(doc,host,visible,loc=doc.location){
 const platform=aiPlatform(host),rules=platforms[platform];
 if(!rules)return [];
 if(platform==='google'&&(loc?.pathname!=='/search'||(new URLSearchParams(loc.search).get('udm')!=='50'&&!doc.querySelector('[data-aim="1"] .CKgc1d .mZJni,[data-subtree="aimc"] [data-container-id="main-col"],#m-x-content'))))return [];
 const allowed=el=>visible(el)&&!el.closest(user+','+reasoning);
 let candidates=[...doc.querySelectorAll(rules.turn)].filter(allowed);
 if(platform==='grok'){
  // Old Grok: markdown in a left-aligned bubble; never read a right-aligned prompt.
  const legacy=[...doc.querySelectorAll('.message-bubble,[data-message-bubble]')].filter(el=>allowed(el)&&!el.closest('.items-end')&&!!el.closest('.items-start')&&!!(el.matches(grokContent)||el.querySelector(grokContent)));
  const matches=new Set([...candidates,...legacy]);
  candidates=[...doc.querySelectorAll(rules.turn+',.message-bubble,[data-message-bubble]')].filter(el=>matches.has(el));
  if(!candidates.length&&doc.querySelector('.items-end .response-content-markdown')){
   candidates=[...doc.querySelectorAll('.response-content-markdown')].filter(el=>allowed(el)&&!el.closest('.items-end'));
  }
 }
 return outer(candidates).reverse().map(scope=>{
  const roots=outer([...(scope.matches(rules.content)?[scope]:[]),...scope.querySelectorAll(rules.content)].filter(allowed));
  return {scope,roots:roots.length?roots:rules.required?[]:[scope]};
 });
}
export function collectBlocks(scope,visible){
 if(!scope||!visible(scope))return [];
 const out=[];let current=null;
 function finish(){
  if(!current)return;
  const {el,raw,ranges}=current,start=raw.length-raw.trimStart().length,text=raw.trim();
  if(text)out.push({el,text,ranges,start});
  current=null;
 }
 function append(node){
  const p=node.parentElement,val=node.nodeValue||'';
  if(!p||!val||!visible(p))return;
  let owner=p.closest(blockSelector);
  if(!owner||!scope.contains(owner))owner=p.closest(containerSelector);
  if(!owner||!scope.contains(owner))owner=scope;
  if(current?.el!==owner){if(!val.trim())return;finish();current={el:owner,raw:'',ranges:[]};}
  const start=current.raw.length;current.raw+=val;current.ranges.push({node,start,end:current.raw.length});
 }
 // Retain text-node offsets for highlighting, and keep nested lists, plain
 // DIV text, inline formatting and paragraph order rather than leaf-only text.
 function walk(node){
  if(node.nodeType===3){append(node);return;}
  if(node.nodeType===1){
   if(node.matches(hiddenSelector))return;
   if(node.tagName==='BR'){finish();return;}
  }
  for(const child of node.childNodes)walk(child);
 }
 walk(scope);finish();return out;
}
export function latestAnswer(doc,host,visible,loc=doc.location){
 if(!aiPlatform(host))return {error:'READ_AI_UNSUPPORTED'};
 const allowed=el=>visible(el)&&!el.closest(user+','+reasoning);
 for(const {scope,roots} of assistantScopes(doc,host,visible,loc)){
  const blocks=roots.flatMap(root=>collectBlocks(root,allowed));
  if(blocks.length)return {scope,blocks};
 }
 return {error:'READ_AI_NOT_FOUND'};
}
