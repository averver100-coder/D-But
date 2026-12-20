import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Edit3,
  Laptop,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { DeviceModelRecord, DeviceRecord } from '../types';

interface DeviceModelManagerProps {
  models: DeviceModelRecord[];
  devices: DeviceRecord[];
  onUpsertModel: (model: DeviceModelRecord) => Promise<void>;
  onDeleteModel: (modelId: string) => Promise<void>;
}

const DEVICE_TYPE_OPTIONS = ['태블릿', '웨일북', '노트북', '크롬북'];
const BRAND_SUGGESTIONS = ['갤럭시', '아이패드', '웨일북', 'LG그램', '크롬북'];
const MANUFACTURER_SUGGESTIONS = ['삼성전자', '애플', 'LG전자', '레노버', '에이서'];
const COMPONENT_PRESETS = ['S펜', '충전기', '케이스', '보호 파우치', '키보드 커버'];

export function DeviceModelManager({
  models,
  devices,
  onUpsertModel,
  onDeleteModel,
}: DeviceModelManagerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deviceType, setDeviceType] = useState('태블릿');
  const [brand, setBrand] = useState('갤럭시');
  const [manufacturer, setManufacturer] = useState('삼성전자');
  const [modelName, setModelName] = useState('');
  const [purchaseYear, setPurchaseYear] = useState('2026');
  const [defaultComponents, setDefaultComponents] = useState<string[]>([
    'S펜',
    '충전기',
    '케이스',
  ]);
  const [customComponent, setCustomComponent] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // Delete warning / confirmation state
  const [deleteWarning, setDeleteWarning] = useState<{
    model: DeviceModelRecord;
    usedCount: number;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const usageCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of devices) {
      if (d.modelId) {
        map.set(d.modelId, (map.get(d.modelId) ?? 0) + 1);
      }
    }
    return map;
  }, [devices]);

  const resetForm = () => {
    setEditingId(null);
    setDeviceType('태블릿');
    setBrand('갤럭시');
    setManufacturer('삼성전자');
    setModelName('');
    setPurchaseYear('2026');
    setDefaultComponents(['S펜', '충전기', '케이스']);
    setCustomComponent('');
    setNote('');
  };

  const startEdit = (m: DeviceModelRecord) => {
    setEditingId(m.id);
    setDeviceType(m.deviceType || '태블릿');
    setBrand(m.brand || '');
    setManufacturer(m.manufacturer || '');
    setModelName(m.modelName || '');
    setPurchaseYear(m.purchaseYear ? String(m.purchaseYear) : '');
    setDefaultComponents(m.defaultComponents.length ? [...m.defaultComponents] : []);
    setNote(m.note || '');
    setDeleteWarning(null);
    setConfirmDeleteId(null);
  };

  const toggleComponent = (comp: string) => {
    setDefaultComponents((prev) =>
      prev.includes(comp) ? prev.filter((c) => c !== comp) : [...prev, comp]
    );
  };

  const addCustomComponent = () => {
    const clean = customComponent.trim();
    if (!clean) return;
    if (!defaultComponents.includes(clean)) {
      setDefaultComponents((prev) => [...prev, clean]);
    }
    setCustomComponent('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modelName.trim()) return;
    setSaving(true);
    try {
      const parsedYear = purchaseYear.trim() ? Number(purchaseYear.trim()) : null;
      const generatedId =
        editingId ||
        `MDL-${parsedYear || '2026'}-${modelName
          .trim()
          .replace(/[^A-Za-z0-9]/g, '')
          .slice(0, 6)
          .toUpperCase() || Date.now().toString(36).toUpperCase()}`;

      await onUpsertModel({
        id: generatedId,
        deviceType: deviceType.trim() || '태블릿',
        brand: brand.trim(),
        manufacturer: manufacturer.trim(),
        modelName: modelName.trim(),
        purchaseYear: parsedYear && Number.isInteger(parsedYear) ? parsedYear : null,
        defaultComponents,
        note: note.trim(),
      });
      resetForm();
    } finally {
      setSaving(false);
    }
  };

  const handleRequestDelete = (m: DeviceModelRecord) => {
    const usedCount = usageCountMap.get(m.id) ?? 0;
    if (usedCount > 0) {
      setConfirmDeleteId(null);
      setDeleteWarning({ model: m, usedCount });
      return;
    }
    setDeleteWarning(null);
    setConfirmDeleteId(m.id);
  };

  const handleConfirmDelete = async (modelId: string) => {
    setDeletingId(modelId);
    try {
      await onDeleteModel(modelId);
      setConfirmDeleteId(null);
      if (editingId === modelId) resetForm();
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Model Registration / Edit Form */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700">
              <Laptop className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {editingId ? '기기 모델 규격 수정' : '새 기기 모델(규격) 등록'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                등록한 모델 규격은 개별 기기 등록·수정 드롭다운과 즉시 연동됩니다.
              </p>
            </div>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="shrink-0 text-xs font-medium text-indigo-700 hover:text-indigo-900"
            >
              신규 전환
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {editingId && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-3 py-2 text-xs text-blue-900">
              수정 중인 모델 키: <strong className="font-mono">{editingId}</strong>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                기기 종류
              </label>
              <select
                value={deviceType}
                onChange={(e) => setDeviceType(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {DEVICE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
                {!DEVICE_TYPE_OPTIONS.includes(deviceType) && deviceType && (
                  <option value={deviceType}>{deviceType}</option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                도입년도
              </label>
              <input
                type="number"
                required
                min={2020}
                max={2035}
                value={purchaseYear}
                onChange={(e) => setPurchaseYear(e.target.value)}
                placeholder="2025"
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                제조사
              </label>
              <input
                type="text"
                required
                list="manufacturer-suggestions"
                value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}
                placeholder="예: 삼성전자, 애플, 레노버"
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <datalist id="manufacturer-suggestions">
                {MANUFACTURER_SUGGESTIONS.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                브랜드
              </label>
              <input
                type="text"
                required
                list="brand-suggestions"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="예: 갤럭시, 아이패드, LG그램"
                className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <datalist id="brand-suggestions">
                {BRAND_SUGGESTIONS.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              모델명
            </label>
            <input
              type="text"
              required
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              placeholder="예: Galaxy Tab S9 FE, Whalebook 2"
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              기본 구성품 (다중 선택)
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {Array.from(new Set([...COMPONENT_PRESETS, ...defaultComponents])).map(
                (comp) => {
                  const selected = defaultComponents.includes(comp);
                  return (
                    <button
                      key={comp}
                      type="button"
                      onClick={() => toggleComponent(comp)}
                      aria-pressed={selected}
                      className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3" />}
                      {comp}
                    </button>
                  );
                }
              )}
            </div>
            <div className="mt-2 flex gap-1.5">
              <input
                type="text"
                value={customComponent}
                onChange={(e) => setCustomComponent(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomComponent();
                  }
                }}
                placeholder="추가 구성품 직접 입력 (예: C타입 젠더)"
                className="h-9 flex-1 rounded-lg border border-slate-200 px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={addCustomComponent}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                추가
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              비고
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="예: 2026년 신입생 보급형 / AS 센터 정보 등"
              className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="h-10 rounded-lg border border-slate-200 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                취소
              </button>
            )}
            <button
              type="submit"
              disabled={saving || !modelName.trim()}
              className="h-10 flex-1 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving
                ? '저장 중...'
                : editingId
                ? '모델 정보 수정 저장'
                : '기기 모델 등록'}
            </button>
          </div>
        </form>
      </div>

      {/* Right: Registered Models List */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:col-span-7">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700">
              <Laptop className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                등록된 기기 모델 마스터 ({models.length}종)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                연도·제조사·기본 구성품 규격을 <span className="font-mono">DeviceModels</span> 시트와 동기화합니다.
              </p>
            </div>
          </div>
        </div>

        {/* Deletion Guardrail Warning Banner */}
        {deleteWarning && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 border-b border-red-200 bg-red-50 px-5 py-3.5 text-xs text-red-900"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <div className="font-bold text-red-800">
                  사용 중인 기기 {deleteWarning.usedCount}대 있음 — 삭제할 수 없습니다
                </div>
                <p className="mt-0.5 leading-relaxed text-red-700">
                  <strong>
                    {deleteWarning.model.manufacturer} {deleteWarning.model.modelName}
                  </strong>{' '}
                  모델이 현재 {deleteWarning.usedCount}대의 기기에 연결되어 있습니다. 실수 방지를 위해{' '}
                  <strong>기기·IP</strong> 화면에서 연결된 기기의 모델을 먼저 변경한 뒤 삭제해 주세요.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDeleteWarning(null)}
              aria-label="경고 닫기"
              className="rounded p-1 text-red-400 hover:bg-red-100 hover:text-red-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {models.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            등록된 기기 모델이 없습니다. 왼쪽 폼에서 첫 모델을 등록해 주세요.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {models.map((m) => {
              const usedCount = usageCountMap.get(m.id) ?? 0;
              const isConfirmingDelete = confirmDeleteId === m.id;

              return (
                <div
                  key={m.id}
                  className={`px-5 py-4 transition-colors ${
                    editingId === m.id ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {m.modelName}
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                          {m.deviceType}
                        </span>
                        <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                          {m.purchaseYear ? `${m.purchaseYear}년형` : '연도 미정'}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                            usedCount > 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          사용 중 {usedCount}대
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                        <span>
                          제조사: <strong className="text-slate-800">{m.manufacturer || '-'}</strong>
                        </span>
                        <span>
                          브랜드: <strong className="text-slate-800">{m.brand || '-'}</strong>
                        </span>
                        <span className="font-mono text-slate-400">ID: {m.id}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-slate-500">기본 구성품:</span>
                        {m.defaultComponents.length > 0 ? (
                          m.defaultComponents.map((comp) => (
                            <span
                              key={comp}
                              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700"
                            >
                              {comp}
                            </span>
                          ))
                        ) : (
                          <span className="text-slate-400">없음</span>
                        )}
                      </div>

                      {m.note && (
                        <p className="text-xs text-slate-500">{m.note}</p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(m)}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        수정
                      </button>

                      {isConfirmingDelete ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-600"
                          >
                            취소
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === m.id}
                            onClick={() => handleConfirmDelete(m.id)}
                            className="h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            삭제 확정
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleRequestDelete(m)}
                          aria-label={`${m.modelName} 삭제`}
                          className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                            usedCount > 0
                              ? 'border-slate-200 bg-white text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-700'
                              : 'border-red-200 bg-red-50/70 text-red-700 hover:bg-red-100'
                          }`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          삭제
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
