import { Check, Pencil } from 'lucide-react';

export const FREQUENT_SYMPTOMS = [
  '펜 분실',
  '액정 불량',
  '충전 불량',
  '키보드&케이스 파손',
  '배터리 광탈',
  '전원 불량',
  '네트워크 오류',
] as const;

export const OTHER_SYMPTOM_LABEL = '기타(직접 입력)' as const;

export type FrequentSymptom = (typeof FREQUENT_SYMPTOMS)[number];

/**
 * Legacy compatibility: converts standalone "케이스 파손" into "키보드&케이스 파손"
 * without doubling when already prefixed with "키보드&".
 */
export function normalizeSymptomDisplayText(text: string): string {
  if (!text) return '';
  return text.replace(/키보드\s*&\s*케이스\s*파손|케이스\s*파손/g, '키보드&케이스 파손');
}

function toCanonicalSymptomToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed === '케이스 파손' || trimmed === '케이스파손' || trimmed === '키보드&케이스파손') {
    return '키보드&케이스 파손';
  }
  return trimmed;
}

/**
 * Toggles a symptom label cleanly inside a dot-separated memo/symptom string.
 */
export function toggleSymptomInText(currentText: string, symptom: string): string {
  const canonicalTarget = toCanonicalSymptomToken(symptom);
  const parts = currentText
    .split(/[·,]+/)
    .map(toCanonicalSymptomToken)
    .filter(Boolean);

  const exists = parts.includes(canonicalTarget);
  const nextParts = exists
    ? parts.filter((p) => p !== canonicalTarget)
    : [...parts, canonicalTarget];

  return nextParts.join(' · ');
}

export function hasSymptomInText(currentText: string, symptom: string): boolean {
  const canonicalTarget = toCanonicalSymptomToken(symptom);
  return currentText
    .split(/[·,]+/)
    .map(toCanonicalSymptomToken)
    .includes(canonicalTarget);
}

interface SymptomQuickPickerProps {
  value: string;
  onToggle: (symptom: FrequentSymptom) => void;
  onSelectOther?: () => void;
  otherActive?: boolean;
  compact?: boolean;
}

export function SymptomQuickPicker({
  value,
  onToggle,
  onSelectOther,
  otherActive = false,
  compact = false,
}: SymptomQuickPickerProps) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="빈출 증상 원터치 선택">
      {FREQUENT_SYMPTOMS.map((symptom) => {
        const selected = hasSymptomInText(value, symptom);
        return (
          <button
            key={symptom}
            type="button"
            aria-pressed={selected}
            onClick={() => onToggle(symptom)}
            className={`inline-flex items-center gap-1.5 rounded-lg border font-medium transition-colors whitespace-nowrap ${
              compact ? 'min-h-[36px] px-2.5 text-xs' : 'min-h-[40px] px-3 text-xs'
            } ${
              selected
                ? 'border-red-600 bg-red-600 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
            }`}
          >
            <span
              className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs border ${
                selected
                  ? 'border-white/80 bg-white/20 text-white'
                  : 'border-slate-300 bg-white'
              }`}
            >
              {selected && <Check className="h-2.5 w-2.5" />}
            </span>
            {symptom}
          </button>
        );
      })}

      {onSelectOther && (
        <button
          type="button"
          aria-pressed={otherActive}
          onClick={onSelectOther}
          className={`inline-flex items-center gap-1.5 rounded-lg border font-medium transition-colors whitespace-nowrap ${
            compact ? 'min-h-[36px] px-2.5 text-xs' : 'min-h-[40px] px-3 text-xs'
          } ${
            otherActive
              ? 'border-slate-900 bg-slate-900 text-white'
              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
          }`}
        >
          <Pencil className="h-3 w-3" />
          {OTHER_SYMPTOM_LABEL}
        </button>
      )}
    </div>
  );
}
