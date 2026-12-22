/**
 * DeviceModels 시트에서 내려온 defaultComponents 값을 안전하게 문자열 배열로 정규화합니다.
 * - 이미 배열인 경우 각 항목을 문자열로 변환
 * - JSON 배열 문자열(예: '["S펜","충전기","케이스"]')인 경우 파싱 (이중 인코딩 포함)
 * - 쉼표 구분 문자열(예: 'S펜, 충전기, 케이스')인 경우 분리
 */
export const normalizeComponents = (val: unknown): string[] => {
  if (Array.isArray(val)) {
    return val.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item ?? '').trim()).filter(Boolean);
      }
      if (typeof parsed === 'string') {
        return normalizeComponents(parsed);
      }
    } catch {
      // JSON 파싱 실패 시 쉼표 구분 문자열로 처리
    }
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
};
