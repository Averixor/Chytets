// Cardinal expansion for text-type Ukrainian model; eSpeak expands numbers itself.
const ones=['нуль','один','два','три','чотири','п’ять','шість','сім','вісім','дев’ять'];
const teens=['десять','одинадцять','дванадцять','тринадцять','чотирнадцять','п’ятнадцять','шістнадцять','сімнадцять','вісімнадцять','дев’ятнадцять'];
const tens=['','','двадцять','тридцять','сорок','п’ятдесят','шістдесят','сімдесят','вісімдесят','дев’яносто'];
const hundreds=['','сто','двісті','триста','чотириста','п’ятсот','шістсот','сімсот','вісімсот','дев’ятсот'];
function group(n,fem=false){const a=[]; if(n>=100)a.push(hundreds[Math.floor(n/100)]); n%=100;if(n>=10&&n<=19)a.push(teens[n-10]);else{if(n>=20)a.push(tens[Math.floor(n/10)]);if(n%10)a.push(fem&&n%10===1?'одна':fem&&n%10===2?'дві':ones[n%10]);}return a.join(' ');}
function form(n,a){return n%100>=11&&n%100<=19?a[2]:n%10===1?a[0]:n%10>=2&&n%10<=4?a[1]:a[2];}
export function ukrainianNumber(raw){if(raw.length>12)return [...raw].map(x=>ones[+x]||x).join(' ');if(/^0\d/.test(raw))return [...raw].map(x=>ones[+x]).join(' ');let n=Number(raw);if(!Number.isSafeInteger(n))return raw; if(!n)return ones[0];const out=[];for(const [value,words,fem] of [[1e9,['мільярд','мільярди','мільярдів'],false],[1e6,['мільйон','мільйони','мільйонів'],false],[1000,['тисяча','тисячі','тисяч'],true]]){let g=Math.floor(n/value);if(g){out.push(group(g,fem),form(g,words));n%=value;}}if(n)out.push(group(n));return out.join(' ');}
const letters={A:'ей',B:'бі',C:'сі',D:'ді',E:'і',F:'еф',G:'джі',H:'ейч',I:'ай',J:'джей',K:'кей',L:'ел',M:'ем',N:'ен',O:'оу',P:'пі',Q:'кью',R:'ар',S:'ес',T:'ті',U:'ю',V:'ві',W:'дабл ю',X:'ікс',Y:'вай',Z:'зет'};
export function normalize(text,cfg){
 let t=text.normalize('NFC').replace(/[’ʼ`]/g,"'").replace(/[“”«»]/g,'"').replace(/[\u00a0\u202f]/g,' ').replace(/\u200b/g,'').replace(/\s+/g,' ').trim();
 if(cfg.phoneme_type==='text'&&cfg.language?.family==='uk'){
  t=t.replace(/https?:\/\/[^\s]+/gi,x=>x.replace(/^https?:\/\//i,'').replace(/[./_-]/g,' крапка '));
  const months=['січня','лютого','березня','квітня','травня','червня','липня','серпня','вересня','жовтня','листопада','грудня'];
  const date=(d,m,y)=>months[+m-1]?ukrainianNumber(d.replace(/^0/,''))+' '+months[+m-1]+' '+ukrainianNumber(y)+' року':d+'.'+m+'.'+y;
  t=t.replace(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/g,(_,d,m,y)=>date(d,m,y)).replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g,(_,y,m,d)=>date(d,m,y));
  t=t.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g,(_,h,m)=>ukrainianNumber(h)+' годин '+ukrainianNumber(String(+m))+' хвилин');
  t=t.replace(/№/g,' номер ').replace(/&/g,' і ').replace(/₴/g,' гривень ').replace(/\$/g,' доларів ');
  t=t.replace(/(\d+)\s*%/g,'$1 відсотків').replace(/(\d+)\s*₴/g,'$1 гривень').replace(/\b(\d+)[.,](\d+)\b/g,(_,a,b)=>ukrainianNumber(a)+' кома '+[...b].map(x=>ones[+x]).join(' ')).replace(/\d+/g,ukrainianNumber);
  t=t.replace(/\b[A-Z]{2,}\b/g,x=>[...x].map(c=>letters[c]).join(' '));
  const units={'кг':'кілограмів','км':'кілометрів','грн':'гривень','тис':'тисяч','млн':'мільйонів','ГБ':'гігабайтів','МБ':'мегабайтів'};
  t=t.replace(/(?<![\p{L}])(?:кг|км|грн|тис|млн|ГБ|МБ)(?![\p{L}])/gu,x=>units[x]);
  const common={chrome:'хром',google:'гугл',windows:'віндовс',piper:'пайпер',chatgpt:'чат джі пі ті',youtube:'ютуб',hello:'хеллоу'};
  t=t.replace(/[A-Za-z]+/g,x=>common[x.toLowerCase()]||[...x.toUpperCase()].map(c=>letters[c]).join(' '));
 }
 return t;
}
