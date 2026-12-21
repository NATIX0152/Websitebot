# Bot Discord + panneau web

Ton bot Discord, avec un **panneau web** pour le gérer à distance depuis ton navigateur ou ton téléphone.

![Tableau de bord](docs/tableau-de-bord.png)

## Ce que fait le panneau

| Page | Ce que tu peux faire |
|---|---|
| 📊 **Tableau de bord** | Voir si le bot est en ligne, sa latence, son nombre de serveurs et de membres, sa mémoire. Recharger les commandes slash. Arrêter le bot. |
| 🌐 **Serveurs** | Rechercher un serveur, puis pour chacun : |
| ↳ ⌨️ Commandes | **Exécuter toutes les commandes slash du bot** (`/warn`, `/ban`, `/clear`, `/lock`, `/giveaway`, `/say`, `/eco`…) comme si tu les tapais sur Discord. |
| ↳ 🛡️ Protections | Activer ou désactiver l'anti-raid, l'anti-nuke, l'anti-lien, l'anti-spam et l'anti-insulte. Gérer la liste blanche et les mots interdits. |
| ↳ 📜 Logs | Choisir le salon de chaque type de logs. |
| ↳ 👋 Arrivées / départs | Activer les messages, choisir le salon, modifier le texte, le titre et la couleur de l'image. |
| ↳ 📈 Niveaux & économie | Annonces de niveau, nom et emoji de la monnaie, activer ou désactiver `/voler`. |
| ↳ ✉️ Envoyer un message | Faire parler le bot dans un salon, en texte simple ou en embed, avec un aperçu façon Discord en direct. |
| ↳ 📋 Infos | Statistiques du serveur, faire quitter le serveur au bot. |
| 🎭 **Statut du bot** | Choisir un statut fixe (En ligne, Inactif, Ne pas déranger) et une activité, ou revenir au statut automatique. |
| 🖥️ **Console** | Voir en direct ce que le bot écrit dans sa console, avec filtres (alertes, erreurs, actions du panneau), recherche et pause. |

<details><summary>Plus de captures</summary>

![Commandes depuis le site](docs/commandes.png)
![Protections](docs/protections.png)
![Envoyer un message, avec aperçu en direct](docs/message.png)

</details>

### Les commandes depuis le site

Dans un serveur, ouvre l'onglet **⌨️ Commandes**, choisis une commande, remplis les options puis clique sur **Exécuter** :
- le site lance **la vraie commande du bot** : mêmes vérifications, mêmes logs, mêmes sanctions automatiques que sur Discord ;
- **les réponses privées** (celles que toi seul verrais sur Discord) s'affichent dans le site ;
- **les réponses publiques** sont postées dans le salon choisi dans « Salon où la commande est tapée » ;
- la commande est exécutée **au nom du propriétaire du serveur**. Pour qu'elle le soit à ton nom, ajoute `PANEL_DISCORD_ID=ton_id_discord` dans les variables d'environnement. Pour copier ton ID : Discord → Paramètres → Avancés → Mode développeur, puis clic droit sur ton pseudo → Copier l'identifiant.

Ce qui ne marche pas depuis le site :
- `/ticket` : la commande ouvre un formulaire Discord ;
- les options qui demandent un **fichier**, comme une image de fond.

Pour ces deux cas, utilise Discord directement.

Les réglages sont ceux que tu changes déjà avec les commandes slash : modifier quelque chose dans le panneau revient à le faire sur Discord, et inversement.

## Installation

1. **Envoie ces fichiers sur ton hébergeur**, dans le même dossier :
   ```
   index.js        ← le bot
   panel/          ← le panneau web (le dossier entier)
   .env            ← tes secrets (à créer, voir étape 2)
   ```
   Garde ton dossier `data/` actuel s'il existe : il contient la config de tes serveurs.

2. **Crée le fichier `.env`** en copiant `.env.example`, puis remplis-le :
   ```
   DISCORD_TOKEN=ton_token_ici
   PANEL_PASSWORD=un_mot_de_passe_long_et_secret
   ```
   > Le token n'est plus écrit dans `index.js`. Il est dans `.env`, qui n'est jamais envoyé sur GitHub.

3. **Lance le bot** comme d'habitude (`node index.js`). Dans la console, tu verras :
   ```
   🖥️  Panneau web en ligne sur le port 3000
   ```

4. **Ouvre le panneau** dans ton navigateur :
   - sur ton PC : http://localhost:3000
   - sur un hébergeur : `http://ADRESSE_DU_SERVEUR:PORT`. L'adresse et le port sont affichés dans le tableau de bord de ton hébergeur, souvent sous « Network » ou « Allocations ».

## Le port

Le panneau choisit le port dans cet ordre : `PANEL_PORT`, puis `SERVER_PORT` (hébergeurs Pterodactyl), puis `PORT` (Railway, Render…), puis `3000` par défaut.

Si ton hébergeur ne te donne qu'**un seul port**, laisse `PANEL_PORT` vide : le panneau prendra celui de l'hébergeur.

## Sécurité

- Choisis un **mot de passe long** dans `PANEL_PASSWORD`.
- Après **5 mauvais mots de passe**, une adresse IP est bloquée pendant 15 minutes.
- Le panneau est en `http://` : si tu te connectes sur un Wi-Fi public, quelqu'un pourrait voir le mot de passe passer. Pour avoir du `https://`, utilise un hébergeur qui le fournit (Railway, Render…), ou mets un proxy comme Cloudflare Tunnel devant.
- Ne partage **jamais** ton fichier `.env` ni ton token. Si tu penses que ton token a fuité, régénère-le : [portail développeur](https://discord.com/developers/applications) → ton application → Bot → **Reset Token**, puis mets le nouveau dans `.env`.

## Mettre à jour le bot

Si tu as une nouvelle version de `index.js`, rebranche le panneau en une commande :
```bash
node outils/ajouter-panel.js chemin/vers/index.js --sans-token
```
Le script ajoute les quelques lignes qui chargent le panneau. Avec `--sans-token`, il retire aussi le token écrit dans le fichier.

## Organisation des fichiers

```
index.js                 le bot (avec les lignes qui chargent le panneau)
panel/server.js          le serveur du panneau (l'API, la connexion par mot de passe)
panel/public/            la page web (HTML, CSS, JavaScript)
outils/ajouter-panel.js  branche le panneau sur une nouvelle version de index.js
.env.example             modèle du fichier .env
```
