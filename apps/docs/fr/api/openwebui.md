---
description: "Connectez OpenWebUI ou un autre serveur d'outils OpenAPI à SnapOtter et découvrez quels points de terminaison fonctionnent depuis un client de chat."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: fe531ee818dd
i18n_hash_version: 2
---

# OpenWebUI et serveurs d'outils OpenAPI {#openwebui-and-openapi-tool-servers}

SnapOtter publie son document OpenAPI 3.1 complet à deux URL publiques :

| Format | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Les deux décrivent la même API. OpenWebUI et la plupart des serveurs d'outils OpenAPI chargent la forme JSON.

## Connecter OpenWebUI {#connect-openwebui}

1. Dans SnapOtter, ouvrez les Paramètres et créez une clé d'API dans Clés d'API. La clé commence par `si_` et n'est affichée qu'une fois.
2. Dans OpenWebUI, ouvrez Paramètres > Intégrations (la section d'administration) puis Outils. Cliquez sur le plus à côté de Connecteurs (ou Serveurs d'outils externes) et ajoutez un connecteur OpenAPI.
3. Définissez l'URL de base sur `http://<snapotter-host>:1349`. Dans la section Avancé, définissez l'URL ou le chemin openapi.json sur /api/v1/openapi.json.
4. Réglez l'authentification sur Bearer et collez la clé `si_...`.
5. Enregistrez, vérifiez la connexion, activez les outils et démarrez une conversation.

Si SnapOtter s'exécute sous un `BASE_PATH` comme `/snapotter`, mettez le préfixe dans l'URL de base (`http://host/snapotter`) et laissez le chemin openapi.json sur /api/v1/openapi.json. L'entrée `servers` de la spécification suit `BASE_PATH`, donc les requêtes du serveur d'outils restent sous le préfixe.

Quand OpenWebUI et SnapOtter s'exécutent dans des conteneurs séparés, `localhost` pointe vers le conteneur OpenWebUI. Utilisez un nom d'hôte que les deux conteneurs résolvent, comme le nom du service Compose (`http://snapotter:1349`) ou votre adresse LAN. Si l'API est joignable depuis le navigateur de l'hôte mais pas depuis OpenWebUI, c'est généralement la raison.

## Ce qui fonctionne depuis un client de chat {#what-works-from-a-chat-client}

Les routes en lecture seule et à entrée JSON fonctionnent via OpenAPI, tout comme les points de terminaison d'administration et de métadonnées que la clé d'API est autorisée à appeler. Par exemple `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` et `GET /api/v1/meme-templates/list`. L'utilisateur et le rôle de la clé déterminent lesquels réussissent.

## Ce qui ne fonctionne pas avec OpenAPI seul {#what-does-not-work-over-raw-openapi}

Presque toutes les routes d'outils acceptent `multipart/form-data` avec une partie `file` binaire. Les exécuteurs d'outils OpenAPI génériques construisent des arguments JSON à partir de la réponse du modèle et ne peuvent pas créer d'envoi de fichier binaire, donc une invite comme « resize this image » n'a rien à envoyer. Les étapes de lot et de pipeline qui ont besoin d'un fichier rencontrent la même limite, et les outils longs renvoient `202 Accepted` avec une tâche qui se termine plus tard. Voir [Progress Tracking](/fr/api/rest#progress-tracking) pour le contrat asynchrone.

Envoyer d'abord un fichier dans la bibliothèque ne supprime pas la limite à lui seul. Le champ de formulaire `fileId` sélectionne un élément existant de la bibliothèque pour un appel d'outil, mais la route de l'outil exige toujours une requête multipart avec une partie fichier.

Pour les workflows de fichiers, utilisez plutôt l'une de ces voies :

- **Un serveur MCP interne.** Il accepte des chemins locaux, des `fileId`s de la bibliothèque ou des URL, et gère l'envoi, l'attente asynchrone et le téléchargement en arrière-plan. Demandé dans [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Un outil ou un script personnalisé.** Envoyez la requête multipart avec une clé d'API, puis récupérez `downloadUrl` quand la tâche se termine. La [REST API Reference](/fr/api/rest#using-tools) montre la forme de la requête.

## Dépannage {#troubleshooting}

- Un `401` à chaque appel signifie que la clé manque, a expiré ou n'a pas la permission pour cette route.
- Un `404` sur l'URL de la spécification signifie généralement un hôte ou un port incorrect, ou un préfixe `BASE_PATH` manquant.
- Une liste d'outils vide après un chargement réussi signifie généralement que le serveur d'outils n'a pas pu joindre l'hôte de l'API, et non que la spécification est incomplète. La spécification liste toutes les routes.

La référence interactive sur `/api/docs` utilise le même document source, donc ce qui y manque manque aussi dans la spécification servie.
