---
description: "Modifiez un PDF dans le navigateur. Changez le texte, ajoutez du contenu, annotez, remplissez et créez des formulaires, signez, caviardez, réorganisez les pages et comparez des versions, le tout traité sur votre propre serveur."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: 23e7eaeccc4d
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

PDF Editor ouvre un PDF dans un espace d'édition complet à `/pdf-editor`. Vous pouvez modifier le texte déjà présent sur une page, ajouter du texte et des images, annoter le document, remplir ou créer des formulaires, le signer, le caviarder définitivement et réorganiser ses pages. Comme tous les outils de SnapOtter, le fichier est traité sur votre serveur. Le navigateur dessine les pages et recueille vos modifications, et le serveur produit le PDF que vous téléchargez.

Pour l'interface HTTP, consultez [PDF Editor dans la référence de l'API REST](/fr/api/rest#pdf-editor).

## Ouvrir un PDF {#open}

L'une de ces actions démarre une session d'édition :

- **Navigation du haut** : choisissez **PDF Editor** (sur un téléphone, la barre du bas), puis déposez un PDF sur la page, choisissez-en un sur votre appareil, ou utilisez **Ouvrir depuis la bibliothèque** quand la bibliothèque de fichiers est activée.
- **Outils** : ouvrez l'outil **PDF Editor** et choisissez **Ouvrir l'éditeur de PDF**.
- **Fichiers** : sélectionnez un PDF dans la bibliothèque et choisissez **Ouvrir dans PDF Editor**. **Enregistrer dans la bibliothèque** ajoute alors une nouvelle version de ce fichier au lieu d'une copie séparée, et la version précédente reste dans son historique.
- **Résultat d'un outil** : quand un outil PDF se termine avec un seul PDF (fusion, compression, OCR, etc.), choisissez **Modifier dans PDF Editor** pour continuer à partir de sa sortie. Si l'éditeur contient déjà des modifications non enregistrées, il demande confirmation avant de les remplacer.

Un PDF protégé par mot de passe demande ce mot de passe et réessaie si vous vous trompez. L'éditeur téléverse le fichier une seule fois et garde une copie de travail sur le serveur pendant la session : un gros PDF n'est donc pas renvoyé à chaque enregistrement.

## Afficher et naviguer {#view}

- Les pages défilent en continu et ne s'affichent que lorsqu'elles entrent dans la vue, ce qui garde les longs documents légers.
- Zoomez avec la barre d'outils, un pincement sur un écran tactile ou le clavier. Ajuster à la largeur, ajuster à la page et taille réelle se trouvent dans le menu de zoom. **Pivoter la vue** tourne l'affichage sans changer le fichier.
- La barre d'état indique le numéro de page et le zoom. Saisissez-y un nombre pour aller à une page.
- Sélectionnez et copiez du texte directement depuis la page. **Rechercher** (Ctrl/Cmd+F) liste chaque occurrence avec des options de casse et de mot entier, et les surligne sur la page.
- Le panneau latéral comporte les onglets **Pages** (miniatures), **Signets**, **Recherche**, **Commentaires**, **Pièces jointes**, **Calques**, **Signatures** et **Caviardages**. Calques bascule le contenu optionnel (affichage seulement).
- **Imprimer**, dans le menu d'enregistrement, imprime l'état actuel rendu par le serveur, modifications comprises.

## Modifier le texte existant {#edit-text}

Choisissez **Modifier le texte** et cliquez sur une ligne de texte. Tapez par-dessus, puis appuyez sur Entrée pour appliquer ou sur Échap pour annuler. Le panneau des propriétés change la police, la taille, la couleur, le gras et l'italique du segment modifié.

La modification fonctionne segment par segment, c'est-à-dire un passage de texte dans une police et une taille. Elle ne réorganise pas les paragraphes : si votre nouveau texte est plus long que l'original, il déborde et l'éditeur signale qu'il chevauche ce qui suit. Pour des réécritures plus longues, supprimez le segment et ajoutez plutôt une zone de texte.

À l'enregistrement, le serveur supprime les glyphes d'origine et écrit le nouveau texte :

- Il réutilise la police intégrée du PDF quand elle contient tous les caractères que vous avez saisis.
- Sinon, il choisit la police la plus proche dans l'ensemble Noto fourni (sans empattement, avec empattement, monospace) et affiche une note **police de remplacement** sur le segment.
- Les segments issus d'une couche de texte OCR repeignent aussi les mots numérisés situés en dessous.

**Rechercher et remplacer** (Ctrl/Cmd+H, ou Cmd+Option+F sur Mac) applique la même modification à tout le document. Une correspondance qui traverse du texte de styles différents est ignorée, et les notes d'enregistrement indiquent combien.

## Ajouter du contenu {#add-content}

| Outil | Ce qu'il ajoute |
|---|---|
| **Ajouter du texte** | Une zone de texte avec police, taille, couleur, gras, italique, soulignement, alignement, interligne, arrière-plan, bordure, rotation et opacité. Le texte de droite à gauche et le texte CJK sont mis en forme correctement. |
| **Ajouter une image** | PNG, JPEG, WebP ou SVG (rastérisé). Déplacez, redimensionnez, pivotez, recadrez et réglez l'opacité. |
| **Cache blanc** | Une zone remplie par-dessus le contenu. Elle masque ce qui se trouve dessous sur la page, mais ne le supprime **pas**. Utilisez le [caviardage](#redact) pour tout ce qui est sensible. |
| **Lien** | Une zone cliquable qui pointe vers une adresse web (`http`, `https`, `mailto`) ou une autre page. Les liens existants peuvent être modifiés ou supprimés. |
| **Rogner les pages** | Définit un cadre de rognage pour une page, toutes les pages ou une plage. Rien n'est supprimé : le contenu en dehors du rognage reste dans le fichier. |

Les zones de texte peuvent être enregistrées comme contenu de page ou comme annotation FreeText, qui reste modifiable dans d'autres lecteurs PDF.

## Annoter et commenter {#annotate}

Chaque marquage est une annotation PDF native : les autres lecteurs l'affichent donc aussi.

- **Surligner, souligner, barrer, ondulé** : sélectionnez du texte, puis choisissez l'outil (ou choisissez l'outil d'abord, puis sélectionnez).
- **Note adhésive**, **main levée** (préréglages stylo et surligneur, gomme pour les tracés), **formes** (rectangle, ellipse, ligne, flèche, polyligne, polygone, nuage) et **tampons** (préréglages comme Approuvé, Brouillon et Confidentiel, texte personnalisé ou image).
- **Mesurer** : définissez une échelle à partir d'une distance connue, puis mesurez une distance, un périmètre et une aire. Le résultat est stocké comme annotation de mesure avec son étiquette.
- **Panneau des commentaires** : liste chaque annotation avec l'auteur, la date, l'état et les réponses, et y accède d'un clic. Les réponses et les changements d'état (accepté, refusé, terminé, annulé) sont enregistrés dans le fichier.
- Les annotations déjà présentes dans le PDF sont sélectionnables. Déplacez-les, redimensionnez-les, changez leur style, modifiez-les ou supprimez-les comme les nouvelles.

## Remplir et créer des formulaires {#forms}

Un PDF avec des champs de formulaire affiche une bannière et met les champs en évidence. Cliquez sur un champ pour le remplir : texte (une ligne, plusieurs lignes, peigne), cases à cocher, boutons radio, listes déroulantes et listes. Les valeurs sont enregistrées par nom de champ avec les vraies valeurs d'export du fichier.

L'outil **Formulaire** crée, modifie et supprime des champs : texte, case à cocher, groupe de boutons radio, liste déroulante, liste, emplacement de signature et bouton. Chacun a un nom, une info-bulle, des indicateurs obligatoire et lecture seule, une valeur par défaut, des options (libellé affiché et valeur enregistrée) et des réglages de police. Supprimer un bouton d'un groupe radio ne retire que ce bouton. Un nouveau champ qui reprend un nom existant partage sa valeur, et l'éditeur vous en avertit.

Les scripts et calculs de champs ne s'exécutent pas (voir les [limites](#limits)).

## Signer {#sign}

Il existe deux sortes de signature, et ce sont deux choses différentes.

**Signature visuelle.** Dessinez, saisissez ou téléversez une signature, des initiales ou la date du jour, puis cliquez sur la page pour la placer. C'est une image sur la page, pas une signature cryptographique. Les signatures enregistrées restent dans ce navigateur uniquement. Cliquer sur un champ de signature vide ouvre le pavé de signature correspondant.

**Signature par certificat.** Choisissez **Signer avec un certificat**, téléversez un fichier `.p12` ou `.pfx` (100 Ko au plus) et son mot de passe, puis choisissez où le placer : un champ de signature vide existant, une nouvelle zone que vous dessinez, ou invisible. Le motif, le lieu et le contact sont facultatifs. La signature est ajoutée comme dernière étape de l'enregistrement, de sorte que tout le reste du document est d'abord définitif. Le certificat et son mot de passe servent pour cet unique enregistrement et ne sont jamais stockés, ni écrits dans un brouillon de récupération.

Le panneau **Signatures** liste les signatures déjà présentes dans un PDF : le signataire, l'heure de signature, si le contenu est intact, si quelque chose a changé après la signature et si la signature couvre tout le document. Il lit les données propres au fichier. Il ne vérifie pas que le certificat remonte à une autorité de confiance et n'envoie jamais de requête réseau (aucune consultation de révocation ni d'horodatage).

Enregistrer un PDF qui porte déjà une signature numérique réécrit le fichier, ce qui invalide cette signature. L'éditeur vous demande de confirmer d'abord.

## Caviarder {#redact}

Le caviardage supprime définitivement le contenu à l'enregistrement. Marquez ce qu'il faut retirer, vérifiez la liste dans le panneau **Caviardages**, puis enregistrez. L'éditeur demande une confirmation dès que des marques existent.

Vous pouvez marquer de plusieurs façons :

- **Dessiner une zone.** Tout ce que la zone touche est supprimé.
- **Sélectionner du texte.** Seuls les caractères sélectionnés sont supprimés, si bien que les lignes voisines à interligne serré sont épargnées.
- **Caviarder toutes les correspondances** dans la recherche. Le serveur refait la recherche dans le fichier à l'enregistrement et peut trouver quelques correspondances de plus ou de moins que le compte affiché par l'éditeur.

Ce que supprime un caviardage :

- Le texte, les pixels d'image et les tracés vectoriels sous chaque marque. La zone est remplie de la couleur de votre choix, avec un texte de superposition facultatif.
- Les annotations, champs de formulaire et liens qui touchent une marque.
- Pour les caviardages par recherche, chaque occurrence du terme dans les commentaires, les adresses de liens, les valeurs de formulaire, les signets, les pièces jointes, ainsi que les propriétés et les métadonnées XMP du document.

Ce qu'il ne fait pas :

- Il n'efface pas les métadonnées que vous n'avez pas mentionnées dans une recherche. Activez **Supprimer aussi les métadonnées du document** pour effacer le titre, l'auteur, le sujet et les mots-clés du fichier enregistré.
- Il ne modifie pas l'original sur votre appareil ni dans votre bibliothèque. Enregistrez une copie et gardez l'original en lieu sûr.
- Une modification de texte à l'intérieur d'une zone caviardée est abandonnée, et les notes d'enregistrement l'indiquent.

N'utilisez le [Cache blanc](#add-content) que pour des masquages purement visuels. Le texte sous une zone de cache blanc reste dans le fichier.

## Pages {#pages}

Le panneau **Pages** fonctionne sur des miniatures : glissez pour réorganiser, sélectionnez-en plusieurs (clic, Maj ou Ctrl/Cmd, appui long sur un écran tactile), pivotez, supprimez, dupliquez, insérez une page vierge (même taille, A4, Letter ou personnalisée), insérez des pages d'un autre PDF ou d'une image, remplacez une page, ou extrayez la sélection dans un nouveau PDF. Supprimer une page retire aussi ses modifications dans la même étape d'annulation.

## Réglages du document {#document}

- **Signets** : ajoutez-en depuis la page courante, renommez, glissez pour réorganiser et imbriquer, supprimez.
- **Étiquettes de page** (chiffres romains, préfixes, etc.) et **métadonnées** (titre, auteur, sujet, mots-clés).
- **Pièces jointes** : affichez et téléchargez les fichiers intégrés, ajoutez des fichiers, retirez-les.

## En-tête, pied de page, numéros Bates et filigrane {#page-marks}

Chacun a une boîte de dialogue avec un aperçu en direct et une plage de pages.

- **En-tête et pied de page** avec un texte à gauche, au centre et à droite. Les jetons `{page}`, `{pages}`, `{date}` et `{title}` insèrent le numéro de page, le nombre de pages, la date d'enregistrement et le titre du document. Vous pouvez omettre la première page.
- **Numérotation Bates** avec préfixe, suffixe, numéro de départ, nombre de chiffres et l'une de six positions de coin ou de bord.
- **Filigrane** de texte ou d'image : opacité, rotation, centré ou en mosaïque, au-dessus ou en dessous du contenu de la page.

Ces éléments sont dessinés dans le fichier enregistré comme contenu de page. Ce ne sont pas des annotations amovibles.

## Enregistrer et exporter {#export}

**Enregistrer** télécharge le PDF modifié. Le menu à côté propose **Enregistrer dans la bibliothèque**, **Télécharger** et **Imprimer**. Enregistrer dans la bibliothèque à partir d'un fichier ouvert depuis Fichiers ajoute une nouvelle version de ce fichier.

Options d'export, appliquées pendant l'enregistrement :

- **Aplatir** les annotations et les champs de formulaire dans le contenu de la page.
- **Supprimer les métadonnées**.
- **Linéariser** pour un affichage web rapide.
- **Protéger par mot de passe** : mot de passe d'ouverture, mot de passe propriétaire et autorisations (impression, copie, modification, annotation, remplissage de formulaires).
- Pour le PDF/A, utilisez le [convertisseur PDF/A](/fr/tools/pdf/pdfa-convert) sur le résultat.

Les notes du dernier enregistrement (une police de remplacement, une correspondance ignorée, une signature qui n'est plus valide) sont listées à partir du compteur d'avertissements de la barre d'état.

## PDF numérisés : les rendre modifiables {#ocr}

Quand un PDF est une numérisation, l'éditeur propose **Rendre modifiable**. Choisissez la langue de l'OCR et il reconnaît le texte puis recharge le résultat comme nouveau document de base. Cela réinitialise votre historique d'annulation, et l'éditeur vous prévient avant de commencer. Ensuite, les mots reconnus se modifient comme n'importe quel autre texte. L'OCR nécessite le moteur d'OCR sur votre serveur, le même que celui de l'outil [OCR PDF](/fr/tools/pdf/ocr-pdf).

## Comparer {#compare}

Choisissez **Comparer avec un autre PDF** dans la barre du haut, puis sélectionnez un second PDF sur votre appareil. Il reste dans votre navigateur et n'est jamais téléversé, et un PDF protégé par mot de passe demande son mot de passe. Le document ouvert est comparé tel qu'il a été ouvert, sans vos modifications non enregistrées. Les deux documents défilent et zooment ensemble côte à côte, page par page. **Différences** superpose en rouge une différence au pixel, et la liste **Modifications** montre les changements de texte mot à mot et saute à chacun. Quand le nombre de pages diffère, les pages sans équivalent comptent comme modifiées.

## Brouillons et récupération {#drafts}

Votre travail est enregistré dans l'IndexedDB du navigateur environ une seconde et demie après chaque modification : le fichier d'origine, les modifications et les images que vous avez ajoutées. Si l'onglet se ferme, si le navigateur plante ou si la session du serveur expire, la page d'accueil de PDF Editor propose de le restaurer, et l'éditeur redémarre la session de lui-même à partir de l'original stocké.

- Les brouillons restent dans ce navigateur uniquement, un par fichier, et la page d'accueil liste les cinq plus récents.
- Un document dont l'original et les fichiers ajoutés dépassent 150 Mo n'a pas de brouillon.
- Les certificats et leurs mots de passe ne sont jamais écrits dans un brouillon.
- Fermez sans enregistrer, et le brouillon est supprimé.
- Les sessions sur le serveur sont supprimées quand vous fermez l'onglet, et expirent après [`PDF_EDITOR_SESSION_TTL_HOURS`](/fr/guide/configuration#processing-limits) d'inactivité.

Annuler et rétablir couvrent chaque action, et l'historique survit aux enregistrements.

## Mobile {#mobile}

Sur un téléphone, les mêmes fonctionnalités se trouvent derrière une barre du bas qui ouvre des feuilles pour les outils, les pages, les panneaux et les propriétés. Pincez pour zoomer et faites glisser avec deux doigts pour déplacer la vue. Un doigt dessine quand un outil de dessin est actif et fait défiler sinon. La sélection tactile a de plus grandes poignées, et un appui long sur un objet ouvre son menu (copier, dupliquer, supprimer, commenter, ordre).

## Raccourcis clavier {#shortcuts}

Ctrl correspond à Cmd sur Mac. Les raccourcis sont ignorés pendant la saisie dans un champ ou quand une boîte de dialogue est ouverte.

| Raccourci | Action |
|---|---|
| Ctrl+Z | Annuler |
| Ctrl+Maj+Z ou Ctrl+Y | Rétablir |
| Ctrl+F | Rechercher dans le document |
| Ctrl+H (Cmd+Option+F sur Mac) | Rechercher et remplacer |
| Page Down, Page Up | Page suivante, page précédente |
| Début, Fin | Première, dernière page |
| `+` ou `=`, `-` | Zoom avant, zoom arrière |
| `0` | Ajuster à la page |
| Ctrl+Alt+1 | Taille réelle |
| Ctrl+Alt+2 | Ajuster à la largeur |
| Tab, Maj+Tab | Sélectionner l'objet suivant, précédent de la page (outil Sélection) |
| Entrée | Modifier l'objet sélectionné, comme une zone de texte |
| Touches fléchées | Déplacer la sélection de 1 point (10 avec Maj) |
| Suppr ou Retour arrière | Supprimer la sélection |
| Ctrl+C, Ctrl+X, Ctrl+V | Copier, couper, coller. Coller une image depuis le presse-papiers du système l'ajoute comme image |
| Ctrl+D | Dupliquer la sélection |
| Ctrl+A | Sélectionner tous les objets de la page (outil Sélection) |
| Échap | Effacer la sélection, fermer un menu ou annuler ce que vous dessinez |
| Entrée (pendant le tracé d'une forme ou d'une mesure) | Terminer la figure |
| Retour arrière (pendant le tracé) | Retirer le dernier point |
| Entrée, Suppr, Échap (outil Formulaire) | Modifier, supprimer ou désélectionner le champ choisi |
| Maj pendant le glissement | Conserver les proportions, ou aimanter la rotation à 15 degrés |
| Ctrl pendant le glissement | Désactiver l'aimantation |
| Alt pendant le glissement (outil Sélection) | Forcer une zone de sélection au lieu de sélectionner du texte |

## Limites et fonctionnalités non prises en charge {#limits}

- **La modification du texte se fait par segment.** Il n'y a pas de réorganisation des paragraphes. Les longues modifications passent par une nouvelle zone de texte.
- **Le JavaScript des formulaires ne s'exécute pas.** Les champs calculés, la validation et les actions restent dans le fichier mais ne sont pas exécutés. Les valeurs que vous saisissez sont enregistrées telles quelles.
- **Les formulaires XFA ne peuvent pas être remplis.** L'éditeur affiche les champs AcroForm du document quand il en a, et indique quand seul du XFA est présent.
- **La confiance dans les signatures n'est pas vérifiée.** Le panneau Signatures indique seulement l'intégrité et les modifications, sans vérification de chaîne de certificats, de révocation ni d'horodatage, et sans accès réseau.
- **Certaines fonctionnalités du document ne survivent pas à un enregistrement.** Le JavaScript au niveau du document, un `/OpenAction`, les portfolios PDF et les dates des pièces jointes sont supprimés. Les destinations nommées sont écrites comme des destinations de page explicites. Les signets, étiquettes de page, métadonnées, XMP, contenu optionnel, préférences d'affichage et fichiers intégrés sont conservés.
- **PDF balisés.** Les balises de structure peuvent ne plus correspondre aux pages modifiées, et les notes d'enregistrement le signalent. La remise en conformité d'accessibilité est hors du périmètre.
- **Le texte inséré utilise les polices fournies.** Le texte que vous ajoutez ou retapez ne peut utiliser que la police intégrée d'origine (pour les segments existants) ou les polices dont dispose le serveur : Noto Sans, Serif, Mono et Sans CJK, plus l'arabe, l'hébreu, le dévanagari, le bengali et le thaï, et les polices standard Helvetica, Times et Courier. Une police qui n'est pas installée est remplacée par la plus proche, avec un avis.
- **Les limites** sur les pages, les objets, la taille des fichiers ajoutés et les sessions ouvertes sont définies par votre administrateur. Les pages sont plafonnées à 2 000 par défaut.
- La collaboration en temps réel n'est pas prise en charge.

## Notes d'auto-hébergement {#self-hosting}

- **Polices.** L'image inclut l'ensemble de polices Noto que l'éditeur utilise, installé sous `/usr/share/fonts`. Si vous construisez votre propre image, installez Noto Sans, Noto Serif, Noto Sans Mono, les familles CJK et les polices d'écriture ci-dessus, ou faites pointer `PDF_EDITOR_FONT_DIRS` vers les répertoires qui les contiennent. Les polices manquantes se dégradent en polices standard avec un avertissement, elles ne font pas échouer un enregistrement.
- **Signature.** La signature par certificat et la validation des signatures s'exécutent dans l'environnement Python du serveur, fourni dans l'image.
- **OCR.** Rendre modifiable utilise le même moteur d'OCR que les outils d'OCR.
- **Limites et sessions.** Les variables `PDF_EDITOR_*` de [Configuration](/fr/guide/configuration#processing-limits) définissent les limites de pages, d'objets, de fichiers ajoutés et de document d'édition, le nombre de sessions qu'un utilisateur peut garder ouvertes, la durée d'une session inactive et les endroits où les polices sont cherchées.
- **Autorisations.** L'éditeur est soumis aux mêmes règles d'accès aux outils que les autres outils PDF : un rôle sans accès à l'outil PDF Editor ne peut ni ouvrir ni enregistrer.
- **Stockage.** Les sessions et leurs fichiers ajoutés se trouvent dans votre stockage d'objets configuré et sont supprimés par le nettoyage une fois expirés.
