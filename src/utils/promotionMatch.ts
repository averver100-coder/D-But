import * as XLSX from 'xlsx';
import { DeviceRecord } from '../types';
import {
  getDisplayStudentId,
  isUnassignedDeviceId,
  parseStudentId,
} from './gradeClassSort';
import {
  isStudentSpareDevice,
  isTeacherCategoryDevice,
  normalizeDeviceLocation,
} from './deviceStatusLocation';

export const PROMOTION_STANDARD_HEADERS = [
  '새학번',
  '이름',
  '학과',
  '이전학번',
  '배치위치',
] as const;

export const PROMOTION_STANDARD_HEADER_LINE = PROMOTION_STANDARD_HEADERS.join(',');

export const SAMPLE_PROMOTION_TEMPLATE = `새학번,이름,학과,이전학번
20101,김서준,스마트소프트웨어과,10101
20102,이민서,스마트소프트웨어과,
30205,박지훈,바이오화학과,20205`;

const PROMOTION_HEADER_ALIASES = {
  newStudentId: [
    '새학번',
    '신규학번',
    '변경후학번',
    '진급학번',
    '학번',
    '학생번호',
    'newstudentid',
    'studentid',
  ],
  studentName: ['이름', '학생명', '성명', 'studentname', 'name'],
  department: ['학과', '과', '전공', '계열', 'department', 'dept', 'major'],
  prevStudentId: [
    '이전학번',
    '구학번',
    '기존학번',
    '변경전학번',
    '전학번',
    'oldstudentid',
    'prevstudentid',
    'previousstudentid',
  ],
  location: ['배치위치', '배치 위치', '위치', 'location'],
  grade: ['새학년', '학년', 'grade'],
  classNum: ['새반', '반', 'classnum', 'class'],
  studentNo: ['새번호', '번호', 'studentno'],
} as const;

type PromotionHeaderField = keyof typeof PROMOTION_HEADER_ALIASES;

const PROMOTION_HEADER_DISPLAY: { field: PromotionHeaderField; label: string }[] = [
  { field: 'newStudentId', label: '새학번' },
  { field: 'studentName', label: '이름' },
  { field: 'department', label: '학과' },
  { field: 'prevStudentId', label: '이전학번' },
  { field: 'location', label: '배치위치' },
  { field: 'grade', label: '학년' },
  { field: 'classNum', label: '반' },
  { field: 'studentNo', label: '번호' },
];

export type PromotionMatchMethod =
  | 'PREV_STUDENT_ID'
  | 'NAME_DEPT'
  | 'NAME_ONLY'
  | 'MANUAL';

export type PromotionRowStatus =
  | 'MATCHED'
  | 'AMBIGUOUS'
  | 'UNMATCHED'
  | 'EXCLUDED';

export interface PromotionParsedRow {
  rowKey: string;
  rowNumber: number;
  newStudentId: string;
  newGrade: number | null;
  newClassNum: number | null;
  newStudentNo: number | null;
  studentName: string;
  department: string;
  prevStudentId: string;
  rawLocation: string;
}

export interface PromotionMatchItem {
  row: PromotionParsedRow;
  status: PromotionRowStatus;
  matchMethod?: PromotionMatchMethod;
  matchedDevice?: DeviceRecord;
  candidates: DeviceRecord[];
  reason?: string;
}

export interface PromotionMatchReport {
  items: PromotionMatchItem[];
  detectedColumns: { field: string; header: string }[];
  parseErrors: string[];
  eligibleCount: number;
  excludedNonStudentCount: number;
}

function normalizeHeader(h: string): string {
  return h
    .normalize('NFC')
    .replace(/[\uFEFF\u200B-\u200D\u00A0\u3000\s]+/g, '')
    .toLowerCase();
}

function normalizeTextKey(val: unknown): string {
  return String(val ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
}

function normalizeStudentIdKey(val: unknown): string {
  const digits = String(val ?? '').replace(/\D/g, '');
  if (digits) return digits;
  return normalizeTextKey(val);
}

function parseIntOrNull(v: string): number | null {
  if (!v) return null;
  const digits = v.replace(/\D/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isInteger(n) && n > 0 ? n : null;
}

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

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function mapPromotionHeaders(
  rawHeaders: string[]
): Partial<Record<PromotionHeaderField, number>> {
  const normalizedHeaders = rawHeaders.map(normalizeHeader);
  const result: Partial<Record<PromotionHeaderField, number>> = {};

  (Object.keys(PROMOTION_HEADER_ALIASES) as PromotionHeaderField[]).forEach((field) => {
    const aliases = PROMOTION_HEADER_ALIASES[field];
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

export async function readPromotionFileAsText(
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
      const score = Object.keys(mapPromotionHeaders(rowCells)).length;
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

function getDeviceComparableStudentId(d: DeviceRecord): string {
  return String(d.studentId ?? '').trim() || getDisplayStudentId(d);
}

/**
 * 신학년도 진급 / 반편성 명렬표와 기존 교실(학생 배정) 기기를 매칭
 * - 교원 배정 / 교원 예비 / 학생 예비 기기는 매칭 대상에서 자동 제외
 * - 1순위: 이전학번 일치
 * - 2순위: 이름 + 과(department) 조합 일치 (과가 비어 있으면 이름 기준)
 * - 2명 이상 중복(동명이인) 시 AMBIGUOUS로 분류하여 관리자가 관리번호를 직접 선택/제외
 */
export function buildPromotionMatchReport(
  rawText: string,
  existingDevices: DeviceRecord[]
): PromotionMatchReport {
  const excludedNonStudentCount = existingDevices.filter(
    (d) => isTeacherCategoryDevice(d) || isStudentSpareDevice(d)
  ).length;

  const eligibleDevices = existingDevices.filter(
    (d) => !isTeacherCategoryDevice(d) && !isStudentSpareDevice(d)
  );

  const allRows = parseDelimitedTable(rawText).filter((r) =>
    r.some((cell) => cell.trim().length > 0)
  );

  if (allRows.length < 2) {
    return {
      items: [],
      detectedColumns: [],
      parseErrors: ['헤더 행과 최소 1개 이상의 학생 행이 필요합니다.'],
      eligibleCount: eligibleDevices.length,
      excludedNonStudentCount,
    };
  }

  // 첫 6행 내에서 헤더 자동 탐지
  let headerRowIdx = 0;
  let colMap = mapPromotionHeaders(allRows[0]);
  let bestScore = Object.keys(colMap).length;

  const scanEnd = Math.min(allRows.length - 1, 5);
  for (let r = 1; r <= scanEnd; r++) {
    const candidate = mapPromotionHeaders(allRows[r]);
    const score = Object.keys(candidate).length;
    if (score > bestScore && score >= 2) {
      bestScore = score;
      headerRowIdx = r;
      colMap = candidate;
    }
  }

  const hasNewSidSource =
    colMap.newStudentId !== undefined ||
    (colMap.grade !== undefined &&
      colMap.classNum !== undefined &&
      colMap.studentNo !== undefined);
  const hasMatchKeySource =
    colMap.studentName !== undefined || colMap.prevStudentId !== undefined;

  if (!hasNewSidSource) {
    return {
      items: [],
      detectedColumns: [],
      parseErrors: ['필수 컬럼 "새학번"(또는 "학번")이 헤더에 없습니다.'],
      eligibleCount: eligibleDevices.length,
      excludedNonStudentCount,
    };
  }

  if (!hasMatchKeySource) {
    return {
      items: [],
      detectedColumns: [],
      parseErrors: ['매칭을 위한 "이름" 또는 "이전학번" 컬럼이 헤더에 없습니다.'],
      eligibleCount: eligibleDevices.length,
      excludedNonStudentCount,
    };
  }

  const rawHeaderRow = allRows[headerRowIdx];
  const detectedColumns = PROMOTION_HEADER_DISPLAY.filter(
    ({ field }) => colMap[field] !== undefined
  ).map(({ field, label }) => ({
    field: label,
    header: rawHeaderRow[colMap[field] as number] || label,
  }));

  // 빠른 조회용 인덱스 (교실 학생 배정 기기만 포함)
  const byPrevSid = new Map<string, DeviceRecord[]>();
  const byName = new Map<string, DeviceRecord[]>();

  for (const d of eligibleDevices) {
    const sidKey = normalizeStudentIdKey(getDeviceComparableStudentId(d));
    if (sidKey) {
      const list = byPrevSid.get(sidKey);
      if (list) list.push(d);
      else byPrevSid.set(sidKey, [d]);
    }
    const nameKey = normalizeTextKey(d.studentName);
    if (nameKey) {
      const list = byName.get(nameKey);
      if (list) list.push(d);
      else byName.set(nameKey, [d]);
    }
  }

  const items: PromotionMatchItem[] = [];
  const parseErrors: string[] = [];

  for (let rowIdx = headerRowIdx + 1; rowIdx < allRows.length; rowIdx++) {
    const cols = allRows[rowIdx];
    const getVal = (field: PromotionHeaderField): string => {
      const i = colMap[field];
      return i !== undefined && i < cols.length ? cols[i].trim() : '';
    };

    const rawNewSid = getVal('newStudentId');
    const studentName = getVal('studentName');
    const department = getVal('department');
    const prevStudentId = getVal('prevStudentId');
    const rawLocation = getVal('location');
    const explicitGrade = parseIntOrNull(getVal('grade'));
    const explicitClassNum = parseIntOrNull(getVal('classNum'));
    const explicitStudentNo = parseIntOrNull(getVal('studentNo'));

    if (!rawNewSid && !studentName && !prevStudentId && !department) {
      continue;
    }

    const parsedNew = rawNewSid ? parseStudentId(rawNewSid) : null;
    const newGrade = parsedNew?.grade ?? explicitGrade ?? null;
    const newClassNum = parsedNew?.classNum ?? explicitClassNum ?? null;
    const newStudentNo = parsedNew?.studentNo ?? explicitStudentNo ?? null;

    const computedNewSid =
      parsedNew?.studentId ||
      rawNewSid ||
      (newGrade && newClassNum && newStudentNo
        ? `${newGrade}${String(newClassNum).padStart(2, '0')}${String(
            newStudentNo
          ).padStart(2, '0')}`
        : '');

    const row: PromotionParsedRow = {
      rowKey: `row-${rowIdx + 1}-${computedNewSid || studentName || 'x'}`,
      rowNumber: rowIdx + 1,
      newStudentId: computedNewSid,
      newGrade,
      newClassNum,
      newStudentNo,
      studentName,
      department,
      prevStudentId,
      rawLocation,
    };

    // 배치위치가 교원/예비로 명시된 행은 진급 매칭 대상에서 자동 제외
    if (rawLocation) {
      const normLoc = normalizeDeviceLocation(rawLocation);
      if (normLoc !== '교실') {
        items.push({
          row,
          status: 'EXCLUDED',
          candidates: [],
          reason: `배치위치(${normLoc}) 기기는 학생 진급 대상에서 자동 제외됩니다.`,
        });
        continue;
      }
    }

    if (!computedNewSid) {
      parseErrors.push(
        `${rowIdx + 1}행 (${studentName || prevStudentId || '미식별'}): 새학번이 비어 있어 제외되었습니다.`
      );
      items.push({
        row,
        status: 'EXCLUDED',
        candidates: [],
        reason: '새학번이 비어 있습니다.',
      });
      continue;
    }

    if (!newGrade || !newClassNum || !newStudentNo) {
      parseErrors.push(
        `${rowIdx + 1}행 (${computedNewSid} ${studentName}): 새학번에서 학년·반·번호(5자리 예: 20105)를 분리할 수 없어 제외되었습니다.`
      );
      items.push({
        row,
        status: 'EXCLUDED',
        candidates: [],
        reason: '5자리 새학번(학년·반·번호) 형식이 아닙니다.',
      });
      continue;
    }

    // 1순위: 이전학번이 있으면 이전학번으로 기존 교실 학생 기기 매칭
    if (prevStudentId) {
      const prevKey = normalizeStudentIdKey(prevStudentId);
      const prevMatches = prevKey ? byPrevSid.get(prevKey) ?? [] : [];

      if (prevMatches.length === 1) {
        items.push({
          row,
          status: 'MATCHED',
          matchMethod: 'PREV_STUDENT_ID',
          matchedDevice: prevMatches[0],
          candidates: prevMatches,
        });
      } else if (prevMatches.length > 1) {
        items.push({
          row,
          status: 'AMBIGUOUS',
          matchMethod: 'PREV_STUDENT_ID',
          candidates: prevMatches,
          reason: `이전학번(${prevStudentId})과 일치하는 기기가 ${prevMatches.length}대 있습니다. 연결할 관리번호를 선택하세요.`,
        });
      } else {
        items.push({
          row,
          status: 'UNMATCHED',
          candidates: [],
          reason: `이전학번(${prevStudentId})과 일치하는 기존 교실 학생 기기가 없습니다.`,
        });
      }
      continue;
    }

    // 2순위: 이전학번이 없으면 이름 + 과(department) 조합으로 매칭
    const nameKey = normalizeTextKey(studentName);
    if (!nameKey) {
      items.push({
        row,
        status: 'UNMATCHED',
        candidates: [],
        reason: '이전학번과 이름이 모두 비어 있어 매칭할 수 없습니다.',
      });
      continue;
    }

    const nameMatches = byName.get(nameKey) ?? [];
    if (nameMatches.length === 0) {
      items.push({
        row,
        status: 'UNMATCHED',
        candidates: [],
        reason: `이름 "${studentName}"과 일치하는 기존 교실 학생 기기가 없습니다.`,
      });
      continue;
    }

    const deptKey = normalizeTextKey(department);
    if (deptKey) {
      const exactDeptMatches = nameMatches.filter(
        (d) => normalizeTextKey(d.department) === deptKey
      );

      if (exactDeptMatches.length === 1) {
        items.push({
          row,
          status: 'MATCHED',
          matchMethod: 'NAME_DEPT',
          matchedDevice: exactDeptMatches[0],
          candidates: exactDeptMatches,
        });
        continue;
      }

      if (exactDeptMatches.length > 1) {
        items.push({
          row,
          status: 'AMBIGUOUS',
          matchMethod: 'NAME_DEPT',
          candidates: exactDeptMatches,
          reason: `동명이인(${studentName} · ${department}) ${exactDeptMatches.length}명이 겹칩니다. 연결할 기기(관리번호)를 선택하세요.`,
        });
        continue;
      }

      // 이름+과 정확 일치가 0건일 때: 기존 시트에 과가 비어 있는 동명 학생 확인
      const blankDeptMatches = nameMatches.filter(
        (d) => !normalizeTextKey(d.department)
      );
      if (blankDeptMatches.length === 1 && nameMatches.length === 1) {
        items.push({
          row,
          status: 'MATCHED',
          matchMethod: 'NAME_ONLY',
          matchedDevice: blankDeptMatches[0],
          candidates: blankDeptMatches,
          reason: '기존 기기의 과 정보가 비어 있어 이름으로 매칭되었습니다.',
        });
        continue;
      }

      // 이름은 같지만 과가 다르거나 여러 명인 경우: 안전하게 관리자 수동 선택으로 넘김
      items.push({
        row,
        status: 'AMBIGUOUS',
        matchMethod: 'NAME_ONLY',
        candidates: nameMatches,
        reason: `이름 "${studentName}"은 일치하지만 과(${department})가 일치하는 기기가 없습니다. 기존 기기를 직접 확인·선택하세요.`,
      });
      continue;
    }

    // 과 입력이 없는 경우 이름만으로 매칭
    if (nameMatches.length === 1) {
      items.push({
        row,
        status: 'MATCHED',
        matchMethod: 'NAME_ONLY',
        matchedDevice: nameMatches[0],
        candidates: nameMatches,
      });
    } else {
      items.push({
        row,
        status: 'AMBIGUOUS',
        matchMethod: 'NAME_ONLY',
        candidates: nameMatches,
        reason: `동명이인("${studentName}") ${nameMatches.length}명이 겹칩니다. 연결할 기기(관리번호)를 선택하세요.`,
      });
    }
  }

  return {
    items,
    detectedColumns,
    parseErrors,
    eligibleCount: eligibleDevices.length,
    excludedNonStudentCount,
  };
}

/**
 * 기존 기기의 IP, 시리얼번호, 기기종류, 구성품 체크, 비고 등은 그대로 유지하고
 * 학번·학년·반·번호·과(변경 시)·이메일(옵션 체크 시)만 안전하게 갱신
 */
export function buildPromotedDeviceRecord(
  existing: DeviceRecord,
  row: PromotionParsedRow,
  options: { updateEmail: boolean; emailDomain: string }
): DeviceRecord {
  const nextDepartment = row.department ? row.department : existing.department || '';
  const cleanDomain =
    (options.emailDomain || 'senedu.kr').trim().replace(/^@/, '') || 'senedu.kr';
  const nextEmail =
    options.updateEmail && row.newStudentId
      ? `${row.newStudentId}@${cleanDomain}`
      : existing.email || '';

  return {
    ...existing,
    components: { ...existing.components },
    studentId: row.newStudentId,
    grade: row.newGrade,
    classNum: row.newClassNum,
    studentNo: row.newStudentNo,
    department: nextDepartment,
    email: nextEmail,
  };
}

export function hasPromotionChanges(
  existing: DeviceRecord,
  updated: DeviceRecord
): boolean {
  const prevSid = String(existing.studentId ?? '').trim();
  const nextSid = String(updated.studentId ?? '').trim();
  if (prevSid !== nextSid) return true;
  if ((existing.grade ?? null) !== (updated.grade ?? null)) return true;
  if ((existing.classNum ?? null) !== (updated.classNum ?? null)) return true;
  if ((existing.studentNo ?? null) !== (updated.studentNo ?? null)) return true;
  if (String(existing.department ?? '').trim() !== String(updated.department ?? '').trim()) {
    return true;
  }
  if (String(existing.email ?? '').trim() !== String(updated.email ?? '').trim()) {
    return true;
  }
  return false;
}

export function formatCandidateOptionLabel(d: DeviceRecord): string {
  const sid = getDeviceComparableStudentId(d) || '학번없음';
  const name = d.studentName || '이름없음';
  const dept = d.department ? ` · ${d.department}` : '';
  const devLabel = isUnassignedDeviceId(d.deviceId) ? '미배정' : d.deviceId;
  const ip = d.ip ? ` · IP ${d.ip}` : '';
  return `${devLabel} — ${sid} ${name}${dept}${ip}`;
}
