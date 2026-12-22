/*
 * Rôle soutien : un membre qui met « /akira » (ou « /Akira », la casse ne compte pas)
 * dans son statut Discord reçoit le rôle Soutien. S'il l'enlève, le rôle lui est retiré.
 *
 *   /soutien config role:@Soutien texte:/akira actif:oui    régler (admin)
 *   /soutien voir                                          voir les réglages et les soutiens
 *   /soutien verifier                                      vérifier tout le monde maintenant
 *
 * Sans réglage, le bot prend le rôle qui s'appelle « Soutien » et le texte « /akira ».
 * Besoin de « PRESENCE INTENT » sur le portail Discord (Bot → Privileged Gateway Intents).
 * Un membre hors ligne ou invisible garde son rôle (Discord ne montre pas son statut).
 *
 * Données : data/soutien.json → { guildId: { enabled, roleId, texts } }
 */
const fs = require("fs");
const path = require("path");

const DEFAULT_TEXTS = ["/akira"];
const SCAN_EVERY_MS = 10 * 60e3;

module.exports = function soutien({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, ActivityType, GatewayIntentBits, Events } = discord;
  const FILE = path.join(dataDir, "soutien.json");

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

  const presenceOn = () => client.options.intents.has(GatewayIntentBits.GuildPresences);

  /** Réglages du serveur, avec les valeurs par défaut (rôle « Soutien », texte « /akira »). */
  function configOf(guild) {
    const c = data[guild.id] || {};
    const role = (c.roleId && guild.roles.cache.get(c.roleId)) || (!c.roleId ? guild.roles.cache.find((r) => /^soutiens?$/i.test(r.name.replace(/[^\p{L}]/gu, ""))) : null) || null;
    return { enabled: c.enabled !== false, role, texts: c.texts?.length ? c.texts : DEFAULT_TEXTS, configured: !!data[guild.id] };
  }
  function setConfig(guild, patch) {
    data[guild.id] = { ...(data[guild.id] || {}), ...patch };
    save();
    return configOf(guild);
  }
  const parseTexts = (s) =>
    String(s ?? "")
      .split(/[,\n]/)
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10)
      .map((t) => t.slice(0, 60));

  const customStatus = (presence) => presence?.activities?.find((a) => a.type === ActivityType.Custom)?.state ?? "";
  const matches = (status, texts) => {
    const low = status.toLowerCase();
    return texts.some((t) => low.includes(t.toLowerCase()));
  };

  const warned = new Set();
  const inFlight = new Map(); // guildId:userId → { want, at }
  /** Donne ou retire le rôle selon le statut. Renvoie "added", "removed" ou null. */
  async function check(member, presence, cfg = configOf(member.guild)) {
    if (!cfg.enabled || !cfg.role || member.user.bot) return null;
    // Hors ligne / invisible : Discord ne donne pas le statut, on ne touche à rien
    if (!presence || presence.status === "offline") return null;
    const want = matches(customStatus(presence), cfg.texts);
    const has = member.roles.cache.has(cfg.role.id);
    if (want === has) return null;
    // Même changement déjà envoyé il y a peu (le cache de Discord n'est pas encore à jour) :
    // on ne renvoie pas la requête, pour ne pas ralentir les autres changements de rôles
    const key = `${member.guild.id}:${member.id}`;
    const last = inFlight.get(key);
    if (last && last.want === want && Date.now() - last.at < 15e3) return null;
    inFlight.set(key, { want, at: Date.now() });
    if (inFlight.size > 500) for (const [k, v] of inFlight) if (Date.now() - v.at > 15e3) inFlight.delete(k);
    if (!cfg.role.editable) {
      if (!warned.has(member.guild.id)) {
        warned.add(member.guild.id);
        console.warn(`[${member.guild.name}] Rôle soutien : je ne peux pas gérer @${cfg.role.name} (mets mon rôle au-dessus dans les paramètres du serveur).`);
      }
      return null;
    }
    try {
      if (want) await member.roles.add(cfg.role, "Soutien : statut avec " + cfg.texts[0]);
      else await member.roles.remove(cfg.role, "Soutien : statut retiré");
    } catch {
      return null;
    }
    logger.log(member.guild, {
      category: "roles",
      level: want ? "ok" : "info",
      title: want ? "💜 Nouveau soutien" : "Soutien retiré",
      description: want
        ? `${member} a mis **${cfg.texts.join(" / ")}** dans son statut : rôle ${cfg.role} donné. Merci !`
        : `${member} a retiré **${cfg.texts.join(" / ")}** de son statut : rôle ${cfg.role} retiré.`,
      user: member.user,
    });
    return want ? "added" : "removed";
  }

  /** Vérifie tous les membres en ligne d'un serveur. */
  async function scan(guild) {
    const cfg = configOf(guild);
    const result = { added: 0, removed: 0, checked: 0 };
    if (!cfg.enabled || !cfg.role || !presenceOn()) return result;
    for (const presence of guild.presences.cache.values()) {
      const member = presence.member ?? guild.members.cache.get(presence.userId);
      if (!member) continue;
      result.checked++;
      const r = await check(member, presence, cfg);
      if (r) result[r]++;
    }
    return result;
  }

  client.on(Events.PresenceUpdate, (_old, presence) => {
    const member = presence?.member ?? presence?.guild?.members.cache.get(presence.userId);
    if (member) check(member, presence).catch(() => {});
  });
  const scanAll = () => {
    if (!client.isReady()) return;
    for (const guild of client.guilds.cache.values()) scan(guild).catch(() => {});
  };
  client.on(Events.ClientReady, () => setTimeout(scanAll, 15e3));
  setInterval(scanAll, SCAN_EVERY_MS).unref();

  /* ---------------------------------------------------------- commande */
  const definition = new SlashCommandBuilder()
    .setName("soutien")
    .setDescription("Rôle soutien pour ceux qui mettent /akira dans leur statut")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("config")
        .setDescription("Régler le rôle soutien")
        .addRoleOption((o) => o.setName("role").setDescription("Rôle à donner (par défaut : le rôle « Soutien »)"))
        .addStringOption((o) => o.setName("texte").setDescription("Texte à mettre dans le statut, ex. /akira (plusieurs : séparés par des virgules)").setMaxLength(300))
        .addBooleanOption((o) => o.setName("actif").setDescription("Activer ou désactiver"))
    )
    .addSubcommand((s) => s.setName("voir").setDescription("Voir les réglages et la liste des soutiens"))
    .addSubcommand((s) => s.setName("verifier").setDescription("Vérifier le statut de tout le monde maintenant"));

  function infoEmbed(guild) {
    const cfg = configOf(guild);
    const supporters = cfg.role ? [...cfg.role.members.values()].filter((m) => !m.user.bot) : [];
    const problems = [];
    if (!presenceOn()) problems.push("⚠️ **PRESENCE INTENT** n'est pas activé sur le portail Discord : le bot ne voit pas les statuts. Active-le (Bot → Privileged Gateway Intents) puis redémarre le bot.");
    if (!cfg.role) problems.push("⚠️ Aucun rôle soutien : crée un rôle « Soutien » ou choisis-le avec `/soutien config role:`.");
    else if (!cfg.role.editable) problems.push(`⚠️ Je ne peux pas donner ${cfg.role} : place mon rôle **au-dessus** dans Paramètres du serveur → Rôles.`);
    return new EmbedBuilder()
      .setColor(cfg.role?.color || 0x9b59b6)
      .setTitle("💜 Rôle soutien")
      .setDescription(`Les membres qui mettent ${cfg.texts.map((t) => `**${t}**`).join(" ou ")} dans leur statut reçoivent ${cfg.role ?? "le rôle soutien"}. S'ils l'enlèvent, le rôle est retiré.${problems.length ? `\n\n${problems.join("\n")}` : ""}`)
      .addFields(
        { name: "État", value: cfg.enabled ? "🟢 Activé" : "🔴 Désactivé", inline: true },
        { name: "Rôle", value: cfg.role ? `${cfg.role}` : "aucun", inline: true },
        { name: "Texte", value: cfg.texts.join(", "), inline: true },
        { name: `Soutiens (${supporters.length})`, value: supporters.length ? supporters.slice(0, 40).map((m) => `${m}`).join(", ") + (supporters.length > 40 ? ` et ${supporters.length - 40} autres` : "") : "personne pour l'instant" }
      );
  }

  async function handle(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    if (sub === "config") {
      const patch = {};
      const role = interaction.options.getRole("role");
      const texte = interaction.options.getString("texte");
      const actif = interaction.options.getBoolean("actif");
      if (role) {
        if (role.id === guild.id || role.managed) return interaction.reply({ content: "❌ Choisis un rôle normal (pas @everyone ni le rôle d'un bot).", ephemeral: true });
        patch.roleId = role.id;
      }
      if (texte !== null) {
        const texts = parseTexts(texte);
        if (!texts.length) return interaction.reply({ content: "❌ Le texte est vide.", ephemeral: true });
        patch.texts = texts;
      }
      if (actif !== null) patch.enabled = actif;
      setConfig(guild, patch);
      await interaction.reply({ embeds: [infoEmbed(guild)], ephemeral: true, allowedMentions: { parse: [] } });
      scan(guild).catch(() => {});
      return;
    }
    if (sub === "verifier") {
      if (!presenceOn()) return interaction.reply({ embeds: [infoEmbed(guild)], ephemeral: true, allowedMentions: { parse: [] } });
      await interaction.deferReply({ ephemeral: true });
      const r = await scan(guild);
      return interaction.editReply(`✅ ${r.checked} membre(s) en ligne vérifié(s) : ${r.added} rôle(s) donné(s), ${r.removed} retiré(s).\n-# Les membres hors ligne gardent leur rôle jusqu'à leur retour.`);
    }
    return interaction.reply({ embeds: [infoEmbed(guild)], ephemeral: true, allowedMentions: { parse: [] } });
  }

  /* -------------------------------------------------------- pour le site */
  function summary(guild) {
    const cfg = configOf(guild);
    const supporters = cfg.role ? [...cfg.role.members.values()].filter((m) => !m.user.bot) : [];
    return {
      enabled: cfg.enabled,
      roleId: cfg.role?.id ?? null,
      roleName: cfg.role?.name ?? null,
      roleEditable: cfg.role ? cfg.role.editable : null,
      texts: cfg.texts,
      presenceIntent: presenceOn(),
      supporters: supporters.map((m) => ({ id: m.id, name: m.displayName, avatar: m.displayAvatarURL({ size: 64 }) })),
    };
  }

  return {
    definitions: [definition],
    handles: (name) => name === "soutien",
    handle,
    helpCategory: "gestion",
    helpAfter: "roleall",
    soutien: {
      summary,
      scan,
      set(guild, body) {
        const patch = {};
        if ("enabled" in body) patch.enabled = !!body.enabled;
        if ("roleId" in body) patch.roleId = body.roleId || null;
        if ("texts" in body) {
          const texts = parseTexts(Array.isArray(body.texts) ? body.texts.join(",") : body.texts);
          if (!texts.length) throw new Error("Le texte est vide.");
          patch.texts = texts;
        }
        setConfig(guild, patch);
        return summary(guild);
      },
    },
  };
};
