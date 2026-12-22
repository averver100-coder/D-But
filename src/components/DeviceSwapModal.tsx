import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowRightLeft, X } from 'lucide-react';
import { DeviceRecord } from '../types';

interface DeviceSwapModalProps {
  sourceDevice: DeviceRecord | null;
  spareDevices: DeviceRecord[];
  commonWifiId: string;
  onClose: () => void;
  onConfirmSwap: (params: {
    sourceDeviceId: string;
    spareDeviceId: string;
    reason: string;
  }) => Promise<void>;
}

export function DeviceSwapModal({
  sourceDevice,
  spareDevices,
  commonWifiId,
  onClose,
  onConfirmSwap,
}: DeviceSwapModalProps) {
  const [spareId, setSpareId] = useState('');
  const [reason, setReason] = useState('고장 기기 예비 교체');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (sourceDevice) {
      // Prefer spare matching the same deviceType if available
      const sameType = spareDevices.find((s) => s.deviceType === sourceDevice.deviceType);
      setSpareId(sameType?.deviceId ?? spareDevices[0]?.deviceId ?? '');
      setReason(sourceDevice.note || '고장 기기 예비 교체');
    }
  }, [sourceDevice, spareDevices]);

  if (!sourceDevice) return null;

  const selectedSpare = spareDevices.find((s) => s.deviceId === spareId) ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spareId) return;
    setSubmitting(true);
    try {
      await onConfirmSwap({
        sourceDeviceId: sourceDevice.deviceId,
        spareDeviceId: spareId,
        reason: reason.trim() || '고장 기기 예비 교체',
      });
      onClose();
    } catch {
      // 에러 토스트는 상위 핸들러에서 표시되며 모달은 유지
    } finally {
      setSubmitting(false);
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
        className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
              <ArrowRightLeft className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                기기 교체 · 학생 배정·IP 원클릭 승계
              </h2>
              <p className="text-xs text-slate-500">
                학생 명렬과 무선 IP를 예비 기기로 승계하고 기존 기기는 수리 위치로 자동 전환합니다.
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

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {/* Source Device Summary */}
          <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-amber-900">기존 기기 (→ 수리 위치로 자동 전환)</span>
              <span className="font-mono font-bold text-slate-900">{sourceDevice.deviceId}</span>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-y-1 text-slate-700 sm:grid-cols-2 tabular-nums">
              <div>
                학생: <strong>{sourceDevice.grade}학년 {sourceDevice.classNum}반 {sourceDevice.studentNo ?? '-'}번 {sourceDevice.studentName}</strong>
              </div>
              <div className="font-mono">IP: {sourceDevice.ip || '(미설정)'}</div>
              <div>
                기종: {sourceDevice.purchaseYear ? `${sourceDevice.purchaseYear}년형` : '-'} · {sourceDevice.deviceType}
              </div>
              <div className="font-mono text-slate-500">S/N: {sourceDevice.serial}</div>
            </div>
          </div>

          <div className="flex justify-center">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
              <ArrowDown className="h-4 w-4" />
              학년·반·번호·학생명·무선 IP 일괄 승계
            </div>
          </div>

          {/* Target Spare Device Selector */}
          <div>
            <label className="block text-xs font-medium text-slate-700">
              교체할 예비 기기 선택 (보관 중 {spareDevices.length}대)
            </label>
            {spareDevices.length === 0 ? (
              <p className="mt-1.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                현재 보관 중인 예비 기기가 없어 교체를 진행할 수 없습니다.
              </p>
            ) : (
              <select
                required
                value={spareId}
                onChange={(e) => setSpareId(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {spareDevices.map((sp) => (
                  <option key={sp.deviceId} value={sp.deviceId}>
                    {sp.deviceId} · {sp.purchaseYear ? `${sp.purchaseYear}년형 ` : ''}{sp.deviceType} ({sp.serial})
                  </option>
                ))}
              </select>
            )}
          </div>

          {selectedSpare && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
              <div className="font-semibold text-slate-900">
                승계 후 <span className="font-mono">{selectedSpare.deviceId}</span> ({selectedSpare.purchaseYear ? `${selectedSpare.purchaseYear}년형 ` : ''}{selectedSpare.deviceType}) 적용 결과
              </div>
              <p className="mt-1 font-mono tabular-nums">
                {sourceDevice.grade}학년 {sourceDevice.classNum}반 {sourceDevice.studentNo ?? '-'}번{' '}
                {sourceDevice.studentName} · IP {sourceDevice.ip || '(미설정)'} · 공통 Wi-Fi({commonWifiId || '미설정'})
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700">교체 사유 (감사로그 기록)</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="예: 액정 불량으로 예비 기기 교체"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedSpare}
              className="h-10 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {submitting ? '승계 처리 중...' : '원클릭 승계 교체 확정'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
