---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: b02873dd7bd6
i18n_hash_version: 2
---
# SnapOtter pour Linux {#snapotter-for-linux}

L'application de bureau SnapOtter exécute les mêmes outils que l'image Docker sur votre propre ordinateur, sans Docker. Elle est compilée pour Linux 64 bits sur Intel et AMD et testée sous Ubuntu 24.04.

## Installation {#install}

Il existe trois façons de l'installer, et c'est la même application. Le `.deb` et l'AppImage se trouvent sur la [page de téléchargement](https://snapotter.com/download), et les liens directs sont `https://dl.snapotter.com/latest/snapotter_amd64.deb` et `https://dl.snapotter.com/latest/SnapOtter.AppImage`. Des numéros de version apparaissent dans les exemples ci-dessous ; utilisez le nom du fichier que vous avez enregistré.

- **`.deb` (recommandé)** pour Ubuntu, Debian et leurs dérivées :

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **Dépôt apt** si vous voulez que `apt upgrade` maintienne SnapOtter à jour. C'est facultatif : installer le `.deb` ne l'ajoute pas. Sous Ubuntu 24.04, Debian 12 et versions ultérieures :

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  La clé ne garantit que ce dépôt, car `Signed-By` la lie à cette seule source. Pour cesser d'utiliser le dépôt, supprimez `/etc/apt/sources.list.d/snapotter.sources` et `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** pour les autres distributions. Rendez-le exécutable et lancez-le :

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  S'il affiche `No suitable fusermount binary found`, installez FUSE 3 (`sudo apt install fuse3` sous Ubuntu). Vous pouvez aussi le lancer avec `--appimage-extract-and-run`, qui décompresse environ 270 Mo dans `/tmp` à chaque démarrage.

## Premier lancement {#first-run}

Le premier lancement télécharge l'environnement d'exécution de SnapOtter (environ 2,5 Go), vérifie sa signature et sa somme de contrôle, puis le décompresse jusqu'à environ 7,5 Go. Prévoyez environ 15 Go d'espace libre. Les lancements suivants prennent quelques secondes et n'ont pas besoin du réseau.

L'application recherche les nouvelles versions. Vous pouvez désactiver cette vérification dans le menu SnapOtter (voir [Mises à jour](#updates)).

L'écran de configuration comporte une case **Share anonymous usage and crash reports**. Elle n'envoie ni noms de fichiers, ni contenu de fichiers, ni informations personnelles, et vous pouvez la modifier plus tard dans Settings.

### L'autorisation unique (AppImage sous Ubuntu 24.04 et versions ultérieures) {#sandbox-permission}

SnapOtter traite vos fichiers dans un bac à sable (`bwrap`, issu du projet bubblewrap). Ubuntu 24.04 et les versions ultérieures restreignent le type de bac à sable dont il a besoin, il faut donc que quelque chose l'autorise.

- Le `.deb` embarque sa propre copie de `bwrap` dans `/usr/lib/snapotter/bwrap` et un profil AppArmor dans `/usr/share/snapotter/snapotter-bwrap.apparmor`. Sur les systèmes qui restreignent le bac à sable (Ubuntu 24.04 et versions ultérieures), le paquet copie le profil dans `/etc/apparmor.d/snapotter-bwrap` et le charge pour vous.
- L'AppImage ne peut pas installer de fichiers à l'échelle du système par lui-même, il demande donc une fois. Cliquez sur **Add the permission** et saisissez votre mot de passe. Depuis un terminal, vous pouvez faire la même chose avec :

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Il utilise `pkexec` pour placer une copie de `bwrap` dans `/usr/local/lib/snapotter/bwrap` et, lorsque l'AppArmor du système accepte le profil, l'installe dans `/etc/apparmor.d/snapotter-bwrap-local`. Le profil ne désigne que ce fichier, donc `/usr/bin/bwrap` reste aussi restreint qu'avant.

Sur les distributions qui ne restreignent pas le bac à sable, aucune de ces deux étapes n'est nécessaire.

## Ouvrir des fichiers {#open-files}

SnapOtter apparaît dans le menu **Open With** de votre gestionnaire de fichiers pour les types de fichiers que ses outils acceptent. Ouvrir un fichier pris en charge de cette façon, ou le passer en ligne de commande avec `snapotter <file>` ou `./SnapOtter-<version>.AppImage <file>`, ramène la fenêtre en cours au premier plan et charge le fichier dans un outil adapté. Faire glisser un fichier sur la fenêtre SnapOtter le dépose dans la zone d'envoi de l'outil ouvert.

## Vérifier votre téléchargement {#verify}

Chaque version comporte un fichier `SHA256SUMS` à côté des installateurs, et le `.deb` et l'AppImage ont des signatures minisign. Utilisez les liens versionnés de la [page de téléchargement](https://snapotter.com/download), car le fichier de sommes de contrôle liste des noms de fichiers versionnés (`snapotter_<version>_amd64.deb`, et non l'alias `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Pour vérifier le fichier de sommes de contrôle lui-même, installez [minisign](https://jedisct1.github.io/minisign/) et exécutez :

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

La clé publique est la deuxième ligne de la valeur `current` décodée en base64 dans [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) du dépôt. L'application utilise la même clé pour vérifier son environnement d'exécution et ses mises à jour. Vous pouvez vérifier directement le `.deb` ou l'AppImage de la même façon, avec `<file>.minisig`.

## Mises à jour {#updates}

SnapOtter interroge `dl.snapotter.com` pour savoir si une nouvelle version existe une minute après son démarrage, puis une fois par jour. La requête ne porte aucun identifiant et elle est distincte des statistiques d'usage : désactivez-la avec **Check for Updates Automatically** dans le menu SnapOtter, et utilisez **Check for Updates…** quand vous voulez. Lorsqu'une nouvelle version est disponible, SnapOtter demande avant de télécharger quoi que ce soit. L'AppImage se met à jour lui-même : SnapOtter vérifie la signature du téléchargement, remplace le fichier AppImage et redémarre, en redemandant d'abord si quelque chose est encore en cours. Une installation par `.deb` ne peut pas se remplacer elle-même sans root, donc SnapOtter vous signale la nouvelle version et ouvre la page de téléchargement.

## Où se trouvent les choses {#where-things-live}

| Quoi | Où |
|---|---|
| Environnement d'exécution, vos fichiers, réglages | `~/.local/share/snapotter/` (vos fichiers et la base de données se trouvent dans son dossier `data/`) |
| Journaux | `~/.local/share/snapotter/logs/` |
| Fichiers que vous téléchargez depuis l'application | votre dossier Téléchargements |

Si `XDG_DATA_HOME` est définie, le dossier est `$XDG_DATA_HOME/snapotter/`.

## Espace disque faible {#low-disk}

SnapOtter surveille l'espace libre à l'endroit où se trouvent vos données. En dessous de 5 Go, il affiche un avertissement. En dessous de 2 Go, il arrête l'environnement d'exécution avant que les écritures ne commencent à échouer, et le redémarre une fois que vous avez libéré de l'espace et choisi **Try again**.

## GPU {#gpu}

L'utilisation du GPU est activée par défaut. Avec un pilote NVIDIA installé, SnapOtter confie automatiquement le GPU à ses outils d'IA, et sans pilote il les exécute sur le CPU. Pour forcer le CPU, quittez SnapOtter, définissez `"gpu": "off"` dans `~/.local/share/snapotter/shell.json`, puis relancez-le.

## Ce que protège le bac à sable, et ce qu'il ne protège pas {#sandbox-limits}

- Seule la fenêtre de SnapOtter peut utiliser l'application. Elle n'écoute que sur `127.0.0.1`, refuse les requêtes provenant des pages web de votre navigateur et reçoit une nouvelle clé de session à chaque lancement.
- L'environnement d'exécution est en lecture seule dans le bac à sable, donc un fichier hostile ne peut pas modifier les programmes qui ouvrent les fichiers suivants.
- Il ne protège pas contre les autres programmes que vous exécutez sous votre propre utilisateur. Ils peuvent déjà lire vos fichiers. Ils peuvent aussi lire la clé de session de l'application en cours d'exécution (depuis `/proc/<pid>/environ`) et les mots de passe de la base de données dans `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Les processus du bac à sable conservent les appartenances aux groupes de votre utilisateur. Cela n'a d'importance que pour les vues en lecture seule de `/sys` et `resolv.conf` que le bac à sable partage avec l'hôte.

## Dépannage {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`) : exécutez `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`, ou réinstallez le paquet.
- **"The permission couldn't be added"** (AppImage) : réessayez et vérifiez qu'un agent d'authentification polkit est en cours d'exécution. `pkexec` ne peut pas vous demander votre mot de passe sans lui.
- **"Port 1349 is in use"** : fermez le programme qui l'utilise et cliquez sur **Try again**, ou cliquez sur **Use a different port**. Un nouveau port réinitialise les préférences que la fenêtre conserve, comme le thème, la langue, les signatures enregistrées et l'enregistrement automatique de l'éditeur.
- **Tout autre problème** : la carte d'erreur propose **Copy diagnostics**, qui omet votre nom d'utilisateur et votre dossier personnel, et **Repair runtime**, qui télécharge à nouveau l'environnement d'exécution et conserve vos fichiers.

## Désinstallation {#uninstall}

Pour supprimer l'environnement d'exécution, vos fichiers et vos paramètres depuis l'application, choisissez **Supprimer les données de SnapOtter…** dans le menu SnapOtter. Une confirmation est demandée, puis SnapOtter s'arrête, ses données et le stockage de la fenêtre sont supprimés, et l'écran de configuration réapparaît.

Si vous supprimez l'application par l'une des deux méthodes ci-dessous, vos fichiers restent dans `~/.local/share/snapotter/`. Supprimez ce dossier si vous n'en voulez plus.

- **`.deb` :** le paquet s'appelle `snapotter` (le fichier téléchargé est `snapotter_<version>_amd64.deb`). Exécutez :

  ```bash
  sudo apt remove snapotter
  ```

  Cela supprime l'application, sa copie de `bwrap` et son profil AppArmor.
- **AppImage :** lancez-le une fois avec `--remove-sandbox-helper`. Il demande votre mot de passe, puis supprime `/usr/local/lib/snapotter/bwrap` et `/etc/apparmor.d/snapotter-bwrap-local`. Ensuite, supprimez le fichier AppImage. Si vous supprimez le fichier d'abord, ces deux éléments restent en place, car rien d'autre ne les supprime.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
