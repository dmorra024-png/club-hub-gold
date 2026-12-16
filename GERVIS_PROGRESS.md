# GERVIS su snoop-final-release

Base remota verificata 22d27eca088cc517fd5abb48ad6d4fc797acbe49. Lavorare sulla versione integrata. Il sito pubblico statico di Club Demo è una copia separata.

## Attivazione

- Corretto il passaggio silenzioso al vecchio assistente se manca la configurazione per l'admin. Stato del server, origine del WebSocket, motore richiesto e conferma AppReady devono concordare. Rimane il precedente profilo separato per collaboratori, esclusi dal pilota.
- L'autorizzazione del database ora usa un unico riferimento di progetto server, isolato tra richieste. Letture, conferme e consumo controllano lo stesso riferimento. Il pilota esistente mantiene il riferimento precedente quando la variabile manca.
- La vecchia anteprima disabilitava il microfono e le API. Rende ora esplicita l'assenza del gateway. Non forzare l'accesso a Deepgram con una sessione fittizia.
- Primo controllo TypeScript riuscito e sei file di test verdi. L'ambiente non espone credenziali Deepgram o Cloudflare, identificativi autorizzati, flag pilota o la chiave di contabilità del servizio. Nessun dispositivo audio fisico disponibile. Audit remoto e consumo del provider non verificati.
- Prossimo passo coordinare traduttore, continuità audio, strumenti e collaudo con dati sintetici.
