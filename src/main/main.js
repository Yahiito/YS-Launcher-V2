const { app, BrowserWindow, Menu, ipcMain, shell, dialog, nativeImage, safeStorage } = require("electron");
const { autoUpdater } = require("electron-updater");
const { CancellationToken } = require("builder-util-runtime");
const Store = require("electron-store");
const { Launch, Status } = require("minecraft-java-core");
const { Client: DiscordClient } = require("@xhayper/discord-rpc");
const { execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const pkg = require("../../package.json");
const { compileRules } = require("./rules");
const { pickSite } = require("./siteHost");
const { diffFolder } = require("./publish");
const { createClient } = require("./publishApi");
const { registerGameServer } = require("./gameServerIpc");
const { prepareVerified, saveHashCache, rememberFiles } = require("./sync");

// Le launcher s'appelait "Y&S Launcher V2" : on garde son dossier de donnees (comptes, parametres).
app.setPath("userData", path.join(app.getPath("appData"), "Y&S Launcher V2"));

Store.initRenderer();

const isDev = process.env.NODE_ENV === "development";
/* Adresse du site : choisie au demarrage parmi pkg.ysLauncher.siteBases (nouvelle adresse d'abord, ancienne en secours). */
let webBaseUrl = pkg.ysLauncher.webBaseUrl.replace(/\/$/, "");
let launcherBaseUrl = pkg.ysLauncher.launcherBaseUrl.replace(/\/$/, "");
const siteChosen = (isDev || !pkg.ysLauncher.siteBases?.length
  ? Promise.resolve(null)
  : pickSite(pkg.ysLauncher.siteBases.map((base) => ({ web: base.web.replace(/\/$/, ""), launcher: base.launcher.replace(/\/$/, "") })))
).then((base) => {
  if (base) {
    webBaseUrl = base.web;
    launcherBaseUrl = base.launcher;
  }
}).catch(() => {});
const store = new Store({
  name: "launcher-v2",
  encryptionKey: isDev ? undefined : "ys-launcher-v2-local-data"
});

let mainWindow = null;
let launchRunning = false;
let startupUpdatePromise = Promise.resolve({ updateChecked: true, skipped: true });
let lastUpdateEvent = {
  type: "checking",
  message: "Recherche d'une nouvelle version...",
  time: Date.now()
};
const PRESENCE_INTERVAL_MS = 60000;
const UPDATE_CHECK_INTERVAL_MS = 10 * 60000;
const UPDATE_CHECK_TIMEOUT_MS = 30000; // GitHub ne repond pas
const UPDATE_STALL_MS = 60000; // telechargement sans aucun octet recu
const UPDATE_RESTART_DELAY_MS = 2500; // le temps de lire "Installation..." avant la fermeture
const UPDATE_FAILED = "Mise à jour impossible pour le moment. Le launcher démarre quand même.";
let updateReady = false; // mise a jour telechargee pendant que le launcher etait ouvert
let presence = { state: "launcher", instance: "" };
let presenceTimer = null;
let presenceQuitSent = false;
let lastFriends = { friends: [], updatedAt: 0, error: null };
/* Discord Rich Presence : "Joue a La Papeterie Launcher" dans les menus, "Joue a Cobbleverse" en jeu. */
const discordClientId = String(pkg.ysLauncher.discordClientId || process.env.YS_DISCORD_CLIENT_ID || "").trim();
const discordIconUrl = () => `${webBaseUrl}/Images/icon.png`;
const discordSiteUrl = () => `${webBaseUrl}/`;
const launcherStartedAt = new Date();
let discord = null;
let discordReady = false;
let discordRetryTimer = null;
let discordGame = null; // { name, version, loader, background, startedAt }

let lastRemoteState = {
  config: null,
  news: [],
  instanceNews: {},
  instances: [],
  warnings: []
};

/* Arguments JVM mis par defaut (modifiables dans les parametres). */
const DEFAULT_JVM_ARGS = [
  "-Dfoo=bar",
  "-XX:+UnlockExperimentalVMOptions",
  "-XX:+UseShenandoahGC",
  "-XX:ShenandoahGCMode=iu",
  "-XX:+AlwaysPreTouch",
  "-XX:+DisableExplicitGC",
  "-XX:MaxDirectMemorySize=3G"
];

const defaultSettings = {
  theme: "dark",
  memoryMin: 2,
  memoryMax: 4,
  width: 854,
  height: 480,
  javaPath: null,
  jvmArgs: DEFAULT_JVM_ARGS,
  downloadMulti: 5,
  closeMode: "minimize",
  discordRpc: true,
  gameDirectoryName: "YS-Launcher"
};

/*
 * Arguments JVM / jeu : un par ligne OU plusieurs sur une meme ligne separes par des espaces.
 * Les guillemets gardent ensemble un argument qui contient des espaces ("-Dchemin=C:/Mes Jeux").
 */
function splitArguments(text) {
  const args = [];
  const pattern = /"([^"]*)"|'([^']*)'|([^\s"']+)/g;
  let current = "";
  let lastEnd = -1;
  for (const match of String(text).matchAll(pattern)) {
    const piece = match[1] ?? match[2] ?? match[3];
    // Morceaux colles sans espace (ex. -Dx="a b") : on les reunit.
    if (match.index === lastEnd && current) {
      current += piece;
    } else {
      if (current) args.push(current);
      current = piece;
    }
    lastEnd = match.index + match[0].length;
  }
  if (current) args.push(current);
  return args;
}

function normalizeArgumentList(value) {
  const parts = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return parts.flatMap((item) => splitArguments(item)).filter(Boolean);
}

function getSystemMemoryMaxGb() {
  return Math.max(1, Math.floor(os.totalmem() / 1024 / 1024 / 1024));
}

function normalizeSettings(settings) {
  const memoryLimit = getSystemMemoryMaxGb();
  const next = { ...defaultSettings, ...(settings || {}) };
  next.memoryMin = Math.min(memoryLimit, Math.max(1, Number(next.memoryMin) || defaultSettings.memoryMin));
  next.memoryMax = Math.min(memoryLimit, Math.max(next.memoryMin, Number(next.memoryMax) || defaultSettings.memoryMax));
  next.width = Math.max(320, Number(next.width) || defaultSettings.width);
  next.height = Math.max(240, Number(next.height) || defaultSettings.height);
  next.downloadMulti = Math.min(30, Math.max(1, Number(next.downloadMulti) || defaultSettings.downloadMulti));
  next.jvmArgs = normalizeArgumentList(next.jvmArgs);
  next.discordRpc = next.discordRpc !== false;
  return next;
}

/* Une seule fois : les joueurs qui n'avaient aucun argument JVM recoivent ceux par defaut. */
function applyDefaultJvmArgsOnce() {
  if (store.get("defaultJvmArgsApplied")) return;
  const saved = store.get("settings");
  if (saved && normalizeArgumentList(saved.jvmArgs).length === 0) {
    store.set("settings", { ...saved, jvmArgs: DEFAULT_JVM_ARGS });
  }
  store.set("defaultJvmArgsApplied", true);
}

function getSettings() {
  return normalizeSettings(store.get("settings"));
}

function saveSettings(settings) {
  const next = normalizeSettings({ ...getSettings(), ...settings });
  store.set("settings", next);
  return next;
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function sendGame(type, message, extra = {}) {
  send("game:event", {
    type,
    message,
    time: Date.now(),
    ...extra
  });
}

function sendUpdate(type, message, extra = {}) {
  lastUpdateEvent = {
    type,
    message,
    time: Date.now(),
    ...extra
  };
  send("update:event", lastUpdateEvent);
}

function createDeferred() {
  let resolve;
  const promise = new Promise((promiseResolve) => {
    resolve = promiseResolve;
  });

  return { promise, resolve };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 760,
    minWidth: 980,
    minHeight: 620,
    frame: false,
    show: false,
    backgroundColor: "#111318",
    icon: path.join(__dirname, "../renderer/assets/icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  Menu.setApplicationMenu(null);
  mainWindow.on("close", (event) => {
    if (launchRunning && getSettings().closeMode === "hide-until-game-close") {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    if (isDev) mainWindow.webContents.openDevTools({ mode: "detach" });
  });
}

const SERVER_ERROR = "Erreur serveur.";
const BAD_CREDENTIALS = "Identifiant incorrect.";

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || 15000);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(options.headers || {})
      }
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!response.ok || body === null && text) {
      // Erreur du joueur (4xx) : message court du site. Le reste : "Erreur serveur".
      const clientError = response.status >= 400 && response.status < 500;
      const error = new Error(clientError && body?.error ? String(body.error) : SERVER_ERROR);
      error.status = response.ok ? 500 : response.status;
      throw error;
    }
    return body;
  } catch (error) {
    if (error.status) throw error;
    // Pas de reseau, delai depasse, reponse illisible...
    const serverError = new Error(SERVER_ERROR);
    serverError.status = 0;
    throw serverError;
  } finally {
    clearTimeout(timeout);
  }
}

function getFallbackInstances(reason = null) {
  return {
    instances: [],
    warnings: reason ? ["Serveurs indisponibles pour le moment."] : []
  };
}

async function loadRemoteState() {
  const configUrl = `${launcherBaseUrl}/launcher/config-launcher/config.json`;
  const newsUrl = `${launcherBaseUrl}/launcher/news-launcher/news.json`;
  const instancesUrl = `${launcherBaseUrl}/files`;
  const [config, news, instanceNews, instancesResult] = await Promise.all([
    fetchJson(configUrl).catch(() => {
      throw new Error(SERVER_ERROR);
    }),
    fetchJson(newsUrl).catch(() => []),
    // Nouvelles par instance : fichier absent ou illisible = aucune, sans message.
    fetchJson(`${launcherBaseUrl}/launcher/news-launcher/news-instances.json`).catch(() => ({})),
    fetchJson(instancesUrl).catch((error) => {
      return getFallbackInstances(error.message);
    })
  ]);

  const fallbackWarnings = instancesResult?.warnings || [];
  const instancesSource = Array.isArray(instancesResult?.instances)
    ? instancesResult.instances
    : Object.values(instancesResult || {});
  let instances = instancesSource.filter((item) => item && item.name);
  if (!instances.length) {
    const fallback = getFallbackInstances("liste distante vide");
    instances = fallback.instances;
    fallbackWarnings.push(...fallback.warnings);
  }

  lastRemoteState = {
    config,
    news: Array.isArray(news) ? news : [],
    instanceNews: instanceNews && typeof instanceNews === "object" && !Array.isArray(instanceNews) ? instanceNews : {},
    instances,
    warnings: fallbackWarnings
  };
  return lastRemoteState;
}

function normalizeAccount(data, credentials = {}) {
  const name = data?.name || data?.username || credentials.email;
  const uuid = data?.uuid || data?.UUID || data?.id || data?.ID || null;
  const accessToken = data?.access_token || data?.accessToken || "offline-token";
  const clientToken = data?.client_token || data?.clientToken || uuid || accessToken || "offline-client";

  return {
    ID: Number(data?.ID || Date.now()),
    name,
    username: name,
    password: credentials.password || null,
    uuid,
    access_token: accessToken,
    client_token: clientToken,
    user_properties: typeof data?.user_properties === "string"
      ? data.user_properties
      : JSON.stringify(data?.user_properties || {}),
    email: data?.email || credentials.email || null,
    skin: data?.skin || null,
    role: data?.role || data?.Role || null,
    meta: {
      online: false,
      type: "Mojang",
      provider: "web",
      ...(data?.meta || {})
    },
    web: {
      accountId: data?.ID || null
    }
  };
}

function getAccounts() {
  return store.get("accounts") || [];
}

function saveAccount(account) {
  const accounts = getAccounts();
  const existingIndex = accounts.findIndex((item) => item.ID === account.ID || item.name === account.name);
  if (existingIndex >= 0) accounts[existingIndex] = { ...accounts[existingIndex], ...account };
  else accounts.push(account);
  store.set("accounts", accounts);
  store.set("selectedAccountId", account.ID);
  return account;
}

function getSelectedAccount() {
  const accounts = getAccounts();
  const selectedAccountId = store.get("selectedAccountId");
  return accounts.find((account) => account.ID === selectedAccountId) || accounts[0] || null;
}

function isPrivilegedAccount(account) {
  return ["admin", "vip"].includes(String(account?.role || "").toLowerCase());
}

function canSeeInstance(instance, account = getSelectedAccount()) {
  if (!instance) return false;
  if (instance.visible === false || instance.showWhitelist === false) {
    return isPrivilegedAccount(account);
  }
  return true;
}

function getSelectedInstance() {
  const account = getSelectedAccount();
  const selected = store.get("selectedInstance");
  if (selected && lastRemoteState.instances.some((instance) => instance.name === selected && canSeeInstance(instance, account))) return selected;
  const visibleInstances = lastRemoteState.instances.filter((instance) => canSeeInstance(instance, account));
  const firstPublic = visibleInstances.find((instance) => !instance.whitelistActive);
  const fallback = firstPublic?.name || visibleInstances[0]?.name || null;
  if (fallback) store.set("selectedInstance", fallback);
  return fallback;
}

function toMinecraftAuthenticator(account) {
  return {
    access_token: account.access_token || "offline-token",
    client_token: account.client_token || account.uuid || "offline-client",
    uuid: account.uuid,
    name: account.name,
    user_properties: account.user_properties || "{}",
    meta: {
      online: false,
      type: "Mojang",
      provider: "web"
    }
  };
}

function getGameRoot(config, settings) {
  const directoryName = settings.gameDirectoryName || config?.dataDirectory || "YS-Launcher";
  const folderName = process.platform === "darwin" ? directoryName : `.${directoryName}`;
  return path.join(app.getPath("appData"), folderName);
}

function clearCachedSkins(gameRoot) {
  const root = path.resolve(gameRoot);
  const skinsPath = path.resolve(root, "assets", "skins");
  if (!skinsPath.startsWith(root + path.sep)) {
    throw new Error("Chemin de cache skins invalide.");
  }
  fs.rmSync(skinsPath, { recursive: true, force: true });
}

function normalizeLoader(loader) {
  const type = String(loader?.loadder_type || loader?.loader_type || "none").toLowerCase();
  if (["none", "vanilla", "default"].includes(type)) {
    return { type: "none", build: "latest", enable: false };
  }
  return {
    type,
    build: String(loader?.loadder_version || loader?.loader_version || "latest").toLowerCase(),
    enable: true
  };
}

function buildLaunchOptions() {
  const settings = getSettings();
  const account = getSelectedAccount();
  const selectedInstance = getSelectedInstance();
  const instance = lastRemoteState.instances.find((item) => item.name === selectedInstance);
  const config = lastRemoteState.config;

  if (!account) throw new Error("Aucun compte connecte.");
  if (!instance) throw new Error("Aucune instance selectionnee.");
  if (!config) throw new Error("Configuration launcher indisponible.");
  if (!canSeeInstance(instance, account)) {
    throw new Error("Cette instance n'est pas visible pour ton compte.");
  }
  if (instance.whitelistActive && !(Array.isArray(instance.whitelist) && instance.whitelist.includes(account.name))) {
    throw new Error("Tu n'as pas encore acces a cette instance.");
  }

  const loader = normalizeLoader(instance.loadder || instance.loader);
  const gameRoot = getGameRoot(config, settings);
  const instanceJvmArgs = normalizeArgumentList(instance.jvm_args || instance.JVM_ARGS);
  const settingsJvmArgs = normalizeArgumentList(settings.jvmArgs);

  return {
    instance,
    options: {
      url: instance.url,
      authenticator: toMinecraftAuthenticator(account),
      timeout: 15000,
      path: gameRoot,
      instance: instance.name,
      version: instance.loadder?.minecraft_version || instance.loader?.minecraft_version || "latest_release",
      detached: settings.closeMode !== "close-with-game",
      downloadFileMultiple: settings.downloadMulti,
      intelEnabledMac: true,
      loader,
      verify: Boolean(instance.verify),
      ignored: Array.isArray(instance.ignored) ? instance.ignored : [],
      java: {
        path: settings.javaPath || null
      },
      JVM_ARGS: [...instanceJvmArgs, ...settingsJvmArgs],
      GAME_ARGS: Array.isArray(instance.game_args) ? instance.game_args : [],
      screen: {
        width: settings.width,
        height: settings.height
      },
      memory: {
        min: `${settings.memoryMin * 1024}M`,
        max: `${settings.memoryMax * 1024}M`
      }
    }
  };
}

/*
 * Java par instance : sur le site, chaque instance choisit sa version de Java (8, 17, 21, 25 ou "auto").
 * Au clic sur Jouer, le launcher cherche ce Java sur l'ordinateur (Temurin installe ou deja telecharge
 * par le launcher). S'il manque, il telecharge Java Temurin (Adoptium) dans le dossier du jeu.
 * Rien n'est telecharge a l'ouverture du launcher.
 */
const SHENANDOAH_ARG = /shenandoah/i;
const JAVA_VERSIONS = [8, 17, 21, 25];

function listDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

/* Dossiers Java possibles (installations Adoptium/Temurin, JAVA_HOME, dossiers Java classiques). */
function javaHomeCandidates() {
  const homes = [];
  if (process.env.JAVA_HOME) homes.push(process.env.JAVA_HOME);
  if (process.platform === "win32") {
    for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramW6432].filter(Boolean)) {
      for (const vendor of ["Eclipse Adoptium", "Eclipse Foundation", "AdoptOpenJDK", "Temurin", "Java"]) {
        homes.push(...listDirs(path.join(base, vendor)));
      }
    }
  } else if (process.platform === "darwin") {
    homes.push(...listDirs("/Library/Java/JavaVirtualMachines").map((dir) => path.join(dir, "Contents", "Home")));
  } else {
    homes.push(...listDirs("/usr/lib/jvm"), ...listDirs("/opt"), ...listDirs(path.join(os.homedir(), ".jdks")));
  }
  return [...new Set(homes)];
}

/* java (pour lire la version) ; sous Windows le jeu est lance avec javaw (sans fenetre console). */
function javaBinIn(home) {
  if (process.platform === "win32") return path.join(home, "bin", "java.exe");
  const macHome = path.join(home, "Contents", "Home", "bin", "java");
  return fs.existsSync(macHome) ? macHome : path.join(home, "bin", "java");
}

function launchBin(javaBin) {
  const javaw = javaBin.replace(/java.exe$/i, "javaw.exe");
  return javaw !== javaBin && fs.existsSync(javaw) ? javaw : javaBin;
}

function javaVersionInfo(javaBin) {
  return new Promise((resolve) => {
    execFile(javaBin, ["-XshowSettings:properties", "-version"], { timeout: 8000, windowsHide: true }, (error, stdout, stderr) => {
      const text = `${stdout || ""}\n${stderr || ""}`;
      const version = text.match(/java\.version = (\S+)/)?.[1] || text.match(/version "([^"]+)"/)?.[1] || "";
      const vendor = text.match(/java\.vendor = (.+)/)?.[1] || "";
      const major = Number(version.startsWith("1.") ? version.split(".")[1] : version.split(/[.+-]/)[0]) || 0;
      // Seulement les lignes du fabricant : le reste de la sortie contient le PATH (qui peut citer "Eclipse Adoptium").
      const vendorLines = text.split(/\r?\n/).filter((line) => /java\.(vm\.)?vendor =|Runtime Environment/.test(line)).join(" ");
      resolve(error && !version ? null : { version, vendor: vendor.trim(), major, temurin: /temurin|adoptium|eclipse/i.test(vendorLines) });
    });
  });
}

/* "auto" : la version de Java demandee par Minecraft (1.16- : 8, 1.17-1.20.4 : 17, 1.20.5-1.21 : 21, 26+ : 25). */
function javaMajorForMinecraft(minecraftVersion) {
  const text = String(minecraftVersion || "");
  const match = text.match(/^1\.(\d+)(?:\.(\d+))?/);
  if (!match) return /^\d{2}\./.test(text) ? 25 : 21;
  const minor = Number(match[1]);
  const patch = Number(match[2] || 0);
  if (minor <= 16) return 8;
  if (minor < 20 || (minor === 20 && patch < 5)) return 17;
  return 21;
}

function instanceJavaMajor(instance, minecraftVersion) {
  const wanted = Number(instance?.java_version);
  return JAVA_VERSIONS.includes(wanted) ? wanted : javaMajorForMinecraft(minecraftVersion);
}

function runtimeFolder(gameRoot, major) {
  return path.join(gameRoot, "runtime", `temurin-${major}`);
}

/* Java de cette version deja present : d'abord celui telecharge par le launcher, puis un Temurin installe. */
async function findJava(gameRoot, major) {
  const homes = [runtimeFolder(gameRoot, major), ...javaHomeCandidates()];
  for (const home of homes) {
    const javaBin = javaBinIn(home);
    if (!fs.existsSync(javaBin)) continue;
    const info = await javaVersionInfo(javaBin);
    if (info && info.major === major && (info.temurin || home === homes[0])) return { path: launchBin(javaBin), ...info };
  }
  return null;
}

function adoptiumPlatform() {
  const osName = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "mac" : "linux";
  const arch = process.arch === "arm64" ? "aarch64" : process.arch === "ia32" ? "x32" : "x64";
  return { osName, arch };
}

/* Telecharge (avec verification SHA-256) et installe Java Temurin <major> dans le dossier du jeu. */
async function downloadJava(gameRoot, major) {
  const { osName, arch } = adoptiumPlatform();
  const assets = await fetchJson(
    `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${arch}&image_type=jre&os=${osName}&vendor=eclipse`,
    { timeout: 20000 }
  ).catch(() => null);
  const pack = Array.isArray(assets) ? assets[0]?.binary?.package : null;
  if (!pack?.link) throw new Error(`Java ${major} n'est pas disponible pour ce systeme.`);

  const runtimeRoot = path.join(gameRoot, "runtime");
  const archive = path.join(runtimeRoot, pack.name);
  const tempDir = `${runtimeFolder(gameRoot, major)}.tmp`;
  fs.mkdirSync(runtimeRoot, { recursive: true });
  fs.rmSync(tempDir, { recursive: true, force: true });

  const response = await fetch(pack.link);
  if (!response.ok || !response.body) throw new Error(`Telechargement de Java ${major} impossible.`);
  const total = Number(pack.size) || Number(response.headers.get("content-length")) || 0;
  const hash = crypto.createHash("sha256");
  const out = fs.createWriteStream(archive);
  let done = 0;
  let lastSent = 0;
  try {
    for await (const chunk of response.body) {
      hash.update(chunk);
      done += chunk.length;
      if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve));
      if (Date.now() - lastSent > 200) {
        lastSent = Date.now();
        sendGame("progress", `Telechargement de Java ${major} ${total ? Math.round((done / total) * 100) : 0}%`, { progress: done, size: total });
      }
    }
  } finally {
    await new Promise((resolve) => out.end(resolve));
  }
  if (pack.checksum && hash.digest("hex") !== String(pack.checksum).toLowerCase()) {
    fs.rmSync(archive, { force: true });
    throw new Error(`Java ${major} telecharge est corrompu, relance le jeu.`);
  }

  sendGame("extract", `Installation de Java ${major}...`, { indeterminate: true });
  fs.mkdirSync(tempDir, { recursive: true });
  // tar sait ouvrir les .zip (Windows 10+) et les .tar.gz (macOS, Linux).
  const tarBin = process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  await new Promise((resolve, reject) => {
    execFile(tarBin, ["-xf", archive, "-C", tempDir], { windowsHide: true, timeout: 300000 }, (error) =>
      error ? reject(new Error(`Installation de Java ${major} impossible : ${error.message}`)) : resolve()
    );
  });
  fs.rmSync(archive, { force: true });

  // L'archive contient un seul dossier (jdk-17.0.x+y-jre) : il devient runtime/temurin-<major>.
  const inner = listDirs(tempDir);
  const finalDir = runtimeFolder(gameRoot, major);
  fs.rmSync(finalDir, { recursive: true, force: true });
  fs.renameSync(inner.length === 1 ? inner[0] : tempDir, finalDir);
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (process.platform !== "win32") fs.chmodSync(javaBinIn(finalDir), 0o755);

  const java = await findJava(gameRoot, major);
  if (!java) throw new Error(`Java ${major} a ete telecharge mais ne demarre pas.`);
  return java;
}

/* Verifie que Java accepte les arguments JVM (ex. Shenandoah absent de certaines versions). */
function javaAcceptsArgs(javaBin, jvmArgs) {
  const flags = jvmArgs.filter((arg) => arg.startsWith("-XX:"));
  if (!flags.length) return Promise.resolve(true);
  return new Promise((resolve) => {
    // java.exe et pas javaw.exe : javaw affiche une boite d'erreur si un argument est refuse.
    execFile(javaBin.replace(/javaw.exe$/i, "java.exe"), [...flags, "-version"], { timeout: 15000, windowsHide: true }, (error) => resolve(!error));
  });
}

/* Choisit le Java du lancement (Java des parametres, sinon celui de l'instance, telecharge si absent). */
async function prepareJava(instance, options, settings) {
  if (settings.javaPath) {
    options.java.path = settings.javaPath;
    sendLog(`Java personnalise : ${settings.javaPath}`);
  } else {
    const major = instanceJavaMajor(instance, options.version);
    sendGame("prepare", `Verification de Java ${major}...`, { indeterminate: true });
    let java = await findJava(options.path, major);
    if (!java) {
      sendLog(`⬇  Java ${major} absent : telechargement de Java Temurin ${major}.`);
      java = await downloadJava(options.path, major);
    }
    options.java.path = java.path;
    sendLog(`Java ${java.version} (${java.vendor || "Temurin"}) : ${java.path}`);
  }

  if (options.JVM_ARGS.some((arg) => SHENANDOAH_ARG.test(arg)) && !(await javaAcceptsArgs(options.java.path, options.JVM_ARGS))) {
    options.JVM_ARGS = options.JVM_ARGS.filter((arg) => !SHENANDOAH_ARG.test(arg));
    sendLog("Ce Java ne gere pas Shenandoah : arguments Shenandoah ignores.");
  }
}

/*
 * Mods optionnels : sur le site, les mods places dans le dossier "mods-optional" de l'instance
 * sont proposes au joueur (coches par defaut). Ceux qu'il laisse coches sont installes dans "mods".
 * Tous les autres mods sont verifies : un mod qui n'est pas sur le serveur est supprime du dossier "mods".
 */
const OPTIONAL_MODS_DIR = "mods-optional/";
const MOD_FILE_PATTERN = /\.(jar|zip|litemod)$/i;

/* `verifiedOnly` : le site ne renvoie que les fichiers a verifier (instances avec des regles). */
async function fetchInstanceFiles(instance, verifiedOnly = false) {
  if (!instance?.url) return null;
  const url = verifiedOnly ? `${instance.url}${instance.url.includes("?") ? "&" : "?"}mode=verified` : instance.url;
  const data = await fetchJson(url, { timeout: 20000 });
  if (!Array.isArray(data)) throw new Error(SERVER_ERROR);
  return data.filter((file) => file && typeof file.path === "string");
}

function optionalModFiles(files) {
  return (files || [])
    .filter((file) => file.path.startsWith(OPTIONAL_MODS_DIR) && MOD_FILE_PATTERN.test(file.path))
    .map((file) => ({ ...file, file: path.posix.basename(file.path) }));
}

const VERSION_WORD = /^(?:[a-z]?\d+\.\d|(?:v|mc)\d)/i;
const PLATFORM_WORD = /^(?:fabric|forge|neoforge|quilt|mc|client|server|universal|all)$/i;
const JOINED_NAMES = /^(?:OptiFine|JourneyMap|AppleSkin)$/i;
const ACRONYMS = /^(?:api|jei|rei|emi|hud|gui|fps)$/i;

/* Nom du mod sans version ni loader : "DistantHorizons-2.3.0-b-1.21.1-fabric.jar" -> "Distant Horizons". */
function modDisplayName(file) {
  const base = file.replace(MOD_FILE_PATTERN, "");
  const words = base.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").split(/[\s_+-]+/).filter(Boolean);
  // La version commence au premier mot qui y ressemble (jamais le tout premier : "3dskinlayers").
  const version = words.findIndex((word, index) => index > 0 && VERSION_WORD.test(word));
  const name = version > 0 ? words.slice(0, version) : words;
  while (name.length > 1 && PLATFORM_WORD.test(name[name.length - 1])) name.pop();
  return name
    .map((word) => (JOINED_NAMES.test(word) ? word : word.replace(/([a-z])([A-Z])/g, "$1 $2")))
    .map((word) => (ACRONYMS.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ") || base;
}

/*
 * On retient les mods decoches (tous les autres sont actives), par nom sans version :
 * le choix du joueur reste apres une mise a jour du mod sur le serveur.
 */
function modKey(file) {
  return modDisplayName(file).toLowerCase();
}

function getDisabledMods(instanceName) {
  const all = store.get("optionalModsOff") || {};
  return new Set(Array.isArray(all[instanceName]) ? all[instanceName] : []);
}

function setOptionalChoice(instanceName, file, enabled) {
  const all = store.get("optionalModsOff") || {};
  const disabled = getDisabledMods(instanceName);
  if (enabled) disabled.delete(modKey(file));
  else disabled.add(modKey(file));
  all[instanceName] = [...disabled];
  store.set("optionalModsOff", all);
  return all[instanceName];
}

async function listOptionalMods(instanceName) {
  const instance = lastRemoteState.instances.find((item) => item.name === instanceName);
  if (!instance) return { mods: [] };
  const files = await fetchInstanceFiles(instance);
  const disabled = getDisabledMods(instance.name);
  return {
    mods: optionalModFiles(files).map((mod) => ({
      file: mod.file,
      name: modDisplayName(mod.file),
      size: Number(mod.size) || 0,
      enabled: !disabled.has(modKey(mod.file))
    }))
  };
}

/* Liste des fichiers donnee au lanceur : mods optionnels actives deplaces dans "mods", les autres retires. */
function buildInstanceFileList(files, instanceName) {
  const disabled = getDisabledMods(instanceName);
  const list = [];
  for (const file of files) {
    if (file.path.startsWith(OPTIONAL_MODS_DIR)) {
      const name = path.posix.basename(file.path);
      if (MOD_FILE_PATTERN.test(name) && !disabled.has(modKey(name))) list.push({ ...file, path: `mods/${name}` });
      continue;
    }
    list.push(file);
  }
  return list;
}

/* Supprime du dossier "mods" tout mod qui n'est pas dans la liste du serveur (ou optionnel desactive). */
function cleanModsFolder(instanceRoot, fileList) {
  const modsDir = path.join(instanceRoot, "mods");
  if (!fs.existsSync(modsDir)) return [];
  const allowed = new Set(fileList.filter((file) => file.path.startsWith("mods/")).map((file) => file.path.slice(5).toLowerCase()));
  const removed = [];
  for (const entry of fs.readdirSync(modsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !MOD_FILE_PATTERN.test(entry.name)) continue;
    if (allowed.has(entry.name.toLowerCase())) continue;
    try {
      fs.unlinkSync(path.join(modsDir, entry.name));
      removed.push(entry.name);
    } catch {
      // fichier verrouille : le jeu le chargera, tant pis
    }
  }
  return removed;
}

/* Ligne pour la console du launcher. */
function sendLog(line, message) {
  sendGame("log", message || line, { line });
}

/* Mods de la liste du serveur absents (ou differents) dans le dossier "mods" : ils vont etre telecharges. */
function modsToDownload(instanceRoot, fileList) {
  const missing = [];
  for (const file of fileList) {
    if (!file.path.startsWith("mods/") || !MOD_FILE_PATTERN.test(file.path)) continue;
    const local = path.join(instanceRoot, ...file.path.split("/"));
    let size = -1;
    try {
      size = fs.statSync(local).size;
    } catch {
      size = -1;
    }
    if (size < 0 || (Number(file.size) > 0 && size !== Number(file.size))) missing.push(file.path.slice(5));
  }
  return missing;
}

/* ---------- Fenetre du jeu ---------- */

/* Vrai si FancyMenu gere l'icone de la fenetre (ou n'a pas encore ses reglages : on le laisse faire). */
function usesFancyMenuIcon(instanceRoot, fileList) {
  let mods = fileList.filter((file) => file.path.startsWith("mods/")).map((file) => path.posix.basename(file.path));
  if (!mods.length) {
    try {
      mods = fs.readdirSync(path.join(instanceRoot, "mods"));
    } catch {
      mods = [];
    }
  }
  if (!mods.some((name) => /^fancymenu.*\.jar$/i.test(name))) return false;
  try {
    const options = fs.readFileSync(path.join(instanceRoot, "config", "fancymenu", "options.txt"), "utf8");
    return /show_custom_window_icon\s*=\s*'true'/.test(options);
  } catch {
    return true;
  }
}

/* Icone du launcher en pixels RGBA, un fichier par taille (Java ne peut pas la lire dans l'application). */
function writeWindowIcons(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const icon = nativeImage.createFromPath(path.join(__dirname, "../renderer/assets/icon.png"));
  for (const size of [16, 32, 48, 256]) {
    const pixels = icon.resize({ width: size, height: size, quality: "best" }).toBitmap();
    for (let i = 0; i < pixels.length; i += 4) {
      [pixels[i], pixels[i + 2]] = [pixels[i + 2], pixels[i]]; // BGRA -> RGBA
    }
    fs.writeFileSync(path.join(folder, `${size}.rgba`), pixels);
  }
}

/*
 * Titre "La Papeterie - <instance>" et icone du launcher, par l'agent Java src/agent/fenetre.jar (sources : agent/).
 * Un titre ou une icone regles avec FancyMenu restent prioritaires.
 */
function gameWindowArgs(instance, gameRoot, fileList) {
  try {
    const folder = path.join(gameRoot, "launcher");
    fs.mkdirSync(folder, { recursive: true });
    const jar = path.join(folder, "fenetre.jar");
    try {
      fs.writeFileSync(jar, fs.readFileSync(path.join(__dirname, "../agent/fenetre.jar")));
    } catch (error) {
      if (!fs.existsSync(jar)) throw error; // sinon : deja utilise par un jeu ouvert
    }
    const args = [`-javaagent:${jar}`, `-Dlapapeterie.titre=La Papeterie - ${instance.status?.nameServer || instance.name}`];
    if (!usesFancyMenuIcon(path.join(gameRoot, "instances", instance.name), fileList)) {
      const icons = path.join(folder, "icones");
      writeWindowIcons(icons);
      args.push(`-Dlapapeterie.icones=${icons}`);
    }
    return args;
  } catch (error) {
    sendLog(`⚠  Titre et icone de la fenetre non personnalises : ${error.message}`);
    return [];
  }
}

/* ---------- Rapports de crash ---------- */
const CRASH_PATTERNS = [
  /---- Minecraft Crash Report ----/,
  /#@!@# Game crashed!/,
  /Crash report saved to/i,
  /A fatal error has been detected by the Java Runtime Environment/,
  /Could not create the Java Virtual Machine/,
  /Unrecognized VM option/,
  /Error: Could not find or load main class/,
  /Exception in thread "main"/,
  /Mod loading has failed|LoadingFailedException|ModLoadingException/,
  /Incompatible mods? (set|found)|FormattedException/,
  /java\.lang\.OutOfMemoryError/
];

function crashFolder(gameRoot) {
  return path.join(gameRoot, "crash-reports");
}

/* Fichiers ecrits par le jeu pendant cette partie (crash-reports, hs_err_pid*.log). */
function newCrashFiles(instanceRoot, since) {
  const found = [];
  const look = (dir, test) => {
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isFile() && test(entry.name) && fs.statSync(full).mtimeMs >= since - 2000) found.push(full);
      }
    } catch {
      // dossier absent
    }
  };
  look(path.join(instanceRoot, "crash-reports"), (name) => name.endsWith(".txt"));
  look(instanceRoot, (name) => /^hs_err_pid\d+\.log$/.test(name));
  return found;
}

function crashSummary(text) {
  const lines = text.split(/\r?\n/);
  const description = lines.find((line) => /^Description:/.test(line.trim()));
  if (description) return description.trim().replace(/^Description:\s*/, "");
  const error = lines.find((line) => /(Exception|Error)[:\s]/.test(line) && !/^\s+at /.test(line));
  return (error || "Le jeu s'est ferme de facon inattendue.").trim().slice(0, 300);
}

/* Le jeton de connexion ne doit apparaitre ni dans la console ni dans les rapports de crash (que l on partage). */
function hideToken(text) {
  return String(text).replace(/(-Dlapapeterie\.jeton=)[^\s"']+/g, "$1***");
}

/* Ecrit un rapport complet (infos, mods, arguments, fin du journal, rapports du jeu). Renvoie { file, summary } ou null. */
function writeCrashReport({ gameRoot, instance, options, logLines, startedAt, reason }) {
  const instanceRoot = path.join(gameRoot, "instances", instance.name);
  const gameFiles = newCrashFiles(instanceRoot, startedAt);
  const log = logLines.join("\n");
  const crashed = reason === "error" || gameFiles.length > 0 || CRASH_PATTERNS.some((pattern) => pattern.test(log));
  if (!crashed) return null;

  let mods = [];
  try {
    mods = fs.readdirSync(path.join(instanceRoot, "mods")).filter((name) => MOD_FILE_PATTERN.test(name)).sort();
  } catch {
    mods = [];
  }
  const gameReports = gameFiles.map((file) => {
    let content = "";
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      content = "(illisible)";
    }
    return `===== ${path.basename(file)} =====\n${content.slice(0, 200000)}`;
  });
  const summary = crashSummary(gameReports.join("\n") || log);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const report = [
    "===== La Papeterie Launcher - rapport de crash =====",
    `Date : ${new Date().toLocaleString("fr-FR")}`,
    `Launcher : ${app.getVersion()}`,
    `Systeme : ${os.type()} ${os.release()} (${process.arch}), RAM ${Math.round(os.totalmem() / 1073741824)} Go`,
    `Instance : ${instance.name}`,
    `Minecraft : ${options.version} · ${options.loader?.type || "vanilla"} ${options.loader?.build || ""}`.trim(),
    `Java : ${options.java?.path || "Java du launcher"}`,
    `Memoire : ${options.memory?.min} -> ${options.memory?.max}`,
    `Arguments JVM : ${(options.JVM_ARGS || []).join(" ") || "(aucun)"}`,
    `Probleme : ${summary}`,
    "",
    `===== Mods (${mods.length}) =====`,
    ...mods,
    "",
    ...gameReports,
    "",
    "===== Fin du journal du jeu =====",
    ...logLines.slice(-800)
  ].join("\n");

  const folder = crashFolder(gameRoot);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `crash-${instance.name.replace(/[^\w.-]+/g, "_")}-${stamp}.txt`);
  fs.writeFileSync(file, hideToken(report), "utf8");
  return { file, summary };
}

async function launchGame() {
  if (launchRunning) throw new Error("Un lancement est deja en cours.");
  await loadRemoteState();

  const { instance, options } = buildLaunchOptions();
  clearCachedSkins(options.path);

  // 1. Java de l'instance (telecharge s'il manque), 2. mods a supprimer / a telecharger.
  await prepareJava(instance, options, getSettings());

  // Jeton de connexion au serveur (mod La Papeterie - Acces) : prouve que le jeu vient du launcher.
  try {
    sendGame("prepare", "Connexion au serveur La Papeterie...", { indeterminate: true });
    const data = await fetchJson(`${webBaseUrl}/join_token.php`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(accountCredentials(getSelectedAccount()))
    });
    if (data?.token) options.JVM_ARGS.push(`-Dlapapeterie.jeton=${data.token}`);
  } catch (error) {
    sendLog(`⚠  Jeton de connexion indisponible (${error.message}) : le serveur refusera la connexion, le solo reste possible.`);
  }

  // Fichiers de l'instance : mods optionnels choisis par le joueur, verification des autres mods.
  let instanceFiles = [];
  let pendingHashes = null;
  if (instance.url) {
    sendGame("prepare", "Verification des mods...", { indeterminate: true });
    const instanceRoot = path.join(options.path, "instances", instance.name);
    let fileList;
    let removed;
    if (Array.isArray(instance.rules)) {
      // Regles « a verifier / a ignorer » : on ne touche qu'aux fichiers verifies, le reste n'est jamais modifie.
      const compiled = compileRules(instance.rules);
      for (const problem of compiled.problems) sendLog(`⚠  ${problem}`);
      const files = await fetchInstanceFiles(instance, true);
      const mapped = buildInstanceFileList(files, instance.name);
      const hashFile = path.join(options.path, "launcher", "empreintes.json");
      // Fichier deja verifie lors d'un lancement precedent (meme taille, date et empreinte) : inutile de le relire.
      const prepared = prepareVerified({ compiled, mapped, instanceName: instance.name, instanceRoot, hashFile });
      const { verified, hashCache } = prepared;
      removed = prepared.removed;
      fileList = prepared.toCheck;
      sendLog(`Fichiers verifies : ${verified.length} (${verified.length - fileList.length} deja a jour d'apres le cache).`);
      options.verify = false; // la bibliotheque supprimerait tout ce qui n'est pas dans la liste
      options.ignored = [];
      instanceFiles = mapped;
      pendingHashes = { hashFile, hashCache, instanceRoot, files: verified };
    } else {
      const files = await fetchInstanceFiles(instance);
      fileList = buildInstanceFileList(files, instance.name);
      instanceFiles = fileList;
      removed = cleanModsFolder(instanceRoot, fileList);
    }
    options.url = `data:application/json;base64,${Buffer.from(JSON.stringify(fileList)).toString("base64")}`;
    const downloads = modsToDownload(instanceRoot, fileList);
    for (const name of removed) sendLog(`🗑  Fichier supprime : ${name}`);
    for (const name of downloads) sendLog(`⬇  Mod a telecharger : ${name}`);
    sendLog(`Mods : ${downloads.length} a telecharger, ${removed.length} supprime(s), ${fileList.filter((file) => file.path.startsWith("mods/")).length} a verifier.`);
  }

  options.JVM_ARGS.push(...gameWindowArgs(instance, options.path, instanceFiles));

  const launch = new Launch();
  const settings = getSettings();
  launchRunning = true;

  sendGame("prepare", `Preparation de ${instance.name}...`, { indeterminate: true });

  launch.on("extract", (file) => {
    sendGame("extract", `Extraction ${file || ""}`.trim(), { indeterminate: true });
  });

  launch.on("progress", (progress, size, element) => {
    sendGame("progress", `Telechargement ${Math.round((progress / Math.max(size, 1)) * 100)}%`, {
      progress,
      size,
      element
    });
  });

  launch.on("check", (progress, size, element) => {
    sendGame("check", `Verification ${Math.round((progress / Math.max(size, 1)) * 100)}%`, {
      progress,
      size,
      element
    });
  });

  launch.on("patch", () => {
    sendGame("patch", "Patch du loader en cours...", { indeterminate: true });
  });

  launch.on("estimated", (seconds) => {
    sendGame("estimated", "Estimation du temps restant...", { seconds });
  });

  launch.on("speed", (speed) => {
    sendGame("speed", "Telechargement en cours...", { speed });
  });

  // Journal du jeu garde en memoire pour le rapport de crash.
  const startedAt = Date.now();
  const logLines = [];
  const reportCrash = (reason) => {
    try {
      const crash = writeCrashReport({ gameRoot: options.path, instance, options, logLines, startedAt, reason });
      if (crash) send("game:crash", { ...crash, instance: instance.name });
    } catch (error) {
      console.error("Rapport de crash impossible :", error);
    }
  };

  let playingAnnounced = false;
  launch.on("data", (line) => {
    const text = hideToken(line || "");
    for (const part of text.split(/\r?\n/)) {
      if (part.trim()) logLines.push(part);
    }
    if (logLines.length > 4000) logLines.splice(0, logLines.length - 4000);
    sendGame("data", "Minecraft est lance", { line: text.replace(/\s+$/, "") });
    if (!playingAnnounced) {
      playingAnnounced = true;
      // Le jeu demarre : les fichiers verifies sont corrects, on s'en souvient pour le prochain lancement.
      if (pendingHashes) {
        saveHashCache(pendingHashes.hashFile, rememberFiles(pendingHashes.hashCache, instance.name, pendingHashes.instanceRoot, pendingHashes.files));
        pendingHashes = null;
      }
      setDiscordGame({
        name: instance.status?.nameServer || instance.name,
        version: options.version === "latest_release" ? "" : options.version,
        loader: loaderLabel(options.loader?.type),
        background: instance.background || instance.background_image || "",
        startedAt: new Date()
      });
      sendPresence("playing", { instance: instance.status?.nameServer || instance.name }).catch(() => {});
    }
    if (settings.closeMode === "minimize" && mainWindow && !mainWindow.isMinimized()) {
      mainWindow.minimize();
    } else if (settings.closeMode === "hide-until-game-close" && mainWindow && mainWindow.isVisible()) {
      mainWindow.hide();
    }
  });

  launch.on("close", () => {
    launchRunning = false;
    setDiscordGame(null);
    sendPresence("launcher").catch(() => {});
    sendGame("close", "Minecraft est ferme.");
    reportCrash("close");
    if ((settings.closeMode === "minimize" || settings.closeMode === "hide-until-game-close") && mainWindow) {
      mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  launch.on("error", (error) => {
    launchRunning = false;
    if (playingAnnounced) sendPresence("launcher").catch(() => {});
    setDiscordGame(null);
    const message = error?.error?.message || error?.error || error?.message || "Erreur inconnue.";
    logLines.push(`[Launcher] ${typeof message === "string" ? message : JSON.stringify(message)}`);
    sendGame("error", message);
    reportCrash("error");
    if ((settings.closeMode === "minimize" || settings.closeMode === "hide-until-game-close") && mainWindow) {
      mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  sendGame("prepare", "Lecture des manifests et verification des fichiers...", { indeterminate: true });
  launch.Launch(options);
  return { ok: true };
}

async function uploadSkin(filePath) {
  const account = getSelectedAccount();
  if (!account) throw new Error("Aucun compte connecte.");

  let selectedPath = filePath;
  if (!selectedPath) {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Choisir un skin Minecraft",
      filters: [{ name: "Images PNG", extensions: ["png"] }],
      properties: ["openFile"]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    selectedPath = result.filePaths[0];
  }

  const bytes = fs.readFileSync(selectedPath);
  const form = new FormData();
  // Le site verifie le compte avant de changer son skin.
  for (const [key, value] of Object.entries(accountCredentials(account))) form.append(key, value);
  form.append("skin", new Blob([bytes], { type: "image/png" }), path.basename(selectedPath));

  const response = await fetch(`${webBaseUrl}/upload_skin.php`, {
    method: "POST",
    body: form
  });
  const data = await response.json().catch(() => null);
  if (!data) throw new Error(SERVER_ERROR);
  if (!response.ok || data.error) throw new Error(response.status >= 500 ? SERVER_ERROR : data.error || SERVER_ERROR);

  account.skin = data.filename;
  saveAccount(account);
  return data;
}

function accountCredentials(account) {
  if (!account) throw new Error("Aucun compte connecte.");
  if (!account.password) throw new Error("Reconnecte-toi.");

  // Les autres pages du site identifient le joueur par son pseudo Minecraft.
  return {
    username: account.name,
    password: account.password
  };
}

async function loadWhitelistStatus(account = getSelectedAccount()) {
  if (!account?.password) return { pending: [], role: account?.role || null };

  try {
    const data = await fetchJson(`${webBaseUrl}/request_whitelist.php`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({
        action: "status",
        ...accountCredentials(account)
      })
    });

    return {
      pending: Array.isArray(data.pending) ? data.pending : [],
      role: data.role || account.role || null
    };
  } catch {
    return { pending: [], role: account?.role || null };
  }
}

function updateSelectedAccountRole(role) {
  if (!role) return;
  const account = getSelectedAccount();
  if (!account || account.role === role) return;
  saveAccount({ ...account, role });
}

async function loadAdminWhitelistRequests(account = getSelectedAccount()) {
  if (!account?.password) return [];

  try {
    const data = await fetchJson(`${webBaseUrl}/request_whitelist.php`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({
        action: "admin_list",
        ...accountCredentials(account)
      })
    });

    return Array.isArray(data.requests) ? data.requests : [];
  } catch {
    return [];
  }
}

async function requestWhitelistAccess(instanceName) {
  await loadRemoteState();

  const account = getSelectedAccount();
  const instance = lastRemoteState.instances.find((item) => item.name === String(instanceName));

  if (!instance) throw new Error("Instance introuvable.");
  if (!canSeeInstance(instance, account)) throw new Error("Cette instance n'est pas visible pour ton compte.");
  if (!instance.whitelistActive) throw new Error("Cette instance est deja ouverte.");
  if (Array.isArray(instance.whitelist) && instance.whitelist.includes(account?.name)) {
    return { status: "accepted", message: "Tu as deja acces a cette instance." };
  }

  return fetchJson(`${webBaseUrl}/request_whitelist.php`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({
      action: "request",
      server_name: instance.name,
      ...accountCredentials(account)
    })
  });
}

async function resolveWhitelistRequest(requestId, accept) {
  const account = getSelectedAccount();
  const data = await fetchJson(`${webBaseUrl}/request_whitelist.php`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({
      action: accept ? "admin_accept" : "admin_reject",
      request_id: Number(requestId),
      ...accountCredentials(account)
    })
  });

  await loadRemoteState();
  return data;
}

/*
 * Presence sur La Papeterie : le launcher dit au site qu'il est ouvert ("Sur le launcher")
 * ou que le joueur est en jeu sur une instance ("En jeu sur X"). Le site renvoie la liste des amis
 * et ce qu'ils font, affichee dans le launcher.
 */
async function sendPresence(state = presence.state, options = {}) {
  const account = getSelectedAccount();
  presence = { state, instance: state === "playing" ? String(options.instance ?? presence.instance ?? "") : "" };
  if (!account?.password) {
    lastFriends = { friends: [], updatedAt: Date.now(), error: account ? "Reconnecte-toi pour voir tes amis." : null };
    send("friends:update", lastFriends);
    return lastFriends;
  }

  try {
    const data = await fetchJson(`${webBaseUrl}/presence.php`, {
      method: "POST",
      timeout: options.timeout || 10000,
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({
        state,
        instance: presence.instance,
        ...accountCredentials(account)
      })
    });
    if (state !== "offline") {
      lastFriends = {
        friends: Array.isArray(data?.friends) ? data.friends : [],
        requests: Number(data?.requests) || 0,
        updatedAt: Date.now(),
        error: null
      };
    }
  } catch (error) {
    if (state !== "offline") {
      lastFriends = { ...lastFriends, updatedAt: Date.now(), error: "Amis indisponibles pour le moment." };
    }
  }
  if (state !== "offline") send("friends:update", lastFriends);
  return lastFriends;
}

function startPresence() {
  if (presenceTimer) clearInterval(presenceTimer);
  presenceTimer = setInterval(() => {
    sendPresence().catch(() => {});
  }, PRESENCE_INTERVAL_MS);
  sendPresence("launcher").catch(() => {});
}

function loaderLabel(type) {
  const labels = { forge: "Forge", fabric: "Fabric", neoforge: "NeoForge", quilt: "Quilt", none: "Vanilla" };
  return labels[type] || (type ? type.charAt(0).toUpperCase() + type.slice(1) : "Vanilla");
}

function discordActivity() {
  const buttons = [{ label: "Jouer sur La Papeterie", url: discordSiteUrl() }];
  if (discordGame) {
    const background = /^https:\/\//i.test(discordGame.background || "") ? discordGame.background : discordIconUrl();
    return {
      type: 0,
      details: discordGame.name,
      state: [`Minecraft ${discordGame.version || ""}`.trim(), discordGame.loader].filter(Boolean).join(" · "),
      statusDisplayType: 2, // la liste des membres affiche "Joue a <instance>"
      startTimestamp: discordGame.startedAt,
      largeImageKey: background,
      largeImageText: discordGame.name,
      smallImageKey: discordIconUrl(),
      smallImageText: "La Papeterie Launcher",
      buttons
    };
  }
  return {
    type: 0,
    details: "Dans les menus",
    state: "Choisit son serveur",
    startTimestamp: launcherStartedAt,
    largeImageKey: discordIconUrl(),
    largeImageText: "La Papeterie Launcher",
    buttons
  };
}

async function updateDiscord() {
  if (!discord || !discordReady) return;
  try {
    if (!getSettings().discordRpc) {
      await discord.user?.clearActivity();
      return;
    }
    await discord.user?.setActivity(discordActivity());
  } catch {
    // Discord ferme entre-temps : on reessaiera a la reconnexion.
  }
}

function scheduleDiscordRetry() {
  if (discordRetryTimer || !discordClientId) return;
  discordRetryTimer = setTimeout(() => {
    discordRetryTimer = null;
    startDiscord();
  }, 30000);
}

/* Se connecte a l'application Discord ouverte sur l'ordinateur (reessaie toutes les 30 s si Discord est ferme). */
async function startDiscord() {
  if (!discordClientId || !getSettings().discordRpc || discord) return;
  const client = new DiscordClient({ clientId: discordClientId });
  discord = client;
  client.on("ready", () => {
    discordReady = true;
    updateDiscord();
  });
  client.on("disconnected", () => {
    discordReady = false;
    discord = null;
    scheduleDiscordRetry();
  });
  try {
    await client.login();
  } catch {
    discordReady = false;
    discord = null;
    client.destroy().catch(() => {});
    scheduleDiscordRetry();
  }
}

async function stopDiscord() {
  if (discordRetryTimer) clearTimeout(discordRetryTimer);
  discordRetryTimer = null;
  const client = discord;
  discord = null;
  discordReady = false;
  if (!client) return;
  await client.user?.clearActivity().catch(() => {});
  await client.destroy().catch(() => {});
}

function setDiscordGame(game) {
  discordGame = game;
  updateDiscord();
}

function setupIpc() {
  ipcMain.handle("app:ready", async () => {
    await startupUpdatePromise;
    await siteChosen; // adresse du site (nouvelle ou ancienne) avant tout appel au serveur
    const remote = await loadRemoteState();
    const whitelistStatus = await loadWhitelistStatus();
    updateSelectedAccountRole(whitelistStatus.role);
    const selected = getSelectedInstance();
    const account = getSelectedAccount();
    const adminWhitelistRequests = whitelistStatus.role === "admin"
      ? await loadAdminWhitelistRequests(account)
      : [];

    return {
      ...remote,
      accounts: getAccounts(),
      selectedAccountId: store.get("selectedAccountId") || null,
      selectedInstance: selected,
      settings: getSettings(),
      whitelistRequests: whitelistStatus.pending,
      adminWhitelistRequests,
      systemMemoryMaxGb: getSystemMemoryMaxGb(),
      webBaseUrl,
      launcherBaseUrl,
      version: app.getVersion(),
      defaultJvmArgs: DEFAULT_JVM_ARGS,
      discordAvailable: Boolean(discordClientId),
      isDev
    };
  });

  ipcMain.handle("state:get", async () => {
    const remote = await loadRemoteState();
    const whitelistStatus = await loadWhitelistStatus();
    updateSelectedAccountRole(whitelistStatus.role);
    const account = getSelectedAccount();
    const adminWhitelistRequests = whitelistStatus.role === "admin"
      ? await loadAdminWhitelistRequests(account)
      : [];

    return {
      ...remote,
      accounts: getAccounts(),
      selectedAccountId: store.get("selectedAccountId") || null,
      selectedInstance: getSelectedInstance(),
      settings: getSettings(),
      whitelistRequests: whitelistStatus.pending,
      adminWhitelistRequests,
      systemMemoryMaxGb: getSystemMemoryMaxGb()
    };
  });

  ipcMain.handle("auth:login", async (_, payload) => {
    const email = String(payload?.email || "").trim();
    const password = String(payload?.password || "");
    if (!email || !password) throw new Error("Email et mot de passe requis.");

    let data;
    try {
      data = await fetchJson(`${webBaseUrl}/auth.php`, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify({ email, password })
      });
    } catch (error) {
      if (error.status === 429) throw new Error("Trop d'essais, reessaie dans quelques minutes.");
      throw new Error(error.status >= 400 && error.status < 500 ? BAD_CREDENTIALS : SERVER_ERROR);
    }
    if (!data || data.error || !data.name) throw new Error(BAD_CREDENTIALS);
    const account = saveAccount(normalizeAccount(data, { email, password }));
    sendPresence(launchRunning ? "playing" : "launcher").catch(() => {});
    return { account, accounts: getAccounts() };
  });

  ipcMain.handle("auth:register", async (_, payload) => {
    const username = String(payload?.username || "").trim();
    const email = String(payload?.email || "").trim();
    const password = String(payload?.password || "");
    if (!username || !email || !password) throw new Error("Remplis tous les champs.");
    const data = await fetchJson(`${webBaseUrl}/register.php`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ username, email, password })
    });
    if (data.error) throw new Error(data.error);
    return data;
  });

  ipcMain.handle("auth:logout", async () => {
    await sendPresence("offline", { timeout: 4000 }).catch(() => {});
    store.delete("selectedAccountId");
    return { accounts: getAccounts() };
  });

  ipcMain.handle("accounts:select", async (_, id) => {
    if (store.get("selectedAccountId") !== Number(id)) {
      await sendPresence("offline", { timeout: 4000 }).catch(() => {});
    }
    store.set("selectedAccountId", Number(id));
    sendPresence(launchRunning ? "playing" : "launcher").catch(() => {});
    return { selectedAccountId: Number(id) };
  });

  ipcMain.handle("accounts:delete", (_, id) => {
    const accountId = Number(id);
    const accounts = getAccounts().filter((account) => account.ID !== accountId);
    store.set("accounts", accounts);
    if (store.get("selectedAccountId") === accountId) {
      store.set("selectedAccountId", accounts[0]?.ID || null);
    }
    return { accounts, selectedAccountId: store.get("selectedAccountId") || null };
  });

  ipcMain.handle("instances:select", (_, name) => {
    store.set("selectedInstance", String(name));
    return { selectedInstance: String(name) };
  });

  ipcMain.handle("whitelist:request", (_, name) => requestWhitelistAccess(name));
  ipcMain.handle("admin:whitelist:resolve", (_, payload) => resolveWhitelistRequest(payload?.requestId, Boolean(payload?.accept)));

  ipcMain.handle("friends:get", async (_, refresh) => (refresh ? sendPresence() : lastFriends));

  // Amis et messages (joueurs Minecraft seulement) : recherche, demandes, discussion.
  ipcMain.handle("social:call", async (_, payload) => {
    const account = getSelectedAccount();
    const data = await fetchJson(`${webBaseUrl}/launcher_social.php`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ ...(payload || {}), ...accountCredentials(account) })
    });
    if (["add", "accept", "decline", "thread", "send"].includes(payload?.action)) {
      sendPresence().catch(() => {});
    }
    return data;
  });

  ipcMain.handle("settings:save", async (_, settings) => {
    const saved = saveSettings(settings || {});
    if (saved.discordRpc) {
      if (discord) updateDiscord();
      else startDiscord();
    } else {
      await stopDiscord();
    }
    return saved;
  });
  ipcMain.handle("update:latest", () => lastUpdateEvent);
  // F5 / actualisation : recherche immediate d'une nouvelle version (sans attendre les 10 minutes).
  ipcMain.handle("update:check", async () => {
    if (isDev || updateReady) return { ready: updateReady };
    try {
      const result = await autoUpdater.checkForUpdates();
      return { ready: updateReady, version: result?.updateInfo?.version || null, current: app.getVersion() };
    } catch (error) {
      return { ready: updateReady, error: String(error?.message || error) };
    }
  });

  ipcMain.handle("update:install", () => {
    if (!updateReady || launchRunning) return false;
    presenceQuitSent = true; // installation : on ne retarde pas la fermeture
    autoUpdater.quitAndInstall(false, true);
    return true;
  });

  registerPublishHandlers();

  ipcMain.handle("server:status", async (_, status) => {
    if (!status?.ip) return { online: false, players: 0, ms: 0 };
    const res = await new Status(status.ip, status.port || 25565)
      .getStatus()
      .catch((error) => ({ error }));
    if (res.error) return { online: false, players: 0, ms: 0 };
    return {
      online: true,
      players: res.playersConnect || 0,
      ms: res.ms || 0
    };
  });

  ipcMain.handle("skin:upload", (_, filePath) => uploadSkin(filePath));
  ipcMain.handle("game:launch", () => launchGame());
  // Ouvre un rapport de crash (seulement ceux du dossier du launcher) ou le dossier.
  ipcMain.handle("crash:open", (_, file) => {
    const folder = crashFolder(getGameRoot(lastRemoteState.config, getSettings()));
    const target = path.resolve(String(file || ""));
    if (!target.startsWith(path.resolve(folder) + path.sep) || !fs.existsSync(target)) return false;
    return shell.openPath(target);
  });
  ipcMain.handle("crash:folder", () => {
    const folder = crashFolder(getGameRoot(lastRemoteState.config, getSettings()));
    fs.mkdirSync(folder, { recursive: true });
    return shell.openPath(folder);
  });
  ipcMain.handle("mods:optional:list", (_, instanceName) => listOptionalMods(String(instanceName || "")));
  ipcMain.handle("mods:optional:set", (_, payload) => ({
    enabled: setOptionalChoice(String(payload?.instance || ""), String(payload?.file || ""), Boolean(payload?.enabled))
  }));
  ipcMain.handle("game:cancel", () => {
    sendGame("info", "Annulation demandee. Minecraft terminera l'etape en cours.");
    return { ok: true };
  });
  ipcMain.handle("shell:open", (_, url) => shell.openExternal(url));

  ipcMain.on("window:minimize", () => mainWindow?.minimize());
  ipcMain.on("window:maximize", () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on("window:close", () => mainWindow?.close());
}

/* ---------- Envoi depuis un dossier surveille (admins) ---------- */

let publishClient = null;
let publishOwner = null; // compte connecte a l'API : on se reconnecte s'il change
let publishLogin = null; // connexion en cours : deux demandes simultanees n'en ouvrent qu'une
let publishInstances = [];
let publishPending = null; // dernier apercu : c'est lui seul qui peut etre envoye
let publishWatcher = null;
let publishBusy = false;

/* Ouvre (au besoin) la session admin avec le compte selectionne. Le jeton reste en memoire. */
async function publishSession() {
  const account = getSelectedAccount();
  if (String(account?.role || "").toLowerCase() !== "admin") throw new Error("Reserve aux administrateurs.");
  if (!account.email || !account.password) throw new Error("Reconnecte-toi avec ton adresse e-mail.");
  if (!publishClient) publishClient = createClient({ base: `${webBaseUrl}/admin_files_api.php` });
  if (!publishClient.connected || publishOwner !== account.email) {
    publishLogin ||= publishClient.login(account.email, account.password)
      .then(() => {
        publishOwner = account.email;
        publishPending = null;
      })
      .finally(() => { publishLogin = null; });
    await publishLogin;
  }
  return publishClient;
}

function watchPublishFolder(folder) {
  publishWatcher?.close();
  publishWatcher = null;
  let timer = null;
  try {
    publishWatcher = fs.watch(folder, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => send("publish:event", { type: "changed" }), 1500);
    });
    publishWatcher.on("error", () => {});
  } catch {
    // surveillance indisponible : le bouton « Analyser » reste utilisable
  }
}

async function analyzePublish(name) {
  const client = await publishSession();
  const instance = publishInstances.find((item) => item.name === name);
  const folder = (store.get("publishFolders") || {})[name];
  if (!instance) throw new Error("Instance inconnue.");
  if (!folder) throw new Error("Choisis le dossier local a surveiller.");
  if (!fs.existsSync(folder)) throw new Error("Le dossier choisi n'existe plus : choisis-en un autre.");
  const known = Object.values(lastRemoteState.instances || {}).find((item) => item?.name === name);
  const manifest = await client.manifest(instance.manifest);
  const diff = await diffFolder(folder, manifest, { rules: instance.rules, ignored: known?.ignored });
  publishPending = { name, folder, diff };
  watchPublishFolder(folder);
  const brief = (list) => list.map((file) => ({ path: file.path, size: file.size }));
  return { folder, add: brief(diff.add), modify: brief(diff.modify), remove: brief(diff.remove), skipped: diff.skipped, ignored: diff.ignored };
}

async function confirmPublish(message, detail, button) {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "warning", buttons: ["Annuler", button], defaultId: 0, cancelId: 0, noLink: true, message, detail
  });
  return response === 1;
}

async function sendPublish(withRemovals) {
  const pending = publishPending;
  if (!pending) throw new Error("Analyse le dossier d'abord.");
  const client = await publishSession();
  const files = [...pending.diff.add, ...pending.diff.modify];
  const removals = withRemovals ? pending.diff.remove : [];
  if (!files.length && !removals.length) return { sent: 0, removed: 0, errors: [] };
  const names = (list) => list.slice(0, 15).map((file) => file.path).join("\n") + (list.length > 15 ? `\n... et ${list.length - 15} autre(s)` : "");
  if (files.length && !(await confirmPublish(`Envoyer ${files.length} fichier(s) vers « ${pending.name} » ?`, names(files), "Envoyer"))) return { canceled: true };
  if (removals.length && !(await confirmPublish(`SUPPRIMER ${removals.length} fichier(s) de « ${pending.name} » sur le site ?`, names(removals), "Supprimer"))) return { canceled: true };

  const total = files.reduce((sum, file) => sum + file.size, 0);
  const errors = [];
  let done = 0;
  let sent = 0;
  let removed = 0;
  publishPending = null; // un apercu ne sert qu'une fois
  for (const file of files) {
    try {
      await client.upload(pending.name, file, (received) => send("publish:event", { type: "progress", path: file.path, done: done + received, total }));
      sent += 1;
    } catch (error) {
      errors.push(`${file.path} : ${error.message}`);
      if (error.status === 401) break;
    }
    done += file.size;
  }
  // En cas d'echec d'envoi, on ne supprime rien : l'instance ne doit pas perdre de fichiers sans les remplacants.
  if (errors.length && removals.length) errors.push("Suppressions non effectuees a cause des erreurs d'envoi.");
  else {
    for (const file of removals) {
      try {
        await client.remove(pending.name, file.path);
        removed += 1;
      } catch (error) {
        errors.push(`${file.path} : ${error.message}`);
        if (error.status === 401) break;
      }
    }
  }
  return { sent, removed, errors };
}

function registerPublishHandlers() {
  ipcMain.handle("publish:state", async () => {
    const client = await publishSession();
    publishInstances = await client.instances();
    const folders = store.get("publishFolders") || {};
    return { instances: publishInstances.map((item) => item.name), folders, missing: Object.keys(folders).filter((name) => !fs.existsSync(folders[name])) };
  });
  ipcMain.handle("publish:choose", async (_, name) => {
    await publishSession();
    if (!publishInstances.some((item) => item.name === name)) throw new Error("Choisis d'abord une instance.");
    const last = (store.get("publishFolders") || {})[name]; // jamais le dossier d'une autre instance
    const result = await dialog.showOpenDialog(mainWindow, { title: `Dossier local a surveiller pour ${name}`, properties: ["openDirectory"], ...(last && fs.existsSync(last) ? { defaultPath: last } : {}) });
    if (result.canceled || !result.filePaths[0]) return null;
    store.set("publishFolders", { ...(store.get("publishFolders") || {}), [String(name)]: result.filePaths[0] });
    publishPending = null;
    return result.filePaths[0];
  });
  ipcMain.handle("publish:analyze", async (_, name) => {
    if (publishBusy) throw new Error("Envoi en cours.");
    return analyzePublish(String(name || ""));
  });
  registerGameServer({
    ipcMain,
    dialog,
    store,
    safeStorage,
    // Meme controle que l'envoi vers le site : le serveur du site doit reconnaitre l'administrateur.
    requireAdmin: async () => { await publishSession(); },
    listInstances: async () => {
      if (!publishInstances.length) publishInstances = await (await publishSession()).instances();
      return publishInstances.map((item) => item.name);
    },
    getWindow: () => mainWindow,
    notify: (event) => send("publish:event", event),
    lock: async (task) => {
      if (publishBusy) throw new Error("Envoi en cours.");
      publishBusy = true;
      try {
        return await task();
      } finally {
        publishBusy = false;
      }
    }
  });
  ipcMain.handle("publish:send", async (_, payload) => {
    if (publishBusy) throw new Error("Envoi en cours.");
    publishBusy = true;
    try {
      return await sendPublish(Boolean(payload?.removals));
    } finally {
      publishBusy = false;
    }
  });
}

function setupUpdater() {
  autoUpdater.autoDownload = false; // telechargement lance plus bas, avec surveillance
  autoUpdater.autoInstallOnAppQuit = true;

  const startupUpdate = createDeferred();
  let finishedStartupCheck = false;
  let downloadToken = null;
  let watchdog = null;

  function finishStartupUpdate(payload = {}) {
    if (finishedStartupCheck) return;
    finishedStartupCheck = true;
    startupUpdate.resolve({ updateChecked: true, ...payload });
  }

  startupUpdatePromise = startupUpdate.promise;

  function stopWatchdog() {
    clearTimeout(watchdog);
    watchdog = null;
  }

  /* Si plus rien n'arrive pendant `ms`, on abandonne : le launcher ne reste jamais bloque sur la mise a jour. */
  function watch(ms) {
    stopWatchdog();
    watchdog = setTimeout(() => {
      downloadToken?.cancel();
      giveUp("delai depasse");
    }, ms);
  }

  /* Echec : au demarrage on previent et le launcher s'ouvre quand meme ; ouvert, on reessaie au prochain controle. */
  function giveUp(reason) {
    stopWatchdog();
    downloadToken = null;
    if (finishedStartupCheck) return;
    sendUpdate("error", UPDATE_FAILED, { reason });
    finishStartupUpdate({ updateAvailable: false, error: reason });
  }

  autoUpdater.on("checking-for-update", () => {
    if (!finishedStartupCheck) sendUpdate("checking", "Recherche de mise a jour...");
  });
  autoUpdater.on("update-available", (info) => {
    if (downloadToken) return; // deja en cours de telechargement
    sendUpdate("available", `Mise a jour ${info?.version || ""} disponible...`.replace("  ", " "), { info });
    downloadToken = new CancellationToken();
    watch(UPDATE_STALL_MS);
    autoUpdater.downloadUpdate(downloadToken).catch((error) => giveUp(error?.message || "telechargement impossible"));
  });
  autoUpdater.on("update-not-available", () => {
    stopWatchdog();
    if (finishedStartupCheck) return;
    sendUpdate("none", "Launcher a jour.");
    finishStartupUpdate({ updateAvailable: false });
  });
  autoUpdater.on("download-progress", (progress) => {
    watch(UPDATE_STALL_MS);
    sendUpdate("progress", "Telechargement de la mise a jour...", { progress });
  });
  autoUpdater.on("update-downloaded", (info) => {
    stopWatchdog();
    downloadToken = null;
    // Launcher deja ouvert : on ne le redemarre pas sans prevenir.
    if (finishedStartupCheck) {
      updateReady = true;
      sendUpdate("ready", `Nouvelle mise a jour (${info.version}) !`, { info });
      return;
    }
    sendUpdate("downloaded", "Installation de la mise a jour...", { info });
    presenceQuitSent = true; // installation : on ne retarde pas la fermeture
    // Pas d'installation muette : l'installeur affiche une petite fenetre de progression puis rouvre le launcher.
    setTimeout(() => autoUpdater.quitAndInstall(false, true), UPDATE_RESTART_DELAY_MS);
  });
  autoUpdater.on("error", (error) => giveUp(error?.message || "erreur de mise a jour"));

  if (isDev) {
    sendUpdate("none", "Mode developpement : verification ignoree.");
    finishStartupUpdate({ skipped: true });
    return;
  }

  setInterval(() => {
    if (finishedStartupCheck && !updateReady) autoUpdater.checkForUpdates().catch(() => {});
  }, UPDATE_CHECK_INTERVAL_MS);

  watch(UPDATE_CHECK_TIMEOUT_MS);
  autoUpdater.checkForUpdates().catch((error) => giveUp(error?.message || "verification impossible"));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    applyDefaultJvmArgsOnce();
    setupIpc();
    setupUpdater();
    createWindow();
    startupUpdatePromise.then(() => {
      startPresence();
      startDiscord();
    });
  });

  // En quittant : hors ligne tout de suite sur le site (au plus 3 secondes d'attente).
  app.on("before-quit", (event) => {
    if (presenceQuitSent) return;
    presenceQuitSent = true;
    if (presenceTimer) clearInterval(presenceTimer);
    stopDiscord();
    if (!getSelectedAccount()?.password) return;
    event.preventDefault();
    sendPresence("offline", { timeout: 3000 })
      .catch(() => {})
      .finally(() => app.quit());
  });
}

app.on("window-all-closed", () => {
  app.quit();
});
