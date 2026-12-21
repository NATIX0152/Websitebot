/*
 * Petits fichiers de données propres au panneau (dans data/) :
 *  - panel-sessions.json : connexions au panneau (gardées après un redémarrage)
 *  - panel-history.json  : historique des actions faites depuis le site
 *  - panel-stats.json    : messages, arrivées et départs par jour (pour les graphiques)
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

/** Fichier JSON gardé en mémoire et écrit sur le disque au plus toutes les `delay` ms. */
class JsonFile {
  constructor(file, fallback, delay = 5000) {
    this.file = file;
    this.data = readJson(file, fallback);
    this.delay = delay;
    this.timer = null;
  }
  touch() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), this.delay);
    this.timer.unref?.();
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error(`[Panneau] Écriture impossible de ${path.basename(this.file)} :`, err.message);
    }
  }
}

const hashToken = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");

function createStorage(dataDir) {
  const files = [];
  const open = (name, fallback, delay) => {
    const f = new JsonFile(path.join(dataDir, name), fallback, delay);
    files.push(f);
    return f;
  };

  /* ---- Sessions (on ne garde que l'empreinte du jeton, jamais le jeton lui-même) ---- */
  const sessionsFile = open("panel-sessions.json", {}, 1000);
  const sessions = {
    add(token, expires) {
      sessionsFile.data[hashToken(token)] = expires;
      sessionsFile.touch();
    },
    valid(token) {
      const key = hashToken(token);
      const exp = sessionsFile.data[key];
      if (!exp) return false;
      if (exp < Date.now()) {
        delete sessionsFile.data[key];
        sessionsFile.touch();
        return false;
      }
      return true;
    },
    remove(token) {
      delete sessionsFile.data[hashToken(token)];
      sessionsFile.touch();
    },
    purge() {
      const now = Date.now();
      let changed = false;
      for (const [k, exp] of Object.entries(sessionsFile.data)) if (exp < now) { delete sessionsFile.data[k]; changed = true; }
      if (changed) sessionsFile.touch();
    },
  };

  /* ---- Historique des actions ---- */
  const historyFile = open("panel-history.json", [], 3000);
  if (!Array.isArray(historyFile.data)) historyFile.data = [];
  const history = {
    add(entry) {
      historyFile.data.push({ t: Date.now(), ...entry });
      if (historyFile.data.length > 2000) historyFile.data.splice(0, historyFile.data.length - 2000);
      historyFile.touch();
    },
    list({ guildId, limit = 200, before } = {}) {
      let list = historyFile.data;
      if (guildId) list = list.filter((e) => e.guildId === guildId);
      if (before) list = list.filter((e) => e.t < before);
      return list.slice(-limit).reverse();
    },
  };

  /* ---- Statistiques par jour ---- */
  const statsFile = open("panel-stats.json", {}, 60000);
  const day = (d = new Date()) => d.toISOString().slice(0, 10);
  const stats = {
    bump(guildId, key, n = 1) {
      const g = (statsFile.data[guildId] ??= {});
      const today = (g[day()] ??= { messages: 0, joins: 0, leaves: 0, members: null });
      today[key] = (today[key] || 0) + n;
      statsFile.touch();
    },
    setMembers(guildId, count) {
      const g = (statsFile.data[guildId] ??= {});
      const today = (g[day()] ??= { messages: 0, joins: 0, leaves: 0, members: null });
      today.members = count;
      statsFile.touch();
    },
    series(guildId, days = 30) {
      const g = statsFile.data[guildId] || {};
      const out = [];
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 864e5);
        const k = day(d);
        out.push({ day: k, ...(g[k] || { messages: 0, joins: 0, leaves: 0, members: null }) });
      }
      return out;
    },
    since(guildId) {
      const keys = Object.keys(statsFile.data[guildId] || {}).sort();
      return keys[0] || null;
    },
    prune(keepDays = 120) {
      const limit = day(new Date(Date.now() - keepDays * 864e5));
      for (const g of Object.values(statsFile.data)) for (const k of Object.keys(g)) if (k < limit) delete g[k];
    },
  };

  // Tout écrire avant que le bot s'arrête
  const flushAll = () => files.forEach((f) => f.timer && f.flush());
  process.on("exit", flushAll);
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, flushAll);

  return { sessions, history, stats, flushAll, readJson: (name, fallback) => readJson(path.join(dataDir, name), fallback) };
}

module.exports = { createStorage, readJson };
