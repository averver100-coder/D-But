import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Loader2,
  Lock,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { AuthSession, UserRecord } from '../types';
import { gasApi, isLiveGasConnected } from '../services/gasApi';
import { compareGradeClass } from '../utils/gradeClassSort';
import { matchKoreanName } from '../utils/koreanChosung';
import { PWAInstallButton } from './PWAInstallButton';

interface LoginViewProps {
  loginUsers: UserRecord[];
  onLoginSuccess: (session: AuthSession, options?: { rememberMe?: boolean }) => void;
  onRefreshLoginUsers?: () => Promise<UserRecord[]>;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function LoginView({
  loginUsers,
  onLoginSuccess,
  onRefreshLoginUsers,
  onNotify,
}: LoginViewProps) {
  const [selectedUser, setSelectedUser] = useState<UserRecord | null>(null);
  const [query, setQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);

  // Branch B (Existing user login) PIN state
  const [pin, setPin] = useState('');
  // Branch A (First-time PIN registration) 2-step PIN states
  const [registerPin, setRegisterPin] = useState('');
  const [registerPinConfirm, setRegisterPinConfirm] = useState('');

  const [showPin, setShowPin] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [showTestPins, setShowTestPins] = useState(false);

  // Personal PIN change modal (Step 2B)
  const [changePinOpen, setChangePinOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showChangePins, setShowChangePins] = useState(false);
  const [changePinError, setChangePinError] = useState('');
  const [changePinSuccess, setChangePinSuccess] = useState('');
  const [changingPin, setChangingPin] = useState(false);

  // One-click PIN reset request state (Step 2B)
  const [requestingPinReset, setRequestingPinReset] = useState(false);
  const [resetRequestDoneOpen, setResetRequestDoneOpen] = useState(false);

  const isSubmittingRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pinInputRef = useRef<HTMLInputElement>(null);
  const registerPinInputRef = useRef<HTMLInputElement>(null);
  const registerPinConfirmInputRef = useRef<HTMLInputElement>(null);
  const dropdownWrapperRef = useRef<HTMLDivElement>(null);

  const isFirstTimeRegistration = Boolean(selectedUser && selectedUser.hasPin === false);

  const sortedUsers = useMemo(() => {
    const roleOrder = (r: UserRecord['role']) => (r === 'TEACHER' ? 0 : 1);
    return [...loginUsers]
      .filter((u) => u.role === 'TEACHER' || u.role === 'TUTOR')
      .sort((a, b) => {
        const ro = roleOrder(a.role) - roleOrder(b.role);
        if (ro !== 0) return ro;
        if (a.role === 'TEACHER' && b.role === 'TEACHER') {
          const gcDiff = compareGradeClass(a, b);
          if (gcDiff !== 0) return gcDiff;
          return a.name.localeCompare(b.name, 'ko', { numeric: true });
        }
        return a.name.localeCompare(b.name, 'ko', { numeric: true });
      });
  }, [loginUsers]);

  const filteredUsers = useMemo(() => {
    const q = query.trim();
    if (!q) return sortedUsers;
    return sortedUsers.filter((u) => {
      if (matchKoreanName(u.name, q)) return true;
      if (u.role === 'TEACHER') {
        const gradeClass =
          u.grade != null && u.classNum != null ? `${u.grade}-${u.classNum}` : '';
        const teacherKeywords = [
          gradeClass,
          u.grade != null && u.classNum != null ? `${u.grade}학년 ${u.classNum}반` : '',
          u.grade != null ? `${u.grade}학년` : '',
          u.classNum != null ? `${u.classNum}반` : '',
          gradeClass ? `${gradeClass} ${u.name}` : '',
          '담임선생님',
          'teacher',
        ].filter(Boolean);
        return teacherKeywords.some((kw) => matchKoreanName(kw, q));
      }
      if (u.role === 'TUTOR') {
        const tutorKeywords = [
          '튜터',
          '디지털',
          '디지털튜터',
          `디지털튜터 ${u.name}`,
          `튜터 ${u.name}`,
          'tutor',
        ];
        return tutorKeywords.some((kw) => matchKoreanName(kw, q));
      }
      return false;
    });
  }, [sortedUsers, query]);

  // Close autocomplete dropdown on outside pointer down
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        dropdownWrapperRef.current &&
        !dropdownWrapperRef.current.contains(e.target as Node)
      ) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Auto-focus appropriate PIN field when entering Step 2 or switching between Branch A and B
  useEffect(() => {
    if (!selectedUser) return;
    const id = window.setTimeout(() => {
      if (selectedUser.hasPin === false) {
        registerPinInputRef.current?.focus();
      } else {
        pinInputRef.current?.focus();
      }
    }, 40);
    return () => window.clearTimeout(id);
  }, [selectedUser]);

  // Escape closes modals
  useEffect(() => {
    if (!changePinOpen && !resetRequestDoneOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (resetRequestDoneOpen) {
          setResetRequestDoneOpen(false);
        } else if (changePinOpen) {
          setChangePinOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [changePinOpen, resetRequestDoneOpen]);

  const handleRequestPinReset = async () => {
    if (!selectedUser || requestingPinReset || isSubmittingRef.current) return;
    setRequestingPinReset(true);
    setError('');
    try {
      await gasApi.requestPinReset({ name: selectedUser.name });
      setResetRequestDoneOpen(true);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'PIN 초기화 요청 처리 중 오류가 발생했습니다.';
      setError(msg);
      onNotify?.('error', msg);
    } finally {
      setRequestingPinReset(false);
    }
  };

  const triggerShake = () => {
    setShaking(false);
    window.requestAnimationFrame(() => {
      setShaking(true);
      window.setTimeout(() => setShaking(false), 420);
    });
  };

  const handleSelectUser = (user: UserRecord) => {
    if (user.status === 'SUSPENDED') {
      setError('정지(비활성) 처리된 계정입니다. 관리자에게 문의해 주세요.');
      setShowDropdown(false);
      return;
    }
    setSelectedUser(user);
    setQuery(user.name);
    setShowDropdown(false);
    setPin('');
    setRegisterPin('');
    setRegisterPinConfirm('');
    setShowPin(false);
    setError('');
    setChangePinSuccess('');
  };

  const handleResetToStep1 = () => {
    if (isSubmittingRef.current) return;
    setSelectedUser(null);
    setQuery('');
    setShowDropdown(false);
    setPin('');
    setRegisterPin('');
    setRegisterPinConfirm('');
    setShowPin(false);
    setError('');
    setChangePinSuccess('');
    window.setTimeout(() => searchInputRef.current?.focus(), 40);
  };

  // Branch B: Existing user 4-digit auto-login
  const attemptLogin = async (pinCandidate: string) => {
    if (!selectedUser || isSubmittingRef.current) return;

    const cleanPin = pinCandidate.trim();
    if (cleanPin.length !== 4) {
      setError('PIN 번호 4자리를 모두 입력해 주세요.');
      triggerShake();
      pinInputRef.current?.focus();
      return;
    }

    if (selectedUser.status === 'SUSPENDED') {
      setError('정지(비활성) 처리된 계정입니다.');
      triggerShake();
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setError('');

    try {
      const session = await gasApi.loginWithPin({
        role: selectedUser.role,
        name: selectedUser.name,
        pin: cleanPin,
      });
      onLoginSuccess(session, { rememberMe });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN 번호가 일치하지 않습니다.');
      setPin('');
      triggerShake();
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      window.setTimeout(() => {
        pinInputRef.current?.focus();
      }, 30);
    }
  };

  // Branch A: First-time PIN registration (2-step confirmation + concurrency fallback)
  const attemptRegisterPin = async (firstPinCandidate: string, confirmPinCandidate: string) => {
    if (!selectedUser || isSubmittingRef.current) return;

    const cleanFirst = firstPinCandidate.trim();
    const cleanConfirm = confirmPinCandidate.trim();

    if (cleanFirst.length !== 4) {
      setError('사용할 PIN 번호 4자리를 먼저 입력해 주세요.');
      triggerShake();
      registerPinInputRef.current?.focus();
      return;
    }

    if (cleanConfirm.length !== 4) {
      setError('확인을 위해 PIN 번호 4자리를 한 번 더 입력해 주세요.');
      triggerShake();
      registerPinConfirmInputRef.current?.focus();
      return;
    }

    if (cleanFirst !== cleanConfirm) {
      setError('PIN 번호가 일치하지 않습니다. 다시 입력해 주세요.');
      setRegisterPin('');
      setRegisterPinConfirm('');
      triggerShake();
      window.setTimeout(() => {
        registerPinInputRef.current?.focus();
      }, 40);
      return;
    }

    if (selectedUser.status === 'SUSPENDED') {
      setError('정지(비활성) 처리된 계정입니다.');
      triggerShake();
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setError('');

    try {
      const session = await gasApi.registerPin({
        name: selectedUser.name,
        pin: cleanFirst,
        fallbackUser: selectedUser,
      });
      onLoginSuccess(session, { rememberMe });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'PIN 등록 중 오류가 발생했습니다.';

      // Concurrency / stale-cache defense: PIN was already registered by another session
      if (message.includes('이미 PIN') || message.includes('이미 등록')) {
        onNotify?.('info', '이미 등록된 계정입니다. 로그인 화면으로 이동합니다.');
        setRegisterPin('');
        setRegisterPinConfirm('');
        setPin('');
        setError('');

        let nextUser: UserRecord = { ...selectedUser, hasPin: true };
        if (onRefreshLoginUsers) {
          try {
            const refreshed = await onRefreshLoginUsers();
            const matched = refreshed.find(
              (u) => u.name === selectedUser.name && u.role === selectedUser.role
            );
            if (matched) {
              nextUser = { ...matched, hasPin: true };
            }
          } catch {
            // Keep forced hasPin: true fallback
          }
        }
        setSelectedUser(nextUser);
        return;
      }

      setError(message);
      setRegisterPin('');
      setRegisterPinConfirm('');
      triggerShake();
      window.setTimeout(() => {
        registerPinInputRef.current?.focus();
      }, 40);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handlePinChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isSubmittingRef.current) return;
    const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
    setPin(digits);
    if (error) setError('');
    if (digits.length === 4) {
      void attemptLogin(digits);
    }
  };

  const handleRegisterPinChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isSubmittingRef.current) return;
    const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
    setRegisterPin(digits);
    if (error) setError('');
    if (digits.length === 4) {
      if (registerPinConfirm.length === 4) {
        void attemptRegisterPin(digits, registerPinConfirm);
      } else {
        window.setTimeout(() => {
          registerPinConfirmInputRef.current?.focus();
        }, 10);
      }
    }
  };

  const handleRegisterPinConfirmChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isSubmittingRef.current) return;
    const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
    setRegisterPinConfirm(digits);
    if (error) setError('');
    if (digits.length === 4) {
      void attemptRegisterPin(registerPin, digits);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isFirstTimeRegistration) {
      void attemptRegisterPin(registerPin, registerPinConfirm);
    } else {
      void attemptLogin(pin);
    }
  };

  const openChangePinModal = () => {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setShowChangePins(false);
    setChangePinError('');
    setChangePinOpen(true);
  };

  const handleChangeOwnPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setChangePinError('');

    if (!/^\d{4}$/.test(currentPin)) {
      setChangePinError('현재 PIN 번호 4자리를 입력해 주세요.');
      return;
    }
    if (!/^\d{4}$/.test(newPin)) {
      setChangePinError('새 PIN 번호는 숫자 4자리로 입력해 주세요.');
      return;
    }
    if (newPin !== confirmPin) {
      setChangePinError('새 PIN 번호 확인이 일치하지 않습니다.');
      return;
    }

    setChangingPin(true);
    try {
      await gasApi.changeOwnPin({
        role: selectedUser.role,
        name: selectedUser.name,
        currentPin,
        newPin,
      });
      setChangePinOpen(false);
      setPin('');
      setError('');
      setChangePinSuccess('개인 PIN 번호가 변경되었습니다. 새 PIN 4자리를 입력해 로그인하세요.');
      window.setTimeout(() => pinInputRef.current?.focus(), 50);
    } catch (err) {
      setChangePinError(err instanceof Error ? err.message : 'PIN 변경에 실패했습니다.');
    } finally {
      setChangingPin(false);
    }
  };

  const step2Title = selectedUser
    ? isFirstTimeRegistration
      ? selectedUser.role === 'TEACHER'
        ? `${selectedUser.name} 선생님 최초 등록`
        : selectedUser.name.trim() === '튜터'
        ? '디지털 튜터 최초 등록'
        : `${selectedUser.name} 튜터 최초 등록`
      : selectedUser.role === 'TEACHER'
      ? `${selectedUser.name} 선생님 확인`
      : '디지털 튜터 확인'
    : '';

  const step2Instruction = selectedUser
    ? isFirstTimeRegistration
      ? selectedUser.role === 'TEACHER'
        ? `담당 학급(${selectedUser.grade ?? '-'}-${selectedUser.classNum ?? '-'}) 확정 및 앞으로 사용할 개인 PIN 4자리를 설정해 주세요.`
        : '디지털 튜터 역할 확정 및 앞으로 사용할 개인 PIN 4자리를 설정해 주세요.'
      : selectedUser.role === 'TEACHER'
      ? '내 반 디벗 현황 진입을 위해 개인 PIN 4자리를 입력해 주세요.'
      : '튜터 점검 진입을 위해 개인 PIN 4자리를 입력해 주세요.'
    : '';

  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-[#060b16] px-4 py-5 text-slate-100 sm:px-6">
      {/* Top Brand Header: 디벗On Logo + Subtitle */}
      <div className="mb-4 flex flex-col items-center text-center">
        <img
          src="/dibeot-logo.png"
          alt="디벗On 로고"
          className="h-14 w-14 rounded-2xl object-contain shadow-lg shadow-black/40 sm:h-16 sm:w-16"
        />
        <span className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
          디벗On
        </span>
        <p className="mt-1 text-xs font-medium tracking-wide text-slate-400 sm:text-sm">
          스마트기기·무선IP 통합 관리
        </p>
      </div>

      {/* Center Dark Slate Navy Login Card */}
      <div className="w-full max-w-md rounded-2xl border border-slate-800/90 bg-[#0f172a] p-5 shadow-2xl shadow-black/50 sm:p-6">
        {/* Top Rounded Badge */}
        <div
          className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full border ${
            isFirstTimeRegistration
              ? 'border-sky-400/30 bg-sky-500/15 text-sky-300'
              : 'border-amber-400/30 bg-amber-500/15 text-amber-400'
          }`}
        >
          {isFirstTimeRegistration ? (
            <Sparkles className="h-5 w-5" />
          ) : (
            <Lock className="h-5 w-5" />
          )}
        </div>

        {!selectedUser ? (
          /* ================= STEP 1: Name / Chosung Selection ================= */
          <div className="mt-4">
            <div className="text-center">
              <h1 className="text-xl font-bold tracking-tight text-white">
                사용자 본인 확인
              </h1>
              <p className="mt-1.5 break-keep text-xs leading-relaxed text-slate-400 sm:text-sm">
                성함 또는 초성을 입력해 선택하면
                <br />
                학년반 담임선생님 및 디지털튜터 역할이 자동으로 연결됩니다.
              </p>
            </div>

            <div ref={dropdownWrapperRef} className="relative mt-5">
              <label
                htmlFor="login-user-search"
                className="block text-xs font-semibold text-slate-300"
              >
                성함 / 초성 · 학반 검색
              </label>
              <div className="relative mt-2">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  ref={searchInputRef}
                  id="login-user-search"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onFocus={() => {
                    if (query.trim().length > 0) setShowDropdown(true);
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setQuery(nextVal);
                    setShowDropdown(nextVal.trim().length > 0);
                    if (error) setError('');
                  }}
                  placeholder="예: 장미경, ㅈㅁㄱ, 1-1, 튜터"
                  className="h-12 w-full rounded-xl border border-slate-700 bg-[#080f1e] pr-4 pl-10 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                />
              </div>

              {showDropdown && query.trim().length > 0 && (
                <div className="absolute z-30 mt-2 max-h-60 w-full overflow-y-auto rounded-xl border border-slate-700 bg-[#0b1324] py-1.5 shadow-2xl">
                  {filteredUsers.length === 0 ? (
                    <p className="px-4 py-3 text-xs text-slate-400">
                      일치하는 선생님 또는 튜터가 없습니다.
                    </p>
                  ) : (
                    filteredUsers.map((u) => {
                      const isSuspended = u.status === 'SUSPENDED';
                      const isUnregistered = !isSuspended && u.hasPin === false;
                      const classBadge =
                        u.role === 'TEACHER'
                          ? `${u.grade ?? '-'}-${u.classNum ?? '-'}`
                          : '튜터';
                      return (
                        <button
                          key={`${u.role}-${u.name}`}
                          type="button"
                          onClick={() => handleSelectUser(u)}
                          className={`flex min-h-[46px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-sm transition-colors ${
                            isSuspended
                              ? 'text-slate-500 hover:bg-slate-800/40'
                              : 'text-slate-100 hover:bg-slate-800/80'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`truncate ${
                                isSuspended ? 'line-through' : 'font-semibold'
                              }`}
                            >
                              {u.name}
                            </span>
                            <span
                              className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${
                                u.role === 'TEACHER'
                                  ? 'border-slate-700 bg-slate-800/90 font-mono text-slate-300 tabular-nums'
                                  : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                              }`}
                            >
                              {classBadge}
                            </span>
                            {isSuspended && (
                              <span className="shrink-0 text-xs font-semibold text-red-400">
                                정지됨
                              </span>
                            )}
                          </span>

                          <span className="flex shrink-0 items-center gap-1.5">
                            {isUnregistered ? (
                              <span className="inline-flex items-center rounded-md border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                                최초 등록
                              </span>
                            ) : (
                              <span className="text-xs text-slate-500">
                                {u.role === 'TEACHER' ? '담임' : '디지털 튜터'}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {error && (
              <p
                role="alert"
                className="mt-3.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-300"
              >
                {error}
              </p>
            )}
          </div>
        ) : isFirstTimeRegistration ? (
          /* ================= STEP 2A: First-Time PIN Registration (2-Step Confirm) ================= */
          <form onSubmit={handleFormSubmit} className="mt-5" autoComplete="off">
            <div className="text-center">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                최초 로그인 설정
              </div>
              <h1 className="mt-2 text-xl font-bold tracking-tight text-white">
                {step2Title}
              </h1>
              <p className="mt-2 break-keep text-xs leading-relaxed text-slate-300 sm:text-sm">
                {step2Instruction}
              </p>
            </div>

            {/* Prominent Identity Confirmation Banner */}
            <div className="mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-center">
              <p className="break-keep text-sm font-bold text-amber-100">
                <span className="text-amber-300">
                  {selectedUser.role === 'TEACHER'
                    ? `[${selectedUser.grade ?? '-'}-${selectedUser.classNum ?? '-'} ${selectedUser.name} 선생님]`
                    : selectedUser.name.trim() === '튜터'
                    ? '[디지털 튜터]'
                    : `[디지털 튜터 ${selectedUser.name}]`}
                </span>{' '}
                본인이 맞으신가요?
              </p>
              <button
                type="button"
                onClick={handleResetToStep1}
                disabled={isSubmitting}
                className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-sky-300 underline decoration-sky-400/60 underline-offset-4 transition-colors hover:text-sky-200 disabled:opacity-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                아니요, 다른 이름 선택
              </button>
            </div>

            {/* 2-Step PIN Setup Inputs with Shake Effect */}
            <div className={`mt-4 space-y-3 ${shaking ? 'animate-pin-shake' : ''}`}>
              <div>
                <label
                  htmlFor="register-pin-first"
                  className="mb-1.5 block text-xs font-semibold text-slate-300"
                >
                  사용할 PIN 4자리 입력
                </label>
                <div
                  className={`relative flex items-center rounded-xl border bg-[#080f1e] transition-colors ${
                    error
                      ? 'border-red-500/80 ring-1 ring-red-500/30'
                      : 'border-slate-700 focus-within:border-sky-400'
                  }`}
                >
                  <KeyRound className="pointer-events-none ml-3.5 h-4 w-4 shrink-0 text-slate-400" />
                  <input
                    ref={registerPinInputRef}
                    id="register-pin-first"
                    name="dibeot_register_pin_first"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    maxLength={4}
                    value={registerPin}
                    onChange={handleRegisterPinChange}
                    disabled={isSubmitting}
                    placeholder="숫자 4자리"
                    className={`h-12 w-full bg-transparent px-3 text-center font-mono text-xl font-semibold tracking-[0.45em] text-white placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-500 focus:outline-none disabled:opacity-60 ${
                      showPin ? '' : 'pin-masked'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setShowPin((prev) => !prev);
                      registerPinInputRef.current?.focus();
                    }}
                    aria-label={showPin ? 'PIN 숨기기' : 'PIN 보기'}
                    className="mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200"
                  >
                    {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="register-pin-confirm"
                  className="mb-1.5 block text-xs font-semibold text-slate-300"
                >
                  PIN 번호 한 번 더 입력 (확인)
                </label>
                <div
                  className={`relative flex items-center rounded-xl border bg-[#080f1e] transition-colors ${
                    error
                      ? 'border-red-500/80 ring-1 ring-red-500/30'
                      : 'border-slate-700 focus-within:border-sky-400'
                  }`}
                >
                  <KeyRound className="pointer-events-none ml-3.5 h-4 w-4 shrink-0 text-slate-400" />
                  <input
                    ref={registerPinConfirmInputRef}
                    id="register-pin-confirm"
                    name="dibeot_register_pin_confirm"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    maxLength={4}
                    value={registerPinConfirm}
                    onChange={handleRegisterPinConfirmChange}
                    disabled={isSubmitting}
                    placeholder="동일한 PIN 4자리 다시 입력"
                    className={`h-12 w-full bg-transparent px-3 pr-11 text-center font-mono text-xl font-semibold tracking-[0.45em] text-white placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-500 focus:outline-none disabled:opacity-60 ${
                      showPin ? '' : 'pin-masked'
                    }`}
                  />
                </div>
              </div>
            </div>

            <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-0.5 text-xs text-slate-300 select-none">
              <span className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  disabled={isSubmitting}
                  className="h-4 w-4 rounded border-slate-600 bg-[#080f1e] accent-sky-400"
                />
                <span className="font-medium text-slate-200">로그인 상태 유지 (7일)</span>
              </span>
              {!rememberMe && (
                <span className="text-[11px] text-slate-400">창 닫으면 자동 로그아웃</span>
              )}
            </label>

            {error && (
              <p
                role="alert"
                className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-center text-xs font-medium text-red-300"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 text-sm font-bold text-slate-950 transition-colors hover:bg-sky-300 disabled:opacity-70"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  PIN 등록 중...
                </>
              ) : (
                <>
                  PIN 등록하고 시작하기
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-4 text-xs">
              <button
                type="button"
                onClick={handleResetToStep1}
                disabled={isSubmitting}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-white disabled:opacity-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                성함 다시 입력
              </button>
              <span className="text-[11px] text-slate-500">
                확인 입력 완료 시 자동 등록
              </span>
            </div>
          </form>
        ) : (
          /* ================= STEP 2B: Existing User 4-Digit Auto-Submit PIN Screen ================= */
          <form onSubmit={handleFormSubmit} className="mt-5" autoComplete="off">
            <div className="text-center">
              <h1 className="text-xl font-bold tracking-tight text-white">
                {step2Title}
              </h1>
              <p className="mt-1 text-xs font-medium text-amber-400/90 tabular-nums">
                {selectedUser.role === 'TEACHER'
                  ? `${selectedUser.grade}학년 ${selectedUser.classNum}반 담임 선생님`
                  : '디지털 튜터'}
              </p>
              <p className="mt-2.5 text-xs leading-relaxed text-slate-400 sm:text-sm">
                {step2Instruction}
              </p>
            </div>

            {changePinSuccess && (
              <p className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-center text-xs font-medium text-emerald-300">
                {changePinSuccess}
              </p>
            )}

            {/* PIN Input Container with Shake Effect */}
            <div className={`mt-5 ${shaking ? 'animate-pin-shake' : ''}`}>
              <label htmlFor="login-pin-code" className="sr-only">
                개인 PIN 4자리
              </label>
              <div
                className={`relative flex items-center rounded-xl border bg-[#080f1e] transition-colors ${
                  error
                    ? 'border-red-500/80 ring-1 ring-red-500/30'
                    : 'border-slate-700 focus-within:border-amber-400'
                }`}
              >
                <KeyRound className="pointer-events-none ml-3.5 h-4 w-4 shrink-0 text-slate-400" />
                <input
                  ref={pinInputRef}
                  id="login-pin-code"
                  name="dibeot_pin_code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  maxLength={4}
                  value={pin}
                  onChange={handlePinChange}
                  disabled={isSubmitting}
                  placeholder="PIN 4자리"
                  className={`h-13 w-full bg-transparent px-3 text-center font-mono text-xl font-semibold tracking-[0.45em] text-white placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-500 focus:outline-none disabled:opacity-60 ${
                    showPin ? '' : 'pin-masked'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowPin((prev) => !prev);
                    pinInputRef.current?.focus();
                  }}
                  aria-label={showPin ? 'PIN 숨기기' : 'PIN 보기'}
                  className="mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200"
                >
                  {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-0.5 text-xs text-slate-300 select-none">
              <span className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  disabled={isSubmitting}
                  className="h-4 w-4 rounded border-slate-600 bg-[#080f1e] accent-amber-400"
                />
                <span className="font-medium text-slate-200">로그인 상태 유지 (7일)</span>
              </span>
              {!rememberMe && (
                <span className="text-[11px] text-slate-400">창 닫으면 자동 로그아웃</span>
              )}
            </label>

            {error && (
              <p
                role="alert"
                className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-center text-xs font-medium text-red-300"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-300 disabled:opacity-70"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  확인 중...
                </>
              ) : (
                <>
                  확인하고 시작하기
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            {/* Bottom Step 2B Navigation: Left Back / Right Personal PIN Change */}
            <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-4 text-xs">
              <button
                type="button"
                onClick={handleResetToStep1}
                disabled={isSubmitting}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-white disabled:opacity-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                성함 다시 입력
              </button>

              <button
                type="button"
                onClick={openChangePinModal}
                disabled={isSubmitting}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2 font-medium text-amber-400/90 transition-colors hover:bg-slate-800/70 hover:text-amber-300 disabled:opacity-50 whitespace-nowrap"
              >
                <KeyRound className="h-3.5 w-3.5" />
                개인 PIN 번호 변경
              </button>
            </div>

            <div className="mt-2 flex justify-center">
              <button
                type="button"
                onClick={handleRequestPinReset}
                disabled={isSubmitting || requestingPinReset}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-sky-300 disabled:opacity-50"
              >
                {requestingPinReset ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    초기화 요청 중...
                  </>
                ) : (
                  <>
                    <HelpCircle className="h-3.5 w-3.5" />
                    PIN을 잊으셨나요? 초기화 요청
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* Test PIN Drawer (Only when GAS_API_URL is unset) */}
        {!isLiveGasConnected && (
          <div className="mt-5 border-t border-slate-800/80 pt-3.5">
            <button
              type="button"
              onClick={() => setShowTestPins((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-medium text-slate-400 hover:text-slate-200"
            >
              <span>테스트용 더미 계정 PIN 보기</span>
              {showTestPins ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {showTestPins && (
              <div className="mt-3 space-y-1.5 rounded-xl border border-slate-800 bg-[#080f1e] p-3 text-xs text-slate-300">
                <div>
                  <span className="font-semibold text-white">담임:</span>{' '}
                  김민수(<span className="font-mono text-amber-300">1111</span>) · 이지현(
                  <span className="font-mono text-amber-300">1212</span>) · 박성훈(
                  <span className="font-mono text-amber-300">2121</span>) · 최유진(
                  <span className="text-sky-300">최초 등록</span>) · 정태호(
                  <span className="font-mono text-amber-300">3131</span>)
                </div>
                <div>
                  <span className="font-semibold text-white">튜터:</span>{' '}
                  한도윤(<span className="font-mono text-amber-300">5555</span>) · 송지민(
                  <span className="font-mono text-amber-300">6666</span>)
                </div>
                <div className="text-slate-400">
                  최고관리자는 하단 푸터 우측 자물쇠에서{' '}
                  <span className="font-mono font-semibold text-amber-300">999999</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom PWA Install Button (Hidden automatically in standalone mode) */}
      <div className="mt-4 flex justify-center">
        <PWAInstallButton variant="login" />
      </div>

      {/* Personal PIN Change Modal */}
      {changePinOpen && selectedUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          onClick={() => setChangePinOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="change-own-pin-title"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0f172a] p-6 text-slate-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-full border border-amber-400/30 bg-amber-500/15 text-amber-400">
                  <KeyRound className="h-4 w-4" />
                </div>
                <div>
                  <h2 id="change-own-pin-title" className="text-base font-bold text-white">
                    개인 PIN 번호 변경
                  </h2>
                  <p className="text-xs text-slate-400">
                    {selectedUser.role === 'TEACHER'
                      ? `${selectedUser.name} 선생님`
                      : '디지털 튜터'}{' '}
                    본인 확인 후 변경
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setChangePinOpen(false)}
                aria-label="닫기"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleChangeOwnPinSubmit} className="mt-5 space-y-3.5" autoComplete="off">
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  현재 PIN (4자리)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  maxLength={4}
                  autoFocus
                  value={currentPin}
                  onChange={(e) =>
                    setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="현재 PIN 4자리"
                  className={`mt-1.5 h-11 w-full rounded-xl border border-slate-700 bg-[#080f1e] px-3.5 font-mono text-base tracking-[0.35em] text-white placeholder:font-sans placeholder:text-xs placeholder:tracking-normal placeholder:text-slate-500 focus:border-amber-400 focus:outline-none ${
                    showChangePins ? '' : 'pin-masked'
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  새 PIN (숫자 4자리)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  maxLength={4}
                  value={newPin}
                  onChange={(e) =>
                    setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="새 PIN 4자리"
                  className={`mt-1.5 h-11 w-full rounded-xl border border-slate-700 bg-[#080f1e] px-3.5 font-mono text-base tracking-[0.35em] text-white placeholder:font-sans placeholder:text-xs placeholder:tracking-normal placeholder:text-slate-500 focus:border-amber-400 focus:outline-none ${
                    showChangePins ? '' : 'pin-masked'
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  새 PIN 확인
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  maxLength={4}
                  value={confirmPin}
                  onChange={(e) =>
                    setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="새 PIN 다시 입력"
                  className={`mt-1.5 h-11 w-full rounded-xl border border-slate-700 bg-[#080f1e] px-3.5 font-mono text-base tracking-[0.35em] text-white placeholder:font-sans placeholder:text-xs placeholder:tracking-normal placeholder:text-slate-500 focus:border-amber-400 focus:outline-none ${
                    showChangePins ? '' : 'pin-masked'
                  }`}
                />
              </div>

              <button
                type="button"
                onClick={() => setShowChangePins((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                {showChangePins ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showChangePins ? 'PIN 숫자 숨기기' : '입력한 PIN 숫자 보기'}
              </button>

              {changePinError && (
                <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300">
                  {changePinError}
                </p>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => setChangePinOpen(false)}
                  className="h-10 rounded-xl border border-slate-700 px-4 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={changingPin}
                  className="h-10 rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
                >
                  {changingPin ? '변경 중...' : 'PIN 변경 저장'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-Click PIN Reset Request Completion Popup */}
      {resetRequestDoneOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          onClick={() => setResetRequestDoneOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pin-reset-done-title"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0f172a] p-6 text-center text-slate-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-emerald-400/30 bg-emerald-500/15 text-emerald-400">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <h2 id="pin-reset-done-title" className="sr-only">
              PIN 번호 초기화 요청 완료
            </h2>
            <p className="mt-4 break-keep text-sm leading-relaxed text-slate-200">
              PIN 번호 초기화 요청이 완료되었습니다. 초기화 승인이 완료되면 메신저로 초기화 완료 메시지를 보내드립니다.
            </p>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => setResetRequestDoneOpen(false)}
                className="h-10 w-full rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-300"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
