# US-023 — Réponse du hub à un buzzer qui le cherche sur le réseau

> **Statut : livré** par `feat(discovery): answer a buzzer looking for the hub` (décision #271). CA-1 à CA-5 sont dans le code et prouvés sur le processus réel du hub (`src/index.test.ts`).
>
> **Sources** : US-FW-023 du firmware (dépôt `quiz-live-buzzer`, « Trouver le hub sur le réseau », section « Contrat attendu du hub ») et décision firmware #239 (le hub tourne sur le PC de l'emprunteur, dont personne ne connaît l'adresse ; le buzzer la trouve par une annonce UDP ; mDNS et adresse saisie écartés). Le contrat proposé par US-FW-023 est repris tel quel, à une exception : le port UDP du hub est réglable (`DISCOVERY_PORT`, défaut `47000`, choix d'Olivier). Cette US fait foi côté hub.

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** personne qui emprunte les buzzers Buzz'O'Live,
> **quand** je lance le hub sur **mon** PC, branché à **ma** box, et que les buzzers ont rejoint le Wi-Fi de cette box,
> **alors** le hub répond à chaque buzzer qui le cherche, et le buzzer apprend ainsi son adresse et son port **sans que personne ne les saisisse**.

---

## ✅ Critères d'acceptance

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Le hub démarre (`npm start`), l'environnement étant valide | En plus de son écoute HTTP ([US-001](US-001-server-startup.md), CA-1), le hub écoute en **UDP**, sur toutes les interfaces IPv4 (`0.0.0.0`), au port `DISCOVERY_PORT`. Absente, la variable vaut `47000`. Définie mais invalide : CA-4 |
| CA-2 | Un datagramme d'exactement les **13 octets ASCII** `BUZZOLIVE?HUB` arrive sur ce port | Le hub répond, à l'**adresse et au port source** du datagramme (unicast), par `{"service":"buzzolive-hub","port":<PORT>}` : un objet JSON sur une ligne, 128 octets au plus, où `<PORT>` est le port d'écoute du hub, TLS seulement depuis [US-024](US-024-https-serving.md) (décision #286) ([US-001](US-001-server-startup.md), CA-5) écrit comme un nombre entier JSON (`3000`, jamais `"3000"` ni `3000.0`). Le hub n'écrit pas son adresse : le buzzer retient l'adresse source de la réponse |
| CA-3 | Tout autre datagramme arrive sur ce port : autre texte, préfixe ou suffixe de la demande, demande en minuscules, demande suivie d'octets en trop, datagramme vide | Aucune réponse. Le hub continue de tourner et répond encore aux demandes valides qui suivent (CA-2) |
| CA-4 | `DISCOVERY_PORT` est définie mais n'est pas un entier de 1 à 65535 écrit en chiffres ASCII seulement | Même règle que `PORT` ([US-001](US-001-server-startup.md), CA-7 : chaîne vide refusée, zéros en tête acceptés, ni signe, ni blanc, ni préfixe, ni séparateur, ni chiffres d'une autre écriture) : `npm start` refuse de démarrer, rien n'écoute (ni UDP ni HTTP), le processus se termine avec le code de sortie `1`, et la sortie d'erreur affiche un message qui nomme `DISCOVERY_PORT` et la règle sans reprendre la valeur. Ex, non normatif : `Server starting failed: DISCOVERY_PORT must be an integer between 1 and 65535.` |
| CA-5 | Le hub ne peut pas se mettre en écoute UDP (port UDP déjà occupé, ou toute autre erreur système d'écoute UDP) | `npm start` refuse de démarrer : le processus se termine avec le code de sortie `1`, la sortie d'erreur affiche `Server starting failed: <cause>` et rien n'écoute (ni UDP ni HTTP). La cause est celle que donne le système. Ex, non normatif : `Server starting failed: bind EADDRINUSE 0.0.0.0:47000` |

### Ordre des contrôles

`DISCOVERY_PORT` est contrôlée juste après `MAX_WS_CONNECTIONS_PER_MINUTE` ([US-009](US-009-websocket-connection.md), CA-26) et avant `SQLITE_DB_PATH` ([US-001](US-001-server-startup.md), CA-10) : quand plusieurs variables posent problème ensemble, une seule erreur est rapportée, dans l'ordre `JWT_*`, `PORT`, `MAX_REQUESTS_PER_MINUTE`, `MAX_WS_CONNECTIONS_PER_MINUTE`, `DISCOVERY_PORT`, puis la base de données, avec le code de sortie `1` (décision #271).

### Constats reportés (décision #271)

1. **Rien n'est affiché en console pour la découverte** : ni le port UDP au démarrage, ni les demandes reçues, ni les réponses envoyées. Les lignes de démarrage d'US-001 (CA-2 à CA-4) sont inchangées.
2. **`DISCOVERY_PORT` peut valoir `PORT`** : UDP et TCP sont deux espaces de ports distincts, le hub démarre et écoute sur les deux.
3. **La socket UDP se ferme à l'arrêt du serveur**, avec l'écoute HTTP.
4. **Pare-feu de Windows** : sur le PC de l'emprunteur, le hub doit recevoir l'UDP de `DISCOVERY_PORT` et le TCP de `PORT` ; un réseau classé « public » par Windows les bloque par défaut. Hors code : [notice d'installation](../INSTALLATION-WINDOWS.md) (décision #290).
5. **Sécurité** : la demande et la réponse ne sont ni authentifiées ni chiffrées ; toute machine du réseau peut demander le port du hub, comme elle pourrait le trouver en sondant les ports. Acceptable sur le Wi-Fi d'une maison (cible « soirée entre proches », constat 7 d'US-FW-023).
6. **Plusieurs hubs sur le même réseau** : chacun répond ; le buzzer garde la première réponse (US-FW-023, CA-5). Non traité côté hub.

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack et le tableau des variables d'environnement (`DISCOVERY_PORT`).

| Élément | Choix |
|---|---|
| Transport | UDP sur IPv4 (`node:dgram`, `udp4`), lié à `0.0.0.0:<DISCOVERY_PORT>` avant l'écoute HTTP |
| Demande | Les 13 octets ASCII `BUZZOLIVE?HUB`, comparés octet pour octet, rien d'autre |
| Réponse | `{"service":"buzzolive-hub","port":<PORT>}`, envoyée à l'adresse et au port source de la demande |

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| L'écoute UDP au démarrage, la reconnaissance de la demande et la réponse (CA-1 à CA-3) | La demande du buzzer, son rythme et la lecture de la réponse (firmware, US-FW-023) |
| Le refus de démarrer : `DISCOVERY_PORT` invalide (CA-4), écoute UDP impossible (CA-5) | La [notice du pare-feu Windows](../INSTALLATION-WINDOWS.md) (constat 4, hors code) |
| | Un nom de hub dans la réponse (plusieurs hubs, constat 6) |
