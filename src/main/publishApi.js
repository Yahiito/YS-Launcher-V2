"use strict";

/*
 * Client de l'API d'envoi admin du site (admin_files_api.php). Le jeton de session reste en memoire :
 * il n'est jamais enregistre sur le disque, et aucun identifiant FTP n'est utilise.
 */

const fs = require("fs");
const path = require("path");
const { hashFile } = require("./publish");

const DEFAULT_CHUNK = 5 * 1024 * 1024;

function createClient({ base, fetchImpl = fetch }) {
  let token = null;
  let chunkSize = DEFAULT_CHUNK;

  async function call(api, { query = {}, json, form, body, headers = {} } = {}) {
    const url = `${base}?${new URLSearchParams({ api, ...query })}`;
    const init = { method: "POST", headers: { ...headers }, redirect: "error", signal: AbortSignal.timeout(120000) };
    if (token) init.headers["X-Admin-Token"] = token;
    if (json) {
      init.headers["Content-Type"] = "application/json; charset=UTF-8";
      init.body = JSON.stringify(json);
    } else if (form) {
      init.body = new URLSearchParams(form);
    } else if (body) {
      init.headers["Content-Type"] = "application/octet-stream";
      init.body = body;
    }
    const response = await fetchImpl(url, init);
    // Le texte brut sert au diagnostic quand le site ne repond pas en JSON.
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!data || !response.ok || data.ok === false) {
      const reason = response.status === 429 ? "Trop d'essais, reessaie dans quelques minutes." : data?.error || `Reponse inattendue du site : ${text.replace(/\s+/g, " ").slice(0, 120) || "vide"}`;
      const error = new Error(`${reason} (${api}, HTTP ${response.status})`);
      error.status = response.status;
      error.data = data;
      if (response.status === 401) token = null;
      throw error;
    }
    return data;
  }

  return {
    get connected() {
      return Boolean(token);
    },

    async login(email, password) {
      token = null;
      const data = await call("login", { json: { email, password } });
      if (!data.token) throw new Error("Connexion admin refusee.");
      token = data.token;
      chunkSize = Math.min(Number(data.chunk) || DEFAULT_CHUNK, 8 * 1024 * 1024);
      return true;
    },

    async instances() {
      const data = await call("instances");
      const list = Array.isArray(data.instances) ? data.instances.filter((item) => item && typeof item.name === "string" && item.manifest) : null;
      if (!list || !list.length) throw new Error("Le site n'a renvoye aucune instance.");
      return list;
    },

    async manifest(url) {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(60000) });
      const data = response.ok ? await response.json() : null;
      if (!Array.isArray(data)) throw new Error("Liste des fichiers de l'instance indisponible.");
      return data.filter((file) => file && typeof file.path === "string");
    },

    /* Envoie un fichier par morceaux (reprise possible). `onProgress(octetsRecus)` */
    async upload(instance, file, onProgress = () => {}) {
      const slash = file.path.lastIndexOf("/");
      const sha256 = await hashFile(file.full, "sha256");
      const size = fs.statSync(file.full).size;
      const start = await call("init", {
        form: { instance, dest: slash < 0 ? "" : file.path.slice(0, slash), name: path.posix.basename(file.path), size: String(size), sha256 }
      });
      let received = Number(start.received) || 0;
      const step = Math.min(Number(start.chunk) || chunkSize, chunkSize);
      const handle = await fs.promises.open(file.full, "r");
      let retries = 0;
      try {
        while (received < size) {
          const buffer = Buffer.alloc(Math.min(step, size - received));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, received);
          if (!bytesRead) throw new Error("Le fichier a change pendant l'envoi.");
          try {
            const reply = await call("chunk", { query: { id: start.id, offset: String(received) }, body: buffer.subarray(0, bytesRead) });
            received = Number(reply.received);
          } catch (error) {
            // Le site annonce ce qu'il a deja : on reprend la (3 essais au plus).
            if (error.data?.error !== "offset" || ++retries > 3) throw error;
            received = Number(error.data.received) || 0;
          }
          onProgress(received);
        }
      } finally {
        await handle.close();
      }
      return call("finish", { query: { id: start.id }, form: { id: start.id } });
    },

    remove(instance, relative) {
      return call("delete", { form: { instance, path: relative, confirm: "1" } });
    },

    async logout() {
      if (!token) return;
      try {
        await call("logout");
      } finally {
        token = null;
      }
    }
  };
}

module.exports = { createClient };
