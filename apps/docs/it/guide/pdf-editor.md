---
description: "Modifica un PDF nel browser. Cambia il testo, aggiungi contenuti, annota, compila e crea moduli, firma, oscura, riordina le pagine e confronta le versioni, tutto elaborato sul tuo server."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: 0786ca601958
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

Il PDF Editor apre un PDF in un'area di lavoro di modifica completa su `/pdf-editor`. Puoi cambiare il testo già presente in una pagina, aggiungere testo e immagini, annotare il documento, compilare o creare moduli, firmarlo, oscurarlo in modo permanente e riordinarne le pagine. Come ogni strumento di SnapOtter, il file viene elaborato sul tuo server. Il browser disegna le pagine e raccoglie le tue modifiche, mentre il server produce il PDF che scarichi.

Per l'interfaccia HTTP, consulta [PDF Editor nel riferimento dell'API REST](/it/api/rest#pdf-editor).

## Apri un PDF {#open}

Una qualsiasi di queste azioni avvia una sessione di modifica:

- **Navigazione in alto**: scegli **PDF Editor** (su un telefono, la barra in basso), poi trascina un PDF sulla pagina, sceglilo dal tuo dispositivo oppure usa **Open from library** quando la libreria file è attiva.
- **Strumenti**: apri lo strumento **PDF Editor** e scegli **Open PDF editor**.
- **File**: seleziona un PDF nella libreria e scegli **Open in PDF Editor**. **Save to library** aggiunge poi una nuova versione di quel file invece di una copia separata, e la versione precedente resta nella sua cronologia.
- **Risultato di uno strumento**: quando uno strumento PDF termina con un unico PDF (unione, compressione, OCR e così via), scegli **Edit in PDF Editor** per proseguire sul suo output. Se l'editor contiene già modifiche non salvate, chiede conferma prima di sostituirle.

Un PDF protetto da password ne richiede la password e riprova se è errata. L'editor carica il file una sola volta e conserva sul server una copia di lavoro per la durata della sessione, quindi un PDF grande non viene inviato di nuovo a ogni salvataggio.

## Visualizza e naviga {#view}

- Le pagine scorrono in modo continuo e vengono disegnate solo quando entrano nella vista, così i documenti lunghi restano leggeri.
- Esegui lo zoom con la barra degli strumenti, con un pizzico su uno schermo touch o con la tastiera. Adatta alla larghezza, adatta alla pagina e dimensione reale sono nel menu dello zoom. **Rotate view** ruota la visualizzazione senza modificare il file.
- La barra di stato mostra il numero di pagina e lo zoom. Digita un numero al suo interno per passare a una pagina.
- Seleziona e copia il testo direttamente dalla pagina. **Search** (Ctrl/Cmd+F) elenca ogni risultato con le opzioni maiuscole/minuscole e parola intera, e li evidenzia sulla pagina.
- Il pannello laterale ha schede per **Pages** (miniature), **Bookmarks**, **Search**, **Comments**, **Attachments**, **Layers**, **Signatures** e **Redactions**. Layers attiva o disattiva il contenuto facoltativo (solo visualizzazione).
- **Print** nel menu di salvataggio stampa lo stato corrente renderizzato dal server, modifiche incluse.

## Modifica il testo esistente {#edit-text}

Scegli **Edit text** e fai clic su una riga di testo. Digita sopra il testo, poi premi Invio per applicare o Esc per annullare. Il pannello delle proprietà cambia font, dimensione, colore, grassetto e corsivo dello span modificato.

La modifica funziona span per span, cioè una sequenza di testo con un solo font e una sola dimensione. Non riflette i paragrafi: se il nuovo testo è più lungo dell'originale, prosegue oltre e l'editor avverte che si sovrappone a ciò che segue. Per riscritture più lunghe, elimina lo span e aggiungi invece una casella di testo.

Quando salvi, il server rimuove i glifi originali e scrive il nuovo testo:

- Riutilizza il font incorporato del PDF quando contiene tutti i caratteri che hai digitato.
- Altrimenti sceglie il font più vicino dal set Noto incluso (sans, serif, mono) e mostra una nota **font fallback** sullo span.
- Gli span di un livello di testo OCR ridisegnano anche le parole scansionate sottostanti.

**Find and replace** (Ctrl/Cmd+H, oppure Cmd+Option+F su Mac) esegue la stessa modifica su tutto il documento. Una corrispondenza che attraversa testo con stili diversi viene saltata, e le note di salvataggio indicano quante.

## Aggiungi contenuti {#add-content}

| Strumento | Cosa aggiunge |
|---|---|
| **Add text** | Una casella di testo con font, dimensione, colore, grassetto, corsivo, sottolineatura, allineamento, interlinea, sfondo, bordo, rotazione e opacità. Il testo da destra a sinistra e CJK viene composto correttamente. |
| **Add image** | PNG, JPEG, WebP o SVG (rasterizzato). Sposta, ridimensiona, ruota, ritaglia e imposta l'opacità. |
| **Whiteout** | Un riquadro pieno sopra il contenuto. Nasconde ciò che c'è sotto sulla pagina ma **non** lo rimuove. Usa l'[oscuramento](#redact) per tutto ciò che è sensibile. |
| **Link** | Un'area cliccabile che punta a un indirizzo web (`http`, `https`, `mailto`) o a un'altra pagina. I link esistenti possono essere modificati o eliminati. |
| **Crop pages** | Imposta un riquadro di ritaglio per una pagina, tutte le pagine o un intervallo. Nulla viene eliminato: il contenuto fuori dal ritaglio resta nel file. |

Le caselle di testo possono essere salvate come contenuto della pagina o come annotazione FreeText, che resta modificabile negli altri lettori PDF.

## Annota e commenta {#annotate}

Ogni segno è un'annotazione PDF nativa, quindi anche gli altri lettori la mostrano.

- **Evidenzia, sottolinea, barra, ondulato**: seleziona il testo, poi scegli lo strumento (oppure scegli prima lo strumento e poi seleziona).
- **Nota adesiva**, **mano libera** (preset penna ed evidenziatore, una gomma per i tratti), **forme** (rettangolo, ellisse, linea, freccia, polilinea, poligono, nuvola) e **timbri** (preset come Approved, Draft e Confidential, testo personalizzato o un'immagine).
- **Measure**: imposta una scala a partire da una distanza nota, poi misura distanza, perimetro e area. Il risultato viene memorizzato come annotazione di misura con la sua etichetta.
- **Pannello Comments**: elenca ogni annotazione con autore, data, stato e risposte, e vi si sposta. Le risposte e i cambi di stato (accettato, rifiutato, completato, annullato) vengono salvati nel file.
- Le annotazioni già presenti nel PDF sono selezionabili. Sposta, ridimensiona, cambia stile, modifica o elimina come per quelle nuove.

## Compila e crea moduli {#forms}

Un PDF con campi modulo mostra un banner ed evidenzia i campi. Fai clic su un campo per compilarlo: testo (riga singola, multilinea, a pettine), caselle di controllo, pulsanti di opzione, menu a discesa e caselle di riepilogo. I valori vengono salvati per nome del campo con i reali valori di esportazione del file.

Lo strumento **Form** crea, modifica ed elimina campi: testo, casella di controllo, gruppo di opzioni, menu a discesa, casella di riepilogo, segnaposto di firma e pulsante. Ognuno ha un nome, un suggerimento, flag di obbligatorio e sola lettura, un valore predefinito, opzioni (etichetta mostrata e valore salvato) e impostazioni del font. Eliminare un pulsante di un gruppo di opzioni rimuove solo quel pulsante. Un nuovo campo che riutilizza un nome esistente ne condivide il valore, e l'editor ti avverte.

Gli script e i calcoli dei campi non vengono eseguiti (vedi i [limiti](#limits)).

## Firma {#sign}

Esistono due tipi di firma, e sono cose diverse.

**Firma visiva.** Disegna, digita o carica una firma, le iniziali o la data di oggi, poi fai clic sulla pagina per posizionarla. È un'immagine sulla pagina, non una firma crittografica. Le firme salvate restano solo in questo browser. Facendo clic su un campo firma vuoto si apre il riquadro di firma per quel campo.

**Firma con certificato.** Scegli **Sign with a certificate**, carica un file `.p12` o `.pfx` (fino a 100 KB) e la sua password, poi scegli dove va: un campo firma vuoto esistente, un nuovo riquadro che disegni, oppure invisibile. Motivo, luogo e contatto sono facoltativi. La firma viene aggiunta come ultimo passo del salvataggio, quindi tutto il resto del documento è definitivo prima. Il certificato e la sua password vengono usati per quell'unico salvataggio e mai memorizzati, e non vengono mai scritti in una bozza di ripristino.

Il pannello **Signatures** elenca le firme già presenti in un PDF: firmatario, ora della firma, se il contenuto è integro, se qualcosa è cambiato dopo la firma e se la firma copre l'intero documento. Legge i dati propri del file. Non verifica che il certificato risalga a un'autorità attendibile e non effettua mai richieste di rete (nessuna verifica di revoca o di marca temporale).

Salvare un PDF che contiene già una firma digitale riscrive il file, il che invalida quella firma. L'editor ti chiede prima di confermare.

## Oscura {#redact}

L'oscuramento rimuove il contenuto in modo permanente al salvataggio. Segna ciò che vuoi rimuovere, controlla l'elenco nel pannello **Redactions**, poi salva. L'editor chiede conferma una volta che esistono dei segni.

Puoi segnare in questi modi:

- **Disegnando un'area.** Tutto ciò che il riquadro tocca viene rimosso.
- **Selezionando il testo.** Vengono rimossi solo i caratteri selezionati, quindi le righe vicine con interlinea stretta sopravvivono.
- **Redact all matches** in Search. Il server cerca di nuovo nel file al momento del salvataggio e può trovare qualche corrispondenza in più o in meno rispetto al conteggio mostrato dall'editor.

Cosa rimuove un oscuramento:

- Testo, pixel delle immagini e grafica vettoriale sotto ogni segno. Il riquadro viene riempito con il colore che scegli, con testo di sovrapposizione facoltativo.
- Annotazioni, campi modulo e link che toccano un segno.
- Per gli oscuramenti di ricerca, ogni occorrenza del termine in commenti, indirizzi dei link, valori dei moduli, segnalibri, allegati e nelle proprietà e nei metadati XMP del documento.

Cosa non fa:

- Non cancella i metadati che non hai citato in una ricerca. Attiva **Also remove document metadata** per cancellare titolo, autore, oggetto e parole chiave del file salvato.
- Non altera l'originale sul tuo dispositivo o nella tua libreria. Salva una copia e conserva l'originale in un posto sicuro.
- Una modifica di testo all'interno di un'area oscurata viene scartata, e le note di salvataggio lo segnalano.

Usa [Whiteout](#add-content) solo per coperture estetiche. Il testo sotto un riquadro whiteout è ancora nel file.

## Pagine {#pages}

Il pannello **Pages** lavora sulle miniature: trascina per riordinare, seleziona più pagine (clic, Maiusc o Ctrl/Cmd, pressione prolungata su touch), ruota, elimina, duplica, inserisci una pagina vuota (stessa dimensione, A4, Letter o personalizzata), inserisci pagine da un altro PDF o da un'immagine, sostituisci una pagina oppure estrai la selezione in un nuovo PDF. Eliminare una pagina rimuove anche le sue modifiche nello stesso passo di annullamento.

## Impostazioni del documento {#document}

- **Bookmarks**: aggiungi dalla pagina corrente, rinomina, trascina per riordinare e annidare, elimina.
- **Etichette di pagina** (numeri romani, prefissi e così via) e **metadati** (titolo, autore, oggetto, parole chiave).
- **Attachments**: visualizza e scarica i file incorporati, aggiungi file, rimuovili.

## Intestazione, piè di pagina, numeri Bates e filigrana {#page-marks}

Ognuno ha una finestra di dialogo con anteprima dal vivo e intervallo di pagine.

- **Intestazione e piè di pagina** con testo a sinistra, al centro e a destra. I token `{page}`, `{pages}`, `{date}` e `{title}` inseriscono il numero di pagina, il numero di pagine, la data di salvataggio e il titolo del documento. Puoi saltare la prima pagina.
- **Numerazione Bates** con prefisso, suffisso, numero iniziale, numero di cifre e una di sei posizioni d'angolo o di bordo.
- **Filigrana** di testo o immagine: opacità, rotazione, centrata o a mosaico, sopra o sotto il contenuto della pagina.

Vengono disegnati nel file salvato come contenuto della pagina. Non sono annotazioni rimovibili.

## Salva ed esporta {#export}

**Save** scarica il PDF modificato. Il menu accanto contiene **Save to library**, **Download** e **Print**. Salvare nella libreria da un file aperto da Files aggiunge una nuova versione di quel file.

Opzioni di esportazione, applicate durante il salvataggio:

- **Flatten** di annotazioni e campi modulo nel contenuto della pagina.
- **Remove metadata**.
- **Linearize** per una visualizzazione web rapida.
- **Password protect**: password di apertura, password del proprietario e permessi (stampa, copia, modifica, annotazione, compilazione moduli).
- Per il PDF/A, usa il [PDF/A Converter](/it/tools/pdf/pdfa-convert) sul risultato.

Le note dell'ultimo salvataggio (un ripiego di font, una corrispondenza saltata, una firma che non risulta più valida) sono elencate a partire dal conteggio degli avvisi nella barra di stato.

## PDF scansionati: rendili modificabili {#ocr}

Quando un PDF è una scansione, l'editor offre **Make editable**. Scegli la lingua dell'OCR e l'editor riconosce il testo e ricarica il risultato come nuovo documento di base. Questa operazione azzera la cronologia di annullamento, e l'editor ti avverte prima di iniziare. Dopo, le parole riconosciute si possono modificare come qualsiasi altro testo. L'OCR richiede il motore OCR sul tuo server, lo stesso che usa lo strumento [OCR PDF](/it/tools/pdf/ocr-pdf).

## Confronta {#compare}

Scegli **Compare with another PDF** nella barra superiore, poi scegli un secondo PDF dal tuo dispositivo. Resta nel browser e non viene mai caricato, e uno protetto da password ne richiede la password. Il documento aperto viene confrontato com'era all'apertura, senza le tue modifiche non salvate. I due documenti scorrono e si ingrandiscono insieme affiancati, pagina per pagina. **Differences** sovrappone in rosso una differenza a livello di pixel, e l'elenco **Changes** mostra le modifiche al testo parola per parola e salta a ciascuna. Quando il numero di pagine differisce, le pagine senza controparte contano come modificate.

## Bozze e ripristino {#drafts}

Il tuo lavoro viene salvato nell'IndexedDB del browser circa un secondo e mezzo dopo ogni modifica: il file originale, le modifiche e le immagini che hai aggiunto. Se la scheda si chiude, il browser va in crash o la sessione sul server scade, la pagina iniziale del PDF Editor offre di ripristinarlo, e l'editor riavvia da solo la sessione a partire dall'originale memorizzato.

- Le bozze esistono solo in questo browser, una per file, e la pagina iniziale elenca le cinque più recenti.
- Un documento con più di 150 MB tra originale e file aggiunti non ottiene alcuna bozza.
- I certificati e le password dei certificati non vengono mai scritti in una bozza.
- Se chiudi senza salvare, la bozza viene eliminata.
- Le sessioni sul server vengono eliminate quando chiudi la scheda e scadono dopo [`PDF_EDITOR_SESSION_TTL_HOURS`](/it/guide/configuration#processing-limits) di inattività.

Annulla e ripeti coprono ogni azione, e la cronologia sopravvive ai salvataggi.

## Mobile {#mobile}

Su un telefono le stesse funzioni si trovano dietro una barra in basso che apre pannelli per strumenti, pagine, riquadri e proprietà. Pizzica per ingrandire e trascina con due dita per spostarti. Un dito disegna quando è attivo uno strumento di disegno e altrimenti scorre. La selezione touch ha maniglie più grandi, e una pressione prolungata su un oggetto apre il suo menu (copia, duplica, elimina, commenta, ordine).

## Scorciatoie da tastiera {#shortcuts}

Ctrl è Cmd su Mac. Le scorciatoie vengono ignorate mentre digiti in un campo o mentre è aperta una finestra di dialogo.

| Scorciatoia | Azione |
|---|---|
| Ctrl+Z | Annulla |
| Ctrl+Shift+Z o Ctrl+Y | Ripeti |
| Ctrl+F | Cerca nel documento |
| Ctrl+H (Cmd+Option+F su Mac) | Trova e sostituisci |
| Page Down, Page Up | Pagina successiva, precedente |
| Home, End | Prima, ultima pagina |
| `+` o `=`, `-` | Ingrandisci, riduci |
| `0` | Adatta alla pagina |
| Ctrl+Alt+1 | Dimensione reale |
| Ctrl+Alt+2 | Adatta alla larghezza |
| Tab, Shift+Tab | Seleziona l'oggetto successivo, precedente sulla pagina (strumento Select) |
| Invio | Modifica l'oggetto selezionato, come una casella di testo |
| Tasti freccia | Sposta la selezione di 1 punto (10 con Maiusc) |
| Canc o Backspace | Elimina la selezione |
| Ctrl+C, Ctrl+X, Ctrl+V | Copia, taglia, incolla. Incollare un'immagine dagli appunti di sistema la aggiunge come immagine |
| Ctrl+D | Duplica la selezione |
| Ctrl+A | Seleziona tutti gli oggetti della pagina (strumento Select) |
| Esc | Cancella la selezione, chiude un menu o annulla ciò che stai disegnando |
| Invio (mentre disegni una forma o una misura) | Termina la figura |
| Backspace (mentre disegni) | Rimuove l'ultimo punto |
| Invio, Canc, Esc (strumento Form) | Modifica, elimina o deseleziona il campo scelto |
| Maiusc durante il trascinamento | Mantiene le proporzioni, oppure aggancia la rotazione a 15 gradi |
| Ctrl durante il trascinamento | Disattiva l'aggancio |
| Alt durante il trascinamento (strumento Select) | Forza un riquadro di selezione invece di selezionare il testo |

## Limiti e funzioni non supportate {#limits}

- **La modifica del testo è a livello di span.** Non c'è alcun riflusso dei paragrafi. Per modifiche lunghe serve una nuova casella di testo.
- **Il JavaScript dei moduli non viene eseguito.** Campi calcolati, convalida e azioni restano nel file ma non vengono eseguiti. I valori che digiti vengono salvati così come sono.
- **I moduli XFA non possono essere compilati.** L'editor mostra i campi AcroForm del documento quando ci sono, e segnala quando è presente solo XFA.
- **L'attendibilità della firma non viene verificata.** Il pannello Signatures riporta solo integrità e modifiche, senza verifiche di catena di certificati, revoca o marca temporale, e senza accesso alla rete.
- **Alcune funzioni del documento non sopravvivono a un salvataggio.** Il JavaScript a livello di documento, un `/OpenAction`, i portfolio PDF e le date degli allegati vengono scartati. Le destinazioni con nome vengono scritte come destinazioni di pagina esplicite. Segnalibri, etichette di pagina, metadati, XMP, contenuto facoltativo, preferenze del visualizzatore e file incorporati vengono mantenuti.
- **PDF con tag.** I tag di struttura potrebbero non corrispondere più alle pagine modificate, e le note di salvataggio lo segnalano. Il ripristino dell'accessibilità è fuori ambito.
- **Il testo inserito usa i font inclusi.** Il testo che aggiungi o riscrivi può usare solo il font incorporato originale (per gli span esistenti) o i font di cui dispone il server: Noto Sans, Serif, Mono e Sans CJK, più arabo, ebraico, devanagari, bengalese e thai, e gli standard Helvetica, Times e Courier. Un font non installato ripiega su quello più vicino con un avviso.
- **I limiti** su pagine, oggetti, dimensione dei file aggiunti e sessioni aperte sono impostati dal tuo amministratore. Le pagine sono limitate a 2.000 per impostazione predefinita.
- La collaborazione in tempo reale non è supportata.

## Note per l'auto-hosting {#self-hosting}

- **Font.** L'immagine include il set di font Noto usato dall'editor, installato in `/usr/share/fonts`. Se crei una tua immagine, installa Noto Sans, Noto Serif, Noto Sans Mono, le famiglie CJK e i font delle scritture indicati sopra, oppure indica a `PDF_EDITOR_FONT_DIRS` le directory che li contengono. I font mancanti ripiegano su font standard con un avviso, non fanno fallire un salvataggio.
- **Firma.** La firma con certificato e la convalida delle firme girano nell'ambiente Python del server, incluso nell'immagine.
- **OCR.** Make editable usa lo stesso motore OCR degli strumenti OCR.
- **Limiti e sessioni.** Le variabili `PDF_EDITOR_*` in [Configurazione](/it/guide/configuration#processing-limits) impostano i limiti di pagine, oggetti, file aggiunti e documento di modifica, quante sessioni può tenere aperte un utente, quanto dura una sessione inattiva e dove vengono cercati i font.
- **Permessi.** L'editor è soggetto alle stesse regole di accesso agli strumenti degli altri strumenti PDF, quindi un ruolo senza accesso allo strumento PDF Editor non può aprire né salvare.
- **Archiviazione.** Le sessioni e i loro file aggiunti risiedono nell'archiviazione a oggetti configurata e vengono rimossi dalla pulizia periodica una volta scaduti.
