# 1.1.3 — Playback, Ukrainian text and PDF.js
- Pause the current reading session when playing a bundled voice sample so reading can resume afterward.
- Improve Ukrainian text normalization for numbers, currency, percentages, time and URL separators.
- Fix language detection in `detect()` by removing the shared word `для` from Ukrainian and Russian scoring.
- Preserve idle synthesis workers and loaded models when seeking; cancel active inference when needed.
- Update `pdfjs-dist` to 6.2.108 (CVE-2026-16633).

# 1.1.2 — Voice installer consent and coverage
- Request optional Chrome download permissions synchronously from the final click in a non-blocking confirmation dialog.
- Global recommended installation and a minimum-byte plan for two distinct female and male voices in every supported language, independent of presentation filters.
- Display progress and localized permission errors near the download controls; retain installed voices and cancellable validation.
- Play bundled previews from a click without waiting for the background stop request.
- No changes to neural models, network origins, offline synthesis or manual-only policy.

# 1.1.1 — AI answer extraction
- Separate DOM adapters for ChatGPT, Claude, Gemini, Grok, Google Search AI Mode, DeepSeek, Meta AI and Kimi.
- Read the latest visible answer, not the prompt, thinking-only fragments or chat controls; no page-wide fallback in AI mode.
- Preserve inline text ranges, nested lists and plain text; localize extraction errors in Ukrainian, Russian and English.
- Regression tests for modern and legacy markup, ordinary search, empty conversations, and manual-only behavior.
- No change to voice models, permissions or automatic reading policy. Live website acceptance is not yet verified.

# 1.1.0 — Voices and quality
- 15 distinct speaker identities across Ukrainian, Russian, English; 18 model/speaker variants.
- Kokoro 82M q8 English and Russian offline inference with verified multi-file assets.
- Gender filter, locally generated WAV previews, installed voice count, explicit recommended batch install.
- WAV export at 24 kHz; manual-only 1.0.1 session semantics preserved.
- Russian Kokoro uses local eSpeak/IPA adaptation without upstream RUAccent; generation performance varies by hardware.

# 1.0.1 — manual-only stability hotfix
- Removed automatic AI reading, MutationObserver and persistent site injection; migrated old settings/registration/session.
- No default hotkeys; explicit opt-in for user-assigned shortcuts.
- Explicit user session gate prevents old content scripts, delayed checkpoints and events from starting or reviving audio after Stop.
- Floating player only displayed by explicit command; stopped/completed sessions hide it.
- Synchronous/asynchronous extension context invalidation is caught with cleanup; old 1.0.0 tabs still require refresh after update.
- Fixed cache-clear/resume and navigation away from source.
- Browser acceptance remains blocked in the execution environment. Added manual-only regression tests.

# 1.0.0 — development release candidate
- Replaced the 0.2.0 vertical-slice popup and immediate audio scheduling with session orchestration, cancelable Worker, bounded prefetch/cache, fragment/paragraph transport, audio seeking, and persistent-in-session control.
- Preserved the supplied Piper model weights, validated actual graph signatures and PCM, fixed Unicode mapping for text models; validated 3 Ukrainian speakers, Russian and English.
- Added local Readability extraction, DOM highlight, floating Shadow DOM player, source modes, local PDF/HTML/text import, local WAV export, model catalogue, IndexedDB custom/optional installs with integrity/probe, three UI languages, theme/privacy/diagnostics.
- Added pinned downloadable Mykyta High and Ryan Medium metadata after real inference; Irina omitted due to unknown model-card dataset license.
- Added strict TypeScript core, reproducible build, static and unit/integration/performance/E2E runners, notices, actual WAV samples.
- Chrome acceptance BLOCKED in execution environment; independent Node WASM and simulated state tests are not a substitute.
