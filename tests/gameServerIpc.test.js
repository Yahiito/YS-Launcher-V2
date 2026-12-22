"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { registerGameServer } = require("../src/main/gameServerIpc");
const { startFtp } = require("./fakeFtp");

/* Un lancement du launcher : `data` est ce qui reste sur le disque d'un lancement a l'autre. */
function launch(data) {
  const handlers = {};
  registerGameServer({
    ipcMain: { handle: (name, fn) => { handlers[name] = (input) => fn({}, input); } },
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    store: { get: (k) => data.get(k), set: (k, v) => data.set(k, v), delete: (k) => data.delete(k) },
    // faux chiffrement : illisible en clair, reversible
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(Buffer.from(t).map((b) => b ^ 0x5a)), decryptString: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString() },
    requireAdmin: async () => {}, getWindow: () => null, notify: () => {}, lock: (task) => task()
  });
  return handlers;
}

function setup() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lp-ipc-"));
  fs.mkdirSync(path.join(folder, "mods"));
  fs.writeFileSync(path.join(folder, "mods", "a.jar"), "a");
  return new Map([["gameServerFolder", folder]]);
}

test("les quatre champs sont obligatoires, sans valeur par defaut", async () => {
  const game = launch(setup());
  assert.deepStrictEqual(await game["game:state"]().then((s) => [s.host, s.port, s.user, s.hasPassword, s.remember]), ["", "", "", false, false]);
  const full = { host: "127.0.0.1", port: "2121", user: "test", password: "secret-de-test" };
  for (const [field, message] of [["host", /hote/], ["user", /utilisateur/], ["password", /mot de passe/], ["port", /port/]]) {
    await assert.rejects(game["game:analyze"]({ ...full, [field]: "" }), message);
  }
  for (const port of ["0", "65536", "21.5", "abc"]) await assert.rejects(game["game:analyze"]({ ...full, port }), /Port invalide/);
});

test("sans la case : rien sur le disque ; avec : tout chiffre ; decocher ou oublier efface", async (t) => {
  const server = await startFtp({ files: { "mods/b.jar": "b" } });
  t.after(() => server.close());
  const data = setup();
  const input = { host: "127.0.0.1", port: String(server.port), user: "utilisateur-test", password: "secret-de-test" };
  const onDisk = () => [...data.keys()].filter((k) => k !== "gameServerFolder");

  let game = launch(data);
  await game["game:analyze"](input);
  await game["game:send"]({});
  assert.deepStrictEqual(onDisk(), []);
  await game["game:analyze"]({ ...input, password: "" }); // meme session : pas besoin de retaper
  assert.strictEqual((await launch(data)["game:state"]()).host, ""); // apres fermeture : plus rien

  server.state.files.delete("mods/a.jar"); // a renvoyer, cette fois avec memoire
  game = launch(data);
  await game["game:analyze"]({ ...input, remember: true });
  await game["game:send"]({});
  const disk = JSON.stringify([...data.entries()].filter(([k]) => k !== "gameServerFolder"));
  for (const clear of ["127.0.0.1", String(server.port), "utilisateur-test", "secret-de-test", "a.jar"]) assert.ok(!disk.includes(clear), clear);
  const next = launch(data);
  const state = await next["game:state"]();
  assert.deepStrictEqual([state.host, state.port, state.user, state.hasPassword, state.remember], ["127.0.0.1", server.port, "utilisateur-test", true, true]);
  assert.strictEqual(state.password, undefined);
  assert.strictEqual((await next["game:analyze"]({ ...input, password: "", remember: true })).unverified.length, 0); // envoi memorise
  await assert.rejects(next["game:analyze"]({ ...input, user: "autre", password: "" }), /mot de passe/);

  await next["game:unremember"]();
  assert.deepStrictEqual(onDisk(), []);
  await next["game:analyze"]({ ...input, remember: true });
  await next["game:forget"]();
  assert.deepStrictEqual(onDisk(), []);
  assert.strictEqual((await next["game:state"]()).hasPassword, false);
});
