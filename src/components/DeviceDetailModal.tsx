import { useState } from 'react';
import { Check, Copy, Edit3, Wifi, X } from 'lucide-react';
import { DeviceRecord, IpAnomaly, RolePermissionFlags, UserRole } from '../types';
import { getDisplayDeviceId, isUnassignedDeviceId } from '../utils/gradeClassSort';
import {
  canEditDeviceMasterFields,
  canEditDeviceStatusAndComponents,
} from '../utils/permissions';
import {
  getDeviceLocationLabel,
  normalizeEnrollmentStatus,
} from '../utils/deviceStatusLocation';
import { IpWarningBadges } from './IpWarningBadges';

interface DeviceDetailModalProps {
  role: UserRole;
  permissions?: RolePermissionFlags;
  device: DeviceRecord | null;
  anomalies?: IpAnomaly[];
  commonWifiId: string;
  commonWifiPw: string;
  onClose: () => void;
  onCopyNetwork: (device: DeviceRecord) => void;
  onOpenIpEdit: (device: DeviceRecord) => void;
}

export function DeviceDetailModal({
  role,
  permissions,
  device,
  anomalies,
  commonWifiId,
  commonWifiPw,
  onClose,
  onCopyNetwork,
  onOpenIpEdit,
}: DeviceDetailModalProps) {
  const [copied, setCopied] = useState(false);
  const allowMasterEdit = canEditDeviceMasterFields(role, permissions);
  const allowStatusCheck = canEditDeviceStatusAndComponents(role, permissions);

  if (!device) return null;

  const handleCopy = () => {
    onCopyNetwork(device);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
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
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-lg font-bold text-slate-900">
                {getDisplayDeviceId(device.deviceId, '미배정')}
              </h2>
              {isUnassignedDeviceId(device.deviceId) && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-500">
                  {device.deviceId}
                </span>
              )}
              <IpWarningBadges anomalies={anomalies} />
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {device.purchaseYear ? `${device.purchaseYear}년형 ` : ''}
              {device.deviceType}
              {device.manufacturer || device.modelName
                ? ` · ${[device.manufacturer, device.brand, device.modelName].filter(Boolean).join(' ')}`
                : ''}{' '}
              · 시리얼번호 <span className="font-mono">{device.serial || '-'}</span>
            </p>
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

        {/* Network Block: Individual IP + School-wide Common Wi-Fi ID/PW */}
        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Wifi className="h-3.5 w-3.5 text-blue-700" />
              무선 네트워크 접속 정보 (개별 IP + 공통 Wi-Fi)
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  복사됨
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  한 번에 복사
                </>
              )}
            </button>
          </div>

          <dl className="mt-3 grid grid-cols-1 gap-2 font-mono text-xs sm:grid-cols-3 tabular-nums">
            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
              <dt className="font-sans text-[11px] text-slate-500">개별 무선 IP</dt>
              <dd className="mt-0.5 font-semibold text-blue-700">
                {device.ip || '(미설정)'}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
              <dt className="font-sans text-[11px] text-slate-500">공통 무선 ID</dt>
              <dd className="mt-0.5 font-semibold text-slate-900">
                {commonWifiId || '(미설정)'}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
              <dt className="font-sans text-[11px] text-slate-500">공통 무선 PW</dt>
              <dd className="mt-0.5 font-semibold text-slate-900">
                {commonWifiPw || '(미설정)'}
              </dd>
            </div>
          </dl>
        </div>

        {/* Device Detail Attributes (Korean Standard Labels) */}
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
          <div>
            <dt className="text-slate-500">학번</dt>
            <dd className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
              {device.studentId
                ? device.studentId
                : device.location === '교실' && device.grade && device.classNum && device.studentNo
                ? `${device.grade}${String(device.classNum).padStart(2, '0')}${String(device.studentNo).padStart(2, '0')}`
                : '-'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">이름</dt>
            <dd className="mt-0.5 font-semibold text-slate-900">
              {device.studentName || '-'}
              {device.email && (
                <div className="mt-0.5 font-mono text-[11px] font-normal text-slate-500">
                  {device.email}
                </div>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">관리번호</dt>
            <dd className="mt-0.5 font-mono font-semibold text-slate-900">
              {getDisplayDeviceId(device.deviceId, '미배정')}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">시리얼번호</dt>
            <dd className="mt-0.5 font-mono font-semibold text-slate-900">
              {device.serial || '-'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">재학여부</dt>
            <dd className="mt-0.5 font-semibold text-slate-900">
              {normalizeEnrollmentStatus(device.enrollmentStatus) || '-'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">기기종류</dt>
            <dd className="mt-0.5 font-semibold text-slate-900">
              {device.deviceModel || device.deviceType || device.model || device.modelName || '-'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">기기 상태 / 위치</dt>
            <dd className="mt-0.5 font-semibold text-slate-900">
              {device.status} · {getDeviceLocationLabel(device.location)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">구성품</dt>
            <dd className="mt-0.5 font-medium text-slate-800">
              펜 {device.components.pen ? '정상' : '누락'} · 키보드&amp;케이스{' '}
              {device.components.case ? '정상' : '누락'} · 충전기{' '}
              {device.components.charger ? '정상' : '누락'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">과 (학과)</dt>
            <dd className="mt-0.5 font-medium text-slate-800">{device.department || '-'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">비고</dt>
            <dd className="mt-0.5 text-slate-800">{device.note || '-'}</dd>
          </div>
        </dl>

        <div className="mt-6 flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
          {(allowMasterEdit || allowStatusCheck) && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenIpEdit(device);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="h-3.5 w-3.5" />
              {allowMasterEdit ? 'IP · 기기 정보 수정' : '상태 · 구성품 · 비고 체크'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
