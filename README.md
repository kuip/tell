# Tell

Fill out a form by voice. Tell uses the selected control to interpret what you say. “Paris” picks an option, “tomorrow” fills a date, and a sentence in a notes field becomes text.

## Try the web demo

Run `npm start` with Python 3 installed and open [the local demo](http://127.0.0.1:4173/). No package installation is needed. Use HTTPS on other hosts. The microphone requires a secure context and browser permission.

1. Select a field in the practice form. Start with Full name.
2. Choose an engine and language. Check the download size before pressing the microphone or Alt+V. First use downloads the selected model and a shared 1.9 MB voice detector.
3. Speak one phrase and press the microphone again. All engines can preview words as you speak. Larger models may take longer to update. Only the final result changes the form. Escape cancels recording.
4. Try “next field”, “go to destination”, “Paris”, “tomorrow”, “two”, “check” or “undo”. Enter a phrase in the transcript box to test the same behavior without a microphone or model download.

The demo uses English commands and formatting rules. The language selector changes speech recognition. Free text can be dictated in any listed language. Nothing is submitted. The model host receives download requests. Audio, form values and transcripts stay in the browser.

### GitHub Pages

The [Pages workflow](.github/workflows/pages.yml) uses **GitHub Actions** as the [Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) under **Settings → Pages → Build and deployment**. It runs the tests and deploys only `docs/` when the site or workflow changes on `main`. It also supports manual runs. The deployment reports the HTTPS demo URL.

Both WASM binaries ship with the site. The browser downloads models on demand. The page, manifest, worker and offline cache use relative URLs so the demo can run under a repository path such as `/tell/`.

## Browser runtime comparison

**TinyASR** is the default. It has the smallest download and showed the first words soonest in the English browser test. **Whisper Base** used the least processing time on the travel clip and supports the most languages. **Canary Flash** showed its first words about as quickly as Whisper. Use the language menu to check which languages each model covers. Parakeet chooses its own language automatically.

TinyASR uses [Telegram language packs](https://huggingface.co/TelegramMessenger/TinyASR) covering 24 languages. Each of the five other engines uses one multilingual Q4_K_M GGUF file. Weights are downloaded on demand. The [catalog](docs/engine/catalog.js) pins the revision, size and SHA-256 digest of every file.

| Model | Language selection | Download | Weights |
| --- | --- | ---: | --- |
| TinyASR (default) | 24 languages across packs | 31–39 MB | [Telegram](https://huggingface.co/TelegramMessenger/TinyASR) |
| [Cohere Transcribe 2.0 Nano](https://docs.cohere.com/docs/transcribe) | 14 languages | 334.7 MB | [GGUF](https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf) |
| [Whisper Base](https://huggingface.co/openai/whisper-base) | 99 languages | 58.9 MB | [GGUF](https://huggingface.co/handy-computer/whisper-base-gguf) |
| [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | Automatic, 25 languages | 485.4 MB | [GGUF](https://huggingface.co/handy-computer/parakeet-tdt-0.6b-v3-gguf) |
| [Canary 180M Flash](https://huggingface.co/nvidia/canary-180m-flash) | English, French, German, Spanish | 139.2 MB | [GGUF](https://huggingface.co/handy-computer/canary-180m-flash-gguf) |
| [Canary 1B v2](https://huggingface.co/nvidia/canary-1b-v2) | 25 languages | 735.5 MB | [GGUF](https://huggingface.co/handy-computer/canary-1b-v2-gguf) |

Download sizes exclude the detector. The Models dialog lists saved files and can remove them. Tell stores verified weights in Cache Storage, splitting large files into 64 MiB parts. The service worker caches the page and runtime files. If storage is unavailable or the browser evicts data, the next session may need to download files again.

All engines receive 40 ms frames of 16 kHz mono audio. The worker keeps one parsed model and detector in memory across recordings. Switching to another model on the next recording, removing downloads or closing the page releases them. Stopping or canceling clears the utterance. Each recording is limited to one minute.

The [Blood adapter](blood/recognizer.blood) exposes load, start, step and cancel operations for TinyASR (`tell_*`) and GGUF (`tell_gguf_*`). The [WASM patch](blood/wasm.patch) loads GGUF bytes directly in the worker and adds the encoder projection needed for Canary Flash. For TinyASR it uses SIMD multiplication and addition, specializes single-row matrix products and spaces full-sentence corrections 800 ms apart during continuous speech. Different rounding and correction timing can affect recognition.

### Live previews

Cohere, Whisper, Parakeet and both Canary models re-decode the current phrase as audio arrives. The [worker adapter](docs/engine/runtimes.js) asks for a draft after the voice detector has heard about half a second of speech. It then waits at least 800 ms of new audio between attempts. The interval grows to twice the last decode time for drafts over 400 ms and three times the decode time for drafts taking at least a second. If the worker is more than 120 ms behind, it skips speculative decoding while it catches up. Every audio frame still goes to the recognizer. Long uninterrupted phrases can have slower updates.

The `tell_gguf_preview` export reads the current audio without committing words or clearing the pending phrase. Drafts can include incorrect words, especially at the end. The normal recognition path runs at pauses and flushes remaining speech on Stop. It retains Whisper’s full-context retry and Parakeet’s second pass over gaps. Cancel discards the draft and audio. Subsequent recordings reuse the same loaded model.

### Accelerated WASM

All six engines share the [runtime](docs/engine/runtimes.js). It selects `stt-dot.wasm` when the browser supports the WebAssembly relaxed SIMD byte dot product and falls back to `stt.wasm` otherwise. Both builds use the same weights, preview scheduling rules and final decoder.

The [matrix kernel](blood/dot.c) computes up to four rows and sixteen outputs at once. It consumes the packed activations directly. Q4 weights fit in the instruction’s seven-bit input. For Q8 it splits the high bit from the other seven, then recombines the two sums. The kernel preserves the scale and rounding order. The [Blood patch](blood/dot.patch) and [linker wrapper](blood/link-dot.sh) accelerate groups of 32 through 4,096 weights in multiples of 32. Other sizes keep the portable calculation. In the English TinyASR pack most weights use groups of 64. The kernel accumulates both halves as integers before applying the shared scale once.

### Browser latency

Headless Chromium played the same 6.14 s synthetic English travel request through a simulated microphone on an Apple M1 Max. The browser used local copies of the verified weights. Live results are medians of three completed recordings per engine. Model loading finished before playback. All six engines use the accelerated build for the live timings. The pause-only browser column comes from earlier portable runs, one recording per engine and three for Whisper. TinyASR has always shown live previews.

| Engine | First text, pause-only | First text, live | Updates before Stop | Stop to form update |
| --- | ---: | ---: | ---: | ---: |
| TinyASR | — | 856 ms | 9 | 21 ms |
| Whisper Base | 6,298 ms | 991 ms | 7 | 1 ms |
| Canary Flash | 6,472 ms | 989 ms | 7 | 1 ms |
| Cohere Nano | 7,253 ms | 1,053 ms | 6 | 521 ms |
| Parakeet v3 | 8,337 ms | 1,182 ms | 4 | 1,479 ms |
| Canary 1B v2 | 9,173 ms | 1,203 ms | 4 | 1,173 ms |

First text measures time from playback to the first nonempty worker preview. Updates count changed, nonempty previews received before Stop. Stop latency measures time from clicking Stop at the end of playback to the form edit. The test checked that the form stayed unchanged until Stop. All six choices produced the expected final words. Individual drafts sometimes guessed the wrong ending.

### Effect of the optimized build

Each pair shows portable → accelerated for the same travel request, weights and machine. Whisper Base, Canary Flash and TinyASR were retimed on both builds. Cohere Nano, Parakeet v3 and Canary 1B v2 retain the earlier measurements with the original 32-weight kernel. Faster decoding can also let the worker refresh the preview more often.

| Engine | Browser first text (ms) | Browser updates | Browser Stop latency (ms) | Node processing (ms) |
| --- | ---: | ---: | ---: | ---: |
| TinyASR | 900 → 856 | 9 → 9 | 305 → 21 | 3,336 → 1,757 |
| Whisper Base | 1,059 → 991 | 6 → 7 | 153 → 1 | 3,126 → 1,365 |
| Canary Flash | 1,057 → 989 | 6 → 7 | 508 → 1 | 3,159 → 1,585 |
| Cohere Nano | 1,201 → 1,053 | 4 → 6 | 1,093 → 521 | 4,176 → 3,280 |
| Parakeet v3 | 1,573 → 1,182 | 2 → 4 | 2,176 → 1,479 | 5,881 → 3,793 |
| Canary 1B v2 | 1,676 → 1,203 | 2 → 4 | 3,047 → 1,173 | 7,858 → 4,981 |

The travel clip ends with 605 ms of silence. Whisper Base and Canary Flash could finish during that pause, which explains the 1 ms form update. To measure the wait immediately after speech, a second browser test pressed Stop at 5.531 s instead of 6.136 s, again using three recordings per build.

| Engine | Stop immediately, portable | Stop immediately, accelerated |
| --- | ---: | ---: |
| TinyASR | 523 ms | 241 ms |
| Whisper Base | 517 ms | 285 ms |
| Canary Flash | 1,092 ms | 332 ms |

### Processing and memory

The Node 23.8.0 benchmark fed the same WASM adapters a 3.00 s name clip and the travel request as fast as possible. Processing times are medians of five warm runs after one warm-up per clip. All five GGUF engines were also timed with live drafts disabled. Some benchmark runs overlapped other local checks, so small differences are inconclusive. Load time is one observation from unpacked bytes in memory. The timings exclude downloads, verification, microphone capture and WASM instantiation. Actual browser memory use can exceed WASM linear memory.

| Engine | Load once | Name, live | Travel, live | Travel, pause-only | Linear memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| TinyASR | 136 ms | 450 ms | 1,757 ms | — | 126 MiB |
| Whisper Base | 268 ms | 183 ms | 1,365 ms | 331 ms | 256 MiB |
| Canary Flash | 289 ms | 198 ms | 1,585 ms | 401 ms | 293 MiB |
| Cohere Nano | 887 ms | 398 ms | 3,280 ms | 955 ms | 775 MiB |
| Parakeet v3 | 875 ms | 767 ms | 3,793 ms | 1,364 ms | 989 MiB |
| Canary 1B v2 | 1,999 ms | 884 ms | 4,981 ms | 1,769 ms | 1,496 MiB |

Live previews require repeated decoding. Total processing time includes work performed while the user speaks. The browser timings above show how much work remains after Stop.

All six choices recognized “Alice Smith”. On the travel clip TinyASR sometimes produced “fly to Paris” in Node. TinyASR adjusts its revision timing to decoder speed. With a controlled clock, the two Blood builds gave identical TinyASR drafts and final text. The five GGUF models produced “flight to Paris”. Punctuation varied. Two synthetic English clips are insufficient to rank accuracy across languages, speakers or recording conditions.

### Build and benchmark

To rebuild both modules, use Blood 0.0.23 and LLVM with wasm32 support. Put `clang`, `llvm-nm` and `wasm-ld` on the build path. The optimized linker wrapper uses the Blood 0.0.23 wasm32 slice ABI. Run `blood/build.sh /path/to/blood-stt` with [this upstream source revision](https://github.com/forktheseguys/blood-stt/tree/31197d868e3adea8fa105a90e8cd4e63454e080d). The script builds in a temporary directory and leaves the upstream source untouched.

Run the [streaming benchmark](bench/stream.mjs) with a local model, detector, language code and one or more signed 16-bit little-endian mono PCM files sampled at 16 kHz. Compressed and unpacked models are supported.

```sh
node bench/stream.mjs en-ru-uk.tzf.gz silero_vad.onnx.gz en short.raw long.raw
node bench/stream.mjs whisper-base-Q4_K_M.gguf silero_vad.onnx.gz en short.raw long.raw
node bench/stream.mjs --pauses whisper-base-Q4_K_M.gguf silero_vad.onnx.gz en short.raw long.raw
node bench/stream.mjs --portable cohere-transcribe-2.0-nano-Q4_K_M.gguf silero_vad.onnx.gz en short.raw long.raw
node bench/stream.mjs cohere-transcribe-2.0-nano-Q4_K_M.gguf silero_vad.onnx.gz en short.raw long.raw
node bench/stream.mjs parakeet-tdt-0.6b-v3-Q4_K_M.gguf silero_vad.onnx.gz auto short.raw long.raw
node bench/stream.mjs canary-180m-flash-Q4_K_M.gguf silero_vad.onnx.gz en short.raw long.raw
node bench/stream.mjs canary-1b-v2-Q4_K_M.gguf silero_vad.onnx.gz en short.raw long.raw
```

The benchmark uses the same feature probe as the browser and prints the selected runtime. Filenames do not affect selection. `--portable` forces the original WASM build and can be combined with `--pauses`. `--pauses` disables live drafts for any GGUF model to measure the original behavior with identical weights. `previewUpdates` counts distinct consecutive nonempty previews before the final call. `audioMsToFirstPreview` measures how much audio the engine consumed before emitting text. `finishCallMs` times only the final decoder call. `estimatedFirstPreviewMs` and `estimatedStopToTextMs` simulate a serial worker fed at playback speed using each measured frame cost. They exclude browser scheduling and UI work. `linearMemoryMiB` reports the size of WASM linear memory.

## Architecture

The web demo runs as a static site with no backend, API key or build step.

- **Web** — The practice form, microphone controls, model management and transcript preview exercise the same field operations. A normal page can control its own form. Support for unrelated websites belongs in the extension.
- **Speech** — An AudioWorklet supplies 16 kHz mono samples. A dedicated worker runs the selected model through [blood-stt](https://github.com/forktheseguys/blood-stt) compiled to WebAssembly. This keeps the interface responsive without requiring cross-origin isolation. The catalog maps each engine and language to a verified model download.
- **Field handling** — Keep command parsing, selection, date and number conversion, and undo independent of the recognizer. Apply only final text to the chosen control. Preserve the selection and dispatch input and change events. Leave ambiguous values for correction. Never dictate into passwords or submit a form automatically.
- **Native runtime (planned)** — Use [blood-stt](https://github.com/forktheseguys/blood-stt) as the single native provider for TinyASR, Cohere Transcribe, Parakeet, Whisper and Canary. It already speaks a common process protocol.

## Roadmap

1. **Web demo** — Test real recognition, form controls, language packs, microphone denial and keyboard operation. Expand to rich text, time, range and radio controls. Add localized parsers, automatic language detection and separate shortcuts for literal dictation and commands.
2. **SDK** — Expose a small JavaScript API to attach Tell to an existing form. Support custom controls and framework-managed inputs. Keep the demo as the SDK integration test.
3. **Extension** — Add a Manifest V3 host with user-initiated access, per-site settings, frame and shadow DOM support, and a Native Messaging bridge to blood-stt. Filter engines by language and show whether processing is local. Any future remote provider must require explicit opt-in.
4. **Desktop** — Reuse the native provider for system-wide dictation.

## Development

Run `npm test` for the unit tests. Set `TELL_TEST_DOT=1` with wasm32 Clang and a relaxed SIMD runtime to compare Q4 and Q8 products against scalar arithmetic. Set `TELL_TEST_PACKS` to the directory containing `en-ru-uk.tzf.gz` and `silero_vad.onnx.gz` to include the real TinyASR session test. Also set `TELL_TEST_GGUF` to a directory containing the five GGUF files named in the catalog to check their digests, initialization, cancellation and reuse. Set `TELL_TEST_SPEECH` to a 16 kHz mono signed 16-bit little-endian PCM file with at least six seconds of continuous English speech to check live previews, cancellation and agreement with pause-only decoding for all five GGUF models. With the English pack and relaxed SIMD available, this also compares TinyASR drafts and final text on both builds using the same simulated clock. For browser testing, verify model download, cached startup, live preview, cancellation, correction and undo. Check the page under a non-root URL as well as on localhost.

See [audio and model attribution](docs/vendor/NOTICE.txt), the [blood-stt license](docs/vendor/blood-stt/LICENSE), [attribution](docs/vendor/blood-stt/NOTICE), [third-party sources](docs/vendor/blood-stt/THIRD-PARTY.md) and [Blood runtime license](docs/vendor/blood-stt/BLOOD-LICENSE).
