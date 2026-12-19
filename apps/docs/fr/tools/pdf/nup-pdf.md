---
description: "Disposer plusieurs pages PDF par feuille (2-up, 4-up, etc.)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 36617e94cb5e
i18n_hash_version: 2
---

# Pages par feuille (N-up) {#n-up-pdf}

Disposez plusieurs pages par feuille pour économiser du papier à l'impression, comme les mises en page 2-up ou 4-up.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Accepte des données de formulaire multipart avec un fichier PDF et un champ `settings` au format JSON.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| perSheet | integer | Non | `2` | Pages par feuille : `2`, `3`, `4`, `8`, `9`, `12`, ou `16` |
| border | boolean | Non | `true` | Dessine une bordure autour de chaque page. Définissez-la sur `false` pour imprimer sans les lignes entre les pages |
| margin | number | Non | `0` | Espace autour de chaque page disposée, en points (0-72). `0` conserve la mise en page par défaut |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Remarques {#notes}

- Les pages sont disposées dans l'ordre de lecture (de gauche à droite, de haut en bas).
- La taille de la page de sortie correspond à celle de l'original ; les pages individuelles sont réduites pour tenir dans la grille.
- Un document de 20 pages avec `perSheet: 4` produit une sortie de 5 pages.
- Définissez `"border": false` pour omettre le cadre autour de chaque page disposée.
- `margin` ajoute de l'espace autour de chaque page sur la feuille, en points. Un point vaut 1/72 de pouce, donc `18` laisse un écart d'un quart de pouce. La valeur est plafonnée à 72 points.
