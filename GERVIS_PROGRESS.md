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
