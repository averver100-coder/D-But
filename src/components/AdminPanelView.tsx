import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BatteryCharging,
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  DatabaseBackup,
  Eye,
  EyeOff,
  FileClock,
  FolderOpen,
  Info,
  KeyRound,
  Laptop,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  AppDataSnapshot,
  ChargerRecord,
  ClassSettingRecord,
  DeviceModelRecord,
  DistributionMode,
  HubSummary,
  UserRecord,
  UserRole,
} from '../types';
import { gasApi } from '../services/gasApi';
import { getSavedAdminSubTab, saveAdminSubTab } from '../utils/authSessionStorage';
import { formatShortDate } from '../utils/classAggregator';
import { isDeviceInTargetScope } from '../utils/ipValidation';
import { DeviceModelManager } from './DeviceModelManager';
import { ChargerManager } from './ChargerManager';
import { DistributionPolicyManager } from './DistributionPolicyManager';
import { normalizeSymptomDisplayText } from './SymptomQuickPicker';

interface AdminPanelViewProps {
  data: AppDataSnapshot;
  onUpsertUser: (user: {
    originalName?: string;
    name: string;
    role: UserRole;
    grade: number | null;
    classNum: number | null;
    pin?: string;
    clearPin?: boolean;
  }) => Promise<void>;
  onResetPin: (targetName: string, newPin: string) => Promise<void>;
  onToggleUserStatus: (targetName: string) => Promise<void>;
  onDeleteUser: (targetName: string) => Promise<void>;
  onUpsertDeviceModel: (model: DeviceModelRecord) => Promise<void>;
  onDeleteDeviceModel: (modelId: string) => Promise<void>;
  onBulkAssignDeviceModelsByGrade: (params: {
    assignments: { grade: number; modelId: string }[];
    syncComponents?: boolean;
  }) => Promise<void>;
  onUpsertCharger: (
    charger: ChargerRecord & { originalChargerId?: string }
  ) => Promise<void>;
  onBulkUpsertChargers: (chargers: ChargerRecord[]) => Promise<void>;
  onDeleteCharger: (chargerId: string) => Promise<void>;
  onOpenCsvModal: () => void;
  onRollover: () => Promise<void>;
  onManualBackup: () => Promise<void>;
  onUpdateConfig: (key: string, value: string) => Promise<void>;
  onSaveDistributionPolicy: (params: {
    distributionMode: DistributionMode;
    classSettings: ClassSettingRecord[];
  }) => Promise<void>;
  onRefreshData?: () => Promise<void>;
  refreshingData?: boolean;
}

type AdminSubTab = 'policy' | 'models' | 'chargers' | 'accounts' | 'backup' | 'audit';

const VALID_ADMIN_SUBTABS: readonly AdminSubTab[] = [
  'policy',
  'models',
  'chargers',
  'accounts',
  'backup',
  'audit',
];

const GAS_WEB_APP_URL =
  (import.meta.env.VITE_GAS_API_URL as string | undefined)?.trim() || '';
const BACKUP_COOLDOWN_MS = 60 * 60 * 1000;

function getRoleLabel(role: UserRole): string {
  if (role === 'TEACHER') return '담임 선생님';
  if (role === 'TUTOR') return '디지털 튜터';
  return '최고관리자';
}

function getDistributionModeMeta(mode: DistributionMode): {
  label: string;
  badgeClass: string;
} {
  if (mode === 'FRESHMAN_ONLY') {
    return {
      label: '1학년 신입생만',
      badgeClass: 'border-indigo-200 bg-indigo-50 text-indigo-800',
    };
  }
  if (mode === 'SELECTED_CLASSES') {
    return {
      label: '선택 학급만',
      badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
    };
  }
  return {
    label: '전체 학년·반',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  };
}

export function AdminPanelView({
  data,
  onUpsertUser,
  onResetPin,
  onToggleUserStatus,
  onDeleteUser,
  onUpsertDeviceModel,
  onDeleteDeviceModel,
  onBulkAssignDeviceModelsByGrade,
  onUpsertCharger,
  onBulkUpsertChargers,
  onDeleteCharger,
  onOpenCsvModal,
  onRollover,
  onManualBackup,
  onUpdateConfig,
  onSaveDistributionPolicy,
  onRefreshData,
  refreshingData = false,
}: AdminPanelViewProps) {
  const [subTab, setSubTab] = useState<AdminSubTab>(() =>
    getSavedAdminSubTab(VALID_ADMIN_SUBTABS, 'policy')
  );

  useEffect(() => {
    saveAdminSubTab(subTab);
  }, [subTab]);

  // Account Create / Edit Modal
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingOriginalName, setEditingOriginalName] = useState<string | null>(null);
  const [editingUserHasPin, setEditingUserHasPin] = useState(false);
  const [accName, setAccName] = useState('');
  const [accRole, setAccRole] = useState<UserRole>('TEACHER');
  const [accGrade, setAccGrade] = useState('1');
  const [accClass, setAccClass] = useState('1');
  const [accPin, setAccPin] = useState('');
  const [clearPinOnEdit, setClearPinOnEdit] = useState(false);
  const [showAccPin, setShowAccPin] = useState(false);
  const [accountFormError, setAccountFormError] = useState('');
  const [savingAccount, setSavingAccount] = useState(false);

  // PIN change / reset modal
  const [pinTarget, setPinTarget] = useState<UserRecord | null>(null);
  const [newPinValue, setNewPinValue] = useState('');
  const [showResetPin, setShowResetPin] = useState(false);
  const [pinFormError, setPinFormError] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  // Toggle status & PIN reset approval loading
  const [togglingName, setTogglingName] = useState<string | null>(null);
  const [approvingResetName, setApprovingResetName] = useState<string | null>(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<UserRecord | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Rollover safety phrase
  const [rolloverPhrase, setRolloverPhrase] = useState('');
  const [rollingOver, setRollingOver] = useState(false);

  // Backup & Hub Summary
  const [backupFolderId, setBackupFolderId] = useState(data.config.BACKUP_FOLDER_ID || '');
  const [backingUp, setBackingUp] = useState(false);
  const [hubSummary, setHubSummary] = useState<HubSummary | null>(null);
  const [hubJsonOpen, setHubJsonOpen] = useState(false);
  const [copiedHubUrl, setCopiedHubUrl] = useState(false);

  // Audit Log Filters
  const [auditQuery, setAuditQuery] = useState('');
  const [auditActorFilter, setAuditActorFilter] = useState('ALL');
  const [auditActionFilter, setAuditActionFilter] = useState('ALL');

  const accountSummary = useMemo(() => {
    const active = data.users.filter((u) => u.status !== 'SUSPENDED').length;
    const suspended = data.users.filter((u) => u.status === 'SUSPENDED').length;
    return { total: data.users.length, active, suspended };
  }, [data.users]);

  const resetRequestUsers = useMemo(() => {
    return data.users
      .filter((u) => u.role !== 'ADMIN' && Boolean(u.resetRequestedAt?.trim()))
      .sort((a, b) => (b.resetRequestedAt || '').localeCompare(a.resetRequestedAt || ''));
  }, [data.users]);

  const chargerSummary = useMemo(() => {
    const list = data.chargers ?? [];
    const classroom = list.filter(
      (c) => c.grade != null && c.classNum != null
    ).length;
    const other = list.length - classroom;
    const warning = list.filter(
      (c) => c.status !== '정상' && c.status !== '미사용'
    ).length;
    return { total: list.length, classroom, other, warning };
  }, [data.chargers]);

  const policySummary = useMemo(() => {
    const mode = data.config?.DISTRIBUTION_MODE || 'ALL';
    const settings = data.classSettings ?? [];
    const targetCount = settings.filter((c) => c.isTargetClass).length;
    return {
      mode,
      meta: getDistributionModeMeta(mode),
      targetCount,
      totalClasses: settings.length,
    };
  }, [data.config?.DISTRIBUTION_MODE, data.classSettings]);

  const backupCooldownInfo = useMemo(() => {
    const lastIso = data.config.LAST_MANUAL_BACKUP_AT || '';
    if (!lastIso) {
      return { inCooldown: false, remainMinutes: 0 };
    }
    const lastMs = new Date(lastIso).getTime();
    if (!Number.isFinite(lastMs)) {
      return { inCooldown: false, remainMinutes: 0 };
    }
    const elapsed = Date.now() - lastMs;
    if (elapsed >= 0 && elapsed < BACKUP_COOLDOWN_MS) {
      return {
        inCooldown: true,
        remainMinutes: Math.max(1, Math.ceil((BACKUP_COOLDOWN_MS - elapsed) / 60000)),
      };
    }
    return { inCooldown: false, remainMinutes: 0 };
  }, [data.config.LAST_MANUAL_BACKUP_AT]);

  const auditActors = useMemo(() => {
    return Array.from(new Set(data.auditLogs.map((l) => l.actor).filter(Boolean))).sort(
      (a, b) => a.localeCompare(b, 'ko')
    );
  }, [data.auditLogs]);

  const auditActions = useMemo(() => {
    return Array.from(new Set(data.auditLogs.map((l) => l.action).filter(Boolean))).sort(
      (a, b) => a.localeCompare(b, 'ko')
    );
  }, [data.auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    return data.auditLogs.filter((log) => {
      if (auditActorFilter !== 'ALL' && log.actor !== auditActorFilter) return false;
      if (auditActionFilter !== 'ALL' && log.action !== auditActionFilter) return false;
      if (!q) return true;
      return (
        log.actor.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.detail.toLowerCase().includes(q) ||
        log.role.toLowerCase().includes(q)
      );
    });
  }, [data.auditLogs, auditActorFilter, auditActionFilter, auditQuery]);

  useEffect(() => {
    setBackupFolderId(data.config.BACKUP_FOLDER_ID || '');
  }, [data.config]);

  useEffect(() => {
    if (subTab === 'backup' && hubJsonOpen) {
      gasApi.getHubSummary().then(setHubSummary).catch(() => {});
    }
  }, [subTab, hubJsonOpen, data.dataVersion, data.config.DISTRIBUTION_MODE, data.classSettings]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteTarget) {
        setDeleteTarget(null);
      } else if (pinTarget) {
        setPinTarget(null);
      } else if (accountModalOpen) {
        setAccountModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [accountModalOpen, pinTarget, deleteTarget]);

  const openCreateAccountModal = () => {
    setEditingOriginalName(null);
    setEditingUserHasPin(false);
    setAccName('');
    setAccRole('TEACHER');
    setAccGrade('1');
    setAccClass('1');
    setAccPin('');
    setClearPinOnEdit(false);
    setShowAccPin(false);
    setAccountFormError('');
    setAccountModalOpen(true);
  };

  const openEditAccountModal = (u: UserRecord) => {
    setEditingOriginalName(u.name);
    setEditingUserHasPin(u.hasPin !== false);
    setAccName(u.name);
    setAccRole(u.role);
    setAccGrade(String(u.grade ?? 1));
    setAccClass(String(u.classNum ?? 1));
    setAccPin('');
    setClearPinOnEdit(false);
    setShowAccPin(false);
    setAccountFormError('');
    setAccountModalOpen(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountFormError('');
    const cleanName = accName.trim();
    const cleanPin = accPin.trim();

    if (!cleanName) {
      setAccountFormError('성함을 입력해 주세요.');
      return;
    }

    const requiredPinLength = accRole === 'ADMIN' ? 6 : 4;
    const pinRegex = new RegExp(`^\\d{${requiredPinLength}}$`);

    if (!editingOriginalName) {
      if (accRole === 'ADMIN' && !pinRegex.test(cleanPin)) {
        setAccountFormError(`최고관리자 PIN 번호는 숫자 ${requiredPinLength}자리로 입력해 주세요.`);
        return;
      }
      if (accRole !== 'ADMIN' && cleanPin && !pinRegex.test(cleanPin)) {
        setAccountFormError('PIN 번호는 숫자 4자리로 입력하거나 비워두어 주세요.');
        return;
      }
    } else if (!clearPinOnEdit && cleanPin && !pinRegex.test(cleanPin)) {
      setAccountFormError(`PIN 번호를 변경하려면 숫자 ${requiredPinLength}자리로 입력해 주세요.`);
      return;
    }

    setSavingAccount(true);
    try {
      await onUpsertUser({
        originalName: editingOriginalName ?? undefined,
        name: cleanName,
        role: accRole,
        grade: accRole === 'TEACHER' ? Number(accGrade) : null,
        classNum: accRole === 'TEACHER' ? Number(accClass) : null,
        pin: clearPinOnEdit ? '' : cleanPin || undefined,
        clearPin: editingOriginalName && accRole !== 'ADMIN' ? clearPinOnEdit : undefined,
      });
      setAccountModalOpen(false);
    } catch (err) {
      setAccountFormError(err instanceof Error ? err.message : '계정 저장에 실패했습니다.');
    } finally {
      setSavingAccount(false);
    }
  };

  const openPinResetModal = (u: UserRecord) => {
    setPinTarget(u);
    setNewPinValue('');
    setShowResetPin(false);
    setPinFormError('');
  };

  const handleConfirmPinReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinTarget) return;
    const cleanPin = newPinValue.trim();
    const requiredPinLength = pinTarget.role === 'ADMIN' ? 6 : 4;
    const pinRegex = new RegExp(`^\\d{${requiredPinLength}}$`);
    if (!pinRegex.test(cleanPin)) {
      setPinFormError(`새 PIN 번호는 숫자 ${requiredPinLength}자리로 입력해 주세요.`);
      return;
    }
    setSavingPin(true);
    setPinFormError('');
    try {
      await onResetPin(pinTarget.name, cleanPin);
      setPinTarget(null);
      setNewPinValue('');
    } catch (err) {
      setPinFormError(err instanceof Error ? err.message : 'PIN 변경에 실패했습니다.');
    } finally {
      setSavingPin(false);
    }
  };

  const handleClearPinToUnset = async () => {
    if (!pinTarget || pinTarget.role === 'ADMIN') return;
    setSavingPin(true);
    setPinFormError('');
    try {
      await onResetPin(pinTarget.name, '');
      setPinTarget(null);
      setNewPinValue('');
    } catch (err) {
      setPinFormError(err instanceof Error ? err.message : 'PIN 초기화에 실패했습니다.');
    } finally {
      setSavingPin(false);
    }
  };

  const handleApprovePinReset = async (u: UserRecord) => {
    if (u.role === 'ADMIN' || approvingResetName) return;
    setApprovingResetName(u.name);
    try {
      await onResetPin(u.name, '');
    } finally {
      setApprovingResetName(null);
    }
  };

  const handleToggleStatus = async (u: UserRecord) => {
    if (u.role === 'ADMIN') return;
    setTogglingName(u.name);
    try {
      await onToggleUserStatus(u.name);
    } finally {
      setTogglingName(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteTarget.role === 'ADMIN') return;
    setDeletingAccount(true);
    try {
      await onDeleteUser(deleteTarget.name);
      setDeleteTarget(null);
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleRolloverSubmit = async () => {
    if (rolloverPhrase.trim() !== '학년도 전환') return;
    setRollingOver(true);
    try {
      await onRollover();
      setRolloverPhrase('');
    } finally {
      setRollingOver(false);
    }
  };

  const handleRunBackup = async () => {
    setBackingUp(true);
    try {
      await onManualBackup();
    } finally {
      setBackingUp(false);
    }
  };

  const handleCopyHubUrl = async () => {
    const summaryUrl = GAS_WEB_APP_URL
      ? `${GAS_WEB_APP_URL}?action=summary`
      : 'https://script.google.com/macros/s/<GAS_DEPLOYMENT_ID>/exec?action=summary';
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(summaryUrl);
      }
      setCopiedHubUrl(true);
      window.setTimeout(() => setCopiedHubUrl(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const renderResetRequestsCard = (showGoToAccountsButton: boolean) => {
    if (resetRequestUsers.length === 0) return null;
    return (
      <section
        aria-label="PIN 초기화 요청 목록"
        className="overflow-hidden rounded-2xl border border-amber-300 bg-amber-50/70 shadow-xs"
      >
        <div className="flex flex-col gap-2 border-b border-amber-200/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-100 text-amber-800">
              <BellRing className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-bold text-amber-950">PIN 초기화 요청</h2>
            <span className="inline-flex items-center rounded-full border border-red-200 bg-red-600 px-2.5 py-0.5 text-[11px] font-bold text-white tabular-nums">
              초기화 요청 {resetRequestUsers.length}건
            </span>
            <span className="text-xs text-amber-900/80">
              초기화 완료 클릭 시 PIN이 미설정(빈값)으로 초기화되며 요청이 해제됩니다.
            </span>
          </div>
          {showGoToAccountsButton && (
            <button
              type="button"
              onClick={() => setSubTab('accounts')}
              className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 whitespace-nowrap"
            >
              계정 · PIN 관리로 이동
            </button>
          )}
        </div>

        <ul className="divide-y divide-amber-200/70 bg-white/90">
          {resetRequestUsers.map((u) => {
            const isApproving = approvingResetName === u.name;
            return (
              <li
                key={`reset-req-${u.name}`}
                className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-sm font-bold text-slate-900">{u.name}</span>
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                      u.role === 'TEACHER'
                        ? 'border-blue-200 bg-blue-50 text-blue-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    {u.role === 'TEACHER'
                      ? `${u.grade ?? '-'}학년 ${u.classNum ?? '-'}반 담임`
                      : '디지털 튜터'}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 tabular-nums">
                    <Clock className="h-3 w-3" />
                    요청 시각 {formatShortDate(u.resetRequestedAt || null)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={Boolean(approvingResetName)}
                  onClick={() => handleApprovePinReset(u)}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-amber-600 disabled:opacity-50 whitespace-nowrap"
                >
                  {isApproving ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      초기화 처리 중...
                    </>
                  ) : (
                    <>
                      <RotateCcw className="h-3.5 w-3.5" />
                      초기화 완료
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  };

  return (
    <div className="space-y-4">
      <div className="charger-no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-lg font-bold text-slate-900 whitespace-nowrap">
            최고관리자 설정
          </h1>
          {resetRequestUsers.length > 0 && (
            <button
              type="button"
              onClick={() => setSubTab('accounts')}
              className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-bold text-red-700 transition-colors hover:bg-red-100 tabular-nums whitespace-nowrap"
            >
              <BellRing className="h-3.5 w-3.5" />
              초기화 요청 {resetRequestUsers.length}건
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onRefreshData && (
            <button
              type="button"
              disabled={refreshingData}
              onClick={() => void onRefreshData()}
              title="최신 데이터만 다시 불러오기 (로그인 유지)"
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-slate-600 ${refreshingData ? 'animate-spin' : ''}`}
              />
              {refreshingData ? '새로고침 중...' : '새로고침'}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenCsvModal}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Upload className="h-4 w-4" />
            CSV 안전 일괄 업로드 (Diff)
          </button>
        </div>
      </div>

      {/* Top PIN Reset Requests Alert Card (visible immediately when viewing other tabs) */}
      {subTab !== 'accounts' && (
        <div className="charger-no-print">{renderResetRequestsCard(true)}</div>
      )}

      {/* Top 4 Slim Summary Cards */}
      <div className="charger-no-print grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setSubTab('accounts')}
          title={`등록 계정 전체 ${accountSummary.total}명`}
          className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left shadow-xs transition-colors hover:border-indigo-200 hover:bg-indigo-50/20"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-500">활성 계정</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <span className="text-lg font-bold leading-tight text-slate-900 tabular-nums">
                {accountSummary.active}명
              </span>
              {resetRequestUsers.length > 0 && (
                <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-700 tabular-nums">
                  초기화 요청 {resetRequestUsers.length}건
                </span>
              )}
              {accountSummary.suspended > 0 && (
                <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 tabular-nums">
                  정지 {accountSummary.suspended}명
                </span>
              )}
            </div>
          </div>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700">
            <Users className="h-4 w-4" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('models')}
          title={`마스터 등록 기기 ${data.devices.length}대`}
          className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left shadow-xs transition-colors hover:border-indigo-200 hover:bg-indigo-50/20"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-500">기기 모델</div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <span className="text-lg font-bold leading-tight text-slate-900 tabular-nums">
                {(data.deviceModels ?? []).length}종
              </span>
            </div>
          </div>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700">
            <Laptop className="h-4 w-4" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('chargers')}
          title={`전체 ${chargerSummary.total}대 (교실 ${chargerSummary.classroom} · 기타 ${chargerSummary.other})`}
          className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left shadow-xs transition-colors hover:border-indigo-200 hover:bg-indigo-50/20"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-500">배치 충전함</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <span className="text-lg font-bold leading-tight text-slate-900 tabular-nums">
                {chargerSummary.total}대
              </span>
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums whitespace-nowrap">
                교실 {chargerSummary.classroom} · 기타 {chargerSummary.other}
              </span>
              {chargerSummary.warning > 0 && (
                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 tabular-nums whitespace-nowrap">
                  점검 {chargerSummary.warning}대
                </span>
              )}
            </div>
          </div>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700">
            <BatteryCharging className="h-4 w-4" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('policy')}
          title={`배부 대상 ${policySummary.targetCount} / ${policySummary.totalClasses}학급`}
          className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left shadow-xs transition-colors hover:border-indigo-200 hover:bg-indigo-50/20"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-500">배부 정책 모드</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <span className="truncate text-base font-bold leading-tight text-slate-900">
                {policySummary.meta.label}
              </span>
              <span
                className={`inline-flex items-center rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-bold ${policySummary.meta.badgeClass}`}
              >
                {policySummary.mode}
              </span>
            </div>
          </div>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-purple-200 bg-purple-50 text-purple-700">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
        </button>
      </div>

      {/* Pill-style Sub-navigation */}
      <nav
        aria-label="최고관리자 세부 설정 메뉴"
        className="charger-no-print flex flex-wrap items-center gap-2"
      >
        {(
          [
            ['policy', '배부 정책 · 대상 학급', SlidersHorizontal],
            ['models', '기기 모델 관리', Laptop],
            ['chargers', '충전함 관리', BatteryCharging],
            ['accounts', '계정 · PIN 관리', Users],
            ['backup', '백업 & 복원', DatabaseBackup],
            ['audit', '감사로그', FileClock],
          ] as const
        ).map(([key, label, Icon]) => {
          const active = subTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-all whitespace-nowrap ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {key === 'accounts' && resetRequestUsers.length > 0 && (
                <span
                  className={`ml-0.5 inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    active
                      ? 'bg-red-500 text-white'
                      : 'bg-red-600 text-white'
                  }`}
                >
                  초기화 요청 {resetRequestUsers.length}건
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Sub-tab: Distribution Policy & Target Class Management */}
      {subTab === 'policy' && (
        <DistributionPolicyManager
          distributionMode={data.config?.DISTRIBUTION_MODE || 'ALL'}
          classSettings={data.classSettings ?? []}
          onSavePolicy={onSaveDistributionPolicy}
        />
      )}

      {/* Sub-tab: Device Model Master Management */}
      {subTab === 'models' && (
        <DeviceModelManager
          models={data.deviceModels ?? []}
          devices={data.devices ?? []}
          onUpsertModel={onUpsertDeviceModel}
          onDeleteModel={onDeleteDeviceModel}
          onBulkAssignByGrade={onBulkAssignDeviceModelsByGrade}
        />
      )}

      {/* Sub-tab: Charger Master Management */}
      {subTab === 'chargers' && (
        <ChargerManager
          chargers={data.chargers ?? []}
          onUpsertCharger={onUpsertCharger}
          onBulkUpsertChargers={onBulkUpsertChargers}
          onDeleteCharger={onDeleteCharger}
        />
      )}

      {/* Sub-tab: Accounts & PIN Management */}
      {subTab === 'accounts' && (
        <div className="space-y-4">
          {renderResetRequestsCard(false)}

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-700">
                <Users className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900">
                    계정 및 PIN 관리 ({accountSummary.total}명)
                  </h2>
                  {resetRequestUsers.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700 tabular-nums">
                      <BellRing className="h-3 w-3" />
                      초기화 요청 {resetRequestUsers.length}건
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  활성 {accountSummary.active}명 · 정지 {accountSummary.suspended}명 — 정지된 계정은 로그인 화면에서 즉시 차단됩니다.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={openCreateAccountModal}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <UserPlus className="h-4 w-4" />
              + 담임 / 튜터 등록
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-5 py-3">성명</th>
                  <th className="px-4 py-3">역할 · 담당 반</th>
                  <th className="px-4 py-3">계정 상태</th>
                  <th className="px-4 py-3">최근 갱신</th>
                  <th className="px-5 py-3 text-right">관리</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.users.map((u) => {
                  const isSuspended = u.status === 'SUSPENDED';
                  const isAdmin = u.role === 'ADMIN';
                  const isToggling = togglingName === u.name;

                  const roleBadgeClass = isAdmin
                    ? 'border-amber-200 bg-gradient-to-r from-purple-50 to-amber-50 text-purple-800'
                    : u.role === 'TEACHER'
                    ? 'border-blue-200 bg-blue-50 text-blue-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800';

                  return (
                    <tr
                      key={u.name}
                      className={
                        isSuspended
                          ? 'bg-slate-50/90 opacity-60 transition-colors'
                          : 'bg-white text-slate-900 transition-colors hover:bg-slate-50/70'
                      }
                    >
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            isSuspended ? 'text-slate-500 line-through' : 'text-slate-900'
                          }`}
                        >
                          {u.name}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${roleBadgeClass}`}
                          >
                            {isAdmin && <Crown className="h-3 w-3 text-amber-600" />}
                            {getRoleLabel(u.role)}
                            <span className="font-mono text-[10px] opacity-75">
                              {u.role}
                            </span>
                          </span>
                          {u.role === 'TEACHER' && (
                            <span
                              className={`font-semibold tabular-nums ${
                                isSuspended ? 'text-slate-400' : 'text-blue-700'
                              }`}
                            >
                              {u.grade}학년 {u.classNum}반
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {isSuspended ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">
                              <Ban className="h-3 w-3" />
                              정지됨
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              활성
                            </span>
                          )}
                          {u.hasPin === false && (
                            <span
                              title="최초 로그인 시 본인이 직접 4자리 PIN을 설정합니다."
                              className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                            >
                              <KeyRound className="h-3 w-3" />
                              미설정
                            </span>
                          )}
                          {u.role !== 'ADMIN' && Boolean(u.resetRequestedAt?.trim()) && (
                            <span
                              title={`PIN 초기화 요청 시각: ${formatShortDate(u.resetRequestedAt || null)}`}
                              className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700"
                            >
                              <BellRing className="h-3 w-3" />
                              초기화 요청
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {formatShortDate(u.updatedAt)}
                      </td>

                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditAccountModal(u)}
                            className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Pencil className="h-3.5 w-3.5 text-slate-500" />
                            수정
                          </button>

                          <button
                            type="button"
                            onClick={() => openPinResetModal(u)}
                            className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                            PIN 변경/초기화
                          </button>

                          <button
                            type="button"
                            disabled={isAdmin || isToggling}
                            title={
                              isAdmin
                                ? '최고관리자 계정은 정지할 수 없습니다.'
                                : isSuspended
                                ? '계정 정지 해제'
                                : '계정 정지'
                            }
                            onClick={() => handleToggleStatus(u)}
                            className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 ${
                              isSuspended
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            }`}
                          >
                            {isSuspended ? '해제' : '정지'}
                          </button>

                          <button
                            type="button"
                            disabled={isAdmin}
                            title={
                              isAdmin
                                ? '최고관리자 계정은 삭제할 수 없습니다.'
                                : `${u.name} 계정 삭제`
                            }
                            onClick={() => setDeleteTarget(u)}
                            className="inline-flex h-9 items-center gap-1 rounded-lg border border-red-200 bg-red-50/70 px-2.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-white disabled:text-slate-400 disabled:opacity-40 whitespace-nowrap"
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
          </div>
        </div>
      )}

      {/* Sub-tab: Backup & Restore + Collapsible Hub Summary + Separated Danger Zone */}
      {subTab === 'backup' && (
        <div className="space-y-6">
          {/* Backup & Restore Main Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700">
                  <DatabaseBackup className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Google Drive 백업 &amp; 복원 안내
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    지정된 Google Drive 폴더로 전체 시트 스냅샷을 안전하게 백업하고, 필요 시 시트별 복원을 진행합니다.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {backupCooldownInfo.inCooldown ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 tabular-nums whitespace-nowrap">
                    <Clock className="h-3.5 w-3.5" />
                    쿨다운 대기 ({backupCooldownInfo.remainMinutes}분 남음)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 whitespace-nowrap">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    백업 가능 (1시간 쿨다운)
                  </span>
                )}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left: Folder ID + Manual Backup Execution */}
              <div className="space-y-4 lg:col-span-7">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Google Drive 백업 폴더 ID (<span className="font-mono">Config.BACKUP_FOLDER_ID</span>)
                  </label>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      type="text"
                      value={backupFolderId}
                      onChange={(e) => setBackupFolderId(e.target.value)}
                      placeholder="예: 1AbCdefGhIjKlMnOpQrStUvWxYz"
                      className="h-10 flex-1 rounded-lg border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => onUpdateConfig('BACKUP_FOLDER_ID', backupFolderId)}
                      className="h-10 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      폴더 ID 저장
                    </button>
                  </div>
                  <div className="mt-2 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs text-slate-600">
                    <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
                    <span>
                      구글 드라이브 백업 폴더 URL(
                      <span className="font-mono text-[11px] text-slate-700">
                        drive.google.com/drive/folders/<strong>[폴더ID]</strong>
                      </span>
                      ) 끝부분의 ID를 입력하면 폴더명 검색 없이 해당 폴더로 즉시 사본이 저장됩니다.
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      마지막 백업 일시
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {formatShortDate(data.config.LAST_MANUAL_BACKUP_AT || null)}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      수동 백업은 서버에서 1시간 쿨다운이 강제됩니다.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={backingUp}
                    onClick={handleRunBackup}
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <DatabaseBackup className="h-4 w-4" />
                    {backingUp ? '백업 실행 중...' : '수동 백업 실행'}
                  </button>
                </div>
              </div>

              {/* Right: Restore Procedure Guide (Future Extensibility) */}
              <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-4 lg:col-span-5">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Info className="h-4 w-4 text-indigo-600" />
                    <h3 className="text-sm font-bold text-slate-900">
                      시트 복원 절차 안내 (차후 원클릭 복원 확장용)
                    </h3>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    백업 파일(예: <span className="font-mono text-[11px]">디벗On_BACKUP_YYYYMMDD</span>)을 이용해 이전 시점으로 복원할 때는 아래 순서로 진행하세요.
                  </p>
                  <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-slate-700">
                    <li>Google Drive 백업 폴더에서 복원할 날짜의 스프레드시트를 엽니다.</li>
                    <li>
                      복구 대상 시트(<span className="font-mono text-[11px]">Devices, Students, Inspections, Config</span> 등)의 데이터를 운영 시트에 덮어씁니다.
                    </li>
                    <li>
                      반영 후 <span className="font-mono text-[11px]">Config.dataVersion</span> 값을 새 타임스탬프로 갱신하면 전 사용자 캐시가 즉시 동기화됩니다.
                    </li>
                  </ol>
                </div>
                <div className="mt-4 rounded-lg border border-indigo-100 bg-indigo-50/70 px-3 py-2 text-[11px] font-medium text-indigo-800">
                  자동 복원 시트 덮어쓰기 API는 향후 버전에서 본 영역에 추가될 예정입니다.
                </div>
              </div>
            </div>
          </div>

          {/* Collapsible 1-line Hub Summary Banner (Default Collapsed) */}
          <section
            aria-label="통합관제센터 연동"
            className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
          >
            <div className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <span className="text-sm font-bold text-slate-900">
                  통합관제센터 연동
                </span>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                  ?action=summary
                </span>
                <span className="text-xs text-slate-500">
                  hub.srider.kr 경량 현황 API ({policySummary.meta.label} 기준)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setHubJsonOpen((v) => !v)}
                  aria-expanded={hubJsonOpen}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  {hubJsonOpen ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      JSON 접기
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      JSON 미리보기
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleCopyHubUrl}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                >
                  {copiedHubUrl ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      URL 복사됨
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      URL 복사
                    </>
                  )}
                </button>
              </div>
            </div>

            {hubJsonOpen && (
              <div className="border-t border-slate-100 bg-slate-50/60 p-4">
                <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 font-mono text-xs leading-relaxed text-slate-100">
                  {JSON.stringify(
                    hubSummary ??
                      (() => {
                        const mode = data.config?.DISTRIBUTION_MODE || 'ALL';
                        const safeClassSettings = data.classSettings ?? [];
                        const targetIds = new Set(
                          data.devices
                            .filter((d) => isDeviceInTargetScope(d, safeClassSettings, mode))
                            .map((d) => d.deviceId)
                        );
                        return {
                          totalDevices: targetIds.size,
                          inspectedCount: new Set(
                            data.inspections
                              .filter((i) => targetIds.has(i.deviceId))
                              .map((i) => i.deviceId)
                          ).size,
                          openIssues: data.issues.filter(
                            (i) => i.status !== '완료' && targetIds.has(i.deviceId)
                          ).length,
                          ipWarnings: 0,
                          dataVersion: data.dataVersion,
                        };
                      })(),
                    null,
                    2
                  )}
                </pre>
              </div>
            )}
          </section>

          {/* Separated Danger Zone (Academic Year Rollover) */}
          <section
            aria-label="위험 작업 (Danger Zone)"
            className="rounded-2xl border border-red-200 bg-gradient-to-br from-red-50/85 via-rose-50/50 to-amber-50/60 p-5 shadow-sm sm:p-6"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-red-200 bg-red-100 text-red-700">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-red-950">
                    위험 작업 (Danger Zone)
                  </h2>
                  <span className="inline-flex items-center rounded-full border border-red-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-red-700">
                    일괄 초기화 · 실행 전 확인 필수
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-red-900/80">
                  아래 작업은 전체 기기 배정 데이터에 일괄 적용되므로 일반 백업/설정 영역과 분리되어 있습니다.
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-red-200 bg-white/95 p-4 sm:p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="max-w-xl space-y-1.5">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="h-4 w-4 text-red-700" />
                    <h3 className="text-sm font-bold text-red-950">
                      학년도 전환 (학생 배정 초기화)
                    </h3>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    새 학년도 배정을 위해 전체 기기({data.devices.length}대)의{' '}
                    <strong className="text-slate-900">학년·반·번호·학생명</strong>만 초기화하며, 관리번호·S/N·도입연도·무선 IP·공통 Wi-Fi는 안전하게 유지됩니다.
                  </p>
                </div>

                <div className="w-full max-w-md rounded-lg border border-red-100 bg-red-50/50 p-3">
                  <label className="block text-xs font-semibold text-red-950">
                    실행 확인 문구: <span className="font-mono text-red-700">학년도 전환</span>
                  </label>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={rolloverPhrase}
                      onChange={(e) => setRolloverPhrase(e.target.value)}
                      placeholder="학년도 전환"
                      className="h-10 flex-1 rounded-lg border border-red-200 bg-white px-3 text-sm text-slate-900 focus:border-red-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={rollingOver || rolloverPhrase.trim() !== '학년도 전환'}
                      onClick={handleRolloverSubmit}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <AlertTriangle className="h-4 w-4" />
                      {rollingOver ? '초기화 진행 중...' : '배정 정보 일괄 초기화'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Sub-tab: Dedicated Audit Logs with Actor & Action Filters */}
      {subTab === 'audit' && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700">
                <FileClock className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  서버 강제 감사 로그 (AuditLogs)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  GAS <span className="font-mono">doPost</span> 내부에서 변경 성공 시 자동 기록되며 작업자·액션별로 추적할 수 있습니다.
                </p>
              </div>
            </div>

            <span className="inline-flex items-center self-start rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-xs font-semibold text-slate-600 tabular-nums whitespace-nowrap sm:self-auto">
              표시 {filteredAuditLogs.length} / 전체 {data.auditLogs.length}건
            </span>
          </div>

          {/* Actor / Action / Keyword Filters */}
          <div className="grid grid-cols-1 gap-2.5 border-b border-slate-100 bg-slate-50/70 px-5 py-3.5 md:grid-cols-12">
            <div className="relative md:col-span-5">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="작업자, 액션, 상세 내역 키워드 검색"
                className="h-10 w-full rounded-lg border border-slate-200 bg-white pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div className="md:col-span-3">
              <select
                aria-label="작업자 필터"
                value={auditActorFilter}
                onChange={(e) => setAuditActorFilter(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-indigo-600 focus:outline-none"
              >
                <option value="ALL">전체 작업자 ({auditActors.length}명)</option>
                {auditActors.map((actor) => (
                  <option key={actor} value={actor}>
                    {actor}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <select
                aria-label="작업 액션 필터"
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-indigo-600 focus:outline-none"
              >
                <option value="ALL">전체 액션 ({auditActions.length}종)</option>
                {auditActions.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center md:col-span-1 md:justify-end">
              {(auditActorFilter !== 'ALL' ||
                auditActionFilter !== 'ALL' ||
                auditQuery.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setAuditActorFilter('ALL');
                    setAuditActionFilter('ALL');
                    setAuditQuery('');
                  }}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 whitespace-nowrap"
                >
                  초기화
                </button>
              )}
            </div>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              선택한 작업자·액션 조건에 해당하는 감사 로그가 없습니다.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="px-5 py-3">일시</th>
                    <th className="px-4 py-3">작업자</th>
                    <th className="px-4 py-3">액션</th>
                    <th className="px-5 py-3">상세 내역</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAuditLogs.map((log, i) => (
                    <tr key={`${log.timestamp}-${i}`} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        {formatShortDate(log.timestamp)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-semibold text-slate-900">{log.actor}</span>{' '}
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500">
                          {log.role}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-flex items-center rounded-md border border-indigo-100 bg-indigo-50/60 px-2 py-0.5 font-semibold text-indigo-900">
                          {log.action}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-slate-600">
                        {normalizeSymptomDisplayText(log.detail)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Account Create / Edit Modal */}
      {accountModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setAccountModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingOriginalName ? '계정 정보 수정' : '담임 / 튜터 신규 등록'}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {editingOriginalName
                    ? '성명, 역할, 담당 학급 및 PIN 설정을 수정합니다.'
                    : 'PIN을 비워두고 등록하면 최초 로그인 시 사용자가 직접 4자리 PIN을 설정합니다.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                aria-label="닫기"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAccount} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">이름</label>
                <input
                  type="text"
                  required
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder="예: 강서현"
                  className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">역할</label>
                {editingOriginalName && accRole === 'ADMIN' ? (
                  <div className="mt-1.5 flex h-10 items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700">
                    최고관리자 (ADMIN · 변경 불가)
                  </div>
                ) : (
                  <select
                    value={accRole}
                    onChange={(e) => setAccRole(e.target.value as UserRole)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="TEACHER">담임 선생님 (TEACHER)</option>
                    <option value="TUTOR">디지털 튜터 (TUTOR)</option>
                  </select>
                )}
              </div>

              {accRole === 'TEACHER' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">담당 학년</label>
                    <select
                      value={accGrade}
                      onChange={(e) => setAccGrade(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="1">1학년</option>
                      <option value="2">2학년</option>
                      <option value="3">3학년</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">담당 반</label>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      required
                      value={accClass}
                      onChange={(e) => setAccClass(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  {editingOriginalName
                    ? accRole === 'ADMIN'
                      ? 'PIN 번호 (6자리, 비워두면 기존 PIN 유지)'
                      : editingUserHasPin
                      ? 'PIN 번호 (선택 · 비워두면 기존 PIN 유지)'
                      : 'PIN 번호 (현재 미설정 · 비워두면 최초 로그인 시 본인 등록)'
                    : 'PIN 번호 (선택 · 비워두면 최초 로그인 시 본인 등록)'}
                </label>
                <div className="relative mt-1.5 flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    maxLength={accRole === 'ADMIN' ? 6 : 4}
                    disabled={clearPinOnEdit}
                    value={accPin}
                    onChange={(e) =>
                      setAccPin(
                        e.target.value.replace(/\D/g, '').slice(0, accRole === 'ADMIN' ? 6 : 4)
                      )
                    }
                    placeholder={
                      accRole === 'ADMIN'
                        ? '숫자 6자리 (예: 123456)'
                        : clearPinOnEdit
                        ? '저장 시 PIN 미설정(최초 등록)으로 전환됩니다'
                        : '비워두면 최초 로그인 시 본인 등록 (숫자 4자리)'
                    }
                    className={`h-10 w-full rounded-lg border border-slate-300 pr-10 pl-3 font-mono text-sm tracking-[0.2em] text-slate-900 placeholder:font-sans placeholder:text-xs placeholder:tracking-normal focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 ${
                      showAccPin ? '' : 'pin-masked'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowAccPin((v) => !v)}
                    aria-label={showAccPin ? 'PIN 숨기기' : 'PIN 보기'}
                    className="absolute right-2 flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                  >
                    {showAccPin ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {editingOriginalName && accRole !== 'ADMIN' && editingUserHasPin && (
                  <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={clearPinOnEdit}
                      onChange={(e) => {
                        setClearPinOnEdit(e.target.checked);
                        if (e.target.checked) setAccPin('');
                      }}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                    />
                    <span>PIN 비우기 (미설정으로 전환 · 다음 로그인 시 본인 재등록)</span>
                  </label>
                )}
              </div>

              {accountFormError && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {accountFormError}
                </p>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(false)}
                  className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={savingAccount}
                  className="h-10 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingAccount
                    ? '저장 중...'
                    : editingOriginalName
                    ? '수정 저장'
                    : '계정 등록'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PIN Change / Reset Modal */}
      {pinTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setPinTarget(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">PIN 번호 변경 / 초기화</h3>
                <p className="mt-1 text-xs text-slate-500">
                  {pinTarget.name} ({getRoleLabel(pinTarget.role)}) 계정의 새{' '}
                  {pinTarget.role === 'ADMIN' ? '6자리' : '4자리'} PIN 번호를 입력하세요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPinTarget(null)}
                aria-label="닫기"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmPinReset} className="mt-4 space-y-4" autoComplete="off">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  새 PIN (숫자 {pinTarget.role === 'ADMIN' ? 6 : 4}자리)
                </label>
                <div className="relative mt-1.5 flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    required
                    maxLength={pinTarget.role === 'ADMIN' ? 6 : 4}
                    autoFocus
                    value={newPinValue}
                    onChange={(e) => {
                      const maxLen = pinTarget.role === 'ADMIN' ? 6 : 4;
                      setNewPinValue(e.target.value.replace(/\D/g, '').slice(0, maxLen));
                      setPinFormError('');
                    }}
                    placeholder={pinTarget.role === 'ADMIN' ? '예: 123456' : '예: 1234'}
                    className={`h-11 w-full rounded-lg border border-slate-300 pr-10 pl-3.5 font-mono text-base tracking-[0.25em] text-slate-900 placeholder:font-sans placeholder:text-sm placeholder:tracking-normal focus:border-blue-600 focus:outline-none ${
                      showResetPin ? '' : 'pin-masked'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPin((v) => !v)}
                    aria-label={showResetPin ? 'PIN 숨기기' : 'PIN 보기'}
                    className="absolute right-2 flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                  >
                    {showResetPin ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              {pinFormError && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {pinFormError}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {pinTarget.role !== 'ADMIN' ? (
                  <button
                    type="button"
                    disabled={savingPin}
                    onClick={handleClearPinToUnset}
                    className="h-10 rounded-lg border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    미설정으로 초기화
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPinTarget(null)}
                    className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    취소
                  </button>
                  <button
                    type="submit"
                    disabled={savingPin}
                    className="h-10 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {savingPin ? '저장 중...' : 'PIN 즉시 변경'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Account Confirmation Modal */}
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
                <h3 className="text-base font-bold text-slate-900">계정 삭제 확인</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  <strong className="text-slate-900">{deleteTarget.name}</strong> (
                  {getRoleLabel(deleteTarget.role)}
                  {deleteTarget.role === 'TEACHER'
                    ? ` · ${deleteTarget.grade}학년 ${deleteTarget.classNum}반`
                    : ''}
                  ) 계정을 영구 삭제하시겠습니까? 삭제된 계정은 즉시 로그인할 수 없으며, 일시 정지가 필요하면 삭제 대신 &lsquo;정지&rsquo;를 이용해 주세요.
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
                disabled={deletingAccount}
                onClick={handleConfirmDelete}
                className="h-10 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingAccount ? '삭제 중...' : '삭제 확인'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
