![Page de couverture — US-005](diagrams/covers/US-005-cover.png)

# US-005 — CRUD de base des questions

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant qu'** administrateur,
> **je veux** pouvoir créer, lire, modifier (totalement) et supprimer des questions,
> **afin de** constituer la banque de questions du quiz.

---

## ✅ Critères d'acceptance

> 🧪 **Exigence de couverture** — Voir [Conventions techniques — Couverture des tests](../shared/CONVENTIONS-TECHNIQUES.md#-exigence-de-couverture-des-tests). Chaque CA doit être couvert par au moins un test automatisé. Couverture globale ≥ 90 %.

> **Note :** Le filtrage avancé de la liste (`theme_id`, `type`, `level`, `level_min`/`max`, `time_limit_min`/`max`, `points_min`/`max`) est spécifié dans **[US-006 — Filtrage avancé de la liste des questions](US-006-questions-filtrage.md)**. La modification partielle PATCH (JSON Merge Patch RFC 7396) est spécifiée dans **[US-007 — Modification partielle des questions](US-007-questions-patch.md)**.

### Création — `POST /api/v1/questions`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Créer une question MCQ avec tous les champs valides | `201 Created` avec la question créée (id, type, theme_id, title, choices, correct_answer, level, time_limit, points, image_path: null, audio_path: null, created_at, last_updated_at: null) |
| CA-2 | Créer une question SPEED avec tous les champs valides | `201 Created` avec la question créée (id, type, theme_id, title, correct_answer, level, time_limit, points, image_path: null, audio_path: null, created_at, last_updated_at: null) — `choices` absent de la réponse |
| CA-3 | Le titre est normalisé avant validation (trim + collapse des espaces multiples) | `"  Quelle est   la capitale  " → "Quelle est la capitale"` |
| CA-4 | Le titre doit commencer par une majuscule Unicode et faire entre 10 et 250 caractères (émojis acceptés) | Sinon → `400 VALIDATION_ERROR` |
| CA-5 | L'unicité du titre est insensible à la casse, lettres accentuées comprises, mais pas aux accents (décision #319) | Titre existant → `409 QUESTION_ALREADY_EXISTS` |
| CA-6 | Le champ `type` doit valoir `"MCQ"` ou `"SPEED"` | Sinon → `400 VALIDATION_ERROR` |
| CA-7 | Le champ `theme_id` doit référencer un thème existant | Sinon → `400 INVALID_THEME` |
| CA-8 | Le champ `theme_id` doit être un UUID valide | Sinon → `400 INVALID_UUID` |
| CA-9 | Pour une question MCQ, `choices` est obligatoire : tableau d'exactement 4 chaînes non vides (1–40 caractères chacune), toutes distinctes (insensible à la casse : comparaison après `toLowerCase()`, décision #105) | Sinon → `400 VALIDATION_ERROR` |
| CA-10 | Pour une question MCQ, `correct_answer` est obligatoire ; il est trimmé avant validation, doit correspondre exactement (insensible à la casse : comparaison après `toLowerCase()`, décision #105) à l'un des 4 `choices`, et la valeur trimmée est celle persistée | Sinon → `400 VALIDATION_ERROR` |
| CA-11 | Pour une question SPEED, `choices` doit être absent du body | Présent → `400 VALIDATION_ERROR` |
| CA-12 | Pour une question SPEED, `correct_answer` est obligatoire ; il est trimmé avant validation et doit faire 1–40 caractères après trim, et la valeur trimmée est celle persistée | `"paris "` → `"paris"` (persisté) ; `"   "` → `""` → `400 VALIDATION_ERROR` |
| CA-13 | Le champ `level` doit être un entier entre 1 et 5 | Sinon → `400 VALIDATION_ERROR` |
| CA-14 | Le champ `time_limit` doit être un entier entre 5 et 60 (en secondes) | Sinon → `400 VALIDATION_ERROR` |
| CA-15 | Le champ `points` doit être un entier entre 1 et 50 | Sinon → `400 VALIDATION_ERROR` |
| CA-16 | L'ID est un UUIDv7 généré côté Node.js | Format UUID standard (8-4-4-4-12) |
| CA-17 | Les horodatages sont en ISO 8601 UTC, générés côté Node.js | `created_at` rempli, `last_updated_at` à `null` |
| CA-18 | Les champs `image_path` et `audio_path` ne sont pas acceptés dans le body du POST | Présents → `400 UNKNOWN_FIELDS` |
| CA-19 | Le body ne doit contenir que les champs autorisés selon le type | Champs inconnus → `400 UNKNOWN_FIELDS` |
| CA-20 | Le `Content-Type` doit être `application/json` | Sinon → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |

**Ordre des contrôles du `POST`** (décisions #102, #101, #96) :

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle (CA-50 à CA-52) | `429`, `401`, `403` |
| 2 | `Content-Type` non conforme (CA-20) | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| 3 | JSON invalide | `400` |
| 4 | Corps non objet | `400 INVALID_BODY` |
| 5 et suivants | Contrôles du corps dans l'ordre déjà décidé (décisions #8, #9, #10, #25) | inchangé |


### Lecture d'une question — `GET /api/v1/questions/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-21 | Récupérer une question MCQ par son ID | `200 OK` avec la question complète (incluant `choices`) |
| CA-22 | Récupérer une question SPEED par son ID | `200 OK` avec la question (sans `choices`) |
| CA-23 | ID inexistant | `404 NOT_FOUND` |
| CA-24 | ID mal formé (pas un UUID valide) | `400 INVALID_UUID` |
| CA-25 | Un body éventuel est ignoré silencieusement | Aucune erreur |

### Lecture de la liste — `GET /api/v1/questions`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-26 | Récupérer la liste des questions avec pagination | `200 OK` avec objet `{ data, page, limit, total, total_pages }` |
| CA-27 | Tri par date de création descendant (plus récents en premier) | Ordre garanti |
| CA-28 | Paramètres de pagination par défaut : `page=1`, `limit=20` | Appliqués si non fournis |
| CA-29 | Le paramètre `limit` est plafonné à `100` | `limit=200` → `400 INVALID_PAGINATION` |
| CA-30 | Paramètres de pagination invalides (négatifs, zéro, non numériques) | `400 INVALID_PAGINATION` |
| CA-31 | Page au-delà du total | `200 OK` avec `data: []` et métadonnées correctes |
| CA-32 | Aucune question en base | `200 OK` avec `{ "data": [], "page": 1, "limit": 20, "total": 0, "total_pages": 0 }` |

### Modification complète — `PUT /api/v1/questions/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-33 | Modifier une question MCQ avec tous les champs valides | `200 OK` avec la question mise à jour, `last_updated_at` mis à jour |
| CA-34 | Modifier une question SPEED avec tous les champs valides | `200 OK` avec la question mise à jour, `last_updated_at` mis à jour |
| CA-35 | Toutes les règles de validation du POST s'appliquent | Trim, collapse, regex, unicité, cohérence type/champs |
| CA-36 | Le `type` envoyé doit correspondre au type actuel de la question | Changement de type → `400 TYPE_CHANGE_NOT_ALLOWED` |
| CA-37 | Les données envoyées sont identiques à l'existant, une fois normalisées comme au CA-35 (trim, collapse) ; l'ordre des `choices` compte | `200 OK` avec la question inchangée, `last_updated_at` **non modifié** |
| CA-38 | L'ID peut être présent dans le body ; s'il l'est, il doit correspondre à l'URL. Un ID mal formé (dans l'URL ou dans le body) est refusé avant la comparaison | ID mal formé → `400 INVALID_UUID` ; ID bien formé mais différent de l'URL → `400 ID_MISMATCH` |
| CA-39 | Le titre est déjà pris par une autre question | `409 QUESTION_ALREADY_EXISTS` |
| CA-40 | ID inexistant | `404 NOT_FOUND` |
| CA-41 | Le `Content-Type` doit être `application/json` | Sinon → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| CA-42 | Le body ne doit contenir que les champs autorisés (tous les champs métier requis, `id` optionnel ; **`image_path` et `audio_path` ne sont pas gérés par ce endpoint**) | Champs inconnus (dont `image_path`/`audio_path`) → `400 UNKNOWN_FIELDS` |
| CA-43 | Le PUT exige tous les champs métier : `type`, `theme_id`, `title`, `correct_answer`, `level`, `time_limit`, `points` (+ `choices` si MCQ). **Les champs médias `image_path` et `audio_path` ne sont ni créés, ni modifiés, ni réinitialisés par ce PUT et conservent leur valeur actuelle**. | Champ métier manquant → `400 VALIDATION_ERROR` |
| CA-43a | **Ajouté (décision #317).** Modifier une question du quiz de la partie active (`PENDING` comprise, #117) | `409 QUESTION_IN_GAME`, rien n'est écrit ; jugé en dernier, après le titre déjà pris (CA-39) et la requête identique, qui reste en `200` (CA-37) |

**Ordre des contrôles du `PUT`** (décisions #102, #30, #96) : une requête peut cumuler plusieurs erreurs, une réponse ne porte qu'un code.

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle (CA-50 à CA-52) | `429`, `401`, `403` |
| 2 | `Content-Type` non conforme (CA-41) | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| 3 | JSON invalide | `400` |
| 4 | `:id` du chemin mal formé (CA-38) | `400 INVALID_UUID` |
| 5 | Corps non objet | `400 INVALID_BODY` |
| 6 | `id` du corps mal formé, puis différent de l'URL (CA-38) | `400 INVALID_UUID`, puis `400 ID_MISMATCH` |
| 7 et suivants | Contrôles du corps dans l'ordre déjà décidé (décisions #19 à #29) | inchangé |
| Dernier, avant l'écriture | La question appartient au quiz de la partie active (CA-43a) | `409 QUESTION_IN_GAME` |


### Suppression — `DELETE /api/v1/questions/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-44 | Supprimer une question existante (**précisé** : qui n'appartient à aucun quiz, [US-008 CA-43](US-008-quiz-crud.md) et CA-44, et n'a aucune réponse enregistrée, CA-44a) | `204 No Content` sans body |
| CA-44a | **Ajouté (décision #177).** Supprimer une question qui n'appartient à aucun quiz mais a des réponses enregistrées dans une partie (`T_GAME_ANSWER_GAA`), ou qui appartient à un quiz supprimé dont une partie existe encore (**complété, décision #304**) | `409 QUESTION_IN_GAME` avec message `"Cannot delete this question: it was played in a game."` ; rien n'est supprimé, les scores passés restent intacts |
| CA-44b | **Ajouté (décision #207).** Supprimer une question qui a une image et/ou un audio (`image_path`, `audio_path`, US-016) | `204 No Content` (CA-44) ; la question est supprimée en base d'abord, puis ses fichiers, seulement ceux dont le chemin est non nul, sont supprimés de `uploads/questions/` : `GET /uploads/questions/:filename` répond ensuite `404 NOT_FOUND` (US-016 CA-38 et CA-39). Un fichier qui ne peut pas être supprimé (déjà absent, ou autre erreur) n'empêche pas le `204` : log `WARN MEDIA_DELETE_FILE_ERROR` (`question_id`, `media_type`, `filename`, `error`). Log `INFO MEDIA_DELETED` (`question_id`, `media_type`, `filename`) pour chaque média de la question, émis aussi quand la suppression physique a échoué (même règle qu'US-016). Une suppression refusée (`400 INVALID_UUID`, `404`, `409 QUESTION_IN_QUIZ`, `409 QUESTION_IN_GAME`, `401`, `403`, `429`) ne touche à aucun fichier ; une question sans média : aucun accès au disque, aucun log de média |
| CA-45 | ID inexistant | `404 NOT_FOUND` |
| CA-46 | ID mal formé | `400 INVALID_UUID` |
| CA-47 | Un body éventuel est ignoré silencieusement ; la limite par défaut de Fastify s'applique pourtant (décision #107) | Aucune erreur ; un body de plus de 1 MiB (1 048 576 octets) → `413`, corps d'erreur de Fastify (voir ci-dessous) |

> **Jalon « préparer ses quiz » ([JALON-preparer-ses-quiz.md](JALON-preparer-ses-quiz.md), décisions #177 et #179).** Aucun CA n'est supprimé ni renuméroté ; CA-44a est ajouté sans renuméroter (comme US-004 CA-25a). CA-44b est ajouté de même par `fix(questions): delete the media of a deleted question` (décision #207). Ordre des contrôles du `DELETE` : `429`, `401`, `403` ; `:id` mal formé `400 INVALID_UUID` (CA-46) ; `404 NOT_FOUND` (CA-45) ; `409 QUESTION_IN_QUIZ` (US-008 CA-43) ; `409 QUESTION_IN_GAME` (CA-44a) ; `204` (CA-44). Une question encore dans un quiz dont toutes les parties sont terminées répond `409 QUESTION_IN_QUIZ`. Pour débloquer une question jouée : supprimer le quiz, puis chaque partie qui l'a jouée (`DELETE /api/v1/games/:id`, US-010 CA-47) ; supprimer le quiz seul ne suffit plus (décision #304). « Réponses enregistrées » veut dire au moins une ligne dans `T_GAME_ANSWER_GAA` : une MCQ corrigée en écrit une par participant, une SPEED close n'écrit que celle de son gagnant ; une SPEED close sans gagnant, ou une question jamais jouée, n'en a aucune et se supprime (constat reporté d'office), sauf si un quiz supprimé dont une partie existe encore la porte (décision #304). Livré par la tranche 1 du jalon.

### Garde de suppression des thèmes (implémentation du TODO CA-30 de l'US-004)

| # | Critère | Résultat attendu |
|---|---|---|
| CA-48 | Suppression d'un thème qui a des questions associées | `409 THEME_HAS_QUESTIONS` avec message `"Cannot delete this theme: questions are still associated with it."` |
| CA-49 | Suppression d'un thème sans questions associées | `204 No Content` (comportement inchangé) |

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md)

Les critères suivants s'appliquent à toutes les routes de cette US :

| # | Critère | Résultat attendu |
|---|---|---|
| CA-50 | Bearer token (voir annexe CA-Bearer) | Token absent/invalide/expiré → `401 UNAUTHORIZED` |
| CA-51 | Rôle administrateur (voir annexe CA-Forbidden) | Rôle insuffisant → `403 FORBIDDEN` |
| CA-52 | Rate limiting (voir annexe CA-RateLimit) | Dépassement → `429 RATE_LIMIT_EXCEEDED` avec header `Retry-After: 60` |
| CA-53 | Méthode HTTP (voir annexe CA-MethodNotAllowed ; corps JSON invalide, vide ou valide sans effet : jugé après le `401` et le `403`, jamais jugé pour le `405`, décision #92 ; URL à segment vide : `:id` vide, jugé comme un `:id` mal formé, décision #93) | `405 METHOD_NOT_ALLOWED` avec header `Allow` adapté |
| CA-54 | Erreur serveur (voir annexe CA-InternalError) | `500 INTERNAL_SERVER_ERROR` sans détails techniques |
| CA-55 | Tests unitaires et d'intégration | Couverture de tests ≥ 90% |

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-005 — CRUD des questions](diagrams/US-005-crud-questions.png)

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-005 — CRUD des questions](diagrams/US-005-crud-questions-sequence.png)

---

## 🧪 Cas de tests — requêtes cURL

> **Variables** à définir avant d'exécuter les commandes :
> ```bash
> BASE_URL=https://localhost:3000
> TOKEN=<votre_token_JWT_admin>                              # Obtenu via POST /api/v1/token (US-003)
> THEME_ID=018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a            # UUID d'un thème existant en base
> THEME_EMPTY_ID=018e4f5b-1a2b-7c3d-8e4f-5a6b7c8d9e0f      # UUID d'un thème sans question liée
> TOKEN_USER=<token_JWT_avec_role_user>                      # Token non-admin (pour CA-51)
> QUESTION_MCQ_ID=018e4f5c-2b3c-7d4e-9f5a-6b7c8d9e0f1a     # UUID d'une question MCQ existante
> QUESTION_SPD_ID=018e4f5d-3c4d-7e5f-0a6b-7c8d9e0f1a2b     # UUID d'une question SPEED existante
> ```

### Création — `POST /api/v1/questions`

**CA-1** — Créer une question MCQ avec tous les champs valides → `201 Created`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MCQ",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quelle est la capitale de la France ?",
    "choices": ["Paris", "Lyon", "Marseille", "Toulouse"],
    "correct_answer": "Paris",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-2** — Créer une question SPEED avec tous les champs valides → `201 Created` (`choices` absent de la réponse)

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le plus grand océan du monde ?",
    "correct_answer": "Pacifique",
    "level": 2,
    "time_limit": 15,
    "points": 20
  }'
```

**CA-3** — Titre normalisé (trim + collapse des espaces multiples) → `201 Created` avec titre normalisé

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "  Quel est   le plus long   fleuve du monde  ?",
    "correct_answer": "Nil",
    "level": 2,
    "time_limit": 20,
    "points": 15
  }'
# Vérifier que "title" dans la réponse vaut "Quel est le plus long fleuve du monde ?"
```

**CA-4** — Titre ne commençant pas par une majuscule Unicode → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "quel est le plus long fleuve du monde ?",
    "correct_answer": "Nil",
    "level": 2,
    "time_limit": 20,
    "points": 15
  }'
```

**CA-5** — Doublon de titre (insensible à la casse, sensible aux accents) → `409 QUESTION_ALREADY_EXISTS`

```bash
# Prérequis : la question "Quelle est la capitale de la France ?" existe déjà (cf. CA-1)
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MCQ",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "QUELLE EST LA CAPITALE DE LA FRANCE ?",
    "choices": ["Paris", "Lyon", "Marseille", "Toulouse"],
    "correct_answer": "Paris",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-6** — Type invalide → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "OPEN",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Qui a peint la Joconde ?",
    "correct_answer": "Léonard de Vinci",
    "level": 3,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-7** — `theme_id` inexistant → `400 INVALID_THEME`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-0000-0000-0000-000000000000",
    "title": "Qui a peint la Joconde ?",
    "correct_answer": "Léonard de Vinci",
    "level": 3,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-8** — `theme_id` mal formé (pas un UUID valide) → `400 INVALID_UUID`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "not-a-valid-uuid",
    "title": "Qui a peint la Joconde ?",
    "correct_answer": "Léonard de Vinci",
    "level": 3,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-9** — MCQ avec `choices` invalide (3 éléments au lieu de 4) → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MCQ",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Dans quel pays se trouve la Tour Eiffel ?",
    "choices": ["France", "Italie", "Espagne"],
    "correct_answer": "France",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-10** — MCQ avec `correct_answer` absent des `choices` → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MCQ",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Dans quel pays se trouve la Tour Eiffel ?",
    "choices": ["France", "Italie", "Espagne", "Portugal"],
    "correct_answer": "Allemagne",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-11** — SPEED avec `choices` présent → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Dans quel pays se trouve la Tour Eiffel ?",
    "choices": ["France", "Italie", "Espagne", "Portugal"],
    "correct_answer": "France",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-12** — SPEED sans `correct_answer` → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Dans quel pays se trouve la Tour Eiffel ?",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-13** — `level` hors plage (valeur > 5) → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quelle est la vitesse de la lumière ?",
    "correct_answer": "300 000 km/s",
    "level": 6,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-14** — `time_limit` hors plage (valeur < 5) → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quelle est la vitesse de la lumière ?",
    "correct_answer": "300 000 km/s",
    "level": 3,
    "time_limit": 2,
    "points": 10
  }'
```

**CA-15** — `points` hors plage (valeur > 50) → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quelle est la vitesse de la lumière ?",
    "correct_answer": "300 000 km/s",
    "level": 3,
    "time_limit": 30,
    "points": 100
  }'
```

**CA-16** — L'ID retourné est un UUIDv7 → vérifier le format dans la réponse `201`

```bash
curl -s -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Combien de planètes compte le système solaire ?",
    "correct_answer": "8",
    "level": 1,
    "time_limit": 10,
    "points": 5
  }'
# Vérifier que le champ "id" de la réponse respecte le format UUID (8-4-4-4-12)
# et que le 4ème bloc commence par "7" (version UUIDv7)
```

**CA-17** — Horodatages ISO 8601 UTC → `created_at` rempli, `last_updated_at` à `null`

```bash
curl -s -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le symbole chimique de l'\''or ?",
    "correct_answer": "Au",
    "level": 2,
    "time_limit": 15,
    "points": 10
  }'
# Vérifier : "created_at" est une date ISO 8601 UTC (ex. "2026-03-09T14:30:00.000Z")
# et "last_updated_at" vaut null
```

**CA-18** — `image_path` ou `audio_path` dans le body du POST → `400 UNKNOWN_FIELDS`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le symbole chimique de l'\''argent ?",
    "correct_answer": "Ag",
    "level": 2,
    "time_limit": 15,
    "points": 10,
    "image_path": "/images/argent.jpg"
  }'
```

**CA-19** — Champ inconnu dans le body → `400 UNKNOWN_FIELDS`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le symbole chimique de l'\''argent ?",
    "correct_answer": "Ag",
    "level": 2,
    "time_limit": 15,
    "points": 10,
    "difficulty": "easy"
  }'
```

**CA-20** — `Content-Type` incorrect → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: text/plain" \
  -d '{"type":"SPEED","theme_id":"018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a","title":"Test du content type post","correct_answer":"Test","level":1,"time_limit":10,"points":5}'
```

### Lecture d'une question — `GET /api/v1/questions/:id`

**CA-21** — Récupérer une question MCQ → `200 OK` avec `choices`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions/$QUESTION_MCQ_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-22** — Récupérer une question SPEED → `200 OK` sans `choices`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-23** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions/018e4f5a-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-24** — ID mal formé → `400 INVALID_UUID`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions/not-a-valid-uuid" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-25** — Body éventuel ignoré silencieusement → aucune erreur

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions/$QUESTION_MCQ_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"ignored": "body"}'
```

### Lecture de la liste — `GET /api/v1/questions`

> **Note :** Les cas de tests de filtrage avancé (CA-1 à CA-12 de l'US-006) sont documentés dans **[US-006 — Filtrage avancé de la liste des questions](US-006-questions-filtrage.md)**.

**CA-26** — Récupérer la liste paginée → `200 OK` avec `{ data, page, limit, total, total_pages }`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-27** — Tri par date de création descendant → vérifier que `data[0].created_at` ≥ `data[1].created_at`

```bash
curl -s -X GET "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN"
# Inspecter la réponse : data[0].created_at doit être >= data[1].created_at
```

**CA-28** — Paramètres de pagination par défaut (`page=1`, `limit=20`) appliqués si non fournis

```bash
curl -s -X GET "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN"
# Vérifier "page": 1 et "limit": 20 dans la réponse
```

**CA-29** — `limit` > 100 → `400 INVALID_PAGINATION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions?limit=200" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-30** — `page` invalide (valeur négative) → `400 INVALID_PAGINATION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions?page=-1" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-31** — Page au-delà du total → `200 OK` avec `data: []` et métadonnées correctes

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions?page=9999" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-32** — Aucune question en base → `200 OK` avec `{ "data": [], "page": 1, "limit": 20, "total": 0, "total_pages": 0 }`

```bash
# À exécuter sur une base vide (ou après avoir supprimé toutes les questions)
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN"
```

### Modification complète — `PUT /api/v1/questions/:id`

**CA-33** — Modifier une question MCQ avec tous les champs valides → `200 OK`, `last_updated_at` mis à jour

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_MCQ_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MCQ",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quelle est la capitale de la France (mise à jour) ?",
    "choices": ["Paris", "Lyon", "Bordeaux", "Toulouse"],
    "correct_answer": "Paris",
    "level": 2,
    "time_limit": 20,
    "points": 15
  }'
```

**CA-34** — Modifier une question SPEED avec tous les champs valides → `200 OK`, `last_updated_at` mis à jour

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le plus grand océan du monde (mise à jour) ?",
    "correct_answer": "Pacifique",
    "level": 3,
    "time_limit": 20,
    "points": 25
  }'
```

**CA-35** — Règles de validation du POST s'appliquent (ex. titre trop court) → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Court",
    "correct_answer": "Test",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-36** — Changement de type → `400 TYPE_CHANGE_NOT_ALLOWED`

```bash
# QUESTION_MCQ_ID est de type MCQ, on tente de la passer en SPEED
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_MCQ_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quelle est la capitale de la France ?",
    "correct_answer": "Paris",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-37** — Données identiques à l'existant → `200 OK`, `last_updated_at` non modifié

> Précision (décision #29) : « identiques » se juge sur les valeurs **après** la normalisation du CA-35, celles qui seraient écrites. Un body qui ne diffère du stocké que par des espaces superflus (titre, réponse, `choices`) est donc identique. L'**ordre** des `choices` compte : les buzzers affichent les propositions A/B/C/D dans l'ordre du tableau (US-011 CA-10), un autre ordre est un changement.

```bash
# Envoyer exactement les mêmes données que la question actuelle
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le plus grand océan du monde ?",
    "correct_answer": "Pacifique",
    "level": 2,
    "time_limit": 15,
    "points": 20
  }'
# Vérifier que last_updated_at n'a pas changé par rapport à avant l'appel
```

**CA-38** — `id` dans le body ne correspond pas à l'URL → `400 ID_MISMATCH` ; `id` mal formé → `400 INVALID_UUID`

> Précision (décision #30) : la forme des ID se contrôle **avant** leur comparaison, et avant tout autre contrôle du `PUT`. Dans l'ordre : (1) l'ID de l'URL n'est pas un UUID valide → `400 INVALID_UUID` (comme `GET` CA-24 et `DELETE` CA-46) ; (2) l'`id` du body est présent mais n'est pas un UUID valide → `400 INVALID_UUID`, même s'il diffère de l'URL ; (3) l'`id` du body est un UUID valide mais diffère de l'URL → `400 ID_MISMATCH`. Un `id` présent dans le body qui n'est pas une chaîne (`null`, nombre…) n'est pas un UUID valide : `400 INVALID_UUID`.

```bash
# Cas (3) : id bien formé mais différent de l'URL → 400 ID_MISMATCH
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "id": "018e4f5a-0000-0000-0000-000000000001",
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le plus grand océan du monde ?",
    "correct_answer": "Pacifique",
    "level": 2,
    "time_limit": 15,
    "points": 20
  }'
```

```bash
# Cas (2) : id du body mal formé → 400 INVALID_UUID (et non ID_MISMATCH)
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "id": "pas-un-uuid",
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le plus grand océan du monde ?",
    "correct_answer": "Pacifique",
    "level": 2,
    "time_limit": 15,
    "points": 20
  }'
```

**CA-39** — Titre déjà pris par une autre question → `409 QUESTION_ALREADY_EXISTS`

```bash
# QUESTION_SPD_ID est SPEED, tenter de lui donner le titre de la MCQ (QUESTION_MCQ_ID)
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quelle est la capitale de la France ?",
    "correct_answer": "Paris",
    "level": 2,
    "time_limit": 15,
    "points": 20
  }'
```

**CA-40** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/018e4f5a-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Question inexistante à modifier ?",
    "correct_answer": "Test",
    "level": 1,
    "time_limit": 30,
    "points": 10
  }'
```

**CA-41** — `Content-Type` incorrect → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: text/plain" \
  -d '{"type":"SPEED","theme_id":"018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a","title":"Test du content type put","correct_answer":"Test","level":1,"time_limit":30,"points":10}'
```

**CA-42** — `image_path` dans le body du PUT → `400 UNKNOWN_FIELDS`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le plus grand océan du monde ?",
    "correct_answer": "Pacifique",
    "level": 2,
    "time_limit": 15,
    "points": 20,
    "image_path": "/images/ocean.jpg"
  }'
```

**CA-43** — Champ métier manquant dans le PUT → `400 VALIDATION_ERROR`

```bash
# correct_answer, level, time_limit et points sont absents
curl -s -w "\n→ HTTP %{http_code}\n" -X PUT "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "SPEED",
    "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
    "title": "Quel est le plus grand océan du monde ?"
  }'
```

### Suppression — `DELETE /api/v1/questions/:id`

**CA-44** — Supprimer une question existante → `204 No Content`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-44b** — Supprimer une question qui a une image → `204 No Content`, puis le fichier répond `404`

```bash
# Prérequis : $QUESTION_SPD_ID a une image (US-016 CA-1), hors de tout quiz et jamais jouée
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN"
curl -s -w "\n→ HTTP %{http_code}\n" "$BASE_URL/uploads/questions/$QUESTION_SPD_ID-image.jpg" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-44a** — Question hors de tout quiz, déjà jouée → `409 QUESTION_IN_GAME`

```bash
# Prérequis : $QUESTION_MCQ_ID a été corrigée dans une partie, puis retirée de tout quiz (PUT du quiz)
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$QUESTION_MCQ_ID" \
  -H "Authorization: Bearer $TOKEN"
# Attendu : {"status":409,"error":"QUESTION_IN_GAME","message":"Cannot delete this question: it was played in a game."}
```

**CA-45** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/018e4f5a-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-46** — ID mal formé → `400 INVALID_UUID`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/not-a-valid-uuid" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-47** — Body éventuel ignoré silencieusement → aucune erreur

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$QUESTION_SPD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"ignored": "body"}'
```

### Garde de suppression des thèmes

**CA-48** — Suppression d'un thème avec questions associées → `409 THEME_HAS_QUESTIONS`

```bash
# THEME_ID doit référencer un thème ayant au moins une question liée
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/themes/$THEME_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-49** — Suppression d'un thème sans questions → `204 No Content`

```bash
# THEME_EMPTY_ID référence un thème sans aucune question liée
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/themes/$THEME_EMPTY_ID" \
  -H "Authorization: Bearer $TOKEN"
```

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md) pour tous les cas de test de sécurité (CA-Bearer, CA-Forbidden, CA-RateLimit, CA-MethodNotAllowed, CA-InternalError).

**Exemples rapides contextualisés à cette US** :

```bash
# CA-50a — Token absent
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions"
# Attendu : 401 UNAUTHORIZED

# CA-50b — Token invalide
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer token_invalide"
# Attendu : 401 UNAUTHORIZED

# CA-51 — Rôle insuffisant
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
# Attendu : 403 FORBIDDEN
```

Consulter l'annexe pour les autres cas (rate limiting, méthode non supportée, erreur serveur).
```

**CA-55** — Couverture de tests ≥ 90%

```bash
# Depuis le répertoire du serveur Node.js
npm run test -- --coverage
# Inspecter le rapport Jest : lignes, fonctions et branches couvertes ≥ 90%
```

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Schéma de la table

```sql
CREATE TABLE T_QUESTION_QST
(
    QST_ID              TEXT PRIMARY KEY,
    QST_TYPE            TEXT NOT NULL CHECK (QST_TYPE IN ('MCQ', 'SPEED')),
    QST_THEME_ID        TEXT NOT NULL REFERENCES T_THEME_THM (THM_ID),
    QST_TITLE           TEXT NOT NULL UNIQUE COLLATE NOCASE,
    QST_CHOICE_A        TEXT DEFAULT NULL,
    QST_CHOICE_B        TEXT DEFAULT NULL,
    QST_CHOICE_C        TEXT DEFAULT NULL,
    QST_CHOICE_D        TEXT DEFAULT NULL,
    QST_CORRECT_ANSWER  TEXT NOT NULL,
    QST_LEVEL           INTEGER NOT NULL CHECK (QST_LEVEL BETWEEN 1 AND 5),
    QST_TIME_LIMIT      INTEGER NOT NULL CHECK (QST_TIME_LIMIT BETWEEN 5 AND 60),
    QST_POINTS          INTEGER NOT NULL CHECK (QST_POINTS BETWEEN 1 AND 50),
    QST_IMAGE_PATH      TEXT DEFAULT NULL,
    QST_AUDIO_PATH      TEXT DEFAULT NULL,
    QST_CREATED_AT      TEXT NOT NULL,
    QST_LAST_UPDATED_AT TEXT DEFAULT NULL
);
```

### Validation du titre — Pipeline de normalisation

```
Entrée brute
  → 1. Trim (suppression espaces début/fin)
  → 2. Collapse (espaces multiples → espace simple)
  → 3. Vérification non vide
  → 4. Vérification longueur (10–250 caractères)
  → 5. Vérification commence par une majuscule Unicode (\p{Lu})
  → 6. Vérification unicité (COLLATE NOCASE) en base
```

### Validation du correct_answer et des choices

```
correct_answer :
  → 1. Trim
  → 2. Vérification non vide (1–40 caractères)

choices (MCQ uniquement) :
  → 1. Tableau d'exactement 4 éléments
  → 2. Chaque élément : trim, non vide, 1–40 caractères
  → 3. Unicité des 4 choix (insensible à la casse)
  → 4. correct_answer doit correspondre à l'un des 4 choices (insensible à la casse)
```

### Versioning API

Voir [Conventions techniques — Versioning API](../shared/CONVENTIONS-TECHNIQUES.md#-versioning-api).

### Format JSON — Convention snake_case

**Question MCQ unitaire :**

```json
{
  "id": "018e4f5c-2b3c-7d4e-9f5a-6b7c8d9e0f1a",
  "type": "MCQ",
  "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
  "title": "Quelle est la capitale de la France ?",
  "choices": ["Paris", "Lyon", "Marseille", "Toulouse"],
  "correct_answer": "Paris",
  "level": 1,
  "time_limit": 30,
  "points": 10,
  "image_path": null,
  "audio_path": null,
  "created_at": "2026-03-09T14:30:00.000Z",
  "last_updated_at": null
}
```

**Question SPEED unitaire :**

```json
{
  "id": "018e4f5d-3c4d-7e5f-0a6b-7c8d9e0f1a2b",
  "type": "SPEED",
  "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
  "title": "Quel est le plus grand océan du monde ?",
  "correct_answer": "Pacifique",
  "level": 2,
  "time_limit": 15,
  "points": 20,
  "image_path": null,
  "audio_path": null,
  "created_at": "2026-03-09T14:35:00.000Z",
  "last_updated_at": null
}
```

**Liste paginée :**

```json
{
  "data": [
    {
      "id": "018e4f5d-3c4d-7e5f-0a6b-7c8d9e0f1a2b",
      "type": "SPEED",
      "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
      "title": "Quel est le plus grand océan du monde ?",
      "correct_answer": "Pacifique",
      "level": 2,
      "time_limit": 15,
      "points": 20,
      "image_path": null,
      "audio_path": null,
      "created_at": "2026-03-09T14:35:00.000Z",
      "last_updated_at": null
    },
    {
      "id": "018e4f5c-2b3c-7d4e-9f5a-6b7c8d9e0f1a",
      "type": "MCQ",
      "theme_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
      "title": "Quelle est la capitale de la France ?",
      "choices": ["Paris", "Lyon", "Marseille", "Toulouse"],
      "correct_answer": "Paris",
      "level": 1,
      "time_limit": 30,
      "points": 10,
      "image_path": null,
      "audio_path": null,
      "created_at": "2026-03-09T14:30:00.000Z",
      "last_updated_at": null
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 2,
  "total_pages": 1
}
```

---

## 📡 Endpoints

| Méthode | URL | Description | Auth | Code succès |
|---|---|---|---|---|
| `POST` | `/api/v1/questions` | Créer une question | Bearer (admin) | `201 Created` |
| `GET` | `/api/v1/questions` | Lister les questions (paginé) | Bearer (admin) | `200 OK` |
| `GET` | `/api/v1/questions/:id` | Récupérer une question | Bearer (admin) | `200 OK` |
| `PUT` | `/api/v1/questions/:id` | Modifier entièrement une question | Bearer (admin) | `200 OK` |
| `DELETE` | `/api/v1/questions/:id` | Supprimer une question | Bearer (admin) | `204 No Content` |

> **Note :** Le filtrage avancé (`theme_id`, `type`, `level`, plages) est spécifié dans **[US-006](US-006-questions-filtrage.md)**. La modification partielle PATCH est spécifiée dans **[US-007](US-007-questions-patch.md)**.

### Headers `Allow` par ressource

| URL | Méthodes autorisées |
|---|---|
| `/api/v1/questions` | `GET, POST` |
| `/api/v1/questions/:id` | `GET, PUT, PATCH, DELETE` |

> **Note :** Le header `Allow` pour `/api/v1/questions/:id` inclut `PATCH`, et la méthode `PATCH` est implémentée par **[US-007](US-007-questions-patch.md)** (décision #268).

### Paramètres de pagination — `GET /api/v1/questions`

| Paramètre | Type | Description |
|---|---|---|
| `page` | `integer` | Numéro de page (défaut : 1) |
| `limit` | `integer` | Nombre d'éléments par page (défaut : 20, max : 100) |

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
| `INVALID_THEME` | `400` | `"The provided theme_id does not reference an existing theme."` | Référence de thème inexistant |
| `TYPE_CHANGE_NOT_ALLOWED` | `400` | `"The question type cannot be changed."` | Tentative de changement de type (MCQ ↔ SPEED) via PUT |
| `QUESTION_ALREADY_EXISTS` | `409` | `"A question with this title already exists."` | Doublon de titre (comparaison insensible à la casse) |
| `THEME_HAS_QUESTIONS` | `409` | `"Cannot delete this theme: questions are still associated with it."` | Suppression d'un thème avec questions liées |
| `QUESTION_IN_GAME` | `409` | `"Cannot delete this question: it was played in a game."` | Suppression d'une question hors de tout quiz qui a des réponses enregistrées dans une partie, ou que porte un quiz supprimé dont une partie existe encore (CA-44a, décisions #177 et #304) |
| `QUESTION_IN_GAME` | `409` | `"Cannot update this question: it belongs to the quiz of an active game."` | Modification d'une question du quiz de la partie active (CA-43a, US-007 CA-19a, US-016 CA-14a et CA-21a) |

---

**Format standard des réponses d'erreur** — Voir [Format standard des réponses d'erreur](error-codes.md#-format-standard-des-réponses-derreur)

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| CRUD de base des questions (POST, GET, GET list, PUT, DELETE) | Filtrage avancé de la liste (→ **US-006**) |
| Validation et normalisation du titre | Modification partielle PATCH (→ **US-007**) |
| Validation des choices, correct_answer, level, time_limit, points | Upload et gestion des fichiers médias (US dédiée) |
| Cohérence type/champs (MCQ vs SPEED) | Interface Angular de gestion des questions |
| Pagination de la liste (page, limit) | Recherche full-text dans les questions |
| Garde de suppression des thèmes (implémentation TODO CA-30 US-004) | Déploiement / CI-CD |
| Création de la table `T_QUESTION_QST` dans le schéma de la base | |
| Champs `image_path` et `audio_path` (null par défaut ; ni le `PUT` ni le `PATCH` ne les modifient, décision #268) | |
| Gestion complète des erreurs | |
| Réutilisation des middlewares `authenticate` et `authorize` | |
| Rate limiting (100 req/min) | |
| Tests unitaires et d'intégration (couverture ≥ 90%) | |

---

## 🔍 Points de vigilance

### Unicité insensible à la casse du titre

Le repository compare les titres en JavaScript (décision #319) : casse ignorée sur toutes les lettres, accents distincts, locale `fr` fixe (`« Où se trouve Édimbourg »` et `« OÙ SE TROUVE ÉDIMBOURG »` sont un seul titre, `« Ou se trouve Edimbourg »` en est un autre). La vérification avant insertion ou mise à jour répond `409` plutôt qu'une erreur SQL brute. `COLLATE NOCASE` de la table reste comme filet : il ne replie que l'ASCII et refuse donc en base moins que la règle.

### Cohérence type / champs conditionnels

Le champ `choices` (4 colonnes en base) n'a de sens que pour les questions MCQ. Pour les questions SPEED, ces colonnes doivent rester à `NULL`. L'API ne doit **jamais** retourner le champ `choices` dans la réponse JSON d'une question SPEED. Inversement, une question MCQ doit toujours retourner `choices` sous forme de tableau de 4 chaînes.

### Insensibilité à la casse des `choices` (décision #105)

« Insensible à la casse » veut dire : deux `choices`, ou un `correct_answer` et un choix, sont égaux quand leurs formes après `toLowerCase()` sont égales. Aucun autre repliement n'est fait : `ß` et `SS` sont deux choix distincts, `ß` n'est pas lu comme `ss`. S'applique au `POST` et au `PUT` (CA-9, CA-10, CA-35).

### Limite du body d'un `DELETE` (décision #107)

Le `DELETE` ignore son body (CA-47) mais la limite par défaut de Fastify s'applique : un body de plus de 1 MiB (1 048 576 octets ; 1 MiB exactement est accepté) répond `413` avec le corps d'erreur de Fastify, **pas** le corps standard du hub :

```json
{ "statusCode": 413, "code": "FST_ERR_CTP_BODY_TOO_LARGE", "error": "Payload Too Large", "message": "Request body is too large" }
```

Constaté sur le serveur assemblé (`Content-Type` `application/json` ou `text/plain`). Un body sous la limite reste ignoré (`204`), quel que soit le `Content-Type`, même absent ou vide (décisions #82 et #308).

### Validation croisée correct_answer / choices

Pour les questions MCQ, le `correct_answer` doit correspondre exactement (insensible à la casse) à l'un des 4 `choices`. Cette validation s'applique :
- Au **POST** : `correct_answer` doit être dans `choices`.
- Au **PUT** : `correct_answer` doit être dans les nouveaux `choices`.

### Immutabilité du type

Le champ `type` ne peut pas être modifié après la création. En PUT, le `type` doit être fourni mais doit correspondre au type actuel.

### PUT sans changement réel

Lorsqu'un `PUT` est effectué avec des données identiques à l'existant, la colonne `QST_LAST_UPDATED_AT` ne doit **pas** être mise à jour. Le serveur doit comparer l'état normalisé entrant avec l'état stocké avant de décider de mettre à jour l'horodatage.

### Intégrité référentielle — FK vers T_THEME_THM

Le champ `QST_THEME_ID` est une clé étrangère vers `T_THEME_THM.THM_ID`. La vérification de l'existence du thème doit être effectuée côté application (avant insertion/mise à jour) pour retourner un message d'erreur métier explicite (`400 INVALID_THEME`) plutôt qu'une erreur SQL de contrainte FK.

### Garde de suppression des thèmes

L'implémentation du TODO CA-30 de l'US-004 consiste à vérifier, avant toute suppression d'un thème, s'il existe des questions associées via une requête `SELECT COUNT(*) FROM T_QUESTION_QST WHERE QST_THEME_ID = ?`. Si le compteur est > 0, la suppression est refusée avec une erreur `409 THEME_HAS_QUESTIONS`.

### Cohérence UUIDv7 et horodatage

L'UUIDv7 et le `created_at` étant tous deux générés côté Node.js, il est recommandé de les générer au même instant pour garantir la cohérence entre le timestamp intégré dans l'UUIDv7 et la valeur de `created_at`.

### Sécurité des erreurs 500

Voir [Annexe — Critères de sécurité transversaux — CA-InternalError](../shared/SECURITE-TRANSVERSALE.md#erreurs-serveur-500-internal_server_error). Les erreurs internes ne doivent jamais exposer de détails techniques dans la réponse API.

### US de complétion

- **Filtrage avancé** de la liste (`theme_id`, `type`, `level`, plages) : voir **[US-006](US-006-questions-filtrage.md)**.
- **Modification partielle** PATCH (JSON Merge Patch RFC 7396, `image_path`, `audio_path`) : voir **[US-007](US-007-questions-patch.md)**.
