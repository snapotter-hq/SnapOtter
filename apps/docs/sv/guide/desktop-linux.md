---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 38ba2ad8488b
i18n_hash_version: 2
---
# SnapOtter för Linux {#snapotter-for-linux}

SnapOtters skrivbordsapp kör samma verktyg som Docker-avbilden på din egen dator, utan Docker. Den är byggd för 64-bitars Intel- och AMD-Linux och testad på Ubuntu 24.04.

## Installera {#install}

Det finns tre sätt att installera, och det är samma app i alla tre. `.deb` och AppImage hämtas från [nedladdningssidan](https://snapotter.com/download), och de direkta länkarna är `https://dl.snapotter.com/latest/snapotter_amd64.deb` och `https://dl.snapotter.com/latest/SnapOtter.AppImage`. Versionsnummer förekommer i exemplen nedan; använd namnet på filen du sparade.

- **`.deb` (rekommenderas)** för Ubuntu, Debian och närliggande distributioner:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt-förråd** om du vill att `apt upgrade` ska hålla SnapOtter uppdaterat. Det är valfritt: när du installerar `.deb` läggs det inte till. På Ubuntu 24.04, Debian 12 och senare:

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

  Nyckeln garanterar bara det här förrådet, eftersom `Signed-By` binder den till just den här källan. Om du vill sluta använda förrådet tar du bort `/etc/apt/sources.list.d/snapotter.sources` och `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** för andra distributioner. Gör filen körbar och kör den:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Om den säger `No suitable fusermount binary found` installerar du FUSE 3 (`sudo apt install fuse3` på Ubuntu). Eller kör den med `--appimage-extract-and-run`, som packar upp cirka 270 MB i `/tmp` varje gång du startar den.

## Första start {#first-run}

Vid första starten laddas SnapOtters körmiljö ned (cirka 2,5 GB), signatur och kontrollsumma kontrolleras och den packas upp till cirka 7,5 GB. Ha cirka 15 GB ledigt utrymme. Senare starter tar några sekunder och behöver inget nätverk.

Appen söker efter nya versioner. Du kan stänga av det i SnapOtter-menyn (se [Uppdateringar](#updates)).

På konfigurationsskärmen finns kryssrutan **Share anonymous usage and crash reports**. Den skickar inga filnamn, filinnehåll eller personuppgifter, och du kan ändra den senare i Settings.

### Den engångsbehörighet som krävs (AppImage på Ubuntu 24.04 och senare) {#sandbox-permission}

SnapOtter bearbetar dina filer i en sandlåda (`bwrap`, från projektet bubblewrap). Ubuntu 24.04 och senare begränsar den typ av sandlåda som behövs, så något måste ge behörigheten.

- `.deb` levereras med en egen kopia av `bwrap` i `/usr/lib/snapotter/bwrap` och en AppArmor-profil i `/usr/share/snapotter/snapotter-bwrap.apparmor`. På system som begränsar sandlådan (Ubuntu 24.04 och senare) kopierar paketet profilen till `/etc/apparmor.d/snapotter-bwrap` och läser in den åt dig.
- AppImage kan inte installera filer systemomfattande på egen hand, så den frågar en gång. Klicka på **Add the permission** och ange ditt lösenord. Från en terminal kan du göra samma sak med:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Den använder `pkexec` för att lägga en kopia av `bwrap` i `/usr/local/lib/snapotter/bwrap` och installerar, när systemets AppArmor accepterar profilen, den i `/etc/apparmor.d/snapotter-bwrap-local`. Profilen pekar ut just den filen, så `/usr/bin/bwrap` förblir lika begränsad som förut.

På distributioner som inte begränsar sandlådan behövs inget av stegen.

## Öppna filer {#open-files}

SnapOtter visas i filhanterarens meny **Open With** för de filtyper som verktygen tar emot. Att öppna en fil som stöds på det sättet, eller skicka den på kommandoraden med `snapotter <file>` eller `./SnapOtter-<version>.AppImage <file>`, för fram det körande fönstret och läser in filen i ett passande verktyg. Att dra en fil till SnapOtter-fönstret lägger den i det öppna verktygets uppladdningsområde.

## Verifiera din nedladdning {#verify}

Varje version har en `SHA256SUMS`-fil bredvid installationsprogrammen, och `.deb` och AppImage har minisign-signaturer. Använd de versionsbundna länkarna från [nedladdningssidan](https://snapotter.com/download), eftersom kontrollsummefilen listar versionsbundna filnamn (`snapotter_<version>_amd64.deb`, inte aliaset `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

För att kontrollera själva kontrollsummefilen installerar du [minisign](https://jedisct1.github.io/minisign/) och kör:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

Den publika nyckeln är den andra raden i det base64-avkodade värdet `current` i [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) i förvaret. Appen använder samma nyckel för att kontrollera sin körmiljö och sina uppdateringar. Du kan verifiera `.deb` eller AppImage direkt på samma sätt, med `<file>.minisig`.

## Uppdateringar {#updates}

SnapOtter söker efter en ny version på `dl.snapotter.com` en minut efter start och därefter en gång om dagen. Förfrågan innehåller ingen identifierare och är skild från analysen: stäng av den med **Check for Updates Automatically** i SnapOtter-menyn, och använd **Check for Updates…** när du vill. När det finns en ny version frågar SnapOtter innan något laddas ned. AppImage uppdaterar sig själv: SnapOtter kontrollerar nedladdningens signatur, ersätter AppImage-filen och startar om, och frågar igen först om något fortfarande körs. En installation med `.deb` kan inte ersätta sig själv utan root, så SnapOtter talar i stället om att det finns en ny version och öppnar nedladdningssidan.

## Var allt finns {#where-things-live}

| Vad | Var |
|---|---|
| Körmiljö, dina filer, inställningar | `~/.local/share/snapotter/` (dina filer och din databas ligger i mappen `data/`) |
| Loggar | `~/.local/share/snapotter/logs/` |
| Filer du laddar ned från appen | din mapp Hämtade filer |

Om `XDG_DATA_HOME` är satt används mappen `$XDG_DATA_HOME/snapotter/` i stället.

## Lågt diskutrymme {#low-disk}

SnapOtter bevakar det lediga utrymmet där dina data finns. Under 5 GB visas en varning. Under 2 GB stoppas körmiljön innan skrivningar börjar misslyckas, och den startas igen när du har frigjort utrymme och valt **Try again**.

## GPU {#gpu}

GPU-användning är på som standard. Med en NVIDIA-drivrutin installerad lämnar SnapOtter över GPU:n till sina AI-verktyg automatiskt, och utan den körs de på CPU:n. För att tvinga fram CPU:n avslutar du SnapOtter, sätter `"gpu": "off"` i `~/.local/share/snapotter/shell.json` och startar det igen.

## Vad sandlådan skyddar, och vad den inte skyddar {#sandbox-limits}

- Bara SnapOtters eget fönster kan använda appen. Den lyssnar endast på `127.0.0.1`, avvisar förfrågningar från webbsidor i din webbläsare och får en ny sessionsnyckel vid varje start.
- Körmiljön är skrivskyddad inne i sandlådan, så en skadlig fil kan inte ändra de program som öppnar senare filer.
- Den skyddar inte mot andra program som du kör som din egen användare. De kan redan läsa dina filer. De kan också läsa den körande appens sessionsnyckel (från `/proc/<pid>/environ`) och databaslösenorden i `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Sandlådans processer behåller din användares gruppmedlemskap. Det spelar bara roll för de skrivskyddade vyerna av `/sys` och `resolv.conf` som sandlådan delar med värden.

## Felsökning {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): kör `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` eller installera om paketet.
- **"The permission couldn't be added"** (AppImage): försök igen och kontrollera att en polkit-autentiseringsagent körs. `pkexec` kan inte be om ditt lösenord utan en sådan.
- **"Port 1349 is in use"**: stäng programmet som använder den och klicka på **Try again**, eller klicka på **Use a different port**. En ny port nollställer inställningar som fönstret sparar, till exempel tema, språk, sparade signaturer och redigerarens autospar.
- **Allt annat**: felkortet har **Copy diagnostics**, som utelämnar ditt användarnamn och din hemmapp, och **Repair runtime**, som laddar ned körmiljön igen och behåller dina filer.

## Avinstallera {#uninstall}

För att ta bort körmiljön, dina filer och inställningar inifrån appen väljer du **Ta bort SnapOtter-data…** i SnapOtter-menyn. Den ber om bekräftelse, stoppar SnapOtter, tar bort dess data och fönsterlagring och öppnar konfigurationsskärmen igen.

Om du tar bort appen på något av de två sätten nedan ligger dina filer kvar i `~/.local/share/snapotter/`. Ta bort den mappen om du inte vill behålla dem.

- **`.deb`:** paketet heter `snapotter` (den nedladdade filen är `snapotter_<version>_amd64.deb`). Kör:

  ```bash
  sudo apt remove snapotter
  ```

  Det tar bort appen, dess kopia av `bwrap` och dess AppArmor-profil.
- **AppImage:** kör den en gång med `--remove-sandbox-helper`. Den frågar efter ditt lösenord och tar sedan bort `/usr/local/lib/snapotter/bwrap` och `/etc/apparmor.d/snapotter-bwrap-local`. Ta därefter bort AppImage-filen. Om du tar bort filen först blir båda kvar, eftersom inget annat tar bort dem.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
