---
description: "Extraire les images qu'un PDF intègre à leur résolution d'origine."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 461c3f952b58
i18n_hash_version: 2
---

# Extraire les images d'un PDF {#extract-pdf-images}

Récupérer les objets image stockés dans un PDF sous forme de fichiers image séparés, à la résolution à laquelle l'éditeur les a intégrés. C'est différent de [PDF vers image](/fr/tools/pdf/pdf-to-image) : cet outil rastérise des pages entières au DPI choisi, alors que celui-ci renvoie les images d'origine et laisse la mise en page de côté.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Accepte des données de formulaire multipart avec un fichier PDF et un champ JSON `settings` facultatif.

## Paramètres {#parameters}

| Paramètre | Type | Obligatoire | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| pages | string | Non | `"all"` | Pages à lire : `all` ou une liste comme `1-3, 5, 8-10` |
| minSize | integer | Non | `0` | Ignore les images plus étroites ou plus basses que ce nombre de pixels (0-16383). 0 conserve toutes les tailles |
| format | string | Non | `"original"` | `original` conserve les octets stockés dans le PDF. `png` ou `jpg` réencode chaque image |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Remarques {#notes}

- Une image correspond souvent à plusieurs objets image dans le fichier, car un masque doux (transparence) est un second objet. Les masques sont fusionnés dans le canal alpha de l'image, donc chaque image visible ressort une seule fois.
- Une image placée sur plusieurs pages est extraite une seule fois. `duplicates` compte les répétitions ignorées.
- `original` conserve les octets de l'éditeur lorsqu'ils sont exploitables seuls. Les flux CMJN, les couleurs indexées, les masques doux et les formats de flux qu'un lecteur ne peut pas ouvrir sont décodés et écrits en PNG.
- La sortie est un ZIP quand plus d'une image est extraite. Une seule image revient sous forme de ce fichier image.
- Chaque image est plafonnée à 100 mégapixels, et une exécution s'arrête à 1000 images ou 512 Mo de données image.
- Cet outil a besoin de PyMuPDF dans l'image du serveur. Il est fourni dans l'image officielle, et l'API répond `503 ENGINE_UNAVAILABLE` quand une compilation personnalisée l'omet.
