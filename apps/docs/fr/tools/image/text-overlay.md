---
description: "Ajoute des superpositions de texte stylisées avec ombres portées et boîtes d'arrière-plan."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: bcbb67fd79f0
i18n_hash_version: 2
---

# Superposition de texte {#text-overlay}

Ajoute du texte stylisé aux images avec une ombre portée facultative et une boîte d'arrière-plan semi-transparente. Adapté aux titres, légendes ou annotations sur les photos.

## Point d'accès de l'API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Accepte des données de formulaire multipart avec un fichier image et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Défaut | Description |
|-----------|------|----------|---------|-------------|
| text | string | Oui | - | Texte à superposer. Il n'y a pas de limite de longueur fixe ; la taille de la charge utile des réglages en est la limite. |
| fontSize | number | Non | `48` | Taille de police en pixels (8 à 200) |
| color | string | Non | `"#FFFFFF"` | Couleur du texte au format hexadécimal (`#RRGGBB`) |
| position | string | Non | `"bottom"` | Placement : `top`, `center`, `bottom`, ou `custom` pour placer le texte en `x` et `y` |
| x | number | Non | `50` | Centre horizontal du bloc de texte, en pourcentage de la largeur de l'image (0 à 100). Utilisé uniquement lorsque `position` vaut `custom` |
| y | number | Non | `50` | Centre vertical du bloc de texte, en pourcentage de la hauteur de l'image (0 à 100). Utilisé uniquement lorsque `position` vaut `custom` |
| wrap | boolean | Non | `true` | Renvoie le texte long à la ligne sur plusieurs lignes |
| maxWidth | number | Non | `90` | Largeur maximale d'une ligne renvoyée à la ligne, en pourcentage de la largeur de l'image (10 à 100) |
| backgroundBox | boolean | Non | `false` | Affiche un rectangle d'arrière-plan semi-transparent derrière le texte |
| backgroundColor | string | Non | `"#000000"` | Couleur de la boîte d'arrière-plan au format hexadécimal (`#RRGGBB`) |
| shadow | boolean | Non | `true` | Applique une ombre portée derrière le texte |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Placé à une position personnalisée, renvoyé à la ligne à la moitié de la largeur de l'image :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Avec une boîte d'arrière-plan :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Remarques {#notes}

- Avec `top`, `center` ou `bottom`, le texte est centré horizontalement. `top` et `bottom` gardent une marge égale à la taille de police par rapport au bord.
- Avec `custom`, le bloc est centré sur `x` et `y` et maintenu dans l'image lorsqu'il y tient.
- Les lignes renvoyées à la ligne sont centrées. Un mot isolé plus large que `maxWidth` est coupé entre deux caractères.
- L'ombre portée utilise un décalage de 2 px avec un flou de 3 px à 70 % d'opacité noire.
- La boîte d'arrière-plan occupe toute la largeur de l'image à 70 % d'opacité et couvre le bloc de texte plus une marge de 0,4 fois la taille de police au-dessus et en dessous.
- Le texte est rendu avec la police sans empattement par défaut du serveur.
- Les entrées GIF et WebP animées reçoivent le texte sur chaque image.
- Un texte qui serait rendu à plus de 32767 pixels d'un côté est refusé avec une erreur 400. Utilisez une taille de police plus petite ou un texte plus court.
- Le format de sortie correspond au format d'entrée. Les entrées HEIC, RAW, PSD et SVG sont automatiquement décodées avant le traitement.
