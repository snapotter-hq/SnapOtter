---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 93a8be475d54
i18n_hash_version: 2
---
# SnapOtter voor Windows {#snapotter-for-windows}

De desktop-app van SnapOtter draait dezelfde tools als de Docker-image, op uw eigen pc en zonder Docker. Ze draait SnapOtter in WSL 2, het Windows Subsystem for Linux dat bij Windows zit, en alleen het SnapOtter-venster kan ermee praten. Ze is gebouwd voor 64-bits Intel- en AMD-pc's en getest op Windows 10 22H2 (build 19045).

## Vereisten {#requirements}

- Windows 11, of Windows 10 versie 2004 (build 19041) of nieuwer, op een x64-pc. Windows on Arm wordt nog niet ondersteund.
- WSL 2. Is dat niet geïnstalleerd, dan biedt SnapOtter aan het voor u te installeren (zie [Eerste start](#first-run)).
- Hardwarevirtualisatie ingeschakeld (Intel VT-x of AMD-V). Bij de meeste pc's staat die al aan.
- Ongeveer 16 GB vrije schijfruimte voor de eerste installatie: een download van 2,7 GB, de 8,4 GB waartoe die wordt uitgepakt en 5 GB werkruimte.
- 8 GB RAM of meer. Tekstherkenning (OCR) en de AI-tools hebben WSL met minimaal 4,5 GB nodig.

## Installeren {#install}

1. Download het installatieprogramma van de [downloadpagina](https://snapotter.com/download) (directe link: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) en open het. Het installeert alleen voor uw gebruiker en vraagt geen beheerdersrechten.
2. Open SnapOtter vanuit het Startmenu.

### SmartScreen {#smartscreen}

Het installatieprogramma is ondertekend met Azure Artifact Signing. Windows SmartScreen bouwt reputatie op per uitgever en per bestand, dus zolang een nieuwe release jong is, kan er nog "Windows protected your PC" of "unrecognized app" staan. Klik in dat geval met de rechtermuisknop op het installatieprogramma, open **Properties** en controleer op het tabblad **Digital Signatures** dat de handtekening geldig is en de ondertekenaar CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. is. Kies daarna **More info** en **Run anyway**. Om zeker te weten dat het bestand het door ons gepubliceerde is, [verifieert u eerst de download](#verify).

### Uw download controleren {#verify}

Elke release heeft naast de installatiebestanden een bestand `SHA256SUMS`. De downloadpagina linkt naar het installatieprogramma met versienummer, waarvan de naam overeenkomt met het controlegetalbestand. In PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Vergelijk het resultaat met de regel voor dat bestand in `SHA256SUMS`. Het controlegetalbestand is ook ondertekend met [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); de publieke sleutel is de tweede regel van de base64-gedecodeerde waarde `current` in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) in de repository.

## Eerste start {#first-run}

Bij de eerste start controleert SnapOtter uw pc, downloadt daarna zijn runtime (ongeveer 2,7 GB), controleert de handtekening en het controlegetal en pakt alles uit. Op onze testlaptop (een Intel Core i7-8550U met 16 GB RAM) duurde de hele eerste start ongeveer 4 minuten op een snel lokaal netwerk. Uw downloadsnelheid bepaalt het grootste deel daarvan.

De app controleert op nieuwe versies. Dat kunt u uitzetten in het SnapOtter-menu (zie [Updates](#updates)).

Het installatiescherm heeft een selectievakje **Share anonymous usage and crash reports**. Het verstuurt geen bestandsnamen, bestandsinhoud of persoonlijke gegevens, en u kunt het later wijzigen in de instellingen.

Als WSL nog niet is geïnstalleerd, toont SnapOtter een kaart **Install WSL**. Voor het installeren is beheerderstoestemming nodig, en daarna een herstart. Kies **Restart now**, of **Later** om zelf te herstarten. Nadat u opnieuw bent aangemeld, opent SnapOtter weer en gaat verder waar het was gebleven.

## Starten en afsluiten {#startup-and-shutdown}

Na de installatie is SnapOtter op de testlaptop na ongeveer 30 seconden klaar. Het venster sluiten stopt alles netjes in ongeveer 5 seconden.

## Bestanden openen {#open-files}

SnapOtter verschijnt in het menu **Open With** van Windows voor de bestandstypen die zijn tools accepteren. Een ondersteund bestand op die manier openen brengt het SnapOtter-venster naar voren en laadt het bestand in een passende tool, ook wanneer SnapOtter al actief is. Een bestand naar het SnapOtter-venster slepen zet het in het uploadgebied van de geopende tool.

## Geheugen en AI-tools {#memory-and-ai}

WSL heeft één geheugenlimiet, die al uw Linux-distributies en Docker Desktop delen. Die wordt ingesteld in `%USERPROFILE%\.wslconfig` en is standaard de helft van uw RAM. Heeft WSL minder dan 4,5 GB, dan toont SnapOtter een kaart die zegt dat OCR en de AI-tools niet werken. U kunt:

- **Let WSL use more memory.** SnapOtter wijzigt `.wslconfig` alleen als u het vakje aanvinkt waarmee u bevestigt dat u begrijpt dat WSL opnieuw wordt gestart. Die herstart stopt uw andere Linux-distributies en Docker Desktop kort. SnapOtter maakt eerst naast het bestand een back-up (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Al het andere werkt.

Om het zelf te wijzigen, zet u `memory=` onder `[wsl2]` in `%USERPROFILE%\.wslconfig` en voert u daarna `wsl --shutdown` uit:

```ini
[wsl2]
memory=6GB
```

OCR werkte op de testlaptop met 16 GB, waar WSL 12 GB kon gebruiken.

## Wat u in Windows ziet {#what-youll-see}

- Een Linux-distributie genaamd **SnapOtter** verschijnt in de profielenlijst van Windows Terminal en onder **Linux** in Verkenner. Ze bevat de SnapOtter-runtime en uw bestanden. Laat haar staan: als u haar verwijdert, verwijdert u uw SnapOtter-bibliotheek.
- SnapOtter raakt alleen zijn eigen distributie aan. Het start, stopt of wijzigt uw andere distributies niet, behalve de WSL-herstart waarmee u op de geheugenkaart akkoord gaat.
- De distributie kan uw C:-schijf niet bereiken of Windows-programma's starten. SnapOtter zet beide voor haar uit.

## Schijfruimte {#disk-space}

De SnapOtter-distributie bewaart alles op één virtuele schijf, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, die groeit naarmate u SnapOtter gebruikt. SnapOtter markeert die schijf als sparse, zodat Windows ruimte terugkrijgt als er bestanden in worden verwijderd. WSL staat dat alleen toe zolang de schijf niet in gebruik is. Houdt een andere distributie of Docker Desktop WSL draaiende, dan gebeurt het de eerste keer dat WSL verder inactief is. WSL noemt sparse-schijven experimenteel.

## Updates {#updates}

SnapOtter vraagt een minuut na het opstarten en daarna eenmaal per dag bij `dl.snapotter.com` of er een nieuwe versie is. Het verzoek bevat geen identificatie en staat los van de analyse: zet het uit met **Check for Updates Automatically** in het SnapOtter-menu, en gebruik **Check for Updates…** wanneer u maar wilt. Is er een nieuwe versie, dan vraagt SnapOtter toestemming voordat het iets downloadt. Het controleert de handtekening van de download, voert het installatieprogramma uit, en SnapOtter start weer op als het klaar is. Draait er nog iets, zoals een taak of een upload, dan vraagt het eerst nogmaals. Uw bibliotheek blijft in de SnapOtter-distributie.

## Weinig schijfruimte {#low-disk}

SnapOtter controleert de vrije ruimte op de schijf waarop zijn gegevens staan. Onder 5 GB toont het een waarschuwing. Onder 2 GB stopt het de runtime voordat schrijfacties mislukken, en start het opnieuw zodra u ruimte hebt vrijgemaakt en **Try again** hebt gekozen.

## Waar alles staat {#where-things-live}

| Wat | Waar |
|---|---|
| De app, logboeken en instellingen | `%LOCALAPPDATA%\SnapOtter\` |
| Runtime en uw bestanden | de WSL-schijf in `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Bestanden die u uit de app downloadt | uw map Downloads |

## Wat het beschermt, en wat niet {#security-limits}

- Alleen het eigen venster van SnapOtter kan de app gebruiken. Ze luistert uitsluitend op `127.0.0.1`, weigert verzoeken van webpagina's in uw browser en krijgt bij elke start een nieuwe sessiesleutel.
- Andere Windows-gebruikersaccounts op de pc kunnen haar zonder die sleutel niet gebruiken, en WSL-distributies behoren toe aan de gebruiker die ze heeft gemaakt.
- Het beschermt niet tegen andere programma's die u onder uw eigen gebruikersaccount uitvoert. Die kunnen uw bestanden al lezen en de SnapOtter-distributie openen met `wsl -d SnapOtter`, waarmee ze de runtime, uw bibliotheek, de sessiesleutel van de draaiende app en de databasewachtwoorden krijgen.

## Problemen oplossen {#troubleshooting}

- **"Windows protected your PC"** bij het openen van het installatieprogramma: zie [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter heeft Windows 10 versie 2004 (build 19041) of nieuwer nodig. Installeer de nieuwste Windows-updates en open SnapOtter daarna opnieuw.
- **"SnapOtter doesn't run on Windows on Arm yet"**: de app heeft een x64-pc nodig. U kunt SnapOtter op een andere computer nog wel met [Docker](/nl/guide/getting-started) draaien.
- **"Turn on virtualization to run SnapOtter"**: herstart naar de firmware-instellingen van uw pc (vaak F2, F10, Del of Esc direct na het inschakelen), zet Intel Virtualization Technology (VT-x), AMD-V of SVM Mode aan en open SnapOtter daarna opnieuw. Staat het al aan, open dan "Turn Windows features on or off" en controleer Virtual Machine Platform.
- **"WSL still isn't ready"** na de herstart: open PowerShell als beheerder, voer `wsl --install --no-distribution` uit, herstart als Windows daarom vraagt en open SnapOtter daarna opnieuw.
- **"WSL localhost forwarding is off"**: uw `%USERPROFILE%\.wslconfig` bevat `localhostForwarding=false`, dus het venster kan SnapOtter in WSL niet bereiken. Wijzig het naar de onderstaande regels, voer `wsl --shutdown` uit en kies daarna **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: zie [Geheugen en AI-tools](#memory-and-ai).
- **"Port 1349 is in use"**: sluit het programma dat de poort gebruikt en klik op **Try again**, of klik op **Use a different port**. Een nieuwe poort zet voorkeuren terug die het venster onthoudt, zoals thema, taal, opgeslagen handtekeningen en het automatisch opslaan van de editor.
- **Al het andere**: de foutkaart heeft **Copy diagnostics**, dat uw gebruikersnaam en thuismap weglaat, en **Repair runtime**, dat de runtime opnieuw downloadt en uw bestanden behoudt.

## Verwijderen {#uninstall}

Om de runtime, bestanden en instellingen te verwijderen terwijl de app is geïnstalleerd, kiest u **SnapOtter-gegevens verwijderen…** in het SnapOtter-menu. Het vraagt om bevestiging, stopt SnapOtter, verwijdert de SnapOtter-distributie en haar schijf en opent het configuratiescherm opnieuw. Uw andere distributies worden niet aangeraakt.

Open **Settings > Apps**, selecteer **SnapOtter** en kies **Uninstall**. Het verwijderprogramma vraagt of de toepassingsgegevens moeten worden verwijderd:

- Laat het vakje uitgevinkt om uw bibliotheek te behouden. De SnapOtter-distributie en haar schijf blijven staan, en SnapOtter opnieuw installeren pakt ze weer op.
- Vink het aan om alles te verwijderen, inclusief de SnapOtter-distributie en haar schijf. Uw andere distributies worden niet aangeraakt.
