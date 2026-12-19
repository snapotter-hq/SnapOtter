---
description: "Place un design sur un modèle de téléphone, d'ordinateur portable, d'affiche, de tasse ou de t-shirt avec une déformation en perspective, ou sur votre propre image de modèle."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 203da3a354ef
i18n_hash_version: 2
---

# Générateur de maquettes {#mockup-generator}

Placez un design sur un modèle de produit. Le design est déformé sur l'écran ou la zone d'impression du modèle par une transformation en perspective, puis composé avec une ombre et un arrière-plan facultatifs. Les modèles intégrés couvrent les téléphones, les tablettes, les ordinateurs portables, un écran, des affiches, une tasse et un t-shirt. Le mode personnalisé accepte votre propre image de modèle et les quatre coins de la zone d'impression.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Accepte des données de formulaire multipart avec un fichier image (le design) et un champ JSON `settings`. En mode personnalisé, envoyez deux fichiers image : le design d'abord, puis votre image de modèle.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|-----------|-----------|-----------|-----------|
| template | string | Non | `"iphone"` | Identifiant de modèle intégré, ou `"custom"` |
| customCorners | array | Non | rectangle en retrait de 10 % | Quatre points `{x, y}`, chacun entre 0 et 1, sous forme de fractions de l'image du modèle, dans le sens horaire à partir du coin supérieur gauche. Mode personnalisé uniquement |
| fit | string | Non | `"cover"` | Façon dont le design remplit la zone d'impression : `cover`, `contain` ou `stretch` |
| backgroundType | string | Non | `"transparent"` | `transparent`, `solid`, `linear-gradient` ou `radial-gradient` |
| backgroundColor | string | Non | `"#f3f4f6"` | Couleur hexadécimale du fond uni |
| gradientStops | array | Non | dégradé violet | Deux points d'arrêt `{color, position}` ou plus (position 0-100) |
| gradientAngle | number | Non | `135` | Angle du dégradé linéaire (0-360) |
| padding | integer | Non | `0` | Espace autour de la maquette en pixels (0-256) |
| shadowPreset | string | Non | `"none"` | `none`, `subtle`, `medium` ou `dramatic` |
| outputFormat | string | Non | `"png"` | `png`, `jpeg` ou `webp` |

Identifiants de modèles intégrés : `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Modèle personnalisé :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Remarques {#notes}

- `designCorners` donne la position en pixels des quatre coins du design dans la sortie (haut gauche, haut droit, bas droit, bas gauche), une fois la marge et l'ombre appliquées.
- Les quatre coins personnalisés doivent former une forme convexe dans cet ordre. Une forme en nœud papillon ou concave est rejetée avec une erreur 400.
- Les modèles de tasse et de t-shirt utilisent une zone d'impression plane avec un léger ombrage. Le design n'épouse pas la courbure de la tasse.
- Avec `contain`, toute partie non couverte de l'écran d'un appareil reste noire et toute partie non couverte d'une zone d'impression montre le produit.
- La taille de sortie suit le modèle (ou votre image de modèle) plus la marge et l'ombre, et est soumise aux mêmes limites de sortie que Redimensionner.
