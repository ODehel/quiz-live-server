![Page de couverture — US-019](diagrams/covers/US-019-cover.png)

# US-019 — Reprise de partie après crash serveur

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **je veux** que le serveur reprenne automatiquement une partie interrompue au redémarrage, et que les clients reconnectés reçoivent l'état courant de la partie,
> **afin de** poursuivre une partie sans avoir à la recréer manuellement après un crash ou une coupure réseau.

---

## ✅ Critères d'acceptance

> 🧪 **Exigence de couverture** — Voir [Conventions techniques — Couverture des tests](../shared/CONVENTIONS-TECHNIQUES.md#-exigence-de-couverture-des-tests). Chaque CA doit être couvert par au moins un test automatisé. Couverture globale ≥ 90 %.

> **Jalon « partie réelle fiable » ([JALON-partie-reelle-fiable.md](JALON-partie-reelle-fiable.md), décisions #161 à #166).** Aucun CA n'est supprimé ni renuméroté.
> - **Repoussés** : CA-1 à CA-9 et CA-21 à CA-23 (reprise au démarrage après un crash : aucun code `GAME_RECOVER*` dans le hub ; réouverture : un redémarrage du hub en pleine partie réelle que le maître refuse d'abandonner par `DELETE`, décision #157) ; CA-24 et CA-25 (journaux, avec US-022) ; CA-26 est un critère de couverture (décision #54).
> - **Livrés par le jalon** : CA-10 à CA-20, amendés ci-dessous (voir « Précisions du jalon »).

### Reprise au démarrage du serveur

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Au démarrage, aucune partie n'est en statut intermédiaire (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) | Le serveur démarre normalement sans modification en base — log `INFO GAME_RECOVERY_NONE` |
| CA-2 | Au démarrage, une partie est trouvée en statut intermédiaire | Le serveur calcule le nombre de questions complètement terminées (COUNT dans `T_GAME_ANSWER_GAA`), met à jour `GAM_STATUS = 'OPEN'` et `GAM_CURRENT_QUESTION_INDEX` = ce count, puis log `INFO GAME_RECOVERED` |
| CA-3 | La question interrompue (celle dont les scores ne sont pas persistés) est toujours rejouée depuis le début | `GAM_CURRENT_QUESTION_INDEX` pointe sur la question suivant la dernière complètement terminée |
| CA-4 | Aucune question n'a encore été terminée au moment du crash (première question interrompue, `T_GAME_ANSWER_GAA` vide pour cette partie) | `GAM_CURRENT_QUESTION_INDEX = 0`, `GAM_STATUS = 'OPEN'` — la première question sera rejouée |
| CA-5 | Une partie est trouvée en statut `IN_ERROR` au démarrage | Le serveur ne tente aucune restauration — la partie reste en `IN_ERROR`, aucun log de reprise |
| CA-6 | Une partie est trouvée en statut `PENDING` au démarrage | Le serveur ne la modifie pas — elle reste `PENDING`, le maître du jeu reprend normalement |
| CA-7 | Une partie est trouvée en statut `COMPLETED` au démarrage | Le serveur ne la modifie pas |
| CA-8 | La logique de reprise s'exécute **avant** que le serveur HTTP et WebSocket commence à accepter des connexions | Aucun client ne peut se connecter sur un état incohérent |
| CA-9 | La mise à jour en base est effectuée dans une transaction atomique | En cas d'échec SQLite, le serveur log `ERROR GAME_RECOVERY_FAILED` et continue son démarrage sans modifier l'état |

### Synchronisation d'Angular à la reconnexion

| # | Critère | Résultat attendu |
|---|---|---|
| CA-10 | Angular se reconnecte (rôle `admin`) alors qu'aucune partie active n'existe (`OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) **et que la dernière partie n'est ni `COMPLETED` ni `IN_ERROR`** (aucune partie, ou aucune partie terminée à synchroniser : décision #161) | Aucun message de synchronisation envoyé |
| CA-11 | Angular se reconnecte (rôle `admin`) alors qu'une partie est en statut `OPEN` | Le serveur envoie `game_state_sync` à Angular immédiatement après `auth_success` — sans `started_at` ni `time_limit` |
| CA-12 | Angular se reconnecte alors qu'une partie est en statut `QUESTION_TITLE` ou `QUESTION_CLOSED` | Le serveur envoie `game_state_sync` à Angular sans `started_at` ni `time_limit` |
| CA-13 | Angular se reconnecte alors qu'une partie est en statut `QUESTION_OPEN` ou `QUESTION_BUZZED` | Le serveur envoie `game_state_sync` à Angular avec `started_at` et `time_limit` pour permettre le recalcul du temps restant côté Angular. **Question SPEED** : il porte aussi `remaining_seconds` (décision #162), le chrono d'une SPEED étant suspendu en `QUESTION_BUZZED` et repris après une invalidation (US-012, décision #143) : la formule `time_limit - (now - started_at)` ne vaut que pour une MCQ |
| CA-14 | Le message `game_state_sync` contient `game_id`, `status`, `question_index`, `quiz_id`, la liste des participants avec leur score cumulé **et leur `buzzer_username`** (`null` pour un participant sans buzzer, décision #162) et la liste `connected_buzzers` (usernames des buzzers actuellement connectés) | Données calculées à partir de `T_GAME_GAM`, `T_GAME_PARTICIPANT_GPA`, `T_GAME_ANSWER_GAA` et du registre WebSocket en mémoire |
| CA-15 | **Réécrit (décision #161).** Une partie `PENDING` n'entraîne pas l'envoi d'un `game_state_sync` (c'est une partie active, décision #117). Quand aucune partie active n'existe et que la dernière partie (`ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC`) est `COMPLETED` ou `IN_ERROR`, Angular reçoit son `game_state_sync` complet, à l'authentification et sur `request_game_state` | Pour `COMPLETED`, le sync porte `ranking` (même forme, même tri et mêmes ex æquo que `game_completed`, décision #136). Aucun hub ne pose `IN_ERROR` dans le jalon : le sync sait le lire, rien de plus |

### Synchronisation d'un buzzer à la reconnexion

| # | Critère | Résultat attendu |
|---|---|---|
| CA-16 | Un buzzer se reconnecte (rôle `buzzer`) alors qu'aucune partie active n'existe | Aucun message de synchronisation envoyé |
| CA-17 | Un buzzer se reconnecte alors qu'une partie est active (`OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) | Le serveur envoie `game_resumed` au buzzer immédiatement après `auth_success` (initial) : jamais après l'`auth_success` d'un `auth_refresh` (US-021 CA-11, décision #163). Un buzzer sans siège le reçoit aussi (décision #163) |
| CA-18 | Le message `game_resumed` contient `question_index`, `cumulative_score` (score cumulé du buzzer concerné calculé depuis `T_GAME_ANSWER_GAA`) et `status` | Chaque buzzer ne reçoit que son propre score cumulé |
| CA-19 | Un buzzer se reconnecte et n'a encore marqué aucun point (`T_GAME_ANSWER_GAA` vide pour ce participant), ou n'a pas de participant dans la partie (buzzer sans siège, décision #163) | `cumulative_score: 0` dans `game_resumed` |
| CA-20 | Une partie en statut `IN_ERROR`, `PENDING` ou `COMPLETED` n'entraîne pas l'envoi d'un `game_resumed` | Le buzzer ne reçoit aucun message de synchronisation pour ces statuts |

### Logging

| # | Critère | Résultat attendu |
|---|---|---|
| CA-21 | Reprise réussie au démarrage | Log `INFO GAME_RECOVERED` avec `game_id`, `old_status`, `new_question_index` |
| CA-22 | Aucune partie à reprendre au démarrage | Log `INFO GAME_RECOVERY_NONE` |
| CA-23 | Échec de la mise à jour en base lors de la reprise | Log `ERROR GAME_RECOVERY_FAILED` avec `game_id` et détail de l'erreur |
| CA-24 | Envoi de `game_state_sync` à Angular | Log `INFO GAME_STATE_SYNC_SENT` avec `game_id` et `status` |
| CA-25 | Envoi de `game_resumed` à un buzzer | Log `INFO GAME_RESUMED_SENT` avec `game_id` et `username` |
| CA-26 | Tests unitaires et d'intégration | Couverture ≥ 90% |

### Précisions du jalon « partie réelle fiable » (décisions #161 à #163)

> Les diagrammes ci-dessous et leurs images décrivent la reprise après crash et le sync d'origine ; ils ne sont pas réalignés par le jalon (dette `DEBTS.md`, section `spec`).
>
> - **Déclencheurs** : le sync part à l'authentification de l'admin et en réponse à `request_game_state` (US-009 CA-29, même contenu) ; à l'authentification d'un buzzer, `game_resumed`. Rien après un `auth_refresh` réussi (US-021 CA-11) : le sync répond à une connexion, pas à un renouvellement de session. À l'authentification d'Angular, le sync poussé et la réponse à son `request_game_state` font deux syncs identiques, inoffensifs (constat reporté d'office).
> - **Partie terminée (CA-15, CA-20)** : seul l'admin reçoit le sync d'une partie `COMPLETED` ou `IN_ERROR`. Un buzzer ne reçoit rien pour `PENDING`, `COMPLETED` ni `IN_ERROR` (CA-20 inchangé) : pas de rejeu de `game_completed`.
> - **Format** : à `participants[]` s'ajoute `buzzer_username` ; pour une SPEED en `QUESTION_OPEN` ou `QUESTION_BUZZED`, `remaining_seconds` (entier, arrondi au supérieur, décision #152) ; pour `COMPLETED`, `ranking` (`[{ rank, participant_name, cumulative_score, total_time_ms }]`). Exemple : `"participants": [{ "order": 1, "name": "Alice", "cumulative_score": 30, "buzzer_username": "quiz_buzzer_01" }, { "order": 2, "name": "Bob", "cumulative_score": 15, "buzzer_username": null }]`. US-010 CA-68 réserve `buzzer_username` aux réponses de routes REST : un sync n'en est pas une.
> - **Hub redémarré** (constat reporté d'office) : `started_at` n'est pas persisté ; un sync `QUESTION_OPEN` ou `QUESTION_BUZZED` d'un hub redémarré omet `started_at`, `time_limit` et `remaining_seconds` (Angular les remet à `null`). Conséquence de la reprise après crash repoussée.
> - **Pas de rejeu** : le sync ne porte ni titre, ni propositions, ni résultat manqué (§ « Pas de retransmission des événements manqués »).
> - **Buzzer sans siège** : `game_resumed` avec `cumulative_score: 0` et le `status` réel (CA-19).
> - **Réponse à `request_game_state` (décision #167)** : elle porte le sync complet pour toute partie en cours (`OPEN` à `QUESTION_CLOSED`), aux deux rôles. Sans partie en cours, et pour une partie `PENDING`, elle reste `{ type, connected_buzzers }` (sauf pour l'admin quand la dernière partie est terminée : décision #169). `started_at` d'une SPEED remise en jeu après une invalidation reste la date d'ouverture de la question ; `remaining_seconds` suit le chrono (suspendu en `QUESTION_BUZZED`). Le sync d'un `QUESTION_BUZZED` ne dit pas quel buzzer tient la question (`DEBTS.md`).
> - **Push à l'authentification de l'admin (décision #168)** : CA-10 à CA-12 sont livrés. Juste après l'`auth_success` de l'authentification initiale d'un client de rôle `admin`, le hub lui envoie le même `game_state_sync` que pour `request_game_state`, quand une partie en cours existe et n'est pas `PENDING` ; sinon rien (sauf une partie terminée : décision #169). Un buzzer ne reçoit rien (CA-17 est la tranche des buzzers). La lecture de l'état précède l'enregistrement de la connexion et tout envoi : si elle échoue, la socket se ferme en `1011` sans que le CDC fixe ce que l'admin a reçu avant (constat reporté d'office).
> - **Partie terminée (décision #169)** : CA-10 et CA-15 sont livrés. Quand aucune partie active n'existe (`getActive()` vide ; une partie `PENDING` est active, #117) et que la dernière partie (`ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC LIMIT 1`, comme la liste) est `COMPLETED` ou `IN_ERROR`, l'admin reçoit son `game_state_sync` complet, juste après l'`auth_success` de son authentification initiale et en réponse à `request_game_state` : mêmes champs que pour une partie en cours (`question_index` est l'indice persisté de la partie, celui de sa dernière question), sans `started_at`, `time_limit` ni `remaining_seconds`. Pour `COMPLETED`, `ranking` est celui de `game_completed` (même forme, même tri, mêmes ex æquo, #136), recalculé des scores enregistrés ; `IN_ERROR` n'en porte pas. Aucun hub ne pose `IN_ERROR` dans le jalon : le sync sait le lire (prouvé sur une base préparée). Un buzzer ne reçoit jamais ce sync : rien à son authentification, la forme réduite à son `request_game_state`. Il n'est pas rejoué à un `auth_refresh`. La lecture reste avant l'enregistrement de la connexion (#168) ; un `sub` sans utilisateur fait échouer la lecture comme pour une partie en cours (constat reporté d'office, `DEBTS.md`).
> - **`game_resumed` à l'authentification d'un buzzer (décision #170)** : CA-16 à CA-20 sont livrés. Juste après l'`auth_success` de l'authentification initiale d'un client de rôle buzzer, le hub lui envoie `{ "type": "game_resumed", "question_index", "cumulative_score", "status" }` quand une partie active existe et n'est pas `PENDING` (`OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) ; sinon rien, y compris pour `COMPLETED` et `IN_ERROR` : un buzzer ne reçoit jamais le sync d'une partie terminée, ni `game_completed` rejoué. `question_index` est l'indice courant de la partie, `status` son statut réel, `cumulative_score` le score cumulé de son seul participant (`0` sans siège ou sans point). L'admin ne le reçoit jamais. Un buzzer refusé (`4005`) ne le reçoit pas ; le cas d'une socket fermée pendant l'authentification n'est pas décrit ni testé (`DEBTS.md`). Il n'est pas rejoué à un `auth_refresh` : non couvert, c'est à la tranche 9 de le tenir. La lecture est synchrone et précède l'enregistrement ; si elle échoue, la socket se ferme en `1011` sans que le CDC fixe ce que le buzzer a reçu avant (constat reporté d'office). Un buzzer qui se reconnecte avec le même `sub` le reçoit de nouveau (constat reporté d'office). Pour une SPEED en `QUESTION_BUZZED`, il ne dit pas quel buzzer tient la question (constat reporté d'office, `DEBTS.md`). Pas de journal `GAME_RESUMED_SENT` (CA-25, repoussé avec US-022).
> - **Après la suppression d'un quiz et de ses parties terminées (décision #178, jalon « préparer ses quiz »)** : la dernière partie se relit sur ce qui reste ; quand aucune partie active n'existe, l'admin reçoit le sync de la plus récente partie terminée restante, ou rien s'il n'en reste aucune, comme après `DELETE /api/v1/games/:id` (#157). Aucun code ni message nouveau (`DEBTS.md`).
> - **Client Angular** : US-ANG-010 CA-17 (recalcul du temps restant) est à relire avec `remaining_seconds`.

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-019 — Reprise de partie après crash serveur](diagrams/US-019-game-recovery.png)

```mermaid
flowchart TD
    A([Démarrage serveur]) --> B[recoverInterruptedGame]
    B --> C{Partie avec statut\nintermédiaire ?}
    C -- Non --> D[Log GAME_RECOVERY_NONE]
    C -- Oui --> E[COUNT questions terminées\ndans T_GAME_ANSWER_GAA]
    E --> F[UPDATE GAM_STATUS = OPEN\nGAM_CURRENT_QUESTION_INDEX = count]
    F --> G{Succès ?}
    G -- Oui --> H[Log GAME_RECOVERED]
    G -- Non --> I[Log GAME_RECOVERY_FAILED\nServeur démarre quand même]
    D --> J([HTTP + WebSocket ouverts])
    H --> J
    I --> J

    J --> K{auth_success\nrôle admin ?}
    K -- Non --> L{auth_success\nrôle buzzer ?}
    K -- Oui --> M{Partie active ?}
    M -- Non --> N[Rien]
    M -- Oui --> O[Envoyer game_state_sync\nLog GAME_STATE_SYNC_SENT]

    L -- Non --> P[Rien]
    L -- Oui --> Q{Partie active ?}
    Q -- Non --> R[Rien]
    Q -- Oui --> S[Envoyer game_resumed\nLog GAME_RESUMED_SENT]
```

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-019 — Reprise de partie après crash serveur](diagrams/US-019-game-recovery-sequence.png)

```mermaid
sequenceDiagram
    participant SRV as Serveur Node.js
    participant DB as SQLite
    participant ANG as Angular (admin)
    participant BUZ as Buzzer (ESP32)

    note over SRV: Redémarrage après crash

    SRV->>DB: SELECT * FROM T_GAME_GAM WHERE GAM_STATUS IN (...)
    DB-->>SRV: partie interrompue trouvée (ex: QUESTION_OPEN)

    SRV->>DB: COUNT(*) FROM T_GAME_ANSWER_GAA WHERE GAA_GAME_ID = ?
    DB-->>SRV: 2 (2 questions terminées)

    SRV->>DB: BEGIN TRANSACTION
    SRV->>DB: UPDATE T_GAME_GAM SET GAM_STATUS='OPEN', GAM_CURRENT_QUESTION_INDEX=2
    DB-->>SRV: OK
    SRV->>DB: COMMIT
    SRV-->SRV: Log GAME_RECOVERED

    note over SRV: HTTP + WebSocket ouverts

    ANG->>SRV: { type: "auth", token: "<JWT admin>" }
    SRV-->>ANG: { type: "auth_success" }
    SRV->>DB: SELECT partie active + participants + scores cumulés
    DB-->>SRV: données
    SRV-->>ANG: { type: "game_state_sync", ... }
    SRV-->SRV: Log GAME_STATE_SYNC_SENT

    BUZ->>SRV: { type: "auth", token: "<JWT buzzer>" }
    SRV-->>BUZ: { type: "auth_success" }
    SRV->>DB: SELECT partie active + score cumulé du buzzer
    DB-->>SRV: données
    SRV-->>BUZ: { type: "game_resumed", ... }
    SRV-->SRV: Log GAME_RESUMED_SENT
```

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Pas de modification de schéma SQL

Cette US n'introduit aucune table ni colonne. Les tables `T_GAME_GAM` et `T_GAME_ANSWER_GAA` définies dans les US-010 et US-011 sont suffisantes.

### Requête de détection des parties interrompues

```sql
SELECT
  GAM_ID,
  GAM_STATUS,
  GAM_CURRENT_QUESTION_INDEX
FROM T_GAME_GAM
WHERE GAM_STATUS IN (
  'QUESTION_TITLE',
  'QUESTION_OPEN',
  'QUESTION_BUZZED',
  'QUESTION_CLOSED'
)
LIMIT 1;
```

> La contrainte d'unicité de la partie active (US-010) garantit qu'au plus une ligne peut être retournée. Le `LIMIT 1` est une sécurité défensive.

### Requête de calcul du nouvel index

```sql
SELECT COUNT(DISTINCT GAA_QUESTION_ID) AS questions_terminées
FROM T_GAME_ANSWER_GAA
WHERE GAA_GAME_ID = ?;
```

> Une question est considérée complètement terminée si au moins une ligne la référence dans `T_GAME_ANSWER_GAA`. Pour les questions SPEED sans gagnant, aucune ligne n'est insérée (US-012 CA-27) — elles ne sont donc **pas** comptabilisées ici.

> ⚠️ **Point de vigilance** — Pour les questions SPEED sans gagnant (aucune ligne dans `T_GAME_ANSWER_GAA`), cette requête sous-compte le nombre de questions terminées. Voir la section **Points de vigilance** pour la résolution.

### Mise à jour atomique

```sql
BEGIN TRANSACTION;
UPDATE T_GAME_GAM
SET GAM_STATUS = 'OPEN',
    GAM_CURRENT_QUESTION_INDEX = ?
WHERE GAM_ID = ?;
COMMIT;
```

### Requête de synchronisation pour `game_state_sync`

```sql
-- Données de la partie
SELECT
  g.GAM_ID,
  g.GAM_STATUS,
  g.GAM_CURRENT_QUESTION_INDEX,
  g.GAM_QUIZ_ID
FROM T_GAME_GAM g
WHERE g.GAM_STATUS IN (
  'OPEN', 'QUESTION_TITLE', 'QUESTION_OPEN',
  'QUESTION_BUZZED', 'QUESTION_CLOSED'
)
LIMIT 1;

-- Participants avec score cumulé
SELECT
  p.GPA_ORDER      AS participant_order,
  p.GPA_NAME       AS name,
  COALESCE(
    (SELECT MAX(a.GAA_CUMULATIVE_SCORE)
     FROM T_GAME_ANSWER_GAA a
     WHERE a.GAA_GAME_ID = p.GPA_GAME_ID
       AND a.GAA_PARTICIPANT_ORDER = p.GPA_ORDER),
    0
  ) AS cumulative_score
FROM T_GAME_PARTICIPANT_GPA p
WHERE p.GPA_GAME_ID = ?
ORDER BY p.GPA_ORDER;
```

### Structure des fichiers

```
src/
  game/
    gameRecovery.js            ← nouveau — logique de reprise au démarrage (SRP)
    gameSync.js                ← nouveau — envoi game_state_sync / game_resumed post-auth
  game/__tests__/
    gameRecovery.test.js       ← nouveau
    gameSync.test.js           ← nouveau
  server.js                    ← modifié — appel recoverInterruptedGame(db) avant listen()
  websocket/
    authHandler.js             ← modifié — appel gameSync après auth_success
```

---

## 🔌 Architecture — Reprise de partie

### Séquence de démarrage modifiée

```
startServer(db)
  1. Connexion SQLite        (existant — US-001)
  2. Migrations              (existant — US-001)
  3. recoverInterruptedGame(db)   ← nouveau — avant toute connexion cliente
     → inclut la reconstruction du Map<sub, participant_order>
       depuis GPA_BUZZER_SUB (US-010, CA-65)
  4. Démarrage HTTP + WebSocket   (existant — US-001)
```

### Hook post-authentification

Le module `gameSync.js` expose une fonction `syncGameStateOnConnect(ws, role, sub, username, db)` appelée depuis `authHandler.js` immédiatement après l'envoi de `auth_success` :

```javascript
// authHandler.js — après envoi auth_success
await syncGameStateOnConnect(ws, role, sub, username, db);
```

Le paramètre `sub` (UUIDv7 de l'utilisateur, extrait du JWT) est nécessaire pour résoudre le participant assigné au buzzer via `GPA_BUZZER_SUB` dans `T_GAME_PARTICIPANT_GPA`.

`syncGameStateOnConnect` encapsule la logique de décision :
- Rôle `admin` → cherche une partie active → envoie `game_state_sync` si trouvée
- Rôle `buzzer` → cherche une partie active + score cumulé du buzzer → envoie `game_resumed` si trouvée

#### Reconstruction du `Map<sub, participant_order>` après reconnexion

Lorsqu'un buzzer se reconnecte après un crash serveur, le `Map<sub, participant_order>` en mémoire a été perdu. Il doit être **reconstruit depuis la base de données** à partir de la colonne `GPA_BUZZER_SUB` (définie dans [US-010](US-010-game-crud.md#assignation-buzzer--participant-au-démarrage-gpa_buzzer_sub)) :

```sql
SELECT GPA_BUZZER_SUB, GPA_ORDER
FROM T_GAME_PARTICIPANT_GPA
WHERE GPA_GAME_ID = ?
  AND GPA_BUZZER_SUB IS NOT NULL;
```

Cette reconstruction doit être effectuée dans `gameSync.js` lors de l'envoi de `game_resumed` à un buzzer, ou idéalement lors de `recoverInterruptedGame()` au démarrage pour que le `Map` soit prêt avant toute connexion cliente.

> ⚠️ **Sans cette reconstruction**, les réponses des buzzers reconnectés après un crash seront rejetées avec la raison `UNKNOWN_PARTICIPANT` (voir [US-011 — Logging structuré](US-011-mcq-question-workflow.md#-logging-structuré)).

Cette séparation respecte le **SRP** : `authHandler.js` gère l'authentification, `gameSync.js` gère la synchronisation de l'état de jeu.

### Format des messages WebSocket

**Serveur → Angular (`game_state_sync`)**

Statut `OPEN`, `QUESTION_TITLE` ou `QUESTION_CLOSED` :

```json
{
  "type": "game_state_sync",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "status": "OPEN",
  "question_index": 2,
  "quiz_id": "018e4f5d-0000-7000-8000-000000000002",
  "participants": [
    { "order": 1, "name": "Alice", "cumulative_score": 30 },
    { "order": 2, "name": "Bob",   "cumulative_score": 15 },
    { "order": 3, "name": "Charlie", "cumulative_score": 45 }
  ],
  "connected_buzzers": ["quiz_buzzer_01", "quiz_buzzer_02", "quiz_buzzer_03"]
}
```

Statut `QUESTION_OPEN` ou `QUESTION_BUZZED` — avec `started_at` et `time_limit` :

```json
{
  "type": "game_state_sync",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "status": "QUESTION_OPEN",
  "question_index": 2,
  "quiz_id": "018e4f5d-0000-7000-8000-000000000002",
  "participants": [
    { "order": 1, "name": "Alice",   "cumulative_score": 30 },
    { "order": 2, "name": "Bob",     "cumulative_score": 15 },
    { "order": 3, "name": "Charlie", "cumulative_score": 45 }
  ],
  "connected_buzzers": ["quiz_buzzer_01", "quiz_buzzer_02", "quiz_buzzer_03"],
  "started_at": "2026-03-27T14:30:00.000Z",
  "time_limit": 30
}
```

**Serveur → Buzzer (`game_resumed`)**

```json
{
  "type": "game_resumed",
  "question_index": 2,
  "cumulative_score": 30,
  "status": "OPEN"
}
```

> `status` vaut toujours `OPEN` après une reprise au redémarrage (CA-2). En cas de reconnexion en cours de partie sans redémarrage, `status` reflète l'état courant réel.

---

## 📝 Logging structuré

**Reprise réussie au démarrage :**

```json
{
  "timestamp": "2026-03-27T14:00:00.000Z",
  "level": "INFO",
  "event": "GAME_RECOVERED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "old_status": "QUESTION_OPEN",
  "new_question_index": 2
}
```

**Aucune partie à reprendre :**

```json
{
  "timestamp": "2026-03-27T14:00:00.000Z",
  "level": "INFO",
  "event": "GAME_RECOVERY_NONE"
}
```

**Échec de la mise à jour en base :**

```json
{
  "timestamp": "2026-03-27T14:00:00.000Z",
  "level": "ERROR",
  "event": "GAME_RECOVERY_FAILED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "error": "SQLITE_BUSY"
}
```

**Envoi de `game_state_sync` :**

```json
{
  "timestamp": "2026-03-27T14:00:05.000Z",
  "level": "INFO",
  "event": "GAME_STATE_SYNC_SENT",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "status": "OPEN"
}
```

**Envoi de `game_resumed` :**

```json
{
  "timestamp": "2026-03-27T14:00:06.000Z",
  "level": "INFO",
  "event": "GAME_RESUMED_SENT",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "username": "quiz_buzzer_01"
}
```

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Détection et restauration d'une partie interrompue au démarrage | Reconnexion automatique des buzzers (firmware ESP32 — hors périmètre serveur) |
| Envoi de `game_state_sync` à Angular après reconnexion | Interface Angular de reprise |
| Envoi de `game_resumed` à chaque buzzer après reconnexion | Reprise du chronomètre côté serveur (le maître du jeu re-déclenche la question depuis `OPEN`) |
| Logging structuré des événements de reprise | Refresh token JWT (US dédiée) |
| Tests unitaires et d'intégration (couverture ≥ 90%) | Déploiement / CI-CD |

---

## 🔍 Points de vigilance

### Questions SPEED sans gagnant et calcul de l'index

Les questions SPEED terminées sans gagnant n'insèrent **aucune ligne** dans `T_GAME_ANSWER_GAA` (US-012, CA-27). Un `COUNT(DISTINCT GAA_QUESTION_ID)` sous-compte donc ces questions.

**Solution** : stocker `GAM_CURRENT_QUESTION_INDEX` en base à chaque transition `QUESTION_CLOSED → OPEN` (déjà fait dans US-011 et US-012, CA-2). La reprise doit utiliser la valeur de `GAM_CURRENT_QUESTION_INDEX` **telle qu'elle est en base** si la partie est en `QUESTION_CLOSED`, et revenir à `GAM_CURRENT_QUESTION_INDEX` (sans incrément) pour tous les autres états intermédiaires — la question en cours est à rejouer.

La logique exacte dans `recoverInterruptedGame` est donc :

```
si GAM_STATUS == 'QUESTION_CLOSED'
  → nouvel index = GAM_CURRENT_QUESTION_INDEX + 1
    (la question affichée était terminée, on passe à la suivante)
sinon (QUESTION_TITLE, QUESTION_OPEN, QUESTION_BUZZED)
  → nouvel index = GAM_CURRENT_QUESTION_INDEX
    (la question était en cours, on la rejoue)
dans tous les cas → GAM_STATUS = 'OPEN'
```

### Reconnexion Angular pendant une question ouverte — chronomètre

Lorsque Angular se reconnecte en état `QUESTION_OPEN` ou `QUESTION_BUZZED`, le chronomètre tourne toujours côté serveur. Le `game_state_sync` inclut `started_at` et `time_limit` — Angular recalcule le temps restant localement via `time_limit - (now - started_at)`. Ce mécanisme est cohérent avec le comportement des buzzers décrit dans US-011 et US-012.

Si le chrono a déjà expiré au moment de la reconnexion (le `timer_end` a été émis mais Angular ne l'a pas reçu), Angular affichera `0` secondes restantes — ce qui est correct. Le maître du jeu peut alors envoyer `trigger_correction` normalement.

### Échec de reprise au démarrage — décision de continuer

En cas d'échec SQLite lors de la mise à jour (CA-9), le serveur **continue son démarrage** plutôt que de s'arrêter. La partie reste dans son état intermédiaire en base. Cette décision est pragmatique : bloquer le démarrage du serveur sur un échec de récupération serait pire que de laisser le maître du jeu gérer manuellement la situation (supprimer la partie corrompue via REST et en créer une nouvelle). Le log `ERROR GAME_RECOVERY_FAILED` alerte l'opérateur.

### Indépendance de `gameRecovery.js` et `gameSync.js`

Ces deux modules ont des responsabilités distinctes et des cycles de vie différents :

- `gameRecovery.js` s'exécute **une seule fois** au démarrage, avant l'ouverture des connexions.
- `gameSync.js` s'exécute **à chaque reconnexion** d'un client authentifié.

Ils ne doivent pas être fusionnés (SRP). `gameSync.js` ne doit pas supposer qu'une reprise vient d'avoir lieu — il interroge toujours l'état courant en base.

### Pas de retransmission des événements manqués

Cette US ne rejoue pas les messages WebSocket manqués pendant la déconnexion (`question_title`, `question_choices`, `timer_tick`, etc.). Angular et les buzzers reçoivent uniquement l'état courant consolidé (`game_state_sync` / `game_resumed`). C'est intentionnel (YAGNI) : le maître du jeu reprend le pilotage depuis l'état `OPEN` après un redémarrage serveur, et depuis l'état courant après une simple reconnexion.

---

## 📅 Historique des révisions

| Version | Date | Description |
|---|---|---|
| 1.0 | 2026-03-27 | Version initiale |
