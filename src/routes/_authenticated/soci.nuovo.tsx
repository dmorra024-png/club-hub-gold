import { documentNotice, useVoiceDocumentCheck } from "@/hooks/useVoiceDocumentCheck";
import {revealVoiceFields} from "@/lib/voice/reveal";
import { memberCreationKeys, memberCreationPatch } from "@/lib/voice/member-creation-fields";
import { useVoiceToolPort } from "@/hooks/useVoiceToolPort";
import {
  memberConversation,
  memberAwaiting,
  memberQuestion,
  type ConversationState,
} from "@/lib/voice-conversation";
import { AdministrativePaymentDialog } from "@/components/AdministrativePaymentDialog";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SnoopLayout } from "@/components/SnoopLayout";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Camera, Check, Loader2, Mic, ScanLine, Square, X } from "lucide-react";
import {
  CONTRACT_TEXT_ES,
  CONTRACT_VERSION,
  compressImage,
  formatPrice,
  uploadToSnoopDocs,
} from "@/lib/snoop";
import { SignaturePad, type SignaturePadHandle } from "@/components/SignaturePad";
import {
  getAdministrativeAiStatus,
  extractMemberFields,
  extractMemberFieldsFromImages,
  transcribeAudio,
} from "@/lib/voice-agent.functions";
import {
  parseAdministrativeDictation,
  decodeMemberDraft,
  mergeUneditedValues,
  calendarDate,
  isAdult,
  madridToday,
  addCalendarDays,
} from "@/lib/member-administration";
import { useAuth } from "@/hooks/useAuth";
import { useWhisperDictation } from "@/hooks/useWhisperDictation";
import { scopedMemberDraft, voiceDraftSummary } from "@/lib/administrative-voice";
import { defaultFieldConfig, mergeFieldConfig, type FieldConfigMap } from "@/lib/member-fields";
import { scanMemberIdentityWithQwen } from "@/lib/qwen-id.functions";

export const Route = createFileRoute("/_authenticated/soci/nuovo")({
  component: NewSocio,
});

type Plan = {
  id: string;
  name: string;
  duration_days: number;
  price_cents: number;
};

function quickParseMemberTranscript(text: string, plans: Plan[]) {
  const fields = parseAdministrativeDictation(
    text,
    plans.map((p) => p.name),
  );
  return {
    ...fields,
    plan_id: plans.find((p) => p.name === fields.plan_name)?.id,
  };
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  return btoa(bin);
}

function NewSocio() {
  const nav = useNavigate();
  const routeContext = Route.useRouteContext();
  const liveAuth = useAuth();
  const plansRef = useRef<Plan[]>([]);
  const [saving, setSaving] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [registrationError, setRegistrationError] = useState("");
  const failRegistration = (message: string) => {
    setRegistrationError(message);
    toast.error(message);
  };
  const registrationId = useRef(crypto.randomUUID());
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const savingRef = useRef(false);
  const [plans, setPlans] = useState<Plan[]>([]);
  plansRef.current = plans;
  const sigRef = useRef<SignaturePadHandle>(null);

  const [fieldCfg, setFieldCfg] = useState<FieldConfigMap>(defaultFieldConfig());
  type AvaladorMatch = {id:string;member_number:string;first_name:string;last_name:string};
  const [avaladorMode,setAvaladorMode]=useState<"nombre"|"numero">("nombre");
  const [avaladorMatches,setAvaladorMatches]=useState<AvaladorMatch[]>([]);
  const [avaladorResolved,setAvaladorResolved]=useState<AvaladorMatch|null>(null);
  const [avaladorLookupBusy,setAvaladorLookupBusy]=useState(false);
  const [avaladorLookupError,setAvaladorLookupError]=useState("");
  const avaladorLookupGeneration=useRef(0);
  function invalidateAvalador(){
    avaladorLookupGeneration.current+=1;
    setAvaladorResolved(null);setAvaladorMatches([]);setAvaladorLookupError("");
  }
  async function lookupAvalador(){
    const number=form.avalador_member_number.trim();
    const first=form.avalador_first_name.trim();
    const last=form.avalador_last_name.trim();
    if(avaladorMode==="numero"&&!number){setAvaladorLookupError("Introduce el número del socio.");return;}
    if(avaladorMode==="nombre"&&(!first||!last)){setAvaladorLookupError("Introduce nombre y apellidos.");return;}
    const generation=++avaladorLookupGeneration.current;
    setAvaladorLookupBusy(true);setAvaladorLookupError("");setAvaladorMatches([]);setAvaladorResolved(null);
    const club=routeContext.access.clubId;
    if(!club){setAvaladorLookupError("No hay un club asignado.");setAvaladorLookupBusy(false);return;}
    const base=supabase.from("members")
      .select("id,member_number,first_name,last_name")
      .eq("club_id",club);
    const {data,error}=avaladorMode==="numero"
      ? await base.eq("member_number",/^\d{1,7}$/.test(number)?number.padStart(7,"0"):number).limit(1)
      : await base.ilike("first_name",first).ilike("last_name",last).limit(20);
    if(generation!==avaladorLookupGeneration.current)return;
    setAvaladorLookupBusy(false);
    if(error){setAvaladorLookupError("No se pudieron consultar los socios. Inténtalo otra vez.");return;}
    if(!data?.length){setAvaladorLookupError("No hay socios registrados con esos datos en este club.");return;}
    setAvaladorMatches(data as AvaladorMatch[]);
  }
  function confirmAvalador(person:AvaladorMatch){
    setAvaladorResolved(person);
    setAvaladorLookupError("");
  }

  const [form, setForm] = useState({
    first_name: "",
    last_name: "",
    avalador_first_name: "",
    avalador_last_name: "",
    avalador_member_number: "",
    birth_date: "",
    address: "",
    city: "",
    postal_code: "",
    phone: "",
    email: "",
    plan_id: "",
    dni_number: "",
    dni_file: null as File | null,
    dni_preview: "" as string,
    contract_read: false,
  });

  // Voice
  const [lastHeard, setLastHeard] = useState(""),
    [voiceSummary, setVoiceSummary] = useState("");
  const voiceMounted = useRef(true),
    plansReady = useRef(false),
    fieldConfigReady = useRef(false);
  const formRef = useRef(form);
  formRef.current = form;
  const [voiceDocument, setVoiceDocument] = useState(false);
  const checkDocument = voiceDocument && fieldCfg.dni_number.visible && !liveAuth.accessError &&
    liveAuth.can("manage_members") && liveAuth.user?.id === routeContext.user.id &&
    liveAuth.access.clubId === routeContext.access.clubId;
  const documentStatus = useVoiceDocumentCheck(
    checkDocument ? routeContext.user.id : "",
    checkDocument ? routeContext.access.clubId ?? "" : "",
    checkDocument ? form.dni_number : "",
  );
  const voiceInitial = useRef(form);
  const conversation = useRef<ConversationState | null>(null);
  const aiStatus = useServerFn(getAdministrativeAiStatus);
  const transcribe = useServerFn(transcribeAudio);

  const extractFromImages = useServerFn(extractMemberFieldsFromImages);
  const scanQwen = useServerFn(scanMemberIdentityWithQwen);

  // Document scan (OCR of DNI / passport)
  const [scanStatus, setScanStatus] = useState<"idle" | "scanning">("idle");
  const [scanPreviews, setScanPreviews] = useState<string[]>([]);
  const [ocrReviewed, setOcrReviewed] = useState(true);
  const [ocrMessage, setOcrMessage] = useState("");


  useEffect(() => {
    voiceMounted.current = true;
    function applyPendingDraft(available: Plan[]) {
      if (!plansReady.current) return;
      const draft = scopedMemberDraft(window.sessionStorage.getItem("snoop:member-draft"), {
        userId: routeContext.user.id,
        clubId: routeContext.access.clubId ?? "",
      });
      window.sessionStorage.removeItem("snoop:member-draft");
      const planName = draft?.plan_name
        ? parseAdministrativeDictation(
            `cuota ${draft.plan_name}`,
            available.map((p) => p.name),
          ).plan_name
        : "";
      if (draft) {
        const { plan_name, ...patch } = draft;
        setForm((current) =>
          mergeUneditedValues(current, voiceInitial.current, {
            ...patch,
            plan_id: available.find((p) => p.name === planName)?.id ?? current.plan_id,
          }),
        );
        setVoiceSummary(
          voiceDraftSummary(draft) +
            (plan_name && !planName
              ? " · Cuota no identificada de forma única: selecciónala manualmente."
              : ""),
        );
      }
    }
    const onDraft = () => applyPendingDraft(plansRef.current);
    window.addEventListener("snoop:member-draft", onDraft);
    const resetConversation = () => {
      conversation.current = null;
    };
    const onConversation = (event: Event) => {
      const { text, language, respond } = (event as CustomEvent).detail;
      const current = formRef.current;
      const it = language === "it-IT";
      const state = conversation.current ?? memberAwaiting(current);
      if (text === null) {
        conversation.current = state;
        respond({ handled: true, message: memberQuestion(current, it, state.declinedPhone) });
        return;
      }
      const reply = memberConversation(
        state,
        text,
        current,
        plansRef.current.map((p) => p.name),
        it,
      );
      if (!reply.handled) {
        respond(reply);
        return;
      }
      const { plan_name, ...patch } = reply.patch;
      const matchedPlan = plansRef.current.find((p) => p.name === plan_name);
      const changes = { ...patch, ...(matchedPlan ? { plan_id: matchedPlan.id } : {}) };
      setForm((previous) => {
        const next = { ...previous };
        for (const [key, value] of Object.entries(changes)) {
          const k = key as keyof typeof changes;
          if (previous[k] === current[k]) (next as Record<string, unknown>)[key] = value;
        }
        return next;
      });
      conversation.current = reply.state;
      setVoiceSummary(reply.summary ? reply.summary + " · " + reply.message : "");
      respond(reply);
    };
    const onAiForm = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.kind !== "member") return;
      const keys = ["first_name", "last_name", "birth_date", "city", "phone", "email"] as const;
      const current = Object.fromEntries(keys.map((k) => [k, formRef.current[k]]));
      if (detail.patch)
        setForm((previous) => ({
          ...previous,
          ...Object.fromEntries(
            keys
              .filter((k) => typeof detail.patch[k] === "string")
              .map((k) => [k, detail.patch[k]]),
          ),
        }));
      detail.respond?.(current);
    };
    window.addEventListener("snoop:ai-form", onAiForm);
    window.addEventListener("snoop:member-conversation", onConversation);
    window.addEventListener("snoop:conversation-reset", resetConversation);

    const rememberInitial = () => {
      voiceInitial.current = { ...formRef.current };
    };
    window.addEventListener("snoop:microphone-owner", rememberInitial);
    supabase
      .from("membership_plans")
      .select("id,name,duration_days,price_cents")
      .eq("active", true)
      .eq("club_id", routeContext.access.clubId!)
      .order("sort_order")
      .then(({ data }) => {
        if (!voiceMounted.current) return;
        plansReady.current = true;
        const available = data ?? [];
        setPlans(available);
        applyPendingDraft(available);
      });
    (async () => {
      const { getCurrentClubId } = await import("@/lib/club");
      const clubId = await getCurrentClubId();
      if (!clubId) return;
      const { data, error } = await supabase
        .from("club_member_field_config")
        .select("field_key, visible, required")
        .eq("club_id", clubId);
      if (!voiceMounted.current) return;
      if (error || !data) { failRegistration("No se pudieron comprobar los campos del club. Vuelve a cargar antes de inscribir."); return; }
      setFieldCfg(mergeFieldConfig((data as any) ?? []));
      fieldConfigReady.current = true;
    })();
    return () => {
      window.removeEventListener("snoop:member-draft", onDraft);
      window.removeEventListener("snoop:ai-form", onAiForm);
      window.removeEventListener("snoop:member-conversation", onConversation);
      window.removeEventListener("snoop:conversation-reset", resetConversation);
      conversation.current = null;
      voiceMounted.current = false;
      window.removeEventListener("snoop:microphone-owner", rememberInitial);
    };
  }, []);

  useEffect(() => {
    // Ensure the form is empty when opening the page: drop any leftover transcript
    // from a previous socio creation.
    try {
      window.sessionStorage.removeItem("snoop:new-member-transcript");
    } catch {}
    const onStorage = (event: StorageEvent) => {
      if (event.key !== "snoop:new-member-transcript" || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as { text?: string };
        if (parsed.text) applyTranscriptToForm(parsed.text);
      } catch {}
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [plans]);

  function set<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  const selectedPlan = plans.find((p) => p.id === form.plan_id);

  function normalizePlanName(value: string) {
    return value
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/^cuota\s+/, "")
      .trim();
  }

  function findDictatedPlan(planName: string) {
    const wanted = normalizePlanName(planName);
    if (!wanted) return null;
    return (
      plans.find((p) => {
        const name = normalizePlanName(p.name);
        return name === wanted || name.includes(wanted) || wanted.includes(name);
      }) ?? null
    );
  }

  async function applyTranscriptToForm(text: string) {
    if (
      !voiceMounted.current ||
      liveAuth.accessError ||
      !liveAuth.can("manage_members") ||
      liveAuth.user?.id !== routeContext.user.id ||
      liveAuth.access.clubId !== routeContext.access.clubId
    )
      return;
    setLastHeard(text);
    const fields = parseAdministrativeDictation(
      text,
      plansRef.current.map((p) => p.name),
    );
    const { plan_name, ...patch } = fields;
    const matchedPlan = plansRef.current.find((p) => p.name === plan_name);
    setForm((current) =>
      mergeUneditedValues(current, voiceInitial.current, {
        ...patch,
        plan_id: matchedPlan?.id ?? current.plan_id,
      }),
    );
    setVoiceSummary(
      voiceDraftSummary(fields) ||
        "No se identificaron campos. Di el nombre del campo y su valor. Nada guardado.",
    );
    if (!Object.keys(fields).length)
      toast.info("No se han cambiado los datos. Puedes completarlos manualmente.");
  }

  async function handleDniFile(file: File) {
    try {
      const blob = await compressImage(file, 1600, 0.85);
      set("dni_file", new File([blob], "dni.jpg", { type: "image/jpeg" }));
      const reader = new FileReader();
      reader.onload = () => set("dni_preview", reader.result as string);
      reader.readAsDataURL(blob);
    } catch (e: any) {
      toast.error("Error procesando la imagen: " + e.message);
    }
  }

  // --- Document OCR: take up to 2 photos of the DNI / passport and auto-fill fields ---
  async function scanDocuments(files: FileList | File[]) {
    const list = Array.from(files).slice(0, 2);
    if (!list.length) return;
    // Explicit user consent is required because these photos contain sensitive personal data.
    if (!window.confirm("La foto del documento se enviará a Cloudflare Workers AI (Qwen) para extraer los datos. No se enviará a otros proveedores ni se guardará por este escáner. ¿Continuar?")) return;
    const initial = { ...formRef.current };
    setScanStatus("scanning");
    setOcrReviewed(true);
    setOcrMessage("");
    try {
      const compressed: Blob[] = [];
      for (const file of list) compressed.push(await compressImage(file, 1200, 0.72));
      const previews = await Promise.all(compressed.map(blob => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("No se pudo abrir la foto"));
        reader.readAsDataURL(blob);
      })));
      const images = await Promise.all(compressed.map(async blob => ({
        base64: await blobToBase64(blob), mimeType: "image/jpeg" as const
      })));
      const { fields } = await scanQwen({ data: { consent: true, images } });
      setScanPreviews(previews);
      setForm(current => mergeUneditedValues(current, initial, {
        first_name: fields.first_name || current.first_name,
        last_name: fields.last_name || current.last_name,
        birth_date: fields.birth_date || current.birth_date,
        dni_number: fields.dni_number || current.dni_number,
        address: fields.address || current.address,
        city: fields.city || current.city,
        postal_code: fields.postal_code || current.postal_code
      }));
      setOcrReviewed(false);
      setOcrMessage("La IA ha leído el documento. Comprueba los datos antes de guardar.");
      const first = compressed[0];
      set("dni_file", new File([first], "dni.jpg", { type: "image/jpeg" }));
      set("dni_preview", previews[0]);
      toast.success("Datos leídos. Comprueba los campos.");
    } catch (error: any) {
      setOcrMessage("La foto no se ha podido procesar. No se han cambiado los datos.");
      toast.error(error?.message || "No se pudo leer el documento");
    } finally {
      setScanStatus("idle");
    }
  }

  const voice = useWhisperDictation({
    scope: `${liveAuth.user?.id}:${liveAuth.access.clubId}:${liveAuth.access.role}:${liveAuth.access.status}:${liveAuth.access.permissions.join(",")}:member-form`,
    language: "es",
    getLanguage: () =>
      (window.localStorage.getItem("snoop:voice-language") || navigator.language).startsWith("it")
        ? "it"
        : "es",
    available: async () => {
      if (liveAuth.accessError || !liveAuth.can("manage_members")) return { available: false };
      return aiStatus();
    },
    transcribe: (data) => transcribe({ data }),
    onTranscript: applyTranscriptToForm,
  });
  const recStatus = voice.phase === "starting" ? "processing" : voice.phase;
  function toggleMic() {
    if (recStatus === "recording") voice.finish();
    else if (recStatus === "idle") {
      voiceInitial.current = { ...formRef.current };
      void voice.start();
    }
  }

  async function submit(confirmedCents?: number) {
    setRegistrationError("");
    if (!fieldConfigReady.current || !plansReady.current) return failRegistration("Esperando las condiciones de inscripción del club.");
    if (documentStatus === "duplicate" || documentStatus === "checking" || documentStatus === "forbidden")
      return failRegistration(documentNotice[documentStatus]);
    if (!ocrReviewed) return failRegistration("Comprueba y confirma los datos del documento antes de guardar.");
    if (savingRef.current || !navigator.onLine)
      return failRegistration("Espera a que termine el envío y comprueba la conexión.");
    if (!form.first_name.trim() || !form.last_name.trim())
      return failRegistration("Falta nombre y apellido");
    const req = (k: keyof FieldConfigMap) => fieldCfg[k].visible && fieldCfg[k].required;
    if (fieldCfg.avalador.visible) {
      const hasValue = avaladorMode==="nombre"
        ? !!(form.avalador_first_name.trim() || form.avalador_last_name.trim())
        : !!form.avalador_member_number.trim();
      if ((req("avalador") || hasValue) && !avaladorResolved)
        return failRegistration("Busca y confirma un socio avalador ya registrado.");
    }
    const vis = (k: keyof FieldConfigMap) => fieldCfg[k].visible;
    if (!form.birth_date) return failRegistration("Falta la fecha de nacimiento");
    if (!calendarDate(form.birth_date) || form.birth_date === "1900-01-01") return failRegistration("Fecha de nacimiento no válida");
    if (!isAdult(form.birth_date)) return failRegistration("El socio debe ser mayor de edad");
    if (req("address") && !form.address.trim()) return failRegistration("Falta la dirección");
    if (req("city") && !form.city.trim()) return failRegistration("Falta la ciudad");
    if (req("postal_code") && !form.postal_code.trim())
      return failRegistration("Falta el código postal");
    if (req("phone") && !form.phone.trim()) return failRegistration("Falta el teléfono");
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return failRegistration("Email no válido");
    if (req("email") && !form.email.trim()) return failRegistration("Falta el email");
    if (req("dni_number") && !form.dni_number.trim()) return failRegistration("Falta el número de DNI");
    if (req("dni_photo") && !form.dni_file) return failRegistration("Falta la foto del DNI");
    if (req("plan") && !form.plan_id) return failRegistration("Selecciona una cuota");
    if (req("signature")) {
      if (!form.contract_read) return failRegistration("Marca que has leído el contrato");
      if (!sigRef.current || sigRef.current.isEmpty()) return failRegistration("Falta la firma del socio");
    }

    const due = selectedPlan?.price_cents ?? 0;
    if (due > 0 && confirmedCents === undefined) {
      setPaymentOpen(true);
      return;
    }
    if (confirmedCents !== undefined && confirmedCents !== due)
      return failRegistration("La cuota ha cambiado. Revisa el importe.");
    savingRef.current = true;
    setSaving(true);
    try {
      const { data: user, error: authError } = await supabase.auth.getUser();
      if (authError || !user.user) throw new Error("Inicia sesión antes de guardar");
      const { getCurrentClubId } = await import("@/lib/club");
      const clubId = await getCurrentClubId();
      if (!clubId || clubId !== liveAuth.access.clubId || !liveAuth.can("manage_members") || liveAuth.accessError)
        throw new Error("No tienes permiso para inscribir en este club.");
      const memberId = registrationId.current;
      const dniPath = `clubs/${clubId}/members/${memberId}/dni.jpg`;
      const sigPath = `clubs/${clubId}/members/${memberId}/signature.png`;

      if (form.dni_file) await uploadToSnoopDocs(form.dni_file, dniPath);
      let sigUploaded = false;
      if (vis("signature") && !sigRef.current?.isEmpty()) {
        const sigBlob = await sigRef.current!.toBlob();
        if (!sigBlob || sigBlob.size === 0) throw new Error("No se pudo guardar la firma. Inténtalo de nuevo antes de crear el socio.");
        await uploadToSnoopDocs(sigBlob, sigPath);
        sigUploaded = true;
      }

      const joined = madridToday();
      const expires = selectedPlan ? addCalendarDays(joined, selectedPlan.duration_days) : joined;

      const { data: savedId, error } = await (supabase as any).rpc(
        "snoop_register_member_with_avalador",
        {
          p_confirmed_cents: form.plan_id ? due : null,
          p_plan_id: form.plan_id || null,
          p_method: paymentMethod,
          p_request: memberId,
          p_member: {
            club_id: clubId,
            id: memberId,
            first_name: form.first_name.trim(),
            last_name: form.last_name.trim(),
            avalador_first_name: "",
            avalador_last_name: "",
            avalador_member_number: fieldCfg.avalador.visible ? (avaladorResolved?.member_number ?? "") : "",
            birth_date: form.birth_date,
            address: form.address.trim() || null,
            city: form.city.trim(),
            postal_code: form.postal_code.trim() || null,
            phone: form.phone.trim(),
            email: form.email.trim() || null,
            dni_number: form.dni_number.trim().toUpperCase(),
            dni_photo_path: form.dni_file ? dniPath : "",
            plan_id: form.plan_id || null,
            joined_at: joined,
            expires_at: expires,
            signature_path: sigUploaded ? sigPath : "",
            contract_signed_at: sigUploaded ? new Date().toISOString() : null,
            contract_version: sigUploaded ? CONTRACT_VERSION : "",
            created_by: user.user?.id ?? null,
          },
        },
      );
      if (error) throw error;
      if (savedId !== memberId)
        throw new Error(
          "No se pudo verificar la inscripción. Consulta su estado antes de reintentar.",
        );

      setPaymentOpen(false);
      registrationId.current = crypto.randomUUID();
      // A newly registered member uses the single App Socio email invitation.
      // No extra QR, duplicate member card or old QR-email is generated here.
      toast.success("Socio creado. Envía su acceso desde «Enviar email App Socio».");
      try {
        window.sessionStorage.removeItem("snoop:new-member-transcript");
      } catch {}
      nav({ to: "/soci/$id", params: { id: memberId } });
      return true;
    } catch (e: any) {
      failRegistration(e?.message || "Error al registrar el socio. No repitas el pago sin comprobar el estado.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  useVoiceToolPort("member.form", {
    documentCheck: () => documentStatus,
    manualChecks:()=>{
      const checks:Record<string,boolean>={}
      if(fieldCfg.avalador.visible&&(fieldCfg.avalador.required||form.avalador_member_number||form.avalador_first_name||form.avalador_last_name)) checks.avalador=!!avaladorResolved
      if(fieldCfg.dni_photo.visible&&fieldCfg.dni_photo.required)checks.dni_photo=!!form.dni_file
      if(fieldCfg.signature.visible&&fieldCfg.signature.required){
        checks.contract=!!form.contract_read
        checks.signature=!!sigRef.current&&!sigRef.current.isEmpty()
      }
      return checks
    },
    reveal:(keys)=>{
      revealVoiceFields(keys)
      if(keys.some(k=>k.startsWith("avalador_"))&&!avaladorResolved&&!avaladorLookupBusy&&
         (avaladorMode==="numero"?form.avalador_member_number.trim():form.avalador_first_name.trim()&&form.avalador_last_name.trim())){
        void lookupAvalador()
      }
    },
    ready: () => plansReady.current && fieldConfigReady.current,
    fieldCapabilities: () => Object.fromEntries(memberCreationKeys.map(key => {
      const configuration = key === "first_name" || key === "last_name"
        ? { visible: true, required: true }
        : fieldCfg[key.startsWith("avalador_") ? "avalador" : key === "plan_name" ? "plan" : key as keyof typeof fieldCfg];
      const visible = configuration.visible;
      return [key,{
        visible, editable:visible && !(key.startsWith("avalador_") && avaladorResolved),
        required:configuration.required,
        type:key === "email" ? "email" : key === "phone" ? "phone" :
          key === "birth_date" ? "date" : key === "dni_number" ? "identifier" :
          key === "plan_name" ? "choice" : "text",
      }];
    })),
    snapshot: () => Object.fromEntries(memberCreationKeys.map(key => [key,
      key === "plan_name" ? plansRef.current.find(plan => plan.id === formRef.current.plan_id)?.name ?? "" : formRef.current[key],
    ])),
    patch: (patch) => {
      // Resolve the entire proposed patch before mutating the member registration form.
      // Voice may fill sponsor lookup fields, but only the existing manual selection confirms a sponsor.
      const visible = memberCreationKeys.filter(key =>
        key === "first_name" || key === "last_name" || fieldCfg[key.startsWith("avalador_") ? "avalador" : key === "plan_name" ? "plan" : key as keyof typeof fieldCfg].visible);
      const values = memberCreationPatch(patch, plansRef.current, visible);
      if(Object.keys(patch).some(k=>k.startsWith("avalador_"))){
        if(avaladorResolved) throw Error("SNOOP_FORM_FIELD_READ_ONLY");
        invalidateAvalador();
        setAvaladorMode(patch.avalador_member_number!==undefined?"numero":"nombre");
      }
      if (values.dni_number) setVoiceDocument(true);
      setForm(previous => ({...previous, ...values}));
    },
  });
  return (
    <SnoopLayout title="Nuevo socio" subtitle="Dicta los datos o rellénalos a mano">
      <AdministrativePaymentDialog
        key={`${paymentOpen}:${form.plan_id}:${paymentMethod}`}
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        title="Confirmar inscripción"
        totalCents={selectedPlan?.price_cents ?? 0}
        method={paymentMethod}
        busy={saving}
        error={registrationError}
        onConfirm={() => submit(selectedPlan?.price_cents ?? 0)}
      />
      {registrationError && (
        <section role="alert" aria-live="assertive" className="max-w-3xl mb-5 rounded-lg border border-destructive/60 bg-destructive/10 p-4 text-sm text-destructive break-words" style={{ overflowWrap: "anywhere" }}>
          <strong>Error al registrar el socio</strong>
          <p className="mt-1">{registrationError}</p>
        </section>
      )}
      {(voiceSummary || voice.error) && (
        <section
          className="max-w-3xl mb-6 rounded-lg border border-neon/30 p-3"
          aria-label="Resumen del dictado"
        >
          <p role={voice.error ? "alert" : "status"}>{voice.error || voiceSummary}</p>
          <p className="text-sm mt-2">
            Audio a Cloudflare Whisper; campos interpretados localmente. Revisa el formulario y
            pulsa Crear socio para guardar.
          </p>
        </section>
      )}

      {(recStatus === "recording" || recStatus === "processing") && (
        <button
          type="button"
          className="mb-4 text-sm underline text-neon"
          onClick={() => voice.cancel()}
        >
          Cancelar dictado
        </button>
      )}

      {/* Document scan (OCR): take 1-2 photos of the DNI, fields auto-fill */}
      <div className="max-w-3xl mb-6 rounded-2xl border border-neon/30 bg-card/70 backdrop-blur p-4">
        <div className="flex items-center gap-4">
          <div className="h-14 w-14 shrink-0 rounded-full flex items-center justify-center bg-gradient-neon text-primary-foreground glow-neon">
            {scanStatus === "scanning" ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <ScanLine className="w-6 h-6" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.3em] text-neon-dim">
              Escanear documento
            </div>
            <p className="text-sm text-muted-foreground">
              Haz 1 o 2 fotos del DNI (frente y reverso) y se rellenarán los campos automáticamente.
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className={`cursor-pointer min-h-12 rounded-xl border border-neon/40 text-neon hover:bg-neon/10 flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold ${scanStatus === "scanning" ? "opacity-50 pointer-events-none" : ""}`}>
            <Camera className="w-5 h-5" />
            {scanStatus === "scanning" ? "Leyendo..." : "Sacar foto"}
            <input type="file" accept="image/*" capture="environment" className="sr-only"
              disabled={scanStatus === "scanning"}
              onChange={(e) => { if (e.target.files?.length) void scanDocuments(e.target.files); e.target.value = ""; }} />
          </label>
          <label className={`cursor-pointer min-h-12 rounded-xl border border-neon/40 text-neon hover:bg-neon/10 flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold ${scanStatus === "scanning" ? "opacity-50 pointer-events-none" : ""}`}>
            <ScanLine className="w-5 h-5" />
            {scanStatus === "scanning" ? "Leyendo..." : "Añadir foto de galería"}
            <input type="file" accept="image/*" multiple className="sr-only"
              disabled={scanStatus === "scanning"}
              onChange={(e) => { if (e.target.files?.length) void scanDocuments(e.target.files); e.target.value = ""; }} />
          </label>
        </div>

        {ocrMessage && (
          <div className="mt-3 text-sm space-y-2" aria-live="polite">
            <p className="text-muted-foreground">{ocrMessage}</p>
            {!ocrReviewed && (
              <label className="flex gap-2 items-start cursor-pointer">
                <input type="checkbox" checked={ocrReviewed} onChange={(e) => setOcrReviewed(e.target.checked)} className="mt-1" />
                <span>He comprobado los datos con el documento original.</span>
              </label>
            )}
          </div>
        )}
        {scanPreviews.length > 0 && (
          <div className="mt-3 flex gap-2">
            {scanPreviews.map((src, i) => (
              <div key={i} className="relative">
                <img
                  src={src}
                  alt={`documento ${i + 1}`}
                  className="h-20 rounded-md border border-neon/30 object-cover"
                />
                <button
                  type="button"
                  onClick={() => setScanPreviews((p) => p.filter((_, j) => j !== i))}
                  className="absolute -top-1.5 -right-1.5 bg-card border border-neon/40 rounded-full p-0.5 text-neon-dim hover:text-neon"
                  aria-label="Quitar"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div
        data-snoop-member-form
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return;
          const fields = Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>("input[data-quick-entry]:enabled"));
          const current = fields.indexOf(event.target);
          if (current < 0 || !fields[current + 1]) return;
          event.preventDefault();
          fields[current + 1].focus();
        }}
        className="bg-card/60 border border-neon/20 rounded-2xl p-6 md:p-8 max-w-3xl backdrop-blur space-y-8"
      >
        {/* Datos personales */}
        <section>
          <h3 className="text-[11px] uppercase tracking-[0.3em] text-neon mb-4">Datos del socio</h3>
          <div className="grid md:grid-cols-2 gap-4">
            <Inp label="Nombre *" field="first_name" value={form.first_name} onChange={(v) => set("first_name", v)} />
            <Inp label="Apellidos *" field="last_name" value={form.last_name} onChange={(v) => set("last_name", v)} />
            {fieldCfg.birth_date.visible && (
              <Inp
                label={`Fecha de nacimiento${fieldCfg.birth_date.required ? " *" : ""}`}
                type="date"
                field="birth_date" value={form.birth_date}
                onChange={(v) => set("birth_date", v)}
              />
            )}
            {fieldCfg.dni_number.visible && (
              <Inp
                label={`Número de DNI / NIE${fieldCfg.dni_number.required ? " *" : ""}`}
                field="dni_number" value={form.dni_number}
                onChange={(v) => set("dni_number", v.toUpperCase())}
                placeholder="12345678A"
              />
            )}
            {documentStatus && (
              <p role={documentStatus === "duplicate" || documentStatus === "forbidden" ? "alert" : "status"}
                data-voice-document={documentStatus}
                className={"col-span-full text-sm " + (documentStatus === "duplicate" || documentStatus === "forbidden" ? "text-destructive" : "text-muted-foreground")}>
                {documentNotice[documentStatus]}
              </p>
            )}
            {fieldCfg.address.visible && (
              <Inp
                label={`Dirección${fieldCfg.address.required ? " *" : ""}`}
                field="address" value={form.address}
                onChange={(v) => set("address", v)}
              />
            )}
            {fieldCfg.city.visible && (
              <Inp
                label={`Ciudad${fieldCfg.city.required ? " *" : ""}`}
                field="city" value={form.city}
                onChange={(v) => set("city", v)}
              />
            )}
            {fieldCfg.postal_code.visible && (
              <Inp
                label={`Código postal${fieldCfg.postal_code.required ? " *" : ""}`}
                field="postal_code" value={form.postal_code}
                onChange={(v) => set("postal_code", v)}
              />
            )}
            {fieldCfg.phone.visible && (
              <Inp
                label={`Teléfono${fieldCfg.phone.required ? " *" : ""}`}
                type="tel"
                field="phone" value={form.phone}
                onChange={(v) => set("phone", v)}
              />
            )}
            {fieldCfg.email.visible && (
              <Inp
                label={`Email${fieldCfg.email.required ? " *" : ""}`}
                type="email"
                field="email" value={form.email}
                onChange={(v) => set("email", v)}
                placeholder="socio@email.com"
              />
            )}
          </div>
          {fieldCfg.avalador.visible && (
            <div className="mt-5 rounded-2xl border border-neon/25 bg-input/25 p-4 space-y-3">
              <h4 className="font-display text-sm text-neon">Socio avalador{fieldCfg.avalador.required ? " *" : " (opcional)"}</h4>
              <p className="text-xs text-muted-foreground">Nombre y apellidos del socio que avala la inscripción.</p>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Identificar socio avalador">
                <button type="button" aria-pressed={avaladorMode==="nombre"} onClick={()=>{invalidateAvalador();setAvaladorMode("nombre");}}
                  className={"min-h-11 rounded-xl border px-3 text-xs "+(avaladorMode==="nombre"?"border-neon bg-neon/10 text-neon":"border-border text-foreground")}>Nombre y apellidos</button>
                <button type="button" aria-pressed={avaladorMode==="numero"} onClick={()=>{invalidateAvalador();setAvaladorMode("numero");}}
                  className={"min-h-11 rounded-xl border px-3 text-xs "+(avaladorMode==="numero"?"border-neon bg-neon/10 text-neon":"border-border text-foreground")}>Número socio</button>
              </div>
              {avaladorMode==="nombre" ? (
                <div className="grid md:grid-cols-2 gap-3">
                  <Inp label={"Nombre avalador" + (fieldCfg.avalador.required ? " *" : "")}
                    field="avalador_first_name" value={form.avalador_first_name}
                    onChange={(v)=>{invalidateAvalador();set("avalador_first_name",v);}} />
                  <Inp label={"Apellidos avalador" + (fieldCfg.avalador.required ? " *" : "")}
                    field="avalador_last_name" value={form.avalador_last_name}
                    onChange={(v)=>{invalidateAvalador();set("avalador_last_name",v);}} />
                </div>
              ):(
                <label className="block text-xs text-muted-foreground">Número del socio avalador{fieldCfg.avalador.required?" *":""}
                  <input type="text" inputMode="text" autoComplete="off" data-voice-field="avalador_member_number" value={form.avalador_member_number}
                    onChange={(e)=>{invalidateAvalador();set("avalador_member_number",e.target.value);}}
                    placeholder="Número de socio" className="mt-1 w-full rounded-xl border border-neon/30 bg-input px-3 py-3 text-foreground" />
                </label>
              )}
              <button type="button" onClick={()=>void lookupAvalador()} disabled={avaladorLookupBusy || (avaladorMode==="nombre" ? !form.avalador_first_name.trim() || !form.avalador_last_name.trim() : !form.avalador_member_number.trim())}
                className="min-h-11 rounded-xl border border-neon/45 px-5 text-sm text-neon disabled:opacity-40">
                {avaladorLookupBusy?"Buscando…":"Buscar socio existente"}
              </button>
              {avaladorMatches.length>0&&<div className="space-y-2" role="group" aria-label="Socios encontrados">
                <p className="text-xs text-muted-foreground">Selecciona y confirma el socio correcto:</p>
                {avaladorMatches.map((person)=>(
                  <button type="button" key={person.id} onClick={()=>confirmAvalador(person)}
                    aria-pressed={avaladorResolved?.id===person.id}
                    className={"flex min-h-12 w-full touch-manipulation items-center justify-between rounded-xl border px-3 py-2 text-left text-sm "+(avaladorResolved?.id===person.id?"border-neon bg-neon/15 text-neon":"border-border text-foreground")}>
                    <span>{person.first_name} {person.last_name}</span>
                    <span className="text-xs">Nº {person.member_number}{avaladorResolved?.id===person.id?" · Confirmado":""}</span>
                  </button>
                ))}
              </div>}
              {avaladorResolved&&<p role="status" className="rounded-xl border border-neon/35 bg-neon/10 p-3 text-sm">
                Socio avalador confirmado: <b>{avaladorResolved.first_name} {avaladorResolved.last_name}</b> · Nº {avaladorResolved.member_number}
              </p>}
              {avaladorLookupError&&<p role="alert" className="text-xs text-destructive">{avaladorLookupError}</p>}
            </div>
          )}
        </section>

        {/* Plan */}
        {fieldCfg.plan.visible && (
          <section>
            <h3 className="text-[11px] uppercase tracking-[0.3em] text-neon mb-4">
              Cuota{fieldCfg.plan.required ? " *" : ""}
            </h3>
            <div className="grid sm:grid-cols-3 gap-3">
              {plans.length === 0 && (
                <div className="text-muted-foreground text-sm col-span-3">
                  No hay cuotas. Pide al admin que las cree.
                </div>
              )}
              {plans.map((p) => {
                const active = form.plan_id === p.id;
                return (
                  <button
                    key={p.id}
                      data-voice-field={active?"plan_name":undefined}
                    type="button"
                    onClick={() => set("plan_id", p.id)}
                    aria-pressed={active}
                    className={`text-left rounded-xl p-4 border transition ${active ? "border-neon bg-neon/10 glow-neon-soft" : "border-border bg-input hover:border-neon/50"}`}
                  >
                    <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                      {p.duration_days} días
                    </div>
                    <div className="font-display text-base mt-1">{p.name}</div>
                    <div
                      className={`mt-2 font-display text-xl ${active ? "text-neon" : "text-foreground"}`}
                    >
                      {formatPrice(p.price_cents)}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* DNI photo */}
        {fieldCfg.dni_photo.visible && (
          <section>
            <h3 className="text-[11px] uppercase tracking-[0.3em] text-neon mb-4">
              Foto del DNI (frontal){fieldCfg.dni_photo.required ? " *" : ""}
            </h3>
            {form.dni_preview ? (
              <div className="relative inline-block">
                <img
                  src={form.dni_preview}
                  alt="DNI"
                  className="max-w-full max-h-64 rounded-lg border border-neon/30"
                />
                <label className="absolute bottom-2 right-2 cursor-pointer bg-card/90 border border-neon/40 text-neon text-[10px] uppercase tracking-widest px-3 py-1.5 rounded-md">
                  Cambiar
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && handleDniFile(e.target.files[0])}
                  />
                </label>
              </div>
            ) : (
              <label className="flex flex-col items-center justify-center gap-2 h-44 rounded-lg border-2 border-dashed border-neon/30 hover:border-neon/60 hover:bg-neon/5 transition cursor-pointer">
                <Camera className="w-8 h-8 text-neon" />
                <div className="text-sm text-foreground font-display">
                  Tomar foto / Subir imagen
                </div>
                <div className="text-[10px] text-muted-foreground uppercase tracking-widest">
                  Se comprimirá automáticamente
                </div>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && handleDniFile(e.target.files[0])}
                />
              </label>
            )}
          </section>
        )}

        {/* Contrato + firma (único paso separado) */}
        {fieldCfg.signature.visible && (
          <section className="border-t border-border pt-6">
            <h3 className="text-[11px] uppercase tracking-[0.3em] text-neon mb-4">
              Contrato y firma — versión {CONTRACT_VERSION}
            </h3>
            <div
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.scrollTop + el.clientHeight >= el.scrollHeight - 10)
                  set("contract_read", true);
              }}
              className="bg-input border border-border rounded-lg p-5 h-56 overflow-y-auto text-sm leading-relaxed whitespace-pre-wrap text-foreground/90"
            >
              {CONTRACT_TEXT_ES}
            </div>
            <label className="flex items-start gap-3 text-sm mt-3">
              <input
                type="checkbox"
                checked={form.contract_read}
                onChange={(e) => set("contract_read", e.target.checked)}
                className="mt-1 accent-[oklch(0.86_0.28_145)]"
              />
              <span>
                He leído y acepto íntegramente las normas, el contrato y la política de protección
                de datos.
              </span>
            </label>
            <div className="mt-4">
              <div className="text-[10px] uppercase tracking-[0.3em] text-neon-dim mb-2">
                Firma del socio
              </div>
              <SignaturePad ref={sigRef} height={220} />
            </div>
          </section>
        )}

        {registrationError && (
          <p role="status" aria-live="polite" className="rounded-lg border border-destructive/60 bg-destructive/10 p-3 text-sm text-destructive" style={{ overflowWrap: "anywhere" }}>
            {registrationError}
          </p>
        )}
        <div className="flex flex-col sm:flex-row gap-3 sm:items-end justify-end pt-4 border-t border-border">
          <label className="block text-xs text-neon">
            Método de pago de la cuota
            <select
              aria-label="Método de pago de la cuota"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full bg-input border border-border p-2"
            >
              <option value="cash">Efectivo</option>
              <option value="card">Tarjeta</option>
              <option value="transfer">Transferencia</option>
              <option value="other">Otro</option>
            </select>
          </label>
          <button
            type="button"
            disabled={saving || recStatus === "processing" || scanStatus === "scanning"}
            onClick={() => submit()}
            className="flex items-center gap-2 px-6 py-3 rounded-lg bg-gradient-neon text-primary-foreground font-display font-semibold uppercase tracking-[0.2em] text-xs glow-neon disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            {saving ? "Guardando..." : "Crear socio"}
          </button>
        </div>
      </div>
    </SnoopLayout>
  );
}

function Inp({
  field,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  className = "",
}: {
  field?:string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-[10px] uppercase tracking-[0.3em] text-neon-dim mb-1.5">
        {label}
      </span>
      <input
        data-quick-entry
        data-voice-field={field}
        enterKeyHint="next"
        autoComplete="off"
        autoCapitalize={type === "email" ? "none" : "words"}
        aria-required={label.endsWith("*")}
        aria-invalid={type === "date" && value ? !isAdult(value) : undefined}
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full bg-input border border-border rounded-md px-3 py-2.5 text-sm focus:border-neon focus:ring-2 focus:ring-neon/20 outline-none transition"
      />
      {type === "date" && value && !isAdult(value) && (
        <span role="alert" className="mt-1 block text-sm text-destructive">Verifica el documento. Se requiere una fecha válida y 18 años cumplidos.</span>
      )}
    </label>
  );
}
