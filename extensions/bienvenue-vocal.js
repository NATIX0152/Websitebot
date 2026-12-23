/*
 * Bienvenue vocale : quand un membre rejoint un salon vocal, le bot le rejoint, joue
 * assets/bienvenue-vocal.ogg (le message enregistré, sans modification), puis repart.
 *
 *   /bienvenuevocal activer | desactiver
 *   /bienvenuevocal delai minutes:5        pas plus d'une fois toutes les N minutes par membre
 *   /bienvenuevocal ignorer salon:#vocal   ne rien jouer dans ce salon (refaire pour l'enlever)
 *   /bienvenuevocal tester [salon]         jouer tout de suite
 *
 * Données : data/bienvenue-vocal.json → { guildId: { enabled, cooldownMin, ignored: [channelId] } }
 * Le fichier est déjà en Opus : pas besoin d'encodeur ni de ffmpeg sur le serveur.
 */
const fs = require("fs");
const path = require("path");

const AUDIO = path.join(__dirname, "..", "assets", "bienvenue-vocal.ogg");

module.exports = function bienvenueVocal({ client, discord, dataDir, store }) {
  let voice;
  try {
    voice = require("@discordjs/voice");
  } catch (err) {
    console.warn(`[Bienvenue vocale] ❌ @discordjs/voice manquant : la Build Command de Render doit être « npm install » (${err.message})`);
  }
  if (voice && !fs.existsSync(AUDIO)) console.warn(`[Bienvenue vocale] ❌ fichier audio introuvable : ${AUDIO}`);
  else if (voice) console.log("[Bienvenue vocale] ✅ prête (bibliothèque vocale et fichier audio trouvés)");
  const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, Events } = discord;
  const FILE = path.join(dataDir, "bienvenue-vocal.json");
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  const save = () => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data));
  };
  const cfg = (guildId) => (data[guildId] ??= { enabled: true, cooldownMin: 5, ignored: [] });

  const lastHeard = new Map(); // `${guildId}:${userId}` → horodatage
  // Échec : on oublie les arrivées récentes pour que le prochain essai ne soit pas bloqué par le délai
  const forgetRecent = (guildId) => {
    const limit = Date.now() - 3 * 60e3;
    for (const [k, t] of lastHeard) if (k.startsWith(`${guildId}:`) && t > limit) lastHeard.delete(k);
  };
  const queues = new Map(); // guildId → { channels: [channelId], running }
  const history = []; // dernières lectures, pour le site
  let lastError = null;
  // Pendant la bienvenue, le statut vocal (/statut) ne reprend pas le bot
  globalThis.__vocalOccupe = (guildId) => Boolean(queues.get(guildId)?.running);

  /** Salon de /statut, où le bot reste connecté pour montrer qu'il est en ligne. */
  const statusChannelOf = (guild) => {
    try {
      const id = store?.get?.(guild.id)?.statusVoice?.channelId;
      return id && guild.channels.cache.get(id)?.isVoiceBased?.() ? id : null;
    } catch {
      return null;
    }
  };

  /* ------------------------------------------------------------ lecture */
  function canPlayIn(channel) {
    const me = channel.guild.members.me;
    if (!me) return "le bot n'est pas chargé sur ce serveur";
    const perms = channel.permissionsFor(me);
    if (!perms?.has(PermissionFlagsBits.Connect)) return "il me manque la permission « Se connecter »";
    if (!perms.has(PermissionFlagsBits.Speak)) return "il me manque la permission « Parler »";
    if (channel.userLimit && channel.members.size >= channel.userLimit && !perms.has(PermissionFlagsBits.MoveMembers)) return "le salon est plein";
    return null;
  }

  async function playOnce(connection) {
    const player = voice.createAudioPlayer({ behaviors: { noSubscriber: voice.NoSubscriberBehavior.Play } });
    connection.subscribe(player);
    const resource = voice.createAudioResource(fs.createReadStream(AUDIO), { inputType: voice.StreamType.OggOpus });
    player.play(resource);
    await voice.entersState(player, voice.AudioPlayerStatus.Playing, 10e3);
    await voice.entersState(player, voice.AudioPlayerStatus.Idle, 120e3);
    player.stop(true);
  }

  async function runQueue(guild) {
    const q = queues.get(guild.id);
    if (!q || q.running) return;
    q.running = true;
    let connection = null;
    let connectedTo = null;
    try {
      while (q.channels.length) {
        const channelId = q.channels.shift();
        q.current = channelId;
        const channel = guild.channels.cache.get(channelId);
        // Plus personne (à part des bots) : inutile d'y aller
        if (!channel?.isVoiceBased?.() || !channel.members.some((m) => !m.user.bot)) continue;
        const why = canPlayIn(channel);
        if (why) {
          lastError = `${channel.name} : ${why}`;
          console.warn(`[Bienvenue vocale] ❌ ${lastError}`);
          forgetRecent(guild.id);
          continue;
        }
        console.log(`[Bienvenue vocale] 🔊 je rejoins « ${channel.name} » pour dire la bienvenue`);
        try {
          if (connectedTo !== channelId) {
            connection?.destroy();
            connection = voice.joinVoiceChannel({ channelId, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true, selfMute: false });
            connectedTo = channelId;
            await voice.entersState(connection, voice.VoiceConnectionStatus.Ready, 20e3);
          }
          await playOnce(connection);
          console.log(`[Bienvenue vocale] ✅ message joué dans « ${channel.name} »`);
          lastError = null;
          history.unshift({ guildId: guild.id, channelId, channelName: channel.name, at: Date.now() });
          history.length = Math.min(history.length, 30);
        } catch (err) {
          const msg = err?.name === "AbortError" || /aborted/i.test(String(err?.message)) ? "connexion vocale impossible (Discord n'a pas répondu à temps)" : err.message || String(err);
          lastError = `${channel.name} : ${msg}`;
          console.warn(`[Bienvenue vocale] ❌ ${lastError}`);
          forgetRecent(guild.id);
          connection?.destroy();
          connection = null;
          connectedTo = null;
        }
      }
    } finally {
      try {
        connection?.destroy();
      } catch {}
      q.running = false;
      q.current = null;
      // Retour dans le salon de statut s'il y en a un (comme /statut le fait)
      const home = statusChannelOf(guild);
      if (home && !q.channels.length) {
        setTimeout(() => {
          if (!q.running && guild.members.me?.voice?.channelId !== home) guild.shard?.send({ op: 4, d: { guild_id: guild.id, channel_id: home, self_mute: true, self_deaf: true } });
        }, 1500);
      }
      if (q.channels.length) runQueue(guild);
    }
  }

  function enqueue(guild, channelId) {
    if (!voice) throw new Error("La bibliothèque vocale n'est pas installée (npm install).");
    if (!fs.existsSync(AUDIO)) throw new Error("Fichier audio assets/bienvenue-vocal.ogg introuvable.");
    const q = queues.get(guild.id) ?? { channels: [], running: false };
    queues.set(guild.id, q);
    // Déjà prévu ou en cours dans ce salon : une seule lecture suffit (pas de répétition pour ceux déjà là)
    if (q.current !== channelId && !q.channels.includes(channelId)) q.channels.push(channelId);
    runQueue(guild);
  }

  /* ------------------------------------------------------------ arrivées */
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    try {
      const member = newState.member;
      if (!member || member.user.bot) return;
      const channelId = newState.channelId;
      if (!channelId || channelId === oldState.channelId) return; // départ, mute, caméra…
      const guild = newState.guild;
      const c = cfg(guild.id);
      if (!c.enabled || c.ignored.includes(channelId) || channelId === guild.afkChannelId) return;
      if (newState.channel?.type === ChannelType.GuildStageVoice) return;
      const key = `${guild.id}:${member.id}`;
      const now = Date.now();
      if (now - (lastHeard.get(key) || 0) < (c.cooldownMin ?? 5) * 60e3) return;
      lastHeard.set(key, now);
      enqueue(guild, channelId);
    } catch (err) {
      lastError = err.message;
      console.warn(`[Bienvenue vocale] ❌ ${err.message}`);
    }
  });

  /* ------------------------------------------------------------ réglages */
  function status(guild) {
    const c = cfg(guild.id);
    return {
      enabled: c.enabled,
      cooldownMin: c.cooldownMin ?? 5,
      ignored: c.ignored,
      ready: Boolean(voice) && fs.existsSync(AUDIO),
      playing: Boolean(queues.get(guild.id)?.running),
      lastError,
      history: history.filter((h) => h.guildId === guild.id).slice(0, 10),
    };
  }
  function configure(guild, { enabled, cooldownMin, ignored } = {}) {
    const c = cfg(guild.id);
    if (enabled !== undefined) c.enabled = Boolean(enabled);
    if (cooldownMin !== undefined) {
      const n = Number(cooldownMin);
      if (!Number.isFinite(n) || n < 0 || n > 1440) throw new Error("Délai entre 0 et 1440 minutes.");
      c.cooldownMin = Math.round(n);
    }
    if (ignored !== undefined) c.ignored = [...new Set(ignored.filter((id) => guild.channels.cache.get(id)?.isVoiceBased?.()))];
    save();
    return status(guild);
  }
  function test(guild, channelId) {
    const channel = guild.channels.cache.get(channelId);
    if (!channel?.isVoiceBased?.()) throw new Error("Salon vocal introuvable.");
    if (!channel.members.some((m) => !m.user.bot)) throw new Error("Personne dans ce salon vocal.");
    const why = canPlayIn(channel);
    if (why) throw new Error(`Impossible : ${why}.`);
    enqueue(guild, channelId);
  }

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("bienvenuevocal")
    .setDescription("Message de bienvenue joué quand quelqu'un rejoint un vocal")
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName("activer").setDescription("Le bot vient dire le message à chaque arrivée en vocal"))
    .addSubcommand((s) => s.setName("desactiver").setDescription("Ne plus jouer le message"))
    .addSubcommand((s) =>
      s
        .setName("delai")
        .setDescription("Pas plus d'une fois toutes les N minutes par membre")
        .addIntegerOption((o) => o.setName("minutes").setDescription("0 = à chaque fois").setMinValue(0).setMaxValue(1440).setRequired(true))
    )
    .addSubcommand((s) =>
      s
        .setName("ignorer")
        .setDescription("Ne rien jouer dans un salon (refaire pour l'enlever)")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon vocal").addChannelTypes(ChannelType.GuildVoice).setRequired(true))
    )
    .addSubcommand((s) =>
      s
        .setName("tester")
        .setDescription("Jouer le message maintenant")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon vocal (par défaut : le tien)").addChannelTypes(ChannelType.GuildVoice))
    );

  async function handle(interaction) {
    const guild = interaction.guild;
    const c = cfg(guild.id);
    const sub = interaction.options.getSubcommand();
    const reply = (content) => interaction.reply({ content, ephemeral: true });
    try {
      if (sub === "activer" || sub === "desactiver") {
        configure(guild, { enabled: sub === "activer" });
        return reply(sub === "activer" ? "✅ Bienvenue vocale activée : je viens dire le message à chaque arrivée en vocal." : "🔇 Bienvenue vocale désactivée.");
      }
      if (sub === "delai") {
        const n = interaction.options.getInteger("minutes", true);
        configure(guild, { cooldownMin: n });
        return reply(n ? `✅ Un même membre l'entendra au plus une fois toutes les ${n} minute${n > 1 ? "s" : ""}.` : "✅ Le message sera joué à chaque arrivée.");
      }
      if (sub === "ignorer") {
        const ch = interaction.options.getChannel("salon", true);
        const has = c.ignored.includes(ch.id);
        configure(guild, { ignored: has ? c.ignored.filter((id) => id !== ch.id) : [...c.ignored, ch.id] });
        return reply(has ? `✅ ${ch} n'est plus ignoré.` : `✅ Plus de message dans ${ch}.`);
      }
      if (sub === "tester") {
        const ch = interaction.options.getChannel("salon") ?? interaction.member?.voice?.channel;
        if (!ch) return reply("❌ Rejoins un salon vocal ou choisis-en un.");
        test(guild, ch.id);
        return reply(`🔊 J'arrive dans ${ch} pour jouer le message.`);
      }
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "bienvenuevocal",
    handle,
    helpCategory: "gestion",
    bienvenueVocal: { status, configure, test },
  };
};
