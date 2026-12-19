"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { compileRules } = require("../src/main/rules");
const { cleanExtraFiles, loadHashCache, saveHashCache, isCached, rememberFiles } = require("../src/main/sync");

function fakeInstance(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lp-inst-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}
const exists = (root, rel) => fs.existsSync(path.join(root, ...rel.split("/")));

test("nettoyage : supprime seulement les fichiers en trop des dossiers clean", () => {
  const root = fakeInstance({
    "mods/a.jar": "1", "mods/old.jar": "2", "mods/mcef-cache/x.bin": "3",
    "config/fancymenu/old.txt": "4", "config/fancymenu/keep.txt": "5", "config/sodium.json": "6",
    "options.txt": "7", "saves/w/level.dat": "8", "resourcepacks/mine.zip": "9"
  });
  const compiled = compileRules([
    { path: "mods/mcef-cache", action: "ignore" },
    { path: "config/fancymenu", action: "verify", clean: true },
    { path: "resourcepacks", action: "verify" }
  ]);
  const removed = cleanExtraFiles(root, compiled, ["mods/a.jar", "config/fancymenu/keep.txt"]);
  assert.deepStrictEqual(removed.sort(), ["config/fancymenu/old.txt", "mods/old.jar"]);
  for (const kept of ["mods/a.jar", "mods/mcef-cache/x.bin", "config/fancymenu/keep.txt", "config/sodium.json", "options.txt", "saves/w/level.dat", "resourcepacks/mine.zip"]) {
    assert.ok(exists(root, kept), kept);
  }
  assert.ok(!exists(root, "mods/old.jar"));
});

test("nettoyage : ne sort jamais du dossier de l'instance (regle avec ..)", () => {
  const root = fakeInstance({ "mods/a.jar": "1" });
  const outside = path.join(path.dirname(root), "lp-dehors.txt");
  fs.writeFileSync(outside, "x");
  const compiled = compileRules([{ path: "../lp-dehors.txt", action: "verify", clean: true }, { path: "mods/../../lp-dehors.txt", action: "verify", clean: true }]);
  assert.deepStrictEqual(cleanExtraFiles(root, compiled, []), ["mods/a.jar"]); // seul « mods » par defaut
  assert.ok(fs.existsSync(outside));
  fs.unlinkSync(outside);
});

test("nettoyage : les liens symboliques ne sont pas suivis", { skip: process.platform === "win32" }, () => {
  const root = fakeInstance({ "mods/a.jar": "1" });
  const other = fakeInstance({ "precieux.txt": "x" });
  fs.symlinkSync(other, path.join(root, "mods", "lien"), "dir");
  cleanExtraFiles(root, compileRules([]), ["mods/a.jar"]);
  assert.ok(exists(other, "precieux.txt"));
});

test("nettoyage : dossier absent ou casse differente", () => {
  const root = fakeInstance({ "Mods/A.JAR": "1" });
  const removed = cleanExtraFiles(root, compileRules([]), ["mods/a.jar"]);
  assert.deepStrictEqual(removed, []);
  assert.deepStrictEqual(cleanExtraFiles(fakeInstance({}), compileRules([]), []), []);
});

test("cache d'empreintes : meme taille/date/empreinte = reconnu, sinon non", () => {
  const root = fakeInstance({ "mods/a.jar": "contenu" });
  const file = { path: "mods/a.jar", hash: "h1", size: 7 };
  let cache = {};
  assert.strictEqual(isCached(cache, "Inst", root, file), false);
  cache = rememberFiles(cache, "Inst", root, [file]);
  assert.strictEqual(isCached(cache, "Inst", root, file), true);
  assert.strictEqual(isCached(cache, "Inst", root, { ...file, hash: "h2" }), false); // le serveur a une autre version
  assert.strictEqual(isCached(cache, "Inst", root, { ...file, path: "MODS/A.JAR" }), true); // casse
  fs.writeFileSync(path.join(root, "mods", "a.jar"), "modifie!!");
  assert.strictEqual(isCached(cache, "Inst", root, file), false); // fichier change
  const cacheFile = path.join(root, "cache", "h.json");
  saveHashCache(cacheFile, cache);
  assert.deepStrictEqual(loadHashCache(cacheFile), cache);
  assert.deepStrictEqual(loadHashCache(path.join(root, "absent.json")), {});
});

test("cache : une taille differente de celle du serveur n'est pas memorisee", () => {
  const root = fakeInstance({ "mods/a.jar": "abc" });
  const cache = rememberFiles({}, "Inst", root, [{ path: "mods/a.jar", hash: "h", size: 99 }]);
  assert.deepStrictEqual(cache, {});
});

test("instance complete (faux dossier) : verifie, nettoie, ignore, cache", () => {
  const { prepareVerified } = require("../src/main/sync");
  const root = fakeInstance({
    "mods/a.jar": "aaa", "mods/vieux.jar": "x", "mods/mcef-cache/c.bin": "c",
    "config/sodium.json": "joueur", "config/fancymenu/menu.txt": "ancien",
    "options.txt": "joueur", "saves/monde/level.dat": "monde"
  });
  const compiled = compileRules([
    { path: "mods/mcef-cache", action: "ignore" },
    { path: "config", action: "ignore" },
    { path: "config/fancymenu", action: "verify", clean: true }
  ]);
  const mapped = [
    { path: "mods/a.jar", hash: "ha", size: 3 }, { path: "mods/b.jar", hash: "hb", size: 5 },
    { path: "mods/mcef-cache/c.bin", hash: "hc", size: 1 },
    { path: "config/sodium.json", hash: "hs", size: 9 }, { path: "config/fancymenu/menu.txt", hash: "hm", size: 6 },
    { path: "options.txt", hash: "ho", size: 1 }
  ];
  const hashFile = path.join(root, "launcher", "empreintes.json");
  const run = () => prepareVerified({ compiled, mapped, instanceName: "Test", instanceRoot: root, hashFile });
  let result = run();
  assert.deepStrictEqual(result.verified.map((f) => f.path), ["mods/a.jar", "mods/b.jar", "config/fancymenu/menu.txt"]);
  assert.deepStrictEqual(result.removed, ["mods/vieux.jar"]);
  assert.strictEqual(result.toCheck.length, 3); // cache vide
  for (const kept of ["config/sodium.json", "options.txt", "saves/monde/level.dat", "mods/mcef-cache/c.bin"]) assert.ok(exists(root, kept), kept);
  // apres un lancement reussi : les fichiers presents sont memorises, seul le manquant reste a verifier
  saveHashCache(hashFile, rememberFiles(result.hashCache, "Test", root, result.verified));
  result = run();
  assert.deepStrictEqual(result.toCheck.map((f) => f.path), ["mods/b.jar"]); // b.jar est absent ; les autres sont connus (la bibliotheque les avait corriges avant le lancement)
  fs.writeFileSync(path.join(root, "mods", "a.jar"), "modifie");
  assert.deepStrictEqual(run().toCheck.map((f) => f.path), ["mods/a.jar", "mods/b.jar"]); // fichier change : releve
});
