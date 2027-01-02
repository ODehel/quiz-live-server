# US-021 — Refresh du token JWT (WebSocket)

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** buzzer ou application Angular connecté en WebSocket,
> **je veux** être averti avant l'expiration de mon token et pouvoir le renouveler sans couper la connexion,
> **afin de** maintenir une session WebSocket active pendant toute la durée d'une partie sans interruption.

---

## ✅ Critères d'acceptance

> **Jalon « partie réelle fiable » ([JALON-partie-reelle-fiable.md](JALON-partie-reelle-fiable.md), décisions #163 et #165).** Aucun CA n'est supprimé ni renuméroté.
> - **Hors tranches** : CA-22, critère de couverture, est retiré (décisions #54 et #320) ; les timers injectables restent tenus par les ports `Scheduler` et `Clock`.
> - **Livrés** : CA-1 à CA-12, CA-14 à CA-21 (CA-18 : voir ci-dessous). CA-1 à CA-4, CA-10 à CA-12, CA-14, CA-15, CA-19 et CA-21 (pour `auth_refresh`) sont livrés par les tranches 8 et 9 ; CA-5 à CA-9 par la tranche 10 (décision #173) ; CA-13 par la décision #313 ; CA-16 et CA-17 par la décision #287.

### Avertissement d'expiration — `token_expiring_soon`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | À l'`auth_success`, le serveur programme un timer à `exp - now - 300s` | Si le délai calculé est ≤ 0 (token déjà proche de l'expiration), le message est envoyé immédiatement |
| CA-2 | À l'échéance du timer, le serveur envoie `token_expiring_soon` au client concerné | Format : `{ "type": "token_expiring_soon", "expires_in": 300 }` |
| CA-3 | Le message `token_expiring_soon` est envoyé uniquement au client dont le token expire — pas de broadcast | Envoi ciblé sur la connexion WebSocket concernée |
| CA-4 | Si le client se déconnecte avant l'échéance du timer `token_expiring_soon`, le timer est annulé | Pas d'envoi sur une connexion fermée |

### Expiration sans refresh — `token_expired`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-5 | À l'`auth_success`, le serveur programme un second timer à `exp - now` | Timer d'expiration absolue, indépendant du timer `token_expiring_soon` |
| CA-6 | À l'échéance du timer d'expiration, le serveur envoie `token_expired` au client | Format : `{ "type": "token_expired" }` |
| CA-7 | Immédiatement après l'envoi de `token_expired`, le serveur ferme la connexion WebSocket | Code de fermeture `4002` avec raison `"Token expired."` |
| CA-8 | La fermeture déclenche le nettoyage du registre des connexions défini en US-009 | Le slot libéré (buzzer ou admin) est immédiatement disponible pour une nouvelle connexion |
| CA-9 | Si le client se déconnecte avant l'échéance du timer d'expiration, le timer est annulé | Pas de tentative d'envoi ou de fermeture sur une connexion déjà fermée |

### Ré-authentification sur connexion existante — `auth_refresh`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-10 | Le client envoie `{ "type": "auth_refresh", "token": "<nouveau_JWT>" }` sur la connexion existante | Le serveur valide le token sans couper la connexion |
| CA-11 | Le token est valide, non expiré, et le `sub` correspond à la session courante | Le serveur annule les deux timers existants, programme deux nouveaux timers basés sur le nouvel `exp`, met à jour le registre des connexions, et répond `auth_success` |
| CA-12 | Le `sub` du nouveau token ne correspond pas au `sub` de la session courante | Le serveur envoie `error` avec code `TOKEN_MISMATCH` et ferme la connexion avec code `4001` |
| CA-13 | Le `role` du nouveau token ne correspond pas au `role` de la session courante | Le serveur envoie `error` avec code `TOKEN_MISMATCH` et ferme la connexion avec code `4001` |
| CA-14 | Le nouveau token est déjà expiré au moment de `auth_refresh` | Le serveur envoie `error` avec code `TOKEN_EXPIRED` et ferme la connexion avec code `4002` |
| CA-15 | Le nouveau token a une signature invalide | Le serveur envoie `error` avec code `TOKEN_INVALID` et ferme la connexion avec code `4001` |
| CA-16 | Le message `auth_refresh` ne contient pas le champ `token` | Le serveur envoie `error` avec code `INVALID_MESSAGE` — la connexion reste ouverte |
| CA-17 | Le message `auth_refresh` contient un `token` qui n'est pas une chaîne JSON valide | Le serveur envoie `error` avec code `INVALID_MESSAGE` — la connexion reste ouverte |
| CA-18 | `auth_refresh` reçu d'un client non authentifié (décision #321) | Hors première trame (session pas encore enregistrée) : ignoré silencieusement, log `WARN`. **En première trame** : c'est une première trame qui n'est pas `auth`, la connexion est fermée en `4001` « Invalid token. » (US-009 CA-10 et CA-11 l'emportent) |
| CA-19 | Les timers heartbeat (US-015) ne sont pas réinitialisés lors d'un `auth_refresh` réussi | Les timers heartbeat sont indépendants des timers JWT |

### Sécurité et transversalité

| # | Critère | Résultat attendu |
|---|---|---|
| CA-20 | Tout message WebSocket avec un JSON invalide est ignoré silencieusement | Log `WARN`, connexion maintenue |
| CA-21 | Erreur serveur inattendue lors du traitement de `auth_refresh` | Log `ERROR INTERNAL_ERROR`, connexion fermée avec code `1011` |
| CA-23 | Un `auth_refresh` est lu sur une connexion que le remplacement par une nouvelle (même `sub` pour un buzzer, second admin) vient de fermer en `4004` (US-009 CA-13, CA-17), avant que son client ait lu la fermeture | Ignoré : ni `auth_success`, ni journal, ni timer relancé ; les timers et l'entrée du registre de la nouvelle connexion ne sont pas touchés (décision #260) |
| CA-24 | Un `auth_refresh` est lu sur une connexion pendant que la nouvelle du même `sub` s'authentifie encore (pas encore enregistrée) | Traité comme tout `auth_refresh` (CA-10, CA-11) : `auth_success`, `WEBSOCKET_TOKEN_REFRESHED`, timers relancés ; la fermeture `4004` qui suit annule ces timers (décision #260) |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-22 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). La partie « timers injectables » reste tenue par les ports `Scheduler` et `Clock`. Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-22.

### Précisions du jalon « partie réelle fiable » (décisions #163 et #165)

> - **Jeton court (CA-1)** : pour `JWT_EXPIRATION <= 300`, `token_expiring_soon` part aussitôt après chaque `auth_success`, initial ou après un refresh : le client se rafraîchit alors en boucle. Un refresh n'est utile que si `JWT_EXPIRATION > 300`. La variable n'est pas autrement validée (décision #42). `expires_in` vaut `300` même s'il reste moins.
> - **Livré (tranche 8, décision #171) : `token_expiring_soon` (CA-1 à CA-4, CA-19)** : un seul rappel à `exp - now - 300 s`, planifié par le `Scheduler` et relu à l'échéance (plus de 300 s restantes : il est planifié de nouveau), annulé à toute fermeture, `4004` comprise ; aucun envoi sur une connexion qui n'est pas `OPEN` ; `WEBSOCKET_TOKEN_EXPIRING_SOON` seulement pour un envoi fait ; un rappel qui lève est rapporté (`internalError`), sans fermer la connexion. Le cycle ne lit ni ne modifie le heartbeat (CA-19). Ordre avec `game_state_sync` / `game_resumed` : voir la règle « annonce complète d'abord » (#259). Livré.
> - **Délais (CA-1, CA-5)** : le hub borne le délai de chaque timer au plafond de `setTimeout` (2^31-1 ms, environ 24,8 jours) et revérifie `exp` à l'échéance ; un jeton encore valide n'est jamais coupé (sans cela, une `JWT_EXPIRATION` plus grande, contournement conseillé pour une longue partie, fermerait chaque session en `4002` à l'authentification).
> - **`auth_success` d'un refresh (CA-11)** : le client reçoit **seulement** `auth_success` (`expires_in` du nouveau jeton) : ni `game_state_sync`, ni `game_resumed` (US-019), ni `buzzer_connected` à l'admin, ni journal d'authentification ; `WEBSOCKET_TOKEN_REFRESHED` seul.
> - **Livré (tranche 9, décision #172) : `auth_refresh` (CA-10, CA-11, CA-12, CA-14, CA-15)** : le client envoie `{ "type": "auth_refresh", "token": "<jwt>" }` (admin ou buzzer) ; le serveur annule l'avertissement de la connexion, répond `auth_success` (`expires_in` du nouveau jeton), relance l'avertissement sur le nouvel `exp` et écrit `WEBSOCKET_TOKEN_REFRESHED` (`INFO`, `username`, `role`). Le heartbeat n'est ni lu ni modifié (CA-19) ; une exception du traitement ferme en `1011` par le chemin existant (CA-21). Livré.
> - **Livré (tranche 10, décision #173) : `token_expired` (CA-5 à CA-9, CA-11 pour le second timer)** : à l'`auth_success`, un second timer à `exp - now`, indépendant de l'avertissement, sous la même règle de délai (plafond de `setTimeout`, `exp` relue à l'échéance, immédiat si l'échéance est passée) ; à l'échéance, sur une connexion `OPEN` seulement, `{ "type": "token_expired" }` puis aussitôt la fermeture `4002` « Token expired. » et `WEBSOCKET_TOKEN_EXPIRED` (`WARN`, `username`, `role`) ; la fermeture passe par le handler `close` d'US-009 (registre, slot rendu, `buzzer_disconnected`) ; le timer est annulé à toute fermeture, `4004` comprise, et un `auth_refresh` réussi annule et relance les deux timers sur le nouvel `exp` ; un `auth_refresh` lu sur une connexion qui n'est plus `OPEN` (expiration qui vient de la fermer, « Race condition entre `token_expired` et `auth_refresh` ») est ignoré : ni réponse, ni journal, ni timer relancé. Le heartbeat n'est ni lu ni modifié (CA-19). Une expiration qui lève est rapportée (`internalError`), sans autre fermeture. Prouvé sur un hub réel lancé avec `JWT_EXPIRATION=1`, sans smoke. Livré.
> - **Constats reportés d'office (tranche 10, #173)** : (1) deux échéances atteintes au même instant : règle livrée par #259, voir ci-dessous ; (2) une socket remplacée en `4004` pas encore fermée garde son expiration jusqu'à son événement `close`, sans effet (elle n'est plus `OPEN`) ; (3) une expiration dont l'envoi lève est rapportée sans fermer la connexion.
> - **Livré (#259) : l'annonce complète précède les échéances du jeton** : à l'authentification, le client reçoit d'abord toute son annonce (`auth_success`, puis `game_state_sync` pour l'admin ou `game_resumed`, rejeux et média pour un buzzer, `buzzer_connected` à l'admin, journal d'authentification), et seulement ensuite les deux timers du jeton partent. Pour un jeton déjà expiré (expiré pendant la résolution du participant, ex. `JWT_EXPIRATION=1`) ou à 300 s ou moins, l'ordre observable est : `auth_success`, [`game_state_sync` | `game_resumed` + rejeux], `token_expiring_soon`, `token_expired`, fermeture `4002`. Le chemin `auth_refresh` ne change pas ; le heartbeat n'est ni lu ni modifié (CA-19). Écartés : refuser l'authentification d'un jeton expiré sans `auth_success` (le client ne saurait pas qu'il s'est authentifié), supprimer `token_expiring_soon` d'un jeton déjà expiré.
> - **Livré (#260) : `auth_refresh` et remplacement en `4004` (CA-23, CA-24)** : la coupure est l'enregistrement de la nouvelle connexion. Jusqu'à lui, l'ancienne est la session vivante et son `auth_refresh` est traité (CA-24) ; dès qu'elle est remplacée, sa socket est fermée (`CLOSING`) et la garde `OPEN` de `refresh` ignore tout `auth_refresh` lu ensuite, sans réponse, sans journal, sans timer, comme pour la course avec `token_expired` (CA-23). Le motif de la dette « sans test propre » (#173) est soldé par un test pour chaque rôle. Écartés : un journal `messageIgnored` pour ce cas, une erreur envoyée avant la fermeture, un état « remplaçant en cours » partagé entre sessions.
> - **Constats reportés d'office (tranche 9, #172)** : (1) le CDC est muet sur les champs de `WEBSOCKET_TOKEN_REFRESHED` : ceux de `WEBSOCKET_TOKEN_EXPIRING_SOON` (`username`, `role`) ; (2) « met à jour le registre » (CA-11) : rien à mettre à jour, le registre ne porte aucune donnée de jeton ; (3) ordre d'examen d'un jeton (le CDC ne règle pas un jeton expiré d'un autre `sub`) : illisible ou signature invalide, puis expiré, puis `sub` et `role` (#313) ; (4) un `auth_refresh` reçu avant la fin de l'authentification (session non enregistrée) est ignoré (`messageIgnored`, `not_permitted_for_role`) ; (5) `WEBSOCKET_TOKEN_REFRESH_FAILED` n'est pas écrit (cadré par [US-022](US-022-logging.md) CA-39, à coder, décision #322).
> - **Messages de CA-12, CA-14, CA-15** : un message `error` puis la fermeture (`4001`, `4002`) ; `TOKEN_MISMATCH`, `TOKEN_EXPIRED` et `TOKEN_INVALID` entrent dans `src/common/error-codes.ts` avec la tranche. Aucun client ne les provoque (`auth_refresh` suit un login frais du même compte).
> - **Rôles** : `auth_refresh` est accepté des deux rôles, comme `request_game_state`.
> - **CA-18** (décision #321) : un `auth_refresh` en première trame est une première trame qui n'est pas `auth` : le code ferme en `4001` (US-009 CA-11), gardé ; le CA est précisé en ce sens. « Ignoré, `WARN` » vaut pour un `auth_refresh` lu après la première trame, session pas encore enregistrée (constat 4 ci-dessus).
> - **Clients** : Angular et le firmware reconnectent après `4002` avec un login frais ; leur refresh sur un vrai hub est prouvé par le smoke de la tranche 9, validé par Olivier (confirmation du 2026-12-05).

---

## 🔄 Diagramme de flux

```mermaid
flowchart TD
    A([auth_success — US-009]) --> B[Timer 1 : exp - now - 300s\nTimer 2 : exp - now]

    B --> C{Timer 1 expire}
    C --> D[Envoyer token_expiring_soon\nexpires_in: 300]

    B --> E{Timer 2 expire}
    E --> F{auth_refresh reçu\navant expiration ?}
    F -- Oui --> G[Voir flux auth_refresh]
    F -- Non --> H[Envoyer token_expired\nFermer connexion 4002\nNettoyage registre US-009]

    I([auth_refresh reçu]) --> J{Client authentifié ?}
    J -- Non --> K[Ignorer — log WARN]
    J -- Oui --> L{Token valide ?}
    L -- Non, expiré --> M[error TOKEN_EXPIRED\nFermer 4002]
    L -- Non, invalide --> N[error TOKEN_INVALID\nFermer 4001]
    L -- Oui --> O{sub + role\ncorrespondent ?}
    O -- Non --> P[error TOKEN_MISMATCH\nFermer 4001]
    O -- Oui --> Q[Annuler Timer 1 + Timer 2\nReprogrammer Timer 1 + Timer 2\nMàJ registre connexions\nRépondre auth_success]
```

---

## 🔀 Diagramme de séquences

```mermaid
sequenceDiagram
    participant CLT as Client (Angular / Buzzer)
    participant SRV as Serveur Node.js
    participant API as POST /api/v1/token

    note over SRV: auth_success — timers programmés
    SRV-->>CLT: { type: "auth_success" }

    note over SRV,CLT: ... 55 minutes plus tard (exp - 300s) ...
    SRV-->>CLT: { type: "token_expiring_soon", expires_in: 300 }

    CLT->>API: POST /api/v1/token { username, password }
    API-->>CLT: { token: "<nouveau_JWT>", expires_in: 3600 }

    CLT->>SRV: { type: "auth_refresh", token: "<nouveau_JWT>" }
    SRV-->>CLT: { type: "auth_success", role: "buzzer", username: "quiz_buzzer_01", expires_in: 3600 }
    note over SRV: Timers annulés et reprogrammés

    note over SRV,CLT: Scénario d'expiration sans refresh
    SRV-->>CLT: { type: "token_expired" }
    note over SRV: Fermeture connexion 4002
```

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Pas de modification de schéma SQL

Cette US n'introduit aucune table ni colonne. Les tokens ne sont pas persistés — la validité est vérifiée à la volée via la signature JWT.

### Extension du registre des connexions (US-009)

Le registre `Map<sub, { ws, role, username, connectedAt }>` est étendu avec deux nouveaux champs pour stocker les références des timers :

```javascript
Map<sub, {
  ws,
  role,
  username,
  connectedAt,
  tokenExpiringSoonTimer,  // référence setTimeout — annulable via clearTimeout
  tokenExpiredTimer,       // référence setTimeout — annulable via clearTimeout
}>
```

### Calcul des délais

```javascript
const nowSeconds = Math.floor(Date.now() / 1000);
const expiringSoonDelay = Math.max(0, (payload.exp - nowSeconds - 300) * 1000);
const expiredDelay      = Math.max(0, (payload.exp - nowSeconds) * 1000);
```

> `Math.max(0, ...)` garantit qu'un délai négatif (token déjà proche de l'expiration) déclenche l'envoi immédiatement plutôt que de produire un comportement indéfini.

### Nettoyage des timers à la déconnexion

Le nettoyage des timers doit être intégré dans le handler `close` de l'US-009, après retrait du registre :

```javascript
// Dans le handler close — US-009 étendu
clearTimeout(entry.tokenExpiringSoonTimer);
clearTimeout(entry.tokenExpiredTimer);
```

### Structure des fichiers

```
src/
  websocket/
    authHandler.js                  ← modifié — programmation des timers post-auth_success
    tokenRefreshHandler.js          ← nouveau — traitement du message auth_refresh
  websocket/__tests__/
    tokenRefreshHandler.test.js     ← nouveau
```

---

## 🔌 Architecture WebSocket — Refresh du token

### Format des messages WebSocket

**Serveur → Client (`token_expiring_soon`)**

```json
{
  "type": "token_expiring_soon",
  "expires_in": 300
}
```

**Serveur → Client (`token_expired`)**

```json
{
  "type": "token_expired"
}
```

**Client → Serveur (`auth_refresh`)**

```json
{
  "type": "auth_refresh",
  "token": "<nouveau_JWT>"
}
```

**Serveur → Client (`auth_success` après refresh)**

Format identique à l'`auth_success` de l'US-009 :

```json
{
  "type": "auth_success",
  "role": "buzzer",
  "username": "quiz_buzzer_01",
  "expires_in": 3600
}
```

**Serveur → Client (erreurs)**

```json
{
  "type": "error",
  "code": "TOKEN_MISMATCH",
  "message": "Token identity does not match the current session."
}
```

```json
{
  "type": "error",
  "code": "TOKEN_EXPIRED",
  "message": "The provided token has already expired."
}
```

```json
{
  "type": "error",
  "code": "TOKEN_INVALID",
  "message": "The provided token is invalid."
}
```

### Catalogue des codes d'erreur WebSocket

| Code | Contexte |
|---|---|
| `TOKEN_MISMATCH` | `sub` ou `role` du nouveau token ≠ session courante — fermeture `4001` |
| `TOKEN_EXPIRED` | Nouveau token déjà expiré lors du `auth_refresh` — fermeture `4002` |
| `TOKEN_INVALID` | Signature invalide ou format incorrect lors du `auth_refresh` — fermeture `4001` |
| `INVALID_MESSAGE` | Champ `token` absent ou non-string dans `auth_refresh` — connexion maintenue, message `Missing or invalid field: token.` (décision #287) |

---

## 📝 Logging structuré

**Avertissement d'expiration envoyé :**

```json
{
  "timestamp": "2026-03-27T14:55:00.000Z",
  "level": "INFO",
  "event": "WEBSOCKET_TOKEN_EXPIRING_SOON",
  "username": "quiz_buzzer_01",
  "role": "buzzer",
  "expires_in": 300
}
```

**Expiration sans refresh — connexion fermée :**

```json
{
  "timestamp": "2026-03-27T15:00:00.000Z",
  "level": "WARN",
  "event": "WEBSOCKET_TOKEN_EXPIRED",
  "username": "quiz_buzzer_01",
  "role": "buzzer"
}
```

**Refresh réussi :**

```json
{
  "timestamp": "2026-03-27T14:56:00.000Z",
  "level": "INFO",
  "event": "WEBSOCKET_TOKEN_REFRESHED",
  "username": "quiz_buzzer_01",
  "role": "buzzer"
}
```

**Tentative de refresh avec token invalide :**

```json
{
  "timestamp": "2026-03-27T14:56:00.000Z",
  "level": "WARN",
  "event": "WEBSOCKET_TOKEN_REFRESH_FAILED",
  "username": "quiz_buzzer_01",
  "role": "buzzer",
  "reason": "TOKEN_MISMATCH"
}
```

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Avertissement `token_expiring_soon` 5 minutes avant expiration | Refresh token REST (YAGNI) |
| Fermeture `4002` à l'expiration sans refresh | Rotation automatique côté client (firmware ESP32 — hors périmètre serveur) |
| Message `auth_refresh` sur connexion existante | Révocation de token (YAGNI) |
| Validation `sub` + `role` lors du refresh | Interface Angular (hors périmètre serveur) |
| Reprogrammation des timers après refresh réussi | Déploiement / CI-CD |
| Nettoyage des timers à la déconnexion (extension US-009) | |

---

## 🔍 Points de vigilance

### Timers injectables pour les tests

Les `setTimeout` ne doivent pas être appelés directement dans les handlers. Ils sont injectés comme dépendances (ou remplacés via `jest.useFakeTimers()`) pour permettre des tests rapides sans attendre des délais réels de plusieurs milliers de secondes.

### Cas limite — token expiré dès la connexion

Si un client s'authentifie avec un token dont `exp - now < 300s`, le délai `expiringSoonDelay` vaut `0` — `token_expiring_soon` est envoyé immédiatement après `auth_success`. Ce comportement est correct : le client est averti dès sa connexion qu'il doit rafraîchir son token. L'`auth_success` est toujours envoyé en premier, `token_expiring_soon` suit dans la même itération de la boucle d'événements.

### Race condition entre `token_expired` et `auth_refresh`

Si le timer d'expiration se déclenche exactement au même moment qu'un `auth_refresh` entrant, Node.js traite les événements séquentiellement — pas de vrai parallélisme. Le handler `auth_refresh` doit vérifier si le token de session est encore valide avant d'annuler les timers. Si le timer `tokenExpiredTimer` s'est déjà déclenché et a fermé la connexion, le message `auth_refresh` sera ignoré car la connexion est fermée.

### Indépendance des timers heartbeat (US-015)

Les timers heartbeat (`setInterval` de 30s) et les timers JWT (`setTimeout`) ont des cycles de vie indépendants. Un `auth_refresh` réussi ne réinitialise pas le heartbeat. La déconnexion par heartbeat timeout (US-015) annule les timers JWT via le handler `close` commun.

### `auth_success` identique à la connexion initiale

Le message `auth_success` envoyé après un `auth_refresh` réussi est strictement identique à celui de l'US-009. Pas de nouveau format, pas de champ supplémentaire. Le client peut traiter les deux de la même façon (DRY côté client).

---

## 📅 Historique des révisions

| Version | Date | Description |
|---|---|---|
| 1.0 | 2026-03-27 | Version initiale |
