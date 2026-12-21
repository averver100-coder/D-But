import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Laptop, Wifi, X } from 'lucide-react';
import {
  DeviceComponents,
  DeviceLocation,
  DeviceModelRecord,
  DeviceRecord,
} from '../types';
import { isValidIpv4 } from '../utils/ipValidation';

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
    components?: DeviceComponents;
    note: string;
  }) => Promise<void>;
}

function deriveComponentsFromModel(model: DeviceModelRecord, handedOut: boolean): DeviceComponents {
  const joined = model.defaultComponents.join(' ');
  return {
    pen: joined.includes('펜'),
    case: joined.includes('케이스') || joined.includes('파우치'),
    charger: joined.includes('충전기'),
    handedOut,
  };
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
  const [enrollmentStatus, setEnrollmentStatus] = useState('재학');

  const [selectedModelId, setSelectedModelId] = useState('');
  const [deviceType, setDeviceType] = useState('태블릿');
  const [brand, setBrand] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [modelName, setModelName] = useState('');
  const [purchaseYear, setPurchaseYear] = useState('');

  const [ip, setIp] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (device) {
      setDeviceId(device.deviceId);
      setSerial(device.serial || '');
      setLocation(device.location);
      setStudentId(device.studentId || '');
      setStudentName(device.studentName || '');
      setEnrollmentStatus(device.enrollmentStatus || '');
      setIp(device.ip);
      setNote(device.note);

      // Match existing modelId or infer from deviceType + purchaseYear
      const matchedModel =
        deviceModels.find((m) => m.id === device.modelId) ||
        deviceModels.find(
          (m) =>
            m.purchaseYear === device.purchaseYear &&
            (m.deviceType === device.deviceType || m.modelName === device.modelName)
        );

      setSelectedModelId(matchedModel?.id || device.modelId || '');
      setDeviceType(
        device.deviceModel ||
          device.deviceType ||
          device.model ||
          matchedModel?.deviceType ||
          device.modelName ||
          ''
      );
      setBrand(matchedModel?.brand || device.brand || '');
      setManufacturer(matchedModel?.manufacturer || device.manufacturer || '');
      setModelName(matchedModel?.modelName || device.modelName || '');
      setPurchaseYear(
        matchedModel?.purchaseYear
          ? String(matchedModel.purchaseYear)
          : device.purchaseYear
          ? String(device.purchaseYear)
          : ''
      );
    } else if (createOpen) {
      const firstModel = deviceModels[0];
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

      if (firstModel) {
        setSelectedModelId(firstModel.id);
        setDeviceType(firstModel.deviceType);
        setBrand(firstModel.brand);
        setManufacturer(firstModel.manufacturer);
        setModelName(firstModel.modelName);
        setPurchaseYear(firstModel.purchaseYear ? String(firstModel.purchaseYear) : '');
      } else {
        setSelectedModelId('');
        setDeviceType('태블릿');
        setBrand('');
        setManufacturer('');
        setModelName('');
        setPurchaseYear('2026');
      }
    }
  }, [device, createOpen, deviceModels]);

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

  const selectedModel = useMemo(
    () => deviceModels.find((m) => m.id === selectedModelId) ?? null,
    [deviceModels, selectedModelId]
  );

  const handleSelectModel = (modelId: string) => {
    setSelectedModelId(modelId);
    const model = deviceModels.find((m) => m.id === modelId);
    if (model) {
      setDeviceType(model.deviceType);
      setBrand(model.brand);
      setManufacturer(model.manufacturer);
      setModelName(model.modelName);
      setPurchaseYear(model.purchaseYear ? String(model.purchaseYear) : '');
    }
  };

  const liveWarnings = useMemo(() => {
    if (!isOpen) return [];
    const warnings: string[] = [];

    if (isCreateMode && deviceId.trim()) {
      const dupId = allDevices.find((d) => d.deviceId === deviceId.trim());
      if (dupId) {
        warnings.push(`이미 등록된 관리번호입니다: ${dupId.deviceId}`);
      }
    }

    const trimmedIp = ip.trim();
    const targetLocation = isCreateMode ? location : device?.location ?? '교실';
    if (!trimmedIp) {
      if (targetLocation === '교실') {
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
  }, [isOpen, isCreateMode, deviceId, ip, location, device, allDevices]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const parsedYear = purchaseYear.trim() ? Number(purchaseYear.trim()) : null;
      const validYear = parsedYear && Number.isInteger(parsedYear) ? parsedYear : null;

      if (isCreateMode) {
        if (!onCreate) return;
        const gNum = grade ? Number(grade) : null;
        const cNum = classNum ? Number(classNum) : null;
        const sNum = studentNo ? Number(studentNo) : null;
        await onCreate({
          deviceId: deviceId.trim(),
          serial: serial.trim(),
          modelId: selectedModelId,
          purchaseYear: validYear,
          deviceType: deviceType.trim() || '태블릿',
          brand: brand.trim(),
          manufacturer: manufacturer.trim(),
          modelName: modelName.trim(),
          location,
          grade: location === '교실' ? gNum : null,
          classNum: location === '교실' ? cNum : null,
          studentNo: location === '교실' ? sNum : null,
          studentId: location === '교실' ? studentId.trim() : '',
          studentName: location === '교실' ? studentName.trim() : '',
          enrollmentStatus: location === '교실' ? enrollmentStatus.trim() : '',
          ip: ip.trim(),
          components: selectedModel
            ? deriveComponentsFromModel(selectedModel, location === '교실')
            : { pen: true, case: true, charger: true, handedOut: location === '교실' },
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
        deviceType: deviceType.trim() || device.deviceType,
        brand: brand.trim(),
        manufacturer: manufacturer.trim(),
        modelName: modelName.trim(),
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {isCreateMode ? '개별 기기 신규 등록' : '무선 IP · 기기 정보 수정'}
            </h2>
            {!isCreateMode && device ? (
              <p className="mt-0.5 font-mono text-xs text-slate-500">
                {device.deviceId} · {device.serial || '시리얼 미등록'}
                {' · '}
                {device.grade && device.classNum
                  ? `${device.grade}학년 ${device.classNum}반 ${device.studentNo ?? '-'}번 ${device.studentName}`
                  : device.location}
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-slate-500">
                등록된 기기 모델을 선택하면 종류·브랜드·제조사·모델명·도입년도가 자동으로 채워집니다.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* School-wide Common Wi-Fi Reference */}
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <Wifi className="h-3.5 w-3.5 shrink-0 text-blue-700" />
          <span className="truncate font-mono">
            공통 Wi-Fi ID: <strong className="text-slate-900">{commonWifiId || '-'}</strong> · PW:{' '}
            <strong className="text-slate-900">{commonWifiPw || '-'}</strong>
          </span>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Device Model Dropdown Linkage */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <Laptop className="h-3.5 w-3.5 text-blue-700" />
              기기 모델(규격) 선택 연동
            </div>

            <select
              aria-label="기기 모델 선택"
              value={selectedModelId}
              onChange={(e) => handleSelectModel(e.target.value)}
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="">-- 기기 모델을 선택하세요 (선택 시 자동 입력) --</option>
              {deviceModels.map((m) => (
                <option key={m.id} value={m.id}>
                  [{m.purchaseYear ? `${m.purchaseYear}년형` : '연도미정'}] {m.manufacturer} {m.brand} {m.modelName} ({m.deviceType})
                </option>
              ))}
            </select>

            {/* Auto-filled Readout Summary */}
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-blue-100 bg-white p-2.5 text-xs sm:grid-cols-3">
              <div>
                <div className="text-[11px] text-slate-400">기기 종류</div>
                <div className="font-semibold text-slate-900">{deviceType || '-'}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">브랜드 · 제조사</div>
                <div className="font-semibold text-slate-900">
                  {brand || manufacturer ? `${brand || '-'} (${manufacturer || '-'})` : '-'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">도입년도</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums">
                  {purchaseYear ? `${purchaseYear}년형` : '-'}
                </div>
              </div>
              <div className="col-span-2 sm:col-span-3 border-t border-slate-100 pt-1.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] text-slate-400 mr-1.5">모델명:</span>
                  <span className="font-semibold text-slate-900">{modelName || '직접 지정'}</span>
                </div>
                {selectedModel && selectedModel.defaultComponents.length > 0 && (
                  <div className="text-[11px] text-slate-500">
                    기본 구성품: {selectedModel.defaultComponents.join(', ')}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Identifiers & Device Type */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">관리번호</label>
              <input
                type="text"
                required
                disabled={!isCreateMode}
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                placeholder="예: B107010916_0001"
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-600 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                시리얼번호 (S/N)
              </label>
              <input
                type="text"
                value={serial}
                onChange={(e) => setSerial(e.target.value)}
                placeholder="예: R5KYC01XHMB"
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">기기종류 (모델)</label>
            <input
              type="text"
              value={deviceType}
              onChange={(e) => setDeviceType(e.target.value)}
              placeholder="예: Galaxy Tab S10 FE"
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Edit Mode: Student Assignment Fields */}
          {!isCreateMode && (
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700">학번</label>
                <input
                  type="text"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  placeholder="예: 10101"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">이름</label>
                <input
                  type="text"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="예: 구주안"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">재학여부</label>
                <input
                  type="text"
                  value={enrollmentStatus}
                  onChange={(e) => setEnrollmentStatus(e.target.value)}
                  placeholder="O / 재학"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Create Mode: Location & Student Assignment */}
          {isCreateMode && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">배치 위치</label>
                  <select
                    value={location}
                    onChange={(e) => setLocation(e.target.value as DeviceLocation)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
                  >
                    <option value="교실">교실 (학생 배정)</option>
                    <option value="보관">보관 (예비 기기)</option>
                    <option value="수리">수리 (수리 대기)</option>
                  </select>
                </div>
                {location === '교실' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700">학생명</label>
                    <input
                      type="text"
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      placeholder="예: 김한결"
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                    />
                  </div>
                )}
              </div>

              {location === '교실' && (
                <div className="grid grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500">학년</label>
                    <select
                      value={grade}
                      onChange={(e) => setGrade(e.target.value)}
                      className="mt-0.5 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs"
                    >
                      <option value="1">1학년</option>
                      <option value="2">2학년</option>
                      <option value="3">3학년</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">반</label>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={classNum}
                      onChange={(e) => setClassNum(e.target.value)}
                      className="mt-0.5 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">번호</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={studentNo}
                      onChange={(e) => setStudentNo(e.target.value)}
                      placeholder="5"
                      className="mt-0.5 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">학번</label>
                    <input
                      type="text"
                      value={studentId}
                      onChange={(e) => setStudentId(e.target.value)}
                      placeholder="10105"
                      className="mt-0.5 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700">무선 IP 주소</label>
            <input
              type="text"
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              placeholder="예: 10.101.21.15"
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3.5 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">비고</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="변경 사유 또는 메모"
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {liveWarnings.length > 0 && (
            <div className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {liveWarnings.map((w) => (
                <div key={w} className="flex items-start gap-1.5 font-medium">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving || (isCreateMode && !deviceId.trim())}
              className="h-10 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? '저장 중...' : isCreateMode ? '개별 기기 등록' : '변경 저장'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
