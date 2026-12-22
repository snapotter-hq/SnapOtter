---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 79b80d7252ed
i18n_hash_version: 2
---
# SnapOtter per Mac {#snapotter-for-mac}

L'app desktop di SnapOtter esegue gli stessi strumenti dell'immagine Docker sul tuo Mac, senza Docker. Fa girare SnapOtter dentro una piccola macchina virtuale Linux fornita dal framework Virtualization di Apple, e solo la finestra di SnapOtter può comunicare con essa. È pensata per Apple silicon (M1 o successivi) e richiede macOS 14 o successivo. È testata su macOS 26. I Mac Intel non sono supportati.

## Installazione {#install}

1. Scarica l'immagine disco dalla [pagina di download](https://snapotter.com/download) (link diretto: `https://dl.snapotter.com/latest/SnapOtter.dmg`), aprila e trascina SnapOtter in Applicazioni.
2. Apri SnapOtter. Al primo avvio scarica il runtime (circa 0,9 GB), ne controlla firma e checksum e lo decomprime fino a circa 5,1 GB. Sui nostri Mac di prova la decompressione, dopo il download, ha richiesto 24 secondi su un M2 Max e 39 secondi su un MacBook Air M4. Servono circa 11 GB di spazio libero su disco.

L'app cerca nuove versioni. Puoi disattivare il controllo dal menu SnapOtter (vedi [Aggiornamenti](#updates)).

Nella schermata di configurazione c'è la casella **Share anonymous usage and crash reports**. Non invia nomi di file, contenuti dei file né dati personali, e puoi cambiarla più tardi nelle Impostazioni.

### Gatekeeper {#gatekeeper}

L'app è firmata con un Apple Developer ID e notarizzata da Apple, quindi si apre come qualsiasi altra app per Mac. L'identità di firma è "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Per controllarla, esegui `codesign -dv --verbose=2 /Applications/SnapOtter.app` e leggi le righe `Authority` e `TeamIdentifier`. macOS potrebbe chiederti di confermare una volta che vuoi aprire un'app scaricata da internet. Se dice di non poter verificare l'app, il download è probabilmente danneggiato o alterato. Eliminalo, scaricalo di nuovo e [verificalo](#verify).

### Verifica il download {#verify}

Ogni release ha un file `SHA256SUMS` accanto agli installer. Usa il link con la versione dalla pagina di download, così il nome del file corrisponde al file dei checksum:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Confronta il risultato con la riga di quel file in `SHA256SUMS`. Anche il file dei checksum è firmato con [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); la chiave pubblica è la seconda riga del valore `current` decodificato da base64 in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) nel repository. La notarizzazione è il controllo di Apple stessa, quindi l'immagine disco non ha una firma minisign.

## Avvio e arresto {#startup-and-shutdown}

Dopo la configurazione, SnapOtter è pronto in circa 6-7 secondi da un avvio a freddo su un M2 Max (11 secondi sull'Air M4), e in circa 5-6 secondi (8 secondi sull'Air) se è stato usato di recente. Chiudendo con Cmd+Q tutto si ferma in modo pulito in circa 3 secondi. Lo stesso accade se spegni o riavvii il Mac.

Se manca la corrente o forzi un riavvio, puoi perdere le modifiche degli ultimi secondi. I file che hai terminato da un po' sono al sicuro.

## Aprire i file {#open-files}

SnapOtter compare nel menu **Open With** del Finder per i tipi di file accettati dai suoi strumenti. Aprire un file supportato in questo modo, con `open -a SnapOtter.app <file>`, o trascinarlo sull'icona di SnapOtter nel Dock porta la finestra in primo piano e carica il file in uno strumento adatto. Trascinare un file sulla finestra di SnapOtter usa invece l'area di rilascio dello strumento.

## Memoria e strumenti di IA {#memory-and-ai}

SnapOtter assegna alla propria macchina virtuale metà della memoria del tuo Mac, con un minimo di 4,5 GB e un massimo di 8 GB:

| Il tuo Mac | VM di SnapOtter |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB o più | 8 GB |

La memoria usata dalla VM le resta assegnata finché non chiudi SnapOtter. Su un Mac da 8 GB, chiudi SnapOtter quando hai finito.

Gli strumenti di IA girano sul processore del tuo Mac. Apple non dà alle macchine virtuali accesso alla GPU, quindi funzionano ma sono più lenti che su una scheda grafica. Il riconoscimento del testo (OCR) alla massima qualità funziona con i 4,5 GB, quindi va su ogni Mac supportato.

## Spazio su disco {#disk-space}

I tuoi file e i modelli di IA stanno in un'unica immagine disco, `~/Library/Application Support/SnapOtter/vm/data.img`. Il Finder la mostra da 256 GB, ma occupa solo lo spazio che SnapOtter ha scritto. Usa Ottieni informazioni e guarda "su disco". Dopo il primo avvio è circa 430 MiB, e installando i modelli OCR arriva a circa 860 MiB. Eliminando file in SnapOtter, lo spazio torna al tuo Mac. Le impostazioni della shell di SnapOtter, come porte salvate e controllo degli aggiornamenti, stanno in `~/Library/Application Support/SnapOtter/shell.json`, e i dati salvati del browser (firme, template, salvataggio automatico dell'editor) stanno in `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter controlla lo spazio libero del tuo Mac, non quello dell'immagine disco, perché è quello che si esaurisce. Sotto i 5 GB liberi mostra un avviso. Sotto i 2 GB ferma la VM prima che le scritture comincino a fallire, e la riavvia quando hai liberato spazio e hai scelto **Try again**.

## Backup {#backups}

SnapOtter esclude la propria cartella `vm/` da Time Machine, quindi la tua libreria salvata non viene copiata. Scarica tutto ciò che vuoi conservare, oppure copialo in un altro modo.

## Rete {#network}

La macchina virtuale può raggiungere internet, cosa che le serve per scaricare i modelli di IA. Nulla al di fuori del tuo Mac può raggiungere SnapOtter.

## Aggiornamenti {#updates}

SnapOtter controlla `dl.snapotter.com` per una nuova versione un minuto dopo l'avvio e poi una volta al giorno. La richiesta non porta alcun identificatore ed è separata dall'analisi: disattivala con **Check for Updates Automatically** nel menu SnapOtter e usa **Check for Updates…** quando vuoi. Quando c'è una nuova versione, SnapOtter chiede conferma prima di scaricare qualsiasi cosa. Controlla la firma del download, sostituisce l'app e si riavvia. Se qualcosa è ancora in esecuzione, come un job o un upload, chiede di nuovo prima del riavvio.

## Dove si trovano i dati {#where-things-live}

| Cosa | Dove |
|---|---|
| L'app | `/Applications/SnapOtter.app` |
| Runtime, i tuoi file, impostazioni | `~/Library/Application Support/SnapOtter/` (l'immagine disco è nella sua cartella `vm/`) |
| Log | `~/Library/Application Support/SnapOtter/logs/` |

## Risoluzione dei problemi {#troubleshooting}

- **"SnapOtter can't be opened"** al primo avvio: vedi [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: chiudi il programma che la usa e fai clic su **Try again**, oppure su **Use a different port**. Una nuova porta azzera le preferenze che la finestra conserva, come tema, lingua, firme salvate e salvataggio automatico dell'editor.
- **Qualsiasi altro problema**: la scheda dell'errore ha **Copy diagnostics**, che omette il tuo nome utente e la cartella home, e **Repair runtime**, che scarica di nuovo il runtime e conserva i tuoi file.

## Disinstallazione {#uninstall}

1. Chiudi SnapOtter.
2. Trascina SnapOtter da Applicazioni al Cestino.
3. Per eliminare anche i tuoi dati, scegli **Rimuovi i dati di SnapOtter…** dal menu SnapOtter prima di trascinare l'app nel Cestino, oppure rimuovi `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` e `~/Library/Preferences/com.snapotter.desktop.plist` dopo aver chiuso l'app. Trascinare solo l'app nel Cestino lo lascia al suo posto.
