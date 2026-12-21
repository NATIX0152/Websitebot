/*
 * Ajoute le panneau web à un index.js du bot (par exemple une nouvelle version).
 *
 *   node outils/ajouter-panel.js chemin/vers/index.js            → modifie le fichier
 *   node outils/ajouter-panel.js chemin/vers/index.js --sans-token → et vide le token
 *
 * Le script ne fait rien si le panneau est déjà branché.
 */
const fs = require("fs");

const file = process.argv[2];
if (!file) {
  console.error("Usage : node outils/ajouter-panel.js chemin/vers/index.js [--sans-token]");
  process.exit(1);
}
let code = fs.readFileSync(file, "utf8");
const MARK = "// ==== Panneau web ====";
const END_MARK = "// =======================";
const VERSION = "// panneau v2";

function replaceOnce(search, replacement, label) {
  const count = code.split(search).length - 1;
  if (count !== 1) {
    console.error(`❌ Impossible de trouver « ${label} » (${count} fois) : la structure du bot a changé.`);
    process.exit(1);
  }
  code = code.replace(search, replacement);
}

if (process.argv.includes("--sans-token")) {
  code = code.replace(/const BOT_TOKEN = "[^"]*";/, 'const BOT_TOKEN = ""; // le token se met dans le fichier .env (DISCORD_TOKEN=...)');
  console.log("🔒 Token retiré du fichier.");
}

// Ancienne version du branchement : on la retire pour mettre la nouvelle
if (code.includes(MARK) && !code.includes(VERSION)) {
  const start = code.indexOf(MARK);
  const end = code.indexOf(END_MARK, start) + END_MARK.length;
  code = code.slice(0, start - 1) + code.slice(end);
  code = code.replace("    const forced = panel?.presence?.();\n    if (forced) return c.user.setPresence(forced);\n", "");
  console.log("🔁 Ancien branchement du panneau remplacé.");
}

if (code.includes(MARK)) {
  console.log("ℹ️  Le panneau est déjà branché sur ce fichier.");
} else {
  // 1) Charger le panneau juste après la création du client Discord
  replaceOnce(
    "\nasync function registerCommands(guild) {",
    `
${MARK} ${VERSION}
var panel = null;
(() => {
  const panelFile = require("path").join(require_paths().ROOT, "panel", "server.js");
  if (!require("fs").existsSync(panelFile)) return console.log("ℹ️  Panneau web absent (dossier panel/ introuvable).");
  try {
    panel = require(panelFile)({
      client,
      discord: require_src(),
      store: require_store(),
      logger: require_logger(),
      registerCommands: (g) => registerCommands(g),
      commands,
      ui,
      dataDir: require_paths().DATA_DIR
    });
  } catch (err) {
    console.error("❌ Le panneau web n'a pas pu démarrer :", err);
  }
})();
${END_MARK}
async function registerCommands(guild) {`,
    "async function registerCommands"
  );

  // 2) Le statut choisi dans le panneau remplace le statut automatique
  replaceOnce(
    "  const update = () => {\n    const members = c.guilds.cache.reduce(",
    "  const update = () => {\n    const forced = panel?.presence?.();\n    if (forced) return c.user.setPresence(forced);\n    const members = c.guilds.cache.reduce(",
    "startPresence → update"
  );
  console.log("✅ Panneau web branché.");
}

fs.writeFileSync(file, code);
