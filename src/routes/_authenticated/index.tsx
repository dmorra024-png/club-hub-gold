import { readCashLedger } from "@/lib/cash-ledger";
import { getCashReport } from "@/lib/cash-sessions.functions";
import { cashMovements, cashDaySummary } from "@/lib/cash-sessions";
import { useCashRefresh } from "@/hooks/useCashRefresh";
import { clubDayRange } from "@/lib/cash-summary";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

import { SnoopLayout } from "@/components/SnoopLayout";
import { Link, Navigate } from "@tanstack/react-router";
import { ArrowUpRight, Boxes, CalendarDays, Package, ShoppingBag, UserPlus, Users } from "lucide-react";
import { CashBreakdown, CashTimeline, euro } from "@/components/DashboardCash";
import { dashboardCash, type CashSeries } from "@/lib/dashboard-cash";
import { ClubActivities } from "@/components/ClubActivities";


import { useAuth } from "@/hooks/useAuth";

export const Route = createFileRoute("/_authenticated/")({
  component: Home,
});

function Home() {
  const { access, isAdmin, isSuperAdmin, can, user } = useAuth();
  const [cash, setCash] = useState<{ totalCents: number; series: CashSeries } | null>(null);
  const [cashError, setCashError] = useState(false);
  const [cashScope, setCashScope] = useState("");
  const clubName = access.clubName ?? "—";
  const canSeeCash = can("use_cash") || can("view_reports");

  const [refresh, retryCash] = useCashRefresh();
  const scope = JSON.stringify([
    access.clubId,
    user?.id,
    access.role,
    access.status,
    [...access.permissions].sort(),
  ]);
  useEffect(() => {
    if (!access.clubId || !user?.id || !canSeeCash || isSuperAdmin) {
      setCash(null);
      return;
    }
    let canceled = false;
    let request = 0;
    setCash(null);
    setCashError(false);
    setCashScope(scope);
    async function loadCash() {
      const version = ++request;
      try {
        // Use the same authorized accounting ledger as Caja: wallet topups are
        // income, wallet credit spends are NOT new cash receipts.
        let totalCents: number, series: CashSeries;
        if(can("use_cash")){
          const report=await getCashReport({data:{day:null}});
          if(!report||!Array.isArray(report.movements)||!Array.isArray(report.sessions))
            throw Error("Informe de caja no válido");
          totalCents=cashDaySummary(report.movements,report.sessions,report.start,report.end).totalCents;
          series = dashboardCash(report.movements, report.start, report.end, totalCents);
        }else{
          // Preserve the previous view_reports-only route where the cash-only
          // server permission is not available.
          const {start,end}=clubDayRange();
          const {orders,fees}=await readCashLedger(
            supabase,
            {clubId:access.clubId!,userId:user!.id,admin:isAdmin},
            start,end,
          );
          const movements = cashMovements(orders, fees, []);
          totalCents = cashDaySummary(movements, [], start, end).totalCents;
          series = dashboardCash(movements, start, end, totalCents);
        }
        if (canceled || version !== request) return;
        setCashError(false);
        setCash({ totalCents, series });
      } catch {
        if (!canceled && version === request) {
          setCashError(true);
          setCash(null);
        }
      }
    }
    void loadCash();
    return () => {
      canceled = true;
    };
  }, [scope, canSeeCash, isAdmin, isSuperAdmin, refresh]);

  if (isSuperAdmin) return <Navigate to="/snoop-admin" />;
  const summary = canSeeCash && cashScope === scope ? cash : null;
  const failed = canSeeCash && cashScope === scope && cashError;
  const showActions = can("manage_members") || can("manage_products");
  const now = new Date();
  const date = now.toLocaleDateString("es-ES", {
    weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Madrid",
  });
  return (
    <SnoopLayout home contentClassName="snoop-approved-home">
      <div className="snoop-approved-welcome">
        <div>
          <h1>Bienvenido, <span>{clubName}</span></h1>
          <time dateTime={now.toISOString()}><CalendarDays size={15} aria-hidden="true" />{date}</time>
        </div>
        {can("manage_members") && <Link className="snoop-new-member" to="/soci/nuovo">
          <UserPlus size={18} aria-hidden="true" /> Nuevo socio
        </Link>}
      </div>
      <div className="snoop-home-finance">
        <section className="snoop-approved-cash" aria-labelledby="snoop-cash-label">
          <div className="snoop-cash-heading">
            <div className="snoop-approved-cash-trend" aria-hidden="true">
              <svg viewBox="0 0 64 64" fill="none" focusable="false">
                <path d="M9 12v43h46" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" opacity=".7"/>
                <path d="m15 43 12-11 9 6 15-19" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="m43 19h8v8" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"/>
                <circle cx="15" cy="43" r="2.5" fill="currentColor"/>
                <circle cx="27" cy="32" r="2.5" fill="currentColor"/>
                <circle cx="36" cy="38" r="2.5" fill="currentColor"/>
              </svg>
            </div>
            <h2 id="snoop-cash-label">{isAdmin ? "Caja de hoy" : "Mi caja de hoy"}</h2>
            {can("use_cash") ? <Link to="/caja">Ver caja <ArrowUpRight size={16} aria-hidden="true" /></Link>
              : can("view_reports") && <Link to="/ajustes/informes">Informes <ArrowUpRight size={16} aria-hidden="true" /></Link>}
          </div>
          <div className="snoop-approved-cash-info">
            <strong aria-live="polite" data-value={!!summary}>
              {summary ? euro(summary.totalCents) : failed ? "No disponible" : canSeeCash ? "—" : "Acceso restringido"}
            </strong>
            {summary && !can("use_cash") && <p>Solo pedidos y cuotas</p>}
          </div>
          {summary && <CashTimeline key={scope + refresh} series={summary.series} />}
          {canSeeCash && !failed && !summary && <p className="premium-empty" role="status">Consultando caja…</p>}
          {failed && <div role="alert" className="premium-empty">
            No se pudo cargar la caja. <button type="button" onClick={retryCash}>Reintentar</button>
          </div>}
        </section>
        {summary && <CashBreakdown series={summary.series} wallet={can("use_cash")} />}
      </div>
      {showActions && <>
        <h2 className="snoop-enterprise-quick-title">Accesos rápidos</h2>
        <nav className="snoop-approved-shortcuts" aria-label="Accesos rápidos">
          {can("manage_members") && <Link to="/soci"><Users /><span>Socios</span><ArrowUpRight /></Link>}
          {can("manage_members") && can("use_cash") && <Link to="/soci/gestisci"><ShoppingBag /><span>Pedidos</span><ArrowUpRight /></Link>}
          {can("manage_products") && <Link to="/productos"><Package /><span>Productos</span><ArrowUpRight /></Link>}
          {can("manage_products") && <Link to="/productos" hash="almacen"><Boxes /><span>Stock</span><ArrowUpRight /></Link>}
        </nav>
      </>}
      <div className="snoop-approved-activity"><ClubActivities/></div>
    </SnoopLayout>
  );
}
