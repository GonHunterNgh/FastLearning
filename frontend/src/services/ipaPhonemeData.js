// Curated 44-sound English IPA chart & 24 minimal pairs targeting Vietnamese learners.
// Audio playback MUST use QuizFast's own TTS via playAudio(cleanTextForTTS(text)).
// Zero external or copyrighted audio URLs.

function makeParts(word, highlight) {
  const idx = word.toLowerCase().indexOf(highlight.toLowerCase());
  if (idx === -1) return [word, '', ''];
  return [word.slice(0, idx), word.slice(idx, idx + highlight.length), word.slice(idx + highlight.length)];
}

function p(id, symbol, category, voicing, exampleWord, highlight, ipa, mouthCueVi, vnTipVi, practiceWords) {
  return {
    id,
    symbol,
    category,
    voicing,
    exampleWord,
    highlight,
    exampleParts: makeParts(exampleWord, highlight),
    ipa,
    mouthCueVi,
    vnTipVi,
    practiceWords,
  };
}

export const IPA_MONOPHTHONGS = [
  p('mon-i-long', 'iː', 'monophthong', null, 'sheep', 'ee', '/ʃiːp/', 'Môi dẹt như mỉm cười, đầu lưỡi nâng cao phía trước, ngân dài.', 'Kéo dài rõ hơn chữ “i” tiếng Việt, tránh đọc cụt.', [
    { word: 'each', position: 'Đầu' },
    { word: 'sheep', position: 'Giữa' },
    { word: 'see', position: 'Cuối' },
  ]),
  p('mon-i-short', 'ɪ', 'monophthong', null, 'ship', 'i', '/ʃɪp/', 'Môi thả lỏng hơi mở, lưỡi thấp và lùi nhẹ so với /iː/, đọc ngắn.', 'Không kéo dài; nghe gần giữa “i” và “ê” ngắn.', [
    { word: 'ink', position: 'Đầu' },
    { word: 'ship', position: 'Giữa' },
    { word: 'busy', position: 'Cuối' },
  ]),
  p('mon-u-short', 'ʊ', 'monophthong', null, 'book', 'oo', '/bʊk/', 'Môi hơi tròn thả lỏng, cuống lưỡi nâng nhẹ, đọc ngắn gọn.', 'Đừng chu môi quá căng như “u” tiếng Việt.', [
    { word: 'push', position: 'Giữa' },
    { word: 'book', position: 'Giữa' },
    { word: 'good', position: 'Giữa' },
  ]),
  p('mon-u-long', 'uː', 'monophthong', null, 'food', 'oo', '/fuːd/', 'Môi chu tròn căng về phía trước, cuống lưỡi nâng cao, ngân dài.', 'Giữ hơi tròn môi ổn định suốt khi kéo dài âm.', [
    { word: 'ooze', position: 'Đầu' },
    { word: 'food', position: 'Giữa' },
    { word: 'blue', position: 'Cuối' },
  ]),
  p('mon-e', 'e', 'monophthong', null, 'bed', 'e', '/bed/', 'Môi mở vừa ngang, lưỡi ở tầm trung phía trước, đọc gọn.', 'Sáng và mở hơn chữ “ê” nhưng không bẹt rộng như /æ/.', [
    { word: 'egg', position: 'Đầu' },
    { word: 'bed', position: 'Giữa' },
    { word: 'head', position: 'Giữa' },
  ]),
  p('mon-schwa', 'ə', 'monophthong', null, 'about', 'a', '/əˈbaʊt/', 'Cơ miệng hoàn toàn thả lỏng, lưỡi nghỉ ở giữa, đọc cực nhẹ.', 'Chỉ xuất hiện ở âm tiết không nhấn; rất ngắn và mờ.', [
    { word: 'about', position: 'Đầu' },
    { word: 'banana', position: 'Giữa' },
    { word: 'teacher', position: 'Cuối' },
  ]),
  p('mon-er-long', 'ɜː', 'monophthong', null, 'bird', 'ir', '/bɜːd/', 'Môi mở tự nhiên hơi tròn, thân lưỡi ở giữa miệng, ngân dài.', 'Gần giống “ơ” dài; giọng Mỹ cuộn nhẹ đầu lưỡi lên.', [
    { word: 'earn', position: 'Đầu' },
    { word: 'bird', position: 'Giữa' },
    { word: 'work', position: 'Giữa' },
  ]),
  p('mon-o-long', 'ɔː', 'monophthong', null, 'door', 'oo', '/dɔː(r)/', 'Môi tròn vừa phải, hàm hơi hạ, cuống lưỡi nâng sau, ngân dài.', 'Đừng đọc thành “o” mở to; giữ dáng môi hơi chúm.', [
    { word: 'all', position: 'Đầu' },
    { word: 'door', position: 'Giữa' },
    { word: 'law', position: 'Cuối' },
  ]),
  p('mon-ae', 'æ', 'monophthong', null, 'cat', 'a', '/kæt/', 'Mở rộng hàm xuống và kéo khóe miệng sang hai bên, lưỡi hạ thấp.', 'Nằm giữa “a” và “e”; người Việt hay nhầm thành /e/.', [
    { word: 'apple', position: 'Đầu' },
    { word: 'cat', position: 'Giữa' },
    { word: 'man', position: 'Giữa' },
  ]),
  p('mon-wedge', 'ʌ', 'monophthong', null, 'cup', 'u', '/kʌp/', 'Hàm hạ nhẹ, môi thả lỏng không tròn, bật nhanh từ giữa miệng.', 'Gần chữ “ă” ngắn dứt khoát, không kéo dài.', [
    { word: 'up', position: 'Đầu' },
    { word: 'cup', position: 'Giữa' },
    { word: 'love', position: 'Giữa' },
  ]),
  p('mon-a-long', 'ɑː', 'monophthong', null, 'car', 'ar', '/kɑː(r)/', 'Mở hàm sâu xuống, lưỡi nằm thấp phía sau, ngân dài vang.', 'Trầm và sâu hơn chữ “a” tiếng Việt.', [
    { word: 'arm', position: 'Đầu' },
    { word: 'car', position: 'Giữa' },
    { word: 'father', position: 'Giữa' },
  ]),
  p('mon-o-short', 'ɒ', 'monophthong', null, 'hot', 'o', '/hɒt/', 'Môi hơi tròn, mở hàm sâu phía sau, đọc ngắn và gọn (Anh-Anh).', 'Giọng Mỹ thường mở dẹt hơn thành /ɑː/.', [
    { word: 'on', position: 'Đầu' },
    { word: 'hot', position: 'Giữa' },
    { word: 'clock', position: 'Giữa' },
  ]),
];

export const IPA_DIPHTHONGS = [
  p('dip-ia', 'ɪə', 'diphthong', null, 'here', 'ere', '/hɪə(r)/', 'Trượt mượt từ /ɪ/ ngắn sang /ə/ thả lỏng ở giữa miệng.', 'Giọng Anh-Anh giữ âm lướt /ə/; giọng Mỹ nghe rõ /r/.', [
    { word: 'ear', position: 'Đầu' },
    { word: 'here', position: 'Giữa' },
    { word: 'near', position: 'Cuối' },
  ]),
  p('dip-ei', 'eɪ', 'diphthong', null, 'day', 'ay', '/deɪ/', 'Bắt đầu ở /e/ rồi nâng hàm và lưỡi trượt nhẹ lên /ɪ/.', 'Không đọc ngang như “ê” tiếng Việt; phải có đuôi “i”.', [
    { word: 'eight', position: 'Đầu' },
    { word: 'make', position: 'Giữa' },
    { word: 'day', position: 'Cuối' },
  ]),
  p('dip-ua', 'ʊə', 'diphthong', null, 'tour', 'our', '/tʊə(r)/', 'Từ môi hơi tròn /ʊ/ thả lỏng trượt về âm /ə/.', 'Đừng đọc thành “ua” nặng; phần /ə/ rất nhẹ.', [
    { word: 'tour', position: 'Giữa' },
    { word: 'pure', position: 'Giữa' },
    { word: 'sure', position: 'Cuối' },
  ]),
  p('dip-oi', 'ɔɪ', 'diphthong', null, 'boy', 'oy', '/bɔɪ/', 'Môi tròn ở /ɔ/ rồi dẹt nhanh trượt lên /ɪ/.', 'Khá gần “oi” tiếng Việt nhưng âm đầu hơi sâu hơn.', [
    { word: 'oil', position: 'Đầu' },
    { word: 'coin', position: 'Giữa' },
    { word: 'boy', position: 'Cuối' },
  ]),
  p('dip-ou', 'əʊ', 'diphthong', null, 'home', 'o', '/həʊm/', 'Từ /ə/ thả lỏng chu tròn môi dần về /ʊ/.', 'Tránh đọc cứng như “ô” tiếng Việt; môi khép tròn ở cuối.', [
    { word: 'open', position: 'Đầu' },
    { word: 'home', position: 'Giữa' },
    { word: 'slow', position: 'Cuối' },
  ]),
  p('dip-ea', 'eə', 'diphthong', null, 'hair', 'air', '/heə(r)/', 'Mở vừa ở /e/ rồi thả lỏng hàm trượt về /ə/.', 'Không đọc thành “e-a” tách đôi; nối một hơi liền mạch.', [
    { word: 'air', position: 'Đầu' },
    { word: 'care', position: 'Giữa' },
    { word: 'hair', position: 'Cuối' },
  ]),
  p('dip-ai', 'aɪ', 'diphthong', null, 'time', 'i', '/taɪm/', 'Hàm mở rộng ở /a/ rồi khép nhanh lên /ɪ/.', 'Kéo phần đầu mạnh hơn và lướt nhẹ phần cuối.', [
    { word: 'ice', position: 'Đầu' },
    { word: 'time', position: 'Giữa' },
    { word: 'sky', position: 'Cuối' },
  ]),
  p('dip-au', 'aʊ', 'diphthong', null, 'house', 'ou', '/haʊs/', 'Mở hàm ở /a/ rồi chu tròn môi trượt lên /ʊ/.', 'Đừng đọc gọn thành “au”; cảm nhận môi khép tròn cuối âm.', [
    { word: 'out', position: 'Đầu' },
    { word: 'house', position: 'Giữa' },
    { word: 'now', position: 'Cuối' },
  ]),
];

export const IPA_CONSONANTS = [
  p('con-p', 'p', 'consonant', 'voiceless', 'pen', 'p', '/pen/', 'Khép hai môi chặn hơi rồi bật mạnh ra, không rung cổ họng.', 'Ở đầu âm tiết tiếng Anh phải bật hơi rõ hơn chữ “p” Việt.', [
    { word: 'pen', position: 'Đầu' },
    { word: 'happy', position: 'Giữa' },
    { word: 'cup', position: 'Cuối' },
  ]),
  p('con-b', 'b', 'consonant', 'voiced', 'book', 'b', '/bʊk/', 'Khép hai môi như /p/ nhưng bật nhẹ và rung dây thanh.', 'Chú ý bật nhẹ âm /b/ khi đứng cuối từ (job, web).', [
    { word: 'book', position: 'Đầu' },
    { word: 'table', position: 'Giữa' },
    { word: 'job', position: 'Cuối' },
  ]),
  p('con-t', 't', 'consonant', 'voiceless', 'tea', 't', '/tiː/', 'Đầu lưỡi chạm nướu trên rồi bật hơi mạnh, không rung cổ.', 'Đừng nuốt /t/ cuối từ như “cat”, “hot”, “right”.', [
    { word: 'tea', position: 'Đầu' },
    { word: 'city', position: 'Giữa' },
    { word: 'hat', position: 'Cuối' },
  ]),
  p('con-d', 'd', 'consonant', 'voiced', 'day', 'd', '/deɪ/', 'Đầu lưỡi chạm nướu trên như /t/ nhưng rung dây thanh.', 'Phân biệt rõ /d/ cuối từ với /t/ (had vs hat).', [
    { word: 'day', position: 'Đầu' },
    { word: 'ready', position: 'Giữa' },
    { word: 'had', position: 'Cuối' },
  ]),
  p('con-k', 'k', 'consonant', 'voiceless', 'cat', 'c', '/kæt/', 'Cuống lưỡi nâng chạm vòm mềm rồi bật hơi, không rung cổ.', 'Bật hơi rõ khi đứng đầu (key, car) và chốt nhẹ ở cuối.', [
    { word: 'key', position: 'Đầu' },
    { word: 'pocket', position: 'Giữa' },
    { word: 'back', position: 'Cuối' },
  ]),
  p('con-g', 'ɡ', 'consonant', 'voiced', 'go', 'g', '/ɡəʊ/', 'Cuống lưỡi chạm vòm mềm như /k/ nhưng rung dây thanh.', 'Đừng đọc thành “g” xát của tiếng Việt; phải bật dứt khoát.', [
    { word: 'go', position: 'Đầu' },
    { word: 'begin', position: 'Giữa' },
    { word: 'bag', position: 'Cuối' },
  ]),
  p('con-ch', 'tʃ', 'consonant', 'voiceless', 'chair', 'ch', '/tʃeə(r)/', 'Hơi chu môi, bật từ đầu lưỡi chạm nướu sang luồng xát /ʃ/.', 'Mạnh và dứt khoát hơn “ch” tiếng Việt; không rung cổ.', [
    { word: 'chair', position: 'Đầu' },
    { word: 'teacher', position: 'Giữa' },
    { word: 'watch', position: 'Cuối' },
  ]),
  p('con-j', 'dʒ', 'consonant', 'voiced', 'job', 'j', '/dʒɒb/', 'Tương tự /tʃ/ nhưng rung dây thanh và môi hơi chu.', 'Nghe giống “d” + “gi” bật mạnh một nhịp.', [
    { word: 'job', position: 'Đầu' },
    { word: 'magic', position: 'Giữa' },
    { word: 'bridge', position: 'Cuối' },
  ]),
  p('con-f', 'f', 'consonant', 'voiceless', 'fish', 'f', '/fɪʃ/', 'Răng trên chạm nhẹ môi dưới, thổi hơi đều không rung cổ.', 'Nhớ khép răng-môi ở cuối từ như “safe”, “leaf”.', [
    { word: 'fish', position: 'Đầu' },
    { word: 'coffee', position: 'Giữa' },
    { word: 'safe', position: 'Cuối' },
  ]),
  p('con-v', 'v', 'consonant', 'voiced', 'van', 'v', '/væn/', 'Răng trên chạm môi dưới như /f/ nhưng rung dây thanh.', 'Tránh nhầm với /w/: môi dưới KHÔNG chu tròn mà chạm răng trên.', [
    { word: 'van', position: 'Đầu' },
    { word: 'seven', position: 'Giữa' },
    { word: 'save', position: 'Cuối' },
  ]),
  p('con-th-vl', 'θ', 'consonant', 'voiceless', 'thin', 'th', '/θɪn/', 'Đặt đầu lưỡi nhẹ giữa hai răng, thổi hơi đều không rung cổ.', 'Không đọc thành “th” hay “t” tiếng Việt; nghe tiếng gió nhẹ.', [
    { word: 'thin', position: 'Đầu' },
    { word: 'author', position: 'Giữa' },
    { word: 'math', position: 'Cuối' },
  ]),
  p('con-th-vd', 'ð', 'consonant', 'voiced', 'they', 'th', '/ðeɪ/', 'Đặt đầu lưỡi nhẹ giữa hai răng như /θ/ nhưng rung dây thanh.', 'Phân biệt rõ với /d/: để lưỡi chạm răng thay vì nướu.', [
    { word: 'they', position: 'Đầu' },
    { word: 'mother', position: 'Giữa' },
    { word: 'breathe', position: 'Cuối' },
  ]),
  p('con-s', 's', 'consonant', 'voiceless', 'see', 's', '/siː/', 'Môi hơi kéo ngang, đầu lưỡi gần nướu trên, xì hơi mảnh.', 'Rất quan trọng cho số nhiều và chia động từ ngôi 3.', [
    { word: 'see', position: 'Đầu' },
    { word: 'lesson', position: 'Giữa' },
    { word: 'bus', position: 'Cuối' },
  ]),
  p('con-z', 'z', 'consonant', 'voiced', 'zoo', 'z', '/zuː/', 'Khẩu hình giống /s/ nhưng rung dây thanh như tiếng ong kêu.', 'Đừng quên rung âm /z/ cuối từ (is, was, dogs).', [
    { word: 'zoo', position: 'Đầu' },
    { word: 'music', position: 'Giữa' },
    { word: 'buzz', position: 'Cuối' },
  ]),
  p('con-sh', 'ʃ', 'consonant', 'voiceless', 'she', 'sh', '/ʃiː/', 'Môi hơi chu tròn, lưỡi lùi nhẹ sau nướu, thổi hơi dày và êm.', 'Khác /s/: môi chu nhẹ và âm trầm dày hơn.', [
    { word: 'she', position: 'Đầu' },
    { word: 'nation', position: 'Giữa' },
    { word: 'wish', position: 'Cuối' },
  ]),
  p('con-zh', 'ʒ', 'consonant', 'voiced', 'vision', 's', '/ˈvɪʒn/', 'Khẩu hình chu môi như /ʃ/ nhưng rung dây thanh liên tục.', 'Hay gặp trong -sion, -sure (decision, measure).', [
    { word: 'genre', position: 'Đầu' },
    { word: 'vision', position: 'Giữa' },
    { word: 'beige', position: 'Cuối' },
  ]),
  p('con-h', 'h', 'consonant', 'voiceless', 'hat', 'h', '/hæt/', 'Mở họng tự nhiên, đẩy hơi nhẹ ra từ thanh quản không rung.', 'Nhẹ nhàng hơn tiếng “kh”; không khè mạnh cổ họng.', [
    { word: 'hat', position: 'Đầu' },
    { word: 'behind', position: 'Giữa' },
    { word: 'ahead', position: 'Giữa' },
  ]),
  p('con-m', 'm', 'consonant', 'voiced', 'man', 'm', '/mæn/', 'Khép kín hai môi, đẩy hơi qua mũi và rung dây thanh.', 'Ở cuối từ (time, home) nhớ ngậm môi lại rõ ràng.', [
    { word: 'man', position: 'Đầu' },
    { word: 'summer', position: 'Giữa' },
    { word: 'time', position: 'Cuối' },
  ]),
  p('con-n', 'n', 'consonant', 'voiced', 'no', 'n', '/nəʊ/', 'Đầu lưỡi áp nướu trên, thoát hơi qua mũi, rung dây thanh.', 'Đừng lẫn /n/ cuối với /ŋ/ hoặc /l/.', [
    { word: 'no', position: 'Đầu' },
    { word: 'funny', position: 'Giữa' },
    { word: 'sun', position: 'Cuối' },
  ]),
  p('con-ng', 'ŋ', 'consonant', 'voiced', 'sing', 'ng', '/sɪŋ/', 'Cuống lưỡi nâng chạm vòm mềm, hơi thoát qua mũi, không bật /ɡ/.', 'Tương tự “ng” tiếng Việt nhưng không thêm “g” cuối (sing ≠ sin).', [
    { word: 'singer', position: 'Giữa' },
    { word: 'long', position: 'Cuối' },
    { word: 'sing', position: 'Cuối' },
  ]),
  p('con-l', 'l', 'consonant', 'voiced', 'light', 'l', '/laɪt/', 'Đầu lưỡi chạm chắc nướu trên, hơi tràn qua hai bên má.', 'Khi đứng cuối (call, feel), giữ đầu lưỡi hướng lên nướu.', [
    { word: 'light', position: 'Đầu' },
    { word: 'yellow', position: 'Giữa' },
    { word: 'call', position: 'Cuối' },
  ]),
  p('con-r', 'r', 'consonant', 'voiced', 'right', 'r', '/raɪt/', 'Cong nhẹ đầu lưỡi về sau mà KHÔNG chạm vòm miệng, môi hơi tròn.', 'Không rung lưỡi mạnh; giữ đầu lưỡi lơ lửng giữa khoang miệng.', [
    { word: 'right', position: 'Đầu' },
    { word: 'very', position: 'Giữa' },
    { word: 'carrot', position: 'Giữa' },
  ]),
  p('con-w', 'w', 'consonant', 'voiced', 'wet', 'w', '/wet/', 'Chu tròn hai môi chặt rồi mở nhanh sang nguyên âm sau.', 'Khác /v/: hai môi tròn, răng hoàn toàn không chạm môi.', [
    { word: 'wet', position: 'Đầu' },
    { word: 'away', position: 'Giữa' },
    { word: 'sweet', position: 'Giữa' },
  ]),
  p('con-y', 'j', 'consonant', 'voiced', 'yes', 'y', '/jes/', 'Môi dẹt mở, mặt lưỡi nâng sát ngạc cứng rồi trượt xuống.', 'Giống âm “i” lướt nhanh trước nguyên âm; không đọc là “d”.', [
    { word: 'yes', position: 'Đầu' },
    { word: 'beyond', position: 'Giữa' },
    { word: 'year', position: 'Đầu' },
  ]),
];

export const IPA_SECTIONS = [
  {
    id: 'monophthongs',
    title: 'Nguyên âm đơn (12)',
    subtitle: 'Giữ nguyên khẩu hình từ đầu đến cuối âm',
    items: IPA_MONOPHTHONGS,
  },
  {
    id: 'diphthongs',
    title: 'Nguyên âm đôi (8)',
    subtitle: 'Lướt mượt từ âm thứ nhất sang âm thứ hai trong một hơi',
    items: IPA_DIPHTHONGS,
  },
  {
    id: 'consonants',
    title: 'Phụ âm (24)',
    subtitle: 'Phân biệt rõ âm vô thanh (không rung cổ) và hữu thanh (rung cổ)',
    items: IPA_CONSONANTS,
  },
];

export const ALL_IPA_PHONEMES = [
  ...IPA_MONOPHTHONGS,
  ...IPA_DIPHTHONGS,
  ...IPA_CONSONANTS,
];

export const MINIMAL_PAIRS = [
  // /iː/ vs /ɪ/
  {
    id: 'mp-1', contrast: '/iː/ vs /ɪ/', category: 'Nguyên âm',
    wordA: 'sheep', ipaA: '/ʃiːp/', meaningA: 'con cừu',
    wordB: 'ship', ipaB: '/ʃɪp/', meaningB: 'con tàu',
    diffVi: '“sheep” kéo dài môi dẹt căng (/iː/), “ship” đọc ngắn thả lỏng (/ɪ/).',
  },
  {
    id: 'mp-2', contrast: '/iː/ vs /ɪ/', category: 'Nguyên âm',
    wordA: 'seat', ipaA: '/siːt/', meaningA: 'chỗ ngồi',
    wordB: 'sit', ipaB: '/sɪt/', meaningB: 'ngồi',
    diffVi: '“seat” ngân dài âm “i” rõ rệt, “sit” bật ngắn và hạ nhẹ lưỡi.',
  },
  {
    id: 'mp-3', contrast: '/iː/ vs /ɪ/', category: 'Nguyên âm',
    wordA: 'leave', ipaA: '/liːv/', meaningA: 'rời đi',
    wordB: 'live', ipaB: '/lɪv/', meaningB: 'sống',
    diffVi: 'Phân biệt độ dài /iː/ và /ɪ/ giúp tránh hiểu nhầm nghĩa trong giao tiếp.',
  },
  // /θ/ vs /t/
  {
    id: 'mp-4', contrast: '/θ/ vs /t/', category: 'Phụ âm răng',
    wordA: 'thin', ipaA: '/θɪn/', meaningA: 'mỏng, gầy',
    wordB: 'tin', ipaB: '/tɪn/', meaningB: 'lon thiếc',
    diffVi: '“thin” đặt lưỡi giữa hai răng thổi gió (/θ/), “tin” chặn nướu bật /t/.',
  },
  {
    id: 'mp-5', contrast: '/θ/ vs /t/', category: 'Phụ âm răng',
    wordA: 'three', ipaA: '/θriː/', meaningA: 'số ba',
    wordB: 'tree', ipaB: '/triː/', meaningB: 'cái cây',
    diffVi: '“three” có luồng gió qua khe răng trước khi cuộn /r/, “tree” bật gọn /t/.',
  },
  {
    id: 'mp-6', contrast: '/θ/ vs /t/', category: 'Phụ âm răng',
    wordA: 'thank', ipaA: '/θæŋk/', meaningA: 'cảm ơn',
    wordB: 'tank', ipaB: '/tæŋk/', meaningB: 'bể chứa / xe tăng',
    diffVi: 'Thổi nhẹ âm /θ/ giữa hai răng để “thank” không biến thành “tank”.',
  },
  // /ð/ vs /d/
  {
    id: 'mp-7', contrast: '/ð/ vs /d/', category: 'Phụ âm răng',
    wordA: 'they', ipaA: '/ðeɪ/', meaningA: 'họ',
    wordB: 'day', ipaB: '/deɪ/', meaningB: 'ngày',
    diffVi: '“they” xát êm với lưỡi giữa răng rung cổ (/ð/), “day” bật lưỡi chạm nướu (/d/).',
  },
  {
    id: 'mp-8', contrast: '/ð/ vs /d/', category: 'Phụ âm răng',
    wordA: 'then', ipaA: '/ðen/', meaningA: 'sau đó',
    wordB: 'den', ipaB: '/den/', meaningB: 'hang ổ',
    diffVi: 'Giữ lưỡi chạm cạnh răng trên khi rung /ð/ ở “then”.',
  },
  // /ʃ/ vs /s/
  {
    id: 'mp-9', contrast: '/ʃ/ vs /s/', category: 'Âm xát',
    wordA: 'she', ipaA: '/ʃiː/', meaningA: 'cô ấy',
    wordB: 'see', ipaB: '/siː/', meaningB: 'nhìn thấy',
    diffVi: '“she” môi hơi chu âm gió dày (/ʃ/), “see” môi kéo ngang tiếng xì mảnh (/s/).',
  },
  {
    id: 'mp-10', contrast: '/ʃ/ vs /s/', category: 'Âm xát',
    wordA: 'shoe', ipaA: '/ʃuː/', meaningA: 'chiếc giày',
    wordB: 'sue', ipaB: '/suː/', meaningB: 'kiện tụng',
    diffVi: 'Lưỡi lùi sau nướu hơn khi đọc /ʃ/ trong “shoe”.',
  },
  // /æ/ vs /e/
  {
    id: 'mp-11', contrast: '/æ/ vs /e/', category: 'Nguyên âm',
    wordA: 'bad', ipaA: '/bæd/', meaningA: 'tệ',
    wordB: 'bed', ipaB: '/bed/', meaningB: 'cái giường',
    diffVi: '“bad” mở rộng hàm xuống (/æ/), “bed” mở vừa tự nhiên (/e/).',
  },
  {
    id: 'mp-12', contrast: '/æ/ vs /e/', category: 'Nguyên âm',
    wordA: 'man', ipaA: '/mæn/', meaningA: 'đàn ông (số ít)',
    wordB: 'men', ipaB: '/men/', meaningB: 'đàn ông (số nhiều)',
    diffVi: 'Hạ cằm rõ ở “man” (/æ/) để phân biệt số ít và số nhiều “men” (/e/).',
  },
  {
    id: 'mp-13', contrast: '/æ/ vs /e/', category: 'Nguyên âm',
    wordA: 'pan', ipaA: '/pæn/', meaningA: 'cái chảo',
    wordB: 'pen', ipaB: '/pen/', meaningB: 'cây bút',
    diffVi: '“pan” kéo khóe miệng rộng ngang và hạ cằm; “pen” gọn và sáng hơn.',
  },
  // /uː/ vs /ʊ/
  {
    id: 'mp-14', contrast: '/uː/ vs /ʊ/', category: 'Nguyên âm',
    wordA: 'fool', ipaA: '/fuːl/', meaningA: 'kẻ ngốc',
    wordB: 'full', ipaB: '/fʊl/', meaningB: 'đầy đủ',
    diffVi: '“fool” chu môi căng và ngân dài (/uː/), “full” thả lỏng đọc ngắn (/ʊ/).',
  },
  {
    id: 'mp-15', contrast: '/uː/ vs /ʊ/', category: 'Nguyên âm',
    wordA: 'pool', ipaA: '/puːl/', meaningA: 'hồ bơi',
    wordB: 'pull', ipaB: '/pʊl/', meaningB: 'kéo',
    diffVi: 'Giữ khẩu hình tròn lâu hơn trong “pool” so với âm ngắn gọn “pull”.',
  },
  // /l/ vs /r/
  {
    id: 'mp-16', contrast: '/l/ vs /r/', category: 'Phụ âm lỏng',
    wordA: 'light', ipaA: '/laɪt/', meaningA: 'ánh sáng / nhẹ',
    wordB: 'right', ipaB: '/raɪt/', meaningB: 'bên phải / đúng',
    diffVi: '“light” đầu lưỡi chạm nướu (/l/), “right” cong nhẹ lưỡi lơ lửng (/r/).',
  },
  {
    id: 'mp-17', contrast: '/l/ vs /r/', category: 'Phụ âm lỏng',
    wordA: 'glass', ipaA: '/ɡlɑːs/', meaningA: 'cái ly / thủy tinh',
    wordB: 'grass', ipaB: '/ɡrɑːs/', meaningB: 'cỏ',
    diffVi: 'Để ý cụm phụ âm đầu /ɡl/ chạm nướu vs /ɡr/ cuộn lưỡi nhẹ.',
  },
  // /v/ vs /w/
  {
    id: 'mp-18', contrast: '/v/ vs /w/', category: 'Môi vs Răng',
    wordA: 'vet', ipaA: '/vet/', meaningA: 'bác sĩ thú y',
    wordB: 'wet', ipaB: '/wet/', meaningB: 'ướt',
    diffVi: '“vet” răng trên chạm môi dưới (/v/), “wet” chu tròn hai môi (/w/).',
  },
  {
    id: 'mp-19', contrast: '/v/ vs /w/', category: 'Môi vs Răng',
    wordA: 'vine', ipaA: '/vaɪn/', meaningA: 'cây leo',
    wordB: 'wine', ipaB: '/waɪn/', meaningB: 'rượu vang',
    diffVi: 'Cảm nhận rung nhẹ ở môi dưới khi phát âm /v/ trong “vine”.',
  },
  // /tʃ/ vs /ʃ/
  {
    id: 'mp-20', contrast: '/tʃ/ vs /ʃ/', category: 'Âm xát & tắc xát',
    wordA: 'chair', ipaA: '/tʃeə(r)/', meaningA: 'cái ghế',
    wordB: 'share', ipaB: '/ʃeə(r)/', meaningB: 'chia sẻ',
    diffVi: '“chair” có nhịp bật tắc /t/ dứt khoát trước /ʃ/; “share” thổi xát mượt ngay từ đầu.',
  },
  {
    id: 'mp-21', contrast: '/tʃ/ vs /ʃ/', category: 'Âm xát & tắc xát',
    wordA: 'cheap', ipaA: '/tʃiːp/', meaningA: 'rẻ tiền',
    wordB: 'sheep', ipaB: '/ʃiːp/', meaningB: 'con cừu',
    diffVi: 'Chặn lưỡi lên nướu trước khi bật gió trong “cheap” (/tʃ/).',
  },
  // Final voiced vs voiceless
  {
    id: 'mp-22', contrast: '/t/ vs /d/ cuối', category: 'Âm cuối',
    wordA: 'hat', ipaA: '/hæt/', meaningA: 'cái mũ',
    wordB: 'had', ipaB: '/hæd/', meaningB: 'đã có',
    diffVi: 'Nguyên âm trước âm hữu thanh /d/ (“had”) luôn nghe kéo dài hơn trước /t/ (“hat”).',
  },
  {
    id: 'mp-23', contrast: '/k/ vs /ɡ/ cuối', category: 'Âm cuối',
    wordA: 'back', ipaA: '/bæk/', meaningA: 'phía sau / cái lưng',
    wordB: 'bag', ipaB: '/bæɡ/', meaningB: 'cái túi',
    diffVi: '“bag” kéo nguyên âm /æ/ dài nhẹ và kết thúc rung cổ; “back” ngắt nhanh hơn.',
  },
  {
    id: 'mp-24', contrast: '/f/ vs /v/ cuối', category: 'Âm cuối',
    wordA: 'safe', ipaA: '/seɪf/', meaningA: 'an toàn',
    wordB: 'save', ipaB: '/seɪv/', meaningB: 'tiết kiệm / cứu',
    diffVi: '“safe” kết thúc bằng luồng hơi không rung, “save” kéo dài hơn và rung môi dưới.',
  },
];
