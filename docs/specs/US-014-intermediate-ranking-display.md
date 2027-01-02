# US-014 — Affichage du classement intermédiaire à la demande

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **je veux** afficher le classement à tout moment de la partie (même au milieu d'une question),
> **afin de** montrer la progression aux participants et créer de la dynamique dans l'animation.

> **Amendée le 2026-12-06** (`JALON-ambiance-de-partie.md`, décisions #185 et #186) : le maître déclenche le classement **entre deux questions seulement** (`OPEN`, `QUESTION_CLOSED`) ; chaque ligne porte le `buzzer_username` du buzzer assigné, pour que chaque buzzer reconnaisse la sienne. Les CA-1, 2, 3, 4, 10, 12 et 13 sont réécrits ; CA-15 est repoussé ; aucun CA n'est renuméroté.

---

## ✅ Critères d'acceptance

### Déclenchement du classement — `trigger_intermediate_ranking`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Le maître du jeu envoie `trigger_intermediate_ranking` depuis Angular en état `OPEN` (avant une question) ou `QUESTION_CLOSED` (une question corrigée, avant la suivante) | Le serveur calcule le classement intermédiaire basé sur les scores cumulés à ce jour (question précédente terminée), diffuse `intermediate_ranking` à tous les buzzers et à Angular |
| CA-2 | **Réécrit (décision #185).** Le maître du jeu envoie `trigger_intermediate_ranking` en état `QUESTION_TITLE`, `QUESTION_OPEN` ou `QUESTION_BUZZED` (une question est en cours) | Le serveur envoie `error` à Angular avec code `INVALID_STATE` ; rien n'est diffusé, la question continue (un buzzer armé n'est jamais interrompu) |
| CA-3 | Le message `intermediate_ranking` contient le classement complet (rang, nom, score cumulé, temps total, ordre du participant, `buzzer_username`), dans l'ordre de VISION.md | Données cohérentes avec les scores persistés en base. `participant_order` est porté par chaque ligne de ce message seulement, et `buzzer_username` par chaque ligne de celui-ci et de `game_completed` (décision #303) : `question_result_summary` ne porte ni l'un ni l'autre (décision #186). `buzzer_username` est le username du buzzer assigné au participant (US-010 CA-65, CA-68), `null` pour un participant sans buzzer (CA-66) ; il reste porté si ce buzzer est déconnecté |
| CA-4 | `trigger_intermediate_ranking` reçu alors que la partie est en état `PENDING`, `COMPLETED`, ou `IN_ERROR`, ou qu'aucune partie n'est active (décision #185) | Serveur envoie `error` à Angular avec code `INVALID_STATE` |
| CA-5 | `trigger_intermediate_ranking` reçu alors qu'aucune question n'a encore été jouée (aucune persistance en base) | Le serveur envoie un classement complet incluant tous les participants avec `cumulative_score: 0` et `total_time_ms: 0` pour chacun |

### Calcul du classement intermédiaire

| # | Critère | Résultat attendu |
|---|---|---|
| CA-6 | Le classement est trié d'abord par **score cumulé** (décroissant), puis par **temps total cumulé** (croissant) | Résultat conforme aux règles de départage de [VISION.md — Points et classement](../shared/VISION.md#-points-et-classement) (décision #119) ; ex æquo : même `rank` avec saut (1, 1, 3), affichés par ordre du participant croissant (décision #136) |
| CA-7 | Le classement inclut **tous les participants** de la partie, même ceux avec un score nul | Complétude garantie |
| CA-8 | Les scores cumulés sont calculés exclusivement à partir des données persistées en base (`T_GAME_ANSWER_GAA`), correspondant à la dernière question complètement terminée | Cohérence garantie avec le point de vigilance « Cohérence du classement pendant une question en cours » |
| CA-9 | Le temps total cumulé inclut la somme de tous les `GAA_TIME_MS` pour chaque participant jusqu'à la dernière question terminée | Calcul conforme à la définition dans VISION.md |

### Affichage sur Angular et les buzzers

| # | Critère | Résultat attendu |
|---|---|---|
| CA-10 | Le message `intermediate_ranking` est diffusé à **tous les buzzers connectés**, avec ou sans participant dans la partie | Tous les buzzers connectés reçoivent le classement ; un buzzer non connecté ne reçoit rien à ce moment. **Amendé (décision #295)** : un buzzer qui s'authentifie ensuite, la partie étant dans le même statut et au même rang, reçoit ce classement rejoué (US-019 CA-50 à CA-52) |
| CA-11 | Le message `intermediate_ranking` est également envoyé à **Angular** | Le maître du jeu voit le classement qu'il vient de déclencher |
| CA-12 | **Réécrit (décision #186).** Le contenu du message est identique pour les buzzers et Angular, `buzzer_username` compris | Un buzzer compare le `buzzer_username` de chaque ligne au `username` de son `auth_success` (US-009 CA-6) pour reconnaître la sienne ; un buzzer sans siège ne la trouve nulle part ; fonctionne après une reconnexion |
| CA-13 | La diffusion du classement **ne provoque aucune transition d'état** | La partie reste dans l'état où elle était (`OPEN` ou `QUESTION_CLOSED`) ; le maître enchaîne par `trigger_title` ou `trigger_next_question` comme avant |

### Persistance et reprise

| # | Critère | Résultat attendu |
|---|---|---|
| CA-14 | Le classement intermédiaire est **calculé à la volée**, non persisté en base | Aucune table dédiée requise |
| CA-15 | En cas de crash serveur, le classement est recalculé automatiquement à partir des données persistées en base lors de la reprise | **Repoussé** (reprise après crash, US-019 CA-1 à 9, `DEBTS.md`) ; le classement étant calculé à la volée (CA-14), le maître le redemande après la reprise |

### Logging

| # | Critère | Résultat attendu |
|---|---|---|
| CA-16 | Le déclenchement du classement intermédiaire est loggé au niveau `INFO` avec l'événement `GAME_INTERMEDIATE_RANKING_REQUESTED`, le `game_id`, le `game_status` et le nombre de participants dans le classement (`ranking_size`) | Log structuré conforme à la section « Logging structuré » |

### Sécurité et transversalité

| # | Critère | Résultat attendu |
|---|---|---|
| CA-17 | Seul le client authentifié avec le rôle `admin` peut envoyer `trigger_intermediate_ranking` | Buzzer envoyant ce message → ignoré silencieusement, log `WARN` |
| CA-18 | Tout message reçu d'un client non authentifié est ignoré | Ignoré silencieusement, log `WARN`. **Précisé** (US-009 CA-22, décision #314) : la règle vaut pour un message lu avant l'enregistrement du client ; l'exception est le premier message de la connexion, qui, s'il n'est pas un `auth` valide, ferme la connexion en `4001` (US-009 CA-10, CA-11) |
| CA-19 | Tout message avec un `type` inconnu est ignoré | Ignoré silencieusement, log `WARN` |
| CA-20 | Tout message avec un JSON invalide est ignoré | Ignoré silencieusement, log `WARN` |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-21 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-21.

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Format des messages WebSocket

**Pilotage — Angular → Serveur**

```json
{ "type": "trigger_intermediate_ranking" }
```

**Diffusion — Serveur → Buzzers + Angular**

Le même message part aux buzzers et à Angular. Chaque ligne porte `participant_order` et `buzzer_username` (ci-dessous : Alice a le buzzer `quiz_buzzer_01`).

```json
{
  "type": "intermediate_ranking",
  "ranking": [
    {
      "rank": 1,
      "participant_name": "Alice",
      "participant_order": 1,
      "buzzer_username": "quiz_buzzer_01",
      "cumulative_score": 45,
      "total_time_ms": 8300
    },
    {
      "rank": 2,
      "participant_name": "Charlie",
      "participant_order": 3,
      "buzzer_username": "quiz_buzzer_03",
      "cumulative_score": 30,
      "total_time_ms": 45000
    },
    {
      "rank": 3,
      "participant_name": "Bob",
      "participant_order": 2,
      "buzzer_username": "quiz_buzzer_02",
      "cumulative_score": 25,
      "total_time_ms": 12400
    }
  ]
}
```

**Erreurs — Serveur → Client émetteur**

```json
{
  "type": "error",
  "code": "INVALID_STATE",
  "message": "Intermediate ranking cannot be displayed in the current game state."
}
```

### Catalogue des codes d'erreur WebSocket

| Code | Contexte |
|---|---|
| `INVALID_STATE` | `trigger_intermediate_ranking` reçu dans un état non autorisé (tout état sauf `OPEN` et `QUESTION_CLOSED`) ou sans partie active |

### Réalisation (mise à jour du 2026-12-06)

Le gabarit JavaScript de la version 1.0 est périmé : le hub est en TypeScript et le classement se calcule dans le pilote de partie (`src/games/`), à partir des scores persistés (`participantScores`) et de `rankParticipants` (`ranking.ts`, règle de VISION.md, décision #136). Le déclencheur se branche dans `src/websocket/ws-route.ts` comme les autres messages du maître ; son type rejoint `SENDER_BY_TYPE` (`incoming-message.ts`, rôle `admin`). La forme du code est un choix de la tranche, non observable.

---

## 📝 Logging structuré

**Classement intermédiaire déclenché :**

```json
{
  "timestamp": "2026-03-17T14:35:00.000Z",
  "level": "INFO",
  "event": "GAME_INTERMEDIATE_RANKING_REQUESTED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "game_status": "QUESTION_OPEN",
  "ranking_size": 3
}
```

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Déclenchement du classement par le maître du jeu depuis Angular | Sauvegarde du classement en base de données |
| Diffusion du classement simultanée à tous les buzzers et à Angular | Interface Angular d'affichage du classement |
| Calcul du classement basé sur les règles de scoring et de départage | Affichage sur les écrans des buzzers (firmware ESP32-S3) |
| Gestion du classement quelle que soit l'étape de la question (entre questions ou en cours de question) | Historique des classements intermédiaires |
| | Déploiement / CI-CD |

---

## 🔍 Points de vigilance

### Cohérence du classement pendant une question en cours

Lorsqu'une question est en cours (état `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, ou `QUESTION_CLOSED`), le classement intermédiaire refléte les scores de la **dernière question complètement terminée**. Les réponses collectées pendant la question en cours ne sont pas prises en compte jusqu'à la persistance (fin de question).

### Calcul et performance

Le calcul du classement implique une agrégation SQL sur toutes les réponses persistées (`T_GAME_ANSWER_GAA`). Pour un quiz avec 20 questions et 10 participants (200 lignes), cette requête est très rapide. Aucun index supplémentaire n'est requis au-delà de ceux définis dans les US précédentes.

### Workflow non modifié

L'affichage du classement intermédiaire n'affecte pas la machine à états. Aucun état supplémentaire n'est créé. Le message est envoyé comme une **notification de diffusion**, sans transition d'état.

### Réutilisation du registre de connexions (US-009)

Le registre `Map<sub, { ws, role, username, connectedAt }>` est utilisé pour :
- Vérifier que seul un client authentifié avec le rôle `admin` peut déclencher le classement
- Diffuser le message à tous les buzzers connectés (itération sur le Map)

Aucune logique de registre n'est dupliquée dans cette US (DRY).

### Pas de modification de la machine à états

Cette US **n'ajoute aucun état** à la machine à états. La transition d'état n'est pas modifiée. Le classement est un **événement de diffusion non-bloquant** qui coexiste avec l'état courant.

---

## 📅 Historique des révisions

| Version | Date | Description |
|---|---|---|
| 1.0 | 2026-03-26 | Version initiale — complète la feature mentionnée dans VISION.md |
| 1.1 | 2026-03-26 | Correction post-relecture : reformulation CA-2 (diffusion parallèle), suppression état mémoire (CA-8), CA-5 tranché (classement complet avec scores à 0), correction nommage table GPT→GPA, ajout `participant_order`, ajout CA-16 logging, renumérotation CA |
| 1.2 | 2026-12-06 | Jalon « ambiance de partie » : déclenchement entre deux questions seulement (CA-1, 2, 4, 13), `participant_order` et `buzzer_username` par ligne (CA-3, 10, 12), CA-15 repoussé, gabarit JavaScript remplacé |

