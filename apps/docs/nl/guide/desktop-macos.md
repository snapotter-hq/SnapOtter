---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 87960f03d287
i18n_hash_version: 2
---
# SnapOtter voor Mac {#snapotter-for-mac}

De desktop-app van SnapOtter draait dezelfde tools als de Docker-image, op uw eigen Mac en zonder Docker. Ze draait SnapOtter in een kleine virtuele Linux-machine die het Virtualization-framework van Apple levert, en alleen het SnapOtter-venster kan ermee praten. Ze is gebouwd voor Apple silicon (M1 of nieuwer) en vereist macOS 14 of nieuwer. Ze is getest op macOS 26. Intel-Macs worden niet ondersteund.

## Installeren {#install}

1. Download de schijfkopie van de [downloadpagina](https://snapotter.com/download) (directe link: `https://dl.snapotter.com/latest/SnapOtter.dmg`), open die en sleep SnapOtter naar Programma's.
2. Open SnapOtter. Bij de eerste start wordt de runtime gedownload (ongeveer 0,9 GB), worden de handtekening en het controlegetal gecontroleerd en wordt alles uitgepakt tot ongeveer 5,1 GB. Op onze test-Macs duurde dat uitpakken na de download 24 seconden op een M2 Max en 39 seconden op een M4 MacBook Air. Zorg voor ongeveer 11 GB vrije schijfruimte.

De app controleert op nieuwe versies. Dat kunt u uitzetten in het SnapOtter-menu (zie [Updates](#updates)).

Het installatiescherm heeft een selectievakje **Share anonymous usage and crash reports**. Het verstuurt geen bestandsnamen, bestandsinhoud of persoonlijke gegevens, en u kunt het later wijzigen in de instellingen.

### Gatekeeper {#gatekeeper}

De app is ondertekend met een Apple Developer ID en door Apple genotariseerd, dus ze opent zoals elke andere Mac-app. De ondertekeningsidentiteit is "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Om dit te controleren voert u `codesign -dv --verbose=2 /Applications/SnapOtter.app` uit en leest u de regels `Authority` en `TeamIdentifier`. macOS kan eenmalig vragen te bevestigen dat u een app wilt openen die van internet is gedownload. Meldt het dat de app niet kan worden geverifieerd, dan is de download waarschijnlijk beschadigd of gewijzigd. Verwijder hem, download hem opnieuw en [verifieer hem](#verify).

### Uw download controleren {#verify}

Elke release heeft naast de installatiebestanden een bestand `SHA256SUMS`. Gebruik de link met versienummer van de downloadpagina, zodat de bestandsnaam overeenkomt met het controlegetalbestand:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Vergelijk het resultaat met de regel voor dat bestand in `SHA256SUMS`. Het controlegetalbestand is ook ondertekend met [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); de publieke sleutel is de tweede regel van de base64-gedecodeerde waarde `current` in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) in de repository. Notarisatie is de eigen controle van Apple, dus de schijfkopie zelf heeft geen minisign-handtekening.

## Starten en afsluiten {#startup-and-shutdown}

Na de installatie is SnapOtter op een M2 Max bij een koude start na ongeveer 6 tot 7 seconden klaar (11 seconden op de M4 Air), en na ongeveer 5 tot 6 seconden (8 seconden op de Air) als het onlangs heeft gedraaid. Afsluiten met Cmd+Q stopt alles netjes in ongeveer 3 seconden. Uw Mac afsluiten of herstarten doet hetzelfde.

Als de stroom uitvalt of u een herstart afdwingt, kunt u de wijzigingen van de laatste seconden kwijtraken. Bestanden die u een tijd geleden hebt afgerond, zijn veilig.

## Bestanden openen {#open-files}

SnapOtter verschijnt in het menu **Open With** van Finder voor de bestandstypen die zijn tools accepteren. Een ondersteund bestand op die manier openen, met `open -a SnapOtter.app <file>`, of het naar het SnapOtter-pictogram in de Dock slepen brengt het venster naar voren en laadt het bestand in een passende tool. Een bestand naar het SnapOtter-venster slepen gebruikt in plaats daarvan het neerzetgebied van de tool.

## Geheugen en AI-tools {#memory-and-ai}

SnapOtter geeft zijn virtuele machine de helft van het geheugen van uw Mac, minimaal 4,5 GB en maximaal 8 GB:

| Uw Mac | VM van SnapOtter |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB of meer | 8 GB |

Geheugen dat de VM heeft gebruikt, blijft bij de VM tot u SnapOtter afsluit. Sluit SnapOtter op een Mac met 8 GB af als u er klaar mee bent.

AI-tools draaien op de processor van uw Mac. Apple geeft virtuele machines geen toegang tot de GPU, dus ze werken, maar zijn trager dan op een videokaart. Tekstherkenning (OCR) in de hoogste kwaliteit werkt met 4,5 GB, dus op elke ondersteunde Mac.

## Schijfruimte {#disk-space}

Uw bestanden en AI-modellen staan in één schijfkopie, `~/Library/Application Support/SnapOtter/vm/data.img`. Finder toont die als 256 GB, maar ze neemt alleen de ruimte in die SnapOtter heeft beschreven. Gebruik Info opvragen en kijk bij "op schijf". Na de eerste start is het ongeveer 430 MiB, en na het installeren van de OCR-modellen ongeveer 860 MiB. Bestanden verwijderen in SnapOtter geeft de ruimte terug aan uw Mac. De shell-instellingen van SnapOtter, zoals opgeslagen poorten en updatecontroles, staan in `~/Library/Application Support/SnapOtter/shell.json`, en opgeslagen browsergegevens (handtekeningen, sjablonen, automatisch opslaan van de editor) staan in `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter controleert de vrije ruimte van uw Mac, niet die van de schijfkopie, want dat is het getal dat opraakt. Onder 5 GB vrij toont het een waarschuwing. Onder 2 GB stopt het de VM voordat schrijfacties mislukken, en start het opnieuw zodra u ruimte hebt vrijgemaakt en **Try again** hebt gekozen.

## Back-ups {#backups}

SnapOtter sluit zijn map `vm/` uit van Time Machine, dus uw opgeslagen bibliotheek wordt niet geback-upt. Download alles wat u wilt bewaren, of kopieer het op een andere manier weg.

## Netwerk {#network}

De virtuele machine kan het internet bereiken, wat nodig is om AI-modellen te downloaden. Niets buiten uw Mac kan SnapOtter bereiken.

## Updates {#updates}

SnapOtter vraagt een minuut na het opstarten en daarna eenmaal per dag bij `dl.snapotter.com` of er een nieuwe versie is. Het verzoek bevat geen identificatie en staat los van de analyse: zet het uit met **Check for Updates Automatically** in het SnapOtter-menu, en gebruik **Check for Updates…** wanneer u maar wilt. Is er een nieuwe versie, dan vraagt SnapOtter toestemming voordat het iets downloadt. Het controleert de handtekening van de download, vervangt de app en start opnieuw. Draait er nog iets, zoals een taak of een upload, dan vraagt het vóór de herstart nogmaals.

## Waar alles staat {#where-things-live}

| Wat | Waar |
|---|---|
| De app | `/Applications/SnapOtter.app` |
| Runtime, uw bestanden, instellingen | `~/Library/Application Support/SnapOtter/` (de schijfkopie staat in de map `vm/`) |
| Logboeken | `~/Library/Application Support/SnapOtter/logs/` |

## Problemen oplossen {#troubleshooting}

- **"SnapOtter can't be opened"** bij de eerste start: zie [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: sluit het programma dat de poort gebruikt en klik op **Try again**, of klik op **Use a different port**. Een nieuwe poort zet voorkeuren terug die het venster onthoudt, zoals thema, taal, opgeslagen handtekeningen en het automatisch opslaan van de editor.
- **Al het andere**: de foutkaart heeft **Copy diagnostics**, dat uw gebruikersnaam en thuismap weglaat, en **Repair runtime**, dat de runtime opnieuw downloadt en uw bestanden behoudt.

## Verwijderen {#uninstall}

1. Sluit SnapOtter af.
2. Sleep SnapOtter uit Programma's naar de prullenmand.
3. Om ook uw gegevens te verwijderen, kiest u **SnapOtter-gegevens verwijderen…** in het SnapOtter-menu voordat u de app naar de prullenmand sleept, of verwijdert u `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` en `~/Library/Preferences/com.snapotter.desktop.plist` na het afsluiten. Alleen de app naar de prullenmand slepen laat ze staan.
