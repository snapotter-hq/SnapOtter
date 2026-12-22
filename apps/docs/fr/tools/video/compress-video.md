---
description: "Réduire la taille du fichier vidéo avec un contrôle de la qualité ou vers une taille de fichier cible."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 7b38a1a91061
i18n_hash_version: 2
---

# Compresser une vidéo {#compress-video}

Réduire la taille des fichiers vidéo à l'aide d'une force de compression configurable et d'une réduction facultative de la résolution, ou compresser jusqu'à une taille de fichier cible pour tenir dans une limite d'envoi.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Accepte des données de formulaire multipart avec un fichier vidéo et un champ JSON `settings`. Il s'agit d'un point de terminaison asynchrone : il renvoie immédiatement `202 Accepted` et la progression est diffusée via SSE sur `GET /api/v1/jobs/{jobId}/progress`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| mode | string | Non | `"quality"` | Mode de compression : `quality` ou `targetSize` |
| quality | string | Non | `"balanced"` | Force de compression : `light`, `balanced`, `strong`. Utilisé quand le mode est `quality` |
| resolution | string | Non | `"original"` | Résolution de sortie : `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Non | - | Taille de fichier cible en Ko (1 Ko = 1000 octets). Requis quand le mode est `targetSize` |

## Exemple de requête {#example-request}

Compresser avec un niveau de qualité et une résolution :

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Compresser vers une cible de 10 Mo :

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Remarques {#notes}

- Le préréglage `light` préserve une qualité proche de l'originale. Le préréglage `strong` réduit agressivement la taille du fichier au détriment de la fidélité visuelle.
- La réduction de la résolution (par exemple de 4K à 720p) se cumule avec la compression pour une réduction de taille importante.
- Les mises à jour de progression sont disponibles via SSE sur `GET /api/v1/jobs/{jobId}/progress` jusqu'à la fin de la tâche.
- En mode `targetSize`, l'outil calcule un débit vidéo à partir de la cible et de la durée détectée de la vidéo, soustrait la part de la piste audio et encode en MP4 H.264. Il mesure le résultat et réessaie une fois à un débit plus bas si le fichier dépasse encore ; le résultat de la tâche ajoute alors `targetKb` et `targetMet: true`.
- Le mode cible écrit toujours du MP4 H.264. `quality` est ignoré et `resolution` s'applique toujours.
- L'interface web propose des préréglages Discord (10 Mo), WhatsApp (16 Mo) et E-mail (25 Mo), qui envoient `targetSizeKb` à 10000, 16000 et 25000.
- Une cible trop petite pour une image regardable est refusée avec `TARGET_SIZE_EXCEEDED` au lieu de renvoyer un diaporama. Une vidéo dont la durée ne peut pas être détectée échoue avec `MEDIA_UNDECODABLE`.
