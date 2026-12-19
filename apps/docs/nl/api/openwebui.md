---
description: "Verbind OpenWebUI of een andere OpenAPI-toolserver met SnapOtter en lees welke endpoints vanuit een chatclient werken."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 8cee517993a3
i18n_hash_version: 2
---

# OpenWebUI en OpenAPI-toolservers {#openwebui-and-openapi-tool-servers}

SnapOtter publiceert het volledige OpenAPI 3.1-document op twee openbare URL's:

| Formaat | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Beide beschrijven dezelfde API. OpenWebUI en de meeste OpenAPI-toolservers laden de JSON-vorm.

## OpenWebUI verbinden {#connect-openwebui}

1. Open in SnapOtter de instellingen en maak een API-sleutel aan onder API-sleutels. De sleutel begint met `si_` en wordt één keer getoond.
2. Open in OpenWebUI Instellingen > Integraties (het beheerdersgedeelte) en dan Tools. Klik op de plus naast Connectors (of Externe toolservers) en voeg een OpenAPI-connector toe.
3. Stel de basis-URL in op `http://<snapotter-host>:1349`. Stel in het gedeelte Geavanceerd de openapi.json-URL of het pad in op /api/v1/openapi.json.
4. Zet authenticatie op Bearer en plak de sleutel `si_...`.
5. Sla op, controleer de verbinding, schakel de tools in en start een chat.

Als SnapOtter onder een `BASE_PATH` zoals `/snapotter` draait, zet het voorvoegsel in de basis-URL (`http://host/snapotter`) en laat het openapi.json-pad op /api/v1/openapi.json. De `servers`-regel van de spec volgt `BASE_PATH`, zodat verzoeken van de toolserver onder het voorvoegsel blijven.

Als OpenWebUI en SnapOtter in aparte containers draaien, wijst `localhost` naar de OpenWebUI-container. Gebruik een hostnaam die beide containers kunnen oplossen, zoals de Compose-servicenaam (`http://snapotter:1349`) of je LAN-adres. Als de API bereikbaar is vanuit de browser op de host maar niet vanuit OpenWebUI, is dat meestal de reden.

## Wat vanuit een chatclient werkt {#what-works-from-a-chat-client}

Alleen-lezen- en JSON-routes werken via OpenAPI, net als de admin- en metadata-endpoints die de API-sleutel mag aanroepen. Voorbeelden zijn `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` en `GET /api/v1/meme-templates/list`. De gebruiker en rol van de sleutel bepalen welke daarvan slagen.

## Wat met alleen OpenAPI niet werkt {#what-does-not-work-over-raw-openapi}

Bijna elke toolroute verwacht `multipart/form-data` met een binair `file`-deel. Generieke OpenAPI-toolrunners bouwen JSON-argumenten uit het antwoord van het model en kunnen geen binaire bestandsupload maken, dus een prompt als "resize this image" heeft niets te versturen. Batch- en pipelinestappen die een bestand nodig hebben lopen tegen dezelfde grens aan, en langdurige tools geven `202 Accepted` terug met een job die later eindigt. Zie [Progress Tracking](/nl/api/rest#progress-tracking) voor het async-contract.

Een bestand eerst naar de bibliotheek uploaden haalt de grens niet weg. Het formulierveld `fileId` kiest een bestaand bibliotheekitem voor een toolaanroep, maar de toolroute vereist nog steeds een multipart-verzoek met een bestandsdeel.

Gebruik voor bestandsworkflows een van deze routes:

- **Een eigen MCP-server.** Die accepteert lokale paden, `fileId`s uit de bibliotheek of URL's, en regelt de upload, het async wachten en de download op de achtergrond. Aangevraagd in [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Een eigen tool of script.** Stuur het multipart-verzoek met een API-sleutel en haal daarna `downloadUrl` op wanneer de job klaar is. De [REST API Reference](/nl/api/rest#using-tools) toont de vorm van het verzoek.

## Problemen oplossen {#troubleshooting}

- Een `401` bij elke aanroep betekent dat de sleutel ontbreekt, verlopen is of geen toestemming heeft voor die route.
- Een `404` op de spec-URL betekent meestal de verkeerde host of poort, of een ontbrekend `BASE_PATH`-voorvoegsel.
- Een lege toollijst na een geslaagde fetch betekent meestal dat de toolserver de API-host niet kon bereiken, niet dat de spec onvolledig is. De spec noemt elke route.

De interactieve referentie op `/api/docs` gebruikt hetzelfde brondocument, dus wat daar ontbreekt ontbreekt ook in de geserveerde spec.
