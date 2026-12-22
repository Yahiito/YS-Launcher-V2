"use strict";

/*
 * Cote processus principal de la destination « Serveur de jeu ». La page ne fournit que la saisie de l'admin
 * et des cases a cocher : le dossier, l'apercu et le mot de passe enregistre restent ici.
 */

const fs = require("fs");
const { connectServer, diffServer, sendServer } = require("./gameServer");

function registerGameServer({ ipcMain, dialog, store, safeStorage, requireAdmin, getWindow, notify, lock }) {
  let pending = null; // dernier apercu : c'est lui seul qui peut etre envoye

  const canRemember = () => safeStorage.isEncryptionAvailable()
    && !(process.platform === "linux" && safeStorage.getSelectedStorageBackend?.() === "basic_text");
  const keyOf = (s) => `${s.user}@${s.host}:${s.port}`;
  /* Identifiants de la session en cours, en memoire seulement. */
  let session = null;

  /* Ce qui est garde sur le PC : un seul bloc chiffre, et seulement si l'admin coche « Se souvenir ». */
  function saved() {
    const entry = store.get("gameServer");
    if (!entry) return null;
    try {
      if (entry.data && canRemember()) return JSON.parse(safeStorage.decryptString(Buffer.from(entry.data, "base64")));
    } catch {
      // illisible : on l'efface
    }
    erase();
    return null;
  }
  function erase() {
    store.delete("gameServer");
    store.delete("gameServerMemory");
  }
  function persist() {
    if (session?.remember && canRemember()) {
      const { remember, ...kept } = session;
      store.set("gameServer", { data: safeStorage.encryptString(JSON.stringify(kept)).toString("base64") });
    } else erase();
  }
  function current() {
    if (!session) {
      const kept = saved();
      if (kept) session = { ...kept, remember: true };
    }
    return session;
  }

  function state() {
    const s = current();
    return { host: s?.host || "", port: s?.port || "", user: s?.user || "", hasPassword: Boolean(s?.password), remember: Boolean(s?.remember), canRemember: canRemember(), folder: store.get("gameServerFolder") || "" };
  }

  function readSettings(input) {
    const host = String(input?.host || "").trim().replace(/^ftps?:\/\//i, "").replace(/\/+$/, "");
    const portText = String(input?.port ?? "").trim();
    const port = Number(portText);
    const user = String(input?.user || "").trim();
    if (!host) throw new Error("Saisis l'hote.");
    if (/[\s/\\@]/.test(host)) throw new Error("Hote invalide (sans « ftp:// » ni dossier).");
    if (!user) throw new Error("Saisis le nom d'utilisateur.");
    if (/[\r\n]/.test(user)) throw new Error("Nom d'utilisateur invalide.");
    const known = current();
    const same = Boolean(known) && keyOf(known) === keyOf({ host, port, user });
    const password = String(input?.password || "") || (same ? known.password : "");
    if (!password) throw new Error("Saisis le mot de passe.");
    if (/[\r\n]/.test(password)) throw new Error("Mot de passe invalide.");
    if (!portText) throw new Error("Saisis le port.");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Port invalide : un nombre de 1 a 65535.");
    return {
      host, port, user, password,
      remember: input?.remember === true,
      pinned: same ? known.pinned || null : null,
      wasEncrypted: same && Boolean(known.encrypted)
    };
  }

  async function ask(message, detail, button) {
    const { response } = await dialog.showMessageBox(getWindow(), { type: "warning", buttons: ["Annuler", button], defaultId: 0, cancelId: 0, noLink: true, message, detail });
    return response === 1;
  }

  /* `grants` retient les accords de la session : la reconnexion pendant une annulation ne redemande rien. */
  function open(settings, grants) {
    const approve = {
      plain: async () => grants.plain || (grants.plain = await ask(
        "Ce serveur n'accepte pas le chiffrement (FTPS).",
        `${settings.wasEncrypted ? "ATTENTION : la derniere fois, la connexion etait chiffree.\n\n" : ""}Ton mot de passe et les fichiers passeraient EN CLAIR sur le reseau. Continuer quand meme ?`,
        "Envoyer en clair")),
      certificate: async ({ reason, fingerprint, changed }) => ask(
        changed ? "ATTENTION : le certificat du serveur a CHANGE." : "Le certificat du serveur ne peut pas etre verifie.",
        `Adresse : ${settings.host}\nRaison : ${reason}\nEmpreinte : ${fingerprint || "inconnue"}\n\nN'accepte que si tu es sur que c'est bien ton serveur.`,
        "Faire confiance")
    };
    return connectServer(settings, { approve, pinned: grants.fingerprint || settings.pinned });
  }

  /* Apres une connexion reussie. */
  function remember(settings, connection) {
    const { host, port, user, password } = settings;
    const known = current();
    const same = Boolean(known) && keyOf(known) === keyOf(settings);
    session = {
      host, port, user, password,
      remember: settings.remember,
      encrypted: connection.encrypted,
      pinned: connection.fingerprint || null,
      memory: same ? known.memory || {} : {}
    };
    persist();
  }

  const memoryFor = (settings) => (session && keyOf(session) === keyOf(settings) ? session.memory : {});
  const brief = (diff) => {
    const list = (files) => files.map(({ path, size, reason }) => ({ path, size, reason }));
    return { add: list(diff.add), modify: list(diff.modify), remove: list(diff.remove), unverified: list(diff.unverified), skipped: diff.skipped, same: diff.same };
  };
  const signature = (diff) => JSON.stringify([diff.add, diff.modify, diff.remove, diff.unverified].map((files) => files.map((file) => [file.path, file.size]).sort()));

  async function analyze(input) {
    await requireAdmin();
    const settings = readSettings(input);
    const folder = store.get("gameServerFolder");
    if (!folder || !fs.existsSync(folder)) throw new Error("Choisis le dossier local du serveur.");
    const includeConfig = input?.includeConfig === true;
    const grants = { plain: false, fingerprint: null };
    pending = null;
    const connection = await open(settings, grants);
    try {
      grants.fingerprint = connection.fingerprint;
      remember(settings, connection);
      const diff = await diffServer(folder, connection.client, { includeConfig, memory: memoryFor(settings) });
      pending = { settings, grants, folder, includeConfig, diff };
      return { ...brief(diff), encrypted: connection.encrypted };
    } finally {
      connection.client.close();
    }
  }

  async function sendPending(input) {
    await requireAdmin();
    const current = pending;
    if (!current) throw new Error("Analyse le dossier d'abord.");
    const { settings, grants, folder, includeConfig } = current;
    const clients = [];
    const reconnect = async () => {
      const connection = await open(settings, grants);
      clients.push(connection.client);
      return connection.client;
    };
    try {
      const client = await reconnect();
      // Rien n'a du changer depuis l'apercu, ni ici ni sur le serveur.
      const diff = await diffServer(folder, client, { includeConfig, memory: memoryFor(settings) });
      if (signature(diff) !== signature(current.diff)) {
        current.diff = diff;
        return { changed: brief(diff) };
      }
      const files = [...diff.add, ...diff.modify, ...(input?.resend === true ? diff.unverified : [])];
      const removals = input?.removals === true ? diff.remove : [];
      if (!files.length && !removals.length) return { sent: 0, removed: 0 };
      const names = (list) => list.slice(0, 15).map((file) => file.path).join("\n") + (list.length > 15 ? `\n... et ${list.length - 15} autre(s)` : "");
      const kept = diff.remove.length && !removals.length
        ? `\n\nATTENTION : ${diff.remove.length} jar(s) du serveur absents de ton dossier sont gardes. Deux versions d'un meme mod peuvent empecher le serveur de demarrer.`
        : "";
      if (files.length && !(await ask(`Envoyer ${files.length} fichier(s) sur le serveur de jeu ?`, `${names(files)}${kept}\n\nArrete le serveur avant d'envoyer si possible.`, "Envoyer"))) return { canceled: true };
      if (removals.length && !(await ask(`SUPPRIMER ${removals.length} fichier(s) du serveur de jeu ?`, names(removals), "Supprimer"))) return { canceled: true };

      pending = null; // un apercu ne sert qu'une fois
      const result = await sendServer(client, { files, removals }, {
        includeConfig,
        reconnect,
        onProgress: ({ path, done, total }) => notify({ type: "progress", path, done, total })
      });
      const memory = { ...memoryFor(settings), ...result.memory };
      for (const file of removals) delete memory[file.path];
      if (session && keyOf(session) === keyOf(settings)) {
        session.memory = memory;
        persist();
      }
      return { sent: result.sent, removed: result.removed, leftovers: result.leftovers };
    } finally {
      for (const client of clients) client.close();
    }
  }

  ipcMain.handle("game:state", async () => {
    await requireAdmin();
    return state();
  });
  ipcMain.handle("game:forget", async () => {
    await requireAdmin();
    pending = null;
    session = null;
    erase();
    return state();
  });
  /* Case « Se souvenir » decochee : ce qui etait sur le PC est efface tout de suite. */
  ipcMain.handle("game:unremember", async () => {
    await requireAdmin();
    if (current()) session.remember = false;
    erase();
  });
  ipcMain.handle("game:choose", async () => {
    await requireAdmin();
    const result = await dialog.showOpenDialog(getWindow(), { title: "Dossier local du serveur", properties: ["openDirectory"] });
    if (result.canceled || !result.filePaths[0]) return null;
    store.set("gameServerFolder", result.filePaths[0]);
    pending = null;
    return result.filePaths[0];
  });
  ipcMain.handle("game:analyze", (_, input) => lock(() => analyze(input)));
  ipcMain.handle("game:send", (_, input) => lock(() => sendPending(input)));
}

module.exports = { registerGameServer };
