import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Loader2, LogOut, Users } from 'lucide-react';
import {
  ActiveTab,
  AppDataSnapshot,
  AuthSession,
  BackupRecord,
  ChargerRecord,
  ChargerStatus,
  ClassSettingRecord,
  ClassSummary,
  DeviceComponents,
  DeviceLocation,
  DeviceModelRecord,
  DeviceRecord,
  DeviceStatus,
  DistributionMode,
  EnrollmentStatus,
  IssueStatus,
  RolePermissionsConfig,
  StudentRecord,
  UserRecord,
  UserRole,
} from './types';
import {
  clearRawNonStandardEnrollmentDeviceIds,
  gasApi,
  getRawNonStandardEnrollmentDeviceIds,
  registerAuthFailureHandler,
  resolveCommonWifi,
} from './services/gasApi';
import {
  clearSavedAdminSubTab,
  clearSession,
  getSavedActiveTab,
  getSavedSession,
  saveActiveTab,
  saveSession,
} from './utils/authSessionStorage';
import { detectFleetIpAnomalies } from './utils/ipValidation';
import { buildClassSummaries } from './utils/classAggregator';
import { resolveStudentEmailDomain } from './utils/emailDomain';
import { isUnassignedDeviceId, parseStudentId } from './utils/gradeClassSort';
import {
  isStudentSpareDevice,
  isTeacherCategoryDevice,
  normalizeEnrollmentStatus,
} from './utils/deviceStatusLocation';
import {
  canCreateOrDeleteDevice,
  canEditDeviceMasterFields,
  canEditDeviceStatusAndComponents,
  canManageAdmin,
  canManageStudents,
  canSwapDevice,
  canUploadCsv,
  getEffectiveRolePermissions,
  isClassInUserScope,
  isDeviceInUserScope,
  isStatusAllowedForRole,
  parseRolePermissions,
  ROLE_PERMISSIONS_CONFIG_KEY,
} from './utils/permissions';
import { AUTO_BACKUP_ENABLED_KEY, parseBackupHistory } from './utils/backupPolicy';
import { LoginView } from './components/LoginView';
import { AdminLoginModal } from './components/AdminLoginModal';
import { Footer } from './components/Footer';
import { DashboardView } from './components/DashboardView';
import { ClassDetailView } from './components/ClassDetailView';
import { InspectionView } from './components/InspectionView';
import { IssuesView } from './components/IssuesView';
import { DeviceFilterMode, DevicesView } from './components/DevicesView';
import { IpEditModal } from './components/IpEditModal';
import { DeviceSwapModal } from './components/DeviceSwapModal';
import { DeviceDetailModal } from './components/DeviceDetailModal';
import { StudentRosterModal } from './components/StudentRosterModal';
import { CsvUploadModal } from './components/CsvUploadModal';
import { PromotionModal } from './components/PromotionModal';
import { MasterDbSyncModal } from './components/MasterDbSyncModal';
import { AdminPanelView } from './components/AdminPanelView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ScrollToTopButton } from './components/ScrollToTopButton';
import { Toast, ToastMessage } from './components/Toast';

interface NavTabDef {
  id: ActiveTab;
  label: string;
}

function getAllowedTabs(
  role: UserRole,
  rolePermissions?: RolePermissionsConfig
): NavTabDef[] {
  if (role === 'TEACHER') {
    if (rolePermissions?.TEACHER.viewAllClasses) {
      return [
        { id: 'my-class', label: '내 반 디벗 현황' },
        { id: 'devices', label: '기기·IP' },
        { id: 'issues', label: '이슈 관리' },
      ];
    }
    return [{ id: 'my-class', label: '내 반 디벗 현황' }];
  }
  if (role === 'TUTOR') {
    return [
      { id: 'inspection', label: '튜터 점검' },
      { id: 'issues', label: '이슈 관리' },
      { id: 'dashboard', label: '대시보드' },
      { id: 'devices', label: '기기·IP' },
    ];
  }
  return [
    { id: 'dashboard', label: '대시보드' },
    { id: 'inspection', label: '튜터 점검' },
    { id: 'issues', label: '이슈 관리' },
    { id: 'devices', label: '기기·IP' },
    { id: 'admin', label: '관리자 설정' },
  ];
}

function getDefaultTab(role: UserRole): ActiveTab {
  if (role === 'TEACHER') return 'my-class';
  if (role === 'TUTOR') return 'inspection';
  return 'dashboard';
}

function getRoleKoreanLabel(session: AuthSession): string {
  if (session.role === 'TEACHER') {
    return `${session.name} (${session.grade ?? '-'}-${session.classNum ?? '-'})`;
  }
  if (session.role === 'TUTOR') return `${session.name} 튜터`;
  return `${session.name} 관리자`;
}

async function copyToClipboard(text: string): Promise<void> {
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

export default function App() {
  const [loginUsers, setLoginUsers] = useState<UserRecord[]>([]);
  const [session, setSession] = useState<AuthSession | null>(() => getSavedSession());
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const restored = getSavedSession();
    if (!restored) return 'dashboard';
    const cachedSnap = gasApi.getCachedSnapshot();
    const cachedPerms = parseRolePermissions(cachedSnap?.config);
    return getSavedActiveTab(
      getAllowedTabs(restored.role, cachedPerms).map((t) => t.id),
      getDefaultTab(restored.role)
    );
  });
  const [data, setData] = useState<AppDataSnapshot | null>(() =>
    gasApi.getCachedSnapshot()
  );
  const [loadingData, setLoadingData] = useState(false);
  const [syncingData, setSyncingData] = useState(false);
  const syncSeqRef = useRef(0);
  const didInitialRestoreSyncRef = useRef(false);

  // Modals & Cross-View Navigation State
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<DeviceRecord | null>(null);
  const [ipEditTarget, setIpEditTarget] = useState<DeviceRecord | null>(null);
  const [createDeviceOpen, setCreateDeviceOpen] = useState(false);
  const [swapTarget, setSwapTarget] = useState<DeviceRecord | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [promotionModalOpen, setPromotionModalOpen] = useState(false);
  const [masterDbModalOpen, setMasterDbModalOpen] = useState(false);
  const [studentRosterOpen, setStudentRosterOpen] = useState(false);

  const [inspectClassKey, setInspectClassKey] = useState<string | null>(null);
  const [devicesFilter, setDevicesFilter] = useState<DeviceFilterMode>('all');
  const [devicesQuery, setDevicesQuery] = useState('');

  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    const id = Date.now();
    setToast({ id, type, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  }, []);

  // Load public teacher/tutor list for PIN login screen
  const refreshLoginUsers = useCallback(async (): Promise<UserRecord[]> => {
    try {
      const list = await gasApi.getPublicLoginUsers();
      setLoginUsers(list);
      return list;
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : '로그인 사용자 목록을 불러오지 못했습니다.'
      );
      return [];
    }
  }, [showToast]);

  useEffect(() => {
    void refreshLoginUsers();
  }, [refreshLoginUsers]);

  // Background precheck (?action=version) & conditional bootstrap prefetch on login screen mount
  useEffect(() => {
    if (session) return;
    let active = true;
    void gasApi.prefetchOnLoginMount().then((res) => {
      if (active && res.snapshot) {
        setData(res.snapshot);
      }
    });
    return () => {
      active = false;
    };
  }, [session]);

  // Fetch full snapshot (uses dataVersion + localStorage cache invalidation)
  const loadAppData = useCallback(
    async (force = false, background = false) => {
      const seq = ++syncSeqRef.current;
      if (background) {
        setSyncingData(true);
      } else {
        setLoadingData(true);
      }
      try {
        const snapshot = await gasApi.fetchBootstrap(force);
        if (syncSeqRef.current === seq) {
          setData(snapshot);
        }
      } catch (err) {
        if (!background || !gasApi.getCachedSnapshot()) {
          showToast(
            'error',
            err instanceof Error ? err.message : '데이터를 불러오는 중 오류가 발생했습니다.'
          );
        }
      } finally {
        if (syncSeqRef.current === seq) {
          setLoadingData(false);
          setSyncingData(false);
        }
      }
    },
    [showToast]
  );

  const resetSessionToLogin = useCallback(
    (toastType: 'success' | 'info' | 'error', message: string) => {
      clearSession();
      didInitialRestoreSyncRef.current = false;
      setSession(null);
      setAdminModalOpen(false);
      setDetailTarget(null);
      setIpEditTarget(null);
      setCreateDeviceOpen(false);
      setSwapTarget(null);
      setCsvModalOpen(false);
      setStudentRosterOpen(false);
      void refreshLoginUsers();
      showToast(toastType, message);
    },
    [refreshLoginUsers, showToast]
  );

  // Persist active tab in matching storage (localStorage for 7-day login, sessionStorage otherwise)
  useEffect(() => {
    if (!session) return;
    saveActiveTab(activeTab);
  }, [session, activeTab]);

  // On mount with a restored session, load/sync latest snapshot without showing login screen
  useEffect(() => {
    if (!session || didInitialRestoreSyncRef.current) return;
    didInitialRestoreSyncRef.current = true;
    const cached = gasApi.getCachedSnapshot();
    void loadAppData(true, Boolean(cached));
  }, [session, loadAppData]);

  // Register global API auth/permission failure handler -> immediately clearSession & return to login
  useEffect(() => {
    registerAuthFailureHandler(() => {
      if (!session) {
        clearSession();
        return;
      }
      resetSessionToLogin(
        'error',
        '인증이 만료되었거나 권한이 변경되어 로그아웃되었습니다. 다시 로그인해 주세요.'
      );
    });
    return () => registerAuthFailureHandler(null);
  }, [session, resetSessionToLogin]);

  // Re-check 7-day expiration when returning to the tab
  useEffect(() => {
    if (!session) return;
    const verifyNotExpired = () => {
      if (!getSavedSession()) {
        resetSessionToLogin(
          'info',
          '로그인 유효 기간(7일)이 만료되었습니다. 다시 로그인해 주세요.'
        );
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        verifyNotExpired();
      }
    };
    window.addEventListener('focus', verifyNotExpired);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', verifyNotExpired);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [session, resetSessionToLogin]);

  // Verify restored/active session against synced user directory (deleted/suspended/role-changed guard)
  useEffect(() => {
    if (!session || !data || !Array.isArray(data.users) || data.users.length === 0) return;
    const matched = data.users.find(
      (u) => u.name === session.name && u.role === session.role
    );
    if (!matched || matched.status === 'SUSPENDED') {
      resetSessionToLogin(
        'error',
        matched?.status === 'SUSPENDED'
          ? '정지(비활성) 처리된 계정입니다. 다시 로그인해 주세요.'
          : '유효하지 않은 사용자 세션입니다. 다시 로그인해 주세요.'
      );
    }
  }, [session, data, resetSessionToLogin]);

  // Manual data-only refresh (keeps session & current tab intact, forces bootstrap call)
  const handleRefreshData = useCallback(async () => {
    const seq = ++syncSeqRef.current;
    setSyncingData(true);
    try {
      const snapshot = await gasApi.fetchBootstrap(true);
      if (syncSeqRef.current === seq) {
        setData(snapshot);
        showToast('success', '최신 데이터를 새로고침했습니다.');
      }
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : '데이터를 새로고침하지 못했습니다.'
      );
    } finally {
      if (syncSeqRef.current === seq) {
        setSyncingData(false);
        setLoadingData(false);
      }
    }
  }, [showToast]);

  const handleLoginSuccess = (
    nextSession: AuthSession,
    options?: { rememberMe?: boolean }
  ) => {
    const rememberMe = options?.rememberMe !== false;
    const defaultTab = getDefaultTab(nextSession.role);
    // 1) 7일 만료 세션 저장(localStorage 또는 공용 PC sessionStorage) + 즉시 화면 전환
    didInitialRestoreSyncRef.current = true;
    saveSession(nextSession, { rememberMe });
    saveActiveTab(defaultTab);
    clearSavedAdminSubTab();
    setSession(nextSession);
    setActiveTab(defaultTab);
    showToast('success', `${getRoleKoreanLabel(nextSession)} 계정으로 로그인했습니다.`);

    // 2) 로컬 캐시가 있으면 즉시 렌더링하고, 사전 version 검증 완료 시 bootstrap 생략
    const cached = gasApi.getCachedSnapshot();
    if (cached) {
      setData(cached);
      if (gasApi.isCacheKnownFresh()) {
        setLoadingData(false);
        setSyncingData(false);
        return;
      }
    }

    // 3) 버전이 다르거나 사전 조회 진행 중인 경우에만 상단 얇은 동기화 표시와 함께 백그라운드 동기화
    void loadAppData(false, Boolean(cached));
  };

  const handleLogout = () => {
    resetSessionToLogin('success', '로그아웃되었습니다.');
  };

  const handleSwitchAccount = () => {
    resetSessionToLogin('info', '다른 성함을 선택할 수 있도록 로그인 화면으로 이동했습니다.');
  };

  // School-wide common Wi-Fi from Config (배열/객체 및 별칭 키 모두 대응)
  const { commonWifiId, commonWifiPw } = useMemo(
    () => resolveCommonWifi(data?.config),
    [data?.config]
  );

  const studentEmailDomain = useMemo(
    () => resolveStudentEmailDomain(data?.config),
    [data?.config]
  );

  // Live role permissions from Config.rolePermissions (ADMIN always full true)
  const rolePermissions = useMemo(
    () => parseRolePermissions(data?.config),
    [data?.config]
  );

  const effectivePermissions = useMemo(
    () => getEffectiveRolePermissions(session?.role, rolePermissions),
    [session?.role, rolePermissions]
  );

  // Derived Fleet Analytics (scoped to active distribution policy)
  const anomalyMap = useMemo(
    () =>
      data
        ? detectFleetIpAnomalies(data.devices, {
            classSettings: data.classSettings ?? [],
            distributionMode: data.config?.DISTRIBUTION_MODE || 'ALL',
          })
        : new Map(),
    [data]
  );

  const classSummaries = useMemo(
    () => (data ? buildClassSummaries(data, anomalyMap) : []),
    [data, anomalyMap]
  );

  const spareDevices = useMemo(
    () => (data ? data.devices.filter((d) => isStudentSpareDevice(d)) : []),
    [data]
  );

  const teacherClassSummary = useMemo(() => {
    if (!session || session.role !== 'TEACHER') return null;
    if (session.grade == null || session.classNum == null) return null;
    const key = `${session.grade}-${session.classNum}`;
    return classSummaries.find((c) => c.key === key) ?? null;
  }, [session, classSummaries]);

  const scopedDevices = useMemo(() => {
    if (!data || !session) return [];
    if (session.role === 'ADMIN' || effectivePermissions.viewAllClasses) return data.devices;
    return data.devices.filter((d) => isDeviceInUserScope(session, d, rolePermissions));
  }, [data, session, effectivePermissions.viewAllClasses, rolePermissions]);

  const scopedClassSummaries = useMemo(() => {
    if (!session) return [];
    if (session.role === 'ADMIN' || effectivePermissions.viewAllClasses) return classSummaries;
    return classSummaries.filter((c) =>
      isClassInUserScope(session, c.grade, c.classNum, rolePermissions)
    );
  }, [session, classSummaries, effectivePermissions.viewAllClasses, rolePermissions]);

  const scopedStudents = useMemo(() => {
    if (!data || !session) return [];
    const teacherDeviceStudentIds = new Set(
      (data.devices ?? [])
        .filter((d) => isTeacherCategoryDevice(d) && String(d.studentId ?? '').trim())
        .map((d) => String(d.studentId ?? '').trim())
    );
    const pureStudents = (data.students ?? []).filter((s) => {
      const g = Number(s.grade);
      if (g !== 1 && g !== 2 && g !== 3) return false;
      const sid = String(s.studentId ?? '').trim();
      if (sid && teacherDeviceStudentIds.has(sid)) return false;
      return true;
    });
    if (session.role === 'ADMIN' || effectivePermissions.viewAllClasses) return pureStudents;
    return pureStudents.filter((s) =>
      isClassInUserScope(session, s.grade, s.classNum, rolePermissions)
    );
  }, [data, session, effectivePermissions.viewAllClasses, rolePermissions]);

  const scopedIssues = useMemo(() => {
    if (!data || !session) return [];
    if (session.role === 'ADMIN' || effectivePermissions.viewAllClasses) return data.issues;
    const allowedDeviceIds = new Set(scopedDevices.map((d) => d.deviceId));
    return data.issues.filter((iss) => allowedDeviceIds.has(iss.deviceId));
  }, [data, session, effectivePermissions.viewAllClasses, scopedDevices]);

  const scopedDashboardData = useMemo<AppDataSnapshot | null>(() => {
    if (!data || !session) return null;
    if (session.role === 'ADMIN' || effectivePermissions.viewAllClasses) {
      return data;
    }
    return {
      ...data,
      devices: scopedDevices,
      students: scopedStudents,
      issues: scopedIssues,
    };
  }, [data, session, effectivePermissions.viewAllClasses, scopedDevices, scopedStudents, scopedIssues]);

  const requireAdminOrReject = useCallback(
    (actionLabel: string): boolean => {
      if (!session || session.role !== 'ADMIN') {
        showToast('error', `${actionLabel} 작업은 최고관리자만 수행할 수 있습니다.`);
        return false;
      }
      return true;
    },
    [session, showToast]
  );

  const handleOpenDeviceDetail = useCallback(
    (device: DeviceRecord) => {
      if (!isDeviceInUserScope(session, device, rolePermissions)) {
        showToast('error', '담당 범위에 속하지 않은 기기에는 접근할 수 없습니다.');
        return;
      }
      setDetailTarget(device);
    },
    [session, rolePermissions, showToast]
  );

  const handleOpenDeviceEditor = useCallback(
    (device: DeviceRecord) => {
      if (!isDeviceInUserScope(session, device, rolePermissions)) {
        showToast('error', '담당 범위에 속하지 않은 기기는 수정할 수 없습니다.');
        return;
      }
      setCreateDeviceOpen(false);
      setIpEditTarget(device);
    },
    [session, rolePermissions, showToast]
  );

  const handleOpenCreateDeviceModal = useCallback(() => {
    if (!session || !canCreateOrDeleteDevice(session.role)) {
      showToast('error', '기기 신규 등록은 최고관리자만 가능합니다.');
      return;
    }
    setIpEditTarget(null);
    setCreateDeviceOpen(true);
  }, [session, showToast]);

  const handleOpenSwapModalGuarded = useCallback(
    (device: DeviceRecord) => {
      if (!session || !canSwapDevice(session.role)) {
        showToast('error', '예비 기기 승계 교체는 최고관리자만 가능합니다.');
        return;
      }
      setSwapTarget(device);
    },
    [session, showToast]
  );

  const handleOpenCsvModalGuarded = useCallback(() => {
    if (!session || !canUploadCsv(session.role)) {
      showToast('error', 'CSV 일괄 업로드는 최고관리자만 가능합니다.');
      return;
    }
    setCsvModalOpen(true);
  }, [session, showToast]);

  const handleOpenPromotionModalGuarded = useCallback(() => {
    if (!session || !canUploadCsv(session.role)) {
      showToast('error', '신학년도 진급 반영은 최고관리자만 가능합니다.');
      return;
    }
    setPromotionModalOpen(true);
  }, [session, showToast]);

  const handleOpenMasterDbModalGuarded = useCallback(() => {
    if (!session || !canUploadCsv(session.role)) {
      showToast('error', '마스터 DB 동기화는 최고관리자만 가능합니다.');
      return;
    }
    setMasterDbModalOpen(true);
  }, [session, showToast]);

  // Copy device IP (+ email if present) + common Wi-Fi ID/PW
  const handleCopyNetwork = useCallback(
    async (device: DeviceRecord) => {
      const cleanEmail = (device.email || '').trim();
      const parts = [
        `IP: ${device.ip || '미설정'}`,
        ...(cleanEmail ? [`이메일: ${cleanEmail}`] : []),
        `공통 Wi-Fi ID: ${commonWifiId || '미설정'}`,
        `PW: ${commonWifiPw || '미설정'}`,
      ];
      const payload = parts.join(' / ');
      try {
        await copyToClipboard(payload);
        showToast(
          'success',
          cleanEmail
            ? `${device.deviceId} IP·이메일 및 공통 Wi-Fi 정보가 복사되었습니다.`
            : `${device.deviceId} IP 및 공통 Wi-Fi 정보가 복사되었습니다.`
        );
      } catch {
        showToast('error', '클립보드 복사에 실패했습니다.');
      }
    },
    [commonWifiId, commonWifiPw, showToast]
  );

  // Copy school-wide common Wi-Fi only
  const handleCopyCommonWifi = useCallback(async () => {
    const payload = `Wi-Fi ID: ${commonWifiId || '미설정'} / PW: ${commonWifiPw || '미설정'}`;
    try {
      await copyToClipboard(payload);
      showToast('success', '전 기기 공통 무선 인터넷 ID/PW가 복사되었습니다.');
    } catch {
      showToast('error', '클립보드 복사에 실패했습니다.');
    }
  }, [commonWifiId, commonWifiPw, showToast]);

  // Mutation wrappers (Optimistic UI: 즉시 로컬 반영 + 모달 닫힘 + 백그라운드 서버 저장 + 실패 시 롤백)
  const handleCreateDevice = async (params: {
    deviceId: string;
    serial: string;
    modelId?: string;
    purchaseYear: number | null;
    deviceType: string;
    brand?: string;
    manufacturer?: string;
    modelName?: string;
    location: DeviceLocation;
    grade?: number | null;
    classNum?: number | null;
    studentNo?: number | null;
    studentId?: string;
    studentName?: string;
    email?: string;
    enrollmentStatus?: string;
    ip: string;
    status?: DeviceStatus;
    components?: DeviceComponents;
    department?: string;
    note: string;
  }) => {
    if (!session || !canCreateOrDeleteDevice(session.role)) {
      showToast('error', '기기 신규 등록은 최고관리자만 가능합니다.');
      throw new Error('최고관리자 권한이 필요합니다.');
    }

    const cleanSid = (params.studentId || '').trim();
    const rawId = params.deviceId.trim();
    const cleanId =
      rawId || (params.location === '교실' && cleanSid ? `UNASSIGNED-${cleanSid}` : '');
    if (!cleanId) {
      showToast('error', '관리번호 또는 학생 학번을 입력해 주세요.');
      throw new Error('관리번호 또는 학생 학번을 입력해 주세요.');
    }
    if (data?.devices.some((d) => d.deviceId === cleanId)) {
      const msg = `이미 등록된 관리번호입니다: ${cleanId}`;
      showToast('error', msg);
      throw new Error(msg);
    }

    const isUnassigned = !rawId || isUnassignedDeviceId(cleanId) || params.status === '미배정';
    const resolvedStatus: DeviceStatus = params.status || (isUnassigned ? '미배정' : '정상');
    const optimisticDevice: DeviceRecord = {
      deviceId: cleanId,
      serial: params.serial.trim(),
      modelId: params.modelId || '',
      purchaseYear: params.purchaseYear ?? null,
      deviceType: params.deviceType.trim(),
      brand: (params.brand || '').trim(),
      manufacturer: (params.manufacturer || '').trim(),
      modelName: (params.modelName || '').trim() || params.deviceType.trim(),
      location: params.location || '교실',
      grade: params.location === '교실' ? params.grade ?? null : null,
      classNum: params.location === '교실' ? params.classNum ?? null : null,
      studentNo: params.location === '교실' ? params.studentNo ?? null : null,
      studentId: params.location === '교실' ? cleanSid : '',
      studentName:
        params.location === '교실' || params.location === '교원 배정'
          ? (params.studentName || '').trim()
          : '',
      email: (params.email || '').trim(),
      enrollmentStatus:
        params.location === '교실'
          ? normalizeEnrollmentStatus(params.enrollmentStatus, { defaultValue: 'O' })
          : '',
      ip: params.ip.trim(),
      status: resolvedStatus,
      components: params.components
        ? { ...params.components }
        : {
            pen: true,
            case: true,
            charger: true,
            handedOut:
              (params.location === '교실' || params.location === '교원 배정') &&
              !isUnassigned,
          },
      department: (params.department || '').trim(),
      note: (params.note || '').trim(),
    };

    // 1) 낙관적 업데이트: 즉시 로컬 devices 목록에 추가
    setData((prev) => {
      if (!prev) return prev;
      const next: AppDataSnapshot = {
        ...prev,
        devices: [
          ...prev.devices.filter((d) => d.deviceId !== optimisticDevice.deviceId),
          optimisticDevice,
        ],
      };
      gasApi.syncLocalSnapshotCache(next);
      return next;
    });

    // 2) 서버(GAS) 저장은 백그라운드 실행 (모달은 호출 즉시 닫힘)
    void (async () => {
      try {
        const snap = await gasApi.createDevice(session, params);
        const serverVer = snap.dataVersion;
        if (serverVer) {
          setData((prev) => {
            if (!prev) return prev;
            const synced: AppDataSnapshot = {
              ...prev,
              config: { ...prev.config, dataVersion: serverVer },
              dataVersion: serverVer,
            };
            gasApi.syncLocalSnapshotCache(synced);
            return synced;
          });
        }
        showToast('success', '저장되었습니다');
      } catch (err) {
        // 실패 시 추가했던 기기 롤백
        setData((prev) => {
          if (!prev) return prev;
          const rolledBack: AppDataSnapshot = {
            ...prev,
            devices: prev.devices.filter((d) => d.deviceId !== optimisticDevice.deviceId),
          };
          gasApi.syncLocalSnapshotCache(rolledBack);
          return rolledBack;
        });
        showToast('error', err instanceof Error ? err.message : '기기 등록에 실패했습니다.');
      }
    })();
  };

  const handleSaveIpEdit = async (params: {
    deviceId: string;
    ip: string;
    serial?: string;
    modelId?: string;
    purchaseYear: number | null;
    deviceType: string;
    brand?: string;
    manufacturer?: string;
    modelName?: string;
    location?: DeviceLocation;
    status?: DeviceStatus;
    components?: DeviceComponents;
    studentId?: string;
    studentName?: string;
    email?: string;
    enrollmentStatus?: string;
    department?: string;
    note: string;
  }) => {
    if (!session || !canEditDeviceMasterFields(session.role, rolePermissions)) {
      showToast('error', '현재 역할에는 기기 마스터 정보 수정 권한이 없습니다.');
      throw new Error('기기 마스터 정보 수정 권한이 필요합니다.');
    }

    const existingDevice = data?.devices.find((d) => d.deviceId === params.deviceId);
    if (existingDevice && !isDeviceInUserScope(session, existingDevice, rolePermissions)) {
      showToast('error', '담당 범위에 속하지 않은 기기는 수정할 수 없습니다.');
      throw new Error('권한 범위를 벗어난 요청입니다.');
    }

    const previousDevice: DeviceRecord | null = existingDevice
      ? { ...existingDevice, components: { ...existingDevice.components } }
      : null;

    const { components, ...networkParams } = params;
    const shouldUpdateComponents = Boolean(
      components &&
        existingDevice &&
        canEditDeviceStatusAndComponents(session.role, rolePermissions) &&
        (components.pen !== existingDevice.components.pen ||
          components.case !== existingDevice.components.case ||
          components.charger !== existingDevice.components.charger ||
          (components.handedOut !== false) !== (existingDevice.components.handedOut !== false))
    );

    const buildOptimisticDevice = (d: DeviceRecord): DeviceRecord => {
      const nextLoc = params.location !== undefined ? params.location : d.location;
      const isTeacherLoc = nextLoc === '교원 배정' || nextLoc === '교원 예비';
      const clearClassFields = nextLoc !== '교실';
      const cleanSid = isTeacherLoc
        ? ''
        : params.studentId !== undefined
        ? params.studentId.trim()
        : d.studentId;
      const parsed =
        !clearClassFields && params.studentId !== undefined ? parseStudentId(cleanSid) : null;
      return {
        ...d,
        ip: params.ip.trim(),
        serial: params.serial !== undefined ? params.serial.trim() : d.serial,
        modelId: params.modelId !== undefined ? params.modelId : d.modelId,
        purchaseYear: params.purchaseYear !== undefined ? params.purchaseYear : d.purchaseYear,
        deviceType:
          params.deviceType !== undefined && params.deviceType.trim()
            ? params.deviceType.trim()
            : d.deviceType,
        brand: params.brand !== undefined ? params.brand.trim() : d.brand,
        manufacturer:
          params.manufacturer !== undefined ? params.manufacturer.trim() : d.manufacturer,
        modelName: params.modelName !== undefined ? params.modelName.trim() : d.modelName,
        location: nextLoc,
        status: params.status !== undefined ? params.status : d.status,
        components:
          shouldUpdateComponents && components ? { ...components } : d.components,
        studentId: cleanSid,
        grade: clearClassFields ? null : parsed?.grade ?? d.grade,
        classNum: clearClassFields ? null : parsed?.classNum ?? d.classNum,
        studentNo: clearClassFields ? null : parsed?.studentNo ?? d.studentNo,
        studentName:
          params.studentName !== undefined ? params.studentName.trim() : d.studentName,
        email: params.email !== undefined ? params.email.trim() : d.email,
        enrollmentStatus: isTeacherLoc
          ? ''
          : params.enrollmentStatus !== undefined
          ? normalizeEnrollmentStatus(params.enrollmentStatus)
          : normalizeEnrollmentStatus(d.enrollmentStatus),
        department:
          params.department !== undefined ? params.department.trim() : d.department,
        note: params.note !== undefined ? params.note : d.note,
      };
    };

    // 1) 낙관적 업데이트: [변경 저장] 클릭 즉시 로컬 devices 목록에 반영
    const optimisticTarget = existingDevice ? buildOptimisticDevice(existingDevice) : null;
    setData((prev) => {
      if (!prev) return prev;
      const nextDevices = prev.devices.map((d) =>
        d.deviceId === params.deviceId ? buildOptimisticDevice(d) : d
      );
      const next: AppDataSnapshot = { ...prev, devices: nextDevices };
      gasApi.syncLocalSnapshotCache(next);
      return next;
    });
    if (optimisticTarget) {
      setDetailTarget((prevDetail) =>
        prevDetail?.deviceId === params.deviceId ? optimisticTarget : prevDetail
      );
    }

    // 2) 서버(GAS) 저장은 백그라운드에서 실행 (모달은 호출 즉시 닫힘, 전체 재조회 없음)
    void (async () => {
      try {
        let snap = await gasApi.updateDeviceNetwork(session, networkParams);
        if (shouldUpdateComponents && components) {
          snap = await gasApi.updateDeviceStatus(session, {
            deviceId: params.deviceId,
            components,
          });
        }
        const serverVer = snap.dataVersion;
        if (serverVer) {
          setData((prev) => {
            if (!prev) return prev;
            const synced: AppDataSnapshot = {
              ...prev,
              config: { ...prev.config, dataVersion: serverVer },
              dataVersion: serverVer,
            };
            gasApi.syncLocalSnapshotCache(synced);
            return synced;
          });
        }
        showToast('success', '저장되었습니다');
      } catch (err) {
        // 서버 저장 실패 시 원래 데이터로 롤백
        if (previousDevice) {
          setData((prev) => {
            if (!prev) return prev;
            const rolledBack: AppDataSnapshot = {
              ...prev,
              devices: prev.devices.map((d) =>
                d.deviceId === params.deviceId ? previousDevice : d
              ),
            };
            gasApi.syncLocalSnapshotCache(rolledBack);
            return rolledBack;
          });
          setDetailTarget((prevDetail) =>
            prevDetail?.deviceId === params.deviceId ? previousDevice : prevDetail
          );
        }
        showToast('error', err instanceof Error ? err.message : '저장에 실패했습니다.');
      }
    })();
  };

  const handleSaveDeviceStatusCheck = async (params: {
    deviceId: string;
    status: DeviceStatus;
    components: DeviceComponents;
    note: string;
  }) => {
    if (!session) return;
    if (!canEditDeviceStatusAndComponents(session.role, rolePermissions)) {
      showToast('error', '현재 역할에는 기기 상태·구성품 체크 권한이 없습니다.');
      throw new Error('기기 상태·구성품 체크 권한이 필요합니다.');
    }
    const target = data?.devices.find((d) => d.deviceId === params.deviceId);
    if (!target || !isDeviceInUserScope(session, target, rolePermissions)) {
      showToast('error', '담당 범위에 속하지 않은 기기의 상태는 변경할 수 없습니다.');
      throw new Error('권한 범위를 벗어난 요청입니다.');
    }
    if (!isStatusAllowedForRole(session.role, params.status, target.status, rolePermissions)) {
      showToast('error', '선택한 기기 상태는 최고관리자만 변경할 수 있습니다.');
      throw new Error('허용되지 않은 기기 상태입니다.');
    }

    const previousDevice: DeviceRecord = {
      ...target,
      components: { ...target.components },
    };
    const optimisticDevice: DeviceRecord = {
      ...target,
      status: params.status,
      components: { ...params.components },
      note: params.note,
    };

    // 1) 낙관적 업데이트: 즉시 로컬 반영
    setData((prev) => {
      if (!prev) return prev;
      const next: AppDataSnapshot = {
        ...prev,
        devices: prev.devices.map((d) =>
          d.deviceId === params.deviceId ? optimisticDevice : d
        ),
      };
      gasApi.syncLocalSnapshotCache(next);
      return next;
    });
    if (detailTarget?.deviceId === params.deviceId) {
      setDetailTarget(optimisticDevice);
    }

    // 2) 서버(GAS) 저장 백그라운드 실행 + 실패 시 롤백
    void (async () => {
      try {
        const snap = await gasApi.updateDeviceStatus(session, {
          deviceId: params.deviceId,
          status: params.status,
          components: params.components,
          note: params.note,
        });
        const serverVer = snap.dataVersion;
        if (serverVer) {
          setData((prev) => {
            if (!prev) return prev;
            const synced: AppDataSnapshot = {
              ...prev,
              config: { ...prev.config, dataVersion: serverVer },
              dataVersion: serverVer,
            };
            gasApi.syncLocalSnapshotCache(synced);
            return synced;
          });
        }
        showToast('success', '저장되었습니다');
      } catch (err) {
        setData((prev) => {
          if (!prev) return prev;
          const rolledBack: AppDataSnapshot = {
            ...prev,
            devices: prev.devices.map((d) =>
              d.deviceId === params.deviceId ? previousDevice : d
            ),
          };
          gasApi.syncLocalSnapshotCache(rolledBack);
          return rolledBack;
        });
        setDetailTarget((prevDetail) =>
          prevDetail?.deviceId === params.deviceId ? previousDevice : prevDetail
        );
        showToast('error', err instanceof Error ? err.message : '상태 저장에 실패했습니다.');
      }
    })();
  };

  const handleToggleComponent = async (
    device: DeviceRecord,
    key: 'pen' | 'case' | 'charger' | 'handedOut'
  ) => {
    if (!session) return;
    if (!canEditDeviceStatusAndComponents(session.role, rolePermissions)) {
      showToast('error', '현재 역할에는 구성품 체크 권한이 없습니다.');
      return;
    }
    if (!isDeviceInUserScope(session, device, rolePermissions)) {
      showToast('error', '담당 학급 기기만 구성품 체크를 변경할 수 있습니다.');
      return;
    }
    const nextComponents: DeviceComponents = {
      ...device.components,
      [key]: key === 'handedOut' ? !(device.components.handedOut !== false) : !device.components[key],
    };
    try {
      const snap = await gasApi.updateDeviceStatus(session, {
        deviceId: device.deviceId,
        components: nextComponents,
      });
      setData(snap);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '상태 변경 실패');
    }
  };

  const handleConfirmSwap = async (params: {
    sourceDeviceId: string;
    spareDeviceId: string;
    reason: string;
  }) => {
    if (!session || !canSwapDevice(session.role)) {
      showToast('error', '예비 기기 승계 교체는 최고관리자만 가능합니다.');
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.swapDevice(session, params);
      setData(snap);
      showToast(
        'success',
        `${params.sourceDeviceId} → ${params.spareDeviceId} IP·배정 승계 교체가 완료되었습니다.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '기기 교체 실패');
      throw err;
    }
  };

  const handleSaveInspection = async (params: {
    grade: number;
    classNum: number;
    chargerStatus: ChargerStatus;
    items: {
      deviceId: string;
      deviceStatus: DeviceStatus;
      components: DeviceComponents;
      memo: string;
    }[];
  }) => {
    if (!session) return;
    if (!canEditDeviceStatusAndComponents(session.role, rolePermissions)) {
      showToast('error', '현재 역할에는 기기 상태·구성품 체크 권한이 없습니다.');
      return;
    }
    if (!isClassInUserScope(session, params.grade, params.classNum, rolePermissions)) {
      showToast('error', '담당 범위에 속하지 않은 학급의 점검 기록은 저장할 수 없습니다.');
      return;
    }
    try {
      const snap = await gasApi.recordInspection(session, params);
      setData(snap);
      showToast(
        'success',
        `${params.grade}학년 ${params.classNum}반 점검 기록이 저장되었습니다.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '점검 저장 실패');
    }
  };

  const handleQuickSaveChargerStatus = async (params: {
    classSummary: ClassSummary;
    chargerStatus: ChargerStatus;
    note: string;
    linkedCharger?: ChargerRecord;
  }) => {
    if (!session) return;
    if (!canEditDeviceStatusAndComponents(session.role, rolePermissions)) {
      showToast('error', '현재 역할에는 점검 상태 저장 권한이 없습니다.');
      throw new Error('점검 상태 저장 권한이 필요합니다.');
    }
    if (
      !isClassInUserScope(
        session,
        params.classSummary.grade,
        params.classSummary.classNum,
        rolePermissions
      )
    ) {
      showToast('error', '담당 범위에 속하지 않은 학급의 충전함 상태는 저장할 수 없습니다.');
      throw new Error('권한 범위를 벗어난 요청입니다.');
    }
    try {
      // 1) 충전함 전용 점검 이력(deviceId: '') 기록 — 학생 기기 상태/메모 오염 없이 반별 충전함 상태 및 점검일 즉시 반영
      let snap = await gasApi.recordInspection(session, {
        grade: params.classSummary.grade,
        classNum: params.classSummary.classNum,
        chargerStatus: params.chargerStatus,
        items: [
          {
            deviceId: '',
            deviceStatus: '정상',
            components: { pen: true, case: true, charger: true, handedOut: true },
            memo: params.note,
          },
        ],
      });

      // 2) 최고관리자이고 연결된 충전함 마스터(Chargers 시트)가 있는 경우 마스터 상태/비고도 동기화
      if (session.role === 'ADMIN' && params.linkedCharger) {
        snap = await gasApi.upsertCharger(session, {
          ...params.linkedCharger,
          originalChargerId: params.linkedCharger.chargerId,
          status: params.chargerStatus,
          note: params.note,
        });
      }

      setData(snap);
      showToast(
        'success',
        `${params.classSummary.grade}학년 ${params.classSummary.classNum}반 충전함 상태(${params.chargerStatus})가 저장되었습니다.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '충전함 상태 저장 실패');
      throw err;
    }
  };

  const handleCreateIssue = async (
    deviceId: string,
    symptom: string,
    actionMemo = ''
  ) => {
    if (!session) return;
    if (!canEditDeviceStatusAndComponents(session.role, rolePermissions)) {
      showToast('error', '현재 역할에는 이슈 접수 권한이 없습니다.');
      throw new Error('이슈 접수 권한이 필요합니다.');
    }
    const target = data?.devices.find((d) => d.deviceId === deviceId);
    if (target && !isDeviceInUserScope(session, target, rolePermissions)) {
      showToast('error', '담당 범위에 속하지 않은 기기의 이슈는 접수할 수 없습니다.');
      throw new Error('권한 범위를 벗어난 요청입니다.');
    }
    try {
      const snap = await gasApi.createIssue(session, { deviceId, symptom, actionMemo });
      setData(snap);
      showToast('success', `${deviceId} 이슈가 접수되었습니다.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '이슈 접수 실패');
      throw err;
    }
  };

  const handleUpdateIssue = async (
    id: string,
    status: IssueStatus,
    actionMemo: string
  ) => {
    if (!session) return;
    if (!canEditDeviceStatusAndComponents(session.role, rolePermissions)) {
      showToast('error', '현재 역할에는 이슈 상태·메모 수정 권한이 없습니다.');
      return;
    }
    const targetIssue = data?.issues.find((i) => i.id === id);
    const targetDev = targetIssue
      ? data?.devices.find((d) => d.deviceId === targetIssue.deviceId)
      : undefined;
    if (targetDev && !isDeviceInUserScope(session, targetDev, rolePermissions)) {
      showToast('error', '담당 범위에 속하지 않은 이슈는 수정할 수 없습니다.');
      return;
    }
    try {
      const snap = await gasApi.updateIssue(session, { id, status, actionMemo });
      setData(snap);
      showToast('success', `${id} 상태가 "${status}"(으)로 변경되었습니다.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '이슈 업데이트 실패');
    }
  };

  const handleUpsertUser = async (user: {
    originalName?: string;
    name: string;
    role: UserRole;
    grade: number | null;
    classNum: number | null;
    pin?: string;
    clearPin?: boolean;
  }) => {
    if (!session || !requireAdminOrReject('계정 관리')) {
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.upsertUser(session, user);
      setData(snap);
      void refreshLoginUsers();
      showToast('success', `${user.name} 계정이 저장되었습니다.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '계정 저장 실패');
      throw err;
    }
  };

  const handleResetPin = async (targetName: string, newPin: string) => {
    if (!session || !requireAdminOrReject('PIN 초기화')) {
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.resetUserPin(session, targetName, newPin);
      setData(snap);
      void refreshLoginUsers();
      showToast(
        'success',
        newPin.trim()
          ? `${targetName} 계정의 PIN이 재설정되었습니다.`
          : `${targetName} 계정의 PIN이 미설정(최초 로그인 등록) 상태로 초기화되었습니다.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'PIN 초기화 실패');
      throw err;
    }
  };

  const handleToggleUserStatus = async (targetName: string) => {
    if (!session || !requireAdminOrReject('계정 상태 변경')) return;
    try {
      const snap = await gasApi.toggleUserStatus(session, targetName);
      setData(snap);
      refreshLoginUsers();
      const updated = snap.users.find((u) => u.name === targetName);
      showToast(
        'success',
        updated?.status === 'SUSPENDED'
          ? `${targetName} 계정이 정지(비활성) 처리되었습니다.`
          : `${targetName} 계정의 정지가 해제되었습니다.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '계정 상태 변경 실패');
    }
  };

  const handleDeleteUser = async (targetName: string) => {
    if (!session || !requireAdminOrReject('계정 삭제')) return;
    try {
      const snap = await gasApi.deleteUser(session, targetName);
      setData(snap);
      refreshLoginUsers();
      showToast('success', `${targetName} 계정이 삭제되었습니다.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '계정 삭제 실패');
    }
  };

  const handleUpsertDeviceModel = async (model: DeviceModelRecord) => {
    if (!session || !requireAdminOrReject('기기 모델 관리')) {
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.upsertDeviceModel(session, model);
      setData(snap);
      showToast('success', `${model.modelName} 기기 모델이 저장되었습니다.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '기기 모델 저장 실패');
      throw err;
    }
  };

  const handleDeleteDeviceModel = async (modelId: string) => {
    if (!session || !requireAdminOrReject('기기 모델 삭제')) return;
    try {
      const snap = await gasApi.deleteDeviceModel(session, modelId);
      setData(snap);
      showToast('success', '기기 모델이 삭제되었습니다.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '기기 모델 삭제 실패');
    }
  };

  const handleBulkAssignDeviceModelsByGrade = async (params: {
    assignments: { grade: number; modelId: string }[];
    syncComponents?: boolean;
  }) => {
    if (!session || !requireAdminOrReject('학년별 기기 모델 지정')) {
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const res = await gasApi.bulkAssignDeviceModelsByGrade(session, params);
      setData(res.snapshot);
      showToast(
        'success',
        `학년별 기기 모델 일괄 지정 완료: 총 ${res.updatedCount}대에 반영되었습니다.`
      );
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : '학년별 기기 모델 일괄 지정 실패'
      );
      throw err;
    }
  };

  const handleUpsertCharger = async (
    charger: ChargerRecord & { originalChargerId?: string }
  ) => {
    if (!session || !requireAdminOrReject('충전함 마스터 수정')) {
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.upsertCharger(session, charger);
      setData(snap);
      showToast('success', `${charger.chargerId} 충전함 정보가 저장되었습니다.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '충전함 저장 실패');
      throw err;
    }
  };

  const handleBulkUpsertChargers = async (chargers: ChargerRecord[]) => {
    if (!session || !requireAdminOrReject('충전함 일괄 등록')) {
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const res = await gasApi.bulkUpsertChargers(session, chargers);
      setData(res.snapshot);
      showToast(
        'success',
        `충전함 일괄 등록 완료 (신규 ${res.addedCount}건 / 수정 ${res.updatedCount}건)`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '충전함 일괄 등록 실패');
      throw err;
    }
  };

  const handleDeleteCharger = async (chargerId: string) => {
    if (!session || !requireAdminOrReject('충전함 삭제')) return;
    try {
      const snap = await gasApi.deleteCharger(session, chargerId);
      setData(snap);
      showToast('success', `${chargerId} 충전함이 삭제되었습니다.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '충전함 삭제 실패');
    }
  };

  const handleApplyCsvDiff = async (params: {
    added: DeviceRecord[];
    modified: DeviceRecord[];
  }) => {
    if (!session || !canUploadCsv(session.role)) {
      showToast('error', 'CSV 일괄 업로드는 최고관리자만 가능합니다.');
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.applyCsvDiff(session, params);
      setData(snap);
      showToast(
        'success',
        `CSV 병합 완료: 신규 ${params.added.length}건, 변경 ${params.modified.length}건 반영`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'CSV 반영 실패');
      throw err;
    }
  };

  const handleApplyPromotion = async (params: {
    modified: DeviceRecord[];
    updateEmail: boolean;
  }) => {
    if (!session || !canUploadCsv(session.role)) {
      showToast('error', '신학년도 진급 반영은 최고관리자만 가능합니다.');
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.applyCsvDiff(session, {
        added: [],
        modified: params.modified,
      });
      setData(snap);
      showToast(
        'success',
        `신학년도 진급 반영 완료: ${params.modified.length}대 학번·학년·반·번호 갱신${
          params.updateEmail ? ' (이메일 포함)' : ''
        }`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '신학년도 진급 반영 실패');
      throw err;
    }
  };

  const handleApplyMasterDbSync = async (params: {
    added: DeviceRecord[];
    modified: DeviceRecord[];
    onProgress?: (current: number, total: number) => void;
  }) => {
    if (!session || !canUploadCsv(session.role)) {
      showToast('error', '마스터 DB 동기화는 최고관리자만 가능합니다.');
      throw new Error('최고관리자 권한이 필요합니다.');
    }

    const total = params.modified.length + params.added.length;
    if (total === 0) return;

    let completed = 0;
    let updatedCount = 0;
    let addedCount = 0;
    let latestSnap: AppDataSnapshot | null = null;

    try {
      // 1) [변경 있음] 기존 기기는 디벗On 자체 GAS의 updateDeviceNetwork로
      //    이름·학과·재학여부(O/X)만 부분 업데이트 (IP·관리번호·시리얼·기기종류·구성품·비고 절대 보존)
      for (const mod of params.modified) {
        const existing = data?.devices.find((d) => d.deviceId === mod.deviceId);
        const preservedIp = existing ? existing.ip : mod.ip;
        latestSnap = await gasApi.updateDeviceNetwork(session, {
          deviceId: mod.deviceId,
          ip: preservedIp,
          studentName: mod.studentName,
          department: mod.department ?? '',
          enrollmentStatus: normalizeEnrollmentStatus(mod.enrollmentStatus, {
            defaultValue: 'O',
          }),
        });
        setData(latestSnap);
        updatedCount += 1;
        completed += 1;
        params.onProgress?.(completed, total);
      }

      // 2) [신규 전입생] 디벗On 자체 GAS의 createDevice로 기기 미배정 학생 등록
      for (const add of params.added) {
        latestSnap = await gasApi.createDevice(session, {
          deviceId: add.deviceId,
          serial: '',
          purchaseYear: null,
          deviceType: '',
          location: '교실',
          grade: add.grade,
          classNum: add.classNum,
          studentNo: add.studentNo,
          studentId: add.studentId,
          studentName: add.studentName,
          email: '',
          enrollmentStatus: 'O',
          ip: '',
          status: '미배정',
          components: {
            pen: true,
            case: true,
            charger: true,
            handedOut: false,
          },
          department: add.department ?? '',
          note: '',
        });
        setData(latestSnap);
        addedCount += 1;
        completed += 1;
        params.onProgress?.(completed, total);
      }

      showToast(
        'success',
        `마스터 DB 동기화 완료: 정보 변경 ${updatedCount}건, 신규 전입생 ${addedCount}명 반영`
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : '마스터 DB 동기화 반영 실패';
      const detail =
        completed > 0
          ? `${completed}/${total}건 반영 후 중단되었습니다: ${reason}`
          : reason;
      showToast('error', detail);
      throw new Error(detail);
    }
  };

  const nonStandardEnrollmentIds = useMemo(() => {
    if (!data) return [];
    return getRawNonStandardEnrollmentDeviceIds();
  }, [data]);

  const handleNormalizeSheetEnrollments = async () => {
    if (!session || !canEditDeviceMasterFields(session.role, rolePermissions)) {
      showToast('error', '재학여부 일괄 정리는 최고관리자만 가능합니다.');
      return;
    }
    if (!data) return;
    const idSet = new Set(nonStandardEnrollmentIds);
    const targets = data.devices
      .filter((d) => idSet.has(d.deviceId) && !isTeacherCategoryDevice(d))
      .map((d) => ({
        ...d,
        components: { ...d.components },
        enrollmentStatus: normalizeEnrollmentStatus(d.enrollmentStatus, {
          defaultValue: 'O',
        }),
      }));

    if (targets.length === 0) {
      clearRawNonStandardEnrollmentDeviceIds();
      showToast('info', '모든 기기의 재학여부가 이미 영문 O/X로 통일되어 있습니다.');
      return;
    }

    try {
      const snap = await gasApi.applyCsvDiff(session, {
        added: [],
        modified: targets,
      });
      clearRawNonStandardEnrollmentDeviceIds(targets.map((t) => t.deviceId));
      setData(snap);
      showToast(
        'success',
        `Google Sheets 재학여부 ${targets.length}건을 영문 O/X로 일괄 변환했습니다.`
      );
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : '재학여부 일괄 변환에 실패했습니다.'
      );
    }
  };

  const handleRollover = async () => {
    if (!session || !requireAdminOrReject('학년도 전환')) return;
    try {
      const snap = await gasApi.rolloverAcademicYear(session);
      setData(snap);
      showToast(
        'success',
        '학년도 전환이 완료되었습니다. 기기 마스터와 무선 IP는 안전하게 유지되었습니다.'
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '학년도 전환 실패');
    }
  };

  const handleManualBackup = async () => {
    if (!session || !requireAdminOrReject('수동 백업')) return;
    try {
      const res = await gasApi.runManualBackup(session);
      setData(res.snapshot);
      showToast('success', res.message);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '백업 실패');
    }
  };

  const handleRefreshBackups = async (options?: { silent?: boolean }): Promise<BackupRecord[]> => {
    if (!session || !requireAdminOrReject('백업 목록 조회')) {
      return parseBackupHistory(data?.config);
    }
    try {
      const res = await gasApi.listBackups(session);
      if (res.snapshot) {
        setData(res.snapshot);
      }
      if (!options?.silent) {
        showToast('info', `백업 목록을 동기화했습니다. (${res.backups.length}건)`);
      }
      return res.backups;
    } catch (err) {
      if (!options?.silent) {
        showToast('error', err instanceof Error ? err.message : '백업 목록 조회 실패');
      }
      return parseBackupHistory(data?.config);
    }
  };

  const handleRestoreBackup = async (backupId: string) => {
    if (!session || !requireAdminOrReject('백업 복원')) return;
    try {
      const res = await gasApi.restoreBackup(session, backupId);
      setData(res.snapshot);
      showToast('success', res.message);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '백업 복원 실패');
    }
  };

  const handleDeleteBackup = async (backupId: string) => {
    if (!session || !requireAdminOrReject('백업 삭제')) return;
    try {
      const res = await gasApi.deleteBackup(session, backupId);
      setData(res.snapshot);
      showToast('success', res.message);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '백업 삭제 실패');
    }
  };

  const handleUpdateConfig = async (key: string, value: string) => {
    if (!session || !requireAdminOrReject('시스템 설정 변경')) return;
    try {
      const snap = await gasApi.updateConfig(session, key, value);
      setData({
        ...snap,
        config: {
          ...snap.config,
          [key]: value,
        },
      });
      const toastMsg =
        key === ROLE_PERMISSIONS_CONFIG_KEY
          ? '역할별 권한 설정이 저장되어 즉시 반영되었습니다.'
          : key === AUTO_BACKUP_ENABLED_KEY
          ? value === 'true'
            ? '자동 백업이 활성화되었습니다.'
            : '자동 백업이 비활성화되었습니다.'
          : `${key} 설정이 저장되었습니다.`;
      showToast('success', toastMsg);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '설정 저장 실패');
    }
  };

  const handleSaveCommonWifi = async (wifiId: string, wifiPw: string) => {
    if (!session || session.role !== 'ADMIN') {
      showToast('error', '최고관리자만 공통 무선 인터넷 설정을 수정할 수 있습니다.');
      return;
    }
    const cleanWifiId = wifiId.trim();
    const cleanWifiPw = wifiPw.trim();
    try {
      await gasApi.updateConfig(session, 'COMMON_WIFI_ID', cleanWifiId);
      const snap = await gasApi.updateConfig(session, 'COMMON_WIFI_PW', cleanWifiPw);
      setData({
        ...snap,
        config: {
          ...snap.config,
          COMMON_WIFI_ID: cleanWifiId,
          commonWifiId: cleanWifiId,
          COMMON_WIFI_PW: cleanWifiPw,
          commonWifiPw: cleanWifiPw,
        },
      });
      showToast('success', '전 기기 공통 무선 인터넷 ID/PW가 저장되었습니다.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '공통 Wi-Fi 저장 실패');
      throw err;
    }
  };

  const handleSaveDistributionPolicy = async (params: {
    distributionMode: DistributionMode;
    classSettings: ClassSettingRecord[];
  }) => {
    if (!session || !requireAdminOrReject('배부 정책 변경')) {
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.saveDistributionPolicy(session, params);
      setData(snap);
      const targetCount = snap.classSettings.filter((c) => c.isTargetClass).length;
      showToast(
        'success',
        `배부 정책이 저장되었습니다. (대상 ${targetCount}/${snap.classSettings.length}학급)`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '배부 정책 저장 실패');
      throw err;
    }
  };

  const handleUpsertStudent = async (params: {
    originalStudentId?: string;
    student: Omit<StudentRecord, 'statusUpdatedAt'>;
  }) => {
    if (!session || !canManageStudents(session.role)) {
      showToast('error', '학생 명렬표 수정 및 등록은 최고관리자만 가능합니다.');
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.upsertStudent(session, params);
      setData(snap);
      showToast(
        'success',
        params.originalStudentId
          ? `${params.student.name} 학생 명렬 정보가 수정되었습니다.`
          : `${params.student.name} 전입생이 등록되었습니다.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '학생 명렬 저장 실패');
      throw err;
    }
  };

  const handleUpdateStudentStatus = async (params: {
    studentId: string;
    status: EnrollmentStatus;
    note?: string;
  }) => {
    if (!session || !canManageStudents(session.role)) {
      showToast('error', '학생 학적(재학·전출·자퇴) 변경은 최고관리자만 가능합니다.');
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const snap = await gasApi.updateStudentStatus(session, params);
      setData(snap);
      showToast(
        'success',
        params.status === '재학'
          ? '학생 학적 상태가 재학으로 복구되었습니다.'
          : `학생 학적 상태가 "${params.status}"(비활성)으로 변경되었습니다.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '학적 상태 변경 실패');
      throw err;
    }
  };

  const handleRunNewSemesterWizard = async (params: {
    promoteGrades: boolean;
    classShiftMap: Record<string, number>;
    graduateThirdGrade: boolean;
  }) => {
    if (!session || !canManageStudents(session.role)) {
      showToast('error', '신학기 마법사는 최고관리자만 실행할 수 있습니다.');
      throw new Error('최고관리자 권한이 필요합니다.');
    }
    try {
      const res = await gasApi.runNewSemesterWizard(session, params);
      setData(res.snapshot);
      showToast(
        'success',
        `신학기 정리 완료: 진급·반편성 ${res.promotedCount}명, 3학년 졸업 처리 ${res.graduatedCount}명`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '신학기 정리 실패');
      throw err;
    }
  };

  const allowedTabs = session ? getAllowedTabs(session.role, rolePermissions) : [];
  const canOpenStudentRoster = Boolean(
    session && (session.role !== 'TEACHER' || effectivePermissions.viewAllClasses)
  );
  const safeActiveTab: ActiveTab = session
    ? allowedTabs.some((t) => t.id === activeTab)
      ? activeTab
      : getDefaultTab(session.role)
    : 'dashboard';

  return (
    <div
      className={`flex min-h-screen flex-col ${
        session ? 'bg-slate-50 text-slate-900' : 'bg-[#060b16] text-slate-100'
      }`}
    >
      {/* Clean 3-Zone Top Bar (only shown after login) */}
      {session && (
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white print:hidden">
          <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 md:gap-6 lg:px-8">
            {/* Zone 1: Brand logo + wordmark */}
            <div className="flex shrink-0 items-center gap-2.5">
              <img
                src="/dibeot-logo.png"
                alt="디벗On 로고"
                className="h-8 w-8 rounded-lg object-contain"
              />
              <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
                디벗On
              </span>
            </div>

            {/* Zone 2: Strictly role-separated single-line nav links (desktop) */}
            <nav
              aria-label="주요 메뉴"
              className="hidden items-center gap-6 md:flex"
            >
              {allowedTabs.map((tab) => {
                const active = safeActiveTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative flex h-14 items-center text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'text-slate-900 after:absolute after:right-0 after:bottom-0 after:left-0 after:h-0.5 after:bg-slate-900'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
              {canOpenStudentRoster && (
                <button
                  type="button"
                  onClick={() => setStudentRosterOpen(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0"
                >
                  <Users className="h-3.5 w-3.5 text-slate-600" />
                  학생 명렬표
                </button>
              )}
            </nav>

            {/* Zone 3: PWA install + Account Switch + Profile/Logout */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <PWAInstallButton />
              <button
                type="button"
                onClick={handleSwitchAccount}
                title="계정 전환 (성함 다시 선택)"
                aria-label="계정 전환 (성함 다시 선택)"
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2 sm:px-2.5 text-[11px] sm:text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 whitespace-nowrap shrink-0"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                <span>계정 전환</span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                title="로그아웃"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <span className="max-w-[80px] truncate sm:max-w-[140px]">{getRoleKoreanLabel(session)}</span>
                <LogOut className="h-3.5 w-3.5 text-slate-500" />
              </button>
            </div>
          </div>

          {/* Thin top sync bar shown only when background version/bootstrap sync is running */}
          {syncingData && (
            <div
              role="status"
              aria-live="polite"
              className="border-t border-indigo-100 bg-indigo-50/90 px-4 py-1 text-center text-[11px] font-semibold text-indigo-800"
            >
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin text-indigo-600" />
                최신 데이터를 동기화하는 중입니다...
              </span>
            </div>
          )}
        </header>
      )}

      {/* Main Content */}
      {!session ? (
        <LoginView
          loginUsers={loginUsers}
          onLoginSuccess={handleLoginSuccess}
          onRefreshLoginUsers={refreshLoginUsers}
          onNotify={showToast}
        />
      ) : (
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 print:max-w-none print:px-0 print:py-0">
          {/* Mobile/Tablet Non-Sticky Tab Strip */}
          {allowedTabs.length > 1 && (
            <nav
              aria-label="모바일 메뉴"
              className="mb-5 flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-200/70 p-1 md:hidden print:hidden"
            >
              {allowedTabs.map((tab) => {
                const active = safeActiveTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`min-h-[40px] flex-1 rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
              {canOpenStudentRoster && (
                <button
                  type="button"
                  onClick={() => setStudentRosterOpen(true)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-md px-3 text-xs font-semibold text-slate-700 hover:bg-white/60 whitespace-nowrap"
                >
                  <Users className="h-3.5 w-3.5" />
                  학생 명렬표
                </button>
              )}
            </nav>
          )}

          {loadingData && !data ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-xl border border-indigo-100 bg-indigo-50/70 px-4 py-2.5 text-xs font-semibold text-indigo-800">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                초기 데이터를 불러오는 중입니다...
              </div>
              <div className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
              <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
            </div>
          ) : !data ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm text-slate-600">데이터를 불러오지 못했습니다.</p>
              <button
                type="button"
                onClick={() => loadAppData(true, false)}
                className="mt-4 h-10 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white"
              >
                다시 시도
              </button>
            </div>
          ) : (
            <>
              {safeActiveTab === 'my-class' && session.role === 'TEACHER' && (
                <ClassDetailView
                  session={session}
                  permissions={effectivePermissions}
                  classSummary={teacherClassSummary}
                  chargers={data.chargers}
                  anomalyMap={anomalyMap}
                  commonWifiId={commonWifiId}
                  commonWifiPw={commonWifiPw}
                  onCopyNetwork={handleCopyNetwork}
                  onCopyCommonWifi={handleCopyCommonWifi}
                  onToggleComponent={handleToggleComponent}
                  onOpenIpEdit={handleOpenDeviceEditor}
                  onReportIssue={(deviceId, symptom) =>
                    handleCreateIssue(deviceId, symptom)
                  }
                  onNotify={showToast}
                />
              )}

              {safeActiveTab === 'dashboard' && session.role !== 'TEACHER' && scopedDashboardData && (
                <DashboardView
                  role={session.role}
                  permissions={effectivePermissions}
                  data={scopedDashboardData}
                  classSummaries={scopedClassSummaries}
                  anomalyMap={anomalyMap}
                  onGoInspectClass={(grade, classNum) => {
                    setInspectClassKey(`${grade}-${classNum}`);
                    setActiveTab('inspection');
                  }}
                  onGoIssues={() => setActiveTab('issues')}
                  onGoDevicesWithFilter={(filter, query = '') => {
                    setDevicesFilter(filter);
                    setDevicesQuery(query);
                    setActiveTab('devices');
                  }}
                  onOpenSwapModal={handleOpenSwapModalGuarded}
                  onOpenIpEdit={handleOpenDeviceEditor}
                />
              )}

              {safeActiveTab === 'inspection' && session.role !== 'TEACHER' && (
                <InspectionView
                  role={session.role}
                  permissions={effectivePermissions}
                  classSummaries={scopedClassSummaries}
                  chargers={data.chargers}
                  inspections={data.inspections}
                  initialClassKey={inspectClassKey}
                  anomalyMap={anomalyMap}
                  commonWifiId={commonWifiId}
                  commonWifiPw={commonWifiPw}
                  spareCount={spareDevices.length}
                  onSaveInspection={handleSaveInspection}
                  onQuickSaveChargerStatus={handleQuickSaveChargerStatus}
                  onCopyNetwork={handleCopyNetwork}
                  onCopyCommonWifi={handleCopyCommonWifi}
                  onOpenIpEdit={handleOpenDeviceEditor}
                  onOpenSwapModal={handleOpenSwapModalGuarded}
                />
              )}

              {safeActiveTab === 'issues' &&
                allowedTabs.some((t) => t.id === 'issues') && (
                  <IssuesView
                    role={session.role}
                    permissions={effectivePermissions}
                    issues={scopedIssues}
                    devices={scopedDevices}
                    spareCount={spareDevices.length}
                    onCreateIssue={handleCreateIssue}
                    onUpdateIssue={handleUpdateIssue}
                    onOpenSwapModal={handleOpenSwapModalGuarded}
                  />
                )}

              {safeActiveTab === 'devices' &&
                allowedTabs.some((t) => t.id === 'devices') && (
                  <DevicesView
                    role={session.role}
                    permissions={effectivePermissions}
                    devices={scopedDevices}
                    anomalyMap={anomalyMap}
                    commonWifiId={commonWifiId}
                    commonWifiPw={commonWifiPw}
                    initialFilter={devicesFilter}
                    initialQuery={devicesQuery}
                    onCopyNetwork={handleCopyNetwork}
                    onCopyCommonWifi={handleCopyCommonWifi}
                    onSaveCommonWifi={handleSaveCommonWifi}
                    onOpenDetail={handleOpenDeviceDetail}
                    onOpenCreateDevice={handleOpenCreateDeviceModal}
                    onOpenIpEdit={handleOpenDeviceEditor}
                    onOpenSwapModal={handleOpenSwapModalGuarded}
                    onOpenCsvModal={handleOpenCsvModalGuarded}
                    onOpenPromotionModal={handleOpenPromotionModalGuarded}
                    onOpenMasterDbModal={handleOpenMasterDbModalGuarded}
                    nonStandardEnrollmentCount={nonStandardEnrollmentIds.length}
                    onNormalizeSheetEnrollments={handleNormalizeSheetEnrollments}
                    onNotify={showToast}
                  />
                )}

              {safeActiveTab === 'admin' && canManageAdmin(session.role) && (
                <AdminPanelView
                  data={data}
                  onRefreshData={handleRefreshData}
                  refreshingData={syncingData}
                  onUpsertUser={handleUpsertUser}
                  onResetPin={handleResetPin}
                  onToggleUserStatus={handleToggleUserStatus}
                  onDeleteUser={handleDeleteUser}
                  onUpsertDeviceModel={handleUpsertDeviceModel}
                  onDeleteDeviceModel={handleDeleteDeviceModel}
                  onBulkAssignDeviceModelsByGrade={handleBulkAssignDeviceModelsByGrade}
                  onUpsertCharger={handleUpsertCharger}
                  onBulkUpsertChargers={handleBulkUpsertChargers}
                  onDeleteCharger={handleDeleteCharger}
                  onOpenCsvModal={handleOpenCsvModalGuarded}
                  onRollover={handleRollover}
                  onManualBackup={handleManualBackup}
                  onRefreshBackups={handleRefreshBackups}
                  onRestoreBackup={handleRestoreBackup}
                  onDeleteBackup={handleDeleteBackup}
                  onUpdateConfig={handleUpdateConfig}
                  onSaveDistributionPolicy={handleSaveDistributionPolicy}
                />
              )}
            </>
          )}
        </main>
      )}

      {/* Footer with Copyright 2026 버버&싱글라이더 and Hidden Right Lock Icon */}
      <Footer
        session={session}
        darkMode={!session}
        onOpenAdminModal={() => setAdminModalOpen(true)}
      />

      {/* Modals */}
      <AdminLoginModal
        open={adminModalOpen}
        onClose={() => setAdminModalOpen(false)}
        onSuccess={handleLoginSuccess}
      />

      {session && (
        <DeviceDetailModal
          role={session.role}
          permissions={effectivePermissions}
          device={detailTarget}
          anomalies={detailTarget ? anomalyMap.get(detailTarget.deviceId) : undefined}
          commonWifiId={commonWifiId}
          commonWifiPw={commonWifiPw}
          onClose={() => setDetailTarget(null)}
          onCopyNetwork={handleCopyNetwork}
          onOpenIpEdit={handleOpenDeviceEditor}
        />
      )}

      {session && (
        <IpEditModal
          role={session.role}
          permissions={effectivePermissions}
          device={ipEditTarget}
          createOpen={canCreateOrDeleteDevice(session.role) && createDeviceOpen}
          allDevices={data?.devices ?? []}
          deviceModels={data?.deviceModels ?? []}
          commonWifiId={commonWifiId}
          commonWifiPw={commonWifiPw}
          studentEmailDomain={studentEmailDomain}
          onClose={() => {
            setIpEditTarget(null);
            setCreateDeviceOpen(false);
          }}
          onSave={handleSaveIpEdit}
          onSaveStatusOnly={handleSaveDeviceStatusCheck}
          onCreate={handleCreateDevice}
        />
      )}

      {session && canSwapDevice(session.role) && (
        <DeviceSwapModal
          sourceDevice={swapTarget}
          spareDevices={spareDevices}
          commonWifiId={commonWifiId}
          onClose={() => setSwapTarget(null)}
          onConfirmSwap={handleConfirmSwap}
        />
      )}

      {session && canOpenStudentRoster && (
        <StudentRosterModal
          role={session.role}
          open={studentRosterOpen}
          students={scopedStudents}
          onClose={() => setStudentRosterOpen(false)}
          onUpsertStudent={handleUpsertStudent}
          onUpdateStudentStatus={handleUpdateStudentStatus}
          onRunNewSemesterWizard={handleRunNewSemesterWizard}
        />
      )}

      {session && canUploadCsv(session.role) && (
        <CsvUploadModal
          open={csvModalOpen}
          existingDevices={data?.devices ?? []}
          deviceModels={data?.deviceModels ?? []}
          onClose={() => setCsvModalOpen(false)}
          onApplyDiff={handleApplyCsvDiff}
        />
      )}

      {session && canUploadCsv(session.role) && (
        <PromotionModal
          open={promotionModalOpen}
          existingDevices={data?.devices ?? []}
          emailDomain={studentEmailDomain}
          onClose={() => setPromotionModalOpen(false)}
          onApplyPromotion={handleApplyPromotion}
        />
      )}

      {session && canUploadCsv(session.role) && (
        <MasterDbSyncModal
          open={masterDbModalOpen}
          existingDevices={data?.devices ?? []}
          onClose={() => setMasterDbModalOpen(false)}
          onApplySync={handleApplyMasterDbSync}
        />
      )}

      {session && (
        <div className="charger-no-print">
          <ScrollToTopButton
            threshold={250}
            contextKey={`${safeActiveTab}-${studentRosterOpen ? 'roster' : 'main'}`}
            hidden={
              Boolean(ipEditTarget) ||
              (canCreateOrDeleteDevice(session.role) && createDeviceOpen) ||
              promotionModalOpen ||
              masterDbModalOpen ||
              csvModalOpen
            }
          />
        </div>
      )}

      <div className="charger-no-print">
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </div>
    </div>
  );
}
