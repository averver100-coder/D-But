const CHOSUNG_LIST = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
  'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];

const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;
const CHOSUNG_INTERVAL = 588;

function isSingleChosungChar(ch: string): boolean {
  return /^[ㄱ-ㅎ]$/.test(ch);
}

export function extractChosung(text: string): string {
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= HANGUL_BASE && code <= HANGUL_END) {
      const idx = Math.floor((code - HANGUL_BASE) / CHOSUNG_INTERVAL);
      result += CHOSUNG_LIST[idx] ?? text[i];
    } else {
      result += text[i];
    }
  }
  return result;
}

export function isChosungQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  return /^[ㄱ-ㅎ\s]+$/.test(trimmed);
}

/**
 * Matches Korean/English text by substring (case-insensitive), pure chosung
 * (e.g. "ㄱㅁㅅ" -> "김민수", "ㅌㅌ" -> "튜터"), or mixed syllable + chosung
 * during IME composition (e.g. "튜ㅌ" -> "튜터", "김ㅁ" -> "김민수").
 */
export function matchKoreanName(target: string, query: string): boolean {
  const q = query.trim().replace(/\s+/g, '').toLowerCase();
  if (!q) return true;
  const normalizedTarget = target.replace(/\s+/g, '').toLowerCase();
  if (!normalizedTarget) return false;

  if (normalizedTarget.includes(q)) {
    return true;
  }

  const targetChosung = extractChosung(normalizedTarget);
  if (isChosungQuery(q)) {
    return targetChosung.includes(q);
  }

  // Sliding window match supporting mixed Hangul syllables + chosung jamo (e.g. "튜ㅌ")
  if (q.length <= normalizedTarget.length) {
    for (let start = 0; start <= normalizedTarget.length - q.length; start++) {
      let matched = true;
      for (let i = 0; i < q.length; i++) {
        const qChar = q[i];
        const tChar = normalizedTarget[start + i];
        if (isSingleChosungChar(qChar)) {
          if (targetChosung[start + i] !== qChar) {
            matched = false;
            break;
          }
        } else if (tChar !== qChar) {
          matched = false;
          break;
        }
      }
      if (matched) return true;
    }
  }

  return false;
}
