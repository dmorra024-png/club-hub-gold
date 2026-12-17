import { reserveCost, settleCost, type BudgetClient, type CostQuote } from "./budget.server.ts";
import type { Charge } from "./providers.server.ts";

// A turn has one reservation before any processing, then one per provider.
// A lost response never buys another turn with the same id. No provider retry.
export async function beginTurn(
  client: BudgetClient,
  owner: { clubId: string; userId: string },
  requestId: string,
  selected: "F" | "S",
  limits: { turn: number; web: number | null },
) {
  const hold = async (id: string, cost: Pick<CostQuote, "kind" | "maximum" | "restricted">) => {
    if (cost.restricted && selected === "S") throw Error("AI_SAVING");
    const grant = await reserveCost({ ...owner, ...cost, requestId: id }, client);
    if (!grant.allowed) throw Error(grant.mode === "S" ? "AI_SAVING" : "AI_LOCAL");
    if (grant.mode === "S") selected = "S";
  };
  const settle = async (id: string, actual: number | null, usage: Record<string, number>) => {
    const ok = await settleCost({ clubId: owner.clubId, requestId: id, actual, usage }, client);
    if (!ok) throw Error("AI_UNCERTAIN");
  };
  await hold(requestId, { kind: "worker", maximum: limits.turn, restricted: false });
  // Conservatively keep the contractual maximum for all included service costs.
  await settle(requestId, limits.turn, { requests: 1 });
  const charge: Charge = async (cost, perform) => {
    const id = crypto.randomUUID();
    await hold(id, cost);
    let result;
    try {
      result = await perform();
    } catch (error) {
      await settle(id, null, { requests: 1 });
      throw error;
    }
    await settle(id, result.actual, result.usage);
    if (!Number.isSafeInteger(result.actual) || result.actual < 0 || result.actual > cost.maximum)
      throw Error("AI_UNCERTAIN");
    return result.value;
  };
  async function web<T>(perform: () => Promise<T>) {
    if (!limits.web) throw Error("AI_CONFIG");
    const id = crypto.randomUUID();
    await hold(id, { kind: "web", maximum: limits.web, restricted: true });
    await settle(id, limits.web, { requests: 1 });
    return perform();
  }
  return {
    charge,
    web,
    get mode() {
      return selected;
    },
  };
}
