---
description: "Réduisez la taille du fichier image par niveau de qualité ou vers une taille de fichier cible."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: 4f4bc582fb99
i18n_hash_version: 2
---

# Compresser une image {#compress}

Réduisez la taille du fichier image en spécifiant un niveau de qualité ou une taille de fichier cible en kilo-octets. L'outil utilise une recherche binaire itérative pour atteindre précisément les cibles de taille.

Les tailles cibles comptent 1 Ko comme 1000 octets, à la manière des formulaires d'envoi, si bien une cible de 20 Ko ne renvoie jamais plus de 20 000 octets. Pour les formats dotés d'un réglage de qualité, l'outil baisse d'abord la qualité puis réduit l'image progressivement, en indiquant la largeur et la hauteur finales dans `resizedTo`. Le PNG animé (APNG) n'a pas de réglage de qualité : le mode taille cible conserve donc d'abord moins d'images (en reportant les délais supprimés sur les images conservées afin que la durée totale reste inchangée), puis ne redimensionne les images qu'ensuite ; le GIF n'a pas non plus de réglage de qualité et est directement redimensionné. Si même le plus petit palier n'atteint pas la cible, la requête échoue avec un message qui l'indique.

Le mode de taille minimale fonctionne à l'inverse. Certains formulaires d'envoi rejettent un fichier trop petit. Définissez `mode` sur `minSize` et `minSizeKb` sur le plancher : l'outil conserve un fichier qui le dépasse déjà, puis augmente la qualité, puis agrandit l'image dans les limites de dimensions, et enfin complète un JPEG avec un segment de commentaire. La réponse indique `minSizeAlreadyAbove` lorsque l'entrée était déjà assez grande, `minSizeUpscaledTo` lorsqu'elle a été agrandie, et `minSizePadded` lorsqu'elle a été complétée.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/image/compress`

Accepte des données de formulaire multipart avec un fichier image et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Défaut | Description |
|-----------|------|----------|---------|-------------|
| mode | string | Non | `"quality"` | Mode de compression : `quality`, `targetSize` ou `minSize` |
| quality | number | Non | `80` | Niveau de qualité (1-100). Utilisé lorsque mode vaut `quality`. |
| targetSizeKb | number | Non | - | Taille de fichier cible en kilo-octets. Utilisée lorsque mode vaut `targetSize`. |
| minSizeKb | number | Non | - | Taille de fichier plancher en Ko (1 Ko = 1000 octets). Requis lorsque mode vaut `minSize`. |

## Exemple de requête {#example-request}

Compresser à la qualité 60 :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Compresser vers une taille cible de 200 Ko :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Remarques {#notes}

- En mode `quality`, les valeurs plus basses produisent des fichiers plus petits avec davantage d'artefacts de compression. Une valeur de 80 est une bonne valeur par défaut pour le web.
- En mode `targetSize`, le moteur effectue une compression itérative pour se rapprocher le plus possible de la cible sans la dépasser. Pour le PNG animé (APNG), qui ne possède pas de réglage de qualité, il réduit d'abord le nombre d'images en conservant la durée totale inchangée (en reportant les délais supprimés sur les images conservées), puis ne réduit la taille des images qu'ensuite ; `resizedTo` n'est renseigné que lorsque les dimensions sont réduites.
- En mode `minSize`, l'outil porte le fichier à au moins `minSizeKb`. Un fichier déjà égal ou supérieur au plancher est renvoyé tel quel. Si aucun réglage ne permet d'atteindre le plancher, la requête échoue avec `MIN_SIZE_UNREACHABLE`.
- Le format de sortie correspond au format d'entrée. La compression s'applique à l'encodage natif du format (par ex. qualité JPEG pour les fichiers JPEG, qualité WebP pour les fichiers WebP).
- Si la qualité par défaut (80) convient, vous pouvez omettre entièrement le paramètre `quality`.
