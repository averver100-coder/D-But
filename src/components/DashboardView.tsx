import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Edit3,
  Package,
  Wrench,
} from 'lucide-react';
import {
  AppDataSnapshot,
  ClassSummary,
  DeviceRecord,
  DistributionMode,
  IpAnomaly,
  RolePermissionFlags,
  UserRole,
} from '../types';
import { formatShortDate } from '../utils/classAggregator';
import { compareGradeClass } from '../utils/gradeClassSort';
import { isDeviceInTargetScope } from '../utils/ipValidation';
import {
  canEditDeviceMasterFields,
  canEditDeviceStatusAndComponents,
  canSwapDevice,
} from '../utils/permissions';
import {
  isFaultyOrRepairStatus,
  isStudentSpareDevice,
} from '../utils/deviceStatusLocation';
import { DeviceFilterMode } from './DevicesView';
import { IpWarningBadges } from './IpWarningBadges';

interface DashboardViewProps {
  role: UserRole;
  permissions?: RolePermissionFlags;
  data: AppDataSnapshot;
  classSummaries: ClassSummary[];
  anomalyMap: Map<string, IpAnomaly[]>;
  onGoInspectClass: (grade: number, classNum: number) => void;
  onGoIssues: () => void;
  onGoDevicesWithFilter: (filter: DeviceFilterMode, query?: string) => void;
  onOpenSwapModal: (device: DeviceRecord) => void;
  onOpenIpEdit: (device: DeviceRecord) => void;
}

function getDistributionModeLabel(mode: DistributionMode): string {
  if (mode === 'FRESHMAN_ONLY') return '1학년 신입생만 배부 (FRESHMAN_ONLY)';
  if (mode === 'SELECTED_CLASSES') return '선택 학급만 배부 (SELECTED_CLASSES)';
  return '전체 학년·반 배부 (ALL)';
}

export function DashboardView({
  role,
  permissions,
  data,
  classSummaries,
  anomalyMap,
  onGoInspectClass,
  onGoIssues,
  onGoDevicesWithFilter,
  onOpenSwapModal,
  onOpenIpEdit,
}: DashboardViewProps) {
  const [showNonTargetClasses, setShowNonTargetClasses] = useState(false);
  const allowMasterEdit = canEditDeviceMasterFields(role, permissions);
  const allowStatusCheck = canEditDeviceStatusAndComponents(role, permissions);
  const allowSwap = canSwapDevice(role);

  const distributionMode: DistributionMode = data.config?.DISTRIBUTION_MODE || 'ALL';
  const safeClassSettings = data.classSettings ?? [];
  const targetClasses = classSummaries.filter((c) => c.isTargetClass);
  const nonTargetClasses = classSummaries
    .filter((c) => !c.isTargetClass)
    .sort(compareGradeClass);

  const exceptionClasses = targetClasses.filter((c) => c.hasException);
  const normalClasses = targetClasses
    .filter((c) => !c.hasException)
    .sort(compareGradeClass);

  const targetClassroomDevices = data.devices.filter(
    (d) =>
      d.location === '교실' &&
      isDeviceInTargetScope(d, safeClassSettings, distributionMode)
  );
  const targetScopeDeviceIds = new Set(
    data.devices
      .filter((d) => isDeviceInTargetScope(d, safeClassSettings, distributionMode))
      .map((d) => d.deviceId)
  );
  const spareDevices = data.devices.filter(isStudentSpareDevice);
  const inspectedIds = new Set(data.inspections.map((i) => i.deviceId));
  const inspectedClassroomCount = targetClassroomDevices.filter((d) =>
    inspectedIds.has(d.deviceId)
  ).length;
  const inspectionPct =
    targetClassroomDevices.length > 0
      ? Math.round((inspectedClassroomCount / targetClassroomDevices.length) * 100)
      : 0;

  const openIssues = data.issues.filter(
    (i) => i.status !== '완료' && targetScopeDeviceIds.has(i.deviceId)
  );
  const ipWarningDevices = data.devices.filter(
    (d) => targetScopeDeviceIds.has(d.deviceId) && anomalyMap.has(d.deviceId)
  );
  const faultyDevices = targetClassroomDevices.filter((d) =>
    isFaultyOrRepairStatus(d.status)
  );

  return (
    <div className="space-y-8">
      {/* Slim Exception-First KPI Strip (single flat elevation, no nested cards) */}
      <section aria-label="핵심 지표 요약" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            적용 배부 정책:{' '}
            <strong className="font-semibold text-slate-800">
              {getDistributionModeLabel(distributionMode)}
            </strong>
          </span>
          <span className="font-mono tabular-nums">
            집계 기준: 배부 대상 {targetClasses.length}/{classSummaries.length}학급 ({targetClassroomDevices.length}대)
          </span>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 sm:grid-cols-4 sm:divide-y-0">
            <button
              type="button"
              onClick={() => onGoDevicesWithFilter('ip-warning')}
              className="flex flex-col items-start px-5 py-4 text-left transition-colors hover:bg-slate-50"
            >
              <span className="text-xs font-medium text-slate-500">IP 이상 경고</span>
              <span
                className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
                  ipWarningDevices.length > 0 ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {ipWarningDevices.length}
                <span className="ml-1 font-sans text-xs font-normal text-slate-500">대</span>
              </span>
            </button>

            <button
              type="button"
              onClick={onGoIssues}
              className="flex flex-col items-start px-5 py-4 text-left transition-colors hover:bg-slate-50"
            >
              <span className="text-xs font-medium text-slate-500">미해결 이슈</span>
              <span
                className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
                  openIssues.length > 0 ? 'text-amber-600' : 'text-slate-900'
                }`}
              >
                {openIssues.length}
                <span className="ml-1 font-sans text-xs font-normal text-slate-500">건</span>
              </span>
            </button>

            <div className="flex flex-col items-start px-5 py-4">
              <span className="text-xs font-medium text-slate-500">조치 필요 학급</span>
              <span
                className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
                  exceptionClasses.length > 0 ? 'text-amber-600' : 'text-slate-900'
                }`}
              >
                {exceptionClasses.length}
                <span className="ml-1 font-sans text-xs font-normal text-slate-500">
                  / {targetClasses.length}학급
                </span>
              </span>
            </div>

            <div className="flex flex-col items-start px-5 py-4">
              <div className="flex w-full items-center justify-between text-xs">
                <span className="font-medium text-slate-500">전체 점검률</span>
                <span className="font-mono font-semibold text-slate-700 tabular-nums">
                  {inspectedClassroomCount}/{targetClassroomDevices.length} ({inspectionPct}%)
                </span>
              </div>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-slate-900 transition-all duration-300"
                  style={{ width: `${inspectionPct}%` }}
                />
              </div>
              <span className="mt-2 text-xs text-slate-500">
                학생 예비 {spareDevices.length}대 대기
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Immediate Exception Queue: IP Anomalies & Faulty Devices */}
      {(ipWarningDevices.length > 0 || faultyDevices.length > 0) && (
        <section aria-label="즉시 조치 대상 기기" className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">즉시 조치 필요 기기</h2>
              <p className="text-xs text-slate-500">
                {allowMasterEdit
                  ? 'IP 중복·미설정·형식 오류 및 고장 기기를 바로 수정하거나 예비 기기로 승계 교체할 수 있습니다.'
                  : 'IP 이상 및 고장 기기의 상태와 비고를 체크해 최고관리자에게 보고할 수 있습니다.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onGoDevicesWithFilter('all')}
              className="text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              전체 기기 보기 →
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-red-200 bg-white">
            <div className="divide-y divide-slate-100">
              {/* IP warning devices */}
              {ipWarningDevices.map((device) => (
                <div
                  key={`ip-${device.deviceId}`}
                  className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900">
                        {device.deviceId}
                      </span>
                      <span className="text-xs font-medium text-slate-700">
                        {device.grade && device.classNum
                          ? `${device.grade}학년 ${device.classNum}반 ${device.studentNo ?? '-'}번 ${device.studentName}`
                          : device.location}
                      </span>
                      <IpWarningBadges anomalies={anomalyMap.get(device.deviceId)} />
                    </div>
                    <p className="text-xs text-slate-500 tabular-nums">
                      <span className="font-mono font-semibold text-red-700">
                        IP {device.ip || '(미설정)'}
                      </span>
                      {' · '}
                      {device.purchaseYear ? `${device.purchaseYear}년형 ` : ''}
                      {device.deviceType}
                      {' · '}
                      <span className="font-mono">S/N {device.serial}</span>
                    </p>
                  </div>

                  {(allowMasterEdit || allowStatusCheck) && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenIpEdit(device)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {allowMasterEdit ? 'IP 수정' : '상태·비고 체크'}
                      </button>
                    </div>
                  )}
                </div>
              ))}

              {/* Faulty / Broken devices eligible for 1-click swap */}
              {faultyDevices.map((device) => (
                <div
                  key={`faulty-${device.deviceId}`}
                  className="flex flex-col gap-3 bg-amber-50/40 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900">
                        {device.deviceId}
                      </span>
                      <span className="text-xs font-medium text-slate-700 tabular-nums">
                        {device.grade}학년 {device.classNum}반 {device.studentNo}번 {device.studentName}
                      </span>
                      <span className="text-xs text-slate-500">
                        {device.purchaseYear ? `${device.purchaseYear}년형 ` : ''}
                        {device.deviceType}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 whitespace-nowrap">
                        <Wrench className="h-3 w-3" />
                        {device.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {device.note || '고장 기기 — 예비 기기 교체 및 IP 승계 가능'}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {allowSwap ? (
                      <button
                        type="button"
                        onClick={() => onOpenSwapModal(device)}
                        disabled={spareDevices.length === 0}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                        예비 기기 승계 교체
                      </button>
                    ) : allowMasterEdit || allowStatusCheck ? (
                      <button
                        type="button"
                        onClick={() => onOpenIpEdit(device)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {allowMasterEdit ? '정보 수정' : '상태·비고 체크'}
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Priority 1: Exception Classes */}
      <section aria-label="조치 필요 학급" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            조치 필요 학급{' '}
            <span className="ml-1 font-mono text-sm font-semibold text-amber-700 tabular-nums">
              {exceptionClasses.length}
            </span>
          </h2>
          <span className="text-xs text-slate-500">
            IP 경고 · 미해결 이슈 · 미점검 순으로 우선 정렬
          </span>
        </div>

        {exceptionClasses.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm text-slate-600">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <span>현재 모든 학급이 점검 완료 및 정상 운영 상태입니다.</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {exceptionClasses.map((cls) => {
              const hasCritical =
                cls.ipWarningDevices.length > 0 ||
                cls.openIssues.length > 0 ||
                cls.faultyDevices.length > 0;
              const uninspectedCount = Math.max(0, cls.totalCount - cls.inspectedCount);
              const pct =
                cls.totalCount > 0
                  ? Math.round((cls.inspectedCount / cls.totalCount) * 100)
                  : 0;

              return (
                <div
                  key={cls.key}
                  className={`flex flex-col justify-between rounded-xl border p-5 transition-colors ${
                    hasCritical
                      ? 'border-red-200 bg-red-50/25'
                      : 'border-amber-200 bg-amber-50/25'
                  }`}
                >
                  <div>
                    {/* Single crisp class heading — no redundant sub-labels */}
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-2">
                        <h3 className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                          {cls.grade}학년 {cls.classNum}반
                        </h3>
                        <span className="text-xs text-slate-500">{cls.teacherName}</span>
                      </div>
                      <span className="font-mono text-xs font-medium text-slate-600 tabular-nums">
                        {cls.inspectedCount}/{cls.totalCount}대
                      </span>
                    </div>

                    {/* Slim progress bar */}
                    <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-slate-200/80">
                      <div
                        className={`h-full rounded-full ${
                          hasCritical ? 'bg-red-600' : 'bg-amber-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    {/* Explicit exception reasons */}
                    <div className="mt-4 space-y-1.5 text-xs">
                      {cls.ipWarningDevices.length > 0 && (
                        <div className="flex items-center gap-1.5 font-semibold text-red-700">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            IP 경고 {cls.ipWarningDevices.length}대 (
                            {Array.from(
                              new Set(
                                cls.ipWarningDevices.flatMap((w) =>
                                  w.anomalies.map((a) => a.label)
                                )
                              )
                            ).join(', ')}
                            )
                          </span>
                        </div>
                      )}
                      {cls.openIssues.length > 0 && (
                        <div className="flex items-center gap-1.5 font-semibold text-red-700">
                          <Wrench className="h-3.5 w-3.5 shrink-0" />
                          <span>미해결 이슈 {cls.openIssues.length}건</span>
                        </div>
                      )}
                      {cls.chargerStatus !== '정상' && cls.chargerStatus !== '미점검' && (
                        <div className="flex items-center gap-1.5 font-medium text-amber-800">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>충전함 상태: {cls.chargerStatus}</span>
                        </div>
                      )}
                      {uninspectedCount > 0 && (
                        <div className="flex items-center gap-1.5 font-medium text-amber-800">
                          <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />
                          <span>미점검 기기 {uninspectedCount}대</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-slate-200/70 pt-3.5">
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      최근 {formatShortDate(cls.lastInspectedAt)}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onGoDevicesWithFilter('all', `${cls.grade}-${cls.classNum}`)}
                        className="min-h-[36px] rounded-lg px-2.5 text-xs font-medium text-slate-600 hover:bg-white/80 hover:text-slate-900 whitespace-nowrap"
                      >
                        기기 목록
                      </button>
                      <button
                        type="button"
                        onClick={() => onGoInspectClass(cls.grade, cls.classNum)}
                        className="min-h-[36px] rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        반별 점검
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Priority 2: Normal Classes (Calm White / Slate Tone) */}
      <section aria-label="정상 운영 학급" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            정상 운영 학급{' '}
            <span className="ml-1 font-mono text-sm font-normal text-slate-500 tabular-nums">
              {normalClasses.length}
            </span>
          </h2>
          <span className="text-xs text-slate-500">이상 없음 · 점검 완료</span>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {normalClasses.length === 0 ? (
            <div className="px-5 py-5 text-sm text-slate-500">
              {targetClasses.length === 0
                ? '현재 배부 대상 학급이 없습니다.'
                : '모든 배부 대상 학급이 상단 조치 필요 목록에 있습니다.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {normalClasses.map((cls) => (
                <div
                  key={cls.key}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70"
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="font-semibold text-slate-900 tabular-nums">
                      {cls.grade}학년 {cls.classNum}반
                    </span>
                    <span className="text-xs text-slate-500">{cls.teacherName}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono text-xs text-slate-600 tabular-nums">
                      {cls.totalCount}대 정상
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-xs text-slate-500">
                      충전함 {cls.chargerStatus}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="hidden font-mono text-xs text-slate-400 tabular-nums sm:inline">
                      {formatShortDate(cls.lastInspectedAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onGoInspectClass(cls.grade, cls.classNum)}
                      className="min-h-[36px] rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      재점검
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Spare Devices Pool */}
      <section aria-label="학생 예비 기기" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            학생 예비 기기{' '}
            <span className="ml-1 font-mono text-sm font-normal text-slate-500 tabular-nums">
              {spareDevices.length}대
            </span>
          </h2>
          <button
            type="button"
            onClick={() => onGoDevicesWithFilter('student-spare')}
            className="text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            보관함 상세 보기 →
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {spareDevices.length === 0 ? (
            <div className="col-span-full rounded-xl border border-slate-200 bg-white px-5 py-5 text-sm text-slate-500">
              현재 즉시 교체 가능한 학생 예비 기기가 없습니다.
            </div>
          ) : (
            spareDevices.map((spare) => (
              <div
                key={spare.deviceId}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                    <Package className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900">
                        {spare.deviceId}
                      </span>
                      <span className="text-xs font-medium text-slate-700">
                        {spare.purchaseYear ? `${spare.purchaseYear}년형 ` : ''}
                        {spare.deviceType}
                      </span>
                      <span className="font-mono text-xs text-slate-500">{spare.serial}</span>
                    </div>
                    <p className="truncate text-xs text-slate-500">
                      {spare.note || '승계 교체 대기 중'}
                    </p>
                  </div>
                </div>
                <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">
                  교체 가능
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Collapsed Gray Section: Non-Target Classes */}
      {nonTargetClasses.length > 0 && (
        <section aria-label="미배부 학급" className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100/80">
          <button
            type="button"
            aria-expanded={showNonTargetClasses}
            onClick={() => setShowNonTargetClasses((prev) => !prev)}
            className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-slate-100"
          >
            <div className="flex flex-wrap items-center gap-2">
              {showNonTargetClasses ? (
                <ChevronDown className="h-4 w-4 text-slate-500" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-500" />
              )}
              <span className="text-sm font-semibold text-slate-700">
                미배부 학급 (배부 비대상)
              </span>
              <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-xs font-semibold text-slate-600 tabular-nums">
                {nonTargetClasses.length}학급
              </span>
            </div>
            <span className="text-xs text-slate-500">
              미점검·IP 경고 집계에서 제외됨
            </span>
          </button>

          {showNonTargetClasses && (
            <div className="divide-y divide-slate-200/80 border-t border-slate-200 bg-slate-50">
              {nonTargetClasses.map((cls) => (
                <div
                  key={cls.key}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm text-slate-600"
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-semibold text-slate-700 tabular-nums">
                      {cls.grade}학년 {cls.classNum}반
                    </span>
                    <span className="text-xs text-slate-500">{cls.teacherName}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-xs text-slate-500">
                      {cls.hasClassroomPc ? '교실 PC 보유' : '교실 PC 없음'}
                    </span>
                    {cls.classNote && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-xs text-slate-500">{cls.classNote}</span>
                      </>
                    )}
                  </div>
                  <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-500 whitespace-nowrap">
                    배부 비대상 ({cls.totalCount}대 등록)
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
