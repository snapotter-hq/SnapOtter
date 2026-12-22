---
description: "Sépare un morceau en voix, batterie, basse et autres stems avec Demucs, sous forme de fichiers distincts dans un ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 6ddb91d718e7
i18n_hash_version: 2
---

# Séparation des stems {#stem-separation}

Sépare un morceau en stems que vous pouvez remixer, échantillonner ou chanter par-dessus. Le mode deux stems donne les voix et tout le reste (un a cappella et un instrumental). Le mode quatre stems donne la batterie, la basse, les autres sons et les voix. La séparation s'exécute sur votre serveur avec Demucs, donc la piste ne quitte jamais votre réseau.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Accepte des données de formulaire multipart avec un fichier audio et une chaîne JSON `settings` facultative.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| mode | string | Non | `"two-stem"` | `two-stem` renvoie `vocals` et `accompaniment`. `four-stem` renvoie `drums`, `bass`, `other` et `vocals`. |
| model | string | Non | `"htdemucs"` | `htdemucs` est le modèle standard. `htdemucs_ft` exécute quatre modèles affinés, prend environ quatre fois plus de temps et sépare un peu plus proprement. |
| outputFormat | string | Non | `"mp3"` | Format de chaque stem : `mp3` (320 kbps), `wav` (16 bits) ou `flac` (16 bits). |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Exemple de réponse {#example-response}

Il s'agit d'un outil asynchrone. L'API renvoie `202 Accepted` immédiatement :

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Suivez la progression via SSE sur `GET /api/v1/jobs/{jobId}/progress`. Lorsque la tâche est terminée, le flux SSE livre le résultat final avec un `downloadUrl`. Le téléchargement est un ZIP nommé `<file>_stems.zip` contenant un fichier par stem, par exemple `song_vocals.wav` et `song_drums.wav`. Le résultat de la tâche liste les noms des stems dans `resultPayload.stems`.

## Remarques {#notes}

- Nécessite que le bundle de fonctionnalités **stem-separation** soit installé. Renvoie `409` avec le code `FEATURE_NOT_INSTALLED`, le `feature` manquant, `featureName` et `estimatedSize` si le bundle n'est pas disponible. Le bundle pèse environ 2-3 Go et inclut les poids des deux modèles, donc rien n'est téléchargé au moment de la requête.
- La séparation est lente sur un CPU : comptez plusieurs fois la durée du morceau, et environ quatre fois plus avec `htdemucs_ft`. Un GPU NVIDIA l'accélère beaucoup.
- Toute entrée que le serveur sait décoder fonctionne. La séparation elle-même tourne en stéréo à 44,1 kHz, donc une source mono donne deux canaux identiques par stem. Chaque stem est ensuite rééchantillonné à la fréquence d'échantillonnage de la source (les stems MP3 plafonnent à 48 kHz).
- Les morceaux plus longs que `STEM_MAX_DURATION_S` (20 minutes par défaut) reçoivent un `400`, car le modèle garde le morceau entier en mémoire plusieurs fois. Augmentez cette valeur, ou mettez-la à 0 pour supprimer la limite, uniquement si le conteneur dispose de la mémoire nécessaire.
- Un stem peut contenir de faibles traces d'autres instruments. C'est le fonctionnement du modèle, pas un défaut du fichier.
- La séparation des stems s'exécute toujours sur le sidecar IA local et n'est pas déportée vers un worker IA distant.
