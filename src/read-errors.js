const messages={
 READ_AI_UNSUPPORTED:{uk:'Для цього сайту немає режиму «Остання відповідь ШІ». Виділіть потрібний текст або скористайтеся читанням сторінки.',ru:'Для этого сайта нет режима «Последний ответ ИИ». Выделите нужный текст или воспользуйтесь чтением страницы.',en:'Latest AI answer is not supported on this site. Select the text or use Page reading.'},
 READ_AI_NOT_FOUND:{uk:'Відповідь ШІ не знайдено. Відкрийте розмову, дочекайтеся тексту відповіді та повторіть спробу. Можна також виділити потрібний текст.',ru:'Ответ ИИ не найден. Откройте диалог, дождитесь ответа и повторите попытку. Можно также выделить нужный текст.',en:'No AI answer found. Open a conversation, wait for the answer, then try again. You can also select the text.'},
 READ_NO_TEXT:{uk:'На сторінці не знайдено тексту для читання. Виділіть текст або вставте його вручну.',ru:'На странице не найден текст для чтения. Выделите текст или вставьте его вручную.',en:'No readable text on this page. Select text or paste it manually.'},
 READ_NO_SELECTION:{uk:'Спочатку виділіть текст на сторінці.',ru:'Сначала выделите текст на странице.',en:'Select text on the page first.'},
 READ_NO_TAB:{uk:'Не знайдено активну вкладку.',ru:'Активная вкладка не найдена.',en:'No active tab found.'},
 READ_PAGE_BLOCKED:{uk:'Chrome не дозволив прочитати цю вкладку. Оновіть сторінку або відкрийте звичайний вебсайт.',ru:'Chrome не разрешил прочитать эту вкладку. Обновите страницу или откройте обычный сайт.',en:'Chrome did not allow access to this tab. Reload the page or open a regular website.'}
};
export function readError(error,lang='en'){
 const key=String(error||'Command failed');
 return messages[key]?.[String(lang).toLowerCase().split('-')[0]]||messages[key]?.en||key;
}
