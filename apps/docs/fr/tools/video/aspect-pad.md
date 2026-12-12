---
description: "Adaptez une vidéo à un format social avec des bandes de couleur unie, un remplissage flou ou un rognage."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: ca32b07eb92a
i18n_hash_version: 2
---

# Remplissage de format {#aspect-pad}

Adaptez une vidéo à un format d'image cible. L'outil peut ajouter des bandes de couleur unie, remplir l'espace supplémentaire avec une copie floue de la vidéo ou rogner l'image à la forme cible.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Accepte des données de formulaire multipart avec un fichier vidéo et un champ `settings` au format JSON.

## Paramètres {#parameters}

| Paramètre | Type | Requis | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| target | string | Non | `"9:16"` | Format d'image cible : `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` ou `custom` |
| ratioW | integer | Non | `1` | Largeur du rapport personnalisé (1-100), utilisée quand `target` vaut `custom` |
| ratioH | integer | Non | `1` | Hauteur du rapport personnalisé (1-100), utilisée quand `target` vaut `custom` |
| fill | string | Non | `"pad"` | Méthode pour atteindre le format cible : `pad`, `blur` ou `crop` |
| color | string | Non | `"#000000"` | Couleur hexadécimale des bandes quand `fill` vaut `pad` (par exemple `"#000000"` pour le noir) |
| blur | number | Non | `20` | Sigma du flou gaussien de l'arrière-plan quand `fill` vaut `blur` (2-50) |

## Préréglages et modes de remplissage {#presets-and-fill-modes}

Quatre préréglages couvrent les formats sociaux courants. La sortie conserve la résolution de la source : le canevas s'agrandit (ou se rogne) autour de la vidéo au lieu d'être rendu à une taille de pixels fixe.

| Préréglage | Usage courant |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Stories |
| `4:5` | Publications du fil Instagram |
| `1:1` | Publications carrées du fil |
| `16:9` | YouTube et autres vidéos paysage |

Pour toute autre forme, définissez `target` sur `custom` et passez `ratioW` et `ratioH` comme entiers de 1 à 100. Par exemple, `ratioW: 21` et `ratioH: 9` donnent une image ultra-large 21:9.

Le réglage `fill` détermine ce qui arrive à l'espace entre la vidéo et le format cible :

| Mode | Résultat |
|------|--------|
| `pad` | Conserve l'image à sa taille native et ajoute des bandes de couleur unie en `color` autour. |
| `blur` | Conserve l'image à sa taille native par-dessus une copie floue et mise à l'échelle de la vidéo. `blur` définit l'intensité du flou, de 2 à 50. |
| `crop` | Met la vidéo à l'échelle pour couvrir la forme cible et rogne le débordement. Le canevas est le plus grand format cible qui tient dans la source, donc le rognage n'agrandit jamais la vidéo. |

Par exemple, pour rogner un clip paysage destiné à une publication du fil Instagram :

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Remarques {#notes}

- Si la source correspond déjà au format cible, il n'y a aucune bande à ajouter et la sortie conserve les dimensions de la source.
- Utilisez `9:16` pour les formats verticaux/portrait des réseaux sociaux (TikTok, Reels, Shorts) et `4:5` pour les publications du fil Instagram, qui offrent plus d'espace vertical que le 1:1 sans la hauteur d'un Reel complet.
- La piste audio est copiée sans réencodage et la sortie conserve le conteneur d'entrée.
- Pour un remplissage flou au lieu d'une couleur unie, définissez `fill` sur `blur`.
