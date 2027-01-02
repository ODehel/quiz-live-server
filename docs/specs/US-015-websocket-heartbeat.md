# US-015 — Heartbeat WebSocket

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **je veux** que le serveur détecte automatiquement les connexions WebSocket silencieusement perdues (buzzers hors WiFi, réseau coupé),
> **afin de** garantir que le registre des connexions reflète en permanence l'état réel des clients connectés.

---

## ✅ Critères d'acceptance

### Démarrage et arrêt du heartbeat

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Le heartbeat démarre uniquement après authentification réussie d'un client | Le premier ping est envoyé 30 secondes après `auth_success` |
| CA-2 | Le heartbeat ne démarre pas pour une connexion non authentifiée | Aucun ping envoyé avant `auth_success` |
| CA-3 | À la déconnexion d'un client (quelle qu'en soit la cause), le timer heartbeat est annulé | Aucun ping envoyé après fermeture de la connexion |

### Envoi du ping et réception du pong

| # | Critère | Résultat attendu |
|---|---|---|
| CA-4 | Le serveur envoie une frame Ping RFC 6455 à chaque client authentifié toutes les 30 secondes | Frame Ping native (opcode `0x9`) envoyée via la lib `ws` |
| CA-5 | Le serveur réinitialise le compteur de pings manqués à la réception d'un Pong | Le client est considéré comme vivant, le cycle repart |
| CA-6 | Si un Pong n'est pas reçu avant le prochain Ping, le compteur de pings manqués est incrémenté | Le compteur passe de 0 à 1 (puis 2, puis 3) |

### Fermeture après pings manqués

| # | Critère | Résultat attendu |
|---|---|---|
| CA-7 | Après 3 pings consécutifs sans Pong, la connexion est fermée | Fermeture avec code `1000` (Normal Closure) |
| CA-8 | L'événement `WEBSOCKET_HEARTBEAT_TIMEOUT` est loggé en `WARN` avant la fermeture | Log émis avec `username`, `role`, `ip`, `missed_pings: 3` |
| CA-9 | Le client est retiré du registre des connexions après fermeture par heartbeat timeout | La `Map` ne contient plus l'entrée du `sub` concerné |
| CA-10 | Les compteurs `buzzers_connected` / `admin_connected` sont mis à jour après fermeture par heartbeat | Les compteurs reflètent l'état réel post-fermeture |

### Robustesse et cas limites

| # | Critère | Résultat attendu |
|---|---|---|
| CA-11 | Si la connexion est fermée normalement par le client entre deux pings, le heartbeat timeout ne se déclenche pas | Le timer est annulé lors du traitement de l'événement `close` de l'US-009 |
| CA-12 | Erreur serveur inattendue lors du heartbeat | Log `INTERNAL_ERROR` niveau `ERROR`, connexion fermée avec code `1011` |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-13 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). La partie « timers injectables » reste tenue par les ports `Scheduler` et `Clock`. Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-13.

### Précisions du jalon « partie réelle fiable » (décision #164)

> Aucun CA n'est supprimé ni renuméroté. Le jalon livre CA-1 à CA-12 ([JALON-partie-reelle-fiable.md](JALON-partie-reelle-fiable.md)) ; CA-13, critère de couverture, est retiré (décisions #54 et #320).
>
> - **Valeurs** : 30 s, 3 pings, aucune variable d'environnement. Détection d'un buzzer mort : environ 90 à 120 s après son dernier pong (le troisième ping part à 90 s, son absence de pong se constate au tick suivant). Elle ne libère pas la question en cours (5 à 60 s) : le maître passe par `timer_end` (US-011, décision #133) ; elle libère les questions suivantes.
> - **Fermeture (CA-7, CA-9, CA-10)** : `close(1000)` puis `terminate()` aussitôt. La bibliothèque `ws` attend sinon le handshake de fermeture d'un pair mort (30 s par défaut) avant d'émettre `close` : le retrait du registre, le recomptage et la réévaluation de `all_answered` (US-011, décision #134) seraient retardés d'autant. Le client reconnecte sur `1000` (Angular et firmware : aucun code de fermeture n'est terminal sauf `4004` côté Angular).
> - **Timers (CA-3)** : le `Scheduler` du hub est à usage unique ; le heartbeat est une chaîne de `schedule` (un timer par connexion, pas de `setInterval` ni de timer global). Le nettoyage des timers d'une connexion (heartbeat et jetons, US-021) a lieu dans le handler `close` **avant** son retour anticipé pour une socket remplacée (`4004`), quelle que soit la cause de fermeture.
> - **CA-12** : le callback d'un timer est hors du `try/catch` de `handleMessage` ; une exception y est rapportée (`INTERNAL_ERROR`, `ERROR`) et ferme la connexion concernée en `1011`, elle ne fait jamais tomber le processus.
> - **Constat reporté d'office** : un pong est lu sur l'événement `pong` de la socket ; un buzzer vivant mais trop lent à répondre (plus de 90 s) est fermé comme un mort. Seul un buzzer réel prouve qu'un ESP32 répond aux pings (smoke de la tranche).
> - **Livré (décision #164)** : CA-1 à CA-12 le sont, CA-13, critère de couverture, est retiré (#54, #320). `src/websocket/heartbeat.ts` porte `startHeartbeat(socket, scheduler, reporter, peer)`, qui rend un `CancelHandle` : `ConnectionSession` le démarre dans `announce`, juste après l'`auth_success`, et l'annule au début de `close()`. Le registre n'est pas enrichi d'un `heartbeatTimer` (la session garde le handle). À chaque tick : trois pings déjà envoyés sans pong, journal `WEBSOCKET_HEARTBEAT_TIMEOUT` puis `close(1000)` puis `terminate()` ; sinon un ping et un pong manqué de plus. Un tick qui lève est rapporté (`INTERNAL_ERROR`) et ferme la connexion en `1011`. Quatre constats reportés : `DEBTS.md`, zone `websocket/`.

---

## 🔄 Flux heartbeat

```
[Après auth_success — US-009]
  → Démarrage du cycle heartbeat (intervalle : 30s)

[Toutes les 30 secondes]
  → Si missed_pings < 3
      → Envoi frame Ping RFC 6455 (opcode 0x9)
      → Incrémentation de missed_pings
  → Si missed_pings >= 3
      → Log WEBSOCKET_HEARTBEAT_TIMEOUT (WARN)
      → Fermeture connexion (code 1000)
      → Suppression du registre des connexions (délégué à US-009)

[À la réception d'un Pong (opcode 0xA)]
  → Réinitialisation de missed_pings à 0

[À la déconnexion du client — événement close US-009]
  → Annulation du timer heartbeat
```

---

## 📝 Logging structuré

### Format JSON

**Heartbeat timeout (connexion zombie détectée) :**

```json
{
  "timestamp": "2026-03-09T15:00:00.000Z",
  "level": "WARN",
  "event": "WEBSOCKET_HEARTBEAT_TIMEOUT",
  "username": "quiz_buzzer_01",
  "role": "buzzer",
  "ip": "192.168.1.50",
  "missed_pings": 3
}
```

> ⚠️ **Corrigé par la décision #164.** Le `WEBSOCKET_DISCONNECTED` de l'US-009 **est** loggé après `WEBSOCKET_HEARTBEAT_TIMEOUT` : les compteurs `buzzers_connected` / `admin_connected` de CA-10 n'existent que dans ce journal (le texte d'origine disait que `WEBSOCKET_HEARTBEAT_TIMEOUT` le remplaçait, ce qui rendait CA-10 inobservable).

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Module heartbeat indépendant (SRP) | Reconnexion automatique côté client |
| Frames Ping/Pong natifs RFC 6455 (lib `ws`) | Ping applicatif JSON |
| Intervalle configurable via paramètre injecté (KISS) | Mesure et exposition de la latence RTT (YAGNI) |
| Compteur de pings manqués par connexion | Persistance du compteur en base |
| Fermeture code `1000` après 3 pings manqués | Nouveau code de fermeture custom |
| Log `WEBSOCKET_HEARTBEAT_TIMEOUT` niveau `WARN` | Log verbeux par ping/pong |
| Timers injectables pour la testabilité | Timer global partagé entre connexions |
| | Déploiement / CI-CD |

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

---

## 🏗️ Architecture — Intégration avec l'US-009

Le module heartbeat est une unité indépendante qui **reçoit le registre des connexions** en paramètre (injection de dépendance — DIP). Il ne duplique aucune logique de l'US-009 (DRY) et ne porte qu'une seule responsabilité (SRP) : piloter le cycle ping/pong et fermer les connexions zombies.

### Structure des fichiers

```
src/
  websocket/
    connection-registry.js    ← US-009 (Map des connexions)
    ws-connection-handler.js  ← US-009 (auth, registre, close)
    ws-heartbeat.js           ← US-015 (ping/pong, timeout) ← NOUVEAU
```

### Interface conceptuelle du module

```javascript
// Démarrage du heartbeat pour une connexion authentifiée
// Appelé par ws-connection-handler.js après auth_success
startHeartbeat(ws, connectionEntry, { intervalMs, maxMissed, setIntervalFn })

// Arrêt du heartbeat
// Appelé par ws-connection-handler.js à chaque événement close
stopHeartbeat(ws)
```

### Modification apportée à l'US-009

La seule modification du périmètre US-009 est l'ajout de deux appels dans `ws-connection-handler.js` :

- `startHeartbeat(...)` après l'envoi de `auth_success`
- `stopHeartbeat(ws)` dans le gestionnaire `close`

Aucune autre logique de l'US-009 n'est modifiée.

### Structure de l'entrée du registre enrichie

L'entrée existante dans la `Map` est complétée d'un champ `heartbeatTimer` pour permettre l'annulation propre du timer :

```javascript
// Structure enrichie (US-009 + US-015)
Map<sub (UUIDv7), {
  ws,           // Instance WebSocket active
  role,         // "buzzer" ou "admin"
  username,     // Nom d'utilisateur
  connectedAt,  // Horodatage ISO 8601 UTC
  heartbeatTimer // Référence au timer setInterval (null avant auth)
}>
```

---

## 🔍 Points de vigilance

### Frames Ping RFC 6455 et ESP32-S3

Les deux bibliothèques Arduino WebSocket couramment utilisées avec l'ESP32 sous PlatformIO supportent les frames Ping RFC 6455 et répondent automatiquement avec un Pong :

- **`Links2004/arduinoWebSockets`** : réponse Pong automatique, conforme RFC 6455.
- **`gilmaimon/ArduinoWebsockets`** : expose les événements `GotPing` / `GotPong`, réponse Pong automatique.

> ⚠️ **Prérequis firmware** — Vérifier avant intégration que la bibliothèque WebSocket embarquée dans le firmware ESP32-S3 est bien l'une de ces deux bibliothèques, et **non** l'implémentation native `esp_http_server` de l'ESP-IDF, qui présente un bug documenté de dispatching des frames Pong pouvant provoquer une fermeture de connexion intempestive.

Angular (navigateur) répond nativement aux Pings RFC 6455 sans configuration particulière.

### Annulation du timer à la déconnexion

`stopHeartbeat` doit impérativement être appelé depuis le gestionnaire `close` de l'US-009, quelle que soit la cause de la déconnexion (fermeture client, timeout auth, remplacement de session, heartbeat timeout lui-même). Une double annulation (`clearInterval` sur un timer déjà annulé) est sans effet et ne constitue pas une erreur.

### Un timer par connexion

Chaque connexion authentifiée possède son propre timer `setInterval` indépendant, stocké dans le registre. Il n'y a pas de timer global partagé entre connexions — conformément au principe KISS et à l'isolation des responsabilités.

### Testabilité des timers

La fonction `setInterval` est injectée en paramètre de `startHeartbeat` (valeur par défaut : `globalThis.setInterval`). Cela permet d'utiliser `jest.useFakeTimers()` ou un stub explicite dans les tests sans modifier le code de production, et sans recourir à un monkey-patching global.

---

## 📅 Historique des révisions

| Version | Date | Description |
|---|---|---|
| 1.0 | 2026-03-26 | Version initiale |
