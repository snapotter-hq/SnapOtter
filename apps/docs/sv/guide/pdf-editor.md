---
description: "Redigera en PDF i webbläsaren. Ändra text, lägg till innehåll, kommentera, fyll i och skapa formulär, signera, maskera, ordna om sidor och jämför versioner, allt bearbetat på din egen server."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: d0a1d1ac6c34
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

PDF Editor öppnar en PDF i en komplett redigeringsyta på `/pdf-editor`. Du kan ändra texten som redan finns på en sida, lägga till text och bilder, markera upp dokumentet, fylla i eller bygga formulär, signera det, maskera det permanent och ordna om dess sidor. Precis som alla SnapOtter-verktyg bearbetas filen på din server. Webbläsaren ritar sidorna och samlar in dina ändringar, och servern skapar den PDF du laddar ned.

För HTTP-gränssnittet, se [PDF Editor i REST API-referensen](/sv/api/rest#pdf-editor).

## Öppna en PDF {#open}

Något av följande startar en redigeringssession:

- **Toppnavigering**: välj **PDF Editor** (på en telefon, i det nedre fältet), och släpp sedan en PDF på sidan, välj en från din enhet eller använd **Open from library** när filbiblioteket är aktiverat.
- **Verktyg**: öppna verktyget **PDF Editor** och välj **Open PDF editor**.
- **Filer**: markera en PDF i biblioteket och välj **Open in PDF Editor**. **Save to library** lägger då till en ny version av den filen i stället för en separat kopia, och den tidigare versionen finns kvar i historiken.
- **Ett verktygsresultat**: när ett PDF-verktyg har gett en enda PDF (sammanslagning, komprimering, OCR och så vidare), välj **Edit in PDF Editor** för att fortsätta på dess utdata. Om redigeraren redan har osparade ändringar frågar den innan de ersätts.

En lösenordsskyddad PDF frågar efter sitt lösenord och försöker igen om du anger fel. Redigeraren laddar upp filen en gång och behåller en arbetskopia på servern under sessionen, så en stor PDF skickas inte på nytt vid varje sparning.

## Visa och navigera {#view}

- Sidorna rullar kontinuerligt och ritas först när de kommer i bild, så långa dokument förblir lätta.
- Zooma med verktygsfältet, med en nypning på en pekskärm eller med tangentbordet. Anpassa till bredd, anpassa till sida och verklig storlek finns i zoommenyn. **Rotate view** vrider visningen utan att ändra filen.
- Statusfältet visar sidnummer och zoom. Skriv ett nummer i det för att hoppa till en sida.
- Markera och kopiera text direkt från sidan. **Search** (Ctrl/Cmd+F) listar varje träff med alternativ för skiftläge och hela ord och markerar dem på sidan.
- Sidopanelen har flikar för **Pages** (miniatyrer), **Bookmarks**, **Search**, **Comments**, **Attachments**, **Layers**, **Signatures** och **Redactions**. Layers växlar valfritt innehåll (endast visning).
- **Print** i sparmenyn skriver ut det aktuella tillståndet, med dina ändringar, renderat av servern.

## Redigera befintlig text {#edit-text}

Välj **Edit text** och klicka på en textrad. Skriv över den och tryck sedan Enter för att tillämpa eller Esc för att avbryta. Egenskapspanelen ändrar typsnitt, storlek, färg, fetstil och kursiv för det redigerade avsnittet.

Redigeringen sker avsnitt för avsnitt, en följd text i ett typsnitt och en storlek. Stycken flödar inte om: om din nya text är längre än originalet fortsätter den utanför, och redigeraren varnar för att den överlappar det som följer. För längre omskrivningar, ta bort avsnittet och lägg till en textruta i stället.

När du sparar tar servern bort de ursprungliga glyferna och skriver den nya texten:

- Den återanvänder PDF-filens eget inbäddade typsnitt när det typsnittet har alla tecken du skrev.
- Annars väljer den det närmaste typsnittet från den medföljande Noto-uppsättningen (sans, serif, mono) och visar en notering om **font fallback** på avsnittet.
- Avsnitt från ett OCR-textlager ritar även om de skannade orden under.

**Find and replace** (Ctrl/Cmd+H, eller Cmd+Option+F på en Mac) kör samma redigering över hela dokumentet. En träff som korsar text med olika format hoppas över, och sparnoteringarna anger hur många.

## Lägg till innehåll {#add-content}

| Verktyg | Vad det lägger till |
|---|---|
| **Add text** | En textruta med typsnitt, storlek, färg, fetstil, kursiv, understrykning, justering, radhöjd, bakgrund, kantlinje, rotation och opacitet. Höger-till-vänster-text och CJK-text formas korrekt. |
| **Add image** | PNG, JPEG, WebP eller SVG (rastreras). Flytta, ändra storlek, rotera, beskär och ställ in opacitet. |
| **Whiteout** | En fylld ruta över innehåll. Den döljer det som ligger under på sidan men tar **inte** bort det. Använd [maskering](#redact) för allt som är känsligt. |
| **Link** | Ett klickbart område som pekar på en webbadress (`http`, `https`, `mailto`) eller en annan sida. Befintliga länkar kan redigeras eller tas bort. |
| **Crop pages** | Anger en beskärningsruta för en sida, alla sidor eller ett intervall. Inget tas bort: innehåll utanför beskärningen finns kvar i filen. |

Textrutor kan sparas som sidinnehåll eller som en FreeText-kommentar, som förblir redigerbar i andra PDF-läsare.

## Kommentera och ge synpunkter {#annotate}

Varje markering är en inbyggd PDF-kommentar, så andra läsare visar den också.

- **Highlight, underline, strikethrough, squiggly**: markera text och välj sedan verktyget (eller välj verktyget först och markera).
- **Sticky note**, **freehand** (förinställningar för penna och överstrykningspenna, ett suddgummi för streck), **shapes** (rektangel, ellips, linje, pil, polylinje, polygon, moln) och **stamps** (förinställningar som Approved, Draft och Confidential, egen text eller en bild).
- **Measure**: ange en skala utifrån ett känt avstånd och mät sedan avstånd, omkrets och area. Resultatet lagras som en måttkommentar med sin etikett.
- **Comments panel**: listar varje kommentar med författare, datum, status och svar, och hoppar till den. Svar och statusändringar (godkänd, avvisad, slutförd, avbruten) sparas i filen.
- Kommentarer som redan finns i PDF-filen går att markera. Flytta, ändra storlek på, ändra utseende på, redigera eller ta bort dem som nya.

## Fyll i och skapa formulär {#forms}

En PDF med formulärfält visar en banderoll och markerar fälten. Klicka på ett fält för att fylla i det: text (enkelrad, flerrad, kamfält), kryssrutor, alternativknappar, rullgardinsmenyer och listrutor. Värden sparas efter fältnamn med filens riktiga exportvärden.

Verktyget **Form** skapar, redigerar och tar bort fält: text, kryssruta, alternativgrupp, rullgardinsmeny, listruta, signaturplatshållare och knapp. Varje fält har ett namn, en knappbeskrivning, flaggor för obligatoriskt och skrivskyddat, ett standardvärde, alternativ (visad etikett och sparat värde) och typsnittsinställningar. Att ta bort en knapp i en alternativgrupp tar bara bort den knappen. Ett nytt fält som återanvänder ett befintligt namn delar dess värde, och redigeraren varnar dig.

Fältskript och beräkningar körs inte (se [begränsningar](#limits)).

## Signera {#sign}

Det finns två slags signaturer, och de är olika saker.

**Visuell signatur.** Rita, skriv eller ladda upp en signatur, initialer eller dagens datum och klicka sedan på sidan för att placera den. Det är en bild på sidan, inte en kryptografisk signatur. Sparade signaturer stannar bara i den här webbläsaren. Ett klick på ett tomt signaturfält öppnar signaturytan för det.

**Certifikatsignatur.** Välj **Sign with a certificate**, ladda upp en `.p12`- eller `.pfx`-fil (upp till 100 KB) och dess lösenord, och välj sedan var den ska placeras: ett befintligt tomt signaturfält, en ny ruta du ritar eller osynlig. Skäl, plats och kontakt är valfria. Signaturen läggs till som sista steg i sparningen, så allt annat i dokumentet är slutgiltigt först. Certifikatet och dess lösenord används för just den sparningen och lagras aldrig, och de skrivs aldrig till ett återställningsutkast.

Panelen **Signatures** listar signaturerna som redan finns i en PDF: undertecknare, signeringstid, om innehållet är intakt, om något ändrats efter signeringen och om signaturen täcker hela dokumentet. Den läser filens egna data. Den kontrollerar inte att certifikatet leder till en betrodd utfärdare och gör aldrig något nätverksanrop (inga uppslag av återkallelse eller tidsstämpel).

Att spara en PDF som redan har en digital signatur skriver om filen, vilket gör den signaturen ogiltig. Redigeraren ber dig bekräfta först.

## Maskera {#redact}

Maskering tar bort innehåll permanent när du sparar. Markera det som ska tas bort, granska listan i panelen **Redactions** och spara sedan. Redigeraren ber om bekräftelse så snart det finns markeringar.

Du kan markera genom att:

- **Rita ett område.** Allt som rutan berör tas bort.
- **Markera text.** Bara de markerade tecknen tas bort, så intilliggande rader med tätt radavstånd klarar sig.
- **Redact all matches** i Search. Servern söker i filen igen vid sparningen och kan hitta några fler eller färre träffar än redigerarens antal visade.

Vad en maskering tar bort:

- Text, bildpunkter och vektorlinjer under varje markering. Rutan fylls med den färg du väljer, med valfri överlagringstext.
- Kommentarer, formulärfält och länkar som berör en markering.
- För sökmaskeringar, varje förekomst av termen i kommentarer, länkadresser, formulärvärden, bokmärken, bilagor samt dokumentets egenskaper och XMP-metadata.

Vad den inte gör:

- Den rensar inte metadata som du inte nämnde i en sökning. Aktivera **Also remove document metadata** för att rensa titel, författare, ämne och nyckelord i den sparade filen.
- Den ändrar inte originalet på din enhet eller i ditt bibliotek. Spara en kopia och förvara originalet på ett säkert ställe.
- En textredigering inuti ett maskerat område släpps, och sparnoteringarna anger det.

Använd [Whiteout](#add-content) bara för kosmetisk övertäckning. Text under en whiteout-ruta finns kvar i filen.

## Sidor {#pages}

Panelen **Pages** arbetar på miniatyrer: dra för att ordna om, markera flera (klicka, Shift eller Ctrl/Cmd, långt tryck på pekskärm), rotera, ta bort, duplicera, infoga en tom sida (samma storlek, A4, Letter eller anpassad), infoga sidor från en annan PDF eller en bild, ersätta en sida eller extrahera markeringen till en ny PDF. Att ta bort en sida tar också bort dess redigeringar i samma ångra-steg.

## Dokumentinställningar {#document}

- **Bookmarks**: lägg till från aktuell sida, byt namn, dra för att ordna om och nästla, ta bort.
- **Page labels** (romerska siffror, prefix och så vidare) och **metadata** (titel, författare, ämne, nyckelord).
- **Attachments**: visa och ladda ned inbäddade filer, lägg till filer, ta bort dem.

## Sidhuvud, sidfot, Bates-nummer och vattenstämpel {#page-marks}

Var och en har en dialogruta med live-förhandsgranskning och ett sidintervall.

- **Sidhuvud och sidfot** med vänster-, center- och högertext. Tecknen `{page}`, `{pages}`, `{date}` och `{title}` fyller i sidnummer, sidantal, sparningsdatum och dokumenttitel. Hoppa över första sidan om du vill.
- **Bates-numrering** med prefix, suffix, startnummer, antal siffror och en av sex hörn- eller kantpositioner.
- **Vattenstämpel** av text eller en bild: opacitet, rotation, centrerad eller upprepad, över eller under sidans innehåll.

De ritas in i den sparade filen som sidinnehåll. De är inte kommentarer som går att ta bort.

## Spara och exportera {#export}

**Save** laddar ned den redigerade PDF-filen. Menyn bredvid har **Save to library**, **Download** och **Print**. Att spara till biblioteket från en fil du öppnade från Files lägger till en ny version av den filen.

Exportalternativ, tillämpade vid sparandet:

- **Flatten** kommentarer och formulärfält till sidinnehåll.
- **Remove metadata**.
- **Linearize** för snabb visning på webben.
- **Password protect**: öppningslösenord, ägarlösenord och behörigheter (skriva ut, kopiera, ändra, kommentera, fylla i formulär).
- För PDF/A, använd [PDF/A Converter](/sv/tools/pdf/pdfa-convert) på resultatet.

Noteringar från den senaste sparningen (en typsnittsersättning, en överhoppad träff, en signatur som inte längre går att validera) listas från varningsantalet i statusfältet.

## Skannade PDF-filer: gör redigerbara {#ocr}

När en PDF är en skanning erbjuder redigeraren **Make editable**. Välj OCR-språk så känner den igen texten och laddar om resultatet som det nya basdokumentet. Det nollställer din ångra-historik, och redigeraren varnar dig innan den börjar. Därefter kan de igenkända orden redigeras som all annan text. OCR kräver OCR-motorn på din server, samma som verktyget [OCR PDF](/sv/tools/pdf/ocr-pdf) använder.

## Jämför {#compare}

Välj **Compare with another PDF** i det övre fältet och välj sedan en andra PDF från din enhet. Den stannar i din webbläsare och laddas aldrig upp, och en lösenordsskyddad fil frågar efter sitt lösenord. Det öppna dokumentet jämförs så som det öppnades, utan dina osparade ändringar. De två dokumenten rullar och zoomar tillsammans sida vid sida, sida för sida. **Differences** lägger en pixeldiff i rött ovanpå, och listan **Changes** visar textändringarna ord för ord och hoppar till var och en. När sidantalen skiljer sig räknas sidor utan motsvarighet som ändrade.

## Utkast och återställning {#drafts}

Ditt arbete sparas i webbläsarens IndexedDB ungefär en och en halv sekund efter varje ändring: originalfilen, redigeringarna och bilderna du lade till. Om fliken stängs, webbläsaren kraschar eller serversessionen löper ut erbjuder startsidan för PDF Editor att återställa det, och redigeraren startar om sessionen från det lagrade originalet av sig själv.

- Utkast finns bara i den här webbläsaren, ett per fil, och startsidan listar de fem senaste.
- Ett dokument med mer än 150 MB original plus tillagda filer får inget utkast.
- Certifikat och certifikatlösenord skrivs aldrig till ett utkast.
- Stäng utan att spara, så tas utkastet bort.
- Sessioner på servern tas bort när du stänger fliken och löper ut efter [`PDF_EDITOR_SESSION_TTL_HOURS`](/sv/guide/configuration#processing-limits) av inaktivitet.

Ångra och gör om omfattar varje åtgärd, och historiken överlever sparningar.

## Mobil {#mobile}

På en telefon ligger samma funktioner bakom ett nedre fält som öppnar paneler för verktyg, sidor, paneler och egenskaper. Nyp för att zooma och dra med två fingrar för att panorera. Ett finger ritar när ett ritverktyg är aktivt och rullar annars. Markering med touch har större handtag, och ett långt tryck på ett objekt öppnar dess meny (kopiera, duplicera, ta bort, kommentera, ordning).

## Tangentbordsgenvägar {#shortcuts}

Ctrl är Cmd på en Mac. Genvägar ignoreras medan du skriver i ett fält eller medan en dialogruta är öppen.

| Genväg | Åtgärd |
|---|---|
| Ctrl+Z | Ångra |
| Ctrl+Shift+Z eller Ctrl+Y | Gör om |
| Ctrl+F | Sök i dokumentet |
| Ctrl+H (Cmd+Option+F på en Mac) | Sök och ersätt |
| Page Down, Page Up | Nästa, föregående sida |
| Home, End | Första, sista sidan |
| `+` eller `=`, `-` | Zooma in, zooma ut |
| `0` | Anpassa till sida |
| Ctrl+Alt+1 | Verklig storlek |
| Ctrl+Alt+2 | Anpassa till bredd |
| Tab, Shift+Tab | Markera nästa, föregående objekt på sidan (Select-verktyget) |
| Enter | Redigera det markerade objektet, till exempel en textruta |
| Piltangenter | Flytta markeringen 1 punkt (10 med Shift) |
| Delete eller Backspace | Ta bort markeringen |
| Ctrl+C, Ctrl+X, Ctrl+V | Kopiera, klipp ut, klistra in. Att klistra in en bild från systemets urklipp lägger till den som en bild |
| Ctrl+D | Duplicera markeringen |
| Ctrl+A | Markera alla objekt på sidan (Select-verktyget) |
| Esc | Rensa markeringen, stäng en meny eller avbryt det du ritar |
| Enter (medan du ritar en form eller ett mått) | Avsluta figuren |
| Backspace (medan du ritar) | Ta bort den sista punkten |
| Enter, Delete, Esc (Form-verktyget) | Redigera, ta bort eller avmarkera det valda fältet |
| Shift medan du drar | Behåll proportionerna, eller lås rotationen till 15 grader |
| Ctrl medan du drar | Stäng av snappning |
| Alt medan du drar (Select-verktyget) | Tvinga fram en markeringsruta i stället för att markera text |

## Begränsningar och vad som inte stöds {#limits}

- **Textredigering sker på avsnittsnivå.** Det finns ingen omflödning av stycken. Långa ändringar innebär en ny textruta.
- **Formulär-JavaScript körs inte.** Beräknade fält, validering och åtgärder finns kvar i filen men utförs inte. Värden du skriver sparas som de är.
- **XFA-formulär kan inte fyllas i.** Redigeraren visar dokumentets AcroForm-fält när det har några, och säger till när bara XFA finns.
- **Signaturers tillit verifieras inte.** Panelen Signatures rapporterar bara integritet och ändringar, utan kontroller av certifikatkedja, återkallelse eller tidsstämpel, och utan nätverksåtkomst.
- **Vissa dokumentfunktioner överlever inte en sparning.** JavaScript på dokumentnivå, en `/OpenAction`, PDF-portföljer och bilagedatum tas bort. Namngivna mål skrivs som explicita sidmål. Bokmärken, sidetiketter, metadata, XMP, valfritt innehåll, visningsinställningar och inbäddade filer tas med.
- **Taggade PDF-filer.** Strukturtaggar kanske inte längre stämmer med de redigerade sidorna, och sparnoteringarna anger det. Tillgänglighetsåtgärder ligger utanför omfånget.
- **Infogad text använder medföljande typsnitt.** Text du lägger till eller skriver om kan bara använda det ursprungliga inbäddade typsnittet (för befintliga avsnitt) eller de typsnitt servern har: Noto Sans, Serif, Mono och Sans CJK, plus arabiska, hebreiska, devanagari, bengaliska och thai, samt standardtypsnitten Helvetica, Times och Courier. Ett typsnitt som inte är installerat ersätts av det närmaste med en notering.
- **Gränser** för sidor, objekt, storlek på tillagda filer och öppna sessioner anges av din administratör. Sidor är som standard begränsade till 2 000.
- Samarbete i realtid stöds inte.

## Anteckningar för egen drift {#self-hosting}

- **Typsnitt.** Avbilden innehåller den Noto-typsnittsuppsättning som redigeraren använder, installerad under `/usr/share/fonts`. Om du bygger en egen avbild, installera Noto Sans, Noto Serif, Noto Sans Mono, CJK-familjerna och skrifttypsnitten ovan, eller peka `PDF_EDITOR_FONT_DIRS` på katalogerna som innehåller dem. Saknade typsnitt ersätts av standardtypsnitt med en varning, de får inte en sparning att misslyckas.
- **Signering.** Certifikatsignering och signaturvalidering körs i serverns Python-miljö, som ingår i avbilden.
- **OCR.** Make editable använder samma OCR-motor som OCR-verktygen.
- **Gränser och sessioner.** Variablerna `PDF_EDITOR_*` i [Konfiguration](/sv/guide/configuration#processing-limits) anger gränser för sidor, objekt, tillagda filer och redigeringsdokument, hur många sessioner en användare får ha öppna, hur länge en overksam session varar och var typsnitt söks.
- **Behörigheter.** Redigeraren omfattas av samma regler för verktygsåtkomst som de andra PDF-verktygen, så en roll utan åtkomst till verktyget PDF Editor kan inte öppna eller spara.
- **Lagring.** Sessioner och deras tillagda filer finns i din konfigurerade objektlagring och tas bort av rensningen när de löper ut.
