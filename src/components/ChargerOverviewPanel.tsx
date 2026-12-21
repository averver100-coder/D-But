import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BatteryCharging,
  Check,
  Loader2,
  Save,
} from 'lucide-react';
import {
  ChargerRecord,
  ChargerStatus,
  ClassSummary,
  InspectionRecord,
} from '../types';
import { formatShortDate } from '../utils/classAggregator';
import { compareGradeClass } from '../utils/gradeClassSort';

type ChargerFilterStatus = 'ALL' | ChargerStatus | '미점검';

interface ChargerOverviewPanelProps {
  classSummaries: ClassSummary[];
  chargers: ChargerRecord[];
  inspections: InspectionRecord[];
  onQuickSaveChargerStatus: (params: {
    classSummary: ClassSummary;
    chargerStatus: ChargerStatus;
    note: string;
    linkedCharger?: ChargerRecord;
  }) => Promise<void>;
  onGoInspectClass: (classKey: string) => void;
}

const CHARGER_EDIT_STATUSES: ChargerStatus[] = ['정상', '일부불량', '점검필요'];

function getStatusBadgeClass(status: ChargerStatus | '미점검'): string {
  if (status === '정상') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  if (status === '일부불량') return 'border-amber-200 bg-amber-50 text-amber-800';
  if (status === '점검필요') return 'border-red-200 bg-red-50 text-red-700';
  return 'border-slate-200 bg-slate-100 text-slate-600';
}

function getCardBorderClass(status: ChargerStatus | '미점검'): string {
  if (status === '점검필요') return 'border-red-200 bg-red-50/15';
  if (status === '일부불량') return 'border-amber-200 bg-amber-50/15';
  return 'border-slate-200 bg-white';
}

export function ChargerOverviewPanel({
  classSummaries,
  chargers,
  inspections,
  onQuickSaveChargerStatus,
  onGoInspectClass,
}: ChargerOverviewPanelProps) {
  const [gradeFilter, setGradeFilter] = useState<'ALL' | number>('ALL');
  const [statusFilter, setStatusFilter] = useState<ChargerFilterStatus>('ALL');
  const [draftStatusMap, setDraftStatusMap] = useState<Record<string, ChargerStatus>>({});
  const [draftNoteMap, setDraftNoteMap] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const sortedClasses = useMemo(
    () => [...classSummaries].sort(compareGradeClass),
    [classSummaries]
  );

  const availableGrades = useMemo(
    () => Array.from(new Set(sortedClasses.map((c) => c.grade))).sort((a, b) => a - b),
    [sortedClasses]
  );

  // Map latest charger-only note (deviceId === '') per class key
  const latestChargerNoteMap = useMemo(() => {
    const map = new Map<string, { memo: string; inspectedAt: string; inspector: string }>();
    const sorted = [...inspections].sort((a, b) => b.inspectedAt.localeCompare(a.inspectedAt));
    for (const insp of sorted) {
      if (insp.deviceId && insp.deviceId.trim() !== '') continue;
      const key = `${insp.grade}-${insp.classNum}`;
      if (!map.has(key)) {
        map.set(key, {
          memo: insp.memo || '',
          inspectedAt: insp.inspectedAt,
          inspector: insp.inspector || '',
        });
      }
    }
    return map;
  }, [inspections]);

  // Linked charger assets per class key
  const chargersByClassKey = useMemo(() => {
    const map = new Map<string, ChargerRecord[]>();
    for (const ch of chargers) {
      if (ch.location !== '교실' || ch.grade == null || ch.classNum == null) continue;
      const key = `${ch.grade}-${ch.classNum}`;
      const list = map.get(key);
      if (list) list.push(ch);
      else map.set(key, [ch]);
    }
    return map;
  }, [chargers]);

  // Sync initial drafts when source data changes
  useEffect(() => {
    const nextStatus: Record<string, ChargerStatus> = {};
    const nextNote: Record<string, string> = {};
    for (const cls of sortedClasses) {
      nextStatus[cls.key] =
        cls.chargerStatus === '미점검' ? '정상' : cls.chargerStatus;
      const linked = chargersByClassKey.get(cls.key)?.[0];
      const inspNote = latestChargerNoteMap.get(cls.key)?.memo;
      nextNote[cls.key] = inspNote ?? linked?.note ?? '';
    }
    setDraftStatusMap(nextStatus);
    setDraftNoteMap(nextNote);
  }, [sortedClasses, chargersByClassKey, latestChargerNoteMap]);

  const summaryCounts = useMemo(() => {
    const base =
      gradeFilter === 'ALL'
        ? sortedClasses
        : sortedClasses.filter((c) => c.grade === gradeFilter);
    return {
      ALL: base.length,
      정상: base.filter((c) => c.chargerStatus === '정상').length,
      일부불량: base.filter((c) => c.chargerStatus === '일부불량').length,
      점검필요: base.filter((c) => c.chargerStatus === '점검필요').length,
      미점검: base.filter((c) => c.chargerStatus === '미점검').length,
    };
  }, [sortedClasses, gradeFilter]);

  const filteredClasses = useMemo(
    () =>
      sortedClasses.filter((cls) => {
        if (gradeFilter !== 'ALL' && cls.grade !== gradeFilter) return false;
        if (statusFilter !== 'ALL' && cls.chargerStatus !== statusFilter) return false;
        return true;
      }),
    [sortedClasses, gradeFilter, statusFilter]
  );

  const handleSaveCard = async (cls: ClassSummary) => {
    setSavingKey(cls.key);
    try {
      const nextStatus =
        draftStatusMap[cls.key] ??
        (cls.chargerStatus === '미점검' ? '정상' : cls.chargerStatus);
      const nextNote = (draftNoteMap[cls.key] ?? '').trim();
      const linkedCharger = chargersByClassKey.get(cls.key)?.[0];
      await onQuickSaveChargerStatus({
        classSummary: cls,
        chargerStatus: nextStatus,
        note: nextNote,
        linkedCharger,
      });
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Summary Cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {(
          [
            ['ALL', '전체 학급', 'text-slate-900', 'border-slate-200 bg-white'],
            ['정상', '정상', 'text-emerald-700', 'border-emerald-200 bg-emerald-50/40'],
            ['일부불량', '일부불량', 'text-amber-700', 'border-amber-200 bg-amber-50/40'],
            ['점검필요', '점검필요', 'text-red-700', 'border-red-200 bg-red-50/40'],
            ['미점검', '미점검', 'text-slate-600', 'border-slate-200 bg-slate-50/80'],
          ] as const
        ).map(([key, label, valueTone, cardTone]) => {
          const active = statusFilter === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() =>
                setStatusFilter((prev) => (prev === key && key !== 'ALL' ? 'ALL' : key))
              }
              className={`rounded-xl border p-3.5 text-left transition-all ${cardTone} ${
                active
                  ? 'ring-2 ring-slate-900/15 border-slate-900'
                  : 'hover:border-slate-300'
              }`}
            >
              <div className="text-xs font-semibold text-slate-500">{label}</div>
              <div className={`mt-1 font-mono text-2xl font-bold tabular-nums ${valueTone}`}>
                {summaryCounts[key]}
                <span className="ml-0.5 text-xs font-medium text-slate-400">학급</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Filters Row */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="충전함 학년 필터"
          className="inline-flex flex-wrap items-center gap-1 self-start rounded-lg bg-slate-100 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={gradeFilter === 'ALL'}
            onClick={() => setGradeFilter('ALL')}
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
              onClick={() => setGradeFilter(g)}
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

        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', '정상', '일부불량', '점검필요', '미점검'] as const).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(st)}
                className={`h-7 rounded-full border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {st === 'ALL' ? '상태 전체' : st} ({summaryCounts[st]})
              </button>
            );
          })}
        </div>
      </div>

      {/* Class Charger Cards Grid */}
      {filteredClasses.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          선택한 조건에 해당하는 학급 충전함이 없습니다.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {filteredClasses.map((cls) => {
            const linkedChargers = chargersByClassKey.get(cls.key) ?? [];
            const currentDraftStatus =
              draftStatusMap[cls.key] ??
              (cls.chargerStatus === '미점검' ? '정상' : cls.chargerStatus);
            const currentDraftNote = draftNoteMap[cls.key] ?? '';
            const latestNoteInfo = latestChargerNoteMap.get(cls.key);
            const displayNote =
              latestNoteInfo?.memo || linkedChargers[0]?.note || cls.classNote || '';
            const isSaving = savingKey === cls.key;

            return (
              <article
                key={cls.key}
                className={`flex flex-col justify-between rounded-xl border p-4 shadow-2xs transition-colors ${getCardBorderClass(
                  cls.chargerStatus
                )}`}
              >
                <div className="space-y-2.5">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900 tabular-nums">
                          {cls.grade}학년 {cls.classNum}반
                        </h3>
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${getStatusBadgeClass(
                            cls.chargerStatus
                          )}`}
                        >
                          {cls.chargerStatus}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                        담임 {cls.teacherName} · 기기 {cls.totalCount}대
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onGoInspectClass(cls.key)}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap"
                    >
                      반별 점검
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  {/* Linked Charger Metadata */}
                  {linkedChargers.length > 0 && (
                    <div className="space-y-1">
                      {linkedChargers.map((ch) => (
                        <div
                          key={ch.chargerId}
                          className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/90 px-2.5 py-1.5 text-[11px] text-slate-600"
                        >
                          <BatteryCharging className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                          <span className="font-mono font-semibold text-slate-800">
                            {ch.chargerId}
                          </span>
                          <span>
                            {ch.manufacturer} {ch.modelName}
                          </span>
                          <span className="text-slate-400 tabular-nums">
                            ({ch.capacity}대)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Last Inspection Date & Note Summary */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="font-mono tabular-nums">
                      최근 점검: {formatShortDate(cls.lastInspectedAt)}
                    </span>
                    {latestNoteInfo?.inspector && (
                      <span>점검자 {latestNoteInfo.inspector}</span>
                    )}
                  </div>
                  {displayNote && (
                    <p className="rounded-md bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
                      {displayNote}
                    </p>
                  )}
                </div>

                {/* Inline Quick Edit & Save */}
                <div className="mt-3.5 space-y-2 border-t border-slate-100 pt-3">
                  <div className="grid grid-cols-3 gap-1.5">
                    {CHARGER_EDIT_STATUSES.map((st) => {
                      const active = currentDraftStatus === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            setDraftStatusMap((prev) => ({
                              ...prev,
                              [cls.key]: st,
                            }))
                          }
                          className={`inline-flex h-8 items-center justify-center gap-1 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                            active
                              ? st === '정상'
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : st === '일부불량'
                                ? 'border-amber-500 bg-amber-500 text-white'
                                : 'border-red-600 bg-red-600 text-white'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                          {st}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={currentDraftNote}
                      disabled={isSaving}
                      onChange={(e) =>
                        setDraftNoteMap((prev) => ({
                          ...prev,
                          [cls.key]: e.target.value,
                        }))
                      }
                      placeholder="충전함 비고/메모 (선택)"
                      className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSaveCard(cls)}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      {isSaving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      저장
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
