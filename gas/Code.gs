/**
 * 디벗On v2 (dibeot.srider.kr) — 상일미디어고등학교 스마트기기·무선IP 통합 관리 백엔드
 * Google Apps Script (GAS) + Google Sheets DB
 *
 * 필수 방어 로직:
 * 1. initSheets(): 6개 탭 자동 생성 (Users, Devices, Inspections, Issues, AuditLogs, Config)
 * 2. 모든 쓰기(doPost)에 LockService.getScriptLock().tryLock(15000) 적용 + try/finally 락 해제 보장
 * 3. 상태 변경 성공 시 Config.dataVersion 자동 갱신
 * 4. AuditLogs는 프론트 별도 호출 없이 doPost 내부에서 서버 강제 기록
 * 5. 백업: Config.BACKUP_FOLDER_ID 직접 참조 + 중복 트리거 삭제 후 재생성 + 수동 백업 1시간 쿨다운
 * 6. 관제센터(hub.srider.kr) 연동용 경량 엔드포인트 (?action=summary)
 */

const SHEET_SCHEMAS = {
  Users: ['name', 'role', 'grade', 'classNum', 'pin', 'status', 'updatedAt', 'resetRequestedAt'],
  Students: ['studentId', 'grade', 'classNum', 'studentNo', 'name', 'status', 'note', 'statusUpdatedAt'],
  DeviceModels: [
    'id',
    'deviceType',
    'brand',
    'manufacturer',
    'modelName',
    'purchaseYear',
    'defaultComponents',
    'note',
  ],
  Chargers: [
    'chargerId',
    'purchaseYear',
    'chargerType',
    'manufacturer',
    'modelName',
    'serial',
    'capacity',
    'location',
    'grade',
    'classNum',
    'status',
    'note',
  ],
  ClassSettings: ['key', 'grade', 'classNum', 'hasClassroomPc', 'isTargetClass', 'note'],
  Devices: [
    'deviceId',
    'serial',
    'modelId',
    'deviceType',
    'purchaseYear',
    'location',
    'grade',
    'classNum',
    'studentNo',
    'studentId',
    'studentName',
    'enrollmentStatus',
    'ip',
    'status',
    'components',
    'note',
    'updatedAt',
    'email',
    'department',
  ],
  Inspections: [
    'inspectedAt',
    'grade',
    'classNum',
    'deviceId',
    'inspector',
    'chargerStatus',
    'deviceStatus',
    'memo',
  ],
  Issues: ['id', 'reportedAt', 'deviceId', 'symptom', 'status', 'action', 'updatedAt'],
  AuditLogs: ['timestamp', 'actor', 'role', 'action', 'detail'],
  Config: ['key', 'value'],
};

const MANUAL_BACKUP_COOLDOWN_MS = 60 * 60 * 1000; // 수동 백업 1시간 쿨다운
const AUTO_BACKUP_COOLDOWN_MS = 60 * 60 * 1000; // 자동 백업 1시간(60분) 쿨다운
const AUTO_BACKUP_DAILY_LIMIT = 5; // 자동 백업 하루(KST) 최대 5개
const AUTO_BACKUP_MAX_RETENTION = 5; // 자동 백업 총 5개 유지(오래된 AUTO 순차 삭제)

const BACKUP_META_CONFIG_KEYS_GAS = {
  autoBackupEnabled: true,
  AUTO_BACKUP_ENABLED: true,
  LAST_AUTO_BACKUP_AT: true,
  AUTO_BACKUP_DAILY_DATE: true,
  AUTO_BACKUP_DAILY_COUNT: true,
  backupHistory: true,
  BACKUP_HISTORY: true,
  BACKUP_FOLDER_ID: true,
  LAST_MANUAL_BACKUP_AT: true,
  dataVersion: true,
};

const AUTO_BACKUP_TRIGGER_ACTIONS_GAS = {
  createDevice: true,
  updateDeviceNetwork: true,
  updateDeviceStatus: true,
  swapDevice: true,
  recordInspection: true,
  createIssue: true,
  updateIssue: true,
  upsertDeviceModel: true,
  deleteDeviceModel: true,
  bulkAssignDeviceModelsByGrade: true,
  upsertCharger: true,
  bulkUpsertChargers: true,
  deleteCharger: true,
  upsertStudent: true,
  updateStudentStatus: true,
  runNewSemesterWizard: true,
  upsertUser: true,
  toggleUserStatus: true,
  resetUserPin: true,
  deleteUser: true,
  applyCsvDiff: true,
  rolloverAcademicYear: true,
  updateConfig: true,
  updateDistributionPolicy: true,
};

/**
 * 1회 실행으로 6개 탭 및 기본 헤더/설정을 자동 생성합니다.
 */
function initSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEET_SCHEMAS).forEach(function (sheetName) {
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }
    const headers = SHEET_SCHEMAS[sheetName];
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    }
  });

  // 기본 Config 키 시드
  const config = getConfigMap_();
  if (!config.dataVersion) {
    setConfigValue_('dataVersion', new Date().toISOString());
  }
  if (!config.BACKUP_FOLDER_ID) {
    setConfigValue_('BACKUP_FOLDER_ID', '');
  }
  if (!config.LAST_MANUAL_BACKUP_AT) {
    setConfigValue_('LAST_MANUAL_BACKUP_AT', '');
  }
  if (config.autoBackupEnabled === undefined) {
    setConfigValue_('autoBackupEnabled', 'false');
  }
  if (!config.LAST_AUTO_BACKUP_AT) {
    setConfigValue_('LAST_AUTO_BACKUP_AT', '');
  }
  if (!config.AUTO_BACKUP_DAILY_DATE) {
    setConfigValue_('AUTO_BACKUP_DAILY_DATE', '');
  }
  if (!config.AUTO_BACKUP_DAILY_COUNT) {
    setConfigValue_('AUTO_BACKUP_DAILY_COUNT', '0');
  }
  if (!config.backupHistory) {
    setConfigValue_('backupHistory', '[]');
  }
  if (!config.COMMON_WIFI_ID) {
    setConfigValue_('COMMON_WIFI_ID', 'sangil-dibeot');
  }
  if (!config.COMMON_WIFI_PW) {
    setConfigValue_('COMMON_WIFI_PW', '');
  }
  if (!config.DISTRIBUTION_MODE) {
    setConfigValue_('DISTRIBUTION_MODE', 'ALL');
  }

  // 기본 최고관리자 계정이 없을 경우 초기 계정 생성 (배포 후 반드시 PIN 변경 권장)
  const usersSheet = ss.getSheetByName('Users');
  if (usersSheet.getLastRow() <= 1) {
    usersSheet.appendRow(['정보부장', 'ADMIN', '', '', '9999', 'ACTIVE', new Date().toISOString(), '']);
  }
}

/**
 * 일일 자동 백업 트리거 등록 (기존 동명 트리거를 모두 삭제 후 재생성하여 중복 방지)
 */
function setupDailyBackupTrigger() {
  const handlerName = 'runScheduledBackup';
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (trigger) {
    if (trigger.getHandlerFunction() === handlerName) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger(handlerName)
    .timeBased()
    .everyDays(1)
    .atHour(18)
    .create();
}

/**
 * 트리거용 일일 자동 백업 실행기
 */
function runScheduledBackup() {
  performSpreadsheetBackup_('SYSTEM', 'ADMIN', false);
}

/**
 * GET 엔드포인트
 * - ?action=summary    : 통합관제센터(hub.srider.kr) 경량 요약 JSON
 * - ?action=version    : 프론트 캐시 무효화 체크용 경량 dataVersion
 * - ?action=loginUsers : 로그인 화면용 공개 사용자 목록 (ADMIN 및 PIN 제외)
 * - ?action=bootstrap  : 전체 시트 데이터 스냅샷 (PIN 제외)
 */
function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || 'summary';

    if (action === 'summary') {
      return jsonResponse_(buildHubSummary_());
    }

    if (action === 'version') {
      const config = getConfigMap_();
      return jsonResponse_({ ok: true, dataVersion: config.dataVersion || '' });
    }

    if (action === 'loginUsers') {
      const users = readSheetAsObjects_('Users')
        .filter(function (u) {
          const r = String(u.role || '').trim().toUpperCase();
          return r === 'TEACHER' || r === 'TUTOR';
        })
        .map(stripPin_);
      return jsonResponse_({ ok: true, users: users });
    }

    if (action === 'bootstrap') {
      return jsonResponse_({ ok: true, data: buildBootstrapPayload_() });
    }

    return jsonResponse_({ ok: false, error: '지원하지 않는 GET action입니다: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/**
 * POST 엔드포인트 — 모든 쓰기 요청에 ScriptLock(15초) + try/finally 락 해제 보장 + 버전 갱신 + 서버 강제 감사 로그 적용
 */
function doPost(e) {
  let payload = {};
  try {
    payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (parseErr) {
    return jsonResponse_({ ok: false, error: '요청 데이터 형식이 올바르지 않습니다.' });
  }

  const action = payload.action;
  const actor = String(payload.actor || '');
  const role = String(payload.role || '');

  // 읽기 전용 로그인 검증은 쓰기 락 대기 없이 즉시 처리
  if (action === 'login') {
    try {
      return jsonResponse_(handleLogin_(payload));
    } catch (loginErr) {
      return jsonResponse_({
        ok: false,
        error: String(loginErr && loginErr.message ? loginErr.message : loginErr),
      });
    }
  }

  const lock = LockService.getScriptLock();
  const acquired = lock.tryLock(15000);
  if (!acquired) {
    return jsonResponse_({
      ok: false,
      error: '다른 사용자가 데이터를 저장 중입니다. 잠시 후 다시 시도해 주세요. (LockService)',
    });
  }

  let directResponse = null;
  let result = {};
  let newVersion = '';

  try {
    if (action === 'registerPin') {
      directResponse = handleRegisterPin_(payload);
      SpreadsheetApp.flush();
    } else if (action === 'requestPinReset') {
      directResponse = handleRequestPinReset_(payload);
      SpreadsheetApp.flush();
    } else if (action === 'changeOwnPin') {
      directResponse = handleChangeOwnPin_(payload);
      SpreadsheetApp.flush();
    } else {
      // 쓰기 권한 확인
      const authUser = verifyActor_(actor, role);
      if (!authUser) {
        directResponse = { ok: false, error: '유효하지 않은 사용자 세션입니다.' };
      } else {
        switch (action) {
          case 'createDevice':
            requireAdmin_(authUser);
            result = handleCreateDevice_(payload, authUser);
            break;
          case 'updateDeviceNetwork':
            requireRolePermission_(authUser, 'editDeviceInfo', '기기 마스터 정보 수정 권한이 없습니다.');
            result = handleUpdateDeviceNetwork_(payload, authUser);
            break;
          case 'updateDeviceStatus':
            result = handleUpdateDeviceStatus_(payload, authUser);
            break;
          case 'swapDevice':
            requireAdmin_(authUser);
            result = handleSwapDevice_(payload, authUser);
            break;
          case 'recordInspection':
            result = handleRecordInspection_(payload, authUser);
            break;
          case 'createIssue':
            result = handleCreateIssue_(payload, authUser);
            break;
          case 'updateIssue':
            result = handleUpdateIssue_(payload, authUser);
            break;
          case 'upsertDeviceModel':
            requireAdmin_(authUser);
            result = handleUpsertDeviceModel_(payload, authUser);
            break;
          case 'deleteDeviceModel':
            requireAdmin_(authUser);
            result = handleDeleteDeviceModel_(payload, authUser);
            break;
          case 'bulkAssignDeviceModelsByGrade':
            requireAdmin_(authUser);
            result = handleBulkAssignDeviceModelsByGrade_(payload, authUser);
            break;
          case 'upsertCharger':
            requireAdmin_(authUser);
            result = handleUpsertCharger_(payload, authUser);
            break;
          case 'bulkUpsertChargers':
            requireAdmin_(authUser);
            result = handleBulkUpsertChargers_(payload, authUser);
            break;
          case 'deleteCharger':
            requireAdmin_(authUser);
            result = handleDeleteCharger_(payload, authUser);
            break;
          case 'upsertUser':
            requireAdmin_(authUser);
            result = handleUpsertUser_(payload, authUser);
            break;
          case 'toggleUserStatus':
            requireAdmin_(authUser);
            result = handleToggleUserStatus_(payload, authUser);
            break;
          case 'resetUserPin':
            requireAdmin_(authUser);
            result = handleResetUserPin_(payload, authUser);
            break;
          case 'deleteUser':
            requireAdmin_(authUser);
            result = handleDeleteUser_(payload, authUser);
            break;
          case 'applyCsvDiff':
            requireAdmin_(authUser);
            result = handleApplyCsvDiff_(payload, authUser);
            break;
          case 'rolloverAcademicYear':
            requireAdmin_(authUser);
            result = handleRolloverAcademicYear_(authUser);
            break;
          case 'manualBackup':
            requireAdmin_(authUser);
            result = performSpreadsheetBackup_(authUser.name, authUser.role, true);
            break;
          case 'listBackups':
            requireAdmin_(authUser);
            result = handleListBackups_();
            break;
          case 'restoreBackup':
            requireAdmin_(authUser);
            result = handleRestoreBackup_(payload, authUser);
            break;
          case 'deleteBackup':
            requireAdmin_(authUser);
            result = handleDeleteBackup_(payload, authUser);
            break;
          case 'updateConfig':
            requireAdmin_(authUser);
            result = handleUpdateConfig_(payload, authUser);
            break;
          case 'updateDistributionPolicy':
            requireAdmin_(authUser);
            result = handleUpdateDistributionPolicy_(payload, authUser);
            break;
          default:
            directResponse = { ok: false, error: '알 수 없는 POST action입니다: ' + action };
            break;
        }

        if (!directResponse) {
          if (action !== 'listBackups') {
            newVersion = bumpDataVersion_();
            SpreadsheetApp.flush();
            if (shouldTriggerAutoBackupGas_(action, payload)) {
              tryRunAutoBackupIfEligible_(authUser.name, authUser.role);
            }
          } else {
            const cfgForVer = getConfigMap_();
            newVersion = String(cfgForVer.dataVersion || new Date().toISOString());
          }
        }
      }
    }
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }

  if (directResponse) {
    return jsonResponse_(directResponse);
  }

  // 쓰기 락 해제 후 읽기 전용 스냅샷 생성하여 락 점유 시간 최소화
  try {
    return jsonResponse_({
      ok: true,
      dataVersion: newVersion,
      result: result,
      data: buildBootstrapPayload_(),
    });
  } catch (readErr) {
    return jsonResponse_({
      ok: true,
      dataVersion: newVersion,
      result: result,
      bootstrapError: String(readErr && readErr.message ? readErr.message : readErr),
    });
  }
}

/* ==================== Handlers ==================== */

function handleLogin_(payload) {
  const mode = String(payload.role || '');
  const name = String(payload.name || '').trim();
  const pin = String(payload.pin || '').trim();
  const users = readSheetAsObjects_('Users');

  let matched = null;
  if (mode === 'ADMIN') {
    matched = users.find(function (u) {
      return u.role === 'ADMIN' && String(u.pin) === pin && (!name || u.name === name);
    });
    if (matched && String(matched.status || 'ACTIVE') === 'SUSPENDED') {
      return { ok: false, error: '정지(비활성) 처리된 계정입니다.' };
    }
  } else {
    const byName = users.find(function (u) {
      return u.role === mode && u.name === name;
    });
    if (byName && String(byName.status || 'ACTIVE') === 'SUSPENDED') {
      return { ok: false, error: '정지(비활성) 처리된 계정입니다.' };
    }
    matched = byName && String(byName.pin) === pin ? byName : null;
  }

  if (!matched) {
    return { ok: false, error: '이름 또는 PIN 번호가 올바르지 않습니다.' };
  }

  return {
    ok: true,
    session: {
      name: matched.name,
      role: matched.role,
      grade: matched.grade === '' ? null : Number(matched.grade),
      classNum: matched.classNum === '' ? null : Number(matched.classNum),
    },
  };
}

function handleRegisterPin_(payload) {
  const name = String(payload.name || '').trim();
  const pin = String(payload.pin || '').trim();

  if (!name) {
    return { ok: false, error: '사용자 이름을 확인할 수 없습니다.' };
  }
  if (!/^\d{4}$/.test(pin)) {
    return { ok: false, error: 'PIN 번호는 숫자 4자리로 입력해 주세요.' };
  }

  const sheet = getSheet_('Users');
  const rows = sheet.getDataRange().getValues();
  const idxMap = buildHeaderIndex_(rows[0]);
  const now = new Date().toISOString();

  for (let r = 1; r < rows.length; r++) {
    const rowName = String(rows[r][idxMap.name] || '').trim();
    const rowRole = String(rows[r][idxMap.role] || '').trim();
    if (rowName === name && (rowRole === 'TEACHER' || rowRole === 'TUTOR')) {
      if (idxMap.status !== undefined && String(rows[r][idxMap.status] || 'ACTIVE') === 'SUSPENDED') {
        return { ok: false, error: '정지(비활성) 처리된 계정입니다.' };
      }
      const existingPin = String(
        rows[r][idxMap.pin] === null || rows[r][idxMap.pin] === undefined ? '' : rows[r][idxMap.pin]
      ).trim();
      if (existingPin !== '') {
        return { ok: false, error: '이미 PIN 번호가 등록된 계정입니다.' };
      }

      sheet.getRange(r + 1, idxMap.pin + 1).setNumberFormat('@');
      rows[r][idxMap.pin] = pin;
      if (idxMap.resetRequestedAt !== undefined) {
        rows[r][idxMap.resetRequestedAt] = '';
      }
      if (idxMap.updatedAt !== undefined) {
        rows[r][idxMap.updatedAt] = now;
      }
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);
      appendAuditLog_(name, rowRole, '최초 PIN 등록', name + ' 본인 최초 PIN 4자리 등록');
      bumpDataVersion_();

      return {
        ok: true,
        session: {
          name: rowName,
          role: rowRole,
          grade: rows[r][idxMap.grade] === '' ? null : Number(rows[r][idxMap.grade]),
          classNum: rows[r][idxMap.classNum] === '' ? null : Number(rows[r][idxMap.classNum]),
        },
      };
    }
  }

  return { ok: false, error: '사전 등록된 계정을 찾을 수 없습니다.' };
}

function handleRequestPinReset_(payload) {
  const name = String(payload.name || '').trim();
  if (!name) {
    return { ok: false, error: '성함을 먼저 선택해 주세요.' };
  }

  const sheet = getSheet_('Users');
  const ensured = ensureSheetColumn_(sheet, 'resetRequestedAt');
  const rows = ensured.rows;
  const idxMap = ensured.idx;
  const now = new Date().toISOString();

  for (let r = 1; r < rows.length; r++) {
    const rowName = String(rows[r][idxMap.name] || '').trim();
    const rowRole = String(rows[r][idxMap.role] || '').trim().toUpperCase();
    if (rowName === name && (rowRole === 'TEACHER' || rowRole === 'TUTOR')) {
      if (idxMap.status !== undefined && String(rows[r][idxMap.status] || 'ACTIVE').trim().toUpperCase() === 'SUSPENDED') {
        return { ok: false, error: '정지(비활성) 처리된 계정입니다.' };
      }
      rows[r][idxMap.resetRequestedAt] = now;
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);
      appendAuditLog_(rowName, rowRole, 'PIN 초기화 요청', rowName + ' 로그인 화면에서 PIN 초기화 요청');
      bumpDataVersion_();
      return { ok: true, result: { requested: rowName, resetRequestedAt: now } };
    }
  }

  return { ok: false, error: '사전 등록된 계정을 찾을 수 없습니다.' };
}

function handleChangeOwnPin_(payload) {
  const role = String(payload.role || '').trim();
  const name = String(payload.name || '').trim();
  const currentPin = String(payload.currentPin || '').trim();
  const newPin = String(payload.newPin || '').trim();

  const requiredLen = role === 'ADMIN' ? 6 : 4;
  if (!new RegExp('^\\d{' + requiredLen + '}$').test(newPin)) {
    return { ok: false, error: '새 PIN 번호는 숫자 ' + requiredLen + '자리로 입력해 주세요.' };
  }
  if (currentPin === newPin) {
    return { ok: false, error: '새 PIN 번호는 기존 PIN과 다르게 입력해 주세요.' };
  }

  const sheet = getSheet_('Users');
  const rows = sheet.getDataRange().getValues();
  const idxMap = buildHeaderIndex_(rows[0]);
  const now = new Date().toISOString();

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idxMap.role]) === role && String(rows[r][idxMap.name]).trim() === name) {
      if (String(rows[r][idxMap.status] || 'ACTIVE') === 'SUSPENDED') {
        return { ok: false, error: '정지(비활성) 처리된 계정은 PIN을 변경할 수 없습니다.' };
      }
      if (String(rows[r][idxMap.pin]) !== currentPin) {
        return { ok: false, error: '현재 PIN 번호가 일치하지 않습니다.' };
      }
      rows[r][idxMap.pin] = newPin;
      if (idxMap.resetRequestedAt !== undefined) {
        rows[r][idxMap.resetRequestedAt] = '';
      }
      if (idxMap.updatedAt !== undefined) {
        rows[r][idxMap.updatedAt] = now;
      }
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);
      appendAuditLog_(name, role, '개인 PIN 변경', name + ' 본인 확인 후 PIN 변경');
      bumpDataVersion_();
      return { ok: true, result: { updated: name } };
    }
  }

  return { ok: false, error: '사용자 정보를 찾을 수 없습니다.' };
}

function handleCreateDevice_(payload, authUser) {
  const normalizedLocation = normalizeDeviceLocationGas_(payload.location || '교실', {
    rawStatus: payload.status,
    hasStudentAssignment: Boolean(String(payload.studentId || '').trim() || (payload.grade && payload.classNum)),
  });
  const isClassroom = normalizedLocation === '교실';
  const isTeacherAssigned = normalizedLocation === '교원 배정';
  const rawStudentId = isClassroom ? String(payload.studentId || '').trim() : '';
  const rawDeviceId = String(payload.deviceId || payload.assetId || '').trim();
  const deviceId = rawDeviceId || (isClassroom && rawStudentId ? 'UNASSIGNED-' + rawStudentId : '');
  if (!deviceId) throw new Error('관리번호 또는 학생 학번을 입력해 주세요.');

  const isUnassigned = !rawDeviceId || /^UNASSIGNED-/i.test(deviceId) || String(payload.status || '').trim() === '미배정';

  const sheet = getSheet_('Devices');
  const lastRow = sheet.getLastRow();
  let rows = lastRow > 0 ? sheet.getDataRange().getValues() : [];
  if (rows.length === 0) {
    const defaultHeaders = SHEET_SCHEMAS.Devices;
    sheet.getRange(1, 1, 1, defaultHeaders.length).setValues([defaultHeaders]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, defaultHeaders.length).setFontWeight('bold');
    rows = [defaultHeaders];
  }

  let headers = rows[0];
  let idxMap = buildDeviceHeaderIndex_(headers);
  if (idxMap.deviceId !== undefined) {
    for (let r = 1; r < rows.length; r++) {
      if (String(rows[r][idxMap.deviceId] || '').trim() === deviceId) {
        throw new Error('이미 등록된 관리번호입니다: ' + deviceId);
      }
    }
  }

  const rawEmail = String(payload.email || payload.studentEmail || '').trim();
  if (rawEmail && idxMap.email === undefined) {
    const ensured = ensureSheetColumn_(sheet, 'email');
    rows = ensured.rows;
    headers = rows[0];
    idxMap = buildDeviceHeaderIndex_(headers);
  }

  const rawDepartment = String(payload.department || '').trim();
  if (rawDepartment && idxMap.department === undefined) {
    const ensured = ensureSheetColumn_(sheet, 'department');
    rows = ensured.rows;
    headers = rows[0];
    idxMap = buildDeviceHeaderIndex_(headers);
  }

  const now = new Date().toISOString();
  const resolvedDeviceType = String(
    payload.deviceType || payload.deviceModel || payload.model || payload.modelName || ''
  ).trim();
  const normalizedStatus = normalizeDeviceStatusGas_(
    payload.status || (isUnassigned ? '미배정' : '정상'),
    { rawLocation: payload.location, isUnassigned: isUnassigned }
  );

  const newDevice = {
    deviceId: deviceId,
    serial: String(payload.serial || payload.serialNumber || '').trim(),
    modelId: String(payload.modelId || '').trim(),
    purchaseYear: sanitizePurchaseYearGas_(payload.purchaseYear),
    deviceType: resolvedDeviceType,
    brand: String(payload.brand || '').trim(),
    manufacturer: String(payload.manufacturer || '').trim(),
    modelName: String(payload.modelName || resolvedDeviceType).trim(),
    location: normalizedLocation,
    grade: isClassroom ? payload.grade || '' : '',
    classNum: isClassroom ? payload.classNum || '' : '',
    studentNo: isClassroom ? payload.studentNo || '' : '',
    studentId: rawStudentId,
    studentName:
      isClassroom || isTeacherAssigned
        ? String(payload.studentName || payload.name || '').trim()
        : '',
    email: rawEmail,
    enrollmentStatus: isClassroom
      ? normalizeEnrollmentStatusGas_(
          payload.enrollmentStatus !== undefined ? payload.enrollmentStatus : 'O',
          'O'
        )
      : '',
    ip: String(payload.ip || '').trim(),
    status: normalizedStatus,
    components: payload.components || {
      pen: true,
      case: true,
      charger: true,
      handedOut: (isClassroom || isTeacherAssigned) && !isUnassigned,
    },
    department: rawDepartment,
    note: String(payload.note !== undefined ? payload.note : payload.notes || payload.memo || '').trim(),
    updatedAt: now,
  };

  const nextRow = Math.max(rows.length, 1) + 1;
  const alignedRow = buildDeviceRowByHeaders_(headers, newDevice, null, now);
  if (idxMap.studentId !== undefined) {
    sheet.getRange(nextRow, idxMap.studentId + 1).setNumberFormat('@');
  }
  if (idxMap.serial !== undefined) {
    sheet.getRange(nextRow, idxMap.serial + 1).setNumberFormat('@');
  }
  sheet.getRange(nextRow, 1, 1, headers.length).setValues([alignedRow]);
  appendAuditLog_(
    authUser.name,
    authUser.role,
    '개별 기기 신규 등록',
    deviceId + ' (' + (newDevice.modelName || newDevice.deviceType || '미지정') + ')'
  );
  return { created: deviceId };
}

function handleUpdateDeviceNetwork_(payload, authUser) {
  const deviceId = String(payload.deviceId || payload.assetId || '').trim();
  const ip = String(payload.ip || '').trim();
  const note =
    payload.note !== undefined
      ? String(payload.note)
      : payload.notes !== undefined
      ? String(payload.notes)
      : payload.memo !== undefined
      ? String(payload.memo)
      : undefined;

  const sheet = getSheet_('Devices');
  let rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) throw new Error('기기를 찾을 수 없습니다: ' + deviceId);
  let headers = rows[0];
  let idxMap = buildDeviceHeaderIndex_(headers);
  if (idxMap.deviceId === undefined) {
    throw new Error('Devices 시트에서 관리번호(deviceId) 헤더를 찾을 수 없습니다.');
  }

  const hasIncomingEmail =
    payload.email !== undefined || payload.studentEmail !== undefined;
  const incomingEmail = hasIncomingEmail
    ? String(payload.email !== undefined ? payload.email : payload.studentEmail).trim()
    : undefined;
  if (incomingEmail && idxMap.email === undefined) {
    const ensured = ensureSheetColumn_(sheet, 'email');
    rows = ensured.rows;
    headers = rows[0];
    idxMap = buildDeviceHeaderIndex_(headers);
  }

  const incomingDepartment =
    payload.department !== undefined ? String(payload.department).trim() : undefined;
  if (incomingDepartment && idxMap.department === undefined) {
    const ensured = ensureSheetColumn_(sheet, 'department');
    rows = ensured.rows;
    headers = rows[0];
    idxMap = buildDeviceHeaderIndex_(headers);
  }

  const now = new Date().toISOString();

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idxMap.deviceId] || '').trim() === deviceId) {
      assertDeviceScopeForActor_(authUser, rows[r], idxMap);
      const prevIp = idxMap.ip !== undefined ? String(rows[r][idxMap.ip] || '') : '';
      const patch = { ip: ip, updatedAt: now };

      if (payload.serial !== undefined || payload.serialNumber !== undefined) {
        patch.serial = String(payload.serial !== undefined ? payload.serial : payload.serialNumber).trim();
      }
      if (payload.modelId !== undefined) {
        patch.modelId = String(payload.modelId || '').trim();
      }
      if (payload.purchaseYear !== undefined) {
        patch.purchaseYear = sanitizePurchaseYearGas_(payload.purchaseYear);
      }
      const incomingDeviceType =
        payload.deviceType !== undefined
          ? payload.deviceType
          : payload.deviceModel !== undefined
          ? payload.deviceModel
          : payload.model;
      if (incomingDeviceType !== undefined && String(incomingDeviceType).trim()) {
        patch.deviceType = String(incomingDeviceType).trim();
      }
      if (payload.brand !== undefined) {
        patch.brand = String(payload.brand || '').trim();
      }
      if (payload.manufacturer !== undefined) {
        patch.manufacturer = String(payload.manufacturer || '').trim();
      }
      if (payload.modelName !== undefined) {
        patch.modelName = String(payload.modelName || '').trim();
      }
      if (payload.location !== undefined) {
        patch.location = normalizeDeviceLocationGas_(payload.location, {
          rawStatus: payload.status,
          hasStudentAssignment: Boolean(String(payload.studentId || '').trim()),
        });
        if (patch.location !== '교실') {
          patch.grade = '';
          patch.classNum = '';
          patch.studentNo = '';
        }
      }
      if (payload.status !== undefined) {
        patch.status = normalizeDeviceStatusGas_(payload.status, {
          rawLocation: payload.location,
        });
      }
      if (payload.studentId !== undefined) {
        const effectiveLoc =
          patch.location !== undefined
            ? patch.location
            : idxMap.location !== undefined
            ? normalizeDeviceLocationGas_(rows[r][idxMap.location])
            : '교실';
        const isTeacherLoc = effectiveLoc === '교원 배정' || effectiveLoc === '교원 예비';
        const cleanSid = isTeacherLoc ? '' : String(payload.studentId || '').trim();
        patch.studentId = cleanSid;
        if (idxMap.studentId !== undefined) {
          sheet.getRange(r + 1, idxMap.studentId + 1).setNumberFormat('@');
        }
        if (effectiveLoc === '교실') {
          const parsedSid = parseStudentIdGas_(cleanSid);
          if (parsedSid.grade !== null) patch.grade = parsedSid.grade;
          if (parsedSid.classNum !== null) patch.classNum = parsedSid.classNum;
          if (parsedSid.studentNo !== null) patch.studentNo = parsedSid.studentNo;
        }
      }
      if (payload.studentName !== undefined || payload.name !== undefined) {
        patch.studentName = String(
          payload.studentName !== undefined ? payload.studentName : payload.name
        ).trim();
      }
      if (incomingEmail !== undefined) {
        patch.email = incomingEmail;
      }
      if (payload.enrollmentStatus !== undefined || payload.isEnrolled !== undefined) {
        patch.enrollmentStatus = normalizeEnrollmentStatusGas_(
          payload.enrollmentStatus !== undefined ? payload.enrollmentStatus : payload.isEnrolled,
          ''
        );
      }
      if (incomingDepartment !== undefined) {
        patch.department = incomingDepartment;
      }
      if (note !== undefined) {
        patch.note = note;
      }

      // 기존 행에서 E열(purchaseYear)에 비숫자 모델명이 밀려 있던 경우 함께 정화
      if (idxMap.purchaseYear !== undefined && patch.purchaseYear === undefined) {
        const curPy = String(rows[r][idxMap.purchaseYear] || '').trim();
        if (curPy && !isValidPurchaseYearString_(curPy) && isNaN(Number(curPy))) {
          if (!patch.deviceType) {
            patch.deviceType = curPy;
          }
          patch.purchaseYear = '';
        }
      }

      const updatedRow = applyDevicePatchByHeaders_(headers, rows[r], patch, now);
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([updatedRow]);

      appendAuditLog_(
        authUser.name,
        authUser.role,
        '무선 IP·기기 정보 수정',
        deviceId + ' IP(' + (prevIp || '미설정') + ' → ' + (ip || '미설정') + ')'
      );
      return { updated: deviceId };
    }
  }
  throw new Error('기기를 찾을 수 없습니다: ' + deviceId);
}

function handleUpdateDeviceStatus_(payload, authUser) {
  requireRolePermission_(
    authUser,
    'checkStatusAndComponents',
    '기기 상태·구성품 체크 권한이 없습니다.'
  );
  const deviceId = String(payload.deviceId || '').trim();
  const sheet = getSheet_('Devices');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) throw new Error('기기를 찾을 수 없습니다: ' + deviceId);
  const headers = rows[0];
  const idxMap = buildDeviceHeaderIndex_(headers);
  if (idxMap.deviceId === undefined) {
    throw new Error('Devices 시트에서 관리번호(deviceId) 헤더를 찾을 수 없습니다.');
  }

  const now = new Date().toISOString();
  const actorPerms = getRolePermissionsForActor_(authUser);

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idxMap.deviceId] || '').trim() === deviceId) {
      assertDeviceScopeForActor_(authUser, rows[r], idxMap);

      const currentStatus =
        idxMap.status !== undefined ? String(rows[r][idxMap.status] || '').trim() : '';
      const allowedNonAdminStatuses = [
        '정상',
        '수리 대기',
        '수리 중',
        '고장/파손',
        '분실',
        '고장',
        '수리중',
      ];
      const patch = { updatedAt: now };

      if (payload.status !== undefined) {
        const nextStatus = normalizeDeviceStatusGas_(payload.status);
        if (
          authUser.role !== 'ADMIN' &&
          !actorPerms.editDeviceInfo &&
          nextStatus !== currentStatus &&
          allowedNonAdminStatuses.indexOf(nextStatus) === -1
        ) {
          throw new Error('해당 기기 상태 변경은 최고관리자만 가능합니다.');
        }
        patch.status = nextStatus;
      }
      if (payload.location !== undefined && (authUser.role === 'ADMIN' || actorPerms.editDeviceInfo)) {
        patch.location = normalizeDeviceLocationGas_(payload.location);
      }
      if (payload.components !== undefined) patch.components = JSON.stringify(payload.components);
      if (payload.note !== undefined) patch.note = payload.note;

      const updatedRow = applyDevicePatchByHeaders_(headers, rows[r], patch, now);
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([updatedRow]);

      appendAuditLog_(
        authUser.name,
        authUser.role,
        '기기 상태/구성품 변경',
        deviceId + ' 상태=' + (payload.status || (idxMap.status !== undefined ? updatedRow[idxMap.status] : '정상'))
      );
      return { updated: deviceId };
    }
  }
  throw new Error('기기를 찾을 수 없습니다: ' + deviceId);
}

function handleSwapDevice_(payload, authUser) {
  const sourceId = String(payload.sourceDeviceId || '').trim();
  const spareId = String(payload.spareDeviceId || '').trim();
  const reason = String(payload.reason || '고장 기기 예비 교체');

  const sheet = getSheet_('Devices');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) throw new Error('교체 대상 또는 예비 기기를 찾을 수 없습니다.');
  const headers = rows[0];
  const idx = buildDeviceHeaderIndex_(headers);
  if (idx.deviceId === undefined) {
    throw new Error('Devices 시트에서 관리번호(deviceId) 헤더를 찾을 수 없습니다.');
  }

  let sourceRow = -1;
  let spareRow = -1;
  for (let r = 1; r < rows.length; r++) {
    const idVal = String(rows[r][idx.deviceId] || '').trim();
    if (idVal === sourceId) sourceRow = r;
    if (idVal === spareId) spareRow = r;
  }
  if (sourceRow < 0 || spareRow < 0) {
    throw new Error('교체 대상 또는 예비 기기를 찾을 수 없습니다.');
  }
  if (idx.location !== undefined) {
    const spareLoc = normalizeDeviceLocationGas_(rows[spareRow][idx.location]);
    if (spareLoc !== '학생 예비') {
      throw new Error('선택한 기기는 학생 예비 상태가 아닙니다.');
    }
  }

  const now = new Date().toISOString();

  // 기존 학생 정보 및 무선 IP를 예비 기기로 원클릭 승계 (무선 ID/PW는 Config 공통 사용)
  const inheritedGrade = idx.grade !== undefined ? rows[sourceRow][idx.grade] : '';
  const inheritedClass = idx.classNum !== undefined ? rows[sourceRow][idx.classNum] : '';
  const inheritedStudentNo = idx.studentNo !== undefined ? rows[sourceRow][idx.studentNo] : '';
  const inheritedStudentId = idx.studentId !== undefined ? String(rows[sourceRow][idx.studentId] || '').trim() : '';
  const inheritedStudentName = idx.studentName !== undefined ? rows[sourceRow][idx.studentName] : '';
  const inheritedEnroll = idx.enrollmentStatus !== undefined ? rows[sourceRow][idx.enrollmentStatus] : '';
  const inheritedIp = idx.ip !== undefined ? rows[sourceRow][idx.ip] : '';

  if (idx.studentId !== undefined) {
    sheet.getRange(spareRow + 1, idx.studentId + 1).setNumberFormat('@');
  }

  const nextSpareRow = applyDevicePatchByHeaders_(
    headers,
    rows[spareRow],
    {
      location: '교실',
      grade: inheritedGrade,
      classNum: inheritedClass,
      studentNo: inheritedStudentNo,
      studentId: inheritedStudentId,
      studentName: inheritedStudentName,
      enrollmentStatus: inheritedEnroll,
      ip: inheritedIp,
      status: '정상',
      note: sourceId + '에서 IP·배정 승계 (' + now.slice(0, 10) + ')',
      updatedAt: now,
    },
    now
  );

  // 기존 고장 기기는 학생 예비(수리 중 상태)로 전환 및 배정·IP 회수
  const nextSourceRow = applyDevicePatchByHeaders_(
    headers,
    rows[sourceRow],
    {
      location: '학생 예비',
      status: '수리 중',
      grade: '',
      classNum: '',
      studentNo: '',
      studentId: '',
      studentName: '',
      enrollmentStatus: '',
      ip: '',
      note: spareId + '로 승계 교체됨 / 사유: ' + reason,
      updatedAt: now,
    },
    now
  );

  sheet.getRange(spareRow + 1, 1, 1, headers.length).setValues([nextSpareRow]);
  sheet.getRange(sourceRow + 1, 1, 1, headers.length).setValues([nextSourceRow]);

  const parsedSid = parseStudentIdGas_(inheritedStudentId);
  const labelGrade = inheritedGrade || parsedSid.grade || '';
  const labelClass = inheritedClass || parsedSid.classNum || '';
  appendAuditLog_(
    authUser.name,
    authUser.role,
    '기기 교체 및 IP 승계',
    sourceId +
      ' → ' +
      spareId +
      ' (' +
      labelGrade +
      '-' +
      labelClass +
      ' ' +
      inheritedStudentName +
      ', IP: ' +
      (inheritedIp || '미설정') +
      ')'
  );
  return { sourceId: sourceId, spareId: spareId };
}

function handleRecordInspection_(payload, authUser) {
  requireRolePermission_(
    authUser,
    'checkStatusAndComponents',
    '기기 상태·구성품 체크 권한이 없습니다.'
  );
  const grade = Number(payload.grade);
  const classNum = Number(payload.classNum);
  assertClassScopeForActor_(authUser, grade, classNum);
  const chargerStatus = String(payload.chargerStatus || '정상');
  const items = payload.items || [];
  const now = new Date().toISOString();

  const inspSheet = getSheet_('Inspections');
  const devSheet = getSheet_('Devices');
  const devRows = devSheet.getDataRange().getValues();
  const devHeaders = devRows.length > 0 ? devRows[0] : [];
  const devIdx = buildDeviceHeaderIndex_(devHeaders);
  const devRowMap = {};
  if (devIdx.deviceId !== undefined) {
    for (let r = 1; r < devRows.length; r++) {
      const idVal = String(devRows[r][devIdx.deviceId] || '').trim();
      if (idVal) devRowMap[idVal] = r;
    }
  }

  const newRows = [];
  let devUpdated = false;
  items.forEach(function (item) {
    newRows.push([
      now,
      grade,
      classNum,
      item.deviceId,
      authUser.name,
      chargerStatus,
      item.deviceStatus || '정상',
      item.memo || '',
    ]);
    const r = devRowMap[String(item.deviceId || '').trim()];
    if (r !== undefined) {
      const devPatch = { updatedAt: now };
      let rowChanged = false;
      if (devIdx.status !== undefined) {
        devPatch.status = item.deviceStatus || devRows[r][devIdx.status];
        rowChanged = true;
      }
      if (item.components && devIdx.components !== undefined) {
        devPatch.components = JSON.stringify(item.components);
        rowChanged = true;
      }
      if (item.memo !== undefined && devIdx.note !== undefined) {
        devPatch.note = item.memo;
        rowChanged = true;
      }
      if (rowChanged) {
        devRows[r] = applyDevicePatchByHeaders_(devHeaders, devRows[r], devPatch, now);
        devUpdated = true;
      }
    }
  });

  if (newRows.length > 0) {
    inspSheet
      .getRange(inspSheet.getLastRow() + 1, 1, newRows.length, SHEET_SCHEMAS.Inspections.length)
      .setValues(newRows);
    if (devUpdated && devRows.length > 1) {
      const normalizedDevRows = devRows.slice(1).map(function (row) {
        return padRowToLength_(row, devHeaders.length);
      });
      devSheet.getRange(2, 1, normalizedDevRows.length, devHeaders.length).setValues(normalizedDevRows);
    }
  }

  appendAuditLog_(
    authUser.name,
    authUser.role,
    '반별 점검 완료',
    grade + '학년 ' + classNum + '반 ' + items.length + '대 점검 (충전함: ' + chargerStatus + ')'
  );
  return { count: items.length };
}

function handleCreateIssue_(payload, authUser) {
  requireRolePermission_(
    authUser,
    'checkStatusAndComponents',
    '이슈 접수 권한이 없습니다.'
  );
  const sheet = getSheet_('Issues');
  const now = new Date().toISOString();
  const id = 'ISS-' + now.slice(0, 4) + '-' + String(sheet.getLastRow()).padStart(3, '0');
  const deviceId = String(payload.deviceId || '').trim();
  const symptom = String(payload.symptom || '').trim();
  const actionMemo = String(payload.actionMemo || '');

  // 권한 범위 검증 및 해당 기기 상태를 고장으로 반영
  const devSheet = getSheet_('Devices');
  const devRows = devSheet.getDataRange().getValues();
  let matchedRowIndex = -1;
  let devHeaders = [];
  let devIdx = {};
  if (devRows.length > 1) {
    devHeaders = devRows[0];
    devIdx = buildDeviceHeaderIndex_(devHeaders);
    if (devIdx.deviceId !== undefined) {
      for (let r = 1; r < devRows.length; r++) {
        if (String(devRows[r][devIdx.deviceId] || '').trim() === deviceId) {
          assertDeviceScopeForActor_(authUser, devRows[r], devIdx);
          matchedRowIndex = r;
          break;
        }
      }
    }
  }

  sheet.appendRow([id, now, deviceId, symptom, '접수', actionMemo, now]);

  if (matchedRowIndex > 0 && devIdx.status !== undefined) {
    const updatedDevRow = applyDevicePatchByHeaders_(
      devHeaders,
      devRows[matchedRowIndex],
      { status: '고장/파손', updatedAt: now },
      now
    );
    devSheet.getRange(matchedRowIndex + 1, 1, 1, devHeaders.length).setValues([updatedDevRow]);
  }

  appendAuditLog_(authUser.name, authUser.role, '이슈 접수', id + ' (' + deviceId + '): ' + symptom);
  return { id: id };
}

function handleUpdateIssue_(payload, authUser) {
  requireRolePermission_(
    authUser,
    'checkStatusAndComponents',
    '이슈 상태·메모 수정 권한이 없습니다.'
  );
  const id = String(payload.id || '').trim();
  const nextStatus = String(payload.status || '');
  const actionMemo = payload.actionMemo !== undefined ? String(payload.actionMemo) : undefined;
  const now = new Date().toISOString();

  const sheet = getSheet_('Issues');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.id]) === id) {
      const prevStatus = String(rows[r][idx.status]);
      const deviceId = String(rows[r][idx.deviceId]);
      if (nextStatus) rows[r][idx.status] = nextStatus;
      if (actionMemo !== undefined) rows[r][idx.action] = actionMemo;
      rows[r][idx.updatedAt] = now;
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);

      // 기기 상태 연동
      const devSheet = getSheet_('Devices');
      const devRows = devSheet.getDataRange().getValues();
      if (devRows.length > 1) {
        const devHeaders = devRows[0];
        const devIdx = buildDeviceHeaderIndex_(devHeaders);
        if (devIdx.deviceId !== undefined && devIdx.status !== undefined) {
          for (let dr = 1; dr < devRows.length; dr++) {
            if (String(devRows[dr][devIdx.deviceId] || '').trim() === deviceId) {
              const targetStatus =
                nextStatus === '수리중' ? '수리 중' : nextStatus === '완료' ? '정상' : undefined;
              if (targetStatus) {
                const updatedDevRow = applyDevicePatchByHeaders_(
                  devHeaders,
                  devRows[dr],
                  { status: targetStatus, updatedAt: now },
                  now
                );
                devSheet.getRange(dr + 1, 1, 1, devHeaders.length).setValues([updatedDevRow]);
              }
              break;
            }
          }
        }
      }

      appendAuditLog_(
        authUser.name,
        authUser.role,
        '이슈 처리',
        id + ' (' + deviceId + '): ' + prevStatus + ' → ' + nextStatus
      );
      return { id: id, status: nextStatus };
    }
  }
  throw new Error('이슈를 찾을 수 없습니다: ' + id);
}

function handleUpsertUser_(payload, authUser) {
  const user = payload.user;
  const cleanName = String(user.name || '').trim();
  const lookupName = String(user.originalName || cleanName).trim();
  const sheet = getSheet_('Users');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);
  const now = new Date().toISOString();

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.name]) === lookupName) {
      const nextRole = String(user.role || rows[r][idx.role] || '');
      rows[r][idx.name] = cleanName;
      rows[r][idx.role] = nextRole;
      rows[r][idx.grade] = nextRole === 'TEACHER' ? user.grade || '' : '';
      rows[r][idx.classNum] = nextRole === 'TEACHER' ? user.classNum || '' : '';
      if (user.clearPin === true && nextRole !== 'ADMIN') {
        sheet.getRange(r + 1, idx.pin + 1).setNumberFormat('@');
        rows[r][idx.pin] = '';
        if (idx.resetRequestedAt !== undefined) rows[r][idx.resetRequestedAt] = '';
      } else if (user.pin !== undefined && String(user.pin).trim() !== '') {
        sheet.getRange(r + 1, idx.pin + 1).setNumberFormat('@');
        rows[r][idx.pin] = String(user.pin).trim();
        if (idx.resetRequestedAt !== undefined) rows[r][idx.resetRequestedAt] = '';
      }
      if (idx.status !== undefined && user.status) rows[r][idx.status] = String(user.status);
      rows[r][idx.updatedAt] = now;
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);
      appendAuditLog_(
        authUser.name,
        authUser.role,
        '계정 정보 수정',
        cleanName + ' (' + nextRole + ', ' + (user.grade || '-') + '-' + (user.classNum || '-') + ')'
      );
      return { name: cleanName };
    }
  }

  const initialPin = user.pin ? String(user.pin).trim() : '';
  const nextRow = sheet.getLastRow() + 1;
  if (idx.pin !== undefined) {
    sheet.getRange(nextRow, idx.pin + 1).setNumberFormat('@');
  }
  const newUserRow = new Array(rows[0].length).fill('');
  if (idx.name !== undefined) newUserRow[idx.name] = cleanName;
  if (idx.role !== undefined) newUserRow[idx.role] = user.role;
  if (idx.grade !== undefined) newUserRow[idx.grade] = user.role === 'TEACHER' ? user.grade || '' : '';
  if (idx.classNum !== undefined) newUserRow[idx.classNum] = user.role === 'TEACHER' ? user.classNum || '' : '';
  if (idx.pin !== undefined) newUserRow[idx.pin] = initialPin;
  if (idx.status !== undefined) newUserRow[idx.status] = String(user.status || 'ACTIVE');
  if (idx.updatedAt !== undefined) newUserRow[idx.updatedAt] = now;
  if (idx.resetRequestedAt !== undefined) newUserRow[idx.resetRequestedAt] = '';
  sheet.appendRow(newUserRow);
  appendAuditLog_(
    authUser.name,
    authUser.role,
    '계정 추가',
    cleanName + ' (' + user.role + (initialPin ? '' : ', PIN 미설정') + ')'
  );
  return { name: cleanName };
}

function handleToggleUserStatus_(payload, authUser) {
  const targetName = String(payload.targetName || '').trim();
  const sheet = getSheet_('Users');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.name]) === targetName) {
      if (String(rows[r][idx.role]) === 'ADMIN') {
        throw new Error('최고관리자 계정은 정지할 수 없습니다.');
      }
      const currentStatus = idx.status !== undefined ? String(rows[r][idx.status] || 'ACTIVE') : 'ACTIVE';
      const nextStatus = currentStatus === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
      if (idx.status !== undefined) rows[r][idx.status] = nextStatus;
      rows[r][idx.updatedAt] = new Date().toISOString();
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);
      appendAuditLog_(
        authUser.name,
        authUser.role,
        nextStatus === 'SUSPENDED' ? '계정 정지' : '계정 정지 해제',
        targetName + ' → ' + nextStatus
      );
      return { targetName: targetName, status: nextStatus };
    }
  }
  throw new Error('계정을 찾을 수 없습니다: ' + targetName);
}

function handleResetUserPin_(payload, authUser) {
  const targetName = String(payload.targetName || '');
  const newPin =
    payload.newPin === undefined || payload.newPin === null ? '' : String(payload.newPin).trim();
  const sheet = getSheet_('Users');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.name]) === targetName) {
      const targetRole = String(rows[r][idx.role] || '');
      if (targetRole === 'ADMIN' && !/^\d{6}$/.test(newPin)) {
        throw new Error('최고관리자 PIN은 숫자 6자리로 설정해야 합니다.');
      }
      if (targetRole !== 'ADMIN' && newPin !== '' && !/^\d{4}$/.test(newPin)) {
        throw new Error('PIN 번호는 숫자 4자리이거나 비워두어야 합니다.');
      }
      sheet.getRange(r + 1, idx.pin + 1).setNumberFormat('@');
      rows[r][idx.pin] = newPin;
      if (idx.resetRequestedAt !== undefined) {
        rows[r][idx.resetRequestedAt] = '';
      }
      rows[r][idx.updatedAt] = new Date().toISOString();
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);
      appendAuditLog_(
        authUser.name,
        authUser.role,
        'PIN 초기화',
        newPin ? targetName + ' 계정 PIN 재설정' : targetName + ' 계정 PIN 미설정(최초 등록 전환)'
      );
      return { targetName: targetName };
    }
  }
  throw new Error('계정을 찾을 수 없습니다: ' + targetName);
}

function handleDeleteUser_(payload, authUser) {
  const targetName = String(payload.targetName || '');
  const sheet = getSheet_('Users');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.name]) === targetName) {
      if (String(rows[r][idx.role]) === 'ADMIN') {
        throw new Error('최고관리자 계정은 삭제할 수 없습니다.');
      }
      sheet.deleteRow(r + 1);
      appendAuditLog_(authUser.name, authUser.role, '계정 삭제', targetName);
      return { deleted: targetName };
    }
  }
  throw new Error('계정을 찾을 수 없습니다: ' + targetName);
}

function handleApplyCsvDiff_(payload, authUser) {
  const added = Array.isArray(payload.added) ? payload.added : [];
  const modified = Array.isArray(payload.modified) ? payload.modified : [];
  if (added.length === 0 && modified.length === 0) {
    return { added: 0, modified: 0 };
  }

  const sheet = getSheet_('Devices');
  const lastRow = sheet.getLastRow();
  let rows = lastRow > 0 ? sheet.getDataRange().getValues() : [];

  if (rows.length === 0) {
    const defaultHeaders = SHEET_SCHEMAS.Devices;
    sheet.getRange(1, 1, 1, defaultHeaders.length).setValues([defaultHeaders]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, defaultHeaders.length).setFontWeight('bold');
    rows = [defaultHeaders];
  }

  const headers = rows[0];
  const colCount = headers.length;
  const idx = buildDeviceHeaderIndex_(headers);
  if (idx.deviceId === undefined) {
    throw new Error('Devices 시트 1행 헤더에서 관리번호(deviceId) 컬럼을 찾을 수 없습니다.');
  }

  const now = new Date().toISOString();
  const rowIndexMap = {};
  for (let r = 1; r < rows.length; r++) {
    const key = String(rows[r][idx.deviceId] || '').trim();
    if (key) rowIndexMap[key] = r;
  }

  let appliedModified = 0;
  modified.forEach(function (d) {
    const key = String(d.deviceId || d.assetId || '').trim();
    const r = rowIndexMap[key];
    if (r !== undefined) {
      rows[r] = buildDeviceRowByHeaders_(headers, d, rows[r], now);
      appliedModified++;
    }
  });

  const addRows = [];
  added.forEach(function (d) {
    const key = String(d.deviceId || d.assetId || '').trim();
    if (!key) return;
    const existingRow = rowIndexMap[key];
    if (existingRow !== undefined) {
      rows[existingRow] = buildDeviceRowByHeaders_(headers, d, rows[existingRow], now);
      appliedModified++;
      return;
    }
    const newRow = buildDeviceRowByHeaders_(headers, d, null, now);
    rowIndexMap[key] = rows.length + addRows.length;
    addRows.push(newRow);
  });

  // 기존 행 중 과거 고정순서 버그로 deviceType(D열)이 비고 purchaseYear(E열)에 기기명이 밀려 들어간 행도 함께 자동 정화
  let repairedShifted = 0;
  if (idx.deviceType !== undefined && idx.purchaseYear !== undefined) {
    for (let r = 1; r < rows.length; r++) {
      const curRow = padRowToLength_(rows[r], colCount);
      const curType = String(curRow[idx.deviceType] || '').trim();
      const curPy = String(curRow[idx.purchaseYear] || '').trim();
      if (!curType && curPy && !isValidPurchaseYearString_(curPy) && isNaN(Number(curPy))) {
        curRow[idx.deviceType] = curPy;
        curRow[idx.purchaseYear] = '';
        if (idx.updatedAt !== undefined) curRow[idx.updatedAt] = now;
        rows[r] = curRow;
        repairedShifted++;
      }
    }
  }

  // 행별 appendRow 대신 단 1회의 setValues() 일괄 쓰기(batch write)로 실행 시간 단축
  if (appliedModified > 0 || repairedShifted > 0) {
    const existingDataRows = rows.slice(1).map(function (row) {
      return padRowToLength_(row, colCount);
    });
    const mergedDataRows = addRows.length > 0 ? existingDataRows.concat(addRows) : existingDataRows;
    if (mergedDataRows.length > 0) {
      if (idx.studentId !== undefined) {
        sheet.getRange(2, idx.studentId + 1, mergedDataRows.length, 1).setNumberFormat('@');
      }
      if (idx.serial !== undefined) {
        sheet.getRange(2, idx.serial + 1, mergedDataRows.length, 1).setNumberFormat('@');
      }
      sheet.getRange(2, 1, mergedDataRows.length, colCount).setValues(mergedDataRows);
    }
  } else if (addRows.length > 0) {
    const startRow = Math.max(rows.length, 1) + 1;
    if (idx.studentId !== undefined) {
      sheet.getRange(startRow, idx.studentId + 1, addRows.length, 1).setNumberFormat('@');
    }
    if (idx.serial !== undefined) {
      sheet.getRange(startRow, idx.serial + 1, addRows.length, 1).setNumberFormat('@');
    }
    sheet.getRange(startRow, 1, addRows.length, colCount).setValues(addRows);
  }

  appendAuditLog_(
    authUser.name,
    authUser.role,
    'CSV Diff 일괄 반영',
    '신규 ' + addRows.length + '건, 변경 ' + appliedModified + '건 반영'
  );
  return { added: addRows.length, modified: appliedModified, repaired: repairedShifted };
}

function handleRolloverAcademicYear_(authUser) {
  const sheet = getSheet_('Devices');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return { resetCount: 0 };
  const headers = rows[0];
  const now = new Date().toISOString();
  let count = 0;

  for (let r = 1; r < rows.length; r++) {
    // 기기 마스터(deviceId, serial)와 무선 네트워크(ip)는 유지하고 배정 정보만 초기화
    rows[r] = applyDevicePatchByHeaders_(
      headers,
      rows[r],
      {
        grade: '',
        classNum: '',
        studentNo: '',
        studentId: '',
        studentName: '',
        enrollmentStatus: '',
        updatedAt: now,
      },
      now
    );
    count++;
  }

  if (rows.length > 1) {
    sheet.getRange(2, 1, rows.length - 1, headers.length).setValues(rows.slice(1));
  }

  appendAuditLog_(
    authUser.name,
    authUser.role,
    '학년도 전환(Rollover)',
    '총 ' + count + '대 배정 정보(학번·학년·반·번호·학생명) 초기화 (기기·IP 마스터 유지)'
  );
  return { resetCount: count };
}

function handleUpsertDeviceModel_(payload, authUser) {
  const model = payload.model || {};
  const id = String(model.id || '').trim() || 'MDL-' + new Date().getTime();
  const sheet = getSheet_('DeviceModels');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);
  const compStr = JSON.stringify(model.defaultComponents || []);

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.id]) === id) {
      rows[r][idx.deviceType] = model.deviceType || '';
      rows[r][idx.brand] = model.brand || '';
      rows[r][idx.manufacturer] = model.manufacturer || '';
      rows[r][idx.modelName] = model.modelName || '';
      rows[r][idx.purchaseYear] = model.purchaseYear || '';
      rows[r][idx.defaultComponents] = compStr;
      rows[r][idx.note] = model.note || '';
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);
      appendAuditLog_(authUser.name, authUser.role, '기기 모델 수정', id + ' (' + (model.modelName || '') + ')');
      return { id: id };
    }
  }

  sheet.appendRow([
    id,
    model.deviceType || '',
    model.brand || '',
    model.manufacturer || '',
    model.modelName || '',
    model.purchaseYear || '',
    compStr,
    model.note || '',
  ]);
  appendAuditLog_(authUser.name, authUser.role, '기기 모델 등록', id + ' (' + (model.modelName || '') + ')');
  return { id: id };
}

function handleDeleteDeviceModel_(payload, authUser) {
  const modelId = String(payload.modelId || '').trim();
  const devRows = readDevicesAsObjects_();
  const usedCount = devRows.filter(function (d) {
    return String(d.modelId || '') === modelId;
  }).length;
  if (usedCount > 0) {
    throw new Error('사용 중인 기기 ' + usedCount + '대 있음 — 연결된 기기의 모델을 먼저 변경해 주세요.');
  }

  const sheet = getSheet_('DeviceModels');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);
  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.id]) === modelId) {
      sheet.deleteRow(r + 1);
      appendAuditLog_(authUser.name, authUser.role, '기기 모델 삭제', modelId);
      return { deleted: modelId };
    }
  }
  throw new Error('기기 모델을 찾을 수 없습니다: ' + modelId);
}

/**
 * 학년별 기기 모델 일괄 지정 (단일 setValues() 배치 쓰기 + 1행 헤더 1:1 매칭)
 * payload.assignments: [{ grade: 1|2|3, modelId: 'MDL-...' }]
 * payload.syncComponents: boolean (기본 true — 모델 기본 구성품 동기화, handedOut 기존값 유지)
 */
function handleBulkAssignDeviceModelsByGrade_(payload, authUser) {
  const rawAssignments = Array.isArray(payload.assignments) ? payload.assignments : [];
  const syncComponents = payload.syncComponents !== false;

  const modelRows = readSheetAsObjects_('DeviceModels');
  const modelMap = {};
  for (let i = 0; i < modelRows.length; i++) {
    const m = modelRows[i];
    const id = String(m.id || '').trim();
    if (!id) continue;
    modelMap[id] = {
      id: id,
      deviceType: String(m.deviceType || '').trim(),
      brand: String(m.brand || '').trim(),
      manufacturer: String(m.manufacturer || '').trim(),
      modelName: String(m.modelName || '').trim(),
      purchaseYear: sanitizePurchaseYearGas_(m.purchaseYear),
      defaultComponents: normalizeComponentsGas_(m.defaultComponents),
    };
  }

  const assignmentByGrade = {};
  for (let i = 0; i < rawAssignments.length; i++) {
    const item = rawAssignments[i] || {};
    const gradeNum = toNullableIntGas_(item.grade);
    const modelId = String(item.modelId || '').trim();
    if (!gradeNum || !modelId) continue;
    if (!modelMap[modelId]) {
      throw new Error('등록되지 않은 기기 모델입니다: ' + modelId);
    }
    assignmentByGrade[gradeNum] = modelMap[modelId];
  }

  const targetGrades = Object.keys(assignmentByGrade);
  if (targetGrades.length === 0) {
    throw new Error('일괄 지정할 학년과 기기 모델을 1개 이상 선택해 주세요.');
  }

  const sheet = getSheet_('Devices');
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) {
    return { updatedCount: 0, perGrade: {} };
  }

  const headers = values[0];
  const idxMap = buildDeviceHeaderIndex_(headers);
  const now = new Date().toISOString();
  const perGrade = {};
  let updatedCount = 0;

  const updatedRows = values.slice(1).map(function (row) {
    const padded = padRowToLength_(row, headers.length);
    const deviceIdVal = idxMap.deviceId !== undefined ? String(padded[idxMap.deviceId] || '').trim() : '';
    const sidVal = idxMap.studentId !== undefined ? String(padded[idxMap.studentId] || '').trim() : '';
    const nameVal = idxMap.studentName !== undefined ? String(padded[idxMap.studentName] || '').trim() : '';
    const ipVal = idxMap.ip !== undefined ? String(padded[idxMap.ip] || '').trim() : '';
    if (!deviceIdVal && !sidVal && !nameVal && !ipVal) {
      return padded;
    }

    const parsedSid = parseStudentIdGas_(sidVal);
    const rowGrade =
      (idxMap.grade !== undefined ? toNullableIntGas_(padded[idxMap.grade]) : null) ||
      parsedSid.grade;

    if (!rowGrade || !assignmentByGrade[rowGrade]) {
      return padded;
    }

    const model = assignmentByGrade[rowGrade];
    const resolvedModelLabel = String(model.modelName || model.deviceType || '').trim();
    const patch = {
      modelId: model.id,
      deviceType: resolvedModelLabel,
      purchaseYear: model.purchaseYear,
      brand: model.brand,
      manufacturer: model.manufacturer,
      modelName: model.modelName || resolvedModelLabel,
      updatedAt: now,
    };

    if (syncComponents && idxMap.components !== undefined) {
      let existingHandedOut = true;
      const locVal = idxMap.location !== undefined ? String(padded[idxMap.location] || '').trim() : '교실';
      if (locVal && locVal !== '교실') {
        existingHandedOut = false;
      }
      const rawComp = padded[idxMap.components];
      if (rawComp) {
        try {
          const parsedComp = JSON.parse(String(rawComp));
          if (parsedComp && typeof parsedComp.handedOut === 'boolean') {
            existingHandedOut = parsedComp.handedOut;
          }
        } catch (_) {}
      }
      const joined = normalizeComponentsGas_(model.defaultComponents).join(' ');
      patch.components = JSON.stringify({
        pen: joined.indexOf('펜') !== -1,
        case:
          joined.indexOf('케이스') !== -1 ||
          joined.indexOf('키보드') !== -1 ||
          joined.indexOf('파우치') !== -1,
        charger: joined.indexOf('충전기') !== -1,
        handedOut: existingHandedOut,
      });
    }

    updatedCount++;
    perGrade[rowGrade] = (perGrade[rowGrade] || 0) + 1;
    return applyDevicePatchByHeaders_(headers, padded, patch, now);
  });

  if (updatedCount > 0) {
    sheet.getRange(2, 1, updatedRows.length, headers.length).setValues(updatedRows);
  }

  const summaryParts = targetGrades
    .sort(function (a, b) {
      return Number(a) - Number(b);
    })
    .map(function (g) {
      const m = assignmentByGrade[g];
      const cnt = perGrade[g] || 0;
      const yearLabel = m.purchaseYear ? m.purchaseYear + '년형 ' : '';
      return g + '학년→' + yearLabel + (m.modelName || m.deviceType) + '(' + cnt + '대)';
    });

  appendAuditLog_(
    authUser.name,
    authUser.role,
    '학년별 기기 모델 일괄 지정',
    '총 ' + updatedCount + '대 반영 · ' + summaryParts.join(', ')
  );

  return { updatedCount: updatedCount, perGrade: perGrade };
}

const CHARGER_HEADER_ALIASES = {
  chargerId: ['chargerid', '관리번호', '자산번호'],
  purchaseYear: ['purchaseyear', '연도', '도입연도', '도입년도'],
  chargerType: ['chargertype', '충전함종류', '종류'],
  manufacturer: ['manufacturer', '제조사', '브랜드'],
  modelName: ['modelname', '모델명', '모델'],
  serial: ['serial', 'serialnumber', '시리얼번호', '시리얼', '일련번호', 's/n', 'sn'],
  capacity: ['capacity', '수납가능대수', '수납대수', '용량'],
  location: ['location', '학년/반', '학년반', '위치', '배치위치'],
  grade: ['grade', '학년'],
  classNum: ['classnum', '반'],
  status: ['status', '상태'],
  note: ['note', '비고', '메모'],
};

function normalizeChargerHeaderKey_(raw) {
  return String(raw || '')
    .replace(/[\uFEFF\u00A0]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function buildChargerHeaderIndex_(headers) {
  const idx = {};
  for (let i = 0; i < headers.length; i++) {
    const norm = normalizeChargerHeaderKey_(headers[i]);
    if (!norm) continue;
    const keys = Object.keys(CHARGER_HEADER_ALIASES);
    for (let k = 0; k < keys.length; k++) {
      const canonical = keys[k];
      if (idx[canonical] === undefined && CHARGER_HEADER_ALIASES[canonical].indexOf(norm) !== -1) {
        idx[canonical] = i;
        break;
      }
    }
  }
  return idx;
}

function ensureChargerHeaders_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').replace(/^\uFEFF/, '').trim();
  });
  const idx = buildChargerHeaderIndex_(headers);
  let added = false;
  if (idx.serial === undefined) {
    headers.push('serial');
    added = true;
  }
  if (added) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return headers;
}

function formatChargerSerialColumnAsText_(sheet, idx, totalRows) {
  if (idx.serial === undefined || totalRows <= 0) return;
  sheet.getRange(2, idx.serial + 1, totalRows, 1).setNumberFormat('@');
}

function writeChargerFieldsByHeader_(rowArr, idx, charger, fallbackId) {
  const chargerId = String(charger.chargerId || fallbackId || '').trim();
  const rawLoc = String(charger.location || '').trim();
  let loc = rawLoc || (charger.grade && charger.classNum ? '교실' : '미지정');
  let gradeVal = charger.grade;
  let classVal = charger.classNum;
  const korClassMatch = loc.match(/(\d+)\s*학년\s*(\d+)\s*반/);
  if (korClassMatch) {
    loc = '교실';
    gradeVal = Number(korClassMatch[1]);
    classVal = Number(korClassMatch[2]);
  }
  const isClassroom = loc === '교실';
  const yearMatch = String(charger.purchaseYear || '').match(/(19|20)\d{2}/);
  const yearNum = yearMatch ? Number(yearMatch[0]) : '';
  const setIfPresent = function (key, val) {
    if (idx[key] !== undefined) rowArr[idx[key]] = val;
  };
  setIfPresent('chargerId', chargerId);
  setIfPresent('purchaseYear', yearNum !== '' ? yearNum : '');
  setIfPresent('chargerType', charger.chargerType !== undefined ? String(charger.chargerType || '') : (rowArr[idx.chargerType] || ''));
  setIfPresent('manufacturer', String(charger.manufacturer || '').trim());
  setIfPresent('modelName', String(charger.modelName || '').trim());
  // 앞자리 0('0001' 등) 보존을 위해 문자열로 저장
  const serialText = charger.serial === undefined || charger.serial === null ? '' : String(charger.serial).trim();
  setIfPresent('serial', serialText);
  setIfPresent('capacity', Number(charger.capacity || 0));
  setIfPresent('location', loc);
  setIfPresent('grade', isClassroom ? (gradeVal || '') : '');
  setIfPresent('classNum', isClassroom ? (classVal || '') : '');
  setIfPresent('status', String(charger.status || '정상').trim() || '정상');
  setIfPresent('note', String(charger.note || '').trim());
}

function handleUpsertCharger_(payload, authUser) {
  const charger = payload.charger || {};
  const chargerId = String(charger.chargerId || '').trim();
  if (!chargerId) throw new Error('충전함 관리번호를 입력해 주세요.');
  const lookupId = String(charger.originalChargerId || chargerId).trim();

  const sheet = getSheet_('Chargers');
  const headers = ensureChargerHeaders_(sheet);
  const lastRow = sheet.getLastRow();
  const rows = lastRow >= 1 ? sheet.getRange(1, 1, lastRow, headers.length).getValues() : [headers];
  const idx = buildChargerHeaderIndex_(headers);

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.chargerId]).trim() === lookupId) {
      writeChargerFieldsByHeader_(rows[r], idx, charger, chargerId);
      formatChargerSerialColumnAsText_(sheet, idx, rows.length - 1);
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([rows[r]]);
      appendAuditLog_(authUser.name, authUser.role, '충전함 정보 수정', chargerId + ' (' + (charger.modelName || '') + ')');
      return { chargerId: chargerId };
    }
  }

  const newRow = new Array(headers.length).fill('');
  writeChargerFieldsByHeader_(newRow, idx, charger, chargerId);
  formatChargerSerialColumnAsText_(sheet, idx, rows.length);
  sheet.getRange(rows.length + 1, 1, 1, headers.length).setValues([newRow]);
  appendAuditLog_(authUser.name, authUser.role, '충전함 등록', chargerId + ' (' + (charger.modelName || '') + ')');
  return { chargerId: chargerId };
}

function handleBulkUpsertChargers_(payload, authUser) {
  const items = Array.isArray(payload.chargers) ? payload.chargers : [];
  if (items.length === 0) throw new Error('등록할 충전함 데이터가 없습니다.');

  const sheet = getSheet_('Chargers');
  const headers = ensureChargerHeaders_(sheet);
  const lastRow = sheet.getLastRow();
  const rows = lastRow >= 1 ? sheet.getRange(1, 1, lastRow, headers.length).getValues() : [headers];
  const idx = buildChargerHeaderIndex_(headers);

  const rowMap = {};
  for (let r = 1; r < rows.length; r++) {
    const existingId = String(rows[r][idx.chargerId] || '').trim();
    if (existingId) rowMap[existingId] = r;
  }

  let addedCount = 0;
  let updatedCount = 0;
  const rowsToAppend = [];

  for (let i = 0; i < items.length; i++) {
    const c = items[i] || {};
    const chargerId = String(c.chargerId || '').trim();
    if (!chargerId) continue;

    if (rowMap[chargerId] !== undefined) {
      const rIdx = rowMap[chargerId];
      writeChargerFieldsByHeader_(rows[rIdx], idx, c, chargerId);
      updatedCount += 1;
    } else {
      const newRow = new Array(headers.length).fill('');
      writeChargerFieldsByHeader_(newRow, idx, c, chargerId);
      rowsToAppend.push(newRow);
      rowMap[chargerId] = -1;
      addedCount += 1;
    }
  }

  const finalDataRows = (rows.length - 1) + rowsToAppend.length;
  formatChargerSerialColumnAsText_(sheet, idx, finalDataRows);

  if (rows.length > 1) {
    sheet.getRange(2, 1, rows.length - 1, headers.length).setValues(rows.slice(1));
  }
  if (rowsToAppend.length > 0) {
    sheet.getRange(rows.length + 1, 1, rowsToAppend.length, headers.length).setValues(rowsToAppend);
  }

  appendAuditLog_(
    authUser.name,
    authUser.role,
    '충전함 일괄 등록',
    '신규 ' + addedCount + '건 / 수정 ' + updatedCount + '건 (총 ' + (addedCount + updatedCount) + '건)'
  );
  return { addedCount: addedCount, updatedCount: updatedCount };
}

function handleDeleteCharger_(payload, authUser) {
  const chargerId = String(payload.chargerId || '').trim();
  const sheet = getSheet_('Chargers');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);
  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.chargerId]) === chargerId) {
      sheet.deleteRow(r + 1);
      appendAuditLog_(authUser.name, authUser.role, '충전함 삭제', chargerId);
      return { deleted: chargerId };
    }
  }
  throw new Error('충전함을 찾을 수 없습니다: ' + chargerId);
}

function handleUpdateConfig_(payload, authUser) {
  const key = String(payload.key || '').trim();
  const value = String(payload.value || '').trim();
  if (!key) throw new Error('설정 키가 필요합니다.');
  setConfigValue_(key, value);

  // 시트에 대소문자/별칭 키(commonWifiId / COMMON_WIFI_ID 등)가 함께 있을 경우 동기화
  const aliasPairs = {
    COMMON_WIFI_ID: 'commonWifiId',
    commonWifiId: 'COMMON_WIFI_ID',
    COMMON_WIFI_PW: 'commonWifiPw',
    commonWifiPw: 'COMMON_WIFI_PW',
  };
  const aliasKey = aliasPairs[key];
  if (aliasKey) {
    const existingConfig = getConfigMap_();
    if (Object.prototype.hasOwnProperty.call(existingConfig, aliasKey)) {
      setConfigValue_(aliasKey, value);
    }
  }

  appendAuditLog_(authUser.name, authUser.role, '시스템 설정 변경', key + ' 업데이트');
  return { key: key, value: value };
}

function handleUpdateDistributionPolicy_(payload, authUser) {
  const mode = String(payload.distributionMode || 'ALL');
  const classSettings = payload.classSettings || [];
  setConfigValue_('DISTRIBUTION_MODE', mode);

  const sheet = getSheet_('ClassSettings');
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.deleteRows(2, lastRow - 1);
  }
  if (classSettings.length > 0) {
    const rows = classSettings.map(function (cs) {
      return [
        String(cs.key || cs.grade + '-' + cs.classNum),
        Number(cs.grade),
        Number(cs.classNum),
        Boolean(cs.hasClassroomPc),
        Boolean(cs.isTargetClass),
        String(cs.note || ''),
      ];
    });
    sheet.getRange(2, 1, rows.length, SHEET_SCHEMAS.ClassSettings.length).setValues(rows);
  }

  appendAuditLog_(
    authUser.name,
    authUser.role,
    '배부 정책·대상 학급 변경',
    '모드=' + mode + ', 학급수=' + classSettings.length
  );
  return { distributionMode: mode, count: classSettings.length };
}

function getKstDateKeyGas_(date) {
  return Utilities.formatDate(date || new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function isAutoBackupEnabledGas_(config) {
  const raw = String((config && (config.autoBackupEnabled || config.AUTO_BACKUP_ENABLED)) || '')
    .trim()
    .toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes';
}

function shouldTriggerAutoBackupGas_(action, payload) {
  if (!AUTO_BACKUP_TRIGGER_ACTIONS_GAS[action]) return false;
  if (action === 'updateConfig') {
    const key = String((payload && payload.key) || '').trim();
    if (!key || BACKUP_META_CONFIG_KEYS_GAS[key]) {
      return false;
    }
  }
  return true;
}

function readBackupHistoryGas_(config) {
  const cfg = config || getConfigMap_();
  const raw = cfg.backupHistory || cfg.BACKUP_HISTORY || '[]';
  let parsed = [];
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    parsed = [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(function (item) {
      return item && typeof item === 'object' && (item.id || item.fileId) && item.fileName;
    })
    .map(function (item) {
      const fileName = String(item.fileName || '').trim();
      const rawType = String(item.type || '').trim().toUpperCase();
      const type =
        rawType === 'AUTO' || rawType === 'MANUAL'
          ? rawType
          : /_AUTO_/i.test(fileName)
          ? 'AUTO'
          : 'MANUAL';
      const fileId = String(item.fileId || item.id).trim();
      return {
        id: String(item.id || fileId).trim(),
        fileId: fileId,
        fileName: fileName,
        url: String(item.url || '').trim(),
        type: type,
        createdAt: String(item.createdAt || '').trim() || new Date().toISOString(),
        actor: String(item.actor || '관리자').trim() || '관리자',
      };
    })
    .sort(function (a, b) {
      const ta = new Date(a.createdAt).getTime();
      const tb = new Date(b.createdAt).getTime();
      if (!isNaN(ta) && !isNaN(tb) && ta !== tb) return tb - ta;
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });
}

function writeBackupHistoryGas_(records) {
  setConfigValue_('backupHistory', JSON.stringify(records || []));
}

/**
 * AUTO 백업만 총 5개(AUTO_BACKUP_MAX_RETENTION) 유지, 초과 시 가장 오래된 AUTO부터 순차 삭제.
 * MANUAL 백업은 절대 삭제 대상에 포함되지 않습니다.
 */
function applyAutoBackupRetentionGas_(records) {
  const sorted = (records || []).slice().sort(function (a, b) {
    const ta = new Date(a.createdAt).getTime();
    const tb = new Date(b.createdAt).getTime();
    if (!isNaN(ta) && !isNaN(tb) && ta !== tb) return tb - ta;
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });

  const autoRecords = sorted.filter(function (r) {
    return r.type === 'AUTO';
  });
  const prunedIds = {};
  const prunedList = [];

  if (autoRecords.length > AUTO_BACKUP_MAX_RETENTION) {
    const overflow = autoRecords.slice(AUTO_BACKUP_MAX_RETENTION).reverse();
    overflow.forEach(function (rec) {
      prunedIds[rec.id] = true;
      prunedList.push(rec);
      try {
        if (rec.fileId) {
          DriveApp.getFileById(rec.fileId).setTrashed(true);
        }
      } catch (e) {
        // 이미 삭제되었거나 접근 불가한 파일은 무시
      }
    });
  }

  const kept = sorted.filter(function (r) {
    return !(r.type === 'AUTO' && prunedIds[r.id]);
  });

  return { kept: kept, pruned: prunedList };
}

/**
 * 데이터 변경 직후 자동 백업 조건(ON, 1시간 쿨다운, KST 일 최대 5개)을 확인해 안전하게 실행합니다.
 * 백업 실패가 발생해도 본 데이터 저장 응답을 절대 중단시키지 않습니다.
 */
function tryRunAutoBackupIfEligible_(actor, role) {
  try {
    const config = getConfigMap_();
    if (!isAutoBackupEnabledGas_(config)) return null;

    const folderId = String(config.BACKUP_FOLDER_ID || '').trim();
    if (!folderId) return null;

    const now = new Date();
    const nowMs = now.getTime();

    if (config.LAST_AUTO_BACKUP_AT) {
      const lastTs = new Date(config.LAST_AUTO_BACKUP_AT).getTime();
      if (!isNaN(lastTs) && nowMs - lastTs >= 0 && nowMs - lastTs < AUTO_BACKUP_COOLDOWN_MS) {
        return null;
      }
    }

    const todayKst = getKstDateKeyGas_(now);
    const storedDate = String(config.AUTO_BACKUP_DAILY_DATE || '').trim();
    const storedCount = parseInt(String(config.AUTO_BACKUP_DAILY_COUNT || '0'), 10);
    const todayCount =
      storedDate === todayKst && !isNaN(storedCount) && storedCount > 0 ? storedCount : 0;

    if (todayCount >= AUTO_BACKUP_DAILY_LIMIT) {
      return null;
    }

    const res = performSpreadsheetBackup_(actor || '시스템', role || 'ADMIN', false);
    SpreadsheetApp.flush();
    return res;
  } catch (e) {
    return null;
  }
}

/**
 * Config 탭의 BACKUP_FOLDER_ID를 직접 참조하여 백업 사본을 생성합니다.
 * - isManual=true  : type='MANUAL', 1시간 수동 쿨다운 강제, 자동 롤링 삭제 제외
 * - isManual=false : type='AUTO', KST 일일 카운트 갱신 및 총 5개 AUTO 롤링 삭제 적용
 */
function performSpreadsheetBackup_(actor, role, isManual) {
  const config = getConfigMap_();
  const folderId = String(config.BACKUP_FOLDER_ID || '').trim();
  if (!folderId) {
    throw new Error('Config 탭에 BACKUP_FOLDER_ID가 설정되어 있지 않습니다.');
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const backupType = isManual ? 'MANUAL' : 'AUTO';

  if (isManual && config.LAST_MANUAL_BACKUP_AT) {
    const lastTs = new Date(config.LAST_MANUAL_BACKUP_AT).getTime();
    const diff = now.getTime() - lastTs;
    if (!isNaN(lastTs) && diff < MANUAL_BACKUP_COOLDOWN_MS) {
      const remainMin = Math.ceil((MANUAL_BACKUP_COOLDOWN_MS - diff) / 60000);
      throw new Error('수동 백업은 1시간 쿨다운이 적용됩니다. 약 ' + remainMin + '분 후 다시 시도해 주세요.');
    }
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const folder = DriveApp.getFolderById(folderId);
  const stamp = Utilities.formatDate(now, 'Asia/Seoul', 'yyyyMMdd_HHmmss');
  const copyName = ss.getName() + '_BACKUP_' + backupType + '_' + stamp;
  const copiedFile = DriveApp.getFileById(ss.getId()).makeCopy(copyName, folder);

  const newRecord = {
    id: copiedFile.getId(),
    fileId: copiedFile.getId(),
    fileName: copyName,
    url: copiedFile.getUrl(),
    type: backupType,
    createdAt: nowIso,
    actor: actor || '관리자',
  };

  const existing = readBackupHistoryGas_(config);
  const merged = [newRecord].concat(
    existing.filter(function (r) {
      return r.fileId !== newRecord.fileId && r.id !== newRecord.id;
    })
  );

  let prunedCount = 0;
  if (isManual) {
    setConfigValue_('LAST_MANUAL_BACKUP_AT', nowIso);
    writeBackupHistoryGas_(merged);
  } else {
    const todayKst = getKstDateKeyGas_(now);
    const storedDate = String(config.AUTO_BACKUP_DAILY_DATE || '').trim();
    const storedCount = parseInt(String(config.AUTO_BACKUP_DAILY_COUNT || '0'), 10);
    const nextDailyCount =
      storedDate === todayKst && !isNaN(storedCount) && storedCount > 0 ? storedCount + 1 : 1;

    const retention = applyAutoBackupRetentionGas_(merged);
    prunedCount = retention.pruned.length;

    setConfigValue_('LAST_AUTO_BACKUP_AT', nowIso);
    setConfigValue_('AUTO_BACKUP_DAILY_DATE', todayKst);
    setConfigValue_('AUTO_BACKUP_DAILY_COUNT', String(nextDailyCount));
    writeBackupHistoryGas_(retention.kept);
  }

  const prunedNote =
    prunedCount > 0 ? ', 오래된 자동 백업 ' + prunedCount + '건 자동 삭제' : '';
  appendAuditLog_(
    actor,
    role,
    isManual ? '수동 백업 실행' : '자동 백업 실행',
    copyName + ' (fileId=' + copiedFile.getId() + prunedNote + ')'
  );

  return {
    fileName: copyName,
    fileId: copiedFile.getId(),
    url: copiedFile.getUrl(),
    type: backupType,
    backedUpAt: nowIso,
    prunedCount: prunedCount,
  };
}

/**
 * 관리자: Google Drive 백업 폴더와 Config.backupHistory를 동기화하여 백업 목록을 반환합니다.
 */
function handleListBackups_() {
  const config = getConfigMap_();
  const existing = readBackupHistoryGas_(config);
  const folderId = String(config.BACKUP_FOLDER_ID || '').trim();
  if (!folderId) {
    return { backups: existing };
  }

  try {
    const folder = DriveApp.getFolderById(folderId);
    const files = folder.getFiles();
    const byId = {};
    existing.forEach(function (rec) {
      byId[rec.fileId] = rec;
    });

    const synced = [];
    while (files.hasNext()) {
      const file = files.next();
      if (file.isTrashed()) continue;
      const fid = file.getId();
      const fname = file.getName();
      if (!/_BACKUP_/i.test(fname) && !byId[fid]) continue;

      const meta = byId[fid];
      const inferredType = meta
        ? meta.type
        : /_AUTO_/i.test(fname)
        ? 'AUTO'
        : 'MANUAL';
      synced.push({
        id: fid,
        fileId: fid,
        fileName: fname,
        url: file.getUrl(),
        type: inferredType,
        createdAt: meta ? meta.createdAt : file.getDateCreated().toISOString(),
        actor: meta ? meta.actor : '관리자',
      });
    }

    synced.sort(function (a, b) {
      const ta = new Date(a.createdAt).getTime();
      const tb = new Date(b.createdAt).getTime();
      if (!isNaN(ta) && !isNaN(tb) && ta !== tb) return tb - ta;
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });

    writeBackupHistoryGas_(synced);
    return { backups: synced };
  } catch (e) {
    return { backups: existing };
  }
}

/**
 * 관리자: 선택한 백업 스프레드시트로부터 운영 시트 데이터를 복원합니다.
 * 백업 메타데이터(BACKUP_FOLDER_ID, autoBackupEnabled, backupHistory 등)와 AuditLogs는 보존합니다.
 */
function handleRestoreBackup_(payload, authUser) {
  const fileId = String((payload && (payload.fileId || payload.backupId)) || '').trim();
  if (!fileId) {
    throw new Error('복원할 백업 파일 ID가 필요합니다.');
  }

  const backupSs = SpreadsheetApp.openById(fileId);
  const targetSs = SpreadsheetApp.getActiveSpreadsheet();
  const fileName = backupSs.getName();

  const dataSheetNames = [
    'Users',
    'Students',
    'DeviceModels',
    'Chargers',
    'ClassSettings',
    'Devices',
    'Inspections',
    'Issues',
  ];

  dataSheetNames.forEach(function (sheetName) {
    const srcSheet = backupSs.getSheetByName(sheetName);
    if (!srcSheet) return;
    let dstSheet = targetSs.getSheetByName(sheetName);
    if (!dstSheet) {
      dstSheet = targetSs.insertSheet(sheetName);
    }
    const lastRow = srcSheet.getLastRow();
    const lastCol = srcSheet.getLastColumn();
    dstSheet.clearContents();
    if (lastRow > 0 && lastCol > 0) {
      const values = srcSheet.getRange(1, 1, lastRow, lastCol).getValues();
      dstSheet.getRange(1, 1, lastRow, lastCol).setValues(values);
    }
  });

  // Config 시트는 백업 설정/이력을 보존하면서 운영 설정 키만 복원
  const srcConfigSheet = backupSs.getSheetByName('Config');
  if (srcConfigSheet && srcConfigSheet.getLastRow() > 1) {
    const rows = srcConfigSheet.getRange(2, 1, srcConfigSheet.getLastRow() - 1, 2).getValues();
    rows.forEach(function (row) {
      const k = String(row[0] || '').trim();
      const v = row[1] === null || row[1] === undefined ? '' : String(row[1]);
      if (k && !BACKUP_META_CONFIG_KEYS_GAS[k]) {
        setConfigValue_(k, v);
      }
    });
  }

  appendAuditLog_(
    authUser.name,
    authUser.role,
    '백업 복원',
    fileName + ' (fileId=' + fileId + ') 시점으로 데이터 복원'
  );

  return { fileId: fileId, fileName: fileName, restoredAt: new Date().toISOString() };
}

/**
 * 관리자: 선택한 백업 파일을 Google Drive 휴지통으로 이동하고 backupHistory에서 제거합니다.
 */
function handleDeleteBackup_(payload, authUser) {
  const fileId = String((payload && (payload.fileId || payload.backupId)) || '').trim();
  if (!fileId) {
    throw new Error('삭제할 백업 파일 ID가 필요합니다.');
  }

  const config = getConfigMap_();
  const existing = readBackupHistoryGas_(config);
  const found = existing.find(function (r) {
    return r.fileId === fileId || r.id === fileId;
  });
  let fileName = found ? found.fileName : fileId;

  try {
    const file = DriveApp.getFileById(fileId);
    fileName = file.getName() || fileName;
    file.setTrashed(true);
  } catch (e) {
    // 이미 Drive에서 삭제된 파일이라도 목록에서 정리
  }

  const nextHistory = existing.filter(function (r) {
    return r.fileId !== fileId && r.id !== fileId;
  });
  writeBackupHistoryGas_(nextHistory);

  appendAuditLog_(
    authUser.name,
    authUser.role,
    '백업 삭제',
    fileName + ' (fileId=' + fileId + ')'
  );

  return { fileId: fileId, fileName: fileName };
}

/* ==================== Helpers ==================== */

function isClassTargetInGas_(grade, classNum, classSettings, mode) {
  if (grade === '' || classNum === '' || grade === null || classNum === null) return false;
  if (mode === 'ALL') return true;
  if (mode === 'FRESHMAN_ONLY') return Number(grade) === 1;
  const key = Number(grade) + '-' + Number(classNum);
  const found = classSettings.find(function (cs) {
    return String(cs.key) === key;
  });
  return found ? found.isTargetClass === true || String(found.isTargetClass).toLowerCase() === 'true' : false;
}

function buildHubSummary_() {
  const devices = readDevicesAsObjects_();
  const inspections = readSheetAsObjects_('Inspections');
  const issues = readSheetAsObjects_('Issues');
  const classSettings = readSheetAsObjects_('ClassSettings');
  const config = getConfigMap_();
  const mode = String(config.DISTRIBUTION_MODE || 'ALL');

  const targetDevices = devices.filter(function (d) {
    if (String(d.location) !== '교실') return true;
    return isClassTargetInGas_(d.grade, d.classNum, classSettings, mode);
  });

  const targetDeviceIds = {};
  targetDevices.forEach(function (d) {
    targetDeviceIds[String(d.deviceId)] = true;
  });

  const inspectedIds = {};
  inspections.forEach(function (insp) {
    if (insp.deviceId && targetDeviceIds[String(insp.deviceId)]) {
      inspectedIds[String(insp.deviceId)] = true;
    }
  });

  const openIssues = issues.filter(function (i) {
    return String(i.status) !== '완료' && targetDeviceIds[String(i.deviceId)];
  }).length;

  const isUnassignedRow_ = function (d) {
    return (
      String(d.status || '').trim() === '미배정' ||
      /^UNASSIGNED-/i.test(String(d.deviceId || '').trim())
    );
  };

  const ipCounts = {};
  targetDevices.forEach(function (d) {
    if (isUnassignedRow_(d)) return;
    const ip = String(d.ip || '').trim();
    if (ip) ipCounts[ip] = (ipCounts[ip] || 0) + 1;
  });

  let ipWarnings = 0;
  targetDevices.forEach(function (d) {
    if (isUnassignedRow_(d)) return;
    const ip = String(d.ip || '').trim();
    const missing = !ip && String(d.location) === '교실';
    const invalid = ip && !isValidIpv4_(ip);
    const duplicate = ip && ipCounts[ip] > 1;
    if (missing || invalid || duplicate) ipWarnings++;
  });

  return {
    totalDevices: targetDevices.length,
    inspectedCount: Object.keys(inspectedIds).length,
    openIssues: openIssues,
    ipWarnings: ipWarnings,
    dataVersion: config.dataVersion || '',
  };
}

function buildBootstrapPayload_() {
  const config = getConfigMap_();
  if (!config.DISTRIBUTION_MODE) config.DISTRIBUTION_MODE = 'ALL';
  const users = readSheetAsObjects_('Users').map(stripPin_);
  const students = readSheetAsObjects_('Students').map(function (s) {
    return {
      studentId: String(s.studentId || ''),
      grade: Number(s.grade),
      classNum: Number(s.classNum),
      studentNo: Number(s.studentNo),
      name: String(s.name || ''),
      status: String(s.status || '재학'),
      note: String(s.note || ''),
      statusUpdatedAt: String(s.statusUpdatedAt || ''),
    };
  });
  const deviceModels = readSheetAsObjects_('DeviceModels').map(function (m) {
    return {
      id: String(m.id || ''),
      deviceType: String(m.deviceType || ''),
      brand: String(m.brand || ''),
      manufacturer: String(m.manufacturer || ''),
      modelName: String(m.modelName || ''),
      purchaseYear: m.purchaseYear === '' ? null : Number(m.purchaseYear),
      defaultComponents: normalizeComponentsGas_(m.defaultComponents),
      note: String(m.note || ''),
    };
  });
  const chargerSheet = getSheet_('Chargers');
  const chargerValues = chargerSheet.getDataRange().getDisplayValues();
  const chargers = [];
  if (chargerValues.length > 1) {
    const cIdx = buildChargerHeaderIndex_(chargerValues[0]);
    for (let i = 1; i < chargerValues.length; i++) {
      const row = chargerValues[i];
      const getC = function (key) {
        return cIdx[key] !== undefined ? String(row[cIdx[key]] || '').trim() : '';
      };
      const chargerId = getC('chargerId');
      if (!chargerId) continue;
      const rawLoc = getC('location');
      let loc = rawLoc;
      let gradeNum = getC('grade') === '' ? null : Number(getC('grade'));
      let classNum = getC('classNum') === '' ? null : Number(getC('classNum'));
      const korMatch = rawLoc.match(/(\d+)\s*학년\s*(\d+)\s*반/);
      if (korMatch) {
        loc = '교실';
        gradeNum = Number(korMatch[1]);
        classNum = Number(korMatch[2]);
      } else if (!loc) {
        loc = gradeNum && classNum ? '교실' : '미지정';
      }
      const isClassroom = loc === '교실';
      const yearMatch = getC('purchaseYear').match(/(19|20)\d{2}/);
      chargers.push({
        chargerId: chargerId,
        purchaseYear: yearMatch ? Number(yearMatch[0]) : null,
        chargerType: getC('chargerType'),
        manufacturer: getC('manufacturer'),
        modelName: getC('modelName'),
        serial: getC('serial'),
        capacity: Number(getC('capacity').replace(/[^\d]/g, '') || 0),
        location: loc,
        grade: !isClassroom ? null : gradeNum,
        classNum: !isClassroom ? null : classNum,
        status: getC('status') || '정상',
        note: getC('note'),
      });
    }
  }
  const classSettings = readSheetAsObjects_('ClassSettings').map(function (cs) {
    return {
      key: String(cs.key || cs.grade + '-' + cs.classNum),
      grade: Number(cs.grade),
      classNum: Number(cs.classNum),
      hasClassroomPc: cs.hasClassroomPc === true || String(cs.hasClassroomPc).toLowerCase() === 'true',
      isTargetClass: cs.isTargetClass === true || String(cs.isTargetClass).toLowerCase() === 'true',
      note: String(cs.note || ''),
    };
  });
  const devices = readDevicesAsObjects_();

  const inspections = readSheetAsObjects_('Inspections').map(function (r) {
    return {
      inspectedAt: String(r.inspectedAt || ''),
      grade: Number(r.grade),
      classNum: Number(r.classNum),
      deviceId: String(r.deviceId || ''),
      inspector: String(r.inspector || ''),
      chargerStatus: String(r.chargerStatus || '정상'),
      deviceStatus: String(r.deviceStatus || '정상'),
      memo: String(r.memo || ''),
    };
  });

  const issues = readSheetAsObjects_('Issues');
  const auditLogs = readSheetAsObjects_('AuditLogs').reverse().slice(0, 200);

  return {
    users: users,
    students: students,
    deviceModels: deviceModels,
    chargers: chargers,
    classSettings: classSettings,
    devices: devices,
    inspections: inspections,
    issues: issues,
    auditLogs: auditLogs,
    config: config,
    dataVersion: config.dataVersion || '',
  };
}

function appendAuditLog_(actor, role, action, detail) {
  const sheet = getSheet_('AuditLogs');
  sheet.appendRow([new Date().toISOString(), actor, role, action, detail]);
}

function bumpDataVersion_() {
  const version = new Date().toISOString();
  setConfigValue_('dataVersion', version);
  return version;
}

function verifyActor_(actor, role) {
  const users = readSheetAsObjects_('Users');
  return (
    users.find(function (u) {
      return String(u.name) === actor && String(u.role) === role;
    }) || null
  );
}

function requireAdmin_(authUser) {
  if (!authUser || authUser.role !== 'ADMIN') {
    throw new Error('최고관리자 권한이 필요한 작업입니다.');
  }
}

function getRolePermissionsForActor_(authUser) {
  if (!authUser) {
    return {
      viewAllClasses: false,
      checkStatusAndComponents: false,
      editDeviceInfo: false,
      exportData: false,
    };
  }
  if (authUser.role === 'ADMIN') {
    return {
      viewAllClasses: true,
      checkStatusAndComponents: true,
      editDeviceInfo: true,
      exportData: true,
    };
  }
  const defaults = {
    TEACHER: {
      viewAllClasses: false,
      checkStatusAndComponents: true,
      editDeviceInfo: false,
      exportData: false,
    },
    TUTOR: {
      viewAllClasses: true,
      checkStatusAndComponents: true,
      editDeviceInfo: false,
      exportData: false,
    },
  };
  const fallback = defaults[authUser.role] || {
    viewAllClasses: false,
    checkStatusAndComponents: false,
    editDeviceInfo: false,
    exportData: false,
  };
  try {
    const config = getConfigMap_();
    const raw = config.rolePermissions;
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const roleCfg = parsed && typeof parsed === 'object' ? parsed[authUser.role] : null;
    if (!roleCfg || typeof roleCfg !== 'object') return fallback;
    return {
      viewAllClasses:
        typeof roleCfg.viewAllClasses === 'boolean'
          ? roleCfg.viewAllClasses
          : fallback.viewAllClasses,
      checkStatusAndComponents:
        typeof roleCfg.checkStatusAndComponents === 'boolean'
          ? roleCfg.checkStatusAndComponents
          : fallback.checkStatusAndComponents,
      editDeviceInfo:
        typeof roleCfg.editDeviceInfo === 'boolean'
          ? roleCfg.editDeviceInfo
          : fallback.editDeviceInfo,
      exportData:
        typeof roleCfg.exportData === 'boolean' ? roleCfg.exportData : fallback.exportData,
    };
  } catch (err) {
    return fallback;
  }
}

function requireRolePermission_(authUser, permKey, message) {
  if (!authUser) throw new Error('유효하지 않은 사용자 세션입니다.');
  if (authUser.role === 'ADMIN') return;
  const perms = getRolePermissionsForActor_(authUser);
  if (!perms[permKey]) {
    throw new Error(message || '해당 작업에 대한 권한이 없습니다.');
  }
}

function assertClassScopeForActor_(authUser, grade, classNum) {
  if (!authUser) throw new Error('유효하지 않은 사용자 세션입니다.');
  if (authUser.role === 'ADMIN') return;
  const perms = getRolePermissionsForActor_(authUser);
  if (perms.viewAllClasses) return;

  const assignedGrade = Number(authUser.grade);
  const assignedClass = Number(authUser.classNum);
  if (assignedGrade > 0 && assignedClass > 0) {
    if (Number(grade) !== assignedGrade || Number(classNum) !== assignedClass) {
      throw new Error('담당 학급의 데이터만 처리할 수 있습니다.');
    }
    return;
  }
  if (authUser.role === 'TUTOR' && assignedGrade > 0) {
    if (Number(grade) !== assignedGrade) {
      throw new Error('배정 학년의 데이터만 처리할 수 있습니다.');
    }
    return;
  }
  throw new Error('담당 학급의 데이터만 처리할 수 있습니다.');
}

function assertDeviceScopeForActor_(authUser, row, idxMap) {
  if (!authUser) throw new Error('유효하지 않은 사용자 세션입니다.');
  if (authUser.role === 'ADMIN') return;
  let devGrade =
    idxMap.grade !== undefined && row[idxMap.grade] !== '' ? Number(row[idxMap.grade]) : null;
  let devClass =
    idxMap.classNum !== undefined && row[idxMap.classNum] !== ''
      ? Number(row[idxMap.classNum])
      : null;
  if ((!devGrade || !devClass) && idxMap.studentId !== undefined) {
    const parsed = parseStudentIdGas_(String(row[idxMap.studentId] || '').trim());
    if (!devGrade && parsed.grade !== null) devGrade = parsed.grade;
    if (!devClass && parsed.classNum !== null) devClass = parsed.classNum;
  }
  assertClassScopeForActor_(authUser, devGrade, devClass);
}

function getSheet_(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) {
    throw new Error('시트를 찾을 수 없습니다: ' + name + ' (initSheets()를 먼저 실행해 주세요.)');
  }
  return sheet;
}

function readSheetAsObjects_(name) {
  const sheet = getSheet_(name);
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];
  const headers = values[0];
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = values[i][j];
    }
    rows.push(obj);
  }
  return rows;
}

function getConfigMap_() {
  const rows = readSheetAsObjects_('Config');
  const map = {};
  rows.forEach(function (r) {
    if (r.key) map[String(r.key)] = String(r.value || '');
  });
  return map;
}

function setConfigValue_(key, value) {
  const sheet = getSheet_('Config');
  const rows = sheet.getDataRange().getValues();
  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][0]) === key) {
      sheet.getRange(r + 1, 2).setValue(value);
      return;
    }
  }
  sheet.appendRow([key, value]);
}

function buildHeaderIndex_(headers) {
  const map = {};
  headers.forEach(function (h, i) {
    map[String(h).replace(/^\uFEFF/, '').trim()] = i;
  });
  return map;
}

const DEVICE_HEADER_ALIASES = {
  deviceId: ['deviceid', 'assetid', '관리번호', '기기관리번호'],
  serial: ['serial', 'serialnumber', '시리얼번호', '시리얼', 's/n', 'sn'],
  modelId: ['modelid', '모델id'],
  deviceType: [
    'devicetype',
    'devicemodel',
    'model',
    'type',
    '기기종류',
    '기기유형',
    '기기모델',
    '기기모델명',
    '기종',
    '기종명',
    '종류',
    '유형',
    '단말종류',
    '단말기종류',
    '단말모델',
    '단말기모델',
    '단말기명',
    '단말기',
    '디벗종류',
    '디벗모델',
    '기기명',
    '제품명',
    '품명',
    '기기',
    '모델',
  ],
  purchaseYear: ['purchaseyear', '도입연도', '도입년도', '연도'],
  location: ['location', '위치', '배치위치'],
  grade: ['grade', '학년'],
  classNum: ['classnum', 'class', '반'],
  studentNo: ['studentno', '번호'],
  studentId: ['studentid', '학번', '학생번호'],
  studentName: ['studentname', 'name', '이름', '학생명', '성명'],
  email: ['email', 'studentemail', '이메일', '이메일주소', '학생이메일', '메일'],
  enrollmentStatus: ['enrollmentstatus', 'isenrolled', '재학여부', '학적상태', '학적'],
  ip: ['ip', '무선ip', 'ip주소', '무선ip주소'],
  status: ['status', '상태', '기기상태'],
  components: ['components', '구성품'],
  department: ['department', 'dept', 'major', '과', '학과', '전공', '계열'],
  note: ['note', 'notes', 'memo', '비고', '메모'],
  updatedAt: ['updatedat', '수정일', '수정일시', '최종수정일', '갱신일시', '업데이트일시'],
  brand: ['brand', '브랜드'],
  manufacturer: ['manufacturer', '제조사'],
  modelName: ['modelname', '모델명'],
};

function normalizeHeaderKey_(header) {
  let str = String(header === null || header === undefined ? '' : header);
  if (typeof str.normalize === 'function') {
    str = str.normalize('NFC');
  }
  return str
    .replace(/[\uFEFF\u200B-\u200D\u00A0\u3000\s]+/g, '')
    .toLowerCase();
}

function stripHeaderDecorations_(norm) {
  return String(norm || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[:/\-_*·.]/g, '');
}

function isValidPurchaseYearString_(val) {
  return /^\d{4}$/.test(String(val || '').trim());
}

function sanitizePurchaseYearGas_(val) {
  if (val === '' || val === null || val === undefined) return '';
  const str = String(val).trim();
  if (!str) return '';
  const n = Number(str);
  if (isFinite(n) && n >= 1900 && n <= 2100) {
    return Math.floor(n);
  }
  return '';
}

function padRowToLength_(row, len) {
  const out = row ? row.slice(0, len) : [];
  while (out.length < len) out.push('');
  return out;
}

function normalizeEnrollmentStatusGas_(raw, defaultValue) {
  const fallback = defaultValue !== undefined ? String(defaultValue) : '';
  if (raw === true) return 'O';
  if (raw === false) return 'X';
  const trimmed = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!trimmed) return fallback;
  const compact = trimmed.replace(/\s+/g, '');
  const upper = compact.toUpperCase();

  if (
    compact === '×' ||
    compact === '✕' ||
    compact === '✖' ||
    compact === '✘' ||
    compact === 'Ⅹ' ||
    compact === 'ⅹ' ||
    compact === 'Ｘ' ||
    compact === 'ｘ' ||
    upper === 'X' ||
    upper === 'N' ||
    upper === 'FALSE' ||
    compact.indexOf('비재학') !== -1 ||
    compact.indexOf('미재학') !== -1 ||
    compact.indexOf('전출') !== -1 ||
    compact.indexOf('자퇴') !== -1 ||
    compact.indexOf('휴학') !== -1 ||
    compact.indexOf('졸업') !== -1 ||
    compact.indexOf('제적') !== -1
  ) {
    return 'X';
  }

  if (
    compact === '○' ||
    compact === '◯' ||
    compact === '●' ||
    compact === '〇' ||
    compact === 'Ｏ' ||
    compact === 'ｏ' ||
    upper === 'O' ||
    upper === 'Y' ||
    upper === 'TRUE' ||
    compact === '재학' ||
    compact.indexOf('재학') !== -1
  ) {
    return 'O';
  }

  return trimmed;
}


function isDeviceTypeHeaderMatch_(norm) {
  if (!norm) return false;
  const stripped = stripHeaderDecorations_(norm);
  const aliases = DEVICE_HEADER_ALIASES.deviceType;
  if (aliases.indexOf(norm) !== -1 || aliases.indexOf(stripped) !== -1) return true;
  if (norm === '모델id' || norm === 'modelid' || stripped === '모델id' || stripped === 'modelid') {
    return false;
  }
  const keywords = ['기기종류', '종류', '기종', '유형', '모델', '단말', '디벗', 'devicetype', 'devicemodel', 'model'];
  for (let k = 0; k < keywords.length; k++) {
    if (norm.indexOf(keywords[k]) !== -1 || stripped.indexOf(keywords[k]) !== -1) {
      return true;
    }
  }
  return false;
}

/**
 * 단일 헤더 셀 문자열을 표준 Device 필드명으로 1:1 매핑
 */
function resolveDeviceHeaderField_(rawHeader) {
  const norm = normalizeHeaderKey_(rawHeader);
  if (!norm) return null;
  const stripped = stripHeaderDecorations_(norm);
  const keys = Object.keys(DEVICE_HEADER_ALIASES);

  // 1단계: 정확 정규화 일치 우선 (예: deviceId, deviceType, purchaseYear, updatedAt 등)
  for (let k = 0; k < keys.length; k++) {
    const canonical = keys[k];
    if (DEVICE_HEADER_ALIASES[canonical].indexOf(norm) !== -1) {
      return canonical;
    }
  }
  // 2단계: 괄호/장식 제거 후 일치 (예: '기기종류 (모델명)')
  for (let k = 0; k < keys.length; k++) {
    const canonical = keys[k];
    if (DEVICE_HEADER_ALIASES[canonical].indexOf(stripped) !== -1) {
      return canonical;
    }
  }
  // 3단계: 기기종류/모델 계열 부분 키워드 매칭
  if (isDeviceTypeHeaderMatch_(norm)) {
    return 'deviceType';
  }
  return null;
}

/**
 * Devices 시트 1행 헤더 이름을 기준으로 1:1 동적 컬럼 인덱스 맵 생성
 */
function buildDeviceHeaderIndex_(headers) {
  const map = {};
  const rawHeaders = headers || [];

  for (let i = 0; i < rawHeaders.length; i++) {
    const field = resolveDeviceHeaderField_(rawHeaders[i]);
    if (field && map[field] === undefined) {
      map[field] = i;
    }
  }

  // 헤더가 완전히 비어 있거나 인식 가능한 기기 헤더가 전혀 없을 때만 표준 17컬럼 순서로 폴백
  if (map.deviceId === undefined && map.studentId === undefined && map.ip === undefined) {
    const fallback = {};
    SHEET_SCHEMAS.Devices.forEach(function (h, i) {
      fallback[h] = i;
    });
    return fallback;
  }

  if (map.deviceType === undefined && map.modelName !== undefined) {
    map.deviceType = map.modelName;
  }

  // 한글 8컬럼 시트(A:학번, B:이름, C:IP, D:관리번호, E:시리얼번호, F:재학여부, G:기기종류, H:비고)에서
  // G1 헤더가 비어 있는 경우에만 G열(인덱스 6)을 deviceType으로 연결
  const isKorean8ColLayout =
    map.studentId === 0 && map.studentName === 1 && map.ip === 2 && map.deviceId === 3;
  if (map.deviceType === undefined && isKorean8ColLayout && rawHeaders.length > 6) {
    const col6Claimed = Object.keys(map).some(function (k) {
      return map[k] === 6;
    });
    if (!col6Claimed) {
      map.deviceType = 6;
    }
  }

  return map;
}

/**
 * 동일 의미의 컬럼이 중복 존재하는 시트에서도 비어 있지 않은 값을 찾아 읽기 위한 후보 인덱스 맵
 */
function buildDeviceHeaderCandidates_(headers) {
  const map = {};
  const rawHeaders = headers || [];

  for (let i = 0; i < rawHeaders.length; i++) {
    const field = resolveDeviceHeaderField_(rawHeaders[i]);
    if (field) {
      if (!map[field]) map[field] = [];
      map[field].push(i);
    }
  }

  return map;
}

function parseStudentIdGas_(rawSid) {
  const str = String(rawSid === null || rawSid === undefined ? '' : rawSid).trim();
  const digits = str.replace(/\D/g, '');
  const m = /^(\d)(\d{2})(\d{2})$/.exec(digits);
  if (m) {
    const g = Number(m[1]);
    const c = Number(m[2]);
    const n = Number(m[3]);
    return {
      studentId: m[0],
      grade: g > 0 ? g : null,
      classNum: c > 0 ? c : null,
      studentNo: n > 0 ? n : null,
    };
  }
  return {
    studentId: str,
    grade: null,
    classNum: null,
    studentNo: null,
  };
}

function formatStudentIdGas_(d) {
  const direct = String(d && d.studentId !== undefined && d.studentId !== null ? d.studentId : '').trim();
  if (direct) return direct;
  const g = Number(d && d.grade);
  const c = Number(d && d.classNum);
  const n = Number(d && d.studentNo);
  if (g > 0 && c > 0 && n > 0 && isFinite(g) && isFinite(c) && isFinite(n)) {
    return String(g) + String(c).padStart(2, '0') + String(n).padStart(2, '0');
  }
  return '';
}

function toNullableIntGas_(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  return isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/**
 * Devices 시트를 1행 헤더 이름 기준으로 읽어 표준 DeviceRecord 배열로 변환
 * - 17컬럼 영문 헤더(deviceId..updatedAt) 및 8컬럼 한글 헤더 모두 1:1 매핑
 * - 과거 고정 순서 쓰기로 D열(deviceType)이 비고 E열(purchaseYear)에 기기명이 밀려 들어간 행도 자동 복구
 * - 구버전 19컬럼 appendRow로 3열 밀려 저장된 레거시 행도 자동 복구
 */
function isLegacyRepairLocationGas_(rawLocation) {
  const compact = String(rawLocation === null || rawLocation === undefined ? '' : rawLocation)
    .trim()
    .replace(/\s+/g, '');
  return compact === '수리' || compact === '수리(수리대기)' || compact === '수리대기' || compact === '수리중';
}

function normalizeDeviceLocationGas_(rawLocation, options) {
  const opts = options || {};
  const trimmed = String(rawLocation === null || rawLocation === undefined ? '' : rawLocation).trim();
  const compact = trimmed.replace(/\s+/g, '');
  const statusCompact = String(opts.rawStatus === null || opts.rawStatus === undefined ? '' : opts.rawStatus)
    .trim()
    .replace(/\s+/g, '');

  if (compact === '교실' || compact === '교실(학생배정)' || compact === '학생배정') return '교실';
  if (compact === '교원배정' || compact === '교원' || compact === '교사배정' || compact === '교사') {
    return '교원 배정';
  }
  if (compact === '교원예비' || compact === '교사예비') return '교원 예비';
  if (compact === '학생예비' || compact === '예비보관' || compact === '보관' || compact === '예비') {
    return '학생 예비';
  }
  if (isLegacyRepairLocationGas_(trimmed)) {
    return opts.hasStudentAssignment ? '교실' : '학생 예비';
  }
  if (statusCompact === '예비보관') return '학생 예비';
  return opts.fallback || '교실';
}

function normalizeDeviceStatusGas_(rawStatus, options) {
  const opts = options || {};
  const trimmed = String(rawStatus === null || rawStatus === undefined ? '' : rawStatus).trim();
  const compact = trimmed.replace(/\s+/g, '');

  if (compact === '수리대기') return '수리 대기';
  if (compact === '수리중') return '수리 중';
  if (compact === '고장/파손' || compact === '고장' || compact === '파손' || compact === '고장(파손)') {
    return '고장/파손';
  }
  if (compact === '분실') return '분실';
  if (compact === '미배정') return '미배정';
  if (compact === '예비보관') return '정상';

  if (compact === '정상' || !compact) {
    if (isLegacyRepairLocationGas_(opts.rawLocation)) return '수리 대기';
    if (!compact) return opts.isUnassigned ? '미배정' : opts.fallback || '정상';
    return '정상';
  }
  return opts.isUnassigned ? '미배정' : opts.fallback || '정상';
}

function readDevicesAsObjects_() {
  const sheet = getSheet_('Devices');
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];

  const headers = values[0];
  const idx = buildDeviceHeaderIndex_(headers);
  const candidates = buildDeviceHeaderCandidates_(headers);
  const validLocations = [
    '교실',
    '교원 배정',
    '학생 예비',
    '교원 예비',
    '보관',
    '예비 보관',
    '예비보관',
    '수리',
    '특별실',
    '기타',
  ];
  const validStatuses = [
    '정상',
    '수리 대기',
    '수리 중',
    '고장/파손',
    '분실',
    '미배정',
    '예비 보관',
    '고장',
    '수리중',
  ];
  const result = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const getCell = function (field) {
      const cols = candidates[field];
      if (cols && cols.length > 0) {
        for (let k = 0; k < cols.length; k++) {
          const c = cols[k];
          if (c < row.length && row[c] !== null && row[c] !== undefined && String(row[c]).trim() !== '') {
            return row[c];
          }
        }
      }
      const col = idx[field];
      if (col === undefined || col >= row.length) return '';
      const v = row[col];
      return v === null || v === undefined ? '' : v;
    };

    const deviceId = String(getCell('deviceId')).trim();
    const isUnassignedId = /^UNASSIGNED-/i.test(deviceId);
    const rawStudentId = String(getCell('studentId')).trim();
    let studentName = String(getCell('studentName')).trim();
    let ip = String(getCell('ip')).trim();
    let serial = String(getCell('serial')).trim();
    let deviceType = String(getCell('deviceType')).trim();
    let modelName = String(getCell('modelName')).trim();
    let rawLocation = String(getCell('location')).trim();
    let rawStatus = String(getCell('status')).trim();
    let rawEnroll = String(getCell('enrollmentStatus')).trim();
    let note = String(getCell('note')).trim();
    let rawComp = getCell('components');
    let effectiveStudentId = rawStudentId;
    const rawPurchaseYear = getCell('purchaseYear');
    const rawPurchaseYearStr = String(
      rawPurchaseYear === null || rawPurchaseYear === undefined ? '' : rawPurchaseYear
    ).trim();
    let resolvedPurchaseYear = isValidPurchaseYearString_(rawPurchaseYearStr)
      ? Number(rawPurchaseYearStr)
      : null;

    // 완전 빈 행 건너뛰기
    if (!deviceId && !rawStudentId && !studentName && !ip) continue;

    // 구버전 19컬럼 appendRow로 3열 밀린 레거시 행 자동 감지 및 복구 (IP 있는 일반 학생 + IP 없는 전입생 모두 포함)
    const isFiveDigitIp = /^\d{5}$/.test(ip);
    const matchesShiftedGradeClassNo =
      isFiveDigitIp &&
      /^\d$/.test(rawStudentId) &&
      /^\d{1,2}$/.test(studentName) &&
      /^\d{1,2}$/.test(rawEnroll) &&
      Number(rawStudentId) === Number(ip.slice(0, 1)) &&
      Number(studentName) === Number(ip.slice(1, 3)) &&
      Number(rawEnroll) === Number(ip.slice(3, 5));
    const isLegacyShifted = isFiveDigitIp && (isValidIpv4_(note) || matchesShiftedGradeClassNo);

    if (isLegacyShifted) {
      const shiftedModelCol = String(getCell('classNum')).trim();
      const shiftedLocCol = String(getCell('studentNo')).trim();

      effectiveStudentId = ip;
      ip = isValidIpv4_(note) ? note : '';
      if (rawStatus && validStatuses.indexOf(rawStatus) === -1) {
        studentName = rawStatus;
      } else if (/^\d{1,2}$/.test(studentName)) {
        studentName = '';
      }

      if (isValidPurchaseYearString_(deviceType)) {
        if (!resolvedPurchaseYear) resolvedPurchaseYear = Number(deviceType);
        deviceType =
          rawPurchaseYearStr && !isValidPurchaseYearString_(rawPurchaseYearStr) && isNaN(Number(rawPurchaseYearStr))
            ? rawPurchaseYearStr
            : shiftedModelCol && !isValidPurchaseYearString_(shiftedModelCol) && isNaN(Number(shiftedModelCol))
            ? shiftedModelCol
            : '';
      } else if (!deviceType) {
        if (rawPurchaseYearStr && !isValidPurchaseYearString_(rawPurchaseYearStr) && isNaN(Number(rawPurchaseYearStr))) {
          deviceType = rawPurchaseYearStr;
        } else if (rawLocation && validLocations.indexOf(rawLocation) === -1) {
          deviceType = rawLocation;
        }
      }

      const compStr = String(rawComp === null || rawComp === undefined ? '' : rawComp).trim();
      if (compStr && compStr.charAt(0) !== '{') {
        rawEnroll = compStr;
        rawComp = '';
      } else if (/^\d+$/.test(rawEnroll)) {
        rawEnroll = '';
      }

      const tailStatus = row.length > 16 ? String(row[16] || '').trim() : '';
      rawStatus =
        validStatuses.indexOf(tailStatus) !== -1
          ? tailStatus
          : isUnassignedId
          ? '미배정'
          : '정상';
      rawLocation = validLocations.indexOf(shiftedLocCol) !== -1 ? shiftedLocCol : '교실';
      if (row.length > 17 && String(row[17] || '').trim().charAt(0) === '{') {
        rawComp = row[17];
      }
      note = row.length > 18 ? String(row[18] || '').trim() : '';
    }

    const parsedSid = parseStudentIdGas_(effectiveStudentId);
    const grade = isLegacyShifted
      ? parsedSid.grade
      : toNullableIntGas_(getCell('grade')) || parsedSid.grade;
    const classNum = isLegacyShifted
      ? parsedSid.classNum
      : toNullableIntGas_(getCell('classNum')) || parsedSid.classNum;
    const studentNo = isLegacyShifted
      ? parsedSid.studentNo
      : toNullableIntGas_(getCell('studentNo')) || parsedSid.studentNo;
    const studentId =
      parsedSid.studentId ||
      (grade && classNum && studentNo
        ? String(grade) + String(classNum).padStart(2, '0') + String(studentNo).padStart(2, '0')
        : '');

    let parsedComponents = { pen: true, case: true, charger: true, handedOut: !isUnassignedId };
    if (rawComp) {
      try {
        const p = JSON.parse(String(rawComp));
        if (p && typeof p === 'object') parsedComponents = p;
      } catch (_) {}
    }

    let resolvedDeviceType = deviceType || modelName;

    // D열(deviceType)에 4자리 연도(예: '2025')가 잘못 들어가고 E열(purchaseYear)에 기기종류가 들어간 행 자동 복구
    if (isValidPurchaseYearString_(resolvedDeviceType)) {
      if (!resolvedPurchaseYear) {
        resolvedPurchaseYear = Number(resolvedDeviceType);
      }
      if (
        rawPurchaseYearStr &&
        !isValidPurchaseYearString_(rawPurchaseYearStr) &&
        isNaN(Number(rawPurchaseYearStr))
      ) {
        resolvedDeviceType = rawPurchaseYearStr;
      } else if (modelName && !isValidPurchaseYearString_(modelName)) {
        resolvedDeviceType = modelName;
      } else {
        resolvedDeviceType = '';
      }
    } else if (
      !resolvedDeviceType &&
      rawPurchaseYearStr &&
      !isValidPurchaseYearString_(rawPurchaseYearStr) &&
      isNaN(Number(rawPurchaseYearStr))
    ) {
      resolvedDeviceType = rawPurchaseYearStr;
      resolvedPurchaseYear = null;
    }

    // 한글 8컬럼 시트에서 G열(인덱스 6)이 점유되지 않았는데 deviceType이 빈 경우 최종 안전망
    if (!resolvedDeviceType && row.length > 6) {
      const isKorean8Col = idx.studentId === 0 && idx.studentName === 1 && idx.ip === 2 && idx.deviceId === 3;
      const col6ClaimedByOther = Object.keys(idx).some(function (k) {
        return k !== 'deviceType' && k !== 'modelName' && idx[k] === 6;
      });
      if (isKorean8Col || !col6ClaimedByOther) {
        const gVal = String(row[6] === null || row[6] === undefined ? '' : row[6]).trim();
        if (gVal && !isValidPurchaseYearString_(gVal)) resolvedDeviceType = gVal;
      }
    }

    const hadLegacyRepairLoc = isLegacyRepairLocationGas_(rawLocation);
    const resolvedLocation = normalizeDeviceLocationGas_(
      rawLocation,
      rawStatus,
      Boolean(studentId)
    );
    const resolvedStatus = normalizeDeviceStatusGas_(
      rawStatus,
      isUnassignedId,
      hadLegacyRepairLoc
    );
    const isTeacherLoc =
      resolvedLocation === '교원 배정' || resolvedLocation === '교원 예비';
    const finalGrade = isTeacherLoc ? null : grade;
    const finalClassNum = isTeacherLoc ? null : classNum;
    const finalStudentNo = isTeacherLoc ? null : studentNo;
    const finalStudentId = isTeacherLoc ? '' : studentId;
    const resolvedEnroll = isTeacherLoc
      ? ''
      : normalizeEnrollmentStatusGas_(rawEnroll, '');

    result.push({
      studentId: finalStudentId,
      studentName: studentName,
      name: studentName,
      email: String(getCell('email')).trim(),
      ip: ip,
      deviceId: deviceId,
      assetId: deviceId,
      serial: serial,
      serialNumber: serial,
      enrollmentStatus: resolvedEnroll,
      isEnrolled: resolvedEnroll,
      deviceType: resolvedDeviceType,
      deviceModel: resolvedDeviceType,
      model: resolvedDeviceType,
      modelName: modelName || resolvedDeviceType,
      department: String(getCell('department')).trim(),
      note: note,
      notes: note,
      memo: note,
      modelId: String(getCell('modelId')).trim(),
      purchaseYear: resolvedPurchaseYear,
      brand: String(getCell('brand')).trim(),
      manufacturer: String(getCell('manufacturer')).trim(),
      location: resolvedLocation,
      grade: finalGrade,
      classNum: finalClassNum,
      studentNo: finalStudentNo,
      status: resolvedStatus,
      components: parsedComponents,
      updatedAt: String(getCell('updatedAt')).trim(),
    });
  }

  return result;
}

function ensureSheetColumn_(sheet, colName) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const idx = buildHeaderIndex_(headers);
  if (idx[colName] === undefined) {
    const newColIndex = headers.length + 1;
    sheet.getRange(1, newColIndex).setValue(colName).setFontWeight('bold');
  }
  const rows = sheet.getDataRange().getValues();
  return { rows: rows, idx: buildHeaderIndex_(rows[0]) };
}

/**
 * Devices 시트 1행 헤더 배열을 직접 순회하여 각 헤더 이름과 1:1 매칭된 저장용 행 배열 생성
 * (고정 배열 순서 사용 금지 — 헤더 순서가 바뀌거나 컬럼이 추가되어도 절대 밀리지 않음)
 */
function buildDeviceRowByHeaders_(headers, d, baseRow, nowIso) {
  const rawHeaders = headers || SHEET_SCHEMAS.Devices;
  const fallbackRow = padRowToLength_(baseRow, rawHeaders.length);
  const timestamp = nowIso || new Date().toISOString();

  const studentId = formatStudentIdGas_(d);
  const parsedSid = parseStudentIdGas_(studentId);
  const grade =
    d.grade != null && d.grade !== ''
      ? d.grade
      : parsedSid.grade != null
      ? parsedSid.grade
      : '';
  const classNum =
    d.classNum != null && d.classNum !== ''
      ? d.classNum
      : parsedSid.classNum != null
      ? parsedSid.classNum
      : '';
  const studentNo =
    d.studentNo != null && d.studentNo !== ''
      ? d.studentNo
      : parsedSid.studentNo != null
      ? parsedSid.studentNo
      : '';

  const studentName = String(d.studentName || d.name || '').trim();
  const deviceId = String(d.deviceId || d.assetId || '').trim();
  const serial = String(d.serial || d.serialNumber || '').trim();
  const enrollmentStatus = normalizeEnrollmentStatusGas_(
    d.enrollmentStatus !== undefined
      ? d.enrollmentStatus
      : d.isEnrolled !== undefined
      ? d.isEnrolled
      : '',
    ''
  );
  const deviceType = String(
    d.deviceType || d.deviceModel || d.model || d.modelName || d['기기종류'] || ''
  ).trim();
  const note = String(
    d.note !== undefined
      ? d.note
      : d.notes !== undefined
      ? d.notes
      : d.memo !== undefined
      ? d.memo
      : ''
  ).trim();
  const componentsStr =
    typeof d.components === 'string'
      ? d.components
      : JSON.stringify(d.components || { pen: true, case: true, charger: true, handedOut: true });

  const valueByField = {
    deviceId: deviceId,
    serial: serial,
    modelId: String(d.modelId || '').trim(),
    deviceType: deviceType,
    purchaseYear: sanitizePurchaseYearGas_(d.purchaseYear),
    brand: String(d.brand || '').trim(),
    manufacturer: String(d.manufacturer || '').trim(),
    modelName: String(d.modelName || deviceType || '').trim(),
    location: String(d.location || '교실').trim(),
    grade: grade,
    classNum: classNum,
    studentNo: studentNo,
    studentId: studentId,
    studentName: studentName,
    email: String(d.email || d.studentEmail || '').trim(),
    enrollmentStatus: enrollmentStatus,
    ip: String(d.ip || '').trim(),
    status: String(d.status || '정상').trim(),
    components: componentsStr,
    department: String(d.department || '').trim(),
    note: note,
    updatedAt: String(d.updatedAt || timestamp),
  };

  const idx = buildDeviceHeaderIndex_(rawHeaders);

  return rawHeaders.map(function (rawHeader, colIdx) {
    let field = resolveDeviceHeaderField_(rawHeader);
    // 한글 8컬럼 시트에서 G1 헤더가 비어 있어도 idx.deviceType === 6으로 매핑된 경우 반영
    if (!field && idx.deviceType === colIdx) {
      field = 'deviceType';
    }
    if (field && Object.prototype.hasOwnProperty.call(valueByField, field)) {
      return valueByField[field];
    }
    return fallbackRow[colIdx];
  });
}

/**
 * Devices 시트 기존 행에 대해 1행 헤더 이름과 1:1 매칭되는 패치 필드만 정확히 반영
 */
function applyDevicePatchByHeaders_(headers, baseRow, patch, nowIso) {
  const rawHeaders = headers || SHEET_SCHEMAS.Devices;
  const fallbackRow = padRowToLength_(baseRow, rawHeaders.length);
  const timestamp = nowIso || new Date().toISOString();
  const idx = buildDeviceHeaderIndex_(rawHeaders);

  return rawHeaders.map(function (rawHeader, colIdx) {
    let field = resolveDeviceHeaderField_(rawHeader);
    if (!field && idx.deviceType === colIdx) {
      field = 'deviceType';
    }
    if (!field) {
      return fallbackRow[colIdx];
    }
    if (field === 'updatedAt') {
      return patch && patch.updatedAt !== undefined ? patch.updatedAt : timestamp;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, field) && patch[field] !== undefined) {
      return patch[field];
    }
    return fallbackRow[colIdx];
  });
}

/**
 * [1회 복구용 유틸리티] Apps Script 편집기에서 직접 실행 가능:
 * 과거 고정 순서 저장으로 D열(deviceType)이 비고 E열(purchaseYear)에 기기종류가 밀려 들어간
 * 모든 행을 시트 1행 헤더에 맞게 제자리로 복구합니다.
 */
function repairDevicesShiftedColumns() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    throw new Error('잠금 획득 실패: 잠시 후 다시 실행해 주세요.');
  }
  try {
    const sheet = getSheet_('Devices');
    const values = sheet.getDataRange().getValues();
    if (values.length <= 1) return { repaired: 0 };

    const headers = values[0];
    const normalizedObjects = readDevicesAsObjects_();
    const now = new Date().toISOString();
    const rebuiltRows = normalizedObjects.map(function (obj) {
      return buildDeviceRowByHeaders_(headers, obj, null, now);
    });

    if (rebuiltRows.length > 0) {
      const idx = buildDeviceHeaderIndex_(headers);
      if (idx.studentId !== undefined) {
        sheet.getRange(2, idx.studentId + 1, rebuiltRows.length, 1).setNumberFormat('@');
      }
      if (idx.serial !== undefined) {
        sheet.getRange(2, idx.serial + 1, rebuiltRows.length, 1).setNumberFormat('@');
      }
      sheet.getRange(2, 1, rebuiltRows.length, headers.length).setValues(rebuiltRows);
      // 19열 밀림으로 17열 뒤에 잔여 셀이 남아 있는 경우 정리
      if (sheet.getLastColumn() > headers.length) {
        sheet
          .getRange(2, headers.length + 1, rebuiltRows.length, sheet.getLastColumn() - headers.length)
          .clearContent();
      }
      bumpDataVersion_();
      SpreadsheetApp.flush();
    }
    return { repaired: rebuiltRows.length };
  } finally {
    lock.releaseLock();
  }
}

function stripPin_(u) {
  const rawPin = u.pin === null || u.pin === undefined ? '' : String(u.pin).trim();
  return {
    name: String(u.name || '').trim(),
    role: String(u.role || '').trim().toUpperCase(),
    grade: u.grade === '' ? null : Number(u.grade),
    classNum: u.classNum === '' ? null : Number(u.classNum),
    hasPin: rawPin.length > 0,
    resetRequestedAt: String(u.resetRequestedAt || '').trim(),
    status: String(u.status || 'ACTIVE').trim().toUpperCase(),
    updatedAt: String(u.updatedAt || ''),
  };
}

function isValidIpv4_(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  for (let i = 1; i <= 4; i++) {
    if (m[i].length > 1 && m[i].charAt(0) === '0') return false;
    const n = Number(m[i]);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

function normalizeComponentsGas_(val) {
  if (Array.isArray(val)) {
    return val
      .map(function (item) {
        return String(item === null || item === undefined ? '' : item).trim();
      })
      .filter(Boolean);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map(function (item) {
            return String(item === null || item === undefined ? '' : item).trim();
          })
          .filter(Boolean);
      }
      if (typeof parsed === 'string') {
        return normalizeComponentsGas_(parsed);
      }
    } catch (_) {}
    return trimmed
      .split(',')
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
  }
  return [];
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
