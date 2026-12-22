# Chytets 1.1.0 — фактические проверки голосов

18/18 вариантов синтезировали валидный ненулевой PCM; SHA-256 всех исходных ассетов совпадает с каталогом. Это проверка работоспособности, а не субъективная оценка натуральности или распознавания текста.

| Голос | Движок | Частота | Длительность аудио, с | Генерация, с | RTF |
|---|---|---:|---:|---:|---:|
| lada (uk) | piper | 22050 | 4.93 | 2.31 | 0.47 |
| mykyta (uk) | piper | 22050 | 7.47 | 2.58 | 0.35 |
| tetiana (uk) | piper | 22050 | 6.10 | 2.24 | 0.37 |
| Dmitri (ru) | piper | 22050 | 3.72 | 2.44 | 0.66 |
| LJ Speech (en) | piper | 22050 | 4.71 | 2.61 | 0.55 |
| mykyta (uk_UA-mykyta-high) | piper | 22050 | 7.34 | 22.60 | 3.08 |
| ryan (en_US-ryan-medium) | piper | 22050 | 3.73 | 1.62 | 0.43 |
| Heart (en-kokoro-q8) | kokoro | 24000 | 5.47 | 11.09 | 2.03 |
| Bella (en-kokoro-q8) | kokoro | 24000 | 6.00 | 11.68 | 1.95 |
| Adam (en-kokoro-q8) | kokoro | 24000 | 5.40 | 10.14 | 1.88 |
| Michael (en-kokoro-q8) | kokoro | 24000 | 6.10 | 10.97 | 1.80 |
| Sveta (ru-kokoro-q8) | kokoro | 24000 | 5.55 | 10.26 | 1.85 |
| Masha (ru-kokoro-q8) | kokoro | 24000 | 5.55 | 12.43 | 2.24 |
| Denis (ru_RU-denis-medium) | piper | 22050 | 4.81 | 1.94 | 0.40 |
| Natasha (ru_RU-natasha-medium) | piper | 22050 | 4.44 | 1.79 | 0.40 |
| Lada (uk_UA-lada-medium) | piper | 22050 | 5.14 | 2.05 | 0.40 |
| Oleksa (uk_UA-oleksa-high) | piper | 22050 | 6.79 | 18.19 | 2.68 |
| Tetiana (uk_UA-tetiana-high) | piper | 22050 | 6.46 | 18.26 | 2.83 |

RTF > 1 значит медленнее реального времени. Node.js / ONNX Runtime Web WASM, 1 поток, не ПК пользователя. WAV-образцы — samples/voices.

23/23 unit/regression tests, typecheck, lint, dist hashes PASS. E2E в Chrome не подтверждён. Русский Kokoro — локальный приближённый G2P, не полный оригинальный RUAccent. Старые модели и настройки сохранены, выбор и скачивание явные.
