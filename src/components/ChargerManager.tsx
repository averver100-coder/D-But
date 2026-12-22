import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BatteryCharging,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  GripHorizontal,
  Maximize2,
  Minus,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  ChargerAssetStatus,
  ChargerRecord,
} from '../types';
import {
  downloadChargersExcel,
  downloadChargerTemplateExcel,
  formatKstPrintDateTime,
  parseChargerSpreadsheet,
  parsePurchaseYear,
  ParsedChargerImportResult,
} from '../utils/chargerExcelImport';
import { compareGradeClass } from '../utils/gradeClassSort';

interface ChargerManagerProps {
  chargers: ChargerRecord[];
  onUpsertCharger: (
    charger: ChargerRecord & { originalChargerId?: string }
  ) => Promise<void>;
  onBulkUpsertChargers: (chargers: ChargerRecord[]) => Promise<void>;
  onDeleteCharger: (chargerId: string) => Promise<void>;
}

const DEFAULT_MODEL_SUGGESTIONS = ['S16-30PODG-U', 'PB4-S32W_D', 'PB4-S32W'];
const DEFAULT_MANUFACTURER_SUGGESTIONS = ['등대씨앤씨', '앱코', '삼성', '엔스페이스', '현대', '아라테크'];
const DEFAULT_ROOM_SUGGESTIONS = ['교육정보부', 'IOT 동아리실', '정보지원실', '창고', '보관', '수리'];
const CHARGER_STATUS_OPTIONS: ChargerAssetStatus[] = [
  '정상',
  '점검필요',
  '수리중',
  '일부불량',
  '미사용',
];

type PlacementMode = 'classroom' | 'custom';
type ChargerSortKey =
  | 'chargerId'
  | 'purchaseYear'
  | 'manufacturer'
  | 'location'
  | 'status';
type SortDirection = 'asc' | 'desc';

const STATUS_SORT_ORDER: Record<ChargerAssetStatus, number> = {
  정상: 0,
  점검필요: 1,
  일부불량: 2,
  수리중: 3,
  미사용: 4,
};

function compareChargerById(a: ChargerRecord, b: ChargerRecord): number {
  return (a.chargerId || '').localeCompare(b.chargerId || '', 'ko', {
    numeric: true,
  });
}

function getStatusBadgeStyle(status: ChargerAssetStatus): string {
  switch (status) {
    case '정상':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case '일부불량':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case '점검필요':
      return 'border-orange-200 bg-orange-50 text-orange-800';
    case '수리중':
      return 'border-red-200 bg-red-50 text-red-700';
    case '미사용':
      return 'border-slate-200 bg-slate-100 text-slate-600';
  }
}

function isClassroomCharger(c: ChargerRecord): boolean {
  return c.location === '교실' && c.grade != null && c.classNum != null;
}

function formatChargerLocationLabel(c: ChargerRecord): string {
  if (isClassroomCharger(c)) {
    return `${c.grade}학년 ${c.classNum}반`;
  }
  return c.location || '미지정';
}

function suggestNextChargerId(
  chargers: ChargerRecord[],
  yearStr: string,
  extraUsedId?: string
): string {
  const parsedYear = parsePurchaseYear(yearStr);
  const year = parsedYear ? String(parsedYear) : String(new Date().getFullYear());
  const prefix = `CHG-${year}-`;
  const used = new Set(chargers.map((c) => c.chargerId.trim()));
  if (extraUsedId) used.add(extraUsedId.trim());

  let maxNum = 0;
  for (const id of used) {
    if (id.startsWith(prefix)) {
      const m = id.slice(prefix.length).match(/^(\d+)$/);
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
  }
  let next = Math.max(maxNum + 1, 1);
  let candidate = `${prefix}${String(next).padStart(2, '0')}`;
  while (used.has(candidate)) {
    next += 1;
    candidate = `${prefix}${String(next).padStart(2, '0')}`;
  }
  return candidate;
}

function getNextIdAfterSave(
  chargers: ChargerRecord[],
  justSavedId: string,
  yearStr: string
): string {
  const used = new Set(chargers.map((c) => c.chargerId.trim()));
  used.add(justSavedId.trim());
  const match = justSavedId.trim().match(/^(.*?)(\d+)$/);
  if (match) {
    const [, prefix, numStr] = match;
    let num = Number(numStr) + 1;
    const pad = numStr.length;
    let candidate = `${prefix}${String(num).padStart(pad, '0')}`;
    while (used.has(candidate)) {
      num += 1;
      candidate = `${prefix}${String(num).padStart(pad, '0')}`;
    }
    return candidate;
  }
  return suggestNextChargerId(chargers, yearStr, justSavedId);
}

export function ChargerManager({
  chargers,
  onUpsertCharger,
  onBulkUpsertChargers,
  onDeleteCharger,
}: ChargerManagerProps) {
  const [query, setQuery] = useState('');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [gradeFilter, setGradeFilter] = useState<string>('ALL');
  const [sortState, setSortState] = useState<{
    key: ChargerSortKey;
    dir: SortDirection;
  }>({ key: 'location', dir: 'asc' });

  // Create / Edit modeless floating panel state
  const [panelOpen, setPanelOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [keepOpenOnCreate, setKeepOpenOnCreate] = useState(true);
  const [lastSavedNotice, setLastSavedNotice] = useState('');
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  // Form fields (1:1 matched with 충전함.xlsx)
  const [editingOriginalId, setEditingOriginalId] = useState<string | null>(null);
  const [legacyChargerType, setLegacyChargerType] = useState('');
  const [chargerId, setChargerId] = useState('');
  const [purchaseYear, setPurchaseYear] = useState('2026');
  const [modelName, setModelName] = useState('');
  const [serial, setSerial] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [capacity, setCapacity] = useState('30');
  const [placementMode, setPlacementMode] = useState<PlacementMode>('classroom');
  const [grade, setGrade] = useState('1');
  const [classNum, setClassNum] = useState('1');
  const [customLocation, setCustomLocation] = useState('');
  const [status, setStatus] = useState<ChargerAssetStatus>('정상');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // Bulk Excel/CSV import modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importPreview, setImportPreview] = useState<ParsedChargerImportResult | null>(null);
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<ChargerRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Print timestamp state & body class so A4 landscape print layout activates on this tab
  const [printTimestamp, setPrintTimestamp] = useState(() => formatKstPrintDateTime());

  useEffect(() => {
    document.body.classList.add('charger-print-mode');
    const handleBeforePrint = () => setPrintTimestamp(formatKstPrintDateTime());
    window.addEventListener('beforeprint', handleBeforePrint);
    return () => {
      document.body.classList.remove('charger-print-mode');
      window.removeEventListener('beforeprint', handleBeforePrint);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteTarget) {
        setDeleteTarget(null);
      } else if (importModalOpen) {
        setImportModalOpen(false);
      } else if (panelOpen) {
        setPanelOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panelOpen, importModalOpen, deleteTarget]);

  // Clamp floating panel back into viewport on resize
  useEffect(() => {
    if (!panelPos || !panelOpen) return;
    const handleResize = () => {
      const rect = panelRef.current?.getBoundingClientRect();
      const width = rect?.width ?? 460;
      const height = rect?.height ?? 80;
      setPanelPos((prev) => {
        if (!prev) return prev;
        const maxX = Math.max(8, window.innerWidth - width - 8);
        const maxY = Math.max(
          8,
          window.innerHeight - Math.min(height, window.innerHeight - 16) - 8
        );
        return {
          x: Math.min(Math.max(8, prev.x), maxX),
          y: Math.min(Math.max(8, prev.y), maxY),
        };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [panelPos, panelOpen]);

  // Handle pointer drag for floating panel header
  useEffect(() => {
    if (!dragging) return;
    const handlePointerMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const maxX = Math.max(8, window.innerWidth - ds.width - 8);
      const maxY = Math.max(
        8,
        window.innerHeight - Math.min(ds.height, window.innerHeight - 16) - 8
      );
      const nextX = Math.min(Math.max(8, e.clientX - ds.offsetX), maxX);
      const nextY = Math.min(Math.max(8, e.clientY - ds.offsetY), maxY);
      setPanelPos({ x: nextX, y: nextY });
    };
    const handlePointerUp = () => {
      dragStateRef.current = null;
      setDragging(false);
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [dragging]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragStateRef.current = {
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
    };
    setPanelPos({ x: rect.left, y: rect.top });
    setDragging(true);
  };

  const availableYears = useMemo(() => {
    const set = new Set<number>();
    for (const c of chargers) {
      if (c.purchaseYear) set.add(c.purchaseYear);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [chargers]);

  const modelSuggestions = useMemo(() => {
    const set = new Set<string>(DEFAULT_MODEL_SUGGESTIONS);
    for (const c of chargers) {
      if (c.modelName?.trim()) set.add(c.modelName.trim());
    }
    return Array.from(set);
  }, [chargers]);

  const manufacturerSuggestions = useMemo(() => {
    const set = new Set<string>(DEFAULT_MANUFACTURER_SUGGESTIONS);
    for (const c of chargers) {
      if (c.manufacturer?.trim()) set.add(c.manufacturer.trim());
    }
    return Array.from(set);
  }, [chargers]);

  const roomSuggestions = useMemo(() => {
    const set = new Set<string>(DEFAULT_ROOM_SUGGESTIONS);
    for (const c of chargers) {
      if (c.location && c.location !== '교실') {
        set.add(c.location.trim());
      }
    }
    return Array.from(set);
  }, [chargers]);

  const summary = useMemo(() => {
    const classroomCount = chargers.filter((c) => isClassroomCharger(c)).length;
    const customRoomCount = chargers.length - classroomCount;
    const warningCount = chargers.filter(
      (c) => c.status !== '정상' && c.status !== '미사용'
    ).length;
    return {
      total: chargers.length,
      classroomCount,
      customRoomCount,
      warningCount,
    };
  }, [chargers]);

  const filteredChargers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chargers
      .filter((c) => {
        if (yearFilter !== 'ALL' && String(c.purchaseYear ?? '') !== yearFilter) {
          return false;
        }
        if (statusFilter !== 'ALL' && c.status !== statusFilter) {
          return false;
        }
        if (gradeFilter === 'CUSTOM') {
          if (isClassroomCharger(c)) return false;
        } else if (gradeFilter !== 'ALL') {
          if (!isClassroomCharger(c) || String(c.grade ?? '') !== gradeFilter) {
            return false;
          }
        }
        if (!q) return true;
        const locLabel = isClassroomCharger(c)
          ? `${c.grade}학년 ${c.classNum}반 ${c.grade}-${c.classNum}`
          : c.location || '';
        return (
          c.chargerId.toLowerCase().includes(q) ||
          c.modelName.toLowerCase().includes(q) ||
          (c.serial || '').toLowerCase().includes(q) ||
          c.manufacturer.toLowerCase().includes(q) ||
          (c.chargerType || '').toLowerCase().includes(q) ||
          c.note.toLowerCase().includes(q) ||
          locLabel.toLowerCase().includes(q) ||
          String(c.purchaseYear ?? '').includes(q)
        );
      })
      .sort((a, b) => {
        const mult = sortState.dir === 'asc' ? 1 : -1;

        if (sortState.key === 'chargerId') {
          return compareChargerById(a, b) * mult;
        }

        if (sortState.key === 'purchaseYear') {
          const ya = a.purchaseYear;
          const yb = b.purchaseYear;
          if (ya == null && yb == null) return compareChargerById(a, b);
          if (ya == null) return 1;
          if (yb == null) return -1;
          if (ya !== yb) return (ya - yb) * mult;
          return compareChargerById(a, b);
        }

        if (sortState.key === 'manufacturer') {
          const ma = (a.manufacturer || '').trim();
          const mb = (b.manufacturer || '').trim();
          if (!ma && !mb) return compareChargerById(a, b);
          if (!ma) return 1;
          if (!mb) return -1;
          const mDiff = ma.localeCompare(mb, 'ko');
          if (mDiff !== 0) return mDiff * mult;
          const modelDiff = (a.modelName || '').localeCompare(
            b.modelName || '',
            'ko',
            { numeric: true }
          );
          if (modelDiff !== 0) return modelDiff * mult;
          return compareChargerById(a, b);
        }

        if (sortState.key === 'status') {
          const sa = STATUS_SORT_ORDER[a.status] ?? 99;
          const sb = STATUS_SORT_ORDER[b.status] ?? 99;
          if (sa !== sb) return (sa - sb) * mult;
          return compareChargerById(a, b);
        }

        // Default: 배치 학급 / 위치 (교실 학년·반 숫자 순 우선 -> 기타 부서·특별실 가나다 순)
        const aClass = isClassroomCharger(a);
        const bClass = isClassroomCharger(b);
        let locCmp = 0;
        if (aClass && !bClass) locCmp = -1;
        else if (!aClass && bClass) locCmp = 1;
        else if (aClass && bClass) locCmp = compareGradeClass(a, b);
        else locCmp = (a.location || '').localeCompare(b.location || '', 'ko');
        if (locCmp !== 0) return locCmp * mult;
        return compareChargerById(a, b);
      });
  }, [chargers, query, yearFilter, statusFilter, gradeFilter, sortState]);

  const handleToggleSort = (key: ChargerSortKey) => {
    setSortState((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' }
    );
  };

  const renderSortIcon = (key: ChargerSortKey) => {
    if (sortState.key !== key) {
      return <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />;
    }
    return sortState.dir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5 shrink-0 text-blue-600" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 shrink-0 text-blue-600" />
    );
  };

  const getAriaSort = (key: ChargerSortKey): 'ascending' | 'descending' | 'none' => {
    if (sortState.key !== key) return 'none';
    return sortState.dir === 'asc' ? 'ascending' : 'descending';
  };

  const openCreateModal = () => {
    const defaultYear = '2026';
    setEditingOriginalId(null);
    setLegacyChargerType('');
    setChargerId(suggestNextChargerId(chargers, defaultYear));
    setPurchaseYear(defaultYear);
    setModelName('');
    setSerial('');
    setManufacturer('');
    setCapacity('30');
    setPlacementMode('classroom');
    setGrade('1');
    setClassNum('1');
    setCustomLocation('');
    setStatus('정상');
    setNote('');
    setFormError('');
    setLastSavedNotice('');
    setMinimized(false);
    setPanelOpen(true);
  };

  const openEditModal = (c: ChargerRecord) => {
    const classroom = isClassroomCharger(c);
    setEditingOriginalId(c.chargerId);
    setLegacyChargerType(c.chargerType || '');
    setChargerId(c.chargerId);
    setPurchaseYear(c.purchaseYear ? String(c.purchaseYear) : '');
    setModelName(c.modelName || '');
    setSerial(c.serial || '');
    setManufacturer(c.manufacturer || '');
    setCapacity(String(c.capacity || 30));
    setPlacementMode(classroom ? 'classroom' : 'custom');
    setGrade(String(c.grade ?? 1));
    setClassNum(String(c.classNum ?? 1));
    setCustomLocation(classroom ? '' : c.location || '');
    setStatus(c.status);
    setNote(c.note || '');
    setFormError('');
    setLastSavedNotice('');
    setMinimized(false);
    setPanelOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanId = chargerId.trim();
    if (!cleanId) {
      setFormError('관리번호를 입력해 주세요.');
      return;
    }
    if (!modelName.trim()) {
      setFormError('모델명을 입력해 주세요.');
      return;
    }
    if (!manufacturer.trim()) {
      setFormError('제조사를 입력해 주세요.');
      return;
    }

    const parsedYear = purchaseYear.trim() ? parsePurchaseYear(purchaseYear) : null;
    if (purchaseYear.trim() && (parsedYear === null || parsedYear < 2015 || parsedYear > 2040)) {
      setFormError('도입연도를 올바르게 입력해 주세요. (예: 2026 또는 2026년도)');
      return;
    }

    const parsedCapacity = Number(capacity);
    if (!Number.isFinite(parsedCapacity) || parsedCapacity <= 0) {
      setFormError('수납 가능 대수는 1 이상의 숫자로 입력해 주세요.');
      return;
    }

    let finalLocation = '교실';
    let finalGrade: number | null = null;
    let finalClassNum: number | null = null;

    if (placementMode === 'classroom') {
      const g = Number(grade);
      const c = Number(classNum);
      if (!Number.isInteger(g) || g < 1 || g > 3 || !Number.isInteger(c) || c < 1 || c > 20) {
        setFormError('교실 배치 시 학년(1~3)과 반(1~20)을 올바르게 입력해 주세요.');
        return;
      }
      finalLocation = '교실';
      finalGrade = g;
      finalClassNum = c;
    } else {
      const custom = customLocation.trim();
      if (!custom) {
        setFormError('부서·특별실 또는 기타 위치 명칭을 입력해 주세요.');
        return;
      }
      finalLocation = custom;
      finalGrade = null;
      finalClassNum = null;
    }

    setSaving(true);
    setLastSavedNotice('');
    try {
      const isCreate = !editingOriginalId;
      await onUpsertCharger({
        originalChargerId: editingOriginalId ?? undefined,
        chargerId: cleanId,
        purchaseYear: parsedYear,
        chargerType: legacyChargerType,
        manufacturer: manufacturer.trim(),
        modelName: modelName.trim(),
        serial: serial.trim(),
        capacity: Math.round(parsedCapacity),
        location: finalLocation,
        grade: finalGrade,
        classNum: finalClassNum,
        status,
        note: note.trim(),
      });

      if (isCreate && keepOpenOnCreate) {
        // 연속 등록 모드: 연도·모델·제조사·수납대수·위치 유형은 유지하고 다음 입력을 준비
        setChargerId(getNextIdAfterSave(chargers, cleanId, purchaseYear));
        setSerial('');
        if (placementMode === 'classroom') {
          const nextClass = Number(classNum) + 1;
          if (Number.isInteger(nextClass) && nextClass >= 1 && nextClass <= 20) {
            setClassNum(String(nextClass));
          }
        }
        setStatus('정상');
        setNote('');
        setLastSavedNotice(`${cleanId} 등록 완료 — 이어서 다음 충전함을 입력하세요.`);
      } else {
        setPanelOpen(false);
        setLastSavedNotice('');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '충전함 저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDeleteCharger(deleteTarget.chargerId);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const openImportModal = () => {
    setImportFileName('');
    setImportPreview(null);
    setImportError('');
    setImportModalOpen(true);
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportFileName(file.name);
    setImportError('');
    setImportPreview(null);
    try {
      const parsed = await parseChargerSpreadsheet(file, chargers);
      setImportPreview(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : '엑셀/CSV 파일을 읽지 못했습니다.'
      );
    }
  };

  const handleRunBulkImport = async () => {
    if (!importPreview || importPreview.items.length === 0) return;
    setImporting(true);
    setImportError('');
    try {
      await onBulkUpsertChargers(importPreview.items);
      setImportModalOpen(false);
      setImportPreview(null);
      setImportFileName('');
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : '충전함 일괄 등록 중 오류가 발생했습니다.'
      );
    } finally {
      setImporting(false);
    }
  };

  const filteredSummary = useMemo(() => {
    const classroom = filteredChargers.filter((c) => isClassroomCharger(c)).length;
    return {
      total: filteredChargers.length,
      classroom,
      other: filteredChargers.length - classroom,
    };
  }, [filteredChargers]);

  const handleExportExcel = () => {
    if (filteredChargers.length === 0) return;
    downloadChargersExcel(filteredChargers);
  };

  const handlePrintPdf = () => {
    setPrintTimestamp(formatKstPrintDateTime());
    window.setTimeout(() => {
      window.print();
    }, 50);
  };

  return (
    <>
      <div className="charger-no-print overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* Header Bar */}
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
              <BatteryCharging className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                연도별 충전함 관리 ({summary.total}대)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                교실 배치 {summary.classroomCount}대 · 부서·특별실 {summary.customRoomCount}대 · 점검/이상 {summary.warningCount}대 —{' '}
                <span className="font-mono">Chargers</span> 시트와 실시간 연동됩니다.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filteredChargers.length === 0}
              onClick={handleExportExcel}
              title="현재 검색·필터·정렬된 목록을 충전함.xlsx 양식으로 다운로드"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              엑셀 내보내기
            </button>

            <button
              type="button"
              disabled={filteredChargers.length === 0}
              onClick={handlePrintPdf}
              title="A4 가로 방향으로 인쇄 또는 PDF 저장"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5 text-slate-600" />
              PDF / 인쇄
            </button>

            <button
              type="button"
              onClick={openImportModal}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 text-blue-600" />
              엑셀/CSV 일괄 등록
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              충전함 등록
            </button>
          </div>
        </div>

      {/* Filter & Search Toolbar */}
      <div className="grid grid-cols-1 gap-2.5 border-b border-slate-100 bg-slate-50/70 px-5 py-3.5 md:grid-cols-12">
        <div className="relative md:col-span-5">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="관리번호, 모델명, 시리얼번호, 제조사, 학년/반·부서, 비고 검색"
            className="h-10 w-full rounded-lg border border-slate-200 bg-white pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="md:col-span-2">
          <select
            aria-label="도입연도 필터"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">전체 연도</option>
            {availableYears.map((y) => (
              <option key={y} value={String(y)}>
                {y}년형
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <select
            aria-label="상태 필터"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">전체 상태</option>
            {CHARGER_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <select
            aria-label="배치 학년 및 위치 필터"
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">전체 학년 · 위치</option>
            <option value="1">1학년 교실</option>
            <option value="2">2학년 교실</option>
            <option value="3">3학년 교실</option>
            <option value="CUSTOM">부서 · 특별실 / 기타</option>
          </select>
        </div>
      </div>

      {/* Table */}
      {filteredChargers.length === 0 ? (
        <div className="p-10 text-center">
          <p className="text-sm text-slate-500">
            {chargers.length === 0
              ? '등록된 충전함이 없습니다. 개별 등록하거나 엑셀 파일로 일괄 등록해 주세요.'
              : '검색·필터 조건에 맞는 충전함이 없습니다.'}
          </p>
          {chargers.length === 0 && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={openImportModal}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5 text-emerald-600" />
                엑셀/CSV 일괄 등록
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                충전함 등록
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th
                  aria-sort={getAriaSort('chargerId')}
                  className={`px-5 py-3 whitespace-nowrap transition-colors ${
                    sortState.key === 'chargerId' ? 'bg-blue-50/70 text-blue-700' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleSort('chargerId')}
                    title="관리번호 순 정렬 (자연어 숫자)"
                    className="inline-flex cursor-pointer items-center gap-1 font-semibold hover:text-blue-700 focus:outline-none whitespace-nowrap"
                  >
                    <span>관리번호</span>
                    {renderSortIcon('chargerId')}
                  </button>
                </th>
                <th
                  aria-sort={getAriaSort('purchaseYear')}
                  className={`px-4 py-3 whitespace-nowrap transition-colors ${
                    sortState.key === 'purchaseYear' ? 'bg-blue-50/70 text-blue-700' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleSort('purchaseYear')}
                    title="도입연도 순 정렬"
                    className="inline-flex cursor-pointer items-center gap-1 font-semibold hover:text-blue-700 focus:outline-none whitespace-nowrap"
                  >
                    <span>도입연도</span>
                    {renderSortIcon('purchaseYear')}
                  </button>
                </th>
                <th
                  aria-sort={getAriaSort('manufacturer')}
                  className={`px-4 py-3 whitespace-nowrap transition-colors ${
                    sortState.key === 'manufacturer' ? 'bg-blue-50/70 text-blue-700' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleSort('manufacturer')}
                    title="제조사 가나다 순 정렬 (동일 제조사는 모델명 순)"
                    className="inline-flex cursor-pointer items-center gap-1 font-semibold hover:text-blue-700 focus:outline-none whitespace-nowrap"
                  >
                    <span>모델명 · 제조사</span>
                    {renderSortIcon('manufacturer')}
                  </button>
                </th>
                <th className="px-4 py-3 whitespace-nowrap">시리얼번호</th>
                <th className="w-[92px] px-5 py-3 text-center whitespace-nowrap">용량</th>
                <th
                  aria-sort={getAriaSort('location')}
                  className={`py-3 pr-4 pl-8 whitespace-nowrap transition-colors ${
                    sortState.key === 'location' ? 'bg-blue-50/70 text-blue-700' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleSort('location')}
                    title="배치 학급(학년·반) 우선, 부서·특별실 가나다 순 정렬"
                    className="inline-flex cursor-pointer items-center gap-1 font-semibold hover:text-blue-700 focus:outline-none whitespace-nowrap"
                  >
                    <span>배치 학급 / 위치</span>
                    {renderSortIcon('location')}
                  </button>
                </th>
                <th
                  aria-sort={getAriaSort('status')}
                  className={`px-4 py-3 whitespace-nowrap transition-colors ${
                    sortState.key === 'status' ? 'bg-blue-50/70 text-blue-700' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleSort('status')}
                    title="상태 우선순위 순 정렬 (정상 → 점검필요 → 일부불량 → 수리중 → 미사용)"
                    className="inline-flex cursor-pointer items-center gap-1 font-semibold hover:text-blue-700 focus:outline-none whitespace-nowrap"
                  >
                    <span>상태</span>
                    {renderSortIcon('status')}
                  </button>
                </th>
                <th className="px-4 py-3 whitespace-nowrap">비고</th>
                <th className="px-5 py-3 text-right whitespace-nowrap">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredChargers.map((c) => {
                const isWarning = c.status !== '정상' && c.status !== '미사용';
                const isEditingRow = panelOpen && editingOriginalId === c.chargerId;
                const classroom = isClassroomCharger(c);
                return (
                  <tr
                    key={c.chargerId}
                    className={`transition-colors ${
                      isEditingRow
                        ? 'bg-blue-50/50 ring-1 ring-inset ring-blue-300'
                        : isWarning
                        ? 'bg-amber-50/20 hover:bg-amber-50/40'
                        : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <td className="px-5 py-3.5 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                      {c.chargerId}
                    </td>

                    <td className="px-4 py-3.5 font-mono text-xs font-semibold text-blue-700 tabular-nums whitespace-nowrap">
                      {c.purchaseYear ? `${c.purchaseYear}년형` : '미등록'}
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-slate-900">
                        {c.modelName || '-'}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {c.manufacturer || '-'}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {c.serial || <span className="text-slate-300">-</span>}
                    </td>

                    <td className="w-[92px] px-5 py-3.5 text-center font-mono text-xs font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                      {c.capacity}대
                    </td>

                    <td className="py-3.5 pr-4 pl-8 whitespace-nowrap">
                      {classroom ? (
                        <span className="text-xs font-semibold text-slate-900 tabular-nums">
                          {formatChargerLocationLabel(c)}
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${
                            c.location === '수리'
                              ? 'bg-red-50 text-red-700'
                              : c.location === '보관'
                              ? 'bg-slate-100 text-slate-700'
                              : 'bg-indigo-50 text-indigo-700'
                          }`}
                        >
                          {c.location || '미지정'}
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold ${getStatusBadgeStyle(
                          c.status
                        )}`}
                      >
                        {c.status === '정상' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <Wrench className="h-3 w-3" />
                        )}
                        {c.status}
                      </span>
                    </td>

                    <td className="max-w-[200px] px-4 py-3.5 text-xs text-slate-600">
                      <span className="line-clamp-2" title={c.note}>
                        {c.note || <span className="text-slate-300">-</span>}
                      </span>
                    </td>

                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(c)}
                          className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Pencil className="h-3.5 w-3.5 text-slate-500" />
                          수정
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(c)}
                          aria-label={`${c.chargerId} 삭제`}
                          className="inline-flex h-9 items-center gap-1 rounded-lg border border-red-200 bg-red-50/70 px-2.5 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          삭제
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Charger Modeless Floating Panel */}
      {panelOpen && (
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="false"
          aria-label={editingOriginalId ? '충전함 정보 수정' : '신규 충전함 등록'}
          style={
            panelPos
              ? { left: `${panelPos.x}px`, top: `${panelPos.y}px` }
              : undefined
          }
          className={`fixed z-40 flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ${
            panelPos ? '' : 'right-5 bottom-5'
          } ${
            minimized
              ? 'w-[calc(100vw-2rem)] sm:w-[360px]'
              : 'max-h-[calc(100vh-2.5rem)] w-[calc(100vw-2rem)] sm:w-[460px]'
          } ${dragging ? 'select-none opacity-95' : ''}`}
        >
          {/* Draggable Header Bar */}
          <div
            onPointerDown={handleHeaderPointerDown}
            className="flex shrink-0 cursor-move select-none items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 touch-none"
          >
            <div className="flex min-w-0 items-center gap-2">
              <GripHorizontal className="h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h3 className="truncate text-sm font-bold text-slate-900">
                    {editingOriginalId ? '충전함 정보 수정' : '신규 충전함 등록'}
                  </h3>
                  {minimized && (
                    <span className="truncate rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                      {editingOriginalId || chargerId || '작성 중'}
                    </span>
                  )}
                </div>
                {!minimized && (
                  <p className="truncate text-[11px] text-slate-500">
                    열어둔 채로 뒤쪽 목록 검색·필터를 자유롭게 이용할 수 있습니다.
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setMinimized((v) => !v)}
                aria-label={minimized ? '펼치기' : '최소화'}
                title={minimized ? '펼치기' : '최소화'}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
              >
                {minimized ? (
                  <Maximize2 className="h-3.5 w-3.5" />
                ) : (
                  <Minus className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                aria-label="닫기"
                title="닫기"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {!minimized && (
            <form onSubmit={handleSubmit} className="overflow-y-auto px-4 py-4 space-y-3">
              {lastSavedNotice && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    {lastSavedNotice}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLastSavedNotice('')}
                    aria-label="알림 닫기"
                    className="rounded p-0.5 text-emerald-600 hover:bg-emerald-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Row 1: 관리번호 | 도입연도 */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    관리번호 (<span className="font-mono">chargerId</span>)
                  </label>
                  <input
                    type="text"
                    required
                    value={chargerId}
                    onChange={(e) => setChargerId(e.target.value)}
                    placeholder="예: CHG-2026-01"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">도입연도</label>
                  <input
                    type="text"
                    value={purchaseYear}
                    onChange={(e) => setPurchaseYear(e.target.value)}
                    placeholder="예: 2026 또는 2026년도"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Row 2: 모델명 | 시리얼번호 */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">모델명</label>
                  <input
                    type="text"
                    required
                    list="charger-model-options"
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    placeholder="예: S16-30PODG-U"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <datalist id="charger-model-options">
                    {modelSuggestions.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">시리얼번호</label>
                  <input
                    type="text"
                    value={serial}
                    onChange={(e) => setSerial(e.target.value)}
                    placeholder="예: 1, 4523, 2112"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Row 3: 제조사 | 수납 가능 대수 */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">제조사</label>
                  <input
                    type="text"
                    required
                    list="charger-manufacturer-options"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    placeholder="예: 등대씨앤씨, 앱코"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <datalist id="charger-manufacturer-options">
                    {manufacturerSuggestions.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    수납 가능 대수
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={100}
                    value={capacity}
                    onChange={(e) => setCapacity(e.target.value)}
                    placeholder="30"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Row 4: 배치 구분 (교실 vs 부서·특별실/기타) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">
                    배치 구분 (위치 유형)
                  </span>
                  <div
                    role="group"
                    aria-label="배치 위치 유형"
                    className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => setPlacementMode('classroom')}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        placementMode === 'classroom'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      교실(학년·반)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlacementMode('custom')}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        placementMode === 'custom'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      부서·특별실/기타
                    </button>
                  </div>
                </div>

                {placementMode === 'classroom' ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        배치 학년
                      </label>
                      <select
                        value={grade}
                        onChange={(e) => setGrade(e.target.value)}
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      >
                        <option value="1">1학년</option>
                        <option value="2">2학년</option>
                        <option value="3">3학년</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        배치 반
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        required
                        value={classNum}
                        onChange={(e) => setClassNum(e.target.value)}
                        placeholder="1~12"
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600">
                      부서·특별실 / 위치 명칭
                    </label>
                    <input
                      type="text"
                      required
                      list="charger-room-options"
                      value={customLocation}
                      onChange={(e) => setCustomLocation(e.target.value)}
                      placeholder="예: 교육정보부, IOT 동아리실, 정보지원실, 창고"
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                    <datalist id="charger-room-options">
                      {roomSuggestions.map((room) => (
                        <option key={room} value={room} />
                      ))}
                    </datalist>
                  </div>
                )}
              </div>

              {/* Row 5 & 6: 상태 | 비고 */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">상태</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ChargerAssetStatus)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {CHARGER_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">
                    비고 (층수, 포트 불량, 열쇠 보관 등)
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="예: 4층 / 우측 14번 포트 접촉 불량"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {formError && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {formError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                {!editingOriginalId ? (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700 select-none">
                    <input
                      type="checkbox"
                      checked={keepOpenOnCreate}
                      onChange={(e) => setKeepOpenOnCreate(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-blue-500"
                    />
                    계속 등록
                  </label>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    저장 시 창이 자동으로 닫힙니다.
                  </span>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPanelOpen(false)}
                    className="h-9 rounded-lg border border-slate-200 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    닫기
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {saving ? '저장 중...' : editingOriginalId ? '수정 저장' : '충전함 등록'}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Bulk Excel/CSV Import Modal */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => !importing && setImportModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="충전함 엑셀/CSV 일괄 등록"
        >
          <div
            className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  충전함 엑셀 / CSV 일괄 등록
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  <span className="font-mono">충전함.xlsx</span>(&lsquo;연도별 디벗 보관함&rsquo; 시트)의{' '}
                  <span className="font-medium text-slate-700">
                    관리번호 | 연도 | 모델명 | 시리얼번호 | 제조사 | 수납 가능 대수 | 학년/반 | 비고
                  </span>{' '}
                  헤더를 그대로 읽어 <span className="font-mono">Chargers</span> 시트에 일괄 등록합니다.
                </p>
              </div>
              <button
                type="button"
                disabled={importing}
                onClick={() => setImportModalOpen(false)}
                aria-label="닫기"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-600">
                    <FileSpreadsheet className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-800">
                      {importFileName || '업로드할 .xlsx / .xls / .csv 파일을 선택하세요.'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      `3학년 9반`은 교실로, `교육정보부`·`IOT 동아리실` 등은 부서·특별실 위치로 자동 분류됩니다.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadChargerTemplateExcel()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    양식 받기
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleImportFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    파일 선택
                  </button>
                </div>
              </div>

              {importError && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {importError}
                </p>
              )}

              {importPreview && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-700">
                      시트: <strong className="font-semibold text-slate-900">{importPreview.sheetName}</strong>
                    </span>
                    <span className="rounded-md bg-emerald-50 px-2 py-1 font-semibold text-emerald-700 tabular-nums">
                      신규 등록 {importPreview.addedCount}건
                    </span>
                    <span className="rounded-md bg-blue-50 px-2 py-1 font-semibold text-blue-700 tabular-nums">
                      기존 갱신 {importPreview.updatedCount}건
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      (총 {importPreview.items.length}건)
                    </span>
                  </div>

                  {importPreview.detectedColumns.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-700 mr-1">헤더 매핑:</span>
                      {importPreview.detectedColumns.map((col) => (
                        <span
                          key={col.field}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700"
                        >
                          <strong className="text-blue-700">{col.columnLetter}</strong>
                          <span>{col.headerText}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="max-h-[42vh] overflow-auto rounded-xl border border-slate-200">
                    <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-slate-600 shadow-[inset_0_-1px_0_0_#e2e8f0]">
                        <tr>
                          <th className="px-3 py-2 font-semibold">관리번호</th>
                          <th className="px-3 py-2 font-semibold">연도</th>
                          <th className="px-3 py-2 font-semibold">모델명</th>
                          <th className="px-3 py-2 font-semibold">시리얼번호</th>
                          <th className="px-3 py-2 font-semibold">제조사</th>
                          <th className="px-3 py-2 text-right font-semibold">용량</th>
                          <th className="px-3 py-2 font-semibold">배치 위치</th>
                          <th className="px-3 py-2 font-semibold">상태</th>
                          <th className="px-3 py-2 font-semibold">비고</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {importPreview.items.map((item) => (
                          <tr key={item.chargerId} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {item.chargerId}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                              {item.purchaseYear ? `${item.purchaseYear}년형` : '-'}
                            </td>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              {item.modelName || '-'}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                              {item.serial || '-'}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {item.manufacturer || '-'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {item.capacity}대
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {isClassroomCharger(item) ? (
                                <span className="font-semibold text-slate-900">
                                  {formatChargerLocationLabel(item)}
                                </span>
                              ) : (
                                <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">
                                  {item.location}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">{item.status}</td>
                            <td className="px-3 py-2 text-slate-600">{item.note || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                disabled={importing}
                onClick={() => setImportModalOpen(false)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="button"
                disabled={importing || !importPreview || importPreview.items.length === 0}
                onClick={handleRunBulkImport}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {importing
                  ? '일괄 등록 중...'
                  : importPreview
                  ? `${importPreview.items.length}건 일괄 등록 실행`
                  : '일괄 등록 실행'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setDeleteTarget(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-700">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">충전함 삭제 확인</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  <strong className="font-mono text-slate-900">{deleteTarget.chargerId}</strong> (
                  {deleteTarget.manufacturer} {deleteTarget.modelName}) 충전함을 삭제하시겠습니까?
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="h-10 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? '삭제 중...' : '삭제 확인'}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Dedicated A4 Landscape Print / PDF Report Sheet */}
      <section className="charger-print-sheet hidden bg-white text-slate-900">
        <div className="mb-3 flex items-end justify-between border-b-2 border-slate-900 pb-2">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              상일미디어고등학교 디벗 충전함 현황
            </h1>
            <p className="mt-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
              총 {filteredSummary.total}대 · 교실 {filteredSummary.classroom} · 기타 {filteredSummary.other}
              {(yearFilter !== 'ALL' || statusFilter !== 'ALL' || gradeFilter !== 'ALL' || query.trim()) && (
                <span className="ml-2 text-slate-500">
                  (필터 적용 기준)
                </span>
              )}
            </p>
          </div>
          <div className="text-right font-mono text-[10px] text-slate-600 tabular-nums">
            출력일시: {printTimestamp}
          </div>
        </div>

        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-slate-100 text-slate-800">
              <th className="border border-slate-400 px-2 py-1.5 text-left font-bold whitespace-nowrap">
                관리번호
              </th>
              <th className="border border-slate-400 px-2 py-1.5 text-center font-bold whitespace-nowrap">
                도입연도
              </th>
              <th className="border border-slate-400 px-2 py-1.5 text-left font-bold whitespace-nowrap">
                모델명
              </th>
              <th className="border border-slate-400 px-2 py-1.5 text-left font-bold whitespace-nowrap">
                시리얼번호
              </th>
              <th className="border border-slate-400 px-2 py-1.5 text-left font-bold whitespace-nowrap">
                제조사
              </th>
              <th className="border border-slate-400 px-2 py-1.5 text-center font-bold whitespace-nowrap">
                용량
              </th>
              <th className="border border-slate-400 px-2 py-1.5 text-left font-bold whitespace-nowrap">
                배치 학급 / 위치
              </th>
              <th className="border border-slate-400 px-2 py-1.5 text-center font-bold whitespace-nowrap">
                상태
              </th>
              <th className="border border-slate-400 px-2 py-1.5 text-left font-bold">
                비고
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredChargers.map((c) => (
              <tr key={`print-${c.chargerId}`}>
                <td className="border border-slate-400 px-2 py-1 font-mono font-semibold whitespace-nowrap">
                  {c.chargerId}
                </td>
                <td className="border border-slate-400 px-2 py-1 text-center font-mono tabular-nums whitespace-nowrap">
                  {c.purchaseYear ? `${c.purchaseYear}년형` : '-'}
                </td>
                <td className="border border-slate-400 px-2 py-1 whitespace-nowrap">
                  {c.modelName || '-'}
                </td>
                <td className="border border-slate-400 px-2 py-1 font-mono whitespace-nowrap">
                  {c.serial || '-'}
                </td>
                <td className="border border-slate-400 px-2 py-1 whitespace-nowrap">
                  {c.manufacturer || '-'}
                </td>
                <td className="border border-slate-400 px-2 py-1 text-center font-mono tabular-nums whitespace-nowrap">
                  {c.capacity}대
                </td>
                <td className="border border-slate-400 px-2 py-1 font-semibold whitespace-nowrap">
                  {formatChargerLocationLabel(c)}
                </td>
                <td className="border border-slate-400 px-2 py-1 text-center whitespace-nowrap">
                  {c.status}
                </td>
                <td className="border border-slate-400 px-2 py-1">
                  {c.note || ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
