import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {aiPlatform,collectBlocks,latestAnswer,hiddenSelector} from '../src/extraction.js';
import {readError} from '../src/read-errors.js';
const visible=el=>!el.closest(hiddenSelector+', [style="display:none"]');
function extract(url,html){
 const loc=new URL(url),{document}=parseHTML('<html><body>'+html+'</body></html>');
 return latestAnswer(document,loc.hostname,visible,loc);
}
const texts=r=>r.blocks?.map(b=>b.text);
const cases=[
 ['ChatGPT','https://chatgpt.com/c/test','<article data-turn="assistant"><div data-message-author-role="assistant"><div class="markdown"><p>Old.</p></div></div></article><div data-message-author-role="user">Prompt</div><article data-turn="assistant"><div data-message-author-role="assistant"><div class="markdown"><p>New.</p><button>Copy</button></div></div><div>Feedback</div></article>'],
 ['ChatGPT Work','https://chatgpt.com/c/test','<div data-markdown-text-style="assistant-message"><p>Old.</p></div><div data-message-author-role="user">Prompt</div><div data-markdown-text-style="assistant-message"><p>New.</p></div><div data-markdown-text-style="assistant-message" data-markdown-text-tone="tertiary">Thinking</div>'],
 ['Claude','https://claude.ai/chat/test','<div data-is-streaming="false"><div class="font-claude-response"><p>Old.</p></div></div><div data-testid="user-message">Prompt</div><div data-cds="AssistantMessage"><div data-perf-reply-text><div class="font-claude-response"><p>New.</p></div></div><button>Copy</button></div>'],
 ['Gemini','https://gemini.google.com/app/test','<model-response><message-content>Old.</message-content></model-response><user-query>Prompt</user-query><model-response><div class="model-response-text"><message-content><p>New.</p></message-content></div><button>Copy</button></model-response>'],
 ['Grok modern','https://grok.com/c/test','<article data-testid="assistant-message"><div data-response-markdown>Old.</div></article><article data-testid="user-message"><div data-response-markdown>Prompt</div></article><article data-testid="assistant-message"><div class="thinking-container">Thinking</div><div data-response-markdown><p>New.</p></div><div data-no-copy>Excluded</div></article>'],
 ['Grok old','https://grok.com/c/test','<div class="items-start"><div class="message-bubble"><div class="response-content-markdown">Old.</div></div></div><div class="items-end"><div class="message-bubble"><div class="response-content-markdown">Prompt</div></div></div><div class="items-start"><div class="message-bubble" role="article" aria-label="Grok"><div class="response-content-markdown"><p>New.</p></div></div></div>'],
 ['DeepSeek','https://chat.deepseek.com/chat/s/test','<div class="ds-message"><div class="ds-markdown">Old.</div></div><div class="ds-message" data-message-role="user">Prompt</div><div class="ds-message"><div class="ds-think-content"><div class="ds-markdown">Thinking</div></div><div>Thinking completed</div><div class="ds-markdown"><p>New.</p></div><button>Copy</button></div>'],
 ['Meta AI','https://www.meta.ai/prompt/test','<div data-message-item>Old.</div><div data-message-item data-user-message>Prompt</div><div data-message-item><p>New.</p><button>Copy</button></div><div data-message-item data-message-type="user">New prompt</div>'],
 ['Kimi','https://www.kimi.com/chat/test','<div class="chat-content-item chat-content-item-assistant"><div class="markdown">Old.</div></div><div class="chat-content-item chat-content-item-user"><div class="markdown">Prompt</div></div><div class="chat-content-item chat-content-item-assistant"><div class="toolcall-container"><div class="markdown">Tool</div></div><div class="markdown"><p>New.</p></div></div>'],
 ['Google AI Mode','https://www.google.com/search?sourceid=chrome&udm=50&aep=42&source=chrome.crn.rb','<div data-aim="1"><div class="VndcI">Prompt</div><div class="CKgc1d"><div class="mZJni">Old.</div></div><div class="VndcI">Next prompt</div><div class="CKgc1d"><div class="mZJni"><p>New.</p></div><div>Sources</div></div></div>']
];
for(const [name,url,html] of cases)test(name+' reads only the latest visible answer',()=>assert.deepEqual(texts(extract(url,html)),['New.']));
test('Google AI Mode still works after SPA URL changes with its content marker',()=>assert.deepEqual(texts(extract('https://www.google.com/search?q=hello','<div data-aim="1"><div class="CKgc1d"><div class="mZJni">New.</div></div></div>')),['New.']));
test('ordinary Google search and lookalike domains are not an AI answer',()=>{
 assert.equal(extract('https://www.google.com/search?q=hello','<div class="CKgc1d"><div class="mZJni">Snippet</div></div>').error,'READ_AI_NOT_FOUND');
 assert.equal(extract('https://www.google.com/?udm=50','<div class="CKgc1d"><div class="mZJni">Snippet</div></div>').error,'READ_AI_NOT_FOUND');
 assert.equal(extract('https://grok.com.example.org/','<div data-testid="assistant-message">Fake</div>').error,'READ_AI_UNSUPPORTED');
 assert.equal(aiPlatform('notkimi.com'),null);
});
test('empty chats, user prompts and reasoning without an answer are not read',()=>{
 for(const [url,html] of [
  ['https://grok.com/','<div data-testid="user-message">Prompt</div><div class="items-end"><div class="message-bubble"><div class="response-content-markdown">Prompt</div></div></div>'],
  ['https://chat.deepseek.com/','<div class="ds-message">Prompt</div><div class="ds-message"><div class="ds-think-content"><div class="ds-markdown">Thinking</div></div></div>'],
  ['https://www.kimi.com/','<div class="chat-content-item chat-content-item-user"><div class="markdown">Prompt</div></div>'],
  ['https://www.meta.ai/','<div data-message-item data-user-message>Prompt</div><div data-message-item data-message-type="user">Prompt</div>'],
  ['https://www.google.com/search?udm=50','<div class="VndcI">Prompt</div>']
 ])assert.equal(extract(url,html).error,'READ_AI_NOT_FOUND',url);
});
test('multiple answer fragments retain ordering and omit hidden controls',()=>{
 const r=extract('https://grok.com/','<article data-testid="assistant-message"><div data-response-markdown><p>First.</p></div><div data-no-copy>Controls</div><div data-response-markdown><p hidden>Invisible</p><p>Second.</p></div></article>');
 assert.deepEqual(texts(r),['First.','Second.']);
});
test('plain text, nested lists, inline text, line breaks and ranges survive extraction',()=>{
 const {document}=parseHTML('<html><body><main> First <strong>part</strong><p>Paragraph.</p>After.<ul><li>Parent<ul><li>Child</li></ul>Tail</li></ul><div>Line 1<br>Line 2</div><div role="button">Action</div><p style="display:none">Invisible</p></main></body></html>');
 const blocks=collectBlocks(document.querySelector('main'),visible);
 assert.deepEqual(blocks.map(b=>b.text),['First part','Paragraph.','After.','Parent','Child','Tail','Line 1','Line 2']);
 for(const b of blocks)assert.equal(b.ranges.map(r=>r.node.nodeValue).join('').slice(b.start,b.start+b.text.length),b.text);
});
test('read errors are useful and localized, unrecognized errors remain intact',()=>{
 for(const lang of ['uk','ru','en'])for(const key of ['READ_AI_UNSUPPORTED','READ_AI_NOT_FOUND','READ_NO_TEXT','READ_NO_SELECTION','READ_NO_TAB','READ_PAGE_BLOCKED'])assert.notEqual(readError(key,lang),key);
 assert.equal(readError('Network error','uk'),'Network error');
});
