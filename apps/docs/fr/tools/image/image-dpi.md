---
description: "Définissez ou vérifiez la résolution d'impression (DPI) d'une image."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 8f301d3e76d6
i18n_hash_version: 2
---

# Définir le DPI d'une image {#image-dpi}

Définissez la résolution d'impression stockée dans une image, ou rééchantillonnez ses pixels pour qu'elle garde la même taille physique à une nouvelle résolution. La réponse indique aussi la densité que portait le fichier avant la modification.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Accepte des données de formulaire multipart avec un fichier image et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | Non | `300` | Résolution d'impression en points par pouce (1-2400) |
| mode | string | Non | `"metadataOnly"` | `metadataOnly` modifie uniquement la balise ; `resample` met les pixels à l'échelle pour que la taille d'impression reste la même |

### Modes {#modes}

- `metadataOnly` écrit une nouvelle balise de densité et ne touche à aucun pixel. La taille d'impression change, pas le nombre de pixels.
- `resample` met les pixels à l'échelle pour conserver la taille physique à la nouvelle résolution. Si l'entrée n'a pas de densité, il n'y a pas de taille physique à préserver, donc l'outil écrit la balise sans rééchantillonner.

Un JPEG de 3000 x 2000 balisé à 72 DPI s'imprime à 41.7 x 27.8 pouces. Le rééchantillonner à 300 DPI nécessiterait 12,500 x 8,333 pixels, ce qui dépasse la limite de 67,108,864 pixels, donc le sens utile est vers le bas. Rééchantillonner ce fichier à 36 DPI donne 1,500 x 1,000 pixels et conserve la même taille d'impression.

PNG, JPEG et TIFF stockent une densité. WebP, GIF, AVIF et JXL abandonnent la valeur sans prévenir, donc l'outil les refuse avec `DPI_UNSUPPORTED_FORMAT`.

Un TIFF multipage conserve toutes ses pages en mode `metadataOnly`. `resample` est refusé pour une pile de pages parce que la balise de densité est globale, et la requête échoue avec `INVALID_SETTINGS`.

Un APNG animé est refusé parce que modifier sa densité aplatirait l'animation en une seule image. Convertissez-le d'abord en PNG fixe.

## Exemple de requête {#example-request}

Définir la balise à 300 DPI sans toucher aux pixels :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` vaut `null` lorsque l'entrée ne portait aucune densité.
- `resampled` vaut `true` uniquement lorsque `mode` valait `resample` et que les pixels ont été mis à l'échelle.

## Remarques {#notes}

- `metadataOnly` est la valeur par défaut sûre : il ne modifie jamais les pixels et ne recompresse jamais l'image.
- Le rééchantillonnage respecte aussi la limite de 16,383 pixels par côté et le plafond de pixels en sortie, et échoue avec `RESULT_TOO_LARGE` lorsque l'image mise à l'échelle dépasserait l'un ou l'autre.
- La densité maximale est de 2400 DPI.
- La sortie conserve le format d'entrée.
