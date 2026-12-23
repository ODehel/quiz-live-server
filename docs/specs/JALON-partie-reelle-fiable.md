# Jalon — partie réelle fiable du hub

> **Datation** : relevé du HEAD `96e8e50` (main, 2026-12-03). Le réel fait foi : re-confronter le code avant chaque tranche.
> Document de cadrage, pas une US : il ne crée aucun CA. Il dit quels CA de US-015, US-019 et US-021 sont nécessaires pour qu'une partie réelle survive à une coupure, à un rechargement d'Angular, à un buzzer mort et à l'expiration d'un jeton, lesquels sont repoussés, et dans quel ordre les livrer. Suite de `JALON-premiere-partie-jouable.md` (terminé).

## Objectif

Une partie jouée avec les vrais clients (Angular, un ou plusieurs buzzers) tient quand :
- Angular est rechargé ou reconnecté en pleine partie, ou après la fin de la partie : il retrouve l'état (statut, question, scores, buzzers, classement final) ;
- un buzzer se reconnecte en pleine partie : il sait qu'une partie est en cours ;
- un buzzer disparaît sans fermer sa connexion : le hub le détecte et le retire du registre ;
- le jeton d'un client expire : le client est prévenu, renouvelle sa session sans coupure ; sans renouvellement, la session est fermée en `4002`.

**Tout le reste est repoussé après le jalon** (liste dans `DEBTS.md`, section `jalon`). La reprise après crash du hub (US-019 CA-1 à 9 et 21 à 23) était repoussée par décision d'Olivier du 2026-12-03 ; elle est livrée le 2026-12-23 (décision #276).

## Règle entre l'ordre numérique et le jalon

Comme pour le premier jalon : les US sont livrées par **tranches** (une session, une PR, un titre de commit), dans l'ordre de valeur du tableau § 3 et non dans l'ordre numérique (019, puis 015, puis 021). Une US n'est donc pas finie à la fin du jalon : ses CA repoussés sont inscrits dans `DEBTS.md` avec leur condition de réouverture. Aucun CA existant n'est supprimé ni renuméroté. Les CA de couverture (US-015 CA-13, US-019 CA-26, US-021 CA-22) ne se livrent pas par tranche : la couverture relève de la méthode TDD (#54).

## 1. US candidates

État du code au HEAD `96e8e50` : `ws-route.ts` traite `auth`, `request_game_state` (réponse réduite à `connected_buzzers`, des chaînes depuis #158) et le pilotage ; aucun message poussé à l'authentification en dehors de `auth_success`, `buzzer_connected` à l'admin et `all_answered` ; ni ping, ni timer de jeton ; `4002` n'existe qu'à l'authentification initiale ; le registre porte `{sub, ws, role, username, connectedAt}` sans `exp` ni timer ; le `Scheduler` est à usage unique (`setTimeout`), sans `unref` ; l'état d'une partie vit en base (statut, index, participants, `GPA_BUZZER_SUB`, scores) et dans la mémoire du pilote (`question`, `speed`, dont `started_at`, non persisté) ; `getActive()` ignore les parties `COMPLETED` et `IN_ERROR` ; rien ne pose `IN_ERROR`.

| US | Verdict | CA nécessaires | CA repoussés | Raison |
|---|---|---|---|---|
| US-019 reprise (partie « sync ») | **Nécessaire, à amender** | CA-10 (amendé), 11, 12, 13 (amendé : `remaining_seconds`), 14 (amendé : `buzzer_username`, `ranking`), 15 (réécrit : `COMPLETED` et `IN_ERROR` synchronisés, `PENDING` non), 16 à 20 | CA-24, 25 (journaux, avec US-022) | Angular perd l'état et le classement final au rechargement ; un buzzer reconnecté ne sait rien de la partie. |
| US-019 reprise après crash | Repoussée (décidé) | | CA-1 à 9, 21 à 23 | Aucun code `GAME_RECOVER*`. Sortie actuelle : `DELETE` de la partie (#157). Réouverture : un redémarrage du hub en pleine partie réelle que le maître refuse d'abandonner. |
| US-019 couverture | Méthode (#54) | | CA-26 | Ne se livre pas par tranche. |
| US-015 heartbeat | **Nécessaire** | CA-1 à 12 | | Un buzzer mort que le hub croit connecté reste un joueur requis (#133, #134, #144) et occupe un slot. |
| US-015 couverture | Méthode (#54) | | CA-13 | Les timers sont déjà injectables (`Scheduler`). |
| US-021 refresh du jeton | **Nécessaire** | CA-1 à 12, 14, 15, 18 (voir constat), 19, 20, 21 | CA-13, 16, 17 | Une session WebSocket ne s'arrête aujourd'hui jamais, jeton expiré ou non ; Angular et le firmware sont prêts (jamais observés sur un vrai hub). |
| US-021 couverture | Méthode (#54) | | CA-22 | |
| US-010 CA-61 | Repoussé | | CA-61 (émission de `game_state_sync` à `/start`) | Angular lit la réponse de `/start`, le firmware n'attend aucun message de démarrage. Réouverture : un client qui doit être prévenu du démarrage sans l'avoir demandé. |
| US-011 CA-35, 36 ; US-012 CA-29, 30 | Repoussés (#154) | | `IN_ERROR` et retry x3 | Aucun émetteur d'`IN_ERROR` dans le jalon ; le sync sait le lire. Réouverture : une sauvegarde qui échoue en jeu réel. |

CA déjà couverts par le code : US-019 CA-10 et CA-16 (aucun sync n'est envoyé aujourd'hui), CA-20 ; US-015 CA-9, 10, 11 (le handler `close` retire du registre et recompte, une fois l'événement émis) ; US-021 CA-8 (le handler `close` libère le slot), CA-20, CA-21 pour un message.

## 2. Décisions du jalon

Tranchées avec Olivier le 2026-12-03, toutes sur la recommandation de l'agent. Détail, options écartées et conditions de réouverture : `docs/decisions/DECISIONS.md`.

| # | Décision | Specs modifiées |
|---|---|---|
| #161 | Sync d'une partie terminée : à l'authentification de l'admin et sur `request_game_state`, quand aucune partie active n'existe et que la dernière partie est `COMPLETED` ou `IN_ERROR` ; `ranking` pour `COMPLETED` ; aucun émetteur d'`IN_ERROR` | US-019 CA-10, 15 ; VISION |
| #162 | Contenu du sync : `remaining_seconds` pour une SPEED, `buzzer_username` par participant ; sync sans `started_at` après un redémarrage ; double sync inoffensif ; CA-61 repoussé | US-019 CA-13, 14, format ; US-010 CA-61, CA-68 |
| #163 | `game_resumed` : aussi à un buzzer sans siège (`cumulative_score: 0`) ; rien après un `auth_refresh` réussi qu'un `auth_success` seul | US-019 CA-17 à 20 ; US-021 CA-11 |
| #164 | Heartbeat du CDC tel quel (30 s x 3) ; fermeture `close(1000)` puis `terminate()` ; journaux ; nettoyage avant le `return` du `close` ; callbacks gardés | US-015 CA-7 à 10, 12, journaux |
| #165 | Jeton : délai borné au plafond de `setTimeout`, `exp` revérifié à l'échéance ; `JWT_EXPIRATION <= 300` : envoi immédiat ; constats d'office sur `auth_refresh` | US-021 CA-1, 5, 11, 12 à 18, `error-codes.md` |
| #166 | Ordre des tranches et CA repoussés avec leur condition de réouverture | ce document, `DEBTS.md` |
| #220 | **Amendement hors jalon (2026-12-12)** : rejeu de la question courante et de l'état personnel à un buzzer qui s'authentifie, après `game_resumed` ; amende #163 (« ni rejeu de `question_result`, de titre ou de propositions »). Spécifié par `docs(specs)` ; livré par `feat(websocket): replay the current question to a reconnecting buzzer` (#221) hors `question_result`, puis par `feat(websocket): replay the question result to a reconnecting buzzer` (#222) | US-019 CA-17, 18, 27 à 40 ; US-011, US-012, US-009 |

## 3. Tranches ordonnées

Une ligne par tranche, une PR chacune. « Smoke » : `oui` = un bloc PowerShell 7 lancé par Olivier ; `non` = prouvé par tests sur le serveur assemblé ou le processus réel.

| # | Titre de commit | Type | CA visés | Smoke | Dépend de |
|---|---|---|---|---|---|
| 1 | `docs(specs): frame the second milestone on the hub` | docs | ce document, #161 à #166 | non | (cette PR) |
| 2 | `refactor(websocket): extract the session of a connection from the route` | refactor | aucun, comportement inchangé ; aucune couche ni dossier nouveau (#103) | non : tests existants inchangés | 1 |
| 3 | `feat(websocket): answer a game state request with the state of the active game` | feat | US-019 CA-11 à 14 (réponse à `request_game_state`, #162) | non : prouvé sur le hub assemblé | 2 |
| 4 | `feat(websocket): send the game state to the admin when it authenticates` | feat | US-019 CA-10 à 12 | oui : rechargement d'Angular réel en pleine partie, jamais observé | 3 ; Angular 4b (code) |
| 5 | `feat(websocket): tell a buzzer that the game is in progress when it authenticates` | feat | US-019 CA-16 à 20 (#163) | oui : buzzer réel coupé puis reconnecté, écran « Partie en cours » jamais vu | 3 |
| 6 | `feat(websocket): send the state of a finished game to the admin` | feat | US-019 CA-15 (#161) ; `IN_ERROR` prouvé sur base préparée | non : prouvé sur le hub assemblé ; Angular le constate au smoke de la tranche 4 | 3 ; Angular 4b (code) |
| 7 | `feat(websocket): close a connection that stops answering pings` | feat | US-015 CA-1 à 12 (#164) | oui : attente réelle d'environ 2 minutes et pong d'un ESP32, aucun test ne les prouve | 2 |
| 8 | `feat(websocket): warn a client before its token expires` | feat | US-021 CA-1 à 4, 19 (#165) | non : un hub réel lancé avec `JWT_EXPIRATION=301` prouve l'envoi en environ 1 s | 2 |
| 9 | `feat(websocket): renew the token of a connection without closing it` | feat | US-021 CA-10, 11, 12, 14, 15 (#163, #165) | oui : Angular et firmware réels, jamais observés sur un vrai hub | 8 |
| 10 | `feat(websocket): close a connection whose token expired` | feat | US-021 CA-5 à 9 (#165) | non : `JWT_EXPIRATION=1` sur le processus réel prouve `4002` en quelques secondes | 9 |

État au 2026-12-05 (numéros de PR GitHub, décisions entre parenthèses) : toutes les tranches sont livrées. Les tranches 2 (#313), 3 (#315, décision #167), 4 (#316, #168), 6 (#317, #169), 5 (#318, #170), 7 (#319, #164), 8 (#321, #171) et 9 (#322, #172) sont fusionnées ; la tranche 10 est livrée par sa PR (décision #173), prouvée sur un hub réel lancé avec `JWT_EXPIRATION=1` (`token_expired` puis fermeture `4002`) et sur un `Scheduler` piloté, sans smoke. Les smokes des tranches 4 (rechargement d'Angular réel), 5 (buzzer réel coupé puis reconnecté), 7 (attente réelle d'environ 2 minutes, pong d'un ESP32) et 9 (refresh sur Angular et firmware réels) sont validés par Olivier (confirmation du 2026-12-05). Le lot est épuisé.

Remarques :
- Les tranches 3 à 6 partagent une lecture de l'état de la partie (pilote et dépôt) : la tranche 3 la crée.
- La tranche 10 ne doit venir qu'après la tranche 9 prouvée sur clients réels : sans refresh qui marche, elle introduirait une coupure à une heure qui n'existe pas aujourd'hui. Condition levée : le smoke de la tranche 9 sur Angular et firmware réels est validé par Olivier (confirmation du 2026-12-05).
- Les tranches 4 (smoke) et 6 (constatation côté Angular) dépendent du **code** de la tranche Angular 4b fusionnée, `chore(game-state): reopen the final ranking from a full game_state_sync and ignore an active game` (décision Angular #191) : un sync `COMPLETED` y pose statut et classement, un sync actif non `PENDING` y est ignoré. Sa SPEC seule (Angular #121, fusionnée) ne suffit pas : son code reste à faire, après la tranche Angular 2. Avant elle, le smoke de la tranche 4 ne peut pas constater le rechargement d'Angular ni la tranche 6 le classement final. Le code du hub (tranches 3 à 6) n'en dépend pas et peut être fusionné avant.
- La tranche 7 est indépendante des tranches 3 à 6.
- La tranche 2 est un refactor préalable : `ws-route.ts` (380 lignes, une seule fermeture) recevrait heartbeat, jetons et sync, sous la garde de complexité 8. Elle peut être écartée à la porte 1 de la session si la route reste lisible.
- Aucune tranche ne pose `IN_ERROR` : la tranche `feat(games)` des retry et de `IN_ERROR` est repoussée avec US-011 CA-35 et CA-36.
- Les nouveaux fichiers vivent sous `src/websocket/` et `src/games/`, déjà nommés dans `.dependency-cruiser.cjs` : aucun dossier de plus.
