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
