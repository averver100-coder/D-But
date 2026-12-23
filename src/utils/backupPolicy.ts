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
 * KST(Asia/Seoul) 기준 날짜 키(YYYY-MM-DD)를 반환합니다.
 */
export function getKstDateKey(input: Date | string | number = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return getKstDateKey(new Date());
  }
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

export function parseBackupHistory(configOrRaw: unknown): BackupRecord[] {
  if (!configOrRaw) return [];

  let raw: unknown = configOrRaw;
  if (typeof configOrRaw === 'object' && !Array.isArray(configOrRaw)) {
    const obj = configOrRaw as Record<string, unknown>;
    raw = obj[BACKUP_HISTORY_KEY] ?? obj.BACKUP_HISTORY ?? obj.backupHistory;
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
    records.push({
      id,
      fileName,
      fileId: fileId || id,
      url: typeof rec.url === 'string' && rec.url.trim() ? rec.url.trim() : undefined,
      type: normalizeBackupType(rec.type, fileName),
      createdAt: String(rec.createdAt ?? rec.backedUpAt ?? '').trim() || new Date().toISOString(),
      actor: String(rec.actor ?? '관리자').trim() || '관리자',
    });
  }

  return records.sort((a, b) => {
    const tA = new Date(a.createdAt).getTime();
    const tB = new Date(b.createdAt).getTime();
    if (Number.isFinite(tA) && Number.isFinite(tB) && tA !== tB) {
      return tB - tA;
    }
    return b.createdAt.localeCompare(a.createdAt);
  });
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
  const records = history ?? parseBackupHistory(config);
  const autoRecords = records.filter((r) => r.type === 'AUTO');
  const manualRecords = records.filter((r) => r.type === 'MANUAL');

  const todayKstDate = getKstDateKey(nowMs);
  const storedDate = String(config?.AUTO_BACKUP_DAILY_DATE ?? '').trim();
  const storedCountRaw = Number(config?.AUTO_BACKUP_DAILY_COUNT ?? 0);
  const storedCount = Number.isFinite(storedCountRaw) && storedCountRaw > 0 ? Math.floor(storedCountRaw) : 0;

  const todayHistoryAutoCount = autoRecords.filter(
    (r) => getKstDateKey(r.createdAt) === todayKstDate
  ).length;

  const todayCount =
    storedDate === todayKstDate
      ? Math.max(storedCount, todayHistoryAutoCount)
      : todayHistoryAutoCount;

  const lastFromConfig = String(config?.LAST_AUTO_BACKUP_AT ?? '').trim();
  const lastFromHistory = autoRecords[0]?.createdAt || '';
  const lastAutoBackupAt = lastFromConfig || lastFromHistory || null;

  let inCooldown = false;
  let remainMinutes = 0;
  if (lastAutoBackupAt) {
    const lastTs = new Date(lastAutoBackupAt).getTime();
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
  ].sort((a, b) => {
    const tA = new Date(a.createdAt).getTime();
    const tB = new Date(b.createdAt).getTime();
    if (Number.isFinite(tA) && Number.isFinite(tB) && tA !== tB) {
      return tB - tA;
    }
    return b.createdAt.localeCompare(a.createdAt);
  });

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
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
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
