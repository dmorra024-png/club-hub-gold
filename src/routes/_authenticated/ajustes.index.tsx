import { createFileRoute } from "@tanstack/react-router";
import { ManagementTile as Tile } from "@/components/ManagementTile";
import { SnoopLayout } from "@/components/SnoopLayout";
import { SlidersHorizontal, ShieldCheck, BarChart3, UserRound, Wallet } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";

export const Route = createFileRoute("/_authenticated/ajustes/")({
  component: AjustesIndex,
});

function AjustesIndex() {
  const { isAdmin, loading, can } = useAuth();
  if (loading) return <SnoopLayout><div className="p-8 text-muted-foreground">Cargando…</div></SnoopLayout>;

  return (
    <SnoopLayout title="Ajustes" subtitle={isAdmin ? "Configuración del club" : "Opciones de tu cuenta y permisos"}>
      <div className="snoop-settings-grid">
        {isAdmin && <>
          <Tile to="/ajustes/personalizaciones" icon={SlidersHorizontal} title="Personalizaciones club" text="Cuotas, Monedero, Socios, Dispositivos, Tema visual y Generales." />
          <Tile to="/ajustes/finanzas" icon={Wallet} title="Finanzas" text="Gastos, proveedores, compras y resumen contable." />
          <Tile to="/ajustes/colaboradores" icon={ShieldCheck} title="Colaboradores" text="Crea cuentas con permisos específicos para tu equipo." />
        </>}
        {can("view_reports") && <Tile to="/ajustes/informes" icon={BarChart3} title="Informes" text="Informes y estadísticas autorizados para tu rol." />}
        <Tile to="/perfil" icon={UserRound} title="Mi perfil" text="Datos de acceso y cambio de contraseña." />
      </div>
    </SnoopLayout>
  );
}
