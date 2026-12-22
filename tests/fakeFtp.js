"use strict";
/* Petit serveur FTP en memoire pour les tests (mode passif, FTPS explicite facultatif). */
const net = require("net");
const tls = require("tls");

function startFtp({ user = "test", password = "secret-de-test", files = {}, dirs = [], tlsKeys = null, cutStor = 0, failRename = null, dropAfterRename = null } = {}) {
  const state = { files: new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)])), dirs: new Set(["", ...dirs]), commands: [], stor: 0, logins: 0 };
  const parents = (name) => {
    const parts = name.split("/");
    for (let i = 1; i < parts.length; i += 1) state.dirs.add(parts.slice(0, i).join("/"));
  };
  for (const name of state.files.keys()) parents(name);
  const sockets = new Set();

  const server = net.createServer((raw) => {
    let socket = raw;
    let secure = false;
    let protectedData = false;
    let data = null;
    let renameFrom = null;
    let logged = false;
    let buffer = "";
    sockets.add(raw);
    const say = (line) => socket.write(`${line}\r\n`);
    const passive = () => new Promise((ready) => {
      let connected;
      const waiting = new Promise((done) => { connected = done; });
      const listener = net.createServer((conn) => {
        sockets.add(conn);
        conn.on("error", () => {});
        listener.close();
        if (!protectedData) return connected(conn);
        const wrapped = new tls.TLSSocket(conn, { isServer: true, ...tlsKeys });
        wrapped.on("error", () => {});
        connected(wrapped);
      });
      listener.listen(0, "127.0.0.1", () => {
        data = waiting;
        ready(listener.address().port);
      });
    });
    const transfer = async (reply) => {
      say("150 ok");
      const conn = await data;
      await reply(conn);
    };

    async function handle(line) {
      const space = line.indexOf(" ");
      const command = (space < 0 ? line : line.slice(0, space)).toUpperCase();
      const arg = space < 0 ? "" : line.slice(space + 1);
      state.commands.push(command === "PASS" ? "PASS ***" : line);
      if (command === "AUTH") {
        if (!tlsKeys) return say("502 non");
        raw.removeAllListeners("data");
        say("234 ok");
        socket = new tls.TLSSocket(raw, { isServer: true, ...tlsKeys });
        socket.on("error", () => {});
        secure = true;
        return listen();
      }
      if (command === "USER") return say("331 mot de passe");
      if (command === "PASS") {
        logged = arg === password;
        if (logged) state.logins += 1;
        state.sentClear = state.sentClear || !secure;
        return say(logged ? "230 ok" : "530 refuse");
      }
      if (command === "FEAT") return say("211-Features\r\n MLST type*;size*;\r\n UTF8\r\n211 End");
      if (command === "QUIT") return say("221 bye");
      if (["OPTS", "TYPE", "STRU", "PBSZ", "NOOP"].includes(command)) return say("200 ok");
      if (command === "PROT") { protectedData = arg === "P"; return say("200 ok"); }
      if (!logged) return say("530 connexion requise");
      if (command === "PWD") return say('257 "/"');
      if (command === "CWD") return say("250 ok");
      if (command === "EPSV") return say(`229 Entering Extended Passive Mode (|||${await passive()}|)`);
      if (command === "PASV") {
        const port = await passive();
        return say(`227 Entering Passive Mode (127,0,0,1,${port >> 8},${port & 255})`);
      }
      if (command === "MLSD") {
        const directory = arg.replace(/^-a ?/, "").replace(/^\//, "");
        if (!state.dirs.has(directory)) return say("550 absent");
        const inside = (name) => name !== "" && (name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "") === directory;
        const lines = [
          ...[...state.dirs].filter(inside).map((name) => `type=dir;size=0; ${name.split("/").pop()}`),
          ...[...state.files].filter(([name]) => inside(name)).map(([name, content]) => `type=file;size=${content.length}; ${name.split("/").pop()}`)
        ];
        return transfer((conn) => { conn.end(lines.map((l) => `${l}\r\n`).join("")); conn.on("close", () => {}); say("226 ok"); });
      }
      if (command === "RETR") {
        if (!state.files.has(arg)) return say("550 absent");
        return transfer((conn) => { conn.end(state.files.get(arg)); say("226 ok"); });
      }
      if (command === "STOR") {
        state.stor += 1;
        const cut = state.stor === cutStor;
        return transfer((conn) => new Promise((done) => {
          const chunks = [];
          conn.on("data", (chunk) => {
            chunks.push(chunk);
            if (cut) { state.files.set(arg, chunk.subarray(0, 1)); conn.destroy(); raw.destroy(); done(); }
          });
          conn.on("end", () => {
            if (cut) return;
            state.files.set(arg, Buffer.concat(chunks));
            say("226 ok");
            done();
          });
        }));
      }
      if (command === "SIZE") return state.files.has(arg) ? say(`213 ${state.files.get(arg).length}`) : say("550 absent");
      if (command === "MKD") { state.dirs.add(arg); return say("257 ok"); }
      if (command === "DELE") return state.files.delete(arg) ? say("250 ok") : say("550 absent");
      if (command === "RNFR") {
        renameFrom = arg;
        return state.files.has(arg) ? say("350 ok") : say("550 absent");
      }
      if (command === "RNTO") {
        if (failRename && failRename(renameFrom, arg)) return say("553 refuse");
        state.files.set(arg, state.files.get(renameFrom));
        state.files.delete(renameFrom);
        if (dropAfterRename && !state.dropped && dropAfterRename(renameFrom, arg)) {
          state.dropped = true; // renommage fait, reponse jamais envoyee
          return raw.destroy();
        }
        return say("250 ok");
      }
      return say("502 inconnu");
    }

    function listen() {
      let chain = Promise.resolve();
      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        let index;
        while ((index = buffer.indexOf("\r\n")) >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          chain = chain.then(() => handle(line)).catch(() => {});
        }
      });
    }
    raw.on("error", () => {});
    listen();
    say("220 bienvenue");
  });

  return new Promise((ready) => server.listen(0, "127.0.0.1", () => ready({
    state,
    port: server.address().port,
    text: (name) => state.files.get(name)?.toString(),
    close: () => { for (const socket of sockets) socket.destroy(); server.close(); }
  })));
}

module.exports = { startFtp };
