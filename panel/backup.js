/*
 * Sauvegarde et restauration du dossier data/ (config, niveaux, économie, avertissements…).
 *
 * Restaurer pendant que le bot tourne ne marche pas : chaque module garde ses données en
 * mémoire et les réécrirait par-dessus. La restauration se fait donc en 2 temps :
 *  1. le panneau dépose la sauvegarde dans data/.restore/ puis arrête le bot ;
 *  2. au démarrage suivant, index.js appelle applyPendingRestore() AVANT de charger les modules.
 */
const fs = require("fs");
const path = require("path");

const FORMAT = "discord-bot-backup";
// Fichiers propres au panneau : jamais sauvegardés ni écrasés
// (.sauvegarde-discord.json : état de la sauvegarde dans Discord, propre à chaque machine)
const SKIP = new Set(["panel-password.txt", "panel-sessions.json", "panel-power.json", ".restore", ".sauvegarde-discord.json"]);
const MAX_FILES = 2000;

function walk(dir, base = dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (dir === base && SKIP.has(e.name)) continue;
    if (e.name.endsWith(".tmp")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

function createBackup(dataDir) {
  const files = {};
  let size = 0;
  for (const rel of walk(dataDir)) {
    const buf = fs.readFileSync(path.join(dataDir, rel));
    size += buf.length;
    files[rel] = buf.toString("base64");
  }
  return { format: FORMAT, version: 1, createdAt: new Date().toISOString(), size, files };
}

/** Vérifie qu'un chemin venant d'une sauvegarde reste bien dans data/. */
function safeRel(rel) {
  if (typeof rel !== "string" || !rel || rel.length > 200) return null;
  if (!/^[\w\-./ ]+$/.test(rel)) return null;
  const norm = path.posix.normalize(rel);
  if (norm.startsWith("..") || norm.startsWith("/") || norm.includes("/../")) return null;
  if (SKIP.has(norm.split("/")[0])) return null;
  return norm;
}

/** Contrôle une sauvegarde reçue et la dépose dans data/.restore/ (appliquée au prochain démarrage). */
function stageRestore(dataDir, backup) {
  if (!backup || backup.format !== FORMAT || typeof backup.files !== "object") {
    throw new Error("Ce fichier n'est pas une sauvegarde du bot");
  }
  const entries = Object.entries(backup.files);
  if (!entries.length) throw new Error("La sauvegarde est vide");
  if (entries.length > MAX_FILES) throw new Error("Sauvegarde trop grosse");
  const stage = path.join(dataDir, ".restore");
  fs.rmSync(stage, { recursive: true, force: true });
  const filesDir = path.join(stage, "files");
  let count = 0;
  for (const [rel, b64] of entries) {
    const safe = safeRel(rel);
    if (!safe || typeof b64 !== "string") throw new Error(`Fichier refusé dans la sauvegarde : ${String(rel).slice(0, 60)}`);
    const buf = Buffer.from(b64, "base64");
    if (safe.endsWith(".json")) {
      try {
        JSON.parse(buf.toString("utf8"));
      } catch {
        throw new Error(`Fichier abîmé dans la sauvegarde : ${safe}`);
      }
    }
    const target = path.join(filesDir, safe);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf);
    count++;
  }
  fs.writeFileSync(path.join(stage, ".ready"), backup.createdAt || "");
  return { count, createdAt: backup.createdAt || null };
}

/** Appelé par index.js au démarrage, avant le chargement des modules du bot. */
function applyPendingRestore(dataDir) {
  const stage = path.join(dataDir, ".restore");
  if (!fs.existsSync(path.join(stage, ".ready"))) return false;
  const filesDir = path.join(stage, "files");
  // On remplace les données actuelles (sauf les fichiers du panneau)
  for (const rel of walk(dataDir)) fs.rmSync(path.join(dataDir, rel), { force: true });
  for (const rel of walk(filesDir)) {
    const target = path.join(dataDir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(filesDir, rel), target);
  }
  fs.rmSync(stage, { recursive: true, force: true });
  console.log("♻️  Sauvegarde restaurée.");
  return true;
}

/** Y a-t-il déjà des données du bot dans data/ (hors fichiers du panneau) ? */
const hasData = (dataDir) => walk(dataDir).length > 0;

module.exports = { createBackup, stageRestore, applyPendingRestore, hasData };
