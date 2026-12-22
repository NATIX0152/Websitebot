/*
 * Drops : le premier qui clique sur le bouton gagne le lot (un seul gagnant).
 *
 *   .drop <lot>        dans n'importe quel salon (ex. « .drop Nitro 1 mois »)
 *   /drop lot:<lot>    la même chose en commande slash (et depuis le site)
 *
 * Pluie de drops : le même lot posté dans tous les salons en même temps. Le premier qui
 * clique, dans n'importe quel salon, gagne ; tous les autres messages se ferment aussitôt.
 *   .pluiedrop <lot>
 *   /pluiedrop lot:<lot> [categorie] [prives]
 *
 * Réservé à ceux qui ont la permission « Gérer le serveur » (comme /giveaway).
 * Celui qui lance le drop ne peut pas le gagner.
 *
 * Données : data/drops.json → { messageId: { guildId, channelId, prize, hostId, createdAt, winnerId, claimedAt, rainId? } }
 * Le bouton marche encore après un redémarrage du bot.
 */
const fs = require("fs");
const path = require("path");

const PREFIX = ".drop";
const RAIN_PREFIX = ".pluiedrop";
const RAIN_MAX_CHANNELS = 50;
const BUTTON_ID = "drop:claim";
const COLOR_OPEN = 0x7c5cff;
const COLOR_DONE = 0x2ecc71;
const MAX_PRIZE = 200;
const KEEP_DAYS = 30; // les drops terminés sont oubliés au bout de 30 jours

module.exports = function drop({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, Events } = discord;
  const FILE = path.join(dataDir, "drops.json");

  let drops = {};
  try {
    drops = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    drops = {};
  }
  function save() {
    const limit = Date.now() - KEEP_DAYS * 864e5;
    for (const [id, d] of Object.entries(drops)) if (d.winnerId && d.claimedAt < limit) delete drops[id];
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(drops));
  }

  const seconds = (ms) => `${(ms / 1000).toLocaleString("fr-FR", { maximumFractionDigits: ms < 10000 ? 1 : 0 })} s`;

  function openMessage(d, hostName) {
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(COLOR_OPEN)
          .setTitle(d.rainId ? "🌧️ PLUIE DE DROPS !" : "🎁 DROP !")
          .setDescription(
            d.rainId
              ? `Ce drop tombe dans **tous les salons** en même temps.\nLe **premier** qui clique, n'importe où, gagne :\n## ${d.prize}`
              : `Le **premier** qui clique sur le bouton gagne :\n## ${d.prize}`
          )
          .setFooter({ text: `Lancé par ${hostName} · un seul gagnant` })
          .setTimestamp(d.createdAt),
      ],
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(BUTTON_ID).setStyle(ButtonStyle.Success).setEmoji("🎁").setLabel("Récupérer")
        ),
      ],
    };
  }
  function closedMessage(d) {
    return {
      embeds: [
        new EmbedBuilder()
          .setColor(COLOR_DONE)
          .setTitle("🎁 Drop récupéré !")
          .setDescription(
            `## ${d.prize}\n🏆 Gagné par <@${d.winnerId}> en **${seconds(d.claimedAt - d.createdAt)}**` +
              (d.rainId && d.wonInChannelId && d.wonInChannelId !== d.channelId ? ` dans <#${d.wonInChannelId}>` : "")
          )
          .setFooter({ text: "Trop tard pour les autres 😉" })
          .setTimestamp(d.claimedAt),
      ],
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(BUTTON_ID).setStyle(ButtonStyle.Secondary).setEmoji("🔒").setLabel("Déjà récupéré").setDisabled(true)
        ),
      ],
    };
  }

  const canDrop = (member) => !!member?.permissions?.has(PermissionFlagsBits.ManageGuild);

  /** Poste le drop dans le salon. Renvoie le message, ou lance une erreur lisible. */
  async function launch(channel, member, prize) {
    prize = String(prize || "").replace(/\s+/g, " ").trim();
    if (!prize) throw new Error(`Indique le lot à gagner. Exemple : \`${PREFIX} Nitro 1 mois\``);
    if (prize.length > MAX_PRIZE) throw new Error(`Le lot est trop long (${MAX_PRIZE} caractères maximum).`);
    const d = { guildId: channel.guild.id, channelId: channel.id, prize, hostId: member.id, createdAt: Date.now(), winnerId: null, claimedAt: null };
    const msg = await channel.send({ ...openMessage(d, member.displayName ?? member.user?.username ?? "le staff"), allowedMentions: { parse: [] } });
    d.createdAt = Date.now(); // le chrono démarre quand le drop apparaît
    drops[msg.id] = d;
    save();
    console.log(`🎁 Drop lancé sur ${channel.guild.name} (#${channel.name}) : ${prize}`);
    return msg;
  }

  /** Salons où la pluie tombe : salons textuels visibles par tous où le bot peut écrire. */
  /**
   * Rôle qui représente « tout le monde » : @everyone s'il voit les salons, sinon (serveur avec
   * vérification) le rôle que possèdent le plus de membres, comme @Membre.
   */
  function audienceRole(guild) {
    const everyone = guild.roles.everyone;
    if (everyone.permissions.has(PermissionFlagsBits.ViewChannel)) return everyone;
    let best = null;
    for (const role of guild.roles.cache.values()) {
      if (role.id === everyone.id || role.managed || role.permissions.has(PermissionFlagsBits.Administrator)) continue;
      if (!best || role.members.size > best.members.size) best = role;
    }
    return best && best.members.size > 0 ? best : everyone;
  }

  /**
   * Salons textuels où le bot peut poster un drop, avec pour chacun :
   * public (visible par tout le monde) et auto (choisi par défaut pour une pluie).
   */
  function candidateChannels(guild) {
    const me = guild.members.me;
    const everyone = audienceRole(guild);
    const need = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
    return [...guild.channels.cache.values()]
      .filter((c) => (c.type === 0 || c.type === 5) && c.permissionsFor(me)?.has(need))
      .sort((a, b) => (a.parent?.rawPosition ?? -1) - (b.parent?.rawPosition ?? -1) || a.rawPosition - b.rawPosition)
      .map((channel) => {
        const isPublic = !!channel.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel);
        const excluded = String(channel.topic || "").includes("[sauvegarde-bot]") || /^logs?[-・]/i.test(channel.name);
        return { channel, public: isPublic, excluded };
      });
  }

  function rainChannels(guild, { categoryId = null, includePrivate = false, channelIds = null } = {}) {
    const all = candidateChannels(guild);
    if (channelIds) {
      const wanted = new Set(channelIds);
      return all.filter((x) => wanted.has(x.channel.id)).map((x) => x.channel).slice(0, RAIN_MAX_CHANNELS);
    }
    return all
      .filter((x) => !x.excluded && (includePrivate || x.public) && (!categoryId || x.channel.parentId === categoryId))
      .map((x) => x.channel)
      .slice(0, RAIN_MAX_CHANNELS);
  }

  /** Annule un drop (ou toute la pluie) pas encore récupéré : les messages sont supprimés. */
  async function cancel(messageId) {
    const d = drops[messageId];
    if (!d) throw new Error("Drop introuvable.");
    if (d.winnerId) throw new Error("Ce drop a déjà été récupéré.");
    const ids = d.rainId ? Object.keys(drops).filter((id) => drops[id].rainId === d.rainId) : [messageId];
    const entries = ids.map((id) => [id, drops[id]]);
    for (const id of ids) delete drops[id];
    save();
    const queue = [...entries];
    const worker = async () => {
      while (queue.length) {
        const [id, x] = queue.shift();
        await client.channels.cache.get(x.channelId)?.messages.delete(id).catch(() => {});
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    return { count: ids.length, prize: d.prize };
  }

  /** Poste le même drop dans tous les salons. Renvoie { sent, failed, channels }. */
  async function launchRain(guild, member, prize, opts = {}) {
    prize = String(prize || "").replace(/\s+/g, " ").trim();
    if (!prize) throw new Error(`Indique le lot à gagner. Exemple : \`${RAIN_PREFIX} Nitro 1 mois\``);
    if (prize.length > MAX_PRIZE) throw new Error(`Le lot est trop long (${MAX_PRIZE} caractères maximum).`);
    const channels = rainChannels(guild, opts);
    if (opts.channelIds && !opts.channelIds.length) throw new Error("Choisis au moins un salon.");
    if (!channels.length) throw new Error("Aucun salon où je peux poster le drop (il me faut Voir le salon, Envoyer des messages et Intégrer des liens).");
    const rainId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const hostName = member.displayName ?? member.user?.username ?? "le staff";
    const base = { guildId: guild.id, prize, hostId: member.id, createdAt: Date.now(), winnerId: null, claimedAt: null, rainId };
    let sent = 0;
    const failed = [];
    // 5 salons à la fois : rapide, sans dépasser les limites de Discord
    const queue = [...channels];
    const worker = async () => {
      while (queue.length) {
        const channel = queue.shift();
        const d = { ...base, channelId: channel.id };
        // Quelqu'un a déjà gagné pendant l'envoi : inutile de continuer
        if (Object.values(drops).some((x) => x.rainId === rainId && x.winnerId)) return;
        try {
          const msg = await channel.send({ ...openMessage(d, hostName), allowedMentions: { parse: [] } });
          const winner = Object.values(drops).find((x) => x.rainId === rainId && x.winnerId);
          drops[msg.id] = winner ? { ...d, winnerId: winner.winnerId, claimedAt: winner.claimedAt, wonInChannelId: winner.wonInChannelId } : d;
          if (winner) msg.edit({ ...closedMessage(drops[msg.id]), allowedMentions: { parse: [] } }).catch(() => {});
          sent++;
        } catch {
          failed.push(channel.name);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, channels.length) }, worker));
    save();
    console.log(`🌧️ Pluie de drops sur ${guild.name} (${sent} salon(s)) : ${prize}`);
    logger?.log?.(guild, { category: "giveaway", title: "Pluie de drops lancée", description: `**${prize}** dans ${sent} salon(s)\nLancée par <@${member.id}>${failed.length ? `\nÉchec : ${failed.map((n) => `#${n}`).join(", ")}` : ""}` });
    return { sent, failed, channels: channels.length, rainId };
  }

  /** Ferme tous les autres messages d'une pluie après le premier clic. */
  async function closeRain(rainId, exceptMessageId) {
    const others = Object.entries(drops).filter(([id, x]) => x.rainId === rainId && id !== exceptMessageId);
    const queue = [...others];
    const worker = async () => {
      while (queue.length) {
        const [id, x] = queue.shift();
        const channel = client.channels.cache.get(x.channelId);
        await channel?.messages.edit(id, { ...closedMessage(x), allowedMentions: { parse: [] } }).catch(() => {});
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
  }

  /* ---------- .pluiedrop <lot> ---------- */
  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.author.bot) return;
    const content = message.content.trim();
    const low = content.toLowerCase();
    if (low !== RAIN_PREFIX && !low.startsWith(`${RAIN_PREFIX} `)) return;
    if (!canDrop(message.member)) {
      const r = await message.reply({ content: "❌ Il faut la permission **Gérer le serveur** pour lancer une pluie de drops.", allowedMentions: { repliedUser: false } }).catch(() => null);
      setTimeout(() => r?.delete().catch(() => {}), 6000);
      return;
    }
    const prize = content.slice(RAIN_PREFIX.length);
    if (!prize.trim()) {
      const r = await message.reply({ content: `❌ Indique le lot. Exemple : \`${RAIN_PREFIX} Nitro 1 mois\``, allowedMentions: { repliedUser: false } }).catch(() => null);
      setTimeout(() => r?.delete().catch(() => {}), 8000);
      return;
    }
    await message.delete().catch(() => {});
    try {
      await launchRain(message.guild, message.member, prize);
    } catch (err) {
      message.channel.send({ content: `❌ ${err.message}` }).then((r) => setTimeout(() => r.delete().catch(() => {}), 8000)).catch(() => {});
    }
  });

  /* ---------- .drop <lot> ---------- */
  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.author.bot) return;
    const content = message.content.trim();
    if (content.toLowerCase() !== PREFIX && !content.toLowerCase().startsWith(`${PREFIX} `)) return;
    const prize = content.slice(PREFIX.length);
    if (!canDrop(message.member)) {
      const r = await message.reply({ content: "❌ Il faut la permission **Gérer le serveur** pour lancer un drop.", allowedMentions: { repliedUser: false } }).catch(() => null);
      setTimeout(() => r?.delete().catch(() => {}), 6000);
      return;
    }
    try {
      await launch(message.channel, message.member, prize);
      await message.delete().catch(() => {}); // on retire le « .drop … » pour garder la surprise
    } catch (err) {
      const r = await message.reply({ content: `❌ ${err.message}`, allowedMentions: { repliedUser: false } }).catch(() => null);
      setTimeout(() => r?.delete().catch(() => {}), 8000);
    }
  });

  /* ---------- Bouton « Récupérer » ---------- */
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton?.() || interaction.customId !== BUTTON_ID) return;
    const d = drops[interaction.message.id];
    try {
      if (!d) return await interaction.reply({ content: "Ce drop n'existe plus.", ephemeral: true });
      if (d.winnerId) {
        return await interaction.reply({ content: d.winnerId === interaction.user.id ? "Tu as déjà gagné ce drop 🎉" : `Trop tard ! <@${d.winnerId}> l'a récupéré en premier.`, ephemeral: true, allowedMentions: { parse: [] } });
      }
      if (interaction.user.id === d.hostId) {
        return await interaction.reply({ content: "Tu as lancé ce drop : tu ne peux pas le gagner 😉", ephemeral: true });
      }
      // Pris tout de suite, avant toute attente : impossible d'avoir deux gagnants
      d.winnerId = interaction.user.id;
      d.claimedAt = Date.now();
      if (d.rainId) {
        // Pluie : le premier clic, dans n'importe quel salon, gagne pour tous les salons
        d.wonInChannelId = d.channelId;
        for (const x of Object.values(drops)) {
          if (x.rainId !== d.rainId || x === d) continue;
          if (x.winnerId) {
            // Un autre salon a gagné une fraction de seconde avant : on annule ce clic
            d.winnerId = null;
            d.claimedAt = null;
            delete d.wonInChannelId;
            return await interaction.reply({ content: `Trop tard ! <@${x.winnerId}> l'a récupéré en premier.`, ephemeral: true, allowedMentions: { parse: [] } });
          }
        }
        for (const x of Object.values(drops)) if (x.rainId === d.rainId) Object.assign(x, { winnerId: d.winnerId, claimedAt: d.claimedAt, wonInChannelId: d.channelId });
      }
      save();
      await interaction.update({ ...closedMessage(d), allowedMentions: { parse: [] } });
      if (d.rainId) closeRain(d.rainId, interaction.message.id).catch(() => {});
      await interaction.channel
        ?.send({ content: `🎉 Bravo <@${d.winnerId}> ! Tu as récupéré **${d.prize}** 🎁`, allowedMentions: { users: [d.winnerId] } })
        .catch(() => {});
      console.log(`🎁 Drop « ${d.prize} » récupéré par ${interaction.user.tag} en ${seconds(d.claimedAt - d.createdAt)}`);
      logger?.log?.(interaction.guild, {
        category: "giveaway",
        level: "ok",
        title: "Drop récupéré",
        description: `**${d.prize}** — <#${d.channelId}>\nGagnant : <@${d.winnerId}> (en ${seconds(d.claimedAt - d.createdAt)})\nLancé par <@${d.hostId}>`,
      });
    } catch (err) {
      console.error("Drop :", err);
    }
  });

  /* ---------- /drop ---------- */
  const definition = new SlashCommandBuilder()
    .setName("drop")
    .setDescription("Lancer un drop : le premier qui clique gagne le lot")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addStringOption((o) => o.setName("lot").setDescription("Ce qu'il y a à gagner (ex. Nitro 1 mois)").setRequired(true).setMaxLength(MAX_PRIZE))
    .addChannelOption((o) => o.setName("salon").setDescription("Salon du drop (par défaut : celui-ci)").addChannelTypes(0, 5))
    .toJSON();

  const rainDefinition = new SlashCommandBuilder()
    .setName("pluiedrop")
    .setDescription("Pluie de drops : le même lot dans tous les salons, le premier qui clique gagne")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addStringOption((o) => o.setName("lot").setDescription("Ce qu'il y a à gagner (ex. Nitro 1 mois)").setRequired(true).setMaxLength(MAX_PRIZE))
    .addChannelOption((o) => o.setName("categorie").setDescription("Seulement les salons de cette catégorie").addChannelTypes(4))
    .addBooleanOption((o) => o.setName("prives").setDescription("Aussi dans les salons privés (cachés à @everyone) ? Non par défaut"))
    .toJSON();

  async function handleRain(interaction) {
    if (!canDrop(interaction.member)) return interaction.reply({ content: "❌ Il faut la permission **Gérer le serveur**.", ephemeral: true });
    await interaction.deferReply({ ephemeral: true });
    try {
      const r = await launchRain(interaction.guild, interaction.member, interaction.options.getString("lot", true), {
        categoryId: interaction.options.getChannel("categorie")?.id ?? null,
        includePrivate: interaction.options.getBoolean("prives") ?? false,
      });
      return interaction.editReply(`🌧️ Pluie de drops lancée dans **${r.sent} salon(s)**.${r.failed.length ? `\n⚠️ Impossible dans : ${r.failed.map((n) => `#${n}`).join(", ")}` : ""}${r.channels >= RAIN_MAX_CHANNELS ? `\n-# Limité à ${RAIN_MAX_CHANNELS} salons.` : ""}`);
    } catch (err) {
      return interaction.editReply(`❌ ${err.message}`);
    }
  }

  async function handle(interaction) {
    if (interaction.commandName === "pluiedrop") return handleRain(interaction);
    const channel = interaction.options.getChannel("salon") ?? interaction.channel;
    try {
      const msg = await launch(channel, interaction.member, interaction.options.getString("lot", true));
      return interaction.reply({ content: `✅ Drop lancé dans ${channel} : ${msg.url}`, ephemeral: true });
    } catch (err) {
      return interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
    }
  }

  return {
    definitions: [definition, rainDefinition],
    handles: (name) => name === "drop" || name === "pluiedrop",
    handle,
    helpCategory: "communaute",
    helpAfter: "giveaway",
    // Pour le panneau web
    rain: {
      max: RAIN_MAX_CHANNELS,
      channels: (guild) =>
        candidateChannels(guild).map((x) => ({
          id: x.channel.id,
          name: x.channel.name,
          category: x.channel.parent?.name ?? null,
          public: x.public,
          auto: x.public && !x.excluded,
        })),
      launch: launchRain,
      cancel,
    },
    list: (guildId) => {
      const rains = new Map();
      const out = [];
      for (const [messageId, d] of Object.entries(drops).filter(([, x]) => x.guildId === guildId).sort(([, a], [, b]) => a.createdAt - b.createdAt)) {
        if (!d.rainId) {
          out.push({ messageId, ...d });
          continue;
        }
        const r = rains.get(d.rainId);
        if (r) {
          r.rainCount++;
          if (d.channelId === d.wonInChannelId) Object.assign(r, { messageId, channelId: d.channelId });
        } else {
          const item = { messageId, ...d, rainCount: 1 };
          rains.set(d.rainId, item);
          out.push(item);
        }
      }
      return out.sort((a, b) => b.createdAt - a.createdAt);
    },
  };
};
