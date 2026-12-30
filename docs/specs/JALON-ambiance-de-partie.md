# Jalon — ambiance de partie (hub)

> **Datation** : relevé du HEAD `7295620` (main, 2026-12-06). Le réel fait foi : re-confronter le code avant chaque tranche.
> Document de cadrage, pas une US : il ne crée aucun CA. Il dit quels CA d'US-010 et d'US-014 sont nécessaires pour que le hub annonce le début d'une partie et affiche le classement à la demande du maître, lesquels sont repoussés, et dans quel ordre les livrer côté hub. Suite de `JALON-preparer-ses-quiz.md` (terminé). Cadrage d'Olivier du 2026-12-06 (synthèse : `cadrage-jalons-2026-12-06.md`), contrat des messages précisé dans la session `docs(specs)` du hub.

## Objectif

Une soirée de bout en bout avec **un seul buzzer** (un seul CrowPanel) : le maître crée la partie, démarre, et chaque buzzer connecté voit l'écran de présentation (`start-05` côté firmware) ; il lance la première question quand il veut ; entre deux questions il peut montrer le classement (`rank-01`) aux buzzers et à Angular. Effet « jeu télé », sans rien changer au déroulement d'une question.

Deux messages du hub, aucun nouvel état de partie :
- `game_started`, émis à `POST /api/v1/games/:id/start`, **sans enchaîner** sur la première question (le maître la lance par `trigger_title`, qui existe) ;
- `intermediate_ranking`, émis sur `trigger_intermediate_ranking` du maître, entre deux questions seulement.

Et, en première tranche de code, le `PATCH` de statut d'une partie (US-010 CA-36), pour solder l'écart relevé le 2026-12-06 : une partie ne devenait `COMPLETED` que par le pilotage en direct.

**Tout le reste est repoussé après le jalon** (§ 4 et `DEBTS.md`, section `jalon (JALON-ambiance-de-partie.md)`).

## Règle entre l'ordre numérique et le jalon

Comme pour les jalons précédents : les US sont livrées par **tranches** (une session, une PR, un titre de commit), dans l'ordre du § 3. Une US n'est donc pas finie à la fin du jalon : ses CA repoussés sont inscrits dans `DEBTS.md` avec leur condition de réouverture. Aucun CA existant n'est supprimé ni renuméroté ; CA-69 s'ajoute à US-010.

## 1. US candidates

État du code au HEAD `7295620` : `ws-route.ts` traite `trigger_title`, `trigger_choices`, `trigger_correction`, `trigger_next_question`, `validate_answer`, `invalidate_answer`, `answer`, `buzz` ; ni `game_started` ni `intermediate_ranking` ni `trigger_intermediate_ranking` n'existent dans `src/` (`incoming-message.ts` ignore ce dernier comme un type inconnu). `POST /api/v1/games/:id/start` (`DefaultGameService.startGame`) assigne les buzzers puis répond, sans rien émettre. `game-route.ts` ne sert ni `PUT` ni `PATCH` sur `/api/v1/games/:id` (`Allow` : `GET, DELETE`). `RankedParticipant` (`ranking.ts`) ne porte pas `participant_order`.

| US | Verdict | CA nécessaires | CA repoussés | Raison |
|---|---|---|---|---|
| US-010 `PATCH` du statut | **Nécessaire, amendée** | CA-36, 42, 43 (amendé), 44, 45, 46 | CA-37 à 41 (participants individuels, `quiz_id`) ; `PUT` (CA-22 à 35) | Solde l'écart CA-36 avant d'ajouter des messages (Q7). Sans CA-37 à 41, un corps `participants` ou `quiz_id` répond `400 UNKNOWN_FIELDS`. |
| US-010 démarrage | **Nécessaire, amendée** | CA-61 (réécrit : `game_started`, pas `game_state_sync`), CA-69 (nouveau) | CA-61 pour `game_state_sync` | Le firmware attend `game_started` (US-FW-019 CA-2) ; la condition de réouverture de #162 est remplie. |
| US-014 classement à la demande | **Nécessaire, amendée** | CA-1 à 14, 16 à 21 (CA-1, 2, 3, 4, 10, 12 amendés) | CA-15 (reprise après crash) | Le calcul existe (`rankParticipants`, `participantScores`) ; manque le déclencheur et la diffusion. |
| US-013 résultats, `game_end` | Repoussée (lot B) | | tous | `game_completed` fait la fin de partie (#120). |
| US-016 médias, `question_media` | Repoussée (lot C) | | tous | CrowPanel Advanced (flash 16 Mo) d'abord. |

## 2. Décisions du jalon

Q1 à Q7 tranchées par Olivier au cadrage du 2026-12-06 ; #186 par Olivier (2026-12-06) ; les deux autres choix de contrat de cette session (#184, #185) sur la recommandation de l'agent à défaut de réponse contraire d'Olivier. Détail, options écartées et conditions de réouverture : `docs/decisions/DECISIONS.md`.

| # | Décision | Specs modifiées |
|---|---|---|
| #183 | `game_started` : message du hub à tous les buzzers connectés au `POST /start`, après l'assignation ; il n'enchaîne pas sur la première question et n'est jamais rejoué | US-010 CA-61, CA-69, format |
| #184 | `game_started` porte `quiz_name`, `question_count`, `player_count` ; `player_count` = nombre de participants de la partie ; `participant_name` ajouté par #298 | US-010 CA-69, format |
| #185 | `intermediate_ranking` à la demande du maître, seulement entre deux questions (`OPEN`, `QUESTION_CLOSED`) ; ailleurs `INVALID_STATE` | US-014 CA-1, 2, 4, 13 |
| #186 | Chaque ligne du classement porte `participant_order` et `buzzer_username` (le buzzer assigné, `null` sans buzzer) : un buzzer reconnaît sa ligne par son `username` ; le message est identique pour tous (choix d'Olivier, 2026-12-06) | US-014 CA-3, 10, 12, format |
| #187 | `PATCH /games/:id` livre le statut seul vers `COMPLETED` ; participants et `quiz_id` repoussés (`400 UNKNOWN_FIELDS` d'ici là) ; aucune notification WebSocket | US-010 CA-36, 42, 43 |
| #188 | Ordre des tranches, smokes et repoussés | ce document |

## 3. Tranches ordonnées

Une ligne par tranche, une PR chacune. « Smoke » : `non` = prouvé par tests sur le serveur assemblé (`game-routes-server.test.ts` et les tests WebSocket sur le serveur réel) ; à confirmer au temps (b) de chaque tranche.

| # | Titre de commit | Type | CA visés | Smoke | Dépend de |
|---|---|---|---|---|---|
| 1 | `docs(specs): frame the game ambiance milestone on the hub` | docs | ce document, #183 à #188 | non | |
| 2 | `feat(games): update a game with PATCH` (livrée, #189) | feat | US-010 CA-36, 42, 43, 44, 45, 46 | non | 1 |
| 3 | `feat(websocket): announce the game start to the buzzers` (livrée, #190) | feat | US-010 CA-61, CA-69 | non | 1 |
| 4 | `feat(websocket): send the intermediate ranking on demand` (livrée, #191) | feat | US-014 CA-1 à 14, 16 à 21 | non | 1 |
| hors lot | `test(websocket): read the admin sync after a quiz or game delete` | test | #178 (aucun CA) | non | |

Angular (boutons « Lancer la première question » et « Afficher le classement ») et firmware (`start-05`, `rank-01`) attendent les tranches 3 et 4.

## 4. Repoussés

| Point | Condition de réouverture |
|---|---|
| `game_end`, `rank-03`, écrans de fin (lot B) | Suite directe du jalon |
| `question_media`, médias (lot C) | CrowPanel Advanced et décision de format |
| Plusieurs vrais buzzers | Un deuxième CrowPanel |
| Classement intermédiaire automatique | Un maître qui oublie le bouton |
| `participant_order` dans `game_completed` et `question_result_summary` | Un client qui y reconnaît sa ligne (lot B) |
| `game_started` rejoué à la reconnexion | Un buzzer qui manque l'écran de présentation |
| `game_completed` émis par `PATCH` | Lot B |

## 5. Points sans CA, tranchés d'office (constats reportés)

- **`PATCH` d'une partie en cours** : le statut passe à `COMPLETED` en base, comme le fait le pilotage ; le hub n'émet rien (US-010 § Périmètre : notifications WebSocket hors US) et le pilote relit le statut de la partie active en base à chaque message (`games.getActive()`), si bien qu'une partie `COMPLETED` n'est plus pilotée. Écrit tel quel (le comportement le plus simple), contrôlé par la tranche 2, livrée (décision #189) : un test du hub assemblé montre qu'après le `PATCH` ni les buzzers ni l'admin ne reçoivent rien et qu'un `trigger_title` du maître répond `INVALID_STATE`.
- **`game_started` sans buzzer connecté** : rien n'est envoyé, le démarrage répond `200` comme aujourd'hui.
- **`trigger_intermediate_ranking` d'un buzzer** : ignoré en `not_permitted_for_role` et journalisé par `messageIgnored`, comme tout message d'un mauvais rôle (US-014 CA-17).
