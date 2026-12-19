import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaControllerState {
  canInstall: boolean;
  isStandalone: boolean;
  isIosSafari: boolean;
  isOffline: boolean;
  updateAvailable: boolean;
  promptInstall: () => Promise<boolean>;
}

function checkStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mq =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(display-mode: standalone)').matches
      : false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return mq || Boolean(nav.standalone);
}

function checkIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return isIos && isSafari;
}

export function usePwaController(): PwaControllerState {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(checkStandalone);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(false);
  const isIosSafari = checkIosSafari();

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
    };
    const onOnline = () => {
      setIsOffline(false);
    };
    const onOffline = () => {
      setIsOffline(true);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const onModeChange = () => {
      setIsStandalone(checkStandalone());
    };
    mq?.addEventListener('change', onModeChange);

    // Register Service Worker only in production builds (never intercepts dev HMR).
    // Safe multi-window policy (W2.7a):
    // - NEVER force skipWaiting() or trigger window.location.reload() on controllerchange.
    // - Wait for all existing clients of the old SW to close before the new SW activates.
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          if (reg.waiting && navigator.serviceWorker.controller) {
            setUpdateAvailable(true);
          }
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (
                installing.state === 'installed' &&
                navigator.serviceWorker.controller
              ) {
                setUpdateAvailable(true);
              }
            });
          });
          void reg.update().catch(() => {
            // Offline or unreachable update check: keep current version intact.
          });
        })
        .catch(() => {
          // Graceful fallback: app continues working normally as standard Web app.
        });
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      mq?.removeEventListener('change', onModeChange);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    return choice.outcome === 'accepted';
  }, [deferredPrompt]);

  return {
    canInstall: Boolean(deferredPrompt) && !isStandalone,
    isStandalone,
    isIosSafari: isIosSafari && !isStandalone,
    isOffline,
    updateAvailable,
    promptInstall,
  };
}
