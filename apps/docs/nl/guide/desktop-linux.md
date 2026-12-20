---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: d49511024a3b
i18n_hash_version: 2
---
# SnapOtter voor Linux {#snapotter-for-linux}

De desktop-app van SnapOtter draait dezelfde tools als de Docker-image, op uw eigen computer en zonder Docker. Ze is gebouwd voor 64-bits Intel- en AMD-Linux en getest op Ubuntu 24.04.

## Installeren {#install}

Er zijn drie manieren om te installeren, en het is steeds dezelfde app. Het `.deb` en de AppImage komen van de [downloadpagina](https://snapotter.com/download), de directe links zijn `https://dl.snapotter.com/latest/snapotter_amd64.deb` en `https://dl.snapotter.com/latest/SnapOtter.AppImage`. In de voorbeelden hieronder staan versienummers; gebruik de naam van het bestand dat u hebt opgeslagen.

- **`.deb` (aanbevolen)** voor Ubuntu, Debian en verwante distributies:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt-repository** als u wilt dat `apt upgrade` SnapOtter up-to-date houdt. Dit is optioneel: het installeren van het `.deb` voegt het niet toe. Op Ubuntu 24.04, Debian 12 en nieuwer:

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

  De sleutel staat alleen borg voor deze repository, omdat `Signed-By` hem aan precies deze ene bron koppelt. Om de repository niet meer te gebruiken, verwijdert u `/etc/apt/sources.list.d/snapotter.sources` en `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** voor andere distributies. Maak het uitvoerbaar en start het:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Als er `No suitable fusermount binary found` staat, installeert u FUSE 3 (`sudo apt install fuse3` op Ubuntu). Of start u het met `--appimage-extract-and-run`, dat bij elke start ongeveer 270 MB uitpakt naar `/tmp`.

## Eerste start {#first-run}

Bij de eerste start downloadt SnapOtter zijn runtime (ongeveer 2,5 GB), controleert de handtekening en het controlegetal en pakt het uit tot ongeveer 7,5 GB. Zorg voor ongeveer 15 GB vrije ruimte. Latere starts duren een paar seconden en hebben geen netwerk nodig.

De app controleert op nieuwe versies. Dat kunt u uitzetten in het SnapOtter-menu (zie [Updates](#updates)).

Het installatiescherm heeft een selectievakje **Share anonymous usage and crash reports**. Het verstuurt geen bestandsnamen, bestandsinhoud of persoonlijke gegevens, en u kunt het later wijzigen in de instellingen.

### De eenmalige toestemming (AppImage op Ubuntu 24.04 en nieuwer) {#sandbox-permission}

SnapOtter verwerkt uw bestanden in een sandbox (`bwrap`, uit het project bubblewrap). Ubuntu 24.04 en nieuwer beperken het soort sandbox dat hiervoor nodig is, dus er moet iets zijn dat het toestaat.

- Het `.deb` levert een eigen kopie van `bwrap` mee op `/usr/lib/snapotter/bwrap` en een AppArmor-profiel op `/usr/share/snapotter/snapotter-bwrap.apparmor`. Op systemen die de sandbox beperken (Ubuntu 24.04 en later) kopieert het pakket het profiel naar `/etc/apparmor.d/snapotter-bwrap` en laadt het voor u.
- De AppImage kan zelf geen bestanden systeembreed installeren, dus vraagt ze het één keer. Klik op **Add the permission** en voer uw wachtwoord in. Vanuit een terminal kunt u hetzelfde doen met:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Dit gebruikt `pkexec` om een kopie van `bwrap` op `/usr/local/lib/snapotter/bwrap` te plaatsen en installeert, wanneer de AppArmor van het systeem het profiel accepteert, het profiel op `/etc/apparmor.d/snapotter-bwrap-local`. Het profiel noemt dat ene bestand, dus `/usr/bin/bwrap` blijft even beperkt als voorheen.

Op distributies die de sandbox niet beperken, is geen van beide stappen nodig.

## Bestanden openen {#open-files}

SnapOtter verschijnt in het menu **Open With** van uw bestandsbeheerder voor de bestandstypen die zijn tools accepteren. Een ondersteund bestand op die manier openen, of het op de opdrachtregel meegeven met `snapotter <file>` of `./SnapOtter-<version>.AppImage <file>`, brengt het actieve venster naar voren en laadt het bestand in een passende tool. Een bestand naar het SnapOtter-venster slepen zet het in het uploadgebied van de geopende tool.

## Uw download controleren {#verify}

Elke release heeft naast de installatiebestanden een bestand `SHA256SUMS`, en het `.deb` en de AppImage hebben minisign-handtekeningen. Gebruik de links met versienummer van de [downloadpagina](https://snapotter.com/download), want het controlegetalbestand vermeldt bestandsnamen met versienummer (`snapotter_<version>_amd64.deb`, niet de alias `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Om het controlegetalbestand zelf te controleren, installeert u [minisign](https://jedisct1.github.io/minisign/) en voert u uit:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

De publieke sleutel is de tweede regel van de base64-gedecodeerde waarde `current` in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) in de repository. De app gebruikt dezelfde sleutel om haar runtime en haar updates te controleren. U kunt het `.deb` of de AppImage op dezelfde manier rechtstreeks verifiëren, met `<file>.minisig`.

## Updates {#updates}

SnapOtter vraagt een minuut na het opstarten en daarna eenmaal per dag bij `dl.snapotter.com` of er een nieuwe versie is. Het verzoek bevat geen identificatie en staat los van de analyse: zet het uit met **Check for Updates Automatically** in het SnapOtter-menu, en gebruik **Check for Updates…** wanneer u maar wilt. Is er een nieuwe versie, dan vraagt SnapOtter toestemming voordat het iets downloadt. De AppImage werkt zichzelf bij: SnapOtter controleert de handtekening van de download, vervangt het AppImage-bestand en start opnieuw, waarbij het eerst nogmaals vraagt als er nog iets draait. Een installatie via het `.deb` kan zichzelf zonder root niet vervangen, dus SnapOtter meldt de nieuwe versie en opent in plaats daarvan de downloadpagina.

## Waar alles staat {#where-things-live}

| Wat | Waar |
|---|---|
| Runtime, uw bestanden, instellingen | `~/.local/share/snapotter/` (uw bestanden en database staan in de map `data/`) |
| Logboeken | `~/.local/share/snapotter/logs/` |
| Bestanden die u uit de app downloadt | uw map Downloads |

Als `XDG_DATA_HOME` is ingesteld, is de map in plaats daarvan `$XDG_DATA_HOME/snapotter/`.

## Weinig schijfruimte {#low-disk}

SnapOtter houdt de vrije ruimte in de gaten op de plek waar uw gegevens staan. Onder 5 GB toont het een waarschuwing. Onder 2 GB stopt het de runtime voordat schrijfacties mislukken, en start het opnieuw zodra u ruimte hebt vrijgemaakt en **Try again** hebt gekozen.

## GPU {#gpu}

GPU-gebruik staat standaard aan. Met een geïnstalleerd NVIDIA-stuurprogramma geeft SnapOtter de GPU automatisch aan zijn AI-tools, en zonder stuurprogramma draaien ze op de CPU. Om de CPU af te dwingen, sluit u SnapOtter af, zet u `"gpu": "off"` in `~/.local/share/snapotter/shell.json` en start u het opnieuw.

## Wat de sandbox beschermt, en wat niet {#sandbox-limits}

- Alleen het eigen venster van SnapOtter kan de app gebruiken. Ze luistert uitsluitend op `127.0.0.1`, weigert verzoeken van webpagina's in uw browser en krijgt bij elke start een nieuwe sessiesleutel.
- De runtime is binnen de sandbox alleen-lezen, zodat een kwaadaardig bestand de programma's die later bestanden openen niet kan wijzigen.
- Ze beschermt niet tegen andere programma's die u onder uw eigen gebruikersaccount uitvoert. Die kunnen uw bestanden al lezen. Ze kunnen ook de sessiesleutel van de draaiende app lezen (uit `/proc/<pid>/environ`) en de databasewachtwoorden in `~/.local/share/snapotter/data/.embedded-db-secrets`.
- De processen van de sandbox behouden de groepslidmaatschappen van uw gebruiker. Dat doet er alleen toe voor de alleen-lezenweergaven van `/sys` en `resolv.conf` die de sandbox met de host deelt.

## Problemen oplossen {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): voer `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` uit, of installeer het pakket opnieuw.
- **"The permission couldn't be added"** (AppImage): probeer het opnieuw en controleer of er een polkit-authenticatieagent draait. Zonder die agent kan `pkexec` niet om uw wachtwoord vragen.
- **"Port 1349 is in use"**: sluit het programma dat de poort gebruikt en klik op **Try again**, of klik op **Use a different port**. Een nieuwe poort zet voorkeuren terug die het venster onthoudt, zoals thema, taal, opgeslagen handtekeningen en het automatisch opslaan van de editor.
- **Al het andere**: de foutkaart heeft **Copy diagnostics**, dat uw gebruikersnaam en thuismap weglaat, en **Repair runtime**, dat de runtime opnieuw downloadt en uw bestanden behoudt.

## Verwijderen {#uninstall}

Om de runtime, uw bestanden en instellingen vanuit de app te verwijderen, kiest u **SnapOtter-gegevens verwijderen…** in het SnapOtter-menu. Het vraagt om bevestiging, stopt SnapOtter, verwijdert de gegevens en vensteropslag en opent het configuratiescherm opnieuw.

Als u de app via een van de twee routes hieronder verwijdert, blijven uw bestanden in `~/.local/share/snapotter/` staan. Verwijder die map als u ze niet wilt bewaren.

- **`.deb`:** het pakket heet `snapotter` (het gedownloade bestand is `snapotter_<version>_amd64.deb`). Voer uit:

  ```bash
  sudo apt remove snapotter
  ```

  Dit verwijdert de app, haar kopie van `bwrap` en haar AppArmor-profiel.
- **AppImage:** start ze eenmaal met `--remove-sandbox-helper`. Ze vraagt om uw wachtwoord en verwijdert dan `/usr/local/lib/snapotter/bwrap` en `/etc/apparmor.d/snapotter-bwrap-local`. Verwijder daarna het AppImage-bestand. Als u het bestand eerst verwijdert, blijven beide achter, omdat niets anders ze opruimt.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
