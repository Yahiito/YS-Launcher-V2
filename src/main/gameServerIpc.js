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
  const saved = () => store.get("gameServer") || {};
  const keyOf = (s) => `${s.user}@${s.host}:${s.port}`;

  function storedPassword() {
    const { password } = saved();
    if (!password || !canRemember()) return "";
    try {
      return safeStorage.decryptString(Buffer.from(password, "base64"));
    } catch {
      return "";
    }
  }

  function state() {
    const s = saved();
    return { host: s.host || "", port: s.port || 21, user: s.user || "", hasPassword: Boolean(storedPassword()), canRemember: canRemember(), folder: store.get("gameServerFolder") || "" };
  }

  function readSettings(input) {
    const host = String(input?.host || "").trim().replace(/^ftps?:\/\//i, "").replace(/\/+$/, "");
    const port = Number(input?.port || 21);
    const user = String(input?.user || "").trim();
    if (!host || /[\s/\\@]/.test(host)) throw new Error("Adresse du serveur invalide (sans « ftp:// » ni dossier).");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Port invalide.");
    if (!user || /[\r\n]/.test(user)) throw new Error("Identifiant manquant.");
    const settings = { host, port, user };
    const same = saved().host && keyOf(saved()) === keyOf(settings);
    const password = String(input?.password || "") || (same ? storedPassword() : "");
    if (!password) throw new Error("Saisis le mot de passe.");
    if (/[\r\n]/.test(password)) throw new Error("Mot de passe invalide.");
    return { ...settings, password, pinned: same ? saved().pinned || null : null, wasEncrypted: same && Boolean(saved().encrypted) };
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

  function remember(settings, connection) {
    const entry = { host: settings.host, port: settings.port, user: settings.user, encrypted: connection.encrypted };
    if (connection.fingerprint) entry.pinned = connection.fingerprint;
    if (canRemember()) entry.password = safeStorage.encryptString(settings.password).toString("base64");
    store.set("gameServer", entry);
  }

  const memoryFor = (settings) => (store.get("gameServerMemory") || {})[keyOf(settings)] || {};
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
      return { ...brief(diff), encrypted: connection.encrypted, saved: canRemember() };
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
      store.set("gameServerMemory", { ...(store.get("gameServerMemory") || {}), [keyOf(settings)]: memory });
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
    store.delete("gameServer");
    return state();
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
