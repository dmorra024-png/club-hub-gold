# GERVIS in SNOOP

Questa matrice descrive il codice di `snoop-final-release`. Per lo stato delle prove vedere [il registro di collaudo](../GERVIS_PROGRESS.md). Il vecchio audit JSON resta una fotografia storica. Le voci sotto descrivono le capacità del software. In questo ambiente l'attivazione del provider resta bloccata.

## Condizioni di accesso

Il pilota Deepgram accetta esclusivamente l'admin attivo abilitato per ID e club, con `manage_products`, sull'origine HTTPS autorizzata. Ogni strumento applica inoltre i propri permessi e il contesto del club. Il super admin di piattaforma non può entrare nel pilota come operatore. Un collaboratore non può ottenere il pilota cambiando ruolo nel browser. Il percorso vocale precedente per collaboratori resta distinto. La sessione amministrativa richiede la conferma del motore GERVIS dal gateway.

Nella matrice **M** indica `manage_members`, **P** indica `manage_products`, **C** indica `use_cash`, **R** indica `view_reports`, **A** indica admin. Ogni riga presuppone le condizioni del pilota. Il server può limitare ulteriormente letture e azioni. Un trattino indica che il flusso non fornisce quella capacità.

## Percorsi operativi

| Area | Consultazione e ricerca | Navigazione | Compilazione e modifica | Conferma ed esecuzione | Permessi aggiuntivi | Riscontro |
|---|---|---|---|---|---|---|
| Home, profilo, impostazioni | Schermata | home, profile, settings | — | — | Pilota | Percorso e componente montato |
| Nuovo socio | Requisiti, campi mancanti, ricerca garante, controllo dei documenti duplicati | member_create | Dati anagrafici, DNI/NIE, recapiti, indirizzo, piano, garante, correzioni puntuali | Conferma garante, documento, foto, firma e salvataggio umani | M | Bozza visibile, eventuale ricevuta associativa |
| Soci | Nome, numero, candidati e posizione nella lista, scadenza privata | members, scheda, QR | Nome, cognome, nascita, città, telefono, email | Revisione umana prima della modifica | M | Scheda selezionata e riferimento temporaneo |
| Rinnovi e storico | Scadenza, storico privato | Sezioni rinnovo e storico | Rinnovo dal modulo | Conferma manuale | M e per storico C o R | Ricevuta per il rinnovo |
| Importazione | Modulo | member_import | Gestione manuale dei file | Procedura SNOOP | M | Modulo montato |
| Controllo accessi | Stato configurazione | access_control | Configurazione per admin | Conferma manuale | M per pagina, A per configurazione | Stato del club, campo attivo e visibile |
| Prodotti e categorie | Catalogo, filtro nome, categorie, prezzi autorizzati | products, product_create, categories | Nuovo prodotto, categoria, prezzo, destinazione, rettifica campi in bozza | Conferma manuale | P | Valori del modulo e identificativo salvato |
| Giacenze | Stock e ubicazioni, conteggio movimenti | stock, warehouse | Variazione firmata fino a 3 decimali | Conferma manuale | P | Variazione proposta e risultato di magazzino |
| Cassa | Turni, aperture, operatori, periodo, incassi | cash, cash_report | Importo di apertura o conteggio di chiusura, note | Conferma manuale | C, anche R per rapporti e aggregati monetari | Sessione e importo registrato |
| Monedero | Saldo riservato, ricerca ricariche | wallet_settings e scheda socio | Ricarica dal socio, storno tramite operazione autorizzata | Conferma manuale, modulo portafoglio attivo | M e C, A per configurazione | Movimento, saldo o stato restituito |
| Finanze | Ricerca fornitori, spese e acquisti, totali separati | finances, expenses, suppliers, purchases | Preparazione tramite strumenti di esecuzione | Conferma manuale | A | Scheda attiva e risultato contabile |
| Rapporti e attività | Riepilogo attività, intervalli, confronti | reports, activity | — | Sola lettura | R e permessi della metrica | Date, unità e aggregato |
| Collaboratori | Elenco autorizzato | collaborators | Bozza invito, permessi, revoca | Invito manuale, modifiche con conferma | A, strumento invito filtrato per manage_collaborators | Bozza o stato collaboratore |
| Quote e sconti | Piani, sconti e scheda socio | membership_fees, discounts, general_settings | Nuove quote, sconti, assegnazione | Conferma manuale | A, M per ricerca | Dati convalidati e identificativo |
| Personalizzazioni | Impostazioni | personalizations, membership_settings, theme_settings, devices | Tema e campo socio tramite strumenti di esecuzione | Conferma manuale | A | Tema o campo applicato |
| Conversazione | Ultima richiesta, campi visibili, selezione, preferenze approvate | Barra, pannello, traduttore | Lingua intenzionale, glossario per club facoltativo | Modifiche al glossario manuali | Pilota, glossario abilitato | Conferma del motore o rilettura della voce |
| Traduttore | Originale e traduzione, modelli sul dispositivo | Passaggio separato dal microfono GERVIS | Correzione del testo | Nessuna esecuzione amministrativa, rientro manuale | Funzione locale | Testo e riproduzione se la voce è disponibile |

## Registro delle esecuzioni

Il registro viene da [execution-registry.ts](../src/lib/voice/execution-registry.ts). Le operazioni sono disponibili soltanto con il relativo pilota attivato e le RPC installate. Nessuna risposta verbale costituisce conferma. Una bozza visibile non certifica un salvataggio. La conferma richiede l'intervento dell'operatore e un identificativo di operazione. Se manca il risultato si interroga lo stato prima di decidere come procedere. Le registrazioni con esito incerto non vanno reinviate. Il nome della RPC indica l'operazione contabile o amministrativa protetta dal flusso di conferma. I campi riportati sono quelli attesi nella risposta strutturata.

| Operazione | Permesso nel registro | Conferma | RPC | Evidenza attesa |
|---|---|---|---|---|
| `access_control.set` | `admin` | Manuale | `snoop_set_club_access_control` | `enabled` |
| `cash.close` | `use_cash` | Manuale | `snoop_voice_entity` | `id`, `status`, `opening_cash_cents`, `closing_cash_cents`, `closed_by` |
| `cash.open` | `use_cash` | Manuale | `snoop_voice_entity` | `id`, `status`, `opening_cash_cents`, `closing_cash_cents`, `closed_by` |
| `category.create` | `manage_products` | Manuale | `snoop_voice_entity` | `id`, `name`, `unit_type`, `is_smokeable` |
| `category.update` | `manage_products` | Manuale | `manage_administrative_category` | `id`, `name`, `archived` |
| `collaborator.permissions.set` | `admin` | Manuale | `snoop_voice_entity` | `id`, `permissions` |
| `collaborator.revoke` | `admin` | Manuale | `snoop_voice_entity` | `id`, `revoked` |
| `discount.create` | `admin` | Manuale | `snoop_voice_entity` | `id`, `name`, `percentage_basis_points`, `active`, `valid_from`, `valid_until` |
| `discount.update` | `admin` | Manuale | `snoop_voice_entity` | `id`, `name`, `percentage_basis_points`, `active`, `valid_from`, `valid_until` |
| `fee.create` | `admin` | Manuale | `snoop_voice_entity` | `id`, `name`, `duration_days`, `price_cents`, `active` |
| `fee.update` | `admin` | Manuale | `snoop_voice_entity` | `id`, `name`, `duration_days`, `price_cents`, `active` |
| `finance.expense.cancel` | `admin` | Manuale | `snoop_cancel_expense` | `id`, `cancelled_by`, `cancelled_at`, `cancel_reason` |
| `finance.expense.create` | `admin` | Manuale | `snoop_voice_entity` | `id`, `amount_cents`, `payment_method`, `description` |
| `finance.purchase.record` | `admin` | Manuale | `snoop_voice_entity` | `id`, `status`, `amount_cents`, `reference` |
| `finance.supplier.create` | `admin` | Manuale | `snoop_voice_entity` | `id`, `name`, `contact`, `notes` |
| `member_field.set` | `admin` | Manuale | `snoop_voice_entity` | `id`, `field_key`, `visible`, `required` |
| `member.create` | `manage_members` | Manuale | `confirm_membership_with_receipt` | `id` |
| `member.discount.clear` | `admin` | Manuale | `snoop_voice_entity` | `id`, `discount_id` |
| `member.discount.set` | `admin` | Manuale | `snoop_voice_entity` | `id`, `discount_id` |
| `member.renew` | `manage_members` | Manuale | `confirm_membership_with_receipt` | `id`, `expires_at` |
| `member.update` | `manage_members` | Manuale | `snoop_voice_entity` | `id`, `first_name`, `last_name`, `birth_date`, `city`, `phone`, `email` |
| `product.create` | `manage_products` | Manuale | `snoop_create_product_located` | `id`, `name`, `stock`, `category_id`, `buy_price`, `sell_price`, `price_unit`, `description`, `strain`, `notes` |
| `product.description` | `manage_products` | Manuale | `save_administrative_product_checked` | `id`, `description` |
| `product.update` | `manage_products` | Manuale | `save_administrative_product_checked` | `id`, `name`, `stock`, `category_id`, `buy_price`, `sell_price`, `price_unit`, `description`, `strain`, `notes`, `active` |
| `stock.adjust` | `manage_products` | Manuale | `adjust_administrative_stock` | `id`, `stock` |
| `theme.set` | `admin` | Manuale | `snoop_voice_entity` | `id`, `theme_id` |
| `wallet.configure` | `admin` | Manuale | `socio_wallet_set_club_enabled` | `id`, `clubEnabled`, `configured`, `changed` |
| `wallet.topup` | `use_cash+manage_members` | Manuale | `socio_wallet_topup_with_method` | `id`, `balanceCents` |
| `wallet.topup.reverse` | `use_cash+manage_members+original_owner_or_admin` | Manuale | `socio_wallet_void_topup` | `id`, `topupId`, `balanceCents`, `refundCents` |

## Rapporti e limiti delle verifiche

Le 13 metriche sono incassi di cassa, valore vendite, importi quote, spese pagate, spese pendenti, nuovi soci, nuovi prodotti, movimenti di stock, tessere in scadenza, ricevute di rinnovo, ordini completati, ordini annullati e ricevute associative. Il calcolo sul server usa date inclusive di Madrid, lunedì come inizio settimana e importi in euro. Le percentuali senza una base positiva restano indeterminate. Il numero di ricevute di rinnovo include solo quelle riconoscibili come tali. I pagamenti con monedero non generano un secondo incasso. Una classifica delle maggiori spese e un riepilogo completo automatico della giornata non hanno strumenti dedicati.

La verifica di apertura usa l'indirizzo e la presenza del componente registrato, con verifiche ulteriori per i moduli e le schede supportati. La prova automatica di navigazione verifica i 29 percorsi sui cinque profili browser e la conservazione del modulo quando il controllo accessi è disabilitato. Le risposte vocali e i dati remoti sono simulati. Nessuna certificazione su tutti i dispositivi fisici o su tutte le operazioni del registro. Il controllo standard di maggior età blocca date mancanti, fittizie, invalide e inferiori a 18 anni. Restano da verificare soglie diverse imposte dal club, passaporti e campi personalizzati. Un DNI o NIE dettato nel modulo avvia la verifica preventiva dei duplicati nel club. La verifica definitiva resta al salvataggio. Un esito senza corrispondenze non certifica l’identità.
