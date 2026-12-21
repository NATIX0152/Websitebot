/*
 * Règlement et hiérarchie du serveur.
 *
 *   /reglementdefinir      ouvre un formulaire pour écrire le règlement (admin)
 *   /reglementafficher     affiche le règlement (dans ce salon ou celui choisi)
 *   /hierarchiedefinir     ouvre un formulaire pour écrire la hiérarchie (admin)
 *   /hierarchieafficher    affiche la hiérarchie, avec les membres de chaque rôle
 *
 * Hiérarchie : une ligne par rang, du plus haut au plus bas. Une ligne qui commence par
 * le nom d'un rôle (ou @Rôle) devient la mention du rôle et la liste de ses membres.
 * Ex. « @Fondateur — gère le serveur ». Une ligne qui commence par # devient un titre.
 *
 * Données : data/reglement.json et data/hierarchie.json → { guildId: {...} }
 * Le site peut aussi les modifier et les publier (onglet « Règlement & hiérarchie »).
 */
const fs = require("fs");
const path = require("path");

const COLOR = 0x7c5cff;
const MAX_TEXT = 4000;
const MAX_TOTAL = 5800; // limite Discord : 6000 caractères d'embeds par message
const MAX_MEMBERS_SHOWN = 15;

module.exports = function reglementHierarchie({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, PermissionFlagsBits, ChannelType, Events } = discord;

  function makeStore(file) {
    const FILE = path.join(dataDir, file);
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(FILE, "utf8"));
    } catch {
      data = {};
    }
    return {
      get: (guildId) => data[guildId] ?? null,
      set(guildId, value) {
        if (value) data[guildId] = value;
        else delete data[guildId];
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
      },
    };
  }
  const rules = makeStore("reglement.json");
  const ranks = makeStore("hierarchie.json");

  /* ---------------------------------------------------------------- outils */
  const parseColor = (v) => {
    const s = String(v ?? "").trim();
    if (!s) return null;
    const m = s.match(/^#?([0-9a-f]{6})$/i);
    if (!m) throw new Error("Couleur invalide : écris-la comme #7c5cff");
    return parseInt(m[1], 16);
  };
  const checkImage = (v) => {
    const s = String(v ?? "").trim();
    if (!s) return null;
    if (!/^https?:\/\/\S+$/i.test(s)) throw new Error("Lien d'image invalide : il doit commencer par https://");
    return s;
  };
  const clean = (v, max) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);

  /** Coupe un long texte en blocs ≤ max caractères, sans couper une ligne si possible. */
  function blocks(text, max = MAX_TEXT) {
    const out = [];
    let cur = "";
    for (let line of text.split("\n")) {
      while (line.length > max) {
        if (cur) out.push(cur), (cur = "");
        out.push(line.slice(0, max));
        line = line.slice(max);
      }
      if (cur && cur.length + line.length + 1 > max) out.push(cur), (cur = "");
      cur += (cur ? "\n" : "") + line;
    }
    if (cur.trim()) out.push(cur);
    return out.filter((b) => b.trim());
  }

  /** Range des embeds dans un ou plusieurs messages (6000 caractères max par message). */
  function pack(embeds) {
    const messages = [];
    let cur = [];
    let size = 0;
    for (const e of embeds) {
      const len = (e.data.title?.length ?? 0) + (e.data.description?.length ?? 0) + (e.data.footer?.text?.length ?? 0);
      if (cur.length && (size + len > MAX_TOTAL || cur.length >= 10)) messages.push(cur), (cur = []), (size = 0);
      cur.push(e);
      size += len;
    }
    if (cur.length) messages.push(cur);
    return messages.map((list) => ({ embeds: list, allowedMentions: { parse: [] } }));
  }

  /* ------------------------------------------------------------ règlement */
  function setRules(guild, value, by) {
    const text = clean(value.text, MAX_TEXT);
    if (!text) throw new Error("Le règlement est vide.");
    const entry = {
      title: clean(value.title, 256) || "📜 Règlement du serveur",
      text,
      more: clean(value.more, MAX_TEXT),
      image: checkImage(value.image),
      color: parseColor(value.color) ?? COLOR,
      updatedAt: Date.now(),
      updatedBy: by?.id ?? null,
    };
    rules.set(guild.id, entry);
    logger.log(guild, { title: "Règlement modifié", description: `Par ${by ?? "le panneau"} · ${entry.text.length + entry.more.length} caractères` });
    return entry;
  }

  function renderRules(guild) {
    const r = rules.get(guild.id);
    if (!r) return null;
    const parts = [...blocks(r.text), ...(r.more ? blocks(r.more) : [])];
    const embeds = parts.map((text, i) => {
      const e = new EmbedBuilder().setColor(r.color ?? COLOR).setDescription(text);
      if (i === 0) {
        e.setTitle(r.title);
        const icon = guild.iconURL?.({ size: 256 });
        if (icon) e.setThumbnail(icon);
      }
      return e;
    });
    const last = embeds[embeds.length - 1];
    if (r.image) last.setImage(r.image);
    last.setFooter({ text: `Règlement de ${guild.name} · mis à jour` }).setTimestamp(r.updatedAt);
    return pack(embeds);
  }

  /* ------------------------------------------------------------ hiérarchie */
  function setRanks(guild, value, by) {
    const text = clean(value.text, MAX_TEXT);
    if (!text) throw new Error("La hiérarchie est vide.");
    const entry = {
      title: clean(value.title, 256) || "📊 Hiérarchie du serveur",
      text,
      color: parseColor(value.color) ?? COLOR,
      members: value.members !== false,
      updatedAt: Date.now(),
      updatedBy: by?.id ?? null,
    };
    ranks.set(guild.id, entry);
    logger.log(guild, { title: "Hiérarchie modifiée", description: `Par ${by ?? "le panneau"} · ${entry.text.split("\n").filter((l) => l.trim()).length} lignes` });
    return entry;
  }

  /** Proposition faite à partir des rôles du serveur (du plus haut au plus bas). */
  function suggestRanks(guild) {
    const roles = [...guild.roles.cache.values()].filter((r) => r.id !== guild.id && !r.managed).sort((a, b) => b.position - a.position);
    const hoisted = roles.filter((r) => r.hoist);
    return (hoisted.length >= 2 ? hoisted : roles).slice(0, 25).map((r) => `@${r.name}`).join("\n");
  }

  /** Trouve le rôle au début d'une ligne : <@&id>, un ID, ou le nom du rôle (avec ou sans @). */
  function findRole(guild, line) {
    let m = line.match(/^<@&(\d{15,22})>/);
    if (m && guild.roles.cache.has(m[1])) return { role: guild.roles.cache.get(m[1]), rest: line.slice(m[0].length) };
    m = line.match(/^(\d{15,22})\b/);
    if (m && guild.roles.cache.has(m[1])) return { role: guild.roles.cache.get(m[1]), rest: line.slice(m[0].length) };
    const s = line.replace(/^@/, "");
    const low = s.toLowerCase();
    let best = null;
    for (const role of guild.roles.cache.values()) {
      if (role.id === guild.id) continue;
      const name = role.name.toLowerCase();
      if (!name || !low.startsWith(name)) continue;
      const next = s[name.length];
      if (next !== undefined && !/[\s\-—–:|,.(]/.test(next)) continue;
      if (!best || name.length > best.role.name.length) best = { role, rest: s.slice(role.name.length) };
    }
    return best;
  }

  async function renderRanks(guild, { withMembers } = {}) {
    const r = ranks.get(guild.id);
    if (!r) return null;
    const showMembers = withMembers ?? r.members !== false;
    if (showMembers && guild.members.cache.size < guild.memberCount) await guild.members.fetch({ time: 15e3 }).catch(() => {});
    const out = [];
    let n = 0;
    for (const raw of r.text.split("\n")) {
      const line = raw.trim();
      if (!line) {
        out.push("");
        continue;
      }
      if (line.startsWith("#")) {
        out.push(`### ${line.replace(/^#+\s*/, "")}`);
        continue;
      }
      const stripped = line.replace(/^(\d+\s*[.)-]\s*|[-•*>]\s+)/, "");
      const found = findRole(guild, stripped);
      if (!found) {
        out.push(line);
        continue;
      }
      n++;
      const rest = found.rest.replace(/^\s*[-—–:|]\s*/, "").trim();
      out.push(`**${n}.** ${found.role}${rest ? ` — ${rest}` : ""}`);
      if (showMembers) {
        const members = [...found.role.members.values()].filter((m) => !m.user.bot).sort((a, b) => a.displayName.localeCompare(b.displayName, "fr"));
        const shown = members.slice(0, MAX_MEMBERS_SHOWN).map((m) => `${m}`);
        const more = members.length - shown.length;
        out.push(`╰ ${shown.length ? shown.join(", ") + (more > 0 ? ` et ${more} autre${more > 1 ? "s" : ""}` : "") : "*personne pour l'instant*"}`);
      }
    }
    const parts = blocks(out.join("\n").replace(/\n{3,}/g, "\n\n"));
    const embeds = parts.map((text, i) => {
      const e = new EmbedBuilder().setColor(r.color ?? COLOR).setDescription(text);
      if (i === 0) {
        e.setTitle(r.title);
        const icon = guild.iconURL?.({ size: 256 });
        if (icon) e.setThumbnail(icon);
      }
      return e;
    });
    embeds[embeds.length - 1].setFooter({ text: `Hiérarchie de ${guild.name} · mise à jour` }).setTimestamp(r.updatedAt);
    return pack(embeds);
  }

  /** Publie le règlement ou la hiérarchie dans un salon. */
  async function post(kind, channel) {
    const messages = kind === "reglement" ? renderRules(channel.guild) : await renderRanks(channel.guild);
    if (!messages) throw new Error(kind === "reglement" ? "Aucun règlement défini." : "Aucune hiérarchie définie.");
    let first = null;
    for (const m of messages) {
      const sent = await channel.send(m);
      first ??= sent;
    }
    return first;
  }

  /* ------------------------------------------------------------- commandes */
  const textChannel = (o) => o.setName("salon").setDescription("Salon où le publier (par défaut : ici)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
  const definitions = [
    new SlashCommandBuilder().setName("reglementdefinir").setDescription("Écrire ou modifier le règlement du serveur").setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setDMPermission(false),
    new SlashCommandBuilder().setName("reglementafficher").setDescription("Afficher le règlement du serveur").setDMPermission(false).addChannelOption(textChannel),
    new SlashCommandBuilder().setName("hierarchiedefinir").setDescription("Écrire ou modifier la hiérarchie du serveur").setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setDMPermission(false),
    new SlashCommandBuilder()
      .setName("hierarchieafficher")
      .setDescription("Afficher la hiérarchie du serveur")
      .setDMPermission(false)
      .addChannelOption(textChannel)
      .addBooleanOption((o) => o.setName("membres").setDescription("Afficher les membres de chaque rôle (par défaut : oui)")),
  ];
  const NAMES = definitions.map((d) => d.name);

  const input = (id, label, style, { value, required = false, max = MAX_TEXT, placeholder } = {}) => {
    const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max);
    if (value) t.setValue(String(value).slice(0, max));
    if (placeholder) t.setPlaceholder(placeholder.slice(0, 100));
    return new ActionRowBuilder().addComponents(t);
  };

  function rulesModal(guild) {
    const r = rules.get(guild.id);
    return new ModalBuilder()
      .setCustomId("reglement:modal")
      .setTitle("Règlement du serveur")
      .addComponents(
        input("title", "Titre", TextInputStyle.Short, { value: r?.title ?? "📜 Règlement du serveur", max: 256 }),
        input("text", "Règlement", TextInputStyle.Paragraph, { value: r?.text, required: true, placeholder: "1. Respecte tout le monde\n2. Pas de spam…" }),
        input("more", "Suite du règlement (facultatif)", TextInputStyle.Paragraph, { value: r?.more, placeholder: "Si le règlement est long, continue ici" }),
        input("image", "Image (lien, facultatif)", TextInputStyle.Short, { value: r?.image, max: 500, placeholder: "https://…" }),
        input("color", "Couleur (facultatif)", TextInputStyle.Short, { value: r ? `#${(r.color ?? COLOR).toString(16).padStart(6, "0")}` : "", max: 7, placeholder: "#7c5cff" })
      );
  }

  function ranksModal(guild) {
    const r = ranks.get(guild.id);
    return new ModalBuilder()
      .setCustomId("hierarchie:modal")
      .setTitle("Hiérarchie du serveur")
      .addComponents(
        input("title", "Titre", TextInputStyle.Short, { value: r?.title ?? "📊 Hiérarchie du serveur", max: 256 }),
        input("text", "Hiérarchie : un rang par ligne, du plus haut", TextInputStyle.Paragraph, { value: r?.text ?? suggestRanks(guild), required: true, placeholder: "@Fondateur — gère le serveur\n@Admin\n@Modérateur" }),
        input("color", "Couleur (facultatif)", TextInputStyle.Short, { value: r ? `#${(r.color ?? COLOR).toString(16).padStart(6, "0")}` : "", max: 7, placeholder: "#7c5cff" })
      );
  }

  async function show(interaction, kind) {
    const canPost = interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages);
    const target = interaction.options.getChannel("salon");
    const guild = interaction.guild;
    const defined = kind === "reglement" ? rules.get(guild.id) : ranks.get(guild.id);
    if (!defined) {
      return interaction.reply({
        content: kind === "reglement" ? "📜 Aucun règlement n'a encore été défini. Un admin peut le faire avec `/reglementdefinir`." : "📊 Aucune hiérarchie n'a encore été définie. Un admin peut le faire avec `/hierarchiedefinir`.",
        ephemeral: true,
      });
    }
    // Un membre sans « Gérer les messages » le voit seulement pour lui (pas de spam dans le salon)
    const ephemeral = !canPost;
    await interaction.deferReply({ ephemeral: ephemeral || !!target });
    const withMembers = interaction.options.getBoolean?.("membres") ?? undefined;
    const messages = kind === "reglement" ? renderRules(guild) : await renderRanks(guild, { withMembers });
    if (target && canPost) {
      try {
        for (const m of messages) await target.send(m);
      } catch {
        return interaction.editReply(`❌ Impossible d'écrire dans ${target}.`);
      }
      return interaction.editReply(`✅ ${kind === "reglement" ? "Règlement" : "Hiérarchie"} publié${kind === "reglement" ? "" : "e"} dans ${target}.`);
    }
    await interaction.editReply(messages[0]);
    for (const m of messages.slice(1)) await interaction.followUp({ ...m, ephemeral });
  }

  async function handle(interaction) {
    const name = interaction.commandName;
    if (name === "reglementdefinir") return interaction.showModal(rulesModal(interaction.guild));
    if (name === "hierarchiedefinir") return interaction.showModal(ranksModal(interaction.guild));
    if (name === "reglementafficher") return show(interaction, "reglement");
    if (name === "hierarchieafficher") return show(interaction, "hierarchie");
  }

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isModalSubmit?.() || !["reglement:modal", "hierarchie:modal"].includes(interaction.customId) || !interaction.guild) return;
    const isRules = interaction.customId === "reglement:modal";
    const get = (id) => {
      try {
        return interaction.fields.getTextInputValue(id);
      } catch {
        return "";
      }
    };
    try {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) throw new Error("Il faut la permission « Gérer le serveur ».");
      if (isRules) setRules(interaction.guild, { title: get("title"), text: get("text"), more: get("more"), image: get("image"), color: get("color") }, interaction.user);
      else setRanks(interaction.guild, { title: get("title"), text: get("text"), color: get("color"), members: ranks.get(interaction.guildId)?.members }, interaction.user);
      await interaction.reply({
        content: isRules ? "✅ Règlement enregistré ! Affiche-le avec `/reglementafficher`." : "✅ Hiérarchie enregistrée ! Affiche-la avec `/hierarchieafficher`.",
        ephemeral: true,
      });
    } catch (err) {
      await interaction.reply({ content: `❌ ${err.message}`, ephemeral: true }).catch(() => {});
    }
  });

  return {
    definitions,
    handles: (name) => NAMES.includes(name),
    handle,
    helpCategory: "gestion",
    helpAfter: "statut",
    // Pour le site
    reglement: { get: (guildId) => rules.get(guildId), set: setRules, render: renderRules, clear: (guildId) => rules.set(guildId, null) },
    hierarchie: { get: (guildId) => ranks.get(guildId), set: setRanks, render: renderRanks, suggest: suggestRanks, clear: (guildId) => ranks.set(guildId, null) },
    post,
  };
};
