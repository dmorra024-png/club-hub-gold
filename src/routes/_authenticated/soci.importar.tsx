import { createFileRoute, Link } from "@tanstack/react-router";
import { SnoopLayout } from "@/components/SnoopLayout";
import { useRef, useState, useEffect } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Upload, FileSpreadsheet, Check, Download, ArrowLeft } from "lucide-react";

import { csvRecord } from "@/lib/security/csv";

export const Route = createFileRoute("/_authenticated/soci/importar")({
  component: ImportarSocios,
});

import { useAuth } from "@/hooks/useAuth";
import { excludeExisting, FIELD_OPTIONS, guessMapping, parseMemberFile, previewMembers, type FieldKey, type Mapping, type ParsedFile, type Preview } from "@/lib/member-import";

type Batch = {request_id:string;created_at:string;quantity:number};
type Review = Preview & {club:string;request:string};

function ImportarSocios() {
  const {access, can, accessError} = useAuth();
  const club = access.clubId;
  if (!club || !can("manage_members") || accessError) {
    return <SnoopLayout title="Importar socios"><p role="alert">No se puede importar con esta cuenta.</p></SnoopLayout>;
  }
  return <ClubImport key={club} club={club}/>;
}

function ClubImport({club}:{club:string}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [busy, setBusy] = useState(false);
  const [review,setReview]=useState<Review|null>(null);
  const [result,setResult]=useState<{ok:number;skipped:Preview["skipped"]}|null>(null);
  const [history,setHistory]=useState<Batch[]>([]);
  const [historyError,setHistoryError]=useState(false);
  const [error,setError]=useState("");
  const lock=useRef(false);
  const sequence=useRef(0);

  async function rpc(action:string,request?:string,rows?:unknown) {
    const {data,error}=await (supabase as any).rpc("snoop_member_import",{p_action:action,p_club:club,p_request:request??null,p_rows:rows??null});
    if(error){
      if(error.code==="42501") throw Error("No tienes permiso para esta operación en el club.");
      if(error.code==="23505") throw Error("El lote o un documento ya existe. Vuelve a verificar los datos.");
      if(error.code==="23503"||error.code==="23514") throw Error(action==="undo"?"Hay fichas modificadas o vinculadas. No se ha eliminado ninguna.":"Revisa las fechas, el documento y la edad.");
      throw Error("No se pudo confirmar la operación. Revisa el historial antes de reintentar.");
    }
    return data;
  }

  async function loadHistory(){
    const token=++sequence.current;
    try{
      const data=await rpc("history");
      if(!Array.isArray(data)) throw Error();
      if(token===sequence.current){setHistory(data);setHistoryError(false);}
    }catch{if(token===sequence.current)setHistoryError(true);}
  }
  useEffect(()=>{void loadHistory();return ()=>{sequence.current++;};},[club]);

  async function once(task:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");
    try{await task();}catch(e){setError(e instanceof Error?e.message:"No se pudo completar la operación.");}
    finally{lock.current=false;setBusy(false);}
  }
  function handleFile(file:File){
    return once(async()=>{
      if(file.size>8*1024*1024 || !/\.(xlsx?|csv)$/i.test(file.name)) throw Error("Usa CSV, XLS o XLSX de hasta 8 MB.");
      const parsed=parseMemberFile(await file.arrayBuffer());
      setParsed(parsed);setMapping(Object.fromEntries(parsed.headers.map(h=>[h,guessMapping(h)])));
      setStep(2);
    });
  }
  function onDrop(e:React.DragEvent){
    e.preventDefault();
    const file=e.dataTransfer.files[0];if(file)void handleFile(file);
  }
  function verify(){
    return once(async()=>{
      if(!parsed)return;
      const preview=previewMembers(parsed,mapping);
      const existing=await rpc("check",undefined,preview.accepted.map(r=>r.payload.dni_number));
      if(!Array.isArray(existing)||!existing.every(v=>typeof v==="string")) throw Error("No se pudieron verificar los duplicados.");
      setReview({...excludeExisting(preview,existing),club,request:crypto.randomUUID()});
    });
  }
  function runImport(){
    return once(async()=>{
      if(!review || review.club!==club || !review.accepted.length)return;
      const receipt=await rpc("import",review.request,review.accepted.map(r=>r.payload));
      if(receipt?.request_id!==review.request || receipt.inserted!==review.accepted.length) throw Error("Resultado sin confirmar. Revisa el historial.");
      setResult({ok:receipt.inserted,skipped:review.skipped});setStep(3);
      setParsed(null);setReview(null);
      await loadHistory();
    });
  }
  function undo(batch:Batch){
    if(!window.confirm(`¿Deshacer la importación de ${batch.quantity} socios? Solo se eliminarán las fichas intactas de este lote. Si alguna ha cambiado, se conservará el lote completo.`))return;
    return once(async()=>{
      const receipt=await rpc("undo",batch.request_id);
      if(receipt?.request_id!==batch.request_id||receipt.undone!==batch.quantity)throw Error("Restauración sin confirmar. Comprueba el historial.");
      reset();await loadHistory();toast.success("Importación deshecha.");
    });
  }

  function downloadErrorLog() {
    if (!result) return;
    const lines = ["fila,motivo,datos"];
    for (const s of result.skipped) {
      lines.push(csvRecord([s.row, s.reason, JSON.stringify(s.data)]));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "socios-no-importados.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function reset() {
    setStep(1);
    setParsed(null);
    setMapping({});
    setResult(null);
    setReview(null);setError("");
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <SnoopLayout title="Importar socios" subtitle="Sube un CSV o Excel exportado de tu gestor actual">
      <div className="max-w-4xl">
        <Link
          to="/soci"
          className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-neon mb-6 uppercase tracking-widest"
        >
          <ArrowLeft className="w-3 h-3" /> Volver
        </Link>

        {error && <p role="alert" className="mb-4 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm">{error}</p>}
        {step!==2 && historyError && <p role="alert" className="mb-4 text-sm">No se pudo cargar el historial. <button className="text-neon" onClick={()=>void loadHistory()}>Reintentar</button></p>}
        {step!==2 && history.length>0 && <section aria-label="Últimas importaciones" className="mb-5 space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 className="font-semibold">Últimas importaciones</h2>
          {history.map(b=><div className="flex flex-wrap items-center justify-between gap-3 text-sm" key={b.request_id}>
            <span>{new Date(b.created_at).toLocaleString("es-ES")} · {b.quantity} socios</span>
            <button disabled={busy} className="rounded-lg border border-border px-3 py-2 text-neon" onClick={()=>undo(b)}>Deshacer lote</button>
          </div>)}
        </section>}
        {/* Stepper */}
        <div className="snoop-import-steps flex items-center gap-2 mb-6 text-xs font-medium">
          {["Subir archivo", "Mapear columnas", "Importar"].map((label, i) => {
            const n = (i + 1) as 1 | 2 | 3;
            const active = step === n;
            const done = step > n;
            return (
              <div key={label} aria-current={active ? "step" : undefined} className="flex items-center gap-2">
                <span
                  className={`h-6 w-6 rounded-full flex items-center justify-center border ${
                    active
                      ? "border-neon text-neon glow-neon-soft"
                      : done
                        ? "border-neon/60 bg-neon/20 text-neon"
                        : "border-neon/20 text-muted-foreground"
                  }`}
                >
                  {done ? <Check className="w-3 h-3" /> : n}
                </span>
                <span className={active ? "text-neon" : done ? "text-foreground" : "text-muted-foreground"}>{label}</span>
                {n < 3 && <span className="hidden sm:block w-8 h-px bg-neon/20 mx-1" />}
              </div>
            );
          })}
        </div>

        {step === 1 && (
          <div
            role="button" tabIndex={0} onKeyDown={e=>{if(e.key==="Enter" || e.key===" "){e.preventDefault();inputRef.current?.click();}}}
            onDragOver={(e) => e.preventDefault()}
            onDrop={onDrop}
            className="rounded-2xl border-2 border-dashed border-neon/30 bg-card/40 backdrop-blur p-10 md:p-16 text-center hover:border-neon/60 transition cursor-pointer"
            onClick={() => inputRef.current?.click()}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f); e.target.value="";
              }}
            />
            <div className="w-16 h-16 mx-auto rounded-full border border-neon/40 flex items-center justify-center mb-4">
              <Upload className="w-7 h-7 text-neon" />
            </div>
            <div className="font-display text-xl text-foreground mb-2">Arrastra tu archivo aquí</div>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              Exporta tus socios desde tu gestor actual en formato <strong className="text-foreground">CSV</strong> o{" "}
              <strong className="text-foreground">Excel (.xlsx)</strong> y suelta el archivo aquí.
            </p>
            <div className="mt-4 text-[10px] uppercase tracking-[0.3em] text-neon-dim">o pulsa para seleccionar</div>
          </div>
        )}

        {step === 2 && parsed && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-neon/25 bg-card/60 backdrop-blur p-4 md:p-6">
              <div className="flex items-center gap-3 mb-4">
                <FileSpreadsheet className="w-5 h-5 text-neon" />
                <div className="text-sm">
                  <strong className="text-foreground">{parsed.rows.length}</strong>{" "}
                  <span className="text-muted-foreground">filas detectadas</span>
                </div>
              </div>

              <div className="text-[11px] uppercase tracking-[0.25em] text-neon-dim mb-3">Muestra del archivo</div>
              <div className="overflow-x-auto rounded-lg border border-neon/15">
                <table className="min-w-full text-xs">
                  <thead className="bg-card/80">
                    <tr>
                      {parsed.headers.map((h) => (
                        <th key={h} className="text-left px-3 py-2 border-b border-neon/15 text-neon-dim uppercase tracking-wider whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.rows.slice(0, 5).map((r, i) => (
                      <tr key={i} className="border-b border-neon/10">
                        {parsed.headers.map((h) => (
                          <td key={h} className="px-3 py-2 text-foreground whitespace-nowrap max-w-[200px] truncate">
                            {String(r[h] ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-neon/25 bg-card/60 backdrop-blur p-4 md:p-6">
              <div className="text-[11px] uppercase tracking-[0.25em] text-neon-dim mb-4">Mapear columnas</div>
              <div className="grid md:grid-cols-2 gap-3">
                {parsed.headers.map((h) => (
                  <div key={h} className="flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-xs text-muted-foreground uppercase tracking-widest">Columna</div>
                      <div className="text-sm text-foreground truncate">{h}</div>
                    </div>
                    <select aria-label={`Asignar ${h}`} disabled={busy || !!review}
                      value={mapping[h]}
                      onChange={(e) => setMapping((m) => ({ ...m, [h]: e.target.value as FieldKey }))}
                      className="min-w-0 max-w-[60%] bg-input border border-neon/25 rounded-lg px-3 py-2 text-sm text-foreground focus:border-neon focus:outline-none"
                    >
                      {FIELD_OPTIONS.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              <div className="mt-4 text-[11px] text-muted-foreground">
                Obligatorio: <strong className="text-foreground">Nombre completo</strong> (o Nombre + Apellidos) y{" "}
                <strong className="text-foreground">DNI, nacimiento y vencimiento</strong>. Fechas DD/MM/AAAA o AAAA-MM-DD. Los duplicados, los menores y las cuotas caducadas quedan fuera del lote.
              </div>
            </div>

            {review && <section className="space-y-3 rounded-2xl border border-border bg-card p-4" aria-live="polite">
              <h2 className="font-display text-lg">Revisión del lote</h2>
              <p>{review.accepted.length} listos · {review.skipped.length} excluidos</p>
              <p className="text-sm text-muted-foreground">Se conservarán los vencimientos originales. El acceso queda pendiente de comprobar el documento y la firma. No se cobra ninguna cuota.</p>
              {review.accepted.length>0&&<div className="max-h-60 overflow-auto"><table className="w-full text-left text-sm whitespace-nowrap">
                <thead><tr>{["Fila","Socio","Documento","Nacimiento","Vencimiento"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead>
                <tbody>{review.accepted.map(({row,payload:r})=><tr key={row} className="border-t border-border"><td className="p-2">{row}</td><td className="p-2">{r.first_name} {r.last_name}</td><td className="p-2">{r.dni_number}</td><td className="p-2">{r.birth_date}</td><td className="p-2">{r.expires_at}</td></tr>)}</tbody>
              </table></div>}
              {review.skipped.length>0&&<ul className="max-h-40 overflow-auto text-sm">{review.skipped.map(({row,reason})=><li key={row}>Fila {row} · {reason}</li>)}</ul>}
            </section>}
            <div className="flex flex-wrap justify-between gap-3">
              <button onClick={reset} disabled={busy} className="rounded-lg border border-border px-4 py-2 text-sm">Cancelar</button>
              {review && <button className="px-3 text-sm text-neon" disabled={busy} onClick={()=>setReview(null)}>Editar columnas</button>}
              <button disabled={busy || review?.accepted.length===0} onClick={review?runImport:verify} className="rounded-lg bg-gradient-neon text-primary-foreground px-5 py-3 font-semibold disabled:opacity-50">
                {busy?"Comprobando…":review?`Confirmar e importar (${review.accepted.length})`:"Verificar y previsualizar"}
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="rounded-2xl border border-border bg-card p-5">
            {result ? (
              <div className="space-y-6">
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-neon/40 bg-neon/5 p-5">
                    <div className="text-[10px] uppercase tracking-[0.3em] text-neon-dim">Importados</div>
                    <div className="text-4xl font-display text-neon mt-2">{result.ok}</div>
                  </div>
                  <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-5">
                    <div className="text-[10px] uppercase tracking-[0.3em] text-neon-dim">Saltados</div>
                    <div className="text-4xl font-display text-destructive mt-2">{result.skipped.length}</div>
                  </div>
                </div>

                {result.skipped.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="text-[11px] uppercase tracking-[0.25em] text-neon-dim">Filas no importadas</div>
                      <button
                        onClick={downloadErrorLog}
                        className="flex items-center gap-2 text-xs text-neon hover:underline"
                      >
                        <Download className="w-3 h-3" /> Descargar log CSV
                      </button>
                    </div>
                    <div className="max-h-64 overflow-y-auto rounded-lg border border-neon/15 divide-y divide-neon/10">
                      {result.skipped.slice(0, 50).map((s, i) => (
                        <div key={i} className="px-3 py-2 text-xs flex items-center justify-between gap-3">
                          <span className="text-muted-foreground">Fila {s.row}</span>
                          <span className="text-destructive flex-1 truncate">{s.reason}</span>
                        </div>
                      ))}
                      {result.skipped.length > 50 && (
                        <div className="px-3 py-2 text-[11px] text-muted-foreground text-center">
                          … y {result.skipped.length - 50} más (descarga el log completo)
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex gap-3 justify-end">
                  <button
                    onClick={reset}
                    className="px-4 py-2 rounded-lg border border-neon/25 text-sm text-muted-foreground hover:text-neon hover:border-neon/60"
                  >
                    Importar otro archivo
                  </button>
                  <Link
                    to="/soci/gestisci"
                    className="px-5 py-2 rounded-lg bg-gradient-neon text-primary-foreground font-display uppercase tracking-[0.2em] text-xs glow-neon"
                  >
                    Ver socios
                  </Link>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </SnoopLayout>
  );
}
