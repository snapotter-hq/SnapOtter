---
description: "Disegna frecce, forme, didascalie di testo, evidenziazioni e aree sfocate su un'immagine."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 7e72080358dc
i18n_hash_version: 2
---

# Annota immagine {#annotate}

Annota un'immagine con frecce, rettangoli, cerchi, linee, testo, tratti a mano libera, evidenziazioni e aree sfocate. Si apre direttamente su un'area di disegno, con una freccia rossa come impostazione predefinita, così uno screenshot si annota in pochi secondi.

## Usare l'area di disegno {#using-the-canvas}

Carica un'immagine, scegli uno strumento e trascina sull'immagine per disegnare. L'area di disegno riutilizza quella dell'editor di immagini, quindi gli oggetti restano modificabili finché non li applichi.

| Strumento | Scorciatoia | Cosa disegna |
|------|----------|---------------|
| Freccia | `A` | Una freccia dal punto in cui premi a quello in cui rilasci |
| Rettangolo | `R` | Un rettangolo |
| Cerchio | `O` o `E` | Un'ellisse. Tieni premuto Maiusc per un cerchio perfetto |
| Linea | `L` | Una linea retta. Tieni premuto Maiusc per allinearla |
| Testo | `T` | Fai clic, poi scrivi |
| Disegna | `D` | Un tratto a mano libera |
| Evidenzia | `H` | Un tratto di evidenziatore traslucido |
| Sfoca | `B` | Un'area sfocata, per nascondere dettagli sensibili |
| Seleziona | `V` | Seleziona, sposta e ridimensiona gli oggetti inseriti |

Annulla è `Ctrl+Z` (`Cmd+Z` su macOS) e ripeti è `Ctrl+Shift+Z` o `Ctrl+Y`. `Delete` o `Backspace` rimuove gli oggetti selezionati. Le scorciatoie vengono ignorate mentre scrivi in un campo di testo.

### Controlli del pannello {#panel-controls}

- **Colore:** una riga di campioni e un selettore di colore personalizzato. Il valore predefinito è il rosso (`#EF4444`).
- **Riempimento forma:** `Outline`, `Tint` o `Solid`, per rettangoli e cerchi.
- **Spessore tratto:** lo spessore della linea. Il valore predefinito è 4 px.
- **Dimensione carattere:** per lo strumento Testo.
- **Dimensione sfocatura** e **Intensità sfocatura:** per lo strumento Sfoca.
- **Annulla**, **Ripeti**, **Elimina selezione**, **Cancella tutto** e **Adatta alla vista**.
- **Formato di output:** `Same as original`, PNG, JPEG, WebP, AVIF o TIFF, con un cursore **Qualità** per i formati con perdita.

**Applica annotazioni** resta disabilitato finché non hai disegnato almeno un'annotazione.

### Dopo l'applicazione {#after-you-apply}

Il server disegna le annotazioni sull'immagine originale alla piena risoluzione e il risultato si apre in un confronto prima e dopo. Fai clic su **Modifica impostazioni** per tornare all'area di disegno con gli oggetti ancora al loro posto, modificali e applica di nuovo. Uscendo dallo strumento l'area di disegno viene svuotata.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Accetta dati di modulo multipart con un'immagine `file` e un campo JSON `settings`. Puoi inviare un'altra parte `file`: un PNG trasparente che viene composto sopra l'immagine (vedi [Modalità overlay](#overlay-mode)).

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| annotations | array | No | `[]` | Fino a 200 annotazioni, disegnate in ordine (vedi sotto) |
| format | string | No | `"auto"` | `auto` mantiene il formato di input. Altrimenti `png`, `jpeg`, `jpg`, `webp`, `avif` o `tiff` |
| quality | number | No | `95` | Qualità di output per i formati con perdita (da 1 a 100) |

### Elementi di annotazione {#annotation-items}

Coordinate e dimensioni sono espresse in pixel dell'immagine di origine.

| Campo | Tipo | Predefinito | Descrizione |
|-------|------|---------|-------------|
| type | string | - | Obbligatorio. `arrow`, `rect`, `ellipse`, `line`, `text` o `blur` |
| x, y | number | `0` | Angolo in alto a sinistra (punto iniziale per `arrow` e `line`; origine del testo per `text`). Da 0 a 50000 |
| width, height | number | `100` | Dimensione della forma o dell'area sfocata. Da 1 a 50000 |
| x2, y2 | number | - | Punto finale per `arrow` e `line`. Se omesso, la fine è `x + width`, `y` |
| points | number[] | - | Elenco piatto di coordinate. Per `arrow` e `line`, i primi quattro valori (`x1, y1, x2, y2`) sostituiscono gli altri campi di posizione. Fino a 2000 valori |
| text | string | - | Testo di un elemento `text`, fino a 1000 caratteri |
| color | string | `"#EF4444"` | Colore di tratto, freccia o testo in formato esadecimale (`#RRGGBB`) |
| fill | string | - | Colore di riempimento per `rect` e `ellipse`. Se omesso, la forma ha solo il contorno. Per le frecce colora solo la punta |
| strokeWidth | number | `4` | Spessore della linea (da 1 a 100) |
| fontSize | number | `28` | Dimensione del testo in pixel (da 8 a 300) |
| opacity | number | `1` | Da `0.05` a `1` |
| blurSigma | number | `12` | Intensità della sfocatura per gli elementi `blur` (da 1 a 100) |

## Esempio di richiesta {#example-request}

Una freccia, un'area riquadrata e una didascalia:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Sfocare un'area, come un indirizzo email:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Modalità overlay {#overlay-mode}

Invia una seconda parte `file` con un PNG trasparente per comporre un tuo livello di disegno sopra l'immagine. L'overlay viene adattato alle dimensioni dell'immagine, quindi dovrebbe avere lo stesso rapporto d'aspetto. È così che l'area di disegno web invia il proprio disegno. Puoi combinarla con `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Note {#notes}

- Gli elementi vengono disegnati nell'ordine indicato: prima le aree sfocate vengono applicate ai pixel originali, poi gli altri elementi vengono disegnati sopra. Una sfocatura non ammorbidisce mai una freccia o un testo posto sopra di essa.
- Gli input GIF, WebP e APNG animati mantengono tutti i fotogrammi e ogni fotogramma riceve le stesse annotazioni.
- Il testo usa il carattere sans-serif predefinito del server e va a capo al bordo destro dell'immagine. Un testo che risulterebbe troppo grande viene rifiutato con un errore 400. Usa una dimensione del carattere più piccola o un testo più breve.
- La sfocatura è distruttiva nel file di output: i pixel coperti non possono essere recuperati dal risultato.
- Con `format` impostato su `auto`, l'output ha lo stesso formato dell'input. Gli input HEIC, RAW, PSD e SVG vengono decodificati prima dell'elaborazione.
