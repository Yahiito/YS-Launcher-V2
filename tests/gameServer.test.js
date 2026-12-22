"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { zone, connectServer, diffServer, sendServer } = require("../src/main/gameServer");
const { startFtp } = require("./fakeFtp");

const ALL = null; // diffServer : tous les dossiers permis
const yes = { plain: async () => true, certificate: async () => true };

function folder(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lp-ftp-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

const login = (server, approve = yes, password = "secret-de-test", extra = {}) =>
  connectServer({ host: "127.0.0.1", port: server.port, user: "test", password }, { approve, timeout: 4000, ...extra });

const remoteStart = () => ({
  "mods/garde.jar": "garde", "mods/change.jar": "ancien-contenu", "mods/vieux.jar": "vieux",
  "config/lapapeterie_acces-common.toml": "cle-du-serveur", "config/serveur-seul.toml": "s", "config/a.toml": "ancien",
  "server.properties": "p", "ops.json": "[]", "world/level.dat": "w", "mods/cache/x.bin": "c"
});

const localStart = () => folder({
  "mods/garde.jar": "garde", "mods/change.jar": "nouveau", "mods/neuf.jar": "neuf",
  "config/a.toml": "nouveau-reglage", "config/sous/b.toml": "b", "config/lapapeterie_acces-common.toml": "cle-locale-fausse",
  "server.properties": "local", "world/level.dat": "local"
});

test("chemins : mondes, logs, dossiers caches et fichiers a la racine interdits, majuscules comprises", () => {
  for (const [good, top] of [["mods/a.jar", "mods"], ["config/x/y.toml", "config"], ["defaultconfigs/a.toml", "defaultconfigs"], ["kubejs/server_scripts/a.js", "kubejs"], ["datapacks/p.zip", "datapacks"]]) {
    assert.strictEqual(zone(good), top, good);
  }
  for (const bad of ["server.properties", "ops.json", "whitelist.json", "world/level.dat", "World/a.json", "WORLD_NETHER/a.json", "logs/latest.log", "LOGS/a.txt", "Crash-Reports/a.txt", "Backups/a.zip", "libraries/a.jar", "Versions/a.jar", "saves/s/a.json", ".fabric/a.jar", ".git/config", "config/.cache/a.json", "mods", "mods/sub/a.jar", "mods/a.txt",
    "Mods/a.jar", "mods/../server.properties", "../mods/a.jar", "/mods/a.jar", "mods\\a.jar", "mods/a.jar\r\nDELE server.properties", "mods/a.jar.lptmp", "config/run.sh", "kubejs/x.EXE", "config/a.bat.txt"]) {
    assert.strictEqual(zone(bad), null, bad);
  }
});

test("dossier parent : tous les dossiers vont a la racine ; mondes refuses en local et sur le serveur", async () => {
  const server = await startFtp({ files: {
    "mods/a.jar": "a", "server.properties": "motd=x\nlevel-name=MonUnivers\n", "monunivers/readme.txt": "m",
    "cache/x/region/r.0.0.mca": "r", "Config/c.toml": "v=1"
  } });
  const { client } = await login(server);
  const root = folder({
    "mods/a.jar": "a", "config/c.toml": "v=22", "kubejs/s.js": "js", "defaultconfigs/d.toml": "d",
    "MonUnivers/note.txt": "n", "cache/x/y.txt": "y", "carte/data/level.dat": "l", "morceau/a/b/region/r.0.0.mca": "r", "config/lapapeterie_acces.json": "locale", "partie/playerdata/p.dat": "p",
    "Logs/a.txt": "a", ".secret/a.txt": "a", "server.properties": "level-name=autre", "ops.json": "[]"
  });
  const diff = await diffServer(root, client, {});
  assert.deepStrictEqual(diff.add.map((f) => f.path).sort(), ["defaultconfigs/d.toml", "kubejs/s.js"]);
  assert.deepStrictEqual(diff.modify.map((f) => f.path), ["Config/c.toml"]); // casse du serveur
  assert.deepStrictEqual(diff.folders.sort(), ["Config", "defaultconfigs", "kubejs", "mods"]);
  const refused = diff.skipped.map((f) => f.path).sort();
  assert.deepStrictEqual(refused, [".secret/", "Logs/", "MonUnivers/", "cache/", "carte/", "config/lapapeterie_acces.json", "morceau/", "partie/"]);
  await sendServer(client, { files: [...diff.add, ...diff.modify], removals: diff.remove }, { folders: diff.folders });
  assert.strictEqual(server.text("kubejs/s.js"), "js");
  assert.strictEqual(server.text("Config/c.toml"), "v=22");
  assert.strictEqual(server.text("monunivers/note.txt"), undefined);
  assert.strictEqual(server.text("server.properties"), "motd=x\nlevel-name=MonUnivers\n");
  assert.ok(!server.state.commands.some((line) => /^(STOR|DELE|RNFR|MKD) (monunivers|MonUnivers|cache)/i.test(line)));
  client.close();
  server.close();
});

test("dossier « mods » choisi par erreur : message clair, rien n'est lu ni envoye", async () => {
  const server = await startFtp({ files: { "mods/a.jar": "a" } });
  const { client } = await login(server);
  const parent = folder({ "mods/a.jar": "a", "mods/b.jar": "b" });
  await assert.rejects(diffServer(path.join(parent, "mods"), client, {}), /dossier au-dessus/);
  await assert.rejects(diffServer(folder({ "a.jar": "a" }), client, {}), /dossier au-dessus/);
  assert.ok(!server.state.commands.some((line) => /^(MLSD|STOR)/.test(line)));
  client.close();
  server.close();
});

test("comparaison : ajouts, remplacements, suppressions ; config jamais supprimee ; cle protegee", async () => {
  const server = await startFtp({ files: remoteStart() });
  const { client } = await login(server);
  const root = localStart();
  const mods = await diffServer(root, client, { folders: ["mods"] });
  assert.deepStrictEqual(mods.add.map((f) => f.path), ["mods/neuf.jar"]);
  assert.deepStrictEqual(mods.modify.map((f) => [f.path, f.reason]), [["mods/change.jar", "taille differente"]]);
  assert.deepStrictEqual(mods.remove.map((f) => f.path), ["mods/vieux.jar"]);
  const all = await diffServer(root, client, { folders: ALL });
  assert.deepStrictEqual(all.add.map((f) => f.path).sort(), ["config/sous/b.toml", "mods/neuf.jar"]);
  assert.deepStrictEqual(all.remove.map((f) => f.path), ["mods/vieux.jar"]);
  assert.deepStrictEqual(all.skipped.map((f) => f.path), ["world/", "config/lapapeterie_acces-common.toml"]);
  // meme taille mais empreinte memorisee differente
  const same = await diffServer(root, client, { folders: ["mods"], memory: { "mods/garde.jar": { size: 5, sha1: "autre" } } });
  assert.ok(same.modify.some((f) => f.path === "mods/garde.jar" && f.reason === "contenu different"));
  // dossier local sans mods : aucune suppression
  assert.deepStrictEqual((await diffServer(folder({ "config/a.toml": "x" }), client, { folders: ALL })).remove, []);
  client.close();
  server.close();
});

for (const [label, dropped] of [["ancien mis de cote", (from) => from === "mods/change.jar"], ["nouveau mis en place", (from) => from === "mods/change.jar.lptmp"], ["suppression", (from) => from === "mods/vieux.jar"]]) {
  test(`connexion perdue juste apres un renommage (${label}) : etat de depart retabli`, async () => {
    const server = await startFtp({ files: remoteStart(), dropAfterRename: dropped });
    const open = async () => (await login(server)).client;
    const client = await open();
    const diff = await diffServer(localStart(), client, { folders: ["mods"] });
    await assert.rejects(sendServer(client, { files: [...diff.add, ...diff.modify], removals: diff.remove }, { reconnect: open }), /etat de depart a ete retabli/);
    for (const [name, content] of Object.entries(remoteStart())) assert.strictEqual(server.text(name), content, name);
    assert.ok(![...server.state.files.keys()].some((name) => /\.lp(tmp|old)$/.test(name)));
    server.close();
  });
}

test("connexion perdue sans reconnexion possible : aucune fausse promesse", async () => {
  const server = await startFtp({ files: remoteStart(), dropAfterRename: (from) => from === "mods/change.jar" });
  const { client } = await login(server);
  const diff = await diffServer(localStart(), client, { folders: ["mods"] });
  await assert.rejects(sendServer(client, { files: diff.modify, removals: [] }), /non confirme.*mods\/change\.jar/);
  server.close();
});

test("meme taille : mods signales non verifies, config comparee ; liens symboliques ignores", async () => {
  const server = await startFtp({ files: { "mods/a.jar": "10", "config/c.toml": "v=10" } });
  const { client } = await login(server);
  const root = folder({ "mods/a.jar": "20", "config/c.toml": "v=20" });
  const outside = folder({ "secret.jar": "s", "secret.toml": "s" });
  fs.symlinkSync(outside, path.join(root, "config", "lien"), "junction");
  const diff = await diffServer(root, client, { folders: ALL });
  assert.deepStrictEqual(diff.unverified.map((f) => f.path), ["mods/a.jar"]);
  assert.deepStrictEqual(diff.modify.map((f) => [f.path, f.reason]), [["config/c.toml", "contenu different"]]);
  assert.deepStrictEqual(diff.add, []);
  const linked = folder({});
  fs.symlinkSync(outside, path.join(linked, "mods"), "junction");
  assert.deepStrictEqual((await diffServer(linked, client, {})).add, []);
  client.close();
  server.close();
});

test("le jar du mod d'acces suit les mods ; seule sa cle de config est protegee", async () => {
  const jar = "mods/lapapeterie_acces-1.0.jar";
  const key = "config/lapapeterie_acces-common.toml";
  const server = await startFtp({ files: { [jar]: "v1", [key]: "cle-du-serveur" } });
  const { client } = await login(server);
  const same = await diffServer(folder({ [jar]: "v1", [key]: "locale" }), client, { folders: ALL });
  assert.deepStrictEqual([same.remove, same.unverified.map((f) => f.path), same.skipped.map((f) => f.path)], [[], [jar], [key]]);
  assert.deepStrictEqual((await diffServer(folder({ [jar]: "v1 modifie" }), client, {})).modify.map((f) => f.path), [jar]);
  const next = await diffServer(folder({ "mods/lapapeterie_acces-2.0.jar": "v2" }), client, {});
  assert.deepStrictEqual([next.add.map((f) => f.path), next.remove.map((f) => f.path)], [["mods/lapapeterie_acces-2.0.jar"], [jar]]);
  await sendServer(client, { files: next.add, removals: next.remove });
  assert.strictEqual(server.text("mods/lapapeterie_acces-2.0.jar"), "v2");
  assert.strictEqual(server.text(key), "cle-du-serveur");
  client.close();
  server.close();
});

test("envoi complet : remplace, ajoute, supprime apres reussite, ne touche a rien d'autre", async () => {
  const server = await startFtp({ files: remoteStart() });
  const { client } = await login(server);
  const diff = await diffServer(localStart(), client, { folders: ALL });
  const result = await sendServer(client, { files: [...diff.add, ...diff.modify], removals: diff.remove }, { folders: diff.folders });
  assert.deepStrictEqual([result.sent, result.removed], [4, 1]);
  assert.strictEqual(server.text("mods/change.jar"), "nouveau");
  assert.strictEqual(server.text("mods/neuf.jar"), "neuf");
  assert.strictEqual(server.text("config/a.toml"), "nouveau-reglage");
  assert.strictEqual(server.text("config/sous/b.toml"), "b");
  assert.strictEqual(server.text("mods/vieux.jar"), undefined);
  assert.strictEqual(server.text("config/lapapeterie_acces-common.toml"), "cle-du-serveur");
  for (const [name, content] of [["server.properties", "p"], ["world/level.dat", "w"], ["config/serveur-seul.toml", "s"], ["mods/cache/x.bin", "c"]]) assert.strictEqual(server.text(name), content);
  assert.ok(![...server.state.files.keys()].some((name) => /\.lp(tmp|old)$/.test(name)));
  client.close();
  server.close();
});

test("envoi coupe : rien n'est modifie ni supprime", async () => {
  const server = await startFtp({ files: remoteStart(), cutStor: 2 });
  const open = async () => (await login(server)).client;
  const client = await open();
  const diff = await diffServer(localStart(), client, { folders: ["mods"] });
  await assert.rejects(sendServer(client, { files: [...diff.add, ...diff.modify], removals: diff.remove }, { reconnect: open }), /Aucun fichier du serveur n'a ete modifie/);
  for (const [name, content] of Object.entries(remoteStart())) assert.strictEqual(server.text(name), content, name);
  assert.ok(![...server.state.files.keys()].some((name) => name.endsWith(".lptmp")));
  server.close();
});

test("renommage refuse en cours de permutation : etat de depart retabli", async () => {
  const server = await startFtp({ files: remoteStart(), failRename: (from) => from === "mods/vieux.jar" });
  const { client } = await login(server);
  const diff = await diffServer(localStart(), client, { folders: ["mods"] });
  await assert.rejects(sendServer(client, { files: [...diff.add, ...diff.modify], removals: diff.remove }), /etat de depart a ete retabli/);
  assert.strictEqual(server.text("mods/change.jar"), "ancien-contenu");
  assert.strictEqual(server.text("mods/neuf.jar"), undefined);
  assert.strictEqual(server.text("mods/vieux.jar"), "vieux");
  client.close();
  server.close();
});

test("chemins interdits refuses a l'envoi, avant toute commande d'ecriture", async () => {
  const server = await startFtp({ files: remoteStart() });
  const { client } = await login(server);
  const file = { path: "server.properties", full: __filename, size: 1 };
  await assert.rejects(sendServer(client, { files: [file], removals: [] }, { folders: ["mods", "config"] }), /Chemin interdit/);
  await assert.rejects(sendServer(client, { files: [], removals: [{ path: "config/a.toml" }] }, { folders: ["mods", "config"] }), /Suppression interdite/);
  await assert.rejects(sendServer(client, { files: [], removals: [{ path: "world/level.dat" }] }), /Suppression interdite/);
  assert.ok(!server.state.commands.some((line) => /^(STOR|DELE|RNFR)/.test(line)));
  client.close();
  server.close();
});

test("mauvais mot de passe : message clair sans le mot de passe", async () => {
  const server = await startFtp();
  await assert.rejects(login(server, yes, "mauvais-mdp-de-test"), (error) => /refuse/.test(error.message) && !error.message.includes("mauvais-mdp-de-test"));
  server.close();
});

test("dossier mods absent (mauvais compte) : arret", async () => {
  const server = await startFtp({ files: { "autre.txt": "x" } });
  const { client } = await login(server);
  await assert.rejects(diffServer(localStart(), client, { folders: ["mods"] }), /mods/);
  client.close();
  server.close();
});

test("sans chiffrement : mot de passe envoye seulement apres accord", async () => {
  const server = await startFtp();
  await assert.rejects(login(server, { ...yes, plain: async () => false }), /annulee/);
  assert.ok(!server.state.commands.some((line) => line.startsWith("USER") || line.startsWith("PASS")));
  const { client, encrypted } = await login(server);
  assert.strictEqual(encrypted, false);
  client.close();
  server.close();
});

let keys = null;
try {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lp-tls-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", path.join(dir, "k.pem"), "-out", path.join(dir, "c.pem")], { stdio: "ignore" });
  keys = { key: fs.readFileSync(path.join(dir, "k.pem")), cert: fs.readFileSync(path.join(dir, "c.pem")) };
} catch {
  keys = null;
}

test("FTPS : certificat non verifiable refuse sans accord, accepte puis memorise", { skip: !keys }, async () => {
  const server = await startFtp({ files: remoteStart(), tlsKeys: keys });
  await assert.rejects(login(server, { ...yes, certificate: async () => false }), /certificat/);
  assert.ok(!server.state.commands.some((line) => line.startsWith("PASS")));
  const first = await login(server);
  assert.ok(first.encrypted && first.fingerprint);
  first.client.close();
  let asked = 0;
  const approve = { plain: async () => assert.fail("jamais en clair"), certificate: async () => { asked += 1; return false; } };
  const second = await login(server, approve, "secret-de-test", { pinned: first.fingerprint });
  assert.strictEqual(asked, 0);
  const diff = await diffServer(localStart(), second.client, { folders: ["mods"] });
  const result = await sendServer(second.client, { files: [...diff.add, ...diff.modify], removals: diff.remove });
  assert.strictEqual(result.sent, 2);
  assert.strictEqual(server.text("mods/neuf.jar"), "neuf");
  assert.ok(!server.state.sentClear);
  second.client.close();
  await assert.rejects(login(server, approve, "secret-de-test", { pinned: "AA:BB" }), /certificat/); // certificat change
  assert.strictEqual(asked, 1);
  server.close();
});
