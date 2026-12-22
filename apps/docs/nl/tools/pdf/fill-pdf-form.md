---
description: "Vul de formuliervelden van een PDF in en vlakt het resultaat af."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: 8da17b27c2a8
i18n_hash_version: 2
---

# PDF-formulier invullen {#fill-pdf-form}

Typ waarden in de AcroForm-velden van een PDF en bak ze standaard in de pagina, zodat de download geen bewerkbaar formulier meer is.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Accepteert multipart-formuliergegevens met een PDF-bestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| fields | object | Nee | `{}` | Veldnaam naar waarde. De sleutels zijn de AcroForm-veldnamen van het formulier, elk tot 500 tekens, en de map bevat maximaal 200 vermeldingen. |
| flatten | boolean | Nee | `true` | Bakt de ingevulde widgets in de pagina-inhoud. Zet op `false` om het formulier bewerkbaar te houden. |

### Veldtypen {#field-values}

| Veldtype | Waarde |
|------------|-------|
| Tekst en meerregelige tekst | tekenreeks, tot 20.000 tekens |
| Selectievakje | boolean (`true` vinkt het aan) |
| Radiogroep | tekenreeks met de naam van de gekozen optie, zoals `"Yes"` |
| Keuzelijst met invoervak | tekenreeks met de naam van de gekozen optie |
| Lijstvak | tekenreeks, of een reeks tekenreeksen voor een lijst met meervoudige selectie (tot 100 waarden, elk tot 2.000 tekens) |

De namen komen uit de PDF zelf. Een naam die meerdere widgets delen, behandelt de hele groep: een radiogroep neemt de optie waarvan je de actieve status opgeeft, en een veld dat op meerdere pagina's terugkomt wordt op elke pagina ingevuld. Een veld dat het document als alleen-lezen markeert, blijft ongewijzigd en wordt vermeld in `readOnly`. Een opgegeven naam waarvoor het document geen widget heeft, wordt vermeld in `unmatched`. Handtekeningvelden kunnen niet worden ingevuld, dus een opgegeven handtekeningnaam wordt genegeerd en als niet-overeenkomend gemeld.

De webapp leest dezelfde namen wanneer je een PDF uploadt: hij toont elk veld, laat alleen-lezen velden uitgeschakeld, slaat handtekeningen over en stuurt de bewerkbare waarden als `fields`.

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Opmerkingen {#notes}

- Geaccepteerd invoerformaat: `.pdf`.
- Dit is een snel (synchroon) hulpmiddel dat het resultaat direct teruggeeft.
- `flatten` staat standaard op `true`. Ingebakken waarden blijven zichtbaar als statische tekst en de uitvoer heeft geen interactieve velden. Met `flatten: false` blijven de waarden bewerkbaar in een PDF-lezer.
- `filled` telt de veldnamen die het verzoek heeft ingesteld. `unmatched` en `readOnly` vermelden opgegeven namen die niet zijn geschreven.
- XFA-formulieren zijn een ander formaat en kunnen hier niet worden ingevuld; het verzoek mislukt met `XFA_FORM_UNSUPPORTED`.
- Een PDF zonder invulbare velden, inclusief een scan zonder tekstlaag, mislukt met `NO_FORM_FIELDS`.
- Invullen vereist PyMuPDF. Als het niet is geïnstalleerd, mislukt het verzoek met `ENGINE_UNAVAILABLE` (503).
