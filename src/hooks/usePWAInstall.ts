import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let sharedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedIsInstalled = false;
const listeners = new Set<() => void>();
let initialized = false;

function isInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  // iframe 내부(미리보기 등)에서는 부모 창의 standalone 상태와 무관하게 설치 버튼을 항상 표시
  if (isInIframe()) return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function checkIsIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isAppleMobile = /iphone|ipad|ipod/.test(ua);
  const isIPadOS =
    window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1;
  return isAppleMobile || isIPadOS;
}

function notifyAll() {
  listeners.forEach((cb) => cb());
}

function initGlobalListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  sharedIsInstalled = checkIsStandalone();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    sharedDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyAll();
  });

  window.addEventListener('appinstalled', () => {
    sharedIsInstalled = checkIsStandalone() || true;
    if (isInIframe()) {
      sharedIsInstalled = false;
    }
    sharedDeferredPrompt = null;
    notifyAll();
  });

  const mql = window.matchMedia('(display-mode: standalone)');
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', () => {
      sharedIsInstalled = checkIsStandalone();
      notifyAll();
    });
  }
}

initGlobalListeners();

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(() => sharedDeferredPrompt);
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    checkIsStandalone() || sharedIsInstalled
  );
  const [isIOS] = useState<boolean>(() => checkIsIOS());

  useEffect(() => {
    initGlobalListeners();
    const sync = () => {
      setDeferredPrompt(sharedDeferredPrompt);
      setIsInstalled(checkIsStandalone() || (sharedIsInstalled && !isInIframe()));
    };
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const promptInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!sharedDeferredPrompt) return 'unavailable';
    const promptEvent = sharedDeferredPrompt;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    sharedDeferredPrompt = null;
    if (outcome === 'accepted' && !isInIframe()) {
      sharedIsInstalled = true;
    }
    notifyAll();
    return outcome;
  };

  return {
    canPrompt: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    promptInstall,
  };
}
