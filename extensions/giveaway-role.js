/*
 * Giveaways réservés à un rôle : seuls les membres qui ont le rôle « uhq » peuvent
 * lancer un giveaway (/giveaway lancer). Le propriétaire du serveur peut toujours
 * (et donc le site, qui lance les commandes en son nom).
 *
 * Terminer, relancer le tirage ou voir la liste : rôle uhq, ou permission « Gérer le serveur ».
 * Les administrateurs sans le rôle ne peuvent PAS lancer de giveaway.
 * Sans réglage, le bot prend le rôle qui s'appelle « uhq » (majuscules et emojis ignorés).
 * S'il n'en trouve pas, personne ne peut lancer (sauf le propriétaire) tant qu'un rôle n'est pas choisi.
 *
 *   /giveawayrole role:@uhq     choisir un autre rôle (admin)
 *   /giveawayrole               voir le rôle actuel
 *
 * Données : data/giveaway-role.json → { guildId: { roleId } }
 */
const fs = require("fs");
const path = require("path");

const DEFAULT_NAME = "uhq";

module.exports = function giveawayRole({ discord, dataDir, logger }) {
  const { SlashCommandBuilder, PermissionFlagsBits } = discord;
  const FILE = path.join(dataDir, "giveaway-role.json");
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  const save = () => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
  };

  const letters = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  function roleOf(guild) {
    const id = data[guild.id]?.roleId;
    if (id) return guild.roles.cache.get(id) ?? null;
    return guild.roles.cache.find((r) => letters(r.name) === DEFAULT_NAME) ?? null;
  }
  const hasRole = (member, role) => !!role && (member?.roles?.cache?.has?.(role.id) ?? member?.roles?.includes?.(role.id) ?? false);

  /** Peut terminer / relancer un giveaway : propriétaire, rôle des giveaways ou « Gérer le serveur » (utilisé par .reroll). */
  globalThis.__giveawayPeutGerer = (member) => {
    if (!member?.guild) return false;
    if (member.id === member.guild.ownerId) return true;
    return hasRole(member, roleOf(member.guild)) || member.permissions?.has?.(PermissionFlagsBits.ManageGuild) || false;
  };

  /** Appelé avant chaque commande : renvoie false pour la bloquer. */
  async function guard(interaction) {
    if (interaction.commandName !== "giveaway" || !interaction.guild) return true;
    const sub = interaction.options?.getSubcommand?.(false);
    const guild = interaction.guild;
    const member = interaction.member;
    if (member?.id === guild.ownerId || interaction.user?.id === guild.ownerId) return true;
    const role = roleOf(guild);
    const manager = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? member?.permissions?.has?.(PermissionFlagsBits.ManageGuild) ?? false;
    let allowed;
    let message;
    if (sub === "lancer") {
      // Uniquement le rôle uhq : même les administrateurs ne peuvent pas lancer sans lui
      allowed = hasRole(member, role);
      message = role ? `🔒 Seuls les membres qui ont le rôle ${role} peuvent lancer un giveaway (même les admins ont besoin de ce rôle).` : `🔒 Aucun rôle « ${DEFAULT_NAME} » trouvé : personne ne peut lancer de giveaway. Le propriétaire doit en choisir un avec /giveawayrole.`;
    } else {
      allowed = hasRole(member, role) || manager;
      message = `🔒 Réservé ${role ? `au rôle ${role} et ` : ""}aux membres qui peuvent gérer le serveur.`;
    }
    if (allowed) return true;
    await interaction.reply({ content: message, ephemeral: true, allowedMentions: { parse: [] } }).catch(() => {});
    return false;
  }

  /** /giveaway devient visible par tout le monde : c'est le rôle uhq qui décide (voir guard). */
  function patchDefinitions(definitions) {
    const def = definitions.find((d) => (d.name ?? d.toJSON?.().name) === "giveaway");
    if (def && "default_member_permissions" in def) def.default_member_permissions = null;
  }

  function setRole(guild, roleId) {
    if (roleId) data[guild.id] = { roleId };
    else delete data[guild.id];
    save();
    const role = roleOf(guild);
    logger.log(guild, { category: "giveaway", title: "Rôle des giveaways modifié", description: role ? `Seul ${role} peut lancer des giveaways.` : "Aucun rôle : personne ne peut lancer de giveaway (sauf le propriétaire)." });
    return role;
  }

  const definition = new SlashCommandBuilder()
    .setName("giveawayrole")
    .setDescription("Choisir le rôle qui peut lancer des giveaways (par défaut : uhq)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addRoleOption((o) => o.setName("role").setDescription("Rôle qui pourra lancer des giveaways"));

  async function handle(interaction) {
    const guild = interaction.guild;
    const role = interaction.options.getRole("role");
    if (role) {
      if (role.id === guild.id || role.managed) return interaction.reply({ content: "❌ Choisis un rôle normal (pas @everyone ni le rôle d'un bot).", ephemeral: true });
      setRole(guild, role.id);
      return interaction.reply({ content: `✅ Seuls les membres avec ${role} peuvent maintenant lancer des giveaways.`, ephemeral: true, allowedMentions: { parse: [] } });
    }
    const current = roleOf(guild);
    return interaction.reply({
      content: current
        ? `🎉 Seuls les membres avec ${current} peuvent lancer des giveaways, même les admins ont besoin de ce rôle (le propriétaire du serveur peut toujours).`
        : `⚠️ Aucun rôle « ${DEFAULT_NAME} » trouvé : personne ne peut lancer de giveaway (sauf le propriétaire). Choisis un rôle avec \`/giveawayrole role:\`.`,
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  }

  return {
    definitions: [definition],
    handles: (name) => name === "giveawayrole",
    handle,
    guard,
    patchDefinitions,
    helpCategory: "communaute",
    helpAfter: "giveaway",
    giveawayRole: {
      get(guild) {
        const role = roleOf(guild);
        return { roleId: role?.id ?? null, roleName: role?.name ?? null, custom: !!data[guild.id], defaultName: DEFAULT_NAME };
      },
      set: (guild, roleId) => setRole(guild, roleId),
    },
  };
};
