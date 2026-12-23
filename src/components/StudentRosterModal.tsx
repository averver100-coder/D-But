import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Info,
  RotateCcw,
  Search,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { EnrollmentStatus, StudentRecord, UserRole } from '../types';
import {
  compareByGradeClassNoName,
  compareGradeClassKey,
} from '../utils/gradeClassSort';
import { matchKoreanName } from '../utils/koreanChosung';
import { formatShortDate } from '../utils/classAggregator';
import { canManageStudents } from '../utils/permissions';

interface StudentRosterModalProps {
  role: UserRole;
  open: boolean;
  students: StudentRecord[];
  onClose: () => void;
  onUpsertStudent: (params: {
    originalStudentId?: string;
    student: Omit<StudentRecord, 'statusUpdatedAt'>;
  }) => Promise<void>;
  onUpdateStudentStatus: (params: {
    studentId: string;
    status: EnrollmentStatus;
    note?: string;
  }) => Promise<void>;
  onRunNewSemesterWizard: (params: {
    promoteGrades: boolean;
    classShiftMap: Record<string, number>;
    graduateThirdGrade: boolean;
  }) => Promise<void>;
}

type ModalSubMode = 'list' | 'add' | 'wizard';

export function StudentRosterModal({
  role,
  open,
  students,
  onClose,
  onUpsertStudent,
  onUpdateStudentStatus,
  onRunNewSemesterWizard,
}: StudentRosterModalProps) {
  const canManage = canManageStudents(role);
  const [subMode, setSubMode] = useState<ModalSubMode>('list');
  const [query, setQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState<string>('ALL');
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [hideInactive, setHideInactive] = useState<boolean>(false);

  // Add transfer-in student form
  const [addGrade, setAddGrade] = useState(1);
  const [addClass, setAddClass] = useState(1);
  const [addNo, setAddNo] = useState(5);
  const [addStudentId, setAddStudentId] = useState('10105');
  const [addName, setAddName] = useState('');
  const [addNote, setAddNote] = useState('신규 전입');
  const [savingAdd, setSavingAdd] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editGrade, setEditGrade] = useState(1);
  const [editClass, setEditClass] = useState(1);
  const [editNo, setEditNo] = useState(1);
  const [editStudentId, setEditStudentId] = useState('');
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Status transition confirmation bar (전출 / 자퇴)
  const [statusPrompt, setStatusPrompt] = useState<{
    student: StudentRecord;
    targetStatus: '전출' | '자퇴';
    note: string;
  } | null>(null);
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);

  // New Semester Wizard state
  const [promoteGrades, setPromoteGrades] = useState(true);
  const [graduateThirdGrade, setGraduateThirdGrade] = useState(true);
  const [classShiftMap, setClassShiftMap] = useState<Record<string, number>>({});
  const [runningWizard, setRunningWizard] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Auto-generate suggested studentId when grade/class/no changes in Add mode
  useEffect(() => {
    const suggested = `${addGrade}${String(addClass).padStart(2, '0')}${String(addNo).padStart(2, '0')}`;
    setAddStudentId(suggested);
  }, [addGrade, addClass, addNo]);

  const classOptions = useMemo(() => {
    const set = new Set<number>([1, 2]);
    for (const s of students) set.add(Number(s.classNum));
    return Array.from(set).sort((a, b) => Number(a) - Number(b));
  }, [students]);

  const activeClassesForWizard = useMemo(() => {
    const keys = new Set<string>();
    for (const s of students) {
      if (s.status === '재학' && Number(s.grade) < 3) {
        keys.add(`${Number(s.grade)}-${Number(s.classNum)}`);
      }
    }
    return Array.from(keys).sort(compareGradeClassKey);
  }, [students]);

  const counts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    for (const s of students) {
      if (s.status === '재학') active++;
      else inactive++;
    }
    return { active, inactive };
  }, [students]);

  const filteredStudents = useMemo(() => {
    return students
      .filter((s) => {
        if (hideInactive && s.status !== '재학') return false;
        if (gradeFilter !== 'ALL' && String(s.grade) !== gradeFilter) return false;
        if (classFilter !== 'ALL' && String(s.classNum) !== classFilter) return false;
        if (!query.trim()) return true;
        const q = query.trim().toLowerCase();
        return (
          matchKoreanName(s.name, query) ||
          s.studentId.toLowerCase().includes(q) ||
          `${s.grade}-${s.classNum}-${s.studentNo}`.includes(q) ||
          s.note.toLowerCase().includes(q)
        );
      })
      .sort(compareByGradeClassNoName);
  }, [students, hideInactive, gradeFilter, classFilter, query]);

  if (!open) return null;

  const startEdit = (s: StudentRecord) => {
    if (!canManage) return;
    setEditingId(s.studentId);
    setEditGrade(s.grade);
    setEditClass(s.classNum);
    setEditNo(s.studentNo);
    setEditStudentId(s.studentId);
    setEditName(s.name);
    setEditNote(s.note);
    setStatusPrompt(null);
  };

  const handleSaveEdit = async (original: StudentRecord) => {
    if (!canManage || !editName.trim() || !editStudentId.trim()) return;
    setSavingEdit(true);
    try {
      await onUpsertStudent({
        originalStudentId: original.studentId,
        student: {
          studentId: editStudentId.trim(),
          grade: editGrade,
          classNum: editClass,
          studentNo: editNo,
          name: editName.trim(),
          status: original.status,
          note: editNote.trim(),
        },
      });
      setEditingId(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !addName.trim() || !addStudentId.trim()) return;
    setSavingAdd(true);
    try {
      await onUpsertStudent({
        student: {
          studentId: addStudentId.trim(),
          grade: addGrade,
          classNum: addClass,
          studentNo: addNo,
          name: addName.trim(),
          status: '재학',
          note: addNote.trim() || '신규 전입',
        },
      });
      setAddName('');
      setAddNo((n) => n + 1);
      setSubMode('list');
    } finally {
      setSavingAdd(false);
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!canManage || !statusPrompt) return;
    setBusyStudentId(statusPrompt.student.studentId);
    try {
      await onUpdateStudentStatus({
        studentId: statusPrompt.student.studentId,
        status: statusPrompt.targetStatus,
        note:
          statusPrompt.note.trim() ||
          (statusPrompt.targetStatus === '전출' ? '전출 처리' : '자퇴 처리'),
      });
      setStatusPrompt(null);
    } finally {
      setBusyStudentId(null);
    }
  };

  const handleRestore = async (s: StudentRecord) => {
    if (!canManage) return;
    setBusyStudentId(s.studentId);
    try {
      await onUpdateStudentStatus({
        studentId: s.studentId,
        status: '재학',
        note: '재학 상태 복구',
      });
    } finally {
      setBusyStudentId(null);
    }
  };

  const handleRunWizard = async () => {
    if (!canManage) return;
    setRunningWizard(true);
    try {
      await onRunNewSemesterWizard({
        promoteGrades,
        classShiftMap,
        graduateThirdGrade,
      });
      setSubMode('list');
    } finally {
      setRunningWizard(false);
    }
  };

  const g12ActiveCount = students.filter((s) => s.status === '재학' && s.grade < 3).length;
  const g3ActiveCount = students.filter((s) => s.status === '재학' && s.grade === 3).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-5 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-roster-title"
    >
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="student-roster-title"
                  className="text-base font-bold text-slate-900 sm:text-lg"
                >
                  {canManage
                    ? '학생 명렬표 관리 · 전입·전출·자퇴 상태 센터'
                    : '학생 명렬표 조회'}
                </h2>
                {!canManage && (
                  <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    조회 전용
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                <strong className="font-semibold text-emerald-700">재학 {counts.active}명</strong>
                <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
                <strong className="font-semibold text-amber-700">
                  전출/자퇴 {counts.inactive}명
                </strong>
                <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
                <span className="text-slate-500">전체 {students.length}명</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => setSubMode(subMode === 'add' ? 'list' : 'add')}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    subMode === 'add'
                      ? 'bg-blue-700 text-white'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  + 전입생 추가
                </button>

                <button
                  type="button"
                  onClick={() => setSubMode(subMode === 'wizard' ? 'list' : 'wizard')}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    subMode === 'wizard'
                      ? 'border-blue-700 bg-blue-50 text-blue-800'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  신학기 마법사
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Optional Sub-Panel: + 전입생 추가 */}
        {canManage && subMode === 'add' && (
          <form
            onSubmit={handleAddStudent}
            className="border-b border-blue-200 bg-blue-50/40 px-5 py-4 sm:px-6"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">전입생 신규 등록</h3>
              <button
                type="button"
                onClick={() => setSubMode('list')}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                접기
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-6">
              <div>
                <label className="block text-[11px] font-medium text-slate-600">학년</label>
                <select
                  value={addGrade}
                  onChange={(e) => setAddGrade(Number(e.target.value))}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium"
                >
                  <option value={1}>1학년</option>
                  <option value={2}>2학년</option>
                  <option value={3}>3학년</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600">반</label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={addClass}
                  onChange={(e) => setAddClass(Number(e.target.value))}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600">번호</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={addNo}
                  onChange={(e) => setAddNo(Number(e.target.value))}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600">학번</label>
                <input
                  type="text"
                  required
                  value={addStudentId}
                  onChange={(e) => setAddStudentId(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600">성명</label>
                <input
                  type="text"
                  required
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder="홍길동"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600">비고</label>
                <input
                  type="text"
                  value={addNote}
                  onChange={(e) => setAddNote(e.target.value)}
                  placeholder="신규 전입"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                />
              </div>
            </div>

            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubMode('list')}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={savingAdd}
                className="h-9 rounded-lg bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {savingAdd ? '등록 중...' : '전입생 재학 등록'}
              </button>
            </div>
          </form>
        )}

        {/* Optional Sub-Panel: 신학기 마법사 (학년 진급·반 변경 일괄 정리) */}
        {canManage && subMode === 'wizard' && (
          <div className="border-b border-amber-200 bg-amber-50/40 px-5 py-4 sm:px-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  신학기 마법사 (학년 진급 · 반 변경 일괄 정리)
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  재학 중인 학생의 학년 진급, 3학년 졸업(비활성 정리), 학급 반 번호 변경을 한 번에 적용하며 연결된 기기 명렬도 함께 갱신합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubMode('list')}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                닫기
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 text-xs">
                <input
                  type="checkbox"
                  checked={promoteGrades}
                  onChange={(e) => setPromoteGrades(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-blue-700"
                />
                <div>
                  <div className="font-semibold text-slate-900">
                    1·2학년 자동 진급 ({g12ActiveCount}명 대상)
                  </div>
                  <p className="mt-0.5 text-slate-500">
                    1학년 → 2학년, 2학년 → 3학년으로 진급하고 학번 앞자리를 자동 재계산합니다.
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 text-xs">
                <input
                  type="checkbox"
                  checked={graduateThirdGrade}
                  onChange={(e) => setGraduateThirdGrade(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-blue-700"
                />
                <div>
                  <div className="font-semibold text-slate-900">
                    3학년 졸업 비활성 처리 ({g3ActiveCount}명 대상)
                  </div>
                  <p className="mt-0.5 text-slate-500">
                    데이터를 삭제하지 않고 졸업/전출 비활성 상태로 전환합니다.
                  </p>
                </div>
              </label>
            </div>

            {activeClassesForWizard.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-xs font-semibold text-slate-800">
                  반 변경 매핑 (선택 · 변경하지 않으면 기존 반 유지)
                </div>
                <div className="mt-2 flex flex-wrap gap-3">
                  {activeClassesForWizard.map((clsKey) => {
                    const [g, c] = clsKey.split('-').map(Number);
                    const nextG = promoteGrades ? g + 1 : g;
                    const mappedClass = classShiftMap[clsKey] ?? c;
                    return (
                      <div
                        key={clsKey}
                        className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs tabular-nums"
                      >
                        <span className="font-medium text-slate-700">
                          {g}-{c}반 → {nextG}학년
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={mappedClass}
                          onChange={(e) =>
                            setClassShiftMap((prev) => ({
                              ...prev,
                              [clsKey]: Number(e.target.value) || c,
                            }))
                          }
                          className="h-7 w-12 rounded border border-slate-300 bg-white px-1.5 text-center font-mono text-xs"
                        />
                        <span className="text-slate-600">반</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubMode('list')}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700"
              >
                취소
              </button>
              <button
                type="button"
                disabled={runningWizard || (!promoteGrades && !graduateThirdGrade)}
                onClick={handleRunWizard}
                className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                {runningWizard ? '정리 적용 중...' : '신학기 진급·반 변경 일괄 적용'}
              </button>
            </div>
          </div>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200 bg-slate-50/70 px-5 py-3 sm:px-6">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="학생 이름·초성(예: ㄱㅅㅈ), 학번, 비고 검색"
              className="h-10 w-full rounded-lg border border-slate-200 bg-white pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <select
            aria-label="학년 필터"
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="ALL">전체 학년</option>
            <option value="1">1학년</option>
            <option value="2">2학년</option>
            <option value="3">3학년</option>
          </select>

          <select
            aria-label="반 필터"
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="ALL">전체 반</option>
            {classOptions.map((c) => (
              <option key={c} value={String(c)}>
                {c}반
              </option>
            ))}
          </select>

          <button
            type="button"
            role="switch"
            aria-checked={hideInactive}
            onClick={() => setHideInactive((v) => !v)}
            className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
              hideInactive
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span
              className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs border ${
                hideInactive
                  ? 'border-white bg-white text-slate-900'
                  : 'border-slate-300 bg-white'
              }`}
            >
              {hideInactive && <Check className="h-2.5 w-2.5" />}
            </span>
            전출/자퇴 숨김
          </button>
        </div>

        {/* Quick Status Transition Confirmation Strip */}
        {canManage && statusPrompt && (
          <div className="flex flex-col gap-2.5 border-b border-red-200 bg-red-50/70 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="text-xs text-red-900">
              <strong>
                {statusPrompt.student.grade}학년 {statusPrompt.student.classNum}반{' '}
                {statusPrompt.student.studentNo}번 {statusPrompt.student.name}
              </strong>{' '}
              학생을 <strong className="underline">{statusPrompt.targetStatus}</strong> 비활성 상태로 변경합니다.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={statusPrompt.note}
                onChange={(e) =>
                  setStatusPrompt({ ...statusPrompt, note: e.target.value })
                }
                placeholder="사유 / 기기 회수 여부 메모"
                className="h-9 w-56 rounded-lg border border-red-200 bg-white px-3 text-xs text-slate-900 focus:border-red-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setStatusPrompt(null)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
              >
                취소
              </button>
              <button
                type="button"
                disabled={busyStudentId === statusPrompt.student.studentId}
                onClick={handleConfirmStatusChange}
                className="h-9 rounded-lg bg-red-600 px-3.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {statusPrompt.targetStatus} 확정
              </button>
            </div>
          </div>
        )}

        {/* Roster Table */}
        <div className="flex-1 overflow-auto">
          {filteredStudents.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              검색 조건에 맞는 학생이 없습니다.
            </div>
          ) : (
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">학년·반·번</th>
                  <th className="px-4 py-3">성명</th>
                  <th className="px-4 py-3">학번</th>
                  <th className="px-4 py-3">학적 상태</th>
                  <th className="px-4 py-3">비고 / 처리일시</th>
                  {canManage && <th className="px-4 py-3 text-right">관리</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudents.map((s) => {
                  const isEditing = canManage && editingId === s.studentId;
                  const isInactive = s.status !== '재학';

                  if (isEditing) {
                    return (
                      <tr key={s.studentId} className="bg-blue-50/40">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={1}
                              max={3}
                              value={editGrade}
                              onChange={(e) => setEditGrade(Number(e.target.value))}
                              className="h-8 w-11 rounded border border-slate-300 bg-white px-1.5 font-mono text-xs"
                            />
                            <input
                              type="number"
                              min={1}
                              max={15}
                              value={editClass}
                              onChange={(e) => setEditClass(Number(e.target.value))}
                              className="h-8 w-11 rounded border border-slate-300 bg-white px-1.5 font-mono text-xs"
                            />
                            <input
                              type="number"
                              min={1}
                              max={50}
                              value={editNo}
                              onChange={(e) => setEditNo(Number(e.target.value))}
                              className="h-8 w-11 rounded border border-slate-300 bg-white px-1.5 font-mono text-xs"
                            />
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="h-8 w-24 rounded border border-slate-300 bg-white px-2 text-xs font-semibold"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="text"
                            value={editStudentId}
                            onChange={(e) => setEditStudentId(e.target.value)}
                            className="h-8 w-20 rounded border border-slate-300 bg-white px-2 font-mono text-xs"
                          />
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{s.status}</td>
                        <td className="px-4 py-2.5">
                          <input
                            type="text"
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            placeholder="비고"
                            className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs"
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="h-8 rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                            >
                              취소
                            </button>
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => handleSaveEdit(s)}
                              className="h-8 rounded bg-blue-700 px-3 text-xs font-semibold text-white"
                            >
                              저장
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr
                      key={s.studentId}
                      className={
                        isInactive
                          ? 'bg-slate-50/80 text-slate-500'
                          : 'bg-white hover:bg-slate-50/70'
                      }
                    >
                      <td className="px-4 py-3 font-mono font-semibold tabular-nums whitespace-nowrap">
                        {s.grade}학년 {s.classNum}반 {s.studentNo}번
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`text-sm font-semibold ${
                            isInactive ? 'text-slate-500 line-through' : 'text-slate-900'
                          }`}
                        >
                          {s.name}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {s.studentId}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${
                            s.status === '재학'
                              ? 'bg-emerald-50 text-emerald-700'
                              : s.status === '전출'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-slate-700">{s.note || '-'}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                          {formatShortDate(s.statusUpdatedAt)}
                        </div>
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => startEdit(s)}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Edit3 className="h-3 w-3" />
                              수정
                            </button>

                            {s.status === '재학' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setStatusPrompt({
                                      student: s,
                                      targetStatus: '전출',
                                      note: s.note || '',
                                    })
                                  }
                                  className="h-8 rounded-md border border-amber-200 bg-amber-50 px-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                                >
                                  전출
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setStatusPrompt({
                                      student: s,
                                      targetStatus: '자퇴',
                                      note: s.note || '',
                                    })
                                  }
                                  className="h-8 rounded-md border border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                                >
                                  자퇴
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={busyStudentId === s.studentId}
                                onClick={() => handleRestore(s)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                              >
                                <RotateCcw className="h-3 w-3" />
                                복구
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Bottom Safety Notice */}
        <div className="flex items-start gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-600 sm:px-6">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span>
            {canManage ? (
              <>
                학생 데이터는 디벗 배부·회수 이력 보존을 위해 <strong>절대 영구 삭제되지 않으며</strong>, 전출·자퇴 처리 시 비활성 상태로 전환되고 언제든 <strong>복구</strong> 버튼으로 재학 상태로 되돌릴 수 있습니다.
              </>
            ) : (
              <>
                디지털튜터 권한에서는 학생 명렬표 조회만 가능합니다. 전입·전출·자퇴 및 학적 수정은 최고관리자에게 요청해 주세요.
              </>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
