---
description: "Toutes les variables d'environnement de SnapOtter avec leurs valeurs par défaut. Configurez l'authentification, le stockage, les modèles d'IA, l'analytique et plus encore."
i18n_source_hash: f3ba5485485e
i18n_provenance: human
i18n_output_hash: 56b9cfcdcb4f
i18n_hash_version: 2
---

# Configuration {#configuration}

Toute la configuration se fait via des variables d'environnement. Chaque variable possède une valeur par défaut raisonnable, de sorte que SnapOtter fonctionne d'emblée sans qu'aucune d'elles ne soit définie.

## Variables d'environnement {#environment-variables}

### Serveur {#server}

| Variable | Par défaut | Description |
|---|---|---|
| `PORT` | `1349` | Port sur lequel le serveur écoute. |
| `HOST` | `0.0.0.0` | Adresse IP sur laquelle le serveur écoute. Sur un réseau bridge (le mode par défaut pour `docker run` et Compose), conservez `0.0.0.0` (ou `::`), sinon les ports publiés cessent de fonctionner. Sur une installation native ou dans un conteneur sur le réseau de l'hôte, `127.0.0.1` garde l'API hors du réseau ; placez un proxy inverse devant pour l'accès à distance. Le [mode intégré](#embedded-mode) ne fonctionne qu'avec `0.0.0.0`, `::` ou `127.0.0.1`, car sa vérification de démarrage appelle `127.0.0.1`. Avec toute autre adresse, `::1` compris, le conteneur n'est jamais considéré comme démarré, et un plantage ultérieur l'arrête au lieu de redémarrer le serveur. Tout ce qui n'est pas une adresse IP, `localhost` compris, arrête le serveur au démarrage. |
| `BASE_PATH` | (vide) | Chemin de déploiement public, par ex. `/snapotter`. Vide ou `/` sert à la racine du domaine. Appliqué à l'exécution ; aucune reconstruction de l'image n'est nécessaire. |
| `RATE_LIMIT_PER_MIN` | `1000` | Nombre maximal de requêtes par minute par IP. Mettez 0 pour désactiver la limitation de débit. |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | Nombre maximal de requêtes par minute par IP vers les points de terminaison de gestion des clés d'API (lister, créer, révoquer). Les clés utilisées pour les appels d'outils ne sont pas concernées. Mettez `0` pour aucune limite. |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | Nombre maximal de requêtes par lot par minute par IP vers `/api/v1/tools/{section}/{toolId}/batch`. Un lot contient de nombreux fichiers, il a donc son propre plafond. Mettez `0` pour aucune limite. |
| `CORS_ORIGIN` | (vide) | Origines autorisées pour le CORS, séparées par des virgules, ou vide pour la même origine uniquement. |
| `LOG_LEVEL` | `info` | Verbosité des journaux. L'une des valeurs : `fatal`, `error`, `warn`, `info`, `debug`, `trace`. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Quels pairs peuvent définir l'IP du client via `X-Forwarded-For`. La valeur par défaut ne croit qu'un pair d'un réseau privé : un reverse proxy sur un réseau Docker ou sur un LAN est donc digne de confiance, alors que l'en-tête falsifié d'un client public ne l'est pas. Ne mettez `true` que lorsqu'un proxy que vous contrôlez se trouve devant, sur une adresse publique. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Définissez `off` pour démarrer une nouvelle instance avec le paramètre « Analyses de produit anonymes » désactivé, de sorte qu'elle n'envoie rien dès son premier démarrage. La variable ne renseigne le paramètre que tant que personne n'en a choisi un. Une fois le paramètre enregistré, par un administrateur ou par cette variable, modifier la variable n'a plus aucun effet ; un administrateur peut toujours activer l'analytique dans Paramètres > Système > Confidentialité. |

### Authentification {#authentication}

Les booléens ci-dessous n'acceptent que `true` et `false`, sauf `AUTH_ENABLED`, qui accepte aussi `optional`, `sso`. Toute autre valeur, `1`, `yes` ou `on`, échoue à la validation et le serveur s'arrête avant de commencer à écouter.

| Variable | Par défaut | Description |
|---|---|---|
| `AUTH_ENABLED` | `true` | Exige une connexion. Mettez `false` pour fonctionner sans aucun compte. Le visiteur s'exécute alors avec le rôle anonyme configuré, admin par défaut ; réservez donc cette valeur à un réseau de confiance. Mettez `optional` pour garder l'application ouverte sans connexion tout en laissant une entrée de connexion dans la barre supérieure permettre à un administrateur d'entrer et de sortir. Associez-la à un `ANONYMOUS_ROLE` restreint, comme user, pour que les visiteurs anonymes ne puissent pas modifier les paramètres de l'instance.  Définissez `sso` pour désactiver la connexion locale par mot de passe et envoyer la page de connexion directement au fournisseur OIDC ou SAML configuré ; cela exige que `OIDC_ENABLED` ou `SAML_ENABLED` soit true, et la variable de secours limitée dans le temps ci-dessous est le seul moyen de revenir si le fournisseur tombe en panne. |
| `SSO_BREAK_GLASS_UNTIL` | (vide) | Fenêtre de récupération pour `AUTH_ENABLED=sso`. Définissez-la sur un horodatage ISO 8601 futur avec fuseau horaire, par exemple `2026-12-31T18:00:00Z`, pour que les comptes administrateur puissent se connecter avec un mot de passe local jusqu'à ce moment à `/login?local=1`. Les comptes non administrateur restent bloqués. La fenêtre expire d'elle-même, exige un redémarrage pour être modifiée et journalise un avertissement au démarrage et à chaque utilisation, de sorte qu'elle ne peut pas devenir un contournement permanent silencieux. Laissez-la vide une fois le fournisseur opérationnel. |
| `ANONYMOUS_ROLE` | `admin` | Rôle attribué à l'utilisateur anonyme synthétique lorsque l'authentification est désactivée. La valeur par défaut `admin` conserve l'accès complet à chaque requête, le comportement historique. Un rôle restreint comme `user` peut exécuter des outils, mais ne peut pas modifier les paramètres de l'instance ni gérer les utilisateurs. Une instance sans connexion est un utilisateur unique et partagé : la bibliothèque de fichiers partagée, les pipelines enregistrés, les planifications, les clés API, l'historique des tâches et l'annulation des tâches sont donc retenus. Les préférences restent une seule ligne partagée. Toute personne ayant besoin de pipelines enregistrés, de planifications, de clés API, de l'historique des tâches ou de l'annulation des tâches doit activer l'authentification. Le rôle doit exister et conserver `tools:use` et `files:own`, sinon les visiteurs ne peuvent rien exécuter. |
| `DEFAULT_USERNAME` | `admin` | Nom d'utilisateur du compte admin initial. Utilisé uniquement au premier lancement. |
| `DEFAULT_PASSWORD` | `admin` | Mot de passe du compte admin initial. Changez-le après la première connexion. |
| `MAX_USERS` | `0` (illimité) | Nombre maximal de comptes utilisateur enregistrés. Mettez 0 pour illimité. |
| `SESSION_DURATION_HOURS` | `168` | Durée de vie de la session de connexion en heures (par défaut 7 jours). |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | Mettez `true` pour ignorer l'invite de changement de mot de passe forcé à la première connexion. |
| `LOGIN_ATTEMPT_LIMIT` | `30` | Nombre maximal de requêtes de connexion par minute par IP. Les tentatives suivantes reçoivent un `429` jusqu'à la fin de la minute. Des échecs répétés pour un même nom d'utilisateur atteignent généralement `LOGIN_THROTTLE_MAX_FAILURES` en premier. Un admin peut le remplacer dans Paramètres > Système. Mettez `0` pour aucune limite. Une compilation depuis les sources démarre à 10. |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | Nombre de connexions par mot de passe échouées qu'un nom d'utilisateur peut avoir dans `LOGIN_THROTTLE_WINDOW_S` avant que les tentatives suivantes reçoivent un `429`, quelle que soit l'IP d'origine. Elles sont de nouveau acceptées à mesure que les échecs les plus anciens sortent de la fenêtre. Mettez 0 pour désactiver la limitation. |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | Durée de cette fenêtre, en secondes. Doit valoir au moins 1 ; le serveur refuse de démarrer avec 0. |

### Stockage {#storage}

| Variable | Par défaut | Description |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` ou `s3`. S3 et MinIO nécessitent une licence avec la fonctionnalité s3_storage, ainsi que les variables `S3_*` ci-dessous. |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | Chaîne de connexion PostgreSQL. C'est aussi la connexion sur laquelle chaque requête est servie. À partir de 2.3.0, définissez aussi `DATABASE_MIGRATION_URL` et celle-ci devient le rôle d'exécution à moindre privilège, qui ne détient que les droits DML sur les tables de l'application. La pile Compose la pointe vers son service `postgres` ; laissez-la non définie pour démarrer le PostgreSQL du conteneur ; `REDIS_URL` décide de Redis séparément. Pour vous connecter via un socket unix, indiquez le répertoire du socket dans `host`, comme dans `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`, et montez ce répertoire dans le conteneur. |
| `DATABASE_MIGRATION_URL` | (vide) | Connexion privilégiée, utilisée uniquement au démarrage pour exécuter les migrations et accorder le rôle d'exécution, puis fermée avant la première requête. Laissez-la vide et SnapOtter fonctionne en rôle unique, `DATABASE_URL` assurant les deux tâches. Voir [Rôles à moindre privilège](/fr/guide/database#least-privilege-roles). |
| `REDIS_URL` | `redis://localhost:6379` | Chaîne de connexion Redis (utilisée pour les files d'attente de tâches BullMQ). Compose la pointe vers son service `redis`. Pour un socket unix, utilisez `unix:///run/redis/redis.sock?db=5` (ajoutez `&password=...` si Redis en exige un) et montez le socket dans le conteneur. |
| `WORKSPACE_PATH` | `./tmp/workspace` | Répertoire des fichiers temporaires pendant le traitement. Nettoyé automatiquement. L'image définit `/tmp/workspace`. |
| `FILES_STORAGE_PATH` | `./data/files` | Répertoire des fichiers utilisateur persistants (images téléversées, résultats enregistrés). L'image définit `/data/files`. |
| `MAX_STORAGE_PER_USER_MB` | `5000` | Plafond en mégaoctets de ce que chaque utilisateur conserve dans la bibliothèque Fichiers. Un enregistrement qui le dépasserait est refusé, avec la quantité utilisée et la limite. Un quota défini sur l'utilisateur le remplace. Mettez 0 pour illimité. |

### Stockage d'objets S3 {#s3-object-storage}

Lues uniquement lorsque `STORAGE_MODE=s3`. S'il manque l'une des trois variables obligatoires, le démarrage échoue en indiquant le nom de celle que vous avez oubliée.

| Variable | Par défaut | Description |
|---|---|---|
| `S3_BUCKET` | (vide) | Bucket qui contient les téléversements et les sorties. Obligatoire. |
| `S3_ACCESS_KEY_ID` | (vide) | Clé d'accès. Obligatoire. Dans le conteneur, vous pouvez plutôt la monter, via `S3_ACCESS_KEY_ID_FILE`. |
| `S3_SECRET_ACCESS_KEY` | (vide) | Clé secrète. Obligatoire. Même convention de fichier : `S3_SECRET_ACCESS_KEY_FILE`. |
| `S3_REGION` | `us-east-1` | Région du bucket. |
| `S3_ENDPOINT` | (vide) | Point de terminaison personnalisé pour MinIO, R2, Backblaze et les autres stockages compatibles S3. Vide signifie AWS. |
| `S3_FORCE_PATH_STYLE` | `false` | Mettez `true` pour MinIO et tout autre service qui attend `endpoint/bucket/key` plutôt qu'un adressage par hôte virtuel. |
| `S3_PREFIX` | (vide) | Préfixe de clé, pour qu'un même bucket puisse héberger plusieurs instances. |

### Chiffrement au repos {#encryption-at-rest}

| Variable | Par défaut | Description |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (vide) | 64 caractères hexadécimaux (32 octets). Chiffre les paramètres sensibles stockés dans la base de données. Tout ce qui ne fait pas exactement 64 caractères hexadécimaux est rejeté au démarrage. |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (vide) | La clé que vous abandonnez lors d'une rotation, au même format. Définissez les deux pendant la rotation pour que les lignes existantes restent déchiffrables, puis retirez celle-ci. |

### Mode intégré {#embedded-mode}

Exécutez l'image sans `DATABASE_URL` et sans `REDIS_URL` et elle démarre ses propres PostgreSQL 17 et Redis à l'intérieur du conteneur, liés au loopback, avec toutes les données sur le volume `/data`. Chaque service suit sa propre variable : pointez `DATABASE_URL` vers un PostgreSQL géré et laissez `REDIS_URL` non définie pour ne garder que Redis dans le conteneur, ou l'inverse. C'est la forme dont a besoin une plateforme à volumes SMB, comme Azure Container Apps, où PostgreSQL ne peut pas y placer son répertoire de données mais Redis n'a pas cette limite ; le démarrage refuse un répertoire de données sur SMB/CIFS avec une erreur qui nomme `DATABASE_URL`. Cela restaure l'expérience `docker run` en une seule commande pour un démarrage rapide, un homelab et les mises à niveau depuis la version 1.x. C'est un chemin de commodité, pas un déploiement de production : pour la production, exécutez la pile Compose à 3 conteneurs avec PostgreSQL et Redis séparés. Le mode intégré nécessite d'exécuter le conteneur en tant que root et est incompatible avec les runtimes à UID arbitraire (OpenShift, Kubernetes `runAsNonRoot`) ; utilisez Compose dans ce cas.

| Variable | Par défaut | Description |
|---|---|---|
| `EMBEDDED` | `auto` | Démarre la base de données du conteneur dont l'URL n'est pas définie : sans aucune des deux, les deux démarrent, et avec une seule définie, l'autre service reste ici. Mettez `0` pour le désactiver (l'application échoue alors immédiatement si aucun `DATABASE_URL`/`REDIS_URL` externe n'est défini, plutôt que de démarrer silencieusement une base de données dans le conteneur). |
| `REDIS_MAXMEMORY` | `512mb` | Plafond mémoire du Redis intégré (mode intégré uniquement). Abaissez-le sur les hôtes à mémoire limitée tels qu'un Raspberry Pi. |
| `EMBEDDED_PG_PORT` | `5432` | Port de bouclage du PostgreSQL intégré (mode intégré uniquement). Ne le modifiez que si le conteneur partage un réseau où le port 5432 est déjà pris, par exemple avec `--network host`. Il doit être différent de `EMBEDDED_REDIS_PORT` et supérieur à 1023, car PostgreSQL s'exécute sous un utilisateur non privilégié qui ne peut pas se lier à un port privilégié sur le réseau de l'hôte. |
| `EMBEDDED_REDIS_PORT` | `6379` | Idem, pour le Redis intégré, qui s'exécute lui aussi sous un utilisateur non privilégié. |
| `EMBEDDED_DB_PASSWORDS` | (vide) | Définissez `1` pour générer, au prochain démarrage, des mots de passe aléatoires pour les rôles du PostgreSQL intégré et pour Redis, conservés dans `/data/.embedded-db-secrets`. Les connexions TCP en ont ensuite besoin. Sur un volume créé pour la première fois par la version 2.3.0 ou ultérieure, le superutilisateur PostgreSQL ne peut pas du tout se connecter via TCP ; sur un volume plus ancien, le propriétaire de la base de données est le superutilisateur, et c'est son mot de passe qui le protège. Utilisez-la dès que d'autres programmes partagent le réseau du conteneur, par exemple avec `--network host`. Elle reste active pour ce volume : les mots de passe sont utilisés à chaque démarrage même si vous supprimez cette variable, et supprimer `/data/.embedded-db-secrets` ne vous apporte que de nouveaux mots de passe, ou un démarrage qui échoue si la variable n'est pas définie. Si le conteneur ne démarre pas parce que l'un de ces fichiers est endommagé, supprimez ce fichier avec `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` puis redémarrez le conteneur ; le démarrage suivant en crée un nouveau. La variable accepte `1`, `0` ou une valeur vide, et toute autre valeur interrompt le démarrage. |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | Nombre de secondes pendant lesquelles le démarrage attend que le Redis intégré réponde à `PING` avant d'abandonner. En cas de dépassement, le conteneur s'arrête et consigne la raison, au lieu de rester bloqué. Secondes entières de 1 à 999999 ; il n'existe pas de valeur illimitée, car attendre indéfiniment est précisément la défaillance que cette limite vise à éviter. Augmentez-la uniquement si un hôte lent la déclenche. |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | Idem, pour le PostgreSQL intégré. Le compte à rebours démarre après la fin de `initdb` au premier démarrage, il couvre donc le démarrage du serveur et la reprise après incident, et non la création initiale de la base de données. |

Mise à niveau depuis la version 1.x : placez votre ancien `snapotter.db` à `/data/snapotter.db` dans le volume et le mode intégré l'importe dans le PostgreSQL intégré au premier démarrage. L'import s'exécute une fois ; les démarrages suivants l'ignorent.

Note sur la télémétrie : le mode intégré hérite de la valeur d'analytique par défaut de l'image comme toute autre configuration. L'image publiée est livrée avec l'analytique activée ; pour la désactiver, compilez avec `--build-arg SNAPOTTER_ANALYTICS=off`, définissez `SNAPOTTER_ANALYTICS_DEFAULT=off` avant le premier démarrage, ou utilisez la désactivation admin intégrée à l'application.

### Limites de traitement {#processing-limits}

| Variable | Par défaut | Description |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (illimité) | Taille maximale de fichier par téléversement en mégaoctets. Mettez 0 pour illimité. L'image publiée est livrée avec `0` ; une compilation depuis les sources démarre à 100. |
| `MAX_BATCH_SIZE` | `0` (illimité) | Nombre maximal de fichiers dans une seule requête par lots. Mettez 0 pour illimité. L'image publiée est livrée avec `0` ; une compilation depuis les sources démarre à 100. |
| `MAX_URLS_PER_REQUEST` | `50` | Nombre maximal d'URL qu'une requête d'import par URL (`/api/v1/fetch-urls`) peut récupérer. Une requête qui le dépasse reçoit un `400` qui indique la limite. Mettez 0 pour illimité. |
| `AUDIT_LOG_MAX_LIMIT` | `100` | La plus grande page acceptée par `GET /api/v1/audit-log`. Une requête qui la dépasse reçoit un `400` qui nomme la limite. Augmentez-la pour un export en masse, ou mettez-la à 0 pour aucune limite. |
| `CONCURRENT_JOBS` | `0` (auto) | Nombre de tâches par lots exécutées en parallèle. Mettez 0 pour détecter automatiquement selon les cœurs CPU disponibles. |
| `MAX_MEGAPIXELS` | `0` (aucune limite de l'application) | Résolution d'image maximale autorisée en mégapixels. Mettez 0 pour supprimer la limite propre à SnapOtter. Le décodeur d'images refuse toujours tout ce qui dépasse environ 268 MP (16383 x 16383 pixels) : une valeur supérieure à 268 n'a donc aucun effet supplémentaire. |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | Image la plus grande, en pixels, que l'OCR d'images accepte. Un envoi plus grand reçoit un `400` avant la mise en file du travail, et l'erreur indique la limite et les dimensions de l'image. Mettez 0 pour supprimer la limite propre à l'OCR ; le décodeur d'images refuse toujours tout ce qui dépasse environ 268 MP. |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Image ou masque le plus grand, en pixels, qu'Object Eraser accepte pour l'inpainting. Un envoi plus grand reçoit un `400` avec `IMAGE_TOO_LARGE` avant la mise en file du travail, et un travail en file au-delà de la limite est refusé par le worker. Mettez 0 pour supprimer la limite propre à l'inpainting ; le décodeur d'images refuse toujours tout ce qui dépasse environ 268 MP. |
| `MAX_OCR_PDF_PAGES` | `50` | Nombre maximal de pages qu'une demande d'OCR de PDF peut sélectionner. Une sélection plus grande reçoit un `400` qui nomme la limite. Définissez-le sur 0 pour ne pas avoir de limite de pages ; le plafond d'octets de sortie et la limite de temps du travail s'appliquent toujours. |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Nombre maximal de pages que l'éditeur de PDF ouvre ou enregistre. Un document plus grand reçoit un `413`. Définissez-le sur 0 pour ne pas avoir de limite de pages. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Nombre maximal d'objets de modification (zones de texte, annotations, caviardages, etc.) qu'un enregistrement de l'éditeur de PDF peut contenir. Définissez-le sur 0 pour aucune limite. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Plus gros fichier, en Mo, que vous pouvez ajouter à une session de l'éditeur de PDF : une image, un PDF à insérer ou une pièce jointe. Les certificats de signature sont toujours plafonnés à 100 Ko. Définissez-le sur 0 pour aucune limite. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Plus gros document d'édition, en Mo, qu'un enregistrement de l'éditeur de PDF peut envoyer. Un document plus grand reçoit un `413`. Au moins 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Nombre maximal de sessions de l'éditeur de PDF qu'un utilisateur peut garder ouvertes en même temps. En ouvrir une autre renvoie un `429` tant qu'une session n'est pas fermée ou n'a pas expiré. Sans authentification, le plafond s'applique à tout le monde ensemble. Définissez-le sur 0 pour aucune limite. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Nombre maximal de fichiers (images, PDF, pièces jointes, certificats) qu'une session de l'éditeur de PDF peut contenir. Définissez-le sur 0 pour aucune limite. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | Durée pendant laquelle une session inactive de l'éditeur de PDF conserve sa copie téléversée et les fichiers ajoutés. Chaque action dans l'éditeur la prolonge. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Répertoires, séparés par des deux-points, où l'éditeur de PDF cherche ses polices Noto. Une police qui n'est pas installée est remplacée par la police standard la plus proche, et l'éditeur vous en avertit. |
| `MAX_CPU_UPSCALE_MP` | `4` | Plus grande entrée, en mégapixels, que l'agrandissement par IA accepte sur un hôte sans GPU. La sortie agrandie est également plafonnée à 16 fois cette valeur (64 MP par défaut), si bien qu'un facteur d'échelle élevé abaisse encore la limite d'entrée. Une image plus grande est réduite pour tenir avant l'agrandissement ; si le résultat n'était alors pas plus grand que l'original, la requête est refusée. Lanczos ignore la limite d'entrée mais pas le plafond de sortie. Mettez 0 pour aucune limite, ce qui demande beaucoup de RAM : RealESRGAN construit toujours en interne un tampon 4x. |
| `MAX_WORKSPACE_SIZE_GB` | `0` (illimité) | Plafond en Go de la taille cumulée des téléversements et des résultats stockés dans l'espace de travail. Une fois dépassé, les téléversements et les requêtes d'outils reçoivent un 503 jusqu'à l'expiration des fichiers après `FILE_MAX_AGE_HOURS`. Mettez 0 pour illimité ; le stockage local refuse toujours les écritures avec un 503 lorsqu'il reste moins de 0,5 Go libre sur le disque. L'image publiée est livrée avec `0` ; une compilation depuis les sources démarre à 10. |
| `MAX_WORKER_THREADS` | `0` (auto) | Nombre maximal de threads de travail pour le traitement d'images. Mettez 0 pour détecter automatiquement selon les cœurs CPU disponibles. |
| `PROCESSING_TIMEOUT_S` | `0` (aucune limite) | Délai d'expiration de chaque appel au sidecar Python qui exécute les outils d'IA, en secondes. Définissez 0 pour aucune limite. Il ne plafonne pas les tâches d'image, de PDF ou de média ; ce sont `JOB_TIMEOUT_FAST_S` et `JOB_TIMEOUT_LONG_S` qui s'en chargent. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Nombre de secondes pendant lesquelles le sidecar d'IA Python et le runtime d'OCR précis restent inactifs avant de s'arrêter et de libérer leur mémoire (environ 1,3 GB et 0,7 GB une fois chauds). Le processus Python des outils de documents utilise la même fenêtre. Chacun redémarre à la requête suivante, de sorte que le premier appel après un arrêt pour inactivité subit le coût de démarrage des bibliothèques, quelques secondes. Définissez 0 pour les garder en fonctionnement. La valeur par défaut correspond à `AI_SESSION_IDLE_TIMEOUT`, afin que les modèles chargés ne soient pas abandonnés plus tôt que ne l'indique ce paramètre. Si vous augmentez `AI_SESSION_IDLE_TIMEOUT`, augmentez celle-ci d'autant. |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (auto) | Secondes pendant lesquelles un modèle d'IA chargé reste en cache dans le sidecar après sa dernière utilisation. En auto, c'est 600. Lu par le sidecar Python, qui abandonne aussi tous les modèles en cache lorsqu'il s'arrête après `AI_SIDECAR_IDLE_TIMEOUT`. |
| `AI_SESSION_CACHE_BYTES` | `0` (auto) | Budget mémoire pour les modèles d'IA en cache, en octets. En auto, c'est 40 % de la mémoire du GPU, et aucun cache du tout sur un hôte CPU uniquement. Définissez-le sur un hôte CPU pour mettre les modèles en cache en RAM ; mettez 1 pour désactiver le cache sur un hôte GPU. Lu par le sidecar Python. |
| `MAX_AI_JOBS_PER_USER` | `5` | Nombre de tâches d'IA à fichier unique qu'un utilisateur peut avoir en file d'attente ou en cours à la fois. Les suivantes reçoivent un `429` jusqu'à la fin de l'une d'elles. Le pool d'IA exécute une tâche à la fois, ce qui évite qu'un utilisateur l'accapare. Les exécutions d'IA par lots et en pipeline ne comptent pas. Mettez 0 pour illimité. |
| `JOB_TIMEOUT_FAST_S` | `120` | Délai maximal d'une tâche dans les pools rapides (outils d'image et de document), en secondes. Une tâche qui dure plus longtemps échoue avec une erreur de délai d'expiration. Définissez 0 pour aucune limite. |
| `JOB_TIMEOUT_LONG_S` | `7200` | Délai maximal d'une tâche dans les pools longs (outils d'IA et de média, ainsi que tout outil marqué comme long), en secondes. Définissez 0 pour aucune limite. L'OCR de PDF en modes Balanced et Best prolonge son propre délai selon le nombre de pages (2 et 5 minutes par page), jusqu'à 6 heures, si bien qu'un PDF volumineux ne nécessite pas d'augmenter cette valeur. |
| `SYNC_WAIT_MS` | `8000` | Durée pendant laquelle une requête d'outil attend sa tâche avant que l'API cesse d'attendre et renvoie `202` avec un identifiant de tâche à suivre via SSE, en millisecondes. Cela n'arrête pas la tâche. Définissez 0 pour attendre la tâche aussi longtemps qu'elle dure. |
| `MAX_PIPELINE_STEPS` | `20` | Nombre maximal d'étapes dans un pipeline. Mettez 0 pour aucune limite. |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | Plus grande sortie qu'une étape de pipeline peut demander, en largeur fois hauteur en pixels (la valeur par défaut correspond à 8192 x 8192). Une étape dont les paramètres en demandent davantage est rejetée avant l'exécution du pipeline. Mettez 0 pour aucune limite. |
| `MAX_CANVAS_PIXELS` | `0` (aucune limite) | Taille de canevas maximale en pixels pour les images de sortie. Mettez 0 pour aucune limite. |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Plus grande sortie que l'outil Resize peut produire, en largeur fois hauteur en pixels (la valeur par défaut correspond à 8192 x 8192). Une sortie plus grande reçoit un `400` qui nomme la limite. Mettez 0 pour aucune limite de pixels ; le plafond de 16383 par côté s'applique toujours, donc 0 plafonne vers 268 MP. Une exécution de pipeline vérifie aussi `MAX_PIPELINE_STEP_PIXELS`, augmentez donc les deux quand une étape en demande davantage. |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | Largeur fois hauteur maximale, en pixels, que le redimensionnement adapté au contenu accepte en entrée ou en sortie (25 MP par défaut). Une entrée ou une cible plus grande reçoit un `400` qui nomme la limite configurée. La découpe de coutures coûte bien plus cher qu'un redimensionnement simple, cette valeur est donc inférieure à `MAX_RESIZE_OUTPUT_PIXELS`. Mettez 0 pour aucune limite de pixels ; le plafond de 16383 par côté et la limite d'agrandissement de 2x restent applicables. |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | Secondes ajoutées au délai d'expiration du redimensionnement adapté au contenu pour chaque mégapixel source, avec un plancher de 120 s. Le message d'expiration indique les mégapixels de l'image, le budget obtenu et ce réglage. Mettez 0 pour aucun délai par image ; l'échéance des tâches longues (`JOB_TIMEOUT_LONG_S`) s'applique toujours. |
| `MAX_SVG_SIZE_MB` | `50` | Plus grand SVG accepté avant l'assainissement, en mégaoctets. Ici, `0` se comporte différemment des lignes voisines. Il supprime entièrement le plafond de taille appliqué avant l'analyse au lieu de le relever, laissez donc cette valeur définie. |
| `MAX_LOGO_SIZE_KB` | `2048` | Plus grande image de filigrane acceptée par Watermark Image, en kilooctets. Un fichier plus gros reçoit un `400` qui indique sa taille et la limite. Mettez 0 pour ne pas avoir de limite. |
| `MAX_SPLIT_GRID` | `100` | Nombre maximal de colonnes ou de lignes accepté par Image Split sur chaque axe. Une grille plus grande reçoit un `400` qui indique la limite. Une requête reste plafonnée à 400 tuiles quelle que soit cette valeur. Mettez 0 pour ne pas limiter les axes. |
| `MAX_PDF_PAGES` | `0` (illimité) | Nombre maximal de pages PDF pour la conversion PDF-vers-image. Mettez 0 pour illimité. |
| `MAX_VIDEO_DURATION_S` | `0` (illimité) | Vidéo la plus longue acceptée par les outils vidéo, en secondes. Les fichiers plus longs sont rejetés avant le traitement, avec la durée et la limite dans l'erreur. Mettez 0 pour illimité. |
| `MAX_AUDIO_DURATION_S` | `0` (illimité) | Idem, pour les outils audio. |
| `STEM_MAX_DURATION_S` | `1200` | Durée maximale d'un morceau accepté par la séparation en stems, en secondes (20 minutes par défaut). Demucs garde le morceau entier en mémoire plusieurs fois, donc la consommation de mémoire augmente avec la durée. Un morceau plus long reçoit un `400` qui indique la limite. Mettez 0 pour ne pas limiter, et vérifiez que le conteneur a assez de mémoire. |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (illimité) | Débit global le plus élevé accepté par les outils vidéo, en kilobits par seconde. Mettez 0 pour illimité. |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | Clip le plus long accepté par Inverser une vidéo, en secondes. Le filtre d'inversion met l'intégralité du clip en mémoire tampon avant d'écrire les images, donc un envoi long coûte bien plus de mémoire que sa taille. Un clip plus long reçoit un `400` qui indique sa durée et la limite configurée. Mettez 0 pour aucune limite propre à l'inversion ; `MAX_VIDEO_DURATION_S` et l'échéance du job s'appliquent toujours. |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Durée maximale d’un clip accepté par « Agrandir une vidéo », en secondes. Chaque image passe par l’agrandisseur IA, donc le coût augmente avec la durée du clip. Un clip plus long reçoit un `400` qui indique sa durée et la limite. Avec 0, aucune limite ; `MAX_VIDEO_DURATION_S` et le délai de la tâche s’appliquent toujours. |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Nombre maximal d’images que « Agrandir une vidéo » accepte dans un clip, compté après le décodage. Les images restent sur le disque sous forme de fichiers PNG pendant la tâche. Avec 0, aucune limite. |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Plus grande image de sortie que « Agrandir une vidéo » produit, en largeur fois hauteur (la valeur par défaut correspond à environ 4K). Un facteur qui la dépasserait reçoit un `400`. Avec 0, aucune limite. |
| `PREVIEW_TIMEOUT_S` | `300` | Délai maximal pour encoder un clip d'aperçu dans le navigateur d'un fichier vidéo ou audio, en secondes. Les aperçus de documents utilisent plutôt `LIBREOFFICE_TIMEOUT_S`. Mettez 0 pour aucune limite. |
| `LIBREOFFICE_TIMEOUT_S` | `120` | Délai maximal pour une conversion LibreOffice (Word, Excel et PowerPoint vers PDF, les convertisseurs de documents et les aperçus de documents), en secondes. Mettez `0` pour aucune limite. |
| `GS_TIMEOUT_S` | `120` | Délai maximal pour une passe Ghostscript lors de la conversion de PDF dans Grayscale PDF, PDF/A Convert et Compress PDF, en secondes. Mettez `0` pour aucune limite. Le délai de la tâche s'applique aussi (`JOB_TIMEOUT_FAST_S` pour Grayscale PDF et PDF/A Convert). |
| `GIF_BG_MAX_FRAMES` | `150` | Nombre maximal d'images que Supprimer l'arrière-plan d'un GIF accepte dans une animation. Les animations plus longues reçoivent un `400` qui indique le nombre d'images. Mettez 0 pour aucune limite d'images ; un budget de pixels distinct s'applique toujours. |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (désactivé) | Plafond d'espace d'adressage, en mégaoctets, pour chacun de ces processus auxiliaires : ffmpeg, ffprobe, Ghostscript, qpdf, LibreOffice, pandoc et pdfcpu dans les moteurs média et document, ainsi que, pour les images, exiftool, les décodeurs et encodeurs HEIF, JPEG XL et JPEG 2000, le décodeur RAW et le décodeur de repli ffmpeg. ImageMagick n'est pas plafonné, car il possède ses propres limites de mémoire, pas plus que le sidecar d'IA. Un processus qui dépasse le plafond est tué au lieu d'entraîner tout le conteneur vers le tueur de mémoire insuffisante. Il plafonne la mémoire virtuelle, pas la mémoire résidente : réglez-le donc bien au-dessus de ce qu'un processus utilise réellement. L'encodeur JPEG XL est le plus gourmand : une image de 24 MP a demandé environ 1,8 Go et a échoué à 1 Go, et augmenter le nombre de threads ou de CPU n'y change pas grand-chose. Tant que le plafond est défini, l'encodeur HEIF est limité à deux threads de travail, ce qui ramène un encodage de 24 MP à environ 0,8 Go au prix d'un encodage plus lent. Commencez à `2048` et ne l'abaissez qu'après avoir testé vos plus gros fichiers. Mettez 0 pour le désactiver et vous appuyer sur la limite de mémoire du conteneur. |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | Taille maximale du champ `settings` qu'une requête d'outil peut transporter, en kilo-octets, comptée en octets UTF-8. Les requêtes au-delà de la limite reçoivent une `400`. Définissez 0 pour aucune limite. Les paramètres réels des outils sont bien inférieurs à 64 KB, n'augmentez donc cette valeur que si un client envoie des paramètres inhabituellement volumineux. |
| `MAX_SUBTITLE_SIZE_MB` | `1` | Plus gros fichier de sous-titres (`.srt`, `.vtt`, `.ass`) accepté par Incruster des sous-titres et Intégrer des sous-titres, en mégaoctets. Les fichiers plus gros reçoivent un `400` qui indique la taille du fichier et la limite. Mettez 0 pour aucune limite. Un fichier de sous-titres de long métrage reste en général bien en dessous de 1 Mo. |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | Plus grosse entrée acceptée par YAML vers JSON, JSON vers YAML et XML vers CSV, en mégaoctets. Les fichiers plus gros reçoivent un `400` qui indique la limite configurée. Mettez 0 pour aucune limite propre à la conversion ; la limite de téléversement commune (`MAX_UPLOAD_SIZE_MB`) s'applique toujours. |
| `MAX_CHART_DATA_POINTS` | `100` | Nombre maximal de points de données que Chart Maker trace à partir d'une entrée CSV ou JSON. Une entrée plus grosse reçoit un `400` qui indique la limite configurée. Mettez 0 pour aucune limite ; le SVG grandit avec le nombre de points, ne l'augmentez donc que dans la mesure où votre serveur peut produire le PNG. |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Valeur la plus longue que Modifier les métadonnées écrit dans une seule balise (artiste, description, mots-clés, etc.), en caractères. Les valeurs plus longues reçoivent un `400` qui indique la balise et la limite. Mettez 0 pour aucune limite. Augmentez-la si vous stockez de longues légendes ou descriptions. La valeur d'une balise doit aussi tenir dans `MAX_SETTINGS_PAYLOAD_KB` et dans la limite par argument du système d'exploitation (128 Ko sous Linux). |

### Outils d'IA {#ai-tools}

Ces variables sont lues par le sidecar Python. Définissez-les dans l'environnement du conteneur (ou dans `.env` pour les fichiers Compose publiés), puis redémarrez.

| Variable | Par défaut | Description |
|---|---|---|
| `SNAPOTTER_GPU` | (vide) | Définissez-la sur `0`, `false` ou `no` pour garder tous les outils d'IA sur le CPU même quand un GPU est présent. Toute autre valeur, ou une valeur vide, laisse SnapOtter utiliser le GPU qu'il détecte. Utilisez-la quand un petit GPU manque de mémoire en cours de traitement, ou quand un problème de pilote fait échouer les exécutions sur GPU. Elle compte surtout pour les installations natives et LXC, qui utilisent désormais le GPU quand la roue pip cuDNN est présente. Les exécutions sur CPU sont plus lentes, et `MAX_CPU_UPSCALE_MP` s'applique à l'agrandissement. |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | Dossier contenant le modèle d'inpainting Stable Diffusion 1.5 (format diffusers) que l'Effaceur d'objets utilise dans son mode haute qualité. Le bundle de fonctionnalités `inpaint-hq` l'y place, donc ne la changez que si vous gardez le modèle ailleurs. `MODELS_PATH` est défini par SnapOtter sur `ai/models` dans le répertoire de données. |
| `SD15_INPAINT_STEPS` | `28` | Étapes de débruitage par effacement. Plus d'étapes peuvent ajouter du détail et prennent proportionnellement plus de temps. |
| `SD15_INPAINT_STRENGTH` | `0.95` | Dans quelle mesure le modèle peut repeindre la zone masquée, de 0 à 1. Les valeurs basses conservent davantage de pixels d'origine (la zone est d'abord remplie à partir de son environnement, puis légèrement affinée). Les valeurs hautes laissent le modèle repeindre plus librement, et `1` ignore l'environnement et peint à partir du bruit, ce qui risque davantage d'inventer un nouvel objet. |
| `SD15_INPAINT_GUIDANCE` | `7.0` | Degré auquel le modèle suit les prompts. Les valeurs élevées les suivent plus littéralement ; les valeurs très élevées peuvent paraître dures. |
| `SD15_INPAINT_PROMPT` | (vide) | Texte décrivant ce qu'il faut peindre dans la zone effacée. Vide donne les meilleurs résultats pour une suppression, car le modèle prolonge alors l'environnement. |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | Texte décrivant ce qu'il faut tenir hors de la zone effacée. La valeur par défaut évite qu'un nouvel objet soit peint dans le trou. |
| `SD15_INPAINT_SEED` | `0` | Graine aléatoire. Une graine fixe fait effacer de la même façon la même image avec le même masque à chaque fois. Changez-la pour obtenir un autre résultat. |
| `AI_PRELOAD_BUNDLES` | (vide) | Installe ces groupes de fonctionnalités IA au démarrage, sans connexion administrateur. Définissez `all` ou une liste d'identifiants séparés par des virgules issue du [tableau des groupes](/fr/api/ai#feature-bundles). Un identifiant inconnu bloque le démarrage, et un groupe déjà installé est ignoré au démarrage suivant. Pour une installation ponctuelle sur un serveur en marche, exécutez `snapotter-features preload --bundles all` dans le conteneur. |

### Worker IA distant {#remote-ai-worker}

Un petit serveur, comme un NAS ou un mini-PC, peut confier l'inférence IA à une machine séparée équipée d'un GPU. Cette machine exécute l'image SnapOtter en tant que worker IA : elle sert les outils d'IA via HTTP et garde les modèles chargés en mémoire entre les requêtes. Elle n'exécute ni interface web, ni Postgres, ni Redis. Les fichiers ne quittent votre serveur SnapOtter que pendant la durée d'une tâche et sont supprimés sur le worker avant que le résultat soit renvoyé. Les outils de documents s'exécutent toujours sur le serveur SnapOtter lui-même. L'OCR précis s'exécute aussi sur le worker lorsque celui-ci dispose de son propre runtime OCR précis, installé pour la même version de SnapOtter.

Définissez ces variables sur le serveur SnapOtter qui envoie les tâches au worker :

| Variable | Par défaut | Description |
|---|---|---|
| `AI_REMOTE_URL` | (vide) | Adresse du worker IA, par exemple `http://gpu-box.lan:13590`. Vide exécute chaque outil d'IA sur ce serveur. Seules les URL http et https sans identifiants, chaîne de requête ni fragment sont acceptées. Les outils d'IA dont les bundles sont installés sur le worker apparaissent comme installés ici, il n'est donc pas nécessaire d'installer aussi les bundles sur ce serveur. |
| `AI_REMOTE_TOKEN` | (vide) | Secret partagé envoyé au worker avec chaque requête. Obligatoire lorsque `AI_REMOTE_URL` pointe vers autre chose que l'adresse de loopback. Utilisez la même valeur que sur le worker, par exemple issue de `openssl rand -hex 32`. Également accepté sous la forme `AI_REMOTE_TOKEN_FILE` pour les secrets Docker et Kubernetes. |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | Durée d'attente, en millisecondes, pour que le worker accepte une connexion avant d'y renoncer pour cette tâche. La valeur par défaut laisse le temps à un worker de sortir de veille via Wake-on-LAN. |
| `AI_REMOTE_FALLBACK` | `local` | Ce qui se passe quand le worker ne répond pas à temps. `local` exécute la tâche sur ce serveur si son bundle y est installé. `none` fait échouer la tâche avec une erreur 503. Avec l'un ou l'autre réglage, une tâche dont le bundle n'est installé que sur le worker échoue tant que le worker est injoignable. |

Définissez ces variables sur le worker :

| Variable | Par défaut | Description |
|---|---|---|
| `SNAPOTTER_ROLE` | (vide) | Définissez `ai-worker` pour démarrer le conteneur en tant que worker IA au lieu de l'application SnapOtter. Le worker ignore la configuration de la base de données, applique toujours `PUID` et `PGID`, prépare l'environnement IA, puis démarre le serveur du worker. Toute autre valeur arrête le conteneur avec une erreur. |
| `AI_REMOTE_TOKEN` | (vide) | Le même secret partagé que sur le serveur SnapOtter. Le worker refuse de démarrer sans lui, car il écoute sur toutes les interfaces réseau. |
| `AI_REMOTE_PORT` | `13590` | Port sur lequel le worker écoute. |
| `AI_REMOTE_HOST` | `0.0.0.0` | Adresse sur laquelle le worker écoute dans le conteneur. Définissez `127.0.0.1` pour n'accepter que les connexions de la même machine, ce qui lève aussi l'obligation du jeton. |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | Taille maximale, en octets, d'une requête acceptée par le worker, fichiers d'entrée compris. Les requêtes plus grandes reçoivent une erreur 413. |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | Nombre de requêtes Accurate OCR autorisées à attendre derrière celle en cours sur le worker. Au-delà, le worker répond `503` avant de stocker l'envoi et le serveur bascule sur son propre runtime quand `AI_REMOTE_FALLBACK` l'autorise. Mettez 0 pour ne pas limiter la file. |
| `AI_PRELOAD_BUNDLES` | (vide) | Installe ces bundles de fonctionnalités IA sur le worker avant qu'il n'accepte des requêtes, sans base de données ni connexion administrateur. Indiquez `all` ou une liste d'identifiants séparés par des virgules, tirés du [tableau des bundles](/fr/api/ai#feature-bundles). Les bundles déjà installés sont ignorés. Le worker ignore `ocr`, car le runtime OCR précis a son propre programme d'installation, que ce réglage ne lance pas. |

Pour démarrer un worker sur une machine équipée d'un GPU NVIDIA, téléchargez `docker/docker-compose-ai-worker.yml` depuis la version que vous utilisez, placez `AI_REMOTE_TOKEN` et `AI_PRELOAD_BUNDLES` dans un fichier `.env` à côté, puis démarrez-le avec `docker compose -f docker-compose-ai-worker.yml up -d`. Définissez ensuite `AI_REMOTE_URL` et le même `AI_REMOTE_TOKEN` sur votre serveur SnapOtter et redémarrez-le. Le worker répond à `GET /livez` sans jeton, ce qu'utilise son contrôle de santé.

**OCR précis sur un worker.** `AI_PRELOAD_BUNDLES` du worker ignore `ocr`, car le paquet précis a son propre programme d'installation signé. Installez-le une fois avec l'image SnapOtter de la même version que le worker, sur le volume de données du worker, worker arrêté :

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

Le conteneur ponctuel exécute l'application normale avec ses bases de données intégrées pendant que l'installateur travaille, et le paquet reste dans le volume de données partagé. Redémarrez le worker une fois l'installation terminée ; `/v1/capabilities` indique alors `ocrRuntime.available: true`. Le runtime est lié à la version de SnapOtter, répétez donc cette étape après avoir mis à jour le worker.

Le worker parle en HTTP non chiffré. Gardez-le sur un réseau de confiance ou un VPN, ou placez devant lui un reverse proxy avec TLS, et ne publiez jamais son port sur Internet.

**Wake-on-LAN.** Un worker qui se met en veille entre les tâches peut être réveillé par la première requête. Activez Wake-on-LAN dans le firmware et le système d'exploitation du worker, et faites envoyer le paquet magique par votre routeur ou un petit utilitaire lorsque du trafic arrive pour l'adresse du worker. SnapOtter attend jusqu'à `AI_REMOTE_CONNECT_TIMEOUT_MS` que le worker réponde. Augmentez cette valeur si votre machine met plus de temps à se réveiller, et laissez `AI_REMOTE_FALLBACK` sur `local` si les tâches doivent continuer à s'exécuter lorsque le worker est en veille ou éteint.

### Moteurs {#engines}

SnapOtter recherche chaque binaire de traitement sur `$PATH` à l'intérieur du conteneur ; ces variables restent donc vides, sauf si vous montez votre propre compilation.

| Variable | Par défaut | Description |
|---|---|---|
| `FFMPEG_PATH` | (vide) | Chemin vers le binaire `ffmpeg` utilisé par les outils vidéo et audio. |
| `FFPROBE_PATH` | (vide) | Chemin vers `ffprobe`, qui lit les fichiers multimédias avant leur traitement. Pointez-le vers la même compilation que `FFMPEG_PATH`. |
| `QPDF_PATH` | (vide) | Chemin vers `qpdf`, utilisé par les outils PDF et pour vérifier les PDF téléversés. |
| `SOFFICE_PATH` | (vide) | Chemin vers `soffice` de LibreOffice, utilisé pour les conversions de documents bureautiques. |
| `PDFCPU_PATH` | (vide) | Chemin vers `pdfcpu`, utilisé par certains outils PDF. |
| `GS_PATH` | (vide) | Chemin vers `gs` de Ghostscript, utilisé par les outils PDF et l'OCR de PDF. |
| `PANDOC_PATH` | (vide) | Chemin vers `pandoc`, utilisé pour les conversions de documents. |
| `TESSERACT_PATH` | (vide) | Chemin vers `tesseract`, utilisé par les outils OCR et l'OCR de PDF. |
| `CAIRE_PATH` | (vide) | Chemin vers `caire`, utilisé pour le redimensionnement basé sur le contenu. |
| `SNAPOTTER_FONT_FILE` | (vide) | Fichier de police pour le texte dessiné sur la vidéo (incrustation de sous-titres, filigrane vidéo). Vide utilise la première police trouvée par l'image. |
| `SNAPOTTER_FONT_FAMILY` | (vide) | Nom de famille de `SNAPOTTER_FONT_FILE`. Vide signifie `Sans`. |
| `SNAPOTTER_HW_ACCEL` | (vide) | Famille d'encodeur vidéo matériel, `nvenc` ou `vaapi`. Si vide, l'encodage se fait en logiciel. |

`SNAPOTTER_HW_ACCEL` nécessite un ffmpeg compilé avec cette famille d'encodeurs, et le ffmpeg fourni dans l'image n'embarque aucun de ces encodeurs. Avec le binaire de l'image, le réglage revient à l'encodage logiciel et l'indique dans le journal de démarrage. Pour l'utiliser, montez votre propre compilation de ffmpeg, pointez `FFMPEG_PATH` et `FFPROBE_PATH` dessus et donnez au conteneur l'accès au périphérique GPU. Pour `nvenc`, définissez aussi `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video` : l'image ne demande que `compute,utility`, et sans `video` l'environnement d'exécution NVIDIA ne monte pas la bibliothèque d'encodage, si bien que l'encodeur est listé mais que chaque encodage échoue. Une substitution de chemin qui n'existe pas ou qui n'est pas exécutable est également signalée dans le journal de démarrage, et chaque tâche qui a besoin de ce binaire échoue jusqu'à ce que vous corrigiez le chemin ou que vous le désactiviez.

Les fichiers Compose publiés les transmettent toutes depuis `.env`, il suffit donc de les y définir.

### Nettoyage {#cleanup}

| Variable | Par défaut | Description |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | Durée de conservation des résultats de traitement non enregistrés (téléversements bruts et sorties d'outils) avant suppression automatique. Les fichiers que vous enregistrez explicitement dans la bibliothèque Fichiers ne sont pas affectés et persistent jusqu'à ce que vous les supprimiez. |
| `CLEANUP_INTERVAL_MINUTES` | `60` | Fréquence d'exécution de la tâche de nettoyage. |
| `JOBS_RETENTION_DAYS` | `30` | Nombre de jours pendant lesquels l'enregistrement d'une tâche terminée (réussie, échouée ou annulée) est conservé avant que le nettoyage de rétention, exécuté toutes les 6 heures, le supprime. Un admin peut le remplacer dans Paramètres > Système. Les utilisateurs et équipes sous conservation légale gardent les leurs. Mettez 0 pour les conserver indéfiniment. |
| `AUDIT_RETENTION_DAYS` | `0` (indéfiniment) | Nombre de jours pendant lesquels les entrées du journal d'audit sont conservées. Mêmes règles de remplacement et de conservation légale. Rien n'est supprimé tant que la journalisation d'audit inviolable est activée. Mettez 0 pour les conserver indéfiniment. |

### Licence entreprise {#enterprise-license}

| Variable | Par défaut | Description |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (vide) | Clé de licence qui déverrouille les fonctionnalités entreprise, comme SAML, SCIM et le stockage S3. Lue au démarrage, redémarrez donc après l'avoir modifiée. Une clé invalide ou expirée consigne un avertissement et le serveur fonctionne sans ces fonctionnalités. Dans le conteneur, vous pouvez plutôt la monter via `SNAPOTTER_LICENSE_KEY_FILE` (voir [Secrets Docker](/fr/guide/security#docker-secrets)). |

### Apparence {#appearance}

| Variable | Par défaut | Description |
|---|---|---|
| `DEFAULT_THEME` | `light` | Thème par défaut pour les nouvelles sessions. `light`, `dark` ou `system`. |
| `DEFAULT_LOCALE` | `en` | Langue d'interface par défaut. |
| `DEFAULT_TOOL_VIEW` | `sidebar` | Disposition d'outil par défaut. `sidebar` ou `fullscreen`. |
| `DISABLED_TOOLS` | (vide) | ID d'outils séparés par des virgules à masquer au premier démarrage, par exemple `resize,crop,convert`. Ne définit la valeur de Paramètres > Outils qu'au premier démarrage, donc une modification ultérieure de l'administrateur l'emporte ; vide ne désactive rien. Les ID inconnus sont ignorés avec un avertissement au démarrage. Désactiver un outil de base désactive aussi ses préréglages de conversion et de compression. |
| `DISABLE_AI_TOOLS` | `false` | Définir sur `true` pour masquer tous les outils d'AI de la grille et de la recherche, refuser leur route API et les ignorer dans les pipelines et les traitements par lots. Lu au démarrage, redémarrez après modification. Paramètres > Fonctionnalités AI ne propose plus d'installations tant qu'elle est active ; un administrateur ne peut pas la contourner dans Paramètres > Outils. |

### Permissions Docker {#docker-permissions}

| Variable | Par défaut | Description |
|---|---|---|
| `PUID` | `999` | Exécuter le processus du conteneur sous cet UID. Réglez-le pour correspondre à votre utilisateur hôte pour les bind mounts (`id -u`). Nécessite un système de fichiers racine accessible en écriture ; consultez le [guide de sécurité](/fr/guide/security#why-read-only-is-not-set). Si l'ID ne peut pas être appliqué, le conteneur s'arrête avec une erreur au lieu de démarrer en 999. |
| `PGID` | `999` | Exécuter le processus du conteneur sous ce GID. Réglez-le pour correspondre à votre groupe hôte pour les bind mounts (`id -g`). Nécessite un système de fichiers racine accessible en écriture ; consultez le [guide de sécurité](/fr/guide/security#why-read-only-is-not-set). Si l'ID ne peut pas être appliqué, le conteneur s'arrête avec une erreur au lieu de démarrer en 999. |

## Exemple Docker {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## Volumes {#volumes}

La pile Docker Compose utilise quatre volumes :

- `/data` (app) - Modèles d'IA, environnement virtuel Python et fichiers utilisateur. Montez-le pour conserver les fichiers téléversés et les modules d'IA installés entre les redémarrages.
- `/tmp/workspace` (app) - Stockage temporaire des fichiers en cours de traitement. Il peut être éphémère, mais le monter évite de remplir la couche accessible en écriture du conteneur.
- `SnapOtter-pgdata` (postgres) - Répertoire de données de PostgreSQL. Il contient toutes les données relationnelles (utilisateurs, paramètres, pipelines, tâches, journal d'audit). Sauvegardez-le via `pg_dump` ou un instantané de volume.
- `SnapOtter-redisdata` (redis) - Fichier en écriture seule de Redis pour des files d'attente de tâches durables.
