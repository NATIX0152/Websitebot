/*
 * /hide   : cache un salon (il passe en privé : @everyone ne le voit plus)
 * /unhide : le rend de nouveau visible
 *
 * Les rôles et membres qui ont déjà un accès précis au salon, et les administrateurs,
 * le voient toujours. L'option « role » permet de laisser un rôle y accéder (ex. @Staff).
 */
module.exports = function salonCache({ discord, logger }) {
  const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, OverwriteType } = discord;
  const TYPES = [ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildStageVoice, ChannelType.GuildMedia].filter((t) => t !== undefined);

  const definitions = [
    new SlashCommandBuilder()
      .setName("hide")
      .setDescription("Cacher un salon : il passe en privé (@everyone ne le voit plus)")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .setDMPermission(false)
      .addChannelOption((o) => o.setName("salon").setDescription("Salon à cacher (par défaut : celui-ci)").addChannelTypes(...TYPES))
      .addRoleOption((o) => o.setName("role").setDescription("Rôle qui pourra quand même voir le salon (ex. @Staff)"))
      .addStringOption((o) => o.setName("raison").setDescription("Raison").setMaxLength(300)),
    new SlashCommandBuilder()
      .setName("unhide")
      .setDescription("Rendre un salon caché de nouveau visible par tout le monde")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .setDMPermission(false)
      .addChannelOption((o) => o.setName("salon").setDescription("Salon à rendre visible (par défaut : celui-ci)").addChannelTypes(...TYPES))
      .addStringOption((o) => o.setName("raison").setDescription("Raison").setMaxLength(300)),
  ];

  const isHidden = (channel) => !!channel.permissionOverwrites?.cache.get(channel.guild.id)?.deny.has(PermissionFlagsBits.ViewChannel);

  /** Cache ou montre un salon. Utilisé par la commande et par le site. */
  async function setHidden(channel, hidden, { by, role, reason } = {}) {
    const guild = channel.guild;
    const me = guild.members.me;
    if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles]) && !me.permissions.has(PermissionFlagsBits.Administrator)) {
      throw new Error("Il me manque les permissions « Gérer les salons » et « Gérer les rôles » sur ce salon.");
    }
    const why = `${hidden ? "Salon caché" : "Salon rendu visible"} par ${by?.tag ?? by?.username ?? "le panneau"}${reason ? ` : ${reason}` : ""}`;
    if (hidden) {
      // Le bot garde l'accès, sinon il ne pourrait plus gérer le salon
      if (!me.permissions.has(PermissionFlagsBits.Administrator)) {
        await channel.permissionOverwrites.edit(me, { ViewChannel: true }, { reason: why, type: OverwriteType.Member });
      }
      if (role && role.id !== guild.id) await channel.permissionOverwrites.edit(role, { ViewChannel: true }, { reason: why, type: OverwriteType.Role });
      await channel.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false }, { reason: why, type: OverwriteType.Role });
    } else {
      await channel.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: null }, { reason: why, type: OverwriteType.Role });
    }
    logger.log(guild, {
      category: "securite",
      level: hidden ? "warn" : "ok",
      title: hidden ? "Salon caché" : "Salon de nouveau visible",
      description: `${channel} (**#${channel.name}**) par ${by ?? "le panneau"}${role && hidden ? `\nToujours visible pour : ${role}` : ""}\nRaison : ${reason ?? "aucune"}`,
    });
  }

  function hiddenChannels(guild) {
    return guild.channels.cache.filter((c) => c.permissionOverwrites && isHidden(c)).map((c) => ({ id: c.id, name: c.name, type: c.type, category: c.parent?.name ?? null }));
  }

  async function handle(interaction) {
    const hide = interaction.commandName === "hide";
    const channel = interaction.options.getChannel("salon") ?? interaction.channel;
    const role = hide ? interaction.options.getRole("role") : null;
    const reason = interaction.options.getString("raison");
    const real = interaction.guild.channels.cache.get(channel.id) ?? channel;
    if (!real.permissionOverwrites) return interaction.reply({ content: "❌ Ce salon ne peut pas être caché (choisis un salon du serveur, pas un fil).", ephemeral: true });
    if (hide && isHidden(real) && !role) return interaction.reply({ content: `🙈 ${real} est déjà caché. Utilise \`/unhide\` pour le rendre visible.`, ephemeral: true });
    if (!hide && !isHidden(real)) return interaction.reply({ content: `👀 ${real} est déjà visible par tout le monde.`, ephemeral: true });
    try {
      await setHidden(real, hide, { by: interaction.user, role, reason });
    } catch (err) {
      return interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
    }
    const here = real.id === interaction.channelId;
    return interaction.reply({
      content: hide
        ? `🙈 ${real} est maintenant **caché** : @everyone ne le voit plus.${role ? `\n👀 ${role} peut toujours le voir.` : ""}\n-# Les rôles qui avaient déjà un accès précis à ce salon et les administrateurs le voient encore. \`/unhide\` pour annuler.`
        : `👀 ${real} est de nouveau **visible** par tout le monde.`,
      ephemeral: !here,
      allowedMentions: { parse: [] },
    });
  }

  return {
    definitions,
    handles: (name) => name === "hide" || name === "unhide",
    handle,
    helpCategory: "moderation",
    helpAfter: "unlock",
    // Pour le site
    setHidden,
    hiddenChannels,
    isHidden,
  };
};
