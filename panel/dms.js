/*
 * Messages privés entre le bot et les membres, pilotés depuis le panneau.
 *
 * - Les messages envoyés depuis le site partent en MP au nom du bot.
 * - Les réponses des membres (et les autres MP du bot, ex. avertissements) sont enregistrées
 *   dans data/panel-dms.json et poussées en direct au site.
 */
const fs = require("fs");
const path = require("path");

const MAX_PER_USER = 300;
const MAX_CONVERSATIONS = 1000;
const MAX_LENGTH = 2000;

function createDms({ client, discord, dataDir, notify }) {
  const { Events } = discord;
  const FILE = path.join(dataDir, "panel-dms.json");
  let data = { conversations: {} };
  try {
    data = { conversations: {}, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
  } catch {}

  let timer = null;
  function save(now = false) {
    const write = () => {
      timer = null;
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        const tmp = `${FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data));
        fs.renameSync(tmp, FILE);
      } catch (err) {
        console.error("[Panneau] Impossible d'enregistrer les messages privés :", err.message);
      }
    };
    if (now) return write();
    if (!timer) timer = setTimeout(write, 2000);
  }
  process.on("exit", () => timer && save(true));

  const conv = (userId) => (data.conversations[userId] ??= { messages: [], unread: 0, lastAt: 0 });

  function prune() {
    const ids = Object.keys(data.conversations);
    if (ids.length <= MAX_CONVERSATIONS) return;
    ids.sort((a, b) => data.conversations[a].lastAt - data.conversations[b].lastAt);
    for (const id of ids.slice(0, ids.length - MAX_CONVERSATIONS)) delete data.conversations[id];
  }

  function record(userId, message, from, extra = {}) {
    const c = conv(userId);
    if (c.messages.some((m) => m.id === message.id)) return null; // déjà enregistré
    const entry = {
      id: message.id,
      from, // "user" | "bot"
      content: message.content || "",
      embeds: (message.embeds || []).map((e) => [e.title, e.description].filter(Boolean).join("\n")).filter(Boolean),
      attachments: [...(message.attachments?.values?.() ?? [])].map((a) => ({ name: a.name, url: a.url, image: /^image\//.test(a.contentType || "") })),
      at: message.createdTimestamp || Date.now(),
      ...extra,
    };
    c.messages.push(entry);
    if (c.messages.length > MAX_PER_USER) c.messages.splice(0, c.messages.length - MAX_PER_USER);
    c.lastAt = entry.at;
    if (from === "user") c.unread++;
    prune();
    save();
    return entry;
  }

  // Réception : MP des membres, et MP envoyés par le bot ailleurs (avertissements, bienvenue…)
  client.on(Events.MessageCreate, (message) => {
    if (message.guild || message.channel?.type !== 1) return; // 1 = salon privé
    const me = client.user?.id;
    if (message.author.id === me) {
      const userId = message.channel.recipientId;
      if (!userId) return;
      const entry = record(userId, message, "bot");
      if (entry) notify({ userId, message: entry });
      return;
    }
    if (message.author.bot) return;
    const entry = record(message.author.id, message, "user");
    if (!entry) return;
    console.log(`[Panneau] 💬 MP de ${message.author.tag} : ${entry.content.slice(0, 80)}${entry.attachments.length ? " 📎" : ""}`);
    notify({ userId: message.author.id, message: entry, unread: totalUnread() });
  });

  const totalUnread = () => Object.values(data.conversations).reduce((n, c) => n + (c.unread || 0), 0);

  async function send(userId, content) {
    content = String(content ?? "").trim();
    if (!content) throw new Error("Le message est vide");
    if (content.length > MAX_LENGTH) throw new Error(`Message trop long (${MAX_LENGTH} caractères maximum)`);
    const user = await client.users.fetch(userId).catch(() => null);
    if (!user) throw new Error("Utilisateur Discord introuvable");
    if (user.bot) throw new Error("On ne peut pas écrire à un bot");
    let message;
    try {
      message = await user.send({ content, allowedMentions: { parse: [] } });
    } catch (err) {
      if (err.code === 50007) throw new Error("Ce membre n'accepte pas les messages privés du bot (MP fermés, ou il n'a plus de serveur en commun avec le bot)");
      throw err;
    }
    const entry = record(userId, message, "bot", { fromPanel: true }) || conv(userId).messages.find((m) => m.id === message.id);
    conv(userId).unread = 0;
    save();
    notify({ userId, message: entry, unread: totalUnread() });
    return { user, entry };
  }

  function markRead(userId) {
    const c = data.conversations[userId];
    if (c?.unread) {
      c.unread = 0;
      save();
    }
    return totalUnread();
  }

  return {
    send,
    markRead,
    totalUnread,
    conversations: () =>
      Object.entries(data.conversations)
        .filter(([, c]) => c.messages.length)
        .sort((a, b) => b[1].lastAt - a[1].lastAt)
        .map(([userId, c]) => {
          const last = c.messages.at(-1);
          return { userId, unread: c.unread || 0, lastAt: c.lastAt, last: { from: last.from, content: last.content || last.embeds[0] || (last.attachments.length ? "📎 Fichier" : "") } };
        }),
    messages: (userId) => data.conversations[userId]?.messages ?? [],
    flush: () => timer && (clearTimeout(timer), save(true)),
  };
}

module.exports = { createDms, MAX_LENGTH };
