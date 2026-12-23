/*
 * « .reroll » : relancer le tirage d'un giveaway terminé sans la commande /giveaway reroll.
 *
 *   .reroll            le dernier giveaway terminé de ce salon
 *   .reroll 2          2 nouveaux gagnants
 *   .reroll <id> [n]   un giveaway précis (ID du message du giveaway)
 *   (en réponse au message du giveaway ou à l'annonce des gagnants : ce giveaway-là)
 *
 * Même règle que /giveaway reroll : rôle des giveaways (uhq), « Gérer le serveur » ou propriétaire.
 * L'annonce a directement le bouton 🔎 Check (géré par extensions/giveaway-check.js).
 */
module.exports = function giveawayReroll({ client, discord, giveaways }) {
  const { Events, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = discord;
  const canManage = (member) =>
    globalThis.__giveawayPeutGerer ? globalThis.__giveawayPeutGerer(member) : member?.id === member?.guild?.ownerId || member?.permissions?.has(PermissionFlagsBits.ManageGuild);

  async function pickGiveaway(message, explicitId) {
    const ended = giveaways.endedIn(message.guild.id);
    if (explicitId) return ended.find((g) => g.messageId === explicitId) ? explicitId : null;
    // En réponse au giveaway, ou à l'annonce « Bravo » (qui répond elle-même au giveaway)
    let ref = message.reference?.messageId;
    for (let i = 0; ref && i < 2; i++) {
      if (ended.some((g) => g.messageId === ref)) return ref;
      const m = await message.channel.messages.fetch(ref).catch(() => null);
      ref = m?.reference?.messageId;
    }
    return ended.find((g) => g.channelId === message.channelId)?.messageId ?? null;
  }

  /** Relance le tirage et poste l'annonce avec le bouton 🔎 Check (utilisé par .reroll et par le site). */
  async function rerollAndAnnounce(guild, id, count = 1, by = null) {
    const r = await giveaways.reroll(guild, id, Math.min(Math.max(Number(count) || 1, 1), 50), by);
    const channel = guild.channels.cache.get(r.channelId);
    if (!channel) throw new Error("Salon du giveaway introuvable.");
    await channel.send({
      content: `🔁 Nouveau tirage pour **${r.prize}** : ${r.winners.map((w) => `<@${w}>`).join(", ")} !`,
      reply: { messageReference: id, failIfNotExists: false },
      allowedMentions: { users: r.winners },
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("gwcheck").setLabel("Check").setEmoji("🔎").setStyle(ButtonStyle.Secondary))],
    });
    return r;
  }

  client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.author.bot) return;
    const m = message.content.trim().match(/^\.reroll(?:\s+(\d{17,20}))?(?:\s+(\d{1,2}))?\s*$/i);
    if (!m) return;
    const say = (content) => message.reply({ content, allowedMentions: { parse: [] } }).catch(() => {});
    if (!giveaways?.reroll) return say("❌ Mets le bot à jour pour utiliser `.reroll`.");
    const member = message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
    if (!canManage(member)) return say("🔒 Tu n'as pas le droit de relancer un tirage.");
    const count = Math.min(Math.max(Number(m[2] || 1), 1), 50);
    const id = await pickGiveaway(message, m[1]);
    if (!id) return say(m[1] ? "❌ Giveaway terminé introuvable avec cet ID." : "❌ Aucun giveaway terminé dans ce salon. Réponds au message du giveaway ou mets son ID : `.reroll <id>`.");
    try {
      await rerollAndAnnounce(message.guild, id, count, message.author);
      message.react("✅").catch(() => {});
    } catch (err) {
      say(`❌ ${err.message}`);
    }
  });

  return { definitions: [], handles: () => false, handle: async () => {}, giveawayReroll: { reroll: rerollAndAnnounce } };
};
