import {
  ClassSettingRecord,
  DeviceRecord,
  DistributionMode,
  IpAnomaly,
} from '../types';
import { isUnassignedDeviceId } from './gradeClassSort';

const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isValidIpv4(ip: string): boolean {
  const trimmed = ip.trim();
  if (!trimmed) return false;
  const match = IPV4_REGEX.exec(trimmed);
  if (!match) return false;
  return match.slice(1).every((octet) => {
    if (octet.length > 1 && octet.startsWith('0')) return false;
    const num = Number(octet);
    return Number.isInteger(num) && num >= 0 && num <= 255;
  });
}

export function resolveClassTargetStatus(
  grade: number | null,
  classNum: number | null,
  classSettings: ClassSettingRecord[] = [],
  distributionMode: DistributionMode = 'ALL'
): boolean {
  if (grade == null || classNum == null) return false;
  if (distributionMode === 'ALL') return true;
  if (distributionMode === 'FRESHMAN_ONLY') return grade === 1;
  const safeSettings = Array.isArray(classSettings) ? classSettings : [];
  const key = `${grade}-${classNum}`;
  const found = safeSettings.find((c) => c.key === key);
  return found ? found.isTargetClass : false;
}

export function isDeviceInTargetScope(
  device: DeviceRecord,
  classSettings: ClassSettingRecord[],
  distributionMode: DistributionMode
): boolean {
  if (device.location !== '교실') return true;
  return resolveClassTargetStatus(
    device.grade,
    device.classNum,
    classSettings,
    distributionMode
  );
}

/**
 * Builds a map of deviceId -> IpAnomaly[] across the active device fleet.
 * Devices assigned to non-target classes (under current distribution policy)
 * are excluded from missing/duplicate/format alerts so they do not raise false alarms.
 */
export function detectFleetIpAnomalies(
  devices: DeviceRecord[],
  policy?: {
    classSettings: ClassSettingRecord[];
    distributionMode: DistributionMode;
  }
): Map<string, IpAnomaly[]> {
  const activeDevices = policy
    ? devices.filter((d) =>
        isDeviceInTargetScope(d, policy.classSettings, policy.distributionMode)
      )
    : devices;

  const isUnassignedDevice = (d: DeviceRecord): boolean =>
    d.status === '미배정' || isUnassignedDeviceId(d.deviceId);

  const ipOwners = new Map<string, string[]>();

  for (const d of activeDevices) {
    if (isUnassignedDevice(d)) continue;
    const cleanIp = d.ip.trim();
    if (cleanIp) {
      const list = ipOwners.get(cleanIp) ?? [];
      list.push(d.deviceId);
      ipOwners.set(cleanIp, list);
    }
  }

  const result = new Map<string, IpAnomaly[]>();

  for (const d of activeDevices) {
    if (isUnassignedDevice(d)) continue;
    const anomalies: IpAnomaly[] = [];
    const cleanIp = d.ip.trim();

    if (!cleanIp) {
      if (d.location === '교실' && d.status !== '예비 보관') {
        anomalies.push({
          type: 'MISSING',
          label: 'IP 미설정',
          detail: '교실 배정 기기에 무선 IP가 입력되지 않았습니다.',
        });
      }
    } else {
      if (!isValidIpv4(cleanIp)) {
        anomalies.push({
          type: 'INVALID_FORMAT',
          label: 'IP 형식 오류',
          detail: `"${cleanIp}"은(는) 올바른 IPv4 형식이 아닙니다.`,
        });
      }
      const owners = ipOwners.get(cleanIp) ?? [];
      if (owners.length > 1) {
        const others = owners.filter((id) => id !== d.deviceId).join(', ');
        anomalies.push({
          type: 'DUPLICATE',
          label: 'IP 중복',
          detail: `${others} 기기와 동일 IP(${cleanIp})가 중복 배정되었습니다.`,
        });
      }
    }

    if (anomalies.length > 0) {
      result.set(d.deviceId, anomalies);
    }
  }

  return result;
}
