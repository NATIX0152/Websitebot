/*
 * Lancé par index.js au démarrage, AVANT le chargement des modules du bot :
 * récupère la dernière sauvegarde du salon Discord privé si les données locales sont vides
 * (Render efface le disque à chaque redémarrage) ou plus anciennes.
 *
 *   node panel/restaurer-depuis-discord.js <dossier data>
 *
 * Le résultat est noté dans data/.sauvegarde-discord.json (champ « boot ») pour le bot.
 * Désactivable avec la variable d'environnement SAUVEGARDE_DISCORD=0.
 */
const fs = require("fs");
const path = require("path");
const lib = require("./sauvegarde-discord.js");
const { hasData } = require("./backup.js");

const ROOT = path.join(__dirname, "..");
const dataDir = process.argv[2] || path.join(ROOT, "data");

// Le fichier .env n'est pas encore lu à ce moment-là : on le lit nous-mêmes
try {
  for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
} catch {}

async function main() {
  const token = (process.env.DISCORD_TOKEN || process.env.SAUVEGARDE_TOKEN || "").trim();
  const localHasData = hasData(dataDir);
  const boot = { ppid: process.ppid, at: new Date().toISOString(), localHasData };
  if (!token) return lib.writeState(dataDir, { boot: { ...boot, result: "notoken" } });
  try {
    const r = await lib.syncAtStart({ token, dataDir, localHasData });
    lib.writeState(dataDir, { boot: { ...boot, result: r.result } });
    const when = r.latest ? new Date(r.latest.createdAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "";
    if (r.result === "restored") console.log(`☁️  Sauvegarde Discord du ${when} récupérée (${r.count} fichier(s)).`);
    else if (r.result === "uptodate") console.log("☁️  Sauvegarde Discord : les données de cette machine sont à jour.");
    else if (r.result === "none") console.log("☁️  Sauvegarde Discord : aucune sauvegarde dans le salon pour l'instant.");
    else console.log("☁️  Sauvegarde Discord : salon pas encore créé (il le sera quand le bot sera connecté).");
  } catch (err) {
    lib.writeState(dataDir, { boot: { ...boot, result: "error", error: err.message } });
    console.error("⚠️  Sauvegarde Discord : récupération impossible au démarrage :", err.message);
  }
}

main();
