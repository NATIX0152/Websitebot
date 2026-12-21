/*
 * /lockauto : un deuxième /lock, déclenché par un message.
 *
 *   /lockauto activer membre:@X role:@Y salon:#…   prépare le verrouillage
 *   /lockauto annuler salon:#…                     l'annule
 *   /lockauto liste                                voir ceux qui attendent
 *
 * Dès que le membre choisi (ou quelqu'un qui a le rôle choisi) écrit dans le salon,
 * le bot verrouille le salon tout de suite (comme /lock, /unlock le déverrouille) et
 * supprime les messages des autres envoyés juste avant (option « avant », 10 s par défaut)
 * et juste après : le dernier message du salon est celui de la personne choisie.
 * Le bot n'écrit rien dans le salon.
 *
 * Données : data/lock-auto.json → { channelId: { guildId, userId, roleId, by, at } }
 */
const fs = require("fs");
const path = require("path");

const DEFAULT_BEFORE_S = 10; // messages des autres supprimés s'ils sont arrivés dans ces secondes AVANT le sien
const CLEANUP_MS = 8000; // pendant ce temps après le déclenchement, les messages des autres sont supprimés

module.exports = function lockAuto({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, Events } = discord;
  const FILE = path.join(dataDir, "lock-auto.json");
  let traps = {};
  try {
    traps = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    traps = {};
  }
  const save = () => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(traps, null, 2));
  };

  // Salons qui viennent d'être verrouillés : { channelId: { trap, triggerId, until } }
  const cleaning = new Map();

  const isTarget = (trap, message) =>
    message.author.id === trap.userId || (!!trap.roleId && !!message.member?.roles.cache.has(trap.roleId));
  const who = (t) => [t.userId ? `<@${t.userId}>` : null, t.roleId ? `<@&${t.roleId}>` : null].filter(Boolean).join(" ou ");

  async function removeAfter(channel, state) {
    const after = await channel.messages.fetch({ after: state.triggerId, limit: 100 }).catch(() => null);
    const bad = [...(after?.values() ?? [])].filter((m) => !isTarget(state.trap, m) && m.author.id !== client.user.id);
    if (!bad.length) return 0;
    const fresh = bad.filter((m) => Date.now() - m.createdTimestamp < 13 * 864e5);
    if (fresh.length >= 2) await channel.bulkDelete(fresh, true).catch(() => Promise.all(fresh.map((m) => m.delete().catch(() => {}))));
    else await Promise.all(fresh.map((m) => m.delete().catch(() => {})));
    return bad.length;
  }

  async function removeBefore(channel, state, trigger) {
    const seconds = state.trap.before ?? DEFAULT_BEFORE_S;
    if (!seconds) return 0;
    const since = trigger.createdTimestamp - seconds * 1000;
    const before = await channel.messages.fetch({ before: trigger.id, limit: 100 }).catch(() => null);
    const bad = [...(before?.values() ?? [])].filter((m) => m.createdTimestamp >= since && !isTarget(state.trap, m) && m.author.id !== client.user.id);
    if (bad.length >= 2) await channel.bulkDelete(bad, true).catch(() => Promise.all(bad.map((m) => m.delete().catch(() => {}))));
    else await Promise.all(bad.map((m) => m.delete().catch(() => {})));
    return bad.length;
  }

  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild) return;
    const channelId = message.channelId;

    // Juste après le verrouillage : on supprime les messages des autres arrivés en même temps
    const state = cleaning.get(channelId);
    if (state && Date.now() < state.until) {
      if (!isTarget(state.trap, message) && message.author.id !== client.user.id && BigInt(message.id) > BigInt(state.triggerId)) {
        message.delete().catch(() => {});
        state.deleted++;
      }
      return;
    }

    const trap = traps[channelId];
    if (!trap || message.author.bot || !isTarget(trap, message)) return;

    // Déclenchement (synchrone : un seul déclenchement même si deux messages arrivent ensemble)
    delete traps[channelId];
    const s = { trap, triggerId: message.id, until: Date.now() + CLEANUP_MS, deleted: 0 };
    cleaning.set(channelId, s);
    save();
    const channel = message.channel;
    const reason = `/lockauto : message de ${message.author.tag}`;
    let locked = true;
    try {
      await channel.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, AddReactions: false }, { reason });
      await channel.permissionOverwrites.edit(message.guild.members.me, { SendMessages: true }, { reason }).catch(() => {});
    } catch {
      locked = false;
    }
    const [afterCount, beforeCount] = await Promise.all([removeAfter(channel, s), removeBefore(channel, s, message).catch(() => 0)]);
    s.deleted += afterCount;
    s.deletedBefore = beforeCount;
    setTimeout(async () => {
      s.deleted += await removeAfter(channel, s).catch(() => 0);
      cleaning.delete(channelId);
      logger.log(message.guild, {
        level: locked ? "warn" : "danger",
        title: locked ? "Salon verrouillé automatiquement (/lockauto)" : "/lockauto : verrouillage impossible",
        description: `${channel} : ${message.author} a écrit → ${locked ? "salon verrouillé" : "je n'ai pas la permission de verrouiller le salon"}.\n${s.deletedBefore || 0} message(s) des autres supprimé(s) juste avant le sien, ${s.deleted} après.\n[Voir le message](${message.url}) · \`/unlock\` pour déverrouiller.`,
      });
    }, CLEANUP_MS).unref?.();
  });

  // Un salon supprimé n'a plus besoin de son verrouillage auto
  client.on(Events.ChannelDelete, (channel) => {
    if (traps[channel.id]) {
      delete traps[channel.id];
      save();
    }
  });

  const definition = new SlashCommandBuilder()
    .setName("lockauto")
    .setDescription("Verrouiller un salon dès qu'un membre ou un rôle choisi y écrit")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("activer")
        .setDescription("Le salon se verrouille dès que ce membre (ou ce rôle) y écrit")
        .addUserOption((o) => o.setName("membre").setDescription("Membre qui déclenche le verrouillage"))
        .addRoleOption((o) => o.setName("role").setDescription("Rôle qui déclenche le verrouillage"))
        .addChannelOption((o) => o.setName("salon").setDescription("Salon (par défaut : celui-ci)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice))
        .addIntegerOption((o) => o.setName("avant").setDescription(`Supprimer les messages des autres envoyés dans les X secondes avant le sien (défaut ${DEFAULT_BEFORE_S}, 0 = aucun)`).setMinValue(0).setMaxValue(600))
    )
    .addSubcommand((s) =>
      s
        .setName("annuler")
        .setDescription("Annuler le verrouillage automatique d'un salon")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon (par défaut : celui-ci)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice))
    )
    .addSubcommand((s) => s.setName("liste").setDescription("Voir les verrouillages automatiques en attente"));

  async function handle(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const channel = interaction.options.getChannel("salon") ?? interaction.channel;
    if (sub === "activer") {
      const user = interaction.options.getUser("membre");
      const role = interaction.options.getRole("role");
      if (!user && !role) return interaction.reply({ content: "❌ Choisis un **membre** et/ou un **rôle**.", ephemeral: true });
      if (user?.bot) return interaction.reply({ content: "❌ Choisis un membre, pas un bot.", ephemeral: true });
      if (role?.id === guild.id) return interaction.reply({ content: "❌ @everyone n'est pas possible : choisis un rôle précis.", ephemeral: true });
      const me = guild.members.me;
      if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages])) {
        return interaction.reply({ content: `❌ Il me faut les permissions « Gérer les salons » et « Gérer les messages » dans ${channel}.`, ephemeral: true });
      }
      const before = interaction.options.getInteger("avant") ?? DEFAULT_BEFORE_S;
      traps[channel.id] = { guildId: guild.id, userId: user?.id ?? null, roleId: role?.id ?? null, before, by: interaction.user.id, at: Date.now() };
      save();
      logger.log(guild, { title: "Verrouillage automatique préparé", description: `${channel} se verrouillera dès que ${who(traps[channel.id])} y écrira (par ${interaction.user}).` });
      // Réponse visible seulement par toi : rien n'apparaît dans le salon
      return interaction.reply({
        content: `🎯 Prêt : ${channel} se verrouillera **dès que** ${who(traps[channel.id])} y écrira. Les messages des autres envoyés ${before ? `dans les **${before} s avant** son message et ` : ""}juste après seront supprimés, pour que son message soit le dernier.\n-# \`/lockauto annuler\` pour annuler · \`/unlock\` pour déverrouiller ensuite.`,
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
    }
    if (sub === "annuler") {
      if (!traps[channel.id]) return interaction.reply({ content: `Aucun verrouillage automatique en attente dans ${channel}.`, ephemeral: true });
      delete traps[channel.id];
      save();
      return interaction.reply({ content: `✅ Verrouillage automatique de ${channel} annulé.`, ephemeral: true });
    }
    const list = Object.entries(traps).filter(([, t]) => t.guildId === guild.id);
    return interaction.reply({
      content: list.length
        ? `🎯 **Verrouillages automatiques en attente**\n${list.map(([id, t]) => `• <#${id}> → dès que ${who(t)} écrit · supprime ${t.before ?? DEFAULT_BEFORE_S} s avant (préparé par <@${t.by}>, <t:${Math.floor(t.at / 1000)}:R>)`).join("\n")}`
        : "Aucun verrouillage automatique en attente.",
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  }

  return {
    definitions: [definition],
    handles: (name) => name === "lockauto",
    handle,
    helpCategory: "moderation",
    helpAfter: "lock",
    flush: save,
  };
};
