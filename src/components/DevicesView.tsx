import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GraduationCap,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Save,
  Upload,
  Wifi,
  Wrench,
  X,
} from 'lucide-react';
import { DeviceRecord, IpAnomaly, RolePermissionFlags, UserRole } from '../types';
import { downloadDevicesCsv } from '../utils/csvDiff';
import { downloadDevicesExcel } from '../utils/excelExport';
import {
  compareByStudentIdName,
  compareGradeClass,
  getDisplayStudentId,
  isUnassignedDeviceId,
  parseStudentId,
} from '../utils/gradeClassSort';
import { matchKoreanName } from '../utils/koreanChosung';
import {
  canCreateOrDeleteDevice,
  canEditCommonWifi,
  canEditDeviceMasterFields,
  canEditDeviceStatusAndComponents,
  canExportDevices,
  canSwapDevice,
  canUploadCsv,
} from '../utils/permissions';
import {
  isFaultyOrRepairStatus,
  isStudentSpareDevice,
  isTeacherAssignedDevice,
  isTeacherCategoryDevice,
  isTeacherSpareDevice,
  normalizeEnrollmentStatus,
} from '../utils/deviceStatusLocation';
import { IpWarningBadges } from './IpWarningBadges';

export type DeviceFilterMode =
  | 'all'
  | 'ip-warning'
  | 'faulty'
  | 'student-spare'
  | 'teacher'
  | 'teacher-spare'
  | 'unassigned';
type GradeFilterValue = 'ALL' | 1 | 2 | 3;

const isUnassignedDevice = (d: DeviceRecord): boolean =>
  d.status === '미배정' || isUnassignedDeviceId(d.deviceId);
type SortKey = 'enrollment' | 'department' | 'note';
type SortDirection = 'asc' | 'desc';

const getEnrollmentRank = (val: unknown): number => {
  const norm = normalizeEnrollmentStatus(val);
  if (!norm) return 2;
  // X 계열 -> 0
  if (norm === 'X') return 0;
  // O 계열 -> 1
  if (norm === 'O') return 1;
  // 빈 값/기타 -> 2
  return 2;
};

function extractValidGrade(raw: unknown): 1 | 2 | 3 | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const direct = Number(trimmed);
  if (Number.isFinite(direct)) {
    const floored = Math.floor(direct);
    if (floored === 1 || floored === 2 || floored === 3) return floored;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits === '1' || digits === '2' || digits === '3') {
    return Number(digits) as 1 | 2 | 3;
  }
  return null;
}

function resolveDeviceGrade(d: DeviceRecord): 1 | 2 | 3 | null {
  // 교원 배정 / 교원 예비 / 학생 예비(구버전 예비 보관 포함)는 학년 집계·필터에서 제외
  if (isTeacherCategoryDevice(d) || isStudentSpareDevice(d)) return null;

  // 1) d.grade 문자열 변환 후 숫자 추출 ('2', '2학년', 2, ' 2 ' 모두 2로 인식)
  const fromGrade = extractValidGrade(d.grade);
  if (fromGrade != null) return fromGrade;

  // 2) d.grade가 비어 있거나 유효하지 않으면 학번(d.studentId)의 첫 자리 숫자('1','2','3')로 판별
  const rawSid = String(d.studentId ?? '').trim() || getDisplayStudentId(d);
  const sidDigits = rawSid.replace(/\D/g, '');
  if (sidDigits.length > 0) {
    const first = Number(sidDigits[0]);
    if (first === 1 || first === 2 || first === 3) return first;
  }

  // 3) 미배정 임시키(UNASSIGNED-학번) 보완
  if (isUnassignedDeviceId(d.deviceId)) {
    const idDigits = String(d.deviceId ?? '')
      .replace(/^UNASSIGNED-/i, '')
      .replace(/\D/g, '');
    if (idDigits.length > 0) {
      const first = Number(idDigits[0]);
      if (first === 1 || first === 2 || first === 3) return first;
    }
  }

  return null;
}

const COMMON_NETWORK_ITEMS = [
  { key: 'subnet', shortLabel: '서브넷', label: '서브넷 마스크', value: '255.255.252.0' },
  { key: 'gateway', shortLabel: 'GW', label: '게이트웨이', value: '10.248.171.254' },
  { key: 'dns', shortLabel: 'DNS', label: 'DNS', value: '168.126.63.1' },
] as const;

async function copyTextSafe(text: string): Promise<void> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

function matchIpQuery(ip: string | null | undefined, rawQuery: string): boolean {
  const normalizedIp = String(ip ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
  if (!normalizedIp) return false;

  const normalizedQuery = rawQuery
    .trim()
    .replace(/[。．]/g, '.')
    .replace(/\s+/g, '')
    .toLowerCase();
  if (!normalizedQuery) return true;

  // 전체 IP(10.248.170.61), 점 포함 부분(170.61, .61, 10.248.170.), 끝자리(61, 121) 모두 포함 매칭
  return normalizedIp.includes(normalizedQuery);
}

function isPurchaseYearLike(val: string, purchaseYear?: number | null): boolean {
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (purchaseYear != null && trimmed === String(purchaseYear)) return true;
  return /^(19|20)\d{2}$/.test(trimmed);
}

function getDisplayDeviceType(d: DeviceRecord): string {
  const candidates = [d.deviceType, d.modelName];
  for (const candidate of candidates) {
    const text = String(candidate ?? '').trim();
    if (text && !isPurchaseYearLike(text, d.purchaseYear)) {
      return text;
    }
  }
  return '';
}

function formatKstPrintTimestamp(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '';
  const m = parts.find((p) => p.type === 'month')?.value ?? '';
  const d = parts.find((p) => p.type === 'day')?.value ?? '';
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '';
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

interface DevicesViewProps {
  role: UserRole;
  permissions?: RolePermissionFlags;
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
  onOpenPromotionModal: () => void;
  onOpenMasterDbModal: () => void;
  nonStandardEnrollmentCount?: number;
  onNormalizeSheetEnrollments?: () => Promise<void>;
  onNotify?: (type: 'success' | 'error', text: string) => void;
}

export function DevicesView({
  role,
  permissions,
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
  onOpenPromotionModal,
  onOpenMasterDbModal,
  nonStandardEnrollmentCount = 0,
  onNormalizeSheetEnrollments,
  onNotify,
}: DevicesViewProps) {
  const isAdminMaster = canEditDeviceMasterFields(role, permissions);
  const allowStatusCheck = canEditDeviceStatusAndComponents(role, permissions);
  const allowCreateDevice = canCreateOrDeleteDevice(role);
  const allowUploadCsv = canUploadCsv(role);
  const allowExport = canExportDevices(role, permissions);
  const allowSwap = canSwapDevice(role);
  const allowEditWifi = canEditCommonWifi(role);

  const [filter, setFilter] = useState<DeviceFilterMode>(initialFilter);
  const [gradeFilter, setGradeFilter] = useState<GradeFilterValue>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [enrollFilter, setEnrollFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'list' | 'grouped'>('list');
  const [sortState, setSortState] = useState<{ key: SortKey; dir: SortDirection } | null>(null);
  const [query, setQuery] = useState(initialQuery);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Common Wi-Fi & Network Info state
  const [showWifiPw, setShowWifiPw] = useState(false);
  const [copiedNetKey, setCopiedNetKey] = useState<string | null>(null);
  const [editingWifi, setEditingWifi] = useState(false);
  const [draftWifiId, setDraftWifiId] = useState(commonWifiId);
  const [draftWifiPw, setDraftWifiPw] = useState(commonWifiPw);
  const [savingWifi, setSavingWifi] = useState(false);
  const [normalizingEnrollments, setNormalizingEnrollments] = useState(false);

  // Export dropdown & print timestamp state
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [printedAt, setPrintedAt] = useState<string>(() => formatKstPrintTimestamp());
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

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
      if (isTeacherCategoryDevice(d)) continue;
      const norm = normalizeEnrollmentStatus(d.enrollmentStatus);
      if (norm) set.add(norm);
    }
    if (set.size === 0) {
      return ['O', 'X'];
    }
    const order = (v: string) => (v === 'O' ? 0 : v === 'X' ? 1 : 2);
    return Array.from(set).sort((a, b) => order(a) - order(b) || a.localeCompare(b, 'ko'));
  }, [devices]);

  const studentSpareCount = useMemo(
    () => devices.filter(isStudentSpareDevice).length,
    [devices]
  );

  const counts = useMemo(
    () => ({
      all: devices.length,
      'ip-warning': devices.filter((d) => anomalyMap.has(d.deviceId)).length,
      faulty: devices.filter((d) => isFaultyOrRepairStatus(d.status)).length,
      'student-spare': studentSpareCount,
      teacher: devices.filter(isTeacherAssignedDevice).length,
      'teacher-spare': devices.filter(isTeacherSpareDevice).length,
      unassigned: devices.filter(isUnassignedDevice).length,
    }),
    [devices, anomalyMap, studentSpareCount]
  );

  const gradeCounts = useMemo(() => {
    const result: Record<GradeFilterValue, number> = {
      ALL: devices.length,
      1: 0,
      2: 0,
      3: 0,
    };
    for (const d of devices) {
      const g = resolveDeviceGrade(d);
      if (g === 1 || g === 2 || g === 3) {
        result[g] += 1;
      }
    }
    return result;
  }, [devices]);

  const filtered = useMemo(() => {
    const trimmedQuery = query.trim();
    const q = trimmedQuery.toLowerCase();
    return devices
      .filter((d) => {
        const displayType = getDisplayDeviceType(d);
        if (filter === 'ip-warning' && !anomalyMap.has(d.deviceId)) return false;
        if (filter === 'faulty' && !isFaultyOrRepairStatus(d.status)) return false;
        if (filter === 'student-spare' && !isStudentSpareDevice(d)) return false;
        if (filter === 'teacher' && !isTeacherAssignedDevice(d)) return false;
        if (filter === 'teacher-spare' && !isTeacherSpareDevice(d)) return false;
        if (filter === 'unassigned' && !isUnassignedDevice(d)) return false;
        if (gradeFilter !== 'ALL' && resolveDeviceGrade(d) !== gradeFilter)
          return false;
        if (yearFilter !== 'ALL' && String(d.purchaseYear ?? '') !== yearFilter)
          return false;
        if (typeFilter !== 'ALL' && displayType !== typeFilter)
          return false;
        const normalizedEnroll = isTeacherCategoryDevice(d)
          ? ''
          : normalizeEnrollmentStatus(d.enrollmentStatus);
        if (enrollFilter !== 'ALL' && normalizedEnroll !== enrollFilter)
          return false;
        if (!q) return true;

        const classToken =
          d.grade && d.classNum ? `${d.grade}-${d.classNum}` : '';
        const classNoToken =
          d.grade && d.classNum && d.studentNo
            ? `${d.grade}-${d.classNum}-${d.studentNo}`
            : '';
        const yearToken = d.purchaseYear ? `${d.purchaseYear}년형` : '';
        const displayStudentId = getDisplayStudentId(d).toLowerCase();

        return (
          (d.deviceId || '').toLowerCase().includes(q) ||
          (d.serial || '').toLowerCase().includes(q) ||
          displayType.toLowerCase().includes(q) ||
          (d.brand || '').toLowerCase().includes(q) ||
          (d.manufacturer || '').toLowerCase().includes(q) ||
          (d.modelName || '').toLowerCase().includes(q) ||
          yearToken.includes(q) ||
          (d.studentId || '').toLowerCase().includes(q) ||
          displayStudentId.includes(q) ||
          matchKoreanName(d.studentName || '', trimmedQuery) ||
          (d.email || '').toLowerCase().includes(q) ||
          normalizedEnroll.toLowerCase().includes(q) ||
          matchIpQuery(d.ip, trimmedQuery) ||
          (d.department || '').toLowerCase().includes(q) ||
          (d.note || '').toLowerCase().includes(q) ||
          classToken.includes(q) ||
          classNoToken.includes(q)
        );
      })
      .sort((a, b) => {
        if (!sortState) return compareByStudentIdName(a, b);

        if (sortState.key === 'enrollment') {
          const rankA = getEnrollmentRank(a.enrollmentStatus);
          const rankB = getEnrollmentRank(b.enrollmentStatus);
          if (rankA === rankB) return compareByStudentIdName(a, b);
          // 빈 값/기타(2)는 항상 맨 뒤로
          if (rankA === 2) return 1;
          if (rankB === 2) return -1;
          // asc: 0(X 계열) 먼저 -> 1(O 계열), desc: 1(O 계열) 먼저 -> 0(X 계열)
          return sortState.dir === 'asc' ? rankA - rankB : rankB - rankA;
        }

        if (sortState.key === 'department') {
          // 과(학과) 한글 가나다순, 빈 값은 항상 맨 뒤
          const aDept = (a.department || '').trim();
          const bDept = (b.department || '').trim();
          if (!aDept && !bDept) return compareByStudentIdName(a, b);
          if (!aDept) return 1;
          if (!bDept) return -1;
          const cmp = aDept.localeCompare(bDept, 'ko');
          if (cmp !== 0) return sortState.dir === 'asc' ? cmp : -cmp;
          return compareByStudentIdName(a, b);
        }

        // note (비고) 한글 가나다순, 빈 값은 항상 맨 뒤
        const aNote = (a.note || '').trim();
        const bNote = (b.note || '').trim();
        if (!aNote && !bNote) return compareByStudentIdName(a, b);
        if (!aNote) return 1;
        if (!bNote) return -1;
        const cmp = aNote.localeCompare(bNote, 'ko');
        if (cmp !== 0) return sortState.dir === 'asc' ? cmp : -cmp;
        return compareByStudentIdName(a, b);
      });
  }, [devices, filter, gradeFilter, yearFilter, typeFilter, enrollFilter, query, anomalyMap, sortState]);

  const groupedByClass = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; label: string; grade: number | null; classNum: number | null; items: DeviceRecord[] }
    >();
    const SPECIAL_ORDER: Record<string, number> = {
      STUDENT_SPARE: 1,
      TEACHER_ASSIGNED: 2,
      TEACHER_SPARE: 3,
      UNASSIGNED: 4,
    };
    for (const d of filtered) {
      const assigned = d.location === '교실' && d.grade != null && d.classNum != null;
      let key: string;
      let label: string;
      if (assigned) {
        key = `${Number(d.grade)}-${Number(d.classNum)}`;
        label = `${Number(d.grade)}학년 ${Number(d.classNum)}반`;
      } else if (isStudentSpareDevice(d)) {
        key = 'STUDENT_SPARE';
        label = '학생 예비 기기';
      } else if (isTeacherAssignedDevice(d)) {
        key = 'TEACHER_ASSIGNED';
        label = '교원 배정 기기';
      } else if (isTeacherSpareDevice(d)) {
        key = 'TEACHER_SPARE';
        label = '교원 예비 기기';
      } else {
        key = 'UNASSIGNED';
        label = '미배정 · 기타 기기';
      }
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
      const aSpec = SPECIAL_ORDER[a.key] ?? 0;
      const bSpec = SPECIAL_ORDER[b.key] ?? 0;
      if (aSpec !== bSpec) return aSpec - bSpec;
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

  const handleCopyNetworkField = async (key: string, label: string, value: string) => {
    try {
      await copyTextSafe(value);
      setCopiedNetKey(key);
      window.setTimeout(() => {
        setCopiedNetKey((prev) => (prev === key ? null : prev));
      }, 1500);
      onNotify?.('success', `${label} (${value}) 복사되었습니다.`);
    } catch {
      onNotify?.('error', '클립보드 복사에 실패했습니다.');
    }
  };

  const handleCopyAllNetworkInfo = async () => {
    const wifiLines = [
      `Wi-Fi ID: ${commonWifiId || '미설정'}`,
      `PW: ${commonWifiPw || '미설정'}`,
    ];
    const netLines = COMMON_NETWORK_ITEMS.map((item) => `${item.label}: ${item.value}`);
    const text = [...wifiLines, ...netLines].join('\n');
    try {
      await copyTextSafe(text);
      setCopiedNetKey('all');
      window.setTimeout(() => {
        setCopiedNetKey((prev) => (prev === 'all' ? null : prev));
      }, 1500);
      onNotify?.('success', '공통 Wi-Fi 및 네트워크 정보가 모두 복사되었습니다.');
    } catch {
      onNotify?.('error', '클립보드 복사에 실패했습니다.');
    }
  };

  const handleSaveCommonWifiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allowEditWifi) return;
    setSavingWifi(true);
    try {
      await onSaveCommonWifi(draftWifiId.trim(), draftWifiPw.trim());
      setEditingWifi(false);
    } catch {
      // 에러 토스트는 상위 핸들러에서 표시
    } finally {
      setSavingWifi(false);
    }
  };

  const handleToggleSort = (key: SortKey) => {
    setSortState((prev) => {
      if (!prev || prev.key !== key) return { key, dir: 'asc' };
      if (prev.dir === 'asc') return { key, dir: 'desc' };
      return null;
    });
  };

  const visibleOrdered = useMemo(
    () => (viewMode === 'grouped' ? groupedByClass.flatMap((g) => g.items) : filtered),
    [viewMode, groupedByClass, filtered]
  );

  const handleDownloadCsv = () => {
    if (!allowExport) {
      onNotify?.('error', '전체 데이터 내보내기는 최고관리자만 가능합니다.');
      return;
    }
    if (visibleOrdered.length === 0) {
      onNotify?.('error', '다운로드할 기기 목록이 없습니다.');
      return;
    }
    const filename = downloadDevicesCsv(visibleOrdered, true);
    onNotify?.('success', `${filename} (${visibleOrdered.length}건) 다운로드되었습니다.`);
  };

  const handleDownloadExcel = () => {
    if (!allowExport) {
      onNotify?.('error', '전체 데이터 내보내기는 최고관리자만 가능합니다.');
      return;
    }
    if (visibleOrdered.length === 0) {
      onNotify?.('error', '엑셀로 추출할 기기 목록이 없습니다.');
      return;
    }
    const scopeLabel = gradeFilter === 'ALL' ? '전체' : `${gradeFilter}학년`;
    const filename = downloadDevicesExcel(visibleOrdered, scopeLabel, true);
    onNotify?.('success', `${filename} (${visibleOrdered.length}건) 다운로드되었습니다.`);
  };

  const handlePrintDevices = () => {
    if (!allowExport) {
      onNotify?.('error', '전체 목록 인쇄 및 PDF 출력은 최고관리자만 가능합니다.');
      return;
    }
    setExportMenuOpen(false);
    setPrintedAt(formatKstPrintTimestamp());
    window.setTimeout(() => {
      window.print();
    }, 60);
  };

  const printFilterSummary = useMemo(() => {
    const parts: string[] = [];
    parts.push(gradeFilter === 'ALL' ? '전체 학년' : `${gradeFilter}학년`);
    if (filter === 'ip-warning') parts.push('IP 경고');
    else if (filter === 'faulty') parts.push('고장·수리');
    else if (filter === 'student-spare') parts.push('학생 예비');
    else if (filter === 'teacher') parts.push('교원');
    else if (filter === 'teacher-spare') parts.push('교원 예비');
    else if (filter === 'unassigned') parts.push('미배정');
    if (yearFilter !== 'ALL') parts.push(`${yearFilter}년형`);
    if (typeFilter !== 'ALL') parts.push(typeFilter);
    if (enrollFilter !== 'ALL') parts.push(`재학여부: ${enrollFilter}`);
    if (query.trim()) parts.push(`검색: "${query.trim()}"`);
    return parts.join(' · ');
  }, [gradeFilter, filter, yearFilter, typeFilter, enrollFilter, query]);

  const hasActiveFilter =
    filter !== 'all' ||
    gradeFilter !== 'ALL' ||
    yearFilter !== 'ALL' ||
    typeFilter !== 'ALL' ||
    enrollFilter !== 'ALL' ||
    query.trim().length > 0;

  return (
    <div className="space-y-3 print:space-y-2">
      {/* Print-Only Formal Header (A4 Landscape) */}
      <div className="hidden border-b-2 border-slate-900 pb-2 print:block">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              상일미디어고등학교 디벗 · 무선 IP 목록
            </h1>
            <p className="mt-0.5 text-[11px] text-slate-600">
              조회 기준: {printFilterSummary}
            </p>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-700 tabular-nums">
            <div>출력 일시: {printedAt}</div>
            <div>
              총 <strong className="font-bold text-slate-900">{filtered.length}</strong>대
            </div>
          </div>
        </div>
      </div>

      {/* Page Title & Primary Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between print:hidden">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-lg font-bold text-slate-900">기기 · 무선 IP 목록</h1>
          {role !== 'ADMIN' && !isAdminMaster && (
            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
              {allowStatusCheck ? '조회 · 상태 체크 전용' : '읽기 전용'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowCreateDevice && (
            <button
              type="button"
              onClick={onOpenCreateDevice}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              개별 기기 등록
            </button>
          )}

          {allowUploadCsv && (
            <>
              <button
                type="button"
                onClick={onOpenPromotionModal}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                신학년도 진급 반영
              </button>

              <button
                type="button"
                onClick={onOpenCsvModal}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                CSV 안전 일괄 업로드 (Diff)
              </button>

              <button
                type="button"
                onClick={onOpenMasterDbModal}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
              >
                <Database className="h-3.5 w-3.5" />
                마스터 DB 동기화
              </button>
            </>
          )}
        </div>
      </div>

      {/* [1줄] 공통 무선 인터넷 + 공통 네트워크 통합 바 */}
      <section
        aria-label="공통 무선 인터넷 및 네트워크 정보"
        className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-4 py-2 print:hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <Wifi className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
              <span className="font-semibold text-indigo-900">Wi-Fi</span>
              {commonWifiId ? (
                <button
                  type="button"
                  onClick={() => void handleCopyNetworkField('wifiId', 'Wi-Fi ID', commonWifiId)}
                  title="Wi-Fi ID 복사"
                  className="font-mono font-semibold text-slate-900 hover:text-indigo-700"
                >
                  {commonWifiId}
                </button>
              ) : (
                <span className="font-semibold text-amber-700">미설정</span>
              )}
            </span>

            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <span className="text-slate-400">/</span>
              <span className="font-semibold text-slate-600">PW</span>
              {commonWifiPw ? (
                <strong className="font-mono font-semibold text-slate-900">
                  {showWifiPw ? commonWifiPw : '••••••••'}
                </strong>
              ) : (
                <span className="font-semibold text-amber-700">미설정</span>
              )}
              <button
                type="button"
                onClick={() => setShowWifiPw((v) => !v)}
                aria-label={showWifiPw ? '공통 비밀번호 숨기기' : '공통 비밀번호 보기'}
                title={showWifiPw ? '비밀번호 숨기기' : '비밀번호 보기'}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800"
              >
                {showWifiPw ? (
                  <EyeOff className="h-3 w-3" />
                ) : (
                  <Eye className="h-3 w-3" />
                )}
              </button>
            </span>

            {COMMON_NETWORK_ITEMS.map((item) => {
              const isCopied = copiedNetKey === item.key;
              return (
                <React.Fragment key={item.key}>
                  <span aria-hidden="true" className="hidden text-indigo-200 sm:inline">
                    |
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyNetworkField(item.key, item.label, item.value)}
                    title={`${item.label} 클릭 복사`}
                    className={`inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors whitespace-nowrap ${
                      isCopied
                        ? 'bg-emerald-100 text-emerald-900'
                        : 'text-slate-600 hover:bg-indigo-100/70 hover:text-indigo-950'
                    }`}
                  >
                    <span className="font-medium text-slate-500">{item.shortLabel}</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {item.value}
                    </span>
                    {isCopied && <Check className="h-3 w-3 text-emerald-600" />}
                  </button>
                </React.Fragment>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyAllNetworkInfo()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 text-[11px] font-semibold text-indigo-900 transition-colors hover:bg-indigo-100/70 whitespace-nowrap"
            >
              {copiedNetKey === 'all' ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600" />
                  복사됨
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3 text-indigo-600" />
                  복사
                </>
              )}
            </button>

            {allowEditWifi && (
              <button
                type="button"
                onClick={() => {
                  setDraftWifiId(commonWifiId);
                  setDraftWifiPw(commonWifiPw);
                  setEditingWifi((v) => !v);
                }}
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  editingWifi
                    ? 'border border-indigo-300 bg-white text-indigo-900 hover:bg-indigo-100/60'
                    : 'bg-indigo-600 text-white hover:bg-indigo-700'
                }`}
              >
                {editingWifi ? (
                  <>
                    <X className="h-3 w-3" />
                    닫기
                  </>
                ) : (
                  <>
                    <Pencil className="h-3 w-3" />
                    수정
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* ADMIN-only Inline Edit Panel */}
        {allowEditWifi && editingWifi && (
          <form
            onSubmit={handleSaveCommonWifiSubmit}
            className="mt-2.5 grid grid-cols-1 gap-2.5 border-t border-indigo-200/80 pt-2.5 sm:grid-cols-12 sm:items-end"
          >
            <div className="sm:col-span-5">
              <label className="block text-[11px] font-semibold text-indigo-950">
                공통 무선 인터넷 ID
              </label>
              <input
                type="text"
                required
                value={draftWifiId}
                onChange={(e) => setDraftWifiId(e.target.value)}
                placeholder="예: senWiFi_Free_5G"
                className="mt-1 h-8 w-full rounded-md border border-indigo-200 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-5">
              <label className="block text-[11px] font-semibold text-indigo-950">
                공통 무선 인터넷 비밀번호
              </label>
              <input
                type="text"
                required
                value={draftWifiPw}
                onChange={(e) => setDraftWifiPw(e.target.value)}
                placeholder="예: smg!2026wifi"
                className="mt-1 h-8 w-full rounded-md border border-indigo-200 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={savingWifi}
                className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-md bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5" />
                {savingWifi ? '저장 중...' : '저장'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* [2줄] 3그룹 필터 바(학생/전체 · 교원 · 상태 뱃지) + 검색창 통합 */}
      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          {/* 그룹 1 (학생/전체): [전체] [1학년] [2학년] [3학년] [학생 예비] */}
          <div
            role="tablist"
            aria-label="학생 및 전체 기기 필터"
            className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          >
            {(
              [
                ['ALL', '전체'],
                [1, '1학년'],
                [2, '2학년'],
                [3, '3학년'],
              ] as const
            ).map(([key, label]) => {
              const isLocationScopeActive =
                filter === 'student-spare' ||
                filter === 'teacher' ||
                filter === 'teacher-spare';
              const active =
                key === 'ALL'
                  ? gradeFilter === 'ALL' && !isLocationScopeActive
                  : gradeFilter === key && !isLocationScopeActive;
              const count = gradeCounts[key];
              const isEmpty = key !== 'ALL' && count === 0;
              return (
                <button
                  key={String(key)}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    if (key === 'ALL') {
                      setGradeFilter('ALL');
                      if (
                        isLocationScopeActive ||
                        (gradeFilter === 'ALL' && filter !== 'all')
                      ) {
                        setFilter('all');
                      }
                    } else {
                      setGradeFilter(key);
                      if (isLocationScopeActive) {
                        setFilter('all');
                      }
                    }
                  }}
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : isEmpty
                      ? 'text-slate-400 hover:bg-white/60 hover:text-slate-600'
                      : 'text-slate-700 hover:bg-white/80 hover:text-slate-900'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`font-mono text-[11px] ${
                      active
                        ? 'text-slate-300'
                        : isEmpty
                        ? 'text-slate-300'
                        : 'text-slate-400'
                    }`}
                  >
                    ({count})
                  </span>
                </button>
              );
            })}

            {(() => {
              const active = filter === 'student-spare';
              const count = counts['student-spare'];
              const isEmpty = count === 0;
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    const nextFilter = filter === 'student-spare' ? 'all' : 'student-spare';
                    setFilter(nextFilter);
                    if (nextFilter === 'student-spare') {
                      setGradeFilter('ALL');
                    }
                  }}
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : isEmpty
                      ? 'text-slate-400 hover:bg-white/60 hover:text-slate-600'
                      : 'text-slate-700 hover:bg-white/80 hover:text-slate-900'
                  }`}
                >
                  <span>학생 예비</span>
                  <span
                    className={`font-mono text-[11px] ${
                      active
                        ? 'text-slate-300'
                        : isEmpty
                        ? 'text-slate-300'
                        : 'text-slate-400'
                    }`}
                  >
                    ({count})
                  </span>
                </button>
              );
            })()}
          </div>

          <div aria-hidden="true" className="hidden h-5 w-px bg-slate-200 sm:block" />

          {/* 그룹 2 (교원): [교원] [교원 예비] */}
          <div
            role="group"
            aria-label="교원 기기 필터"
            className="inline-flex items-center gap-0.5 rounded-lg border border-indigo-200/80 bg-indigo-50/60 p-0.5"
          >
            {(
              [
                [
                  'teacher',
                  '교원',
                  'text-indigo-800 hover:bg-white/80 hover:text-indigo-950',
                  'bg-indigo-600 text-white shadow-xs',
                ],
                [
                  'teacher-spare',
                  '교원 예비',
                  'text-slate-700 hover:bg-white/80 hover:text-slate-900',
                  'bg-slate-700 text-white shadow-xs',
                ],
              ] as const
            ).map(([key, label, idleTone, activeTone]) => {
              const active = filter === key;
              const count = counts[key];
              const isEmpty = count === 0;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    const nextFilter = filter === key ? 'all' : key;
                    setFilter(nextFilter);
                    if (nextFilter !== 'all') {
                      setGradeFilter('ALL');
                    }
                  }}
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    active
                      ? activeTone
                      : isEmpty
                      ? 'text-slate-400 hover:bg-white/60 hover:text-slate-600'
                      : idleTone
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`font-mono text-[11px] ${
                      active ? 'text-white/80' : isEmpty ? 'text-slate-300' : 'opacity-70'
                    }`}
                  >
                    ({count})
                  </span>
                </button>
              );
            })}
          </div>

          <div aria-hidden="true" className="hidden h-5 w-px bg-slate-200 sm:block" />

          {/* 그룹 3 (상태 뱃지): [IP 경고] [고장·수리] [미배정] */}
          <div
            role="group"
            aria-label="상태 필터"
            className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200/80 bg-slate-50/70 px-1.5 py-0.5"
          >
            {(
              [
                ['ip-warning', 'IP 경고', 'border-red-200 bg-red-50 text-red-700', 'bg-red-600 text-white border-red-600'],
                ['faulty', '고장·수리', 'border-amber-200 bg-amber-50 text-amber-800', 'bg-amber-500 text-white border-amber-500'],
                ['unassigned', '미배정', 'border-indigo-200 bg-indigo-50 text-indigo-700', 'bg-indigo-600 text-white border-indigo-600'],
              ] as const
            ).map(([key, label, idleTone, activeTone]) => {
              const active = filter === key;
              const count = counts[key];
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(filter === key ? 'all' : key)}
                  className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    active
                      ? activeTone
                      : count > 0
                      ? `${idleTone} hover:brightness-95`
                      : 'border-slate-200 bg-white text-slate-400 hover:bg-slate-50 hover:text-slate-600'
                  }`}
                >
                  <span>{label}</span>
                  <span className={`font-mono ${active ? 'text-white/85' : 'opacity-75'}`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 우측: 검색창 */}
        <div className="relative w-full xl:w-80 xl:shrink-0">
          <QrCode className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="학번, 이름/초성, 과, IP, 관리번호, 시리얼, 비고"
            className="h-9 w-full rounded-lg border border-slate-200 bg-white pr-8 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="검색어 지우기"
              title="검색어 지우기"
              className="absolute top-1/2 right-2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* [3줄] 세부 필터 + 보기 전환 + 내보내기 드롭다운 + 인쇄/PDF */}
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <select
          aria-label="도입연도 필터"
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
        >
          <option value="ALL">도입연도</option>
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
          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
        >
          <option value="ALL">기기종류</option>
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
          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
        >
          <option value="ALL">재학여부</option>
          {availableEnrollments.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setGradeFilter('ALL');
              setYearFilter('ALL');
              setTypeFilter('ALL');
              setEnrollFilter('ALL');
              setQuery('');
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
          >
            <X className="h-3 w-3" />
            필터 초기화
          </button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
            검색 결과 <strong className="font-semibold text-slate-800">{filtered.length}</strong>대
          </span>

          <div
            role="group"
            aria-label="목록 보기 방식"
            className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'list'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="h-3 w-3" />
              목록
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grouped')}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'grouped'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="h-3 w-3" />
              반별
            </button>
          </div>

          {allowExport && (
            <>
              <div ref={exportMenuRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={exportMenuOpen}
                  onClick={() => setExportMenuOpen((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5 text-slate-600" />
                  내보내기
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                      exportMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {exportMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 z-20 mt-1.5 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setExportMenuOpen(false);
                        handleDownloadExcel();
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-emerald-50 hover:text-emerald-900"
                    >
                      <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-600" />
                      <span>엑셀 다운로드 (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setExportMenuOpen(false);
                        handleDownloadCsv();
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                    >
                      <Download className="h-4 w-4 shrink-0 text-slate-500" />
                      <span>CSV 다운로드 (.csv)</span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handlePrintDevices}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-900"
                    >
                      <Printer className="h-4 w-4 shrink-0 text-blue-600" />
                      <span>PDF / 인쇄 (A4 가로)</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handlePrintDevices}
                title="A4 가로 인쇄 또는 PDF로 저장"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-3.5 w-3.5 text-slate-600" />
                인쇄 / PDF
              </button>
            </>
          )}
        </div>
      </div>

      {/* 시트 원본에 특수문자(○, ◯, ●, Ｏ 등) 재학여부가 감지된 경우 최고관리자 전용 1클릭 일괄 정리 바 */}
      {isAdminMaster && nonStandardEnrollmentCount > 0 && onNormalizeSheetEnrollments && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-900 print:hidden">
          <span>
            Google Sheets 원본의 <strong>재학여부</strong>에 특수문자(<code className="font-mono">○</code> 등) 또는 비표준 값이{' '}
            <strong className="font-mono">{nonStandardEnrollmentCount}건</strong> 감지되었습니다. 화면에는 영문{' '}
            <strong className="font-mono">O / X</strong>로 자동 표시되며, 아래 버튼으로 시트 원본도 일괄 정리할 수 있습니다.
          </span>
          <button
            type="button"
            disabled={normalizingEnrollments}
            onClick={async () => {
              setNormalizingEnrollments(true);
              try {
                await onNormalizeSheetEnrollments();
              } finally {
                setNormalizingEnrollments(false);
              }
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-amber-700 px-3 text-[11px] font-semibold text-white hover:bg-amber-800 disabled:opacity-50 whitespace-nowrap"
          >
            {normalizingEnrollments
              ? '시트 일괄 변환 중...'
              : `재학여부 O/X 시트 일괄 변환 (${nonStandardEnrollmentCount}건)`}
          </button>
        </div>
      )}

      {/* Standardized 10-Column Table (Matches CSV/Excel Header Order + Manage Actions) */}
      {(() => {
        const renderSortIcon = (key: SortKey) => {
          if (sortState?.key !== key) {
            return <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400 print:hidden" />;
          }
          return sortState.dir === 'asc' ? (
            <ArrowUp className="h-3.5 w-3.5 shrink-0 text-blue-600 print:hidden" />
          ) : (
            <ArrowDown className="h-3.5 w-3.5 shrink-0 text-blue-600 print:hidden" />
          );
        };

        const getAriaSort = (key: SortKey): 'ascending' | 'descending' | 'none' => {
          if (sortState?.key !== key) return 'none';
          return sortState.dir === 'asc' ? 'ascending' : 'descending';
        };

        const enrollSortTitle =
          sortState?.key !== 'enrollment'
            ? '재학여부 정렬 (클릭: 비재학·X 먼저 보기)'
            : sortState.dir === 'asc'
            ? '현재: 비재학(X) 먼저 보기 (클릭: 재학(O) 먼저 보기)'
            : '현재: 재학(O) 먼저 보기 (클릭: 기본 학번 순)';

        const deptSortTitle =
          sortState?.key !== 'department'
            ? '과(학과) 정렬 (클릭: 가나다 오름차순)'
            : sortState.dir === 'asc'
            ? '현재: 가나다 오름차순 (클릭: 내림차순)'
            : '현재: 가나다 내림차순 (클릭: 기본 학번 순)';

        const noteSortTitle =
          sortState?.key !== 'note'
            ? '비고 정렬 (클릭: 가나다 오름차순)'
            : sortState.dir === 'asc'
            ? '현재: 가나다 오름차순 (클릭: 내림차순)'
            : '현재: 가나다 내림차순 (클릭: 기본 학번 순)';

        const renderTableHeader = () => (
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="px-1.5 py-2.5 text-left whitespace-nowrap">학번</th>
              <th className="px-1.5 py-2.5 text-left whitespace-nowrap">이름</th>
              <th className="max-w-[136px] px-1.5 py-2.5 text-left whitespace-nowrap print:max-w-none">
                이메일
              </th>
              <th className="px-1.5 py-2.5 text-left whitespace-nowrap">IP</th>
              <th className="px-1.5 py-2.5 text-left whitespace-nowrap">관리번호</th>
              <th className="px-1.5 py-2.5 text-left whitespace-nowrap">시리얼번호</th>
              <th
                aria-sort={getAriaSort('enrollment')}
                className={`px-1.5 py-2.5 text-left whitespace-nowrap transition-colors ${
                  sortState?.key === 'enrollment' ? 'bg-blue-50/70 text-blue-700 print:bg-transparent print:text-slate-900' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleToggleSort('enrollment')}
                  title={enrollSortTitle}
                  className="inline-flex items-center gap-0.5 font-semibold hover:text-blue-700 focus:outline-none whitespace-nowrap"
                >
                  <span>재학여부</span>
                  {renderSortIcon('enrollment')}
                </button>
              </th>
              <th className="max-w-[112px] px-1.5 py-2.5 text-left whitespace-nowrap print:max-w-none">
                기기종류
              </th>
              <th
                aria-sort={getAriaSort('department')}
                className={`max-w-[104px] px-1.5 py-2.5 text-left whitespace-nowrap transition-colors print:max-w-none ${
                  sortState?.key === 'department' ? 'bg-blue-50/70 text-blue-700 print:bg-transparent print:text-slate-900' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleToggleSort('department')}
                  title={deptSortTitle}
                  className="inline-flex items-center gap-0.5 font-semibold hover:text-blue-700 focus:outline-none whitespace-nowrap"
                >
                  <span>과</span>
                  {renderSortIcon('department')}
                </button>
              </th>
              <th
                aria-sort={getAriaSort('note')}
                className={`max-w-[144px] px-1.5 py-2.5 text-left whitespace-nowrap transition-colors print:max-w-none ${
                  sortState?.key === 'note' ? 'bg-blue-50/70 text-blue-700 print:bg-transparent print:text-slate-900' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleToggleSort('note')}
                  title={noteSortTitle}
                  className="inline-flex items-center gap-0.5 font-semibold hover:text-blue-700 focus:outline-none whitespace-nowrap"
                >
                  <span>비고</span>
                  {renderSortIcon('note')}
                </button>
              </th>
              <th className="px-1.5 py-2.5 text-right whitespace-nowrap print:hidden">관리</th>
            </tr>
          </thead>
        );

        const renderRow = (d: DeviceRecord) => {
          const anomalies = anomalyMap.get(d.deviceId);
          const canSwap = d.location === '교실' && studentSpareCount > 0;
          const isStudentSpareRow = isStudentSpareDevice(d);
          const isTeacherRow = isTeacherAssignedDevice(d);
          const isTeacherSpareRow = isTeacherSpareDevice(d);
          const isTeacherAnyRow = isTeacherRow || isTeacherSpareRow;
          const displayEnroll = isTeacherAnyRow
            ? ''
            : normalizeEnrollmentStatus(d.enrollmentStatus);
          const enrollRank = getEnrollmentRank(displayEnroll);
          const isEnrolledActive = !isTeacherAnyRow && enrollRank === 1;
          const inactiveStudent = !isTeacherAnyRow && enrollRank === 0;
          const displaySid = isTeacherAnyRow
            ? '-'
            : String(d.studentId || '').trim() || getDisplayStudentId(d) || '-';
          const displayDeviceModel = getDisplayDeviceType(d) || '-';
          const isUnassigned = isUnassignedDeviceId(d.deviceId) || d.status === '미배정';
          const isFaultyRow = isFaultyOrRepairStatus(d.status);

          return (
            <tr
              key={d.deviceId}
              className={
                anomalies?.length || inactiveStudent
                  ? 'bg-red-50/25 hover:bg-red-50/40 print:bg-transparent'
                  : isFaultyRow
                  ? 'bg-amber-50/25 hover:bg-amber-50/40 print:bg-transparent'
                  : 'hover:bg-slate-50/70'
              }
            >
              {/* 1. 학번 (배치 위치별 뱃지 표시) */}
              <td className="px-1.5 py-2 text-left align-middle font-mono text-xs font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                {isTeacherRow ? (
                  <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-indigo-700 whitespace-nowrap">
                    교원
                  </span>
                ) : isTeacherSpareRow ? (
                  <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                    교원예비
                  </span>
                ) : isStudentSpareRow ? (
                  displaySid === '-' ? (
                    <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-amber-800 whitespace-nowrap">
                      학생예비
                    </span>
                  ) : (
                    <div className="inline-flex items-center gap-1">
                      <span>{displaySid}</span>
                      <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-1 py-0.5 font-sans text-[10px] leading-none font-semibold text-amber-800 whitespace-nowrap">
                        예비
                      </span>
                    </div>
                  )
                ) : (
                  displaySid
                )}
              </td>

              {/* 2. 이름 */}
              <td className="px-1.5 py-2 text-left align-middle text-[13px] font-semibold text-slate-900 whitespace-nowrap">
                {d.studentName || '-'}
              </td>

              {/* 3. 이메일 (별도 컬럼, 가로 스크롤 방지용 컴팩트 너비) */}
              <td
                className="max-w-[136px] px-1.5 py-2 text-left align-middle font-mono text-xs text-slate-600 print:max-w-none"
                title={d.email || undefined}
              >
                {d.email ? (
                  <span className="block truncate print:whitespace-normal print:break-all">
                    {d.email}
                  </span>
                ) : (
                  <span className="text-slate-300">-</span>
                )}
              </td>

              {/* 4. IP (누락·중복 경고 배지 포함) */}
              <td className="px-1.5 py-2 text-left align-middle whitespace-nowrap">
                <div className="flex flex-wrap items-center gap-1">
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      anomalies?.length
                        ? 'text-red-700'
                        : !d.ip
                        ? 'text-slate-400'
                        : 'text-slate-900'
                    }`}
                  >
                    {d.ip || '-'}
                  </span>
                  <span className="print:hidden">
                    <IpWarningBadges anomalies={anomalies} />
                  </span>
                </div>
              </td>

              {/* 5. 관리번호 */}
              <td className="px-1.5 py-2 text-left align-middle whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onOpenDetail(d)}
                  title={isUnassignedDeviceId(d.deviceId) ? `임시 관리키: ${d.deviceId}` : undefined}
                  className={
                    isUnassignedDeviceId(d.deviceId)
                      ? 'inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                      : 'font-mono text-xs font-semibold text-slate-900 underline-offset-2 hover:text-blue-700 hover:underline'
                  }
                >
                  {isUnassignedDeviceId(d.deviceId) ? '미배정' : d.deviceId}
                </button>
              </td>

              {/* 6. 시리얼번호 */}
              <td className="px-1.5 py-2 text-left align-middle font-mono text-xs text-slate-600 whitespace-nowrap">
                {d.serial || '-'}
              </td>

              {/* 7. 재학여부 (정규화된 영문 'O'/'X' 표시, 교원 기기는 '-' 표시) */}
              <td className="px-1.5 py-2 text-left align-middle whitespace-nowrap">
                {!isTeacherAnyRow && displayEnroll ? (
                  <span
                    className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-xs font-semibold whitespace-nowrap ${
                      isEnrolledActive
                        ? 'bg-emerald-50 text-emerald-700'
                        : inactiveStudent
                        ? 'bg-red-100 text-red-700'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {displayEnroll}
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">-</span>
                )}
              </td>

              {/* 8. 기기종류 */}
              <td
                className="max-w-[112px] px-1.5 py-2 text-left align-middle text-xs font-medium text-slate-800 print:max-w-none"
                title={displayDeviceModel !== '-' ? displayDeviceModel : undefined}
              >
                <span className="block truncate print:whitespace-normal">
                  {displayDeviceModel}
                </span>
              </td>

              {/* 9. 과 (학과 — 비고와 완전 분리) */}
              <td
                className="max-w-[104px] px-1.5 py-2 text-left align-middle text-xs font-medium text-slate-700 print:max-w-none"
                title={d.department || undefined}
              >
                {d.department ? (
                  <span className="block truncate print:whitespace-normal">
                    {d.department}
                  </span>
                ) : (
                  <span className="text-slate-300">-</span>
                )}
              </td>

              {/* 10. 비고 (순수 메모 전용 + 마우스 호버 전체 툴팁) */}
              <td
                className="max-w-[144px] px-1.5 py-2 text-left align-middle text-xs text-slate-600 print:max-w-none"
                title={d.note || undefined}
              >
                <div className="flex min-w-0 items-center gap-1">
                  {isUnassigned ? (
                    <span className="inline-flex shrink-0 items-center rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 whitespace-nowrap">
                      미배정
                    </span>
                  ) : (
                    isFaultyRow && (
                      <span
                        className={`inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                          d.status === '수리 대기' || d.status === '수리 중'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-red-200 bg-red-50 text-red-700'
                        }`}
                      >
                        <Wrench className="h-2.5 w-2.5" />
                        {d.status}
                      </span>
                    )
                  )}
                  <span
                    className="block min-w-0 flex-1 truncate print:whitespace-normal"
                    title={d.note || undefined}
                  >
                    {d.note || '-'}
                  </span>
                </div>
              </td>

              {/* 관리 (인쇄 시 숨김) */}
              <td className="px-1.5 py-2 align-middle text-right whitespace-nowrap print:hidden">
                <div className="inline-flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => handleCopy(d)}
                    title={
                      d.email
                        ? `IP, 이메일(${d.email}) 및 공통 무선 인터넷 ID/PW 한 번에 복사`
                        : 'IP 및 공통 무선 인터넷 ID/PW 한 번에 복사'
                    }
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {copiedId === d.deviceId ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        복사됨
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        복사
                      </>
                    )}
                  </button>

                  {isAdminMaster || allowStatusCheck ? (
                    <button
                      type="button"
                      onClick={() => onOpenIpEdit(d)}
                      title={
                        isAdminMaster
                          ? '무선 IP 및 기기 마스터 정보 수정'
                          : '기기 상태 · 구성품 · 비고 체크 (마스터 정보 잠금)'
                      }
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Edit3 className="h-3 w-3" />
                      {isAdminMaster ? '수정' : '상태 체크'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenDetail(d)}
                      title="기기 상세 정보 조회 (읽기 전용)"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Eye className="h-3 w-3" />
                      상세
                    </button>
                  )}

                  {allowSwap && canSwap && (
                    <button
                      type="button"
                      onClick={() => onOpenSwapModal(d)}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-slate-900 px-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      <ArrowRightLeft className="h-3 w-3" />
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
            <div className="space-y-4 print:space-y-3">
              {groupedByClass.map((group) => (
                <section
                  key={group.key}
                  className="devices-print-group overflow-hidden rounded-xl border border-slate-200 bg-white print:overflow-visible"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-4 py-2 print:border-b print:border-slate-300 print:px-1 print:py-1">
                    <h2 className="text-sm font-bold text-slate-900 print:text-xs">{group.label}</h2>
                    <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                      {group.items.length}대
                    </span>
                  </div>
                  <div className="overflow-x-auto print:overflow-visible">
                    <table className="devices-print-table w-full border-collapse text-left text-xs">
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
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white print:overflow-visible print:rounded-none print:border-0">
            <div className="overflow-x-auto print:overflow-visible">
              <table className="devices-print-table w-full border-collapse text-left text-xs">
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
