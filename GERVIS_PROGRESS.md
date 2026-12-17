# GERVIS su snoop-final-release

Base remota verificata 22d27eca088cc517fd5abb48ad6d4fc797acbe49. Lavorare sulla versione integrata. Il sito pubblico statico di Club Demo è una copia separata.

## Attivazione

- Corretto il passaggio silenzioso al vecchio assistente se manca la configurazione per l'admin. Stato del server, origine del WebSocket, motore richiesto e conferma AppReady devono concordare. Rimane il precedente profilo separato per collaboratori, esclusi dal pilota.
- L'autorizzazione del database ora usa un unico riferimento di progetto server, isolato tra richieste. Letture, conferme e consumo controllano lo stesso riferimento. Il pilota esistente mantiene il riferimento precedente quando la variabile manca.
- La vecchia anteprima disabilitava il microfono e le API. Rende ora esplicita l'assenza del gateway. Non forzare l'accesso a Deepgram con una sessione fittizia.
- Primo controllo TypeScript riuscito e sei file di test verdi. L'ambiente non espone credenziali Deepgram o Cloudflare, identificativi autorizzati, flag pilota o la chiave di contabilità del servizio. Nessun dispositivo audio fisico disponibile. Audit remoto e consumo del provider non verificati.
- Prossimo passo coordinare traduttore, continuità audio, strumenti e collaudo con dati sintetici.

## Traduttore e audio

- In 9de8cb5 il traduttore riceve il controllo dopo il rilascio del microfono. La ripresa di GERVIS richiede un gesto esplicito. La barra ha controlli di pausa, interruzione e chiusura. Gestione delle interruzioni audio e delle perdite di connessione. I 32 controlli mirati sono passati.
- Il limite di 5 secondi riguarda la fine della frase. La sessione usa prenotazioni rinnovabili del contatore e scadenza per inattività. Nessuna prova del limite commerciale effettivo senza accesso al provider.
- Su Chromium la prova offline ha elaborato audio sintetico con modelli locali. Traduzione migliorabile. Ripetere con WebKit indicando il percorso del browser locale.

## Strumenti e schermate

- Il ponte tra gateway e interfaccia verifica le risposte per operazione e turno e scade in caso di mancata risposta. Nuovi strumenti per stato dei campi, scelta numerata, lingua e traduzione. Restituisce lo stato dei requisiti senza leggere al modello tutto il modulo.
- Nuove destinazioni per spese, acquisti, sconti e fornitori. Verifica del montaggio della schermata e dei controlli, evidenziazione della bozza, ricerca del garante da confermare e protezione degli interventi manuali.

## Dettatura, contesto e dati

- c71b048 aggiunge la conversione multilingue tipizzata. Corretta anche una regressione al sesto turno che troncava l'indirizzo dopo «Corrige el correo». Prova su worker locale con provider simulato passata per 32 turni.
- 18f95ef introduce 13 metriche con periodi locali e confronto. I test su PostgreSQL incorporato usano lo schema di rilascio, due club sintetici e filtri di accesso. I rinnovi contano le ricevute identificate come rinnovo. Un confronto percentuale senza base positiva resta indisponibile.
- Passati 190 test mirati. Continuare con i test browser del passaggio audio, la copertura conversazionale, i controlli di sicurezza, la build e la verifica HTTPS. Provider e hardware rimangono da provare.

## Verifica conversazionale e browser

- Corpus sintetico dedicato con 52 richieste di navigazione, 50 di registrazione, 40 di ricerca, 30 di memoria, 30 di errore e 30 di sicurezza. Si aggiungono 82 esempi di dettatura e 38 interrogazioni. I test forniscono in ingresso la scelta simulata dello strumento. Non misurano il riconoscimento del modello reale. Tutti i 234 controlli del nuovo file sono passati, compresa la conversazione continua di 30 turni.
- La scheda selezionata consente di consultare la scadenza con un riferimento opaco e una query autorizzata. I dettagli personali della scheda e del saldo restano a schermo. Risolti la mancata normalizzazione italiana di «i dati del socio» e il messaggio di riattivazione audio che copriva una ricevuta verificata.
- Su Pixel 7, Samsung S9+, desktop Chromium, iPhone 13 e iPad WebKit, passati 5/5 percorsi per ciascuna prova di bozze, passaggio al traduttore e ritorno, conferma manuale e recupero, audio sintetico attraverso Web Audio e ripresa. Ogni sessione di bozze registra 25 ricevute, un socket e zero scritture. Controlli automatici di visibilità a ogni frame. Nessun dispositivo fisico.
- Su Chromium e WebKit i modelli locali di traduzione hanno lavorato senza rete dopo il primo scaricamento, su testo e WAV sintetico ES/EN e EN/ES in modalità manuale e automatica. «Buenos días, como estás» ha reso «Good morning, as you are». Il risultato della frase inglese è corretto. Non usare questi risultati come prova di qualità generale o di risposta Deepgram.
- TypeScript e build di produzione passati. La prima esecuzione globale ha rilevato due regressioni su 1107 controlli. Ripristinati la separazione dello strumento di scadenza e il rifiuto delle rettifiche ambigue a tre decimali senza segno. Passati 93 test mirati. Il test di dettatura legacy verifica il rifiuto del vecchio handshake per l'admin e continua a provare l'acquisizione autorizzata come collaboratore. Home premium verificata su sette profili.
- Prossimo passo completare le preferenze esplicite, il collegamento HTTPS diagnostico e ripetere il collaudo globale.

## Worker e persistenza

- Nel collaudo del Worker senza modello reale, la vecchia fixture bloccava tutte le fonti effettivamente supportate e richiedeva una fonte ritirata. Ora usa una singola pagina sintetica della fonte ammessa e verifica l'URL esatto, il numero di fonti e l'assenza di credenziali verso il sito esterno.
- Ripetuti con successo il percorso di 32 turni GERVIS e quello dal gateway alle RPC PostgreSQL in memoria, compresi rifiuto della scrittura prima della conferma, verifica del risultato e chiusura del contatore ritentata con durata congelata. Aggiunto anche quest'ultimo controllo alla CI.

## Glossario autorizzato

- Implementati elenco, approvazione, correzione e rimozione manuale fino a 20 pronunce per club nel pannello iniziale. Abilitazione esplicita tramite GERVIS_LEARNING_ENABLED. Il server riconvalida utente, club, ruolo, origine e progetto. Le richieste di modifica hanno un UUID, richiedono un gesto esplicito, non sono strumenti del modello e verificano il valore riletto. Nessun caricamento automatico delle conversazioni.
- Schema facoltativo in docs/sql/SNOOP_GERVIS_GLOSSARY_REVIEW_ONLY.sql, eseguito solo nel database di prova. 6 test superati inclusi isolamento, revoca, modifica, cancellazione e lettura dopo salvataggio. Nessuna tabella remota modificata. Sono supportati solo termini e pronunce, non regole operative libere o addestramento. Scelta della lingua separata per coppia account/club. Motore non specificato ora bloccato.
- Concorrenza PostgreSQL 17.12 in contenitore senza rete superata. Sette sessioni, cinque in attesa sul lock, un solo movimento, una ricevuta, una voce di audit. Nessun servizio reale. Il primo push fino a 9bb54d1 ha avviato GitHub Actions 49777687141.

## HTTPS e misure audio

- Il portale Cloud personale del proprietario, porta 3000 con percorso /?gervis=audio, serve la build isolata su 0.0.0.0. Avvio con SNOOP_PREVIEW_AUDIO_ORIGIN impostato sull'origine HTTPS esatta e node scripts/preview-isolated.mjs dopo node scripts/build-isolated-preview.mjs. Nessun riavvio automatico dopo sospensione in questo ambiente. Risposta locale HTTP 200, portale senza sessione HTTP 401. Il sito pubblico precedente è separato.
- Test locale del microfono esplicito, tre secondi di registrazione volatile riascoltabile e cancellata alla chiusura. Microfono consentito solo all'origine configurata. API, videocamera e area socio restano bloccate. In Chromium su origine riprodotta localmente superato scripts/test-gervis-audio-check.mjs, inclusa la transizione al traduttore. L'autenticazione Cloud esterna e il microfono fisico non sono testati.
- Risultati dell'ultima esecuzione su 5 profili in .sandbox/deepgram/native-duplex-results.json. Dall'invio del PCM sintetico al primo segnale misurato 26,7–101 ms. Dal segnale simulato di inizio parola al silenzio verificato con Web Audio 4,1–20 ms. La misura del silenzio usa tre letture consecutive perché WebKit dopo disconnect può omettere ended. Non includono riconoscimento, rete Deepgram, modello o altoparlanti reali.
- npm run build, npm run typecheck e npm test riusciti. 1109 test, nessun errore o caso saltato. Verifiche GitHub Actions positive su tutte e quattro le aree al commit 9bb54d1. Ripetere sul commit conclusivo.

## Diagnosi, richieste successive e dettatura di più campi

- Il controllo `node scripts/check-gervis-env.mjs` segnala soltanto lo stato dei parametri. Qui mancano i binding necessari. La risposta HTTP di Deepgram distingue configurazione, pagamento e limiti di frequenza. Separati i problemi di permessi, contatore, autenticazione, sessione concorrente e rete. Il microfono può restare attivo localmente con trasporto sospeso.
- Esteso il percorso browser con due Rossi, scelta del secondo in base alla lista realmente mostrata, scadenza visualizzata sulla scheda e confronto percentuale col giorno precedente. Superati tutti e cinque i profili, con 26 riscontri per profilo, una sessione e nessuna scrittura. Il modello e la rete vocale sono simulati.
- Verificati 94 test di dettatura e rifiuto. Esempio Alessandro De Santis con data 1992-02-12, Palma, garante numero 235, estrazione strutturata fornita dal test. Aggiunti otto esempi validi al corpus, date inglesi con ordinali e anno parlato e rifiuto delle date invalide. Il garante rimane da verificare manualmente.
- Worker locale su 32 turni sintetici, 1411 ms contabilizzati dal contatore fittizio durante questa esecuzione. Un secondo test verifica la ricevuta e la rilettura SQL. La durata del replay accelerato non stima i minuti di una telefonata o il suo costo.
- Aggiunta la prova di registrazione e cancellazione locale in GitHub Actions. Restano da ripetere il ciclo completo, il controllo dei modelli locali di traduzione e l'aggiornamento dell'anteprima isolata.

## Traduttore offline e recupero

- Rimosso il doppio salvataggio dei modelli nel browser, segnalato lo spazio esaurito, separata la traduzione delle frasi brevi per evitare omissioni nel passaggio attraverso l'inglese. La trascrizione originale resta disponibile per correzioni. Un breve margine di silenzio preserva l'inizio dell'audio.
- I modelli locali Whisper e Marian sono stati provati su Chromium e WebKit senza rete dopo il primo scaricamento. Testo, WAV da eSpeak NG con lingua esplicita e automatica nelle due direzioni. ES/EN 12 su 12, ES/IT 9 su 12. Il testo italiano e la direzione ES verso IT passano. In IT verso ES la lingua automatica rimane incerta su entrambi, con lingua esplicita WebKit trascrive «un giorno» anziché «buongiorno». Le prove con diversi silenzi iniziali e con pesi di maggiore precisione dello stesso modello non risolvono l'incertezza. Conservati i criteri di riconoscimento e il test che la rileva.
- In caso di lingua incerta il microfono si sospende. L'operatore può scartare o scegliere la lingua della frase appena pronunciata per 20 secondi prima della cancellazione. Un solo tentativo su quel campione, revisione prima della riproduzione, nessun invio al gestionale. In Chromium con segnale sintetico e worker simulato verificati pausa, identità del PCM, ripresa, correzione e rilascio del dispositivo.
- Eseguire i due comandi `node scripts/test-translator-local.mjs` e `node scripts/test-translator-local.mjs --italian` in sequenza. Due WebKit contemporanei con i modelli caricati hanno esaurito la memoria disponibile. Entrambi i test sono inclusi nella modalità facoltativa offline_translation della CI. È ancora necessario provare le voci TTS e il riconoscimento su telefono.

## Stato dell'integrazione

- [Matrice delle funzioni, permessi, conferme e riscontri](docs/GERVIS_CAPABILITIES.md). Il corpus comprende 360 esempi dedicati tra navigazione (52), registrazione (50), ricerca (40), dettatura (90), memoria (30), dati (38), recupero (30) e sicurezza (30). Le scelte degli strumenti sono prestabilite nei test. Il 98% di comprensione semantica dal vivo non è misurato.
- Eseguiti con esito positivo 1120 test, zero saltati, e dopo la modifica del recupero i 9 test specifici del traduttore e la prova Chromium del recupero. Build di produzione con endpoint sintetici, build separata della diagnostica, controllo TypeScript applicazione e test riusciti. Il portale personale richiede accesso al proprio account. La prova in browser intercetta localmente l'origine HTTPS con una sessione fittizia. L'anteprima non consente operazioni vocali sul club.
- Mancano in questa macchina un progetto di collaudo Supabase configurato con RPC e autorizzazioni, chiavi pubblica e di servizio separate, DEEPGRAM_API_KEY, identità admin e club sintetici consentiti, flag di attivazione e origine HTTPS del gateway. Il controllo Cloudflare non ha il token locale e GitHub ha risposto HTTP 403 alla richiesta dei soli nomi dei segreti dell'ambiente pilota. Nessuna conclusione sulla disponibilità dei segreti remoti. Nessun deploy o consumo di servizi vocali a pagamento.
- Per riprendere, consultare le Actions dell'ultimo commit, ripetere il caso vocale IT/ES e verificare un ambiente di collaudo già autorizzato con `node scripts/check-gervis-env.mjs`. Non usare dati reali. Con il provider disponibile verificare autenticazione, AppReady con engine gervis, crediti e costo per minuto, prima risposta, interruzione, recupero di rete, passaggio al traduttore e ripresa su Android e iOS. Tenere disabilitate le esecuzioni e il glossario fino a verifica delle corrispondenti RPC nel database di prova. Restano aperti i limiti indicati nella matrice.

## Verifica preventiva del documento e durata della sessione

- La compilazione vocale di un DNI o NIE completo avvia una lettura autenticata tramite la modalità check della RPC esistente snoop_member_import. Il server controlla club e manage_members. La richiesta è annullata su modifica, cambio account o smontaggio. Il modulo distingue attesa, duplicato, assenza di corrispondenza, permesso negato ed errore tecnico. Un duplicato blocca l'invio prima del caricamento dei documenti. Il database ripete il controllo al salvataggio.
- Tre prove mirate positive. Sui cinque profili browser la bozza segnala il duplicato, consente la correzione con zeri iniziali e preserva gli altri campi. Al modello arriva soltanto lo stato del controllo nella risposta del modulo. In questo scenario Playwright la RPC di lettura è simulata con controllo del corpo, le verifiche di isolamento a livello SQL sono in tests/release-members.test.mjs. Ventisette riscontri e zero scritture automatiche per profilo. Passaggio al traduttore e ritorno superati su 5/5. La barra ignora le trascrizioni vuote.
- Misura di durata su Workerd con orologio reale, audio sintetico, provider e contatore simulati. 32 turni di cui i primi 20 distanziati di 16 secondi, un'unica connessione, 12 rinnovi, durata 305251 ms (5,088 minuti). Il tentativo di richiusura dopo errore tecnico usa la stessa durata. Dopo un singolo turno inattivo la pausa è scattata a 45104 ms. Con 32 turni accelerati seguiti da silenzio il totale della sessione è stato 48061 ms. Nessun prezzo per minuto verificato.
- Comandi riproducibili `node scripts/test-deepgram-app-worker.mjs --gervis --measure-session` e `node scripts/test-deepgram-app-worker.mjs --gervis --close-retry --measure-idle`. Le quattro verifiche GitHub Actions hanno superato il commit 5f2e9dc. Dopo le nuove modifiche sono passati tutti i 1123 test locali senza casi saltati. Consultare anche il risultato delle Actions sull’ultimo commit del branch.

## Verifica di tutte le destinazioni

- Nel primo passaggio su desktop e iPhone la pagina del controllo accessi si montava temporaneamente prima del reindirizzamento alla Home. Il sistema dichiarava l'apertura anche a funzione disabilitata. Ora GERVIS verifica lo stato con la funzione autenticata del club prima di lasciare una bozza. A destinazione attende anche il campo di ingresso attivo e visibile. Nessuna scansione o registrazione è avviata dall'apertura. Aggiunti il rifiuto ACCESS_DISABLED e il relativo riscontro in italiano, spagnolo e inglese.
- `node scripts/test-deepgram-app.mjs --all-destinations` superato sui cinque profili. Verificati 29 percorsi per profilo, 145 screenshot, nessuna sovrapposizione della barra sull'area del modulo, nessuna scrittura, una connessione per profilo. Il controllo accessi disabilitato conserva la bozza. Con l'opzione attiva si apre il campo reale. Il provider e le risposte remote sono simulati. Ripetizione in GitHub Actions con risultati, screenshot e JSON nell'artefatto GERVIS.
- Altri due test specifici verificano attesa, cambio di pagina durante la verifica e reindirizzamento. Tutti i 236 test del file conversazioni superati. Le prove vocali a tempo reale sul gateway sintetico sono riproducibili anche dopo averle integrate nel repository. Seconda misura con `--measure-session` di 305288 ms e 12 rinnovi.
- Ultima verifica del portale di prova con microfono locale e traduttore superata su Chromium sintetico. La risposta locale è HTTP 200. Senza autenticazione esterna il portale privato restituisce HTTP 401. Nessun dispositivo fisico o provider vocale collegato. Per riprendere la validazione D ed E occorrono i binding e il club sintetico indicati sopra.

## Aggiornamento sullo stesso dominio · 16 dicembre 2026

- La build Cloudflare integra grafica, GERVIS, Worker del traduttore e runtime locale. Il progetto e la chiave pubblicabile del client coincidono con quelli del client pubblicato. Verificati i permessi della funzione vocale nella ricostruzione PostgreSQL isolata. Rimane escluso l'archivio informativo opzionale.
- Al prossimo controllo di rilascio verificare in ambiente autorizzato origine HTTPS esatta, flag GERVIS e Deepgram, associazione del pilota, contatore e crediti. Mantenere i vincoli del club e dell'utente. L'origine della vecchia anteprima non abilita automaticamente il dominio principale.
- Nessuna chiamata al provider o modifica alle impostazioni ospitate durante questa verifica. Resta necessario il test con provider, microfono e telefono reali. Vedi [procedura di aggiornamento](docs/SNOOP_EXISTING_UPGRADE.md).

## SNOOP · Aggiornamento vocale 16 dicembre 2026

- Base audio pubblicata fc6c015. Integrati rilevamento della voce e dell’eco, interfaccia mobile, sole lingue vocali, fonti, catalogo e carrello in bozza fino a 5b2ff2d. Nessuna modifica allo schema o all’app del socio.
- Prove sintetiche su cinque profili browser con assenza di scritture automatiche. Dopo inattività il microfono in primo piano richiede «Snoop». Verificare su telefono con account pilota autorizzato, senza dati personali.
- Il traduttore offline richiede revisione prima di riprodurre una frase quando solo il confronto tra le due lingue e il testo concordano. Per la versione attiva e il rollback usare gli ID nei log della pubblicazione su GitHub Actions.
- Il traduttore applica un filtro a 78 Hz e confronta la traccia originale solo per frasi brevi e incerte. Il download conserva una sola copia nella cache e segnala l’avanzamento per modello. Verificare le due coppie con scripts/test-translator-local.mjs, prima senza parametri e poi con --italian, in sequenza.
- Ultimo collaudo generale con 1.222 test superati. Dopo la modifica del caricamento sono passati anche i 15 test mirati del traduttore. Il collaudo con Deepgram e telefono fisico rimane da eseguire.

## SNOOP · 17 dicembre 2026 · collaudo F e S
- Il codice 5e16cc2 integra il gateway, l’audio e i controlli di spesa nel gestionale. Nessuna attivazione. I 900 passaggi offline sono osservazioni di componenti. 79/87 proprietà comuni in A, 87/87 in F e S. 99 invii browser con dati sintetici. Whisper-base q8, 3/12 trascrizioni esatte di voce sintetica, revisione obbligatoria.
- Ripetere scripts/adaptive-benchmark.py con la cronologia Git completa. Per compilare la voce usare SNOOP_PREPARE_ADAPTIVE=1 durante la preparazione del runtime. scripts/test-adaptive-audio.mjs e scripts/test-adaptive-session.mjs usano browser isolati. Per la sessione avviare scripts/build-isolated-preview.mjs poi SNOOP_PREVIEW_ADAPTIVE=local node scripts/preview-isolated.mjs. I pesi offline facoltativi richiedono SNOOP_PREVIEW_WHISPER durante la build e SNOOP_PREVIEW_AUDIO_ORIGIN con un’origine HTTPS esatta nel processo di anteprima.
- Prossimo passo solo dopo autorizzazione alla spesa e verifica contratti. Usare un club fittizio isolato, validare le tariffe descritte in docs/snoop-adaptive-providers.md, le ricevute, l'audio reale, la PWA fisica e i benchmark completi. La migrazione 20261217090000 è stata provata esclusivamente su database effimeri. Nessun aggiornamento dal ramo di lavoro.
- Per fermare F/S selezionare local nella riga server del club in SNOOP_ADAPTIVE_CLUBS. Se necessario sospendere le prenotazioni con docs/sql/SNOOP_ADAPTIVE_BUDGET_DISABLE.sql e riconciliare gli importi pendenti. Conservare il registro. Riabilitare il motore precedente solo dopo verifica del suo budget e con spesa autorizzata. Confrontare sempre la versione del Worker prima di ripristinare quella verificata.
