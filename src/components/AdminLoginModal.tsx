import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, Loader2, Lock, X } from 'lucide-react';
import { AuthSession } from '../types';
import { gasApi, isLiveGasConnected } from '../services/gasApi';

interface AdminLoginModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (session: AuthSession, options?: { rememberMe?: boolean }) => void;
}

export function AdminLoginModal({ open, onClose, onSuccess }: AdminLoginModalProps) {
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [shaking, setShaking] = useState(false);

  const isSubmittingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setPin('');
      setShowPin(false);
      setRememberMe(true);
      setError('');
      setShaking(false);
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const triggerShake = () => {
    setShaking(false);
    window.requestAnimationFrame(() => {
      setShaking(true);
      window.setTimeout(() => setShaking(false), 420);
    });
  };

  const attemptAdminLogin = async (pinCandidate: string) => {
    if (isSubmittingRef.current) return;

    const cleanPin = pinCandidate.trim();
    if (cleanPin.length !== 6) {
      setError('관리자 PIN 6자리를 모두 입력해 주세요.');
      triggerShake();
      inputRef.current?.focus();
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setError('');

    try {
      const session = await gasApi.loginWithPin({ role: 'ADMIN', pin: cleanPin });
      onSuccess(session, { rememberMe });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '관리자 PIN이 일치하지 않습니다.');
      setPin('');
      triggerShake();
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 30);
    }
  };

  const handlePinChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isSubmittingRef.current) return;
    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
    setPin(digits);
    if (error) setError('');
    if (digits.length === 6) {
      void attemptAdminLogin(digits);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void attemptAdminLogin(pin);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
    >
      <div
        className="relative w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0f172a] p-6 text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="닫기"
          className="absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Top Rounded Gold Lock Badge */}
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-amber-400/30 bg-amber-500/15 text-amber-400">
          <Lock className="h-5 w-5" />
        </div>

        <div className="mt-4 text-center">
          <h2 id="admin-modal-title" className="text-lg font-bold text-white">
            최고관리자 인증
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            dibeot.srider.kr 관리자 설정 진입을 위해 PIN 6자리를 입력해 주세요.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4" autoComplete="off">
          <div className={shaking ? 'animate-pin-shake' : ''}>
            <label htmlFor="admin-pin-input" className="sr-only">
              관리자 PIN 6자리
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
                ref={inputRef}
                id="admin-pin-input"
                name="dibeot_admin_pin_code"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                maxLength={6}
                value={pin}
                onChange={handlePinChange}
                disabled={isSubmitting}
                placeholder="PIN 6자리"
                className={`h-12 w-full bg-transparent px-3 text-center font-mono text-xl font-semibold tracking-[0.4em] text-white placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-500 focus:outline-none disabled:opacity-60 ${
                  showPin ? '' : 'pin-masked'
                }`}
              />
              <button
                type="button"
                onClick={() => {
                  setShowPin((prev) => !prev);
                  inputRef.current?.focus();
                }}
                aria-label={showPin ? 'PIN 숨기기' : 'PIN 보기'}
                className="mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200"
              >
                {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-2 px-1 text-xs text-slate-300 select-none">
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
              className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-center text-xs font-medium text-red-300"
            >
              {error}
            </p>
          )}

          {!isLiveGasConnected && (
            <p className="text-center text-xs text-slate-400">
              테스트 모드 관리자 PIN:{' '}
              <span className="font-mono font-semibold text-amber-300">999999</span>
            </p>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-11 flex-1 rounded-xl border border-slate-700 px-4 text-sm font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex h-11 flex-[1.5] items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-70 whitespace-nowrap"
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
          </div>
        </form>
      </div>
    </div>
  );
}
