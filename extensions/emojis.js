/*
 * /emojis : supprimer d'un coup les emojis du serveur (Paramètres du serveur → Émoji).
 * Les messages déjà envoyés ne sont pas touchés.
 *
 *   /emojis supprimer [type:tous|statiques|animes]   avec confirmation par bouton
 *   /emojis restaurer                                remet les emojis supprimés la dernière fois
 *
 * Avant de supprimer, le bot garde une copie de chaque emoji (nom + image) dans
 * data/emojis-supprimes.json : elle part aussi dans la sauvegarde automatique.
 * Réservé aux administrateurs ; le bot a besoin de « Gérer les expressions ».
 */
const fs = require("fs");
const path = require("path");

module.exports = function emojis({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, Events } = discord;
  const FILE = path.join(dataDir, "emojis-supprimes.json");
  const readSaved = () => {
    try {
      return JSON.parse(fs.readFileSync(FILE, "utf8"));
    } catch {
      return {};
    }
  };
  const writeSaved = (all) => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(all));
  };
  const running = new Set(); // serveurs avec une opération en cours

  const TYPES = { tous: "tous les emojis", statiques: "les emojis non animés", animes: "les emojis animés" };
  const pick = (guild, type) => [...guild.emojis.cache.values()].filter((e) => !e.managed && (type === "tous" || (type === "animes" ? e.animated : !e.animated)));

  function check(guild) {
    if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageGuildExpressions)) throw new Error("Il me faut la permission **Gérer les expressions** (Paramètres du serveur → Rôles → mon rôle).");
    if (running.has(guild.id)) throw new Error("Une opération sur les emojis est déjà en cours.");
  }

  /** Supprime les emojis (copie gardée avant). `progress(done, total)` est appelé en route. */
  async function removeAll(guild, { type = "tous", by = null, progress } = {}) {
    check(guild);
    const current = await guild.emojis.fetch().catch(() => null);
    if (current) for (const id of [...guild.emojis.cache.keys()]) if (!current.has(id)) guild.emojis.cache.delete(id);
    const list = pick(guild, type);
    if (!list.length) throw new Error("Il n'y a aucun emoji à supprimer.");
    running.add(guild.id);
    try {
      // 1. Copie des images
      const copies = [];
      for (const e of list) {
        try {
          const res = await fetch(e.imageURL({ extension: e.animated ? "gif" : "png", size: 128 }), { signal: AbortSignal.timeout(15000) });
          if (res.ok) copies.push({ name: e.name, animated: e.animated, data: Buffer.from(await res.arrayBuffer()).toString("base64") });
        } catch {}
      }
      const all = readSaved();
      // On garde aussi les copies des suppressions précédentes (sans doublon de nom)
      const names = new Set(copies.map((c) => c.name));
      const before = (all[guild.id]?.emojis || []).filter((c) => !names.has(c.name));
      all[guild.id] = { at: Date.now(), by, emojis: [...copies, ...before].slice(0, 500) };
      writeSaved(all);
      // 2. Suppression (discord.js respecte les limites de Discord)
      let done = 0;
      let failed = 0;
      for (const e of list) {
        try {
          await e.delete(by ? `Suppression des emojis demandée par ${by}` : "Suppression des emojis");
          guild.emojis.cache.delete(e.id);
          done++;
        } catch {
          failed++;
        }
        if ((done + failed) % 5 === 0) progress?.(done + failed, list.length);
      }
      logger.log(guild, { category: "general", level: "warn", title: "Emojis supprimés", description: `**${done}** emoji(s) supprimé(s)${failed ? `, ${failed} en échec` : ""} (${TYPES[type]})${by ? `\nPar ${by}` : ""}\nCopie gardée : /emojis restaurer` });
      return { done, failed, saved: copies.length };
    } finally {
      running.delete(guild.id);
    }
  }

  /** Remet les emojis de la dernière suppression (ceux dont le nom n'existe plus). */
  async function restore(guild, { by = null, progress } = {}) {
    check(guild);
    const saved = readSaved()[guild.id];
    if (!saved?.emojis?.length) throw new Error("Aucune copie d'emojis supprimés pour ce serveur.");
    // La liste réelle du serveur (le cache peut garder des emojis déjà supprimés)
    const current = await guild.emojis.fetch().catch(() => guild.emojis.cache);
    const existing = new Set(current.map((e) => e.name));
    const todo = saved.emojis.filter((e) => !existing.has(e.name));
    if (!todo.length) throw new Error("Tous les emojis de la copie sont déjà sur le serveur.");
    running.add(guild.id);
    try {
      let done = 0;
      let failed = 0;
      let full = false;
      for (const e of todo) {
        try {
          await guild.emojis.create({ attachment: Buffer.from(e.data, "base64"), name: e.name, reason: by ? `Emojis remis par ${by}` : "Emojis remis" });
          done++;
        } catch (err) {
          failed++;
          if (err.code === 30008) {
            full = true; // plus d'emplacement libre
            break;
          }
        }
        if ((done + failed) % 5 === 0) progress?.(done + failed, todo.length);
      }
      logger.log(guild, { category: "general", level: "ok", title: "Emojis remis", description: `**${done}** emoji(s) remis${failed ? `, ${failed} en échec` : ""}${full ? " (plus d'emplacement libre)" : ""}${by ? `\nPar ${by}` : ""}` });
      return { done, failed, full };
    } finally {
      running.delete(guild.id);
    }
  }

  function info(guild) {
    const cache = [...guild.emojis.cache.values()].filter((e) => !e.managed);
    const saved = readSaved()[guild.id];
    return {
      count: cache.length,
      animated: cache.filter((e) => e.animated).length,
      running: running.has(guild.id),
      canManage: guild.members.me.permissions.has(PermissionFlagsBits.ManageGuildExpressions),
      saved: saved ? { at: saved.at, count: saved.emojis.length } : null,
      emojis: cache.map((e) => ({ id: e.id, name: e.name, animated: e.animated, url: e.imageURL({ size: 64 }) })),
    };
  }

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("emojis")
    .setDescription("Supprimer ou remettre les emojis du serveur (les messages ne sont pas touchés)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("supprimer")
        .setDescription("Supprimer les emojis du serveur (copie gardée, avec confirmation)")
        .addStringOption((o) => o.setName("type").setDescription("Lesquels (défaut : tous)").addChoices({ name: "Tous", value: "tous" }, { name: "Non animés", value: "statiques" }, { name: "Animés", value: "animes" }))
    )
    .addSubcommand((s) => s.setName("restaurer").setDescription("Remettre les emojis supprimés la dernière fois"));

  async function handle(interaction) {
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const progress = (done, total) => interaction.editReply({ content: `⏳ ${done}/${total}…` }).catch(() => {});
    try {
      if (sub === "restaurer") {
        check(guild);
        await interaction.reply({ content: "⏳ Je remets les emojis…", ephemeral: true });
        const r = await restore(guild, { by: interaction.user.tag, progress });
        return interaction.editReply({ content: `✅ **${r.done}** emoji(s) remis${r.failed ? `, ${r.failed} en échec` : ""}.${r.full ? "\n⚠️ Le serveur n'a plus d'emplacement libre." : ""}` });
      }
      check(guild);
      const type = interaction.options.getString("type") ?? "tous";
      await guild.emojis.fetch().catch(() => {});
      const count = pick(guild, type).length;
      if (!count) return interaction.reply({ content: "Il n'y a aucun emoji à supprimer.", ephemeral: true });
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xed4245)
            .setTitle(`🗑️ Supprimer ${count} emoji${count > 1 ? "s" : ""} ?`)
            .setDescription(
              `Je vais supprimer **${TYPES[type]}** du serveur (${count}).\n\n` +
                "• Les **messages déjà envoyés ne sont pas supprimés**.\n" +
                "• Je garde une copie : **/emojis restaurer** les remet."
            ),
        ],
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`emojis:ok:${type}:${interaction.user.id}`).setLabel(`Supprimer ${count} emoji${count > 1 ? "s" : ""}`).setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId(`emojis:no:${type}:${interaction.user.id}`).setLabel("Annuler").setStyle(ButtonStyle.Secondary)
          ),
        ],
        ephemeral: true,
      });
    } catch (err) {
      const content = `❌ ${err.message}`;
      return interaction.replied || interaction.deferred ? interaction.editReply({ content, embeds: [], components: [] }) : interaction.reply({ content, ephemeral: true });
    }
  }

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton?.() || !interaction.customId.startsWith("emojis:")) return;
    const [, action, type, userId] = interaction.customId.split(":");
    if (interaction.user.id !== userId) return interaction.reply({ content: "Ce bouton n'est pas pour toi.", ephemeral: true }).catch(() => {});
    if (action === "no") return interaction.update({ content: "Annulé, aucun emoji supprimé.", embeds: [], components: [] }).catch(() => {});
    await interaction.update({ content: "⏳ Copie des emojis puis suppression…", embeds: [], components: [] }).catch(() => {});
    try {
      const r = await removeAll(interaction.guild, { type, by: interaction.user.tag, progress: (d, t) => interaction.editReply({ content: `⏳ ${d}/${t} supprimés…` }).catch(() => {}) });
      await interaction.editReply({ content: `✅ **${r.done}** emoji(s) supprimé(s)${r.failed ? `, ${r.failed} en échec` : ""}. Les messages n'ont pas été touchés.\nCopie gardée (${r.saved}) : **/emojis restaurer** pour les remettre.` });
    } catch (err) {
      await interaction.editReply({ content: `❌ ${err.message}` }).catch(() => {});
    }
  });

  return {
    definitions: [definition],
    handles: (name) => name === "emojis",
    handle,
    helpCategory: "gestion",
    helpAfter: "autorole",
    emojis: { info, removeAll, restore },
  };
};
