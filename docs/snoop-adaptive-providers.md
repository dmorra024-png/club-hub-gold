# SNOOP · Fornitori della modalità adattiva

Verifica documentale del 17 dicembre 2026. Nessuna inferenza a pagamento. L'accesso dei singoli account, i limiti concordati e la fattura restano da verificare. Prima dell'attivazione servono l'autorizzazione del titolare e le verifiche economiche, contrattuali e di trattamento dati del club.

| Percorso | Modello e tariffa in USD | Vincolo applicativo |
| --- | --- | --- |
| Trascrizione remota | [Whisper Large V3 Turbo](https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/) a 0,000513 al minuto | Binding esistente SNOOP_AI, WAV mono 16 kHz PCM16 di 0,2–15 secondi. Nessun caricamento di documenti o cataloghi. |
| Ordinario e ragionato | [gpt-6-luna](https://developers.openai.com/api/docs/models/gpt-6-luna) a 0,10 in ingresso e 0,50 in uscita per milione di token | [Responses](https://developers.openai.com/api/reference/resources/responses/methods/create), massimo 256 o 640 token generati, ragionamento incluso. |
| Specializzato | [gpt-6.1-terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra) a 1 e 5 per milione | Massimo 1.000 token generati, escluso in modalità S. |
| Alternativa esplicita | [mistral-small-2603](https://docs.mistral.ai/models/mistral-small-4-0-26-03) a 0,15 e 0,60 per milione | [Chat Completions](https://docs.mistral.ai/api/endpoint/chat), ragionamento disattivato. Stessi massimali di uscita. |

Solo un modello per richiesta. Nessun cambio automatico di fornitore dopo un errore. OpenAI usa la [regione UE](https://developers.openai.com/api/docs/guides/data-residency), piano standard, maggiorazione regionale del 10%, `store=false` e [cache esplicita senza punti di scrittura](https://developers.openai.com/api/docs/guides/prompt-caching). Per prudenza la prenotazione valorizza tutto l'input al 125%. La stima a consuntivo usa i contatori separati di cache e i token di uscita comprensivi del ragionamento. Cloudflare fornisce la trascrizione senza costo finale certificato per singola chiamata. Il registro conserva l'intero importo prudenziale.

## Configurazione riservata al server

I consensi esistenti restano obbligatori. Controllare anche gli effetti di eventuali cambiamenti di questi consensi sui percorsi precedenti. Per la voce remota servono `AI_EXTERNAL_PROCESSING_ENABLED` e `AI_VOICE_PROCESSING_ENABLED` attivi con il binding autorizzato. Per il testo esterno servono `AI_EXTERNAL_PROCESSING_ENABLED` e `AI_PERSONAL_DATA_PROCESSING_ENABLED` attivi e un profilo che consenta il testo. Conservare solo la chiave del fornitore attivo, `SNOOP_OPENAI_EU_KEY` per un progetto UE oppure `SNOOP_MISTRAL_KEY`. Mai nel bundle del browser.

Il segreto `SNOOP_AI_TARIFF` è un oggetto JSON rigoroso senza valori impliciti. Lasciarlo assente per bloccare i due adattatori. Richiede anche l'abilitazione del club, i limiti generali di infrastruttura e il registro mensile.

| Campo | Valore da verificare prima di abilitarlo |
| --- | --- |
| revision, expiresAt | Stringa `2026-12-17` e scadenza UTC ISO con Z entro 31 giorni. Riesaminare il listino prima di ogni rinnovo. |
| usdPerEurFloorPpm | Minimo garantito di USD per EUR moltiplicato per un milione. |
| spreadBps, taxBps | Spread massimo e imposta non recuperabile in punti base. |
| overheadMicros, minimumMicros | Massimo costo aggiuntivo della singola chiamata e minimo fatturato, già comprensivi di oneri, in microeuro. Distinti dai costi generali del turno. |
| stt | `null` oppure oggetto con `minimumMs` e `quantumMs` contrattuali. Il listino al minuto da solo non certifica minimo e arrotondamento. |
| llm | `null` oppure oggetto con `provider` uguale a `openai-eu` o `mistral` e `framingTokens` come massimo documentato per i token aggiuntivi oltre il numero di byte UTF-8 inviati. |

La richiesta testuale non può superare 24.576 byte. Un'ipotesi sui token medi non costituisce un massimo garantito. Se mancano limiti verificabili su fatturazione, token aggiunti, cambio o costi fissi, lasciare il servizio interessato disabilitato. Un annullamento prima dell'invio azzera la prenotazione della chiamata. Un esito incerto dopo l'invio la mantiene intera. Il vincolo complessivo richiede verifica della fattura e massimali concordati con i fornitori.

[Whisper MIT](https://github.com/openai/whisper/blob/main/LICENSE) e i pesi di Mistral Small 4 Apache 2.0 consentono impiego commerciale alle condizioni delle licenze. L'uso tramite servizi ospitati dipende anche dai contratti. Verificare [OpenAI](https://openai.com/policies/services-agreement/), [Mistral](https://legal.mistral.ai/terms/commercial-terms-of-service), [Cloudflare](https://developers.cloudflare.com/workers-ai/platform/data-usage/) e le [politiche di conservazione](https://developers.openai.com/api/docs/guides/your-data). Il flag locale di salvataggio disabilitato da solo non esclude log antiabuso, localizzazione extra UE o conservazione presso terzi. Richiedere le opzioni contrattuali necessarie prima di autorizzare il trattamento.

La prova isolata usa risposte sintetiche e sostituisce la rete nel solo processo di test.

```sh
node --test --experimental-test-isolation=none tests/adaptive-providers.test.mjs
```
