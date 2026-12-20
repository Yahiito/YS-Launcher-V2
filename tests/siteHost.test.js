"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { pickSite } = require("../src/main/siteHost");

const bases = [
  { web: "https://nouveau.test/Minecraft", launcher: "https://nouveau.test/Minecraft/YS-Launcher" },
  { web: "https://ancien.test/Minecraft", launcher: "https://ancien.test/Minecraft/YS-Launcher" }
];
const reply = (status, body) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

function fake(map) {
  return async (url, init) => {
    const host = new URL(url).host;
    if (!map[host]) throw new Error("injoignable");
    return map[host](url, init);
  };
}

test("le nouveau site est choisi quand il repond comme le vrai site", async () => {
  const picked = await pickSite(bases, fake({ "nouveau.test": reply(400, { error: "Identifiant incorrect." }), "ancien.test": reply(400, { error: "Identifiant incorrect." }) }));
  assert.strictEqual(picked, bases[0]);
});

test("nouveau site absent, en erreur serveur, redirige ou page HTML : on garde l'ancien", async () => {
  for (const nouveau of [undefined, reply(500, { error: "Erreur serveur." }), reply(404, "<html>introuvable</html>"), reply(200, { ok: true }), reply(400, "pas du json")]) {
    const picked = await pickSite(bases, fake({ ...(nouveau ? { "nouveau.test": nouveau } : {}), "ancien.test": reply(400, { error: "Identifiant incorrect." }) }));
    assert.strictEqual(picked, bases[1]);
  }
});

test("aucun ne repond : premiere adresse de la liste, sans planter", async () => {
  assert.strictEqual(await pickSite(bases, fake({})), bases[0]);
});

test("la sonde n'envoie aucun identifiant", async () => {
  let sent = null;
  await pickSite(bases.slice(0, 1), async (url, init) => { sent = init.body; return new Response(JSON.stringify({ error: "Identifiant incorrect." }), { status: 400 }); });
  assert.strictEqual(sent, "{}");
});
