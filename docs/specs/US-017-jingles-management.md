# US-017 — Gestion des jingles et sons personnalisés

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

> **Amendée par la décision #201** (`docs(specs): specify uploading and playing a jingle on the buzzers`, choix d'Olivier du 2026-12-09) : wav seul (#194), `@fastify/multipart` et `415` natif (#198), service du fichier `GET /uploads/sounds/:filename` aux rôles `admin` et `buzzer` (calqué sur US-016 CA-31 à 40, #199), `play_sound` accepté dans tous les états. Livrée par deux tranches de `JALON-images-et-sons.md` : tranche 6 (CA-1 à 21, 31 à 35) et tranche 7 (CA-22 à 30, 37 à 45).

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **je veux** uploader des jingles sur le serveur et les diffuser vers un ou plusieurs buzzers ciblés,
> **afin d'** animer la partie avec des sons personnalisés joués directement sur les buzzers.

---

## ✅ Critères d'acceptance

> 🧪 **Exigence de couverture** — Voir [Conventions techniques — Couverture des tests](../shared/CONVENTIONS-TECHNIQUES.md#-exigence-de-couverture-des-tests). Chaque CA doit être couvert par au moins un test automatisé. Couverture globale ≥ 90 %.

### Upload d'un jingle — `POST /api/v1/sounds`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Upload d'un fichier WAV valide (`audio/wav` seulement, décisions #194 et #201) avec un `name` valide | `201 Created` avec la ressource créée `{ id, name, filename, url, created_at }` : `id` UUIDv7 généré côté Node.js, `filename` = `<id>.wav`, `url` relative = `/uploads/sounds/<id>.wav`, `created_at` ISO 8601 UTC |
| CA-2 | Le fichier est écrit sur le disque sous `uploads/sounds/<sound_uuid>.wav` (l'UUID du jingle), quel que soit le nom de fichier envoyé | Pas de collision entre jingles ; l'extension stockée est toujours `.wav` |
| CA-3 | Le champ `name` est normalisé (trim + collapse des espaces, comme US-004 CA-2) avant validation et stockage | `"  Générique   intro  "` → `"Générique intro"` |
| CA-4 | Le champ `name` doit être non vide, entre 1 et 100 caractères après normalisation ; un `name` répété dans le multipart est aussi refusé | Sinon → `400 VALIDATION_ERROR` |
| CA-5 | Le champ `file` est absent du multipart, ou n'est pas un fichier (partie sans nom de fichier), ou le multipart porte un second fichier (refusé pendant la lecture du corps) ; un champ inconnu est ignoré, l'ordre des parties est libre | `400 VALIDATION_ERROR` |
| CA-6 | Le champ `name` est absent du multipart, ou est envoyé comme un fichier | `400 VALIDATION_ERROR` |
| CA-7 | Le fichier n'est pas un WAV : le type annoncé par la partie `file`, une fois mis en minuscules par le parseur multipart, n'est pas `audio/wav` (`AUDIO/WAV` accepté ; `audio/x-wav`, `audio/wave`, `audio/mpeg` refusés), ou ses octets ne commencent pas par `RIFF`, quatre octets, `WAVE` (mp3, ogg, jpeg…) | `400 INVALID_MEDIA_TYPE`, message `"File MIME type is not allowed for the declared media type."` (repris tel quel d'US-016) |
| CA-8 | Le fichier dépasse la taille maximale autorisée (10 Mo, 10 × 1 024 × 1 024 octets) | `413 FILE_TOO_LARGE`, pendant la lecture du corps ; rien n'est écrit |
| CA-9 | Un jingle avec le même `name` normalisé existe déjà ; comparaison insensible à la casse ASCII seulement (`COLLATE NOCASE` : `"générique"` = `"GÉNÉRIQUE"` n'est **pas** un doublon, `"Générique"` = `"générique"` l'est) | `409 SOUND_ALREADY_EXISTS`, message `"A sound with this name already exists."` ; jugé avant toute écriture sur le disque |
| CA-10 | Le `Content-Type` de la requête n'est pas `multipart/form-data` avec un `boundary` (absent, JSON, texte, formulaire, `multipart/mixed`…), comme US-016 CA-14 | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`, corps natif de Fastify (décisions #11 et #198) ; le `charset` n'est pas jugé. Parties du multipart et ordre des contrôles : voir « Lecture du multipart » et « Ordre des contrôles » |

### Lecture de la liste — `GET /api/v1/sounds`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-11 | Récupérer la liste paginée des jingles | `200 OK` avec `{ data, page, limit, total, total_pages }`, chaque élément `{ id, name, filename, url, created_at }` (`url` relative) ; tri par `created_at` descendant, puis `id` descendant |
| CA-12 | Paramètres de pagination par défaut | `page=1`, `limit=20` ; page au-delà du total : `200 OK` avec `data: []` et métadonnées correctes (comme US-004 CA-18) |
| CA-13 | Paramètres `page` ou `limit` invalides (négatifs, zéro, non numériques, limit > 100), mêmes règles qu'US-004 (CA-16, CA-17) | `400 INVALID_PAGINATION` |
| CA-14 | Aucun jingle en base | `200 OK` avec `{ "data": [], "page": 1, "limit": 20, "total": 0, "total_pages": 0 }` |

### Lecture d'un jingle — `GET /api/v1/sounds/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-15 | Récupérer un jingle par son ID ; un corps éventuel et le `Content-Type` sont ignorés (décision #82) | `200 OK` avec la ressource complète `{ id, name, filename, url, created_at }` |
| CA-16 | ID inexistant (UUID bien formé) | `404 NOT_FOUND`, message `"The requested sound was not found."` |
| CA-17 | ID mal formé (forme `8-4-4-4-12` hexadécimale, toute version, décision #98) ; jugé après `401` et `403` | `400 INVALID_UUID` |

### Suppression d'un jingle — `DELETE /api/v1/sounds/:id`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-18 | Supprimer un jingle existant ; un corps éventuel et le `Content-Type` sont ignorés (décision #82) | `204 No Content` — fichier physique supprimé, ligne supprimée en base. Les buzzers qui ont déjà reçu son `play_sound_url` ne sont pas prévenus ; leur `GET` répond ensuite `404` (CA-40) |
| CA-19 | ID inexistant | `404 NOT_FOUND`, message `"The requested sound was not found."` |
| CA-20 | ID mal formé ; ordre : `401`, `403`, `INVALID_UUID`, `404` | `400 INVALID_UUID` |
| CA-21 | Échec de la suppression physique du fichier, quelle qu'en soit la cause (fichier absent du disque ou autre erreur) | `204 No Content` — la ligne est supprimée en base, log `WARN SOUND_DELETE_FILE_ERROR` |

### Diffusion d'un jingle — message WebSocket `play_sound`

`play_sound` est réservé à l'admin et accepté dans **tous les états**, avec ou sans partie active (comme `trigger_system_sound`, décision #197). L'admin émetteur ne reçoit **rien** en cas de succès, seulement une `error` en cas de refus. Les buzzers visés sont les buzzers connectés, participants ou non à la partie.

| # | Critère | Résultat attendu |
|---|---|---|
| CA-22 | L'admin envoie `play_sound` avec un `sound_id` d'un jingle en base et une liste `targets` non vide de usernames | Chaque buzzer ciblé connecté reçoit `{ "type": "play_sound_url", "sound_id": "<id>", "url": "<URL absolue>" }` (CA-37), une fois même si son username est répété ; rien n'est envoyé à l'admin ni aux autres buzzers |
| CA-23 | L'admin envoie `play_sound` avec `targets: []` ou `targets` absent | Tous les buzzers connectés reçoivent `play_sound_url` |
| CA-24 | Un `username` dans `targets` ne correspond à aucun buzzer connecté (inconnu, déconnecté, ou celui de l'admin) | Ignoré, sans réponse à l'admin — log `WARN SOUND_TARGET_NOT_CONNECTED` (`sound_id`, `username`), une fois par username ; les autres cibles reçoivent le message |
| CA-25 | Le `sound_id` est un UUID bien formé qui ne correspond à aucune ligne en base | L'admin émetteur seul reçoit `{ "type": "error", "code": "SOUND_NOT_FOUND", "message": "The requested sound was not found." }` ; rien n'est diffusé. Jugé **en base seulement** : une ligne dont le fichier manque sur le disque est diffusée quand même, le buzzer reçoit `404` à son `GET` (CA-40) |
| CA-26 | `play_sound` envoyé par un client au rôle `buzzer` | Ignoré, sans réponse — log `WARN WEBSOCKET_MESSAGE_IGNORED` (`reason: not_permitted_for_role`), comme tout message réservé à l'admin (US-018 CA-15) |
| CA-27 | `play_sound` envoyé par un client non authentifié | Comme tout premier message qui n'est pas un `auth` valide (US-009 CA-10 et CA-11) : la connexion est fermée avec le code `4001`, rien n'est diffusé (aligné sur US-009, comme US-018 CA-16, décision #197) |
| CA-28 | Champs invalides, dans cet ordre (type d'abord, décisions #10 et #197) : `sound_id` présent mais pas une chaîne (`null` compris) ; puis `targets` présent mais pas un tableau de chaînes ; puis `sound_id` absent, vide, ou qui n'est pas un UUID (forme jugée comme `UuidFormatValidator`) ; puis `SOUND_NOT_FOUND` (CA-25) | L'admin émetteur seul reçoit `error` `INVALID_MESSAGE`, message `"Missing or invalid field: sound_id."` ou `"Missing or invalid field: targets."` selon le premier refus ; rien n'est diffusé |
| CA-29 | Le buzzer ciblé reçoit `play_sound_url` | Le buzzer télécharge le fichier par `GET` sur l'`url` reçue, avec son jeton `Bearer` (décision #193, CA-38), puis le joue — lecture côté firmware, hors périmètre du hub |
| CA-30 | Une diffusion acceptée (CA-22, CA-23) | Au moins un buzzer visé connecté : log `INFO SOUND_PLAYED` (`sound_id`, `targets_requested`, `targets_reached`). Aucun : log `INFO SOUND_NO_TARGETS` (`sound_id`), y compris pour un `targets` dont aucun username n'est connecté (après les `WARN` de CA-24) ; sans erreur ni réponse à l'admin. Un envoi qui lève sur une socket : log `WARN SOUND_SEND_FAILED` (`sound_id`, `username`, `error`), sans propagation ; les autres buzzers reçoivent le message |

### Sécurité et transversalité

Voir [Annexe — Critères de sécurité transversaux](../shared/SECURITE-TRANSVERSALE.md)

| # | Critère | Résultat attendu |
|---|---|---|
| CA-31 | Bearer token sur les routes `/api/v1/sounds` (voir annexe CA-Bearer) | Token absent/invalide/expiré → `401 UNAUTHORIZED` |
| CA-32 | Rôle administrateur sur les routes `/api/v1/sounds` (voir annexe CA-Forbidden) | Rôle `buzzer` → `403 FORBIDDEN` |
| CA-33 | Rate limiting (voir annexe CA-RateLimit) : compteur commun, `429` avant tout autre contrôle | Dépassement → `429 RATE_LIMIT_EXCEEDED` avec header `Retry-After: 60` |
| CA-34 | Méthode HTTP non supportée (voir annexe CA-MethodNotAllowed, décisions #92 et #93) | `405 METHOD_NOT_ALLOWED` : `Allow: GET, POST` sur `/api/v1/sounds`, `Allow: GET, DELETE` sur `/api/v1/sounds/:id` ; `/api/v1/sounds/` est un `:id` vide, jugé comme mal formé |
| CA-35 | Erreur serveur (voir annexe CA-InternalError) | `500 INTERNAL_SERVER_ERROR` sans détails techniques |
| CA-36 | Tests unitaires et d'intégration | Couverture de tests ≥ 90% |

### Service du fichier d'un jingle — `GET /uploads/sounds/:filename` (décision #201)

Calqué sur US-016 CA-31 à 40 (décision #199). La route sert en lecture les fichiers écrits par l'upload (CA-2), à tout client qui présente un jeton valide : le buzzer qui reçoit `play_sound_url` et l'admin.

| # | Critère | Résultat attendu |
|---|---|---|
| CA-37 | URL de `play_sound_url` | Base suivie de `/uploads/sounds/<sound_uuid>.wav`. Base = `SERVER_BASE_URL` si elle est définie et non vide, écrite telle quelle ; sinon `https://<première IPv4 non interne>:<PORT>`, repli `https://localhost:<PORT>` (décision #286, [US-024](US-024-https-serving.md) CA-13) : même base que `question_media` (US-016 CA-50, CA-51), lue une fois au démarrage du hub (décision #200). Les réponses REST portent l'`url` relative (CA-1, CA-11, CA-15) |
| CA-38 | Un client au jeton `buzzer` valide demande un jingle qui existe sur le disque (`GET /uploads/sounds/<sound_uuid>.wav`, `Authorization: Bearer <token>`) | `200 OK` — le corps est le fichier tel qu'il est stocké, `Content-Type: audio/wav`, `Content-Length` égal à sa taille en octets |
| CA-39 | Même cas avec un jeton `admin` valide | Même réponse que CA-38 : la route accepte les deux rôles |
| CA-40 | `:filename` suit le motif, mais aucun fichier de ce nom n'est sur le disque (jamais uploadé, supprimé par CA-18, retiré à la main) | `404 NOT_FOUND` |
| CA-41 | Jeton absent, invalide ou expiré (annexe CA-Bearer) | `401 UNAUTHORIZED`, aucun fichier lu |
| CA-42 | Jeton valide dont le rôle ne se lit ni `admin` ni `buzzer` (valide mais indécodable, comme sur les autres routes protégées) | `403 FORBIDDEN`, aucun fichier lu |
| CA-43 | Dépassement du compteur commun (annexe CA-RateLimit) | `429 RATE_LIMIT_EXCEEDED` avec `Retry-After: 60`, avant tout autre contrôle ; chaque requête de cette route compte dans le compteur commun |
| CA-44 | `:filename` ne suit pas le motif `<uuid>.wav` (forme d'UUID jugée comme `UuidFormatValidator`, décision #1) : `..`, un nom encodé, une autre extension, un nom de média de question (`<uuid>-audio.wav`), un nom qui n'est pas un UUID | `404 NOT_FOUND`, après le `401` et le `403` ; aucun accès au disque hors de `uploads/sounds/`. Une URL qui n'atteint pas la route (`/uploads/sounds/` sans nom, un segment de plus) est une route inconnue : `404` sans jeton exigé (décision #35) |
| CA-45 | Une méthode autre que `GET` (`POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`) sur `/uploads/sounds/:filename` | `404 NOT_FOUND`, pas `405` : le catalogue des `405` ne couvre que les URL de `/api/v1/` (comme US-016 CA-40) |

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-017 — Gestion des jingles et sons personnalisés](diagrams/US-017-jingles-management.png)

> Le diagramme date du CDC d'origine (formats et middleware d'upload d'avant les décisions #194 et #198) : il n'est pas réaligné sur la décision #201. Le texte fait foi.

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-017 — Gestion des jingles et sons personnalisés](diagrams/US-017-jingles-management-sequence.png)

> Même réserve : le texte fait foi (décision #201).

---

## 🧪 Cas de tests — requêtes cURL

> **Variables** à définir avant d'exécuter les commandes :
> ```bash
> BASE_URL=https://localhost:3000
> TOKEN=<votre_token_JWT_admin>   # Obtenu via POST /api/v1/token (US-003)
> BUZZER_TOKEN=<token_JWT_buzzer> # Obtenu via POST /api/v1/token avec un compte quiz_buzzer_XX
> SOUND_ID=<uuid_jingle_créé>     # UUID retourné après un POST /api/v1/sounds réussi
> ```

### Upload d'un jingle — `POST /api/v1/sounds`

**CA-1** — Upload valide → `201 Created`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/sounds" \
  -H "Authorization: Bearer $TOKEN" \
  -F "name=Générique intro" \
  -F "file=@/chemin/vers/jingle.wav;type=audio/wav"
```

**CA-5** — Champ `file` absent → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/sounds" \
  -H "Authorization: Bearer $TOKEN" \
  -F "name=Générique intro"
```

**CA-6** — Champ `name` absent → `400 VALIDATION_ERROR`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/sounds" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@/chemin/vers/jingle.wav;type=audio/wav"
```

**CA-7** — Fichier qui n'est pas un WAV → `400 INVALID_MEDIA_TYPE`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/sounds" \
  -H "Authorization: Bearer $TOKEN" \
  -F "name=Test MIME invalide" \
  -F "file=@/chemin/vers/jingle.mp3;type=audio/mpeg"
```

**CA-8** — Fichier > 10 Mo → `413 FILE_TOO_LARGE`

```bash
dd if=/dev/zero bs=1M count=11 > /tmp/big_audio.wav
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/sounds" \
  -H "Authorization: Bearer $TOKEN" \
  -F "name=Fichier trop lourd" \
  -F "file=@/tmp/big_audio.wav;type=audio/wav"
```

**CA-9** — Nom déjà existant → `409 SOUND_ALREADY_EXISTS`

```bash
# Exécuter après un premier upload réussi avec le même nom
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/sounds" \
  -H "Authorization: Bearer $TOKEN" \
  -F "name=GÉNÉRIQUE INTRO" \
  -F "file=@/chemin/vers/autre_jingle.wav;type=audio/wav"
# Attendu : 201 (É n'est pas ASCII) ; avec "name=générique intro" → 409
```

**CA-10** — `Content-Type` JSON → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/sounds" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Générique intro"}'
```

### Lecture de la liste — `GET /api/v1/sounds`

**CA-11** — Liste paginée → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/sounds" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-13** — Pagination invalide → `400 INVALID_PAGINATION`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/sounds?page=0&limit=200" \
  -H "Authorization: Bearer $TOKEN"
```

### Lecture d'un jingle — `GET /api/v1/sounds/:id`

**CA-15** — Récupérer un jingle par ID → `200 OK`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/sounds/$SOUND_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-16** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/sounds/018e4f5a-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN"
```

### Suppression d'un jingle — `DELETE /api/v1/sounds/:id`

**CA-18** — Suppression réussie → `204 No Content`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/sounds/$SOUND_ID" \
  -H "Authorization: Bearer $TOKEN"
```

**CA-19** — ID inexistant → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/sounds/018e4f5a-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN"
```

### Service du fichier — `GET /uploads/sounds/:filename`

**CA-38** — Jingle servi à un buzzer → `200 OK`, `Content-Type: audio/wav`

```bash
curl -s -o /tmp/jingle.wav -D - "$BASE_URL/uploads/sounds/$SOUND_ID.wav" \
  -H "Authorization: Bearer $BUZZER_TOKEN"
```

**CA-41** — Sans jeton → `401 UNAUTHORIZED`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" "$BASE_URL/uploads/sounds/$SOUND_ID.wav"
```

**CA-44** — Nom hors motif → `404 NOT_FOUND`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" "$BASE_URL/uploads/sounds/$SOUND_ID.mp3" \
  -H "Authorization: Bearer $BUZZER_TOKEN"
```

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Schéma de la table

```sql
CREATE TABLE IF NOT EXISTS T_SOUND_SND
(
    SND_ID         TEXT PRIMARY KEY,
    SND_NAME       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    SND_FILENAME   TEXT NOT NULL UNIQUE,
    SND_CREATED_AT TEXT NOT NULL
);
```

La table est créée par le dépôt des jingles au démarrage, en `CREATE TABLE IF NOT EXISTS`, comme les autres tables du hub (pas de migrations). `COLLATE NOCASE` de SQLite ne replie que la casse ASCII (CA-9).

### Stockage des fichiers

```
uploads/
  sounds/
    <sound_uuid>.wav   # ex. : 018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a.wav
```

Le répertoire `uploads/sounds/` est relatif au répertoire de travail du hub, comme `uploads/questions/` (décision #198), et créé au démarrage s'il n'existe pas.

### Format accepté (décisions #194, #198 et #201)

| MIME annoncé | Octets magiques | Extension stockée |
|---|---|---|
| `audio/wav` | `RIFF`, quatre octets de taille, puis `WAVE` (12 octets de tête) | `.wav` |

Un fichier est accepté quand le type annoncé par sa partie multipart **et** ses octets sont ceux d'un WAV. Le type annoncé est comparé à `audio/wav` après sa mise en minuscules par le parseur multipart (`@fastify/busboy`, sous `@fastify/multipart`) : `AUDIO/WAV` est accepté ; `audio/x-wav` et `audio/wave`, que certains navigateurs annoncent, ou `audio/mpeg`, sont refusés (décision #202, choix d'Olivier du 2026-12-09, comme US-016). Ni l'extension du nom envoyé ni la seule déclaration ne comptent. Le hub ne vérifie ni la fréquence, ni le débit, ni la durée.

### Lecture du multipart (décisions #198 et #201)

Comme US-016, avec `@fastify/multipart` :
- l'ordre des parties est libre : `name` peut suivre `file` ;
- un seul champ `file` : un second fichier répond `400 VALIDATION_ERROR` pendant la lecture du corps ; un `name` répété répond `400 VALIDATION_ERROR` ; un champ inconnu est ignoré ;
- un champ `file` qui n'est pas un fichier (partie sans nom de fichier) vaut « absent » ; un champ `name` envoyé comme fichier vaut « absent » ;
- le fichier est lu en mémoire (10 Mo au plus) ; au-delà, `413 FILE_TOO_LARGE` et rien n'est écrit.

### Ordre des contrôles (décision #201)

- `POST` : `429`, `401`, `403`, `415`, lecture du corps (`413`, second fichier), `400 VALIDATION_ERROR` (`name` répété ou invalide, puis `name` absent, puis `file` absent), `400 INVALID_MEDIA_TYPE`, `409 SOUND_ALREADY_EXISTS`. Aucun fichier n'est écrit sur le disque avant le contrôle du `409`.
- `GET /:id` et `DELETE /:id` : corps ignoré (décision #82), `429`, `401`, `403`, `400 INVALID_UUID`, `404 NOT_FOUND`.
- `GET /uploads/sounds/:filename` : `429`, `401`, `403`, `404` (nom hors motif), `404` (fichier absent), `200`.

### Taille maximale

| Limite | Valeur |
|---|---|
| Taille maximale par fichier | 10 Mo (ouvert face à la mémoire du buzzer, § 4 de `JALON-images-et-sons.md`) |

### Format JSON — Réponse `POST` (création)

```json
{
  "id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
  "name": "Générique intro",
  "filename": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a.wav",
  "url": "/uploads/sounds/018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a.wav",
  "created_at": "2026-03-27T10:00:00.000Z"
}
```

### Format JSON — Réponse `GET` liste paginée

```json
{
  "data": [
    {
      "id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
      "name": "Générique intro",
      "filename": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a.wav",
      "url": "/uploads/sounds/018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a.wav",
      "created_at": "2026-03-27T10:00:00.000Z"
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 1,
  "total_pages": 1
}
```

### Service du fichier (décision #201)

Calqué sur le service des médias des questions (US-016, décisions #199 et #200) :
- **Enregistrement** : avec l'authentification et le compteur commun du `429`, hors de `/api/v1/` : le catalogue des `405` ne la connaît pas (CA-45).
- **Rôles** : tout jeton valide, `admin` ou `buzzer` (CA-38 à CA-42).
- **Réponse** : `Content-Type: audio/wav` et `Content-Length` sont le contrat ; ni `Range` ni cache exigés. Le fichier est lu en entier en mémoire, comme pour les médias des questions (#200).
- **Répertoire** : `uploads/sounds/` seulement.

### Format des messages WebSocket

**`play_sound` (Admin → Serveur)** — accepté dans tous les états, avec ou sans partie active :

```json
{
  "type": "play_sound",
  "sound_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
  "targets": ["quiz_buzzer_01", "quiz_buzzer_03"]
}
```

| Champ | Type | Valeurs |
|---|---|---|
| `sound_id` | `string` | UUID d'un jingle en base (obligatoire) |
| `targets` | `string[]` | Usernames de buzzers ; absent ou `[]` : tous les buzzers connectés |

**`play_sound_url` (Serveur → buzzer(s) visé(s))** :

```json
{
  "type": "play_sound_url",
  "sound_id": "018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a",
  "url": "https://192.168.1.10:3000/uploads/sounds/018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a.wav"
}
```

> L'URL est **absolue** (schéma + hôte + port) pour que l'ESP32 fasse un `GET` autonome avec son jeton (CA-37, CA-38). Aucun accusé n'est envoyé à l'admin. Rien n'est rejoué à un buzzer qui se connecte après l'envoi.

**`error` (Serveur → admin émetteur seul)** :

| Cas | `code` | `message` |
|---|---|---|
| `sound_id` d'un autre type, absent, vide ou non UUID (CA-28) | `INVALID_MESSAGE` | `Missing or invalid field: sound_id.` |
| `targets` qui n'est pas un tableau de chaînes (CA-28) | `INVALID_MESSAGE` | `Missing or invalid field: targets.` |
| Aucun jingle de cet `id` en base (CA-25) | `SOUND_NOT_FOUND` | `The requested sound was not found.` |

### Résolution de l'URL absolue

`SERVER_BASE_URL` est **facultative** ([tableau des variables](../shared/CONVENTIONS-TECHNIQUES.md#-variables-denvironnement)) : même base que `question_media` (US-016 CA-50, CA-51), lue une fois au démarrage (décision #200). Définie et non vide, elle est écrite telle quelle devant `/uploads/sounds/<sound_uuid>.wav` ; absente ou vide, la base vaut `https://<première IPv4 non interne>:<PORT>`, repli `https://localhost:<PORT>`.

```
SERVER_BASE_URL=https://192.168.1.10:3000
```

---

## 📡 Endpoints

| Méthode | URL | Description | Auth | Code succès |
|---|---|---|---|---|
| `POST` | `/api/v1/sounds` | Uploader un jingle | Bearer (admin) | `201 Created` |
| `GET` | `/api/v1/sounds` | Lister les jingles (paginé) | Bearer (admin) | `200 OK` |
| `GET` | `/api/v1/sounds/:id` | Récupérer un jingle | Bearer (admin) | `200 OK` |
| `DELETE` | `/api/v1/sounds/:id` | Supprimer un jingle | Bearer (admin) | `204 No Content` |
| `GET` | `/uploads/sounds/:filename` | Lire le fichier d'un jingle (décision #201) | Bearer (admin ou buzzer) | `200 OK` |

### Headers `Allow` par ressource

| URL | Méthodes autorisées |
|---|---|
| `/api/v1/sounds` | `GET, POST` |
| `/api/v1/sounds/:id` | `GET, DELETE` |

`/uploads/sounds/:filename` n'a pas de header `Allow` : hors de `/api/v1/`, une autre méthode que `GET` répond `404` (CA-45).

### Message WebSocket

| Message | Émetteur | Destinataires | Réponse |
|---|---|---|---|
| `play_sound` | admin | — | `play_sound_url` aux buzzers visés connectés ; rien à l'admin en cas de succès, `error` à l'admin émetteur seul en cas de refus |

---

## 🔐 Authentification et autorisation

Voir l'[Annexe — Authentification et autorisation](../shared/AUTHENTIFICATION.md) pour le mécanisme JWT, la structure du payload et l'architecture middleware.

Le middleware d'authentification admin d'[US-003](US-003-authentication-token.md) protège les quatre routes de `/api/v1/sounds`. `GET /uploads/sounds/:filename` exige le même jeton `Authorization: Bearer`, mais accepte les rôles `admin` **et** `buzzer`, comme `GET /uploads/questions/:filename` (décisions #193, #199 et #201).

---

## 📝 Logging structuré

| Événement | Niveau | Champs notables |
|---|---|---|
| `SOUND_UPLOADED` | `INFO` | `sound_id`, `name`, `filename`, `size_bytes` |
| `SOUND_DELETED` | `INFO` | `sound_id`, `name`, `filename` — émis aussi quand la suppression physique a échoué : la ligne est bien supprimée |
| `SOUND_DELETE_FILE_ERROR` | `WARN` | `sound_id`, `filename`, `error` — le fichier physique n'a pas pu être supprimé (absent ou autre erreur) ; la suppression continue (CA-21). Émis aussi pour le fichier d'un envoi dont l'insertion est refusée après l'écriture, jamais stocké : le `sound_id` n'est celui d'aucun jingle, et le refus part quand même — `409` pour le perdant de deux envois simultanés du même nom (décision #205), `500` pour toute autre insertion refusée (décision #209) (« Réalisation de la tranche 6 » point 3) |
| `SOUND_PLAYED` | `INFO` | `sound_id`, `targets_requested` (nombre de usernames distincts demandés, 0 pour tous les buzzers), `targets_reached` (envois réussis, 0 possible si toutes les sockets lèvent) — au moins un buzzer visé connecté (CA-30) |
| `SOUND_NO_TARGETS` | `INFO` | `sound_id` — aucun buzzer visé connecté, diffusion à tous ou ciblée (CA-30) |
| `SOUND_TARGET_NOT_CONNECTED` | `WARN` | `sound_id`, `username` — username ciblé qui n'est pas un buzzer connecté, une fois par username (CA-24) |
| `SOUND_SEND_FAILED` | `WARN` | `sound_id`, `username`, `error` — l'envoi sur une socket a levé, sans propagation (CA-30) |

Chaque événement est un objet pino à la clé `event`, comme les autres événements du hub.

---

## 🚨 Catalogue des erreurs

### Codes standards
Voir le [Catalogue centralisé des codes d'erreur](error-codes.md#1️⃣-codes-derreur-standards-transversaux)

### Codes spécifiques à cette US

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `SOUND_ALREADY_EXISTS` | `409` | `"A sound with this name already exists."` | Doublon de nom normalisé (casse ASCII ignorée) ; nouveau code |
| `INVALID_MEDIA_TYPE` | `400` | `"File MIME type is not allowed for the declared media type."` | Fichier qui n'est pas un WAV (type annoncé ou octets) — repris tel quel d'US-016 |
| `FILE_TOO_LARGE` | `413` | `"File size exceeds the 10MB limit."` | Fichier dépassant 10 Mo — repris d'US-016 |
| `NOT_FOUND` | `404` | `"The requested sound was not found."` | Jingle inconnu (`GET /:id`, `DELETE /:id`) ; corps de route inconnue pour `/uploads/sounds/...` (CA-40, CA-44) |

### Codes WebSocket de `play_sound`

Envoyés dans un message `error` (`{ type, code, message }`) à l'admin émetteur seul, sans code HTTP :

| Code erreur | Message | Contexte |
|---|---|---|
| `INVALID_MESSAGE` | `"Missing or invalid field: sound_id."` / `"Missing or invalid field: targets."` | CA-28 |
| `SOUND_NOT_FOUND` | `"The requested sound was not found."` | Aucun jingle de cet `id` en base (CA-25) ; nouveau code, WebSocket seulement |

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| CRUD partiel jingles : POST, GET liste, GET par ID, DELETE | Modification d'un jingle (PUT/PATCH) — YAGNI |
| Validation nom (normalisation, unicité insensible à la casse ASCII) | Interface Angular |
| Validation du format (WAV : type annoncé et octets) et de la taille (réutilisation US-016) | Transcodage / normalisation audio ; autres formats (décision #194) |
| Stockage sur le serveur, URL relative dans les réponses REST | Streaming audio direct via WebSocket |
| Service du fichier `GET /uploads/sounds/:filename` aux rôles `admin` et `buzzer` | Confirmation de lecture côté buzzer ; `stop_sound` |
| Diffusion WebSocket `play_sound` vers buzzers ciblés ou tous, dans tous les états | Persistance de l'historique des diffusions ; rejeu à la reconnexion ; jingles dans `game_state_sync` (`DEBTS.md`) |
| URL absolue par `SERVER_BASE_URL` ou son défaut | Prévenir les buzzers d'un jingle supprimé après diffusion |
| Pagination de la liste (défaut : page=1, limit=20, max 100) | `GET` restreint aux jingles diffusés (`DEBTS.md`) |
| Logging structuré des opérations REST et WebSocket | Déploiement / CI-CD |
| Tests unitaires et d'intégration (couverture ≥ 90%) | |

---

## 🔍 Points de vigilance

### Unicité insensible à la casse du nom

La contrainte `UNIQUE COLLATE NOCASE` sur `SND_NAME` interdit `"Générique"` et `"générique"`, mais pas `"générique"` et `"GÉNÉRIQUE"` : SQLite ne replie que la casse ASCII. La vérification applicative préalable à l'insertion retourne un `409 SOUND_ALREADY_EXISTS` explicite plutôt qu'une erreur SQLite brute, avant toute écriture du fichier.

### Suppression physique tolérante aux incohérences

Si le fichier physique ne peut pas être supprimé (absent, ou autre erreur), la ligne est supprimée quand même et un log `WARN SOUND_DELETE_FILE_ERROR` est émis (CA-21). Cette tolérance évite qu'un jingle devienne indélébile. Un fichier resté sur le disque reste servi par `GET /uploads/sounds/:filename` tant qu'il y est.

Le même log est émis quand le fichier d'un envoi dont l'insertion est refusée après l'écriture ne peut pas être supprimé : ce jingle n'a jamais été stocké, le refus part quand même (`409 SOUND_ALREADY_EXISTS` pour le perdant de deux envois simultanés du même nom, décision #205 ; `500` standard pour toute autre insertion refusée, décision #209), et le fichier reste seul sur le disque, servi par `GET /uploads/sounds/:filename` sous un UUID qu'aucune réponse n'a publié (« Réalisation de la tranche 6 » point 3).

### Résolution des targets par username

Les `targets` du message `play_sound` sont des **usernames** de buzzers (ex. `"quiz_buzzer_01"`), cohérents avec le champ `username` du registre de connexions défini en US-009, comme pour `trigger_system_sound` (US-018 CA-14, décision #197).

### `SOUND_NOT_FOUND` jugé en base seulement

Le hub ne vérifie pas que le fichier est sur le disque avant de diffuser (choix d'Olivier, comme `MEDIA_NOT_FOUND`, décision #199 point 9) : un fichier absent donne au buzzer un `404` au `GET`. Un `DELETE` après la diffusion ne prévient pas les buzzers.

### Réutilisation (DRY) — consigne pour le temps CODE

La lecture du multipart passe par `@fastify/multipart` (décision #198), comme US-016. Le format WAV (type annoncé et octets magiques) et la lecture du multipart, aujourd'hui dans `questions/`, sont à extraire vers `common/` plutôt que dupliqués ; ce n'est pas une obligation observable. Le stockage réutilise `DiskMediaStorage` (`infrastructure/`) : une seconde instance pour `uploads/sounds/`, créée au démarrage.

### Couches (décision #201)

Le nouveau dossier `src/sounds/` est nommé dans les couches de `.dependency-cruiser.cjs` (couche des fonctionnalités) : décision de conception consignée par #201. `ws-route` lit les jingles par un port injecté par la composition (`index.ts`), sans importer le dépôt SQLite.

### Réalisation de la tranche 6 (décision #202)

Livrée par `feat(sounds): upload, list and delete the jingles` : CA-1 à 21 et 31 à 35. Aucun trou ne touche la partie jouée (routes de l'admin seul). Constats reportés d'office, au plus simple ou au plus près d'US-016, à challenger :

1. Le `name` compte de 1 à 100 **points de code** Unicode après normalisation (CA-3, CA-4), comme les noms de thèmes (US-004) : `"🎵"` compte pour un caractère.
2. Messages de `VALIDATION_ERROR`, sur le modèle d'US-016 : `"Sound name must be 1 to 100 characters."` (nom invalide, ou donné deux fois), `"Sound name is required."` (absent, ou envoyé comme fichier), `"Sound file is required."` (absent, ou sans nom de fichier), `"Only one file can be uploaded."` (second fichier, repris d'US-016).
3. Le fichier est écrit avant la ligne : un fichier qui ne peut pas être écrit après le contrôle du `409` répond le `500` standard, et aucun jingle n'est stocké (comme US-016). Deux envois simultanés du même `name` (casse ASCII ignorée, CA-9) passent tous deux le contrôle du `409` avant l'écriture : le premier inséré est stocké (`201`), le second répond `409 SOUND_ALREADY_EXISTS` au moment de l'insertion et son fichier est supprimé du disque ; si cette suppression échoue, le `409` part quand même et l'échec est journalisé `SOUND_DELETE_FILE_ERROR` (comme CA-21), le fichier restant seul sur le disque (décision #205). Une autre insertion refusée après l'écriture (panne de la base ; un id déjà en base, impossible avec des UUIDv7, ferait écraser puis supprimer le fichier du jingle stocké : réserve de la décision #209, « Écartées ») répond le `500` standard sans détail (CA-35), sans `SOUND_UPLOADED`, et son fichier est supprimé du disque avant que l'erreur remonte ; si cette suppression échoue, le `500` part quand même et l'échec est journalisé `SOUND_DELETE_FILE_ERROR` (comme CA-21), le fichier restant seul sur le disque (décision #209).
4. Casse du type annoncé : le parseur multipart le met en minuscules avant que le hub le lise ; `AUDIO/WAV` est accepté, comme pour les médias des questions. Le § « Format accepté » et CA-7 sont alignés sur ce comportement, choix d'Olivier du 2026-12-09 (accepter).
5. Le corps et le `Content-Type` de `GET /api/v1/sounds` sont ignorés, comme ceux de `GET /:id` et `DELETE /:id` (décision #82).
6. Une panne de la base ou un fichier illisible répond le `500` standard du hub, sans détail (CA-35).
7. `GET /api/v1/sounds/` (id vide) répond `400 INVALID_UUID` ; `POST /api/v1/sounds/` répond `405` avec `Allow: GET, DELETE` (CA-34).

### Réalisation de la tranche 7 (décision #203)

Livrée par `feat(websocket): play a jingle on the buzzers` : CA-22 à 30 et 37 à 45. US-017 est livrée en entier (#202, #203). Aucun trou ne touche la partie jouée : `play_sound`, ses refus, ses journaux et la route du fichier sont codés à la lettre. Constats reportés d'office, sur des entrées qu'aucun client n'envoie ou au plus près d'US-016, à challenger :

1. Un `sound_id` en majuscules a la forme d'un UUID (jugée comme `UuidFormatValidator`, insensible à la casse) ; il est cherché tel quel en base, où les `id` sont en minuscules : `SOUND_NOT_FOUND` pour la version en majuscules d'un jingle existant, comme `GET /api/v1/sounds/:id` répond `404`.
2. `GET /uploads/sounds/<UUID EN MAJUSCULES>.wav` suit le motif : le fichier est cherché sous ce nom, `404` sur un disque sensible à la casse (Linux), servi sur un disque qui ne l'est pas (Windows, macOS), comme `uploads/questions/` (#200). Une extension en majuscules (`.WAV`) ne suit pas le motif : `404`.
3. Une `SERVER_BASE_URL` qui finit par `/` donne `//uploads/sounds/...` dans `play_sound_url`, comme `question_media` (#199, #200).
4. Ce qu'une socket lève sans être une `Error` est journalisé en texte dans le champ `error` de `SOUND_SEND_FAILED`, comme `SYSTEM_SOUND_SEND_FAILED`.
