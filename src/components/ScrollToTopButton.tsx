import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';

interface ScrollToTopButtonProps {
  /** 버튼이 표시되는 최소 세로 스크롤 거리 (px) */
  threshold?: number;
  /** 탭/모달 전환 시 스크롤 상태 재평가용 키 */
  contextKey?: string;
  /** 모달/수정 패널이 열려 있을 때 숨김 여부 */
  hidden?: boolean;
}

export function ScrollToTopButton({
  threshold = 250,
  contextKey,
  hidden = false,
}: ScrollToTopButtonProps) {
  const [visible, setVisible] = useState(false);
  const scrolledContainersRef = useRef<Set<HTMLElement>>(new Set());

  const evaluateVisibility = useCallback(() => {
    const containers = scrolledContainersRef.current;
    for (const el of Array.from(containers)) {
      if (!el.isConnected || el.scrollTop < threshold) {
        containers.delete(el);
      }
    }

    const winTop =
      window.scrollY ||
      document.documentElement.scrollTop ||
      document.body.scrollTop ||
      0;

    setVisible(winTop >= threshold || containers.size > 0);
  }, [threshold]);

  useEffect(() => {
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target !== document.documentElement &&
        target !== document.body
      ) {
        if (target.scrollTop >= threshold) {
          scrolledContainersRef.current.add(target);
        } else {
          scrolledContainersRef.current.delete(target);
        }
      }
      evaluateVisibility();
    };

    evaluateVisibility();
    window.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('scroll', handleScroll, {
      passive: true,
      capture: true,
    });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      document.removeEventListener('scroll', handleScroll, { capture: true });
    };
  }, [threshold, evaluateVisibility]);

  useEffect(() => {
    evaluateVisibility();
  }, [contextKey, evaluateVisibility]);

  const handleScrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });

    const containers = scrolledContainersRef.current;
    for (const el of Array.from(containers)) {
      if (!el.isConnected) {
        containers.delete(el);
        continue;
      }
      if (el.scrollTop > 0) {
        el.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  if (hidden) return null;

  return (
    <button
      type="button"
      onClick={handleScrollToTop}
      aria-label="맨 위로 이동"
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      title="맨 위로 이동"
      className={`fixed right-5 bottom-6 z-30 inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/95 px-3.5 py-2.5 text-xs font-semibold text-white shadow-lg backdrop-blur-xs transition-all duration-200 hover:bg-slate-800 hover:shadow-xl active:scale-95 sm:right-6 sm:bottom-6 print:hidden ${
        visible
          ? 'translate-y-0 opacity-100'
          : 'pointer-events-none translate-y-2 opacity-0'
      }`}
    >
      <ArrowUp className="h-4 w-4" />
      <span>Top</span>
    </button>
  );
}
