let commonVocabPromise = null;

async function loadCommonVocabWords() {
  if (!commonVocabPromise) {
    commonVocabPromise = import('./commonVocab.js')
      .then((mod) => (Array.isArray(mod?.COMMON_VOCAB_WORDS) ? mod.COMMON_VOCAB_WORDS : []))
      .catch((err) => {
        commonVocabPromise = null;
        console.warn('Failed to load commonVocab:', err);
        return [];
      });
  }
  return commonVocabPromise;
}

/**
 * Save user custom word to localStorage for personalized autocomplete
 */
export function saveCustomWord(word) {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  if (!word || typeof word !== 'string') return;
  const clean = word.trim().toLowerCase();
  if (!clean) return;
  try {
    const raw = localStorage.getItem('custom_vocab_words');
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return;
    if (!list.includes(clean)) {
      list.unshift(clean);
      if (list.length > 500) list.length = 500;
      localStorage.setItem('custom_vocab_words', JSON.stringify(list));
    }
  } catch (e) {
    console.error('Error saving custom word:', e);
  }
}

/**
 * Get autocomplete suggestions:
 * 1. Custom words from localStorage
 * 2. Oxford 5000 / CEFR ~10,000 common words
 * 3. Fallback to Datamuse API if < 4 results
 */
export async function getAutocompleteSuggestions(prefix, maxResults = 8, signal = undefined) {
  if (!prefix || typeof prefix !== 'string') return [];
  const query = prefix.trim().toLowerCase();
  if (!query) return [];

  const results = [];
  const seen = new Set();

  // 1. Check custom words from localStorage
  try {
    const raw = localStorage.getItem('custom_vocab_words');
    if (raw) {
      const customList = JSON.parse(raw);
      if (Array.isArray(customList)) {
        for (const word of customList) {
          if (typeof word === 'string' && word.startsWith(query) && !seen.has(word)) {
            seen.add(word);
            results.push(word);
            if (results.length >= maxResults) return results;
          }
        }
      }
    }
  } catch (e) {
    // Ignore localStorage errors
  }

  // 2. Dynamically load and search COMMON_VOCAB_WORDS on first autocomplete lookup
  const commonVocabWords = await loadCommonVocabWords();
  if (signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }
  for (const word of commonVocabWords) {
    if (word.startsWith(query) && !seen.has(word)) {
      seen.add(word);
      results.push(word);
      if (results.length >= maxResults) return results;
    }
  }

  // 3. Fallback to Datamuse API if < 4 results
  if (results.length < 4) {
    try {
      const resp = await fetch(`https://api.datamuse.com/sug?s=${encodeURIComponent(query)}`, { signal });
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data)) {
          for (const item of data) {
            const w = item.word ? item.word.toLowerCase() : '';
            if (w && !seen.has(w)) {
              seen.add(w);
              results.push(w);
              if (results.length >= maxResults) break;
            }
          }
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      console.warn('Datamuse suggestion fetch failed:', err);
    }
  }

  return results.slice(0, maxResults);
}

/**
 * Lookup definition & example from Free Dictionary API
 */
export async function lookupDictionary(word) {
  if (!word || typeof word !== 'string') return null;
  const cleanWord = word.trim();
  if (!cleanWord) return null;

  try {
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(1800) : undefined;
    const resp = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord)}`, { signal });
    if (!resp.ok) {
      if (resp.status === 404) {
        return null;
      }
      return null;
    }
    const data = await resp.json();
    if (!Array.isArray(data) || data.length === 0) {
      return null;
    }

    const firstEntry = data[0];
    const phonetic = firstEntry.phonetic || (firstEntry.phonetics && firstEntry.phonetics.find((p) => p.text)?.text) || '';

    const meanings = [];
    let primaryDefinition = '';
    let primaryExample = '';
    let primaryPos = '';

    for (const entry of data) {
      if (!entry.meanings) continue;
      for (const m of entry.meanings) {
        const pos = m.partOfSpeech || '';
        const defs = (m.definitions || []).map((d) => ({
          definition: d.definition || '',
          example: d.example || '',
          synonyms: d.synonyms || [],
          antonyms: d.antonyms || [],
        }));

        if (defs.length > 0) {
          meanings.push({
            partOfSpeech: pos,
            definitions: defs,
          });

          if (!primaryDefinition && defs[0].definition) {
            primaryDefinition = defs[0].definition;
            primaryPos = pos;
          }
          if (!primaryExample) {
            const ex = defs.find((d) => d.example)?.example;
            if (ex) primaryExample = ex;
          }
        }
      }
    }

    return {
      word: firstEntry.word || cleanWord,
      phonetic,
      primaryPos,
      primaryDefinition,
      primaryExample,
      meanings,
      raw: data,
    };
  } catch (err) {
    // Graceful fallback when free dictionary API is offline or times out
    return null;
  }
}
