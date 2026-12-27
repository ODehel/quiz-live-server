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

En v2, le kit apporte **son propre réseau et son propre hub**. La personne qui l'emprunte branche un boîtier, allume les buzzers, ouvre une page web et joue. **Sans Internet, sans box et sans rien installer.**

## 2. Vue d'ensemble

```mermaid
flowchart LR
  subgraph kit["V2, NE PAS IMPLÉMENTER : le kit"]
    subgraph pi["Raspberry Pi"]
      ap["Point d'accès Wi-Fi<br/>2,4 GHz, 192.168.50.1"]
      hub["Hub Node.js<br/>API, WebSocket, médias<br/>et application Angular"]
      db[("SQLite, médias,<br/>certificat")]
      eth["Prise Ethernet"]
    end
    spk["Enceinte<br/>musique des questions"]
    b["Buzzers (1 à 10)"]
    m1["Écran du maître du jeu<br/>sur le Wi-Fi du kit"]
  end
  box["Box de la maison"]
  m2["PC du maître du jeu<br/>sur le Wi-Fi de la maison"]
  b -->|"UDP 47000, puis HTTPS et WSS 443"| ap
  m1 -->|"HTTPS et WSS 443"| ap
  ap --- hub
  hub --- db
  hub --- eth
  hub -->|"USB"| spk
  eth -.->|"câble, en option"| box
  m2 -.->|"HTTPS et WSS 443"| box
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
| Identité du maître du jeu | mot de passe écrit dans l'application | écran de connexion |
| Pare-feu Windows | à ouvrir | sans objet |
| Internet, box | box nécessaire | aucun des deux |

La v2 est un **autre déploiement du même code**. Le hub doit continuer à tourner sur un PC : c'est l'environnement de développement, et un secours si le Pi tombe en panne.

## 3. Choix d'Olivier (2026-12-27)

| # | Choix | Écarté, et pourquoi |
|---|---|---|
| C1 | Le maître du jeu est sur le **Wi-Fi du kit** ; un **câble vers la box, en option**, lui permet de rester sur le Wi-Fi de la maison | Wi-Fi du kit seul : contredit le refus du 2026-12-19 (décision firmware #239). Wi-Fi de la maison seul : pas de partie sans box |
| C2 | **Le Pi émet le Wi-Fi seul**, après un essai à 12 appareils ; **routeur de voyage en plan B** | Routeur d'emblée : un second appareil à alimenter. Clé USB : résultat dépendant de la puce |
| C3 | **HTTPS avec le certificat actuel du hub** ; l'avertissement du navigateur s'accepte une fois par appareil | Nom de domaine : abonnement, et renouvellement par Internet. Certificat installé sur chaque PC : pénible pour un emprunteur. HTTP : mot de passe en clair |
| C4 | **Bluetooth gardé**, utilisé une fois par buzzer, par Olivier | Appairage par le Pi : un module à écrire. Wi-Fi dans le firmware : contredit la décision firmware #231 |
| C5 | **Écran de connexion** pour le maître du jeu | Connexion automatique : le mot de passe admin serait lisible dans la page par tout le réseau |
| C6 | La **musique d'une question** (blind test) sort d'une **enceinte branchée au Pi** ; les **jingles et sons système restent sur les buzzers** | Écran du maître du jeu : le son dépendrait de l'appareil de l'emprunteur. Les deux au choix : deux lecteurs à écrire et à tester |

Les sections 4 à 7 sont des **propositions de Claude** qui découlent de ces choix. Elles restent à valider au lancement de la v2.

## 4. Réseau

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
  r -.->|"câble en option, port WAN"| box["Box de la maison"]
```

En plan B, un PC resté sur le Wi-Fi de la maison est du côté WAN du routeur. Il faut alors une **redirection du port 443** vers le Pi, et l'adresse à ouvrir devient celle du routeur sur la box : `buzzolive.local` ne traverse pas le routeur.

### 4.3 Câble vers la box (option)

- Le Pi reçoit de la box une seconde adresse. Le hub écoute déjà sur toutes les interfaces (`0.0.0.0`) : aucun code à changer.
- Le même nom `buzzolive.local` (annonce mDNS) marche des deux côtés. Secours : `https://192.168.50.1` sur le Wi-Fi du kit.
- Les appareils du Wi-Fi du kit obtiennent Internet par la box.
- **Contrepartie de sécurité** : qui a le Wi-Fi du kit peut alors joindre les appareils de la maison, et la maison peut ouvrir la page du hub. L'écran de connexion (C5) protège le pilotage. À décider au lancement : laisser ou bloquer l'accès au réseau de la maison.

### 4.4 Ports et noms

| Usage | Port | Changement par rapport à la v1 |
|---|---|---|
| API, WebSocket, médias, application | TCP **443** (`PORT=443`) | en v1 : 3000. Le buzzer lit le port dans la réponse UDP : rien à changer dans le firmware |
| Recherche du hub | UDP 47000 | aucun |
| Administration du Pi (SSH, par clé seulement) | TCP 22 | nouveau, réservé à Olivier |

`SERVER_BASE_URL=https://192.168.50.1` est **obligatoire** en v2. Sans elle, le hub annonce l'adresse de sa première carte réseau : avec le câble, ce peut être celle de la box, et les buzzers ne recevraient ni images ni jingles.

## 5. Ce qui se passe quand on joue

```mermaid
sequenceDiagram
  title V2, NE PAS IMPLÉMENTER ACTUELLEMENT
  participant E as Emprunteur
  participant P as Pi (Wi-Fi et hub)
  participant B as Buzzer déjà appairé
  E->>P: branche le boîtier
  P->>P: démarre le Wi-Fi, puis le hub
  E->>B: allume
  B->>P: rejoint le Wi-Fi du kit
  B->>P: UDP « BUZZOLIVE?HUB »
  P-->>B: port 443
  B->>P: HTTPS, vérifie l'empreinte du certificat
  B->>P: jeton, puis WebSocket
  E->>P: rejoint le Wi-Fi du kit, ouvre https://buzzolive.local
  Note over E,P: avertissement du navigateur, accepté une fois
  E->>P: mot de passe du maître du jeu
  P-->>E: application, pilotage
```

Le parcours du buzzer est **celui de la v1**, sans changement (sa partie HTTPS, US-FW-025, est dans la PR firmware #335, pas encore fusionnée au 2026-12-27).

**Côté Olivier, une fois par buzzer** : écran « Buzzers > Ajouter » dans Chrome ou Edge, avec le Wi-Fi du kit et, pour un buzzer neuf, son compte. L'empreinte du certificat est transmise par le même écran.

### Musique d'une question

En v1, « Jouer le son » envoie à chaque buzzer l'adresse du fichier (`question_media`, US-016 CA-42) ; chacun le télécharge et le joue. En v2, **le hub joue le fichier sur l'enceinte du Pi**, et les buzzers affichent « Écoute bien ! » **sans rien télécharger ni jouer**.

- **Plus d'écho** : rien ne synchronise aujourd'hui les haut-parleurs des buzzers entre eux.
- **Wi-Fi soulagé** : un morceau stéréo à 44,1 kHz occupe environ 173 Ko/s par buzzer (mesuré sur l'Advance le 2026-12-24), soit environ 1,7 Mo/s à dix. En v2, ce trafic disparaît, ce qui réduit le risque de 4.2.
- **Pas de prise casque sur le Pi 5** ([fiche produit](https://www.raspberrypi.com/products/raspberry-pi-5/)) : il faut une enceinte USB, ou un adaptateur audio USB devant une enceinte ordinaire. Le Bluetooth est à éviter : un appairage de plus et un retard sur le son.
- **Hub sans enceinte** (PC de développement ou de secours) : les buzzers jouent la musique, comme en v1. Le choix est un réglage du hub, et le message envoyé au buzzer lui dit s'il doit jouer.

**Points d'attention pour l'emprunteur**

- Sans câble, le Wi-Fi du kit n'a pas Internet. Un PC ou un téléphone peut le signaler, ou **revenir de lui-même à un autre Wi-Fi connu**. À dire dans la notice.
- Un seul maître du jeu à la fois : une seconde connexion ferme la première (code `4004`, US-009 CA-17), comme en v1.

## 6. Le Raspberry Pi

- **Modèle proposé** : Raspberry Pi 5, 1 Go. Il a un bouton d'arrêt et une horloge, utiles ici. La mémoire suffit a priori pour un système sans bureau, Node.js et SQLite, **à mesurer** (essai E3).
- **Démarrage** : le hub est un service du système, lancé après le réseau et relancé s'il tombe. Une partie interrompue reprend déjà (US-019).
- **Port 443** : le service reçoit le seul droit d'ouvrir ce port. Le hub ne tourne pas en administrateur.
- **Arrêt** : un appui bref sur le bouton arrête proprement le système ([documentation](https://github.com/raspberrypi/documentation/blob/master/documentation/asciidoc/computers/raspberry-pi/power-button.adoc)). Débrancher sans arrêter peut abîmer la carte microSD : d'où la sauvegarde ci-dessous.
- **Heure** : sans Internet, l'heure vient de l'horloge du Pi, qui ne survit au débranchement qu'avec sa **pile** ([documentation](https://github.com/raspberrypi/documentation/blob/master/documentation/asciidoc/computers/raspberry-pi/rtc.adoc)). Sans pile, les dates des parties seraient fausses, et brancher le câble en cours de partie pourrait avancer l'heure et faire expirer les jetons.
- **À sauvegarder ensemble** : `quiz.db`, `uploads/`, `tls/` et `.env`. Perdre `tls/` oblige à réappairer tous les buzzers.
- **Mise à jour** : par Olivier, chez lui, avec le câble. Jamais automatique : un kit prêté ne doit pas changer seul.

### Budget, prix TTC relevés le 2026-12-27

| Pièce | Prix | Source |
|---|---|---|
| Raspberry Pi 5, 1 Go | 51 à 80 € | [relevé Kubii](https://worldissmall.fr/2026/12/06/le-raspberry-pi-5-est-passe-de-147-e-a-480-e-en-moins-de-deux-ans-voici-pourquoi/), [Reichelt](https://www.reichelt.com/fr/fr/shop/produit/raspberry_pi_5_b_4x_2_4_ghz_1_gb_ram_wlan_bt-419716) et [LDLC Pro](https://www.ldlc.pro/fiche/PB00718329.html) (tous deux épuisés) |
| Alimentation 27 W et boîtier ventilé | 13 € et 11 € | [Kubii](https://www.kubii.com/fr/alimentations/4107-1890-alimentation-raspberry-pi-27w-usb-c-3272496315761.html) |
| Carte microSD et pile d'horloge | environ 20 € | **estimation, non relevée** |
| Enceinte USB, ou adaptateur et enceinte | environ 15 à 30 € | **estimation, non relevée** |
| **Total** | **environ 110 à 155 €** | hors port |
| Plan B : routeur [GL.iNet Mango](https://store-eu.gl-inet.com/fr/products/mango-mini-router-stock-for-eu-region-only) | environ 25 € de plus | 20,18 € HT ; capacité à vérifier |

Le prix des Pi a beaucoup bougé en 2026 : **à relever de nouveau avant d'acheter**.

## 7. Ce que la v2 demanderait à chaque dépôt

Liste d'impacts, **pas une liste de tâches**. Rien ici n'est à faire tant que la v2 n'est pas lancée.

| Dépôt | Impact |
|---|---|
| Hub | Servir les fichiers du build Angular, sur le même port et la même origine que l'API ; une adresse interne de l'application (`/pilot/play`) rend la page d'accueil, sans changer les `404` de l'API |
| Hub | Décider si ces fichiers comptent dans la limite de 100 requêtes par minute : le chargement d'une page en consomme plusieurs |
| Hub | Jouer la musique d'une question sur l'enceinte (lancer, arrêter, volume), derrière une interface : le hub reste utilisable sans enceinte |
| Hub | Étendre `question_media` pour dire au buzzer s'il joue le son ; revoit US-016 et `docs/protocol/messages.json` |
| Hub | Installation sur le Pi : service, Wi-Fi, sauvegarde, notice |
| Angular | Écran de connexion à la place des identifiants de `environment.ts` ; revoit l'exclusion « Écran de connexion utilisateur » de US-ANG-001 |
| Angular | Adresse du WebSocket et adresse affichée déduites de la page ouverte, et non plus écrites au build (`set-by-ci.invalid` aujourd'hui) |
| Angular | Arrêter la musique et régler son volume depuis le pilotage ; recopie de `messages.json` |
| Firmware | Afficher « Écoute bien ! » sans jouer quand le hub le demande (US-FW-020, US-FW-021) ; recopie de `messages.json`. Rien à changer pour le réseau |

**Principe à revoir** : `VISION.md` dit l'application indépendante du serveur. Elle le reste (API et WebSocket seulement), mais le hub en devient aussi l'hébergeur. Un serveur web séparé devant le hub est déconseillé : la limite par adresse IP verrait alors tous les clients comme un seul.

## 8. Essais à faire avant de lancer la v2

| # | Question | Réussi si | Sinon |
|---|---|---|---|
| E1 | Le Pi tient-il 12 appareils Wi-Fi ? | 12 appareils connectés 30 minutes, buzzers compris, sans déconnexion | Plan B, routeur (4.2) |
| E2 | Le Bluetooth de Chrome marche-t-il sur `https://buzzolive.local`, avertissement accepté ? | Un buzzer est appairé depuis cette page | Olivier appaire depuis `ng serve` sur son PC, relié au hub du Pi |
| E3 | Le hub tourne-t-il sur le Pi ? | Installation (dont `better-sqlite3` pour ARM), partie complète, mémoire libre suffisante | Pi 5 de 2 Go, ou module compilé sur place |
| E4 | Le WebSocket passe-t-il après l'avertissement accepté ? | Pilotage complet sur Chrome et Edge ; Safari et tablettes à constater | Limiter les navigateurs dans la notice |
| E5 | La musique du Pi est-elle bonne pendant une partie ? | Un morceau d'une minute, sans coupure ni bruit, 10 buzzers connectés ; assez fort pour la pièce | Autre enceinte ou adaptateur ; en dernier recours, l'écran du maître du jeu |

Pour E2, le code de Chromium exige un « contexte sécurisé » pour le Bluetooth ; aucun contrôle du certificat n'a été vu dans les deux fichiers lus. **C'est un indice, pas une preuve.**

## 9. Passage de la v1 à la v2, le jour venu

1. Essais E1 à E5. Un échec sans solution de repli arrête la v2.
2. Hub et Angular : les impacts de la section 7, une US et une PR à la fois. Le déploiement sur PC marche toujours.
3. Copier `quiz.db`, `uploads/`, `tls/` et `.env` du PC vers le Pi. L'empreinte reste la même.
4. Appairer chaque buzzer une dernière fois, sur le Wi-Fi du kit.
5. Écrire la notice de l'emprunteur et l'étiquette. **Retirer alors les avertissements de ce document.**

## 10. Points laissés ouverts

- **Règle du jeu du blind test** : en v1, la musique passe avant la question, buzzers désarmés. Avec une enceinte commune, elle pourrait continuer pendant la question et s'arrêter au premier buzz. À trancher par Olivier, avant toute US.
- Accès du Wi-Fi du kit au réseau de la maison quand le câble est branché (4.3).
- Durée de la session du maître du jeu, et mémorisation ou non de son mot de passe.
- Boîtier : intégrer le Pi au rangement du kit, sans enfermer l'antenne dans du métal.
- Plusieurs kits dans la même pièce : même nom de Wi-Fi, non traité.

> ⛔ **Rappel : ce document décrit la v2. Ce n'est pas la version à implémenter actuellement.**
