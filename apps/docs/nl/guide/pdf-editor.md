---
description: "Bewerk een pdf in de browser. Wijzig tekst, voeg inhoud toe, annoteer, vul formulieren in en maak ze, onderteken, redigeer, herschik pagina's en vergelijk versies, alles verwerkt op uw eigen server."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: 1d33550a75fa
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

De PDF Editor opent een pdf in een volledige bewerkingsomgeving op `/pdf-editor`. U kunt de tekst wijzigen die al op een pagina staat, tekst en afbeeldingen toevoegen, het document van markeringen voorzien, formulieren invullen of bouwen, het ondertekenen, permanent redigeren en de pagina's herschikken. Zoals elke SnapOtter-tool wordt het bestand op uw server verwerkt. De browser tekent de pagina's en verzamelt uw bewerkingen, en de server maakt de pdf die u downloadt.

Voor de HTTP-interface, zie [PDF Editor in de REST API-referentie](/nl/api/rest#pdf-editor).

## Een pdf openen {#open}

Elk van deze manieren start een bewerkingssessie:

- **Bovenste navigatie**: kies **PDF Editor** (op een telefoon in de onderbalk) en sleep daarna een pdf naar de pagina, kies er een van uw apparaat, of gebruik **Open from library** wanneer de bestandsbibliotheek is ingeschakeld.
- **Tools**: open de tool **PDF Editor** en kies **Open PDF editor**.
- **Files**: selecteer een pdf in de bibliotheek en kies **Open in PDF Editor**. **Save to library** voegt dan een nieuwe versie van dat bestand toe in plaats van een aparte kopie, en de eerdere versie blijft in de geschiedenis staan.
- **Een toolresultaat**: nadat een pdf-tool klaar is met één pdf (samenvoegen, comprimeren, OCR enzovoort), kiest u **Edit in PDF Editor** om verder te werken met de uitvoer. Als de editor al niet-opgeslagen bewerkingen bevat, vraagt hij eerst of ze vervangen mogen worden.

Een met een wachtwoord beveiligde pdf vraagt om zijn wachtwoord en probeert het opnieuw als u het verkeerd invoert. De editor uploadt het bestand één keer en bewaart tijdens de sessie een werkkopie op de server, zodat een grote pdf niet bij elke opslagactie opnieuw wordt verstuurd.

## Bekijken en navigeren {#view}

- Pagina's scrollen doorlopend en worden pas getekend wanneer ze in beeld komen, zodat lange documenten licht blijven.
- Zoom met de werkbalk, met knijpen op een touchscreen of met het toetsenbord. Paginabreedte, hele pagina en werkelijke grootte staan in het zoommenu. **Rotate view** draait de weergave zonder het bestand te wijzigen.
- De statusbalk toont het paginanummer en de zoom. Typ er een nummer in om naar een pagina te springen.
- Selecteer en kopieer tekst rechtstreeks van de pagina. **Search** (Ctrl/Cmd+F) toont elke treffer met opties voor hoofdletters en hele woorden en markeert ze op de pagina.
- Het zijpaneel heeft tabbladen voor **Pages** (miniaturen), **Bookmarks**, **Search**, **Comments**, **Attachments**, **Layers**, **Signatures** en **Redactions**. Layers schakelt optionele inhoud om (alleen weergave).
- **Print** in het opslagmenu drukt de door de server weergegeven huidige staat af, inclusief bewerkingen.

## Bestaande tekst bewerken {#edit-text}

Kies **Edit text** en klik op een regel tekst. Typ eroverheen en druk op Enter om toe te passen of op Esc om te annuleren. Het eigenschappenpaneel wijzigt het lettertype, de grootte, de kleur, vet en cursief van het bewerkte fragment.

Bewerken werkt fragment voor fragment: één reeks tekst in één lettertype en één grootte. Alinea's worden niet opnieuw afgebroken: als uw nieuwe tekst langer is dan de oorspronkelijke, loopt die door en waarschuwt de editor dat de tekst overlapt met wat erop volgt. Verwijder voor langere herschrijvingen het fragment en voeg in plaats daarvan een tekstvak toe.

Bij het opslaan verwijdert de server de oorspronkelijke glyphs en schrijft de nieuwe tekst:

- Het gebruikt het ingesloten lettertype van de pdf zelf wanneer dat lettertype elk teken bevat dat u hebt getypt.
- Anders kiest het het dichtstbijzijnde lettertype uit de meegeleverde Noto-set (sans, serif, mono) en toont het een melding **font fallback** bij het fragment.
- Fragmenten uit een OCR-tekstlaag overschilderen ook de gescande woorden eronder.

**Find and replace** (Ctrl/Cmd+H, of Cmd+Option+F op een Mac) voert dezelfde bewerking uit op het hele document. Een treffer die over verschillend opgemaakte tekst heen loopt, wordt overgeslagen en de opslagmeldingen vermelden hoeveel.

## Inhoud toevoegen {#add-content}

| Tool | Wat het toevoegt |
|---|---|
| **Add text** | Een tekstvak met lettertype, grootte, kleur, vet, cursief, onderstrepen, uitlijning, regelhoogte, achtergrond, rand, rotatie en dekking. Rechts-naar-links- en CJK-tekst wordt correct weergegeven. |
| **Add image** | PNG, JPEG, WebP of SVG (gerasterd). Verplaatsen, formaat wijzigen, roteren, uitsnijden en dekking instellen. |
| **Whiteout** | Een gevuld vak over inhoud. Het verbergt wat eronder staat op de pagina, maar verwijdert het **niet**. Gebruik [redactie](#redact) voor alles wat gevoelig is. |
| **Link** | Een klikbaar gebied dat naar een webadres (`http`, `https`, `mailto`) of een andere pagina verwijst. Bestaande links kunnen worden bewerkt of verwijderd. |
| **Crop pages** | Stelt een uitsnedekader in voor één pagina, alle pagina's of een bereik. Er wordt niets verwijderd: inhoud buiten de uitsnede blijft in het bestand. |

Tekstvakken kunnen worden opgeslagen als pagina-inhoud of als FreeText-annotatie, die bewerkbaar blijft in andere pdf-lezers.

## Annoteren en becommentariëren {#annotate}

Elke markering is een native pdf-annotatie, dus andere lezers tonen haar ook.

- **Markeren, onderstrepen, doorhalen, golflijn**: selecteer tekst en kies daarna de tool (of kies eerst de tool en selecteer dan).
- **Plaknotitie**, **vrije tekening** (pen- en markeerstiftvoorinstellingen, een gum voor streken), **vormen** (rechthoek, ellips, lijn, pijl, polylijn, veelhoek, wolk) en **stempels** (voorinstellingen zoals Approved, Draft en Confidential, eigen tekst of een afbeelding).
- **Measure**: stel een schaal in vanaf een bekende afstand en meet daarna afstand, omtrek en oppervlakte. Het resultaat wordt opgeslagen als meetannotatie met zijn label.
- **Comments panel**: toont elke annotatie met auteur, datum, status en reacties en springt ernaartoe. Reacties en statuswijzigingen (geaccepteerd, afgewezen, voltooid, geannuleerd) worden in het bestand opgeslagen.
- Annotaties die al in de pdf staan, zijn selecteerbaar. Verplaats, schaal, geef een andere stijl, bewerk of verwijder ze zoals nieuwe.

## Formulieren invullen en maken {#forms}

Een pdf met formuliervelden toont een banner en markeert de velden. Klik op een veld om het in te vullen: tekst (één regel, meerdere regels, comb), selectievakjes, keuzerondjes, keuzelijsten en lijstvakken. Waarden worden opgeslagen op veldnaam met de echte exportwaarden van het bestand.

De tool **Form** maakt, bewerkt en verwijdert velden: tekst, selectievakje, keuzerondjesgroep, keuzelijst, lijstvak, handtekeningplaatshouder en knop. Elk heeft een naam, tooltip, vlaggen voor verplicht en alleen-lezen, een standaardwaarde, opties (getoond label en opgeslagen waarde) en lettertype-instellingen. Het verwijderen van één knop van een keuzerondjesgroep verwijdert alleen die knop. Een nieuw veld dat een bestaande naam hergebruikt, deelt de waarde ervan en de editor waarschuwt u.

Veldscripts en berekeningen worden niet uitgevoerd (zie [beperkingen](#limits)).

## Ondertekenen {#sign}

Er zijn twee soorten handtekeningen en het zijn verschillende dingen.

**Visuele handtekening.** Teken, typ of upload een handtekening, paraaf of de datum van vandaag en klik daarna op de pagina om die te plaatsen. Het is een afbeelding op de pagina, geen cryptografische handtekening. Opgeslagen handtekeningen blijven alleen in deze browser. Klikken op een leeg handtekeningveld opent daarvoor het handtekeningvlak.

**Certificaathandtekening.** Kies **Sign with a certificate**, upload een `.p12`- of `.pfx`-bestand (tot 100 KB) en het wachtwoord ervan, en kies dan waar het komt: een bestaand leeg handtekeningveld, een nieuw vak dat u tekent, of onzichtbaar. Reden, locatie en contactgegevens zijn optioneel. De handtekening wordt als laatste stap van het opslaan toegevoegd, zodat al het andere in het document eerst definitief is. Het certificaat en het wachtwoord ervan worden voor die ene opslagactie gebruikt, nooit bewaard en nooit naar een herstelconcept geschreven.

Het paneel **Signatures** toont de handtekeningen die al in een pdf staan: ondertekenaar, tijdstip van ondertekening, of de inhoud intact is, of er na het ondertekenen iets is gewijzigd en of de handtekening het hele document dekt. Het leest de eigen gegevens van het bestand. Het controleert niet of het certificaat naar een vertrouwde autoriteit leidt en doet nooit een netwerkverzoek (geen opzoekingen voor intrekking of tijdstempel).

Het opslaan van een pdf die al een digitale handtekening bevat, herschrijft het bestand en maakt die handtekening ongeldig. De editor vraagt u eerst om bevestiging.

## Redigeren {#redact}

Redactie verwijdert inhoud permanent bij het opslaan. Markeer wat weg moet, controleer de lijst in het paneel **Redactions** en sla daarna op. De editor vraagt om bevestiging zodra er markeringen zijn.

U kunt markeren door:

- **Een gebied te tekenen.** Alles wat het vak raakt, wordt verwijderd.
- **Tekst te selecteren.** Alleen de geselecteerde tekens worden verwijderd, zodat naastgelegen regels met een krappe regelafstand behouden blijven.
- **Redact all matches** in Search. De server doorzoekt het bestand bij het opslaan opnieuw en kan een paar treffers meer of minder vinden dan het aantal in de editor aangaf.

Wat een redactie verwijdert:

- Tekst, afbeeldingspixels en vectorlijnen onder elke markering. Het vak wordt gevuld met de kleur die u kiest, met optionele overlaytekst.
- Annotaties, formuliervelden en links die een markering raken.
- Bij zoekredacties elke voorkomen van de term in opmerkingen, linkadressen, formulierwaarden, bladwijzers, bijlagen en de eigenschappen en XMP-metadata van het document.

Wat het niet doet:

- Het wist geen metadata die u niet in een zoekopdracht hebt genoemd. Zet **Also remove document metadata** aan om titel, auteur, onderwerp en trefwoorden van het opgeslagen bestand te wissen.
- Het wijzigt het origineel op uw apparaat of in uw bibliotheek niet. Sla een kopie op en bewaar het origineel op een veilige plek.
- Een tekstbewerking binnen een geredigeerd gebied vervalt en de opslagmeldingen vermelden dat.

Gebruik [Whiteout](#add-content) alleen om dingen cosmetisch af te dekken. Tekst onder een whiteout-vak staat nog in het bestand.

## Pagina's {#pages}

Het paneel **Pages** werkt met miniaturen: sleep om te herordenen, selecteer er meerdere (klik, Shift of Ctrl/Cmd, lang indrukken op touch), roteer, verwijder, dupliceer, voeg een lege pagina in (dezelfde grootte, A4, Letter of aangepast), voeg pagina's van een andere pdf of een afbeelding in, vervang een pagina, of extraheer de selectie naar een nieuwe pdf. Het verwijderen van een pagina verwijdert ook de bewerkingen ervan in dezelfde ongedaanmaakstap.

## Documentinstellingen {#document}

- **Bookmarks**: toevoegen vanaf de huidige pagina, hernoemen, slepen om te herordenen en te nesten, verwijderen.
- **Paginalabels** (Romeinse cijfers, voorvoegsels enzovoort) en **metadata** (titel, auteur, onderwerp, trefwoorden).
- **Attachments**: ingesloten bestanden bekijken en downloaden, bestanden toevoegen, ze verwijderen.

## Koptekst, voettekst, Bates-nummers en watermerk {#page-marks}

Elk heeft een dialoogvenster met een live voorbeeld en een paginabereik.

- **Koptekst en voettekst** met linker-, middelste en rechtertekst. De tokens `{page}`, `{pages}`, `{date}` en `{title}` vullen het paginanummer, het aantal pagina's, de opslagdatum en de documenttitel in. Sla desgewenst de eerste pagina over.
- **Bates-nummering** met voorvoegsel, achtervoegsel, beginnummer, aantal cijfers en een van zes hoek- of randposities.
- **Watermerk** van tekst of een afbeelding: dekking, rotatie, gecentreerd of getegeld, boven of onder de pagina-inhoud.

Deze worden als pagina-inhoud in het opgeslagen bestand getekend. Het zijn geen verwijderbare annotaties.

## Opslaan en exporteren {#export}

**Save** downloadt de bewerkte pdf. Het menu ernaast heeft **Save to library**, **Download** en **Print**. Opslaan in de bibliotheek vanuit een bestand dat u via Files hebt geopend, voegt een nieuwe versie van dat bestand toe.

Exportopties, toegepast tijdens het opslaan:

- Annotaties en formuliervelden **platmaken** tot pagina-inhoud (**Flatten**).
- **Metadata verwijderen**.
- **Linearize** voor snel bekijken op het web.
- **Met wachtwoord beveiligen**: openwachtwoord, eigenaarswachtwoord en rechten (afdrukken, kopiëren, wijzigen, annoteren, formulieren invullen).
- Gebruik voor PDF/A de [PDF/A Converter](/nl/tools/pdf/pdfa-convert) op het resultaat.

Meldingen van de laatste opslagactie (een terugval op een ander lettertype, een overgeslagen treffer, een handtekening die niet meer valideert) staan in een lijst die u opent via het aantal waarschuwingen in de statusbalk.

## Gescande pdf's: bewerkbaar maken {#ocr}

Wanneer een pdf een scan is, biedt de editor **Make editable** aan. Kies de OCR-taal en de editor herkent de tekst en laadt het resultaat opnieuw als nieuw basisdocument. Hierdoor wordt uw ongedaanmaakgeschiedenis gewist en de editor waarschuwt u voordat hij begint. Daarna kunnen de herkende woorden worden bewerkt als alle andere tekst. OCR heeft de OCR-engine op uw server nodig, dezelfde die de tool [OCR PDF](/nl/tools/pdf/ocr-pdf) gebruikt.

## Vergelijken {#compare}

Kies **Compare with another PDF** in de bovenbalk en kies daarna een tweede pdf van uw apparaat. Die blijft in uw browser en wordt nooit geüpload, en een met een wachtwoord beveiligde pdf vraagt om zijn wachtwoord. Het geopende document wordt vergeleken zoals het was toen het werd geopend, zonder uw niet-opgeslagen bewerkingen. De twee documenten scrollen en zoomen samen naast elkaar, pagina voor pagina. **Differences** legt een pixelverschil in rood eroverheen en de lijst **Changes** toont de tekstwijzigingen op woordniveau en springt naar elke wijziging. Wanneer het aantal pagina's verschilt, tellen pagina's zonder tegenhanger als gewijzigd.

## Concepten en herstel {#drafts}

Uw werk wordt ongeveer anderhalve seconde na elke wijziging opgeslagen in de IndexedDB van de browser: het oorspronkelijke bestand, de bewerkingen en de afbeeldingen die u hebt toegevoegd. Als het tabblad sluit, de browser crasht of de serversessie verloopt, biedt de startpagina van de PDF Editor aan om het te herstellen en start de editor de sessie zelf opnieuw vanaf het opgeslagen origineel.

- Concepten staan alleen in deze browser, één per bestand, en de startpagina toont de vijf meest recente.
- Een document met meer dan 150 MB aan origineel plus toegevoegde bestanden krijgt geen concept.
- Certificaten en certificaatwachtwoorden worden nooit naar een concept geschreven.
- Sluit u zonder op te slaan, dan wordt het concept verwijderd.
- Sessies op de server worden verwijderd wanneer u het tabblad sluit en verlopen na [`PDF_EDITOR_SESSION_TTL_HOURS`](/nl/guide/configuration#processing-limits) inactiviteit.

Ongedaan maken en opnieuw uitvoeren dekken elke actie en de geschiedenis blijft na het opslaan behouden.

## Mobiel {#mobile}

Op een telefoon staan dezelfde functies achter een onderbalk die bladen opent voor tools, pagina's, panelen en eigenschappen. Knijp om te zoomen en sleep met twee vingers om te pannen. Eén vinger tekent wanneer een tekentool actief is en scrolt anders. Aanraakselectie heeft grotere handvatten en lang indrukken op een object opent zijn menu (kopiëren, dupliceren, verwijderen, commentaar, volgorde).

## Sneltoetsen {#shortcuts}

Ctrl is Cmd op een Mac. Sneltoetsen worden genegeerd terwijl u in een veld typt of een dialoogvenster open is.

| Sneltoets | Actie |
|---|---|
| Ctrl+Z | Ongedaan maken |
| Ctrl+Shift+Z of Ctrl+Y | Opnieuw uitvoeren |
| Ctrl+F | Het document doorzoeken |
| Ctrl+H (Cmd+Option+F op een Mac) | Zoeken en vervangen |
| Page Down, Page Up | Volgende, vorige pagina |
| Home, End | Eerste, laatste pagina |
| `+` of `=`, `-` | Inzoomen, uitzoomen |
| `0` | Hele pagina |
| Ctrl+Alt+1 | Werkelijke grootte |
| Ctrl+Alt+2 | Paginabreedte |
| Tab, Shift+Tab | Het volgende, vorige object op de pagina selecteren (tool Select) |
| Enter | Het geselecteerde object bewerken, zoals een tekstvak |
| Pijltjestoetsen | De selectie 1 punt verplaatsen (10 met Shift) |
| Delete of Backspace | De selectie verwijderen |
| Ctrl+C, Ctrl+X, Ctrl+V | Kopiëren, knippen, plakken. Een afbeelding plakken vanaf het klembord van het systeem voegt die toe als afbeelding |
| Ctrl+D | De selectie dupliceren |
| Ctrl+A | Alle objecten op de pagina selecteren (tool Select) |
| Esc | De selectie wissen, een menu sluiten of annuleren wat u tekent |
| Enter (tijdens het tekenen van een vorm of meting) | De figuur afronden |
| Backspace (tijdens het tekenen) | Het laatste punt verwijderen |
| Enter, Delete, Esc (tool Form) | Het gekozen veld bewerken, verwijderen of deselecteren |
| Shift tijdens het slepen | De verhoudingen behouden, of de rotatie op 15 graden uitlijnen |
| Ctrl tijdens het slepen | Uitlijnen uitschakelen |
| Alt tijdens het slepen (tool Select) | Een selectiekader afdwingen in plaats van tekst te selecteren |

## Beperkingen en wat niet wordt ondersteund {#limits}

- **Tekstbewerking werkt op fragmentniveau.** Er is geen alinea-herindeling. Lange bewerkingen betekenen een nieuw tekstvak.
- **Formulier-JavaScript wordt niet uitgevoerd.** Berekende velden, validatie en acties blijven in het bestand staan maar worden niet uitgevoerd. Waarden die u typt, worden ongewijzigd opgeslagen.
- **XFA-formulieren kunnen niet worden ingevuld.** De editor toont de AcroForm-velden van het document wanneer die er zijn en meldt wanneer alleen XFA aanwezig is.
- **Het vertrouwen in een handtekening wordt niet gecontroleerd.** Het paneel Signatures meldt alleen integriteit en wijziging, zonder controles op certificaatketen, intrekking of tijdstempel, en zonder netwerktoegang.
- **Sommige documentfuncties overleven een opslagactie niet.** JavaScript op documentniveau, een `/OpenAction`, pdf-portfolio's en bijlagedatums vervallen. Benoemde bestemmingen worden geschreven als expliciete paginabestemmingen. Bladwijzers, paginalabels, metadata, XMP, optionele inhoud, weergavevoorkeuren en ingesloten bestanden blijven behouden.
- **Getagde pdf's.** Structuurtags komen mogelijk niet meer overeen met de bewerkte pagina's en de opslagmeldingen vermelden dat. Toegankelijkheidsherstel valt buiten het bereik.
- **Ingevoegde tekst gebruikt meegeleverde lettertypen.** Tekst die u toevoegt of opnieuw typt, kan alleen het oorspronkelijke ingesloten lettertype gebruiken (voor bestaande fragmenten) of de lettertypen die de server heeft: Noto Sans, Serif, Mono en Sans CJK, plus Arabisch, Hebreeuws, Devanagari, Bengaals en Thai, en de standaard Helvetica, Times en Courier. Een lettertype dat niet is geïnstalleerd, valt met een melding terug op het dichtstbijzijnde.
- **Limieten** voor pagina's, objecten, grootte van toegevoegde bestanden en open sessies worden door uw beheerder ingesteld. Pagina's zijn standaard beperkt tot 2.000.
- Samenwerken in realtime wordt niet ondersteund.

## Opmerkingen voor zelfhosting {#self-hosting}

- **Lettertypen.** De image bevat de Noto-lettertypeset die de editor gebruikt, geïnstalleerd onder `/usr/share/fonts`. Als u een eigen image bouwt, installeer dan Noto Sans, Noto Serif, Noto Sans Mono, de CJK-families en de hierboven genoemde schriftlettertypen, of wijs `PDF_EDITOR_FONT_DIRS` naar de mappen waarin ze staan. Ontbrekende lettertypen vallen met een waarschuwing terug op standaardlettertypen en laten een opslagactie niet mislukken.
- **Ondertekenen.** Certificaatondertekening en handtekeningvalidatie draaien in de Python-omgeving van de server, die met de image wordt meegeleverd.
- **OCR.** Make editable gebruikt dezelfde OCR-engine als de OCR-tools.
- **Limieten en sessies.** De variabelen `PDF_EDITOR_*` in [Configuratie](/nl/guide/configuration#processing-limits) stellen de limieten voor pagina's, objecten, toegevoegde bestanden en bewerkingsdocumenten in, hoeveel sessies één gebruiker open mag houden, hoe lang een inactieve sessie duurt en waar lettertypen worden gezocht.
- **Rechten.** De editor valt onder dezelfde toegangsregels voor tools als de andere pdf-tools, dus een rol zonder toegang tot de tool PDF Editor kan niet openen of opslaan.
- **Opslag.** Sessies en hun toegevoegde bestanden staan in uw geconfigureerde objectopslag en worden door de opruimronde verwijderd zodra ze verlopen.
