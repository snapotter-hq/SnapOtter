---
description: "Normaliser le volume audio de la vidéo vers une cible de streaming de -16 LUFS."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 2658c31a2e10
---

# Normaliser l’audio de la vidéo {#normalize-audio}

Normalisez le volume audio de la vidéo à -16 LUFS, une cible pour le streaming et les podcasts, mesurée selon EBU R128.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Accepte des données de formulaire multipart avec un fichier vidéo. Cet outil n'a aucun réglage configurable.

## Paramètres {#parameters}

Cet outil n'a aucun paramètre. Il applique la normalisation de sonie EBU R128 à -16 LUFS à la piste audio.

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Remarques {#notes}

- Utilise le filtre `loudnorm` de FFmpeg ciblant une sonie intégrée de -16 LUFS avec un vrai pic de -1.5 dBTP et une plage de sonie de 11 LU. EBU R128 est la mesure de sonie, et -16 LUFS est une cible pour le streaming et les podcasts.
- La fréquence d'échantillonnage de l'audio source est conservée dans la sortie.
- Si la vidéo n'a pas de piste audio, la requête renvoie une erreur 400.
