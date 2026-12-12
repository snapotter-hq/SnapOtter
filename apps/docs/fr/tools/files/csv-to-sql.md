---
description: "Convertit des données CSV, TSV ou Excel en instructions SQL CREATE TABLE et INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: b5d17e235dc5
i18n_hash_version: 2
---

# CSV / Excel vers SQL {#csv-to-sql}

Convertit une feuille CSV, TSV ou Excel en SQL directement exécutable. La sortie contient une instruction CREATE TABLE (facultative) et des instructions INSERT groupées, échappées pour PostgreSQL, MySQL ou SQLite.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Accepte des données de formulaire multipart avec une feuille de calcul et une chaîne JSON settings facultative.

## Paramètres {#parameters}

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Table à créer et à remplir |
| `dialect` | string | `"postgres"` | postgres, mysql ou sqlite |
| `createTable` | boolean | `true` | Émettre l'instruction CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Lignes par INSERT (1-1000) |
| `sheet` | integer | `1` | Numéro de feuille pour les entrées XLSX |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Exemple de sortie {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Remarques {#notes}

- Accepte .csv, .tsv et .xlsx. Pour un classeur, sheet sélectionne la feuille.
- Les identifiants sont échappés avec " pour PostgreSQL et SQLite, ou avec des accents graves pour MySQL. Un guillemet présent dans un nom est doublé.
- Les apostrophes des valeurs sont doublées. MySQL échappe aussi les barres obliques inverses et écrit un octet NUL sous la forme \0. PostgreSQL et SQLite ne peuvent pas stocker de NUL dans du texte, donc un fichier qui en contient est refusé.
- L'inférence de type reste prudente : INTEGER ou BIGINT seulement si toutes les valeurs sont entières, NUMERIC pour les décimales, DATE ou TIMESTAMP pour les dates ISO, TEXT sinon.
- Les cellules vides deviennent NULL, les dates Excel des horodatages ISO 8601 avant l'inférence, et les en-têtes de colonne en double sont refusés.
