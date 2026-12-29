# La Papeterie Launcher

Le launcher Minecraft de **La Papeterie** ([la-papeterie.fr](https://la-papeterie.fr)). Il installe Minecraft, les mods et la configuration de chaque serveur, puis lance le jeu en un clic avec ton compte La Papeterie.

Disponible sur **Windows**, **macOS** et **Linux**.

## À quoi ça sert ?

- Tout installer automatiquement : Minecraft, Java, les mods et les réglages de l'instance.
- Jouer sur les serveurs de La Papeterie avec un seul compte, le même que sur le site.
- Voir tes amis, ce qu'ils font, et les rejoindre en un clic.
- Changer ton skin.
- Rester à jour sans rien faire.

## Installation

Télécharge la dernière version depuis la page **Launcher** du site, ou depuis les [Releases](https://github.com/Yahiito/YS-Launcher-V2/releases/latest).

| Système | Fichier |
| --- | --- |
| Windows 10 / 11 | `la-papeterie-launcher-setup-<version>.exe` |
| macOS Apple Silicon (M1 et plus récents) | `la-papeterie-launcher-<version>-mac-arm64.dmg` |
| macOS Intel | `la-papeterie-launcher-<version>-mac-x64.dmg` |
| Linux 64 bits | `la-papeterie-launcher-<version>-linux-x86_64.AppImage` |

**Windows** : lance l'installeur et choisis « pour tous les utilisateurs » ou « juste pour moi », ainsi que le dossier. Si « Windows a protégé votre ordinateur » s'affiche, clique sur *Informations complémentaires* puis *Exécuter quand même*.

**macOS** : ouvre le `.dmg` et glisse le launcher dans *Applications*. La première fois, fais clic droit › *Ouvrir*, car l'application n'est pas signée.

**Linux** : rends l'AppImage exécutable, puis lance-la :

```bash
chmod +x la-papeterie-launcher-*-linux-x86_64.AppImage
./la-papeterie-launcher-*-linux-x86_64.AppImage
```

Sur certaines distributions récentes, il faut installer FUSE 2 (`libfuse2`, ou `libfuse2t64` sur Ubuntu et Debian).

## Connexion

Connecte-toi avec ton compte du site. Tu n'en as pas ? Crée-le directement depuis le launcher. Tu peux ajouter plusieurs comptes et passer de l'un à l'autre dans l'onglet **Comptes**.

## Jouer

1. Choisis une **instance** dans la liste (version de Minecraft, loader et statut du serveur sont affichés).
2. Si l'instance est verrouillée, clique sur la demande d'accès : un administrateur te répondra.
3. Coche ou décoche les **mods optionnels** (tout est coché par défaut, tu peux tout cocher ou décocher d'un coup).
4. Clique sur **JOUER**. Au premier lancement, le téléchargement peut prendre quelques minutes.

Le launcher ne vérifie que les fichiers du pack (mods, etc.) : tes options, tes mondes, tes captures d’écran et tes réglages personnels ne sont pas touchés.

Sous les mods optionnels, l’accueil affiche les **nouvelles de l’instance** choisie (les messages épinglés en haut) ; les nouvelles du launcher, pour tous les serveurs, restent à droite. « Lire la suite » déplie un texte long.

La fenêtre du jeu s'appelle « La Papeterie - nom de l'instance ». Pendant le lancement, le launcher est verrouillé pour éviter les erreurs.

## Amis et skin

- **Amis** : tu vois ce que font tes amis (en jeu, sur le launcher, en ligne). Le bouton **Rejoindre** sélectionne la même instance qu'eux.
- **Skin** : aperçu en 3D et envoi d'un skin PNG (64 × 64 ou 64 × 32), le même sur le site et en jeu.

## Paramètres

Tu peux régler la mémoire (RAM), la résolution, le Java utilisé, les arguments Java, ce que fait le launcher après le lancement, et activer ou non le statut Discord. Les réglages par défaut conviennent à la plupart des joueurs.

## Mises à jour

Le launcher se met à jour tout seul :

- Au démarrage, il cherche une nouvelle version et affiche une **barre de progression** (pourcentage, taille et vitesse).
- Une petite fenêtre d'installation s'ouvre, puis le launcher se rouvre tout seul. Tes réglages sont conservés.
- Si une version sort pendant que le launcher est ouvert, un bouton **Cliquer ici pour installer** apparaît en bas à gauche.
- Tu peux lancer la recherche quand tu veux avec le bouton **Vérifier les mises à jour** (ou la touche **F5**).
- Si la mise à jour échoue ou prend trop de temps, le launcher démarre quand même.

Sous Windows, si le launcher est installé pour tous les utilisateurs, une demande d'autorisation peut apparaître.

## Problèmes fréquents

- **Le jeu ne se lance pas ou plante** : un rapport de plantage est enregistré, ouvre-le depuis le launcher (bouton **Dossier des rapports**) et envoie-le-nous.
- **Le jeu manque de mémoire ou rame** : augmente la RAM dans les **Paramètres**.
- **« Pas d'accès » à une instance** : fais une demande d'accès depuis le launcher.
- **Impossible de vérifier les mises à jour** : vérifie ta connexion, puis réessaie avec **Vérifier les mises à jour**.
- **Linux : l'AppImage ne démarre pas** : installe FUSE 2 (voir plus haut).
- **Tu ne peux pas te connecter au serveur** : lance toujours le jeu depuis le launcher, et avec ton propre pseudo.

## Liens utiles

- Site : [la-papeterie.fr](https://la-papeterie.fr)
- Téléchargements : [Releases](https://github.com/Yahiito/YS-Launcher-V2/releases/latest)

Un projet de La Papeterie par Yahiito.
