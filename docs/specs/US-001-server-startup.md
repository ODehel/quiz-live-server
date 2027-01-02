![Page de couverture — US-001](diagrams/covers/US-001-cover.png)

# US-001 — Démarrage du serveur Quiz Buzzer

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **quand** je lance le serveur `quiz-live-server` via la commande `npm start`,
> **alors** la console m'affiche l'heure de lancement ainsi que l'adresse IP sur laquelle le serveur est joignable.

---

## ✅ Critères d'acceptance

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Le serveur démarre sans erreur avec `npm start`, l'environnement requis étant renseigné | Le serveur démarre et reste en écoute sans erreur, sur toutes les interfaces IPv4 (`0.0.0.0`) et non sur le seul loopback (décision #51). Prérequis : `JWT_SECRET` (32 caractères minimum, sans défaut) doit être renseignée ; absente, vide ou trop courte, `npm start` refuse de démarrer ([US-003](US-003-authentication-token.md), CA-19), et ce contrôle passe avant ceux de `PORT` (CA-7), de `MAX_REQUESTS_PER_MINUTE` ([US-003](US-003-authentication-token.md), CA-21) et de la base (CA-9, CA-10). Les autres variables du hub ont un défaut : voir le tableau des variables des [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) |
| CA-2 | La console affiche l'heure de lancement au format `HH:mm:ss` | L'heure est l'heure locale de la machine, pas l'UTC (décision #47). Sortie standard (décision #50). Normatif : le format `HH:mm:ss`. Ex, non normatif : `🚀 Server started at 14:32:07` (décision #53) |
| CA-3 | La console affiche la première adresse IPv4 locale non-loopback trouvée et le port d'écoute | Sortie standard (décision #50). Normatifs : l'adresse IPv4 et le port. Ex, non normatif : `📡 Listening on https://192.168.1.42:3000` (décisions #53 et #286 : le hub écoute en TLS seulement, [US-024](US-024-https-serving.md) CA-6 et CA-12) |
| CA-4 | Si aucune interface réseau IPv4 non-loopback n'est trouvée, un message de fallback est affiché | Le message de repli affiche `localhost:<PORT>`, le `PORT` configuré (CA-5) et pas toujours `3000`. Sortie standard (décision #50). Normatif : `localhost` et le port. Ex, non normatif, avec `PORT` absente : `⚠️ No network interface found, listening on https://localhost:3000` (décisions #53 et #286) |
| CA-5 | Le port d'écoute est configurable via la variable d'environnement `PORT` (défaut : `3000`) | `PORT=8080 npm start` → écoute sur le port 8080. Absente, la variable vaut `3000`. Définie mais invalide : voir CA-7. Un fichier `.env` est lu au démarrage et la variable d'environnement réelle prime sur lui : `PORT=4888` dans l'environnement bat `PORT=4777` dans `.env` (décision #52) |
| CA-7 | `PORT` est définie mais n'est pas un entier de 1 à 65535 écrit en chiffres ASCII seulement, sans signe, sans espace ni tabulation, sans préfixe ni séparateur (règle complète et valeurs refusées : [CA-7 en détail](#ca-7--port-invalide)) | `npm start` refuse de démarrer : le serveur n'écoute sur aucun port, le processus se termine avec le code de sortie `1`, et la console affiche, sur la sortie d'erreur, un message qui nomme `PORT` et la règle sans reprendre la valeur. Absente, la variable vaut `3000` (CA-5). Exemple de message, chaîne vide, zéros en tête et ordre des contrôles : [CA-7 en détail](#ca-7--port-invalide) |
| CA-8 | Le serveur ne peut pas se mettre en écoute (port déjà occupé, ou toute autre erreur système d'écoute) | `npm start` refuse de démarrer : le processus se termine avec le code de sortie `1`, la console affiche sur la sortie d'erreur `Server starting failed: <cause>` et rien n'écoute. La cause est celle que donne le système. Ex, non normatif : `Server starting failed: listen EADDRINUSE: address already in use 0.0.0.0:<port>` (décisions #48, #50 et #53). **Base laissée par l'échec** (décision #65, constat reporté ; le certificat de [US-024](US-024-https-serving.md) CA-16 est contrôlé **avant** la base) : la base est ouverte avant la mise en écoute (CA-9) ; quand l'écoute échoue, le fichier de base n'est pas supprimé et ce que l'ouverture a fait reste : un fichier absent dans un dossier qui existe a été créé, avec les tables du hub, vides ; un fichier existant de zéro octet a reçu ces tables ; une base qui existe déjà garde ses données. Le lancement suivant réutilise ce fichier. Sous Windows, sondé le 2026-11-18 (Windows 11, compte non administrateur ; constat, pas une règle, décision #70) : le port 80 s'ouvre sans droits d'administrateur et un port d'une plage exclue administrée aussi, le hub écoute dans les deux cas (pas de `EACCES` par ces moyens) ; un port déjà occupé donne le même refus que sous Linux, `EADDRINUSE`, code `1`, y compris par `npm start` |
| CA-9 | La base de données ne peut pas être ouverte, le fichier désigné n'est pas une base SQLite, ou le hub ne peut pas écrire dans la base (le chemin `SQLITE_DB_PATH`, `quiz.db` par défaut, désigne par exemple un dossier qui n'existe pas, ou un fichier existant qui n'est pas une base SQLite, comme un fichier texte ; un fichier existant en lecture seule, ou dans un dossier non inscriptible ; un autre programme qui tient le verrou d'écriture au-delà de l'attente de SQLite) | `npm start` refuse de démarrer : le processus se termine avec le code de sortie `1`, la console affiche sur la sortie d'erreur `Server starting failed: <cause>` et rien n'écoute. La cause est celle que donne le système. Un fichier absent dans un dossier qui existe, un fichier de zéro octet et `:memory:` ne sont pas des erreurs. Une base que le hub ne peut pas écrire est refusée, qu'elle contienne déjà les tables du hub ou non (décision #292). Exemples, ordre des contrôles et seed : [CA-9 en détail](#ca-9--base-non-ouvrable-non-sqlite-ou-non-inscriptible) |
| CA-10 | `SQLITE_DB_PATH` est définie mais vide (chaîne vide), ou faite uniquement de blancs (un ou plusieurs blancs, quels qu'ils soient, et rien d'autre : `" "`, `"   "`, une tabulation, un saut de ligne, un mélange ; liste des blancs plus bas) | `npm start` refuse de démarrer : le serveur n'écoute sur aucun port, le processus se termine avec le code de sortie `1`, et la console affiche sur la sortie d'erreur `Server starting failed: <message>` ; le message nomme `SQLITE_DB_PATH` et la règle sans reprendre la valeur. Absente, la variable vaut `quiz.db` (CA-9). Les blancs de bordure sont ignorés et `:memory:` n'est pas refusé. Règle de lecture, liste des blancs, ordre des contrôles et seed : [CA-10 en détail](#ca-10--sqlite_db_path-vide-ou-faite-de-blancs) |

> **Note du 2026-11-14 (décision #54)** — CA-6 (« Les tests couvrent les cas… Couverture ≥ 90 % ») est retiré : la couverture relève de la méthode TDD, pas d'un critère d'acceptance. La numérotation des autres CA est conservée (CA-7 est cité par les décisions #45 et #46, par les conventions techniques, par les tests et par les handoffs) : il n'y a donc pas de CA-6.

### CA-7 — `PORT` invalide

**Règle.** `PORT` est définie mais n'est pas un entier de 1 à 65535 écrit en chiffres seulement, c'est-à-dire en chiffres ASCII de `0` à `9`, sans signe, sans espace ni tabulation, sans préfixe ni séparateur. Absente, la variable vaut `3000` (CA-5).

**Valeurs refusées** (exemples) :

- la chaîne vide
- `abc`
- `8080abc`
- `80.5`
- `1e3`
- `0`
- `-1`
- `65536`
- ` 8080` (espace en tête)
- `8080 ` (espace en fin)
- `+8080`
- `8080` précédé d'une espace et d'une tabulation
- `0x1F90`
- `٨٠٨٠` (chiffres arabo-indiens)
- `８０８０` (chiffres pleine chasse)
- `8_080`

**Refus.** `npm start` refuse de démarrer : le serveur n'écoute sur aucun port, le processus se termine avec le code de sortie `1`, et la console affiche un message qui nomme `PORT` et la règle (entier de 1 à 65535) sans reprendre la valeur. Le message sort sur la sortie d'erreur (décision #50).

Ex : `Server starting failed: PORT must be an integer between 1 and 65535.`

**Chaîne vide.** À la différence de `JWT_EXPIRATION` (US-003 CA-20) et de `BCRYPT_COST` (US-002 CA-6), une chaîne vide est refusée et ne vaut pas absente (décision #45). Le `PORT=` vide d'un fichier `.env` est refusé comme toute chaîne vide (décision #52).

**Zéros en tête.** Ils sont acceptés : `08080` vaut 8080 et le serveur écoute sur le port 8080 ; `00`, qui vaut 0, est refusé (décision #46).

**Ordre des contrôles.** Quand `PORT` et les variables `JWT_*` ([US-003](US-003-authentication-token.md), CA-19 et CA-20) sont invalides ensemble, une seule erreur est rapportée : celle des variables `JWT_*` d'abord, et le refus vaut dans les deux cas, avec le code de sortie `1` (décision #49). Le contrôle de `MAX_REQUESTS_PER_MINUTE` (US-003, CA-21) passe après celui de `PORT` (décision #94), puis celui de `MAX_WS_CONNECTIONS_PER_MINUTE` ([US-009](US-009-websocket-connection.md), CA-26, décision #250), puis celui de `DISCOVERY_PORT` ([US-023](US-023-buzzer-discovery.md), CA-4, décision #271), puis celui d'`APPLICATION_DIRECTORY` ([US-025](US-025-application-serving.md), CA-7, décision #327), puis celui du certificat ([US-024](US-024-https-serving.md), CA-16, décision #286), puis viennent le contrôle de `SQLITE_DB_PATH` (CA-10) et l'ouverture de la base de données (CA-9) (décisions #55, #57, #94, #250 et #271).

### CA-9 — Base non ouvrable, non SQLite ou non inscriptible

**Refus.** `npm start` refuse de démarrer : le processus se termine avec le code de sortie `1`, la console affiche sur la sortie d'erreur `Server starting failed: <cause>` et rien n'écoute. La cause est celle que donne le système.

Ex, non normatif : `Server starting failed: Cannot open database because the directory does not exist` ; pour un fichier qui n'est pas une base SQLite : `Server starting failed: file is not a database` (décisions #50, #53, #55 et #56).

**Base non inscriptible** (décision #292). Quand le hub ne peut pas écrire dans sa base, `npm start` refuse de démarrer comme ci-dessus : code de sortie `1`, `Server starting failed: <cause>` sur la sortie d'erreur, rien n'écoute, ni en TCP ni en UDP (découverte, [US-023](US-023-buzzer-discovery.md)). C'est le cas d'un fichier de base existant en lecture seule et d'une base dans un dossier non inscriptible (SQLite n'y peut pas créer son fichier journal), qu'elle contienne ou non les tables du hub. Le contrôle ne modifie pas la base, et il précède la reprise d'une partie interrompue ([US-019](US-019-game-recovery.md)). Il en va de même quand un autre programme (un seed, un explorateur de base) tient encore le verrou d'écriture après l'attente de SQLite (5 s par défaut avec `better-sqlite3`) : le hub ne peut pas écrire et refuse de démarrer (ex, non normatif : `Server starting failed: database is locked`) ; un verrou relâché avant la fin de cette attente n'empêche pas le démarrage. Des droits retirés après le démarrage ne sont pas couverts par ce critère. Ex, non normatif : `Server starting failed: attempt to write a readonly database`. Sous Windows, l'attribut « lecture seule » d'un dossier est sans effet (constat de la décision #70) : le fichier reste inscriptible et le hub démarre.

**Moment de l'erreur.** L'erreur d'un fichier qui n'est pas une base SQLite peut survenir après l'ouverture du fichier, à la première instruction adressée à la base : elle compte, et le refus vaut, tant qu'elle précède la mise en écoute (décision #56).

**Ordre des contrôles.** Quand `JWT_*`, `PORT`, `MAX_REQUESTS_PER_MINUTE`, `MAX_WS_CONNECTIONS_PER_MINUTE`, `DISCOVERY_PORT`, `APPLICATION_DIRECTORY`, le certificat et la base posent problème ensemble, une seule erreur est rapportée : celle des variables `JWT_*` d'abord, puis celle de `PORT`, puis celle de `MAX_REQUESTS_PER_MINUTE` ([US-003](US-003-authentication-token.md), CA-21), puis celle de `MAX_WS_CONNECTIONS_PER_MINUTE` ([US-009](US-009-websocket-connection.md), CA-26), puis celle de `DISCOVERY_PORT` ([US-023](US-023-buzzer-discovery.md), CA-4), puis celle d'`APPLICATION_DIRECTORY` ([US-025](US-025-application-serving.md), CA-7), puis celle du certificat ([US-024](US-024-https-serving.md), CA-16), puis celle de la base, c'est-à-dire d'abord le contrôle de `SQLITE_DB_PATH` (CA-10), puis l'ouverture (décisions #49, #55, #56, #57, #94, #250 et #271).

**Cas qui ne sont pas des erreurs :**

- **Fichier absent dans un dossier qui existe.** Ce n'est pas une erreur : le fichier est créé automatiquement au chemin `SQLITE_DB_PATH` et le hub démarre normalement (constat reporté au CDC, décision #56).
- **Fichier existant de zéro octet (fichier vide).** Ce n'est pas une erreur : il est traité comme une base neuve, les tables y sont créées dedans et le hub démarre normalement, il écoute (constat reporté au CDC, décision #58) ; il ne relève donc pas du refus « fichier qui n'est pas une base SQLite » (décision #56).
- **`SQLITE_DB_PATH=:memory:`.** Elle n'ouvre aucun fichier : ce n'est pas une base qui ne peut pas être ouverte, et le hub démarre (CA-10, décision #63).

**Seed.** Le seed refuse de la même façon une base qui ne peut pas être ouverte ou un fichier qui n'est pas une base SQLite (code de sortie `1`, `User seeding failed: <cause>` sur la sortie d'erreur, [US-002](US-002-seed-users.md) CA-9, décision #62) ; le fichier absent dans un dossier qui existe et le fichier de zéro octet ne sont pas non plus des erreurs pour le seed : le seed se déroule normalement (US-002 CA-9, décision #64). Sur une base en lecture seule, le seed diffère du hub : il réussit sans rien écrire quand les comptes existent ([US-002](US-002-seed-users.md) CA-9, décision #72).

### CA-10 — `SQLITE_DB_PATH` vide ou faite de blancs

**Règle.** `SQLITE_DB_PATH` est définie mais vide (chaîne vide), ou faite uniquement de blancs (un ou plusieurs blancs, quels qu'ils soient, et rien d'autre : `" "`, `"   "`, une tabulation, un saut de ligne, un mélange). La liste des blancs figure plus bas (« Blancs »). Absente, la variable vaut `quiz.db` (CA-9).

**Refus.** `npm start` refuse de démarrer : le serveur n'écoute sur aucun port, le processus se termine avec le code de sortie `1`, et la console affiche sur la sortie d'erreur `Server starting failed: <message>` ; le message nomme `SQLITE_DB_PATH` et la règle (le chemin de la base ne peut être ni vide ni fait uniquement de blancs) sans reprendre la valeur. Le message sort sur la sortie d'erreur (décision #50).

Ex, non normatif : `Server starting failed: SQLITE_DB_PATH cannot be empty or made only of whitespace.`

**Chaîne vide et blancs seuls.** À la différence de `JWT_EXPIRATION` (US-003 CA-20) et de `BCRYPT_COST` (US-002 CA-6), et comme `PORT` (CA-7), une chaîne vide est refusée et ne vaut pas absente (décision #57). Une valeur faite uniquement de blancs est refusée de la même façon, sans fichier créé ni base ouverte, même refus et même place dans l'ordre des contrôles que la chaîne vide (décisions #60 et #61, la #61 précisant que les blancs ne se limitent pas à l'espace U+0020). Le `SQLITE_DB_PATH=` vide d'un fichier `.env` est refusé comme toute chaîne vide (décisions #52 et #57).

**Règle de lecture** (décision #61, constat reporté). La valeur est lue sans les blancs qui l'entourent, en tête et en fin ; les blancs à l'intérieur du chemin sont conservés (`qu iz.db` désigne le fichier `qu iz.db`). Si le résultat est vide, c'est-à-dire si la valeur est vide ou faite uniquement de blancs, le refus s'applique ; sinon c'est ce chemin nettoyé qui est utilisé (` quiz.db`, `quiz.db ` et `quiz.db` précédé d'une tabulation et suivi d'un retour chariot et d'un saut de ligne désignent tous `quiz.db`).

- **Refusés :** `""`, `" "`, `"   "`, une tabulation seule, un saut de ligne seul, un retour chariot seul, un mélange d'espace, de tabulation et de saut de ligne, une espace insécable seule, U+3000 seul, un BOM seul.
- **Non refusés :** une valeur d'un seul U+200B (chemin d'un caractère, le fichier créé a un nom invisible), ou U+200B suivi d'une espace (le blanc de fin est retiré, U+200B reste) : un caractère qui n'est pas un blanc reste dans le chemin.

**Blancs** (liste fermée, décision #61). Les 25 caractères suivants et eux seuls :

- l'espace U+0020
- la tabulation U+0009
- le saut de ligne (LF) U+000A
- la tabulation verticale U+000B
- le saut de page U+000C
- le retour chariot (CR) U+000D
- l'espace insécable U+00A0
- l'espace de l'ogham U+1680
- les onze espaces typographiques U+2000 à U+200A
- le séparateur de ligne U+2028
- le séparateur de paragraphe U+2029
- l'espace fine insécable U+202F
- l'espace moyenne mathématique U+205F
- l'espace pleine chasse U+3000
- la marque d'ordre des octets (BOM) U+FEFF

Tout autre caractère n'est pas un blanc, même s'il est invisible : l'espace de largeur nulle U+200B, le caractère de contrôle U+0085 (NEL) et U+180E sont des caractères ordinaires de chemin.

**Valeur `:memory:`** (décision #63, constat reporté). `:memory:` est une valeur non vide et qui n'est pas faite de blancs, donc elle n'est pas refusée par ce critère. Le hub démarre normalement et écoute ; la base est en mémoire, rien n'est persisté, les données disparaissent à l'arrêt du processus, et aucun fichier n'est créé. La règle de lecture ci-dessus s'applique avant : ` :memory: ` (blancs de bordure retirés) désigne `:memory:`, même résultat.

**Origine de la valeur** (décision #71, constat reporté). La règle porte sur la valeur telle que le processus la reçoit, qu'elle vienne de l'environnement réel ou d'un `.env`. Le `.env` est lu par la bibliothèque `dotenv` (17.4.0 au 2026-11-19) et c'est la valeur qu'elle produit qui est contrôlée : le CDC n'ajoute aucune règle d'écriture du `.env`. Constaté le 2026-11-19 (sonde hors dépôt, sur le processus réel du hub) : (a) **valeur non quotée** : la bibliothèque retire les blancs qui la bordent, donc une valeur non quotée faite de blancs seuls (espaces, tabulations, U+3000) est lue vide et refusée comme la chaîne vide ; les blancs intérieurs sont conservés (`my data.db` désigne le fichier `my data.db`) ; un ` #` non quoté commence un commentaire et coupe la valeur (`real.db # note` est lu `real.db`) ; (b) **valeur entre guillemets** (`"`, `'` ou `` ` ``) : la bibliothèque garde tout ce qui est entre les guillemets, blancs de bordure compris, puis la règle de lecture ci-dessus s'applique (`"   "` est refusée comme blancs seuls ; `"  padded.db  "` désigne `padded.db` ; `" :memory: "` désigne `:memory:`) ; (c) `:memory:` non quotée est acceptée, comme dans l'environnement réel ; (d) U+200B seul, non quoté, n'est pas un blanc et est accepté. Ces constats dépendent de la bibliothèque et de sa version : le CDC ne les prescrit pas, et une mise à jour de `dotenv` qui les changerait serait un changement de comportement à constater de nouveau.

**Ordre des contrôles.** Ce contrôle prend place dans l'étape « base de données », après ceux des variables `JWT_*`, de `PORT`, de `MAX_REQUESTS_PER_MINUTE` ([US-003](US-003-authentication-token.md), CA-21), de `MAX_WS_CONNECTIONS_PER_MINUTE` ([US-009](US-009-websocket-connection.md), CA-26) et de `DISCOVERY_PORT` ([US-023](US-023-buzzer-discovery.md), CA-4), d'`APPLICATION_DIRECTORY` ([US-025](US-025-application-serving.md), CA-7) et du certificat ([US-024](US-024-https-serving.md), CA-16), et avant l'ouverture de la base (CA-9) : quand `JWT_*`, `PORT`, `MAX_REQUESTS_PER_MINUTE`, `MAX_WS_CONNECTIONS_PER_MINUTE`, `DISCOVERY_PORT`, `APPLICATION_DIRECTORY`, le certificat et `SQLITE_DB_PATH` posent problème ensemble, une seule erreur est rapportée, dans cet ordre, avec le code de sortie `1` (décisions #49, #55, #57, #60, #61, #94, #250 et #271).

**Seed.** Le seed (`npm run seed`) lit la même variable et applique la même règle, chaîne vide, blancs seuls et blancs de bordure compris, avant l'ouverture de la base ([US-002](US-002-seed-users.md), CA-8, décisions #59, #60 et #61).

---

## 🔄 Diagramme de flux

![Diagramme de flux — US-001 — Démarrage du serveur Quiz Buzzer](diagrams/US-001-server-startup.png)

---

## 🔀 Diagramme de séquences

![Diagramme de séquences — US-001 — Démarrage du serveur Quiz Buzzer](diagrams/US-001-server-startup-sequence.png)

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Spécifications propres à cette US

| Élément | Choix |
|---|---|
| Base de données | SQLite, ouverte au démarrage au chemin `SQLITE_DB_PATH` (`quiz.db` par défaut, voir le tableau des variables des [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md)) ; si elle ne peut pas être ouverte, ou si le fichier désigné n'est pas une base SQLite, le hub refuse de démarrer ; un fichier absent dans un dossier existant est créé automatiquement ; un fichier existant de zéro octet est traité comme une base neuve (les tables y sont créées, le hub écoute) ; si `SQLITE_DB_PATH` est définie mais vide, ou faite uniquement de blancs, le hub refuse de démarrer, sans ouvrir de base ; les blancs qui entourent le chemin sont ignorés ; `:memory:` désigne une base en mémoire : le hub démarre et écoute, aucun fichier n'est créé, rien n'est persisté ; si le hub ne peut pas écrire dans la base (fichier en lecture seule, dossier non inscriptible, verrou d'écriture tenu par un autre programme), il refuse de démarrer (CA-9 et CA-10, décisions #55, #56, #57, #58, #60, #61, #63 et #292) |

### Scripts npm

```json
{
  "scripts": {
    "start": "tsx src/index.ts",
    "seed": "tsx src/seed.ts",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:coverage": "vitest run --coverage",
    "lint": "eslint src"
  }
}
```

Le hub n'a pas de script `dev` : `npm start` est son seul script de lancement (décision #68).

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Démarrage du serveur HTTP | Communication WebSocket (US dédiée) |
| Affichage heure + IP au démarrage | Logique métier de quiz |
| Configuration du port via variable d'environnement (et fichier `.env`) | Interface Angular |
| Refus de démarrer : `PORT` invalide (CA-7), `MAX_REQUESTS_PER_MINUTE` invalide (US-003 CA-21), `MAX_WS_CONNECTIONS_PER_MINUTE` invalide (US-009 CA-26), `DISCOVERY_PORT` invalide ou écoute UDP impossible (US-023 CA-4 et CA-5), écoute impossible (CA-8), base de données non ouvrable, non inscriptible ou fichier qui n'est pas une base SQLite (CA-9), `SQLITE_DB_PATH` définie mais vide ou faite uniquement de blancs (CA-10) | Intégration avec les buzzers |
| Base en mémoire (`SQLITE_DB_PATH=:memory:`) : le hub démarre, rien n'est persisté (CA-10) | Déploiement / CI-CD |

---

## 🔍 Points de vigilance

### Interfaces réseau multiples

Si la machine possède plusieurs interfaces IPv4 non-loopback (ex : Ethernet + WiFi), le serveur affiche la **première trouvée**. Si un besoin de sélection d'interface se présente ultérieurement, une variable d'environnement `HOST` pourra être ajoutée (YAGNI pour l'instant).

### Lignes de journalisation de Fastify

Au démarrage normal, Fastify écrit aussi ses propres lignes JSON sur la sortie standard (par exemple `Server listening at https://…` depuis [US-024](US-024-https-serving.md)). Le CDC ne les prescrit pas et ne les interdit pas : elles ne font partie d'aucun CA (décision #50).
