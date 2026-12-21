/*
 * Rôles automatiques : à chaque arrivée, le bot donne les rôles choisis.
 *
 *   /autorole ajouter role:@Membre [pour:membres|bots]   ajoute un rôle donné à l'arrivée
 *   /autorole retirer role:@Membre                        le retire de la liste
 *   /autorole liste                                       voir les rôles automatiques
 *   /autorole activer actif:oui|non                       activer ou couper
 *
 * Les membres et les bots ont chacun leur liste. Jusqu'à 10 rôles par liste.
 * Si le serveur demande d'accepter le règlement (filtrage des membres), le rôle est donné
 * une fois le règlement accepté. Les membres expulsés par l'anti-raid ne reçoivent rien.
 *
 * Données : data/autorole.json → { guildId: { enabled, humans: [roleId], bots: [roleId] } }
 */
const fs = require("fs");
const path = require("path");

const MAX_ROLES = 10;
const JOIN_DELAY_MS = 1500; // laisse le temps à l'anti-raid d'expulser un raid avant de donner les rôles

module.exports = function autorole({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, Events } = discord;
  const FILE = path.join(dataDir, "autorole.json");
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
  const configOf = (guildId) => ({ enabled: true, humans: [], bots: [], ...(data[guildId] || {}) });
  const setConfig = (guildId, patch) => {
    data[guildId] = { ...configOf(guildId), ...patch };
    save();
    return data[guildId];
  };

  /** Problème éventuel pour donner ce rôle (null si tout va bien). */
  function problemOf(guild, role) {
    if (!role) return "rôle supprimé";
    if (role.id === guild.id) return "@everyone ne se donne pas";
    if (role.managed) return "rôle géré par une intégration ou un bot";
    if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) return "il me manque la permission « Gérer les rôles »";
    if (!role.editable) return "mon rôle doit être au-dessus de celui-ci";
    return null;
  }

  async function give(member) {
    const cfg = configOf(member.guild.id);
    if (!cfg.enabled) return;
    const ids = member.user.bot ? cfg.bots : cfg.humans;
    if (!ids.length) return;
    const roles = ids.map((id) => member.guild.roles.cache.get(id)).filter((r) => r && !problemOf(member.guild, r) && !member.roles.cache.has(r.id));
    if (!roles.length) return;
    try {
      await member.roles.add(roles, "Rôle automatique à l'arrivée");
      logger.log(member.guild, { category: "roles", level: "ok", title: "Rôle automatique donné", description: `${member} → ${roles.map((r) => `${r}`).join(", ")}`, user: member.user });
    } catch (err) {
      console.warn(`[${member.guild.name}] Rôle automatique impossible pour ${member.user.tag} : ${err.rawError?.message || err.message}`);
    }
  }

  client.on(Events.GuildMemberAdd, (member) => {
    // Filtrage des membres (règlement à accepter) : on attend qu'il l'accepte
    if (member.pending) return;
    setTimeout(() => {
      if (member.guild.members.cache.has(member.id)) give(member).catch(() => {});
    }, JOIN_DELAY_MS).unref?.();
  });
  client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
    if (oldMember.pending && !newMember.pending) give(newMember).catch(() => {});
  });

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("autorole")
    .setDescription("Rôles donnés automatiquement à chaque arrivée")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("ajouter")
        .setDescription("Ajouter un rôle donné à chaque arrivée")
        .addRoleOption((o) => o.setName("role").setDescription("Rôle à donner").setRequired(true))
        .addStringOption((o) => o.setName("pour").setDescription("Pour les membres (par défaut) ou pour les bots").addChoices({ name: "membres", value: "humans" }, { name: "bots", value: "bots" }))
    )
    .addSubcommand((s) => s.setName("retirer").setDescription("Ne plus donner ce rôle à l'arrivée").addRoleOption((o) => o.setName("role").setDescription("Rôle").setRequired(true)))
    .addSubcommand((s) => s.setName("liste").setDescription("Voir les rôles automatiques"))
    .addSubcommand((s) => s.setName("activer").setDescription("Activer ou couper les rôles automatiques").addBooleanOption((o) => o.setName("actif").setDescription("Oui ou non").setRequired(true)));

  function listEmbed(guild) {
    const cfg = configOf(guild.id);
    const line = (id) => {
      const role = guild.roles.cache.get(id);
      const p = problemOf(guild, role);
      return `${role ?? `\`${id}\``}${p ? ` ⚠️ *${p}*` : ""}`;
    };
    return new EmbedBuilder()
      .setColor(0x7c5cff)
      .setTitle("🎭 Rôles automatiques")
      .setDescription(`${cfg.enabled ? "🟢 Activés" : "🔴 Désactivés"} · donnés à chaque arrivée.`)
      .addFields(
        { name: "👤 Membres", value: cfg.humans.length ? cfg.humans.map(line).join("\n") : "aucun", inline: true },
        { name: "🤖 Bots", value: cfg.bots.length ? cfg.bots.map(line).join("\n") : "aucun", inline: true }
      );
  }

  function addRole(guild, role, kind = "humans") {
    const p = problemOf(guild, role);
    if (p && p !== "mon rôle doit être au-dessus de celui-ci" && p !== "il me manque la permission « Gérer les rôles »") throw new Error(`Impossible : ${p}.`);
    const cfg = configOf(guild.id);
    const list = cfg[kind];
    if (list.includes(role.id)) return { cfg, warning: p };
    if (list.length >= MAX_ROLES) throw new Error(`${MAX_ROLES} rôles au maximum.`);
    // Un rôle est soit pour les membres, soit pour les bots
    const other = kind === "humans" ? "bots" : "humans";
    setConfig(guild.id, { [kind]: [...list, role.id], [other]: cfg[other].filter((id) => id !== role.id) });
    logger.log(guild, { category: "roles", title: "Rôle automatique ajouté", description: `${role} sera donné à chaque arrivée de ${kind === "bots" ? "bot" : "membre"}.` });
    return { cfg: configOf(guild.id), warning: p };
  }
  function removeRole(guild, roleId) {
    const cfg = configOf(guild.id);
    setConfig(guild.id, { humans: cfg.humans.filter((id) => id !== roleId), bots: cfg.bots.filter((id) => id !== roleId) });
    return configOf(guild.id);
  }

  async function handle(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const reply = (content, extra = {}) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] }, ...extra });
    if (sub === "ajouter") {
      const role = interaction.options.getRole("role", true);
      const kind = interaction.options.getString("pour") ?? "humans";
      try {
        const { warning } = addRole(guild, role, kind);
        return reply(`✅ ${role} sera donné à chaque arrivée${kind === "bots" ? " de bot" : ""}.${warning ? `\n⚠️ Attention : ${warning}.` : ""}`);
      } catch (err) {
        return reply(`❌ ${err.message}`);
      }
    }
    if (sub === "retirer") {
      const role = interaction.options.getRole("role", true);
      removeRole(guild, role.id);
      return reply(`✅ ${role} ne sera plus donné à l'arrivée.`);
    }
    if (sub === "activer") {
      const on = interaction.options.getBoolean("actif", true);
      setConfig(guild.id, { enabled: on });
      return reply(on ? "🟢 Rôles automatiques activés." : "🔴 Rôles automatiques désactivés.");
    }
    return interaction.reply({ embeds: [listEmbed(guild)], ephemeral: true, allowedMentions: { parse: [] } });
  }

  return {
    definitions: [definition],
    handles: (name) => name === "autorole",
    handle,
    helpCategory: "gestion",
    helpAfter: "depart",
    autorole: {
      get(guild) {
        const cfg = configOf(guild.id);
        const info = (id) => {
          const r = guild.roles.cache.get(id);
          return { id, name: r?.name ?? null, problem: problemOf(guild, r) };
        };
        return { enabled: cfg.enabled, humans: cfg.humans.map(info), bots: cfg.bots.map(info) };
      },
      add: addRole,
      remove: removeRole,
      setEnabled: (guild, on) => setConfig(guild.id, { enabled: !!on }),
    },
  };
};
