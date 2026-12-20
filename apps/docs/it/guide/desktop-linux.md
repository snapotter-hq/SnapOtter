---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 060e0a6e323b
i18n_hash_version: 2
---
# SnapOtter per Linux {#snapotter-for-linux}

L'app desktop di SnapOtter esegue gli stessi strumenti dell'immagine Docker sul tuo computer, senza Docker. È pensata per Linux a 64 bit su Intel e AMD ed è testata su Ubuntu 24.04.

## Installazione {#install}

Ci sono tre modi per installarla, ma l'app è la stessa. Il `.deb` e l'AppImage si scaricano dalla [pagina di download](https://snapotter.com/download), e i link diretti sono `https://dl.snapotter.com/latest/snapotter_amd64.deb` e `https://dl.snapotter.com/latest/SnapOtter.AppImage`. Negli esempi qui sotto compaiono i numeri di versione: usa il nome del file che hai salvato.

- **`.deb` (consigliato)** per Ubuntu, Debian e derivate:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **Repository apt** se vuoi che `apt upgrade` mantenga SnapOtter aggiornato. È facoltativo: installare il `.deb` non lo aggiunge. Su Ubuntu 24.04, Debian 12 e successive:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  La chiave garantisce solo per questo repository, perché `Signed-By` la lega a questa unica fonte. Per smettere di usare il repository, elimina `/etc/apt/sources.list.d/snapotter.sources` e `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** per le altre distribuzioni. Rendila eseguibile e avviala:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Se compare `No suitable fusermount binary found`, installa FUSE 3 (`sudo apt install fuse3` su Ubuntu). Oppure avviala con `--appimage-extract-and-run`, che a ogni avvio estrae circa 270 MB in `/tmp`.

## Primo avvio {#first-run}

Al primo avvio SnapOtter scarica il proprio runtime (circa 2,5 GB), ne controlla firma e checksum e lo decomprime fino a circa 7,5 GB. Servono circa 15 GB liberi. Gli avvii successivi richiedono pochi secondi e non usano la rete.

L'app cerca nuove versioni. Puoi disattivare il controllo dal menu SnapOtter (vedi [Aggiornamenti](#updates)).

Nella schermata di configurazione c'è la casella **Share anonymous usage and crash reports**. Non invia nomi di file, contenuti dei file né dati personali, e puoi cambiarla più tardi nelle Impostazioni.

### L'autorizzazione una tantum (AppImage su Ubuntu 24.04 e successive) {#sandbox-permission}

SnapOtter elabora i tuoi file dentro una sandbox (`bwrap`, dal progetto bubblewrap). Ubuntu 24.04 e successive limitano il tipo di sandbox necessario, quindi qualcosa deve concederla.

- Il `.deb` include una propria copia di `bwrap` in `/usr/lib/snapotter/bwrap` e un profilo AppArmor in `/usr/share/snapotter/snapotter-bwrap.apparmor`. Sui sistemi che limitano la sandbox (Ubuntu 24.04 e successivi), il pacchetto copia il profilo in `/etc/apparmor.d/snapotter-bwrap` e lo carica per te.
- L'AppImage non può installare file a livello di sistema da sola, quindi lo chiede una volta. Fai clic su **Add the permission** e inserisci la password. Da terminale puoi fare lo stesso con:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Usa `pkexec` per mettere una copia di `bwrap` in `/usr/local/lib/snapotter/bwrap` e, quando l'AppArmor del sistema accetta il profilo, lo installa in `/etc/apparmor.d/snapotter-bwrap-local`. Il profilo nomina solo quel file, quindi `/usr/bin/bwrap` resta limitato come prima.

Sulle distribuzioni che non limitano la sandbox, nessuno dei due passaggi è necessario.

## Aprire i file {#open-files}

SnapOtter compare nel menu **Open With** del tuo gestore di file per i tipi di file accettati dai suoi strumenti. Aprire un file supportato in questo modo, o passarlo da riga di comando con `snapotter <file>` o `./SnapOtter-<version>.AppImage <file>`, porta la finestra in esecuzione in primo piano e carica il file in uno strumento adatto. Trascinare un file sulla finestra di SnapOtter lo inserisce nell'area di caricamento dello strumento aperto.

## Verifica il download {#verify}

Ogni release ha un file `SHA256SUMS` accanto agli installer, e il `.deb` e l'AppImage hanno firme minisign. Usa i link con la versione dalla [pagina di download](https://snapotter.com/download), perché il file dei checksum elenca nomi di file con la versione (`snapotter_<version>_amd64.deb`, non l'alias `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Per controllare il file dei checksum stesso, installa [minisign](https://jedisct1.github.io/minisign/) ed esegui:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

La chiave pubblica è la seconda riga del valore `current` decodificato da base64 in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) nel repository. L'app usa la stessa chiave per verificare il proprio runtime e i propri aggiornamenti. Puoi verificare allo stesso modo anche il `.deb` o l'AppImage direttamente, usando `<file>.minisig`.

## Aggiornamenti {#updates}

SnapOtter controlla `dl.snapotter.com` per una nuova versione un minuto dopo l'avvio e poi una volta al giorno. La richiesta non porta alcun identificatore ed è separata dall'analisi: disattivala con **Check for Updates Automatically** nel menu SnapOtter e usa **Check for Updates…** quando vuoi. Quando c'è una nuova versione, SnapOtter chiede conferma prima di scaricare qualsiasi cosa. L'AppImage si aggiorna da sola: SnapOtter controlla la firma del download, sostituisce il file AppImage e si riavvia, chiedendo di nuovo conferma prima se qualcosa è ancora in esecuzione. Un'installazione con `.deb` non può sostituirsi senza privilegi di root, quindi SnapOtter ti avvisa della nuova versione e apre la pagina di download.

## Dove si trovano i dati {#where-things-live}

| Cosa | Dove |
|---|---|
| Runtime, i tuoi file, impostazioni | `~/.local/share/snapotter/` (i tuoi file e il database sono nella sua cartella `data/`) |
| Log | `~/.local/share/snapotter/logs/` |
| File scaricati dall'app | la tua cartella Download |

Se `XDG_DATA_HOME` è impostata, la cartella è invece `$XDG_DATA_HOME/snapotter/`.

## Poco spazio su disco {#low-disk}

SnapOtter tiene d'occhio lo spazio libero dove si trovano i tuoi dati. Sotto i 5 GB mostra un avviso. Sotto i 2 GB ferma il runtime prima che le scritture comincino a fallire, e lo riavvia quando hai liberato spazio e hai scelto **Try again**.

## GPU {#gpu}

L'uso della GPU è attivo per impostazione predefinita. Con un driver NVIDIA installato, SnapOtter affida automaticamente la GPU ai suoi strumenti di IA; senza, li esegue sulla CPU. Per forzare la CPU, chiudi SnapOtter, imposta `"gpu": "off"` in `~/.local/share/snapotter/shell.json` e riavvialo.

## Cosa protegge la sandbox e cosa no {#sandbox-limits}

- Solo la finestra di SnapOtter può usare l'app. Ascolta solo su `127.0.0.1`, rifiuta le richieste dalle pagine web nel tuo browser e riceve una nuova chiave di sessione a ogni avvio.
- Dentro la sandbox il runtime è in sola lettura, quindi un file ostile non può modificare i programmi che aprono i file successivi.
- Non protegge dagli altri programmi che esegui con il tuo utente. Quelli possono già leggere i tuoi file. Possono anche leggere la chiave di sessione dell'app in esecuzione (da `/proc/<pid>/environ`) e le password del database in `~/.local/share/snapotter/data/.embedded-db-secrets`.
- I processi della sandbox mantengono le appartenenze ai gruppi del tuo utente. Conta solo per le viste in sola lettura di `/sys` e `resolv.conf` che la sandbox condivide con l'host.

## Risoluzione dei problemi {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): esegui `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`, oppure reinstalla il pacchetto.
- **"The permission couldn't be added"** (AppImage): riprova e controlla che sia in esecuzione un agente di autenticazione polkit. Senza, `pkexec` non può chiederti la password.
- **"Port 1349 is in use"**: chiudi il programma che la usa e fai clic su **Try again**, oppure su **Use a different port**. Una nuova porta azzera le preferenze che la finestra conserva, come tema, lingua, firme salvate e salvataggio automatico dell'editor.
- **Qualsiasi altro problema**: la scheda dell'errore ha **Copy diagnostics**, che omette il tuo nome utente e la cartella home, e **Repair runtime**, che scarica di nuovo il runtime e conserva i tuoi file.

## Disinstallazione {#uninstall}

Per eliminare l'ambiente di esecuzione, i tuoi file e le impostazioni dall'interno dell'app, scegli **Rimuovi i dati di SnapOtter…** dal menu SnapOtter. Chiede conferma, arresta SnapOtter, elimina i suoi dati e l'archivio della finestra e riapre la schermata di configurazione.

Se rimuovi l'app con una delle due strade sotto, i tuoi file restano in `~/.local/share/snapotter/`. Elimina quella cartella se non li vuoi più.

- **`.deb`:** il pacchetto si chiama `snapotter` (il file scaricato è `snapotter_<version>_amd64.deb`). Esegui:

  ```bash
  sudo apt remove snapotter
  ```

  Rimuove l'app, la sua copia di `bwrap` e il suo profilo AppArmor.
- **AppImage:** avviala una volta con `--remove-sandbox-helper`. Chiede la password, poi elimina `/usr/local/lib/snapotter/bwrap` e `/etc/apparmor.d/snapotter-bwrap-local`. Dopodiché elimina il file AppImage. Se elimini prima il file, quei due restano, perché nient'altro li rimuove.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
