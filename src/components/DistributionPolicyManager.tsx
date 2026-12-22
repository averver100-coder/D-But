import React, { useEffect, useMemo, useState } from 'react';
import { Check, Monitor, MonitorOff, Save, SlidersHorizontal } from 'lucide-react';
import { ClassSettingRecord, DistributionMode } from '../types';
import { compareGradeClass } from '../utils/gradeClassSort';

interface DistributionPolicyManagerProps {
  distributionMode: DistributionMode;
  classSettings: ClassSettingRecord[];
  onSavePolicy: (params: {
    distributionMode: DistributionMode;
    classSettings: ClassSettingRecord[];
  }) => Promise<void>;
}

const MODE_OPTIONS: {
  value: DistributionMode;
  title: string;
  desc: string;
}[] = [
  {
    value: 'ALL',
    title: '전체 학년·반 (ALL)',
    desc: '1·2·3학년 모든 학급을 디벗 배부 및 점검 대상으로 집계합니다.',
  },
  {
    value: 'FRESHMAN_ONLY',
    title: '1학년 신입생만 (FRESHMAN_ONLY)',
    desc: '1학년 학급만 배부 대상으로 활성화하고 2·3학년은 미배부 학급으로 분리합니다.',
  },
  {
    value: 'SELECTED_CLASSES',
    title: '선택 학급만 (SELECTED_CLASSES)',
    desc: '교실 PC가 없는 반 등 아래 표에서 지정한 학급만 배부 대상으로 집계합니다.',
  },
];

export function DistributionPolicyManager({
  distributionMode,
  classSettings = [],
  onSavePolicy,
}: DistributionPolicyManagerProps) {
  const safeClassSettings = useMemo(
    () => (Array.isArray(classSettings) ? classSettings : []),
    [classSettings]
  );

  const [draftMode, setDraftMode] = useState<DistributionMode>(distributionMode || 'ALL');
  const [draftRows, setDraftRows] = useState<ClassSettingRecord[]>(() =>
    [...safeClassSettings].sort(compareGradeClass)
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraftMode(distributionMode || 'ALL');
  }, [distributionMode]);

  useEffect(() => {
    setDraftRows([...safeClassSettings].sort(compareGradeClass));
  }, [safeClassSettings]);

  const targetCount = useMemo(
    () => draftRows.filter((r) => r.isTargetClass).length,
    [draftRows]
  );

  const noPcCount = useMemo(
    () => draftRows.filter((r) => !r.hasClassroomPc).length,
    [draftRows]
  );

  const isDirty = useMemo(() => {
    if (draftMode !== (distributionMode || 'ALL')) return true;
    if (draftRows.length !== safeClassSettings.length) return true;
    const origMap = new Map(safeClassSettings.map((c) => [c.key, c]));
    return draftRows.some((row) => {
      const orig = origMap.get(row.key);
      if (!orig) return true;
      return (
        orig.hasClassroomPc !== row.hasClassroomPc ||
        orig.isTargetClass !== row.isTargetClass ||
        orig.note !== row.note
      );
    });
  }, [draftMode, distributionMode, draftRows, safeClassSettings]);

  const handleSelectMode = (nextMode: DistributionMode) => {
    setDraftMode(nextMode);
    if (nextMode === 'ALL') {
      setDraftRows((prev) => prev.map((r) => ({ ...r, isTargetClass: true })));
    } else if (nextMode === 'FRESHMAN_ONLY') {
      setDraftRows((prev) =>
        prev.map((r) => ({ ...r, isTargetClass: r.grade === 1 }))
      );
    }
  };

  const handleQuickSelectAll = () => {
    setDraftMode('ALL');
    setDraftRows((prev) => prev.map((r) => ({ ...r, isTargetClass: true })));
  };

  const handleQuickSelectFreshman = () => {
    setDraftMode('FRESHMAN_ONLY');
    setDraftRows((prev) =>
      prev.map((r) => ({ ...r, isTargetClass: r.grade === 1 }))
    );
  };

  const handleQuickSelectNoPc = () => {
    setDraftMode('SELECTED_CLASSES');
    setDraftRows((prev) =>
      prev.map((r) => ({ ...r, isTargetClass: !r.hasClassroomPc }))
    );
  };

  const toggleClassroomPc = (key: string) => {
    setDraftRows((prev) =>
      prev.map((r) =>
        r.key === key ? { ...r, hasClassroomPc: !r.hasClassroomPc } : r
      )
    );
  };

  const toggleTargetClass = (key: string) => {
    setDraftMode('SELECTED_CLASSES');
    setDraftRows((prev) =>
      prev.map((r) =>
        r.key === key ? { ...r, isTargetClass: !r.isTargetClass } : r
      )
    );
  };

  const updateNote = (key: string, note: string) => {
    setDraftRows((prev) =>
      prev.map((r) => (r.key === key ? { ...r, note } : r))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSavePolicy({
        distributionMode: draftMode,
        classSettings: draftRows,
      });
    } catch {
      // 에러 토스트는 상위 핸들러에서 표시
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Mode Selector Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700">
              <SlidersHorizontal className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                배부 정책 및 대상 학급 관리 (2027학년도)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                배부 정책을 전환하면 대시보드·점검·IP 경고·관제 API가 대상 학급 기준으로 즉시 재집계됩니다.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-mono text-xs font-semibold text-indigo-800 tabular-nums whitespace-nowrap">
              배부 대상 {targetCount} / {draftRows.length}학급
            </span>
          </div>
        </div>

        {/* 3 Radio Cards */}
        <div
          role="radiogroup"
          aria-label="디벗 배부 모드"
          className="mt-5 grid grid-cols-1 gap-3.5 lg:grid-cols-3"
        >
          {MODE_OPTIONS.map((opt) => {
            const isSelected = draftMode === opt.value;
            const isApplied = (distributionMode || 'ALL') === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => handleSelectMode(opt.value)}
                className={`flex flex-col items-start rounded-2xl border-2 p-4 text-left transition-all ${
                  isSelected
                    ? 'border-indigo-600 bg-indigo-50/50 text-slate-900 shadow-sm ring-2 ring-indigo-600/15'
                    : 'border-slate-200 bg-white text-slate-900 hover:border-slate-300 hover:bg-slate-50/70'
                }`}
              >
                <div className="flex w-full items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-sm font-bold ${
                        isSelected ? 'text-indigo-950' : 'text-slate-900'
                      }`}
                    >
                      {opt.title}
                    </span>
                    {isApplied && (
                      <span className="inline-flex items-center rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-bold text-white whitespace-nowrap">
                        적용 중
                      </span>
                    )}
                    {isSelected && !isApplied && (
                      <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 whitespace-nowrap">
                        선택됨 · 미저장
                      </span>
                    )}
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-300 bg-white text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </span>
                </div>
                <p
                  className={`mt-2 text-xs leading-relaxed ${
                    isSelected ? 'text-indigo-950/80' : 'text-slate-500'
                  }`}
                >
                  {opt.desc}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Per-Class Settings Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700">
              <Monitor className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                학급별 교실 PC 유무 · 디벗 배부 대상 설정
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                PC 미보유 {noPcCount}학급 · 비대상 학급은 미점검·IP 경고에서 제외되며 조회 전용으로 표시됩니다.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleQuickSelectAll}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              전체 선택
            </button>
            <button
              type="button"
              onClick={handleQuickSelectFreshman}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              1학년만 선택
            </button>
            <button
              type="button"
              onClick={handleQuickSelectNoPc}
              className="inline-flex h-9 items-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 whitespace-nowrap"
            >
              PC 없는 반만 자동 선택
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-5 py-3">학년</th>
                <th className="px-4 py-3">반</th>
                <th className="px-4 py-3">교실 PC 유무</th>
                <th className="px-4 py-3">디벗 배부 대상</th>
                <th className="px-5 py-3">비고</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {draftRows.map((row) => (
                <tr
                  key={row.key}
                  className={
                    row.isTargetClass
                      ? 'bg-white transition-colors hover:bg-slate-50/70'
                      : 'bg-slate-50/80 text-slate-500 transition-colors'
                  }
                >
                  <td className="px-5 py-3.5 font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                    {row.grade}학년
                  </td>
                  <td className="px-4 py-3.5 font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                    {row.classNum}반
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={row.hasClassroomPc}
                      onClick={() => toggleClassroomPc(row.key)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                        row.hasClassroomPc
                          ? 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200/70'
                          : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      {row.hasClassroomPc ? (
                        <>
                          <Monitor className="h-3.5 w-3.5 text-slate-600" />
                          교실 PC 있음
                        </>
                      ) : (
                        <>
                          <MonitorOff className="h-3.5 w-3.5 text-amber-700" />
                          PC 없음
                        </>
                      )}
                    </button>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={row.isTargetClass}
                      onClick={() => toggleTargetClass(row.key)}
                      className={`inline-flex h-9 min-w-[110px] items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                        row.isTargetClass
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100'
                      }`}
                    >
                      {row.isTargetClass ? '배부 대상 (ON)' : '미배부 (OFF)'}
                    </button>
                  </td>
                  <td className="px-5 py-3">
                    <input
                      type="text"
                      value={row.note}
                      onChange={(e) => updateNote(row.key, e.target.value)}
                      placeholder="예: 교실 PC 미보유, 1학년 신입생 우선 배부 등"
                      className="h-9 w-full min-w-[220px] rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-slate-600">
            {isDirty ? (
              <span className="font-semibold text-amber-700">
                변경된 배부 정책이 있습니다. 저장 버튼을 누르면 전체 화면에 즉시 반영됩니다.
              </span>
            ) : (
              <span>현재 적용 중인 배부 정책과 동일합니다.</span>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="h-4 w-4" />
            {saving ? '저장 중...' : '배부 정책 · 대상 학급 저장'}
          </button>
        </div>
      </div>
    </form>
  );
}
