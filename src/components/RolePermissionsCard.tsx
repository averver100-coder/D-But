import { useEffect, useMemo, useState } from 'react';
import { Lock, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import { RolePermissionFlags, RolePermissionsConfig } from '../types';
import {
  cloneDefaultRolePermissions,
  DEFAULT_ROLE_PERMISSIONS,
  parseRolePermissions,
} from '../utils/permissions';

interface RolePermissionsCardProps {
  rawConfig: unknown;
  onSavePermissions: (next: RolePermissionsConfig) => Promise<void>;
}

interface PermissionToggleDef {
  key: keyof RolePermissionFlags;
  label: string;
  description: string;
  caution?: boolean;
}

const PERMISSION_ITEMS: PermissionToggleDef[] = [
  {
    key: 'viewAllClasses',
    label: '전체 학급 조회 허용',
    description: '끄면 본인 담당 학급(학년·반)의 기기와 학생만 조회합니다.',
  },
  {
    key: 'checkStatusAndComponents',
    label: '기기 상태·구성품 체크 허용',
    description: '정상/분실/파손/AS중, 키보드&케이스/충전기 체크 및 비고 메모 작성',
  },
  {
    key: 'editDeviceInfo',
    label: '기기 마스터 정보 수정 허용',
    description: '학번/이름/재학여부/IP/이메일/모델명 수정',
    caution: true,
  },
  {
    key: 'exportData',
    label: '엑셀/PDF 내보내기 허용',
    description: '엑셀(.xlsx)·CSV·인쇄/PDF 내보내기 버튼 활성화',
  },
];

const ROLE_COLUMNS: {
  roleKey: 'TEACHER' | 'TUTOR';
  title: string;
  badge: string;
  badgeClass: string;
  subtitle: string;
}[] = [
  {
    roleKey: 'TEACHER',
    title: '담임 선생님',
    badge: 'TEACHER',
    badgeClass: 'border-blue-200 bg-blue-50 text-blue-800',
    subtitle: '담당 학급 배부·회수 및 현장 상태 보고 역할',
  },
  {
    roleKey: 'TUTOR',
    title: '디지털튜터',
    badge: 'TUTOR',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    subtitle: '순회 점검, 고장·파손 이슈 대응 및 구성품 확인 역할',
  },
];

function isSameConfig(a: RolePermissionsConfig, b: RolePermissionsConfig): boolean {
  return (
    a.TEACHER.viewAllClasses === b.TEACHER.viewAllClasses &&
    a.TEACHER.checkStatusAndComponents === b.TEACHER.checkStatusAndComponents &&
    a.TEACHER.editDeviceInfo === b.TEACHER.editDeviceInfo &&
    a.TEACHER.exportData === b.TEACHER.exportData &&
    a.TUTOR.viewAllClasses === b.TUTOR.viewAllClasses &&
    a.TUTOR.checkStatusAndComponents === b.TUTOR.checkStatusAndComponents &&
    a.TUTOR.editDeviceInfo === b.TUTOR.editDeviceInfo &&
    a.TUTOR.exportData === b.TUTOR.exportData
  );
}

export function RolePermissionsCard({
  rawConfig,
  onSavePermissions,
}: RolePermissionsCardProps) {
  const savedConfig = useMemo(() => parseRolePermissions(rawConfig), [rawConfig]);
  const [draft, setDraft] = useState<RolePermissionsConfig>(savedConfig);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(savedConfig);
  }, [savedConfig]);

  const isDirty = useMemo(() => !isSameConfig(draft, savedConfig), [draft, savedConfig]);
  const isDefault = useMemo(
    () => isSameConfig(draft, DEFAULT_ROLE_PERMISSIONS),
    [draft]
  );

  const handleToggle = (
    roleKey: 'TEACHER' | 'TUTOR',
    permKey: keyof RolePermissionFlags
  ) => {
    setDraft((prev) => ({
      ...prev,
      [roleKey]: {
        ...prev[roleKey],
        [permKey]: !prev[roleKey][permKey],
      },
    }));
  };

  const handleRestoreDefaults = () => {
    setDraft(cloneDefaultRolePermissions());
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSavePermissions(draft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="role-permissions-heading"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="role-permissions-heading"
                className="text-sm font-bold text-slate-900"
              >
                역할별 권한 설정
              </h2>
              {isDirty && (
                <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  저장되지 않은 변경사항
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              담임 선생님(TEACHER)과 디지털튜터(TUTOR)의 기능 권한을 재배포 없이 실시간으로 켜고 끌 수 있습니다. (Config 시트 <span className="font-mono text-slate-700">rolePermissions</span> 저장)
            </p>
          </div>
        </div>
      </div>

      {/* Two-Column Role Cards */}
      <div className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-2">
        {ROLE_COLUMNS.map((col) => {
          const flags = draft[col.roleKey];
          return (
            <div
              key={col.roleKey}
              className="flex flex-col rounded-xl border border-slate-200 bg-slate-50/60"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{col.title}</h3>
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${col.badgeClass}`}
                    >
                      {col.badge}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">{col.subtitle}</p>
                </div>
              </div>

              <div className="divide-y divide-slate-200/70 px-4">
                {PERMISSION_ITEMS.map((item) => {
                  const enabled = flags[item.key];
                  const switchId = `perm-${col.roleKey}-${item.key}`;
                  return (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-3 py-3"
                    >
                      <label
                        htmlFor={switchId}
                        className="min-w-0 flex-1 cursor-pointer select-none"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-800">
                            {item.label}
                          </span>
                          {item.caution && enabled && (
                            <span className="inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              주의
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                          {item.description}
                        </p>
                      </label>

                      <button
                        id={switchId}
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        aria-label={`${col.title} ${item.label}`}
                        disabled={saving}
                        onClick={() => handleToggle(col.roleKey, item.key)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-blue-600 focus:ring-offset-1 disabled:opacity-50 ${
                          enabled ? 'bg-blue-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                            enabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Fixed Bottom Notice + Action Buttons */}
      <div className="flex flex-col gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2 text-xs text-slate-600">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span>
            ※ 기기 삭제, CSV 일괄 업로드, 계정·PIN 관리, 시스템 설정, 감사로그는 데이터 보호를 위해 최고관리자(ADMIN) 전용으로 고정됩니다.
          </span>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving || isDefault}
            onClick={handleRestoreDefaults}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            기본값 복원
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? '저장 중...' : '권한 설정 저장'}
          </button>
        </div>
      </div>
    </section>
  );
}
