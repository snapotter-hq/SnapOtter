---
description: "Ajouter des zones de texte, des rectangles et des lignes n'importe où sur un PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 0f693126a655
i18n_hash_version: 2
---

# Annoter un PDF {#annotate-pdf}

Ajoutez du nouveau texte, des rectangles et des lignes aux pages d'un PDF. Dans l'application, cliquez sur **Ajouter du texte et des formes**, choisissez un outil et faites glisser sur la page. Sélectionnez un élément pour modifier son texte, sa police, sa taille, sa couleur, son remplissage ou l'épaisseur de son trait.

Cet outil ajoute uniquement du nouveau contenu. La modification du texte déjà présent dans le PDF n'est pas prise en charge. Pour supprimer du texte existant, utilisez [Censurer un PDF](/fr/tools/pdf/redact-pdf).

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Accepte des données de formulaire multipart avec un fichier PDF et un champ `settings` au format JSON.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| items | object[] | Oui | - | De 1 à 200 éléments à dessiner. Chacun possède un `kind` valant `text`, `rect` ou `line`, ainsi que les champs de placement ci-dessous |

Chaque élément porte un placement, qui utilise les mêmes fractions de page que [Signer un PDF](/fr/tools/pdf/sign-pdf) :

| Champ | Type | Description |
|-------|------|-------------|
| page | integer | Index de page PDF commençant à zéro |
| x, y | number | Coin supérieur gauche, en fractions de la page telle qu'affichée (rotation de la page et zone de recadrage appliquées) |
| w, h | number | Largeur et hauteur, en fractions de la page |

Éléments de texte (`kind: "text"`) :

| Champ | Type | Par défaut | Description |
|-------|------|---------|-------------|
| text | string | - | Jusqu'à 2000 caractères. Lettres latines, chiffres et ponctuation courante uniquement |
| fontSize | number | `12` | Taille en points, 4-144. Le texte qui déborderait de sa zone est réduit jusqu'à tenir dedans |
| font | string | `"helv"` | `helv` (sans empattement), `tiro` (avec empattement) ou `cour` (chasse fixe) |
| bold | boolean | `false` | Utiliser la graisse grasse |
| color | string | `"#000000"` | Couleur hexadécimale |

Éléments rectangle (`kind: "rect"`) : `color` (contour, `#000000` par défaut), `fill` (couleur hexadécimale ou `null`, `null` par défaut) et `strokeWidth` (points, 0-24, `2` par défaut).

Éléments ligne (`kind: "line"`) : `color`, `strokeWidth` (points, 0,25-24, `2` par défaut) et `flip`. Une ligne va du coin supérieur gauche de sa zone au coin inférieur droit ; `flip: true` la fait aller du coin inférieur gauche au coin supérieur droit.

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Remarques {#notes}

- Format d'entrée accepté : `.pdf`.
- Il s'agit d'un outil rapide (synchrone) qui renvoie le résultat directement.
- Les éléments sont écrits dans le contenu de la page, ils ne peuvent donc plus être modifiés ensuite dans un lecteur PDF.
- Le texte utilise les polices PDF standard, donc rien ne dépend des polices installées sur le serveur. Les caractères hors de la plage latine sont rejetés avec une erreur 400.
- Les pages pivotées et les pages dont la zone de recadrage est décalée sont prises en charge : les placements sont des fractions de la page telle qu'un lecteur l'affiche.
