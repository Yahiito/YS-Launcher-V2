"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { registerGameServer } = require("../src/main/gameServerIpc");
const { startFtp } = require("./fakeFtp");

/* faux chiffrement : illisible en clair, reversible */
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(Buffer.from(t).map((b) => b ^ 0x5a)), decryptString: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString() };

/* Un lancement du launcher : `data` est ce qui reste sur le disque d'un lancement a l'autre. */
function launch(data, { dialogs = [], folder = null } = {}) {
  const handlers = {};
  registerGameServer({
    ipcMain: { handle: (name, fn) => { handlers[name] = (input) => fn({}, input); } },
    dialog: { showMessageBox: async (_, o) => { dialogs.push(o.message); return { response: 1 }; }, showOpenDialog: async () => ({ filePaths: [folder] }) },
    store: { get: (k) => data.get(k), set: (k, v) => data.set(k, v), delete: (k) => data.delete(k) },
    safeStorage, requireAdmin: async () => {}, listInstances: async () => ["Alpha", "Beta"], getWindow: () => null, notify: () => {}, lock: (task) => task()
  });
  return handlers;
}

function local(files) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lp-ipc-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), content);
  }
  return folder;
}

const inputFor = (instance, server, extra = {}) => ({ instance, folders: ["mods"], host: "127.0.0.1", port: String(server.port), user: `user-${instance}`, password: `mdp-${instance}`, ...extra });
const ftp = (instance, files) => startFtp({ user: `user-${instance}`, password: `mdp-${instance}`, files });

test("les quatre champs sont obligatoires, sans valeur par defaut ; instance inconnue refusee", async () => {
  const game = launch(new Map([["gameServerFolders", { Alpha: local({ "mods/a.jar": "a" }) }]]));
  assert.deepStrictEqual(await game["game:state"]("Alpha").then((s) => [s.host, s.port, s.user, s.hasPassword, s.remember, s.legacy]), ["", "", "", false, false, null]);
  const full = { instance: "Alpha", folders: ["mods"], host: "127.0.0.1", port: "2121", user: "test", password: "secret-de-test" };
  for (const [field, message] of [["host", /hote/], ["user", /utilisateur/], ["password", /mot de passe/], ["port", /port/], ["instance", /instance/]]) {
    await assert.rejects(game["game:analyze"]({ ...full, [field]: "" }), message);
  }
  for (const port of ["0", "65536", "21.5", "abc"]) await assert.rejects(game["game:analyze"]({ ...full, port }), /Port invalide/);
  await assert.rejects(game["game:state"]("Gamma"), /instance/);
});

test("une connexion et un dossier par instance ; un apercu ne part jamais vers une autre", async (t) => {
  const alpha = await ftp("Alpha", { "mods/vieux-alpha.jar": "v" });
  const beta = await ftp("Beta", { "mods/vieux-beta.jar": "v" });
  t.after(() => { alpha.close(); beta.close(); });
  const data = new Map([["gameServerFolders", { Alpha: local({ "mods/a.jar": "a" }), Beta: local({ "mods/b.jar": "b" }) }]]);
  const dialogs = [];
  const game = launch(data, { dialogs });
  await game["game:analyze"](inputFor("Alpha", alpha, { remember: true }));
  await assert.rejects(game["game:send"]({ instance: "Beta" }), /concerne « Alpha »/);
  await assert.rejects(game["game:send"]({}), /instance/);
  await game["game:send"]({ instance: "Alpha", removals: true });
  assert.strictEqual(alpha.text("mods/a.jar"), "a");
  assert.strictEqual(alpha.text("mods/vieux-alpha.jar"), undefined);
  assert.ok(dialogs.filter((m) => /Envoyer|SUPPRIMER/.test(m)).every((m) => m.includes("« Alpha »")));
  assert.strictEqual((await game["game:state"]("Beta")).host, ""); // rien ne passe d'une instance a l'autre
  await assert.rejects(game["game:analyze"](inputFor("Beta", alpha, { user: "user-Alpha", password: "" })), /mot de passe/);
  await game["game:analyze"](inputFor("Beta", beta, { remember: true }));
  await game["game:send"]({ instance: "Beta" });
  assert.strictEqual(beta.text("mods/b.jar"), "b");
  assert.strictEqual(beta.text("mods/a.jar"), undefined);

  const disk = JSON.stringify(data.get("gameServers"));
  for (const clear of ["127.0.0.1", "user-Alpha", "mdp-Alpha", "mdp-Beta", "a.jar"]) assert.ok(!disk.includes(clear), clear);
  const next = launch(data);
  assert.strictEqual((await next["game:state"]("Alpha")).user, "user-Alpha");
  assert.strictEqual((await next["game:state"]("Beta")).user, "user-Beta");
  await next["game:forget"]("Alpha");
  assert.deepStrictEqual(Object.keys(data.get("gameServers")), ["Beta"]);
  await next["game:unremember"]("Beta");
  assert.deepStrictEqual(data.get("gameServers"), {});
});

test("sans la case, rien apres la fermeture", async (t) => {
  const server = await ftp("Alpha", { "mods/x.jar": "x" });
  t.after(() => server.close());
  const data = new Map([["gameServerFolders", { Alpha: local({ "mods/a.jar": "a" }) }]]);
  const game = launch(data);
  await game["game:analyze"](inputFor("Alpha", server));
  await game["game:analyze"](inputFor("Alpha", server, { password: "" })); // meme session : pas besoin de retaper
  assert.deepStrictEqual(data.get("gameServers"), {});
  assert.strictEqual((await launch(data)["game:state"]("Alpha")).host, "");
});

test("connexion unique de la 1.0.36 : jamais attribuee seule, rattachee ou effacee sur demande", async () => {
  const blob = safeStorage.encryptString(JSON.stringify({ host: "127.0.0.1", port: 2121, user: "ancien", password: "secret-de-test" })).toString("base64");
  const old = () => new Map([["gameServer", { data: blob }], ["gameServerFolder", "C:/ancien-dossier"]]);
  let data = old();
  let game = launch(data);
  const state = await game["game:state"]("Beta");
  assert.deepStrictEqual([state.host, state.folder, state.legacy.user], ["", "", "ancien"]);
  const adopted = await game["game:adopt"]("Beta");
  assert.deepStrictEqual([adopted.user, adopted.folder, adopted.hasPassword, adopted.remember, adopted.legacy], ["ancien", "C:/ancien-dossier", true, true, null]);
  assert.strictEqual((await game["game:state"]("Alpha")).host, "");
  assert.ok(!data.has("gameServer") && !data.has("gameServerFolder"));
  data = old();
  await launch(data)["game:discard"]("Alpha");
  assert.strictEqual(data.size, 0);
});

test("chaque instance garde son dossier, meme sans « Se souvenir » et apres « Oublier »", async () => {
  const data = new Map();
  const alpha = local({ "mods/a.jar": "a" });
  const beta = local({ "mods/b.jar": "b" });
  await launch(data, { folder: alpha })["game:choose"]("Alpha");
  await launch(data, { folder: beta })["game:choose"]("Beta");
  const game = launch(data); // apres fermeture du launcher
  assert.strictEqual((await game["game:state"]("Alpha")).folder, alpha);
  assert.strictEqual((await game["game:state"]("Beta")).folder, beta);
  assert.strictEqual((await game["game:forget"]("Alpha")).folder, alpha);
  const seen = [];
  const handlers = {};
  registerGameServer({
    ipcMain: { handle: (name, fn) => { handlers[name] = (input) => fn({}, input); } },
    dialog: { showOpenDialog: async (_, options) => { seen.push(options.defaultPath); return { canceled: true, filePaths: [] }; } },
    store: { get: (k) => data.get(k), set: (k, v) => data.set(k, v), delete: (k) => data.delete(k) },
    safeStorage, requireAdmin: async () => {}, listInstances: async () => ["Alpha", "Beta"], getWindow: () => null, notify: () => {}, lock: (task) => task()
  });
  await handlers["game:choose"]("Beta");
  fs.rmSync(beta, { recursive: true });
  await handlers["game:choose"]("Beta");
  assert.deepStrictEqual(seen, [beta, undefined]);
  const gone = await handlers["game:state"]("Beta");
  assert.strictEqual(gone.folder, beta);
  assert.match(gone.folderError, /n'existe plus/);
});

test("dossier « mods » choisi par erreur ou aucun dossier coche", async () => {
  const parent = local({ "mods/a.jar": "a" });
  const game = launch(new Map(), { folder: path.join(parent, "mods") });
  assert.match((await game["game:choose"]("Alpha")).folderError, /dossier au-dessus/);
  const input = { instance: "Alpha", folders: ["mods"], host: "127.0.0.1", port: "1", user: "test", password: "secret-de-test" };
  await assert.rejects(game["game:analyze"](input), /dossier au-dessus/);
  const good = launch(new Map([["gameServerFolders", { Alpha: parent }]]));
  await assert.rejects(good["game:analyze"]({ ...input, folders: [] }), /coche au moins/);
});
