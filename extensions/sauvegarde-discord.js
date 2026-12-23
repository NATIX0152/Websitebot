/*
 * Sauvegarde automatique des données du bot dans un salon Discord privé.
 *
 * Render (formule gratuite) efface le disque à chaque redémarrage ou mise à jour : niveaux,
 * argent, avertissements, réglages… tout serait perdu. Le bot envoie donc le contenu de data/
 * dans le salon privé #sauvegarde-bot :
 *   - toutes les 10 minutes si quelque chose a changé (réglable) ;
 *   - juste avant de s'arrêter (redémarrage, mise à jour Render…).
 * Au démarrage, panel/restaurer-depuis-discord.js récupère la dernière sauvegarde.
 *
 *   /sauvegarde maintenant   envoyer une sauvegarde tout de suite
 *   /sauvegarde statut       dernière sauvegarde, salon, prochaine sauvegarde
 *   /sauvegarde restaurer    revenir à la dernière sauvegarde du salon (le bot redémarre)
 *
 * Réglages : data/sauvegarde-discord-reglages.json → { enabled, intervalMin, keep }
 * État (propre à la machine, jamais sauvegardé) : data/.sauvegarde-discord.json
 * Désactivable entièrement avec la variable d'environnement SAUVEGARDE_DISCORD=0.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const INTERVALS = [5, 10, 15, 30, 60, 180, 360, 720, 1440];
const DEFAULTS = { enabled: true, intervalMin: 10, keep: 10 };
const STOP_TIMEOUT_MS = 20000; // Render laisse 30 s au bot pour s'arrêter
const WATCH_NEWER_MS = 15 * 60e3; // juste après un démarrage : guetter la sauvegarde d'arrêt de l'ancien exemplaire

module.exports = function sauvegardeDiscord({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, Events, ActionRowBuilder, ButtonBuilder, ButtonStyle } = discord;
  const lib = require(path.join(__dirname, "..", "panel", "sauvegarde-discord.js"));
  const { createBackup, stageRestore } = require(path.join(__dirname, "..", "panel", "backup.js"));
  const disabledByEnv = process.env.SAUVEGARDE_DISCORD === "0";
  const instance = crypto.randomBytes(6).toString("hex");
  const startedAt = Date.now();

  const SETTINGS = path.join(dataDir, "sauvegarde-discord-reglages.json");
  let settings = { ...DEFAULTS };
  try {
    settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS, "utf8")) };
  } catch {}
  const saveSettings = () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2));
  };

  // Ce que le script de démarrage a trouvé (même processus : son « ppid » est notre pid)
  const boot = lib.readState(dataDir).boot;
  const bootChecked = boot && boot.ppid === process.pid && ["restored", "uptodate", "none", "nochannel"].includes(boot.result);
  let ready = false; // pas d'envoi tant que l'on n'est pas sûr d'avoir récupéré la dernière sauvegarde
  let token = null;
  let flushAll = () => {};
  let busy = null;
  let channelInfo = null;
  let restarting = false;

  const getToken = () => client.token || token || process.env.DISCORD_TOKEN?.trim() || null;
  const state = () => lib.readState(dataDir);
  const say = (...a) => console.log("☁️  Sauvegarde Discord :", ...a);

  /* ------------------------------------------------------------ salon */
  async function ensureChannel() {
    const t = getToken();
    const st = state();
    let ch = await lib.findChannel(t, st);
    if (!ch) {
      const guild = client.guilds.cache.get(st.guildId) || client.guilds.cache.get(process.env.PANEL_GUILD_ID?.trim()) || client.guilds.cache.first();
      if (!guild) throw new Error("le bot n'est dans aucun serveur");
      ch = await lib.createChannel(t, guild.id, client.user.id);
      ch.guild_id = guild.id;
      say(`salon #${ch.name} créé sur ${guild.name}.`);
      logger.log(guild, { category: "securite", title: "Salon de sauvegarde créé", description: `<#${ch.id}> reçoit désormais les sauvegardes automatiques du bot. Il est privé : ne le supprime pas.` });
    }
    channelInfo = { id: ch.id, guildId: ch.guild_id || st.guildId || null, name: ch.name };
    lib.writeState(dataDir, { channelId: ch.id, guildId: channelInfo.guildId });
    return channelInfo;
  }

  /* ------------------------------------------------------------ envoi */
  const hashOf = (backup) => {
    const h = crypto.createHash("sha1");
    for (const k of Object.keys(backup.files).sort()) h.update(k).update("\0").update(backup.files[k]).update("\0");
    return h.digest("hex");
  };

  async function prune(channelId) {
    const keep = Math.max(3, Math.min(25, settings.keep || DEFAULTS.keep));
    const list = await lib.listBackups(getToken(), channelId, client.user?.id || null, 100);
    for (const old of list.slice(keep)) await lib.removeMessage(getToken(), channelId, old.messageId).catch(() => {});
  }

  /** Envoie une sauvegarde. `force` : même si rien n'a changé depuis la dernière. */
  function backupNow(reason = "auto", { force = false } = {}) {
    if (busy) return busy;
    busy = (async () => {
      try {
        if (!getToken()) throw new Error("token du bot introuvable");
        try {
          flushAll();
        } catch {}
        const backup = createBackup(dataDir);
        if (!Object.keys(backup.files).length) return { skipped: true, why: "aucune donnée à sauvegarder" };
        const hash = hashOf(backup);
        if (!force && hash === state().lastHash) {
          lib.writeState(dataDir, { lastCheckAt: new Date().toISOString() });
          return { skipped: true, why: "rien n'a changé depuis la dernière sauvegarde" };
        }
        const ch = channelInfo || (await ensureChannel());
        // Protection : jamais une sauvegarde automatique bien plus petite que la dernière du salon
        // (données perdues au démarrage) — sinon elle remplacerait la bonne. « /sauvegarde maintenant » force.
        if (!force) {
          // On compare à la meilleure sauvegarde récente (pas seulement la dernière, qui peut déjà être mauvaise).
          // Si Discord ne répond pas, on n'envoie rien plutôt que de risquer d'écraser la bonne.
          const latest = lib.pickBest(await lib.listBackups(getToken(), ch.id, client.user?.id || null, 15));
          if (lib.looksTruncated(backup, latest)) {
            const why = `données bien plus petites que la dernière sauvegarde (${(backup.size / 1024).toFixed(0)} Ko contre ${(latest.bytes / 1024).toFixed(0)} Ko) : envoi bloqué pour ne pas l'écraser`;
            if (!state().lastError?.startsWith("données bien plus petites")) {
              console.error("⚠️  Sauvegarde Discord :", why);
              const guild = client.guilds.cache.get(ch.guildId);
              if (guild) logger.log(guild, { category: "securite", level: "warn", title: "Sauvegarde automatique bloquée", description: `Les données du bot sont bien plus petites que la dernière sauvegarde de <#${ch.id}>, je ne l'écrase pas.\nSi c'est normal : **/sauvegarde maintenant**. Sinon : **/sauvegarde restaurer**.` });
            }
            lib.writeState(dataDir, { lastError: why, lastErrorAt: new Date().toISOString(), lastCheckAt: new Date().toISOString() });
            return { skipped: true, why };
          }
        }
        let sent;
        try {
          sent = await lib.upload(getToken(), ch.id, backup, { instance, reason });
        } catch (err) {
          // Salon supprimé entre-temps : on le recrée une fois
          if (err.code !== 10003 || !client.isReady()) throw err;
          channelInfo = null;
          lib.writeState(dataDir, { channelId: null });
          sent = await lib.upload(getToken(), (await ensureChannel()).id, backup, { instance, reason });
        }
        lib.writeState(dataDir, {
          lastAt: backup.createdAt,
          lastHash: hash,
          lastUploadAt: new Date().toISOString(),
          lastCheckAt: new Date().toISOString(),
          lastMessageId: sent.messageId,
          lastSize: sent.size,
          lastFiles: Object.keys(backup.files).length,
          lastError: null,
        });
        prune(channelInfo.id).catch(() => {});
        return { ok: true, ...sent, files: Object.keys(backup.files).length, createdAt: backup.createdAt };
      } catch (err) {
        const msg = err.code === 50013 || err.status === 403 ? "il me manque des permissions dans le salon de sauvegarde" : err.message;
        if (state().lastError !== msg) console.error("⚠️  Sauvegarde Discord impossible :", msg);
        lib.writeState(dataDir, { lastError: msg, lastErrorAt: new Date().toISOString() });
        throw new Error(msg);
      } finally {
        busy = null;
      }
    })();
    return busy;
  }

  /* ------------------------------------------------------------ restauration */
  /** Remet une sauvegarde du salon (la dernière par défaut) puis redémarre le bot pour l'appliquer. */
  async function restoreFrom(messageId) {
    const ch = channelInfo || (await ensureChannel());
    const list = await lib.listBackups(getToken(), ch.id, client.user?.id || null, 100);
    const pick = messageId ? list.find((b) => b.messageId === messageId) : list[0];
    if (!pick) throw new Error("sauvegarde introuvable dans le salon");
    const backup = await lib.download(pick.url);
    const staged = stageRestore(dataDir, backup);
    // « maintenant » : au redémarrage, une sauvegarde plus récente du salon ne doit pas reprendre le dessus
    lib.writeState(dataDir, { lastAt: new Date().toISOString(), lastHash: null, restoredAt: new Date().toISOString(), restoredFrom: pick.messageId });
    restarting = true;
    say(`restauration de la sauvegarde du ${pick.createdAt} demandée : le bot redémarre…`);
    // Sans l'arrêt normal (il enverrait une sauvegarde de l'état actuel) ; l'hébergeur relance le bot
    setTimeout(() => process.exit(1), 2000);
    return { ...staged, createdAt: backup.createdAt };
  }

  async function list() {
    const ch = channelInfo || (await ensureChannel());
    return lib.listBackups(getToken(), ch.id, client.user?.id || null, 100);
  }

  /* ------------------------------------------------------------ démarrage */
  async function onReady() {
    token = client.token;
    if (disabledByEnv) return;
    try {
      await ensureChannel();
      if (!ready && !bootChecked) {
        // Le script de démarrage n'a pas pu vérifier (Discord injoignable…) : on le fait maintenant
        const r = await lib.syncAtStart({ token: getToken(), dataDir, localHasData: boot?.localHasData ?? true });
        if (r.result === "restored") {
          restarting = true;
          say("une sauvegarde plus récente a été trouvée : le bot redémarre pour l'appliquer…");
          setTimeout(() => process.exit(1), 1500);
          return;
        }
      }
      ready = true;
    } catch (err) {
      lib.writeState(dataDir, { lastError: err.message, lastErrorAt: new Date().toISOString() });
      console.error("⚠️  Sauvegarde Discord :", err.message);
    }
  }
  client.on(Events.ClientReady, () => onReady().catch(() => {}));
  if (client.isReady()) onReady().catch(() => {});

  // Toutes les minutes : sauvegarde si l'intervalle est écoulé et que quelque chose a changé
  const tick = setInterval(() => {
    if (disabledByEnv || !settings.enabled || restarting) return;
    if (!ready) {
      if (client.isReady()) onReady().catch(() => {});
      return;
    }
    const st = state();
    const last = Date.parse(st.lastCheckAt || st.lastUploadAt || 0) || 0;
    if (Date.now() - last < settings.intervalMin * 60e3) return;
    backupNow("auto").catch(() => {});
  }, 60e3);
  tick.unref?.();

  // Juste avant l'arrêt (appelé par index.js, voir outils/ajouter-panel.js)
  globalThis.__avantArretBot = async () => {
    if (disabledByEnv || !settings.enabled || !ready || restarting) return;
    say("dernière sauvegarde avant l'arrêt…");
    await Promise.race([backupNow("arret").then((r) => say(r.skipped ? `pas envoyée (${r.why}).` : "envoyée.")), new Promise((r) => setTimeout(r, STOP_TIMEOUT_MS))]).catch(() => {});
  };

  // Mise à jour sur Render : le nouvel exemplaire démarre avant que l'ancien s'arrête.
  // Quand l'ancien envoie sa sauvegarde d'arrêt, le nouveau redémarre pour la récupérer.
  client.on(Events.MessageCreate, (message) => {
    if (restarting || disabledByEnv || !channelInfo || message.channelId !== channelInfo.id) return;
    if (message.author.id !== client.user.id || Date.now() - startedAt > WATCH_NEWER_MS) return;
    const meta = (() => {
      const m = String(message.content || "").match(/`sauvegarde:([^`]+)`/);
      try {
        return m ? JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")) : null;
      } catch {
        return null;
      }
    })();
    if (!meta || meta.instance === instance || meta.reason !== "arret") return;
    if (Date.parse(meta.createdAt) <= (Date.parse(state().lastAt || "") || 0)) return;
    say("l'ancien exemplaire du bot vient d'envoyer sa dernière sauvegarde : redémarrage pour la récupérer…");
    restoreFrom(message.id).catch((err) => console.error("⚠️  Sauvegarde Discord :", err.message));
  });

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("sauvegarde")
    .setDescription("Sauvegarde automatique des données du bot dans un salon privé")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("maintenant").setDescription("Envoyer une sauvegarde tout de suite"))
    .addSubcommand((s) => s.setName("statut").setDescription("Voir la dernière sauvegarde et les réglages"))
    .addSubcommand((s) => s.setName("restaurer").setDescription("Revenir à la dernière sauvegarde du salon (le bot redémarre)"));

  const ts = (iso) => (iso ? `<t:${Math.floor(Date.parse(iso) / 1000)}:R>` : "jamais");

  function statusEmbed() {
    const st = status();
    return new EmbedBuilder()
      .setColor(st.lastError ? 0xf0b232 : 0x23a55a)
      .setTitle("☁️ Sauvegarde automatique")
      .setDescription(
        st.disabledByEnv
          ? "🔴 Désactivée par la variable d'environnement `SAUVEGARDE_DISCORD=0`."
          : `${st.enabled ? "🟢 Activée" : "🔴 Coupée"} · toutes les **${st.intervalMin} min** si quelque chose a changé, et avant chaque arrêt du bot.`
      )
      .addFields(
        { name: "Salon", value: st.channelId ? `<#${st.channelId}>` : "pas encore créé", inline: true },
        { name: "Dernière sauvegarde", value: ts(st.lastUploadAt), inline: true },
        { name: "Contenu", value: st.lastFiles ? `${st.lastFiles} fichiers · ${(st.lastSize / 1024).toFixed(1)} Ko` : "—", inline: true },
        ...(st.restoredAt ? [{ name: "Récupérée au démarrage", value: ts(st.restoredAt), inline: true }] : []),
        ...(st.lastError ? [{ name: "⚠️ Dernier problème", value: st.lastError.slice(0, 1000) }] : [])
      );
  }

  async function handle(interaction) {
    const sub = interaction.options.getSubcommand();
    if (disabledByEnv) return interaction.reply({ content: "🔴 La sauvegarde dans Discord est désactivée (`SAUVEGARDE_DISCORD=0`).", ephemeral: true });
    if (sub === "statut") return interaction.reply({ embeds: [statusEmbed()], ephemeral: true });
    if (sub === "maintenant") {
      await interaction.deferReply({ ephemeral: true });
      try {
        const r = await backupNow("manuel", { force: true });
        return interaction.editReply(`✅ Sauvegarde envoyée dans <#${channelInfo.id}> (${r.files} fichiers, ${(r.size / 1024).toFixed(1)} Ko).`);
      } catch (err) {
        return interaction.editReply(`❌ Sauvegarde impossible : ${err.message}`);
      }
    }
    // restaurer
    await interaction.deferReply({ ephemeral: true });
    let latest;
    try {
      latest = (await list())[0];
    } catch (err) {
      return interaction.editReply(`❌ ${err.message}`);
    }
    if (!latest) return interaction.editReply("Aucune sauvegarde dans le salon pour l'instant.");
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`svgd:ok:${latest.messageId}:${interaction.user.id}`).setLabel("Restaurer et redémarrer").setStyle(ButtonStyle.Danger).setEmoji("♻️"),
      new ButtonBuilder().setCustomId(`svgd:no:0:${interaction.user.id}`).setLabel("Annuler").setStyle(ButtonStyle.Secondary)
    );
    return interaction.editReply({
      content: `♻️ Revenir à la sauvegarde du ${ts(latest.createdAt)} ?\nToutes les données actuelles du bot seront remplacées et le bot va redémarrer.`,
      components: [row],
    });
  }

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton() || !interaction.customId.startsWith("svgd:")) return;
    const [, action, messageId, userId] = interaction.customId.split(":");
    if (interaction.user.id !== userId) return interaction.reply({ content: "Ce bouton n'est pas pour toi.", ephemeral: true }).catch(() => {});
    if (action === "no") return interaction.update({ content: "Restauration annulée.", components: [] }).catch(() => {});
    await interaction.update({ content: "⏳ Restauration en cours…", components: [] }).catch(() => {});
    try {
      const r = await restoreFrom(messageId);
      if (interaction.guild) logger.log(interaction.guild, { category: "securite", level: "warn", title: "Sauvegarde restaurée", description: `${interaction.user} a remis la sauvegarde du ${ts(r.createdAt)}. Le bot redémarre.`, user: interaction.user });
      await interaction.editReply(`✅ Sauvegarde du ${ts(r.createdAt)} remise (${r.count} fichiers). Le bot redémarre…`).catch(() => {});
    } catch (err) {
      await interaction.editReply(`❌ Restauration impossible : ${err.message}`).catch(() => {});
    }
  });

  function status() {
    const st = state();
    return {
      disabledByEnv,
      enabled: settings.enabled,
      intervalMin: settings.intervalMin,
      keep: settings.keep,
      intervals: INTERVALS,
      ready,
      channelId: channelInfo?.id || st.channelId || null,
      guildId: channelInfo?.guildId || st.guildId || null,
      channelName: channelInfo?.name || null,
      lastUploadAt: st.lastUploadAt || null,
      lastCheckAt: st.lastCheckAt || null,
      lastSize: st.lastSize || 0,
      lastFiles: st.lastFiles || 0,
      lastError: st.lastError || null,
      lastErrorAt: st.lastErrorAt || null,
      restoredAt: st.restoredAt || null,
      boot: st.boot ? { result: st.boot.result, at: st.boot.at, error: st.boot.error || null } : null,
    };
  }

  return {
    definitions: [definition],
    handles: (name) => name === "sauvegarde",
    handle,
    helpCategory: "gestion",
    helpAfter: "autorole",
    flush: () => {},
    sauvegardeDiscord: {
      status,
      list,
      backupNow,
      restoreFrom,
      /** Restauration d'un fichier depuis le site : on l'envoie aussi dans le salon (datée de maintenant). */
      async pushBackup(backup) {
        if (disabledByEnv || !getToken()) return;
        const copy = { ...backup, createdAt: new Date().toISOString() };
        const ch = channelInfo || (await ensureChannel());
        await lib.upload(getToken(), ch.id, copy, { instance, reason: "manuel" });
        lib.writeState(dataDir, { lastAt: copy.createdAt, lastHash: null });
        restarting = true;
      },
      setFlush(fn) {
        flushAll = fn;
      },
      configure(patch) {
        if (patch.enabled !== undefined) settings.enabled = !!patch.enabled;
        if (patch.intervalMin !== undefined) {
          const n = Number(patch.intervalMin);
          if (!INTERVALS.includes(n)) throw new Error("intervalle invalide");
          settings.intervalMin = n;
        }
        if (patch.keep !== undefined) {
          const k = Math.round(Number(patch.keep));
          if (!(k >= 3 && k <= 25)) throw new Error("garder entre 3 et 25 sauvegardes");
          settings.keep = k;
        }
        saveSettings();
        return status();
      },
    },
  };
};
