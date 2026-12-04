/*
 * Sur GitHub Actions : met la version de package.json a celle du tag publie (v1.0.21 -> 1.0.21),
 * pour que les fichiers de la release portent toujours le bon numero, meme si package.json a ete oublie.
 * En local, ne fait rien.
 */
const fs = require("fs");
const path = require("path");

function releaseTag() {
  if (!process.env.GITHUB_ACTIONS) return "";
  if (process.env.GITHUB_REF_TYPE === "tag") return process.env.GITHUB_REF_NAME || "";
  try {
    const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
    return event?.inputs?.tag_name || "";
  } catch {
    return "";
  }
}

const version = releaseTag().trim().replace(/^v/i, "");
if (!/^\d+\.\d+\.\d+([-+].+)?$/.test(version)) {
  console.log("sync-version : pas de tag de release, version inchangee.");
  process.exit(0);
}

const file = path.join(__dirname, "..", "package.json");
const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
if (pkg.version !== version) {
  console.log(`sync-version : ${pkg.version} -> ${version}`);
  pkg.version = version;
  fs.writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
} else {
  console.log(`sync-version : version ${version} deja correcte.`);
}
