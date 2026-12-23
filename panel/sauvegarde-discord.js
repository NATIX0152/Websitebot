/*
 * Sauvegarde des données du bot dans un salon Discord privé.
 *
 * Sur un hébergeur gratuit (Render…), le disque est effacé à chaque redémarrage :
 * le bot envoie donc régulièrement le contenu de data/ (compressé) dans un salon privé
 * et le récupère tout seul au démarrage suivant.
 *
 * Ce fichier ne dépend pas de discord.js : il est aussi utilisé au démarrage, avant que
 * le bot soit connecté (voir restaurer-depuis-discord.js).
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const MARK = "[sauvegarde-bot]"; // repère dans le sujet du salon (permet de le retrouver)
const CHANNEL_NAME = "sauvegarde-bot";
const FILE_RE = /^sauvegarde-bot-[\w-]+\.json\.gz$/;
const STATE_FILE = ".sauvegarde-discord.json"; // propre à cette machine, jamais sauvegardé
const MAX_UPLOAD = 9.5 * 1024 * 1024; // limite des fichiers envoyés par un bot (10 Mo)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const apiBase = () => (process.env.DISCORD_API_BASE || "https://discord.com/api").replace(/\/$/, "") + "/v10";

async function call(token, method, route, { json, form } = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const headers = { Authorization: `Bot ${token}`, "User-Agent": "DiscordBot (sauvegarde-bot, 1.0)" };
    if (json) headers["Content-Type"] = "application/json";
    const res = await fetch(apiBase() + route, {
      method,
      headers,
      body: json ? JSON.stringify(json) : form ? form() : undefined,
      signal: AbortSignal.timeout(30000),
    });
    if (res.status === 429) {
      const b = await res.json().catch(() => ({}));
      await sleep(Math.min(15, Number(b.retry_after) || 1) * 1000 + 100);
      continue;
    }
    if (res.status === 204) return null;
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(body?.message || `Discord a répondu ${res.status}`);
      err.status = res.status;
      err.code = body?.code;
      throw err;
    }
    return body;
  }
  throw new Error("Discord limite les requêtes : réessaie dans un moment");
}

const isBackupChannel = (ch) => ch && ch.type === 0 && (String(ch.topic || "").includes(MARK) || ch.name === CHANNEL_NAME);

/**
 * Cherche le salon de sauvegarde : d'abord celui imposé (SAUVEGARDE_SALON_ID) ou connu,
 * sinon dans tous les serveurs du bot. S'il y en a plusieurs (un par serveur…), on prend
 * celui qui a la sauvegarde la plus récente.
 *
 * Important : une erreur de Discord (limite, délai, panne) n'est PAS prise pour « pas de salon » :
 * sinon le bot démarrerait vide, créerait un nouveau salon et y enverrait des données vides.
 */
async function findChannel(token, { channelId } = {}) {
  const forced = process.env.SAUVEGARDE_SALON_ID?.trim();
  if (forced) {
    const ch = await call(token, "GET", `/channels/${forced}`);
    if (ch && ch.type === 0) return ch;
    throw new Error(`SAUVEGARDE_SALON_ID=${forced} n'est pas un salon textuel`);
  }
  const candidates = new Map();
  if (channelId) {
    const ch = await call(token, "GET", `/channels/${channelId}`).catch((err) => {
      if ([403, 404].includes(err.status)) return null; // salon supprimé ou plus accessible
      throw err;
    });
    if (ch && ch.type === 0) candidates.set(ch.id, ch);
  }
  const guilds = (await call(token, "GET", "/users/@me/guilds")) || [];
  for (const g of guilds) {
    const channels = await call(token, "GET", `/guilds/${g.id}/channels`).catch((err) => {
      if ([403, 404].includes(err.status)) return [];
      throw err;
    });
    for (const c of channels || []) if (isBackupChannel(c)) candidates.set(c.id, { ...c, guild_id: c.guild_id || g.id });
  }
  const list = [...candidates.values()];
  if (list.length <= 1) return list[0] || null;
  // Plusieurs salons : celui dont la meilleure sauvegarde est la plus récente
  const me = await call(token, "GET", "/users/@me");
  let best = null;
  let bestAt = -1;
  for (const ch of list) {
    const backups = await listBackups(token, ch.id, me.id, 50).catch(() => []);
    const top = pickBest(backups);
    const at = top ? Date.parse(top.createdAt) : 0;
    if (at > bestAt) {
      best = ch;
      bestAt = at;
    }
  }
  return best;
}

/** Lit les infos glissées dans le message (« -# … » en bas du message). */
function parseMeta(content) {
  const m = String(content || "").match(/`sauvegarde:([^`]+)`/);
  if (!m) return {};
  try {
    return JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

/** Les sauvegardes présentes dans le salon, de la plus récente à la plus ancienne. */
async function listBackups(token, channelId, botId, limit = 50) {
  const msgs = (await call(token, "GET", `/channels/${channelId}/messages?limit=${limit}`)) || [];
  const out = [];
  for (const m of msgs) {
    if (botId && m.author?.id !== botId) continue;
    const file = (m.attachments || []).find((a) => FILE_RE.test(a.filename));
    if (!file) continue;
    const meta = parseMeta(m.content);
    out.push({
      messageId: m.id,
      url: file.url,
      filename: file.filename,
      size: file.size,
      postedAt: m.timestamp,
      createdAt: meta.createdAt || m.timestamp,
      files: meta.files ?? null,
      bytes: meta.bytes ?? null,
      instance: meta.instance || null,
      reason: meta.reason || null,
    });
  }
  out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return out;
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`Téléchargement impossible (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const json = zlib.gunzipSync(buf).toString("utf8");
  return JSON.parse(json);
}

function pack(backup) {
  return zlib.gzipSync(Buffer.from(JSON.stringify(backup)), { level: 9 });
}

async function upload(token, channelId, backup, { instance, reason } = {}) {
  const buf = pack(backup);
  if (buf.length > MAX_UPLOAD) {
    throw new Error(`Sauvegarde trop grosse pour Discord (${(buf.length / 1048576).toFixed(1)} Mo, max 9,5 Mo)`);
  }
  const stamp = backup.createdAt.slice(0, 19).replace(/[:T]/g, "-");
  const filename = `sauvegarde-bot-${stamp}.json.gz`;
  const files = Object.keys(backup.files).length;
  const meta = Buffer.from(JSON.stringify({ createdAt: backup.createdAt, files, bytes: backup.size, instance, reason })).toString("base64url");
  const when = Math.floor(Date.parse(backup.createdAt) / 1000);
  const label = { auto: "automatique", arret: "avant l'arrêt du bot", manuel: "manuelle" }[reason] || "automatique";
  const content =
    `💾 **Sauvegarde ${label}** — <t:${when}:f>\n` +
    `${files} fichier(s), ${(buf.length / 1024).toFixed(1)} Ko compressés. Le bot la récupère tout seul au démarrage.\n` +
    `-# Ne supprime pas ce salon. \`sauvegarde:${meta}\``;
  const form = () => {
    const fd = new FormData();
    fd.append("payload_json", JSON.stringify({ content, allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename }] }));
    fd.append("files[0]", new Blob([buf], { type: "application/gzip" }), filename);
    return fd;
  };
  const msg = await call(token, "POST", `/channels/${channelId}/messages`, { form });
  return { messageId: msg?.id, filename, size: buf.length };
}

const removeMessage = (token, channelId, messageId) => call(token, "DELETE", `/channels/${channelId}/messages/${messageId}`);

/** Crée le salon privé de sauvegarde (visible seulement par le bot et les administrateurs). */
async function createChannel(token, guildId, botId) {
  return call(token, "POST", `/guilds/${guildId}/channels`, {
    json: {
      name: CHANNEL_NAME,
      type: 0,
      topic: `${MARK} Sauvegardes automatiques des données du bot. Ne pas supprimer.`,
      permission_overwrites: [
        { id: guildId, type: 0, deny: String(1n << 10n), allow: "0" }, // @everyone : ne voit pas le salon
        { id: botId, type: 1, allow: String((1n << 10n) | (1n << 11n) | (1n << 15n) | (1n << 16n) | (1n << 13n)), deny: "0" },
      ],
    },
  });
}

function readState(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, STATE_FILE), "utf8"));
  } catch {
    return {};
  }
}
function writeState(dataDir, patch) {
  const next = { ...readState(dataDir), ...patch };
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, STATE_FILE);
  fs.writeFileSync(file + ".tmp", JSON.stringify(next, null, 2));
  fs.renameSync(file + ".tmp", file);
  return next;
}

/**
 * Au démarrage : récupère la dernière sauvegarde du salon si les données locales sont vides
 * (nouveau serveur Render) ou plus anciennes que celle-ci (un autre exemplaire du bot a avancé).
 * La sauvegarde est déposée dans data/.restore/ : elle s'applique avant le chargement des modules.
 */
/**
 * La sauvegarde à récupérer : la plus récente, sauf si elle est beaucoup plus petite que les
 * autres (données perdues puis envoyées par erreur) : on prend alors la plus récente « complète ».
 */
function pickBest(list) {
  const sized = list.filter((b) => b.bytes);
  if (!sized.length) return list[0];
  const biggest = Math.max(...sized.map((b) => b.bytes));
  return list.find((b) => !b.bytes || b.bytes >= biggest * 0.5) || list[0];
}
/** Une sauvegarde est-elle suspecte (bien plus petite que la dernière du salon) ? */
const looksTruncated = (backup, latest) => !!latest?.bytes && backup.size < latest.bytes * 0.5 && Object.keys(backup.files).length <= (latest.files ?? Infinity);

async function syncAtStart({ token, dataDir, localHasData }) {
  const { stageRestore } = require("./backup.js");
  const state = readState(dataDir);
  const channel = await findChannel(token, state);
  if (!channel) return { result: "nochannel" };
  const me = await call(token, "GET", "/users/@me");
  writeState(dataDir, { channelId: channel.id, guildId: channel.guild_id || state.guildId || null });
  const list = await listBackups(token, channel.id, me.id);
  if (!list.length) return { result: "none", channel };
  const latest = pickBest(list);
  const known = Date.parse(state.lastAt || "") || 0;
  const newer = Date.parse(latest.createdAt) > known;
  // Données présentes sur cette machine sans trace de sauvegarde : on n'écrase rien
  if (localHasData && !(known && newer)) return { result: "uptodate", channel, latest };
  const backup = await download(latest.url);
  const staged = stageRestore(dataDir, backup);
  writeState(dataDir, { lastAt: backup.createdAt, lastHash: null, restoredAt: new Date().toISOString(), restoredFrom: latest.messageId });
  return { result: "restored", channel, latest, count: staged.count };
}

module.exports = {
  syncAtStart,
  pickBest,
  looksTruncated,
  MARK,
  CHANNEL_NAME,
  STATE_FILE,
  call,
  findChannel,
  listBackups,
  download,
  upload,
  removeMessage,
  createChannel,
  readState,
  writeState,
  isBackupChannel,
};
