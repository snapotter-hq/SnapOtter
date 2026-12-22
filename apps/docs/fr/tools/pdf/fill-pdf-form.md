---
description: "Remplissez les champs de formulaire d'un PDF et aplatissez le résultat."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: 810ec247b439
i18n_hash_version: 2
---

# Remplir un formulaire PDF {#fill-pdf-form}

Saisissez des valeurs dans les champs AcroForm d'un PDF et, par défaut, intégrez-les à la page pour que le téléchargement ne soit plus un formulaire modifiable.

## Point de terminaison de l'API {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Accepte des données de formulaire multipart avec un fichier PDF et un champ JSON `settings`.

## Paramètres {#parameters}

| Paramètre | Type | Obligatoire | Par défaut | Description |
|-----------|------|----------|---------|-------------|
| fields | object | Non | `{}` | Nom de champ vers valeur. Les clés sont les noms de champ AcroForm du formulaire, jusqu'à 500 caractères chacun, et la table contient au maximum 200 entrées. |
| flatten | boolean | Non | `true` | Intègre les widgets remplis au contenu de la page. Définissez `false` pour conserver un formulaire modifiable. |

### Types de champs {#field-values}

| Type de champ | Valeur |
|------------|-------|
| Texte et texte multiligne | chaîne, jusqu'à 20 000 caractères |
| Case à cocher | booléen (`true` la coche) |
| Groupe de boutons radio | chaîne nommant l'option choisie, comme `"Yes"` |
| Liste déroulante | chaîne nommant l'option choisie |
| Zone de liste | chaîne, ou tableau de chaînes pour une liste à sélection multiple (jusqu'à 100 valeurs, chacune jusqu'à 2 000 caractères) |

Les noms viennent du PDF lui-même. Un nom partagé par plusieurs widgets traite le groupe entier : un groupe de boutons radio prend l'option dont vous nommez l'état actif, et un champ répété sur plusieurs pages est rempli sur chacune. Un champ marqué en lecture seule par le document est laissé intact et répertorié dans `readOnly`. Un nom demandé pour lequel le document n'a aucun widget est répertorié dans `unmatched`. Les champs de signature ne peuvent pas être remplis, donc un nom de signature demandé est ignoré et signalé comme non apparié.

L'application web lit les mêmes noms lorsque vous importez un PDF : elle affiche tous les champs, désactive ceux en lecture seule, ignore les signatures et envoie les valeurs modifiables sous `fields`.

## Exemple de requête {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Exemple de réponse {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Remarques {#notes}

- Format d'entrée accepté : `.pdf`.
- Il s'agit d'un outil rapide (synchrone) qui renvoie directement le résultat.
- `flatten` vaut `true` par défaut. Les valeurs intégrées restent visibles sous forme de texte statique et la sortie ne contient aucun champ interactif. Avec `flatten: false`, les valeurs restent modifiables dans un lecteur PDF.
- `filled` compte les noms de champs définis par la requête. `unmatched` et `readOnly` répertorient les noms demandés qui n'ont pas été écrits.
- Les formulaires XFA sont un format différent et ne peuvent pas être remplis ici ; la requête échoue avec `XFA_FORM_UNSUPPORTED`.
- Un PDF sans champs remplissables, y compris un scan sans couche de texte, échoue avec `NO_FORM_FIELDS`.
- Le remplissage nécessite PyMuPDF. Lorsqu'il n'est pas installé, la requête échoue avec `ENGINE_UNAVAILABLE` (503).
