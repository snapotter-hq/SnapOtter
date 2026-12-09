---
description: "Crée des graphiques en barres, en courbes ou en camembert à partir de données CSV ou JSON."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: d8959ea139cc
i18n_hash_version: 2
---

# Créateur de graphiques {#chart-maker}

Crée des graphiques en barres, en courbes ou en camembert à partir de données CSV ou JSON. Renvoie une image PNG du graphique rendu.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Accepte des données de formulaire multipart avec un fichier CSV ou JSON et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| kind | string | Non | `"bar"` | Type de graphique : `bar`, `line`, `pie` |
| title | string | Non | - | Titre du graphique (120 caractères max.) |
| width | integer | Non | `960` | Largeur du graphique en pixels (320-2048) |
| height | integer | Non | `540` | Hauteur du graphique en pixels (240-1536) |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Remarques {#notes}

- Importez un fichier `.csv` ou `.json`. Le format des données est lu dans le contenu du fichier : un fichier CSV nommé `.json` est donc quand même analysé.
- La colonne des valeurs est la colonne la plus à droite qui contient des nombres dans plus de la moitié de ses lignes. Une colonne tout à droite contenant des valeurs négatives est ignorée, car les valeurs d'un graphique ne peuvent pas être négatives.
- La colonne des étiquettes est la colonne la plus à gauche qui ne contient pas de nombres dans plus de la moitié de ses lignes.
- Lorsque toutes les colonnes sont numériques, la première colonne sert aux étiquettes et la dernière aux valeurs.
- Une seule colonne de nombres est représentée avec les lignes numérotées 1, 2, 3.
- La première ligne est traitée comme un en-tête lorsqu'aucune de ses cellules n'est un nombre.
- L'entrée JSON peut être un tableau d'objets (`label` et `value` s'ils sont présents, sinon les colonnes sont détectées comme pour un CSV), un objet associant des noms à des nombres, ou un tableau enveloppé dans une propriété, comme `{"data": [...]}`.
- Les nombres écrits pour l'affichage, comme `"1,200"` et `$40`, sont lus comme des nombres.
- Jusqu'à 100 points de données par défaut, augmentable avec `MAX_CHART_DATA_POINTS` (0 supprime la limite). Toutes les valeurs doivent être supérieures ou égales à zéro.
- La sortie est toujours une image PNG, quel que soit le format d'entrée.
