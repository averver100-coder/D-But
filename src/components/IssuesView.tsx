import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  Plus,
  Search,
  Wrench,
} from 'lucide-react';
import { DeviceRecord, IssueRecord, IssueStatus, RolePermissionFlags, UserRole } from '../types';
import { formatShortDate } from '../utils/classAggregator';
import { canEditDeviceStatusAndComponents, canSwapDevice } from '../utils/permissions';
import {
  FrequentSymptom,
  normalizeSymptomDisplayText,
  SymptomQuickPicker,
  toggleSymptomInText,
} from './SymptomQuickPicker';

interface IssuesViewProps {
  role: UserRole;
  permissions?: RolePermissionFlags;
  issues: IssueRecord[];
  devices: DeviceRecord[];
  spareCount: number;
  onCreateIssue: (deviceId: string, symptom: string, actionMemo: string) => Promise<void>;
  onUpdateIssue: (id: string, status: IssueStatus, actionMemo: string) => Promise<void>;
  onOpenSwapModal: (device: DeviceRecord) => void;
}

export function IssuesView({
  role,
  permissions,
  issues,
  devices,
  spareCount,
  onCreateIssue,
  onUpdateIssue,
  onOpenSwapModal,
}: IssuesViewProps) {
  const allowSwap = canSwapDevice(role);
  const allowStatusCheck = canEditDeviceStatusAndComponents(role, permissions);
  const [statusFilter, setStatusFilter] = useState<'ALL' | IssueStatus>('ALL');
  const [query, setQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const [newDeviceId, setNewDeviceId] = useState('');
  const [newSymptom, setNewSymptom] = useState('');
  const [newAction, setNewAction] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [editingMemo, setEditingMemo] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const deviceMap = useMemo(
    () => new Map(devices.map((d) => [d.deviceId, d])),
    [devices]
  );

  const filteredIssues = useMemo(() => {
    const q = query.trim().toLowerCase();
    return issues.filter((iss) => {
      if (statusFilter !== 'ALL' && iss.status !== statusFilter) return false;
      if (!q) return true;
      const dev = deviceMap.get(iss.deviceId);
      return (
        iss.id.toLowerCase().includes(q) ||
        iss.deviceId.toLowerCase().includes(q) ||
        iss.symptom.toLowerCase().includes(q) ||
        normalizeSymptomDisplayText(iss.symptom).toLowerCase().includes(q) ||
        (dev?.studentName.toLowerCase().includes(q) ?? false) ||
        (dev?.deviceType.toLowerCase().includes(q) ?? false) ||
        (dev?.serial.toLowerCase().includes(q) ?? false)
      );
    });
  }, [issues, statusFilter, query, deviceMap]);

  const counts = useMemo(
    () => ({
      ALL: issues.length,
      접수: issues.filter((i) => i.status === '접수').length,
      수리중: issues.filter((i) => i.status === '수리중').length,
      완료: issues.filter((i) => i.status === '완료').length,
    }),
    [issues]
  );

  const handleToggleNewSymptom = (sym: FrequentSymptom) => {
    setNewSymptom((prev) => toggleSymptomInText(prev, sym));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeviceId || !newSymptom.trim()) return;
    setSubmitting(true);
    try {
      await onCreateIssue(newDeviceId, newSymptom, newAction);
      setShowCreate(false);
      setNewDeviceId('');
      setNewSymptom('');
      setNewAction('');
    } catch {
      // 에러 토스트는 상위 핸들러에서 표시
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransition = async (issue: IssueRecord, nextStatus: IssueStatus) => {
    setBusyId(issue.id);
    try {
      const memo = editingMemo[issue.id] ?? issue.action;
      await onUpdateIssue(issue.id, nextStatus, memo);
    } catch {
      // 에러 토스트는 상위 핸들러에서 표시
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900">이슈 및 수리 관리</h1>
          <p className="text-xs text-slate-500">
            {allowSwap
              ? '접수 → 수리중 → 완료 흐름을 추적하고, 고장 기기는 즉시 예비 기기로 승계 교체할 수 있습니다.'
              : '기기 고장·파손 이슈를 접수하고 수리 진행 상태와 조치 메모를 기록할 수 있습니다.'}
          </p>
        </div>

        {allowStatusCheck && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            새 이슈 접수
          </button>
        )}
      </div>

      {/* Filter Tabs + Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
          {(['ALL', '접수', '수리중', '완료'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`min-h-[38px] rounded-md px-3.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                statusFilter === tab
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab === 'ALL' ? '전체' : tab} ({counts[tab]})
            </button>
          ))}
        </div>

        <div className="relative sm:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="이슈 ID, 관리번호, 시리얼, 기종, 학생명, 증상"
            className="h-10 w-full rounded-lg border border-slate-200 bg-white pr-3.5 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Issue List */}
      <div className="space-y-3">
        {filteredIssues.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            해당 상태의 이슈가 없습니다.
          </div>
        ) : (
          filteredIssues.map((issue) => {
            const dev = deviceMap.get(issue.deviceId);
            const memoVal = editingMemo[issue.id] ?? issue.action;
            const isOpen = issue.status !== '완료';

            return (
              <div
                key={issue.id}
                className={`rounded-xl border p-5 ${
                  issue.status === '접수'
                    ? 'border-red-200 bg-red-50/20'
                    : issue.status === '수리중'
                    ? 'border-amber-200 bg-amber-50/20'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500">
                        {issue.id}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ${
                          issue.status === '접수'
                            ? 'bg-red-100 text-red-800'
                            : issue.status === '수리중'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {issue.status === '완료' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <Wrench className="h-3 w-3" />
                        )}
                        {issue.status}
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {issue.deviceId}
                      </span>
                      {dev && (
                        <span className="text-xs text-slate-600 tabular-nums">
                          {dev.grade && dev.classNum
                            ? `${dev.grade}학년 ${dev.classNum}반 ${dev.studentNo ?? '-'}번 ${dev.studentName}`
                            : `위치: ${dev.location}`}
                          {' · '}
                          {dev.purchaseYear ? `${dev.purchaseYear}년형 ` : ''}
                          {dev.deviceType}
                          {' · '}
                          <span className="font-mono">IP {dev.ip || '(미설정)'}</span>
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-medium text-slate-900">
                      {normalizeSymptomDisplayText(issue.symptom)}
                    </p>
                    <p className="font-mono text-xs text-slate-500 tabular-nums">
                      접수 {formatShortDate(issue.reportedAt)} · 최종갱신{' '}
                      {formatShortDate(issue.updatedAt)}
                      {dev?.serial ? ` · S/N ${dev.serial}` : ''}
                    </p>
                  </div>

                  {allowSwap && isOpen && dev && dev.location === '교실' && (
                    <button
                      type="button"
                      disabled={spareCount === 0}
                      onClick={() => onOpenSwapModal(dev)}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      예비 기기 교체(승계)
                    </button>
                  )}
                </div>

                {/* Action Memo & Workflow Transition Buttons */}
                <div className="mt-4 flex flex-col gap-2.5 border-t border-slate-200/70 pt-3.5 sm:flex-row sm:items-center">
                  <input
                    type="text"
                    disabled={!allowStatusCheck}
                    readOnly={!allowStatusCheck}
                    value={memoVal}
                    onChange={(e) =>
                      setEditingMemo((prev) => ({ ...prev, [issue.id]: e.target.value }))
                    }
                    placeholder={
                      allowStatusCheck
                        ? '조치 내역 또는 AS 접수번호 입력'
                        : '조회 전용 (상태·이슈 수정 권한 꺼짐)'
                    }
                    className="h-10 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-800 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                  />

                  {allowStatusCheck && (
                    <div className="flex flex-wrap items-center gap-2">
                      {issue.status === '접수' && (
                        <button
                          type="button"
                          disabled={busyId === issue.id}
                          onClick={() => handleTransition(issue, '수리중')}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-amber-600 px-3.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
                        >
                          수리중 전환
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {issue.status !== '완료' && (
                        <button
                          type="button"
                          disabled={busyId === issue.id}
                          onClick={() => handleTransition(issue, '완료')}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          완료 처리
                        </button>
                      )}

                      {issue.status === '완료' && memoVal !== issue.action && (
                        <button
                          type="button"
                          disabled={busyId === issue.id}
                          onClick={() => handleTransition(issue, '완료')}
                          className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          메모 저장
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* New Issue Modal with One-Touch Symptom Checkboxes */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setShowCreate(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-slate-900">신규 이슈 접수</h2>
            <form onSubmit={handleCreate} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">대상 기기</label>
                <select
                  required
                  value={newDeviceId}
                  onChange={(e) => setNewDeviceId(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  <option value="">기기를 선택하세요</option>
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.deviceId} · {d.purchaseYear ? `${d.purchaseYear}년형 ` : ''}
                      {d.deviceType} —{' '}
                      {d.grade && d.classNum
                        ? `${d.grade}학년 ${d.classNum}반 ${d.studentNo ?? '-'}번 ${d.studentName}`
                        : d.location}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  빈출 증상 원터치 선택 (복수 선택 가능)
                </label>
                <div className="mt-2">
                  <SymptomQuickPicker
                    value={newSymptom}
                    onToggle={handleToggleNewSymptom}
                    onSelectOther={() => {
                      document.getElementById('new-issue-symptom-textarea')?.focus();
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  고장 · 이상 증상 상세
                </label>
                <textarea
                  id="new-issue-symptom-textarea"
                  rows={3}
                  required
                  value={newSymptom}
                  onChange={(e) => setNewSymptom(e.target.value)}
                  placeholder="위 빈출 증상을 원터치로 선택하거나 세부 증상을 입력하세요"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  초기 조치 계획 (선택)
                </label>
                <input
                  type="text"
                  value={newAction}
                  onChange={(e) => setNewAction(e.target.value)}
                  placeholder="예: 예비 기기 교체 예정"
                  className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={submitting || !newDeviceId || !newSymptom.trim()}
                  className="h-10 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {submitting ? '등록 중...' : '이슈 등록'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
