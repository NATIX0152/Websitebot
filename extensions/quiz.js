/*
 * Quiz : une série de questions dans un salon, le premier qui trouve gagne le point.
 *
 *   /quiz lancer [questions:5] [temps:30] [salon]   lancer une partie (staff)
 *   /quiz arreter [salon]                           arrêter la partie (staff)
 *   /quiz ajouter question reponse [faux1 faux2 faux3]
 *        sans « faux » : réponse libre à écrire dans le salon (plusieurs réponses acceptées : « Paris | Paname »)
 *        avec des « faux » : QCM avec des boutons
 *   /quiz retirer id    /quiz liste    (staff)
 *   /quiz classement    les meilleurs joueurs (tout le monde)
 *
 * Réponse libre : majuscules, accents, ponctuation, « le / la / un… » et petites fautes de frappe
 * sont tolérés. Un indice (premières lettres) apparaît à mi-temps.
 * QCM : chacun n'a qu'un essai par question.
 * Le serveur commence avec une série de questions de culture générale, modifiables.
 *
 * Données : data/quiz.json → { guildId: { nextId, seeded, questions: [...], scores: { userId: { points, games } } } }
 */
const fs = require("fs");
const path = require("path");

const LETTERS = ["🇦", "🇧", "🇨", "🇩"];
const PAUSE_MS = 4000;
const MAX_QUESTIONS = 200;

// Questions de départ : [question, réponses acceptées, mauvaises réponses (QCM) ou null]
const STARTER = [
  ["Quelle est la capitale de l'Australie ?", ["Canberra"], ["Sydney", "Melbourne", "Perth"]],
  ["Combien de côtés a un hexagone ?", ["6", "six"], null],
  ["Quelle planète est surnommée la planète rouge ?", ["Mars"], ["Jupiter", "Vénus", "Saturne"]],
  ["Qui a peint la Joconde ?", ["Léonard de Vinci", "De Vinci", "Leonardo da Vinci", "Vinci"], null],
  ["Quel est le plus grand océan du monde ?", ["Pacifique", "océan Pacifique"], ["Atlantique", "Indien", "Arctique"]],
  ["Combien de joueurs y a-t-il dans une équipe de football sur le terrain ?", ["11", "onze"], null],
  ["Quel est le symbole chimique de l'or ?", ["Au"], ["Ag", "Or", "Go"]],
  ["En quelle année l'homme a-t-il marché sur la Lune pour la première fois ?", ["1969"], ["1965", "1972", "1959"]],
  ["Quelle est la langue la plus parlée au Brésil ?", ["Portugais", "le portugais"], ["Espagnol", "Brésilien", "Anglais"]],
  ["Quel animal est le plus rapide sur terre ?", ["Guépard"], ["Lion", "Antilope", "Lévrier"]],
  ["Combien y a-t-il de continents ?", ["7", "sept"], null],
  ["Quelle est la capitale du Japon ?", ["Tokyo", "Tokio"], null],
  ["Quel gaz les plantes absorbent-elles pour faire la photosynthèse ?", ["Dioxyde de carbone", "CO2", "gaz carbonique"], ["Oxygène", "Azote", "Hélium"]],
  ["Quel est le plus long fleuve de France ?", ["Loire", "la Loire"], ["Seine", "Rhône", "Garonne"]],
  ["Combien de minutes y a-t-il dans une journée ?", ["1440"], ["1240", "1400", "2400"]],
  ["Qui a écrit « Les Misérables » ?", ["Victor Hugo", "Hugo"], null],
  ["Quel pays a la forme d'une botte ?", ["Italie", "l'Italie"], null],
  ["Quel est l'os le plus long du corps humain ?", ["Fémur", "le fémur"], ["Tibia", "Humérus", "Colonne vertébrale"]],
  ["Dans quel jeu vidéo trouve-t-on des Creepers ?", ["Minecraft"], ["Fortnite", "Roblox", "Terraria"]],
  ["Quelle est la couleur obtenue en mélangeant du bleu et du jaune ?", ["Vert"], ["Violet", "Orange", "Marron"]],
  ["Combien de cordes a une guitare classique ?", ["6", "six"], null],
  ["Quelle est la monnaie du Royaume-Uni ?", ["Livre sterling", "Livre", "Pound"], ["Euro", "Dollar", "Franc"]],
  ["Quel est le plus petit nombre premier ?", ["2", "deux"], ["1", "3", "0"]],
  ["Quelle ville est surnommée la Ville Lumière ?", ["Paris"], ["Lyon", "New York", "Rome"]],
  ["Quel est l'animal emblème de la marque Lacoste ?", ["Crocodile", "Le crocodile"], null],
  ["Combien de cœurs a une pieuvre ?", ["3", "trois"], ["1", "2", "8"]],
  ["Quel est le plus haut sommet du monde ?", ["Everest", "Mont Everest"], ["K2", "Mont Blanc", "Kilimandjaro"]],
  ["Quelle est la capitale du Canada ?", ["Ottawa"], ["Toronto", "Montréal", "Vancouver"]],
  ["Combien de lettres y a-t-il dans l'alphabet français ?", ["26", "vingt-six", "vingt six"], null],
  ["Quel instrument a 88 touches ?", ["Piano", "le piano"], ["Orgue", "Accordéon", "Synthétiseur"]],
];

/** Texte comparable : minuscules, sans accents ni ponctuation ni petits mots. */
function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`]/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "the", "a"].includes(w))
    .join(" ");
}
function distance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}
/** La réponse écrite correspond-elle à une des réponses acceptées ? (petites fautes tolérées) */
function isCorrect(given, answers) {
  const g = normalize(given);
  if (!g) return false;
  return answers.some((a) => {
    const n = normalize(a);
    if (!n) return false;
    if (g === n) return true;
    if (/^\d+$/.test(n)) return false; // un nombre doit être exact
    const tolerance = n.length >= 9 ? 2 : n.length >= 5 ? 1 : 0;
    return tolerance > 0 && distance(g, n) <= tolerance;
  });
}
/** Indice : la première lettre de chaque mot, le reste en tirets. */
const hintOf = (answer) => answer.split(" ").map((w) => (w.length <= 1 ? w : w[0] + " \\_".repeat(w.length - 1))).join("   ");

module.exports = function quiz({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, Events, ChannelType } = discord;
  const FILE = path.join(dataDir, "quiz.json");
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  let saveTimer = null;
  const saveNow = () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
  };
  const saveSoon = () => {
    if (!saveTimer) saveTimer = setTimeout(saveNow, 3000);
  };

  function guildData(guildId) {
    if (!data[guildId]) data[guildId] = { nextId: 1, seeded: false, questions: [], scores: {} };
    const d = data[guildId];
    if (!d.seeded) {
      for (const [q, a, wrong] of STARTER) d.questions.push({ id: d.nextId++, q, a, wrong, by: null, at: Date.now(), asked: 0 });
      d.seeded = true;
      saveNow();
    }
    return d;
  }

  // Salons où l'anti-spam ne compte pas les messages (partagé avec le bingo)
  globalThis.__bingoSalons ??= new Set();
  const games = new Map(); // channelId → partie en cours (en mémoire)
  const isStaff = (member) => !!member?.permissions?.has(PermissionFlagsBits.ManageGuild);

  /* ------------------------------------------------------------ questions */
  function addQuestion(guildId, { q, answers, wrong = [], by = null }) {
    const d = guildData(guildId);
    q = String(q || "").replace(/\s+/g, " ").trim();
    answers = (Array.isArray(answers) ? answers : String(answers || "").split("|")).map((x) => String(x).trim()).filter(Boolean).slice(0, 10);
    wrong = (wrong || []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 3);
    if (q.length < 3) throw new Error("La question est trop courte.");
    if (q.length > 300) throw new Error("La question est trop longue (300 caractères maximum).");
    if (!answers.length) throw new Error("Indique la bonne réponse.");
    if (answers.some((a) => a.length > 80) || wrong.some((a) => a.length > 80)) throw new Error("Une réponse fait plus de 80 caractères.");
    if (wrong.some((w) => normalize(w) === normalize(answers[0]))) throw new Error("Une mauvaise réponse est identique à la bonne.");
    if (d.questions.length >= MAX_QUESTIONS) throw new Error(`${MAX_QUESTIONS} questions au maximum.`);
    const item = { id: d.nextId++, q, a: answers, wrong: wrong.length ? wrong : null, by, at: Date.now(), asked: 0 };
    d.questions.push(item);
    saveNow();
    return item;
  }
  function removeQuestion(guildId, id) {
    const d = guildData(guildId);
    const i = d.questions.findIndex((x) => x.id === Number(id));
    if (i === -1) throw new Error(`Aucune question n°${id}.`);
    const [item] = d.questions.splice(i, 1);
    saveNow();
    return item;
  }

  /** Choisit des questions, en privilégiant celles posées le moins récemment. */
  function pick(guildId, count) {
    const list = [...guildData(guildId).questions];
    return list
      .map((x) => ({ x, k: (x.asked || 0) + Math.random() * 864e5 * 3 }))
      .sort((a, b) => a.k - b.k)
      .slice(0, count)
      .map(({ x }) => x);
  }

  /* ------------------------------------------------------------ partie */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function questionMessage(game, item, choices) {
    const n = game.index + 1;
    const embed = new EmbedBuilder()
      .setColor(0x7c5cff)
      .setAuthor({ name: `❓ Question ${n}/${game.questions.length}` })
      .setTitle(item.q.slice(0, 256))
      .setFooter({ text: choices ? `Clique sur la bonne réponse · un seul essai · ${game.time} s` : `Écris ta réponse dans le salon · ${game.time} s` });
    if (item.q.length > 256) embed.setDescription(item.q);
    if (choices) embed.setDescription(choices.map((c, i) => `${LETTERS[i]} ${c}`).join("\n"));
    const components = choices
      ? [new ActionRowBuilder().addComponents(choices.map((c, i) => new ButtonBuilder().setCustomId(`quiz:${game.id}:${game.index}:${i}`).setEmoji(LETTERS[i]).setLabel(c.slice(0, 70)).setStyle(ButtonStyle.Secondary)))]
      : [];
    return { embeds: [embed], components, allowedMentions: { parse: [] } };
  }

  async function runGame(game) {
    const channel = game.channel;
    const d = guildData(game.guildId);
    await channel
      .send({
        embeds: [
          new EmbedBuilder()
            .setColor(0x7c5cff)
            .setTitle("🧠 QUIZ !")
            .setDescription(`**${game.questions.length} question${game.questions.length > 1 ? "s" : ""}**, ${game.time} secondes chacune.\nLe premier qui trouve gagne le point. Préparez-vous…`)
            .setFooter({ text: `Lancé par ${game.hostName}` }),
        ],
      })
      .catch(() => {});
    await sleep(PAUSE_MS);
    for (game.index = 0; game.index < game.questions.length && !game.stopped; game.index++) {
      const item = game.questions[game.index];
      item.asked = Date.now();
      const choices = item.wrong ? [item.a[0], ...item.wrong].sort(() => Math.random() - 0.5) : null;
      game.current = { item, choices, winner: null, locked: new Set(), resolve: null };
      const done = new Promise((r) => (game.current.resolve = r));
      let msg;
      try {
        msg = await channel.send(questionMessage(game, item, choices));
      } catch {
        game.stopped = true;
        break;
      }
      game.current.message = msg;
      const half = !choices && game.time >= 20 && setTimeout(() => {
        if (!game.current?.winner && !game.stopped) channel.send({ content: `💡 Indice : ${hintOf(item.a[0])}`, allowedMentions: { parse: [] } }).catch(() => {});
      }, (game.time * 1000) / 2);
      const timer = setTimeout(() => game.current.resolve("temps"), game.time * 1000);
      const why = await done;
      clearTimeout(timer);
      clearTimeout(half);
      const winner = game.current.winner;
      // Les boutons du QCM : on montre la bonne réponse
      if (choices) {
        const correct = choices.indexOf(item.a[0]);
        msg
          .edit({
            components: [
              new ActionRowBuilder().addComponents(
                choices.map((c, i) => new ButtonBuilder().setCustomId(`quiz:${game.id}:${game.index}:${i}`).setEmoji(LETTERS[i]).setLabel(c.slice(0, 70)).setStyle(i === correct ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(true))
              ),
            ],
          })
          .catch(() => {});
      }
      if (why === "stop") break;
      if (winner) {
        game.points.set(winner.id, (game.points.get(winner.id) || 0) + 1);
        const s = (d.scores[winner.id] ??= { points: 0, games: 0 });
        s.points++;
        saveSoon();
        await channel.send({ content: `✅ ${winner} a trouvé : **${item.a[0]}** (+1 point)`, allowedMentions: { users: [winner.id] } }).catch(() => {});
      } else {
        await channel.send({ content: `⏰ Temps écoulé ! La réponse était **${item.a[0]}**.`, allowedMentions: { parse: [] } }).catch(() => {});
      }
      if (game.index < game.questions.length - 1 && !game.stopped) await sleep(PAUSE_MS);
    }
    game.current = null;
    games.delete(game.channelId);
    if (!games.has(game.channelId)) globalThis.__bingoSalons.delete(game.channelId);
    // Classement de la partie
    const ranking = [...game.points].sort((a, b) => b[1] - a[1]);
    for (const [uid] of ranking) (d.scores[uid] ??= { points: 0, games: 0 }).games++;
    saveNow();
    const medals = ["🥇", "🥈", "🥉"];
    await channel
      .send({
        embeds: [
          new EmbedBuilder()
            .setColor(0x2ecc71)
            .setTitle(game.stopped ? "🛑 Quiz arrêté" : "🏁 Quiz terminé !")
            .setDescription(
              ranking.length
                ? ranking.slice(0, 10).map(([uid, p], i) => `${medals[i] ?? `**${i + 1}.**`} <@${uid}> — **${p}** point${p > 1 ? "s" : ""}`).join("\n")
                : "Personne n'a trouvé de bonne réponse 😅"
            )
            .setFooter({ text: "Classement général : /quiz classement" }),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
    if (ranking.length) {
      logger.log(channel.guild, {
        category: "giveaway",
        level: "ok",
        title: "Quiz terminé",
        description: `${channel} · ${game.index} question(s)\n${ranking.slice(0, 3).map(([uid, p], i) => `${medals[i]} <@${uid}> ${p} pt`).join("\n")}`,
      });
    }
  }

  /** Lance une partie. */
  function start(channel, host, { count = 5, time = 30 } = {}) {
    if (!channel?.isTextBased?.() || !channel.guild) throw new Error("Choisis un salon textuel du serveur.");
    if (games.has(channel.id)) throw new Error(`Un quiz est déjà en cours dans ${channel}.`);
    if (!channel.permissionsFor(channel.guild.members.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
      throw new Error(`Je ne peux pas écrire dans ${channel}.`);
    }
    const d = guildData(channel.guild.id);
    if (!d.questions.length) throw new Error("Il n'y a aucune question. Ajoute-en avec /quiz ajouter.");
    count = Math.max(1, Math.min(30, Math.round(count)));
    time = Math.max(10, Math.min(120, Math.round(time)));
    const game = {
      id: Date.now().toString(36),
      guildId: channel.guild.id,
      channelId: channel.id,
      channel,
      hostName: host?.displayName ?? host?.user?.username ?? "le staff",
      questions: pick(channel.guild.id, count),
      time,
      index: 0,
      points: new Map(),
      current: null,
      stopped: false,
      startedAt: Date.now(),
    };
    games.set(channel.id, game);
    globalThis.__bingoSalons.add(channel.id);
    runGame(game).catch((err) => {
      console.error("Quiz :", err);
      games.delete(channel.id);
      globalThis.__bingoSalons.delete(channel.id);
    });
    logger.log(channel.guild, { category: "giveaway", title: "Quiz lancé", description: `${channel} · ${game.questions.length} question(s), ${time} s chacune\nLancé par ${host ?? "le site"}` });
    return game;
  }

  function stop(channelId) {
    const game = games.get(channelId);
    if (!game) throw new Error("Aucun quiz en cours dans ce salon.");
    game.stopped = true;
    game.current?.resolve?.("stop");
    return game;
  }

  /* ------------------------------------------------------------ réponses */
  client.on(Events.MessageCreate, (message) => {
    const game = games.get(message.channelId);
    const cur = game?.current;
    if (!cur || cur.winner || cur.choices || message.author.bot) return;
    if (!isCorrect(message.content, cur.item.a)) return;
    cur.winner = message.author;
    message.react("✅").catch(() => {});
    cur.resolve("trouve");
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton?.() || !interaction.customId.startsWith("quiz:")) return;
    const [, gameId, qIndex, choice] = interaction.customId.split(":");
    const game = games.get(interaction.channelId);
    const cur = game?.current;
    const reply = (content) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] } }).catch(() => {});
    if (!cur || game.id !== gameId || game.index !== Number(qIndex)) return reply("Cette question est terminée.");
    if (cur.winner) return reply(`Trop tard ! ${cur.winner} a trouvé en premier.`);
    if (cur.locked.has(interaction.user.id)) return reply("Tu as déjà répondu à cette question.");
    cur.locked.add(interaction.user.id);
    if (cur.choices[Number(choice)] !== cur.item.a[0]) return reply("❌ Mauvaise réponse ! Tu ne peux plus répondre à cette question.");
    cur.winner = interaction.user;
    await reply("✅ Bonne réponse !");
    cur.resolve("trouve");
  });

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("quiz")
    .setDescription("Quiz : le premier qui trouve la bonne réponse gagne le point")
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("lancer")
        .setDescription("Lancer une partie (staff)")
        .addIntegerOption((o) => o.setName("questions").setDescription("Nombre de questions (défaut 5)").setMinValue(1).setMaxValue(30))
        .addIntegerOption((o) => o.setName("temps").setDescription("Secondes par question (défaut 30)").setMinValue(10).setMaxValue(120))
        .addChannelOption((o) => o.setName("salon").setDescription("Salon du quiz (par défaut : celui-ci)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((s) => s.setName("arreter").setDescription("Arrêter le quiz (staff)").addChannelOption((o) => o.setName("salon").setDescription("Salon du quiz").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((s) =>
      s
        .setName("ajouter")
        .setDescription("Ajouter une question (staff)")
        .addStringOption((o) => o.setName("question").setDescription("La question").setRequired(true).setMaxLength(300))
        .addStringOption((o) => o.setName("reponse").setDescription("La bonne réponse (plusieurs acceptées : « Paris | Paname »)").setRequired(true).setMaxLength(300))
        .addStringOption((o) => o.setName("faux1").setDescription("Mauvaise réponse 1 (pour un QCM)").setMaxLength(80))
        .addStringOption((o) => o.setName("faux2").setDescription("Mauvaise réponse 2 (pour un QCM)").setMaxLength(80))
        .addStringOption((o) => o.setName("faux3").setDescription("Mauvaise réponse 3 (pour un QCM)").setMaxLength(80))
    )
    .addSubcommand((s) => s.setName("retirer").setDescription("Retirer une question (staff)").addIntegerOption((o) => o.setName("id").setDescription("Numéro de la question (voir /quiz liste)").setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName("liste").setDescription("Voir les questions et leurs réponses (staff)"))
    .addSubcommand((s) => s.setName("classement").setDescription("Les meilleurs joueurs du quiz"));

  function leaderboard(guildId, limit = 10) {
    return Object.entries(guildData(guildId).scores)
      .filter(([, s]) => s.points > 0)
      .sort((a, b) => b[1].points - a[1].points)
      .slice(0, limit)
      .map(([userId, s]) => ({ userId, ...s }));
  }

  async function handle(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const reply = (content, extra = {}) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] }, ...extra });
    if (sub === "classement") {
      const top = leaderboard(guild.id);
      const medals = ["🥇", "🥈", "🥉"];
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x7c5cff)
            .setTitle("🧠 Classement du quiz")
            .setDescription(top.length ? top.map((s, i) => `${medals[i] ?? `**${i + 1}.**`} <@${s.userId}> — **${s.points}** point${s.points > 1 ? "s" : ""} · ${s.games} partie${s.games > 1 ? "s" : ""}`).join("\n") : "Personne n'a encore marqué de point."),
        ],
        allowedMentions: { parse: [] },
      });
    }
    if (!isStaff(interaction.member)) return reply("❌ Il faut la permission **Gérer le serveur**.");
    const channel = interaction.options.getChannel("salon") ?? interaction.channel;
    try {
      if (sub === "lancer") {
        const g = start(channel, interaction.member, { count: interaction.options.getInteger("questions") ?? 5, time: interaction.options.getInteger("temps") ?? 30 });
        return reply(`✅ Quiz lancé dans ${channel} : ${g.questions.length} question(s), ${g.time} s chacune.`);
      }
      if (sub === "arreter") {
        stop(channel.id);
        return reply(`🛑 Quiz arrêté dans ${channel}.`);
      }
      if (sub === "ajouter") {
        const wrong = ["faux1", "faux2", "faux3"].map((k) => interaction.options.getString(k)).filter(Boolean);
        const item = addQuestion(guild.id, { q: interaction.options.getString("question", true), answers: interaction.options.getString("reponse", true), wrong, by: interaction.user.id });
        return reply(`✅ Question n°${item.id} ajoutée (${item.wrong ? "QCM" : "réponse libre"}).\n**${item.q}** → ${item.a.join(" / ")}`);
      }
      if (sub === "retirer") {
        const item = removeQuestion(guild.id, interaction.options.getInteger("id", true));
        return reply(`🗑️ Question n°${item.id} retirée : ${item.q}`);
      }
      // liste
      const qs = guildData(guild.id).questions;
      if (!qs.length) return reply("Aucune question. Ajoute-en avec /quiz ajouter.");
      const lines = qs.map((x) => `**${x.id}.** ${x.q} → ||${x.a[0]}||${x.wrong ? " *(QCM)*" : ""}`);
      const chunks = [];
      let cur = "";
      for (const l of lines) {
        if (cur.length + l.length + 1 > 3900) {
          chunks.push(cur);
          cur = "";
        }
        cur += l + "\n";
      }
      if (cur) chunks.push(cur);
      return reply("", { embeds: chunks.slice(0, 10).map((c, i) => new EmbedBuilder().setColor(0x7c5cff).setTitle(i ? null : `❓ Questions du quiz (${qs.length})`).setDescription(c)) });
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "quiz",
    handle,
    helpCategory: "communaute",
    helpAfter: "bingo",
    flush: () => saveTimer && saveNow(),
    quiz: {
      questions: (guildId) => guildData(guildId).questions,
      add: addQuestion,
      remove: removeQuestion,
      leaderboard,
      resetScores(guildId) {
        guildData(guildId).scores = {};
        saveNow();
      },
      start,
      stop,
      games: (guildId) =>
        [...games.values()]
          .filter((g) => g.guildId === guildId)
          .map((g) => ({ channelId: g.channelId, index: g.index, total: g.questions.length, time: g.time, startedAt: g.startedAt, question: g.current?.item.q ?? null, host: g.hostName })),
    },
  };
};

module.exports.isCorrect = isCorrect;
