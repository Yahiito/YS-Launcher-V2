"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { normalizePath, compileRules, resolve, filterManifest, extraFiles, cleanRoots } = require("../src/main/rules");

const rules = (list) => compileRules(list);
const action = (compiled, path) => resolve(compiled, path).action;

test("par defaut : mods verifie et nettoye, tout le reste ignore", () => {
  const c = rules([]);
  assert.strictEqual(action(c, "mods/a.jar"), "verify");
  assert.strictEqual(resolve(c, "mods/a.jar").clean, true);
  for (const p of ["options.txt", "saves/w/level.dat", "config/x.toml", "logs/latest.log", "screenshots/a.png"]) assert.strictEqual(action(c, p), "ignore");
});

test("ignore mods/mcef-cache/ dans mods/ verifie", () => {
  const c = rules([{ path: "mods/mcef-cache/", action: "ignore" }]);
  assert.strictEqual(action(c, "mods/a.jar"), "verify");
  assert.strictEqual(action(c, "mods/mcef-cache/chromium.dll"), "ignore");
  assert.strictEqual(action(c, "mods/mcef-cache"), "ignore");
});

test("verify config/fancymenu/ dans config/ ignore", () => {
  const c = rules([{ path: "config", action: "ignore" }, { path: "config/fancymenu/", action: "verify" }]);
  assert.strictEqual(action(c, "config/sodium.json"), "ignore");
  assert.strictEqual(action(c, "config/fancymenu/menu.txt"), "verify");
  assert.strictEqual(action(c, "config/fancymenu/sub/x.png"), "verify");
});

test("imbrication sur plusieurs niveaux dans les deux sens", () => {
  const c = rules([
    { path: "mods/a/", action: "ignore" },
    { path: "mods/a/b/", action: "verify" },
    { path: "mods/a/b/c/", action: "ignore" }
  ]);
  assert.strictEqual(action(c, "mods/x.jar"), "verify");
  assert.strictEqual(action(c, "mods/a/x.jar"), "ignore");
  assert.strictEqual(action(c, "mods/a/b/x.jar"), "verify");
  assert.strictEqual(action(c, "mods/a/b/c/x.jar"), "ignore");
  assert.strictEqual(action(c, "mods/a/b/c/d/x.jar"), "ignore");
});

test("egalite exacte : ignore gagne, quel que soit l'ordre", () => {
  for (const list of [
    [{ path: "config/x.toml", action: "verify" }, { path: "config/x.toml", action: "ignore" }],
    [{ path: "config/x.toml", action: "ignore" }, { path: "config/x.toml", action: "verify" }],
    [{ path: "Config/X.toml", action: "verify" }, { path: "config\\x.toml", action: "ignore" }]
  ]) assert.strictEqual(action(rules(list), "config/x.toml"), "ignore");
});

test("une regle explicite sur mods remplace le defaut", () => {
  const c = rules([{ path: "mods", action: "ignore" }]);
  assert.strictEqual(action(c, "mods/a.jar"), "ignore");
  const d = rules([{ path: "mods/", action: "verify" }]);
  assert.strictEqual(resolve(d, "mods/a.jar").clean, false); // pas de nettoyage sans « clean »
});

test("dossier ou fichier : segment entier seulement", () => {
  const c = rules([{ path: "config", action: "verify" }, { path: "options.txt", action: "verify" }]);
  assert.strictEqual(action(c, "config/a"), "verify");
  assert.strictEqual(action(c, "configs/a"), "ignore"); // pas un prefixe de texte
  assert.strictEqual(action(c, "config.json"), "ignore");
  assert.strictEqual(action(c, "options.txt"), "verify");
  assert.strictEqual(action(c, "options.txt.bak"), "ignore");
});

test("casse ignoree", () => {
  const c = rules([{ path: "Config/FancyMenu", action: "verify" }]);
  assert.strictEqual(action(c, "config/fancymenu/A.TXT"), "verify");
  assert.strictEqual(action(c, "MODS/A.JAR"), "verify");
});

test("barres inverses Windows et ./", () => {
  const c = rules([{ path: "config\\fancymenu\\", action: "verify" }]);
  assert.strictEqual(action(c, "config\\fancymenu\\a.txt"), "verify");
  assert.strictEqual(action(c, "./config//fancymenu/a.txt"), "verify");
});

test("chemins dangereux : refuses et ignores", () => {
  for (const p of ["../mods/a.jar", "mods/../../x", "mods/..", "/etc/passwd", "C:\\Windows\\x", "mods/a\0.jar", "", "   ".trim(), "..\\x"]) {
    assert.strictEqual(normalizePath(p), null, p);
    assert.strictEqual(action(rules([]), p), "ignore", p);
  }
  const c = rules([{ path: "../x", action: "verify" }, { path: "/abs", action: "verify" }, { path: "a", action: "oups" }, null, { action: "verify" }]);
  assert.strictEqual(c.problems.length, 5);
  assert.strictEqual(c.rules.length, 1); // seul le defaut mods reste
});

test("filtrage du manifeste, seed", () => {
  const files = [
    { path: "mods/a.jar" }, { path: "mods/mcef-cache/x.bin" }, { path: "config/a.toml" },
    { path: "config/fancymenu/m.txt" }, { path: "options.txt" }, { path: "../evil" }
  ];
  const c = rules([{ path: "mods/mcef-cache", action: "ignore" }, { path: "config", action: "ignore" }, { path: "config/fancymenu", action: "verify" }, { path: "options.txt", action: "ignore", seed: true }]);
  assert.deepStrictEqual(filterManifest(files, c, () => true).map((f) => f.path), ["mods/a.jar", "config/fancymenu/m.txt"]);
  assert.deepStrictEqual(filterManifest(files, c, (p) => p !== "options.txt").map((f) => f.path), ["mods/a.jar", "config/fancymenu/m.txt", "options.txt"]);
});

test("nettoyage : seulement verify + clean, jamais l'ignore", () => {
  const c = rules([{ path: "mods/mcef-cache", action: "ignore" }, { path: "config/fancymenu", action: "verify", clean: true }, { path: "resourcepacks", action: "verify" }]);
  const extra = extraFiles(
    ["mods/a.jar", "mods/OLD.jar", "mods/mcef-cache/x.bin", "config/fancymenu/old.txt", "config/other.toml", "resourcepacks/mine.zip", "options.txt", "../x"],
    ["mods/A.jar"],
    c
  );
  assert.deepStrictEqual(extra.sort(), ["config/fancymenu/old.txt", "mods/OLD.jar"]);
  assert.deepStrictEqual(cleanRoots(c).sort(), ["config/fancymenu", "mods"]);
});
