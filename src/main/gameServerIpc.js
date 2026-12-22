"use strict";

/*
 * Cote processus principal de la destination « Serveur de jeu ». Chaque instance a sa propre connexion FTP, son
 * dossier local, son certificat accepte et son souvenir des empreintes. La page ne fournit que la saisie de
 * l'admin, l'instance et des cases a cocher : apercu et mot de passe restent ici.
 */

const fs = require("fs");
const { connectServer, localFolders, diffServer, sendServer } = require("./gameServer");

function registerGameServer({ ipcMain, dialog, store, safeStorage, requireAdmin, listInstances, getWindow, notify, lock }) {
  let pending = null; // dernier apercu : c'est lui seul qui peut etre envoye, et seulement pour son instance
  const sessions = new Map(); // instance -> identifiants de la session, en memoire seulement

  const canRemember = () => safeStorage.isEncryptionAvailable()
    && !(process.platform === "linux" && safeStorage.getSelectedStorageBackend?.() === "basic_text");
  const keyOf = (s) => `${s.user}@${s.host}:${s.port}`;

  /* L'instance doit etre une de celles du site (son nom de dossier, pas son libelle). */
  async function checkInstance(name) {
    await requireAdmin();
    const instance = String(name || "");
    if (!(await listInstances()).includes(instance)) throw new Error("Choisis d'abord une instance.");
    return instance;
  }

  /* ---------- Ce qui est garde sur le PC : un bloc chiffre par instance, si « Se souvenir » est coche ---------- */

  const all = () => store.get("gameServers") || {};
  function write(key, value) {
    const next = { ...all() };
    if (value) next[key] = value;
    else delete next[key];
    store.set("gameServers", next);
  }
  function decrypt(entry) {
    try {
      if (entry?.data && canRemember()) return JSON.parse(safeStorage.decryptString(Buffer.from(entry.data, "base64")));
    } catch {
      // illisible
    }
    return null;
  }
  function saved(instance) {
    const entry = all()[instance];
    if (!entry) return null;
    const value = decrypt(entry);
    if (!value) write(instance, null);
    return value;
  }
  function persist(instance) {
    const session = sessions.get(instance);
    if (session?.remember && canRemember()) {
      const { remember, ...kept } = session;
      write(instance, { data: safeStorage.encryptString(JSON.stringify(kept)).toString("base64") });
    } else write(instance, null);
  }
  function current(instance) {
    if (!sessions.has(instance)) {
      const kept = saved(instance);
      if (kept) sessions.set(instance, { ...kept, remember: true });
    }
    return sessions.get(instance) || null;
  }

  const folderOf = (instance) => (store.get("gameServerFolders") || {})[instance] || "";
  const setFolder = (instance, folder) => store.set("gameServerFolders", { ...(store.get("gameServerFolders") || {}), [instance]: folder });

  /* Connexion unique de la version 1.0.36 : jamais attribuee sans l'accord de l'admin. */
  function eraseLegacy() {
    store.delete("gameServer");
    store.delete("gameServerMemory");
    store.delete("gameServerFolder");
  }
  function legacy() {
    const entry = store.get("gameServer");
    if (!entry) return null;
    const value = decrypt(entry);
    return value ? { host: value.host, port: value.port, user: value.user } : { unreadable: true };
  }

  async function state(instance) {
    const s = current(instance);
    const folder = folderOf(instance);
    const result = {
      instance, host: s?.host || "", port: s?.port || "", user: s?.user || "", hasPassword: Boolean(s?.password), remember: Boolean(s?.remember),
      canRemember: canRemember(), folder, folders: [], refused: [], folderError: "", legacy: legacy()
    };
    if (result.legacy?.unreadable) eraseLegacy(); // efface, et la page le dit
    if (folder) {
      try {
        Object.assign(result, await localFolders(folder));
      } catch (error) {
        result.folderError = error.code === "ENOENT" ? "Le dossier choisi n'existe plus : choisis-en un autre." : error.message;
      }
    }
    return result;
  }

  function readSettings(instance, input) {
    const host = String(input?.host || "").trim().replace(/^ftps?:\/\//i, "").replace(/\/+$/, "");
    const portText = String(input?.port ?? "").trim();
    const port = Number(portText);
    const user = String(input?.user || "").trim();
    if (!host) throw new Error("Saisis l'hote.");
    if (/[\s/\\@]/.test(host)) throw new Error("Hote invalide (sans « ftp:// » ni dossier).");
    if (!user) throw new Error("Saisis le nom d'utilisateur.");
    if (/[\r\n]/.test(user)) throw new Error("Nom d'utilisateur invalide.");
    const known = current(instance);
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

  /* `grants` retient les accords : la reconnexion pendant une annulation ne redemande rien. */
  function open(instance, settings, grants) {
    const approve = {
      plain: async () => grants.plain || (grants.plain = await ask(
        `${instance} : ce serveur n'accepte pas le chiffrement (FTPS).`,
        `${settings.wasEncrypted ? "ATTENTION : la derniere fois, la connexion etait chiffree.\n\n" : ""}Ton mot de passe et les fichiers passeraient EN CLAIR sur le reseau. Continuer quand meme ?`,
        "Envoyer en clair")),
      certificate: async ({ reason, fingerprint, changed }) => ask(
        changed ? `${instance} : ATTENTION, le certificat du serveur a CHANGE.` : `${instance} : le certificat du serveur ne peut pas etre verifie.`,
        `Adresse : ${settings.host}\nRaison : ${reason}\nEmpreinte : ${fingerprint || "inconnue"}\n\nN'accepte que si tu es sur que c'est bien ton serveur.`,
        "Faire confiance")
    };
    return connectServer(settings, { approve, pinned: grants.fingerprint || settings.pinned });
  }

  /* Apres une connexion reussie. */
  function remember(instance, settings, connection) {
    const { host, port, user, password } = settings;
    const known = current(instance);
    const same = Boolean(known) && keyOf(known) === keyOf(settings);
    sessions.set(instance, {
      host, port, user, password,
      remember: settings.remember,
      encrypted: connection.encrypted,
      pinned: connection.fingerprint || null,
      memory: same ? known.memory || {} : {}
    });
    persist(instance);
  }

  const memoryFor = (instance, settings) => {
    const session = sessions.get(instance);
    return session && keyOf(session) === keyOf(settings) ? session.memory || {} : {};
  };
  const brief = (diff) => {
    const list = (files) => files.map(({ path, size, reason }) => ({ path, size, reason }));
    return { add: list(diff.add), modify: list(diff.modify), remove: list(diff.remove), unverified: list(diff.unverified), skipped: diff.skipped, same: diff.same };
  };
  const signature = (diff) => JSON.stringify([diff.add, diff.modify, diff.remove, diff.unverified].map((files) => files.map((file) => [file.path, file.size]).sort()));

  async function analyze(input) {
    const instance = await checkInstance(input?.instance);
    const settings = readSettings(instance, input);
    const folder = folderOf(instance);
    if (!folder) throw new Error("Choisis le dossier local du serveur.");
    if (!fs.existsSync(folder)) throw new Error("Le dossier choisi n'existe plus : choisis-en un autre.");
    const folders = Array.isArray(input?.folders) ? input.folders.map(String) : [];
    pending = null;
    const local = await localFolders(folder); // refuse tout de suite un dossier « mods » choisi par erreur
    if (!folders.some((name) => local.folders.includes(name))) throw new Error("Aucun dossier a envoyer : coche au moins un dossier (mods, config...).");
    const grants = { plain: false, fingerprint: null };
    const connection = await open(instance, settings, grants);
    try {
      grants.fingerprint = connection.fingerprint;
      remember(instance, settings, connection);
      const diff = await diffServer(folder, connection.client, { folders, memory: memoryFor(instance, settings) });
      pending = { instance, settings, grants, folder, folders, diff };
      return { ...brief(diff), instance, encrypted: connection.encrypted };
    } finally {
      connection.client.close();
    }
  }

  async function sendPending(input) {
    const instance = await checkInstance(input?.instance);
    const currentPending = pending;
    if (!currentPending) throw new Error("Analyse le dossier d'abord.");
    if (currentPending.instance !== instance) throw new Error(`Cet apercu concerne « ${currentPending.instance} », pas « ${instance} » : analyse a nouveau.`);
    const { settings, grants, folder, folders } = currentPending;
    if (folderOf(instance) !== folder) throw new Error("Le dossier a change : analyse a nouveau.");
    const clients = [];
    const reconnect = async () => {
      const connection = await open(instance, settings, grants);
      clients.push(connection.client);
      return connection.client;
    };
    try {
      const client = await reconnect();
      // Rien n'a du changer depuis l'apercu, ni ici ni sur le serveur.
      const diff = await diffServer(folder, client, { folders, memory: memoryFor(instance, settings) });
      if (signature(diff) !== signature(currentPending.diff)) {
        currentPending.diff = diff;
        return { changed: brief(diff) };
      }
      const files = [...diff.add, ...diff.modify, ...(input?.resend === true ? diff.unverified : [])];
      const removals = input?.removals === true ? diff.remove : [];
      if (!files.length && !removals.length) return { sent: 0, removed: 0 };
      const names = (list) => list.slice(0, 15).map((file) => file.path).join("\n") + (list.length > 15 ? `\n... et ${list.length - 15} autre(s)` : "");
      const kept = diff.remove.length && !removals.length
        ? `\n\nATTENTION : ${diff.remove.length} jar(s) du serveur absents de ton dossier sont gardes. Deux versions d'un meme mod peuvent empecher le serveur de demarrer.`
        : "";
      const target = `serveur de « ${instance} » (${settings.host})`;
      if (files.length && !(await ask(`Envoyer ${files.length} fichier(s) sur le ${target} ?`, `${names(files)}${kept}\n\nArrete le serveur avant d'envoyer si possible.`, "Envoyer"))) return { canceled: true };
      if (removals.length && !(await ask(`SUPPRIMER ${removals.length} fichier(s) du ${target} ?`, names(removals), "Supprimer"))) return { canceled: true };

      pending = null; // un apercu ne sert qu'une fois
      const result = await sendServer(client, { files, removals }, {
        folders: diff.folders,
        reconnect,
        onProgress: ({ path, done, total }) => notify({ type: "progress", path, done, total })
      });
      const session = sessions.get(instance);
      if (session && keyOf(session) === keyOf(settings)) {
        session.memory = { ...session.memory, ...result.memory };
        for (const file of removals) delete session.memory[file.path];
        persist(instance);
      }
      return { sent: result.sent, removed: result.removed, leftovers: result.leftovers };
    } finally {
      for (const client of clients) client.close();
    }
  }

  ipcMain.handle("game:state", async (_, name) => state(await checkInstance(name)));
  ipcMain.handle("game:forget", async (_, name) => {
    const instance = await checkInstance(name);
    pending = null;
    sessions.delete(instance);
    write(instance, null);
    return state(instance);
  });
  /* Case « Se souvenir » decochee : ce qui etait sur le PC est efface tout de suite. */
  ipcMain.handle("game:unremember", async (_, name) => {
    const instance = await checkInstance(name);
    const session = current(instance);
    if (session) session.remember = false;
    write(instance, null);
  });
  ipcMain.handle("game:adopt", (_, name) => lock(async () => {
    const instance = await checkInstance(name);
    const entry = store.get("gameServer");
    if (!entry || !decrypt(entry)) throw new Error("Aucune ancienne connexion a rattacher.");
    if (current(instance)) throw new Error(`« ${instance} » a deja une connexion : oublie-la d'abord.`);
    write(instance, entry);
    const folder = store.get("gameServerFolder");
    if (folder && !folderOf(instance)) setFolder(instance, folder);
    eraseLegacy();
    pending = null;
    return state(instance);
  }));
  ipcMain.handle("game:discard", async (_, name) => {
    const instance = await checkInstance(name);
    eraseLegacy();
    return state(instance);
  });
  ipcMain.handle("game:choose", async (_, name) => {
    const instance = await checkInstance(name);
    const last = folderOf(instance); // jamais le dossier d'une autre instance
    const result = await dialog.showOpenDialog(getWindow(), { title: `Dossier local du serveur de ${instance} (celui qui contient mods, config...)`, properties: ["openDirectory"], ...(last && fs.existsSync(last) ? { defaultPath: last } : {}) });
    if (result.canceled || !result.filePaths[0]) return null;
    setFolder(instance, result.filePaths[0]);
    pending = null;
    return state(instance);
  });
  ipcMain.handle("game:analyze", (_, input) => lock(() => analyze(input)));
  ipcMain.handle("game:send", (_, input) => lock(() => sendPending(input)));
}

module.exports = { registerGameServer };
