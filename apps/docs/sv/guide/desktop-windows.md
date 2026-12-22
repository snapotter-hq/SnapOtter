---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 1f951cc74a0c
i18n_hash_version: 2
---
# SnapOtter för Windows {#snapotter-for-windows}

SnapOtters skrivbordsapp kör samma verktyg som Docker-avbilden på din egen dator, utan Docker. Den kör SnapOtter i WSL 2, Windows Subsystem for Linux som medföljer Windows, och bara SnapOtter-fönstret kan kommunicera med den. Den är byggd för 64-bitars Intel- och AMD-datorer och testad på Windows 10 22H2 (build 19045).

## Krav {#requirements}

- Windows 11, eller Windows 10 version 2004 (build 19041) eller senare, på en x64-dator. Windows on Arm stöds inte ännu.
- WSL 2. Om det inte är installerat erbjuder SnapOtter att installera det åt dig (se [Första start](#first-run)).
- Maskinvaruvirtualisering påslagen (Intel VT-x eller AMD-V). De flesta datorer har den redan på.
- Cirka 16 GB ledigt diskutrymme för den första konfigurationen: en nedladdning på 2,7 GB, de 8,4 GB den packas upp till och 5 GB arbetsutrymme.
- 8 GB RAM eller mer. Textigenkänning (OCR) och AI-verktygen kräver att WSL har minst 4,5 GB.

## Installera {#install}

1. Ladda ned installationsprogrammet från [nedladdningssidan](https://snapotter.com/download) (direktlänk: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) och öppna det. Det installeras bara för din användare och kräver inga administratörsrättigheter.
2. Öppna SnapOtter från Start-menyn.

### SmartScreen {#smartscreen}

Installationsprogrammet är signerat med Azure Artifact Signing. Windows SmartScreen bygger upp rykte per utgivare och per fil, så medan en ny version är ung kan det fortfarande stå "Windows protected your PC" eller "unrecognized app". Om det gör det högerklickar du på installationsprogrammet, öppnar **Properties** och kontrollerar på fliken **Digital Signatures** att signaturen är giltig och att undertecknaren är CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Välj sedan **More info** och **Run anyway**. För att vara säker på att filen är den vi publicerade [verifierar du nedladdningen](#verify) först.

### Verifiera din nedladdning {#verify}

Varje version har en `SHA256SUMS`-fil bredvid installationsprogrammen. Nedladdningssidan länkar till det versionsbundna installationsprogrammet, vars namn stämmer med kontrollsummefilen. I PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Jämför resultatet med raden för den filen i `SHA256SUMS`. Kontrollsummefilen är också signerad med [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); den publika nyckeln är den andra raden i det base64-avkodade värdet `current` i [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) i förvaret.

## Första start {#first-run}

Vid första starten kontrolleras din dator, sedan laddas SnapOtters körmiljö ned (cirka 2,7 GB), signatur och kontrollsumma kontrolleras och den packas upp. På vår testbärbara (en Intel Core i7-8550U med 16 GB RAM) tog hela första starten cirka 4 minuter på ett snabbt lokalt nätverk. Din nedladdningshastighet avgör det mesta av tiden.

Appen söker efter nya versioner. Du kan stänga av det i SnapOtter-menyn (se [Uppdateringar](#updates)).

På konfigurationsskärmen finns kryssrutan **Share anonymous usage and crash reports**. Den skickar inga filnamn, filinnehåll eller personuppgifter, och du kan ändra den senare i Settings.

Om WSL inte är installerat än visar SnapOtter kortet **Install WSL**. Installationen ber om administratörsbehörighet och kräver sedan en omstart. Välj **Restart now**, eller **Later** för att starta om själv. När du har loggat in igen öppnas SnapOtter på nytt och fortsätter där det slutade.

## Start och avstängning {#startup-and-shutdown}

Efter konfigurationen är SnapOtter redo på cirka 30 sekunder på testbärbaren. Om du stänger fönstret stoppas allt på ett rent sätt på cirka 5 sekunder.

## Öppna filer {#open-files}

SnapOtter visas i Windows meny **Open With** för de filtyper som verktygen tar emot. Att öppna en fil som stöds på det sättet för fram SnapOtter-fönstret och läser in filen i ett passande verktyg, även när SnapOtter redan körs. Att dra en fil till SnapOtter-fönstret lägger den i det öppna verktygets uppladdningsområde.

## Minne och AI-verktyg {#memory-and-ai}

WSL har en enda minnesgräns som delas av alla dina Linux-distributioner och Docker Desktop. Den anges i `%USERPROFILE%\.wslconfig`, och som standard är den hälften av ditt RAM. Om WSL har mindre än 4,5 GB visar SnapOtter ett kort som säger att OCR och AI-verktygen inte kommer att köras. Du kan:

- **Let WSL use more memory.** SnapOtter ändrar `.wslconfig` bara om du kryssar i rutan som säger att du förstår att WSL startas om. Den omstarten stoppar tillfälligt dina andra Linux-distributioner och Docker Desktop. SnapOtter sparar först en säkerhetskopia av filen bredvid den (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Allt annat fungerar.

För att ändra det själv sätter du `memory=` under `[wsl2]` i `%USERPROFILE%\.wslconfig` och kör sedan `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

OCR fungerade på den bärbara testdatorn med 16 GB, där WSL kunde använda 12 GB.

## Vad du ser i Windows {#what-youll-see}

- En Linux-distribution som heter **SnapOtter** visas i Windows Terminals profillista och under **Linux** i Utforskaren. Den innehåller SnapOtters körmiljö och dina filer. Låt den vara kvar: om du tar bort den raderas ditt SnapOtter-bibliotek.
- SnapOtter rör bara sin egen distribution. Den startar, stoppar eller ändrar inte dina andra distributioner, förutom den WSL-omstart som du godkänner på minneskortet.
- Distributionen kan inte nå din C:-enhet eller starta Windows-program. SnapOtter stänger av båda för den.

## Diskutrymme {#disk-space}

SnapOtter-distributionen har allt på en enda virtuell disk, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, som växer i takt med att du använder SnapOtter. SnapOtter markerar disken som gles (sparse), så Windows får tillbaka utrymme när filer i den tas bort. WSL tillåter det bara medan disken inte används, så om en annan distribution eller Docker Desktop håller WSL igång sker det första gången WSL annars är overksamt. WSL kallar glesa diskar experimentella.

## Uppdateringar {#updates}

SnapOtter söker efter en ny version på `dl.snapotter.com` en minut efter start och därefter en gång om dagen. Förfrågan innehåller ingen identifierare och är skild från analysen: stäng av den med **Check for Updates Automatically** i SnapOtter-menyn, och använd **Check for Updates…** när du vill. När det finns en ny version frågar SnapOtter innan något laddas ned. Den kontrollerar nedladdningens signatur och kör installationsprogrammet, och SnapOtter startar igen när det är klart. Om något fortfarande körs, till exempel ett jobb eller en uppladdning, frågar den igen först. Ditt bibliotek finns kvar i SnapOtter-distributionen.

## Lågt diskutrymme {#low-disk}

SnapOtter kontrollerar det lediga utrymmet på den enhet som innehåller dess data. Under 5 GB visas en varning. Under 2 GB stoppas körmiljön innan skrivningar börjar misslyckas, och den startas igen när du har frigjort utrymme och valt **Try again**.

## Var allt finns {#where-things-live}

| Vad | Var |
|---|---|
| Appen, loggar och inställningar | `%LOCALAPPDATA%\SnapOtter\` |
| Körmiljö och dina filer | WSL-disken i `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Filer du laddar ned från appen | din mapp Hämtade filer |

## Vad den skyddar, och vad den inte skyddar {#security-limits}

- Bara SnapOtters eget fönster kan använda appen. Den lyssnar endast på `127.0.0.1`, avvisar förfrågningar från webbsidor i din webbläsare och får en ny sessionsnyckel vid varje start.
- Andra Windows-användarkonton på datorn kan inte använda den utan den nyckeln, och WSL-distributioner tillhör den användare som skapade dem.
- Den skyddar inte mot andra program som du kör som din egen användare. De kan redan läsa dina filer, och de kan öppna SnapOtter-distributionen med `wsl -d SnapOtter`, vilket ger dem körmiljön, ditt bibliotek, den körande appens sessionsnyckel och databaslösenorden.

## Felsökning {#troubleshooting}

- **"Windows protected your PC"** när du öppnar installationsprogrammet: se [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter kräver Windows 10 version 2004 (build 19041) eller senare. Installera de senaste Windows-uppdateringarna och öppna sedan SnapOtter igen.
- **"SnapOtter doesn't run on Windows on Arm yet"**: appen kräver en x64-dator. Du kan fortfarande köra SnapOtter med [Docker](/sv/guide/getting-started) på en annan dator.
- **"Turn on virtualization to run SnapOtter"**: starta om till din dators firmwareinställningar (ofta F2, F10, Del eller Esc direkt efter att du slagit på strömmen), slå på Intel Virtualization Technology (VT-x), AMD-V eller SVM Mode och öppna sedan SnapOtter igen. Om den redan är på öppnar du "Turn Windows features on or off" och kontrollerar Virtual Machine Platform.
- **"WSL still isn't ready"** efter omstarten: öppna PowerShell som administratör, kör `wsl --install --no-distribution`, starta om om Windows ber dig om det och öppna sedan SnapOtter igen.
- **"WSL localhost forwarding is off"**: din `%USERPROFILE%\.wslconfig` har `localhostForwarding=false`, så fönstret kan inte nå SnapOtter i WSL. Ändra den till raderna nedan, kör `wsl --shutdown` och välj sedan **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: se [Minne och AI-verktyg](#memory-and-ai).
- **"Port 1349 is in use"**: stäng programmet som använder den och klicka på **Try again**, eller klicka på **Use a different port**. En ny port nollställer inställningar som fönstret sparar, till exempel tema, språk, sparade signaturer och redigerarens autospar.
- **Allt annat**: felkortet har **Copy diagnostics**, som utelämnar ditt användarnamn och din hemmapp, och **Repair runtime**, som laddar ned körmiljön igen och behåller dina filer.

## Avinstallera {#uninstall}

För att ta bort körmiljön, filerna och inställningarna medan appen är installerad väljer du **Ta bort SnapOtter-data…** i SnapOtter-menyn. Den ber om bekräftelse, stoppar SnapOtter, tar bort SnapOtter-distributionen och dess disk och öppnar konfigurationsskärmen igen. Dina andra distributioner berörs inte.

Öppna **Settings > Apps**, välj **SnapOtter** och välj **Uninstall**. Avinstallationsprogrammet frågar om programdata ska tas bort:

- Låt rutan vara urkryssad om du vill behålla ditt bibliotek. SnapOtter-distributionen och dess disk blir kvar, och när du installerar SnapOtter igen hittas de på nytt.
- Kryssa i den för att ta bort allt, inklusive SnapOtter-distributionen och dess disk. Dina andra distributioner berörs inte.
