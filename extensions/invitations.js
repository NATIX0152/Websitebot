/*
 * Gérer les invitations des membres (admins) :
 *   /resetinvit membre:@x   ou   /resetinvit role:@Rôle     remet leurs invitations à 0
 *   /addinvite nombre:5 membre:@x   ou   role:@Rôle          ajoute des invitations bonus
 *                                                              (nombre négatif : en retire)
 * Les invitations bonus s'ajoutent aux invitations valides (visibles dans /invite).
 * Les données restent dans data/invites.json (module d'origine du bot), donc sauvegardées.
 */
module.exports = function invitations({ client, discord, invites, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = discord;

  /** Les membres visés : un membre, ou tous ceux qui ont le rôle. */
  async function targetsOf(guild, { userId, roleId }) {
    if (userId) return [userId];
    if (!roleId) throw new Error("Choisis un membre ou un rôle.");
    const role = guild.roles.cache.get(roleId);
    if (!role) throw new Error("Rôle introuvable.");
    await Promise.race([guild.members.fetch(), new Promise((r) => setTimeout(r, 15000))]).catch(() => {});
    const ids = [...role.members.keys()];
    if (!ids.length) throw new Error(`Personne n'a le rôle « ${role.name} ».`);
    return ids;
  }
  const label = (guild, { userId, roleId }, n) => (userId ? `<@${userId}>` : `${n} membre${n > 1 ? "s" : ""} du rôle <@&${roleId}>`);

  async function reset(guild, target) {
    if (!invites?.resetInvites) throw new Error("Module d'invitations indisponible (mets le bot à jour).");
    const ids = await targetsOf(guild, target);
    const count = invites.resetInvites(guild.id, ids);
    return { members: ids.length, joins: count };
  }
  async function add(guild, target, amount) {
    if (!invites?.addBonus) throw new Error("Module d'invitations indisponible (mets le bot à jour).");
    const n = Number(amount);
    if (!Number.isInteger(n) || !n || Math.abs(n) > 100000) throw new Error("Nombre invalide.");
    const ids = await targetsOf(guild, target);
    invites.addBonus(guild.id, ids, n);
    return { members: ids.length, amount: n, valid: ids.length === 1 ? invites.statsOf(guild.id, ids[0]).valid : null };
  }
  function top(guild, limit = 15) {
    return (invites?.allInviters?.(guild.id) ?? [])
      .filter((x) => x.valid || x.total || x.bonus)
      .sort((a, b) => b.valid - a.valid || b.total - a.total)
      .slice(0, limit);
  }

  const targetOptions = (s) =>
    s
      .addUserOption((o) => o.setName("membre").setDescription("Un membre"))
      .addRoleOption((o) => o.setName("role").setDescription("Ou tous les membres qui ont ce rôle"));
  const definitions = [
    targetOptions(new SlashCommandBuilder().setName("resetinvit").setDescription("Remettre à 0 les invitations d'un membre ou d'un rôle").setDefaultMemberPermissions(PermissionFlagsBits.Administrator).setDMPermission(false)),
    targetOptions(
      new SlashCommandBuilder()
        .setName("addinvite")
        .setDescription("Ajouter des invitations bonus à un membre ou à un rôle")
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setDMPermission(false)
        .addIntegerOption((o) => o.setName("nombre").setDescription("Combien d'invitations ajouter (négatif pour en retirer)").setRequired(true).setMinValue(-100000).setMaxValue(100000))
    ),
  ];

  async function handle(interaction) {
    const guild = interaction.guild;
    const reply = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } }).catch(() => {});
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: "❌ Réservé aux administrateurs.", ephemeral: true });
    const target = { userId: interaction.options.getUser("membre")?.id ?? null, roleId: interaction.options.getRole("role")?.id ?? null };
    if (target.userId && target.roleId) return interaction.reply({ content: "❌ Choisis **un membre ou un rôle**, pas les deux.", ephemeral: true });
    await interaction.deferReply({ ephemeral: true });
    try {
      if (interaction.commandName === "resetinvit") {
        const r = await reset(guild, target);
        logger?.log(guild, { category: "invitations", level: "warn", title: "Invitations remises à zéro", description: `${interaction.user} a remis à 0 les invitations de ${label(guild, target, r.members)}.`, user: interaction.user });
        return reply(`✅ Invitations de ${label(guild, target, r.members)} remises à **0**.`);
      }
      const r = await add(guild, target, interaction.options.getInteger("nombre", true));
      const verb = r.amount > 0 ? `**+${r.amount}** invitation${r.amount > 1 ? "s" : ""} ajoutée${r.amount > 1 ? "s" : ""}` : `**${r.amount}** invitation${r.amount < -1 ? "s" : ""} retirée${r.amount < -1 ? "s" : ""}`;
      logger?.log(guild, { category: "invitations", title: "Invitations bonus", description: `${interaction.user} : ${verb} à ${label(guild, target, r.members)}.`, user: interaction.user });
      return reply(`✅ ${verb} à ${label(guild, target, r.members)}.${r.valid != null ? ` Total : **${r.valid}** invitation(s) valide(s).` : ""}`);
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions,
    handles: (name) => name === "resetinvit" || name === "addinvite",
    handle,
    helpCategory: "infos",
    helpAfter: "invite",
    invitations: { top, reset, add, stats: (guild, userId) => invites?.statsOf?.(guild.id, userId) },
  };
};
