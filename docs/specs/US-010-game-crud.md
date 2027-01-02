![Page de couverture — US-010](diagrams/covers/US-010-cover.png)

# US-010 — CRUD des parties

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant qu'** administrateur,
> **je veux** créer, consulter, modifier et supprimer des parties en associant un quiz et des participants,
> **afin de** gérer le cycle de vie complet d'une session de jeu avec les buzzers.

---

## ✅ Critères d'acceptance

### Création — `POST /api/v1/games`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Créer une partie avec un `quiz_id` valide et une liste valide de participants | `201 Created` avec la partie créée (`id`, `quiz_id`, `status`, `created_at`, `last_updated_at`, `participants`) |
| CA-2 | Le statut initial de la partie est `PENDING` | Garanti côté serveur, non fourni par le client |
| CA-3 | L'ID de la partie est un UUIDv7 généré côté Node.js | Format UUID standard (8-4-4-4-12), version 7 |
| CA-4 | L'horodatage `created_at` est en ISO 8601 UTC (millisecondes), généré côté Node.js | Exemple : "2026-03-14T10:00:00.000Z" |
| CA-5 | `quiz_id` doit être un UUID valide | Sinon → `400 INVALID_UUID` |
| CA-6 | `quiz_id` doit référencer un quiz existant en base | Sinon → `404 QUIZ_NOT_FOUND` |
| CA-7 | Il ne peut exister qu'une seule partie active à la fois. Une partie est active quand son statut n'est ni `COMPLETED` ni `IN_ERROR` (`PENDING`, `OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) (décision #117) | Si une partie active existe → `409 ACTIVE_GAME_EXISTS` |
| CA-8 | `participants` doit être un tableau de 1 à 10 éléments | Tableau vide ou plus de 10 éléments → `400 VALIDATION_ERROR` |
| CA-9 | Chaque nom de participant est une chaîne non vide d'au maximum 50 caractères | Sinon → `400 VALIDATION_ERROR` |
| CA-9a | Chaque nom de participant doit être unique au sein d'une partie | Sinon → `400 VALIDATION_ERROR` avec message "Participant name "X" is not unique." |
| CA-10 | Les participants sont insérés dans `T_GAME_PARTICIPANT_GPA` avec leur ordre (1-based) | Garanti par la colonne `GPA_ORDER` |
| CA-11 | Le body ne doit contenir que les champs `quiz_id` et `participants` | Champs inconnus → `400 UNKNOWN_FIELDS` |
| CA-12 | Le `Content-Type` doit être `application/json` | Sinon → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| CA-13 | Body non parseable (JSON tronqué, ou corps vide sous `application/json`) | `400 INVALID_JSON` (décision #321). Un JSON valide qui n'est pas un objet reste `400 INVALID_BODY` (rang 4 ci-dessous) |
| CA-14 | `quiz_id` ou `participants` absent du body | `400 VALIDATION_ERROR` avec message explicite |

### Lecture de la liste — `GET /api/v1/games`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-15 | Récupérer la liste de toutes les parties avec pagination | `200 OK` avec objet paginé (`data`, `page`, `limit`, `total`, `total_pages`) ; chaque partie porte aussi `quiz_name` (décision #304) |
| CA-16 | Aucune partie en base | `200 OK` avec `data: []`, `total: 0`, `total_pages: 0` |
| CA-17 | Tri par date de création décroissante dans le tableau `data` (plus récentes en premier) | Ordre garanti |
| CA-18 | Chaque partie du tableau `data` contient tous les champs enregistrés en base | `id`, `quiz_id`, `status`, `created_at`, `last_updated_at`, `participants` (tableau ordonné) |
| CA-18a | Pagination par défaut : `page=1` et `limit=20` | Si `?page` et `?limit` sont omis, utilise les valeurs par défaut |
| CA-18b | Limite maximale : `limit` ne peut pas dépasser 100 | Sinon → `400 INVALID_PAGINATION` |
| CA-18c | Page et limit doivent être des entiers positifs | `page ≥ 1`, `limit ≥ 1` et `limit ≤ 100`, sinon → `400 INVALID_PAGINATION` |

### Lecture par ID — `GET /api/v1/games/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-19 | Récupérer une partie par son ID | `200 OK` avec tous les champs de la partie |
| CA-20 | ID inexistant | `404 NOT_FOUND` |
| CA-21 | ID mal formé | `400 INVALID_UUID` |

### Modification complète — `PUT /api/v1/games/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-22 | Modifier l'ensemble des participants d'une partie. **Amendé (décision #223)** : seulement sur une partie `PENDING` ; sur une partie d'un autre statut, seule une liste identique à celle stockée (mêmes noms, même ordre) est acceptée | `200 OK` avec la partie mise à jour ; liste différente sur une partie qui n'est pas `PENDING` → `409 GAME_ALREADY_STARTED` |
| CA-23 | Modifier le statut d'une partie vers `COMPLETED` (seule transition de statut permise par `PUT`, CA-25) | `200 OK` avec la partie mise à jour |
| CA-24 | `quiz_id` est immuable — s'il est présent dans le body, il doit correspondre à l'ID en base | Sinon → `400 IMMUTABLE_FIELD` |
| CA-25 | Transition de statut autorisée via `PUT` : `OPEN → COMPLETED`. `PENDING → OPEN` ne passe que par `POST /api/v1/games/:id/start` (CA-59) ; un `status: "OPEN"` envoyé à `PUT` sur une partie `PENDING` est refusé (décision #116) | `OPEN → COMPLETED` : `200 OK` ; `PENDING → OPEN` : `422 INVALID_TRANSITION` |
| CA-26 | Transition `PENDING → COMPLETED` interdite | `422 INVALID_TRANSITION` |
| CA-27 | Toute transition depuis `COMPLETED` est interdite | `422 INVALID_TRANSITION` |
| CA-28 | Toute transition vers `IN_ERROR` via PUT est interdite | `422 INVALID_TRANSITION` |
| CA-29 | Toute transition depuis `IN_ERROR` est interdite | `422 INVALID_TRANSITION` |
| CA-30 | Modification des participants : le tableau remplace entièrement la liste existante (partie `PENDING`, CA-22 amendé, décision #223) | L'ordre et les noms reflètent exactement le nouveau tableau |
| CA-31 | Règles de validation sur `participants` identiques à la création (CA-8, CA-9, CA-9a) | Mêmes codes d'erreur |
| CA-32 | Le body ne doit contenir que les champs `quiz_id` (optionnel), `status` (optionnel) et `participants` (optionnel) | Champs inconnus → `400 UNKNOWN_FIELDS` |
| CA-33 | ID inexistant dans l'URL | `404 NOT_FOUND` |
| CA-34 | ID mal formé dans l'URL | `400 INVALID_UUID` |
| CA-35 | Le `Content-Type` doit être `application/json` | Sinon → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |

### Modification partielle — `PATCH /api/v1/games/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-36 | Modifier le statut seul vers `COMPLETED` (partie `OPEN`). `status: "OPEN"` est refusé comme en CA-25 (décision #116). **Livré par le jalon « ambiance de partie »** (décisions #187 et #189) : seul le statut est modifiable par `PATCH` ; la partie ne change aucun autre champ. **Amendé (décision #301)** : le hub annonce la fin aux buzzers (CA-71) | `200 OK` avec la partie mise à jour ; `PENDING → OPEN` : `422 INVALID_TRANSITION` |
| CA-37 | Modifier un ou plusieurs participants individuellement via `{ "participants": [{ "order": 2, "name": "Nouveau nom" }] }`. **Amendé (décision #224)** : seulement sur une partie `PENDING` ; sur une partie d'un autre statut, seuls des noms identiques aux noms stockés sont acceptés (sans écriture) | `200 OK` avec la partie mise à jour ; nom différent sur une partie qui n'est pas `PENDING` → `409 GAME_ALREADY_STARTED` |
| CA-38 | `order` doit correspondre à un participant existant dans la partie | Sinon → `404 PARTICIPANT_NOT_FOUND` |
| CA-39 | `order` doit être un entier entre 1 et 10 | Sinon → `400 VALIDATION_ERROR` |
| CA-40 | Le nom modifié respecte les mêmes règles que la création (non vide, max 50 chars, unicité au sein de la partie) | Sinon → `400 VALIDATION_ERROR` |
| CA-41 | `quiz_id` est immuable — s'il est présent dans le body, il doit correspondre à l'ID en base | Sinon → `400 IMMUTABLE_FIELD` |
| CA-42 | Les mêmes règles de transition de statut s'appliquent (CA-25 à CA-29). Une partie dans un état de question (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) n'a pas de transition `PATCH` vers `COMPLETED` : `422 INVALID_TRANSITION` (constat reporté, décision #187) | Mêmes codes d'erreur |
| CA-43 | Le body ne doit contenir que les champs `quiz_id` (optionnel), `status` (optionnel) et `participants` (optionnel). **Amendé (décision #224)** : les trois champs sont connus depuis la livraison de CA-37 à 41 (le jalon « ambiance de partie », décision #187, ne connaissait que `status`) | Champs inconnus → `400 UNKNOWN_FIELDS` |
| CA-44 | ID inexistant dans l'URL | `404 NOT_FOUND` |
| CA-45 | ID mal formé dans l'URL | `400 INVALID_UUID` |
| CA-46 | Le `Content-Type` doit être `application/json` | Sinon → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |

### Démarrage — `POST /api/v1/games/:id/start`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-59 | Un `POST /api/v1/games/:id/start` sur une partie en statut `PENDING` passe le statut à `OPEN` | `200 OK` avec la partie mise à jour (`status: "OPEN"`) |
| CA-60 | Le body est ignoré — aucun champ attendu | Body vide `{}` ou absent accepté |
| CA-61 | L'endpoint déclenche le callback `onGameStatusChange("OPEN")` pour notifier la couche WebSocket | `game_state_sync` envoyé aux clients connectés. **Repoussé** (décision #162) : Angular lit la réponse de `/start`. **Réécrit par le jalon « ambiance de partie » (décision #183)** : le démarrage notifie les buzzers par `game_started` (CA-69), non par `game_state_sync` ; l'émission d'un `game_state_sync` à `/start` reste repoussée, sa condition de réouverture étant un client d'un autre genre que ces deux-là |
| CA-62 | Si la partie n'est pas en statut `PENDING`, les mêmes règles de transition s'appliquent (CA-25 à CA-29) | `422 INVALID_TRANSITION` si la transition est interdite |
| CA-63 | ID inexistant | `404 NOT_FOUND` |
| CA-64 | ID mal formé | `400 INVALID_UUID` |
| CA-65 | Au démarrage de la partie, le serveur assigne les buzzers connectés aux participants par ordre de connexion (`connectedAt` croissant ; un buzzer qui s'est reconnecté sans interruption garde sa place et sa première `connectedAt`, US-009 § Registre des connexions, décision #128) | Le N-ième buzzer connecté est assigné au participant d'ordre N. La colonne `GPA_BUZZER_SUB` est mise à jour avec le `sub` (UUIDv7) du buzzer assigné |
| CA-66 | Si moins de buzzers sont connectés que de participants, les participants restants n'ont pas de buzzer assigné | `GPA_BUZZER_SUB` reste `NULL` — ces participants sont traités comme non-connectés pendant la partie |
| CA-67 | Si plus de buzzers sont connectés que de participants, les buzzers excédentaires ne sont pas assignés | Seuls les N premiers buzzers (par ordre de connexion) sont assignés, où N = nombre de participants |
| CA-68 | La réponse de `POST /api/v1/games/:id/start` expose, pour chaque participant, le `buzzer_username` du buzzer assigné (décision #118) | `participants: [{ "order": 1, "name": "Alice", "buzzer_username": "quiz_buzzer_03" }, …]` ; `buzzer_username: null` pour un participant sans buzzer (CA-66). Les réponses des autres routes de parties ne portent pas ce champ. Un `game_state_sync` n'est pas une réponse de route REST : il porte `buzzer_username` par participant (US-019 CA-14, décision #162) |
| CA-69 | **Jalon « ambiance de partie » (décisions #183 et #184).** Une fois la partie passée à `OPEN` et les buzzers assignés (CA-65 à CA-67), le hub envoie `game_started` à **chaque buzzer connecté**, avec ou sans participant, et à personne d'autre (Angular lit la réponse de `/start`) | `{ "type": "game_started", "quiz_name": "…", "question_count": 10, "player_count": 4, "participant_name": "Alice" }` : `quiz_name` est le nom du quiz de la partie, `question_count` le nombre de ses questions, `player_count` le nombre de **participants** de la partie (pas des buzzers assignés). Le message part après l'écriture en base et avant la réponse ; il **n'enchaîne pas** sur la première question (le maître l'ouvre par `trigger_title`) ; il n'est ni rejoué à une reconnexion (`game_resumed`, US-019 CA-17, y répond) ni envoyé quand le démarrage est refusé (CA-62 à CA-64) ; sans buzzer connecté, rien n'est envoyé et la réponse reste `200`. **Amendé (décision #298)** : le message porte aussi `participant_name`, le nom du participant auquel ce buzzer vient d'être assigné, tel que renommé avant le démarrage (CA-37), `null` pour un buzzer sans participant (CA-67) ; c'est le seul champ qui diffère d'un buzzer à l'autre |
| CA-70 | **Décision #299.** Une fois la suppression écrite en base, le hub envoie `game_abandoned` à **chaque buzzer connecté**, avec ou sans participant, et à l'admin connecté (un second onglet admin s'y resynchronise) ; seule une partie démarrée et non terminée (`OPEN`, `QUESTION_*`) le déclenche, jamais une partie `PENDING`, `COMPLETED` ou `IN_ERROR`, ni un `DELETE` refusé (`404`, `400`) | `{ "type": "game_abandoned", "game_id": "<uuid>" }` ; le chrono de la question en cours est arrêté avant l'envoi, donc aucun `timer_tick` ni `timer_end` ne suit ; le message n'est pas rejoué à une reconnexion (après la suppression, `game_state_sync` ne porte aucune partie) ; un buzzer dont l'envoi échoue ne fait pas échouer le `DELETE` (`204`) |
| CA-71 | **Décision #301.** Une fois le passage `OPEN → COMPLETED` écrit en base par `PUT` ou `PATCH` (CA-23, CA-25, CA-36), le hub envoie `game_completed` à **chaque buzzer connecté**, avec ou sans participant, et à lui seul : l'admin, qui a la réponse du `PUT` ou du `PATCH`, n'en reçoit pas | `{ "type": "game_completed", "ranking": [...] }`, le message de la fin normale (même forme, même tri, mêmes ex æquo, décision #136 ; chaque ligne porte `buzzer_username`, `null` sans siège, décision #303), recalculé des scores enregistrés ; rien quand la transition est refusée (`422`, `404`, `400`) ; un buzzer dont l'envoi échoue ne fait pas échouer le `PUT` ni le `PATCH` (`200`) ; le son de fin `GAME_END` n'est pas joué ; un buzzer reconnecté reçoit le même message (US-019 CA-54) |

### Suppression — `DELETE /api/v1/games/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-47 | Supprimer une partie quel que soit son statut | `204 No Content` sans body ; si son quiz était supprimé et qu'elle était la dernière à le porter, il est effacé avec elle (décision #304) |
| CA-48 | La suppression efface en cascade les entrées dans `T_GAME_PARTICIPANT_GPA` | Les participants sont supprimés |
| CA-49 | ID inexistant | `404 NOT_FOUND` |
| CA-50 | ID mal formé | `400 INVALID_UUID` |
| CA-51 | Un body éventuel est ignoré silencieusement | Aucune erreur |

### Garde de suppression des quiz — Implémentation de la protection `QUIZ_IN_USE`

> ⚠️ **Activation de la garde définie en US-008** — Les CA-38 et CA-39 de l'US-008 définissent la garde `QUIZ_IN_USE` qui empêche la suppression d'un quiz référencé par une partie active. Cette US-010, qui introduit les parties et leurs états `PENDING` et `OPEN`, doit **activer cette garde** côté implémentation pour que les CA-38 et CA-39 de l'US-008 soient effectifs.

> **Jalon « préparer ses quiz » ([JALON-preparer-ses-quiz.md](JALON-preparer-ses-quiz.md), décisions #175 et #179).** Aucun CA n'est supprimé ni renuméroté. CA-52 est livré avec `DELETE /api/v1/quizzes/:id` (tranche 3 du jalon) : `403 QUIZ_IN_USE` seulement quand la partie active (`PENDING` comprise, #117) porte ce quiz, et rien n'est alors supprimé. Un quiz que ne portent que des parties `COMPLETED` ou `IN_ERROR` est supprimé et elles restent (US-008 CA-39, décision #304, qui remplace la cascade de #175) ; `204` sans corps, sans compteur. Ordre et autres constats : US-008, « Suppression — constats reportés ».

| # | Critère | Résultat attendu |
|---|---|---|
| CA-52 | La garde `QUIZ_IN_USE` (US-008 CA-38 et CA-39) est activée : suppression d'un quiz avec `DELETE /api/v1/quizzes/:id` échoue si la partie est en état actif (`GAM_STATUS NOT IN ('COMPLETED', 'IN_ERROR')`, cf. [US-011](#dépendance-dimplémentation-avec-us-011)) | `403 FORBIDDEN` avec code `QUIZ_IN_USE` (voir détail en US-008 CA-38) |

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md)

Les critères suivants s'appliquent à toutes les routes de cette US :

| # | Critère | Résultat attendu |
|---|---|---|
| CA-53 | Bearer token (voir annexe CA-Bearer) | Token absent/invalide/expiré → `401 UNAUTHORIZED` |
| CA-54 | Rôle administrateur (voir annexe CA-Forbidden) | Rôle insuffisant → `403 FORBIDDEN` |
| CA-55 | Rate limiting (voir annexe CA-RateLimit) | Dépassement → `429 RATE_LIMIT_EXCEEDED` avec header `Retry-After: 60` |
| CA-56 | Méthode HTTP (voir annexe CA-MethodNotAllowed) | `405 METHOD_NOT_ALLOWED` avec header `Allow` adapté |
| CA-57 | Erreur serveur (voir annexe CA-InternalError) | `500 INTERNAL_SERVER_ERROR` sans détails techniques |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-58 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-58.

### Création — constats reportés (décision #126)

> Constats reportés d'office : le maître du jeu et les buzzers ne passent par aucun de ces cas (administration, entrées qu'aucun client n'envoie). Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté.**

**Ordre des contrôles du `POST`** (le CDC n'en fixe aucun). Les rangs 1 à 7 reprennent les décisions #96, #92, #82, #10 et #101 comme pour les quiz (#124) ; les rangs 8 à 13 jugent la forme des champs, puis le quiz, puis la partie active.

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-53 à 55) |
| 2 | `Content-Type` autre que `application/json` en `utf-8`, ou absent | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` (CA-12) |
| 3 | Corps non parseable | `400 INVALID_JSON` (CA-13) |
| 4 | Corps JSON qui n'est pas un objet (tableau, `null`, nombre, chaîne, booléen) | `400 INVALID_BODY` |
| 5 | `quiz_id` présent et non `null` qui n'est pas une chaîne, puis `participants` présent et non `null` qui n'est pas un tableau | `400 VALIDATION_ERROR` |
| 6 | `quiz_id` manquant ou `null`, puis `participants` manquant ou `null` | `400 VALIDATION_ERROR` (CA-14) |
| 7 | Champ autre que `quiz_id` et `participants` (`id` et `status` compris) | `400 UNKNOWN_FIELDS` (CA-11) |
| 8 | `quiz_id` qui n'est pas un identifiant bien formé | `400 INVALID_UUID` (CA-5) |
| 9 | Moins de 1 ou plus de 10 participants | `400 VALIDATION_ERROR` (CA-8) |
| 10 | Un nom qui n'est pas une chaîne de 1 à 50 caractères | `400 VALIDATION_ERROR` (CA-9) |
| 11 | Un nom répété | `400 VALIDATION_ERROR` (CA-9a) |
| 12 | Quiz inexistant | `404 QUIZ_NOT_FOUND` (CA-6) |
| 13 | Une partie active existe | `409 ACTIVE_GAME_EXISTS` (CA-7) |

**Messages des `400 VALIDATION_ERROR`** (libellés de l'agent, sauf celui de CA-9a qui est normatif) : `Game quiz_id must be a string.` et `Game participants must be an array.` (rang 5), `Game quiz_id is required.` et `Game participants is required.` (rang 6, un seul champ nommé, `quiz_id` d'abord), `Game participants must contain 1 to 10 entries.` (rang 9), `Participant name must be a string of 1 to 50 characters.` (rang 10), `Participant name "X" is not unique.` (rang 11, `X` est le premier nom, dans l'ordre du tableau, déjà vu plus tôt). `null` compte comme manquant (comme #22, #86, #100 et #124). Les messages du `404` et du `409` sont ceux du catalogue.

**CA-13, « body non parseable → `400 INVALID_JSON` »** (décision #321) : le catalogue des codes ([error-codes.md](error-codes.md)) réserve `INVALID_JSON` au corps non parseable et `INVALID_BODY` au JSON valide qui n'est pas un objet ; le CA disait `INVALID_BODY` pour les deux, il est aligné sur le catalogue et sur `POST /api/v1/token` (US-003 CA-11). **Livré** : un gestionnaire d'erreurs commun (`useInvalidJsonErrorHandler`, posé sur le plugin de l'API) traduit `FST_ERR_CTP_INVALID_JSON_BODY` et `FST_ERR_CTP_EMPTY_JSON_BODY` en `400 INVALID_JSON` pour `POST`, `PUT` et `PATCH` de `games/`, comme pour `themes/`, `questions/` et `quizzes/` ; testé sur le serveur assemblé (JSON tronqué, corps vide).

**Autres constats.**
- Les noms de participants sont comparés et stockés tels que reçus : pas de retrait des blancs de bordure, pas de repli de la casse ni des accents (`"Alice"`, `"alice"`, `"Alicé"` et `"Alice "` sont quatre noms), comme la contrainte `UNIQUE (GPA_GAME_ID, GPA_NAME)` de la DDL. Un nom de blancs seuls (`"   "`) n'est pas vide : il est accepté.
- La longueur d'un nom se compte en caractères Unicode (points de code) : `"🦄"` compte pour 1.
- Un élément de `participants` qui n'est pas une chaîne répond `VALIDATION_ERROR` (CA-9), non `INVALID_UUID` comme un élément de `question_ids` d'un quiz.
- `quiz_id` est jugé par sa forme (`8-4-4-4-12`, toute version, décision #1) : l'identifiant d'exemple de CA-6 (`018e4f5a-0000-0000-0000-000000000000`) répond `404`, pas `400`. Il est comparé tel que reçu, casse comprise.
- La partie, ses participants et le contrôle de la partie active (CA-7) s'écrivent dans une seule transaction du dépôt : un échec ne laisse aucune ligne, et deux créations ne peuvent pas être toutes deux acceptées.
- Une partie créée a `last_updated_at: null` (colonne `GAM_LAST_UPDATED_AT`, ajoutée à la DDL ci-dessus : le CDC la renvoyait sans la déclarer), `GAM_CURRENT_QUESTION_INDEX` à `0` et `GPA_BUZZER_SUB` à `NULL` (l'assignation vient avec le démarrage, CA-65 à CA-67).
- Les deux tables sont créées au démarrage par le dépôt SQLite des parties (comme `T_QUIZ_QUZ`), non par `src/database/database.js`, que le hub n'a pas.
- `Allow` de `/api/v1/games` : `GET, POST` (la liste est livrée, voir « Lecture de la liste — constats reportés » ; le tableau « Headers `Allow` par ressource » donne la cible). `/api/v1/games/:id` répond `GET` depuis la lecture par ID (voir « Lecture — constats reportés »), `DELETE` depuis la suppression (voir « Suppression — constats reportés »), `PATCH` depuis la modification du statut (voir « Modification partielle — constats reportés ») et `PUT` depuis la modification complète (voir « Modification complète — constats reportés ») : toute autre méthode y répond `405`, `Allow: GET, PUT, PATCH, DELETE`.
- L'existence du quiz se juge par le port `QuizExistenceChecker` de `games/`, qui enveloppe `QuizRepository.getById` : la lecture du quiz et de ses questions sert ici à répondre oui ou non.

### Lecture — constats reportés (décision #127)

> Constats reportés d'office : seul l'administrateur lit une partie par cette route, avec un identifiant que le hub lui a rendu ; ni le maître du jeu ni un buzzer ne l'appellent avec un identifiant vide, en majuscules ou mal formé. Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté.**

**Ordre des contrôles du `GET /api/v1/games/:id`** (le CDC n'en fixe aucun ; rang 1 comme pour le `POST`, #96 et #92).

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-53 à 55) |
| 2 | Forme de l'identifiant (`8-4-4-4-12`, toute version, décision #1) | `400 INVALID_UUID` (CA-21) |
| 3 | Aucune partie sous cet identifiant | `404 NOT_FOUND` (CA-20) |

**Réponse.** `200` avec les six champs de CA-1 et CA-18 : `id`, `quiz_id`, `status`, `created_at`, `last_updated_at` et `participants`, un tableau trié par `order` croissant dont chaque élément porte `order` et `name`. CA-19 dit « tous les champs de la partie » : ni `GAM_CURRENT_QUESTION_INDEX` ni `GPA_BUZZER_SUB` ne sont rendus (CA-68 réserve `buzzer_username` à `POST /start`). Le statut et `last_updated_at` sont ceux de la base, quel que soit le statut (`COMPLETED` et `IN_ERROR` comprises) ; `last_updated_at` vaut `null` tant que la partie n'a pas été modifiée.

**Message du `404`** : `The requested game was not found.` (le catalogue dit `The requested <resource> was not found.`, `NOT_FOUND` à ressource nommée comme pour les thèmes et les quiz). Le service lève le `NotFoundError` de `common/`.

**Autres constats.**
- L'identifiant est comparé tel que reçu, casse comprise : l'identifiant d'une partie existante écrit en majuscules répond `404`, non `200`. L'identifiant d'exemple de CA-6 (`018e4f5a-0000-0000-0000-000000000000`) est bien formé : `404`, pas `400`.
- Segment vide : `GET /api/v1/games/` est jugé comme un `:id` vide, donc mal formé (`400 INVALID_UUID`), et non comme la liste. `/api/v1/games//` et `/api/v1/games/a/b` répondent le `404` générique (`The requested resource was not found.`). Le texte d'une requête (`?page=2`) est ignoré.
- Conséquence sur les autres méthodes : `POST` sur `/api/v1/games/` (barre finale) répond `405`, `Allow: GET, PUT, PATCH, DELETE`, parce que les routes de lecture, de modification et de suppression captent le segment vide ; `PATCH` (décision #189) et `PUT` (décision #223) y sont jugés comme une modification d'identifiant vide, `400 INVALID_UUID` comme le `GET` et le `DELETE` (testé sur le serveur assemblé) ; `POST` répondait le `404` générique avant cette lecture. `DELETE` y est jugé comme une suppression d'identifiant vide : `400 INVALID_UUID`, comme le `GET`, et non plus `405` (décision #157, testé sur le serveur assemblé).
- `HEAD`, `OPTIONS` et `POST` sur `/api/v1/games/:id` répondent `405`, `Allow: GET, PUT, PATCH, DELETE` (sans `HEAD` ni `OPTIONS`), comme partout (décision #32) : c'est la cible du tableau « Headers `Allow` par ressource ». `PATCH` est livré par `feat(games): update a game with PATCH` (décisions #187 et #189), `PUT` par `feat(games): update a game with PUT` (décision #223) ; un `PUT` sans jeton valide répond `401` avant tout jugement de son `Content-Type`.
- Un identifiant dont l'encodage en pour-cent est invalide (`%E0%A4%A`) reçoit la réponse native de Fastify (`400 FST_ERR_BAD_URL`), avant toute route, comme sur les autres ressources.

### Lecture de la liste — constats reportés (décision #159)

> Constats reportés d'office : seul l'administrateur lit la liste, depuis l'écran des parties d'Angular ; ni le maître du jeu ni un buzzer ne l'appellent. Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté.**

**Ordre des contrôles du `GET /api/v1/games`** (le CDC n'en fixe aucun ; rang 1 comme pour le `POST`, #96 et #92).

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-53 à 55) |
| 2 | `page` et `limit` (entiers positifs écrits en chiffres, `limit` ≤ 100) | `400 INVALID_PAGINATION` (CA-18b, CA-18c) |

**Réponse.** `200` avec l'objet paginé de CA-15 (`data`, `page`, `limit`, `total`, `total_pages`) ; `page` et `limit` valent `1` et `20` quand ils sont omis (CA-18a), comme pour les quiz et les questions. Chaque élément de `data` porte les six champs de CA-1 et CA-18, `id`, `quiz_id`, `status`, `created_at`, `last_updated_at` et `participants`, et `quiz_name`, le nom de son quiz, même supprimé depuis (décision #304 ; la liste seule le porte). `participants` est un tableau trié par `order` croissant dont chaque élément porte `order` et `name`, comme `GET /api/v1/games/:id`. Ni `GAM_CURRENT_QUESTION_INDEX` ni `GPA_BUZZER_SUB` ne sont rendus (CA-68 réserve `buzzer_username` à `POST /start`). Toutes les parties comptent, quel que soit leur statut (`COMPLETED` et `IN_ERROR` comprises). Aucune partie : `200`, `data: []`, `total: 0`, `total_pages: 0` (CA-16).

**Tri (CA-17).** Par `created_at` décroissant. **À égalité de `created_at`, le CDC est muet : le code départage par `id` décroissant** (les identifiants sont des UUIDv7, croissants avec le temps), comme la liste des quiz, ce qui garde l'ordre d'une page à l'autre.

### Suppression — constats reportés (décision #157)

> Constats reportés d'office : seul l'administrateur supprime une partie, par un identifiant que le hub lui a rendu. Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté** : CA-47 à CA-51 sont livrés.

**Ordre des contrôles du `DELETE /api/v1/games/:id`** (le CDC n'en fixe aucun ; rang 1 comme pour le `GET`).

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-53 à 55) |
| 2 | Forme de l'identifiant (`8-4-4-4-12`, toute version, décision #1) | `400 INVALID_UUID` (CA-50) |
| 3 | Aucune partie sous cet identifiant | `404 NOT_FOUND` (CA-49), message `The requested game was not found.` |
| 4 | Suppression | `204 No Content`, sans corps (CA-47) |

- **Quel que soit le statut (CA-47).** `PENDING` (annuler un lobby), `OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED` (abandonner une partie en cours), `COMPLETED` et `IN_ERROR`. La partie supprimée n'est plus active : une nouvelle partie peut être créée (CA-7).
- **Cascade (CA-48).** Les participants de `T_GAME_PARTICIPANT_GPA` et les réponses de `T_GAME_ANSWER_GAA` (`GAA_GAME_ID` déclare lui aussi `ON DELETE CASCADE`) partent avec la partie. Le quiz supprimé qu'elle était la dernière à porter part aussi, dans la même transaction (décision #304). Les clés étrangères reposent sur le réglage par défaut de `better-sqlite3` (actives) : le code n'écrit aucun `PRAGMA foreign_keys`.
- **Corps ignoré (CA-51).** Le corps n'est jamais lu, quel que soit le `Content-Type` annoncé : JSON (même mal formé ou vide), `text/plain`, XML, formulaire ou en-tête vide répondent `204` (décision #308).
- **Ce que le hub oublie.** Supprimer la partie active fait oublier au hub la question qu'il tenait en mémoire (MCQ : les réponses reçues et le drapeau « expiré » ; SPEED : le buzz, les invalidés et le temps couru), avant que la ligne disparaisse. Supprimer une autre partie, une partie terminée par exemple, ne lui fait rien oublier : la question de la partie active reste jouable.
- **Règle du chrono.** Chaque chrono est lancé pour une question, que le hub identifie par sa partie et son index. À son terme, `timer_end` (MCQ) et la clôture d'une SPEED sans buzz n'ont d'effet que si cette partie est la partie active, à cette question, en `QUESTION_OPEN` ; sinon le chrono est ignoré : la question n'est pas expirée ni clôturée et **aucun message** ne part, ni aux buzzers ni à l'admin. Conséquence : une partie abandonnée puis remplacée n'a aucun effet sur la question de la nouvelle partie, même si son chrono arrive à terme après l'ouverture de la première question de la nouvelle partie. Le chrono de la question en cours d'une partie démarrée supprimée est arrêté à la suppression (CA-70, décision #299) ; un chrono déjà dû à cet instant arrive à terme sans rien faire, par la règle ci-dessus.
- **Message de suppression (CA-70, décision #299).** Supprimer une partie démarrée et non terminée (`OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) envoie `game_abandoned` à chaque buzzer connecté et à l'admin connecté. Le chrono de la question en cours est arrêté : aucun `timer_tick` ne suit. Une partie `PENDING` (aucun buzzer n'a reçu `game_started`), `COMPLETED` ou `IN_ERROR` ne déclenche aucun message.
- **Sortie d'une partie bloquée.** `DELETE` est la sortie d'une partie qu'aucun client ne sait terminer : une SPEED que le hub ne sait plus clore après un redémarrage, ou toute partie active qui bloque `POST /api/v1/games` (CA-7).

### Modification partielle — constats reportés (décisions #189 et #224)

> Constats reportés d'office : seul l'administrateur appelle `PATCH`, et aucun client ne l'envoie encore (smokes d'Angular exceptés). Le CDC fixe CA-36 à CA-46, pas l'ordre des contrôles ni le sort d'un corps sans `status` ni `participants`. Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté** ; CA-37 à 41 sont livrés par `feat(games): rename a participant with PATCH` (décision #224), CA-37 et CA-43 amendés. Choix d'Olivier (2026-12-13) : le renommage n'est permis que sur une partie `PENDING`. Le reste du renommage est reporté d'office par l'orchestrateur, aligné sur le `PUT` (#223) et le `POST` (#126), à challenger.

**Ordre des contrôles du `PATCH /api/v1/games/:id`** (celui du `PUT`, #223 : `Content-Type`, identifiant, corps, puis le service). Tous les contrôles précèdent toute écriture : un refus n'écrit rien.

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-53 à 55) |
| 2 | `Content-Type` `application/json` (utf-8) | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` (CA-46) |
| 3 | Forme de l'identifiant (`8-4-4-4-12`, toute version, décision #1) | `400 INVALID_UUID` (CA-45) |
| 4 | Le corps n'est pas un objet JSON | `400 INVALID_BODY`, `Request body must be a JSON object.` |
| 5 | Le premier champ mal typé, dans l'ordre `quiz_id` (chaîne), `status` (chaîne), `participants` (tableau) | `400 VALIDATION_ERROR`, `Game <champ> must be a string.` ou `Game participants must be an array.` (décision #10) |
| 6 | Un champ autre que `quiz_id`, `status` et `participants` (CA-43 amendé) | `400 UNKNOWN_FIELDS`, `Unknown field(s): <noms dans l'ordre du corps>.` |
| 7 | Ni `status` ni `participants` (`{}`, `quiz_id` seul, champs `null`) | `400 VALIDATION_ERROR`, `Game status or participants is required.` |
| 8 | Aucune partie sous cet identifiant | `404 NOT_FOUND` (CA-44) |
| 9 | `quiz_id` différent de celui de la partie (comparé tel que reçu, casse comprise, mal formé compris) | `400 IMMUTABLE_FIELD`, `quiz_id cannot be changed after creation.` (CA-41) |
| 10 | `status` présent : seule `OPEN → COMPLETED` existe | `422 INVALID_TRANSITION`, `Cannot transition from <statut> to <cible>.` (CA-25 à 29, 36, 42) |
| 11 | `participants` présent : la forme des éléments, puis CA-39 et CA-40, dans l'ordre de la liste ci-dessous | `400 VALIDATION_ERROR` |
| 12 | `participants` présent : un `order` (entier de 1 à 10) sans participant dans la partie, le premier dans l'ordre du corps | `404 PARTICIPANT_NOT_FOUND`, `No participant found at order <n> for this game.` (CA-38) |
| 13 | `participants` présent : un nom différent du nom stocké, sur une partie qui n'est pas `PENDING` | `409 GAME_ALREADY_STARTED`, `Participants cannot be changed once the game has started.` (CA-37 amendé) |
| 14 | Écriture | `200` avec la partie, sous la forme de `GET` (CA-36, CA-37) |

**Rang 11, dans cet ordre** (chaque règle est jugée sur toute la liste avant la suivante ; messages de l'agent, sauf ceux de CA-40 repris de la création) :
1. Tableau vide : `Game participants must contain at least one entry.`
2. Un élément qui n'est pas un objet JSON : `Participant must be an object with an order and a name.`
3. Un `order` présent (non `null`) qui n'est pas un entier de 1 à 10 (`0`, `11`, `1.5`, `"2"`, `true`…) : `Participant order must be an integer from 1 to 10.` (CA-39 ; `2.0` est l'entier `2` une fois le JSON lu).
4. Un `name` présent (non `null`) qui n'est pas une chaîne de 1 à 50 caractères (points de code) : `Participant name must be a string of 1 to 50 characters.` (CA-40, règle de la création).
5. Un élément sans `order` ou sans `name` (`null` compte comme absent), ou avec un autre champ : `Participant must be an object with an order and a name.` (un champ mal typé est signalé avant un champ manquant ou inconnu, décision #10).
6. Un `order` donné deux fois, même avec le même nom : `Participant order <n> is not unique.`
7. Un nom répété dans la liste finale (les participants de la partie par `order`, chacun avec son nouveau nom, puis les `order` absents de la partie dans l'ordre du corps) : `Participant name "<nom>" is not unique.`, le message de la création (CA-40, #126). Un échange `Alice ↔ Bob` dans un même corps passe. Un `order` absent de la partie compte dans cette liste : `[{ "order": 9, "name": "<nom d'un participant>" }]` répond ce `400`, avant le `404` du rang 12.

- **Corps sans `status` ni `participants`.** Le rang 6 précède le rang 7 : un corps `{ "extra": true }` répond `UNKNOWN_FIELDS`. `{}`, `{ "quiz_id": "..." }` et `{ "status": null }` répondent `VALIDATION_ERROR` : le CDC dit les trois champs « optionnels » mais ne dit pas ce qu'un `PATCH` sans changement modifie ; il ne modifie rien et est refusé, comme au `PUT` (#223).
- **Renommage (CA-37).** Seuls les participants dont le nom change sont écrits : leurs lignes de `T_GAME_PARTICIPANT_GPA` sont supprimées puis réinsérées avec leur `order` et leur nouveau nom (un `UPDATE` ligne à ligne violerait `UNIQUE (GPA_GAME_ID, GPA_NAME)` dans un échange), avec `GAM_LAST_UPDATED_AT`, dans une transaction ; les autres participants et le statut ne changent pas. Une ligne réinsérée n'a pas de buzzer : seule une partie `PENDING`, qui n'en a aucun, est renommée.
- **Noms identiques aux noms stockés, quel que soit le statut (`PENDING` compris).** `200` avec la partie telle qu'elle est, sans écriture : `last_updated_at` ne change pas (reporté d'office, comme la liste identique du `PUT`). Un corps qui mêle un nom identique et un nom différent n'écrit que le second (`PENDING`) ou répond `409` (autre statut).
- **`status` et `participants` ensemble.** Jugés dans l'ordre du tableau, la transition d'abord. Ils ne réussissent jamais ensemble : le statut ne passe que sur une partie `OPEN`, le renommage que sur une partie `PENDING`. Une partie `OPEN` passée à `COMPLETED` avec ses propres noms est complétée, seul le statut s'écrit ; avec un nom différent, `409` et rien n'est écrit ; une partie `PENDING` répond `422` à `status` avant tout jugement des participants.
- **Noms comparés tels que reçus** (#126) : `"alice"` n'est pas `"Alice"`, ni pour l'unicité ni pour l'identité au nom stocké.
- **Valeur du statut.** Toute chaîne est transmise à la machine : `COMPLETED` sur une partie `OPEN` passe ; toute autre valeur (`OPEN`, `PENDING`, `IN_ERROR`, ou une chaîne qui n'est pas un statut) répond `422 INVALID_TRANSITION`, comme toute demande sur une partie qui n'est pas `OPEN` (`PENDING`, `QUESTION_*`, `COMPLETED`, `IN_ERROR`). Le CDC ne distingue pas un statut inconnu d'un statut interdit.
- **Écriture.** `GAM_STATUS` passe à `COMPLETED` et `GAM_LAST_UPDATED_AT` à la date de l'horloge ; rien d'autre ne change (ni participants, ni buzzers assignés, ni `GAM_CURRENT_QUESTION_INDEX`). La partie n'est plus active : une nouvelle partie peut être créée (CA-7).
- **Aucun message WebSocket (décision #187).** Ni les buzzers ni l'admin ne sont prévenus ; `game_completed` n'est pas émis (lot B). Un renommage n'émet rien non plus (#224) : aucun buzzer n'est assigné avant `/start`. Le pilote relit le statut de la partie active en base à chaque message : une partie `COMPLETED` par `PATCH` n'est plus pilotée, un contrôle du maître (`trigger_title`) répond `INVALID_STATE` (testé sur le hub assemblé).
- **Segment vide.** `PATCH /api/v1/games/` est une modification d'identifiant vide : `400 INVALID_UUID` avec un `Content-Type` JSON, `415` sans.

### Modification complète — constats reportés (décision #223)

> Choix d'Olivier (2026-12-13) : participants modifiables sur une partie `PENDING` seulement, une liste identique étant acceptée ailleurs (CA-22 amendé), statut égal au statut actuel refusé, corps sans `status` ni `participants` refusé. Reportés d'office par l'orchestrateur à la revue, à challenger : une liste identique n'écrit rien, quel que soit le statut, `PENDING` compris ; un `quiz_id` mal formé répond `IMMUTABLE_FIELD` (CA-24 à la lettre). Le reste est reporté d'office, aligné sur le `PATCH` (#189) et le `POST` (#126) : seul l'administrateur appelle `PUT`, aucun client ne l'envoie encore. **Aucun CA n'est ajouté, retiré ni renuméroté** ; CA-22 et CA-30 sont amendés ; CA-22 à CA-35 sont livrés.

**Ordre des contrôles du `PUT /api/v1/games/:id`** (celui du `PATCH`, puis `quiz_id`, la transition et les participants). Tous les contrôles précèdent toute écriture : un refus n'écrit rien.

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-53 à 55) |
| 2 | `Content-Type` `application/json` (utf-8) | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` (CA-35) |
| 3 | Forme de l'identifiant (`8-4-4-4-12`, toute version, décision #1) | `400 INVALID_UUID` (CA-34) |
| 4 | Le corps n'est pas un objet JSON | `400 INVALID_BODY`, `Request body must be a JSON object.` |
| 5 | Le premier champ mal typé, dans l'ordre `quiz_id` (chaîne), `status` (chaîne), `participants` (tableau) | `400 VALIDATION_ERROR`, `Game <champ> must be a string.` ou `Game participants must be an array.` (décision #10) |
| 6 | Un champ autre que `quiz_id`, `status` et `participants` | `400 UNKNOWN_FIELDS`, `Unknown field(s): <noms dans l'ordre du corps>.` (CA-32) |
| 7 | Ni `status` ni `participants` (`{}`, `quiz_id` seul, champs `null`) | `400 VALIDATION_ERROR`, `Game status or participants is required.` |
| 8 | Aucune partie sous cet identifiant | `404 NOT_FOUND` (CA-33) |
| 9 | `quiz_id` différent de celui de la partie (comparé tel que reçu, casse comprise, mal formé compris) | `400 IMMUTABLE_FIELD`, `quiz_id cannot be changed after creation.` (CA-24) |
| 10 | `status` présent : seule `OPEN → COMPLETED` existe | `422 INVALID_TRANSITION` (CA-25 à 29) |
| 11 | `participants` présent : règles de la création, puis liste différente de la liste stockée sur une partie qui n'est pas `PENDING` | `400 VALIDATION_ERROR` avec les messages de la création (CA-31), puis `409 GAME_ALREADY_STARTED` (CA-22 amendé) |
| 12 | Écriture | `200` avec la partie, sous la forme de `GET` |

- **Écriture.** `status` présent (donc `OPEN → COMPLETED`) : `GAM_STATUS` et `GAM_LAST_UPDATED_AT` seuls, comme le `PATCH` ; la liste donnée est forcément celle de la partie, rien d'autre n'est écrit (ni participants, ni buzzers assignés `GPA_BUZZER_SUB`). `participants` différent de la liste stockée sur une partie `PENDING` : la liste est supprimée puis réinsérée avec son ordre 1-based et `GAM_LAST_UPDATED_AT`, dans une transaction (CA-30) ; aucun buzzer n'est assigné avant `/start`. Statut et participants ne sont jamais écrits ensemble : le statut ne passe que sur une partie `OPEN`, la liste ne se remplace que sur une partie `PENDING`. `GAM_LAST_UPDATED_AT` prend la date de l'horloge à chaque écriture.
- **Liste identique sans `status`, quel que soit le statut (`PENDING` compris).** `200` avec la partie telle qu'elle est, sans écriture : `last_updated_at` ne change pas (reporté d'office par l'orchestrateur, à challenger).
- **Valeur du statut.** Comme le `PATCH` : toute chaîne est transmise à la machine ; un `status` égal au statut actuel (`PENDING` sur `PENDING`, `OPEN` sur `OPEN`), `OPEN`, `PENDING`, `IN_ERROR` ou une chaîne inconnue répond `422`, et toute demande sur une partie qui n'est pas `OPEN` (`PENDING`, `QUESTION_*`, `COMPLETED`, `IN_ERROR`).
- **Partie en état de question.** Pas de transition `PUT` vers `COMPLETED` : `422 INVALID_TRANSITION` (comme CA-42, décision #187).
- **Aucun message WebSocket (décision #187).** Une partie `COMPLETED` par `PUT` n'est annoncée à personne ; le pilote relit le statut en base et ne la pilote plus (testé sur le hub assemblé, comme le `PATCH`).
- **`null`.** Un champ `null` compte comme absent (comme #126) : il n'est ni jugé ni transmis.
- **Noms.** Comparés tels que reçus pour l'identité de la liste, comme pour l'unicité (#126) : `"alice"` n'est pas `"Alice"`.
- **Segment vide.** `PUT /api/v1/games/` est une modification d'identifiant vide : `400 INVALID_UUID` avec un `Content-Type` JSON, `415` sans.

---

## 🔀 Machine à états — `GAM_STATUS`

```
               ┌─────────────────────────────────────────────┐
               │           [serveur uniquement]               │
               ▼                                              │
PENDING ──► OPEN ──► COMPLETED          IN_ERROR (statut final)
   │                     │
   │   (interdit)        │ (statut final)
   └──────────────────── ┘
```

| Transition | Via PUT/PATCH | Via serveur | Autorisée |
|---|---|---|---|
| `PENDING → OPEN` | ❌ (`422 INVALID_TRANSITION`, décision #116) | ✅ (`POST /start` seul) | ✅ |
| `OPEN → COMPLETED` | ✅ | ✅ | ✅ |
| `PENDING → COMPLETED` | ❌ | ❌ | ❌ |
| `COMPLETED → *` | ❌ | ❌ | ❌ |
| `* → IN_ERROR` | ❌ | ✅ | Serveur uniquement |
| `IN_ERROR → *` | ❌ | ❌ | ❌ |

> ⚠️ **Machine à états complète** — Cette US-010 définit les états de base du jeu (`PENDING`, `OPEN`, `COMPLETED`, `IN_ERROR`). Cependant, le CHECK SQL inclut dès l'US-010 tous les états documentés (notamment `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) pour éviter des altérations destructives de la table en SQLite. Ces états supplémentaires restent **inutilisés en US-010** et seront progressivement **activés dans US-011** (workflow MCQ) et **US-012** (workflow SPEED). Consultez ces US pour la machine à états complète avec toutes les transitions impliquant les états de questions.

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-010 — CRUD des parties](diagrams/US-010-game-crud.png)

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-010 — CRUD des parties](diagrams/US-010-game-crud-sequence.png)

---

## 🧪 Cas de tests — requêtes cURL

> **Variables** à définir avant d'exécuter les commandes :
> ```bash
> BASE_URL=https://localhost:3000
> TOKEN=<votre_token_JWT_admin>       # Obtenu via POST /api/v1/token (US-003)
> TOKEN_BUZZER=<token_JWT_buzzer>     # Token avec rôle buzzer (pour CA-54)
> QUIZ_ID=<uuid_quiz_existant>        # UUID d'un quiz créé via US-008
> GAME_ID=<uuid_partie_créée>         # Renseigné après CA-1
> ```

### Création — `POST /api/v1/games`

**CA-1** — Créer une partie valide → `201 Created`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "quiz_id": "'$QUIZ_ID'",
    "participants": ["Alice", "Bob", "Charlie"]
  }'
```

**CA-5** — `quiz_id` mal formé → `400 INVALID_UUID`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"quiz_id": "pas-un-uuid", "participants": ["Alice"]}'
```

**CA-6** — `quiz_id` inexistant → `404 QUIZ_NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"quiz_id": "018e4f5a-0000-0000-0000-000000000000", "participants": ["Alice"]}'
```

**CA-7** — Partie active déjà existante → `409 ACTIVE_GAME_EXISTS`

```bash
# Prérequis : une partie active existe déjà (statut ni COMPLETED ni IN_ERROR)
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"quiz_id": "'$QUIZ_ID'", "participants": ["Alice"]}'
# Attendu : {"status":409,"error":"ACTIVE_GAME_EXISTS","message":"A game is already active. Delete it before creating a new one."}
```

**CA-8** — Tableau vide → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"quiz_id": "'$QUIZ_ID'", "participants": []}'
```

**CA-9** — Nom trop long → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"quiz_id": "'$QUIZ_ID'", "participants": ["'"$(python3 -c "print('A'*51)")"']}'
```

### Lecture de la liste — `GET /api/v1/games`

**CA-15** — Lister les parties (page 1, limite par défaut 20) → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-18a** — Paginer : page 2, limit 10

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games?page=2&limit=10" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-18b** — Limit invalide (> 100) → `400 INVALID_PAGINATION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games?limit=101" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-18c** — Page invalide (< 1) → `400 INVALID_PAGINATION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games?page=0" \
  -H "Authorization: Bearer $TOKEN"
```

### Lecture par ID — `GET /api/v1/games/:id`

**CA-19** — Récupérer une partie → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-20** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games/018e4f5a-0000-7000-8000-000000000000" \
  -H "Authorization: Bearer $TOKEN"
```

### Modification complète — `PUT /api/v1/games/:id`

**CA-23 + CA-25** — Passer la partie `OPEN` en `COMPLETED` → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "status": "COMPLETED",
    "participants": ["Alice", "Bob", "Charlie"]
  }'
# Prérequis : partie en statut OPEN
```

**CA-25** — `PENDING → OPEN` via `PUT` → `422 INVALID_TRANSITION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "OPEN", "participants": ["Alice", "Bob", "Charlie"]}'
# Prérequis : partie en statut PENDING
```

**CA-26** — Transition `PENDING → COMPLETED` interdite → `422 INVALID_TRANSITION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "COMPLETED", "participants": ["Alice"]}'
# Prérequis : partie en statut PENDING
```

**CA-24** — `quiz_id` différent → `400 IMMUTABLE_FIELD`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"quiz_id": "018e4f5a-0000-0000-0000-000000000000", "participants": ["Alice"]}'
```

### Modification partielle — `PATCH /api/v1/games/:id`

**CA-37** — Renommer un participant → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"participants": [{"order": 2, "name": "Robert"}]}'
```

**CA-38** — `order` inexistant → `404 PARTICIPANT_NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"participants": [{"order": 9, "name": "Robert"}]}'
# Prérequis : la partie n'a pas de participant en position 9
```

**CA-36** — Modifier le statut seul (`OPEN → COMPLETED`) → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "COMPLETED"}'
# Prérequis : partie en statut OPEN
```

**CA-36** — `PENDING → OPEN` via `PATCH` → `422 INVALID_TRANSITION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "OPEN"}'
# Prérequis : partie en statut PENDING
```

### Démarrage — `POST /api/v1/games/:id/start`

**CA-59** — Démarrer une partie en statut `PENDING` → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games/$GAME_ID/start" \
  -H "Authorization: Bearer $TOKEN"
# Prérequis : partie en statut PENDING
```

**CA-62** — Partie déjà en statut `OPEN` → `422 INVALID_TRANSITION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/games/$GAME_ID/start" \
  -H "Authorization: Bearer $TOKEN"
# Prérequis : partie en statut OPEN (déjà démarrée)
```

### Suppression — `DELETE /api/v1/games/:id`

**CA-47** — Supprimer une partie → `204 No Content`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/games/$GAME_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-49** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/games/018e4f5a-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN"
```

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md) pour tous les cas de test de sécurité.

**Exemples rapides contextualisés à cette US** :

```bash
# CA-53 — Token absent
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games"
# Attendu : 401 UNAUTHORIZED

# CA-54 — Rôle insuffisant
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/games" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
# Attendu : 403 FORBIDDEN
```

Consulter l'annexe pour les autres cas (rate limiting, méthode non supportée, erreur serveur).

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Schéma des tables

Cette US introduit deux nouvelles tables dans `src/database/database.js` :

```sql
CREATE TABLE IF NOT EXISTS T_GAME_GAM
(
    GAM_ID                      TEXT PRIMARY KEY,
    GAM_QUIZ_ID                 TEXT NOT NULL REFERENCES T_QUIZ_QUZ (QUZ_ID),
    GAM_STATUS                  TEXT NOT NULL DEFAULT 'PENDING'
                                    CHECK (GAM_STATUS IN (
                                        'PENDING',
                                        'OPEN',
                                        'QUESTION_TITLE',
                                        'QUESTION_OPEN',
                                        'QUESTION_BUZZED',
                                        'QUESTION_CLOSED',
                                        'COMPLETED',
                                        'IN_ERROR'
                                    )),
    GAM_CURRENT_QUESTION_INDEX  INTEGER NOT NULL DEFAULT 0,
    GAM_CREATED_AT              TEXT NOT NULL,
    GAM_LAST_UPDATED_AT         TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS T_GAME_PARTICIPANT_GPA
(
    GPA_GAME_ID    TEXT    NOT NULL REFERENCES T_GAME_GAM (GAM_ID) ON DELETE CASCADE,
    GPA_NAME       TEXT    NOT NULL,
    GPA_ORDER      INTEGER NOT NULL CHECK (GPA_ORDER BETWEEN 1 AND 10),
    GPA_BUZZER_SUB TEXT    DEFAULT NULL,
    PRIMARY KEY (GPA_GAME_ID, GPA_ORDER),
    UNIQUE (GPA_GAME_ID, GPA_NAME),
    UNIQUE (GPA_GAME_ID, GPA_BUZZER_SUB)
);
```

### Format JSON — Réponse POST (création)

```json
{
  "id": "018e4f5d-0000-7000-8000-000000000001",
  "quiz_id": "018e4f5c-0000-7000-8000-000000000001",
  "status": "PENDING",
  "created_at": "2026-03-14T10:00:00.000Z",
  "last_updated_at": null,
  "participants": [
    { "order": 1, "name": "Alice" },
    { "order": 2, "name": "Bob" },
    { "order": 3, "name": "Charlie" }
  ]
}
```

### Format JSON — Réponse GET (liste avec pagination)

```json
{
  "data": [
    {
      "id": "018e4f5d-0000-7000-8000-000000000001",
      "quiz_id": "018e4f5c-0000-7000-8000-000000000001",
      "quiz_name": "Culture générale",
      "status": "PENDING",
      "created_at": "2026-03-14T10:00:00.000Z",
      "last_updated_at": null,
      "participants": [
        { "order": 1, "name": "Alice" },
        { "order": 2, "name": "Bob" },
        { "order": 3, "name": "Charlie" }
      ]
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 42,
  "total_pages": 3
}
```

### Format JSON — Réponse GET (par ID)

```json
{
  "id": "018e4f5d-0000-7000-8000-000000000001",
  "quiz_id": "018e4f5c-0000-7000-8000-000000000001",
  "status": "PENDING",
  "created_at": "2026-03-14T10:00:00.000Z",
  "last_updated_at": null,
  "participants": [
    { "order": 1, "name": "Alice" },
    { "order": 2, "name": "Bob" },
    { "order": 3, "name": "Charlie" }
  ]
}
```

### Format JSON — Body PUT

```json
{
  "status": "COMPLETED",
  "participants": ["Alice", "Robert", "Charlie"]
}
```

### Format JSON — Body PATCH

Renommer un participant :

```json
{
  "participants": [
    { "order": 2, "name": "Robert" }
  ]
}
```

Modifier le statut seul :

```json
{
  "status": "COMPLETED"
}
```

### Format JSON — Réponse `POST /api/v1/games/:id/start`

```json
{
  "id": "018e4f5d-0000-7000-8000-000000000001",
  "quiz_id": "018e4f5c-0000-7000-8000-000000000001",
  "status": "OPEN",
  "created_at": "2026-03-14T10:00:00.000Z",
  "last_updated_at": "2026-03-14T10:05:00.000Z",
  "participants": [
    { "order": 1, "name": "Alice", "buzzer_username": "quiz_buzzer_03" },
    { "order": 2, "name": "Bob", "buzzer_username": "quiz_buzzer_01" },
    { "order": 3, "name": "Charlie", "buzzer_username": null }
  ]
}
```

---

## 📡 Endpoints

| Méthode | URL | Description | Auth | Code succès |
|---|---|---|---|---|
| `POST` | `/api/v1/games` | Créer une partie | Bearer (admin) | `201 Created` |
| `GET` | `/api/v1/games` | Lister les parties | Bearer (admin) | `200 OK` |
| `GET` | `/api/v1/games/:id` | Récupérer une partie | Bearer (admin) | `200 OK` |
| `PUT` | `/api/v1/games/:id` | Modifier complètement une partie | Bearer (admin) | `200 OK` |
| `PATCH` | `/api/v1/games/:id` | Modifier partiellement une partie | Bearer (admin) | `200 OK` |
| `POST` | `/api/v1/games/:id/start` | Démarrer une partie (`PENDING → OPEN`) | Bearer (admin) | `200 OK` |
| `DELETE` | `/api/v1/games/:id` | Supprimer une partie | Bearer (admin) | `204 No Content` |

### Headers `Allow` par ressource

| URL | Méthodes autorisées |
|---|---|
| `/api/v1/games` | `GET, POST` |
| `/api/v1/games/:id` | `GET, PUT, PATCH, DELETE` |
| `/api/v1/games/:id/start` | `POST` |

Livré à ce jour (décisions #127, #130, #157, #159, #189, #223 et #224) : `/api/v1/games` répond `GET` (la liste) et `POST`, `/api/v1/games/:id` répond `GET`, `PUT` (CA-22 à CA-35), `PATCH` (CA-36 à CA-46 : statut, renommage des participants, `quiz_id`) et `DELETE`, `/api/v1/games/:id/start` répond `POST` : la cible du tableau est atteinte, aucun CA de `PUT` ni de `PATCH` n'est repoussé.

---

## 🔐 Authentification et autorisation

Voir l'[Annexe — Authentification et autorisation](../shared/AUTHENTIFICATION.md) pour le mécanisme JWT, la structure du payload et l'architecture middleware.

Les middlewares `authenticate` et `authorize('admin')` définis en [US-003](US-003-authentication-token.md) sont réutilisés sur toutes les routes de cette US.

---

## 🚨 Catalogue des erreurs

### Codes standards
Voir le [Catalogue centralisé des codes d'erreur](error-codes.md#1️⃣-codes-derreur-standards-transversaux)

### Codes spécifiques à cette US

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `QUIZ_NOT_FOUND` | `404` | `"The requested quiz was not found."` | Quiz référencé inexistant |
| `ACTIVE_GAME_EXISTS` | `409` | `"A game is already active. Delete it before creating a new one."` | Création impossible : une partie active (statut ni `COMPLETED` ni `IN_ERROR`) existe déjà |
| `PARTICIPANT_NOT_FOUND` | `404` | `"No participant found at order <n> for this game."` | Position de participant inexistante (PATCH, CA-38, décision #224) |
| `INVALID_TRANSITION` | `422` | `"Cannot transition from <current> to <target>."` | Transition de statut interdite par la machine à états |
| `GAME_ALREADY_STARTED` | `409` | `"Participants cannot be changed once the game has started."` | `PUT` d'une liste de participants différente de la liste stockée (CA-22 amendé, décision #223), ou `PATCH` d'un nom différent du nom stocké (CA-37 amendé, décision #224), sur une partie qui n'est pas `PENDING` |
| `INVALID_PAGINATION` | `400` | `"Invalid pagination parameters."` | Paramètres `page` ou `limit` invalides (page < 1, limit < 1, limit > 100, ou non-entier) |

---

**Format standard des réponses d'erreur** — Voir [Format standard des réponses d'erreur](error-codes.md#-format-standard-des-réponses-derreur)

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Création d'une partie avec participants | Démarrage automatique via WebSocket (US suivante) |
| Lecture liste et par ID | Scores et réponses par participant (US suivantes) |
| Modification complète (PUT) et partielle (PATCH) | Notifications WebSocket lors des transitions (US suivantes) |
| Suppression avec cascade | Interface Angular |
| Machine à états avec transitions gardées | |
| Statut `IN_ERROR` réservé au serveur | |
| **Activation de la garde `QUIZ_IN_USE`** (définie en US-008 CA-38 et CA-39) — implémentation côté application pour vérifier qu'un quiz ne peut pas être supprimé si une partie active (statut ni `COMPLETED` ni `IN_ERROR`) le référence | |
| **Assignation buzzer → participant** au démarrage de la partie (CA-65 à CA-67) — colonne `GPA_BUZZER_SUB` persistée pour la résolution `sub → participant_order` lors du traitement des réponses et la reprise après crash | |

---

## 🔍 Points de vigilance

### Pagination de l'endpoint `GET /api/v1/games`

L'endpoint de liste `GET /api/v1/games` retourne une réponse paginée pour éviter de charger toutes les parties en mémoire. Les paramètres de pagination sont :

- `page` (défaut : `1`) — Numéro de page, doit être ≥ 1
- `limit` (défaut : `20`) — Nombre de parties par page, doit être entre 1 et 100

La réponse contient :
- `data` — Tableau des parties pour la page actuelle
- `page` — Numéro de page demandé
- `limit` — Limite appliquée
- `total` — Nombre total de parties en base
- `total_pages` — Nombre total de pages

Exemples :
- `GET /api/v1/games` → page 1, limit 20 (défaut)
- `GET /api/v1/games?page=2&limit=50` → page 2, limit 50
- `GET /api/v1/games?limit=101` → erreur `400 INVALID_PAGINATION` (limit > 100)

### Définition anticipée du CHECK sur `GAM_STATUS` — Éviter les recréations destructives

Le CHECK sur `GAM_STATUS` inclut dès l'US-010 **tous les états documentés** dans les US suivantes (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`), bien que cette US n'utilise que `PENDING`, `OPEN`, `COMPLETED`, `IN_ERROR`.

#### Justification

**SQLite limitation** : SQLite ne supporte pas `ALTER COLUMN` ni la modification de contraintes `CHECK` existantes. Toute modification obligerait à :
1. Créer une table temporaire avec la nouvelle définition
2. Copier les données existantes
3. Supprimer l'ancienne table
4. Renommer la temporaire

Cette opération est destructive, complexe et sujette aux erreurs en production.

#### Solution pragmatique

En définissant le CHECK **complètement dès US-010** avec tous les états prévus, les US suivantes (US-011, US-012) peuvent :
- Ajouter des colonnes via `ALTER TABLE ADD COLUMN` (opération simple et safe)
- Utiliser les états définis sans modifier le CHECK
- Éviter toute recréation de table

#### Respect des principes SOLID

- **Évite deux recréations successives de table** lors des migrations US-011 et US-012
- **Respecte YAGNI** : les états sont déjà documentés et nécessaires dans le plan global, ce n'est pas une généralisation prématurée
- **Facilite l'évolution future** sans risque de dérive de données

#### État des transitions

Les états supplémentaires (`QUESTION_TITLE`, `QUESTION_OPEN`, etc.) resteront **inutilisés en US-010** — aucune transition vers eux n'est possible. Ils seront **progressivement activés** (rendus atteignables via des transitions) dans les US suivantes (US-011, US-012).

### Colonne `GAM_CURRENT_QUESTION_INDEX` — Initialisation préventive

La colonne `GAM_CURRENT_QUESTION_INDEX` est ajoutée dès cette US-010 avec une valeur par défaut de `0`, bien qu'elle ne soit utilisée que dans l'US-011 (gestion du flux des questions MCQ).

#### Justification

SQLite ne supporte pas la modification de contraintes `DEFAULT` sur colonnes existantes. Ajouter cette colonne dès l'US-010 évite une migration ultérieure destructive lors de l'implémentation de l'US-011. Cette stratégie pragmatique :
- Évite une recréation de table lors de US-011
- Initialise un état connu et prévisible (`0`)
- Respecte le principe de migration sûre et non-destructive

Les transitions utilisant cette colonne seront **progressivement activées** dans l'US-011.

### Unicité de la partie active

La contrainte de CA-7 est vérifiée côté application avant toute insertion :

```sql
SELECT COUNT(*) FROM T_GAME_GAM WHERE GAM_STATUS NOT IN ('COMPLETED', 'IN_ERROR')
```

Si le résultat est supérieur à 0 → `409 ACTIVE_GAME_EXISTS`.

### Immuabilité de `quiz_id`

Le `quiz_id` est défini à la création et ne peut jamais être modifié. Si le client envoie un `quiz_id` via PUT ou PATCH, il doit être comparé à la valeur en base. Toute divergence → `400 IMMUTABLE_FIELD`. Si identique, il est ignoré silencieusement.

### Remplacement des participants (PUT)

Le PUT remplace intégralement la liste des participants. L'implémentation doit supprimer toutes les entrées existantes de `T_GAME_PARTICIPANT_GPA` pour cette partie, puis réinsérer les nouvelles — **dans la même transaction**.

### Modification individuelle des participants (PATCH)

Le PATCH ne modifie que les participants dont le `order` est fourni. Chaque `order` doit correspondre à un participant existant (`GPA_ORDER` présent en base pour ce `GAM_ID`). L'absence d'un `order` → `404 PARTICIPANT_NOT_FOUND`. Livré par la décision #224 : partie `PENDING` seulement (CA-37 amendé), lignes renommées supprimées puis réinsérées dans une transaction (voir « Modification partielle — constats reportés »).

### Transactions

Toute opération impliquant `T_GAME_GAM` et `T_GAME_PARTICIPANT_GPA` simultanément (création, PUT, renommage par PATCH) doit être effectuée dans une transaction SQLite atomique.

### Suppression en cascade

`T_GAME_PARTICIPANT_GPA` déclare `ON DELETE CASCADE` sur `GPA_GAME_ID`. La suppression d'une partie entraîne automatiquement la suppression de tous ses participants, sans action supplémentaire côté application.

### Assignation buzzer → participant au démarrage (`GPA_BUZZER_SUB`)

Lors de la transition `PENDING → OPEN` (CA-65 à CA-67), le serveur doit assigner les buzzers connectés aux participants de la partie. Cette assignation est **persistée en base** dans la colonne `GPA_BUZZER_SUB` de `T_GAME_PARTICIPANT_GPA` et **chargée en mémoire** dans un `Map<sub, participant_order>` pour une résolution rapide lors du traitement des réponses.

#### Algorithme d'assignation

```
1. Récupérer les buzzers connectés depuis le registre WebSocket (US-009)
   → Filtrer les entrées avec role === "buzzer"
   → Trier par connectedAt croissant (premier connecté = premier assigné) (la `connectedAt` d'une reconnexion est celle de la première connexion, décision #128)

2. Récupérer les participants de la partie depuis T_GAME_PARTICIPANT_GPA
   → Trier par GPA_ORDER croissant

3. Assigner par position :
   → buzzers[0].sub → participant avec GPA_ORDER = 1
   → buzzers[1].sub → participant avec GPA_ORDER = 2
   → ...
   → Jusqu'à min(buzzers.length, participants.length)

4. Persister en base :
   UPDATE T_GAME_PARTICIPANT_GPA
   SET GPA_BUZZER_SUB = ?
   WHERE GPA_GAME_ID = ? AND GPA_ORDER = ?

5. Construire le Map en mémoire :
   participantOrderBySub = Map { sub1 → 1, sub2 → 2, ... }
```

#### Contrainte d'unicité

La contrainte `UNIQUE (GPA_GAME_ID, GPA_BUZZER_SUB)` empêche qu'un même buzzer soit assigné à deux participants différents dans la même partie. La valeur `NULL` est autorisée (participants sans buzzer assigné).

#### Impact sur `game_state_sync`

Le message `game_state_sync` envoyé après le démarrage (CA-61) inclut la liste `connected_buzzers` qui contient les **usernames** des buzzers actuellement connectés (issus du registre WebSocket), et non les noms des participants. Voir [US-019](US-019-game-recovery.md) pour le format complet. Le sync de la réponse à `request_game_state` et celui de l'authentification existent depuis le jalon « partie réelle fiable » ; l'émission à `/start` (CA-61) reste repoussée (décision #162).

#### Impact sur la suppression et le remplacement de partie

Lorsqu'une partie est supprimée (`DELETE /api/v1/games/:id`), les assignations sont automatiquement supprimées via `ON DELETE CASCADE`. Le `Map<sub, participant_order>` en mémoire doit être vidé dans le callback `onGameDeleted()`.

### Nettoyage des ressources en mémoire lors de la suppression d'une partie active

> **Réalisation (décision #157).** Le code ne passe pas par un callback `onGameDeleted()` ni par un arrêt des timers : le service demande au pilote d'oublier la partie (port `GameMemory`, avant la suppression SQL) et chaque chrono porte la partie et la question pour lesquelles il a été lancé, que le pilote compare à la partie active quand il arrive à terme (voir « Suppression — constats reportés »). Un chrono orphelin qui arriverait à terme n'écrit rien : aucune erreur SQLite ne peut en venir. Depuis la décision #299, la suppression arrête aussi le chrono de la question en cours (CA-70). Le test d'intégration demandé plus bas est le test du hub assemblé (`src/games/abandoned-game-hub.test.ts`). Le texte qui suit décrit le besoin ; sa solution (`cleanupTimer()`, callback) n'est pas celle du code.

La suppression d'une partie (`DELETE /api/v1/games/:id`) entraîne la suppression de toutes les données en base (avec cascade). **Cependant**, si une partie est supprimée pendant que des timers sont actifs en mémoire (états `QUESTION_OPEN`, `QUESTION_BUZZED` avec `setInterval`/`setTimeout` en cours d'exécution dans l'orchestrateur), ces timers orphelins continueront de s'exécuter et tenteront de mettre à jour une partie inexistante en base, causant des erreurs SQLite.

#### Problème illustré

Scénario :
1. Partie lancée, quiz en cours → état `QUESTION_OPEN` ou `QUESTION_BUZZED`
2. Un timer est actif : `createGameTimer()` a créé un `setInterval` et un `setTimeout`
3. Admin appelle `DELETE /api/v1/games/:id`
4. ✅ Partie supprimée en base (cascade OK)
5. ❌ Timer orphelin continue de tourner en mémoire
6. ❌ À l'expiration, le timer appelle le callback `onExpire` (ex: `handleSpeedTimerExpire()`)
7. ❌ Ce callback tente `updateGameStatus(db, game.GAM_ID, ...)` → erreur SQLite : clé étrangère n'existe plus

#### Solution

L'implémentation doit signaler la suppression à la couche orchestrateur via un callback `onGameDeleted()` (similaire à `onGameStatusChange()`) qui :

1. **Avant la suppression SQL** : arrête tous les timers en cours via `cleanupTimer()`
2. **Vide l'état en mémoire** : `currentProcessor = null`, `currentSpeedProcessor = null`, `participantNames = null`, `currentQuestion = null`
3. **Puis autorise la suppression SQL** : aucun timer orphelin ne reste en mémoire après cette étape

#### Implémentation technique

- Le callback `onGameDeleted(gameId)` doit être appelé **avant** la suppression SQL dans `deleteGame()`
- La couche WebSocket passe ce callback via l'objet de configuration, similaire à `onGameStatusChange`
- Un test d'intégration doit vérifier qu'aucune erreur SQLite n'est loggée après suppression d'une partie active (timer stoppé avec succès)

### Activation de la garde `QUIZ_IN_USE`

La garde définie dans l'US-008 (CA-38 et CA-39) doit être activée par cette US-010. Lors de l'implémentation du handler `DELETE /api/v1/quizzes/:id` en US-008, un contrôle doit vérifier l'existence d'une partie active :

```sql
SELECT COUNT(*) FROM T_GAME_GAM
WHERE GAM_QUIZ_ID = ?
  AND GAM_STATUS NOT IN ('COMPLETED', 'IN_ERROR')
```

- Si le résultat > 0 → `403 FORBIDDEN` avec code `QUIZ_IN_USE` (voir message exact en US-008 CA-38)
- Si le résultat = 0 → suppression autorisée

> **Timing** : Bien que définie en US-008, cette vérification n'est fonctionnelle qu'après US-010 car la table `T_GAME_GAM` n'existe pas avant.
>
> **Clarification (décision #117)** : une partie active est une partie dont le statut n'est ni `COMPLETED` ni `IN_ERROR`, y compris les états intermédiaires (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`). La même définition vaut pour CA-7, CA-52 et le pilotage WebSocket d'US-011 et US-012 : une seule partie active à la fois, donc aucun `game_id` dans les messages de pilotage. La formulation `GAM_STATUS NOT IN ('COMPLETED', 'IN_ERROR')` couvre tous ces états sans mise à jour du code. Voir [US-011 — Points de vigilance](US-011-mcq-question-workflow.md#dépendance-dimplémentation-avec-us-010-et-clarification-de-la-garde-quiz_in_use).

### Ordre d'implémentation recommandé

> 1. Étendre le schéma : ajouter `T_GAME_GAM` et `T_GAME_PARTICIPANT_GPA` dans `src/database/database.js`
> 2. Créer `src/repositories/gameRepository.js`
> 3. Créer `src/services/gameService.js`
> 4. Créer `src/routes/gameRoute.js` (collection + resource handlers)
> 5. Brancher les handlers dans `src/index.js`
> 6. **Activer la garde `QUIZ_IN_USE` en US-008** : ajouter le contrôle dans le handler `DELETE /api/v1/quizzes/:id` pour vérifier les parties actives

---

