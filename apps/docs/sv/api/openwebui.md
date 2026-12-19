---
description: "Anslut OpenWebUI eller en annan OpenAPI-verktygsserver till SnapOtter och se vilka endpoints som fungerar från en chattklient."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 66cff1b5eb75
i18n_hash_version: 2
---

# OpenWebUI och OpenAPI-verktygsservrar {#openwebui-and-openapi-tool-servers}

SnapOtter publicerar sitt fullständiga OpenAPI 3.1-dokument på två publika URL:er:

| Format | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Båda beskriver samma API. OpenWebUI och de flesta OpenAPI-verktygsservrar hämtar JSON-formen.

## Anslut OpenWebUI {#connect-openwebui}

1. Öppna Inställningar i SnapOtter och skapa en API-nyckel under API-nycklar. Nyckeln börjar med `si_` och visas bara en gång.
2. Öppna Inställningar > Integrationer (adminavsnittet) och sedan Verktyg i OpenWebUI. Klicka på pluset bredvid Anslutningar (eller Externa verktygsservrar) och lägg till en OpenAPI-anslutning.
3. Ange bas-URL:en till `http://<snapotter-host>:1349`. Under Avancerat anger du openapi.json-URL:en eller sökvägen till /api/v1/openapi.json.
4. Ställ in autentisering på Bearer och klistra in nyckeln `si_...`.
5. Spara, verifiera anslutningen, aktivera verktygen och starta en chatt.

Om SnapOtter körs under en `BASE_PATH` som `/snapotter` sätter du prefixet i bas-URL:en (`http://host/snapotter`) och låter openapi.json-sökvägen vara /api/v1/openapi.json. Specens `servers`-post följer `BASE_PATH`, så verktygsserverns anrop stannar under prefixet.

När OpenWebUI och SnapOtter körs i separata containrar pekar `localhost` på OpenWebUI-containern. Använd ett värdnamn som båda containrarna kan lösa, till exempel Compose-tjänstens namn (`http://snapotter:1349`) eller din LAN-adress. Om API:t nås från värdens webbläsare men inte från OpenWebUI är det oftast orsaken.

## Vad som fungerar från en chattklient {#what-works-from-a-chat-client}

Skrivskyddade rutter och rutter med JSON-indata fungerar över OpenAPI, liksom admin- och metadataendpoints som API-nyckeln får anropa. Exempel är `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` och `GET /api/v1/meme-templates/list`. Nyckelns användare och roll avgör vilka av dem som lyckas.

## Vad som inte fungerar med enbart OpenAPI {#what-does-not-work-over-raw-openapi}

Nästan varje verktygsrutt tar `multipart/form-data` med en binär `file`-del. Generiska OpenAPI-verktygskörare bygger JSON-argument från modellens svar och kan inte skapa en binär filuppladdning, så en prompt som "resize this image" har inget att skicka. Batch- och pipelinesteg som behöver en fil möter samma gräns, och långkörande verktyg returnerar `202 Accepted` med ett jobb som blir klart senare. Se [Progress Tracking](/sv/api/rest#progress-tracking) för async-kontraktet.

Att först ladda upp en fil till biblioteket tar inte bort gränsen. Formulärfältet `fileId` väljer ett befintligt biblioteksobjekt för ett verktygsanrop, men verktygsrutten kräver fortfarande en multipart-förfrågan med en fil-del.

Använd en av dessa vägar för filarbetsflöden i stället:

- **En egen MCP-server.** Den tar lokala sökvägar, bibliotekets `fileId`s eller URL:er och sköter uppladdning, async-väntan och nedladdning i bakgrunden. Begärd i [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Ett eget verktyg eller skript.** Skicka multipart-förfrågan med en API-nyckel och hämta sedan `downloadUrl` när jobbet är klart. [REST API Reference](/sv/api/rest#using-tools) visar förfrågans form.

## Felsökning {#troubleshooting}

- En `401` på varje anrop betyder att nyckeln saknas, har gått ut eller saknar behörighet för rutten.
- En `404` på spec-URL:en betyder oftast fel värd eller port, eller ett saknat `BASE_PATH`-prefix.
- En tom verktygslista efter en lyckad hämtning betyder oftast att verktygsservern inte nådde API-värden, inte att specen är ofullständig. Specen listar varje rutt.

Den interaktiva referensen på `/api/docs` använder samma källdokument, så det som saknas där saknas också i den serverade specen.
