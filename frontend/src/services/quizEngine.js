import { getTargetSpellingWord, maskTargetWordInSentence } from './spellingEngine.js';
import { cleanTextForTTS } from './termParser.js';

// Safe fallback distractors when cards count < 4
const FALLBACK_DISTRACTORS = [
  'khả năng thích nghi và biến đổi linh hoạt',
  'sự kiên trì theo đuổi mục tiêu lâu dài',
  'quá trình phân tích và đánh giá dữ liệu',
  'hành động cụ thể nhằm đạt kết quả cao',
  'mối liên hệ chặt chẽ giữa các thành phần',
  'kỹ năng giao tiếp và truyền đạt hiệu quả',
  'sự đổi mới sáng tạo trong phương pháp',
  'giải pháp tối ưu cho vấn đề phức tạp',
];

const FALLBACK_WORD_DISTRACTORS = [
  'enhance',
  'maintain',
  'acquire',
  'evaluate',
  'implement',
  'indicate',
  'generate',
  'identify',
];

/**
 * Trộn ngẫu nhiên mảng (Fisher-Yates shuffle)
 */
function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Lấy câu ví dụ từ card hoặc term
 */
function extractExampleSentence(card) {
  if (card.example && card.example.trim()) {
    return card.example.trim();
  }
  if (card.term && card.term.includes('\n')) {
    const lines = card.term.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 1) {
      return lines.slice(1).join(' ');
    }
  }
  return '';
}

/**
 * Sinh bộ câu hỏi bài thi Quiz từ danh sách thẻ
 * @param {Array} cards - Danh sách thẻ từ vựng
 * @param {Object} options - { count: 10, includeTypes: ['multiple_choice', 'true_false', 'fill_blank'] }
 */
export function generateQuiz(cards = [], options = {}) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return [];
  }

  const count = Math.max(1, options.count || 10);
  const includeTypes = (options.includeTypes && options.includeTypes.length > 0)
    ? options.includeTypes
    : ['multiple_choice', 'true_false', 'fill_blank'];

  const validCards = cards.filter((c) => c && c.term && c.definition);
  if (validCards.length === 0) return [];

  const questions = [];

  // Paging: mỗi trang deck trộn lại để tránh lặp thứ tự khi count > len,
  // và tránh lặp thẻ liên tiếp ở biên trang.
  let pageCards = [];
  const nextPage = () => {
    pageCards = shuffleArray(validCards);
    if (questions.length > 0 && pageCards.length > 1) {
      const lastCardId = questions[questions.length - 1].card?.id;
      if (lastCardId != null && pageCards[0]?.id === lastCardId) {
        [pageCards[0], pageCards[1]] = [pageCards[1], pageCards[0]];
      }
    }
  };
  nextPage();

  for (let i = 0; i < count; i++) {
    if (i > 0 && i % validCards.length === 0) nextPage();
    // Lấy thẻ theo vị trí trang đã trộn (paging, không lặp trong trang)
    const card = pageCards[i % pageCards.length];
    const headword = getTargetSpellingWord(card.term) || cleanTextForTTS(card.term);
    const targetType = includeTypes[i % includeTypes.length];

    if (targetType === 'multiple_choice') {
      // 1. TRẮC NGHIỆM 4 ĐÁP ÁN: 1 ĐÁNG ĐÚNG + 3 ĐÁP ÁN NHIỄU
      const correctDef = card.definition.trim();
      const otherCards = validCards.filter((c) => c.id !== card.id && c.definition.trim() !== correctDef);
      const shuffledOthers = shuffleArray(otherCards);

      const distractorDefs = [];
      for (const other of shuffledOthers) {
        if (!distractorDefs.includes(other.definition.trim())) {
          distractorDefs.push(other.definition.trim());
        }
        if (distractorDefs.length >= 3) break;
      }

      // Nếu không đủ 3 distractor từ các thẻ khác, bổ sung từ FALLBACK_DISTRACTORS
      let fallbackIdx = 0;
      while (distractorDefs.length < 3 && fallbackIdx < FALLBACK_DISTRACTORS.length) {
        const candidate = FALLBACK_DISTRACTORS[fallbackIdx++];
        if (candidate !== correctDef && !distractorDefs.includes(candidate)) {
          distractorDefs.push(candidate);
        }
      }

      const allOptions = shuffleArray([
        { id: `opt_${i}_correct`, text: correctDef, isCorrect: true },
        ...distractorDefs.slice(0, 3).map((text, idx) => ({
          id: `opt_${i}_dist_${idx}`,
          text,
          isCorrect: false,
        })),
      ]);

      questions.push({
        id: `q_${i + 1}`,
        type: 'multiple_choice',
        card,
        headword,
        prompt: headword,
        subPrompt: 'Chọn định nghĩa chính xác nhất cho từ vựng này:',
        options: allOptions,
        correctAnswer: correctDef,
      });
    } else if (targetType === 'true_false') {
      // 2. ĐÚNG / SAI: 50% Đúng, 50% tráo định nghĩa khác
      const isStatementTrue = Math.random() < 0.5;
      let displayedDefinition = card.definition.trim();

      if (!isStatementTrue) {
        const otherCards = validCards.filter((c) => c.id !== card.id && c.definition.trim() !== card.definition.trim());
        if (otherCards.length > 0) {
          displayedDefinition = otherCards[Math.floor(Math.random() * otherCards.length)].definition.trim();
        } else {
          // Fallback distractor definition
          displayedDefinition = FALLBACK_DISTRACTORS[i % FALLBACK_DISTRACTORS.length];
        }
      }

      questions.push({
        id: `q_${i + 1}`,
        type: 'true_false',
        card,
        headword,
        prompt: headword,
        displayedDefinition,
        isStatementTrue,
        subPrompt: `Định nghĩa dưới đây có đúng với từ "${headword}" không?`,
        correctAnswer: isStatementTrue ? 'Đúng' : 'Sai',
        options: [
          { id: `opt_${i}_true`, text: 'Đúng', value: true, isCorrect: isStatementTrue },
          { id: `opt_${i}_false`, text: 'Sai', value: false, isCorrect: !isStatementTrue },
        ],
      });
    } else if (targetType === 'fill_blank') {
      // 3. ĐIỀN TỪ VÀO CHỖ TRỐNG TRONG CÂU VÍ DỤ
      const exampleSentence = extractExampleSentence(card);
      let sentenceWithMask = '';
      let hasRealExample = false;

      if (exampleSentence) {
        const masked = maskTargetWordInSentence(exampleSentence, headword);
        if (masked.includes('[ _____ ]')) {
          sentenceWithMask = masked;
          hasRealExample = true;
        }
      }

      if (!hasRealExample) {
        sentenceWithMask = `Context: The word [ _____ ] means "${card.definition}".`;
      }

      // Tạo 4 phương án từ vựng (1 đúng + 3 nhiễu)
      const otherWords = validCards
        .filter((c) => c.id !== card.id)
        .map((c) => getTargetSpellingWord(c.term) || cleanTextForTTS(c.term))
        .filter((w) => w && w.toLowerCase() !== headword.toLowerCase());

      const distractorWords = [];
      for (const w of shuffleArray(otherWords)) {
        if (!distractorWords.includes(w)) {
          distractorWords.push(w);
        }
        if (distractorWords.length >= 3) break;
      }

      let fbWordIdx = 0;
      while (distractorWords.length < 3 && fbWordIdx < FALLBACK_WORD_DISTRACTORS.length) {
        const cand = FALLBACK_WORD_DISTRACTORS[fbWordIdx++];
        if (cand.toLowerCase() !== headword.toLowerCase() && !distractorWords.includes(cand)) {
          distractorWords.push(cand);
        }
      }

      const wordOptions = shuffleArray([
        { id: `opt_${i}_correct_word`, text: headword, isCorrect: true },
        ...distractorWords.slice(0, 3).map((text, idx) => ({
          id: `opt_${i}_dist_word_${idx}`,
          text,
          isCorrect: false,
        })),
      ]);

      questions.push({
        id: `q_${i + 1}`,
        type: 'fill_blank',
        card,
        headword,
        prompt: sentenceWithMask,
        subPrompt: `Điền từ thích hợp vào chỗ trống (Nghĩa: "${card.definition}"):`,
        correctAnswer: headword,
        options: wordOptions,
      });
    }
  }

  return questions;
}

/**
 * Kiểm tra câu trả lời của người dùng
 * So khớp không phân biệt hoa thường và khoảng trắng
 * @param {Object} question
 * @param {any} answer
 * @returns {Object} { isCorrect: boolean, correctAnswer: string }
 */
export function checkAnswer(question, answer) {
  if (!question) {
    return { isCorrect: false, correctAnswer: '' };
  }

  const { type, correctAnswer } = question;

  if (type === 'true_false') {
    const isUserTrue =
      answer === true ||
      String(answer).trim().toLowerCase() === 'đúng' ||
      String(answer).trim().toLowerCase() === 'dung' ||
      String(answer).trim().toLowerCase() === 'true';

    const isExpectedTrue =
      correctAnswer === true ||
      String(correctAnswer).trim().toLowerCase() === 'đúng' ||
      String(correctAnswer).trim().toLowerCase() === 'dung' ||
      String(correctAnswer).trim().toLowerCase() === 'true';

    const isCorrect = isUserTrue === isExpectedTrue;
    return {
      isCorrect,
      correctAnswer: isExpectedTrue ? 'Đúng' : 'Sai',
    };
  }

  // multiple_choice hoặc fill_blank
  const normalizedUser = String(answer ?? '').trim().toLowerCase();
  const normalizedExpected = String(correctAnswer ?? '').trim().toLowerCase();

  const isCorrect = normalizedUser === normalizedExpected;

  return {
    isCorrect,
    correctAnswer: String(correctAnswer),
  };
}

/**
 * Đánh giá và xếp loại kết quả bài thi Quiz
 * @param {Array} questions - Danh sách câu hỏi
 * @param {Object|Array} answers - Map question.id -> answer hoặc mảng câu trả lời
 * @returns {Object} { total, correctCount, incorrectCount, percentage, rank, details }
 */
export function evaluateQuizResults(questions = [], answers = {}) {
  const total = Array.isArray(questions) ? questions.length : 0;
  if (total === 0) {
    return {
      total: 0,
      correctCount: 0,
      incorrectCount: 0,
      percentage: 0,
      rank: 'Cần cố gắng',
      details: [],
    };
  }

  let correctCount = 0;
  const details = [];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const rawAnswer = Array.isArray(answers) ? answers[i] : (answers[q.id] ?? answers[i]);
    const { isCorrect, correctAnswer } = checkAnswer(q, rawAnswer);

    if (isCorrect) {
      correctCount++;
    }

    details.push({
      question: q,
      userAnswer: rawAnswer,
      isCorrect,
      correctAnswer,
    });
  }

  const incorrectCount = total - correctCount;
  const percentage = Math.round((correctCount / total) * 100);

  let rank = 'Cần cố gắng';
  if (percentage >= 90) {
    rank = 'Xuất sắc';
  } else if (percentage >= 80) {
    rank = 'Giỏi';
  } else if (percentage >= 60) {
    rank = 'Đạt';
  }

  return {
    total,
    correctCount,
    incorrectCount,
    percentage,
    rank,
    details,
  };
}
