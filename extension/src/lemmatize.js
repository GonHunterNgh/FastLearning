/**
 * Lemmatizer-lite: sinh các ứng viên dạng gốc cho từ biến thể tiếng Anh
 * để tra từ điển (dictionaryapi.dev hay 404 với acquiring/stopped/studies).
 * Chỉ là heuristic gọn — trả danh sách ứng viên theo thứ tự ưu tiên,
 * background sẽ thử lần lượt tới khi từ điển trả 200.
 */
export function lemmaCandidates(word) {
  const w = (word || '').trim().toLowerCase();
  if (!w) return [];
  const out = [];
  const push = (s) => { if (s && s.length >= 2 && !out.includes(s)) out.push(s); };
  push(w);

  const undouble = (s) => (s.length >= 2 && s[s.length - 1] === s[s.length - 2] && !'aeiou'.includes(s[s.length - 1]))
    ? s.slice(0, -1) : null;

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
    push(w.slice(0, -1)); // makes -> make (qua -s bên dưới cũng có)
  }
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 2) push(w.slice(0, -1)); // acquires -> acquire
  return out;
}
