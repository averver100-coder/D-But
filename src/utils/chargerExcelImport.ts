import * as XLSX from 'xlsx';
import { ChargerAssetStatus, ChargerRecord } from '../types';

export type ChargerColumnField =
  | 'chargerId'
  | 'purchaseYear'
  | 'modelName'
  | 'serial'
  | 'manufacturer'
  | 'capacity'
  | 'placement'
  | 'grade'
  | 'classNum'
  | 'status'
  | 'note'
  | 'chargerType';

export interface DetectedColumnMapping {
  field: ChargerColumnField;
  columnLetter: string;
  headerText: string;
}

export interface ParsedChargerImportResult {
  sheetName: string;
  detectedColumns: DetectedColumnMapping[];
  items: ChargerRecord[];
  addedCount: number;
  updatedCount: number;
  skippedEmptyRows: number;
}

const VALID_STATUSES: ChargerAssetStatus[] = [
  '정상',
  '점검필요',
  '수리중',
  '일부불량',
  '미사용',
];

const HEADER_ALIASES: Record<ChargerColumnField, string[]> = {
  chargerId: ['관리번호', 'chargerid', '자산번호', 'assetid', 'id'],
  purchaseYear: ['연도', '년도', '도입연도', '도입년도', '구입연도', 'purchaseyear', 'year'],
  modelName: ['모델명', '모델', '제품명', 'modelname', 'model'],
  serial: [
    '시리얼번호',
    '시리얼넘버',
    '시리얼',
    '일련번호',
    '제조번호',
    's/n',
    'sn',
    'serial',
    'serialno',
    'serialnumber',
  ],
  manufacturer: ['제조사', '제조업체', '제조회사', '브랜드', 'manufacturer', 'maker'],
  capacity: [
    '수납가능대수',
    '수납대수',
    '충전가능대수',
    '수용대수',
    '용량',
    '대수',
    '수량',
    'capacity',
  ],
  placement: [
    '학년/반',
    '학년반',
    '배치학급',
    '배치위치',
    '설치위치',
    '설치장소',
    '위치',
    '장소',
    '교실',
    'location',
  ],
  grade: ['학년', 'grade'],
  classNum: ['반', 'classnum', 'class'],
  status: ['상태', 'status'],
  note: ['비고', '메모', '특이사항', '층수', 'note'],
  chargerType: ['종류', '충전함종류', 'chargertype', 'type'],
};

const FIELD_ORDER: ChargerColumnField[] = [
  'chargerId',
  'purchaseYear',
  'modelName',
  'serial',
  'manufacturer',
  'capacity',
  'placement',
  'grade',
  'classNum',
  'status',
  'note',
  'chargerType',
];

function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\uFEFF\u00A0\u200B]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[()[\]:：·•]/g, '');
}

function matchHeaderField(raw: unknown): ChargerColumnField | null {
  const norm = normalizeHeader(raw);
  if (!norm) return null;

  // 1) Exact match against explicit aliases first (prevents any cross-column drift)
  for (const field of FIELD_ORDER) {
    if (HEADER_ALIASES[field].some((alias) => norm === alias)) {
      return field;
    }
  }

  // 2) Strict partial fallback (ordered carefully so 시리얼/일련번호 never collides with 모델/관리번호)
  if (norm.includes('관리번호') || norm.includes('chargerid') || norm.includes('자산번호')) {
    return 'chargerId';
  }
  if (norm.includes('시리얼') || norm.includes('일련번호') || norm.includes('제조번호') || norm.includes('serial') || norm.includes('s/n')) {
    return 'serial';
  }
  if (norm.includes('모델명') || norm === '모델' || norm.includes('modelname')) {
    return 'modelName';
  }
  if (norm.includes('연도') || norm.includes('년도')) {
    return 'purchaseYear';
  }
  if (norm.includes('제조사') || norm.includes('제조업체') || norm.includes('manufacturer')) {
    return 'manufacturer';
  }
  if (norm.includes('수납') || norm.includes('충전가능') || norm.includes('용량')) {
    return 'capacity';
  }
  if (norm.includes('학년/반') || norm.includes('학년반') || norm.includes('배치위치') || norm.includes('설치위치') || norm.includes('위치')) {
    return 'placement';
  }
  if (norm.includes('상태')) return 'status';
  if (norm.includes('비고') || norm.includes('메모') || norm.includes('특이사항')) return 'note';
  if (norm.includes('충전함종류') || norm === '종류') return 'chargerType';
  return null;
}

export function parsePurchaseYear(raw: unknown): number | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const match = s.match(/(19|20)\d{2}/);
  if (match) return Number(match[0]);
  const num = Number(s.replace(/[^\d]/g, ''));
  if (Number.isInteger(num) && num >= 2010 && num <= 2050) return num;
  return null;
}

function parseCapacity(raw: unknown): number {
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  const num = Number(s.replace(/[^\d]/g, ''));
  return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
}

export function parseChargerPlacement(
  rawPlacement: unknown,
  rawGrade?: unknown,
  rawClassNum?: unknown
): { location: string; grade: number | null; classNum: number | null } {
  const text = String(rawPlacement ?? '').trim();

  if (text) {
    // 예: "3학년 9반", "3학년9반", "1학년 1반"
    const korMatch = text.match(/(\d+)\s*학년\s*(\d+)\s*반/);
    if (korMatch) {
      const g = Number(korMatch[1]);
      const c = Number(korMatch[2]);
      if (g >= 1 && g <= 6 && c >= 1 && c <= 30) {
        return { location: '교실', grade: g, classNum: c };
      }
    }

    // 예: "3-9", "1-12", "2-3반"
    const dashMatch = text.match(/^([1-6])\s*[-]\s*(\d{1,2})\s*반?$/);
    if (dashMatch) {
      const g = Number(dashMatch[1]);
      const c = Number(dashMatch[2]);
      if (g >= 1 && g <= 6 && c >= 1 && c <= 30) {
        return { location: '교실', grade: g, classNum: c };
      }
    }

    if (text === '교실') {
      const g = Number(String(rawGrade ?? '').replace(/[^\d]/g, ''));
      const c = Number(String(rawClassNum ?? '').replace(/[^\d]/g, ''));
      if (g >= 1 && g <= 6 && c >= 1 && c <= 30) {
        return { location: '교실', grade: g, classNum: c };
      }
    }

    // 부서·특별실/기타 명칭 그대로 location에 저장 (예: 교육정보부, IOT 동아리실, 창고)
    return { location: text, grade: null, classNum: null };
  }

  const g = Number(String(rawGrade ?? '').replace(/[^\d]/g, ''));
  const c = Number(String(rawClassNum ?? '').replace(/[^\d]/g, ''));
  if (g >= 1 && g <= 6 && c >= 1 && c <= 30) {
    return { location: '교실', grade: g, classNum: c };
  }

  return { location: '미지정', grade: null, classNum: null };
}

function parseChargerStatus(raw: unknown): ChargerAssetStatus {
  const s = String(raw ?? '').trim();
  if ((VALID_STATUSES as string[]).includes(s)) {
    return s as ChargerAssetStatus;
  }
  if (s.includes('불량')) return '일부불량';
  if (s.includes('점검')) return '점검필요';
  if (s.includes('수리')) return '수리중';
  if (s.includes('미사용') || s.includes('폐기') || s.includes('유휴')) return '미사용';
  return '정상';
}

function pickPreferredSheetName(sheetNames: string[]): string {
  return (
    sheetNames.find((n) => n.includes('디벗') && n.includes('보관함')) ||
    sheetNames.find((n) => n.includes('보관함')) ||
    sheetNames.find((n) => n.includes('충전함')) ||
    sheetNames[0]
  );
}

/**
 * Reads a worksheet cell strictly by absolute (row, col) coordinates so merged/blank cells
 * never shift adjacent columns, and preserves formatted strings (e.g. "0001") verbatim.
 */
function readSheetCellText(sheet: XLSX.WorkSheet, r: number, c: number): string {
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[addr] as XLSX.CellObject | undefined;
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

export async function parseChargerSpreadsheet(
  file: File,
  existingChargers: ChargerRecord[]
): Promise<ParsedChargerImportResult> {
  const buffer = await file.arrayBuffer();
  const isCsv = /\.csv$/i.test(file.name);

  // CSV는 UTF-8 문자열로 직접 디코딩해 한글 헤더 깨짐 및 '0001' 앞자리 0 손실을 방지
  const workbook = isCsv
    ? XLSX.read(new TextDecoder('utf-8').decode(buffer), {
        type: 'string',
        raw: true,
      })
    : XLSX.read(buffer, { type: 'array' });

  if (!workbook.SheetNames.length) {
    throw new Error('파일에 시트가 없습니다.');
  }

  const sheetName = pickPreferredSheetName(workbook.SheetNames);
  const sheet = workbook.Sheets[sheetName];
  if (!sheet || !sheet['!ref']) {
    throw new Error('선택한 파일에 데이터가 없습니다.');
  }

  const range = XLSX.utils.decode_range(sheet['!ref']);

  // Locate header row strictly by absolute row/col coordinates (within first 10 rows)
  let headerRowIdx = -1;
  let colMap: Partial<Record<ChargerColumnField, number>> = {};
  let bestScore = 0;

  const headerSearchEnd = Math.min(range.e.r, range.s.r + 9);
  for (let r = range.s.r; r <= headerSearchEnd; r++) {
    const candidateMap: Partial<Record<ChargerColumnField, number>> = {};
    let score = 0;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const text = readSheetCellText(sheet, r, c);
      if (!text) continue;
      const field = matchHeaderField(text);
      if (field && candidateMap[field] === undefined) {
        candidateMap[field] = c;
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = r;
      colMap = candidateMap;
    }
  }

  if (headerRowIdx < 0 || bestScore < 2) {
    throw new Error(
      '헤더 행을 찾지 못했습니다. (관리번호, 연도, 모델명, 시리얼번호, 제조사, 수납 가능 대수, 학년/반, 비고)'
    );
  }

  const detectedColumns: DetectedColumnMapping[] = FIELD_ORDER.filter(
    (field) => colMap[field] !== undefined
  ).map((field) => {
    const colIdx = colMap[field] as number;
    return {
      field,
      columnLetter: XLSX.utils.encode_col(colIdx),
      headerText: readSheetCellText(sheet, headerRowIdx, colIdx),
    };
  });

  const existingIds = new Set(existingChargers.map((c) => c.chargerId.trim()));
  const seenInFile = new Set<string>();
  const autoSeqByYear = new Map<string, number>();

  const nextAutoId = (year: number | null): string => {
    const yearKey = year ? String(year) : 'ETC';
    const prefix = `CHG-${yearKey}-`;
    let seq = autoSeqByYear.get(yearKey) ?? 1;
    let candidate = `${prefix}${String(seq).padStart(2, '0')}`;
    while (existingIds.has(candidate) || seenInFile.has(candidate)) {
      seq += 1;
      candidate = `${prefix}${String(seq).padStart(2, '0')}`;
    }
    autoSeqByYear.set(yearKey, seq + 1);
    return candidate;
  };

  const getCellByField = (r: number, field: ChargerColumnField): string => {
    const colIdx = colMap[field];
    if (colIdx === undefined) return '';
    return readSheetCellText(sheet, r, colIdx);
  };

  const items: ChargerRecord[] = [];
  let skippedEmptyRows = 0;
  let addedCount = 0;
  let updatedCount = 0;

  for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
    let hasAnyValue = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      if (readSheetCellText(sheet, r, c) !== '') {
        hasAnyValue = true;
        break;
      }
    }
    if (!hasAnyValue) {
      skippedEmptyRows += 1;
      continue;
    }

    const rawId = getCellByField(r, 'chargerId');
    const purchaseYear = parsePurchaseYear(getCellByField(r, 'purchaseYear'));
    const modelName = getCellByField(r, 'modelName');
    const serial = getCellByField(r, 'serial');
    const manufacturer = getCellByField(r, 'manufacturer');
    const capacity = parseCapacity(getCellByField(r, 'capacity'));
    const placementRaw = getCellByField(r, 'placement');
    const gradeRaw = getCellByField(r, 'grade');
    const classNumRaw = getCellByField(r, 'classNum');
    const status = parseChargerStatus(getCellByField(r, 'status'));
    const note = getCellByField(r, 'note');
    const chargerType = getCellByField(r, 'chargerType');

    // Skip rows that look like subtotal/footer lines with no meaningful asset fields
    if (!rawId && !modelName && !serial && !manufacturer && !placementRaw) {
      skippedEmptyRows += 1;
      continue;
    }

    const chargerId = rawId || nextAutoId(purchaseYear);
    const placement = parseChargerPlacement(placementRaw, gradeRaw, classNumRaw);

    if (seenInFile.has(chargerId)) {
      const existingPreviewIdx = items.findIndex((it) => it.chargerId === chargerId);
      if (existingPreviewIdx >= 0) {
        items.splice(existingPreviewIdx, 1);
      }
    } else {
      seenInFile.add(chargerId);
      if (existingIds.has(chargerId)) {
        updatedCount += 1;
      } else {
        addedCount += 1;
      }
    }

    items.push({
      chargerId,
      purchaseYear,
      chargerType,
      manufacturer,
      modelName,
      serial, // 앞자리 0 유지되도록 순수 문자열 그대로 저장 (예: "0001", "4536")
      capacity: capacity || 30,
      location: placement.location,
      grade: placement.grade,
      classNum: placement.classNum,
      status,
      note,
    });
  }

  if (items.length === 0) {
    throw new Error('등록할 유효한 충전함 데이터가 없습니다.');
  }

  return {
    sheetName,
    detectedColumns,
    items,
    addedCount,
    updatedCount,
    skippedEmptyRows,
  };
}

export function downloadChargerTemplateExcel(): string {
  const headers = [
    '관리번호',
    '연도',
    '모델명',
    '시리얼번호',
    '제조사',
    '수납 가능 대수',
    '학년/반',
    '비고',
  ];
  const samples = [
    ['CHG-2025-02', '2025년도', 'PB4-S32W_D', '4536', '앱코', '32', '1학년 1반', '4층'],
    ['CHG-2026-01', '2026년도', 'S16-30PODG-U', '0001', '등대씨앤씨', '30', '교육정보부', ''],
    ['CHG-2024-01', '2024년도', 'PB4-S32W', '2112', '앱코', '32', 'IOT 동아리실', ''],
  ];

  const aoa = [headers, ...samples];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
        cell.z = '@';
      }
    }
  }
  ws['!cols'] = [
    { wch: 16 },
    { wch: 12 },
    { wch: 18 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '연도별 디벗 보관함');
  const filename = '충전함_일괄등록_양식.xlsx';
  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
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

function getKstCompactDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  return `${year}${month}${day}`;
}

export function formatKstPrintDateTime(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')} (KST)`;
}

export function downloadChargersExcel(chargers: ChargerRecord[]): string {
  const headers = [
    '관리번호',
    '연도',
    '모델명',
    '시리얼번호',
    '제조사',
    '수납 가능 대수',
    '학년/반',
    '상태',
    '비고',
  ];

  const rows = chargers.map((c) => {
    const isClassroom =
      c.location === '교실' && c.grade != null && c.classNum != null;
    const placement = isClassroom
      ? `${c.grade}학년 ${c.classNum}반`
      : String(c.location || '');
    return [
      String(c.chargerId || ''),
      c.purchaseYear ? `${c.purchaseYear}년도` : '',
      String(c.modelName || ''),
      String(c.serial || ''),
      String(c.manufacturer || ''),
      c.capacity ? String(c.capacity) : '',
      placement,
      String(c.status || '정상'),
      String(c.note || ''),
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell) {
        cell.t = 's';
        cell.v = cell.v == null ? '' : String(cell.v);
        cell.z = '@';
      } else {
        ws[addr] = { t: 's', v: '', z: '@' };
      }
    }
  }
  ws['!cols'] = [
    { wch: 15 }, // 관리번호
    { wch: 12 }, // 연도
    { wch: 18 }, // 모델명
    { wch: 14 }, // 시리얼번호
    { wch: 14 }, // 제조사
    { wch: 14 }, // 수납 가능 대수
    { wch: 16 }, // 학년/반
    { wch: 11 }, // 상태
    { wch: 24 }, // 비고
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '연도별 디벗 보관함');
  const filename = `디벗On_충전함현황_${getKstCompactDate()}.xlsx`;
  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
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
