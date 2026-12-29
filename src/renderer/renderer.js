const state = {
  config: null,
  news: [],
  instanceNews: {},
  instances: [],
  accounts: [],
  selectedAccountId: null,
  selectedInstance: null,
  settings: {},
  warnings: [],
  whitelistRequests: [],
  adminWhitelistRequests: [],
  systemMemoryMaxGb: 4,
  webBaseUrl: "",
  launcherBaseUrl: "",
  version: "",
  friends: [],
  friendsError: null,
  friendsLoaded: false,
  friendRequests: 0
};

const SITE_ORIGIN_FALLBACK = "https://lapepterie.com";

const AUTO_REFRESH_INTERVAL_MS = 15000;

const els = {
  app: document.getElementById("app"),
  content: document.querySelector(".content"),
  loadingView: document.querySelector(".loading-view"),
  loginView: document.querySelector(".login-view"),
  launcherView: document.querySelector(".launcher-view"),
  authMessage: document.getElementById("auth-message"),
  loginForm: document.getElementById("login-form"),
  registerForm: document.getElementById("register-form"),
  profileName: document.getElementById("profile-name"),
  profileHead: document.getElementById("profile-head"),
  instanceSelect: document.getElementById("instance-select"),
  serverName: document.getElementById("server-name"),
  serverStatus: document.getElementById("server-status"),
  players: document.getElementById("players"),
  newsList: document.getElementById("news-list"),
  play: document.getElementById("play"),
  launchState: document.getElementById("launch-state"),
  launchMessage: document.getElementById("launch-message"),
  launchProgress: document.getElementById("launch-progress"),
  launchLog: document.getElementById("launch-log"),
  startupStatus: document.getElementById("startup-status"),
  startupProgress: document.getElementById("startup-progress"),
  startupProgressText: document.getElementById("startup-progress-text"),
  updateStatus: document.getElementById("update-status"),
  instancesList: document.getElementById("instances-list"),
  instancesMessage: document.getElementById("instances-message"),
  adminRequestsList: document.getElementById("admin-requests-list"),
  adminMessage: document.getElementById("admin-message"),
  accountsList: document.getElementById("accounts-list"),
  warningBox: document.getElementById("warning-box"),
  settingsMessage: document.getElementById("settings-message"),
  skinViewer: document.getElementById("skin-viewer"),
  skinAccountName: document.getElementById("skin-account-name"),
  skinFilename: document.getElementById("skin-filename"),
  skinMessage: document.getElementById("skin-message"),
  serverState: document.getElementById("server-state"),
  instanceChips: document.getElementById("instance-chips"),
  friendsList: document.getElementById("friends-list"),
  friendsFullList: document.getElementById("friends-full-list"),
  friendsSummary: document.getElementById("friends-summary"),
  friendsBadge: document.getElementById("friends-badge"),
  appVersion: document.getElementById("app-version"),
  backToLauncher: document.getElementById("back-to-launcher")
};

const LOADER_LABELS = { forge: "Forge", fabric: "Fabric", neoforge: "NeoForge", quilt: "Quilt", none: "Vanilla", vanilla: "Vanilla" };

let skinViewerInstance = null;
let skinRenderRequest = 0;
let serverStatusRequest = 0;
let refreshInProgress = false;

function selectedAccount() {
  return state.accounts.find((account) => account.ID === state.selectedAccountId) || state.accounts[0] || null;
}

function selectedInstance() {
  return state.instances.find((instance) => instance.name === state.selectedInstance) || null;
}

function isAdminAccount(account = selectedAccount()) {
  return String(account?.role || "").toLowerCase() === "admin";
}

function isPrivilegedAccount(account = selectedAccount()) {
  return ["admin", "vip"].includes(String(account?.role || "").toLowerCase());
}

function canSeeInstance(instance, account = selectedAccount()) {
  if (!instance) return false;
  if (instance.visible === false || instance.showWhitelist === false) {
    return isPrivilegedAccount(account) || isInstanceWhitelisted(instance, account);
  }
  return true;
}

function isInstanceWhitelisted(instance, account = selectedAccount()) {
  if (!instance?.whitelistActive) return true;
  return Array.isArray(instance.whitelist) && instance.whitelist.includes(account?.name);
}

function isWhitelistRequestPending(instance) {
  return Array.isArray(state.whitelistRequests) && state.whitelistRequests.includes(instance?.name);
}

function backgroundUrlFor(instance) {
  return instance?.background || instance?.background_image || "";
}

function applyInstanceBackground() {
  const backgroundUrl = backgroundUrlFor(selectedInstance());
  if (!backgroundUrl) {
    els.content.style.removeProperty("--instance-background-image");
    els.content.classList.remove("has-instance-background");
    return;
  }

  const escapedUrl = String(backgroundUrl).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  els.content.style.setProperty("--instance-background-image", `url("${escapedUrl}")`);
  els.content.classList.add("has-instance-background");
}

function showMode(mode) {
  els.loadingView.classList.toggle("hidden", mode !== "loading");
  els.loginView.classList.toggle("hidden", mode !== "login");
  els.launcherView.classList.toggle("hidden", mode !== "launcher");
}

/* Message lisible : retire le prefixe technique d'Electron ("Error invoking remote method ..."). */
function errorText(error, fallback = "Erreur serveur.") {
  const text = String(error?.message || "").replace(/^Error invoking remote method '[^']*':\s*/, "").replace(/^(Error:\s*)+/, "").trim();
  return text || fallback;
}

function setMessage(element, message, error = false) {
  element.textContent = message || "";
  element.style.color = error ? "var(--danger)" : "var(--muted)";
}

function memoryLimitGb() {
  return Math.max(1, Number(state.systemMemoryMaxGb) || 4);
}

function clampMemoryValue(value, fallback = 1) {
  const parsed = Number(value);
  const safeValue = Number.isFinite(parsed) ? parsed : fallback;
  return Math.min(memoryLimitGb(), Math.max(1, safeValue));
}

function cssUrl(url) {
  return String(url || "").replace(/["'()\\\s]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

/* Tete du skin (visage + chapeau) comme sur le site. */
function skinHeadHtml(skinUrl, name, size = "sm") {
  const style = skinUrl ? ` style="--skin: url('${cssUrl(skinUrl)}')"` : "";
  return `<span class="mc-head mc-head-${size}${skinUrl ? "" : " is-default"}"${style} role="img" aria-label="Skin de ${escapeHtml(name)}"><span></span></span>`;
}

function siteUrl(path) {
  let origin = SITE_ORIGIN_FALLBACK;
  try {
    if (state.webBaseUrl) origin = new URL(state.webBaseUrl).origin;
  } catch {
    origin = SITE_ORIGIN_FALLBACK;
  }
  return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
}

function renderProfile() {
  const account = selectedAccount();
  if (!account) {
    els.profileName.textContent = "Aucun compte";
    els.profileHead.style.removeProperty("--skin");
    els.profileHead.classList.add("is-default");
    return;
  }
  els.profileName.textContent = account.name;
  els.profileHead.style.setProperty("--skin", `url('${cssUrl(skinUrlFor(account))}')`);
  els.profileHead.classList.remove("is-default");
  if (els.appVersion) els.appVersion.textContent = state.version ? `Version ${state.version}` : "";
}

function skinUrlFor(account) {
  return skinUrlForName(account.name);
}

function skinUrlForName(name) {
  return `${state.webBaseUrl}/Images/Skins/textures/${encodeURIComponent(name)}.png?t=${Date.now()}`;
}

function renderInstances() {
  const account = selectedAccount();
  els.instanceSelect.innerHTML = "";
  const visibleInstances = state.instances.filter((instance) => canSeeInstance(instance, account) && isInstanceWhitelisted(instance, account));

  for (const instance of visibleInstances) {
    const option = document.createElement("option");
    option.value = instance.name;
    option.textContent = instance.name;
    option.selected = instance.name === state.selectedInstance;
    els.instanceSelect.appendChild(option);
  }

  if (!visibleInstances.some((instance) => instance.name === state.selectedInstance)) {
    state.selectedInstance = visibleInstances[0]?.name || null;
  }

  if (state.selectedInstance) {
    els.instanceSelect.value = state.selectedInstance;
  } else {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Choisissez une instance";
    els.instanceSelect.appendChild(option);
  }

  els.play.disabled = !state.selectedInstance;
  applyInstanceBackground();
  renderNews();
}

function instanceVersion(instance) {
  return instance?.loadder?.minecraft_version || instance?.loader?.minecraft_version || "";
}

function instanceLoader(instance) {
  const type = String(instance?.loadder?.loadder_type || instance?.loader?.loader_type || "none").toLowerCase();
  return LOADER_LABELS[type] || type.charAt(0).toUpperCase() + type.slice(1);
}

/* Amis en jeu sur cette instance (le site envoie le nom affiche de l'instance). */
function friendsPlayingOn(instance) {
  const names = [instance?.name, instance?.status?.nameServer].filter(Boolean).map((name) => String(name).toLowerCase());
  return state.friends.filter((friend) => friend.activity === "playing" && names.includes(String(friend.detail || "").toLowerCase()));
}

function renderInstanceDirectory() {
  const account = selectedAccount();
  els.instancesList.innerHTML = "";

  if (!state.instances.length) {
    els.instancesList.innerHTML = `<div class="empty-card">Aucune instance disponible.</div>`;
    return;
  }

  const visibleInstances = state.instances.filter((instance) => canSeeInstance(instance, account));
  if (!visibleInstances.length) {
    els.instancesList.innerHTML = `<div class="empty-card">Aucune instance disponible pour ton compte.</div>`;
    return;
  }

  for (const instance of visibleInstances) {
    const locked = Boolean(instance.whitelistActive);
    const allowed = isInstanceWhitelisted(instance, account);
    const pending = locked && !allowed && isWhitelistRequestPending(instance);
    const selected = instance.name === state.selectedInstance;
    const background = backgroundUrlFor(instance);
    const version = instanceVersion(instance);
    const playing = friendsPlayingOn(instance);
    const card = document.createElement("article");
    card.className = `instance-directory-card${selected ? " selected" : ""}`;
    if (background) {
      card.style.setProperty("--card-background-image", `url("${String(background).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}")`);
    }

    let foot = "";
    if (allowed) {
      foot = `<p>${selected ? "Instance selectionnee" : locked ? "✔ Tu as acces" : "Ouverte a tous"}</p>
        <button class="${selected ? "secondary" : "primary"} small" data-instance-select="${escapeHtml(instance.name)}">${selected ? "Selectionnee" : "Selectionner"}</button>`;
    } else if (pending) {
      foot = `<span class="chip is-wait">⏳ Demande envoyee</span><p>Un admin va la valider.</p>`;
    } else {
      foot = `<p>Acces sur demande.</p><button class="primary small" data-instance-request="${escapeHtml(instance.name)}">Demander l'acces</button>`;
    }

    card.innerHTML = `
      <div class="instance-banner">
        <h3>${escapeHtml(instance.status?.nameServer || instance.name)}</h3>
        ${locked ? `<span class="chip is-lock">🔒 Whitelist</span>` : `<span class="chip is-ok">🔓 Ouvert a tous</span>`}
      </div>
      <div class="instance-body">
        <div class="chips">
          ${version ? `<span class="chip">Minecraft ${escapeHtml(version)}</span>` : ""}
          <span class="chip">${escapeHtml(instanceLoader(instance))}</span>
          ${instance.visible === false || instance.showWhitelist === false ? `<span class="chip is-wait">Masque</span>` : ""}
        </div>
        ${playing.length ? `<p class="instance-friends">🟢 ${playing.map((friend) => escapeHtml(friend.minecraft || friend.username)).join(", ")} ${playing.length > 1 ? "jouent" : "joue"} ici</p>` : ""}
      </div>
      <div class="instance-foot">${foot}</div>
    `;
    els.instancesList.appendChild(card);
  }
}

/* ---------- Envoi de fichiers (admins) ---------- */

const publishEl = (id) => document.getElementById(`publish-${id}`);
let publishFolders = {};
let publishMissing = []; // instances dont le dossier enregistre n'existe plus
let publishWorking = false;

function publishMessage(text, error = false) {
  setMessage(publishEl("message"), text, error);
}

function clearPublishPreview() {
  publishEl("list").innerHTML = "";
  publishEl("send").classList.add("hidden");
  publishEl("removals-box").classList.add("hidden");
  publishEl("removals").checked = false;
}

/* Sans instance choisie, rien n'est possible : boutons desactives. */
function showPublishFolder() {
  const name = publishEl("instance").value;
  const gone = publishMissing.includes(name);
  publishEl("folder").textContent = name ? publishFolders[name] || "Aucun dossier choisi." : "";
  publishEl("choose").disabled = !name;
  publishEl("analyze").disabled = !name || !publishFolders[name] || gone;
  if (gone) publishMessage("Le dossier choisi n'existe plus : choisis-en un autre.", true);
}

async function openPublish() {
  if (publishWorking) return;
  publishMessage("Connexion au site...");
  showPublishFolder();
  try {
    const next = await window.ys.publishState();
    const select = publishEl("instance");
    const previous = select.value;
    select.innerHTML = next.instances.map((name) => `<option>${escapeHtml(name)}</option>`).join("");
    if (next.instances.includes(previous)) select.value = previous;
    publishFolders = next.folders;
    publishMissing = next.missing || [];
    clearPublishPreview();
    publishMessage("");
    showPublishFolder();
  } catch (error) {
    publishEl("instance").innerHTML = "";
    clearPublishPreview();
    showPublishFolder();
    publishMessage(`Impossible de charger les instances : ${errorText(error)} Reclique sur « Fichiers » pour réessayer.`, true);
  }
}

async function analyzePublishFolder() {
  if (publishWorking) return;
  const name = publishEl("instance").value;
  if (!name) return;
  if (!publishFolders[name]) return publishMessage("Choisis d'abord le dossier.", true);
  clearPublishPreview();
  publishMessage("Analyse du dossier...");
  try {
    const diff = await window.ys.publishAnalyze(name);
    const rows = (list, label, css) => list.map((file) => `<li class="${css}"><b>${label}</b> ${escapeHtml(file.path)}${file.reason ? ` <small>${escapeHtml(file.reason)}</small>` : ""}</li>`).join("");
    publishEl("list").innerHTML = rows(diff.add, "Ajout", "is-add") + rows(diff.modify, "Modifié", "is-modify")
      + rows(diff.remove, "En trop sur le site", "is-remove") + rows(diff.skipped, "Refusé", "is-skip");
    publishMessage(`${diff.add.length} ajout(s), ${diff.modify.length} modification(s), ${diff.remove.length} en trop, ${diff.skipped.length} refusé(s), ${diff.ignored} ignoré(s).`);
    publishEl("removals-box").classList.toggle("hidden", !diff.remove.length);
    publishEl("removals-label").textContent = `Supprimer aussi les ${diff.remove.length} fichier(s) absents de mon dossier (seconde confirmation)`;
    publishEl("send").classList.toggle("hidden", !(diff.add.length + diff.modify.length + diff.remove.length));
  } catch (error) {
    publishMessage(errorText(error), true);
  }
}

async function sendPublishFolder() {
  if (publishWorking) return;
  publishWorking = true;
  publishEl("send").disabled = true;
  try {
    const result = await window.ys.publishSend({ removals: publishEl("removals").checked });
    if (result.canceled) return publishMessage("Envoi annulé.");
    clearPublishPreview();
    publishMessage(`${result.sent} fichier(s) envoyé(s), ${result.removed} supprimé(s).${result.errors.length ? ` Erreurs : ${result.errors.join(" · ")}` : ""}`, result.errors.length > 0);
  } catch (error) {
    publishMessage(errorText(error), true);
  } finally {
    publishWorking = false;
    publishEl("send").disabled = false;
    publishEl("progress").classList.add("hidden");
  }
}

function setupPublish() {
  publishEl("instance").addEventListener("change", () => { clearPublishPreview(); publishMessage(""); showPublishFolder(); });
  publishEl("choose").addEventListener("click", async () => {
    const name = publishEl("instance").value;
    try {
      const folder = await window.ys.publishChoose(name);
      if (!folder) return;
      publishFolders[name] = folder;
      publishMissing = publishMissing.filter((item) => item !== name);
      publishMessage("");
      showPublishFolder();
      analyzePublishFolder(); // nouveau dossier : apercu immediat
    } catch (error) {
      publishMessage(errorText(error), true);
    }
  });
  publishEl("analyze").addEventListener("click", analyzePublishFolder);
  publishEl("send").addEventListener("click", sendPublishFolder);
  setupGameServer();
  window.ys.onPublishEvent?.((event) => {
    if (event.type === "progress" && gameWorking) {
      gameEl("progress").classList.remove("hidden");
      gameEl("progress").value = Math.round((event.done / Math.max(event.total, 1)) * 100);
      gameMessage(`Envoi de ${event.path}...`);
    } else if (event.type === "progress") {
      publishEl("progress").classList.remove("hidden");
      publishEl("progress").value = Math.round((event.done / Math.max(event.total, 1)) * 100);
      publishMessage(`Envoi de ${event.path}...`);
    } else if (event.type === "changed" && !publishWorking && !document.getElementById("publish-view").classList.contains("hidden")) {
      analyzePublishFolder(); // le dossier a change : nouvel apercu (rien n'est envoye)
    }
  });
}

/* ---------- Serveur de jeu (FTP), une connexion par instance ---------- */

const gameEl = (id) => document.getElementById(`game-${id}`);
let gameWorking = false;

function gameMessage(text, error = false) {
  setMessage(gameEl("message"), text, error);
}

function clearGamePreview() {
  gameEl("list").innerHTML = "";
  for (const id of ["send", "resend-box", "removals-box"]) gameEl(id).classList.add("hidden");
  gameEl("resend").checked = false;
  gameEl("removals").checked = false;
}

/* Changer d'instance vide tout : rien d'une instance ne doit rester a l'ecran pour une autre. */
function clearGameFields() {
  for (const id of ["host", "port", "user", "password"]) gameEl(id).value = "";
  gameEl("password").placeholder = "Mot de passe";
  gameEl("remember").checked = false;
  gameEl("folder").textContent = "";
  gameEl("folders").innerHTML = "";
  gameEl("legacy").classList.add("hidden");
  clearGamePreview();
  gameMessage("");
}

function showGameState(next) {
  if (next.instance !== gameEl("instance").value) return; // reponse d'une instance quittee entre-temps
  gameEl("host").value = next.host;
  gameEl("port").value = next.port;
  gameEl("user").value = next.user;
  gameEl("password").value = "";
  gameEl("password").placeholder = next.hasPassword ? "Mot de passe déjà saisi" : "Mot de passe";
  gameEl("remember").checked = next.remember;
  gameEl("remember").disabled = !next.canRemember;
  gameEl("remember-label").textContent = next.canRemember
    ? "Se souvenir sur ce PC (chiffré)"
    : "Se souvenir sur ce PC : impossible, chiffrement indisponible";
  gameEl("folder").textContent = next.folder || "Aucun dossier choisi.";
  gameEl("folders").innerHTML = next.folders.map((name) => `<label><input type="checkbox" value="${escapeHtml(name)}" checked> ${escapeHtml(name)}</label>`).join("")
    + next.refused.map((item) => `<small>${escapeHtml(item.name)} : ${escapeHtml(item.reason)}</small>`).join(" ");
  const legacy = next.legacy;
  gameEl("legacy").classList.toggle("hidden", !legacy);
  if (legacy) {
    gameEl("legacy-text").textContent = legacy.unreadable
      ? "L'ancienne connexion enregistrée était illisible : elle a été effacée."
      : `Une connexion enregistrée avant (${legacy.user} sur ${legacy.host}, port ${legacy.port}) n'est rattachée à aucune instance.`;
    gameEl("adopt").textContent = `La rattacher à « ${next.instance} »`;
    gameEl("adopt").classList.toggle("hidden", Boolean(legacy.unreadable) || Boolean(next.host));
    gameEl("discard").classList.toggle("hidden", Boolean(legacy.unreadable));
  }
  if (next.folderError) gameMessage(next.folderError, true);
}

async function loadGameInstance() {
  clearGameFields();
  const instance = gameEl("instance").value;
  if (!instance) return;
  try {
    showGameState(await window.ys.gameState(instance));
  } catch (error) {
    gameMessage(errorText(error), true);
  }
}

async function showPublishTarget(game) {
  if (publishWorking || gameWorking) return;
  document.getElementById("publish-site-panel").classList.toggle("hidden", game);
  gameEl("panel").classList.toggle("hidden", !game);
  document.getElementById("target-site").className = `${game ? "secondary" : "primary"} small`;
  document.getElementById("target-game").className = `${game ? "primary" : "secondary"} small`;
  if (!game) {
    clearPublishPreview();
    publishMessage("");
    showPublishFolder();
    return;
  }
  clearGameFields();
  gameMessage("Connexion au site...");
  try {
    const { instances } = await window.ys.publishState();
    const select = gameEl("instance");
    const previous = select.value;
    select.innerHTML = instances.map((name) => `<option>${escapeHtml(name)}</option>`).join("");
    if (instances.includes(previous)) select.value = previous;
    await loadGameInstance();
  } catch (error) {
    gameEl("instance").innerHTML = "";
    gameMessage(`Impossible de charger les instances : ${errorText(error)}`, true);
  }
}

function showGamePreview(diff) {
  clearGamePreview();
  const rows = (list, label, css) => list.map((file) => `<li class="${css}"><b>${label}</b> ${escapeHtml(file.path)}${file.reason ? ` <small>${escapeHtml(file.reason)}</small>` : ""}</li>`).join("");
  gameEl("list").innerHTML = rows(diff.add, "Ajout", "is-add") + rows(diff.modify, "Remplacé", "is-modify")
    + rows(diff.remove, "En trop sur le serveur", "is-remove") + rows(diff.unverified, "Identique ?", "is-skip") + rows(diff.skipped, "Refusé", "is-skip");
  gameEl("resend-box").classList.toggle("hidden", !diff.unverified.length);
  gameEl("resend-label").textContent = `Renvoyer aussi les ${diff.unverified.length} fichier(s) de même taille (contenu non vérifié)`;
  gameEl("removals-box").classList.toggle("hidden", !diff.remove.length);
  gameEl("removals-label").textContent = `Supprimer les ${diff.remove.length} jar(s) absents de mon dossier (seconde confirmation)`;
  gameEl("send").classList.toggle("hidden", !(diff.add.length + diff.modify.length + diff.remove.length + diff.unverified.length));
  return `${diff.add.length} ajout(s), ${diff.modify.length} remplacement(s), ${diff.remove.length} en trop, ${diff.unverified.length} non vérifié(s), ${diff.same} identique(s).`;
}

async function runGame(task) {
  if (gameWorking || publishWorking || !gameEl("instance").value) return;
  gameWorking = true;
  const controls = ["instance", "analyze", "send", "choose", "forget", "adopt", "discard"].map(gameEl);
  controls.forEach((control) => { control.disabled = true; });
  try {
    await task(gameEl("instance").value);
  } catch (error) {
    gameMessage(errorText(error), true);
  } finally {
    gameWorking = false;
    controls.forEach((control) => { control.disabled = false; });
    gameEl("progress").classList.add("hidden");
  }
}

const analyzeGame = () => runGame(async (instance) => {
  clearGamePreview();
  gameMessage(`Connexion au serveur de « ${instance} »...`);
  const folders = [...gameEl("folders").querySelectorAll("input:checked")].map((input) => input.value);
  const input = { instance, folders, host: gameEl("host").value, port: gameEl("port").value, user: gameEl("user").value, password: gameEl("password").value, remember: gameEl("remember").checked };
  const diff = await window.ys.gameAnalyze(input);
  gameEl("password").value = "";
  gameEl("password").placeholder = "Mot de passe déjà saisi";
  gameMessage(`${instance} : ${diff.encrypted ? "connexion chiffrée." : "connexion NON chiffrée."} ${showGamePreview(diff)}`);
});

const sendGame = () => runGame(async (instance) => {
  const result = await window.ys.gameSend({ instance, removals: gameEl("removals").checked, resend: gameEl("resend").checked });
  if (result.canceled) return gameMessage("Envoi annulé.");
  if (result.changed) return gameMessage(`Les fichiers ont changé depuis l'aperçu : vérifie la nouvelle liste puis renvoie. ${showGamePreview(result.changed)}`, true);
  clearGamePreview();
  const leftovers = result.leftovers?.length ? ` Anciennes copies à effacer à la main : ${result.leftovers.join(", ")}.` : "";
  gameMessage(`${instance} : ${result.sent} fichier(s) envoyé(s), ${result.removed} supprimé(s). Pense à redémarrer le serveur.${leftovers}`);
});

function setupGameServer() {
  gameEl("panel").querySelectorAll("#game-host, #game-port, #game-user").forEach((input) => input.addEventListener("change", clearGamePreview));
  gameEl("folders").addEventListener("change", clearGamePreview);
  gameEl("instance").addEventListener("change", loadGameInstance);
  document.getElementById("target-site").addEventListener("click", () => showPublishTarget(false));
  document.getElementById("target-game").addEventListener("click", () => showPublishTarget(true));
  gameEl("remember").addEventListener("change", () => {
    if (!gameEl("remember").checked) window.ys.gameUnremember(gameEl("instance").value).catch((error) => gameMessage(errorText(error), true));
  });
  gameEl("analyze").addEventListener("click", analyzeGame);
  gameEl("send").addEventListener("click", sendGame);
  gameEl("forget").addEventListener("click", () => runGame(async (instance) => {
    const next = await window.ys.gameForget(instance);
    clearGameFields();
    showGameState(next);
    gameMessage(`Identifiants de « ${instance} » oubliés.`);
  }));
  for (const [id, call, done] of [["adopt", "gameAdopt", "Connexion rattachée."], ["discard", "gameDiscard", "Ancienne connexion effacée."]]) {
    gameEl(id).addEventListener("click", () => runGame(async (instance) => {
      const next = await window.ys[call](instance);
      clearGameFields();
      showGameState(next);
      gameMessage(done);
    }));
  }
  gameEl("choose").addEventListener("click", () => runGame(async (instance) => {
    const next = await window.ys.gameChoose(instance);
    if (!next) return;
    clearGameFields();
    showGameState(next);
  }));
}

function renderAdminAccess() {
  const isAdmin = isAdminAccount();
  document.querySelectorAll("[data-admin-nav]").forEach((button) => {
    button.classList.toggle("hidden", !isAdmin);
  });

  const open = ["admin-view", "publish-view"].some((id) => !document.getElementById(id).classList.contains("hidden"));
  if (!isAdmin && open) {
    document.querySelector('[data-view="home"]')?.click();
  }
}

function renderAdminRequests() {
  renderAdminAccess();
  els.adminRequestsList.innerHTML = "";

  if (!isAdminAccount()) {
    els.adminRequestsList.innerHTML = `<div class="empty-card">Reserve aux admins.</div>`;
    return;
  }

  if (!state.adminWhitelistRequests.length) {
    els.adminRequestsList.innerHTML = `<div class="empty-card">Aucune demande en attente.</div>`;
    return;
  }

  for (const request of state.adminWhitelistRequests) {
    const playerName = request.player_name || request.username || "Joueur";
    const serverName = request.server_name || "Instance";
    const skinUrl = skinUrlForName(playerName);
    const card = document.createElement("article");
    card.className = "admin-request-card";
    card.innerHTML = `
      <div class="admin-request-player">
        ${skinHeadHtml(skinUrl, playerName, "lg")}
        <div>
          <strong>${escapeHtml(playerName)}</strong>
          <p>${escapeHtml(playerName)} veut rejoindre l'instance ${escapeHtml(serverName)}</p>
        </div>
      </div>
      <div class="admin-request-actions">
        <button class="icon-action accept" title="Accepter" data-admin-request="${Number(request.id)}" data-admin-accept="true">&#10003;</button>
        <button class="icon-action reject" title="Refuser" data-admin-request="${Number(request.id)}" data-admin-accept="false">&#10005;</button>
      </div>
    `;
    els.adminRequestsList.appendChild(card);
  }
}

/* Les nouvelles de l'instance choisie (si le joueur peut la voir), puis les globales a part. */
const newsShown = new Map(); // liste -> ce qui y est affiche : un texte deplie reste deplie
const newsLists = () => [els.newsList, document.getElementById("instance-news-list")];

/* Ne reconstruit la liste que si son contenu change. */
function fillNews(list, key, items) {
  const signature = JSON.stringify([key, items]);
  if (newsShown.get(list) === signature) return;
  newsShown.set(list, signature);
  list.innerHTML = "";
  list.scrollTop = 0;
  for (const item of items) list.appendChild(newsBlock(item));
}

/*
 * Deux blocs separes : les nouvelles globales a droite, celles de l'instance choisie (si le joueur peut la voir)
 * sous les mods optionnels. Le bloc de l'instance est cache s'il est vide ; celui de droite reste en place.
 */
function renderNews() {
  const instance = selectedInstance();
  const own = instance && canSeeInstance(instance) && Object.prototype.hasOwnProperty.call(state.instanceNews, instance.name)
    ? window.ysNews.sortNews(state.instanceNews[instance.name]) : [];
  const global = window.ysNews.sortNews(state.news, { appended: true });
  document.getElementById("instance-news").classList.toggle("hidden", !own.length);
  document.getElementById("instance-news-title").textContent = own.length ? `📰 Nouvelles de ${instance.name}` : "";
  fillNews(els.newsList, null, global);
  if (!global.length) els.newsList.innerHTML = `<p class="message">Pas de nouvelle pour le moment.</p>`;
  fillNews(document.getElementById("instance-news-list"), instance?.name || null, own);
  // « Lire la suite » seulement pour les textes plus hauts que leur place.
  requestAnimationFrame(measureNews);
}

function newsBlock(item) {
  const pinned = window.ysNews.isPinned(item);
  const block = document.createElement("article");
  block.className = `news-item${pinned ? " is-pinned" : ""}`;
  const meta = [window.ysNews.frenchDate(item), item.author].filter(Boolean).map(String).join(" · ");
  block.innerHTML = `
    ${pinned ? `<span class="news-pin">📌 Épinglé</span>` : ""}
    <div class="news-head"><strong>${escapeHtml(item.title || "Nouvelle")}</strong><small>${escapeHtml(meta)}</small></div>
    <div class="news-content is-folded">${window.ysNews.cleanHtml(item.content)}</div>
    <button type="button" class="link-button news-more hidden">Lire la suite</button>
  `;
  return block;
}

function measureNews() {
  for (const content of document.querySelectorAll(".news-list .news-content.is-folded")) {
    const more = content.scrollHeight > content.clientHeight + 4;
    content.classList.toggle("has-more", more);
    content.nextElementSibling.classList.toggle("hidden", !more);
  }
}

function setupNews() {
  for (const list of newsLists()) {
    list.addEventListener("click", (event) => {
      const link = event.target.closest("a");
      if (link) {
        event.preventDefault(); // jamais dans la fenetre du launcher
        const href = link.getAttribute("href") || "";
        if (/^https?:\/\//i.test(href)) window.ys.openExternal(href);
        return;
      }
      const more = event.target.closest(".news-more");
      if (more) more.textContent = more.previousElementSibling.classList.toggle("is-folded") ? "Lire la suite" : "Réduire";
    });
    list.addEventListener("auxclick", (event) => {
      if (event.target.closest("a")) event.preventDefault();
    });
    // L'accueil peut etre masque au premier rendu : on remesure quand il s'affiche.
    new ResizeObserver(measureNews).observe(list);
  }
}

let settingsDirty = false;

function collectSettings() {
  const memoryLimit = memoryLimitGb();
  const memoryMin = clampMemoryValue(document.getElementById("memory-min").value, 2);
  const memoryMax = Math.min(memoryLimit, Math.max(memoryMin, clampMemoryValue(document.getElementById("memory-max").value, 4)));
  return {
    memoryMin,
    memoryMax,
    width: Number(document.getElementById("screen-width").value),
    height: Number(document.getElementById("screen-height").value),
    downloadMulti: Number(document.getElementById("download-multi").value),
    closeMode: document.getElementById("close-mode").value,
    javaPath: document.getElementById("java-path").value.trim() || null,
    discordRpc: document.getElementById("discord-rpc").checked,
    jvmArgs: document.getElementById("jvm-args").value
  };
}

async function saveSettingsForm(silent = false) {
  try {
    state.settings = await window.ys.saveSettings(collectSettings());
    settingsDirty = false;
    if (!silent) renderSettings();
    setMessage(els.settingsMessage, "Parametres enregistres.");
  } catch (error) {
    setMessage(els.settingsMessage, errorText(error), true);
  }
}

function renderSettings() {
  const memoryLimit = memoryLimitGb();
  const memoryMinInput = document.getElementById("memory-min");
  const memoryMaxInput = document.getElementById("memory-max");
  const memoryMin = clampMemoryValue(state.settings.memoryMin ?? 2, 2);
  const memoryMax = Math.min(memoryLimit, Math.max(memoryMin, clampMemoryValue(state.settings.memoryMax ?? 4, 4)));
  memoryMinInput.max = memoryLimit;
  memoryMaxInput.max = memoryLimit;
  memoryMaxInput.min = memoryMin;
  memoryMinInput.value = memoryMin;
  memoryMaxInput.value = memoryMax;
  document.getElementById("screen-width").value = state.settings.width ?? 854;
  document.getElementById("screen-height").value = state.settings.height ?? 480;
  document.getElementById("download-multi").value = state.settings.downloadMulti ?? 5;
  document.getElementById("close-mode").value = state.settings.closeMode ?? "minimize";
  document.getElementById("java-path").value = state.settings.javaPath ?? "";
  document.getElementById("discord-rpc").checked = state.settings.discordRpc !== false;
  if (state.discordAvailable === false) {
    document.getElementById("discord-rpc").disabled = true;
    document.getElementById("discord-rpc-note").textContent = "Indisponible";
  }
  document.getElementById("jvm-args").value = Array.isArray(state.settings.jvmArgs)
    ? state.settings.jvmArgs.join("\n")
    : state.settings.jvmArgs ?? "";
}

function renderAccounts() {
  els.accountsList.innerHTML = "";
  for (const account of state.accounts) {
    const row = document.createElement("div");
    const active = account.ID === selectedAccount()?.ID;
    row.className = `account-row${active ? " is-active" : ""}`;
    row.innerHTML = `
      <div class="account-main">
        ${skinHeadHtml(skinUrlFor(account), account.name)}
        <div>
          <strong>${escapeHtml(account.name)}</strong>
          <div class="message">${active ? "Compte utilise" : escapeHtml(account.email || "Compte La Papeterie")}</div>
        </div>
      </div>
      <div class="row-actions">
        ${active ? "" : `<button class="primary small" data-account-select="${account.ID}">Utiliser</button>`}
        <button class="secondary small" data-account-delete="${account.ID}">Supprimer</button>
      </div>
    `;
    els.accountsList.appendChild(row);
  }
}

async function renderSkinPreview() {
  const requestId = ++skinRenderRequest;
  const account = selectedAccount();

  if (skinViewerInstance?.dispose) {
    skinViewerInstance.dispose();
    skinViewerInstance = null;
  }

  els.skinViewer.innerHTML = "";
  setMessage(els.skinMessage, "");

  if (!account) {
    els.skinAccountName.textContent = "Aucun compte";
    els.skinFilename.textContent = "Connecte un compte pour afficher son skin.";
    els.skinViewer.innerHTML = `<div class="skin-empty">Aucun skin</div>`;
    return;
  }

  els.skinAccountName.textContent = account.name;
  els.skinFilename.textContent = `${account.name}.png`;

  if (!window.skinview3d) {
    els.skinViewer.innerHTML = `<div class="skin-empty">Apercu 3D indisponible</div>`;
    setMessage(els.skinMessage, "Le moteur 3D du skin n'a pas pu etre charge.", true);
    return;
  }

  const remoteSkinUrl = skinUrlFor(account);
  const fallbackSkinUrl = "assets/images/skin/steve.png";
  const skinUrl = await imageExists(remoteSkinUrl).then(
    () => remoteSkinUrl,
    () => fallbackSkinUrl
  );

  if (requestId !== skinRenderRequest) return;
  if (skinUrl === fallbackSkinUrl) {
    els.skinFilename.textContent = "Steve.png";
    setMessage(els.skinMessage, "Aucun skin distant trouve pour ce compte.");
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = 260;
    canvas.height = 360;
    skinViewerInstance = new skinview3d.SkinViewer({
      canvas,
      width: 260,
      height: 360,
      skin: skinUrl
    });

    skinViewerInstance.controls.enableRotate = true;
    skinViewerInstance.autoRotate = true;
    skinViewerInstance.autoRotateSpeed = 0.55;

    if (skinViewerInstance.animations && typeof skinViewerInstance.animations.add === "function") {
      skinViewerInstance.animations.add(new skinview3d.WalkingAnimation());
      skinViewerInstance.animations.play();
    } else if (typeof skinview3d.WalkingAnimation === "function") {
      skinViewerInstance.animation = new skinview3d.WalkingAnimation();
    }

    els.skinViewer.appendChild(canvas);
  } catch (error) {
    els.skinViewer.innerHTML = `<div class="skin-empty">Erreur 3D</div>`;
    setMessage(els.skinMessage, errorText(error, "Impossible d'afficher le skin."), true);
  }
}

function imageExists(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = resolve;
    img.onerror = reject;
    img.src = url;
  });
}

function renderAll(options = {}) {
  const refreshSkin = options.refreshSkin ?? true;
  const refreshSettings = options.refreshSettings ?? true;

  renderWarnings();
  renderProfile();
  renderAdminAccess();
  renderInstances();
  renderInstanceDirectory();
  renderAdminRequests();
  if (refreshSettings && !settingsDirty) renderSettings();
  renderAccounts();
  renderFriends();
  if (refreshSkin) renderSkinPreview();
  refreshServerStatus();
}

function renderWarnings() {
  const warnings = Array.isArray(state.warnings) ? state.warnings : [];
  els.warningBox.classList.toggle("hidden", !warnings.length);
  els.warningBox.textContent = warnings.join(" | ");
}

function setServerState(stateName, text) {
  els.serverState.classList.remove("is-loading", "is-online", "is-offline");
  if (stateName) els.serverState.classList.add(stateName);
  els.serverStatus.textContent = text;
}

function renderInstanceChips(instance) {
  if (!instance) {
    els.instanceChips.innerHTML = "";
    return;
  }
  const version = instanceVersion(instance);
  const playing = friendsPlayingOn(instance);
  els.instanceChips.innerHTML = [
    version ? `<span class="chip">Minecraft ${escapeHtml(version)}</span>` : "",
    `<span class="chip">${escapeHtml(instanceLoader(instance))}</span>`,
    instance.whitelistActive ? `<span class="chip is-ok">✔ Tu as acces</span>` : `<span class="chip is-ok">🔓 Ouvert a tous</span>`,
    playing.length ? `<span class="chip is-ok">👥 ${playing.length} ami${playing.length > 1 ? "s" : ""} en jeu</span>` : ""
  ].join("");
}

/* ---------- Mods optionnels de l'instance (dossier "mods-optional" sur le site) ---------- */
let optionalModsRequest = 0;
let optionalModsFor = null;

function formatSize(bytes) {
  if (!bytes) return "";
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(bytes / 1024))} Ko`;
}

function renderOptionalMods(mods) {
  const box = document.getElementById("optional-mods");
  const list = document.getElementById("optional-mods-list");
  box.classList.toggle("hidden", !mods.length);
  if (!mods.length) return;
  list.innerHTML = mods.map((mod) => `
    <label class="optional-mod" title="${escapeHtml(mod.file)}">
      <input type="checkbox" data-optional-mod="${escapeHtml(mod.file)}"${mod.enabled ? " checked" : ""}>
      <span class="optional-mod-text">
        <span class="optional-mod-name">${escapeHtml(mod.name)}</span>
        <small>${escapeHtml(formatSize(mod.size))}</small>
      </span>
    </label>`).join("");
  updateOptionalModsHead();
}

/* Compteur, boutons "Tout cocher" / "Tout decocher", et blocage pendant le lancement. */
function updateOptionalModsHead() {
  const inputs = [...document.querySelectorAll("[data-optional-mod]")];
  const checked = inputs.filter((input) => input.checked).length;
  document.getElementById("optional-mods-count").textContent = `${checked}/${inputs.length}`;
  for (const input of inputs) input.disabled = launchInProgress;
  document.getElementById("optional-mods-list").classList.toggle("is-locked", launchInProgress);
  document.getElementById("optional-mods-all").disabled = launchInProgress || checked === inputs.length;
  document.getElementById("optional-mods-none").disabled = launchInProgress || checked === 0;
}

async function setAllOptionalMods(enabled) {
  const instance = selectedInstance();
  if (!instance) return;
  const changed = [...document.querySelectorAll("[data-optional-mod]")].filter((input) => input.checked !== enabled);
  for (const input of changed) input.checked = enabled;
  updateOptionalModsHead();
  await Promise.all(changed.map((input) => window.ys.setOptionalMod(instance.name, input.dataset.optionalMod, enabled)));
}

let optionalModsLoading = false;
let launchInProgress = false;

/* Pendant le lancement (et tant que le jeu tourne), les mods ne peuvent plus etre changes. */
function setLaunchInProgress(running) {
  launchInProgress = running;
  document.getElementById("update-install").disabled = running;
  document.getElementById("update-check").disabled = running;
  updateOptionalModsHead();
}

/* Pendant le chargement : roue de chargement et bouton Jouer bloque (on choisit ses mods avant de lancer). */
function setOptionalModsLoading(loading) {
  optionalModsLoading = loading;
  document.getElementById("optional-mods-loading").classList.toggle("hidden", !loading);
  if (!launchInProgress) els.play.disabled = loading;
}

async function loadOptionalMods(force = false) {
  const instance = selectedInstance();
  if (!instance || !window.ys.listOptionalMods) {
    renderOptionalMods([]);
    return;
  }
  if (!force && optionalModsFor === instance.name) return;
  optionalModsFor = instance.name;
  const requestId = ++optionalModsRequest;
  renderOptionalMods([]);
  setOptionalModsLoading(true);
  try {
    const data = await window.ys.listOptionalMods(instance.name);
    if (requestId === optionalModsRequest) renderOptionalMods(data.mods || []);
  } catch {
    if (requestId === optionalModsRequest) {
      optionalModsFor = null;
      renderOptionalMods([]);
    }
  } finally {
    if (requestId === optionalModsRequest) setOptionalModsLoading(false);
  }
}

async function refreshServerStatus() {
  const requestId = ++serverStatusRequest;
  const instance = selectedInstance();
  renderInstanceChips(instance);
  loadOptionalMods();
  if (!instance?.status) {
    els.serverName.textContent = instance?.name || "Choisis une instance";
    setServerState("", instance ? "Statut non configure" : state.instances.length ? "Aucune instance accessible" : "Aucune instance disponible");
    els.players.textContent = "0";
    return;
  }

  els.serverName.textContent = instance.status.nameServer || instance.name;
  setServerState("is-loading", "Verification du statut...");
  const status = await window.ys.getServerStatus(instance.status).catch(() => ({ online: false }));
  if (requestId !== serverStatusRequest || selectedInstance()?.name !== instance.name) return;
  setServerState(status.online ? "is-online" : "is-offline", status.online ? `En ligne · ${status.ms} ms` : "Hors ligne");
  els.players.textContent = String(status.players || 0);
}

/* ---------- Amis et messages (joueurs Minecraft seulement) ---------- */
const chat = { friendId: null, lastId: 0, timer: null, busy: false };
let searchTimer = null;

function friendRowHtml(friend, options = {}) {
  const name = friend.minecraft || friend.username;
  const activity = friend.activity || "offline";
  const sub = [friend.label || "Hors ligne"];
  if (friend.minecraft && friend.minecraft !== friend.username) sub.push(friend.username);
  const joinable = activity === "playing" && state.instances.find((instance) => friendsPlayingOn(instance).includes(friend) && canSeeInstance(instance) && isInstanceWhitelisted(instance));
  const join = joinable && joinable.name !== state.selectedInstance
    ? `<button class="primary small" data-friend-join="${escapeHtml(joinable.name)}" title="Rejoindre ${escapeHtml(joinable.name)}">Rejoindre</button>`
    : "";
  const unread = Number(friend.unread) || 0;
  const message = `<button class="secondary small" data-chat-open="${Number(friend.id)}" title="Message">💬${unread ? ` <span class="unread-badge">${unread}</span>` : ""}</button>`;
  const open = options.full && Number(friend.id) === chat.friendId ? " is-open" : "";
  return `<li class="is-${escapeHtml(activity)}${open}">
    <span class="friend-head">${skinHeadHtml(friend.skin, name)}<i aria-hidden="true"></i></span>
    <span class="friend-text"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(sub.join(" · "))}</small></span>
    <span class="friend-actions">${join}${message}</span>
  </li>`;
}

function playerRowHtml(player, actions) {
  const name = player.minecraft || player.username;
  const sub = player.minecraft && player.minecraft !== player.username ? player.username : "";
  return `<li>
    <span class="friend-head">${skinHeadHtml(player.skin, name)}</span>
    <span class="friend-text"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(sub)}</small></span>
    <span class="friend-actions">${actions}</span>
  </li>`;
}

function renderFriends() {
  if (!els.friendsList) return;
  const friends = Array.isArray(state.friends) ? state.friends : [];
  const playing = friends.filter((friend) => friend.activity === "playing").length;
  const online = friends.filter((friend) => friend.online).length;
  const pending = friends.reduce((total, friend) => total + (Number(friend.unread) || 0), 0) + (Number(state.friendRequests) || 0);

  els.friendsBadge.textContent = String(pending);
  els.friendsBadge.classList.toggle("hidden", pending === 0);

  if (!state.friendsLoaded) {
    els.friendsSummary.textContent = "Chargement...";
  } else if (state.friendsError && !friends.length) {
    els.friendsSummary.textContent = state.friendsError;
  } else if (!friends.length) {
    els.friendsSummary.textContent = "";
  } else {
    els.friendsSummary.textContent = `${playing ? `${playing} en jeu` : "Personne en jeu"} · ${online} en ligne sur ${friends.length}`;
  }

  const empty = `<li class="friends-empty">Aucun ami pour le moment. <button class="link-button" data-view-link="friends">Ajouter un ami</button></li>`;
  els.friendsList.innerHTML = friends.length
    ? friends.slice(0, 8).map((friend) => friendRowHtml(friend)).join("") + (friends.length > 8 ? `<li><button class="link-button" data-view-link="friends">Voir les ${friends.length} amis</button></li>` : "")
    : state.friendsLoaded ? empty : "";
  els.friendsFullList.innerHTML = friends.length
    ? friends.map((friend) => friendRowHtml(friend, { full: true })).join("")
    : state.friendsLoaded ? `<li class="friends-empty">Aucun ami pour le moment.</li>` : "";
  renderChatHead();
}

function applyFriends(data) {
  const previousRequests = state.friendRequests;
  state.friends = Array.isArray(data?.friends) ? data.friends : [];
  state.friendRequests = Number(data?.requests) || 0;
  state.friendsError = data?.error || null;
  state.friendsLoaded = Boolean(data?.updatedAt) || state.friendsLoaded;
  renderFriends();
  renderInstanceChips(selectedInstance());
  renderInstanceDirectory();
  if (state.friendRequests !== previousRequests && isFriendsViewOpen()) loadFriendRequests();
}

function isFriendsViewOpen() {
  return !document.getElementById("friends-view").classList.contains("hidden");
}

async function social(payload) {
  return window.ys.social(payload);
}

async function loadFriendRequests() {
  const panel = document.getElementById("friend-requests-panel");
  const list = document.getElementById("friend-requests");
  try {
    const data = await social({ action: "requests" });
    const received = (data.received || []).map((player) => playerRowHtml(player,
      `<button class="primary small" data-friend-accept="${Number(player.id)}">Accepter</button><button class="secondary small" data-friend-decline="${Number(player.id)}">Refuser</button>`));
    const sent = (data.sent || []).map((player) => playerRowHtml(player,
      `<span class="chip is-wait">Envoyee</span><button class="secondary small" data-friend-decline="${Number(player.id)}" title="Annuler">✕</button>`));
    list.innerHTML = received.concat(sent).join("");
    panel.classList.toggle("hidden", !received.length && !sent.length);
  } catch {
    panel.classList.add("hidden");
  }
}

async function searchPlayers(query) {
  const results = document.getElementById("friend-search-results");
  const message = document.getElementById("friend-search-message");
  setMessage(message, "");
  if (query.trim().length < 2) {
    results.innerHTML = "";
    return;
  }
  try {
    const data = await social({ action: "search", query });
    const players = data.players || [];
    if (!players.length) {
      results.innerHTML = "";
      setMessage(message, "Aucun joueur trouve.");
      return;
    }
    results.innerHTML = players.map((player) => {
      const action = player.state === "friends"
        ? `<span class="chip is-ok">Ami</span>`
        : player.state === "sent"
          ? `<span class="chip is-wait">Envoyee</span>`
          : player.state === "received"
            ? `<button class="primary small" data-friend-accept="${Number(player.id)}">Accepter</button>`
            : `<button class="primary small" data-friend-add="${Number(player.id)}">Ajouter</button>`;
      return playerRowHtml(player, action);
    }).join("");
  } catch (error) {
    results.innerHTML = "";
    setMessage(message, errorText(error), true);
  }
}

async function friendAction(action, userId) {
  const message = document.getElementById("friend-search-message");
  try {
    const data = await social({ action, user_id: userId });
    if (data?.message) setMessage(message, data.message);
    await Promise.all([loadFriendRequests(), window.ys.getFriends(true).then(applyFriends)]);
    const query = document.getElementById("friend-search").value;
    if (query.trim().length >= 2) searchPlayers(query);
  } catch (error) {
    setMessage(message, errorText(error), true);
  }
}

/* ---------- Discussion ---------- */
function chatFriend() {
  return state.friends.find((friend) => Number(friend.id) === chat.friendId) || null;
}

function renderChatHead() {
  const friend = chatFriend();
  if (!friend) return;
  const name = friend.minecraft || friend.username;
  document.getElementById("chat-head-skin").innerHTML = skinHeadHtml(friend.skin, name);
  document.getElementById("chat-name").textContent = name;
  document.getElementById("chat-presence").textContent = friend.label || "";
}

function formatTime(seconds) {
  const date = new Date(Number(seconds) * 1000);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " " + date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function appendMessages(messages) {
  const box = document.getElementById("chat-messages");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  for (const message of messages) {
    if (message.id <= chat.lastId) continue;
    chat.lastId = message.id;
    const bubble = document.createElement("div");
    bubble.className = `chat-bubble${message.mine ? " mine" : ""}`;
    bubble.textContent = message.body;
    const time = document.createElement("small");
    time.textContent = formatTime(message.time);
    bubble.appendChild(time);
    box.appendChild(bubble);
  }
  if (atBottom || messages.some((message) => message.mine)) box.scrollTop = box.scrollHeight;
}

async function pollChat() {
  if (!chat.friendId || chat.busy || document.visibilityState !== "visible") return;
  chat.busy = true;
  const friendId = chat.friendId;
  try {
    const data = await social({ action: "thread", user_id: friendId, after_id: chat.lastId });
    if (friendId === chat.friendId) appendMessages(data.messages || []);
  } catch (error) {
    if (friendId === chat.friendId) setMessage(document.getElementById("chat-message"), errorText(error), true);
  } finally {
    chat.busy = false;
  }
}

function openChat(friendId) {
  chat.friendId = Number(friendId);
  chat.lastId = 0;
  document.getElementById("chat-messages").innerHTML = "";
  setMessage(document.getElementById("chat-message"), "");
  document.getElementById("chat-empty").classList.add("hidden");
  document.getElementById("chat-box").classList.remove("hidden");
  if (!isFriendsViewOpen()) document.querySelector('.nav[data-view="friends"]')?.click();
  const friend = chatFriend();
  if (friend) friend.unread = 0;
  renderFriends();
  pollChat().then(() => {
    const box = document.getElementById("chat-messages");
    box.scrollTop = box.scrollHeight;
  });
  if (chat.timer) clearInterval(chat.timer);
  chat.timer = setInterval(() => {
    if (isFriendsViewOpen()) pollChat();
  }, 4000);
  document.getElementById("chat-input").focus();
}

async function sendChatMessage(event) {
  event.preventDefault();
  const input = document.getElementById("chat-input");
  const body = input.value.trim();
  if (!body || !chat.friendId) return;
  input.value = "";
  const friendId = chat.friendId;
  try {
    while (chat.busy) await new Promise((resolve) => setTimeout(resolve, 100));
    chat.busy = true;
    const data = await social({ action: "send", user_id: friendId, body, after_id: chat.lastId });
    if (friendId === chat.friendId) appendMessages(data.messages || []);
    setMessage(document.getElementById("chat-message"), "");
  } catch (error) {
    input.value = body;
    setMessage(document.getElementById("chat-message"), errorText(error), true);
  } finally {
    chat.busy = false;
  }
}

/* Ecran de connexion ouvert avec "Changer de compte" : l'actualisation automatique ne le ferme plus. */
let switchingAccount = false;

function applyState(next, options = {}) {
  Object.assign(state, next);
  if (!state.selectedAccountId && state.accounts[0]) state.selectedAccountId = state.accounts[0].ID;
  showMode(state.accounts.length && !switchingAccount ? "launcher" : "login");
  renderAll(options);
}

/* Bouton « Vérifier les mises à jour » (et F5) : s'il y en a une, elle se telecharge puis « Cliquer ici pour installer » apparait. */
async function checkLauncherUpdate() {
  const installButton = document.getElementById("update-install");
  const checkButton = document.getElementById("update-check");
  if (!installButton.classList.contains("hidden")) return;
  checkButton.disabled = true;
  els.updateStatus.textContent = "Recherche de mise à jour…";
  const found = await window.ys.checkUpdate?.().catch(() => null);
  checkButton.disabled = false;
  if (found?.ready) return; // l'evenement « ready » a deja affiche le bouton
  if (!found || found.error) els.updateStatus.textContent = "Impossible de vérifier (connexion ?). Réessaie plus tard.";
  else if (found.version && found.version !== found.current) els.updateStatus.textContent = `Mise à jour ${found.version} en cours de téléchargement…`;
  else els.updateStatus.textContent = "Launcher à jour.";
}

async function refreshLauncherState(options = {}) {
  if (refreshInProgress || switchingAccount) return;

  const silent = options.silent ?? false;
  const previousInstance = state.selectedInstance;
  refreshInProgress = true;

  if (!silent) {
    els.updateStatus.textContent = "Actualisation du launcher...";
  }

  try {
    const next = await window.ys.getState();
    applyState(next, {
      refreshSkin: options.refreshSkin ?? false,
      refreshSettings: options.refreshSettings ?? false
    });

    if (state.selectedInstance && state.selectedInstance !== previousInstance) {
      await window.ys.selectInstance(state.selectedInstance);
    }

    if (!silent) await checkLauncherUpdate();
  } catch (error) {
    if (!silent) {
      els.updateStatus.textContent = errorText(error);
    }
  } finally {
    refreshInProgress = false;
  }
}

function startAutoRefresh() {
  setInterval(() => {
    if (document.visibilityState === "visible") {
      refreshLauncherState({ silent: true });
    }
  }, AUTO_REFRESH_INTERVAL_MS);

  window.addEventListener("focus", () => {
    refreshLauncherState({ silent: true });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshLauncherState({ silent: true });
    }
  });
}

async function boot() {
  bindEvents();
  window.ys.onLaunchEvent(handleLaunchEvent);
  window.ys.onUpdateEvent(handleUpdateEvent);
  window.ys.onFriendsUpdate?.(applyFriends);
  window.ys.getLatestUpdateEvent?.().then((event) => {
    if (event) handleUpdateEvent(event);
  }).catch(() => {});
  try {
    const initial = await window.ys.appReady();
    applyState(initial);
    startAutoRefresh();
    window.ys.getFriends?.().then(applyFriends).catch(() => {});
  } catch (error) {
    showMode("login");
    setMessage(els.authMessage, errorText(error), true);
  }
}

function bindEvents() {
  document.getElementById("minimize").addEventListener("click", () => window.ys.minimize());
  document.getElementById("maximize").addEventListener("click", () => window.ys.maximize());
  document.getElementById("close").addEventListener("click", () => window.ys.close());

  document.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (event.key === "F5" || (event.ctrlKey && key === "r")) {
      event.preventDefault();
      refreshLauncherState({ silent: false, refreshSkin: true, refreshSettings: true });
    }
  });

  document.querySelectorAll("[data-auth-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll("[data-auth-tab]").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      const tab = button.dataset.authTab;
      els.loginForm.classList.toggle("hidden", tab !== "login");
      els.registerForm.classList.toggle("hidden", tab !== "register");
      setMessage(els.authMessage, "");
    });
  });

  els.loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setMessage(els.authMessage, "Connexion...");
    try {
      const result = await window.ys.login({
        email: document.getElementById("login-email").value,
        password: document.getElementById("login-password").value
      });
      switchingAccount = false;
      state.accounts = result.accounts;
      state.selectedAccountId = result.account.ID;
      const next = await window.ys.getState();
      applyState(next);
    } catch (error) {
      setMessage(els.authMessage, errorText(error), true);
    }
  });

  els.registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setMessage(els.authMessage, "Creation du compte...");
    try {
      await window.ys.register({
        username: document.getElementById("register-username").value,
        email: document.getElementById("register-email").value,
        password: document.getElementById("register-password").value
      });
      setMessage(els.authMessage, "Compte cree. Tu peux te connecter.");
    } catch (error) {
      setMessage(els.authMessage, errorText(error), true);
    }
  });

  document.getElementById("logout").addEventListener("click", () => {
    switchingAccount = true;
    els.backToLauncher.classList.toggle("hidden", !state.accounts.length);
    setMessage(els.authMessage, "");
    showMode("login");
  });
  els.backToLauncher.addEventListener("click", () => {
    switchingAccount = false;
    showMode(state.accounts.length ? "launcher" : "login");
    refreshLauncherState({ silent: true });
  });

  setupPublish();
  setupNews();

  document.querySelectorAll(".nav").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".nav").forEach((item) => item.classList.remove("active"));
      document.querySelectorAll(".content-view").forEach((item) => item.classList.add("hidden"));
      button.classList.add("active");
      document.getElementById(`${button.dataset.view}-view`).classList.remove("hidden");
      if (button.dataset.view === "publish") openPublish();
      if (button.dataset.view === "friends") {
        window.ys.getFriends?.(true).then(applyFriends).catch(() => {});
        loadFriendRequests();
      }
    });
  });

  // Liens vers le site, boutons "Rejoindre" un ami et liens internes.
  document.addEventListener("click", async (event) => {
    const external = event.target.closest("[data-external]");
    if (external) {
      event.preventDefault();
      window.ys.openExternal(siteUrl(external.dataset.external));
      return;
    }
    const viewLink = event.target.closest("[data-view-link]");
    if (viewLink) {
      document.querySelector(`.nav[data-view="${viewLink.dataset.viewLink}"]`)?.click();
      return;
    }
    const chatOpen = event.target.closest("[data-chat-open]");
    if (chatOpen) {
      openChat(chatOpen.dataset.chatOpen);
      return;
    }
    for (const [attr, action] of [["friendAdd", "add"], ["friendAccept", "accept"], ["friendDecline", "decline"]]) {
      const button = event.target.closest(`[data-${attr.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`);
      if (button) {
        button.disabled = true;
        friendAction(action, Number(button.dataset[attr]));
        return;
      }
    }
    const join = event.target.closest("[data-friend-join]");
    if (join) {
      state.selectedInstance = join.dataset.friendJoin;
      await window.ys.selectInstance(state.selectedInstance);
      renderInstances();
      renderInstanceDirectory();
      renderFriends();
      refreshServerStatus();
      document.querySelector('.nav[data-view="home"]')?.click();
    }
  });

  document.getElementById("friend-search").addEventListener("input", (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => searchPlayers(event.target.value), 350);
  });
  document.getElementById("chat-form").addEventListener("submit", sendChatMessage);

  document.getElementById("crash-open").addEventListener("click", () => lastCrash && window.ys.openCrashReport(lastCrash.file));
  document.getElementById("crash-folder").addEventListener("click", () => window.ys.openCrashFolder());
  document.getElementById("console-copy").addEventListener("click", () => {
    navigator.clipboard?.writeText(els.launchLog.textContent).catch(() => {});
  });
  window.ys.onGameCrash?.(showCrash);

  document.getElementById("jvm-args-reset").addEventListener("click", (event) => {
    event.preventDefault();
    document.getElementById("jvm-args").value = (state.defaultJvmArgs || []).join("\n");
    saveSettingsForm(true);
  });

  document.getElementById("optional-mods-list").addEventListener("change", async (event) => {
    const input = event.target.closest("[data-optional-mod]");
    const instance = selectedInstance();
    if (!input || !instance) return;
    await window.ys.setOptionalMod(instance.name, input.dataset.optionalMod, input.checked);
    updateOptionalModsHead();
  });
  document.getElementById("update-check").addEventListener("click", checkLauncherUpdate);
  document.getElementById("update-install").addEventListener("click", async () => {
    if (await window.ys.installUpdate()) {
      // Le launcher va se fermer : on garde un ecran visible jusqu'a la fenetre d'installation.
      showMode("loading");
      showStartupUpdate("Mise à jour du launcher", "Installation de la mise à jour…", UPDATE_RESTART_TEXT, 100);
    } else {
      els.updateStatus.textContent = "Ferme Minecraft avant d'installer la mise à jour.";
    }
  });
  document.getElementById("optional-mods-all").addEventListener("click", () => setAllOptionalMods(true));
  document.getElementById("optional-mods-none").addEventListener("click", () => setAllOptionalMods(false));

  els.instanceSelect.addEventListener("change", async () => {
    state.selectedInstance = els.instanceSelect.value;
    await window.ys.selectInstance(state.selectedInstance);
    renderInstanceDirectory();
    renderFriends();
    renderNews();
    applyInstanceBackground();
    refreshServerStatus();
  });

  els.instancesList.addEventListener("click", async (event) => {
    const selectName = event.target.dataset.instanceSelect;
    const requestName = event.target.dataset.instanceRequest;

    if (selectName) {
      state.selectedInstance = selectName;
      await window.ys.selectInstance(selectName);
      renderInstances();
      renderInstanceDirectory();
      applyInstanceBackground();
      refreshServerStatus();
      setMessage(els.instancesMessage, `${selectName} est selectionnee.`);
      return;
    }

    if (requestName) {
      event.target.disabled = true;
      setMessage(els.instancesMessage, "Envoi de la demande...");
      try {
        const result = await window.ys.requestWhitelist(requestName);
        if (result?.status === "pending" && !state.whitelistRequests.includes(requestName)) {
          state.whitelistRequests.push(requestName);
        }
        renderInstanceDirectory();
        setMessage(els.instancesMessage, result?.message || "Demande envoyee.");
        refreshLauncherState({ silent: true, refreshSkin: false, refreshSettings: false });
      } catch (error) {
        event.target.disabled = false;
        setMessage(els.instancesMessage, errorText(error), true);
      }
    }
  });

  els.adminRequestsList.addEventListener("click", async (event) => {
    const requestId = event.target.dataset.adminRequest;
    if (!requestId) return;

    const accept = event.target.dataset.adminAccept === "true";
    event.target.disabled = true;
    setMessage(els.adminMessage, accept ? "Acceptation en cours..." : "Refus en cours...");

    try {
      const result = await window.ys.resolveWhitelistRequest({ requestId: Number(requestId), accept });
      state.adminWhitelistRequests = state.adminWhitelistRequests.filter((request) => Number(request.id) !== Number(requestId));
      renderAdminRequests();
      setMessage(els.adminMessage, result?.message || "Demande traitee.");
      refreshLauncherState({ silent: true, refreshSkin: false, refreshSettings: false });
    } catch (error) {
      event.target.disabled = false;
      setMessage(els.adminMessage, errorText(error), true);
    }
  });

  els.play.addEventListener("click", async () => {
    if (!state.selectedInstance) {
      handleLaunchEvent({ type: "error", message: "Aucune instance accessible." });
      return;
    }

    els.play.disabled = true;
    setLaunchInProgress(true);
    els.launchLog.textContent = "";
    showCrash(null);
    if (settingsDirty) await saveSettingsForm(true);
    els.launchState.classList.remove("hidden");
    els.launchLog.textContent = "";
    els.launchMessage.textContent = "Preparation...";
    els.launchProgress.removeAttribute("value");
    try {
      await window.ys.selectInstance(state.selectedInstance);
      await window.ys.launch();
    } catch (error) {
      handleLaunchEvent({ type: "error", message: errorText(error) });
    }
  });

  document.getElementById("memory-min").addEventListener("change", () => {
    const memoryMinInput = document.getElementById("memory-min");
    const memoryMaxInput = document.getElementById("memory-max");
    const memoryMin = clampMemoryValue(memoryMinInput.value, 2);
    const memoryMax = Math.min(memoryLimitGb(), Math.max(memoryMin, clampMemoryValue(memoryMaxInput.value, 4)));
    memoryMinInput.value = memoryMin;
    memoryMaxInput.min = memoryMin;
    memoryMaxInput.value = memoryMax;
  });

  document.getElementById("memory-max").addEventListener("change", () => {
    const memoryMin = clampMemoryValue(document.getElementById("memory-min").value, 2);
    const memoryMaxInput = document.getElementById("memory-max");
    memoryMaxInput.value = Math.min(memoryLimitGb(), Math.max(memoryMin, clampMemoryValue(memoryMaxInput.value, 4)));
  });

  document.getElementById("save-settings").addEventListener("click", () => saveSettingsForm());
  // Enregistrement automatique : chaque changement est pris en compte, meme sans cliquer sur Enregistrer.
  document.getElementById("settings-view").addEventListener("input", () => {
    settingsDirty = true;
  });
  document.getElementById("settings-view").addEventListener("change", (event) => {
    if (event.target.matches("input, select, textarea")) saveSettingsForm(true);
  });

  els.accountsList.addEventListener("click", async (event) => {
    const select = event.target.dataset.accountSelect;
    const remove = event.target.dataset.accountDelete;
    if (select) {
      const result = await window.ys.selectAccount(Number(select));
      state.selectedAccountId = result.selectedAccountId;
      renderAll();
    }
    if (remove) {
      const result = await window.ys.deleteAccount(Number(remove));
      state.accounts = result.accounts;
      state.selectedAccountId = result.selectedAccountId;
      showMode(state.accounts.length ? "launcher" : "login");
      renderAll();
    }
  });

  document.getElementById("upload-skin").addEventListener("click", async () => {
    setMessage(els.skinMessage, "Selection du fichier...");
    try {
      const uploadResult = await window.ys.uploadSkin();
      if (uploadResult?.canceled) {
        setMessage(els.skinMessage, "Changement de skin annule.");
        return;
      }
      const next = await window.ys.getState();
      applyState(next);
      setMessage(els.skinMessage, "Skin mis a jour.");
    } catch (error) {
      setMessage(els.skinMessage, errorText(error), true);
    }
  });
}

let lastCrash = null;
const MAX_CONSOLE_LINES = 1500;

function appendConsole(text) {
  const box = els.launchLog;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const lines = `${box.textContent ? `${box.textContent}\n` : ""}${text}`.split("\n");
  box.textContent = lines.slice(-MAX_CONSOLE_LINES).join("\n");
  if (atBottom) box.scrollTop = box.scrollHeight;
}

function showCrash(crash) {
  lastCrash = crash;
  document.getElementById("crash-summary").textContent = crash?.summary || "";
  document.getElementById("crash-box").classList.toggle("hidden", !crash);
  if (crash) {
    els.launchState.classList.remove("hidden");
    document.querySelector('.nav[data-view="home"]')?.click();
  }
}

function handleLaunchEvent(event) {
  els.launchState.classList.remove("hidden");
  if (event.type !== "log") els.launchMessage.textContent = event.message || "Lancement...";

  if (event.type === "progress" || event.type === "check") {
    els.launchProgress.max = event.size || 1;
    els.launchProgress.value = event.progress || 0;
  } else if (event.indeterminate) {
    els.launchProgress.removeAttribute("value");
  }

  if (event.line) appendConsole(event.line);

  if (event.type === "error" || event.type === "close") {
    setLaunchInProgress(false);
    els.play.disabled = optionalModsLoading;
    els.launchProgress.value = 0;
  }
}

/* 18,3 Mo : tailles de la mise a jour. */
function megabytes(bytes) {
  return (Number(bytes || 0) / 1048576).toFixed(1).replace(".", ",");
}

function showStartupUpdate(title, status, detail, percent) {
  document.getElementById("startup-title").textContent = title;
  els.startupStatus.textContent = status;
  els.startupProgressText.textContent = detail;
  els.startupProgress.classList.remove("hidden");
  if (percent == null) els.startupProgress.removeAttribute("value");
  else {
    els.startupProgress.max = 100;
    els.startupProgress.value = percent;
  }
}

const UPDATE_RESTART_TEXT = "Une petite fenêtre d'installation va s'ouvrir, puis le launcher redémarrera tout seul.";

function handleUpdateEvent(event) {
  const message = event.message || "";
  els.updateStatus.textContent = message;
  if (event.type === "ready") {
    document.getElementById("update-install").classList.remove("hidden");
    document.getElementById("update-check").classList.add("hidden");
  }

  if (event.type === "progress") {
    const progress = event.progress || {};
    const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0));
    const detail = `${Math.round(percent)} % · ${megabytes(progress.transferred)} / ${megabytes(progress.total)} Mo · ${megabytes(progress.bytesPerSecond)} Mo/s`;
    els.updateStatus.textContent = `Mise à jour : ${Math.round(percent)} %`;
    showStartupUpdate("Mise à jour du launcher", "Téléchargement de la mise à jour…", detail, percent);
    return;
  }

  if (event.type === "available") {
    showStartupUpdate("Mise à jour du launcher", message, "Préparation du téléchargement…", null);
    return;
  }

  if (event.type === "downloaded") {
    showStartupUpdate("Mise à jour du launcher", "Installation de la mise à jour…", UPDATE_RESTART_TEXT, 100);
    return;
  }

  els.startupStatus.textContent = message;
  if (event.type === "none" || event.type === "error") {
    els.startupProgress.classList.add("hidden");
    els.startupProgressText.textContent = "";
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

boot();
