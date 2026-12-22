---
description: "Augmente la fréquence d’images d’une vidéo en générant de nouvelles images intermédiaires."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 171db6072701
i18n_hash_version: 2
---

# Interpoler une vidéo {#interpolate-video}

Augmente la fréquence d’images d’une vidéo en générant de nouvelles images intermédiaires par estimation de mouvement. Un clip à 30 ips devient un vrai 60 ips au lieu de dupliquer chaque image. C’est gourmand en CPU et bien plus lent que [Modifier le FPS](/fr/tools/video/change-fps).

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Accepte des données multipart avec un fichier vidéo et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Défaut | Description |
|-----------|------|----------|---------|-------------|
| mode | string | Non | `fps` | `fps` fixe une cadence cible absolue. `multiplier` multiplie la cadence source |
| fps | number | Non | `60` | Cadence cible (1-240), utilisée quand `mode` vaut `fps` |
| multiplier | number | Non | `2` | Multiplicateur de cadence source, `2` ou `4`, utilisé quand `mode` vaut `multiplier` |
| quality | string | Non | `standard` | `standard` ou `high`. `high` élargit la recherche de mouvement et coûte nettement plus de CPU |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Remarques {#notes}

- La sortie conserve le conteneur et l’audio de la source. La piste audio est copiée, sa durée et sa synchronisation ne changent pas.
- L’estimation de mouvement peine autour des occlusions et des coupes franches, ce qui peut baver sur les contours. `high` cherche plus loin sans supprimer ce défaut.
- Un multiplicateur exige une cadence source lisible. Un fichier sans cadence ou avec une cadence `0/0` répond 400 et demande une cadence cible à la place.
- Cet outil tourne comme une tâche longue. Un clip 1080p de dix minutes à 2x peut prendre de nombreuses minutes.
