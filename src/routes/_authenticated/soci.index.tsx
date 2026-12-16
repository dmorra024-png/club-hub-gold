import { createFileRoute } from "@tanstack/react-router";
import { ManagementTile as Tile } from "@/components/ManagementTile";
import { SnoopLayout } from "@/components/SnoopLayout";
import { UserPlus, Users, Upload } from "lucide-react";

export const Route = createFileRoute("/_authenticated/soci/")({
  component: SociMenu,
});

function SociMenu() {
  return (
    <SnoopLayout title="Socios" subtitle="Crea un socio nuevo o gestiona los existentes">
      <div className="snoop-settings-grid">
        <Tile to="/soci/nuovo" icon={UserPlus} title="Crear socio" text="Registra un nuevo socio con datos, foto del DNI y firma." />
        <Tile to="/soci/gestisci" icon={Users} title="Gestionar socios" text="Busca un socio, renueva, edita o haz un pedido." />
        <Tile to="/soci/importar" icon={Upload} title="Importar socios" text="Sube un CSV o Excel de tu gestor actual y mapea las columnas." />
      </div>
    </SnoopLayout>
  );
}
