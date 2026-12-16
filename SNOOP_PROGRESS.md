# SNOOP · stato di integrazione

Branch unico `snoop-final-release`. Nessun deploy o collegamento a database reali. Lavorare su una copia locale con credenziali sintetiche. Non eseguire i workflow pilot.

## Punto di partenza verificato

- Release `b8db6eb` con PR 79, 80 e 81 già integrate. Su `main` i 21 commit divergenti riguardano solo workflow di deploy. Nessuna PR posteriore alla 85 al controllo iniziale.
- PR 77 `a345502`, PR 78 `42262d3` con PR 84 `7e4cdd7`, PR 83 `999f4ab`, PR 85 `3dfc81e`, traduttore con PR 82 `02b2c9e`, design `fa427c4`. Preservati entrambi i blocchi di stile nel conflitto CSS. Integrazione `d5f65cc`.
- Bun 1.3.12 con lockfile bloccato, Node 24, 579 dipendenze installate. Build Nitro e typecheck riusciti. Test iniziali 682 su 682. La prova desktop Playwright ha riprodotto due loghi SNOOP a 1440 × 900 e uno solo a 390 × 780. WebKit 26 e Chromium installati localmente.

## Attività aperte

- UI e frontend · consolidamento grafica, sidebar e dock, verifica home e schermate responsive.
- Backend e QA · sostituire i due fallback di nascita, rendere atomici importazione e controllo accessi, verificare autorizzazioni, documenti, operazioni contabili, migrazioni e concorrenza.
- GERVIS · verificare flusso voce simulata, lingua, ricevute, dati autorizzati e interfaccia. Nessun provider reale o microfono verificato.
- Finalizzazione · ripetere test sul commit finale, aggiungere CI senza deploy e predisporre anteprima isolata.

Nella macchina di lavoro, caricare `source /tmp/snoop-env` prima dei test. La build locale di verifica ascolta su 127.0.0.1:3001. I browser e i test che aprono una porta locale richiedono supporto di rete locale.

## Regole soci e accesso

- Aggiunte le migrazioni locali 20261216065227 e 20261216065708. Nessuna riscrittura dello storico. La verifica richiede 18 anni compiuti nel fuso di Madrid. Gli accessi manuali richiedono riscontro del documento e hanno identificativi di richiesta, lock di riga e rilevamento letture ravvicinate.
- Corretto l'ordine degli argomenti della quota con avalador per entrambi gli schemi supportati. Prove PGlite su schema combinato in tests/helpers/release-db.mjs, 4 gruppi su 4 superati con iscrizione, rinnovo, QR, rifiuto accesso, importazione e ripristino. Test app socio iniziali 101 su 101.
- Da completare il collegamento della nuova procedura di importazione all'interfaccia, il collaudo browser integrato, la verifica CI e la revisione finale. Lo schema di integrazione necessita anche degli script elencati dal bootstrap contabile.

## Interfaccia e aggiornamenti

- Le versioni congelate nel lockfile precedente producevano 66 segnalazioni di produzione, di cui 4 critiche. Dopo aggiornamento di TanStack Start, Zod 4, SheetJS e dipendenze correlate, bun audit --prod non segnala vulnerabilità. La compilazione di produzione è riuscita. Il controllo non equivale a una certificazione di sicurezza.
- Collegati anteprima, mappatura, controlli delle scadenze e dei duplicati del club, revisione e annullamento dei lotti. Esclusi record scaduti o senza prova di età. Le nuove iscrizioni importate restano in attesa di verifica. I test su CSV, Excel, età e log sono 13 su 13.
- Test di concorrenza PostgreSQL 17 in Docker senza rete su annullamenti, restituzioni, trasferimento, ordine e monedero superati. Risultati in docs/FINANCIAL_CONCURRENCY_RESULTS.json.
- In corso nuova verifica browser dopo gli aggiornamenti, correzioni di regressioni WebKit e verifica del traduttore offline. Nessun uso di microfono fisico o provider voce reale.

## Verifica intermedia del 16 dicembre

- Le sette teste GitHub risultano invariate al secondo controllo. Il ramo di lavoro resta snoop-final-release, senza passaggio su main.
- Corretto il doppio marchio nel layout desktop che causava il fallimento di test-premium-home.mjs alla precedente riga 249. Confermata l'asserzione originale. Otto profili Home e sei scenari sconti superati. Risolti i cambi di ruolo prima del termine delle richieste di autorizzazione nel test WebKit, senza filtrare gli errori. Superati i controlli tastiera e i recuperi dopo un errore temporaneo.
- App socio, 101 test e 36 schermate sui quattro profili. GERVIS su gateway Workerd locale con provider e trascrizioni sintetiche, 25 riscontri dell'interfaccia per profilo, prove di conferma e di avvio Web Audio. Nessuna prova fisica. Traduttore con modelli pubblici reali, testo e voce eSpeak sintetica, ES ↔ EN, forzato e automatico offline in Chromium e WebKit. Il controllo verifica la direzione e parole attese. La seconda frase spagnola ha mostrato una traduzione imprecisa. Limitate allocazioni WASM e durata della generazione. Hash dell'archivio verificato prima della build.
- Verificato con Chromium il percorso da CSV a database locale PGlite e ritorno, quattro righe escluse e una ripristinata. Verificati anche 12 euro di quota dopo conferma e accesso del nuovo socio con controllo documento. La prima scansione delle 33 route ha evidenziato due alias intenzionali e un messaggio di errore più breve del limite del test. Da ripetere sullo stato finale con destinazioni e testi espliciti.
- Avviare la preview sintetica con node scripts/build-isolated-preview.mjs e SNOOP_PREVIEW_ROLES=true node scripts/preview-isolated.mjs. I dati della demo si azzerano con il processo. Non inserire dati reali.

## Integrazione sul branch di lavoro

- Il commit 34e4fbd è su origin/snoop-final-release. Nessun merge su main e nessun deploy. Aggiunta CI per integrità, flussi operativi, immagini e GERVIS senza credenziali reali. Il collaudo con download dei modelli è selezionabile manualmente nel workflow.
- Corrette attivazione a sei cifre di SNOOP Socio, validazione dell’email, riuso, club e revoca. Restano separati il codice lungo consegnato dal club e l'invito email. Auth e provider simulati. 102 test Socio superati e 6 prove browser, comprese due indisponibilità.
- PostgreSQL 17.12, 10 scenari concorrenti e 7 sessioni simultanee GERVIS con una sola ricevuta. Corretti due deadlock su rinnovo, ricarica e storno. Ripristino sintetico riuscito. In una prima regressione 2 test di storno hanno rilevato che i vecchi schemi non hanno le colonne del turno. Ora è ammessa solo la rilettura sugli stessi filtri per colonne assenti. 17 test contabili mirati superati, inclusi permessi e rete.
- Nei quattro profili Playwright le 33 route sono passate ciascuna con screenshot, inclusi due redirect. Importazione, annullamento, controllo documento, iscrizione e quota di 12 euro verificati sia in Chromium che in WebKit. Le prove sono in .sandbox/screenshots/release e riguardano il database locale. La demo non consente documenti reali, servizi esterni o modifiche arbitrarie.
