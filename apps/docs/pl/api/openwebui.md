---
description: "Połącz OpenWebUI lub inny serwer narzędzi OpenAPI z SnapOtter i sprawdź, które punkty końcowe działają z klienta czatu."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 8af802f3994f
i18n_hash_version: 2
---

# OpenWebUI i serwery narzędzi OpenAPI {#openwebui-and-openapi-tool-servers}

SnapOtter publikuje pełny dokument OpenAPI 3.1 pod dwoma publicznymi adresami URL:

| Format | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Oba opisują to samo API. OpenWebUI i większość serwerów narzędzi OpenAPI pobiera formę JSON.

## Połączenie z OpenWebUI {#connect-openwebui}

1. W SnapOtter otwórz Ustawienia i utwórz klucz API w sekcji Klucze API. Klucz zaczyna się od `si_` i jest pokazywany tylko raz.
2. W OpenWebUI otwórz Ustawienia > Integracje (sekcja administratora), a potem Narzędzia. Kliknij plus obok Connectors (lub External Tool Servers) i dodaj konektor OpenAPI.
3. Ustaw bazowy URL na `http://<snapotter-host>:1349`. W sekcji Zaawansowane ustaw URL lub ścieżkę openapi.json na /api/v1/openapi.json.
4. Ustaw uwierzytelnianie na Bearer i wklej klucz `si_...`.
5. Zapisz, sprawdź połączenie, włącz narzędzia i rozpocznij czat.

Jeśli SnapOtter działa pod `BASE_PATH` takim jak `/snapotter`, dodaj prefiks do bazowego URL (`http://host/snapotter`), a ścieżkę openapi.json pozostaw jako /api/v1/openapi.json. Wpis `servers` w specyfikacji podąża za `BASE_PATH`, więc żądania serwera narzędzi pozostają pod prefiksem.

Gdy OpenWebUI i SnapOtter działają w osobnych kontenerach, `localhost` wskazuje kontener OpenWebUI. Użyj nazwy hosta, którą rozwiązują oba kontenery, na przykład nazwy usługi Compose (`http://snapotter:1349`) lub adresu w sieci LAN. Jeśli API jest dostępne z przeglądarki na hoście, ale nie z OpenWebUI, to zwykle jest tego powód.

## Co działa z klienta czatu {#what-works-from-a-chat-client}

Trasy tylko do odczytu i trasy z wejściem JSON działają przez OpenAPI, podobnie jak punkty końcowe administracji i metadanych, które klucz API może wywoływać. Przykłady to `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` i `GET /api/v1/meme-templates/list`. Użytkownik i rola klucza decydują, które z nich się udadzą.

## Co nie działa przez sam OpenAPI {#what-does-not-work-over-raw-openapi}

Prawie każda trasa narzędzia przyjmuje `multipart/form-data` z binarną częścią `file`. Ogólne wykonawcy narzędzi OpenAPI budują argumenty JSON z odpowiedzi modelu i nie potrafią utworzyć binarnego przesyłania pliku, więc polecenie typu "resize this image" nie ma czego wysłać. Kroki wsadowe i potokowe, które potrzebują pliku, napotykają ten sam limit, a długo działające narzędzia zwracają `202 Accepted` z zadaniem kończącym się później. Zobacz [Progress Tracking](/pl/api/rest#progress-tracking) o kontrakcie asynchronicznym.

Wcześniejsze przesłanie pliku do biblioteki samo nie usuwa limitu. Pole formularza `fileId` wybiera istniejący element biblioteki dla wywołania narzędzia, ale trasa narzędzia nadal wymaga żądania multipart z częścią pliku.

Do przepływów pracy z plikami użyj jednej z tych dróg:

- **Własny serwer MCP.** Przyjmuje lokalne ścieżki, `fileId` z biblioteki lub adresy URL i sam obsługuje przesyłanie, asynchroniczne oczekiwanie i pobieranie. Zgłoszone w [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Własne narzędzie lub skrypt.** Wyślij żądanie multipart z kluczem API, a następnie pobierz `downloadUrl`, gdy zadanie się zakończy. [REST API Reference](/pl/api/rest#using-tools) pokazuje format żądania.

## Rozwiązywanie problemów {#troubleshooting}

- `401` przy każdym wywołaniu oznacza, że klucz jest nieobecny, wygasł lub nie ma uprawnień do tej trasy.
- `404` pod adresem specyfikacji zwykle oznacza zły host lub port albo brakujący prefiks `BASE_PATH`.
- Pusta lista narzędzi po udanym pobraniu zwykle oznacza, że serwer narzędzi nie dotarł do hosta API, a nie że specyfikacja jest niekompletna. Specyfikacja wymienia każdą trasę.

Interaktywna dokumentacja pod `/api/docs` używa tego samego dokumentu źródłowego, więc czego tam brakuje, tego brakuje też w udostępnianej specyfikacji.
