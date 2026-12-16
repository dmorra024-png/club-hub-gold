type Table = "snoop_suppliers" | "snoop_purchases" | "snoop_expenses";
type Fields = Record<string, string | number | null>;
type Reply = { data: unknown; error: { code?: string } | null };
type Query = {
  eq(column: string, value: string): Query;
  maybeSingle(): PromiseLike<Reply>;
};
type FinanceClient = {
  from(table: Table): {
    insert(values: Fields): { select(columns: string): { single(): PromiseLike<Reply> } };
    select(columns: string): Query;
  };
};
const unconfirmed = "No se pudo confirmar el registro. Revisa el historial antes de repetirlo.";
const forbidden = "No tienes autorización para guardar este registro.";

function matches(data: unknown, fields: Fields) {
  if (!data || typeof data !== "object") return false;
  return Object.entries(fields).every(([key, value]) => (data as Fields)[key] === value);
}

/**
 * Each authenticated Finance page owns its pending requests. Do not retain
 * names, amounts, or IDs in browser storage after leaving the page.
 */
export class FinanceWrites {
  private pending = new Map<string, string>();

  async create(db: FinanceClient, table: Table, club: string, actor: string, values: Fields) {
    if (!club || !actor) throw Error(forbidden);
    const key = JSON.stringify([table, club, actor, values]);
    const id = this.pending.get(key) ?? crypto.randomUUID();
    this.pending.set(key, id);
    const row: Fields = { ...values, club_id: club, created_by: actor, id };
    if (table !== "snoop_suppliers") row.request_id = id;
    const expected = table === "snoop_expenses" ? { ...row, cancelled_at: null } : row;
    const columns = Object.keys(expected).join(",");
    let result: Reply | undefined;
    try {
      result = await db.from(table).insert(row).select(columns).single();
    } catch {
      // The response can be lost after commit. Verify the same operation below.
    }
    if (result?.error?.code === "42501") throw Error(forbidden);
    if (!result || result.error || !matches(result.data, expected)) {
      // A retry can hit the unique key. Accept only the exact persisted values
      // belonging to this club and this operator, never a generic duplicate.
      try {
        result = await db
          .from(table)
          .select(columns)
          .eq("club_id", club)
          .eq("created_by", actor)
          .eq("id", id)
          .maybeSingle();
      } catch {
        throw Error(unconfirmed);
      }
      if (result.error?.code === "42501") throw Error(forbidden);
      if (result.error || !matches(result.data, expected)) throw Error(unconfirmed);
    }
    this.pending.delete(key);
    return id;
  }
}
