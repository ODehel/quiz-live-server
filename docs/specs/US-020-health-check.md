![Page de couverture — US-020](diagrams/covers/US-020-cover.png)

# US-020 — Health check

> **Livré** (`feat(health): report the server health without a token`, décision #160). CA-1 à CA-8 sont dans le code ; CA-9 est tenu par la CI. Voir « Constats reportés » en bas de page. **Aucun CA n'est ajouté, retiré ni renuméroté.**

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant qu'** administrateur ou système de monitoring,
> **je veux** interroger un endpoint public pour vérifier que le serveur est en vie,
> **afin de** détecter rapidement une indisponibilité sans avoir besoin d'un token d'authentification.

---

## ✅ Critères d'acceptance

> 🧪 **Exigence de couverture** — Voir [Conventions techniques — Couverture des tests](../shared/CONVENTIONS-TECHNIQUES.md#-exigence-de-couverture-des-tests). Chaque CA doit être couvert par au moins un test automatisé. Couverture globale ≥ 90 %.

### Health check — `GET /api/v1/health`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Appel `GET /api/v1/health` sans token | `200 OK` avec le corps JSON décrit ci-dessous |
| CA-2 | La réponse contient `status: "ok"` | Valeur fixe |
| CA-3 | La réponse contient `uptime_seconds` | Valeur numérique issue de `process.uptime()`, arrondie à l'entier le plus proche |
| CA-4 | La réponse contient `version` | Chaîne lue depuis le champ `version` de `package.json` au démarrage du serveur |
| CA-5 | La réponse contient `timestamp` | Horodatage ISO 8601 UTC de la réponse, avec millisecondes |
| CA-6 | Un body éventuel dans la requête est ignoré silencieusement | Aucune erreur |
| CA-7 | Le `Content-Type` de la requête est ignoré | Aucune validation, quelle que soit sa valeur |
| CA-8 | Méthode HTTP autre que `GET` sur `/api/v1/health` | `405 METHOD_NOT_ALLOWED` avec header `Allow: GET` |
| CA-9 | Tests unitaires et d'intégration | Couverture ≥ 90% |

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-020 — Health check](diagrams/US-020-health-check.png)

```mermaid
flowchart TD
    A([GET /api/v1/health]) --> B{Méthode = GET ?}
    B -- Non --> C[405 METHOD_NOT_ALLOWED\nAllow: GET]
    B -- Oui --> D[Lire process.uptime\nLire version package.json\nGénérer timestamp]
    D --> E[200 OK\n{ status, uptime_seconds, version, timestamp }]
```

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-020 — Health check](diagrams/US-020-health-check-sequence.png)

```mermaid
sequenceDiagram
    participant CLT as Client (Angular / Monitoring)
    participant SRV as Serveur Node.js

    CLT->>SRV: GET /api/v1/health
    SRV-->>CLT: 200 OK { status, uptime_seconds, version, timestamp }
```

---

## 🧪 Cas de tests — requêtes cURL

```bash
BASE_URL="https://192.168.1.10:3000"

# CA-1 à CA-5 — Appel nominal sans token
curl -s -w "\n→ HTTP %{http_code}\n" "$BASE_URL/api/v1/health"
# Attendu : 200 OK
# {
#   "status": "ok",
#   "uptime_seconds": 42,
#   "version": "1.0.0",
#   "timestamp": "2026-03-27T14:00:00.000Z"
# }

# CA-8 — Méthode non autorisée
curl -s -w "\n→ HTTP %{http_code}\n" -X POST "$BASE_URL/api/v1/health"
# Attendu : 405 METHOD_NOT_ALLOWED — header Allow: GET

# CA-6 — Body ignoré
curl -s -w "\n→ HTTP %{http_code}\n" "$BASE_URL/api/v1/health" \
  -H "Content-Type: application/json" \
  -d '{"foo": "bar"}'
# Attendu : 200 OK (body ignoré silencieusement)
```

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Lecture de la version au démarrage

La version est lue depuis `package.json` **une seule fois au démarrage du serveur** et gardée en mémoire. Elle n'est pas relue à chaque requête (performance + KISS).

Le fichier est cherché **depuis l'emplacement du module** (`src/index.ts` lit `../package.json`), jamais depuis le répertoire courant : le hub lancé depuis un autre dossier que la racine du dépôt répond la version de `package.json`, pas `"unknown"`. La lecture est faite à la composition (`index.ts`), puis la chaîne est passée à la route : l'exemple `readFileSync('./package.json')` d'une ancienne structure n'est plus la consigne.

Un `package.json` absent, illisible ou malformé, ou dont le champ `version` n'est pas une chaîne, donne `"unknown"` et un `WARN` dans les logs (`Unable to read the version from <chemin>: the health check reports "unknown".`) ; le serveur ne plante pas.

### Format de la réponse

```json
{
  "status": "ok",
  "uptime_seconds": 42,
  "version": "1.0.0",
  "timestamp": "2026-03-27T14:00:00.000Z"
}
```

### Versioning API

Voir [Conventions techniques — Versioning API](../shared/CONVENTIONS-TECHNIQUES.md#-versioning-api).

### Structure des fichiers

```
src/
  routes/
    health-route.ts                          ← GET /api/v1/health et son gestionnaire d'erreur
    health-route-configuration.interface.ts  ← horloge, uptime, version
    health-route.test.ts                     ← le 500 (plugin seul)
    health-routes-server.test.ts             ← CA-1 à 8 sur le serveur assemblé
  common/
    uptime.interface.ts                      ← abstraction de process.uptime()
  infrastructure/
    process-uptime.ts                        ← (+ test)
    read-package-version.ts                  ← (+ test) lecture de la version et repli
  index.ts                                   ← compose l'uptime et la version
  index.test.ts                              ← le hub réel, lancé d'un autre dossier
```

---

## 📡 Endpoint

| Méthode | URL | Description | Auth | Code succès |
|---|---|---|---|---|
| `GET` | `/api/v1/health` | Vérifier la disponibilité du serveur | Aucune | `200 OK` |

### Header `Allow`

| URL | Méthodes autorisées |
|---|---|
| `/api/v1/health` | `GET` |

---

## 🚨 Catalogue des erreurs

### Codes standards

| Code erreur | Code HTTP | Message | Contexte |
|---|---|---|---|
| `METHOD_NOT_ALLOWED` | `405` | `"HTTP method <METHOD> is not allowed on this resource."` | Méthode HTTP autre que `GET` (message dynamique, décision #33) |
| `INTERNAL_SERVER_ERROR` | `500` | `"An unexpected error occurred. Please try again later."` | Erreur serveur inattendue |

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Endpoint public `GET /api/v1/health` | Vérification de la connexion SQLite (YAGNI) |
| Réponse `status`, `uptime_seconds`, `version`, `timestamp` | Vérification de l'espace disque (YAGNI) |
| Aucune authentification requise | Métriques détaillées (YAGNI) |
| Tests unitaires et d'intégration (couverture ≥ 90%) | Déploiement / CI-CD |

---

## 🔍 Points de vigilance

### Absence de vérification des dépendances (shallow check)

Ce health check est délibérément **superficiel** : il confirme uniquement que le processus Node.js répond. Il ne vérifie pas que SQLite est accessible ni que le système de fichiers est opérationnel. Un `200 OK` signifie que le serveur est en vie, pas qu'il est entièrement fonctionnel. Ce choix est intentionnel (KISS / YAGNI) — un deep check ferait dépendre la disponibilité du health check de celle de ses dépendances, ce qui peut créer de faux négatifs.

### Version lue depuis `package.json`

La version est lue au démarrage et mise en cache. Si `package.json` est absent ou malformé au démarrage, le serveur doit logger un `WARN` et utiliser `"unknown"` comme valeur de repli — il ne doit pas planter.

### Sécurité des erreurs 500

En cas d'erreur inattendue dans ce handler (improbable mais défensif), la réponse n'expose aucun détail technique : `{ "status": 500, "error": "INTERNAL_SERVER_ERROR", "message": "An unexpected error occurred. Please try again later." }` (décision #34), et l'erreur est journalisée au niveau `error`. **Livré sur choix d'Olivier (2026-12-02), au-delà de CA-1 à CA-8 : ce point de vigilance n'a pas de CA** (décision #160). Le plugin de la route porte son propre gestionnaire d'erreur ; il ne touche aucune autre route.

---

## 📌 Constats reportés (décision #160)

> Constats reportés d'office : l'endpoint est lu par un monitoring, hors partie jouée ; ni le maître du jeu ni un buzzer ne l'appellent. Le code fait ce qui est écrit ici. **Aucun CA n'est ajouté, retiré ni renuméroté.**

- **Compteur commun de requêtes (#96).** `GET /api/v1/health` est enregistré avant le plugin du compteur : il **ne compte pas** et n'est **jamais refusé en `429`**, même quand l'adresse a dépassé la limite. Le `405` d'une méthode autre que `GET` passe en revanche par le gestionnaire de route inconnue du plugin `api` : il **compte** dans le compteur commun, et le `429` passe avant lui.
- **`/health` n'existe plus.** La route est déplacée vers `/api/v1/health` : `GET /health` et `POST /health` répondent le `404 NOT_FOUND` standard, compté dans le compteur commun. `HEAD /health` suit la même règle.
- **URL de la ressource.** Elle est jugée comme Fastify la juge : la chaîne de requête est ignorée (`GET /api/v1/health?foo=bar` : `200`) ; une barre finale (`/api/v1/health/`) ou une autre casse (`/api/v1/Health`) ne désigne pas la ressource : `404 NOT_FOUND` standard pour `GET` comme pour `POST`, sans `Allow`.
- **Arrondi à mi-chemin.** `uptime_seconds` est `Math.round(process.uptime())` : une demi-seconde exacte arrondit au supérieur (`0.5` donne `1`, `41.5` donne `42`).
- **`package.json` valide sans `version` de type chaîne** (`{}`, tableau, `version` numérique ou `null`) : même repli que le fichier absent ou malformé, `"unknown"` et le `WARN`. Le CDC ne parle que d'un fichier absent ou malformé.
- **Le `WARN` du repli** part par une instance `pino()` du hub, distincte du logger de Fastify (comme le rapporteur WebSocket) ; son texte est celui donné plus haut.
- **`HEAD`** : `405`, `Allow: GET`, sans corps (décision #32).

---

## 📅 Historique des révisions

| Version | Date | Description |
|---|---|---|
| 1.0 | 2026-03-27 | Version initiale |
| 1.1 | 2026-12-02 | Livré (décision #160) : constats reportés, structure de fichiers réalignée sur le code, lecture de la version depuis le module, `500` standard |
