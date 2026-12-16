---
description: "Supprimer définitivement du texte, ou toute zone que vous dessinez, d'un PDF (censure véritable et vérifiée)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 92ba892d0f71
i18n_hash_version: 2
---

# Censurer un PDF {#redact-pdf}

Supprimez définitivement du texte spécifié, ou toute région d'une page que vous marquez, d'un PDF à l'aide d'une censure véritable et vérifiée. Le contenu censuré est complètement retiré du fichier, et pas seulement recouvert d'un rectangle noir.

Dans l'application, cliquez sur **Draw areas** pour ouvrir les pages et faites glisser des rectangles sur tout ce qui doit disparaître : texte, images, contenu numérisé, signatures. Faites glisser un rectangle pour le déplacer, ou son coin pour le redimensionner. Les zones marquées s'appliquent à un seul fichier à la fois.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Accepte des données de formulaire multipart avec un fichier PDF et un champ `settings` au format JSON.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| terms | string[] | L'un de `terms` ou `areas` | `[]` | Chaînes de texte à censurer (jusqu'à 50 termes, chacun jusqu'à 200 caractères) |
| areas | object[] | L'un de `terms` ou `areas` | `[]` | Régions à censurer, jusqu'à 200. Chacune est `{page, x, y, w, h}` : `page` commence à 0, et `x`, `y`, `w`, `h` sont des fractions de la page telle qu'affichée (origine en haut à gauche, rotation de la page et zone de recadrage appliquées) |
| fill | string | Non | `"black"` | Couleur du rectangle laissé : `black` ou `white` |
| caseSensitive | boolean | Non | `false` | Indique si la correspondance est sensible à la casse |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Masquer une région selon sa position (ici, un rectangle près du haut de la page 1) :

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Remarques {#notes}

- Format d'entrée accepté : `.pdf`.
- Il s'agit d'un outil rapide (synchrone) qui renvoie le résultat directement.
- Cet outil effectue une censure véritable : le texte correspondant est retiré du flux de contenu du PDF, et non simplement masqué visuellement.
- Le champ `found` de la réponse indique le nombre d'occurrences de termes censurées ; `areas` indique le nombre de régions appliquées.
- Le texte et les images situés sous une région sont supprimés : le texte de la zone est effacé de la page et les pixels d'image sont vidés. Le résultat est rouvert et vérifié, et la requête échoue si du texte d'une région reste extractible.
- Vous pouvez censurer jusqu'à 50 termes et 200 zones en une seule requête. Une requête doit contenir au moins l'un des deux.
