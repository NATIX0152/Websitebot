/*
 * /renew : recrée un salon à l'identique (même nom, catégorie, position, sujet, permissions,
 * mode lent…) puis supprime l'ancien. Tous les messages disparaissent.
 *
 * Le bot demande une confirmation (boutons). L'option « confirmer:oui » la saute (utile depuis le site).
 * Les réglages du bot qui pointaient vers l'ancien salon (logs, bienvenue, niveaux…) sont
 * mis à jour avec le nouveau salon.
 * Il faut la permission « Gérer les salons ».
 */
module.exports = function renew({ client, discord, logger, store }) {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ChannelType, Events } = discord;
  const TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildForum].filter((t) => t !== undefined);

  const definition = new SlashCommandBuilder()
    .setName("renew")
    .setDescription("Recréer un salon à l'identique (tous les messages sont effacés)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setDMPermission(false)
    .addChannelOption((o) => o.setName("salon").setDescription("Salon à recréer (par défaut : celui-ci)").addChannelTypes(...TYPES))
    .addBooleanOption((o) => o.setName("confirmer").setDescription("Recréer tout de suite, sans demander de confirmation"));

  /** Remplace l'ancien ID de salon par le nouveau dans les réglages du bot. Renvoie le nombre de réglages changés. */
  function remap(guildId, oldId, newId) {
    if (!store) return 0;
    const cfg = store.get(guildId);
    let changed = 0;
    for (const [key, value] of Object.entries(cfg)) {
      if (value === null || value === undefined) continue;
      const json = JSON.stringify(value);
      if (!json.includes(oldId)) continue;
      store.set(guildId, key, JSON.parse(json.split(`"${oldId}"`).join(`"${newId}"`)));
      changed++;
    }
    return changed;
  }

  /** Recrée le salon. Utilisé par la commande (et donc par le site). */
  async function renewChannel(channel, by) {
    const guild = channel.guild;
    const me = guild.members.me;
    if (!channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageChannels)) throw new Error("Il me manque la permission « Gérer les salons » sur ce salon.");
    if (!channel.deletable) throw new Error("Discord ne permet pas de supprimer ce salon (salon des règles ou des mises à jour d'un serveur communautaire ?).");
    const position = channel.rawPosition ?? channel.position;
    const reason = `/renew par ${by?.tag ?? by?.username ?? "le panneau"}`;
    const fresh = await channel.clone({ reason });
    try {
      await fresh.setPosition(position, { reason }).catch(() => {});
      await channel.delete(reason);
    } catch (err) {
      await fresh.delete("Échec de /renew").catch(() => {});
      throw new Error(`Impossible de supprimer l'ancien salon : ${err.rawError?.message || err.message}`);
    }
    const remapped = remap(guild.id, channel.id, fresh.id);
    logger.log(guild, {
      category: "securite",
      level: "warn",
      title: "Salon recréé (/renew)",
      description: `**#${channel.name}** recréé à l'identique par ${by ?? "le panneau"} → ${fresh}${remapped ? `\n${remapped} réglage(s) du bot mis à jour vers le nouveau salon.` : ""}`,
    });
    if (fresh.isTextBased?.()) {
      await fresh
        .send({
          embeds: [new EmbedBuilder().setColor(0x7c5cff).setDescription(`♻️ Salon recréé par ${by ?? "le panneau"}`).setTimestamp()],
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
    }
    return { channel: fresh, remapped };
  }

  async function handle(interaction) {
    const target = interaction.options.getChannel("salon") ?? interaction.channel;
    const channel = interaction.guild.channels.cache.get(target.id);
    if (!channel || !TYPES.includes(channel.type)) return interaction.reply({ content: "❌ Ce salon ne peut pas être recréé (choisis un salon texte, vocal ou forum).", ephemeral: true });
    if (interaction.options.getBoolean("confirmer")) {
      await interaction.deferReply({ ephemeral: true });
      try {
        const { channel: fresh } = await renewChannel(channel, interaction.user);
        await interaction.editReply(`✅ ${fresh} a été recréé à l'identique.`).catch(() => {});
      } catch (err) {
        await interaction.editReply(`❌ ${err.message}`).catch(() => {});
      }
      return;
    }
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`renew:ok:${channel.id}:${interaction.user.id}`).setStyle(ButtonStyle.Danger).setEmoji("♻️").setLabel("Recréer le salon"),
      new ButtonBuilder().setCustomId(`renew:no:${channel.id}:${interaction.user.id}`).setStyle(ButtonStyle.Secondary).setLabel("Annuler")
    );
    return interaction.reply({
      content: `⚠️ Recréer ${channel} ? Le salon sera supprimé puis recréé à l'identique (même nom, catégorie, permissions…). **Tous les messages seront perdus.**`,
      components: [row],
      ephemeral: true,
    });
  }

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton?.() || !interaction.customId.startsWith("renew:")) return;
    const [, action, channelId, userId] = interaction.customId.split(":");
    try {
      if (interaction.user.id !== userId) return await interaction.reply({ content: "Ce bouton n'est pas pour toi.", ephemeral: true });
      if (action === "no") return await interaction.update({ content: "Annulé.", components: [] });
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) return await interaction.update({ content: "❌ Il faut la permission « Gérer les salons ».", components: [] });
      const channel = interaction.guild?.channels.cache.get(channelId);
      if (!channel) return await interaction.update({ content: "❌ Ce salon n'existe plus.", components: [] });
      await interaction.update({ content: `⏳ Recréation de ${channel}…`, components: [] });
      const { channel: fresh } = await renewChannel(channel, interaction.user);
      // Si on a recréé le salon où on a tapé la commande, ce message a disparu avec lui
      if (channel.id !== interaction.channelId) await interaction.editReply(`✅ ${fresh} a été recréé à l'identique.`).catch(() => {});
    } catch (err) {
      const msg = { content: `❌ ${err.message}`, components: [] };
      if (interaction.replied || interaction.deferred) await interaction.editReply(msg).catch(() => {});
      else await interaction.reply({ ...msg, ephemeral: true }).catch(() => {});
    }
  });

  return {
    definitions: [definition],
    handles: (name) => name === "renew",
    handle,
    helpCategory: "moderation",
    helpAfter: "unhide",
    renewChannel,
  };
};
