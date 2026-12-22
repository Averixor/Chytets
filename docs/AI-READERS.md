# Последний ответ ИИ
Кнопка в popup извлекает видимый текст из DOM активной вкладки только по явному нажатию. Она не вызывает сетевые API чатов, не загружает историю, не отправляет текст и не регистрирует постоянные скрипты.
 
| Сервис | Маркеры адаптера |
|---|---|
| ChatGPT | Явные роли сообщения/ответа и markdown |
| Claude | Роль ответа, `data-cds="AssistantMessage"`, `.font-claude-response` |
| Gemini | `model-response`, `.model-response-text` |
| Grok | Явная роль ответа, `data-response-markdown`, `.response-content-markdown`, старые левые bubbles |
| Google Search AI Mode и AI Overview | `/search`, `.CKgc1d .mZJni` в AI Mode, `data-subtree="aimc"` с `main-col`, `#m-x-content` для AI Overview |
| DeepSeek | `.ds-message .ds-markdown`, исключая thinking |
| Meta AI | Явная роль, `data-message-item`, исключая пользовательские сообщения |
| Kimi | `.chat-content-item` / assistant, `.markdown`, исключая user и tool calls |

Разметка не является публичным стабильным API. Адаптеры проверяются локальными синтетическими DOM-фикстурами, представляющими известные варианты сайта, а не живыми авторизованными разговорами. В случае изменений сайта, пустого ответа, недоступного iframe или отсутствия текста расширение сообщает об ошибке; кнопка «Виділення» позволяет прочитать выбранный текст без привязки к шаблону сайта.

## Проверка на Windows
1. В Chrome обновить расширение и нужную вкладку.
2. Открыть диалог с двумя ответами и запросами между ними.
3. Нажать «Остання відповідь ШІ». Должен читаться только последний видимый текст ответа; проверить длинный ответ, список, выделение и Stop.
4. Открыть пустой чат и обычный поиск Google. Команда чтения ответа не должна запускать воспроизведение.
5. Убедиться, что без клика Читець не запускается и не показывает плеер.

## Источники сведений о DOM
- Google AI Mode: https://greasyfork.org/en/scripts/607382-google-ai-mode-to-markdown/code
- DeepSeek: https://greasyfork.org/en/scripts/573384-g-obstructore/code
- Kimi: https://deepwiki.com/shenlan-ai/PolyQuery/7.2-web-scraping-configurations
- Meta AI, Grok и другие: https://github.com/TED-H-com/multi-ai-chat-desktop/blob/main/docs/SPEC.md

Тесты: `npm test` после `npm run build`.
