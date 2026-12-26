import { DeviceLocation, DeviceRecord, DeviceStatus } from '../types';

export const VALID_DEVICE_LOCATIONS: readonly DeviceLocation[] = [
  '교실',
  '교원 배정',
  '학생 예비',
  '교원 예비',
] as const;

export const SELECTABLE_DEVICE_STATUSES: readonly DeviceStatus[] = [
  '정상',
  '수리 대기',
  '수리 중',
  '고장/파손',
  '분실',
] as const;

export const VALID_DEVICE_STATUSES: readonly DeviceStatus[] = [
  '정상',
  '수리 대기',
  '수리 중',
  '고장/파손',
  '분실',
  '미배정',
] as const;

export const DEVICE_LOCATION_OPTIONS: readonly { value: DeviceLocation; label: string }[] = [
  { value: '교실', label: '교실 (학생 배정)' },
  { value: '교원 배정', label: '교원 배정' },
  { value: '학생 예비', label: '학생 예비' },
  { value: '교원 예비', label: '교원 예비' },
] as const;

export function getDeviceLocationLabel(location: DeviceLocation | string): string {
  if (location === '교실') return '교실 (학생 배정)';
  return String(location || '교실');
}

export function isLegacyRepairLocation(rawLocation: unknown): boolean {
  const compact = String(rawLocation ?? '').trim().replace(/\s+/g, '');
  return compact === '수리' || compact === '수리(수리대기)' || compact === '수리대기' || compact === '수리중';
}

export function normalizeDeviceLocation(
  rawLocation: unknown,
  options?: {
    rawStatus?: unknown;
    hasStudentAssignment?: boolean;
    fallback?: DeviceLocation;
  }
): DeviceLocation {
  const trimmed = String(rawLocation ?? '').trim();
  const compact = trimmed.replace(/\s+/g, '');
  const statusCompact = String(options?.rawStatus ?? '').trim().replace(/\s+/g, '');

  if (
    compact === '교실' ||
    compact === '교실(학생배정)' ||
    compact === '학생배정' ||
    compact === '교실배정' ||
    compact === '학생'
  ) {
    return '교실';
  }
  if (
    compact === '교원배정' ||
    compact === '교원(배정)' ||
    compact === '교원' ||
    compact === '교사배정' ||
    compact === '교사(배정)' ||
    compact === '교사'
  ) {
    return '교원 배정';
  }
  if (
    compact === '교원예비' ||
    compact === '교원(예비)' ||
    compact === '교사예비' ||
    compact === '교사(예비)'
  ) {
    return '교원 예비';
  }
  if (
    compact === '학생예비' ||
    compact === '학생(예비)' ||
    compact === '예비보관' ||
    compact === '보관' ||
    compact === '예비'
  ) {
    return '학생 예비';
  }

  // 구버전 '수리' 위치로 저장된 데이터는 학생 배정 여부에 따라 교실 또는 학생 예비로 이관
  if (isLegacyRepairLocation(trimmed)) {
    return options?.hasStudentAssignment ? '교실' : '학생 예비';
  }

  // 구버전 status가 '예비 보관'이었던 행 자동 호환
  if (statusCompact === '예비보관') {
    return '학생 예비';
  }

  return options?.fallback ?? '교실';
}

export function normalizeDeviceStatus(
  rawStatus: unknown,
  options?: {
    rawLocation?: unknown;
    isUnassigned?: boolean;
    fallback?: DeviceStatus;
  }
): DeviceStatus {
  const trimmed = String(rawStatus ?? '').trim();
  const compact = trimmed.replace(/\s+/g, '');

  if (compact === '수리대기') return '수리 대기';
  if (compact === '수리중') return '수리 중';
  if (
    compact === '고장/파손' ||
    compact === '고장' ||
    compact === '파손' ||
    compact === '고장(파손)'
  ) {
    return '고장/파손';
  }
  if (compact === '분실') return '분실';
  if (compact === '미배정') return '미배정';
  if (compact === '예비보관') return '정상';

  if (compact === '정상' || !compact) {
    // 구버전 location='수리'였던 기기의 상태가 비어있거나 '정상'이면 '수리 대기'로 자동 이관
    if (isLegacyRepairLocation(options?.rawLocation)) {
      return '수리 대기';
    }
    if (!compact) {
      if (options?.isUnassigned) return '미배정';
      return options?.fallback ?? '정상';
    }
    return '정상';
  }

  if (options?.isUnassigned) return '미배정';
  return options?.fallback ?? '정상';
}

export function isStudentSpareDevice(d: Pick<DeviceRecord, 'location'>): boolean {
  const loc = String(d.location ?? '').trim().replace(/\s+/g, '');
  return loc === '학생예비' || loc === '예비보관' || loc === '보관';
}

export function isTeacherAssignedDevice(d: Pick<DeviceRecord, 'location'>): boolean {
  const loc = String(d.location ?? '').trim().replace(/\s+/g, '');
  return loc === '교원배정' || loc === '교원';
}

export function isTeacherSpareDevice(d: Pick<DeviceRecord, 'location'>): boolean {
  const loc = String(d.location ?? '').trim().replace(/\s+/g, '');
  return loc === '교원예비';
}

export function isTeacherCategoryDevice(d: Pick<DeviceRecord, 'location'>): boolean {
  return isTeacherAssignedDevice(d) || isTeacherSpareDevice(d);
}

/**
 * 상단 빠른 필터 [고장·수리] 및 이상 상태 판별 (location이 아니라 status 기준으로만 집계)
 */
export function isFaultyOrRepairStatus(status: DeviceStatus | string | null | undefined): boolean {
  const compact = String(status ?? '').trim().replace(/\s+/g, '');
  return (
    compact === '수리대기' ||
    compact === '수리중' ||
    compact === '고장/파손' ||
    compact === '고장' ||
    compact === '파손' ||
    compact === '분실'
  );
}

/**
 * 재학여부 값을 영문 대문자 'O' / 'X'로 통일 정규화
 * - ○, ◯, ●, 〇, Ｏ, o, O, 재학 -> 'O'
 * - ×, ✕, ✖, ✘, Ⅹ, Ｘ, x, X, 비재학, 전출, 자퇴, 휴학, 졸업, 제적 -> 'X'
 * - 빈 값은 options.defaultValue (기본 '') 반환
 */
export function normalizeEnrollmentStatus(
  val: unknown,
  options?: { defaultValue?: 'O' | 'X' | ''; strictOX?: boolean }
): string {
  if (val === true) return 'O';
  if (val === false) return 'X';

  const trimmed = String(val ?? '').trim();
  if (!trimmed) return options?.defaultValue ?? '';

  const compact = trimmed.replace(/\s+/g, '');
  const nfkcUpper = compact.normalize('NFKC').toUpperCase();

  // X 계열을 먼저 검사 ('비재학', '미재학' 등이 '재학'에 매칭되지 않도록)
  if (
    compact === '×' ||
    compact === '✕' ||
    compact === '✖' ||
    compact === '✘' ||
    compact === 'Ⅹ' ||
    compact === 'ⅹ' ||
    compact === 'Ｘ' ||
    compact === 'ｘ' ||
    nfkcUpper === 'X' ||
    nfkcUpper === 'N' ||
    nfkcUpper === 'FALSE' ||
    compact.includes('비재학') ||
    compact.includes('미재학') ||
    compact.includes('전출') ||
    compact.includes('자퇴') ||
    compact.includes('퇴학') ||
    compact.includes('휴학') ||
    compact.includes('졸업') ||
    compact.includes('제적')
  ) {
    return 'X';
  }

  // O 계열 검사
  if (
    compact === '○' ||
    compact === '◯' ||
    compact === '●' ||
    compact === '〇' ||
    compact === 'Ｏ' ||
    compact === 'ｏ' ||
    nfkcUpper === 'O' ||
    nfkcUpper === 'Y' ||
    nfkcUpper === 'TRUE' ||
    compact === '재학' ||
    compact.includes('재학')
  ) {
    return 'O';
  }

  if (options?.strictOX) {
    return options?.defaultValue || 'O';
  }
  return trimmed;
}

