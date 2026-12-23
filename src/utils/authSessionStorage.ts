import { ActiveTab, AuthSession, UserRole } from '../types';

export const SESSION_STORAGE_KEY = 'dibeoton_auth_session_v2';
const LEGACY_SESSION_STORAGE_KEY = 'dibeoton_auth_session_v1';
const ACTIVE_TAB_STORAGE_KEY = 'dibeoton_active_tab_v1';
const ADMIN_SUBTAB_STORAGE_KEY = 'dibeoton_admin_subtab_v1';

export const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7일

const VALID_ROLES: UserRole[] = ['TEACHER', 'TUTOR', 'ADMIN'];

interface StoredAuthSession {
  name: string;
  role: UserRole;
  grade: number | null;
  classNum: number | null;
  className: string;
  token?: string;
  expiresAt: number;
  rememberMe: boolean;
}

function getStorageSafe(kind: 'local' | 'session'): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function formatClassName(session: AuthSession): string {
  if (session.role === 'TEACHER' && session.grade != null && session.classNum != null) {
    return `${session.grade}-${session.classNum}`;
  }
  if (session.role === 'TUTOR') return '튜터';
  return '최고관리자';
}

function readAndValidateFromStorage(storage: Storage | null): {
  session: AuthSession;
  expiresAt: number;
  rememberMe: boolean;
} | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<StoredAuthSession>;
    const name = typeof parsed?.name === 'string' ? parsed.name.trim() : '';
    const role = typeof parsed?.role === 'string' ? parsed.role.trim().toUpperCase() : '';
    const expiresAt = typeof parsed?.expiresAt === 'number' ? parsed.expiresAt : NaN;

    const isValid =
      Boolean(name) &&
      Boolean(role) &&
      VALID_ROLES.includes(role as UserRole) &&
      Number.isFinite(expiresAt) &&
      Date.now() < expiresAt;

    if (!isValid) {
      try {
        storage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // ignore
      }
      return null;
    }

    const grade =
      typeof parsed.grade === 'number' && Number.isFinite(parsed.grade)
        ? parsed.grade
        : null;
    const classNum =
      typeof parsed.classNum === 'number' && Number.isFinite(parsed.classNum)
        ? parsed.classNum
        : null;
    const token =
      typeof parsed.token === 'string' && parsed.token.trim().length > 0
        ? parsed.token.trim()
        : undefined;

    // PIN 등 민감 필드는 어떤 경우에도 복원하지 않음
    const cleanSession: AuthSession = {
      name,
      role: role as UserRole,
      grade,
      classNum,
      ...(token ? { token } : {}),
    };

    return {
      session: cleanSession,
      expiresAt,
      rememberMe: parsed.rememberMe !== false,
    };
  } catch {
    // 손상된 JSON 데이터 즉시 정리
    try {
      storage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
    return null;
  }
}

/**
 * 저장된 로그인 세션을 조회합니다.
 * - localStorage(7일 유지)를 우선 확인하고, 없으면 sessionStorage(공용 PC 임시 세션)를 확인합니다.
 * - 만료(expiresAt 초과)되었거나 손상된 데이터는 즉시 삭제하고 null을 반환합니다.
 */
export function getSavedSession(): AuthSession | null {
  const local = getStorageSafe('local');
  const fromLocal = readAndValidateFromStorage(local);
  if (fromLocal) {
    return fromLocal.session;
  }

  const sess = getStorageSafe('session');
  const fromSession = readAndValidateFromStorage(sess);
  if (fromSession) {
    return fromSession.session;
  }

  return null;
}

/**
 * 현재 저장된 세션이 localStorage(7일 유지)에 있는지 여부를 반환합니다.
 */
function getActiveStateStorage(): Storage | null {
  const local = getStorageSafe('local');
  if (readAndValidateFromStorage(local)) {
    return local;
  }
  const sess = getStorageSafe('session');
  if (readAndValidateFromStorage(sess)) {
    return sess;
  }
  return sess ?? local;
}

/**
 * 로그인 세션을 저장합니다.
 * - rememberMe === true(기본값): localStorage에 7일 만료(expiresAt)와 함께 저장
 * - rememberMe === false(공용 PC): sessionStorage에만 저장
 * - 원본 PIN 번호는 절대 저장하지 않습니다.
 */
export function saveSession(
  session: AuthSession,
  options?: { rememberMe?: boolean }
): void {
  const rememberMe = options?.rememberMe !== false;
  const local = getStorageSafe('local');
  const sess = getStorageSafe('session');

  const normalizedRole = String(session.role || 'TEACHER')
    .trim()
    .toUpperCase() as UserRole;

  const safePayload: StoredAuthSession = {
    name: String(session.name || '').trim(),
    role: VALID_ROLES.includes(normalizedRole) ? normalizedRole : 'TEACHER',
    grade:
      typeof session.grade === 'number' && Number.isFinite(session.grade)
        ? session.grade
        : null,
    classNum:
      typeof session.classNum === 'number' && Number.isFinite(session.classNum)
        ? session.classNum
        : null,
    className: formatClassName(session),
    ...(session.token ? { token: String(session.token).trim() } : {}),
    expiresAt: Date.now() + SESSION_DURATION_MS,
    rememberMe,
  };

  const target = rememberMe ? local : sess;
  const other = rememberMe ? sess : local;

  try {
    other?.removeItem(SESSION_STORAGE_KEY);
    other?.removeItem(LEGACY_SESSION_STORAGE_KEY);
    other?.removeItem(ACTIVE_TAB_STORAGE_KEY);
    other?.removeItem(ADMIN_SUBTAB_STORAGE_KEY);
    local?.removeItem(LEGACY_SESSION_STORAGE_KEY);
    sess?.removeItem(LEGACY_SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }

  try {
    target?.setItem(SESSION_STORAGE_KEY, JSON.stringify(safePayload));
  } catch {
    // fallback: localStorage 쓰기 불가 시 sessionStorage 시도
    try {
      sess?.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...safePayload, rememberMe: false }));
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * 로그아웃 또는 인증 만료 시 localStorage와 sessionStorage의 세션 및 탭 상태를 모두 즉시 삭제합니다.
 */
export function clearSession(): void {
  const storages = [getStorageSafe('local'), getStorageSafe('session')];
  for (const storage of storages) {
    if (!storage) continue;
    try {
      storage.removeItem(SESSION_STORAGE_KEY);
      storage.removeItem(LEGACY_SESSION_STORAGE_KEY);
      storage.removeItem(ACTIVE_TAB_STORAGE_KEY);
      storage.removeItem(ADMIN_SUBTAB_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

export function getSavedActiveTab(
  allowedTabIds: ActiveTab[],
  fallback: ActiveTab
): ActiveTab {
  const storage = getActiveStateStorage();
  if (!storage) return fallback;
  try {
    const saved = storage.getItem(ACTIVE_TAB_STORAGE_KEY) as ActiveTab | null;
    if (saved && allowedTabIds.includes(saved)) return saved;
  } catch {
    // ignore
  }
  return fallback;
}

export function saveActiveTab(tab: ActiveTab): void {
  const storage = getActiveStateStorage();
  if (!storage) return;
  try {
    storage.setItem(ACTIVE_TAB_STORAGE_KEY, tab);
  } catch {
    // ignore
  }
}

export function getSavedAdminSubTab<T extends string>(
  validTabs: readonly T[],
  fallback: T
): T {
  const storage = getActiveStateStorage();
  if (!storage) return fallback;
  try {
    const saved = storage.getItem(ADMIN_SUBTAB_STORAGE_KEY) as T | null;
    if (saved && validTabs.includes(saved)) return saved;
  } catch {
    // ignore
  }
  return fallback;
}

export function saveAdminSubTab(subTab: string): void {
  const storage = getActiveStateStorage();
  if (!storage) return;
  try {
    storage.setItem(ADMIN_SUBTAB_STORAGE_KEY, subTab);
  } catch {
    // ignore
  }
}

export function clearSavedAdminSubTab(): void {
  const storages = [getStorageSafe('local'), getStorageSafe('session')];
  for (const storage of storages) {
    if (!storage) continue;
    try {
      storage.removeItem(ADMIN_SUBTAB_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

const AUTH_ERROR_PATTERNS = [
  '유효하지 않은 사용자 세션',
  '세션이 만료',
  '인증이 만료',
  '인증 만료',
  '다시 로그인',
  '최고관리자 권한이 필요',
  '권한이 없습니다',
  '정지(비활성) 처리된 계정',
  'HTTP 401',
  'HTTP 403',
  'unauthorized',
  'forbidden',
];

export function isAuthFailureMessage(message: string | undefined | null): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return AUTH_ERROR_PATTERNS.some((pattern) => lower.includes(pattern.toLowerCase()));
}
