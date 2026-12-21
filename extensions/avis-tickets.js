/*
 * Avis des tickets.
 *
 * Quand un ticket est fermé, le bot envoie en MP à toutes les personnes du ticket
 * (l'auteur, les membres ajoutés et ceux qui ont écrit dedans) un message pour noter
 * le ticket de 1 à 5 étoiles. Un petit commentaire est possible mais pas obligatoire.
 * Chaque avis part dans le salon de logs « ⭐ Avis tickets » (réglable avec /logs ou sur le site).
 *
 * Données : data/ticket-avis.json → { tickets: { clé: {...} }, settings: { guildId: { enabled } } }
 * Les demandes d'avis sont gardées 30 jours.
 */
const fs = require("fs");
const path = require("path");

const KEEP_DAYS = 30;
const MAX_COMMENT = 1000;
const STAR_COLORS = { 1: 0xed4245, 2: 0xed4245, 3: 0xfaa61a, 4: 0x57f287, 5: 0x57f287 };

const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);

module.exports = function avisTickets({ client, discord, dataDir, logger }) {
  const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, Events } = discord;
  const FILE = path.join(dataDir, "ticket-avis.json");

  let data = { tickets: {}, settings: {} };
  try {
    data = { tickets: {}, settings: {}, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
  } catch {}
  function save() {
    const limit = Date.now() - KEEP_DAYS * 864e5;
    for (const [key, t] of Object.entries(data.tickets)) if (t.closedAt < limit) delete data.tickets[key];
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data));
  }

  const enabled = (guildId) => data.settings[guildId]?.enabled !== false;

  function askMessage(t, guild) {
    const embed = new EmbedBuilder()
      .setColor(0x7c5cff)
      .setTitle(`⭐ Ton avis sur le ticket n°${t.number}`)
      .setDescription(
        `Ton ticket sur **${guild.name}** vient d'être fermé.\n` +
          `Comment ça s'est passé ? **Choisis une note de 1 à 5 étoiles** avec les boutons ci-dessous.\n` +
          `-# Tu pourras aussi laisser un petit commentaire si tu veux (ce n'est pas obligatoire).`
      )
      .setFooter({ text: guild.name, iconURL: guild.iconURL?.() ?? undefined })
      .setTimestamp(t.closedAt);
    if (t.reason) embed.addFields({ name: "Demande", value: t.reason.slice(0, 300) });
    if (t.claimedByName) embed.addFields({ name: "Pris en charge par", value: t.claimedByName, inline: true });
    const row = new ActionRowBuilder().addComponents(
      [1, 2, 3, 4, 5].map((n) => new ButtonBuilder().setCustomId(`avis:${t.key}:${n}`).setLabel(String(n)).setEmoji("⭐").setStyle(n >= 4 ? ButtonStyle.Success : n === 3 ? ButtonStyle.Primary : ButtonStyle.Secondary))
    );
    return { embeds: [embed], components: [row] };
  }

  /* ---------------- Fermeture d'un ticket : demande d'avis en MP ---------------- */
  client.on("ticketClosed", async ({ guild, channel, ticket, participants = [], closer }) => {
    try {
      if (!enabled(guild.id)) return;
      const ids = [...new Set([ticket.ownerId, ...(ticket.members || []), ...participants].filter(Boolean))];
      const users = (await Promise.all(ids.map((id) => client.users.fetch(id).catch(() => null)))).filter((u) => u && !u.bot);
      if (!users.length) return;
      const closedAt = Date.now();
      const key = `${guild.id}-${ticket.number}-${closedAt.toString(36)}`;
      const claimed = ticket.claimedBy ? await client.users.fetch(ticket.claimedBy).catch(() => null) : null;
      const t = (data.tickets[key] = {
        key,
        guildId: guild.id,
        number: ticket.number,
        channelName: channel.name,
        reason: ticket.reason ?? "",
        ownerId: ticket.ownerId,
        claimedBy: ticket.claimedBy ?? null,
        claimedByName: claimed ? claimed.globalName || claimed.username : null,
        closerId: closer?.id ?? closer?.user?.id ?? null,
        openedAt: ticket.openedAt ?? null,
        closedAt,
        invited: users.map((u) => u.id),
        answers: {},
        dmFailed: [],
      });
      save();
      for (const user of users) {
        await user.send(askMessage(t, guild)).catch(() => t.dmFailed.push(user.id));
        await new Promise((r) => setTimeout(r, 400));
      }
      if (t.dmFailed.length) save();
      console.log(`[${guild.name}] ⭐ Avis demandé pour le ticket n°${t.number} à ${users.length - t.dmFailed.length}/${users.length} personne(s)`);
    } catch (err) {
      console.error("Avis tickets :", err);
    }
  });

  /* ---------------- Clic sur une note, puis formulaire du commentaire ---------------- */
  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isButton?.() && interaction.customId.startsWith("avis:")) {
        const [, key, n] = interaction.customId.split(":");
        const t = data.tickets[key];
        const note = Number(n);
        if (!t) return await interaction.reply({ content: "Cette demande d'avis a expiré (plus de 30 jours). Merci quand même !", ephemeral: true });
        if (!t.invited.includes(interaction.user.id)) return await interaction.reply({ content: "Cette demande d'avis ne te concerne pas.", ephemeral: true });
        const done = t.answers[interaction.user.id];
        if (done) return await interaction.reply({ content: `Tu as déjà donné ton avis : ${stars(done.stars)} (${done.stars}/5). Merci !`, ephemeral: true });
        const modal = new ModalBuilder()
          .setCustomId(`avism:${key}:${note}`)
          .setTitle(`Ta note : ${stars(note)} (${note}/5)`)
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId("comment")
                .setLabel("Un petit commentaire ? (facultatif)")
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(false)
                .setMaxLength(MAX_COMMENT)
                .setPlaceholder("Laisse vide si tu ne veux rien ajouter, puis clique sur Envoyer")
            )
          );
        return await interaction.showModal(modal);
      }

      if (interaction.isModalSubmit?.() && interaction.customId.startsWith("avism:")) {
        const [, key, n] = interaction.customId.split(":");
        const t = data.tickets[key];
        const note = Math.min(5, Math.max(1, Number(n) || 0));
        if (!t) return await interaction.reply({ content: "Cette demande d'avis a expiré. Merci quand même !", ephemeral: true });
        if (!t.invited.includes(interaction.user.id)) return await interaction.reply({ content: "Cette demande d'avis ne te concerne pas.", ephemeral: true });
        if (t.answers[interaction.user.id]) return await interaction.reply({ content: "Tu as déjà donné ton avis. Merci !", ephemeral: true });
        const comment = (interaction.fields.getTextInputValue("comment") || "").trim().slice(0, MAX_COMMENT);
        // Enregistré avant tout await : un double envoi ne compte qu'une fois
        t.answers[interaction.user.id] = { stars: note, comment, at: Date.now() };
        save();

        const guild = client.guilds.cache.get(t.guildId);
        const thanks = new EmbedBuilder()
          .setColor(STAR_COLORS[note])
          .setTitle(`✅ Merci pour ton avis !`)
          .setDescription(`Ticket n°${t.number}${guild ? ` sur **${guild.name}**` : ""}\n**${stars(note)}** (${note}/5)${comment ? `\n> ${comment.replace(/\n/g, "\n> ")}` : ""}`)
          .setTimestamp();
        if (interaction.isFromMessage?.()) await interaction.update({ embeds: [thanks], components: [] });
        else await interaction.reply({ embeds: [thanks] });

        if (!guild) return;
        const role = interaction.user.id === t.ownerId ? "auteur du ticket" : interaction.user.id === t.claimedBy ? "staff qui a pris le ticket" : "participant";
        await logger.log(guild, {
          category: "avis",
          level: note >= 4 ? "ok" : note === 3 ? "warn" : "danger",
          title: `Avis sur le ticket n°${t.number} : ${stars(note)} (${note}/5)`,
          description: comment ? `💬 ${comment}` : "*Aucun commentaire.*",
          user: interaction.user,
          fields: [
            { name: "Note", value: `${"⭐".repeat(note)} **${note}/5**`, inline: true },
            { name: "Membre", value: `${interaction.user} (${role})`, inline: true },
            { name: "Ticket", value: `n°${t.number} · #${t.channelName}`, inline: true },
            { name: "Auteur du ticket", value: `<@${t.ownerId}>`, inline: true },
            { name: "Pris en charge par", value: t.claimedBy ? `<@${t.claimedBy}>` : "personne", inline: true },
            { name: "Fermé par", value: t.closerId ? `<@${t.closerId}>` : "inconnu", inline: true },
          ],
        });
      }
    } catch (err) {
      console.error("Avis tickets :", err);
      if (interaction.isRepliable?.() && !interaction.replied && !interaction.deferred) interaction.reply({ content: "Une erreur est survenue.", ephemeral: true }).catch(() => {});
    }
  });

  /* ---------------- Pour le site ---------------- */
  function summary(guildId) {
    const tickets = Object.values(data.tickets).filter((t) => t.guildId === guildId);
    const reviews = tickets
      .flatMap((t) => Object.entries(t.answers).map(([userId, a]) => ({ ...a, userId, number: t.number, channelName: t.channelName, ownerId: t.ownerId, claimedBy: t.claimedBy, closerId: t.closerId })))
      .sort((a, b) => b.at - a.at);
    const distribution = [1, 2, 3, 4, 5].map((n) => reviews.filter((r) => r.stars === n).length);
    return {
      enabled: enabled(guildId),
      requests: tickets.reduce((s, t) => s + t.invited.length - (t.dmFailed?.length || 0), 0),
      count: reviews.length,
      average: reviews.length ? Math.round((reviews.reduce((s, r) => s + r.stars, 0) / reviews.length) * 10) / 10 : null,
      distribution,
      reviews: reviews.slice(0, 100),
    };
  }
  function setEnabled(guildId, on) {
    data.settings[guildId] = { ...data.settings[guildId], enabled: !!on };
    save();
  }

  return {
    definitions: [],
    handles: () => false,
    handle: () => {},
    flush: save,
    // Pour le site
    avis: { summary, setEnabled },
  };
};
