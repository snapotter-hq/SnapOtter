---
description: "Convertit un clip vidéo en image AVIF animée."
i18n_source_hash: 824c23e5d184
i18n_provenance: machine
i18n_output_hash: 03ab95dd1fec
i18n_hash_version: 2
---

# Vidéo vers AVIF {#video-to-avif}

Convertit un clip vidéo en image AVIF animée avec fréquence d'images, largeur, qualité et plage du clip configurables.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/video/video-to-avif`

Accepte des données de formulaire multipart avec un fichier vidéo et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| fps | integer | Non | `12` | Fréquence d'images de sortie (1-30) |
| width | integer | Non | `480` | Largeur de sortie en pixels (64-1280). La hauteur est mise à l'échelle proportionnellement |
| startS | number | Non | `0` | Début du clip, en secondes |
| durationS | number | Non | `5` | Durée du clip en secondes (jusqu'à 60) |
| quality | integer | Non | `50` | Qualité AVIF (1-100) |
| loop | boolean | Non | `true` | Boucle l'animation |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-to-avif \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"fps": 15, "width": 640, "durationS": 4}'
```

## Exemple de réponse {#example-response}

L'encodage AV1 est plus lent que GIF ou WebP, donc cet outil répond généralement `202` avec une tâche à suivre via SSE sur `/api/v1/jobs/{jobId}/progress`. Un clip court peut se terminer dans la fenêtre synchrone et renvoyer directement le résultat :

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.avif",
  "originalSize": 12500000,
  "processedSize": 900000
}
```

## Remarques {#notes}

- L'AVIF animé est libre de redevances et généralement plus léger qu'un WebP ou GIF animé à qualité visuelle égale.
- Les navigateurs actuels lisent l'AVIF animé. Certaines visionneuses d'images de bureau n'affichent que la première image.
- La piste audio est supprimée.
