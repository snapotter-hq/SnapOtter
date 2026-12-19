---
description: "Połącz wiele plików tekstowych, Markdown lub e-mail w jeden, w wybranej kolejności."
i18n_source_hash: 8d6dfe233283
i18n_provenance: machine
i18n_output_hash: f5dea9e6b95c
i18n_hash_version: 2
---

# Scal pliki tekstowe {#merge-text}

Połącz wiele plików tekstowych, Markdown lub e-mail w jeden plik. Pliki są łączone w kolejności wysyłania, więc jeśli kolejność ma znaczenie, zmień ją na liście przed uruchomieniem.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/files/merge-text`

Przyjmuje dane formularza multipart z co najmniej dwoma plikami tekstowymi i opcjonalnym ciągiem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Domyślnie | Opis |
|-----------|------|---------|-------------|
| `separator` | string | `"blank-line"` | Co wstawić między pliki: `"blank-line"`, `"rule"` (wiersz `---`) lub `"filename-heading"` (nazwa każdego pliku jako nagłówek) |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/merge-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@chapter-1.md" \
  -F "file=@chapter-2.md" \
  -F 'settings={"separator":"filename-heading"}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/merged.md",
  "originalSize": 8200,
  "processedSize": 8240
}
```

## Uwagi {#notes}

- Akceptuje pliki `.txt`, `.md`, `.markdown`, `.csv`, `.log` i `.eml`, od 2 do 50 w jednym żądaniu.
- Każdy plik tekstowy musi być tekstem UTF-8. Plik binarny lub tekstowy inny niż UTF-8 zostaje odrzucony, a jego nazwa pojawia się w komunikacie o błędzie.
- Każdy plik `.eml` jest spłaszczany przed połączeniem: krótki blok `From`, `To`, `Date` i `Subject` tylko z nagłówkami, które ma wiadomość, wiersz `Attachments` z nazwami załączników, jeśli są, a potem treść wiadomości. Zawartość załączników nie jest dołączana.
- Część `text/plain` wiadomości ma pierwszeństwo; wiadomość zawierająca tylko HTML jest zamieniana na czytelny tekst. Plik `.eml`, którego nie można odczytać, zostaje odrzucony, a jego nazwa pojawia się w komunikacie o błędzie.
- Gdy wszystkie dane wejściowe mają to samo rozszerzenie, wynik je zachowuje (`merged.md`, `merged.log`). Mieszane dane wejściowe oraz każde przesłanie zawierające plik `.eml` dają `merged.txt`.
- Z `filename-heading` wynik Markdown używa nagłówków `# name.md`, a wynik w zwykłym tekście używa wierszy znaczników `==> name.txt <==`.
- Puste wiersze na końcu każdego pliku są obcinane, aby separator znalazł się czysto między dokumentami. Początkowy znacznik kolejności bajtów jest pomijany.
- Pliki CSV są łączone jako zwykły tekst. Użyj [Scal pliki CSV](./merge-csvs), aby połączyć tabele z jednym wierszem nagłówka.
