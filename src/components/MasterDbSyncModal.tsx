import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { DeviceRecord } from '../types';
import {
  buildMasterDbDiff,
  buildMasterDbNewTransferDevice,
  buildMasterDbSafeUpdateDevice,
  clearMasterDbConfig,
  fetchMasterDbStudents,
  formatDeviceIdLabel,
  loadMasterDbConfig,
  MasterDbStudent,
  saveMasterDbConfig,
  validateMasterDbUrl,
} from '../utils/masterDbSync';

interface MasterDbSyncModalProps {
  open: boolean;
  existingDevices: DeviceRecord[];
  onClose: () => void;
  onApplySync: (params: {
    added: DeviceRecord[];
    modified: DeviceRecord[];
    onProgress?: (current: number, total: number) => void;
  }) => Promise<void>;
}

export const MasterDbSyncModal: React.FC<MasterDbSyncModalProps> = ({
  open,
  existingDevices,
  onClose,
  onApplySync,
}) => {
  const [gasUrl, setGasUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hasSavedConfig, setHasSavedConfig] = useState(false);

  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyProgress, setApplyProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [error, setError] = useState('');
  const [masterStudents, setMasterStudents] = useState<MasterDbStudent[] | null>(null);
  const [fetchedAt, setFetchedAt] = useState('');

  const [selectedChangedKeys, setSelectedChangedKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedTransferKeys, setSelectedTransferKeys] = useState<Set<string>>(
    () => new Set()
  );

  const runFetch = useCallback(
    async (targetUrl: string, targetSecret: string) => {
      const urlErr = validateMasterDbUrl(targetUrl);
      if (urlErr) {
        setError(urlErr);
        setSettingsOpen(true);
        return;
      }
      if (!targetSecret.trim()) {
        setError('마스터 DB 시크릿 토큰을 입력해 주세요.');
        setSettingsOpen(true);
        return;
      }

      setLoading(true);
      setError('');
      try {
        const students = await fetchMasterDbStudents({
          gasUrl: targetUrl.trim(),
          secret: targetSecret.trim(),
        });
        const diff = buildMasterDbDiff(students, existingDevices);
        setMasterStudents(students);
        setFetchedAt(diff.fetchedAt);
        setSelectedChangedKeys(new Set(diff.changed.map((item) => item.key)));
        setSelectedTransferKeys(new Set(diff.newTransfers.map((item) => item.key)));
        setSettingsOpen(false);
      } catch (err) {
        setMasterStudents(null);
        setError(
          err instanceof Error
            ? err.message
            : '마스터 DB 데이터를 불러오지 못했습니다.'
        );
        setSettingsOpen(true);
      } finally {
        setLoading(false);
      }
    },
    [existingDevices]
  );

  useEffect(() => {
    if (!open) return;
    const saved = loadMasterDbConfig();
    setGasUrl(saved.gasUrl);
    setSecret(saved.secret);
    setShowSecret(false);
    setError('');
    setMasterStudents(null);
    setFetchedAt('');
    setSelectedChangedKeys(new Set());
    setSelectedTransferKeys(new Set());

    const configured = Boolean(saved.gasUrl && saved.secret);
    setHasSavedConfig(configured);

    if (configured) {
      setSettingsOpen(false);
      void runFetch(saved.gasUrl, saved.secret);
    } else {
      setSettingsOpen(true);
    }
    // open 전환 시점에만 초기 로드 실행
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const report = useMemo(() => {
    if (!masterStudents) return null;
    const computed = buildMasterDbDiff(masterStudents, existingDevices);
    return {
      ...computed,
      fetchedAt: fetchedAt || computed.fetchedAt,
    };
  }, [masterStudents, existingDevices, fetchedAt]);

  // 기기 목록이 백그라운드 갱신되었을 때 유효하지 않은 키 제거
  useEffect(() => {
    if (!report) return;
    const validChanged = new Set(report.changed.map((c) => c.key));
    const validTransfers = new Set(report.newTransfers.map((t) => t.key));
    setSelectedChangedKeys((prev) => {
      let changedFlag = false;
      const next = new Set<string>();
      prev.forEach((k) => {
        if (validChanged.has(k)) next.add(k);
        else changedFlag = true;
      });
      return changedFlag ? next : prev;
    });
    setSelectedTransferKeys((prev) => {
      let changedFlag = false;
      const next = new Set<string>();
      prev.forEach((k) => {
        if (validTransfers.has(k)) next.add(k);
        else changedFlag = true;
      });
      return changedFlag ? next : prev;
    });
  }, [report]);

  if (!open) return null;

  const handleSaveAndFetch = async (e: React.FormEvent) => {
    e.preventDefault();
    const urlErr = validateMasterDbUrl(gasUrl);
    if (urlErr) {
      setError(urlErr);
      return;
    }
    if (!secret.trim()) {
      setError('마스터 DB 시크릿 토큰을 입력해 주세요.');
      return;
    }
    saveMasterDbConfig({ gasUrl: gasUrl.trim(), secret: secret.trim() });
    setHasSavedConfig(true);
    await runFetch(gasUrl.trim(), secret.trim());
  };

  const handleClearConfig = () => {
    clearMasterDbConfig();
    setGasUrl('');
    setSecret('');
    setHasSavedConfig(false);
    setMasterStudents(null);
    setFetchedAt('');
    setError('');
    setSettingsOpen(true);
  };

  const changedList = report?.changed ?? [];
  const transferList = report?.newTransfers ?? [];

  const selectedChangedCount = changedList.filter((item) =>
    selectedChangedKeys.has(item.key)
  ).length;
  const selectedTransferCount = transferList.filter((item) =>
    selectedTransferKeys.has(item.key)
  ).length;
  const totalSelectedCount = selectedChangedCount + selectedTransferCount;

  const allChangedSelected =
    changedList.length > 0 && selectedChangedCount === changedList.length;
  const allTransfersSelected =
    transferList.length > 0 && selectedTransferCount === transferList.length;

  const toggleChangedItem = (key: string) => {
    setSelectedChangedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAllChanged = () => {
    if (allChangedSelected) {
      setSelectedChangedKeys(new Set());
    } else {
      setSelectedChangedKeys(new Set(changedList.map((item) => item.key)));
    }
  };

  const toggleTransferItem = (key: string) => {
    setSelectedTransferKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAllTransfers = () => {
    if (allTransfersSelected) {
      setSelectedTransferKeys(new Set());
    } else {
      setSelectedTransferKeys(new Set(transferList.map((item) => item.key)));
    }
  };

  const handleApplySelected = async () => {
    if (!report || totalSelectedCount === 0 || applying) return;

    const modified: DeviceRecord[] = report.changed
      .filter((item) => selectedChangedKeys.has(item.key))
      .map((item) => buildMasterDbSafeUpdateDevice(item.device, item.master));

    const occupiedIds = new Set<string>(existingDevices.map((d) => d.deviceId));
    const added: DeviceRecord[] = report.newTransfers
      .filter((item) => selectedTransferKeys.has(item.key))
      .map((item) => buildMasterDbNewTransferDevice(item.master, occupiedIds));

    if (modified.length === 0 && added.length === 0) return;

    setApplying(true);
    setApplyProgress({ current: 0, total: modified.length + added.length });
    setError('');
    try {
      await onApplySync({
        added,
        modified,
        onProgress: (current, total) => setApplyProgress({ current, total }),
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : '선택 항목을 반영하는 중 오류가 발생했습니다.'
      );
    } finally {
      setApplying(false);
      setApplyProgress(null);
    }
  };

  const hasZeroDiff =
    report !== null &&
    report.changed.length === 0 &&
    report.newTransfers.length === 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-xs sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
                <Database className="h-4 w-4" />
              </div>
              <h2 className="text-base font-bold text-slate-900">
                마스터 DB 동기화 (Diff 미리보기)
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              상일미디어_마스터DB 학생 명부와 학번 기준으로 비교합니다. 선택한 항목만 반영되며 기존 기기 관리 정보는 변경되지 않습니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-50"
            aria-label="닫기"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Top control strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                읽기 전용 조회
              </span>
              {report && (
                <>
                  <span className="text-slate-300">|</span>
                  <span>
                    마스터 DB 학생{' '}
                    <strong className="text-slate-900">
                      {report.totalMasterCount}명
                    </strong>
                  </span>
                  {report.fetchedAt && (
                    <>
                      <span className="text-slate-300">|</span>
                      <span className="text-slate-500">
                        조회 시각 {report.fetchedAt}
                      </span>
                    </>
                  )}
                </>
              )}
              {!report && !loading && !hasSavedConfig && (
                <span className="text-amber-700">
                  최초 사용 시 마스터 DB GAS URL과 시크릿 토큰을 입력해 주세요.
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSettingsOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Settings2 className="h-3.5 w-3.5" />
                연결 설정
                {settingsOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>

              {hasSavedConfig && (
                <button
                  type="button"
                  onClick={() => void runFetch(gasUrl, secret)}
                  disabled={loading || applying}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                  />
                  다시 조회
                </button>
              )}
            </div>
          </div>

          {/* Connection Settings Collapsible Section */}
          {settingsOpen && (
            <form
              onSubmit={handleSaveAndFetch}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    마스터 DB 연결 설정
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    URL과 시크릿 토큰은 현재 관리자 브라우저에만 저장되며,{' '}
                    <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-700">
                      GET ?action=students&amp;secret=...
                    </code>{' '}
                    읽기 전용으로만 호출합니다.
                  </p>
                </div>
                {hasSavedConfig && (
                  <button
                    type="button"
                    onClick={handleClearConfig}
                    disabled={loading || applying}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    설정 초기화
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-7">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    마스터 DB GAS URL
                  </label>
                  <input
                    type="url"
                    value={gasUrl}
                    onChange={(e) => setGasUrl(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
                    required
                  />
                </div>

                <div className="sm:col-span-5">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    시크릿 토큰
                  </label>
                  <div className="relative">
                    <input
                      type={showSecret ? 'text' : 'password'}
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                      placeholder="마스터 DB 시크릿 토큰 입력"
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-9 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((prev) => !prev)}
                      className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400 hover:text-slate-700"
                      aria-label={showSecret ? '토큰 숨기기' : '토큰 보기'}
                    >
                      {showSecret ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={loading || applying}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {loading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  설정 저장 및 비교 조회
                </button>
              </div>
            </form>
          )}

          {/* Safety Policy Notice */}
          <div className="flex items-start gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                기존 기기 정보 보호 원칙: IP · 관리번호 · 시리얼번호 · 기기종류 · 도입연도 · 구성품 · 기존 비고는 절대 수정되지 않습니다.
              </p>
              <p className="text-[11px] text-blue-800/90">
                비교 및 반영 대상은 <strong>이름 · 학과 · 재학여부(O/X)</strong> 3개 항목뿐이며, 마스터 DB에 없는 기기(미배정·학생 예비·교원·교원 예비·수리중 등)는 삭제되지 않고 그대로 유지됩니다.
              </p>
            </div>
          </div>

          {/* Error Banner */}
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div className="whitespace-pre-line">{error}</div>
            </div>
          )}

          {/* Loading Indicator */}
          {loading && (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/60 py-14 text-slate-600">
              <Loader2 className="h-7 w-7 animate-spin text-emerald-600" />
              <p className="text-sm font-semibold text-slate-800">
                마스터 DB에서 학생 명부를 조회하고 있습니다...
              </p>
              <p className="text-xs text-slate-500">
                기존 기기 데이터와 학번 기준으로 안전한 Diff를 계산합니다.
              </p>
            </div>
          )}

          {/* Diff Preview Report */}
          {!loading && report && (
            <>
              {/* 3 Summary Cards */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div
                  className={`rounded-xl border px-4 py-3 ${
                    report.changed.length > 0
                      ? 'border-amber-200 bg-amber-50/70'
                      : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-slate-600">
                    변경 있음 (기존 기기 유지)
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span
                      className={`text-2xl font-bold ${
                        report.changed.length > 0
                          ? 'text-amber-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {report.changed.length}
                    </span>
                    <span className="text-xs text-slate-500">건</span>
                  </div>
                </div>

                <div
                  className={`rounded-xl border px-4 py-3 ${
                    report.newTransfers.length > 0
                      ? 'border-indigo-200 bg-indigo-50/70'
                      : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-slate-600">
                    신규 전입생 (기기 미배정)
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span
                      className={`text-2xl font-bold ${
                        report.newTransfers.length > 0
                          ? 'text-indigo-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {report.newTransfers.length}
                    </span>
                    <span className="text-xs text-slate-500">명</span>
                  </div>
                </div>

                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
                  <div className="text-[11px] font-semibold text-emerald-800">
                    일치 (변경 없음)
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold text-emerald-700">
                      {report.matchedUnchangedCount}
                    </span>
                    <span className="text-xs text-emerald-700/80">명</span>
                  </div>
                </div>
              </div>

              {/* Preserved count note */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <span>
                  디벗On 단독 보유 기기(예비·교원·미배정 등){' '}
                  <strong className="text-slate-700">
                    {report.preservedOnlyInDibeotCount}대
                  </strong>
                  는 삭제 없이 그대로 유지됩니다.
                </span>
                {report.skippedInactiveNewCount > 0 && (
                  <span>
                    (마스터 DB 비재학 미등록 학생 {report.skippedInactiveNewCount}명은 신규 전입생에서 자동 제외)
                  </span>
                )}
              </div>

              {/* Zero-diff state */}
              {hasZeroDiff && (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-6 py-10 text-center">
                  <CheckCircle2 className="h-9 w-9 text-emerald-600" />
                  <p className="text-base font-bold text-emerald-900">
                    모든 학생 명부가 일치합니다
                  </p>
                  <p className="text-xs text-emerald-800/90">
                    마스터 DB 학생 {report.totalMasterCount}명 중 변경된 정보나 미등록 신규 전입생이 없습니다.
                  </p>
                </div>
              )}

              {/* Section 1: [변경 있음] */}
              {report.changed.length > 0 && (
                <section className="overflow-hidden rounded-xl border border-amber-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/80 px-4 py-2.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-amber-950">
                      <input
                        type="checkbox"
                        checked={allChangedSelected}
                        onChange={toggleAllChanged}
                        className="h-4 w-4 rounded border-amber-400 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span>
                        [변경 있음] {report.changed.length}건 (선택{' '}
                        {selectedChangedCount}건)
                      </span>
                    </label>
                    <span className="rounded bg-white/90 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
                      이름 · 학과 · 재학여부(O/X)만 부분 업데이트 · 기기 정보 유지
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left text-[11px] font-semibold text-slate-600">
                        <tr>
                          <th className="w-10 px-3 py-2 text-center">선택</th>
                          <th className="whitespace-nowrap px-3 py-2">학번</th>
                          <th className="whitespace-nowrap px-3 py-2">이름</th>
                          <th className="whitespace-nowrap px-3 py-2">
                            관리번호 (유지)
                          </th>
                          <th className="px-3 py-2">변경 전 → 변경 후</th>
                          <th className="whitespace-nowrap px-3 py-2">
                            마스터 DB 상태 (안내용)
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {report.changed.map((item) => {
                          const checked = selectedChangedKeys.has(item.key);
                          return (
                            <tr
                              key={item.key}
                              onClick={() => toggleChangedItem(item.key)}
                              className={`cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-amber-50/35 hover:bg-amber-50/60'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <td
                                className="px-3 py-2.5 text-center"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleChangedItem(item.key)}
                                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                />
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-slate-900">
                                {item.studentId}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-900">
                                {item.device.studentName || item.master.name || '-'}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <div className="font-mono text-xs font-semibold text-slate-800">
                                  {formatDeviceIdLabel(item.device.deviceId)}
                                </div>
                                <div className="font-mono text-[10px] text-slate-500">
                                  IP {item.device.ip || '미설정'}
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex flex-col gap-1">
                                  {item.fieldDiffs.map((diff) => (
                                    <div
                                      key={`${item.key}-${diff.field}`}
                                      className="flex flex-wrap items-center gap-1.5"
                                    >
                                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                                        {diff.field}
                                      </span>
                                      <span className="text-slate-500 line-through">
                                        {diff.before}
                                      </span>
                                      <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                                      <span
                                        className={`font-bold ${
                                          diff.field === '재학여부' &&
                                          diff.after === 'X'
                                            ? 'text-rose-700'
                                            : 'text-emerald-700'
                                        }`}
                                      >
                                        {diff.after}
                                      </span>
                                      {diff.detail && (
                                        <span className="text-[11px] font-medium text-amber-800">
                                          ({diff.detail})
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <span
                                  className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${
                                    item.master.normalizedEnrollment === 'X'
                                      ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                                      : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                                  }`}
                                >
                                  {item.statusBadgeText || item.master.rawStatus}
                                </span>
                                {item.master.statusNote && (
                                  <div className="mt-0.5 max-w-[180px] truncate text-[10px] text-slate-500">
                                    {item.master.statusNote}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Section 2: [신규 전입생] */}
              {report.newTransfers.length > 0 && (
                <section className="overflow-hidden rounded-xl border border-indigo-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50/80 px-4 py-2.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-indigo-950">
                      <input
                        type="checkbox"
                        checked={allTransfersSelected}
                        onChange={toggleAllTransfers}
                        className="h-4 w-4 rounded border-indigo-400 text-indigo-600 focus:ring-indigo-500"
                      />
                      <UserPlus className="h-3.5 w-3.5 text-indigo-700" />
                      <span>
                        [신규 전입생] {report.newTransfers.length}명 (선택{' '}
                        {selectedTransferCount}명)
                      </span>
                    </label>
                    <span className="rounded bg-white/90 px-2 py-0.5 text-[11px] font-medium text-indigo-800 ring-1 ring-indigo-200">
                      기기 미배정 · 재학여부 O 상태로 신규 추가
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left text-[11px] font-semibold text-slate-600">
                        <tr>
                          <th className="w-10 px-3 py-2 text-center">선택</th>
                          <th className="whitespace-nowrap px-3 py-2">학번</th>
                          <th className="whitespace-nowrap px-3 py-2">이름</th>
                          <th className="whitespace-nowrap px-3 py-2">학과</th>
                          <th className="whitespace-nowrap px-3 py-2">
                            마스터 DB 상태
                          </th>
                          <th className="whitespace-nowrap px-3 py-2">
                            등록 예정 상태
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {report.newTransfers.map((item) => {
                          const checked = selectedTransferKeys.has(item.key);
                          return (
                            <tr
                              key={item.key}
                              onClick={() => toggleTransferItem(item.key)}
                              className={`cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-indigo-50/35 hover:bg-indigo-50/60'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <td
                                className="px-3 py-2.5 text-center"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleTransferItem(item.key)}
                                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-slate-900">
                                {item.studentId}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-900">
                                {item.master.name || '-'}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                                {item.master.department || '-'}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <span className="inline-flex items-center rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                                  {item.master.rawStatus || '재학'} → O
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <span className="inline-flex items-center rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                  기기 미배정
                                </span>
                                <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                                  {item.previewDeviceId}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Section 3: [일치] Count Summary */}
              {!hasZeroDiff && (
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
                  <span className="font-semibold text-slate-700">
                    [일치] {report.matchedUnchangedCount}명
                  </span>
                  <span className="text-[11px] text-slate-500">
                    변경 사항이 없는 학생은 건수만 표시합니다.
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="text-xs text-slate-600">
            {report ? (
              hasZeroDiff ? (
                <span className="font-semibold text-emerald-700">
                  모든 학생 명부가 일치합니다.
                </span>
              ) : (
                <span>
                  선택된 반영 대상:{' '}
                  <strong className="text-slate-900">
                    변경 {selectedChangedCount}건
                  </strong>
                  {' · '}
                  <strong className="text-slate-900">
                    신규 전입생 {selectedTransferCount}명
                  </strong>
                </span>
              )
            ) : (
              <span>마스터 DB를 조회하면 변경 미리보기가 표시됩니다.</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={applying}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              닫기
            </button>

            <button
              type="button"
              onClick={() => void handleApplySelected()}
              disabled={loading || applying || totalSelectedCount === 0}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {applying ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {applyProgress
                    ? `안전 반영 중... (${applyProgress.current}/${applyProgress.total})`
                    : '안전 반영 중...'}
                </>
              ) : (
                <>선택 항목 반영 ({totalSelectedCount}건)</>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
