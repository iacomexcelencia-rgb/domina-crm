export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
}

export type PwaInstallSnapshot =
  { mode: 'hidden' } | { mode: 'native' } | { mode: 'ios' };

export interface PwaInstallHost {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
  isIos(): boolean;
  isStandalone(): boolean;
}

export interface PwaInstallStore {
  getSnapshot(): PwaInstallSnapshot;
  getServerSnapshot(): PwaInstallSnapshot;
  subscribe(listener: () => void): () => void;
  promptInstall(): Promise<'accepted' | 'dismissed' | null>;
}

const HIDDEN: PwaInstallSnapshot = { mode: 'hidden' };
const NATIVE: PwaInstallSnapshot = { mode: 'native' };
const IOS: PwaInstallSnapshot = { mode: 'ios' };

export function createPwaInstallStore(host?: PwaInstallHost): PwaInstallStore {
  let snapshot = HIDDEN;
  let deferredPrompt: BeforeInstallPromptEvent | null = null;
  const subscribers = new Set<() => void>();

  function update(nextSnapshot: PwaInstallSnapshot) {
    if (snapshot === nextSnapshot) return;
    snapshot = nextSnapshot;
    for (const subscriber of subscribers) subscriber();
  }

  function refreshAvailability() {
    if (!host || host.isStandalone()) {
      deferredPrompt = null;
      update(HIDDEN);
      return;
    }

    if (deferredPrompt) {
      update(NATIVE);
      return;
    }

    update(host.isIos() ? IOS : HIDDEN);
  }

  const handleBeforeInstallPrompt: EventListener = (event) => {
    if (!host || host.isStandalone()) return;
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    update(NATIVE);
  };

  const handleAppInstalled: EventListener = () => {
    deferredPrompt = null;
    update(HIDDEN);
  };

  function startListening() {
    if (!host) return;
    host.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    host.addEventListener('appinstalled', handleAppInstalled);
    refreshAvailability();
  }

  startListening();

  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => HIDDEN,
    subscribe(listener) {
      subscribers.add(listener);

      return () => {
        subscribers.delete(listener);
      };
    },
    async promptInstall() {
      const prompt = deferredPrompt;
      if (!prompt) return null;

      deferredPrompt = null;
      update(HIDDEN);
      await prompt.prompt();
      const choice = await prompt.userChoice;
      return choice.outcome;
    },
  };
}

function createBrowserHost(): PwaInstallHost | undefined {
  if (typeof window === 'undefined') return undefined;

  return {
    addEventListener: (type, listener) =>
      window.addEventListener(type, listener),
    removeEventListener: (type, listener) =>
      window.removeEventListener(type, listener),
    isIos: () => {
      const { userAgent, platform, maxTouchPoints } = window.navigator;
      return (
        /iPad|iPhone|iPod/.test(userAgent) ||
        (platform === 'MacIntel' && maxTouchPoints > 1)
      );
    },
    isStandalone: () =>
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean(
        (window.navigator as Navigator & { standalone?: boolean }).standalone
      ),
  };
}

export const pwaInstallStore = createPwaInstallStore(createBrowserHost());
