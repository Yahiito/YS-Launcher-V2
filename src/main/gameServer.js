"use strict";

/*
 * Envoi vers le serveur de jeu (BoxToPlay) par FTP. Seuls les dossiers « mods » (jars a la racine) et, si
 * l'admin le coche, « config » (jamais de suppression) sont touches : mondes, server.properties, ops,
 * whitelist, bans, logs et sauvegardes sont hors de portee.
 *
 * Un envoi coupe ne doit rien casser : tout est d'abord envoye sous un nom temporaire (.lptmp) et controle ;
 * ensuite seulement les fichiers sont permutes par renommage, l'ancienne version etant gardee (.lpold)
 * jusqu'a la reussite complete. En cas d'echec, l'etat de depart est retabli.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Writable } = require("stream");
const { Client } = require("basic-ftp");
const { scanFolder, hashFile } = require("./publish");

const TEMP = ".lptmp";
const OLD = ".lpold";
/* Reglage propre au serveur (cle d'acces) : ni envoye ni remplace, meme avec « config » coche. Le mod lui-meme
   (mods/...jar) s'envoie normalement. */
const PROTECTED = /^config\/.*lapapeterie[-_ ]?acces/i;
/* Au-dela, un fichier de config de meme taille n'est pas retelecharge pour le comparer. */
const COMPARE_LIMIT = 1024 * 1024;

/* "mods", "config" ou null (chemin interdit). `includeConfig` : l'admin a coche « config ». */
function zone(relative, includeConfig) {
  if (typeof relative !== "string" || /[\x00-\x1f\\]/.test(relative)) return null;
  const parts = relative.split("/");
  if (parts.length < 2 || parts.some((part) => part === "" || part === "." || part === "..")) return null;
  const name = parts[parts.length - 1];
  if (name.endsWith(TEMP) || name.endsWith(OLD)) return null;
  if (parts[0] === "mods") return parts.length === 2 && /\.jar$/i.test(name) ? "mods" : null;
  if (parts[0] === "config") return includeConfig ? "config" : null;
  return null;
}

/* ---------- Connexion ---------- */

const CERT_ERRORS = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/i;

/*
 * FTPS explicite d'abord. `approve.plain()` est demande si le serveur refuse le chiffrement ;
 * `approve.certificate({ reason, fingerprint, changed })` si son certificat ne peut pas etre verifie
 * (sauf s'il est identique a `pinned`, deja accepte). Le mot de passe n'est envoye qu'apres ces controles.
 */
async function connectServer({ host, port, user, password }, { approve, pinned = null, timeout = 30000 }) {
  const client = new Client(timeout);
  try {
    await client.connect(host, port);
    let encrypted = false;
    let fingerprint = null;
    const options = { host, rejectUnauthorized: false };
    if (!/^[\d.]+$|:/.test(host)) options.servername = host;
    try {
      await client.useTLS(options);
      encrypted = true;
    } catch (error) {
      // Seul un refus explicite de AUTH TLS autorise a proposer une connexion en clair.
      if (!(Number(error.code) >= 400)) throw error;
      if (!(await approve.plain())) throw new Error("Connexion annulee : le serveur n'accepte pas le chiffrement.");
    }
    if (encrypted) {
      const socket = client.ftp.socket;
      if (!socket.authorized) {
        fingerprint = socket.getPeerCertificate()?.fingerprint256 || null;
        const reason = String(socket.authorizationError?.code || socket.authorizationError || "inconnue");
        if (!fingerprint || fingerprint !== pinned) {
          if (!(await approve.certificate({ reason, fingerprint, changed: Boolean(pinned) }))) throw new Error(`Connexion annulee : certificat du serveur non verifiable (${reason}).`);
        }
      }
    }
    await client.sendIgnoringError("OPTS UTF8 ON");
    await client.login(user, password);
    await client.useDefaultSettings();
    return { client, encrypted, fingerprint };
  } catch (error) {
    client.close();
    if (Number(error.code) === 530) throw new Error("Identifiant ou mot de passe refuse par le serveur.");
    if (CERT_ERRORS.test(String(error.code || ""))) throw new Error(`Certificat du serveur refuse (${error.code}).`);
    throw error;
  }
}

/* ---------- Comparaison ---------- */

/* Fichiers locaux de mods/ (et config/). Les liens symboliques sont ignores. */
async function scanLocal(folder, includeConfig) {
  const files = [];
  const skipped = [];
  for (const top of includeConfig ? ["mods", "config"] : ["mods"]) {
    const base = path.join(folder, top);
    let stat = null;
    try {
      stat = fs.lstatSync(base);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
    for (const file of await scanFolder(base)) {
      const relative = `${top}/${file.path}`;
      if (PROTECTED.test(relative)) skipped.push({ path: relative, reason: "reglage propre au serveur : jamais envoye" });
      else if (zone(relative, includeConfig)) files.push({ ...file, path: relative });
      else if (top === "config") skipped.push({ path: relative, reason: "nom refuse" });
    }
  }
  return { files, skipped };
}

/* Fichiers du serveur, seulement dans les dossiers ou l'on a quelque chose a comparer. */
async function listRemote(client, localFiles) {
  const root = await client.list();
  if (!root.some((entry) => entry.isDirectory && entry.name === "mods")) {
    throw new Error("Dossier « mods » introuvable a la racine du serveur : verifie le compte FTP.");
  }
  const directories = new Set(["mods", ...localFiles.map((file) => path.posix.dirname(file.path))]);
  const files = new Map();
  for (const directory of [...directories].sort()) {
    let entries = [];
    try {
      entries = await client.list(directory);
    } catch (error) {
      if (Number(error.code) !== 550 || directory === "mods") throw error; // dossier pas encore cree
    }
    for (const entry of entries) {
      if (!entry.isFile) continue; // ni dossiers, ni liens symboliques
      files.set(`${directory}/${entry.name}`, entry.size);
    }
  }
  return files;
}

async function remoteHash(client, relative) {
  const hash = crypto.createHash("sha1");
  await client.downloadTo(new Writable({ write(chunk, _, done) { hash.update(chunk); done(); } }), relative);
  return hash.digest("hex");
}

/*
 * `memory` : { chemin: { sha1, size } } des fichiers deja envoyes a ce serveur. Meme nom et meme taille sans
 * souvenir : les petits fichiers de config sont compares pour de vrai, les autres sont listes « non verifies ».
 */
async function diffServer(folder, client, { includeConfig = false, memory = {} } = {}) {
  const local = await scanLocal(folder, includeConfig);
  const remote = await listRemote(client, local.files);
  const byLower = new Map([...remote.keys()].map((name) => [name.toLowerCase(), name]));
  const result = { add: [], modify: [], remove: [], unverified: [], skipped: local.skipped, same: 0 };
  for (const file of local.files) {
    const existing = remote.has(file.path) ? file.path : byLower.get(file.path.toLowerCase());
    if (!existing) {
      result.add.push(file);
      continue;
    }
    const size = remote.get(existing);
    const known = memory[existing];
    const entry = { ...file, path: existing };
    let reference = null; // empreinte du fichier du serveur, si on la connait
    if (size !== file.size) {
      result.modify.push({ ...entry, reason: "taille differente" });
      continue;
    }
    if (existing.startsWith("config/") && size <= COMPARE_LIMIT) reference = await remoteHash(client, existing);
    else if (known && known.size === size) reference = known.sha1;
    if (!reference) result.unverified.push({ ...entry, reason: "meme taille, contenu non verifie" });
    else if (reference !== (await hashFile(file.full, "sha1"))) result.modify.push({ ...entry, reason: "contenu different" });
    else result.same += 1;
  }
  // Suppressions : seulement des jars de mods/, seulement si le dossier local contient des mods, et jamais un
  // fichier present chez nous mais refuse a l'envoi.
  const wanted = new Set([...local.files, ...local.skipped].map((file) => file.path.toLowerCase()));
  if (local.files.some((file) => file.path.startsWith("mods/"))) {
    for (const [name, size] of remote) {
      if (zone(name, false) === "mods" && !wanted.has(name.toLowerCase())) result.remove.push({ path: name, size });
    }
  }
  return result;
}

/* ---------- Envoi ---------- */

async function makeDirectories(client, relative) {
  const parts = path.posix.dirname(relative).split("/");
  for (let index = 1; index <= parts.length; index += 1) await client.sendIgnoringError(`MKD ${parts.slice(0, index).join("/")}`);
}

/*
 * `plan` : { files: [a envoyer], removals: [a supprimer] }. `reconnect()` rouvre une connexion pour annuler
 * proprement si la premiere est perdue. Retourne { sent, removed, memory } ; leve une erreur si rien n'a change.
 */
async function sendServer(client, plan, { includeConfig = false, onProgress = () => {}, reconnect = null } = {}) {
  const { files, removals } = plan;
  for (const file of files) if (!zone(file.path, includeConfig) || PROTECTED.test(file.path)) throw new Error(`Chemin interdit : ${file.path}`);
  for (const file of removals) if (zone(file.path, false) !== "mods") throw new Error(`Suppression interdite : ${file.path}`);

  let connection = client;
  async function live() {
    if (connection.closed && reconnect) connection = await reconnect();
    return connection;
  }

  const temps = [];
  const memory = {};
  const total = files.reduce((sum, file) => sum + file.size, 0);
  let done = 0;
  try {
    for (const file of files) {
      if (file.path.startsWith("config/")) await makeDirectories(connection, file.path);
      const temp = `${file.path}${TEMP}`;
      temps.push(temp);
      connection.trackProgress((info) => onProgress({ path: file.path, done: done + info.bytes, total }));
      await connection.uploadFrom(file.full, temp);
      connection.trackProgress();
      const received = await connection.size(temp);
      const size = fs.statSync(file.full).size;
      if (received !== size) throw new Error(`Envoi incomplet : ${file.path} (${received} octets sur ${size}).`);
      memory[file.path] = { size, sha1: await hashFile(file.full, "sha1") };
      done += file.size;
    }
  } catch (error) {
    connection.trackProgress();
    try {
      const open = await live();
      for (const temp of temps) await open.remove(temp, true);
    } catch {
      // connexion perdue : les fichiers .lptmp restants sont sans effet sur le serveur
    }
    throw new Error(`${error.message} Aucun fichier du serveur n'a ete modifie.`);
  }

  /* Taille de chaque fichier des dossiers concernes. */
  const affected = [...files, ...removals].map((file) => file.path);
  async function snapshot(open) {
    const map = new Map();
    for (const directory of new Set(affected.map((name) => path.posix.dirname(name)))) {
      for (const entry of await open.list(directory)) map.set(`${directory}/${entry.name}`, entry.size);
    }
    return map;
  }

  /* Chaque renommage est note AVANT d'etre demande : la connexion peut tomber apres qu'il a eu lieu. */
  const intents = [];
  const move = async (from, to) => {
    intents.push([from, to]);
    await connection.rename(from, to);
  };
  const backups = [];
  let before = null;
  try {
    before = await snapshot(connection);
    for (const file of files) {
      if (before.has(file.path)) {
        await connection.remove(`${file.path}${OLD}`, true);
        await move(file.path, `${file.path}${OLD}`);
        backups.push(`${file.path}${OLD}`);
      }
      await move(`${file.path}${TEMP}`, file.path);
    }
    for (const file of removals) {
      await connection.remove(`${file.path}${OLD}`, true);
      await move(file.path, `${file.path}${OLD}`);
      backups.push(`${file.path}${OLD}`);
    }
  } catch (error) {
    // Retour en arriere d'apres ce qui est reellement sur le serveur, puis verification.
    let wrong = affected;
    try {
      try {
        await connection.pwd();
      } catch {
        if (reconnect) connection = await reconnect();
      }
      let now = await snapshot(connection);
      for (const [from, to] of [...intents].reverse()) {
        if (!now.has(to) || now.has(from)) continue;
        try {
          await connection.rename(to, from);
          now.set(from, now.get(to));
          now.delete(to);
        } catch {
          // signale par la verification
        }
      }
      for (const temp of temps) await connection.remove(temp, true);
      now = await snapshot(connection);
      if (before) wrong = affected.filter((name) => now.get(name) !== before.get(name) || (now.has(`${name}${OLD}`) && !before.has(`${name}${OLD}`)));
    } catch {
      // serveur injoignable : rien ne peut etre affirme
    }
    const state = wrong.length
      ? ` ATTENTION : etat du serveur non confirme. A verifier avant de le redemarrer (les anciennes versions finissent par ${OLD}) : ${wrong.join(", ")}`
      : " L'etat de depart a ete retabli.";
    throw new Error(`${error.message}.${state}`);
  }
  const leftovers = [];
  for (const backup of backups) {
    try {
      await connection.remove(backup);
    } catch {
      leftovers.push(backup); // sans effet : l'extension .lpold n'est pas chargee par le jeu
    }
  }
  return { sent: files.length, removed: removals.length, memory, leftovers };
}

module.exports = { zone, connectServer, scanLocal, diffServer, sendServer };
