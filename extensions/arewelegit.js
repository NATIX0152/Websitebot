/*
 * /arewelegit : message « Sommes-nous legit ? » avec la bannière en grand, la photo dans le petit
 * carré (miniature) et deux boutons ✅ Legit / ❌ Pas legit avec leur compteur.
 * Un vote par membre (on peut changer d'avis ; recliquer sur le même bouton retire le vote).
 *
 * Images : extensions/images/legit-banniere.jpg et legit-photo.jpg (remplaçables).
 * Données : data/arewelegit.json → { messageId: { guildId, channelId, yes: [ids], no: [ids] } }
 */
const fs = require("fs");
const path = require("path");

const BANNER = path.join(__dirname, "images", "legit-banniere.jpg");
const PHOTO = path.join(__dirname, "images", "legit-photo.jpg");

module.exports = function arewelegit({ client, discord, dataDir, tickets, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ChannelType, AttachmentBuilder, Events } = discord;
  const FILE = path.join(dataDir, "arewelegit.json");
  let polls = {};
  try {
    polls = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    polls = {};
  }
  let timer = null;
  const saveNow = () => {
    clearTimeout(timer);
    timer = null;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(polls));
  };
  const saveSoon = () => {
    if (!timer) timer = setTimeout(saveNow, 2000);
  };

  function embedOf(p, text) {
    const yes = p.yes.length;
    const no = p.no.length;
    const total = yes + no;
    const pct = total ? Math.round((yes / total) * 100) : 0;
    // Pas de barre avant le premier vote (les carrés blancs ressortaient mal sur le thème sombre)
    const bar = total ? "🟩".repeat(Math.round(pct / 10)) + "🟥".repeat(10 - Math.round(pct / 10)) + "\n" : "";
    return new EmbedBuilder()
      .setColor(0xc89b7b)
      .setTitle("Sommes-nous legit ?")
      .setDescription(
        `${text || p.text || "Tu as déjà acheté chez nous ou fait un échange avec nous ? Dis-nous si on est **legit** !"}\n\n` +
          `${bar}✅ **${yes}** legit · ❌ **${no}** pas legit${total ? ` · **${pct} %** legit` : ""}`
      )
      .setThumbnail("attachment://legit-photo.jpg")
      .setImage("attachment://legit-banniere.jpg")
      .setFooter({ text: "Un vote par personne · clique à nouveau pour retirer ton vote" });
  }
  const rowOf = (p) =>
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("legit:yes").setEmoji("✅").setLabel(`Legit (${p.yes.length})`).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("legit:no").setEmoji("❌").setLabel(`Pas legit (${p.no.length})`).setStyle(ButtonStyle.Danger)
    );

  const definition = new SlashCommandBuilder()
    .setName("arewelegit")
    .setDescription("Poster le message « Sommes-nous legit ? » avec vote ✅ / ❌")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addChannelOption((o) => o.setName("salon").setDescription("Salon où poster (par défaut : celui-ci)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addStringOption((o) => o.setName("texte").setDescription("Texte du message (facultatif)").setMaxLength(1000));

  async function post(channel, text) {
    if (!channel?.isTextBased?.() || !channel.guild) throw new Error("Choisis un salon textuel du serveur.");
    if (!channel.permissionsFor(channel.guild.members.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles])) {
      throw new Error(`Je ne peux pas poster dans ${channel} (il me faut Envoyer des messages, Intégrer des liens et Joindre des fichiers).`);
    }
    const p = { guildId: channel.guild.id, channelId: channel.id, text: text || null, yes: [], no: [] };
    const msg = await channel.send({
      embeds: [embedOf(p)],
      components: [rowOf(p)],
      files: [new AttachmentBuilder(BANNER, { name: "legit-banniere.jpg" }), new AttachmentBuilder(PHOTO, { name: "legit-photo.jpg" })],
      allowedMentions: { parse: [] },
    });
    polls[msg.id] = p;
    saveNow();
    return msg;
  }

  async function handle(interaction) {
    const channel = interaction.options.getChannel("salon") ?? interaction.channel;
    try {
      const msg = await post(channel, interaction.options.getString("texte"));
      return interaction.reply({ content: `✅ Message posté dans ${channel} : ${msg.url}`, ephemeral: true });
    } catch (err) {
      return interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
    }
  }

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton?.() || !interaction.customId.startsWith("legit:")) return;
    const p = polls[interaction.message.id];
    if (!p) return interaction.reply({ content: "Ce vote n'existe plus.", ephemeral: true }).catch(() => {});
    const uid = interaction.user.id;
    const choice = interaction.customId === "legit:yes" ? "yes" : "no";
    const other = choice === "yes" ? "no" : "yes";
    const had = p[choice].includes(uid);
    p[other] = p[other].filter((id) => id !== uid);
    p[choice] = had ? p[choice].filter((id) => id !== uid) : [...p[choice], uid];
    saveSoon();
    // On ne renvoie pas les images : l'intégration garde ses pièces jointes
    await interaction.update({ embeds: [embedOf(p)], components: [rowOf(p)] }).catch(() => {});
    if (choice === "no" && !had) {
      // ❌ : ticket avec la personne et l'owner — « On scam ? Pas de preuve = ban »
      const msg = await openScamTicket(interaction.guild, interaction.user, p).catch((err) => `❌ Tu as voté **pas legit**, mais je n'ai pas pu ouvrir le ticket (${err.message}).`);
      return interaction.followUp({ content: msg, ephemeral: true }).catch(() => {});
    }
    interaction
      .followUp({ content: had ? "Ton vote est retiré." : choice === "yes" ? "✅ Merci, tu as voté **legit** !" : "❌ Tu as voté **pas legit**.", ephemeral: true })
      .catch(() => {});
  });

  /** Ouvre (une seule fois par personne et par message) le ticket « On scam ? ». Renvoie le message à afficher. */
  async function openScamTicket(guild, user, p) {
    p.tickets ??= {};
    const existing = p.tickets[user.id] && guild.channels.cache.get(p.tickets[user.id]);
    if (existing) return `❌ Tu as voté **pas legit**. Ton ticket est déjà ouvert : ${existing}`;
    if (!tickets?.openTicketFor) throw new Error("système de tickets indisponible");
    const owners = [guild.ownerId, ...String(process.env.LEGIT_OWNERS || "").split(/[\s,]+/).filter((id) => /^\d{15,22}$/.test(id))];
    const channel = await tickets.openTicketFor(guild, user, {
      reason: "On scam ? Pas de preuve = ban",
      members: owners,
      title: "❌ On scam ?",
      description:
        `${user} a voté **pas legit** sur « Sommes-nous legit ? ».\n\n` +
        "**Motif : On scam ? Pas de preuve = ban**\n\n" +
        "Envoie ici tes **preuves** (captures d'écran, messages, paiements…).\n" +
        "⚠️ Sans preuve, c'est un **ban**.",
    });
    p.tickets[user.id] = channel.id;
    saveNow();
    logger?.log(guild, { category: "tickets", level: "warn", title: "Vote « pas legit »", description: `${user} a voté ❌ : ticket ${channel} ouvert (on scam ? pas de preuve = ban)`, user });
    return `❌ Tu as voté **pas legit**. Un ticket est ouvert avec les owners : ${channel}\nEnvoie tes preuves là-bas. **Pas de preuve = ban.**`;
  }

  client.on(Events.MessageDelete, (m) => {
    if (polls[m.id]) {
      delete polls[m.id];
      saveNow();
    }
  });

  return {
    definitions: [definition],
    handles: (name) => name === "arewelegit",
    handle,
    helpCategory: "communaute",
    helpAfter: "quiz",
    flush: () => timer && saveNow(),
    arewelegit: {
      post,
      list: (guildId) =>
        Object.entries(polls)
          .filter(([, p]) => p.guildId === guildId)
          .map(([messageId, p]) => ({ messageId, channelId: p.channelId, text: p.text, yes: p.yes.length, no: p.no.length }))
          .reverse(),
    },
  };
};
