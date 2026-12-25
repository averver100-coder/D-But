import * as XLSX from 'xlsx';
import {
  CsvDiffItem,
  CsvDiffReport,
  DeviceLocation,
  DeviceModelRecord,
  DeviceRecord,
  DeviceStatus,
} from '../types';
import {
  compareByStudentIdName,
  getDisplayStudentId,
  isUnassignedDeviceId,
  parseStudentId,
} from './gradeClassSort';

import {
  getDeviceLocationLabel,
  normalizeDeviceLocation,
  normalizeDeviceStatus,
  normalizeEnrollmentStatus,
} from './deviceStatusLocation';

export const STANDARD_CSV_HEADERS = [
  '학번',
  '이름',
  '이메일',
  'IP',
  '관리번호',
  '시리얼번호',
  '재학여부',
  '기기종류',
  '배치위치',
  '과',
  '비고',
] as const;

export const STANDARD_CSV_HEADER_LINE = STANDARD_CSV_HEADERS.join(',');

function normalizeHeader(h: string): string {
  return h
    .normalize('NFC')
    .replace(/[\uFEFF\u200B-\u200D\u00A0\u3000\s]+/g, '')
    .toLowerCase();
}

function normalizeModelLookup(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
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
  studentName: ['이름', '학생명', '교사명', '교원명', '성명', 'studentname', 'name'],
  email: ['이메일', '이메일주소', '학생이메일', '메일', 'email', 'studentemail'],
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
  location: ['배치위치', '배치 위치', '위치', 'location', 'devicelocation'],
  status: ['상태', '기기상태', 'status'],
  department: [
    '과',
    '학과',
    '소속부서/교과',
    '소속부서',
    '부서',
    '교과',
    '소속',
    '전공',
    '계열',
    'department',
    'dept',
    'major',
  ],
  note: ['비고', '메모', 'note', 'notes', 'memo'],
} as const;

type HeaderField = keyof typeof HEADER_ALIASES;

const HEADER_DISPLAY_ORDER: { field: HeaderField; label: string }[] = [
  { field: 'studentId', label: '학번' },
  { field: 'studentName', label: '이름' },
  { field: 'email', label: '이메일' },
  { field: 'ip', label: 'IP' },
  { field: 'deviceId', label: '관리번호' },
  { field: 'serial', label: '시리얼번호' },
  { field: 'enrollmentStatus', label: '재학여부' },
  { field: 'deviceType', label: '기기종류' },
  { field: 'location', label: '배치위치' },
  { field: 'department', label: '과' },
  { field: 'note', label: '비고' },
  { field: 'modelId', label: '모델ID' },
  { field: 'purchaseYear', label: '도입연도' },
  { field: 'status', label: '상태' },
];

function detectDelimiter(text: string): ',' | '\t' {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  return tabCount > commaCount ? '\t' : ',';
}

function parseDelimitedTable(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const delimiter = detectDelimiter(cleaned);

  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '"') {
      if (inQuotes && cleaned[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(current.trim());
      current = '';
    } else if (ch === '\n' && !inQuotes) {
      row.push(current.trim());
      rows.push(row);
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }

  if (current.length > 0 || row.length > 0) {
    row.push(current.trim());
    rows.push(row);
  }

  return rows;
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

function mapRowToFieldIndices(rawHeaders: string[]): Partial<Record<HeaderField, number>> {
  const normalizedHeaders = rawHeaders.map(normalizeHeader);
  const result: Partial<Record<HeaderField, number>> = {};

  (Object.keys(HEADER_ALIASES) as HeaderField[]).forEach((field) => {
    const aliases = HEADER_ALIASES[field];
    for (const alias of aliases) {
      const idx = normalizedHeaders.indexOf(normalizeHeader(alias));
      if (idx >= 0) {
        result[field] = idx;
        break;
      }
    }
  });

  return result;
}

/**
 * 업로드된 기기종류(예: "Galaxy Tab S9 FE")를 DeviceModels 시트의 modelName/deviceType과 매칭
 * - 동일 모델이 여러 연도로 존재하면 (1) 명시적 도입연도 일치 -> (2) 2025년형 우선 -> (3) 최신 도입연도 순으로 매칭
 */
export function matchDeviceModelRecord(
  rawDeviceType: string,
  deviceModels: DeviceModelRecord[],
  explicitPurchaseYear?: number | null
): DeviceModelRecord | null {
  const target = normalizeModelLookup(rawDeviceType);
  if (!target || !Array.isArray(deviceModels) || deviceModels.length === 0) {
    return null;
  }
  const targetCompact = target.replace(/\s+/g, '');

  const scored: { model: DeviceModelRecord; tier: number; isModelNameMatch: boolean }[] = [];

  for (const model of deviceModels) {
    const mName = normalizeModelLookup(model.modelName || '');
    const mType = normalizeModelLookup(model.deviceType || '');

    if (mName && mName === target) {
      scored.push({ model, tier: 1, isModelNameMatch: true });
      continue;
    }
    if (mType && mType === target) {
      scored.push({ model, tier: 1, isModelNameMatch: false });
      continue;
    }
    if (mName && mName.replace(/\s+/g, '') === targetCompact) {
      scored.push({ model, tier: 2, isModelNameMatch: true });
      continue;
    }
    if (mType && mType.replace(/\s+/g, '') === targetCompact) {
      scored.push({ model, tier: 2, isModelNameMatch: false });
      continue;
    }
  }

  if (scored.length === 0) return null;

  scored.sort((a, b) => {
    // 1) 정확 매칭 티어 우선
    if (a.tier !== b.tier) return a.tier - b.tier;

    // 2) CSV에 명시된 도입연도가 있으면 해당 연도 우선
    if (explicitPurchaseYear != null) {
      const aMatch = a.model.purchaseYear === explicitPurchaseYear ? 1 : 0;
      const bMatch = b.model.purchaseYear === explicitPurchaseYear ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }

    // 3) 동일 모델이 여러 개인 경우 2025년형 우선 매칭
    const aIs2025 = a.model.purchaseYear === 2025 ? 1 : 0;
    const bIs2025 = b.model.purchaseYear === 2025 ? 1 : 0;
    if (aIs2025 !== bIs2025) return bIs2025 - aIs2025;

    // 4) modelName 일치 우선
    if (a.isModelNameMatch !== b.isModelNameMatch) {
      return a.isModelNameMatch ? -1 : 1;
    }

    // 5) 최신 도입연도 우선
    const yearA = a.model.purchaseYear ?? -1;
    const yearB = b.model.purchaseYear ?? -1;
    if (yearA !== yearB) return yearB - yearA;

    return a.model.id.localeCompare(b.model.id);
  });

  return scored[0].model;
}

function readSheetCellText(sheet: XLSX.WorkSheet, r: number, c: number): string {
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[addr];
  if (!cell) return '';
  if (cell.t === 's' && typeof cell.v === 'string') {
    return cell.v.replace(/[\uFEFF\u00A0]/g, ' ').trim();
  }
  if (typeof cell.w === 'string' && cell.w.trim() !== '') {
    return cell.w.replace(/[\uFEFF\u00A0]/g, ' ').trim();
  }
  if (cell.v === null || cell.v === undefined) return '';
  return String(cell.v).replace(/[\uFEFF\u00A0]/g, ' ').trim();
}

/**
 * 업로드된 CSV 또는 엑셀(.xlsx/.xls) 파일을 컬럼 밀림·앞자리 0 손실 없이 CSV 텍스트로 변환
 */
export async function readDeviceFileAsCsvText(
  file: File
): Promise<{ text: string; sheetName?: string }> {
  const buffer = await file.arrayBuffer();
  const isExcel = /\.(xlsx|xls)$/i.test(file.name);

  if (!isExcel) {
    const utf8 = new TextDecoder('utf-8').decode(buffer);
    if (utf8.includes('\uFFFD')) {
      try {
        return { text: new TextDecoder('euc-kr').decode(buffer) };
      } catch {
        return { text: utf8 };
      }
    }
    return { text: utf8 };
  }

  const workbook = XLSX.read(buffer, { type: 'array' });
  if (!workbook.SheetNames.length) {
    throw new Error('엑셀 파일에 시트가 없습니다.');
  }

  let bestSheetName = workbook.SheetNames[0];
  let bestScore = -1;

  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet || !sheet['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    const searchEnd = Math.min(range.e.r, range.s.r + 9);
    for (let r = range.s.r; r <= searchEnd; r++) {
      const rowCells: string[] = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        rowCells.push(readSheetCellText(sheet, r, c));
      }
      const mapped = mapRowToFieldIndices(rowCells);
      const score = Object.keys(mapped).length;
      if (score > bestScore) {
        bestScore = score;
        bestSheetName = name;
      }
    }
  }

  const targetSheet = workbook.Sheets[bestSheetName];
  if (!targetSheet || !targetSheet['!ref']) {
    throw new Error('선택한 엑셀 시트에 데이터가 없습니다.');
  }

  const range = XLSX.utils.decode_range(targetSheet['!ref']);
  const csvLines: string[] = [];

  for (let r = range.s.r; r <= range.e.r; r++) {
    const rowCells: string[] = [];
    let hasValue = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const val = readSheetCellText(targetSheet, r, c);
      if (val !== '') hasValue = true;
      rowCells.push(val);
    }
    if (!hasValue) continue;
    csvLines.push(rowCells.map(escapeCsvCell).join(','));
  }

  return {
    text: csvLines.join('\n'),
    sheetName: bestSheetName,
  };
}

const COMPARE_FIELDS: { key: keyof DeviceRecord; label: string }[] = [
  { key: 'studentId', label: '학번' },
  { key: 'serial', label: '시리얼번호' },
  { key: 'modelId', label: '모델ID' },
  { key: 'purchaseYear', label: '도입연도' },
  { key: 'deviceType', label: '기기종류' },
  { key: 'brand', label: '브랜드' },
  { key: 'manufacturer', label: '제조사' },
  { key: 'modelName', label: '모델명' },
  { key: 'location', label: '배치위치' },
  { key: 'grade', label: '학년' },
  { key: 'classNum', label: '반' },
  { key: 'studentNo', label: '번호' },
  { key: 'studentName', label: '이름' },
  { key: 'email', label: '이메일' },
  { key: 'enrollmentStatus', label: '재학여부' },
  { key: 'ip', label: 'IP' },
  { key: 'status', label: '상태' },
  { key: 'department', label: '과' },
  { key: 'note', label: '비고' },
];

export function buildCsvDiff(
  csvText: string,
  existingDevices: DeviceRecord[],
  deviceModels: DeviceModelRecord[] = []
): CsvDiffReport {
  const allRows = parseDelimitedTable(csvText).filter((r) =>
    r.some((cell) => cell.trim().length > 0)
  );

  const parseErrors: string[] = [];
  if (allRows.length < 2) {
    return {
      added: [],
      modified: [],
      missing: [],
      unchangedCount: 0,
      parseErrors: ['헤더 행과 최소 1개 이상의 데이터 행이 필요합니다.'],
      unassignedCount: 0,
      detectedColumns: [],
    };
  }

  // 첫 6행 내에서 헤더 행 자동 탐지 (기본적으로 0행 우선)
  let headerRowIdx = 0;
  let colMap = mapRowToFieldIndices(allRows[0]);
  let bestScore = Object.keys(colMap).length;

  const headerScanEnd = Math.min(allRows.length - 1, 5);
  for (let r = 1; r <= headerScanEnd; r++) {
    const candidate = mapRowToFieldIndices(allRows[r]);
    const score = Object.keys(candidate).length;
    if (score > bestScore && score >= 3) {
      bestScore = score;
      headerRowIdx = r;
      colMap = candidate;
    }
  }

  const rawHeaderRow = allRows[headerRowIdx];
  const hasDeviceIdHeader = colMap.deviceId !== undefined;
  const hasStudentIdHeader = colMap.studentId !== undefined;

  if (!hasDeviceIdHeader && !hasStudentIdHeader) {
    return {
      added: [],
      modified: [],
      missing: [],
      unchangedCount: 0,
      parseErrors: ['필수 컬럼 "관리번호" 또는 "학번"이 헤더에 없습니다.'],
      unassignedCount: 0,
      detectedColumns: [],
    };
  }

  const detectedColumns = HEADER_DISPLAY_ORDER.filter(
    ({ field }) => colMap[field] !== undefined
  ).map(({ field, label }) => ({
    field: label,
    header: rawHeaderRow[colMap[field] as number] || label,
  }));

  const existingMap = new Map<string, DeviceRecord>(
    existingDevices.map((d) => [d.deviceId, d])
  );
  const incomingMap = new Map<string, DeviceRecord>();
  let unassignedCount = 0;

  for (let rowIdx = headerRowIdx + 1; rowIdx < allRows.length; rowIdx++) {
    const cols = allRows[rowIdx];
    const hasCol = (field: HeaderField): boolean => colMap[field] !== undefined;
    const getVal = (field: HeaderField): string => {
      const i = colMap[field];
      return i !== undefined && i < cols.length ? cols[i].trim() : '';
    };

    const rawDeviceId = hasCol('deviceId') ? getVal('deviceId') : '';
    const rawStudentId = hasCol('studentId') ? getVal('studentId') : '';
    const rawStudentName = hasCol('studentName') ? getVal('studentName') : '';
    const rawEmail = hasCol('email') ? getVal('email') : '';
    const rawIp = hasCol('ip') ? getVal('ip') : '';
    const rawSerial = hasCol('serial') ? getVal('serial') : '';
    const rawEnroll = hasCol('enrollmentStatus') ? getVal('enrollmentStatus') : '';
    const rawDeviceType = hasCol('deviceType') ? getVal('deviceType') : '';
    const rawModelName = hasCol('modelName') ? getVal('modelName') : '';
    const rawDepartment = hasCol('department') ? getVal('department') : '';
    const rawNote = hasCol('note') ? getVal('note') : '';
    const rawLoc = hasCol('location') ? getVal('location') : '';
    const rawStatus = hasCol('status') ? getVal('status') : '';

    // 완전히 비어 있는 행은 무시
    if (
      !rawDeviceId &&
      !rawStudentId &&
      !rawStudentName &&
      !rawIp &&
      !rawSerial &&
      !rawDeviceType &&
      !rawLoc &&
      !rawDepartment &&
      !rawNote
    ) {
      continue;
    }

    const parsedSid = rawStudentId ? parseStudentId(rawStudentId) : null;
    const legacyGradeClass =
      !parsedSid?.grade && hasCol('gradeClass')
        ? parseLegacyGradeClass(getVal('gradeClass'))
        : { grade: null, classNum: null };

    // 학번 기반 임시 고유키 생성 전, 학년/반/번호 추출
    const preliminaryGrade =
      parsedSid?.grade ??
      legacyGradeClass.grade ??
      (hasCol('grade') ? parseIntOrNull(getVal('grade')) : null);

    const preliminaryClassNum =
      parsedSid?.classNum ??
      legacyGradeClass.classNum ??
      (hasCol('classNum') ? parseIntOrNull(getVal('classNum')) : null);

    const preliminaryStudentNo =
      parsedSid?.studentNo ??
      (hasCol('studentNo') ? parseIntOrNull(getVal('studentNo')) : null);

    const preliminaryAutoSid =
      preliminaryGrade && preliminaryClassNum && preliminaryStudentNo
        ? `${preliminaryGrade}${String(preliminaryClassNum).padStart(2, '0')}${String(
            preliminaryStudentNo
          ).padStart(2, '0')}`
        : '';

    const resolvedStudentIdForKey =
      parsedSid?.studentId || rawStudentId || preliminaryAutoSid;

    // 기존 기기 조회 (관리번호 기준) 및 배치위치 선 판별
    const existingByDeviceId = rawDeviceId ? existingMap.get(rawDeviceId) : undefined;
    const existingNormalizedLocation: DeviceLocation | undefined = existingByDeviceId?.location
      ? normalizeDeviceLocation(existingByDeviceId.location)
      : undefined;

    const location: DeviceLocation = rawLoc
      ? normalizeDeviceLocation(rawLoc, {
          rawStatus,
          hasStudentAssignment: Boolean(
            resolvedStudentIdForKey || (preliminaryGrade && preliminaryClassNum)
          ),
          fallback: existingNormalizedLocation || '교실',
        })
      : existingNormalizedLocation || '교실';

    const isTeacherAssigned = location === '교원 배정';
    const isTeacherSpare = location === '교원 예비';
    const isTeacherLocation = isTeacherAssigned || isTeacherSpare;
    const isStudentSpare = location === '학생 예비';

    // 교원 배정 / 교원 예비 행은 관리번호·시리얼번호·IP 3개 모두 필수 (누락 시 경고 후 반영 제외)
    if (isTeacherLocation) {
      const candidateIp = hasCol('ip') ? rawIp : existingByDeviceId?.ip || '';
      const candidateSerial = hasCol('serial') ? rawSerial : existingByDeviceId?.serial || '';
      const missingFields: string[] = [];
      if (!rawDeviceId) missingFields.push('관리번호');
      if (!candidateSerial) missingFields.push('시리얼번호');
      if (!candidateIp) missingFields.push('IP');

      if (missingFields.length > 0) {
        const rowHint = rawDeviceId || rawStudentName || '미식별';
        parseErrors.push(
          `${rowIdx + 1}행 [${location} · ${rowHint}]: 필수값 누락(${missingFields.join(
            ', '
          )})으로 반영 대상에서 제외되었습니다.`
        );
        continue;
      }
    }

    // 학생 예비 행에 관리번호가 비어 있으면 전입생 미배정으로 오등록하지 않고 반영 제외
    if (isStudentSpare && !rawDeviceId) {
      parseErrors.push(
        `${rowIdx + 1}행 [학생 예비]: 관리번호가 비어 있어 반영 대상에서 제외되었습니다.`
      );
      continue;
    }

    const isUnassignedRow = !isTeacherLocation && !isStudentSpare && !rawDeviceId;
    let deviceId = rawDeviceId;

    if (isUnassignedRow) {
      if (!resolvedStudentIdForKey && !rawStudentName) {
        parseErrors.push(
          `${rowIdx + 1}행: 관리번호와 학번·이름이 모두 비어 있어 건너뛰었습니다.`
        );
        continue;
      }

      const keySeed =
        resolvedStudentIdForKey ||
        rawStudentName.replace(/\s+/g, '') ||
        `ROW${rowIdx + 1}`;
      const baseTempId = `UNASSIGNED-${keySeed}`;
      let candidate = baseTempId;
      let suffix = 2;

      const hasCollision = (id: string): boolean => {
        if (incomingMap.has(id)) return true;
        const existingRec = existingMap.get(id);
        if (!existingRec) return false;
        // 동일 학생의 기존 미배정 레코드라면 정상 업데이트/매칭 대상으로 허용
        const existingSid = getDisplayStudentId(existingRec);
        if (resolvedStudentIdForKey && existingSid && existingSid !== resolvedStudentIdForKey) {
          return true;
        }
        return false;
      };

      while (hasCollision(candidate)) {
        candidate = `${baseTempId}-${suffix}`;
        suffix += 1;
      }

      deviceId = candidate;
      unassignedCount += 1;
    }

    const prev = existingMap.get(deviceId);

    // 교원 배정 / 교원 예비 기기는 학생 전용 필드(학번·학년·반·번호·재학여부)를 항상 비움
    const grade = isTeacherLocation
      ? null
      : isStudentSpare
      ? preliminaryGrade
      : preliminaryGrade ?? prev?.grade ?? null;
    const classNum = isTeacherLocation
      ? null
      : isStudentSpare
      ? preliminaryClassNum
      : preliminaryClassNum ?? prev?.classNum ?? null;
    const studentNo = isTeacherLocation
      ? null
      : isStudentSpare
      ? preliminaryStudentNo
      : preliminaryStudentNo ?? prev?.studentNo ?? null;

    const autoStudentId =
      grade && classNum && studentNo
        ? `${grade}${String(classNum).padStart(2, '0')}${String(studentNo).padStart(2, '0')}`
        : '';

    const studentId = isTeacherLocation
      ? ''
      : isStudentSpare
      ? parsedSid?.studentId || rawStudentId || autoStudentId || ''
      : hasCol('studentId')
      ? parsedSid?.studentId || rawStudentId || autoStudentId || prev?.studentId || ''
      : prev?.studentId || autoStudentId;

    const studentName = isTeacherSpare
      ? hasCol('studentName')
        ? rawStudentName
        : ''
      : isStudentSpare
      ? hasCol('studentName')
        ? rawStudentName
        : ''
      : hasCol('studentName')
      ? rawStudentName
      : prev?.studentName || '';

    const rawResolvedType = hasCol('deviceType')
      ? rawDeviceType
      : hasCol('modelName')
      ? rawModelName
      : prev?.deviceType || prev?.deviceModel || '';

    const explicitModelId = hasCol('modelId') ? getVal('modelId') : '';
    const explicitPurchaseYear = hasCol('purchaseYear')
      ? parseIntOrNull(getVal('purchaseYear'))
      : null;

    const explicitModelById = explicitModelId
      ? deviceModels.find((m) => m.id === explicitModelId) ?? null
      : null;

    const matchedModel =
      explicitModelById ??
      matchDeviceModelRecord(
        rawResolvedType || rawModelName,
        deviceModels,
        explicitPurchaseYear
      );

    const sanitizedType = /^(19|20)\d{2}$/.test(rawResolvedType.trim())
      ? matchedModel?.modelName || matchedModel?.deviceType || ''
      : rawResolvedType;
    const resolvedDeviceType = sanitizedType || matchedModel?.modelName || '';

    const modelId = explicitModelId || matchedModel?.id || prev?.modelId || '';
    const purchaseYear =
      explicitPurchaseYear ??
      matchedModel?.purchaseYear ??
      prev?.purchaseYear ??
      null;

    const brand = hasCol('brand')
      ? getVal('brand')
      : matchedModel?.brand || prev?.brand || '';

    const manufacturer = hasCol('manufacturer')
      ? getVal('manufacturer')
      : matchedModel?.manufacturer || prev?.manufacturer || '';

    const modelName = hasCol('modelName')
      ? rawModelName || matchedModel?.modelName || resolvedDeviceType
      : matchedModel?.modelName || prev?.modelName || resolvedDeviceType;

    // IP / 시리얼번호: 컬럼이 존재하면 빈 값도 '' 그대로 보존 (덮어쓰기·누락 오인 방지)
    const ip = hasCol('ip') ? rawIp : isUnassignedRow ? '' : prev?.ip || '';
    const serial = hasCol('serial') ? rawSerial : isUnassignedRow ? '' : prev?.serial || '';

    // 재학여부: 영문 대문자 'O'/'X' 자동 정규화 (교원/교원예비는 빈 값, 전입생 미배정 빈 값은 'O' 기본)
    const enrollmentStatus = isTeacherLocation
      ? ''
      : isStudentSpare
      ? hasCol('enrollmentStatus')
        ? normalizeEnrollmentStatus(rawEnroll)
        : ''
      : hasCol('enrollmentStatus')
      ? normalizeEnrollmentStatus(rawEnroll, {
          defaultValue: isUnassignedRow ? 'O' : '',
        })
      : normalizeEnrollmentStatus(prev?.enrollmentStatus, {
          defaultValue: isUnassignedRow ? 'O' : '',
        });

    const status: DeviceStatus = rawStatus
      ? normalizeDeviceStatus(rawStatus, {
          rawLocation: rawLoc,
          isUnassigned: isUnassignedRow,
          fallback: isUnassignedRow ? '미배정' : prev?.status || '정상',
        })
      : isUnassignedRow
      ? '미배정'
      : prev?.status || '정상';

    const record: DeviceRecord = {
      deviceId,
      serial,
      modelId,
      purchaseYear,
      deviceType: resolvedDeviceType,
      deviceModel: resolvedDeviceType,
      model: resolvedDeviceType,
      brand,
      manufacturer,
      modelName,
      location,
      grade,
      classNum,
      studentNo,
      studentId,
      studentName,
      email: hasCol('email') ? rawEmail : prev?.email || '',
      enrollmentStatus,
      ip,
      status,
      components: isUnassignedRow
        ? {
            pen: true,
            case: true,
            charger: true,
            handedOut: false,
          }
        : prev?.components ?? {
            pen: true,
            case: true,
            charger: true,
            handedOut: true,
          },
      department: hasCol('department') ? rawDepartment : prev?.department || '',
      note: hasCol('note') ? rawNote : prev?.note || '',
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
        if (key === 'location') {
          const beforeNorm = normalizeDeviceLocation(existing.location);
          const afterNorm = normalizeDeviceLocation(incoming.location);
          if (beforeNorm !== afterNorm) {
            changedFields.push({
              field: label,
              before: getDeviceLocationLabel(beforeNorm),
              after: getDeviceLocationLabel(afterNorm),
            });
          }
          continue;
        }
        if (key === 'enrollmentStatus') {
          const beforeNorm = normalizeEnrollmentStatus(existing.enrollmentStatus);
          const afterNorm = normalizeEnrollmentStatus(incoming.enrollmentStatus);
          if (beforeNorm !== afterNorm) {
            changedFields.push({ field: label, before: beforeNorm, after: afterNorm });
          }
          continue;
        }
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

  return {
    added,
    modified,
    missing,
    unchangedCount,
    parseErrors,
    unassignedCount,
    detectedColumns,
  };
}

export const SAMPLE_CSV_TEMPLATE = `${STANDARD_CSV_HEADER_LINE}
20101,김서준,20101@senedu.kr,10.248.170.21,DB-201-01,SMG-2025-20101,O,Galaxy Tab S9 FE,교실 (학생 배정),스마트소프트웨어과,
20102,이민서,20102@senedu.kr,10.248.170.22,DB-201-02,SMG-2025-20102,O,Galaxy Tab S9 FE,교실 (학생 배정),스마트소프트웨어과,
,홍길동,teacher@sen.go.kr,10.248.175.11,DB-T-001,SMG-2025-T001,,Galaxy Tab S9 FE,교원 배정,정보컴퓨터과,교원 지급
,,,10.248.175.99,DB-T-SP01,SMG-2025-TSP01,,Galaxy Tab S9 FE,교원 예비,교무실,교원 예비 보관
20621,박전입,,,,,O,Galaxy Tab S9 FE,교실 (학생 배정),스마트소프트웨어과,전입생 (기기 미배정)`;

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
    const exportDeviceId =
      isUnassignedDeviceId(d.deviceId) && studentId ? '' : d.deviceId || '';
    const rawType = String(d.deviceType || d.modelName || '').trim();
    const safeType = /^(19|20)\d{2}$/.test(rawType) ? '' : rawType;
    return [
      studentId,
      d.studentName || '',
      d.email || '',
      d.ip || '',
      exportDeviceId,
      d.serial || '',
      normalizeEnrollmentStatus(d.enrollmentStatus),
      safeType,
      getDeviceLocationLabel(normalizeDeviceLocation(d.location)),
      d.department || '',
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
