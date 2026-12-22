"use strict";

/*
 * Envoi d'un dossier local vers une instance du site (admins) : analyse du dossier et calcul des differences.
 * Aucune connexion ici. Les limites reprennent celles de la page « Fichiers des instances » du site,
 * qui reste seule juge : ce module evite seulement d'envoyer ce qu'elle refuserait.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { compileRules, resolve, normalizePath } = require("./rules");

const MAX_SIZE = 1024 * 1024 * 1024;
const ALLOWED = new Set(["jar", "zip", "json", "json5", "png", "jpg", "jpeg", "toml", "cfg", "conf", "properties", "txt", "yml", "yaml", "xml", "ogg", "mcmeta", "lang", "nbt", "snbt", "dat", "csv", "glsl", "fsh", "vsh"]);
const FORBIDDEN = new Set(["php", "php3", "php4", "php5", "php7", "php8", "phtml", "phar", "pht", "htaccess", "htpasswd", "cgi", "pl", "py", "sh", "bash", "exe", "bat", "cmd", "com", "asp", "aspx", "jsp", "ini"]);
const SEGMENT = /^[\p{L}\p{N} _.+()[\]@,'-]+$/u;

/* Fichiers personnels : jamais envoyes ni supprimes, quelle que soit la configuration de l'instance. */
const PERSONAL = ["saves", "logs", "screenshots", "crash-reports", "options.txt", "optionsof.txt", "essential", "w-overflow"];

/* Raison du refus d'un chemin relatif, ou null. */
function refusal(relative, size) {
  const parts = relative.split("/");
  if (parts.some((part) => !SEGMENT.test(part) || part.length > 120 || /^ |[. ]$/.test(part))) return "nom refuse par le site";
  const pieces = parts[parts.length - 1].toLowerCase().split(".");
  if (pieces.length < 2 || !ALLOWED.has(pieces[pieces.length - 1]) || pieces.some((piece) => FORBIDDEN.has(piece))) return "type de fichier non autorise";
  if (size <= 0) return "fichier vide";
  if (size > MAX_SIZE) return "plus de 1 Go";
  return null;
}

/*
 * Ce que l'instance ignore n'est jamais envoye ni supprime. Avec des regles : tout ce qui n'est pas « verify ».
 * Sans regles (ancienne logique) : les chemins de la liste `ignored` et leur contenu.
 */
function ignoreFilter(instance) {
  const personal = (relative) => PERSONAL.includes(relative.toLowerCase().split("/")[0]);
  if (Array.isArray(instance?.rules) && instance.rules.length) {
    const compiled = compileRules([...instance.rules, { path: "mods-optional", action: "verify" }]);
    return (relative) => personal(relative) || resolve(compiled, relative).action !== "verify";
  }
  const ignored = (instance?.ignored || []).map((entry) => normalizePath(entry)?.toLowerCase()).filter(Boolean);
  return (relative) => {
    const key = relative.toLowerCase();
    return personal(relative) || ignored.some((entry) => key === entry || key.startsWith(`${entry}/`));
  };
}

function hashFile(file, algorithm) {
  return new Promise((done, fail) => {
    const hash = crypto.createHash(algorithm);
    fs.createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("error", fail).on("end", () => done(hash.digest("hex")));
  });
}

/* Fichiers du dossier local. Les liens symboliques et les fichiers caches (.xxx) sont laisses de cote. */
async function scanFolder(folder) {
  const files = [];
  async function walk(dir) {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        const stat = await fs.promises.stat(full);
        files.push({ path: path.relative(folder, full).split(path.sep).join("/"), full, size: stat.size });
      }
    }
  }
  await walk(folder);
  return files;
}

/*
 * Compare le dossier local au manifeste du site ({ path, size, hash: sha1 }).
 * Une suppression n'est proposee que dans un dossier de premier niveau PRESENT en local : choisir un dossier
 * qui ne contient que « mods » ne propose jamais d'effacer « config » ou « blueprints ».
 */
async function diffFolder(folder, remote, instance) {
  const isIgnored = ignoreFilter(instance);
  const local = await scanFolder(folder);
  const remoteByKey = new Map(remote.map((file) => [file.path.toLowerCase(), file]));
  const localKeys = new Set(local.map((file) => file.path.toLowerCase()));
  const tops = new Set(local.filter((file) => file.path.includes("/")).map((file) => file.path.split("/")[0].toLowerCase()));
  const result = { add: [], modify: [], remove: [], skipped: [], ignored: 0 };

  for (const file of local) {
    if (isIgnored(file.path)) {
      result.ignored += 1;
      continue;
    }
    const reason = refusal(file.path, file.size);
    if (reason) {
      result.skipped.push({ path: file.path, reason });
      continue;
    }
    const known = remoteByKey.get(file.path.toLowerCase());
    if (!known) result.add.push(file);
    else if (Number(known.size) !== file.size || (await hashFile(file.full, "sha1")) !== known.hash) {
      // On garde le nom du serveur (Linux distingue la casse) pour remplacer le fichier au lieu d'en creer un second.
      result.modify.push({ ...file, path: known.path });
    }
  }
  for (const file of remote) {
    const key = file.path.toLowerCase();
    if (localKeys.has(key) || isIgnored(file.path) || !tops.has(key.split("/")[0])) continue;
    result.remove.push({ path: file.path, size: Number(file.size) || 0 });
  }
  return result;
}

module.exports = { refusal, ignoreFilter, scanFolder, diffFolder, hashFile, FORBIDDEN };
