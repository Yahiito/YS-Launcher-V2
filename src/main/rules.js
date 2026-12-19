"use strict";

/*
 * Regles « a verifier / a ignorer » d'une instance.
 *
 * Une regle = { path, action: "verify" | "ignore", clean?: bool, seed?: bool }.
 *  - path : fichier ou dossier relatif a l'instance (barres / ou \, "/" final facultatif).
 *  - verify : le launcher compare et retablit le fichier (telechargement si absent ou different).
 *  - ignore : le launcher n'y touche jamais (ni ecrasement, ni suppression).
 *  - clean (verify, dossiers) : les fichiers en trop (absents du serveur) y sont supprimes.
 *  - seed (ignore) : un fichier du serveur absent en local est telecharge une seule fois, jamais ecrase ensuite.
 *
 * La regle la plus precise gagne (le plus de segments de chemin). Egalite sur le meme chemin : « ignore ».
 * Aucun chemin ne correspond : ignore. « mods » est verifie (et nettoye) tant qu'aucune regle ne le remplace.
 * Les comparaisons ignorent la casse (Windows et macOS ne la distinguent pas).
 */

const DEFAULT_RULES = [{ path: "mods", action: "verify", clean: true }];

/* Chemin relatif propre en minuscules, ou null s'il est dangereux (.., absolu, lecteur, octet nul, vide). */
function normalizePath(input) {
  if (typeof input !== "string" || input.includes("\0")) return null;
  const parts = input.replace(/\\/g, "/").split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0) return null;
  if (input.replace(/\\/g, "/").startsWith("/") || /^[a-z]:/i.test(parts[0])) return null;
  if (parts.some((part) => part === ".." || /[<>:"|?*]/.test(part))) return null;
  return parts.join("/");
}

const lower = (text) => text.toLowerCase();

/* Valide les regles. Les invalides sont ecartees et signalees dans `problems`, sans jamais arreter le launcher. */
function compileRules(list) {
  const problems = [];
  const byPath = new Map();

  const add = (rule, isDefault) => {
    const clean = normalizePath(rule?.path);
    if (!clean) return problems.push(`Regle ignoree (chemin invalide) : ${JSON.stringify(rule?.path)}`);
    if (rule.action !== "verify" && rule.action !== "ignore") return problems.push(`Regle ignoree (action inconnue) : ${rule.path}`);
    const key = lower(clean);
    const previous = byPath.get(key);
    // Meme chemin : « ignore » l'emporte entre regles explicites ; une regle explicite remplace une regle par defaut.
    if (previous && !previous.isDefault && !isDefault) {
      if (previous.action === "ignore") return;
      if (rule.action !== "ignore") return;
    }
    if (previous && !previous.isDefault && isDefault) return;
    byPath.set(key, {
      path: clean,
      key,
      depth: key.split("/").length,
      action: rule.action,
      clean: rule.action === "verify" && rule.clean === true,
      seed: rule.action === "ignore" && rule.seed === true,
      isDefault
    });
  };

  for (const rule of DEFAULT_RULES) add(rule, true);
  for (const rule of Array.isArray(list) ? list : []) add(rule, false);
  return { rules: [...byPath.values()], problems };
}

/* Regle la plus precise pour un fichier, ou null (donc ignore). `path` doit etre deja normalise en minuscules. */
function matchRule(compiled, key) {
  let best = null;
  for (const rule of compiled.rules) {
    if (key !== rule.key && !key.startsWith(`${rule.key}/`)) continue;
    if (!best || rule.depth > best.depth) best = rule;
  }
  return best;
}

/* { action, clean, seed, rule } pour un chemin ; chemin dangereux ou sans regle : ignore. */
function resolve(compiled, path) {
  const clean = normalizePath(path);
  if (!clean) return { action: "ignore", clean: false, seed: false, rule: null, invalid: true };
  const rule = matchRule(compiled, lower(clean));
  if (!rule) return { action: "ignore", clean: false, seed: false, rule: null };
  return { action: rule.action, clean: rule.clean, seed: rule.seed, rule: rule.path };
}

/* Garde du manifeste du serveur les fichiers verifies (+ les « seed » absents en local, via `existsLocally`). */
function filterManifest(files, compiled, existsLocally = () => true) {
  const kept = [];
  for (const file of files) {
    const result = resolve(compiled, file.path);
    if (result.invalid) continue;
    if (result.action === "verify") kept.push(file);
    else if (result.seed && !existsLocally(file.path)) kept.push(file);
  }
  return kept;
}

/* Fichiers locaux a supprimer : verifies, dans un dossier « clean », et absents du manifeste filtre. */
function extraFiles(localPaths, manifestPaths, compiled) {
  const wanted = new Set();
  for (const path of manifestPaths) {
    const clean = normalizePath(path);
    if (clean) wanted.add(lower(clean));
  }
  const extra = [];
  for (const path of localPaths) {
    const result = resolve(compiled, path);
    if (result.invalid || result.action !== "verify" || !result.clean) continue;
    if (!wanted.has(lower(normalizePath(path)))) extra.push(path);
  }
  return extra;
}

/* Dossiers racines a parcourir pour le nettoyage : ceux des regles verify + clean. */
function cleanRoots(compiled) {
  return compiled.rules.filter((rule) => rule.action === "verify" && rule.clean).map((rule) => rule.path);
}

module.exports = { DEFAULT_RULES, normalizePath, compileRules, resolve, filterManifest, extraFiles, cleanRoots };
