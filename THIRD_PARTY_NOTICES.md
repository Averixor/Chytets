# Third-party components and model provenance

The extension code is GPL-3.0-or-later. This is a private development deliverable, not a verified public Chrome Web Store release.

- ONNX Runtime Web 1.31.1 (MIT): https://github.com/microsoft/onnxruntime/tree/v1.31.1. MIT license and upstream ThirdPartyNotices in licenses/.
- eSpeak NG WASM wrapper npm espeak-ng 1.0.2 (GPL-3.0-or-later): https://github.com/ianmarmour/espeak-ng.js/tree/eec88dbcc1482b1a03a76cf9d2025a0acde8982e. Its published WASM SHA-256 matches the wrapper archive's WASM. It reports eSpeak NG 1.52-dev. The upstream wrapper archive and build recipe are included in upstream/. The wrapper does NOT pin the underlying eSpeak NG C source commit or Emscripten version beyond its published build recipe. Corresponding exact C source/modified source has not been conclusively established. **Before public redistribution, resolve that source provenance and GPL obligations.** Upstream https://github.com/espeak-ng/espeak-ng. Any reference source snapshot in upstream/ is reference only, not proof of exact correspondence.
- Mozilla Readability 0.6.0 (Apache-2.0): https://github.com/mozilla/readability/tree/0.6.0; its license included.
- PDF.js / pdfjs-dist 5.6.205 (Apache-2.0): https://github.com/mozilla/pdf.js; license included, including bundled PDF data files as shipped by upstream.
- Build/test-only npm packages are pinned in package-lock.json, not included in extension runtime.

## Supplied models
Weights and cards came from input chytets-0.2.0.zip, whose notices cite the sherpa-onnx tts-models releases. These byte-identical supplied model files have exact SHA-256/size metadata in src/catalog.json. They are not asserted to equal today's Hugging Face ONNX blobs (some file sizes differ). Model cards are included under dist/model/<language>/MODEL_CARD. Dataset license claims as documented by their cards:
- uk_UA-ukrainian_tts-medium, CC0 dataset, NabuCasa voice-datasets.
- ru_RU-dmitri-medium, CC0 dataset, fine-tuned from lessac medium.
- en_US-ljspeech-medium, public-domain LJ Speech dataset.
The cards describe datasets, not necessarily a blanket license for all derived weights/training and all purposes. Do not assert commercial rights without further verification.

## Optional model files (not redistributed in this archive)
Pinned official catalog revision 97f2183611472245675bc257b5849a85ad0e853e. Actual weights fetched, SHA-256 matched Hugging Face LFS OIDs, and test inference completed. Exact URLs, SHA-256, model cards and sizes are in src/catalog.json.
- uk_UA-mykyta-high: dataset Apache-2.0 per MODEL_CARD.
- en_US-ryan-medium: dataset CC BY-NC-SA 4.0 per MODEL_CARD; adhere to attribution, non-commercial and share-alike terms as applicable. https://www.kaggle.com/datasets/roholazandie/ryanspeech. The sample is for private evaluation.
- ru_RU-irina-medium was not added: MODEL_CARD dataset license unknown.

No claim of equivalent quality to commercial speech engines. Custom imported voices remain the user's responsibility.


## Version 1.1.0 models
Additional optional weights are not redistributed in the archive. Source revision, original model card, license, byte size and SHA-256 of every asset are recorded in src/catalog.json.
- English Kokoro: https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX (Apache-2.0), original model https://huggingface.co/hexgrad/Kokoro-82M. Independent Heart, Bella, Adam, Michael voice embeddings, 24 kHz.
- Russian Kokoro: https://huggingface.co/zaakirio/kokoro-ru (OpenRAIL weights, Apache-2.0 frontend), Sveta and Masha, actor consent described in the original model card. Local JS frontend uses eSpeak rather than upstream RUAccent; IPA normalization/reduction based on the documented upstream frontend. Respect the upstream use restrictions. No Python executable, downloaded code, or remote inference.
- Piper Oleksa, Tetiana, Lada: Apache-2.0 data per their upstream cards. Denis: CC0 data. Natasha: SOVA TTS dataset CC BY 4.0; attribution: SOVA TTS, https://dataset.sova.ai/SOVA-TTS/natasha. The English Ryan existing CC BY-NC-SA 4.0 data restrictions remain.
- Individual WAV examples demonstrate generated speech from the actual engine under Node ONNX Runtime WASM, not upstream samples.
