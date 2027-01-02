# US-012 — Workflow d'une question SPEED

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **je veux** piloter le déroulement d'une question SPEED (affichage du titre avec chronomètre simultané, gestion du buzze, validation ou invalidation de la réponse orale),
> **afin de** animer la partie en temps réel et désigner le joueur qui répond en premier depuis son buzzer physique.

---

## ✅ Critères d'acceptance

### Machine à états de la partie — Extension pour SPEED

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | La machine à états de la partie est étendue avec l'état `QUESTION_BUZZED` | Transitions valides : `OPEN → QUESTION_OPEN → QUESTION_BUZZED → QUESTION_OPEN` (invalidation), `QUESTION_OPEN → QUESTION_CLOSED` (expiration du chrono sans buzze en cours, CA-10) ou `QUESTION_BUZZED → QUESTION_CLOSED` (validation, dernier joueur invalidé ou temps restant nul, CA-25) puis `QUESTION_CLOSED → OPEN` (question suivante) ou `QUESTION_CLOSED → COMPLETED` (dernière question) |
| CA-2 | L'état courant et l'index de la question en cours sont persistés en base à chaque transition | `GAM_STATUS` et `GAM_CURRENT_QUESTION_INDEX` mis à jour |
| CA-3 | La progression est strictement linéaire et irréversible (hors cycle invalidation) | Aucune transition non documentée n'est possible, y compris à l'écriture en base (décision #309) |

### Déclenchement de la question SPEED — `trigger_title`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-4 | Le maître du jeu envoie `trigger_title` alors que la question courante est de type `SPEED` | Le serveur détecte le type `SPEED`, saute `QUESTION_TITLE`, passe directement en `QUESTION_OPEN`, diffuse `question_open` à tous les buzzers et à Angular, et démarre le chronomètre |
| CA-5 | Le message `question_open` contient l'index de la question, le type (`SPEED`), le titre, le `time_limit` et l'horodatage de démarrage (`started_at`) | Données conformes à la question en base |
| CA-6 | `trigger_title` reçu alors que la partie est en état `PENDING` (jamais démarrée) | Serveur envoie `error` à Angular avec code `INVALID_STATE` |
| CA-7 | `trigger_title` reçu alors que l'état n'est pas `OPEN` (autre que `PENDING` : `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`, `COMPLETED`, `IN_ERROR`, etc.) | Serveur envoie `error` à Angular avec code `INVALID_STATE` |
| CA-8 | `trigger_title` reçu alors qu'il n'y a plus de question disponible | Serveur envoie `error` à Angular avec code `NO_MORE_QUESTIONS` |

### Chronomètre

| # | Critère | Résultat attendu |
|---|---|---|
| CA-9 | Le serveur envoie un tick de resynchronisation `timer_tick` toutes les 5 secondes en état `QUESTION_OPEN`, à tous les buzzers connectés et à l'admin connecté (décision #285) | Format : `{ "type": "timer_tick", "remaining_seconds": N }` ; `N` arrondi au supérieur (décision #152). Le premier tick part 5 s après `question_open` ; aucun tick quand il ne reste aucun temps (la question se clôt alors, CA-10) |
| CA-10 | À expiration du chrono en état `QUESTION_OPEN` (aucun buzze en cours), le serveur clôt la question comme en CA-25 : il écrit `QUESTION_CLOSED` (CA-1), puis envoie `timer_end` à tous les buzzers et à Angular, puis les résultats (CA-31, CA-32) (décision #155) | Aucun point n'est attribué et aucune ligne n'est écrite (CA-28) : le résultat de chaque participant est calculé depuis ses scores, sans enregistrement en mémoire des joueurs sans réponse, que rien ne lit. Si l'écriture échoue, rien n'est envoyé et la question reste `QUESTION_OPEN` (décision #150, point 6) |
| CA-11 | **Retiré** (décision #143) — le numéro est conservé. Le chrono est entièrement suspendu en `QUESTION_BUZZED` (CA-12) : il n'y expire jamais, aucun `timer_end` n'y part | Voir CA-12 et CA-25 (temps restant nul) |
| CA-12 | Les `timer_tick` s'arrêtent dès la réception d'un buzze (transition vers `QUESTION_BUZZED`) | Le chrono est entièrement suspendu pendant l'état `QUESTION_BUZZED` : aucune expiration n'y est possible ; le temps restant est mémorisé |
| CA-13 | Les `timer_tick` reprennent après invalidation (retour en `QUESTION_OPEN`) avec le temps restant au moment du buzze : le premier part 5 s après `buzz_unlocked` (décision #285) | Le temps consommé pendant `QUESTION_BUZZED` n'est pas décompté. Un temps restant nul à l'invalidation ne rouvre pas la question : elle est close aussitôt (CA-25) |

### Buzze d'un joueur — `buzz`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-14 | Un buzzer envoie `buzz` en état `QUESTION_OPEN` | Le serveur enregistre le buzze en mémoire (participant, temps de chrono écoulé), passe en `QUESTION_BUZZED`, suspend le chrono. Le temps de chrono écoulé est `time_limit * 1000` moins le temps restant, **hors suspensions** (décision #145). Le premier buzze est le premier message traité par le hub, sans compensation de latence ; des messages simultanés se départagent par l'ordre de traitement de la boucle d'événements (décision #146) |
| CA-15 | Le serveur envoie `buzz_accepted` au buzzer qui a buzzé | Format : `{ "type": "buzz_accepted", "remaining_seconds": 8 }` — `remaining_seconds` est le même temps que celui de `buzz_locked` (CA-16) : restant au moment du buzz, arrondi **au supérieur**, suspendu jusqu'à `buzz_unlocked` (décision #288, qui solde la dette de #284) |
| CA-16 | Le serveur envoie `buzz_locked` à tous les autres buzzers et à Angular | Format : `{ "type": "buzz_locked", "buzzer_username": "quiz_buzzer_03", "participant_order": 3, "participant_name": "Charlie", "remaining_seconds": 8 }` — le participant qui a buzzé s'ajoute au `buzzer_username` (décision #148) ; `remaining_seconds` est le temps restant au moment du buzz, arrondi **au supérieur** comme `buzz_unlocked` (CA-24, décisions #152 et #284) : le chrono est suspendu (#143), c'est le temps qui reprendra à `buzz_unlocked` |
| CA-17 | Buzze reçu alors que l'état n'est pas `QUESTION_OPEN` | Serveur ignore silencieusement, log `WARN` |
| CA-18 | Buzze reçu d'un buzzer dont le participant n'appartient pas à la partie | Serveur ignore silencieusement, log `WARN` |
| CA-19 | Buzze reçu d'un buzzer déjà invalidé sur cette question | Serveur ignore silencieusement, log `WARN` |

### Validation de la réponse orale — `validate_answer`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-20 | Le maître du jeu envoie `validate_answer` depuis Angular en état `QUESTION_BUZZED` | Le serveur calcule les scores, les persiste en base, diffuse les résultats, passe en `QUESTION_CLOSED` |
| CA-21 | `validate_answer` reçu alors que l'état n'est pas `QUESTION_BUZZED` | Serveur envoie `error` à Angular avec code `INVALID_STATE` |

### Invalidation de la réponse orale — `invalidate_answer`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-22 | Le maître du jeu envoie `invalidate_answer` depuis Angular en état `QUESTION_BUZZED` et il reste des joueurs disponibles. Un joueur est **disponible** s'il est un participant dont le buzzer est assigné (US-010 CA-65), connecté au moment de l'invalidation et non invalidé sur cette question (décision #144) | Le joueur buzzeur est marqué en mémoire comme invalidé (`answer: null`, `time_ms: time_limit * 1000`, `points_earned: 0` ; cette valeur n'est qu'affichée dans `question_result_summary` et n'entre dans aucun cumul : rien n'est persisté, CA-27, CA-28, décisions #119, #137, #149), le serveur renvoie en `QUESTION_OPEN`, reprend le chrono, renvoie les `timer_tick` |
| CA-23 | Le serveur envoie `buzz_invalidated` au buzzer invalidé | Format : `{ "type": "buzz_invalidated" }` — le buzzer affiche un écran d'élimination pour cette question |
| CA-24 | Le serveur envoie `buzz_unlocked` à tous les buzzers non invalidés et à Angular | Format : `{ "type": "buzz_unlocked", "remaining_seconds": N }` — les buzzers non invalidés peuvent à nouveau buzzer. `N` est le temps restant arrondi **au supérieur** à la seconde : 10 900 ms donnent 11 (décision #152) |
| CA-25 | Le maître du jeu envoie `invalidate_answer` et il ne reste plus aucun joueur disponible (CA-22 : le dernier joueur connecté et non invalidé vient d'être invalidé ; un participant déconnecté ou sans buzzer ne retient pas la question), ou le temps restant est nul (CA-13) | Équivaut à une expiration : le serveur calcule les scores (0 point pour tous), persiste, diffuse les résultats, passe en `QUESTION_CLOSED` aussitôt, sans repasser en `QUESTION_OPEN` (décisions #143, #144) |
| CA-26 | `invalidate_answer` reçu alors que l'état n'est pas `QUESTION_BUZZED` | Serveur envoie `error` à Angular avec code `INVALID_STATE` |
| CA-26a | Le buzzer qui détient la question (`QUESTION_BUZZED`) se déconnecte (sa connexion se ferme sans qu'une nouvelle prenne sa place) — décisions #282 et #283 | Le hub attend 5 secondes (délai de grâce, constante) sans rien envoyer : le chrono reste suspendu (décision #143), la question reste verrouillée. À l'échéance, si ce buzzer n'est toujours pas connecté, le hub fait comme si le maître avait envoyé `invalidate_answer` (CA-22 à CA-25) : le buzzer est invalidé sur cette question (`time_ms` = `time_limit * 1000`, CA-22), et la question est rouverte avec le temps restant (`buzz_unlocked` aux autres buzzers non invalidés et à Angular) ou close (CA-25) ; pas de `buzz_invalidated` (plus personne à qui l'envoyer), rejoué à sa reconnexion. Un buzzer qui ne détient pas la question, ou dont la connexion est remplacée par une nouvelle (`4004`), ne change rien |
| CA-26b | Le buzzer qui détient la question se reconnecte avant la fin du délai de grâce (CA-26a) — décision #283 | Il garde la question : le délai est sans effet et rien n'est envoyé aux autres buzzers ni à Angular en plus du `buzzer_connected` habituel ; le buzzer reçoit le rejeu de son état (`buzz_accepted`, US-019). S'il se déconnecte de nouveau, un nouveau délai de 5 secondes commence |
| CA-26c | `validate_answer` ou `invalidate_answer` du maître alors que le délai de grâce court (CA-26a) — décision #283 | La décision du maître s'applique comme au CA-20 ou aux CA-22 à CA-25 et annule le délai : le détenteur déconnecté n'est pas invalidé une seconde fois |

### Persistance des scores

| # | Critère | Résultat attendu |
|---|---|---|
| CA-27 | À la validation de la réponse, seul le gagnant est persisté dans `T_GAME_ANSWER_GAA` | Une ligne insérée : réponse `"SPEED_WIN"`, temps de réponse en ms (le temps de chrono écoulé au buzze du gagnant, hors suspensions, CA-14, décision #145), points gagnés (= `points` de la question, sans bonus de rapidité, [VISION.md — Points et classement](../shared/VISION.md#-points-et-classement), décision #119), score cumulé mis à jour |
| CA-28 | En cas d'expiration ou de dernier joueur invalidé, aucune ligne n'est insérée dans `T_GAME_ANSWER_GAA` | Aucun point attribué, scores cumulés inchangés |
| CA-29 | En cas d'erreur SQLite lors de la sauvegarde, le serveur effectue jusqu'à 3 tentatives avec délai exponentiel | **Livré avec US-011 CA-35** (décision #277, qui lève le report de #154) : comme le MCQ, une seule écriture atomique (la ligne du gagnant et `QUESTION_CLOSED`, ou rien), rejouée jusqu'à 3 fois, 100 ms puis 200 ms |
| CA-30 | Après 3 tentatives échouées, la partie passe en `IN_ERROR`, le serveur envoie `error` à Angular avec code `INTERNAL_ERROR` | Log `ERROR` avec détail technique. **Livré avec US-011 CA-36** (décision #277) |

### Résultats diffusés à la fin de la question

| # | Critère | Résultat attendu |
|---|---|---|
| CA-31 | Le serveur envoie `question_result` individuellement à chaque buzzer | Gagnant : `correct_answer`, `correct: true`, points gagnés, score cumulé — Invalidés : `correct_answer`, `correct: false`, `points_earned: 0`, score cumulé inchangé — Non buzzés : `correct_answer`, `correct: false`, `points_earned: 0`, score cumulé inchangé |
| CA-32 | Le serveur envoie `question_result_summary` à Angular | Contient : le gagnant (ou `null`), le détail de tous les joueurs ayant buzzé, **dans l'ordre des buzzes** (décision #153 ; nom, temps de réponse, statut `winner` ou `invalidated`, points gagnés, score cumulé), le classement mis à jour. Le `time_ms` d'un invalidé vaut `time_limit * 1000` (CA-22, décision #149) ; celui du gagnant est son temps de chrono (CA-14). Seul celui du gagnant, persisté, entre dans le temps cumulé (#119, #137) |

### Passage à la question suivante — `trigger_next_question`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-33 | Le maître du jeu envoie `trigger_next_question` depuis Angular en état `QUESTION_CLOSED` | Comportement identique à l'US-011 (CA-30, CA-31), dont la diffusion de `game_completed` après la dernière question (décision #120) |
| CA-34 | `trigger_next_question` reçu alors que l'état n'est pas `QUESTION_CLOSED` | Serveur envoie `error` à Angular avec code `INVALID_STATE` |

### Sortie d'une question SPEED sans buzze

| # | Critère | Résultat attendu |
|---|---|---|
| CA-41 | `trigger_correction` reçu alors que la question courante est de type `SPEED` et que l'état est `QUESTION_OPEN` | Serveur envoie `error` à Angular avec code `INVALID_STATE` ; rien n'est lu ni écrit. La seule sortie d'une SPEED sans buzze est l'expiration du chrono (CA-10) : le maître ne peut pas la clore plus tôt (décision #147). Hors `QUESTION_OPEN`, US-011 CA-28 s'applique déjà |

> Le numéro CA-41 vient après CA-39 : CA-40, le critère de couverture, est retiré et la numérotation le conserve (JALON, § Règle entre l'ordre numérique et le jalon).

### Sécurité et transversalité

| # | Critère | Résultat attendu |
|---|---|---|
| CA-35 | Seul le client authentifié avec le rôle `admin` peut envoyer des messages de pilotage (`trigger_title`, `validate_answer`, `invalidate_answer`, `trigger_next_question`) | Buzzer envoyant un message de pilotage → ignoré silencieusement, log `WARN` |
| CA-36 | Seul un client authentifié avec le rôle `buzzer` peut envoyer `buzz` | Angular envoyant `buzz` → ignoré silencieusement, log `WARN` |
| CA-37 | Le premier message d'un client non authentifié qui n'est pas un `auth` valide ferme la connexion (aligné sur US-009 CA-10 et CA-11, décision #129) | Code de fermeture `4001` avec raison "Invalid token." |
| CA-38 | Tout message avec un `type` inconnu est ignoré | Ignoré silencieusement, log `WARN` |
| CA-39 | Tout message avec un JSON invalide est ignoré | Ignoré silencieusement, log `WARN` |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-40 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-40.

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Extension du schéma de la table `T_GAME_GAM`

Aucune modification de la table `T_GAME_GAM` n'est requise dans cette US. La contrainte `CHECK` sur `GAM_STATUS` a été définie complètement lors de l'US-010, incluant déjà tous les états (`PENDING`, `OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`, `COMPLETED`, `IN_ERROR`).

> **Note :** `QUESTION_TITLE` reste dans la contrainte pour compatibilité avec les questions MCQ (US-011). Il n'est jamais utilisé par les questions SPEED.

### Machine à états complète (MCQ + SPEED)

```
PENDING
  └─► OPEN
        │
        ├─► [question MCQ] QUESTION_TITLE → QUESTION_OPEN → QUESTION_CLOSED
        │
        └─► [question SPEED] QUESTION_OPEN ⇄ QUESTION_BUZZED
                                  │                  │
                                  │ (expiration)     │ (validation, dernier joueur invalidé, temps restant nul)
                                  └────────┬─────────┘
                                           ▼
                                    QUESTION_CLOSED
                                           │
                                           ├─► OPEN  (question suivante)
                                           └─► COMPLETED (dernière question)

IN_ERROR ← depuis tout état en cas d'erreur SQLite après 3 tentatives
```

| Transition | Déclencheur | Condition |
|---|---|---|
| `OPEN → QUESTION_OPEN` | `trigger_title` (admin) — question SPEED détectée | Questions restantes disponibles |
| `QUESTION_OPEN → QUESTION_BUZZED` | `buzz` (buzzer) | État = `QUESTION_OPEN`, joueur éligible |
| `QUESTION_BUZZED → QUESTION_OPEN` | `invalidate_answer` (admin) | Joueurs disponibles restants (CA-22) et temps restant non nul |
| `QUESTION_BUZZED → QUESTION_CLOSED` | `validate_answer` (admin) | État = `QUESTION_BUZZED` |
| `QUESTION_BUZZED → QUESTION_CLOSED` | `invalidate_answer` (admin) | Plus aucun joueur disponible (CA-22) ou temps restant nul |
| `QUESTION_OPEN → QUESTION_CLOSED` | Expiration chrono (serveur) | État = `QUESTION_OPEN`, aucun buzze en cours |
| `QUESTION_CLOSED → OPEN` | `trigger_next_question` (admin) | Questions restantes disponibles |
| `QUESTION_CLOSED → COMPLETED` | `trigger_next_question` (admin) | Dernière question atteinte |
| `* → IN_ERROR` | Serveur | Échec SQLite après 3 tentatives |

### État en mémoire pendant une question SPEED

```javascript
// Structure conceptuelle — réinitialisée à chaque nouvelle question
{
  startedAt: "2026-03-17T14:30:00.000Z",   // horodatage du trigger_title
  currentBuzzer: { sub, username, timeMsAtBuzz },  // null si QUESTION_OPEN ; timeMsAtBuzz = temps de chrono écoulé, hors suspensions
  invalidated: Buzz[],                      // buzzes invalidés sur cette question, dans l'ordre
  remainingMs: number                       // temps restant mémorisé au buzze, repris à l'invalidation
}
```

### Chronomètre — Comportement en QUESTION_BUZZED

```
trigger_title reçu (question SPEED)
  → Démarrage setInterval (tick/5s) + setTimeout (expiration)
  → Diffusion question_open { started_at, time_limit }

buzz reçu
  → clearInterval (tick suspendu)
  → clearTimeout (expiration suspendue)
  → Mémorisation du temps restant (remaining_ms)
  → Transition QUESTION_BUZZED
  → Le chrono est entièrement suspendu : aucune expiration, aucun timer_end possible
    tant que l'état est QUESTION_BUZZED (décision #143)

validate_answer reçu
  → Persistance + résultats + QUESTION_CLOSED
  → (pas de reprise chrono nécessaire)

invalidate_answer reçu, joueurs disponibles restants (CA-22) et remaining_ms > 0
  → Reprise setInterval + setTimeout avec remaining_ms
  → Transition QUESTION_OPEN

invalidate_answer reçu, plus aucun joueur disponible OU remaining_ms = 0
  → Clôture immédiate → QUESTION_CLOSED (0 point pour tous), sans reprise du chrono
```

### Détection du type de question dans `trigger_title`

Le serveur résout le type de la question courante via `GAM_CURRENT_QUESTION_INDEX` et la jointure avec `T_QUIZ_QUESTION_QQN` + `T_QUESTION_QST`. Si `QST_TYPE = 'SPEED'`, le serveur saute `QUESTION_TITLE` et passe directement en `QUESTION_OPEN`. Angular n'a pas besoin de connaître le type — il envoie toujours `trigger_title`.

### Asymétrie des réponses à `trigger_title` — MCQ vs SPEED

**Problème :** Angular envoie le même message `{ "type": "trigger_title" }` pour MCQ et SPEED, mais le serveur répond différemment selon le type détecté. Cette asymétrie doit être gérée côté client.

**Comportement du serveur :**

| Type question | Transition d'état | Message broadcast | Contient |
|---|---|---|---|
| **MCQ** (US-011) | `OPEN → QUESTION_TITLE` | `question_title` | `question_index`, `question_type: "MCQ"`, `title`, `time_limit` |
| **SPEED** (US-012) | `OPEN → QUESTION_OPEN` (skip `QUESTION_TITLE`) | `question_open` | `question_index`, `question_type: "SPEED"`, `title`, `started_at`, `time_limit` |

**Conséquence pour Angular :**

1. **Angular envoie :** `{ "type": "trigger_title" }`
2. **Angular reçoit en retour :** **exactement un des deux messages** suivants (jamais les deux) :
   - `question_title` si la question est MCQ → Angular doit se positionner en état `QUESTION_TITLE` et attendre un `trigger_choices` avant d'afficher les choix
   - `question_open` si la question est SPEED → Angular doit se positionner en état `QUESTION_OPEN` et **démarrer immédiatement le chronomètre** (la valeur `started_at` sert de référence pour la synchronisation)

3. **Angular ne doit PAS :**
   - Attendre une séquence `question_title` → `question_open` pour SPEED (elle ne se produira jamais)
   - Émettre une demande de type de question avant `trigger_title` — la détection est côté serveur
   - Implémenter une boucle d'attente ou un timeout en cas d'absence de `question_title`

**Schéma temporel :**

```
MCQ :
  Angular envoie: trigger_title
  Serveur répond: question_title  ← Angular décale vers QUESTION_TITLE
    [attente trigger_choices]
  Angular envoie: trigger_choices
  Serveur répond: question_choices  ← Angular décale vers QUESTION_OPEN, démarre chrono

SPEED :
  Angular envoie: trigger_title
  Serveur répond: question_open  ← Angular décale vers QUESTION_OPEN, démarre chrono immédiatement
    [aucun message question_title ne sera reçu]
```

**Exemple de gestion côté Angular :**

```typescript
// Dans le gestionnaire WebSocket, Angular doit traiter les deux cas (question_title puis question_choices pour un MCQ, question_open pour une SPEED) :

socket.on('question_title', (msg) => {
  // MCQ uniquement
  this.gameState = 'QUESTION_TITLE';
  this.currentQuestion = msg;
  // Afficher le titre, attendre que le maître clique sur "trigger_choices"
});

socket.on('question_choices', (msg) => {
  // MCQ uniquement : arrive après trigger_choices (US-011 CA-9)
  this.gameState = 'QUESTION_OPEN';
  this.currentQuestion = { ...this.currentQuestion, ...msg };
  this.startTimer(msg.started_at, msg.time_limit);
});

socket.on('question_open', (msg) => {
  // SPEED uniquement : question_type vaut toujours 'SPEED' ; un MCQ n'émet jamais question_open
  this.gameState = 'QUESTION_OPEN';
  this.currentQuestion = msg;
  this.startTimer(msg.started_at, msg.time_limit);
});
```

### Format des messages WebSocket

**Pilotage — Angular → Serveur**

```json
{ "type": "trigger_title" }
{ "type": "validate_answer" }
{ "type": "invalidate_answer" }
{ "type": "trigger_next_question" }
```

**Buzze — Buzzer → Serveur**

```json
{ "type": "buzz" }
```

**Diffusion — Serveur → Tous (buzzers + Angular)**

```json
{
  "type": "question_open",
  "question_index": 2,
  "question_type": "SPEED",
  "title": "Quel est le plus grand océan du monde ?",
  "started_at": "2026-03-17T14:30:00.000Z",
  "time_limit": 15
}
```

```json
{ "type": "timer_tick", "remaining_seconds": 10 }
```

```json
{ "type": "timer_end" }
```

**Accusé buzze — Serveur → Buzzer buzzeur uniquement**

```json
{ "type": "buzz_accepted", "remaining_seconds": 8 }
```

**Blocage — Serveur → Autres buzzers + Angular**

```json
{ "type": "buzz_locked", "buzzer_username": "quiz_buzzer_03", "participant_order": 3, "participant_name": "Charlie", "remaining_seconds": 8 }
```

**Invalidation — Serveur → Buzzer invalidé**

```json
{ "type": "buzz_invalidated" }
```

**Déblocage — Serveur → Buzzers non invalidés + Angular**

```json
{ "type": "buzz_unlocked", "remaining_seconds": 8 }
```

**Résultat individuel — Serveur → Chaque buzzer**

Gagnant :
```json
{
  "type": "question_result",
  "correct_answer": "Paris",
  "correct": true,
  "points_earned": 20,
  "cumulative_score": 55
}
```

Invalidé ou non buzzé :
```json
{
  "type": "question_result",
  "correct_answer": "Paris",
  "correct": false,
  "points_earned": 0,
  "cumulative_score": 35
}
```

**Résultat complet — Serveur → Angular**

```json
{
  "type": "question_result_summary",
  "winner": {
    "participant_order": 3,
    "participant_name": "Charlie",
    "time_ms": 4100,
    "points_earned": 20,
    "cumulative_score": 55
  },
  "buzzers": [
    {
      "participant_order": 1,
      "participant_name": "Alice",
      "status": "invalidated",
      "time_ms": 15000,
      "points_earned": 0,
      "cumulative_score": 45
    },
    {
      "participant_order": 3,
      "participant_name": "Charlie",
      "status": "winner",
      "time_ms": 4100,
      "points_earned": 20,
      "cumulative_score": 55
    }
  ],
  "ranking": [
    { "rank": 1, "participant_name": "Charlie", "cumulative_score": 55, "total_time_ms": 4100 },
    { "rank": 2, "participant_name": "Alice", "cumulative_score": 45, "total_time_ms": 23300 },
    { "rank": 3, "participant_name": "Bob", "cumulative_score": 25, "total_time_ms": 12400 }
  ]
}
```

> **Note :** `buzzers` ne contient que les joueurs ayant effectivement buzzé. Les joueurs n'ayant pas buzzé n'apparaissent pas dans ce tableau (ils apparaissent uniquement dans `ranking`). `buzzers` est rangé dans l'ordre des buzzes (décision #153) : les joueurs invalidés dans l'ordre où ils l'ont été, puis le gagnant, qui est le dernier à avoir buzzé ; `ranking` est rangé par place.
>
> **`time_ms` (décisions #145, #149).** Celui du gagnant est son temps de chrono écoulé au buzze, hors suspensions (CA-14) ; il est persisté (CA-27) et compte dans `total_time_ms`. Celui d'un invalidé vaut `time_limit * 1000` (CA-22, 15000 pour la `time_limit` de 15 s de l'exemple) : c'est une valeur d'affichage, elle n'est persistée nulle part et n'entre dans aucun cumul (le temps SPEED d'un non-gagnant vaut 0 au cumul, #119, #137).

**Erreurs — Serveur → Client émetteur**

```json
{
  "type": "error",
  "code": "INVALID_STATE",
  "message": "This action is not allowed in the current game state."
}
```

### Catalogue des codes d'erreur WebSocket

| Code | Contexte |
|---|---|
| `INVALID_STATE` | Transition d'état non autorisée depuis l'état courant |
| `NO_MORE_QUESTIONS` | `trigger_title` reçu alors que toutes les questions ont été jouées |
| `INVALID_MESSAGE` | Message avec champs manquants ou invalides (émis pour le seul `auth_refresh` sans `token` chaîne, décision #287 ; les autres messages mal formés restent ignorés, US-011 CA-43 réécrit en ce sens, décision #321) |
| `INTERNAL_ERROR` | Erreur SQLite après 3 tentatives — partie passée en `IN_ERROR` |

### Structure des fichiers

Les noms de fichiers se décident à la tranche de code qui les crée. L'emplacement réel est `src/games/` (pilote de la partie `default-game-pilot.ts`, mémoire d'une question `question-answers.ts`, dépôts, `ranking.ts`) et `src/websocket/` (routage `ws-route.ts`, `incoming-message.ts`, chrono de la question, décision #132), en TypeScript, tests `*.test.ts` à côté du code. Les anciens noms `gameWorkflow.js`, `gameTimer.js` et `gameSpeedProcessor.js` ne sont pas ceux du dépôt.

### Constats reportés d'office (décision #150)

Ce que le CDC ne disait pas et qu'aucun client conforme n'observe en jeu : le comportement le plus simple est écrit tel quel, sans CA ajouté.

- **Message de l'autre type de question.** `answer` pendant une SPEED et `buzz` pendant un MCQ (état `QUESTION_OPEN` dans les deux cas) sont ignorés, `WARN`, sans effet. `trigger_choices` pendant une SPEED reçoit `INVALID_STATE` (l'état n'est pas `QUESTION_TITLE`, US-011 CA-13) ; `validate_answer` et `invalidate_answer` pendant un MCQ aussi (l'état n'est pas `QUESTION_BUZZED`, CA-21, CA-26) ; `trigger_correction` pendant une SPEED : CA-41. Le hub doit donc lire le type de la question courante.
- **Dernier joueur invalidé.** `buzz_invalidated` part à chaque invalidation, la dernière comprise (CA-23 est sans condition) ; `buzz_unlocked` ne part pas quand la question se clôt (CA-25) ; les résultats suivent (CA-31, CA-32).
- **`question_result` d'une SPEED.** `correct_answer` est le texte de la bonne réponse tel que la question le stocke (exemple « Paris »), non une lettre (le MCQ porte une lettre, US-011 CA-25) ; il n'y a pas de `player_answer`. `question_result_summary` ne porte pas `correct_answer` : le maître lit la réponse par `GET /api/v1/questions/:id` (JALON, ligne US-005).
- **Buzzers sans participant** (US-010 CA-67). Ils reçoivent `question_open`, `timer_end`, `buzz_locked` et `buzz_unlocked` comme tout buzzer connecté (décision #131, point 2) ; leur `buzz` est ignoré (CA-18).
- **Écritures.** `GAM_STATUS` et `GAM_LAST_UPDATED_AT` s'écrivent ensemble à chaque transition, `QUESTION_BUZZED` et le retour en `QUESTION_OPEN` compris, avec la date du message (celle de l'expiration pour une clôture par le chrono). La question est relue à la validation : un `PUT` pendant la partie change les `points` (comme à la correction MCQ, décision #140).
- **Erreur SQLite.** Sur un message (`buzz`, `validate_answer`, `invalidate_answer`) : l'écriture est rejouée (CA-29) ; après trois échecs la partie passe en `IN_ERROR` et l'admin connecté reçoit `INTERNAL_ERROR` (CA-30, #277), sans fermeture de socket, y compris quand l'émetteur est un buzzer et quand l'écriture est celle de la clôture par le chrono, qui n'a pas d'émetteur. Si l'écriture d'`IN_ERROR` échoue aussi, l'échec ferme la socket de l'émetteur en `1011` (US-009 CA-24) ; pour le chrono, l'exception est rapportée (`internalError`), la partie reste `QUESTION_OPEN`.
- **Hub redémarré** en `QUESTION_OPEN` ou `QUESTION_BUZZED` : la mémoire de la question est vide, un `buzz` est ignoré (`WARN`), `validate_answer` et `invalidate_answer` reçoivent `INVALID_STATE` ; la reprise est US-019 (comme #138, point 9). **Amendé le 2026-12-12 (décision #220 ; livré par #221 hors `question_result`, et par #222 pour le `question_result`)** : un buzzer qui s'authentifie pendant une SPEED sur un hub qui l'a ouverte reçoit `question_open` avec `remaining_seconds` (suspendu en `QUESTION_BUZZED`), puis `buzz_invalidated`, `buzz_accepted` ou `buzz_locked` selon son cas, et en `QUESTION_CLOSED` son `question_result` (perdants : `correct: false`, 0 point) ; sur un hub redémarré, rien de la question, `game_resumed` seul (US-019 CA-31 à CA-38).

---

## 📝 Logging structuré

**Buzze reçu :**

```json
{
  "timestamp": "2026-03-17T14:30:04.000Z",
  "level": "INFO",
  "event": "GAME_BUZZ_RECEIVED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "question_index": 2,
  "participant_order": 3,
  "time_ms": 4100
}
```

**Buzze ignoré :**

```json
{
  "timestamp": "2026-03-17T14:30:04.500Z",
  "level": "WARN",
  "event": "GAME_BUZZ_IGNORED",
  "reason": "Already invalidated",
  "participant_order": 1,
  "game_id": "018e4f5d-0000-7000-8000-000000000001"
}
```

**Transition d'état ([US-022](US-022-logging.md) CA-40, à coder, décision #322) :**

```json
{
  "timestamp": "2026-03-17T14:30:04.000Z",
  "level": "INFO",
  "event": "GAME_QUESTION_STATE_CHANGED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "question_index": 2,
  "new_status": "QUESTION_BUZZED"
}
```

> L'événement `GAME_TIMER_EXPIRED_DURING_BUZZ` est retiré : le chrono est suspendu en `QUESTION_BUZZED`, il n'y expire pas (CA-11, décision #143).

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Machine à états SPEED (`QUESTION_OPEN` ⇄ `QUESTION_BUZZED` → `QUESTION_CLOSED`) | Workflow MCQ (US-011) |
| Détection automatique du type de question dans `trigger_title` | Classement intermédiaire à la demande (US dédiée) |
| Suspension et reprise du chronomètre lors d'un buzze | Upload et gestion des fichiers médias des questions |
| Gestion des buzzes (acceptation, blocage, invalidation successive) | Interface Angular (hors périmètre serveur) |
| Validation et invalidation de la réponse orale par le maître du jeu | Firmware ESP32-S3 |
| Persistance du gagnant uniquement dans `T_GAME_ANSWER_GAA` | Déploiement / CI-CD |
| Résultats individuels par buzzer et résumé complet Angular | |
| Retry x3 sur erreur SQLite avant passage en `IN_ERROR` | |

---

## 🔍 Points de vigilance

### Détection du type de question dans `trigger_title`

La détection du type est effectuée côté serveur lors de la réception de `trigger_title`. Angular envoie toujours le même message, quelle que soit le type de question. C'est le serveur qui adapte le flux (saut de `QUESTION_TITLE` pour SPEED). Cette logique appartient à `gameWorkflow.js` (SRP).

### Race condition buzze / expiration chrono

Identique à la race condition MCQ (réponse / expiration) : un `buzz` et l'expiration du chrono traités dans la même boucle d'événements se suivent dans l'ordre de traitement. Un `buzz` traité avant l'expiration suspend le chrono (l'expiration ne part plus) ; un `buzz` traité après trouve la question close et est ignoré (CA-17). Le chrono étant entièrement suspendu en `QUESTION_BUZZED`, il n'y expire jamais : il n'y a ni `timer_end` à Angular seul ni drapeau `timerExpiredDuringBuzz` (CA-11 retiré, décision #143). Un temps restant nul à l'invalidation clôt la question aussitôt (CA-13, CA-25).

### Suspension et reprise du chrono

Le chrono est suspendu (clearInterval + clearTimeout) dès le buzze. La valeur `remaining_ms` est mémorisée en mémoire. À la reprise (après invalidation), de nouveaux setInterval et setTimeout sont créés avec `remaining_ms`, sauf s'il est nul (clôture, CA-25). Cette logique est isolée du pilote de la partie (SRP). Le temps de chrono écoulé d'un buzze est `time_limit * 1000 − remaining_ms`, hors suspensions (CA-14, décision #145).

### Joueurs disponibles après invalidation

Un joueur est considéré "disponible" s'il est un participant dont le buzzer est assigné (US-010 CA-65), connecté au moment de l'invalidation et non invalidé sur cette question (CA-22, décision #144). Un participant déconnecté ou sans buzzer (US-010 CA-66) ne retient pas la question : quand le dernier joueur connecté est invalidé, elle est close aussitôt, même si un participant déconnecté n'a pas été invalidé. Un participant qui se reconnecte après la clôture ne rouvre rien. Il n'y a pas de limite au nombre de cycles buzze/invalidation, hormis le nombre de joueurs et le temps imparti. La liste des joueurs invalidés est maintenue en mémoire sous forme de liste de buzzes (le `sub`, le participant et le temps, dans l'ordre des invalidations), réinitialisé à chaque nouvelle question.

### Cohérence MCQ / SPEED dans `T_GAME_ANSWER_GAA`

**Asymétrie intentionnelle** (YAGNI, CA-27, CA-28) :

- **MCQ** : une ligne est insérée **par participant**, quel que soit le résultat (correct ou incorrect)
- **SPEED** :
  - Cas 1 — Gagnant identifié (CA-27) : une seule ligne est insérée (le gagnant) avec `answer: "SPEED_WIN"`
  - Cas 2 — Aucun gagnant (CA-28) : **aucune ligne n'est insérée** (timer expiré, tous les joueurs invalidés)

**Conséquence pour la reconstruction du classement** : Les requêtes de classement doivent en tenir compte. L'absence de ligne en SPEED ne signifie pas que le score cumulé est nul, mais que la question s'est terminée sans gagnant ou que seul le gagnant est enregistré. Le temps cumulé d'un participant qui n'a pas gagné une question SPEED n'en compte aucun pour cette question (`0`, décision #119). Le score cumulé d'un participant qui n'apparaît pas dans une question SPEED reste inchangé par rapport à la question précédente.

Cette asymétrie est documentée dans [US-013 — Consultation des résultats d'une partie](US-013-game-results.md#asymetrie-speedmcq-dans-la-liste-questionsanswers) (Point de vigilance : Asymétrie SPEED/MCQ dans la liste `questions[].answers`).

### Extension de la contrainte CHECK sur `GAM_STATUS`

Aucune migration n'est requise pour étendre la contrainte `CHECK`. Le CHECK a été défini complètement lors de l'US-010 et inclut déjà `QUESTION_BUZZED`. Cette approche pragmatique évite les recréations destructives de table lors des migrations successives (SQLite ne supporte pas `ALTER COLUMN`).

### Réutilisation du registre de connexions (US-009)

Le registre `Map<sub, { ws, role, username, connectedAt }>` est utilisé pour identifier l'émetteur des messages `buzz`, `validate_answer`, `invalidate_answer`, diffuser les messages ciblés (`buzz_accepted`, `buzz_locked`, `buzz_invalidated`, `buzz_unlocked`, `question_result`) et résoudre le `participant_order` à partir du `sub` par `GPA_BUZZER_SUB`, lu en base à chaque message (le `Map<sub, participant_order>` du démarrage n'est pas matérialisé, décision #138 ; voir [US-010, CA-65 à CA-67](US-010-game-crud.md#assignation-buzzer--participant-au-démarrage-gpa_buzzer_sub)). Aucune logique de registre n'est dupliquée dans cette US (DRY).
