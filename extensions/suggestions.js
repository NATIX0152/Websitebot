/*
 * Suggestions : les membres proposent des idées, tout le monde vote 👍 / 👎,
 * le staff accepte ou refuse (avec une réponse facultative).
 *
 *   /suggestion proposer idee:…             poster une suggestion
 *   /suggestion config salon:#suggestions [role:@Staff] [auto:oui]   (admin)
 *        auto : tout message écrit dans le salon devient une suggestion
 *   /suggestion desactiver                  (admin)
 *
 * Boutons : 👍 / 👎 (un vote par membre, recliquer retire le vote), ✅ Accepter / ❌ Refuser (staff).
 * Staff = rôle choisi, sinon ceux qui peuvent gérer les messages.
 * Données : data/suggestions.json → { guilds: { guildId: { channelId, roleId, auto, counter } },
 *                                     items: { messageId: { guildId, channelId, number, authorId, text, up, down, status, reason, by, at } } }
 */
const fs = require("fs");
const path = require("path");

const COLORS = { pending: 0x5865f2, accepted: 0x3ba55d, refused: 0xed4245 };
const LABELS = { pending: "⏳ En attente", accepted: "✅ Acceptée", refused: "❌ Refusée" };

module.exports = function suggestions({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits, ChannelType, Events } = discord;
  const FILE = path.join(dataDir, "suggestions.json");
  let data = { guilds: {}, items: {} };
  try {
    data = { guilds: {}, items: {}, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
  } catch {}
  let timer = null;
  const saveNow = () => {
    clearTimeout(timer);
    timer = null;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data));
  };
  const saveSoon = () => {
    if (!timer) timer = setTimeout(saveNow, 1500);
  };
  const cfg = (guildId) => (data.guilds[guildId] ??= { channelId: null, roleId: null, auto: true, counter: 0 });

  const isStaff = (member, c) =>
    !!member && (member.id === member.guild.ownerId || (c.roleId ? member.roles.cache.has(c.roleId) : false) || member.permissions.has(PermissionFlagsBits.ManageMessages));

  /* ------------------------------------------------------------ message */
  function embedOf(s, author) {
    const total = s.up.length + s.down.length;
    const pct = total ? Math.round((s.up.length / total) * 100) : 0;
    const e = new EmbedBuilder()
      .setColor(COLORS[s.status])
      .setAuthor({ name: author?.displayName ?? author?.username ?? "Membre", iconURL: author?.displayAvatarURL?.({ size: 64 }) })
      .setTitle(`💡 Suggestion n°${s.number}`)
      .setDescription(s.text)
      .addFields({ name: "Votes", value: `👍 **${s.up.length}** · 👎 **${s.down.length}**${total ? ` · ${pct} % pour` : ""}`, inline: true }, { name: "Statut", value: LABELS[s.status], inline: true })
      .setFooter({ text: s.status === "pending" ? "Vote avec les boutons · recliquer retire ton vote" : "Suggestion traitée" })
      .setTimestamp(s.at);
    if (s.status !== "pending") e.addFields({ name: s.status === "accepted" ? "Réponse du staff (acceptée)" : "Réponse du staff (refusée)", value: `${s.reason || "—"}${s.by ? `\n-# par <@${s.by}>` : ""}` });
    return e;
  }
  function rowsOf(s) {
    const done = s.status !== "pending";
    const votes = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("sugg:up").setEmoji("👍").setLabel(String(s.up.length)).setStyle(ButtonStyle.Success).setDisabled(done),
      new ButtonBuilder().setCustomId("sugg:down").setEmoji("👎").setLabel(String(s.down.length)).setStyle(ButtonStyle.Danger).setDisabled(done)
    );
    if (done) return [votes];
    return [
      votes,
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("sugg:accept").setEmoji("✅").setLabel("Accepter").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("sugg:refuse").setEmoji("❌").setLabel("Refuser").setStyle(ButtonStyle.Secondary)
      ),
    ];
  }

  async function create(guild, user, text) {
    const c = cfg(guild.id);
    const channel = c.channelId && guild.channels.cache.get(c.channelId);
    if (!channel?.isTextBased?.()) throw new Error("Le salon des suggestions n'est pas réglé : un admin doit faire /suggestion config.");
    const clean = String(text || "").trim();
    if (clean.length < 3) throw new Error("Ta suggestion est trop courte.");
    if (clean.length > 1500) throw new Error("1500 caractères maximum.");
    c.counter++;
    const s = { guildId: guild.id, channelId: channel.id, number: c.counter, authorId: user.id, text: clean, up: [], down: [], status: "pending", reason: null, by: null, at: Date.now() };
    const member = await guild.members.fetch(user.id).catch(() => null);
    const msg = await channel.send({ embeds: [embedOf(s, member ?? user)], components: rowsOf(s), allowedMentions: { parse: [] } });
    data.items[msg.id] = s;
    // Fil de discussion sous la suggestion (si possible)
    msg.startThread?.({ name: `💬 Suggestion n°${s.number}`.slice(0, 100), autoArchiveDuration: 4320 }).catch(() => {});
    saveNow();
    logger?.log(guild, { category: "general", title: `Suggestion n°${s.number}`, description: `${user} : ${clean.slice(0, 300)}\n${msg.url}` });
    return msg;
  }

  async function decide(guild, messageId, status, { reason, by } = {}) {
    const s = data.items[messageId];
    if (!s || s.guildId !== guild.id) throw new Error("Suggestion introuvable.");
    s.status = status;
    s.reason = String(reason || "").trim().slice(0, 1000) || null;
    s.by = by || null;
    saveNow();
    const channel = guild.channels.cache.get(s.channelId);
    const msg = channel && (await channel.messages.fetch(messageId).catch(() => null));
    const author = await guild.members.fetch(s.authorId).catch(() => null);
    if (msg) await msg.edit({ embeds: [embedOf(s, author ?? (await client.users.fetch(s.authorId).catch(() => null)))], components: rowsOf(s) }).catch(() => {});
    // On prévient l'auteur en MP
    (author?.user ?? (await client.users.fetch(s.authorId).catch(() => null)))
      ?.send(`${status === "accepted" ? "✅" : "❌"} Ta suggestion n°${s.number} sur **${guild.name}** a été **${status === "accepted" ? "acceptée" : "refusée"}**.${s.reason ? `\nRéponse : ${s.reason}` : ""}${msg ? `\n${msg.url}` : ""}`)
      .catch(() => {});
    return s;
  }

  /* ------------------------------------------------------------ boutons et formulaire */
  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isButton?.() && interaction.customId.startsWith("sugg:")) {
        const s = data.items[interaction.message.id];
        if (!s) return interaction.reply({ content: "Cette suggestion n'existe plus.", ephemeral: true });
        const action = interaction.customId.slice(5);
        if (action === "up" || action === "down") {
          if (s.status !== "pending") return interaction.reply({ content: "Cette suggestion est déjà traitée.", ephemeral: true });
          const uid = interaction.user.id;
          const other = action === "up" ? "down" : "up";
          const had = s[action].includes(uid);
          s[other] = s[other].filter((id) => id !== uid);
          s[action] = had ? s[action].filter((id) => id !== uid) : [...s[action], uid];
          saveSoon();
          const author = await interaction.guild.members.fetch(s.authorId).catch(() => null);
          return interaction.update({ embeds: [embedOf(s, author ?? (await client.users.fetch(s.authorId).catch(() => null)))], components: rowsOf(s) });
        }
        if (!isStaff(interaction.member, cfg(interaction.guildId))) return interaction.reply({ content: "🔒 Seul le staff peut accepter ou refuser une suggestion.", ephemeral: true });
        const modal = new ModalBuilder()
          .setCustomId(`sugg:${action}:${interaction.message.id}`)
          .setTitle(action === "accept" ? `Accepter la suggestion n°${s.number}` : `Refuser la suggestion n°${s.number}`)
          .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("reason").setLabel("Réponse (facultatif)").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1000)));
        return interaction.showModal(modal);
      }
      if (interaction.isModalSubmit?.() && interaction.customId.startsWith("sugg:")) {
        const [, action, messageId] = interaction.customId.split(":");
        if (!isStaff(interaction.member, cfg(interaction.guildId))) return interaction.reply({ content: "🔒 Réservé au staff.", ephemeral: true });
        await interaction.deferReply({ ephemeral: true });
        const s = await decide(interaction.guild, messageId, action === "accept" ? "accepted" : "refused", { reason: interaction.fields.getTextInputValue("reason"), by: interaction.user.id });
        return interaction.editReply(`${s.status === "accepted" ? "✅ Suggestion acceptée" : "❌ Suggestion refusée"} (n°${s.number}). L'auteur est prévenu en MP.`);
      }
    } catch (err) {
      const reply = { content: `❌ ${err.message}`, ephemeral: true };
      if (interaction.deferred || interaction.replied) interaction.editReply?.(reply).catch(() => {});
      else interaction.reply?.(reply).catch(() => {});
    }
  });

  // Mode auto : un message écrit dans le salon devient une suggestion
  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.author.bot || message.system) return;
    const c = data.guilds[message.guild.id];
    if (!c?.auto || message.channelId !== c.channelId) return;
    const text = message.content?.trim();
    await message.delete().catch(() => {});
    if (!text || text.length < 3) return;
    await create(message.guild, message.author, text).catch((err) => message.author.send(`❌ Ta suggestion n'a pas pu être postée : ${err.message}`).catch(() => {}));
  });

  client.on(Events.MessageDelete, (m) => {
    if (data.items[m.id]) {
      delete data.items[m.id];
      saveSoon();
    }
  });

  /* ------------------------------------------------------------ réglages */
  function configure(guild, { channelId, roleId, auto } = {}) {
    const c = cfg(guild.id);
    if (channelId !== undefined) {
      if (channelId && !guild.channels.cache.get(channelId)?.isTextBased?.()) throw new Error("Salon introuvable.");
      c.channelId = channelId || null;
    }
    if (roleId !== undefined) c.roleId = roleId && guild.roles.cache.has(roleId) ? roleId : null;
    if (auto !== undefined) c.auto = Boolean(auto);
    saveNow();
    return status(guild);
  }
  function status(guild) {
    const c = cfg(guild.id);
    const list = Object.entries(data.items)
      .filter(([, s]) => s.guildId === guild.id)
      .map(([messageId, s]) => ({ messageId, number: s.number, channelId: s.channelId, authorId: s.authorId, text: s.text, up: s.up.length, down: s.down.length, status: s.status, reason: s.reason, at: s.at }))
      .sort((a, b) => b.at - a.at)
      .slice(0, 50);
    return { channelId: c.channelId, roleId: c.roleId, auto: c.auto, total: c.counter, suggestions: list };
  }

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("suggestion")
    .setDescription("Proposer une idée pour le serveur")
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("proposer").setDescription("Proposer une idée (tout le monde peut voter)").addStringOption((o) => o.setName("idee").setDescription("Ton idée").setRequired(true).setMaxLength(1500)))
    .addSubcommand((s) =>
      s
        .setName("config")
        .setDescription("Régler le salon des suggestions (admin)")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon des suggestions").addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addRoleOption((o) => o.setName("role").setDescription("Rôle du staff qui accepte ou refuse (défaut : gérer les messages)"))
        .addBooleanOption((o) => o.setName("auto").setDescription("Tout message écrit dans le salon devient une suggestion (défaut : oui)"))
    )
    .addSubcommand((s) => s.setName("desactiver").setDescription("Désactiver les suggestions (admin)"));

  async function handle(interaction) {
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const admin = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) || interaction.user.id === guild.ownerId;
    try {
      if (sub === "proposer") {
        await interaction.deferReply({ ephemeral: true });
        const msg = await create(guild, interaction.user, interaction.options.getString("idee", true));
        return interaction.editReply(`✅ Ta suggestion est postée : ${msg.url}`);
      }
      if (!admin) return interaction.reply({ content: "❌ Réservé aux administrateurs.", ephemeral: true });
      if (sub === "config") {
        const ch = interaction.options.getChannel("salon", true);
        configure(guild, { channelId: ch.id, roleId: interaction.options.getRole("role")?.id ?? undefined, auto: interaction.options.getBoolean("auto") ?? undefined });
        const c = cfg(guild.id);
        return interaction.reply({ content: `✅ Les suggestions vont dans ${ch}${c.auto ? " (tout message écrit dans ce salon devient une suggestion)" : ""}. Staff : ${c.roleId ? `<@&${c.roleId}>` : "ceux qui peuvent gérer les messages"}.`, ephemeral: true, allowedMentions: { parse: [] } });
      }
      configure(guild, { channelId: null });
      return interaction.reply({ content: "✅ Suggestions désactivées.", ephemeral: true });
    } catch (err) {
      if (interaction.deferred) return interaction.editReply(`❌ ${err.message}`);
      return interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "suggestion",
    handle,
    helpCategory: "communaute",
    flush: () => timer && saveNow(),
    suggestions: { status, configure, decide, create },
  };
};
