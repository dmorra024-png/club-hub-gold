# Aggiornare un’installazione SNOOP esistente

Questa procedura riguarda il candidato `snoop-final-release`. La CI esegue soltanto test. Il comando `prepare-release-schema.mjs` inizializza un progetto **vuoto** ed è escluso da questo percorso. La cronologia del progetto esistente comprende anche oggetti installati separatamente. Ripetere le migrazioni storiche in base al solo nome del file può causare errori.

## Verifiche locali ripetibili

Con Node 24 e le dipendenze del repository già installate, eseguire dalla radice

```sh
node scripts/prepare-existing-upgrade.mjs
node --test --experimental-test-isolation=none tests/existing-installation.test.mjs tests/release-members.test.mjs
node scripts/test-security-backup-restore.mjs
npm run typecheck
npm test
```

Il primo comando scrive in `.sandbox/upgrade-check/` un manifesto SHA-256 e un file SQL per provare le sole nove migrazioni esaminate in un'unica transazione. Lo script non apre connessioni. Il file richiede una sessione di prova identificata da `snoop.isolated_rehearsal=yes` e termina con `ROLLBACK`. L'indicatore è una precauzione. Usare esclusivamente un server isolato e senza credenziali esterne, con interruzione al primo errore. Confrontare prima e dopo anche i valori della sequenza. Non trasformare il file di prova in uno script di pubblicazione.

Il test ricostruisce un caso sintetico con la funzione di invito preesistente, una vista dipendente e il trigger tessere. Verifica blocco su inviti pendenti, annullamento della transazione, conservazione di tutti i campi originari, autorizzazioni, tessera e saldo. Il test di ripristino locale controlla anche la manomissione dell'archivio. Nessuna prova sintetica certifica il recupero del servizio ospitato.

## Prima della finestra di manutenzione

1. Verificare che dominio, Worker e versione che riceve il traffico corrispondano alla scheda riservata dell'installazione. Registrare ripartizione del traffico, associazioni Cloudflare, nomi e tipi dei segreti, impostazioni Auth e URL di ritorno. Conservare separatamente i segreti in custodia autorizzata. Confrontare anche il progetto Supabase e la chiave pubblicabile della build. Conservare il pacchetto della versione precedente.
2. Acquisire un backup aggiornato e protetto del database, incluse identità Auth e configurazioni necessarie al recupero. Salvare separatamente file privati e permessi di Storage, con inventario, dimensioni e hash. [Un backup del database contiene solo i metadati dei file](https://supabase.com/docs/guides/platform/backups). Verificare il recupero su una destinazione isolata senza email, webhook, code esterne o voce attivi. Per i test operativi usare solo identità e documenti fittizi.
3. Confrontare schemi, tipi, vincoli, funzioni, trigger, permessi, criteri RLS e dipendenze. Verificare le chiamate delle quote per nome dei parametri. Controllare eventuali inviti ancora utilizzabili. Non cancellarli per procedere. Se il contratto o i digest sono cambiati, ripetere il collaudo.
4. Ricostruire il Worker con `npm run build:worker`. Conservare i binding già autorizzati. Verificare sul server l'origine HTTPS esatta, l'account e il club abilitati, il contatore e la risposta di Deepgram. Il traduttore richiede anche il runtime e il primo download dei modelli. Nessun segreto deve essere copiato nel client.
5. Fermarsi per la comunicazione dell'esito prima di pubblicare. Una copia parziale o l'assenza di prove di recupero completo bloccano la pubblicazione.

## Ritorno alla versione precedente

- Durante una finestra autorizzata fermare le scritture di tutti i client, incluse le sessioni PWA precedenti, le integrazioni e i processi in background. Confermare che non ci siano operazioni pendenti e aggiornare il punto di recupero. Mantenere il blocco se non si può dimostrare la coerenza del punto di recupero.
- Prima della conferma delle modifiche al database, annullare la transazione al primo errore e lasciare invariato il Worker. Le nove migrazioni singole hanno confini di transazione indipendenti. La prova aggregata evita di confondere i due comportamenti.
- Dopo la conferma, il vecchio client da solo è incompatibile con il nuovo permesso di pagamento. Il client storico usa quattro argomenti, il nuovo richiede anche l'identificativo della richiesta. Non riaprire i privilegi obsoleti. Se le scritture sono ancora ferme, ripristinare insieme lo stato precedente verificato e la versione Worker registrata, confrontare nuovamente file, account, importi, stock, saldi, privilegi e sequenze prima di riaprire.
- Se le scritture sono riprese, fermarle e salvare anche lo stato corrente. Evitare di sovrascrivere nuovi movimenti con una copia precedente. Ricostruire in isolamento, riconciliare il periodo intermedio per identificativo e privilegiare una correzione in avanti. Non ripetere operazioni finanziarie dall'esito incerto.
