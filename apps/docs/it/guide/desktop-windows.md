---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 661c1b36a4be
i18n_hash_version: 2
---
# SnapOtter per Windows {#snapotter-for-windows}

L'app desktop di SnapOtter esegue gli stessi strumenti dell'immagine Docker sul tuo PC, senza Docker. Fa girare SnapOtter dentro WSL 2, il Sottosistema Windows per Linux incluso in Windows, e solo la finestra di SnapOtter può comunicare con esso. È pensata per PC a 64 bit Intel e AMD ed è testata su Windows 10 22H2 (build 19045).

## Requisiti {#requirements}

- Windows 11, oppure Windows 10 versione 2004 (build 19041) o successiva, su un PC x64. Windows su Arm non è ancora supportato.
- WSL 2. Se non è installato, SnapOtter si offre di installarlo per te (vedi [Primo avvio](#first-run)).
- Virtualizzazione hardware attiva (Intel VT-x o AMD-V). Sulla maggior parte dei PC è già attiva.
- Circa 16 GB di spazio libero su disco per la prima configurazione: 2,7 GB di download, i 8,4 GB in cui si decomprime e 5 GB di margine di lavoro.
- 8 GB di RAM o più. Il riconoscimento del testo (OCR) e gli strumenti di IA richiedono che WSL abbia almeno 4,5 GB.

## Installazione {#install}

1. Scarica l'installer dalla [pagina di download](https://snapotter.com/download) (link diretto: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) e aprilo. Si installa solo per il tuo utente e non chiede i diritti di amministratore.
2. Apri SnapOtter dal menu Start.

### SmartScreen {#smartscreen}

L'installer è firmato con Azure Artifact Signing. Windows SmartScreen costruisce la reputazione per editore e per file, quindi finché una nuova release è recente potrebbe ancora mostrare "Windows ha protetto il PC" o "app non riconosciuta". In tal caso, fai clic con il pulsante destro sull'installer, apri **Properties** e controlla nella scheda **Digital Signatures** che la firma sia valida e che il firmatario sia CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Poi seleziona **More info** e **Run anyway**. Per essere sicuro che il file sia quello che abbiamo pubblicato, [verifica prima il download](#verify).

### Verifica il download {#verify}

Ogni release ha un file `SHA256SUMS` accanto agli installer. La pagina di download rimanda all'installer con la versione, il cui nome corrisponde al file dei checksum. In PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Confronta il risultato con la riga di quel file in `SHA256SUMS`. Anche il file dei checksum è firmato con [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); la chiave pubblica è la seconda riga del valore `current` decodificato da base64 in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) nel repository.

## Primo avvio {#first-run}

Al primo avvio SnapOtter controlla il tuo PC, poi scarica il proprio runtime (circa 2,7 GB), ne controlla firma e checksum e lo decomprime. Sul nostro portatile di prova (un Intel Core i7-8550U con 16 GB di RAM) l'intero primo avvio ha richiesto circa 4 minuti su una rete locale veloce. La maggior parte del tempo dipende dalla velocità del tuo download.

L'app cerca nuove versioni. Puoi disattivare il controllo dal menu SnapOtter (vedi [Aggiornamenti](#updates)).

Nella schermata di configurazione c'è la casella **Share anonymous usage and crash reports**. Non invia nomi di file, contenuti dei file né dati personali, e puoi cambiarla più tardi nelle Impostazioni.

Se WSL non è ancora installato, SnapOtter mostra una scheda **Install WSL**. L'installazione chiede il permesso di amministratore e poi richiede un riavvio. Scegli **Restart now**, oppure **Later** per riavviare tu stesso. Dopo aver rieffettuato l'accesso, SnapOtter si riapre e riprende da dove era rimasto.

## Avvio e arresto {#startup-and-shutdown}

Dopo la configurazione, SnapOtter è pronto in circa 30 secondi sul portatile di prova. Chiudendo la finestra tutto si ferma in modo pulito in circa 5 secondi.

## Aprire i file {#open-files}

SnapOtter compare nel menu **Open With** di Windows per i tipi di file accettati dai suoi strumenti. Aprire un file supportato in questo modo porta la finestra di SnapOtter in primo piano e carica il file in uno strumento adatto, anche quando SnapOtter è già in esecuzione. Trascinare un file sulla finestra di SnapOtter lo inserisce nell'area di caricamento dello strumento aperto.

## Memoria e strumenti di IA {#memory-and-ai}

WSL ha un solo limite di memoria, condiviso da tutte le tue distribuzioni Linux e da Docker Desktop. Si imposta in `%USERPROFILE%\.wslconfig` e per impostazione predefinita è metà della tua RAM. Se WSL ha meno di 4,5 GB, SnapOtter mostra una scheda che avvisa che OCR e strumenti di IA non funzioneranno. Puoi:

- **Let WSL use more memory.** SnapOtter modifica `.wslconfig` solo se spunti la casella che dice che hai capito che WSL verrà riavviato. Quel riavvio ferma per un attimo le tue altre distribuzioni Linux e Docker Desktop. SnapOtter prima salva una copia di backup del file accanto ad esso (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Tutto il resto funziona.

Per cambiarlo tu stesso, imposta `memory=` sotto `[wsl2]` in `%USERPROFILE%\.wslconfig`, poi esegui `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

L'OCR ha funzionato sul portatile di prova da 16 GB, dove WSL poteva usare 12 GB.

## Cosa vedrai in Windows {#what-youll-see}

- Una distribuzione Linux chiamata **SnapOtter** compare nell'elenco dei profili di Windows Terminal e sotto **Linux** in Esplora file. Contiene il runtime di SnapOtter e i tuoi file. Lasciala dov'è: rimuoverla elimina la tua libreria di SnapOtter.
- SnapOtter tocca solo la propria distribuzione. Non avvia, ferma né modifica le tue altre distribuzioni, tranne il riavvio di WSL che accetti nella scheda della memoria.
- La distribuzione non può raggiungere il tuo disco C: né avviare programmi Windows. SnapOtter disattiva entrambe le cose.

## Spazio su disco {#disk-space}

La distribuzione SnapOtter tiene tutto su un unico disco virtuale, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, che cresce man mano che usi SnapOtter. SnapOtter lo contrassegna come sparso (sparse), così Windows recupera spazio quando i file al suo interno vengono eliminati. WSL lo consente solo quando il disco non è in uso, quindi se un'altra distribuzione o Docker Desktop tiene WSL in esecuzione, succede la prima volta che WSL è altrimenti inattivo. WSL definisce sperimentali i dischi sparsi.

## Aggiornamenti {#updates}

SnapOtter controlla `dl.snapotter.com` per una nuova versione un minuto dopo l'avvio e poi una volta al giorno. La richiesta non porta alcun identificatore ed è separata dall'analisi: disattivala con **Check for Updates Automatically** nel menu SnapOtter e usa **Check for Updates…** quando vuoi. Quando c'è una nuova versione, SnapOtter chiede conferma prima di scaricare qualsiasi cosa. Controlla la firma del download, esegue l'installer e SnapOtter riparte quando ha finito. Se qualcosa è ancora in esecuzione, come un job o un upload, chiede di nuovo prima. La tua libreria resta nella distribuzione SnapOtter.

## Poco spazio su disco {#low-disk}

SnapOtter controlla lo spazio libero sull'unità che contiene i suoi dati. Sotto i 5 GB mostra un avviso. Sotto i 2 GB ferma il runtime prima che le scritture comincino a fallire, e lo riavvia quando hai liberato spazio e hai scelto **Try again**.

## Dove si trovano i dati {#where-things-live}

| Cosa | Dove |
|---|---|
| L'app, i log e le impostazioni | `%LOCALAPPDATA%\SnapOtter\` |
| Runtime e i tuoi file | il disco WSL in `%LOCALAPPDATA%\SnapOtter\wsl\` |
| File scaricati dall'app | la tua cartella Download |

## Cosa protegge e cosa no {#security-limits}

- Solo la finestra di SnapOtter può usare l'app. Ascolta solo su `127.0.0.1`, rifiuta le richieste dalle pagine web nel tuo browser e riceve una nuova chiave di sessione a ogni avvio.
- Gli altri account utente Windows sul PC non possono usarla senza quella chiave, e le distribuzioni WSL appartengono all'utente che le ha create.
- Non protegge dagli altri programmi che esegui con il tuo utente. Quelli possono già leggere i tuoi file e possono aprire la distribuzione SnapOtter con `wsl -d SnapOtter`, ottenendo il runtime, la tua libreria, la chiave di sessione dell'app in esecuzione e le password del database.

## Risoluzione dei problemi {#troubleshooting}

- **"Windows protected your PC"** quando apri l'installer: vedi [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter richiede Windows 10 versione 2004 (build 19041) o successiva. Installa gli ultimi aggiornamenti di Windows, poi riapri SnapOtter.
- **"SnapOtter doesn't run on Windows on Arm yet"**: l'app richiede un PC x64. Puoi comunque usare SnapOtter con [Docker](/it/guide/getting-started) su un altro computer.
- **"Turn on virtualization to run SnapOtter"**: riavvia nelle impostazioni del firmware del PC (spesso F2, F10, Canc o Esc subito dopo l'accensione), attiva Intel Virtualization Technology (VT-x), AMD-V o SVM Mode, poi riapri SnapOtter. Se è già attiva, apri "Turn Windows features on or off" e controlla Virtual Machine Platform.
- **"WSL still isn't ready"** dopo il riavvio: apri PowerShell come amministratore, esegui `wsl --install --no-distribution`, riavvia se Windows lo chiede, poi riapri SnapOtter.
- **"WSL localhost forwarding is off"**: il tuo `%USERPROFILE%\.wslconfig` contiene `localhostForwarding=false`, quindi la finestra non può raggiungere SnapOtter dentro WSL. Cambialo con le righe qui sotto, esegui `wsl --shutdown`, poi scegli **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: vedi [Memoria e strumenti di IA](#memory-and-ai).
- **"Port 1349 is in use"**: chiudi il programma che la usa e fai clic su **Try again**, oppure su **Use a different port**. Una nuova porta azzera le preferenze che la finestra conserva, come tema, lingua, firme salvate e salvataggio automatico dell'editor.
- **Qualsiasi altro problema**: la scheda dell'errore ha **Copy diagnostics**, che omette il tuo nome utente e la cartella home, e **Repair runtime**, che scarica di nuovo il runtime e conserva i tuoi file.

## Disinstallazione {#uninstall}

Per rimuovere l'ambiente di esecuzione, i file e le impostazioni mentre l'app è installata, scegli **Rimuovi i dati di SnapOtter…** dal menu SnapOtter. Chiede conferma, arresta SnapOtter, elimina la distribuzione SnapOtter e il suo disco e riapre la schermata di configurazione. Le tue altre distribuzioni non vengono toccate.

Apri **Settings > Apps**, seleziona **SnapOtter** e scegli **Uninstall**. Il programma di disinstallazione chiede se eliminare i dati dell'applicazione:

- Lascia la casella deselezionata per conservare la tua libreria. La distribuzione SnapOtter e il suo disco restano, e reinstallando SnapOtter vengono recuperati.
- Selezionala per rimuovere tutto, compresi la distribuzione SnapOtter e il suo disco. Le tue altre distribuzioni non vengono toccate.
