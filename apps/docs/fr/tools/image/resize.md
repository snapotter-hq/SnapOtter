---
description: "Redimensionnez les images en pixels, en pourcentage ou avec des modes d'ajustement."
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: a0cd3e07c146
i18n_hash_version: 2
---

# Redimensionner une image {#resize}

Redimensionnez les images en spécifiant des dimensions exactes en pixels, un facteur d'échelle en pourcentage ou un mode d'ajustement qui contrôle la façon dont l'image s'adapte aux dimensions cibles.

## Point de terminaison API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Accepte des données de formulaire multipart avec un fichier image et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Défaut | Description |
|-----------|------|----------|---------|-------------|
| width | integer | Non | - | Largeur cible en pixels (max 16383) |
| height | integer | Non | - | Hauteur cible en pixels (max 16383) |
| fit | string | Non | `"contain"` | Comment l'image s'ajuste aux dimensions : `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Non | `false` | Empêcher l'agrandissement si l'image est plus petite que la cible |
| percentage | number | Non | - | Mettre à l'échelle par pourcentage (par exemple 50 pour la moitié de la taille) |
| preset | string | Non | - | Identifiant de canevas de réseau social tiré de la liste ci-dessous. Définit la largeur et la hauteur, et place `fit` sur `cover` par défaut |
| background | string | Non | - | Couleur de remplissage hexadécimale à six chiffres pour `fit: "contain"` (par ex. `"#ffffff"`). Sans elle, les formats avec alpha restent transparents et le JPEG est rempli de noir |

Au moins l'un de `width`, `height`, `percentage` ou `preset` doit être fourni. Un préréglage définit la taille, donc ne l'envoyez pas avec `width`, `height` ni `percentage`.

### Modes d'ajustement {#fit-modes}

- **contain** - Redimensionner pour tenir dans les dimensions, en préservant le rapport d'aspect (peut laisser de l'espace vide)
- **cover** - Redimensionner pour couvrir les dimensions, en préservant le rapport d'aspect (peut recadrer)
- **fill** - Étirer pour correspondre exactement aux dimensions (ignore le rapport d'aspect)
- **inside** - Comme `contain`, mais réduit uniquement, n'agrandit jamais
- **outside** - Comme `cover`, mais réduit uniquement, n'agrandit jamais

### Préréglages pour les réseaux sociaux {#social-media-presets}

Un `preset` désigne un canevas de plateforme et fournit sa largeur et sa hauteur exactes, ce qui vous évite de calculer les pixels. Un préréglage seul remplit le canevas par recadrage (`fit: "cover"`). Définissez `fit: "contain"` pour obtenir des bandes à la place, et `background` pour choisir la couleur de remplissage. L'API rejette un identifiant de préréglage inconnu.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Redimensionner par pourcentage :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Remarques {#notes}

- La dimension maximale est de 16383 pixels sur chaque axe (limite de Sharp/libvips).
- Le format de sortie correspond au format d'entrée. Les entrées HEIC, RAW, PSD et SVG sont automatiquement décodées avant le traitement.
- L'orientation EXIF est appliquée automatiquement avant le redimensionnement.
- L'indicateur `withoutEnlargement` est utile pour le traitement par lots où certaines images peuvent déjà être plus petites que la cible.
