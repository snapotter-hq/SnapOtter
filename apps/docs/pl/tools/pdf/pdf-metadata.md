---
description: "Odczytuj i zapisuj metadane dokumentu PDF."
i18n_source_hash: 11de4f7991e4
i18n_provenance: machine
i18n_output_hash: 03020156860d
i18n_hash_version: 2
---

# Metadane PDF {#pdf-metadata}

Odczytuj i aktualizuj pola metadanych dokumentu PDF, takie jak tytuł, autor, temat i słowa kluczowe, albo całkowicie usuń metadane dokumentu. Gdy nie podano żadnych ustawień, istniejące metadane są zwracane bez zmian.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-metadata`

Przyjmuje dane formularza multipart z plikiem PDF oraz opcjonalnym polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| title | string | Nie | - | Tytuł dokumentu (maks. 500 znaków) |
| author | string | Nie | - | Autor dokumentu (maks. 500 znaków) |
| subject | string | Nie | - | Temat dokumentu (maks. 500 znaków) |
| keywords | string | Nie | - | Słowa kluczowe dokumentu (maks. 500 znaków) |
| stripAll | boolean | Nie | false | Usuwa cały słownik Info (daty, Creator, Producer, klucze niestandardowe), każdy strumień XMP (dokumentu, stron, obrazów) i wszystkie dane aplikacji PieceInfo, a następnie zapisuje podane powyżej pola |
| removeAttachments | boolean | Nie | false | Usuwa też osadzone pliki: listę załączników dokumentu, adnotacje załączników plikowych i pliki powiązane (`/AF`). Wymaga `stripAll` |

Wszystkie parametry są opcjonalne. Pominięte pola pozostają bez zmian, chyba że ustawiono `stripAll`.

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"title": "Q2 Report", "author": "Finance Team"}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.pdf",
  "originalSize": 245000,
  "processedSize": 245200,
  "metadata": {
    "title": "Q2 Report",
    "author": "Finance Team",
    "subject": "",
    "keywords": ""
  }
}
```

## Uwagi {#notes}

- Akceptowany format wejściowy: `.pdf`.
- To szybkie (synchroniczne) narzędzie, które zwraca wynik bezpośrednio.
- Pole `metadata` w odpowiedzi zawiera wynikowe metadane po wszystkich aktualizacjach.
- Aby odczytać metadane bez ich modyfikowania, pomiń pole `settings` lub wyślij pusty obiekt.
- Każde pole metadanych jest ograniczone do 500 znaków.
- Przy `stripAll` odpowiedź zawiera także `stripped`: klucze Info, które usunięto (`removed`), czy usunięto strumień XMP dokumentu (`xmpRemoved`), poziom PDF/A zadeklarowany przez wejście (`pdfa` lub `null`), ile strumieni XMP zdjęto ze stron, obrazów i innych obiektów (`objectXmpRemoved`), ile słowników PieceInfo usunięto (`pieceInfoRemoved`) oraz ile osadzonych plików usunięto (`attachmentsRemoved`, zawsze `0` bez `removeAttachments`). Usunięcie XMP narusza zgodność z PDF/A.
- `stripAll` samo w sobie zachowuje osadzone załączniki, ponieważ ich usunięcie zmienia treść dokumentu. Dodaj `removeAttachments`, aby je również usunąć. Usuwa to dołączony XML z e-faktur ZUGFeRD i Factur-X oraz narusza zgodność z PDF/A-3.
- Wysłanie `removeAttachments` bez `stripAll` zwraca 400.
