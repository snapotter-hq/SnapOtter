---
description: "Agrandit une vidéo en 2x ou 4x avec Real-ESRGAN, image par image, en conservant l’audio d’origine."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 3117acc16605
i18n_hash_version: 2
---

# Agrandir une vidéo {#upscale-video}

Agrandit une vidéo à 2x ou 4x sa taille. Chaque image passe par le même modèle Real-ESRGAN que l’outil d’image [Agrandissement d'image](/fr/tools/image/upscale), et la vidéo est reconstruite à sa cadence d’origine, avec l’audio d’origine copié tel quel. Un GPU est nécessaire.

## Prérequis {#requirements}

- La fonctionnalité IA Upscale & Enhance, installée depuis Paramètres > Fonctionnalités IA.
- Un GPU NVIDIA accessible au sidecar IA. Sur un serveur sans GPU, l’outil refuse de démarrer (HTTP 400) plutôt que de lancer une tâche qui prendrait des heures par clip. La page web le signale avant l’envoi. L’outil d’image Agrandissement fonctionne toujours sur un CPU.
- L’agrandissement vidéo s’exécute toujours sur le sidecar du serveur lui-même, jamais sur un [worker IA distant](/fr/guide/configuration).

## Point d'accès de l'API {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Accepte des données multipart avec un fichier vidéo et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Défaut | Description |
|-----------|------|----------|---------|-------------|
| scale | number | Non | `2` | Facteur d’agrandissement, soit `2` soit `4` |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limites {#limits}

Chaque limite est une variable d’environnement, et `0` désactive cette limite.

| Variable | Défaut | Limite |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Durée du clip en secondes |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Nombre total d’images après le décodage |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Largeur fois hauteur de chaque image de sortie (environ 4K) |

Un clip qui dépasse une limite reçoit un 400 avant le démarrage de toute tâche. Les images restent sur le disque sous forme de fichiers PNG pendant la tâche : tenez donc compte de l’espace disque libre du répertoire temporaire avant de relever ces valeurs. `MAX_VIDEO_DURATION_S` et le délai d’expiration de la tâche s’appliquent en plus.

## Remarques {#notes}

- La sortie conserve le conteneur et la cadence de la source. Chaque flux audio est copié sans réencodage, donc la synchronisation ne bouge pas. Les flux de sous-titres et de données ne sont pas conservés.
- La sortie est en H.264 8 bits (ou le codec natif du conteneur). Les sources HDR et 10 bits sortent en SDR 8 bits.
- La progression est signalée image par image. Le modèle se charge une fois par clip, et un sidecar déjà chaud le garde chargé pour le suivant.
- Une source sans cadence lisible répond 400.
