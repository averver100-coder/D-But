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
    'capacity',
    'location',
    'grade',
    'classNum',
    'status',
    'note',
  ],
  ClassSettings: ['key', 'grade', 'classNum', 'hasClassroomPc', 'isTargetClass', 'note'],
  Devices: ['학번', '이름', 'IP', '관리번호', '시리얼번호', '재학여부', '기기종류', '비고'],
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

const MANUAL_BACKUP_COOLDOWN_MS = 60 * 60 * 1000; // 1시간 쿨다운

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
            result = handleCreateDevice_(payload, authUser);
            break;
          case 'updateDeviceNetwork':
            result = handleUpdateDeviceNetwork_(payload, authUser);
            break;
          case 'updateDeviceStatus':
            result = handleUpdateDeviceStatus_(payload, authUser);
            break;
          case 'swapDevice':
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
          case 'upsertCharger':
            requireAdmin_(authUser);
            result = handleUpsertCharger_(payload, authUser);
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
          newVersion = bumpDataVersion_();
          SpreadsheetApp.flush();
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
  const deviceId = String(payload.deviceId || '').trim();
  if (!deviceId) throw new Error('관리번호를 입력해 주세요.');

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
  const idxMap = buildDeviceHeaderIndex_(headers);
  if (idxMap.deviceId !== undefined) {
    for (let r = 1; r < rows.length; r++) {
      if (String(rows[r][idxMap.deviceId] || '').trim() === deviceId) {
        throw new Error('이미 등록된 관리번호입니다: ' + deviceId);
      }
    }
  }

  const newDevice = {
    deviceId: deviceId,
    serial: String(payload.serial || ''),
    modelId: String(payload.modelId || ''),
    purchaseYear: payload.purchaseYear || '',
    deviceType: String(payload.deviceType || payload.deviceModel || payload.model || payload.modelName || '태블릿'),
    brand: String(payload.brand || ''),
    manufacturer: String(payload.manufacturer || ''),
    modelName: String(payload.modelName || payload.deviceModel || payload.deviceType || ''),
    location: String(payload.location || '교실'),
    grade: payload.location === '교실' ? payload.grade || '' : '',
    classNum: payload.location === '교실' ? payload.classNum || '' : '',
    studentNo: payload.location === '교실' ? payload.studentNo || '' : '',
    studentId: payload.location === '교실' ? String(payload.studentId || '') : '',
    studentName: payload.location === '교실' ? String(payload.studentName || '') : '',
    enrollmentStatus: payload.location === '교실' ? String(payload.enrollmentStatus || '재학') : '',
    ip: String(payload.ip || '').trim(),
    status: '정상',
    components: payload.components || { pen: true, case: true, charger: true, handedOut: payload.location === '교실' },
    note: String(payload.note || ''),
  };

  const nextRow = Math.max(rows.length, 1) + 1;
  const alignedRow = deviceToAlignedRow_(newDevice, colCount, idxMap, null);
  if (idxMap.studentId !== undefined) {
    sheet.getRange(nextRow, idxMap.studentId + 1).setNumberFormat('@');
  }
  sheet.getRange(nextRow, 1, 1, colCount).setValues([alignedRow]);
  appendAuditLog_(
    authUser.name,
    authUser.role,
    '개별 기기 신규 등록',
    deviceId + ' (' + (newDevice.modelName || newDevice.deviceType) + ')'
  );
  return { created: deviceId };
}

function handleUpdateDeviceNetwork_(payload, authUser) {
  const deviceId = String(payload.deviceId || '').trim();
  const ip = String(payload.ip || '').trim();
  const note = payload.note !== undefined ? String(payload.note) : undefined;

  const sheet = getSheet_('Devices');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) throw new Error('기기를 찾을 수 없습니다: ' + deviceId);
  const headers = rows[0];
  const idxMap = buildDeviceHeaderIndex_(headers);
  if (idxMap.deviceId === undefined) {
    throw new Error('Devices 시트에서 관리번호(deviceId) 헤더를 찾을 수 없습니다.');
  }

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idxMap.deviceId] || '').trim() === deviceId) {
      const prevIp = idxMap.ip !== undefined ? String(rows[r][idxMap.ip] || '') : '';
      if (idxMap.ip !== undefined) {
        rows[r][idxMap.ip] = ip;
      }
      if (payload.serial !== undefined && idxMap.serial !== undefined) {
        rows[r][idxMap.serial] = String(payload.serial).trim();
      }
      if (payload.modelId !== undefined && idxMap.modelId !== undefined) {
        rows[r][idxMap.modelId] = String(payload.modelId);
      }
      if (payload.purchaseYear !== undefined && idxMap.purchaseYear !== undefined) {
        rows[r][idxMap.purchaseYear] = payload.purchaseYear || '';
      }
      const incomingDeviceType =
        payload.deviceType !== undefined
          ? payload.deviceType
          : payload.deviceModel !== undefined
          ? payload.deviceModel
          : payload.model;
      if (incomingDeviceType !== undefined && String(incomingDeviceType).trim() && idxMap.deviceType !== undefined) {
        rows[r][idxMap.deviceType] = String(incomingDeviceType).trim();
      }
      if (payload.brand !== undefined && idxMap.brand !== undefined) {
        rows[r][idxMap.brand] = String(payload.brand).trim();
      }
      if (payload.manufacturer !== undefined && idxMap.manufacturer !== undefined) {
        rows[r][idxMap.manufacturer] = String(payload.manufacturer).trim();
      }
      if (payload.modelName !== undefined && idxMap.modelName !== undefined) {
        rows[r][idxMap.modelName] = String(payload.modelName).trim();
      }
      if (payload.location !== undefined && idxMap.location !== undefined) {
        rows[r][idxMap.location] = String(payload.location);
      }
      if (payload.studentId !== undefined) {
        const cleanSid = String(payload.studentId).trim();
        const parsedSid = parseStudentIdGas_(cleanSid);
        if (idxMap.studentId !== undefined) {
          sheet.getRange(r + 1, idxMap.studentId + 1).setNumberFormat('@');
          rows[r][idxMap.studentId] = cleanSid;
        }
        if (idxMap.grade !== undefined && parsedSid.grade !== null) {
          rows[r][idxMap.grade] = parsedSid.grade;
        }
        if (idxMap.classNum !== undefined && parsedSid.classNum !== null) {
          rows[r][idxMap.classNum] = parsedSid.classNum;
        }
        if (idxMap.studentNo !== undefined && parsedSid.studentNo !== null) {
          rows[r][idxMap.studentNo] = parsedSid.studentNo;
        }
      }
      if (payload.studentName !== undefined && idxMap.studentName !== undefined) {
        rows[r][idxMap.studentName] = String(payload.studentName).trim();
      }
      if (payload.enrollmentStatus !== undefined && idxMap.enrollmentStatus !== undefined) {
        rows[r][idxMap.enrollmentStatus] = String(payload.enrollmentStatus).trim();
      }
      if (note !== undefined && idxMap.note !== undefined) {
        rows[r][idxMap.note] = note;
      }
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([rows[r]]);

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
  const deviceId = String(payload.deviceId || '').trim();
  const sheet = getSheet_('Devices');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) throw new Error('기기를 찾을 수 없습니다: ' + deviceId);
  const headers = rows[0];
  const idxMap = buildDeviceHeaderIndex_(headers);
  if (idxMap.deviceId === undefined) {
    throw new Error('Devices 시트에서 관리번호(deviceId) 헤더를 찾을 수 없습니다.');
  }

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idxMap.deviceId] || '').trim() === deviceId) {
      if (payload.status !== undefined && idxMap.status !== undefined) {
        rows[r][idxMap.status] = payload.status;
      }
      if (payload.location !== undefined && idxMap.location !== undefined) {
        rows[r][idxMap.location] = payload.location;
      }
      if (payload.components !== undefined && idxMap.components !== undefined) {
        rows[r][idxMap.components] = JSON.stringify(payload.components);
      }
      if (payload.note !== undefined && idxMap.note !== undefined) {
        rows[r][idxMap.note] = payload.note;
      }
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([rows[r]]);

      appendAuditLog_(
        authUser.name,
        authUser.role,
        '기기 상태/구성품 변경',
        deviceId + ' 상태=' + (payload.status || (idxMap.status !== undefined ? rows[r][idxMap.status] : '정상'))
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
  if (idx.location !== undefined && String(rows[spareRow][idx.location] || '') !== '보관') {
    throw new Error('선택한 기기는 예비 보관 상태가 아닙니다.');
  }

  // 기존 학생 정보 및 무선 IP를 예비 기기로 원클릭 승계 (무선 ID/PW는 Config 공통 사용)
  const inheritedGrade = idx.grade !== undefined ? rows[sourceRow][idx.grade] : '';
  const inheritedClass = idx.classNum !== undefined ? rows[sourceRow][idx.classNum] : '';
  const inheritedStudentNo = idx.studentNo !== undefined ? rows[sourceRow][idx.studentNo] : '';
  const inheritedStudentId = idx.studentId !== undefined ? String(rows[sourceRow][idx.studentId] || '').trim() : '';
  const inheritedStudentName = idx.studentName !== undefined ? rows[sourceRow][idx.studentName] : '';
  const inheritedEnroll = idx.enrollmentStatus !== undefined ? rows[sourceRow][idx.enrollmentStatus] : '';
  const inheritedIp = idx.ip !== undefined ? rows[sourceRow][idx.ip] : '';

  if (idx.location !== undefined) rows[spareRow][idx.location] = '교실';
  if (idx.grade !== undefined) rows[spareRow][idx.grade] = inheritedGrade;
  if (idx.classNum !== undefined) rows[spareRow][idx.classNum] = inheritedClass;
  if (idx.studentNo !== undefined) rows[spareRow][idx.studentNo] = inheritedStudentNo;
  if (idx.studentId !== undefined) {
    sheet.getRange(spareRow + 1, idx.studentId + 1).setNumberFormat('@');
    rows[spareRow][idx.studentId] = inheritedStudentId;
  }
  if (idx.studentName !== undefined) rows[spareRow][idx.studentName] = inheritedStudentName;
  if (idx.enrollmentStatus !== undefined) rows[spareRow][idx.enrollmentStatus] = inheritedEnroll;
  if (idx.ip !== undefined) rows[spareRow][idx.ip] = inheritedIp;
  if (idx.status !== undefined) rows[spareRow][idx.status] = '정상';
  if (idx.note !== undefined) {
    rows[spareRow][idx.note] = sourceId + '에서 IP·배정 승계 (' + new Date().toISOString().slice(0, 10) + ')';
  }

  // 기존 고장 기기는 수리 위치로 자동 전환 및 배정·IP 회수
  if (idx.location !== undefined) rows[sourceRow][idx.location] = '수리';
  if (idx.status !== undefined) rows[sourceRow][idx.status] = '수리중';
  if (idx.grade !== undefined) rows[sourceRow][idx.grade] = '';
  if (idx.classNum !== undefined) rows[sourceRow][idx.classNum] = '';
  if (idx.studentNo !== undefined) rows[sourceRow][idx.studentNo] = '';
  if (idx.studentId !== undefined) rows[sourceRow][idx.studentId] = '';
  if (idx.studentName !== undefined) rows[sourceRow][idx.studentName] = '';
  if (idx.enrollmentStatus !== undefined) rows[sourceRow][idx.enrollmentStatus] = '';
  if (idx.ip !== undefined) rows[sourceRow][idx.ip] = '';
  if (idx.note !== undefined) {
    rows[sourceRow][idx.note] = spareId + '로 승계 교체됨 / 사유: ' + reason;
  }

  sheet.getRange(spareRow + 1, 1, 1, headers.length).setValues([rows[spareRow]]);
  sheet.getRange(sourceRow + 1, 1, 1, headers.length).setValues([rows[sourceRow]]);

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
  const grade = Number(payload.grade);
  const classNum = Number(payload.classNum);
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
      if (devIdx.status !== undefined) {
        devRows[r][devIdx.status] = item.deviceStatus || devRows[r][devIdx.status];
        devUpdated = true;
      }
      if (item.components && devIdx.components !== undefined) {
        devRows[r][devIdx.components] = JSON.stringify(item.components);
        devUpdated = true;
      }
      if (item.memo !== undefined && devIdx.note !== undefined) {
        devRows[r][devIdx.note] = item.memo;
        devUpdated = true;
      }
    }
  });

  if (newRows.length > 0) {
    inspSheet
      .getRange(inspSheet.getLastRow() + 1, 1, newRows.length, SHEET_SCHEMAS.Inspections.length)
      .setValues(newRows);
    if (devUpdated && devRows.length > 1) {
      devSheet.getRange(2, 1, devRows.length - 1, devHeaders.length).setValues(devRows.slice(1));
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
  const sheet = getSheet_('Issues');
  const now = new Date().toISOString();
  const id = 'ISS-' + now.slice(0, 4) + '-' + String(sheet.getLastRow()).padStart(3, '0');
  const deviceId = String(payload.deviceId || '').trim();
  const symptom = String(payload.symptom || '').trim();
  const actionMemo = String(payload.actionMemo || '');

  sheet.appendRow([id, now, deviceId, symptom, '접수', actionMemo, now]);

  // 해당 기기 상태를 고장으로 반영
  const devSheet = getSheet_('Devices');
  const devRows = devSheet.getDataRange().getValues();
  if (devRows.length > 1) {
    const devIdx = buildDeviceHeaderIndex_(devRows[0]);
    if (devIdx.deviceId !== undefined && devIdx.status !== undefined) {
      for (let r = 1; r < devRows.length; r++) {
        if (String(devRows[r][devIdx.deviceId] || '').trim() === deviceId) {
          devRows[r][devIdx.status] = '고장';
          devSheet.getRange(r + 1, 1, 1, devRows[0].length).setValues([devRows[r]]);
          break;
        }
      }
    }
  }

  appendAuditLog_(authUser.name, authUser.role, '이슈 접수', id + ' (' + deviceId + '): ' + symptom);
  return { id: id };
}

function handleUpdateIssue_(payload, authUser) {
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
        const devIdx = buildDeviceHeaderIndex_(devRows[0]);
        if (devIdx.deviceId !== undefined && devIdx.status !== undefined) {
          for (let dr = 1; dr < devRows.length; dr++) {
            if (String(devRows[dr][devIdx.deviceId] || '').trim() === deviceId) {
              if (nextStatus === '수리중') devRows[dr][devIdx.status] = '수리중';
              if (nextStatus === '완료') devRows[dr][devIdx.status] = '정상';
              devSheet.getRange(dr + 1, 1, 1, devRows[0].length).setValues([devRows[dr]]);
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
  const idx = buildDeviceHeaderIndex_(headers);
  if (idx.deviceId === undefined) {
    throw new Error('Devices 시트 1행 헤더에서 관리번호(deviceId) 컬럼을 찾을 수 없습니다.');
  }
  const colCount = Math.max(
    headers.length,
    idx.deviceType !== undefined ? idx.deviceType + 1 : 0,
    idx.note !== undefined ? idx.note + 1 : 0
  );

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
      rows[r] = deviceToAlignedRow_(d, colCount, idx, rows[r]);
      appliedModified++;
    }
  });

  const addRows = [];
  added.forEach(function (d) {
    const key = String(d.deviceId || d.assetId || '').trim();
    if (!key) return;
    const existingRow = rowIndexMap[key];
    if (existingRow !== undefined) {
      rows[existingRow] = deviceToAlignedRow_(d, colCount, idx, rows[existingRow]);
      appliedModified++;
      return;
    }
    const newRow = deviceToAlignedRow_(d, colCount, idx, null);
    rowIndexMap[key] = rows.length + addRows.length;
    addRows.push(newRow);
  });

  // 행별 appendRow 대신 단 1회의 setValues() 일괄 쓰기(batch write)로 실행 시간 단축
  if (appliedModified > 0) {
    const existingDataRows = rows.slice(1).map(function (row) {
      if (row.length >= colCount) return row.slice(0, colCount);
      const padded = row.slice();
      while (padded.length < colCount) padded.push('');
      return padded;
    });
    const mergedDataRows = addRows.length > 0 ? existingDataRows.concat(addRows) : existingDataRows;
    if (mergedDataRows.length > 0) {
      if (idx.studentId !== undefined) {
        sheet.getRange(2, idx.studentId + 1, mergedDataRows.length, 1).setNumberFormat('@');
      }
      sheet.getRange(2, 1, mergedDataRows.length, colCount).setValues(mergedDataRows);
    }
  } else if (addRows.length > 0) {
    const startRow = Math.max(rows.length, 1) + 1;
    if (idx.studentId !== undefined) {
      sheet.getRange(startRow, idx.studentId + 1, addRows.length, 1).setNumberFormat('@');
    }
    sheet.getRange(startRow, 1, addRows.length, colCount).setValues(addRows);
  }

  appendAuditLog_(
    authUser.name,
    authUser.role,
    'CSV Diff 일괄 반영',
    '신규 ' + addRows.length + '건, 변경 ' + appliedModified + '건 반영'
  );
  return { added: addRows.length, modified: appliedModified };
}

function handleRolloverAcademicYear_(authUser) {
  const sheet = getSheet_('Devices');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return { resetCount: 0 };
  const headers = rows[0];
  const idx = buildDeviceHeaderIndex_(headers);
  let count = 0;

  for (let r = 1; r < rows.length; r++) {
    // 기기 마스터(deviceId, serial)와 무선 네트워크(ip)는 유지하고 배정 정보만 초기화
    if (idx.grade !== undefined) rows[r][idx.grade] = '';
    if (idx.classNum !== undefined) rows[r][idx.classNum] = '';
    if (idx.studentNo !== undefined) rows[r][idx.studentNo] = '';
    if (idx.studentId !== undefined) rows[r][idx.studentId] = '';
    if (idx.studentName !== undefined) rows[r][idx.studentName] = '';
    if (idx.enrollmentStatus !== undefined) rows[r][idx.enrollmentStatus] = '';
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

function handleUpsertCharger_(payload, authUser) {
  const charger = payload.charger || {};
  const chargerId = String(charger.chargerId || '').trim();
  if (!chargerId) throw new Error('충전함 관리번호를 입력해 주세요.');
  const lookupId = String(charger.originalChargerId || chargerId).trim();

  const sheet = getSheet_('Chargers');
  const rows = sheet.getDataRange().getValues();
  const idx = buildHeaderIndex_(rows[0]);
  const isClassroom = String(charger.location || '교실') === '교실';

  for (let r = 1; r < rows.length; r++) {
    if (String(rows[r][idx.chargerId]) === lookupId) {
      rows[r][idx.chargerId] = chargerId;
      rows[r][idx.purchaseYear] = charger.purchaseYear || '';
      rows[r][idx.chargerType] = charger.chargerType || '';
      rows[r][idx.manufacturer] = charger.manufacturer || '';
      rows[r][idx.modelName] = charger.modelName || '';
      rows[r][idx.capacity] = Number(charger.capacity || 0);
      rows[r][idx.location] = charger.location || '교실';
      rows[r][idx.grade] = isClassroom ? charger.grade || '' : '';
      rows[r][idx.classNum] = isClassroom ? charger.classNum || '' : '';
      rows[r][idx.status] = charger.status || '정상';
      rows[r][idx.note] = charger.note || '';
      sheet.getRange(r + 1, 1, 1, rows[0].length).setValues([rows[r]]);
      appendAuditLog_(authUser.name, authUser.role, '충전함 정보 수정', chargerId + ' (' + (charger.modelName || '') + ')');
      return { chargerId: chargerId };
    }
  }

  sheet.appendRow([
    chargerId,
    charger.purchaseYear || '',
    charger.chargerType || '',
    charger.manufacturer || '',
    charger.modelName || '',
    Number(charger.capacity || 0),
    charger.location || '교실',
    isClassroom ? charger.grade || '' : '',
    isClassroom ? charger.classNum || '' : '',
    charger.status || '정상',
    charger.note || '',
  ]);
  appendAuditLog_(authUser.name, authUser.role, '충전함 등록', chargerId + ' (' + (charger.modelName || '') + ')');
  return { chargerId: chargerId };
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

/**
 * Config 탭의 BACKUP_FOLDER_ID를 직접 참조하여 백업 사본을 생성합니다.
 * 수동 실행(isManual=true) 시 1시간 쿨다운을 강제합니다.
 */
function performSpreadsheetBackup_(actor, role, isManual) {
  const config = getConfigMap_();
  const folderId = String(config.BACKUP_FOLDER_ID || '').trim();
  if (!folderId) {
    throw new Error('Config 탭에 BACKUP_FOLDER_ID가 설정되어 있지 않습니다.');
  }

  const now = new Date();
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
  const copyName = ss.getName() + '_BACKUP_' + stamp;
  const copiedFile = DriveApp.getFileById(ss.getId()).makeCopy(copyName, folder);

  if (isManual) {
    setConfigValue_('LAST_MANUAL_BACKUP_AT', now.toISOString());
  }

  appendAuditLog_(
    actor,
    role,
    isManual ? '수동 백업 실행' : '일일 자동 백업',
    copyName + ' (fileId=' + copiedFile.getId() + ')'
  );

  return { fileName: copyName, fileId: copiedFile.getId(), backedUpAt: now.toISOString() };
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

  const ipCounts = {};
  targetDevices.forEach(function (d) {
    const ip = String(d.ip || '').trim();
    if (ip) ipCounts[ip] = (ipCounts[ip] || 0) + 1;
  });

  let ipWarnings = 0;
  targetDevices.forEach(function (d) {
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
    let comps = [];
    try {
      if (m.defaultComponents) comps = JSON.parse(m.defaultComponents);
    } catch (_) {
      comps = String(m.defaultComponents || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    }
    return {
      id: String(m.id || ''),
      deviceType: String(m.deviceType || ''),
      brand: String(m.brand || ''),
      manufacturer: String(m.manufacturer || ''),
      modelName: String(m.modelName || ''),
      purchaseYear: m.purchaseYear === '' ? null : Number(m.purchaseYear),
      defaultComponents: comps,
      note: String(m.note || ''),
    };
  });
  const chargers = readSheetAsObjects_('Chargers').map(function (c) {
    return {
      chargerId: String(c.chargerId || ''),
      purchaseYear: c.purchaseYear === '' ? null : Number(c.purchaseYear),
      chargerType: String(c.chargerType || ''),
      manufacturer: String(c.manufacturer || ''),
      modelName: String(c.modelName || ''),
      capacity: Number(c.capacity || 0),
      location: String(c.location || '교실'),
      grade: c.grade === '' ? null : Number(c.grade),
      classNum: c.classNum === '' ? null : Number(c.classNum),
      status: String(c.status || '정상'),
      note: String(c.note || ''),
    };
  });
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
  studentId: ['학번', '학생번호', 'studentid'],
  studentName: ['이름', '학생명', '성명', 'studentname', 'name'],
  ip: ['ip', '무선ip', 'ip주소', '무선ip주소'],
  deviceId: ['관리번호', '기기관리번호', 'deviceid', 'assetid'],
  serial: ['시리얼번호', '시리얼', 's/n', 'sn', 'serial', 'serialnumber'],
  enrollmentStatus: ['재학여부', '학적상태', '학적', 'enrollmentstatus', 'isenrolled'],
  deviceType: [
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
    'devicetype',
    'devicemodel',
    'model',
    'type',
  ],
  note: ['비고', '메모', 'note', 'notes', 'memo'],
  grade: ['학년', 'grade'],
  classNum: ['반', 'classnum', 'class'],
  studentNo: ['번호', 'studentno'],
  location: ['위치', '배치위치', 'location'],
  status: ['상태', '기기상태', 'status'],
  components: ['구성품', 'components'],
  modelId: ['모델id', 'modelid'],
  purchaseYear: ['도입연도', '도입년도', '연도', 'purchaseyear'],
  brand: ['브랜드', 'brand'],
  manufacturer: ['제조사', 'manufacturer'],
  modelName: ['모델명', 'modelname'],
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

function isDeviceTypeHeaderMatch_(norm) {
  if (!norm) return false;
  const stripped = stripHeaderDecorations_(norm);
  const aliases = DEVICE_HEADER_ALIASES.deviceType;
  if (aliases.indexOf(norm) !== -1 || aliases.indexOf(stripped) !== -1) return true;
  // '모델id' / 'modelid' 제외하고 기기종류/모델 계열 키워드가 포함된 헤더 허용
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
 * Devices 시트 헤더명(표준 한글 8컬럼 및 영문 컬럼 모두 지원)을 기준으로 동적 컬럼 인덱스 맵 생성
 */
function buildDeviceHeaderIndex_(headers) {
  const map = {};
  const rawHeaders = headers || [];
  const normalizedList = rawHeaders.map(normalizeHeaderKey_);
  const strippedList = normalizedList.map(stripHeaderDecorations_);

  // 1단계: 정확/정규화 별칭 매칭
  Object.keys(DEVICE_HEADER_ALIASES).forEach(function (canonical) {
    const aliases = DEVICE_HEADER_ALIASES[canonical];
    for (let i = 0; i < normalizedList.length; i++) {
      if (aliases.indexOf(normalizedList[i]) !== -1 || aliases.indexOf(strippedList[i]) !== -1) {
        map[canonical] = i;
        break;
      }
    }
  });

  // 헤더가 비어 있거나 인식 가능한 기기 헤더가 전혀 없을 때 표준 8컬럼 순서로 안전 폴백
  if (map.deviceId === undefined && map.studentId === undefined && map.ip === undefined) {
    return {
      studentId: 0,
      studentName: 1,
      ip: 2,
      deviceId: 3,
      serial: 4,
      enrollmentStatus: 5,
      deviceType: 6,
      note: 7,
    };
  }

  // 2단계: deviceType이 아직 미매핑이면 모델명 컬럼 또는 부분 키워드 매칭 컬럼 연결
  if (map.deviceType === undefined && map.modelName !== undefined) {
    map.deviceType = map.modelName;
  }

  const claimedIndices = {};
  Object.keys(map).forEach(function (k) {
    claimedIndices[map[k]] = k;
  });

  if (map.deviceType === undefined) {
    for (let i = 0; i < normalizedList.length; i++) {
      if (claimedIndices[i] === undefined && isDeviceTypeHeaderMatch_(normalizedList[i])) {
        map.deviceType = i;
        claimedIndices[i] = 'deviceType';
        break;
      }
    }
  }

  // 3단계: 표준 8컬럼(A:학번, B:이름, C:IP, D:관리번호, E:시리얼번호, F:재학여부, G:기기종류, H:비고)의
  // G열(인덱스 6)이 다른 필드에 점유되지 않았거나 표준 8컬럼 구조라면 G열을 기기종류로 자동 매핑
  const isStandard8ColLayout =
    map.studentId === 0 && map.studentName === 1 && map.ip === 2 && map.deviceId === 3;
  if (map.deviceType === undefined) {
    if (isStandard8ColLayout || (rawHeaders.length > 6 && claimedIndices[6] === undefined)) {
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
  const normalizedList = (headers || []).map(normalizeHeaderKey_);
  const strippedList = normalizedList.map(stripHeaderDecorations_);

  Object.keys(DEVICE_HEADER_ALIASES).forEach(function (canonical) {
    const aliases = DEVICE_HEADER_ALIASES[canonical];
    const indices = [];
    for (let i = 0; i < normalizedList.length; i++) {
      const matched =
        aliases.indexOf(normalizedList[i]) !== -1 ||
        aliases.indexOf(strippedList[i]) !== -1 ||
        (canonical === 'deviceType' && isDeviceTypeHeaderMatch_(normalizedList[i]));
      if (matched) {
        indices.push(i);
      }
    }
    if (indices.length > 0) {
      map[canonical] = indices;
    }
  });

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
 * Devices 시트를 헤더 이름 기반으로 읽어 표준 DeviceRecord 배열로 변환
 * - 표준 8컬럼 시트에서는 5자리 학번으로부터 학년·반·번호를 자동 추출
 * - 구버전 19컬럼 appendRow로 3열 밀려 저장된 레거시 행도 안전하게 자동 복구
 * - 프론트/외부 호환을 위해 8대 표준 필드(studentId, studentName/name, ip, deviceId/assetId,
 *   serial/serialNumber, enrollmentStatus/isEnrolled, deviceType/deviceModel, note/notes/memo) 일관 반환
 */
function readDevicesAsObjects_() {
  const sheet = getSheet_('Devices');
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];

  const headers = values[0];
  const idx = buildDeviceHeaderIndex_(headers);
  const candidates = buildDeviceHeaderCandidates_(headers);
  const validLocations = ['교실', '보관', '수리'];
  const validStatuses = ['정상', '고장', '분실', '수리중'];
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

    // 완전 빈 행 건너뛰기
    if (!deviceId && !rawStudentId && !studentName && !ip) continue;

    // 구버전 19컬럼 appendRow로 3열 밀린 레거시 행 자동 감지 및 복구:
    // (ip 칸에 5자리 학번이 들어가 있고, note 칸에 정상 IPv4가 들어간 경우)
    const isLegacyShifted = /^\d{5}$/.test(ip) && isValidIpv4_(note);
    if (isLegacyShifted) {
      effectiveStudentId = ip;
      ip = note;
      if (rawStatus && validStatuses.indexOf(rawStatus) === -1) {
        studentName = rawStatus;
      }
      if (rawLocation && validLocations.indexOf(rawLocation) === -1 && !deviceType) {
        deviceType = rawLocation;
      }
      const compStr = String(rawComp === null || rawComp === undefined ? '' : rawComp).trim();
      if (compStr && compStr.charAt(0) !== '{') {
        rawEnroll = compStr;
        rawComp = '';
      }
      const tailStatus = row.length > 16 ? String(row[16] || '').trim() : '';
      rawStatus = validStatuses.indexOf(tailStatus) !== -1 ? tailStatus : '정상';
      rawLocation = '교실';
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

    let parsedComponents = { pen: true, case: true, charger: true, handedOut: true };
    if (rawComp) {
      try {
        const p = JSON.parse(String(rawComp));
        if (p && typeof p === 'object') parsedComponents = p;
      } catch (_) {}
    }

    const rawPurchaseYear = getCell('purchaseYear');
    let resolvedDeviceType = deviceType || modelName;
    if (!resolvedDeviceType && row.length > 6) {
      const col6ClaimedByOther = Object.keys(idx).some(function (k) {
        return k !== 'deviceType' && k !== 'modelName' && idx[k] === 6;
      });
      if (!col6ClaimedByOther || (idx.studentId === 0 && idx.ip === 2 && idx.deviceId === 3)) {
        const gVal = String(row[6] === null || row[6] === undefined ? '' : row[6]).trim();
        if (gVal) resolvedDeviceType = gVal;
      }
    }
    const resolvedLocation = validLocations.indexOf(rawLocation) !== -1 ? rawLocation : '교실';
    const resolvedStatus = validStatuses.indexOf(rawStatus) !== -1 ? rawStatus : '정상';
    const resolvedEnroll = rawEnroll || '';

    result.push({
      studentId: studentId,
      studentName: studentName,
      name: studentName,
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
      note: note,
      notes: note,
      memo: note,
      modelId: String(getCell('modelId')).trim(),
      purchaseYear: rawPurchaseYear === '' ? null : Number(rawPurchaseYear),
      brand: String(getCell('brand')).trim(),
      manufacturer: String(getCell('manufacturer')).trim(),
      location: resolvedLocation,
      grade: grade,
      classNum: classNum,
      studentNo: studentNo,
      status: resolvedStatus,
      components: parsedComponents,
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

function deviceToAlignedRow_(d, colCount, idx, baseRow) {
  const row = baseRow ? baseRow.slice(0, colCount) : new Array(colCount).fill('');
  while (row.length < colCount) row.push('');

  const studentId = formatStudentIdGas_(d);
  const parsedSid = parseStudentIdGas_(studentId);
  const grade = d.grade != null && d.grade !== '' ? d.grade : parsedSid.grade != null ? parsedSid.grade : '';
  const classNum = d.classNum != null && d.classNum !== '' ? d.classNum : parsedSid.classNum != null ? parsedSid.classNum : '';
  const studentNo = d.studentNo != null && d.studentNo !== '' ? d.studentNo : parsedSid.studentNo != null ? parsedSid.studentNo : '';

  const studentName = String(d.studentName || d.name || '').trim();
  const deviceId = String(d.deviceId || d.assetId || '').trim();
  const serial = String(d.serial || d.serialNumber || '').trim();
  const enrollmentStatus = String(
    d.enrollmentStatus !== undefined ? d.enrollmentStatus : d.isEnrolled !== undefined ? d.isEnrolled : ''
  ).trim();
  const deviceType = String(
    d.deviceType || d.deviceModel || d.model || d.modelName || d['기기종류'] || ''
  ).trim();
  const note = String(
    d.note !== undefined ? d.note : d.notes !== undefined ? d.notes : d.memo !== undefined ? d.memo : ''
  ).trim();

  if (idx.studentId !== undefined) row[idx.studentId] = studentId;
  if (idx.studentName !== undefined) row[idx.studentName] = studentName;
  if (idx.ip !== undefined) row[idx.ip] = String(d.ip || '').trim();
  if (idx.deviceId !== undefined) row[idx.deviceId] = deviceId;
  if (idx.serial !== undefined) row[idx.serial] = serial;
  if (idx.enrollmentStatus !== undefined) row[idx.enrollmentStatus] = enrollmentStatus;
  if (idx.deviceType !== undefined) row[idx.deviceType] = deviceType;
  if (idx.note !== undefined) row[idx.note] = note;

  if (idx.modelId !== undefined) row[idx.modelId] = String(d.modelId || '').trim();
  if (idx.purchaseYear !== undefined) row[idx.purchaseYear] = d.purchaseYear != null ? d.purchaseYear : '';
  if (idx.brand !== undefined) row[idx.brand] = String(d.brand || '').trim();
  if (idx.manufacturer !== undefined) row[idx.manufacturer] = String(d.manufacturer || '').trim();
  if (idx.modelName !== undefined) row[idx.modelName] = String(d.modelName || deviceType || '').trim();
  if (idx.location !== undefined) row[idx.location] = String(d.location || '교실');
  if (idx.grade !== undefined) row[idx.grade] = grade;
  if (idx.classNum !== undefined) row[idx.classNum] = classNum;
  if (idx.studentNo !== undefined) row[idx.studentNo] = studentNo;
  if (idx.status !== undefined) row[idx.status] = String(d.status || '정상');
  if (idx.components !== undefined) {
    row[idx.components] = JSON.stringify(
      d.components || { pen: true, case: true, charger: true, handedOut: true }
    );
  }
  return row;
}

function deviceToRow_(d) {
  return [
    formatStudentIdGas_(d),
    String(d.studentName || d.name || '').trim(),
    String(d.ip || '').trim(),
    String(d.deviceId || d.assetId || '').trim(),
    String(d.serial || d.serialNumber || '').trim(),
    String(d.enrollmentStatus !== undefined ? d.enrollmentStatus : d.isEnrolled || '').trim(),
    String(d.deviceType || d.deviceModel || d.model || d.modelName || d['기기종류'] || '').trim(),
    String(d.note !== undefined ? d.note : d.notes !== undefined ? d.notes : d.memo || '').trim(),
  ];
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

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
