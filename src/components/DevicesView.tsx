import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  LayoutGrid,
  List,
  Lock,
  Pencil,
  Plus,
  QrCode,
  Save,
  Upload,
  Wifi,
  Wrench,
  X,
} from 'lucide-react';
import { DeviceRecord, IpAnomaly, UserRole } from '../types';
import { downloadDevicesCsv } from '../utils/csvDiff';
import {
  compareByStudentIdName,
  compareGradeClass,
  getDisplayStudentId,
} from '../utils/gradeClassSort';
import { matchKoreanName } from '../utils/koreanChosung';
import { IpWarningBadges } from './IpWarningBadges';

export type DeviceFilterMode = 'all' | 'ip-warning' | 'faulty' | 'spare';

function getDisplayDeviceType(d: DeviceRecord): string {
  const raw = d as DeviceRecord & Record<string, unknown>;
  const value =
    d.deviceModel ||
    d.deviceType ||
    d.model ||
    d.modelName ||
    (typeof raw['기기종류'] === 'string' ? raw['기기종류'] : '') ||
    '';
  return String(value).trim();
}

interface DevicesViewProps {
  role: UserRole;
  devices: DeviceRecord[];
  anomalyMap: Map<string, IpAnomaly[]>;
  commonWifiId: string;
  commonWifiPw: string;
  initialFilter: DeviceFilterMode;
  initialQuery: string;
  onCopyNetwork: (device: DeviceRecord) => void;
  onCopyCommonWifi: () => void;
  onSaveCommonWifi: (wifiId: string, wifiPw: string) => Promise<void>;
  onOpenDetail: (device: DeviceRecord) => void;
  onOpenCreateDevice: () => void;
  onOpenIpEdit: (device: DeviceRecord) => void;
  onOpenSwapModal: (device: DeviceRecord) => void;
  onOpenCsvModal: () => void;
  onNotify?: (type: 'success' | 'error', text: string) => void;
}

export function DevicesView({
  role,
  devices,
  anomalyMap,
  commonWifiId,
  commonWifiPw,
  initialFilter,
  initialQuery,
  onCopyNetwork,
  onCopyCommonWifi,
  onSaveCommonWifi,
  onOpenDetail,
  onOpenCreateDevice,
  onOpenIpEdit,
  onOpenSwapModal,
  onOpenCsvModal,
  onNotify,
}: DevicesViewProps) {
  const [filter, setFilter] = useState<DeviceFilterMode>(initialFilter);
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [enrollFilter, setEnrollFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'list' | 'grouped'>('list');
  const [query, setQuery] = useState(initialQuery);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Common Wi-Fi card state
  const [showWifiPw, setShowWifiPw] = useState(false);
  const [copiedCommonWifi, setCopiedCommonWifi] = useState(false);
  const [editingWifi, setEditingWifi] = useState(false);
  const [draftWifiId, setDraftWifiId] = useState(commonWifiId);
  const [draftWifiPw, setDraftWifiPw] = useState(commonWifiPw);
  const [savingWifi, setSavingWifi] = useState(false);

  useEffect(() => {
    setDraftWifiId(commonWifiId);
    setDraftWifiPw(commonWifiPw);
  }, [commonWifiId, commonWifiPw]);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  const availableYears = useMemo(() => {
    const years = Array.from(
      new Set(
        devices
          .map((d) => d.purchaseYear)
          .filter((y): y is number => y != null)
      )
    );
    return years.sort((a, b) => b - a);
  }, [devices]);

  const availableTypes = useMemo(() => {
    return Array.from(
      new Set(devices.map((d) => getDisplayDeviceType(d)).filter(Boolean))
    ).sort();
  }, [devices]);

  const availableEnrollments = useMemo(() => {
    const set = new Set<string>();
    for (const d of devices) {
      if (d.enrollmentStatus && d.enrollmentStatus.trim()) {
        set.add(d.enrollmentStatus.trim());
      }
    }
    if (set.size === 0) {
      return ['재학', '전출', '자퇴'];
    }
    return Array.from(set);
  }, [devices]);

  const spareCount = useMemo(
    () => devices.filter((d) => d.location === '보관').length,
    [devices]
  );

  const counts = useMemo(
    () => ({
      all: devices.length,
      'ip-warning': devices.filter((d) => anomalyMap.has(d.deviceId)).length,
      faulty: devices.filter(
        (d) => d.status !== '정상' || d.location === '수리'
      ).length,
      spare: spareCount,
    }),
    [devices, anomalyMap, spareCount]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devices
      .filter((d) => {
        const displayType = getDisplayDeviceType(d);
        if (filter === 'ip-warning' && !anomalyMap.has(d.deviceId)) return false;
        if (filter === 'faulty' && d.status === '정상' && d.location !== '수리')
          return false;
        if (filter === 'spare' && d.location !== '보관') return false;
        if (yearFilter !== 'ALL' && String(d.purchaseYear ?? '') !== yearFilter)
          return false;
        if (typeFilter !== 'ALL' && displayType !== typeFilter)
          return false;
        if (enrollFilter !== 'ALL' && d.enrollmentStatus !== enrollFilter)
          return false;
        if (!q) return true;

        const classToken =
          d.grade && d.classNum ? `${d.grade}-${d.classNum}` : '';
        const classNoToken =
          d.grade && d.classNum && d.studentNo
            ? `${d.grade}-${d.classNum}-${d.studentNo}`
            : '';
        const yearToken = d.purchaseYear ? `${d.purchaseYear}년형` : '';

        return (
          d.deviceId.toLowerCase().includes(q) ||
          d.serial.toLowerCase().includes(q) ||
          displayType.toLowerCase().includes(q) ||
          (d.brand || '').toLowerCase().includes(q) ||
          (d.manufacturer || '').toLowerCase().includes(q) ||
          (d.modelName || '').toLowerCase().includes(q) ||
          yearToken.includes(q) ||
          d.studentId.toLowerCase().includes(q) ||
          matchKoreanName(d.studentName, query) ||
          d.enrollmentStatus.toLowerCase().includes(q) ||
          d.ip.toLowerCase().includes(q) ||
          (d.note || '').toLowerCase().includes(q) ||
          classToken.includes(q) ||
          classNoToken.includes(q)
        );
      })
      .sort(compareByStudentIdName);
  }, [devices, filter, yearFilter, typeFilter, enrollFilter, query, anomalyMap]);

  const groupedByClass = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; label: string; grade: number | null; classNum: number | null; items: DeviceRecord[] }
    >();
    for (const d of filtered) {
      const assigned = d.location === '교실' && d.grade != null && d.classNum != null;
      const key = assigned ? `${Number(d.grade)}-${Number(d.classNum)}` : 'UNASSIGNED';
      const label = assigned
        ? `${Number(d.grade)}학년 ${Number(d.classNum)}반`
        : '예비 · 미배정 기기';
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(d);
      } else {
        groups.set(key, {
          key,
          label,
          grade: assigned ? Number(d.grade) : null,
          classNum: assigned ? Number(d.classNum) : null,
          items: [d],
        });
      }
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.key === 'UNASSIGNED') return 1;
      if (b.key === 'UNASSIGNED') return -1;
      return compareGradeClass(a, b);
    });
  }, [filtered]);

  const handleCopy = (device: DeviceRecord) => {
    onCopyNetwork(device);
    setCopiedId(device.deviceId);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === device.deviceId ? null : prev));
    }, 1500);
  };

  const handleCopyCommon = () => {
    onCopyCommonWifi();
    setCopiedCommonWifi(true);
    window.setTimeout(() => setCopiedCommonWifi(false), 1500);
  };

  const handleSaveCommonWifiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'ADMIN') return;
    setSavingWifi(true);
    try {
      await onSaveCommonWifi(draftWifiId.trim(), draftWifiPw.trim());
      setEditingWifi(false);
    } finally {
      setSavingWifi(false);
    }
  };

  const handleDownloadCsv = () => {
    if (filtered.length === 0) {
      onNotify?.('error', '다운로드할 기기 목록이 없습니다.');
      return;
    }
    const filename = downloadDevicesCsv(filtered);
    onNotify?.('success', `${filename} (${filtered.length}건) 다운로드되었습니다.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900">기기 · 무선 IP 목록</h1>
          <p className="text-xs text-slate-500">
            학번, 이름, IP, 관리번호, 시리얼번호, 재학여부, 기기종류, 비고 순서로 조회·필터링합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenCreateDevice}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            개별 기기 등록
          </button>

          {role === 'ADMIN' && (
            <button
              type="button"
              onClick={onOpenCsvModal}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="h-4 w-4" />
              CSV 안전 일괄 업로드 (Diff)
            </button>
          )}
        </div>
      </div>

      {/* Compact School-wide Common Wi-Fi Banner (Soft Indigo) */}
      <section
        aria-label="전 기기 공통 무선 인터넷 설정"
        className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 shadow-sm"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
                <Wifi className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-indigo-950">
                    공통 무선 인터넷
                  </span>
                  {(!commonWifiId || !commonWifiPw) && (
                    <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                      설정 필요
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-indigo-900/70">
                  전 기기 동일 ID · PW 적용 (IP만 기기별 상이)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-indigo-200/80 bg-white/85 px-3 py-1.5 text-xs">
              <span className="font-mono text-slate-600">
                ID:{' '}
                {commonWifiId ? (
                  <strong className="font-semibold text-indigo-950">{commonWifiId}</strong>
                ) : (
                  <span className="font-sans font-semibold text-amber-800">미설정</span>
                )}
              </span>
              <span aria-hidden="true" className="text-indigo-200">
                |
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-slate-600">
                PW:{' '}
                {commonWifiPw ? (
                  <strong className="font-semibold text-indigo-950">
                    {showWifiPw ? commonWifiPw : '••••••••'}
                  </strong>
                ) : (
                  <span className="font-sans font-semibold text-amber-800">미설정</span>
                )}
                <button
                  type="button"
                  onClick={() => setShowWifiPw((v) => !v)}
                  aria-label={showWifiPw ? '공통 비밀번호 숨기기' : '공통 비밀번호 보기'}
                  title={showWifiPw ? '비밀번호 숨기기' : '비밀번호 보기'}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800"
                >
                  {showWifiPw ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyCommon}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 text-xs font-semibold text-indigo-900 hover:bg-indigo-100/70 whitespace-nowrap"
            >
              {copiedCommonWifi ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  복사됨
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-indigo-600" />
                  공통 ID/PW 복사
                </>
              )}
            </button>

            {role === 'ADMIN' ? (
              <button
                type="button"
                onClick={() => {
                  setDraftWifiId(commonWifiId);
                  setDraftWifiPw(commonWifiPw);
                  setEditingWifi((v) => !v);
                }}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  editingWifi
                    ? 'border border-indigo-300 bg-white text-indigo-900 hover:bg-indigo-100/60'
                    : 'bg-indigo-600 text-white shadow-xs hover:bg-indigo-700'
                }`}
              >
                {editingWifi ? (
                  <>
                    <X className="h-3.5 w-3.5" />
                    닫기
                  </>
                ) : (
                  <>
                    <Pencil className="h-3.5 w-3.5" />
                    ADMIN 수정
                  </>
                )}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-800/70 whitespace-nowrap">
                <Lock className="h-3 w-3" />
                최고관리자만 수정 가능
              </span>
            )}
          </div>
        </div>

        {/* ADMIN-only Inline Edit Panel */}
        {role === 'ADMIN' && editingWifi && (
          <form
            onSubmit={handleSaveCommonWifiSubmit}
            className="mt-3.5 grid grid-cols-1 gap-3 border-t border-indigo-200/80 pt-3.5 sm:grid-cols-12 sm:items-end"
          >
            <div className="sm:col-span-5">
              <label className="block text-xs font-semibold text-indigo-950">
                공통 무선 인터넷 ID
              </label>
              <input
                type="text"
                required
                value={draftWifiId}
                onChange={(e) => setDraftWifiId(e.target.value)}
                placeholder="예: sangil-dibeot"
                className="mt-1 h-9 w-full rounded-lg border border-indigo-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-5">
              <label className="block text-xs font-semibold text-indigo-950">
                공통 무선 인터넷 비밀번호
              </label>
              <input
                type="text"
                required
                value={draftWifiPw}
                onChange={(e) => setDraftWifiPw(e.target.value)}
                placeholder="예: smg!2026wifi"
                className="mt-1 h-9 w-full rounded-lg border border-indigo-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={savingWifi}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5" />
                {savingWifi ? '저장 중...' : '저장'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Primary Status Tabs + Multi-Dimensional MDM Filters */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
            {(
              [
                ['all', '전체 기기'],
                ['ip-warning', 'IP 경고'],
                ['faulty', '고장 · 수리'],
                ['spare', '예비 보관'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`min-h-[38px] rounded-md px-3.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                  filter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label} ({counts[key]})
              </button>
            ))}
          </div>

          <div className="relative lg:w-96">
            <QrCode className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="학번, 이름/초성, IP, 관리번호, 시리얼번호 검색"
              className="h-10 w-full rounded-lg border border-slate-200 bg-white pr-3.5 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Secondary Filter Dropdowns */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="도입연도 필터"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">도입연도 전체</option>
            {availableYears.map((y) => (
              <option key={y} value={String(y)}>
                {y}년형
              </option>
            ))}
          </select>

          <select
            aria-label="기기종류 필터"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">기기종류 전체</option>
            {availableTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            aria-label="재학여부 필터"
            value={enrollFilter}
            onChange={(e) => setEnrollFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">재학여부 전체</option>
            {availableEnrollments.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          {(yearFilter !== 'ALL' || typeFilter !== 'ALL' || enrollFilter !== 'ALL' || query.trim()) && (
            <button
              type="button"
              onClick={() => {
                setYearFilter('ALL');
                setTypeFilter('ALL');
                setEnrollFilter('ALL');
                setQuery('');
              }}
              className="h-9 rounded-lg px-2.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              필터 초기화
            </button>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="목록 보기 방식"
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5"
            >
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'list'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                목록
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grouped')}
                className={`inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'grouped'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                학년·반별
              </button>
            </div>

            <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
              검색 결과 {filtered.length}대
            </span>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-slate-600" />
              CSV 다운로드
            </button>
          </div>
        </div>
      </div>

      {/* Standardized 8-Column Table (Matches CSV Header Order) */}
      {(() => {
        const renderTableHeader = () => (
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="min-w-[84px] px-3.5 py-3 text-left whitespace-nowrap">학번</th>
              <th className="min-w-[84px] px-3.5 py-3 text-left whitespace-nowrap">이름</th>
              <th className="min-w-[160px] px-3.5 py-3 text-left whitespace-nowrap">IP</th>
              <th className="min-w-[116px] px-3.5 py-3 text-left whitespace-nowrap">관리번호</th>
              <th className="min-w-[148px] px-3.5 py-3 text-left whitespace-nowrap">시리얼번호</th>
              <th className="min-w-[80px] px-3.5 py-3 text-left whitespace-nowrap">재학여부</th>
              <th className="min-w-[100px] px-3.5 py-3 text-left whitespace-nowrap">기기종류</th>
              <th className="min-w-[150px] px-3.5 py-3 text-left whitespace-nowrap">비고</th>
              <th className="px-3.5 py-3 text-right whitespace-nowrap">관리</th>
            </tr>
          </thead>
        );

        const renderRow = (d: DeviceRecord) => {
          const anomalies = anomalyMap.get(d.deviceId);
          const canSwap = d.location === '교실' && spareCount > 0;
          const enrollUpper = (d.enrollmentStatus || '').trim().toUpperCase();
          const isEnrolledActive =
            d.enrollmentStatus === '재학' || enrollUpper === 'O' || enrollUpper === 'Y';
          const inactiveStudent =
            d.enrollmentStatus === '전출' ||
            d.enrollmentStatus === '자퇴' ||
            enrollUpper === 'X' ||
            enrollUpper === 'N';
          const displaySid = getDisplayStudentId(d) || '-';
          const displayDeviceModel = getDisplayDeviceType(d) || '-';

          return (
            <tr
              key={d.deviceId}
              className={
                anomalies?.length || inactiveStudent
                  ? 'bg-red-50/25 hover:bg-red-50/40'
                  : d.status !== '정상'
                  ? 'bg-amber-50/25 hover:bg-amber-50/40'
                  : 'hover:bg-slate-50/70'
              }
            >
              {/* 1. 학번 */}
              <td className="px-3.5 py-3 text-left align-middle font-mono text-xs font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                {displaySid}
              </td>

              {/* 2. 이름 */}
              <td className="px-3.5 py-3 text-left align-middle text-sm font-semibold text-slate-900 whitespace-nowrap">
                {d.studentName || '-'}
              </td>

              {/* 3. IP (누락·중복 경고 배지 포함) */}
              <td className="px-3.5 py-3 text-left align-middle whitespace-nowrap">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      anomalies?.length ? 'text-red-700' : 'text-slate-900'
                    }`}
                  >
                    {d.ip || '(미설정)'}
                  </span>
                  <IpWarningBadges anomalies={anomalies} />
                </div>
              </td>

              {/* 4. 관리번호 */}
              <td className="px-3.5 py-3 text-left align-middle whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onOpenDetail(d)}
                  className="font-mono text-xs font-semibold text-slate-900 underline-offset-2 hover:text-blue-700 hover:underline"
                >
                  {d.deviceId}
                </button>
              </td>

              {/* 5. 시리얼번호 */}
              <td className="px-3.5 py-3 text-left align-middle font-mono text-xs text-slate-600 whitespace-nowrap">
                {d.serial || '-'}
              </td>

              {/* 6. 재학여부 */}
              <td className="px-3.5 py-3 text-left align-middle whitespace-nowrap">
                {d.enrollmentStatus ? (
                  <span
                    className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${
                      isEnrolledActive
                        ? 'bg-emerald-50 text-emerald-700'
                        : d.enrollmentStatus === '전출'
                        ? 'bg-amber-100 text-amber-900'
                        : inactiveStudent
                        ? 'bg-red-100 text-red-700'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {d.enrollmentStatus}
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">-</span>
                )}
              </td>

              {/* 7. 기기종류 */}
              <td className="px-3.5 py-3 text-left align-middle text-xs font-medium text-slate-800 whitespace-nowrap">
                {displayDeviceModel}
              </td>

              {/* 8. 비고 */}
              <td className="px-3.5 py-3 text-left align-middle text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-1.5">
                  {d.status !== '정상' && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                        d.status === '수리중'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-red-200 bg-red-50 text-red-700'
                      }`}
                    >
                      <Wrench className="h-3 w-3" />
                      {d.status}
                    </span>
                  )}
                  <span className="max-w-[200px] truncate" title={d.note || undefined}>
                    {d.note || (d.status === '정상' ? '-' : '')}
                  </span>
                </div>
              </td>

              {/* 관리 */}
              <td className="px-3.5 py-3 align-middle text-right whitespace-nowrap">
                <div className="inline-flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopy(d)}
                    title="IP 및 공통 무선 인터넷 ID/PW 한 번에 복사"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {copiedId === d.deviceId ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        복사됨
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        복사
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenIpEdit(d)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    수정
                  </button>

                  {canSwap && (
                    <button
                      type="button"
                      onClick={() => onOpenSwapModal(d)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      교체
                    </button>
                  )}
                </div>
              </td>
            </tr>
          );
        };

        if (filtered.length === 0) {
          return (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              조건에 해당하는 기기가 없습니다.
            </div>
          );
        }

        if (viewMode === 'grouped') {
          return (
            <div className="space-y-4">
              {groupedByClass.map((group) => (
                <section
                  key={group.key}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-4 py-2.5">
                    <h2 className="text-sm font-bold text-slate-900">{group.label}</h2>
                    <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                      {group.items.length}대
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[1120px] border-collapse text-left text-sm">
                      {renderTableHeader()}
                      <tbody className="divide-y divide-slate-100">
                        {group.items.map(renderRow)}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          );
        }

        return (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] border-collapse text-left text-sm">
                {renderTableHeader()}
                <tbody className="divide-y divide-slate-100">
                  {filtered.map(renderRow)}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
