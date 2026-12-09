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
> BASE_URL=http://localhost:3000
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

Un fichier est accepté quand le type annoncé par sa partie multipart (comparé tel quel, sensible à la casse) **et** ses octets sont ceux du format du `type` déclaré. Ni l'extension du nom de fichier envoyé par le client, ni la seule déclaration ne comptent : une déclaration `image/jpeg` avec des octets de PNG est refusée. L'extension du fichier stocké est celle du format (`.jpg`, `.wav`), jamais celle du nom envoyé. Le hub ne vérifie ni la résolution, ni le débit, ni la durée.

### Lecture du multipart (décision #198)

La route lit le corps avec `@fastify/multipart` (le CDC disait `multer`, qui est une bibliothèque Express) :
- l'ordre des parties est libre : `type` peut suivre `file` ;
- un seul champ `file` : un second fichier répond `400 VALIDATION_ERROR` ; un `type` répété répond `400 VALIDATION_ERROR` ; un champ inconnu est ignoré ;
- un champ `file` qui n'est pas un fichier (partie sans nom de fichier) vaut « absent » ; un champ `type` envoyé comme fichier vaut « absent » ;
- le fichier est lu en mémoire (10 Mo au plus) ; au-delà, `413 FILE_TOO_LARGE` et rien n'est écrit.

### Ordre des contrôles (décision #198)

`429` (compteur), `401`, `403`, `415` (type du contenu), `400 INVALID_UUID` (`:id`), lecture du corps : `413` si le fichier dépasse 10 Mo, puis `400 VALIDATION_ERROR` (`type` faux ou répété, puis `type` absent, puis `file` absent, puis second fichier), puis `400 INVALID_MEDIA_TYPE`, puis `404 NOT_FOUND`. Le `413` et le second fichier sortent pendant la lecture du corps, donc avant les contrôles de champs. Sur `DELETE`, le corps est ignoré : `401`, `403`, `400 INVALID_UUID`, `400 VALIDATION_ERROR` (`:type`), puis `404 NOT_FOUND` (question inconnue, ou question sans ce média).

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

---

## 📡 Endpoints

| Méthode | URL | Description | Auth | Code succès |
|---|---|---|---|---|
| `POST` | `/api/v1/questions/:id/media` | Uploader un fichier image ou audio | Bearer (admin) | `200 OK` |
| `DELETE` | `/api/v1/questions/:id/media/:type` | Supprimer un fichier image ou audio | Bearer (admin) | `204 No Content` |

### Headers `Allow` par ressource

| URL | Méthodes autorisées |
|---|---|
| `/api/v1/questions/:id/media` | `POST` |
| `/api/v1/questions/:id/media/:type` | `DELETE` |

---

## 🔐 Authentification et autorisation

Voir l'[Annexe — Authentification et autorisation](../shared/AUTHENTIFICATION.md) pour le mécanisme JWT, la structure du payload et l'architecture middleware.

Les middlewares `authenticate` et `authorize('admin')` définis en [US-003](US-003-authentication-token.md) sont réutilisés sur toutes les routes de cette US.

---

## 📝 Logging structuré

| Événement | Niveau | Champs notables |
|---|---|---|
| `MEDIA_UPLOADED` | `INFO` | `question_id`, `media_type`, `filename`, `mime_type`, `size_bytes` — premier fichier de ce type pour la question |
| `MEDIA_REPLACED` | `INFO` | `question_id`, `media_type`, `old_filename`, `new_filename` — remplace `MEDIA_UPLOADED` quand la question avait déjà un fichier de ce type (décision #198) |
| `MEDIA_DELETED` | `INFO` | `question_id`, `media_type`, `filename` — émis aussi quand la suppression physique a échoué : le chemin est bien remis à `null` |
| `MEDIA_DELETE_FILE_ERROR` | `WARN` | `question_id`, `media_type`, `filename`, `error` — le fichier physique n'a pas pu être supprimé, introuvable ou autre (incohérence base/disque) ; au remplacement comme à la suppression, l'opération continue |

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

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Upload image (JPEG) et audio (WAV) via `multipart/form-data` | Interface Angular |
| Remplacement d'un fichier existant (suppression physique de l'ancien) | Redimensionnement / transcodage des fichiers |
| Suppression d'un fichier avec remise à `null` en base | Service des fichiers (`GET /uploads/...`) et message WebSocket `question_media` (tranche 5 de `JALON-images-et-sons.md`, décision #193) ; diffusion aux buzzers |
| Validation du type (MIME annoncé et octets magiques) et de la taille | Gestion des médias des jingles (US-017) |
| Convention de nommage sans collision (`<uuid>-<type>.<ext>`) | Déploiement / CI-CD |
| Cohérence avec `GET /api/v1/questions/:id` (US-005) ; la suppression physique du `PATCH` (CA-24) est sans objet tant que le hub n'a pas de `PATCH` (décision #198) | Conversion, redimensionnement, autres formats (décision #194) |
| Création automatique du répertoire `uploads/questions/` au démarrage | |
| Logging structuré des opérations de fichiers | |
| Tests unitaires et d'intégration (couverture ≥ 90%) | |

---

## 🔍 Points de vigilance

### Suppression physique lors d'un remplacement

Lorsqu'un fichier est uploadé et qu'un fichier du même type existe déjà pour cette question, l'ancien fichier doit être supprimé physiquement **avant** l'écriture en base. En cas d'échec de la suppression physique (fichier déjà absent), l'opération continue et un log `WARN` est émis — cette incohérence ne doit pas bloquer l'upload.

### Cohérence base / disque sur le `PATCH` existant (US-007)

Le handler `PATCH /api/v1/questions/:id` de l'US-007 accepte `image_path: null` et `audio_path: null` pour effacer les chemins. Depuis cette US-016, si un fichier physique est associé, la suppression du champ en base doit également déclencher la suppression physique du fichier. Cette logique est centralisée dans un service partagé (`MediaService`, `DefaultMediaService`) pour éviter toute duplication (DRY). Aujourd'hui le hub n'a pas de `PATCH` sur les questions et le `PUT` refuse `image_path` et `audio_path` : seul `DELETE …/media/:type` appelle `MediaService.remove` (décision #198).

### Validation du type côté serveur obligatoire

La validation ne repose ni sur l'extension du nom de fichier, ni sur la seule déclaration du client, qui peuvent être falsifiées : le service compare le type annoncé par la partie `file` au MIME du format du `type`, et inspecte les octets magiques (voir « Formats acceptés »). La validation est faite avant tout accès au disque ou à la base.

### Isolation du répertoire d'upload

Le répertoire `uploads/questions/` ne doit pas être accessible en écriture par d'autres processus que le serveur. Le service de ces fichiers en lecture (aux buzzers, avec leur jeton, décision #193) est la tranche 5 de `JALON-images-et-sons.md` : cette US ne sert aucun fichier, et le hub n'utilise pas `express.static` (le hub est Fastify).

### Réalisation et constats reportés (décision #198)

Livré par la tranche 4 de `JALON-images-et-sons.md` (`feat(questions): upload and delete the media of a question`). Aucun trou ne touche la partie jouée (joueur, écran, buzzer, score). Choix écrits tels quels, à challenger :

1. `multer` (Express) est remplacé par `@fastify/multipart` (seule dépendance ajoutée, aucune dépendance native).
2. CA-14 : `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` natif de Fastify, comme les autres routes à corps du hub, au lieu de `415 UNSUPPORTED_MEDIA_TYPE`.
3. Le MIME est vérifié sur les octets magiques et sur le type annoncé de la partie, pas sur l'extension. L'extension stockée est `.jpg` ou `.wav`.
4. CA-24 sans objet : le hub n'a pas de `PATCH` sur les questions et le `PUT` refuse `image_path` et `audio_path` (voir CA-24).
5. Comportements absents du CDC, choisis au plus simple : ordre des parties libre ; un seul `file` (le second répond `400 VALIDATION_ERROR`) ; `type` répété = `400 VALIDATION_ERROR` ; champ inconnu ignoré ; ordre des contrôles (voir « Ordre des contrôles ») ; le `413` prime sur les erreurs de champs ; `MEDIA_REPLACED` remplace `MEDIA_UPLOADED` au remplacement ; `MEDIA_DELETED` est émis même si le fichier n'a pas pu être supprimé.
6. `last_updated_at` de la question est renouvelé par un upload et par une suppression de média (le CDC ne dit rien ; la réponse du `POST` le porte).
7. Le `404` d'un `DELETE` d'un média absent répond `NOT_FOUND` avec le message `"The question has no media of this type."` ; celui d'une question inconnue garde `"The requested question was not found."`.
8. Le nom du fichier est `<uuid>-<type>.<ext>` : un remplacement écrit au même chemin que l'ancien. L'ancien fichier est supprimé avant l'écriture du nouveau (CDC) ; si l'écriture échoue ensuite (`500`), la base garde l'ancien chemin et le fichier a disparu.
9. Supprimer une **question** (`DELETE /api/v1/questions/:id`, US-005) ne supprime pas ses fichiers (voir `DEBTS.md`).
