---
description: "Dodaj pola tekstowe, prostokąty i linie w dowolnym miejscu pliku PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 335093dd9ef3
i18n_hash_version: 2
---

# Annotate PDF {#annotate-pdf}

Dodaj nowy tekst, prostokąty i linie na stronach pliku PDF. W aplikacji kliknij **Dodaj tekst i kształty**, wybierz narzędzie i przeciągnij na stronie. Zaznacz element, aby zmienić jego tekst, czcionkę, rozmiar, kolor, wypełnienie lub grubość linii.

To narzędzie dodaje wyłącznie nową zawartość. Edycja tekstu, który już jest w pliku PDF, nie jest obsługiwana. Aby usunąć istniejący tekst, użyj [Redact PDF](/pl/tools/pdf/redact-pdf).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Przyjmuje dane formularza multipart z plikiem PDF i polem JSON `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| items | object[] | Tak | - | 1-200 elementów do narysowania. Każdy ma `kind` o wartości `text`, `rect` lub `line` oraz poniższe pola rozmieszczenia |

Każdy element ma rozmieszczenie, w którym używane są te same ułamki strony co w [Sign PDF](/pl/tools/pdf/sign-pdf):

| Field | Type | Description |
|-------|------|-------------|
| page | integer | Indeks strony PDF liczony od zera |
| x, y | number | Lewy górny róg jako ułamki strony w widoku wyświetlanym (z uwzględnieniem obrotu strony i obszaru przycinania) |
| w, h | number | Szerokość i wysokość jako ułamki strony |

Elementy tekstowe (`kind: "text"`):

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| text | string | - | Do 2000 znaków. Tylko litery łacińskie, cyfry i typowa interpunkcja |
| fontSize | number | `12` | Rozmiar w punktach, 4-144. Tekst, który wykraczałby poza pole, jest zmniejszany, aż się zmieści |
| font | string | `"helv"` | `helv` (bezszeryfowa), `tiro` (szeryfowa) lub `cour` (o stałej szerokości) |
| bold | boolean | `false` | Użyj pogrubionej odmiany |
| color | string | `"#000000"` | Kolor szesnastkowy |

Elementy prostokątne (`kind: "rect"`): `color` (obrys, domyślnie `#000000`), `fill` (kolor szesnastkowy lub `null`, domyślnie `null`) i `strokeWidth` (punkty, 0-24, domyślnie `2`).

Elementy liniowe (`kind: "line"`): `color`, `strokeWidth` (punkty, 0.25-24, domyślnie `2`) i `flip`. Linia biegnie od lewego górnego rogu pola do prawego dolnego; `flip: true` prowadzi ją od lewego dolnego do prawego górnego.

## Example Request {#example-request}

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

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notes {#notes}

- Akceptowany format wejściowy: `.pdf`.
- To szybkie (synchroniczne) narzędzie, które zwraca wynik bezpośrednio.
- Elementy są zapisywane w treści strony, więc nie można ich później edytować w przeglądarce PDF.
- Tekst używa standardowych czcionek PDF, więc nic nie zależy od czcionek zainstalowanych na serwerze. Znaki spoza zakresu łacińskiego są odrzucane z kodem 400.
- Obsługiwane są obrócone strony i strony z przesuniętym obszarem przycinania: rozmieszczenia to ułamki strony tak, jak widzi ją przeglądarka.
