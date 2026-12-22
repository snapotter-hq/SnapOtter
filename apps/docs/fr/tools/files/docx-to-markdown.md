---
description: "Convertissez un document Word en Markdown, images conservées dans un dossier media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: f7bab2eae23c
i18n_hash_version: 2
---

# Word vers Markdown {#word-to-markdown}

Transformez un document Word (DOCX) en Markdown que vous pouvez ranger dans un wiki, un site de documentation ou un dépôt Git.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Accepte des données de formulaire multipart avec un fichier `.docx`.

## Paramètres {#parameters}

Cet outil n'a aucun paramètre configurable. Importez un document Word et récupérez du Markdown.

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Ce que vous récupérez {#what-you-get-back}

Un document sans image revient en un seul fichier `.md`. Un document avec images revient en un `.zip` contenant `<name>.md` et un dossier `media/`. Les liens vers les images dans le Markdown sont relatifs, gardez donc le dossier à côté du fichier.

Titres, listes, gras, italique, liens, blocs de code et tableaux sont repris en Markdown. La conversion s'exécute sur le serveur dans Pandoc.

## Remarques {#notes}

- Format d'entrée accepté : `.docx`.
- Un DOCX corrompu ou illisible est refusé avec `400` et le code `DOCUMENT_UNREADABLE` au lieu de renvoyer un fichier vide.
- Pour l'aller-retour, [Markdown vers Word](./markdown-to-docx) lit les fichiers `.md`.
- [PDF vers Markdown](../pdf/pdf-to-markdown) fait le même travail pour les PDF.
