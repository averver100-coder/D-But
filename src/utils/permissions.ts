import {
  AuthSession,
  DeviceRecord,
  DeviceStatus,
  RolePermissionFlags,
  RolePermissionsConfig,
  UserRole,
} from '../types';
import { getDisplayStudentId, parseStudentId } from './gradeClassSort';

export const ROLE_PERMISSIONS_CONFIG_KEY = 'rolePermissions';

export const DEFAULT_ROLE_PERMISSIONS: RolePermissionsConfig = {
  TEACHER: {
    viewAllClasses: false,
    checkStatusAndComponents: true,
    editDeviceInfo: false,
    exportData: false,
  },
  TUTOR: {
    viewAllClasses: true,
    checkStatusAndComponents: true,
    editDeviceInfo: false,
    exportData: false,
  },
};

export const ADMIN_FULL_PERMISSIONS: RolePermissionFlags = {
  viewAllClasses: true,
  checkStatusAndComponents: true,
  editDeviceInfo: true,
  exportData: true,
};

export const STATUS_CHECK_OPTIONS: readonly DeviceStatus[] = [
  '정상',
  '수리 대기',
  '수리 중',
  '고장/파손',
  '분실',
] as const;

function pickBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
  }
  return fallback;
}

function normalizeRoleFlags(
  raw: unknown,
  fallback: RolePermissionFlags
): RolePermissionFlags {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }
  const obj = raw as Record<string, unknown>;
  return {
    viewAllClasses: pickBoolean(obj.viewAllClasses, fallback.viewAllClasses),
    checkStatusAndComponents: pickBoolean(
      obj.checkStatusAndComponents,
      fallback.checkStatusAndComponents
    ),
    editDeviceInfo: pickBoolean(obj.editDeviceInfo, fallback.editDeviceInfo),
    exportData: pickBoolean(obj.exportData, fallback.exportData),
  };
}

function extractRawRolePermissionsValue(configOrRaw: unknown): unknown {
  if (configOrRaw == null) return undefined;
  if (typeof configOrRaw === 'string') return configOrRaw;

  if (Array.isArray(configOrRaw)) {
    for (const row of configOrRaw) {
      if (!row || typeof row !== 'object') continue;
      const rec = row as Record<string, unknown>;
      const k = String(rec.key ?? rec.KEY ?? rec.name ?? '').trim();
      if (k === ROLE_PERMISSIONS_CONFIG_KEY || k.toLowerCase() === 'rolepermissions') {
        return rec.value ?? rec.VALUE;
      }
    }
    return undefined;
  }

  if (typeof configOrRaw === 'object') {
    const obj = configOrRaw as Record<string, unknown>;
    if ('TEACHER' in obj || 'TUTOR' in obj) {
      return obj;
    }
    if (ROLE_PERMISSIONS_CONFIG_KEY in obj) {
      return obj[ROLE_PERMISSIONS_CONFIG_KEY];
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k.trim().toLowerCase() === 'rolepermissions') {
        return v;
      }
    }
  }

  return undefined;
}

export function cloneDefaultRolePermissions(): RolePermissionsConfig {
  return {
    TEACHER: { ...DEFAULT_ROLE_PERMISSIONS.TEACHER },
    TUTOR: { ...DEFAULT_ROLE_PERMISSIONS.TUTOR },
  };
}

export function parseRolePermissions(configOrRaw: unknown): RolePermissionsConfig {
  const raw = extractRawRolePermissionsValue(configOrRaw);
  if (raw == null || raw === '') {
    return cloneDefaultRolePermissions();
  }

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return cloneDefaultRolePermissions();
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return cloneDefaultRolePermissions();
  }

  const obj = parsed as Record<string, unknown>;
  return {
    TEACHER: normalizeRoleFlags(obj.TEACHER, DEFAULT_ROLE_PERMISSIONS.TEACHER),
    TUTOR: normalizeRoleFlags(obj.TUTOR, DEFAULT_ROLE_PERMISSIONS.TUTOR),
  };
}

export function getEffectiveRolePermissions(
  role: UserRole | null | undefined,
  config: RolePermissionsConfig = DEFAULT_ROLE_PERMISSIONS
): RolePermissionFlags {
  if (role === 'ADMIN') return { ...ADMIN_FULL_PERMISSIONS };
  if (role === 'TEACHER') return { ...config.TEACHER };
  if (role === 'TUTOR') return { ...config.TUTOR };
  return {
    viewAllClasses: false,
    checkStatusAndComponents: false,
    editDeviceInfo: false,
    exportData: false,
  };
}

export function isAdminRole(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

// Permanently ADMIN-only capabilities (immutable regardless of rolePermissions toggles)
export function canCreateOrDeleteDevice(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canSwapDevice(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canUploadCsv(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canManageStudents(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canEditCommonWifi(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canManageAdmin(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

// Dynamic role-permission-aware capabilities
export function canViewAllClasses(
  role: UserRole | null | undefined,
  perms?: RolePermissionsConfig | RolePermissionFlags
): boolean {
  if (role === 'ADMIN') return true;
  if (!role) return false;
  if (perms && 'viewAllClasses' in perms) return Boolean(perms.viewAllClasses);
  return getEffectiveRolePermissions(role, perms ?? DEFAULT_ROLE_PERMISSIONS).viewAllClasses;
}

export function canEditDeviceMasterFields(
  role: UserRole | null | undefined,
  perms?: RolePermissionsConfig | RolePermissionFlags
): boolean {
  if (role === 'ADMIN') return true;
  if (!role) return false;
  if (perms && 'editDeviceInfo' in perms) return Boolean(perms.editDeviceInfo);
  return getEffectiveRolePermissions(role, perms ?? DEFAULT_ROLE_PERMISSIONS).editDeviceInfo;
}

export function canEditDeviceStatusAndComponents(
  role: UserRole | null | undefined,
  perms?: RolePermissionsConfig | RolePermissionFlags
): boolean {
  if (role === 'ADMIN') return true;
  if (!role) return false;
  if (perms && 'checkStatusAndComponents' in perms) {
    return Boolean(perms.checkStatusAndComponents);
  }
  return getEffectiveRolePermissions(role, perms ?? DEFAULT_ROLE_PERMISSIONS)
    .checkStatusAndComponents;
}

export function canExportDevices(
  role: UserRole | null | undefined,
  perms?: RolePermissionsConfig | RolePermissionFlags
): boolean {
  if (role === 'ADMIN') return true;
  if (!role) return false;
  if (perms && 'exportData' in perms) return Boolean(perms.exportData);
  return getEffectiveRolePermissions(role, perms ?? DEFAULT_ROLE_PERMISSIONS).exportData;
}

export function resolveDeviceGradeClass(device: DeviceRecord): {
  grade: number | null;
  classNum: number | null;
} {
  let grade =
    device.grade != null && Number.isFinite(Number(device.grade)) && Number(device.grade) > 0
      ? Math.floor(Number(device.grade))
      : null;
  let classNum =
    device.classNum != null &&
    Number.isFinite(Number(device.classNum)) &&
    Number(device.classNum) > 0
      ? Math.floor(Number(device.classNum))
      : null;

  if (grade == null || classNum == null) {
    const sid = (device.studentId || '').trim() || getDisplayStudentId(device);
    const parsed = parseStudentId(sid);
    if (grade == null && parsed.grade != null) grade = parsed.grade;
    if (classNum == null && parsed.classNum != null) classNum = parsed.classNum;
  }

  return { grade, classNum };
}

export function isClassInUserScope(
  session: AuthSession | null | undefined,
  grade: number | null | undefined,
  classNum: number | null | undefined,
  perms?: RolePermissionsConfig | RolePermissionFlags
): boolean {
  if (!session) return false;
  if (session.role === 'ADMIN') return true;
  if (canViewAllClasses(session.role, perms)) {
    return true;
  }
  if (session.grade != null && Number(session.grade) > 0 && session.classNum != null && Number(session.classNum) > 0) {
    return Number(grade) === Number(session.grade) && Number(classNum) === Number(session.classNum);
  }
  if (session.role === 'TUTOR' && session.grade != null && Number(session.grade) > 0) {
    return Number(grade) === Number(session.grade);
  }
  return false;
}

export function isDeviceInUserScope(
  session: AuthSession | null | undefined,
  device: DeviceRecord | null | undefined,
  perms?: RolePermissionsConfig | RolePermissionFlags
): boolean {
  if (!session || !device) return false;
  if (session.role === 'ADMIN') return true;
  if (canViewAllClasses(session.role, perms)) {
    return true;
  }
  const { grade, classNum } = resolveDeviceGradeClass(device);
  if (session.grade != null && Number(session.grade) > 0 && session.classNum != null && Number(session.classNum) > 0) {
    return grade === Number(session.grade) && classNum === Number(session.classNum);
  }
  if (session.role === 'TUTOR' && session.grade != null && Number(session.grade) > 0) {
    return grade === Number(session.grade);
  }
  return false;
}

export function isStatusAllowedForRole(
  role: UserRole,
  nextStatus: DeviceStatus,
  currentStatus?: DeviceStatus,
  perms?: RolePermissionsConfig | RolePermissionFlags
): boolean {
  if (role === 'ADMIN') return true;
  if (canEditDeviceMasterFields(role, perms)) return true;
  if (!canEditDeviceStatusAndComponents(role, perms)) return false;
  if (STATUS_CHECK_OPTIONS.includes(nextStatus)) return true;
  return currentStatus !== undefined && nextStatus === currentStatus;
}
