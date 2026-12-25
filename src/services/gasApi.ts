import { createInitialMockState, MockDatabaseState } from '../data/mockData';
import { compareGradeClass, isUnassignedDeviceId, parseStudentId } from '../utils/gradeClassSort';
import { normalizeComponents } from '../utils/deviceComponents';
import {
  isStudentSpareDevice,
  normalizeDeviceLocation,
  normalizeDeviceStatus,
  normalizeEnrollmentStatus,
  VALID_DEVICE_LOCATIONS,
  VALID_DEVICE_STATUSES,
} from '../utils/deviceStatusLocation';
import {
  AppDataSnapshot,
  AuthSession,
  BackupRecord,
  ChargerRecord,
  ChargerStatus,
  ClassSettingRecord,
  ConfigMap,
  DeviceComponents,
  DeviceLocation,
  DeviceModelRecord,
  DeviceRecord,
  DeviceStatus,
  DistributionMode,
  EnrollmentStatus,
  HubSummary,
  IssueStatus,
  StudentRecord,
  UserRecord,
  UserRole,
  UserStatus,
} from '../types';
import { detectFleetIpAnomalies, isDeviceInTargetScope, isValidIpv4 } from '../utils/ipValidation';
import { isAuthFailureMessage } from '../utils/authSessionStorage';
import {
  applyBackupWithRollingRetention,
  AUTO_BACKUP_COOLDOWN_MS,
  AUTO_BACKUP_DAILY_COUNT_KEY,
  AUTO_BACKUP_DAILY_DATE_KEY,
  AUTO_BACKUP_DAILY_LIMIT,
  AUTO_BACKUP_ENABLED_KEY,
  AUTO_BACKUP_MAX_RETENTION,
  BACKUP_HISTORY_KEY,
  formatKstStamp,
  getKstDateKey,
  isAutoBackupEnabled,
  LAST_AUTO_BACKUP_AT_KEY,
  parseBackupHistory,
} from '../utils/backupPolicy';

const GAS_API_URL = (import.meta.env.VITE_GAS_API_URL as string | undefined)?.trim() || '';
const REQUEST_TIMEOUT_MS = 20_000; // 20초 타임아웃
const MAX_RETRIES = 1; // 1회 자동 재시도
const MANUAL_BACKUP_COOLDOWN_MS = 60 * 60 * 1000; // 1시간 쿨다운
const SNAPSHOT_CACHE_KEY = 'dibeoton_snapshot_cache_v5';

export const isLiveGasConnected = Boolean(GAS_API_URL);

function buildGasActionUrl(action: string, bustCache = false): string {
  const sep = GAS_API_URL.includes('?') ? '&' : '?';
  const base = `${GAS_API_URL}${sep}action=${encodeURIComponent(action)}`;
  return bustCache ? `${base}&_t=${Date.now()}` : base;
}

let onAuthFailureHandler: ((reason: string) => void) | null = null;

export function registerAuthFailureHandler(
  handler: ((reason: string) => void) | null
): void {
  onAuthFailureHandler = handler;
}

interface StoredSnapshotCache {
  mode: 'live' | 'mock';
  dataVersion: string;
  snapshot: AppDataSnapshot;
  savedAt: string;
}

// 인메모리 캐시 + localStorage 동기화 캐시 (dataVersion 기반 무효화)
let cachedVersion: string | null = null;
let cachedSnapshot: AppDataSnapshot | null = null;
let verifiedServerVersion: string | null = null;
let inFlightVersionPromise: Promise<string> | null = null;
let inFlightBootstrapPromise: Promise<AppDataSnapshot> | null = null;

function readCachedSnapshotFromStorage(): AppDataSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSnapshotCache>;
    const currentMode: 'live' | 'mock' = GAS_API_URL ? 'live' : 'mock';
    if (parsed.mode !== currentMode || !parsed.snapshot) {
      return null;
    }
    const normalized = normalizeSnapshot(parsed.snapshot);
    if (!normalized.dataVersion && parsed.dataVersion) {
      normalized.dataVersion = parsed.dataVersion;
      normalized.config.dataVersion = parsed.dataVersion;
    }
    return normalized;
  } catch {
    return null;
  }
}

function persistSnapshotCache(snapshot: AppDataSnapshot): AppDataSnapshot {
  const normalized = normalizeSnapshot(snapshot);
  cachedVersion = normalized.dataVersion || null;
  cachedSnapshot = normalized;
  if (normalized.dataVersion) {
    verifiedServerVersion = normalized.dataVersion;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const payload: StoredSnapshotCache = {
        mode: GAS_API_URL ? 'live' : 'mock',
        dataVersion: normalized.dataVersion || '',
        snapshot: normalized,
        savedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(SNAPSHOT_CACHE_KEY, JSON.stringify(payload));
    } catch {
      // 저장 공간 부족 등 예외는 앱 동작을 막지 않음
    }
  }
  return normalized;
}

function clearPersistedSnapshotCache(): void {
  cachedVersion = null;
  cachedSnapshot = null;
  verifiedServerVersion = null;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(SNAPSHOT_CACHE_KEY);
    } catch {
      // ignore
    }
  }
}

// 데모/테스트용 인메모리 DB (GAS URL 미설정 시 동작)
let mockDb: MockDatabaseState = createInitialMockState();

function cloneSnapshotFromMock(): AppDataSnapshot {
  return normalizeSnapshot({
    users: (mockDb.users ?? []).map(({ pin, ...rest }) => ({
      ...rest,
      hasPin: Boolean(pin && pin.trim().length > 0),
      resetRequestedAt: rest.resetRequestedAt ?? '',
    })),
    students: (mockDb.students ?? []).map((s) => ({ ...s })),
    deviceModels: (mockDb.deviceModels ?? []).map((m) => ({
      ...m,
      defaultComponents: normalizeComponents(m.defaultComponents),
    })),
    chargers: (mockDb.chargers ?? []).map((c) => ({ ...c })),
    classSettings: Array.isArray(mockDb.classSettings)
      ? mockDb.classSettings.map((cs) => ({ ...cs }))
      : undefined,
    devices: (mockDb.devices ?? []).map((d) => ({
      ...d,
      components: { ...d.components },
    })),
    inspections: (mockDb.inspections ?? []).map((i) => ({ ...i })),
    issues: (mockDb.issues ?? []).map((i) => ({ ...i })),
    auditLogs: [...(mockDb.auditLogs ?? [])].sort((a, b) =>
      b.timestamp.localeCompare(a.timestamp)
    ),
    config: { ...(mockDb.config ?? {}) },
    dataVersion: mockDb.config?.dataVersion,
  });
}

function appendMockAudit(
  actor: string,
  role: UserRole,
  action: string,
  detail: string
): void {
  mockDb.auditLogs.unshift({
    timestamp: new Date().toISOString(),
    actor,
    role,
    action,
    detail,
  });
}

const BACKUP_META_CONFIG_KEYS = new Set<string>([
  AUTO_BACKUP_ENABLED_KEY,
  'AUTO_BACKUP_ENABLED',
  LAST_AUTO_BACKUP_AT_KEY,
  AUTO_BACKUP_DAILY_DATE_KEY,
  AUTO_BACKUP_DAILY_COUNT_KEY,
  BACKUP_HISTORY_KEY,
  'BACKUP_HISTORY',
  'BACKUP_FOLDER_ID',
  'LAST_MANUAL_BACKUP_AT',
  'dataVersion',
]);

// 로컬/미리보기 모드에서 복원 시 사용할 백업별 스냅샷 저장소
const mockBackupSnapshots = new Map<string, MockDatabaseState>();

function cloneMockDbForBackup(): MockDatabaseState {
  return JSON.parse(JSON.stringify(mockDb)) as MockDatabaseState;
}

function maybeRunMockAutoBackup(actor: string, role: UserRole): void {
  try {
    if (!isAutoBackupEnabled(mockDb.config)) return;
    const folderId = mockDb.config.BACKUP_FOLDER_ID?.trim();
    if (!folderId) return;

    const nowMs = Date.now();
    const lastIso = String(mockDb.config[LAST_AUTO_BACKUP_AT_KEY] || '').trim();
    if (lastIso) {
      const lastMs = new Date(lastIso).getTime();
      if (Number.isFinite(lastMs) && nowMs - lastMs >= 0 && nowMs - lastMs < AUTO_BACKUP_COOLDOWN_MS) {
        return;
      }
    }

    const todayKst = getKstDateKey(nowMs);
    const storedDate = String(mockDb.config[AUTO_BACKUP_DAILY_DATE_KEY] || '').trim();
    const rawCount = Number(mockDb.config[AUTO_BACKUP_DAILY_COUNT_KEY] || 0);
    const todayCount =
      storedDate === todayKst && Number.isFinite(rawCount) && rawCount > 0
        ? Math.floor(rawCount)
        : 0;

    if (todayCount >= AUTO_BACKUP_DAILY_LIMIT) {
      return;
    }

    const now = new Date(nowMs);
    const nowIso = now.toISOString();
    const stamp = formatKstStamp(now);
    const fileId = `mock-backup-auto-${stamp}-${Math.random().toString(36).slice(2, 6)}`;
    const fileName = `디벗On_BACKUP_AUTO_${stamp}`;

    const newRecord: BackupRecord = {
      id: fileId,
      fileId,
      fileName,
      url: '',
      type: 'AUTO',
      createdAt: nowIso,
      actor: actor || '시스템',
    };

    const existing = parseBackupHistory(mockDb.config);
    const { kept, pruned } = applyBackupWithRollingRetention(
      existing,
      newRecord,
      AUTO_BACKUP_MAX_RETENTION
    );

    mockBackupSnapshots.set(fileId, cloneMockDbForBackup());
    pruned.forEach((p) => {
      mockBackupSnapshots.delete(p.fileId);
      mockBackupSnapshots.delete(p.id);
    });

    mockDb.config[LAST_AUTO_BACKUP_AT_KEY] = nowIso;
    mockDb.config[AUTO_BACKUP_DAILY_DATE_KEY] = todayKst;
    mockDb.config[AUTO_BACKUP_DAILY_COUNT_KEY] = String(todayCount + 1);
    mockDb.config[BACKUP_HISTORY_KEY] = JSON.stringify(kept);

    const prunedNote =
      pruned.length > 0 ? ` · 오래된 자동 백업 ${pruned.length}건 자동 삭제` : '';
    appendMockAudit(
      actor || '시스템',
      role,
      '자동 백업 실행',
      `${fileName} (오늘 ${todayCount + 1}/${AUTO_BACKUP_DAILY_LIMIT}${prunedNote})`
    );
  } catch {
    // 자동 백업 실패는 원본 데이터 저장을 방해하지 않음
  }
}

function bumpMockVersion(skipAutoBackup = false): string {
  if (!skipAutoBackup) {
    const latest = mockDb.auditLogs[0];
    maybeRunMockAutoBackup(latest?.actor || '시스템', latest?.role || 'ADMIN');
  }
  const version = new Date().toISOString();
  mockDb.config.dataVersion = version;
  return version;
}

/**
 * 타임아웃 + (읽기 요청 기본 1회) 자동 재시도 fetch 래퍼
 * - 쓰기(POST) 요청은 maxRetries=0으로 호출해 진행 중인 GAS ScriptLock과 중복 충돌 방지
 */
async function fetchWithTimeoutAndRetry<T>(
  url: string,
  options?: RequestInit,
  config?: { timeoutMs?: number; maxRetries?: number }
): Promise<T> {
  const timeoutMs = config?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const maxRetries = config?.maxRetries ?? MAX_RETRIES;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      window.clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          const authMsg = `HTTP ${response.status}: 인증이 만료되었거나 권한이 없습니다.`;
          onAuthFailureHandler?.(authMsg);
          const authErr = new Error(authMsg) as Error & { noRetry?: boolean };
          authErr.noRetry = true;
          throw authErr;
        }
        throw new Error(`HTTP ${response.status}: 서버 응답 오류`);
      }

      const json = (await response.json()) as T;
      return json;
    } catch (err) {
      window.clearTimeout(timeoutId);
      lastError = err;
      if ((err as { noRetry?: boolean })?.noRetry) {
        throw err;
      }
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (attempt < maxRetries) {
        await new Promise((r) => window.setTimeout(r, 400));
        continue;
      }
      if (isAbort) {
        const timeoutSec = Math.round(timeoutMs / 1000);
        throw new Error(
          `서버 응답 시간이 ${timeoutSec}초를 초과했습니다. 네트워크 상태를 확인해 주세요.`
        );
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('네트워크 요청에 실패했습니다.');
}

function normalizeUserRole(raw: unknown): UserRole {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'ADMIN' || s === '최고관리자' || s === '관리자') return 'ADMIN';
  if (s === 'TUTOR' || s === '튜터' || s === '디지털튜터' || s === '디지털 튜터') return 'TUTOR';
  if (s === 'TEACHER' || s === '담임' || s === '담임선생님') return 'TEACHER';
  return s as UserRole;
}

function normalizeUserRecord(u: UserRecord): UserRecord {
  const role = normalizeUserRole(u.role);
  const rawGrade = u.grade as unknown;
  const rawClass = u.classNum as unknown;
  return {
    ...u,
    name: String(u.name ?? '').trim(),
    role,
    grade:
      rawGrade === null || rawGrade === undefined || String(rawGrade).trim() === ''
        ? null
        : Number(rawGrade),
    classNum:
      rawClass === null || rawClass === undefined || String(rawClass).trim() === ''
        ? null
        : Number(rawClass),
    status: (String(u.status ?? 'ACTIVE').trim().toUpperCase() || 'ACTIVE') as UserStatus,
    hasPin: typeof u.hasPin === 'boolean' ? u.hasPin : true,
    resetRequestedAt: String(u.resetRequestedAt ?? '').trim(),
  };
}

function toNullableInt(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  if (!trimmed) return null;
  const direct = Number(trimmed);
  if (Number.isFinite(direct) && direct > 0) return Math.floor(direct);
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  const parsed = Number(digits);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
}

const rawNonStandardEnrollmentIds = new Set<string>();

export function getRawNonStandardEnrollmentDeviceIds(): string[] {
  return Array.from(rawNonStandardEnrollmentIds);
}

export function clearRawNonStandardEnrollmentDeviceIds(deviceIds?: string[]): void {
  if (!deviceIds) {
    rawNonStandardEnrollmentIds.clear();
    return;
  }
  for (const id of deviceIds) {
    rawNonStandardEnrollmentIds.delete(id);
  }
}

function normalizeEnrollmentValue(raw: unknown): string {
  return normalizeEnrollmentStatus(raw);
}

function normalizeObjKey(k: string): string {
  return k
    .normalize('NFC')
    .replace(/[\uFEFF\u200B-\u200D\u00A0\u3000\s]+/g, '')
    .toLowerCase();
}

function normalizeDeviceRecord(raw: unknown): DeviceRecord {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const normalizedEntries = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    const nk = normalizeObjKey(k);
    if (!normalizedEntries.has(nk) || (String(normalizedEntries.get(nk) ?? '').trim() === '' && String(v ?? '').trim() !== '')) {
      normalizedEntries.set(nk, v);
    }
  }
  const pick = (...keys: string[]): unknown => {
    for (const k of keys) {
      const direct = obj[k];
      if (direct !== undefined && direct !== null && String(direct).trim() !== '') {
        return direct;
      }
      const norm = normalizedEntries.get(normalizeObjKey(k));
      if (norm !== undefined && norm !== null && String(norm).trim() !== '') {
        return norm;
      }
    }
    return '';
  };

  let rawSid = String(pick('studentId', '학번', '학생번호')).trim();
  let rawStudentName = String(pick('studentName', 'name', '이름', '학생명', '성명')).trim();
  const rawEmail = String(
    pick('email', 'studentEmail', '이메일', '이메일주소', '학생이메일', '메일')
  ).trim();
  let rawIp = String(pick('ip', 'IP', '무선IP', 'IP주소')).trim();
  const rawDeviceId = String(pick('deviceId', 'assetId', '관리번호', '기기관리번호')).trim();
  const rawSerial = String(pick('serial', 'serialNumber', '시리얼번호', '시리얼', 'S/N', 'SN')).trim();
  const rawEnrollPicked = pick('enrollmentStatus', 'isEnrolled', '재학여부', '학적상태', '학적');
  const rawEnrollOriginalText =
    typeof rawEnrollPicked === 'boolean' ? '' : String(rawEnrollPicked ?? '').trim();
  let rawEnroll = normalizeEnrollmentValue(rawEnrollPicked);
  let rawDeviceType = String(
    pick(
      'deviceModel',
      'deviceType',
      'model',
      '기기종류',
      '기기모델',
      '기종',
      '종류',
      '단말종류',
      '단말기종류',
      '단말모델',
      '단말기모델',
      '기기명',
      '제품명',
      '모델',
      'type'
    )
  ).trim();
  const rawModelName = String(pick('modelName', '모델명')).trim();
  const rawDepartment = String(
    pick('department', 'dept', 'major', '과', '학과', '전공', '계열')
  ).trim();
  let rawNote = String(pick('note', 'notes', 'memo', '비고', '메모')).trim();
  let rawLocation = String(pick('location', '위치', '배치위치')).trim();
  let rawStatus = String(pick('status', '상태', '기기상태')).trim();

  const legacyValidLocations = new Set<string>([
    ...VALID_DEVICE_LOCATIONS,
    '보관',
    '예비 보관',
    '예비보관',
    '수리',
    '특별실',
    '기타',
  ]);
  const legacyValidStatuses = new Set<string>([
    ...VALID_DEVICE_STATUSES,
    '예비 보관',
    '고장',
    '수리중',
  ]);

  const isYearText = (v: string): boolean => /^(19|20)\d{2}$/.test(v.trim());
  const rawPurchaseYearText = String(pick('purchaseYear', '도입연도', '도입년도')).trim();
  let recoveredPurchaseYear: number | null = isYearText(rawPurchaseYearText)
    ? Number(rawPurchaseYearText)
    : null;

  // 구버전 시트 3열 밀림(ip에 5자리 학번, note에 IPv4 또는 학번=grade/이름=classNum/재학여부=studentNo) 자동 복구
  const isFiveDigitSidInIp = /^\d{5}$/.test(rawIp);
  const matchesShiftedGradeClassNo =
    isFiveDigitSidInIp &&
    /^\d$/.test(rawSid) &&
    /^\d{1,2}$/.test(rawStudentName) &&
    /^\d{1,2}$/.test(rawEnroll) &&
    Number(rawSid) === Number(rawIp.slice(0, 1)) &&
    Number(rawStudentName) === Number(rawIp.slice(1, 3)) &&
    Number(rawEnroll) === Number(rawIp.slice(3, 5));

  const isLegacyShifted =
    isFiveDigitSidInIp && (isValidIpv4(rawNote) || matchesShiftedGradeClassNo);

  if (isLegacyShifted) {
    const shiftedModelCol = String(pick('classNum', '반')).trim();
    const shiftedLocCol = String(pick('studentNo', '번호')).trim();

    rawSid = rawIp;
    rawIp = isValidIpv4(rawNote) ? rawNote : '';
    if (rawStatus && !legacyValidStatuses.has(rawStatus)) {
      rawStudentName = rawStatus;
    } else if (/^\d{1,2}$/.test(rawStudentName)) {
      rawStudentName = '';
    }

    // 19열 밀림 시 D열(deviceType)에 연도(2025), E열(purchaseYear)에 기기종류가 들어간 경우 복구
    if (isYearText(rawDeviceType)) {
      if (recoveredPurchaseYear == null) {
        recoveredPurchaseYear = Number(rawDeviceType);
      }
      rawDeviceType =
        rawPurchaseYearText && !isYearText(rawPurchaseYearText) && Number.isNaN(Number(rawPurchaseYearText))
          ? rawPurchaseYearText
          : shiftedModelCol && !isYearText(shiftedModelCol) && Number.isNaN(Number(shiftedModelCol))
          ? shiftedModelCol
          : '';
    } else if (!rawDeviceType) {
      if (rawPurchaseYearText && !isYearText(rawPurchaseYearText) && Number.isNaN(Number(rawPurchaseYearText))) {
        rawDeviceType = rawPurchaseYearText;
      } else if (rawLocation && !legacyValidLocations.has(rawLocation)) {
        rawDeviceType = rawLocation;
      }
    }

    const rawCompCandidate = obj.components ?? obj['구성품'];
    if (
      typeof rawCompCandidate === 'string' &&
      rawCompCandidate.trim() &&
      !rawCompCandidate.trim().startsWith('{')
    ) {
      rawEnroll = normalizeEnrollmentValue(rawCompCandidate);
    } else if (/^\d+$/.test(rawEnroll)) {
      rawEnroll = '';
    }

    rawLocation = legacyValidLocations.has(shiftedLocCol) ? shiftedLocCol : '교실';
    rawStatus = isUnassignedDeviceId(rawDeviceId) ? '미배정' : '정상';
    rawNote = '';
  }

  // 비-레거시 행에서도 deviceType에 도입연도(예: '2025')가 잘못 들어간 경우 절대 기기종류로 노출하지 않고 복구
  if (isYearText(rawDeviceType)) {
    if (recoveredPurchaseYear == null) {
      recoveredPurchaseYear = Number(rawDeviceType);
    }
    if (
      rawPurchaseYearText &&
      !isYearText(rawPurchaseYearText) &&
      Number.isNaN(Number(rawPurchaseYearText))
    ) {
      rawDeviceType = rawPurchaseYearText;
    } else if (rawModelName && !isYearText(rawModelName)) {
      rawDeviceType = rawModelName;
    } else {
      rawDeviceType = '';
    }
  } else if (
    !rawDeviceType &&
    rawPurchaseYearText &&
    !isYearText(rawPurchaseYearText) &&
    Number.isNaN(Number(rawPurchaseYearText))
  ) {
    rawDeviceType = rawPurchaseYearText;
  }

  const parsedSid = parseStudentId(rawSid);
  const sidFirstDigitGrade = (() => {
    const digits = rawSid.replace(/\D/g, '');
    if (!digits) return null;
    const first = Number(digits[0]);
    return first === 1 || first === 2 || first === 3 ? first : null;
  })();
  const parsedRawGrade = toNullableInt(pick('grade', '학년'));
  const validRawGrade =
    parsedRawGrade === 1 || parsedRawGrade === 2 || parsedRawGrade === 3
      ? parsedRawGrade
      : null;
  const rawGrade = isLegacyShifted
    ? parsedSid.grade ?? sidFirstDigitGrade
    : validRawGrade ?? parsedSid.grade ?? sidFirstDigitGrade;
  const rawClassNum = isLegacyShifted
    ? parsedSid.classNum
    : toNullableInt(pick('classNum', '반')) ?? parsedSid.classNum;
  const rawStudentNo = isLegacyShifted
    ? parsedSid.studentNo
    : toNullableInt(pick('studentNo', '번호')) ?? parsedSid.studentNo;
  const hasStudentAssignment = Boolean(
    parsedSid.studentId || (rawGrade != null && rawClassNum != null)
  );

  const location: DeviceLocation = normalizeDeviceLocation(rawLocation, {
    rawStatus,
    hasStudentAssignment,
    fallback: '교실',
  });

  const status: DeviceStatus = normalizeDeviceStatus(rawStatus, {
    rawLocation,
    isUnassigned: isUnassignedDeviceId(rawDeviceId),
    fallback: isUnassignedDeviceId(rawDeviceId) ? '미배정' : '정상',
  });

  const isTeacherLocation = location === '교원 배정' || location === '교원 예비';
  if (
    !isTeacherLocation &&
    rawDeviceId &&
    rawEnrollOriginalText &&
    rawEnroll &&
    rawEnrollOriginalText !== rawEnroll
  ) {
    rawNonStandardEnrollmentIds.add(rawDeviceId);
  }
  const grade = isTeacherLocation ? null : rawGrade;
  const classNum = isTeacherLocation ? null : rawClassNum;
  const studentNo = isTeacherLocation ? null : rawStudentNo;
  const studentId = isTeacherLocation
    ? ''
    : parsedSid.studentId ||
      (grade && classNum && studentNo
        ? `${grade}${String(classNum).padStart(2, '0')}${String(studentNo).padStart(2, '0')}`
        : '');

  let components: DeviceComponents = {
    pen: true,
    case: true,
    charger: true,
    handedOut: !isUnassignedDeviceId(rawDeviceId),
  };
  const rawComp = obj.components ?? obj['구성품'];
  if (rawComp && typeof rawComp === 'object') {
    const c = rawComp as Partial<DeviceComponents>;
    components = {
      pen: c.pen !== false,
      case: c.case !== false,
      charger: c.charger !== false,
      handedOut: c.handedOut !== false,
    };
  } else if (typeof rawComp === 'string' && rawComp.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawComp) as Partial<DeviceComponents>;
      components = {
        pen: parsed.pen !== false,
        case: parsed.case !== false,
        charger: parsed.charger !== false,
        handedOut: parsed.handedOut !== false,
      };
    } catch {
      // keep defaults
    }
  }

  const safeModelName = isYearText(rawModelName) ? '' : rawModelName;
  const resolvedDeviceType = rawDeviceType || safeModelName;
  const purchaseYear = recoveredPurchaseYear ?? toNullableInt(rawPurchaseYearText);

  return {
    deviceId: rawDeviceId,
    serial: rawSerial,
    modelId: String(pick('modelId', '모델ID')).trim(),
    purchaseYear,
    deviceType: resolvedDeviceType,
    deviceModel: resolvedDeviceType,
    model: resolvedDeviceType,
    brand: String(pick('brand', '브랜드')).trim(),
    manufacturer: String(pick('manufacturer', '제조사')).trim(),
    modelName: safeModelName || resolvedDeviceType,
    location,
    grade,
    classNum,
    studentNo,
    studentId,
    studentName: rawStudentName,
    email: rawEmail,
    enrollmentStatus: rawEnroll,
    ip: rawIp,
    status,
    components,
    department: rawDepartment,
    note: rawNote,
  };
}

const WIFI_ID_KEYS = ['commonWifiId', 'COMMON_WIFI_ID', 'wifiSsid', 'wifiId'] as const;
const WIFI_PW_KEYS = ['commonWifiPw', 'COMMON_WIFI_PW', 'wifiPassword', 'wifiPw'] as const;

function pickNonEmptyConfigValue(
  map: Record<string, string>,
  keys: readonly string[]
): string {
  for (const key of keys) {
    const val = map[key];
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return '';
}

/**
 * 백엔드에서 내려온 config(배열 [{ key, value }] 또는 객체 Record<string, unknown>)를
 * 표준 ConfigMap(Record<string, string>)으로 정규화합니다.
 */
export function normalizeConfigMap(
  rawConfig: unknown,
  fallbackDataVersion?: string
): ConfigMap {
  const flat: Record<string, string> = {};

  const assignEntry = (rawKey: unknown, rawVal: unknown) => {
    const k = String(rawKey ?? '').trim();
    if (!k) return;
    const v = rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();
    // 같은 키가 중복 존재할 경우 비어 있지 않은 값을 우선 유지
    if (!flat[k] || v !== '') {
      flat[k] = v;
    }
  };

  if (Array.isArray(rawConfig)) {
    for (const item of rawConfig) {
      if (Array.isArray(item) && item.length >= 2) {
        assignEntry(item[0], item[1]);
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const k = rec.key ?? rec.Key ?? rec.name ?? rec.Name;
        const v = rec.value ?? rec.Value ?? rec.val ?? '';
        assignEntry(k, v);
      }
    }
  } else if (rawConfig && typeof rawConfig === 'object') {
    for (const [k, v] of Object.entries(rawConfig as Record<string, unknown>)) {
      // 과거 배열 spread로 생성된 숫자 인덱스({ key, value }) 캐시 아티팩트도 복구
      if (/^\d+$/.test(k) && v && typeof v === 'object') {
        const rec = v as Record<string, unknown>;
        if ('key' in rec || 'Key' in rec) {
          assignEntry(rec.key ?? rec.Key, rec.value ?? rec.Value ?? '');
          continue;
        }
      }
      if (v !== null && v !== undefined && typeof v !== 'object') {
        assignEntry(k, v);
      }
    }
  }

  const resolvedWifiId = pickNonEmptyConfigValue(flat, WIFI_ID_KEYS);
  const resolvedWifiPw = pickNonEmptyConfigValue(flat, WIFI_PW_KEYS);
  const resolvedMode = (flat.DISTRIBUTION_MODE || 'ALL') as DistributionMode;

  return {
    ...flat,
    dataVersion: flat.dataVersion || fallbackDataVersion || '',
    BACKUP_FOLDER_ID: flat.BACKUP_FOLDER_ID || '',
    LAST_MANUAL_BACKUP_AT: flat.LAST_MANUAL_BACKUP_AT || '',
    autoBackupEnabled: flat.autoBackupEnabled ?? flat.AUTO_BACKUP_ENABLED ?? 'false',
    LAST_AUTO_BACKUP_AT: flat.LAST_AUTO_BACKUP_AT || '',
    AUTO_BACKUP_DAILY_DATE: flat.AUTO_BACKUP_DAILY_DATE || '',
    AUTO_BACKUP_DAILY_COUNT: flat.AUTO_BACKUP_DAILY_COUNT || '0',
    backupHistory: flat.backupHistory ?? flat.BACKUP_HISTORY ?? '[]',
    COMMON_WIFI_ID: resolvedWifiId,
    COMMON_WIFI_PW: resolvedWifiPw,
    commonWifiId: resolvedWifiId,
    commonWifiPw: resolvedWifiPw,
    DISTRIBUTION_MODE: resolvedMode,
  };
}

export function resolveCommonWifi(rawConfig: unknown): {
  commonWifiId: string;
  commonWifiPw: string;
} {
  const normalized = normalizeConfigMap(rawConfig);
  return {
    commonWifiId: normalized.COMMON_WIFI_ID,
    commonWifiPw: normalized.COMMON_WIFI_PW,
  };
}

function normalizeSnapshot(raw: Partial<AppDataSnapshot>): AppDataSnapshot {
  rawNonStandardEnrollmentIds.clear();
  const users = Array.isArray(raw.users) ? raw.users.map(normalizeUserRecord) : [];
  const rawModels = Array.isArray(raw.deviceModels) ? raw.deviceModels : [];
  const modelById = new Map<string, DeviceModelRecord>(
    rawModels.map((m) => [String(m.id || '').trim(), m])
  );
  const devices = Array.isArray(raw.devices)
    ? raw.devices.map((rawDevice) => {
        const d = normalizeDeviceRecord(rawDevice);
        if (d.modelId) {
          const linked = modelById.get(d.modelId);
          if (linked) {
            const nextType = d.deviceType || linked.modelName || linked.deviceType || '';
            return {
              ...d,
              deviceType: nextType,
              deviceModel: nextType,
              model: nextType,
              modelName: d.modelName || linked.modelName || nextType,
              purchaseYear: d.purchaseYear ?? linked.purchaseYear ?? null,
              brand: d.brand || linked.brand || '',
              manufacturer: d.manufacturer || linked.manufacturer || '',
            };
          }
        }
        return d;
      })
    : [];
  const config = normalizeConfigMap(raw.config, raw.dataVersion);

  let classSettings: ClassSettingRecord[];
  if (Array.isArray(raw.classSettings)) {
    classSettings = raw.classSettings;
  } else {
    const keyMap = new Map<string, { grade: number; classNum: number }>();
    for (const u of users) {
      if (u.role === 'TEACHER' && u.grade != null && u.classNum != null) {
        keyMap.set(`${u.grade}-${u.classNum}`, { grade: u.grade, classNum: u.classNum });
      }
    }
    for (const d of devices) {
      if (d.location === '교실' && d.grade != null && d.classNum != null) {
        keyMap.set(`${d.grade}-${d.classNum}`, { grade: d.grade, classNum: d.classNum });
      }
    }
    classSettings = Array.from(keyMap.entries())
      .map(([key, val]) => ({
        key,
        grade: val.grade,
        classNum: val.classNum,
        hasClassroomPc: false,
        isTargetClass: true,
        note: '',
      }))
      .sort(compareGradeClass);
  }

  const chargers = Array.isArray(raw.chargers)
    ? raw.chargers.map((rawC) => {
        const c = rawC as ChargerRecord & Record<string, unknown>;
        const pick = (...keys: string[]): unknown => {
          for (const k of keys) {
            if (c[k] !== undefined && c[k] !== null && String(c[k]).trim() !== '') {
              return c[k];
            }
          }
          return '';
        };
        const rawLoc = String(pick('location', '학년/반', '학년반', '위치', '배치위치')).trim();
        const rawGrade = pick('grade', '학년');
        const rawClass = pick('classNum', '반');
        let gradeVal =
          rawGrade === '' || rawGrade === null || rawGrade === undefined
            ? null
            : Number(String(rawGrade).replace(/[^\d]/g, ''));
        let classVal =
          rawClass === '' || rawClass === null || rawClass === undefined
            ? null
            : Number(String(rawClass).replace(/[^\d]/g, ''));
        let location = rawLoc;

        const korClassMatch = rawLoc.match(/(\d+)\s*학년\s*(\d+)\s*반/);
        const dashClassMatch = !korClassMatch ? rawLoc.match(/^([1-6])\s*[-]\s*(\d{1,2})\s*반?$/) : null;
        if (korClassMatch) {
          location = '교실';
          gradeVal = Number(korClassMatch[1]);
          classVal = Number(korClassMatch[2]);
        } else if (dashClassMatch) {
          location = '교실';
          gradeVal = Number(dashClassMatch[1]);
          classVal = Number(dashClassMatch[2]);
        } else if (!location) {
          location = gradeVal && classVal ? '교실' : '미지정';
        }

        const isClassroom = location === '교실' && gradeVal != null && classVal != null;
        const rawYear = String(pick('purchaseYear', '연도', '도입연도', '도입년도'));
        const yearMatch = rawYear.match(/(19|20)\d{2}/);
        const purchaseYear = yearMatch ? Number(yearMatch[0]) : null;
        const rawCap = String(pick('capacity', '수납 가능 대수', '수납대수', '용량'));
        const capNum = Number(rawCap.replace(/[^\d]/g, ''));
        return {
          chargerId: String(pick('chargerId', '관리번호')).trim(),
          purchaseYear,
          chargerType: String(pick('chargerType', '종류', '충전함종류')).trim(),
          manufacturer: String(pick('manufacturer', '제조사')).trim(),
          modelName: String(pick('modelName', '모델명', '모델')).trim(),
          serial: String(pick('serial', 'serialNumber', '시리얼번호', '시리얼', '일련번호')).trim(),
          capacity: Number.isFinite(capNum) && capNum > 0 ? capNum : 0,
          location,
          grade: isClassroom ? gradeVal : null,
          classNum: isClassroom ? classVal : null,
          status: (String(pick('status', '상태')).trim() || '정상') as ChargerRecord['status'],
          note: String(pick('note', '비고')).trim(),
        };
      })
    : [];

  const deviceModels: DeviceModelRecord[] = Array.isArray(raw.deviceModels)
    ? raw.deviceModels.map((rawM) => {
        const m = rawM as DeviceModelRecord & Record<string, unknown>;
        const rawYear = m.purchaseYear;
        const parsedYear =
          rawYear === null || rawYear === undefined || String(rawYear).trim() === ''
            ? null
            : Number(String(rawYear).replace(/[^\d]/g, ''));
        return {
          ...m,
          id: String(m.id ?? '').trim(),
          deviceType: String(m.deviceType ?? '').trim(),
          brand: String(m.brand ?? '').trim(),
          manufacturer: String(m.manufacturer ?? '').trim(),
          modelName: String(m.modelName ?? '').trim(),
          purchaseYear:
            parsedYear !== null &&
            Number.isFinite(parsedYear) &&
            parsedYear >= 1900 &&
            parsedYear <= 2100
              ? Math.floor(parsedYear)
              : null,
          defaultComponents: normalizeComponents(m.defaultComponents),
          note: String(m.note ?? '').trim(),
        };
      })
    : [];

  const students = Array.isArray(raw.students)
    ? raw.students.map((s) => ({
        ...s,
        studentId: String(s.studentId ?? '').trim(),
        grade: Number(s.grade) || 0,
        classNum: Number(s.classNum) || 0,
        studentNo: Number(s.studentNo) || 0,
        name: String(s.name ?? '').trim(),
        status: (String(s.status ?? '재학').trim() || '재학') as AppDataSnapshot['students'][number]['status'],
        statusUpdatedAt: String(s.statusUpdatedAt ?? '').trim(),
        note: String(s.note ?? '').trim(),
      }))
    : [];

  return {
    users,
    students,
    deviceModels,
    chargers,
    classSettings,
    devices,
    inspections: Array.isArray(raw.inspections) ? raw.inspections : [],
    issues: Array.isArray(raw.issues) ? raw.issues : [],
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
    config,
    dataVersion: raw.dataVersion ?? config.dataVersion ?? '',
  };
}

async function postGas<TResult = Record<string, unknown>>(
  body: Record<string, unknown>,
  config?: { timeoutMs?: number }
): Promise<{ ok: boolean; dataVersion?: string; data?: AppDataSnapshot; result?: TResult; error?: string }> {
  const res = await fetchWithTimeoutAndRetry<{
    ok: boolean;
    dataVersion?: string;
    data?: AppDataSnapshot;
    result?: TResult;
    error?: string;
  }>(
    GAS_API_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
    },
    {
      timeoutMs: config?.timeoutMs ?? 30_000,
      maxRetries: 0, // 쓰기 요청 중복 재시도로 인한 LockService 충돌 방지
    }
  );

  if (!res.ok) {
    const errMsg = res.error || '요청 처리 중 오류가 발생했습니다.';
    if (isAuthFailureMessage(errMsg)) {
      onAuthFailureHandler?.(errMsg);
    }
    throw new Error(errMsg);
  }

  if (res.data && typeof res.data === 'object' && Array.isArray((res.data as AppDataSnapshot).devices)) {
    res.data = persistSnapshotCache(res.data);
  } else {
    res.data = undefined;
  }
  return res;
}

export const gasApi = {
  /**
   * 메모리 또는 localStorage에 저장된 최신 스냅샷을 즉시 동기 반환 (초기 렌더링 가속용)
   */
  getCachedSnapshot(): AppDataSnapshot | null {
    if (cachedSnapshot) return cachedSnapshot;
    const stored = readCachedSnapshotFromStorage();
    if (stored) {
      cachedSnapshot = stored;
      cachedVersion = stored.dataVersion || null;
    }
    return stored;
  },

  /**
   * 낙관적 업데이트 또는 롤백 결과를 메모리/localStorage 캐시에 즉시 반영
   */
  syncLocalSnapshotCache(snapshot: AppDataSnapshot): AppDataSnapshot {
    return persistSnapshotCache(snapshot);
  },

  /**
   * 사전 조회된 서버 dataVersion과 로컬 캐시 dataVersion이 일치하는지 확인
   */
  isCacheKnownFresh(): boolean {
    const cached = this.getCachedSnapshot();
    if (!cached || !cached.dataVersion) return false;
    if (!GAS_API_URL) {
      return cached.dataVersion === mockDb.config.dataVersion;
    }
    return Boolean(verifiedServerVersion && cached.dataVersion === verifiedServerVersion);
  },

  /**
   * 백그라운드 ?action=version 단독 조회 (중복 호출 방지)
   */
  async checkVersion(): Promise<string> {
    if (!GAS_API_URL) {
      const ver = mockDb.config.dataVersion || '';
      verifiedServerVersion = ver;
      return ver;
    }

    if (inFlightVersionPromise) {
      return inFlightVersionPromise;
    }

    inFlightVersionPromise = fetchWithTimeoutAndRetry<{ ok: boolean; dataVersion: string }>(
      buildGasActionUrl('version', true)
    )
      .then((res) => {
        if (!res.ok) {
          throw new Error('버전 확인 실패');
        }
        verifiedServerVersion = res.dataVersion || '';
        return verifiedServerVersion;
      })
      .finally(() => {
        inFlightVersionPromise = null;
      });

    return inFlightVersionPromise;
  },

  /**
   * 로그인 화면 마운트 시 백그라운드 사전 조회:
   * 1) ?action=version을 호출해 localStorage 캐시 버전과 비교
   * 2) 버전이 같으면 bootstrap 호출을 생략해 트래픽·지연 최소화
   * 3) 버전이 다르거나 캐시가 없으면 로그인 화면에 머무르는 동안 백그라운드로 bootstrap 선조회
   */
  async prefetchOnLoginMount(): Promise<{
    cacheHit: boolean;
    snapshot: AppDataSnapshot | null;
  }> {
    try {
      const cached = this.getCachedSnapshot();
      const serverVersion = await this.checkVersion();

      if (cached && cached.dataVersion && serverVersion && cached.dataVersion === serverVersion) {
        return { cacheHit: true, snapshot: cached };
      }

      const fresh = await this.fetchBootstrap(true);
      return { cacheHit: false, snapshot: fresh };
    } catch {
      return { cacheHit: false, snapshot: this.getCachedSnapshot() };
    }
  },

  /**
   * 로그인 화면용 공개 사용자(담임/튜터) 목록 조회 (최고관리자 및 PIN 미포함)
   */
  async getPublicLoginUsers(): Promise<UserRecord[]> {
    if (!GAS_API_URL) {
      return mockDb.users
        .filter((u) => u.role === 'TEACHER' || u.role === 'TUTOR')
        .map(({ pin, ...rest }) => ({
          ...rest,
          hasPin: Boolean(pin && pin.trim().length > 0),
          resetRequestedAt: rest.resetRequestedAt ?? '',
        }));
    }
    const res = await fetchWithTimeoutAndRetry<{ ok: boolean; users: UserRecord[]; error?: string }>(
      buildGasActionUrl('loginUsers')
    );
    if (!res.ok) throw new Error(res.error || '사용자 목록 조회 실패');
    return (res.users ?? []).map(normalizeUserRecord);
  },

  /**
   * PIN 로그인 검증 (담임 / 튜터 / 숨김 최고관리자)
   */
  async loginWithPin(params: {
    role: UserRole;
    name?: string;
    pin: string;
  }): Promise<AuthSession> {
    const cleanPin = params.pin.trim();
    const cleanName = (params.name || '').trim();

    if (!GAS_API_URL) {
      let matched: (UserRecord & { pin: string }) | undefined;
      if (params.role === 'ADMIN') {
        matched = mockDb.users.find(
          (u) => u.role === 'ADMIN' && u.pin === cleanPin
        );
        if (matched && matched.status === 'SUSPENDED') {
          throw new Error('정지(비활성) 처리된 계정입니다.');
        }
      } else {
        const byName = mockDb.users.find(
          (u) => u.role === params.role && u.name === cleanName
        );
        if (byName && byName.status === 'SUSPENDED') {
          throw new Error('정지(비활성) 처리된 계정입니다.');
        }
        matched =
          byName && byName.pin === cleanPin ? byName : undefined;
      }
      if (!matched) {
        throw new Error('이름 또는 PIN 번호가 일치하지 않습니다.');
      }
      return {
        name: matched.name,
        role: matched.role,
        grade: matched.grade,
        classNum: matched.classNum,
      };
    }

    const res = await fetchWithTimeoutAndRetry<{
      ok?: boolean;
      success?: boolean;
      token?: string;
      sessionToken?: string;
      session?: Partial<AuthSession> & Record<string, unknown>;
      user?: Partial<UserRecord> & Record<string, unknown>;
      data?: Record<string, unknown>;
      error?: string;
      message?: string;
    }>(GAS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'login',
        role: params.role,
        name: cleanName,
        pin: cleanPin,
      }),
    });

    const isSuccess = res.ok === true || res.success === true;
    if (!isSuccess) {
      throw new Error(res.error || res.message || '로그인에 실패했습니다.');
    }

    const dataObj =
      res.data && typeof res.data === 'object' && !Array.isArray(res.data)
        ? (res.data as Record<string, unknown>)
        : null;
    const nestedSession =
      dataObj?.session && typeof dataObj.session === 'object'
        ? (dataObj.session as Record<string, unknown>)
        : null;
    const nestedUser =
      dataObj?.user && typeof dataObj.user === 'object'
        ? (dataObj.user as Record<string, unknown>)
        : null;

    const candidate: Record<string, unknown> | null =
      (res.session && typeof res.session === 'object' ? res.session : null) ||
      (res.user && typeof res.user === 'object' ? res.user : null) ||
      nestedSession ||
      nestedUser ||
      (dataObj && ('name' in dataObj || 'role' in dataObj || 'userName' in dataObj)
        ? dataObj
        : null);

    if (!candidate) {
      throw new Error(res.error || res.message || '로그인에 실패했습니다.');
    }

    const rawRole = String(candidate.role ?? params.role ?? '').trim().toUpperCase();
    const resolvedRole: UserRole =
      rawRole === 'ADMIN' || rawRole === 'SUPER_ADMIN' || rawRole === '최고관리자' || rawRole === '관리자'
        ? 'ADMIN'
        : rawRole === 'TUTOR' || rawRole === '튜터' || rawRole === '디지털튜터'
        ? 'TUTOR'
        : rawRole === 'TEACHER' || rawRole === '담임' || rawRole === '담임교사' || rawRole === '교사'
        ? 'TEACHER'
        : params.role;

    const resolvedName = String(
      candidate.name ?? candidate.userName ?? cleanName ?? (resolvedRole === 'ADMIN' ? '최고관리자' : '')
    ).trim();

    if (!resolvedName) {
      throw new Error(res.error || res.message || '로그인에 실패했습니다.');
    }

    const resolvedToken = String(
      res.token ??
        res.sessionToken ??
        candidate.token ??
        candidate.sessionToken ??
        dataObj?.token ??
        dataObj?.sessionToken ??
        ''
    ).trim();

    return {
      name: resolvedName,
      role: resolvedRole,
      grade: toNullableInt(candidate.grade),
      classNum: toNullableInt(candidate.classNum ?? candidate.class),
      ...(resolvedToken ? { token: resolvedToken } : {}),
    };
  },

  /**
   * 최초 로그인 사용자 개인 PIN 4자리 등록 및 즉시 세션 확정
   */
  async registerPin(params: {
    name: string;
    pin: string;
    fallbackUser?: UserRecord;
  }): Promise<AuthSession> {
    const cleanName = params.name.trim();
    const cleanPin = params.pin.trim();

    if (!cleanName) {
      throw new Error('사용자 이름을 확인할 수 없습니다.');
    }
    if (!/^\d{4}$/.test(cleanPin)) {
      throw new Error('PIN 번호는 숫자 4자리로 입력해 주세요.');
    }

    if (!GAS_API_URL) {
      const target = mockDb.users.find(
        (u) => u.name === cleanName && (u.role === 'TEACHER' || u.role === 'TUTOR')
      );
      if (!target) {
        throw new Error('사전 등록된 계정을 찾을 수 없습니다.');
      }
      if (target.status === 'SUSPENDED') {
        throw new Error('정지(비활성) 처리된 계정입니다.');
      }
      if (target.pin && target.pin.trim().length > 0) {
        throw new Error('이미 PIN 번호가 등록된 계정입니다.');
      }
      target.pin = cleanPin;
      target.resetRequestedAt = '';
      target.updatedAt = new Date().toISOString();
      appendMockAudit(
        target.name,
        target.role,
        '최초 PIN 등록',
        `${target.name} 본인 최초 PIN 4자리 등록`
      );
      bumpMockVersion(true);
      verifiedServerVersion = null;
      cachedVersion = null;
      cachedSnapshot = null;
      return {
        name: target.name,
        role: target.role,
        grade: target.grade,
        classNum: target.classNum,
      };
    }

    const res = await fetchWithTimeoutAndRetry<{
      ok?: boolean;
      success?: boolean;
      token?: string;
      sessionToken?: string;
      session?: Partial<AuthSession> & Record<string, unknown>;
      user?: Partial<UserRecord> & Record<string, unknown>;
      data?: AppDataSnapshot | (Partial<UserRecord> & Record<string, unknown>);
      error?: string;
      message?: string;
    }>(GAS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'registerPin',
        name: cleanName,
        pin: cleanPin,
      }),
    });

    if (res.ok !== true && res.success !== true) {
      throw new Error(res.error || res.message || '최초 PIN 등록에 실패했습니다.');
    }

    const isSnapshotData =
      res.data &&
      typeof res.data === 'object' &&
      Array.isArray((res.data as Partial<AppDataSnapshot>).devices);
    if (isSnapshotData) {
      persistSnapshotCache(res.data as AppDataSnapshot);
    } else {
      verifiedServerVersion = null;
    }

    const resolvedToken = String(
      res.token ??
        res.sessionToken ??
        res.session?.token ??
        res.user?.token ??
        ''
    ).trim();

    const userFromData =
      !isSnapshotData && res.data && typeof res.data === 'object'
        ? (res.data as Record<string, unknown>)
        : null;
    const candidate = res.session || res.user || userFromData;

    if (candidate && (candidate.name || params.fallbackUser?.name)) {
      const rawRole = String(candidate.role ?? params.fallbackUser?.role ?? 'TEACHER')
        .trim()
        .toUpperCase();
      const resolvedRole: UserRole =
        rawRole === 'ADMIN'
          ? 'ADMIN'
          : rawRole === 'TUTOR'
          ? 'TUTOR'
          : 'TEACHER';
      return {
        name: String(candidate.name ?? params.fallbackUser?.name ?? cleanName).trim(),
        role: resolvedRole,
        grade: toNullableInt(candidate.grade) ?? params.fallbackUser?.grade ?? null,
        classNum:
          toNullableInt(candidate.classNum ?? candidate.class) ??
          params.fallbackUser?.classNum ??
          null,
        ...(resolvedToken ? { token: resolvedToken } : {}),
      };
    }
    if (params.fallbackUser) {
      return {
        name: params.fallbackUser.name,
        role: params.fallbackUser.role,
        grade: params.fallbackUser.grade,
        classNum: params.fallbackUser.classNum,
        ...(resolvedToken ? { token: resolvedToken } : {}),
      };
    }
    throw new Error('등록 후 사용자 세션 정보를 확인할 수 없습니다.');
  },

  /**
   * 로그인 화면: 본인 확인(현재 PIN 검증) 후 개인 4자리 PIN 직접 변경
   */
  async changeOwnPin(params: {
    role: UserRole;
    name: string;
    currentPin: string;
    newPin: string;
  }): Promise<void> {
    const cleanName = params.name.trim();
    const cleanCurrent = params.currentPin.trim();
    const cleanNew = params.newPin.trim();

    const requiredLength = params.role === 'ADMIN' ? 6 : 4;
    if (!new RegExp(`^\\d{${requiredLength}}$`).test(cleanNew)) {
      throw new Error(`새 PIN 번호는 숫자 ${requiredLength}자리로 입력해 주세요.`);
    }
    if (cleanCurrent === cleanNew) {
      throw new Error('새 PIN 번호는 기존 PIN 번호와 다르게 설정해 주세요.');
    }

    if (!GAS_API_URL) {
      const target = mockDb.users.find(
        (u) => u.role === params.role && u.name === cleanName
      );
      if (!target) {
        throw new Error('사용자 정보를 찾을 수 없습니다.');
      }
      if (target.status === 'SUSPENDED') {
        throw new Error('정지(비활성) 처리된 계정은 PIN을 변경할 수 없습니다.');
      }
      if (target.pin !== cleanCurrent) {
        throw new Error('현재 PIN 번호가 일치하지 않습니다.');
      }
      target.pin = cleanNew;
      target.resetRequestedAt = '';
      target.updatedAt = new Date().toISOString();
      appendMockAudit(
        target.name,
        target.role,
        '개인 PIN 변경',
        `${target.name} 본인 확인 후 PIN 변경`
      );
      bumpMockVersion(true);
      verifiedServerVersion = null;
      cachedVersion = null;
      cachedSnapshot = null;
      return;
    }

    await postGas({
      action: 'changeOwnPin',
      role: params.role,
      name: cleanName,
      currentPin: cleanCurrent,
      newPin: cleanNew,
    });
  },

  /**
   * 로그인 화면: 원클릭 PIN 초기화 요청 등록 (관리자 승인 대기 상태로 기록, 실제 PIN은 변경하지 않음)
   */
  async requestPinReset(params: { name: string }): Promise<void> {
    const cleanName = params.name.trim();
    if (!cleanName) {
      throw new Error('성함을 먼저 선택해 주세요.');
    }

    if (!GAS_API_URL) {
      const target = mockDb.users.find(
        (u) => u.name === cleanName && (u.role === 'TEACHER' || u.role === 'TUTOR')
      );
      if (!target) {
        throw new Error('사전 등록된 계정을 찾을 수 없습니다.');
      }
      if (target.status === 'SUSPENDED') {
        throw new Error('정지(비활성) 처리된 계정입니다.');
      }
      target.resetRequestedAt = new Date().toISOString();
      appendMockAudit(
        target.name,
        target.role,
        'PIN 초기화 요청',
        `${target.name} 로그인 화면에서 PIN 초기화 요청`
      );
      bumpMockVersion(true);
      verifiedServerVersion = null;
      cachedVersion = null;
      cachedSnapshot = null;
      return;
    }

    const res = await fetchWithTimeoutAndRetry<{
      ok: boolean;
      error?: string;
    }>(GAS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'requestPinReset',
        name: cleanName,
      }),
    });

    if (!res.ok) {
      throw new Error(res.error || 'PIN 초기화 요청에 실패했습니다.');
    }
    verifiedServerVersion = null;
  },

  /**
   * dataVersion 기반 캐시 무효화:
   * - in-flight bootstrap이 이미 진행 중이면 해당 요청을 재사용
   * - localStorage 캐시의 dataVersion이 서버 dataVersion과 일치하면 ?action=bootstrap 호출 생략
   * - 달라졌거나 캐시가 없을 때만 전체 스냅샷을 조회해 localStorage에 갱신
   */
  async fetchBootstrap(force = false): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const localCached = this.getCachedSnapshot();
      if (!force && localCached && localCached.dataVersion === mockDb.config.dataVersion) {
        verifiedServerVersion = localCached.dataVersion;
        return localCached;
      }
      const snap = cloneSnapshotFromMock();
      return persistSnapshotCache(snap);
    }

    if (!force) {
      const localCached = this.getCachedSnapshot();
      if (localCached && localCached.dataVersion) {
        if (verifiedServerVersion && verifiedServerVersion === localCached.dataVersion) {
          return localCached;
        }
        const serverVer = await this.checkVersion();
        if (serverVer && serverVer === localCached.dataVersion) {
          return localCached;
        }
      }
    }

    if (inFlightBootstrapPromise) {
      return inFlightBootstrapPromise;
    }

    const runBootstrapOnce = async (): Promise<AppDataSnapshot> => {
      const res = await fetchWithTimeoutAndRetry<{
        ok?: boolean;
        data?: AppDataSnapshot;
        devices?: unknown[];
        error?: string;
      }>(buildGasActionUrl('bootstrap', force));

      const rawSnapshot =
        res && res.ok !== false && res.data
          ? res.data
          : res && Array.isArray(res.devices)
          ? (res as unknown as AppDataSnapshot)
          : null;

      if (!rawSnapshot) {
        const errMsg = res?.error || '데이터를 불러오지 못했습니다.';
        if (isAuthFailureMessage(errMsg)) {
          onAuthFailureHandler?.(errMsg);
          const authErr = new Error(errMsg) as Error & { noRetry?: boolean };
          authErr.noRetry = true;
          throw authErr;
        }
        throw new Error(errMsg);
      }
      return persistSnapshotCache(rawSnapshot);
    };

    inFlightBootstrapPromise = (async () => {
      try {
        return await runBootstrapOnce();
      } catch (firstErr) {
        if ((firstErr as { noRetry?: boolean })?.noRetry) {
          throw firstErr;
        }
        await new Promise((r) => window.setTimeout(r, 500));
        return await runBootstrapOnce();
      }
    })().finally(() => {
      inFlightBootstrapPromise = null;
    });

    return inFlightBootstrapPromise;
  },

  /**
   * 통합관제센터(hub.srider.kr) 경량 요약 엔드포인트 (?action=summary)
   * 현재 활성화된 배부 대상 학급(isTargetClass) 기준으로만 집계
   */
  async getHubSummary(): Promise<HubSummary> {
    if (!GAS_API_URL) {
      const distributionMode = mockDb.config.DISTRIBUTION_MODE || 'ALL';
      const targetDevices = mockDb.devices.filter((d) =>
        isDeviceInTargetScope(d, mockDb.classSettings, distributionMode)
      );
      const targetDeviceIds = new Set(targetDevices.map((d) => d.deviceId));
      const inspectedSet = new Set(
        mockDb.inspections
          .filter((i) => targetDeviceIds.has(i.deviceId))
          .map((i) => i.deviceId)
      );
      const openIssues = mockDb.issues.filter(
        (i) => i.status !== '완료' && targetDeviceIds.has(i.deviceId)
      ).length;
      const ipWarnings = detectFleetIpAnomalies(mockDb.devices, {
        classSettings: mockDb.classSettings,
        distributionMode,
      }).size;
      return {
        totalDevices: targetDevices.length,
        inspectedCount: inspectedSet.size,
        openIssues,
        ipWarnings,
        dataVersion: mockDb.config.dataVersion,
      };
    }

    return fetchWithTimeoutAndRetry<HubSummary>(buildGasActionUrl('summary'));
  },

  /**
   * 신규 개별 기기 등록 (기기 모델 드롭다운 연동)
   */
  async createDevice(
    session: AuthSession,
    params: {
      deviceId: string;
      serial: string;
      modelId?: string;
      purchaseYear: number | null;
      deviceType: string;
      brand?: string;
      manufacturer?: string;
      modelName?: string;
      location: DeviceLocation;
      grade?: number | null;
      classNum?: number | null;
      studentNo?: number | null;
      studentId?: string;
      studentName?: string;
      email?: string;
      enrollmentStatus?: EnrollmentStatus | 'O' | 'X' | string;
      ip: string;
      status?: DeviceStatus;
      components?: DeviceComponents;
      department?: string;
      note?: string;
    }
  ): Promise<AppDataSnapshot> {
    const cleanSid = (params.studentId || '').trim();
    const rawId = params.deviceId.trim();
    const cleanId =
      rawId || (params.location === '교실' && cleanSid ? `UNASSIGNED-${cleanSid}` : '');
    const isUnassigned = !rawId || isUnassignedDeviceId(cleanId) || params.status === '미배정';
    const resolvedStatus: DeviceStatus =
      params.status || (isUnassigned ? '미배정' : '정상');

    if (!GAS_API_URL) {
      if (!cleanId) throw new Error('관리번호 또는 학생 학번을 입력해 주세요.');
      if (mockDb.devices.some((d) => d.deviceId === cleanId)) {
        throw new Error(`이미 등록된 관리번호입니다: ${cleanId}`);
      }

      const newDevice: DeviceRecord = {
        deviceId: cleanId,
        serial: params.serial.trim(),
        modelId: params.modelId || '',
        purchaseYear: params.purchaseYear ?? null,
        deviceType: params.deviceType.trim(),
        brand: (params.brand || '').trim(),
        manufacturer: (params.manufacturer || '').trim(),
        modelName: (params.modelName || '').trim(),
        location: params.location || '교실',
        grade: params.location === '교실' ? params.grade ?? null : null,
        classNum: params.location === '교실' ? params.classNum ?? null : null,
        studentNo: params.location === '교실' ? params.studentNo ?? null : null,
        studentId: params.location === '교실' ? cleanSid : '',
        studentName:
          params.location === '교실' || params.location === '교원 배정'
            ? (params.studentName || '').trim()
            : '',
        email: (params.email || '').trim(),
        enrollmentStatus:
          params.location === '교실'
            ? normalizeEnrollmentStatus(params.enrollmentStatus, { defaultValue: 'O' })
            : '',
        ip: params.ip.trim(),
        status: resolvedStatus,
        components: params.components
          ? { ...params.components }
          : {
              pen: true,
              case: true,
              charger: true,
              handedOut:
                (params.location === '교실' || params.location === '교원 배정') &&
                !isUnassigned,
            },
        department: (params.department || '').trim(),
        note: (params.note || '').trim(),
      };

      mockDb.devices.push(newDevice);
      appendMockAudit(
        session.name,
        session.role,
        '개별 기기 신규 등록',
        `${newDevice.deviceId} (${newDevice.modelName || newDevice.deviceType || '미지정'}, ${newDevice.purchaseYear ?? '-'}년형, 상태: ${newDevice.status}, IP: ${newDevice.ip || '미설정'})`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const normalizedCreateEnroll =
      params.location === '교실'
        ? normalizeEnrollmentStatus(params.enrollmentStatus, { defaultValue: 'O' })
        : '';

    const res = await postGas({
      action: 'createDevice',
      actor: session.name,
      role: session.role,
      ...params,
      enrollmentStatus: normalizedCreateEnroll,
      deviceId: cleanId,
      status: resolvedStatus,
    });

    // 저장 직후 전체 bootstrap 재조회 없이 로컬 스냅샷 갱신으로 마무리
    const baseSnapshot = res.data ?? this.getCachedSnapshot();
    const newDevice: DeviceRecord = {
      deviceId: cleanId,
      serial: params.serial.trim(),
      modelId: params.modelId || '',
      purchaseYear: params.purchaseYear ?? null,
      deviceType: params.deviceType.trim(),
      brand: (params.brand || '').trim(),
      manufacturer: (params.manufacturer || '').trim(),
      modelName: (params.modelName || '').trim() || params.deviceType.trim(),
      location: params.location || '교실',
      grade: params.location === '교실' ? params.grade ?? null : null,
      classNum: params.location === '교실' ? params.classNum ?? null : null,
      studentNo: params.location === '교실' ? params.studentNo ?? null : null,
      studentId: params.location === '교실' ? cleanSid : '',
      studentName:
        params.location === '교실' || params.location === '교원 배정'
          ? (params.studentName || '').trim()
          : '',
      email: (params.email || '').trim(),
      enrollmentStatus: normalizedCreateEnroll,
      ip: params.ip.trim(),
      status: resolvedStatus,
      components: params.components
        ? { ...params.components }
        : {
            pen: true,
            case: true,
            charger: true,
            handedOut:
              (params.location === '교실' || params.location === '교원 배정') &&
              !isUnassigned,
          },
      department: (params.department || '').trim(),
      note: (params.note || '').trim(),
    };
    const nextVersion = res.dataVersion || baseSnapshot?.dataVersion || new Date().toISOString();
    if (!baseSnapshot) {
      return persistSnapshotCache({
        users: [],
        students: [],
        deviceModels: [],
        chargers: [],
        classSettings: [],
        devices: [newDevice],
        inspections: [],
        issues: [],
        auditLogs: [],
        config: normalizeConfigMap({ dataVersion: nextVersion }, nextVersion),
        dataVersion: nextVersion,
      });
    }
    return persistSnapshotCache({
      ...baseSnapshot,
      devices: [
        ...baseSnapshot.devices.filter((d) => d.deviceId !== newDevice.deviceId),
        newDevice,
      ],
      config: {
        ...baseSnapshot.config,
        dataVersion: nextVersion,
      },
      dataVersion: nextVersion,
    });
  },

  /**
   * 기기 무선 IP 및 단말 모델·메타(도입연도/기기종류/브랜드/제조사/모델명/비고) 수정
   */
  async updateDeviceNetwork(
    session: AuthSession,
    params: {
      deviceId: string;
      ip: string;
      serial?: string;
      modelId?: string;
      purchaseYear?: number | null;
      deviceType?: string;
      brand?: string;
      manufacturer?: string;
      modelName?: string;
      location?: DeviceLocation;
      status?: DeviceStatus;
      studentId?: string;
      studentName?: string;
      email?: string;
      enrollmentStatus?: string;
      department?: string;
      note?: string;
    }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const target = mockDb.devices.find((d) => d.deviceId === params.deviceId);
      if (!target) throw new Error('대상 기기를 찾을 수 없습니다.');
      const prevIp = target.ip || '미설정';
      target.ip = params.ip.trim();
      if (params.serial !== undefined) target.serial = params.serial.trim();
      if (params.modelId !== undefined) target.modelId = params.modelId;
      if (params.purchaseYear !== undefined) target.purchaseYear = params.purchaseYear;
      if (params.deviceType !== undefined && params.deviceType.trim()) {
        target.deviceType = params.deviceType.trim();
      }
      if (params.brand !== undefined) target.brand = params.brand.trim();
      if (params.manufacturer !== undefined) target.manufacturer = params.manufacturer.trim();
      if (params.modelName !== undefined) target.modelName = params.modelName.trim();
      if (params.location !== undefined) target.location = params.location;
      if (params.status !== undefined) target.status = params.status;
      const nextLoc = params.location ?? target.location;
      if (nextLoc !== '교실') {
        target.grade = null;
        target.classNum = null;
        target.studentNo = null;
        if (nextLoc === '교원 배정' || nextLoc === '교원 예비') {
          target.studentId = '';
        } else if (params.studentId !== undefined) {
          target.studentId = params.studentId.trim();
        }
      } else if (params.studentId !== undefined) {
        const cleanSid = params.studentId.trim();
        target.studentId = cleanSid;
        const parsed = parseStudentId(cleanSid);
        if (parsed.grade) target.grade = parsed.grade;
        if (parsed.classNum) target.classNum = parsed.classNum;
        if (parsed.studentNo) target.studentNo = parsed.studentNo;
      }
      if (params.studentName !== undefined) target.studentName = params.studentName.trim();
      if (params.email !== undefined) target.email = params.email.trim();
      if (params.enrollmentStatus !== undefined) {
        target.enrollmentStatus =
          nextLoc === '교원 배정' || nextLoc === '교원 예비'
            ? ''
            : normalizeEnrollmentStatus(params.enrollmentStatus);
      }
      if (params.department !== undefined) target.department = params.department.trim();
      if (params.note !== undefined) target.note = params.note;

      appendMockAudit(
        session.name,
        session.role,
        '무선 IP·기기 정보 수정',
        `${target.deviceId} IP(${prevIp} → ${target.ip || '미설정'}), ${target.purchaseYear ?? '-'}년형 ${target.modelName || target.deviceType}`
      );
      bumpMockVersion();
      return persistSnapshotCache(cloneSnapshotFromMock());
    }

    const normalizedEditEnroll =
      params.enrollmentStatus !== undefined
        ? params.location === '교원 배정' || params.location === '교원 예비'
          ? ''
          : normalizeEnrollmentStatus(params.enrollmentStatus)
        : undefined;

    const res = await postGas({
      action: 'updateDeviceNetwork',
      actor: session.name,
      role: session.role,
      ...params,
      ...(normalizedEditEnroll !== undefined
        ? { enrollmentStatus: normalizedEditEnroll }
        : {}),
    });

    // 저장 직후 전체 bootstrap 재조회 없이 로컬 스냅샷 갱신으로 마무리
    const baseSnapshot = res.data ?? this.getCachedSnapshot();
    const nextVersion = res.dataVersion || baseSnapshot?.dataVersion || new Date().toISOString();
    if (!baseSnapshot) {
      return normalizeSnapshot({ dataVersion: nextVersion });
    }
    return persistSnapshotCache({
      ...baseSnapshot,
      devices: baseSnapshot.devices.map((d) => {
        if (d.deviceId !== params.deviceId) return d;
        const nextLoc = params.location !== undefined ? params.location : d.location;
        const isTeacherLoc = nextLoc === '교원 배정' || nextLoc === '교원 예비';
        const clearClassFields = nextLoc !== '교실';
        const cleanSid = isTeacherLoc
          ? ''
          : params.studentId !== undefined
          ? params.studentId.trim()
          : d.studentId;
        const parsed =
          !clearClassFields && params.studentId !== undefined ? parseStudentId(cleanSid) : null;
        return {
          ...d,
          ip: params.ip.trim(),
          serial: params.serial !== undefined ? params.serial.trim() : d.serial,
          modelId: params.modelId !== undefined ? params.modelId : d.modelId,
          purchaseYear: params.purchaseYear !== undefined ? params.purchaseYear : d.purchaseYear,
          deviceType:
            params.deviceType !== undefined && params.deviceType.trim()
              ? params.deviceType.trim()
              : d.deviceType,
          brand: params.brand !== undefined ? params.brand.trim() : d.brand,
          manufacturer:
            params.manufacturer !== undefined ? params.manufacturer.trim() : d.manufacturer,
          modelName: params.modelName !== undefined ? params.modelName.trim() : d.modelName,
          location: nextLoc,
          status: params.status !== undefined ? params.status : d.status,
          studentId: cleanSid,
          grade: clearClassFields ? null : parsed?.grade ?? d.grade,
          classNum: clearClassFields ? null : parsed?.classNum ?? d.classNum,
          studentNo: clearClassFields ? null : parsed?.studentNo ?? d.studentNo,
          studentName:
            params.studentName !== undefined ? params.studentName.trim() : d.studentName,
          email: params.email !== undefined ? params.email.trim() : d.email,
          enrollmentStatus: isTeacherLoc
            ? ''
            : normalizedEditEnroll !== undefined
            ? normalizedEditEnroll
            : normalizeEnrollmentStatus(d.enrollmentStatus),
          department:
            params.department !== undefined ? params.department.trim() : d.department,
          note: params.note !== undefined ? params.note : d.note,
        };
      }),
      config: {
        ...baseSnapshot.config,
        dataVersion: nextVersion,
      },
      dataVersion: nextVersion,
    });
  },

  /**
   * 기기 상태 / 구성품 / 배부·회수 토글 수정
   */
  async updateDeviceStatus(
    session: AuthSession,
    params: {
      deviceId: string;
      status?: DeviceStatus;
      location?: DeviceLocation;
      components?: DeviceComponents;
      note?: string;
    }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const target = mockDb.devices.find((d) => d.deviceId === params.deviceId);
      if (!target) throw new Error('대상 기기를 찾을 수 없습니다.');
      if (params.status) target.status = params.status;
      if (params.location) target.location = params.location;
      if (params.components) target.components = { ...params.components };
      if (params.note !== undefined) target.note = params.note;

      appendMockAudit(
        session.name,
        session.role,
        '기기 상태/구성품 변경',
        `${target.deviceId} (${target.status}, 배부=${target.components.handedOut ? '완료' : '회수'})`
      );
      bumpMockVersion();
      return persistSnapshotCache(cloneSnapshotFromMock());
    }

    const res = await postGas({
      action: 'updateDeviceStatus',
      actor: session.name,
      role: session.role,
      ...params,
    });

    // 저장 직후 전체 bootstrap 재조회 없이 로컬 스냅샷 갱신으로 마무리
    const baseSnapshot = res.data ?? this.getCachedSnapshot();
    const nextVersion = res.dataVersion || baseSnapshot?.dataVersion || new Date().toISOString();
    if (!baseSnapshot) {
      return normalizeSnapshot({ dataVersion: nextVersion });
    }
    return persistSnapshotCache({
      ...baseSnapshot,
      devices: baseSnapshot.devices.map((d) => {
        if (d.deviceId !== params.deviceId) return d;
        return {
          ...d,
          status: params.status ?? d.status,
          location: params.location ?? d.location,
          components: params.components ? { ...params.components } : d.components,
          note: params.note !== undefined ? params.note : d.note,
        };
      }),
      config: {
        ...baseSnapshot.config,
        dataVersion: nextVersion,
      },
      dataVersion: nextVersion,
    });
  },

  /**
   * 기기 교체 시 학년·반·번호·학생명·IP 원클릭 승계 (무선 ID/PW는 Config 공통 사용)
   */
  async swapDevice(
    session: AuthSession,
    params: { sourceDeviceId: string; spareDeviceId: string; reason: string }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const source = mockDb.devices.find((d) => d.deviceId === params.sourceDeviceId);
      const spare = mockDb.devices.find((d) => d.deviceId === params.spareDeviceId);
      if (!source || !spare) throw new Error('교체 대상 또는 예비 기기를 찾을 수 없습니다.');
      if (!isStudentSpareDevice(spare)) throw new Error('학생 예비 기기만 교체할 수 있습니다.');

      const inherited = {
        grade: source.grade,
        classNum: source.classNum,
        studentNo: source.studentNo,
        studentId: source.studentId,
        studentName: source.studentName,
        enrollmentStatus: source.enrollmentStatus,
        ip: source.ip,
      };

      // 예비 기기로 원클릭 승계
      spare.location = '교실';
      spare.grade = inherited.grade;
      spare.classNum = inherited.classNum;
      spare.studentNo = inherited.studentNo;
      spare.studentId = inherited.studentId;
      spare.studentName = inherited.studentName;
      spare.enrollmentStatus = inherited.enrollmentStatus;
      spare.ip = inherited.ip;
      spare.status = '정상';
      spare.components = { pen: true, case: true, charger: true, handedOut: true };
      spare.note = `${source.deviceId}에서 IP·배정 승계 (${new Date().toISOString().slice(0, 10)})`;

      // 기존 고장 기기는 학생 예비(수리 중 상태)로 전환
      source.location = '학생 예비';
      source.status = '수리 중';
      source.grade = null;
      source.classNum = null;
      source.studentNo = null;
      source.studentId = '';
      source.studentName = '';
      source.enrollmentStatus = '';
      source.ip = '';
      source.note = `${spare.deviceId}로 승계 교체됨 / 사유: ${params.reason || '고장 교체'}`;

      // 열려 있는 이슈가 있다면 자동 메모 보강
      const openIssue = mockDb.issues.find(
        (iss) => iss.deviceId === source.deviceId && iss.status !== '완료'
      );
      if (openIssue) {
        openIssue.status = '수리중';
        openIssue.action = `예비 기기(${spare.deviceId}) 승계 교체 완료 · 수리실 이관`;
        openIssue.updatedAt = new Date().toISOString();
      }

      appendMockAudit(
        session.name,
        session.role,
        '기기 교체 및 IP 승계',
        `${source.deviceId} → ${spare.deviceId} (${inherited.grade}-${inherited.classNum} ${inherited.studentName}, IP: ${inherited.ip || '미설정'})`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'swapDevice',
      actor: session.name,
      role: session.role,
      ...params,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 반별 점검 기록 저장
   */
  async recordInspection(
    session: AuthSession,
    params: {
      grade: number;
      classNum: number;
      chargerStatus: ChargerStatus;
      items: {
        deviceId: string;
        deviceStatus: DeviceStatus;
        components: DeviceComponents;
        memo: string;
      }[];
    }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const now = new Date().toISOString();
      for (const item of params.items) {
        mockDb.inspections.push({
          inspectedAt: now,
          grade: params.grade,
          classNum: params.classNum,
          deviceId: item.deviceId,
          inspector: session.name,
          chargerStatus: params.chargerStatus,
          deviceStatus: item.deviceStatus,
          memo: item.memo,
        });
        const dev = mockDb.devices.find((d) => d.deviceId === item.deviceId);
        if (dev) {
          dev.status = item.deviceStatus;
          dev.components = { ...item.components };
          if (item.memo) dev.note = item.memo;
        }
      }

      appendMockAudit(
        session.name,
        session.role,
        '반별 점검 완료',
        `${params.grade}학년 ${params.classNum}반 ${params.items.length}대 점검 (충전함: ${params.chargerStatus})`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'recordInspection',
      actor: session.name,
      role: session.role,
      ...params,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 신규 이슈 접수
   */
  async createIssue(
    session: AuthSession,
    params: { deviceId: string; symptom: string; actionMemo?: string }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const now = new Date().toISOString();
      const nextNum = String(mockDb.issues.length + 1).padStart(3, '0');
      const id = `ISS-2026-${nextNum}`;
      mockDb.issues.unshift({
        id,
        reportedAt: now,
        deviceId: params.deviceId,
        symptom: params.symptom.trim(),
        status: '접수',
        action: (params.actionMemo || '').trim(),
        updatedAt: now,
      });

      const dev = mockDb.devices.find((d) => d.deviceId === params.deviceId);
      if (dev) {
        dev.status = '고장/파손';
      }

      appendMockAudit(
        session.name,
        session.role,
        '이슈 접수',
        `${id} (${params.deviceId}): ${params.symptom.trim()}`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'createIssue',
      actor: session.name,
      role: session.role,
      ...params,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 이슈 상태 변경 (접수 → 수리중 → 완료)
   */
  async updateIssue(
    session: AuthSession,
    params: { id: string; status: IssueStatus; actionMemo?: string }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const issue = mockDb.issues.find((i) => i.id === params.id);
      if (!issue) throw new Error('이슈를 찾을 수 없습니다.');
      const prevStatus = issue.status;
      issue.status = params.status;
      if (params.actionMemo !== undefined) issue.action = params.actionMemo;
      issue.updatedAt = new Date().toISOString();

      const dev = mockDb.devices.find((d) => d.deviceId === issue.deviceId);
      if (dev) {
        if (params.status === '수리중') dev.status = '수리 중';
        if (params.status === '완료') dev.status = '정상';
      }

      appendMockAudit(
        session.name,
        session.role,
        '이슈 상태 변경',
        `${issue.id} (${issue.deviceId}): ${prevStatus} → ${params.status}`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'updateIssue',
      actor: session.name,
      role: session.role,
      ...params,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 계정 추가 또는 이름/담당 반/역할/PIN 수정
   */
  async upsertUser(
    session: AuthSession,
    user: {
      originalName?: string;
      name: string;
      role: UserRole;
      grade: number | null;
      classNum: number | null;
      pin?: string;
      clearPin?: boolean;
      status?: UserStatus;
    }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const cleanName = user.name.trim();
      if (!cleanName) throw new Error('성함을 입력해 주세요.');
      const lookupName = (user.originalName || cleanName).trim();
      const existing = mockDb.users.find((u) => u.name === lookupName);
      const now = new Date().toISOString();

      if (existing) {
        if (cleanName !== lookupName && mockDb.users.some((u) => u.name === cleanName)) {
          throw new Error(`이미 등록된 이름입니다: ${cleanName}`);
        }
        existing.name = cleanName;
        existing.role = user.role;
        existing.grade = user.role === 'TEACHER' ? user.grade : null;
        existing.classNum = user.role === 'TEACHER' ? user.classNum : null;
        if (user.clearPin && user.role !== 'ADMIN') {
          existing.pin = '';
          existing.resetRequestedAt = '';
        } else if (user.pin?.trim()) {
          existing.pin = user.pin.trim();
          existing.resetRequestedAt = '';
        }
        if (user.status) existing.status = user.status;
        existing.updatedAt = now;
        appendMockAudit(
          session.name,
          session.role,
          '계정 정보 수정',
          `${existing.name} (${existing.role}${existing.grade ? `, ${existing.grade}-${existing.classNum}` : ''}${user.clearPin ? ', PIN 미설정 전환' : ''})`
        );
      } else {
        if (mockDb.users.some((u) => u.name === cleanName)) {
          throw new Error(`이미 등록된 이름입니다: ${cleanName}`);
        }
        const initialPin = user.pin?.trim() || '';
        mockDb.users.push({
          name: cleanName,
          role: user.role,
          grade: user.role === 'TEACHER' ? user.grade : null,
          classNum: user.role === 'TEACHER' ? user.classNum : null,
          pin: initialPin,
          resetRequestedAt: '',
          status: user.status || 'ACTIVE',
          updatedAt: now,
        });
        appendMockAudit(
          session.name,
          session.role,
          '계정 추가',
          `${cleanName} (${user.role}${initialPin ? '' : ', PIN 미설정'})`
        );
      }
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'upsertUser',
      actor: session.name,
      role: session.role,
      user,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 계정 상태 정지 / 해제 토글 (ACTIVE <-> SUSPENDED, ADMIN 계정 불가)
   */
  async toggleUserStatus(session: AuthSession, targetName: string): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const target = mockDb.users.find((u) => u.name === targetName);
      if (!target) throw new Error('계정을 찾을 수 없습니다.');
      if (target.role === 'ADMIN') {
        throw new Error('최고관리자 계정은 정지할 수 없습니다.');
      }
      const nextStatus: UserStatus = target.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
      target.status = nextStatus;
      target.updatedAt = new Date().toISOString();
      appendMockAudit(
        session.name,
        session.role,
        nextStatus === 'SUSPENDED' ? '계정 정지' : '계정 정지 해제',
        `${targetName} (${target.role}) → ${nextStatus}`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'toggleUserStatus',
      actor: session.name,
      role: session.role,
      targetName,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: PIN 초기화
   */
  async resetUserPin(
    session: AuthSession,
    targetName: string,
    newPin: string
  ): Promise<AppDataSnapshot> {
    const cleanPin = newPin.trim();
    if (!GAS_API_URL) {
      const target = mockDb.users.find((u) => u.name === targetName);
      if (!target) throw new Error('계정을 찾을 수 없습니다.');
      if (target.role === 'ADMIN' && !/^\d{6}$/.test(cleanPin)) {
        throw new Error('최고관리자 PIN은 숫자 6자리로 설정해야 합니다.');
      }
      if (target.role !== 'ADMIN' && cleanPin !== '' && !/^\d{4}$/.test(cleanPin)) {
        throw new Error('PIN 번호는 숫자 4자리이거나 비워두어야 합니다.');
      }
      target.pin = cleanPin;
      target.resetRequestedAt = '';
      target.updatedAt = new Date().toISOString();
      appendMockAudit(
        session.name,
        session.role,
        'PIN 초기화',
        cleanPin
          ? `${targetName} 계정 PIN 재설정 완료`
          : `${targetName} 계정 PIN 미설정(최초 등록 전환)`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'resetUserPin',
      actor: session.name,
      role: session.role,
      targetName,
      newPin: cleanPin,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 계정 삭제
   */
  async deleteUser(session: AuthSession, targetName: string): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const idx = mockDb.users.findIndex((u) => u.name === targetName);
      if (idx < 0) throw new Error('계정을 찾을 수 없습니다.');
      if (mockDb.users[idx].role === 'ADMIN') {
        throw new Error('최고관리자 계정은 삭제할 수 없습니다.');
      }
      mockDb.users.splice(idx, 1);
      appendMockAudit(session.name, session.role, '계정 삭제', targetName);
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'deleteUser',
      actor: session.name,
      role: session.role,
      targetName,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 안전한 CSV Diff 확정 반영 (신규/변경만 병합, 누락 기기 자동 삭제 안 함)
   * - 일반 학생·전입생 모두 동일한 key-value 객체 구조로 직렬화하여 열 밀림 방지
   */
  async applyCsvDiff(
    session: AuthSession,
    params: { added: DeviceRecord[]; modified: DeviceRecord[] }
  ): Promise<AppDataSnapshot> {
    const sanitizeForSheet = (d: DeviceRecord) => {
      const normalizedLoc = normalizeDeviceLocation(d.location);
      const isTeacherLoc = normalizedLoc === '교원 배정' || normalizedLoc === '교원 예비';
      const isUnassigned = !isTeacherLoc && (isUnassignedDeviceId(d.deviceId) || d.status === '미배정');
      const parsed = isTeacherLoc ? { grade: null, classNum: null, studentNo: null } : parseStudentId(d.studentId);
      const grade = isTeacherLoc ? null : d.grade ?? parsed.grade ?? null;
      const classNum = isTeacherLoc ? null : d.classNum ?? parsed.classNum ?? null;
      const studentNo = isTeacherLoc ? null : d.studentNo ?? parsed.studentNo ?? null;
      const studentId = isTeacherLoc
        ? ''
        : String(d.studentId || '').trim() ||
          (grade && classNum && studentNo
            ? `${grade}${String(classNum).padStart(2, '0')}${String(studentNo).padStart(2, '0')}`
            : '');
      const rawType = String(d.deviceType || d.modelName || '').trim();
      const safeDeviceType = /^(19|20)\d{2}$/.test(rawType) ? '' : rawType;
      const safeModelName = /^(19|20)\d{2}$/.test(String(d.modelName || '').trim())
        ? safeDeviceType
        : String(d.modelName || safeDeviceType).trim();

      return {
        deviceId: String(d.deviceId || '').trim(),
        serial: String(d.serial || '').trim(),
        modelId: String(d.modelId || '').trim(),
        purchaseYear: d.purchaseYear ?? '',
        deviceType: safeDeviceType,
        brand: String(d.brand || '').trim(),
        manufacturer: String(d.manufacturer || '').trim(),
        modelName: safeModelName,
        location: normalizedLoc,
        grade: grade ?? '',
        classNum: classNum ?? '',
        studentNo: studentNo ?? '',
        studentId,
        studentName: String(d.studentName || '').trim(),
        email: String(d.email || '').trim(),
        enrollmentStatus: isTeacherLoc
          ? ''
          : normalizeEnrollmentStatus(d.enrollmentStatus, {
              defaultValue: isUnassigned ? 'O' : '',
            }),
        ip: String(d.ip || '').trim(),
        status: d.status || (isUnassigned ? '미배정' : '정상'),
        components: {
          pen: d.components?.pen !== false,
          case: d.components?.case !== false,
          charger: d.components?.charger !== false,
          handedOut: isUnassigned ? false : d.components?.handedOut !== false,
        },
        department: String(d.department || '').trim(),
        note: String(d.note || '').trim(),
      };
    };

    if (!GAS_API_URL) {
      for (const mod of params.modified) {
        const idx = mockDb.devices.findIndex((d) => d.deviceId === mod.deviceId);
        if (idx >= 0) {
          mockDb.devices[idx] = { ...mod, components: { ...mod.components } };
        }
      }
      for (const add of params.added) {
        mockDb.devices.push({ ...add, components: { ...add.components } });
      }
      appendMockAudit(
        session.name,
        session.role,
        'CSV Diff 일괄 반영',
        `신규 ${params.added.length}건, 정보·IP 변경 ${params.modified.length}건 반영`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas(
      {
        action: 'applyCsvDiff',
        actor: session.name,
        role: session.role,
        added: params.added.map(sanitizeForSheet),
        modified: params.modified.map(sanitizeForSheet),
      },
      { timeoutMs: 60_000 }
    );
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 학년도 전환(Rollover) — 기기 마스터·IP 유지, 배정 정보만 초기화
   */
  async rolloverAcademicYear(session: AuthSession): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      for (const d of mockDb.devices) {
        d.grade = null;
        d.classNum = null;
        d.studentNo = null;
        d.studentId = '';
        d.studentName = '';
        d.enrollmentStatus = '';
      }
      appendMockAudit(
        session.name,
        session.role,
        '학년도 전환(Rollover)',
        `총 ${mockDb.devices.length}대 배정 정보 초기화 (기기 마스터·무선IP 유지)`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'rolloverAcademicYear',
      actor: session.name,
      role: session.role,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 수동 백업 실행 (1시간 쿨다운 강제, 자동 삭제 대상에서 제외되는 MANUAL 타입)
   */
  async runManualBackup(session: AuthSession): Promise<{ snapshot: AppDataSnapshot; message: string }> {
    if (!GAS_API_URL) {
      const folderId = mockDb.config.BACKUP_FOLDER_ID?.trim();
      if (!folderId) {
        throw new Error('Config에 BACKUP_FOLDER_ID가 설정되지 않았습니다.');
      }
      const now = Date.now();
      const last = mockDb.config.LAST_MANUAL_BACKUP_AT
        ? new Date(mockDb.config.LAST_MANUAL_BACKUP_AT).getTime()
        : 0;
      if (last && now - last < MANUAL_BACKUP_COOLDOWN_MS) {
        const remainMin = Math.ceil((MANUAL_BACKUP_COOLDOWN_MS - (now - last)) / 60000);
        throw new Error(`수동 백업은 1시간 쿨다운이 적용됩니다. 약 ${remainMin}분 후 다시 시도해 주세요.`);
      }
      const nowDate = new Date(now);
      const iso = nowDate.toISOString();
      const stamp = formatKstStamp(nowDate);
      const fileId = `mock-backup-manual-${stamp}`;
      const fileName = `디벗On_BACKUP_MANUAL_${stamp}`;

      mockDb.config.LAST_MANUAL_BACKUP_AT = iso;
      mockBackupSnapshots.set(fileId, cloneMockDbForBackup());

      const existing = parseBackupHistory(mockDb.config);
      const newRecord: BackupRecord = {
        id: fileId,
        fileId,
        fileName,
        url: '',
        type: 'MANUAL',
        createdAt: iso,
        actor: session.name,
      };
      const updatedHistory = [
        newRecord,
        ...existing.filter((item) => item.id !== fileId && item.fileId !== fileId),
      ];
      mockDb.config[BACKUP_HISTORY_KEY] = JSON.stringify(updatedHistory);

      appendMockAudit(
        session.name,
        session.role,
        '수동 백업 실행',
        `${fileName} → 폴더ID(${folderId})`
      );
      bumpMockVersion(true);
      const snapshot = await this.fetchBootstrap(true);
      return { snapshot, message: `${fileName} 백업이 완료되었습니다.` };
    }

    const res = await postGas<{ fileName?: string }>({
      action: 'manualBackup',
      actor: session.name,
      role: session.role,
    });
    const snapshot = res.data ?? (await this.fetchBootstrap(true));
    return {
      snapshot,
      message: `${res.result?.fileName || '백업 파일'} 생성이 완료되었습니다.`,
    };
  },

  /**
   * 관리자: 백업 파일 목록 조회 (GET ?action=listBackups)
   */
  async listBackups(_session?: AuthSession): Promise<{ backups: BackupRecord[]; snapshot?: AppDataSnapshot }> {
    if (!GAS_API_URL) {
      return { backups: parseBackupHistory(mockDb.config) };
    }

    try {
      const res = await fetchWithTimeoutAndRetry<{
        ok?: boolean;
        success?: boolean;
        backups?: unknown[];
        data?: unknown;
        result?: { backups?: unknown[] };
        error?: string;
      }>(buildGasActionUrl('listBackups', true), { method: 'GET' });

      if (res && (res.ok === true || res.success === true || Array.isArray(res.backups) || Array.isArray(res.data))) {
        const rawList = Array.isArray(res.backups)
          ? res.backups
          : Array.isArray(res.data)
          ? res.data
          : Array.isArray(res.result?.backups)
          ? res.result.backups
          : [];
        return { backups: parseBackupHistory(rawList) };
      }

      if (res?.error) {
        throw new Error(res.error);
      }
      return { backups: [] };
    } catch {
      const cached = this.getCachedSnapshot();
      return { backups: parseBackupHistory(cached?.config) };
    }
  },

  /**
   * 관리자: 선택한 백업 파일에서 운영 데이터 복원
   */
  async restoreBackup(
    session: AuthSession,
    backupId: string
  ): Promise<{ snapshot: AppDataSnapshot; message: string }> {
    const cleanId = backupId.trim();
    if (!cleanId) {
      throw new Error('복원할 백업 파일 ID가 필요합니다.');
    }

    if (!GAS_API_URL) {
      const history = parseBackupHistory(mockDb.config);
      const target = history.find((item) => item.id === cleanId || item.fileId === cleanId);
      if (!target) {
        throw new Error('선택한 백업 파일을 찾을 수 없습니다.');
      }

      const savedState = mockBackupSnapshots.get(target.fileId) || mockBackupSnapshots.get(target.id);
      if (savedState) {
        const preservedConfig = {
          BACKUP_FOLDER_ID: mockDb.config.BACKUP_FOLDER_ID,
          LAST_MANUAL_BACKUP_AT: mockDb.config.LAST_MANUAL_BACKUP_AT,
          [AUTO_BACKUP_ENABLED_KEY]: mockDb.config[AUTO_BACKUP_ENABLED_KEY],
          [LAST_AUTO_BACKUP_AT_KEY]: mockDb.config[LAST_AUTO_BACKUP_AT_KEY],
          [AUTO_BACKUP_DAILY_DATE_KEY]: mockDb.config[AUTO_BACKUP_DAILY_DATE_KEY],
          [AUTO_BACKUP_DAILY_COUNT_KEY]: mockDb.config[AUTO_BACKUP_DAILY_COUNT_KEY],
          [BACKUP_HISTORY_KEY]: mockDb.config[BACKUP_HISTORY_KEY],
        };
        const currentLogs = [...mockDb.auditLogs];
        const cloned = JSON.parse(JSON.stringify(savedState)) as MockDatabaseState;
        mockDb = {
          ...cloned,
          auditLogs: currentLogs,
          config: {
            ...cloned.config,
            ...preservedConfig,
          },
        };
      }

      appendMockAudit(
        session.name,
        session.role,
        '백업 복원',
        `${target.fileName} (${target.type === 'AUTO' ? '자동' : '수동'}) 시점으로 복원`
      );
      bumpMockVersion(true);
      const snapshot = await this.fetchBootstrap(true);
      return {
        snapshot,
        message: `${target.fileName} 시점으로 데이터 복원이 완료되었습니다.`,
      };
    }

    const res = await postGas<{ fileName?: string }>({
      action: 'restoreBackup',
      actor: session.name,
      role: session.role,
      backupId: cleanId,
      fileId: cleanId,
    });
    const snapshot = res.data ?? (await this.fetchBootstrap(true));
    return {
      snapshot,
      message: `${res.result?.fileName || '선택한 백업'} 시점으로 복원이 완료되었습니다.`,
    };
  },

  /**
   * 관리자: 선택한 백업 파일 삭제 (수동/자동 모두 명시적 삭제 가능)
   */
  async deleteBackup(
    session: AuthSession,
    backupId: string
  ): Promise<{ snapshot: AppDataSnapshot; message: string }> {
    const cleanId = backupId.trim();
    if (!cleanId) {
      throw new Error('삭제할 백업 파일 ID가 필요합니다.');
    }

    if (!GAS_API_URL) {
      const history = parseBackupHistory(mockDb.config);
      const target = history.find((item) => item.id === cleanId || item.fileId === cleanId);
      if (!target) {
        throw new Error('삭제할 백업 파일을 찾을 수 없습니다.');
      }
      const nextHistory = history.filter((item) => item.id !== target.id && item.fileId !== target.fileId);
      mockBackupSnapshots.delete(target.fileId);
      mockBackupSnapshots.delete(target.id);
      mockDb.config[BACKUP_HISTORY_KEY] = JSON.stringify(nextHistory);

      appendMockAudit(
        session.name,
        session.role,
        '백업 삭제',
        `${target.fileName} (${target.type === 'AUTO' ? '자동' : '수동'}) 삭제`
      );
      bumpMockVersion(true);
      const snapshot = await this.fetchBootstrap(true);
      return {
        snapshot,
        message: `${target.fileName} 백업이 삭제되었습니다.`,
      };
    }

    const res = await postGas<{ fileName?: string }>({
      action: 'deleteBackup',
      actor: session.name,
      role: session.role,
      backupId: cleanId,
      fileId: cleanId,
    });
    const snapshot = res.data ?? (await this.fetchBootstrap(true));
    return {
      snapshot,
      message: `${res.result?.fileName || '선택한 백업'} 파일이 삭제되었습니다.`,
    };
  },

  /**
   * 관리자: Config 값 수정 (BACKUP_FOLDER_ID, COMMON_WIFI_ID/PW, autoBackupEnabled 등)
   */
  async updateConfig(
    session: AuthSession,
    key: string,
    value: string
  ): Promise<AppDataSnapshot> {
    const cleanKey = key.trim();
    const cleanValue = value.trim();

    const applyConfigPatchToSnapshot = (base: AppDataSnapshot, nextVersion?: string): AppDataSnapshot => {
      const nextConfig: ConfigMap = {
        ...base.config,
        [cleanKey]: cleanValue,
      };
      if (cleanKey === 'COMMON_WIFI_ID' || cleanKey === 'commonWifiId') {
        nextConfig.COMMON_WIFI_ID = cleanValue;
        nextConfig.commonWifiId = cleanValue;
      } else if (cleanKey === 'COMMON_WIFI_PW' || cleanKey === 'commonWifiPw') {
        nextConfig.COMMON_WIFI_PW = cleanValue;
        nextConfig.commonWifiPw = cleanValue;
      }
      const ver = nextVersion || base.dataVersion || new Date().toISOString();
      nextConfig.dataVersion = ver;
      return persistSnapshotCache({
        ...base,
        config: nextConfig,
        dataVersion: ver,
      });
    };

    if (!GAS_API_URL) {
      mockDb.config[cleanKey] = cleanValue;
      if (cleanKey === 'COMMON_WIFI_ID' || cleanKey === 'commonWifiId') {
        mockDb.config.COMMON_WIFI_ID = cleanValue;
        mockDb.config.commonWifiId = cleanValue;
      } else if (cleanKey === 'COMMON_WIFI_PW' || cleanKey === 'commonWifiPw') {
        mockDb.config.COMMON_WIFI_PW = cleanValue;
        mockDb.config.commonWifiPw = cleanValue;
      }
      appendMockAudit(session.name, session.role, '시스템 설정 변경', `${cleanKey} 업데이트`);
      bumpMockVersion(BACKUP_META_CONFIG_KEYS.has(cleanKey));
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'updateConfig',
      actor: session.name,
      role: session.role,
      key: cleanKey,
      value: cleanValue,
    });
    if (res.data) {
      return applyConfigPatchToSnapshot(res.data, res.dataVersion);
    }

    try {
      const fresh = await this.fetchBootstrap(true);
      return applyConfigPatchToSnapshot(fresh, res.dataVersion);
    } catch (bootstrapErr) {
      const fallbackBase = this.getCachedSnapshot();
      if (!fallbackBase) throw bootstrapErr;
      const merged = applyConfigPatchToSnapshot(fallbackBase, res.dataVersion);
      void this.fetchBootstrap(true).catch(() => {});
      return merged;
    }
  },

  /**
   * 학생 명렬표: 전입생 추가 또는 기존 학생 정보 수정 (연결된 기기 자동 동기화)
   */
  async upsertStudent(
    session: AuthSession,
    params: {
      originalStudentId?: string;
      student: Omit<StudentRecord, 'statusUpdatedAt'>;
    }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const now = new Date().toISOString();
      const targetKey = params.originalStudentId || params.student.studentId;
      const existing = mockDb.students.find((s) => s.studentId === targetKey);

      if (existing) {
        const prevId = existing.studentId;
        existing.studentId = params.student.studentId.trim();
        existing.grade = params.student.grade;
        existing.classNum = params.student.classNum;
        existing.studentNo = params.student.studentNo;
        existing.name = params.student.name.trim();
        existing.status = params.student.status;
        existing.note = params.student.note.trim();
        existing.statusUpdatedAt = now;

        // 해당 학생에게 배정된 기기 정보 동기화
        for (const d of mockDb.devices) {
          if (d.studentId === prevId) {
            d.studentId = existing.studentId;
            d.grade = existing.grade;
            d.classNum = existing.classNum;
            d.studentNo = existing.studentNo;
            d.studentName = existing.name;
            d.enrollmentStatus = existing.status;
          }
        }

        appendMockAudit(
          session.name,
          session.role,
          '학생 명렬 정보 수정',
          `${existing.studentId} ${existing.name} (${existing.grade}-${existing.classNum}-${existing.studentNo}, ${existing.status})`
        );
      } else {
        if (mockDb.students.some((s) => s.studentId === params.student.studentId.trim())) {
          throw new Error(`이미 등록된 학번입니다: ${params.student.studentId}`);
        }
        mockDb.students.push({
          ...params.student,
          studentId: params.student.studentId.trim(),
          name: params.student.name.trim(),
          note: params.student.note.trim(),
          statusUpdatedAt: now,
        });
        appendMockAudit(
          session.name,
          session.role,
          '전입생 추가',
          `${params.student.grade}학년 ${params.student.classNum}반 ${params.student.studentNo}번 ${params.student.name} (학번 ${params.student.studentId})`
        );
      }

      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'upsertStudent',
      actor: session.name,
      role: session.role,
      ...params,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 학생 학적상태 변경 (전출 / 자퇴 / 재학 복구 — 영구 삭제 없음)
   */
  async updateStudentStatus(
    session: AuthSession,
    params: {
      studentId: string;
      status: EnrollmentStatus;
      note?: string;
    }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const target = mockDb.students.find((s) => s.studentId === params.studentId);
      if (!target) throw new Error('학생을 찾을 수 없습니다.');
      const prevStatus = target.status;
      target.status = params.status;
      target.statusUpdatedAt = new Date().toISOString();
      if (params.note !== undefined) {
        target.note = params.note.trim();
      }

      // 연결된 기기의 학적상태 실시간 반영
      for (const d of mockDb.devices) {
        if (d.studentId === target.studentId) {
          d.enrollmentStatus = target.status;
        }
      }

      appendMockAudit(
        session.name,
        session.role,
        `학생 학적 변경(${params.status})`,
        `${target.studentId} ${target.name}: ${prevStatus} → ${params.status}${target.note ? ` (${target.note})` : ''}`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'updateStudentStatus',
      actor: session.name,
      role: session.role,
      ...params,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 신학기 마법사: 학년 진급(1→2, 2→3) · 3학년 졸업(비활성) · 반 변경 일괄 정리
   */
  async runNewSemesterWizard(
    session: AuthSession,
    params: {
      promoteGrades: boolean;
      classShiftMap: Record<string, number>; // e.g. { "1-1": 1, "1-2": 2 }
      graduateThirdGrade: boolean;
    }
  ): Promise<{ snapshot: AppDataSnapshot; promotedCount: number; graduatedCount: number }> {
    if (!GAS_API_URL) {
      const now = new Date().toISOString();
      let promotedCount = 0;
      let graduatedCount = 0;

      const orderedStudents = [...mockDb.students].sort((a, b) => b.grade - a.grade);

      for (const s of orderedStudents) {
        if (s.status !== '재학') continue;

        if (s.grade === 3 && params.graduateThirdGrade) {
          s.status = '전출';
          s.note = s.note ? `${s.note} / 졸업(신학기 정리)` : '졸업(신학기 정리)';
          s.statusUpdatedAt = now;
          graduatedCount++;
          for (const d of mockDb.devices) {
            if (d.studentId === s.studentId) {
              d.enrollmentStatus = '전출';
            }
          }
          continue;
        }

        const oldId = s.studentId;
        const oldClassKey = `${s.grade}-${s.classNum}`;
        const nextGrade = params.promoteGrades && s.grade < 3 ? s.grade + 1 : s.grade;
        const nextClass = params.classShiftMap[oldClassKey] ?? s.classNum;
        const nextStudentId = `${nextGrade}${String(nextClass).padStart(2, '0')}${String(s.studentNo).padStart(2, '0')}`;

        s.grade = nextGrade;
        s.classNum = nextClass;
        s.studentId = nextStudentId;
        s.statusUpdatedAt = now;
        promotedCount++;

        for (const d of mockDb.devices) {
          if (d.studentId === oldId) {
            d.grade = nextGrade;
            d.classNum = nextClass;
            d.studentId = nextStudentId;
            d.enrollmentStatus = '재학';
          }
        }
      }

      appendMockAudit(
        session.name,
        session.role,
        '신학기 마법사 실행',
        `진급·반편성 ${promotedCount}명, 3학년 졸업 정리 ${graduatedCount}명`
      );
      bumpMockVersion();
      const snapshot = await this.fetchBootstrap(true);
      return { snapshot, promotedCount, graduatedCount };
    }

    const res = await postGas<{ promotedCount?: number; graduatedCount?: number }>({
      action: 'runNewSemesterWizard',
      actor: session.name,
      role: session.role,
      ...params,
    });
    const snapshot = res.data ?? (await this.fetchBootstrap(true));
    return {
      snapshot,
      promotedCount: res.result?.promotedCount ?? 0,
      graduatedCount: res.result?.graduatedCount ?? 0,
    };
  },

  /**
   * 관리자: 기기 모델(규격) 등록 또는 수정 (연결된 기기 규격 정보 자동 동기화)
   */
  async upsertDeviceModel(
    session: AuthSession,
    model: DeviceModelRecord
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const cleanId = model.id.trim() || `MDL-${model.purchaseYear || '2026'}-${Date.now().toString(36).toUpperCase()}`;
      const existing = mockDb.deviceModels.find((m) => m.id === cleanId);
      const normalized: DeviceModelRecord = {
        id: cleanId,
        deviceType: model.deviceType.trim() || '태블릿',
        brand: model.brand.trim(),
        manufacturer: model.manufacturer.trim(),
        modelName: model.modelName.trim(),
        purchaseYear: model.purchaseYear ?? null,
        defaultComponents: normalizeComponents(model.defaultComponents),
        note: model.note.trim(),
      };

      if (existing) {
        Object.assign(existing, normalized);
        // 연결된 기기 마스터 스펙 동기화
        for (const d of mockDb.devices) {
          if (d.modelId === cleanId) {
            d.deviceType = normalized.deviceType;
            d.brand = normalized.brand;
            d.manufacturer = normalized.manufacturer;
            d.modelName = normalized.modelName;
            d.purchaseYear = normalized.purchaseYear;
          }
        }
        appendMockAudit(
          session.name,
          session.role,
          '기기 모델 수정',
          `${normalized.id}: ${normalized.manufacturer} ${normalized.brand} ${normalized.modelName} (${normalized.purchaseYear ?? '-'}년형)`
        );
      } else {
        mockDb.deviceModels.unshift(normalized);
        appendMockAudit(
          session.name,
          session.role,
          '기기 모델 등록',
          `${normalized.id}: ${normalized.manufacturer} ${normalized.brand} ${normalized.modelName} (${normalized.purchaseYear ?? '-'}년형)`
        );
      }

      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'upsertDeviceModel',
      actor: session.name,
      role: session.role,
      model,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 기기 모델 삭제 (연결된 기기가 있을 경우 차단 및 경고)
   */
  async deleteDeviceModel(
    session: AuthSession,
    modelId: string
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const idx = mockDb.deviceModels.findIndex((m) => m.id === modelId);
      if (idx < 0) throw new Error('기기 모델을 찾을 수 없습니다.');
      const usedCount = mockDb.devices.filter((d) => d.modelId === modelId).length;
      if (usedCount > 0) {
        throw new Error(
          `사용 중인 기기 ${usedCount}대 있음 — 연결된 기기의 모델을 먼저 변경해 주세요.`
        );
      }
      const removed = mockDb.deviceModels[idx];
      mockDb.deviceModels.splice(idx, 1);
      appendMockAudit(
        session.name,
        session.role,
        '기기 모델 삭제',
        `${removed.id} (${removed.modelName})`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'deleteDeviceModel',
      actor: session.name,
      role: session.role,
      modelId,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 학년별 기기 모델 일괄 지정 (선택 학년 기기의 modelId·기기종류·도입년도·구성품 일괄 반영)
   */
  async bulkAssignDeviceModelsByGrade(
    session: AuthSession,
    params: {
      assignments: { grade: number; modelId: string }[];
      syncComponents?: boolean;
    }
  ): Promise<{
    snapshot: AppDataSnapshot;
    updatedCount: number;
    perGrade: Record<string, number>;
  }> {
    const cleanAssignments = params.assignments.filter(
      (a) => Number.isFinite(a.grade) && a.grade > 0 && a.modelId.trim() !== ''
    );
    if (cleanAssignments.length === 0) {
      throw new Error('일괄 지정할 학년과 기기 모델을 1개 이상 선택해 주세요.');
    }

    if (!GAS_API_URL) {
      const syncComponents = params.syncComponents !== false;
      const modelById = new Map(mockDb.deviceModels.map((m) => [m.id, m]));
      const assignMap = new Map<number, DeviceModelRecord>();
      for (const a of cleanAssignments) {
        const model = modelById.get(a.modelId.trim());
        if (!model) {
          throw new Error(`등록되지 않은 기기 모델입니다: ${a.modelId}`);
        }
        assignMap.set(a.grade, model);
      }

      let updatedCount = 0;
      const perGrade: Record<string, number> = {};

      for (const d of mockDb.devices) {
        const parsedSid = parseStudentId(d.studentId || '');
        const rowGrade = d.grade ?? parsedSid.grade;
        if (!rowGrade) continue;
        const model = assignMap.get(rowGrade);
        if (!model) continue;

        const resolvedLabel = (model.modelName || model.deviceType || '').trim();
        d.modelId = model.id;
        d.deviceType = resolvedLabel;
        d.deviceModel = resolvedLabel;
        d.model = resolvedLabel;
        d.purchaseYear = model.purchaseYear ?? null;
        d.brand = model.brand;
        d.manufacturer = model.manufacturer;
        d.modelName = model.modelName || resolvedLabel;

        if (syncComponents) {
          const joined = normalizeComponents(model.defaultComponents).join(' ');
          d.components = {
            pen: joined.includes('펜'),
            case:
              joined.includes('케이스') ||
              joined.includes('키보드') ||
              joined.includes('파우치'),
            charger: joined.includes('충전기'),
            handedOut: d.components?.handedOut ?? d.location === '교실',
          };
        }

        updatedCount++;
        perGrade[String(rowGrade)] = (perGrade[String(rowGrade)] ?? 0) + 1;
      }

      const summaryParts = Array.from(assignMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([g, m]) => {
          const cnt = perGrade[String(g)] ?? 0;
          const yr = m.purchaseYear ? `${m.purchaseYear}년형 ` : '';
          return `${g}학년→${yr}${m.modelName || m.deviceType}(${cnt}대)`;
        });

      appendMockAudit(
        session.name,
        session.role,
        '학년별 기기 모델 일괄 지정',
        `총 ${updatedCount}대 반영 · ${summaryParts.join(', ')}`
      );
      bumpMockVersion();
      const snapshot = await this.fetchBootstrap(true);
      return { snapshot, updatedCount, perGrade };
    }

    const res = await postGas<{
      updatedCount?: number;
      perGrade?: Record<string, number>;
    }>(
      {
        action: 'bulkAssignDeviceModelsByGrade',
        actor: session.name,
        role: session.role,
        assignments: cleanAssignments,
        syncComponents: params.syncComponents !== false,
      },
      { timeoutMs: 60_000 }
    );
    const snapshot = res.data ?? (await this.fetchBootstrap(true));
    return {
      snapshot,
      updatedCount: res.result?.updatedCount ?? 0,
      perGrade: res.result?.perGrade ?? {},
    };
  },

  /**
   * 관리자: 충전함 등록 또는 수정
   */
  async upsertCharger(
    session: AuthSession,
    charger: ChargerRecord & { originalChargerId?: string }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const cleanId = charger.chargerId.trim();
      if (!cleanId) throw new Error('충전함 관리번호를 입력해 주세요.');
      const lookupId = (charger.originalChargerId || cleanId).trim();
      const existing = mockDb.chargers.find((c) => c.chargerId === lookupId);

      const cleanLoc = String(charger.location || '교실').trim() || '교실';
      const isClassroom = cleanLoc === '교실';
      const normalized: ChargerRecord = {
        chargerId: cleanId,
        purchaseYear: charger.purchaseYear ?? null,
        chargerType: (charger.chargerType ?? '').trim(),
        manufacturer: charger.manufacturer.trim(),
        modelName: charger.modelName.trim(),
        serial: (charger.serial ?? '').trim(),
        capacity: Number(charger.capacity) || 0,
        location: cleanLoc,
        grade: isClassroom ? charger.grade : null,
        classNum: isClassroom ? charger.classNum : null,
        status: charger.status,
        note: charger.note.trim(),
      };

      if (existing) {
        if (cleanId !== lookupId && mockDb.chargers.some((c) => c.chargerId === cleanId)) {
          throw new Error(`이미 등록된 충전함 관리번호입니다: ${cleanId}`);
        }
        Object.assign(existing, normalized);
        appendMockAudit(
          session.name,
          session.role,
          '충전함 정보 수정',
          `${normalized.chargerId} (${normalized.manufacturer} ${normalized.modelName}, ${
            isClassroom
              ? `${normalized.grade}-${normalized.classNum}`
              : normalized.location
          }, ${normalized.status})`
        );
      } else {
        if (mockDb.chargers.some((c) => c.chargerId === cleanId)) {
          throw new Error(`이미 등록된 충전함 관리번호입니다: ${cleanId}`);
        }
        mockDb.chargers.unshift(normalized);
        appendMockAudit(
          session.name,
          session.role,
          '충전함 등록',
          `${normalized.chargerId} (${normalized.purchaseYear ?? '-'}년형 ${normalized.manufacturer} ${normalized.modelName})`
        );
      }

      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'upsertCharger',
      actor: session.name,
      role: session.role,
      charger,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 충전함 엑셀/CSV 일괄 등록 (기존 관리번호는 덮어쓰기)
   */
  async bulkUpsertChargers(
    session: AuthSession,
    chargers: ChargerRecord[]
  ): Promise<{ snapshot: AppDataSnapshot; addedCount: number; updatedCount: number }> {
    if (!GAS_API_URL) {
      let addedCount = 0;
      let updatedCount = 0;
      for (const charger of chargers) {
        const cleanId = charger.chargerId.trim();
        if (!cleanId) continue;
        const cleanLoc = String(charger.location || '교실').trim() || '교실';
        const isClassroom = cleanLoc === '교실';
        const normalized: ChargerRecord = {
          chargerId: cleanId,
          purchaseYear: charger.purchaseYear ?? null,
          chargerType: (charger.chargerType ?? '').trim(),
          manufacturer: charger.manufacturer.trim(),
          modelName: charger.modelName.trim(),
          serial: (charger.serial ?? '').trim(),
          capacity: Number(charger.capacity) || 0,
          location: cleanLoc,
          grade: isClassroom ? charger.grade : null,
          classNum: isClassroom ? charger.classNum : null,
          status: charger.status || '정상',
          note: charger.note.trim(),
        };
        const existing = mockDb.chargers.find((c) => c.chargerId === cleanId);
        if (existing) {
          Object.assign(existing, normalized);
          updatedCount += 1;
        } else {
          mockDb.chargers.push(normalized);
          addedCount += 1;
        }
      }
      appendMockAudit(
        session.name,
        session.role,
        '충전함 일괄 등록',
        `신규 ${addedCount}건 / 수정 ${updatedCount}건 (총 ${addedCount + updatedCount}건)`
      );
      bumpMockVersion();
      const snapshot = await this.fetchBootstrap(true);
      return { snapshot, addedCount, updatedCount };
    }

    try {
      const res = await postGas<{ addedCount: number; updatedCount: number }>({
        action: 'bulkUpsertChargers',
        actor: session.name,
        role: session.role,
        chargers,
      });
      const snapshot = res.data ?? (await this.fetchBootstrap(true));
      return {
        snapshot,
        addedCount: res.result?.addedCount ?? chargers.length,
        updatedCount: res.result?.updatedCount ?? 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // 배포된 GAS 스크립트에 bulkUpsertChargers 액션이 아직 없을 때 순차 upsert로 안전 폴백
      if (msg.includes('action') || msg.includes('알 수 없는') || msg.includes('지원하지 않')) {
        let lastSnap: AppDataSnapshot | null = null;
        for (const c of chargers) {
          lastSnap = await this.upsertCharger(session, c);
        }
        return {
          snapshot: lastSnap ?? (await this.fetchBootstrap(true)),
          addedCount: chargers.length,
          updatedCount: 0,
        };
      }
      throw err;
    }
  },

  /**
   * 관리자: 충전함 삭제
   */
  async deleteCharger(
    session: AuthSession,
    chargerId: string
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      const idx = mockDb.chargers.findIndex((c) => c.chargerId === chargerId);
      if (idx < 0) throw new Error('충전함을 찾을 수 없습니다.');
      const removed = mockDb.chargers[idx];
      mockDb.chargers.splice(idx, 1);
      appendMockAudit(
        session.name,
        session.role,
        '충전함 삭제',
        `${removed.chargerId} (${removed.manufacturer} ${removed.modelName})`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'deleteCharger',
      actor: session.name,
      role: session.role,
      chargerId,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 관리자: 배부 정책(DISTRIBUTION_MODE) 및 학급별 대상 설정(ClassSettings) 저장
   */
  async saveDistributionPolicy(
    session: AuthSession,
    params: {
      distributionMode: DistributionMode;
      classSettings: ClassSettingRecord[];
    }
  ): Promise<AppDataSnapshot> {
    if (!GAS_API_URL) {
      mockDb.config.DISTRIBUTION_MODE = params.distributionMode;
      mockDb.classSettings = params.classSettings.map((cs) => ({
        ...cs,
        note: cs.note.trim(),
      }));
      const targetCount = mockDb.classSettings.filter((cs) =>
        params.distributionMode === 'ALL'
          ? true
          : params.distributionMode === 'FRESHMAN_ONLY'
          ? cs.grade === 1
          : cs.isTargetClass
      ).length;
      appendMockAudit(
        session.name,
        session.role,
        '배부 정책·대상 학급 변경',
        `모드=${params.distributionMode}, 대상 ${targetCount}/${mockDb.classSettings.length}학급`
      );
      bumpMockVersion();
      return this.fetchBootstrap(true);
    }

    const res = await postGas({
      action: 'updateDistributionPolicy',
      actor: session.name,
      role: session.role,
      distributionMode: params.distributionMode,
      classSettings: params.classSettings,
    });
    return res.data ?? this.fetchBootstrap(true);
  },

  /**
   * 테스트용 데모 데이터 초기화 (개발/테스트 편의용)
   */
  resetDemoState(): void {
    mockDb = createInitialMockState();
    mockBackupSnapshots.clear();
    clearPersistedSnapshotCache();
  },
};
