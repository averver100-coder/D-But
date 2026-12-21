import * as XLSX from 'xlsx';
import { DeviceRecord } from '../types';
import { compareByStudentIdName, getDisplayStudentId } from './gradeClassSort';

const EXCEL_HEADERS = [
  '학번',
  '이름',
  'IP',
  '관리번호',
  '시리얼번호',
  '재학여부',
  '기기종류',
  '비고',
] as const;

const COLUMN_WIDTHS = [
  { wch: 10 }, // 학번
  { wch: 12 }, // 이름
  { wch: 18 }, // IP
  { wch: 20 }, // 관리번호
  { wch: 20 }, // 시리얼번호
  { wch: 10 }, // 재학여부
  { wch: 22 }, // 기기종류
  { wch: 28 }, // 비고
];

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

function getDeviceModelText(d: DeviceRecord): string {
  const raw = d as DeviceRecord & Record<string, unknown>;
  const val =
    d.deviceModel ||
    d.deviceType ||
    d.model ||
    d.modelName ||
    (typeof raw['기기종류'] === 'string' ? raw['기기종류'] : '') ||
    '';
  return String(val).trim();
}

export function downloadDevicesExcel(
  devices: DeviceRecord[],
  scopeLabel = '전체',
  preserveOrder = false
): string {
  const sorted = preserveOrder ? [...devices] : [...devices].sort(compareByStudentIdName);

  const aoa: string[][] = [
    [...EXCEL_HEADERS],
    ...sorted.map((d) => [
      String(getDisplayStudentId(d) || ''),
      String(d.studentName || ''),
      String(d.ip || ''),
      String(d.deviceId || ''),
      String(d.serial || ''),
      String(d.enrollmentStatus || ''),
      getDeviceModelText(d),
      String(d.note || ''),
    ]),
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);

  // 모든 셀을 명시적 텍스트 서식(t: 's', z: '@')으로 지정해 학번/IP 앞뒤 0 및 문자열 손실 방지
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = worksheet[addr];
      if (cell) {
        cell.t = 's';
        cell.v = cell.v == null ? '' : String(cell.v);
        cell.z = '@';
      } else {
        worksheet[addr] = { t: 's', v: '', z: '@' };
      }
    }
  }

  worksheet['!cols'] = COLUMN_WIDTHS;

  const workbook = XLSX.utils.book_new();
  const safeScope = scopeLabel.trim() || '전체';
  const sheetName = `기기목록_${safeScope}`.slice(0, 31);
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

  const filename = `디벗On_기기목록_${safeScope}_${getKstCompactDate()}.xlsx`;
  const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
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
