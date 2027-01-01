# Tell

Fill out a form by voice. Tell uses the selected control to interpret what you say. “Paris” picks an option, “tomorrow” fills a date, and a sentence in a notes field becomes text.

## Try the web demo

Run `npm start` with Python 3 installed and open [the local demo](http://127.0.0.1:4173/). No package installation is needed. Use HTTPS on other hosts. The microphone requires a secure context and browser permission.

1. Select a field in the practice form. Start with Full name.
2. The demo starts with TinyASR set to English. Opening the page prepares the selected model and shared 1.9 MB voice detector. Changing the engine or language immediately fetches any missing files. You can cancel the download or retry it without turning on the microphone.
3. Say one answer and pause. Tell reads the next field with a local English voice if available and starts listening again. An invalid answer keeps you on the current field. Escape cancels the prompt or recording.
4. Try “skip”, “back”, “go to destination”, “Paris”, “tomorrow”, “two”, “check” or “undo”. Enter a phrase in the transcript box to test the same behavior without using the microphone. You can cancel the model download and keep typing.

The demo uses English commands and formatting rules. The language selector changes speech recognition. Free text can be dictated in any listed language. Nothing is submitted. The model host receives download requests. Audio, form values and transcripts stay in the browser.

### GitHub Pages

The [Pages workflow](.github/workflows/pages.yml) uses **GitHub Actions** as the [Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) under **Settings → Pages → Build and deployment**. It runs the tests and deploys only `docs/` when the site, extension, package scripts or workflow change on `main`. It also supports manual runs. The deployment reports the HTTPS demo URL.

The WASM binaries and WebGPU shaders ship with the site. The browser downloads the selected model when the page opens or the selection changes. The page, manifest, worker and offline cache use relative URLs so the demo can run under a repository path such as `/tell/`.

## Chrome extension

The [Chrome extension guide](docs/extension.html) includes installation steps and a practice form. In **Navigation** mode with the panel open, Tell adds a purple number beside editable inputs, textareas, rich-text editors and native selects. The same seven engines, language options, live previews and model manager run in an iframe in [Chrome’s side panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel). Opening Tell narrows the webpage, including fixed headers and full-width forms. Closing it restores the available width. Chrome controls the side and width. To keep the form on the left, choose **Right** in [Settings → Appearance → Side panel](https://support.google.com/chrome/answer/13156494?hl=en).

Choose **Navigation**, **Dictation** or **Chat** from **Mode**. While Tell is listening, say **“change to mode navigation”**, **“change to mode dictation”** or **“change to mode chat”** on its own. The command takes priority over form answers and dictated text. Tell remembers your choice. New installations start in Navigation. An explicitly enabled Dictation switch carries over from an older version.

### Fill a form in Navigation

1. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select [`extension/`](extension/). The folder includes the runtime and styles. For an existing installation, update the same directory and click **Reload** on Tell. See [Chrome’s installation guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked).
2. Reload a form. Click Tell’s toolbar icon to show or hide the panel. In **Navigation**, click a field or its number. You can also press **Alt+V** in a field to open Tell and select it. Tell preserves any text selection for replacement. If the site replaces the field while resizing, the panel stays open and asks you to select the field again.
3. **Listen automatically** is on by default. Choose **Allow** in the first-use microphone setup tab, then **Return to form**. Tell prepares the selected model when the panel opens and starts listening once the microphone is allowed and the model is ready. With Tell open, click or Tab into another field to dictate there. Turn off **Listen automatically** to choose the engine and language and start recordings manually.
4. Say your answer once, even if it’s a single word. With automatic listening on, Tell applies the final transcript after about a second of silence. For longer dictation with pauses, turn off **Listen automatically**. For text, **Stop listening** leaves the transcript in the panel for review. Edit it or type your own text, then choose **Insert text**.
5. In a number field such as Travelers, say “two” and pause to enter 2 automatically. Tell checks the allowed range and step. For a native select, date, time, local date and time, month or week, wait for the choices, say an answer and pause. Say a label or “option two” for a list. “Today” and “now” both use the current local date. A date-time field also gets the current hour and minute. For a specific time, try “next Friday at two thirty PM”. Tell checks the field’s current options and constraints before applying the final answer. If it doesn’t match, Tell repeats the answer and choices and listens again on the same field. In manual mode use **Stop listening** to finish and **Start listening** to retry.
6. With **Listen automatically** on, a valid answer moves focus to the next supported field in the same form. Tell reads the next field’s label before listening. An invalid answer keeps focus on the same field for another try. Tell stops at the end without submitting.
7. For a checkbox, say “yes”, “checked” or “on” to select it and “no”, “unchecked” or “off” to clear it. A required checkbox must be checked to continue.
8. **Clear** discards the transcript and stops any active recording. **Undo** reverses the last answer, including after an automatic move to the next field. **Escape** or switching fields cancels an unfinished recording.
9. Say **“back”** to hear the previous field and its current value. A new answer replaces the entire value. Say **“skip”** to keep it and move forward. At either end of the form Tell stays on the current field.

### Dictate at the cursor

Click where the text should go or select the words to replace. Press **Alt+V** (**Option+V** on Mac) to open Tell. Choose **Dictation** for writable textareas and editable blocks, including those inside forms. Tell inserts phrases like “back”, “page down” and “click Send” as text. Choose **Navigation** to advance through a form.

Say **“comma”**, **“period”**, **“question mark”** or **“exclamation mark”** to insert punctuation at the cursor. For example, “Hello comma world exclamation mark” gives “Hello, world!” With TinyASR, saying “comma” within the phrase works more reliably than saying it alone.

Say **“new line”** for a line break or **“new paragraph”** for a new paragraph, on its own or within a phrase. In plain text and Markdown, a new paragraph leaves a blank line. In rich text, Tell uses the editor’s line break and paragraph actions. Tell adds a space between sentences. To insert the words “new line” literally, type them into the transcript.

In **Dictation**, Tell skips the editor’s name, instructions and contents, even with **Auto-read** on. With **Listen automatically** on, Tell starts listening immediately. Each pause inserts a phrase and starts listening again at the cursor. Press **Esc** to stop. With automatic listening off, click **Start listening**, then **Stop listening** to review. Changing the mode from the dropdown while a transcript is visible leaves it for review.

In HackMD, place the cursor on the Markdown side in Edit or Both mode. In Google Docs, click inside the document in editing mode. Tell [sends plain text](extension/editors.js) to these editors through their paste handlers without changing the system clipboard. Check the first insertion in Google Docs, since Tell cannot verify the resulting document text. If the editor declines a paste, the transcript stays available to copy. Use the editor’s own **Undo** for rich text, HackMD and Google Docs.

### Chat by voice

Tell switches to **Chat** automatically on [ChatGPT](https://chatgpt.com/), [Claude](https://claude.ai/) and [Gemini](https://gemini.google.com/). You can override the mode on that page by voice or dropdown. Your preferred mode for other sites stays the same. On other chat sites, choose **Chat**. Tell looks for the message box. If needed, click it.

With **Listen automatically** on, dictate one or more phrases, pausing after each. Check the draft, pause, say **“Send”** by itself, then pause again for about a second. Tell accepts both **“Send.”** and **“Send...”**. “Please send this” and “Hello, send” stay in the draft. With manual listening, stop after the pause. A preview, typed transcript or replacement that says “Send” cannot send the message.

Tell activates a single enabled Send button associated with the message box. You can also click **Send** in Tell to submit the draft already in the chat box. The speaker beside the chat name reads the latest reply again. On supported pages, Tell reads new replies in a local voice even if you sent the prompt yourself. It pauses the microphone during playback and resumes automatic listening afterward. Press **Esc** to stop playback. Leave the website’s own voice mode off when using Tell. The website receives your text through its usual composer.

If you update the extension while a conversation is open, save any draft and reload the page to reconnect Tell.

The [chat adapter](extension/chat.js) recognizes replies on ChatGPT, Claude and Gemini as well as common chat logs. It skips existing history and identified outgoing messages. Sites vary in how they mark message authors and streaming. Where a completion signal is missing, Tell waits for the text to settle. Check the draft and use the site’s controls if Tell cannot identify the composer or Send button.

### Word and phrase mappings

Open **Settings** and enter **What Tell heard** and **Replace with**. Choose **All models** or one model, then **Add mapping**. Leave the replacement empty to remove a phrase. Edit a row directly, move it with the arrows, or use the trash button to remove it. Changes save locally and apply in open panels.

Rules match whole words or phrases regardless of capitalization. Tell applies each matching rule once in list order to final speech before commands and formatting. For example, a TinyASR rule changing “chat gee pee tee” to “chat GPT” can feed an **All models** rule changing “chat GPT” to “ChatGPT”. The model used for the recording controls which rules apply. Use **Anywhere** to replace words inside a sentence. **On its own** matches a complete utterance in any mode. **Navigation only** matches a complete utterance in Navigation. TinyASR starts with five editable rules. Three correct “change the mode” for the mode names. Two treat the isolated phrases “pay job” and “put a job” as “page up” in Navigation. Remove those rules if you use those phrases as form answers. Explicit mode commands take priority. A mapping cannot trigger the spoken Send command.

### Navigate by voice

Choose **Navigation** to show field, link and button numbers. Say **“page down”** or **“page up”** to move one screen at a time. The other modes hide the numbers and their key. Each group starts at 1. With **Listen automatically** on, Tell listens for commands as soon as you open the panel, even without a selected input. Wait for **Listening…** and say “go to link 3” or “press button 2”. Closing the panel stops listening and hides all three groups.

| Pages show | Say | Result |
| --- | --- | --- |
| Purple fields | “Go to field five” or “go to field number five” | Leave the current value intact, focus the requested field and listen. |
| Teal links | “Go to link six” or “go to the first link, new tab” | Follow the link or open it in a new tab. |
| Amber buttons | “Press button 2”, “click Send”, “press Reset button” or “tap Undo” | Activate the button. Use a number if the name is ambiguous. |

In Navigation, Tell treats phrases beginning with “go to” as navigation, including “go to example dot com”. Only a final transcript can trigger a command. A button can submit or reset the form immediately. If no page button matches “tap Undo”, Tell uses its own Undo when available.

### Open a website

Type, paste or dictate an address in **Go to URL** below the transcript controls. Say “example dot com” or “example dot com slash help”. Only a final transcript or a typed edit starts the two-second wait. Each edit restarts it. Press **Escape** to cancel. Tell opens HTTP and HTTPS addresses in the panel’s current tab and defaults to HTTPS. TinyASR uses its local WASM decoder for URL dictation.

In Navigation, Tell focuses the first available field in tab order after the page loads. With **Listen automatically** on, the microphone starts after the prompt. Tell waits up to ten seconds for a form to appear. Opening a page outside **Go to URL** does not start this sequence.

### Hear a field description

Open the gear in the Tell panel or choose **Extension options** in Chrome. Turn on **Auto-read fields on focus** to hear field labels and instructions as you click, Tab or Shift+Tab between supported controls. The **Auto-read** shortcut in the panel controls the same setting. Tell saves it locally and leaves it off on new installs.

With the panel closed, Auto-read waits for a click or Tab. Loading a page or having a site focus a field stays silent. A draft waiting for review stays with its field until you insert or clear it, or explicitly choose another field’s number or press **Alt+V**. Click the speaker beside the field name to read it on demand or stop playback. Field prompts run only in Navigation. Chat reads replies independently of this setting.

Tell uses [Chrome’s text-to-speech API](https://developer.chrome.com/docs/extensions/reference/api/tts) with local system voices. It tries to match the field or page language. It reads the field label and linked help text (`aria-describedby` or `aria-description`), falling back to the title or placeholder. It reads the current value only when you say “back” or “previous field”. For lists it announces the available option labels. For dates and times it reads short lists of allowed values or describes the range and step. If no local voice is available, you can still dictate.

### Troubleshooting

If access is blocked, open **Chrome microphone settings** in the setup tab. [Allow Tell or remove its blocked entry](https://support.google.com/chrome/answer/2693767?hl=en), then choose **Try again**. On macOS, check that **System Settings → Privacy & Security → Microphone** allows Google Chrome.

The extension runs on HTTP and HTTPS pages where Chrome permits it, including embedded forms. It supports text, search, telephone, URL, email, number, date, time, local date and time, month and week inputs, textareas, checkboxes and native select menus. Passwords, disabled or read-only fields and controls marked for one-time codes or payment cards are excluded. Chrome internal pages and closed shadow roots can limit functionality.

The [content script](extension/fields.js) keeps the selection and undo value in the form’s document. The [relay](extension/relay.js) opens a tab-specific dock. The [panel](extension/panel.js) sends the final text to the selected document through Chrome’s extension messaging API. The extension checks for intervening edits and dispatches input and change events. Filling fields stops at the end of a form. Explicit button commands and Chat’s “Send.” can submit content. Recognition runs locally with verified weights downloaded from Hugging Face on demand. Audio stays on the device. Sites can see text inserted into their fields.

The [Tell playground](https://kuip.github.io/tell/) and extension share verified models in the same regular Chrome profile. Changing the model or language in either interface updates the other. If their saved settings differ on first connection, the extension’s selection takes precedence. An active recording finishes with its original model and language. The playground uses the extension’s cache even when the panel is closed. If a model was downloaded on the website before you installed the extension, select it on the playground once after installation to import it locally. The original page copy stays available until removed. The playground’s Models dialog shows the storage locations. Remove shared files through **Manage models** in the extension. Without the extension, the playground continues to use its own cache.

The [storage frame](extension/models.js) accepts requests from the Tell playground for specific model hashes in the bundled catalog. The extension verifies imported files before saving them, and the playground verifies the bytes it receives. Both interfaces use a per-file lock to prevent simultaneous downloads. To test sharing, set `TELL_TEST_PACKS` to the TinyASR fixture directory and run `npm run test:sharing`. Set `TELL_TEST_GGUF` to include the multi-part Parakeet test.

### Extension build and tests

Run `npm run test:modes` for an offline Chrome panel test with simulated speech and chat pages. Run `npm run test:mappings` for the Settings editor, persistence and ordering.

Edit shared styles and speech code in `docs/`. Run `npm run build:extension` with Node.js 22 or newer to refresh `extension/runtime/` and create the distribution folder `build/tell-chrome/`. The build needs no package installation. With the zip utility available, run `npm run package:extension` to also create `build/tell-chrome.zip` and the copy served by the guide in `docs/`. The Pages workflow runs this packaging step before publishing. The unit tests check that the bundled assets match the originals.

Run `npm run test:extension` with [Playwright and Chromium](https://playwright.dev/docs/chrome-extensions) installed. The test loads `extension/` in a temporary browser profile and checks microphone setup and recovery, page resizing, graphics with image loading disabled, and form editing. Set `TELL_TEST_PACKS` as described below and `TELL_MIC_WAV` to a WAV recording of “Alice Smith” to include microphone playback and real local transcription. Set `TELL_EXTENSION_DIR` to test an extracted package.

Run `npm run test:commands` with `TELL_TEST_PACKS` to check numbered controls and automatic listening on fresh and reopened panels. For a speech test, set either `TELL_LINK_WAV` to a recording of “go to link three” or `TELL_BUTTON_WAV` to a recording of “press button two”. The commands act on a local test page.

Run `npm run test:editors` for cursor insertion, native undo, stale edits and a simulated Google Docs input frame. Set `TELL_CODEMIRROR` to a local `@hackmd/codemirror` package directory to exercise both CodeMirror 5 input modes. Set `TELL_TEST_PACKS` and `TELL_MIC_WAV` as above to check repeated dictation.

## Browser runtime comparison

**TinyASR** with English selected is the default in both the demo and extension. The first download includes the English pack and voice detector (35.3 MB total). The demo and extension restore your shared model and language before downloading any files. **TinyASR** has the smallest download and showed the first words soonest in the English browser test. **Whisper Base** used the least processing time on the travel clip and supports the most languages. **Canary Flash** showed its first words about as quickly as Whisper. Use the language menu to check which languages each model covers.

TinyASR uses [Telegram language packs](https://huggingface.co/TelegramMessenger/TinyASR) covering 24 languages. Five engines use multilingual Q4_K_M GGUF files. Qwen uses a single multilingual Q4_K GGUF file. Weights are downloaded on selection. The [catalog](docs/engine/catalog.js) pins the revision, size and SHA-256 digest of every file.

| Model | Language selection | Download | Weights |
| --- | --- | ---: | --- |
| TinyASR (default) | 24 languages across packs | 31–39 MB | [Telegram](https://huggingface.co/TelegramMessenger/TinyASR) |
| [Cohere Transcribe 2.0 Nano](https://docs.cohere.com/docs/transcribe) | 14 languages | 334.7 MB | [GGUF](https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf) |
| [Whisper Base](https://huggingface.co/openai/whisper-base) | 99 languages | 58.9 MB | [GGUF](https://huggingface.co/handy-computer/whisper-base-gguf) |
| [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | Automatic, 25 languages | 485.4 MB | [GGUF](https://huggingface.co/handy-computer/parakeet-tdt-0.6b-v3-gguf) |
| [Canary 180M Flash](https://huggingface.co/nvidia/canary-180m-flash) | English, French, German, Spanish | 139.2 MB | [GGUF](https://huggingface.co/handy-computer/canary-180m-flash-gguf) |
| [Canary 1B v2](https://huggingface.co/nvidia/canary-1b-v2) | 25 languages | 735.5 MB | [GGUF](https://huggingface.co/handy-computer/canary-1b-v2-gguf) |
| [Qwen3-ASR 0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) | 30 languages | 511.2 MB | [Q4_K GGUF](https://huggingface.co/sakasegawa/Qwen3-ASR-0.6B-GGUF) |

Download sizes exclude the detector. The Models dialog lists saved files and can remove them. Tell stores verified weights in Cache Storage, splitting large files into 64 MiB parts. The service worker caches the page and runtime files. If storage is unavailable or the browser evicts data, the next session may need to download files again.

All engines receive 40 ms frames of 16 kHz mono audio. The worker keeps one parsed model and detector in memory across recordings. Switching to another model, removing downloads or closing the page releases them. Listening waits for a pending transfer and uses the verified selection. If a download fails or is canceled, use the download button to start it again. Stopping or canceling clears the utterance. Each recording is limited to one minute.

The [Blood adapter](blood/recognizer.blood) exposes load, start, step and cancel operations for TinyASR (`tell_*`) and GGUF (`tell_gguf_*`). The [WASM patch](blood/wasm.patch) loads GGUF bytes directly in the worker and adds the encoder projection needed for Canary Flash. For TinyASR on the CPU it uses SIMD multiplication and addition, specializes single-row matrix products and spaces full-sentence corrections 800 ms apart during continuous speech. Different rounding and correction timing can affect recognition.

### Qwen3-ASR compared with the other engines

The [browser benchmark](bench/webgpu.mjs) ran in headless Chrome 159 on an Apple M1 Max. Times are median worker processing times for a **5.531 s** synthetic English travel request, with one warm-up and three timed runs per backend. Audio was queued immediately in 40 ms frames. Downloads, loading, real-time playback and form insertion are excluded. GGUF drafts were off. TinyASR still performs streaming revisions. The benchmark checks that the GPU actually ran and rejects unexpected CPU fallback.

| Model | WASM | WebGPU | Sentence word errors | Short answers and commands correct |
| --- | ---: | ---: | ---: | ---: |
| Whisper Base | 281 ms | 69 ms | 4/105 | 5/6 |
| Parakeet v3 | 1,072 ms | 94 ms | 0/105 | 6/6 |
| Canary Flash | 345 ms | 101 ms | 0/105 | 4/6 |
| Cohere Nano | 691 ms | 114 ms | 0/105 | 6/6 |
| Canary 1B v2 | 1,696 ms | 199 ms | 0/105 | 6/6 |
| **Qwen3-ASR 0.6B** | **3,788 ms** | **311 ms** | **0/105** | **6/6** |
| TinyASR EN-RU-UK | 1,438 ms | 1,272 ms | 2/105 | 3/6 |

[Per-clip transcripts and errors](bench/qwen.csv) cover a separate set of 12 synthetic English sentences across six voices, plus “Christian”, “two”, “today”, “now”, “go to link three” and “press button two”. Both backends had the same scores. Each clip was recognized once per backend without field-specific retries. Scoring ignores case and punctuation, treats 2 and 3 like their spoken forms, and counts word insertions, deletions and substitutions. Short clips must match in full. These samples cannot establish accuracy with other languages, microphones or speakers.

Qwen processed the travel clip about 12.2 times faster on WebGPU than on WASM. Parakeet and Cohere achieved the same scores with less processing time. In a separate Qwen WebGPU run at playback speed, the first draft appeared at 743 ms, 11 previews arrived before Stop, and final text arrived 310 ms after Stop. That live run is a single observation.

The [Qwen graph](docs/engine/qwen-graph.js) uses the 511,168,128-byte Q4_K file for both backends. It includes the tokenizer, audio encoder, projector and decoder. Tell extracts 128-bin log-mel frames in WASM and uses the same Silero voice detector as the other models. Each one-second chunk passes through three convolutions. Encoder attention spans up to eight seconds. For longer speech, Tell splits near a quiet point and carries the remaining audio forward. A split within a word can affect transcription. The decoder processes the language prompt and audio together, then reuses cached keys and values for each new token.

### Live previews

Cohere, Whisper, Parakeet and both Canary models re-decode the current phrase as audio arrives. The [worker adapter](docs/engine/runtimes.js) asks for a draft after the voice detector has heard about half a second of speech. On WebGPU, it waits at least 320 ms of new audio between drafts. It measures the entire preview, including the GPU wait and token generation. The estimate rises immediately when a draft takes longer. When processing speeds up, each new measurement replaces 35% of the estimate. The interval is twice the estimate, rising to three times the estimate at one second. WASM keeps its 800 ms minimum and uses the last decode time. The scheduler resets at the start of each recording. If the worker is more than 120 ms behind, it skips speculative decoding while it catches up. Every audio frame still goes to the recognizer. Long uninterrupted phrases can have slower updates.

The `tell_gguf_preview` export reads the current audio without committing words or clearing the pending phrase. Drafts can include incorrect words, especially at the end. The normal recognition path runs at pauses and flushes remaining speech on Stop. It retains Whisper’s full-context retry and Parakeet’s second pass over gaps. Cancel discards the draft and audio. Subsequent recordings reuse the same loaded model.

### WebGPU and recovery

The demo and extension automatically try WebGPU for all seven models. The [worker](docs/engine/worker.js) requires a hardware adapter and enough buffer space. The six Blood engines also need WebAssembly relaxed SIMD and JS Promise Integration for GPU use. Qwen calls WebGPU directly and requires baseline WASM SIMD for its audio frontend. TinyASR also needs Float16Array. If GPU setup fails, Tell loads the usual WASM runtime. If the device fails during dictation, Tell [replays the current recording](docs/engine/recognition.js) in that runtime, suppresses duplicate previews and stays on the CPU until the worker is replaced. Stop waits for pending frames. Cancel clears the replay buffer.

### GGUF models on WebGPU

The [GGUF reader](docs/engine/gguf.js) supports all six pinned files. The [WebGPU runtime](docs/engine/gguf-gpu.js) groups weights by layer and keeps the original quantization. The [WGSL kernels](docs/engine/gguf.wgsl) unpack matrix tiles during multiplication. Intermediate activations stay on the GPU. The model download and cache format are unchanged.

- Whisper Base runs both convolutions, positional embeddings, Transformer blocks and the final encoder normalization on WebGPU.
- Parakeet v3 and both Canary models use FastConformer with relative position attention, convolution and feed-forward layers.
- Cohere Nano uses FastConformer with rotary attention, per-head RMS normalization and gated feed-forward layers.

For the five Blood GGUF engines, the [decoder bridge](blood/decoder.patch) sends normalized features and the language prompt to WebGPU. The [decoder graph](docs/engine/decoder.js) reads the encoder output directly on the GPU. The [token kernels](docs/engine/decoder.wgsl) perform projection, token prediction and greedy selection. They use subgroup reductions when a 32-thread workgroup fits in a subgroup and shared memory otherwise.

- Whisper, Cohere and both Canary models cache the audio keys and values once per pass and extend the self-attention cache after each token. Whisper supports automatic language selection and suppresses disallowed tokens. Cohere shares keys and values across groups of heads.
- Parakeet runs both LSTM layers, the joint network and token duration selection on the GPU. A blank advances through the audio without changing the prediction state.

The worker reads back token IDs every three Qwen steps, six other Transformer steps or sixteen Parakeet steps, including frame indices for Parakeet. It checks bounds and repeated phrases. WASM handles voice detection and feature extraction. Qwen uses JavaScript for prompt construction and byte decoding. The worker retains the original GGUF buffer for CPU recovery. GPU weight sizes exclude scratch buffers, WASM memory and the retained model.

#### WebGPU kernel optimization measurements

Each pair compares the original WebGPU encoder and decoder with the optimized WebGPU path. The [matrix kernels](docs/engine/gguf.wgsl) interleave rows in shared memory, read and write four values together and unpack Q4_K and Q5_K scales using word operations. The [graph](docs/engine/gguf.js) dispatches related attention projections together. The [decoder](docs/engine/decoder.wgsl) reuses quantization metadata across a block, splits the weighted value sum across threads and searches the vocabulary in parallel blocks of 512 tokens. Tied scores still select the lowest eligible ID.

The [benchmark](bench/webgpu.mjs) used headless Chrome 159 on an Apple M1 Max with the same 5.531 s synthetic travel request and one warm-up per configuration. Each measurement excludes model loading, microphone capture and form updates. Processing measures total worker time with audio queued immediately and drafts off (`BACKENDS=gpu LIVE=0 PACE=0 RUNS=7`, median of seven). Stop to final and changed drafts use audio paced at 40 ms per frame with adaptive previews (`BACKENDS=gpu RUNS=3`, median of three). The live baseline comes from the completed GPU decoder runs below. The scheduler was unchanged.

| Model | Processing (ms) | Reduction | Stop to final (ms) | Reduction | Drafts |
| --- | ---: | ---: | ---: | ---: | ---: |
| Whisper Base | 122 → 67 | 45% | 110 → 70 | 36% | 12 → 12 |
| Canary 180M Flash | 140 → 100 | 29% | 128 → 94 | 27% | 14 → 14 |
| Cohere Nano | 148 → 110 | 26% | 139 → 100 | 28% | 13 → 13 |
| Parakeet TDT v3 | 119 → 91 | 24% | 109 → 86 | 21% | 13 → 13 |
| Canary 1B v2 | 272 → 199 | 27% | 263 → 187 | 29% | 11 → 12 |

Each model matched its prior final transcript on this recording. Timing and floating-point rounding can vary across devices. One recording cannot establish general recognition accuracy.

#### GPU token decoder measurements

These results predate the kernel optimizations above. Each pair shows **WASM decoder → WebGPU decoder**, both with the same WebGPU encoder and the same adaptive scheduler. I ran the local [worker benchmark](bench/webgpu.mjs) in headless Chrome 159 on an Apple M1 Max. Each backend used its own browser process. The input was a synthetic 5.531 s English travel request with Stop immediately after speech. Each model used English except Parakeet, which detects the language automatically.

First text, drafts before Stop and Stop to final are medians of three warm runs with 40 ms frames delivered at playback speed. Drafts count changes to nonempty text. The no-drafts column measures total worker time with audio sent immediately and live previews off, using five warm runs. It includes the encoder and feature extraction. Each series had one untimed warm-up. Measurements exclude loading, microphone capture and form updates.

| Engine | First text (ms) | Drafts | Stop to final (ms) | No drafts (ms) | GPU weights (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Whisper Base | 917 → 913 | 12 → 12 | 121 → 110 | 139 → 125 | 17.4 → 54.3 |
| Canary 180M Flash | 943 → 934 | 14 → 14 | 156 → 128 | 175 → 141 | 80.9 → 132.6 |
| Cohere Nano | 963 → 960 | 13 → 13 | 187 → 139 | 177 → 144 | 211.5 → 266.6 |
| Parakeet TDT v3 | 965 → 964 | 13 → 13 | 118 → 109 | 125 → 117 | 444.6 → 462.7 |
| Canary 1B v2 | 1031 → 1016 | 10 → 11 | 322 → 263 | 325 → 273 | 594.2 → 701.0 |

All five models matched the final text of their respective WASM decoders on this clip. The sample is too small to establish recognition accuracy or predict performance on other devices. GPU weights grew by 18–107 MiB. Scratch space with GPU decoding was 16 MiB for Whisper, 64 MiB for Canary 1B and 32 MiB for the other three models. Longer clips can require more scratch space.

#### Earlier encoder-only measurements

These results use the previous GPU path with WASM decoding (`BACKENDS=wasm,encoder`). Scratch space on this clip was 16 MiB for Whisper and 32 MiB for the other four models.

Headless Chrome 159 on an Apple M1 Max. Each pair shows accelerated WASM → WebGPU encoder with adaptive previews. The worker received the same synthetic English travel request in 40 ms frames at playback speed. Stop was sent at 5.531 s without the trailing 605 ms of silence. These are medians of three warm recordings after one unpaced warm-up. First text measures playback start to the first nonempty draft. Updates count changed, nonempty drafts received before Stop. Stop to final measures the remaining worker wait. All three metrics exclude setup, microphone capture and form editing.

| Engine | First text (ms) | Updates before Stop | Stop to final (ms) | GPU weights |
| --- | ---: | ---: | ---: | ---: |
| Whisper Base | 952 → 919 | 5 → 12 | 286 → 124 | 17.4 MiB |
| Canary 180M Flash | 944 → 942 | 6 → 14 | 351 → 157 | 80.9 MiB |
| Cohere Transcribe Nano | 1,005 → 966 | 5 → 13 | 1,050 → 163 | 211.5 MiB |
| Parakeet TDT v3 | 1,130 → 962 | 4 → 13 | 1,829 → 118 | 444.6 MiB |
| Canary 1B v2 | 1,145 → 1,027 | 4 → 10 | 1,529 → 448 | 594.2 MiB |

These timings include the change in preview scheduling. They measure the user-facing effect of both changes together. All five models returned the same final text as their own WASM run on this recording. More previews do not establish better recognition accuracy.

To measure the effect of switching encoders independently of the draft schedule, I disabled live previews and queued the same clip immediately (`LIVE=0 PACE=0`). Each GPU warm-up ran a single encoder pass. These medians of three warm runs include voice detection, feature extraction and final decoding. They exclude worker setup.

| Engine | WASM elapsed | WebGPU elapsed | Speedup |
| --- | ---: | ---: | ---: |
| Whisper Base | 280 ms | 129 ms | 2.17× |
| Canary 180M Flash | 346 ms | 174 ms | 1.99× |
| Cohere Transcribe Nano | 689 ms | 183 ms | 3.77× |
| Parakeet TDT v3 | 1,101 ms | 126 ms | 8.74× |
| Canary 1B v2 | 1,525 ms | 320 ms | 4.77× |

### TinyASR on WebGPU

The [WGSL encoder](docs/engine/zipformer.wgsl) and [four-hypothesis RNN-T search](docs/engine/rnnt.wgsl) adapt the single-utterance kernels from [tinyasr.blood](https://github.com/mahimairaja/tinyasr.blood/tree/4bb8cb6bc3c6c031d87e17141e7be017ef6de11a). See the [notice](docs/vendor/tinyasr.NOTICE). The [graph](docs/engine/zipformer.js) uses the selected language embedding and the token IDs allowed by blood-stt. The worker submits one graph per full-context pass and targets 320 ms between revisions during speech. It skips the incremental CPU pass. Feature extraction, voice detection, turn handling and text assembly stay in WASM. The English/Russian/Ukrainian pack has an LSTM and token duration predictions, so its decoder also stays in WASM. The English/Spanish/Italian/Portuguese pack runs beam search on the GPU. Unsupported architectures and input windows beyond 3,200 feature frames use CPU inference.

#### TinyASR matrix optimization

The [Zipformer kernel](docs/engine/zipformer.wgsl) now shares the interleaved tile layout and four-value reads and writes. The graph pads tensor offsets and the first projection after the beam vocabulary to keep those accesses aligned. On the same 5.531 s clip, seven warm runs in Chrome 159 on the M1 Max gave the following median worker times. Both runs used WebGPU with frames queued immediately and live revisions enabled (`BACKENDS=gpu PACE=0 RUNS=7`).

| Pack, English slot | Previous | Optimized | Reduction |
| --- | ---: | ---: | ---: |
| English/Russian/Ukrainian | 1,243 ms | 1,164 ms | 6% |
| English/Spanish/Italian/Portuguese | 721 ms | 652 ms | 10% |

Each pack matched its own earlier transcript. The first produced “flight to Paris” and the second produced “fly to Paris”.

#### WebGPU versus accelerated WASM

These measurements predate the matrix optimization. Headless Chrome 159 on an Apple M1 Max, using the actual worker with local, unpacked English/Russian/Ukrainian weights. The harness sent 40 ms PCM frames at playback speed. Each value is the median of three warm runs after one unpaced warm-up. First text is measured from playback start. Stop measures the wait for the final worker message. These measurements exclude the microphone and form UI. Times below 0.5 ms round to zero.

| Synthetic English input | Backend | First text | Updates before Stop | Stop to final |
| --- | --- | ---: | ---: | ---: |
| Name, 3.002 s | WASM SIMD | 1,466 ms | 1 | 0 ms |
| Name, 3.002 s | WebGPU | 1,338 ms | 1 | 0 ms |
| Travel, Stop at 5.531 s | WASM SIMD | 857 ms | 8 | 236 ms |
| Travel, Stop at 5.531 s | WebGPU | 764 ms | 14 | 63 ms |
| Travel, including 605 ms silence | WASM SIMD | 858 ms | 9 | 22 ms |
| Travel, including 605 ms silence | WebGPU | 764 ms | 15 | 0 ms |

At immediate Stop, WebGPU saved 173 ms (73%). This measures the combined effect of the kernels and different revision schedules. Worker setup cost 408–557 ms for WebGPU versus 90–100 ms for WASM across these runs. The GPU allocated 241 MiB of FP32 weights and 16 MiB of scratch space for these clips, in addition to the WASM heap, retained pack and smaller buffers. Longer inputs can grow scratch space.

With frames queued as fast as possible, the 6.136 s travel clip took 1,657 ms on WASM and 1,298 ms on WebGPU, a 22% reduction in elapsed time. The alternate English/Spanish/Italian/Portuguese pack used the GPU for both encoder and beam search. On the 5.531 s clip it took 747 ms versus 1,389 ms on WASM, a 46% reduction. These are medians of three warm runs including live revisions.

I also compared the WebGPU encoder's FP32 rows with the original Metal encoder on this machine. For synthetic arrays with 97 and 601 feature frames the maximum absolute differences were 8.94 × 10⁻⁷ and 1.59 × 10⁻⁶ respectively.

Both recognized “Alice Smith”. For the travel request the English default pack produced “flight to Paris” on WebGPU and “fly to Paris” on WASM. Testing the other pack's English slot with unpaced audio reversed the wording. Two clips cannot establish accuracy. The alternate pack is offered for Spanish, Italian and Portuguese in Tell.

### Repeating the browser measurements

To repeat the comparison, install Playwright and Chrome and supply the same kind of raw PCM as the Node benchmark. The script uses Playwright and a temporary loopback server to stream large GGUF files. It loads local weights before timing the worker. It fails if the GPU run silently switches to WASM.

```sh
node bench/webgpu.mjs en-ru-uk.tzf.gz silero_vad.onnx.gz en name.raw immediate.raw travel.raw
node bench/webgpu.mjs whisper-base-Q4_K_M.gguf silero_vad.onnx.gz en immediate.raw
node bench/webgpu.mjs canary-180m-flash-Q4_K_M.gguf silero_vad.onnx.gz en immediate.raw
node bench/webgpu.mjs cohere-transcribe-2.0-nano-Q4_K_M.gguf silero_vad.onnx.gz en immediate.raw
node bench/webgpu.mjs parakeet-tdt-0.6b-v3-Q4_K_M.gguf silero_vad.onnx.gz auto immediate.raw
node bench/webgpu.mjs canary-1b-v2-Q4_K_M.gguf silero_vad.onnx.gz en immediate.raw
COMPARE=1 LIVE=0 PACE=0 RUNS=3 node bench/webgpu.mjs Qwen3-ASR-0.6B-Q4_K.gguf silero_vad.onnx.gz en immediate.raw p??.raw christian.raw two.raw today.raw now.raw link-three.raw press-two.raw
```

Use `COMPARE=1` to time only the first clip and transcribe each additional clip once, retaining empty answers for scoring. Qwen supports `wasm` and `gpu`. For the five Blood GGUF models, `BACKENDS=encoder,gpu` compares a WebGPU encoder with WASM decoding against a WebGPU encoder with GPU decoding. Add `LIVE=0 PACE=0` to measure processing time without live drafts. The default `BACKENDS=wasm,gpu` compares CPU inference against the current GPU path.

Set `BACKENDS=wasm` or `BACKENDS=gpu` to isolate a backend, `RUNS=5` to change the run count or `PACE=0` to measure processing time by sending all frames immediately. In unpaced mode use elapsed time, since Stop is queued before the worker has processed the clip. With `BACKENDS=gpu`, use `TELL_GPU_FAULT=setup` to withhold the shader or `TELL_GPU_FAULT=loss` to destroy the test device after one pass. For the GGUF decoder, `TELL_GPU_FAULT=decoder` destroys the device after its first token batch. All fault tests expect CPU recovery.

### Accelerated WASM

The six Blood engines share the [runtime](docs/engine/runtimes.js). For CPU inference it selects `stt-dot.wasm` when the browser supports the WebAssembly relaxed SIMD byte dot product and falls back to `stt.wasm` otherwise. Both builds use the same weights, preview scheduling rules and final decoder.

The [matrix kernel](blood/dot.c) computes up to four rows and sixteen outputs at once. It consumes the packed activations directly. Q4 weights fit in the instruction’s seven-bit input. For Q8 it splits the high bit from the other seven, then recombines the two sums. The kernel preserves the scale and rounding order. The [Blood patch](blood/dot.patch) and [linker wrapper](blood/link-dot.sh) accelerate groups of 32 through 4,096 weights in multiples of 32. Other sizes keep the portable calculation. In the English TinyASR pack most weights use groups of 64. The kernel accumulates both halves as integers before applying the shared scale once.

### Earlier WASM browser latency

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

To rebuild the two CPU modules, use Blood 0.0.23 and LLVM with wasm32 support. Put `clang`, `llvm-nm` and `wasm-ld` on the build path. The optimized linker wrapper uses the Blood 0.0.23 wasm32 slice ABI. Run `blood/build.sh /path/to/blood-stt` with [this upstream source revision](https://github.com/forktheseguys/blood-stt/tree/31197d868e3adea8fa105a90e8cd4e63454e080d). The script builds in a temporary directory and leaves the upstream source untouched.

Build the [Qwen kernels](qwen/kernels.c) with `sh qwen/build.sh`. The script produces the SIMD fallback and a relaxed SIMD build that uses 8-bit activations for single-token Q4_K products. Build the isolated Silero detector with `sh blood/build-vad.sh /path/to/blood-stt` using the same upstream revision. Run `npm run package:extension` to refresh the extension runtime and ZIP.

Build both optional JSPI modules separately with `blood/build-gpu.sh /path/to/blood-stt` using the same revision and compiler. The [GPU patch](blood/webgpu.patch) passes feature frames for the Blood engines and language-specific token IDs for TinyASR through the [wasm32 bridge](blood/gpu.c). The first module (`stt-gpu.wasm`) supports TinyASR and the GGUF encoder benchmark. The second (`stt-decode.wasm`) also applies [the decoder patch](blood/decoder.patch) to omit the WASM GGUF decoder weights and receive token IDs instead of encoder rows. Rebuild the extension after changing the runtime.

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
node bench/stream.mjs --pauses Qwen3-ASR-0.6B-Q4_K.gguf silero_vad.onnx.gz en short.raw long.raw
```

The benchmark uses the same feature probe as the browser and prints the selected runtime. Filenames do not affect selection. `--portable` forces the original WASM build and can be combined with `--pauses`. `--pauses` disables live drafts for any GGUF model to measure the original behavior with identical weights. `previewUpdates` counts distinct consecutive nonempty previews before the final call. `audioMsToFirstPreview` measures how much audio the engine consumed before emitting text. `finishCallMs` times only the final decoder call. `estimatedFirstPreviewMs` and `estimatedStopToTextMs` simulate a serial worker fed at playback speed using each measured frame cost. They exclude browser scheduling and UI work. `linearMemoryMiB` reports the size of WASM linear memory.

## Architecture

The web demo runs as a static site with no backend, API key or build step.

- **Web** — The practice form, microphone controls, model management and transcript preview exercise the same field operations. A normal page can control its own form. Support for unrelated websites belongs in the extension.
- **Speech** — An AudioWorklet supplies 16 kHz mono samples. A dedicated worker runs the selected model using [blood-stt](https://github.com/forktheseguys/blood-stt) or the [Qwen runtime](docs/engine/qwen.js). This keeps the interface responsive without requiring cross-origin isolation. The catalog maps each engine and language to a verified model download.
- **Field handling** — Keep command parsing, selection, date and number conversion, and undo independent of the recognizer. Apply only final text to the chosen control. Preserve the selection and dispatch input and change events. Leave ambiguous values for correction. Never dictate into passwords or submit a form automatically.
- **Native runtime (planned)** — Use [blood-stt](https://github.com/forktheseguys/blood-stt) as the single native provider for TinyASR, Cohere Transcribe, Parakeet, Whisper and Canary. It already speaks a common process protocol.

## Roadmap

1. **Web demo** — Test real recognition, form controls, language packs, microphone denial and keyboard operation. Expand to rich text, time, range and radio controls. Add localized parsers, automatic language detection and separate shortcuts for literal dictation and commands.
2. **SDK** — Expose a small JavaScript API to attach Tell to an existing form. Support custom controls and framework-managed inputs. Keep the demo as the SDK integration test.
3. **Extension** — Add per-site settings, rich text editors and an optional Native Messaging bridge for desktop inference. Any future remote provider must require explicit opt-in.
4. **Desktop** — Reuse the native provider for system-wide dictation.

## Development

Run `npm test` for the unit tests. Set `TELL_TEST_DOT=1` with wasm32 Clang and a relaxed SIMD runtime to compare Q4 and Q8 products against scalar arithmetic. Set `TELL_TEST_PACKS` to the directory containing `en-ru-uk.tzf.gz` and `silero_vad.onnx.gz` to include the real TinyASR session test. Also set `TELL_TEST_GGUF` to a directory containing the six GGUF files named in the catalog to check their digests, initialization, cancellation and reuse. Set `TELL_TEST_SPEECH` to a 16 kHz mono signed 16-bit little-endian PCM file with at least six seconds of continuous English speech to check live previews, cancellation and agreement with pause-only decoding for all six GGUF models. With the English pack and relaxed SIMD available, this also compares TinyASR drafts and final text on both builds using the same simulated clock. For browser testing, verify model download, cached startup, live preview, cancellation, correction and undo. Check the page under a non-root URL as well as on localhost.

See [audio and model attribution](docs/vendor/NOTICE.txt), the [blood-stt license](docs/vendor/blood-stt/LICENSE), [attribution](docs/vendor/blood-stt/NOTICE), [third-party sources](docs/vendor/blood-stt/THIRD-PARTY.md) and [Blood runtime license](docs/vendor/blood-stt/BLOOD-LICENSE).
