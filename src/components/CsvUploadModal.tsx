import React, { useMemo, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, Upload, X } from 'lucide-react';
import { DeviceRecord } from '../types';
import {
  buildCsvDiff,
  SAMPLE_CSV_TEMPLATE,
  STANDARD_CSV_HEADER_LINE,
} from '../utils/csvDiff';

interface CsvUploadModalProps {
  open: boolean;
  existingDevices: DeviceRecord[];
  onClose: () => void;
  onApplyDiff: (params: { added: DeviceRecord[]; modified: DeviceRecord[] }) => Promise<void>;
}

export function CsvUploadModal({
  open,
  existingDevices,
  onClose,
  onApplyDiff,
}: CsvUploadModalProps) {
  const [csvText, setCsvText] = useState('');
  const [applying, setApplying] = useState(false);

  const report = useMemo(() => {
    if (!csvText.trim()) return null;
    return buildCsvDiff(csvText, existingDevices);
  }, [csvText, existingDevices]);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
    };
    reader.readAsText(file, 'utf-8');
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
      onClose();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                안전한 CSV 일괄 업로드 (Diff 미리보기)
              </h2>
              <p className="text-xs text-slate-500">
                시트를 통째로 덮어쓰지 않고 <strong className="font-semibold text-slate-700">관리번호</strong> 기준으로 비교해 신규·변경 건만 안전하게 병합합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* File Input + Sample Loader */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50">
              <Upload className="h-4 w-4" />
              CSV 파일 선택
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => setCsvText(SAMPLE_CSV_TEMPLATE)}
              className="min-h-[40px] rounded-lg border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
            >
              테스트용 샘플 CSV 불러오기 (IP 경고 일괄 수정 + 신규 1대)
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              CSV 본문 (직접 붙여넣기 가능 · 표준 순서: {STANDARD_CSV_HEADER_LINE})
            </label>
            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={`${STANDARD_CSV_HEADER_LINE}\n10203,정하윤,10.101.12.13,DB-102-03,SMG-2026-10203,재학,웨일북,누락 IP 보완 반영`}
              className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Diff Preview */}
          {report && (
            <div className="space-y-4">
              {report.parseErrors.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  {report.parseErrors.map((err) => (
                    <div key={err} className="flex items-center gap-1.5 font-medium">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      {err}
                    </div>
                  ))}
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

              {/* Modified Field-by-Field Diff */}
              {report.modified.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold text-slate-800">
                    정보 · IP 변경 상세 ({report.modified.length}건)
                  </h3>
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {report.modified.map((item) => (
                      <div key={item.deviceId} className="p-3 text-xs">
                        <div className="font-mono font-bold text-slate-900">{item.deviceId}</div>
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

              {/* Added Devices */}
              {report.added.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold text-slate-800">
                    신규 추가 기기 ({report.added.length}건)
                  </h3>
                  <div className="divide-y divide-slate-100 rounded-lg border border-emerald-200 bg-emerald-50/20">
                    {report.added.map((item) => (
                      <div
                        key={item.deviceId}
                        className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs"
                      >
                        <span className="font-mono font-bold text-slate-900">
                          {item.deviceId}
                        </span>
                        <span className="text-slate-700">
                          학번 {item.incoming?.studentId || '-'} ·{' '}
                          {item.incoming?.studentName || '-'} · {item.incoming?.deviceType} · IP{' '}
                          {item.incoming?.ip || '(미설정)'}
                          {item.incoming?.serial ? ` · 시리얼번호 ${item.incoming.serial}` : ''}
                        </span>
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
                  업로드된 CSV에 포함되지 않은 기존 기기는 안전을 위해 자동 삭제되지 않고 현 상태로 유지됩니다.
                </div>
              )}
            </div>
          )}
        </div>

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
