import { DeviceRecord } from '../types';
import {
  getDisplayStudentId,
  isUnassignedDeviceId,
  parseStudentId,
} from './gradeClassSort';
import {
  isStudentSpareDevice,
  isTeacherCategoryDevice,
  normalizeEnrollmentStatus,
} from './deviceStatusLocation';

const MASTER_DB_CONFIG_STORAGE_KEY = 'dibeot_master_db_sync_config_v1';

export interface MasterDbConfig {
  gasUrl: string;
  secret: string;
}

export interface MasterDbStudent {
  studentId: string;
  name: string;
  department: string;
  rawStatus: string;
  normalizedEnrollment: 'O' | 'X';
  statusDate: string;
  statusNote: string;
}

export interface MasterDbFieldDiff {
  field: '이름' | '학과' | '재학여부';
  before: string;
  after: string;
  detail?: string;
}

export interface MasterDbChangedItem {
  key: string;
  studentId: string;
  device: DeviceRecord;
  master: MasterDbStudent;
  fieldDiffs: MasterDbFieldDiff[];
  statusBadgeText: string;
}

export interface MasterDbNewTransferItem {
  key: string;
  studentId: string;
  master: MasterDbStudent;
  previewDeviceId: string;
}

export interface MasterDbDiffReport {
  changed: MasterDbChangedItem[];
  newTransfers: MasterDbNewTransferItem[];
  matchedUnchangedCount: number;
  skippedInactiveNewCount: number;
  preservedOnlyInDibeotCount: number;
  totalMasterCount: number;
  fetchedAt: string;
}

export function loadMasterDbConfig(): MasterDbConfig {
  if (typeof window === 'undefined') return { gasUrl: '', secret: '' };
  try {
    const raw = window.localStorage.getItem(MASTER_DB_CONFIG_STORAGE_KEY);
    if (!raw) return { gasUrl: '', secret: '' };
    const parsed = JSON.parse(raw) as Partial<MasterDbConfig>;
    return {
      gasUrl: String(parsed?.gasUrl ?? '').trim(),
      secret: String(parsed?.secret ?? '').trim(),
    };
  } catch {
    return { gasUrl: '', secret: '' };
  }
}

export function saveMasterDbConfig(config: MasterDbConfig): void {
  if (typeof window === 'undefined') return;
  const clean: MasterDbConfig = {
    gasUrl: config.gasUrl.trim(),
    secret: config.secret.trim(),
  };
  window.localStorage.setItem(MASTER_DB_CONFIG_STORAGE_KEY, JSON.stringify(clean));
}

export function clearMasterDbConfig(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(MASTER_DB_CONFIG_STORAGE_KEY);
}

export function validateMasterDbUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '마스터 DB GAS URL을 입력해 주세요.';
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) {
      return '안전한 HTTPS URL(예: https://script.google.com/macros/s/.../exec)을 입력해 주세요.';
    }
    return null;
  } catch {
    return '올바른 URL 형식이 아닙니다.';
  }
}

function normalizeObjKey(k: string): string {
  return k
    .normalize('NFC')
    .replace(/[\uFEFF\u200B-\u200D\u00A0\u3000_\-\s]+/g, '')
    .toLowerCase();
}

function pickField(
  obj: Record<string, unknown>,
  normalizedMap: Map<string, unknown>,
  keys: string[]
): string {
  for (const k of keys) {
    const direct = obj[k];
    if (direct !== undefined && direct !== null && String(direct).trim() !== '') {
      return String(direct).trim();
    }
    const norm = normalizedMap.get(normalizeObjKey(k));
    if (norm !== undefined && norm !== null && String(norm).trim() !== '') {
      return String(norm).trim();
    }
  }
  return '';
}

const ENGLISH_MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function formatDateToKstYmd(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to local calendar fields
  }
  const y = String(date.getFullYear());
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateHint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // 1) ISO 타임스탬프 (예: 2026-12-25T00:11:43.000Z 또는 +09:00) -> KST YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    const parsedIso = new Date(trimmed);
    const kst = formatDateToKstYmd(parsedIso);
    if (kst) return kst;
  }

  // 2) YYYY-MM-DD / YYYY.MM.DD / YYYY/MM/DD (공백 허용, 뒤 시간 문자열 제거)
  const ymd = trimmed.match(/^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }

  // 3) JS Date 문자열 (예: Fri Dec 25 2026 09:11:43 GMT+0900 (한국 표준시))
  const jsDateMatch = trimmed.match(
    /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})(?:\s+.*)?$/i
  );
  if (jsDateMatch) {
    const strippedTzLabel = trimmed.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const parsedJs = new Date(strippedTzLabel);
    const kst = formatDateToKstYmd(parsedJs);
    if (kst) return kst;
    const mon = ENGLISH_MONTH_MAP[jsDateMatch[1].toLowerCase()];
    if (mon) {
      return `${jsDateMatch[3]}-${mon}-${jsDateMatch[2].padStart(2, '0')}`;
    }
  }

  // 4) 기타 표준 Date 파싱 가능 문자열 (4자리 연도 또는 영문 월명이 포함된 경우만 파싱)
  if (/(?:19|20)\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i.test(trimmed)) {
    const strippedTzLabel = trimmed.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const parsed = new Date(strippedTzLabel);
    const kst = formatDateToKstYmd(parsed);
    if (kst) return kst;
  }

  return trimmed;
}

function normalizeInlineDateStrings(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';

  // 텍스트 내 포함된 긴 JS Date 문자열 -> YYYY-MM-DD 치환
  let cleaned = trimmed.replace(
    /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{4}(?:\s+\d{2}:\d{2}:\d{2})?(?:\s+GMT[+-]\d{4})?(?:\s*\([^)]*\))?/gi,
    (match) => formatDateHint(match)
  );

  // 텍스트 내 포함된 ISO 타임스탬프 -> YYYY-MM-DD 치환
  cleaned = cleaned.replace(
    /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g,
    (match) => formatDateHint(match)
  );

  return cleaned.replace(/\s+/g, ' ').trim();
}

export function normalizeMasterDbEnrollment(rawStatus: string): 'O' | 'X' {
  const norm = normalizeEnrollmentStatus(rawStatus, {
    defaultValue: 'O',
    strictOX: true,
  });
  return norm === 'X' ? 'X' : 'O';
}

function normalizeMasterDbStudentRecord(raw: unknown): MasterDbStudent | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const normMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    const nk = normalizeObjKey(k);
    if (!normMap.has(nk) || (String(normMap.get(nk) ?? '').trim() === '' && String(v ?? '').trim() !== '')) {
      normMap.set(nk, v);
    }
  }

  let studentId = pickField(obj, normMap, [
    'studentId',
    'student_id',
    'sid',
    '학번',
    '학생번호',
  ]);
  if (!studentId) {
    const g = pickField(obj, normMap, ['grade', '학년']).replace(/\D/g, '');
    const c = pickField(obj, normMap, ['classNum', 'class', '반']).replace(/\D/g, '');
    const n = pickField(obj, normMap, ['studentNo', 'number', 'no', '번호']).replace(/\D/g, '');
    if (g && c && n) {
      studentId = `${g}${c.padStart(2, '0')}${n.padStart(2, '0')}`;
    }
  }
  const cleanStudentId = studentId.replace(/\s+/g, '');
  if (!cleanStudentId) return null;

  const name = pickField(obj, normMap, [
    'name',
    'studentName',
    'student_name',
    '이름',
    '학생명',
    '성명',
  ]);
  const department = pickField(obj, normMap, [
    'department',
    'dept',
    'major',
    '학과',
    '과',
    '전공',
    '계열',
  ]);
  const rawStatus = normalizeInlineDateStrings(
    pickField(obj, normMap, [
      'status',
      'enrollmentStatus',
      'enrollment_status',
      'state',
      '상태',
      '학적상태',
      '재학여부',
      '학적',
    ])
  );
  const statusDate = formatDateHint(
    pickField(obj, normMap, [
      'statusDate',
      'status_date',
      'changedAt',
      'changed_at',
      'transferDate',
      '변동일',
      '변경일',
      '전출일',
      '상태변경일',
      'updatedAt',
    ])
  );
  const statusNote = normalizeInlineDateStrings(
    pickField(obj, normMap, [
      'statusNote',
      'reason',
      'note',
      'memo',
      '변동사유',
      '사유',
      '비고',
    ])
  );

  const normalizedEnrollment = normalizeMasterDbEnrollment(rawStatus || '재학');

  return {
    studentId: cleanStudentId,
    name,
    department,
    rawStatus: rawStatus || (normalizedEnrollment === 'O' ? '재학' : '비재학'),
    normalizedEnrollment,
    statusDate,
    statusNote,
  };
}

function extractStudentsArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  if (Array.isArray(obj.students)) return obj.students;
  if (Array.isArray(obj.data)) return obj.data;
  if (Array.isArray(obj.rows)) return obj.rows;
  if (Array.isArray(obj.items)) return obj.items;
  if (obj.data && typeof obj.data === 'object') {
    const nested = obj.data as Record<string, unknown>;
    if (Array.isArray(nested.students)) return nested.students;
    if (Array.isArray(nested.rows)) return nested.rows;
    if (Array.isArray(nested.items)) return nested.items;
  }
  return [];
}

/**
 * 마스터 DB GAS 웹 앱에서 학생 명부를 읽기 전용(GET ?action=students&secret=...)으로 조회
 */
export async function fetchMasterDbStudents(
  config: MasterDbConfig
): Promise<MasterDbStudent[]> {
  const urlErr = validateMasterDbUrl(config.gasUrl);
  if (urlErr) throw new Error(urlErr);
  const cleanSecret = config.secret.trim();
  if (!cleanSecret) {
    throw new Error('마스터 DB 시크릿 토큰을 입력해 주세요.');
  }

  const endpoint = new URL(config.gasUrl.trim());
  endpoint.searchParams.set('action', 'students');
  endpoint.searchParams.set('secret', cleanSecret);

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 25_000);

  let response: Response;
  try {
    response = await fetch(endpoint.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('마스터 DB 응답 시간이 초과되었습니다(25초). 잠시 후 다시 시도해 주세요.');
    }
    throw new Error(
      '마스터 DB에 연결할 수 없습니다. GAS 웹 앱 URL과 배포 권한(모든 사용자 접근 허용)을 확인해 주세요.'
    );
  } finally {
    window.clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw new Error(`마스터 DB 서버 오류 (HTTP ${response.status})`);
  }

  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      '마스터 DB 응답이 JSON 형식이 아닙니다. GAS 웹 앱 배포 URL 및 인증 설정을 확인해 주세요.'
    );
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (obj.ok === false || obj.success === false) {
      throw new Error(
        String(obj.error || obj.message || '마스터 DB 인증 또는 조회에 실패했습니다.')
      );
    }
  }

  const rawList = extractStudentsArray(parsed);
  const normalized: MasterDbStudent[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    const student = normalizeMasterDbStudentRecord(item);
    if (!student) continue;
    if (seen.has(student.studentId)) continue;
    seen.add(student.studentId);
    normalized.push(student);
  }

  return normalized;
}

function buildStatusDetailHint(master: MasterDbStudent): string {
  const parts: string[] = [];
  if (master.rawStatus) parts.push(master.rawStatus);
  if (master.statusDate) parts.push(master.statusDate);
  if (parts.length === 0 && master.statusNote) parts.push(master.statusNote);
  return parts.join(' ');
}

function resolveUniqueUnassignedId(
  studentId: string,
  occupiedIds: Set<string>
): string {
  const base = `UNASSIGNED-${studentId}`;
  if (!occupiedIds.has(base)) return base;
  let suffix = 2;
  while (occupiedIds.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

/**
 * 마스터 DB 학생 명부와 디벗On 기기 목록을 학번(studentId) 기준으로 안전하게 비교(Diff)
 * - 비교 대상(4개만): 이름, 학과, 재학여부(O/X), 상태(안내용)
 * - 교원·예비 기기 및 마스터 DB에 없는 기기는 삭제하지 않고 그대로 유지
 */
export function buildMasterDbDiff(
  masterStudents: MasterDbStudent[],
  existingDevices: DeviceRecord[]
): MasterDbDiffReport {
  // 학번(studentId) 기준 기존 학생 배정 기기 맵 (교원·학생예비 기기는 수정 대상 제외)
  const studentDevicesBySid = new Map<string, DeviceRecord[]>();
  const allOccupiedDeviceIds = new Set<string>(existingDevices.map((d) => d.deviceId));
  let matchedDeviceIds = new Set<string>();

  for (const d of existingDevices) {
    if (isTeacherCategoryDevice(d) || isStudentSpareDevice(d)) continue;
    const sid = (String(d.studentId ?? '').trim() || getDisplayStudentId(d)).replace(/\s+/g, '');
    if (!sid) continue;
    const list = studentDevicesBySid.get(sid);
    if (list) list.push(d);
    else studentDevicesBySid.set(sid, [d]);
  }

  const changed: MasterDbChangedItem[] = [];
  const newTransfers: MasterDbNewTransferItem[] = [];
  let matchedUnchangedCount = 0;
  let skippedInactiveNewCount = 0;

  for (const master of masterStudents) {
    const matchedDevices = studentDevicesBySid.get(master.studentId) ?? [];

    if (matchedDevices.length === 0) {
      // 마스터 DB에는 있으나 디벗On에 없는 학생 중 재학('O')인 학생만 신규 전입생으로 안내
      if (master.normalizedEnrollment === 'O') {
        const previewDeviceId = resolveUniqueUnassignedId(
          master.studentId,
          allOccupiedDeviceIds
        );
        newTransfers.push({
          key: `NEW::${master.studentId}`,
          studentId: master.studentId,
          master,
          previewDeviceId,
        });
      } else {
        skippedInactiveNewCount += 1;
      }
      continue;
    }

    for (const device of matchedDevices) {
      matchedDeviceIds.add(device.deviceId);
      const fieldDiffs: MasterDbFieldDiff[] = [];

      // 1) 이름 비교
      const beforeName = String(device.studentName ?? '').trim();
      const afterName = master.name.trim();
      if (afterName && beforeName !== afterName) {
        fieldDiffs.push({
          field: '이름',
          before: beforeName || '(비어있음)',
          after: afterName,
        });
      }

      // 2) 학과 비교
      const beforeDept = String(device.department ?? '').trim();
      const afterDept = master.department.trim();
      if (afterDept && beforeDept !== afterDept) {
        fieldDiffs.push({
          field: '학과',
          before: beforeDept || '(비어있음)',
          after: afterDept,
        });
      }

      // 3) 재학여부(O/X) 비교 + 4) 마스터 DB 상태 안내 문구 첨부
      const beforeEnroll = normalizeEnrollmentStatus(device.enrollmentStatus);
      const afterEnroll = master.normalizedEnrollment;
      const statusDetail = buildStatusDetailHint(master);
      if (beforeEnroll !== afterEnroll) {
        fieldDiffs.push({
          field: '재학여부',
          before: beforeEnroll || '(비어있음)',
          after: afterEnroll,
          detail: statusDetail || undefined,
        });
      }

      if (fieldDiffs.length > 0) {
        changed.push({
          key: `CHG::${device.deviceId}`,
          studentId: master.studentId,
          device,
          master,
          fieldDiffs,
          statusBadgeText: statusDetail || master.rawStatus,
        });
      } else {
        matchedUnchangedCount += 1;
      }
    }
  }

  // 학번 오름차순 정렬
  changed.sort((a, b) => a.studentId.localeCompare(b.studentId, 'ko', { numeric: true }));
  newTransfers.sort((a, b) => a.studentId.localeCompare(b.studentId, 'ko', { numeric: true }));

  const preservedOnlyInDibeotCount = Math.max(
    0,
    existingDevices.length - matchedDeviceIds.size
  );

  return {
    changed,
    newTransfers,
    matchedUnchangedCount,
    skippedInactiveNewCount,
    preservedOnlyInDibeotCount,
    totalMasterCount: masterStudents.length,
    fetchedAt: new Date().toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }),
  };
}

/**
 * [변경 있음] 선택 항목에 대해 기존 IP·관리번호·시리얼번호·기기종류·구성품·비고를 100% 보존하고
 * 이름·학과·재학여부(O/X) 3개 필드만 안전하게 부분 업데이트한 DeviceRecord 생성
 */
export function buildMasterDbSafeUpdateDevice(
  existing: DeviceRecord,
  master: MasterDbStudent
): DeviceRecord {
  return {
    ...existing,
    components: { ...existing.components },
    studentName: master.name.trim() || existing.studentName,
    department: master.department.trim() || existing.department || '',
    enrollmentStatus: master.normalizedEnrollment,
  };
}

/**
 * [신규 전입생] 선택 항목에 대해 기기 미배정(UNASSIGNED-학번) DeviceRecord 생성
 */
export function buildMasterDbNewTransferDevice(
  master: MasterDbStudent,
  occupiedIds: Set<string>
): DeviceRecord {
  const deviceId = resolveUniqueUnassignedId(master.studentId, occupiedIds);
  occupiedIds.add(deviceId);
  const parsed = parseStudentId(master.studentId);

  return {
    deviceId,
    serial: '',
    modelId: '',
    purchaseYear: null,
    deviceType: '',
    deviceModel: '',
    model: '',
    brand: '',
    manufacturer: '',
    modelName: '',
    location: '교실',
    grade: parsed.grade,
    classNum: parsed.classNum,
    studentNo: parsed.studentNo,
    studentId: master.studentId,
    studentName: master.name.trim(),
    email: '',
    enrollmentStatus: 'O',
    ip: '',
    status: '미배정',
    components: {
      pen: true,
      case: true,
      charger: true,
      handedOut: false,
    },
    department: master.department.trim(),
    note: '',
  };
}

export function formatDeviceIdLabel(deviceId: string): string {
  return isUnassignedDeviceId(deviceId) ? '미배정' : deviceId;
}
