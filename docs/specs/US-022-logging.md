# US-022 — Logging et observabilité

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant qu'** organisateur d'une soirée quiz,
> **je veux** retrouver dans un fichier ce qui s'est passé pendant la soirée (qui s'est connecté ou a décroché, quelle question était en cours, ce qui a échoué),
> **afin de** comprendre un incident le lendemain, sans l'avoir vu en direct ni relancer la partie.

> **Recadrage du 2027-01-02 (décision #322, choix d'Olivier).** L'US d'origine visait un serveur en exploitation : environnements `development`, `production` et `test`, mode `DEBUG`, rotation horaire, journal SQL. Elle est réduite à ce qui aide après une soirée : **un fichier par démarrage du hub**, gardé **30 jours**, aux niveaux `INFO`, `WARN` et `ERROR`, avec les événements qui racontent la partie. La numérotation est conservée ; les CA retirés et leur raison sont listés sous les tableaux.

---

## ✅ Critères d'acceptance

« Livré » : le code de `main` tient le CA. « À coder » : voir le [découpage](#-découpage-en-pr).

### Logger et format des lignes

| # | Critère | Résultat attendu | État |
|---|---|---|---|
| CA-5 | Le hub n'a qu'un logger `pino`, créé par la composition (`src/index.ts`) et injecté à ceux qui journalisent, Fastify compris | Aucun autre `pino()` dans le code de production ; aucun module n'importe le logger comme une variable globale | À coder (PR 1) |
| CA-6 | Toute ligne contient `timestamp` et `level`, et au moins `event` ou `msg` | `event` pour les événements nommés par les US ; `msg` seul pour les lignes qui n'en ont pas (erreur d'un `500`, lignes de Fastify, `Authentication failed` d'US-003) | À coder (PR 1) |
| CA-7 | `timestamp` est au format ISO 8601 UTC avec millisecondes, et remplace le champ `time` de pino | `"2027-01-02T20:30:00.000Z"` | À coder (PR 1) |
| CA-8 | `level` est une chaîne lisible, pas le code numérique de pino | `"INFO"`, `"WARN"`, `"ERROR"` | À coder (PR 1) |
| CA-9 | Le champ `event` est en `SCREAMING_SNAKE_CASE` | Cohérent avec les événements des autres US | Livré |
| CA-10 | Les lignes écrites dans le contexte d'une requête HTTP ou d'un message WebSocket portent `correlation_id` | Absent des lignes hors contexte (démarrage, nettoyage, heartbeat, minuteurs) | Livré (réserve : `DEBTS.md`, #280) |

### Fichiers

| # | Critère | Résultat attendu | État |
|---|---|---|---|
| CA-11 | Chaque démarrage du hub ouvre son fichier, nommé d'après l'heure UTC du démarrage ; il reçoit les mêmes lignes de journal que la console, dès l'ouverture | `logs/hub-2027-01-02T19-15-03Z.log`, une ligne JSON par événement ; pas de découpage en cours de route, même après minuit | À coder (PR 2) |
| CA-12 | Les fichiers sont dans `logs/`, dans le dossier de travail du hub comme `uploads/` et `tls/` | Dossier créé s'il n'existe pas, non versionné | À coder (PR 2) |
| CA-14 | Si le fichier ne peut pas être ouvert (dossier interdit en écriture, `logs` qui est un fichier) ou si une écriture échoue ensuite (disque plein), le hub continue | `ERROR` `LOGS_FILE_ERROR` sur la console avec la cause, une seule fois ; la partie et le journal de la console ne sont pas touchés | À coder (PR 2) |
| CA-13 | Au démarrage, avant d'écouter, le hub supprime les fichiers `logs/hub-*.log` dont la dernière écriture a plus de 30 jours | Tout autre fichier du dossier est laissé en place | À coder (PR 3) |
| CA-29 | Le nettoyage est journalisé | `INFO` `LOGS_CLEANUP_DONE` avec `deleted_count` | À coder (PR 3) |
| CA-30 | Si aucun fichier n'est à supprimer, le nettoyage s'exécute sans erreur | `LOGS_CLEANUP_DONE` avec `deleted_count: 0` | À coder (PR 3) |
| CA-31 | Si un fichier ne peut pas être supprimé, le nettoyage continue avec les autres et le hub démarre | `WARN` `LOGS_CLEANUP_FILE_ERROR` avec `file` et `error` ; le fichier n'est pas compté dans `deleted_count` | À coder (PR 3) |

### Vie du hub

| # | Critère | Résultat attendu | État |
|---|---|---|---|
| CA-34 | Quand le hub écoute, il le journalise | `INFO` `HUB_STARTED` avec `version` et `port` | À coder (PR 2) |
| CA-35 | Une erreur que personne n'attrape (exception ou promesse rejetée) est écrite dans le fichier avant que le hub ne s'arrête | `ERROR` `HUB_CRASHED` avec le message et la pile ; l'arrêt est celui d'aujourd'hui (pile sur la sortie d'erreur, code de sortie `1`) | À coder (PR 2) |
| CA-41 | `WEBSOCKET_INTERNAL_ERROR` dit ce qui a échoué | Le message et la pile de l'erreur, en plus de `ip` ; rien de plus n'est envoyé au client (US-009 CA-24 inchangé) | À coder (PR 5) |

Le hub attrape la plupart des erreurs d'une partie et continue : `HUB_CRASHED` est rare, CA-41 est la ligne qui explique un incident de jeu.

Un fichier qui s'arrête sans `HUB_CRASHED` veut dire : hub arrêté à la main, fenêtre fermée ou coupure de courant.

### Qui est connecté

| # | Critère | Résultat attendu | État |
|---|---|---|---|
| CA-36 | `WEBSOCKET_AUTHENTICATED` dit qui arrive | `username`, `role` et `ip`, en plus du récapitulatif d'US-009 CA-19 | À coder (PR 4) |
| CA-37 | `WEBSOCKET_DISCONNECTED` dit qui part, et comment | `username`, `role`, `ip` et `close_code` (code de fermeture WebSocket, `1006` pour une coupure sans adieu), en plus du récapitulatif d'US-009 CA-21 | À coder (PR 4) |
| CA-38 | Une connexion remplacée par une plus récente (`4004`) est journalisée, pour l'admin comme pour un buzzer | `INFO` `WEBSOCKET_SESSION_REPLACED` avec `username` et `role` de la connexion remplacée, et `ip` de la nouvelle ; pas de `WEBSOCKET_DISCONNECTED` en plus | À coder (PR 4) |
| CA-39 | Un `auth_refresh` refusé est journalisé | `WARN` `WEBSOCKET_TOKEN_REFRESH_FAILED` avec `username`, `role` et `reason` (`TOKEN_MISMATCH`, `TOKEN_EXPIRED` ou `TOKEN_INVALID`) ; jamais le jeton | À coder (PR 4) |

### Déroulé des questions

| # | Critère | Résultat attendu | État |
|---|---|---|---|
| CA-40 | Chaque changement d'état d'une question est journalisé, une fois enregistré en base, quelle qu'en soit la cause (admin, buzz, dernière réponse, fin du chrono, départ du détenteur) | `INFO` `GAME_QUESTION_STATE_CHANGED` avec `game_id`, `question_index` et `new_status` (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) ; rien si la transition est refusée ou si son écriture échoue | À coder (PR 6) |

La reprise d'une partie après un arrêt garde son propre événement, `GAME_RECOVERED` (US-019).

### Corrélation des requêtes HTTP

| # | Critère | Résultat attendu | État |
|---|---|---|---|
| CA-16 | Chaque requête HTTP entrante reçoit un `correlation_id` UUIDv7 unique | Généré avant tout traitement métier ; c'est l'identifiant de requête de Fastify (décision #278) | Livré |
| CA-17 | Le `correlation_id` est disponible pendant tout le traitement | `request.id` ; toute ligne écrite par `request.log` le porte | Livré |
| CA-18 | Le `correlation_id` est dans l'en-tête `X-Correlation-Id` de toute réponse HTTP | Présent sur les réponses `2xx`, `4xx` et `5xx` | Livré |
| CA-19 | Le `correlation_id` est dans le corps JSON des réponses `500` | `{ "status": 500, "error": "INTERNAL_SERVER_ERROR", "message": "...", "correlation_id": "..." }` | Livré (réserve : `500` hors route, `DEBTS.md`) |
| CA-20 | Chaque requête entrante est journalisée avec méthode, URL, IP source et `correlation_id`, sans son corps ni ses en-têtes | `INFO` `HTTP_REQUEST` | Livré |
| CA-21 | Chaque réponse est journalisée avec statut, durée en ms et `correlation_id` | `INFO` `HTTP_RESPONSE` | Livré |

### Corrélation des messages WebSocket

| # | Critère | Résultat attendu | État |
|---|---|---|---|
| CA-23 | Chaque message WebSocket entrant reçoit un `correlation_id` UUIDv7 unique à sa réception | Généré avant tout traitement | Livré |
| CA-24 | Les lignes produites par le traitement d'un message portent son `correlation_id` | Toutes les lignes d'un même message partagent le même identifiant | Livré (réserve : `DEBTS.md`, #280) |

### Sécurité

| # | Critère | Résultat attendu | État |
|---|---|---|---|
| CA-32 | Les mots de passe, tokens JWT et secrets ne sont jamais présents dans les logs | Aucune donnée sensible loggée, que la requête réussisse, soit refusée ou échoue : un test le prouve sur un vrai hub (`src/hub-secrets.test.ts`, décision #315), et un autre pour le jeton du message WebSocket (`src/websocket/ws-journal-hub.test.ts`) | Livré pour la console ; le fichier est à couvrir par le même test (PR 2) |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-33 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-33.

### CA retirés (décision #322)

| CA | Ce qu'il demandait | Pourquoi il est retiré |
|---|---|---|
| CA-1, CA-2, CA-4 | Un comportement par `NODE_ENV` (`development` : `DEBUG` et console colorée ; `production` : `INFO` ; production par défaut) | Le hub n'a qu'un usage : une soirée, lancée par `npm start`. Un seul comportement, console et fichier au niveau `INFO`, dit par CA-11. `NODE_ENV` n'est pas lue |
| CA-3, CA-15 | Journal muet et aucun fichier sous `NODE_ENV=test` | Le code de production n'a pas à savoir qu'il est testé : le logger est injecté (CA-5) et un hub lancé par un test écrit dans son dossier de travail jetable |
| CA-22 | Corps des requêtes HTTP en `DEBUG` | Pas de mode `DEBUG` : éteint le soir de l'incident, il n'aide pas à le relire. Le corps de `POST /api/v1/token` porte un mot de passe |
| CA-25, CA-26 | Contenu brut des messages WebSocket reçus et envoyés, en `DEBUG` | Même raison ; les messages portent des jetons. Les événements de CA-36 à CA-41 et ceux d'US-009 à US-021 disent déjà ce qui s'est passé |
| CA-27, CA-28 | Chaque requête SQL en `DEBUG`, avec masquage du hash | Beaucoup de lignes pour peu de diagnostic : une requête SQL qui échoue laisse déjà une ligne `ERROR` avec sa cause quand elle vient de l'API (erreur d'un `500`, [Sécurité transversale](../shared/SECURITE-TRANSVERSALE.md), « Erreurs serveur (500) »), et la laissera en partie avec CA-41. Sans journal SQL, il n'y a plus de hash à masquer |

---

## 🔄 Diagramme de flux

```mermaid
flowchart TD
    A([npm start]) --> B{Configuration et base valides ?}
    B -- non --> C([Refus sur la sortie d'erreur\ncode 1, pas de fichier])
    B -- oui --> D[Ouvrir logs/hub-date.log]
    D -- échec --> E[ERROR LOGS_FILE_ERROR\nconsole seule]
    D --> F[Supprimer les journaux de plus de 30 jours\nLOGS_CLEANUP_DONE]
    E --> F
    F --> G([Le hub écoute : HUB_STARTED])
    G --> H[Requêtes, connexions, questions :\nconsole et fichier]
    H -- erreur non attrapée --> I([HUB_CRASHED puis arrêt, code 1])
```

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md). Pistes pour l'implémentation, non normatives ; les trois premières ont été vérifiées le 2027-01-02 sur `pino` 10 et Node 22 (le hub tourne sur Node 26).

- **Aucune dépendance à ajouter** : `pino.multistream` écrit sur la console et sur `pino.destination({ dest, mkdir: true, sync: true })`. Ni `pino-roll`, ni `pino-pretty`.
- **Écriture synchrone** : la ligne de `HUB_CRASHED` est dans le fichier avant la fin du processus. `process.on('uncaughtExceptionMonitor', …)` voit aussi les promesses rejetées et ne change ni la pile affichée ni le code de sortie.
- **Piège du disque plein** : sans écouteur `error` sur la destination, une écriture qui échoue (`ENOSPC`) lève et arrêterait le hub. Un dossier impossible à créer lève, lui, à l'ouverture. CA-14 couvre les deux.
- **Ouverture du fichier** : après les contrôles de la configuration et de la base, pour qu'un démarrage refusé par eux ne laisse pas de fichier. Un port déjà pris est découvert plus tard : il laisse un fichier sans `HUB_STARTED`.
- **Nom du fichier** : tirets à la place des deux-points, interdits par Windows.

---

## 📝 Logging structuré

Une soirée, telle qu'on la relit :

```json
{"level":"INFO","timestamp":"2027-01-02T19:15:03.120Z","event":"LOGS_CLEANUP_DONE","deleted_count":1}
{"level":"INFO","timestamp":"2027-01-02T19:15:03.310Z","event":"HUB_STARTED","version":"0.2.0","port":3000}
{"level":"INFO","timestamp":"2027-01-02T19:20:11.004Z","event":"WEBSOCKET_AUTHENTICATED","username":"quiz_buzzer_03","role":"buzzer","ip":"192.168.1.53","buzzers_connected":3,"buzzers_max":10,"admin_connected":1,"correlation_id":"018e4f5d-0000-7000-8000-000000000001"}
{"level":"INFO","timestamp":"2027-01-02T19:42:30.512Z","event":"GAME_QUESTION_STATE_CHANGED","game_id":"018e4f5d-0000-7000-8000-000000000002","question_index":4,"new_status":"QUESTION_OPEN","correlation_id":"018e4f5d-0000-7000-8000-000000000003"}
{"level":"INFO","timestamp":"2027-01-02T19:42:41.090Z","event":"WEBSOCKET_DISCONNECTED","username":"quiz_buzzer_03","role":"buzzer","ip":"192.168.1.53","close_code":1006,"buzzers_connected":2,"buzzers_max":10,"admin_connected":1}
{"level":"ERROR","timestamp":"2027-01-02T20:05:12.700Z","event":"HUB_CRASHED","err":{"type":"Error","message":"…","stack":"…"}}
```

---

## 📦 Découpage en PR

Une PR par session, dans cet ordre. Les PR 4, 5 et 6 ne dépendent pas des autres et peuvent passer devant.

| PR | Titre | CA | Points d'attention |
|---|---|---|---|
| 1 | `feat(logging): write journal lines with a readable time and level` | CA-5 à CA-8 | Un logger unique injecté, aussi à Fastify ; les tests qui attendent `level: 30` et consorts sont à migrer |
| 2 | `feat(logging): keep the journal of each hub start in a file` | CA-11, CA-12, CA-14, CA-34, CA-35, CA-32 sur le fichier | `logs/` au `.gitignore` ; `src/hub-secrets.test.ts` lit aussi le fichier ; dire à l'installateur où sont les journaux (`docs/INSTALLATION-WINDOWS.md`) |
| 3 | `feat(logging): delete the journals older than 30 days at startup` | CA-13, CA-29 à CA-31 | Demande la PR 2 |
| 4 | `feat(websocket): name who joins, leaves or is replaced in the journal` | CA-36 à CA-39 | Solde les dettes « Remplacement de session silencieux » et « Un refus d'`auth_refresh` n'a pas de journal propre » |
| 5 | `feat(websocket): journal the cause of an internal error` | CA-41 | `internalError(ip)` est appelé à six endroits, dont des `catch` sans variable : l'erreur y est perdue |
| 6 | `feat(games): trace each question state change in the journal` | CA-40 | Solde la dette « `GAME_QUESTION_STATE_CHANGED` n'est émis par aucune transition » |

Smoke test : aucun prévu, des tests sur un hub réel lancé en processus peuvent prouver chaque CA. À confirmer au cadrage de chaque PR.

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Console et fichier, mêmes lignes de journal | Mode `DEBUG`, `NODE_ENV`, `LOG_LEVEL` (décision #322) |
| Un fichier par démarrage, gardé 30 jours | Rotation horaire ou par taille |
| Connexions, questions, démarrage et plantage du hub | Corps HTTP, messages WebSocket bruts, requêtes SQL |
| Corrélation HTTP et WebSocket (livrée) | Écran de consultation, envoi vers un service externe, alertes (YAGNI) |

---

## 🔍 Points de vigilance

- **Heures en UTC** : dans le fichier et dans son nom, comme toutes les dates du hub. En France, ajouter une heure l'hiver et deux l'été.
- **Une ligne au plus par fait** : un événement de plus par question ou par connexion est sans effet sur le jeu ; une ligne par battement ou par seconde de chrono ne l'est pas, et n'est pas voulue.
- **Lignes hors contexte** : démarrage, nettoyage, heartbeat et reprise de partie n'ont pas de `correlation_id`. Ne pas en fabriquer un.

---

## 📅 Historique des révisions

| Version | Date | Description |
|---|---|---|
| 1.0 | 2026-03-27 | Version initiale |
| 2.0 | 2027-01-02 | Recadrage : ce qui aide après une soirée (décision #322) ; 10 CA retirés, 8 ajoutés (CA-34 à CA-41) |
