import { describe, expect, it, vi } from 'vitest';

import {
  createPwaInstallStore,
  type BeforeInstallPromptEvent,
  type PwaInstallHost,
} from './install';

function createHost({
  ios = false,
  standalone = false,
}: {
  ios?: boolean;
  standalone?: boolean;
} = {}) {
  const listeners = new Map<string, Set<EventListener>>();
  const addEventListener = vi.fn((type: string, listener: EventListener) => {
    const eventListeners = listeners.get(type) ?? new Set<EventListener>();
    eventListeners.add(listener);
    listeners.set(type, eventListeners);
  });
  const removeEventListener = vi.fn((type: string, listener: EventListener) => {
    listeners.get(type)?.delete(listener);
  });

  const host: PwaInstallHost = {
    addEventListener,
    removeEventListener,
    isIos: () => ios,
    isStandalone: () => standalone,
  };

  return {
    host,
    addEventListener,
    removeEventListener,
    dispatch(type: string, event: Event = new Event(type)) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
  };
}

function createInstallPrompt(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const prompt = vi.fn().mockResolvedValue(undefined);
  const preventDefault = vi.fn();
  const event = {
    preventDefault,
    prompt,
    userChoice: Promise.resolve({ outcome, platform: 'web' }),
  } as unknown as BeforeInstallPromptEvent;

  return { event, preventDefault, prompt };
}

describe('createPwaInstallStore', () => {
  it('keeps the server snapshot hidden while detecting iOS immediately', () => {
    const { host } = createHost({ ios: true });
    const store = createPwaInstallStore(host);

    expect(store.getServerSnapshot()).toEqual({ mode: 'hidden' });
    expect(store.getSnapshot()).toEqual({ mode: 'ios' });
  });

  it('captures beforeinstallprompt and exposes native installation', () => {
    const harness = createHost();
    const store = createPwaInstallStore(harness.host);
    const prompt = createInstallPrompt();

    harness.dispatch('beforeinstallprompt', prompt.event);

    expect(prompt.preventDefault).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toEqual({ mode: 'native' });
  });

  it('prompts once and hides the command after the choice', async () => {
    const harness = createHost();
    const store = createPwaInstallStore(harness.host);
    const installPrompt = createInstallPrompt('dismissed');

    store.subscribe(() => undefined);
    harness.dispatch('beforeinstallprompt', installPrompt.event);

    await expect(store.promptInstall()).resolves.toBe('dismissed');
    expect(installPrompt.prompt).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toEqual({ mode: 'hidden' });
    await expect(store.promptInstall()).resolves.toBeNull();
  });

  it('shows iOS instructions as soon as the browser store loads', () => {
    const { host } = createHost({ ios: true });
    const store = createPwaInstallStore(host);

    expect(store.getSnapshot()).toEqual({ mode: 'ios' });
  });

  it('stays hidden in standalone and unsupported browsers', () => {
    const standalone = createPwaInstallStore(
      createHost({ ios: true, standalone: true }).host
    );
    const unsupported = createPwaInstallStore(createHost().host);

    standalone.subscribe(() => undefined);
    unsupported.subscribe(() => undefined);

    expect(standalone.getSnapshot()).toEqual({ mode: 'hidden' });
    expect(unsupported.getSnapshot()).toEqual({ mode: 'hidden' });
  });

  it('hides after appinstalled', () => {
    const harness = createHost();
    const store = createPwaInstallStore(harness.host);

    store.subscribe(() => undefined);
    harness.dispatch('beforeinstallprompt', createInstallPrompt().event);
    harness.dispatch('appinstalled');

    expect(store.getSnapshot()).toEqual({ mode: 'hidden' });
  });

  it('registers browser listeners once for the lifetime of the page', () => {
    const harness = createHost();
    const store = createPwaInstallStore(harness.host);
    const unsubscribeFirst = store.subscribe(() => undefined);
    const unsubscribeSecond = store.subscribe(() => undefined);

    expect(harness.addEventListener).toHaveBeenCalledTimes(2);

    unsubscribeFirst();
    expect(harness.removeEventListener).not.toHaveBeenCalled();

    unsubscribeSecond();
    expect(harness.removeEventListener).not.toHaveBeenCalled();
  });
});
