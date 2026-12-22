---
description: "Modifiez un PDF dans le navigateur ou via l'API : changez le texte, annotez, remplissez des formulaires, signez, caviardez et réorganisez les pages."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: fd7de6b05fd0
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Un éditeur de PDF complet. Dans l'application web, il s'ouvre à `/pdf-editor` et couvre la modification du texte existant, l'ajout de texte et d'images, les annotations et commentaires, le remplissage et la création de formulaires, les signatures visuelles et par certificat, le caviardage, la gestion des pages, les signets, les métadonnées, les en-têtes, les pieds de page, les numéros Bates, les filigranes, les options d'export et la comparaison de deux PDF. Consultez le [guide de PDF Editor](/fr/guide/pdf-editor) pour chaque fonctionnalité, les raccourcis clavier et les limites.

Chaque enregistrement est construit sur le serveur à partir d'un document d'édition : le PDF téléchargé ne vient donc jamais du navigateur.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Accepte des données de formulaire multipart. Il s'agit d'une route personnalisée : les modifications vont dans un champ JSON `ops` au lieu du champ standard `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| ops | chaîne JSON ou partie fichier | Oui | - | Le document d'édition (version 1). Envoyez-le comme partie fichier au-delà de 1 Mo |
| sessionId | string | `sessionId` ou `file` (l'un des deux) | - | Une session d'éditeur créée avec `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | `sessionId` ou `file` (l'un des deux) | - | Un PDF pour une modification ponctuelle, sans session. Les modifications qui nécessitent des images, des PDF ou des certificats ajoutés exigent une session |
| password | string | Non | - | Mot de passe d'ouverture d'un `file` chiffré |
| clientJobId | string | Non | - | ID facultatif pour le suivi de la progression via SSE |
| fileId | string | Non | - | ID facultatif de la bibliothèque de fichiers où enregistrer le résultat modifié |
| saveMode | string | Non | - | `new` ou `overwrite`, utilisé avec `fileId` |

Les routes de session, le schéma complet du document d'édition et un exemple se trouvent dans la [référence de l'API REST](/fr/api/rest#pdf-editor).

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Un enregistrement qui ne peut pas se terminer dans la fenêtre d'attente synchrone renvoie `202` avec un `jobId` et un `progressUrl`. Connectez-vous à `/api/v1/jobs/<jobId>/progress` et lisez les mêmes champs dans le résultat de fin de tâche.

## Notes {#notes}

- Format d'entrée accepté : `.pdf`.
- `warnings` liste ce que l'enregistrement n'a pas pu faire exactement, comme le remplacement d'une police ou une signature numérique existante que les modifications invalident. Chaque entrée comporte un `code`, l'`objectId` concerné et un message.
- Les limites (pages, objets, taille du document d'édition, fichiers ajoutés, sessions ouvertes) proviennent des variables `PDF_EDITOR_*` de [Configuration](/fr/guide/configuration#processing-limits).
