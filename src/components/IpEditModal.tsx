import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  GripHorizontal,
  Info,
  Lock,
  Maximize2,
  Minus,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  DeviceComponents,
  DeviceLocation,
  DeviceModelRecord,
  DeviceRecord,
  DeviceStatus,
  RolePermissionFlags,
  UserRole,
} from '../types';
import { isValidIpv4 } from '../utils/ipValidation';
import {
  getDisplayStudentId,
  isUnassignedDeviceId,
  parseStudentId,
} from '../utils/gradeClassSort';
import { normalizeComponents } from '../utils/deviceComponents';
import { DEFAULT_EMAIL_DOMAIN } from '../utils/emailDomain';
import {
  canCreateOrDeleteDevice,
  canEditDeviceMasterFields,
  canEditDeviceStatusAndComponents,
  STATUS_CHECK_OPTIONS,
} from '../utils/permissions';
import {
  DEVICE_LOCATION_OPTIONS,
  SELECTABLE_DEVICE_STATUSES,
  isStudentSpareDevice,
  isTeacherSpareDevice,
  normalizeDeviceLocation,
  normalizeDeviceStatus,
} from '../utils/deviceStatusLocation';

interface IpEditModalProps {
  role: UserRole;
  permissions?: RolePermissionFlags;
  device: DeviceRecord | null;
  createOpen?: boolean;
  allDevices: DeviceRecord[];
  deviceModels: DeviceModelRecord[];
  commonWifiId: string;
  commonWifiPw: string;
  studentEmailDomain?: string;
  onClose: () => void;
  onSave: (params: {
    deviceId: string;
    ip: string;
    serial?: string;
    modelId?: string;
    purchaseYear: number | null;
    deviceType: string;
    brand?: string;
    manufacturer?: string;
    modelName?: string;
    location?: DeviceLocation;
    status?: DeviceStatus;
    components?: DeviceComponents;
    studentId?: string;
    studentName?: string;
    email?: string;
    enrollmentStatus?: string;
    department?: string;
    note: string;
  }) => Promise<void>;
  onSaveStatusOnly?: (params: {
    deviceId: string;
    status: DeviceStatus;
    components: DeviceComponents;
    note: string;
  }) => Promise<void>;
  onCreate?: (params: {
    deviceId: string;
    serial: string;
    modelId?: string;
    purchaseYear: number | null;
    deviceType: string;
    brand?: string;
    manufacturer?: string;
    modelName?: string;
    location: DeviceLocation;
    grade?: number | null;
    classNum?: number | null;
    studentNo?: number | null;
    studentId?: string;
    studentName?: string;
    email?: string;
    enrollmentStatus?: string;
    ip: string;
    status?: DeviceStatus;
    components?: DeviceComponents;
    department?: string;
    note: string;
  }) => Promise<void>;
}

function deriveComponentsFromModel(
  model: DeviceModelRecord,
  handedOut: boolean
): DeviceComponents {
  const joined = normalizeComponents(model.defaultComponents).join(' ');
  return {
    pen: joined.includes('펜'),
    case:
      joined.includes('케이스') ||
      joined.includes('키보드') ||
      joined.includes('파우치'),
    charger: joined.includes('충전기'),
    handedOut,
  };
}

function normalizeEnrollmentToOX(raw: string | undefined | null): 'O' | 'X' {
  const trimmed = String(raw ?? '').trim();
  const upper = trimmed.toUpperCase();
  if (
    upper === 'X' ||
    upper === 'N' ||
    upper === 'FALSE' ||
    trimmed.includes('비재학') ||
    trimmed.includes('전출') ||
    trimmed.includes('자퇴') ||
    trimmed.includes('휴학') ||
    trimmed.includes('졸업') ||
    trimmed.includes('미배정')
  ) {
    return 'X';
  }
  return 'O';
}

function getModelDisplayLabel(model: DeviceModelRecord): string {
  return (model.modelName || model.deviceType || '').trim();
}

function formatLocalYmd(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function prependPreviousUserToNote(
  currentNote: string,
  sid: string,
  sName: string
): string {
  const cleanSid = sid.trim();
  const cleanName = sName.trim();
  const userTokens = [cleanSid, cleanName].filter(Boolean).join(' ');
  if (!userTokens) return currentNote;

  const existing = currentNote.trim();
  const dupMarker = `전 사용자: ${userTokens}`;
  if (existing.includes(dupMarker)) {
    return currentNote;
  }

  const prefix = `전 사용자: ${userTokens} (${formatLocalYmd()} 예비 전환)`;
  return existing ? `${prefix} / ${existing}` : prefix;
}

interface ParsedPreviousUser {
  studentId: string;
  studentName: string;
  displayLabel: string;
  restoredNote: string;
}

const PREV_USER_SPARE_REGEX =
  /전\s*사용자\s*:\s*([^(/\n]+?)\s*\(\s*\d{4}-\d{2}-\d{2}\s*예비\s*전환\s*\)/;

function parsePreviousUserFromNote(noteText: string): ParsedPreviousUser | null {
  const raw = String(noteText ?? '');
  const match = PREV_USER_SPARE_REGEX.exec(raw);
  if (!match) return null;

  const userPart = match[1].trim();
  if (!userPart) return null;

  const sidAndName = /^(\d{4,6})\s+(.+)$/.exec(userPart);
  let extractedSid = '';
  let extractedName = '';
  if (sidAndName) {
    extractedSid = sidAndName[1].trim();
    extractedName = sidAndName[2].trim();
  } else if (/^\d{4,6}$/.test(userPart)) {
    extractedSid = userPart;
  } else {
    extractedName = userPart;
  }

  const displayLabel = [extractedSid, extractedName].filter(Boolean).join(' ');
  if (!displayLabel) return null;

  const before = raw.slice(0, match.index).replace(/\s*\/\s*$/, '').trim();
  const after = raw
    .slice(match.index + match[0].length)
    .replace(/^\s*\/\s*/, '')
    .trim();
  const restoredNote = [before, after].filter(Boolean).join(' / ');

  return {
    studentId: extractedSid,
    studentName: extractedName,
    displayLabel,
    restoredNote,
  };
}

export function IpEditModal({
  role,
  permissions,
  device,
  createOpen = false,
  allDevices,
  deviceModels,
  studentEmailDomain = DEFAULT_EMAIL_DOMAIN,
  onClose,
  onSave,
  onSaveStatusOnly,
  onCreate,
}: IpEditModalProps) {
  const canCreateDevice = canCreateOrDeleteDevice(role);
  const isMasterEditable = canEditDeviceMasterFields(role, permissions);
  const isStatusEditable = canEditDeviceStatusAndComponents(role, permissions);
  const isReadOnly = !isMasterEditable && !isStatusEditable;
  const isCreateMode = canCreateDevice && createOpen && !device;
  const isOpen = Boolean(device) || (canCreateDevice && createOpen);
  const resolvedEmailDomain =
    (studentEmailDomain || '').trim().replace(/^@+/, '') || DEFAULT_EMAIL_DOMAIN;

  const [deviceId, setDeviceId] = useState('');
  const [serial, setSerial] = useState('');
  const [location, setLocation] = useState<DeviceLocation>('교실');
  const [status, setStatus] = useState<DeviceStatus>('정상');
  const [components, setComponents] = useState<DeviceComponents>({
    pen: true,
    case: true,
    charger: true,
    handedOut: true,
  });
  const [grade, setGrade] = useState('1');
  const [classNum, setClassNum] = useState('1');
  const [studentNo, setStudentNo] = useState('');
  const [studentId, setStudentId] = useState('');
  const [studentName, setStudentName] = useState('');
  const [email, setEmail] = useState('');
  const [enrollmentStatus, setEnrollmentStatus] = useState<'O' | 'X'>('O');

  const [selectedModelId, setSelectedModelId] = useState('');
  const [isCustomModel, setIsCustomModel] = useState(false);
  const [deviceType, setDeviceType] = useState('');
  const [brand, setBrand] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [modelName, setModelName] = useState('');
  const [purchaseYear, setPurchaseYear] = useState('');

  const [ip, setIp] = useState('');
  const [department, setDepartment] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  // Dirty-state comparison snapshot
  const [initialSnapshot, setInitialSnapshot] = useState<{
    deviceId: string;
    serial: string;
    location: DeviceLocation;
    status: DeviceStatus;
    components: DeviceComponents;
    grade: string;
    classNum: string;
    studentNo: string;
    studentId: string;
    studentName: string;
    email: string;
    enrollmentStatus: 'O' | 'X';
    selectedModelId: string;
    isCustomModel: boolean;
    deviceType: string;
    ip: string;
    department: string;
    note: string;
  } | null>(null);

  // Modeless floating drawer position & drag state
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [panelPos, setPanelPos] = useState<{ left: number; top: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const clampPanelPosition = useCallback((left: number, top: number) => {
    const panelWidth = panelRef.current?.offsetWidth ?? 450;
    const panelHeight = panelRef.current?.offsetHeight ?? 520;
    const margin = 12;
    const maxLeft = Math.max(margin, window.innerWidth - panelWidth - margin);
    const maxTop = Math.max(margin, window.innerHeight - Math.min(panelHeight, 120) - margin);
    return {
      left: Math.min(Math.max(margin, left), maxLeft),
      top: Math.min(Math.max(margin, top), maxTop),
    };
  }, []);

  // Dock cleanly on the right side when opened
  useEffect(() => {
    if (!isOpen) {
      setPanelPos(null);
      setMinimized(false);
      setConfirmCloseOpen(false);
      return;
    }
    setPanelPos((prev) => {
      if (prev) return prev;
      const defaultWidth = Math.min(450, window.innerWidth - 24);
      const defaultLeft = Math.max(12, window.innerWidth - defaultWidth - 16);
      const defaultTop = window.innerWidth >= 640 ? 52 : 12;
      return { left: defaultLeft, top: defaultTop };
    });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleResize = () => {
      setPanelPos((prev) => (prev ? clampPanelPosition(prev.left, prev.top) : prev));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isOpen, clampPanelPosition]);

  useEffect(() => {
    if (!dragging) return;
    const handleMouseMove = (e: MouseEvent) => {
      const next = clampPanelPosition(
        e.clientX - dragOffsetRef.current.dx,
        e.clientY - dragOffsetRef.current.dy
      );
      setPanelPos(next);
    };
    const handleMouseUp = () => {
      setDragging(false);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [dragging, clampPanelPosition]);

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (!panelRef.current) return;
    const rect = panelRef.current.getBoundingClientRect();
    dragOffsetRef.current = {
      dx: e.clientX - rect.left,
      dy: e.clientY - rect.top,
    };
    setDragging(true);
  };

  const sortedDeviceModels = useMemo(() => {
    return [...deviceModels].sort((a, b) => {
      const yA = a.purchaseYear ?? -1;
      const yB = b.purchaseYear ?? -1;
      if (yA !== yB) return yB - yA;
      return getModelDisplayLabel(a).localeCompare(getModelDisplayLabel(b), 'ko');
    });
  }, [deviceModels]);

  useEffect(() => {
    setSubmitError('');
    setConfirmCloseOpen(false);
    if (device) {
      const matchedModel =
        deviceModels.find((m) => m.id === device.modelId) ||
        deviceModels.find(
          (m) =>
            m.purchaseYear === device.purchaseYear &&
            (m.modelName === device.deviceType ||
              m.modelName === device.modelName ||
              m.deviceType === device.deviceType)
        ) ||
        deviceModels.find(
          (m) =>
            m.modelName === device.deviceType ||
            m.modelName === device.modelName
        );

      const rawLabel =
        device.deviceType ||
        device.modelName ||
        (matchedModel ? getModelDisplayLabel(matchedModel) : '');
      const resolvedModelLabel = /^(19|20)\d{2}$/.test(rawLabel.trim())
        ? matchedModel
          ? getModelDisplayLabel(matchedModel)
          : ''
        : rawLabel;

      const initDeviceId = device.deviceId;
      const initSerial = device.serial || '';
      const initLocation = normalizeDeviceLocation(device.location, {
        rawStatus: device.status,
        hasStudentAssignment: Boolean(device.studentId),
      });
      const initStatus = normalizeDeviceStatus(device.status, {
        isUnassigned: isUnassignedDeviceId(device.deviceId),
      });
      const initComponents: DeviceComponents = {
        pen: device.components?.pen !== false,
        case: device.components?.case !== false,
        charger: device.components?.charger !== false,
        handedOut: device.components?.handedOut !== false,
      };
      const initStudentId = device.studentId || '';
      const initStudentName = device.studentName || '';
      const initEmail = device.email || '';
      const initEnroll = normalizeEnrollmentToOX(device.enrollmentStatus);
      const initIp = device.ip || '';
      const initDepartment = device.department || '';
      const initNote = device.note || '';
      const initSelectedModelId = matchedModel?.id || '';
      const initIsCustomModel = !matchedModel && Boolean(resolvedModelLabel.trim());

      setDeviceId(initDeviceId);
      setSerial(initSerial);
      setLocation(initLocation);
      setStatus(initStatus);
      setComponents(initComponents);
      setStudentId(initStudentId);
      setStudentName(initStudentName);
      setEmail(initEmail);
      setEnrollmentStatus(initEnroll);
      setIp(initIp);
      setDepartment(initDepartment);
      setNote(initNote);
      setSelectedModelId(initSelectedModelId);
      setIsCustomModel(initIsCustomModel);
      setDeviceType(resolvedModelLabel);
      setBrand(matchedModel?.brand || device.brand || '');
      setManufacturer(matchedModel?.manufacturer || device.manufacturer || '');
      setModelName(matchedModel?.modelName || device.modelName || resolvedModelLabel);
      setPurchaseYear(
        matchedModel?.purchaseYear
          ? String(matchedModel.purchaseYear)
          : device.purchaseYear
          ? String(device.purchaseYear)
          : ''
      );
      setInitialSnapshot({
        deviceId: initDeviceId,
        serial: initSerial,
        location: initLocation,
        status: initStatus,
        components: initComponents,
        grade: '1',
        classNum: '1',
        studentNo: '',
        studentId: initStudentId,
        studentName: initStudentName,
        email: initEmail,
        enrollmentStatus: initEnroll,
        selectedModelId: initSelectedModelId,
        isCustomModel: initIsCustomModel,
        deviceType: resolvedModelLabel,
        ip: initIp,
        department: initDepartment,
        note: initNote,
      });
    } else if (createOpen && canCreateDevice) {
      const firstModel = sortedDeviceModels[0];
      const initLabel = firstModel ? getModelDisplayLabel(firstModel) : '';
      const initSelectedModelId = firstModel?.id || '';
      const defaultComponents: DeviceComponents = {
        pen: true,
        case: true,
        charger: true,
        handedOut: true,
      };

      setDeviceId('');
      setSerial('');
      setLocation('교실');
      setStatus('정상');
      setComponents(defaultComponents);
      setGrade('1');
      setClassNum('1');
      setStudentNo('');
      setStudentId('');
      setStudentName('');
      setEmail('');
      setEnrollmentStatus('O');
      setIp('');
      setDepartment('');
      setNote('');
      setIsCustomModel(false);

      if (firstModel) {
        setSelectedModelId(firstModel.id);
        setDeviceType(initLabel);
        setBrand(firstModel.brand);
        setManufacturer(firstModel.manufacturer);
        setModelName(firstModel.modelName || initLabel);
        setPurchaseYear(firstModel.purchaseYear ? String(firstModel.purchaseYear) : '');
      } else {
        setSelectedModelId('');
        setDeviceType('');
        setBrand('');
        setManufacturer('');
        setModelName('');
        setPurchaseYear('');
      }

      setInitialSnapshot({
        deviceId: '',
        serial: '',
        location: '교실',
        status: '정상',
        components: defaultComponents,
        grade: '1',
        classNum: '1',
        studentNo: '',
        studentId: '',
        studentName: '',
        email: '',
        enrollmentStatus: 'O',
        selectedModelId: initSelectedModelId,
        isCustomModel: false,
        deviceType: initLabel,
        ip: '',
        department: '',
        note: '',
      });
    }
  }, [device, createOpen, canCreateDevice, deviceModels, sortedDeviceModels]);

  // Auto-suggest studentId in create mode when grade/class/no are filled
  useEffect(() => {
    if (!isCreateMode) return;
    const g = Number(grade);
    const c = Number(classNum);
    const n = Number(studentNo);
    if (g > 0 && c > 0 && n > 0) {
      setStudentId(`${g}${String(c).padStart(2, '0')}${String(n).padStart(2, '0')}`);
    }
  }, [isCreateMode, grade, classNum, studentNo]);

  const handleStudentIdChange = (nextSid: string) => {
    setStudentId(nextSid);
    if (!isCreateMode) return;
    const parsed = parseStudentId(nextSid);
    if (parsed.grade && parsed.classNum && parsed.studentNo) {
      setGrade(String(parsed.grade));
      setClassNum(String(parsed.classNum));
      setStudentNo(String(parsed.studentNo));
    }
  };

  const selectedModel = useMemo(
    () => deviceModels.find((m) => m.id === selectedModelId) ?? null,
    [deviceModels, selectedModelId]
  );

  const handleSelectModel = (value: string) => {
    if (value === '__CUSTOM__') {
      setIsCustomModel(true);
      setSelectedModelId('');
      setBrand('');
      setManufacturer('');
      return;
    }
    setIsCustomModel(false);
    if (!value) {
      setSelectedModelId('');
      setDeviceType('');
      setBrand('');
      setManufacturer('');
      setModelName('');
      setPurchaseYear('');
      return;
    }
    const matched = deviceModels.find((m) => m.id === value);
    if (matched) {
      const label = getModelDisplayLabel(matched);
      setSelectedModelId(matched.id);
      setDeviceType(label);
      setBrand(matched.brand);
      setManufacturer(matched.manufacturer);
      setModelName(matched.modelName || label);
      setPurchaseYear(matched.purchaseYear ? String(matched.purchaseYear) : '');
    }
  };

  const isUnassignedCreate =
    isCreateMode &&
    location === '교실' &&
    !deviceId.trim() &&
    Boolean(studentName.trim()) &&
    Boolean(studentId.trim());

  const autoUnassignedDeviceId = isUnassignedCreate
    ? `UNASSIGNED-${studentId.trim()}`
    : '';

  const canSubmitCreate =
    Boolean(deviceId.trim()) || isUnassignedCreate;

  const isEditingUnassigned =
    !isCreateMode &&
    Boolean(device) &&
    (status === '미배정' || isUnassignedDeviceId(device?.deviceId));

  const isSpareMode = location === '학생 예비' || location === '교원 예비';

  const parsedPrevUser = useMemo(
    () =>
      !isCreateMode && location === '학생 예비'
        ? parsePreviousUserFromNote(note)
        : null,
    [isCreateMode, location, note]
  );

  const wasOriginallySpareDevice =
    !isCreateMode &&
    initialSnapshot !== null &&
    (initialSnapshot.location === '학생 예비' ||
      initialSnapshot.location === '교원 예비');

  const getOriginalPreviousUser = () => {
    const origSid = (
      initialSnapshot?.studentId ||
      (device ? getDisplayStudentId(device) : '')
    ).trim();
    const origName = (
      initialSnapshot?.studentName ??
      device?.studentName ??
      ''
    ).trim();
    return { origSid, origName };
  };

  const handleLocationChange = (nextLocation: DeviceLocation) => {
    if (!isMasterEditable) return;
    const prevLocation = location;
    setLocation(nextLocation);
    if (
      nextLocation === '학생 예비' &&
      prevLocation === '교실' &&
      !wasOriginallySpareDevice &&
      !isCreateMode
    ) {
      const { origSid, origName } = getOriginalPreviousUser();
      setNote((prev) => prependPreviousUserToNote(prev, origSid, origName));
    }
  };

  const handleStatusChange = (nextStatus: DeviceStatus) => {
    if (!isMasterEditable && !isStatusEditable) return;
    if (!isMasterEditable) {
      if (!STATUS_CHECK_OPTIONS.includes(nextStatus)) return;
      setStatus(nextStatus);
      return;
    }
    setStatus(nextStatus);
  };

  const handleToggleComponentField = (key: keyof DeviceComponents) => {
    if (!isStatusEditable) return;
    setComponents((prev) => ({
      ...prev,
      [key]: !(prev[key] !== false),
    }));
  };

  const handleRestorePreviousUser = () => {
    if (!isMasterEditable || !parsedPrevUser) return;
    if (parsedPrevUser.studentId) {
      setStudentId(parsedPrevUser.studentId);
    }
    if (parsedPrevUser.studentName) {
      setStudentName(parsedPrevUser.studentName);
    }
    setStatus('정상');
    setLocation('교실');
    setEnrollmentStatus('O');
    setNote(parsedPrevUser.restoredNote);
  };

  const liveWarnings = useMemo(() => {
    if (!isOpen) return [];
    const warnings: string[] = [];

    const effectiveCreateId = isCreateMode
      ? deviceId.trim() || autoUnassignedDeviceId
      : '';

    if (isCreateMode && effectiveCreateId) {
      const dupId = allDevices.find((d) => d.deviceId === effectiveCreateId);
      if (dupId) {
        warnings.push(`이미 등록된 관리번호입니다: ${dupId.deviceId}`);
      }
    }

    const trimmedIp = ip.trim();
    const targetLocation = location;
    const skipMissingIpWarning = isUnassignedCreate || isEditingUnassigned || isSpareMode;

    if (!trimmedIp) {
      if (targetLocation === '교실' && !skipMissingIpWarning) {
        warnings.push('교실 배정 기기의 IP가 비어 있습니다 (IP 미설정 경고 발생).');
      }
    } else {
      if (!isValidIpv4(trimmedIp)) {
        warnings.push('올바른 IPv4 형식이 아닙니다 (예: 10.101.21.15).');
      }
      const dup = allDevices.find(
        (d) =>
          (isCreateMode || d.deviceId !== device?.deviceId) &&
          d.ip.trim() === trimmedIp
      );
      if (dup) {
        warnings.push(
          `${dup.deviceId} (${dup.studentName || dup.location}) 기기와 IP가 중복됩니다.`
        );
      }
    }
    return warnings;
  }, [
    isOpen,
    isCreateMode,
    deviceId,
    autoUnassignedDeviceId,
    isUnassignedCreate,
    isEditingUnassigned,
    isSpareMode,
    ip,
    location,
    device,
    allDevices,
  ]);

  const isDirty = useMemo(() => {
    if (!initialSnapshot) return false;
    const componentsChanged =
      components.pen !== initialSnapshot.components.pen ||
      components.case !== initialSnapshot.components.case ||
      components.charger !== initialSnapshot.components.charger ||
      (components.handedOut !== false) !== (initialSnapshot.components.handedOut !== false);

    if (
      status !== initialSnapshot.status ||
      componentsChanged ||
      note !== initialSnapshot.note
    ) {
      return true;
    }

    if (!isMasterEditable) {
      return false;
    }

    if (
      deviceId !== initialSnapshot.deviceId ||
      serial !== initialSnapshot.serial ||
      location !== initialSnapshot.location ||
      studentId !== initialSnapshot.studentId ||
      studentName !== initialSnapshot.studentName ||
      email !== initialSnapshot.email ||
      enrollmentStatus !== initialSnapshot.enrollmentStatus ||
      selectedModelId !== initialSnapshot.selectedModelId ||
      isCustomModel !== initialSnapshot.isCustomModel ||
      deviceType !== initialSnapshot.deviceType ||
      ip !== initialSnapshot.ip ||
      department !== initialSnapshot.department
    ) {
      return true;
    }
    if (
      isCreateMode &&
      (grade !== initialSnapshot.grade ||
        classNum !== initialSnapshot.classNum ||
        studentNo !== initialSnapshot.studentNo)
    ) {
      return true;
    }
    return false;
  }, [
    initialSnapshot,
    isMasterEditable,
    isCreateMode,
    deviceId,
    serial,
    location,
    status,
    components,
    grade,
    classNum,
    studentNo,
    studentId,
    studentName,
    email,
    enrollmentStatus,
    selectedModelId,
    isCustomModel,
    deviceType,
    ip,
    department,
    note,
  ]);

  const autoFillStudentId =
    studentId.trim() || (!isCreateMode && device ? getDisplayStudentId(device) : '');

  const handleAutoFillEmail = () => {
    if (!autoFillStudentId) return;
    setEmail(`${autoFillStudentId}@${resolvedEmailDomain}`);
  };

  const handleRequestClose = () => {
    if (saving) return;
    if (isDirty) {
      setMinimized(false);
      setConfirmCloseOpen(true);
      return;
    }
    setConfirmCloseOpen(false);
    onClose();
  };

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    if (isCreateMode && (!canCreateDevice || !canSubmitCreate)) return;
    setSubmitError('');
    setSaving(true);
    try {
      if (!isMasterEditable) {
        if (!isStatusEditable || !device || !onSaveStatusOnly) return;
        await onSaveStatusOnly({
          deviceId: device.deviceId,
          status,
          components,
          note: note.trim(),
        });
        onClose();
        return;
      }

      const parsedYear = purchaseYear.trim() ? Number(purchaseYear.trim()) : null;
      const validYear = parsedYear && Number.isInteger(parsedYear) ? parsedYear : null;
      const cleanDeviceType = deviceType.trim();

      if (isCreateMode) {
        if (!onCreate) return;
        const cleanSid = studentId.trim();
        const parsedSid = parseStudentId(cleanSid);
        const gNum = parsedSid.grade ?? (grade ? Number(grade) : null);
        const cNum = parsedSid.classNum ?? (classNum ? Number(classNum) : null);
        const sNum = parsedSid.studentNo ?? (studentNo ? Number(studentNo) : null);
        const finalDeviceId = deviceId.trim() || autoUnassignedDeviceId;
        const isUnassigned = !deviceId.trim() || isUnassignedDeviceId(finalDeviceId);

        const finalLocation: DeviceLocation = location;
        const finalStatus: DeviceStatus = isUnassigned ? '미배정' : status;
        const isClassroomCreate = finalLocation === '교실';
        const isTeacherAssignedCreate = finalLocation === '교원 배정';
        const keepName = isClassroomCreate || isTeacherAssignedCreate;
        const keepEmailAndDept = isClassroomCreate || isTeacherAssignedCreate;

        await onCreate({
          deviceId: finalDeviceId,
          serial: serial.trim(),
          modelId: selectedModelId,
          purchaseYear: validYear,
          deviceType: cleanDeviceType,
          brand: brand.trim(),
          manufacturer: manufacturer.trim(),
          modelName: modelName.trim() || cleanDeviceType,
          location: finalLocation,
          grade: isClassroomCreate ? gNum : null,
          classNum: isClassroomCreate ? cNum : null,
          studentNo: isClassroomCreate ? sNum : null,
          studentId: isClassroomCreate ? cleanSid : '',
          studentName: keepName ? studentName.trim() : '',
          email: keepEmailAndDept ? email.trim() : '',
          enrollmentStatus: isClassroomCreate ? enrollmentStatus.trim() : '',
          ip: ip.trim(),
          status: finalStatus,
          components: selectedModel
            ? deriveComponentsFromModel(selectedModel, keepName && !isUnassigned)
            : {
                pen: true,
                case: true,
                charger: true,
                handedOut: keepName && !isUnassigned,
              },
          department: keepEmailAndDept ? department.trim() : '',
          note: note.trim(),
        });
        onClose();
        return;
      }

      if (!device) return;
      const finalEditLocation: DeviceLocation = location;
      const finalEditStatus: DeviceStatus = status;

      const wasOriginallySpare =
        isStudentSpareDevice(device) || isTeacherSpareDevice(device);
      const willBeStudentSpare = finalEditLocation === '학생 예비';
      let finalNote = note.trim();
      if (!wasOriginallySpare && willBeStudentSpare && device.location === '교실') {
        const { origSid, origName } = getOriginalPreviousUser();
        finalNote = prependPreviousUserToNote(finalNote, origSid, origName);
      }

      const isTeacherCategory =
        finalEditLocation === '교원 배정' || finalEditLocation === '교원 예비';

      await onSave({
        deviceId: device.deviceId,
        ip: ip.trim(),
        serial: serial.trim(),
        modelId: selectedModelId,
        purchaseYear: validYear,
        deviceType: cleanDeviceType || device.deviceType,
        brand: brand.trim(),
        manufacturer: manufacturer.trim(),
        modelName: modelName.trim() || cleanDeviceType,
        location: finalEditLocation,
        status: finalEditStatus,
        components: isStatusEditable ? components : undefined,
        studentId: isTeacherCategory ? '' : studentId.trim(),
        studentName: finalEditLocation === '교원 예비' ? '' : studentName.trim(),
        email: email.trim(),
        enrollmentStatus: isTeacherCategory ? '' : enrollmentStatus.trim(),
        department: department.trim(),
        note: finalNote,
      });
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '저장 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby="ip-edit-modal-title"
      style={
        panelPos
          ? { left: `${panelPos.left}px`, top: `${panelPos.top}px` }
          : { right: '16px', top: '52px' }
      }
      className={`fixed z-50 flex w-[450px] max-w-[calc(100vw-1.5rem)] flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl print:hidden ${
        minimized ? '' : 'max-h-[calc(100vh-1.5rem)]'
      } ${dragging ? 'select-none ring-2 ring-blue-500/30' : ''}`}
    >
      {/* Draggable Header Bar */}
      <div
        onMouseDown={handleHeaderMouseDown}
        className="flex shrink-0 cursor-grab items-center justify-between gap-2 rounded-t-2xl border-b border-slate-200 bg-slate-50/90 px-4 py-2.5 active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-2">
          <GripHorizontal
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-slate-400"
          />
          <div className="flex min-w-0 items-center gap-2">
            <h2
              id="ip-edit-modal-title"
              className="truncate text-[15px] font-bold tracking-tight text-slate-900"
            >
              {isCreateMode
                ? '개별 기기 신규 등록'
                : isMasterEditable
                ? '무선 IP · 기기 정보 수정'
                : isStatusEditable
                ? '기기 상태 · 구성품 · 비고 체크'
                : '기기 정보 조회 (읽기 전용)'}
            </h2>
            {isReadOnly ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-200/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                <Lock className="h-2.5 w-2.5" />
                읽기 전용
              </span>
            ) : (
              !isMasterEditable && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-200/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                  <Lock className="h-2.5 w-2.5" />
                  마스터 잠금
                </span>
              )
            )}
            {isDirty && !isReadOnly && (
              <span className="inline-flex shrink-0 items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                수정됨
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setMinimized((v) => !v)}
            aria-label={minimized ? '창 펼치기' : '창 최소화'}
            title={minimized ? '펼치기' : '최소화'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-800"
          >
            {minimized ? (
              <Maximize2 className="h-3.5 w-3.5" />
            ) : (
              <Minus className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={handleRequestClose}
            aria-label="닫기"
            title="닫기"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Dirty Close Confirmation Prompt */}
      {!minimized && confirmCloseOpen && (
        <div
          role="alertdialog"
          aria-label="변경사항 저장 확인"
          className="flex shrink-0 flex-col gap-2 border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2 font-semibold">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>저장하지 않은 변경사항이 있습니다. 닫을까요?</span>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmCloseOpen(false)}
              className="h-7 rounded-md border border-amber-300 bg-white px-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100/60"
            >
              계속 편집
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmCloseOpen(false);
                onClose();
              }}
              className="h-7 rounded-md bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700"
            >
              저장 안 하고 닫기
            </button>
          </div>
        </div>
      )}

      {/* Body Form */}
      {!minimized && (
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-2.5">
            {isReadOnly ? (
              <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-100/90 px-3 py-1.5 text-xs text-slate-700">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                <span>
                  <strong className="font-semibold">읽기 전용 권한:</strong> 현재 역할의 수정 권한이 비활성화되어 있어 조회만 가능합니다.
                </span>
              </div>
            ) : !isMasterEditable ? (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-1.5 text-xs text-amber-950">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                <span>
                  <strong className="font-semibold">상태·구성품·비고만 수정 가능:</strong> 학번·이름·재학여부·IP·시리얼·모델명·이메일 등 마스터 정보 변경은 최고관리자에게 요청해 주세요.
                </span>
              </div>
            ) : !isStatusEditable ? (
              <div className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs text-blue-950">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-700" />
                <span>
                  <strong className="font-semibold">마스터 정보 수정 허용:</strong> 구성품 체크 권한은 현재 잠금 상태입니다.
                </span>
              </div>
            ) : null}

            {isCreateMode ? (
              <>
                {/* [신규 등록 1행] 배치 위치 | 기기 상태 (최상단 우선 선택) */}
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5">
                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-800">배치 위치</label>
                    <select
                      aria-label="배치 위치"
                      value={location}
                      onChange={(e) => handleLocationChange(e.target.value as DeviceLocation)}
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      {DEVICE_LOCATION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-800">기기 상태</label>
                    <select
                      aria-label="기기 상태"
                      value={status}
                      onChange={(e) => handleStatusChange(e.target.value as DeviceStatus)}
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      {SELECTABLE_DEVICE_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* [신규 등록 2행] 관리번호 | 시리얼번호 (S/N) */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <label className="block text-xs font-semibold text-slate-700">관리번호</label>
                      {location === '교실' && !deviceId.trim() && (
                        <span className="text-[10px] font-medium text-indigo-600">
                          비우면 미배정 생성
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={deviceId}
                      onChange={(e) => setDeviceId(e.target.value)}
                      placeholder="예: B107010916_0001"
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700">
                      시리얼번호 (S/N)
                    </label>
                    <input
                      type="text"
                      value={serial}
                      onChange={(e) => setSerial(e.target.value)}
                      placeholder="예: R5KYC01XHMB"
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* [신규 등록 — 교실 (학생 배정) 전용 필드] */}
                {location === '교실' && (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold text-slate-700">학번</label>
                        <input
                          type="text"
                          value={studentId}
                          onChange={(e) => handleStudentIdChange(e.target.value)}
                          placeholder="10105"
                          className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold text-slate-700">이름</label>
                        <input
                          type="text"
                          value={studentName}
                          onChange={(e) => setStudentName(e.target.value)}
                          placeholder="예: 김한결"
                          className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold text-slate-700">재학여부</label>
                        <select
                          aria-label="재학여부"
                          value={enrollmentStatus}
                          onChange={(e) => setEnrollmentStatus(e.target.value as 'O' | 'X')}
                          className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          <option value="O">O (재학)</option>
                          <option value="X">X (비재학)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold text-slate-700">학년</label>
                        <select
                          value={grade}
                          onChange={(e) => setGrade(e.target.value)}
                          className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          <option value="1">1학년</option>
                          <option value="2">2학년</option>
                          <option value="3">3학년</option>
                        </select>
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold text-slate-700">반</label>
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={classNum}
                          onChange={(e) => setClassNum(e.target.value)}
                          className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold text-slate-700">번호</label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={studentNo}
                          onChange={(e) => setStudentNo(e.target.value)}
                          placeholder="5"
                          className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="ip-edit-student-email"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          이메일 주소
                        </label>
                        <span className="text-[10px] text-slate-400">선택 입력</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <input
                          id="ip-edit-student-email"
                          type="text"
                          inputMode="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder={`예: 20401@${resolvedEmailDomain} (미정 시 비워둠)`}
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAutoFillEmail}
                          disabled={!autoFillStudentId}
                          title={
                            autoFillStudentId
                              ? `${autoFillStudentId}@${resolvedEmailDomain} 자동 입력`
                              : '학번을 먼저 입력해 주세요'
                          }
                          className="inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                        >
                          학번으로 자동 입력
                        </button>
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="ip-edit-department"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          과 (학과)
                        </label>
                        <span className="text-[10px] text-slate-400">비고와 별도 저장</span>
                      </div>
                      <input
                        id="ip-edit-department"
                        type="text"
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        placeholder="예: 스마트소프트웨어과, 바이오푸드과, 디지털만화영상과 등"
                        className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </>
                )}

                {/* [신규 등록 — 교원 배정 전용 필드] */}
                {location === '교원 배정' && (
                  <>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold text-slate-700">교사명</label>
                        <input
                          type="text"
                          value={studentName}
                          onChange={(e) => setStudentName(e.target.value)}
                          placeholder="예: 홍길동"
                          className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div className="min-w-0">
                        <label
                          htmlFor="ip-edit-department"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          소속 부서 / 교과
                        </label>
                        <input
                          id="ip-edit-department"
                          type="text"
                          value={department}
                          onChange={(e) => setDepartment(e.target.value)}
                          placeholder="예: 교육정보부, 국어과 등"
                          className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="ip-edit-student-email"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          이메일 주소
                        </label>
                        <span className="text-[10px] text-slate-400">선택 입력</span>
                      </div>
                      <input
                        id="ip-edit-student-email"
                        type="text"
                        inputMode="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="예: teacher@sen.go.kr (선택 입력)"
                        className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </>
                )}

                {/* [신규 등록 — 공통] 기기종류(모델) | 무선 IP 주소 */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        기기종류 (모델)
                      </label>
                      {purchaseYear && (
                        <span className="font-mono text-[11px] font-medium text-slate-500 tabular-nums">
                          [{purchaseYear}]
                        </span>
                      )}
                    </div>
                    <select
                      aria-label="기기종류 (모델)"
                      value={isCustomModel ? '__CUSTOM__' : selectedModelId}
                      onChange={(e) => handleSelectModel(e.target.value)}
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">모델 선택 (미지정)</option>
                      {sortedDeviceModels.map((m) => {
                        const yearLabel = m.purchaseYear ? `[${m.purchaseYear}] ` : '';
                        return (
                          <option key={m.id} value={m.id}>
                            {yearLabel}
                            {getModelDisplayLabel(m)}
                          </option>
                        );
                      })}
                      <option value="__CUSTOM__">직접 입력...</option>
                    </select>
                    {isCustomModel && (
                      <input
                        type="text"
                        value={deviceType}
                        onChange={(e) => {
                          setDeviceType(e.target.value);
                          setModelName(e.target.value);
                        }}
                        placeholder="모델명 직접 입력 (예: Galaxy Tab S9 FE)"
                        className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    )}
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700">
                      {location === '교실' ? '무선 IP 주소' : '무선 IP 주소 (선택)'}
                    </label>
                    <input
                      type="text"
                      value={ip}
                      onChange={(e) => setIp(e.target.value)}
                      placeholder="예: 10.248.170.61"
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* [신규 등록 — 공통] 비고 (메모) */}
                <div className="min-w-0">
                  <label
                    htmlFor="ip-edit-note"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    비고 (메모)
                  </label>
                  <input
                    id="ip-edit-note"
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="보관 위치·특이사항·변경 사유 등 메모"
                    className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <>
                {/* 1행 (2열): 관리번호 | 시리얼번호 (S/N) */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700">관리번호</label>
                    <input
                      type="text"
                      disabled
                      readOnly
                      value={deviceId}
                      onChange={(e) => setDeviceId(e.target.value)}
                      placeholder="예: B107010916_0001"
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-[13px] text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700">
                      시리얼번호 (S/N)
                    </label>
                    <input
                      type="text"
                      disabled={!isMasterEditable}
                      readOnly={!isMasterEditable}
                      value={serial}
                      onChange={(e) => setSerial(e.target.value)}
                      placeholder="예: R5KYC01XHMB"
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-[13px] text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* 2행 (3열): 학번 | 이름 | 재학여부 (교원 배정 시 교사명 단독) */}
                {location === '교원 배정' ? (
                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700">교사명</label>
                    <input
                      type="text"
                      disabled={!isMasterEditable}
                      readOnly={!isMasterEditable}
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      placeholder="예: 홍길동"
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    <div className="min-w-0">
                      <label className="block text-xs font-semibold text-slate-700">학번</label>
                      <input
                        type="text"
                        disabled={!isMasterEditable}
                        readOnly={!isMasterEditable}
                        value={studentId}
                        onChange={(e) => setStudentId(e.target.value)}
                        placeholder="10101"
                        className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-[13px] text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="block text-xs font-semibold text-slate-700">이름</label>
                      <input
                        type="text"
                        disabled={!isMasterEditable}
                        readOnly={!isMasterEditable}
                        value={studentName}
                        onChange={(e) => setStudentName(e.target.value)}
                        placeholder="구주안"
                        className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="block text-xs font-semibold text-slate-700">재학여부</label>
                      <select
                        aria-label="재학여부"
                        disabled={!isMasterEditable}
                        value={enrollmentStatus}
                        onChange={(e) => setEnrollmentStatus(e.target.value as 'O' | 'X')}
                        className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-medium text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                      >
                        <option value="O">O (재학)</option>
                        <option value="X">X (비재학)</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* 3행 (전체 폭): 이메일 주소 */}
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ip-edit-student-email"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      이메일 주소
                    </label>
                    <span className="text-[10px] text-slate-400">
                      {isMasterEditable ? '선택 입력' : '읽기 전용'}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <input
                      id="ip-edit-student-email"
                      type="text"
                      inputMode="email"
                      disabled={!isMasterEditable}
                      readOnly={!isMasterEditable}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={
                        location === '교원 배정'
                          ? '예: teacher@sen.go.kr (선택 입력)'
                          : `예: 20401@${resolvedEmailDomain} (미정 시 비워둠)`
                      }
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                    />
                    {isMasterEditable && location === '교실' && (
                      <button
                        type="button"
                        onClick={handleAutoFillEmail}
                        disabled={!autoFillStudentId}
                        title={
                          autoFillStudentId
                            ? `${autoFillStudentId}@${resolvedEmailDomain} 자동 입력`
                            : '학번을 먼저 입력해 주세요'
                        }
                        className="inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                      >
                        학번으로 자동 입력
                      </button>
                    )}
                  </div>
                </div>

                {/* 4행 (전체 폭): 과 (학과) / 소속 부서·교과 — 비고와 완전 분리 */}
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ip-edit-department"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      {location === '교원 배정' ? '소속 부서 / 교과' : '과 (학과)'}
                    </label>
                    <span className="text-[10px] text-slate-400">
                      {isMasterEditable ? '비고와 별도 저장' : '읽기 전용'}
                    </span>
                  </div>
                  <input
                    id="ip-edit-department"
                    type="text"
                    disabled={!isMasterEditable}
                    readOnly={!isMasterEditable}
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder={
                      location === '교원 배정'
                        ? '예: 교육정보부, 국어과 등'
                        : '예: 스마트소프트웨어과, 바이오푸드과, 디지털만화영상과 등'
                    }
                    className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-900 placeholder:text-slate-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                {/* 5행 (2열): 기기종류(모델) | 무선 IP 주소 */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        기기종류 (모델)
                      </label>
                      {purchaseYear && (
                        <span className="font-mono text-[11px] font-medium text-slate-500 tabular-nums">
                          [{purchaseYear}]
                        </span>
                      )}
                    </div>
                    <select
                      aria-label="기기종류 (모델)"
                      disabled={!isMasterEditable}
                      value={isCustomModel ? '__CUSTOM__' : selectedModelId}
                      onChange={(e) => handleSelectModel(e.target.value)}
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-medium text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">모델 선택 (미지정)</option>
                      {sortedDeviceModels.map((m) => {
                        const yearLabel = m.purchaseYear ? `[${m.purchaseYear}] ` : '';
                        return (
                          <option key={m.id} value={m.id}>
                            {yearLabel}
                            {getModelDisplayLabel(m)}
                          </option>
                        );
                      })}
                      <option value="__CUSTOM__">직접 입력...</option>
                    </select>
                    {isCustomModel && (
                      <input
                        type="text"
                        disabled={!isMasterEditable}
                        readOnly={!isMasterEditable}
                        value={deviceType}
                        onChange={(e) => {
                          setDeviceType(e.target.value);
                          setModelName(e.target.value);
                        }}
                        placeholder="모델명 직접 입력 (예: Galaxy Tab S9 FE)"
                        className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                      />
                    )}
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700">무선 IP 주소</label>
                    <input
                      type="text"
                      disabled={!isMasterEditable}
                      readOnly={!isMasterEditable}
                      value={ip}
                      onChange={(e) => setIp(e.target.value)}
                      placeholder="예: 10.248.170.61"
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-[13px] text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* 6행 (2열): 배치 위치 | 기기 상태 */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700">배치 위치</label>
                    <select
                      aria-label="배치 위치"
                      disabled={!isMasterEditable}
                      value={location}
                      onChange={(e) => handleLocationChange(e.target.value as DeviceLocation)}
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-medium text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                    >
                      {DEVICE_LOCATION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700">
                      기기 상태{' '}
                      {!isMasterEditable && isStatusEditable && (
                        <span className="text-[10px] font-semibold text-blue-600">(편집 가능)</span>
                      )}
                    </label>
                    <select
                      aria-label="기기 상태"
                      disabled={!isMasterEditable && !isStatusEditable}
                      value={status}
                      onChange={(e) => handleStatusChange(e.target.value as DeviceStatus)}
                      className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-medium text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                    >
                      {isMasterEditable ? (
                        <>
                          {SELECTABLE_DEVICE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                          {status === '미배정' && <option value="미배정">미배정</option>}
                        </>
                      ) : (
                        <>
                          {!STATUS_CHECK_OPTIONS.includes(status) && (
                            <option value={status} disabled>
                              {status} (현재 상태)
                            </option>
                          )}
                          {STATUS_CHECK_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  </div>
                </div>

                {/* 7행: 구성품 · 배부 체크 */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">
                      구성품 · 배부 체크
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {isStatusEditable ? '누락 시 클릭하여 전환' : '잠금 (읽기 전용)'}
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ['pen', '터치펜', '있음', '누락'],
                        ['case', '키보드&케이스', '있음', '누락'],
                        ['charger', '충전기', '있음', '누락'],
                        ['handedOut', '배부 상태', '배부됨', '회수됨'],
                      ] as const
                    ).map(([key, label, okText, missText]) => {
                      const ok = components[key] !== false;
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={!isStatusEditable}
                          aria-pressed={ok}
                          onClick={() => handleToggleComponentField(key)}
                          className={`flex h-7 items-center justify-between rounded-lg border px-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                            key === 'handedOut'
                              ? ok
                                ? 'border-blue-200 bg-blue-50 text-blue-800'
                                : 'border-slate-300 bg-white text-slate-600'
                              : ok
                              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                              : 'border-red-200 bg-red-50 text-red-700'
                          }`}
                        >
                          <span className="truncate">{label}</span>
                          <span className="ml-1 shrink-0 text-[11px]">
                            {ok ? okText : missText}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 8행 (전체 폭): 비고 (메모) */}
                <div className="min-w-0">
                  <label
                    htmlFor="ip-edit-note"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    비고 (메모){' '}
                    {!isMasterEditable && isStatusEditable && (
                      <span className="text-[10px] font-semibold text-blue-600">(편집 가능)</span>
                    )}
                  </label>
                  <input
                    id="ip-edit-note"
                    type="text"
                    disabled={isReadOnly}
                    readOnly={isReadOnly}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="전출·파손·누락·변경 사유 등 특이사항 메모"
                    className="mt-0.5 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[13px] text-slate-900 placeholder:text-slate-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </>
            )}

            {isMasterEditable && isSpareMode && !isUnassignedCreate && parsedPrevUser && (
              <button
                type="button"
                onClick={handleRestorePreviousUser}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                이전 사용자({parsedPrevUser.displayLabel})로 복원
              </button>
            )}

            {isUnassignedCreate && (
              <div className="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-900">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
                <span>
                  관리번호가 비어 있어 임시 키{' '}
                  <strong className="font-mono font-semibold">{autoUnassignedDeviceId}</strong> · 상태{' '}
                  <strong className="font-semibold">미배정</strong>으로 등록되며, IP 경고 집계에서 제외됩니다.
                </span>
              </div>
            )}

            {submitError && (
              <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            {liveWarnings.length > 0 && (
              <div className="space-y-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {liveWarnings.map((w) => (
                  <div key={w} className="flex items-start gap-2 font-medium">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sticky Footer Buttons */}
          <div className="flex shrink-0 items-center justify-end gap-2 rounded-b-2xl border-t border-slate-200 bg-slate-50/70 px-4 py-2.5">
            <button
              type="button"
              onClick={handleRequestClose}
              className="h-8 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              {isReadOnly ? '닫기' : '취소'}
            </button>
            {!isReadOnly && (
              <button
                type="submit"
                disabled={saving || (isCreateMode && !canSubmitCreate)}
                className="h-8 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                {saving
                  ? '저장 중...'
                  : isCreateMode
                  ? '개별 기기 등록'
                  : isMasterEditable
                  ? '변경 저장'
                  : '상태 · 비고 저장'}
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
