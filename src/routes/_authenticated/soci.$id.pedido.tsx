import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useVoicePhase } from "@/components/VoiceSession";
import { useCommittedEffect } from "@/hooks/useCommittedEffect";
import { translatorHandoff } from "@/lib/translator/handoff";
import { flushSync } from "react-dom";
import { useOrderDiscount } from "@/hooks/useOrderDiscount";
import { useVoiceToolPort } from "@/hooks/useVoiceToolPort";
import { canDraftOrder, orderFailure } from "@/lib/voice/order-draft";
import { localOrderItems, planVoiceCart, type CartLine as Cart } from "@/lib/voice/order-cart";
import { getLocalCatalogAliases } from "@/lib/voice/catalog-aliases";
import { onCatalogChange } from "@/lib/voice/catalog-refresh";
import { useServerFn } from "@tanstack/react-start";
import { SnoopLayout } from "@/components/SnoopLayout";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import {
  ArrowLeft,
  Mic,
  Square,
  Loader2,
  Trash2,
  Plus,
  ShoppingBag,
  Send,
  Search,
} from "lucide-react";
import { parseOrderItems, transcribeAudio } from "@/lib/voice-agent.functions";
import { formatPrice } from "@/lib/snoop";
import { checkoutCents, checkoutDecimal, checkoutReceipt, checkoutRejection, checkoutWeight } from "@/lib/order-checkout";
import { useAuth } from "@/hooks/useAuth";
import { walletMemberStatus, walletCheckout } from "@/lib/wallet-management.functions";
import {getClubMermaSettings} from "@/lib/club-merma.functions";
import {
  readOnlyCatalog,
  filterReadOnlyCatalog,
  catalogReadMessage,
  type ReadOnlyCatalog,
  type ReadOnlyCatalogProduct,
} from "@/lib/read-only-catalog";

export const Route = createFileRoute("/_authenticated/soci/$id/pedido")({
  component: PedidoPage,
});

type Product = ReadOnlyCatalogProduct;

function pickMime(): string | null {
  const c = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/mpeg"];
  for (const t of c)
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) return t;
  return null;
}
async function blobToBase64(blob: Blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  return btoa(bin);
}

function PedidoPage() {
  const { id } = Route.useParams();
  const { user, access } = useAuth();
  return <OrderDraft key={JSON.stringify([id, user?.id, access.clubId])} id={id} />;
}

function OrderDraft({id}: {id: string}) {
  const nav = useNavigate();
  const [discardOpen, setDiscardOpen] = useState(false);
  const [member, setMember] = useState<{
    first_name: string;
    last_name: string;
    member_number: string;
  } | null>(null);
  const { user, access, loading: authLoading, accessError, can, retryAccess } = useAuth();
  const catalogAllowed = can("use_cash") || can("manage_products") || can("view_reports");
  const catalogScope = JSON.stringify([
    user?.id,
    access.clubId,
    access.role,
    access.status,
    [...access.permissions].sort(),
  ]);
  const [catalogState, setCatalogState] = useState<{
    scope: string;
    data?: ReadOnlyCatalog;
    error?: string;
    loading: boolean;
  } | null>(null);
  const [catalogRetry, setCatalogRetry] = useState(0);
  useEffect(() => {
    if (!catalogAllowed || !access.clubId) return;
    return onCatalogChange(access.clubId, () => {
      setDispenserReady(false);
      setCatalogRetry((n) => n + 1);
    });
  }, [catalogAllowed, access.clubId]);
  const catalog = catalogState?.scope === catalogScope ? catalogState : null;
  const [dispenserStock,setDispenserStock] = useState<Record<string,number>>({});
  const [dispenserReady,setDispenserReady] = useState(false);
  const [dispenserError,setDispenserError] = useState(false);
  // Do not use the global product total for checkout: only dispensary stock is sellable.
  useEffect(()=>{
    if(!access.clubId||!catalog?.data||!catalogAllowed)return;
    let active=true;
    setDispenserReady(false);setDispenserError(false);
    void (async()=>{
      try {
        const stock: Record<string,number> = {};
        for(let offset=0; active; offset+=500) {
          const {data,error}=await (supabase as any).from("snoop_stock_locations")
            .select("product_id,quantity").eq("club_id",access.clubId).eq("location","dispensario")
            .order("product_id").range(offset,offset+499);
          if(!active)return;
          if(error || !Array.isArray(data))throw new Error();
          for(const row of data) {
            if(!row.product_id || row.product_id in stock || !Number.isFinite(Number(row.quantity)) ||
               row.quantity==null || Number(row.quantity)<0)throw new Error();
            stock[row.product_id]=Number(row.quantity);
          }
          if(data.length<500)break;
        }
        if(active)setDispenserStock(stock);
      } catch {
        if(active){setDispenserStock({});setDispenserError(true);}
      } finally {
        if(active)setDispenserReady(true);
      }
    })();
    return ()=>{active=false;};
  },[access.clubId,catalog?.data,catalogAllowed]);
  const products: Product[] = !accessError && catalogAllowed ? (catalog?.data?.products ?? []).map(p=>({
    ...p,stock:dispenserReady && !dispenserError ? (dispenserStock[p.id]??0) : 0
  })) : [];
  const [cart, setCart] = useState<Cart[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [walletState, setWalletState] = useState<{enabled:boolean;clubEnabled:boolean;balanceCents:number|null}|null>(null);
  const [walletStatusError, setWalletStatusError] = useState(false);
  const [walletConfirmed, setWalletConfirmed] = useState(false);
  const [paymentChoice, setPaymentChoice] = useState<""|"cash"|"card"|"transfer"|"wallet">("");
  const [walletUncertain, setWalletUncertain] = useState(false);
  const walletMode = walletState?.clubEnabled === true;
  const formatCheckoutAmount = (cents:number) => walletMode ? `${(cents/100).toLocaleString("es-ES",{minimumFractionDigits:2,maximumFractionDigits:2})} créditos` : formatPrice(cents);
  const walletOperation = useRef<string|null>(null);
  const paymentOperation = useRef<string|null>(null);
  const posting = useRef(false);
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [notes, setNotes] = useState("");
  // pending items awaiting manual or voice confirmation
  const [pending, setPending] = useState<{
    transcript: string;
    items: Array<{
      product_id: string;
      product_name: string;
      unit_type: "gr" | "unit";
      quantity: number;
      amount_cents?: number;
    }>;
  } | null>(null);
  const [search, setSearch] = useState("");
  const [activeCat, setActiveCat] = useState<string>("all");
  // per-product input state for gr items: { [productId]: { qty, eur } }
  const [grInput, setGrInput] = useState<Record<string, { qty: string; eur: string; source?: "qty" | "eur" }>>({});
  // An explicit confirmation belongs only to the exact draft shown to the user.
  useEffect(() => { setWalletConfirmed(false); }, [cart, notes]);
  const [mermaLimit,setMermaLimit]=useState<number|null>(null);
  const [mermaConfigError,setMermaConfigError]=useState(false);
  useEffect(()=>{
    if(authLoading||!access.clubId)return;
    let active=true;setMermaLimit(null);setMermaConfigError(false);
    getClubMermaSettings().then(result=>{
      if(active)setMermaLimit(result.maxMermaPerGram);
    }).catch(()=>{if(active)setMermaConfigError(true);});
    return()=>{active=false;};
  },[authLoading,access.clubId]);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const phase = useVoicePhase();
  const translating = useSyncExternalStore(translatorHandoff.subscribe, translatorHandoff.snapshot, translatorHandoff.serverSnapshot);
  const externalMic = phase !== "idle" || !!translating;
  const capture = useRef(0);
  // The old single-phrase recorder must not compete with SNOOP or transcribe
  // a translation as an order when the operator switches audio owners.
  useCommittedEffect(() => {
    if (externalMic) {
      setRecording(false);
      setProcessing(false);
    }
    return () => {
      capture.current++;
      const rec = recRef.current;
      if (rec) {
        rec.onstop = null;
        rec.ondataavailable = null;
        if (rec.state !== "inactive") rec.stop();
      }
      recRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      chunksRef.current = [];
    };
  }, [externalMic]);

  const parse = useServerFn(parseOrderItems);
  const transcribe = useServerFn(transcribeAudio);

  useEffect(() => {
    if (authLoading || !access.clubId || !can("manage_members")) return;
    let active = true;
    setMember(null);
    supabase
      .from("members")
      .select("first_name,last_name,member_number")
      .eq("id", id)
      .eq("club_id", access.clubId)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setMember(data ?? null);
      });
    return () => {
      active = false;
    };
  }, [id, catalogScope, authLoading]);

  useEffect(() => {
    if (authLoading || !access.clubId || !catalogAllowed) return;
    let active = true;
    setCatalogState({ scope: catalogScope, loading: true });
    readOnlyCatalog(supabase, access.clubId)
      .then((data) => {
        if (active) setCatalogState({ scope: catalogScope, data, loading: false });
      })
      .catch((error) => {
        if (active)
          setCatalogState({
            scope: catalogScope,
            error: catalogReadMessage(error),
            loading: false,
          });
      });
    return () => {
      active = false;
    };
  }, [catalogScope, authLoading, catalogRetry]);

  useEffect(() => {
    if (authLoading || accessError || !access.clubId || !can("use_cash")) return;
    let active=true;
    setWalletState(null);setWalletStatusError(false);setWalletConfirmed(false);
    walletMemberStatus({data:{memberId:id}})
      .then(result=>{if(active){setWalletState(result);setPaymentChoice(result.clubEnabled?"wallet":"");}})
      .catch(()=>{if(active)setWalletStatusError(true);});
    return()=>{active=false;};
  },[id,catalogScope,authLoading,accessError]);

  // Listen to the floating assistant mic when we're on this page
  useEffect(() => {
    function onTx(e: Event) {
      const t = (e as CustomEvent).detail?.text as string | undefined;
      if (t) processTranscript(t);
    }
    window.addEventListener("snoop:pedido-transcript", onTx as EventListener);
    return () => window.removeEventListener("snoop:pedido-transcript", onTx as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, products]);

  const categories = !accessError && catalogAllowed ? (catalog?.data?.categories ?? []) : [];

  const filtered = useMemo(
    () => filterReadOnlyCatalog(products, activeCat, search),
    [products, search, activeCat],
  );

  const grouped = useMemo(() => {
    const g = new Map<string, Product[]>();
    filtered.forEach((p) => {
      const arr = g.get(p.category_name) ?? [];
      arr.push(p);
      g.set(p.category_name, arr);
    });
    return Array.from(g, ([name, items]) => ({ name, items }));
  }, [filtered]);

  const total = useMemo(() => cart.reduce((a, c) => a + c.line_total_cents, 0), [cart]);

  const cartElement = useRef<HTMLDivElement>(null);
  const [voiceNotice, setVoiceNotice] = useState("");
  const draftAllowed = !!user && !accessError && !authLoading && canDraftOrder(access);
  const discount = useOrderDiscount(draftAllowed ? access.clubId : null, id);
  const aliases = () => draftAllowed && access.clubId && user
    ? getLocalCatalogAliases(user.id, access.clubId) : [];

  useVoiceToolPort("order.draft", {
    ready: () => !!cartElement.current?.getClientRects().length && !!member &&
      (!!catalog?.error || (!!catalog?.data && dispenserReady)) &&
      (!!walletState || walletStatusError) && discount !== undefined,
    snapshot: () => ({memberId: member ? id : ""}),
    order: ({query, aliases: approved}) => {
      if (!draftAllowed) return orderFailure("permission");
      const element = cartElement.current;
      if (!element?.getClientRects().length || !member || !catalog?.data ||
          !dispenserReady || dispenserError || !walletState || walletStatusError)
        return orderFailure("unavailable");
      if (busy || posting.current || processing || recording || discardOpen || pending || walletUncertain)
        return orderFailure("draft_busy");
      if (query.operation === "clear" && (text.trim() || notes.trim()))
        return orderFailure("manual_review");
      const plan = planVoiceCart(query, cart, products, {
        wallet: walletMode,
        aliases: [...aliases(), ...(approved ?? [])],
      });
      if (!plan.ok) {
        const notice = plan.choices?.length
          ? "Elige un producto por su nombre completo · " + plan.choices.join(" · ")
          : plan.reason === "stock" ? "Stock insuficiente en el dispensario. El carrito sigue igual."
          : "Revisa el artículo. El carrito sigue igual.";
        flushSync(() => setVoiceNotice(notice));
        element.scrollIntoView({block:"nearest"});
        return orderFailure(plan.reason, plan.item);
      }
      const changed = query.operation === "clear" || !!query.items?.length;
      flushSync(() => {
        setVoiceNotice("");
        if (changed) {
          setWalletConfirmed(false);
          setCart(plan.cart);
        }
      });
      // Verify committed rows and the exact displayed total, including the
      // current club mode. A state setter alone is not an acknowledgement.
      const rows = element.querySelectorAll<HTMLElement>("[data-order-line]");
      const amount = element.querySelector<HTMLElement>("[data-order-cents]");
      if (!element.isConnected || !element.getClientRects().length ||
          !amount || amount.textContent !== formatCheckoutAmount(plan.total) ||
          rows.length !== plan.cart.length || plan.cart.some((row, i) =>
            rows[i].dataset.orderLine !== row.product_id ||
            rows[i].dataset.orderQuantity !== String(row.quantity) ||
            !rows[i].textContent?.includes(row.product_name))) return orderFailure("unverified");
      if (query.operation === "open" && !plan.cart.length) element.scrollIntoView({block:"nearest"});
      else amount.scrollIntoView({block:"nearest"});
      return {
        ok: true, persisted: false, manual_confirmation_required: true,
        status: query.operation === "clear" ? "cleared" : query.operation === "total" ? "read" :
          query.operation === "open" ? "opened" : "updated",
        lines: plan.cart.length, total_cents: plan.total, unit: walletMode ? "credits" : "EUR",
        discount: discount == null ? "unavailable" : discount ? "assigned_review_required" : "none",
      };
    },
  }, id);

  function priceCents(p: Product) {
    return Math.round(p.sell_price_eur * 100);
  }

  /** Split measured weight into billed grams + authorized club merma. */
  function splitGrTolerance(q: number): { billed: number; merma: number } {
    if (q <= 0) return { billed: 0, merma: 0 };
    const candidates = [Math.floor(q), Math.floor(q * 2) / 2, Math.round(q)];
    const valid = candidates.filter((b) => b > 0 && q + 1e-9 >= b && q - b <= (mermaLimit??0) * b + 1e-9);
    const billed = valid.length ? Math.max(...valid) : q;
    const merma = Math.round((q - billed) * 1000) / 1000;
    return { billed: Math.round(billed * 1000) / 1000, merma };
  }

  function addToCart(productId: string, quantity: number, opts?: { autoTolerance?: boolean; exactAmountCents?: number }) {
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    if (posting.current || walletUncertain || !Number.isFinite(quantity) || quantity <= 0) return;
    if (p.unit_type === "unit" && !Number.isInteger(quantity))
      return toast.error("Indica unidades enteras.");
    quantity = Math.round(quantity * 1000) / 1000;
    let billed = quantity;
    let autoMerma = 0;
    if (p.unit_type === "gr" && opts?.autoTolerance && opts.exactAmountCents === undefined) {
      if(mermaLimit===null)return toast.error("No se pudo verificar la merma permitida del club.");
      const s = splitGrTolerance(quantity);
      billed = s.billed;
      autoMerma = s.merma;
    }
    const unitC = priceCents(p);
    const line_total_cents = opts?.exactAmountCents ?? checkoutCents(billed,unitC);
    if (!line_total_cents || billed<=0) return toast.error("Cantidad o precio no válido.");
    setCart((prev) => {
      const current = prev.filter(c => c.product_id === p.id);
      if (current.reduce((sum,c)=>sum+Math.round((c.quantity+c.merma)*1000),Math.round(quantity*1000)) >
          Math.round(p.stock*1000)) {
        toast.error(`Stock insuficiente de ${p.name} (disponible: ${p.stock})`);
        return prev;
      }
      // Keep separately priced weights separate: merging rounded cents may
      // change the amount confirmed by the operator.
      if (p.unit_type === "unit" && current.length) return prev.map(c =>
        c.product_id !== p.id ? c : {...c, quantity:c.quantity+billed,
          line_total_cents:c.line_total_cents+line_total_cents});
      if (prev.length>=100) {toast.error("Máximo 100 líneas por pedido.");return prev;}
      return [...prev, {
        product_id: p.id, product_name: p.name, unit_type: p.unit_type,
        quantity: billed, unit_price_cents: unitC, line_total_cents, merma: autoMerma,
      }];
    });
  }

  function updateMerma(idx: number, raw: string) {
    const milli = raw.trim() === "" ? 0 : checkoutDecimal(raw,3);
    setCart(prev => prev.map((c,i) => i===idx ?
      {...c,mermaInput:raw,merma:milli===null ? 0 : milli/1000} : c));
  }

  function invalidMerma(cur: Cart) {
    if(cur.mermaInput?.trim() && checkoutDecimal(cur.mermaInput,3)===null)return true;
    if(cur.unit_type==="gr"&&cur.merma>cur.quantity*(mermaLimit??0)+0.000001)return true;
    const available = products.find(p=>p.id===cur.product_id)?.stock;
    const reserved = cart.filter(c=>c.product_id===cur.product_id)
      .reduce((n,c)=>n+Math.round((c.quantity+c.merma)*1000),0);
    return available===undefined || reserved>Math.round(available*1000);
  }

  function isYes(t: string) {
    return /\b(s[ií]|si|confirma(r|do)?|confirmo|ok|okey|okay|vale|dale|adelante|añade|añadir|agrega|agregar|conferma)\b/i.test(
      t,
    );
  }
  function isNo(t: string) {
    return /\b(no|cancela(r)?|cancelo|borra(r)?|anula(r)?|annulla)\b/i.test(t);
  }

  function applyPending() {
    if (!pending || busy || posting.current || walletUncertain || translatorHandoff.snapshot() ||
        !member || !can("manage_members") || !can("use_cash")) return;
    if (pending.items.some((i) => i.unit_type === "gr") && mermaLimit === null)
      return toast.error("No se pudo verificar la merma permitida del club.");
    if (!pending.items.every((i) => products.some((p) => p.id === i.product_id && p.name === i.product_name)))
      return toast.error("El catálogo cambió. Revisa los artículos.");
    const plan = planVoiceCart({
      operation: "add",
      items: pending.items.map((i) => ({
        product:i.product_name, unit:i.unit_type,
        ...(i.amount_cents === undefined ? {quantity:i.quantity} : {amount_cents:i.amount_cents}),
      })),
    }, cart, products, {wallet:walletMode, measured:splitGrTolerance});
    if (!plan.ok) return toast.error(plan.reason === "stock"
      ? "Stock insuficiente en el dispensario." : "Revisa los productos y las cantidades.");
    setCart(plan.cart);
    setWalletConfirmed(false);
    setVoiceNotice("");
    setPending(null);
    setText("");
  }

  async function processTranscript(t: string) {
    if (!t.trim() || busy || posting.current || walletUncertain || translatorHandoff.snapshot() ||
        !member || !can("manage_members") || !can("use_cash")) return;
    // voice confirm / cancel for an existing pending batch
    if (pending) {
      if (isYes(t)) {
        applyPending();
        return;
      }
      if (isNo(t)) {
        setPending(null);
        toast("Cancelado");
        return;
      }
    }
    setBusy(true);
    try {
      let items: Array<{ product_id: string; quantity: number; amount_cents?: number }> = [];
      try {
        const r = await parse({
          data: {
            transcript: t,
            products: products.map((p) => ({
              id: p.id,
              name: p.name,
              unit_type: p.unit_type,
              sell_price: priceCents(p),
              stock: p.stock,
            })),
          },
        });
        if (r.status === "ambiguous") {
          toast.error("Hay varias coincidencias. Indica el nombre completo del producto.");
          return;
        }
        items = r.items;
      } catch {}
      if (!items.length) items = localOrderItems(t, products, aliases());
      if (!items.length) {
        toast.error('No encontré productos. Prueba: "dos gramos de amnesia, una cerveza"');
        return;
      }
      const enriched = items.map((it) => {
        const p = products.find((x) => x.id === it.product_id);
        return {
          product_id: it.product_id,
          product_name: p?.name ?? "?",
          unit_type: (p?.unit_type ?? "unit") as "gr" | "unit",
          quantity: it.quantity,
          amount_cents: it.amount_cents,
        };
      });
      setPending({ transcript: t, items: enriched });
    } catch (e: any) {
      toast.error(e?.message ?? "Error al interpretar");
    } finally {
      setBusy(false);
    }
  }

  async function startRec() {
    if (externalMic || recRef.current || !member || !can("manage_members") || !can("use_cash")) return;
    const token = ++capture.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {echoCancellation:true, noiseSuppression:true, autoGainControl:true},
      });
      if (token !== capture.current || translatorHandoff.snapshot()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const mime = pickMime();
      if (!mime) {
        stream.getTracks().forEach((t) => t.stop());
        toast.error("Navegador no compatible");
        return;
      }
      const rec = new MediaRecorder(stream, { mimeType: mime });
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (token !== capture.current || translatorHandoff.snapshot()) return;
        streamRef.current = null;
        const blob = new Blob(chunksRef.current, { type: rec.mimeType });
        if (blob.size < 1200) {
          setProcessing(false);
          return;
        }
        setProcessing(true);
        try {
          const b64 = await blobToBase64(blob);
          if (token !== capture.current || translatorHandoff.snapshot()) return;
          const { text: tx } = await transcribe({
            data: { audioBase64: b64, mimeType: rec.mimeType },
          });
          if (tx && token === capture.current) await processTranscript(tx);
        } catch {
          if (token === capture.current) toast.error("Error transcribiendo");
        } finally {
          if (token === capture.current) setProcessing(false);
        }
      };
      recRef.current = rec;
      rec.start();
      setRecording(true);
    } catch (e) {
      if (token !== capture.current) return;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      toast.error(e instanceof DOMException && e.name === "NotAllowedError"
        ? "Permiso de micrófono denegado" : "No se pudo iniciar el micrófono");
    }
  }
  function stopRec() {
    recRef.current?.stop();
    recRef.current = null;
    setRecording(false);
  }

  function handleGrAdd(p: Product) {
    const st = grInput[p.id] ?? { qty: "", eur: "" };
    const cents = checkoutDecimal(st.eur,2);
    const weight = checkoutDecimal(st.qty,3);
    const enteredEuros = st.source === "eur";
    const q = enteredEuros ? checkoutWeight(cents??0,priceCents(p)) : (weight??0)/1000;
    if (!q) return toast.error("Indica gramos (hasta 3 decimales) o un importe válido (hasta 2).");
    addToCart(p.id, q, {
      autoTolerance: !enteredEuros,
      ...(enteredEuros && cents ? { exactAmountCents: cents } : {}),
    });
    setGrInput((s) => ({ ...s, [p.id]: { qty: "", eur: "" } }));
  }

  function setGrQty(pid: string, qty: string, price: number) {
    const grams = (checkoutDecimal(qty,3)??0)/1000;
    const billed = mermaLimit===null ? grams : splitGrTolerance(grams).billed;
    const cents = checkoutCents(billed,Math.round(price*100));
    const eur = cents ? (cents/100).toFixed(2) : "";
    setGrInput((s) => ({ ...s, [pid]: { qty, eur, source: "qty" } }));
  }
  function setGrEur(pid: string, eur: string, price: number) {
    const grams = checkoutWeight(checkoutDecimal(eur,2)??0,Math.round(price*100));
    const qty = grams ? String(grams) : "";
    setGrInput((s) => ({ ...s, [pid]: { qty, eur, source: "eur" } }));
  }

  async function confirmar() {
    if(posting.current || busy)return;
    if(cart.some(invalidMerma))return toast.error("Revisa las cantidades y la merma del pedido.");
    if (!Number.isSafeInteger(total) || total > (walletMode ? 10000000 : 2147483647))
      return toast.error("Importe fuera de los límites permitidos.");
    const items = cart.map(({mermaInput: _input,...line}) => line);
    if (!cart.length) return toast.error("Carrito vacío");
    if(mermaLimit===null||mermaConfigError)return toast.error("No se puede verificar la merma permitida del club.");
    if(cart.some(c=>(c.unit_type!=="gr"&&c.merma!==0)||
       (c.unit_type==="gr"&&c.merma>c.quantity*mermaLimit+0.000001)))
       return toast.error("La merma excede el límite del club. Corrige el pedido.");
    // Fail closed while verifying club mode: an enabled Monedero club must
    // never offer direct cash/card/transfer checkout.
    if(walletUncertain) return toast.error("Hay un pago anterior sin confirmar. Consulta el historial antes de otro pedido.");
    if (!walletState || walletStatusError) return toast.error("No se ha podido verificar la configuración de Monedero del club.");
    if (!paymentChoice || (walletMode && paymentChoice!=="wallet") || (!walletMode && paymentChoice==="wallet")) return toast.error("Forma de pago no válida para este club.");
    const payingWallet=paymentChoice==="wallet";
    if(payingWallet && (!walletState || walletStatusError || walletUncertain ||
       !walletState.clubEnabled)){
      return toast.error("No se puede verificar Monedero. Reintenta o consulta la ficha del socio.");
    }
    if(payingWallet && !walletState?.enabled)
      return toast.error("El Monedero de este socio no está disponible.");
    if (payingWallet && (!walletConfirmed || (walletState?.balanceCents??0)<total))
      return toast.error("Confirma el pago y comprueba el saldo del monedero.");
    posting.current=true;
    setBusy(true);
    let committed=false;
    try {
      if (payingWallet) {
        walletOperation.current??=crypto.randomUUID();
        const result=await walletCheckout({data:{
          memberId:id,notes:notes||"",items,
          operationId:walletOperation.current,confirmed:true
        }});
        if(result.status==="rejected"){
          // Definitive DB rollback: safe to let the operator correct the cart.
          walletOperation.current=null;
          setWalletUncertain(false);
          toast.error(result.reason);
          return;
        }
        if(result.amountCents!==total)throw Error();
        walletOperation.current=null;
        toast.success(`Pedido pagado con Monedero · ${formatCheckoutAmount(result.amountCents)}`);
      } else {
        paymentOperation.current??=crypto.randomUUID();
        const {data,error}=await (supabase.rpc as any)("create_order_with_items_and_payment",{
          _member_id:id,_notes:notes||null,_items:items,_payment_method:paymentChoice,
          _request_id:paymentOperation.current
        });
        if(error) {
          const rejection=checkoutRejection(error.code,error.message);
          if(rejection) {paymentOperation.current=null;toast.error(rejection);return;}
          throw error;
        }
        if(!checkoutReceipt(data))throw Error();
        toast.success(`Pedido cerrado · ${formatCheckoutAmount(total)}`);
      }
      committed=true;
      void nav({to:"/soci/$id",params:{id}});
    } catch{
      if(payingWallet){
        setWalletUncertain(true);
        toast.error("Resultado del pago no confirmado. Consulta el historial antes de otro pedido.");
      }else{
        setWalletUncertain(true);
        toast.error("Resultado del pedido no confirmado. Consulta el historial antes de repetirlo.");
      }
    }finally{if(!committed){posting.current=false;setBusy(false);}}
  }

  return (
    <SnoopLayout
      title="Nuevo pedido"
      contentClassName="snoop-order-page"
      subtitle={member ? `${member.first_name} ${member.last_name} · #${member.member_number}` : ""}
    >
      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Descartar borrador</DialogTitle>
            <DialogDescription>
              Los cambios sin confirmar se perderán. No se registrará ninguna operación.
            </DialogDescription>
          </DialogHeader>
          <button
            className="border border-border rounded p-3"
            onClick={() => setDiscardOpen(false)}
          >
            Seguir editando
          </button>
          <button
            className="border border-destructive rounded p-3"
            onClick={() => nav({ to: "/soci/$id", params: { id } })}
          >
            Descartar y volver
          </button>
        </DialogContent>
      </Dialog>
      <Link
        onClick={(e) => {
          if (busy) {
            e.preventDefault();
            return;
          }
          if (cart.length || text.trim() || notes.trim()) {
            e.preventDefault();
            setDiscardOpen(true);
          }
        }}
        to="/soci/$id"
        params={{ id }}
        className="inline-flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground hover:text-neon mb-6"
      >
        <ArrowLeft className="w-4 h-4" /> Cancelar borrador
      </Link>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Dictation */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-card/60 border border-neon/20 rounded-2xl p-5">
            <div className="text-[10px] uppercase tracking-[0.3em] text-neon-dim mb-3">
              Dicta o escribe el pedido
            </div>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder='ej. "un gramo de amnesia, dos cervezas y medio de critical"'
              rows={3}
              className="w-full bg-input border border-border rounded-lg px-3 py-2 text-sm focus:border-neon outline-none resize-none"
            />
            <div className="flex gap-2 mt-3 flex-wrap">
              {externalMic ? <span className="self-center text-sm text-neon">
                {translating ? "Traductor activo" : "Voz SNOOP activa"}
              </span> : <button
                onClick={recording ? stopRec : startRec}
                disabled={busy || processing || !member || !can("manage_members") || !can("use_cash")}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs uppercase tracking-widest font-display border transition ${
                  recording
                    ? "border-destructive text-destructive bg-destructive/10"
                    : "border-neon text-neon bg-neon/10 hover:bg-neon/20"
                }`}
              >
                {processing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : recording ? (
                  <Square className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                {processing ? "Transcribiendo…" : recording ? "Parar" : "Hablar"}
              </button>}
              <button
                onClick={() => processTranscript(text)}
                disabled={busy || !text.trim()}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs uppercase tracking-widest font-display bg-gradient-neon text-primary-foreground glow-neon disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Añadir al carrito
              </button>
            </div>

            {/* Confirmation panel for voice/text input */}
            {pending && (
              <div className="bg-neon/5 border-2 border-neon/60 rounded-2xl p-5 glow-neon">
                <div className="text-[10px] uppercase tracking-[0.3em] text-neon mb-2">
                  Confirmar lo que entendí
                </div>
                <ul className="space-y-1.5 mb-4">
                  {pending.items.map((it, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-foreground truncate">{it.product_name}</span>
                      <span className="text-neon font-display whitespace-nowrap">
                        {it.quantity}
                        {it.unit_type === "gr" ? " g" : " ud"}
                        {it.amount_cents !== undefined && " · " + formatCheckoutAmount(it.amount_cents)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2 flex-wrap">
                  <button
                    onClick={applyPending}
                    className="flex-1 min-w-[120px] px-4 py-2 rounded-lg bg-gradient-neon text-primary-foreground text-xs uppercase tracking-widest font-display glow-neon"
                  >
                    Confirmar
                  </button>
                  <button
                    onClick={() => setPending(null)}
                    className="flex-1 min-w-[120px] px-4 py-2 rounded-lg border border-destructive text-destructive text-xs uppercase tracking-widest font-display hover:bg-destructive/10"
                  >
                    Cancelar
                  </button>
                </div>
                <div className="text-[10px] text-muted-foreground mt-3">
                  💡 También puedes decir <span className="text-neon">"sí"</span> o{" "}
                  <span className="text-neon">"no"</span> por micrófono.
                </div>
              </div>
            )}
          </div>

          {/* Quick catalog: read-only loading and filtering. */}
          <div
            data-testid="catalogo-lectura"
            className="bg-card/60 border border-neon/20 rounded-2xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] uppercase tracking-[0.3em] text-neon-dim">Catálogo</div>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar producto por nombre…"
                className="w-full bg-input border border-border rounded-lg pl-8 pr-3 py-2 text-sm focus:border-neon outline-none"
              />
            </div>

            {categories.length > 0 && (
              <div className="flex gap-1.5 flex-wrap">
                <button
                  onClick={() => setActiveCat("all")}
                  className={`text-[10px] uppercase tracking-widest px-2.5 py-1 rounded-full border ${activeCat === "all" ? "bg-neon/15 border-neon text-neon" : "border-border text-muted-foreground hover:border-neon/50"}`}
                >
                  Todas
                </button>
                {categories.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setActiveCat(c.id)}
                    className={`text-[10px] uppercase tracking-widest px-2.5 py-1 rounded-full border ${activeCat === c.id ? "bg-neon/15 border-neon text-neon" : "border-border text-muted-foreground hover:border-neon/50"}`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}

            {accessError ? (
              <div role="alert" className="text-sm">
                No se pudo verificar el acceso al catálogo.{" "}
                <button onClick={retryAccess} className="text-neon underline">
                  Reintentar acceso
                </button>
              </div>
            ) : !authLoading && !catalogAllowed ? (
              <p role="alert" className="text-sm">
                No tienes permiso para consultar este catálogo.
              </p>
            ) : authLoading || !catalog || catalog.loading ? (
              <p role="status" className="text-sm text-muted-foreground">
                Cargando catálogo…
              </p>
            ) : catalog.error ? (
              <div role="alert" className="text-sm space-y-2">
                <p>{catalog.error}</p>
                <button
                  onClick={() => setCatalogRetry((n) => n + 1)}
                  className="text-neon underline"
                >
                  Reintentar catálogo
                </button>
              </div>
            ) : !dispenserReady ? (
              <p role="status" className="text-sm text-muted-foreground">Cargando stock disponible en dispensario…</p>
            ) : dispenserError ? (
              <p role="alert" className="text-sm text-destructive">No se pudo verificar el stock del dispensario. Recarga antes de registrar pedidos.</p>
            ) : products.length === 0 ? (
              <p role="status" className="text-sm text-muted-foreground">
                {catalog.data!.hiddenRowCount > 0
                  ? "No hay productos activos en las categorías disponibles."
                  : "No hay productos visibles en el catálogo de este club."}
              </p>
            ) : grouped.length === 0 ? (
              <div role="status" className="text-sm text-muted-foreground">
                No hay coincidencias para estos filtros.{" "}
                <button
                  className="text-neon underline"
                  onClick={() => {
                    setSearch("");
                    setActiveCat("all");
                  }}
                >
                  Limpiar filtros
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {grouped.map((grp) => (
                  <div key={grp.name}>
                    <div className="text-[10px] uppercase tracking-[0.25em] text-neon-dim mb-2">
                      {grp.name}
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      {grp.items.map((p) => {
                        const isGr = p.unit_type === "gr";
                        const st = grInput[p.id] ?? { qty: "", eur: "" };
                        return (
                          <div
                            key={p.id}
                            className={`snoop-order-product p-3 rounded-lg border ${p.stock <= 0 ? "opacity-40 border-border" : "border-border hover:border-neon/60"} transition`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-sm text-foreground truncate">{p.name}</div>
                                <div className="text-[10px] text-muted-foreground mt-0.5">
                                  {p.sell_price_eur.toFixed(2)} {walletMode?"créditos":"€"}/{p.unit_type} · dispensario {p.stock}
                                </div>
                              </div>
                            </div>
                            {isGr ? (
                              <div className="snoop-order-amounts mt-2">
                                <input
                                  inputMode="decimal"
                                  aria-label={`Gramos de ${p.name}`}
                                  value={st.qty}
                                  onChange={(e) => setGrQty(p.id, e.target.value, p.sell_price_eur)}
                                  placeholder="g"
                                  disabled={p.stock <= 0}
                                  className="w-full bg-input border border-border rounded px-2 py-1 text-xs focus:border-neon outline-none"
                                />
                                <span className="text-[10px] text-muted-foreground">↔</span>
                                <input
                                  inputMode="decimal"
                                  aria-label={`Importe de ${p.name}`}
                                  value={st.eur}
                                  onChange={(e) => setGrEur(p.id, e.target.value, p.sell_price_eur)}
                                  placeholder={walletMode?"créditos":"€"}
                                  disabled={p.stock <= 0}
                                  className="w-full bg-input border border-border rounded px-2 py-1 text-xs focus:border-neon outline-none"
                                />
                                <button
                                  aria-label={`Añadir ${p.name}`}
                                  onClick={() => handleGrAdd(p)}
                                  disabled={p.stock <= 0}
                                  className="px-2 py-1 rounded bg-neon/15 border border-neon text-neon text-xs disabled:opacity-40"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => addToCart(p.id, 1)}
                                disabled={p.stock <= 0}
                                className="w-full mt-2 px-2 py-1.5 rounded bg-neon/15 border border-neon text-neon text-xs uppercase tracking-widest flex items-center justify-center gap-1 disabled:opacity-40"
                              >
                                <Plus className="w-3 h-3" /> Añadir 1 ud
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Cart */}
        <div className="space-y-4">
          <div ref={cartElement} data-voice-order="" className="bg-card/60 border border-neon/20 rounded-2xl p-5 scroll-mt-24 scroll-mb-28">
            <div className="flex items-center gap-2 mb-3">
              <ShoppingBag className="w-4 h-4 text-neon" />
              <div className="font-display text-sm">Carrito</div>
            </div>
            {voiceNotice && <p role="status" className="mb-3 text-xs text-amber-300 break-words">{voiceNotice}</p>}
            {discount != null && discount > 0 && (
              <p className="mb-3 text-xs text-amber-300">
                Descuento asignado del {(discount / 100).toLocaleString("es-ES")} %. Revisión manual.
                El total conserva el precio del catálogo.
              </p>
            )}
            {cart.length === 0 ? (
              <div className="text-xs text-muted-foreground">Vacío</div>
            ) : (
              <ul className="space-y-3">
                {cart.map((c, i) => (
                  <li key={i} data-order-line={c.product_id} data-order-quantity={c.quantity} className="border-b border-border/40 pb-3 last:border-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm text-foreground truncate">{c.product_name}</div>
                        <div className="text-[10px] text-muted-foreground">
                          {c.quantity}
                          {c.unit_type === "gr" ? " g" : " ud"} × {formatCheckoutAmount(c.unit_price_cents)}
                        </div>
                      </div>
                      <div className="text-neon font-display whitespace-nowrap">
                        {formatCheckoutAmount(c.line_total_cents)}
                      </div>
                      <button
                        aria-label={`Quitar ${c.product_name}`}
                        disabled={busy||walletUncertain}
                        onClick={() => setCart((p) => p.filter((_, j) => j !== i))}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {c.unit_type === "gr" && (
                      <div className="flex items-center gap-2 mt-2">
                        <label className="text-[10px] uppercase tracking-widest text-neon-dim">
                          Merma
                        </label>
                        <input
                          inputMode="decimal"
                          aria-label={`Merma de ${c.product_name}`}
                          aria-invalid={invalidMerma(c)}
                          disabled={busy||walletUncertain}
                          value={c.mermaInput ?? (c.merma ? String(c.merma) : "")}
                          onChange={(e) => updateMerma(i,e.target.value)}
                          placeholder="0,05"
                          className="w-20 bg-input border border-border rounded px-2 py-1 text-xs focus:border-neon outline-none"
                        />
                        <span className="text-[10px] text-muted-foreground">
                          g extra de stock · Máx. {mermaLimit===null?"…":(c.quantity*mermaLimit).toLocaleString("es-ES",{maximumFractionDigits:3})} g
                        </span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {cart.some(invalidMerma) && <p role="alert" className="mt-2 text-sm text-destructive">
              Revisa el stock y la merma. Usa hasta tres decimales sin superar el máximo indicado.
            </p>}
            <div className="flex items-center justify-between mt-4 pt-3 border-t border-neon/20">
              <div className="text-[10px] uppercase tracking-[0.3em] text-neon-dim">Total</div>
              <div data-order-cents={total} className="font-display text-2xl text-neon scroll-mb-28">{formatCheckoutAmount(total)}</div>
            </div>
          </div>

          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notas (opcional)"
            rows={2}
            className="w-full bg-input border border-border rounded-lg px-3 py-2 text-xs focus:border-neon outline-none resize-none"
          />

          {walletStatusError && <p role="alert" className="text-amber-300 text-sm">
            No se puede verificar la configuración del Monedero. No se registrará ningún pedido hasta comprobarla.
          </p>}
          {!walletState && !walletStatusError && <p role="status" className="text-sm text-muted-foreground">Verificando la configuración del club…</p>}
          {walletMode ? (
            <section className="rounded-xl border border-neon/30 p-3 space-y-3" aria-label="Pago con créditos">
              <strong>Pago con créditos del Monedero</strong>
              <p className="text-sm">Saldo disponible: <strong>{formatCheckoutAmount(walletState.balanceCents??0)}</strong></p>
              {!walletState.enabled && <p role="alert" className="text-red-400 text-sm">
                Monedero no disponible para este socio. Comprueba su membresía y tarjeta en la ficha del socio.
              </p>}
              {(walletState.balanceCents??0)<total && <p role="alert" className="text-red-400 text-sm">
                Créditos insuficientes. Recarga desde la ficha del socio.
              </p>}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" disabled={busy||walletUncertain||!walletState.enabled}
                  checked={walletConfirmed} onChange={e=>setWalletConfirmed(e.target.checked)}/>
                Confirmo el descuento de {formatCheckoutAmount(total)} del Monedero de este socio.
              </label>
            </section>
          ) : walletState && (
            <div className="rounded-xl border border-neon/30 p-3 space-y-3" aria-label="Forma de pago">
              <strong>Forma de pago</strong>
              <div className="flex flex-wrap gap-4 text-sm">
                {(["cash","card","transfer"] as const).map(method => (
                  <label key={method} className="flex items-center gap-2">
                    <input type="radio" name="order-payment-method" value={method}
                      checked={paymentChoice===method} disabled={busy||walletUncertain}
                      onChange={()=>{setPaymentChoice(method);setWalletConfirmed(false);}}/>
                    {method==="cash"?"Efectivo":method==="card"?"Tarjeta / POS":"Transferencia"}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Registra el método utilizado; Tarjeta / POS no realiza un cargo al terminal.</p>
            </div>
          )}
          {walletUncertain && (
            <p role="alert" className="text-red-400 text-sm">
              Operación pendiente de comprobación. No vuelvas a confirmar: consulta el historial.
            </p>
          )}
          <button
            onClick={confirmar}
            disabled={cart.some(invalidMerma) || !cart.length || !walletState || walletStatusError || !paymentChoice || busy || walletUncertain || (walletMode && paymentChoice!=="wallet") || (paymentChoice==="wallet" &&
              (!walletState || walletStatusError || walletUncertain || !walletState.clubEnabled ||
               !walletState.enabled || !walletConfirmed || (walletState.balanceCents??0)<total))}
            className="w-full bg-gradient-neon text-primary-foreground py-3 rounded-xl font-display font-semibold uppercase tracking-[0.2em] text-xs glow-neon disabled:opacity-50"
          >
            {busy ? "Guardando…" : "Confirmar pedido"}
          </button>
        </div>
      </div>
    </SnoopLayout>
  );
}
