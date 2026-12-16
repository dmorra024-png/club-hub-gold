import { useVoiceToolPort } from "@/hooks/useVoiceToolPort";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkoutDecimal, checkoutReceipt } from "@/lib/order-checkout";
import { formatStockQuantity, validStockQuantity } from "@/lib/stock-quantity";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Warehouse, Store, ArrowLeftRight, History, Search } from "lucide-react";

type Product = { id: string; name: string; stock: number; club_id: string; category_id?: string };
type Category = { id: string; name: string; unit_type?: "gr" | "unit" };
type Location = "almacen" | "dispensario";
export type StockLocationBalance = { product_id: string; location: Location; quantity: number };
type Balance = StockLocationBalance;
type Move = { id: string; product_id: string; from_location: string; to_location: string; quantity: number; created_at: string };
export { formatStockQuantity };
const fmt = formatStockQuantity;
export async function readStockLocations(clubId: string, isCurrent: () => boolean, productId?: string): Promise<Balance[] | null> {
  const rows: Balance[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    let q = (supabase as any).from("snoop_stock_locations").select("product_id,location,quantity").eq("club_id", clubId);
    if (productId) q = q.eq("product_id", productId);
    const b = await q.order("product_id").order("location").range(offset, offset + pageSize - 1);
    if (!isCurrent()) return null;
    if (b.error) throw b.error;
    const batch = b.data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
}
export function indexStockLocations(rows: Balance[]) {
  const map = new Map<string, Partial<Record<Location, number>>>();
  for (const row of rows) {
    if (row.location !== "almacen" && row.location !== "dispensario") continue;
    if (row.quantity == null || !Number.isFinite(Number(row.quantity))) continue;
    const current = map.get(row.product_id) ?? {};
    current[row.location] = Number(row.quantity);
    map.set(row.product_id, current);
  }
  return map;
}
const card = "rounded-2xl border border-neon/25 bg-card/50 p-4 space-y-3";
const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es").trim();
const locationName = (s: string) => s === "almacen" ? "Almacén" : s === "dispensario" ? "Dispensario" : s;

export function WarehousePanel({ products, categories = [], fixedProductId, onLocationsChanged }: {
  products: Product[];
  categories?: Category[];
  fixedProductId?: string;
  onLocationsChanged?: () => void;
}) {
  const { user, access, can } = useAuth();
  const permitted = can("manage_products");
  const clubId = access.clubId;
  const scope = JSON.stringify([user?.id, clubId, permitted, fixedProductId ?? ""]);
  const request = useRef(0);
  const sending = useRef(false);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [moves, setMoves] = useState<Move[]>([]);
  const [selected, setSelected] = useState("");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reverse, setReverse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadedScope, setLoadedScope] = useState("");
  const loaded = loadedScope === scope;
  useVoiceToolPort("warehouse.list",{ready:()=>!fixedProductId&&loaded&&!error&&!busy});
  const scopedProducts = useMemo(() => products.filter(p => p.club_id === clubId), [products, clubId]);
  const available = useMemo(() => indexStockLocations(balances), [balances]);
  const item = scopedProducts.find(p => p.id === (fixedProductId ?? selected));
  const from: Location = reverse ? "dispensario" : "almacen";
  const to: Location = reverse ? "almacen" : "dispensario";
  const source = item && loaded ? available.get(item.id)?.[from] : undefined;
  const visible = useMemo(() => scopedProducts
    .filter(p => (category === "all" || p.category_id === category) && (!query.trim() || normalize(p.name).includes(normalize(query))))
    .sort((a, b) => a.name.localeCompare(b.name, "es")), [scopedProducts, category, query]);

  async function reload() {
    const current = ++request.current;
    if (!clubId || !permitted) return;
    setLoadedScope("");
    setError("");
    try {
      const rows = await readStockLocations(clubId, () => current === request.current, fixedProductId);
      if (!rows || current !== request.current) return;
      let history: Move[] = [];
      if (!fixedProductId) {
        const m = await (supabase as any).from("snoop_stock_transfers").select("id,product_id,from_location,to_location,quantity,created_at").eq("club_id", clubId).order("created_at", { ascending: false }).limit(30);
        if (current !== request.current) return;
        if (m.error) throw m.error;
        history = m.data ?? [];
      }
      if (current !== request.current) return;
      setBalances(rows);
      setMoves(history);
      setLoadedScope(scope);
    } catch {
      if (current !== request.current) return;
      setBalances([]);
      setMoves([]);
      setError("No se pudo cargar el inventario. Vuelve a intentarlo.");
    }
  }
  useEffect(() => {
    setSelected("");
    setQuantity("");
    setReverse(false);
    setCategory("all");
    setQuery("");
    void reload();
    return () => { request.current++; };
    // Reload on authenticated inventory scope only; transfers explicitly refresh balances.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  async function send() {
    if (!item || sending.current || !loaded || !permitted || source === undefined) return;
    const milli = checkoutDecimal(quantity, 3);
    const value = milli === null ? 0 : milli / 1000;
    const unit = categories.find(c => c.id === item.category_id)?.unit_type;
    if (!validStockQuantity(value, unit) || value <= 0 || value > 1_000_000)
      return toast.error(unit === "unit" ? "Traslada unidades enteras" : "Cantidad no válida (máximo 3 decimales)");
    if (value > source) return toast.error("Stock insuficiente en origen");
    if (!window.confirm("¿Trasladar " + fmt(value) + " de " + locationName(from) + " a " + locationName(to) + "?")) return;
    sending.current = true;
    setBusy(true);
    try {
      const current = request.current;
      const key = JSON.stringify([scope, item.id, from, to, value]);
      if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
      const { data, error: failure } = await (supabase as any).rpc("snoop_transfer_stock", {
        p_product_id: item.id, p_quantity: value, p_from: from, p_to: to, p_request_id: retry.current.id,
      });
      if (current !== request.current) return;
      if (failure || !checkoutReceipt(data?.id) || !["applied", "already_applied"].includes(data.status))
        throw Error("TRANSFER_UNCONFIRMED");
      retry.current = null;
      setQuantity("");
      toast.success("Traslado realizado");
      // A transfer does not change the total or product metadata. Keep the
      // current selection and any unsaved product edits; refresh locations only.
      await reload();
    } catch {
      setLoadedScope("");
      setError("No se pudo confirmar el traslado. Recarga las cantidades antes de volver a intentarlo.");
    } finally {
      sending.current = false;
      setBusy(false);
      onLocationsChanged?.();
    }
  }
  if (!permitted) return null;
  const display = (id: string, location: Location) => {
    const q = loaded ? available.get(id)?.[location] : undefined;
    return q === undefined ? "—" : fmt(q);
  };
  return <div className="space-y-4">
    <div className={card}>
      <h2 className="font-display text-lg text-neon">Almacén y dispensario</h2>
      {!fixedProductId && <p className="text-sm text-muted-foreground">Dos ubicaciones, un solo inventario.</p>}
      {!fixedProductId && <>
        <div className="flex flex-wrap gap-2">
          {[{ id: "all", name: "Todas" }, ...categories].map(c => <button key={c.id} type="button" disabled={busy} aria-pressed={category === c.id} onClick={() => setCategory(c.id)} className={`rounded-full border px-3 py-2 text-xs ${category === c.id ? "border-neon text-neon bg-neon/10" : "border-border text-muted-foreground"}`}>{c.name}</button>)}
        </div>
        <label className="flex items-center gap-2 rounded-xl border border-border bg-input p-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input aria-label="Buscar producto en almacén" value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar (opcional)" className="min-w-0 flex-1 bg-transparent outline-none text-sm" />
        </label>
        <div className="max-h-80 overflow-y-auto space-y-2" aria-label="Productos disponibles">
          {visible.map(p => <button key={p.id} type="button" disabled={busy} aria-pressed={selected === p.id} onClick={() => { setSelected(p.id); setQuantity(""); }} className={`w-full rounded-xl border p-3 text-left ${selected === p.id ? "border-neon bg-neon/10" : "border-border bg-background/30"}`}>
            <span className="block font-medium break-words">{p.name}</span>
            <span className="grid grid-cols-2 gap-2 text-xs text-muted-foreground mt-1"><span>Almacén: {display(p.id, "almacen")}</span><span>Dispensario: {display(p.id, "dispensario")}</span></span>
          </button>)}
          {!visible.length && <p className="text-sm text-muted-foreground">No hay productos con este filtro.</p>}
        </div>
      </>}
      {item && <div className="space-y-3 border-t border-border pt-3">
        <h3 className="font-display break-words">{item.name}</h3>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-xl border border-neon/20 p-3"><Warehouse className="h-5 w-5 text-neon mb-1" />Almacén<strong className="block">{display(item.id, "almacen")}</strong></div>
          <div className="rounded-xl border border-neon/20 p-3"><Store className="h-5 w-5 text-neon mb-1" />Dispensario<strong className="block">{display(item.id, "dispensario")}</strong></div>
        </div>
        <p className="text-xs text-muted-foreground">Stock total: {fmt(Number(item.stock))}</p>
        <h3 className="flex items-center gap-2 font-display"><ArrowLeftRight className="h-5 w-5 text-neon" /> Trasladar producto</h3>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} aria-pressed={!reverse} onClick={() => { setReverse(false); setQuantity(""); }} className={`rounded-xl border p-3 text-xs ${!reverse ? "border-neon bg-neon/10 text-neon" : "border-border text-muted-foreground"}`}>Almacén → Dispensario</button>
          <button type="button" disabled={busy} aria-pressed={reverse} onClick={() => { setReverse(true); setQuantity(""); }} className={`rounded-xl border p-3 text-xs ${reverse ? "border-neon bg-neon/10 text-neon" : "border-border text-muted-foreground"}`}>Dispensario → Almacén</button>
        </div>
        <label className="block text-sm">Cantidad
          <input aria-label="Cantidad a trasladar" inputMode="decimal" disabled={busy || !loaded} value={quantity} onChange={e => { if (/^\d{0,7}(?:[.,]\d{0,3})?$/.test(e.target.value)) setQuantity(e.target.value); }} placeholder="Ej. 20,00" className="mt-2 w-full rounded-xl border border-neon/30 bg-input p-3" />
        </label>
        <p className="text-xs text-muted-foreground">Disponible en origen: {source === undefined ? "—" : fmt(source)}</p>
        <button type="button" onClick={() => void send()} disabled={!loaded || busy || source === undefined || source <= 0 || !quantity} className="w-full rounded-xl border border-neon bg-neon/10 p-3 font-display text-neon disabled:opacity-40">{busy ? "Guardando…" : "Confirmar traslado"}</button>
      </div>}
      {!loaded && !error && <p className="text-sm text-muted-foreground">Cargando ubicaciones…</p>}
      {error && <div role="alert" className="space-y-2 text-sm"><p className="text-destructive">{error}</p><button type="button" disabled={busy} onClick={() => void reload()} className="text-neon underline">Recargar inventario</button></div>}
    </div>
    {!fixedProductId && loaded && <div className={card}>
      <h3 className="flex items-center gap-2 font-display"><History className="h-5 w-5 text-neon" /> Últimos traslados</h3>
      {moves.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hay movimientos.</p> : moves.map(m => <div key={m.id} className="flex justify-between gap-3 border-b border-border/50 py-2 text-sm">
        <div><b>{scopedProducts.find(p => p.id === m.product_id)?.name ?? "Producto"}</b><p className="text-xs text-muted-foreground">{locationName(m.from_location)} → {locationName(m.to_location)} · {new Date(m.created_at).toLocaleString("es-ES")}</p></div><b className="shrink-0 whitespace-nowrap tabular-nums">{fmt(Number(m.quantity))}</b>
      </div>)}
    </div>}
  </div>;
}
