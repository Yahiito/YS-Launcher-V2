"use strict";

/*
 * Choix de l'adresse du site au demarrage (migration lapepterie.com -> la-papeterie.fr).
 * On essaie les adresses dans l'ordre et on garde la premiere qui repond comme le vrai site : une reponse JSON
 * de la page de connexion avec un POST vide (elle exige la base de donnees, donc une copie incomplete du site
 * est refusee). Aucun identifiant n'est envoye. Si aucune ne repond, on garde la premiere de la liste.
 */

const PROBE_TIMEOUT_MS = 8000;

async function siteWorks(webBase, fetchImpl) {
  try {
    const response = await fetchImpl(`${webBase}/auth.php`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: "{}",
      redirect: "error",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS)
    });
    const data = await response.json();
    // Reponse normale du site a une connexion vide : 400 et un message d'identifiant incorrect.
    return response.status === 400 && typeof data?.error === "string" && data.error !== "Erreur serveur.";
  } catch {
    return false;
  }
}

/* `bases` : [{ web, launcher }] dans l'ordre de preference. Retourne l'entree choisie. */
async function pickSite(bases, fetchImpl = fetch) {
  for (const base of bases) {
    if (await siteWorks(base.web, fetchImpl)) return base;
  }
  return bases[0];
}

module.exports = { pickSite, siteWorks };
