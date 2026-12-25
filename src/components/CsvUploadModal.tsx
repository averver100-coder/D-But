import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  Upload,
  X,
} from 'lucide-react';
import { CsvDiffItem, DeviceModelRecord, DeviceRecord } from '../types';
import {
  buildCsvDiff,
  readDeviceFileAsCsvText,
  SAMPLE_CSV_TEMPLATE,
  STANDARD_CSV_HEADER_LINE,
} from '../utils/csvDiff';
import { isUnassignedDeviceId } from '../utils/gradeClassSort';
import {
  getDeviceLocationLabel,
  normalizeDeviceLocation,
  normalizeEnrollmentStatus,
} from '../utils/deviceStatusLocation';

interface CsvUploadModalProps {
  open: boolean;
  existingDevices: DeviceRecord[];
  deviceModels: DeviceModelRecord[];
  onClose: () => void;
  onApplyDiff: (params: { added: DeviceRecord[]; modified: DeviceRecord[] }) => Promise<void>;
}

type PreviewFilter = 'ALL' | 'ADDED' | 'MODIFIED' | 'UNASSIGNED';

function getLocationBadgeClass(location: string | undefined): string {
  const norm = normalizeDeviceLocation(location);
  if (norm === '교원 배정') return 'bg-violet-100 text-violet-800';
  if (norm === '교원 예비') return 'bg-fuchsia-100 text-fuchsia-800';
  if (norm === '학생 예비') return 'bg-amber-100 text-amber-800';
  return 'bg-slate-100 text-slate-700';
}

export function CsvUploadModal({
  open,
  existingDevices,
  deviceModels,
  onClose,
  onApplyDiff,
}: CsvUploadModalProps) {
  const [csvText, setCsvText] = useState('');
  const [loadedFileLabel, setLoadedFileLabel] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('ALL');
  const [applying, setApplying] = useState(false);

  const report = useMemo(() => {
    if (!csvText.trim()) return null;
    return buildCsvDiff(csvText, existingDevices, deviceModels);
  }, [csvText, existingDevices, deviceModels]);

  const previewRows = useMemo<CsvDiffItem[]>(() => {
    if (!report) return [];
    const combined = [...report.added, ...report.modified];
    if (previewFilter === 'ADDED') return report.added;
    if (previewFilter === 'MODIFIED') return report.modified;
    if (previewFilter === 'UNASSIGNED') {
      return combined.filter(
        (item) =>
          isUnassignedDeviceId(item.deviceId) || item.incoming?.status === '미배정'
      );
    }
    return combined;
  }, [report, previewFilter]);

  const unassignedApplyCount = useMemo(() => {
    if (!report) return 0;
    return [...report.added, ...report.modified].filter(
      (item) =>
        isUnassignedDeviceId(item.deviceId) || item.incoming?.status === '미배정'
    ).length;
  }, [report]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFileError(null);
    try {
      const parsed = await readDeviceFileAsCsvText(file);
      setCsvText(parsed.text);
      setLoadedFileLabel(
        parsed.sheetName ? `${file.name} (${parsed.sheetName})` : file.name
      );
      setPreviewFilter('ALL');
    } catch (err) {
      setFileError(
        err instanceof Error ? err.message : '파일을 읽는 중 오류가 발생했습니다.'
      );
    }
  };

  const handleConfirm = async () => {
    if (!report) return;
    const added = report.added
      .map((i) => i.incoming)
      .filter((d): d is DeviceRecord => Boolean(d));
    const modified = report.modified
      .map((i) => i.incoming)
      .filter((d): d is DeviceRecord => Boolean(d));

    if (added.length === 0 && modified.length === 0) return;

    setApplying(true);
    try {
      await onApplyDiff({ added, modified });
      setCsvText('');
      setLoadedFileLabel(null);
      setFileError(null);
      setPreviewFilter('ALL');
      onClose();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                안전한 CSV · 엑셀 일괄 업로드 (Diff 미리보기)
              </h2>
              <p className="text-xs text-slate-500">
                <strong className="font-semibold text-slate-700">관리번호</strong> 기준으로 비교해 신규·변경 건만 안전하게 병합하며,{' '}
                <strong className="font-semibold text-slate-700">배치위치</strong>(교실·교원 배정·학생 예비·교원 예비)를 지원합니다.{' '}
                교원 기기는 관리번호·시리얼번호·IP가 모두 필요하며, 관리번호가 빈 학생 행은{' '}
                <strong className="font-semibold text-slate-700">미배정</strong>으로 자동 등록됩니다.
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
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* File Input + Sample Loader */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50">
                <Upload className="h-4 w-4" />
                엑셀(.xlsx) / CSV 파일 선택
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
                setCsvText(SAMPLE_CSV_TEMPLATE);
                setPreviewFilter('ALL');
              }}
              className="min-h-[40px] rounded-lg border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
            >
              테스트용 샘플 불러오기 (학생·교원·교원예비·전입생 포함)
            </button>
          </div>

          {fileError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {fileError}
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-medium text-slate-700">
                CSV / 엑셀 복사 본문 (직접 붙여넣기 가능 · 표준 헤더: {STANDARD_CSV_HEADER_LINE})
              </label>
              {csvText && (
                <button
                  type="button"
                  onClick={() => {
                    setCsvText('');
                    setLoadedFileLabel(null);
                    setFileError(null);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  입력 지우기
                </button>
              )}
            </div>
            <textarea
              rows={4}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setLoadedFileLabel(null);
              }}
              placeholder={`${STANDARD_CSV_HEADER_LINE}\n20101,김서준,20101@senedu.kr,10.248.170.21,DB-201-01,SMG-2025-20101,○,Galaxy Tab S9 FE,교실 (학생 배정),스마트소프트웨어과,\n,홍길동,teacher@sen.go.kr,10.248.175.11,DB-T-001,SMG-2025-T001,,Galaxy Tab S9 FE,교원 배정,정보컴퓨터과,교원 지급`}
              className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Diff Preview */}
          {report && (
            <div className="space-y-4">
              {/* Detected Headers Verification Bar */}
              {report.detectedColumns && report.detectedColumns.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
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
              )}

              {report.parseErrors.length > 0 && (
                <div className="space-y-1.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <div className="flex items-center gap-1.5 font-bold text-red-900">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                    경고 · 반영 제외된 행 ({report.parseErrors.length}건)
                  </div>
                  <div className="space-y-1 pl-5">
                    {report.parseErrors.map((err, idx) => (
                      <div key={`${err}-${idx}`} className="font-medium text-red-700">
                        • {err}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Diff Summary Bar */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                  <div className="text-xs font-medium text-emerald-800">신규 추가</div>
                  <div className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums">
                    {report.added.length}건
                  </div>
                </div>
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3">
                  <div className="text-xs font-medium text-blue-800">정보 · IP 변경</div>
                  <div className="mt-1 font-mono text-xl font-bold text-blue-700 tabular-nums">
                    {report.modified.length}건
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                  <div className="text-xs font-medium text-amber-800">누락 의심 (유지됨)</div>
                  <div className="mt-1 font-mono text-xl font-bold text-amber-700 tabular-nums">
                    {report.missing.length}건
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs font-medium text-slate-600">변경 없음</div>
                  <div className="mt-1 font-mono text-xl font-bold text-slate-700 tabular-nums">
                    {report.unchangedCount}건
                  </div>
                </div>
              </div>

              {/* Unassigned / Transfer Student Notice */}
              {(report.unassignedCount ?? 0) > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-xs text-indigo-900">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                  <div>
                    <span className="font-semibold">
                      전입생 · 미배정 행 {report.unassignedCount}건 자동 인식:
                    </span>{' '}
                    관리번호가 비어 있는 행은 시트 고유키{' '}
                    <code className="rounded bg-indigo-100 px-1 py-0.5 font-mono text-[11px]">
                      UNASSIGNED-[학번]
                    </code>
                    으로 자동 생성되며, 위치 <strong className="font-semibold">교실</strong> · 상태{' '}
                    <strong className="font-semibold">미배정</strong>(IP·시리얼 빈 값 유지)으로 안전하게 등록됩니다.
                  </div>
                </div>
              )}

              {/* Full Column Matching Verification Table */}
              {report.added.length + report.modified.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900">
                      적용 전 매칭 검증 미리보기 ({report.added.length + report.modified.length}건)
                    </h3>
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          ['ALL', `전체 (${report.added.length + report.modified.length})`],
                          ['ADDED', `신규 (${report.added.length})`],
                          ['MODIFIED', `변경 (${report.modified.length})`],
                          ...(unassignedApplyCount > 0
                            ? ([['UNASSIGNED', `미배정 (${unassignedApplyCount})`]] as const)
                            : []),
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

                  <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2 whitespace-nowrap">구분</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">배치위치</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">학번 (학년·반·번)</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">이름</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">IP</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">관리번호</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">시리얼번호</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">modelId</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">도입연도</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">재학여부</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">기기종류</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">과·소속</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">상태</th>
                          <th className="px-2.5 py-2 whitespace-nowrap">비고</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {previewRows.map((item) => {
                          const d = item.incoming;
                          if (!d) return null;
                          const isUnassigned =
                            isUnassignedDeviceId(d.deviceId) || d.status === '미배정';
                          const gradeClassHint =
                            d.grade && d.classNum
                              ? `${d.grade}-${d.classNum}${d.studentNo ? `-${d.studentNo}` : ''}`
                              : '';
                          const normalizedLoc = normalizeDeviceLocation(d.location);

                          return (
                            <tr
                              key={`${item.kind}-${item.deviceId}`}
                              className={
                                isUnassigned
                                  ? 'bg-indigo-50/30 hover:bg-indigo-50/50'
                                  : item.kind === 'ADDED'
                                  ? 'bg-emerald-50/20 hover:bg-emerald-50/40'
                                  : 'bg-blue-50/20 hover:bg-blue-50/40'
                              }
                            >
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                                    item.kind === 'ADDED'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-blue-100 text-blue-800'
                                  }`}
                                >
                                  {item.kind === 'ADDED' ? '신규' : '변경'}
                                </span>
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold ${getLocationBadgeClass(
                                    normalizedLoc
                                  )}`}
                                >
                                  {getDeviceLocationLabel(normalizedLoc)}
                                </span>
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap tabular-nums">
                                <div className="font-mono font-semibold text-slate-900">
                                  {d.studentId || '-'}
                                </div>
                                {gradeClassHint && (
                                  <div className="font-mono text-[10px] text-slate-400">
                                    {gradeClassHint}
                                  </div>
                                )}
                              </td>
                              <td className="px-2.5 py-2 font-semibold text-slate-900 whitespace-nowrap">
                                {d.studentName || '-'}
                              </td>
                              <td className="px-2.5 py-2 font-mono text-slate-700 whitespace-nowrap tabular-nums">
                                {d.ip || <span className="text-slate-400">-</span>}
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                {isUnassignedDeviceId(d.deviceId) ? (
                                  <div>
                                    <span className="inline-flex items-center rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                                      미배정
                                    </span>
                                    <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                                      {d.deviceId}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="font-mono font-semibold text-slate-900">
                                    {d.deviceId}
                                  </span>
                                )}
                              </td>
                              <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                                {d.serial || <span className="text-slate-400">-</span>}
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                {d.modelId ? (
                                  <span className="inline-flex items-center rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-800">
                                    {d.modelId}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-amber-600">미매칭</span>
                                )}
                              </td>
                              <td className="px-2.5 py-2 font-mono font-semibold text-slate-800 whitespace-nowrap tabular-nums">
                                {d.purchaseYear ?? <span className="text-slate-400">-</span>}
                              </td>
                              <td className="px-2.5 py-2 font-mono font-semibold text-slate-800 whitespace-nowrap">
                                {normalizeEnrollmentStatus(d.enrollmentStatus) || (
                                  <span className="text-slate-400">-</span>
                                )}
                              </td>
                              <td className="px-2.5 py-2 font-medium text-slate-800 whitespace-nowrap">
                                {d.deviceType || <span className="text-slate-400">-</span>}
                              </td>
                              <td
                                className="max-w-[140px] truncate px-2.5 py-2 text-slate-700"
                                title={d.department || undefined}
                              >
                                {d.department || <span className="text-slate-400">-</span>}
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                                    d.status === '정상'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : d.status === '미배정'
                                      ? 'bg-slate-200 text-slate-700'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {d.status}
                                </span>
                              </td>
                              <td
                                className="max-w-[180px] truncate px-2.5 py-2 text-slate-600"
                                title={d.note || undefined}
                              >
                                {d.note || <span className="text-slate-400">-</span>}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Modified Field-by-Field Diff */}
              {report.modified.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold text-slate-800">
                    정보 · IP 변경 상세 ({report.modified.length}건)
                  </h3>
                  <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                    {report.modified.map((item) => (
                      <div key={item.deviceId} className="p-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">
                            {isUnassignedDeviceId(item.deviceId)
                              ? `미배정 (${item.deviceId})`
                              : item.deviceId}
                          </span>
                          {item.incoming && (
                            <span
                              className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${getLocationBadgeClass(
                                item.incoming.location
                              )}`}
                            >
                              {getDeviceLocationLabel(normalizeDeviceLocation(item.incoming.location))}
                            </span>
                          )}
                          {(item.incoming?.studentId || item.incoming?.studentName) && (
                            <span className="font-mono text-[11px] text-slate-500">
                              {[item.incoming.studentId, item.incoming.studentName]
                                .filter(Boolean)
                                .join(' ')}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 space-y-1">
                          {item.changedFields?.map((cf) => (
                            <div key={cf.field} className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-slate-600">{cf.field}:</span>
                              <span className="font-mono text-red-600 line-through">
                                {cf.before || '(비어있음)'}
                              </span>
                              <span className="text-slate-400">→</span>
                              <span className="font-mono font-semibold text-blue-700">
                                {cf.after || '(비어있음)'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Missing Devices Warning (Not Deleted!) */}
              {report.missing.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 text-xs text-amber-900">
                  <span className="font-semibold">
                    누락 의심 {report.missing.length}대:
                  </span>{' '}
                  업로드된 파일에 포함되지 않은 기존 기기는 안전을 위해 자동 삭제되지 않고 현 상태로 유지됩니다.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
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
              !report ||
              (report.added.length === 0 && report.modified.length === 0)
            }
            onClick={handleConfirm}
            className="h-10 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-40"
          >
            {applying
              ? '반영 중...'
              : `신규 ${report?.added.length ?? 0}건 · 변경 ${report?.modified.length ?? 0}건 확정 반영`}
          </button>
        </div>
      </div>
    </div>
  );
}
