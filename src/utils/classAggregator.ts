import {
  AppDataSnapshot,
  ChargerStatus,
  ClassSummary,
  DeviceRecord,
  IpAnomaly,
} from '../types';
import {
  compareByGradeClassNoName,
  compareGradeClass,
  extractGradeClassNumbers,
} from './gradeClassSort';
import { isFaultyOrRepairStatus } from './deviceStatusLocation';
import { resolveClassTargetStatus } from './ipValidation';

export function buildClassSummaries(
  data: AppDataSnapshot,
  anomalyMap: Map<string, IpAnomaly[]>
): ClassSummary[] {
  const classKeys = new Set<string>();
  const distributionMode = data.config.DISTRIBUTION_MODE || 'ALL';
  const classSettings = data.classSettings ?? [];

  for (const cs of classSettings) {
    classKeys.add(cs.key);
  }
  for (const u of data.users) {
    if (u.role === 'TEACHER' && u.grade != null && u.classNum != null) {
      classKeys.add(`${u.grade}-${u.classNum}`);
    }
  }
  for (const d of data.devices) {
    if (d.location === '교실' && d.grade != null && d.classNum != null) {
      classKeys.add(`${d.grade}-${d.classNum}`);
    }
  }

  const summaries: ClassSummary[] = [];

  for (const key of classKeys) {
    const { grade, classNum } = extractGradeClassNumbers(key);

    const setting = classSettings.find((cs) => cs.key === key);
    const isTargetClass = resolveClassTargetStatus(
      grade,
      classNum,
      classSettings,
      distributionMode
    );
    const hasClassroomPc = setting?.hasClassroomPc ?? false;
    const classNote = setting?.note ?? '';

    const teacher = data.users.find(
      (u) => u.role === 'TEACHER' && Number(u.grade) === grade && Number(u.classNum) === classNum
    );

    const devices: DeviceRecord[] = data.devices
      .filter(
        (d) => d.location === '교실' && Number(d.grade) === grade && Number(d.classNum) === classNum
      )
      .sort(compareByGradeClassNoName);

    const deviceIdSet = new Set(devices.map((d) => d.deviceId));

    const classInspections = data.inspections
      .filter((i) => i.grade === grade && i.classNum === classNum)
      .sort((a, b) => b.inspectedAt.localeCompare(a.inspectedAt));

    const inspectedDeviceIds = new Set(
      classInspections
        .filter((i) => deviceIdSet.has(i.deviceId))
        .map((i) => i.deviceId)
    );

    const latestInspection = classInspections[0] ?? null;
    const chargerStatus: ChargerStatus | '미점검' = latestInspection
      ? latestInspection.chargerStatus
      : '미점검';

    const openIssues = data.issues.filter(
      (iss) => iss.status !== '완료' && deviceIdSet.has(iss.deviceId)
    );

    const ipWarningDevices = isTargetClass
      ? devices
          .map((device) => ({ device, anomalies: anomalyMap.get(device.deviceId) ?? [] }))
          .filter((entry) => entry.anomalies.length > 0)
      : [];

    const faultyDevices = isTargetClass
      ? devices.filter((d) => isFaultyOrRepairStatus(d.status))
      : [];

    const uninspected =
      isTargetClass && devices.length > 0 && inspectedDeviceIds.size < devices.length;
    const chargerAlert =
      isTargetClass && (chargerStatus === '일부불량' || chargerStatus === '점검필요');

    const hasException =
      isTargetClass &&
      (ipWarningDevices.length > 0 ||
        openIssues.length > 0 ||
        faultyDevices.length > 0 ||
        uninspected ||
        chargerAlert);

    const severityScore = isTargetClass
      ? ipWarningDevices.length * 30 +
        openIssues.length * 25 +
        faultyDevices.length * 20 +
        (chargerAlert ? 15 : 0) +
        (uninspected ? 10 : 0)
      : -1;

    summaries.push({
      key,
      grade,
      classNum,
      teacherName: teacher?.name ?? '담임 미지정',
      isTargetClass,
      hasClassroomPc,
      classNote,
      devices,
      totalCount: devices.length,
      inspectedCount: inspectedDeviceIds.size,
      lastInspectedAt: latestInspection?.inspectedAt ?? null,
      chargerStatus,
      openIssues,
      ipWarningDevices,
      faultyDevices,
      hasException,
      severityScore,
    });
  }

  // Sort: Target classes with exceptions first, then normal target classes, then non-target classes
  return summaries.sort((a, b) => {
    if (a.isTargetClass !== b.isTargetClass) return a.isTargetClass ? -1 : 1;
    if (a.hasException !== b.hasException) return a.hasException ? -1 : 1;
    if (b.severityScore !== a.severityScore) return b.severityScore - a.severityScore;
    return compareGradeClass(a, b);
  });
}

export function formatShortDate(iso: string | null): string {
  if (!iso) return '기록 없음';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}.${dd} ${hh}:${mi}`;
}
