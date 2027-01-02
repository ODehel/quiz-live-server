# 🔐 Annexe — Critères de sécurité transversaux

## Contexte

Cette annexe centralise les **critères d'acceptation (CA) de sécurité transversaux** qui s'appliquent à **toutes les routes protégées** du projet **Quiz Buzzer**. Plutôt que de répéter ces critères dans chaque US avec des numéros de CA différents, ce document sert de référence unique.

> **Principe DRY** — Cette annexe élimine la duplication. Chaque US avec des routes protégées doit la référencer.

---

## ✅ Critères de sécurité transversaux

### Protection par Bearer token (401 UNAUTHORIZED)

| Critère | Résultat attendu |
|---|---|
| **Toutes les routes protégées** doivent exiger un Bearer token dans le header `Authorization` | Token absent/invalide/expiré → `401 UNAUTHORIZED` |
| **Token absent** (header `Authorization` manquant) | `401 UNAUTHORIZED` avec message générique |
| **Token invalide** (signature invalide, format incorrect) | `401 UNAUTHORIZED` avec message générique |
| **Token expiré** (timestamp `exp` dépassé) | `401 UNAUTHORIZED` avec message générique |
| Format du header requis | `Authorization: Bearer <token_jwt>` |
| **Format du header incorrect** (préfixe autre que `Bearer ` exact : jeton nu, `bearer`, `BEARER`, `Basic`, `Bearer` sans jeton, deux espaces après `Bearer`) | `401 UNAUTHORIZED` avec message générique |

Le préfixe est `Bearer` exact (casse stricte : `B` majuscule, le reste en minuscules), suivi d'un seul espace, puis du token, qui ne commence pas par un espace et n'est pas vide. Tout autre format est un token absent : `401 UNAUTHORIZED`. Constat reporté d'office (décision #228) : aucun client du hub n'envoie un autre format ; la casse stricte et le traitement des espaces sont un choix d'Olivier, que le CDC antérieur ne tranchait pas.

**Format de la réponse `401 UNAUTHORIZED` :**

```json
{
  "error": "UNAUTHORIZED",
  "message": "Missing or invalid authorization token."
}
```

---

### Contrôle d'accès par rôle (403 FORBIDDEN)

| Critère | Résultat attendu |
|---|---|
| **Routes réservées aux administrateurs** | Rôle `buzzer` → `403 FORBIDDEN` |
| **Exception : `GET /uploads/questions/:filename`** ([US-016](../specs/US-016-media-upload-questions.md) CA-31 à CA-35, décision #199) et **`GET /uploads/sounds/:filename`** ([US-017](../specs/US-017-jingles-management.md) CA-38 à CA-42, décision #201) | Rôles `admin` et `buzzer` acceptés ; `401` sans jeton valide ; `403` seulement pour un jeton valide dont le rôle ne se lit pas |
| Seuls les utilisateurs avec le rôle `admin` peuvent accéder aux routes protégées en écriture (POST, PUT, PATCH, DELETE) | Rôle insuffisant → `403 FORBIDDEN` avec message générique |

**Format de la réponse `403 FORBIDDEN` :**

```json
{
  "error": "FORBIDDEN",
  "message": "Insufficient permissions for this operation."
}
```

---

### Rate limiting (429 RATE_LIMIT_EXCEEDED)

| Critère | Résultat attendu |
|---|---|
| **Limite globale** : max **100 requêtes par minute par adresse IP** | Dépassement → `429 RATE_LIMIT_EXCEEDED` |
| **Header de réessai** : `Retry-After: 60` (secondes avant la prochaine tentative) | Obligatoire dans la réponse 429 |
| **La valeur est constante** : toujours `60`, quelle que soit la position de la requête dans la fenêtre (décision #36) | Jamais le temps restant de la fenêtre : un `429` obtenu 3 secondes après le premier répond encore `Retry-After: 60`, pas `57` |
| La limite s'applique à **toutes les routes** (authentifiées ou non), **route inconnue comprise** (décision #96) | Même `/api/v1/token` est limité ; une URL qui ne correspond à aucune ressource l'est aussi : au-delà de la limite elle répond `429`, jamais `404` |
| **Un seul compteur commun** par adresse IP pour toute l'API (décision #96) | Les requêtes vers les jetons, les thèmes, les questions, une URL inconnue ou une méthode non supportée se comptent ensemble : un client ne dépasse pas la limite en les répartissant |
| **Toute requête compte**, quelle que soit sa réponse : `200`, `400`, `401`, `403`, `404`, `405` (décision #96) | Y compris la requête qui est refusée ; une requête compte une seule fois |
| **Le `429` passe avant tout** : authentification (`401`), rôle (`403`), `405`, `404`, jugement du corps (décision #96) | Une requête au-delà de la limite répond `429` quelle que soit sa nature (token absent, rôle insuffisant, méthode non supportée, URL inconnue) |
| Le comptage se fait **par adresse IP source**, celle de la connexion au hub (décision #97) | `X-Forwarded-For` et les en-têtes de proxy sont **ignorés** (`trustProxy` désactivé) : un client ne change pas d'adresse comptée en les falsifiant. Le hub n'est pas prévu derrière un proxy ou un load-balancer (`VISION.md`, réseau local uniquement) ; derrière un proxy, toutes les requêtes seraient vues sous l'adresse du proxy |
| La fenêtre d'une minute est **fixe**, ouverte à la première requête comptée de l'adresse (décision #97) | Le compteur de l'adresse repart de zéro une minute après cette première requête, pas à la minute de l'horloge ; elle n'est pas glissante, et un client peut donc envoyer jusqu'à deux fois la limite autour d'un changement de fenêtre (écart assumé) |
| Une requête **refusée** en `429` compte mais **ne prolonge pas** la fenêtre (décision #97) | Le client retrouve l'accès une minute après le début de la fenêtre, quel que soit le nombre de refus : `Retry-After: 60` est toujours suffisant |

**La santé (décision #160)** : `GET /api/v1/health` (US-020, publique) est **hors du compteur commun** : elle n'y compte pas et n'est jamais refusée en `429`. Une méthode autre que `GET` sur la même URL répond `405` par le gestionnaire de route inconnue de l'API : elle **compte** dans le compteur, et le `429` passe avant elle. `/health`, ancienne URL, n'existe plus : `404`, compté.

**L'application Angular (décision #327)** : quand le hub la sert ([US-025](../specs/US-025-application-serving.md)), ses fichiers sont publics et **hors du compteur commun**. Ses adresses (`/pilot/play`) sont publiques aussi, mais **comptent**, comme toute URL inconnue.

**Le service des fichiers médias (décisions #199 et #201)** : `GET /uploads/questions/:filename` ([US-016](../specs/US-016-media-upload-questions.md) CA-31 à CA-40) et `GET /uploads/sounds/:filename` ([US-017](../specs/US-017-jingles-management.md) CA-43) sont **dans** le compteur commun, bien qu'hors de `/api/v1/` : il y compte, et le `429` passe avant son `401`, son `403` et son `404`.

**Non décidé** (décision #96, `DEBTS.md`) : `/ws` (US-009, qui fixe sa propre limite de 15 tentatives par minute par défaut, réglable par `MAX_WS_CONNECTIONS_PER_MINUTE`, CA-26) est-il dans ou hors du compteur commun. Tant que ce n'est pas décidé, aucun texte ne dit que cette route y compte ou non. La fenêtre et l'adresse comptée sont décidées (décision #97).

Le plafond de 100 est la valeur par défaut de la variable `MAX_REQUESTS_PER_MINUTE` ([tableau des variables d'environnement](CONVENTIONS-TECHNIQUES.md#-variables-denvironnement), décision #39), absente. Définie, elle doit être un entier de 1 à 2147483647 écrit en chiffres seulement ; sinon le hub refuse de démarrer, sans jamais retomber sur 100 ([US-003](../specs/US-003-authentication-token.md), CA-21, décision #94).

**Format de la réponse `429 RATE_LIMIT_EXCEEDED` :**

```json
{
  "status": 429,
  "error": "RATE_LIMIT_EXCEEDED",
  "message": "Too many requests. Please retry in 60 seconds."
}
```

**Headers de la réponse :**

```
HTTP/1.1 429 Too Many Requests
Retry-After: 60
Content-Type: application/json
```

---

### Méthodes HTTP non supportées (405 METHOD_NOT_ALLOWED)

| Critère | Résultat attendu |
|---|---|
| **Méthode HTTP non supportée** sur une ressource | `405 METHOD_NOT_ALLOWED` |
| **Header `Allow`** doit lister les méthodes supportées pour cette ressource | Exemple : `Allow: GET, POST` |
| Les routes supportent une combinaison de : `GET`, `POST`, `PUT`, `PATCH`, `DELETE` | Autres méthodes (`HEAD`, `OPTIONS`, etc.) → `405` |
| **`HEAD` n'est jamais supporté**, même sur une route `GET` (décision #32) | `HEAD` → `405` ; le header `Allow` ne liste jamais `HEAD` ni `OPTIONS` |

**Priorité sur une route protégée** (décision #31) — l'authentification et le rôle sont jugés **avant** la méthode. Un `405` ne se rend qu'à un appelant qui aurait eu accès à la ressource :

| Cas (route protégée, méthode non supportée) | Résultat attendu |
|---|---|
| Token absent, invalide ou expiré | `401 UNAUTHORIZED` (jamais `405` : un anonyme n'apprend pas quelles méthodes existent) |
| Token valide, rôle `buzzer`, méthode d'écriture (`POST`, `PUT`, `PATCH`, `DELETE`) | `403 FORBIDDEN` |
| Token valide, rôle `admin` | `405 METHOD_NOT_ALLOWED` avec header `Allow` |
| Token valide, rôle `buzzer`, méthode qui n'est pas une méthode d'écriture (`GET`, `HEAD`, `OPTIONS`, etc.) | `405 METHOD_NOT_ALLOWED` avec header `Allow` |

Une route **publique** (`/api/v1/token`, US-003 CA-16 ; `/api/v1/health`, US-020 CA-8) n'a ni `401` ni `403` : elle répond `405` directement.

**Hors du catalogue des `405`** (décisions #199 et #201) : le catalogue ne connaît que les URL de `/api/v1/`. `GET /uploads/questions/:filename` (US-016 CA-40) et `GET /uploads/sounds/:filename` (US-017 CA-45) n'y sont pas : une autre méthode (`POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`) y répond `404 NOT_FOUND` de route inconnue, sans `Allow` ni jeton exigé ; laissé tel quel (constat reporté). Le rate limiting (`429`) s'applique à toutes les routes, y compris sur une méthode non supportée.

**Catalogue des jingles** (décision #201, [US-017](../specs/US-017-jingles-management.md) CA-34) : `/api/v1/sounds` (`Allow: GET, POST`) et `/api/v1/sounds/:id` (`Allow: GET, DELETE`) entrent au catalogue avec la tranche 6 de `JALON-images-et-sons.md` ; `/api/v1/sounds/` est un `:id` vide (décision #93).

**Le corps n'est jamais jugé sur une méthode non supportée** (décision #92, qui étend la décision #90 à toutes les routes protégées) — l'ordre des contrôles d'une méthode non supportée est : authentification (`401`), rôle (`403`), puis `405` avec `Allow` (le `429` passe avant ces trois contrôles, décision #96). Le corps de la requête (JSON invalide, vide, `Content-Type` non conforme ou `charset` autre qu'`utf-8`, ou valide sans effet) n'est jamais jugé : il ne produit ni `400` ni `415`, et ne change ni le `401`, ni le `403`, ni le `405`. Un `400 INVALID_JSON` ou un `415` ne se rend que sur une méthode supportée par la ressource.

**`HEAD` et `OPTIONS` sur `/api/v1/token`** (décision #93) — la route publique suit la même règle que toute méthode autre que `POST` (US-003 CA-16, décision #90) : `HEAD` et `OPTIONS`, avec ou sans corps (JSON invalide, vide ou valide), répondent `405 METHOD_NOT_ALLOWED` avec `Allow: POST`, jamais le `400` natif de Fastify.

**URL à segment vide** (décision #93) — sur une ressource à identifiant (`/api/v1/themes/`, `/api/v1/questions/`, et toute route `/:id` future), un segment vide est un `:id` vide, traité comme un `:id` mal formé : méthode supportée par la route `/:id` → `400 INVALID_UUID` ; méthode non supportée → `401`, `403` ou `405` avec le header `Allow` de la route `/:id`, dans l'ordre de la décision #92. Ce n'est pas la collection : `/api/v1/themes/` et `/api/v1/themes` sont deux URL différentes.

**Format de la réponse `405 METHOD_NOT_ALLOWED` :**

```json
{
  "status": 405,
  "error": "METHOD_NOT_ALLOWED",
  "message": "HTTP method PATCH is not allowed on this resource."
}
```

Corps standard à trois champs, comme toute autre erreur de l'API (décision #33). Le message est dynamique : `<METHOD>` est la méthode de la requête (ici `PATCH`), écrite telle que reçue.

**Headers de la réponse :**

```
HTTP/1.1 405 Method Not Allowed
Allow: GET, POST
Content-Type: application/json
```

---

### Route inconnue (404 NOT_FOUND)

| Critère | Résultat attendu |
|---|---|
| **Une URL qui ne correspond à aucune ressource de l'API**, quelle que soit la méthode | `404 NOT_FOUND`, corps standard à trois champs (décision #35) |
| Aucun token n'est exigé : token absent, invalide, expiré, de rôle `buzzer` ou `admin` | Même `404` (il passe avant l'authentification et le contrôle de rôle) |
| **Au-delà de la limite de débit** (annexe « Rate limiting », décision #96) | `429 RATE_LIMIT_EXCEEDED` au lieu du `404` : le `429` passe avant le `404`. La requête compte dans le compteur commun, comme toute autre |
| Le message ne reprend ni la méthode ni l'URL de la requête | Message fixe, `<resource>` vaut `resource` |

**Format de la réponse `404 NOT_FOUND` d'une route inconnue :**

```json
{
  "status": 404,
  "error": "NOT_FOUND",
  "message": "The requested resource was not found."
}
```

**Exception (décision #327)** : quand le hub sert l'application, un `GET` inconnu hors de `/api`, `/uploads` et `/ws`, sans extension, répond la page de l'application en `200` ([US-025](../specs/US-025-application-serving.md) CA-4 et CA-5).

Sur `GET /uploads/questions/:filename` (US-016 CA-37, CA-38, décision #199), un nom hors du motif `<uuid>-(image|audio).(jpg|wav)` ou un fichier absent répond `404 NOT_FOUND` **après** le `401` et le `403` ; de même sur `GET /uploads/sounds/:filename` (US-017 CA-40, CA-44, décision #201) pour un nom hors du motif `<uuid>.wav` : la route existe, c'est son nom qui est jugé. Une URL qui n'atteint pas la route (sans nom, segment de plus) reste une route inconnue, `404` sans jeton.

Une ressource qui existe mais dont l'identifiant est inconnu (`GET /api/v1/themes/<uuid>`) garde son message propre (« The requested theme was not found. »). Le `405` ne s'applique qu'à une ressource qui existe (#31 à #33).

---

### Erreurs serveur (500 INTERNAL_SERVER_ERROR)

| Critère | Résultat attendu |
|---|---|
| **Erreur inattendue** (exception non capturée, crash serveur, etc.) | `500 INTERNAL_SERVER_ERROR` |
| **Aucun détail technique** ne doit être exposé dans la réponse API | Pas de stack trace, pas de message SQL, pas de chemins internes |
| Les détails techniques doivent être consignés **uniquement dans les logs serveur** | Format JSON structuré avec correlation ID |
| La réponse doit être générique et reproductible | Facilite le déploiement sans révéler l'infrastructure |

**Format de la réponse `500 INTERNAL_SERVER_ERROR` :**

```json
{
  "status": 500,
  "error": "INTERNAL_SERVER_ERROR",
  "message": "An unexpected error occurred. Please try again later."
}
```

Corps standard à trois champs, comme toute autre erreur de l'API (décision #34). Le champ `correlation_id` (US-022 CA-19) s'y ajoute quand US-022 est livrée ; tant qu'elle ne l'est pas, le corps n'a que ces trois champs et ce n'est pas un écart.

**Logging structuré côté serveur (exemple) :**

```json
{
  "timestamp": "2026-03-25T14:30:00.000Z",
  "level": "ERROR",
  "event": "UNHANDLED_EXCEPTION",
  "error": "TypeError: Cannot read property 'name' of null",
  "stack": "at Object.getTheme (/app/src/routes/themes.js:42:15)",
  "path": "/api/v1/themes/invalid-uuid",
  "method": "GET",
  "ip": "192.168.1.100",
  "correlationId": "req-2026-03-25-abc123def"
}
```

---

### Content-Type obligatoire (415 FST_ERR_CTP_INVALID_MEDIA_TYPE)

| Critère | Résultat attendu |
|---|---|
| **Routes avec body** (POST, PUT, PATCH) exigent `Content-Type: application/json` | Autre type → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| Un `Content-Type` **absent** ou **présent mais vide** est un type non conforme (décision #82) | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`, que le body soit vide ou non |
| Le type est lu **sans tenir compte de la casse** : `Application/JSON` est `application/json` (décision #89) | Conforme |
| `application/json; charset=utf-8` est conforme ; `charset=UTF-8` aussi (nom et valeur sans tenir compte de la casse) (décision #89) | Conforme |
| Un `charset` **autre qu'`utf-8`** (`iso-8859-1`, `utf-16`…) est un type non conforme, le hub décodant toujours en `utf-8` (décision #89) | `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| Un **paramètre inconnu** (`; foo=bar`) est ignoré (décision #89) | Conforme |
| Les routes **sans body** (GET, DELETE) ignorent le `Content-Type` | Quelle que soit sa valeur, aucune validation n'est effectuée |
| Le serveur ne doit pas interpréter d'autres formats (XML, form-encoded, etc.) sur les routes qui attendent JSON | Rejeter avec `415` |
| **Exception : les routes d'upload** (`POST /api/v1/questions/:id/media`, US-016, décision #198 ; `POST /api/v1/sounds`, US-017 CA-10, décision #201) exigent `multipart/form-data` avec un `boundary` (type lu sans tenir compte de la casse) ; JSON, texte, formulaire, `multipart/mixed` ou un type absent → même `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` natif, après le `401` et le `403` | Le `charset` n'est pas jugé sur ces routes |

**Format de la réponse `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` :** corps natif de Fastify, non personnalisé (décision #11), identique sur toutes les routes JSON.

```json
{
  "code": "FST_ERR_CTP_INVALID_MEDIA_TYPE",
  "error": "Unsupported Media Type",
  "message": "Unsupported Media Type",
  "statusCode": 415
}
```

---

## 🧪 Cas de tests transversaux

### Prérequis pour tous les tests

```bash
BASE_URL=https://localhost:3000
TOKEN=<votre_token_JWT_admin>          # Obtenu via POST /api/v1/token (US-003)
TOKEN_BUZZER=<token_JWT_buzzer>        # Token avec rôle buzzer
TOKEN_INVALID="invalid.token.here"
```

---

### CA-Bearer — Token absent → `401 UNAUTHORIZED`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/themes"
# Attendu : 401 UNAUTHORIZED
```

---

### CA-Bearer — Format du header incorrect → `401 UNAUTHORIZED`

```bash
for AUTH in "$TOKEN" "bearer $TOKEN" "BEARER $TOKEN" "Basic $TOKEN" "Bearer" "Bearer  $TOKEN"; do
  curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/themes" -H "Authorization: $AUTH"
done
# Attendu : 401 UNAUTHORIZED à chaque fois (seul « Bearer <token> » est lu)
```

---

### CA-Bearer — Token invalide → `401 UNAUTHORIZED`

```bash
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN_INVALID"
# Attendu : 401 UNAUTHORIZED
```

---

### CA-Bearer — Token expiré → `401 UNAUTHORIZED`

```bash
# Créer un token expiré (ajuster JWT_EXPIRATION à -3600 avant de générer)
EXPIRED_TOKEN=$(node -e "const jwt = require('jsonwebtoken'); \
  const payload = { sub: '018e4f5a', role: 'admin', iat: Math.floor(Date.now()/1000)-7200, exp: Math.floor(Date.now()/1000)-3600 }; \
  console.log(jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS256' }));")

curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $EXPIRED_TOKEN"
# Attendu : 401 UNAUTHORIZED
```

---

### CA-Forbidden — Rôle insuffisant → `403 FORBIDDEN`

```bash
# Utiliser TOKEN_BUZZER (rôle 'buzzer') sur une route réservée aux admins
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN_BUZZER" \
  -H "Content-Type: application/json" \
  -d '{"name": "Science fiction"}'
# Attendu : 403 FORBIDDEN
```

---

### CA-RateLimit — Dépassement → `429 RATE_LIMIT_EXCEEDED`

```bash
# Effectuer 101 requêtes rapidement
for i in $(seq 1 101); do
  HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X GET "$BASE_URL/api/v1/themes" \
    -H "Authorization: Bearer $TOKEN")

  if [ "$HTTP_CODE" = "429" ]; then
    echo "Request $i: $HTTP_CODE (rate limited)"
    # Vérifier que le header Retry-After est présent
    curl -s -i -X GET "$BASE_URL/api/v1/themes" \
      -H "Authorization: Bearer $TOKEN" | grep -i "Retry-After"
    break
  fi
done
# Attendu : 101ème requête → 429 avec header Retry-After: 60
```

```bash
# CA-RateLimit — compteur commun et URL inconnue (décision #96), avec MAX_REQUESTS_PER_MINUTE=3
# Les trois premières requêtes d'une même adresse, de nature différente, comptent ensemble :
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$BASE_URL/api/v1/token" \
  -H "Content-Type: application/json" -d '{"username": "admin", "password": "<mot de passe>"}'   # 200
curl -s -o /dev/null -w "%{http_code}\n" "$BASE_URL/api/v1/themes"                               # 401 : compte aussi
curl -s -o /dev/null -w "%{http_code}\n" "$BASE_URL/nope"                                        # 404 : compte aussi
# 4ème requête, vers n'importe quelle route (ici une URL inconnue) :
curl -s -i "$BASE_URL/nope" | grep -i -e "^HTTP" -e "Retry-After"
# Attendu : 429 (pas 404) avec Retry-After: 60 ; même réponse pour la 4ème requête vers /api/v1/themes
# (429, pas 401) : le 429 passe avant tout
```

```bash
# CA-RateLimit — la valeur est constante (décision #36) : un 429 obtenu quelques secondes
# plus tard, dans la même fenêtre, répond encore Retry-After: 60 (jamais 57, 54...)
sleep 3
curl -s -i -X GET "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN" | grep -i "Retry-After"
# Attendu : Retry-After: 60
```

---

### CA-MethodNotAllowed — Méthode non supportée → `405 METHOD_NOT_ALLOWED`

```bash
# Exemple : PATCH sur une route qui ne supporte que GET/POST
curl -s -v -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN"
# Attendu : 405 METHOD_NOT_ALLOWED avec header "Allow: GET, POST"
```

```bash
# CA-MethodNotAllowed — sans token : le 401 passe avant le 405 (décision #31)
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/themes"
# Attendu : 401 UNAUTHORIZED (pas de header Allow)

# CA-MethodNotAllowed — token buzzer, méthode d'écriture : le 403 passe avant le 405
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
# Attendu : 403 FORBIDDEN (pas de header Allow)

# CA-MethodNotAllowed — token buzzer, méthode qui n'est pas une méthode d'écriture
curl -s -v -w "\n→ HTTP %{http_code}\n" -X OPTIONS "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
# Attendu : 405 METHOD_NOT_ALLOWED avec header "Allow: GET, POST"

# CA-MethodNotAllowed — HEAD n'est jamais supporté, même sur une route GET (décision #32)
curl -s -I -w "→ HTTP %{http_code}\n" "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN"
# Attendu : 405 METHOD_NOT_ALLOWED avec header "Allow: GET, POST" (sans HEAD)
```

```bash
# CA-MethodNotAllowed — corps JSON invalide : le corps n'est jamais jugé (décision #92)
curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/themes" \
  -H "Content-Type: application/json" -d '{bad'
# Attendu : 401 UNAUTHORIZED (sans token, pas de header Allow ; jamais 400)

curl -s -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN_BUZZER" -H "Content-Type: application/json" -d '{bad'
# Attendu : 403 FORBIDDEN (token buzzer, méthode d'écriture ; jamais 400)

curl -s -v -w "\n→ HTTP %{http_code}\n" -X PATCH "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{bad'
# Attendu : 405 METHOD_NOT_ALLOWED avec header "Allow: GET, POST" (jamais 400)

curl -s -v -w "\n→ HTTP %{http_code}\n" -X OPTIONS "$BASE_URL/api/v1/questions" \
  -H "Authorization: Bearer $TOKEN_BUZZER" -H "Content-Type: application/json" -d ''
# Attendu : 405 METHOD_NOT_ALLOWED avec header "Allow: GET, POST" (corps JSON vide, jamais 400)
```

---

### CA-UnknownRoute — Route inconnue → `404 NOT_FOUND`

```bash
# Sans token : le 404 ne demande pas d'authentification (décision #35)
curl -s -w "\n→ HTTP %{http_code}\n" -X GET "$BASE_URL/api/v1/does-not-exist"
# Attendu : 404 NOT_FOUND, message "The requested resource was not found." (pas de 401)

# Avec un token buzzer, méthode d'écriture : le 404 passe avant le 403
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/does-not-exist" \
  -H "Authorization: Bearer $TOKEN_BUZZER"
# Attendu : 404 NOT_FOUND (pas de 403)
```

---

### CA-InternalError — Erreur serveur → `500 INTERNAL_SERVER_ERROR`

```bash
# Cette action doit provoquer une erreur non gérée (test injecté manuellement)
# Exemple : envoyer un UUID valide mais causant une erreur en base

# Vérifier que la réponse ne contient pas de stack trace :
curl -s -X GET "$BASE_URL/api/v1/themes/00000000-0000-0000-0000-000000000000" \
  -H "Authorization: Bearer $TOKEN" | jq .
# Attendu : 500 sans détails techniques
# Logs serveur : doivent contenir la stack trace complète
```

---

### CA-ContentType — Content-Type incorrect ou absent → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`

```bash
# POST avec Content-Type: text/plain
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: text/plain" \
  -d '{"name": "Musique"}'
# Attendu : 415 FST_ERR_CTP_INVALID_MEDIA_TYPE

# POST sans en-tête Content-Type (même avec un body ; sans body, même réponse)
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/themes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type:" \
  -d '{"name": "Musique"}'
# Attendu : 415 FST_ERR_CTP_INVALID_MEDIA_TYPE (en-tête absent ou vide : même réponse, décision #82)

# DELETE avec n'importe quel Content-Type (ignoré sur GET/DELETE)
curl -s -w "\n→ HTTP %{http_code}\n" -X DELETE "$BASE_URL/api/v1/themes/some-id" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: text/xml"
# Attendu : 204 (ignoré sur GET/DELETE, pas de validation du Content-Type)
```

---

## 📋 Intégration dans les US

Chaque US contenant des routes protégées doit :

1. **Référencer cette annexe** dans sa section "Sécurité et transversalité" :
   ```markdown
   ### Sécurité et transversalité

   Voir [Annexe — Critères de sécurité transversaux](SECURITE-TRANSVERSALE.md)

   Cette US ajoute les critères spécifiques suivants :
   ```

2. **Spécifier les numéros de CA locaux** qui correspondent à ces critères :
   ```markdown
   | # | Critère | Résultat attendu |
   |---|---|---|
   | CA-XX | Voir CA-Bearer dans l'annexe transversale | `401 UNAUTHORIZED` |
   | CA-XX | Voir CA-Forbidden dans l'annexe transversale | `403 FORBIDDEN` |
   | CA-XX | Voir CA-RateLimit dans l'annexe transversale | `429 RATE_LIMIT_EXCEEDED` |
   | CA-XX | Voir CA-MethodNotAllowed dans l'annexe transversale | `405 METHOD_NOT_ALLOWED` |
   | CA-XX | Voir CA-InternalError dans l'annexe transversale | `500 INTERNAL_SERVER_ERROR` |
   ```

3. **Conserver les cas de test spécifiques** à l'US (CA-1, CA-2, etc.) dans la section "Cas de tests — requêtes cURL".

4. **Réutiliser les cas de tests transversaux** en y ajoutant le contexte de l'US (remplacer les ressources et les variables).

---

## 🔒 Principes généraux de sécurité

### Timing attacks

- Les erreurs d'authentification (401) doivent avoir des temps de réponse identiques, que le token soit invalide ou absent.
- Les validations d'existence (ex. : ID inexistant) doivent effectuer des opérations factices pour éviter les timing attacks.

### Logging de sécurité

- **Succès** : logger l'authentification, l'autorisation, l'accès aux ressources (niveau `INFO`).
- **Échechs** : logger les tentatives échouées, les accès refusés, les rate limits (niveau `WARN`).
- **Erreurs** : logger les exceptions non gérées avec la stack trace (niveau `ERROR`).
- Format JSON structuré avec horodatage, IP source, et correlation ID pour le debugging.

### Traçabilité (Correlation ID)

- Chaque requête reçoit un **correlation ID unique** (UUIDv7).
- Ce correlation ID est inclus dans les logs, les réponses d'erreur 5xx, et les headers de réponse.
- Facilite le debugging côté client et serveur.

---

## 📚 Références

- [RFC 7235 — Authentication & Authorization in HTTP](https://tools.ietf.org/html/rfc7235)
- [RFC 7231 — HTTP Semantics & Content](https://tools.ietf.org/html/rfc7231#section-6.5.5) (codes HTTP)
- [OWASP Top 10 — 2021](https://owasp.org/Top10/)
- [JWT Best Practices — RFC 8725](https://tools.ietf.org/html/rfc8725)
- [Rate Limiting Headers — Draft RateLimit Header Fields for HTTP](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/)

---

**Dernière mise à jour** : 2026-03-25
**Statut** : Transversal à toutes les US avec routes protégées
