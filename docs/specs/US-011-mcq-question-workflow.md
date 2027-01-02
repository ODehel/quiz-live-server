# US-011 — Workflow d'une question MCQ

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md) pour la description complète du projet et de ses quatre applications.

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **je veux** piloter le déroulement d'une question MCQ étape par étape (affichage du titre, affichage des propositions avec chronomètre, affichage de la correction),
> **afin de** animer la partie en temps réel et permettre à chaque joueur de répondre depuis son buzzer.

---

## ✅ Critères d'acceptance

### Machine à états de la partie

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | La machine à états complète de la partie est étendue avec les nouveaux états | Transitions valides : `PENDING → OPEN → QUESTION_TITLE → QUESTION_OPEN → QUESTION_CLOSED → OPEN` (question suivante) ou `QUESTION_CLOSED → COMPLETED` (dernière question) |
| CA-2 | L'état courant de la partie et l'index de la question en cours sont persistés en base | `GAM_STATUS` et `GAM_CURRENT_QUESTION_INDEX` mis à jour à chaque transition |
| CA-3 | La progression est strictement linéaire et irréversible | Aucune transition vers un état précédent n'est possible. **Précisé (décision #309)** : l'écriture en base refuse elle aussi une transition absente de la machine ; ce refus n'est pas une erreur SQLite, CA-35 et CA-36 ne s'y appliquent pas |

### Déclenchement du titre — `trigger_title`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-4 | Le maître du jeu envoie `trigger_title` depuis Angular | La partie passe en `QUESTION_TITLE`, le serveur diffuse `question_title` à tous les buzzers et à Angular |
| CA-5 | Le message `question_title` contient l'index de la question, le type (`MCQ`), le titre et le `time_limit` | Données conformes à la question en base |
| CA-6 | `trigger_title` reçu alors que la partie est en état `PENDING` (jamais démarrée) | Serveur envoie `error` à Angular avec code `INVALID_STATE` |
| CA-7 | `trigger_title` reçu alors que l'état n'est pas `OPEN` (autre que `PENDING` : `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_CLOSED`, `COMPLETED`, `IN_ERROR`, etc.) | Serveur envoie `error` à Angular avec code `INVALID_STATE` |
| CA-8 | `trigger_title` reçu alors qu'il n'y a plus de question disponible (index hors limites) | Serveur envoie `error` à Angular avec code `NO_MORE_QUESTIONS` |

> **Précisions du code (décision #131).** Le hub résout la partie active (ni `COMPLETED` ni `IN_ERROR`, décision #117) : sans partie active (aucune partie créée, ou toutes finies), `trigger_title` reçoit le même `error` `INVALID_STATE` que pour une partie `COMPLETED` ou `IN_ERROR` (CA-7). `question_index` est la valeur de `GAM_CURRENT_QUESTION_INDEX` (la première question vaut `0`) ; `title` et `time_limit` sont lus dans la question de ce rang du quiz au moment du message. La transition écrit `GAM_STATUS` et `GAM_LAST_UPDATED_AT` (date du message) ; l'index ne change qu'au passage à la question suivante (CA-30). `question_title` va à tous les buzzers connectés et à l'admin qui a envoyé `trigger_title` ; `error` ne va qu'à ce dernier.

### Déclenchement des propositions — `trigger_choices`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-9 | Le maître du jeu envoie `trigger_choices` depuis Angular | La partie passe en `QUESTION_OPEN`, le serveur diffuse `question_choices` à tous les buzzers et à Angular, le chronomètre démarre |
| CA-10 | Le message `question_choices` contient les 4 propositions A/B/C/D, l'horodatage de démarrage du chrono (`started_at`) et la durée (`time_limit`) | Données conformes à la question en base |
| CA-11 | Le serveur envoie un tick de resynchronisation `timer_tick` toutes les 5 secondes avec le temps restant, à tous les buzzers connectés et à l'admin connecté (décision #285) | Format : `{ "type": "timer_tick", "remaining_seconds": N }` ; `N` arrondi au supérieur (décision #152). Le premier tick part 5 s après `question_choices` ; aucun tick n'est envoyé quand il ne reste aucun temps (`timer_end` le dit), après `timer_end`, à la correction ni en `IN_ERROR`. Le tick n'est pas rejoué à une reconnexion (US-019 CA-40) |
| CA-12 | À expiration du chrono, le serveur envoie automatiquement `timer_end` à tous les buzzers et à Angular | **Informatif uniquement** : le message indique que le temps est écoulé, et rien d'autre (il n'enregistre personne : les joueurs sans réponse sont enregistrés à la correction, CA-34, décision #135). La transition vers `QUESTION_CLOSED` n'est pas automatique — le maître doit envoyer `trigger_correction` |
| CA-13 | `trigger_choices` reçu alors que l'état n'est pas `QUESTION_TITLE` | Serveur envoie `error` à Angular avec code `INVALID_STATE` |

> **Précisions du code (décision #132).** `trigger_choices` résout la partie active comme `trigger_title` (#131) : sans partie active, ou dans un statut autre que `QUESTION_TITLE`, l'admin reçoit seul `error` `INVALID_STATE` (CA-13) et aucun chrono ne démarre. Sinon la partie passe en `QUESTION_OPEN` (`GAM_STATUS` et `GAM_LAST_UPDATED_AT`, écrits avant la diffusion) et `question_choices` va à tous les buzzers connectés et à l'admin qui a envoyé le message. Il porte `question_index` (valeur de `GAM_CURRENT_QUESTION_INDEX`, ajouté à l'exemple du format, qui ne le montre pas), `choices` (les quatre propositions A, B, C, D dans l'ordre stocké de la question du quiz à ce rang), `started_at` (la date du message, la même que `GAM_LAST_UPDATED_AT`) et `time_limit`. Le chrono est confié au planificateur pour `time_limit` secondes ; à son expiration `timer_end` va à tous les buzzers connectés et à l'admin alors connecté (pas forcément celui qui a déclenché), sans rien changer à la partie : elle reste en `QUESTION_OPEN` jusqu'à `trigger_correction`. Rien n'est enregistré à l'expiration : depuis la décision #135, CA-12 n'enregistre plus personne, l'enregistrement des joueurs sans réponse se fait à la correction (CA-34). `timer_tick` (CA-11) n'est pas émis.

### Réponse d'un buzzer — `answer`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-14 | Un buzzer envoie `answer` avec une valeur `A`, `B`, `C` ou `D` en état `QUESTION_OPEN` | Le serveur enregistre la réponse en mémoire, accuse réception au buzzer (`answer_received`), notifie Angular en temps réel (`player_answered`) |
| CA-15 | Le message `answer_received` envoyé au buzzer confirme la prise en compte de sa réponse | Format : `{ "type": "answer_received" }` |
| CA-16 | Le message `player_answered` envoyé à Angular contient le nom du participant, sa réponse et son temps de réponse | Permet au maître du jeu de voir les réponses en direct avec le chrono |
| CA-17 | Quand tous les joueurs **requis** ont répondu, le serveur notifie Angular (à l'admin seul) via `all_answered`, une seule fois par question | Le maître du jeu peut alors déclencher la correction sans attendre la fin du chrono. Un joueur requis est un participant dont le buzzer est assigné (US-010 CA-65) **et** connecté au moment de l'évaluation ; un participant sans buzzer assigné (CA-66) ou dont le buzzer est déconnecté ne bloque pas (décision #133). Le serveur réévalue à chaque réponse acceptée et à chaque déconnexion ou reconnexion d'un buzzer (décision #134) ; s'il n'y a aucun joueur requis, `all_answered` n'est pas émis |
| CA-18 | Réponse reçue alors que l'état n'est pas `QUESTION_OPEN` | Serveur ignore silencieusement, log `WARN` |
| CA-19 | Deuxième réponse d'un même buzzer pour la même question | Serveur ignore silencieusement, log `WARN` |
| CA-20 | Valeur de réponse invalide (ni `A`, `B`, `C`, ni `D`) | Serveur ignore silencieusement, log `WARN` |
| CA-21 | Réponse reçue après expiration du chrono (race condition : message en transit au moment de l'expiration) | Serveur ignore silencieusement, log `WARN` — le `timer_end` serveur fait foi |
| CA-22 | Un buzzer dont le participant n'appartient pas à la partie envoie une réponse | Serveur ignore silencieusement, log `WARN` |

> **Précisions du code (décision #138).** Une réponse est traitée dans cet ordre, le premier refus donnant la raison du `WARN` `GAME_ANSWER_IGNORED` (`reason`, `participant_order` quand le buzzer en a un, `game_id` quand il y a une partie active, `sub`) : la partie active n'est pas en `QUESTION_OPEN`, ou ce hub n'a pas révélé les propositions de la question (`INVALID_STATE`, CA-18) ; le `sub` n'est assigné à aucun participant de la partie par `GPA_BUZZER_SUB` (`UNKNOWN_PARTICIPANT`, CA-22) ; la valeur n'est pas exactement `A`, `B`, `C` ou `D`, absente ou non chaîne comprises, sans `error` `INVALID_MESSAGE` (`INVALID_VALUE`, CA-20 l'emporte sur CA-43) ; le drapeau « expiré » est posé (`TIMER_EXPIRED`, CA-21) ; le participant a déjà répondu à la question (`DUPLICATE_ANSWER`, CA-19). Aucun message ne part pour une réponse ignorée. Le participant se lit en base à chaque réponse, le `Map` `participantOrderBySub` de la section de résolution n'est pas matérialisé. `time_ms` est le nombre de millisecondes entre `started_at` de `question_choices` et la réception de la réponse (horloge du hub). `answer_received` va au seul buzzer émetteur ; `player_answered` (`participant_order`, `participant_name`, `answer`, `time_ms`) va à l'admin connecté à cet instant, à personne s'il n'y en a pas. À l'expiration du chrono, le drapeau « expiré » est posé dans le même appel que la diffusion de `timer_end` : une réponse traitée avant est acceptée, après est ignorée. La mémoire de la question ne garde que les participants qui ont répondu (la valeur et le temps viennent avec la correction, CA-33) ; elle est remplacée à chaque `trigger_choices`, ce qui efface les réponses et le drapeau. Un hub redémarré avec une partie en `QUESTION_OPEN` n'a plus cette mémoire : toute réponse y est ignorée en `INVALID_STATE` (reprise après crash, US-019 repoussée).

> **Précisions du code (décision #139).** `all_answered` (CA-17) part quand le pilote, interrogé après une réponse acceptée (après `player_answered`), après la fermeture d'une connexion (après `buzzer_disconnected`) et après une authentification réussie (après `buzzer_connected`, quel que soit le rôle), constate que la partie active est en `QUESTION_OPEN`, que ce hub a révélé la question, que son chrono n'est pas fini, qu'au moins un joueur est requis et que tous ont répondu. Les joueurs requis se calculent à chaque évaluation : un participant dont le buzzer est connecté à cet instant ; un buzzer sans participant, ou un participant dont le buzzer est déconnecté, ne compte pas. Le message va à l'admin seul, jamais aux buzzers. Il part au plus une fois par question, et la fois n'est consommée que si l'admin le reçoit : sans admin connecté, le serveur n'évalue rien, et l'admin qui s'authentifie ensuite (ou se reconnecte) alors que tous les joueurs requis ont déjà répondu à la question ouverte le reçoit, une fois ; ses reconnexions suivantes et celles d'un buzzer ne le rejouent pas. Après `timer_end`, plus aucun `all_answered` pour la question : une déconnexion d'un non-répondant après `timer_end` ne déclenche rien, et si `timer_end` arrive avant l'émission elle n'a plus lieu. La mémoire de la question, remplacée à chaque `trigger_choices`, rouvre l'évaluation pour la suivante. Un buzzer qui se reconnecte sans avoir répondu redevient requis ; le message déjà envoyé n'est pas retiré ni rejoué. Une réponse ignorée ne réévalue rien. Une exception du pilote pendant la fermeture d'une connexion est journalisée (`internalError`) sans fermer d'autre connexion.

### Déclenchement de la correction — `trigger_correction`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-23 | Le maître du jeu envoie `trigger_correction` depuis Angular | **Seul déclencheur** de la transition `QUESTION_OPEN → QUESTION_CLOSED`. Condition : tous les joueurs requis (CA-17) ont répondu au moment du message **ou** `timer_end` a été envoyé pour cette question ; avec zéro joueur requis la condition est remplie. Sinon : `error` avec code `ANSWERS_PENDING`. Attendre `timer_end` ne suffit pas — le maître doit explicitement envoyer `trigger_correction` |
| CA-24 | Le serveur calcule les scores, les persiste en base et diffuse les résultats | Points d'une réponse correcte = `points` de la question, `0` sinon, sans bonus de rapidité ([VISION.md — Points et classement](../shared/VISION.md#-points-et-classement), décision #119) ; voir section Persistance |
| CA-25 | Le serveur envoie `question_result` individuellement à chaque buzzer | Contient : la bonne réponse, la réponse du joueur, un indicateur `correct` (booléen), les points gagnés sur la question, le score cumulé du joueur |
| CA-26 | Le serveur envoie `question_result_summary` à Angular | Contient : la bonne réponse, le détail complet de tous les joueurs (nom, réponse, temps de réponse, points gagnés, score cumulé), le classement mis à jour |
| CA-27 | La partie passe en `QUESTION_CLOSED` | `GAM_STATUS` mis à jour en base |
| CA-28 | `trigger_correction` reçu alors que l'état n'est pas `QUESTION_OPEN`, ou que la question courante est une SPEED ([US-012 CA-41](US-012-speed-question-workflow.md), décision #147) | Serveur envoie `error` à Angular avec code `INVALID_STATE` |
| CA-29 | `trigger_correction` reçu alors que `timer_end` n'a pas été envoyé pour la question et qu'au moins un joueur requis (CA-17) n'a pas répondu | Serveur envoie `error` à Angular avec code `ANSWERS_PENDING` ; la partie reste en `QUESTION_OPEN` |

> **Précisions de la spec (décisions #133 à #135, constats reportés d'office).**
> - **Joueur requis** : voir CA-17 (#133). Le calcul se refait à chaque réponse acceptée et à chaque déconnexion ou reconnexion (#134) ; `all_answered` part une seule fois par question, à l'admin seul (comme `player_answered`, CA-16), et pas du tout s'il n'y a aucun joueur requis, la correction restant permise.
> - **Garde de `trigger_correction`** : remplie si `timer_end` a été envoyé pour la question **ou** si tous les joueurs requis ont répondu à cet instant ; sinon `ANSWERS_PENDING` (CA-23, CA-29). `timer_end` pose un drapeau « expiré » pour la question et rien d'autre.
> - **À la correction** : un participant sans réponse reçoit `question_result` avec `player_answer: null`, `correct: false`, `points_earned: 0` et son score cumulé inchangé (CA-25) ; il figure dans `question_result_summary` avec `answer: null` et `time_ms: time_limit * 1000` (CA-26, CA-34).
> - **Classement** : `ranking` de `question_result_summary` et de `game_completed` suit la règle de [VISION.md](../shared/VISION.md#-points-et-classement), égalités comprises (décision #136).

> **Précisions du code (décisions #140 et #141).**
> - **Refus `INVALID_STATE`** (CA-28) : le hub résout la partie active comme pour les autres messages de pilotage (#131). Sans partie active, dans un statut autre que `QUESTION_OPEN`, ou pour une question dont ce hub n'a pas révélé les propositions (mémoire de la question vide, hub redémarré, #138), l'admin reçoit seul `error` `INVALID_STATE`, et rien n'est lu ni écrit.
> - **Refus `ANSWERS_PENDING`** (CA-23, CA-29) : la garde (#133) vient ensuite. Elle lit le même calcul des joueurs requis que `all_answered` (#139) ; avec zéro joueur requis elle est remplie. Refusée, l'admin reçoit seul `error` `ANSWERS_PENDING` (message « Some players have not answered yet. », libellé de l'agent) et la partie, le chrono et la mémoire de la question ne changent pas.
> - **Écritures** (CA-27, CA-33, CA-34) : une seule transaction SQLite écrit une ligne de `T_GAME_ANSWER_GAA` par participant de la partie, qu'il ait un buzzer ou non, et fait passer `GAM_STATUS` à `QUESTION_CLOSED` avec `GAM_LAST_UPDATED_AT` ; elle est annulée en bloc si une écriture échoue. `GAA_CREATED_AT` et `GAM_LAST_UPDATED_AT` portent la date du message, `GAA_ID` est un UUIDv7, `GAA_QUESTION_ID` l'identifiant de la question du quiz au rang `GAM_CURRENT_QUESTION_INDEX` (relue au message), `GAA_ANSWER` la lettre reçue (`NULL` sans réponse), `GAA_TIME_MS` le temps de la réponse (#138) ou `time_limit * 1000` sans réponse.
> - **Points** (CA-24, #119) : la bonne proposition est celle des quatre `choices`, A à D dans l'ordre stocké (#132), qui égale `correct_answer` sans tenir compte de la casse (US-005 CA-10). Une réponse égale à sa lettre vaut les `points` de la question ; toute autre valeur, et l'absence de réponse, 0. Une question sans proposition (une SPEED traitée comme un MCQ, `DEBTS.md`) n'a pas de bonne lettre : personne ne marque.
> - **Score cumulé** : `GAA_CUMULATIVE_SCORE` est la somme des `GAA_POINTS_EARNED` que le participant a déjà dans `T_GAME_ANSWER_GAA` pour cette partie, plus les points de la question ; un participant sans réponse garde son score.
> - **À la correction**, le chrono de la question est annulé (le `timer_end` programmé ne part plus, quelle que soit la connexion de l'admin qui l'a démarré), puis `INFO` `GAME_QUESTION_SCORES_SAVED` (`game_id`, `question_index`, `participants_count`) est journalisé.
> - **Résultats envoyés** (CA-25, CA-26, décision #141) : une fois la transaction validée, et seulement si elle l'a été (`INVALID_STATE` et `ANSWERS_PENDING` n'envoient rien de plus), le hub envoie `question_result` à chaque buzzer connecté dont le `sub` est assigné à un participant de la partie (`GPA_BUZZER_SUB`), avec le résultat de ce participant ; un buzzer connecté sans participant dans la partie ne reçoit rien. Il envoie `question_result_summary` à l'admin dont le `trigger_correction` vient d'être traité, qui a ainsi son retour de succès. `correct_answer` est la lettre (A à D) de la bonne proposition, celle qui sert au calcul des points ; une question sans bonne lettre (une SPEED traitée comme un MCQ, `DEBTS.md`) la porte à `null`. `results` suit `participant_order` croissant et porte tous les participants (sans réponse : `answer: null`, `time_ms: time_limit * 1000`). `ranking` porte tous les participants, du mieux classé au moins bien : score cumulé décroissant, puis temps cumulé croissant (somme des `GAA_TIME_MS` enregistrés, question courante comprise), puis `participant_order` croissant ; `rank` = 1 + le nombre de participants strictement mieux classés (1, 1, 3, #136).
> - **Constat reporté sur la reconnexion** (US-019) : un participant sans buzzer assigné, ou dont le buzzer est déconnecté à la correction, ne reçoit pas son `question_result` (personne à qui l'envoyer) et rien ne lui est rejoué à sa reconnexion (comportement actuel, choix d'Olivier du 29/11/2026) ; son résultat reste dans `question_result_summary` et en base. **Amendé le 2026-12-12 (décision #220 ; titre, propositions et `answer_received` livrés par #221, `question_result` livré par #222)** : un buzzer avec siège qui s'authentifie alors que la partie est `QUESTION_CLOSED` reçoit son `question_result` rejoué (US-019 CA-34, CA-35), même déjà reçu ; en `QUESTION_TITLE` et `QUESTION_OPEN` il reçoit `question_title` puis `question_choices` avec `remaining_seconds`, et `answer_received` s'il a déjà répondu (CA-29, CA-30, CA-33, CA-36). Un participant sans buzzer assigné n'a toujours personne à qui envoyer un résultat. `timer_tick` (CA-11) n'est pas rejoué.
> - **Retry et `IN_ERROR`** (CA-35, CA-36, décision #277) : voir « Persistance des scores ». Une erreur SQLite pendant la correction est rejouée ; si les trois tentatives échouent, la partie passe en `IN_ERROR`, le chrono est annulé et l'admin reçoit `INTERNAL_ERROR`, sans fermeture de socket.

### Passage à la question suivante — `trigger_next_question`

| # | Critère | Résultat attendu |
|---|---|---|
| CA-30 | Le maître du jeu envoie `trigger_next_question` depuis Angular | Si questions restantes : `GAM_CURRENT_QUESTION_INDEX` incrémenté, partie repasse en `OPEN` |
| CA-31 | Si c'était la dernière question, la partie passe en `COMPLETED`, puis le serveur diffuse `game_completed` à tous les buzzers connectés et à Angular (décision #120) | `GAM_STATUS` mis à jour en base à `COMPLETED` avant la diffusion ; `game_completed` porte le classement final calculé sur les scores persistés (format ci-dessous) ; **décision #303** : chaque ligne porte aussi `buzzer_username` (le compte du buzzer du participant, `null` sans siège), comme `intermediate_ranking` (US-014) ; les usernames sont lus avant l'écriture de `COMPLETED` : une lecture qui échoue laisse la partie `QUESTION_CLOSED` |
| CA-32 | `trigger_next_question` reçu alors que l'état n'est pas `QUESTION_CLOSED` | Serveur envoie `error` à Angular avec code `INVALID_STATE` |

> **Précisions du code (décision #142).**
> - **Refus `INVALID_STATE`** (CA-32) : le hub résout la partie active (#117, #131). Sans partie active (aucune partie, ou toutes finies : une partie `COMPLETED` n'en est plus une), ou dans un statut autre que `QUESTION_CLOSED`, l'admin reçoit seul `error` `INVALID_STATE` ; rien n'est lu ni écrit.
> - **« Dernière question »** (CA-30, CA-31) : le hub regarde si le quiz a une question au rang suivant (`GAM_CURRENT_QUESTION_INDEX + 1`) dans sa liste ordonnée ; il ne lit pas la question.
> - **Questions restantes** (CA-30) : `GAM_CURRENT_QUESTION_INDEX` est incrémenté, `GAM_STATUS` passe à `OPEN` et `GAM_LAST_UPDATED_AT` prend la date du message, dans une seule écriture. **Aucun message n'est envoyé**, ni aux buzzers ni à l'admin : le CDC n'en prévoit pas, l'admin n'a donc pas de retour de succès (le `question_title` de la question suivante, à son prochain `trigger_title`, en est la suite visible).
> - **Dernière question** (CA-31) : `GAM_STATUS` passe à `COMPLETED` avec `GAM_LAST_UPDATED_AT` (date du message) ; l'index ne change pas. Une fois l'écriture faite, et seulement alors, `game_completed` est envoyé à tous les buzzers connectés, avec ou sans participant dans la partie, et à l'admin qui a envoyé `trigger_next_question`. Son `ranking` est celui de la règle de #136 (même forme, même tri, mêmes rangs ex æquo 1, 1, 3), calculé sur les scores persistés par la correction, lus juste avant l'écriture de `COMPLETED` (ils ne changent pas entre les deux) ; tous les participants y figurent. Un buzzer ou un admin déconnecté à cet instant ne reçoit rien et rien ne lui est rejoué (#120, US-019).
> - **Erreur SQLite** : l'écriture est rejouée (CA-35, CA-36, #277) ; la lecture des scores ne l'est pas : son échec suit le chemin existant, la socket de l'admin se ferme en `1011` (US-009 CA-24) et la partie reste `QUESTION_CLOSED`, sans message. Si l'écriture échoue trois fois, la partie passe en `IN_ERROR` et l'admin reçoit `INTERNAL_ERROR`.

### Persistance des scores

| # | Critère | Résultat attendu |
|---|---|---|
| CA-33 | À la fin de chaque question (déclenchement de la correction), les données sont sauvegardées en base pour chaque participant | Réponse donnée, temps de réponse (ms), points gagnés sur la question, score cumulé mis à jour |
| CA-34 | À la correction, tout participant de la partie sans réponse enregistrée (joueur qui n'a pas répondu, buzzer déconnecté, participant sans buzzer assigné) est enregistré avec `answer: null`, `time_ms: time_limit * 1000`, `points_earned: 0`, que la correction vienne avant ou après `timer_end` (décision #135) | Une ligne par participant et par question ; score cumulé inchangé |
| CA-35 | En cas d'erreur SQLite lors de la sauvegarde, le serveur effectue jusqu'à 3 tentatives | Délai exponentiel entre les tentatives : **100 ms puis 200 ms** (décision #277). S'applique à toute écriture du pilote (`transition`, passage à la question suivante, correction), MCQ et SPEED, par un point unique ; la lecture n'est pas rejouée |
| CA-36 | Après 3 tentatives échouées, la partie passe en `IN_ERROR`, le serveur envoie `error` à Angular avec code `INTERNAL_ERROR` | Log `ERROR` avec détail technique. **Précisé (décision #277)** : `error` `INTERNAL_ERROR` (« The game is in error: its state could not be saved. ») va à l'admin connecté seul, que le message en échec vienne de l'admin, d'un buzzer ou d'un chrono ; aucun buzzer ne reçoit rien ; aucune socket n'est fermée ; le chrono de la question est annulé ; log `ERROR` `GAME_IN_ERROR` (`game_id`, `cause`). Si l'écriture d'`IN_ERROR` échoue aussi, l'échec de la sauvegarde ferme la socket de l'émetteur en `1011` (US-009 CA-24) et l'état ne change pas |
| CA-37 | En cas de crash serveur en cours de question (état `QUESTION_TITLE` ou `QUESTION_OPEN`), la reprise repart de la dernière question complètement terminée | La question interrompue est rejouée depuis `OPEN` |

### Sécurité et transversalité

| # | Critère | Résultat attendu |
|---|---|---|
| CA-38 | Seul le client authentifié avec le rôle `admin` peut envoyer des messages de pilotage | Buzzer envoyant un message de pilotage → ignoré silencieusement, log `WARN` |
| CA-39 | Seul un client authentifié avec le rôle `buzzer` peut envoyer `answer` | Angular envoyant `answer` → ignoré silencieusement, log `WARN` |
| CA-40 | Le premier message d'un client non authentifié qui n'est pas un `auth` valide ferme la connexion (aligné sur US-009 CA-10 et CA-11, décision #129) | Code de fermeture `4001` avec raison "Invalid token." |
| CA-41 | Tout message avec un `type` inconnu est ignoré | Ignoré silencieusement, log `WARN` |
| CA-42 | Tout message avec un JSON invalide est ignoré | Ignoré silencieusement, log `WARN` |
| CA-43 | Tout message avec des champs manquants ou invalides (décision #321) | Ignoré silencieusement, log `WARN`, comme CA-41 et CA-42 : aucune réponse. `answer` sans valeur `A`, `B`, `C` ou `D` l'est par CA-20. Quatre messages reçoivent `error` `INVALID_MESSAGE` à l'émetteur seul (connexion maintenue) : `auth_refresh` sans `token` chaîne (US-021 CA-16, CA-17), `trigger_system_sound` et `play_sound` à `sound_id` ou `targets` invalide (US-018, US-017), `trigger_media` à `media` invalide (US-016) |

> **Note du 2027-01-02 (décisions #54, #67 et #320)** — CA-44 (« Tests unitaires et d'intégration — Couverture de tests ≥ 90% ») est retiré, comme CA-6 d'US-001 : la couverture relève de la méthode TDD, pas d'un critère d'acceptance (le seuil global de 90 % est appliqué par la CI, décision #67 ; la règle « un CA = au moins un test » est inchangée). Le bandeau « Exigence de couverture » est retiré avec lui. La numérotation des autres CA est conservée : il n'y a donc pas de CA-44.

---

## 🔧 Spécifications techniques

Voir les [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour la stack complète, les principes d'architecture (KISS, DRY, YAGNI, SOLID) et les conventions de données.

### Extension du schéma de la table `T_GAME_GAM`

#### Ajout de la colonne `GAM_CURRENT_QUESTION_INDEX`

Une colonne est ajoutée à la table existante `T_GAME_GAM` (définie dans l'US-010) :

```sql
ALTER TABLE T_GAME_GAM ADD COLUMN GAM_CURRENT_QUESTION_INDEX INTEGER NOT NULL DEFAULT 0;
```

#### Contrainte CHECK — Pas de modification requise

> ⚠️ **Clarification importante** — **Aucune modification du CHECK sur `GAM_STATUS` n'est effectuée en US-011.**
>
> **Raison pragmatique :** La contrainte `CHECK (GAM_STATUS IN (...))` a été définie **intégralement lors de l'US-010** en incluant tous les états documentés, y compris les nouveaux états MCQ (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_CLOSED`, `QUESTION_BUZZED`). Cette approche anticipée **évite une recréation destructive de table en US-011**.
>
> **Pourquoi c'est nécessaire :** SQLite ne supporte pas `ALTER COLUMN` et interdit la modification de contraintes `CHECK` existantes via `ALTER TABLE`. La seule solution serait de recréer intégralement `T_GAME_GAM`, migrer les données, puis supprimer l'ancienne table — une opération destructive et complexe. En définissant le CHECK complètement dès l'origine, on évite ce problème lors des migrations ultérieures.
>
> **En US-010**, le CHECK inclut donc : `'PENDING'`, `'OPEN'`, `'QUESTION_TITLE'`, `'QUESTION_OPEN'`, `'QUESTION_BUZZED'`, `'QUESTION_CLOSED'`, `'COMPLETED'`, `'IN_ERROR'`.
>
> **En US-011**, on ajoute simplement la colonne `GAM_CURRENT_QUESTION_INDEX` — le CHECK reste inchangé et fonctionnel pour les nouveaux états.

### Nouvelle table — Résultats par question

```sql
CREATE TABLE IF NOT EXISTS T_GAME_ANSWER_GAA
(
    GAA_ID           TEXT    PRIMARY KEY,
    GAA_GAME_ID      TEXT    NOT NULL REFERENCES T_GAME_GAM (GAM_ID) ON DELETE CASCADE,
    GAA_QUESTION_ID  TEXT    NOT NULL REFERENCES T_QUESTION_QST (QST_ID),
    GAA_PARTICIPANT_ORDER INTEGER NOT NULL,
    GAA_ANSWER       TEXT    DEFAULT NULL,
    GAA_TIME_MS      INTEGER NOT NULL,
    GAA_POINTS_EARNED INTEGER NOT NULL DEFAULT 0,
    GAA_CUMULATIVE_SCORE INTEGER NOT NULL DEFAULT 0,
    GAA_CREATED_AT   TEXT    NOT NULL,
    UNIQUE (GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER)
);
```

### Machine à états complète

```
PENDING
  └─► OPEN
        └─► QUESTION_TITLE       (trigger_title)
              └─► QUESTION_OPEN  (trigger_choices + démarrage chrono)
                    └─► QUESTION_CLOSED  (trigger_correction)
                          ├─► OPEN           (trigger_next_question — questions restantes)
                          └─► COMPLETED      (trigger_next_question — dernière question)

IN_ERROR  ← depuis tout état en cas d'erreur SQLite après 3 tentatives
```

| Transition | Déclencheur | Condition |
|---|---|---|
| `OPEN → QUESTION_TITLE` | `trigger_title` (admin) | Questions restantes disponibles |
| `QUESTION_TITLE → QUESTION_OPEN` | `trigger_choices` (admin) | État = `QUESTION_TITLE` |
| `QUESTION_OPEN → QUESTION_CLOSED` | `trigger_correction` (admin) | Tous les joueurs requis (CA-17) ont répondu **ou** `timer_end` envoyé — le `trigger_correction` **doit** être envoyé pour effectuer la transition |
| `QUESTION_CLOSED → OPEN` | `trigger_next_question` (admin) | Questions restantes disponibles |
| `QUESTION_CLOSED → COMPLETED` | `trigger_next_question` (admin) | Dernière question atteinte ; le serveur diffuse ensuite `game_completed` |
| `* → IN_ERROR` | Serveur | Échec SQLite après 3 tentatives |

> ⚠️ **Clarification importante** — `timer_end` est purement **informatif** : il signale au maître que le chrono a expiré, mais **ne déclenche pas automatiquement la transition**, et **n'enregistre aucun joueur** (décision #135). Le maître doit explicitement envoyer `trigger_correction` pour passer à `QUESTION_CLOSED`.

### Chronomètre — Approche hybride

```
trigger_choices reçu
  → 1. Démarrage setInterval (tick toutes les 5s) + setTimeout (expiration)
  → 2. Diffusion question_choices avec { started_at, time_limit }
       Les clients calculent le temps restant localement pour l'affichage
  → 3. Toutes les 5s : diffusion timer_tick { remaining_seconds }
       Les clients corrigent leur dérive locale
  → 4a. À expiration du setTimeout : serveur envoie timer_end (informatif)
        → Drapeau « expiré » posé pour la question (rien n'est enregistré)
        → ⚠️ La transition vers QUESTION_CLOSED n'est PAS automatique
  → 4b. trigger_correction reçu (tous les joueurs ont répondu OU timer_end reçu)
        → Seul déclencheur de la transition QUESTION_OPEN → QUESTION_CLOSED
        → clearInterval + clearTimeout
        → Enregistrement des participants sans réponse (CA-34), calcul + persistance des scores
```

### Traitement atomique des réponses (race condition)

Les réponses des buzzers et l'expiration du chrono sont traitées de manière atomique via une **file de traitement synchrone** en mémoire. Une réponse reçue dans la même boucle d'événement que `timer_end` est :
- **Acceptée** si elle est traitée avant `timer_end`
- **Rejetée** si `timer_end` a déjà été traité

### Format des messages WebSocket

**Pilotage — Angular → Serveur**

```json
{ "type": "trigger_title" }
{ "type": "trigger_choices" }
{ "type": "trigger_correction" }
{ "type": "trigger_next_question" }
```

**Diffusion — Serveur → Buzzers + Angular**

```json
{
  "type": "question_title",
  "question_index": 0,
  "question_type": "MCQ",
  "title": "Quelle est la capitale de la France ?",
  "time_limit": 30
}
```

```json
{
  "type": "question_choices",
  "choices": ["Paris", "Lyon", "Marseille", "Toulouse"],
  "started_at": "2026-03-17T14:30:00.000Z",
  "time_limit": 30
}
```

```json
{ "type": "timer_tick", "remaining_seconds": 25 }
```

```json
{ "type": "timer_end" }
```

**Réponse buzzer — Buzzer → Serveur**

```json
{ "type": "answer", "value": "A" }
```

**Accusé de réception — Serveur → Buzzer**

```json
{ "type": "answer_received" }
```

**Notification temps réel — Serveur → Angular**

```json
{
  "type": "player_answered",
  "participant_order": 2,
  "participant_name": "Bob",
  "answer": "A",
  "time_ms": 4230
}
```

```json
{ "type": "all_answered" }
```

**Résultat individuel — Serveur → Buzzer (individuel)**

```json
{
  "type": "question_result",
  "correct_answer": "A",
  "player_answer": "A",
  "correct": true,
  "points_earned": 10,
  "cumulative_score": 35
}
```

**Résultat complet — Serveur → Angular**

```json
{
  "type": "question_result_summary",
  "correct_answer": "A",
  "results": [
    {
      "participant_order": 1,
      "participant_name": "Alice",
      "answer": "A",
      "time_ms": 3100,
      "correct": true,
      "points_earned": 10,
      "cumulative_score": 45
    },
    {
      "participant_order": 2,
      "participant_name": "Bob",
      "answer": "C",
      "time_ms": 5200,
      "correct": false,
      "points_earned": 0,
      "cumulative_score": 25
    },
    {
      "participant_order": 3,
      "participant_name": "Charlie",
      "answer": null,
      "time_ms": 30000,
      "correct": false,
      "points_earned": 0,
      "cumulative_score": 30
    }
  ],
  "ranking": [
    { "rank": 1, "participant_name": "Alice", "cumulative_score": 45, "total_time_ms": 8300 },
    { "rank": 2, "participant_name": "Charlie", "cumulative_score": 30, "total_time_ms": 45000 },
    { "rank": 3, "participant_name": "Bob", "cumulative_score": 25, "total_time_ms": 12400 }
  ]
}
```

**Fin de partie — Serveur → Buzzers + Angular**

```json
{
  "type": "game_completed",
  "ranking": [
    { "rank": 1, "participant_name": "Alice", "cumulative_score": 45, "total_time_ms": 8300 },
    { "rank": 2, "participant_name": "Charlie", "cumulative_score": 30, "total_time_ms": 45000 },
    { "rank": 3, "participant_name": "Bob", "cumulative_score": 25, "total_time_ms": 12400 }
  ]
}
```

> Même contenu et même ordre que le `ranking` de `question_result_summary` (tri et égalités : [VISION.md](../shared/VISION.md#-points-et-classement), décision #136 : deux participants à égalité de score et de temps cumulé portent le même `rank`, le suivant saute les rangs pris — 1, 1, 3 — et ils se suivent par `participant_order` croissant), tous les participants y figurent. Le message est identique pour les buzzers et pour Angular. Il est diffusé pour une dernière question MCQ comme pour une dernière question SPEED (US-012 CA-33).

**Erreurs — Serveur → Client émetteur**

```json
{
  "type": "error",
  "code": "INVALID_STATE",
  "message": "This action is not allowed in the current game state."
}
```

### Catalogue des codes d'erreur WebSocket

| Code | Contexte |
|---|---|
| `INVALID_STATE` | Transition d'état non autorisée depuis l'état courant |
| `NO_MORE_QUESTIONS` | `trigger_title` reçu alors que toutes les questions ont été jouées |
| `ANSWERS_PENDING` | `trigger_correction` reçu alors que `timer_end` n'a pas été envoyé et qu'au moins un joueur requis n'a pas répondu |
| `INVALID_MESSAGE` | Message avec champs manquants ou invalides |
| `INTERNAL_ERROR` | Erreur SQLite après 3 tentatives — partie passée en `IN_ERROR` |

### Versioning API

Voir [Conventions techniques](../shared/CONVENTIONS-TECHNIQUES.md) pour le versioning API. Base URL WebSocket : `wss://<ip>:<port>/ws`

### Structure des fichiers

```
src/
  game/
    gameWorkflow.js          ← machine à états, orchestration du workflow MCQ
    gameTimer.js             ← gestion du chronomètre hybride (tick + expiration)
    gameAnswerProcessor.js   ← traitement atomique des réponses
  game/__tests__/
    gameWorkflow.test.js
    gameTimer.test.js
    gameAnswerProcessor.test.js
  repositories/
    gameAnswerRepository.js  ← CRUD T_GAME_ANSWER_GAA
  repositories/__tests__/
    gameAnswerRepository.test.js
```

---

## 📝 Logging structuré

### Format JSON

**Déclenchement d'une étape de question ([US-022](US-022-logging.md) CA-40, à coder, décision #322) :**

```json
{
  "timestamp": "2026-03-17T14:30:00.000Z",
  "level": "INFO",
  "event": "GAME_QUESTION_STATE_CHANGED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "question_index": 0,
  "new_status": "QUESTION_OPEN"
}
```

**Réponse ignorée (doublon, hors état, race condition) :**

```json
{
  "timestamp": "2026-03-17T14:30:05.000Z",
  "level": "WARN",
  "event": "GAME_ANSWER_IGNORED",
  "reason": "Duplicate answer",
  "participant_order": 2,
  "game_id": "018e4f5d-0000-7000-8000-000000000001"
}
```

**Réponse ignorée (buzzer non assigné à un participant — CA-22) :**

```json
{
  "timestamp": "2026-03-17T14:30:05.000Z",
  "level": "WARN",
  "event": "GAME_ANSWER_IGNORED",
  "reason": "UNKNOWN_PARTICIPANT",
  "participant_order": null,
  "sub": "019cfd8d-d717-72c7-9352-ef9936c4c5ec"
}
```

> Ce log indique que le buzzer est authentifié mais son `sub` n'a pas été assigné à un participant lors du démarrage de la partie (voir [US-010 — Assignation buzzer → participant](US-010-game-crud.md#assignation-buzzer--participant-au-démarrage-gpa_buzzer_sub)). Causes possibles : le buzzer s'est connecté **après** le démarrage de la partie, ou le `Map<sub, participant_order>` n'a pas été initialisé correctement.

**Scores persistés :**

```json
{
  "timestamp": "2026-03-17T14:30:32.000Z",
  "level": "INFO",
  "event": "GAME_QUESTION_SCORES_SAVED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "question_index": 0,
  "participants_count": 3
}
```

**Erreur de persistance :**

```json
{
  "timestamp": "2026-03-17T14:30:33.000Z",
  "level": "ERROR",
  "event": "GAME_SCORES_SAVE_FAILED",
  "game_id": "018e4f5d-0000-7000-8000-000000000001",
  "attempt": 3,
  "error": "SQLITE_BUSY"
}
```

---

## 🔌 Architecture WebSocket — Workflow MCQ

### Flux complet d'une question MCQ

```
[Angular] trigger_title
  → Serveur : OPEN → QUESTION_TITLE
  → Broadcast question_title (tous buzzers + Angular)

[Angular] trigger_choices
  → Serveur : QUESTION_TITLE → QUESTION_OPEN
  → Broadcast question_choices (tous buzzers + Angular)
  → Démarrage chrono hybride (tick/5s + expiration)

[Buzzers] answer { value: "A"|"B"|"C"|"D" }
  → Serveur : validation (état, doublon, appartenance)
  → answer_received → buzzer émetteur
  → player_answered → Angular
  → Si tous les joueurs requis ont répondu → all_answered → Angular (admin seul, une fois)

[Serveur] timer_end (expiration) — informatif uniquement
  → Drapeau « expiré » posé pour la question (rien n'est enregistré)
  → ⚠️ N'entraîne PAS la transition

[Angular] trigger_correction (condition : tous les joueurs requis ont répondu OU timer_end envoyé, sinon ANSWERS_PENDING)
  → Seul déclencheur de la transition QUESTION_OPEN → QUESTION_CLOSED
  → Serveur : calcul + persistance des scores (3 tentatives)
  → question_result → chaque buzzer individuellement
  → question_result_summary → Angular

[Angular] trigger_next_question
  → Questions restantes → QUESTION_CLOSED → OPEN
  → Dernière question → QUESTION_CLOSED → COMPLETED, puis broadcast game_completed (tous buzzers + Angular)
```

### Clarification : Rôle de `timer_end` et de `trigger_correction`

> **`timer_end` est purement informatif.** À l'expiration du chronomètre, le serveur envoie `timer_end` à tous les buzzers et à Angular pour signaler que le temps est écoulé ; il n'enregistre personne (les joueurs sans réponse le sont à la correction, CA-34, décision #135). **Cependant, `timer_end` ne déclenche pas automatiquement la transition vers `QUESTION_CLOSED`.**
>
> **`trigger_correction` est le seul déclencheur** de la transition `QUESTION_OPEN → QUESTION_CLOSED`. Le maître du jeu doit explicitement envoyer `trigger_correction` pour passer à la correction, même s'il a reçu `timer_end`.
>
> Scénarios :
> - **Cas normal** : Avant expiration, tous les joueurs requis répondent → serveur envoie `all_answered` → maître envoie `trigger_correction` → transition
> - **Cas expiration** : Chrono expire → serveur envoie `timer_end` (signal seul) → maître envoie `trigger_correction` → transition
> - **Attendre `timer_end` ne suffit pas** : Le serveur n'envoie jamais la transition automatiquement, même après `timer_end`. Le maître doit toujours prendre la décision consciente d'envoyer `trigger_correction`.

### Réutilisation de l'US-009 et résolution `sub → participant_order`

Le registre des connexions WebSocket (`Map<sub, { ws, role, username, connectedAt }>`) défini dans l'US-009 est utilisé directement pour :
- Identifier l'émetteur de chaque message (rôle `admin` ou `buzzer`)
- Diffuser les messages aux buzzers participants
- Envoyer les résultats individuellement à chaque buzzer

#### Résolution `sub → participant_order` lors du traitement des réponses

Lorsque le serveur reçoit un message `answer` ou `buzz` d'un buzzer, il doit résoudre le `sub` JWT de l'émetteur en un `participant_order` pour identifier le participant dans la partie. Cette résolution utilise le **`Map<sub, participant_order>`** (nommé `participantOrderBySub`) construit lors du démarrage de la partie (US-010, CA-65 à CA-67).

**Flux de résolution :**

```
Message answer/buzz reçu via WebSocket
  → 1. Identifier le sub de l'émetteur depuis le registre WebSocket (US-009)
  → 2. Vérifier que le rôle est "buzzer" (sinon → ignorer, log WARN)
  → 3. Chercher le sub dans participantOrderBySub
     → Si trouvé → participant_order résolu, continuer le traitement
     → Si non trouvé → UNKNOWN_PARTICIPANT, ignorer silencieusement, log WARN
  → 4. Utiliser participant_order pour enregistrer la réponse et notifier Angular
```

**Source du `Map<sub, participant_order>` :**

- **Construction initiale** : au démarrage de la partie (`PENDING → OPEN`), à partir des buzzers connectés assignés aux participants par ordre de connexion. L'assignation est persistée dans `T_GAME_PARTICIPANT_GPA.GPA_BUZZER_SUB` (US-010, CA-65).
- **Reconstruction après crash** : au redémarrage du serveur, le `Map` est reconstruit depuis la base de données via `SELECT GPA_BUZZER_SUB, GPA_ORDER FROM T_GAME_PARTICIPANT_GPA WHERE GPA_GAME_ID = ? AND GPA_BUZZER_SUB IS NOT NULL` (voir [US-019](US-019-game-recovery.md)).

> ⚠️ **Sans ce `Map`**, le serveur ne peut pas résoudre `sub → participant_order` et toutes les réponses sont rejetées avec la raison `UNKNOWN_PARTICIPANT` (voir CA-22). Ce `Map` doit être initialisé **avant** que la première question ne soit déclenchée.

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| Machine à états complète de la partie (tous les états MCQ) | Workflow SPEED (US dédiée — US-012) |
| Pilotage WebSocket par le maître du jeu (4 messages) | Classement intermédiaire à la demande (US dédiée) |
| Réception et validation des réponses A/B/C/D | Upload et gestion des fichiers médias des questions |
| Chronomètre hybride côté serveur (tick/5s + expiration) | Interface Angular (hors périmètre serveur) |
| Notification temps réel des réponses vers Angular | Firmware ESP32-S3 |
| Résultats individuels par buzzer et résumé complet Angular | Déploiement / CI-CD |
| Persistance des réponses et scores (T_GAME_ANSWER_GAA) | |
| Retry x3 sur erreur SQLite avant passage en IN_ERROR | |
| Reprise après crash à la dernière question terminée | |
| Gestion complète des cas d'erreur (E-01 à E-21) | |

---

## 🔍 Points de vigilance

### Race condition réponse / expiration chrono

Le serveur Node.js est mono-thread mais la boucle d'événements peut traiter un message `answer` et le callback `timer_end` dans le même cycle. Une **file de traitement synchrone** garantit qu'une réponse est soit acceptée avant l'expiration, soit rejetée après. Le timestamp serveur de réception du message `answer` est comparé au timestamp d'expiration du chrono pour trancher les cas limites.

### Traitement atomique de la persistance — MCQ uniquement

La sauvegarde des scores en fin de question implique plusieurs écritures en base (`T_GAME_ANSWER_GAA` + `T_GAME_GAM`). Ces écritures doivent être effectuées dans une **transaction SQLite atomique**. En cas d'échec, la transaction est rollbackée avant le retry suivant.

**Note** : Cette persistance systématique (une ligne par participant) s'applique aux questions MCQ. Pour les questions SPEED (US-012), seul le gagnant est persisté dans `T_GAME_ANSWER_GAA`, ou aucune ligne si aucun gagnant (voir [US-012 — Cohérence MCQ / SPEED](US-012-speed-question-workflow.md#cohérence-mcq--speed-dans-t_game_answer_gaa)).

### Buzzers non connectés en cours de partie

Un participant dont le buzzer n'est plus connecté (US-009) ou n'a pas de buzzer assigné (US-010 CA-66) n'est pas un joueur requis (CA-17) : il ne bloque pas le déclenchement de la correction, et s'il n'a pas répondu il est enregistré à la correction comme n'ayant pas répondu (CA-34 : `answer: null`, `time_ms: time_limit * 1000`, `points_earned: 0`). Une réponse déjà donnée avant la déconnexion reste acquise. Un buzzer qui se reconnecte (même `sub`, US-009 CA-13) redevient requis s'il n'a pas répondu. Un buzzer mort que le hub croit encore connecté bloque `all_answered` et la correction jusqu'à `timer_end` (décision #133) ; le heartbeat d'US-015 (jalon « partie réelle fiable », décision #164) le retire du registre après environ 90 à 120 s, ce qui ne libère pas la question en cours mais réévalue `all_answered` (décision #134) pour les suivantes.

### Unicité de la partie active

Étant donné qu'une seule partie peut être en état actif à la fois (contrainte de l'US-010), le serveur n'a pas besoin de l'`id` de la partie dans les messages WebSocket de pilotage — il résout directement la partie active via `SELECT ... WHERE GAM_STATUS NOT IN ('COMPLETED', 'IN_ERROR')`.

### Dépendance d'implémentation avec US-010 et clarification de la garde `QUIZ_IN_USE`

La garde `QUIZ_IN_USE` de l'US-008 (CA-38 et CA-39) — qui empêche la suppression d'un quiz référencé par une partie active — est **définie en US-008** mais **activée (implémentée) en US-010**.

Cette US-011 étend les états d'une partie active aux états intermédiaires (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_CLOSED`). La garde s'applique désormais à tous ces états également, sans changement d'implémentation requis en US-011 : le contrôle en US-010 vérifiera l'existence de parties avec `GAM_STATUS NOT IN ('COMPLETED', 'IN_ERROR')`, ce qui englobera automatiquement les nouveaux états de US-011.
