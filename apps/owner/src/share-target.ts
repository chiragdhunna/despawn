/** Android's share sheet posts a file to the service worker, which redirects here with ?shared. */
export function arrivedFromShare(): boolean {
  return new URLSearchParams(window.location.search).has('shared');
}

/** Collects the shared file from the service worker's memory. Null when there is none. */
export async function takeSharedFile(): Promise<File | null> {
  window.history.replaceState(null, '', window.location.pathname);
  if (!('serviceWorker' in navigator)) return null;
  const { active } = await navigator.serviceWorker.ready;
  if (active === null) return null;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 5000);
    channel.port1.onmessage = (e: MessageEvent<unknown>) => {
      clearTimeout(timer);
      resolve(e.data instanceof File ? e.data : null);
    };
    active.postMessage('take-shared-file', [channel.port2]);
  });
}
