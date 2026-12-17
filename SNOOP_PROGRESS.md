# SNOOP · Stato della versione integrata

**16 dicembre 2026 · branch `snoop-final-release` · integrazione e collaudo.** Candidato al collaudo in staging. Nessun deploy, nessun accesso a dati reali, nessuna migrazione applicata a progetti esterni. I test e la demo usano solo dati sintetici.

## Provenienza verificata

| Ramo | Commit incluso | Riferimento |
| --- | --- | --- |
| release/jarvis-pilot-safe-20261126 | b8db6eb | base, incluse PR 79, 80 e 81 |
| feature/snoop-enterprise-design | fa427c4 | grafica |
| feature/gervis-snoop | 42262d3 | PR 78 |
| enterprise/gervis-20261205 | 7e4cdd7 | PR 84, include anche il lavoro della 78 |
| enterprise/admin-finance-20261205 | 3dfc81e | PR 85 |
| enterprise/security-qa-20261205 | 999f4ab | PR 83 |
| enterprise/translator-20261205 | 02b2c9e | PR 82 |

Verificata anche la PR 77 (`a345502`). La base include le modifiche successive della 79, 80 e 81. I commit divergenti di main riguardavano workflow di deploy. La storia dei sette rami è conservata. Integrazione iniziale in `d5f65cc`, compresa la risoluzione del conflitto CSS. Lavorare su questo ramo e lasciare invariati i workflow pilot.

## Interventi principali

- **Interfaccia.** Logo originale, blu notte e oro, sidebar desktop, navigazione mobile, tipografia e stati coerenti. Grafico della cassa derivato dai movimenti. Il test Home alla precedente riga 249 rilevava il logo sia nella testata sia nella sidebar desktop. Eliminata la duplicazione, conservata l'asserzione. Sistemati form, tastiera, passaggio di ruolo, filtri di magazzino e sconti. Anche l'app separata SNOOP Socio è stata aggiornata.
- **Soci.** Registrazione rapida con controlli obbligatori, ricerca, scadenze, verifica documento, fotografia, firma e QR. La maggiore età richiede 18 anni compiuti nel fuso Europe/Madrid. Data assente, impossibile o 1900-01-01 non abilitano l'accesso, neppure tramite importazione o modifica. Gli accessi manuali richiedono riscontro del documento. Le richieste duplicate sono protette sul server.
- **Migrazione soci.** CSV ed Excel, associazione delle colonne, anteprima, esclusione dei duplicati, delle tessere scadute e delle età non verificabili. I record validi rimangono in attesa di verifica documentale. L'annullamento è atomico e riguarda solo lotti ancora intatti e in attesa.
- **Identità e permessi.** Recupero con link valido, separazione tra club e profili, controlli su documenti e inviti. Codice email a sei cifre distinto dal codice di sportello. Controllo continuo di indirizzo confermato, iscrizione, revoca e scadenza per tessera e portafoglio. La creazione di un nuovo portafoglio abilitato parte da zero senza cancellare saldi né revoche.
- **Cassa e magazzino.** Risolti due deadlock su ricariche, storni e rinnovi. Ricevute legate al turno corretto. Separati annullamento e restituzione effettiva. Accuratezza al millesimo per stock, trasferimenti e merma. Totali paginati e riconciliati per club e operatore. Il recupero dei vecchi schemi delle ricevute avviene solo se mancano le colonne del turno. Controllate anche le rettifiche di ordini fuori periodo e con autore sconosciuto. Le date del database e dell'API condividono la stessa validazione.
- **GERVIS.** Mantenuta l'infrastruttura vocale. IT, ES ed EN, contesto e correzione di campi, identificativi, decimali, chiarimenti, ricerca, letture autorizzate e stato visibile accanto al modulo. Il sistema distingue permessi negati da problemi tecnici. Le modifiche sensibili richiedono conferma esplicita e ricevuta valida prima dell'annuncio di successo. Sonde su errori, esiti incerti e ripresa dopo interruzione. L'abilitazione sperimentale resta separata dalla demo.
- **Traduttore.** Ambiente locale fissato con hash, memoria WASM limitata e prove offline ES ↔ EN dopo il download dei modelli. Una seconda frase dettata in spagnolo ha perso il senso interrogativo. La verifica automatica copre la direzione e parole attese, non certifica la qualità linguistica.
- **Dipendenze.** Aggiornati TanStack, Zod, SheetJS e dipendenze correlate. Le 66 segnalazioni iniziali di produzione, incluse 4 critiche, sono scese a zero al controllo con Bun. Rimane l'avviso Vite per alcuni file JS oltre 500 kB.

## Prove riproducibili

Usare Node 24, Bun 1.3.12 e il lockfile bloccato. Le variabili sintetiche e i comandi completi sono in [snoop-final-release.yml](.github/workflows/snoop-final-release.yml). Non usare gli endpoint pilot. La prima esecuzione [49745692356](https://github.com/dmorra024-png/club-hub-gold/actions/runs/49745692356) su `8dacd6f` ha superato i quattro controlli. Ogni push sul ramo ripete Integrity, Operations, Screens e GERVIS. Consultare [l'esecuzione relativa all'ultimo SHA](https://github.com/dmorra024-png/club-hub-gold/actions/workflows/snoop-final-release.yml?query=branch%3Asnoop-final-release) e i suoi artefatti, conservati sette giorni.

| Verifica locale | Risultato |
| --- | --- |
| TypeScript applicazione e test, build Nitro, ricerca segreti di test | superati, 80 file pubblici esaminati |
| Suite principale e app Socio | 733/733 e 102/102 |
| Riconciliazione cassa e storni mirati | 18/18 inclusi nelle prove principali |
| PostgreSQL 17.12 in Docker senza rete | [10 scenari concorrenti](docs/FINANCIAL_CONCURRENCY_RESULTS.json) superati. Sette sessioni GERVIS, una sola operazione, ricevuta e voce di audit |
| Backup e ripristino PGlite | due club, 70 policy e 331 concessioni nel campione. Archivio alterato rifiutato |
| Playwright Chromium e WebKit | 33 percorsi per quattro profili, inclusi due redirect. 132 schermate, nessun errore o overflow rilevato. Home su 8 profili e sconti su 6 casi |
| Flussi browser e database locale | entrambi i motori. Importazione, 4 esclusioni, ripristino, iscrizione, rifiuto della data fittizia e dei minori, conferma quota di 12 €, un solo incasso, documento errato negato e accesso valido |
| App Socio | 6 casi browser con 36 immagini. Attivazione, cambio club, QR, saldo, logout e indisponibilità del backend con Auth simulata |
| GERVIS | gateway Workerd locale, 32 turni sintetici, 25 riscontri dell'interfaccia per profilo su 4 profili, conferma, ripresa e Web Audio con segnale sintetico. Nessuna scrittura automatica nei percorsi di bozza |
| Traduttore | modelli reali, testo e voce eSpeak sintetica, due direzioni, rilevamento automatico e selezione manuale in entrambi i motori |

### Correzione finale della barra vocale

Il controllo GERVIS della [seconda esecuzione](https://github.com/dmorra024-png/club-hub-gold/actions/runs/49748460339) su `fcca268` ha rilevato una sovrapposizione intermittente sul profilo Samsung. Riprodotta durante l'ingresso di una notifica Sonner nella scheda socio. La zona interattiva dell'animazione arrivava a 47,5 px dalla sommità, sopra il messaggio vocale a 52 px. La barra ora riserva quest'area anche durante la transizione. Conservata l'asserzione originaria e aggiunta l'analisi dei bersagli a ogni fotogramma. Nel nuovo collaudo locale, nessuna intercettazione su 520 fotogrammi, di cui 52 con notifica, nei quattro profili. Ricompilazione e scansione dei file pubblici superate.

### Importazione e navigazione dopo la registrazione

- Nella stessa esecuzione WebKit ha segnalato una verifica di autorizzazione interrotta. Il test apriva un nuovo documento al cambio di URL, prima che la scheda socio avesse finito di caricarsi. Ora richiede l'intestazione del socio effettivo, usa il menu del telefono o la sidebar, verifica che la fotocamera resti spenta e controlla sia la notifica di ingresso sia il record salvato. Una richiesta di autorizzazione interrotta fa fallire la prova.
- Riprodotta e corretta la corruzione degli accenti nei CSV Windows e UTF-16. Il lettore ora distingue i file Excel binari e il testo. Prove su UTF-8 con e senza BOM, UTF-16 in entrambi gli ordini di byte, Windows-1252, XLS e XLSX. Il testo con caratteri di sostituzione è respinto. Confermata la grafia di Lucía anche rileggendo dal database temporaneo dopo l'importazione in WebKit. Build e suite locali ripetute con due prove in più.

## Ripresa e limiti del collaudo

1. Installare con `bun install --frozen-lockfile`. La CI esegue i controlli in un ambiente sintetico. Per la sola demo usare `node scripts/prepare-translator-runtime.mjs`, `node scripts/build-isolated-preview.mjs` e `SNOOP_PREVIEW_ROLES=true node scripts/preview-isolated.mjs`. La porta 3000 serve il gestionale e `/socio-demo` offre una simulazione separata dell'app socio. Il database del gestionale si azzera al riavvio del processo. Nessun dato personale, documento reale o credenziale reale nella demo.
2. Per un progetto Supabase **vuoto** da verificare in staging, `node scripts/prepare-release-schema.mjs` produce `.sandbox/release-db/SNOOP_EMPTY_STAGING.sql` e il manifesto SHA-256, 46 sorgenti in ordine. Il comando prepara i file senza connettersi. Le sole migrazioni non comprendono tutti i moduli storici. Non applicare il file di inizializzazione a un progetto esistente. Per un aggiornamento occorre confrontare lo schema di partenza e provare migrazione incrementale e ripristino su una copia isolata.
3. Prima della produzione restano le verifiche di Auth, Storage, inviti, recapito email e recupero su Supabase ospitato in staging. I test locali usano ruoli e servizi Auth/Storage controllati. Nessun pagamento reale eseguito.
4. Verificare su dispositivi fisici microfono, altoparlanti, fotocamera e GERVIS con provider vocale reale in ambiente autorizzato. I test automatici azionano formulari reali, con trascrizioni e servizi vocali simulati. I profili Android, iPhone e tablet sono emulati. Ripetere il controllo linguistico del traduttore con parlanti reali. Nessun servizio a pagamento attivato.

## Aggiornamento dell'installazione esistente · 16 dicembre 2026

- Correzioni e controlli nel commit `9a39b07`. Procedura in [SNOOP_EXISTING_UPGRADE.md](docs/SNOOP_EXISTING_UPGRADE.md). Il riferimento per l'installazione esistente è la build Worker in modalità pilot. Evitare l'inizializzazione per progetti vuoti.
- Risolto il conflitto con una funzione di invito già installata. Conservata la generazione della tessera anche senza Monedero, con verifica dei documenti e senza azzerare saldi o riattivare tessere revocate. Il test di accesso ora controlla la tessera generata realmente.
- Sullo schema ricostruito in PostgreSQL 17 isolato, con dati fittizi, provati i nove incrementi, il rollback della transazione e il ripristino del database sintetico da pg_dump. Verificati ordini con entrambe le versioni, quote, accessi, inviti, isolamento, ruoli e ripetizione delle richieste. Build Worker, TypeScript, 1.126 test locali superati. Ripetuti anche i nove casi mirati dopo il rafforzamento del confronto.
- Copia applicativa parziale e prova di recupero separate dal collaudo sintetico. Nessun archivio o dato dell'installazione nel repository. Pubblicazione sospesa in attesa di ripristino completo con Auth, file privati e verifiche degli ambienti. Nessun aggiornamento remoto del database o del Worker.

## SNOOP voce · 16 dicembre 2026
- Aggiornamento del solo Worker amministrativo da fc6c015 sul branch integration/snoop-preserve-20261216-f0f500b. Nessuna migrazione. La pubblicazione verifica il commit candidato, la versione attiva, le configurazioni e i file del traduttore. Per gli identificativi effettivi consultare i log di Publish verified SNOOP voice. Per i collaudi vedere GERVIS_PROGRESS.md.

## SNOOP · 17 dicembre 2026 · IA adattiva in collaudo
- Branch feature/snoop-adaptive-ai-20261217, base f032c35 e codice 5e16cc2. Versione attiva ricostruita dalla pubblicazione 49915355218 e dagli asset. Nessuna pubblicazione o modifica a Supabase. L’archivio verificato del 16 dicembre è parziale. Mancano ancora un ripristino completo di Auth e dei binari Storage e una verifica aggiornata di integrità.
- Esito locale di 1.279 test, TypeScript, build isolata Worker e dry run positivi. Vedere GERVIS_PROGRESS.md per ripresa, prove e arresto.
