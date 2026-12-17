import type { Connection } from "@solana/web3.js";

// The wallet may submit over HTTP while the WebSocket is still reconnecting.
// Watch the *same* signature via recent-status RPC during the first five
// seconds. Only confirmed success wins this race. Preserve normal expiration,
// errors and ambiguous-send recovery if this optional read path is unavailable.
export function watchEntry<T>(
  connection: Pick<Connection, "getSignatureStatuses">,
  signature: string,
  normal: Promise<T>,
  signal: AbortSignal,
): Promise<T | { value: { err: null } }> {
  return new Promise((resolve, reject) => {
    const delays = [450, 650, 1000, 1500];
    const until = Date.now() + 5000;
    let timer: ReturnType<typeof setTimeout>;
    let done = false;
    function stop() {
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
    normal.then(result => { stop(); resolve(result); }, error => { stop(); reject(error); });
    function schedule() {
      const wait = delays.shift();
      if (done || signal.aborted || !wait || Date.now() + wait > until) return;
      timer = setTimeout(async () => {
        if (done || signal.aborted || Date.now() > until) return;
        try {
          const { value: [status] } = await connection.getSignatureStatuses([signature]);
          if (done || signal.aborted) return;
          if (status?.err === null && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
            stop();
            resolve({ value: { err: null } });
            return;
          }
        } catch {
          // The original confirmation subscription remains active.
        }
        schedule();
      }, wait);
    }
    signal.addEventListener("abort", stop, { once: true });
    schedule();
  });
}
