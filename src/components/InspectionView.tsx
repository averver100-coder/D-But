import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  BatteryCharging,
  Check,
  CheckCheck,
  Copy,
  Edit3,
  Lock,
  QrCode,
  Save,
} from 'lucide-react';
import {
  ChargerRecord,
  ChargerStatus,
  ClassSummary,
  DeviceComponents,
  DeviceRecord,
  DeviceStatus,
  InspectionRecord,
  IpAnomaly,
  RolePermissionFlags,
  UserRole,
} from '../types';
import { IpWarningBadges } from './IpWarningBadges';
import { CommonWifiBanner } from './CommonWifiBanner';
import { ChargerOverviewPanel } from './ChargerOverviewPanel';
import { compareGradeClass, getDisplayDeviceId } from '../utils/gradeClassSort';
import { normalizeEnrollmentStatus } from '../utils/deviceStatusLocation';
import {
  canEditDeviceMasterFields,
  canEditDeviceStatusAndComponents,
  canSwapDevice,
} from '../utils/permissions';
import {
  FrequentSymptom,
  hasSymptomInText,
  SymptomQuickPicker,
  toggleSymptomInText,
} from './SymptomQuickPicker';

interface InspectionDraft {
  deviceStatus: DeviceStatus;
  components: DeviceComponents;
  memo: string;
}

interface InspectionViewProps {
  role: UserRole;
  permissions?: RolePermissionFlags;
  classSummaries: ClassSummary[];
  chargers: ChargerRecord[];
  inspections: InspectionRecord[];
  initialClassKey: string | null;
  anomalyMap: Map<string, IpAnomaly[]>;
  commonWifiId: string;
  commonWifiPw: string;
  spareCount: number;
  onSaveInspection: (params: {
    grade: number;
    classNum: number;
    chargerStatus: ChargerStatus;
    items: {
      deviceId: string;
      deviceStatus: DeviceStatus;
      components: DeviceComponents;
      memo: string;
    }[];
  }) => Promise<void>;
  onQuickSaveChargerStatus: (params: {
    classSummary: ClassSummary;
    chargerStatus: ChargerStatus;
    note: string;
    linkedCharger?: ChargerRecord;
  }) => Promise<void>;
  onCopyNetwork: (device: DeviceRecord) => void;
  onCopyCommonWifi: () => void;
  onOpenIpEdit: (device: DeviceRecord) => void;
  onOpenSwapModal: (device: DeviceRecord) => void;
}

const DEVICE_STATUSES: DeviceStatus[] = [
  '정상',
  '수리 대기',
  '수리 중',
  '고장/파손',
  '분실',
];
const CHARGER_STATUSES: ChargerStatus[] = ['정상', '일부불량', '점검필요'];
const HARDWARE_FAULT_SYMPTOMS: FrequentSymptom[] = [
  '액정 불량',
  '충전 불량',
  '배터리 광탈',
  '전원 불량',
];

export function InspectionView({
  role,
  permissions,
  classSummaries,
  chargers,
  inspections,
  initialClassKey,
  anomalyMap,
  commonWifiId,
  commonWifiPw,
  spareCount,
  onSaveInspection,
  onQuickSaveChargerStatus,
  onCopyNetwork,
  onCopyCommonWifi,
  onOpenIpEdit,
  onOpenSwapModal,
}: InspectionViewProps) {
  const allowMasterEdit = canEditDeviceMasterFields(role, permissions);
  const allowStatusCheck = canEditDeviceStatusAndComponents(role, permissions);
  const allowSwap = canSwapDevice(role);
  const targetClassSummaries = useMemo(
    () =>
      classSummaries
        .filter((c) => c.isTargetClass)
        .sort(compareGradeClass),
    [classSummaries]
  );

  const [subTab, setSubTab] = useState<'class' | 'chargers'>('class');
  const [selectedKey, setSelectedKey] = useState<string>(
    initialClassKey || targetClassSummaries[0]?.key || ''
  );
  const [gradeFilter, setGradeFilter] = useState<'ALL' | number>('ALL');
  const [chargerStatus, setChargerStatus] = useState<ChargerStatus>('정상');
  const [drafts, setDrafts] = useState<Record<string, InspectionDraft>>({});
  const [qrQuery, setQrQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const availableGrades = useMemo(
    () =>
      Array.from(new Set(targetClassSummaries.map((c) => c.grade))).sort(
        (a, b) => a - b
      ),
    [targetClassSummaries]
  );

  useEffect(() => {
    if (gradeFilter !== 'ALL' && !availableGrades.includes(gradeFilter)) {
      setGradeFilter('ALL');
    }
  }, [gradeFilter, availableGrades]);

  useEffect(() => {
    if (initialClassKey) {
      const target = targetClassSummaries.find((c) => c.key === initialClassKey);
      if (target) {
        setSelectedKey(target.key);
        setGradeFilter((prev) =>
          prev === 'ALL' || prev === target.grade ? prev : target.grade
        );
      }
    }
  }, [initialClassKey, targetClassSummaries]);

  const visibleClassSummaries = useMemo(
    () =>
      gradeFilter === 'ALL'
        ? targetClassSummaries
        : targetClassSummaries.filter((c) => c.grade === gradeFilter),
    [targetClassSummaries, gradeFilter]
  );

  const groupedVisibleClasses = useMemo(() => {
    const map = new Map<number, ClassSummary[]>();
    for (const cls of visibleClassSummaries) {
      const list = map.get(cls.grade);
      if (list) {
        list.push(cls);
      } else {
        map.set(cls.grade, [cls]);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([grade, items]) => ({ grade, items }));
  }, [visibleClassSummaries]);

  const handleSelectGradeFilter = (nextGrade: 'ALL' | number) => {
    setGradeFilter(nextGrade);
    if (nextGrade !== 'ALL') {
      const selectedStillVisible = targetClassSummaries.some(
        (c) => c.key === selectedKey && c.grade === nextGrade
      );
      if (!selectedStillVisible) {
        const firstInGrade = targetClassSummaries.find((c) => c.grade === nextGrade);
        if (firstInGrade) setSelectedKey(firstInGrade.key);
      }
    }
  };

  const currentClass = useMemo(
    () =>
      targetClassSummaries.find((c) => c.key === selectedKey) ??
      visibleClassSummaries[0] ??
      targetClassSummaries[0] ??
      null,
    [targetClassSummaries, visibleClassSummaries, selectedKey]
  );

  const classChargers = useMemo(
    () =>
      currentClass
        ? chargers.filter(
            (c) =>
              c.location === '교실' &&
              c.grade === currentClass.grade &&
              c.classNum === currentClass.classNum
          )
        : [],
    [chargers, currentClass]
  );

  // Sync drafts whenever selected class or its devices update
  useEffect(() => {
    if (!currentClass) return;
    setChargerStatus(
      currentClass.chargerStatus === '미점검' ? '정상' : currentClass.chargerStatus
    );
    const nextDrafts: Record<string, InspectionDraft> = {};
    for (const d of currentClass.devices) {
      nextDrafts[d.deviceId] = {
        deviceStatus: d.status,
        components: { ...d.components },
        memo: d.note || '',
      };
    }
    setDrafts(nextDrafts);
  }, [currentClass]);

  const filteredDevices = useMemo(() => {
    if (!currentClass) return [];
    const q = qrQuery.trim().toLowerCase();
    if (!q) return currentClass.devices;
    return currentClass.devices.filter(
      (d) =>
        d.deviceId.toLowerCase().includes(q) ||
        d.serial.toLowerCase().includes(q) ||
        d.deviceType.toLowerCase().includes(q) ||
        d.studentName.toLowerCase().includes(q) ||
        d.ip.toLowerCase().includes(q)
    );
  }, [currentClass, qrQuery]);

  const updateDraft = (deviceId: string, patch: Partial<InspectionDraft>) => {
    if (!allowStatusCheck) return;
    setDrafts((prev) => {
      const existing = prev[deviceId];
      if (!existing) return prev;
      return {
        ...prev,
        [deviceId]: { ...existing, ...patch },
      };
    });
  };

  const toggleDraftComponent = (
    deviceId: string,
    key: 'pen' | 'case' | 'charger'
  ) => {
    if (!allowStatusCheck) return;
    setDrafts((prev) => {
      const existing = prev[deviceId];
      if (!existing) return prev;
      return {
        ...prev,
        [deviceId]: {
          ...existing,
          components: {
            ...existing.components,
            [key]: !existing.components[key],
          },
        },
      };
    });
  };

  /**
   * One-touch symptom toggle during tutor inspection:
   * - Adds/removes symptom text cleanly in memo
   * - Automatically syncs pen/case toggles & marks faulty status on hardware defects
   */
  const toggleInspectionSymptom = (deviceId: string, symptom: FrequentSymptom) => {
    if (!allowStatusCheck) return;
    setDrafts((prev) => {
      const existing = prev[deviceId];
      if (!existing) return prev;

      const isRemoving = hasSymptomInText(existing.memo, symptom);
      const nextMemo = toggleSymptomInText(existing.memo, symptom);
      const nextComponents = { ...existing.components };
      let nextStatus = existing.deviceStatus;

      if (!isRemoving) {
        if (symptom === '펜 분실') nextComponents.pen = false;
        if (symptom === '키보드&케이스 파손') nextComponents.case = false;
        if (HARDWARE_FAULT_SYMPTOMS.includes(symptom) && nextStatus === '정상') {
          nextStatus = '고장/파손';
        }
      } else {
        if (symptom === '펜 분실') nextComponents.pen = true;
        if (symptom === '키보드&케이스 파손') nextComponents.case = true;
      }

      return {
        ...prev,
        [deviceId]: {
          ...existing,
          deviceStatus: nextStatus,
          components: nextComponents,
          memo: nextMemo,
        },
      };
    });
  };

  const markAllNormal = () => {
    if (!currentClass || !allowStatusCheck) return;
    setChargerStatus('정상');
    setDrafts((prev) => {
      const copy = { ...prev };
      for (const d of currentClass.devices) {
        copy[d.deviceId] = {
          deviceStatus: '정상',
          components: {
            pen: true,
            case: true,
            charger: true,
            handedOut: d.components.handedOut ?? true,
          },
          memo: '',
        };
      }
      return copy;
    });
  };

  const handleSave = async () => {
    if (!currentClass || !allowStatusCheck) return;
    setSaving(true);
    try {
      const items = currentClass.devices.map((d) => {
        const draft = drafts[d.deviceId] ?? {
          deviceStatus: d.status,
          components: d.components,
          memo: d.note,
        };
        return {
          deviceId: d.deviceId,
          deviceStatus: draft.deviceStatus,
          components: draft.components,
          memo: draft.memo,
        };
      });
      await onSaveInspection({
        grade: currentClass.grade,
        classNum: currentClass.classNum,
        chargerStatus,
        items,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = (device: DeviceRecord) => {
    onCopyNetwork(device);
    setCopiedId(device.deviceId);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === device.deviceId ? null : prev));
    }, 1500);
  };

  const chargerAlertCount = useMemo(
    () =>
      targetClassSummaries.filter(
        (c) => c.chargerStatus === '일부불량' || c.chargerStatus === '점검필요'
      ).length,
    [targetClassSummaries]
  );

  if (!currentClass) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        현재 배부 정책상 점검 대상 학급이 없습니다. 관리자 설정의 &lsquo;배부 정책 · 대상 학급&rsquo; 메뉴에서 대상 학급을 확인해 주세요.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Sub-tab Switcher: 반별 점검 | 충전함 전체 현황 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="튜터 점검 보기 전환"
          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'class'}
            onClick={() => setSubTab('class')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition-colors whitespace-nowrap ${
              subTab === 'class'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            반별 점검
            <span className="font-mono text-[11px] font-medium text-slate-400">
              ({targetClassSummaries.length})
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'chargers'}
            onClick={() => setSubTab('chargers')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition-colors whitespace-nowrap ${
              subTab === 'chargers'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BatteryCharging className="h-3.5 w-3.5" />
            충전함 전체 현황
            {chargerAlertCount > 0 && (
              <span className="rounded-full bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800">
                {chargerAlertCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {subTab === 'chargers' ? (
        <ChargerOverviewPanel
          classSummaries={targetClassSummaries}
          chargers={chargers}
          inspections={inspections}
          onQuickSaveChargerStatus={onQuickSaveChargerStatus}
          onGoInspectClass={(classKey) => {
            setSelectedKey(classKey);
            setSubTab('class');
          }}
        />
      ) : (
        <>
          {/* Compact Grade-Filtered Responsive Class Grid (No Horizontal Scroll) */}
          <section
            aria-label="점검 학급 선택"
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4"
          >
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-baseline gap-2">
                <h1 className="text-lg font-bold text-slate-900">튜터 반별 점검</h1>
                <span className="text-xs text-slate-500">
                  대상 {visibleClassSummaries.length}개 학급
                </span>
              </div>

          {/* Grade Segmented Filter */}
          <div
            role="tablist"
            aria-label="학년 필터"
            className="inline-flex flex-wrap items-center gap-1 self-start rounded-lg bg-slate-100 p-1 sm:self-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={gradeFilter === 'ALL'}
              onClick={() => handleSelectGradeFilter('ALL')}
              className={`h-7 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                gradeFilter === 'ALL'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              전체
            </button>
            {availableGrades.map((g) => (
              <button
                key={g}
                type="button"
                role="tab"
                aria-selected={gradeFilter === g}
                onClick={() => handleSelectGradeFilter(g)}
                className={`h-7 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  gradeFilter === g
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {g}학년
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          {groupedVisibleClasses.map(({ grade, items }) => {
            const showGradeHeading = gradeFilter === 'ALL' && groupedVisibleClasses.length > 1;
            return (
              <div key={grade} className="space-y-1.5">
                {showGradeHeading && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold tracking-tight text-slate-500">
                      {grade}학년
                    </span>
                    <div className="h-px flex-1 bg-slate-100" />
                  </div>
                )}
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-5 md:grid-cols-8 lg:grid-cols-10">
                  {items.map((cls) => {
                    const active = cls.key === currentClass.key;
                    const fullyInspected =
                      cls.totalCount > 0 &&
                      cls.inspectedCount >= cls.totalCount &&
                      !cls.hasException;
                    return (
                      <button
                        key={cls.key}
                        type="button"
                        onClick={() => setSelectedKey(cls.key)}
                        className={`flex min-h-[44px] w-full flex-col items-center justify-center rounded-lg border px-1.5 py-1.5 text-center transition-colors tabular-nums ${
                          active
                            ? 'border-slate-900 bg-slate-900 text-white shadow-2xs'
                            : cls.hasException
                            ? 'border-amber-300 bg-amber-50/90 text-amber-950 hover:bg-amber-100'
                            : fullyInspected
                            ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900 hover:bg-emerald-50'
                            : 'border-slate-200 bg-slate-50/50 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70'
                        }`}
                      >
                        <span className="text-xs font-bold leading-tight sm:text-[13px]">
                          {cls.grade}-{cls.classNum}
                        </span>
                        <span
                          className={`mt-0.5 font-mono text-[11px] leading-tight ${
                            active
                              ? 'text-slate-300'
                              : cls.hasException
                              ? 'text-amber-700'
                              : fullyInspected
                              ? 'text-emerald-700'
                              : 'text-slate-400'
                          }`}
                        >
                          {cls.inspectedCount}/{cls.totalCount}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Common Wi-Fi Info */}
      <CommonWifiBanner
        wifiId={commonWifiId}
        wifiPw={commonWifiPw}
        onCopyCommonWifi={onCopyCommonWifi}
      />

      {/* Classroom Charger Check + Action Toolbar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        {!allowStatusCheck && (
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
            <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            현재 역할의 기기 상태·구성품 체크 권한이 꺼져 있어 조회 전용으로 표시됩니다.
          </div>
        )}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="text-base font-bold text-slate-900 tabular-nums">
                {currentClass.grade}학년 {currentClass.classNum}반 충전함 상태
              </h2>
              <span className="text-xs text-slate-500">
                담임 {currentClass.teacherName} · {currentClass.totalCount}대
              </span>
            </div>
            {classChargers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {classChargers.map((ch) => (
                  <div
                    key={ch.chargerId}
                    className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                  >
                    <BatteryCharging className="h-3.5 w-3.5 text-slate-600" />
                    <span className="font-mono font-semibold text-slate-800">{ch.chargerId}</span>
                    <span className="font-medium text-slate-700">
                      {ch.purchaseYear ? `${ch.purchaseYear}년형 ` : ''}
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
                    {ch.note && <span className="text-slate-500">· {ch.note}</span>}
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {CHARGER_STATUSES.map((st) => {
                const active = chargerStatus === st;
                return (
                  <button
                    key={st}
                    type="button"
                    disabled={!allowStatusCheck}
                    onClick={() => setChargerStatus(st)}
                    className={`min-h-[44px] rounded-lg border px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap ${
                      active
                        ? st === '정상'
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-amber-600 bg-amber-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    충전함 {st}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!allowStatusCheck}
              onClick={markAllNormal}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <CheckCheck className="h-4 w-4" />
              전체 정상 체크
            </button>
            <button
              type="button"
              disabled={saving || !allowStatusCheck}
              onClick={handleSave}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Save className="h-4 w-4" />
              {saving ? '저장 중...' : '반별 점검 저장'}
            </button>
          </div>
        </div>

        {/* QR / Asset ID Quick Search */}
        <div className="relative mt-4">
          <QrCode className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={qrQuery}
            onChange={(e) => setQrQuery(e.target.value)}
            placeholder="기기 QR/관리번호(DB-...), 시리얼번호, 기기종류, 학생명, IP 스캔 또는 입력"
            className="h-11 w-full rounded-lg border border-slate-200 bg-slate-50 pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
          />
        </div>
      </section>

      {/* Per-Device Touch Inspection List */}
      <section className="space-y-3">
        {filteredDevices.map((device) => {
          const draft = drafts[device.deviceId] ?? {
            deviceStatus: device.status,
            components: device.components,
            memo: device.note,
          };
          const anomalies = anomalyMap.get(device.deviceId);
          const isFaulty = draft.deviceStatus !== '정상';

          return (
            <div
              key={device.deviceId}
              className={`rounded-xl border p-4 sm:p-5 ${
                anomalies?.length
                  ? 'border-red-200 bg-red-50/20'
                  : isFaulty
                  ? 'border-amber-200 bg-amber-50/25'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1.5">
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
                    {(() => {
                      const normEnroll = normalizeEnrollmentStatus(device.enrollmentStatus);
                      if (!normEnroll) return null;
                      return (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${
                            normEnroll === 'O'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {normEnroll}
                        </span>
                      );
                    })()}
                    <IpWarningBadges anomalies={anomalies} />
                  </div>

                  {/* 관리번호 · 시리얼 · 도입연도 · 기기종류 · IP주소 */}
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 tabular-nums">
                    <span className="font-mono font-semibold text-slate-800">
                      {getDisplayDeviceId(device.deviceId, '미배정')}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono text-slate-500">S/N {device.serial || '-'}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-medium text-slate-700">
                      {device.purchaseYear ? `${device.purchaseYear}년형` : '-'}{' '}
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
                        IP·Wi-Fi 복사
                      </>
                    )}
                  </button>
                  {(allowMasterEdit || allowStatusCheck) && (
                    <button
                      type="button"
                      onClick={() => onOpenIpEdit(device)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      {allowMasterEdit ? '수정' : '상태·비고'}
                    </button>
                  )}
                  {allowSwap && isFaulty && (
                    <button
                      type="button"
                      disabled={spareCount === 0}
                      onClick={() => onOpenSwapModal(device)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      예비 교체
                    </button>
                  )}
                </div>
              </div>

              {/* Touch Controls: Status + Components */}
              <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3.5 md:grid-cols-12">
                {/* Device Status */}
                <div className="flex flex-wrap items-center gap-1.5 md:col-span-5">
                  {DEVICE_STATUSES.map((st) => {
                    const active = draft.deviceStatus === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={!allowStatusCheck}
                        onClick={() => updateDraft(device.deviceId, { deviceStatus: st })}
                        className={`min-h-[44px] flex-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap ${
                          active
                            ? st === '정상'
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : st === '고장/파손' || st === '분실'
                              ? 'border-red-600 bg-red-600 text-white'
                              : 'border-amber-600 bg-amber-600 text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>

                {/* Component Check Toggles */}
                <div className="flex flex-wrap items-center gap-1.5 md:col-span-4">
                  {(
                    [
                      ['pen', '펜'],
                      ['case', '키보드&케이스'],
                      ['charger', '충전기'],
                    ] as const
                  ).map(([key, label]) => {
                    const ok = draft.components[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={!allowStatusCheck}
                        onClick={() => toggleDraftComponent(device.deviceId, key)}
                        className={`min-h-[44px] flex-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap ${
                          ok
                            ? 'border-slate-300 bg-slate-100 text-slate-800'
                            : 'border-red-200 bg-red-50 text-red-700'
                        }`}
                      >
                        {label} {ok ? '✓' : '✕'}
                      </button>
                    );
                  })}
                </div>

                {/* Memo */}
                <div className="md:col-span-3">
                  <input
                    id={`insp-memo-${device.deviceId}`}
                    type="text"
                    disabled={!allowStatusCheck}
                    readOnly={!allowStatusCheck}
                    value={draft.memo}
                    onChange={(e) => updateDraft(device.deviceId, { memo: e.target.value })}
                    placeholder="점검 메모 (직접 입력 가능)"
                    className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-800 placeholder:text-slate-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* One-Touch Frequent Symptom Chips */}
              <div
                className={`mt-3 flex flex-col gap-1.5 sm:flex-row sm:items-center ${
                  !allowStatusCheck ? 'pointer-events-none opacity-55' : ''
                }`}
              >
                <span className="shrink-0 text-xs font-medium text-slate-500">
                  빈출 증상 빠른 체크:
                </span>
                <SymptomQuickPicker
                  compact
                  value={draft.memo}
                  onToggle={(sym) => toggleInspectionSymptom(device.deviceId, sym)}
                  onSelectOther={() => {
                    const el = document.getElementById(`insp-memo-${device.deviceId}`);
                    el?.focus();
                  }}
                />
              </div>
            </div>
          );
        })}
      </section>
        </>
      )}
    </div>
  );
}
