---
description: "Aggiungi caselle di testo, rettangoli e linee in qualsiasi punto di un PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: c1a868025600
i18n_hash_version: 2
---

# Annota PDF {#annotate-pdf}

Aggiungi nuovo testo, rettangoli e linee alle pagine di un PDF. Nell'app, fai clic su **Add text and shapes**, scegli uno strumento e trascina sulla pagina. Seleziona un elemento per modificarne il testo, il carattere, la dimensione, il colore, il riempimento o lo spessore della linea.

Questo strumento aggiunge solo nuovo contenuto. La modifica del testo già presente nel PDF non è supportata. Per rimuovere il testo esistente, usa [Redigi PDF](/it/tools/pdf/redact-pdf).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Accetta dati multipart form con un file PDF e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| items | object[] | Sì | - | 1-200 elementi da disegnare. Ciascuno ha un `kind` pari a `text`, `rect` o `line`, più i campi di posizionamento qui sotto |

Ogni elemento include un posizionamento, che usa le stesse frazioni di pagina di [Sign PDF](/it/tools/pdf/sign-pdf):

| Campo | Tipo | Descrizione |
|-------|------|-------------|
| page | integer | Indice di pagina PDF a base zero |
| x, y | number | Angolo in alto a sinistra come frazioni della pagina così come viene visualizzata (con rotazione della pagina e crop box applicati) |
| w, h | number | Larghezza e altezza come frazioni della pagina |

Elementi di testo (`kind: "text"`):

| Campo | Tipo | Predefinito | Descrizione |
|-------|------|---------|-------------|
| text | string | - | Fino a 2000 caratteri. Solo lettere latine, cifre e punteggiatura comune |
| fontSize | number | `12` | Dimensione in punti, 4-144. Il testo che supererebbe il proprio riquadro si riduce finché non ci sta |
| font | string | `"helv"` | `helv` (sans-serif), `tiro` (serif) o `cour` (monospace) |
| bold | boolean | `false` | Usa il grassetto |
| color | string | `"#000000"` | Colore esadecimale |

Elementi rettangolo (`kind: "rect"`): `color` (contorno, default `#000000`), `fill` (colore esadecimale o `null`, default `null`) e `strokeWidth` (punti, 0-24, default `2`).

Elementi linea (`kind: "line"`): `color`, `strokeWidth` (punti, 0.25-24, default `2`) e `flip`. Una linea va dall'angolo in alto a sinistra del suo riquadro a quello in basso a destra; `flip: true` la fa andare da in basso a sinistra a in alto a destra.

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Note {#notes}

- Formato di input accettato: `.pdf`.
- Questo è uno strumento rapido (sincrono) che restituisce direttamente il risultato.
- Gli elementi vengono scritti nel contenuto della pagina, quindi non possono essere modificati in seguito in un visualizzatore PDF.
- Il testo usa i caratteri PDF standard, quindi nulla dipende dai caratteri installati sul server. I caratteri al di fuori dell'intervallo latino vengono rifiutati con un 400.
- Le pagine ruotate e quelle con un crop box spostato sono gestite: i posizionamenti sono frazioni della pagina così come la mostra un visualizzatore.
