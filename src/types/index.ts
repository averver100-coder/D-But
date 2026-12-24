export type UserRole = 'TEACHER' | 'TUTOR' | 'ADMIN';
export type UserStatus = 'ACTIVE' | 'SUSPENDED';

export interface UserRecord {
  name: string;
  role: UserRole;
  grade: number | null;
  classNum: number | null;
  pin?: string;
  hasPin?: boolean;
  resetRequestedAt?: string;
  status: UserStatus;
  updatedAt: string;
}

export interface AuthSession {
  name: string;
  role: UserRole;
  grade: number | null;
  classNum: number | null;
  token?: string;
}

export type DeviceLocation = '교실' | '교원 배정' | '학생 예비' | '교원 예비';
export type DeviceStatus = '정상' | '수리 대기' | '수리 중' | '고장/파손' | '분실' | '미배정';
export type DeviceType = '갤럭시탭' | '웨일북' | '아이패드' | '크롬북' | string;
export type EnrollmentStatus = '재학' | '전출' | '자퇴';

export interface StudentRecord {
  studentId: string; // 학번 (예: 10101)
  grade: number;
  classNum: number;
  studentNo: number;
  name: string;
  status: EnrollmentStatus;
  note: string;
  statusUpdatedAt: string;
}

export interface DeviceComponents {
  pen: boolean;
  case: boolean;
  charger: boolean;
  handedOut?: boolean;
}

export interface DeviceModelRecord {
  id: string; // 고유키 (예: MDL-2026-WB2)
  deviceType: DeviceType; // 기기 종류 (예: 태블릿, 노트북, 웨일북, 크롬북)
  brand: string; // 브랜드 (예: 갤럭시, 아이패드, 웨일북, LG그램)
  manufacturer: string; // 제조사 (예: 삼성전자, 애플, LG전자, 레노버)
  modelName: string; // 모델명 (예: Galaxy Tab S9 FE, Whalebook 2)
  purchaseYear: number | null; // 도입년도 (예: 2024, 2025, 2026)
  defaultComponents: string[]; // 기본 구성품 (예: ['S펜', '충전기', '키보드&케이스'])
  note: string; // 비고
}

export interface DeviceRecord {
  deviceId: string; // 관리번호
  serial: string; // 시리얼번호(S/N)
  modelId?: string; // 연결된 기기 모델 ID
  purchaseYear: number | null; // 도입연도 (예: 2024)
  deviceType: DeviceType; // 기기종류 (예: Galaxy Tab S10 FE, 태블릿, 웨일북)
  deviceModel?: string; // 기기종류/모델 별칭
  model?: string; // 모델 별칭
  brand?: string; // 브랜드
  manufacturer?: string; // 제조사
  modelName?: string; // 모델명
  location: DeviceLocation;
  grade: number | null;
  classNum: number | null;
  studentNo: number | null;
  studentId: string; // 학번
  studentName: string; // 학생명
  email?: string; // 학생 이메일 주소 (선택)
  enrollmentStatus: EnrollmentStatus | 'O' | 'X' | string; // 재학여부 (O/X 또는 재학/전출/자퇴)
  ip: string; // 무선 IP주소
  status: DeviceStatus;
  components: DeviceComponents;
  department?: string; // 학과 (과)
  note: string;
}

export type ChargerStatus = '정상' | '일부불량' | '점검필요';
export type ChargerAssetStatus = '정상' | '일부불량' | '점검필요' | '수리중' | '미사용';
export type ChargerLocation = '교실' | '보관' | '수리' | string;

export interface ChargerRecord {
  chargerId: string; // 관리번호 (예: CHG-2026-01)
  purchaseYear: number | null; // 도입연도 (예: 2023, 2024, 2026)
  chargerType: string; // (레거시 호환용 선택 항목)
  manufacturer: string; // 제조사 (예: 등대씨앤씨, 앱코)
  modelName: string; // 모델명 (예: S16-30PODG-U, PB4-S32W_D)
  serial?: string; // 시리얼번호 (예: 1, 4523, 2112)
  capacity: number; // 수납/충전 가능 대수 (예: 30, 32)
  location: ChargerLocation; // '교실' 또는 부서·특별실 명칭 (예: '교육정보부', 'IOT 동아리실')
  grade: number | null; // 배치 학년 (교실일 때)
  classNum: number | null; // 배치 반 (교실일 때)
  status: ChargerAssetStatus; // 상태 (정상 / 일부불량 / 점검필요 / 수리중 / 미사용)
  note: string; // 비고 (층수, 포트 불량 위치, 열쇠 보관 등)
}

export interface InspectionRecord {
  inspectedAt: string;
  grade: number;
  classNum: number;
  deviceId: string;
  inspector: string;
  chargerStatus: ChargerStatus;
  deviceStatus: DeviceStatus;
  memo: string;
}

export type IssueStatus = '접수' | '수리중' | '완료';

export interface IssueRecord {
  id: string;
  reportedAt: string;
  deviceId: string;
  symptom: string;
  status: IssueStatus;
  action: string;
  updatedAt: string;
}

export interface AuditLogRecord {
  timestamp: string;
  actor: string;
  role: UserRole;
  action: string;
  detail: string;
}

export type DistributionMode = 'ALL' | 'FRESHMAN_ONLY' | 'SELECTED_CLASSES';

export interface ClassSettingRecord {
  key: string; // e.g. '1-1'
  grade: number;
  classNum: number;
  hasClassroomPc: boolean; // 교실 PC 유무
  isTargetClass: boolean; // 디벗 배부 대상 여부
  note: string;
}

export interface RolePermissionFlags {
  viewAllClasses: boolean;
  checkStatusAndComponents: boolean;
  editDeviceInfo: boolean;
  exportData: boolean;
}

export interface RolePermissionsConfig {
  TEACHER: RolePermissionFlags;
  TUTOR: RolePermissionFlags;
}

export type BackupType = 'AUTO' | 'MANUAL';

export interface BackupRecord {
  id: string;
  fileName: string;
  fileId: string;
  url?: string;
  size?: number;
  type: BackupType;
  createdAt: string;
  actor: string;
}

export interface ConfigMap {
  dataVersion: string;
  BACKUP_FOLDER_ID: string;
  LAST_MANUAL_BACKUP_AT: string;
  autoBackupEnabled?: string;
  lastAutoBackupAt?: string;
  autoBackupTodayCount?: string;
  autoBackupTodayDate?: string;
  LAST_AUTO_BACKUP_AT?: string;
  AUTO_BACKUP_DAILY_DATE?: string;
  AUTO_BACKUP_DAILY_COUNT?: string;
  backupHistory?: string;
  COMMON_WIFI_ID: string;
  COMMON_WIFI_PW: string;
  STUDENT_EMAIL_DOMAIN?: string;
  DISTRIBUTION_MODE: DistributionMode;
  rolePermissions?: string;
  [key: string]: string | undefined;
}

export interface HubSummary {
  totalDevices: number;
  inspectedCount: number;
  openIssues: number;
  ipWarnings: number;
  dataVersion: string;
}

export interface AppDataSnapshot {
  users: UserRecord[];
  students: StudentRecord[];
  deviceModels: DeviceModelRecord[];
  chargers: ChargerRecord[];
  classSettings: ClassSettingRecord[];
  devices: DeviceRecord[];
  inspections: InspectionRecord[];
  issues: IssueRecord[];
  auditLogs: AuditLogRecord[];
  config: ConfigMap;
  dataVersion: string;
}

export type IpAnomalyType = 'DUPLICATE' | 'MISSING' | 'INVALID_FORMAT';

export interface IpAnomaly {
  type: IpAnomalyType;
  label: string;
  detail: string;
}

export interface ClassSummary {
  key: string;
  grade: number;
  classNum: number;
  teacherName: string;
  isTargetClass: boolean;
  hasClassroomPc: boolean;
  classNote: string;
  devices: DeviceRecord[];
  totalCount: number;
  inspectedCount: number;
  lastInspectedAt: string | null;
  chargerStatus: ChargerStatus | '미점검';
  openIssues: IssueRecord[];
  ipWarningDevices: { device: DeviceRecord; anomalies: IpAnomaly[] }[];
  faultyDevices: DeviceRecord[];
  hasException: boolean;
  severityScore: number;
}

export type ActiveTab =
  | 'dashboard'
  | 'my-class'
  | 'inspection'
  | 'issues'
  | 'devices'
  | 'admin';

export interface CsvDiffItem {
  kind: 'ADDED' | 'MODIFIED' | 'MISSING';
  deviceId: string;
  incoming?: DeviceRecord;
  existing?: DeviceRecord;
  changedFields?: { field: string; before: string; after: string }[];
}

export interface CsvDiffReport {
  added: CsvDiffItem[];
  modified: CsvDiffItem[];
  missing: CsvDiffItem[];
  unchangedCount: number;
  parseErrors: string[];
  unassignedCount?: number;
  detectedColumns?: { field: string; header: string }[];
}
