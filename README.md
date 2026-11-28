# Y&S Launcher V2

Launcher Minecraft de **La Papeterie** (lapepterie.com). Il installe Minecraft, les mods et la configuration de chaque serveur, puis lance le jeu en un clic avec ton compte La Papeterie.

Disponible sur **Windows**, **macOS** et **Linux**.

## Fonctionnalités

- **Un seul compte** : tu te connectes avec ton compte du site, et tu peux aussi créer un compte depuis le launcher.
- **Serveurs** : chaque instance s'affiche avec sa version, son loader (Forge, Fabric, NeoForge…), son image et son statut en direct.
- **Whitelist** : tu peux demander l'accès aux serveurs verrouillés, et les admins acceptent ou refusent les demandes directement dans le launcher.
- **Amis** : tu vois tes amis La Papeterie et ce qu'ils font (*En jeu sur Cobbleverse*, *Sur le Y&S Launcher*, *En ligne*…). Le bouton **Rejoindre** sélectionne la même instance qu'eux.
- **Présence sur le site** : tant que le launcher est ouvert, tes amis voient sur le site que tu es sur le launcher ou en jeu.
- **Skin** : aperçu en 3D et envoi d'un nouveau skin (PNG 64 × 64), le même sur le site et en jeu.
- **Paramètres** : RAM, résolution, Java personnalisé, arguments JVM, téléchargements simultanés et comportement après le lancement.
- **Statut Discord** : Discord affiche « Joue à Y&S Launcher » quand tu es dans les menus et « Joue à Cobbleverse » (ou l'instance lancée) quand tu es en jeu. Tu peux le désactiver dans les paramètres.
- **Mises à jour automatiques** : le launcher se met à jour tout seul au démarrage.

## Installation

Télécharge la dernière version depuis la page **Launcher** de la section Minecraft du site lapepterie.com, ou depuis les Releases de ce dépôt.

| Système | Fichier |
| --- | --- |
| Windows 10 / 11 | `ys-launcher-v2-setup-<version>.exe` |
| macOS Apple Silicon (M1 et plus récents) | `ys-launcher-v2-<version>-mac-arm64.dmg` |
| macOS Intel | `ys-launcher-v2-<version>-mac-x64.dmg` |
| Linux 64 bits | `ys-launcher-v2-<version>-linux-x86_64.AppImage` |

**Windows** : si « Windows a protégé votre ordinateur » s'affiche, clique sur *Informations complémentaires* puis sur *Exécuter quand même*.

**macOS** : ouvre le `.dmg` et glisse le launcher dans *Applications*. La première fois, fais clic droit › *Ouvrir*, car l'application n'est pas signée.

**Linux** : rends l'AppImage exécutable, puis lance-la :

```bash
chmod +x ys-launcher-v2-*-linux-x86_64.AppImage
./ys-launcher-v2-*-linux-x86_64.AppImage
```

Sur certaines distributions récentes, il faut installer FUSE 2 (`libfuse2` ou `libfuse2t64` sur Ubuntu et Debian).

## Comment ça marche

Le launcher utilise le site **lapepterie.com** pour tout : la connexion, la liste des serveurs et leur configuration, les nouvelles, la whitelist, les skins et les amis. Il n'y a rien d'autre à configurer : tu te connectes avec ton compte du site et tu joues.

## Développement

Il faut Node.js 22 ou plus récent.

```bash
npm install
npm start          # lance le launcher en mode développement
npm run build      # construit l'installateur du système courant dans dist/
```

Pour construire pour un système précis : `npx electron-builder --win`, `--mac` ou `--linux`.

### Structure

```
src/
  main/main.js         Processus principal : fenêtre, connexion, lancement du jeu, présence, mises à jour
  preload/preload.js   Pont sécurisé entre l'interface et le processus principal
  renderer/
    index.html         Interface
    styles.css         Thème (le même que la section Minecraft du site)
    renderer.js        Logique de l'interface
    assets/            Icônes, skin par défaut, moteur 3D du skin
.github/workflows/release.yml   Construction Windows, macOS et Linux, puis publication de la release
```

## Licence

Voir le champ `license` de `package.json`. Un projet de La Papeterie par Yahito.
