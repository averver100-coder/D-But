import * as XLSX from 'xlsx';
import { DeviceRecord } from '../types';
import {
  compareByStudentIdName,
  getDisplayStudentId,
  isUnassignedDeviceId,
} from './gradeClassSort';
import { normalizeEnrollmentStatus } from './deviceStatusLocation';

const EXCEL_HEADERS = [
  '학번',
  '이름',
  '이메일',
  'IP',
  '관리번호',
  '시리얼번호',
  '재학여부',
  '기기종류',
  '과',
  '비고',
] as const;

const COLUMN_WIDTHS = [
  { wch: 10 }, // 학번
  { wch: 12 }, // 이름
  { wch: 24 }, // 이메일
  { wch: 18 }, // IP
  { wch: 20 }, // 관리번호
  { wch: 20 }, // 시리얼번호
  { wch: 10 }, // 재학여부
  { wch: 22 }, // 기기종류
  { wch: 16 }, // 과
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
  const candidates = [d.deviceType, d.modelName];
  for (const candidate of candidates) {
    const text = String(candidate ?? '').trim();
    if (text && !/^(19|20)\d{2}$/.test(text)) {
      return text;
    }
  }
  return '';
}

export function downloadDevicesExcel(
  devices: DeviceRecord[],
  scopeLabel = '전체',
  preserveOrder = false
): string {
  const sorted = preserveOrder ? [...devices] : [...devices].sort(compareByStudentIdName);

  const aoa: string[][] = [
    [...EXCEL_HEADERS],
    ...sorted.map((d) => {
      const sid = getDisplayStudentId(d) || '';
      const exportDeviceId =
        isUnassignedDeviceId(d.deviceId) && sid ? '' : String(d.deviceId || '');
      return [
        String(sid),
        String(d.studentName || ''),
        String(d.email || ''),
        String(d.ip || ''),
        exportDeviceId,
        String(d.serial || ''),
        normalizeEnrollmentStatus(d.enrollmentStatus),
        getDeviceModelText(d),
        String(d.department || ''),
        String(d.note || ''),
      ];
    }),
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
