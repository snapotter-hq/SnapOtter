---
description: "Retirer la protection de feuille et de classeur des fichiers Office, ou déchiffrer un fichier avec un mot de passe connu."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 56bce859736d
i18n_hash_version: 2
---

# Déverrouiller un fichier Office {#unlock-office}

Retirez la protection de feuille et de classeur d'un fichier Excel, ou déchiffrez un fichier .xlsx, .docx ou .pptx lorsque vous connaissez son mot de passe.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Accepte des données de formulaire multipart avec un fichier Office et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Obligatoire | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| password | string | Non | - | Mot de passe pour déchiffrer un fichier chiffré (1 à 256 caractères) |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Remarques {#notes}

- La protection de feuille et de classeur n'est pas un chiffrement. Laissez le mot de passe vide pour la retirer sans mot de passe.
- Pour un fichier chiffré avec un mot de passe d'ouverture, indiquez ce mot de passe dans le champ des réglages.
- Seuls les éléments de protection sont supprimés. Les valeurs, formules, styles et relations restent inchangés.
- Un mot de passe incorrect renvoie une erreur 400 et aucun fichier de sortie.
- Les anciens fichiers .xls, .doc et .ppt utilisent un autre format binaire et ne sont pas pris en charge.
