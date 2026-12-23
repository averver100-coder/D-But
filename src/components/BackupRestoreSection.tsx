import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  DatabaseBackup,
  ExternalLink,
  FolderOpen,
  History,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { BackupRecord, ConfigMap } from '../types';
import {
  AUTO_BACKUP_ENABLED_KEY,
  formatBackupDateTime,
  parseAutoBackupStatus,
  parseBackupHistory,
} from '../utils/backupPolicy';

interface BackupRestoreSectionProps {
  config: ConfigMap;
  onManualBackup: () => Promise<void>;
  onUpdateConfig: (key: string, value: string) => Promise<void>;
  onRefreshBackups: (options?: { silent?: boolean }) => Promise<BackupRecord[]>;
  onRestoreBackup: (backupId: string) => Promise<void>;
  onDeleteBackup: (backupId: string) => Promise<void>;
}

const MANUAL_BACKUP_COOLDOWN_MS = 60 * 60 * 1000;

export function BackupRestoreSection({
  config,
  onManualBackup,
  onUpdateConfig,
  onRefreshBackups,
  onRestoreBackup,
  onDeleteBackup,
}: BackupRestoreSectionProps) {
  const [backupFolderId, setBackupFolderId] = useState(config.BACKUP_FOLDER_ID || '');
  const [savingFolderId, setSavingFolderId] = useState(false);
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [syncingList, setSyncingList] = useState(false);
  const [syncedBackups, setSyncedBackups] = useState<BackupRecord[] | null>(null);
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'AUTO' | 'MANUAL'>('ALL');

  // In-app confirmation modals (no window.confirm)
  const [restoreTarget, setRestoreTarget] = useState<BackupRecord | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BackupRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setBackupFolderId(config.BACKUP_FOLDER_ID || '');
  }, [config.BACKUP_FOLDER_ID]);

  // [백업 & 복원] 탭 진입 시 GET ?action=listBackups 자동 호출
  useEffect(() => {
    let cancelled = false;
    setSyncingList(true);
    onRefreshBackups({ silent: true })
      .then((list) => {
        if (!cancelled) {
          setSyncedBackups(list);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setSyncingList(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // 탭 진입 시(마운트) 및 데이터 버전 갱신 시 백업 목록 동기화
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.dataVersion]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (restoreTarget && !restoring) setRestoreTarget(null);
      if (deleteTarget && !deleting) setDeleteTarget(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [restoreTarget, restoring, deleteTarget, deleting]);

  const backups = useMemo(() => {
    if (syncedBackups !== null) return syncedBackups;
    return parseBackupHistory(config);
  }, [config, syncedBackups]);

  const autoStatus = useMemo(
    () => parseAutoBackupStatus(config, backups),
    [config, backups]
  );

  const manualCooldownInfo = useMemo(() => {
    const lastIso = config.LAST_MANUAL_BACKUP_AT || '';
    if (!lastIso) {
      return { inCooldown: false, remainMinutes: 0 };
    }
    const lastMs = new Date(lastIso).getTime();
    if (!Number.isFinite(lastMs)) {
      return { inCooldown: false, remainMinutes: 0 };
    }
    const elapsed = Date.now() - lastMs;
    if (elapsed >= 0 && elapsed < MANUAL_BACKUP_COOLDOWN_MS) {
      return {
        inCooldown: true,
        remainMinutes: Math.max(1, Math.ceil((MANUAL_BACKUP_COOLDOWN_MS - elapsed) / 60000)),
      };
    }
    return { inCooldown: false, remainMinutes: 0 };
  }, [config.LAST_MANUAL_BACKUP_AT]);

  const filteredBackups = useMemo(() => {
    if (typeFilter === 'ALL') return backups;
    return backups.filter((item) => item.type === typeFilter);
  }, [backups, typeFilter]);

  const handleToggleAutoBackup = async () => {
    if (togglingAuto) return;
    setTogglingAuto(true);
    try {
      const nextVal = autoStatus.enabled ? 'false' : 'true';
      await onUpdateConfig(AUTO_BACKUP_ENABLED_KEY, nextVal);
    } finally {
      setTogglingAuto(false);
    }
  };

  const handleSaveFolderId = async () => {
    setSavingFolderId(true);
    try {
      await onUpdateConfig('BACKUP_FOLDER_ID', backupFolderId.trim());
    } finally {
      setSavingFolderId(false);
    }
  };

  const handleRunManualBackup = async () => {
    setBackingUp(true);
    try {
      await onManualBackup();
      const list = await onRefreshBackups({ silent: true });
      setSyncedBackups(list);
    } finally {
      setBackingUp(false);
    }
  };

  const handleSyncBackupList = async () => {
    setSyncingList(true);
    try {
      const list = await onRefreshBackups({ silent: false });
      setSyncedBackups(list);
    } finally {
      setSyncingList(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      await onRestoreBackup(restoreTarget.fileId || restoreTarget.id);
      setRestoreTarget(null);
      const list = await onRefreshBackups({ silent: true });
      setSyncedBackups(list);
    } finally {
      setRestoring(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDeleteBackup(deleteTarget.fileId || deleteTarget.id);
      setDeleteTarget(null);
      const list = await onRefreshBackups({ silent: true });
      setSyncedBackups(list);
    } finally {
      setDeleting(false);
    }
  };

  const folderIdConfigured = Boolean(config.BACKUP_FOLDER_ID?.trim());

  return (
    <div className="space-y-6">
      {/* 1. 자동 백업 설정 카드 */}
      <section
        aria-label="자동 백업 설정"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700">
              <History className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">자동 백업 설정</h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    autoStatus.enabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-slate-100 text-slate-600'
                  }`}
                >
                  {autoStatus.enabled ? '자동 백업 ON' : '자동 백업 OFF'}
                </span>
              </div>
              <p className="mt-1 text-xs font-medium text-slate-600">
                데이터 변경 시 1시간 간격 · 일 최대 5개 · 총 5개 유지(오래된 순 자동 삭제)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 self-end sm:self-center">
            <span className="text-xs font-semibold text-slate-700">
              {togglingAuto ? '저장 중...' : autoStatus.enabled ? '사용 중' : '사용 안 함'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={autoStatus.enabled}
              aria-label="자동 백업 ON/OFF 전환"
              disabled={togglingAuto}
              onClick={handleToggleAutoBackup}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${
                autoStatus.enabled ? 'bg-indigo-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  autoStatus.enabled ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {/* 자동 백업 현황 요약 3열 */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="text-[11px] font-semibold text-slate-500">마지막 자동 백업 일시</div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
              {formatBackupDateTime(autoStatus.lastAutoBackupAt)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {!autoStatus.enabled ? (
                '자동 백업이 꺼져 있습니다.'
              ) : autoStatus.inCooldown ? (
                <span className="font-medium text-amber-700">
                  쿨다운 대기 중 (약 {autoStatus.remainMinutes}분 후 가능)
                </span>
              ) : autoStatus.dailyLimitReached ? (
                <span className="font-medium text-amber-700">
                  오늘 생성 한도 도달 (내일 00:00 KST 초기화)
                </span>
              ) : (
                <span className="font-medium text-emerald-700">
                  다음 데이터 변경 시 자동 생성 대기
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
              <span>오늘 생성 횟수 (KST)</span>
              <span className="font-mono text-[10px] text-slate-400">
                {autoStatus.todayKstDate}
              </span>
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span
                className={`font-mono text-sm font-bold tabular-nums ${
                  autoStatus.dailyLimitReached ? 'text-amber-700' : 'text-indigo-700'
                }`}
              >
                오늘 {autoStatus.todayCount} / {autoStatus.dailyLimit}
              </span>
              <span className="text-[11px] text-slate-500">개 생성됨</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              하루 최대 {autoStatus.dailyLimit}개 · 1시간(60분) 쿨다운
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="text-[11px] font-semibold text-slate-500">보관 중인 자동 백업</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                {autoStatus.autoStoredCount} / {autoStatus.maxRetention}
              </span>
              <span className="text-[11px] text-slate-500">개 유지 중</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              수동 백업({autoStatus.manualStoredCount}개)은 자동 삭제 제외
            </div>
          </div>
        </div>

        {autoStatus.enabled && !folderIdConfigured && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              자동 백업이 켜져 있지만 <span className="font-mono font-semibold">BACKUP_FOLDER_ID</span>가 비어 있습니다. 아래에서 Google Drive 백업 폴더 ID를 저장해야 자동 백업 파일이 생성됩니다.
            </span>
          </div>
        )}
      </section>

      {/* 2. 수동 백업 & Google Drive 폴더 설정 카드 */}
      <section
        aria-label="수동 백업 및 폴더 설정"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
              <DatabaseBackup className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                수동 백업 &amp; Google Drive 폴더 설정
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                수동 백업 파일은 <span className="font-semibold text-emerald-700">수동</span> 태그로 보관되며 자동 롤링 삭제 대상에서 제외됩니다.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {manualCooldownInfo.inCooldown ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 tabular-nums whitespace-nowrap">
                <Clock className="h-3.5 w-3.5" />
                수동 쿨다운 대기 ({manualCooldownInfo.remainMinutes}분 남음)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 whitespace-nowrap">
                <CheckCircle2 className="h-3.5 w-3.5" />
                수동 백업 가능 (1시간 쿨다운)
              </span>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Folder ID */}
          <div className="space-y-2 lg:col-span-7">
            <label className="block text-xs font-semibold text-slate-700">
              Google Drive 백업 폴더 ID (<span className="font-mono">Config.BACKUP_FOLDER_ID</span>)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={backupFolderId}
                onChange={(e) => setBackupFolderId(e.target.value)}
                placeholder="예: 1AbCdefGhIjKlMnOpQrStUvWxYz"
                className="h-10 flex-1 rounded-lg border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
              <button
                type="button"
                disabled={savingFolderId}
                onClick={handleSaveFolderId}
                className="h-10 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                {savingFolderId ? '저장 중...' : '폴더 ID 저장'}
              </button>
            </div>
            <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs text-slate-600">
              <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
              <span>
                Google Drive 백업 폴더 URL(
                <span className="font-mono text-[11px] text-slate-700">
                  drive.google.com/drive/folders/<strong>[폴더ID]</strong>
                </span>
                ) 끝부분의 ID를 입력하면 자동·수동 백업 사본이 해당 폴더에 저장됩니다.
              </span>
            </div>
          </div>

          {/* Manual Backup Action */}
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 lg:col-span-5">
            <div>
              <div className="text-xs font-semibold text-slate-700">마지막 수동 백업 일시</div>
              <div className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                {formatBackupDateTime(config.LAST_MANUAL_BACKUP_AT)}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                중요 작업(일괄 업로드·신학기 전환 등) 전 수동 스냅샷을 안전하게 남겨둘 수 있습니다.
              </p>
            </div>

            <button
              type="button"
              disabled={backingUp}
              onClick={handleRunManualBackup}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
            >
              {backingUp ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  수동 백업 실행 중...
                </>
              ) : (
                <>
                  <DatabaseBackup className="h-4 w-4" />
                  수동 백업 지금 실행
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* 3. 백업 파일 목록 & 복원/삭제 테이블 */}
      <section
        aria-label="백업 파일 목록"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">백업 파일 목록</h2>
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums">
                총 {backups.length}개
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              자동 백업(최대 5개 롤링 유지)과 수동 백업(자동 삭제 제외)을 구분해 확인하고 원클릭 복원·삭제할 수 있습니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
              {(
                [
                  { id: 'ALL', label: `전체 (${backups.length})` },
                  { id: 'AUTO', label: `자동 (${autoStatus.autoStoredCount})` },
                  { id: 'MANUAL', label: `수동 (${autoStatus.manualStoredCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTypeFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 transition-colors whitespace-nowrap ${
                    typeFilter === tab.id
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={syncingList}
              onClick={handleSyncBackupList}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingList ? 'animate-spin' : ''}`} />
              {syncingList ? '동기화 중...' : '목록 새로고침'}
            </button>
          </div>
        </div>

        {syncingList && syncedBackups === null && filteredBackups.length === 0 ? (
          <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-10 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            <p className="mt-2 text-sm font-semibold text-slate-700">
              백업 파일 목록을 불러오는 중입니다...
            </p>
          </div>
        ) : filteredBackups.length === 0 ? (
          <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-10 text-center">
            <Info className="h-6 w-6 text-slate-400" />
            <p className="mt-2 text-sm font-semibold text-slate-700">
              {typeFilter === 'ALL'
                ? '저장된 백업 파일이 아직 없습니다.'
                : typeFilter === 'AUTO'
                ? '생성된 자동 백업 파일이 없습니다.'
                : '생성된 수동 백업 파일이 없습니다.'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              상단에서 자동 백업을 켜거나 &lsquo;수동 백업 지금 실행&rsquo; 버튼을 눌러 첫 스냅샷을 생성해 보세요.
            </p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold text-slate-600">
                  <th className="w-20 px-3 py-2.5">구분</th>
                  <th className="px-3 py-2.5">백업 파일명</th>
                  <th className="w-40 px-3 py-2.5">생성 일시 (KST)</th>
                  <th className="w-28 px-3 py-2.5">실행자</th>
                  <th className="w-36 px-3 py-2.5 text-right">관리</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredBackups.map((item) => {
                  const isAuto = item.type === 'AUTO';
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <span
                          title={
                            isAuto
                              ? '자동 백업 (최대 5개 유지, 초과 시 오래된 순 자동 삭제)'
                              : '수동 백업 (자동 삭제 대상에서 제외)'
                          }
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${
                            isAuto
                              ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {isAuto ? '자동' : '수동'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="max-w-[300px] truncate font-mono text-xs font-semibold text-slate-900"
                            title={item.fileName}
                          >
                            {item.fileName}
                          </span>
                          {item.url && (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Google Drive에서 열기"
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-indigo-600"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatBackupDateTime(item.createdAt)}
                      </td>
                      <td className="px-3 py-2.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {item.actor || '관리자'}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRestoreTarget(item)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            복원
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            삭제
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 복원 확인 모달 */}
      {restoreTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-backup-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 id="restore-backup-title" className="text-sm font-bold text-slate-900">
                    선택한 백업으로 데이터를 복원할까요?
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    현재 운영 데이터가 선택한 시점으로 덮어씌워집니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setRestoreTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
                aria-label="닫기"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">백업 구분</span>
                <span
                  className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                    restoreTarget.type === 'AUTO'
                      ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {restoreTarget.type === 'AUTO' ? '자동 백업' : '수동 백업'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">파일명</span>
                <span className="truncate font-mono font-semibold text-slate-900">
                  {restoreTarget.fileName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">생성 일시</span>
                <span className="font-mono text-slate-700">
                  {formatBackupDateTime(restoreTarget.createdAt)}
                </span>
              </div>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-slate-600">
              기기·학생·충전함·계정·점검·이슈 데이터가 복원되며, 백업 폴더 설정과 감사로그는 안전하게 유지됩니다.
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={() => setRestoreTarget(null)}
                className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                취소
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={handleConfirmRestore}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {restoring ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    복원 중...
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-3.5 w-3.5" />
                    복원 실행
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 삭제 확인 모달 */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-backup-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-700">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h3 id="delete-backup-title" className="text-sm font-bold text-slate-900">
                    백업 파일을 삭제할까요?
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Google Drive 백업 파일이 휴지통으로 이동되고 목록에서 제거됩니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
                aria-label="닫기"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">백업 구분</span>
                <span
                  className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                    deleteTarget.type === 'AUTO'
                      ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {deleteTarget.type === 'AUTO' ? '자동 백업' : '수동 백업'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">파일명</span>
                <span className="truncate font-mono font-semibold text-slate-900">
                  {deleteTarget.fileName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">생성 일시</span>
                <span className="font-mono text-slate-700">
                  {formatBackupDateTime(deleteTarget.createdAt)}
                </span>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                취소
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    삭제 중...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    삭제 확인
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
