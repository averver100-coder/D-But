const CHOSUNG_LIST = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
  'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];

const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;
const CHOSUNG_INTERVAL = 588;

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
 * Matches Korean teacher names by substring OR chosung (e.g. "ㄱㅁㅅ" -> "김민수").
 */
export function matchKoreanName(target: string, query: string): boolean {
  const q = query.trim().replace(/\s+/g, '');
  if (!q) return true;
  const normalizedTarget = target.replace(/\s+/g, '');
  if (normalizedTarget.includes(q)) {
    return true;
  }
  if (isChosungQuery(q)) {
    return extractChosung(normalizedTarget).includes(q);
  }
  return false;
}
