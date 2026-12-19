---
description: "Extraire les tableaux d’un PDF vers un classeur Excel ou des fichiers CSV."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: e4164803ba02
i18n_hash_version: 2
---

# PDF vers Excel {#pdf-to-excel}

Sortez les tableaux d’un PDF vers un tableur. Par défaut, chaque tableau détecté devient sa propre feuille dans un classeur `.xlsx`, nommée d’après la page d’origine (par exemple `Page 3 Table 1`).

## Point d’API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Accepte des données de formulaire multipart avec un fichier PDF et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Par défaut | Description |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` extrait uniquement les tableaux détectés. `text` écrit une feuille par page avec une ligne par ligne de texte. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` renvoie un classeur avec une feuille par tableau ou par page. `csv` renvoie un seul `.csv` quand il y a une feuille, et un `.zip` d’un fichier par feuille sinon. |
| `pages` | string | toutes les pages | Pages à lire, avec la même syntaxe que les autres outils de pages : `1-3, 5, 8-10`. `z` désigne la dernière page. |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Remarques {#notes}

- Format d’entrée accepté : `.pdf`.
- C’est un outil de longue durée : un seul fichier renvoie `202` avec un `jobId`, et la progression arrive depuis `/api/v1/jobs/{jobId}/progress`.
- La détection de tableaux lit les traits que le PDF trace autour des cellules. Un tableau séparé uniquement par des espaces peut revenir avec des cellules fusionnées ou scindées, ou pas du tout ; le mode `text` est le repli honnête pour ces pages. L’OCR ne fait pas partie de cet outil, donc une page numérisée doit d’abord passer par [PDF OCR](./ocr-pdf).
- Les cellules sont écrites en texte, pour que les zéros de tête et les longs numéros de compte survivent. Excel peut proposer de convertir les cellules qui ressemblent à des nombres après l’ouverture du fichier.
- Avec la sortie `csv`, une cellule qui commence par `=`, `+`, `-` ou `@` est écrite avec une apostrophe en tête, pour qu'Excel et LibreOffice l'affichent comme du texte au lieu de l'exécuter comme une formule. Les nombres simples comme `-3` restent inchangés. La sortie `xlsx` enregistre déjà chaque cellule comme du texte.
- Seules les pages avec une couche de texte et des tableaux détectés deviennent des feuilles. Quand toutes les pages sont numérisées, la requête échoue avec un 422 `NO_TEXT_LAYER` qui propose l’OCR ; quand les pages ont du texte mais aucun tableau encadré, elle échoue avec un 422 qui nomme le mode `text`. Les pages ignorées dans un document mixte sont comptées dans le champ `scannedPages`.
- Les champs `sheets`, `tables` et `pages` de la réponse indiquent la quantité extraite.
