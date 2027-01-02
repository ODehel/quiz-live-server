# US-013 — Consultation des resultats d'une partie

## Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## User Story

> **En tant qu'** administrateur,
> **je veux** consulter les resultats finaux d'une partie terminee via un endpoint REST,
> **afin de** pouvoir recuperer le classement final meme apres une deconnexion WebSocket ou un crash de l'application Angular.

---

## Motivation

Actuellement, les resultats sont diffuses question par question via WebSocket (`question_result` et `question_result_summary`). Si l'application Angular se reconnecte apres un crash, il n'existe aucun moyen REST de recuperer le classement final d'une partie terminee. Cet endpoint comble ce manque et assure la coherence avec l'architecture REST existante.

---

## Criteres d'acceptance

### Lecture des resultats — `GET /api/v1/games/:id/results`

| # | Critere | Resultat attendu |
|---|---|---|
| CA-1 | Recuperer les resultats d'une partie en statut `COMPLETED` | `200 OK` avec le classement final et le detail par question |
| CA-2 | La reponse contient `game_id`, `quiz_id`, `status`, `ranking` et `questions` | Tous les champs presents |
| CA-3 | Le classement (`ranking`) est trie par score decroissant, puis par temps cumule croissant en cas d'egalite | Le participant avec le score le plus eleve a le `rank` 1 ; a score egal, le plus rapide est classe devant. A egalite de score et de temps cumule, meme `rank` avec saut du rang suivant (1, 1, 3), affichage par `order` croissant (decision #136). Regle commune a tous les classements : [VISION.md — Points et classement](../shared/VISION.md#-points-et-classement) (decision #119) |
| CA-4 | Chaque entree du classement contient `rank`, `order`, `name`, `score`, `total_time_ms` | Tous les champs presents |
| CA-5 | Le detail par question (`questions`) contient `question_id` et `answers` (liste, possiblement vide) | Tous les champs presents ; `answers` peut contenir 0 a N entrees selon le type et le resultat de la question |
| CA-6 | Chaque entree de `answers` contient `participant_order`, `answer`, `time_ms`, `points_earned`, `cumulative_score` | Tous les champs presents ; pour SPEED, `answer` vaut `"SPEED_WIN"` uniquement pour le gagnant |
| CA-7 | Partie en statut autre que `COMPLETED` ou `IN_ERROR` (ex: `PENDING`, `OPEN`) | `409 GAME_NOT_COMPLETED` (**reecrit, decision #297** : une partie `IN_ERROR` a des resultats partiels, CA-17 a CA-20) |
| CA-8 | ID inexistant | `404 NOT_FOUND` |
| CA-9 | ID mal forme | `400 INVALID_UUID` |
| CA-10 | Partie terminee sans reponses (aucune question jouee) | `200 OK` avec classement a score 0. `questions` liste toutes les questions du quiz, chacune avec `answers: []` (decision #273) ; il est vide seulement si le quiz n'a aucune question |

### Resultats partiels d'une partie `IN_ERROR` (decision #297)

| # | Critere | Resultat attendu |
|---|---|---|
| CA-17 | Recuperer les resultats d'une partie en statut `IN_ERROR` | `200 OK`, meme format que CA-1, `status` vaut `"IN_ERROR"` : c'est lui qui dit que les resultats sont partiels. `ranking` suit CA-3 et CA-4, sur les scores enregistres avant l'erreur |
| CA-18 | `questions` d'une partie `IN_ERROR` ne liste que les questions jouees, dans l'ordre du quiz | Toute question avant celle ou la partie s'est arretee, y compris une SPEED sans gagnant (`answers: []`) ; jamais une question qui n'a pas ete posee |
| CA-19 | Question ou la partie s'est arretee | Listee si ses reponses ont ete enregistrees avant l'erreur, absente sinon (voir « Points de vigilance » pour la SPEED sans gagnant) |
| CA-20 | Partie passee en `IN_ERROR` avant toute question enregistree | `200 OK` avec tous les participants a score 0 et `questions` vide, comme CA-10 |

### Resultats d'une partie dont le quiz est supprime (decision #304)

| # | Critere | Resultat attendu |
|---|---|---|
| CA-21 | Recuperer les resultats d'une partie dont le quiz a ete supprime depuis (US-008 CA-39) | `200 OK`, reponse identique a celle d'avant la suppression : classement, questions du quiz dans leur ordre, reponses |

### Securite et transversalite

Voir [Annexe — Criteres de securite transversaux](../shared/SECURITE-TRANSVERSALE.md)

Les criteres suivants s'appliquent a cette route :

| # | Critere | Resultat attendu |
|---|---|---|
| CA-11 | Bearer token (voir annexe CA-Bearer) | Token absent/invalide/expire -> `401 UNAUTHORIZED` |
| CA-12 | Role administrateur (voir annexe CA-Forbidden) | Role insuffisant -> `403 FORBIDDEN` |
| CA-13 | Rate limiting (voir annexe CA-RateLimit) | Depassement -> `429 RATE_LIMIT_EXCEEDED` avec header `Retry-After: 60` |
| CA-14 | Methode HTTP (voir annexe CA-MethodNotAllowed) | Seul `GET` est autorise -> `405 METHOD_NOT_ALLOWED` avec header `Allow: GET` |
| CA-15 | Erreur serveur (voir annexe CA-InternalError) | `500 INTERNAL_SERVER_ERROR` sans details techniques |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-16 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-16.

---

## Endpoint

| Methode | URL | Description | Auth | Code succes |
|---|---|---|---|---|
| `GET` | `/api/v1/games/:id/results` | Recuperer les resultats finaux d'une partie terminee, ou partiels d'une partie en erreur | Bearer (admin) | `200 OK` |

### Headers `Allow`

| URL | Methodes autorisees |
|---|---|
| `/api/v1/games/:id/results` | `GET` |

---

## Format JSON — Reponse `GET /api/v1/games/:id/results`

```json
{
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "quiz_id": "018e4f5c-0000-7000-8000-000000000001",
  "status": "COMPLETED",
  "ranking": [
    { "rank": 1, "order": 1, "name": "Alice", "score": 30, "total_time_ms": 6000 },
    { "rank": 2, "order": 3, "name": "Charlie", "score": 15, "total_time_ms": 7600 },
    { "rank": 3, "order": 2, "name": "Bob", "score": 10, "total_time_ms": 11000 }
  ],
  "questions": [
    {
      "question_id": "018e4f5b-0000-7000-8000-000000000001",
      "answers": [
        {
          "participant_order": 1,
          "answer": "A",
          "time_ms": 3200,
          "points_earned": 10,
          "cumulative_score": 10
        },
        {
          "participant_order": 2,
          "answer": "B",
          "time_ms": 5000,
          "points_earned": 0,
          "cumulative_score": 0
        },
        {
          "participant_order": 3,
          "answer": "A",
          "time_ms": 4100,
          "points_earned": 10,
          "cumulative_score": 10
        }
      ]
    },
    {
      "question_id": "018e4f5b-0000-7000-8000-000000000002",
      "answers": [
        {
          "participant_order": 1,
          "answer": "SPEED_WIN",
          "time_ms": 2800,
          "points_earned": 10,
          "cumulative_score": 20
        }
      ]
    },
    {
      "question_id": "018e4f5b-0000-7000-8000-000000000003",
      "answers": []
    }
  ]
}
```

**Notes sur le format `questions[].answers` selon le type de question :**

- **Question 1 (MCQ)** — `answers` contient **3 entrees** (une par participant) :
  - Participant 1 : reponse correcte (A) → `points_earned: 10`
  - Participant 2 : reponse incorrecte (B) → `points_earned: 0`
  - Participant 3 : reponse correcte (A) → `points_earned: 10`

- **Question 2 (SPEED avec gagnant)** — `answers` contient **1 entree** (le gagnant uniquement) :
  - Participant 1 a buzze le premier et donne la bonne reponse → `answer: "SPEED_WIN"`, `points_earned: 10`
  - Participants 2 et 3 : aucune entree (n'ont pas buzze ou ont ete invalides, leur score cumule inchange)

- **Question 3 (SPEED sans gagnant)** — `answers` est **vide** `[]` :
  - Aucun participant n'a repondu correctement (timer expire, tous invalides, etc.)
  - Tous les participants conservent leur score cumule precedent

---

## Cas de tests — requetes cURL

> **Variables** a definir avant d'executer les commandes :
> ```bash
> BASE_URL=https://localhost:3000
> TOKEN=<votre_token_JWT_admin>       # Obtenu via POST /api/v1/token (US-003)
> TOKEN_BUZZER=<token_JWT_buzzer>     # Token avec role buzzer (pour CA-12)
> GAME_ID=<uuid_partie_completed>    # UUID d'une partie en statut COMPLETED
> ```

### Lecture des resultats — `GET /api/v1/games/:id/results`

**CA-1** — Recuperer les resultats d'une partie terminee -> `200 OK`

```bash
curl -s -w "\n-> HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games/$GAME_ID/results" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-7** — Partie non terminee -> `409 GAME_NOT_COMPLETED`

```bash
# Prerequis : la partie est en statut PENDING ou OPEN
curl -s -w "\n-> HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games/$GAME_ID/results" \
  -H "Authorization: Bearer $TOKEN"
# Attendu : {"status":409,"error":"GAME_NOT_COMPLETED","message":"Results are only available for games that are completed or in error."}
```

**CA-8** — ID inexistant -> `404 NOT_FOUND`

```bash
curl -s -w "\n-> HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games/018e4f5a-0000-7000-8000-000000000000/results" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-9** — ID mal forme -> `400 INVALID_UUID`

```bash
curl -s -w "\n-> HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games/not-a-uuid/results" \
  -H "Authorization: Bearer $TOKEN"
```

### Securite et transversalite

```bash
# CA-11 — Token absent
curl -s -w "\n-> HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games/$GAME_ID/results"
# Attendu : 401 UNAUTHORIZED

# CA-12 — Role insuffisant
curl -s -w "\n-> HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games/$GAME_ID/results" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
# Attendu : 403 FORBIDDEN

# CA-14 — Methode non supportee
curl -s -w "\n-> HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games/$GAME_ID/results" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
# Attendu : 405 METHOD_NOT_ALLOWED avec header Allow: GET
```

---

## Specifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

---

## Catalogue des erreurs

### Codes standards
Voir le [Catalogue centralise des codes d'erreur](error-codes.md#1%EF%B8%8F%E2%83%A3-codes-derreur-standards-transversaux)

### Codes specifiques a cette US

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `GAME_NOT_COMPLETED` | `409` | `"Results are only available for games that are completed or in error."` | La partie n'est ni `COMPLETED` ni `IN_ERROR` |

---

## Perimetre

| Inclus | Exclu |
|---|---|
| Endpoint REST pour recuperer les resultats finaux | Resultats en temps reel (via WebSocket, deja implemente) |
| Classement final trie par score | Pagination des resultats |
| Detail des reponses par question | Modification des resultats |
| Validation du statut (`COMPLETED` ou `IN_ERROR`) | Resultats partiels d'une partie en cours |
| Resultats partiels d'une partie `IN_ERROR` (decision #297) | |

---

## Points de vigilance

### Coherence avec les donnees WebSocket

Les donnees retournees par cet endpoint proviennent de la table `T_GAME_ANSWER_GAA`, la meme source de verite que les messages WebSocket `question_result` et `question_result_summary`. Il n'y a donc aucun risque de divergence.

### Performance

L'endpoint effectue une seule requete pour charger toutes les reponses d'une partie (`findAnswersByGame`), puis construit le classement en memoire. Pour le volume prevu (max 10 participants, max ~50 questions), cette approche est optimale et n'a pas besoin d'index supplementaires.

### Questions listees (decision #273)

Pour une partie `COMPLETED`, `questions` liste **toutes** les questions du quiz, dans l'ordre du quiz (et non par `GAA_QUESTION_ID`, qui n'est pas une position) : une question SPEED sans gagnant y figure avec `answers: []`. Un quiz sans question donne `questions: []` (CA-10).

### Questions jouees d'une partie `IN_ERROR` (decision #297)

Les reponses d'une question et son passage en `QUESTION_CLOSED` sont enregistres ensemble ou pas du tout : une question a toutes ses reponses, ou aucune. Une question est jouee quand son rang est avant `GAM_CURRENT_QUESTION_INDEX`, ou quand des reponses sont enregistrees pour elle. Le statut d'avant l'erreur n'est pas garde : si la partie s'arrete juste apres la cloture d'une SPEED **sans gagnant**, avant le passage a la suivante, rien ne dit que cette question a ete jouee et elle n'est pas listee. Le classement n'en depend pas (aucun point).

### Score final

Le score final de chaque participant est determine par la derniere valeur de `GAA_CUMULATIVE_SCORE` enregistree dans `T_GAME_ANSWER_GAA` pour ce participant. Les reponses sont triees par `GAA_QUESTION_ID` puis `GAA_PARTICIPANT_ORDER`, donc la derniere entree pour un participant represente son score cumule final.

### Asymetrie SPEED/MCQ dans la liste `questions[].answers`

**Difference fondamentale** : Le nombre de lignes dans `T_GAME_ANSWER_GAA` par question depend du type :

- **Questions MCQ** (Multiple Choice Question) : une ligne est inseree **par participant**, quel que soit son resultat (correct ou incorrect). L'array `answers` contient donc autant d'entrees que de participants.
  - Exemple : 3 participants jouent une MCQ → `answers` contient **3 entrees** (une par joueur, avec `answer` = lettre choisie, `points_earned` >= 0)

- **Questions SPEED** : une seule ligne est inseree pour le **gagnant uniquement**. Aucune ligne n'est creee si la question expire ou si le dernier joueur est invalide.
  - Gagnant identifie : l'array `answers` contient **1 entree** avec `answer: "SPEED_WIN"`, `time_ms` = temps depuis le demarrage, `points_earned` = points attribues
  - Aucun gagnant (expiration/tous invalides) : l'array `answers` est **vide** `[]`

**Consequence pour la reconstruction du classement** : Les participants qui n'apparaissent pas dans `answers` d'une question SPEED n'ont pas buzze, n'ont pas repondu, ou ont ete invalides. Leur score cumule reste inchange par rapport a la question precedente.

**Note importante pour les requetes ranking** : Contrairement aux MCQ ou chaque participant a une entree par question, en SPEED seul le gagnant apparait. L'absence de ligne pour un participant dans une question SPEED **ne signifie pas un score nul**, mais une non-participation ou invalidation a cette question specifique.
