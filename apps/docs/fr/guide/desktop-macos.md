---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: a5acc245c73f
i18n_hash_version: 2
---
# SnapOtter pour Mac {#snapotter-for-mac}

L'application de bureau SnapOtter exécute les mêmes outils que l'image Docker sur votre propre Mac, sans Docker. Elle fait tourner SnapOtter dans une petite machine virtuelle Linux fournie par le framework de virtualisation d'Apple, et seule la fenêtre de SnapOtter peut communiquer avec elle. Elle est compilée pour les puces Apple silicon (M1 ou ultérieure) et nécessite macOS 14 ou une version ultérieure. Elle est testée sous macOS 26. Les Mac Intel ne sont pas pris en charge.

## Installation {#install}

1. Téléchargez l'image disque depuis la [page de téléchargement](https://snapotter.com/download) (lien direct : `https://dl.snapotter.com/latest/SnapOtter.dmg`), ouvrez-la et faites glisser SnapOtter dans Applications.
2. Ouvrez SnapOtter. Le premier lancement télécharge l'environnement d'exécution (environ 0,9 Go), vérifie sa signature et sa somme de contrôle, puis le décompresse jusqu'à environ 5,1 Go. Sur nos Mac de test, cette décompression a pris 24 secondes sur un M2 Max et 39 secondes sur un MacBook Air M4, après le téléchargement. Prévoyez environ 11 Go d'espace disque libre.

L'application recherche les nouvelles versions. Vous pouvez désactiver cette vérification dans le menu SnapOtter (voir [Mises à jour](#updates)).

L'écran de configuration comporte une case **Share anonymous usage and crash reports**. Elle n'envoie ni noms de fichiers, ni contenu de fichiers, ni informations personnelles, et vous pouvez la modifier plus tard dans Settings.

### Gatekeeper {#gatekeeper}

L'application est signée avec un Apple Developer ID et notarisée par Apple, elle s'ouvre donc comme n'importe quelle autre application Mac. L'identité de signature est "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Pour la vérifier, exécutez `codesign -dv --verbose=2 /Applications/SnapOtter.app` et lisez les lignes `Authority` et `TeamIdentifier`. macOS peut vous demander de confirmer une fois que vous voulez ouvrir une application téléchargée sur internet. S'il indique qu'il ne peut pas vérifier l'application, le téléchargement est probablement endommagé ou altéré. Supprimez-le, téléchargez-le de nouveau et [vérifiez-le](#verify).

### Vérifier votre téléchargement {#verify}

Chaque version comporte un fichier `SHA256SUMS` à côté des installateurs. Utilisez le lien versionné de la page de téléchargement, afin que le nom du fichier corresponde au fichier de sommes de contrôle :

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Comparez le résultat avec la ligne correspondant à ce fichier dans `SHA256SUMS`. Le fichier de sommes de contrôle est aussi signé avec [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`) ; la clé publique est la deuxième ligne de la valeur `current` décodée en base64 dans [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) du dépôt. La notarisation est une vérification propre à Apple, donc l'image disque elle-même n'a pas de signature minisign.

## Démarrage et arrêt {#startup-and-shutdown}

Après la configuration, SnapOtter est prêt en 6 à 7 secondes environ depuis un démarrage à froid sur un M2 Max (11 secondes sur le M4 Air), et en 5 à 6 secondes environ (8 secondes sur l'Air) s'il a tourné récemment. Quitter avec Cmd+Q arrête tout proprement en 3 secondes environ. Éteindre ou redémarrer votre Mac produit le même effet.

En cas de coupure de courant ou de redémarrage forcé, vous pouvez perdre les modifications des dernières secondes. Les fichiers que vous avez terminés il y a un moment sont en sécurité.

## Ouvrir des fichiers {#open-files}

SnapOtter apparaît dans le menu **Open With** du Finder pour les types de fichiers que ses outils acceptent. Ouvrir un fichier pris en charge de cette façon, avec `open -a SnapOtter.app <file>`, ou le faire glisser sur l'icône SnapOtter du Dock ramène la fenêtre au premier plan et charge le fichier dans un outil adapté. Faire glisser un fichier sur la fenêtre SnapOtter utilise plutôt la zone de dépôt de l'outil.

## Mémoire et outils d'IA {#memory-and-ai}

SnapOtter donne à sa machine virtuelle la moitié de la mémoire de votre Mac, avec un minimum de 4,5 Go et un maximum de 8 Go :

| Votre Mac | VM de SnapOtter |
|---|---|
| 8 Go | 4,5 Go |
| 16 Go ou plus | 8 Go |

La mémoire utilisée par la VM lui reste acquise jusqu'à ce que vous quittiez SnapOtter. Sur un Mac de 8 Go, quittez SnapOtter quand vous avez terminé.

Les outils d'IA s'exécutent sur le processeur de votre Mac. Apple ne donne pas aux machines virtuelles l'accès au GPU, donc ils fonctionnent mais sont plus lents que sur une carte graphique. La reconnaissance de texte (OCR) à sa meilleure qualité fonctionne avec la taille de 4,5 Go, donc elle fonctionne sur tous les Mac pris en charge.

## Espace disque {#disk-space}

Vos fichiers et modèles d'IA se trouvent dans une seule image disque, `~/Library/Application Support/SnapOtter/vm/data.img`. Le Finder l'affiche à 256 Go, mais elle n'occupe que l'espace que SnapOtter a écrit. Utilisez Lire les informations et regardez "sur le disque". Après le premier démarrage, elle occupe environ 430 Mio, et l'installation des modèles d'OCR la porte à environ 860 Mio. Supprimer des fichiers dans SnapOtter rend l'espace à votre Mac. Les réglages de l'enveloppe SnapOtter, comme les ports enregistrés et la vérification des mises à jour, se trouvent dans `~/Library/Application Support/SnapOtter/shell.json`, et les données de navigateur enregistrées (signatures, gabarits, enregistrement automatique de l'éditeur) se trouvent dans `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter vérifie l'espace libre de votre Mac, pas celui de l'image disque, parce que c'est ce chiffre qui s'épuise. En dessous de 5 Go libres, il affiche un avertissement. En dessous de 2 Go, il arrête la VM avant que les écritures ne commencent à échouer, et la redémarre une fois que vous avez libéré de l'espace et choisi **Try again**.

## Sauvegardes {#backups}

SnapOtter exclut son dossier `vm/` de Time Machine, donc votre bibliothèque enregistrée n'est pas sauvegardée. Téléchargez tout ce que vous voulez conserver, ou copiez-le par un autre moyen.

## Réseau {#network}

La machine virtuelle peut accéder à internet, ce dont elle a besoin pour télécharger les modèles d'IA. Rien en dehors de votre Mac ne peut accéder à SnapOtter.

## Mises à jour {#updates}

SnapOtter interroge `dl.snapotter.com` pour savoir si une nouvelle version existe une minute après son démarrage, puis une fois par jour. La requête ne porte aucun identifiant et elle est distincte des statistiques d'usage : désactivez-la avec **Check for Updates Automatically** dans le menu SnapOtter, et utilisez **Check for Updates…** quand vous voulez. Lorsqu'une nouvelle version est disponible, SnapOtter demande avant de télécharger quoi que ce soit. Il vérifie la signature du téléchargement, remplace l'application et redémarre. Si quelque chose est encore en cours, comme une tâche ou un envoi, il redemande avant le redémarrage.

## Où se trouvent les choses {#where-things-live}

| Quoi | Où |
|---|---|
| L'application | `/Applications/SnapOtter.app` |
| Environnement d'exécution, vos fichiers, réglages | `~/Library/Application Support/SnapOtter/` (l'image disque se trouve dans son dossier `vm/`) |
| Journaux | `~/Library/Application Support/SnapOtter/logs/` |

## Dépannage {#troubleshooting}

- **"SnapOtter can't be opened"** au premier lancement : voir [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"** : fermez le programme qui l'utilise et cliquez sur **Try again**, ou cliquez sur **Use a different port**. Un nouveau port réinitialise les préférences que la fenêtre conserve, comme le thème, la langue, les signatures enregistrées et l'enregistrement automatique de l'éditeur.
- **Tout autre problème** : la carte d'erreur propose **Copy diagnostics**, qui omet votre nom d'utilisateur et votre dossier personnel, et **Repair runtime**, qui télécharge à nouveau l'environnement d'exécution et conserve vos fichiers.

## Désinstallation {#uninstall}

1. Quittez SnapOtter.
2. Faites glisser SnapOtter d'Applications vers la Corbeille.
3. Pour supprimer aussi vos données, choisissez **Supprimer les données de SnapOtter…** dans le menu SnapOtter avant de faire glisser l'application vers la Corbeille, ou supprimez `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` et `~/Library/Preferences/com.snapotter.desktop.plist` après avoir quitté l'application. Faire glisser l'application vers la Corbeille seule laisse ces données en place.
