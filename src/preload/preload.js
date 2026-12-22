const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ys", {
  appReady: () => ipcRenderer.invoke("app:ready"),
  login: (payload) => ipcRenderer.invoke("auth:login", payload),
  register: (payload) => ipcRenderer.invoke("auth:register", payload),
  logout: () => ipcRenderer.invoke("auth:logout"),
  getState: () => ipcRenderer.invoke("state:get"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  selectAccount: (id) => ipcRenderer.invoke("accounts:select", id),
  deleteAccount: (id) => ipcRenderer.invoke("accounts:delete", id),
  selectInstance: (name) => ipcRenderer.invoke("instances:select", name),
  listOptionalMods: (instance) => ipcRenderer.invoke("mods:optional:list", instance),
  openCrashReport: (file) => ipcRenderer.invoke("crash:open", file),
  openCrashFolder: () => ipcRenderer.invoke("crash:folder"),
  onGameCrash: (callback) => {
    ipcRenderer.removeAllListeners("game:crash");
    ipcRenderer.on("game:crash", (_, data) => callback(data));
  },
  setOptionalMod: (instance, file, enabled) => ipcRenderer.invoke("mods:optional:set", { instance, file, enabled }),
  requestWhitelist: (name) => ipcRenderer.invoke("whitelist:request", name),
  resolveWhitelistRequest: (payload) => ipcRenderer.invoke("admin:whitelist:resolve", payload),
  getServerStatus: (status) => ipcRenderer.invoke("server:status", status),
  uploadSkin: (filePath) => ipcRenderer.invoke("skin:upload", filePath),
  launch: () => ipcRenderer.invoke("game:launch"),
  cancelLaunch: () => ipcRenderer.invoke("game:cancel"),
  getLatestUpdateEvent: () => ipcRenderer.invoke("update:latest"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  checkUpdate: () => ipcRenderer.invoke("update:check"),
  publishState: () => ipcRenderer.invoke("publish:state"),
  publishChoose: (instance) => ipcRenderer.invoke("publish:choose", instance),
  publishAnalyze: (instance) => ipcRenderer.invoke("publish:analyze", instance),
  publishSend: (payload) => ipcRenderer.invoke("publish:send", payload),
  gameState: (instance) => ipcRenderer.invoke("game:state", instance),
  gameForget: (instance) => ipcRenderer.invoke("game:forget", instance),
  gameUnremember: (instance) => ipcRenderer.invoke("game:unremember", instance),
  gameAdopt: (instance) => ipcRenderer.invoke("game:adopt", instance),
  gameDiscard: (instance) => ipcRenderer.invoke("game:discard", instance),
  gameChoose: (instance) => ipcRenderer.invoke("game:choose", instance),
  gameAnalyze: (input) => ipcRenderer.invoke("game:analyze", input),
  gameSend: (input) => ipcRenderer.invoke("game:send", input),
  onPublishEvent: (callback) => ipcRenderer.on("publish:event", (_, event) => callback(event)),
  getFriends: (refresh = false) => ipcRenderer.invoke("friends:get", refresh),
  social: (payload) => ipcRenderer.invoke("social:call", payload),
  openExternal: (url) => ipcRenderer.invoke("shell:open", url),
  minimize: () => ipcRenderer.send("window:minimize"),
  maximize: () => ipcRenderer.send("window:maximize"),
  close: () => ipcRenderer.send("window:close"),
  onLaunchEvent: (callback) => {
    ipcRenderer.removeAllListeners("game:event");
    ipcRenderer.on("game:event", (_, event) => callback(event));
  },
  onFriendsUpdate: (callback) => {
    ipcRenderer.removeAllListeners("friends:update");
    ipcRenderer.on("friends:update", (_, data) => callback(data));
  },
  onUpdateEvent: (callback) => {
    ipcRenderer.removeAllListeners("update:event");
    ipcRenderer.on("update:event", (_, event) => callback(event));
  }
});
