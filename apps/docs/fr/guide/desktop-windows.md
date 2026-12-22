---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: e5a064080068
i18n_hash_version: 2
---
# SnapOtter pour Windows {#snapotter-for-windows}

L'application de bureau SnapOtter exécute les mêmes outils que l'image Docker sur votre propre PC, sans Docker. Elle fait tourner SnapOtter dans WSL 2, le Sous-système Windows pour Linux fourni avec Windows, et seule la fenêtre de SnapOtter peut communiquer avec lui. Elle est compilée pour les PC 64 bits Intel et AMD et testée sous Windows 10 22H2 (build 19045).

## Prérequis {#requirements}

- Windows 11, ou Windows 10 version 2004 (build 19041) ou ultérieure, sur un PC x64. Windows sur Arm n'est pas encore pris en charge.
- WSL 2. S'il n'est pas installé, SnapOtter propose de l'installer pour vous (voir [Premier lancement](#first-run)).
- La virtualisation matérielle activée (Intel VT-x ou AMD-V). La plupart des PC l'ont déjà activée.
- Environ 16 Go d'espace disque libre pour la première configuration : un téléchargement de 2,7 Go, les 8,4 Go obtenus après décompression et 5 Go de marge de travail.
- 8 Go de RAM ou plus. La reconnaissance de texte (OCR) et les outils d'IA nécessitent que WSL dispose d'au moins 4,5 Go.

## Installation {#install}

1. Téléchargez l'installateur depuis la [page de téléchargement](https://snapotter.com/download) (lien direct : `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) et ouvrez-le. Il s'installe pour votre utilisateur uniquement et ne demande pas de droits d'administrateur.
2. Ouvrez SnapOtter depuis le menu Démarrer.

### SmartScreen {#smartscreen}

L'installateur est signé avec Azure Artifact Signing. Windows SmartScreen construit sa réputation par éditeur et par fichier, donc tant qu'une nouvelle version est récente, il peut encore afficher "Windows a protégé votre ordinateur" ou "application non reconnue". Si c'est le cas, faites un clic droit sur l'installateur, ouvrez **Properties**, et vérifiez dans l'onglet **Digital Signatures** que la signature est valide et que le signataire est CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Sélectionnez ensuite **More info** puis **Run anyway**. Pour vous assurer que le fichier est bien celui que nous avons publié, [vérifiez d'abord le téléchargement](#verify).

### Vérifier votre téléchargement {#verify}

Chaque version comporte un fichier `SHA256SUMS` à côté des installateurs. La page de téléchargement renvoie vers l'installateur versionné, dont le nom correspond au fichier de sommes de contrôle. Dans PowerShell :

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Comparez le résultat avec la ligne correspondant à ce fichier dans `SHA256SUMS`. Le fichier de sommes de contrôle est aussi signé avec [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`) ; la clé publique est la deuxième ligne de la valeur `current` décodée en base64 dans [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) du dépôt.

## Premier lancement {#first-run}

Le premier lancement vérifie votre PC, puis télécharge l'environnement d'exécution de SnapOtter (environ 2,7 Go), vérifie sa signature et sa somme de contrôle, et le décompresse. Sur notre portable de test (un Intel Core i7-8550U avec 16 Go de RAM), le premier lancement complet a pris environ 4 minutes sur un réseau local rapide. Votre débit de téléchargement en détermine l'essentiel.

L'application recherche les nouvelles versions. Vous pouvez désactiver cette vérification dans le menu SnapOtter (voir [Mises à jour](#updates)).

L'écran de configuration comporte une case **Share anonymous usage and crash reports**. Elle n'envoie ni noms de fichiers, ni contenu de fichiers, ni informations personnelles, et vous pouvez la modifier plus tard dans Settings.

Si WSL n'est pas encore installé, SnapOtter affiche une carte **Install WSL**. L'installation demande l'autorisation de l'administrateur, puis nécessite un redémarrage. Choisissez **Restart now**, ou **Later** pour redémarrer vous-même. Après votre reconnexion, SnapOtter se rouvre et reprend là où il s'était arrêté.

## Démarrage et arrêt {#startup-and-shutdown}

Après la configuration, SnapOtter est prêt en 30 secondes environ sur le portable de test. Fermer la fenêtre arrête tout proprement en 5 secondes environ.

## Ouvrir des fichiers {#open-files}

SnapOtter apparaît dans le menu **Open With** de Windows pour les types de fichiers que ses outils acceptent. Ouvrir un fichier pris en charge de cette façon ramène la fenêtre SnapOtter au premier plan et charge le fichier dans un outil adapté, même lorsque SnapOtter est déjà en cours d'exécution. Faire glisser un fichier sur la fenêtre SnapOtter le dépose dans la zone d'envoi de l'outil ouvert.

## Mémoire et outils d'IA {#memory-and-ai}

WSL a une seule limite de mémoire, partagée par toutes vos distributions Linux et Docker Desktop. Elle se définit dans `%USERPROFILE%\.wslconfig` et vaut par défaut la moitié de votre RAM. Si WSL dispose de moins de 4,5 Go, SnapOtter affiche une carte indiquant que l'OCR et les outils d'IA ne fonctionneront pas. Vous pouvez :

- **Let WSL use more memory.** SnapOtter ne modifie `.wslconfig` que si vous cochez la case indiquant que vous comprenez que cela redémarre WSL. Ce redémarrage arrête brièvement vos autres distributions Linux et Docker Desktop. SnapOtter enregistre d'abord une sauvegarde du fichier à côté de celui-ci (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Tout le reste fonctionne.

Pour le modifier vous-même, définissez `memory=` sous `[wsl2]` dans `%USERPROFILE%\.wslconfig`, puis exécutez `wsl --shutdown` :

```ini
[wsl2]
memory=6GB
```

L'OCR a fonctionné sur le portable de test de 16 Go, où WSL pouvait utiliser 12 Go.

## Ce que vous verrez dans Windows {#what-youll-see}

- Une distribution Linux nommée **SnapOtter** apparaît dans la liste des profils de Windows Terminal et sous **Linux** dans l'Explorateur de fichiers. Elle contient l'environnement d'exécution de SnapOtter et vos fichiers. Laissez-la en place : la supprimer efface votre bibliothèque SnapOtter.
- SnapOtter ne touche jamais qu'à sa propre distribution. Il ne démarre, n'arrête ni ne modifie vos autres distributions, sauf pour le redémarrage de WSL que vous acceptez sur la carte de mémoire.
- La distribution ne peut pas accéder à votre lecteur C: ni lancer de programmes Windows. SnapOtter désactive les deux pour elle.

## Espace disque {#disk-space}

La distribution SnapOtter conserve tout sur un seul disque virtuel, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, qui grossit au fil de votre utilisation de SnapOtter. SnapOtter marque ce disque comme creux (sparse), de sorte que Windows récupère de l'espace quand des fichiers y sont supprimés. WSL ne le permet que lorsque le disque n'est pas utilisé : si une autre distribution ou Docker Desktop maintient WSL en marche, cela se produit la première fois que WSL est autrement inactif. WSL qualifie les disques creux d'expérimentaux.

## Mises à jour {#updates}

SnapOtter interroge `dl.snapotter.com` pour savoir si une nouvelle version existe une minute après son démarrage, puis une fois par jour. La requête ne porte aucun identifiant et elle est distincte des statistiques d'usage : désactivez-la avec **Check for Updates Automatically** dans le menu SnapOtter, et utilisez **Check for Updates…** quand vous voulez. Lorsqu'une nouvelle version est disponible, SnapOtter demande avant de télécharger quoi que ce soit. Il vérifie la signature du téléchargement, lance l'installateur, et SnapOtter redémarre une fois l'opération terminée. Si quelque chose est encore en cours, comme une tâche ou un envoi, il redemande d'abord. Votre bibliothèque reste dans la distribution SnapOtter.

## Espace disque faible {#low-disk}

SnapOtter vérifie l'espace libre sur le lecteur qui contient ses données. En dessous de 5 Go, il affiche un avertissement. En dessous de 2 Go, il arrête l'environnement d'exécution avant que les écritures ne commencent à échouer, et le redémarre une fois que vous avez libéré de l'espace et choisi **Try again**.

## Où se trouvent les choses {#where-things-live}

| Quoi | Où |
|---|---|
| L'application, les journaux et les réglages | `%LOCALAPPDATA%\SnapOtter\` |
| Environnement d'exécution et vos fichiers | le disque WSL dans `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Fichiers que vous téléchargez depuis l'application | votre dossier Téléchargements |

## Ce qu'il protège, et ce qu'il ne protège pas {#security-limits}

- Seule la fenêtre de SnapOtter peut utiliser l'application. Elle n'écoute que sur `127.0.0.1`, refuse les requêtes provenant des pages web de votre navigateur et reçoit une nouvelle clé de session à chaque lancement.
- Les autres comptes utilisateur Windows du PC ne peuvent pas l'utiliser sans cette clé, et les distributions WSL appartiennent à l'utilisateur qui les a créées.
- Il ne protège pas contre les autres programmes que vous exécutez sous votre propre utilisateur. Ils peuvent déjà lire vos fichiers, et ils peuvent ouvrir la distribution SnapOtter avec `wsl -d SnapOtter`, ce qui leur donne l'environnement d'exécution, votre bibliothèque, la clé de session de l'application en cours d'exécution et les mots de passe de la base de données.

## Dépannage {#troubleshooting}

- **"Windows protected your PC"** à l'ouverture de l'installateur : voir [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"** : SnapOtter nécessite Windows 10 version 2004 (build 19041) ou ultérieure. Installez les dernières mises à jour de Windows, puis rouvrez SnapOtter.
- **"SnapOtter doesn't run on Windows on Arm yet"** : l'application nécessite un PC x64. Vous pouvez toujours exécuter SnapOtter avec [Docker](/fr/guide/getting-started) sur un autre ordinateur.
- **"Turn on virtualization to run SnapOtter"** : redémarrez dans les paramètres du firmware de votre PC (souvent F2, F10, Suppr ou Échap juste après la mise sous tension), activez Intel Virtualization Technology (VT-x), AMD-V ou SVM Mode, puis rouvrez SnapOtter. Si elle est déjà activée, ouvrez "Activer ou désactiver des fonctionnalités Windows" et vérifiez Plateforme de machine virtuelle.
- **"WSL still isn't ready"** après le redémarrage : ouvrez PowerShell en tant qu'administrateur, exécutez `wsl --install --no-distribution`, redémarrez si Windows vous le demande, puis rouvrez SnapOtter.
- **"WSL localhost forwarding is off"** : votre `%USERPROFILE%\.wslconfig` contient `localhostForwarding=false`, donc la fenêtre ne peut pas atteindre SnapOtter dans WSL. Remplacez-le par les lignes ci-dessous, exécutez `wsl --shutdown`, puis choisissez **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"** : voir [Mémoire et outils d'IA](#memory-and-ai).
- **"Port 1349 is in use"** : fermez le programme qui l'utilise et cliquez sur **Try again**, ou cliquez sur **Use a different port**. Un nouveau port réinitialise les préférences que la fenêtre conserve, comme le thème, la langue, les signatures enregistrées et l'enregistrement automatique de l'éditeur.
- **Tout autre problème** : la carte d'erreur propose **Copy diagnostics**, qui omet votre nom d'utilisateur et votre dossier personnel, et **Repair runtime**, qui télécharge à nouveau l'environnement d'exécution et conserve vos fichiers.

## Désinstallation {#uninstall}

Pour supprimer l'environnement d'exécution, les fichiers et les paramètres tant que l'application est installée, choisissez **Supprimer les données de SnapOtter…** dans le menu SnapOtter. Une confirmation est demandée, puis SnapOtter s'arrête, la distribution SnapOtter et son disque sont supprimés, et l'écran de configuration réapparaît. Vos autres distributions ne sont pas touchées.

Ouvrez **Settings > Apps**, sélectionnez **SnapOtter** et choisissez **Uninstall**. Le programme de désinstallation demande s'il faut supprimer les données de l'application :

- Laissez la case décochée pour conserver votre bibliothèque. La distribution SnapOtter et son disque restent, et réinstaller SnapOtter les retrouve.
- Cochez-la pour tout supprimer, y compris la distribution SnapOtter et son disque. Vos autres distributions ne sont pas touchées.
