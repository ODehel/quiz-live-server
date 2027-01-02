![Page de couverture — US-007](diagrams/covers/US-007-cover.png)

# US-007 — Modification partielle des questions (PATCH)

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant qu'** administrateur,
> **je veux** modifier partiellement une question en envoyant uniquement les champs à mettre à jour,
> **afin de** corriger une question sans devoir renvoyer l'intégralité de ses données.

---

## ✅ Critères d'acceptance

### Modification partielle — `PATCH /api/v1/questions/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Modifier partiellement une question (un ou plusieurs champs) | `200 OK` avec la question mise à jour, `last_updated_at` mis à jour |
| CA-2 | Format JSON Merge Patch (RFC 7396) : champ absent = non modifié | Seuls les champs présents dans le body sont modifiés |
| CA-3 | Un champ obligatoire envoyé à `null` | `400 VALIDATION_ERROR` (les champs obligatoires ne peuvent pas être nullifiés) |
| CA-4 | `choices` envoyé à `null` sur une question MCQ | `400 VALIDATION_ERROR` |
| CA-5 | Le champ `type` n'est pas modifiable via PATCH | Présent → `400 TYPE_CHANGE_NOT_ALLOWED` |
| CA-6 | Le champ `id` n'est pas modifiable via PATCH | Présent → `400 UNKNOWN_FIELDS` |
| CA-7 | Modification du `theme_id` vers un thème existant | `200 OK`, le `theme_id` est mis à jour |
| CA-8 | Modification du `theme_id` vers un thème inexistant | `400 INVALID_THEME` |
| CA-9 | Modification du `title` : mêmes règles de validation que le POST | Trim, collapse, majuscule, longueur, unicité |
| CA-10 | Modification de `choices` : mêmes règles que le POST (4 éléments, 1–40 car., distincts) | Validation complète |
| CA-11 | PATCH avec `choices` sur une question SPEED | `400 VALIDATION_ERROR` (une question SPEED ne peut pas avoir de `choices`) |
| CA-12 | Modification de `correct_answer` : doit correspondre à un des `choices` actuels (ou des nouveaux `choices` si fournis dans le même PATCH) | Sinon → `400 VALIDATION_ERROR` |
| CA-13 | Modification de `level`, `time_limit`, `points` : mêmes règles que le POST | Plages respectées |
| CA-16 | Les données envoyées sont identiques à l'existant | `200 OK` avec la question inchangée, `last_updated_at` **non modifié** |
| CA-17 | ID inexistant | `404 NOT_FOUND` |
| CA-18 | Le `Content-Type` doit être `application/json` | Sinon → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| CA-19 | Body vide `{}` | `200 OK` avec la question inchangée (aucune modification) |
| CA-19a | **Ajouté (décision #317).** Modifier une question du quiz de la partie active | `409 QUESTION_IN_GAME`, rien n'est écrit ; une requête sans changement réel reste en `200` (CA-16, CA-19) |

> **Note du 2026-12-19 (décisions #54, #258 et #268)** — CA-14 et CA-15 (`image_path` et `audio_path` modifiables par `PATCH`) sont retirés, sur choix d'Olivier : les médias ne se gèrent que par les routes d'envoi d'US-016, comme au `PUT` (US-005 CA-42 et CA-43) ; `image_path` ou `audio_path` présent dans le body, quelle que soit la valeur (`null`, chaîne vide, chemin), répond `400 UNKNOWN_FIELDS`. CA-25 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré comme CA-18 d'US-006 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée) ; le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc ni CA-14, ni CA-15, ni CA-25.

### Ordre des contrôles du `PATCH` et constats reportés (décision #268)

> Constats reportés d'office. Un seul touche des données de partie : une question déjà jouée ou dans un quiz reste modifiable, sauf pendant une partie de ce quiz (CA-19a) (comme le `PUT`, voir plus bas), reporté d'office et à challenger ; les autres ne touchent ni joueur, ni maître du jeu, ni buzzer, ni écran, ni score. **Aucun CA n'est ajouté, retiré ni renuméroté** (hors la note ci-dessus). Le code fait ce qui est écrit ici.

L'ordre est celui du `PUT` (US-005, décisions #102, #30, #96) là où le CDC ne tranche pas ; une requête peut cumuler plusieurs erreurs, une réponse ne porte qu'un code.

| Rang | Contrôle | Réponse |
|---|---|---|
| 1 | Limite de débit, authentification, rôle (CA-20 à CA-22) | `429`, `401`, `403` |
| 2 | `Content-Type` non conforme (CA-18), charset compris | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| 3 | JSON invalide | `400` |
| 4 | `:id` du chemin mal formé | `400 INVALID_UUID` |
| 5 | Corps non objet | `400 INVALID_BODY` |
| 6 | Champ hors des sept champs modifiables et de `type` : `id` (CA-6), `image_path`, `audio_path`, tout autre | `400 UNKNOWN_FIELDS` |
| 7 | `type` présent, même identique ou `null` (CA-5) | `400 TYPE_CHANGE_NOT_ALLOWED` |
| 8 | Champ modifiable à `null` (CA-3, CA-4) | `400 VALIDATION_ERROR` (« Question <champ> must not be null. ») |
| 9 | `:id` inexistant (CA-17) | `404 NOT_FOUND` |
| 10 | Contrôles de la question résultante, dans l'ordre du `PUT` (décisions #19 à #29) : forme du `theme_id` (`INVALID_UUID`), types, titre, `choices`, `correct_answer`, plages ; `choices` sur une question `SPEED` (CA-11) ; thème inexistant (CA-8, décision #26) | `400` |
| 11 | Titre déjà pris par une autre question | `409 QUESTION_ALREADY_EXISTS` |
| 12 | Aucun changement réel (CA-16, CA-19) : aucun `UPDATE`, `last_updated_at` inchangé | `200` |
| 13 | La question appartient au quiz de la partie active (CA-19a) | `409 QUESTION_IN_GAME` |

- **L'`id` du body n'est pas comparé à l'URL** : il est un champ inconnu (CA-6), jamais `ID_MISMATCH` ni `INVALID_UUID` (le `PUT`, lui, accepte un `id` identique, US-005 CA-38).
- **Les champs inconnus passent avant `type`**, comme au `PUT` ; `type` passe avant les `null` (CA-5 : « immédiatement »).
- **Le `404` passe avant les contrôles des valeurs** : la question résultante demande la question stockée. Au `PUT`, les valeurs sont jugées avant le `404`.
- **Pas de refus sur une question déjà jouée ni dans un quiz, hors partie active** (CA-19a, décision #317) : comme le `PUT`, le `PATCH` modifie le contenu d'une question jouée ou rattachée à un quiz (les réponses enregistrées gardent leur `question_id`). À rouvrir avec la partie jouée si l'on veut figer une question jouée.
- **La question résultante est jugée comme celle d'un `PUT`** : même validateur, mêmes messages ; la comparaison avec la question stockée se fait après normalisation (espaces du titre, de la réponse et des `choices`), l'ordre des `choices` compte (US-005 CA-37).
- **`choices: null` sur une `SPEED`** : `VALIDATION_ERROR` du `null` (rang 8), avant la règle de la `SPEED` (CA-11) ; même code, message différent.

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md)

Les critères suivants s'appliquent à toutes les routes de cette US :

| # | Critère | Résultat attendu |
|---|---|---|
| CA-20 | Bearer token (voir annexe CA-Bearer) | Token absent/invalide/expiré → `401 UNAUTHORIZED` |
| CA-21 | Rôle administrateur (voir annexe CA-Forbidden) | Rôle insuffisant → `403 FORBIDDEN` |
| CA-22 | Rate limiting (voir annexe CA-RateLimit) | Dépassement → `429 RATE_LIMIT_EXCEEDED` avec header `Retry-After: 60` |
| CA-23 | Méthode HTTP (voir annexe CA-MethodNotAllowed) | `405 METHOD_NOT_ALLOWED` avec header `Allow` adapté |
| CA-24 | Erreur serveur (voir annexe CA-InternalError) | `500 INTERNAL_SERVER_ERROR` sans détails techniques |

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-007 — Modification partielle des questions (PATCH)](diagrams/US-007-questions-patch.png)

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-007 — Modification partielle des questions (PATCH)](diagrams/US-007-questions-patch-sequence.png)

---

## 🧪 Cas de tests — requêtes cURL

> **Variables** à définir avant d'exécuter les commandes :
> ```bash
> BASE_URL=https://localhost:3000
> TOKEN=<votre_token_JWT_admin>           # Obtenu via POST /api/v1/token (US-003)
> TOKEN_BUZZER=<token_JWT_buzzer>         # Token avec rôle buzzer (pour CA-21)
> QUESTION_ID=<uuid_question_créée>      # Renseigné après création via POST (US-005)
> THEME_ID=018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a
> ```

### Modification partielle — `PATCH /api/v1/questions/:id`

**CA-1** — Modifier un seul champ (`level`) → `200 OK` avec la question mise à jour

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"level": 4}'
```

**CA-2** — Seul le champ envoyé est modifié (les autres restent inchangés) → `200 OK`

```bash
# Vérifier que seul "level" a changé dans la réponse
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"points": 200}'
```

**CA-3** — Champ obligatoire à `null` → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title": null}'
```

**CA-5** — `type` présent dans le body → `400 TYPE_CHANGE_NOT_ALLOWED`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type": "SPEED"}'
```

**CA-6** — `id` présent dans le body → `400 UNKNOWN_FIELDS`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"id": "018e4f5a-0000-0000-0000-000000000001", "level": 2}'
```

**CA-7** — Modification du `theme_id` vers un thème existant → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"theme_id\": \"$THEME_ID\"}"
```

**CA-8** — Modification du `theme_id` vers un thème inexistant → `400 INVALID_THEME`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"theme_id": "018e4f5a-0000-0000-0000-000000000000"}'
```

**CA-12** — `correct_answer` ne correspond pas aux `choices` → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"correct_answer": "Réponse inexistante dans choices"}'
```

**`image_path` présent** (CA-14 et CA-15 retirés, décision #268) → `400 UNKNOWN_FIELDS`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"image_path": null}'
```

**CA-16** — Données identiques à l'existant → `200 OK`, `last_updated_at` non modifié

```bash
# Récupérer d'abord la question, puis envoyer exactement les mêmes valeurs
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"level": 3}'
# Vérifier que "last_updated_at" est identique avant et après
```

**CA-17** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/018e4f5a-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"level": 2}'
```

**CA-18** — Content-Type incorrect → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: text/plain" \
  -d '{"level": 2}'
```

**CA-19** — Body vide `{}` → `200 OK` sans modification

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md) pour tous les cas de test de sécurité.

**Exemples rapides contextualisés à cette US** :

```bash
# CA-20 — Token absent
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Content-Type: application/json" \
  -d '{"level": 2}'
# Attendu : 401 UNAUTHORIZED

# CA-21 — Rôle insuffisant
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/questions/$QUESTION_ID" \
  -H "Authorization: Bearer $TOKEN_BUZZER" \
  -H "Content-Type: application/json" \
  -d '{"level": 2}'
# Attendu : 403 FORBIDDEN
```

Consulter l'annexe pour les autres cas (rate limiting, méthode non supportée, erreur serveur).

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Sémantique JSON Merge Patch (RFC 7396)

```
Body entrant
  → Champ absent      → champ non modifié (conservé tel quel en base)
  → Champ présent     → champ mis à jour avec la nouvelle valeur
  → Champ à null      → 400 VALIDATION_ERROR (aucun champ modifiable n'est nullable ;
                         image_path et audio_path sont refusés en UNKNOWN_FIELDS, décision #268)
```

### Validation croisée `correct_answer` / `choices`

La validation de `correct_answer` porte sur l'**état résultant** de la question (fusion des données existantes avec les champs du body PATCH) :

```
État résultant = données existantes ← écrasées par les champs présents dans le body
correct_answer résultant ∈ choices résultants ?
  → Non → 400 VALIDATION_ERROR
  → Oui → OK
```

### Détection d'absence de changement réel

Avant d'effectuer la mise à jour en base, le serveur compare l'état résultant (fusion) avec l'état existant. Si les données sont identiques, aucun `UPDATE` n'est exécuté et `last_updated_at` n'est **pas** modifié.

### Versioning API

Voir [Conventions techniques — Versioning API](../shared/CONVENTIONS-TECHNIQUES.md#-versioning-api).

### Structure des fichiers

```
src/questions/
  question-route.ts                      ← endpoint PATCH /api/v1/questions/:id (ajouté par US-007)
  question-service.interface.ts          ← patchQuestion(id, fields)
  default-question-service.ts            ← patchQuestion : refus des champs, fusion avec la question stockée, puis les contrôles du PUT
  question-route.test.ts                 ← tests de la route (service simulé)
  default-question-service.test.ts       ← tests du service
  question-patch-routes-server.test.ts   ← tests sur le hub assemblé (jetons, SQLite)
```

---

## 📡 Endpoints

| Méthode | URL | Description | Auth | Code succès |
|---|---|---|---|---|
| `PATCH` | `/api/v1/questions/:id` | Modifier partiellement une question | Bearer (admin) | `200 OK` |

### Headers `Allow` par ressource

| URL | Méthodes autorisées |
|---|---|
| `/api/v1/questions` | `GET, POST` |
| `/api/v1/questions/:id` | `GET, PUT, PATCH, DELETE` |

---

## 🔐 Authentification et autorisation

Voir l'[Annexe — Authentification et autorisation](../shared/AUTHENTIFICATION.md) pour le mécanisme JWT, la structure du payload et l'architecture middleware.

Les middlewares `authenticate` et `authorize('admin')` définis en [US-003](US-003-authentication-token.md) sont réutilisés sur toutes les routes de cette US.

---

## 🚨 Catalogue des erreurs

### Codes standards
Voir le [Catalogue centralisé des codes d'erreur](error-codes.md#1️⃣-codes-derreur-standards-transversaux)

### Codes spécifiques à cette US

Voir le [Catalogue — Questions (US-005 & US-006)](error-codes.md#questions-us-005--us-006)

---

**Format standard des réponses d'erreur** — Voir [Format standard des réponses d'erreur](error-codes.md#-format-standard-des-réponses-derreur)

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Modification partielle via PATCH (RFC 7396 JSON Merge Patch) | CRUD complet des questions (US-005) |
| Validation des champs présents dans le body uniquement | Filtrage avancé de la liste (US-006) |
| Validation croisée `correct_answer`/`choices` sur l'état résultant | Interface Angular |
| Immutabilité du `type` via PATCH | Déploiement / CI-CD |
| | Médias `image_path` / `audio_path` (routes d'US-016, décision #268) |
| Détection d'absence de changement réel (pas de mise à jour inutile) | |
| Réutilisation des middlewares `authenticate` et `authorize` | |
| Rate limiting (100 req/min) | |

---

## 🔍 Points de vigilance

### Sémantique JSON Merge Patch (RFC 7396)

Contrairement à `PUT` (remplacement complet), `PATCH` suit la sémantique JSON Merge Patch : un champ absent du body signifie « ne pas modifier » et non « supprimer ». Cette sémantique doit être rigoureusement respectée pour éviter des effacements accidentels de données.

### Body vide `{}` : cas normal

Un body vide `{}` est une requête PATCH valide qui ne modifie rien. Le serveur doit répondre `200 OK` avec la question inchangée. Ce cas ne doit pas déclencher d'erreur.

### Validation croisée sur l'état résultant

La validation de `correct_answer` doit porter sur l'**état résultant** de la question, c'est-à-dire après fusion des données existantes avec le body PATCH. Si le body contient à la fois de nouveaux `choices` et un nouveau `correct_answer`, la cohérence est vérifiée sur les nouvelles valeurs. Si seul `correct_answer` est fourni, il est validé par rapport aux `choices` existants.

### Immutabilité du `type`

Le champ `type` est immutable après création. Sa présence dans le body PATCH doit déclencher immédiatement un `400 TYPE_CHANGE_NOT_ALLOWED`, quelle que soit la valeur fournie (même si elle est identique à l'existant).

### `last_updated_at` non modifié si aucun changement réel

Lorsque les données résultantes de la fusion sont identiques aux données existantes, aucun `UPDATE` SQL ne doit être exécuté et `last_updated_at` ne doit **pas** être mis à jour. Cela garantit que `last_updated_at` reflète toujours une modification effective.

### Dépendance avec US-005

Cette US étend l'infrastructure de l'US-005 (table `T_QUESTION_QST`, middlewares, validateurs). La fusion PATCH est une méthode du service (`patchQuestion`) qui rend la question résultante à `updateQuestion` : la validation d'une question n'a qu'un seul endroit (DRY). Aucun utilitaire `mergeQuestion` (décision #268).

---
