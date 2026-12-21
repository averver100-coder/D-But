import {
  CsvDiffItem,
  CsvDiffReport,
  DeviceLocation,
  DeviceRecord,
  DeviceStatus,
} from '../types';
import {
  compareByStudentIdName,
  getDisplayStudentId,
  parseStudentId,
} from './gradeClassSort';

const VALID_LOCATIONS: DeviceLocation[] = ['교실', '보관', '수리'];
const VALID_STATUSES: DeviceStatus[] = ['정상', '고장', '분실', '수리중'];

export const STANDARD_CSV_HEADERS = [
  '학번',
  '이름',
  'IP',
  '관리번호',
  '시리얼번호',
  '재학여부',
  '기기종류',
  '비고',
] as const;

export const STANDARD_CSV_HEADER_LINE = STANDARD_CSV_HEADERS.join(',');

function normalizeHeader(h: string): string {
  return h
    .normalize('NFC')
    .replace(/[\uFEFF\u200B-\u200D\u00A0\u3000\s]+/g, '')
    .toLowerCase();
}

const HEADER_ALIASES = {
  studentId: ['학번', '학생번호', 'studentid'],
  deviceId: ['관리번호', '기기관리번호', 'deviceid', 'assetid'],
  serial: ['시리얼번호', '시리얼', 's/n', 'sn', 'serial', 'serialnumber'],
  gradeClass: ['학년반', '학반', '학년/반', 'gradeclass'],
  grade: ['학년', 'grade'],
  classNum: ['반', 'classnum', 'class'],
  studentNo: ['번호', 'studentno'],
  studentName: ['이름', '학생명', '성명', 'studentname', 'name'],
  enrollmentStatus: ['재학여부', '학적상태', '학적', 'enrollmentstatus', 'isenrolled'],
  ip: ['ip', '무선ip', 'ip주소', '무선ip주소'],
  deviceType: [
    '기기종류',
    '기기모델',
    '기종',
    '종류',
    '단말종류',
    '단말기종류',
    '단말모델',
    '단말기모델',
    '기기명',
    '제품명',
    '모델',
    'devicetype',
    'devicemodel',
    'model',
    'type',
  ],
  purchaseYear: ['도입연도', '도입년도', '연도', 'purchaseyear'],
  modelId: ['모델id', 'modelid'],
  brand: ['브랜드', 'brand'],
  manufacturer: ['제조사', 'manufacturer'],
  modelName: ['모델명', 'modelname'],
  location: ['위치', '배치위치', 'location'],
  status: ['상태', '기기상태', 'status'],
  note: ['비고', '메모', 'note', 'notes', 'memo'],
} as const;

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseIntOrNull(v: string): number | null {
  if (!v) return null;
  const n = Number(v.replace(/[^0-9]/g, ''));
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * 구형 호환용 학년반 문자열("1-2", "102", "1학년 2반" 등)을 grade / classNum으로 분리
 */
function parseLegacyGradeClass(raw: string): { grade: number | null; classNum: number | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { grade: null, classNum: null };

  const krMatch = trimmed.match(/(\d+)\s*학년\s*(\d+)\s*반?/);
  if (krMatch) {
    return {
      grade: parseIntOrNull(krMatch[1]),
      classNum: parseIntOrNull(krMatch[2]),
    };
  }

  const sepMatch = trimmed.match(/^(\d+)\s*[-/.·\s]\s*(\d+)$/);
  if (sepMatch) {
    return {
      grade: parseIntOrNull(sepMatch[1]),
      classNum: parseIntOrNull(sepMatch[2]),
    };
  }

  const compactMatch = trimmed.match(/^(\d)(\d{2})$/);
  if (compactMatch) {
    return {
      grade: parseIntOrNull(compactMatch[1]),
      classNum: parseIntOrNull(compactMatch[2]),
    };
  }

  return { grade: null, classNum: null };
}

const COMPARE_FIELDS: { key: keyof DeviceRecord; label: string }[] = [
  { key: 'studentId', label: '학번' },
  { key: 'serial', label: '시리얼번호' },
  { key: 'purchaseYear', label: '도입연도' },
  { key: 'deviceType', label: '기기종류' },
  { key: 'brand', label: '브랜드' },
  { key: 'manufacturer', label: '제조사' },
  { key: 'modelName', label: '모델명' },
  { key: 'location', label: '위치' },
  { key: 'grade', label: '학년' },
  { key: 'classNum', label: '반' },
  { key: 'studentNo', label: '번호' },
  { key: 'studentName', label: '이름' },
  { key: 'enrollmentStatus', label: '재학여부' },
  { key: 'ip', label: 'IP' },
  { key: 'status', label: '상태' },
  { key: 'note', label: '비고' },
];

export function buildCsvDiff(
  csvText: string,
  existingDevices: DeviceRecord[]
): CsvDiffReport {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const parseErrors: string[] = [];
  if (lines.length < 2) {
    return {
      added: [],
      modified: [],
      missing: [],
      unchangedCount: 0,
      parseErrors: ['헤더 행과 최소 1개 이상의 데이터 행이 필요합니다.'],
    };
  }

  const normalizedHeaders = parseCsvLine(lines[0]).map(normalizeHeader);

  const findIndex = (field: keyof typeof HEADER_ALIASES): number => {
    const aliases = HEADER_ALIASES[field];
    for (const alias of aliases) {
      const i = normalizedHeaders.indexOf(normalizeHeader(alias));
      if (i >= 0) return i;
    }
    return -1;
  };

  if (findIndex('deviceId') === -1) {
    return {
      added: [],
      modified: [],
      missing: [],
      unchangedCount: 0,
      parseErrors: ['필수 컬럼 "관리번호"가 헤더에 없습니다.'],
    };
  }

  const existingMap = new Map<string, DeviceRecord>(
    existingDevices.map((d) => [d.deviceId, d])
  );
  const incomingMap = new Map<string, DeviceRecord>();

  for (let rowIdx = 1; rowIdx < lines.length; rowIdx++) {
    const cols = parseCsvLine(lines[rowIdx]);
    const getVal = (field: keyof typeof HEADER_ALIASES): string => {
      const i = findIndex(field);
      return i >= 0 && i < cols.length ? cols[i].trim() : '';
    };
    const hasCol = (field: keyof typeof HEADER_ALIASES): boolean => findIndex(field) >= 0;

    const deviceId = getVal('deviceId');
    if (!deviceId) {
      parseErrors.push(`${rowIdx + 1}행: 관리번호가 비어 있어 건너뛰었습니다.`);
      continue;
    }

    const prev = existingMap.get(deviceId);
    const rawLoc = getVal('location') as DeviceLocation;
    const rawStatus = getVal('status') as DeviceStatus;
    const rawEnroll = getVal('enrollmentStatus');

    const rawStudentId = hasCol('studentId') ? getVal('studentId') : '';
    const parsedSid = rawStudentId ? parseStudentId(rawStudentId) : null;

    const legacyGradeClass =
      !parsedSid?.grade && hasCol('gradeClass')
        ? parseLegacyGradeClass(getVal('gradeClass'))
        : { grade: null, classNum: null };

    const grade =
      parsedSid?.grade ??
      legacyGradeClass.grade ??
      (hasCol('grade') ? parseIntOrNull(getVal('grade')) : prev?.grade ?? null);

    const classNum =
      parsedSid?.classNum ??
      legacyGradeClass.classNum ??
      (hasCol('classNum') ? parseIntOrNull(getVal('classNum')) : prev?.classNum ?? null);

    const studentNo =
      parsedSid?.studentNo ??
      (hasCol('studentNo') ? parseIntOrNull(getVal('studentNo')) : prev?.studentNo ?? null);

    const autoStudentId =
      grade && classNum && studentNo
        ? `${grade}${String(classNum).padStart(2, '0')}${String(studentNo).padStart(2, '0')}`
        : '';

    const studentId = hasCol('studentId')
      ? parsedSid?.studentId || rawStudentId || prev?.studentId || autoStudentId
      : prev?.studentId || autoStudentId;

    const resolvedDeviceType = hasCol('deviceType')
      ? getVal('deviceType') || prev?.deviceType || prev?.deviceModel || ''
      : hasCol('modelName')
      ? getVal('modelName') || prev?.deviceType || prev?.deviceModel || ''
      : prev?.deviceType || prev?.deviceModel || '태블릿';

    const record: DeviceRecord = {
      deviceId,
      serial: hasCol('serial') ? getVal('serial') || prev?.serial || '' : prev?.serial || '',
      modelId: hasCol('modelId') ? getVal('modelId') : prev?.modelId || '',
      purchaseYear: hasCol('purchaseYear')
        ? parseIntOrNull(getVal('purchaseYear'))
        : prev?.purchaseYear ?? null,
      deviceType: resolvedDeviceType,
      deviceModel: resolvedDeviceType,
      model: resolvedDeviceType,
      brand: hasCol('brand') ? getVal('brand') : prev?.brand || '',
      manufacturer: hasCol('manufacturer') ? getVal('manufacturer') : prev?.manufacturer || '',
      modelName: hasCol('modelName') ? getVal('modelName') || resolvedDeviceType : prev?.modelName || resolvedDeviceType,
      location: VALID_LOCATIONS.includes(rawLoc)
        ? rawLoc
        : prev?.location || '교실',
      grade,
      classNum,
      studentNo,
      studentId,
      studentName: hasCol('studentName')
        ? getVal('studentName')
        : prev?.studentName || '',
      enrollmentStatus: rawEnroll
        ? rawEnroll.toUpperCase() === 'O'
          ? 'O'
          : rawEnroll.toUpperCase() === 'X'
          ? 'X'
          : rawEnroll
        : prev?.enrollmentStatus || (grade ? '재학' : ''),
      ip: hasCol('ip') ? getVal('ip') : prev?.ip || '',
      status: VALID_STATUSES.includes(rawStatus)
        ? rawStatus
        : prev?.status || '정상',
      components: prev?.components ?? {
        pen: true,
        case: true,
        charger: true,
        handedOut: true,
      },
      note: hasCol('note') ? getVal('note') : prev?.note || '',
    };

    incomingMap.set(deviceId, record);
  }

  const added: CsvDiffItem[] = [];
  const modified: CsvDiffItem[] = [];
  const missing: CsvDiffItem[] = [];
  let unchangedCount = 0;

  for (const [deviceId, incoming] of incomingMap.entries()) {
    const existing = existingMap.get(deviceId);
    if (!existing) {
      added.push({ kind: 'ADDED', deviceId, incoming });
    } else {
      const changedFields: { field: string; before: string; after: string }[] = [];
      for (const { key, label } of COMPARE_FIELDS) {
        const beforeStr = existing[key] == null ? '' : String(existing[key]);
        const afterStr = incoming[key] == null ? '' : String(incoming[key]);
        if (beforeStr !== afterStr) {
          changedFields.push({ field: label, before: beforeStr, after: afterStr });
        }
      }
      if (changedFields.length > 0) {
        modified.push({
          kind: 'MODIFIED',
          deviceId,
          existing,
          incoming,
          changedFields,
        });
      } else {
        unchangedCount++;
      }
    }
  }

  for (const existing of existingDevices) {
    if (!incomingMap.has(existing.deviceId)) {
      missing.push({ kind: 'MISSING', deviceId: existing.deviceId, existing });
    }
  }

  return { added, modified, missing, unchangedCount, parseErrors };
}

export const SAMPLE_CSV_TEMPLATE = `${STANDARD_CSV_HEADER_LINE}
10203,정하윤,10.101.12.13,DB-102-03,SMG-2026-10203,재학,웨일북,누락 IP 보완 반영
30101,강민재,10.101.31.11,DB-301-01,SMG-2024-30101,재학,갤럭시탭,중복 IP 해소 완료
30103,윤서연,10.101.31.13,DB-301-03,SMG-2024-30103,재학,갤럭시탭,형식 오류 IP 수정
10105,한지우,10.101.11.15,DB-101-05,SMG-2026-10105,재학,웨일북,전입생 신규 배정`;

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function getKstDateString(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  return `${year}-${month}-${day}`;
}

export function buildDevicesCsvContent(
  devices: DeviceRecord[],
  preserveOrder = false
): string {
  const sorted = preserveOrder ? [...devices] : [...devices].sort(compareByStudentIdName);
  const rows = sorted.map((d) => {
    const studentId = getDisplayStudentId(d);
    return [
      studentId,
      d.studentName || '',
      d.ip || '',
      d.deviceId || '',
      d.serial || '',
      d.enrollmentStatus || '',
      d.deviceModel || d.deviceType || d.model || d.modelName || '',
      d.note || '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  // Excel 한글 깨짐 방지를 위해 UTF-8 BOM(\uFEFF) 포함
  return `\uFEFF${[STANDARD_CSV_HEADER_LINE, ...rows].join('\r\n')}`;
}

export function downloadDevicesCsv(
  devices: DeviceRecord[],
  preserveOrder = false
): string {
  const filename = `디벗On_기기IP목록_${getKstDateString()}.csv`;
  const csvContent = buildDevicesCsvContent(devices, preserveOrder);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
