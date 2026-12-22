---
description: "Trwale usuń tekst lub dowolny narysowany obszar z pliku PDF (zweryfikowana prawdziwa redakcja)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 62d8eae5c79b
i18n_hash_version: 2
---

# Zaciemnij PDF {#redact-pdf}

Trwale usuń określony tekst lub dowolny zaznaczony obszar strony z pliku PDF przy użyciu zweryfikowanej prawdziwej redakcji. Zredagowana zawartość jest całkowicie usuwana z pliku, a nie tylko zakrywana czarnym prostokątem.

W aplikacji kliknij **Draw areas**, aby otworzyć strony i przeciągnąć prostokąty nad wszystkim, co ma zniknąć: tekstem, obrazami, zeskanowaną zawartością, podpisami. Przeciągnij prostokąt, aby go przesunąć, lub jego róg, aby zmienić rozmiar. Zaznaczone obszary dotyczą jednego pliku naraz.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Przyjmuje dane formularza multipart z plikiem PDF oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| terms | string[] | Jedno z `terms` lub `areas` | `[]` | Ciągi tekstowe do zredagowania (do 50 terminów, każdy do 200 znaków) |
| areas | object[] | Jedno z `terms` lub `areas` | `[]` | Obszary do zredagowania, do 200. Każdy ma postać `{page, x, y, w, h}`: `page` liczone jest od 0, a `x`, `y`, `w`, `h` to ułamki strony w widoku wyświetlanym (początek w lewym górnym rogu, z uwzględnieniem obrotu strony i obszaru przycięcia) |
| fill | string | Nie | `"black"` | Kolor pozostawionego prostokąta: `black` lub `white` |
| caseSensitive | boolean | Nie | `false` | Czy dopasowanie uwzględnia wielkość liter |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Zaczernij obszar według położenia (tu prostokąt przy górnej krawędzi strony 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Uwagi {#notes}

- Akceptowany format wejściowy: `.pdf`.
- To szybkie (synchroniczne) narzędzie, które zwraca wynik bezpośrednio.
- Wykonuje prawdziwą redakcję: dopasowany tekst jest usuwany ze strumienia treści PDF, a nie jedynie wizualnie zasłaniany.
- Pole `found` w odpowiedzi wskazuje, ile wystąpień terminów zostało zredagowanych; `areas` to liczba zastosowanych obszarów.
- Tekst i obrazy pod obszarem są usuwane: tekst w obszarze jest kasowany ze strony, a piksele obrazu w tym miejscu są zamalowywane. Wynik jest ponownie otwierany i sprawdzany, a żądanie kończy się błędem, jeśli jakikolwiek tekst w obszarze nadal da się wyodrębnić.
- W jednym żądaniu można zredagować do 50 terminów i 200 obszarów. Żądanie wymaga co najmniej jednego z tych dwóch pól.
