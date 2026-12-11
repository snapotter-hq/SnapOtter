---
description: "Recadrez une signature sur son tracé, fixez le cadre exact en pixels et gardez-la sous un plafond en Ko."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: df35e9c84ef3
i18n_hash_version: 2
---

# Signature pour formulaires {#signature-for-forms}

Transformez une photo ou un scan de signature en une image propre et à la bonne taille pour un formulaire en ligne. L'outil binarise le scan en encre et papier, supprime la marge vide, ajuste l'encre dans un cadre que vous choisissez et compresse le résultat sous un plafond de taille.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Accepte des données de formulaire multipart avec un fichier image et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| width | integer | Non | `140` | Largeur du cadre de la signature en pixels |
| height | integer | Non | `60` | Hauteur du cadre de la signature en pixels |
| background | string | Non | `"white"` | `white` conserve un fond blanc opaque ; `transparent` ne garde que l'encre et force une sortie PNG |
| format | string | Non | `"png"` | `png` ou `jpeg`. Un fond transparent renvoie toujours du PNG |
| maxSizeKb | number | Non | `10` | Taille de fichier maximale que l'outil peut renvoyer, en Ko (1 Ko = 1000 octets), jusqu'à 10240 |
| threshold | integer | Non | `180` | Seuil de 1 à 254. Les pixels plus sombres que cette valeur comptent comme de l'encre |

### Ce que fait l'outil {#what-the-tool-does}

- Aplatit la transparence sur du blanc, convertit l'image en niveaux de gris et la binarise à `threshold`.
- Repère le cadre de l'encre et supprime le papier autour.
- Ajuste l'encre recadrée dans le cadre de `width` x `height` sans l'étirer, de sorte que le rapport d'aspect est conservé. Le reste du cadre reste blanc ou transparent.
- Compresse le résultat sous `maxSizeKb` sans réduire le cadre.

## Exemple de requête {#example-request}

Un PNG transparent dans un cadre de 140 x 60, sous 10 Ko :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` indique le cadre de l'encre avant son ajustement dans la sortie.
- `formatChanged` vaut `true` lorsqu'une requête JPEG a été remplacée par du PNG à cause d'un fond transparent.

## Remarques {#notes}

- Si aucun pixel n'est assez sombre à `threshold`, la requête échoue avec `NO_SIGNATURE_INK`. Augmentez le seuil ou envoyez un scan plus foncé.
- Si le cadre ne peut pas passer sous `maxSizeKb` sans être réduit, la requête échoue avec `TARGET_SIZE_UNREACHABLE`. Augmentez `maxSizeKb` ou utilisez un cadre plus petit.
- Une requête `jpeg` avec `background: "transparent"` renvoie du PNG et définit `formatChanged` sur `true`.
