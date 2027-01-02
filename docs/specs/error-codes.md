# 📚 Catalogue centralisé des codes d'erreur

> **Référence unique** — Ce document est la source unique de vérité pour tous les codes d'erreur de l'API Quiz Buzzer. Chaque User Story (US) **référence** ce catalogue au lieu de dupliquer les codes.

---

## 🎯 Organisation du catalogue

### 1️⃣ Codes d'erreur standards (transversaux)

Codes communs à **toutes les US**, appliquées globalement par le serveur :

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `VALIDATION_ERROR` | `400` | _(dynamique selon le cas)_ | Champ manquant, vide, format invalide, validation métier échouée |
| `INVALID_JSON` | `400` | `"Request body must be valid JSON."` | Corps non parseable |
| `INVALID_BODY` | `400` | `"Request body must be a JSON object."` | Le corps de la requête est du JSON valide mais n'est pas un objet (ex : tableau, null, primitive). Exception : `POST /api/v1/token` répond `400 VALIDATION_ERROR`, message `Request body must be a JSON object.` (US-003, décision #85) |
| `INVALID_UUID` | `400` | `"The provided ID is not a valid UUID."` | ID mal formé dans l'URL ou le body |
| `UNKNOWN_FIELDS` | `400` | `"Unknown field(s): foo, bar."` | Champs non reconnus dans le body |
| `ID_MISMATCH` | `400` | `"The ID in the request body does not match the URL parameter."` | ID body ≠ ID URL |
| `INVALID_PAGINATION` | `400` | `"Invalid pagination parameters."` | Paramètres `page`/`limit` invalides (négatifs, zéro, non numériques, limit > max) |
| `IMMUTABLE_FIELD` | `400` | `"<field> cannot be changed after creation."` | Tentative de modification d'un champ immuable |
| `UNAUTHORIZED` | `401` | `"Authentication token is missing or invalid."` | Token absent/expiré/invalide |
| `FORBIDDEN` | `403` | `"You do not have permission to perform this action."` | Rôle insuffisant ou permission manquante |
| `NOT_FOUND` | `404` | `"The requested <resource> was not found."` | Ressource inexistante (dynamique selon le contexte). Route inconnue : `<resource>` vaut `resource`, soit `"The requested resource was not found."` (décision #35) |
| `METHOD_NOT_ALLOWED` | `405` | `"HTTP method <METHOD> is not allowed on this resource."` | Méthode HTTP non supportée. Message dynamique : `<METHOD>` est la méthode de la requête, écrite telle que reçue (décision #33) |
| `FST_ERR_CTP_INVALID_MEDIA_TYPE` | `415` | `"Unsupported Media Type"` | Content-Type incorrect ou absent (absent ou vide : décision #82). Corps natif de Fastify, non personnalisé (décision #11) : `{ "code": "FST_ERR_CTP_INVALID_MEDIA_TYPE", "error": "Unsupported Media Type", "message": "Unsupported Media Type", "statusCode": 415 }` |
| `RATE_LIMIT_EXCEEDED` | `429` | `"Too many requests. Please retry in 60 seconds."` | Dépassement du rate limit. Header `Retry-After: 60`, constant : toujours `60`, quelle que soit la position de la requête dans la fenêtre, jamais le temps restant (décision #36). Corps à trois champs, message fixe, identique sur toutes les routes (décision #37) |
| `INTERNAL_SERVER_ERROR` | `500` | `"An unexpected error occurred. Please try again later."` | Erreur serveur (aucun détail technique exposé). Inclut un champ `correlation_id` (UUIDv7) pour traçabilité — voir US-022 CA-19, livré (décision #278) : c'est l'identifiant de la requête, aussi dans le header `X-Correlation-Id` et sur chaque ligne de son journal |

---

### 2️⃣ Codes d'erreur spécifiques par domaine

#### **Authentification & Token (US-003)**

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `INVALID_CREDENTIALS` | `401` | `"Invalid credentials."` | Username ou password incorrect (message générique ne révélant pas lequel est faux) |

---

#### **Thèmes (US-004)**

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `THEME_ALREADY_EXISTS` | `409` | `"A theme with this name already exists."` | Doublon de nom de thème (comparaison insensible à la casse, sensible aux accents) |
| `THEME_HAS_QUESTIONS` | `409` | `"Cannot delete this theme: questions are still associated with it."` | Suppression d'un thème avec questions liées |

---

#### **Questions (US-005 & US-006)**

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `INVALID_THEME` | `400` | `"The provided theme_id does not reference an existing theme."` | Référence de thème inexistant |
| `TYPE_CHANGE_NOT_ALLOWED` | `400` | `"The question type cannot be changed."` | Tentative de changement de type (MCQ ↔ SPEED) via PUT |
| `INVALID_FILTER` | `400` | `"Invalid filter parameters."` | Filtres invalides (type inconnu, UUID mal formé, thème inexistant, plage incohérente, conflit exact/plage) — US-006 |
| `QUESTION_ALREADY_EXISTS` | `409` | `"A question with this title already exists."` | Doublon de titre (comparaison insensible à la casse) |
| `QUESTION_IN_GAME` | `409` | `"Cannot delete this question: it was played in a game."` | Suppression d'une question hors de tout quiz qui a des réponses enregistrées dans une partie, ou que porte un quiz supprimé dont une partie existe encore (US-005 CA-44a, décisions #177 et #304) ; jugé après `QUESTION_IN_QUIZ` |
| `QUESTION_IN_GAME` | `409` | `"Cannot update this question: it belongs to the quiz of an active game."` | Modification d'une question du quiz de la partie active, ou de ses médias (US-005 CA-43a, US-007 CA-19a, US-016 CA-14a et CA-21a, décision #317) |

---

#### **Médias des questions (US-016)**

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `INVALID_MEDIA_TYPE` | `400` | `"File MIME type is not allowed for the declared media type."` | Le fichier n'est pas un JPEG (`type=image`) ni un WAV (`type=audio`) : le type annoncé par la partie `file` ou les octets (signature) ne correspondent pas au `type` (décisions #194 et #198) |
| `FILE_TOO_LARGE` | `413` | `"File size exceeds the 10MB limit."` | Fichier de plus de 10 Mo (10 × 1 024 × 1 024 octets) |

---

#### **Jingles (US-017)**

Spécifiés par la décision #201 (tranches 6 et 7 de `JALON-images-et-sons.md`). Émis depuis la décision #202 (tranche 6) : `SOUND_ALREADY_EXISTS`, `INVALID_MEDIA_TYPE`, `FILE_TOO_LARGE` et `NOT_FOUND` des routes `/api/v1/sounds`. Émis depuis la décision #203 (tranche 7) : `SOUND_NOT_FOUND`, et le `NOT_FOUND` (corps d'une route inconnue) de `GET /uploads/sounds/:filename`.

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `SOUND_ALREADY_EXISTS` | `409` | `"A sound with this name already exists."` | Upload d'un jingle dont le `name` normalisé existe déjà (casse ASCII ignorée, `COLLATE NOCASE`) ; jugé après `INVALID_MEDIA_TYPE`, avant toute écriture du fichier (US-017 CA-9) |
| `INVALID_MEDIA_TYPE` | `400` | `"File MIME type is not allowed for the declared media type."` | Repris tel quel d'US-016 : le fichier n'est pas un WAV (type annoncé autre que `audio/wav`, ou octets autres que `RIFF`…`WAVE`, US-017 CA-7) |
| `FILE_TOO_LARGE` | `413` | `"File size exceeds the 10MB limit."` | Repris d'US-016 (US-017 CA-8) |
| `NOT_FOUND` | `404` | `"The requested sound was not found."` | Jingle inconnu sur `GET` ou `DELETE /api/v1/sounds/:id` (US-017 CA-16, CA-19) |
| `SOUND_NOT_FOUND` | WS `error` | `"The requested sound was not found."` | `play_sound` dont le `sound_id` ne correspond à aucune ligne en base ; jugé en base seulement, pas sur le disque (US-017 CA-25). Code WebSocket seulement, à l'admin émetteur |

---

#### **Quiz (US-008)**

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `QUIZ_ALREADY_EXISTS` | `409` | `"A quiz with this name already exists."` | Doublon de nom de quiz (comparaison insensible à la casse) |
| `QUESTION_NOT_FOUND` | `404` | `"Question not found: <id>."` | Question référencée dans le quiz inexistante |
| `QUESTION_IN_QUIZ` | `409` | `"Cannot delete this question: it belongs to one or more quizzes."` | Suppression d'une question utilisée dans un quiz |
| `QUIZ_IN_USE` | `403` | `"Cannot delete this quiz: it is referenced by an active game."` | Suppression d'un quiz référencé par une partie active (tous les états sauf `COMPLETED` ou `IN_ERROR`) |
| `QUIZ_IN_USE` | `409` | `"Cannot update this quiz: it is referenced by an active game."` | Modification du quiz de la partie active (US-008 CA-35a, décision #317) |

---

#### **Parties (US-010)**

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `QUIZ_NOT_FOUND` | `404` | `"The requested quiz was not found."` | Quiz référencé inexistant |
| `ACTIVE_GAME_EXISTS` | `409` | `"A game is already active. Delete it before creating a new one."` | Création impossible : une partie active (tous les états sauf `COMPLETED` ou `IN_ERROR`) existe déjà |
| `PARTICIPANT_NOT_FOUND` | `404` | `"No participant found at order <n> for this game."` | Position de participant inexistante (PATCH, CA-38 ; émis depuis la décision #224) |
| `INVALID_TRANSITION` | `422` | `"Cannot transition from <current> to <target>."` | Transition de statut interdite par la machine à états |
| `GAME_ALREADY_STARTED` | `409` | `"Participants cannot be changed once the game has started."` | `PUT` d'une liste de participants différente de la liste stockée (US-010 CA-22 amendé, décision #223), ou `PATCH` d'un nom différent du nom stocké (US-010 CA-37 amendé, décision #224), sur une partie qui n'est pas `PENDING` |

---

#### **Resultats de partie (US-013)**

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `GAME_NOT_COMPLETED` | `409` | `"Results are only available for games that are completed or in error."` | Tentative de consulter les resultats d'une partie non terminee |

---

#### **Workflows & WebSocket (US-009, US-011, US-012)**

> Codes spécifiques aux workflows MCQ/SPEED et WebSocket. Ils partent dans un message WebSocket `error` (`{ type, code, message }`), sans code HTTP : contextes et messages dans [US-011](US-011-mcq-question-workflow.md#catalogue-des-codes-derreur-websocket) et [US-012](US-012-speed-question-workflow.md#catalogue-des-codes-derreur-websocket) (§ Catalogue des codes d'erreur WebSocket) : `INVALID_STATE`, `NO_MORE_QUESTIONS`, `ANSWERS_PENDING`, `INVALID_MESSAGE`, `INTERNAL_ERROR`. Émis par le hub aujourd'hui (`src/common/error-codes.ts`) : `INVALID_STATE` et `ANSWERS_PENDING` ; `INTERNAL_ERROR` est repoussé (`DEBTS.md`). `INVALID_MESSAGE` n'est émis que pour `trigger_system_sound` et `play_sound` (#203) (`sound_id` ou `targets` invalide : messages `Missing or invalid field: sound_id.` et `Missing or invalid field: targets.`) ; les autres messages mal formés sont ignorés (décision #165). `UNKNOWN_SYSTEM_SOUND` (`Unknown system sound identifier.`) est émis pour un `sound_id` hors catalogue, voir [US-018](US-018-system-sounds-trigger.md) et la décision #197. Émis depuis la décision #200 ([US-016](US-016-media-upload-questions.md) CA-44 à CA-48, spécifiés par #199) : `trigger_media` répond `INVALID_STATE` hors `OPEN`, `NO_MORE_QUESTIONS`, `INVALID_MESSAGE` (`Missing or invalid field: media.`) et le nouveau code `MEDIA_NOT_FOUND` (`The question has no media of this type.`), quand la question à venir n'a pas le média demandé. `MEDIA_NOT_FOUND` est un code WebSocket seulement : aucun code HTTP de ce nom n'existe. Spécifiés par la décision #201 ([US-017](US-017-jingles-management.md) CA-25, CA-28), émis depuis la décision #203 : `play_sound` répond `INVALID_MESSAGE` (`Missing or invalid field: sound_id.` ou `Missing or invalid field: targets.`) et le nouveau code `SOUND_NOT_FOUND` (`The requested sound was not found.`), à l'admin émetteur seul.

---

#### **Refresh token WebSocket (US-021)**

| Code erreur | Code WS fermeture | Message | Contexte |
|---|---|---|---|
| `TOKEN_MISMATCH` | `4001` | `"Token identity does not match the current session."` | `sub` ou `role` du nouveau token ≠ session courante lors d'un `auth_refresh` |
| `TOKEN_EXPIRED` | `4002` | `"The provided token has already expired."` | Nouveau token déjà expiré lors d'un `auth_refresh` |
| `TOKEN_INVALID` | `4001` | `"The provided token is invalid."` | Signature invalide ou format incorrect lors d'un `auth_refresh` |
| `INVALID_MESSAGE` | _(connexion maintenue)_ | `"Missing or invalid field: token."` | Champ `token` absent ou non-string dans `auth_refresh` (US-021 CA-16, CA-17, décision #287) ; l'émetteur seul, le `WARN` `invalid_message` est aussi écrit |

> Jalon « partie réelle fiable » (décisions #165 et #172) : `TOKEN_MISMATCH`, `TOKEN_EXPIRED` et `TOKEN_INVALID` entrent dans `src/common/error-codes.ts` avec la tranche `auth_refresh` (tranche 9, livrée) ; un jeton illisible ou de signature invalide est refusé en `TOKEN_INVALID` avant un jeton expiré en `TOKEN_EXPIRED`, avant un `sub` ou un `role` différent en `TOKEN_MISMATCH` (US-021 CA-12 et CA-13, décision #313).

---

## 📋 Format standard des réponses d'erreur

Toutes les réponses d'erreur de l'API suivent ce format JSON standardisé :

```json
{
  "status": <HTTP_CODE>,
  "error": "CODE_ERREUR",
  "message": "Human-readable message"
}
```

> **Cas particulier — Erreur 500** : les réponses `INTERNAL_SERVER_ERROR` incluent un champ supplémentaire `correlation_id` (UUIDv7) pour faciliter la traçabilité dans les logs serveur (voir US-022 CA-19). Ce champ est livré (décision #278) : l'identifiant est généré à l'arrivée de la requête (US-022 CA-16) ; un `500` sans route (erreur levée avant tout gestionnaire de route) garde le corps natif de Fastify.
>
> ```json
> {
>   "status": 500,
>   "error": "INTERNAL_SERVER_ERROR",
>   "message": "An unexpected error occurred. Please try again later.",
>   "correlation_id": "018e4f5d-0000-7000-8000-000000000001"
> }
> ```

### Exemples

**Erreur 400 — Validation échouée :**
```json
{
  "status": 400,
  "error": "VALIDATION_ERROR",
  "message": "Theme name must start with an uppercase letter."
}
```

**Erreur 401 — Token absent ou expiré :**
```json
{
  "status": 401,
  "error": "UNAUTHORIZED",
  "message": "Authentication token is missing or invalid."
}
```

**Erreur 404 — Ressource inexistante :**
```json
{
  "status": 404,
  "error": "NOT_FOUND",
  "message": "The requested theme was not found."
}
```

**Erreur 409 — Conflit (doublon) :**
```json
{
  "status": 409,
  "error": "THEME_ALREADY_EXISTS",
  "message": "A theme with this name already exists."
}
```

---

## 🔄 Règles de sélection du code d'erreur

Pour **créer un nouveau code d'erreur** ou **choisir lequel utiliser** :

1. **Vérifier si un code standard existe** : avant de créer un code spécifique, préférer les codes standards (cf. section 1)
2. **Si standard insuffisant** : créer un code spécifique au domaine (cf. section 2)
3. **Message dynamique vs static** : certains codes ont des messages fixes (ex: `INVALID_CREDENTIALS`), d'autres dynamiques (ex: `VALIDATION_ERROR`, `METHOD_NOT_ALLOWED`)
4. **Code HTTP** : respecter strictement les codes HTTP recommandés selon le type d'erreur :
   - `400` : erreur côté client (validation, format)
   - `401` : authentification manquante ou invalide
   - `403` : authentification OK, mais permission insuffisante
   - `404` : ressource inexistante
   - `405` : méthode HTTP non supportée
   - `409` : conflit (doublon, dépendance, état incompatible)
   - `415` : type de contenu non supporté
   - `422` : entité non traitable (ex: transition interdite)
   - `429` : trop de requêtes (rate limit)
   - `500` : erreur serveur

---

## 🔗 Principes DRY & Maintenance

### Avantages de ce catalogue centralisé

✅ **Source unique de vérité** : chaque code est défini une seule fois
✅ **Cohérence garantie** : tous les messages et codes HTTP sont synchronisés
✅ **Maintenance simplifiée** : corriger un message ne nécessite qu'une seule édition
✅ **Réduction du risque de divergence** : impossible d'avoir `CONFLICT` vs `QUIZ_ALREADY_EXISTS`
✅ **Évolutivité** : ajouter un nouveau code est facile et centralisé

### Comment référencer ce catalogue

Chaque US doit :

```markdown
## 🚨 Catalogue des erreurs

### Codes standards
Voir le [Catalogue centralisé des codes d'erreur](error-codes.md#1️⃣-codes-derreur-standards-transversaux)

### Codes spécifiques à cette US
Voir le [Catalogue centralisé — Domaine](error-codes.md#2️⃣-codes-derreur-spécifiques-par-domaine)

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `THEME_ALREADY_EXISTS` | `409` | `"A theme with this name already exists."` | Doublon de nom |
| ... |
```

---

## 📊 Tableau récapitulatif complet

Pour une vue d'ensemble rapide, voici tous les codes documentés :

| Code | HTTP | US | Catégorie |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | Toutes | Standard |
| `INVALID_JSON` | 400 | Toutes | Standard |
| `INVALID_BODY` | 400 | Toutes | Standard |
| `INVALID_UUID` | 400 | Toutes | Standard |
| `UNKNOWN_FIELDS` | 400 | Toutes | Standard |
| `ID_MISMATCH` | 400 | Toutes | Standard |
| `INVALID_PAGINATION` | 400 | Toutes | Standard |
| `IMMUTABLE_FIELD` | 400 | Toutes | Standard |
| `INVALID_THEME` | 400 | US-005/006 | Questions |
| `INVALID_FILTER` | 400 | US-005/006 | Questions |
| `INVALID_MEDIA_TYPE` | 400 | US-016, US-017 | Questions, Jingles |
| `INVALID_CREDENTIALS` | 401 | US-003 | Auth |
| `UNAUTHORIZED` | 401 | Toutes | Standard |
| `FORBIDDEN` | 403 | Toutes | Standard |
| `QUIZ_IN_USE` | 403 (`DELETE`), 409 (`PUT`) | US-008/010 | Quiz |
| `NOT_FOUND` | 404 | Toutes | Standard |
| `QUESTION_NOT_FOUND` | 404 | US-008 | Quiz |
| `QUIZ_NOT_FOUND` | 404 | US-010 | Game |
| `PARTICIPANT_NOT_FOUND` | 404 | US-010 | Game |
| `METHOD_NOT_ALLOWED` | 405 | Toutes | Standard |
| `FILE_TOO_LARGE` | 413 | US-016, US-017 | Questions, Jingles |
| `FST_ERR_CTP_INVALID_MEDIA_TYPE` | 415 | Toutes | Standard (corps natif de Fastify) ; sur les routes d'upload, `Content-Type` autre que `multipart/form-data` (US-016, décision #198 ; US-017, décision #201) |
| `RATE_LIMIT_EXCEEDED` | 429 | Toutes | Standard |
| `THEME_ALREADY_EXISTS` | 409 | US-004 | Theme |
| `THEME_HAS_QUESTIONS` | 409 | US-004 | Theme |
| `QUESTION_ALREADY_EXISTS` | 409 | US-005/006 | Questions |
| `QUIZ_ALREADY_EXISTS` | 409 | US-008 | Quiz |
| `QUESTION_IN_QUIZ` | 409 | US-008 | Quiz |
| `QUESTION_IN_GAME` | 409 | US-005/007/016 | Questions |
| `ACTIVE_GAME_EXISTS` | 409 | US-010 | Game |
| `INVALID_TRANSITION` | 422 | US-010 | Game |
| `GAME_ALREADY_STARTED` | 409 | US-010 | Game (décisions #223 et #224) |
| `GAME_NOT_COMPLETED` | 409 | US-013 | Game Results |
| `SOUND_ALREADY_EXISTS` | 409 | US-017 | Jingles (décision #201, émis depuis #202) |
| `MEDIA_NOT_FOUND` | WS `error` | US-016 | Médias (décision #199) |
| `SOUND_NOT_FOUND` | WS `error` | US-017 | Jingles (décision #201, émis depuis #203) |
| `TOKEN_MISMATCH` | WS 4001 | US-021 | Token Refresh |
| `TOKEN_EXPIRED` | WS 4002 | US-021 | Token Refresh |
| `TOKEN_INVALID` | WS 4001 | US-021 | Token Refresh |
| `INTERNAL_SERVER_ERROR` | 500 | Toutes | Standard |

---

## 🛠️ Notes pour les implémenteurs

### Générer des messages dynamiques

Pour les codes avec messages dynamiques (ex: `VALIDATION_ERROR`), le message doit être spécifique au contexte :

```javascript
// ✅ Bon
throw new ValidationError("Theme name must start with an uppercase letter.");

// ❌ Mauvais
throw new ValidationError("Validation failed");
```

### Lister les erreurs propres à une US

Lorsqu'une US implémente des endpoints, elle doit répertorier **tous les codes d'erreur possibles** dans sa section "Catalogue des erreurs", séparant les codes standards des codes spécifiques.

### Support multilingue (futur)

Ce catalogue utilise l'anglais pour tous les messages. En cas de besoin de localisation future, un système de clés i18n peut être ajouté sans changer la structure de ce document.

---

**Dernière mise à jour** : 2026-03-28
**Mainteneur** : Architecture API Quiz Buzzer
**Statut** : Production
