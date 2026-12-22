---
description: "Supprimez automatiquement les filigranes texte des images, à partir de zones fixes enregistrées dans un préréglage ou en détectant le texte par OCR, puis comblez le vide avec l'inpainting LaMa."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 5737c2e4c054
i18n_hash_version: 2
---

# Supprimer le filigrane texte {#remove-text-watermark}

Construit le masque d'effacement à votre place et le comble avec le même inpainting LaMa que celui de la Gomme d'objets. Il n'y a rien à peindre à la main, donc l'outil traite un lot entier et fonctionne aussi via l'API.

Deux façons d'indiquer où se trouve le filigrane, qui peuvent se combiner :

- **Zones fixes.** Un rectangle exprimé en fractions de l'image, par exemple le coin inférieur droit. La même zone s'adapte à toutes les tailles de photo, donc un seul préréglage enregistré convient à un fournisseur dont le filigrane est toujours au même endroit.
- **Détection.** L'OCR repère le texte et seul ce texte est effacé. Quand des zones sont définies, la détection reste à l'intérieur, ce qui l'éloigne des étiquettes produit situées ailleurs dans l'image.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Traitement :** asynchrone (renvoie 202, interrogez `/api/v1/jobs/{jobId}/progress` pour le statut via SSE)

**Bundle de modèle :** `object-eraser-colorize` (1-2 Go), requis. Les détecteurs `balanced` et `best` ont aussi besoin du pack `ocr`. Le détecteur `fast` utilise le Tesseract fourni dans l'image.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Défaut | Description |
|-----------|------|----------|---------|-------------|
| file | file | Oui | - | Fichier image (multipart) |
| regions | array | Non | `[]` | Jusqu'à 8 rectangles `{x, y, width, height}`, chacun en fraction de 0 à 1 de l'image, mesurée depuis le coin supérieur gauche. Requis sauf si `detect` est activé |
| detect | boolean | Non | `false` | `false` efface les zones telles que dessinées. `true` trouve le texte par OCR et n'efface que celui-ci, à l'intérieur des zones lorsqu'il y en a |
| sensitivity | integer | Non | `50` | 0-100. Plus la valeur est élevée, plus le détecteur efface aussi le texte dont il est moins sûr. S'applique au détecteur `fast`, qui renvoie une confiance par mot |
| padding | integer | Non | `20` | 0-100. Pourcentage de la hauteur de chaque zone de texte ajouté de tous les côtés avant l'effacement, pour couvrir les bords adoucis et le crénelage |
| detector | string | Non | `"fast"` | `fast`, `balanced` ou `best` |
| language | string | Non | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` ou `ar`. `fast` prend en charge `en`, `de`, `fr`, `es`, `zh` et `ja` |
| outputFormat | string | Non | `"png"` | `png`, `jpeg`, `webp` ou `avif` |
| quality | integer | Non | `95` | Qualité de sortie pour `jpeg`, `webp` et `avif` (1-100). Le PNG est toujours sans perte |

## Exemple de requête {#example-request}

Un filigrane fixe dans le coin inférieur droit de chaque photo :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Détection limitée à la bande du bas :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Réponse {#response}

### Réponse initiale (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Résultat final (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Préréglages et lots {#presets-and-batches}

Sur la page de l'outil, **Préréglages** enregistre les zones et tous les autres paramètres sous un nom. Comme les zones sont des fractions de l'image, un préréglage créé sur une photo convient à n'importe quelle autre taille. Ajoutez plusieurs fichiers pour les traiter en lot, ou appelez le point de terminaison une fois par fichier depuis un workflow tel que n8n.

## Remarques {#notes}

- Nécessite le bundle de fonctionnalités **object-eraser-colorize**. Renvoie `409` avec le code `FEATURE_NOT_INSTALLED` s'il n'est pas installé. `balanced` et `best` renvoient `503` lorsque le pack OCR est absent.
- Quand la détection ne trouve aucun texte, l'image est renvoyée inchangée avec un `warning` dans le résultat.
- Un cadre détecté compte comme étant dans une zone lorsqu'au moins la moitié de sa surface s'y trouve. Un mot à cheval sur le bord de la zone est retenu si la plus grande partie est à l'intérieur.
- La détection lit l'image entière une fois, puis filtre par région. Les filigranes très pâles ou très stylisés peuvent échapper à l'OCR : abaissez le seuil de sensibilité (augmentez `sensitivity`) ou utilisez des zones fixes pour ceux-là.
- Les GIF, WebP et APNG animés ainsi que les TIFF multipages sont refusés avec un `400` et le code `MULTI_FRAME_UNSUPPORTED`. Divisez d'abord le fichier en images distinctes.
- Utilise l'inpainting LaMa rapide. Le mode diffusion haute qualité de la Gomme d'objets n'est pas proposé ici.
