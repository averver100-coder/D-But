import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Monitor, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'login';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { canPrompt, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  useEffect(() => {
    if (!showGuideModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowGuideModal(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showGuideModal]);

  // 이미 standalone 독립 앱으로 실행 중일 때만 숨김 처리
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (canPrompt) {
      try {
        const outcome = await promptInstall();
        if (outcome !== 'unavailable') {
          return;
        }
      } catch {
        // Fallback to guide modal if native prompt fails
      }
    }
    setShowGuideModal(true);
  };

  const buttonClassName =
    variant === 'login'
      ? 'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 text-xs font-semibold text-sky-300 shadow-lg shadow-black/30 transition-colors hover:border-sky-400/70 hover:bg-sky-500/20 hover:text-sky-200 whitespace-nowrap'
      : 'inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-2.5 sm:px-3 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 whitespace-nowrap shrink-0';

  const modalContent =
    showGuideModal && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
            onClick={() => setShowGuideModal(false)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-guide-title"
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/dibeotOn-logo.png"
                    alt="디벗On 로고"
                    className="h-10 w-10 rounded-xl object-contain"
                  />
                  <div>
                    <h3
                      id="pwa-install-guide-title"
                      className="text-base font-bold text-slate-900"
                    >
                      디벗On 앱 설치 안내
                    </h3>
                    <p className="text-xs text-slate-500">
                      홈 화면·바탕화면에 앱으로 바로 설치할 수 있습니다.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuideModal(false)}
                  aria-label="닫기"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-2.5 text-xs leading-relaxed text-slate-700">
                <div
                  className={`rounded-xl border p-3.5 ${
                    !isIOS
                      ? 'border-indigo-200 bg-indigo-50/70'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <p className="flex items-center gap-1.5 font-bold text-slate-900">
                    <Monitor className="h-3.5 w-3.5 text-indigo-600" />
                    PC 크롬/엣지
                  </p>
                  <p className="mt-1 text-slate-700">
                    주소창 우측의 <strong className="text-slate-900">설치(모니터) 아이콘</strong>을 클릭하거나{' '}
                    <strong className="text-slate-900">우측 상단 메뉴 → 앱 설치</strong>를 선택하세요.
                  </p>
                </div>

                <div
                  className={`rounded-xl border p-3.5 ${
                    isIOS
                      ? 'border-indigo-200 bg-indigo-50/70'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <p className="flex items-center gap-1.5 font-bold text-slate-900">
                    <Share className="h-3.5 w-3.5 text-indigo-600" />
                    iOS Safari
                  </p>
                  <p className="mt-1 text-slate-700">
                    하단 <strong className="text-slate-900">공유(↑) 버튼 → 홈 화면에 추가</strong>를 선택하세요.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="mt-5 h-10 w-full rounded-xl bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800"
              >
                확인
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={buttonClassName}
        title="디벗On 앱 설치"
      >
        {variant === 'login' ? (
          <>
            <span aria-hidden="true">📱</span>
            앱 설치
          </>
        ) : (
          <>
            <Download className="h-3.5 w-3.5 shrink-0" />
            앱 설치
          </>
        )}
      </button>
      {modalContent}
    </>
  );
}
