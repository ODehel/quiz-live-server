# [V2, NE PAS IMPLÉMENTER ACTUELLEMENT] Architecture réseau de Buzz'O'Live

> ## ⛔ Ceci n'est PAS la version à implémenter actuellement
>
> Ce document décrit une **évolution future**, la v2. **Aucune session ne doit coder, configurer ou acheter quoi que ce soit à partir de ce texte**, ni aligner une US dessus, sans une demande explicite d'Olivier qui lance la v2.
>
> **La version en vigueur est la v1** : le hub tourne sur le PC de l'emprunteur, les buzzers rejoignent le Wi-Fi de sa maison. Elle est décrite par [US-023](../../specs/US-023-buzzer-discovery.md), [US-024](../../specs/US-024-https-serving.md), la [notice Windows](../../INSTALLATION-WINDOWS.md), US-FW-023 à US-FW-025 (firmware) et US-ANG-012, US-ANG-013 (Angular). En cas de contradiction, **ces textes gagnent**.

- **Statut** : cadrée le 2026-12-27 avec Olivier (décision #291), non planifiée. Aucune US v2 n'existe.
- **État de référence** : hub `263a73c`, et `main` du firmware et d'Angular au 2026-12-27.

## 1. But

En v1, chaque nouvelle maison oblige à refaire les réglages : Wi-Fi à saisir, buzzers à appairer un par un, pare-feu Windows à ouvrir, hub à installer sur le PC.

En v2, le kit apporte **son propre réseau et son propre hub**. La personne qui l'emprunte branche un boîtier, allume les buzzers, ouvre une page web et joue. **Sans rien installer, sur un réseau fermé, sans lien avec Internet ni avec la maison.**

## 2. Vue d'ensemble

```mermaid
flowchart LR
  subgraph kit["V2, NE PAS IMPLÉMENTER : le kit"]
    subgraph pi["Raspberry Pi"]
      ap["Point d'accès Wi-Fi<br/>2,4 GHz, 192.168.50.1"]
      hub["Hub Node.js<br/>API, WebSocket, médias<br/>et application Angular"]
      db[("SQLite, médias,<br/>certificat")]
    end
    spk["Enceinte<br/>musique des questions"]
    led["Couronne de LED<br/>en option"]
    b["Buzzers (1 à 10)"]
    m1["Écran du maître du jeu<br/>sur le Wi-Fi du kit"]
  end
  b -->|"UDP 47000, puis HTTPS et WSS 443"| ap
  m1 -->|"HTTPS et WSS 443"| ap
  ap --- hub
  hub --- db
  hub -->|"USB"| spk
  hub -.-> led
```

| Élément | v1 (en vigueur) | v2 (future) |
|---|---|---|
| Machine du hub | PC de l'emprunteur | Raspberry Pi du kit |
| Wi-Fi des buzzers | celui de la maison | celui du kit, toujours le même |
| Application Angular | `ng serve` sur le PC | build de production, servi par le hub |
| Adresse à ouvrir | `http://localhost:4200` | `https://buzzolive.local` |
| Appairage Bluetooth | à chaque changement de Wi-Fi | une fois par buzzer, par Olivier |
| Musique d'une question | téléchargée et jouée par chaque buzzer | jouée une fois, par l'enceinte du Pi |
| Jingles et sons système | joués par les buzzers | inchangé |
| Attribution des buzzers aux joueurs | ordre d'allumage, un par un | tous allumés ensemble, chacun appuie à l'appel de son nom |
| Hub perdu en pleine partie | « Hors jeu » après 3 échecs (environ 15 s) | le buzzer réessaie sans fin |
| Blind test (rapidité) | musique avant la question | musique pendant la question, coupée au buzz |
| Préparation des quiz | sur le PC du hub | sur le PC d'Olivier, puis envoi dans le kit |
| Arrêt | fermer la fenêtre du hub | bouton du boîtier |
| Identité du maître du jeu | mot de passe écrit dans l'application | écran de connexion |
| Pare-feu Windows | à ouvrir | sans objet |
| Internet, box | box nécessaire | aucun lien : réseau fermé |
| PC du maître du jeu | sur le Wi-Fi de la maison | sur le Wi-Fi du kit, sans Internet pendant la partie |

La v2 est un **autre déploiement du même code**. Le hub doit continuer à tourner sur un PC : c'est l'environnement de développement, et un secours si le Pi tombe en panne.

## 3. Choix d'Olivier (2026-12-27)

| # | Choix | Écarté, et pourquoi |
|---|---|---|
| C1 | **Réseau fermé et sécurisé** : le kit n'est relié ni à Internet ni à la box. Le maître du jeu est **toujours sur le Wi-Fi du kit** | Câble vers la box en option, choisi puis abandonné le même jour : le Pi restait relié à Internet. Remplace aussi le refus du 2026-12-19 (décision firmware #239), qui gardait le PC sur le Wi-Fi de la maison |
| C2 | **Le Pi émet le Wi-Fi seul**, après un essai à 12 appareils ; **routeur de voyage en plan B** | Routeur d'emblée : un second appareil à alimenter. Clé USB : résultat dépendant de la puce |
| C3 | **HTTPS avec le certificat actuel du hub** ; l'avertissement du navigateur s'accepte une fois par appareil | Nom de domaine : abonnement, et renouvellement par Internet. Certificat installé sur chaque PC : pénible pour un emprunteur. HTTP : mot de passe en clair |
| C4 | **Bluetooth gardé**, utilisé une fois par buzzer, par Olivier | Appairage par le Pi : un module à écrire. Wi-Fi dans le firmware : contredit la décision firmware #231 |
| C5 | **Écran de connexion** pour le maître du jeu | Connexion automatique : le mot de passe admin serait lisible dans la page par tout le réseau |
| C6 | La **musique d'une question** (blind test) sort d'une **enceinte branchée au Pi** ; les **jingles et sons système restent sur les buzzers** | Écran du maître du jeu : le son dépendrait de l'appareil de l'emprunteur. Les deux au choix : deux lecteurs à écrire et à tester |
| C7 | **Buzzer attribué à l'appel** : le lobby appelle un joueur, le premier buzzer pressé est le sien | Placement par le maître du jeu : il doit savoir quel buzzer est lequel. Ordre d'allumage : les buzzers du kit se connectent tous ensemble, l'ordre n'a plus de sens |
| C8 | Un buzzer qui perd le Pi **réessaie sans fin** ; plus d'écran « Hors jeu » | Limite de 3 minutes, ou 3 échecs comme en v1 : un redémarrage du Pi obligerait à rallumer chaque buzzer |
| C9 | **Blind test** (question de rapidité) : la musique passe **pendant** la question, se coupe au buzz et **reprend où elle s'était arrêtée** après une mauvaise réponse. Le QCM garde la musique avant la question | Musique avant : reconnaître vite ne sert à rien. Réglage par question : deux déroulés à écrire |
| C10 | **Pas de page « spectateurs »** sur la télé | Les écrans des buzzers suffisent |
| C11 | Les quiz se préparent **sur le PC d'Olivier, puis s'envoient dans le kit** | Directement dans le kit : pas de préparation quand il est prêté. Emprunteur limité au jeu : un rôle de plus |
| C12 | Le kit s'éteint par **le bouton du boîtier seulement** | Bouton dans l'application : le hub devrait pouvoir éteindre le Pi. Débrancher : un système à préparer aux coupures |
| C13 | Le boîtier central **pourra** avoir une **couronne de LED** pour des effets visuels | Prise comme une option : la v2 peut sortir sans elle |

Les sections 4 à 7 sont des **propositions de Claude** qui découlent de ces choix. Elles restent à valider au lancement de la v2 ; leur titre le rappelle.

**Gardé de la v1, sans changement** : les étapes du QCM et de la rapidité, les points, la correction décidée par le maître du jeu, le délai de 5 s laissé au buzzeur qui se déconnecte (US-011, US-012), la reprise d'une partie interrompue (US-019).

## 4. Réseau (proposition)

### 4.1 Wi-Fi du kit

| Réglage | Valeur proposée | Raison |
|---|---|---|
| Bande | 2,4 GHz, canal fixe (1, 6 ou 11) | l'ESP32-S3 ne connaît pas le 5 GHz |
| Sécurité | WPA2, mot de passe propre au kit | la configuration du buzzer exige un mot de passe de 8 à 63 octets |
| Nom | `BuzzOLive` | fixe : un changement oblige à réappairer tous les buzzers |
| Pays radio | `FR` | canaux et puissance légaux |
| Adresse du Pi | `192.168.50.1/24`, fixe | s'écarte des plages usuelles des box (`192.168.0.x`, `192.168.1.x`) |
| Adresses des clients | DHCP du Pi | rien à saisir |
| Outil | NetworkManager, mode partagé | fournit point d'accès, DHCP et DNS sans autre logiciel |

Le nom et le mot de passe figurent sur une **étiquette du kit**, avec un QR code Wi-Fi pour les téléphones et tablettes.

### 4.2 Capacité : le risque principal

Il faut **12 places** : 10 buzzers, l'écran du maître et un appareil de secours.

- La puce Wi-Fi du Pi est limitée par son micrologiciel d'origine : 7 clients relevés sur [Pi 4](https://github.com/home-assistant/operating-system/issues/3502) et sur [Pi 3B+](https://dietpi.com/forum/t/wifi-hotspot-number-of-clients-limited/18401).
- Le micrologiciel « minimal » fourni avec le système lève cette limite : **11 appareils constatés** sur le Pi 3B+ (même source), [19 annoncés par RaspAP](https://docs.raspap.com/faq/).
- **Rien n'est prouvé sur le Pi 5** : un fil du [forum officiel](https://forums.raspberrypi.com/viewtopic.php?t=380982) y signale aussi une limite à 8, mais son contenu n'a pas pu être lu.

D'où l'**essai E1** (section 8), avant tout développement. S'il échoue, plan B :

```mermaid
flowchart LR
  subgraph planb["V2, NE PAS IMPLÉMENTER : plan B si l'essai E1 échoue"]
    b["Buzzers et écran du maître"] -->|"Wi-Fi du kit"| r["Routeur de voyage"]
    r ---|"câble, port LAN"| pi["Raspberry Pi, hub"]
  end
```

En plan B, le port WAN du routeur reste vide et son accès à Internet est coupé dans ses réglages : le réseau reste fermé.

### 4.3 Un réseau fermé et sécurisé (C1)

| Règle | Comment |
|---|---|
| Aucun lien avec Internet ni avec la maison | rien sur la prise Ethernet, désactivée en usage normal ; le Pi ne rejoint aucun autre Wi-Fi |
| Aucun relais, même par erreur | le Pi ne transmet aucun paquet d'un réseau à l'autre : un câble branché par un emprunteur ne donne Internet à personne |
| Entrée protégée | WPA2 au minimum, mot de passe long et aléatoire, propre au kit |
| Pare-feu du Pi | tout est refusé, sauf les ports de 4.4, l'attribution des adresses (DHCP) et le nom `buzzolive.local` (DNS et mDNS) |
| Appareils isolés entre eux | un appareil ne joint que le Pi, si la puce le permet : **à vérifier** (essai E7) |
| Échanges chiffrés | HTTPS et WSS, certificat du hub vérifié par chaque buzzer |
| Pilotage protégé | écran de connexion (C5) |

**Limite** : qui connaît le mot de passe du Wi-Fi entre dans le réseau du kit. Les joueurs n'en ont pas besoin, leurs buzzers sont déjà appairés : l'étiquette est pour le maître du jeu seul.

### 4.4 Ports et noms

| Usage | Port | Changement par rapport à la v1 |
|---|---|---|
| API, WebSocket, médias, application | TCP **443** (`PORT=443`) | en v1 : 3000. Le buzzer lit le port dans la réponse UDP : rien à changer dans le firmware |
| Recherche du hub | UDP 47000 | aucun |
| Administration du Pi (SSH, par clé seulement) | TCP 22 | nouveau, réservé à Olivier |

`SERVER_BASE_URL=https://192.168.50.1` est **obligatoire** en v2 : sans elle, le hub annonce l'adresse de la première carte réseau trouvée, qui peut ne pas être celle du Wi-Fi du kit.

## 5. Ce qui se passe quand on joue (proposition)

```mermaid
sequenceDiagram
  title V2, NE PAS IMPLÉMENTER ACTUELLEMENT
  participant E as Emprunteur
  participant P as Pi (Wi-Fi et hub)
  participant B as Buzzer déjà appairé
  E->>P: branche le boîtier
  P->>P: démarre le Wi-Fi, puis le hub
  E->>B: allume tous les buzzers
  B->>P: rejoint le Wi-Fi du kit
  B->>P: UDP « BUZZOLIVE?HUB »
  P-->>B: port 443
  B->>P: HTTPS, vérifie l'empreinte du certificat
  B->>P: jeton, puis WebSocket
  E->>P: rejoint le Wi-Fi du kit, ouvre https://buzzolive.local
  Note over E,P: avertissement du navigateur, accepté une fois
  E->>P: mot de passe du maître du jeu
  P-->>E: application, lobby
  loop pour chaque joueur
    P-->>E: appelle « Charlie »
    B->>P: premier bouton pressé
    P-->>B: « Tu es Charlie »
  end
  E->>P: démarre la partie
```

La connexion du buzzer est **celle de la v1**, sans changement (sa partie HTTPS, US-FW-025, est dans la PR firmware #335, pas encore fusionnée au 2026-12-27).

**Côté Olivier, une fois par buzzer** : écran « Buzzers > Ajouter » dans Chrome ou Edge, avec le Wi-Fi du kit et, pour un buzzer neuf, son compte. L'empreinte du certificat est transmise par le même écran.

### Lobby : un buzzer par joueur (C7)

En v1, le N-ième buzzer connecté va au N-ième participant (US-010 CA-65) et le lobby demande de les allumer un par un (US-ANG-007 CA-31).

- En v2, le lobby appelle les joueurs dans l'ordre de la partie. Le premier appui sur le **bouton rouge** d'un buzzer encore libre l'attribue ; le buzzer affiche le nom du joueur. L'appel vérifie aussi que chaque bouton marche.
- Le maître du jeu peut recommencer un appel ou passer un joueur.
- Un buzzer qui se reconnecte garde son joueur.

### Pi perdu en pleine partie (C8)

Le buzzer garde l'écran « Connexion perdue » et réessaie toutes les 5 s. Quand le Pi revient, le hub lui rend sa place et son score (US-019) et la question interrompue est rejouée. Un buzzer éteint ou absent ne bloque pas la partie : seuls les buzzers connectés sont attendus (US-011 CA-17). « Connexion refusée » (compte rejeté) reste définitif.

### Musique d'une question

En v1, « Jouer le son » envoie à chaque buzzer l'adresse du fichier (`question_media`, US-016 CA-42) ; chacun le télécharge et le joue. En v2, **le hub joue le fichier sur l'enceinte du Pi**, et les buzzers affichent « Écoute bien ! » **sans rien télécharger ni jouer**.

- **Plus d'écho** : rien ne synchronise aujourd'hui les haut-parleurs des buzzers entre eux.
- **Wi-Fi soulagé** : un morceau stéréo à 44,1 kHz occupe environ 173 Ko/s par buzzer (mesuré sur l'Advance le 2026-12-24), soit environ 1,7 Mo/s à dix. En v2, ce trafic disparaît, ce qui réduit le risque de 4.2.
- **Pas de prise casque sur le Pi 5** ([fiche produit](https://www.raspberrypi.com/products/raspberry-pi-5/)) : il faut une enceinte USB, ou un adaptateur audio USB devant une enceinte ordinaire. Le Bluetooth est à éviter : un appairage de plus et un retard sur le son.
- **Hub sans enceinte** (PC de développement ou de secours) : les buzzers jouent la musique avant la question, comme en v1. Le choix est un réglage du hub, et le message envoyé au buzzer lui dit s'il doit jouer.

**Quand la musique passe (C9)**

| Moment | QCM | Rapidité (blind test) |
|---|---|---|
| Avant le titre | le maître du jeu la lance, comme en v1 | rien |
| Question ouverte | silence | la musique part avec le chrono |
| Buzz | sans objet | musique et chrono suspendus |
| Mauvaise réponse | sans objet | musique et chrono reprennent où ils en étaient |
| Bonne réponse, temps écoulé, plus de joueur | sans objet | la musique s'arrête |

### Couronne de LED, en option (C13)

Elle accompagne des moments que le hub connaît déjà : aucun nouveau message pour les buzzers ni pour Angular.

| Moment | Effet proposé |
|---|---|
| Attente, lobby | respiration lente ; à l'appel, la couleur du joueur qui vient d'appuyer |
| Question ouverte | la couronne se vide avec le chrono |
| Musique du blind test | animation douce, **non liée au rythme** du morceau |
| Buzz | toute la couronne prend la couleur du buzzeur, celle de l'application |
| Bonne ou mauvaise réponse (rapidité) | vert ou rouge, bref |
| Fin de partie | couleur du gagnant |

- **Ne rien révéler** : pendant un QCM, la couronne ne montre ni les votes ni la bonne réponse avant la correction.
- **Jamais seule à dire une information**, à cause du daltonisme : l'écran ou le son la donne aussi.
- **Pas de clignotement rapide** (3 éclats par seconde au plus), à cause de l'épilepsie photosensible.
- **Pilotage** : la bibliothèque officielle [PIOLib](https://www.raspberrypi.com/news/piolib-a-userspace-library-for-pio-control/) pilote des LED WS2812 depuis un Pi 5. Le hub est en Node.js : il faudrait un petit programme à part. Plan B : un petit ESP32 relié en USB, un terrain déjà connu du projet.

### Préparer les quiz (C11)

- Olivier prépare ses quiz sur son PC, avec un hub local, comme aujourd'hui.
- Il **exporte** les quiz choisis dans un fichier (questions, thèmes, images et sons), puis l'**importe** depuis l'application du kit. Le PC et le kit n'ont pas besoin d'être reliés au moment de l'export.
- L'emprunteur a le compte du maître du jeu : il voit et peut modifier les quiz **présents dans le kit**. Les originaux restent sur le PC.
- **Piège** : si le PC rejoint le Wi-Fi du kit avec son hub allumé, deux hubs répondent à la recherche UDP des buzzers. Il faut arrêter celui du PC, ou lui donner un autre port de recherche.

**Points d'attention pour l'emprunteur**

- Le Wi-Fi du kit n'a **jamais** Internet : le PC non plus pendant la partie. Un PC ou un téléphone peut le signaler, ou **revenir de lui-même à un autre Wi-Fi connu**. À dire dans la notice.
- Un seul maître du jeu à la fois : une seconde connexion ferme la première (code `4004`, US-009 CA-17), comme en v1.

## 6. Le Raspberry Pi (proposition)

- **Modèle proposé** : Raspberry Pi 5, 1 Go. Il a un bouton d'arrêt et une horloge, utiles ici. La mémoire suffit a priori pour un système sans bureau, Node.js et SQLite, **à mesurer** (essai E3).
- **Démarrage** : le hub est un service du système, lancé après le réseau et relancé s'il tombe. Une partie interrompue reprend déjà (US-019).
- **Port 443** : le service reçoit le seul droit d'ouvrir ce port. Le hub ne tourne pas en administrateur.
- **Arrêt** (C12) : le bouton du Pi 5 doit rester accessible dans le boîtier du kit, et l'étiquette dit comment s'en servir. Un appui bref arrête proprement le système ([documentation](https://github.com/raspberrypi/documentation/blob/master/documentation/asciidoc/computers/raspberry-pi/power-button.adoc)). Débrancher sans arrêter peut abîmer la carte microSD : d'où la sauvegarde ci-dessous.
- **Heure** : sans Internet, l'heure vient de l'horloge du Pi, qui ne survit au débranchement qu'avec sa **pile** ([documentation](https://github.com/raspberrypi/documentation/blob/master/documentation/asciidoc/computers/raspberry-pi/rtc.adoc)). **La pile est donc obligatoire** : sur un réseau fermé, rien d'autre ne remet le Pi à l'heure. Elle se règle pendant la maintenance.
- **À sauvegarder ensemble** : `quiz.db`, `uploads/`, `tls/` et `.env`. Perdre `tls/` oblige à réappairer tous les buzzers.
- **Installation et mise à jour** : par Olivier, chez lui, en mode maintenance. Le **Wi-Fi du kit est coupé** le temps que le Pi soit relié à Internet par câble : les deux ne sont jamais actifs ensemble. Jamais automatique : un kit prêté ne doit pas changer seul.

### Pourquoi le Pi 5, et quand changer d'avis

| Besoin de la v2 | Pi 5, 1 Go | Pi 4, 1 Go | Pi 3B+ | Mini PC N100 |
|---|---|---|---|---|
| Arrêt par le boîtier (C12) | bouton intégré, et [contacts J2](https://github.com/raspberrypi/documentation/blob/master/documentation/asciidoc/computers/raspberry-pi/power-button.adoc) pour un bouton déporté | bouton à câbler et à configurer | comme le Pi 4 | bouton intégré |
| Heure sans Internet (C1) | horloge intégrée, pile à ajouter | module d'horloge à ajouter | comme le Pi 4 | horloge intégrée |
| 12 appareils Wi-Fi (C2) | non prouvé | non prouvé | 11 constatés | non étudié |
| Enceinte (C6) | adaptateur USB | prise casque | prise casque | selon le modèle |
| Prix de la machine seule | 51 à 80 €, souvent épuisé | [40](https://www.berrybase.at/en/raspberry-pi-4-computer-model-b-1gb-ram/) à [55 €](https://www.ldlc.pro/fiche/PB00273911.html), épuisé aussi | [55 €](https://www.audiophonics.fr/fr/raspberry-pi-et-autres-sbc/raspberry-pi-3-modele-b-1gb-hdmi-ethernet-4xusb-14ghz-p-12641.html), derniers articles | [à partir de 329 €](https://datacenterdisk.com/fr/black-friday/n100-mini-pc-deals) |

- **Pi 5 retenu** : bouton et horloge sont intégrés, donc moins de pièces et de réglages dans un kit prêté. Sa puissance n'est pas la raison, le hub n'en a pas besoin.
- **Pi 4 en second choix** : à prendre s'il est disponible et nettement moins cher, ou déjà possédé. Le reste du document ne change pas, hors bouton, horloge, son et pilotage des LED.
- **Le Wi-Fi ne départage pas** le Pi 4 et le Pi 5 : c'est le risque commun, que l'essai E1 tranche. En plan B, le routeur sert avec l'un comme avec l'autre.

### Budget, prix TTC relevés le 2026-12-27

| Pièce | Prix | Source |
|---|---|---|
| Raspberry Pi 5, 1 Go | 51 à 80 € | [relevé Kubii](https://worldissmall.fr/2026/12/06/le-raspberry-pi-5-est-passe-de-147-e-a-480-e-en-moins-de-deux-ans-voici-pourquoi/), [Reichelt](https://www.reichelt.com/fr/fr/shop/produit/raspberry_pi_5_b_4x_2_4_ghz_1_gb_ram_wlan_bt-419716) et [LDLC Pro](https://www.ldlc.pro/fiche/PB00718329.html) (tous deux épuisés) |
| Alimentation 27 W et boîtier ventilé | 13 € et 11 € | [Kubii](https://www.kubii.com/fr/alimentations/4107-1890-alimentation-raspberry-pi-27w-usb-c-3272496315761.html) |
| Carte microSD et pile d'horloge | environ 20 € | **estimation, non relevée** |
| Enceinte USB, ou adaptateur et enceinte | environ 15 à 30 € | **estimation, non relevée** |
| **Total des prix relevés** | **environ 75 à 105 €** | hors port |
| **Avec les estimations** | **environ 110 à 155 €** | ordre de grandeur, pas un budget |
| En option : couronne de 24 LED WS2812 | environ 16 € | [Arduino Store](https://store.arduino.cc/en-cz/products/ring-with-24-rgb-ws2812-leds-and-integrated-driver), stock non vérifié. Câblage et adaptation 3,3 V vers 5 V en plus, non chiffrés |
| Plan B : routeur [GL.iNet Mango](https://store-eu.gl-inet.com/fr/products/mango-mini-router-stock-for-eu-region-only) | environ 25 € de plus | 20,18 € HT ; capacité à vérifier |

Le prix des Pi a beaucoup bougé en 2026 : **à relever de nouveau avant d'acheter**.

## 7. Ce que la v2 demanderait à chaque dépôt (proposition)

Liste d'impacts, **pas une liste de tâches**. Rien ici n'est à faire tant que la v2 n'est pas lancée.

| Dépôt | Impact |
|---|---|
| Hub | Servir les fichiers du build Angular, sur le même port et la même origine que l'API ; une adresse interne de l'application (`/pilot/play`) rend la page d'accueil, sans changer les `404` de l'API |
| Hub | Décider si ces fichiers comptent dans la limite de 100 requêtes par minute : le chargement d'une page en consomme plusieurs |
| Hub | Jouer la musique d'une question sur l'enceinte (lancer, arrêter, volume), derrière une interface : le hub reste utilisable sans enceinte |
| Hub | Étendre `question_media` pour dire au buzzer s'il joue le son ; revoit US-016 et `docs/protocol/messages.json` |
| Hub | Attribuer un buzzer à l'appel d'un joueur, avant le démarrage ; revoit US-010 CA-65 et `messages.json` |
| Hub | Musique liée au chrono d'une question de rapidité (suspendre, reprendre, arrêter) ; revoit US-012 et US-016 |
| Hub | Exporter et importer des quiz avec leurs médias |
| Hub | En option : effets de la couronne, derrière une interface comme l'enceinte ; le hub marche sans elle |
| Hub | Installation sur le Pi : service, Wi-Fi, pare-feu, mode maintenance, sauvegarde, notice |
| Angular | Écran de connexion à la place des identifiants de `environment.ts` ; revoit l'exclusion « Écran de connexion utilisateur » de US-ANG-001 |
| Angular | Adresse du WebSocket et adresse affichée déduites de la page ouverte, et non plus écrites au build (`set-by-ci.invalid` aujourd'hui) |
| Angular | Arrêter la musique et régler son volume depuis le pilotage ; plus de « Jouer le son » avant une question de rapidité ; recopie de `messages.json` |
| Angular | Lobby : appel des joueurs à la place de la consigne d'allumage ; revoit US-ANG-007 (CA-9, CA-31, CA-32) |
| Angular | Écrans d'export et d'import de quiz |
| Firmware | Afficher « Écoute bien ! » sans jouer quand le hub le demande (US-FW-020, US-FW-021) ; recopie de `messages.json`. Rien à changer pour le réseau |
| Firmware | Lobby : envoyer l'appui du bouton rouge pendant l'appel et afficher le nom du joueur |
| Firmware | Reconnexion sans fin, écran « Hors jeu » retiré ; revoit US-FW-006 (CA-3 à CA-10), US-FW-015 (CA-8, CA-12) et la règle des 3 échecs de `VISION.md` |

**Principe à revoir** : `VISION.md` dit l'application indépendante du serveur. Elle le reste (API et WebSocket seulement), mais le hub en devient aussi l'hébergeur. Un serveur web séparé devant le hub est déconseillé : la limite par adresse IP verrait alors tous les clients comme un seul.

## 8. Essais à faire avant de lancer la v2

| # | Question | Réussi si | Sinon |
|---|---|---|---|
| E1 | Le Pi tient-il 12 appareils Wi-Fi ? | 12 appareils connectés 30 minutes, buzzers compris, sans déconnexion | Plan B, routeur (4.2) |
| E2 | Le Bluetooth de Chrome marche-t-il sur `https://buzzolive.local`, avertissement accepté ? | Un buzzer est appairé depuis cette page | Olivier appaire depuis `ng serve` sur son PC, relié au hub du Pi |
| E3 | Le hub tourne-t-il sur le Pi ? | Installation (dont `better-sqlite3` pour ARM), partie complète, mémoire libre suffisante | Pi 5 de 2 Go, ou module compilé sur place |
| E4 | Le WebSocket passe-t-il après l'avertissement accepté ? | Pilotage complet sur Chrome et Edge ; Safari et tablettes à constater | Limiter les navigateurs dans la notice |
| E5 | La musique du Pi est-elle bonne pendant une partie ? | Un morceau d'une minute, sans coupure ni bruit, 10 buzzers connectés ; assez fort pour la pièce ; coupure au buzz ressentie comme immédiate | Autre enceinte ou adaptateur ; en dernier recours, l'écran du maître du jeu |
| E6 | La partie survit-elle à un redémarrage du Pi ? | Pi redémarré pendant une question : les 10 buzzers reviennent seuls, avec leur score | Corriger la reconnexion avant de prêter un kit |
| E7 | Le réseau est-il vraiment fermé ? | Depuis un PC du Wi-Fi du kit : pas d'Internet, même câble branché ; seuls les ports de 4.4 répondent ; un autre appareil du kit est injoignable | Corriger avant de prêter ; si seul l'isolement entre appareils échoue, l'écrire comme limite |
| E8 | En option : la couronne est-elle utilisable ? | Effets fluides pendant que la musique joue ; courant de l'ensemble supporté par l'alimentation, luminosité limitée | Plan B avec un ESP32, ou v2 sans couronne : cet essai ne bloque pas la v2 |

Pour E2, le code de Chromium exige un « contexte sécurisé » pour le Bluetooth ; aucun contrôle du certificat n'a été vu dans les deux fichiers lus. **C'est un indice, pas une preuve.**

## 9. Passage de la v1 à la v2, le jour venu

1. Essais E1 à E7. Un échec sans solution de repli arrête la v2.
2. Hub et Angular : les impacts de la section 7, une US et une PR à la fois. Le déploiement sur PC marche toujours.
3. Copier `quiz.db`, `uploads/`, `tls/` et `.env` du PC vers le Pi. L'empreinte reste la même.
4. Appairer chaque buzzer une dernière fois, sur le Wi-Fi du kit.
5. Écrire la notice de l'emprunteur et l'étiquette. **Retirer alors les avertissements de ce document.**

## 10. Points laissés ouverts

À trancher au lancement de la v2, avant d'écrire une US :

- **Blind test** : que faire si le morceau est plus court que le chrono (silence ou boucle) ?
- **Appel dans le lobby** : que faire d'un joueur sans buzzer, ou d'un buzzer allumé après le démarrage ?
- **Import d'un quiz déjà présent** dans le kit : remplacer ou garder les deux ?
- Durée de la session du maître du jeu, et mémorisation ou non de son mot de passe.
- Boîtier : intégrer le Pi au rangement du kit, bouton accessible, sans enfermer l'antenne dans du métal ; place pour l'enceinte et, si elle est retenue, pour la couronne de LED derrière un diffuseur.
- Plusieurs kits dans la même pièce : même nom de Wi-Fi, non traité.

> ⛔ **Rappel : ce document décrit la v2. Ce n'est pas la version à implémenter actuellement.**
