export interface GradeClassLike {
  grade?: number | string | null;
  classNum?: number | string | null;
}

export interface StudentSortable extends GradeClassLike {
  studentNo?: number | string | null;
  name?: string | null;
  studentName?: string | null;
  studentId?: string | null;
}

export interface ParsedStudentId {
  studentId: string;
  grade: number | null;
  classNum: number | null;
  studentNo: number | null;
}

/**
 * 숫자/문자열("1", "10", "1학년")을 안전한 양의 정수로 변환 (없거나 잘못된 값은 999)
 */
function toSafeNumber(value: number | string | null | undefined, fallback = 999): number {
  if (value == null || value === '') return fallback;
  const direct = Number(value);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const match = String(value).match(/\d+/);
  if (match) {
    const parsed = Number(match[0]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

/**
 * 5자리 학번(예: "10302")을 grade(1), classNum(3), studentNo(2)로 자동 분리
 */
export function parseStudentId(raw: string | number | null | undefined): ParsedStudentId {
  const cleaned = String(raw ?? '').replace(/\D/g, '');
  const fiveDigit = cleaned.match(/^(\d)(\d{2})(\d{2})$/);
  if (fiveDigit) {
    const grade = Number(fiveDigit[1]);
    const classNum = Number(fiveDigit[2]);
    const studentNo = Number(fiveDigit[3]);
    return {
      studentId: fiveDigit[0],
      grade: grade > 0 ? grade : null,
      classNum: classNum > 0 ? classNum : null,
      studentNo: studentNo > 0 ? studentNo : null,
    };
  }
  return {
    studentId: String(raw ?? '').trim(),
    grade: null,
    classNum: null,
    studentNo: null,
  };
}

/**
 * 저장된 studentId 또는 (grade, classNum, studentNo)로 5자리 학번 문자열 생성
 */
export function getDisplayStudentId(item: {
  studentId?: string | null;
  grade?: number | string | null;
  classNum?: number | string | null;
  studentNo?: number | string | null;
  location?: string | null;
}): string {
  const rawId = String(item.studentId ?? '').trim();
  if (rawId) return rawId;
  if (item.location && item.location !== '교실') return '';
  const g = Number(item.grade);
  const c = Number(item.classNum);
  const n = Number(item.studentNo);
  if (Number.isInteger(g) && g > 0 && Number.isInteger(c) && c > 0 && Number.isInteger(n) && n > 0) {
    return `${g}${String(c).padStart(2, '0')}${String(n).padStart(2, '0')}`;
  }
  return '';
}

/**
 * 전입생 등 관리번호가 없는 행에 부여된 임시 고유키(UNASSIGNED-학번) 여부 판별
 */
export function isUnassignedDeviceId(deviceId: string | null | undefined): boolean {
  return /^UNASSIGNED-/i.test(String(deviceId ?? '').trim());
}

/**
 * 화면 표시용 관리번호 (UNASSIGNED- 임시키는 '-' 또는 '미배정'으로 표시)
 */
export function getDisplayDeviceId(
  deviceId: string | null | undefined,
  fallback: '-' | '미배정' = '미배정'
): string {
  const trimmed = String(deviceId ?? '').trim();
  if (!trimmed || isUnassignedDeviceId(trimmed)) return fallback;
  return trimmed;
}

/**
 * "1-10", "102", "1학년 2반" 같은 학년반 문자열에서 학년/반 숫자를 추출
 */
export function extractGradeClassNumbers(key: string): { grade: number; classNum: number } {
  const trimmed = String(key || '').trim();
  const sepMatch = trimmed.match(/(\d+)\D+(\d+)/);
  if (sepMatch) {
    return {
      grade: toSafeNumber(sepMatch[1]),
      classNum: toSafeNumber(sepMatch[2]),
    };
  }
  const compactMatch = trimmed.match(/^(\d)(\d{2})$/);
  if (compactMatch) {
    return {
      grade: toSafeNumber(compactMatch[1]),
      classNum: toSafeNumber(compactMatch[2]),
    };
  }
  return { grade: toSafeNumber(trimmed), classNum: 999 };
}

/**
 * 공통 학년반 숫자 기준 자연 정렬 (예: 1-1 -> 1-2 -> 1-10 -> 2-1)
 */
export function compareGradeClass(a: GradeClassLike, b: GradeClassLike): number {
  const gA = toSafeNumber(a.grade);
  const gB = toSafeNumber(b.grade);
  if (gA !== gB) return gA - gB;
  const cA = toSafeNumber(a.classNum);
  const cB = toSafeNumber(b.classNum);
  return cA - cB;
}

/**
 * "1-1", "1-10", "1-2" 같은 문자열 키 배열용 학년반 자연 정렬
 */
export function compareGradeClassKey(a: string, b: string): number {
  const parsedA = extractGradeClassNumbers(a);
  const parsedB = extractGradeClassNumbers(b);
  const diff = compareGradeClass(parsedA, parsedB);
  if (diff !== 0) return diff;
  return String(a).localeCompare(String(b), 'ko', { numeric: true });
}

/**
 * 동일 학년반 내 번호(숫자) → 이름(가나다순) → 보조키(natural) 정렬
 */
export function compareByGradeClassNoName(
  a: StudentSortable & { deviceId?: string | null },
  b: StudentSortable & { deviceId?: string | null }
): number {
  const gcDiff = compareGradeClass(a, b);
  if (gcDiff !== 0) return gcDiff;

  const noA = toSafeNumber(a.studentNo);
  const noB = toSafeNumber(b.studentNo);
  if (noA !== noB) return noA - noB;

  const nameA = (a.studentName ?? a.name ?? '').trim();
  const nameB = (b.studentName ?? b.name ?? '').trim();
  if (nameA && !nameB) return -1;
  if (!nameA && nameB) return 1;
  const nameCmp = nameA.localeCompare(nameB, 'ko', { numeric: true });
  if (nameCmp !== 0) return nameCmp;

  const tailA = (a.studentId ?? a.deviceId ?? '').trim();
  const tailB = (b.studentId ?? b.deviceId ?? '').trim();
  return tailA.localeCompare(tailB, 'ko', { numeric: true });
}

function getSortableStudentIdNumber(item: StudentSortable & { location?: string | null }): number {
  if (item.location && item.location !== '교실') return 999999;
  const sid = getDisplayStudentId(item).replace(/\D/g, '');
  if (sid.length > 0) {
    const n = Number(sid);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const g = toSafeNumber(item.grade, 0);
  const c = toSafeNumber(item.classNum, 0);
  if (g > 0 && c > 0) {
    const no = toSafeNumber(item.studentNo, 99);
    return g * 10000 + c * 100 + Math.min(no, 99);
  }
  return 999999;
}

/**
 * 학번 숫자 오름차순 → 이름 가나다순 → 관리번호 오름차순 정렬
 */
export function compareByStudentIdName(
  a: StudentSortable & { deviceId?: string | null; location?: string | null },
  b: StudentSortable & { deviceId?: string | null; location?: string | null }
): number {
  const idDiff = getSortableStudentIdNumber(a) - getSortableStudentIdNumber(b);
  if (idDiff !== 0) return idDiff;

  const nameA = (a.studentName ?? a.name ?? '').trim();
  const nameB = (b.studentName ?? b.name ?? '').trim();
  if (nameA && !nameB) return -1;
  if (!nameA && nameB) return 1;
  const nameCmp = nameA.localeCompare(nameB, 'ko', { numeric: true });
  if (nameCmp !== 0) return nameCmp;

  const tailA = (a.deviceId ?? a.studentId ?? '').trim();
  const tailB = (b.deviceId ?? b.studentId ?? '').trim();
  return tailA.localeCompare(tailB, 'ko', { numeric: true });
}
