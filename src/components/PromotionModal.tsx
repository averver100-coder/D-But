import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GraduationCap,
  Info,
  Upload,
  X,
} from 'lucide-react';
import { DeviceRecord } from '../types';
import {
  buildPromotedDeviceRecord,
  buildPromotionMatchReport,
  formatCandidateOptionLabel,
  hasPromotionChanges,
  PROMOTION_STANDARD_HEADER_LINE,
  PromotionMatchItem,
  readPromotionFileAsText,
  SAMPLE_PROMOTION_TEMPLATE,
} from '../utils/promotionMatch';
import { getDisplayStudentId, isUnassignedDeviceId } from '../utils/gradeClassSort';

interface PromotionModalProps {
  open: boolean;
  existingDevices: DeviceRecord[];
  emailDomain?: string;
  onClose: () => void;
  onApplyPromotion: (params: {
    modified: DeviceRecord[];
    updateEmail: boolean;
  }) => Promise<void>;
}

type PromotionPreviewFilter =
  | 'ALL'
  | 'READY'
  | 'AMBIGUOUS'
  | 'UNMATCHED'
  | 'EXCLUDED';

interface ResolvedPromotionRow {
  item: PromotionMatchItem;
  targetDevice: DeviceRecord | null;
  updatedDevice: DeviceRecord | null;
  changed: boolean;
  isManualSelection: boolean;
  isExcludedByUser: boolean;
  hasDuplicateTarget: boolean;
}

const EXCLUDE_VALUE = '__EXCLUDE__';

export function PromotionModal({
  open,
  existingDevices,
  emailDomain = 'senedu.kr',
  onClose,
  onApplyPromotion,
}: PromotionModalProps) {
  const [rawText, setRawText] = useState('');
  const [loadedFileLabel, setLoadedFileLabel] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [updateEmail, setUpdateEmail] = useState(false);
  const [manualSelections, setManualSelections] = useState<Record<string, string>>({});
  const [previewFilter, setPreviewFilter] = useState<PromotionPreviewFilter>('ALL');
  const [applying, setApplying] = useState(false);

  const cleanEmailDomain =
    (emailDomain || 'senedu.kr').trim().replace(/^@/, '') || 'senedu.kr';

  const deviceById = useMemo(
    () => new Map(existingDevices.map((d) => [d.deviceId, d])),
    [existingDevices]
  );

  const report = useMemo(() => {
    if (!rawText.trim()) return null;
    return buildPromotionMatchReport(rawText, existingDevices);
  }, [rawText, existingDevices]);

  const resolvedRows = useMemo<ResolvedPromotionRow[]>(() => {
    if (!report) return [];

    // 1차 해석: 각 행의 대상 기기 결정
    const provisional = report.items.map((item) => {
      const manualChoice = manualSelections[item.row.rowKey];
      let targetDevice: DeviceRecord | null = null;
      let isManualSelection = false;
      let isExcludedByUser = false;

      if (item.status === 'MATCHED') {
        if (manualChoice === EXCLUDE_VALUE) {
          isExcludedByUser = true;
        } else {
          targetDevice = item.matchedDevice ?? null;
        }
      } else if (item.status === 'AMBIGUOUS') {
        if (manualChoice && manualChoice !== EXCLUDE_VALUE) {
          const picked = deviceById.get(manualChoice) ?? null;
          if (picked) {
            targetDevice = picked;
            isManualSelection = true;
          }
        } else if (manualChoice === EXCLUDE_VALUE) {
          isExcludedByUser = true;
        }
      }

      const updatedDevice = targetDevice
        ? buildPromotedDeviceRecord(targetDevice, item.row, {
            updateEmail,
            emailDomain: cleanEmailDomain,
          })
        : null;
      const changed =
        targetDevice != null && updatedDevice != null
          ? hasPromotionChanges(targetDevice, updatedDevice)
          : false;

      return {
        item,
        targetDevice,
        updatedDevice,
        changed,
        isManualSelection,
        isExcludedByUser,
        hasDuplicateTarget: false,
      };
    });

    // 2차 검사: 동일 관리번호(deviceId)에 2개 이상 행이 연결되는 충돌 감지
    const targetCounts = new Map<string, number>();
    for (const r of provisional) {
      if (r.targetDevice) {
        const id = r.targetDevice.deviceId;
        targetCounts.set(id, (targetCounts.get(id) ?? 0) + 1);
      }
    }

    return provisional.map((r) => ({
      ...r,
      hasDuplicateTarget: Boolean(
        r.targetDevice && (targetCounts.get(r.targetDevice.deviceId) ?? 0) > 1
      ),
    }));
  }, [report, manualSelections, deviceById, updateEmail, cleanEmailDomain]);

  const stats = useMemo(() => {
    let readyCount = 0;
    let unchangedCount = 0;
    let unresolvedAmbiguousCount = 0;
    let totalAmbiguousCount = 0;
    let unmatchedCount = 0;
    let excludedCount = 0;
    let duplicateConflictCount = 0;

    for (const r of resolvedRows) {
      if (r.hasDuplicateTarget) duplicateConflictCount++;
      if (r.item.status === 'AMBIGUOUS') {
        totalAmbiguousCount++;
        if (!r.targetDevice && !r.isExcludedByUser) {
          unresolvedAmbiguousCount++;
        }
      }
      if (r.item.status === 'UNMATCHED') {
        unmatchedCount++;
      } else if (r.item.status === 'EXCLUDED' || r.isExcludedByUser) {
        excludedCount++;
      } else if (r.targetDevice && !r.hasDuplicateTarget) {
        if (r.changed) readyCount++;
        else unchangedCount++;
      }
    }

    return {
      readyCount,
      unchangedCount,
      unresolvedAmbiguousCount,
      totalAmbiguousCount,
      unmatchedCount,
      excludedCount,
      duplicateConflictCount,
    };
  }, [resolvedRows]);

  const readyToApplyDevices = useMemo(() => {
    return resolvedRows
      .filter((r) => r.updatedDevice && r.changed && !r.hasDuplicateTarget)
      .map((r) => r.updatedDevice as DeviceRecord);
  }, [resolvedRows]);

  const visibleRows = useMemo(() => {
    if (previewFilter === 'ALL') return resolvedRows;
    if (previewFilter === 'READY') {
      return resolvedRows.filter(
        (r) => r.targetDevice != null && r.changed && !r.hasDuplicateTarget
      );
    }
    if (previewFilter === 'AMBIGUOUS') {
      return resolvedRows.filter(
        (r) => r.item.status === 'AMBIGUOUS' || r.hasDuplicateTarget
      );
    }
    if (previewFilter === 'UNMATCHED') {
      return resolvedRows.filter((r) => r.item.status === 'UNMATCHED');
    }
    return resolvedRows.filter(
      (r) => r.item.status === 'EXCLUDED' || r.isExcludedByUser || (r.targetDevice != null && !r.changed)
    );
  }, [resolvedRows, previewFilter]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFileError(null);
    try {
      const parsed = await readPromotionFileAsText(file);
      setRawText(parsed.text);
      setLoadedFileLabel(
        parsed.sheetName ? `${file.name} (${parsed.sheetName})` : file.name
      );
      setManualSelections({});
      setPreviewFilter('ALL');
    } catch (err) {
      setFileError(
        err instanceof Error ? err.message : '파일을 읽는 중 오류가 발생했습니다.'
      );
    }
  };

  const handleConfirm = async () => {
    if (readyToApplyDevices.length === 0 || stats.duplicateConflictCount > 0) return;
    setApplying(true);
    try {
      await onApplyPromotion({
        modified: readyToApplyDevices,
        updateEmail,
      });
      setRawText('');
      setLoadedFileLabel(null);
      setFileError(null);
      setManualSelections({});
      setUpdateEmail(false);
      setPreviewFilter('ALL');
      onClose();
    } finally {
      setApplying(false);
    }
  };

  const matchMethodLabel = (method?: PromotionMatchItem['matchMethod']) => {
    if (method === 'PREV_STUDENT_ID') return '이전학번 일치';
    if (method === 'NAME_DEPT') return '이름+과 일치';
    if (method === 'NAME_ONLY') return '이름 일치';
    if (method === 'MANUAL') return '직접 선택';
    return '';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="신학년도 진급 및 반편성 일괄 반영"
    >
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-700 text-white">
              <GraduationCap className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                신학년도 진급 · 반편성 일괄 반영
              </h2>
              <p className="text-xs text-slate-500">
                관리번호 없는 반편성 명렬표로 기존 <strong className="font-semibold text-slate-700">교실 (학생 배정)</strong> 기기의{' '}
                <strong className="font-semibold text-slate-700">학번·학년·반·번호·과</strong>만 안전하게 갱신하며, 기존{' '}
                <strong className="font-semibold text-slate-700">IP·시리얼·기기종류·구성품·비고</strong>는 그대로 유지합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {/* File Upload + Sample Button */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50">
                <Upload className="h-4 w-4" />
                엑셀(.xlsx) / CSV 명렬표 선택
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>

              {loadedFileLabel && (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  {loadedFileLabel}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setFileError(null);
                setLoadedFileLabel(null);
                setRawText(SAMPLE_PROMOTION_TEMPLATE);
                setManualSelections({});
                setPreviewFilter('ALL');
              }}
              className="min-h-[38px] rounded-lg border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
            >
              반편성 샘플 불러오기
            </button>
          </div>

          {fileError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {fileError}
            </div>
          )}

          {/* Direct Paste Area */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-medium text-slate-700">
                반편성 명렬표 붙여넣기 · 표준 헤더:{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {PROMOTION_STANDARD_HEADER_LINE}
                </span>{' '}
                <span className="text-slate-400">(이전학번·배치위치는 선택)</span>
              </label>
              {rawText && (
                <button
                  type="button"
                  onClick={() => {
                    setRawText('');
                    setLoadedFileLabel(null);
                    setFileError(null);
                    setManualSelections({});
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  입력 지우기
                </button>
              )}
            </div>
            <textarea
              rows={4}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setLoadedFileLabel(null);
                setManualSelections({});
              }}
              placeholder={`새학번,이름,학과,이전학번\n20101,김서준,스마트소프트웨어과,10101\n20102,이민서,스마트소프트웨어과,`}
              className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Email Update Option Checkbox (Default: Unchecked) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 select-none">
              <input
                type="checkbox"
                checked={updateEmail}
                onChange={(e) => setUpdateEmail(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>
                새 학번 기준으로 이메일(
                <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px] text-blue-700">
                  학번@{cleanEmailDomain}
                </code>
                )도 함께 변경
              </span>
            </label>
            <span className="text-[11px] text-slate-500">
              {updateEmail
                ? '체크됨: 매칭된 학생의 이메일이 새 학번 기준으로 변경됩니다.'
                : '기본값(해제): 기존 이메일 주소를 변경하지 않고 유지합니다.'}
            </span>
          </div>

          {/* Match Report & Preview */}
          {report && (
            <div className="space-y-4">
              {/* Detected Columns + Non-student Exclusion Info */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-600">인식된 컬럼:</span>
                  {report.detectedColumns.map((col) => (
                    <span
                      key={col.field}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                    >
                      <span>{col.field}</span>
                      {col.header !== col.field && (
                        <span className="text-slate-400">({col.header})</span>
                      )}
                    </span>
                  ))}
                </div>
                <span className="text-[11px] text-slate-500">
                  매칭 대상 교실 기기 <strong className="font-semibold text-slate-700">{report.eligibleCount}대</strong>
                  {report.excludedNonStudentCount > 0 && (
                    <> · 교원/예비 {report.excludedNonStudentCount}대 자동 제외</>
                  )}
                </span>
              </div>

              {report.parseErrors.length > 0 && (
                <div className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  {report.parseErrors.map((err, idx) => (
                    <div key={`${err}-${idx}`} className="flex items-center gap-1.5 font-medium">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      {err}
                    </div>
                  ))}
                </div>
              )}

              {/* Summary Cards */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3">
                  <div className="text-xs font-medium text-blue-800">진급 반영 예정</div>
                  <div className="mt-1 font-mono text-xl font-bold text-blue-700 tabular-nums">
                    {stats.readyCount}건
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <div className="text-xs font-medium text-amber-900">동명이인 · 확인 필요</div>
                  <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                    <span className="text-xl font-bold text-amber-700">
                      {stats.unresolvedAmbiguousCount}건
                    </span>
                    {stats.totalAmbiguousCount > stats.unresolvedAmbiguousCount && (
                      <span className="text-[11px] font-medium text-amber-800">
                        (전체 {stats.totalAmbiguousCount}건)
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-lg border border-red-200 bg-red-50/40 p-3">
                  <div className="text-xs font-medium text-red-800">매칭 실패 (미반영)</div>
                  <div className="mt-1 font-mono text-xl font-bold text-red-700 tabular-nums">
                    {stats.unmatchedCount}건
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs font-medium text-slate-600">변경 없음 · 제외</div>
                  <div className="mt-1 font-mono text-xl font-bold text-slate-700 tabular-nums">
                    {stats.unchangedCount + stats.excludedCount}건
                  </div>
                </div>
              </div>

              {/* Duplicate Target Device Conflict Banner */}
              {stats.duplicateConflictCount > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <div>
                    <strong className="font-bold">
                      동일 관리번호 중복 연결 충돌 ({stats.duplicateConflictCount}행):
                    </strong>{' '}
                    서로 다른 학생 행이 같은 기기(관리번호)에 연결되어 있습니다. 아래 표에서 연결할 기기를 다시 선택하거나 반영 제외로 변경해 주세요.
                  </div>
                </div>
              )}

              {/* Ambiguous Notice */}
              {stats.unresolvedAmbiguousCount > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <strong className="font-semibold">
                      동명이인 · 수동 확인 필요 {stats.unresolvedAmbiguousCount}건:
                    </strong>{' '}
                    아래 표의 노란색 경고 행에서 연결할 <strong className="font-semibold">관리번호</strong>를 직접 선택해 주세요. 선택하지 않은 행은 안전을 위해 반영에서 자동 제외됩니다.
                  </div>
                </div>
              )}

              {/* Preview Table */}
              {resolvedRows.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900">
                      진급 변경 Diff 미리보기 ({resolvedRows.length}행)
                    </h3>
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          ['ALL', `전체 (${resolvedRows.length})`],
                          ['READY', `반영 예정 (${stats.readyCount})`],
                          [
                            'AMBIGUOUS',
                            `동명이인·확인 (${stats.totalAmbiguousCount + (stats.duplicateConflictCount > 0 ? stats.duplicateConflictCount : 0)})`,
                          ],
                          ['UNMATCHED', `매칭 실패 (${stats.unmatchedCount})`],
                          [
                            'EXCLUDED',
                            `변경없음·제외 (${stats.unchangedCount + stats.excludedCount})`,
                          ],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setPreviewFilter(key)}
                          className={`h-7 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                            previewFilter === key
                              ? 'bg-slate-900 text-white'
                              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2 whitespace-nowrap">행</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">상태</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">관리번호 (연결 기기)</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">변경 전 (학번 · 이름 · 과)</th>
                          <th className="px-1.5 py-2 text-center whitespace-nowrap"></th>
                          <th className="px-2.5 py-2 whitespace-nowrap">변경 후 (새학번 · 학년/반/번호 · 과)</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">유지 항목 · 안내</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {visibleRows.map((res) => {
                          const {
                            item,
                            targetDevice,
                            updatedDevice,
                            changed,
                            isManualSelection,
                            isExcludedByUser,
                            hasDuplicateTarget,
                          } = res;
                          const { row } = item;
                          const beforeSid = targetDevice
                            ? String(targetDevice.studentId || '').trim() ||
                              getDisplayStudentId(targetDevice) ||
                              '-'
                            : row.prevStudentId || '-';
                          const beforeName = targetDevice?.studentName || row.studentName || '-';
                          const beforeDept = targetDevice?.department || '';
                          const afterDept = updatedDevice?.department || row.department || '';
                          const deptChanged =
                            Boolean(targetDevice) &&
                            beforeDept.trim() !== afterDept.trim();
                          const emailChanged =
                            Boolean(targetDevice && updatedDevice) &&
                            String(targetDevice?.email || '').trim() !==
                              String(updatedDevice?.email || '').trim();

                          const rowTone = hasDuplicateTarget
                            ? 'bg-red-50/50'
                            : item.status === 'AMBIGUOUS' && !targetDevice && !isExcludedByUser
                            ? 'bg-amber-50/50'
                            : item.status === 'UNMATCHED'
                            ? 'bg-red-50/20'
                            : item.status === 'EXCLUDED' || isExcludedByUser
                            ? 'bg-slate-50/60 opacity-75'
                            : changed
                            ? 'bg-blue-50/15 hover:bg-blue-50/30'
                            : 'bg-slate-50/40';

                          return (
                            <tr key={row.rowKey} className={rowTone}>
                              <td className="px-2.5 py-2 font-mono text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                                {row.rowNumber}
                              </td>

                              {/* 상태 뱃지 */}
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                {hasDuplicateTarget ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-800">
                                    <AlertTriangle className="h-3 w-3" />
                                    중복 충돌
                                  </span>
                                ) : item.status === 'AMBIGUOUS' ? (
                                  isManualSelection ? (
                                    <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                                      직접 선택
                                    </span>
                                  ) : isExcludedByUser ? (
                                    <span className="inline-flex items-center rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
                                      반영 제외
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">
                                      <AlertTriangle className="h-3 w-3 text-amber-700" />
                                      동명이인 확인
                                    </span>
                                  )
                                ) : item.status === 'UNMATCHED' ? (
                                  <span className="inline-flex items-center rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                                    매칭 실패
                                  </span>
                                ) : item.status === 'EXCLUDED' || isExcludedByUser ? (
                                  <span className="inline-flex items-center rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
                                    제외됨
                                  </span>
                                ) : changed ? (
                                  <span className="inline-flex items-center rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-semibold text-blue-800">
                                    반영 예정
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
                                    변경 없음
                                  </span>
                                )}
                              </td>

                              {/* 관리번호 (동명이인일 경우 드롭다운 선택) */}
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                {item.status === 'AMBIGUOUS' ? (
                                  <select
                                    aria-label={`${row.studentName} 연결 기기 선택`}
                                    value={manualSelections[row.rowKey] ?? ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setManualSelections((prev) => ({
                                        ...prev,
                                        [row.rowKey]: val,
                                      }));
                                    }}
                                    className={`h-8 max-w-[270px] rounded-md border px-2 text-[11px] font-medium focus:outline-none ${
                                      hasDuplicateTarget
                                        ? 'border-red-400 bg-red-50 text-red-900 focus:border-red-600'
                                        : isManualSelection
                                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900 focus:border-emerald-600'
                                        : 'border-amber-300 bg-white text-slate-800 focus:border-amber-600'
                                    }`}
                                  >
                                    <option value="">
                                      -- 기기 선택 (미선택 시 제외) --
                                    </option>
                                    {item.candidates.map((cand) => (
                                      <option key={cand.deviceId} value={cand.deviceId}>
                                        {formatCandidateOptionLabel(cand)}
                                      </option>
                                    ))}
                                    <option value={EXCLUDE_VALUE}>반영 제외 (연결 안 함)</option>
                                  </select>
                                ) : targetDevice ? (
                                  <div>
                                    <div className="font-mono font-bold text-slate-900">
                                      {isUnassignedDeviceId(targetDevice.deviceId)
                                        ? '미배정'
                                        : targetDevice.deviceId}
                                    </div>
                                    {targetDevice.ip && (
                                      <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                                        IP {targetDevice.ip}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-400">-</span>
                                )}
                              </td>

                              {/* 변경 전 */}
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                {targetDevice ? (
                                  <div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono font-semibold text-slate-700 tabular-nums">
                                        {beforeSid}
                                      </span>
                                      <span className="font-semibold text-slate-900">
                                        {beforeName}
                                      </span>
                                    </div>
                                    {beforeDept && (
                                      <div className="text-[10px] text-slate-400">{beforeDept}</div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="text-slate-500">
                                    {row.prevStudentId && (
                                      <span className="mr-1.5 font-mono">{row.prevStudentId}</span>
                                    )}
                                    <span>{row.studentName || '-'}</span>
                                  </div>
                                )}
                              </td>

                              {/* 화살표 */}
                              <td className="px-1.5 py-2 text-center whitespace-nowrap">
                                <ArrowRight className="inline h-3.5 w-3.5 text-slate-400" />
                              </td>

                              {/* 변경 후 */}
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-bold text-blue-700 tabular-nums">
                                      {row.newStudentId || '-'}
                                    </span>
                                    {row.newGrade && row.newClassNum && row.newStudentNo && (
                                      <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-800 tabular-nums">
                                        {row.newGrade}학년 {row.newClassNum}반 {row.newStudentNo}번
                                      </span>
                                    )}
                                  </div>
                                  {deptChanged && (
                                    <div className="mt-0.5 text-[10px] font-medium text-indigo-700">
                                      과 변경: {beforeDept || '(없음)'} → {afterDept}
                                    </div>
                                  )}
                                  {!deptChanged && afterDept && (
                                    <div className="text-[10px] text-slate-400">{afterDept}</div>
                                  )}
                                  {emailChanged && updatedDevice && (
                                    <div className="mt-0.5 font-mono text-[10px] text-emerald-700">
                                      이메일 → {updatedDevice.email}
                                    </div>
                                  )}
                                </div>
                              </td>

                              {/* 유지 항목 / 매칭 근거 */}
                              <td className="max-w-[260px] px-2.5 py-2 text-[11px] text-slate-600">
                                {hasDuplicateTarget ? (
                                  <span className="font-semibold text-red-700">
                                    같은 관리번호가 다른 행과 중복 선택되었습니다.
                                  </span>
                                ) : item.reason && (item.status !== 'MATCHED' || !targetDevice) ? (
                                  <span
                                    className={
                                      item.status === 'AMBIGUOUS'
                                        ? 'font-medium text-amber-800'
                                        : item.status === 'UNMATCHED'
                                        ? 'text-red-700'
                                        : 'text-slate-500'
                                    }
                                  >
                                    {item.reason}
                                  </span>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                      {isManualSelection
                                        ? '직접 선택'
                                        : matchMethodLabel(item.matchMethod)}
                                    </span>
                                    <span className="text-[10px] text-slate-400">
                                      IP·S/N·기기종류·구성품·비고 유지
                                    </span>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-6 py-4">
          <div className="text-xs text-slate-500">
            {report ? (
              stats.duplicateConflictCount > 0 ? (
                <span className="font-semibold text-red-700">
                  중복 연결된 기기를 먼저 정리해 주세요.
                </span>
              ) : (
                <span>
                  확정 시 매칭된{' '}
                  <strong className="font-semibold text-slate-800">
                    {readyToApplyDevices.length}대
                  </strong>
                  만 안전하게 업데이트됩니다.
                  {stats.unresolvedAmbiguousCount > 0 &&
                    ` (미선택 동명이인 ${stats.unresolvedAmbiguousCount}건은 제외)`}
                </span>
              )
            ) : (
              <span>반편성 CSV/엑셀 파일을 올리거나 명렬표를 붙여넣으면 미리보기가 표시됩니다.</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              취소
            </button>
            <button
              type="button"
              disabled={
                applying ||
                readyToApplyDevices.length === 0 ||
                stats.duplicateConflictCount > 0
              }
              onClick={handleConfirm}
              className="h-10 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-40"
            >
              {applying
                ? '진급 반영 중...'
                : `신학년도 진급 ${readyToApplyDevices.length}건 확정 반영`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
