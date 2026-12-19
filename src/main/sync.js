"use strict";

/* Nettoyage et cache d'empreintes d'une instance (utilise les regles de rules.js). */

const fs = require("fs");
const path = require("path");
const { extraFiles, cleanRoots, normalizePath, filterManifest } = require("./rules");

const MAX_FILES = 50000;

/* Fichiers reguliers sous `dir` (chemins relatifs a `root`, en "/"). Les liens symboliques ne sont jamais suivis. */
function walkFiles(root, dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (out.length >= MAX_FILES) break;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walkFiles(root, full, out);
    else if (entry.isFile()) out.push(path.relative(root, full).split(path.sep).join("/"));
  }
  return out;
}

/* Vrai si `target` est bien a l'interieur de `root` (apres resolution). */
function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/*
 * Supprime, dans les seuls dossiers « verify + clean », les fichiers absents du manifeste filtre.
 * Retourne la liste des fichiers supprimes (chemins relatifs).
 */
function cleanExtraFiles(instanceRoot, compiled, manifestPaths) {
  const local = [];
  for (const rootRule of cleanRoots(compiled)) {
    const base = path.join(instanceRoot, ...rootRule.split("/"));
    if (!isInside(instanceRoot, base)) continue;
    // La regle peut viser un fichier unique : on le traite aussi.
    let stat = null;
    try {
      stat = fs.lstatSync(base);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isFile()) local.push(rootRule);
    else walkFiles(instanceRoot, base, local);
  }
  const removed = [];
  for (const relative of extraFiles([...new Set(local)], manifestPaths, compiled)) {
    const full = path.join(instanceRoot, ...relative.split("/"));
    if (!isInside(instanceRoot, full)) continue;
    try {
      if (!fs.lstatSync(full).isFile()) continue;
      fs.unlinkSync(full);
      removed.push(relative);
    } catch {
      // fichier verrouille ou deja parti : on continue
    }
  }
  return removed;
}

/* ---------- Cache d'empreintes : [taille, date de modification, sha1] par fichier ---------- */

function loadHashCache(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data && data.v === 1 && data.files && typeof data.files === "object" ? data.files : {};
  } catch {
    return {};
  }
}

function saveHashCache(file, files) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ v: 1, files }));
    fs.renameSync(temp, file);
  } catch {
    // cache facultatif
  }
}

function cacheKey(instanceName, relative) {
  return `${instanceName}/${normalizePath(relative) || relative}`.toLowerCase();
}

/* Le fichier local est-il, d'apres le cache, identique a celui du serveur ? (meme taille, date et empreinte) */
function isCached(cache, instanceName, instanceRoot, file) {
  const entry = cache[cacheKey(instanceName, file.path)];
  if (!Array.isArray(entry) || entry.length !== 3 || !file.hash || entry[2] !== file.hash) return false;
  try {
    const stat = fs.statSync(path.join(instanceRoot, ...file.path.split("/")));
    return stat.size === entry[0] && Math.floor(stat.mtimeMs) === entry[1] && (!Number(file.size) || stat.size === Number(file.size));
  } catch {
    return false;
  }
}

/* Memorise les fichiers verifies (apres un lancement reussi) : taille et date actuelles + empreinte du serveur. */
function rememberFiles(cache, instanceName, instanceRoot, files) {
  const next = {};
  const prefix = `${instanceName}/`.toLowerCase();
  for (const key of Object.keys(cache)) if (!key.startsWith(prefix)) next[key] = cache[key];
  for (const file of files) {
    if (!file.hash) continue;
    try {
      const stat = fs.statSync(path.join(instanceRoot, ...file.path.split("/")));
      if (Number(file.size) > 0 && stat.size !== Number(file.size)) continue;
      next[cacheKey(instanceName, file.path)] = [stat.size, Math.floor(stat.mtimeMs), file.hash];
    } catch {
      // absent : rien a memoriser
    }
  }
  return next;
}

/*
 * Prepare une instance a regles : fichiers a verifier, nettoyage des fichiers en trop, et ceux a relire
 * (les autres sont deja connus du cache). `mapped` = manifeste du serveur (mods optionnels deja deplaces).
 */
function prepareVerified({ compiled, mapped, instanceName, instanceRoot, hashFile }) {
  const exists = (relative) => fs.existsSync(path.join(instanceRoot, ...relative.split("/")));
  const verified = filterManifest(mapped, compiled, exists);
  const removed = cleanExtraFiles(instanceRoot, compiled, verified.map((file) => file.path));
  const hashCache = loadHashCache(hashFile);
  const toCheck = verified.filter((file) => !isCached(hashCache, instanceName, instanceRoot, file));
  return { verified, removed, toCheck, hashCache };
}

module.exports = { prepareVerified, cleanExtraFiles, loadHashCache, saveHashCache, isCached, rememberFiles };
