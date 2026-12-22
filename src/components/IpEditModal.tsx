import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Info, Wifi, X } from 'lucide-react';
import {
  DeviceComponents,
  DeviceLocation,
  DeviceModelRecord,
  DeviceRecord,
  DeviceStatus,
} from '../types';
import { isValidIpv4 } from '../utils/ipValidation';
import {
  getDisplayDeviceId,
  isUnassignedDeviceId,
  parseStudentId,
} from '../utils/gradeClassSort';

interface IpEditModalProps {
  device: DeviceRecord | null;
  createOpen?: boolean;
  allDevices: DeviceRecord[];
  deviceModels: DeviceModelRecord[];
  commonWifiId: string;
  commonWifiPw: string;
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
    studentId?: string;
    studentName?: string;
    enrollmentStatus?: string;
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
    enrollmentStatus?: string;
    ip: string;
    status?: DeviceStatus;
    components?: DeviceComponents;
    note: string;
  }) => Promise<void>;
}

function deriveComponentsFromModel(
  model: DeviceModelRecord,
  handedOut: boolean
): DeviceComponents {
  const joined = model.defaultComponents.join(' ');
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

export function IpEditModal({
  device,
  createOpen = false,
  allDevices,
  deviceModels,
  commonWifiId,
  commonWifiPw,
  onClose,
  onSave,
  onCreate,
}: IpEditModalProps) {
  const isCreateMode = createOpen && !device;
  const isOpen = Boolean(device) || createOpen;

  const [deviceId, setDeviceId] = useState('');
  const [serial, setSerial] = useState('');
  const [location, setLocation] = useState<DeviceLocation>('교실');
  const [grade, setGrade] = useState('1');
  const [classNum, setClassNum] = useState('1');
  const [studentNo, setStudentNo] = useState('');
  const [studentId, setStudentId] = useState('');
  const [studentName, setStudentName] = useState('');
  const [enrollmentStatus, setEnrollmentStatus] = useState<'O' | 'X'>('O');

  const [selectedModelId, setSelectedModelId] = useState('');
  const [isCustomModel, setIsCustomModel] = useState(false);
  const [deviceType, setDeviceType] = useState('');
  const [brand, setBrand] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [modelName, setModelName] = useState('');
  const [purchaseYear, setPurchaseYear] = useState('');

  const [ip, setIp] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const sortedDeviceModels = useMemo(() => {
    return [...deviceModels].sort((a, b) => {
      const yA = a.purchaseYear ?? -1;
      const yB = b.purchaseYear ?? -1;
      if (yA !== yB) return yB - yA;
      return getModelDisplayLabel(a).localeCompare(getModelDisplayLabel(b), 'ko');
    });
  }, [deviceModels]);

  useEffect(() => {
    if (device) {
      setDeviceId(device.deviceId);
      setSerial(device.serial || '');
      setLocation(device.location);
      setStudentId(device.studentId || '');
      setStudentName(device.studentName || '');
      setEnrollmentStatus(normalizeEnrollmentToOX(device.enrollmentStatus));
      setIp(device.ip);
      setNote(device.note);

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

      setSelectedModelId(matchedModel?.id || '');
      setIsCustomModel(!matchedModel && Boolean(resolvedModelLabel.trim()));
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
    } else if (createOpen) {
      const firstModel = sortedDeviceModels[0];
      setDeviceId('');
      setSerial('');
      setLocation('교실');
      setGrade('1');
      setClassNum('1');
      setStudentNo('');
      setStudentId('');
      setStudentName('');
      setEnrollmentStatus('O');
      setIp('');
      setNote('');
      setIsCustomModel(false);

      if (firstModel) {
        const label = getModelDisplayLabel(firstModel);
        setSelectedModelId(firstModel.id);
        setDeviceType(label);
        setBrand(firstModel.brand);
        setManufacturer(firstModel.manufacturer);
        setModelName(firstModel.modelName || label);
        setPurchaseYear(firstModel.purchaseYear ? String(firstModel.purchaseYear) : '');
      } else {
        setSelectedModelId('');
        setDeviceType('');
        setBrand('');
        setManufacturer('');
        setModelName('');
        setPurchaseYear('');
      }
    }
  }, [device, createOpen, deviceModels, sortedDeviceModels]);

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
    (device?.status === '미배정' || isUnassignedDeviceId(device?.deviceId));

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
    const targetLocation = isCreateMode ? location : device?.location ?? '교실';
    const skipMissingIpWarning = isUnassignedCreate || isEditingUnassigned;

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
    ip,
    location,
    device,
    allDevices,
  ]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreateMode && !canSubmitCreate) return;
    setSaving(true);
    try {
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

        await onCreate({
          deviceId: finalDeviceId,
          serial: serial.trim(),
          modelId: selectedModelId,
          purchaseYear: validYear,
          deviceType: cleanDeviceType,
          brand: brand.trim(),
          manufacturer: manufacturer.trim(),
          modelName: modelName.trim() || cleanDeviceType,
          location,
          grade: location === '교실' ? gNum : null,
          classNum: location === '교실' ? cNum : null,
          studentNo: location === '교실' ? sNum : null,
          studentId: location === '교실' ? cleanSid : '',
          studentName: location === '교실' ? studentName.trim() : '',
          enrollmentStatus: location === '교실' ? enrollmentStatus.trim() : '',
          ip: ip.trim(),
          status: isUnassigned ? '미배정' : '정상',
          components: selectedModel
            ? deriveComponentsFromModel(selectedModel, location === '교실' && !isUnassigned)
            : {
                pen: true,
                case: true,
                charger: true,
                handedOut: location === '교실' && !isUnassigned,
              },
          note: note.trim(),
        });
        onClose();
        return;
      }

      if (!device) return;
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
        location,
        studentId: studentId.trim(),
        studentName: studentName.trim(),
        enrollmentStatus: enrollmentStatus.trim(),
        note: note.trim(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-5 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ip-edit-modal-title"
    >
      <div
        className="max-h-[94vh] w-full max-w-3xl overflow-x-hidden overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="min-w-0">
            <h2
              id="ip-edit-modal-title"
              className="text-xl font-bold tracking-tight text-slate-900"
            >
              {isCreateMode ? '개별 기기 신규 등록' : '무선 IP · 기기 정보 수정'}
            </h2>
            {!isCreateMode && device ? (
              <p className="mt-1 truncate font-mono text-sm text-slate-500">
                {getDisplayDeviceId(device.deviceId, '미배정')} · {device.serial || '시리얼 미등록'}
                {' · '}
                {device.grade && device.classNum
                  ? `${device.grade}학년 ${device.classNum}반 ${device.studentNo ?? '-'}번 ${device.studentName}`
                  : device.location}
              </p>
            ) : (
              <p className="mt-1 text-sm text-slate-500">
                등록된 기기 모델을 선택하거나, 전입생은 관리번호·IP 없이 이름과 학번만으로 미배정 등록할 수 있습니다.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* 1행 (전체 폭): 공통 Wi-Fi ID · PW 한 줄 컴팩트 배너 */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-indigo-200/80 bg-indigo-50/60 px-4 py-2.5 text-sm text-indigo-950">
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-900">
              <Wifi className="h-4 w-4 shrink-0 text-indigo-600" />
              공통 Wi-Fi
            </span>
            <span className="font-mono text-sm text-slate-700">
              ID: <strong className="font-semibold text-slate-900">{commonWifiId || '-'}</strong>
            </span>
            <span aria-hidden="true" className="hidden text-indigo-200 sm:inline">
              |
            </span>
            <span className="font-mono text-sm text-slate-700">
              PW: <strong className="font-semibold text-slate-900">{commonWifiPw || '-'}</strong>
            </span>
          </div>

          {/* 2행 (2열): 관리번호 | 시리얼번호 (S/N) */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-sm font-semibold text-slate-700">관리번호</label>
                {isCreateMode && location === '교실' && !deviceId.trim() && (
                  <span className="text-[11px] font-medium text-indigo-600">
                    비워두면 미배정 자동 생성
                  </span>
                )}
              </div>
              <input
                type="text"
                disabled={!isCreateMode}
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                placeholder={
                  isCreateMode && location === '교실'
                    ? '예: B107010916_0001 (전입생 미배정 시 빈칸)'
                    : '예: B107010916_0001'
                }
                className="mt-1.5 h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3.5 font-mono text-base text-slate-900 disabled:bg-slate-100 disabled:text-slate-600 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <label className="block text-sm font-semibold text-slate-700">
                시리얼번호 (S/N)
              </label>
              <input
                type="text"
                value={serial}
                onChange={(e) => setSerial(e.target.value)}
                placeholder="예: R5KYC01XHMB"
                className="mt-1.5 h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3.5 font-mono text-base text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {/* 3행 (2열): 기기종류(모델) 전체 선택 드롭다운 | 무선 IP 주소 */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-sm font-semibold text-slate-700">
                  기기종류 (모델)
                </label>
                {purchaseYear && (
                  <span className="font-mono text-xs font-medium text-slate-500 tabular-nums">
                    {purchaseYear}년형
                  </span>
                )}
              </div>
              <select
                aria-label="기기종류 (모델)"
                value={isCustomModel ? '__CUSTOM__' : selectedModelId}
                onChange={(e) => handleSelectModel(e.target.value)}
                className="mt-1.5 h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="">모델 선택 (미지정)</option>
                {sortedDeviceModels.map((m) => {
                  const yearLabel = m.purchaseYear ? `[${m.purchaseYear}년형] ` : '';
                  const mfgLabel = m.manufacturer ? ` · ${m.manufacturer}` : '';
                  return (
                    <option key={m.id} value={m.id}>
                      {yearLabel}
                      {getModelDisplayLabel(m)}
                      {mfgLabel}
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
                  className="mt-2 h-10 w-full min-w-0 rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              )}
            </div>

            <div className="min-w-0">
              <label className="block text-sm font-semibold text-slate-700">무선 IP 주소</label>
              <input
                type="text"
                value={ip}
                onChange={(e) => setIp(e.target.value)}
                placeholder="예: 10.248.170.61"
                className="mt-1.5 h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3.5 font-mono text-base text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {/* 4행 (3열): 학번 | 이름 | 재학여부(O/X 드롭다운) */}
          {!isCreateMode ? (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <div className="min-w-0">
                <label className="block text-sm font-semibold text-slate-700">학번</label>
                <input
                  type="text"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  placeholder="예: 10101"
                  className="mt-1.5 h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3.5 font-mono text-base text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-sm font-semibold text-slate-700">이름</label>
                <input
                  type="text"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="예: 구주안"
                  className="mt-1.5 h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-sm font-semibold text-slate-700">재학여부</label>
                <select
                  aria-label="재학여부"
                  value={enrollmentStatus}
                  onChange={(e) => setEnrollmentStatus(e.target.value as 'O' | 'X')}
                  className="mt-1.5 h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  <option value="O">O (재학)</option>
                  <option value="X">X (비재학·전출 등)</option>
                </select>
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="min-w-0">
                  <label className="block text-sm font-semibold text-slate-700">배치 위치</label>
                  <select
                    value={location}
                    onChange={(e) => setLocation(e.target.value as DeviceLocation)}
                    className="mt-1 h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="교실">교실 (학생 배정)</option>
                    <option value="보관">보관 (예비 기기)</option>
                    <option value="수리">수리 (수리 대기)</option>
                  </select>
                </div>

                {location === '교실' && (
                  <>
                    <div className="min-w-0">
                      <label className="block text-sm font-semibold text-slate-700">이름</label>
                      <input
                        type="text"
                        value={studentName}
                        onChange={(e) => setStudentName(e.target.value)}
                        placeholder="예: 김한결"
                        className="mt-1 h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-sm font-semibold text-slate-700">재학여부</label>
                      <select
                        aria-label="재학여부"
                        value={enrollmentStatus}
                        onChange={(e) => setEnrollmentStatus(e.target.value as 'O' | 'X')}
                        className="mt-1 h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                      >
                        <option value="O">O (재학)</option>
                        <option value="X">X (비재학·전출 등)</option>
                      </select>
                    </div>
                  </>
                )}
              </div>

              {location === '교실' && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="min-w-0">
                    <label className="block text-sm font-semibold text-slate-700">학년</label>
                    <select
                      value={grade}
                      onChange={(e) => setGrade(e.target.value)}
                      className="mt-1 h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="1">1학년</option>
                      <option value="2">2학년</option>
                      <option value="3">3학년</option>
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label className="block text-sm font-semibold text-slate-700">반</label>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={classNum}
                      onChange={(e) => setClassNum(e.target.value)}
                      className="mt-1 h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 font-mono text-base text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-sm font-semibold text-slate-700">번호</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={studentNo}
                      onChange={(e) => setStudentNo(e.target.value)}
                      placeholder="5"
                      className="mt-1 h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 font-mono text-base text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-sm font-semibold text-slate-700">학번</label>
                    <input
                      type="text"
                      value={studentId}
                      onChange={(e) => handleStudentIdChange(e.target.value)}
                      placeholder="10105"
                      className="mt-1 h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 font-mono text-base text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5행 (전체 폭): 비고 */}
          <div className="min-w-0">
            <label className="block text-sm font-semibold text-slate-700">비고</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="변경 사유 또는 메모"
              className="mt-1.5 h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {isUnassignedCreate && (
            <div className="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-sm text-indigo-900">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
              <span>
                관리번호가 비어 있어 임시 키{' '}
                <strong className="font-mono font-semibold">{autoUnassignedDeviceId}</strong> · 상태{' '}
                <strong className="font-semibold">미배정</strong>으로 등록되며, IP 경고 집계에서 제외됩니다.
              </span>
            </div>
          )}

          {liveWarnings.length > 0 && (
            <div className="space-y-1 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {liveWarnings.map((w) => (
                <div key={w} className="flex items-start gap-2 font-medium">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-11 rounded-lg border border-slate-300 bg-white px-5 text-base font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving || (isCreateMode && !canSubmitCreate)}
              className="h-11 rounded-lg bg-slate-900 px-6 text-base font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? '저장 중...' : isCreateMode ? '개별 기기 등록' : '변경 저장'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
