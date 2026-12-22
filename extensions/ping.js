/*
 * /ping : la latence du bot en détail (connexion à Discord, API, réception des commandes,
 * processeur), avec la moyenne de la dernière heure et des conseils si c'est lent.
 * Les mesures viennent de panel/latence.js (une mesure par minute).
 */
const path = require("path");

module.exports = function ping({ client, discord }) {
  const { SlashCommandBuilder, EmbedBuilder } = discord;
  const monitor = require(path.join(__dirname, "..", "panel", "latence.js")).get(client);

  const dot = (ms, good, ok) => (ms == null ? "⚪" : ms <= good ? "🟢" : ms <= ok ? "🟡" : "🔴");
  const ms = (v) => (v == null ? "—" : `${v} ms`);

  async function handle(interaction) {
    const received = Math.max(0, Date.now() - interaction.createdTimestamp);
    const t = performance.now();
    await interaction.reply({ content: "🏓 Mesure en cours…", ephemeral: true });
    const reply = Math.round(performance.now() - t);
    const api = await monitor.measureApi();
    const gateway = client.ws.ping >= 0 ? Math.round(client.ws.ping) : null;
    const hour = monitor.summary(60);
    const level = { good: [0x23a55a, "🟢 Tout va bien"], medium: [0xf0b232, "🟡 Correct, mais améliorable"], bad: [0xf23f43, "🔴 Le bot est lent"], unknown: [0x7c5cff, "⚪ Pas encore assez de mesures"] }[hour.level];
    const embed = new EmbedBuilder()
      .setColor(level[0])
      .setTitle("🏓 Pong !")
      .setDescription(level[1])
      .addFields(
        { name: `${dot(gateway, 80, 150)} Connexion à Discord`, value: ms(gateway), inline: true },
        { name: `${dot(api, 100, 200)} Réponse de l'API`, value: ms(api), inline: true },
        { name: `${dot(reply, 250, 500)} Envoi de la réponse`, value: ms(reply), inline: true },
        { name: `${dot(received, 400, 1000)} Réception de ta commande`, value: ms(received), inline: true },
        { name: `${dot(hour.lag, 30, 80)} Retard du processeur`, value: hour.lag == null ? "—" : `${hour.lag} ms (${hour.cpu ?? "?"} % utilisé)`, inline: true },
        { name: "📊 Moyenne sur 1 h", value: hour.points ? `Discord ${ms(hour.gateway)} · API ${ms(hour.api)}` : "—", inline: true },
        ...(hour.tips.length ? [{ name: "💡 Pour aller plus vite", value: hour.tips.map((x) => `• ${x.text}`).join("\n").slice(0, 1024) }] : [])
      )
      .setFooter({ text: "« Réception » dépend aussi de ta connexion et de l'heure de ton appareil." });
    await interaction.editReply({ content: "", embeds: [embed] });
  }

  return {
    definitions: [new SlashCommandBuilder().setName("ping").setDescription("Voir la latence du bot et ce qui peut la réduire")],
    handles: (name) => name === "ping",
    handle,
    helpCategory: "infos",
    helpAfter: "stats",
  };
};
