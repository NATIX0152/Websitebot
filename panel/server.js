/*
 * Panneau web du bot : un petit serveur HTTP (sans dépendance) lancé en même
 * temps que le bot. index.js le charge avec :
 *   require("./panel/server.js")({ client, discord, store, logger, registerCommands, dataDir })
 * (discord = la librairie discord.js déjà incluse dans index.js)
 *
 * Réglages (fichier .env à côté de index.js) :
 *   PANEL_PASSWORD=ton_mot_de_passe   (sinon un mot de passe est généré dans data/panel-password.txt)
 *   PANEL_PORT=3000                   (sinon SERVER_PORT ou PORT fourni par l'hébergeur, sinon 3000)
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const { createRunner, CommandError, serialize } = require("./commands-runner.js");
const { createDms } = require("./dms.js");
const { createStorage } = require("./storage.js");
const registerFeatures = require("./features.js");

const PUBLIC_DIR = path.join(__dirname, "public");
const SESSION_TTL = 7 * 24 * 3600 * 1000;
const MAX_BODY = 100 * 1024;
const PROTECTIONS = ["antiraid", "antinuke", "antilink", "antispam", "antiinsulte"];

// Valeurs par défaut des modules du bot (copiées depuis index.js)
const WELCOME_DEFAULTS = {
  arrivee: {
    enabled: false, channelId: null, image: true, background: null, color: "#7C5CFF",
    message: "Bienvenue {membre} sur **{serveur}** ! Tu es notre **{compte}ᵉ** membre 🎉",
    title: "BIENVENUE", subtitle: "Membre n°{compte}",
  },
  depart: {
    enabled: false, channelId: null, image: true, background: null, color: "#ED4245",
    message: "**{pseudo}** a quitté le serveur. Nous sommes maintenant **{compte}**.",
    title: "AU REVOIR", subtitle: "Nous sommes maintenant {compte}",
  },
};
const LEVELS_DEFAULTS = { enabled: false, channelId: null, message: "🎉 Bravo {membre}, tu passes **niveau {niveau}** !", rewards: {}, ignored: [], color: "#7C5CFF" };
const ECONOMY_DEFAULTS = { name: "pièces", emoji: "🪙", robEnabled: true, shop: [] };


/* ---------- Console : on garde les dernières lignes pour le panneau ---------- */
const logBuffer = [];
let logSeq = 0;
const logListeners = new Set();
function captureConsole() {
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      const text = args
        .map((a) => (a instanceof Error ? a.stack || a.message : typeof a === "string" ? a : safeJson(a)))
        .join(" ");
      const line = { id: ++logSeq, t: Date.now(), level, text: text.slice(0, 4000) };
      logBuffer.push(line);
      if (logBuffer.length > 500) logBuffer.shift();
      for (const fn of logListeners) fn(line);
    };
  }
}
function safeJson(v) {
  try { return JSON.stringify(v); } catch { return String(v); }
}

/* ---------- Mot de passe & sessions ---------- */
function loadPassword(dataDir) {
  if (process.env.PANEL_PASSWORD) return { password: process.env.PANEL_PASSWORD, generated: false };
  const file = path.join(dataDir, "panel-password.txt");
  try {
    const saved = fs.readFileSync(file, "utf8").trim();
    if (saved) return { password: saved, generated: true, file };
  } catch {}
  const password = crypto.randomBytes(12).toString("base64url");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, password + "\n", { mode: 0o600 });
  return { password, generated: true, file };
}
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
let sessions = null; // connexions (voir storage.js), créé au démarrage du panneau
const attempts = new Map(); // ip -> { count, until }

function clientIp(req) {
  return req.socket.remoteAddress || "?";
}
function tooManyAttempts(ip) {
  const a = attempts.get(ip);
  return a && a.count >= 5 && a.until > Date.now();
}
function recordFailure(ip) {
  const a = attempts.get(ip);
  if (!a || a.until < Date.now()) attempts.set(ip, { count: 1, until: Date.now() + 15 * 60e3 });
  else a.count++;
}
function readCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}
function isAuthed(req) {
  const token = readCookie(req, "panel_session");
  return !!token && sessions.valid(token);
}

/* ---------- Petites aides HTTP ---------- */
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
  res.writeHead(status, {
    "Content-Type": isJson ? "application/json; charset=utf-8" : headers["Content-Type"] || "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, "Requête trop grosse")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(bad("JSON invalide")); }
    });
    req.on("error", reject);
  });
}
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};
const CSP = "default-src 'self'; img-src 'self' https://cdn.discordapp.com https://media.discordapp.net data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/* ---------- Vérifications ---------- */
const str = (v, max, name) => {
  if (typeof v !== "string") throw bad(`${name} : texte attendu`);
  if (v.length > max) throw bad(`${name} : ${max} caractères maximum`);
  return v;
};
const bool = (v, name) => {
  if (typeof v !== "boolean") throw bad(`${name} : vrai/faux attendu`);
  return v;
};
const color = (v) => {
  if (!/^#[0-9a-f]{6}$/i.test(v)) throw bad("Couleur invalide (format #RRGGBB)");
  return v.toUpperCase();
};
const snowflake = (v, name = "ID") => {
  if (typeof v !== "string" || !/^\d{15,22}$/.test(v)) throw bad(`${name} invalide`);
  return v;
};

module.exports = function startPanel({ client, discord, store, logger, registerCommands, dataDir, commands, ui, flush, login, shutdown, resume, weeklyboard, extensions }) {
  const { ChannelType, ActivityType, EmbedBuilder, PermissionFlagsBits } = discord;
  const ACTIVITY_TYPES = {
    joue: ActivityType.Playing,
    regarde: ActivityType.Watching,
    ecoute: ActivityType.Listening,
    participe: ActivityType.Competing,
    perso: ActivityType.Custom,
  };
  captureConsole();
  const storage = createStorage(dataDir);
  sessions = storage.sessions;
  const { password, generated, file } = loadPassword(dataDir);
  const passwordHash = sha(password);
  let forcedPresence = null;
  const startedAt = Date.now();
  const runner = commands ? createRunner({ client, commands, ui, PermissionFlagsBits }) : null;
  const needRunner = () => {
    if (!runner) throw new HttpError(501, "Commandes indisponibles : relance outils/ajouter-panel.js sur index.js");
    return runner;
  };

  /* ---------- En ligne / hors ligne ---------- */
  // Le choix est gardé dans data/panel-power.json : un bot mis hors ligne le reste après un redémarrage.
  const powerFile = path.join(dataDir, "panel-power.json");
  let power = { offline: false, identity: null };
  try {
    power = { ...power, ...JSON.parse(fs.readFileSync(powerFile, "utf8")) };
  } catch {}
  const savePower = () => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(powerFile, JSON.stringify(power, null, 2));
    } catch (err) {
      console.error("[Panneau] Impossible d'enregistrer l'état en ligne/hors ligne :", err.message);
    }
  };
  let powerBusy = null; // "starting" | "stopping"
  let everLoggedIn = false;
  if (power.offline) console.log("⏸️  Bot hors ligne (mis en pause depuis le panneau) : seul le panneau web est démarré.");
  client.on(discord.Events.ClientReady, (c) => {
    if (everLoggedIn) {
      console.log(`✅ ${c.user.tag} est de nouveau en ligne`);
      try {
        resume?.();
      } catch (err) {
        console.error("[Panneau] Reprise après remise en ligne :", err.message);
      }
    }
    everLoggedIn = true;
    powerBusy = null;
    power.identity = { tag: c.user.tag, id: c.user.id, avatar: c.user.displayAvatarURL({ size: 256 }) };
    savePower();
  });

  function getGuild(id) {
    const g = client.guilds.cache.get(id);
    if (!g) throw new HttpError(404, power.offline ? "Le bot est hors ligne : remets-le en ligne depuis le tableau de bord" : "Serveur introuvable (le bot n'y est pas)");
    return g;
  }
  function textChannel(guild, id) {
    if (id === null || id === "") return null;
    const ch = guild.channels.cache.get(snowflake(id, "Salon"));
    if (!ch || !ch.isTextBased()) throw bad("Salon introuvable ou pas un salon texte");
    return ch;
  }
  const userInfo = async (id) => {
    const u = client.users.cache.get(id) || (await client.users.fetch(id).catch(() => null));
    return { id, name: u ? u.tag || u.username : "Utilisateur inconnu", avatar: u ? u.displayAvatarURL({ size: 64 }) : null };
  };

  function guildSummary(g) {
    return { id: g.id, name: g.name, icon: g.iconURL({ size: 128 }), members: g.memberCount };
  }

  async function guildDetails(g) {
    const cfg = store.get(g.id);
    const channels = [...g.channels.cache.values()]
      .filter((c) => c.isTextBased() && c.type !== ChannelType.DM && !c.isThread())
      .sort((a, b) => (a.parent?.rawPosition ?? -1) - (b.parent?.rawPosition ?? -1) || a.rawPosition - b.rawPosition)
      .map((c) => ({ id: c.id, name: c.name, category: c.parent?.name ?? null }));
    const owner = await userInfo(g.ownerId);
    return {
      ...guildSummary(g),
      owner,
      createdAt: g.createdTimestamp,
      channelsCount: g.channels.cache.size,
      rolesCount: g.roles.cache.size,
      boosts: g.premiumSubscriptionCount ?? 0,
      channels,
      allChannels: [...g.channels.cache.values()]
        .filter((c) => !c.isThread())
        .sort((a, b) => (a.parent?.rawPosition ?? -1) - (b.parent?.rawPosition ?? -1) || a.rawPosition - b.rawPosition)
        .map((c) => ({ id: c.id, name: c.name, type: c.type, category: c.parent?.name ?? null })),
      roles: [...g.roles.cache.values()]
        .filter((r) => r.id !== g.id)
        .sort((a, b) => b.position - a.position)
        .map((r) => ({ id: r.id, name: r.name, color: r.hexColor, managed: r.managed })),
      protections: Object.fromEntries(PROTECTIONS.map((k) => [k, !!cfg[k]])),
      logTypes: Object.entries(logger.TYPES).map(([id, t]) => ({ id, label: t.label, emoji: t.emoji, desc: t.desc })),
      logChannels: logger.channelsOf(g.id),
      whitelist: await Promise.all((cfg.whitelist || []).map(userInfo)),
      insultWords: cfg.insultWords || [],
      welcome: {
        arrivee: { ...WELCOME_DEFAULTS.arrivee, ...(cfg.welcome_arrivee || {}) },
        depart: { ...WELCOME_DEFAULTS.depart, ...(cfg.welcome_depart || {}) },
      },
      levels: { ...LEVELS_DEFAULTS, ...(cfg.levels || {}) },
      economy: { ...ECONOMY_DEFAULTS, ...(cfg.economy || {}) },
    };
  }

  function status() {
    const u = client.user;
    const ready = client.isReady();
    const known = power.identity || {};
    return {
      online: ready,
      offline: power.offline,
      power: powerBusy,
      tag: u?.tag ?? known.tag ?? null,
      id: u?.id ?? known.id ?? null,
      avatar: u?.displayAvatarURL({ size: 256 }) ?? known.avatar ?? null,
      ping: ready ? client.ws.ping : null,
      uptime: ready ? client.uptime : 0,
      processUptime: Date.now() - startedAt,
      guilds: client.guilds.cache.size,
      members: client.guilds.cache.reduce((n, g) => n + (g.memberCount || 0), 0),
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      node: process.version,
      invite: u ? `https://discord.com/oauth2/authorize?client_id=${u.id}&permissions=8&scope=bot%20applications.commands` : null,
      presence: forcedPresence ? forcedPresence.panel : null,
    };
  }

  /* ---------- Routes de l'API ---------- */
  const routes = [];
  const route = (method, pattern, handler, opts = {}) => {
    const keys = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
    routes.push({ method, pattern, re, keys, handler, ...opts });
  };

  route("GET", "/api/status", () => status());

  route("GET", "/api/guilds", () =>
    [...client.guilds.cache.values()].sort((a, b) => b.memberCount - a.memberCount).map(guildSummary)
  );

  route("GET", "/api/guilds/:id", ({ params }) => guildDetails(getGuild(params.id)));

  route("POST", "/api/guilds/:id/protections", ({ params, body }) => {
    const g = getGuild(params.id);
    if (!PROTECTIONS.includes(body.key)) throw bad("Protection inconnue");
    store.set(g.id, body.key, bool(body.value, "Valeur"));
    console.log(`[Panneau] ${g.name} : ${body.key} ${body.value ? "activé" : "désactivé"}`);
    return { ok: true };
  });

  route("POST", "/api/guilds/:id/logs", ({ params, body }) => {
    const g = getGuild(params.id);
    if (!(body.type in logger.TYPES)) throw bad("Type de logs inconnu");
    const ch = textChannel(g, body.channelId);
    logger.setChannel(g.id, body.type, ch ? ch.id : null);
    return { ok: true };
  });

  route("POST", "/api/guilds/:id/whitelist", async ({ params, body }) => {
    const g = getGuild(params.id);
    const id = snowflake(String(body.userId || "").trim(), "ID de membre");
    const list = store.get(g.id).whitelist || [];
    if (body.action === "add") {
      if (!(await client.users.fetch(id).catch(() => null))) throw bad("Aucun utilisateur Discord avec cet ID");
      if (!list.includes(id)) store.set(g.id, "whitelist", [...list, id]);
    } else if (body.action === "remove") {
      store.set(g.id, "whitelist", list.filter((x) => x !== id));
    } else throw bad("Action inconnue");
    return { ok: true };
  });

  route("POST", "/api/guilds/:id/insults", ({ params, body }) => {
    const g = getGuild(params.id);
    const word = str(body.word, 50, "Mot").trim().toLowerCase();
    if (!word) throw bad("Mot vide");
    const words = store.get(g.id).insultWords || [];
    if (body.action === "add") {
      if (words.length >= 300) throw bad("Maximum 300 mots");
      if (!words.includes(word)) store.set(g.id, "insultWords", [...words, word]);
    } else if (body.action === "remove") {
      store.set(g.id, "insultWords", words.filter((w) => w !== word));
    } else throw bad("Action inconnue");
    return { ok: true };
  });

  route("POST", "/api/guilds/:id/welcome", ({ params, body }) => {
    const g = getGuild(params.id);
    if (!(body.type in WELCOME_DEFAULTS)) throw bad("Type inconnu");
    const key = `welcome_${body.type}`;
    const current = { ...WELCOME_DEFAULTS[body.type], ...(store.get(g.id)[key] || {}) };
    const p = body.patch || {};
    const next = { ...current };
    if ("enabled" in p) next.enabled = bool(p.enabled, "Activé");
    if ("image" in p) next.image = bool(p.image, "Image");
    if ("channelId" in p) next.channelId = textChannel(g, p.channelId)?.id ?? null;
    if ("message" in p) next.message = str(p.message, 1500, "Message");
    if ("title" in p) next.title = str(p.title, 40, "Titre");
    if ("subtitle" in p) next.subtitle = str(p.subtitle, 80, "Sous-titre");
    if ("color" in p) next.color = color(p.color);
    if (next.enabled && !next.channelId) throw bad("Choisis un salon avant d'activer");
    store.set(g.id, key, next);
    return { ok: true };
  });

  route("POST", "/api/guilds/:id/levels", ({ params, body }) => {
    const g = getGuild(params.id);
    const current = { ...LEVELS_DEFAULTS, ...(store.get(g.id).levels || {}) };
    const p = body.patch || {};
    if ("enabled" in p) current.enabled = bool(p.enabled, "Activé");
    if ("channelId" in p) current.channelId = textChannel(g, p.channelId)?.id ?? null;
    if ("message" in p) current.message = str(p.message, 500, "Message");
    if ("color" in p) current.color = color(p.color);
    store.set(g.id, "levels", current);
    return { ok: true };
  });

  route("POST", "/api/guilds/:id/economy", ({ params, body }) => {
    const g = getGuild(params.id);
    const current = { ...ECONOMY_DEFAULTS, ...(store.get(g.id).economy || {}) };
    const p = body.patch || {};
    if ("name" in p) current.name = str(p.name, 30, "Nom de la monnaie").trim() || ECONOMY_DEFAULTS.name;
    if ("emoji" in p) current.emoji = str(p.emoji, 60, "Emoji").trim() || ECONOMY_DEFAULTS.emoji;
    if ("robEnabled" in p) current.robEnabled = bool(p.robEnabled, "Vol");
    store.set(g.id, "economy", current);
    return { ok: true };
  });

  route("POST", "/api/guilds/:id/send", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ch = textChannel(g, body.channelId);
    if (!ch) throw bad("Choisis un salon");
    const me = g.members.me;
    if (me && !ch.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
      throw bad("Le bot n'a pas la permission d'écrire dans ce salon");
    }
    const content = str(body.content ?? "", 2000, "Message").trim();
    const payload = { allowedMentions: { parse: body.allowMentions ? ["users", "roles", "everyone"] : [] } };
    if (body.asEmbed) {
      const embed = new EmbedBuilder().setColor(parseInt(color(body.color || "#7C5CFF").slice(1), 16));
      const title = str(body.title ?? "", 256, "Titre").trim();
      if (title) embed.setTitle(title);
      if (content) embed.setDescription(content);
      if (!title && !content) throw bad("Message vide");
      payload.embeds = [embed];
    } else {
      if (!content) throw bad("Message vide");
      payload.content = content;
    }
    const msg = await ch.send(payload);
    console.log(`[Panneau] Message envoyé dans #${ch.name} (${g.name})`);
    return { ok: true, url: msg.url };
  });

  route("POST", "/api/guilds/:id/leave", async ({ params }) => {
    const g = getGuild(params.id);
    await g.leave();
    console.log(`[Panneau] Le bot a quitté ${g.name}`);
    return { ok: true };
  });

  route("POST", "/api/presence", ({ body }) => {
    if (body.reset) {
      forcedPresence = null;
      console.log("[Panneau] Statut automatique rétabli");
      return { ok: true };
    }
    const statusValue = ["online", "idle", "dnd", "invisible"].includes(body.status) ? body.status : null;
    if (!statusValue) throw bad("Statut invalide");
    if (!(body.type in ACTIVITY_TYPES)) throw bad("Type d'activité invalide");
    const text = str(body.text ?? "", 128, "Texte").trim();
    const type = ACTIVITY_TYPES[body.type];
    const activities = text ? [type === ActivityType.Custom ? { name: "custom", state: text, type } : { name: text, type }] : [];
    forcedPresence = { presence: { status: statusValue, activities }, panel: { status: statusValue, type: body.type, text } };
    if (client.isReady()) client.user.setPresence(forcedPresence.presence);
    console.log(`[Panneau] Statut forcé : ${statusValue}${text ? ` — ${text}` : ""}`);
    return { ok: true };
  });

  route("POST", "/api/commands/reload", async () => {
    await Promise.all(client.guilds.cache.map((g) => registerCommands(g)));
    console.log("[Panneau] Commandes slash ré-enregistrées");
    return { ok: true };
  });

  route("POST", "/api/power", async ({ body }) => {
    if (typeof body.online !== "boolean") throw bad("online doit être true ou false");
    if (powerBusy) throw bad(powerBusy === "starting" ? "Le bot est déjà en train de se connecter" : "Le bot est déjà en train de s'arrêter");

    if (body.online) {
      if (client.isReady()) return { ok: true, already: true };
      if (!login) throw new HttpError(501, "Relance outils/ajouter-panel.js sur index.js pour activer cette fonction");
      power.offline = false;
      savePower();
      powerBusy = "starting";
      // Après une déconnexion, discord.js garde son ancien état : on le remet à zéro
      if (client.ws.destroyed || everLoggedIn) {
        const S = discord.Status;
        client.ws.destroyed = false;
        client.ws.status = S.Idle;
        for (const shard of client.ws.shards?.values() ?? []) shard.status = S.Connecting;
      }
      console.log("[Panneau] Remise en ligne du bot demandée depuis le panneau…");
      try {
        await login();
      } catch (err) {
        powerBusy = null;
        power.offline = true;
        savePower();
        const msg = /intents/i.test(err.message) ? "Discord refuse la connexion : active SERVER MEMBERS et MESSAGE CONTENT dans le portail développeur (Bot → Privileged Gateway Intents)"
          : /token/i.test(err.code ?? "") || /token/i.test(err.message) ? "Token invalide : vérifie DISCORD_TOKEN" : `Connexion impossible : ${err.message}`;
        console.error(`[Panneau] ${msg}`);
        throw bad(msg);
      }
      // Le bot finit de se connecter en arrière-plan (événement « prêt »)
      setTimeout(() => { if (powerBusy === "starting" && !client.isReady()) powerBusy = null; }, 60000).unref();
      return { ok: true };
    }

    power.offline = true;
    savePower();
    if (!client.isReady()) return { ok: true, already: true };
    if (!shutdown) throw new HttpError(501, "Relance outils/ajouter-panel.js sur index.js pour activer cette fonction");
    // Déconnexion de Discord sans arrêter le programme : le site reste accessible
    console.log("[Panneau] Mise hors ligne du bot demandée depuis le panneau…");
    powerBusy = "stopping";
    try {
      await shutdown();
    } catch (err) {
      console.error("[Panneau] Erreur pendant la mise hors ligne :", err.message);
    } finally {
      powerBusy = null;
    }
    storage.flushAll();
    console.log("⏸️  Bot hors ligne (mis en pause depuis le panneau). Le site reste accessible.");
    return { ok: true };
  }, { describe: ({ body }) => (body.online ? "Bot mis en ligne" : "Bot mis hors ligne") });

  route("POST", "/api/stop", () => {
    console.log("[Panneau] Arrêt demandé depuis le panneau web");
    // Utilise l'arrêt propre du bot (sauvegarde des données puis déconnexion)
    setTimeout(() => process.emit("SIGTERM", "SIGTERM"), 300);
    return { ok: true };
  });

  route("GET", "/api/guilds/:id/commands", async ({ params }) => {
    const g = getGuild(params.id);
    const r = needRunner();
    const preferred = process.env.PANEL_DISCORD_ID?.trim();
    const executorId = preferred && (await g.members.fetch(preferred).catch(() => null)) ? preferred : g.ownerId;
    return { ...r.list(), executor: await userInfo(executorId) };
  });

  route("GET", "/api/guilds/:id/members", async ({ params, query }) => {
    const g = getGuild(params.id);
    const q = String(query.get("q") || "").trim().slice(0, 100);
    if (!q) return [];
    let found = [];
    if (/^\d{15,22}$/.test(q)) {
      const m = await g.members.fetch(q).catch(() => null);
      if (m) found = [m];
      else {
        // Utilisateur qui n'est pas (ou plus) sur le serveur, ex. pour /unban
        const u = await client.users.fetch(q).catch(() => null);
        return u ? [{ id: u.id, name: u.tag || u.username, display: u.globalName || u.username, avatar: u.displayAvatarURL({ size: 64 }), inGuild: false }] : [];
      }
    } else {
      found = [...(await g.members.search({ query: q, limit: 10 }).catch(() => new Map())).values()];
    }
    return found.map((m) => ({ id: m.id, name: m.user.tag || m.user.username, display: m.displayName, avatar: m.displayAvatarURL({ size: 64 }), inGuild: true, bot: m.user.bot }));
  });

  route("POST", "/api/guilds/:id/commands/run", async ({ params, body }) => {
    const g = getGuild(params.id);
    const r = needRunner();
    const channel = textChannel(g, body.channelId);
    if (!channel) throw bad("Choisis le salon où la commande est tapée");
    const name = str(body.name, 32, "Commande");
    const group = body.group ? str(body.group, 32, "Groupe") : null;
    const sub = body.sub ? str(body.sub, 32, "Sous-commande") : null;
    if (body.options !== undefined && (typeof body.options !== "object" || Array.isArray(body.options))) throw bad("Options invalides");
    try {
      return await r.run({ guild: g, channel, name, group, sub, options: body.options || {} });
    } catch (err) {
      if (err instanceof CommandError) throw bad(err.message);
      throw err;
    }
  }, { maxBody: 30 * 1024 * 1024 }); // images jointes (3 × 8 Mo en base64)

  route("GET", "/api/logs", ({ query }) => {
    const since = Number(query.get("since")) || 0;
    return { lines: logBuffer.filter((l) => l.id > since), last: logSeq };
  });

  /* ---------- Pages ajoutées (membres, modération, sauvegarde…) ---------- */
  /* ---------- Classements (images) ---------- */
  const BOARDS = {
    messages: { command: "classementmessage", render: (g) => weeklyboard?.render(g), top: (g) => weeklyboard?.top(g.id, 10) },
    vocal: (() => {
      const ext = (extensions || []).find((e) => e.handles?.("classementvocal"));
      return ext && { command: "classementvocal", render: (g) => ext.render(g), top: (g) => ext.top(g.id, 10) };
    })(),
  };
  route("GET", "/api/guilds/:id/leaderboards", async ({ params }) => {
    const g = getGuild(params.id);
    const out = {};
    for (const [key, b] of Object.entries(BOARDS)) {
      if (!b) continue;
      let image = null;
      try {
        const buf = await b.render(g);
        if (buf) image = `data:image/jpeg;base64,${Buffer.from(buf).toString("base64")}`;
      } catch (err) {
        console.error(`[Panneau] Classement ${key} :`, err.message);
      }
      out[key] = { command: b.command, image, count: (b.top(g) || []).length };
    }
    return out;
  });

  /* ---------- Messages privés ---------- */
  const dms = createDms({ client, discord, dataDir, notify: (d) => broadcast("dm", d) });
  process.on("exit", () => dms.flush());
  route("GET", "/api/dms", async () => {
    const list = dms.conversations().slice(0, 200);
    const users = await Promise.all(list.map((c) => userInfo(c.userId)));
    return { unread: dms.totalUnread(), conversations: list.map((c, i) => ({ ...c, user: users[i] })) };
  });
  route("GET", "/api/dms/search", async ({ query }) => {
    const q = String(query.get("q") || "").trim();
    if (q.length < 2) return [];
    if (/^\d{15,22}$/.test(q)) {
      const u = await client.users.fetch(q).catch(() => null);
      return u && !u.bot ? [{ id: u.id, name: u.tag || u.username, display: u.globalName || u.username, avatar: u.displayAvatarURL({ size: 64 }), guild: null }] : [];
    }
    const found = new Map();
    for (const g of [...client.guilds.cache.values()].slice(0, 15)) {
      const res = await g.members.search({ query: q, limit: 10 }).catch(() => null);
      for (const m of res?.values() ?? []) {
        if (m.user.bot || found.has(m.id)) continue;
        found.set(m.id, { id: m.id, name: m.user.tag || m.user.username, display: m.displayName, avatar: m.displayAvatarURL({ size: 64 }), guild: g.name });
      }
      if (found.size >= 15) break;
    }
    return [...found.values()];
  });
  route("GET", "/api/dms/:uid", async ({ params }) => {
    const uid = snowflake(params.uid, "Membre");
    const user = await client.users.fetch(uid).catch(() => null);
    const mutual = client.guilds.cache.filter((g) => g.members.cache.has(uid)).map((g) => g.name);
    return {
      user: user ? { id: uid, name: user.tag || user.username, display: user.globalName || user.username, avatar: user.displayAvatarURL({ size: 128 }), bot: user.bot } : { id: uid, name: "Utilisateur inconnu", avatar: null },
      guilds: mutual,
      messages: dms.messages(uid),
      unread: dms.markRead(uid),
    };
  });
  route("POST", "/api/dms/:uid", async ({ params, body }) => {
    if (!client.isReady()) throw new HttpError(409, "Le bot est hors ligne : remets-le en ligne depuis le tableau de bord");
    const uid = snowflake(params.uid, "Membre");
    try {
      const { user, entry } = await dms.send(uid, body.content);
      console.log(`[Panneau] 💬 MP envoyé à ${user.tag} : ${entry.content.slice(0, 80)}`);
      return { ok: true, message: entry, user: user.tag };
    } catch (err) {
      throw bad(err.message);
    }
  }, { describe: ({ result }) => `Message privé envoyé à ${result?.user ?? "un membre"}` });
  route("POST", "/api/dms/:uid/read", ({ params }) => ({ unread: dms.markRead(snowflake(params.uid, "Membre")) }), { audit: false });

  /* ---------- Drops ---------- */
  route("GET", "/api/guilds/:id/drops", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = (extensions || []).find((e) => e.handles?.("drop"));
    if (!ext) return { available: false, drops: [] };
    const list = ext.list(g.id).slice(0, 20);
    const names = Object.fromEntries(
      await Promise.all([...new Set(list.flatMap((d) => [d.winnerId, d.hostId]).filter(Boolean))].map(async (id) => [id, (await userInfo(id)).name]))
    );
    return {
      available: true,
      drops: list.map((d) => ({
        prize: d.prize,
        createdAt: d.createdAt,
        claimedAt: d.claimedAt,
        winner: d.winnerId ? names[d.winnerId] ?? d.winnerId : null,
        host: names[d.hostId] ?? d.hostId,
        channel: g.channels.cache.get(d.channelId)?.name ?? null,
        rain: d.rainCount || 0,
        messageId: d.messageId,
        url: `https://discord.com/channels/${g.id}/${d.channelId}/${d.messageId}`,
      })),
    };
  });

  /* ---------- Pluie de drops (fenêtre dédiée du site) ---------- */
  const dropExt = () => {
    const ext = (extensions || []).find((e) => e.rain);
    if (!ext) throw new HttpError(503, "Extension drops absente du bot");
    return ext.rain;
  };
  // Le drop est lancé au nom de PANEL_DISCORD_ID, sinon du propriétaire (comme les commandes du site)
  const dropHost = async (g) => {
    const preferred = process.env.PANEL_DISCORD_ID?.trim();
    return (preferred && (await g.members.fetch(preferred).catch(() => null))) || (await g.members.fetch(g.ownerId).catch(() => null)) || g.members.me;
  };
  route("GET", "/api/guilds/:id/pluiedrop", ({ params }) => {
    const g = getGuild(params.id);
    const ext = (extensions || []).find((e) => e.rain)?.rain;
    return ext ? { available: true, max: ext.max, channels: ext.channels(g) } : { available: false };
  });
  route("POST", "/api/guilds/:id/pluiedrop", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = dropExt();
    const ids = Array.isArray(body.channelIds) ? body.channelIds.slice(0, ext.max).map((id) => snowflake(id, "Salon")) : null;
    try {
      return await ext.launch(g, await dropHost(g), String(body.lot ?? "").slice(0, 200), { channelIds: ids });
    } catch (err) {
      throw bad(err.message);
    }
  }, { describe: ({ body, result }) => `Pluie de drops « ${String(body.lot ?? "").slice(0, 60)} » dans ${result?.sent ?? "?"} salon(s)` });
  route("POST", "/api/guilds/:id/drops/annuler", async ({ params, body }) => {
    getGuild(params.id);
    try {
      return await dropExt().cancel(snowflake(body.messageId, "Drop"));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
  }, { describe: ({ result }) => `Drop annulé : ${result?.prize ?? "?"}${result?.count > 1 ? ` (${result.count} salons)` : ""}` });

  /* ---------- Bingo ---------- */
  const bingoExt = () => (extensions || []).find((e) => e.bingo)?.bingo;
  const bingoList = async (g, ext) =>
    Promise.all(ext.list(g.id).map(async (x) => ({
      channelId: x.channelId,
      channel: g.channels.cache.get(x.channelId)?.name ?? null,
      number: x.number,
      min: x.min,
      max: x.max,
      prize: x.prize,
      guesses: x.guesses,
      hints: x.hints,
      startedAt: x.startedAt,
      host: (await userInfo(x.hostId)).name,
      url: x.messageId ? `https://discord.com/channels/${g.id}/${x.channelId}/${x.messageId}` : null,
    })));
  const bingoHistory = async (g, ext) =>
    Promise.all(ext.history(g.id, 20).map(async (x) => ({
      result: x.result,
      channel: g.channels.cache.get(x.channelId)?.name ?? null,
      number: x.number,
      min: x.min,
      max: x.max,
      prize: x.prize,
      guesses: x.guesses,
      startedAt: x.startedAt,
      endedAt: x.endedAt,
      elapsedMs: x.elapsedMs ?? null,
      host: (await userInfo(x.hostId)).name,
      winner: x.winnerId ? await userInfo(x.winnerId) : null,
      ticket: x.ticketId ? { name: g.channels.cache.get(x.ticketId)?.name ?? null, open: g.channels.cache.has(x.ticketId), url: `https://discord.com/channels/${g.id}/${x.ticketId}` } : null,
      url: x.winningMessageId ? `https://discord.com/channels/${g.id}/${x.channelId}/${x.winningMessageId}` : null,
    })));
  const bingoPayload = async (g, ext) => ({ available: true, games: await bingoList(g, ext), history: await bingoHistory(g, ext) });
  route("GET", "/api/guilds/:id/bingo", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = bingoExt();
    return ext ? bingoPayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/bingo/lancer", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = bingoExt();
    if (!ext) throw new HttpError(503, "Extension bingo absente du bot");
    const channel = g.channels.cache.get(snowflake(body.channelId, "Salon"));
    if (!channel) throw bad("Salon introuvable");
    const int = (v, name, def) => {
      if (v === undefined || v === null || v === "") return def;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 999999999) throw bad(`${name} invalide`);
      return n;
    };
    try {
      await ext.start(channel, await dropHost(g), {
        number: int(body.number, "Nombre secret"),
        min: int(body.min, "Minimum", 1),
        max: int(body.max, "Maximum", 100),
        prize: body.prize ? String(body.prize).slice(0, 200) : null,
        hints: !!body.hints,
        slowmode: int(body.slowmode, "Mode lent", 0),
      });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
    return bingoPayload(g, ext);
  }, { describe: ({ body, guild }) => `Bingo lancé dans #${guild?.channels.cache.get(body.channelId)?.name ?? body.channelId}` });
  route("POST", "/api/guilds/:id/bingo", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = bingoExt();
    if (!ext) throw new HttpError(503, "Extension bingo absente du bot");
    try {
      await ext.stop(snowflake(body.stop, "Salon"), client.user);
    } catch (err) {
      throw bad(err.message);
    }
    return bingoPayload(g, ext);
  }, { describe: ({ body, guild }) => `Bingo arrêté dans #${guild?.channels.cache.get(body.stop)?.name ?? body.stop}` });

  /* ---------- Quiz ---------- */
  const quizExt = () => (extensions || []).find((e) => e.quiz)?.quiz;
  const quizPayload = async (g, ext) => ({
    available: true,
    questions: ext.questions(g.id),
    games: ext.games(g.id).map((x) => ({ ...x, channel: g.channels.cache.get(x.channelId)?.name ?? null })),
    leaderboard: await Promise.all(ext.leaderboard(g.id, 10).map(async (s) => ({ ...s, user: await userInfo(s.userId) }))),
  });
  const needQuiz = () => {
    const ext = quizExt();
    if (!ext) throw new HttpError(503, "Extension quiz absente du bot");
    return ext;
  };
  const quizTry = (fn) => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
  };
  route("GET", "/api/guilds/:id/quiz", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = quizExt();
    return ext ? quizPayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/quiz/questions", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = needQuiz();
    quizTry(() => (body.remove ? ext.remove(g.id, body.remove) : ext.add(g.id, { q: body.question, answers: body.answers, wrong: body.wrong || [] })));
    return quizPayload(g, ext);
  }, { describe: ({ body }) => (body.remove ? `Question de quiz n°${body.remove} retirée` : `Question de quiz ajoutée : ${String(body.question || "").slice(0, 60)}`) });
  route("POST", "/api/guilds/:id/quiz/lancer", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = needQuiz();
    const channel = g.channels.cache.get(snowflake(body.channelId, "Salon"));
    if (!channel) throw bad("Salon introuvable");
    const host = await dropHost(g);
    quizTry(() => ext.start(channel, host, { count: Number(body.count) || 5, time: Number(body.time) || 30 }));
    return quizPayload(g, ext);
  }, { describe: ({ body, guild }) => `Quiz lancé dans #${guild?.channels.cache.get(body.channelId)?.name ?? body.channelId}` });
  route("POST", "/api/guilds/:id/quiz/arreter", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = needQuiz();
    quizTry(() => ext.stop(snowflake(body.channelId, "Salon")));
    return quizPayload(g, ext);
  }, { describe: () => "Quiz arrêté" });
  route("POST", "/api/guilds/:id/quiz/scores/reset", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = needQuiz();
    ext.resetScores(g.id);
    return quizPayload(g, ext);
  }, { describe: () => "Classement du quiz remis à zéro" });

  /* ---------- Sommes-nous legit ? ---------- */
  const legitExt = () => (extensions || []).find((e) => e.arewelegit)?.arewelegit;
  const legitPayload = (g, ext) => ({
    available: true,
    polls: ext.list(g.id).map((x) => ({ ...x, channel: g.channels.cache.get(x.channelId)?.name ?? null, url: `https://discord.com/channels/${g.id}/${x.channelId}/${x.messageId}` })),
  });
  route("GET", "/api/guilds/:id/arewelegit", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = legitExt();
    return ext ? legitPayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/arewelegit", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = legitExt();
    if (!ext) throw new HttpError(503, "Extension arewelegit absente du bot");
    const channel = g.channels.cache.get(snowflake(body.channelId, "Salon"));
    if (!channel) throw bad("Salon introuvable");
    try {
      await ext.post(channel, body.text ? String(body.text).slice(0, 1000) : null);
    } catch (err) {
      throw bad(err.message);
    }
    return legitPayload(g, ext);
  }, { describe: ({ body, guild }) => `« Sommes-nous legit ? » posté dans #${guild?.channels.cache.get(body.channelId)?.name ?? body.channelId}` });

  /* ---------- Emojis du serveur ---------- */
  const emojisExt = () => (extensions || []).find((e) => e.emojis)?.emojis;
  route("GET", "/api/guilds/:id/emojis", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = emojisExt();
    return ext ? { available: true, ...ext.info(g) } : { available: false };
  });
  route("POST", "/api/guilds/:id/emojis", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = emojisExt();
    if (!ext) throw new HttpError(503, "Extension emojis absente du bot");
    let r;
    try {
      if (body.action === "restaurer") r = await ext.restore(g, { by: "le panneau" });
      else if (body.action === "supprimer") r = await ext.removeAll(g, { type: ["tous", "statiques", "animes"].includes(body.type) ? body.type : "tous", by: "le panneau" });
      else throw new Error("Action inconnue");
    } catch (err) {
      throw bad(err.message);
    }
    return { available: true, result: r, ...ext.info(g) };
  }, { describe: ({ body }) => (body.action === "restaurer" ? "Emojis du serveur remis" : "Emojis du serveur supprimés") });

  /* ---------- Vote de fame ---------- */
  const fameExt = () => (extensions || []).find((e) => e.votefame)?.votefame;
  const famePayload = async (g, ext) => {
    const s = ext.status(g);
    return {
      available: true,
      ...s,
      current: s.current ? { ...s.current, user: await userInfo(s.current.userId), url: `https://discord.com/channels/${g.id}/${s.current.channelId}/${s.current.messageId}` } : null,
      history: await Promise.all(s.history.map(async (h) => ({ ...h, user: await userInfo(h.userId), url: `https://discord.com/channels/${g.id}/${h.channelId}/${h.messageId}` }))),
    };
  };
  const fameTry = async (fn) => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
  };
  route("GET", "/api/guilds/:id/votefame", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = fameExt();
    return ext ? famePayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/votefame", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = fameExt();
    if (!ext) throw new HttpError(503, "Extension vote de fame absente du bot");
    await fameTry(async () => {
      if (body.action === "lancer") {
        const member = body.userId ? await g.members.fetch(snowflake(body.userId, "Membre")).catch(() => null) : null;
        if (body.userId && !member) throw new Error("Ce membre n'est pas sur le serveur.");
        await ext.start(g, { member, by: "le panneau" });
      } else if (body.action === "finir") await ext.finish(g);
      else ext.configure(g, { channelId: body.channelId || undefined, intervalMin: body.intervalMin != null ? Number(body.intervalMin) : undefined, enabled: body.enabled });
    });
    return famePayload(g, ext);
  }, { describe: ({ body }) => (body.action === "lancer" ? "Vote de fame lancé" : body.action === "finir" ? "Vote de fame terminé" : "Vote de fame configuré") });

  /* ---------- Discussion IA ---------- */
  route("GET", "/api/ia", async () => {
    const ext = (extensions || []).find((e) => e.ia)?.ia;
    return ext ? { available: true, ...ext.status() } : { available: false };
  });

  /* ---------- Images IA ---------- */
  const imageExt = () => (extensions || []).find((e) => e.image)?.image;
  route("GET", "/api/guilds/:id/image", async ({ params }) => {
    getGuild(params.id);
    const ext = imageExt();
    return ext ? { available: true, ...ext.status() } : { available: false };
  });
  route("POST", "/api/guilds/:id/image", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = imageExt();
    if (!ext) throw new HttpError(503, "Extension image absente du bot");
    const prompt = String(body.prompt || "").trim().slice(0, 1000);
    if (prompt.length < 3) throw bad("Décris l'image (3 caractères minimum)");
    const channel = g.channels.cache.get(snowflake(body.channelId, "Salon"));
    if (!channel) throw bad("Salon introuvable");
    try {
      const r = await ext.postTo(channel, prompt, ["carre", "paysage", "portrait"].includes(body.format) ? body.format : "carre");
      return { ok: true, ...r, ...ext.status() };
    } catch (err) {
      throw bad(err.message);
    }
  }, { describe: ({ body, guild }) => `Image IA postée dans #${guild?.channels.cache.get(body.channelId)?.name ?? body.channelId} : ${String(body.prompt || "").slice(0, 60)}` });

  /* ---------- Relancer le tirage d'un giveaway (avec bouton Check) ---------- */
  route("POST", "/api/guilds/:id/giveaways/:msg/reroll", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = (extensions || []).find((e) => e.giveawayReroll)?.giveawayReroll;
    if (!ext) throw new HttpError(503, "Extension reroll absente du bot");
    try {
      const r = await ext.reroll(g, snowflake(params.msg), Number(body.count) || 1, "le site");
      return { winners: await Promise.all(r.winners.map((id) => userInfo(id))) };
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
  }, { describe: ({ body }) => `Nouveau tirage de giveaway (${Number(body.count) || 1} gagnant(s))` });

  /* ---------- Check des gagnants de giveaway ---------- */
  route("POST", "/api/guilds/:id/giveaway-check", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = (extensions || []).find((e) => e.giveawayCheck)?.giveawayCheck;
    if (!ext) throw new HttpError(503, "Extension « Check » absente du bot");
    const ids = (Array.isArray(body.userIds) ? body.userIds : []).filter((id) => /^\d{15,22}$/.test(id));
    if (!ids.length) throw bad("Aucun gagnant à vérifier");
    const results = await ext.check(g, ids);
    return { results: await Promise.all(results.map(async (r) => ({ ...r, user: await userInfo(r.userId) }))) };
  });

  /* ---------- Invitations (classement, remise à zéro, bonus) ---------- */
  const invExt = () => (extensions || []).find((e) => e.invitations)?.invitations;
  const invPayload = async (g, ext) => ({
    available: true,
    top: await Promise.all(ext.top(g).map(async (x) => ({ ...x, user: await userInfo(x.id) }))),
  });
  route("GET", "/api/guilds/:id/invitations", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = invExt();
    return ext ? invPayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/invitations", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = invExt();
    if (!ext) throw new HttpError(503, "Extension invitations absente du bot");
    const target = { userId: body.userId ? snowflake(body.userId) : null, roleId: body.roleId ? snowflake(body.roleId) : null };
    if (!target.userId && !target.roleId) throw bad("Choisis un membre ou un rôle");
    try {
      if (body.action === "reset") await ext.reset(g, target);
      else if (body.action === "add") await ext.add(g, target, Number(body.amount));
      else throw new Error("Action inconnue");
    } catch (err) {
      throw bad(err.message);
    }
    return invPayload(g, ext);
  }, { describe: ({ body }) => (body.action === "reset" ? "Invitations remises à zéro" : `Invitations bonus : ${body.amount}`) });

  /* ---------- Sondages ---------- */
  const pollExt = () => (extensions || []).find((e) => e.sondage)?.sondage;
  route("GET", "/api/guilds/:id/sondages", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = pollExt();
    return ext ? { available: true, polls: ext.list(g.id) } : { available: false };
  });
  route("POST", "/api/guilds/:id/sondages", async ({ params, body, session }) => {
    const g = getGuild(params.id);
    const ext = pollExt();
    if (!ext) throw new HttpError(503, "Extension sondage absente du bot");
    try {
      if (body.action === "terminer") await ext.finish(String(body.messageId || ""));
      else
        await ext.create(g, {
          channelId: snowflake(body.channelId),
          question: body.question,
          choices: Array.isArray(body.choices) ? body.choices.slice(0, 10) : [],
          durationMs: ext.parseDuration(body.duration),
          multi: !!body.multi,
        });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
    return { available: true, polls: ext.list(g.id) };
  }, { describe: ({ body }) => (body.action === "terminer" ? "Sondage terminé" : `Sondage lancé : ${String(body.question || "").slice(0, 80)}`) });

  /* ---------- Absences du staff ---------- */
  const absExt = () => (extensions || []).find((e) => e.absences)?.absences;
  const absPayload = async (g, ext) => {
    const s = ext.status(g);
    const ids = [...new Set(s.absences.map((a) => a.userId))];
    const users = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await userInfo(id)])));
    return { available: true, ...s, absences: s.absences.map((a) => ({ ...a, user: users[a.userId] })) };
  };
  route("GET", "/api/guilds/:id/absences", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = absExt();
    return ext ? absPayload(g, ext) : { available: false };
  });
  route("GET", "/api/guilds/:id/absences/apercu", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = absExt();
    if (!ext) throw new HttpError(503, "Extension absences absente du bot");
    const png = await ext.render(g);
    if (!png) throw new HttpError(503, "Dessin indisponible");
    return { image: `data:image/png;base64,${png.toString("base64")}` };
  });
  route("POST", "/api/guilds/:id/absences", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = absExt();
    if (!ext) throw new HttpError(503, "Extension absences absente du bot");
    try {
      if (body.action === "ajouter") ext.add(g, { userId: snowflake(body.userId), from: body.from, to: body.to || null, reason: body.reason });
      else if (body.action === "retirer") ext.remove(g, { id: String(body.id || "") });
      else if (body.action === "rafraichir") await ext.refresh(g);
      else {
        ext.configure(g, { channelId: body.channelId ?? undefined, roleId: body.roleId ?? undefined, themeUserId: body.themeUserId ?? undefined });
        await ext.refresh(g);
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
    return absPayload(g, ext);
  }, { describe: ({ body }) => ({ ajouter: "Absence ajoutée", retirer: "Absence retirée", rafraichir: "Tableau des absences mis à jour" })[body.action] || "Absences du staff configurées" });

  /* ---------- Suggestions ---------- */
  const suggExt = () => (extensions || []).find((e) => e.suggestions)?.suggestions;
  const suggPayload = async (g, ext) => {
    const st = ext.status(g);
    const ids = [...new Set(st.suggestions.map((x) => x.authorId))];
    const users = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await userInfo(id)])));
    return { available: true, ...st, suggestions: st.suggestions.map((x) => ({ ...x, author: users[x.authorId], url: `https://discord.com/channels/${g.id}/${x.channelId}/${x.messageId}` })) };
  };
  route("GET", "/api/guilds/:id/suggestions", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = suggExt();
    return ext ? suggPayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/suggestions", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = suggExt();
    if (!ext) throw new HttpError(503, "Extension suggestions absente du bot");
    try {
      if (body.action === "accepter" || body.action === "refuser") await ext.decide(g, snowflake(body.messageId), body.action === "accepter" ? "accepted" : "refused", { reason: body.reason, by: g.ownerId });
      else ext.configure(g, { channelId: body.channelId ?? undefined, roleId: body.roleId ?? undefined, auto: body.auto ?? undefined });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
    return suggPayload(g, ext);
  }, { describe: ({ body }) => ({ accepter: "Suggestion acceptée", refuser: "Suggestion refusée" })[body.action] || "Suggestions réglées" });

  /* ---------- Annonces programmées ---------- */
  const annExt = () => (extensions || []).find((e) => e.annonces)?.annonces;
  route("GET", "/api/guilds/:id/annonces", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = annExt();
    return ext ? { available: true, ...ext.status(g) } : { available: false };
  });
  route("POST", "/api/guilds/:id/annonces", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = annExt();
    if (!ext) throw new HttpError(503, "Extension annonces absente du bot");
    try {
      if (body.action === "supprimer") ext.remove(g, String(body.id || ""));
      else if (body.action === "envoyer") await ext.send(g, String(body.id || ""));
      else
        ext.schedule(g, {
          channelId: snowflake(body.channelId),
          content: String(body.content || ""),
          when: String(body.when || ""),
          repeat: String(body.repeat || "none"),
          title: body.title ? String(body.title) : null,
          color: body.color ? String(body.color) : null,
          image: body.image ? String(body.image) : null,
          mention: body.mention ? String(body.mention) : null,
          by: g.ownerId,
        });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
    return { available: true, ...ext.status(g) };
  }, { describe: ({ body }) => ({ supprimer: "Annonce supprimée", envoyer: "Annonce envoyée" })[body.action] || "Annonce programmée" });

  /* ---------- Réactions automatiques sur les images ---------- */
  const arExt = () => (extensions || []).find((e) => e.autoreact)?.autoreact;
  const arPayload = (g, ext) => ({
    available: true,
    ...ext.status(g),
    serverEmojis: [...g.emojis.cache.values()].slice(0, 200).map((e) => ({ raw: `<${e.animated ? "a" : ""}:${e.name}:${e.id}>`, name: e.name, image: e.imageURL({ size: 64 }) })),
  });
  route("GET", "/api/guilds/:id/autoreact", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = arExt();
    return ext ? arPayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/autoreact", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = arExt();
    if (!ext) throw new HttpError(503, "Extension réactions automatiques absente du bot");
    try {
      if (body.action === "retirer") ext.remove(g, snowflake(body.channelId));
      else ext.set(g, snowflake(body.channelId), String(body.emojis || ""));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
    return arPayload(g, ext);
  }, { describe: ({ body }) => (body.action === "retirer" ? "Réactions automatiques retirées" : "Réactions automatiques réglées") });

  /* ---------- Bienvenue vocale ---------- */
  const bvExt = () => (extensions || []).find((e) => e.bienvenueVocal)?.bienvenueVocal;
  const bvPayload = (g, ext) => ({
    available: true,
    ...ext.status(g),
    voiceChannels: [...g.channels.cache.values()]
      .filter((c) => c.isVoiceBased?.())
      .sort((a, b) => a.rawPosition - b.rawPosition)
      .map((c) => ({ id: c.id, name: c.name, members: c.members.filter((m) => !m.user.bot).size })),
  });
  route("GET", "/api/guilds/:id/bienvenue-vocal", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = bvExt();
    return ext ? bvPayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/bienvenue-vocal", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = bvExt();
    if (!ext) throw new HttpError(503, "Extension bienvenue vocale absente du bot");
    try {
      if (body.action === "tester") ext.test(g, snowflake(body.channelId));
      else ext.configure(g, { enabled: body.enabled, cooldownMin: body.cooldownMin, ignored: Array.isArray(body.ignored) ? body.ignored.map(String) : undefined });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
    return bvPayload(g, ext);
  }, { describe: ({ body }) => (body.action === "tester" ? "Bienvenue vocale jouée" : "Bienvenue vocale réglée") });

  /* ---------- Compteur infini ---------- */
  const countExt = () => (extensions || []).find((e) => e.compteur)?.compteur;
  const countPayload = async (g, ext) => {
    const s = ext.status(g);
    return { available: true, ...s, leaderboard: await Promise.all(s.leaderboard.map(async (x) => ({ ...x, user: await userInfo(x.userId) }))) };
  };
  route("GET", "/api/guilds/:id/compteur", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = countExt();
    return ext ? countPayload(g, ext) : { available: false };
  });
  route("POST", "/api/guilds/:id/compteur", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = countExt();
    if (!ext) throw new HttpError(503, "Extension compteur absente du bot");
    try {
      if (body.resetScores) ext.resetScores(g.id);
      else if (body.resetCount) await ext.resetCount(g, { scores: !!body.withScores });
      else {
        const before = ext.status(g);
        ext.configure(g, { channelId: body.channelId || undefined, enabled: body.enabled, current: body.current ?? undefined, allowTwice: body.allowTwice });
        const after = ext.status(g);
        if (after.enabled && (!before.enabled || before.channelId !== after.channelId)) await ext.announce(g);
      }
    } catch (err) {
      throw bad(err.message);
    }
    return countPayload(g, ext);
  }, { describe: ({ body }) => (body.resetCount ? "Compteur infini remis à 0" : body.resetScores ? "Classement du compteur remis à zéro" : body.current != null ? `Compteur remis à ${body.current}` : "Compteur infini configuré") });

  /* ---------- Règlement & hiérarchie ---------- */
  const extFor = (command) => (extensions || []).find((e) => e.handles?.(command));
  const KINDS = { reglement: "reglementdefinir", hierarchie: "hierarchiedefinir" };
  const docExt = (kind) => {
    if (!KINDS[kind]) throw new HttpError(404, "Page introuvable");
    const ext = extFor(KINDS[kind]);
    if (!ext) throw new HttpError(503, "Extension règlement / hiérarchie absente du bot");
    return ext;
  };
  // Aperçu façon Discord + noms des membres mentionnés (pour l'afficher sur le site)
  const previewOf = async (ext, kind, g) => {
    const messages = await ext[kind].render(g);
    if (!messages) return { preview: null, mentions: {} };
    const preview = messages.map(serialize);
    const ids = new Set(JSON.stringify(preview).match(/<@!?(\d{15,22})>/g)?.map((m) => m.replace(/\D/g, "")) ?? []);
    const mentions = Object.fromEntries([...ids].map((id) => [id, g.members.cache.get(id)?.displayName ?? client.users.cache.get(id)?.username ?? "membre"]));
    return { preview, mentions };
  };
  route("GET", "/api/guilds/:id/doc/:kind", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = docExt(params.kind);
    const doc = ext[params.kind];
    return { value: doc.get(g.id), ...(await previewOf(ext, params.kind, g)), suggestion: doc.suggest ? doc.suggest(g) : null };
  });
  route("POST", "/api/guilds/:id/doc/:kind", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = docExt(params.kind);
    if (body.clear) {
      ext[params.kind].clear(g.id);
      return { value: null, preview: null, mentions: {} };
    }
    try {
      const value = ext[params.kind].set(g, body, undefined);
      return { value, ...(await previewOf(ext, params.kind, g)) };
    } catch (err) {
      throw bad(err.message);
    }
  }, { describe: ({ params, body }) => `${params.kind === "reglement" ? "Règlement" : "Hiérarchie"} ${body.clear ? "supprimé(e)" : "enregistré(e)"}` });
  route("POST", "/api/guilds/:id/doc/:kind/publier", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = docExt(params.kind);
    const ch = textChannel(g, body.channelId);
    if (!ch) throw bad("Choisis un salon");
    try {
      const msg = await ext.post(params.kind, ch);
      return { ok: true, url: msg?.url ?? null };
    } catch (err) {
      throw bad(err.rawError?.message || err.message);
    }
  }, { describe: ({ params, body, guild }) => `${params.kind === "reglement" ? "Règlement" : "Hiérarchie"} publié(e) dans ${chName(guild, body.channelId)}` });

  /* ---------- Salons cachés (/hide) ---------- */
  route("GET", "/api/guilds/:id/hidden", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = extFor("hide");
    if (!ext) return { available: false, hidden: [] };
    return { available: true, hidden: ext.hiddenChannels(g) };
  });
  route("POST", "/api/guilds/:id/hidden", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = extFor("hide");
    if (!ext) throw new HttpError(503, "Extension /hide absente du bot");
    const ch = g.channels.cache.get(snowflake(body.channelId, "Salon"));
    if (!ch?.permissionOverwrites) throw bad("Salon introuvable");
    const role = body.roleId ? g.roles.cache.get(snowflake(body.roleId, "Rôle")) : null;
    try {
      await ext.setHidden(ch, !!body.hidden, { role, reason: body.reason ? String(body.reason).slice(0, 300) : "depuis le site" });
    } catch (err) {
      throw bad(err.rawError?.message || err.message);
    }
    // Le cache se met à jour un peu après (événement Discord) : on corrige la liste tout de suite
    const list = ext.hiddenChannels(g).filter((c) => c.id !== ch.id);
    if (body.hidden) list.push({ id: ch.id, name: ch.name, type: ch.type, category: ch.parent?.name ?? null });
    return { ok: true, hidden: list };
  }, { describe: ({ body, guild }) => `${chName(guild, body.channelId)} ${body.hidden ? "caché" : "rendu visible"}` });

  /* ---------- Rôle soutien (/akira dans le statut) ---------- */
  const soutienExt = () => {
    const ext = (extensions || []).find((e) => e.soutien);
    if (!ext) throw new HttpError(503, "Extension soutien absente du bot");
    return ext.soutien;
  };
  route("GET", "/api/guilds/:id/soutien", ({ params }) => {
    const g = getGuild(params.id);
    const ext = (extensions || []).find((e) => e.soutien);
    return ext ? { available: true, ...ext.soutien.summary(g) } : { available: false };
  });
  route("POST", "/api/guilds/:id/soutien", ({ params, body }) => {
    const g = getGuild(params.id);
    if (body.roleId) snowflake(body.roleId, "Rôle");
    try {
      return soutienExt().set(g, body);
    } catch (err) {
      throw bad(err.message);
    }
  }, { describe: ({ body }) => ("enabled" in body ? `Rôle soutien ${body.enabled ? "activé" : "désactivé"}` : "Réglages du rôle soutien modifiés") });
  route("POST", "/api/guilds/:id/soutien/verifier", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = soutienExt();
    const r = await ext.scan(g);
    return { ...r, ...ext.summary(g) };
  }, { describe: ({ result }) => `Rôle soutien vérifié : ${result.added} donné(s), ${result.removed} retiré(s)` });

  /* ---------- Rôle qui peut lancer des giveaways ---------- */
  const gwRoleExt = () => (extensions || []).find((e) => e.giveawayRole)?.giveawayRole;
  route("GET", "/api/guilds/:id/giveaway-role", ({ params }) => {
    const g = getGuild(params.id);
    const ext = gwRoleExt();
    return ext ? { available: true, ...ext.get(g) } : { available: false };
  });
  route("POST", "/api/guilds/:id/giveaway-role", ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = gwRoleExt();
    if (!ext) throw new HttpError(503, "Extension absente du bot");
    const roleId = body.roleId ? snowflake(body.roleId, "Rôle") : null;
    if (roleId && !g.roles.cache.has(roleId)) throw bad("Rôle introuvable");
    ext.set(g, roleId);
    return { available: true, ...ext.get(g) };
  }, { describe: ({ result }) => `Giveaways réservés à ${result?.roleName ? `@${result.roleName}` : "« Gérer le serveur »"}` });

  /* ---------- Latence ---------- */
  const latence = require("./latence.js").get(client);
  const latencePayload = () => ({ limits: latence.limits, summary: latence.summary(60), samples: latence.samples() });
  route("GET", "/api/latence", () => latencePayload());
  route("POST", "/api/latence/mesurer", async () => {
    await latence.sample();
    return latencePayload();
  });

  /* ---------- Sauvegarde automatique dans un salon Discord ---------- */
  const svgExt = () => (extensions || []).find((e) => e.sauvegardeDiscord)?.sauvegardeDiscord;
  svgExt()?.setFlush(() => {
    flush?.();
    storage.flushAll();
  });
  const svgNeed = () => {
    const ext = svgExt();
    if (!ext) throw new HttpError(503, "Extension sauvegarde Discord absente du bot");
    return ext;
  };
  const svgRun = async (fn) => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
  };
  route("GET", "/api/sauvegarde-discord", async () => {
    const ext = svgExt();
    if (!ext) return { available: false };
    const st = ext.status();
    let backups = [];
    let listError = null;
    if (!st.disabledByEnv) {
      try {
        backups = (await ext.list()).map(({ url, ...b }) => b);
      } catch (err) {
        listError = err.message;
      }
    }
    return { available: true, ...st, backups, listError };
  });
  route("POST", "/api/sauvegarde-discord", ({ body }) => svgRun(() => ({ available: true, ...svgNeed().configure(body || {}) })), {
    describe: ({ body }) => ("enabled" in body ? `Sauvegarde Discord ${body.enabled ? "activée" : "coupée"}` : "Sauvegarde Discord : réglages modifiés"),
  });
  route("POST", "/api/sauvegarde-discord/maintenant", () => svgRun(() => svgNeed().backupNow("manuel", { force: true })), {
    describe: () => "Sauvegarde envoyée dans Discord",
  });
  route("POST", "/api/sauvegarde-discord/restaurer", ({ body }) => svgRun(async () => ({ ok: true, ...(await svgNeed().restoreFrom(snowflake(body.messageId, "Sauvegarde"))) })), {
    describe: ({ result }) => `Restauration de la sauvegarde Discord du ${result?.createdAt ?? "?"}`,
  });

  /* ---------- Rôles automatiques à l'arrivée ---------- */
  const autoroleExt = () => {
    const ext = (extensions || []).find((e) => e.autorole)?.autorole;
    if (!ext) throw new HttpError(503, "Extension rôles automatiques absente du bot");
    return ext;
  };
  route("GET", "/api/guilds/:id/autorole", ({ params }) => {
    const g = getGuild(params.id);
    const ext = (extensions || []).find((e) => e.autorole)?.autorole;
    return ext ? { available: true, ...ext.get(g) } : { available: false };
  });
  route("POST", "/api/guilds/:id/autorole", ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = autoroleExt();
    if ("enabled" in body) ext.setEnabled(g, body.enabled);
    if (body.add) {
      const role = g.roles.cache.get(snowflake(body.add, "Rôle"));
      if (!role) throw bad("Rôle introuvable");
      try {
        ext.add(g, role, body.kind === "bots" ? "bots" : "humans");
      } catch (err) {
        throw bad(err.message);
      }
    }
    if (body.remove) ext.remove(g, snowflake(body.remove, "Rôle"));
    return { available: true, ...ext.get(g) };
  }, {
    describe: ({ body, guild }) => {
      const name = (id) => `@${guild?.roles.cache.get(id)?.name ?? id}`;
      if (body.add) return `Rôle automatique ajouté : ${name(body.add)}${body.kind === "bots" ? " (bots)" : ""}`;
      if (body.remove) return `Rôle automatique retiré : ${name(body.remove)}`;
      return `Rôles automatiques ${body.enabled ? "activés" : "désactivés"}`;
    },
  });

  /* ---------- Mutes temporaires ---------- */
  const tempmuteExt = () => {
    const ext = (extensions || []).find((e) => e.tempmute)?.tempmute;
    if (!ext) throw new HttpError(503, "Extension mute temporaire absente du bot");
    return ext;
  };
  const tempmuteList = async (g) =>
    Promise.all(tempmuteExt().list(g).map(async (e) => ({ ...e, user: await userInfo(e.userId), byUser: await userInfo(e.by) })));
  route("GET", "/api/guilds/:id/tempmutes", async ({ params }) => {
    const g = getGuild(params.id);
    if (!(extensions || []).some((e) => e.tempmute)) return { available: false };
    return { available: true, list: await tempmuteList(g) };
  });
  route("POST", "/api/guilds/:id/tempmutes", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = tempmuteExt();
    try {
      if (body.remove) await ext.remove(g, snowflake(body.remove, "Membre"), client.user);
      else if (body.add) {
        const duree = String(body.duree ?? "").slice(0, 30);
        const raison = body.raison ? String(body.raison).slice(0, 400) : null;
        await ext.add(g, snowflake(body.add, "Membre"), duree, raison, client.user);
      } else throw new Error("Rien à faire");
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw bad(err.message);
    }
    return { available: true, list: await tempmuteList(g) };
  }, {
    describe: ({ body }) => (body.remove ? `Mute temporaire levé : ${body.remove}` : `Mute temporaire (${body.duree}) : ${body.add}`),
  });

  /* ---------- Avis des tickets ---------- */
  const avisExt = () => (extensions || []).find((e) => e.avis);
  route("GET", "/api/guilds/:id/avis", async ({ params }) => {
    const g = getGuild(params.id);
    const ext = avisExt();
    if (!ext) return { available: false };
    const s = ext.avis.summary(g.id);
    const names = Object.fromEntries(
      await Promise.all([...new Set(s.reviews.flatMap((r) => [r.userId, r.claimedBy]).filter(Boolean))].map(async (id) => [id, await userInfo(id)]))
    );
    return {
      available: true,
      ...s,
      logChannel: logger.channelsOf(g.id).avis ?? null,
      reviews: s.reviews.map((r) => ({ ...r, user: names[r.userId] ?? null, claimedByName: r.claimedBy ? names[r.claimedBy]?.name ?? null : null })),
    };
  });
  route("POST", "/api/guilds/:id/avis", async ({ params, body }) => {
    const g = getGuild(params.id);
    const ext = avisExt();
    if (!ext) throw new HttpError(503, "Extension avis absente du bot");
    ext.avis.setEnabled(g.id, !!body.enabled);
    return { ok: true };
  }, { describe: ({ body }) => `Avis des tickets ${body.enabled ? "activés" : "désactivés"}` });

  registerFeatures({ route, client, store, storage, getGuild, userInfo, bad, HttpError, dataDir, flushBot: flush, snowflake, pushRestore: (backup) => svgExt()?.pushBackup(backup) });

  /* ---------- Historique des actions ---------- */
  const chName = (g, id) => (id ? `#${g?.channels.cache.get(id)?.name ?? id}` : "aucun salon");
  const DESCRIBE = {
    "/api/guilds/:id/protections": ({ body }) => `${body.key} ${body.value ? "activé" : "désactivé"}`,
    "/api/guilds/:id/logs": ({ body, guild }) => `Logs « ${body.type} » → ${body.channelId ? chName(guild, body.channelId) : "désactivés"}`,
    "/api/guilds/:id/whitelist": ({ body }) => `Liste blanche : ${body.action === "add" ? "ajout" : "retrait"} de ${body.userId}`,
    "/api/guilds/:id/insults": ({ body }) => `Mot interdit ${body.action === "add" ? "ajouté" : "retiré"} : ${body.word}`,
    "/api/guilds/:id/welcome": ({ body }) => `Réglages des ${body.type === "depart" ? "départs" : "arrivées"} modifiés`,
    "/api/guilds/:id/levels": () => "Réglages des niveaux modifiés",
    "/api/guilds/:id/economy": () => "Réglages de l'économie modifiés",
    "/api/guilds/:id/send": ({ body, guild }) => `Message envoyé dans ${chName(guild, body.channelId)}`,
    "/api/guilds/:id/leave": () => "Le bot a quitté le serveur",
    "/api/presence": ({ body }) => (body.reset ? "Statut automatique rétabli" : `Statut : ${body.status}${body.text ? ` — ${body.type} ${body.text}` : ""}`),
    "/api/commands/reload": () => "Commandes slash rechargées",
    "/api/stop": () => "Arrêt du bot",
    "/api/guilds/:id/commands/run": ({ body, result, guild }) => {
      const opts = Object.entries(body.options || {})
        .map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`)
        .join(", ");
      return `${result.command}${opts ? ` (${opts})` : ""} dans ${chName(guild, body.channelId)}${result.error ? ` — ❌ ${result.error}` : ""}`;
    },
  };
  function recordAction(r, { params, body, result, ip }) {
    if (r.audit === false) return;
    const guild = params.id ? client.guilds.cache.get(params.id) : null;
    let action;
    try {
      action = (r.describe || DESCRIBE[r.pattern])?.({ params, body, result, guild }) ?? `${r.method} ${r.pattern}`;
    } catch {
      action = r.pattern;
    }
    storage.history.add({ guildId: guild?.id ?? null, guild: guild?.name ?? null, action: String(action).slice(0, 500), ip, error: !!result?.error });
  }

  /* ---------- Temps réel (Server-Sent Events) ---------- */
  const eventClients = new Set();
  function openEvents(req, res) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    });
    const push = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const client_ = { push };
    eventClients.add(client_);
    push("status", status());
    const ping = setInterval(() => res.write(": ping\n\n"), 25000);
    req.on("close", () => {
      clearInterval(ping);
      eventClients.delete(client_);
    });
  }
  logListeners.add((line) => broadcast("log", line));
  function broadcast(event, payload) {
    for (const c of eventClients) c.push(event, payload);
  }
  setInterval(() => {
    if (!eventClients.size) return;
    const s = status();
    for (const c of eventClients) c.push("status", s);
  }, 5000).unref();

  /* ---------- Statistiques par jour (graphiques) ---------- */
  const { Events } = discord;
  client.on(Events.MessageCreate, (m) => {
    if (m.guild && !m.author?.bot && !m.system) storage.stats.bump(m.guild.id, "messages");
  });
  client.on(Events.GuildMemberAdd, (m) => storage.stats.bump(m.guild.id, "joins"));
  client.on(Events.GuildMemberRemove, (m) => storage.stats.bump(m.guild.id, "leaves"));
  const snapshotMembers = () => {
    for (const g of client.guilds.cache.values()) storage.stats.setMembers(g.id, g.memberCount);
    storage.stats.prune();
  };
  client.once(Events.ClientReady, snapshotMembers);
  setInterval(snapshotMembers, 3600e3).unref();

  /* ---------- Serveur HTTP ---------- */
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://panel.local");
    try {
      if (req.method === "GET" && STATIC[url.pathname]) {
        const [name, type] = STATIC[url.pathname];
        return send(res, 200, fs.readFileSync(path.join(PUBLIC_DIR, name)), {
          "Content-Type": type,
          "Content-Security-Policy": CSP,
          "Cache-Control": "no-cache",
        });
      }
      if (!url.pathname.startsWith("/api/")) return send(res, 404, "Page introuvable");

      // Protection CSRF : toutes les requêtes API doivent venir de notre page
      // Simple « je suis réveillé » (pour l'anti-veille et les services comme UptimeRobot)
      if (url.pathname === "/api/ping") return send(res, 200, { ok: true });
      const isEvents = url.pathname === "/api/events" && req.method === "GET";
      if (req.headers["x-panel"] !== "1" && !isEvents) throw new HttpError(403, "Requête refusée");

      if (url.pathname === "/api/login" && req.method === "POST") {
        const ip = clientIp(req);
        if (tooManyAttempts(ip)) throw new HttpError(429, "Trop d'essais, réessaie dans 15 minutes");
        const body = await readBody(req);
        if (typeof body.password !== "string" || !crypto.timingSafeEqual(sha(body.password), passwordHash)) {
          recordFailure(ip);
          console.warn(`[Panneau] Mot de passe incorrect (IP ${ip})`);
          throw new HttpError(401, "Mot de passe incorrect");
        }
        attempts.delete(ip);
        const token = crypto.randomBytes(32).toString("hex");
        sessions.add(token, Date.now() + SESSION_TTL);
        const secure = req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted ? "; Secure" : "";
        console.log(`[Panneau] Connexion au panneau (IP ${ip})`);
        return send(res, 200, { ok: true }, {
          "Set-Cookie": `panel_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}${secure}`,
        });
      }
      if (url.pathname === "/api/logout" && req.method === "POST") {
        const t = readCookie(req, "panel_session");
        if (t) sessions.remove(t);
        return send(res, 200, { ok: true }, { "Set-Cookie": "panel_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" });
      }
      if (!isAuthed(req)) throw new HttpError(401, "Non connecté");
      if (url.pathname === "/api/events" && req.method === "GET") return openEvents(req, res);

      // Hors ligne, le bot ne peut rien faire sur Discord
      if (req.method === "POST" && !client.isReady() && (url.pathname.startsWith("/api/guilds/") || url.pathname === "/api/commands/reload")) {
        throw new HttpError(409, "Le bot est hors ligne : remets-le en ligne depuis le tableau de bord");
      }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = url.pathname.match(r.re);
        if (!m) continue;
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        const body = req.method === "POST" ? await readBody(req, r.maxBody) : {};
        const result = await r.handler({ params, body, query: url.searchParams });
        if (req.method === "POST") recordAction(r, { params, body, result, ip: clientIp(req) });
        if (r.download) {
          return send(res, 200, JSON.stringify(result), {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="${r.download()}"`,
          });
        }
        return send(res, 200, result);
      }
      throw new HttpError(404, "Route inconnue");
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      // Erreur Discord ou autre : on la montre au panneau sans faire planter le bot
      console.error("[Panneau] Erreur :", err.message);
      return send(res, 500, { error: err.rawError?.message || err.message || "Erreur interne" });
    }
  });

  const port = Number(process.env.PANEL_PORT || process.env.SERVER_PORT || process.env.PORT || 3000);
  server.on("error", (err) => {
    console.error(`[Panneau] Impossible de démarrer le panneau sur le port ${port} : ${err.message}`);
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(`🖥️  Panneau web en ligne sur le port ${port} (http://localhost:${port})`);
    if (generated) {
      console.log(`🔑 Mot de passe du panneau : ${password}`);
      console.log(`   (enregistré dans ${file} — mets PANEL_PASSWORD=... dans .env pour choisir le tien)`);
    }
  });

  setInterval(() => sessions.purge(), 3600e3).unref();

  /* ---------- Anti-veille (Render gratuit) ----------
   * Sur la formule gratuite, Render endort le service après 15 minutes sans visite,
   * ce qui déconnecte le bot de Discord. On visite donc notre propre adresse toutes les 10 minutes.
   * Render donne cette adresse dans RENDER_EXTERNAL_URL. KEEP_AWAKE=0 pour désactiver,
   * ou KEEP_AWAKE_URL=https://... pour une autre adresse (autre hébergeur). */
  const awakeUrl = process.env.KEEP_AWAKE === "0" ? null : process.env.KEEP_AWAKE_URL || process.env.RENDER_EXTERNAL_URL;
  if (awakeUrl) {
    const target = awakeUrl.replace(/\/+$/, "") + "/api/ping";
    let failures = 0;
    const ping = async () => {
      try {
        const r = await fetch(target, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if (failures) console.log("[Anti-veille] De nouveau joignable.");
        failures = 0;
      } catch (err) {
        if (++failures === 1 || failures % 6 === 0) console.warn(`[Anti-veille] Impossible de joindre ${target} : ${err.message}`);
      }
    };
    setInterval(ping, 10 * 60e3).unref();
    setTimeout(ping, 60e3).unref();
    console.log(`☕ Anti-veille actif : visite de ${target} toutes les 10 minutes.`);
  }

  return {
    presence: () => (forcedPresence ? forcedPresence.presence : null),
    startOffline: () => power.offline,
    server,
  };
};
