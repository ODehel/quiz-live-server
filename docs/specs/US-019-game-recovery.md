# US-019 — Reprise de partie après crash serveur

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **je veux** que le serveur reprenne automatiquement une partie interrompue au redémarrage, et que les clients reconnectés reçoivent l'état courant de la partie,
> **afin de** poursuivre une partie sans avoir à la recréer manuellement après un crash ou une coupure réseau.

---

## ✅ Critères d'acceptance

> **Jalon « partie réelle fiable » ([JALON-partie-reelle-fiable.md](JALON-partie-reelle-fiable.md), décisions #161 à #166).** Aucun CA n'est supprimé ni renuméroté.
> - **Livrés le 2026-12-23 (décision #276) par `feat(games): recover the game left in a question at startup`** : CA-1 à CA-9 et CA-21 à CA-23 (reprise au démarrage après un crash). Constats d'office dans la décision #276 et `DEBTS.md` : le décompte comptait les questions dont des réponses sont enregistrées (`COUNT(DISTINCT GAA_QUESTION_ID)`), si bien qu'une SPEED sans gagnant, qui n'en laisse aucune, se rejouait ; **corrigé le 2026-12-24 (décision #279)** : la reprise lit le statut et l'indice de la partie ; une partie reprise en `QUESTION_CLOSED` sur la dernière question rouvrait à un indice sans question (`NO_MORE_QUESTIONS` au titre) ; **corrigé le 2026-12-24 (décision #281)** : elle reste fermée sur cette question.
> - **Autres** : CA-24 (journal de `game_state_sync`) et CA-25 (journal de `game_resumed`) sont livrés (décisions #262 et #263) ; CA-26, critère de couverture, est retiré (décisions #54 et #320).
> - **Livrés par le jalon** : CA-10 à CA-20, amendés ci-dessous (voir « Précisions du jalon »).
>
> **Amendée le 2026-12-12 (décision #220, `docs(specs): specify replaying the current question to a reconnecting buzzer`, choix d'Olivier).** CA-17 et CA-18 sont amendés, CA-27 à CA-40 sont ajoutés (aucun CA renuméroté) : un buzzer qui s'authentifie en pleine partie reçoit, après `game_resumed`, le rejeu de la question courante et de son état personnel. **Livrés le 2026-12-12 (décision #221) par `feat(websocket): replay the current question to a reconnecting buzzer`** : CA-17, CA-18, CA-27 à CA-33 et CA-36 à CA-40, hors `question_result`. **Livrés le 2026-12-12 (décision #222) par `feat(websocket): replay the question result to a reconnecting buzzer`** : CA-34, CA-35 et la part `question_result` de CA-37 et CA-38 ; en `QUESTION_CLOSED`, un buzzer avec siège reçoit, après `game_resumed`, son `question_result`. Les passages « Pas de rejeu » des Précisions du jalon et « Pas de retransmission des événements manqués » sont amendés en conséquence. **Amendée le 2026-12-14 (décision #233, choix d'Olivier)** : CA-28, CA-38 et CA-40 sont amendés, CA-41 à CA-48 sont ajoutés : un buzzer qui s'authentifie en `OPEN` reçoit, après `game_resumed`, le dernier `question_media` annoncé pour la question à venir. **Livrés le 2026-12-14 (décision #234) par `feat(websocket): replay the question media to a reconnecting buzzer`** : CA-41 à CA-48, et la part média de CA-27, CA-28, CA-38 et CA-40.

### Reprise au démarrage du serveur

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Au démarrage, aucune partie n'est en statut intermédiaire (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) | Le serveur démarre normalement sans modification en base — log `INFO GAME_RECOVERY_NONE` |
| CA-2 | Au démarrage, une partie est trouvée en statut intermédiaire | Le serveur calcule l'indice de la première question non terminée (CA-3 : indice courant de la partie, plus un en `QUESTION_CLOSED` ; **réécrit, décision #279** : plus de COUNT dans `T_GAME_ANSWER_GAA`), met à jour `GAM_STATUS = 'OPEN'` et `GAM_CURRENT_QUESTION_INDEX` = cet indice, puis log `INFO GAME_RECOVERED` |
| CA-3 | La question interrompue (celle dont les scores ne sont pas persistés) est toujours rejouée depuis le début | `GAM_CURRENT_QUESTION_INDEX` pointe sur la question suivant la dernière complètement terminée. **Précisé (décision #279)** : une question est terminée quand la partie est en `QUESTION_CLOSED`, qu'elle ait enregistré des réponses ou non (une SPEED sans gagnant n'en enregistre aucune). La partie rouvre donc à son indice courant, plus un en `QUESTION_CLOSED` ; en `QUESTION_TITLE`, `QUESTION_OPEN` ou `QUESTION_BUZZED`, la question courante est rejouée. **Précisé (décision #281)** : en `QUESTION_CLOSED`, si le quiz n'a pas de question après l'indice courant (dernière question corrigée), la partie n'est pas rouverte : elle reste `QUESTION_CLOSED` à son indice, le journal `GAME_RECOVERED` porte cet indice comme `new_question_index`, et le maître passe à la suite, ce qui termine la partie (`COMPLETED`) |
| CA-4 | Aucune question n'a encore été terminée au moment du crash (première question interrompue : indice courant à 0, partie hors `QUESTION_CLOSED` ; **réécrit, décision #279**) | `GAM_CURRENT_QUESTION_INDEX = 0`, `GAM_STATUS = 'OPEN'` — la première question sera rejouée |
| CA-5 | Une partie est trouvée en statut `IN_ERROR` au démarrage | Le serveur ne tente aucune restauration — la partie reste en `IN_ERROR`, aucun log de reprise |
| CA-6 | Une partie est trouvée en statut `PENDING` au démarrage | Le serveur ne la modifie pas — elle reste `PENDING`, le maître du jeu reprend normalement |
| CA-7 | Une partie est trouvée en statut `COMPLETED` au démarrage | Le serveur ne la modifie pas |
| CA-8 | La logique de reprise s'exécute **avant** que le serveur HTTP et WebSocket commence à accepter des connexions | Aucun client ne peut se connecter sur un état incohérent |
| CA-9 | La mise à jour en base est effectuée dans une transaction atomique | En cas d'échec SQLite, le serveur log `ERROR GAME_RECOVERY_FAILED` et continue son démarrage sans modifier l'état |

### Synchronisation d'Angular à la reconnexion

| # | Critère | Résultat attendu |
|---|---|---|
| CA-10 | Angular se reconnecte (rôle `admin`) alors qu'aucune partie active n'existe (`OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) **et que la dernière partie n'est ni `COMPLETED` ni `IN_ERROR`** (aucune partie, ou aucune partie terminée à synchroniser : décision #161) | Aucun message de synchronisation envoyé |
| CA-11 | Angular se reconnecte (rôle `admin`) alors qu'une partie est en statut `OPEN` | Le serveur envoie `game_state_sync` à Angular immédiatement après `auth_success` — sans `started_at` ni `time_limit` |
| CA-12 | Angular se reconnecte alors qu'une partie est en statut `QUESTION_TITLE` ou `QUESTION_CLOSED` | Le serveur envoie `game_state_sync` à Angular sans `started_at` ni `time_limit` |
| CA-13 | Angular se reconnecte alors qu'une partie est en statut `QUESTION_OPEN` ou `QUESTION_BUZZED` | Le serveur envoie `game_state_sync` à Angular avec `started_at` et `time_limit` pour permettre le recalcul du temps restant côté Angular. **Question SPEED** : il porte aussi `remaining_seconds` (décision #162), le chrono d'une SPEED étant suspendu en `QUESTION_BUZZED` et repris après une invalidation (US-012, décision #143) : la formule `time_limit - (now - started_at)` ne vaut que pour une MCQ. **Amendé (décision #305)** : une MCQ porte aussi `remaining_seconds`, calculé à l'horloge du hub, arrondi au supérieur, `0` une fois le chrono fini : Angular n'a plus à comparer `started_at` à l'horloge de son poste |
| CA-14 | Le message `game_state_sync` contient `game_id`, `status`, `question_index`, `quiz_id`, la liste des participants avec leur score cumulé **et leur `buzzer_username`** (`null` pour un participant sans buzzer, décision #162) et la liste `connected_buzzers` (usernames des buzzers actuellement connectés) | Données calculées à partir de `T_GAME_GAM`, `T_GAME_PARTICIPANT_GPA`, `T_GAME_ANSWER_GAA` et du registre WebSocket en mémoire. **Amendé (décision #305)** : pour l'admin, s'y ajoute l'avancement de la question (CA-55 à CA-58) |
| CA-15 | **Réécrit (décision #161).** Une partie `PENDING` n'entraîne pas l'envoi d'un `game_state_sync` (c'est une partie active, décision #117). Quand aucune partie active n'existe et que la dernière partie (`ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC`) est `COMPLETED` ou `IN_ERROR`, Angular reçoit son `game_state_sync` complet, à l'authentification et sur `request_game_state` | Pour `COMPLETED`, le sync porte `ranking` (même forme, même tri et mêmes ex æquo que `game_completed`, décision #136). Le hub pose `IN_ERROR` depuis #277 (retry x3, US-011 CA-36) : le sync le lit |

### Synchronisation d'un buzzer à la reconnexion

| # | Critère | Résultat attendu |
|---|---|---|
| CA-16 | Un buzzer se reconnecte (rôle `buzzer`) alors qu'aucune partie active n'existe | Aucun message de synchronisation envoyé |
| CA-17 | Un buzzer se reconnecte alors qu'une partie est active (`OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) | Le serveur envoie `game_resumed` au buzzer immédiatement après `auth_success` (initial) : jamais après l'`auth_success` d'un `auth_refresh` (US-021 CA-11, décision #163). Un buzzer sans siège le reçoit aussi (décision #163). **Amendé le 2026-12-12 (décision #220)** : `game_resumed` n'est plus seul. Quand la partie est dans un état de question (CA-28 à CA-38), le même buzzer reçoit ensuite, dans l'ordre de CA-27, le rejeu de la question courante et son état personnel ; `game_resumed` reste le premier message de synchronisation et ne change pas |
| CA-18 | Le message `game_resumed` contient `question_index`, `cumulative_score` (score cumulé du buzzer concerné calculé depuis `T_GAME_ANSWER_GAA`) et `status` | Chaque buzzer ne reçoit que son propre score cumulé. **Amendé le 2026-12-12 (décision #220)** : `game_resumed` ne porte toujours ni titre, ni propositions, ni résultat, ni chrono : ils sont dans les messages d'origine rejoués (CA-28 à CA-38), pas dans `game_resumed`, dont le format (`question_index`, `cumulative_score`, `status`) est inchangé. **Amendé (décision #298)** : il porte aussi `participant_name`, le nom du participant du buzzer, `null` pour un buzzer sans siège (CA-19) |
| CA-19 | Un buzzer se reconnecte et n'a encore marqué aucun point (`T_GAME_ANSWER_GAA` vide pour ce participant), ou n'a pas de participant dans la partie (buzzer sans siège, décision #163) | `cumulative_score: 0` dans `game_resumed` |
| CA-20 | Une partie en statut `IN_ERROR`, `PENDING` ou `COMPLETED` n'entraîne pas l'envoi d'un `game_resumed` | Le buzzer ne reçoit aucun message de synchronisation pour ces statuts. **Amendé (décision #300)** : pour `COMPLETED`, il reçoit `game_completed` seul (CA-54) |

### Logging

| # | Critère | Résultat attendu |
|---|---|---|
| CA-21 | Reprise réussie au démarrage | Log `INFO GAME_RECOVERED` avec `game_id`, `old_status`, `new_question_index` |
| CA-22 | Aucune partie à reprendre au démarrage | Log `INFO GAME_RECOVERY_NONE` |
| CA-23 | Échec de la mise à jour en base lors de la reprise | Log `ERROR GAME_RECOVERY_FAILED` avec `game_id` et détail de l'erreur |
| CA-24 | Envoi de `game_state_sync` à Angular | Log `INFO GAME_STATE_SYNC_SENT` avec `game_id` et `status`. Livré (décision #262) : un journal par `game_state_sync` envoyé qui nomme une partie, à l'admin comme à un buzzer ; la réponse sans partie (partie absente ou `PENDING`, CA-15) n'en écrit aucun. |
| CA-25 | Envoi de `game_resumed` à un buzzer | Log `INFO GAME_RESUMED_SENT` avec `game_id` et `username`. Livré (décision #263) : un journal par `game_resumed` envoyé à l'authentification initiale d'un buzzer, avec ou sans siège ; `username` est celui du buzzer ; rien sans partie à reprendre (absente ou `PENDING`), pour l'admin, ni à un `auth_refresh` |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-26 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-26.

### Rejeu de la question courante à un buzzer qui s'authentifie (décision #220)

> **Livré (décision #221)** par `feat(websocket): replay the current question to a reconnecting buzzer` : CA-27 à CA-33 et CA-36 à CA-40, hors `question_result`. **Livré (décision #222)** par `feat(websocket): replay the question result to a reconnecting buzzer` : CA-34, CA-35, et la part `question_result` de CA-37 et CA-38. Ces critères amendent CA-17 et CA-18 sans les remplacer. Ce sont les **messages d'origine** (mêmes `type`, mêmes champs) qui sont rejoués, envoyés au seul buzzer qui s'authentifie ; aucun message nouveau, aucun code d'erreur nouveau. « Siège » : le buzzer est assigné à un participant de la partie (US-010 CA-65).

| # | Critère | Résultat attendu |
|---|---|---|
| CA-27 | **Déclencheur et ordre.** À l'authentification initiale d'un client de rôle `buzzer`, quand `game_resumed` est envoyé (CA-17), le hub rejoue ensuite la question courante selon CA-28 à CA-38 et, en `OPEN`, le dernier média annoncé selon CA-41 à CA-48 | Ordre des messages reçus par le buzzer : `auth_success`, `game_resumed`, le rejeu (CA-28 à CA-38), puis `token_expiring_soon` s'il est dû (l'annonce est complète avant les échéances du jeton, décision #259) ; `buzzer_connected` part à l'admin après le rejeu, avant ces échéances. Un `auth_refresh` réussi ne rejoue rien (US-021 CA-11, décision #163). Un remplacement en `4004` du même `sub` est une authentification initiale : rejeu complet. L'admin ne reçoit jamais de rejeu |
| CA-28 | Partie `OPEN` (entre deux questions) | Rien de plus que `game_resumed` : ni titre ni résultat. **Amendé le 2026-12-14 (décision #233)** : si le maître a annoncé un média de la question à venir (US-016 CA-41 à CA-43), le buzzer reçoit en plus ce média (CA-41 à CA-48) ; ni titre ni résultat dans tous les cas |
| CA-29 | Partie `QUESTION_TITLE` | `question_title` (`question_index`, `question_type`, `title`, `time_limit`) |
| CA-30 | Partie `QUESTION_OPEN`, question MCQ | `question_title` puis `question_choices` (`question_index`, `choices`, `started_at`, `time_limit`, plus `remaining_seconds`, CA-33) |
| CA-31 | Partie `QUESTION_OPEN`, question SPEED | `question_open` (`question_index`, `question_type`, `title`, `started_at`, `time_limit`, plus `remaining_seconds`, CA-33), qui porte déjà le titre : pas de `question_title` |
| CA-32 | Partie `QUESTION_BUZZED` (SPEED) | `question_open` (CA-31) puis l'état de buzz (CA-36) |
| CA-33 | **Chrono des messages de question ouverte rejoués** (`question_choices`, `question_open`) | `started_at` et `time_limit` sont ceux d'origine ; `remaining_seconds` est calculé par le hub à l'envoi, entier arrondi au supérieur (décision #152), pour MCQ et SPEED. MCQ dont le chrono est expiré : `remaining_seconds: 0`. Le chrono SPEED est suspendu en `QUESTION_BUZZED` (comme `game_state_sync`, CA-13) : `remaining_seconds` y est celui du moment du buzz. `question_title` rejoué porte ses seuls champs d'origine |
| CA-34 | Partie `QUESTION_CLOSED`, buzzer avec siège | `question_result` du participant du buzzer, reconstruit depuis la base et le quiz (CA-35), renvoyé **même si le buzzer l'a déjà reçu** (idempotent). Ni titre ni propositions rejoués |
| CA-35 | Contenu du `question_result` rejoué | **MCQ** : `correct_answer`, `player_answer` (celle enregistrée, `null` sans réponse), `correct`, `points_earned`, `cumulative_score`. **SPEED** : `correct_answer` (texte tel que la question le stocke), `correct`, `points_earned`, `cumulative_score` (pas de `player_answer`) ; le gagnant garde ses points, les perdants sont recalculés : `correct: false`, `points_earned: 0`, avec leur cumul courant. Même forme que le message d'origine (US-011 CA-25, US-012) |
| CA-36 | **État personnel minimal**, envoyé après le rejeu de la question | MCQ déjà répondu : `answer_received`. SPEED dont le buzzer a été invalidé : `buzz_invalidated`. SPEED en `QUESTION_BUZZED` : le détenteur du buzz reçoit `buzz_accepted` avec le même `remaining_seconds` (décision #288) ; tout autre buzzer reçoit `buzz_locked` (mêmes champs que le message d'origine : `buzzer_username`, `participant_order`, `participant_name` du détenteur et `remaining_seconds`, le temps restant au buzz, décision #284). Un buzzer invalidé, en `QUESTION_BUZZED` derrière un autre détenteur, reçoit `buzz_invalidated` puis `buzz_locked`. Rien d'autre : pas de `player_answered`, pas de `all_answered` |
| CA-37 | **Buzzer sans siège** (décision #163) | Il reçoit le rejeu de la question (CA-29 à CA-33) et, en `QUESTION_BUZZED`, `buzz_locked` (CA-36), mais **aucun** `question_result` en `QUESTION_CLOSED` ; `answer_received`, `buzz_invalidated` et `buzz_accepted` ne le concernent pas. `game_resumed` lui arrive déjà avec `cumulative_score: 0` (CA-19) |
| CA-38 | **Hub redémarré** : la mémoire du pilote est vide (ni `started_at`, ni `remaining_seconds`, ni réponses, ni buzz) | Aucun rejeu de question, de titre, de propositions ni d'état personnel : `game_resumed` seul. En `QUESTION_CLOSED`, le `question_result` est tout de même rejoué (CA-34), car lisible en base. La reprise après crash (CA-1 à 9) rouvre la partie en `OPEN` au démarrage : le hub redémarré ne la trouve donc plus dans ce statut (décision #276). **Décision #233** : l'annonce d'un média n'est retenue qu'en mémoire du pilote, donc aucun `question_media` rejoué non plus (CA-46) |
| CA-39 | Même `sub` reconnecté plusieurs fois | Chaque authentification initiale rejoue (CA-27) ; le hub ne retient pas ce qu'il a déjà envoyé |
| CA-40 | **Limites** | La lecture de l'état qui lève ferme la socket en `1011` avant `auth_success`, sans enregistrement, comme pour `game_resumed` (décision #170) ; aucun journal de rejeu (CA-25 ne journalise que `game_resumed`, décision #263) ; aucun code d'erreur nouveau ; `timer_tick` n'est pas rejoué : l'état rejoué porte déjà le temps restant (décision #285) ; `all_answered` n'est jamais rejoué. Hors périmètre, restent des dettes (`DEBTS.md`) : `player_answered` à l'admin, jingles et sons (`intermediate_ranking` : CA-50 à CA-52, décision #295 ; `question_media` : CA-41 à CA-48, décisions #233 et #234) |

### Rejeu du média de la question à un buzzer qui s'authentifie (décision #233)

> **Spécifié le 2026-12-14 (décision #233) ; livré le 2026-12-14 (décision #234)** par `feat(websocket): replay the question media to a reconnecting buzzer`. Ces critères complètent CA-27 à CA-40 sans les remplacer et amendent CA-28 : c'est le **message d'origine** `question_media` (US-016 CA-41, CA-42), mêmes `type` et champs, qui est rejoué au seul buzzer qui s'authentifie ; aucun message nouveau, aucun code d'erreur nouveau. Le firmware remplace l'écran à chaque `question_media` et ne garde pas la photo après le titre (US-FW-020 CA-5, constat 6) : le média n'a de sens qu'en `OPEN`, avant `trigger_title`.

| # | Critère | Résultat attendu |
|---|---|---|
| CA-41 | **Déclencheur.** Un buzzer s'authentifie (CA-27) alors que la partie est en `OPEN` et que le maître a fait une annonce acceptée de la question à venir (`trigger_media`, US-016 CA-41 à CA-43) | Ordre des messages reçus : `auth_success`, `game_resumed`, `question_media`, puis `token_expiring_soon` s'il est dû (décision #259) ; `buzzer_connected` part à l'admin après le rejeu, avant les échéances du jeton. `question_media` porte `type`, `question_index` (celui de la question à venir), `media` (`image` ou `sound`) et `url` (US-016 CA-50, CA-51) |
| CA-42 | **Le dernier média annoncé seulement** | Le hub retient le dernier média annoncé **et accepté** pour la question à venir : un `trigger_media` refusé (US-016 CA-44 à CA-47) ne remplace pas la rétention (image acceptée, puis `sound` refusé en `MEDIA_NOT_FOUND` : l'image est rejouée). Image puis son : le buzzer reçoit le son seul ; son puis image : l'image seule ; le même média annoncé plusieurs fois : un seul message rejoué. Ce sont les écrans qu'ont déjà les autres buzzers (US-FW-020 CA-5) ; un seul `question_media` est rejoué, jamais plusieurs |
| CA-43 | **Média relu au rejeu** | Au rejeu, le hub relit le chemin du média annoncé dans la question à venir (comme US-016 CA-41, CA-42) et en calcule l'URL à ce moment. Média supprimé ou absent depuis l'annonce (US-016 CA-15, CA-16, suppression de la question), ou question disparue du quiz au rang courant : rien n'est rejoué, sans erreur ni repli sur l'autre média de la question. Fichier remplacé : l'URL du fichier actuel |
| CA-44 | **Seulement pour la question à venir** | Le média retenu vaut pour la partie active et la question au rang `current_question_index` au moment de l'annonce ; il n'est jamais rejoué pour une autre question ni une autre partie (partie supprimée ou remplacée, puis nouvelle partie en `OPEN` : rien de plus que `game_resumed`). Après `trigger_title`, l'annonce n'est plus rejouée : la partie ne revient pas en `OPEN` au même rang. Aucune annonce pour la question à venir : rien de plus que `game_resumed` (CA-28) |
| CA-45 | **Hors `OPEN`** | En `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED` : aucun `question_media` rejoué, le rejeu de la question reste celui de CA-29 à CA-38 (le titre remplace l'écran du média côté firmware) |
| CA-46 | **Règles du rejeu de la question, inchangées** | Admin : jamais de rejeu. `auth_refresh` : aucun rejeu (US-021 CA-11). Remplacement en `4004` du même `sub` ou `sub` reconnecté plusieurs fois : rejeu à chaque authentification initiale (CA-39). Buzzer sans siège : il reçoit le média (comme CA-37). Hub redémarré : mémoire du pilote vide, `game_resumed` seul (CA-38). Une annonce faite sans aucun buzzer connecté (`targets_reached` 0, US-016 CA-52) est retenue comme les autres |
| CA-47 | **Journal** | Un rejeu de `question_media` n'écrit pas `QUESTION_MEDIA_SENT` (US-016 CA-52 : une ligne par annonce du maître) ; aucun journal de rejeu (CA-40) |
| CA-48 | **Limites** | La lecture de l'état qui lève ferme la socket en `1011` avant `auth_success` (CA-40). Un son rejoué est lu par le buzzer qui le reçoit, muet s'il est armé (US-FW-021 CA-7) : un buzzer qui se reconnecte en `OPEN` après un son l'entend donc de nouveau. `game_state_sync` ne porte toujours pas les médias (`DEBTS.md`). `play_sound_url` (jingle) et `play_system_sound` ne sont pas rejoués |
| CA-49 | **Message manqué par un buzzer** (décision #294) | Quand l'envoi d'un message à un buzzer lève (`BROADCAST_SEND_FAILED`, #248), le hub ferme la socket de ce buzzer en `1011` après le journal : le buzzer se reconnecte et reçoit le rejeu (CA-27). Vaut pour la diffusion aux buzzers, l'envoi à un buzzer seul et la réponse au buzzer émetteur (`buzz_accepted`, `answer_received`, décision #310 : les autres destinataires reçoivent quand même `buzz_locked` ou `player_answered`) ; ne vaut ni pour `timer_tick` (le suivant arrive, il ne se rejoue pas), ni pour l'admin, ni pour les sons (`play_sound`). Une socket qui lève aussi à la fermeture est tolérée : rien n'est jeté, les autres destinataires sont servis |
| CA-50 | **Classement intermédiaire rejoué** (décision #295) | Le hub retient le dernier `intermediate_ranking` diffusé (US-014 CA-1), tel qu'envoyé, avec la partie, le rang de question et le statut (`OPEN` ou `QUESTION_CLOSED`) où il l'a été. Un buzzer qui s'authentifie (CA-27) alors que la partie est dans ce même statut, au même rang, reçoit ce message d'origine après `game_resumed` et le reste du rejeu. Avec ou sans siège (US-014 CA-10) |
| CA-51 | **Ordre et validité** | En `QUESTION_CLOSED` : `question_result` (CA-34, si le buzzer a un siège) puis `intermediate_ranking`, comme à l'origine. Le classement n'est plus rejoué dès que la partie change de statut ou de rang (`trigger_title`, question suivante, fin de partie), ni pour une autre partie : aucun classement périmé. Un second `trigger_intermediate_ranking` remplace le premier |
| CA-52 | **Hub redémarré, admin, `auth_refresh`** | Mémoire du pilote vide : aucun classement rejoué (comme CA-38). L'admin n'en reçoit jamais (CA-27). Aucun rejeu après un `auth_refresh` (US-021 CA-11). Aucun journal de rejeu (CA-40) |
| CA-53 | **`buzz_unlocked` n'est pas rejoué, il est couvert** | Un buzzer qui manque `buzz_unlocked` (SPEED rouverte après une invalidation) est fermé en `1011` (CA-49), se reconnecte et reçoit `question_open` avec le temps restant (CA-31), qui le remet en jeu s'il n'est pas invalidé (`buzz_invalidated` sinon, CA-36). Aucun `buzz_unlocked` rejoué : le rejeu de l'état suffit (prouvé par test) |
| CA-54 | **Classement final rejoué** (décision #300) | Un buzzer qui s'authentifie (CA-27) alors que la dernière partie (celle de la liste, `ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC LIMIT 1`) est `COMPLETED` reçoit, juste après `auth_success`, le message d'origine `game_completed` (`ranking`, mêmes champs, dont `buzzer_username` par ligne, `null` sans siège, décision #303, même tri, mêmes ex æquo, #136), recalculé des scores enregistrés. Aucun `game_resumed` ni journal (CA-25), aucun média. Avec ou sans siège, à chaque authentification initiale (CA-39). Lu en base : il survit à un redémarrage du hub (≠ CA-38). Rien dès qu'une partie plus récente existe (même `PENDING`) ou quand la dernière est `IN_ERROR`. L'admin n'en reçoit jamais (son sync porte `ranking`, CA-15) ; aucun rejeu après un `auth_refresh` (US-021 CA-11) ; la lecture qui lève ferme la socket en `1011` (CA-40) |

### Avancement de la question pour l'admin qui revient (décision #305)

> Livré par `feat(websocket): sync votes and buzzer after a reload`. Le `game_state_sync` de l'admin porte ce qu'un rechargement d'Angular perdait, à l'authentification comme en réponse à `request_game_state`. Les champs sont absents hors du cas décrit.

| # | Critère | Résultat attendu |
|---|---|---|
| CA-55 | **MCQ en `QUESTION_OPEN`** | `player_answers` : les réponses reçues, chacune avec les champs de `player_answered` (`participant_order`, `participant_name`, `answer`, `time_ms`), par ordre de participant, `[]` sans réponse. `all_answered` : `true` quand tous les joueurs requis (buzzer de la partie connecté) ont répondu au moment du sync, `false` si aucun n'est requis ; la lecture ne compte pas comme l'envoi du message `all_answered` |
| CA-56 | **SPEED en `QUESTION_OPEN` ou `QUESTION_BUZZED`** | `buzz_holder` : le détenteur, avec les champs de `buzz_locked` (`buzzer_username`, `participant_order`, `participant_name`), `null` tant que personne ne tient la question. `invalidated_orders` : les `participant_order` invalidés sur la question, dans l'ordre des invalidations, `[]` sinon |
| CA-57 | **`QUESTION_CLOSED`** | `question_result_summary` : les champs du message `question_result_summary` de la question close (MCQ : `correct_answer`, `results`, `ranking` ; SPEED : `winner`, `buzzers`, `ranking`), sans son `type`. Plus rien dès la question suivante (`OPEN`, `QUESTION_TITLE`) |
| CA-58 | **Limites** | Un buzzer qui envoie `request_game_state` ne reçoit aucun de ces champs : il y lirait les réponses des autres. Hub redémarré : mémoire du pilote vide, champs absents (seul cas atteignable : une partie restée `QUESTION_CLOSED` sur sa dernière question, CA-3). Ni titre, ni type, ni propositions : Angular relit la question par REST. Aucun message rejoué à l'admin, aucun code d'erreur nouveau |

### Précisions du jalon « partie réelle fiable » (décisions #161 à #163)

> Les diagrammes ci-dessous (sources Mermaid ; les liens vers des images absentes sont retirés, décision #320) décrivent la reprise après crash et le sync d'origine ; ils ne sont pas réalignés par le jalon (dette `DEBTS.md`, section `spec`).
>
> - **Déclencheurs** : le sync part à l'authentification de l'admin et en réponse à `request_game_state` (US-009 CA-29, même contenu) ; à l'authentification d'un buzzer, `game_resumed`. Rien après un `auth_refresh` réussi (US-021 CA-11) : le sync répond à une connexion, pas à un renouvellement de session. À l'authentification d'Angular, le sync poussé et la réponse à son `request_game_state` font deux syncs identiques, inoffensifs (constat reporté d'office).
> - **Partie terminée (CA-15, CA-20)** : seul l'admin reçoit le sync d'une partie `COMPLETED` ou `IN_ERROR`. Un buzzer ne reçoit rien pour `PENDING`, `COMPLETED` ni `IN_ERROR` (CA-20 inchangé). **Amendé (décision #300)** : `game_completed` est rejoué au buzzer (CA-54), jamais le sync.
> - **Format** : à `participants[]` s'ajoute `buzzer_username` ; pour une SPEED en `QUESTION_OPEN` ou `QUESTION_BUZZED`, `remaining_seconds` (entier, arrondi au supérieur, décision #152) ; pour `COMPLETED`, `ranking` (`[{ rank, participant_name, cumulative_score, total_time_ms }]`). Exemple : `"participants": [{ "order": 1, "name": "Alice", "cumulative_score": 30, "buzzer_username": "quiz_buzzer_01" }, { "order": 2, "name": "Bob", "cumulative_score": 15, "buzzer_username": null }]`. US-010 CA-68 réserve `buzzer_username` aux réponses de routes REST : un sync n'en est pas une.
> - **Hub redémarré** (constat reporté d'office) : `started_at` n'est pas persisté ; un sync `QUESTION_OPEN` ou `QUESTION_BUZZED` d'un hub redémarré omet `started_at`, `time_limit` et `remaining_seconds` (Angular les remet à `null`). Depuis la reprise après crash (décision #276), une partie interrompue est rouverte en `OPEN` au démarrage : ce constat ne vaut plus que pour un sync lu avant ce démarrage, c'est-à-dire jamais.
> - **Pas de rejeu** : le sync ne porte ni titre, ni propositions, ni résultat manqué (§ « Pas de retransmission des événements manqués »). **Amendé le 2026-12-12 (décision #220)** : `game_state_sync` (admin) et `game_resumed` restent sans rejeu, mais un buzzer qui s'authentifie reçoit désormais, après `game_resumed`, les messages d'origine de la question courante (CA-27 à CA-40). Pour l'admin, `player_answered`, `question_result_summary` et `game_completed` ne sont pas rejoués ; leur contenu est dans son sync (CA-55 à CA-57, décision #305 ; `ranking`, CA-15).
> - **Buzzer sans siège** : `game_resumed` avec `cumulative_score: 0` et le `status` réel (CA-19).
> - **Réponse à `request_game_state` (décision #167)** : elle porte le sync complet pour toute partie en cours (`OPEN` à `QUESTION_CLOSED`), aux deux rôles. Sans partie en cours, et pour une partie `PENDING`, elle reste `{ type, connected_buzzers }` (sauf pour l'admin quand la dernière partie est terminée : décision #169). `started_at` d'une SPEED remise en jeu après une invalidation reste la date d'ouverture de la question ; `remaining_seconds` suit le chrono (suspendu en `QUESTION_BUZZED`). Le sync d'un `QUESTION_BUZZED` dit à l'admin seul quel buzzer tient la question (CA-56, décision #305).
> - **Push à l'authentification de l'admin (décision #168)** : CA-10 à CA-12 sont livrés. Juste après l'`auth_success` de l'authentification initiale d'un client de rôle `admin`, le hub lui envoie le même `game_state_sync` que pour `request_game_state`, quand une partie en cours existe et n'est pas `PENDING` ; sinon rien (sauf une partie terminée : décision #169). Un buzzer ne reçoit rien (CA-17 est la tranche des buzzers). La lecture de l'état précède l'enregistrement de la connexion et tout envoi : si elle échoue, la socket se ferme en `1011` sans que le CDC fixe ce que l'admin a reçu avant (constat reporté d'office).
> - **Partie terminée (décision #169)** : CA-10 et CA-15 sont livrés. Quand aucune partie active n'existe (`getActive()` vide ; une partie `PENDING` est active, #117) et que la dernière partie (`ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC LIMIT 1`, comme la liste) est `COMPLETED` ou `IN_ERROR`, l'admin reçoit son `game_state_sync` complet, juste après l'`auth_success` de son authentification initiale et en réponse à `request_game_state` : mêmes champs que pour une partie en cours (`question_index` est l'indice persisté de la partie, celui de sa dernière question), sans `started_at`, `time_limit` ni `remaining_seconds`. Pour `COMPLETED`, `ranking` est celui de `game_completed` (même forme, même tri, mêmes ex æquo, #136), recalculé des scores enregistrés ; `IN_ERROR` n'en porte pas. Le hub pose `IN_ERROR` depuis #277 (US-011 CA-36) ; le sync le lit (prouvé sur une base préparée, puis sur une partie mise en erreur par le hub). Un buzzer ne reçoit jamais ce sync : rien à son authentification, la forme réduite à son `request_game_state`. Il n'est pas rejoué à un `auth_refresh`. La lecture reste avant l'enregistrement de la connexion (#168) ; un `sub` sans utilisateur fait échouer la lecture comme pour une partie en cours (constat reporté d'office, `DEBTS.md`).
> - **`game_resumed` à l'authentification d'un buzzer (décision #170)** : CA-16 à CA-20 sont livrés. Juste après l'`auth_success` de l'authentification initiale d'un client de rôle buzzer, le hub lui envoie `{ "type": "game_resumed", "question_index", "cumulative_score", "status" }` quand une partie active existe et n'est pas `PENDING` (`OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`) ; sinon rien, y compris pour `COMPLETED` et `IN_ERROR` : un buzzer ne reçoit jamais le sync d'une partie terminée (`game_completed` rejoué : CA-54, décision #300). `question_index` est l'indice courant de la partie, `status` son statut réel, `cumulative_score` le score cumulé de son seul participant (`0` sans siège ou sans point). L'admin ne le reçoit jamais. Un buzzer refusé (`4005`) ne le reçoit pas ; le cas d'une socket fermée pendant l'authentification n'est pas décrit ni testé (`DEBTS.md`). Il n'est pas rejoué à un `auth_refresh` : non couvert, c'est à la tranche 9 de le tenir. La lecture est synchrone et précède l'enregistrement ; si elle échoue, la socket se ferme en `1011` sans que le CDC fixe ce que le buzzer a reçu avant (constat reporté d'office). Un buzzer qui se reconnecte avec le même `sub` le reçoit de nouveau (constat reporté d'office). Pour une SPEED en `QUESTION_BUZZED`, il ne dit pas quel buzzer tient la question (constat reporté d'office, `DEBTS.md`). Journal `GAME_RESUMED_SENT` (CA-25, livré, décision #263).
> - **Après la suppression d'un quiz (décision #304, remplace #178)** : ses parties terminées restent, donc la dernière partie ne change pas : l'admin reçoit son sync et un buzzer le rejeu de `game_completed` (CA-54) comme avant la suppression. Après `DELETE /api/v1/games/:id` (#157), la dernière partie se relit sur ce qui reste.
> - **Rejeu de la question à un buzzer (décision #220 ; livré par #221 hors `question_result`, et par #222 pour le `question_result`)** : voir CA-27 à CA-40. Constats reportés d'office : (1) après `auth_refresh` aucun rejeu (US-021 CA-11, #163, #172) ; un remplacement en `4004` du même `sub` est une authentification initiale, donc un rejeu complet ; (2) ordre : après `game_resumed`, avant `buzzer_connected` ; aucun test à deux sockets ne fige l'ordre (dette #170) ; (3) hub redémarré : mémoire du pilote vide, donc `game_resumed` seul, plus `question_result` en `QUESTION_CLOSED` car lisible en base ; (4) `timer_tick` non émis, donc non rejoué ; (5) même `sub` reconnecté plusieurs fois : rejeu à chaque authentification initiale ; (6) lecture qui lève : fermeture `1011` avant `auth_success`, sans enregistrement ; (7) pas de journal de rejeu (CA-25 ne journalise que `game_resumed`, décision #263) ; (8) aucun code d'erreur nouveau ; (9) `all_answered` jamais rejoué ; (10) `game_completed`, `player_answered` à l'admin, jingles et sons, `intermediate_ranking` restent hors périmètre (`question_media` : CA-41 à CA-48, décision #233). Pour une SPEED en `QUESTION_BUZZED`, `game_resumed` ne dit pas qui tient la question : le rejeu de CA-36 le dit au buzzer, le sync à l'admin (CA-56). Les diagrammes ci-dessous ne sont pas régénérés (dette `DEBTS.md`).
> - **Client Angular** : US-ANG-010 CA-17 (recalcul du temps restant) est à relire avec `remaining_seconds`.

---

## 🔄 Diagramme de flux

```mermaid
flowchart TD
    A([Démarrage serveur]) --> B[recoverInterruptedGame]
    B --> C{Partie avec statut\nintermédiaire ?}
    C -- Non --> D[Log GAME_RECOVERY_NONE]
    C -- Oui --> E[Indice = GAM_CURRENT_QUESTION_INDEX\n+ 1 si QUESTION_CLOSED]
    E --> F[UPDATE GAM_STATUS = OPEN\nGAM_CURRENT_QUESTION_INDEX = indice]
    F --> G{Succès ?}
    G -- Oui --> H[Log GAME_RECOVERED]
    G -- Non --> I[Log GAME_RECOVERY_FAILED\nServeur démarre quand même]
    D --> J([HTTP + WebSocket ouverts])
    H --> J
    I --> J

    J --> K{auth_success\nrôle admin ?}
    K -- Non --> L{auth_success\nrôle buzzer ?}
    K -- Oui --> M{Partie active ?}
    M -- Non --> N[Rien]
    M -- Oui --> O[Envoyer game_state_sync\nLog GAME_STATE_SYNC_SENT]

    L -- Non --> P[Rien]
    L -- Oui --> Q{Partie active ?}
    Q -- Non --> R[Rien]
    Q -- Oui --> S[Envoyer game_resumed\nLog GAME_RESUMED_SENT]
```

---

## 🔀 Diagramme de séquences

```mermaid
sequenceDiagram
    participant SRV as Serveur Node.js
    participant DB as SQLite
    participant ANG as Angular (admin)
    participant BUZ as Buzzer (ESP32)

    note over SRV: Redémarrage après crash

    SRV->>DB: SELECT * FROM T_GAME_GAM WHERE GAM_STATUS IN (...)
    DB-->>SRV: partie interrompue trouvée (ex: QUESTION_OPEN)

    SRV->>DB: lecture de GAM_STATUS et GAM_CURRENT_QUESTION_INDEX
    DB-->>SRV: QUESTION_OPEN, indice 2 (2 questions terminées)

    SRV->>DB: BEGIN TRANSACTION
    SRV->>DB: UPDATE T_GAME_GAM SET GAM_STATUS='OPEN', GAM_CURRENT_QUESTION_INDEX=2
    DB-->>SRV: OK
    SRV->>DB: COMMIT
    SRV-->SRV: Log GAME_RECOVERED

    note over SRV: HTTP + WebSocket ouverts

    ANG->>SRV: { type: "auth", token: "<JWT admin>" }
    SRV-->>ANG: { type: "auth_success" }
    SRV->>DB: SELECT partie active + participants + scores cumulés
    DB-->>SRV: données
    SRV-->>ANG: { type: "game_state_sync", ... }
    SRV-->SRV: Log GAME_STATE_SYNC_SENT

    BUZ->>SRV: { type: "auth", token: "<JWT buzzer>" }
    SRV-->>BUZ: { type: "auth_success" }
    SRV->>DB: SELECT partie active + score cumulé du buzzer
    DB-->>SRV: données
    SRV-->>BUZ: { type: "game_resumed", ... }
    SRV-->SRV: Log GAME_RESUMED_SENT
```

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Pas de modification de schéma SQL

Cette US n'introduit aucune table ni colonne. Les tables `T_GAME_GAM` et `T_GAME_ANSWER_GAA` définies dans les US-010 et US-011 sont suffisantes.

### Requête de détection des parties interrompues

```sql
SELECT
  GAM_ID,
  GAM_STATUS,
  GAM_CURRENT_QUESTION_INDEX
FROM T_GAME_GAM
WHERE GAM_STATUS IN (
  'QUESTION_TITLE',
  'QUESTION_OPEN',
  'QUESTION_BUZZED',
  'QUESTION_CLOSED'
)
LIMIT 1;
```

> La contrainte d'unicité de la partie active (US-010) garantit qu'au plus une ligne peut être retournée. Le `LIMIT 1` est une sécurité défensive.

### Requête de calcul du nouvel index

```
SELECT GAM_STATUS, GAM_CURRENT_QUESTION_INDEX FROM T_GAME_GAM WHERE GAM_ID = ?;
```

> **Réécrit (décision #279).** Le nouvel indice se lit sur la partie : `GAM_CURRENT_QUESTION_INDEX`, plus un si le statut est `QUESTION_CLOSED` (voir « Points de vigilance »). `T_GAME_ANSWER_GAA` n'est plus consultée : une SPEED sans gagnant n'y laisse aucune ligne (US-012 CA-27), un compte la rejouerait.

### Mise à jour atomique

```sql
BEGIN TRANSACTION;
UPDATE T_GAME_GAM
SET GAM_STATUS = 'OPEN',
    GAM_CURRENT_QUESTION_INDEX = ?
WHERE GAM_ID = ?;
COMMIT;
```

### Requête de synchronisation pour `game_state_sync`

```sql
-- Données de la partie
SELECT
  g.GAM_ID,
  g.GAM_STATUS,
  g.GAM_CURRENT_QUESTION_INDEX,
  g.GAM_QUIZ_ID
FROM T_GAME_GAM g
WHERE g.GAM_STATUS IN (
  'OPEN', 'QUESTION_TITLE', 'QUESTION_OPEN',
  'QUESTION_BUZZED', 'QUESTION_CLOSED'
)
LIMIT 1;

-- Participants avec score cumulé
SELECT
  p.GPA_ORDER      AS participant_order,
  p.GPA_NAME       AS name,
  COALESCE(
    (SELECT MAX(a.GAA_CUMULATIVE_SCORE)
     FROM T_GAME_ANSWER_GAA a
     WHERE a.GAA_GAME_ID = p.GPA_GAME_ID
       AND a.GAA_PARTICIPANT_ORDER = p.GPA_ORDER),
    0
  ) AS cumulative_score
FROM T_GAME_PARTICIPANT_GPA p
WHERE p.GPA_GAME_ID = ?
ORDER BY p.GPA_ORDER;
```

### Structure des fichiers

```
src/
  game/
    gameRecovery.js            ← nouveau — logique de reprise au démarrage (SRP)
    gameSync.js                ← nouveau — envoi game_state_sync / game_resumed post-auth
  game/__tests__/
    gameRecovery.test.js       ← nouveau
    gameSync.test.js           ← nouveau
  server.js                    ← modifié — appel recoverInterruptedGame(db) avant listen()
  websocket/
    authHandler.js             ← modifié — appel gameSync après auth_success
```

---

## 🔌 Architecture — Reprise de partie

### Séquence de démarrage modifiée

```
startServer(db)
  1. Connexion SQLite        (existant — US-001)
  2. Migrations              (existant — US-001)
  3. recoverInterruptedGame(db)   ← nouveau — avant toute connexion cliente
     → inclut la reconstruction du Map<sub, participant_order>
       depuis GPA_BUZZER_SUB (US-010, CA-65)
  4. Démarrage HTTP + WebSocket   (existant — US-001)
```

### Hook post-authentification

Le module `gameSync.js` expose une fonction `syncGameStateOnConnect(ws, role, sub, username, db)` appelée depuis `authHandler.js` immédiatement après l'envoi de `auth_success` :

```javascript
// authHandler.js — après envoi auth_success
await syncGameStateOnConnect(ws, role, sub, username, db);
```

Le paramètre `sub` (UUIDv7 de l'utilisateur, extrait du JWT) est nécessaire pour résoudre le participant assigné au buzzer via `GPA_BUZZER_SUB` dans `T_GAME_PARTICIPANT_GPA`.

`syncGameStateOnConnect` encapsule la logique de décision :
- Rôle `admin` → cherche une partie active → envoie `game_state_sync` si trouvée
- Rôle `buzzer` → cherche une partie active + score cumulé du buzzer → envoie `game_resumed` si trouvée

#### Reconstruction du `Map<sub, participant_order>` après reconnexion

Lorsqu'un buzzer se reconnecte après un crash serveur, le `Map<sub, participant_order>` en mémoire a été perdu. Il doit être **reconstruit depuis la base de données** à partir de la colonne `GPA_BUZZER_SUB` (définie dans [US-010](US-010-game-crud.md#assignation-buzzer--participant-au-démarrage-gpa_buzzer_sub)) :

```sql
SELECT GPA_BUZZER_SUB, GPA_ORDER
FROM T_GAME_PARTICIPANT_GPA
WHERE GPA_GAME_ID = ?
  AND GPA_BUZZER_SUB IS NOT NULL;
```

Cette reconstruction doit être effectuée dans `gameSync.js` lors de l'envoi de `game_resumed` à un buzzer, ou idéalement lors de `recoverInterruptedGame()` au démarrage pour que le `Map` soit prêt avant toute connexion cliente.

> ⚠️ **Sans cette reconstruction**, les réponses des buzzers reconnectés après un crash seront rejetées avec la raison `UNKNOWN_PARTICIPANT` (voir [US-011 — Logging structuré](US-011-mcq-question-workflow.md#-logging-structuré)).

Cette séparation respecte le **SRP** : `authHandler.js` gère l'authentification, `gameSync.js` gère la synchronisation de l'état de jeu.

### Format des messages WebSocket

**Serveur → Angular (`game_state_sync`)**

Statut `OPEN`, `QUESTION_TITLE` ou `QUESTION_CLOSED` :

```json
{
  "type": "game_state_sync",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "status": "OPEN",
  "question_index": 2,
  "quiz_id": "018e4f5d-0000-7000-8000-000000000002",
  "participants": [
    { "order": 1, "name": "Alice", "cumulative_score": 30 },
    { "order": 2, "name": "Bob",   "cumulative_score": 15 },
    { "order": 3, "name": "Charlie", "cumulative_score": 45 }
  ],
  "connected_buzzers": ["quiz_buzzer_01", "quiz_buzzer_02", "quiz_buzzer_03"]
}
```

Statut `QUESTION_OPEN` ou `QUESTION_BUZZED` — avec `started_at` et `time_limit` :

```json
{
  "type": "game_state_sync",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "status": "QUESTION_OPEN",
  "question_index": 2,
  "quiz_id": "018e4f5d-0000-7000-8000-000000000002",
  "participants": [
    { "order": 1, "name": "Alice",   "cumulative_score": 30 },
    { "order": 2, "name": "Bob",     "cumulative_score": 15 },
    { "order": 3, "name": "Charlie", "cumulative_score": 45 }
  ],
  "connected_buzzers": ["quiz_buzzer_01", "quiz_buzzer_02", "quiz_buzzer_03"],
  "started_at": "2026-03-27T14:30:00.000Z",
  "time_limit": 30,
  "remaining_seconds": 18,
  "player_answers": [
    { "participant_order": 2, "participant_name": "Bob", "answer": "B", "time_ms": 4230 }
  ],
  "all_answered": false
}
```

> `player_answers` et `all_answered` : MCQ ouverte, pour l'admin seul (CA-55). Les autres formes (CA-56, CA-57) sont dans [`messages.json`](../protocol/messages.json).

**Serveur → Buzzer (`game_resumed`)**

```json
{
  "type": "game_resumed",
  "question_index": 2,
  "cumulative_score": 30,
  "status": "OPEN",
  "participant_name": "Alice"
}
```

> `status` vaut toujours `OPEN` après une reprise au redémarrage (CA-2). En cas de reconnexion en cours de partie sans redémarrage, `status` reflète l'état courant réel.

**Serveur → Buzzer (rejeu, décision #220, CA-27 à CA-40)** : exemple d'un buzzer qui s'authentifie pendant un MCQ ouvert depuis 12 s sur 30 (messages dans l'ordre reçu, après `auth_success`) :

```json
{ "type": "game_resumed", "question_index": 2, "cumulative_score": 30, "status": "QUESTION_OPEN", "participant_name": "Alice" }
{ "type": "question_title", "question_index": 2, "question_type": "MCQ", "title": "Capitale de la France ?", "time_limit": 30 }
{ "type": "question_choices", "question_index": 2, "choices": ["Lyon", "Paris", "Nice", "Lille"], "started_at": "2026-03-27T14:30:00.000Z", "time_limit": 30, "remaining_seconds": 18 }
{ "type": "answer_received" }
```

> `remaining_seconds` n'existe que dans le rejeu : le message d'origine ne le porte pas. `choices` est le tableau des quatre propositions, dans l'ordre A, B, C, D (US-011).

---

## 📝 Logging structuré

**Reprise réussie au démarrage :**

```json
{
  "timestamp": "2026-03-27T14:00:00.000Z",
  "level": "INFO",
  "event": "GAME_RECOVERED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "old_status": "QUESTION_OPEN",
  "new_question_index": 2
}
```

**Aucune partie à reprendre :**

```json
{
  "timestamp": "2026-03-27T14:00:00.000Z",
  "level": "INFO",
  "event": "GAME_RECOVERY_NONE"
}
```

**Échec de la mise à jour en base :**

```json
{
  "timestamp": "2026-03-27T14:00:00.000Z",
  "level": "ERROR",
  "event": "GAME_RECOVERY_FAILED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "error": "SQLITE_BUSY"
}
```

**Envoi de `game_state_sync` :**

```json
{
  "timestamp": "2026-03-27T14:00:05.000Z",
  "level": "INFO",
  "event": "GAME_STATE_SYNC_SENT",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "status": "OPEN"
}
```

**Envoi de `game_resumed` :**

```json
{
  "timestamp": "2026-03-27T14:00:06.000Z",
  "level": "INFO",
  "event": "GAME_RESUMED_SENT",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "username": "quiz_buzzer_01"
}
```

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Détection et restauration d'une partie interrompue au démarrage | Reconnexion automatique des buzzers (firmware ESP32 — hors périmètre serveur) |
| Envoi de `game_state_sync` à Angular après reconnexion | Interface Angular de reprise |
| Envoi de `game_resumed` à chaque buzzer après reconnexion | Reprise du chronomètre côté serveur (le maître du jeu re-déclenche la question depuis `OPEN`) |
| Logging structuré des événements de reprise | Refresh token JWT (US dédiée) |
| | Déploiement / CI-CD |

---

## 🔍 Points de vigilance

### Questions SPEED sans gagnant et calcul de l'index

Les questions SPEED terminées sans gagnant n'insèrent **aucune ligne** dans `T_GAME_ANSWER_GAA` (US-012, CA-27). Un `COUNT(DISTINCT GAA_QUESTION_ID)` sous-compte donc ces questions.

**Solution (codée par la décision #279)** : `GAM_CURRENT_QUESTION_INDEX` est stocké en base à chaque transition vers une nouvelle question (US-011 et US-012, CA-2). La reprise lit l'indice et le statut : en `QUESTION_CLOSED`, la question courante est terminée et la partie rouvre à l'indice **plus un** ; pour tous les autres états intermédiaires, elle rouvre à l'indice courant (sans incrément), la question en cours étant à rejouer.

La logique exacte dans `recoverInterruptedGame` est donc :

```
si GAM_STATUS == 'QUESTION_CLOSED'
  → nouvel index = GAM_CURRENT_QUESTION_INDEX + 1
    (la question affichée était terminée, on passe à la suivante)
sinon (QUESTION_TITLE, QUESTION_OPEN, QUESTION_BUZZED)
  → nouvel index = GAM_CURRENT_QUESTION_INDEX
    (la question était en cours, on la rejoue)
dans tous les cas → GAM_STATUS = 'OPEN'
```

### Reconnexion Angular pendant une question ouverte — chronomètre

Lorsque Angular se reconnecte en état `QUESTION_OPEN` ou `QUESTION_BUZZED`, le chronomètre tourne toujours côté serveur. Le `game_state_sync` inclut `started_at` et `time_limit` — Angular part de `remaining_seconds`, donné par le hub pour les deux types (décision #305), et non de `time_limit - (now - started_at)`, faux dès que l'horloge de son poste diffère de celle du hub. Ce mécanisme est cohérent avec le comportement des buzzers décrit dans US-011 et US-012.

Si le chrono a déjà expiré au moment de la reconnexion (le `timer_end` a été émis mais Angular ne l'a pas reçu), Angular affichera `0` secondes restantes — ce qui est correct. Le maître du jeu peut alors envoyer `trigger_correction` normalement.

### Échec de reprise au démarrage — décision de continuer

En cas d'échec SQLite lors de la mise à jour (CA-9), le serveur **continue son démarrage** plutôt que de s'arrêter. La partie reste dans son état intermédiaire en base. Cette décision est pragmatique : bloquer le démarrage du serveur sur un échec de récupération serait pire que de laisser le maître du jeu gérer manuellement la situation (supprimer la partie corrompue via REST et en créer une nouvelle). Le log `ERROR GAME_RECOVERY_FAILED` alerte l'opérateur.

### Indépendance de `gameRecovery.js` et `gameSync.js`

Ces deux modules ont des responsabilités distinctes et des cycles de vie différents :

- `gameRecovery.js` s'exécute **une seule fois** au démarrage, avant l'ouverture des connexions.
- `gameSync.js` s'exécute **à chaque reconnexion** d'un client authentifié.

Ils ne doivent pas être fusionnés (SRP). `gameSync.js` ne doit pas supposer qu'une reprise vient d'avoir lieu — il interroge toujours l'état courant en base.

### Pas de retransmission des événements manqués

Cette US ne rejoue pas les messages WebSocket manqués pendant la déconnexion (`question_title`, `question_choices`, `timer_tick`, etc.). Angular et les buzzers reçoivent uniquement l'état courant consolidé (`game_state_sync` / `game_resumed`). C'est intentionnel (YAGNI) : le maître du jeu reprend le pilotage depuis l'état `OPEN` après un redémarrage serveur, et depuis l'état courant après une simple reconnexion.

> **Amendé le 2026-12-12 (décision #220).** Cette règle ne vaut plus pour les buzzers : un buzzer qui s'authentifie en pleine partie reçoit, après `game_resumed`, le rejeu des messages d'origine de la question courante (`question_title`, `question_choices`, `question_open`, `question_result`) et son état personnel (CA-27 à CA-40), parce qu'un joueur qui se reconnecte sans connaître la question reste requis sans pouvoir répondre. Elle vaut toujours pour Angular, pour `timer_tick` (non émis), `all_answered`, `player_answered`, `game_completed`, les jingles et `intermediate_ranking`, et pour un hub redémarré (CA-38), hors `question_result`, lisible en base.

---

## 📅 Historique des révisions

| Version | Date | Description |
|---|---|---|
| 1.0 | 2026-03-27 | Version initiale |
| 1.1 | 2026-12-12 | Décision #220 : rejeu de la question courante à un buzzer qui s'authentifie (CA-17 et CA-18 amendés, CA-27 à CA-40 ajoutés). Spécifié, code à venir |
| 1.2 | 2026-12-12 | Décision #221 : CA-17, CA-18, CA-27 à CA-33 et CA-36 à CA-40 livrés, hors `question_result` ; CA-34, CA-35 et la part `question_result` de CA-37 et CA-38 à venir par `feat(websocket): replay the question result to a reconnecting buzzer` |
| 1.3 | 2026-12-12 | Décision #222 : CA-34, CA-35 et la part `question_result` de CA-37 et CA-38 livrés par `feat(websocket): replay the question result to a reconnecting buzzer` ; CA-27 à CA-40 tous livrés |
| 1.4 | 2026-12-14 | Décision #233 : rejeu du média de la question à un buzzer qui s'authentifie en `OPEN` (CA-28, CA-38 et CA-40 amendés, CA-41 à CA-48 ajoutés). Spécifié, code à venir |
| 1.5 | 2026-12-14 | Décision #234 : CA-41 à CA-48 et la part média de CA-27, CA-28, CA-38 et CA-40 livrés par `feat(websocket): replay the question media to a reconnecting buzzer` |
| 1.6 | 2026-12-17 | Décision #263 : CA-25 livré par `fix(websocket): log each game resumption sent` (journal `GAME_RESUMED_SENT`) |
| 1.7 | 2026-12-24 | Décision #279 : CA-3 précisé, la reprise lit le statut et l'indice de la partie au lieu de compter les questions qui ont des réponses ; une SPEED sans gagnant n'est plus rejouée |
| 1.8 | 2026-12-24 | Décision #281 : CA-3 précisé, une partie fermée sur sa dernière question reste `QUESTION_CLOSED` à la reprise (au lieu de rouvrir sans question) |
| 1.9 | 2026-12-29 | Décision #294 : CA-49, un buzzer à qui un envoi échoue voit sa socket fermée en `1011` pour se reconnecter et recevoir le rejeu |
| 2.0 | 2027-01-01 | Décision #305 : CA-13 et CA-14 amendés, CA-55 à CA-58 ajoutés : le sync de l'admin porte les votes, le détenteur du buzz, les invalidés et le résultat de la question close |
| 2.1 | 2027-01-02 | Décision #310 : CA-49 précisé, il vaut aussi pour la réponse au buzzer émetteur (`buzz_accepted`, `answer_received`) |
