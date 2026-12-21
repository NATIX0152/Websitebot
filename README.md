# Bot Discord + panneau web

Ton bot Discord, avec un **panneau web** pour le gérer à distance depuis ton navigateur ou ton téléphone.

![Tableau de bord](docs/tableau-de-bord.png)

## Ce que fait le panneau

| Page | Ce que tu peux faire |
|---|---|
| 📊 **Tableau de bord** | Voir si le bot est en ligne, sa latence, son nombre de serveurs et de membres, sa mémoire. **Mettre le bot en ligne ou hors ligne** (le site reste accessible). Recharger les commandes slash. Arrêter complètement le bot. |
| 🌐 **Serveurs** | Rechercher un serveur, puis pour chacun : |
| ↳ 📋 Infos | **Graphiques** des messages, arrivées et départs par jour (7, 30 ou 90 jours), statistiques, faire quitter le serveur au bot. |
| ↳ 👥 Membres | Rechercher un membre (pseudo ou ID) et ouvrir **sa fiche** : rôles, avertissements, niveau, argent, activité, date d'arrivée. Boutons pour avertir, mute, unmute, expulser, bannir, débannir, retirer un avertissement, donner ou retirer un rôle, de l'argent ou de l'XP. |
| ↳ 🔨 Modération | **Sanctions automatiques** (ex. 3 avertissements → mute 1 h), liste des membres avertis, **salons cachés** (cacher un salon, le rendre visible), **liste des bannis** avec bouton Débannir, outils rapides (`/clear`, `/lock`…). |
| ↳ 🏆 Classements | Voir en direct les images de `/classementmessage` et `/classementvocal`, les télécharger ou les **publier** dans un salon. |
| ↳ 🎉 Giveaways & tickets | **Drops** (lancer, voir qui a gagné), giveaways en cours et terminés (terminer, relancer le tirage, en lancer un), **tickets ouverts** (fermer), configuration des tickets, **avis des tickets** (note moyenne, répartition des étoiles, commentaires, activer ou couper les demandes d'avis). |
| ↳ 📜 Règlement & hiérarchie | Écrire le **règlement** et la **hiérarchie**, voir l'aperçu façon Discord et les **publier** dans un salon. |
| ↳ ⌨️ Commandes | **Exécuter toutes les commandes slash du bot** (`/warn`, `/ban`, `/clear`, `/lock`, `/giveaway`, `/say`, `/eco`…) comme si tu les tapais sur Discord. |
| ↳ 🛡️ Protections | Activer ou désactiver l'anti-raid, l'anti-nuke, l'anti-lien, l'anti-spam et l'anti-insulte. Gérer la liste blanche et les mots interdits. |
| ↳ 📜 Logs | Choisir le salon de chaque type de logs. |
| ↳ 👋 Arrivées / départs | Activer les messages, choisir le salon, modifier le texte, le titre et la couleur de l'image. **Rôles automatiques** donnés à chaque arrivée. |
| ↳ 📈 Niveaux & économie | Annonces de niveau, nom et emoji de la monnaie, `/voler`, **récompenses de niveau** (rôles), **boutique**, classements niveaux et richesse. |
| ↳ ✉️ Envoyer un message | Faire parler le bot dans un salon, en texte simple ou en embed, avec un aperçu façon Discord en direct. |
| 💬 **Messages privés** | **Parler aux membres en MP au nom du bot** : chercher un membre, lui écrire, et voir ses réponses arriver en direct (avec un compteur de messages non lus dans le menu). Aussi accessible depuis la fiche d'un membre. |
| 🎭 **Statut du bot** | Choisir un statut fixe (En ligne, Inactif, Ne pas déranger) et une activité, ou revenir au statut automatique. |
| 🖥️ **Console** | Voir en direct ce que le bot écrit dans sa console, avec filtres (alertes, erreurs, actions du panneau), recherche et pause. |
| 📜 **Historique** | Toutes les actions faites depuis le site (qui, quoi, quand, sur quel serveur). Gardé même après un redémarrage. |
| 💾 **Sauvegarde** | Télécharger une copie de toutes les données du bot, ou restaurer une sauvegarde (le bot redémarre pour l'appliquer). |

Le statut du bot et la console se mettent à jour **en temps réel**. La connexion au panneau reste valable 7 jours, même si le bot redémarre.

<details><summary>Plus de captures</summary>

![Fiche d'un membre](docs/membre.png)
![Statistiques du serveur](docs/statistiques.png)
![Modération](docs/moderation.png)
![Commandes depuis le site](docs/commandes.png)
![Protections](docs/protections.png)
![Envoyer un message, avec aperçu en direct](docs/message.png)

</details>

### Les commandes depuis le site

Dans un serveur, ouvre l'onglet **⌨️ Commandes**, choisis une commande, remplis les options puis clique sur **Exécuter** :
- le site lance **la vraie commande du bot** : mêmes vérifications, mêmes logs, mêmes sanctions automatiques que sur Discord ;
- **les réponses privées** (celles que toi seul verrais sur Discord) s'affichent dans le site ;
- **les images** des commandes (carte `/rang`, classements…) s'affichent aussi dans le site ;
- **les réponses publiques** sont postées dans le salon choisi dans « Salon où la commande est tapée » ;
- la commande est exécutée **au nom du propriétaire du serveur**. Pour qu'elle le soit à ton nom, ajoute `PANEL_DISCORD_ID=ton_id_discord` dans les variables d'environnement. Pour copier ton ID : Discord → Paramètres → Avancés → Mode développeur, puis clic droit sur ton pseudo → Copier l'identifiant.

Ce qui ne marche pas depuis le site :
- `/ticket` (ouvrir un ticket) : la commande ouvre un formulaire Discord. Fermer un ticket marche depuis l'onglet 🎉 ;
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

## Classement vocal

La commande **`/classementvocal`** affiche le top 10 des membres qui ont passé le plus de temps en vocal **cette semaine** (du lundi au lundi), sur la même image que `/classementmessage` : podium avec les photos de profil, puis les places 4 à 10 avec le temps (`45 min`, `3 h`, `12 h 05 min`).
- Le temps est compté minute par minute. Les salons AFK et les bots ne comptent pas, et rien n'est compté quand le bot est hors ligne.
![Classement vocal](docs/classement-vocal.jpg)

- Les données sont dans `data/weekly-voice.json`. Le module est dans `extensions/classement-vocal.js`, avec l'image `extensions/assets/classement-vocal.jpg`.

## Giveaways réservés au rôle uhq

- Seuls les membres qui ont le rôle **uhq** peuvent lancer un giveaway (`/giveaway lancer`). Les autres reçoivent « 🔒 Seuls les membres qui ont le rôle @uhq peuvent lancer un giveaway ».
- Le bot trouve tout seul le rôle qui s'appelle « uhq » (peu importe les majuscules ou les emojis). Pour en choisir un autre : `/giveawayrole role:@…`, ou sur le site (onglet 🎉 Giveaways & tickets, en haut de la carte Giveaways).
- Le propriétaire du serveur peut toujours lancer un giveaway, et donc le site aussi.
- Terminer, relancer le tirage ou voir la liste : rôle uhq **ou** permission « Gérer le serveur ».
- `/giveaway` est maintenant visible par tout le monde dans Discord : c'est le bot qui vérifie le rôle.
- S'il n'existe aucun rôle uhq, l'ancienne règle s'applique : il faut la permission « Gérer le serveur ».

## Drops

Un drop, c'est un lot que **le premier qui clique** gagne. **Une seule personne** peut le récupérer.
- Sur Discord, écris **`.drop <lot>`** dans un salon, par exemple `.drop Nitro 1 mois`. Ton message est effacé et le bot poste le drop avec un bouton **🎁 Récupérer**.
- Le premier qui clique gagne. Le message passe en « Drop récupéré » avec son nom et son temps de réaction, et le bouton se bloque. Les suivants voient « Trop tard ! ».
- Il faut la permission **Gérer le serveur** pour lancer un drop, et celui qui le lance ne peut pas le gagner.
- Aussi possible avec **`/drop lot:…`**, ou depuis le site : onglet 🎉 Giveaways & tickets → **Lancer un drop** (avec la liste des derniers drops et de leurs gagnants).

## Mettre le bot en ligne ou hors ligne

Sur le tableau de bord, le bouton **⏸️ Mettre hors ligne** déconnecte le bot de Discord : il apparaît hors ligne et ne répond plus aux commandes. Le site, lui, reste accessible. Le bouton **▶️ Mettre en ligne** le reconnecte.
- Le bot enregistre ses données puis se déconnecte, **sans redémarrer** : tu restes connecté au site.
- Pendant qu'il est hors ligne, les giveaways qui devaient se terminer attendent son retour, et les actions sur Discord depuis le site sont bloquées.
- Le choix est gardé dans `data/`. Sur Render **sans Disk**, ce dossier est effacé quand le service redémarre : le bot revient alors en ligne tout seul.

## Éviter la mise en veille (Render gratuit)

Sur la formule gratuite, Render endort le service après **15 minutes sans visite**, ce qui déconnecte le bot de Discord. Le panneau visite donc sa propre adresse **toutes les 10 minutes** pour rester éveillé. C'est automatique sur Render, rien à régler.
- Dans les logs, tu verras : `☕ Anti-veille actif`.
- Pour le désactiver : variable `KEEP_AWAKE=0`. Sur un autre hébergeur qui s'endort aussi : `KEEP_AWAKE_URL=https://adresse-du-site`.
- Sécurité en plus (conseillé) : un service gratuit comme [UptimeRobot](https://uptimerobot.com) qui visite `https://ton-site.onrender.com/api/ping` toutes les 5 minutes. Il réveille le bot si Render l'a quand même endormi (après un redémarrage par exemple).

## Garder les données sur Render

Sur Render, le disque est effacé à chaque redéploiement : la config des serveurs, les niveaux, l'économie, les statistiques et l'historique seraient perdus. Deux solutions :
- ajouter un **Disk** au service (Render → ton service → **Disks** → Add Disk), avec comme *Mount Path* `/opt/render/project/src/data` ;
- ou télécharger une **sauvegarde** depuis la page 💾 avant chaque mise à jour.

La **restauration** d'une sauvegarde a besoin du Disk : elle redémarre le bot, et sans Disk Render efface les fichiers au redémarrage.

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

## Messages privés

Depuis la page **💬 Messages privés**, tu parles aux membres **en message privé, au nom du bot** :
- Cherche un membre (pseudo ou ID) en haut à gauche, ou clique sur **💬 Message privé** dans sa fiche.
- Écris ton message puis appuie sur **Entrée** pour l'envoyer (**Maj + Entrée** pour aller à la ligne, 2000 caractères au maximum).
- Quand un membre écrit au bot en MP, son message s'affiche **en direct** (texte, images et fichiers). Un compteur rouge dans le menu indique les messages non lus.
- Les conversations sont gardées dans `data/panel-dms.json` (les 300 derniers messages par membre).
- Le membre doit accepter les MP des membres de votre serveur commun, sinon le site affiche « Ce membre n'accepte pas les messages privés du bot ».
- Rien à activer sur le portail développeur Discord : recevoir les MP n'a pas besoin d'intent privilégié.

## Rôles automatiques à l'arrivée

- À chaque arrivée, le bot donne les rôles choisis. Il y a deux listes : une pour les **membres** et une pour les **bots**, avec jusqu'à 10 rôles chacune.
- `/autorole ajouter role:@Membre` (option `pour:bots` pour la liste des bots), `/autorole retirer role:@…`, `/autorole liste`, `/autorole activer actif:non` pour couper.
- Si le serveur demande d'accepter le règlement (filtrage des membres), le rôle est donné **une fois le règlement accepté**. Les membres expulsés par l'anti-raid ne reçoivent rien.
- Le rôle du bot doit être **au-dessus** des rôles à donner. Le site et `/autorole liste` affichent un ⚠️ sinon.
- Sur le site : onglet 👋 Arrivées / départs → **🎭 Rôles automatiques**. Chaque rôle donné apparaît dans les logs Rôles.

## Cacher un salon

- **`/hide`** cache un salon : il passe en privé et @everyone ne le voit plus. Option `salon` (par défaut celui où tu tapes la commande), option `role` pour laisser un rôle le voir (ex. @Staff), option `raison`.
- **`/unhide`** le rend de nouveau visible.
- Les rôles qui avaient déjà un accès précis au salon et les administrateurs le voient toujours.
- Il faut la permission **Gérer les salons**. Sur le site : onglet 🔨 Modération → **Salons cachés**.

## Verrouillage automatique (/lockauto)

Un deuxième `/lock`, qui se déclenche tout seul quand une personne choisie écrit.
- **`/lockauto activer membre:@X role:@Y salon:#…`** : choisis un membre, un rôle, ou les deux. Le salon est par défaut celui où tu tapes la commande.
- Dès que ce membre (ou quelqu'un qui a ce rôle) écrit dans le salon, le bot **verrouille le salon tout de suite**, comme `/lock`.
- Les messages des autres envoyés **juste avant** le sien (dans les **10 secondes** avant, réglable avec l'option `avant`, `0` pour ne rien supprimer avant) et **juste après** (avant que le verrouillage prenne effet) sont **supprimés**. Son message reste le dernier des membres. Ensuite, comme `/lock`, le bot écrit « 🔒 #salon est verrouillé. » (option `message:non` pour qu'il n'écrive rien). Le détail va dans les logs.
- Si le verrouillage complet est refusé par Discord, le bot verrouille exactement comme `/lock`. Il vérifie ensuite que @everyone ne peut plus écrire.
- Le verrouillage bloque @everyone **et** les rôles ou membres qui avaient « Envoyer des messages » autorisé sur ce salon. Sinon, un rôle comme @Membre pourrait continuer d'écrire.
- ⚠️ Le **propriétaire du serveur** et les **administrateurs** peuvent toujours écrire dans un salon verrouillé : c'est une règle de Discord. Teste avec un compte normal.
- `/lockauto annuler` annule, `/lockauto liste` montre ceux qui attendent. `/unlock` déverrouille ensuite et remet **exactement** les permissions d'avant.
- Le verrouillage reste en attente même si le bot redémarre (sur Render gratuit, seulement si les données ne sont pas effacées).
- Il faut la permission **Gérer les salons**. Le bot a besoin de **Gérer les salons**, **Gérer les rôles** et **Gérer les messages** (ou Administrateur). Sur le site : onglet 🔨 Modération → **🎯 Lock auto**.

## Recréer un salon (/renew)

- **`/renew`** supprime un salon puis le recrée **à l'identique** : même nom, même catégorie, même place, mêmes permissions, même sujet et même mode lent. **Tous les messages sont effacés.**
- Option `salon` (par défaut celui où tu tapes la commande). Le bot demande une confirmation avec un bouton **♻️ Recréer le salon**. L'option `confirmer:oui` recrée tout de suite.
- Les réglages du bot qui visaient l'ancien salon (salons de logs, bienvenue, annonces de niveau…) passent automatiquement sur le nouveau.
- Il faut la permission **Gérer les salons**. Sur le site : onglet 🔨 Modération → **♻️ Recréer un salon**.
- Discord interdit de supprimer le salon des règles et celui des mises à jour d'un serveur communautaire : `/renew` ne marche pas sur ces deux-là.

## Règlement et hiérarchie

- **`/reglementdefinir`** ouvre un formulaire pour écrire le règlement : titre, texte, suite (si c'est long), image et couleur. **`/reglementafficher`** l'affiche.
- **`/hierarchiedefinir`** ouvre un formulaire pour écrire la hiérarchie, déjà rempli avec les rôles du serveur. Écris **un rang par ligne**, du plus haut au plus bas :
  ```
  # Direction
  @Fondateur — gère le serveur
  @Admin
  # Équipe
  @Modérateur — surveille le chat
  ```
  Une ligne qui commence par le nom d'un rôle devient la mention du rôle, avec la liste de ses membres en dessous. Une ligne qui commence par `#` devient un titre. **`/hierarchieafficher`** l'affiche (option `membres` pour cacher la liste des membres).
- Les commandes « définir » demandent la permission **Gérer le serveur**. Pour « afficher » : avec la permission **Gérer les messages**, le règlement est posté dans le salon (ou celui de l'option `salon`). Sans cette permission, le membre est le seul à le voir.
- Sur le site : onglet **📜 Règlement & hiérarchie**, avec l'aperçu et le bouton **Publier dans ce salon**.

## Rôle soutien (/akira dans le statut)

- Un membre qui met **/akira** dans son statut Discord (la casse ne compte pas : `/Akira` marche aussi) reçoit automatiquement le rôle **Soutien**. S'il l'enlève, le rôle lui est retiré.
- Le bot prend tout seul le rôle qui s'appelle « Soutien ». Pour en choisir un autre ou changer le texte : `/soutien config role:@… texte:/akira`. `/soutien voir` montre les réglages et la liste des soutiens. `/soutien verifier` vérifie tout le monde tout de suite.
- **À activer une fois** : portail Discord → ton application → **Bot** → **Privileged Gateway Intents** → **PRESENCE INTENT** → Enregistrer, puis redémarre le bot. Sans ça, le bot démarre quand même, mais ne voit pas les statuts.
- Le rôle du bot doit être **au-dessus** du rôle Soutien (Paramètres du serveur → Rôles).
- Un membre hors ligne ou invisible garde son rôle : Discord ne montre pas son statut. Tout est revérifié à son retour, et toutes les 10 minutes.
- Chaque rôle donné ou retiré apparaît dans les logs **Rôles**. Sur le site : onglet 🎉 Giveaways & tickets → **Rôle soutien**.

## Avis des tickets

- Quand un ticket est fermé, le bot envoie **en MP à toutes les personnes du ticket** (l'auteur, les membres ajoutés et ceux qui ont écrit dedans) un message avec **5 boutons ⭐ de 1 à 5**.
- Après le clic, une petite fenêtre propose d'ajouter un **commentaire, facultatif** : on peut la laisser vide et cliquer sur Envoyer.
- Chaque avis part dans le salon de logs **⭐ Avis tickets**, avec la note, le commentaire, le membre, le numéro du ticket, qui l'a pris en charge et qui l'a fermé. Choisis ce salon avec `/logs` ou dans l'onglet 📜 Logs du site (`/logs creer` le crée tout seul).
- Une seule note par personne et par ticket. Les demandes restent valables 30 jours.
- Sur le site : onglet 🎉 Giveaways & tickets → **Avis des tickets**, avec la note moyenne, les commentaires et un interrupteur pour couper les demandes d'avis.

## Organisation des fichiers

```
index.js                 le bot (avec les lignes qui chargent le panneau)
panel/server.js          le serveur du panneau (l'API, la connexion par mot de passe, le temps réel)
panel/features.js        membres, modération, giveaways, tickets, statistiques, sauvegarde
panel/commands-runner.js lance les vraies commandes slash du bot depuis le site
panel/storage.js         fichiers du panneau : connexions, historique, statistiques
panel/backup.js          création et restauration des sauvegardes
panel/dms.js             messages privés : envoi, réception et conversations
panel/public/            la page web (HTML, CSS, JavaScript)
extensions/              fonctions ajoutées au bot (/classementvocal, .drop, /hide, règlement, hiérarchie, avis des tickets, rôle soutien, rôle des giveaways, /renew, /lockauto, rôles automatiques), chargées au démarrage
outils/ajouter-panel.js  branche le panneau et les extensions sur une nouvelle version de index.js
.env.example             modèle du fichier .env
```
