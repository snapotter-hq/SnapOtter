---
description: "Client en ligne de commande pour un serveur SnapOtter auto-hébergé. Installation, configuration, commandes, mode JSON et codes de sortie."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 9fe023a9c6d1
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Client en ligne de commande pour un serveur SnapOtter auto-hébergé. Il envoie un fichier à un outil, suit la tâche (synchrone `200` ou en file d'attente `202`) et enregistre le résultat, afin que les scripts et les jobs CI n'aient pas à construire des requêtes multipart avec curl.

La CLI est un client léger au-dessus de l'API publique. Elle n'embarque pas les moteurs d'image, de média ou de document.

## Installation {#install}

Le paquet n'est pas publié sur npm. Exécutez-le depuis un checkout, ou liez-le après la compilation.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Nécessite Node 22.22 ou plus récent.

## Configuration {#configure}

Créez une clé API dans SnapOtter sous Settings > API Keys. Un jeton de session obtenu via `POST /api/auth/login` fonctionne aussi.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Le fichier est écrit dans `~/.config/snapotter/config.json` avec les permissions `0600`. Sous Windows, il suit `XDG_CONFIG_HOME` ou `%USERPROFILE%\.config`. Changez l'emplacement avec `--config` ou `SNAPOTTER_CONFIG`.

Les options l'emportent sur l'environnement, et l'environnement l'emporte sur le fichier :

| Paramètre | Option | Environnement |
|---|---|---|
| URL du serveur | `--url` | `SNAPOTTER_URL` |
| Clé API | `--api-key` | `SNAPOTTER_API_KEY` |

Les exécutions CI peuvent se passer entièrement du fichier de configuration :

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Utilisation {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Un identifiant d'outil peut aussi servir de commande, donc `snapotter resize photo.jpg` équivaut à `snapotter run resize photo.jpg`.

Les paramètres forment un seul objet JSON, en ligne ou sous la forme `@file`. `snapotter tools` liste les identifiants connus de cette version. Si la CLI est plus ancienne que le serveur, passez un chemin brut avec `--path image/new-tool`.

Sans `-o`, le résultat est enregistré dans le répertoire courant sous le nom de fichier choisi par le serveur. Un fichier existant n'est pas écrasé, sauf si `--force` est passé.

La progression est écrite sur stderr. En cas de succès, stdout ne contient que le chemin absolu du fichier enregistré, donc `out=$(snapotter resize photo.jpg -s '{"width":100}')` fonctionne.

### Pipelines {#pipelines}

Le point de terminaison pipeline de l'API accepte le même envoi, donc `run` peut le piloter :

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Tâches en file d'attente {#queued-jobs}

Les outils longs, et tout outil dont la fenêtre synchrone expire, répondent `202`. La CLI interroge `GET /api/v1/jobs/:jobId` jusqu'à ce que la tâche se termine. Utilisez `--timeout` pour limiter cette attente (300 secondes par défaut) et `--request-timeout` pour chaque requête HTTP (120 secondes par défaut).

Lorsqu'une attente expire, la tâche peut encore être en cours. L'erreur contient son identifiant :

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Mode JSON {#json-mode}

`--json` affiche un seul objet sur stdout et masque la progression. Les erreurs sont aussi renvoyées en JSON, avec le code de sortie inclus.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Format en cas de succès :

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

Format en cas d'erreur :

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Codes de sortie {#exit-codes}

| Code | Signification |
|---|---|
| 0 | Succès |
| 1 | Erreur inattendue |
| 2 | Erreur d'utilisation (option invalide, fichier manquant, outil inconnu) |
| 3 | Erreur de configuration (URL ou clé API absente) |
| 4 | Échec de l'authentification |
| 5 | Erreur du serveur ou du réseau |
| 6 | La tâche a échoué ou a été annulée |
| 7 | Délai dépassé pendant le suivi de la tâche |

## Limites {#limits}

- Un fichier par appel, sauf si l'outil en accepte plusieurs ; passez tous les fichiers après l'identifiant de l'outil et la CLI les envoie comme parties `file` distinctes.
- Les opérations par lot (`/batch`) et de bibliothèque de fichiers ne sont pas encore prises en charge.
- Le fichier entier est chargé en mémoire avant l'envoi ; pour l'instant, il vaut mieux envoyer les très grandes vidéos avec `curl`.
