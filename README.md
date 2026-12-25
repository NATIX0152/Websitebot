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

- Seuls les membres qui ont le rôle **uhq** peuvent lancer un giveaway (`/giveaway lancer`). Les autres reçoivent « 🔒 Seuls les membres qui ont le rôle @uhq peuvent lancer un giveaway ». **Même les administrateurs** ne peuvent pas en lancer sans ce rôle. Seul le propriétaire du serveur peut toujours, car le site lance les commandes en son nom. Si aucun rôle uhq n'existe, personne ne peut lancer tant qu'il n'est pas choisi.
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

### Pluie de drops

Le même lot tombe dans **tous les salons** en même temps. Le premier qui clique, dans n'importe quel salon, gagne. Tous les autres messages passent aussitôt en « Drop récupéré » avec le nom du gagnant et le salon où il a cliqué. Il n'y a toujours qu'**un seul gagnant**.
- Sur Discord : **`.pluiedrop <lot>`**, par exemple `.pluiedrop Nitro 1 mois`.
- Ou **`/pluiedrop lot:…`**, avec deux options : `categorie` pour ne viser que les salons d'une catégorie, et `prives:oui` pour inclure aussi les salons privés.
- Sur le site : onglet 🎉 Giveaways & tickets → **🌧️ Pluie de drops**. La fenêtre liste les salons par catégorie : les salons publics sont cochés, et tu peux en ajouter ou en retirer. Les salons privés sont marqués 🔒.
- Un drop ou une pluie pas encore récupéré peut être **annulé** depuis le site (bouton « Annuler ») : le drop est supprimé de tous les salons.
- Le drop va dans les salons textuels que tout le monde voit (ou que le rôle de la majorité des membres voit, sur un serveur avec vérification) et où le bot peut écrire. Au maximum 50 salons. Les salons de logs et le salon de sauvegarde sont ignorés.
- Il faut la permission **Gérer le serveur**.

## Bingo

Tu choisis un nombre secret, les membres écrivent des nombres dans le salon. Le **premier** qui écrit le bon nombre gagne, et **un ticket s'ouvre** avec lui et toi.
- **`/bingo lancer nombre:42`**, avec ces options facultatives :
  - `min` et `max` : l'intervalle, de 1 à 100 par défaut ;
  - `lot` : ce qu'on gagne ;
  - `salon` : le salon de la partie ;
  - `indices:oui` : le bot réagit ⬆️ ou ⬇️ aux mauvais nombres ;
  - `lent:5` : un essai toutes les 5 secondes par membre (mode lent remis comme avant à la fin).
- Le nombre secret n'est affiché qu'à toi, dans la réponse de la commande.
- Seuls les messages qui sont juste un nombre de l'intervalle comptent. Tes propres messages ne comptent pas.
- Quand quelqu'un trouve :
  - le bot réagit 🎉 et annonce le gagnant avec son temps et le nombre d'essais ;
  - il ouvre un **ticket** avec le gagnant et toi (et le rôle staff des tickets s'il y en a un). C'est un ticket normal : bouton Fermer, logs, demande d'avis à la fermeture.
- **`/bingo arreter`** arrête la partie et révèle le nombre. **`/bingo voir`** montre les parties en cours avec leur nombre secret, à toi seul.
- Une partie par salon. Elle continue après un redémarrage du bot. Pendant la partie, l'anti-spam ignore le salon.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **🎱 Bingo** :
  - **Lancer un bingo** ouvre une fenêtre : salon, minimum, maximum, nombre secret (bouton 🎲 **Au hasard**, nombre masqué), lot, mode lent, indices ;
  - les parties en cours, avec le nombre secret caché derrière 👁️, et un bouton pour les arrêter ;
  - les **20 dernières parties** : gagnant, nombre, temps, essais, lien vers le message gagnant et vers le **ticket** (ouvert ou fermé).
- Il faut la permission **Gérer le serveur**.

## Quiz

Le bot pose des questions une par une dans un salon. Le premier qui trouve gagne le point.
- **`/quiz lancer [questions:5] [temps:30] [salon]`** (permission Gérer le serveur) et **`/quiz arreter`**.
- Il y a deux types de questions :
  - **Réponse libre** : on écrit la réponse dans le salon. Les majuscules, les accents, « le / la / un… » et les petites fautes sont acceptés, mais un nombre doit être exact. Un indice (les premières lettres) apparaît à mi-temps.
  - **QCM** : quatre boutons, un seul essai par personne.
- **`/quiz ajouter question reponse [faux1 faux2 faux3]`**. Sans « faux », c'est une réponse libre. On peut accepter plusieurs réponses : `Paris | Paname`.
- **`/quiz retirer id`** et **`/quiz liste`** (les réponses y sont cachées en spoiler).
- **`/quiz classement`** est ouvert à tout le monde.
- Le serveur commence avec 30 questions de culture générale, qu'on peut retirer.
- Pendant une partie, l'anti-spam ignore le salon.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **🧠 Quiz**, pour lancer, arrêter, ajouter, chercher et retirer des questions, voir le classement et le remettre à zéro.

## Vote de fame (/votefame)

À intervalle régulier, le bot choisit **un membre au hasard** et poste sa **carte de profil**. C'est une image dessinée comme un profil Discord : bannière (ou couleur du profil), photo avec le statut, pseudo, @nom, « Membre depuis » et rôles en couleur. Le bot ne peut pas faire une vraie capture d'écran de Discord.
- Le message affiche les notes :
  - <:fame1:> = 1/10
  - <:fame2:> = 2/10
  - <:fame5:> = 5/10
  - <:fame7:> = 7/10
  - <:fame10:> = 10/10
  
  Le bot ajoute ces réactions pour que les membres votent.
- **Les emojis** `fame1`, `fame2`, `fame5`, `fame7` et `fame10` sont créés automatiquement (des carrés colorés avec le chiffre). S'il n'y a plus de place dans les emojis du serveur, le bot utilise 1️⃣ 2️⃣ 5️⃣ 7️⃣ 🔟.
- **Un vote par personne** : une nouvelle réaction remplace l'ancienne (il faut que le bot ait « Gérer les messages »). La personne notée ne peut pas voter pour elle-même.
- **À la fin du vote**, quand le membre suivant arrive, le bot répond avec la moyenne, le nombre de votes par note et le verdict :

  | Moyenne | Verdict |
  |---|---|
  | 9 à 10 | 👑 légende |
  | 7 à 9 | 🌟 a de la fame |
  | 5 à 7 | ✨ un peu de fame |
  | 3 à 5 | 😬 pas vraiment de fame |
  | moins de 3 | ❌ pas de fame |
- Commandes :
  - **`/votefame config salon intervalle [actif]`** : le salon, et une nouvelle personne toutes les 15 min, 30 min, 1 h, 2 h, 3 h, 6 h, 12 h ou 24 h ;
  - **`/votefame maintenant [membre]`** et **`/votefame arreter`** (staff) ;
  - **`/votefame statut`**.
- Le bot évite de reprendre une personne qui vient de passer.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **🌟 Vote de fame** (salon, fréquence, marche/arrêt, lancer pour un membre choisi ou au hasard, finir le vote, derniers résultats).

## Supprimer les emojis du serveur (/emojis)

- **`/emojis supprimer [type:Tous|Non animés|Animés]`** (administrateurs) supprime les emojis de **Paramètres du serveur → Émoji**. Un bouton de confirmation s'affiche avant.
  - Les **messages déjà envoyés ne sont pas supprimés**.
  - Avant de supprimer, le bot garde une **copie** de chaque emoji (nom et image) dans `data/emojis-supprimes.json`. Elle part aussi dans la sauvegarde automatique.
- **`/emojis restaurer`** remet les emojis copiés qui ne sont plus sur le serveur, tant qu'il reste des emplacements libres.
- Le bot a besoin de la permission **Gérer les expressions**.
- Sur le site : onglet **ℹ️ Infos** du serveur → carte **😀 Emojis du serveur**, qui affiche la liste et des boutons pour supprimer (tous, non animés ou animés) et pour remettre.

## .reroll (relancer un tirage sans la commande)

- **`.reroll`** relance le tirage du **dernier giveaway terminé du salon** et tire 1 nouveau gagnant.
- **`.reroll 2`** tire 2 nouveaux gagnants (jusqu'à 50).
- En **réponse** au message du giveaway, ou à l'annonce « 🎉 Bravo… » : c'est ce giveaway-là qui est relancé.
- **`.reroll <id du message> [nombre]`** relance un giveaway précis.
- Les anciens gagnants ne sont jamais retirés. Le bot annonce « 🔁 Nouveau tirage pour … » avec le bouton **🔎 Check**, et met ✅ sur ton message.
- Mêmes droits que `/giveaway reroll` : rôle des giveaways (uhq), « Gérer le serveur » ou propriétaire.
- Sur le site : onglet 🎉 Giveaways & tickets → Terminés → **🔁 Relancer le tirage**. Le site demande le nombre de gagnants, et l'annonce a aussi le bouton 🔎 Check.

## Bouton « Check » des gagnants de giveaway

À la fin d'un giveaway (et après un reroll), l'annonce des gagnants a un bouton **🔎 Check**. **Seuls les administrateurs** peuvent cliquer dessus, mais le résultat est **visible par tout le monde** dans le salon. Pour chaque gagnant, il montre :
- s'il est **en vocal**, dans quel salon et **depuis combien de temps**. Changer de salon ne remet pas le compteur à zéro. Pour les gens déjà en vocal quand le bot démarre, c'est « au moins » depuis le démarrage ;
- si ce vocal est **public**, c'est-à-dire visible et rejoignable par @everyone, ou **privé** ;
- s'il a **/Akira** dans son statut personnalisé (majuscules ou non), avec son statut affiché sinon ;
- micro coupé ou sourdine.

Sur le site : onglet 🎉 Giveaways & tickets → **Terminés** → bouton **🔎 Check** sur chaque giveaway, avec un bouton « Actualiser ».

## Invitations : /addinvite et /resetinvit (admins)

- **`/addinvite nombre:5 membre:@x`** ou **`/addinvite nombre:5 role:@Rôle`** ajoute des invitations **bonus** à un membre, ou à tous les membres d'un rôle. Un nombre négatif en retire.
- **`/resetinvit membre:@x`** ou **`/resetinvit role:@Rôle`** remet leurs invitations à **0**, bonus compris. Les arrivées restent dans l'historique (« invité par »), mais ne comptent plus.
- Les invitations valides sont calculées ainsi : arrivées − départs − comptes récents + bonus. **`/invite`** affiche le bonus.
- Tout est enregistré dans `data/invites.json`, donc sauvegardé avec le reste.
- Sur le site : onglet ℹ️ Infos → carte **📨 Invitations**, avec le classement, un membre ou un rôle, « Ajouter » et « Remettre à 0 ».

## Sondages (/sondage)

- **`/sondage creer question:… duree:2h choix1:… choix2:…`** crée un sondage de 2 à 10 choix, avec `choix3` à `choix10` facultatifs.
  - Options : `salon` (par défaut le salon actuel) et `plusieurs_choix` (non par défaut).
  - Durée : `30m`, `2h`, `1j`, `1j12h`, `1sem`…, de 1 minute à 30 jours.
- On vote avec les boutons : un vote par personne. Recliquer retire le vote, cliquer un autre choix le change. Avec `plusieurs_choix`, on peut cocher plusieurs réponses.
- Les résultats (barres et %) se mettent à jour **en direct**. À la fin, les boutons sont désactivés, le gagnant (ou l'égalité) est mis en vert et annoncé dans le salon.
- `/sondage terminer message_id:…` termine un sondage tout de suite, et `/sondage liste` montre ceux en cours. Créer ou terminer un sondage demande **Gérer les messages**.
- Les sondages en cours sont enregistrés dans `data/sondages.json` : ils **reprennent après un redémarrage** ou une mise à jour.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **📊 Sondages**, pour créer un sondage, suivre les résultats en direct, le terminer et voir l'historique.

## Absences du staff (/absence)

Un **tableau de la semaine** (lundi → dimanche) est posté en image dans un salon choisi. Chaque membre du staff est **Présent** chaque jour, sauf s'il a signalé une absence. Le jour actuel est surligné.
- Le tableau prend **les couleurs d'une photo de profil**, celle du propriétaire par défaut, et l'affiche en en-tête.
- Il est mis à jour à chaque absence, chaque jour, et à chaque nouvelle semaine. C'est toujours le même message, modifié.
- **`/absence config salon:#absences role:@Staff [photo:@membre]`** (admin) : le salon, le rôle du staff, et la photo dont le tableau prend les couleurs. Sans rôle, le staff est formé de ceux qui peuvent gérer les messages.
- **`/absence ajouter debut:jeudi fin:samedi raison:Vacances`** (staff) : les dates acceptées sont `lundi`…`dimanche` (le prochain), `aujourd'hui`, `demain`, `24/12` ou `24/12/2026`. Un admin peut ajouter l'absence d'un autre avec `membre`.
- **`/absence retirer [date]`** retire ses absences à venir, ou celle qui couvre cette date. **`/absence voir`** les liste.
- Les absences terminées depuis plus de 60 jours sont effacées. Tout est dans `data/absences.json`, donc sauvegardé.
- Sur le site : onglet ℹ️ Infos → carte **🗓️ Absences du staff**, pour le réglage, l'ajout et le retrait d'absences, avec l'aperçu du tableau.

## Suggestions (/suggestion)

- **`/suggestion config salon:#suggestions [role:@Staff] [auto]`** (admin) choisit le salon. Avec **auto** (activé par défaut), tout message écrit dans le salon devient une suggestion.
- **`/suggestion proposer idee:…`** poste la suggestion avec un fil de discussion en dessous.
- Tout le monde vote **👍 / 👎** avec les boutons (un vote par membre, recliquer le retire).
- Le staff clique **✅ Accepter** ou **❌ Refuser** et peut écrire une réponse. Le staff, c'est le rôle choisi, sinon ceux qui peuvent gérer les messages. L'auteur est prévenu en MP.
- `/suggestion desactiver` arrête les suggestions. Données : `data/suggestions.json`.
- Sur le site : carte **💡 Suggestions** (réglages, liste, accepter ou refuser).

## Annonces programmées (/annonce)

- **`/annonce programmer salon message quand [repeter] [titre] [couleur] [image] [mention|role]`**, à l'heure de Paris.
  - `quand` accepte : `25/12 18:00`, `25/12/2026 18h30`, `18:00`, `demain 9h`, `lundi 20h`, `dans 2h`, `dans 30m`.
  - `repeter` : une seule fois, chaque heure, chaque jour ou chaque semaine. L'heure reste la même aux changements d'heure.
  - Avec un titre, une couleur ou une image, l'annonce est dans un encadré. Une mention demande la permission « Mentionner @everyone ».
- **`/annonce liste`**, **`/annonce supprimer id`**, **`/annonce envoyer id`** (envoie tout de suite).
- Si le bot était éteint au moment prévu, une annonce unique qui a plus de 12 h de retard n'est pas envoyée. Une annonce répétée reprend au prochain créneau. Données : `data/annonces.json`, donc sauvegardées.
- Sur le site : carte **🗓️ Annonces programmées**, avec un calendrier pour la date, la liste des annonces prévues, « Envoyer » et « Supprimer ».

## Réactions automatiques sur les images (/autoreact)

Dans les salons choisis, **chaque message qui contient une image** (fichier, GIF, ou lien vers une image) reçoit directement un ou plusieurs emojis.
- **`/autoreact ajouter salon:#medias emojis:🔥 ❤️ 😂`** : jusqu'à 10 emojis, normaux ou du serveur (animés compris). Refaire la commande remplace les emojis de ce salon.
- **`/autoreact retirer salon:#medias`** et **`/autoreact liste`**.
- Réservé à ceux qui peuvent gérer les messages. Le bot a besoin de la permission « Ajouter des réactions ».
- Les messages des bots sont ignorés. Les données sont dans `data/autoreact.json`, donc sauvegardées.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **🖼️ Réactions sur les images**. Les emojis du serveur s'ajoutent en un clic.

## /say avec des images

`/say` peut envoyer **jusqu'à 3 images** (options `image`, `image2`, `image3`), avec ou sans texte : le message est devenu facultatif. Seuls les fichiers png, jpg, gif ou webp sont acceptés. Le bot a besoin de la permission « Joindre des fichiers » dans le salon.
Sur le site (onglet ⌨️ Commandes), les options d'image sont des boutons pour choisir un fichier (8 Mo maximum chacun). Plus largement, toutes les commandes qui prennent un fichier peuvent maintenant être lancées depuis le site.

## Bienvenue vocale (/bienvenuevocal)

Quand quelqu'un **rejoint un salon vocal**, le bot le rejoint, joue le message de bienvenue enregistré (`assets/bienvenue-vocal.ogg`, le son d'origine sans modification), puis repart.
- **Activée par défaut.** `/bienvenuevocal activer` ou `desactiver`.
- **`/bienvenuevocal delai minutes:5`** : un même membre ne l'entend pas plus d'une fois toutes les 5 minutes, pour éviter le spam en cas de déconnexion et reconnexion. Mets 0 pour le jouer à chaque fois.
- **`/bienvenuevocal ignorer salon:#vocal`** : rien n'est joué dans ce salon. Refais la commande pour l'enlever. Le salon AFK et les salons de conférence sont toujours ignorés.
- **`/bienvenuevocal tester [salon]`** : joue le message tout de suite.
- S'il y a plusieurs arrivées, le bot les fait une par une. Une personne qui arrive pendant le message ne le fait pas rejouer pour les autres.
- Le bot a besoin des permissions **Se connecter** et **Parler** dans les salons vocaux.
- Pour changer le message, remplace `assets/bienvenue-vocal.ogg` par un autre fichier en Opus, par exemple : `ffmpeg -i message.mp3 -ac 2 -ar 48000 -c:a libopus assets/bienvenue-vocal.ogg`.
- Ça utilise `@discordjs/voice`, installé par `npm install` (déjà dans `package.json`).
- Sur le site : onglet 🎉 Giveaways & tickets → carte **🔊 Bienvenue vocale**, pour l'activation, le délai, les salons ignorés et un bouton « Jouer maintenant ».

## Compteur infini (/compteur)

Dans un salon, les membres comptent **1, 2, 3…** sans fin.
- Un message qui **n'est pas un nombre** (texte, image, sticker) est **supprimé**.
- Un **mauvais nombre** est **supprimé**. Le bot écrit « ❌ @membre, tu t'es trompé ! Le prochain nombre est **N** », puis efface ce message après 5 secondes. Le compte **ne repart pas à zéro** tout seul.
- Par défaut, on ne peut pas compter **deux fois de suite**. Cette règle se règle.
- Chaque **bon nombre** reçoit la réaction ✅.
- 🎉 en réaction tous les 100, et une annonce tous les 1 000.
- Si quelqu'un supprime ou modifie le dernier bon nombre, le bot le réécrit pour que tout le monde suive.
- Commandes :
  - **`/compteur salon [salon] [deux_fois_de_suite]`** active le compteur et poste les règles (staff) ;
  - `/compteur desactiver` et `/compteur definir nombre` (staff) ;
  - `/compteur statut` et `/compteur classement`.
  - **`/resetinfini [classement]`** remet le compteur à **0** : on recommence à 1, et le bot l'annonce dans le salon. Le record est gardé. Avec `classement:oui`, le classement repart aussi de zéro (Gérer le serveur).
- Le bot a besoin de **Gérer les messages** dans le salon. L'anti-spam ignore ce salon.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **🔢 Compteur infini** : dernier nombre, prochain, record, salon, marche/arrêt, « deux fois de suite », changer le nombre, « 🔄 Remettre à 0 », et classement avec le nombre d'erreurs.

## Are we legit? (/arewelegit)

- **`/arewelegit [salon] [texte]`** (permission Gérer le serveur) poste la carte « **Are we legit?** » : ta **bannière** en grand, un trait, puis le titre avec « ✅ = Yes » et « ❌ = No (ban without proof) », et ta **photo** à droite. Le bot met les réactions **✅** et **❌** en dessous.
- **✅** : simple vote. Le nombre de ✅ s'affiche directement sous le message.
- **❌** : la réaction est **retirée tout de suite** et un **ticket** s'ouvre avec la personne et le staff. Le staff, c'est le rôle staff des tickets (`/ticket config staff:@Staff`), qui est mentionné dans le ticket, plus le propriétaire et `LEGIT_OWNERS`. Motif : « On scam ? Pas de preuve = ban ». Un seul ticket par personne et par message.
- Le bot a besoin des permissions « Ajouter des réactions » et **« Gérer les messages »** (pour retirer les ❌).
- L'option `texte` remplace les deux lignes sous le titre (`\n` pour un retour à la ligne).
- Les anciens messages à boutons continuent de marcher.
- Pour changer les images, remplace `extensions/images/legit-banniere.jpg` et `extensions/images/legit-photo.jpg`.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **✅ Are we legit?**, pour poster le message et voir les ✅ et les tickets ❌ de chaque message.

## Le bot répond quand on lui parle

Quand on **mentionne le bot** (@uhq bot), qu'on écrit **« uhq bot »** dans un message ou qu'on **répond à un de ses messages**, il répond.
- **Avec l'IA** si la variable `OPENAI_API_KEY` est remplie sur Render (Environment → Add Environment Variable). Il répond en français, court, et se souvient des 8 derniers échanges du salon (en mémoire seulement).
- **Sans clé**, il répond un simple « Salut 👋, tape /aide ».
- Limites : une question toutes les 5 secondes et 30 par heure par membre. Il ne mentionne jamais @everyone ni @here. Il ne répond pas pendant un bingo ou un quiz.
- `OPENAI_MODEL` change le modèle (gpt-4o-mini par défaut). `IA_DESACTIVEE=1` coupe la fonction.
- **Ne mets jamais la clé dans le code** ni dans un message : uniquement dans les variables d'environnement de Render.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **🤖 Discussion IA**, qui montre si l'IA est active, le modèle, le nombre de réponses, les erreurs et la dernière erreur.

## Images IA (/image)

Avec la même clé `OPENAI_API_KEY`, le bot génère des images sur demande.
- **`/image description:un chat astronaute [format:Carré|Paysage|Portrait]`**. L'image arrive en moins d'une minute.
- Ou en parlant au bot : « **uhq bot dessine** un dragon », « uhq bot **génère une image de** forêt », « uhq bot **fais-moi une image** d'un loup ».
- Le modèle utilisé est **gpt-image-1**. Il demande une organisation vérifiée chez OpenAI : sinon, le bot passe tout seul sur **dall-e-3**.
- Les limites protègent ton crédit (une image coûte quelques centimes) :
  - **3 images par heure et par membre**, réglable avec `IMAGE_PAR_HEURE` ;
  - **30 par jour pour le serveur**, réglable avec `IMAGE_PAR_JOUR` ;
  - le staff (Gérer le serveur) n'a pas de limite.
- Les demandes refusées par le filtre de sécurité d'OpenAI reçoivent un message clair.
- Sur le site : onglet 🎉 Giveaways & tickets → carte **🎨 Images IA**, pour décrire une image, choisir le salon et le format, puis la générer et la poster. Un aperçu s'affiche.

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

Sur Render gratuit, le disque est effacé à chaque redémarrage ou mise à jour. Sans protection, la config des serveurs, les niveaux, l'économie, les avertissements et l'historique seraient perdus.

**C'est automatique : sauvegarde dans un salon Discord privé.**

Au premier démarrage, le bot crée le salon privé `#sauvegarde-bot`. Seuls le bot et les administrateurs le voient. Ne le supprime pas.

Le bot y envoie le contenu de `data/` dans un fichier compressé :
- toutes les 10 minutes, si quelque chose a changé (la fréquence se règle sur le site) ;
- juste avant chaque arrêt (redémarrage, mise à jour Render…).

Au démarrage, si le disque est vide, le bot récupère tout seul la dernière sauvegarde **avant** de charger ses modules.

Pendant une mise à jour Render, le nouveau bot démarre avant que l'ancien s'arrête. Quand l'ancien envoie sa dernière sauvegarde, le nouveau redémarre une fois pour la récupérer. Rien n'est perdu.

Les 10 dernières sauvegardes sont gardées dans le salon (réglable de 3 à 25).

Depuis la page 💾 Sauvegarde du site, tu peux :
- voir les sauvegardes du salon ;
- en envoyer une tout de suite ;
- revenir à l'une d'elles (le bot redémarre).

Sur Discord :
- `/sauvegarde maintenant` envoie une sauvegarde tout de suite ;
- `/sauvegarde statut` montre la dernière sauvegarde et les réglages ;
- `/sauvegarde restaurer` revient à la dernière sauvegarde du salon.

Le salon est retrouvé grâce au repère `[sauvegarde-bot]` dans son sujet, donc tu peux le renommer. Pour imposer un autre salon, mets son ID dans la variable `SAUVEGARDE_SALON_ID`. Pour tout couper, mets `SAUVEGARDE_DISCORD=0`.

Le mot de passe du panneau et les connexions au site ne sont jamais envoyés.

⚠️ Les sauvegardes contiennent tout, y compris les messages privés échangés depuis le site : garde ce salon privé.

Tu peux aussi télécharger une sauvegarde en fichier depuis la page 💾. Quand tu restaures un fichier, il est aussi envoyé dans le salon, donc il tient même si Render efface le disque.

## Latence (/ping)

`/ping` et la carte **⚡ Latence** du tableau de bord montrent ce qui ralentit le bot. Le bot mesure toutes les minutes et garde les 6 dernières heures :
- **Connexion à Discord** : le ping de la connexion en temps réel ;
- **Réponse de l'API** : le temps d'une requête aller-retour vers Discord ;
- **Réception des commandes** : le délai entre ton clic et le moment où le bot reçoit la commande ;
- **Processeur** : la part utilisée de ce que l'hébergeur autorise, et le retard du programme quand il est trop occupé.

Des conseils s'affichent quand c'est lent. Les deux causes principales :
1. **La région Render.** Les serveurs de Discord sont dans l'est des États-Unis. Un service en Europe (Frankfurt) ajoute environ 90 ms à chaque action du bot.
   - Sur Render, la région ne se change pas : crée un **nouveau Web Service** en région **Virginia (US East)**, avec le même dépôt, la même branche, la même commande et les mêmes variables d'environnement.
   - Une fois le nouveau en ligne, supprime l'ancien. Les données reviennent toutes seules grâce à la sauvegarde dans Discord.
   - Le site sera un peu plus lent à charger depuis la France, mais le bot répondra plus vite.
2. **Le processeur du plan gratuit.** Il est limité à 0,1 processeur. La formule Starter donne 0,5 processeur et supprime la mise en veille.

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

### Protection contre les remises à zéro
- Si les données du bot deviennent **bien plus petites** que la dernière sauvegarde (moins de la moitié), par exemple parce que la récupération a échoué au démarrage, la sauvegarde automatique **est bloquée**, pour ne pas écraser la bonne. Un message « Sauvegarde automatique bloquée » apparaît dans les logs.
  - Si c'est voulu (tu as remis des données à zéro) : **/sauvegarde maintenant** force l'envoi.
  - Sinon : **/sauvegarde restaurer** remet la bonne sauvegarde.
- Au démarrage, le bot prend la sauvegarde la plus récente, **sauf** si elle est bien plus petite que les autres : il prend alors la dernière sauvegarde complète.

## Mute temporaire (/tempmute)

`/tempmute membre:@x duree:3j raison:…` rend un membre muet pour une durée. Exemples de durée : `30m`, `2h`, `1h30`, `3j`, `2sem`, `1mois`, `1an` (1 an au maximum).

Le bot utilise l'exclusion temporaire de Discord : le membre ne peut plus écrire, parler en vocal ni réagir.
- **Plus de 28 jours** : Discord limite une exclusion à 28 jours, alors le bot la renouvelle tout seul jusqu'à la fin.
- **Départ et retour** : si le membre quitte le serveur et revient pendant son mute, il est de nouveau muet.
- **À la fin** : le membre reçoit un MP, et c'est noté dans les logs des sanctions.

`/tempmutes` liste les mutes en cours. `/unmute`, ou « Retirer l'exclusion » sur Discord, lève le mute.

Sur le site, l'onglet **Modération** a une carte « ⏳ Mutes temporaires » pour rendre muet, voir les mutes en cours et les lever.

Les administrateurs et le propriétaire du serveur ne peuvent pas être rendus muets : Discord ne le permet pas.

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
panel/latence.js         mesure de la latence (carte du tableau de bord, /ping)
panel/sauvegarde-discord.js  envoi et récupération des sauvegardes dans le salon Discord privé
panel/restaurer-depuis-discord.js  récupère la dernière sauvegarde au démarrage (disque effacé)
panel/dms.js             messages privés : envoi, réception et conversations
panel/public/            la page web (HTML, CSS, JavaScript)
extensions/              fonctions ajoutées au bot (/classementvocal, .drop, /hide, règlement, hiérarchie, avis des tickets, rôle soutien, rôle des giveaways, /renew, /lockauto, rôles automatiques, /tempmute, sauvegarde dans Discord, /ping, /bingo, /quiz, /arewelegit, /votefame, /image, /compteur, réponses aux mentions), chargées au démarrage
outils/ajouter-panel.js  branche le panneau et les extensions sur une nouvelle version de index.js
.env.example             modèle du fichier .env
```
