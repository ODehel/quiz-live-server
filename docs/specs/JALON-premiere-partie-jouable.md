# Jalon — première partie jouable du hub

> **Datation** : relevé du HEAD `058c744` (main, 2026-11-28). Le réel fait foi : re-confronter le code avant chaque tranche.
> Document de cadrage, pas une US : il ne crée aucun CA. Il dit quels CA des US existantes sont nécessaires pour jouer une partie de bout en bout, lesquels sont repoussés, et dans quel ordre les livrer.

## Objectif

Un admin (maître du jeu) crée un quiz de questions, crée une partie, des buzzers se connectent, la partie démarre, une question MCQ puis une question SPEED se déroulent, les points se comptent, la partie se termine et le classement final est diffusé. **Tout le reste est repoussé après le jalon** (liste dans `DEBTS.md`, section `jalon`).

## Règle entre l'ordre numérique et le jalon

Les US du jalon sont livrées dans l'ordre numérique (008, 010, 011, 012), par **tranches** : une session, une PR, un titre de commit. Une US n'est donc pas finie à la fin du jalon : ses CA repoussés sont inscrits dans `DEBTS.md` avec leur condition de réouverture, et soldés **après** le jalon dans l'ordre numérique (006, 007, reste de 008 et 010, puis 013, 014, 015, 019, 021, 016 à 018, 022). Aucun CA existant n'est supprimé ni renuméroté (décision #121 pour le seul cas du quiz de 10 questions ; CA-11 d'US-012 est retiré par #143, son numéro conservé, et CA-41 s'ajoute après CA-40). Les CA de couverture (US-011 CA-44, US-012 CA-40, …) ne se livrent pas par tranche : la couverture relève de la méthode TDD (#54).

## 1. US candidates

État du code au HEAD `058c744` : routes des thèmes, des questions et du token ; aucune route de quiz ni de partie, aucune table `T_QUIZ_*` ni `T_GAME_*`, aucun `PATCH` ; `ws-route.ts` ne traite que `auth` et `request_game_state` ; le registre des connexions est une `Map` locale à `wsRoute` sans `connectedAt` ; ni ping ni timer d'expiration de token.

| US | Verdict | CA nécessaires | CA repoussés | Raison |
|---|---|---|---|---|
| US-004 thèmes | **Nécessaire, dans le code** | CA-1 à 7, 9, 13 à 15, 19 (PUT et DELETE, CA-20 à 30, déjà présents) | Trous réels CA-8, 18, 26, 31, 31a, 32, 35, 36 et 12 partiels (`ETAT-DES-LIEUX`, `DEBTS.md`) | Un thème est requis pour créer une question. Aucun trou ne bloque la partie. |
| US-005 questions | **Nécessaire, dans le code, non audité** | CA-1 à 20 (POST), 21 et 22 (lecture), 26 à 32 (liste) | Dettes de `DEBTS.md` (`PUT` à corps `null`) | Les questions du quiz ; le maître lit la `correct_answer` d'une SPEED par `GET /questions/:id`. |
| US-006 filtrage | Repoussée | | CA-1 à 18 | `GET /questions` ne lit que `page` et `limit` ; Angular filtre lui-même. |
| US-007 PATCH | Repoussée | | CA-1 à 25 | Le `PUT` existe. |
| US-008 quiz | **À découper** | CA-1 à 14 (POST), 15 à 23 (liste, filtre `name` et `question_summary` compris), 24 à 26 (GET par id), 45 à 50 (transversaux) | CA-27 à 35 (PUT), CA-36 à 42 (DELETE), CA-43 et 44 (garde `QUESTION_IN_QUIZ`) | US-010 CA-6 exige un quiz existant. |
| US-009 WebSocket | **Faite**, trois écarts | CA-12 et CA-16 (plafond, décision #122), CA-29 (registre : `connectedAt` absent) | | Le registre doit sortir de la fermeture de `wsRoute` et porter `connectedAt` pour l'assignation (US-010 CA-65). |
| US-010 parties | **À découper** | CA-1 à 14 (POST), 19 à 21 (GET par id), 15 à 18c (liste, décision #159), 47 à 51 (DELETE, décision #157), 53 à 58, 59 à 60 et 62 à 68 (start, assignation, exposition) ; CA-61 : callback interne seulement | 22 à 46 (PUT et PATCH), 52 (garde `QUIZ_IN_USE`), émission de `game_state_sync` de CA-61 | `POST /start` est la seule porte vers `OPEN` (décision #116). |
| US-011 MCQ | **Nécessaire, à découper** | CA-1 à 10, 12 à 34, 38 à 42 ; `T_GAME_ANSWER_GAA`, `GAM_CURRENT_QUESTION_INDEX` | CA-11 (`timer_tick`), 35 (retry x3), 36 (`IN_ERROR`), 37 (crash), 43 (`INVALID_MESSAGE`) ; 35 et 36 livrés par #277 | La persistance (CA-33) donne le score ; un SQLite local n'a pas besoin du retry pour jouer. |
| US-012 SPEED | **Nécessaire, à découper** | CA-1 à 8, 10, 12 à 28, 31 à 39, 41 | CA-9 (`timer_tick`), 29 et 30 (retry et `IN_ERROR`, livrés par #277) ; CA-11 retiré (#143) | Le chrono suspendu puis repris (CA-12, 13, 24) est nécessaire : `buzz_unlocked` porte `remaining_seconds`. |
| US-013 résultats | Repoussée | | CA-1 à 16 | Le classement final passe par `game_completed` (décision #120). Seul CA-3 sert déjà, via VISION.md. |
| US-014 classement à la demande | Repoussée | | CA-1 à 16 | Le calcul du classement est dans le résumé d'US-011 CA-26 ; seul le déclencheur `trigger_intermediate_ranking` est repoussé. |
| US-015 heartbeat | Repoussée, **reprise par le jalon suivant** | | CA-1 à 13 | Un buzzer fantôme (mort que le hub croit connecté) reste un joueur requis : il empêche `all_answered` et la correction (US-011 CA-17, CA-23, décision #133) ; le maître passe par `timer_end`. Un buzzer déconnecté, détecté, ne bloque pas. Livré par `JALON-partie-reelle-fiable.md` (CA-1 à 12). |
| US-016, 017, 018 médias, jingles, sons | Repoussées | | Tous | `image_path` et `audio_path` valent `null` (US-005 CA-18). |
| US-019 reprise | Repoussée, **sync repris par le jalon suivant** | | CA-1 à 26 | Après un crash la partie reste active et bloque `POST /games` (CA-7) : sortie par `DELETE` (US-010 CA-47, livré, décision #157). `JALON-partie-reelle-fiable.md` livre le sync (CA-10 à 20) ; la reprise après crash (CA-1 à 9, 21 à 23) reste repoussée. |
| US-020 health | **Faite** | CA-1 à 8 | | `GET /api/v1/health` sans token (décision #160) : `uptime_seconds`, `version`, `timestamp`, `405` ; `/health` n'existe plus. |
| US-021 refresh | Repoussée, **reprise par le jalon suivant** | | CA-1 à 22 | Le hub ne coupe pas la session à l'expiration du token (aucun timer). Pour une partie de plus d'une heure : `JWT_EXPIRATION` plus grand (décisions #40 et #42). Livré par `JALON-partie-reelle-fiable.md` (sauf CA-13, 16, 17). |
| US-022 logging | Repoussée | | Tous | `PinoWsEventReporter` loggue déjà les événements WebSocket. |

## 2. Décisions du jalon

Tranchées avec Olivier le 2026-11-28, toutes sur la recommandation de l'agent. Détail, options écartées et conditions de réouverture : `docs/decisions/DECISIONS.md`.

| # | Décision | Specs modifiées |
|---|---|---|
| #116 | `POST /api/v1/games/:id/start` est la seule porte vers `OPEN` ; `PUT` et `PATCH` refusent `PENDING → OPEN` (`422 INVALID_TRANSITION`) | US-010 CA-23, 25, 36, machine à états, curl |
| #117 | Partie active = statut ni `COMPLETED` ni `IN_ERROR`, partout ; une seule partie active ; pas de `game_id` dans le pilotage | US-010 CA-7, 52, SQL, erreurs ; US-008 CA-38, 39 ; US-011 renvoi |
| #118 | Assignation buzzer → participant par ordre de connexion ; la réponse de `/start` expose `buzzer_username` | US-010 CA-68 (nouveau), format de réponse de `/start` |
| #119 | Points entiers de la question, pas de bonus ; départage : score décroissant puis temps cumulé croissant ; temps SPEED des non-gagnants = 0 | VISION.md (§ Points et classement), US-011 CA-24, US-012 CA-27, US-013 CA-3, US-014 CA-6 |
| #133 à #137 (2026-11-29, après le jalon cadré) | Joueurs requis avant la correction (#133), réévaluation et `all_answered` (#134), absents enregistrés à la correction (#135), ex æquo (#136), asymétrie MCQ / SPEED conservée (#137) | US-011 CA-12, 17, 23, 29, 34, machine à états, flux ; VISION.md ; US-013 CA-3 ; US-014 CA-6 |
| #143 à #150 (2026-11-29, après le jalon cadré) | SPEED : chrono entièrement suspendu en `QUESTION_BUZZED`, CA-11 retiré (#143) ; joueur disponible = assigné, connecté, non invalidé (#144) ; temps du buzze hors suspensions (#145) ; premier message traité par le hub, sans compensation (#146) ; `trigger_correction` refusé pour une SPEED (#147) ; `participant_order` et `participant_name` dans `buzz_locked` (#148) ; `time_ms` d'un invalidé = `time_limit * 1000`, hors cumul (#149) ; constats reportés (#150) | US-012 CA-1, 10 à 14, 16, 22, 25, 27, 32, 35, 41 (nouveau), machine à états, chrono, exemples ; US-011 CA-28 ; VISION.md (§ Latence) |
| #152 à #155 (2026-11-30, tranche 13) | SPEED : `remaining_seconds` de `buzz_unlocked` arrondi au supérieur (#152) ; `buzzers[]` du résumé dans l'ordre des buzzes (#153) ; CA-29 comme le MCQ, écriture atomique sans retry (#154) ; choix de la tranche : CA-10 s'aligne sur le code (écriture puis `timer_end`), mémoire des joueurs sans réponse retirée (#155) | US-012 CA-10, 14, 24, 29, 30, 32, note du résumé |
| #120 | Nouveau message `game_completed` avec le classement final, aux buzzers et à Angular ; US-013 repoussée | US-011 CA-31, format, flux ; US-012 CA-33 |
| #121 | Minimum de 10 questions par quiz conservé ; le smoke crée 10 questions MCQ et SPEED et termine tôt par `PUT OPEN → COMPLETED` (US-010 CA-25) | aucun CA modifié ; la fin anticipée par `PUT` est remplacée par la fin naturelle de la partie, #156 |
| #122 | Plafond de connexions : 10 buzzers, l'admin n'y compte pas | US-009 CA-12, CA-16, code `4005` |
| #156 (2026-11-30, tranche 15) | Dérogation à #121 : la partie jouée va jusqu'à sa dixième question et `game_completed`, sans `PUT` (repoussé) | aucun CA modifié |

## 3. Tranches ordonnées

Une ligne par tranche, une PR chacune. « Smoke » : `oui` = un bloc PowerShell 7 lancé par Olivier (REST) ; `non` = prouvé par tests sur le serveur assemblé.

| # | Titre de commit | Type | CA visés | Smoke | Dépend de |
|---|---|---|---|---|---|
| 1 | `docs(specs): frame the first playable game` | docs | ce document, #116 à #122 | non | (cette PR) |
| 2 | `feat(quizzes): create a quiz from at least ten ordered questions` | feat | US-008 CA-1 à 14, 45 à 50 ; tables `T_QUIZ_QUZ`, `T_QUIZ_QUESTION_QQN` ; nom de la couche `quizzes` dans `.dependency-cruiser.cjs` | oui | 1 |
| 3 | `feat(quizzes): read a quiz and list quizzes` | feat | US-008 CA-15 à 17, 20 à 26 | oui | 2 |
| 4 | `feat(games): create a game for a quiz and its participants` | feat | US-010 CA-1 à 14 (dont CA-7 de #117), 53 à 58 ; tables `T_GAME_GAM` (CHECK complet), `T_GAME_PARTICIPANT_GPA` ; couche `games` | oui | 3 |
| 5 | `feat(games): read a game by id` | feat | US-010 CA-19 à 21 | oui | 4 |
| 6 | `refactor(websocket): extract the connection registry and record the connection time` | refactor | US-009 registre (`connectedAt`), tests US-009 inchangés | non | — |
| 7 | `feat(websocket): route authenticated messages by role and ignore the unknown` | feat | US-011 CA-38 à 42, US-012 CA-35 à 39 | non | 6 |
| 8 | `feat(games): start a game and assign connected buzzers to participants` | feat | US-010 CA-59, 60, 62 à 68 (CA-61 : callback interne seul), CA-25 et 36 de #116 | oui | 5, 6, 7 |
| 9 | `feat(games): announce an MCQ question title then its choices` | feat | US-011 CA-1 à 10, 12, 13 ; colonne `GAM_CURRENT_QUESTION_INDEX` | non | 8 |
| 10 | `feat(games): collect MCQ answers and score the question on correction` | feat | US-011 CA-14 à 29, 33, 34 ; table `T_GAME_ANSWER_GAA` ; règle de #119 | non | 9 |
| 11 | `feat(games): move to the next question and complete the game` | feat | US-011 CA-30 à 32 ; `game_completed` (#120) | non | 10 |
| 12 | `feat(games): open a SPEED question and lock on the first buzz` | feat | US-012 CA-1 à 8, 10, 12, 14 à 19, 41 (CA-11 retiré, #143) | non | 11 |
| 13 | `feat(games): validate or invalidate a SPEED answer and resume the clock` | feat | US-012 CA-13, 20 à 28, 31 à 34 ; règle de #119 | non | 12 |
| 14 | `fix(websocket): count only buzzers against the connection cap` | fix | US-009 CA-12, CA-16, code `4005` (#122) | non | 6 (indépendante du reste) |
| 15 | `test(games): play a whole game on the assembled hub` | test | parcours complet : 10 questions MCQ et SPEED jouées jusqu'à `game_completed`, fin naturelle sans `PUT` (dérogation à #121 : #156, test du hub assemblé livré) ; le smoke joue la partie par WebSocket jusqu'à `game_completed` (fin naturelle, #156) | oui | 2 à 14 |

Remarques :
- La tranche 14 doit précéder tout jeu à dix buzzers physiques (`DEBTS.md`, dette B reformulée).
- La tranche 6 ne change aucun comportement : seule la sortie du registre de la fermeture de `wsRoute` et l'ajout de `connectedAt`.
- Une exception levée par le pilotage de l'admin ferme aujourd'hui sa socket en `1011` (`ws-route.ts`, `handleMessage`) : la tranche 7 l'a inscrit (`DEBTS.md`, #129) ; condition de réouverture : la tranche 3, premier pilotage qui peut lever.
- La tranche 15 ne passe pas par `PUT OPEN → COMPLETED` (#121) : `PUT` n'existe pas ; la partie se termine à sa dixième question (#156). Le smoke ne peut donc pas se limiter à REST : il joue la partie par WebSocket jusqu'à `game_completed`.
- Les nouveaux dossiers `quizzes/` et `games/` se nomment dans `.dependency-cruiser.cjs` (décision #103) : ce nom est un geste de conception, à faire dans la tranche qui crée le dossier.
