import { Lock } from 'lucide-react';
import { AuthSession } from '../types';

interface FooterProps {
  session: AuthSession | null;
  darkMode?: boolean;
  onOpenAdminModal: () => void;
}

export function Footer({ session, darkMode = false, onOpenAdminModal }: FooterProps) {
  return (
    <footer
      className={
        darkMode
          ? 'mt-auto border-t border-slate-800/80 bg-[#060b16] print:hidden'
          : 'mt-auto border-t border-slate-200 bg-white print:hidden'
      }
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <div
          className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs ${
            darkMode ? 'text-slate-400' : 'text-slate-500'
          }`}
        >
          <span className={`font-medium ${darkMode ? 'text-slate-300' : 'text-slate-700'}`}>
            Copyright 2026 버버&amp;싱글라이더
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">디벗On v2.0</span>
        </div>

        <button
          type="button"
          onClick={onOpenAdminModal}
          title={session?.role === 'ADMIN' ? '최고관리자 세션 활성' : '관리자 인증'}
          aria-label="최고관리자 로그인"
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors ${
            session?.role === 'ADMIN'
              ? darkMode
                ? 'text-amber-400 hover:bg-slate-800'
                : 'text-blue-700 hover:bg-blue-50'
              : darkMode
              ? 'text-slate-500 hover:bg-slate-800/80 hover:text-amber-400'
              : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
          }`}
        >
          <Lock className="h-4 w-4" />
        </button>
      </div>
    </footer>
  );
}
