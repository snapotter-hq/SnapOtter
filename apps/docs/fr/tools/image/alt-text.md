---
description: "Générez un texte alternatif d'une phrase pour une image avec un modèle BLIP local."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: fb8f41a4d706
i18n_hash_version: 2
---

# Texte alternatif IA {#ai-alt-text}

Décrivez une image en une phrase à coller dans un attribut `alt`. La légende s’exécute sur votre serveur avec un modèle Salesforce BLIP local, l’image ne quitte donc pas votre réseau.

## Point de terminaison API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Accepte des données de formulaire multipart avec une image et une chaîne JSON `settings` facultative.

## Paramètres {#parameters}

| Réglage | Valeurs | Par défaut | Effet |
|---------|---------|------------|-------|
| `length` | `short`, `medium`, `detailed` | `short` | Limite le texte à environ 80, 140 ou 220 caractères. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutre donne une description simple. Descriptif demande une scène plus riche. |

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Ce que vous obtenez {#what-you-get-back}

Le résultat est un fichier `.txt` contenant la légende. Le résultat du job porte aussi les champs `caption`, `length`, `style` et `truncated`.

## Remarques {#notes}

- Les légendes sont générées par un modèle. Relisez et modifiez le texte avant de le publier.
- Nécessite le paquet `blip-image-captioning`. Sans lui, la route répond `409 FEATURE_NOT_INSTALLED`.
- La première requête charge le modèle et peut prendre plus de temps.
- Les images animées sont décrites à partir de leur première image.
