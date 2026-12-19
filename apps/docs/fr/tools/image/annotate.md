---
description: "Dessinez des flèches, des formes, des légendes textuelles, des surlignages et des zones floutées sur une image."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 415c2fbb8b63
i18n_hash_version: 2
---

# Annoter une image {#annotate}

Annotez une image avec des flèches, des rectangles, des cercles, des lignes, du texte, des traits à main levée, des surlignages et des zones floutées. L'outil s'ouvre directement sur un canevas de dessin, avec une flèche rouge par défaut, pour annoter une capture d'écran en quelques secondes.

## Utiliser le canevas {#using-the-canvas}

Importez une image, choisissez un outil, puis faites glisser sur l'image pour dessiner. Le canevas reprend la zone de dessin de l'éditeur d'images, donc les objets restent modifiables jusqu'à leur application.

| Outil | Raccourci | Ce qu'il dessine |
|------|----------|---------------|
| Flèche | `A` | Une flèche du point où vous appuyez jusqu'au point où vous relâchez |
| Rectangle | `R` | Un rectangle |
| Cercle | `O` ou `E` | Une ellipse. Maintenez Maj pour obtenir un cercle parfait |
| Ligne | `L` | Une ligne droite. Maintenez Maj pour l'aligner |
| Texte | `T` | Cliquez, puis saisissez |
| Dessiner | `D` | Un trait à main levée |
| Surligner | `H` | Un trait de marqueur translucide |
| Flouter | `B` | Une zone floutée, pour masquer des informations sensibles |
| Sélectionner | `V` | Sélectionne, déplace et redimensionne les objets placés |

Annuler se fait avec `Ctrl+Z` (`Cmd+Z` sur macOS) et rétablir avec `Ctrl+Shift+Z` ou `Ctrl+Y`. `Delete` ou `Backspace` supprime les objets sélectionnés. Les raccourcis sont ignorés pendant la saisie dans un champ de texte.

### Commandes du panneau {#panel-controls}

- **Couleur :** une rangée de pastilles et un sélecteur de couleur personnalisée. La valeur par défaut est le rouge (`#EF4444`).
- **Remplissage :** `Outline`, `Tint` ou `Solid`, pour les rectangles et les cercles.
- **Épaisseur du trait :** l'épaisseur de la ligne. La valeur par défaut est 4 px.
- **Taille de police :** pour l'outil Texte.
- **Taille du flou** et **Intensité du flou :** pour l'outil Flouter.
- **Annuler**, **Rétablir**, **Supprimer la sélection**, **Tout effacer** et **Ajuster à la vue**.
- **Format de sortie :** `Same as original`, PNG, JPEG, WebP, AVIF ou TIFF, avec un curseur **Qualité** pour les formats avec perte.

**Appliquer les annotations** reste désactivé tant que vous n'avez pas dessiné au moins une annotation.

### Après l'application {#after-you-apply}

Le serveur dessine les annotations sur votre image d'origine à sa résolution complète, et le résultat s'ouvre dans une comparaison avant et après. Cliquez sur **Ajuster les paramètres** pour revenir au canevas avec vos objets toujours en place, modifiez-les, puis appliquez de nouveau. Quitter l'outil vide le canevas.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Accepte des données de formulaire multipart avec une image `file` et un champ JSON `settings`. Vous pouvez envoyer une partie `file` supplémentaire : un PNG transparent qui est composité sur l'image (voir [Mode superposition](#overlay-mode)).

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| annotations | array | Non | `[]` | Jusqu'à 200 annotations, dessinées dans l'ordre (voir ci-dessous) |
| format | string | Non | `"auto"` | `auto` conserve le format d'entrée. Sinon `png`, `jpeg`, `jpg`, `webp`, `avif` ou `tiff` |
| quality | number | Non | `95` | Qualité de sortie pour les formats avec perte (1 à 100) |

### Éléments d'annotation {#annotation-items}

Les coordonnées et les tailles sont exprimées en pixels de l'image source.

| Champ | Type | Par défaut | Description |
|-------|------|---------|-------------|
| type | string | - | Obligatoire. `arrow`, `rect`, `ellipse`, `line`, `text` ou `blur` |
| x, y | number | `0` | Coin supérieur gauche (point de départ pour `arrow` et `line` ; origine du texte pour `text`). De 0 à 50000 |
| width, height | number | `100` | Taille de la forme ou de la zone floutée. De 1 à 50000 |
| x2, y2 | number | - | Point d'arrivée pour `arrow` et `line`. En son absence, la fin est `x + width`, `y` |
| points | number[] | - | Liste à plat de coordonnées. Pour `arrow` et `line`, les quatre premières valeurs (`x1, y1, x2, y2`) remplacent les autres champs de position. Jusqu'à 2000 valeurs |
| text | string | - | Texte d'un élément `text`, jusqu'à 1000 caractères |
| color | string | `"#EF4444"` | Couleur du trait, de la flèche ou du texte au format hexadécimal (`#RRGGBB`) |
| fill | string | - | Couleur de remplissage pour `rect` et `ellipse`. En son absence, la forme n'a qu'un contour. Pour les flèches, elle ne colore que la pointe |
| strokeWidth | number | `4` | Épaisseur de la ligne (1 à 100) |
| fontSize | number | `28` | Taille du texte en pixels (8 à 300) |
| opacity | number | `1` | De `0.05` à `1` |
| blurSigma | number | `12` | Intensité du flou pour les éléments `blur` (1 à 100) |

## Exemple de requête {#example-request}

Une flèche, une zone encadrée et une légende :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Flouter une zone, par exemple une adresse e-mail :

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Mode superposition {#overlay-mode}

Envoyez une seconde partie `file` contenant un PNG transparent pour composer votre propre calque de dessin sur l'image. La superposition est étirée à la taille de l'image, elle doit donc respecter le même rapport d'aspect. C'est ainsi que le canevas web envoie son dessin. Vous pouvez la combiner avec `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Remarques {#notes}

- Les éléments sont dessinés dans l'ordre indiqué : les zones floutées sont d'abord appliquées aux pixels d'origine, puis les autres éléments sont dessinés par-dessus. Un flou n'adoucit jamais une flèche ou un texte placé dessus.
- Les entrées GIF, WebP et APNG animées conservent toutes leurs images, et chaque image reçoit les mêmes annotations.
- Le texte utilise la police sans empattement par défaut du serveur et passe à la ligne au bord droit de l'image. Un texte qui serait rendu trop grand est refusé avec une erreur 400. Utilisez une taille de police plus petite ou un texte plus court.
- Le flou est destructif dans le fichier de sortie : les pixels masqués ne peuvent pas être récupérés à partir du résultat.
- Avec `format` défini sur `auto`, la sortie reprend le format d'entrée. Les entrées HEIC, RAW, PSD et SVG sont décodées avant le traitement.
