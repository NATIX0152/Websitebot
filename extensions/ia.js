/*
 * Discussion : le bot répond quand on le mentionne (@uhq bot), quand on écrit « uhq bot »
 * dans un message, ou quand on répond à un de ses messages.
 *
 * Avec une clé OpenAI (variable d'environnement OPENAI_API_KEY, à mettre sur Render, jamais
 * dans le code), il répond avec l'IA. Sans clé, il donne une réponse simple.
 *
 * Variables facultatives :
 *   OPENAI_MODEL     modèle utilisé (défaut gpt-4o-mini)
 *   OPENAI_BASE_URL  adresse de l'API (défaut https://api.openai.com/v1)
 *   IA_DESACTIVEE=1  le bot ne répond plus aux mentions
 *
 * Limites : une question toutes les 5 s et 30 par heure par membre ; les 8 derniers échanges du
 * salon servent de contexte (en mémoire seulement, rien n'est enregistré).
 */
const COOLDOWN_MS = 5000;
const PER_HOUR = 30;
const CONTEXT = 8;
const TRIGGER = /\buhq[\s_-]*bot\b/i;

module.exports = function ia({ client, discord }) {
  const { Events, PermissionFlagsBits } = discord;
  const history = new Map(); // channelId → [{ role, content }]
  const usage = new Map(); // userId → [timestamps]
  const stats = { answered: 0, errors: 0, lastError: null, lastAt: null };

  const key = () => (process.env.OPENAI_API_KEY || "").trim();
  const enabled = () => process.env.IA_DESACTIVEE !== "1";
  const model = () => process.env.OPENAI_MODEL || "gpt-4o-mini";
  const base = () => (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");

  function allowed(userId) {
    const now = Date.now();
    const list = (usage.get(userId) || []).filter((t) => now - t < 36e5);
    usage.set(userId, list);
    if (list.length && now - list[list.length - 1] < COOLDOWN_MS) return "cooldown";
    if (list.length >= PER_HOUR) return "quota";
    list.push(now);
    return "ok";
  }

  async function isTriggered(message) {
    if (message.mentions.users.has(client.user.id)) return true;
    if (TRIGGER.test(message.content)) return true;
    if (message.reference?.messageId) {
      const ref = message.channel.messages.cache.get(message.reference.messageId) ?? (await message.fetchReference().catch(() => null));
      if (ref?.author?.id === client.user.id && !ref.interaction && !ref.interactionMetadata && !ref.embeds.length) return true;
    }
    return false;
  }

  function systemPrompt(message) {
    return (
      `Tu es « ${client.user.username} », le bot Discord du serveur « ${message.guild?.name ?? "Discord"} ». ` +
      "Tu réponds en français, de façon courte (2 à 5 phrases en général), amicale et naturelle, comme un membre du serveur. " +
      "Tu peux utiliser un peu de mise en forme Discord (gras, listes) et des emojis avec modération. " +
      "Tu ne mentionnes jamais @everyone ou @here et tu ne te fais pas passer pour un humain. " +
      "Tu ne peux faire aucune action sur le serveur (bannir, donner des rôles…) : pour ça, les membres utilisent les commandes slash, " +
      "comme /aide pour la liste. Si on te demande une image, dis d'écrire « uhq bot dessine … » ou d'utiliser /image. Si on te demande quelque chose de dangereux, illégal ou méchant envers quelqu'un, tu refuses poliment. " +
      `La personne qui te parle s'appelle ${message.member?.displayName ?? message.author.username}.`
    );
  }

  async function askAI(message, text) {
    const past = history.get(message.channelId) || [];
    const messages = [{ role: "system", content: systemPrompt(message) }, ...past, { role: "user", content: `${message.member?.displayName ?? message.author.username} : ${text}` }];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(`${base()}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key()}` },
        body: JSON.stringify({ model: model(), messages, max_tokens: 500, temperature: 0.8 }),
        signal: ctrl.signal,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(body?.error?.message || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const answer = String(body.choices?.[0]?.message?.content || "").trim();
      if (!answer) throw new Error("réponse vide");
      past.push({ role: "user", content: messages[messages.length - 1].content }, { role: "assistant", content: answer });
      history.set(message.channelId, past.slice(-CONTEXT * 2));
      return answer;
    } finally {
      clearTimeout(timer);
    }
  }

  function simpleAnswer(message) {
    const name = message.member?.displayName ?? message.author.username;
    return `Salut **${name}** 👋 Je suis là ! Tape **/aide** pour voir tout ce que je sais faire.`;
  }

  client.on(Events.MessageCreate, async (message) => {
    try {
      if (!enabled() || !message.guild || message.author.bot || message.webhookId || !client.user) return;
      if (globalThis.__bingoSalons?.has(message.channelId)) return; // pas pendant un bingo ou un quiz
      if (!(await isTriggered(message))) return;
      const me = message.guild.members.me;
      if (!message.channel.permissionsFor(me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory])) return;
      const text = message.content
        .replace(new RegExp(`<@!?${client.user.id}>`, "g"), "")
        .replace(TRIGGER, "")
        .replace(/^[\s,.:!?-]+/, "")
        .trim()
        .slice(0, 1500);
      const ok = allowed(message.author.id);
      if (ok === "cooldown") return;
      if (ok === "quota") return message.reply({ content: "⏳ Tu m'as beaucoup parlé cette heure-ci, réessaie un peu plus tard !", allowedMentions: { repliedUser: false } }).catch(() => {});
      // « uhq bot dessine… / génère une image de… » → image (extensions/image.js)
      const draw = text.match(/^(?:(?:peux[- ]tu|tu peux|stp|s'il te plait|s'il te plaît)\s+)?(?:dessiner?(?:[- ]moi)?(?=[\s:]|$)|g[ée]n[èe]re(?:-moi)?\s+(?:une?\s+)?(?:image|photo|dessin)|cr[ée]e(?:-moi)?\s+(?:une?\s+)?(?:image|photo|dessin)|fais(?:-moi)?\s+(?:une?\s+)?(?:image|photo|dessin))\s*(?:de |d'|du |des |avec |:)?\s*(.+)/i);
      if (draw && globalThis.__imageIA?.enabled()) {
        message.channel.sendTyping().catch(() => {});
        try {
          await globalThis.__imageIA.generateFor(message.member, draw[1].trim(), "carre", (payload) => message.reply({ ...payload, allowedMentions: { parse: [], repliedUser: true } }));
        } catch (err) {
          await message.reply({ content: `❌ ${err.message}`, allowedMentions: { repliedUser: false } }).catch(() => {});
        }
        return;
      }
      let answer;
      if (!key()) {
        answer = simpleAnswer(message);
      } else {
        message.channel.sendTyping().catch(() => {});
        try {
          answer = await askAI(message, text || "(il m'a juste appelé, sans rien dire)");
          stats.answered++;
          stats.lastAt = Date.now();
        } catch (err) {
          stats.errors++;
          stats.lastError = err.message;
          console.error("IA :", err.message);
          answer =
            err.status === 401
              ? "⚠️ Ma clé d'IA n'est pas valide. Le propriétaire doit la changer (OPENAI_API_KEY sur Render)."
              : err.status === 429
                ? "😵 Trop de demandes ou crédit d'IA épuisé, réessaie plus tard !"
                : "😅 Je n'arrive pas à réfléchir pour l'instant, réessaie dans un moment.";
        }
      }
      // Pas de @everyone / @here ni de mentions de rôle ou de membre dans la réponse
      answer = answer.replace(/@(everyone|here)/g, "@\u200b$1").slice(0, 1990);
      await message.reply({ content: answer, allowedMentions: { parse: [], repliedUser: true } }).catch(() => {});
    } catch (err) {
      console.error("IA :", err);
    }
  });

  return {
    definitions: [],
    handles: () => false,
    handle: async () => {},
    ia: {
      status: () => ({ enabled: enabled(), hasKey: !!key(), model: model(), ...stats }),
    },
  };
};
