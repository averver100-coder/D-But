import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  ChargerAssetStatus,
  ChargerLocation,
  ChargerRecord,
} from '../types';
import { compareGradeClass } from '../utils/gradeClassSort';

interface ChargerManagerProps {
  chargers: ChargerRecord[];
  onUpsertCharger: (
    charger: ChargerRecord & { originalChargerId?: string }
  ) => Promise<void>;
  onDeleteCharger: (chargerId: string) => Promise<void>;
}

const CHARGER_TYPE_OPTIONS = [
  '이동형 카트',
  '고정형 캐비닛',
  '벽걸이형',
  '탁상형 멀티충전기',
];
const MANUFACTURER_SUGGESTIONS = ['삼성', '엔스페이스', '현대', '아라테크'];
const CHARGER_STATUS_OPTIONS: ChargerAssetStatus[] = [
  '정상',
  '일부불량',
  '점검필요',
  '수리중',
];
const CHARGER_LOCATION_OPTIONS: ChargerLocation[] = ['교실', '보관', '수리'];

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
  }
}

export function ChargerManager({
  chargers,
  onUpsertCharger,
  onDeleteCharger,
}: ChargerManagerProps) {
  const [query, setQuery] = useState('');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [gradeFilter, setGradeFilter] = useState<string>('ALL');

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOriginalId, setEditingOriginalId] = useState<string | null>(null);
  const [chargerId, setChargerId] = useState('');
  const [purchaseYear, setPurchaseYear] = useState('2026');
  const [chargerType, setChargerType] = useState('이동형 카트');
  const [manufacturer, setManufacturer] = useState('엔스페이스');
  const [modelName, setModelName] = useState('');
  const [capacity, setCapacity] = useState('30');
  const [location, setLocation] = useState<ChargerLocation>('교실');
  const [grade, setGrade] = useState('1');
  const [classNum, setClassNum] = useState('1');
  const [status, setStatus] = useState<ChargerAssetStatus>('정상');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<ChargerRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteTarget) {
        setDeleteTarget(null);
      } else if (modalOpen) {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, deleteTarget]);

  const availableYears = useMemo(() => {
    const set = new Set<number>();
    for (const c of chargers) {
      if (c.purchaseYear) set.add(c.purchaseYear);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [chargers]);

  const summary = useMemo(() => {
    const classroomCount = chargers.filter((c) => c.location === '교실').length;
    const warningCount = chargers.filter((c) => c.status !== '정상').length;
    return {
      total: chargers.length,
      classroomCount,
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
        if (gradeFilter === 'UNASSIGNED') {
          if (c.location === '교실') return false;
        } else if (gradeFilter !== 'ALL') {
          if (c.location !== '교실' || String(c.grade ?? '') !== gradeFilter) {
            return false;
          }
        }
        if (!q) return true;
        const classLabel =
          c.location === '교실' && c.grade && c.classNum
            ? `${c.grade}학년 ${c.classNum}반 ${c.grade}-${c.classNum}`
            : c.location;
        return (
          c.chargerId.toLowerCase().includes(q) ||
          c.chargerType.toLowerCase().includes(q) ||
          c.manufacturer.toLowerCase().includes(q) ||
          c.modelName.toLowerCase().includes(q) ||
          c.note.toLowerCase().includes(q) ||
          classLabel.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // 교실 배치 우선, 학년·반 오름차순, 그 다음 관리번호순
        const locOrder = (loc: ChargerLocation) =>
          loc === '교실' ? 0 : loc === '보관' ? 1 : 2;
        const diffLoc = locOrder(a.location) - locOrder(b.location);
        if (diffLoc !== 0) return diffLoc;
        if (a.location === '교실' && b.location === '교실') {
          const gcDiff = compareGradeClass(a, b);
          if (gcDiff !== 0) return gcDiff;
        }
        return a.chargerId.localeCompare(b.chargerId, 'ko', { numeric: true });
      });
  }, [chargers, query, yearFilter, statusFilter, gradeFilter]);

  const openCreateModal = () => {
    setEditingOriginalId(null);
    setChargerId(`CHG-2026-${String(chargers.length + 1).padStart(2, '0')}`);
    setPurchaseYear('2026');
    setChargerType('이동형 카트');
    setManufacturer('엔스페이스');
    setModelName('');
    setCapacity('30');
    setLocation('교실');
    setGrade('1');
    setClassNum('1');
    setStatus('정상');
    setNote('');
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (c: ChargerRecord) => {
    setEditingOriginalId(c.chargerId);
    setChargerId(c.chargerId);
    setPurchaseYear(c.purchaseYear ? String(c.purchaseYear) : '');
    setChargerType(c.chargerType || '이동형 카트');
    setManufacturer(c.manufacturer || '');
    setModelName(c.modelName || '');
    setCapacity(String(c.capacity || 30));
    setLocation(c.location);
    setGrade(String(c.grade ?? 1));
    setClassNum(String(c.classNum ?? 1));
    setStatus(c.status);
    setNote(c.note || '');
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanId = chargerId.trim();
    if (!cleanId) {
      setFormError('관리번호를 입력해 주세요.');
      return;
    }
    if (!manufacturer.trim() || !modelName.trim()) {
      setFormError('제조사와 모델명을 모두 입력해 주세요.');
      return;
    }

    const parsedYear = purchaseYear.trim() ? Number(purchaseYear.trim()) : null;
    if (parsedYear !== null && (!Number.isInteger(parsedYear) || parsedYear < 2015 || parsedYear > 2040)) {
      setFormError('도입연도를 올바르게 입력해 주세요. (예: 2024)');
      return;
    }

    const parsedCapacity = Number(capacity);
    if (!Number.isFinite(parsedCapacity) || parsedCapacity <= 0) {
      setFormError('수납/충전 가능 대수는 1 이상의 숫자로 입력해 주세요.');
      return;
    }

    if (location === '교실') {
      const g = Number(grade);
      const c = Number(classNum);
      if (!Number.isInteger(g) || g < 1 || g > 3 || !Number.isInteger(c) || c < 1 || c > 20) {
        setFormError('교실 배치 시 학년(1~3)과 반(1~20)을 올바르게 입력해 주세요.');
        return;
      }
    }

    setSaving(true);
    try {
      await onUpsertCharger({
        originalChargerId: editingOriginalId ?? undefined,
        chargerId: cleanId,
        purchaseYear: parsedYear,
        chargerType: chargerType.trim() || '이동형 카트',
        manufacturer: manufacturer.trim(),
        modelName: modelName.trim(),
        capacity: Math.round(parsedCapacity),
        location,
        grade: location === '교실' ? Number(grade) : null,
        classNum: location === '교실' ? Number(classNum) : null,
        status,
        note: note.trim(),
      });
      setModalOpen(false);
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

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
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
              교실 배치 {summary.classroomCount}대 · 이상/점검 필요 {summary.warningCount}대 — <span className="font-mono">Chargers</span> 시트와 실시간 연동됩니다.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          + 충전함 등록
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="grid grid-cols-1 gap-2.5 border-b border-slate-100 bg-slate-50/70 px-5 py-3.5 md:grid-cols-12">
        <div className="relative md:col-span-5">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="관리번호(CHG-), 제조사, 모델명, 종류, 비고 검색"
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
            aria-label="배치 학년 필터"
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">전체 학년 · 위치</option>
            <option value="1">1학년 교실</option>
            <option value="2">2학년 교실</option>
            <option value="3">3학년 교실</option>
            <option value="UNASSIGNED">보관 / 수리 (미배치)</option>
          </select>
        </div>
      </div>

      {/* Table */}
      {filteredChargers.length === 0 ? (
        <div className="p-10 text-center">
          <p className="text-sm text-slate-500">
            {chargers.length === 0
              ? '등록된 충전함이 없습니다. 첫 충전함을 등록해 주세요.'
              : '검색·필터 조건에 맞는 충전함이 없습니다.'}
          </p>
          {chargers.length === 0 && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              + 충전함 등록
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-5 py-3">관리번호</th>
                <th className="px-4 py-3">도입연도</th>
                <th className="px-4 py-3">종류 · 제조사 · 모델명</th>
                <th className="px-4 py-3 text-right">용량</th>
                <th className="px-4 py-3">배치 학급 / 위치</th>
                <th className="px-4 py-3">상태</th>
                <th className="px-4 py-3">비고</th>
                <th className="px-5 py-3 text-right">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredChargers.map((c) => {
                const isWarning = c.status !== '정상';
                return (
                  <tr
                    key={c.chargerId}
                    className={`transition-colors ${
                      isWarning ? 'bg-amber-50/20 hover:bg-amber-50/40' : 'hover:bg-slate-50/70'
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
                        <span>{c.chargerType || '-'}</span>
                        <span aria-hidden="true" className="mx-1.5 text-slate-300">
                          ·
                        </span>
                        <span>{c.manufacturer || '-'}</span>
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                      {c.capacity}대
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap">
                      {c.location === '교실' ? (
                        <span className="text-xs font-semibold text-slate-900 tabular-nums">
                          {c.grade}학년 {c.classNum}반
                        </span>
                      ) : (
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                            c.location === '보관'
                              ? 'bg-slate-100 text-slate-700'
                              : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {c.location}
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

                    <td className="max-w-[220px] px-4 py-3.5 text-xs text-slate-600">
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

      {/* Create / Edit Charger Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingOriginalId ? '충전함 정보 수정' : '신규 충전함 등록'}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  도입연도별 충전함의 종류, 제조사, 모델명, 수납 용량 및 교실 배치를 관리합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="닫기"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    관리번호 (<span className="font-mono">chargerId</span>)
                  </label>
                  <input
                    type="text"
                    required
                    value={chargerId}
                    onChange={(e) => setChargerId(e.target.value)}
                    placeholder="예: CHG-2026-03"
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">도입연도</label>
                  <input
                    type="number"
                    required
                    min={2015}
                    max={2040}
                    value={purchaseYear}
                    onChange={(e) => setPurchaseYear(e.target.value)}
                    placeholder="예: 2024"
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">충전함 종류</label>
                  <input
                    type="text"
                    required
                    list="charger-type-options"
                    value={chargerType}
                    onChange={(e) => setChargerType(e.target.value)}
                    placeholder="예: 이동형 카트"
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <datalist id="charger-type-options">
                    {CHARGER_TYPE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">제조사</label>
                  <input
                    type="text"
                    required
                    list="charger-manufacturer-options"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    placeholder="예: 삼성, 엔스페이스, 현대"
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <datalist id="charger-manufacturer-options">
                    {MANUFACTURER_SUGGESTIONS.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">모델명</label>
                  <input
                    type="text"
                    required
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    placeholder="예: EN-CART-32C"
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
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
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">위치</label>
                  <select
                    value={location}
                    onChange={(e) => setLocation(e.target.value as ChargerLocation)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {CHARGER_LOCATION_OPTIONS.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">상태</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ChargerAssetStatus)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {CHARGER_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {location === '교실' && (
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">배치 학년</label>
                    <select
                      value={grade}
                      onChange={(e) => setGrade(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="1">1학년</option>
                      <option value="2">2학년</option>
                      <option value="3">3학년</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">배치 반</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      required
                      value={classNum}
                      onChange={(e) => setClassNum(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  비고 (포트 불량 위치, 열쇠 분실 등)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="예: 우측 14번 포트 접촉 불량 / 여분 열쇠 정보지원실 보관"
                  className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {formError && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? '저장 중...' : editingOriginalId ? '수정 저장' : '충전함 등록'}
                </button>
              </div>
            </form>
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
  );
}
