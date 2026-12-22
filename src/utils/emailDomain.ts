import { ConfigMap } from '../types';

/**
 * 학생 기본 이메일 도메인 상수 (추후 도메인 확정 시 여기 또는 시트 Config의 STUDENT_EMAIL_DOMAIN만 변경)
 */
export const DEFAULT_EMAIL_DOMAIN = 'senedu.kr';

const EMAIL_DOMAIN_CONFIG_KEYS = [
  'STUDENT_EMAIL_DOMAIN',
  'studentEmailDomain',
  'EMAIL_DOMAIN',
  'emailDomain',
] as const;

export function resolveStudentEmailDomain(
  config?: Partial<ConfigMap> | Record<string, string> | null
): string {
  if (config) {
    for (const key of EMAIL_DOMAIN_CONFIG_KEYS) {
      const raw = config[key];
      if (typeof raw === 'string') {
        const cleaned = raw.trim().replace(/^@+/, '');
        if (cleaned) return cleaned;
      }
    }
  }
  return DEFAULT_EMAIL_DOMAIN;
}
