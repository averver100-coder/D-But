import * as XLSX from 'xlsx';
import { ChargerAssetStatus, ChargerRecord } from '../types';

export interface ParsedChargerImportResult {
  sheetName: string;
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

type ColumnField =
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

const HEADER_ALIASES: Record<ColumnField, string[]> = {
  chargerId: ['관리번호', 'chargerid', '자산번호', '번호', 'id'],
  purchaseYear: ['연도', '도입연도', '도입년도', '구입연도', 'purchaseyear', 'year'],
  modelName: ['모델명', '모델', 'modelname', 'model'],
  serial: ['시리얼번호', '시리얼', '일련번호', 's/n', 'sn', 'serial', 'serialnumber'],
  manufacturer: ['제조사', '제조업체', '브랜드', 'manufacturer', 'maker'],
  capacity: ['수납가능대수', '수납대수', '충전가능대수', '수용대수', '용량', '대수', '수량', 'capacity'],
  placement: ['학년/반', '학년반', '배치학급', '배치위치', '설치위치', '위치', '장소', '교실', 'location'],
  grade: ['학년', 'grade'],
  classNum: ['반', 'classnum', 'class'],
  status: ['상태', 'status'],
  note: ['비고', '메모', '특이사항', '층수', 'note'],
  chargerType: ['종류', '충전함종류', 'chargertype', 'type'],
};

function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[()[\]]/g, '');
}

function matchHeaderField(raw: unknown): ColumnField | null {
  const norm = normalizeHeader(raw);
  if (!norm) return null;
  for (const [field, aliases] of Object.entries(HEADER_ALIASES) as [ColumnField, string[]][]) {
    if (aliases.some((alias) => norm === alias)) {
      return field;
    }
  }
  // Soft partial fallback for longer Korean headers (e.g. "수납 가능 대수(대)")
  if (norm.includes('관리번호') || norm.includes('chargerid')) return 'chargerId';
  if (norm.includes('연도') || norm.includes('년도')) return 'purchaseYear';
  if (norm.includes('시리얼') || norm.includes('일련번호')) return 'serial';
  if (norm.includes('모델')) return 'modelName';
  if (norm.includes('제조사') || norm.includes('업체')) return 'manufacturer';
  if (norm.includes('수납') || norm.includes('용량') || norm.includes('대수')) return 'capacity';
  if (norm.includes('학년/반') || norm.includes('학년반') || norm.includes('위치') || norm.includes('장소')) {
    return 'placement';
  }
  if (norm.includes('상태')) return 'status';
  if (norm.includes('비고') || norm.includes('메모')) return 'note';
  if (norm.includes('종류')) return 'chargerType';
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
    // 예: "3학년 9반", "3학년9반", "1학년 2반"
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

    // "교실" 텍스트 단독 + 별도 학년/반 컬럼이 있는 경우
    if (text === '교실') {
      const g = Number(String(rawGrade ?? '').replace(/[^\d]/g, ''));
      const c = Number(String(rawClassNum ?? '').replace(/[^\d]/g, ''));
      if (g >= 1 && g <= 6 && c >= 1 && c <= 30) {
        return { location: '교실', grade: g, classNum: c };
      }
    }

    // 그 외는 부서·특별실/기타 명칭 그대로 location에 저장 (예: 교육정보부, IOT 동아리실, 창고)
    return { location: text, grade: null, classNum: null };
  }

  // 학년/반 컬럼이 별도로 채워진 경우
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

export async function parseChargerSpreadsheet(
  file: File,
  existingChargers: ChargerRecord[]
): Promise<ParsedChargerImportResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  if (!workbook.SheetNames.length) {
    throw new Error('파일에 시트가 없습니다.');
  }

  const sheetName = pickPreferredSheetName(workbook.SheetNames);
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
  });

  if (rows.length === 0) {
    throw new Error('선택한 파일에 데이터가 없습니다.');
  }

  // Locate header row within the first 8 rows (in case of title rows above header)
  let headerRowIdx = -1;
  let colMap: Partial<Record<ColumnField, number>> = {};
  let bestScore = 0;

  const searchLimit = Math.min(rows.length, 8);
  for (let r = 0; r < searchLimit; r++) {
    const candidateMap: Partial<Record<ColumnField, number>> = {};
    let score = 0;
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      const field = matchHeaderField(row[c]);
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

  const getCell = (row: unknown[], field: ColumnField): string => {
    const idx = colMap[field];
    if (idx === undefined) return '';
    return String(row[idx] ?? '').trim();
  };

  const items: ChargerRecord[] = [];
  let skippedEmptyRows = 0;
  let addedCount = 0;
  let updatedCount = 0;

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const hasAnyValue = row.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyValue) {
      skippedEmptyRows += 1;
      continue;
    }

    const rawId = getCell(row, 'chargerId');
    const purchaseYear = parsePurchaseYear(getCell(row, 'purchaseYear'));
    const modelName = getCell(row, 'modelName');
    const serial = getCell(row, 'serial');
    const manufacturer = getCell(row, 'manufacturer');
    const capacity = parseCapacity(getCell(row, 'capacity'));
    const placementRaw = getCell(row, 'placement');
    const gradeRaw = getCell(row, 'grade');
    const classNumRaw = getCell(row, 'classNum');
    const status = parseChargerStatus(getCell(row, 'status'));
    const note = getCell(row, 'note');
    const chargerType = getCell(row, 'chargerType');

    // Skip rows that look like subtotal/footer lines with no meaningful asset fields
    if (!rawId && !modelName && !serial && !manufacturer && !placementRaw) {
      skippedEmptyRows += 1;
      continue;
    }

    const chargerId = rawId || nextAutoId(purchaseYear);
    const placement = parseChargerPlacement(placementRaw, gradeRaw, classNumRaw);

    if (seenInFile.has(chargerId)) {
      // Later duplicate row overwrites earlier one in preview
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
      serial,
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
    ['CHG-2026-01', '2026년도', 'S16-30PODG-U', '1', '등대씨앤씨', '30', '3학년 9반', '4층'],
    ['CHG-2025-01', '2025년도', 'PB4-S32W_D', '4523', '앱코', '32', '교육정보부', ''],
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
