---
description: "Trouvez le bord de la page sur une photo, corrigez la perspective et enregistrez la page sous forme de numérisation plane."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: ef8d231d8f1f
i18n_hash_version: 2
---

# Scanner un document {#document-scanner}

Transformez la photo d'une page prise avec un téléphone en numérisation plane. L'outil trouve le bord de la page, supprime la perspective et renvoie la page sous forme de rectangle droit. Vous pouvez aussi définir vous-même les quatre coins de la page.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Accepte des données de formulaire multipart avec un fichier image et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Défaut | Description |
|-----------|------|----------|---------|-------------|
| corners | array | Non | - | Quatre coins de la page. Chaque coin est un objet `{ "x": number, "y": number }` avec des valeurs de 0 à 100, en pourcentage du cadre. Si vous ne définissez pas `corners`, l'outil trouve le bord de la page |
| mode | string | Non | `"color"` | Couleurs de sortie : `color`, `grayscale` ou `black-white` |
| maxDimension | integer | Non | `2400` | Côté le plus long de la numérisation, en pixels (400-6000). Une page plus petite conserve sa taille |

### Modes {#modes}

| Mode | Résultat |
|------|--------|
| `color` | Conserve les couleurs de la photo |
| `grayscale` | Convertit la page en nuances de gris |
| `black-white` | Convertit chaque pixel en noir ou en blanc. L'outil calcule le seuil à partir de la page, ce qui garde le texte lisible sur un fond gris ou jaune |

## Exemple de requête {#example-request}

Trouver automatiquement le bord de la page :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Définir vous-même les coins de la page, en pourcentage du cadre :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` et `height` sont les dimensions de la numérisation, en pixels.
- `detected` vaut `true` lorsque l'outil a trouvé le bord de la page. Il vaut `false` lorsque l'outil n'a pas trouvé de bord de page, ainsi que lorsque vous définissez `corners`.
- `corners` sont les coins utilisés par l'outil, dans l'ordre haut gauche, haut droit, bas droit, bas gauche. Les valeurs sont des fractions du cadre de 0 à 1, et non des pourcentages. Pour les réutiliser comme paramètre `corners`, multipliez chaque valeur par 100.

## Remarques {#notes}

- La détection automatique fonctionne mieux lorsque la page se trouve devant un fond uni d'une luminosité différente, par exemple une page blanche sur une table sombre.
- Lorsque l'outil ne trouve pas de bord de page, il utilise le cadre entier. La requête n'échoue pas, et `detected` vaut `false`. Pour obtenir un meilleur résultat, définissez vous-même `corners`.
- Vous pouvez indiquer les quatre coins dans n'importe quel ordre. L'outil les place dans l'ordre haut gauche, haut droit, bas droit, bas gauche.
- Les quatre coins doivent être des points différents et doivent former une forme convexe. Chaque côté doit mesurer au moins 2 % du cadre, et la forme doit couvrir au moins 2 % du cadre. Sinon, la requête échoue avec une erreur `400`.
- La taille de sortie dépend des bords de la page sur la photo. L'outil réduit la numérisation jusqu'à ce que son côté le plus long ne dépasse pas `maxDimension`. L'outil n'agrandit pas une numérisation.
- Si la numérisation contient plus de pixels que [`MAX_RESIZE_OUTPUT_PIXELS`](/fr/guide/configuration#env-max-resize-output-pixels), la requête échoue avec une erreur `400`.
- L'orientation EXIF est appliquée avant la détection, donc les valeurs des coins se rapportent à la photo redressée.
- Les zones transparentes deviennent blanches. Le format de sortie est identique au format d'entrée.
