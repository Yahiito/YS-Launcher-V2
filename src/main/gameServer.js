"use strict";

/*
 * Envoi vers le serveur de jeu (BoxToPlay) par FTP. On choisit le dossier PARENT (mods/, config/, kubejs/...) :
 * ses dossiers vont a la racine du serveur. Les mondes, logs, sauvegardes, bibliotheques, dossiers caches et les
 * fichiers poses a la racine (server.properties, ops, whitelist, bans...) sont hors de portee. Les suppressions
 * ne concernent que les jars de mods/.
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
const { scanFolder, hashFile, FORBIDDEN } = require("./publish");

const TEMP = ".lptmp";
const OLD = ".lpold";
/* Reglage propre au serveur (cle d'acces) : ni envoye ni remplace. Le mod lui-meme (mods/...jar) s'envoie. */
const PROTECTED = /^(config|defaultconfigs)\/.*lapapeterie[-_ ]?acces/i;
/* Au-dela, un fichier de meme taille hors de mods/ n'est pas retelecharge pour le comparer. */
const COMPARE_LIMIT = 1024 * 1024;
/* Dossiers jamais touches (sans tenir compte des majuscules), en plus de tout nom commencant par un point. */
const BLOCKED = new Set(["logs", "crash-reports", "backups", "libraries", "versions", "saves", "world", "world_nether", "world_the_end"]);
/* Un dossier qui contient l'un de ces noms est un monde. */
const WORLD_MARKS = new Set(["level.dat", "region", "playerdata", "dim-1", "dim1"]);
const isWorld = (names) => names.some((name) => WORLD_MARKS.has(name.toLowerCase()));

/* Premier dossier du chemin (« mods », « config »...) s'il est permis d'y ecrire, sinon null. */
function zone(relative) {
  if (typeof relative !== "string" || /[\x00-\x1f\\]/.test(relative)) return null;
  const parts = relative.split("/");
  if (parts.length < 2 || parts.some((part) => part === "" || part.startsWith("."))) return null;
  const top = parts[0];
  const name = parts[parts.length - 1];
  if (name.endsWith(TEMP) || name.endsWith(OLD)) return null;
  if (BLOCKED.has(top.toLowerCase())) return null;
  if (top.toLowerCase() === "mods") return top === "mods" && parts.length === 2 && /\.jar$/i.test(name) ? top : null;
  if (name.toLowerCase().split(".").slice(1).some((piece) => FORBIDDEN.has(piece))) return null;
  return top;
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

/* level.dat, region, playerdata... a n'importe quelle profondeur : c'est un monde (dans le doute, on refuse). */
async function looksLikeWorld(directory) {
  const entries = await fs.promises.readdir(directory, { withFileTypes: true });
  if (isWorld(entries.map((entry) => entry.name))) return true;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const full = path.join(directory, entry.name);
    const inside = await fs.promises.readdir(full);
    if (isWorld(inside) || (await scanFolder(full)).some((file) => isWorld(file.path.split("/")))) return true;
  }
  return false;
}

/* Dossiers de premier niveau du dossier choisi. Les liens symboliques sont ignores. */
async function localFolders(folder) {
  const entries = await fs.promises.readdir(folder, { withFileTypes: true });
  const directories = entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).map((entry) => entry.name);
  const hasMods = directories.some((name) => name.toLowerCase() === "mods");
  if (!hasMods && (path.basename(folder).toLowerCase() === "mods" || entries.some((entry) => /\.jar$/i.test(entry.name)))) {
    throw new Error("Ce dossier est un dossier « mods » : choisis le dossier au-dessus (celui qui contient mods, config...).");
  }
  const folders = [];
  const refused = [];
  for (const name of directories.sort()) {
    if (name.startsWith(".") || BLOCKED.has(name.toLowerCase())) refused.push({ name, reason: "dossier jamais envoye" });
    else if (await looksLikeWorld(path.join(folder, name))) refused.push({ name, reason: "monde Minecraft : jamais envoye" });
    else folders.push(name);
  }
  return { folders, refused };
}

/* Fichiers des dossiers choisis (`selected` : noms locaux, ou null pour tous ceux permis). */
async function scanLocal(folder, selected = null) {
  const { folders, refused } = await localFolders(folder);
  const files = [];
  const skipped = refused.map(({ name, reason }) => ({ path: `${name}/`, reason }));
  for (const name of folders) {
    if (selected && !selected.includes(name)) continue;
    const top = ["mods", "config"].includes(name.toLowerCase()) ? name.toLowerCase() : name;
    for (const file of await scanFolder(path.join(folder, name))) {
      const relative = `${top}/${file.path}`;
      if (PROTECTED.test(relative)) skipped.push({ path: relative, reason: "reglage propre au serveur : jamais envoye" });
      else if (zone(relative)) files.push({ ...file, path: relative });
      else skipped.push({ path: relative, reason: top === "mods" ? "seuls les jars directement dans mods sont envoyes" : "nom ou type de fichier refuse" });
    }
  }
  return { files, skipped };
}

/* Dossier du monde d'apres server.properties, ou null s'il n'est pas lisible. */
async function levelFolder(client, root) {
  const properties = root.find((entry) => entry.isFile && entry.name === "server.properties");
  if (!properties || properties.size > 65536) return null;
  const chunks = [];
  try {
    await client.downloadTo(new Writable({ write(chunk, _, done) { chunks.push(chunk); done(); } }), properties.name);
  } catch (error) {
    if (client.closed) throw error;
    return null;
  }
  const value = Buffer.concat(chunks).toString("utf8").match(/^[ \t]*level-name[ \t]*=(.*)$/m)?.[1].trim();
  return value ? value.split(/[\\/]/).find((part) => part && part !== ".")?.toLowerCase() || null : null;
}

/*
 * Compare avec le serveur, seulement dans les dossiers ou l'on a quelque chose a envoyer. Retourne les fichiers
 * locaux (chemins alignes sur la casse du serveur), ceux du serveur, les dossiers permis et les refus.
 */
async function listRemote(client, localFiles) {
  const root = await client.list();
  if (!root.some((entry) => entry.isDirectory && entry.name === "mods")) {
    throw new Error("Dossier « mods » introuvable a la racine du serveur : verifie le compte FTP.");
  }
  if (isWorld(root.map((entry) => entry.name))) throw new Error("La racine de ce compte FTP ressemble a un monde : envoi refuse.");
  const level = await levelFolder(client, root);
  const listings = new Map();
  async function list(directory) {
    if (!listings.has(directory)) {
      try {
        listings.set(directory, await client.list(directory));
      } catch (error) {
        if (Number(error.code) !== 550 || directory === "mods") throw error; // dossier pas encore cree
        listings.set(directory, []);
      }
    }
    return listings.get(directory);
  }

  const tops = new Map(); // nom local -> { remote } ou { reason }
  for (const top of new Set(localFiles.map((file) => file.path.split("/")[0]))) {
    const same = root.filter((entry) => entry.name.toLowerCase() === top.toLowerCase());
    const entry = same.find((item) => item.name === top) || same[0];
    if (top.toLowerCase() === level) tops.set(top, { reason: "monde du serveur (level-name) : jamais envoye" });
    else if (entry && !entry.isDirectory) tops.set(top, { reason: "ce n'est pas un dossier sur le serveur" });
    else tops.set(top, { remote: entry ? entry.name : top });
  }

  const local = [];
  const files = new Map();
  for (const file of localFiles) {
    const top = file.path.split("/")[0];
    const target = tops.get(top);
    if (!target.remote) continue;
    const relative = target.remote + file.path.slice(top.length);
    local.push({ ...file, path: relative, localTop: top });
    const parts = path.posix.dirname(relative).split("/");
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const directory = parts.slice(0, depth).join("/");
      const entries = await list(directory);
      if (isWorld(entries.map((item) => item.name))) {
        target.reason = "monde sur le serveur : jamais envoye";
        break;
      }
    }
  }
  const allowed = local.filter((file) => !tops.get(file.localTop).reason);
  for (const [directory, entries] of listings) {
    for (const entry of entries) {
      if (entry.isFile) files.set(`${directory}/${entry.name}`, entry.size); // ni dossiers, ni liens symboliques
    }
  }
  // mods/ est toujours lu : c'est le seul endroit ou l'on supprime.
  for (const entry of await list("mods")) if (entry.isFile) files.set(`mods/${entry.name}`, entry.size);
  const refused = [...tops].filter(([, target]) => target.reason).map(([top, target]) => ({ path: `${top}/`, reason: target.reason }));
  const folders = [...new Set(allowed.map((file) => file.path.split("/")[0]))];
  return { local: allowed, files, folders, refused };
}

async function remoteHash(client, relative) {
  const hash = crypto.createHash("sha1");
  await client.downloadTo(new Writable({ write(chunk, _, done) { hash.update(chunk); done(); } }), relative);
  return hash.digest("hex");
}

/*
 * `memory` : { chemin: { sha1, size } } des fichiers deja envoyes a ce serveur. Meme nom et meme taille sans
 * souvenir : les petits fichiers hors de mods/ sont compares pour de vrai, les autres sont listes « non verifies ».
 */
async function diffServer(folder, client, { folders = null, memory = {} } = {}) {
  const scanned = await scanLocal(folder, folders);
  const server = await listRemote(client, scanned.files);
  const local = { files: server.local, skipped: [...scanned.skipped, ...server.refused] };
  const remote = server.files;
  const byLower = new Map([...remote.keys()].map((name) => [name.toLowerCase(), name]));
  const result = { add: [], modify: [], remove: [], unverified: [], skipped: local.skipped, same: 0, folders: server.folders };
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
    if (!existing.startsWith("mods/") && size <= COMPARE_LIMIT) reference = await remoteHash(client, existing);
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
      if (zone(name) === "mods" && !wanted.has(name.toLowerCase())) result.remove.push({ path: name, size });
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
async function sendServer(client, plan, { folders = ["mods"], onProgress = () => {}, reconnect = null } = {}) {
  const { files, removals } = plan;
  for (const file of files) if (!folders.includes(zone(file.path)) || PROTECTED.test(file.path)) throw new Error(`Chemin interdit : ${file.path}`);
  for (const file of removals) if (zone(file.path) !== "mods") throw new Error(`Suppression interdite : ${file.path}`);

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
      if (!file.path.startsWith("mods/")) await makeDirectories(connection, file.path);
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

module.exports = { zone, connectServer, localFolders, scanLocal, diffServer, sendServer };
