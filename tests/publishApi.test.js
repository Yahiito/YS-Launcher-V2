"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { createClient } = require("../src/main/publishApi");

/* Fausse API du site, avec les reponses decrites par la session du site. */
function fakeSite({ forgetAfter = 0 } = {}) {
  const state = { parts: new Map(), files: {}, deleted: [], tokens: [], chunks: 0 };
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://x");
    const api = url.searchParams.get("api");
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const reply = (data, status = 200) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(data));
    };
    if (api === "login") {
      const { email, password } = JSON.parse(body);
      return email === "a@b.c" && password === "bon" ? reply({ ok: true, token: "T", chunk: 4 }) : reply({ error: "Identifiants incorrects." }, 403);
    }
    if (request.headers["x-admin-token"] !== "T") return reply({ ok: false, error: "Reconnecte-toi." }, 401);
    state.tokens.push(api);
    const form = new URLSearchParams(body.toString());
    if (api === "init") {
      const meta = Object.fromEntries(form);
      state.parts.set("id1", { meta, data: Buffer.alloc(0) });
      return reply({ ok: true, id: "id1", received: 0, chunk: 4 });
    }
    const part = state.parts.get(url.searchParams.get("id"));
    if (api === "chunk") {
      const offset = Number(url.searchParams.get("offset"));
      if (offset !== part.data.length) return reply({ ok: false, error: "offset", received: part.data.length });
      part.data = Buffer.concat([part.data, body]);
      // Simule un morceau recu mais dont la reponse est perdue : le client doit reprendre au bon endroit.
      if (++state.chunks === forgetAfter) return reply({ ok: false, error: "offset", received: part.data.length });
      return reply({ ok: true, received: part.data.length });
    }
    if (api === "finish") {
      if (crypto.createHash("sha256").update(part.data).digest("hex") !== part.meta.sha256) return reply({ ok: false, error: "SHA" });
      state.files[`${part.meta.dest}/${part.meta.name}`] = part.data.toString();
      return reply({ ok: true });
    }
    if (api === "delete") {
      if (form.get("confirm") !== "1") return reply({ ok: false, error: "confirm" });
      state.deleted.push(form.get("path"));
      return reply({ ok: true });
    }
    return reply({ ok: true });
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ state, server, base: `http://127.0.0.1:${server.address().port}/api.php` })));
}

function localFile(relative, content) {
  const full = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lp-api-")), "f");
  fs.writeFileSync(full, content);
  return { path: relative, full, size: content.length };
}

test("connexion, envoi par morceaux, reprise, suppression, deconnexion", async () => {
  const site = await fakeSite({ forgetAfter: 2 });
  const client = createClient({ base: site.base });
  await client.login("a@b.c", "bon");
  const progress = [];
  await client.upload("Test", localFile("mods/x.jar", "0123456789abcdef"), (n) => progress.push(n));
  assert.strictEqual(site.state.files["mods/x.jar"], "0123456789abcdef");
  assert.strictEqual(progress.at(-1), 16);
  await client.remove("Test", "mods/old.jar");
  assert.deepStrictEqual(site.state.deleted, ["mods/old.jar"]);
  await client.logout();
  assert.strictEqual(client.connected, false);
  site.server.close();
});

test("reponse non JSON : message avec l'appel, le code HTTP et le debut du corps", async () => {
  const client = createClient({ base: "http://x/api.php", fetchImpl: async () => new Response("<b>Fatal error</b>", { status: 500 }) });
  await assert.rejects(client.instances(), /Fatal error.*\(instances, HTTP 500\)/);
});

test("mauvais mot de passe et jeton refuse : message clair, pas de session", async () => {
  const site = await fakeSite();
  const client = createClient({ base: site.base });
  await assert.rejects(client.login("a@b.c", "faux"), /Identifiants incorrects/);
  await assert.rejects(client.remove("Test", "mods/a.jar"), /Reconnecte-toi/);
  assert.strictEqual(client.connected, false);
  site.server.close();
});
