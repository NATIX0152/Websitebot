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
const CLEANUP_MS = 6000; // pendant ce temps après le déclenchement, les messages des autres sont supprimés

module.exports = function lockAuto({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, Events, OverwriteType } = discord;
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

  // Permissions d'avant le verrouillage, pour /unlock : { channelId: { guildId, overwrites, at } }
  const LOCKS_FILE = path.join(dataDir, "lock-auto-saved.json");
  let locks = {};
  try {
    locks = JSON.parse(fs.readFileSync(LOCKS_FILE, "utf8"));
  } catch {
    locks = {};
  }
  const saveLocks = () => {
    fs.mkdirSync(path.dirname(LOCKS_FILE), { recursive: true });
    fs.writeFileSync(LOCKS_FILE, JSON.stringify(locks));
  };

  // Salons qui viennent d'être verrouillés : { channelId: { trap, triggerId, until } }
  const cleaning = new Map();

  const isTarget = (trap, message) =>
    message.author.id === trap.userId || (!!trap.roleId && !!message.member?.roles.cache.has(trap.roleId));
  const who = (t) => [t.userId ? `<@${t.userId}>` : null, t.roleId ? `<@&${t.roleId}>` : null].filter(Boolean).join(" ou ");

  // IDs déjà supprimés (ou en cours) par salon, pour ne jamais supprimer deux fois
  const doneIds = new Map();
  const markDone = (channelId, ids) => {
    if (!doneIds.has(channelId)) doneIds.set(channelId, new Set());
    const set = doneIds.get(channelId);
    const fresh = ids.filter((id) => !set.has(id));
    fresh.forEach((id) => set.add(id));
    return fresh;
  };

  /** Supprime tout de suite (1 message : suppression directe, plusieurs : une seule requête groupée). */
  async function wipe(channel, messages) {
    const ids = markDone(channel.id, messages.filter((m) => Date.now() - m.createdTimestamp < 13 * 864e5).map((m) => m.id));
    if (!ids.length) return 0;
    if (ids.length === 1) await channel.messages.delete(ids[0]).catch(() => {});
    else await channel.bulkDelete(ids, true).catch(() => Promise.all(ids.map((id) => channel.messages.delete(id).catch(() => {}))));
    return ids.length;
  }

  // Messages à supprimer : ceux des autres, juste avant (fenêtre « avant ») ou après celui de la cible
  const isBadAfter = (state, m) => BigInt(m.id) > BigInt(state.triggerId) && !isTarget(state.trap, m) && m.author.id !== client.user.id;
  const isBadBefore = (state, since, m) => BigInt(m.id) < BigInt(state.triggerId) && m.createdTimestamp >= since && !isTarget(state.trap, m) && m.author.id !== client.user.id;
  const sinceOf = (state, trigger) => trigger.createdTimestamp - (state.trap.before ?? DEFAULT_BEFORE_S) * 1000;

  /** Version rapide : uniquement les messages déjà en mémoire (aucune requête pour les trouver). */
  function wipeFromCache(channel, state, trigger) {
    const since = sinceOf(state, trigger);
    const useBefore = (state.trap.before ?? DEFAULT_BEFORE_S) > 0;
    const bad = [...channel.messages.cache.values()].filter((m) => isBadAfter(state, m) || (useBefore && isBadBefore(state, since, m)));
    return wipe(channel, bad);
  }

  /** Version complète : demande à Discord les messages autour, pour ceux que le bot n'avait pas en mémoire. */
  async function wipeFromDiscord(channel, state, trigger) {
    const since = sinceOf(state, trigger);
    const useBefore = (state.trap.before ?? DEFAULT_BEFORE_S) > 0;
    const [after, before] = await Promise.all([
      channel.messages.fetch({ after: state.triggerId, limit: 100, cache: false }).catch(() => null),
      useBefore ? channel.messages.fetch({ before: state.triggerId, limit: 50, cache: false }).catch(() => null) : null,
    ]);
    const bad = [...(after?.values() ?? [])].filter((m) => isBadAfter(state, m)).concat([...(before?.values() ?? [])].filter((m) => isBadBefore(state, since, m)));
    return wipe(channel, bad);
  }

  /*
   * Verrouillage complet, en une seule modification :
   *  - @everyone ne peut plus écrire (comme /lock),
   *  - les rôles et membres qui avaient « Envoyer des messages » autorisé sur ce salon non plus
   *    (sinon ils pourraient continuer d'écrire malgré le /lock).
   * Les permissions d'avant sont gardées : /unlock les remet exactement.
   * Le propriétaire et les administrateurs peuvent toujours écrire (règle de Discord).
   */
  const LOCK_BITS = PermissionFlagsBits.SendMessages | PermissionFlagsBits.SendMessagesInThreads | PermissionFlagsBits.CreatePublicThreads | PermissionFlagsBits.AddReactions;
  const SEND_BITS = PermissionFlagsBits.SendMessages | PermissionFlagsBits.SendMessagesInThreads;
  const snapshot = (channel) => channel.permissionOverwrites.cache.map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() }));

  async function lockChannel(channel, reason) {
    const guild = channel.guild;
    const me = guild.members.me;
    const before = snapshot(channel);
    if (!locks[channel.id]) {
      locks[channel.id] = { guildId: guild.id, overwrites: before, at: Date.now() };
      saveLocks();
    }
    const list = before.map((o) => ({ ...o, allow: BigInt(o.allow), deny: BigInt(o.deny) }));
    for (const o of list) {
      if (o.id === me.id) continue;
      if (o.id === guild.id) {
        o.allow &= ~LOCK_BITS;
        o.deny |= LOCK_BITS;
      } else if (o.allow & SEND_BITS) {
        o.allow &= ~SEND_BITS;
        o.deny |= SEND_BITS;
      }
    }
    if (!list.some((o) => o.id === guild.id)) list.push({ id: guild.id, type: OverwriteType.Role, allow: 0n, deny: LOCK_BITS });
    if (!me.permissions.has(PermissionFlagsBits.Administrator)) {
      const mine = list.find((o) => o.id === me.id);
      if (mine) {
        mine.allow |= PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageMessages;
        mine.deny &= ~(PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageMessages);
      } else list.push({ id: me.id, type: OverwriteType.Member, allow: PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageMessages, deny: 0n });
    }
    try {
      await channel.permissionOverwrites.set(list, reason);
      return "complet";
    } catch (err) {
      console.warn(`[${guild.name}] /lockauto : verrouillage complet refusé (${err.rawError?.message || err.message}), je fais comme /lock.`);
    }
    // Plan B, exactement comme /lock : modification par modification
    if (!me.permissions.has(PermissionFlagsBits.Administrator)) await channel.permissionOverwrites.edit(me, { SendMessages: true }, { reason }).catch(() => {});
    await channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, AddReactions: false }, { reason });
    for (const o of before) {
      if (o.id === me.id || o.id === guild.id || !(BigInt(o.allow) & SEND_BITS)) continue;
      await channel.permissionOverwrites.edit(o.id, { SendMessages: false, SendMessagesInThreads: false }, { reason, type: o.type }).catch(() => {});
    }
    return "comme /lock";
  }
  const everyoneCanWrite = (channel) => !!channel.permissionsFor(channel.guild.roles.everyone)?.has(PermissionFlagsBits.SendMessages);

  /** /unlock sur un salon verrouillé par /lockauto : on remet exactement les permissions d'avant. */
  async function guard(interaction) {
    if (interaction.commandName !== "unlock" || !interaction.guild) return true;
    const channel = interaction.options?.getChannel?.("salon") ?? interaction.channel;
    const saved = channel && locks[channel.id];
    if (!saved) return true;
    try {
      await channel.permissionOverwrites.set(saved.overwrites, `/unlock par ${interaction.user.tag} (après /lockauto)`);
    } catch {
      return true; // on laisse le /unlock normal essayer
    }
    delete locks[channel.id];
    saveLocks();
    logger.log(interaction.guild, { title: "Salon déverrouillé", description: `${channel} par ${interaction.user} (permissions d'avant le /lockauto remises)` });
    await interaction.reply(`🔓 ${channel} est déverrouillé.`).catch(() => {});
    return false;
  }

  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild) return;
    const channelId = message.channelId;

    // Juste après le verrouillage : on supprime les messages des autres arrivés en même temps
    const state = cleaning.get(channelId);
    if (state && Date.now() < state.until) {
      if (isBadAfter(state, message) && markDone(channelId, [message.id]).length) {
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
    let lockError = null;
    // Suppression ET verrouillage en même temps (on n'attend pas l'un pour faire l'autre)
    const fastWipe = wipeFromCache(channel, s, message).catch(() => 0);
    try {
      await lockChannel(channel, reason);
    } catch (err) {
      locked = false;
      lockError = err.rawError?.message || err.message;
      console.error(`[${message.guild.name}] /lockauto : impossible de verrouiller #${channel.name} :`, lockError);
    }
    // Comme /lock : le bot annonce le verrouillage dans le salon (option message:non pour ne rien écrire)
    if (locked && trap.message !== false) {
      channel.send({ content: `🔒 ${channel} est verrouillé.`, allowedMentions: { parse: [] } }).catch(() => {});
    }
    s.deleted += await fastWipe;
    s.deleted += await wipeFromDiscord(channel, s, message).catch(() => 0);
    setTimeout(async () => {
      s.deleted += await wipeFromDiscord(channel, s, message).catch(() => 0);
      cleaning.delete(channelId);
      doneIds.delete(channelId);
      // Vérification : @everyone peut-il encore écrire ? Si oui, on refait comme /lock
      if (locked && everyoneCanWrite(channel)) {
        await channel.permissionOverwrites
          .edit(message.guild.roles.everyone, { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, AddReactions: false }, { reason })
          .catch((err) => {
            locked = false;
            lockError = err.rawError?.message || err.message;
          });
      }
      logger.log(message.guild, {
        level: locked ? "warn" : "danger",
        title: locked ? "Salon verrouillé automatiquement (/lockauto)" : "/lockauto : verrouillage impossible",
        description: `${channel} : ${message.author} a écrit → ${locked ? "salon verrouillé" : `verrouillage impossible (${lockError}). Il me faut « Gérer les salons » et « Gérer les rôles » (ou Administrateur).`}.\n${s.deleted} message(s) des autres supprimé(s) (juste avant et juste après le sien).\n[Voir le message](${message.url}) · \`/unlock\` pour déverrouiller.`,
      });
    }, CLEANUP_MS).unref?.();
  });

  // Un salon supprimé n'a plus besoin de son verrouillage auto
  client.on(Events.ChannelDelete, (channel) => {
    if (traps[channel.id]) {
      delete traps[channel.id];
      save();
    }
    if (locks[channel.id]) {
      delete locks[channel.id];
      saveLocks();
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
        .addBooleanOption((o) => o.setName("message").setDescription("Écrire « 🔒 salon verrouillé » dans le salon comme /lock (défaut : oui)"))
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
      if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageMessages])) {
        return interaction.reply({ content: `❌ Il me faut les permissions « Gérer les salons », « Gérer les rôles » et « Gérer les messages » dans ${channel} (ou Administrateur).`, ephemeral: true });
      }
      const watched = [user ? await guild.members.fetch(user.id).catch(() => null) : null].filter(Boolean);
      const adminNote = watched.some((m) => m.id === guild.ownerId || m.permissions.has(PermissionFlagsBits.Administrator))
        ? "\n-# ⚠️ Ce membre est propriétaire ou administrateur : Discord le laisse toujours écrire, même dans un salon verrouillé. Les autres, eux, seront bloqués."
        : "";
      const before = interaction.options.getInteger("avant") ?? DEFAULT_BEFORE_S;
      const announce = interaction.options.getBoolean("message") ?? true;
      traps[channel.id] = { guildId: guild.id, userId: user?.id ?? null, roleId: role?.id ?? null, before, message: announce, by: interaction.user.id, at: Date.now() };
      save();
      logger.log(guild, { title: "Verrouillage automatique préparé", description: `${channel} se verrouillera dès que ${who(traps[channel.id])} y écrira (par ${interaction.user}).` });
      // Réponse visible seulement par toi : rien n'apparaît dans le salon
      return interaction.reply({
        content: `🎯 Prêt : ${channel} se verrouillera **dès que** ${who(traps[channel.id])} y écrira. Les messages des autres envoyés ${before ? `dans les **${before} s avant** son message et ` : ""}juste après seront supprimés : son message sera le dernier${announce ? ", suivi de « 🔒 salon verrouillé » comme avec /lock" : ""}.\n-# \`/lockauto annuler\` pour annuler · \`/unlock\` pour déverrouiller ensuite.${adminNote}`,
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
    guard,
    flush: () => {
      save();
      saveLocks();
    },
  };
};
