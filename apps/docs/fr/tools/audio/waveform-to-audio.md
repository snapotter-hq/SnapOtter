---
description: "Reconstruire une enveloppe audio à partir d'une image de forme d'onde."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: dcd584560817
i18n_hash_version: 2
---

# Forme d'onde vers audio {#waveform-to-audio}

Transformer une image de forme d'onde en son. Le résultat suit l'enveloppe d'amplitude de l'image, pas l'enregistrement d'origine. Une image de forme d'onde conserve le volume dans le temps et perd la phase et le contenu fréquentiel de l'original, donc cet outil écrit une nouvelle tonalité ou un bruit façonné par cette enveloppe.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Accepte des données de formulaire multipart avec un fichier image et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| duration | number | Non | `5` | Durée de sortie en secondes (0.5 à 120) |
| carrier | string | Non | `"tone"` | `tone` ou `noise` ; le signal que l'enveloppe façonne |
| frequency | number | Non | `220` | Hauteur du ton en Hz (40 à 12000) ; ignorée pour le bruit |
| gainDb | number | Non | `0` | Gain en dB (-30 à 24) |
| channelMode | string | Non | `"mono"` | `mono` lit une forme d'onde ; `stereo` lit deux formes empilées, en haut à gauche et en bas à droite |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Remarques {#notes}

- L'outil estime la ligne de base comme la ligne la plus encrée, prélève une amplitude par colonne de l'image et répartit ces colonnes sur la durée de sortie.
- Un fond uni fonctionne le mieux ; la couleur de fond est lue dans les coins. Une image sans forme d'onde lisible renvoie 400 au lieu d'un fichier silencieux.
- La sortie est toujours un WAV PCM 16 bits à 44,1 kHz. Mono est un canal ; stéréo attend deux formes d'onde empilées.
- Il s'agit d'une sonification de l'image, pas d'une restauration. Utilisez le fichier audio d'origine si vous avez besoin du son d'origine.
