/*
 * /image : génère une image avec l'IA (API d'OpenAI, clé OPENAI_API_KEY sur Render).
 * Aussi en parlant au bot : « uhq bot dessine un chat astronaute » (voir extensions/ia.js).
 *
 *   /image description:<texte> [format:carre|paysage|portrait]
 *
 * Variables facultatives :
 *   OPENAI_IMAGE_MODEL   modèle (défaut gpt-image-1 ; repli automatique sur dall-e-3)
 *   IMAGE_PAR_HEURE      images par membre et par heure (défaut 3 ; le staff n'a pas de limite)
 *   IMAGE_PAR_JOUR       images par jour pour tout le serveur (défaut 30)
 * Une image coûte quelques centimes sur le compte OpenAI : les limites protègent le crédit.
 */
const SIZES = {
  carre: { "gpt-image-1": "1024x1024", "dall-e-3": "1024x1024" },
  paysage: { "gpt-image-1": "1536x1024", "dall-e-3": "1792x1024" },
  portrait: { "gpt-image-1": "1024x1536", "dall-e-3": "1024x1792" },
};

module.exports = function image({ client, discord, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, PermissionFlagsBits } = discord;
  const usage = new Map(); // userId → [timestamps]
  const daily = new Map(); // guildId → { day, count }
  const stats = { generated: 0, errors: 0, lastError: null };
  let fallback = false;

  const key = () => (process.env.OPENAI_API_KEY || "").trim();
  const base = () => (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const perHour = () => Number(process.env.IMAGE_PAR_HEURE) || 3;
  const perDay = () => Number(process.env.IMAGE_PAR_JOUR) || 30;
  const today = () => new Date().toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });

  /** Vérifie les limites ; renvoie un message d'erreur ou null. Compte l'image si c'est bon. */
  function take(member) {
    const staff = member?.permissions?.has(PermissionFlagsBits.ManageGuild);
    const d = daily.get(member.guild.id);
    const day = d?.day === today() ? d : { day: today(), count: 0 };
    if (!staff && day.count >= perDay()) return `Le serveur a atteint sa limite de **${perDay()} images** aujourd'hui, réessaie demain !`;
    const now = Date.now();
    const list = (usage.get(member.id) || []).filter((t) => now - t < 36e5);
    if (!staff && list.length >= perHour()) {
      const wait = Math.ceil((36e5 - (now - list[0])) / 60e3);
      return `Tu as déjà fait **${perHour()} images** cette heure-ci. Réessaie dans ${wait} min.`;
    }
    list.push(now);
    usage.set(member.id, list);
    day.count++;
    daily.set(member.guild.id, day);
    return null;
  }

  async function request(model, prompt, format) {
    const body = { model, prompt, n: 1, size: SIZES[format]?.[model] ?? "1024x1024" };
    if (model === "dall-e-3") body.response_format = "b64_json";
    const res = await fetch(`${base()}/images/generations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key()}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json?.error?.message || `HTTP ${res.status}`);
      err.status = res.status;
      err.code = json?.error?.code;
      throw err;
    }
    const item = json.data?.[0];
    if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
    if (item?.url) return Buffer.from(await (await fetch(item.url)).arrayBuffer());
    throw new Error("aucune image reçue");
  }

  /** Génère une image (Buffer PNG). Lève une erreur avec un message en français. */
  async function generate(prompt, format = "carre") {
    if (!key()) throw new Error("La génération d'images n'est pas configurée (OPENAI_API_KEY manquante sur Render).");
    const first = fallback ? "dall-e-3" : process.env.OPENAI_IMAGE_MODEL || "gpt-image-1";
    try {
      try {
        return await request(first, prompt, format);
      } catch (err) {
        // gpt-image-1 demande une organisation vérifiée chez OpenAI : on essaie dall-e-3
        if (first === "gpt-image-1" && [403, 404].includes(err.status)) {
          const buf = await request("dall-e-3", prompt, format).catch((err2) => {
            err2.message = `${err.message} — repli dall-e-3 : ${err2.message}`;
            throw err2;
          });
          fallback = true; // on retient : plus besoin d'essayer gpt-image-1 jusqu'au redémarrage
          return buf;
        }
        throw err;
      }
    } catch (err) {
      stats.errors++;
      stats.lastError = err.message;
      console.error("Image IA :", err.message);
      const text = `${err.code || ""} ${err.message || ""}`;
      if (err.name === "TimeoutError" || /aborted|timeout/i.test(text)) throw new Error("OpenAI a mis trop de temps à répondre, réessaie dans un moment.");
      if (/billing|quota|credit|hard.?limit|insufficient/i.test(text)) throw new Error("Le compte OpenAI n'a plus de crédit (ou a atteint sa limite de dépenses). Ajoute du crédit sur platform.openai.com → Billing.");
      if (/verif/i.test(text)) throw new Error("OpenAI demande de vérifier ton organisation pour générer des images : platform.openai.com → Settings → Organization → Verify.");
      if (err.status === 401) throw new Error("La clé d'IA n'est pas valide (OPENAI_API_KEY sur Render).");
      if (err.status === 429) throw new Error("Trop de demandes ou crédit OpenAI épuisé, réessaie plus tard.");
      if (err.status === 400 && /safety|policy|moderation|content/i.test(`${err.code} ${err.message}`)) throw new Error("Cette demande a été refusée par le filtre de sécurité. Essaie une autre description.");
      if (err.status === 403) throw new Error("Le compte OpenAI n'a pas accès à la génération d'images (vérifie l'organisation sur platform.openai.com).");
      throw new Error(`Je n'ai pas réussi à générer l'image. Réponse d'OpenAI : ${String(err.message || "inconnue").slice(0, 300)}`);
    }
  }

  /** Génère et répond dans Discord. `send(payload)` poste la réponse. */
  async function generateFor(member, prompt, format, send) {
    const limit = take(member);
    if (limit) return send({ content: `⏳ ${limit}` });
    const started = Date.now();
    const buf = await generate(prompt, format);
    stats.generated++;
    const embed = new EmbedBuilder()
      .setColor(0x7c5cff)
      .setDescription(`🎨 **${prompt.slice(0, 300)}**`)
      .setImage("attachment://image.png")
      .setFooter({ text: `Demandé par ${member.displayName} · ${Math.round((Date.now() - started) / 1000)} s` });
    await send({ embeds: [embed], files: [new AttachmentBuilder(buf, { name: "image.png" })] });
    logger.log(member.guild, { category: "general", title: "Image générée", description: `${member} : ${prompt.slice(0, 500)}`, user: member.user });
  }
  // Pour extensions/ia.js (« uhq bot dessine… »)
  globalThis.__imageIA = { generateFor, enabled: () => !!key() };

  /** Depuis le site : génère et poste l'image dans un salon. */
  async function postTo(channel, prompt, format = "carre") {
    if (!channel?.isTextBased?.()) throw new Error("Salon invalide.");
    const started = Date.now();
    const buf = await generate(prompt, format);
    stats.generated++;
    const msg = await channel.send({
      embeds: [new EmbedBuilder().setColor(0x7c5cff).setDescription(`🎨 **${prompt.slice(0, 300)}**`).setImage("attachment://image.png").setFooter({ text: `Image générée par l'IA · ${Math.round((Date.now() - started) / 1000)} s` })],
      files: [new AttachmentBuilder(buf, { name: "image.png" })],
    });
    return { url: msg.url, image: msg.attachments.first()?.url ?? null };
  }

  const definition = new SlashCommandBuilder()
    .setName("image")
    .setDescription("Générer une image avec l'IA à partir d'une description")
    .setDMPermission(false)
    .addStringOption((o) => o.setName("description").setDescription("Ce que tu veux voir (ex. un chat astronaute sur la Lune)").setRequired(true).setMaxLength(1000))
    .addStringOption((o) => o.setName("format").setDescription("Format de l'image (défaut : carré)").addChoices({ name: "Carré", value: "carre" }, { name: "Paysage", value: "paysage" }, { name: "Portrait", value: "portrait" }));

  async function handle(interaction) {
    const prompt = interaction.options.getString("description", true).trim();
    const format = interaction.options.getString("format") ?? "carre";
    if (!key()) return interaction.reply({ content: "❌ La génération d'images n'est pas configurée (OPENAI_API_KEY manquante sur Render).", ephemeral: true });
    await interaction.deferReply(); // l'image peut prendre jusqu'à une minute
    try {
      await generateFor(interaction.member, prompt, format, (payload) => interaction.editReply(payload));
    } catch (err) {
      await interaction.editReply({ content: `❌ ${err.message}` }).catch(() => {});
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "image",
    handle,
    helpCategory: "communaute",
    helpAfter: "votefame",
    image: { status: () => ({ enabled: !!key(), perHour: perHour(), perDay: perDay(), model: fallback ? "dall-e-3" : process.env.OPENAI_IMAGE_MODEL || "gpt-image-1", ...stats }), generate, postTo },
  };
};
