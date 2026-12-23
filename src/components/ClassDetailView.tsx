import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BatteryCharging,
  Check,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  Lock,
  Plus,
  Printer,
  Search,
  Wrench,
} from 'lucide-react';
import {
  AuthSession,
  ChargerRecord,
  ClassSummary,
  DeviceRecord,
  IpAnomaly,
  RolePermissionFlags,
} from '../types';
import { formatShortDate } from '../utils/classAggregator';
import { downloadDevicesCsv } from '../utils/csvDiff';
import { downloadDevicesExcel } from '../utils/excelExport';
import { getDisplayDeviceId } from '../utils/gradeClassSort';
import {
  canEditDeviceMasterFields,
  canEditDeviceStatusAndComponents,
  canExportDevices,
} from '../utils/permissions';
import { IpWarningBadges } from './IpWarningBadges';
import { CommonWifiBanner } from './CommonWifiBanner';
import {
  FrequentSymptom,
  SymptomQuickPicker,
  toggleSymptomInText,
} from './SymptomQuickPicker';

interface ClassDetailViewProps {
  session: AuthSession;
  permissions?: RolePermissionFlags;
  classSummary: ClassSummary | null;
  chargers: ChargerRecord[];
  anomalyMap: Map<string, IpAnomaly[]>;
  commonWifiId: string;
  commonWifiPw: string;
  onCopyNetwork: (device: DeviceRecord) => void;
  onCopyCommonWifi: () => void;
  onToggleComponent: (
    device: DeviceRecord,
    key: 'pen' | 'case' | 'charger' | 'handedOut'
  ) => Promise<void>;
  onOpenIpEdit: (device: DeviceRecord) => void;
  onReportIssue: (deviceId: string, symptom: string) => Promise<void>;
  onNotify?: (type: 'success' | 'error', text: string) => void;
}

export function ClassDetailView({
  session,
  permissions,
  classSummary,
  chargers,
  anomalyMap,
  commonWifiId,
  commonWifiPw,
  onCopyNetwork,
  onCopyCommonWifi,
  onToggleComponent,
  onOpenIpEdit,
  onReportIssue,
  onNotify,
}: ClassDetailViewProps) {
  const allowMasterEdit = canEditDeviceMasterFields(session.role, permissions);
  const allowStatusCheck = canEditDeviceStatusAndComponents(session.role, permissions);
  const allowExport = canExportDevices(session.role, permissions);

  const [mode, setMode] = useState<'view' | 'handover'>('view');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Quick issue report modal state
  const [reportTarget, setReportTarget] = useState<DeviceRecord | null>(null);
  const [symptom, setSymptom] = useState('');
  const [reporting, setReporting] = useState(false);

  const devices = classSummary?.devices ?? [];
  const classChargers = useMemo(
    () =>
      classSummary
        ? chargers.filter(
            (c) =>
              c.location === '교실' &&
              c.grade === classSummary.grade &&
              c.classNum === classSummary.classNum
          )
        : [],
    [chargers, classSummary]
  );

  const filteredDevices = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter(
      (d) =>
        d.deviceId.toLowerCase().includes(q) ||
        d.serial.toLowerCase().includes(q) ||
        d.deviceType.toLowerCase().includes(q) ||
        d.studentName.toLowerCase().includes(q) ||
        d.ip.toLowerCase().includes(q) ||
        String(d.studentNo ?? '').includes(q)
    );
  }, [devices, query]);

  const handleCopy = (device: DeviceRecord) => {
    onCopyNetwork(device);
    setCopiedId(device.deviceId);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === device.deviceId ? null : prev));
    }, 1500);
  };

  const handleToggle = async (
    device: DeviceRecord,
    key: 'pen' | 'case' | 'charger' | 'handedOut'
  ) => {
    setBusyId(`${device.deviceId}-${key}`);
    try {
      await onToggleComponent(device, key);
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickSymptom = (chip: FrequentSymptom) => {
    setSymptom((prev) => toggleSymptomInText(prev, chip));
  };

  const handleSubmitIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget || !symptom.trim()) return;
    setReporting(true);
    try {
      await onReportIssue(reportTarget.deviceId, symptom);
      setReportTarget(null);
      setSymptom('');
    } catch {
      // 에러 토스트는 상위 핸들러에서 표시
    } finally {
      setReporting(false);
    }
  };

  if (!classSummary) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <h2 className="text-base font-semibold text-slate-900">
          배정된 학급 정보를 찾을 수 없습니다
        </h2>
        <p className="mt-2 text-sm text-slate-500">
          {session.name} 선생님의 담당 학급({session.grade ?? '-'}학년 {session.classNum ?? '-'}반)에 등록된 디벗이 없습니다. 관리자에게 문의해 주세요.
        </p>
      </div>
    );
  }

  const handedOutCount = devices.filter((d) => d.components.handedOut !== false).length;
  const isTargetClass = classSummary.isTargetClass;
  const effectiveMode = isTargetClass && allowStatusCheck ? mode : 'view';

  const handleExportClassExcel = () => {
    if (!allowExport) return;
    if (filteredDevices.length === 0) {
      onNotify?.('error', '내보낼 기기가 없습니다.');
      return;
    }
    try {
      downloadDevicesExcel(filteredDevices, `${classSummary.grade}학년_${classSummary.classNum}반`);
      onNotify?.('success', `${filteredDevices.length}대 엑셀 파일(.xlsx)이 다운로드되었습니다.`);
    } catch {
      onNotify?.('error', '엑셀 파일 생성에 실패했습니다.');
    }
  };

  const handleExportClassCsv = () => {
    if (!allowExport) return;
    if (filteredDevices.length === 0) {
      onNotify?.('error', '내보낼 기기가 없습니다.');
      return;
    }
    downloadDevicesCsv(filteredDevices);
    onNotify?.('success', `${filteredDevices.length}대 CSV 파일이 다운로드되었습니다.`);
  };

  const handlePrintClass = () => {
    if (!allowExport) return;
    window.print();
  };

  return (
    <div className="space-y-5">
      {!isTargetClass && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-xl border border-slate-300 bg-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-slate-700">
              <AlertCircle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                현재 학급은 2027학년도 디벗 배부 대상 학급이 아닙니다
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {classSummary.hasClassroomPc
                  ? '교실 PC 보유 학급 등 배부 비대상 설정에 따라 조회 전용(Read-Only) 모드로 제공되며, 미점검/IP 경고 집계에서 제외됩니다.'
                  : '관리자 배부 정책 설정에 따라 조회 전용(Read-Only) 모드로 제공되며, 미점검/IP 경고 집계에서 제외됩니다.'}
                {classSummary.classNote ? ` (${classSummary.classNote})` : ''}
              </p>
            </div>
          </div>
          <span className="shrink-0 self-start rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 sm:self-center whitespace-nowrap">
            조회 전용
          </span>
        </div>
      )}

      {/* Class Header & Mode Switch */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 tabular-nums">
              {classSummary.grade}학년 {classSummary.classNum}반 디벗 현황
            </h1>
            <span className="text-xs text-slate-500">
              담임 {session.name} · 총 {classSummary.totalCount}대 · 배부 {handedOutCount}대
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            충전함 점검 상태: <span className="font-medium text-slate-700">{classSummary.chargerStatus}</span>
            {' · '}최근 점검: {formatShortDate(classSummary.lastInspectedAt)}
            {classSummary.ipWarningDevices.length > 0 && (
              <span className="font-semibold text-red-600">
                {' · '}IP 경고 {classSummary.ipWarningDevices.length}대
              </span>
            )}
          </p>
          {classChargers.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {classChargers.map((ch) => (
                <div
                  key={ch.chargerId}
                  className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                  title={ch.note || undefined}
                >
                  <BatteryCharging className="h-3.5 w-3.5 text-slate-600" />
                  <span className="font-mono font-semibold text-slate-800">{ch.chargerId}</span>
                  <span className="font-medium text-slate-700">
                    {ch.manufacturer} {ch.modelName}
                  </span>
                  <span className="text-slate-500 tabular-nums">
                    ({ch.chargerType ? `${ch.chargerType} · ` : ''}
                    {ch.capacity}대{ch.serial ? ` · S/N ${ch.serial}` : ''})
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                      ch.status === '정상'
                        ? 'bg-emerald-100 text-emerald-800'
                        : ch.status === '수리중'
                        ? 'bg-red-100 text-red-700'
                        : ch.status === '미사용'
                        ? 'bg-slate-200 text-slate-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {ch.status}
                  </span>
                  {ch.note && (
                    <span className="text-slate-500">· {ch.note}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto print:hidden">
          {allowExport && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportClassExcel}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                엑셀
              </button>
              <button
                type="button"
                onClick={handleExportClassCsv}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-slate-500" />
                CSV
              </button>
              <button
                type="button"
                onClick={handlePrintClass}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Printer className="h-3.5 w-3.5 text-slate-600" />
                인쇄/PDF
              </button>
            </div>
          )}

          {isTargetClass && allowStatusCheck ? (
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setMode('view')}
                className={`min-h-[38px] rounded-md px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  effectiveMode === 'view'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                기기 · IP 조회
              </button>
              <button
                type="button"
                onClick={() => setMode('handover')}
                className={`min-h-[38px] rounded-md px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  effectiveMode === 'handover'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                배부 · 회수 모드
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-500 whitespace-nowrap">
              <Lock className="h-3.5 w-3.5" />
              {!isTargetClass ? '조회 전용 모드 (수정 불가)' : '상태 체크 잠금 (읽기 전용)'}
            </span>
          )}
        </div>
      </div>

      {/* School-wide Common Wi-Fi Banner */}
      <CommonWifiBanner
        wifiId={commonWifiId}
        wifiPw={commonWifiPw}
        onCopyCommonWifi={onCopyCommonWifi}
      />

      {/* Search Bar */}
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="학생명, 번호, 관리번호(DB-...), 시리얼번호, 기기종류, 무선 IP 검색"
          className="h-11 w-full rounded-xl border border-slate-200 bg-white pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
        />
      </div>

      {/* Device Cards / Rows */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {filteredDevices.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            검색 조건과 일치하는 학생 디벗이 없습니다.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredDevices.map((device) => {
              const anomalies = anomalyMap.get(device.deviceId);
              const isUnassigned = device.status === '미배정';
              const isFaulty = device.status !== '정상' && !isUnassigned;
              const handedOut = device.components.handedOut !== false;
              const enrollNormalized = (device.enrollmentStatus || '').trim().toUpperCase();
              const isEnrolledActive =
                device.enrollmentStatus === '재학' ||
                enrollNormalized === 'O' ||
                device.enrollmentStatus?.trim() === '○' ||
                device.enrollmentStatus?.trim() === '◯';

              return (
                <div
                  key={device.deviceId}
                  className={`flex flex-col gap-3.5 p-4 sm:p-5 ${
                    anomalies?.length
                      ? 'bg-red-50/25'
                      : isFaulty
                      ? 'bg-amber-50/30'
                      : 'bg-white'
                  }`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      {/* 학·반·번 · 학번 · 학생명 · 학적상태 */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                          {device.grade}학년 {device.classNum}반 {device.studentNo ?? '-'}번
                        </span>
                        {device.studentId && (
                          <span className="font-mono text-xs text-slate-400 tabular-nums">
                            ({device.studentId})
                          </span>
                        )}
                        <span className="text-base font-bold text-slate-900">
                          {device.studentName || '미배정'}
                        </span>
                        {device.enrollmentStatus && (
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${
                              isEnrolledActive
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-red-100 text-red-700'
                            }`}
                          >
                            {device.enrollmentStatus}
                          </span>
                        )}
                        {isUnassigned && (
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                            미배정
                          </span>
                        )}
                        {isFaulty && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                            <Wrench className="h-3 w-3" />
                            {device.status}
                          </span>
                        )}
                        <IpWarningBadges anomalies={anomalies} />
                      </div>

                      {/* 관리번호 · 시리얼번호 · 도입연도 · 기기종류 · IP주소 한눈에 보기 */}
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 tabular-nums">
                        <span className="font-mono font-semibold text-slate-800">
                          {getDisplayDeviceId(device.deviceId, '미배정')}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-mono text-slate-500">
                          S/N {device.serial || '-'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-medium text-slate-700">
                          {device.purchaseYear ? `${device.purchaseYear}년형` : '연도 미등록'}{' '}
                          {device.deviceType}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span
                          className={`font-mono font-semibold ${
                            anomalies?.length ? 'text-red-700' : 'text-blue-700'
                          }`}
                        >
                          IP {device.ip || '(미설정)'}
                        </span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy(device)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {copiedId === device.deviceId ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            복사됨
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            IP·공통Wi-Fi 복사
                          </>
                        )}
                      </button>

                      {isTargetClass && (allowMasterEdit || allowStatusCheck) && (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenIpEdit(device)}
                            title={
                              allowMasterEdit
                                ? '무선 IP 및 기기 마스터 정보 수정'
                                : '기기 상태 · 구성품 · 비고 체크 (IP 및 마스터 정보 잠금)'
                            }
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            {allowMasterEdit ? '정보 수정' : '상태·비고 체크'}
                          </button>

                          {allowStatusCheck && (
                            <button
                              type="button"
                              onClick={() => {
                                setReportTarget(device);
                                setSymptom('');
                              }}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              이슈 접수
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Handover / Component Check Strip */}
                  {effectiveMode === 'handover' ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === `${device.deviceId}-handedOut`}
                          onClick={() => handleToggle(device, 'handedOut')}
                          className={`min-h-[44px] rounded-lg border px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
                            handedOut
                              ? 'border-blue-700 bg-blue-700 text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {handedOut ? '배부 완료' : '회수 완료(보관)'}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(
                          [
                            ['pen', '터치펜'],
                            ['case', '키보드&케이스'],
                            ['charger', '충전기'],
                          ] as const
                        ).map(([key, label]) => {
                          const ok = device.components[key];
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={busyId === `${device.deviceId}-${key}`}
                              onClick={() => handleToggle(device, key)}
                              className={`min-h-[44px] rounded-lg border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                                ok
                                  ? 'border-slate-300 bg-slate-50 text-slate-800'
                                  : 'border-red-200 bg-red-50 text-red-700'
                              }`}
                            >
                              {label} {ok ? '있음' : '누락'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        배부: <strong className="font-medium text-slate-700">{handedOut ? '배부됨' : '회수됨'}</strong>
                        {' · '}펜 {device.components.pen ? '정상' : '누락'}
                        {' · '}키보드&amp;케이스 {device.components.case ? '정상' : '누락'}
                        {' · '}충전기 {device.components.charger ? '정상' : '누락'}
                      </span>
                      {device.note && (
                        <span className="text-slate-600">비고: {device.note}</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Report Issue Modal with One-Touch Symptom Chips */}
      {reportTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setReportTarget(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-slate-900">고장 · 이상 이슈 접수</h2>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {reportTarget.grade}학년 {reportTarget.classNum}반 {reportTarget.studentNo}번{' '}
              {reportTarget.studentName} · <span className="font-mono">{reportTarget.deviceId}</span>{' '}
              ({reportTarget.purchaseYear ? `${reportTarget.purchaseYear}년형 ` : ''}
              {reportTarget.deviceType})
            </p>
            <form onSubmit={handleSubmitIssue} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  빈출 증상 원터치 선택 (복수 선택 가능)
                </label>
                <div className="mt-2">
                  <SymptomQuickPicker
                    value={symptom}
                    onToggle={handleQuickSymptom}
                    onSelectOther={() => {
                      document.getElementById('teacher-issue-textarea')?.focus();
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  증상 상세 내용
                </label>
                <textarea
                  id="teacher-issue-textarea"
                  rows={3}
                  required
                  value={symptom}
                  onChange={(e) => setSymptom(e.target.value)}
                  placeholder="위 빈출 증상을 선택하거나 추가 내용을 직접 입력하세요"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReportTarget(null)}
                  className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={reporting || !symptom.trim()}
                  className="h-10 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {reporting ? '접수 중...' : '이슈 접수'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
