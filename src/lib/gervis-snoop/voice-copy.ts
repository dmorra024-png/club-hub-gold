export type VoiceLanguage = "es" | "it" | "en";
const messages = {
  start: ["Iniciar voz", "Avvia voce", "Start voice"],
  stop: ["Parar", "Ferma", "Stop"],
  interrupt: ["Interrumpir", "Interrompi", "Interrupt"],
  close: ["Cerrar asistente", "Chiudi assistente", "Close assistant"],
  resume: ["Reactivar audio", "Riattiva audio", "Resume audio"],
  details: ["Detalles SNOOP", "Dettagli SNOOP", "SNOOP details"],
  compact: ["Minimizar SNOOP", "Riduci SNOOP", "Minimise SNOOP"],
  language: ["Idioma", "Lingua", "Language"],
  ready: ["Asistente de voz", "Assistente vocale", "Voice assistant"],
  move: [
    "Arrastra para mover, toca para cambiar de vista",
    "Trascina per spostare, tocca per cambiare vista",
    "Drag to move, tap to switch views",
  ],
  webVerified: ["Fuentes verificadas", "Fonti verificate", "Verified sources"],
  webAmbiguous: [
    "Nombre ambiguo. Acláralo.",
    "Nome ambiguo. Precisa la ricerca.",
    "Ambiguous name. Please clarify.",
  ],
  webUnavailable: [
    "Fuentes no disponibles por ahora",
    "Fonti al momento indisponibili",
    "Sources temporarily unavailable",
  ],
  webMissing: ["Sin resultados en la web", "Nessun risultato sul web", "No results on the web"],
  consent: [
    "Acepto el procesamiento de voz y usaré datos ficticios.",
    "Accetto il trattamento della voce e userò dati fittizi.",
    "I consent to voice processing and will use fictional data.",
  ],
  privacy: [
    "Deepgram procesa tu voz. Revisa y confirma cada cambio en pantalla.",
    "Deepgram elabora la tua voce. Verifica e conferma ogni modifica sullo schermo.",
    "Deepgram processes your voice. Review and confirm each change on screen.",
  ],
  speaking: ["Respondiendo", "Sto rispondendo", "Speaking"],
  listening: ["Escuchando", "In ascolto", "Listening"],
  checking: ["Verificando sesión", "Verifico la sessione", "Checking session"],
  thinking: ["Procesando", "Sto elaborando", "Processing"],
  paused: ["Micrófono en pausa", "Microfono in pausa", "Microphone paused"],
  stopped: ["Micrófono apagado", "Microfono spento", "Microphone off"],
  reconnecting: ["Reconectando", "Riconnessione", "Reconnecting"],
  privateAudio: [
    "Diagnóstico de audio privado",
    "Diagnostica audio privata",
    "Private audio diagnostics",
  ],
  refreshAudio: ["Actualizar diagnóstico", "Aggiorna diagnostica audio", "Refresh diagnostics"],
  protected: [
    "Edición manual conservada. Revisa el borrador.",
    "Modifiche manuali mantenute. Rivedi la bozza.",
    "Manual edits preserved. Review the draft.",
  ],
  review: [
    "Revisa y confirma en el formulario.",
    "Verifica e conferma nel modulo.",
    "Review and confirm in the form.",
  ],
  opened: [
    "Sección abierta · Sin guardar",
    "Sezione aperta · Nessun salvataggio",
    "Section opened · Nothing saved",
  ],
  draft: [
    "Borrador actualizado · Sin guardar",
    "Bozza aggiornata · Nessun salvataggio",
    "Draft updated · Nothing saved",
  ],
  select: [
    "Hay varias coincidencias. Elige una.",
    "Più risultati. Selezionane uno.",
    "Multiple matches. Select one.",
  ],
  preview: [
    "Movimiento pendiente de confirmación",
    "Movimento in attesa di conferma",
    "Movement awaiting confirmation",
  ],
  format: [
    "Formato no válido. Repite el dato.",
    "Formato non valido. Ripeti il dato.",
    "Invalid format. Repeat the value.",
  ],
  declined: [
    "Se ha omitido un campo opcional.",
    "Campo facoltativo saltato.",
    "Optional field skipped.",
  ],
  technical: [
    "Consulta no disponible. Reintenta.",
    "Lettura non disponibile. Riprova.",
    "Read unavailable. Try again.",
  ],
  memberCard: [
    "Abre primero la ficha del socio.",
    "Apri prima la scheda socio.",
    "Open a member record first.",
  ],
  PRODUCT_NOT_FOUND: [
    "Producto activo no encontrado.",
    "Prodotto attivo non trovato.",
    "No active product found.",
  ],
  PERMISSION_DENIED: [
    "Sin permiso para esta acción.",
    "Permesso mancante per questa azione.",
    "Permission denied for this action.",
  ],
  FIELD_UNSUPPORTED: [
    "Este campo no admite dictado.",
    "Dettatura non disponibile per questo campo.",
    "Dictation unavailable for this field.",
  ],
  FIELD_READ_ONLY: ["Campo de solo lectura.", "Campo di sola lettura.", "Read-only field."],
  FORM_NOT_APPLIED: [
    "Cambio sin verificar. Revisa el campo.",
    "Modifica non verificata. Controlla il campo.",
    "Change unverified. Check the field.",
  ],
  STOCK_DRAFT_UNAVAILABLE: [
    "Revisa producto, cantidad y stock.",
    "Controlla prodotto, quantità e giacenza.",
    "Check product, amount and stock.",
  ],
  MEMBER_NOT_FOUND: [
    "Socio no encontrado. Revisa el nombre.",
    "Socio non trovato. Controlla il nome.",
    "Member not found. Check the name.",
  ],
  MEMBER_SEARCH_UNAVAILABLE: [
    "Búsqueda de socios no disponible.",
    "Ricerca soci non disponibile.",
    "Member search unavailable.",
  ],
  SURNAME_SPELLING_UNCLEAR: [
    "Deletrea el apellido completo.",
    "Scandisci le lettere del cognome.",
    "Spell the full surname.",
  ],
  EMAIL_CORRECTION_UNCLEAR: [
    "Deletrea el correo completo.",
    "Scandisci l’indirizzo email.",
    "Spell the full email address.",
  ],
  REFERENCE_NOT_FOUND: ["Cuota no encontrada.", "Quota non trovata.", "Membership fee not found."],
  AMBIGUOUS_REFERENCE: [
    "Elige una de las cuotas.",
    "Seleziona una delle quote.",
    "Select one of the fees.",
  ],
  FIELD_DISABLED: [
    "Campo desactivado por el club.",
    "Campo disattivato dal club.",
    "Field disabled by the club.",
  ],
  ACCESS_DISABLED: [
    "El control de acceso está desactivado en el club.",
    "Il controllo accessi è disattivato nel club.",
    "Access control is disabled for this club.",
  ],
  FORM_UNAVAILABLE: [
    "Formulario no disponible. Sin guardar.",
    "Modulo non disponibile. Nulla salvato.",
    "Form unavailable. Nothing saved.",
  ],
  records: ["Registros en Detalles", "Risultati in Dettagli", "Records in Details"],
  empty: ["Sin coincidencias", "Nessun risultato", "No matches"],
  own: ["Tu actividad", "La tua attività", "Your activity"],
  staff: ["Colaborador", "Collaboratore", "Staff member"],
  receipts: ["Cobros", "Incassi", "Receipts"],
  sales: ["Ventas", "Vendite", "Sales"],
  cashOnly: ["Solo efectivo", "Solo contanti", "Cash only"],
  membership_fees: ["Cuotas cobradas", "Quote riscosse", "Membership fees collected"],
  expenses: ["Gastos pagados", "Spese pagate", "Paid expenses"],
  pending_expenses: ["Gastos pendientes", "Spese in sospeso", "Pending expenses"],
  expiring_memberships: ["Vencimientos", "Scadenze", "Cards expiring"],
  renewal_receipts: ["Recibos de renovación", "Ricevute di rinnovo", "Renewal receipts"],
  new_members: ["Nuevos socios", "Nuovi soci", "New members"],
  new_products: ["Nuevos productos", "Nuovi prodotti", "New products"],
  stock_movements: ["Movimientos", "Movimenti", "Stock movements"],
  membership_receipts: ["Cuotas", "Quote", "Membership receipts"],
  completed_orders: ["Pedidos completados", "Ordini completati", "Completed orders"],
  cancelled_orders: ["Pedidos anulados", "Ordini annullati", "Cancelled orders"],
  accessOn: ["Control de acceso activado.", "Controllo entrate attivo.", "Access control enabled."],
  accessOff: [
    "Control de acceso desactivado.",
    "Controllo entrate disattivato.",
    "Access control disabled.",
  ],
  warehouse: ["Almacén", "Magazzino", "Warehouse"],
  units: ["uds.", "pz.", "units"],
  unitUnknown: ["Unidad no verificada", "Unità non verificata", "Unknown unit"],
  walletOff: [
    "Monedero no disponible para este socio.",
    "Portafoglio non disponibile per questo socio.",
    "Wallet unavailable for this member.",
  ],
  income: [
    "Ingresos de la sesión sin fondo inicial",
    "Incassi del turno escluso il fondo iniziale",
    "Session receipts excluding opening cash",
  ],
  verified: ["Resultados verificados", "Risultati verificati", "Verified results"],
  balance: ["Saldo", "Saldo", "Balance"],
  register: ["Caja", "Cassa", "Cash register"],
  total: ["Total", "Totale", "Total"],
  authorized: ["Registros autorizados", "Dati autorizzati", "Authorised records"],
  inventory: ["Total inventario", "Inventario totale", "Total inventory"],
  reviewTitle: ["Confirmar operación", "Conferma operazione", "Confirm operation"],
  reviewFirst: [
    "Revisa los cambios antes de confirmar.",
    "Controlla le modifiche prima di confermare.",
    "Review the changes before confirming.",
  ],
  reviewExpired: [
    "Confirmación caducada. Sin cambios.",
    "Conferma scaduta. Nessuna modifica eseguita.",
    "Confirmation expired. No changes made.",
  ],
  cancelFirst: [
    "Pulsa Cancelar propuesta para descartar el cambio.",
    "Premi Annulla proposta per scartare la modifica.",
    "Press Cancel proposal to discard this change.",
  ],
  confirmed: [
    "Operación completada y verificada por el servidor.",
    "Operazione completata e verificata dal server.",
    "Completed and verified by the server.",
  ],
  cancelled: [
    "Propuesta cancelada. No se realizó la operación.",
    "Proposta annullata. Nessuna operazione eseguita.",
    "Proposal cancelled. No operation performed.",
  ],
  unconfirmed: [
    "Sin confirmación del servidor. Pide otra confirmación.",
    "Il server non registra un completamento. Richiedi una nuova conferma.",
    "No completion recorded. Request a new confirmation.",
  ],
  uncertain: [
    "Resultado incierto. Verifica el estado antes de repetir.",
    "Esito incerto. Verifica lo stato prima di ripetere.",
    "Outcome uncertain. Check the status before retrying.",
  ],
  savedRefresh: [
    "Guardado. Actualiza la pantalla.",
    "Salvato. Aggiorna la schermata.",
    "Saved. Refresh the screen.",
  ],
  check: ["Verificar resultado", "Verifica esito", "Check outcome"],
  confirm: ["Confirmar cambio", "Conferma modifica", "Confirm change"],
  cancel: ["Cancelar propuesta", "Annulla proposta", "Cancel proposal"],
  checkingResult: ["Verificando el estado…", "Verifica dello stato in corso…", "Checking status…"],
  sending: [
    "Confirmación enviada. Espero la respuesta del servidor…",
    "Conferma inviata. Attendo il risultato del server…",
    "Confirmation sent. Waiting for the server…",
  ],
  cancelling: [
    "Cancelando propuesta…",
    "Annullamento della proposta in corso…",
    "Cancelling proposal…",
  ],
  enableControl: [
    "¿Activar el control de acceso del club?",
    "Attivare il controllo entrate del club?",
    "Enable club access control?",
  ],
  disableControl: [
    "¿Desactivar el control de acceso del club?",
    "Disattivare il controllo entrate del club?",
    "Disable club access control?",
  ],
  unavailable: [
    "Operación no disponible. No se ha guardado nada.",
    "Operazione non disponibile. Nulla salvato.",
    "Operation unavailable. Nothing saved.",
  ],
  VOICE_RECEIPT_CONFIRMATION_REQUIRED: [
    "Confirma el cobro antes de añadir créditos.",
    "Conferma l’incasso prima di aggiungere crediti.",
    "Confirm receipt of payment before adding credits.",
  ],
  VOICE_HUMAN_DOCUMENTS_REQUIRED: [
    "Completa documento y firma en el formulario. Sin guardar.",
    "Completa documento e firma nel modulo. Nulla salvato.",
    "Add the document and signature in the form. Nothing saved.",
  ],
  VOICE_AVALADOR_REQUIRED: [
    "Selecciona un socio avalador del club.",
    "Seleziona un socio garante del club.",
    "Select an existing club member as sponsor.",
  ],
  VOICE_DUAL_STOCK_REVIEW_REQUIRED: [
    "Utiliza Almacén o Dispensario. Sin cambios de stock.",
    "Usa Magazzino o Dispensario. Giacenza invariata.",
    "Use Warehouse or Dispensary. Stock unchanged.",
  ],
  VOICE_LOCATION_CONFIRMATION_REQUIRED: [
    "Indica Almacén o Dispensario.",
    "Specifica Magazzino o Dispensario.",
    "Specify Warehouse or Dispensary.",
  ],
  VOICE_LEGACY_PRICE_UNSUPPORTED: [
    "Verifica los precios decimales. Ningún precio cambiado.",
    "Verifica i prezzi decimali. Prezzi invariati.",
    "Check decimal prices. Prices unchanged.",
  ],
  VOICE_REQUIRED_FIELD: [
    "Faltan campos obligatorios del club.",
    "Mancano campi obbligatori del club.",
    "Required club fields missing.",
  ],
  VOICE_STATE_CHANGED: [
    "Los datos han cambiado. Revisa una nueva propuesta.",
    "I dati sono cambiati. Rivedi una nuova proposta.",
    "Data changed. Review a new proposal.",
  ],
  VOICE_REFERENCE_NOT_FOUND: [
    "Registro no disponible en este club.",
    "Dato non disponibile in questo club.",
    "Record unavailable at this club.",
  ],
  VOICE_WALLET_UNAVAILABLE: [
    "Monedero desactivado o socio no autorizado.",
    "Portafoglio disattivato o socio non autorizzato.",
    "Wallet disabled or member unauthorised.",
  ],
  VOICE_CASH_ALREADY_OPEN: [
    "Ya tienes una caja abierta.",
    "Hai già una cassa aperta.",
    "You already have an open cash register.",
  ],
  VOICE_WHOLE_UNITS_REQUIRED: [
    "Este producto requiere unidades enteras.",
    "Questo prodotto richiede unità intere.",
    "This product requires whole units.",
  ],
  VOICE_INSUFFICIENT_STOCK: [
    "La rectificación dejaría existencias negativas.",
    "La rettifica produrrebbe giacenze negative.",
    "The correction would make stock negative.",
  ],
  VOICE_WALLET_CREDITS_USED: [
    "Créditos utilizados. Requiere conciliación administrativa.",
    "Crediti utilizzati. Serve una riconciliazione amministrativa.",
    "Credits spent. Administrative reconciliation required.",
  ],
  VOICE_DUPLICATE_NAME: [
    "Ya existe un registro con ese nombre.",
    "Nome già presente.",
    "This name already exists.",
  ],
  stale: [
    "Pantalla cambiada. Repite el comando.",
    "Schermata cambiata. Ripeti il comando.",
    "Screen changed. Repeat the command.",
  ],
  clubBudget: [
    "Límite de voz del club alcanzado.",
    "Limite vocale del club raggiunto.",
    "Club voice allowance reached.",
  ],
  providerRate: [
    "Servicio de voz ocupado. Inténtalo más tarde.",
    "Servizio vocale occupato. Riprova tra poco.",
    "Voice service busy. Try again later.",
  ],
  providerCredit: [
    "Crédito de voz agotado.",
    "Credito vocale esaurito.",
    "Voice credit exhausted.",
  ],
  providerKey: [
    "Revisa la conexión del servicio de voz.",
    "Controlla la connessione del servizio vocale.",
    "Check the voice service connection.",
  ],
  sessionBusy: [
    "Ya hay una sesión activa.",
    "Una sessione vocale è già attiva.",
    "A voice session is already active.",
  ],
  meter: [
    "No se pudo verificar el consumo.",
    "Consumo vocale non verificabile.",
    "Cannot verify voice usage.",
  ],
  resumeExpired: [
    "Inicia una sesión nueva. El formulario sigue abierto.",
    "Avvia una nuova sessione. Il modulo resta aperto.",
    "Start a new session. Your form stays open.",
  ],
  providerDown: [
    "Servicio de voz no disponible.",
    "Servizio vocale non disponibile.",
    "Voice service unavailable.",
  ],
  offline: ["Conexión interrumpida.", "Connessione interrotta.", "Connection interrupted."],
  localStandby: [
    "Di «Snoop» · micrófono local activo",
    "Di’ «Snoop» · microfono locale attivo",
    "Say “Snoop” · local mic on",
  ],
  sayName: ["Di «Snoop»", "Di’ «Snoop»", "Say “Snoop”"],
  expired: ["Sesión caducada", "Sessione scaduta", "Session expired"],
  unsupported: [
    "Frecuencia de audio no compatible",
    "Frequenza audio non supportata",
    "Unsupported audio sample rate",
  ],
  micEnded: [
    "Acceso al micrófono terminado",
    "Permesso microfono terminato",
    "Microphone access ended",
  ],
  invalidResponse: [
    "Respuesta de voz no válida",
    "Risposta vocale non valida",
    "Invalid voice reply",
  ],
  interrupted: [
    "Acción de voz interrumpida",
    "Azione vocale interrotta",
    "Voice action interrupted",
  ],
  closed: ["Sesión terminada", "Sessione terminata", "Session ended"],
  micUnavailable: [
    "No se pudo iniciar el micrófono. Comprueba los permisos.",
    "Impossibile avviare il microfono. Controlla i permessi.",
    "Cannot start microphone. Check permissions.",
  ],
  processor: [
    "El procesador de audio no responde.",
    "Il processore audio non risponde.",
    "Audio processor unresponsive.",
  ],
  muted: [
    "Micrófono silenciado por el sistema.",
    "Microfono silenziato dal sistema.",
    "Microphone muted by the system.",
  ],
  noFrames: [
    "Micrófono sin señal. Reinícialo.",
    "Microfono senza segnale. Riavvialo.",
    "No microphone signal. Restart it.",
  ],
  overflow: ["Búfer de audio lleno.", "Buffer audio pieno.", "Audio buffer full."],
  invalid: ["Formato de audio no válido.", "Formato audio non valido.", "Invalid audio format."],
  noAudio: ["No se recibió audio.", "Nessun audio ricevuto.", "No audio received."],
  silent: ["Respuesta sin sonido.", "Risposta senza audio.", "No sound in this reply."],
  minutesLeft: ["Voz disponible", "Voce disponibile", "Voice time remaining"],
  pendingCost: [
    "Coste pendiente de tarifa verificada",
    "Costo in attesa di tariffa verificata",
    "Cost awaiting verified pricing",
  ],
  estimate: ["Estimación", "Stima", "Estimate"],
  sources: ["Fuentes", "Fonti", "Sources"],
  noSources: ["Sin fuentes verificadas.", "Nessuna fonte verificata.", "No verified sources."],
  verifiedCategories: ["Categorías verificadas", "Categorie verificate", "Verified categories"],
  you: ["Tú", "Tu", "You"],
  diagnosticPrivacy: [
    "Solo contadores en memoria. Sin audio, texto ni identificadores.",
    "Solo contatori in memoria. Nessun audio, testo o identificativo.",
    "In-memory counters only. No audio, text or identifiers.",
  ],
} as const;

export function voiceCopy(language: VoiceLanguage, key: keyof typeof messages) {
  return messages[key][language === "es" ? 0 : language === "it" ? 1 : 2];
}

export function voiceRejection(language: VoiceLanguage, code: unknown) {
  return typeof code === "string" && code.startsWith("VOICE_") && Object.hasOwn(messages, code)
    ? voiceCopy(language, code as keyof typeof messages)
    : voiceCopy(language, "unavailable");
}

const fieldLabels = {
  dni_number: ["Número de documento", "Numero del documento", "Document number"],
  dni_photo: ["Foto del documento", "Foto del documento", "Document photo"],
  contract: ["Contrato", "Contratto", "Contract"],
  signature: ["Firma", "Firma", "Signature"],
  address: ["Dirección", "Indirizzo", "Address"],
  postal_code: ["Código postal", "Codice postale", "Postal code"],
  plan_name: ["Cuota", "Quota associativa", "Membership fee"],
  avalador: ["Avalador", "Garante", "Sponsor"],
  buy_price: ["Precio de compra", "Prezzo di acquisto", "Purchase price"],
  sell_price: ["Precio de venta", "Prezzo di vendita", "Selling price"],
  stock: ["Existencias", "Giacenza", "Stock"],
  destination: ["Destino", "Destinazione", "Destination"],
  strain: ["Genética", "Genetica", "Cultivar"],
  opening_cash: ["Fondo inicial", "Fondo iniziale", "Opening cash"],
  closing_cash: ["Efectivo contado", "Contanti contati", "Counted cash"],
  amount: ["Importe", "Importo", "Amount"],
  price: ["Precio", "Prezzo", "Price"],
  percentage: ["Porcentaje", "Percentuale", "Percentage"],
  discount_name: ["Descuento", "Sconto", "Discount"],
  name: ["Nombre", "Nome", "Name"],
  category: ["Categoría", "Categoria", "Category"],
  discount: ["Descuento", "Sconto", "Discount"],
  unit_type: ["Unidad", "Unità", "Unit"],
  opened_at: ["Apertura", "Apertura", "Opening"],
  member_name: ["Socio", "Socio", "Member"],
  plan: ["Cuota", "Quota", "Membership fee"],
  amount_cents: ["Importe", "Importo", "Amount"],
  duration_days: ["Duración (días)", "Durata (giorni)", "Duration (days)"],
  method: ["Pago", "Pagamento", "Payment"],
  enabled: ["Control de acceso", "Controllo accessi", "Access control"],
  buy_price_cents: ["Importe adquisición", "Prezzo di acquisto", "Purchase price"],
  sell_price_cents: ["Importe catálogo", "Prezzo di catalogo", "Catalogue price"],
  delta: ["Variación de inventario", "Variazione giacenza", "Stock change"],
  description: ["Descripción", "Descrizione", "Description"],
  archived: ["Archivado", "Archiviato", "Archived"],
  first_name: ["Nombre", "Nome", "First name"],
  last_name: ["Apellidos", "Cognome", "Surname"],
  birth_date: ["Nacimiento", "Data di nascita", "Date of birth"],
  city: ["Ciudad", "Città", "City"],
  phone: ["Teléfono", "Telefono", "Phone"],
  email: ["Email", "Email", "Email"],
  is_smokeable: ["Categoría fumable", "Categoria fumabile", "Smokable category"],
  price_cents: ["Importe", "Importo", "Amount"],
  percentage_basis_points: ["Descuento", "Sconto", "Discount"],
  active: ["Activo", "Attivo", "Active"],
  valid_from: ["Desde", "Dal", "From"],
  valid_until: ["Hasta", "Al", "Until"],
  opening_cash_cents: ["Fondo inicial", "Fondo iniziale", "Opening cash"],
  closing_cash_cents: ["Efectivo contado", "Contanti contati", "Counted cash"],
  notes: ["Notas", "Note", "Notes"],
  cash: ["Efectivo", "Contanti", "Cash"],
  card: ["Tarjeta", "Carta", "Card"],
  transfer: ["Transferencia", "Bonifico", "Transfer"],
  other: ["Otro", "Altro", "Other"],
  yes: ["Sí", "Sì", "Yes"],
  no: ["No", "No", "No"],
} as const;

export function voiceField(language: VoiceLanguage, key: string) {
  if (!Object.hasOwn(fieldLabels, key)) return key;
  return fieldLabels[key as keyof typeof fieldLabels][
    language === "es" ? 0 : language === "it" ? 1 : 2
  ];
}

export function voiceValue(language: VoiceLanguage, key: string, value: unknown) {
  if (typeof value === "number") {
    if (key.endsWith("_cents"))
      return new Intl.NumberFormat(language, { style: "currency", currency: "EUR" }).format(
        value / 100,
      );
    if (key === "percentage_basis_points")
      return new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 2 }).format(
        value / 10000,
      );
  }
  if (key === "method" && typeof value === "string") return voiceField(language, value);
  if (typeof value === "boolean") return voiceField(language, value ? "yes" : "no");
  return String(value ?? "");
}
