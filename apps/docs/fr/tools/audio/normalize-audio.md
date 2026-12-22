---
description: "Uniformiser le volume à -16 LUFS pour le streaming et les podcasts (mesure de sonie EBU R128)."
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: b23f80976035
---

# Normaliser l'audio {#normalize-audio}

Uniformisez le volume audio à -16 LUFS à l'aide de la normalisation EBU R128, une cible pour le streaming et les podcasts.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

Accepte des données de formulaire multipart avec un fichier audio et un champ JSON `settings`.

## Paramètres {#parameters}

Cet outil n'a aucun paramètre configurable. Il applique automatiquement la normalisation de sonie EBU R128 à -16 LUFS.

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Remarques {#notes}

- Utilise la mesure de sonie EBU R128, visant -16 LUFS pour le streaming et les podcasts.
- Idéal pour les podcasts, les livres audio et les autres contenus de streaming où un volume constant est important.
- La fréquence d'échantillonnage source est préservée dans la sortie.
- La sortie conserve généralement le conteneur d'entrée. Une entrée AAC est écrite en M4A, et les entrées à décodage seul non prises en charge se replient sur le MP3.
