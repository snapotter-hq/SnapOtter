---
description: "Convertir l'audio entre les formats MP3, WAV, OGG, FLAC et M4A, ou vers une taille de fichier cible."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 97f4b84c75e9
i18n_hash_version: 2
---

# Convertir l'audio {#convert-audio}

Convertir des fichiers audio entre les formats courants, dont MP3, WAV, OGG, FLAC et M4A, avec un débit et une fréquence d'échantillonnage configurables, ou compresser jusqu'à une taille de fichier cible pour tenir dans une limite d'envoi.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Accepte des données de formulaire multipart avec un fichier audio et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Défaut | Description |
|-----------|------|----------|---------|-------------|
| format | string | Non | `"mp3"` | Format de sortie : `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Non | `"bitrate"` | Mode de conversion : `bitrate` ou `targetSize` |
| bitrateKbps | integer | Non | `192` | Débit de sortie en kbps (32 à 320). Utilisé quand le mode est `bitrate` |
| targetSizeKb | number | Non | - | Taille de fichier cible en Ko (1 Ko = 1000 octets). Requis quand le mode est `targetSize`. Seuls `mp3` et `m4a` peuvent la respecter |
| sampleRate | integer | Non | fréquence d'origine | Fréquence d'échantillonnage de sortie en Hz : `8000`, `16000`, `22050`, `32000`, `44100`, `48000` ou `96000`. 96000 est disponible pour les formats autres que mp3 ; mp3 plafonne à 48000. Omettre pour conserver la fréquence d'origine |

## Exemple de requête {#example-request}

Convertir en MP3 à 192 kbps :

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Compresser vers une cible de 5 Mo :

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Remarques {#notes}

- Les formats d'entrée pris en charge incluent MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF et OPUS.
- Le débit ne s'applique qu'aux formats avec perte (MP3, OGG, M4A). Les formats sans perte comme WAV et FLAC ignorent ce paramètre.
- La sortie MP3 prend en charge les fréquences d'échantillonnage jusqu'à 48000 Hz. L'option 96000 Hz ne s'applique qu'aux formats WAV, OGG, FLAC et M4A.
- Le débit MP3 est plafonné par la fréquence d'échantillonnage : au maximum 64 kbps à 8000 Hz et 160 kbps à 16000 ou 22050 Hz. Les requêtes dépassant ce plafond sont rejetées au lieu d'être abaissées silencieusement.
- Le nom du fichier de sortie conserve le nom d'origine avec la nouvelle extension.
- En mode `targetSize`, l'outil calcule un débit constant à partir de la cible et de la durée détectée de l'audio, pour que la sortie reste au niveau de la cible ou en dessous. Le résultat de la tâche ajoute `targetKb`, `targetMet: true` et le `bitrateKbps` retenu.
- Le mode cible exige une sortie `mp3` ou `m4a` : ce sont les encodeurs à débit constant dont la taille suit le débit. `wav`, `flac` et `ogg` sont refusés avec `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- Le mode cible ne descend jamais sous 32 kbps. Une cible trop petite pour le clip à ce plancher est refusée avec `AUDIO_TARGET_UNREACHABLE`, et le message indique la plus petite taille que l'audio peut atteindre. Si la durée ne peut pas être détectée, la requête échoue avec `AUDIO_DURATION_UNKNOWN`.
- En mode cible MP3, le débit calculé est abaissé au plafond du format pour les basses fréquences d'échantillonnage de sortie (64 kbps à 8000 Hz, 160 kbps à 16000 ou 22050 Hz). Le fichier ne peut alors que devenir plus petit.
