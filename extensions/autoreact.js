/*
 * Réactions automatiques sur les images : dans les salons choisis, chaque message qui contient
 * une image (fichier ou lien vers une image) reçoit directement un ou plusieurs emojis.
 *
 *   /autoreact ajouter salon:#medias emojis:🔥 ❤️ <:pepe:123…>   régler un salon (jusqu'à 10 emojis)
 *   /autoreact retirer salon:#medias                              arrêter dans ce salon
 *   /autoreact liste                                              voir les salons réglés
 *
 * Données : data/autoreact.json → { guildId: { channelId: ["🔥", "<:pepe:123…>"] } }
 */
const fs = require("fs");
const path = require("path");

const MAX = 10;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|heic)(\?|$)/i;

/** « 🔥 ❤️<:pepe:123> » → ["🔥", "❤️", "<:pepe:123>"] (emojis Unicode et emojis du serveur). */
function parseEmojis(text) {
  const out = [];
  const custom = /<a?:\w{2,32}:\d{15,22}>/g;
  let last = 0;
  const pushUnicode = (chunk) => {
    for (const { segment } of new Intl.Segmenter("fr", { granularity: "grapheme" }).segment(chunk)) {
      if (/\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3/u.test(segment)) out.push(segment);
    }
  };
  for (const m of String(text || "").matchAll(custom)) {
    pushUnicode(text.slice(last, m.index));
    out.push(m[0]);
    last = m.index + m[0].length;
  }
  pushUnicode(String(text || "").slice(last));
  return [...new Set(out)];
}
/** Ce qu'il faut passer à message.react() : l'ID pour un emoji du serveur. */
const reactKey = (e) => e.match(/^<a?:\w+:(\d+)>$/)?.[1] ?? e;

module.exports = function autoreact({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, Events } = discord;
  const FILE = path.join(dataDir, "autoreact.json");
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  const save = () => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data));
  };
  const stats = { reactions: 0, lastError: null };

  function hasImage(message) {
    if (message.attachments?.some?.((a) => /^image\//.test(a.contentType || "") || IMAGE_EXT.test(a.name || a.url || ""))) return true;
    if (message.embeds?.some?.((e) => e.image || (["image", "gifv"].includes(e.data?.type) && (e.thumbnail || e.video)))) return true;
    return /https?:\/\/\S+\.(png|jpe?g|gif|webp)(\?\S*)?(\s|$)/i.test(message.content || "");
  }

  const done = new Set(); // messages déjà traités (les liens d'images arrivent parfois via une mise à jour)
  async function reactTo(message) {
    const emojis = data[message.guildId]?.[message.channelId];
    if (!emojis?.length || done.has(message.id) || !hasImage(message)) return;
    done.add(message.id);
    if (done.size > 2000) done.delete(done.values().next().value);
    for (const e of emojis) {
      try {
        await message.react(reactKey(e));
        stats.reactions++;
      } catch (err) {
        stats.lastError = `${e} : ${err.code === 10014 ? "emoji inconnu (supprimé, ou d'un serveur où le bot n'est pas)" : err.code === 50013 ? "il me manque la permission « Ajouter des réactions »" : err.code === 90001 ? "l'auteur m'a bloqué" : err.message}`;
      }
    }
  }
  client.on(Events.MessageCreate, (message) => {
    if (!message.guildId || message.author?.bot || message.system) return;
    reactTo(message).catch(() => {});
  });
  // Les aperçus de liens (Tenor, images collées) sont ajoutés après coup par Discord
  client.on(Events.MessageUpdate, (oldMessage, message) => {
    if (!message.guildId || message.author?.bot || message.partial) return;
    if ((oldMessage.embeds?.length ?? 0) >= (message.embeds?.length ?? 0)) return;
    reactTo(message).catch(() => {});
  });

  /* ------------------------------------------------------------ réglages */
  function set(guild, channelId, emojiText) {
    const ch = guild.channels.cache.get(channelId);
    if (!ch?.isTextBased?.()) throw new Error("Salon introuvable.");
    const emojis = Array.isArray(emojiText) ? emojiText.flatMap(parseEmojis) : parseEmojis(emojiText);
    if (!emojis.length) throw new Error("Aucun emoji trouvé. Exemple : 🔥 ❤️ ou un emoji du serveur.");
    if (emojis.length > MAX) throw new Error(`${MAX} emojis maximum.`);
    // Un emoji d'un autre serveur ne marche que si le bot est aussi sur ce serveur
    const unknown = emojis.filter((e) => /^</.test(e) && !client.emojis.cache.has(reactKey(e)));
    if (unknown.length) throw new Error(`Je n'ai pas accès à ${unknown.join(" ")} : utilise un emoji de ce serveur (ou d'un serveur où je suis).`);
    (data[guild.id] ??= {})[channelId] = emojis;
    save();
    logger?.log(guild, { category: "general", title: "Réactions automatiques", description: `Images dans <#${channelId}> → ${emojis.join(" ")}` });
    return list(guild);
  }
  function remove(guild, channelId) {
    if (data[guild.id]) delete data[guild.id][channelId];
    save();
    return list(guild);
  }
  function list(guild) {
    return Object.entries(data[guild.id] || {})
      .filter(([id]) => guild.channels.cache.has(id))
      .map(([channelId, emojis]) => ({
        channelId,
        channelName: guild.channels.cache.get(channelId)?.name,
        emojis: emojis.map((e) => {
          const id = e.match(/^<(a?):\w+:(\d+)>$/);
          return { raw: e, image: id ? `https://cdn.discordapp.com/emojis/${id[2]}.${id[1] ? "gif" : "png"}?size=64` : null };
        }),
      }));
  }
  const status = (guild) => ({ channels: list(guild), reactions: stats.reactions, lastError: stats.lastError });

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("autoreact")
    .setDescription("Mettre des emojis automatiquement sous les images d'un salon")
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addSubcommand((s) =>
      s
        .setName("ajouter")
        .setDescription("Choisir un salon et ses emojis (remplace les anciens de ce salon)")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon où réagir aux images").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addStringOption((o) => o.setName("emojis").setDescription("Un ou plusieurs emojis, ex. : 🔥 ❤️ 😂 (10 maximum)").setRequired(true).setMaxLength(500))
    )
    .addSubcommand((s) =>
      s
        .setName("retirer")
        .setDescription("Ne plus réagir dans un salon")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
    )
    .addSubcommand((s) => s.setName("liste").setDescription("Voir les salons et leurs emojis"));

  async function handle(interaction) {
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const reply = (content) => interaction.reply({ content, ephemeral: true });
    try {
      if (sub === "ajouter") {
        const ch = interaction.options.getChannel("salon", true);
        const me = guild.members.me;
        set(guild, ch.id, interaction.options.getString("emojis", true));
        const emojis = data[guild.id][ch.id];
        const missing = me && !ch.permissionsFor(me)?.has(PermissionFlagsBits.AddReactions) ? "\n⚠️ Il me manque la permission « Ajouter des réactions » dans ce salon." : "";
        return reply(`✅ Chaque image envoyée dans ${ch} recevra ${emojis.join(" ")}${missing}`);
      }
      if (sub === "retirer") {
        const ch = interaction.options.getChannel("salon", true);
        const had = Boolean(data[guild.id]?.[ch.id]);
        remove(guild, ch.id);
        return reply(had ? `✅ Plus de réactions automatiques dans ${ch}.` : `Rien n'était réglé dans ${ch}.`);
      }
      const l = list(guild);
      return reply(l.length ? l.map((x) => `• <#${x.channelId}> → ${x.emojis.map((e) => e.raw).join(" ")}`).join("\n") : "Aucun salon réglé. Utilise **/autoreact ajouter**.");
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "autoreact",
    handle,
    helpCategory: "gestion",
    autoreact: { status, set, remove },
  };
};
module.exports.parseEmojis = parseEmojis;
