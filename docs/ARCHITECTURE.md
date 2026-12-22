# Architecture / ADR

MV3 service worker background.js is a router: activeTab and scripting for extraction, context menus and commands, optional host permissions only for explicitly selected model downloads, idempotent offscreen creation. Offscreen uses AUDIO_PLAYBACK and WORKERS for real audio and the dedicated worker. Chrome may shut it down after no audio; a browser-session checkpoint is stored via background, not via unsupported APIs in offscreen. No fake keepalive audio.

## Message contract
Core TypeScript versioned envelope:
`{v:1,to:"bg"|"off"|"ui",cmd,requestId,data}`.
Response: `{ok:true,state?,text?,config?,voices?}` or `{ok:false,error}`.
Command from popup/content to background is serialized; events and checkpoints bypass command chain to avoid deadlock. Sender extension ID and URL distinguish internal pages/offscreen from web-tab content. Content requests are limited to reading/navigation/player commands. START receives text/config and creates a fresh session ID. Offscreen authoritative state includes status, current segment, paragraph, model, speaker, elapsed/duration, approximate remaining, error and synthesis metrics. Background routes EVENT metadata to the originating tab and popup. CHECKPOINT stores the text once, then updates position/config, and clears on Stop. No PCM in runtime JSON messages.

Worker POST: `{cmd:"synth",job,id,text,speaker}`; result `{job,ok,pcm:Float32Array,rate,ms,loadMs,rtf,peak,skipped,...}`. PCM transferred through transfer list, not serialized JSON. Worker owns one ONNX session; releases on model change. Client job UUID/epoch prevents stale results; terminating the worker cancels pending inference and frees memory. On seek, same-model bounded cache can be reused. HTMLAudioElement plays local PCM16 WAV Blob with preservesPitch; its real playback time is used within the current available fragment.

## Model manager
Built-in model files are fixed in local extension resources; verify size and SHA-256 on first session load. Optional download from HTTPS pinned Hugging Face revision, allowlisted paths, expected size and SHA-256. Retry via partial local IndexedDB bytes and Range when supported. Imported config validates phoneme type, service tokens, speaker IDs, sample rate, scales; graph validation against actual input metadata; inference probe before marking installed. IndexedDB has separate blob/config, metadata, and partial download stores. No remote code. Only data downloads.
Piper text adapter NFC (Ukrainian composed letters), espeak adapter NFD IPA, explicit mapping and unknown symbols, special token/pad handling. Some abbreviations/numerals/dates expanded for text model; no guarantee perfect Ukrainian morphology/accent or eSpeak pronunciation. Inference outputs finite/nonzero float32 PCM, sample rate from config. CPU WASM numThreads=1, proxy false, no GPU claim.

## Extraction & UI
Readability on cloned document, mapped original text blocks where possible; fallback visible text blocks with hidden navigation/control filtering. Sentence segmentation uses Intl.Segmenter and fragments >240 characters split on natural spaces. DOM range mapping uses original text offsets, CSS Highlight API; no fabricated word timestamps. Shadow DOM player; UI languages and preferences stored in local storage. HTML import via inert template and PDF.js local worker. Automatic AI reading is removed; the last AI answer can only be selected manually. Manual-only session gate in storage.session rejects legacy site requests, stale events and checkpoints. The player is created only on DISPLAY after explicit reading or user request. Context invalidation causes guarded cleanup. Export independent local worker, resample to 22050 PCM16, RIFF header.

## Technical references consulted
- Chrome Offscreen: https://developer.chrome.com/docs/extensions/reference/api/offscreen
- ONNX runtime web environment flags: https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html
- Original Piper voice catalog: https://huggingface.co/rhasspy/piper-voices
- Piper source: https://github.com/OHF-Voice/piper1-gpl
