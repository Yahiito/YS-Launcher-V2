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
