---
description: "Recadre des photos produit de studio autour de l'objet et relève l'exposition image par image, avec une suppression d'arrière-plan par IA pour le recadrage."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 9aa22c367106
i18n_hash_version: 2
---

# Finition de photo produit {#product-photo-finish}

Trouve l'objet dans une photo produit de studio, le recadre avec une marge et relève l'exposition de chaque image. Il est conçu pour tout ce qui est photographié sur un fond de studio uni : le recadrage suit l'objet plutôt que l'arrière-plan, de sorte que les fonds dégradés, les ombres douces et les accessoires touchant le bord du cadre ne le perturbent pas comme ils peuvent perturber Auto Trim de Smart Crop.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Traitement :** Asynchrone (renvoie 202, interrogez `/api/v1/jobs/{jobId}/progress` pour le statut via SSE)

**Bundle de modèles :** `background-removal` (4-5 Go), requis pour chaque image

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| file | file | Oui | - | Fichier image (multipart) |
| margin | integer | Non | `6` | Espace conservé autour de l'objet, en pourcentage de la taille de l'objet, réparti des deux côtés (0-50). La valeur par défaut laisse 3 % de chaque côté. Même sens que la marge dans le mode de rognage de Smart Crop |
| liftStrength | number | Non | `1` | Multiplicateur du relèvement d'exposition (0-2). `0` laisse l'exposition inchangée et `1` est la règle calibrée |
| backdrop | string | Non | `"keep"` | `keep` conserve l'arrière-plan d'origine dans le recadrage. `color` aplatit l'objet sur `backgroundColor` |
| backgroundColor | string | Non | `"#ffffff"` | Couleur hexadécimale à six chiffres utilisée lorsque `backdrop` vaut `color` |
| outputFormat | string | Non | `"png"` | `png`, `jpeg`, `webp` ou `avif` |
| quality | integer | Non | `95` | Qualité de sortie pour `jpeg`, `webp` et `avif` (1-100). Le PNG est toujours sans perte |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## Réponse {#response}

### Réponse initiale (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Résultat final (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Fonctionnement {#how-it-works}

1. La suppression d'arrière-plan fournit un masque en pleine résolution. Le cadre autour de chaque pixel dont l'alpha vaut 40 ou plus est l'objet. Les pixels plus doux, comme une ombre, restent à l'extérieur.
2. Le cadre s'agrandit de `margin` et est découpé dans la photo d'origine, de sorte que la marge est un vrai arrière-plan et non un canevas complété.
3. La médiane de la bordure et la luminance moyenne du centre sont mesurées sur une version réduite.
4. Un relèvement gamma est appliqué en pleine résolution : `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Les objets sombres reçoivent le relèvement le plus fort et la porcelaine claire bouge à peine. `liftStrength` règle l'écart du gamma par rapport à 1.
5. Un arrière-plan dont la médiane de bordure est inférieure à 60 est considéré comme noir. Il n'est jamais éclairci. Un léger recul du point noir, un quart du chemin vers le niveau du fond et jamais plus de 20, approfondit les noirs tout en gardant un peu de gris.
6. Avec `backdrop` réglé sur `color`, l'objet est aplati sur la couleur choisie.

## Remarques {#notes}

- Nécessite le bundle de fonctionnalités **background-removal**. Renvoie `409` avec le code `FEATURE_NOT_INSTALLED` s'il n'est pas installé.
- La tâche échoue avec une erreur d'entrée lorsqu'aucun objet n'est trouvé dans l'image.
- Les fichiers GIF, WebP et APNG animés et les TIFF multipages sont refusés avec un `400` et le code `MULTI_FRAME_UNSUPPORTED`, car l'outil traite une image à la fois. Divisez d'abord le fichier en images séparées.
- Un PNG ou TIFF 16 bits reste en 16 bits lorsque le format de sortie est PNG et que `backdrop` vaut `keep`. Avec un arrière-plan de couleur, ou avec une sortie JPEG, WebP ou AVIF, le résultat est en 8 bits.
- Tout, sauf la marge, l'intensité du relèvement, l'arrière-plan et le format de sortie, est déduit image par image. Les valeurs par défaut ont été calibrées sur un seul lot de photos de studio retouchées à la main, ajustez donc `liftStrength` à votre goût.
