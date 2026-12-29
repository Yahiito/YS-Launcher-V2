# Journal

## 2026-12-20 — Envoi depuis un dossier surveillé (admins), en cours
- Fait : analyse du dossier local et calcul des ajouts, modifications et suppressions (`src/main/publish.js`, tests `npm test`).
- Reste : connexion admin et envoi (en attente de l'API du site), écran dans le launcher, essai sur « Test ArdaCraft ».
- Aucune release.

## 2026-12-20 — Envoi depuis un dossier : écran « Fichiers » (admins)
- Fait : connexion par l'API admin du site (jeton en mémoire seulement), aperçu, envoi avec confirmation, suppressions confirmées à part, surveillance du dossier.
- Testé : contre une fausse API et avec de faux dialogues. PAS testé avec une vraie connexion admin ni sur « Test ArdaCraft ».
- Aucune release.

## 2026-12-20 — Version 1.0.33 prête, pas encore publiée
- Vérifié : 25 tests, démarrage de l'application sur un profil vide jusqu'à l'écran de connexion.
- En attente : confirmation directe de Yahiito avant la release.

## 2026-12-20 — Version 1.0.33 publiée (confirmée par Yahiito)
- Onglet « Fichiers » pour les admins. PAS essayé contre le vrai site.

## 2026-12-20 — Onglet « Fichiers » : liste des instances vide
- Constat : liste vide puis « Instance inconnue. » ; le message d'erreur était masqué. Cause côté site pas encore identifiée.
- Fait : erreur affichée (réessai en recliquant sur « Fichiers »), boutons désactivés sans instance. Pas encore publié.

## 2026-12-20 — Version 1.0.34 publiée (confirmée par Yahiito)
- Onglet « Fichiers » : erreur détaillée, boutons désactivés sans instance, une seule connexion à la fois. Cause de la liste vide non confirmée.

## 2026-12-20 — Migration lapepterie.com -> la-papeterie.fr (préparée, non publiée)
- Le launcher teste au démarrage la-papeterie.fr puis lapepterie.com et garde la première adresse qui répond comme le vrai site (page de connexion, sans identifiant). Ancienne adresse en secours.
- À faire : attendre que le nouveau site réponde, vérifier la connexion dessus, publier AVANT le 4 janvier 2027 (confirmation de Yahiito), puis mettre à jour les liens du README.

## 2026-12-20 — Version 1.0.35 publiée (confirmée par Yahiito)
- Le launcher utilise la-papeterie.fr (lapepterie.com en secours). Connexion admin et envoi sur Test ArdaCraft : pas testés avec un vrai compte.

## 2026-12-22 — Envoi vers le serveur de jeu (FTP BoxToPlay), non publié
- Onglet « Fichiers » > « Serveur de jeu » : mods (jars à la racine) et config sur case cochée (jamais de suppression, clé lapapeterie_acces jamais envoyée). Tout le reste est interdit dans le code.
- FTPS explicite d'abord ; sinon accord demandé avant d'envoyer en clair. Certificat non vérifiable : accord demandé, empreinte retenue. Mot de passe chiffré avec safeStorage, jamais renvoyé à la page.
- Envoi sous nom temporaire puis renommage ; en cas d'échec, retour à l'état de départ vérifié par une liste du serveur. Nouvelle dépendance : basic-ftp 6.2.6 (MIT).
- Même nom et même taille sans envoi mémorisé : listé « non vérifié » (config de moins de 1 Mo : comparée pour de vrai).
- Testé avec un faux serveur FTP local seulement. Pas testé : vrai serveur BoxToPlay, gros fichiers, macOS/Linux.
- README inchangé : Yahiito en a fait retirer les fonctions admin.
- Connexion : hôte, nom d’utilisateur, mot de passe et port à saisir, rien de prérempli. Case « Se souvenir sur ce PC » décochée par défaut ; cochée, tout est gardé dans un seul bloc chiffré (bouton « Oublier »).

## Version 1.0.36 publiée (confirmée par Yahiito)
- Envoi vers le serveur de jeu par FTP (admins). Publiée sans essai sur le vrai serveur BoxToPlay.

## 2026-12-22 — Serveur de jeu : une connexion par instance, dossier parent (non publié)
- Chaque instance (nom de dossier du site) a sa connexion, son dossier, son certificat et ses empreintes ; l'aperçu d'une instance ne peut pas être envoyé vers une autre. La connexion unique de la 1.0.36 est à rattacher ou effacer à la main.
- On choisit le dossier parent : mods, config, kubejs, defaultconfigs, datapacks… vont à la racine, avec une case par dossier. Refusés : mondes (nom, contenu ou level-name), logs, crash-reports, backups, libraries, versions, saves, noms en « . », types de fichiers dangereux. Fichiers à la racine non envoyés. Suppressions : jars de mods seulement.
- Hors mods, on ne refuse que les types dangereux (pas la liste blanche du site, sinon les scripts .js de kubejs seraient bloqués).
- Pas testé : vrai serveur BoxToPlay.
- Chemins des dossiers gardés par instance et par destination (indépendants de « Se souvenir » et « Oublier ») ; « Choisir le dossier » s’ouvre sur le dernier ; dossier disparu signalé.

## Version 1.0.37 publiée (confirmée par Yahiito)
- Serveur de jeu : connexion et dossier par instance, envoi du dossier parent. Publiée sans essai sur le vrai serveur BoxToPlay.

## 2026-12-29 — Nouvelles par instance (non publié)
- Accueil : nouvelles de l’instance choisie (launcher/news-launcher/news-instances.json : { instance: [ {title, content, author, publish_date m-d-Y, date, pinned} ] }), épinglées en haut, dans un bloc à part sous les mods optionnels ; les globales restent à droite. Un bloc vide est caché. À date égale : ordre du fichier des instances (récente en premier). Fichier absent : rien de signalé.
- HTML des nouvelles reconstruit par liste blanche (src/renderer/news.js), liens http(s) ouverts dans le navigateur.
- Testé avec un faux site local seulement ; le format réel du site n’a pas été vérifié.

## Version 1.0.38 publiée (Yahiito : « Fais toi tout », publiée depuis la session La Papeterie)
- Nouvelles par instance sous les mods optionnels, dates en français, HTML nettoyé.
- Le vrai news-instances.json est en ligne avec 5 nouvelles pour Minecolonie. Il a été déposé à la main : la page « Publier une news » du site ne gère encore que les nouvelles globales (branche news-instances du site, non testée, non mise en ligne).
- À droite : amis et nouvelles du launcher, toujours affichés (« Pas de nouvelle pour le moment. » sinon), y compris dans la plus petite fenêtre ; au milieu : l’instance puis ses nouvelles.

## Version 1.0.39 publiée (confirmée par Yahiito)
- Amis et nouvelles du launcher restent à droite, y compris en petite fenêtre et sans nouvelle globale.
