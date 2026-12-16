/** Read-only Finance snapshots belong to one authenticated user and club.
 * No ledger arithmetic, mutation, credential or browser persistence lives here.
 */
export type FinanceLoadState<T> =
  | { scope: string; status: "loading"; data: null; error: null }
  | { scope: string; status: "ready"; data: T; error: null }
  | { scope: string; status: "error"; data: null; error: string };

export const FINANCE_LOAD_ERROR =
  "No se pudieron cargar Finanzas. Comprueba la conexión y vuelve a intentarlo.";

export function financeScope(userId: string | undefined, clubId: string | null, isAdmin: boolean) {
  return isAdmin && userId && clubId ? JSON.stringify([userId, clubId]) : "";
}

/** A later refresh or a change of identity invalidates all older responses. */
export class FinanceReadCoordinator<T> {
  private sequence = 0;
  invalidate() { this.sequence++; }

  async load(scope: string, read: () => Promise<T>, publish: (state: FinanceLoadState<T>) => void) {
    const request = ++this.sequence;
    if (!scope) return;
    publish({ scope, status: "loading", data: null, error: null });
    try {
      const data = await read();
      if (request === this.sequence) publish({ scope, status: "ready", data, error: null });
    } catch {
      if (request === this.sequence)
        publish({ scope, status: "error", data: null, error: FINANCE_LOAD_ERROR });
    }
  }
}

/** This synchronous check hides old rows before a new scope's effect runs. */
export function currentFinanceState<T>(state: FinanceLoadState<T> | null, scope: string) {
  return scope && state?.scope === scope ? state : null;
}
