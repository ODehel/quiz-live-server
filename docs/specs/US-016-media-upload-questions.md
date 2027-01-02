# US-016 — Upload et gestion des fichiers médias des questions

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant qu'** administrateur,
> **je veux** uploader et supprimer les fichiers image et audio associés à une question,
> **afin d'** enrichir l'expérience visuelle et sonore du quiz lors de l'affichage des questions.

---

## ✅ Critères d'acceptance

> 🧪 **Exigence de couverture** — Voir [Conventions techniques — Couverture des tests](../shared/CONVENTIONS-TECHNIQUES.md#-exigence-de-couverture-des-tests). Chaque CA doit être couvert par au moins un test automatisé. Couverture globale ≥ 90 %.

### Upload d'un média — `POST /api/v1/questions/:id/media`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Upload d'une image valide (`image/jpeg` seulement, décision #194) sur une question existante | `200 OK` — `image_path` mis à jour en base, chemin relatif retourné dans la réponse |
| CA-2 | Upload d'un audio valide (`audio/wav` seulement, décision #194) sur une question existante | `200 OK` — `audio_path` mis à jour en base, chemin relatif retourné dans la réponse |
| CA-3 | Upload d'une image alors qu'une image existe déjà | L'ancien fichier est supprimé physiquement, le nouveau le remplace, `image_path` mis à jour — `200 OK` |
| CA-4 | Upload d'un audio alors qu'un audio existe déjà | L'ancien fichier est supprimé physiquement, le nouveau le remplace, `audio_path` mis à jour — `200 OK` |
| CA-5 | Le fichier uploadé est nommé `<question_uuid>-<type>.<extension>` côté serveur | Pas de collision de noms entre questions |
| CA-6 | Le champ `file` est absent du multipart | `400 VALIDATION_ERROR` |
| CA-7 | Le champ `type` est absent du multipart | `400 VALIDATION_ERROR` |
| CA-8 | Le champ `type` contient une valeur autre que `image` ou `audio` | `400 VALIDATION_ERROR` |
| CA-9 | Le fichier ne correspond pas au `type` déclaré (ex. : `type=image` avec un WAV) : le type annoncé par la partie `file` n'est pas celui du `type`, ou les octets ne sont pas ceux du format (décision #198) | `400 INVALID_MEDIA_TYPE` |
| CA-10 | Le fichier n'est ni un JPEG ni un WAV (png, gif, webp, mp3, ogg…), quel que soit le `type` (décision #194) | `400 INVALID_MEDIA_TYPE` |
| CA-11 | Le fichier dépasse la taille maximale autorisée (10 Mo) | `413 FILE_TOO_LARGE` |
| CA-12 | L'ID de la question est inexistant | `404 NOT_FOUND` |
| CA-13 | L'ID de la question est mal formé | `400 INVALID_UUID` |
| CA-14 | Le `Content-Type` de la requête n'est pas `multipart/form-data` avec un `boundary` (absent, JSON, texte, formulaire, `multipart/mixed`…) | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`, corps natif de Fastify (décision #198, voir [SECURITE-TRANSVERSALE](../shared/SECURITE-TRANSVERSALE.md)) |
| CA-14a | **Ajouté (décision #317).** Upload sur une question du quiz de la partie active (`PENDING` comprise, #117) | `409 QUESTION_IN_GAME`, ni le disque ni la base ne changent |

### Suppression d'un média — `DELETE /api/v1/questions/:id/media/:type`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-15 | Suppression de l'image d'une question qui en possède une | `204 No Content` — fichier supprimé physiquement, `image_path` remis à `null` en base |
| CA-16 | Suppression de l'audio d'une question qui en possède un | `204 No Content` — fichier supprimé physiquement, `audio_path` remis à `null` en base |
| CA-17 | Suppression de l'image d'une question qui n'en possède pas | `404 NOT_FOUND` |
| CA-18 | Suppression de l'audio d'une question qui n'en possède pas | `404 NOT_FOUND` |
| CA-19 | `:type` contient une valeur autre que `image` ou `audio` | `400 VALIDATION_ERROR` |
| CA-20 | L'ID de la question est inexistant | `404 NOT_FOUND` |
| CA-21 | L'ID de la question est mal formé | `400 INVALID_UUID` |
| CA-21a | **Ajouté (décision #317).** Suppression d'un média d'une question du quiz de la partie active | `409 QUESTION_IN_GAME`, ni le disque ni la base ne changent |

### Cohérence avec les endpoints existants

| # | Critère | Résultat attendu |
|---|---|---|
| CA-22 | Après un upload réussi, `GET /api/v1/questions/:id` retourne le champ `image_path` ou `audio_path` mis à jour | Cohérence avec US-005 |
| CA-23 | Après une suppression réussie, `GET /api/v1/questions/:id` retourne le champ correspondant à `null` | Cohérence avec US-005 |
| CA-24 | `PATCH /api/v1/questions/:id` avec `image_path: null` supprime le fichier physique si un fichier existe | Cohérence avec US-007 — la suppression physique est déléguée à la logique commune. **Sans objet aujourd'hui (décision #198)** : le hub n'a pas de `PATCH` sur les questions (`405`), et le `PUT` d'US-005 refuse `image_path` et `audio_path` comme champs inconnus (`400 UNKNOWN_FIELDS`). La logique commune existe : `MediaService.remove`, que `DELETE …/media/:type` utilise ; un futur `PATCH` ou `PUT` qui accepte `null` l'appellera. Réouverture : une US qui rend ces champs modifiables |

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md)

| # | Critère | Résultat attendu |
|---|---|---|
| CA-25 | Bearer token (voir annexe CA-Bearer) | Token absent/invalide/expiré → `401 UNAUTHORIZED` |
| CA-26 | Rôle administrateur (voir annexe CA-Forbidden) | Rôle insuffisant → `403 FORBIDDEN` |
| CA-27 | Rate limiting (voir annexe CA-RateLimit) | Dépassement → `429 RATE_LIMIT_EXCEEDED` avec header `Retry-After: 60` |
| CA-28 | Méthode HTTP (voir annexe CA-MethodNotAllowed) | `405 METHOD_NOT_ALLOWED` avec header `Allow` adapté |
| CA-29 | Erreur serveur (voir annexe CA-InternalError) | `500 INTERNAL_SERVER_ERROR` sans détails techniques |
| CA-30 | Tests unitaires et d'intégration | Couverture de tests ≥ 90% (livré : tests du service, de la route, du stockage, de l'adaptateur de journal, du serveur assemblé avec un vrai multipart et un vrai disque, et du processus réel) |

### Service des fichiers — `GET /uploads/questions/:filename` (décisions #193 et #199)

Tranche 5 de `JALON-images-et-sons.md`. La route sert en lecture les fichiers écrits par l'upload (CA-1 à CA-5), à tout client qui présente un jeton valide : le buzzer qui reçoit `question_media` (CA-41) et l'admin.

| # | Critère | Résultat attendu |
|---|---|---|
| CA-31 | Un client au jeton `buzzer` valide demande une image qui existe sur le disque (`GET /uploads/questions/<question_uuid>-image.jpg`, `Authorization: Bearer <token>`) | `200 OK` — le corps est le fichier tel qu'il est stocké, `Content-Type: image/jpeg`, `Content-Length` égal à sa taille en octets |
| CA-32 | Même cas pour un son (`<question_uuid>-audio.wav`) | `200 OK` — le fichier, `Content-Type: audio/wav`, `Content-Length` égal à sa taille |
| CA-33 | Même cas avec un jeton `admin` valide | Même réponse que CA-31 et CA-32 : la route accepte les deux rôles (première route du hub lisible par le rôle `buzzer`, voir [AUTHENTIFICATION](../shared/AUTHENTIFICATION.md)) |
| CA-34 | Jeton absent, invalide ou expiré (annexe CA-Bearer) | `401 UNAUTHORIZED`, aucun fichier lu |
| CA-35 | Jeton valide dont le rôle ne se lit ni `admin` ni `buzzer` (jeton valide mais indécodable, comme sur les autres routes protégées) | `403 FORBIDDEN`, aucun fichier lu |
| CA-36 | Dépassement du compteur commun (annexe CA-RateLimit) | `429 RATE_LIMIT_EXCEEDED` avec `Retry-After: 60`, avant tout autre contrôle ; chaque requête de cette route compte dans le compteur commun, comme une requête de l'API |
| CA-37 | `:filename` ne suit pas le motif `<uuid>-(image\|audio).(jpg\|wav)` (forme d'UUID jugée comme `UuidFormatValidator`, décision #1) : `..`, un nom encodé (`%2e%2e%2f…`), une autre extension, un nom qui n'est pas un UUID | `404 NOT_FOUND`, après le `401` et le `403` ; aucun accès au disque hors de `uploads/questions/` (aucune traversée de répertoire). Une URL qui n'atteint pas la route (`/uploads/questions/` sans nom, un segment de plus) est une route inconnue : `404` sans jeton exigé ([SECURITE-TRANSVERSALE](../shared/SECURITE-TRANSVERSALE.md), décision #35) |
| CA-38 | `:filename` suit le motif, mais aucun fichier de ce nom n'est sur le disque (jamais uploadé, supprimé par CA-15 ou CA-16, remplacé par un autre type, ou fichier d'une question supprimée, CA-39) | `404 NOT_FOUND` |
| CA-39 | **Réécrit (décision #207).** Le fichier d'une question supprimée (`DELETE /api/v1/questions/:id`, US-005 CA-44b) | `404 NOT_FOUND`, comme CA-38 : la suppression d'une question supprime ses fichiers du disque (US-005 CA-44b) |
| CA-40 | Une méthode autre que `GET` (`POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`) sur `/uploads/questions/:filename` | `404 NOT_FOUND`, pas `405` : le catalogue des `405` ne couvre que les URL de `/api/v1/` (constat reporté de #199, voir [SECURITE-TRANSVERSALE](../shared/SECURITE-TRANSVERSALE.md)) |

### Annonce du média — `trigger_media` et `question_media` (décision #199)

Le maître du jeu fait afficher la photo, ou jouer le son, de la question à venir sur les buzzers, entre deux questions, avant son titre. Contrat aligné sur le firmware (décision firmware #63 ; US-FW-020 CA-1 à CA-10 ; US-FW-021 CA-7). « Question à venir » : la question du quiz au rang `current_question_index` de la partie, celle que `trigger_title` annoncerait (US-011 CA-5, US-012). **Rejeu à la reconnexion (décision #233, spécifié le 2026-12-14 ; livré par la décision #234)** : le dernier `question_media` accepté (CA-41, CA-42) est rejoué à un buzzer qui s'authentifie pendant que la partie est en `OPEN` ; voir US-019 CA-41 à CA-48.

| # | Critère | Résultat attendu |
|---|---|---|
| CA-41 | L'admin envoie `{ "type": "trigger_media", "media": "image" }`, la partie active est en `OPEN` et la question à venir a une image (`image_path` non `null`) | Chaque buzzer connecté et l'admin émetteur reçoivent `{ "type": "question_media", "question_index": <current_question_index>, "media": "image", "url": "<URL absolue>" }`, l'URL étant celle du fichier de l'image (CA-50, CA-51). L'état de la partie reste `OPEN` ; rien d'autre n'est envoyé |
| CA-42 | Même cas avec `"media": "sound"`, la question à venir a un son (`audio_path` non `null`) | Même diffusion avec `"media": "sound"` et l'URL du fichier du son : le hub traduit le type `audio` de l'upload (CA-2) en `sound`, nom attendu par le firmware |
| CA-43 | L'admin renvoie `trigger_media` pour la même question, autant de fois qu'il le veut, avec le même média ou l'autre | Chaque envoi accepté donne une nouvelle diffusion (CA-41 ou CA-42) ; une question qui a une image et un son se diffuse en deux messages, un par média. L'état reste `OPEN` : `trigger_title` annonce ensuite la question comme avant |
| CA-44 | `trigger_media` hors de l'état `OPEN` (`PENDING`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`, `COMPLETED`, `IN_ERROR`) ou sans partie active | L'admin émetteur seul reçoit `{ "type": "error", "code": "INVALID_STATE", "message": "This action is not allowed in the current game state." }` ; rien n'est diffusé |
| CA-45 | `trigger_media` en `OPEN` alors que le quiz n'a plus de question au rang `current_question_index` | L'admin émetteur seul reçoit `{ "type": "error", "code": "NO_MORE_QUESTIONS", "message": "There is no more question to play." }`, comme pour `trigger_title` ; rien n'est diffusé |
| CA-46 | Le champ `media` est absent, n'est pas une chaîne, ou vaut autre chose que `image` ou `sound` (`audio`, `video`, `""`, `"IMAGE"`) | L'admin émetteur seul reçoit `{ "type": "error", "code": "INVALID_MESSAGE", "message": "Missing or invalid field: media." }` ; rien n'est diffusé |
| CA-47 | `media` vaut `image` (ou `sound`) et la question à venir n'a pas d'image (ou de son) : `image_path` (ou `audio_path`) vaut `null` | L'admin émetteur seul reçoit `{ "type": "error", "code": "MEDIA_NOT_FOUND", "message": "The question has no media of this type." }` ; rien n'est diffusé |
| CA-48 | Un message cumule plusieurs refus | `INVALID_MESSAGE` (champ `media` d'un mauvais type ou hors des valeurs) passe avant `MEDIA_NOT_FOUND` (média absent de la question), type d'abord puis absence (décisions #10 et #197). Ordre complet (choix d'Olivier, 2026-12-09, « message d'abord ») : `INVALID_MESSAGE`, puis `INVALID_STATE` (hors `OPEN` ou sans partie active), puis `NO_MORE_QUESTIONS`, puis `MEDIA_NOT_FOUND`. Un `media` invalide hors `OPEN` répond donc `INVALID_MESSAGE` |
| CA-49 | `trigger_media` envoyé par un client au rôle `buzzer` | Ignoré, sans réponse — log `WARN WEBSOCKET_MESSAGE_IGNORED` (`reason: not_permitted_for_role`), comme tout message réservé à l'admin (US-018 CA-15) |
| CA-50 | `SERVER_BASE_URL` est définie (ex. `https://192.168.1.10:3000`, [US-024](US-024-https-serving.md) CA-13) | `url` = la valeur de `SERVER_BASE_URL` suivie du chemin stocké en base (`/uploads/questions/<question_uuid>-image.jpg` ou `-audio.wav`), sans autre transformation |
| CA-51 | `SERVER_BASE_URL` est absente | `url` = `https://<première IPv4 non interne>:<PORT>` suivi du chemin stocké : même calcul que la ligne d'écoute du démarrage (US-001 CA-3, `quiz-server.ts`) ; sans IPv4 non interne, `https://localhost:<PORT>`, comme le repli du démarrage (US-001 CA-4) |
| CA-52 | Une diffusion de `question_media` est faite (CA-41, CA-42) | Log `INFO QUESTION_MEDIA_SENT` (`question_index`, `media`, `targets_reached` : nombre de buzzers connectés à qui le message est envoyé, 0 compris). Sans buzzer connecté, l'admin émetteur reçoit quand même `question_media` |

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-016 — Upload et gestion des fichiers médias des questions](diagrams/US-016-media-upload-questions.png)

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-016 — Upload et gestion des fichiers médias des questions](diagrams/US-016-media-upload-questions-sequence.png)

---

## 🧪 Cas de tests — requêtes cURL

> **Variables** à définir avant d'exécuter les commandes :
> ```bash
> BASE_URL=https://localhost:3000
> TOKEN=<votre_token_JWT_admin>           # Obtenu via POST /api/v1/token (US-002)
> QUESTION_ID=<uuid_question_existante>   # UUID d'une question créée via US-005
> ```

### Upload d'un média — `POST /api/v1/questions/:id/media`

**CA-1** — Upload d'une image valide → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions/$QUESTION_ID/media" \
  -H "Authorization: Bearer $TOKEN" \
  -F "type=image" \
  -F "file=@/chemin/vers/image.jpg"
```

**CA-2** — Upload d'un audio valide → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions/$QUESTION_ID/media" \
  -H "Authorization: Bearer $TOKEN" \
  -F "type=audio" \
  -F "file=@/chemin/vers/audio.wav"
```

**CA-6** — Champ `file` absent → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions/$QUESTION_ID/media" \
  -H "Authorization: Bearer $TOKEN" \
  -F "type=image"
```

**CA-7** — Champ `type` absent → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions/$QUESTION_ID/media" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@/chemin/vers/image.jpg"
```

**CA-8** — Valeur `type` invalide → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions/$QUESTION_ID/media" \
  -H "Authorization: Bearer $TOKEN" \
  -F "type=video" \
  -F "file=@/chemin/vers/video.mp4"
```

**CA-9** — Fichier incompatible avec le type déclaré (un WAV envoyé pour une image) → `400 INVALID_MEDIA_TYPE`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions/$QUESTION_ID/media" \
  -H "Authorization: Bearer $TOKEN" \
  -F "type=image" \
  -F "file=@/chemin/vers/audio.wav"
```

**CA-11** — Fichier > 10 Mo → `413 FILE_TOO_LARGE`

```bash
# Générer un fichier de 11 Mo pour le test
dd if=/dev/zero bs=1M count=11 | gzip > /tmp/big_file.jpg
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions/$QUESTION_ID/media" \
  -H "Authorization: Bearer $TOKEN" \
  -F "type=image" \
  -F "file=@/tmp/big_file.jpg"
```

**CA-12** — Question inexistante → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/questions/018e4f5a-0000-0000-0000-000000000000/media" \
  -H "Authorization: Bearer $TOKEN" \
  -F "type=image" \
  -F "file=@/chemin/vers/image.jpg"
```

### Suppression d'un média — `DELETE /api/v1/questions/:id/media/:type`

**CA-15** — Suppression d'une image existante → `204 No Content`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$QUESTION_ID/media/image" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-16** — Suppression d'un audio existant → `204 No Content`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$QUESTION_ID/media/audio" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-17** — Suppression d'une image absente → `404 NOT_FOUND`

```bash
# Exécuter après CA-15 (image déjà supprimée)
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$QUESTION_ID/media/image" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-19** — `:type` invalide → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/questions/$QUESTION_ID/media/video" \
  -H "Authorization: Bearer $TOKEN"
```

### Service des fichiers — `GET /uploads/questions/:filename`

> `TOKEN_BUZZER` : jeton d'un compte `quiz_buzzer_NN`, obtenu via `POST /api/v1/token`.

**CA-31** — Image servie à un buzzer → `200 OK`, `Content-Type: image/jpeg`

```bash
curl -s -o /tmp/image.jpg -D - -w "\n→ HTTP %{http_code}\n" "$BASE_URL/uploads/questions/$QUESTION_ID-image.jpg" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
```

**CA-34** — Sans jeton → `401 UNAUTHORIZED`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" "$BASE_URL/uploads/questions/$QUESTION_ID-image.jpg"
```

**CA-37** — Nom hors motif → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" "$BASE_URL/uploads/questions/%2e%2e%2f%2e%2e%2fpackage.json" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
```

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Pas de modification de schéma SQL

Cette US n'introduit aucune nouvelle table. Les colonnes `QST_IMAGE_PATH` et `QST_AUDIO_PATH` existent déjà dans `T_QUESTION_QST` (définie en US-005) avec une valeur par défaut `NULL`. Seule la mise à jour de ces colonnes via `UPDATE` est effectuée.

### Stockage des fichiers

```
uploads/
  questions/
    <question_uuid>-image.<ext>   # <ext> = jpg ; ex. : 018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a-image.jpg
    <question_uuid>-audio.<ext>   # <ext> = wav ; ex. : 018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a-audio.wav
```

Le répertoire `uploads/questions/` est créé automatiquement au démarrage du serveur s'il n'existe pas (avec ses parents ; les fichiers qu'il contient déjà sont conservés). Il est relatif au répertoire de travail du hub, comme la base SQLite (`SQLITE_DB_PATH`), et n'est pas versionné (`.gitignore`).

### Chemin retourné en réponse

Le chemin stocké en base et retourné dans la réponse est **relatif à la racine du serveur**, préfixé par `/uploads/questions/` :

```json
{
  "id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
  "image_path": "/uploads/questions/018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a-image.jpg",
  "audio_path": null
}
```

### Formats acceptés (décisions #194 et #198)

| Type déclaré | MIME accepté | Octets magiques | Extension stockée |
|---|---|---|---|
| `image` | `image/jpeg` | `FF D8 FF` en tête | `.jpg` |
| `audio` | `audio/wav` | `RIFF`, quatre octets de taille, puis `WAVE` (12 octets de tête) | `.wav` |

Un fichier est accepté quand le type annoncé par sa partie multipart **et** ses octets sont ceux du format du `type` déclaré. Le type annoncé est comparé à celui du format après sa mise en minuscules par le parseur multipart (`@fastify/busboy`, sous `@fastify/multipart`) : `IMAGE/JPEG` et `AUDIO/WAV` sont acceptés ; `image/png`, `audio/x-wav`, `audio/wave` ou `audio/mpeg` sont refusés (décision #202, choix d'Olivier du 2026-12-09). Ni l'extension du nom de fichier envoyé par le client, ni la seule déclaration ne comptent : une déclaration `image/jpeg` avec des octets de PNG est refusée. L'extension du fichier stocké est celle du format (`.jpg`, `.wav`), jamais celle du nom envoyé. Le hub ne vérifie ni la résolution, ni le débit, ni la durée.

### Lecture du multipart (décision #198)

La route lit le corps avec `@fastify/multipart` (le CDC disait `multer`, qui est une bibliothèque Express) :
- l'ordre des parties est libre : `type` peut suivre `file` ;
- un seul champ `file` : un second fichier répond `400 VALIDATION_ERROR` ; un `type` répété répond `400 VALIDATION_ERROR` ; un champ inconnu est ignoré ;
- un champ `file` qui n'est pas un fichier (partie sans nom de fichier) vaut « absent » ; un champ `type` envoyé comme fichier vaut « absent » ;
- le fichier est lu en mémoire (10 Mo au plus) ; au-delà, `413 FILE_TOO_LARGE` et rien n'est écrit.

### Ordre des contrôles (décision #198)

`429` (compteur), `401`, `403`, `415` (type du contenu), `400 INVALID_UUID` (`:id`), lecture du corps : `413` si le fichier dépasse 10 Mo, puis `400 VALIDATION_ERROR` (`type` faux ou répété, puis `type` absent, puis `file` absent, puis second fichier), puis `400 INVALID_MEDIA_TYPE`, puis `404 NOT_FOUND`, puis `409 QUESTION_IN_GAME` (CA-14a). Le `413` et le second fichier sortent pendant la lecture du corps, donc avant les contrôles de champs. Sur `DELETE`, le corps est ignoré : `401`, `403`, `400 INVALID_UUID`, `400 VALIDATION_ERROR` (`:type`), puis `404 NOT_FOUND` (question inconnue, ou question sans ce média), puis `409 QUESTION_IN_GAME` (CA-21a).

### Taille maximale

| Limite | Valeur |
|---|---|
| Taille maximale par fichier | 10 Mo |

### Format JSON — Réponse `POST` (upload réussi)

```json
{
  "id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
  "image_path": "/uploads/questions/018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a-image.jpg",
  "audio_path": null,
  "last_updated_at": "2026-03-27T10:00:00.000Z"
}
```

### Service des fichiers (décision #199)

- **Enregistrement** : la route est enregistrée avec l'authentification et le compteur commun du `429` (comme les routes de `/api/v1/`), mais hors de `/api/v1/` : le catalogue des `405` ne la connaît pas (CA-40).
- **Rôles** : tout jeton valide, `admin` ou `buzzer` (CA-31 à CA-35). Le jeton est lu comme sur les autres routes protégées : les sept premiers caractères de `Authorization` sont retirés sans vérifier qu'ils valent `Bearer ` (constat reporté, repris tel quel).
- **Ordre des contrôles** : `429`, `401`, `403`, `404` (nom hors motif), `404` (fichier absent), `200`.
- **Réponse** : `Content-Type` selon l'extension (`.jpg` → `image/jpeg`, `.wav` → `audio/wav`) et `Content-Length` sont le contrat. Ni réponse partielle (`Range`, `206`) ni en-têtes de cache ne sont exigés ; leur présence n'est pas un contrat. Le moyen (`@fastify/static` ou lecture en flux) est un choix du temps CODE.
- **Répertoire** : `uploads/questions/` du répertoire de travail du hub, celui où l'upload écrit (« Stockage des fichiers »). Aucun autre répertoire n'est servi.

### Format des messages WebSocket (décision #199)

**`trigger_media` (Admin → Serveur)** — accepté en `OPEN` seulement, renvoyable :

```json
{ "type": "trigger_media", "media": "image" }
```

| Champ | Type | Valeurs |
|---|---|---|
| `media` | `string` | `image` ou `sound` (obligatoire) |

**`question_media` (Serveur → chaque buzzer connecté et l'admin émetteur)** — un message par média :

```json
{
  "type": "question_media",
  "question_index": 2,
  "media": "image",
  "url": "https://192.168.1.10:3000/uploads/questions/018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a-image.jpg"
}
```

| Champ | Type | Valeur |
|---|---|---|
| `question_index` | entier ≥ 0 | `current_question_index` de la partie : la question à venir, même valeur que le `question_index` du `question_title` ou du `question_open` qui suivra |
| `media` | `string` | `image` (fichier `image_path`) ou `sound` (fichier `audio_path`, type `audio` à l'upload) |
| `url` | `string` | URL absolue du fichier : base (CA-50, CA-51) suivie du chemin stocké `/uploads/questions/...` |

Envoi comme `question_title` : le même texte à chaque buzzer connecté puis à l'admin émetteur (`sendToBuzzersAnd` de `ws-route.ts`). Rien n'est rejoué à un buzzer qui se connecte après l'envoi (`DEBTS.md`).

**`error` (Serveur → admin émetteur seul)** :

| Cas | `code` | `message` |
|---|---|---|
| Hors `OPEN`, ou sans partie active (CA-44) | `INVALID_STATE` | `This action is not allowed in the current game state.` |
| Plus de question (CA-45) | `NO_MORE_QUESTIONS` | `There is no more question to play.` |
| `media` absent, d'un autre type, ou hors `image` / `sound` (CA-46) | `INVALID_MESSAGE` | `Missing or invalid field: media.` |
| La question à venir n'a pas ce média (CA-47) | `MEDIA_NOT_FOUND` | `The question has no media of this type.` |

### URL absolue et `SERVER_BASE_URL` (décision #199)

`SERVER_BASE_URL` est facultative ([tableau des variables](../shared/CONVENTIONS-TECHNIQUES.md#-variables-denvironnement)). Définie, elle est la base de l'URL, écrite telle quelle devant le chemin stocké (CA-50). Absente, la base est `https://<première IPv4 non interne>:<PORT>` (le hub n'écoute plus en HTTP, décision #286), calculée comme la ligne `Listening on` du démarrage, avec le même repli `https://localhost:<PORT>` (CA-51). La base n'est pas figée au démarrage : le hub la calcule à chaque envoi d'une URL (`question_media`, rejeu au buzzer reconnecté, `play_sound_url`), de sorte qu'une adresse changée par la box sans relance du hub est celle des messages suivants. Le chemin stocké commence par `/` : une base qui finit par `/` donnerait `//uploads/...`. Une `SERVER_BASE_URL` définie mais vide vaut absente (défaut) ; une valeur mal formée n'est pas vérifiée et est écrite telle quelle (constat reporté d'office, #199 : configuration, hors partie jouée).

---

## 📡 Endpoints

| Méthode | URL | Description | Auth | Code succès |
|---|---|---|---|---|
| `POST` | `/api/v1/questions/:id/media` | Uploader un fichier image ou audio | Bearer (admin) | `200 OK` |
| `DELETE` | `/api/v1/questions/:id/media/:type` | Supprimer un fichier image ou audio | Bearer (admin) | `204 No Content` |
| `GET` | `/uploads/questions/:filename` | Lire le fichier d'une image ou d'un son (décision #199) | Bearer (admin ou buzzer) | `200 OK` |

### Headers `Allow` par ressource

| URL | Méthodes autorisées |
|---|---|
| `/api/v1/questions/:id/media` | `POST` |
| `/api/v1/questions/:id/media/:type` | `DELETE` |

`/uploads/questions/:filename` n'a pas de header `Allow` : hors de `/api/v1/`, une autre méthode que `GET` répond `404` (CA-40).

### Message WebSocket

| Message | Émetteur | Destinataires | Réponse |
|---|---|---|---|
| `trigger_media` | admin | — | `question_media` à chaque buzzer connecté et à l'admin émetteur, ou `error` à l'admin émetteur seul |

---

## 🔐 Authentification et autorisation

Voir l'[Annexe — Authentification et autorisation](../shared/AUTHENTIFICATION.md) pour le mécanisme JWT, la structure du payload et l'architecture middleware.

Les middlewares `authenticate` et `authorize('admin')` définis en [US-003](US-003-authentication-token.md) sont réutilisés sur les routes `POST` et `DELETE` de cette US.

`GET /uploads/questions/:filename` (décisions #193 et #199) exige le même jeton `Authorization: Bearer`, mais accepte les rôles `admin` **et** `buzzer` : c'est la première route du hub lisible par un buzzer. Un jeton valide dont le rôle ne se lit pas répond `403` (CA-35).

---

## 📝 Logging structuré

| Événement | Niveau | Champs notables |
|---|---|---|
| `MEDIA_UPLOADED` | `INFO` | `question_id`, `media_type`, `filename`, `mime_type`, `size_bytes` — premier fichier de ce type pour la question |
| `MEDIA_REPLACED` | `INFO` | `question_id`, `media_type`, `old_filename`, `new_filename` — remplace `MEDIA_UPLOADED` quand la question avait déjà un fichier de ce type (décision #198) |
| `MEDIA_DELETED` | `INFO` | `question_id`, `media_type`, `filename` — émis aussi quand la suppression physique a échoué : le chemin est bien remis à `null` ; émis aussi pour chaque média d'une question supprimée (US-005 CA-44b, décision #207) |
| `MEDIA_DELETE_FILE_ERROR` | `WARN` | `question_id`, `media_type`, `filename`, `error` — le fichier physique n'a pas pu être supprimé, introuvable ou autre (incohérence base/disque) ; au remplacement d'un ancien fichier d'un autre nom (décision #208), à la suppression d'un média comme à celle d'une question (US-005 CA-44b), l'opération continue |
| `QUESTION_MEDIA_SENT` | `INFO` | `question_index`, `media` (`image` ou `sound`), `targets_reached` (buzzers connectés à qui `question_media` est envoyé, 0 compris) — une ligne par diffusion acceptée (CA-52, décision #199). Un refus (`error` à l'admin) n'a pas de ligne propre, comme pour `trigger_title` |

Chaque événement est un objet pino à la clé `event` (`{ "event": "MEDIA_UPLOADED", "question_id": …}`), comme les événements WebSocket.

---

## 🚨 Catalogue des erreurs

### Codes standards
Voir le [Catalogue centralisé des codes d'erreur](error-codes.md#1️⃣-codes-derreur-standards-transversaux)

### Codes spécifiques à cette US

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `INVALID_MEDIA_TYPE` | `400` | `"File MIME type is not allowed for the declared media type."` | MIME incompatible avec le `type` déclaré ou MIME non autorisé |
| `FILE_TOO_LARGE` | `413` | `"File size exceeds the 10MB limit."` | Fichier dépassant 10 Mo |

### Codes WebSocket de `trigger_media` (décision #199)

Envoyés dans un message `error` (`{ type, code, message }`) à l'admin émetteur seul, sans code HTTP :

| Code erreur | Message | Contexte |
|---|---|---|
| `INVALID_STATE` | `"This action is not allowed in the current game state."` | Partie hors `OPEN`, ou aucune partie active (CA-44) |
| `NO_MORE_QUESTIONS` | `"There is no more question to play."` | Plus de question au rang `current_question_index` (CA-45) |
| `INVALID_MESSAGE` | `"Missing or invalid field: media."` | `media` absent, d'un autre type que chaîne, ou hors `image` / `sound` (CA-46) |
| `MEDIA_NOT_FOUND` | `"The question has no media of this type."` | La question à venir n'a pas ce média (`image_path` ou `audio_path` à `null`, CA-47) ; nouveau code |

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Upload image (JPEG) et audio (WAV) via `multipart/form-data` | Interface Angular |
| Remplacement d'un fichier existant (suppression physique de l'ancien) | Redimensionnement / transcodage des fichiers |
| Suppression d'un fichier avec remise à `null` en base | Rejeu de `question_media` à un buzzer qui se connecte après l'envoi (livré hors de cette US, décisions #233 et #234 : US-019 CA-41 à CA-48) ; médias dans `game_state_sync` ; son système joint à l'annonce ; `GET` restreint aux médias de la question en cours (`DEBTS.md`, décision #199) |
| Validation du type (MIME annoncé et octets magiques) et de la taille | Gestion des médias des jingles (US-017) |
| Convention de nommage sans collision (`<uuid>-<type>.<ext>`) | Déploiement / CI-CD |
| Cohérence avec `GET /api/v1/questions/:id` (US-005) ; la suppression physique du `PATCH` (CA-24) est sans objet tant que le hub n'a pas de `PATCH` (décision #198) | Conversion, redimensionnement, autres formats (décision #194) |
| Création automatique du répertoire `uploads/questions/` au démarrage | Réponses partielles (`Range`) et cache du `GET` |
| Logging structuré des opérations de fichiers | Déclencheur côté Angular (cadrage Angular) ; affichage et lecture côté buzzer (US-FW-020, US-FW-021) |
| Service des fichiers `GET /uploads/questions/:filename` aux rôles `admin` et `buzzer` (CA-31 à CA-40, tranche 5 de `JALON-images-et-sons.md`, décisions #193 et #199) | |
| Message `trigger_media` et diffusion de `question_media` aux buzzers et à l'admin (CA-41 à CA-52) ; URL absolue par `SERVER_BASE_URL` ou son défaut | |
| Tests unitaires et d'intégration (couverture ≥ 90%) | |

---

## 🔍 Points de vigilance

### Suppression physique lors d'un remplacement

CDC : lorsqu'un fichier est uploadé et qu'un fichier du même type existe déjà pour cette question, l'ancien fichier doit être supprimé physiquement **avant** l'écriture en base. En cas d'échec de la suppression physique (fichier déjà absent), l'opération continue et un log `WARN` est émis — cette incohérence ne doit pas bloquer l'upload. Depuis la décision #208, un ancien fichier du même nom est remplacé par le nouveau sans suppression à part (ci-dessous).

**Réalisation (décision #208).** Le nouveau fichier est écrit **d'abord**, de façon atomique : ses octets vont dans un fichier temporaire du même répertoire, au nom unique qui ne suit pas le motif du `GET` (`<nom>.<uuid>.tmp`, jamais servi), puis ce fichier est renommé sur le nom final.
- Ancien fichier du **même nom** (le cas normal : le nom est `<uuid>-<type>.<ext>`) : le renommage le remplace ; il n'y a pas de suppression à part.
- Ancien fichier d'un **autre nom** (chemin en base qui ne suit pas `<uuid>-<type>.<ext>`) : supprimé physiquement après l'écriture du nouveau et avant l'écriture en base ; un échec de cette suppression émet `WARN MEDIA_DELETE_FILE_ERROR` et l'upload continue.
- Puis la base (`image_path` ou `audio_path`, `last_updated_at`), puis le log `MEDIA_UPLOADED` ou `MEDIA_REPLACED` (inchangés).
- Si le nouveau fichier ne peut pas être écrit (temporaire ou renommage) : `500` (CA-29), l'ancien fichier est intact, la base n'est pas écrite, aucun log de succès, le temporaire est effacé (au mieux).

Constat reporté d'office (hors partie jouée) : un ancien fichier de même nom déjà absent au remplacement ne produit plus de `WARN MEDIA_DELETE_FILE_ERROR` (aucune suppression à part n'est tentée) ; l'upload répond `200` et `MEDIA_REPLACED` comme avant.

### Cohérence base / disque sur le `PATCH` existant (US-007)

Le handler `PATCH /api/v1/questions/:id` de l'US-007 accepte `image_path: null` et `audio_path: null` pour effacer les chemins. Depuis cette US-016, si un fichier physique est associé, la suppression du champ en base doit également déclencher la suppression physique du fichier. Cette logique est centralisée dans un service partagé (`MediaService`, `DefaultMediaService`) pour éviter toute duplication (DRY). Aujourd'hui le hub n'a pas de `PATCH` sur les questions et le `PUT` refuse `image_path` et `audio_path` : seul `DELETE …/media/:type` appelle `MediaService.remove` (décision #198).

### Validation du type côté serveur obligatoire

La validation ne repose ni sur l'extension du nom de fichier, ni sur la seule déclaration du client, qui peuvent être falsifiées : le service compare le type annoncé par la partie `file` au MIME du format du `type`, et inspecte les octets magiques (voir « Formats acceptés »). La validation est faite avant tout accès au disque ou à la base.

### Isolation du répertoire d'upload

Le répertoire `uploads/questions/` ne doit pas être accessible en écriture par d'autres processus que le serveur. Il est servi en lecture par `GET /uploads/questions/:filename` (CA-31 à CA-40, décisions #193 et #199), avec un jeton, et seulement pour un nom qui suit le motif `<uuid>-(image|audio).(jpg|wav)` : aucun autre fichier, aucune traversée de répertoire. Le hub n'utilise pas `express.static` (le hub est Fastify).

### Réalisation et constats reportés (décision #198)

Livré par la tranche 4 de `JALON-images-et-sons.md` (`feat(questions): upload and delete the media of a question`). Aucun trou ne touche la partie jouée (joueur, écran, buzzer, score). Choix écrits tels quels, à challenger :

1. `multer` (Express) est remplacé par `@fastify/multipart` (seule dépendance ajoutée, aucune dépendance native).
2. CA-14 : `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` natif de Fastify, comme les autres routes à corps du hub, au lieu de `415 UNSUPPORTED_MEDIA_TYPE`.
3. Le MIME est vérifié sur les octets magiques et sur le type annoncé de la partie, pas sur l'extension. L'extension stockée est `.jpg` ou `.wav`.
4. CA-24 sans objet : le hub n'a pas de `PATCH` sur les questions et le `PUT` refuse `image_path` et `audio_path` (voir CA-24).
5. Comportements absents du CDC, choisis au plus simple : ordre des parties libre ; un seul `file` (le second répond `400 VALIDATION_ERROR`) ; `type` répété = `400 VALIDATION_ERROR` ; champ inconnu ignoré ; ordre des contrôles (voir « Ordre des contrôles ») ; le `413` prime sur les erreurs de champs ; `MEDIA_REPLACED` remplace `MEDIA_UPLOADED` au remplacement ; `MEDIA_DELETED` est émis même si le fichier n'a pas pu être supprimé.
6. `last_updated_at` de la question est renouvelé par un upload et par une suppression de média (le CDC ne dit rien ; la réponse du `POST` le porte).
7. Le `404` d'un `DELETE` d'un média absent répond `NOT_FOUND` avec le message `"The question has no media of this type."` ; celui d'une question inconnue garde `"The requested question was not found."`.
8. Le nom du fichier est `<uuid>-<type>.<ext>` : un remplacement écrit au même chemin que l'ancien. L'ancien fichier est supprimé avant l'écriture du nouveau (CDC) ; si l'écriture échoue ensuite (`500`), la base garde l'ancien chemin et le fichier a disparu. **Revu par la décision #208** : le nouveau fichier est écrit d'abord, dans un temporaire renommé sur le nom final ; une écriture qui échoue laisse l'ancien fichier et la base intacts (voir « Suppression physique lors d'un remplacement »).
9. Supprimer une **question** (`DELETE /api/v1/questions/:id`, US-005) ne supprimait pas ses fichiers. **Revu par la décision #207** : elle les supprime (US-005 CA-44b).

### Annonce du média et service des fichiers : constats reportés (décision #199)

Spécifiés par `docs(specs): specify announcing the media of a question to the buzzers` (tranche 5 de `JALON-images-et-sons.md`), sur les choix d'Olivier du 2026-12-09 (déclencheur, contenu, destinataires, refus, URL, rôles, emplacement). Constats reportés d'office, à challenger :

1. La route `GET` est enregistrée avec l'authentification et le compteur du `429` ; nom accepté par motif strict, sinon `404` (CA-37) ; fichier absent : `404 NOT_FOUND` (CA-38).
2. Le catalogue des `405` ne couvre que `/api/v1/` : un `POST` sur `/uploads/...` répond `404` (CA-40), laissé tel quel.
3. Réponse : `Content-Type` selon l'extension et `Content-Length` ; ni `Range` ni cache exigés. Le moyen est un choix du temps CODE.
4. Le fichier d'une question supprimée restait servi tant qu'il était sur le disque (CA-39) ; aucune correction dans cette tranche. **Revu par la décision #207** : la suppression d'une question supprime ses fichiers, CA-39 répond `404` (US-005 CA-44b).
5. Taille maximale de 10 Mo et mémoire du buzzer : reste ouvert (§ 4 du jalon).
6. Le jeton est lu par `substring(7)` sans vérifier le préfixe `Bearer ` : repris tel quel.
7. Journal : `QUESTION_MEDIA_SENT` (CA-52), une ligne par diffusion, sur le modèle plus simple de `GAME_INTERMEDIATE_RANKING_REQUESTED` (US-014) plutôt que celui de `SYSTEM_SOUND_SENT` (US-018, qui porte aussi `NO_TARGETS`, `SEND_FAILED` et une capture par socket) : la diffusion passe par le même envoi que `question_title`.
8. Le `JALON-images-et-sons.md` du firmware (décision D6) vise le CrowPanel Advance et dit que le Basic ne reçoit pas les médias, alors que le jalon du hub tient sur le Basic (#192) : sans effet côté hub, qui diffuse à tout buzzer connecté.
9. Choix d'Olivier (2026-12-09) : `MEDIA_NOT_FOUND` se juge sur le chemin stocké en base (`image_path` ou `audio_path` à `null`) : le hub ne vérifie pas que le fichier est sur le disque avant de diffuser ; un fichier absent donne au buzzer un `404` au `GET` (CA-38), que le firmware traite comme un échec de chargement (US-FW-020 CA-8).
10. Choix d'Olivier (2026-12-09) : `INVALID_MESSAGE` passe avant `INVALID_STATE` et `NO_MORE_QUESTIONS` (CA-48). Constat reporté d'office : une `SERVER_BASE_URL` vide vaut absente, une valeur mal formée n'est pas vérifiée.

### Réalisation de la tranche 5 (décision #200)

Livrée par `feat(websocket): announce the media of a question to the buzzers` : CA-31 à CA-52 codés à la lettre, constats reportés de #199 compris (CA-39 et CA-40 tels quels, base finissant par `/` écrite telle quelle, repli `localhost`). Aucun trou ne touche la partie jouée. Choix hors partie jouée, au plus simple, à challenger :

1. Le `404` d'un nom hors motif (CA-37) ou d'un fichier absent (CA-38) porte le corps d'une route inconnue : `{ "status": 404, "error": "NOT_FOUND", "message": "The requested resource was not found." }`.
2. Un fichier présent mais illisible (autre erreur que « fichier absent ») répond le `500` standard du hub.
3. Le fichier est lu en entier en mémoire puis envoyé (10 Mo au plus), sans `@fastify/static` ni flux ; ni `Range` ni en-tête de cache (CDC).
4. La base de l'URL (`SERVER_BASE_URL` ou son défaut) est lue une fois, au démarrage du hub, comme l'adresse de la ligne `Listening on` : une IPv4 qui change ensuite n'est pas suivie (`DEBTS.md`).
5. `.env.example` montre `SERVER_BASE_URL`, en commentaire.
