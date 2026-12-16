// Notify active voice sessions that catalog names changed. Never send names,
// prices or records in an event. The gateway must re-read with the session JWT.
const topic = "snoop:catalog-changed";
function channel(clubId: string) {
  try {
    return new BroadcastChannel(topic + ":" + clubId);
  } catch {
    return undefined;
  }
}

export function notifyCatalogChange(clubId: string) {
  if (!clubId || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(topic, { detail: clubId }));
  const peer = channel(clubId);
  try {
    peer?.postMessage("refresh");
  } catch {
    // The local listener already ran. A blocked channel must not fail the save.
  } finally {
    peer?.close();
  }
}

export function onCatalogChange(clubId: string, notify: () => void): () => void {
  if (!clubId || typeof window === "undefined") return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(notify, 200);
  };
  const handle = (event: Event) => {
    if ((event as CustomEvent).detail === clubId) refresh();
  };
  const peer = channel(clubId);
  if (peer)
    peer.onmessage = (event) => {
      if (event.data === "refresh") refresh();
    };
  window.addEventListener(topic, handle);
  return () => {
    clearTimeout(timer);
    window.removeEventListener(topic, handle);
    peer?.close();
  };
}
