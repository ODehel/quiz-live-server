![Page de couverture — US-008](diagrams/covers/US-008-cover.png)

# US-008 — CRUD des quiz

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant qu'** administrateur,
> **je veux** pouvoir créer, lister, modifier et supprimer des quiz (ensembles ordonnés de questions),
> **afin de** les sélectionner lors de la création d'une partie.

---

## ✅ Critères d'acceptance

### Création — `POST /api/v1/quizzes`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Créer un quiz avec un nom valide et au moins 10 questions | `201 Created` avec le quiz créé (`id`, `name`, `question_count`, `created_at`, `last_updated_at: null`) |
| CA-2 | Le nom est normalisé avant validation (trim + collapse des espaces multiples) | `"  Mon   quiz  " → "Mon quiz"` |
| CA-3 | Le nom doit respecter la regex `/^[\p{Lu}][\p{L}\p{N} '\-]{1,38}[\p{L}\p{N}]$/u` | Entre 3 et 40 caractères, commence par une majuscule, finit par une lettre ou un chiffre. Sinon → `400 VALIDATION_ERROR` |
| CA-4 | L'unicité du nom est insensible à la casse, lettres accentuées comprises, mais pas aux accents (décision #319, même règle que les thèmes, #318) | `"Culture générale"` existe → `"CULTURE GÉNÉRALE"` retourne `409 QUIZ_ALREADY_EXISTS`, `"Culture generale"` retourne `201` |
| CA-5 | `question_ids` doit être un tableau d'au moins 10 éléments | Moins de 10 éléments → `400 VALIDATION_ERROR` |
| CA-6 | `question_ids` ne doit pas contenir de doublons | Doublon détecté → `400 VALIDATION_ERROR` |
| CA-7 | Chaque `question_id` doit être un UUID valide | Sinon → `400 INVALID_UUID` |
| CA-8 | Chaque `question_id` doit référencer une question existante en base | Sinon → `404 QUESTION_NOT_FOUND` |
| CA-9 | L'ordre des questions reflète exactement l'ordre du tableau `question_ids` | Garanti par la colonne `QQN_ORDER` |
| CA-10 | L'ID du quiz est un UUIDv7 généré côté Node.js | Format UUID standard (8-4-4-4-12) |
| CA-11 | Les horodatages sont en ISO 8601 UTC, générés côté Node.js | `created_at` rempli, `last_updated_at` à `null` |
| CA-12 | Le body ne doit contenir que les champs `name` et `question_ids` | Champs inconnus → `400 UNKNOWN_FIELDS` |
| CA-13 | Le `Content-Type` doit être `application/json` | Sinon → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| CA-14 | Body non parseable (JSON tronqué, ou corps vide sous `application/json`) | `400 INVALID_JSON` (décision #321). Un JSON valide qui n'est pas un objet reste `400 INVALID_BODY` (rang 4 ci-dessous) |

### Lecture de la liste — `GET /api/v1/quizzes`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-15 | Récupérer la liste de tous les quiz avec pagination | `200 OK` avec objet `{ data, page, limit, total, total_pages }` |
| CA-16 | Aucun quiz en base | `200 OK` avec `{ "data": [], "page": 1, "limit": 20, "total": 0, "total_pages": 0 }` |
| CA-17 | Tri par date de création décroissante (plus récents en premier) | Ordre garanti |
| CA-18 | Filtrage optionnel par nom (paramètre `?name=...`, recherche insensible à la casse, contient) | Seuls les quiz dont le nom contient la chaîne sont retournés |
| CA-19 | Chaque quiz retourné contient : `id`, `name`, `created_at`, `last_updated_at` et `question_summary` | `question_summary` : total + décompte par niveau et par type (`MCQ` / `SPEED`) |
| CA-20 | Paramètres de pagination par défaut : `page=1`, `limit=20` | Appliqués si non fournis |
| CA-21 | Le paramètre `limit` est plafonné à `100` | `limit=200` → `400 INVALID_PAGINATION` |
| CA-22 | Paramètres de pagination invalides (négatifs, zéro, non numériques) | `400 INVALID_PAGINATION` |
| CA-23 | Page au-delà du total | `200 OK` avec `data: []` et métadonnées correctes |

### Lecture par ID — `GET /api/v1/quizzes/:id`

> 🔄 **Ajout ultérieur** — Initialement exclu par YAGNI (US-008), cet endpoint est nécessaire pour :
> - Valider l'existence du quiz lors de la création d'une partie (US-010)
> - Récupérer les questions ordonnées pour l'affichage du quiz au maître du jeu (US-011)

| # | Critère | Résultat attendu |
|---|---|---|
| CA-24 | Récupérer un quiz par son ID | `200 OK` avec le quiz complet (id, name, question_ids ordonnées, created_at, last_updated_at) |
| CA-25 | ID inexistant | `404 NOT_FOUND` |
| CA-26 | ID mal formé | `400 INVALID_UUID` |

### Modification complète — `PUT /api/v1/quizzes/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-27 | Modifier un quiz avec un nom valide et une liste valide de questions | `200 OK` avec le quiz mis à jour, `last_updated_at` mis à jour |
| CA-28 | Modifier le nom seul (sans changer les questions) est autorisé | `200 OK` |
| CA-29 | Toutes les règles de validation du POST s'appliquent (nom, question_ids, doublons, UUID, existence) | Mêmes codes d'erreur |
| CA-30 | La liste de questions remplace entièrement l'ancienne liste | L'ordre et le contenu reflètent exactement le nouveau tableau `question_ids` |
| CA-31 | Si les données envoyées sont identiques à l'existant | `200 OK` avec le quiz inchangé, `last_updated_at` **non modifié** |
| CA-32 | L'ID peut être présent dans le body ; s'il l'est, il doit correspondre à l'URL | Sinon → `400 ID_MISMATCH` |
| CA-33 | ID inexistant dans l'URL | `404 NOT_FOUND` |
| CA-34 | ID mal formé dans l'URL | `400 INVALID_UUID` |
| CA-35 | Le `Content-Type` doit être `application/json` | Sinon → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| CA-35a | **Ajouté (décision #317).** Modifier le quiz de la partie active (`PENDING` comprise, #117) | `409 QUIZ_IN_USE`, rien n'est écrit ; une requête identique reste en `200` (CA-31) |

### Suppression — `DELETE /api/v1/quizzes/:id`

> ⚠️ **Garde d'intégrité avec parties actives** — Les CA-38 et CA-39 définissent une règle métier : un quiz ne peut être supprimé que s'il n'est pas associé à une partie active (statut ni `COMPLETED` ni `IN_ERROR`, décision #117). `T_GAME_GAM` existe depuis US-010 ; le contrôle `QUIZ_IN_USE` (US-010 CA-52) est livré avec ce `DELETE`, par la tranche 3 de [JALON-preparer-ses-quiz.md](JALON-preparer-ses-quiz.md) (décisions #175 et #179).

| # | Critère | Résultat attendu |
|---|---|---|
| CA-36 | Supprimer un quiz non référencé par une partie active | `204 No Content` sans body |
| CA-37 | La suppression d'un quiz qu'aucune partie n'a joué efface ses entrées dans `T_QUIZ_QUESTION_QQN` (par le code, dans la transaction de la suppression, décision #175 ; **amendé, décision #304** : un quiz joué garde les siennes, CA-39) | Les liaisons quiz-questions sont supprimées |
| CA-38 | Supprimer un quiz référencé par une partie dont l'état n'est ni `COMPLETED` ni `IN_ERROR` (partie active, décision #117) | `403 FORBIDDEN` avec code `QUIZ_IN_USE` |
| CA-39 | Supprimer un quiz référencé uniquement par des parties en état `COMPLETED` ou `IN_ERROR` (**réécrit, décision #304**, qui remplace la cascade de #175) | `204 No Content`. Le quiz n'existe plus pour l'administrateur : absent de la liste et de son total, `404 NOT_FOUND` en lecture, modification et seconde suppression, `404 QUIZ_NOT_FOUND` à la création d'une partie ; son nom est libre. Ses parties terminées restent, avec leurs participants, leurs réponses et leurs résultats complets (US-013 CA-21) |
| CA-40 | ID inexistant | `404 NOT_FOUND` |
| CA-41 | ID mal formé | `400 INVALID_UUID` |
| CA-42 | Un body éventuel est ignoré silencieusement | Aucune erreur |

### Garde de suppression des questions (implémentation transversale — dépend de US-005)

> ⚠️ **Dépendance d'implémentation** — Ces critères modifient le comportement de `DELETE /api/v1/questions/:id` défini dans **[US-005 — CRUD de base des questions](US-005-crud-questions.md)**. Ils doivent être implémentés **après** US-005, en ajoutant une vérification dans le handler de suppression de questions existant.

| # | Critère | Résultat attendu |
|---|---|---|
| CA-43 | Suppression d'une question appartenant à au moins un quiz | `409 QUESTION_IN_QUIZ` avec message `"Cannot delete this question: it belongs to one or more quizzes."` |
| CA-44 | Suppression d'une question n'appartenant à aucun quiz | `204 No Content` (comportement inchangé, US-005) ; sauf une question qui a des réponses enregistrées dans une partie : `409 QUESTION_IN_GAME` (US-005 CA-44a, décision #177) |

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md)

Les critères suivants s'appliquent à toutes les routes de cette US :

| # | Critère | Résultat attendu |
|---|---|---|
| CA-45 | Bearer token (voir annexe CA-Bearer) | Token absent/invalide/expiré → `401 UNAUTHORIZED` |
| CA-46 | Rôle administrateur (voir annexe CA-Forbidden) | Rôle insuffisant → `403 FORBIDDEN` |
| CA-47 | Rate limiting (voir annexe CA-RateLimit) | Dépassement → `429 RATE_LIMIT_EXCEEDED` avec header `Retry-After: 60` |
| CA-48 | Méthode HTTP (voir annexe CA-MethodNotAllowed) | `405 METHOD_NOT_ALLOWED` avec header `Allow` adapté |
| CA-49 | Erreur serveur (voir annexe CA-InternalError) | `500 INTERNAL_SERVER_ERROR` sans détails techniques |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-50 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-50.

---

### Création — constats reportés (décision #124)

> Constats reportés d'office : le maître du jeu et les buzzers ne passent par aucun de ces cas (administration, entrées qu'aucun client n'envoie). Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté.**

**Ordre des contrôles du `POST`** (le CDC n'en fixe aucun). Les rangs 1 à 7 reprennent les décisions #96, #92, #82, #10 et #101 ; les rangs 8 à 13 suivent l'ordre numérique des CA, avec l'existence des questions avant le nom déjà pris (comme #26 pour les questions).

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-45 à 47) |
| 2 | `Content-Type` autre que `application/json` en `utf-8`, ou absent | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` (CA-13) |
| 3 | Corps non parseable | `400 INVALID_JSON` (CA-14) |
| 4 | Corps JSON qui n'est pas un objet (tableau, `null`, nombre, chaîne, booléen) | `400 INVALID_BODY` |
| 5 | `name` présent et non `null` qui n'est pas une chaîne, puis `question_ids` présent et non `null` qui n'est pas un tableau | `400 VALIDATION_ERROR` |
| 6 | `name` manquant ou `null`, puis `question_ids` manquant ou `null` | `400 VALIDATION_ERROR` |
| 7 | Champ autre que `name` et `question_ids` (`id` compris) | `400 UNKNOWN_FIELDS` (CA-12) |
| 8 | Forme du `name` après normalisation (CA-2, CA-3) | `400 VALIDATION_ERROR` |
| 9 | Moins de 10 identifiants (CA-5) | `400 VALIDATION_ERROR` |
| 10 | Un identifiant répété (CA-6) | `400 VALIDATION_ERROR` |
| 11 | Un identifiant qui n'est pas une chaîne bien formée (CA-7) | `400 INVALID_UUID` |
| 12 | Un identifiant qui n'est pas celui d'une question (CA-8) | `404 QUESTION_NOT_FOUND` |
| 13 | Nom déjà pris (CA-4) | `409 QUIZ_ALREADY_EXISTS` |

**Messages des `400 VALIDATION_ERROR`** (le CDC n'en prescrit aucun ; libellés de l'agent) : `Quiz name must be a string.` (rang 5), `Quiz question_ids must be an array.` (rang 5), `Quiz name is required.` et `Quiz question_ids is required.` (rang 6, un seul champ nommé, `name` d'abord), `Quiz name must be 3 to 40 characters, start with an uppercase letter, end with a letter or digit, and contain only letters, digits, spaces, apostrophes and hyphens.` (rang 8, même texte que les thèmes), `Quiz question_ids must contain at least 10 entries.` (rang 9), `Quiz question_ids must not contain duplicates.` (rang 10). `null` compte comme manquant (comme #22, #86 et #100).

**CA-14, « body non parseable → `400 INVALID_JSON` »** (décision #321, qui remplace l'ancien `INVALID_BODY`) : aligné sur le catalogue des codes ([error-codes.md](error-codes.md)) et sur `POST /api/v1/token` (US-003 CA-11) ; `INVALID_BODY` reste le code du JSON valide qui n'est pas un objet. **Livré** : un gestionnaire d'erreurs commun (`useInvalidJsonErrorHandler`, posé sur le plugin de l'API) traduit `FST_ERR_CTP_INVALID_JSON_BODY` et `FST_ERR_CTP_EMPTY_JSON_BODY` en `400 INVALID_JSON` pour `POST` et `PUT` de `quizzes/`, comme pour `themes/`, `questions/` et `games/` ; testé sur le serveur assemblé (JSON tronqué, corps vide).

**CA-4, « insensible à la casse »** (décision #319) : le service demande au repository si le nom est pris ; celui-ci compare en JavaScript les noms des quiz avec la règle des thèmes, casse ignorée sur toutes les lettres, accents distincts, locale `fr` fixe. `"CULTURE GÉNÉRALE"` est refusé quand `"Culture générale"` existe ; `"Culture generale"` est créé. `COLLATE NOCASE` de la DDL reste comme filet : il refuse en base ce que la règle refuse déjà. Les quiz déjà en base dont les noms ne diffèrent que par la casse d'une lettre accentuée coexistent toujours.

**Autres constats.**
- `QUESTION_NOT_FOUND` nomme le premier identifiant inconnu, dans l'ordre du tableau. Un identifiant est jugé par sa forme (`8-4-4-4-12`, toute version, décision #1) : l'identifiant d'exemple de CA-8 (`018e4f5a-0000-0000-0000-000000000000`, version 0) répond `404`, pas `400`.
- Les identifiants sont comparés tels que reçus, casse comprise : la même question écrite en majuscules puis en minuscules n'est pas un doublon, et la forme en majuscules, bien formée, répond `404`.
- `QQN_ORDER` vaut le rang de l'identifiant dans le tableau, à partir de 0.
- `question_ids` n'a pas de maximum ; l'existence se vérifie une question à la fois.
- Le quiz et ses liaisons s'écrivent dans une seule transaction : un échec ne laisse aucune ligne.
- `Allow` de `/api/v1/quizzes` : `GET, POST` depuis la lecture de la liste (CA-15, CA-48). Celui de `/api/v1/quizzes/:id` est `GET, PUT, DELETE` depuis la tranche 3 de `JALON-preparer-ses-quiz.md` (CA-27 à CA-42, décisions #179, #181 et #182) : le tableau « Headers `Allow` par ressource » le donne.

### Lecture — constats reportés (décision #125)

> Constats reportés d'office : le maître du jeu et les buzzers ne lisent jamais un quiz par ces routes (administration). Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté.** La liste des thèmes n'a pas de filtre ; celle des questions a depuis les filtres `theme_id` et `type` d'US-006 (décision #258) : pour le tri, la pagination et un paramètre inconnu, le quiz fait comme elles.

**Liste — `GET /api/v1/quizzes`**
- **Départage** : à `created_at` égal, le quiz dont l'`id` est le plus grand vient d'abord (`created_at DESC, id DESC`, comme thèmes et questions). Cela ne signifie « le plus récent » que pour un UUIDv7, que le dépôt ne vérifie pas.
- **`?name=`** (CA-18) : le texte est cherché tel qu'écrit dans le nom, sans distinction de casse des lettres ASCII seulement (à la différence de CA-4 : `"GÉNÉRALE"` ne trouve pas `"générale"`). Les jokers `%` et `_` sont des caractères ordinaires : aucun nom ne peut en contenir (CA-3), donc `?name=%` répond une liste vide. Un `?name=` vide ne filtre rien. Les blancs autour du texte sont gardés (ni trim ni collapse, contrairement au `name` du `POST`, CA-2) : `?name=%20Histoire` ne trouve pas `"Histoire de France"`. Un `name` donné plusieurs fois (`?name=a&name=b`) est ignoré, comme s'il était absent. `total` et `total_pages` comptent les quiz qui passent le filtre.
- **Paramètre inconnu** (`?sort=name`) : ignoré, comme sur thèmes et questions.
- **Pagination** : les règles de thèmes et de questions (CA-20 à CA-23). Une `page` au-delà de `9007199254740991` répond `400 INVALID_PAGINATION` ; cette valeur-là est acceptée (décision #265).
- **`question_summary`** (CA-19) : compté au moment de la lecture, par jointure sur les questions ; les niveaux `1` à `5` et les deux types `MCQ` et `SPEED` figurent toujours, à `0` quand aucune question ne les occupe ; `total` est le nombre de questions du quiz.

**Par identifiant — `GET /api/v1/quizzes/:id`**
- La réponse est le quiz et ses `question_ids` dans l'ordre de `QQN_ORDER` (CA-24), sans `question_summary` ni `question_count`.
- `404 NOT_FOUND` porte le message `The requested quiz was not found.` (libellé de l'agent, comme celui des thèmes et des questions) ; `400 INVALID_UUID` celui du `POST`. Un `:id` vide (`/api/v1/quizzes/`) est un `:id` mal formé (décision #93), non la liste.
- Le contrôle de la forme de l'identifiant (CA-26) précède la recherche.
- L'identifiant est comparé tel que reçu, casse comprise (comme ceux de `question_ids`, constats de création) : la forme en majuscules d'un identifiant existant, bien formée, répond `404` (sondé au dépôt).


### Modification — constats reportés (décision #179)

> Constats reportés d'office : le maître du jeu et les buzzers ne passent par aucun de ces cas (administration, entrées qu'aucun client n'envoie). Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté.** Livré par la tranche 2 de [JALON-preparer-ses-quiz.md](JALON-preparer-ses-quiz.md).

**Ordre des contrôles du `PUT`** (le CDC n'en fixe aucun). Les rangs 1 à 6 suivent le `PUT` des thèmes (#99) et des questions (#30, #93) ; les rangs 7 à 13 et 15 à 17 reprennent ceux du `POST` (#124) ; le `404` du quiz vient après la forme (#99 point 1).

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-45 à 47) |
| 2 | `Content-Type` autre que `application/json` en `utf-8`, absent ou vide (#82) | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` (CA-35) |
| 3 | Corps non parseable | `400 INVALID_JSON`, comme le `POST` (CA-14) |
| 4 | `:id` du chemin mal formé ; un `:id` vide (`/api/v1/quizzes/`, `/` final) l'est aussi (#93) | `400 INVALID_UUID` (CA-34) |
| 5 | Corps JSON qui n'est pas un objet | `400 INVALID_BODY` |
| 6 | `id` du corps présent mais mal formé, non chaîne ou `null`, puis bien formé et différent de l'`:id` | `400 INVALID_UUID`, puis `400 ID_MISMATCH` (CA-32, #30) |
| 7 | `name` présent et non `null` qui n'est pas une chaîne, puis `question_ids` présent et non `null` qui n'est pas un tableau | `400 VALIDATION_ERROR` |
| 8 | `name` manquant ou `null`, puis `question_ids` manquant ou `null` | `400 VALIDATION_ERROR` |
| 9 | Champ autre que `id`, `name` et `question_ids` | `400 UNKNOWN_FIELDS` |
| 10 | Forme du `name` après normalisation (CA-2, CA-3) | `400 VALIDATION_ERROR` (CA-29) |
| 11 | Moins de 10 identifiants (CA-5) | `400 VALIDATION_ERROR` (CA-29) |
| 12 | Un identifiant répété (CA-6) | `400 VALIDATION_ERROR` (CA-29) |
| 13 | Un identifiant qui n'est pas une chaîne bien formée (CA-7) | `400 INVALID_UUID` (CA-29) |
| 14 | Aucun quiz sous l'`:id` | `404 NOT_FOUND` (CA-33), message `The requested quiz was not found.` |
| 15 | Un identifiant qui n'est pas celui d'une question (CA-8) | `404 QUESTION_NOT_FOUND` (CA-29) |
| 16 | Requête identique au quiz stocké (CA-31) | `200`, le quiz inchangé, sans écriture |
| 17 | Nom déjà pris par un **autre** quiz (CA-4) | `409 QUIZ_ALREADY_EXISTS` (CA-29) |
| 18 | La partie active (`PENDING` comprise, #117) porte ce quiz | `409 QUIZ_IN_USE` (CA-35a) ; rien n'est écrit |
| 19 | Écriture | `200` (CA-27) |

- **Messages** : ceux du `POST` (rangs 7, 8, 10 à 12, `INVALID_UUID`, `QUESTION_NOT_FOUND`, `QUIZ_ALREADY_EXISTS`) ; `ID_MISMATCH` : `The ID in the request body does not match the URL parameter.` (le texte des thèmes et des questions) ; `null` compte comme manquant, sauf pour `id`, où il est mal formé (#30).
- **Rang 14 avant le rang 15** : choix de l'agent, à challenger ; il suit #26 (le `404` de la ressource avant l'existence de ce qu'elle référence).
- **CA-28** : `question_ids` reste obligatoire, le `PUT` est complet ; « modifier le nom seul » veut dire renvoyer la même liste avec un autre nom.
- **CA-30** : la liste remplace l'ancienne ; `QQN_ORDER` vaut le rang dans le nouveau tableau, à partir de 0.
- **CA-31, identité** : le nom normalisé (CA-2), comparé à la casse près, et la liste ordonnée des identifiants, comparés tels que reçus, égaux à ceux du quiz stocké. Un changement de casse de son propre nom (`"Culture générale"` vers `"CULTURE générale"`) n'est pas identique : c'est une écriture, sans `409` (le quiz ne se gêne pas lui-même au rang 17).
- **Horodatages** : `last_updated_at` prend l'heure de l'horloge à chaque écriture ; `created_at` est inchangé ; une requête identique ne change ni l'un ni l'autre.
- **Réponse** : le format de la création (`id`, `name`, `question_count`, `created_at`, `last_updated_at`), pour une écriture comme pour une requête identique.
- **Atomicité** : le nom, `last_updated_at`, la suppression des liaisons et leur réinsertion s'écrivent dans une seule transaction : un échec ne laisse aucune ligne changée.
- **Parties terminées** : un `PUT` ne touche pas les parties (terminées ou non) qui portent le quiz ; leurs réponses et leurs scores restent.
- **Partie active** : le quiz qu'elle porte ne se modifie pas (CA-35a, décision #317, qui remplace #176) ; la partie active d'un autre quiz n'empêche rien. `409` ici, `403` au `DELETE` (CA-38, inchangé) : même code, le message dit l'opération refusée.
- `Allow` de `/api/v1/quizzes/:id` : `GET, PUT` après cette tranche ; `GET, PUT, DELETE` depuis celle du `DELETE` (#182).

### Suppression — constats reportés (décision #179)

> Constats reportés d'office : seul l'administrateur supprime un quiz, par un identifiant que le hub lui a rendu. Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté.** Livré par la tranche 3 de [JALON-preparer-ses-quiz.md](JALON-preparer-ses-quiz.md).

**Ordre des contrôles du `DELETE`** (le CDC n'en fixe aucun ; rangs 1 à 3 comme le `DELETE` d'une partie, #157).

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle | `429`, `401`, `403` (CA-45 à 47) |
| 2 | `:id` mal formé, `:id` vide compris (#93) | `400 INVALID_UUID` (CA-41) |
| 3 | Aucun quiz sous l'`:id` | `404 NOT_FOUND` (CA-40), message `The requested quiz was not found.` |
| 4 | La partie active (`PENDING` comprise, #117) porte ce quiz | `403 QUIZ_IN_USE` (CA-38, US-010 CA-52) ; rien n'est supprimé |
| 5 | Suppression | `204 No Content`, sans corps (CA-36, CA-39) |

- **`QUIZ_IN_USE` reste en `403`** (CA-38, CA-52, #117) : seulement si la partie active porte ce quiz ; la partie active d'un autre quiz n'empêche rien.
- **Quiz joué (CA-39, décision #304, remplace la cascade de #175)** : le quiz est masqué, pas effacé ; aucune partie n'est touchée. Son nom passe dans `QUZ_HIDDEN_NAME` et `QUZ_NAME` prend son identifiant, qu'aucun nom valide ne peut égaler (une majuscule initiale est exigée) : la contrainte `UNIQUE` laisse le nom libre. Il est effacé pour de bon avec la dernière partie qui le porte (US-010 CA-47). Un quiz sans partie est effacé tout de suite.
- **Réponse** : `204` sans corps, que le quiz soit effacé ou masqué.
- **Atomicité** : la garde, puis le masquage ou la suppression des liaisons (CA-37) et du quiz, dans une seule transaction.
- **Corps ignoré (CA-42, #82)** : ni le corps ni le `Content-Type` ne sont lus, même si ce dernier est présent mais vide (décision #308).
- **Aucun message WebSocket** ; le sync de l'admin montre toujours la dernière partie, même si son quiz est supprimé (décision #304, US-019).
- **Questions** : elles ne sont pas supprimées. Celles d'un quiz effacé redeviennent supprimables si aucun autre quiz ne les porte et si aucune partie ne les a jouées ; celles d'un quiz masqué répondent `409 QUESTION_IN_GAME`, jouées ou non, tant qu'une partie de ce quiz existe : les résultats les listent (US-005 CA-44a, décision #304).
- `Allow` de `/api/v1/quizzes/:id` : `GET, PUT, DELETE` depuis cette tranche (#182, tableau « Headers `Allow` par ressource »).

### Suppression d'une question — constats reportés (décisions #177 et #179)

> Livré par la tranche 1 de [JALON-preparer-ses-quiz.md](JALON-preparer-ses-quiz.md). **Aucun CA n'est ajouté, retiré ni renuméroté** ici ; le refus d'une question jouée est US-005 CA-44a.

- **Ordre** : celui de `DELETE /api/v1/questions/:id` (`429`, `401`, `403` ; `:id` mal formé `400 INVALID_UUID` ; `404 NOT_FOUND`), puis `409 QUESTION_IN_QUIZ` (CA-43), puis `409 QUESTION_IN_GAME` (US-005 CA-44a), puis `204` (CA-44).
- Une question d'un quiz dont toutes les parties sont terminées répond `409 QUESTION_IN_QUIZ` : la question est encore dans le quiz.

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-008 — CRUD des quiz](diagrams/US-008-quiz-crud.png)

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-008 — CRUD des quiz](diagrams/US-008-quiz-crud-sequence.png)

---

## 🧪 Cas de tests — requêtes cURL

> **Variables** à définir avant d'exécuter les commandes :
> ```bash
> BASE_URL=https://localhost:3000
> TOKEN=<votre_token_JWT_admin>           # Obtenu via POST /api/v1/token (US-003)
> TOKEN_BUZZER=<token_JWT_buzzer>         # Token avec rôle buzzer (pour CA-39)
> Q1=018e4f5a-0001-7000-8000-000000000001 # UUID de question existante n°1
> Q2=018e4f5a-0002-7000-8000-000000000002 # UUID de question existante n°2
> # ... jusqu'à Q10
> QUIZ_ID=<uuid_quiz_créé>               # Renseigné après CA-1
> ```

### Création — `POST /api/v1/quizzes`

**CA-1** — Créer un quiz valide avec 10 questions → `201 Created`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Culture générale saison 1",
    "question_ids": ["'$Q1'","'$Q2'","'$Q3'","'$Q4'","'$Q5'",
                     "'$Q6'","'$Q7'","'$Q8'","'$Q9'","'$Q10'"]
  }'
```

**CA-3** — Nom ne commençant pas par une majuscule → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "culture générale", "question_ids": ["'$Q1'","'$Q2'","'$Q3'","'$Q4'","'$Q5'","'$Q6'","'$Q7'","'$Q8'","'$Q9'","'$Q10'"]}'
```

**CA-4** — Nom déjà existant (insensible à la casse, sensible aux accents) → `409 QUIZ_ALREADY_EXISTS`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "CULTURE générale saison 1", "question_ids": ["'$Q1'","'$Q2'","'$Q3'","'$Q4'","'$Q5'","'$Q6'","'$Q7'","'$Q8'","'$Q9'","'$Q10'"]}'
```

**CA-5** — Moins de 10 questions → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Quiz trop court", "question_ids": ["'$Q1'","'$Q2'","'$Q3'"]}'
```

**CA-6** — Doublons dans `question_ids` → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Quiz avec doublons", "question_ids": ["'$Q1'","'$Q1'","'$Q2'","'$Q3'","'$Q4'","'$Q5'","'$Q6'","'$Q7'","'$Q8'","'$Q9'"]}'
```

**CA-8** — `question_id` inexistant en base → `404 QUESTION_NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Quiz question fantome", "question_ids": ["018e4f5a-0000-0000-0000-000000000000","'$Q2'","'$Q3'","'$Q4'","'$Q5'","'$Q6'","'$Q7'","'$Q8'","'$Q9'","'$Q10'"]}'
```

### Lecture de la liste — `GET /api/v1/quizzes`

**CA-15** — Lister tous les quiz avec pagination → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-16** — Aucun quiz en base → `200 OK` avec pagination vide

```bash
# À exécuter sur une base vide
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN"
# Vérifier : réponse { "data": [], "page": 1, "limit": 20, "total": 0, "total_pages": 0 }
```

**CA-18** — Filtrage par nom (contient, insensible à la casse)

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes?name=culture" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-20** — Paramètres de pagination par défaut → `200 OK` avec page=1, limit=20

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-21** — `limit` > 100 → `400 INVALID_PAGINATION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes?limit=200" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-23** — Page au-delà du total → `200 OK` avec `data: []`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes?page=999" \
  -H "Authorization: Bearer $TOKEN"
```

### Lecture par ID — `GET /api/v1/quizzes/:id`

**CA-24** — Récupérer un quiz avec toutes ses questions → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes/$QUIZ_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-25** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes/018e4f5a-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-26** — ID mal formé → `400 INVALID_UUID`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes/pas-un-uuid" \
  -H "Authorization: Bearer $TOKEN"
```

### Modification — `PUT /api/v1/quizzes/:id`

**CA-27** — Modifier nom et questions → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/quizzes/$QUIZ_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Culture générale saison 1 (révisé)",
    "question_ids": ["'$Q10'","'$Q9'","'$Q8'","'$Q7'","'$Q6'",
                     "'$Q5'","'$Q4'","'$Q3'","'$Q2'","'$Q1'"]
  }'
```

**CA-32** — ID dans le body ne correspond pas à l'URL → `400 ID_MISMATCH`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/quizzes/$QUIZ_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"id": "018e4f5a-0000-0000-0000-000000000000", "name": "Test", "question_ids": ["'$Q1'","'$Q2'","'$Q3'","'$Q4'","'$Q5'","'$Q6'","'$Q7'","'$Q8'","'$Q9'","'$Q10'"]}'
```

### Suppression — `DELETE /api/v1/quizzes/:id`

**CA-36** — Supprimer un quiz non utilisé → `204 No Content`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/quizzes/$QUIZ_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-38** — Supprimer un quiz référencé par une partie active → `403 FORBIDDEN`

```bash
# Prérequis : $QUIZ_ID est référencé par une partie en état PENDING ou OPEN
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/quizzes/$QUIZ_ID" \
  -H "Authorization: Bearer $TOKEN"
# Attendu : {"status":403,"error":"QUIZ_IN_USE","message":"Cannot delete this quiz: it is referenced by an active game."}
```

**CA-43** — Supprimer une question appartenant à un quiz → `409 QUESTION_IN_QUIZ`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$Q1" \
  -H "Authorization: Bearer $TOKEN"
# Attendu : {"status":409,"error":"QUESTION_IN_QUIZ","message":"Cannot delete this question: it belongs to one or more quizzes."}
```

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md) pour tous les cas de test de sécurité.

**Exemples rapides contextualisés à cette US** :

```bash
# CA-38 — Token absent
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes"
# Attendu : 401 UNAUTHORIZED

# CA-39 — Rôle insuffisant
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/quizzes" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
# Attendu : 403 FORBIDDEN
```

Consulter l'annexe pour les autres cas (rate limiting, méthode non supportée, erreur serveur).

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Schéma des tables

```sql
CREATE TABLE IF NOT EXISTS T_QUIZ_QUZ
(
    QUZ_ID              TEXT PRIMARY KEY,
    QUZ_NAME            TEXT NOT NULL UNIQUE COLLATE NOCASE,
    QUZ_CREATED_AT      TEXT NOT NULL,
    QUZ_LAST_UPDATED_AT TEXT DEFAULT NULL,
    QUZ_HIDDEN_NAME     TEXT DEFAULT NULL -- le nom d'un quiz supprimé mais joué (CA-39, décision #304) ; ajoutée au démarrage si elle manque
);

CREATE TABLE IF NOT EXISTS T_QUIZ_QUESTION_QQN
(
    QQN_QUIZ_ID     TEXT    NOT NULL REFERENCES T_QUIZ_QUZ (QUZ_ID),
    QQN_QUESTION_ID TEXT    NOT NULL REFERENCES T_QUESTION_QST (QST_ID),
    QQN_ORDER       INTEGER NOT NULL,
    PRIMARY KEY (QQN_QUIZ_ID, QQN_ORDER)
);
```

### Format JSON — Réponse liste (paginée)

```json
{
  "data": [
    {
      "id": "018e4f5c-0000-7000-8000-000000000001",
      "name": "Culture générale saison 1",
      "created_at": "2026-03-11T10:00:00.000Z",
      "last_updated_at": null,
      "question_summary": {
        "total": 20,
        "by_level": {
          "1": { "MCQ": 2, "SPEED": 1 },
          "2": { "MCQ": 3, "SPEED": 2 },
          "3": { "MCQ": 5, "SPEED": 3 },
          "4": { "MCQ": 2, "SPEED": 1 },
          "5": { "MCQ": 1, "SPEED": 0 }
        }
      }
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 1,
  "total_pages": 1
}
```

### Format JSON — Réponse création / modification

```json
{
  "id": "018e4f5c-0000-7000-8000-000000000001",
  "name": "Culture générale saison 1",
  "question_count": 10,
  "created_at": "2026-03-11T10:00:00.000Z",
  "last_updated_at": null
}
```

### Format JSON — Réponse GET par ID

```json
{
  "id": "018e4f5c-0000-7000-8000-000000000001",
  "name": "Culture générale saison 1",
  "question_ids": [
    "018e4f5a-0001-7000-8000-000000000001",
    "018e4f5a-0002-7000-8000-000000000002",
    "018e4f5a-0003-7000-8000-000000000003",
    "018e4f5a-0004-7000-8000-000000000004",
    "018e4f5a-0005-7000-8000-000000000005",
    "018e4f5a-0006-7000-8000-000000000006",
    "018e4f5a-0007-7000-8000-000000000007",
    "018e4f5a-0008-7000-8000-000000000008",
    "018e4f5a-0009-7000-8000-000000000009",
    "018e4f5a-0010-7000-8000-000000000010"
  ],
  "created_at": "2026-03-11T10:00:00.000Z",
  "last_updated_at": null
}
```

---

## 📡 Endpoints

| Méthode | URL | Description | Auth | Code succès |
|---|---|---|---|---|
| `POST` | `/api/v1/quizzes` | Créer un quiz | Bearer (admin) | `201 Created` |
| `GET` | `/api/v1/quizzes` | Lister les quiz | Bearer (admin) | `200 OK` |
| `GET` | `/api/v1/quizzes/:id` | Récupérer un quiz par ID | Bearer (admin) | `200 OK` |
| `PUT` | `/api/v1/quizzes/:id` | Modifier entièrement un quiz | Bearer (admin) | `200 OK` |
| `DELETE` | `/api/v1/quizzes/:id` | Supprimer un quiz | Bearer (admin) | `204 No Content` |

### Headers `Allow` par ressource

| URL | Méthodes autorisées |
|---|---|
| `/api/v1/quizzes` | `GET, POST` |
| `/api/v1/quizzes/:id` | `GET, PUT, DELETE` |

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
| `QUIZ_ALREADY_EXISTS` | `409` | `"A quiz with this name already exists."` | Doublon de nom de quiz (comparaison insensible à la casse) |
| `QUESTION_NOT_FOUND` | `404` | `"Question not found: <id>."` | Question référencée dans le quiz inexistante |
| `QUESTION_IN_QUIZ` | `409` | `"Cannot delete this question: it belongs to one or more quizzes."` | Suppression d'une question utilisée dans un quiz |
| `QUIZ_IN_USE` | `403` | `"Cannot delete this quiz: it is referenced by an active game."` | Suppression d'un quiz référencé par une partie active (statut ni `COMPLETED` ni `IN_ERROR`) |
| `QUIZ_IN_USE` | `409` | `"Cannot update this quiz: it is referenced by an active game."` | Modification du quiz de la partie active (CA-35a) |

---

**Format standard des réponses d'erreur** — Voir [Format standard des réponses d'erreur](error-codes.md#-format-standard-des-réponses-derreur)

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| CRUD quiz : POST, GET liste, GET par ID, PUT, DELETE | Interface Angular |
| Validation nom (normalisation, unicité, regex) | Gestion des parties (US suivante) |
| Validation `question_ids` (min 10, doublons, existence) | |
| Ordre des questions garanti (`QQN_ORDER`) | |
| Résumé des questions par niveau et type dans la liste | |
| Pagination de la liste (défaut : page=1, limit=20, max 100) | |
| Filtrage optionnel par nom | |
| Récupération complète du quiz avec ses questions ordonnées (GET par ID) | |
| Garde de suppression : quiz → questions, parties → quiz | |
| Suppression en cascade de `T_QUIZ_QUESTION_QQN` | |

---

## 🔍 Points de vigilance

### Intégrité référentielle en cascade

La suppression d'un quiz doit supprimer les lignes correspondantes dans `T_QUIZ_QUESTION_QQN` **dans la même transaction** pour garantir la cohérence. La vérification métier (partie active) est effectuée **avant** la suppression, côté application. Pas d'`ON DELETE CASCADE` (décision #175) : le code supprime, dans une seule transaction, après la garde, les liaisons puis le quiz. Un quiz joué est masqué avec ses liaisons (CA-39, décision #304).

### Remplacement de la liste des questions (PUT)

Le PUT remplace intégralement la liste. L'implémentation doit supprimer toutes les entrées existantes de `T_QUIZ_QUESTION_QQN` pour ce quiz, puis réinsérer les nouvelles — **dans la même transaction**.

### Détection d'identité (pas de mise à jour inutile)

Avant de mettre à jour, comparer le nom normalisé et la liste ordonnée des `question_ids` avec l'état actuel. Si identiques → retourner `200 OK` sans écriture et sans modifier `last_updated_at`.

### `question_summary` calculé à la volée

Le résumé des questions par niveau et type est calculé via une jointure SQL au moment du `GET /api/v1/quizzes`, sans colonne dénormalisée. Cela garantit la cohérence si les questions sont modifiées ultérieurement.

### Garde sur `DELETE /api/v1/questions/:id`

La contrainte de CA-43 est implémentée dans le handler `DELETE /api/v1/questions/:id` existant (**US-005**). Une vérification `SELECT COUNT(*) FROM T_QUIZ_QUESTION_QQN WHERE QQN_QUESTION_ID = ?` doit être ajoutée avant la suppression. **Cette US-008 doit être implémentée avant que CA-43 puisse être actif** : sans la table `T_QUIZ_QUESTION_QQN`, la vérification n'est pas possible. Elle est suivie du contrôle `QUESTION_IN_GAME` (US-005 CA-44a, décision #177).

> **Ordre d'implémentation recommandé :**
> 1. Implémenter **US-005** (CRUD questions, sans la garde CA-43/CA-44)
> 2. Implémenter **US-008** (CRUD quiz, création de la table `T_QUIZ_QUESTION_QQN`)
> 3. Ajouter la garde CA-43/CA-44 dans le handler `DELETE /api/v1/questions/:id` (tranche 1 de [JALON-preparer-ses-quiz.md](JALON-preparer-ses-quiz.md), avec `QUESTION_IN_GAME`)
