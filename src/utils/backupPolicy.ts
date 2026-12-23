import { BackupRecord, BackupType, ConfigMap } from '../types';

export const AUTO_BACKUP_ENABLED_KEY = 'autoBackupEnabled';
export const LAST_AUTO_BACKUP_AT_KEY = 'LAST_AUTO_BACKUP_AT';
export const AUTO_BACKUP_DAILY_DATE_KEY = 'AUTO_BACKUP_DAILY_DATE';
export const AUTO_BACKUP_DAILY_COUNT_KEY = 'AUTO_BACKUP_DAILY_COUNT';
export const BACKUP_HISTORY_KEY = 'backupHistory';

export const AUTO_BACKUP_COOLDOWN_MS = 60 * 60 * 1000; // 1시간 (60분)
export const AUTO_BACKUP_DAILY_LIMIT = 5; // KST 하루 최대 5개
export const AUTO_BACKUP_MAX_RETENTION = 5; // 자동 백업 총 5개 유지

export interface AutoBackupStatus {
  enabled: boolean;
  lastAutoBackupAt: string | null;
  todayKstDate: string;
  todayCount: number;
  dailyLimit: number;
  autoStoredCount: number;
  manualStoredCount: number;
  maxRetention: number;
  inCooldown: boolean;
  remainMinutes: number;
  dailyLimitReached: boolean;
  canTriggerNow: boolean;
}

/**
 * ISO 8601 문자열뿐만 아니라 GAS가 반환하는 KST 형식("YYYY-MM-DD HH:mm:ss")도
 * 브라우저 타임존과 무관하게 정확한 Date 객체로 파싱합니다.
 */
export function parseBackupDate(
  input: Date | string | number | null | undefined
): Date | null {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'number') {
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const raw = String(input ?? '').trim();
  if (!raw) return null;

  // 타임존 표기가 없는 "YYYY-MM-DD HH:mm:ss" / "YYYY-MM-DD HH:mm" / "YYYY-MM-DD"는 KST(+09:00)로 해석
  const kstMatch = raw.match(
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (kstMatch) {
    const [, y, m, d, hh = '00', mm = '00', ss = '00'] = kstMatch;
    const isoKst = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}:${ss}+09:00`;
    const parsed = new Date(isoKst);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  const direct = new Date(raw);
  return Number.isNaN(direct.getTime()) ? null : direct;
}

/**
 * KST(Asia/Seoul) 기준 날짜 키(YYYY-MM-DD)를 반환합니다.
 */
export function getKstDateKey(input: Date | string | number = new Date()): string {
  const date = parseBackupDate(input) ?? new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function formatKstStamp(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const ss = parts.find((p) => p.type === 'second')?.value ?? '00';
  return `${y}${m}${d}_${hh}${mm}${ss}`;
}

function normalizeBackupType(rawType: unknown, fileName: string): BackupType {
  const upper = String(rawType ?? '').trim().toUpperCase();
  if (upper === 'AUTO' || upper === '자동') return 'AUTO';
  if (upper === 'MANUAL' || upper === '수동') return 'MANUAL';
  if (/_AUTO_/i.test(fileName) || /자동/.test(fileName)) return 'AUTO';
  return 'MANUAL';
}

function compareBackupCreatedDesc(a: BackupRecord, b: BackupRecord): number {
  const tA = parseBackupDate(a.createdAt)?.getTime() ?? NaN;
  const tB = parseBackupDate(b.createdAt)?.getTime() ?? NaN;
  if (Number.isFinite(tA) && Number.isFinite(tB) && tA !== tB) {
    return tB - tA;
  }
  return b.createdAt.localeCompare(a.createdAt);
}

export function parseBackupHistory(configOrRaw: unknown): BackupRecord[] {
  if (!configOrRaw) return [];

  let raw: unknown = configOrRaw;
  if (typeof configOrRaw === 'object' && !Array.isArray(configOrRaw)) {
    const obj = configOrRaw as Record<string, unknown>;
    raw =
      obj.backups ??
      obj[BACKUP_HISTORY_KEY] ??
      obj.BACKUP_HISTORY ??
      obj.backupHistory ??
      (Array.isArray(obj.data) ? obj.data : undefined);
  }

  if (!raw) return [];

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }

  if (!Array.isArray(parsed)) return [];

  const records: BackupRecord[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const fileName = String(rec.fileName ?? rec.name ?? '').trim();
    const fileId = String(rec.fileId ?? rec.id ?? '').trim();
    const id = String(rec.id ?? fileId ?? '').trim();
    if (!id || !fileName) continue;
    const type = normalizeBackupType(rec.type, fileName);
    const rawSize = typeof rec.size === 'number' ? rec.size : Number(rec.size);
    const size = Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : undefined;
    records.push({
      id,
      fileName,
      fileId: fileId || id,
      url: typeof rec.url === 'string' && rec.url.trim() ? rec.url.trim() : undefined,
      size,
      type,
      createdAt: String(rec.createdAt ?? rec.backedUpAt ?? '').trim() || new Date().toISOString(),
      actor: String(rec.actor ?? '').trim() || (type === 'AUTO' ? '자동 백업' : '관리자'),
    });
  }

  return records.sort(compareBackupCreatedDesc);
}

export function isAutoBackupEnabled(config: Partial<ConfigMap> | undefined): boolean {
  const raw = String(config?.autoBackupEnabled ?? config?.AUTO_BACKUP_ENABLED ?? '')
    .trim()
    .toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes';
}

export function parseAutoBackupStatus(
  config: Partial<ConfigMap> | undefined,
  history?: BackupRecord[],
  nowMs: number = Date.now()
): AutoBackupStatus {
  const enabled = isAutoBackupEnabled(config);
  const records = (history ? [...history].sort(compareBackupCreatedDesc) : parseBackupHistory(config));
  const autoRecords = records.filter((r) => r.type === 'AUTO');
  const manualRecords = records.filter((r) => r.type === 'MANUAL');

  const todayKstDate = getKstDateKey(nowMs);
  const storedDate = String(
    config?.autoBackupTodayDate ?? config?.AUTO_BACKUP_DAILY_DATE ?? ''
  ).trim();

  const rawCamelCount = config?.autoBackupTodayCount;
  const camelCount =
    rawCamelCount !== undefined && String(rawCamelCount).trim() !== ''
      ? Number(rawCamelCount)
      : NaN;
  const storedCountRaw = Number(config?.AUTO_BACKUP_DAILY_COUNT ?? 0);

  const configTodayCount =
    Number.isFinite(camelCount) && camelCount >= 0 && (!storedDate || storedDate === todayKstDate)
      ? Math.floor(camelCount)
      : storedDate === todayKstDate && Number.isFinite(storedCountRaw) && storedCountRaw > 0
      ? Math.floor(storedCountRaw)
      : 0;

  const todayHistoryAutoCount = autoRecords.filter(
    (r) => getKstDateKey(r.createdAt) === todayKstDate
  ).length;

  const todayCount = Math.max(configTodayCount, todayHistoryAutoCount);

  const lastFromConfig = String(
    config?.lastAutoBackupAt ?? config?.LAST_AUTO_BACKUP_AT ?? ''
  ).trim();
  const lastFromHistory = autoRecords[0]?.createdAt || '';
  const lastAutoBackupAt = lastFromConfig || lastFromHistory || null;

  let inCooldown = false;
  let remainMinutes = 0;
  if (lastAutoBackupAt) {
    const lastTs = parseBackupDate(lastAutoBackupAt)?.getTime() ?? NaN;
    if (Number.isFinite(lastTs)) {
      const elapsed = nowMs - lastTs;
      if (elapsed >= 0 && elapsed < AUTO_BACKUP_COOLDOWN_MS) {
        inCooldown = true;
        remainMinutes = Math.max(1, Math.ceil((AUTO_BACKUP_COOLDOWN_MS - elapsed) / 60000));
      }
    }
  }

  const dailyLimitReached = todayCount >= AUTO_BACKUP_DAILY_LIMIT;
  const canTriggerNow = enabled && !inCooldown && !dailyLimitReached;

  return {
    enabled,
    lastAutoBackupAt,
    todayKstDate,
    todayCount,
    dailyLimit: AUTO_BACKUP_DAILY_LIMIT,
    autoStoredCount: autoRecords.length,
    manualStoredCount: manualRecords.length,
    maxRetention: AUTO_BACKUP_MAX_RETENTION,
    inCooldown,
    remainMinutes,
    dailyLimitReached,
    canTriggerNow,
  };
}

/**
 * 새 백업 레코드를 추가하고, AUTO 백업은 총 5개까지만 유지(초과 시 가장 오래된 AUTO부터 순차 삭제).
 * MANUAL 백업은 자동 삭제 대상에서 완전히 제외됩니다.
 */
export function applyBackupWithRollingRetention(
  existing: BackupRecord[],
  incoming: BackupRecord,
  maxAutoRetention: number = AUTO_BACKUP_MAX_RETENTION
): { kept: BackupRecord[]; pruned: BackupRecord[] } {
  const deduped = [
    incoming,
    ...existing.filter((r) => r.id !== incoming.id && r.fileId !== incoming.fileId),
  ].sort(compareBackupCreatedDesc);

  const autoList = deduped.filter((r) => r.type === 'AUTO');
  const prunedIds = new Set<string>();
  const pruned: BackupRecord[] = [];

  if (autoList.length > maxAutoRetention) {
    // autoList는 최신순이므로 index >= maxAutoRetention 항목이 가장 오래된 AUTO 백업들
    const overflow = autoList.slice(maxAutoRetention);
    // 가장 오래된(최초) 순으로 정렬해 반환
    overflow.reverse().forEach((rec) => {
      prunedIds.add(rec.id);
      pruned.push(rec);
    });
  }

  const kept = deduped.filter((r) => !(r.type === 'AUTO' && prunedIds.has(r.id)));
  return { kept, pruned };
}

export function formatBackupDateTime(iso: string | null | undefined): string {
  if (!iso) return '기록 없음';
  const d = parseBackupDate(iso);
  if (!d) return iso;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value ?? '';
  const m = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '';
  return `${y}-${m}-${day} ${hh}:${mm}`;
}
