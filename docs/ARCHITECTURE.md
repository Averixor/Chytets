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
Piper text adapter NFC (Ukrainian composed letters), espeak adapter NFD IPA, explicit mapping and unknown symbols, special token/pad handling. Some abbreviations/numerals/dates expanded for text model; no guarantee perfect Ukrainian morphology/accent or eSpeak pronunciation. Inference outputs finite/nonzero float32 PCM, sample rate from config. CPU WASM uses one thread unless the worker is cross-origin isolated and SharedArrayBuffer is available. In that case it requests min(4, navigator.hardwareConcurrency || 1) threads. Proxy is disabled. The reported thread count is the requested setting. Each cached segment owns its synthesis metrics. Playback snapshots expose metrics only for the active segment.

Range resume retains a non-empty, incomplete prefix on a network TypeError or user AbortError. Clean early EOF, invalid sizes, checksum failures and ordinary errors discard the partial file. A mismatched range response triggers a full retry.

## Player UI contract

Playback status values use lower-case kebab-case (idle, ready, loading-model, generating, buffering, playing, paused, stopped, completed, error). UI translation keys use underscores. STATE and EVENT use the same snapshot of the active segment. With automatic language selection, choosing a voice also sets the language used for ambiguous text. The settings fallback selector reflects that choice.

## Extraction & UI
Readability on cloned document, mapped original text blocks where possible; fallback visible text blocks with hidden navigation/control filtering. Sentence segmentation uses Intl.Segmenter and fragments >240 characters split on natural spaces. DOM range mapping uses original text offsets, CSS Highlight API; no fabricated word timestamps. Shadow DOM player; UI languages and preferences stored in local storage. HTML import via inert template and PDF.js local worker. Automatic AI reading is removed; the last AI answer can only be selected manually. Manual-only session gate in storage.session rejects legacy site requests, stale events and checkpoints. The player is created only on DISPLAY after explicit reading or user request. Context invalidation causes guarded cleanup. Export independent local worker, resample to 22050 PCM16, RIFF header.

## Chrome 120 playback measurements

Chrome for Testing 120.0.6099.109 (Windows x64), unpacked production build, fresh profile per run, HTTP(S) blocked in Playwright, muted browser output. Default Ukrainian voice uk, speaker 0, normal speed. The second run reported 8 logical processors and 4 configured WASM threads.

Input: “Добрий день! Це тест локального українського голосу. Наступне речення для перевірки паузи.”

| Run | Read click to first playing | First transition | Second transition |
| --- | ---: | ---: | ---: |
| 1 | 5780 ms | 80 ms | 96 ms |
| 2 | 5382 ms | 44 ms | 43 ms |

A temporary copy of the offscreen script timestamped HTMLAudioElement events with performance.timeOrigin + performance.now(). Transitions measure ended to the next playing event. Silence inside the generated waveform and audio device latency are outside this measurement. These two local runs cover the bundled voice only.

### Operational baseline and reproducible series

The 3–5 s estimate was not confirmed for either tested voice. The two windowed Lada starts took **5.4–5.8 s** with fresh profiles and unknown OS cache warmth. The separate cold-profile headless planning figures (median / nearest-rank p95) are **7.28 / 8.07 s for Lada medium** and **11.91 / 14.72 s for Mykyta high**. Keep the series separate. Browser mode, cache warmth and host load were not controlled independently. High voices were absent from the windowed pair. Hardware and OS cache state were not captured for that pair.

For a larger sample, run the following in PowerShell from the repository root with Playwright installed, a current production build and the local Mykyta files in `optional/uk_UA-mykyta-high/`:

```powershell
$env:CHROME_PATH = 'C:\path\to\chrome-win64\chrome.exe'
node test/startup-benchmark.mjs
```

The separate series used Chrome for Testing 120.0.6099.109 x64 with `--headless=new`, Windows 11 Pro build 26300, Intel Core i7-3770 at 3.40 GHz (8 logical processors), about 24 GiB usable RAM, ONNX Runtime Web CPU WASM, 4 requested threads. Same text, normal speed and event boundaries as above. The script alternates bundled Piper `uk_UA-ukrainian_tts-medium` (Lada, speaker 0) and Piper `uk_UA-mykyta-high` (Mykyta, speaker 0). Both voices are local. No download time is included.

Each observation uses a new browser process and profile. The popup is ready before the click. The high model is staged in IndexedDB before timing. No previous synthesis, loaded ONNX session or cached PCM is reused. The OS file cache is not flushed, so the model file can be warm. Output is muted. The harness records the first playing event between ends, ignoring repeated playing events for the same audio. It verifies the model and speaker. Startup is click to first playing, not browser launch to audio. No warm-session measurements were taken.

Milliseconds. Median averages the two central values. Nearest-rank p95 is the maximum for 10 starts and the 19th sorted observation for 20 transitions. All 20 measured runs completed on the first attempt in this series. Earlier exploratory windowed runs, including a worker discovery timeout and closed browser targets, are excluded.

| Voice | Start min–max | Start median | Start p95 | Transition min–max | Transition median | Transition p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| uk | 6063–8074 | 7281.5 | 8074 | 28–309 | 36.5 | 146 |
| uk_UA-mykyta-high | 11120–14723 | 11914.5 | 14723 | 1942–5719 | 3659.5 | 5678 |

| Pair | Lada start | Gap 1 | Gap 2 | Mykyta high start | Gap 1 | Gap 2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 7826 | 44 | 32 | 14723 | 5678 | 1997 |
| 2 | 6325 | 42 | 28 | 14523 | 5668 | 2572 |
| 3 | 7849 | 53 | 33 | 12038 | 5094 | 1942 |
| 4 | 8074 | 37 | 31 | 12682 | 4482 | 2519 |
| 5 | 7185 | 44 | 32 | 11120 | 4378 | 2731 |
| 6 | 6063 | 89 | 50 | 11791 | 4618 | 1993 |
| 7 | 6875 | 31 | 31 | 11657 | 5097 | 2294 |
| 8 | 7378 | 146 | 30 | 11436 | 4254 | 3065 |
| 9 | 6871 | 36 | 41 | 11615 | 4748 | 2116 |
| 10 | 7977 | 33 | 309 | 13318 | 5719 | 2430 |

Short Lada transitions are consistent with successful prefetch on this input. Event timings alone cannot establish perceived silence or attribute reported pauses to the UI. The high voice showed multi-second transitions. Results do not cover other high models. At n=10 the startup p95 is just the largest observed value. It is not a bound on future starts. Collect at least 20–30 independent starts per voice and mode and report uncertainty before adopting a tail target.

For Chrome 120 the default Playwright headless E2E launch previously timed out waiting for the extension worker. Use `$env:CHYTETS_HEADED = '1'` for the windowed E2E suite. Explicit `--headless=new` worked for this benchmark. The earlier timeout alone does not establish a normal browser startup failure.

### Mykyta high queue and rendered audio

Run `node test/startup-benchmark.mjs --probe` with the same setup. The optional `BENCH_RUNS` environment variable sets the number of repetitions. Only a temporary copy of the extension is instrumented. The probe routes the player element through an AudioWorklet, downmixes to mono and records the end times of 10 ms windows with RMS at least −50 dBFS. It outputs zeros to the destination. No microphone or system recording is used. Quiet time spans consecutive sub-threshold windows around the midpoint of each event gap. This includes low-level waveform edges. These are digital signal measurements before the device, not a listening test.

Three separate diagnostic runs on the same text and Mykyta high, in ms. The first traced synthesis and ends. The next two also sampled the queue on playing. One additional attempt timed out waiting 15 s for worker discovery before playback and was retried. Instrumented runs are excluded from the startup baseline.

| Run | Event gaps | AudioContext gaps | Quiet signal | Synthesis 2 / 3 | PCM duration 1 / 2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 7925 / 2383 | 7918 / 2380 | 8120 / 2740 | 9217 / 5929 | 1289 / 3564 |
| 2 | 5471 / 3000 | 5471 / 2999 | 5820 / 3290 | 6895 / 6285 | 1405 / 3286 |
| 3 | 5898 / 2092 | 5898 / 2092 | 6110 / 2410 | 7217 / 5621 | 1312 / 3518 |

All six transitions had zero future segments ready at end. At the next playing event there were also zero additional segments ready in the four directly sampled transitions. The next job began 33–35 ms before first playback. Later jobs reported zero model load time. The single client serializes inference and the player starts each segment as soon as possible. Each next synthesis took longer than the preceding audio. Increasing LOOKAHEAD above three cannot help this three-segment input because the entire text is already eligible. Waiting for a deeper initial buffer trades startup time for shorter gaps.

Each sentence fits within the existing 240-character split limit. Shorter chunks could lower time to first audio for long input, but add synthesis calls and can affect prosody. Test long sentences separately before changing segmentation.

### Mykyta high: one versus two inference clients

On the three-sentence input above, sequential WASM synthesis could not keep up with playback. The six earlier event gaps (2.09–7.93 s), AudioContext gaps (2.09–7.92 s) and quiet intervals (2.41–8.12 s) agree in scale. These measurements share a player and event boundaries. The RMS probe independently checks signal level, including quiet waveform edges before device output. A segment's RTF divides synthesis time by its **own** PCM duration. Comparing synthesis with the **preceding** PCM tests the prefetch deadline. Both depend on hardware, text, speed and voice.

On Windows with PowerShell, the same local model and Chrome path as above, run:

```powershell
$env:BENCH_RUNS = '3'
node test/startup-benchmark.mjs --compare
```

The benchmark copies the unpacked build into two temporary folders and instruments both with the same meter. The second copy starts two independent clients at once, one job per client, up to two WASM threads per session. Both load the same model separately. The first free client takes segment three. Playback stays in text order. This experiment exercises one uninterrupted session per profile. It does not implement production navigation or voice switching.

Three fresh-profile pairs, order A/B, B/A, A/B. A requests four WASM threads on one client. B requests two on each of two clients. Time columns are ms from click to first playing, ended to playing, quiet signal, and click to final ended. The timed series excludes an earlier failed prototype with a scheduler exception. These instrumented samples are separate from the startup baseline.

| Pair | Clients × threads | Start | Event gaps | Quiet intervals | Total | CPU seconds | CPU % | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 × 4 | 17007 | 9105 / 6045 | 9370 / 6410 | 40238 | 89.84 | 27.5 | 1327 |
| 1 | 2 × 2 | 22433 | 10288 / 8 | 10520 / 320 | 40595 | 91.8 | 28 | 1820 |
| 2 | 2 × 2 | 22635 | 6227 / 961 | 6450 / 1240 | 37490 | 89.42 | 29.5 | 1837 |
| 2 | 1 × 4 | 13608 | 8727 / 7851 | 8960 / 8100 | 38097 | 88.36 | 28.7 | 1321 |
| 3 | 1 × 4 | 15471 | 5265 / 3423 | 5450 / 3720 | 32137 | 78.14 | 30.1 | 1245 |
| 3 | 2 × 2 | 17522 | 5553 / 316 | 5830 / 630 | 31463 | 80.28 | 31.5 | 1821 |

CPU seconds are sampled cumulative CPU deltas across the test Chrome processes reported by CDP, from just before click until result collection (including the 250 ms meter drain). CPU percent divides by elapsed time and eight logical processors. Peak memory sums Windows working sets for the corresponding PIDs about every 500 ms, including the initial baseline. Shared pages can count more than once and short-lived peaks or processes may be missed. The Playwright and PowerShell processes are outside those totals.

Medians for A → B: startup 15471 → 22433 ms, pooled event gaps 6948 → 3257 ms, pooled quiet intervals 7255 → 3535 ms, full elapsed 38097 → 37490 ms, CPU seconds 88.36 → 89.42, CPU utilization 28.7% → 29.5%, sampled peak working set 1321 → 1821 MiB. The parallel first transition still took 5.55–10.29 s, while the second took 8–961 ms. The two jobs overlapped in all three B runs. This small sample supports retaining one client by default: the shorter second gap costs more startup time and memory, and total time changed little. No claim about other high voices or longer inputs follows from these three pairs.

### Decision: default concurrency for high voices

**Retain 1×4 by default.** One synthesis client owns one inference session and requests up to four WASM threads on isolated workers with shared memory. It falls back to one thread without isolation or shared memory. Keep 2×2 in the benchmark only. Revisit if a representative workload shows a repeatable improvement in click-to-first-audio and interruption time within the memory budget.

The measured trade-off on Mykyta high is a 6962 ms longer median wait for first audio and 500 MiB more median sampled peak working set for 2×2. The second transition improved, but the first still stalled in every pair. Median end-to-end time improved by only 607 ms and the direction varied by pair. Three pairs on one machine do not establish a general throughput gain. Other high voices inherit the default and remain unmeasured.

### Open question: why about 29% CPU?

The reported 28.7% covers the entire Chrome process group over the whole read. With eight logical processors this corresponds to about 2.3 logical processors on average. Four requested WASM threads are a ceiling for one inference session. The current number includes waits, loading and the last segment playing after synthesis. It cannot identify which operators, threads or resources limited throughput.

#### Profiling plan

1. **Reproduce the baseline.** Build once. Use the same pinned Chrome, processor, local files, sentence boundaries, speed and muted output. Run at least 10 paired repetitions per voice with `$env:BENCH_RUNS = '10'` and `node test/startup-benchmark.mjs --compare`. Alternate order, preserve failed attempts, record CPU frequency, power mode and competing load. Report paired deltas, medians and intervals by run. Treat gaps from the same run as clustered. Repeat separately for another installed high voice and for long input.
2. **Separate phases.** Timestamp model reads, verification, session creation, phonemization, ONNX run, PCM conversion, queue readiness and playback using the same clock. Compare fresh profiles with a second read on a retained session. Record OS cache policy. Compute CPU seconds per second of inference and per second of generated PCM alongside whole-read CPU. Compare next-job wall time with the preceding segment's playback budget.
3. **Locate the limiter.** On the isolated test browser, collect a Windows Performance Recorder CPU sampling and context-switch trace. Group by PID and thread in Windows Performance Analyzer, aligning job markers with renderer and WASM worker activity. Compare 1×1, 1×2, 1×4 and 2×2. A single running thread with idle peers suggests serial work. Runnable threads waiting for CPU indicate contention. Check hard faults, I/O and memory bandwidth before attributing a scaling plateau to memory. Confirm actual thread activity separately from the requested count.
4. **Measure memory precisely.** Record timestamped process creation and exit, baseline, model load, overlap and teardown. Use Windows working-set traces and per-page shared/private accounting at the same boundaries. Report summed resident sets, private working sets and deduplicated physical pages separately where available. Retain sampling frequency and missing-process counts. The existing 500 ms sum cannot establish an exact peak RSS.
5. **Evaluate long sentences separately.** Hold text, voice and rate fixed. Compare the current 240-character limit with shorter cuts at natural boundaries. Record first sound, cumulative quiet time, number of model calls, skipped symbols, total time and listener-rated phrasing. Keep short-sentence controls and verify that concatenating the pieces preserves words and punctuation.

### Extension worker discovery

A fresh profile is used on every attempt. The first run per temporary extension path discovers its host. Later runs reuse the host string only and still require a successful background STATE reply before setup. Logs distinguish discovery from readiness, with elapsed time since launch, build-path first use, run and attempt. After a 15 s discovery timeout the harness rechecks existing workers in the same profile after 500 ms and waits up to 30 s more. Full-run retries are logged separately.

Both first discoveries in the final comparison succeeded (1625 and 1241 ms from launch). All six readiness checks succeeded on the first attempt. The earlier 20/20 startup series and these six observations show that explicit new headless works for this test. A previous diagnostic discovery timeout remains unexplained. Every profile was fresh and only two discoveries were necessary in the comparison, so a correlation with cache state or first launch after build is unresolved.

## Technical references consulted
- Chrome Offscreen: https://developer.chrome.com/docs/extensions/reference/api/offscreen
- ONNX runtime web environment flags: https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html
- Original Piper voice catalog: https://huggingface.co/rhasspy/piper-voices
- Piper source: https://github.com/OHF-Voice/piper1-gpl
