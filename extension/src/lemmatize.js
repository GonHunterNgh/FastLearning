/**
 * Lemmatizer-lite v2: sinh các ứng viên dạng gốc cho từ biến thể tiếng Anh
 * để tra từ điển (Free Dictionary hay 404 với acquiring/stopped/went/children/better).
 * Bao gồm:
 * 1. Bảng tra bất quy tắc nhúng tĩnh (động từ bất quy tắc, danh từ số nhiều ngoại lệ, so sánh hơn/nhất).
 * 2. Luật quy tắc tự động (-ies, -ing, -ed, -es, -s, -er, -est, undouble).
 */

const IRREGULAR_MAP = {
  // Động từ bất quy tắc V2, V3 phổ biến -> V1
  went: 'go', gone: 'go',
  came: 'come',
  took: 'take', taken: 'take',
  saw: 'see', seen: 'see',
  got: 'get', gotten: 'get',
  made: 'make',
  did: 'do', done: 'do',
  said: 'say',
  had: 'have',
  was: 'be', were: 'be', been: 'be', am: 'be', is: 'be', are: 'be',
  gave: 'give', given: 'give',
  found: 'find',
  told: 'tell',
  became: 'become',
  left: 'leave',
  felt: 'feel',
  brought: 'bring',
  thought: 'think',
  began: 'begin', begun: 'begin',
  kept: 'keep',
  held: 'hold',
  wrote: 'write', written: 'write',
  stood: 'stand',
  heard: 'hear',
  let: 'let',
  meant: 'mean',
  set: 'set',
  met: 'meet',
  ran: 'run',
  paid: 'pay',
  sat: 'sit',
  spoke: 'speak', spoken: 'speak',
  lay: 'lie', lain: 'lie',
  led: 'lead',
  read: 'read',
  grew: 'grow', grown: 'grow',
  lost: 'lose',
  fell: 'fall', fallen: 'fall',
  sent: 'send',
  built: 'build',
  understood: 'understand',
  drew: 'draw', drawn: 'draw',
  broke: 'break', broken: 'break',
  spent: 'spend',
  cut: 'cut',
  rose: 'rise', risen: 'rise',
  drove: 'drive', driven: 'drive',
  bought: 'buy',
  wore: 'wear', worn: 'wear',
  chose: 'choose', chosen: 'choose',
  ate: 'eat', eaten: 'eat',
  caught: 'catch',
  taught: 'teach',
  sang: 'sing', sung: 'sing',
  drank: 'drink', drunk: 'drink',
  swam: 'swim', swum: 'swim',
  blew: 'blow', blown: 'blow',
  flew: 'fly', flown: 'fly',
  knew: 'know', known: 'know',
  threw: 'throw', thrown: 'throw',
  slept: 'sleep',
  struck: 'strike', stricken: 'strike',
  won: 'win',
  sold: 'sell',
  wound: 'wind',
  froze: 'freeze', frozen: 'freeze',
  shook: 'shake', shaken: 'shake',
  shone: 'shine',
  hid: 'hide', hidden: 'hide',
  tore: 'tear', torn: 'tear',
  forgot: 'forget', forgotten: 'forget',
  hung: 'hang',
  bit: 'bite', bitten: 'bite',
  rode: 'ride', ridden: 'ride',
  forgave: 'forgive', forgiven: 'forgive',
  lit: 'light',
  sought: 'seek',
  wept: 'weep',
  bent: 'bend',
  crept: 'creep',
  lying: 'lie',
  dying: 'die',

  // Danh từ số nhiều bất quy tắc -> số ít
  children: 'child',
  men: 'man',
  women: 'woman',
  feet: 'foot',
  teeth: 'tooth',
  geese: 'goose',
  mice: 'mouse',
  lice: 'louse',
  oxen: 'ox',
  people: 'person',
  analyses: 'analysis',

  // So sánh hơn / nhất bất quy tắc
  better: 'good', best: 'good',
  worse: 'bad', worst: 'bad',
  less: 'little', least: 'little',
  more: 'much', most: 'much',
  farther: 'far', furthest: 'far', further: 'far',
};

export const AMBIGUOUS_WORDS = new Set(['wound', 'more', 'most', 'less', 'least', 'lay']);
export { IRREGULAR_MAP };

export function lemmaCandidates(word) {
  const w = (word || '').trim().toLowerCase();
  if (!w) return [];
  const out = [];
  const push = (s) => { if (s && s.length >= 1 && !out.includes(s)) out.push(s); };

  // 1. Nếu có trong bảng bất quy tắc và không phải từ mơ hồ, ưu tiên ứng viên dạng gốc V1/số ít ngay
  if (IRREGULAR_MAP[w] && !AMBIGUOUS_WORDS.has(w)) {
    push(IRREGULAR_MAP[w]);
  }

  // 2. Thêm từ gốc hiện tại
  push(w);

  // 3. Nếu là từ mơ hồ (wound, more, most, less, least, lay), gốc từ giữ trước, lemma bất quy tắc theo sau
  if (IRREGULAR_MAP[w] && AMBIGUOUS_WORDS.has(w)) {
    push(IRREGULAR_MAP[w]);
  }

  const undouble = (s) => (s.length >= 2 && s[s.length - 1] === s[s.length - 2] && !'aeiou'.includes(s[s.length - 1]))
    ? s.slice(0, -1) : null;

  // 3. Quy tắc động từ / danh từ thông thường
  if (w.endsWith('ies') && w.length > 4) push(w.slice(0, -3) + 'y'); // studies -> study
  if (w.endsWith('ing') && w.length > 4) {
    const stem = w.slice(0, -3);
    push(stem); // reading -> read
    push(undouble(stem)); // running -> run
    push(stem + 'e'); // making -> make
  }
  if (w.endsWith('ed') && w.length > 3) {
    const stem = w.slice(0, -2);
    push(stem); // played -> play
    push(undouble(stem)); // stopped -> stop
    push(stem + 'e'); // liked -> like
    if (w.endsWith('ied')) push(w.slice(0, -3) + 'y'); // studied -> study
  }
  if (w.endsWith('es') && w.length > 3) {
    push(w.slice(0, -2)); // watches -> watch
    push(w.slice(0, -1)); // makes -> make
  }
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 2) push(w.slice(0, -1)); // acquires -> acquire

  // 4. Quy tắc so sánh hơn / nhất tính từ (-er, -est)
  if (w.endsWith('er') && w.length > 3) {
    const stem = w.slice(0, -2);
    push(stem); // faster -> fast
    push(undouble(stem)); // bigger -> big
    push(stem + 'e'); // nicer -> nice
    if (w.endsWith('ier')) push(w.slice(0, -3) + 'y'); // happier -> happy
  }
  if (w.endsWith('est') && w.length > 4) {
    const stem = w.slice(0, -3);
    push(stem); // fastest -> fast
    push(undouble(stem)); // biggest -> big
    push(stem + 'e'); // nicest -> nice
    if (w.endsWith('iest')) push(w.slice(0, -4) + 'y'); // happiest -> happy
  }

  return out;
}
