# La Papeterie Launcher

Launcher Minecraft de **La Papeterie** (lapepterie.com). Il installe Minecraft, les mods et la configuration de chaque serveur, puis lance le jeu en un clic avec ton compte La Papeterie.

Disponible sur **Windows**, **macOS** et **Linux**.

## Fonctionnalités

- **Un seul compte** : tu te connectes avec ton compte du site, et tu peux aussi créer un compte depuis le launcher.
- **Serveurs** : chaque instance s'affiche avec sa version, son loader (Forge, Fabric, NeoForge…), son image et son statut en direct.
- **Whitelist** : tu peux demander l'accès aux serveurs verrouillés, et les admins acceptent ou refusent les demandes directement dans le launcher.
- **Amis** : tu vois tes amis La Papeterie et ce qu'ils font (*En jeu sur Cobbleverse*, *Sur le launcher*, *En ligne*…). Le bouton **Rejoindre** sélectionne la même instance qu'eux.
- **Présence sur le site** : tant que le launcher est ouvert, tes amis voient sur le site que tu es sur le launcher ou en jeu.
- **Skin** : aperçu en 3D et envoi d'un nouveau skin (PNG 64 × 64), le même sur le site et en jeu.
- **Mods optionnels** : certains mods (comme Distant Horizons) sont proposés au lancement, dans des cases à cocher. Ils sont cochés par défaut, chacun décoche ceux qu’il ne veut pas (ou tout d’un coup). Tous les autres mods sont vérifiés : un mod qui n'est pas sur le serveur est retiré.
- **Connexion sécurisée au serveur** : à chaque lancement, le launcher récupère un jeton signé par le site et le donne au jeu. Le serveur (mod La Papeterie - Accès) refuse les joueurs qui n'ont pas lancé le jeu depuis le launcher ou qui utilisent le pseudo d'un autre.
- **Fenêtre du jeu** : elle s’appelle « La Papeterie - nom de l’instance » et porte l’icône du launcher, sauf si le pack règle son propre titre ou sa propre icône avec FancyMenu.
- **Paramètres** : RAM, résolution, Java personnalisé (sinon Java de l'instance, téléchargé au lancement s'il manque), arguments JVM, téléchargements simultanés et comportement après le lancement.
- **Statut Discord** : Discord affiche « Joue à La Papeterie Launcher » quand tu es dans les menus et « Joue à Cobbleverse » (ou l'instance lancée) quand tu es en jeu. Tu peux le désactiver dans les paramètres.
- **Mises à jour automatiques** : le launcher se met à jour tout seul au démarrage (et, si une version sort pendant qu’il est ouvert, un bouton en bas à gauche permet de l’installer ; un bouton « Vérifier les mises à jour » (ou F5) lance la recherche à tout moment), avec un écran de progression (pourcentage, taille et vitesse), puis une petite fenêtre d’installation sans aucune page à valider ; le launcher se rouvre tout seul, au même endroit et avec tes paramètres. Si la mise à jour échoue ou se bloque, le launcher démarre quand même (sous Windows, une demande d’autorisation peut apparaître s’il est installé pour tous les utilisateurs).

## Installation

Télécharge la dernière version depuis la page **Launcher** de la section Minecraft du site lapepterie.com, ou depuis les [Releases de ce dépôt](https://github.com/Yahiito/YS-Launcher-V2/releases/latest).

| Système | Fichier |
| --- | --- |
| Windows 10 / 11 | `la-papeterie-launcher-setup-<version>.exe` |
| macOS Apple Silicon (M1 et plus récents) | `la-papeterie-launcher-<version>-mac-arm64.dmg` |
| macOS Intel | `la-papeterie-launcher-<version>-mac-x64.dmg` |
| Linux 64 bits | `la-papeterie-launcher-<version>-linux-x86_64.AppImage` |

**Windows** : si « Windows a protégé votre ordinateur » s'affiche, clique sur *Informations complémentaires* puis sur *Exécuter quand même*.

**macOS** : ouvre le `.dmg` et glisse le launcher dans *Applications*. La première fois, fais clic droit › *Ouvrir*, car l'application n'est pas signée.

**Linux** : rends l'AppImage exécutable, puis lance-la :

```bash
chmod +x la-papeterie-launcher-*-linux-x86_64.AppImage
./la-papeterie-launcher-*-linux-x86_64.AppImage
```

Sur certaines distributions récentes, il faut installer FUSE 2 (`libfuse2` ou `libfuse2t64` sur Ubuntu et Debian).

## Comment ça marche

Le launcher utilise le site **lapepterie.com** pour tout : la connexion, la liste des serveurs et leur configuration, les nouvelles, la whitelist, les skins et les amis. Il n'y a rien d'autre à configurer : tu te connectes avec ton compte du site et tu joues.

## Licence

Voir le champ `license` de `package.json`. Un projet de La Papeterie par Yahito.
