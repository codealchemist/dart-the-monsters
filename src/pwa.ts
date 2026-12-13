/**
 * Installability: registers the service worker (production only, so it never
 * caches the dev server) and offers an install button where the browser allows it.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  window.matchMedia('(display-mode: fullscreen)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function setupPwa(installButton: HTMLButtonElement, iosHint: HTMLElement) {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service worker failed', e));
    });
  }

  if (isStandalone()) return;

  // Chrome, Edge, Samsung Internet: we get a deferred prompt to show on demand.
  let deferred: BeforeInstallPromptEvent | null = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    installButton.classList.remove('hidden');
  });
  installButton.addEventListener('click', async () => {
    if (!deferred) return;
    const prompt = deferred;
    deferred = null;
    installButton.classList.add('hidden');
    await prompt.prompt();
    await prompt.userChoice;
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installButton.classList.add('hidden');
  });

  // iOS Safari has no install prompt: explain the Share-sheet route instead.
  if (isIos()) iosHint.classList.remove('hidden');
}
