# Privacy

Offline uses bundled or installed models. Auto tries the selected offline
model and falls back only to local system speech when synthesis fails.
System uses local device voices. Online requires permission and a remote
voice exposed by the browser. The voice provider may receive the text.
Revoking remote speech in Settings switches Online back to Offline.

All text and PCM processing in neural (Piper/Kokoro) mode is local. No
telemetry, subscription, or paid API. User-authorized downloads retrieve model
data only. Optional remote system speech can send text to the system voice
provider, with explicit opt-in. Temporary active reading is stored in
browser-session storage, settings and installed models in local storage /
IndexedDB. Stop removes the active reading, closing the browser clears session
storage; model deletion removes installed optional bytes. User can clear audio
cache and partial downloads, reset preferences or uninstall the extension.
