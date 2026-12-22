---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 11ac74fbd9f9
i18n_hash_version: 2
---
# SnapOtter för Mac {#snapotter-for-mac}

SnapOtters skrivbordsapp kör samma verktyg som Docker-avbilden på din egen Mac, utan Docker. Den kör SnapOtter i en liten virtuell Linux-maskin som Apples Virtualization-ramverk tillhandahåller, och bara SnapOtter-fönstret kan kommunicera med den. Den är byggd för Apple silicon (M1 eller senare) och kräver macOS 14 eller senare. Den är testad på macOS 26. Intel-Mac stöds inte.

## Installera {#install}

1. Ladda ned diskavbilden från [nedladdningssidan](https://snapotter.com/download) (direktlänk: `https://dl.snapotter.com/latest/SnapOtter.dmg`), öppna den och dra SnapOtter till Program.
2. Öppna SnapOtter. Vid första starten laddas körmiljön ned (cirka 0,9 GB), signatur och kontrollsumma kontrolleras och den packas upp till cirka 5,1 GB. På våra testdatorer tog uppackningen 24 sekunder på en M2 Max och 39 sekunder på en M4 MacBook Air, efter nedladdningen. Ha cirka 11 GB ledigt diskutrymme.

Appen söker efter nya versioner. Du kan stänga av det i SnapOtter-menyn (se [Uppdateringar](#updates)).

På konfigurationsskärmen finns kryssrutan **Share anonymous usage and crash reports**. Den skickar inga filnamn, filinnehåll eller personuppgifter, och du kan ändra den senare i Settings.

### Gatekeeper {#gatekeeper}

Appen är signerad med ett Apple Developer ID och notarisgodkänd av Apple, så den öppnas som vilken annan Mac-app som helst. Signeringsidentiteten är "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". För att kontrollera den kör du `codesign -dv --verbose=2 /Applications/SnapOtter.app` och läser raderna `Authority` och `TeamIdentifier`. macOS kan be dig bekräfta en gång att du vill öppna en app som hämtats från internet. Om det står att appen inte kan verifieras är nedladdningen troligen skadad eller ändrad. Ta bort den, ladda ned den igen och [verifiera den](#verify).

### Verifiera din nedladdning {#verify}

Varje version har en `SHA256SUMS`-fil bredvid installationsprogrammen. Använd den versionsbundna länken från nedladdningssidan, så att filnamnet stämmer med kontrollsummefilen:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Jämför resultatet med raden för den filen i `SHA256SUMS`. Kontrollsummefilen är också signerad med [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); den publika nyckeln är den andra raden i det base64-avkodade värdet `current` i [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) i förvaret. Notarisering är Apples egen kontroll, så själva diskavbilden har ingen minisign-signatur.

## Start och avstängning {#startup-and-shutdown}

Efter konfigurationen är SnapOtter redo på cirka 6 till 7 sekunder från kallstart på en M2 Max (11 sekunder på M4 Air), och på cirka 5 till 6 sekunder (8 sekunder på Air) om den har körts nyligen. Att avsluta med Cmd+Q stoppar allt på ett rent sätt på cirka 3 sekunder. Att stänga av eller starta om din Mac gör detsamma.

Om strömmen bryts eller du tvingar fram en omstart kan du förlora de senaste sekundernas ändringar. Filer som du blev klar med för en stund sedan är säkra.

## Öppna filer {#open-files}

SnapOtter visas i Finders meny **Open With** för de filtyper som verktygen tar emot. Att öppna en fil som stöds på det sättet, med `open -a SnapOtter.app <file>`, eller dra den till SnapOtter-ikonen i Dock för fram fönstret och läser in filen i ett passande verktyg. Att dra en fil till SnapOtter-fönstret använder i stället verktygets släppområde.

## Minne och AI-verktyg {#memory-and-ai}

SnapOtter ger sin virtuella maskin hälften av din Macs minne, minst 4,5 GB och högst 8 GB:

| Din Mac | SnapOtters VM |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB eller mer | 8 GB |

Minne som den virtuella maskinen har använt blir kvar hos den tills du avslutar SnapOtter. På en Mac med 8 GB avslutar du SnapOtter när du är klar med det.

AI-verktygen körs på din Macs processor. Apple ger inte virtuella maskiner tillgång till GPU:n, så verktygen fungerar men går långsammare än på ett grafikkort. Textigenkänning (OCR) med bästa kvalitet fungerar med storleken 4,5 GB, så den fungerar på alla Mac-datorer som stöds.

## Diskutrymme {#disk-space}

Dina filer och AI-modeller ligger i en enda diskavbild, `~/Library/Application Support/SnapOtter/vm/data.img`. Finder visar den som 256 GB, men den tar bara det utrymme som SnapOtter har skrivit. Använd Visa info och titta på "på disk". Efter första starten är den cirka 430 MiB, och när OCR-modellerna installeras blir den cirka 860 MiB. När du tar bort filer i SnapOtter får din Mac tillbaka utrymmet. SnapOtters skalinställningar, som sparade portar och uppdateringskontroller, ligger i `~/Library/Application Support/SnapOtter/shell.json`, och sparade webbläsardata (signaturer, mallar, redigerarens autospar) ligger i `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter kontrollerar din Macs lediga utrymme, inte diskavbildens, eftersom det är det som tar slut. Under 5 GB ledigt visas en varning. Under 2 GB stoppas den virtuella maskinen innan skrivningar börjar misslyckas, och den startas igen när du har frigjort utrymme och valt **Try again**.

## Säkerhetskopior {#backups}

SnapOtter undantar mappen `vm/` från Time Machine, så ditt sparade bibliotek säkerhetskopieras inte. Ladda ned allt du vill behålla, eller kopiera ut det på annat sätt.

## Nätverk {#network}

Den virtuella maskinen kan nå internet, vilket den behöver för att ladda ned AI-modeller. Ingenting utanför din Mac kan nå SnapOtter.

## Uppdateringar {#updates}

SnapOtter söker efter en ny version på `dl.snapotter.com` en minut efter start och därefter en gång om dagen. Förfrågan innehåller ingen identifierare och är skild från analysen: stäng av den med **Check for Updates Automatically** i SnapOtter-menyn, och använd **Check for Updates…** när du vill. När det finns en ny version frågar SnapOtter innan något laddas ned. Den kontrollerar nedladdningens signatur, ersätter appen och startar om. Om något fortfarande körs, till exempel ett jobb eller en uppladdning, frågar den igen före omstarten.

## Var allt finns {#where-things-live}

| Vad | Var |
|---|---|
| Appen | `/Applications/SnapOtter.app` |
| Körmiljö, dina filer, inställningar | `~/Library/Application Support/SnapOtter/` (diskavbilden ligger i mappen `vm/`) |
| Loggar | `~/Library/Application Support/SnapOtter/logs/` |

## Felsökning {#troubleshooting}

- **"SnapOtter can't be opened"** vid första starten: se [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: stäng programmet som använder den och klicka på **Try again**, eller klicka på **Use a different port**. En ny port nollställer inställningar som fönstret sparar, till exempel tema, språk, sparade signaturer och redigerarens autospar.
- **Allt annat**: felkortet har **Copy diagnostics**, som utelämnar ditt användarnamn och din hemmapp, och **Repair runtime**, som laddar ned körmiljön igen och behåller dina filer.

## Avinstallera {#uninstall}

1. Avsluta SnapOtter.
2. Dra SnapOtter från Program till Papperskorgen.
3. För att ta bort dina data också väljer du **Ta bort SnapOtter-data…** i SnapOtter-menyn innan du drar appen till Papperskorgen, eller raderar `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` och `~/Library/Preferences/com.snapotter.desktop.plist` efter att du avslutat. Om du bara drar appen till Papperskorgen blir den kvar.
