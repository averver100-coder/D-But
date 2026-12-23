import { AuthSession, DeviceRecord, DeviceStatus, UserRole } from '../types';
import { getDisplayStudentId, parseStudentId } from './gradeClassSort';

export const STATUS_CHECK_OPTIONS: readonly DeviceStatus[] = [
  '정상',
  '고장',
  '수리중',
  '분실',
] as const;

export function isAdminRole(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canCreateOrDeleteDevice(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canEditDeviceMasterFields(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canEditDeviceStatusAndComponents(
  role: UserRole | null | undefined
): boolean {
  return role === 'ADMIN' || role === 'TEACHER' || role === 'TUTOR';
}

export function canSwapDevice(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canUploadCsv(role: UserRole | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canExportDevices(role: UserRole | null | undefined): boolean {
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
  classNum: number | null | undefined
): boolean {
  if (!session) return false;
  if (session.role === 'ADMIN') return true;
  if (session.role === 'TEACHER') {
    if (session.grade == null || session.classNum == null) return false;
    return Number(grade) === Number(session.grade) && Number(classNum) === Number(session.classNum);
  }
  if (session.role === 'TUTOR') {
    if (session.grade != null && Number(session.grade) > 0) {
      return Number(grade) === Number(session.grade);
    }
    return true;
  }
  return false;
}

export function isDeviceInUserScope(
  session: AuthSession | null | undefined,
  device: DeviceRecord | null | undefined
): boolean {
  if (!session || !device) return false;
  if (session.role === 'ADMIN') return true;
  const { grade, classNum } = resolveDeviceGradeClass(device);
  if (session.role === 'TEACHER') {
    if (session.grade == null || session.classNum == null) return false;
    return grade === Number(session.grade) && classNum === Number(session.classNum);
  }
  if (session.role === 'TUTOR') {
    if (session.grade != null && Number(session.grade) > 0) {
      return grade === Number(session.grade);
    }
    return true;
  }
  return false;
}

export function isStatusAllowedForRole(
  role: UserRole,
  nextStatus: DeviceStatus,
  currentStatus?: DeviceStatus
): boolean {
  if (role === 'ADMIN') return true;
  if (STATUS_CHECK_OPTIONS.includes(nextStatus)) return true;
  return currentStatus !== undefined && nextStatus === currentStatus;
}
