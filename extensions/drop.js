/*
 * Drops : le premier qui clique sur le bouton gagne le lot (un seul gagnant).
 *
 *   .drop <lot>        dans n'importe quel salon (ex. « .drop Nitro 1 mois »)
 *   /drop lot:<lot>    la même chose en commande slash (et depuis le site)
 *
 * Réservé à ceux qui ont la permission « Gérer le serveur » (comme /giveaway).
 * Celui qui lance le drop ne peut pas le gagner.
 *
 * Données : data/drops.json → { messageId: { guildId, channelId, prize, hostId, createdAt, winnerId, claimedAt } }
 * Le bouton marche encore après un redémarrage du bot.
 */
const fs = require("fs");
const path = require("path");

const PREFIX = ".drop";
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
          .setTitle("🎁 DROP !")
          .setDescription(`Le **premier** qui clique sur le bouton gagne :\n## ${d.prize}`)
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
          .setDescription(`## ${d.prize}\n🏆 Gagné par <@${d.winnerId}> en **${seconds(d.claimedAt - d.createdAt)}**`)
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
      save();
      await interaction.update({ ...closedMessage(d), allowedMentions: { parse: [] } });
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

  async function handle(interaction) {
    const channel = interaction.options.getChannel("salon") ?? interaction.channel;
    try {
      const msg = await launch(channel, interaction.member, interaction.options.getString("lot", true));
      return interaction.reply({ content: `✅ Drop lancé dans ${channel} : ${msg.url}`, ephemeral: true });
    } catch (err) {
      return interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "drop",
    handle,
    helpCategory: "communaute",
    helpAfter: "giveaway",
    // Pour le panneau web
    list: (guildId) =>
      Object.entries(drops)
        .filter(([, d]) => d.guildId === guildId)
        .sort(([, a], [, b]) => b.createdAt - a.createdAt)
        .map(([messageId, d]) => ({ messageId, ...d })),
  };
};
