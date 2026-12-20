"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { refusal, diffFolder } = require("../src/main/publish");

const sha1 = (text) => crypto.createHash("sha1").update(text).digest("hex");
const entry = (p, content) => ({ path: p, size: content.length, hash: sha1(content) });

function folder(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lp-pub-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

test("ajouts, modifications, suppressions, identiques", async () => {
  const root = folder({ "mods/same.jar": "aaa", "mods/changed.jar": "new", "mods/added.jar": "x" });
  const remote = [entry("mods/same.jar", "aaa"), entry("mods/changed.jar", "old"), entry("mods/gone.jar", "g")];
  const diff = await diffFolder(root, remote, {});
  assert.deepStrictEqual(diff.add.map((f) => f.path), ["mods/added.jar"]);
  assert.deepStrictEqual(diff.modify.map((f) => f.path), ["mods/changed.jar"]);
  assert.deepStrictEqual(diff.remove.map((f) => f.path), ["mods/gone.jar"]);
});

test("aucune suppression hors des dossiers presents en local", async () => {
  const root = folder({ "mods/a.jar": "a" });
  const remote = [entry("mods/a.jar", "a"), entry("config/x.toml", "c"), entry("blueprints/y.nbt", "b"), entry("servers.dat", "s")];
  assert.deepStrictEqual((await diffFolder(root, remote, {})).remove, []);
  assert.deepStrictEqual((await diffFolder(folder({}), remote, {})).remove, []); // dossier vide : rien n'est efface
});

test("fichiers ignores (ancienne liste et regles) : ni envoyes ni supprimes", async () => {
  const root = folder({ "mods/a.jar": "a", "config/mine.toml": "m", "config/fancymenu/m.txt": "f" });
  const remote = [entry("config/other.toml", "o"), entry("config/fancymenu/old.txt", "z")];
  const legacy = await diffFolder(root, remote, { ignored: ["config"] });
  assert.deepStrictEqual(legacy.add.map((f) => f.path), ["mods/a.jar"]);
  assert.deepStrictEqual(legacy.remove, []);
  assert.strictEqual(legacy.ignored, 2);
  const rules = await diffFolder(root, remote, { rules: [{ path: "config/fancymenu", action: "verify" }] });
  assert.deepStrictEqual(rules.add.map((f) => f.path).sort(), ["config/fancymenu/m.txt", "mods/a.jar"]);
  assert.deepStrictEqual(rules.remove.map((f) => f.path), ["config/fancymenu/old.txt"]);
});

test("casse differente : remplace le fichier du serveur, sans doublon ni suppression", async () => {
  const root = folder({ "mods/Sodium.jar": "new" });
  const diff = await diffFolder(root, [entry("mods/sodium.jar", "old")], {});
  assert.deepStrictEqual([diff.add.length, diff.remove.length], [0, 0]);
  assert.strictEqual(diff.modify[0].path, "mods/sodium.jar");
});

test("fichiers refuses par le site : signales, jamais envoyes", async () => {
  const root = folder({ "options.txt": "o", "saves/w/level.dat": "w", "mods/virus.exe": "v", "mods/shell.php.jar": "s", "mods/vide.jar": "", ".git/x.txt": "g" });
  const diff = await diffFolder(root, [], {});
  assert.deepStrictEqual(diff.add, []);
  assert.deepStrictEqual(diff.skipped.map((f) => f.path).sort(), ["mods/shell.php.jar", "mods/vide.jar", "mods/virus.exe"]);
  assert.strictEqual(diff.ignored, 2); // options.txt et saves : personnels, meme sans liste d'ignores
  assert.strictEqual(refusal("mods/Mod [1.20] + lib.jar", 10), null);
  assert.ok(refusal("mods/a?.jar", 10));
});
