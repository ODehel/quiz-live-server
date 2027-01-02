# Décisions de conception — quiz-live-server

Journal append-only des décisions de conception tranchées en session, avec le fait qui les a forcées. Une décision revue donne une **nouvelle** entrée qui référence l'ancienne, jamais une réécriture. Seules les décisions de *conception* y figurent (contrat, emplacement, responsabilité) ; les leçons de méthode restent dans les récaps.

Format : **Contexte** (le fait qui a forcé le choix) · **Décision** · **Conséquences** (ce que ça engage, dettes créées).

L'en-tête de chaque décision porte le **titre du commit** qui l'a livrée, pas son hash : le titre est connu avant le commit, et `git log --grep` le retrouve.

---

## #1 — Le lecteur valide la forme d'un UUID, le producteur garantit sa version

*`feat(questions): reject the retrieval of a question with a malformed id with a 400` — US-005/CA-24.*

**Contexte.** `GET /api/v1/questions/:id` doit répondre `400 INVALID_UUID` sur un id « pas un UUID valide » (CA-24). Réutiliser `Uuidv7Validator` (déjà employé par le `POST` sur `theme_id`) a fait tomber CA-23 : l'id « inexistant » du curl de la spec, `018e4f5a-0000-0000-0000-000000000000`, a un nibble de version `0` — bien formé, mais pas v7.

**Décision.** Le `GET` valide la **forme** (`8-4-4-4-12` hexadécimal, toute version) via un nouveau `UuidFormatValidator`, distinct de `Uuidv7Validator`. Ce n'est pas au lecteur de vérifier la version : c'est le `POST` qui génère les ids et garantit v7. Exiger v7 en lecture ferait fuir une contrainte interne dans le contrat public. L'id du test CA-23 reste celui de la spec.

**Conséquences.** Deux validateurs derrière la même interface `UuidValidator`. Le `POST` exige encore v7 sur `theme_id` (CA-8 dit aussi « UUID valide ») : question ouverte, à trancher sous son propre rouge — si la même logique s'applique, `Uuidv7Validator` n'aura plus de consommateur dans les routes. Cf. `DEBTS.md`, questions/.

---

## #2 — Les erreurs génériques vivent dans `common/`, les erreurs métier restent locales

*`feat(questions): reject the retrieval of an unknown question with a 404` — US-005/CA-23.*

**Contexte.** CA-23 demande un `404` avec le code **standard** `NOT_FOUND` (`error-codes.md`), là où les thèmes utilisent `ThemeNotFoundError` → `THEME_NOT_FOUND` (code non standard, format court). Il fallait choisir où faire naître l'exception que le service lève.

**Décision.** `NotFoundError` est créée dans `common/` — erreur générique, comme le code qu'elle porte. C'est la première classe dans `common/` (qui ne contenait que des interfaces et constantes). Elle reste **vide** (`extends Error {}`) : le message et la ressource sont produits par la route dans le body, aucun rouge n'a demandé plus. Les erreurs à code spécifique (`ThemeNotFoundError`, `ConflictError`, `InvalidThemeError`) restent locales à leur domaine ; migration vers `common/` à la troisième occurrence.

**Conséquences.** `ConflictError` existe en double (`themes/`, `questions/`) en attendant la 3ᵉ occurrence. `ThemeNotFoundError` rejoindra `NotFoundError` avec la mise au format standard des erreurs thèmes. Cf. `DEBTS.md`, questions/ et themes/.

---

## #3 — `GET /:id` ne traduit que `NotFoundError` ; les autres erreurs remontent brutes

*`feat(questions): reject the retrieval of an unknown question with a 404` — US-005/CA-23.*

**Contexte.** Le `POST` enveloppe son appel service dans `try/catch → sendError` avec une chaîne `instanceof` qui couvre CA-54 (`500` sans détails). Pour le `GET`, deux chemins : (a) réutiliser `sendError` et y ajouter une branche `NotFoundError` — DRY, couvre CA-54 sur le `GET` **sans test** ; (b) `try/catch` local ne connaissant que `NotFoundError`, tout le reste relancé.

**Décision.** (b) — « aucun test ne le demande ». Le pas strictement minimal, qui laisse CA-54 sur le `GET` honnêtement ouvert plutôt que couvert sans preuve.

**Conséquences.** Une erreur inattendue sur le `GET` donne aujourd'hui le `500` par défaut de Fastify, pas le body standard. Dette explicite, un seul rouge pour la solder. Cf. `DEBTS.md`, questions/.

---

## #4 — Le `POST` valide aussi la forme de `theme_id`, pas sa version

*`feat(questions): reject a question with a malformed theme_id with the INVALID_UUID error body` — US-005/CA-7, CA-8. Étend #1.*

**Contexte.** #1 laissait ouverte la question du `POST`, qui exigeait v7 sur `theme_id`. L'exemple curl de CA-7 (`US-005:262`) utilise `018e4f5a-0000-0000-0000-000000000000` — bien formé, version `0` — et attend `400 INVALID_THEME`. Le test CA-7 contournait le validateur v7 avec un id fabriqué ; remis sur l'id de la spec, il tombait en `INVALID_UUID`.

**Décision.** Le `POST` utilise `UuidFormatValidator` sur `theme_id`. Même argument que #1 : un `theme_id` référence un thème *existant*, dont la version est garantie par son producteur ; le lecteur ne vérifie que la forme. Le test CA-7 porte l'id de la spec. CA-8 répond désormais le body standard `INVALID_UUID`.

**Conséquences.** `Uuidv7Validator` n'a plus de consommateur dans les routes ; il reste testé et disponible pour le producteur d'ids (CA-16), pas de suppression sans rouge qui la demande. `sendInvalidUuid` extrait à la 2ᵉ occurrence, local à `question-route.ts`.

---

## #5 — `GET /:id` traduit toutes ses erreurs via `sendError`, comme le `POST`

*`feat(questions): translate an unexpected error on GET /:id into the standard 500 body` — US-005/CA-54. Révise #3.*

**Contexte.** CA-54 sur le `GET` : une erreur inattendue du service (`SQLITE_BUSY`) sortait avec le `500` par défaut de Fastify, message technique inclus dans le body. Le rouge a forcé la traduction que #3 avait laissée ouverte « faute de test ».

**Décision.** Le `GET` appelle `sendError`, où la branche `NotFoundError` a migré ; `POST` et `GET` ont le même `catch`. Un seul traducteur d'erreurs par route, lisible et DRY, plutôt que la forme alternative (`sendError` appelé depuis le `else` du `GET`, `NotFoundError` restant local).

**Conséquences.** Chaque route hérite de branches qu'elle ne lève pas (`404` sur le `POST`, `409`/`INVALID_THEME` sur le `GET`) : inertes, prix accepté d'une chaîne `instanceof` centralisée. Le log au niveau `error` sur le `GET` n'a pas de test propre : il est garanti par la réutilisation de `sendError`, testé sur le `POST`. Dette « `GET /:id` relance brut » soldée.

---

## #6 — Les règles métier vivent dans le service ; la route ne garde que la forme

*`feat(questions): reject an invalid question type with the VALIDATION_ERROR body carrying its message` — US-005/CA-6.*

**Contexte.** CA-6 : `type: "OPEN"` répondait `400` à body vide depuis une garde locale au `POST`, avant tout appel au service — et le service, lui, traitait `"OPEN"` comme un SPEED et créait la question. Deux couches, deux comportements, aucun conforme.

**Décision.** Le contrôle du type migre dans `createQuestion`, en première ligne (c'est le discriminant dont tout le reste dépend), et lève `ValidationError` porteuse d'un message. La route supprime sa garde et se contente de traduire : sa branche `VALIDATION_ERROR` renvoie `error.message`. La route ne garde que le contrôle de *forme* (`UuidFormatValidator`, #1) ; toute règle *métier* appartient au service.

**Conséquences.** `CreateQuestionInput` est exporté (type d'entrée réel du service). Le message est asserté au service, pas à la route (qui ne voit qu'un mock). Les autres règles lèvent encore `ValidationError()` sans message → `message: ""` dans le body : dette inscrite dans `DEBTS.md`.

---

## #7 — Le schéma du `POST` questions est compilé par un Ajv local au plugin

*`feat(questions): reject unknown fields on creation` — US-005/CA-18, CA-19.*

**Contexte.** CA-18 : `image_path` dans le body devait répondre `400 UNKNOWN_FIELDS`. Avec `additionalProperties: false` et l'Ajv par défaut de Fastify (`removeAdditional: true`), le champ était retiré en silence et la question créée (`201`).

**Décision.** `questionRoute` pose son propre compilateur (`setValidatorCompiler`, `new Ajv()` nu) plutôt que de régler `removeAdditional` sur l'instance Fastify. Le schéma et la règle qui lui donne son sens vivent dans le même fichier ; un `Fastify()` créé sans option ne peut pas faire mentir le schéma. L'erreur est traduite dans le handler (`attachValidation`), à côté de la garde UUID : la route garde la forme (#6).

**Conséquences.** `ajv` devient une dépendance directe (8.20.0, version partagée avec Fastify). Plus de coercition ni de valeurs par défaut Fastify pour ce plugin. Les thèmes gardent leur mécanisme (`bodyHasUnknownFields`) : deux mécanismes pour un même code, dette inscrite. Le schéma ne porte que la liste des champs connus : ni `required`, ni types.

---

## #8 — La présence d'un champ requis est une règle de forme, gardée par la route seule

*`refactor(questions): leave the correct_answer presence guard at the route only` — error-codes/VALIDATION_ERROR.*

**Contexte.** Depuis `feat(questions): name correct_answer among the missing fields at creation`, `correct_answer` figure dans le `required` du schéma : la route répond `400 VALIDATION_ERROR` avant d'appeler le service. La garde `correct_answer == null` de `createQuestion` n'était plus atteinte que par ses propres tests, au prix d'un `as unknown as CreateQuestionInput` : le type déclare `correct_answer: string`. La règle « champ requis » vivait à deux endroits, et pour ce seul champ.

**Décision.** « Ce champ est obligatoire » est une règle de *forme*, pas une règle *métier* au sens de #6 : elle appartient à la route. La garde du service et ses deux tests sont retirés. Le service garde ce qui porte sur la *valeur* de `correct_answer` (trim, longueur, appartenance aux `choices`).

**Conséquences.** `createQuestion` appelé hors route sans `correct_answer` lève un `TypeError` (`500`) et non plus une `ValidationError` : prix accepté, la route est le seul appelant et le service n'a de garde d'absence dédiée pour aucun autre champ requis. US-005/CA-12 « obligatoire » n'est plus couvert qu'à la route, sur un body SPEED. La garde de `type` reste au service : elle rejette aussi une valeur invalide.

---

## #9 — Un champ manquant est signalé avant un champ inconnu

*`test(questions): pin missing fields before unknown fields at creation` — error-codes/VALIDATION_ERROR, error-codes/UNKNOWN_FIELDS.*

**Contexte.** Un body peut à la fois omettre un champ requis et porter un champ inconnu. L'Ajv du plugin (`allErrors`) remonte les deux violations, mais une réponse ne porte qu'un code. La route traitait déjà les champs manquants en premier ; aucun test ne le fixait : inverser la priorité laissait toute la suite verte (mutation sur clone).

**Décision.** Le manquant passe avant l'inconnu : la route répond `400 VALIDATION_ERROR` en nommant les champs manquants, sans mentionner le champ inconnu. Raison : une donnée manquante est prioritaire, parce qu'on ne peut pas s'en passer ; un champ inconnu, à la limite, pourrait être ignoré. Le comportement est inchangé, un test le fixe désormais.

**Conséquences.** Le client qui cumule les deux erreurs les corrige en deux allers-retours : `UNKNOWN_FIELDS` n'apparaît qu'une fois le body complet. Le test porte sur un body SPEED sans `title` avec `difficulty` ; les autres combinaisons reposent sur la même branche. Un champ inconnu reste rejeté quand rien ne manque (#7) : « pourrait être ignoré » justifie l'ordre, pas une tolérance.

---

## #10 — Un champ mal typé est signalé avant un champ manquant ou inconnu

*`fix(questions): reject a question whose title is not a string` — US-005/CA-4, error-codes/VALIDATION_ERROR.*

**Contexte.** `title` devient le deuxième champ typé par le schéma du `POST`, après `choices`. Un body peut cumuler une violation de type avec un champ manquant, un champ inconnu ou une autre violation de type ; une réponse ne porte qu'un code et qu'un message. La garde de la route traitait déjà le mot-clé `type` en premier, pour `choices` seulement, sans qu'aucun test ni aucune décision ne le fixe. Avant le typage de `title`, `title: 42` sans `points` répondait `Question points is required.`, et avec un champ inconnu `UNKNOWN_FIELDS` : typer le champ a changé ces deux réponses.

**Décision.** Une violation de type passe avant un champ manquant et avant un champ inconnu : la route répond `400 VALIDATION_ERROR` en nommant le champ mal typé, sans mentionner les autres. Raison : il faut valider ce qui existe déjà avant de voir les manques. L'ordre complet devient type, puis manquant, puis inconnu ; la #9 n'est pas revue, elle ordonne les deux derniers. Entre deux champs mal typés, `choices` est signalé avant `title` : c'est l'ordre des branches de la garde, fixé par un test, sans raison métier.

**Conséquences.** Le client qui cumule les erreurs les corrige en plusieurs allers-retours : un champ manquant n'est nommé qu'une fois les types corrects. Testé pour `title` (`points` manquant, `difficulty` inconnu, `choices: null`) ; pour `choices` devant un champ manquant ou inconnu, la priorité repose sur la même branche et n'est que sondée. Chaque champ typé demande sa branche dans la garde : un chemin sans branche lève une exception (`500`) plutôt que de répondre un message faux, et sa place parmi les branches décide de sa priorité sur les autres champs typés.

---

## #11 — Le hub suit le corps natif de Fastify pour le `415`

*`docs(decisions): follow Fastify's native 415 body instead of error-codes.md` — error-codes/UNSUPPORTED_MEDIA_TYPE, US-005/CA-20, US-004/CA-08.*

**Contexte.** `error-codes.md` (l. 27 et l. 251) définit `UNSUPPORTED_MEDIA_TYPE` (`415`, « Content-Type must be 'application/json'. ») pour toutes les routes. Aucun code du hub ne le produit : Fastify rejette un `Content-Type` autre que JSON avant la route et répond son corps natif, `code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE'`, `message: 'Unsupported Media Type'`. Les tests des thèmes (US-004/CA-08 et CA-26) et du token fixent déjà ce corps ; le `POST` des questions rend le même (sondé le 2026-10-13, non testé). Le statut est conforme à la spec, le code et le message ne le sont pas.

**Décision.** Le hub garde le corps natif de Fastify pour le `415`, sur toutes les routes, existantes et à venir ; c'est `error-codes.md` qu'on corrige. Raison : le comportement natif ne coûte rien, alors que rendre le corps de la spec demande un gestionnaire d'erreur global pour un gain nul côté client, le statut étant déjà le bon. La spec a par ailleurs été écrite sans ce que Fastify rend déjà.

**Conséquences.** Une route qui voudrait rendre `UNSUPPORTED_MEDIA_TYPE` devra amender cette décision. `error-codes.md` reste faux sur le code et le message tant qu'il n'est pas corrigé : dette inscrite dans `DEBTS.md`, correction dans `quiz-buzzer-docs` lors d'une session dédiée. US-005/CA-20 n'est testé sur aucune route de questions ; le corps n'est fixé par test que sur les thèmes et le token. Les routes WebSocket ne sont pas concernées.

---

## #12 — Un paramètre de pagination valide s'écrit avec des chiffres seulement, sans zéro en tête

*`feat(questions): reject invalid pagination parameters` — US-005/CA-30, error-codes/INVALID_PAGINATION.*

**Contexte.** CA-30 demande `400 INVALID_PAGINATION` pour des paramètres « négatifs, zéro, non numériques ». `page` et `limit` arrivent en chaînes dans l'URL ; le cast du handler ne convertit rien, et toute comparaison avec `NaN` est fausse : `limit=A` passait les gardes `<= 0` et `> 100`. Le CA ne dit rien des décimaux, de la notation scientifique, de l'hexadécimal ni des zéros en tête.

**Décision.** La route juge la **forme écrite** avant la valeur : un paramètre est valide s'il ne contient que des chiffres et que son premier chiffre n'est pas `0` (`/^[1-9][0-9]*$/`). Sont donc rejetés `0`, les négatifs, `1.5`, `1e1`, `0x10`, `007`, les espaces et la valeur vide. Le plafond de `limit` (CA-29, `limit > 100`) s'applique ensuite. Même règle pour `page` et `limit`, contrôlée à la route, service non appelé en cas de rejet. Raison (Olivier) : un décimal est fonctionnellement erratique, et les écritures étranges d'un même nombre n'ont pas de raison d'être acceptées.

**Conséquences.** La règle est écrite deux fois dans le handler (une par paramètre) : extraction vers `common/` avec le `refactor(pagination)`. Les thèmes ne suivent pas cette règle (`paginationParametersAreInvalid` dans `theme-route.ts`). Un client qui envoyait `limit=010` ou `page=1.0` reçoit désormais `400`.

---

## #13 — Les thèmes suivent la règle de pagination et le corps d'erreur des questions

*`fix(themes): align the pagination rule and error body on the questions` — US-004/CA-16, CA-17, error-codes/INVALID_PAGINATION. Fait suite à la décision #12.*

**Contexte.** Après la #12, deux routes de liste jugeaient la pagination de deux façons. `paginationParametersAreInvalid` (thèmes) s'appuyait sur la coercition de `Number` : `page=007`, `1.5`, `1e1` ou `0x10` passaient. Le `400` des thèmes renvoyait `{ "error": "INVALID_PAGINATION" }`, alors que `error-codes.md` demande le corps standard `{ status, error, message }` avec `"Invalid pagination parameters."`.

**Décision.** Olivier aligne les thèmes sur les questions, règle et corps dans la même session. `GET /api/v1/themes` rejette en `400 INVALID_PAGINATION` tout paramètre qui n'est pas écrit en chiffres sans zéro en tête (`isWrittenPaginationNumber`, `common/`), puis applique le plafond `limit > 100` ; le corps est `{ status: 400, error: 'INVALID_PAGINATION', message: 'Invalid pagination parameters.' }`. Le service n'est pas appelé en cas de rejet.

**Conséquences.** Un client qui envoyait `page=1.0` ou `limit=010` aux thèmes reçoit désormais `400`. Le format court `{ error }` reste sur neuf autres branches de `theme-route.ts` (dette inchangée, décomptée à neuf). Le message n'est pas partagé avec la route des questions : il est écrit dans chaque route (même inertie que les défauts `page = 1` / `limit = 20`).

---

## #14 — Les thèmes migrent vers le corps d'erreur standard code par code

*`fix(themes): answer a mismatched theme ID with the standard error body` — US-004/CA-23, error-codes/ID_MISMATCH. Fait suite à la décision #13.*

**Contexte.** Huit branches de `theme-route.ts` répondent encore `{ "error": … }`. Quatre d'entre elles vivent dans `sendError`, partagé par quatre routes : migrer une branche de `sendError` change toutes les routes d'un coup, donc « une session par route » ne tient pas. De plus, `THEME_NOT_FOUND` s'écarte de la spec : US-004 CA-10, CA-25 et CA-29 écrivent `404 NOT_FOUND`, et `error-codes.md` donne le message « The requested theme was not found. ».

**Décision.** Olivier migre les thèmes vers `{ status, error, message }` **une session par code d'erreur** (`ID_MISMATCH`, `INVALID_UUID`, `THEME_ALREADY_EXISTS`, `VALIDATION_ERROR`, `UNKNOWN_FIELDS`, `THEME_NOT_FOUND`, `INTERNAL_SERVER_ERROR`), chaque session en `fix(themes)` (écart à la spec, comme #13). Le corps est écrit en ligne dans la route, comme `INVALID_PAGINATION`. `THEME_NOT_FOUND` devient `NOT_FOUND`, avec le message de la spec. Le `500` s'aligne sur celui des questions, sans `correlation_id` (dette, US-022 CA-19).

**Conséquences.** Un client des thèmes qui lisait `error: "THEME_NOT_FOUND"` recevra `NOT_FOUND` à la session concernée. Le remplacement de `ThemeNotFoundError` par `common/NotFoundError` reste un `refactor` séparé, jamais mêlé à un changement de corps. L'extraction d'un `sendErrorBody` commun attend la troisième route concernée (dette existante). L'ordre des sessions est indicatif ; seule `ID_MISMATCH` est décidée à ce jour.


---

## #15 — La réponse du token passe en snake_case à la route, le type `Token` reste en camelCase

*`fix(authentication): answer a token request with snake_case fields` — US-003/CA-1. Fait suite à la décision d'Olivier du 2026-11-03 (le code est corrigé, pas la spec).*

**Contexte.** `POST /api/v1/token` renvoyait l'objet `Token` tel quel (`expiresIn`, `tokenType`), alors que la spec (US-003, exemple de réponse) et le message WebSocket de `ws-route.ts` écrivent `expires_in` et `token_type`. Le front Angular ne lit que `token` : le changement de noms ne le casse pas.

**Décision.** Le nommage de la réponse HTTP est fixé à la route, qui construit `{ token, expires_in, token_type }` à partir du `Token`. L'interface `Token` et `JwtGenerator` gardent leurs noms camelCase : le snake_case est une convention du contrat d'API, pas du domaine.

**Conséquences.** Les specs du front (`app.config.spec.ts`, `app.config.websocket.spec.ts`, `auth.service.spec.ts`) simulent encore la réponse en camelCase : sans effet aujourd'hui, à aligner si le front lit un jour ces champs. Le mapping est écrit en ligne dans la route, sans fonction dédiée (YAGNI : un seul consommateur).


---

## #16 — `sendErrorBody` vit dans `common/` dès son deuxième consommateur

*`fix(authentication): answer an unauthenticated request with the standard error body` — US-004/CA-32, `error-codes.md` (`UNAUTHORIZED`). Déroge à la règle « à la troisième occurrence » écrite en #14.*

**Contexte.** Le `401` du middleware répondait sans corps. Le corps standard `{ status, error, message }` était écrit par `sendErrorBody`, une fonction locale à `question-route.ts`. La décision #14 attendait une troisième route avant de l'extraire.

**Décision.** Sur demande d'Olivier, `sendErrorBody` et `ErrorBody` passent dans `common/send-error-body.ts` avec le middleware pour deuxième consommateur. Le code `UNAUTHORIZED` rejoint `error-codes.ts` ; le message reste écrit en ligne dans le middleware.

**Conséquences.** `theme-route.ts` et `token-route.ts` écrivent encore leurs corps en ligne : leur migration est un `refactor` séparé (dette dans `DEBTS.md`), jamais mêlé à un changement de corps. Le corps du `403` du middleware reste vide (dette).


---

## #17 — Le corps du `403` suit `error-codes.md`, pas l'annexe de sécurité transversale

*`fix(authentication): answer an insufficient-role request with the standard error body` — US-004/CA-33, `error-codes.md` (`FORBIDDEN`). Fait suite à la décision #16.*

**Contexte.** Le middleware répondait `403` sans corps. Deux documents de la spec divergent sur ce corps : `error-codes.md` donne `FORBIDDEN` avec le message « You do not have permission to perform this action. » (corps standard à trois champs, comme le `401`) ; `SECURITE-TRANSVERSALE.md` montre deux champs et « Insufficient permissions for this operation. ».

**Décision.** Sur choix d'Olivier, `error-codes.md` fait foi : `{ status: 403, error: 'FORBIDDEN', message: 'You do not have permission to perform this action.' }`, écrit par `sendErrorBody`. Le code `FORBIDDEN` rejoint `error-codes.ts` ; le message reste écrit en ligne dans le middleware (un seul consommateur). Le même corps sert au rôle insuffisant et au token valide mais non décodable.

**Conséquences.** L'annexe `SECURITE-TRANSVERSALE.md` n'est pas alignée (dette dans `DEBTS.md`). Le `403` n'est pas encore contrôlé au smoke test : session `chore(scripts)` à part.

---

## #18 — Les routes de questions n'acceptent que `application/json` ; seul le `DELETE` ignore le body

*`fix(questions): refuse a non-JSON content type when writing a question` — US-005/CA-41, CA-47. Prolonge le retrait de `text/plain` des thèmes.*

**Contexte.** Fastify parse `text/plain` en chaîne par défaut. Sur hub réel, `POST /api/v1/questions` répondait `400 INVALID_BODY` et `PUT /api/v1/questions/:id` répondait `400 TYPE_CHANGE_NOT_ALLOWED` (une chaîne n'a pas de `type`), au lieu de `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`. Les thèmes ont réglé le cas en enveloppant leurs écritures dans une instance encapsulée qui retire le parseur.

**Décision.** Le plugin des questions retire le parseur `text/plain` pour toutes ses routes (`app.removeContentTypeParser` en tête de `questionRoute`). L'instance du `DELETE`, déjà dédiée à ignorer le body (CA-47), déclare ses propres parseurs `application/json` et `text/plain` qui jettent le body. Une seule ligne couvre `POST`, `PUT` et toute écriture future du plugin.

**Conséquences.** Deux formes cohabitent : thèmes (on encapsule les écritures) et questions (on retire au plugin, le `DELETE` fait exception). L'extraction attendue à la 3ᵉ occurrence (`authentication/`) devra en choisir une ; pas de factorisation avant (dette dans `DEBTS.md`).


---

## #19 — Un `PUT` SPEED refuse `choices` comme le `POST`, par une garde partagée du service

*`feat(questions): update a speed question` — US-005/CA-34.*

**Contexte.** Le `PUT` ne gérait que le MCQ : la signature du service était `CreateMcqInput` et `updateQuestion` écrivait `type: "MCQ"` en dur. La spec ne dit pas ce que devient un body SPEED qui porte des `choices`.

**Décision.** Sur choix d'Olivier, un body SPEED contenant `choices` est refusé (`400 VALIDATION_ERROR`), avec le message du `POST` : « Question choices must be absent for a SPEED question. » La garde est une méthode privée `rejectChoicesOnSpeed`, appelée par `createQuestion` et par `updateQuestion` (après le contrôle du type, avant celui du titre). Le service construit la question mise à jour selon le `type` du body.

**Conséquences.** Un body SPEED avec `choices` sur une question MCQ répond encore `TYPE_CHANGE_NOT_ALLOWED` (le type prime). La garde reste au service, pas dans un schéma de route : même dette que pour le `POST`.


---

## #20 — Le `type` d'un `PUT` est validé avant tout le reste, par la garde du `POST`

*`fix(questions): reject a missing or invalid type on update` — US-005/CA-43.*

**Contexte.** Le `PUT` comparait le `type` du body à celui de la question stockée sans le valider : un `type` absent ou `FOO` répondait `TYPE_CHANGE_NOT_ALLOWED`, un code qui affirme à tort qu'un changement de type était voulu.

**Décision.** Un `type` absent ou hors `MCQ` / `SPEED` répond `400 VALIDATION_ERROR` (« Question type must be MCQ or SPEED. »), message du `POST`. La garde est une méthode privée `rejectInvalidType`, appelée en tête de `createQuestion` et de `updateQuestion`, donc avant le `404` : un body invalide sur un id inconnu répond `400`, pas `404`. Même principe que la décision #10 : valider ce qui est présent avant de juger le reste.

**Conséquences.** Un `type` valide mais différent du type stocké répond toujours `TYPE_CHANGE_NOT_ALLOWED`. La garde reste au service (même dette que pour le `POST` : le type déclaré ne reflète pas l'entrée réelle). Le reste de la validation du `PUT` (CA-35, CA-43 pour les autres champs) reste à faire ; l'ordre `400` avant `404` vaudra pour elle, sauf décision contraire.


---

## #21 — Les champs inconnus d'un `PUT` sont refusés par le service, après le `type` et avant le `404`

*`fix(questions): reject unknown fields on update` — US-005/CA-42.*

**Contexte.** Le `PUT` n'avait aucun schéma : un body portant `image_path`, `audio_path` ou n'importe quel champ étranger répondait `200`, sans que ces champs soient lus (CA-43 : les médias ne sont jamais modifiés par ce `PUT`). La spec exige `400 UNKNOWN_FIELDS`.

**Décision.** Sur choix d'Olivier, le contrôle passe après celui du `type` (décision #20) et avant le `404` : un body invalide ne révèle pas si l'id existe. Il est porté par le service (`rejectUnknownFields`, liste `UPDATE_ALLOWED_FIELDS`, `id` toléré), qui lève `UnknownFieldsError` ; la route la traduit par `sendUnknownFields`, déjà utilisé par le `POST`. `choices` reste un champ permis : sur un SPEED, il est refusé ensuite par `rejectChoicesOnSpeed` (décision #19, `VALIDATION_ERROR`).

**Conséquences.** Un body invalide à la fois par un `type` faux et un champ inconnu répond sur le `type`. Un `id` différent de l'URL est encore refusé avant tout, par la route (`ID_MISMATCH`). Le message est construit deux fois (l'erreur et la route) : dette notée dans `DEBTS.md`. Le schéma Ajv du `POST` n'est pas réutilisé, faute de décision sur l'unification des mécanismes.


---

## #22 — Un `PUT` de question exige tous ses champs métier, présents et non `null`, nommés un par un

*`fix(questions): reject an update with a missing field` — US-005/CA-43.*

**Contexte.** Le `PUT` ne contrôlait que le `type` et les champs inconnus : un body sans `title`, `level` ou `points` répondait `200` et écrasait la question avec des valeurs `undefined`.

**Décision.** Sur choix d'Olivier, un champ `null` compte comme absent. La garde `rejectMissingFields` passe après `rejectUnknownFields` et avant le `404` (même principe que #20 et #21). Elle exige `theme_id`, `title`, `correct_answer`, `level`, `time_limit`, `points`, et `choices` pour un MCQ seulement ; `choices` reste interdit sur un SPEED (#19). Elle lève `ValidationError` (`400 VALIDATION_ERROR`, `Question <champ> is required.`) en nommant le premier champ manquant dans l'ordre `theme_id`, `title`, `choices`, `correct_answer`, `level`, `time_limit`, `points`.

**Conséquences.** Le message diffère de celui du `POST`, qui nomme tous les champs manquants (« are required. »). Aucune règle de forme ou de borne n'est reprise : elles relèvent de CA-35. Un body invalide ne révèle toujours pas si l'id existe.


---

## #23 — Un `PUT` de question applique les règles de forme du `POST`, par le même code, avant le `404` ; le `404` passe avant le `409`

*`fix(questions): reject an invalid update` — US-005/CA-35.*

**Contexte.** Après #22, un `PUT` portant tous ses champs mais un `level` de `99`, un titre de trois lettres ou une `correct_answer` absente des `choices` répondait encore `200` et écrivait la valeur en base. Le titre n'était pas normalisé (trim + collapse) avant la recherche du `409`, ni avant l'écriture.

**Décision.** Le `POST` et le `PUT` partagent la méthode privée `validateFields` (titre normalisé puis borné, `correct_answer` rognée, `choices` pour un MCQ, plages de `level`, `time_limit`, `points`), donc les mêmes règles et les mêmes messages. Les valeurs rognées et normalisées sont celles qui sont écrites, comme au `POST`. Sur choix d'Olivier, le `404` passe avant le `409`. La validation de forme passe avant le `404` (même principe que #20, #21 et #22 : un body invalide ne révèle pas si l'id existe), après les champs inconnus et manquants. Ordre complet : `type`, champs inconnus, champs manquants, titre, réponses, plages, `404`, changement de type, `choices` sur un SPEED, `409`.

**Conséquences.** Un seul `ValidationError` est levé à la fois, dans l'ordre titre, réponses, plages. Un body de type différent du type stocké, avec un champ de forme invalide, répond `VALIDATION_ERROR` et non `TYPE_CHANGE_NOT_ALLOWED`. Le type de chaque champ n'est pas contrôlé (un titre non-chaîne lève un `TypeError`, donc un `500`) : dette notée dans `DEBTS.md`, comme l'existence du thème. Le choix « validation avant `404` » est une lecture de la consigne d'Olivier, à confirmer en revue.

## #24 — Un `PUT` de question vérifie le type de ses champs avant leurs règles de forme, par la garde du service, dans l'ordre `correct_answer`, `choices`, `title`

*`fix(questions): reject a non-string field on update` — US-005/CA-35.*

**Contexte.** Après #23, un `PUT` dont `title` ou `correct_answer` n'était pas une chaîne, ou dont `choices` n'était pas un tableau de chaînes, levait un `TypeError` au service : `500 INTERNAL_SERVER_ERROR` sur hub réel (sondé le 2026-11-10), là où le `POST` répond `400` par son schéma de route. Le `PUT` n'a pas de schéma de route (le body est casté).

**Décision.** La garde vit au service, dans la méthode privée `rejectInvalidFieldTypes`, appelée en tête de `validateFields` : elle est donc partagée avec `createQuestion`, comme les règles de forme (#23). Elle exige une chaîne pour `correct_answer` et `title`, et pour un MCQ un tableau de chaînes pour `choices`, avec les messages de la route du `POST` (`Question correct_answer must be a string.`, `Question choices must be an array.`, `Question choices must contain only strings.`, `Question title must be a string.`). L'ordre `correct_answer`, `choices`, `title` reprend celui de la route du `POST` (décision #10 et dette « `choices` requis et typé à la route »). Pour un SPEED, `choices` n'est pas typé ici : sa présence est refusée plus loin par `rejectChoicesOnSpeed` (#19). Un schéma de route pour le `PUT` a été écarté : il aurait dupliqué `validateFields` et son ordre.

**Conséquences.** Ordre complet des contrôles du `PUT` : `type`, champs inconnus, champs manquants, type des champs, titre, réponses, plages, `404`, changement de type, `choices` sur un SPEED, `409`. Un champ `null` ou absent répond donc `is required.` (#22) et non l'erreur de type, alors que le schéma du `POST` signale le type avant le manque : écart assumé, sans raison métier. Un seul `ValidationError` à la fois. `level`, `time_limit` et `points` n'ont pas besoin de la garde : `Number.isInteger` les refuse déjà (`"3"` répond `400`). `theme_id` n'est pas couvert : `500` sur hub réel pour `42`, une chaîne mal formée et un UUID inconnu, dette notée dans `DEBTS.md`. Le message d'erreur est repris de la route du `POST` sur proposition de Claude, acceptée avec le choix de la cible.

## #25 — La forme de `theme_id` est contrôlée par le service, pour le `POST` et le `PUT`

*`fix(questions): reject a malformed theme on update` — US-005/CA-35 et CA-8. Précise #6, prolonge #4 et #24.*

**Contexte.** #6 réservait à la route le contrôle de *forme* d'un UUID (`UuidFormatValidator`). Le `POST` contrôlait donc `theme_id` à la route (#4). Le `PUT` n'avait aucun contrôle : `42`, une chaîne mal formée et un UUID inconnu répondaient `500` sur hub réel (sondé le 2026-11-10). Une garde de route aurait inversé la priorité de #22 pour le `PUT` : un `theme_id` absent ou `null` aurait répondu `INVALID_UUID` au lieu de `is required.`, car la route passe avant le service. Seul le service peut tenir l'ordre du `PUT`, comme pour le type des champs (#24).

**Décision.** `DefaultQuestionService` reçoit un `UuidValidator` par son constructeur (en production : `UuidFormatValidator`, qui ne vérifie que la forme, #1 et #4) et porte la garde privée `rejectMalformedThemeId`, qui lève `InvalidUuidError`. La route la traduit dans `sendError` en `400 INVALID_UUID` (corps existant de `sendInvalidUuid`) et perd sa garde de `theme_id` du `POST`. Elle garde le contrôle des `:id` de chemin (`GET`, `DELETE`), qui sont de la forme de l'URL. Sur choix d'Olivier (option B), la garde est appelée à deux endroits, avec la même méthode : en premier de `createQuestion`, donc la priorité du `POST` ne change pas (la forme de `theme_id` passait déjà avant toute règle du service) ; dans `updateQuestion` après `rejectMissingFields`, donc avant le type des champs, le `404` et le `409`. Un body invalide ne révèle pas si l'id existe (#20 à #23).

**Conséquences.** Ordre complet des contrôles du `PUT` : `type`, champs inconnus, champs manquants, forme de `theme_id`, type des champs, titre, réponses, plages, `404`, changement de type, `choices` sur un SPEED, `409`. Un `theme_id` mal formé sur un id de question inconnu répond désormais `400 INVALID_UUID` et non plus `404`. `InvalidUuidError` reste locale à `questions/` (#2) : elle passera dans `common/` au second consommateur. L'existence du thème au `PUT` (`InvalidThemeError`, UUID bien formé mais inconnu, toujours `500`) reste à faire dans la session suivante. Le `POST` et le `PUT` n'ont pas le même ordre de la forme de `theme_id` par rapport aux champs manquants : écart assumé, sans raison métier, déjà présent pour le type des champs (#24).

## #26 — L'existence du thème d'un `PUT` est contrôlée par le service, après le `404` et avant le `409`

*`fix(questions): reject an unknown theme on update` — US-005/CA-35 et CA-7. Prolonge #23 et #25.*

**Contexte.** Après #25, un `PUT` dont le `theme_id` est un UUID bien formé mais inconnu répondait encore `500` sur hub réel (sondé le 2026-11-10), alors que le `POST` répond `400 INVALID_THEME` (CA-7). Le service du `PUT` n'avait pas la vérification que `createQuestion` porte. La spec (CA-35) dit que les règles du `POST` s'appliquent, sans fixer l'ordre de ce contrôle par rapport au `404` et au `409`.

**Décision.** La vérification d'existence (`ThemeExistenceChecker`, déjà injecté) est extraite de `createQuestion` dans la méthode privée `rejectUnknownTheme`, qui lève `InvalidThemeError` ; le `PUT` l'appelle aussi. La route n'a rien à changer : `sendError` traduit déjà `InvalidThemeError` en `400 INVALID_THEME`. Sur choix d'Olivier, l'ordre est le `404`, puis le thème, puis le `409`. Choix de Claude, à challenger en revue : le contrôle passe après le changement de type et après `choices` sur un SPEED, juste avant la recherche du titre, comme au `POST` où `rejectChoicesOnSpeed` précède déjà le thème (le lire « juste après le `404` » aurait aussi respecté la consigne).

**Conséquences.** Ordre complet des contrôles du `PUT` : `type`, champs inconnus, champs manquants, forme de `theme_id`, type des champs, titre, réponses, plages, `404`, changement de type, `choices` sur un SPEED, existence du thème, `409`. Le `POST` est inchangé. L'existence du thème coûte une lecture : elle passe donc après la forme et après le `404`. Conséquence assumée : un body au thème inconnu répond `404` sur un id de question inconnu et `400 INVALID_THEME` sur un id connu, donc l'existence d'une question se devine par ce body ; le principe de #20 à #25 (un body invalide ne révèle pas si l'id existe) vaut pour la forme, pas pour l'existence. Si ce principe doit couvrir aussi l'existence, le contrôle passe avant le `404` (un test d'ordre à inverser).

## #27 — Un `PUT` qui porte les données stockées rend la question telle quelle, sans écriture

*`feat(questions): leave a question untouched when an update changes nothing` — US-005/CA-37. Prolonge #23 à #26.*

**Contexte.** La spec (CA-37) veut qu'un `PUT` aux données identiques réponde `200` avec la question inchangée et `last_updated_at` non modifié. Avant cette session, `updateQuestion` réécrivait `last_updated_at` à chaque appel (sondé le 2026-11-10 sur hub réel). La spec ne dit pas ce que « identiques » compare : le body brut, ou le body après la normalisation de CA-35 ; ni si l'ordre des `choices` compte.

**Décision.** Le service compare le body brut aux valeurs stockées (`theme_id`, `title`, `correct_answer`, `level`, `time_limit`, `points`, et `choices` élément par élément, dans l'ordre, pour un MCQ) par la méthode privée `carriesTheStoredData`. S'ils sont tous égaux, il rend la question stockée telle quelle : ni `update` du repository, ni nouveau `last_updated_at`. Le contrôle passe après le `409` et avant l'écriture : un body identique a déjà franchi toutes les validations, et le `404` reste le premier verdict d'un id inconnu. Choix de Claude, à challenger en revue : la comparaison littérale, plutôt que sur les valeurs normalisées, pour ne rien inventer là où la spec se tait ; elle ne se trompe que dans un sens (elle traite un doute comme un changement, jamais l'inverse).

**Conséquences.** Ordre complet des contrôles du `PUT` : `type`, champs inconnus, champs manquants, forme de `theme_id`, type des champs, titre, réponses, plages, `404`, changement de type, `choices` sur un SPEED, existence du thème, `409`, puis comparaison avec le stocké. La route et le repository sont inchangés. Un body qui ne diffère que par des espaces superflus ou par l'ordre des `choices` réécrit `last_updated_at` avec des valeurs identiques : dette consignée dans `DEBTS.md`, à cadrer dans une session dédiée (trou de la spec).

## #28 — Le rôle du jeton est écrit en libellé et converti aux bords : `toRoleLabel` à l'émission, `fromRoleLabel` au décodage

*`fix(authentication): name the role in the token as admin or buzzer` — US-003/CA-3.*

**Contexte.** La spec (US-003 CA-3) veut un claim `role` à `"admin"` ou `"buzzer"`. Le jeton portait le numérique de `UserRole` (`0` ou `1`), constaté le 2026-11-03 ; le canal WebSocket (`auth_success`) utilisait déjà `toRoleLabel`. Le seul lecteur du rôle d'un jeton est `authenticationMiddleware`, par `TokenDecoder`, qui compare à `UserRole.ADMIN`. Émettre le libellé obligeait donc à le relire au décodage.

**Décision.** `JwtGenerator` écrit `toRoleLabel(user.role)`. `JwtDecoder` lit le claim par `fromRoleLabel` (nouvelle fonction de `users/role-label.ts`, inverse de `toRoleLabel`) et rend `undefined` quand le claim n'est ni `"admin"` ni `"buzzer"` : rôle numérique de l'ancien format, libellé inconnu, claim absent. Sur choix d'Olivier (2026-11-10), l'ancien format n'est plus lu, sans tolérance transitoire. Choix de Claude, à challenger en revue : la conversion se fait aux bords du jeton, `DecodedToken.role` reste un `UserRole` (aucun double de test du middleware, de `server.test.ts` ni de `theme-route.test.ts` ne change), plutôt que de faire circuler le libellé dans le domaine ; et un jeton illisible reste un `403` du middleware (cas « jeton valide mais indécodable »), pas un `401`.

**Conséquences.** Un jeton émis avant ce commit (signature valide, `role` numérique) répond `403` et non plus `200` sur les routes d'administration, jusqu'à expiration (3600 s par défaut) : sondé sur hub réel le 2026-11-10. Les deux tables de libellés (`roleLabels` et `rolesByLabel`) peuvent diverger : un test aller-retour (`fromRoleLabel(toRoleLabel(r)) === r`) les garde cohérentes. Le contrôle « CA-3 claim role » de `scripts/smoke-themes.ps1` n'est plus un écart connu. L'état des lieux du socle hub décrit encore l'écart : dette consignée dans `DEBTS.md`.

## #29 — « Identiques » (CA-37) se juge après normalisation ; l'ordre des `choices` compte

*`docs(specs): settle how an update that changes nothing is compared` — US-005/CA-37. Précise #27.*

**Contexte.** La spec (CA-37) veut qu'un `PUT` aux données identiques réponde `200` sans toucher `last_updated_at`, mais ne dit pas ce que « identiques » compare. #27 a livré une comparaison littérale sur le body brut, en la signalant comme un choix provisoire : un body qui ne diffère du stocké que par des espaces superflus réécrit `last_updated_at` avec des valeurs identiques (relevé au smoke test d'Olivier le 2026-11-10). Le cadrage a posé deux questions séparées : les espaces, et l'ordre des `choices`.

**Décision.** Sur choix d'Olivier (2026-11-10) : (1) « identiques » se juge sur les valeurs **après** la normalisation du CA-35, c'est-à-dire celles qui seraient écrites (titre rogné et à espaces fusionnés, réponse rognée, `choices` rognés) ; un body qui ne diffère que par des espaces superflus est donc identique et rend la question telle quelle. (2) L'ordre des `choices` compte : un même ensemble dans un autre ordre est un changement, car les buzzers affichent les propositions A/B/C/D dans l'ordre du tableau (US-011 CA-10). La spec (CA-37, ligne du tableau et note de la section) est précisée dans ce sens.

**Conséquences.** Le point 2 est déjà celui du code livré en #27. Le point 1 ne l'est pas : `carriesTheStoredData` compare encore le body brut, il faudra une session `fix(questions)` dédiée (rouge au service avec un titre, une réponse et un choix qui ne diffèrent que par des espaces), consignée dans `DEBTS.md`. Aucun code n'est modifié par cette session. Le contrôle passe toujours après tous les autres, le `409` compris (#27). Non décidé ici : la priorité de `INVALID_UUID` et d'`ID_MISMATCH` et le contrôle du `:id` du chemin (CA-38), session de cadrage à part.

## #30 — Au `PUT` d'une question, la forme des ID se contrôle avant leur comparaison : `INVALID_UUID` passe avant `ID_MISMATCH`

*`docs(specs): settle the priority of INVALID_UUID and ID_MISMATCH on update` — US-005/CA-38. Précise #6 et #29 (dernier point resté ouvert).*

**Contexte.** La spec (CA-38) dit que l'`id` du body, s'il est présent, doit correspondre à l'URL, sinon `400 ID_MISMATCH`. Elle ne dit rien de la forme de ces ID au `PUT`. Le code ne contrôlait ni l'`:id` du chemin, ni l'`id` du body : un `:id` ou un `id` mal formé finissait en `ID_MISMATCH` (body différent) ou en `404` (body absent). `GET` (CA-24) et `DELETE` (CA-46) répondent `400 INVALID_UUID` pour un `:id` mal formé, et le diagramme du `PUT` place déjà « UUID valide ? » en premier. Le cadrage a posé une seule question : quelle erreur prime quand un ID est à la fois mal formé et différent.

**Décision.** Sur choix d'Olivier (2026-11-10, `INVALID_UUID` d'abord), le contrôle de forme précède la comparaison. Au `PUT`, dans l'ordre : l'`:id` du chemin mal formé → `400 INVALID_UUID` ; l'`id` du body présent et mal formé → `400 INVALID_UUID`, même s'il diffère de l'URL ; l'`id` du body bien formé mais différent → `400 ID_MISMATCH`. Ces contrôles restent à la route (forme d'un ID d'URL ou de body, #6, avec le `UuidFormatValidator` déjà en place) et passent avant tout contrôle du service : un ID mal formé ne révèle donc pas si une question existe, comme pour `GET` et `DELETE`. Choix de Claude, à challenger en revue : un `id` présent dans le body qui n'est pas une chaîne (`null`, nombre…) est « mal formé », donc `INVALID_UUID` (lecture littérale de « pas un UUID valide », CA-24), plutôt qu'`ID_MISMATCH` ; et le contrôle de l'`:id` du chemin est inclus dans cette décision, la spec n'en parlant pour le `PUT` que par le diagramme.

**Conséquences.** Rien n'est codé dans cette session : le `fix(questions)` qui aligne la route est consigné dans `DEBTS.md` (rouges à la route, service simulé non appelé). Ordre du `PUT` après ce fix : `:id` du chemin, `id` du body (forme puis comparaison), puis les contrôles de #20 à #29 inchangés. Le même trou existe pour `PUT /api/v1/themes/:id` (US-004 CA-23) et le futur `PUT` de quiz (US-008 CA-32) : non décidé ici, une session par US. Le diagramme `US-005-crud-questions.mmd` montre encore le `404` avant la validation (donc avant `idMismatch`) : il ne suit déjà plus l'ordre des décisions #20 à #29, hors de cette session.


## #31 — Sur une route protégée, une méthode non supportée répond après l'authentification et le rôle : `401` → `403` → `405`

*`docs(specs): settle which of 401 and 405 wins on an unsupported method` — US-005/CA-53 (et CA-35 d'US-004, CA-16 d'US-006, CA-23 d'US-007, CA-48 d'US-008, CA-56 d'US-010, qui renvoient tous à l'annexe `CA-MethodNotAllowed`).*

**Contexte.** L'annexe `SECURITE-TRANSVERSALE.md` donne le `405` avec un token valide (`PATCH /api/v1/themes` → `405`, `Allow: GET, POST`) et le `401` pour tout accès sans token valide, mais ne dit pas lequel prime quand les deux s'appliquent : une méthode non supportée sans token, ou avec le token d'un `buzzer`. Aucun `405` n'existe dans `src/` (`ETAT-DES-LIEUX-socle-hub.md`, dette C) : l'ordre est une décision de conception qui commande où le `405` se branchera. `/api/v1/token` est publique et a déjà son `405` (US-003 CA-16), sans conflit possible.

**Décision.** Sur choix d'Olivier (2026-11-11, option « 401 → 403 → 405 »), sur une route protégée l'authentification puis le rôle passent avant la méthode : token absent, invalide ou expiré → `401 UNAUTHORIZED` ; token valide de rôle `buzzer` avec une méthode d'écriture (`POST`, `PUT`, `PATCH`, `DELETE`) → `403 FORBIDDEN` ; sinon `405 METHOD_NOT_ALLOWED` avec le header `Allow`. Raison : un anonyme n'apprend pas quelles méthodes une route supporte, comme un ID mal formé ne révèle pas l'existence d'une question (#30) et comme l'annexe veut des `401` indiscernables (« timing attacks »). Choix de Claude, à challenger en revue : le `403` se juge sur la méthode de la requête, selon la liste des méthodes d'écriture de l'annexe (`POST`, `PUT`, `PATCH`, `DELETE`) ; un `buzzer` qui envoie `GET`, `HEAD` ou `OPTIONS` sur une méthode non supportée reçoit donc `405`, pas `403`. Le `429` n'est pas concerné : l'annexe l'applique déjà à toutes les routes.

**Conséquences.** Rien n'est codé dans cette session : le `feat` du `405` est consigné dans `DEBTS.md` (rouges à écrire sur le serveur assemblé, un par ligne du tableau de l'annexe). Le `405` devra donc passer par la même authentification et le même contrôle de rôle que les routes protégées ; comment le brancher reste à cadrer sous le premier rouge. Non décidé ici : une route inconnue (`404`, avec ou sans token), le contenu exact du header `Allow` quand des méthodes sont ajoutées automatiquement (`HEAD` pour un `GET`), et le message du `405` (l'annexe dit « Method not allowed on this resource. », `error-codes.md` dit « HTTP method <METHOD> is not allowed on this resource. », même écart que le `403` en #17).


## #32 — `HEAD` n'est jamais une méthode supportée : il répond `405`, et le header `Allow` ne le liste jamais

*`docs(specs): settle HEAD and Allow on an unsupported method` — US-020/CA-8 et annexe `CA-MethodNotAllowed` (CA-35 d'US-004, CA-16 d'US-003, CA-53 d'US-005, etc.). Fait suite à la décision #31.*

**Contexte.** La décision #31 laissait non décidé « le contenu exact du header `Allow` quand des méthodes sont ajoutées automatiquement (`HEAD` pour un `GET`) ». Les cahiers des charges disent déjà : `SECURITE-TRANSVERSALE.md` (« Autres méthodes (`HEAD`, `OPTIONS`, etc.) → `405` », `Allow` = « les méthodes supportées pour cette ressource ») et US-020 CA-8 (« Méthode HTTP autre que `GET` » → `405` avec `Allow: GET`). Sondé le 2026-11-11 sur Fastify 5 sans rien committer : une route `GET` répond `200` à un `HEAD` (route `HEAD` ajoutée automatiquement), sans `Allow`. Ce comportement natif contredit les textes ; rien n'est codé aujourd'hui, donc aucun `405`.

**Décision.** Sur choix d'Olivier (2026-11-11, option 1 sur trois), lecture littérale de la spec : `HEAD` n'est **pas** supporté, y compris sur une route `GET`. Une requête `HEAD` sur une ressource de l'API suit la même règle que toute méthode non supportée (#31) : `401` sans token valide sur une route protégée, sinon `405 METHOD_NOT_ALLOWED` ; `405` direct sur une route publique (`/api/v1/token`, `/api/v1/health`). Le header `Allow` ne liste que des méthodes parmi `GET`, `POST`, `PUT`, `PATCH`, `DELETE` effectivement servies par la ressource, jamais `HEAD` ni `OPTIONS` (exemple : `Allow: GET` sur `/api/v1/health`, `Allow: GET, POST` sur `/api/v1/themes`). Écartées : « `HEAD` supporté sur les `GET` » (RFC 9110 : `HEAD` → `200` sans corps, `Allow: GET, HEAD, POST`), qui contredit l'annexe et US-020 CA-8 et obligerait à les corriger ; et la même session que le message du `405`, qui ôterait son sujet unique à la session. Choix de Claude, à challenger en revue : « `Allow` ne liste jamais `HEAD` » est déduit de « `Allow` liste les méthodes supportées » et de « `HEAD` n'est pas supporté », pas écrit tel quel dans la spec.

**Conséquences.** Rien n'est codé dans cette session. Le `feat` du `405` devra empêcher Fastify d'exposer `HEAD` automatiquement sur les routes `GET` ; comment, et où, reste à cadrer sous le premier rouge. Une ligne `HEAD` rejoint le tableau des rouges du `feat` (`admin` + `HEAD` sur une route `GET` → `405`, `Allow` sans `HEAD`). Non décidé ici, inchangé par rapport à #31 : le message du `405` (annexe contre `error-codes.md`, session `docs(specs)` dédiée, avec #17 pour précédent) et une route inconnue (`404`, avec ou sans token).


## #33 — Le corps du `405` suit `error-codes.md`, pas l'annexe de sécurité transversale ni US-020 : trois champs et un message dynamique

*`docs(specs): settle the message of an unsupported method` — US-005/CA-53 (et CA-35 d'US-004, CA-16 d'US-003, CA-8 d'US-020, etc.), annexe `CA-MethodNotAllowed`. Fait suite aux décisions #31 et #32.*

**Contexte.** Trois textes donnaient trois corps différents au `405` : `error-codes.md` (« HTTP method <METHOD> is not allowed on this resource. », trois champs), l'annexe `SECURITE-TRANSVERSALE.md` (« Method not allowed on this resource. », deux champs, sans `status`) et US-020 (« Method Not Allowed. »). Même écart que le `403` en #17. Aucun `405` n'existe dans `src/`.

**Décision.** Sur choix d'Olivier (2026-11-11, option A ; le champ `status` fait partie de la décision, comme en #17), `error-codes.md` fait foi : `{ "status": 405, "error": "METHOD_NOT_ALLOWED", "message": "HTTP method <METHOD> is not allowed on this resource." }`, où `<METHOD>` est la méthode de la requête, écrite telle que reçue (`PATCH`, `HEAD`, `OPTIONS`…). Le corps est le corps standard à trois champs, comme le `401`, le `403` et les autres erreurs. Le message est identique sur toutes les routes, publiques comme protégées, y compris `/api/v1/health` et `/api/v1/token`. L'annexe (bloc « Format de la réponse ») et la ligne `METHOD_NOT_ALLOWED` d'US-020 sont alignées sur `error-codes.md`, qui précise désormais ce que vaut `<METHOD>`. Écartées : l'annexe (message fixe, `status` ajouté) et US-020 (« Method Not Allowed. », qui ne vaut que pour `/health`).

**Conséquences.** Rien n'est codé dans cette session : le `feat` du `405` écrit ce corps (rouge sur le corps, un par ligne du tableau de l'annexe). Choix de Claude, à challenger en revue : « telle que reçue » est une lecture de `<METHOD>` que `error-codes.md` ne précise pas ; que Node refuse déjà une méthode inconnue avant Fastify (donc que `<METHOD>` ne peut pas porter de contenu arbitraire) n'est pas prouvé ici, il se prouve sous le rouge du `feat`. Non décidé, inchangé par rapport à #31 et #32 : une route inconnue (`404`, avec ou sans token).


## #34 — Le corps du `500` est le corps standard à trois champs ; `correlation_id` arrive avec US-022

*`docs(specs): settle the body of an unexpected error` — US-005/CA-54 (et CA-17 d'US-003, CA-36 d'US-004, CA-17 d'US-006, CA-24 d'US-007, CA-49 d'US-008, etc.), annexe `CA-InternalError`. Fait suite aux décisions #17 et #33.*

**Contexte.** Trois textes donnaient trois corps au `500` : `error-codes.md` (`status`, `error`, `message`, plus `correlation_id`), l'annexe `SECURITE-TRANSVERSALE.md` (`error` et `message` seulement, sans `status` ni `correlation_id`) et US-022 CA-19 (quatre champs). US-020 écrit déjà `{ status, error, message }`. Le code répond trois champs (`question-route.ts`, `theme-route.ts`) et aucun test ne contient `correlation_id`. Même écart que le `403` en #17 et le `405` en #33.

**Décision.** Sur choix d'Olivier (2026-11-11, option A, sans `correlation_id` dans cette session), `error-codes.md` fait foi sur `status` : `{ "status": 500, "error": "INTERNAL_SERVER_ERROR", "message": "An unexpected error occurred. Please try again later." }`, comme le `401`, le `403`, le `405` et les autres erreurs. L'annexe est alignée. Le champ `correlation_id` (US-022 CA-19) s'ajoute quand US-022 est livrée (middleware `correlationId`, CA-16) ; tant qu'elle ne l'est pas, le corps à trois champs est conforme, et non un écart. `error-codes.md` le précise. Écartée : cadrer l'ajout du `correlation_id` maintenant, qui dépend de CA-16 à CA-18 (génération, propagation, header `X-Correlation-Id`), non codés.

**Conséquences.** Rien n'est codé dans cette session. Les tests existants du `500` (`POST`, `GET /`, `GET /:id`) restent conformes. Les tests à venir sur `PUT` et `DELETE` (CA-54) n'ont plus de trou de spec : ils assertent les trois champs. Le jour où US-022 CA-19 est codée, le corps gagne `correlation_id` et tous les tests du `500` changent dans cette session-là. Choix de Claude, à challenger en revue : « conforme tant qu'US-022 n'est pas livrée » est une lecture de la dépendance de CA-19 à CA-16 ; aucun texte ne la dit tel quel. Non décidé : le `500` du token (`token-route.ts` sans traitement du `500`, CA-17 d'US-003, dette D de l'état des lieux).


## #35 — Une route inconnue répond `404 NOT_FOUND` au corps standard, sans exiger de token

*`docs(specs): settle the answer to an unknown route` — US-005/CA-53 (et CA-35 d'US-004, CA-16 d'US-003, CA-8 d'US-020, etc.), annexe `CA-MethodNotAllowed`. Fait suite aux décisions #31 à #33, qui laissaient cette question « non décidée ».*

**Contexte.** Aucun cahier des charges ne dit ce que répond une URL qui ne correspond à aucune ressource de l'API. `error-codes.md` donne `NOT_FOUND` (`404`, « The requested `<resource>` was not found. », ressource inexistante) sans cas de route. Sondé le 2026-11-11 sur Fastify 5, sans rien committer : une route inconnue répond `404` au corps natif `{ "message": "Route GET:/nope not found", "error": "Not Found", "statusCode": 404 }`, sans token requis, et l'URL y est reprise (encodée). Ce corps n'a pas les trois champs de #17, #33 et #34. Sondé aussi, sur Node 22 : une méthode dont le jeton n'est pas un jeton HTTP connu (`FOO`, `get`, `a<b`) est refusée en `400 Bad Request` par Node avant Fastify ; les méthodes rares mais standard (`PURGE`, `LINK`, `M-SEARCH`) passent jusqu'à l'application.

**Décision.** Sur choix d'Olivier (2026-11-11, option 1A, option 2A, et le token d'un `buzzer` suit la même règle), toute requête dont l'URL ne correspond à aucune ressource de l'API répond `404 NOT_FOUND` avec le corps standard à trois champs : `{ "status": 404, "error": "NOT_FOUND", "message": "The requested resource was not found." }`. `<resource>` vaut `resource`, valeur générique, puisqu'une route inconnue n'a pas de ressource à nommer. La règle vaut pour toute méthode et ne demande aucun token : un token absent, invalide, expiré ou de rôle `buzzer` ne change rien, le `404` passe avant l'authentification et avant le contrôle de rôle (#31 ne s'applique pas, il ne vaut que pour une ressource qui existe). Le message ne reprend ni la méthode ni l'URL de la requête. Écartées : le `401` d'abord sous `/api/v1/` (option 1B : hook global et liste de préfixes publics, sans CA qui l'exige) ; le corps natif de Fastify (option 1C : contredit #17, #33 et #34) ; un message qui reprend méthode et chemin (option 2B : surface de réflexion, sans CA qui l'exige).

**Conséquences.** Rien n'est codé dans cette session : le `feat` de la route inconnue est consigné dans `DEBTS.md` (rouge sur le serveur assemblé, sans token, avec un token `admin`, avec un token `buzzer`, une méthode d'écriture et une méthode `GET`). Il est indépendant du `feat` du `405` : une URL inconnue n'a pas de méthodes supportées, donc pas de `Allow`. Ce que #33 laissait à prouver sous le rouge du `405` est prouvé ici : `<METHOD>` ne peut pas porter de contenu arbitraire, Node refuse un jeton inconnu en `400` avant Fastify (sonde jetable, Node 22, non committée) ; le `405` n'a donc pas à le prouver. Choix de Claude, à challenger en revue : « routes de l'API » désigne ici toute URL qu'aucune route enregistrée ne sert, y compris hors `/api/v1/` (ex. `/`, `/favicon.ico`) ; aucun texte ne limite le `404` à un préfixe. Non décidé : le rate limiting (`429`) sur une route inconnue (l'annexe l'impose à « toutes les routes », mais le middleware est aujourd'hui branché route par route) ; et la route WebSocket (`/ws`), qui suit US-009 et non cette décision.


## #36 — Le header `Retry-After` d'un `429` vaut toujours `60`, pas le temps restant de la fenêtre

*`docs(specs): settle the Retry-After of a rate limited request` — US-005/CA-52 (et CA-13 d'US-003, CA-34 d'US-004, CA-15 d'US-006, CA-22 d'US-007, CA-47 d'US-008, CA-55 d'US-010, CA-27 d'US-016, CA-33 d'US-017, CA-13 d'US-013), annexe `CA-RateLimit`. Fait suite à la décision #35, qui laissait le `429` sur route inconnue au code seul.*

**Contexte.** Tous les cahiers des charges écrivent `Retry-After: 60`, sans dire si c'est une constante ou le délai restant avant la fin de la fenêtre d'une minute. Le code laisse `@fastify/rate-limit` poser le header (`rate-limit-middleware.ts`, `timeWindow: '1 minute'`, `errorResponseBuilder` ne fixe que le corps, au message `Please retry in 60 seconds.`). Sondé le 2026-11-11 sur la version installée, avec une limite de 1 et sans rien committer : le premier `429` répond `Retry-After: 60`, le suivant 3 secondes plus tard `57` ; le header est donc le temps restant de la fenêtre. Le smoke test d'Olivier sur le hub réel (`feat(errors)` de la route inconnue) l'a constaté : `54`. Les tests existants (`server.test.ts`, `question-route.test.ts`) assertent `60` sur un premier `429`, où les deux lectures coïncident.

**Décision.** Sur choix d'Olivier (2026-11-11, « toujours 60 »), tout `429` répond `Retry-After: 60`, quelle que soit la position de la requête dans la fenêtre. La valeur est une constante, alignée sur le message du corps (« retry in 60 seconds ») ; le header n'est pas le temps restant. `error-codes.md` et l'annexe `SECURITE-TRANSVERSALE.md` le disent. Écartée : le temps restant de la fenêtre, ce que fait aujourd'hui la bibliothèque (plus fidèle à la fin réelle de la fenêtre, mais contredit la lecture littérale de tous les CA et le message du corps, qui annonce toujours 60).

**Conséquences.** Rien n'est codé dans cette session : le code est en écart avec la spec, consigné dans `DEBTS.md` (`fix(errors)` à venir : un test qui laisse passer du temps dans la fenêtre avant le `429`, rouge sur `Retry-After` inférieur à 60, la bibliothèque ne le fixe pas toute seule). Les tests existants restent conformes mais ne prouvent pas la constante. Choix de Claude, à challenger en revue : la décision porte sur le header seulement ; le message du corps est déjà constant dans le code. Non décidé : le libellé du message (`error-codes.md` : « retry in 60 seconds », annexe : « retry after 60 seconds »), et le corps de l'annexe, qui n'a pas le champ `status` (même écart que le `403` en #17 et le `405` en #33), relevés dans `DEBTS.md`.


## #37 — Le corps du `429` est le corps standard à trois champs, au message « Please retry in 60 seconds. »

*`docs(specs): settle the body of a rate limited response` — US-005/CA-52 (et CA-13 d'US-003, CA-34 d'US-004, CA-15 d'US-006, CA-22 d'US-007, CA-47 d'US-008, CA-55 d'US-010, CA-27 d'US-016, CA-33 d'US-017, CA-13 d'US-013), annexe `CA-RateLimit`. Fait suite à la décision #36, qui laissait le libellé et le champ `status` « non décidés ».*

**Contexte.** Deux textes donnaient deux corps au `429` : `error-codes.md` (`status`, `error`, `message`, « Too many requests. Please retry in 60 seconds. ») et l'annexe `SECURITE-TRANSVERSALE.md` (`error` et `message` seulement, sans `status`, « Too many requests. Please retry after 60 seconds. »). Le code répond le corps de `error-codes.md` (`rate-limit-middleware.ts`), asserté en entier par `server.test.ts` et `question-route.test.ts`. Même écart que le `403` en #17, le `405` en #33 et le `500` en #34.

**Décision.** Sur choix d'Olivier (2026-11-11, option A : `error-codes.md` fait foi), le corps d'un `429` est `{ "status": 429, "error": "RATE_LIMIT_EXCEEDED", "message": "Too many requests. Please retry in 60 seconds." }`, comme le `401`, le `403`, le `405`, le `500` et les autres erreurs. Le message est fixe et identique sur toutes les routes ; il annonce le même `60` que le header (#36). L'annexe (bloc « Format de la réponse `429` ») est alignée sur `error-codes.md`, qui renvoie désormais à cette décision. Écartée : le corps de l'annexe (sans `status`, « retry after »), qui contredit #17, #33 et #34 et ne correspond à aucun test.

**Conséquences.** Rien n'est codé dans cette session, et aucun comportement observable ne change : le code et les tests existants sont déjà conformes. Le `429` des thèmes et celui des tokens, assertés au statut seul (`DEBTS.md`), peuvent désormais asserter le corps sans trou de spec. Choix de Claude, à challenger en revue : « message fixe, identique sur toutes les routes » est une lecture de `error-codes.md`, qui ne le dit pas tel quel ; le message n'est pas calculé à partir de la fenêtre. Non décidé, inchangé : fenêtre fixe ou glissante, compteur par plugin, `/health` et `/ws` hors limite (dette « Rate limit » de `DEBTS.md`).


## #38 — Le `405` se décide au gestionnaire de route inconnue, d'après un catalogue des routes `/api/v1/` ; `HEAD` n'est plus exposé

*`feat(errors): answer an unsupported method with a standard 405` — US-005/CA-53, US-004/CA-35, US-003/CA-16 et annexe `CA-MethodNotAllowed`. Met en œuvre les décisions #31, #32 et #33.*

**Contexte.** Fastify répond par son gestionnaire de route inconnue (#35) à une méthode non supportée sur une URL qu'il connaît ; il expose aussi un `HEAD` automatique sur chaque route `GET`. Les décisions #31 à #33 fixent le résultat (`401` → `403` → `405`, `Allow`, corps) sans dire où le brancher.

**Décision.** Le `405` est décidé dans `routes/not-found-route.ts`, là où arrive déjà toute requête sans route. `QuizServer` enregistre les routes `/api/v1/` dans un `RouteCatalog` (hook `onRoute`) ; si l'URL demandée correspond à une ressource du catalogue (un segment `:id` accepte tout ce que le routeur de Fastify route lui-même, y compris vide), le gestionnaire applique : ressource publique (`/api/v1/token`) → `405` direct ; sinon `401` (token absent ou refusé), `403` (rôle autre qu'`admin` avec `POST`, `PUT`, `PATCH` ou `DELETE`), puis `405` avec `Allow` (méthodes `GET`, `POST`, `PUT`, `PATCH`, `DELETE` de la ressource, dans cet ordre). Une URL hors catalogue reste un `404` (#35). `HEAD` n'est plus exposé automatiquement (`exposeHeadRoutes: false`), donc il suit le même chemin (#32). Écartées : un `405` par plugin (une liste de méthodes à tenir par route, et Fastify refuse deux routes sur la même URL et la même méthode) ; un `onRequest` global (il répondrait `401` aux routes inconnues, contre #35).

**Conséquences.** `/health` et `/ws` ne sont pas dans le catalogue (hors CDC `/api/v1/`) : leur comportement ne change pas, sauf `HEAD /health`, qui répondait `200` et répond `404`. Choix de Claude, à challenger en revue : le `401` et le `403` sont réécrits dans le gestionnaire (`refuseAccess`) au lieu d'appeler `authenticationMiddleware` ; le validateur et le décodeur du token viennent de la configuration des thèmes ; `/api/v1/token` est la seule ressource publique, écrite en dur dans `QuizServer` ; une URL à segment vide (`/api/v1/themes/`) est une ressource connue, comme pour le routeur. Non décidé, inchangé : `/api/v1/health` (US-020, route absente), `PATCH` des questions (US-007).



## #39 — Le CDC fait foi pour le nom des variables d'environnement ; `SQLITE_DB_PATH` et `MAX_REQUESTS_PER_MINUTE` sont inscrits au CDC

*`docs(specs): settle the names of the environment variables` — US-003/CA-2 et CA-4, US-002/CA-2 et CA-4, US-001/CA-5, annexe `CA-RateLimit`. Solde la ligne « Noms des variables d'environnement : le code et les CDC divergent » de `DEBTS.md`.*

**Contexte.** Le code et les CDC ne nomment pas les mêmes variables. `AUTHENTIFICATION.md` et US-003 (CA-2, CA-4, tableau des variables) écrivent `JWT_SECRET` (obligatoire, 32 caractères minimum, sans défaut) et `JWT_EXPIRATION` (secondes, `3600` par défaut) ; US-002 écrit `SEED_PASSWORD_ADMIN` et `SEED_PASSWORD_BUZZER_01` à `SEED_PASSWORD_BUZZER_10`, sans défaut, le seed refusant un mot de passe absent ou de moins de 12 caractères. `ProcessEnvironment` lit `JWT_SECRET_KEY` (défaut `MySecretKey`, 11 caractères), `JWT_EXPIRATION_TIME`, `ADMIN_PASSWORD` (défaut `admin123`) et `BUZZER_DEFAULT_PASSWORD` (défaut `player123`). À l'inverse, le code lit `SQLITE_DB_PATH` (défaut `quiz.db`) et `MAX_REQUESTS_PER_MINUTE` (défaut `100`), que les CDC ne nomment nulle part : ils fixent le plafond de 100 requêtes par minute et par IP (`SECURITE-TRANSVERSALE.md`, US-003 CA-13), pas le nom d'un réglage. `PORT` (défaut `3000`, US-001 CA-5) est identique des deux côtés. Relevé le 2026-11-11 par l'agent frais du smoke test du `405`, qui écrit à partir des CDC seuls.

**Décision.** Sur choix d'Olivier (2026-11-11), le CDC fait foi : les noms en contradiction sont ceux des CDC (`JWT_SECRET`, `JWT_EXPIRATION`, `SEED_PASSWORD_*`), et c'est le code qui diverge. `JWT_SECRET` est obligatoire, d'au moins 32 caractères, sans défaut ; les onze `SEED_PASSWORD_*` sont obligatoires, d'au moins 12 caractères, sans défaut. Pour les deux variables sur lesquelles le CDC était muet, les noms du code sont inscrits au CDC : `SQLITE_DB_PATH` (défaut `quiz.db`) et `MAX_REQUESTS_PER_MINUTE` (défaut `100`, la valeur du CDC). Un tableau unique les liste toutes (nom, rôle, obligatoire, défaut, US source) dans `docs/shared/CONVENTIONS-TECHNIQUES.md` ; les autres documents y renvoient et n'en citent pas d'autre nom. Écartées : aligner les CDC sur le code (`JWT_SECRET_KEY`, `JWT_EXPIRATION_TIME`, `ADMIN_PASSWORD`, `BUZZER_DEFAULT_PASSWORD` : défauts de 8, 9 et 11 caractères contraires à la politique de 12 et de 32 caractères que le CDC pose, et une seule variable de mot de passe pour dix buzzers, contraire à US-002) ; garder les deux jeux de noms (une variable à deux noms, sans CA qui l'exige) ; renommer `SQLITE_DB_PATH` et `MAX_REQUESTS_PER_MINUTE` (aucun CDC ne propose un autre nom, et le code et ses tests les emploient déjà).

**Conséquences.** Rien n'est codé dans cette session, et aucun comportement observable ne change aujourd'hui : le code garde ses noms jusqu'aux trois `fix` consignés dans `DEBTS.md` (lecture de `JWT_SECRET` et `JWT_EXPIRATION` ; secret obligatoire de 32 caractères sans défaut ; seed lu dans les onze `SEED_PASSWORD_*`, sans défaut). Tant qu'ils ne sont pas faits, le hub lit des noms que le CDC ne connaît pas et retombe sur un secret de 11 caractères. Choix de Claude, à challenger en revue : l'emplacement du tableau (`CONVENTIONS-TECHNIQUES.md`, qui porte déjà les conventions communes à toutes les US) ; `MAX_REQUESTS_PER_MINUTE` est présenté comme le plafond de l'annexe `CA-RateLimit` et de US-003 CA-13 (le code applique une seule valeur à tous les plugins) ; les variables que d'autres US citent déjà (`NODE_ENV`, `BCRYPT_COST`, `SERVER_BASE_URL`) sont signalées sous le tableau sans y figurer, puisque leur nom n'est pas en cause. Non décidé, inchangé : ce que fait le hub quand `JWT_SECRET` manque ou fait moins de 32 caractères (le CDC dit « obligatoire » et « min 32 caractères », sans dire s'il refuse de démarrer, contrairement au seed d'US-002) ; le comportement du hub quand `PORT`, `JWT_EXPIRATION` ou `MAX_REQUESTS_PER_MINUTE` n'est pas un entier (le CDC n'en dit rien) ; `HOST`, que US-001 écarte (YAGNI).


## #40 — Un `JWT_SECRET` absent ou trop court, ou une `JWT_EXPIRATION` invalide, empêche le hub de démarrer

*`docs(specs): settle what the hub does when the JWT secret is missing or too short` — US-003/CA-2 et CA-4, nouveaux CA-19 et CA-20, `AUTHENTIFICATION.md`, tableau des variables de `CONVENTIONS-TECHNIQUES.md`. Fait suite à la décision #39, qui fixait la règle de `JWT_SECRET` sans dire ce que fait le hub quand elle n'est pas respectée.*

**Contexte.** Le CDC veut `JWT_SECRET` obligatoire, de 32 caractères minimum, sans défaut (#39), mais ne dit pas ce que fait le hub quand il manque ou qu'il est trop court ; il ne dit rien non plus d'une `JWT_EXPIRATION` qui n'est pas un nombre. Le seul précédent écrit est celui du seed (US-002 : « le script refuse de s'exécuter », message qui identifie le compte sans exposer le mot de passe). Aujourd'hui le code retombe sur `MySecretKey` (11 caractères) et lit `JWT_EXPIRATION` sans la contrôler.

**Décision.** Sur choix d'Olivier (2026-11-11) : le hub refuse de démarrer, comme le seed, et `JWT_EXPIRATION` entre dans la même session. Le refus a les mêmes effets dans les deux cas : le serveur n'écoute sur aucun port, le processus se termine avec le code `1`, la console affiche un message qui nomme la variable et sa règle et ne reprend jamais la valeur. Le contrôle se fait au démarrage, avant d'écouter, jamais au premier token. Règles : `JWT_SECRET` absent, vide ou de moins de 32 caractères → refus (CA-19) ; `JWT_EXPIRATION` absente ou vide → `3600`, renseignée mais qui n'est pas un entier strictement positif écrit en chiffres seulement → refus (CA-20). Écartées : garder le défaut `MySecretKey` avec un avertissement (une clé publique connue signerait des tokens valides) ; refuser seulement au premier token (le hub semblerait sain jusque-là).

**Conséquences.** Rien n'est codé dans cette session. `DEBTS.md` consigne le `fix(authentication)` qui suit : un rouge par règle (secret absent ou vide, secret de 31 caractères, durée invalide), smoke test requis puisque le comportement observable change. Choix de Claude, à challenger en revue : un secret de 32 espaces est accepté (aucune règle de contenu, YAGNI) ; les 32 caractères se comptent tels quels, sans suppression des espaces ; une chaîne vide vaut absente, pour les deux variables ; aucune borne haute pour `JWT_EXPIRATION` ; `0`, les négatifs, les décimaux, la notation exponentielle, un signe `+` et les espaces en tête ou en fin sont refusés ; le libellé du message est un exemple (CA-19), le préfixe `Server starting failed: ` est celui que le hub affiche déjà pour tout échec de démarrage ; le CA-19 ne fixe pas l'ordre des contrôles entre les deux variables quand les deux sont fautives. Non décidé, inchangé : `BCRYPT_COST` (US-002), `PORT` invalide, `SQLITE_DB_PATH` et `MAX_REQUESTS_PER_MINUTE` mal formés.

## #41 — Le contrôle du JWT vit dans `readJwtSettings`, appelé en tête de `index.ts` ; `JWT_SECRET` est contrôlé avant `JWT_EXPIRATION`

*`fix(authentication): refuse to start when the JWT secret or expiration is invalid` — US-003/CA-19 et CA-20. Applique la décision #40.*

**Contexte.** La décision #40 fixe ce que le hub refuse, pas où se place le contrôle ni lequel des deux passe en premier quand les deux variables sont fautives. `ProcessEnvironment`, qui portait la lecture de `JWT_SECRET` (avec le défaut `MySecretKey`) et de `JWT_EXPIRATION` (`parseInt`), est aussi instancié par `npm run seed`, qui ne doit pas exiger le JWT (choix de la porte 1).

**Décision.** Le contrôle est la fonction `readJwtSettings(source)` (`authentication/jwt-settings.ts`), appelée en première instruction utile de `index.ts` avant toute ouverture de base et tout `listen` ; une `Error` lève le message, que `index.ts` affiche avec le préfixe `Server starting failed: ` avant `process.exit(1)` (même fonction que le `.catch` du démarrage). `ProcessEnvironment` ne porte plus ni le secret ni la durée : le seed n'est pas touché et le défaut `MySecretKey` n'existe plus. Quand les deux variables sont fautives, `JWT_SECRET` est refusé en premier (ordre du tableau des variables, le secret étant l'erreur la plus grave) : un seul message à la fois. Messages : `JWT_SECRET is required and must contain at least 32 characters.` et `JWT_EXPIRATION must be a strictly positive integer, in seconds.`

**Conséquences.** Les règles de #40 sont codées telles quelles (chaîne vide = absente, 32 caractères comptés sans rognage, durée en chiffres ASCII seulement et non nulle, aucune borne haute). Une durée à zéros en tête (`0036`) est acceptée et vaut `36` (chiffres seulement, strictement positive). Dettes : `JWT_EXPIRATION` sans borne haute et deux lectures de l'environnement (`DEBTS.md`).


## #42 — `BCRYPT_COST` est un entier de 4 à 31 contrôlé par le seed ; le seed dit quand il ne fait rien ; `JWT_EXPIRATION` reste sans borne haute

*`docs(specs): settle the BCRYPT_COST rule, the JWT_EXPIRATION ceiling and the seed message for existing accounts` — US-002/CA-6 et CA-7, US-003/CA-20, tableau des variables de `CONVENTIONS-TECHNIQUES.md`. Fait suite aux décisions #39 et #40.*

**Contexte.** US-002 dit que le coût bcrypt vaut 12 et « peut être ajusté » par `BCRYPT_COST`, sans dire quelles valeurs sont acceptées ni ce que fait le seed d'une valeur invalide ; le code fige `COST_FACTOR = 12` et ignore la variable. Le CDC ne dit pas non plus ce que le seed affiche quand `T_USER_USR` contient déjà des comptes (CA-3 : « le script ne fait rien »), ni si `JWT_EXPIRATION` a une borne haute (#40 n'en posait aucune, une durée de vingt chiffres étant acceptée). Seul le seed hache un mot de passe ; le hub ne fait que comparer, et `compare` lit le coût dans le hash stocké.

**Décision.** Sur choix d'Olivier (2026-11-11) : (1) `BCRYPT_COST` est un entier de 4 à 31 (bornes de bcrypt), écrit en chiffres seulement ; absente ou vide, elle vaut `12` ; renseignée autrement, le seed refuse de s'exécuter comme pour un mot de passe invalide : aucun compte créé, code de sortie `1`, message qui nomme `BCRYPT_COST` et la règle (US-002 CA-6). Le hub ne lit pas cette variable. (2) Quand la table contient déjà des comptes, le seed ne modifie rien, affiche une ligne qui le dit et se termine avec le code `0` (US-002 CA-7), pour que `npm run migrate && npm run seed` puisse être rejoué. (3) `JWT_EXPIRATION` n'a pas de borne haute : la décision #40 est confirmée et le CA-20 le dit. Écartées : un coût de 10 à 14 (refuserait le 4 pratique en tests), un coût sans plafond (31 est accepté mais très lent), un plafond de 24 h ou de 7 jours pour `JWT_EXPIRATION`, un message suivi du code `1` (ferait échouer un enchaînement rejoué), le silence du seed.

**Conséquences.** Rien n'est codé dans cette session. `DEBTS.md` consigne les deux `fix(seed)` qui suivent (CA-6, CA-7), un par CA, smoke test requis puisque le comportement observable change. Choix de Claude, à challenger en revue : `BCRYPT_COST` est lue et contrôlée après la vérification de la table (étape 4 du workflow, avec les mots de passe), parce que le workflow arrête déjà le seed à l'étape 2 avant toute lecture de l'environnement : sur une table non vide, un `BCRYPT_COST` invalide ne change donc rien (message du CA-7, code `0`) ; quand un mot de passe et `BCRYPT_COST` sont fautifs, le mot de passe est refusé en premier, un seul message à la fois ; comme pour `JWT_EXPIRATION` (#41), les zéros en tête sont acceptés (`012` vaut 12) et les formes de #40 sont refusées (`12.5`, `1e1`, signe, espaces) ; les libellés des deux messages sont des exemples, le CA-7 reprenant la langue du message de succès du CDC (« Seed terminé — 11 comptes créés. »). Non décidé, inchangé : le message de succès du seed reste celui de l'étape 8 ; `NODE_ENV` et `SERVER_BASE_URL` ne sont pas au tableau des variables.


## #43 — Le schéma de `T_USER_USR` : noms de colonnes du code, contraintes du CDC, pas de dates, login sensible à la casse

*`docs(specs): settle the schema of the users table` — US-003 (schéma et flux d'émission), US-022 (CA-28 et sa section SQL). Fait suite à la décision #42.*

**Contexte.** Le CDC (US-003, section « Schéma de la table ») et le code (`sqlite-user-repository.ts`) divergeaient sur `T_USER_USR` : le CDC écrivait `USR_USERNAME` (`UNIQUE COLLATE NOCASE`), `USR_PASSWORD`, `USR_ROLE` (`DEFAULT 'buzzer'`, `CHECK`), `USR_CREATED_AT` et `USR_LAST_UPDATED_AT` ; le code crée `USR_LOGIN` (`UNIQUE`), `USR_HASH_PASSWORD` et `USR_ROLE SHORT NOT NULL`, sans dates. Le smoke test du `fix(seed)` « refuse to seed when BCRYPT_COST is invalid » l'a relevé : 19 assertions sur 68 en échec, le script, écrit d'après le CDC, lisant des colonnes que la table du code n'a pas.

**Décision.** Sur choix d'Olivier (2026-11-11, option C, porte 1) : noms de colonnes du code, contraintes du CDC, pas de dates. Schéma : `USR_ID TEXT PRIMARY KEY` ; `USR_LOGIN TEXT NOT NULL UNIQUE` (sensible à la casse, sans `COLLATE NOCASE`) ; `USR_HASH_PASSWORD TEXT NOT NULL` (hash bcrypt) ; `USR_ROLE TEXT NOT NULL DEFAULT 'buzzer' CHECK (USR_ROLE IN ('admin', 'buzzer'))`. Plus de `USR_CREATED_AT` ni de `USR_LAST_UPDATED_AT` : « ça n'a pas d'intérêt pour ce projet ». Le login reste sensible à la casse (`Admin` ≠ `admin`, comme aujourd'hui) : le flux d'émission d'US-003 cherche l'utilisateur par `USR_LOGIN` sans normaliser la casse. Le champ `username` du body de `POST /api/v1/token` ne change pas de nom. US-022 (CA-28) nomme `USR_HASH_PASSWORD` comme champ masqué. Écartées : A, le CDC fait foi tel quel (renommer les colonnes du code, ajouter les dates, login insensible à la casse) ; B, le code fait foi tel quel (retirer `DEFAULT` et `CHECK` du CDC).

**Conséquences.** Rien n'est codé dans cette session. Le CDC fait foi, le code est aligné dans une session séparée (dette dans `DEBTS.md`). Écart de stockage relevé en cadrant la rédaction : le code écrit dans `USR_ROLE` les entiers 0 / 1 de `UserRole` (`ADMIN = 0`, `PLAYER = 1`) ; `toRoleLabel` / `fromRoleLabel` ne servent qu'au claim JWT. Le `CHECK` du CDC rejette ces entiers (sondé sur SQLite de Node 22, table de test) : le repository et le seed doivent stocker et relire les libellés `'admin'` / `'buzzer'`, et le `CREATE TABLE` s'aligner (`TEXT`, `DEFAULT`, `CHECK`). Une base existante ne migre pas (`CREATE TABLE IF NOT EXISTS`) et contient des entiers : les bases locales sont à recréer. Choix de Claude, à challenger en revue : `DEFAULT 'buzzer'` et `CHECK` sont conservés parce qu'Olivier a retenu « contraintes du CDC ». Le script de smoke test CA-6 (hors dépôt) est à relancer après cette PR.

## #44 — `USR_ROLE` stocke le libellé `'admin'` / `'buzzer'` ; la conversion vit dans le repository SQLite

*`fix(users): reject a role other than admin or buzzer` — aligne le code sur le schéma de la décision #43.*

**Contexte.** Le code écrivait dans `USR_ROLE SHORT NOT NULL` les entiers 0 / 1 de `UserRole` (`ADMIN = 0`, `PLAYER = 1`) ; le schéma du CDC (US-003, décision #43) exige `TEXT NOT NULL DEFAULT 'buzzer' CHECK (USR_ROLE IN ('admin', 'buzzer'))`, dont le `CHECK` rejette les entiers.

**Décision.** Option 1 retenue par Olivier à la porte 1 : le `CREATE TABLE` de `sqlite-user-repository.ts` reprend le schéma du CDC ; `insert` écrit `toRoleLabel(user.role)` ; `retrieveByLogin` et `retrieveById` relisent via `fromRoleLabel` (fonction `toUser`, interne au fichier). Le type `User` garde `role: UserRole` : le service, le seed, le JWT et les routes ne changent pas, le claim `role` reste `admin` / `buzzer`. Le seed passe toujours un `UserRole` : la conversion est un détail de persistance, elle n'a pas à y figurer. Pas de migration : une base existante (entiers) est à recréer. Choix de Claude, non observable : `toUser` utilise `fromRoleLabel(...)!`, la valeur lue étant garantie par le `CHECK` sur une base créée par ce code ; sur une base ancienne la garantie tombe (voir `DEBTS.md`). Écartée : stocker l'entier et retirer le `CHECK` du CDC (le CDC fait foi, #43).

**Conséquences.** Une insertion hors `'admin'` / `'buzzer'` (entiers compris) est refusée par la base ; une insertion sans rôle prend `'buzzer'`. Tests : stockage des libellés, relecture par id et par login pour les deux rôles, refus de `0`, `1`, `'superadmin'`, `'Admin'`, `''`, `NULL`, défaut `'buzzer'`, type de colonne (`PRAGMA table_info`), seed + repository réel (libellés stockés, seed idempotent).

## #45 — Un `PORT` défini qui n'est pas un entier de 1 à 65535 empêche le hub de démarrer, la chaîne vide comprise

*`docs(specs): refuse to start when PORT is empty or not a valid port number` — US-001/CA-5 et nouveau CA-7, tableau des variables de `CONVENTIONS-TECHNIQUES.md`. Fait suite à la décision #40, qui laissait `PORT` invalide non décidé.*

**Contexte.** US-001 CA-5 rend le port configurable par `PORT` (défaut `3000`) sans dire ce que fait le hub d'une valeur qui n'est pas un port. Le code lit `parseInt(process.env.PORT ?? "3000")`. Sondé le 2026-11-14 sur Fastify (sonde non committée) : `PORT=` et `PORT=abc` donnent `NaN`, que l'écoute refuse avec une erreur technique de Node (`ERR_SOCKET_BAD_PORT`) ; `8080abc` est lu comme `8080` et le serveur écoute ; `0` fait écouter un port libre choisi par le système, que le message de démarrage ne reflète pas ; `65536` et `-1` sont refusés par l'écoute. Le comportement observable dépend donc de la valeur, sans règle écrite. Précédents : `JWT_EXPIRATION` (US-003 CA-20) et `BCRYPT_COST` (US-002 CA-6), où une valeur invalide refuse, mais où vide vaut absente.

**Décision.** Sur choix d'Olivier (2026-11-14) : le hub refuse de démarrer comme au CA-19 et au CA-20 d'US-003 : le serveur n'écoute sur aucun port, le processus se termine avec le code `1`, la console affiche un message qui nomme `PORT` et sa règle et ne reprend jamais la valeur (US-001 CA-7). Règle : `PORT` absente → `3000` ; `PORT` définie, **chaîne vide comprise**, qui n'est pas un entier de 1 à 65535 écrit en chiffres seulement → refus. Écartées : vide vaut absente, comme `JWT_EXPIRATION` et `BCRYPT_COST` (Olivier veut que `PORT=` refuse) ; un repli sur `3000` pour une valeur invalide (le hub écouterait ailleurs que demandé) ; accepter `0` (port choisi par le système, message de démarrage faux).

**Conséquences.** Rien n'est codé dans cette session. `DEBTS.md` consigne le `fix(environment)` qui suit : un rouge par règle (chaîne vide, non numérique, `8080abc`, décimal, `0`, `65536`), smoke test requis puisque le comportement observable change. Choix de Claude, à challenger en revue : les zéros en tête sont acceptés (`08080` vaut 8080), comme pour `JWT_EXPIRATION` (#41) et `BCRYPT_COST` (#42) ; le signe `+`, les espaces en tête ou en fin et la notation exponentielle sont refusés ; le libellé du message est un exemple, le préfixe `Server starting failed: ` est celui que le hub affiche déjà pour tout échec de démarrage ; le CA-7 ne fixe pas l'ordre des contrôles entre `PORT` et les variables JWT quand plusieurs sont fautives. Les diagrammes d'US-001 (images) ne montrent pas ce refus. Non décidé, inchangé : un port déjà occupé, `SQLITE_DB_PATH` et `MAX_REQUESTS_PER_MINUTE` mal formés.

## #46 — « Chiffres seulement » veut dire chiffres ASCII de 0 à 9 pour `PORT` ; les zéros en tête sont acceptés

*`docs(specs): settle which PORT values are refused` — US-001/CA-7, tableau des variables de `CONVENTIONS-TECHNIQUES.md`. Précise la décision #45.*

**Contexte.** La décision #45 refuse un `PORT` défini qui n'est pas un entier de 1 à 65535 écrit en chiffres seulement, et le CA-7 en cite neuf exemples. Elle laissait à l'état de choix de Claude, à challenger, les zéros en tête acceptés et le refus du signe `+`, des espaces et de la notation exponentielle ; le CA-7 ne citait ni le `+` ni l'espace en fin. Le CDC ne disait rien de la tabulation, de l'hexadécimal, des chiffres d'autres écritures ni d'un séparateur de chiffres. Sondé le 2026-11-14 (sonde non committée) sur `readPort` et sur le hub réel (`npm start`, `JWT_SECRET` valide, base jetable) : `8080 ` (espace en fin), `+8080`, une espace puis une tabulation en tête de `8080`, `0x1F90`, `٨٠٨٠` (chiffres arabo-indiens), `８０８０` (chiffres pleine chasse) et `8_080` sont refusés, chacun avec le message `PORT must be an integer between 1 and 65535.`, sans reprendre la valeur ; le hub sort avec le code `1` et n'écoute sur aucun port. `08080` est lu comme 8080 ; `00` vaut 0 et est refusé.

**Décision.** Sur choix d'Olivier (2026-11-14, porte 1) : le CA-7 liste ces sept cas en plus des neuf d'avant, tous refusés comme eux (même refus : le hub ne démarre pas, code de sortie `1`, message qui nomme `PORT` et la règle sans reprendre la valeur, aucun port n'écoute) ; « en chiffres seulement » s'entend de chiffres ASCII de `0` à `9`, sans signe, sans espace ni tabulation, sans préfixe ni séparateur. Les zéros en tête sont acceptés et c'est un énoncé du CDC (`08080` vaut 8080 et le hub écoute sur 8080 ; `00` vaut 0 et est refusé par la borne basse) : ce n'est plus un choix de Claude à challenger, la décision #45 ne l'est donc plus sur ce point. Ligne `PORT` du tableau des variables de `CONVENTIONS-TECHNIQUES.md` alignée. Non retenu : refuser les zéros en tête, que le code accepte et que `JWT_EXPIRATION` (#41) et `BCRYPT_COST` (#42) acceptent aussi.

**Conséquences.** Rien n'est codé dans cette session : le comportement observable ne change pas, le CDC inscrit ce que le hub fait déjà. `DEBTS.md` consigne le `test(environment)` qui reste : `read-port.test.ts` couvre déjà l'espace en tête, l'espace en fin, le `+` et les zéros en tête, pas la tabulation, l'hexadécimal, les deux écritures de chiffres ni le séparateur. Inchangé et hors de cette décision : le libellé du message reste un exemple, l'ordre des contrôles entre `PORT` et les variables JWT, un port déjà occupé, l'interface d'écoute, `JWT_EXPIRATION` (US-003 CA-20) et `BCRYPT_COST` (US-002 CA-6), dont les CA disent aussi « en chiffres seulement » sans préciser l'écriture des chiffres.

## #47 — L'heure de lancement est l'heure locale de la machine, pas l'UTC

*`docs(specs): settle the startup behaviours that US-001 leaves unspecified` — US-001/CA-2.*

**Contexte.** US-001 CA-2 demande l'heure de lancement au format `HH:mm:ss` sans dire dans quel fuseau. Le hub affiche l'heure locale de la machine (`getHours`) ; la sonde du 2026-11-14 (base jetable) l'a constaté sur le hub réel. La dette « Heure de lancement : locale ou UTC » le consignait.

**Décision.** Sur choix d'Olivier (2026-11-14) : l'heure de lancement est l'heure locale de la machine (US-001 CA-2). Le CDC s'aligne sur le comportement réel. Écartée : l'UTC.

**Conséquences.** Le code est déjà conforme, rien n'est codé dans cette session. Le test existant fige une horloge construite en heure locale ; il ne dépend donc pas du fuseau. La dette « Heure de lancement » est soldée, donc supprimée de `DEBTS.md`.

## #48 — Un hub qui ne peut pas se mettre en écoute refuse de démarrer (nouveau CA-8)

*`docs(specs): settle the startup behaviours that US-001 leaves unspecified` — US-001/CA-8 (nouveau).*

**Contexte.** La décision #45 laissait « un port déjà occupé » non décidé. Sondé le 2026-11-14 (base jetable) : quand le port est pris, le processus se termine avec le code `1` et la sortie d'erreur porte `Server starting failed: listen EADDRINUSE: address already in use 0.0.0.0:<port>` ; rien n'écoute. Le code de sortie et le préfixe sont ceux de tout échec de démarrage.

**Décision.** Sur choix d'Olivier (2026-11-14) : nouveau CA-8, dans le style du CA-7. Si le serveur ne peut pas se mettre en écoute (port déjà occupé, ou toute autre erreur système d'écoute), `npm start` refuse de démarrer : code de sortie `1`, message `Server starting failed: <cause>` sur la sortie d'erreur, rien n'écoute. La cause est celle du système ; le libellé `listen EADDRINUSE: …` est un exemple non normatif (décision #53).

**Conséquences.** Le code est déjà conforme, rien n'est codé. Le port occupé n'a aucun test : seule la sonde manuelle le couvre (`DEBTS.md`, « `index.ts` et `seed.ts` sans test »). Le CA-8 prend le numéro suivant le CA-7, le CA-6 étant retiré (décision #54).

## #49 — Quand `PORT` et `JWT_*` sont invalides ensemble, seule l'erreur des variables `JWT_*` est rapportée

*`docs(specs): settle the startup behaviours that US-001 leaves unspecified` — US-001/CA-7.*

**Contexte.** La décision #45 notait que le CA-7 ne fixe pas l'ordre des contrôles entre `PORT` et les variables JWT. Sondé le 2026-11-14 (base jetable) : `PORT=abc` avec un `JWT_SECRET` trop court ne rapporte que le secret ; le code lit `JWT_*` puis `PORT`, dans le même `try`, et s'arrête à la première erreur.

**Décision.** Sur choix d'Olivier (2026-11-14) : quand `PORT` et `JWT_SECRET` / `JWT_EXPIRATION` sont invalides ensemble, une seule erreur est rapportée, celle des variables `JWT_*` d'abord. Le serveur refuse de démarrer dans les deux cas (code `1`).

**Conséquences.** Le code est déjà conforme, rien n'est codé. Aucun test ne fixe cet ordre (`DEBTS.md`). L'ordre entre `JWT_SECRET` et `JWT_EXPIRATION` eux-mêmes n'est pas fixé par cette décision, ni par US-003 CA-19 et CA-20.

## #50 — Les messages de démarrage sortent sur la sortie standard, les messages d'échec sur la sortie d'erreur

*`docs(specs): settle the startup behaviours that US-001 leaves unspecified` — US-001/CA-2, CA-3, CA-4, CA-7, CA-8.*

**Contexte.** Le CDC ne dit pas sur quel flux sortent les messages. Sondé le 2026-11-14 (base jetable) : au démarrage normal, la sortie standard porte `🚀 Server started at HH:mm:ss` et `📡 Listening on http://<IP>:<PORT>`, plus des lignes JSON de journalisation de Fastify (`Server listening at http://…`) ; en échec, la sortie d'erreur porte `Server starting failed: <cause>` et le code de sortie vaut `1`.

**Décision.** Sur choix d'Olivier (2026-11-14) : les messages de démarrage (CA-2, CA-3, CA-4) sortent sur la sortie standard ; le message d'échec (CA-7, CA-8 et refus des variables `JWT_*`, US-003 CA-19 et CA-20) sur la sortie d'erreur. Les lignes JSON `Server listening at …` que Fastify écrit sur la sortie standard au démarrage normal ne sont ni prescrites ni interdites : elles ne font partie d'aucun CA (point de vigilance d'US-001).

**Conséquences.** Le code est déjà conforme, rien n'est codé. `src/index.test.ts` lit le message d'échec du `PORT` invalide sur la sortie standard et la sortie d'erreur mêlées : le flux de chaque message n'est pas asserté (`DEBTS.md`). US-003 n'est pas modifiée par cette session : son CA-19 et son CA-20 ne nomment pas le flux, la précision vit ici et dans US-001.

## #51 — Le hub écoute sur toutes les interfaces IPv4

*`docs(specs): settle the startup behaviours that US-001 leaves unspecified` — US-001/CA-1.*

**Contexte.** Le CDC ne dit pas sur quelle adresse le hub écoute. Le code écoute sur `0.0.0.0` (constaté le 2026-11-14, base jetable, dans le libellé `listen EADDRINUSE: … 0.0.0.0:<port>` de la décision #48).

**Décision.** Sur choix d'Olivier (2026-11-14) : le hub écoute sur toutes les interfaces IPv4 (`0.0.0.0`), pas seulement sur le loopback (US-001 CA-1). Le point de vigilance d'US-001 sur une éventuelle variable `HOST` reste inchangé (YAGNI).

**Conséquences.** Le code est déjà conforme, rien n'est codé. Aucun test ne vérifie l'adresse d'écoute sur le processus réel.

## #52 — Un fichier `.env` est lu au démarrage ; la variable d'environnement réelle prime

*`docs(specs): settle the startup behaviours that US-001 leaves unspecified` — US-001/CA-5 et CA-7, tableau des variables de `CONVENTIONS-TECHNIQUES.md`.*

**Contexte.** `index.ts` charge `dotenv/config` : un fichier `.env` alimente les variables, sans que le CDC le dise. Sondé le 2026-11-14 (base jetable) : `PORT=4888` dans l'environnement bat `PORT=4777` dans `.env`. Un `PORT=` vide dans `.env` est une chaîne vide, que la décision #45 refuse.

**Décision.** Sur choix d'Olivier (2026-11-14) : un fichier `.env` est lu au démarrage ; la variable d'environnement réelle prime sur `.env`. Un `PORT=` vide dans `.env` est refusé comme toute chaîne vide (US-001 CA-7, décision #45). La règle vaut pour toutes les variables du tableau de `CONVENTIONS-TECHNIQUES.md`, qui la rappelle.

**Conséquences.** Le code est déjà conforme, rien n'est codé. Aucun test ne couvre le rôle de `.env` ni sa priorité (`DEBTS.md`). Où le fichier est cherché n'est pas prescrit.

## #53 — Les libellés « Ex : » sont des exemples non normatifs ; le repli du CA-4 affiche `localhost:<PORT>`

*`docs(specs): settle the startup behaviours that US-001 leaves unspecified` — US-001/CA-2, CA-3, CA-4, CA-8.*

**Contexte.** Le CA-7 dit déjà que son libellé est un exemple ; les CA-2, CA-3 et CA-4 écrivent « Ex : » sans le dire, et l'exemple du CA-4 ne montre que le port `3000`. Constaté le 2026-11-14 : le message de repli affiche le `PORT` configuré.

**Décision.** Sur choix d'Olivier (2026-11-14) : les libellés « Ex : » des CA-2, CA-3 et CA-4 sont des exemples non normatifs, comme celui du CA-7 (et celui du CA-8). Sont normatifs : le format `HH:mm:ss`, l'adresse IPv4 et le port. Le message de repli du CA-4 affiche `localhost:<PORT>`, le `PORT` configuré, pas toujours `3000`.

**Conséquences.** Le code est déjà conforme, rien n'est codé. Les tests de `src/server.test.ts` assertent déjà les libellés actuels : ils ne deviennent pas normatifs pour autant.

## #54 — CA-6 d'US-001 (couverture ≥ 90 %) est retiré, la numérotation est conservée

*`docs(specs): settle the startup behaviours that US-001 leaves unspecified` — US-001/CA-6.*

**Contexte.** CA-6 (« Les tests couvrent les cas : démarrage normal, absence d'interface réseau, port personnalisé ; couverture ≥ 90 % ») n'est pas un comportement observable du hub : la couverture relève de la méthode TDD (`docs/method/WORKFLOW.md`, `CONVENTIONS-TECHNIQUES.md`). Le CA-7 est cité par les décisions #45 et #46, par `CONVENTIONS-TECHNIQUES.md`, par les tests et par les handoffs.

**Décision.** Sur choix d'Olivier (2026-11-14) : la ligne CA-6 est supprimée du tableau d'US-001, une note datée sous le tableau dit que CA-6 est retiré et que la numérotation est conservée ; il n'y a donc pas de CA-6, le nouveau CA est le CA-8. Le bandeau « Exigence de couverture » est retiré d'US-001 (il justifiait ce seul CA) ; la ligne « Tests unitaires avec couverture ≥ 90% » du périmètre aussi. Les autres US gardent leur CA de couverture et leur bandeau.

**Conséquences.** Rien n'est codé. Dette consignée dans `DEBTS.md` : les vingt et une autres US portent encore un CA de couverture et le bandeau. Références à CA-6 d'US-001 laissées en l'état : `docs/specs/ETAT-DES-LIEUX-socle-hub.md` (relevé daté, hors périmètre, session des diagrammes) et les handoffs passés.

## #55 — Un hub dont la base de données ne peut pas être ouverte refuse de démarrer (nouveau CA-9)

*`docs(specs): refuse to start when the database cannot be opened` — US-001/CA-9 (nouveau), CA-7, tableau des spécifications propres d'US-001, tableau des variables de `CONVENTIONS-TECHNIQUES.md`.*

**Contexte.** US-001 dit « Base de données : Non utilisée dans cette US », alors que `index.ts` ouvre la base (`new Database(processEnvironment.sqliteDbPath)`) après les contrôles de `JWT_*` et de `PORT`, avant l'écoute. Sondé le 2026-11-14 : avec `SQLITE_DB_PATH` dans un dossier inexistant, `npm start` sort en code `1` sur une pile d'erreur brute non interceptée (`TypeError: Cannot open database because the directory does not exist`), sans le message `Server starting failed: …` du CA-8 ; l'ouverture est hors du `try` qui ne garde que `JWT_*` et `PORT`.

**Décision.** Sur choix d'Olivier (2026-11-14) : nouveau CA-9, dans le style du CA-8. Si la base de données ne peut pas être ouverte, `npm start` refuse de démarrer : code de sortie `1`, message `Server starting failed: <cause>` sur la sortie d'erreur (décision #50), rien n'écoute. La cause est celle du système ; le libellé de l'exemple est non normatif (décision #53). L'ordre des contrôles reste l'ordre actuel : variables `JWT_*`, puis `PORT`, puis ouverture de la base ; une seule erreur est rapportée, comme pour `PORT` et `JWT_*` (décision #49). La ligne « Base de données » du tableau des spécifications propres d'US-001 et la section Périmètre sont corrigées en conséquence.

**Conséquences.** Le code n'est pas encore conforme : un `fix(startup)` à venir (session séparée, smoke test requis) interceptera l'échec d'ouverture ; puis un `test(startup)`. Rien n'est codé ici. Ne sont pas décidés : un fichier qui n'est pas une base SQLite, les permissions, la création automatique d'un fichier absent dans un dossier existant (sondés, consignés dans `DEBTS.md`). Le CA-9 prend le numéro suivant le CA-8, le CA-6 étant retiré (décision #54).

## #56 — Un fichier qui n'est pas une base SQLite entre dans le CA-9 ; un fichier de base absent est créé

*`docs(specs): settle what happens to a database file that is missing or not a SQLite database` — US-001/CA-9, tableau des spécifications propres d'US-001, Périmètre d'US-001, ligne `SQLITE_DB_PATH` et phrase sous le tableau des variables de `CONVENTIONS-TECHNIQUES.md`.*

**Contexte.** La décision #55 laisse deux cas non décidés, sondés le 2026-11-14 : un fichier qui n'est pas une base SQLite, et un fichier absent dans un dossier existant. Resondés le même jour, hors dépôt (dossier jetable, `tsx src/index.ts`, `JWT_SECRET` valide) : (a) un fichier texte, puis 200 octets aléatoires : code `1` sur une pile brute non interceptée (`SqliteError: file is not a database`), levée à la première instruction préparée (la création des tables dans le constructeur de `SqliteUserRepository`), donc après l'ouverture du fichier et avant la mise en écoute ; le fichier est laissé intact ; (b) un fichier absent dans un dossier existant : le fichier est créé (36 864 octets, les trois tables) et le hub écoute normalement ; (c) un fichier vide (zéro octet) existant : traité comme une base neuve, les tables y sont créées et le hub écoute.

**Décision.** Sur choix d'Olivier (2026-11-14), pour le fichier qui n'est pas une base SQLite : il entre dans le CA-9, même refus que « base non ouvrable » : code de sortie `1`, `Server starting failed: <cause>` sur la sortie d'erreur (décision #50), rien n'écoute. L'erreur peut survenir après l'ouverture du fichier, à la première instruction adressée à la base : elle compte tant qu'elle précède la mise en écoute. La cause est celle du système ; l'exemple (`file is not a database`, relevé en sondant) est non normatif (décision #53). Le critère du CA-9 est élargi en conséquence ; l'ordre des contrôles reste `JWT_*`, puis `PORT`, puis la base, une seule erreur rapportée (décisions #49 et #55).

**Constat reporté, pas un choix d'Olivier**, pour le fichier absent dans un dossier existant : Olivier a demandé que le cas soit spécifié, sans en dicter le contenu ; le CDC reporte donc le constat réel comme règle : le fichier est créé automatiquement au chemin `SQLITE_DB_PATH` et le hub démarre normalement (phrase du CA-9, ligne « Base de données » d'US-001, ligne `SQLITE_DB_PATH` des conventions). À challenger par Olivier : rien n'établit que la création automatique soit voulue plutôt que subie.

**Conséquences.** Le code n'est pas encore conforme pour le fichier non SQLite : le `fix(startup)` à venir (session séparée, smoke test requis, deux agents) devra intercepter l'échec d'ouverture et l'échec de la première instruction, tous deux avant l'écoute ; puis un `test(startup)`. Le code est déjà conforme pour le fichier absent. Rien n'est codé ici. Le fichier vide (zéro octet) est sondé et non spécifié : aucune règle écrite, consigné dans `DEBTS.md`, comme les permissions (non sondées, session en root). Le CA-9 garde son numéro, aucun nouveau CA n'est créé : le refus est le même, seul son critère s'élargit. La décision #55 n'est pas modifiée.

## #57 — Un hub dont `SQLITE_DB_PATH` est définie mais vide refuse de démarrer (nouveau CA-10)

*`docs(specs): refuse to start when SQLITE_DB_PATH is empty` — US-001/CA-10 (nouveau), CA-7, CA-9, tableau des spécifications propres et Périmètre d'US-001, ligne `SQLITE_DB_PATH` et phrases sous le tableau des variables de `CONVENTIONS-TECHNIQUES.md`.*

**Contexte.** Le CDC ne dit rien d'une `SQLITE_DB_PATH` définie mais vide, relevé le 2026-11-14 en sondant le fichier de base absent (décision #56). Le code lit `process.env.SQLITE_DB_PATH || "quiz.db"` (`ProcessEnvironment`) : la chaîne vide vaut absente et le hub ouvre `quiz.db` dans le dossier courant. Sondé le 2026-11-14, hors dépôt (dossier jetable, `tsx src/index.ts`, `JWT_SECRET` valide) : `SQLITE_DB_PATH=` crée `quiz.db` (36 864 octets) et le hub écoute. `PORT`, elle, refuse la chaîne vide (décision #45), à la différence de `JWT_EXPIRATION` et de `BCRYPT_COST`.

**Décision.** Sur choix d'Olivier (2026-11-14) : quand `SQLITE_DB_PATH` est définie mais vide, le hub la refuse, comme `PORT` (décision #45) : `npm start` refuse de démarrer, code de sortie `1`, message `Server starting failed: <message>` sur la sortie d'erreur (décision #50), le message nommant `SQLITE_DB_PATH` et la règle (le chemin de la base ne peut pas être vide) sans reprendre la valeur ; rien n'écoute. Absente, la variable vaut `quiz.db` (inchangé). Le CDC fait foi : cette règle l'emporte sur le code. Forme : nouveau CA-10, dans le style du CA-7, pour garder le CA-9 centré sur l'ouverture de la base. Place dans l'ordre des erreurs : dans l'étape « base de données », après les contrôles de `JWT_*` et de `PORT` et avant l'ouverture de la base, une seule erreur rapportée (décisions #49, #55 et #56). Le libellé de l'exemple est non normatif (décision #53).

**Conséquences.** Le code n'est pas encore conforme : la chaîne vide vaut encore absente. Le `fix(startup)` à venir (session séparée, smoke test requis) devra aussi couvrir ce cas, en plus de l'échec d'ouverture et du fichier non SQLite (décisions #55 et #56) ; puis un `test(startup)`. Rien n'est codé ici. Ne sont pas spécifiés, sondés et consignés dans `DEBTS.md` : une valeur faite d'espaces seuls et les autres valeurs inhabituelles, ainsi que le comportement de `seed.ts`, qui lit la même variable par `ProcessEnvironment` (le CDC d'US-002 est muet : non décidé). La décision #55 et la décision #56 ne sont pas modifiées.

## #58 — Un fichier de base existant de zéro octet est traité comme une base neuve

*`docs(specs): treat an empty database file as a new database` — US-001/CA-9, tableau des spécifications propres d'US-001, ligne `SQLITE_DB_PATH` du tableau des variables de `CONVENTIONS-TECHNIQUES.md`.*

**Contexte.** La décision #56 a sondé et laissé non spécifié un fichier de base existant de zéro octet (cas (c)). Resondé le 2026-11-14, hors dépôt (dossier jetable, `tsx src/index.ts`, `JWT_SECRET` valide) : avant, le fichier fait 0 octet ; après, il fait 36 864 octets et contient les trois tables (`T_USER_USR`, `T_THEME_THM`, `T_QUESTION_QST`) ; le hub écoute (`/health` répond `200`) et la sortie d'erreur reste vide. SQLite traite un fichier de zéro octet comme une base vide, ce qui le distingue d'un fichier non vide qui n'est pas une base SQLite (décision #56).

**Décision.** Sur choix d'Olivier (2026-11-14) : constat reporté. Olivier a demandé que le cas soit spécifié, sans en dicter le contenu, et a validé que le CDC reporte le constat actuel : un fichier de base existant de zéro octet est traité comme une base neuve ; les tables sont créées dedans et le hub démarre normalement (il écoute). Ce n'est pas une erreur du CA-9 : le refus du fichier qui n'est pas une base SQLite (décision #56) ne le vise pas. Forme : une phrase de plus dans le CA-9, à la suite de celle du fichier absent (même nature : un fichier qui n'est pas une erreur), sans nouveau CA ; le CA-9 garde son numéro. À challenger par Olivier : rien n'établit que ce comportement soit voulu plutôt que subi (par exemple, un fichier vide laissé par une erreur de manipulation est accepté sans avertissement).

**Conséquences.** Le code est déjà conforme : rien n'est codé, aucune modification sous `src/`. Point de test à venir : un test de `src/index.test.ts` (`test(startup)`, après le `fix(startup)`) prouvera le fichier de zéro octet (le hub écoute, les tables sont créées), avec le fichier absent. Ne sont pas touchés : `SQLITE_DB_PATH` vide pour le seed et `SQLITE_DB_PATH` faite d'espaces seuls, non décidés (sessions séparées). Les décisions #55, #56 et #57 ne sont pas modifiées.

## #59 — Un seed dont `SQLITE_DB_PATH` est définie mais vide refuse de s'exécuter (nouveau CA-8 d'US-002)

*`docs(specs): refuse to seed when SQLITE_DB_PATH is empty` — US-002/CA-8 (nouveau), workflow et Périmètre d'US-002, renvoi depuis US-001/CA-10, ligne `SQLITE_DB_PATH` et phrases sous le tableau des variables de `CONVENTIONS-TECHNIQUES.md`.*

**Contexte.** La décision #57 laisse le seed non décidé : il lit `SQLITE_DB_PATH` par `ProcessEnvironment` (`process.env.SQLITE_DB_PATH || "quiz.db"`) et le CDC d'US-002 ne cite pas la variable. Sondé le 2026-11-14, hors dépôt (dossier jetable, `tsx src/seed.ts`, onze mots de passe valides, `BCRYPT_COST=4`) : (a) `SQLITE_DB_PATH=` vide : `quiz.db` créé (16 384 octets), onze comptes écrits, code `0`, sorties vides, comme pour une variable absente ; (b) un `SQLITE_DB_PATH=` vide dans un fichier `.env`, sans variable réelle : même résultat ; la variable réelle prime sur `.env` (décision #52) ; (c) ordre actuel des contrôles : la base est ouverte en premier (`new Database(…)` en tête de `seed.ts`, qui crée le fichier et la table), puis la table est lue (non vide : ligne du CA-7, code `0`, même avec un mot de passe trop court et `BCRYPT_COST=abc`), puis les mots de passe (le premier compte fautif est nommé), puis `BCRYPT_COST` ; un refus de mot de passe ou de coût laisse donc un `quiz.db` créé, table vide, zéro compte (16 384 octets) ; (d) `SQLITE_DB_PATH` vide avec un mot de passe trop court ou `BCRYPT_COST=abc` : le mot de passe, ou le coût, est refusé, après création de `quiz.db` (le contrôle du chemin n'existe pas).

**Décision.** Sur choix d'Olivier (2026-11-14) : quand `SQLITE_DB_PATH` est définie mais vide, le seed la refuse, comme le hub (US-001 CA-10, décision #57) : `npm run seed` refuse de s'exécuter, code de sortie `1`, message sur la sortie d'erreur qui nomme `SQLITE_DB_PATH` et la règle (le chemin de la base ne peut pas être vide) sans reprendre la valeur, rien n'est écrit en base. Absente, la variable vaut `quiz.db` (inchangé). Le CDC fait foi : cette règle l'emporte sur le code. Forme : nouveau CA-8 d'US-002, dans le style du CA-6 (refus : code `1`, message qui nomme la variable et la règle, exemple non normatif, décision #53), pour ne pas toucher au CA-6, qui dit l'inverse (vide vaut absente pour `BCRYPT_COST`) ; le workflow d'US-002 et son Périmètre sont mis à jour, le CA-10 d'US-001 renvoie au CA-8. Place dans l'ordre des contrôles : en premier, avant l'ouverture de la base, donc avant la vérification de la table (CA-7), des mots de passe (CA-4) et de `BCRYPT_COST` (CA-6), cohérente avec US-001 où le contrôle de la variable précède l'ouverture (décision #57) ; une seule erreur est rapportée, celle de `SQLITE_DB_PATH`, et ni la ligne du CA-7 ni un fichier de base ne sont produits. Le `SQLITE_DB_PATH=` vide d'un fichier `.env` est refusé comme toute chaîne vide (décision #52). Le libellé de l'exemple (`User seeding failed: SQLITE_DB_PATH cannot be empty.`) est non normatif (décision #53) : il reprend le préfixe que `seed.ts` affiche déjà pour ses refus. La sortie d'erreur est nommée ici ; les CA-4 et CA-6 ne nomment pas le flux (le code y écrit déjà par `console.error`).

**Conséquences.** Le code n'est pas encore conforme : la chaîne vide vaut encore absente et la base est ouverte avant tout contrôle. Le `fix(seed)` à venir (session séparée, smoke test requis) devra lire la valeur brute (sans `||`) et refuser avant `new Database(…)`, en même temps que le `fix(startup)` du hub (décision #57), qui partage `ProcessEnvironment` ; puis un test du seed par processus enfant (code `1`, sortie d'erreur qui nomme la variable sans la reprendre, aucun fichier créé, une seule erreur avec un mot de passe ou `BCRYPT_COST` fautif aussi, `.env` vide refusé). Rien n'est codé ici, aucune modification sous `src/`. Non décidé, inchangé : `SQLITE_DB_PATH` faite d'espaces seuls, pour le hub comme pour le seed (sondé : le seed sort en code `0` sur une base en mémoire, sans fichier, comme le hub) ; le seed avec une base non ouvrable ou non SQLite, que le CDC d'US-002 ne spécifie pas (sondé : code `1`, pile brute, sans `User seeding failed: …`). Les décisions #55, #56, #57 et #58 ne sont pas modifiées.


## #60 — Une `SQLITE_DB_PATH` faite uniquement d'espaces est refusée comme une valeur vide, par le hub (CA-10) et par le seed (CA-8)

*`docs(specs): refuse a SQLITE_DB_PATH made only of spaces` — US-001/CA-10, US-002/CA-8, ligne `SQLITE_DB_PATH` et phrases sous le tableau des variables de `CONVENTIONS-TECHNIQUES.md`.*

**Contexte.** Les décisions #57 (hub) et #59 (seed) refusent une `SQLITE_DB_PATH` définie mais vide et laissent non décidée la valeur faite d'espaces seuls. Resondé le 2026-11-14, hors dépôt (dossier jetable, `tsx src/index.ts` avec `JWT_SECRET` valide, `tsx src/seed.ts` avec onze mots de passe valides et `BCRYPT_COST=4`, environnement explicite) : (a) `"   "` (trois espaces) et `" "` (un espace) : le hub écoute (`/health` répond `200`), la sortie d'erreur est vide, aucun fichier n'est créé ; le seed sort en code `0`, sorties vides, aucun fichier créé (base en mémoire, aucun compte ne survit au processus) ; (b) une tabulation seule, un mélange d'espaces et de tabulation, un saut de ligne seul : même constat que (a), hub et seed ; (c) ` quiz.db` (espace en tête) et `quiz.db ` (espace en fin) : le hub écoute et le seed sort en code `0`, avec un fichier `quiz.db` créé, sans espace dans son nom ; (d) cause : `better-sqlite3` 13.0.3 applique `trim()` au nom de fichier (`lib/database.js`), donc retire tous les blancs de JavaScript, pas seulement U+0020, et traite un nom devenu vide comme une base en mémoire ; (e) `SQLITE_DB_PATH=` vide, pour mémoire : `quiz.db` créé, le hub écoute, le seed écrit onze comptes (constat des décisions #57 et #59, inchangé).

**Décision.** Sur choix d'Olivier (2026-11-14) : une `SQLITE_DB_PATH` définie mais faite uniquement d'espaces est refusée, comme une valeur vide, par le hub (US-001 CA-10, décision #57) et par le seed (US-002 CA-8, décision #59) : même refus (hub : `npm start` se termine avec le code `1`, message `Server starting failed: <message>` sur la sortie d'erreur qui nomme `SQLITE_DB_PATH` et la règle, rien n'écoute ; seed : code `1`, message sur la sortie d'erreur qui nomme `SQLITE_DB_PATH` et la règle, aucune base ouverte, aucun fichier créé ni modifié, aucun compte créé), même position dans l'ordre des contrôles (hub : après `JWT_*` et `PORT`, avant l'ouverture de la base ; seed : en premier, avant l'ouverture), une seule erreur rapportée (décisions #49, #55, #57 et #59). Le message ne reprend pas la valeur ; la règle devient « le chemin de la base ne peut être ni vide ni fait uniquement d'espaces » et les exemples non normatifs (décision #53) deviennent `Server starting failed: SQLITE_DB_PATH cannot be empty or made only of spaces.` et `User seeding failed: SQLITE_DB_PATH cannot be empty or made only of spaces.` Absente, la variable vaut toujours `quiz.db`. Le CDC fait foi : cette règle l'emporte sur le code. Forme : le CA-10 d'US-001 et le CA-8 d'US-002 sont étendus (critère et phrases), sans nouveau CA ; la numérotation est conservée (pas de CA-6 dans US-001, décision #54).

**Contenu de la règle.** Olivier a dit « espaces seuls » : la règle vise un ou plusieurs espaces U+0020 et rien d'autre. Le choix tient à cette lettre ; l'effet de bord de la bibliothèque (constat (d)) n'est pas pris pour une règle.

**Sondé, non spécifié, non décidé** (à décider par Olivier, comme la décision #46 l'a fait pour `PORT`) : une tabulation seule ; un mélange d'espaces et de tabulation ; un chemin non vide avec des espaces en tête ou en fin (` quiz.db`, qui ouvre `quiz.db`) ; un saut de ligne seul. Aucune règle écrite ; le CDC ne les mentionne que pour dire qu'ils ne sont pas spécifiés ; consignés dans `DEBTS.md`. À challenger : une tabulation seule suit le même chemin de code que des espaces seuls (base en mémoire) mais n'est pas refusée par le CDC ; le refus de l'une et pas de l'autre est une incohérence apparente, assumée tant qu'Olivier n'a pas élargi la règle.

**Conséquences.** Le code n'est pas encore conforme, hub et seed : la valeur faite d'espaces seuls est passée telle quelle à `new Database(…)`, qui ouvre une base en mémoire. Le `fix(startup)` à venir (session séparée, smoke test requis, deux agents), avec le `fix(seed)` (`ProcessEnvironment` est partagé), devra lire la valeur brute et la refuser avant `new Database(…)` avec un contrôle exact sur U+0020 (par exemple `^ +$`) et non un `trim()`, qui refuserait aussi les valeurs non spécifiées ; puis des tests par processus enfant (`src/index.test.ts` pour le hub, un test du seed) : code `1`, message sur la sortie d'erreur qui nomme la variable sans la reprendre, rien n'écoute (hub) ou aucun fichier créé (seed), une seule erreur quand d'autres contrôles échouent aussi ; ces tests ne fixent pas les valeurs non spécifiées. Rien n'est codé ici, aucune modification sous `src/`. Le `.env` n'est pas étendu : seule la chaîne vide d'un `.env` est visée (décisions #52, #57 et #59) ; une `SQLITE_DB_PATH` faite d'espaces écrite dans un `.env` n'a pas été sondé. Les décisions #55 à #59 ne sont pas modifiées.

## #61 — `SQLITE_DB_PATH` : une valeur faite uniquement de blancs est refusée, quels que soient les blancs ; les blancs qui bordent un chemin sont ignorés

*`docs(specs): ignore the whitespace around SQLITE_DB_PATH and refuse a blank one` — US-001/CA-10, US-002/CA-8, ligne `SQLITE_DB_PATH` et phrases sous le tableau des variables de `CONVENTIONS-TECHNIQUES.md`. Précise la décision #60 ; les décisions #57, #59 et #60 ne sont pas modifiées.*

**Contexte.** La décision #60 refuse une `SQLITE_DB_PATH` faite d'espaces U+0020 seuls et laisse « sondés, non spécifiés, non décidés » la tabulation seule, le mélange, le saut de ligne seul et le chemin non vide bordé de blancs. Olivier (2026-11-14) veut que le refus vise les blancs en général, et que le chemin bordé de blancs soit spécifié. Sondé le 2026-11-14, hors dépôt (dossier jetable, `tsx src/index.ts` avec `JWT_SECRET` valide et `PORT` libre, `tsx src/seed.ts` avec onze mots de passe valides et `BCRYPT_COST=4`, environnement explicite, rien de committé), hub et seed, même constat pour les deux : (a) valeur faite d'un seul caractère parmi U+0020, U+0009, U+000A, U+000B, U+000C, U+000D, U+00A0, U+1680, U+2003 (échantillon de U+2000 à U+200A), U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF, ou d'un mélange (espace, tabulation, LF, CR ; NBSP, U+3000, BOM) : le hub écoute (`/health` répond `200`), le seed sort en code `0`, sorties vides, aucun fichier créé (base en mémoire) ; (b) U+200B seul, U+0085 seul, U+180E seul, U+200B suivi d'une espace : le hub écoute et le seed sort en code `0`, avec un fichier créé dont le nom est ce caractère (sans l'espace finale pour U+200B suivi d'une espace) ; ce ne sont pas des blancs ; (c) chemin non vide bordé de blancs (` quiz.db`, `quiz.db `, tabulation + LF avant et CR + LF après ; NBSP et U+3000 des deux côtés ; BOM en tête) : `quiz.db` créé, sans les blancs dans son nom ; un U+200B en tête n'est pas retiré (le fichier porte U+200B dans son nom) ; un blanc à l'intérieur est conservé (`qu iz.db` crée un fichier de ce nom) ; (d) cause lue dans `node_modules/better-sqlite3/lib/database.js` (13.0.3, ligne 29) : le nom de fichier est passé à `trim()` ; un nom devenu vide, ou `:memory:`, est une base anonyme. Les caractères que `trim()` retire sont, vérifié sous Node 22 sur tous les points de code, exactement les 25 de la liste ci-dessous ; la bibliothèque a été sondée (appel direct de `new Database`, puis hub et seed pour les caractères cités) de U+0000 à U+3100 par plages, plus U+FEFF ; ailleurs, le traitement est déduit de la source et de `trim()`, non sondé ; (e) `.env` (seed, dossier jetable) : `SQLITE_DB_PATH=   ` non quotée est lue vide par le lecteur de `.env` (`quiz.db` créé, comme une valeur vide), `SQLITE_DB_PATH="   "` quotée est lue avec ses espaces (base en mémoire), `SQLITE_DB_PATH=  quiz.db  ` et `" quiz.db "` donnent `quiz.db` ; (f) `SQLITE_DB_PATH=:memory:` (et ` :memory: `) : base en mémoire, hub et seed (constat de la bibliothèque, non spécifié) ; (g) à titre de comparaison, `PORT` bordé d'un blanc est refusé (CA-7, décision #46), alors que le chemin bordé est ici ignoré : asymétrie assumée, à challenger.

**Décision.**
1. **Sur choix d'Olivier (2026-11-14)** : le refus de `SQLITE_DB_PATH` ne vise plus les seuls espaces U+0020 ; il vise toute valeur définie faite uniquement de blancs, quels qu'ils soient (espace, tabulation, saut de ligne, mélanges, etc.), comme la chaîne vide : mêmes refus, message, code `1` (hub : rien n'écoute ; seed : aucune base ouverte, aucun fichier créé ni modifié, aucun compte créé), place dans l'ordre des contrôles et unicité de l'erreur (décisions #49, #55, #57, #59 et #60). Le message dit « ni vide ni fait uniquement de blancs » ; les exemples non normatifs (décision #53) deviennent `Server starting failed: SQLITE_DB_PATH cannot be empty or made only of whitespace.` et `User seeding failed: SQLITE_DB_PATH cannot be empty or made only of whitespace.`
2. **Constat reporté, à challenger (règle de lecture des blancs de bordure ; Olivier a demandé que le cas soit spécifié sans en dicter le contenu, la règle écrite reprend le comportement actuel sondé)** : la valeur de `SQLITE_DB_PATH` est lue sans les blancs qui l'entourent (début et fin) ; les blancs intérieurs sont conservés ; si le résultat est vide, le démarrage (hub) ou l'exécution (seed) est refusé comme pour une valeur vide ; sinon c'est le chemin nettoyé qui est utilisé (` quiz.db` ouvre `quiz.db`). Les deux points forment une seule règle : la lecture nettoie, puis le vide est refusé ; la liste des blancs est la même pour les deux.
3. **Liste normative des blancs** (liste fermée, 25 caractères, sans mécanisme dans le CDC) : U+0020 espace, U+0009 tabulation, U+000A saut de ligne, U+000B tabulation verticale, U+000C saut de page, U+000D retour chariot, U+00A0 espace insécable, U+1680, U+2000 à U+200A (onze espaces typographiques), U+2028, U+2029, U+202F, U+205F, U+3000 espace pleine chasse, U+FEFF BOM. Les caractères sondés qui ne sont pas retirés (U+200B espace de largeur nulle, U+0085, U+180E) ne sont pas des blancs pour la règle : seuls, ils forment un chemin valide d'un caractère, non refusé (le fichier créé a un nom invisible ; conséquence assumée de la règle, à challenger).
4. Forme : le CA-10 d'US-001 et le CA-8 d'US-002 sont réécrits, sans nouveau CA (même refus, même place) ; la numérotation est conservée (pas de CA-6 dans US-001, décision #54). La règle de lecture et la liste sont écrites dans les deux CA, identiques ; elles portent sur la valeur reçue par le processus, de l'environnement réel ou d'un `.env`. Absente, la variable vaut toujours `quiz.db`. Le CDC fait foi : cette règle l'emporte sur le code.

**Conséquences.**
- Le code n'est pas conforme, hub et seed. Hub : la valeur faite de blancs seuls ouvre une base en mémoire et le hub écoute (la vide vaut `quiz.db`, `|| "quiz.db"` dans `ProcessEnvironment`). Seed : code `0` sur une base en mémoire (vide : onze comptes dans `quiz.db`). Le chemin bordé est déjà ignoré par accident (le `trim()` de la bibliothèque), sans contrôle explicite.
- Le `fix(startup)` à venir (session séparée, smoke test requis, deux agents), avec le `fix(seed)` (`ProcessEnvironment` est partagé), devra lire la valeur brute (sans `||`), retirer les blancs de bordure selon la liste ci-dessus (pas selon la valeur de la bibliothèque : le contrôle ne doit pas dépendre de la version de `better-sqlite3`), refuser si le résultat est vide, avant `new Database(…)`, puis passer le chemin nettoyé à la base. Le choix du mécanisme (par exemple une expression régulière sur ces 25 caractères) revient au fix, pas au CDC.
- Tests à prévoir, par processus enfant (`src/index.test.ts` pour le hub, un test du seed) : pour chaque blanc de la liste, seul puis répété, refus code `1`, message sur la sortie d'erreur qui nomme `SQLITE_DB_PATH` sans reprendre la valeur, rien n'écoute (hub) ou aucun fichier créé (seed), une seule erreur avec d'autres contrôles fautifs ; mélanges ; U+200B, U+0085 et U+180E seuls : non refusés ; chemin bordé de blancs (tabulation, LF, CR, NBSP, U+3000, BOM) : le fichier nettoyé est créé, le hub écoute, le seed écrit ses onze comptes ; blanc intérieur conservé ; couche `ProcessEnvironment` testée aussi (la chaîne vide, absente de `process-environment.test.ts`, doit l'être).
- Restent non spécifiés, consignés « sondé, non spécifié » dans `DEBTS.md` : `SQLITE_DB_PATH=:memory:` (base en mémoire) ; l'écriture des blancs dans un `.env` (guillemets) ; les permissions (non sondées, session en root) ; les caractères au-delà de U+3100 autres que U+FEFF (déduits de la source, non sondés). Le sujet « seed sur base non ouvrable ou non SQLite » reste intact (session séparée).
- Rien n'est codé ici, aucune modification sous `src/`. Les décisions #55 à #60 ne sont pas modifiées.

## #62 — Un seed dont la base de données ne peut pas être ouverte refuse de s'exécuter (nouveau CA-9 d'US-002)

*`docs(specs): refuse to seed when the database cannot be opened` — US-002/CA-9 (nouveau), renvoi d'ordre dans le CA-8, workflow, structure des fichiers et Périmètre d'US-002, renvoi depuis US-001/CA-9, phrase sous le tableau des variables de `CONVENTIONS-TECHNIQUES.md`. Complète les décisions #55, #56 et #59 pour le seed ; elles ne sont pas modifiées.*

**Contexte.** Le hub refuse de démarrer quand sa base ne peut pas être ouverte ou n'est pas une base SQLite (US-001 CA-9, décisions #55 et #56). La décision #59 a laissé le seed hors de ce refus : « le seed avec une base non ouvrable ou non SQLite, que le CDC d'US-002 ne spécifie pas ». Resondé le 2026-11-14, hors dépôt (dossier jetable, `seed.ts` lancé par `tsx`, onze mots de passe valides, `BCRYPT_COST=4`, environnement explicite, rien de committé) : (a) dossier inexistant : code `1`, sortie standard vide, pile brute `TypeError: Cannot open database because the directory does not exist`, levée par `new Database(…)` en tête de `seed.ts`, hors de toute capture ; rien n'est créé ; (b) chemin qui désigne un dossier : code `1`, pile brute `SqliteError: unable to open database file`, rien n'est créé ni modifié ; (c) fichier texte : code `1`, pile brute `SqliteError: file is not a database`, levée à la première instruction adressée à la base (`createTableIfNotExists`, dans le constructeur de `SqliteUserRepository`), donc après l'ouverture du fichier et avant la lecture de la table ; le fichier reste intact, aucun compte ; (d) les refus du seed qui ont un libellé (CA-4 : `User seeding failed: Invalid password for account admin` ; CA-6 : `User seeding failed: BCRYPT_COST must be an integer between 4 and 31.`) passent par la capture de la promesse de `seed()` : préfixe `User seeding failed: `, message sur la sortie d'erreur, code `1` ; la pile brute n'y passe pas, parce que l'erreur est levée de façon synchrone avant l'appel à `seed()` ; (e) ordre réel des contrôles, sondé : ouverture de la base (et première instruction), puis table non vide (CA-7), puis mots de passe (CA-4), puis `BCRYPT_COST` (CA-6) ; un dossier inexistant avec un mot de passe trop court et `BCRYPT_COST=abc`, ou un fichier texte avec les mêmes fautes, ne rapporte que l'erreur de la base (pile brute, code `1`) ; une base valide absente avec un mot de passe trop court crée le fichier (16 384 octets), rapporte le mot de passe et laisse zéro compte ; (f) fichier absent dans un dossier existant : fichier créé (16 384 octets), onze comptes écrits, code `0`, sorties vides ; un second lancement affiche la ligne du CA-7, code `0` ; (g) fichier existant de zéro octet : traité comme une base neuve (16 384 octets), onze comptes écrits, code `0`, sorties vides.

**Décision.**
1. **Sur choix d'Olivier (2026-11-14)** : quand la base de données ne peut pas être ouverte, ou que le fichier désigné n'est pas une base SQLite (dossier inexistant, chemin qui désigne un dossier, fichier qui n'est pas une base SQLite, avec une erreur qui peut survenir après l'ouverture, à la première instruction adressée à la base), le seed refuse de s'exécuter, comme le hub (US-001 CA-9, décisions #55 et #56) : code de sortie `1`, message sur la sortie d'erreur avec le préfixe du seed, `User seeding failed: <cause>`, la cause étant celle que donne le système, aucun compte créé. Les exemples (`Cannot open database because the directory does not exist`, `unable to open database file`, `file is not a database`, relevés en sondant) sont non normatifs (décision #53). Le CDC fait foi : cette règle l'emporte sur le code.
2. **Constat reporté, à challenger (ordre des contrôles ; Olivier a demandé que l'ordre réel soit spécifié)** : le contrôle d'ouverture vient après celui de `SQLITE_DB_PATH` (CA-8, décision #59, qui reste le premier et refuse avant toute ouverture) et avant la vérification de la table (CA-7), des mots de passe (CA-4) et de `BCRYPT_COST` (CA-6) ; une seule erreur est rapportée ; la ligne du CA-7 n'est pas affichée quand la base ne s'ouvre pas. C'est l'ordre sondé (constat (e)), complété du CA-8 de la décision #59.
3. Forme : nouveau CA-9 d'US-002, dans le style du CA-8 et dans la section « Chemin de la base de données », plutôt qu'une extension du CA-8 : le critère est différent (l'état de la base, non la valeur de la variable) et le hub a fait le même choix (nouveau CA-9, décision #55). Le CA-8 gagne seulement le renvoi « avant l'ouverture de la base (CA-9) ». Le workflow (étape 1), la structure des fichiers (« CA-1 à CA-9 ») et le Périmètre d'US-002 sont mis à jour ; le CA-9 d'US-001 et la phrase sous le tableau des variables de `CONVENTIONS-TECHNIQUES.md` renvoient au CA-9 d'US-002. La numérotation est conservée.

**Sondé, non spécifié, non décidé** (pour le hub, ils sont spécifiés par les décisions #56 et #58 ; la symétrie avec le seed n'a pas été décidée) : un fichier absent dans un dossier existant (constat (f) : créé, onze comptes, code `0`) et un fichier existant de zéro octet (constat (g) : base neuve, onze comptes, code `0`). Le CA-9 le dit explicitement et ne fixe rien ; consignés dans `DEBTS.md`. Le sujet `SQLITE_DB_PATH=:memory:` n'est pas traité ici (session séparée à suivre).

**Conséquences.**
- Le code n'est pas conforme : le code de sortie est déjà `1`, mais l'erreur sort en pile brute, sans le préfixe `User seeding failed: `, parce que `new Database(…)` et la construction de `SqliteUserRepository` s'exécutent au niveau du module de `seed.ts`, hors de la capture de la promesse de `seed()`. Le `fix(seed)` à venir (session séparée, smoke test requis ; il est à regrouper avec le `fix(startup)` du hub, `ProcessEnvironment` étant partagé avec les décisions #57, #59, #60 et #61) devra intercepter l'erreur d'ouverture de la base ET celle levée à la première instruction adressée à la base, y compris dans les constructeurs de repositories (`SqliteUserRepository` crée sa table à l'instanciation), et les rapporter par le même chemin que les autres refus : préfixe, sortie d'erreur, code `1`. Il doit aussi garder le CA-8 avant l'ouverture. Le choix du mécanisme (par exemple faire entrer l'ouverture dans la capture) revient au fix, pas au CDC.
- Tests à prévoir, par processus enfant (un test du seed, qui n'existe pas encore) : dossier inexistant, chemin qui désigne un dossier, fichier texte, 200 octets aléatoires : code `1`, sortie d'erreur qui commence par `User seeding failed: ` suivi d'une cause non vide, pas de pile, sortie standard vide, aucun compte ; une seule erreur quand un mot de passe est trop court et que `BCRYPT_COST` est invalide aussi ; le fichier texte reste intact ; la place du CA-8 avant l'ouverture reste couverte par les tests du CA-8 (décision #59). Ces tests ne fixent pas le fichier absent ni le fichier de zéro octet.
- Rien n'est codé ici, aucune modification sous `src/`. Les décisions #55, #56, #57, #58, #59, #60 et #61 ne sont pas modifiées.

## #63 — `SQLITE_DB_PATH=:memory:` n'est pas refusée : le hub démarre et le seed réussit, sur une base en mémoire

*`docs(specs): settle the :memory: database path` — US-001/CA-10, renvoi dans le CA-9, tableau des spécifications propres et Périmètre d'US-001 ; US-002/CA-8, workflow et Périmètre d'US-002 ; phrase sous le tableau des variables de `CONVENTIONS-TECHNIQUES.md`. Tranche le point « `:memory:` non spécifié » laissé par la décision #61 ; les décisions #55 à #62 ne sont pas modifiées.*

**Contexte.** La décision #61 a sondé `SQLITE_DB_PATH=:memory:` (constat (f)) et l'a laissé « non spécifié » : `better-sqlite3` traite `:memory:` comme une base anonyme. Resondé le 2026-11-14, hors dépôt (dossier jetable, supprimé ensuite, rien de committé ; Node 22 local alors que `engines` demande 26 ; environnement explicite) : (a) hub, `tsx src/index.ts` avec `JWT_SECRET` de 32 caractères, `PORT` libre, `SQLITE_DB_PATH=:memory:` : il écoute (`GET /health` répond `200`), affiche les deux lignes de démarrage (CA-2 et CA-3) sur la sortie standard, la sortie d'erreur est vide, aucun fichier n'est créé ; (b) seed, `tsx src/seed.ts` avec onze mots de passe valides et `BCRYPT_COST=4` : code de sortie `0`, sorties vides, aucun fichier créé, onze comptes écrits dans une base qui disparaît avec le processus ; (c) ` :memory: ` (espaces autour) pour le hub et le seed, et une tabulation + retour chariot + saut de ligne autour de `:memory:` pour le seed et le hub : même résultat que (a) et (b), ce qui est la règle de lecture de la décision #61 (blancs de bordure retirés, liste de 25 caractères) appliquée avant.

**Décision.**
1. **Sur choix d'Olivier (2026-11-14)** : `:memory:` est une valeur valide, non vide, qui n'est pas faite de blancs : elle n'est donc refusée ni par le CA-10 d'US-001 (hub) ni par le CA-8 d'US-002 (seed). Le CDC le dit, sous forme de constat reporté et non de refus.
2. **Hub (US-001 CA-10)** : il démarre normalement et écoute ; la base est en mémoire, rien n'est persisté, les données disparaissent à l'arrêt du processus ; aucun fichier n'est créé. Le CA-9 gagne un renvoi : `:memory:` n'ouvre aucun fichier, ce n'est pas une base qui ne peut pas être ouverte.
3. **Seed (US-002 CA-8)** : il réussit (code de sortie `0`, sorties vides, aucun fichier créé) ; les comptes sont écrits dans une base en mémoire et ne survivent pas au processus. Olivier a choisi de le dire sans le refuser : l'effet (un seed qui ne persiste rien) est écrit tel quel.
4. **Lecture** : la règle de lecture de la décision #61 s'applique avant : ` :memory: ` désigne `:memory:`. Constat sondé (c), dit dans le CDC seulement parce qu'il a été constaté. Aucune règle de #57 à #62 n'est modifiée.
5. **Non spécifiés, inchangés** : le fichier absent et le fichier de zéro octet côté seed (symétrie avec le hub, #56 et #58, non décidée) ; l'écriture de blancs dans un `.env` (le `.env` n'a pas été sondé pour `:memory:`) ; les permissions ; les caractères au-delà de U+3100 autres que U+FEFF.
6. Forme : une phrase de plus dans le CA-10 d'US-001 et dans le CA-8 d'US-002 (même critère : la valeur de la variable), sans nouveau CA ; numérotation conservée (pas de CA-6 dans US-001, décision #54). Les libellés des lignes de démarrage restent non normatifs (décision #53).

**Conséquences.**
- Le code est déjà conforme : aucun fix, rien n'est codé, aucune modification sous `src/`. Le comportement du hub et du seed est inchangé.
- Tests à prévoir, par processus enfant : `src/index.test.ts` (`test(startup)`) : le hub écoute avec `SQLITE_DB_PATH=:memory:` et aucun fichier n'est créé dans le dossier de travail ; un test du seed (qui n'existe pas encore) : code `0`, sorties vides, aucun fichier créé. Ces tests ne fixent ni les lignes de démarrage de Fastify (décision #50) ni les cas non spécifiés du point 5.
- Consigné dans `DEBTS.md` : `:memory:` spécifié (#63), code conforme, non testé ; retiré des « non spécifiés, non décidés ».
- À challenger : un seed qui réussit sans rien persister est silencieux (le seed n'affiche rien quand il réussit, voir `DEBTS.md`) ; un `SQLITE_DB_PATH=:memory:` laissé dans un `.env` par erreur donnerait un hub dont les données disparaissent au redémarrage, sans avertissement ; accepté tant qu'Olivier n'a pas décidé autrement.

## #64 — Un seed dont le fichier de base est absent ou de zéro octet s'exécute normalement : constat reporté, comme le hub

*`docs(specs): settle seeding on a missing or empty database file` — US-002/CA-9, workflow et Périmètre d'US-002, renvoi depuis US-001/CA-9, ligne `SQLITE_DB_PATH` du tableau des variables de `CONVENTIONS-TECHNIQUES.md`. Tranche le point « symétrie avec le hub non décidée » laissé par les décisions #62 et #63 ; les décisions #55 à #63 ne sont pas modifiées.*

**Contexte.** Pour le hub, un fichier de base absent dans un dossier existant (décision #56) et un fichier existant de zéro octet (décision #58) sont spécifiés : ce ne sont pas des erreurs. Pour le seed, le CA-9 d'US-002 (décision #62) les disait « non spécifiés » et la symétrie n'était pas décidée. Sondés le 2026-11-14, hors dépôt (dossier jetable, supprimé ensuite, rien de committé ; Node 22 local alors que `engines` demande 26 ; `tsx src/seed.ts`, onze `SEED_PASSWORD_*` valides, `BCRYPT_COST=4`, environnement explicite, répertoire courant vide) : (a) fichier absent dans un dossier qui existe : le fichier est créé au chemin `SQLITE_DB_PATH` (16 384 octets), onze comptes écrits (lus ensuite dans `T_USER_USR`), code de sortie `0`, sortie standard et sortie d'erreur vides ; un second lancement affiche la ligne du CA-7 (`Seed ignoré — la table T_USER_USR contient déjà des comptes.`), code `0` ; (b) fichier existant de zéro octet : 0 octet avant, 16 384 octets après, onze comptes écrits, code `0`, sorties vides ; un second lancement affiche la ligne du CA-7, code `0` ; (c) cause : comme pour le hub (décision #58), SQLite traite un fichier de zéro octet comme une base vide, ce qui le distingue d'un fichier non vide qui n'est pas une base SQLite (décision #62, constat (c)) ; l'ouverture d'un fichier absent le crée. Les deux cas passent donc par l'ordre sondé des contrôles (décision #62) : le contrôle de `SQLITE_DB_PATH` (CA-8), l'ouverture sans erreur (CA-9), puis la table, vide dans une base neuve, donc le CA-7 ne s'applique pas, puis les mots de passe (CA-4) et `BCRYPT_COST` (CA-6).

**Décision.**
1. **Sur choix d'Olivier (2026-11-14)** : constat reporté, comme pour le hub (décisions #56 et #58). Olivier a demandé que les deux cas soient spécifiés pour le seed comme pour le hub, sans en dicter le contenu ; le CDC reporte le comportement sondé comme règle, sans en faire un refus.
2. **Fichier absent dans un dossier qui existe** : ce n'est pas une erreur. Le fichier est créé automatiquement au chemin `SQLITE_DB_PATH` et le seed se déroule normalement : onze comptes créés (CA-1), code de sortie `0`, sorties vides ; un second lancement affiche la ligne du CA-7, code de sortie `0`.
3. **Fichier existant de zéro octet** : ce n'est pas une erreur non plus. Il est traité comme une base neuve et le seed se déroule normalement : onze comptes créés, code de sortie `0`, sorties vides. Il ne relève pas du refus « fichier qui n'est pas une base SQLite » du CA-9 (décision #62), pas plus que pour le hub (décisions #56 et #58).
4. Forme : la phrase « Non spécifiés pour le seed » du CA-9 d'US-002 est remplacée par deux constats, à la suite du refus (même nature que dans le CA-9 d'US-001 : des fichiers qui ne sont pas des erreurs), sans nouveau CA ; l'ordre des contrôles de la décision #62 est inchangé, et le CA-9 garde son numéro. Le workflow (étape 1) et le Périmètre d'US-002 sont mis à jour ; la phrase correspondante du CA-9 d'US-001 renvoie au CA-9 d'US-002 ; la ligne `SQLITE_DB_PATH` du tableau des variables de `CONVENTIONS-TECHNIQUES.md` dit que le fichier absent est créé « au démarrage du hub et à l'exécution du seed » et que le fichier de zéro octet est traité comme une base neuve par les deux. La table `T_USER_USR` n'est pas nommée dans la règle : la section « Dépendance avec US-003 » d'US-002 (« le seed ne crée pas la table ») est antérieure et n'est pas touchée.
5. **Non touchés, inchangés** : `SQLITE_DB_PATH=:memory:` (décision #63) ; l'écriture de blancs dans un `.env` ; les permissions (non sondées, session en root) ; les caractères au-delà de U+3100 autres que U+FEFF. Sondé dans la décision #59 et toujours non spécifié : un refus de mot de passe (CA-4) ou de `BCRYPT_COST` (CA-6) sur un fichier absent laisse le fichier créé, table vide, zéro compte ; le CDC ne le dit pas.

**Conséquences.**
- Le code est déjà conforme : aucun fix, rien n'est codé, aucune modification sous `src/`. Le comportement du seed est inchangé.
- Tests à prévoir, par processus enfant (un test du seed, qui n'existe pas encore) : fichier absent dans un dossier existant : fichier créé, onze comptes, code `0`, sorties vides, second lancement avec la ligne du CA-7 et code `0` ; fichier de zéro octet : même constat. Ces tests ne fixent pas les cas du point 5.
- Consigné dans `DEBTS.md` : la clause « sondé, non spécifié, non décidé, côté seed » est retirée ; les deux cas sont spécifiés (#64), code conforme, non testé.
- À challenger : un seed lancé avec un chemin mal tapé dans un dossier existant crée sans avertissement une nouvelle base et y écrit onze comptes, au lieu d'échouer ; un fichier vide laissé par une erreur de manipulation est accepté de la même façon (même réserve que pour le hub, décisions #56 et #58). Le seed est silencieux quand il réussit (voir `DEBTS.md`), donc rien n'indique que le fichier a été créé. Accepté tant qu'Olivier n'a pas décidé autrement.

## #65 — Un refus du seed (CA-4, CA-6) ou un échec d'écoute du hub (CA-8) laisse en place le fichier de base que l'ouverture a créé : constat reporté

*`docs(specs): settle the database file left behind by a refused seed or a failed listen` — US-001/CA-8, US-002/CA-4, CA-6 et CA-9. Tranche le point « le CDC ne dit rien de ce fichier orphelin » laissé par les décisions #59 et #62 ; les décisions #55 à #64 ne sont pas modifiées.*

**Contexte.** L'ouverture de la base précède les contrôles des mots de passe (US-002 CA-4) et de `BCRYPT_COST` (CA-6) pour le seed (décision #62), et la mise en écoute pour le hub (US-001 CA-9 avant CA-8). Un refus qui suit l'ouverture laisse donc ce que l'ouverture a fait. Sondé le 2026-11-17, hors dépôt (dossier jetable supprimé ensuite, rien de committé ; Node 22 local alors que `engines` demande 26 ; `tsx`, environnement explicite, `BCRYPT_COST=4` sauf mention) : (a) seed, fichier absent, `BCRYPT_COST=abc`, ou mot de passe d'`admin` trop court, ou `SEED_PASSWORD_BUZZER_03` vide : code `1`, `User seeding failed: …`, fichier créé de 16 384 octets, table `T_USER_USR` présente, zéro compte ; (b) seed, fichier de zéro octet, mot de passe trop court : même résultat (16 384 octets, table, zéro compte) ; (c) hub, fichier absent, port occupé : code `1`, `Server starting failed: listen EADDRINUSE: …`, fichier créé de 36 864 octets avec `T_USER_USR`, `T_THEME_THM` et `T_QUESTION_QST`, vides ; (d) hub, fichier de zéro octet, port occupé : même résultat, trois tables vides ; (e) hub, base existante avec onze comptes, port occupé : code `1`, onze comptes conservés. Les refus du CA-9 d'US-001 et d'US-002 (base inutilisable) et ceux des variables (`JWT_*`, `PORT`, `SQLITE_DB_PATH`) précèdent l'ouverture ou n'en laissent rien.

**Décision.**
1. **Sur choix d'Olivier (2026-11-17, option 1)** : constat reporté. Le fichier créé par l'ouverture n'est pas supprimé quand un refus ultérieur survient. Une base neuve et vide est valide (décisions #56 et #58) ; le lancement suivant la réutilise.
2. **Seed** (US-002 CA-9, renvois dans CA-4 et CA-6) : fichier absent : créé, table `T_USER_USR` vide, zéro compte ; fichier de zéro octet : reçoit la table, zéro compte ; base existante : non touchée. Le lancement suivant trouve la table vide et applique le CA-1.
3. **Hub** (US-001 CA-8) : même règle quand l'écoute échoue : le fichier créé ou rempli par l'ouverture reste, avec les tables du hub, vides ; une base existante garde ses données.
4. **Non retenu** : supprimer un fichier créé par un lancement refusé. Cela demanderait de savoir si le fichier préexistait, et le risque d'effacer un fichier qui existait déjà dépasse l'hygiène gagnée. À rouvrir seulement sur décision d'Olivier (un `fix` avec smoke test).
5. **Non touchés, inchangés** : la ligne `SQLITE_DB_PATH` du tableau des variables de `CONVENTIONS-TECHNIQUES.md` (à compléter par une session suivante), `:memory:` (aucun fichier), les permissions, les blancs d'un `.env`, les caractères au-delà de U+3100.

**Conséquences.**
- Le code est déjà conforme : aucun fix, rien n'est codé, aucune modification sous `src/`.
- Tests à prévoir, par processus enfant : seed (fichier absent, puis zéro octet) avec un mot de passe invalide et avec `BCRYPT_COST` invalide : code `1`, fichier présent, table vide, zéro compte, base existante non touchée ; hub (fichier absent, zéro octet, base existante avec comptes) avec un port occupé : code `1`, fichier présent, tables vides ou comptes conservés ; lancement suivant après correction.
- Consigné dans `DEBTS.md` : le point 4 de « `SQLITE_DB_PATH` : points sondés, non spécifiés, non décidés » devient « spécifié, non testé ».
- À challenger : une base vide laissée par une erreur de mot de passe est acceptée sans avertissement ; un hub dont l'écoute échoue laisse un fichier de 36 864 octets qu'un chemin mal tapé aurait créé à tort.

## #66 — La ligne du seed sur une table non vide sort sur la sortie standard, avec le code `0` ; seul son sens est normatif : constat reporté

*`docs(specs): settle the output the seed writes its skipped-seed line on` — US-002/CA-7 et workflow (étape 2). Tranche le point « le CDC ne dit pas sur quelle sortie la ligne s'écrit, ni si son libellé est normatif » laissé par la décision #42 ; les décisions #1 à #65 ne sont pas modifiées.*

**Contexte.** La décision #42 fait dire au seed, quand `T_USER_USR` contient déjà des comptes, qu'il n'a rien créé, avec le code `0` (US-002 CA-7). Le CA-7 ne nomme pas la sortie et ne dit pas si l'exemple de libellé est normatif ; US-001 le dit pour ses messages (décisions #50 et #53). Sondé le 2026-11-18, hors dépôt (dossier jetable supprimé ensuite, rien de committé ; Node 22 local alors que `engines` demande 26 ; `tsx src/seed.ts`, onze `SEED_PASSWORD_*` valides, `BCRYPT_COST=4`, `JWT_SECRET` de 32 caractères, stdout, stderr et code capturés séparément) : (a) premier lancement : code `0`, sortie standard et sortie d'erreur vides, onze comptes ; (b) second lancement : code `0`, sortie standard `Seed ignoré — la table T_USER_USR contient déjà des comptes.` (une seule ligne), sortie d'erreur vide, fichier de base inchangé (sha256 identique avant et après) ; (c) second lancement avec `SEED_PASSWORD_ADMIN` trop court, `SEED_PASSWORD_BUZZER_03` vide ou absente, `BCRYPT_COST=abc`, ou un mot de passe trop court avec `BCRYPT_COST=abc` : même résultat qu'en (b), code `0` (ordre déjà spécifié : CA-9, CA-7, CA-4, CA-6).

**Décision.**
1. **Sur choix d'Olivier (2026-11-18)** : la ligne du CA-7 sort sur la **sortie standard** ; la sortie d'erreur reste vide dans ce cas ; code de sortie `0`.
2. **Normatif** : la ligne dit qu'aucun compte n'a été créé parce que la table n'est pas vide, et tient sur une seule ligne. L'exemple `Seed ignoré — la table T_USER_USR contient déjà des comptes.` est **non normatif**, comme ceux d'US-001 (décision #53). Seul le sens est déclaré normatif ; le CDC ne déclare normatifs ni la langue, ni la ponctuation, ni le nom de la table.
3. Le seed ne modifie rien dans ce cas (déjà écrit au CA-3) : rappelé au CA-7, pas réécrit.
4. Forme : le CA-7 et l'étape 2 du workflow d'US-002 sont précisés, sans nouveau CA ; le CA-7 garde son numéro.

**Conséquences.**
- Le code est déjà conforme : aucun fix, rien n'est codé, aucune modification sous `src/`. Le comportement du seed est inchangé.
- Test à prévoir, par processus enfant (`src/seed.test.ts`) : second lancement : code `0`, ligne sur la sortie standard, sortie d'erreur vide, base inchangée ; mêmes constats avec un mot de passe fautif ou absent et avec `BCRYPT_COST` invalide. Un tel test fixerait le sens (aucun compte créé, table non vide), pas le libellé exact.
- Consigné dans `DEBTS.md` : le second lancement du seed reste non testé sur processus ; sa sortie est désormais spécifiée.
- À challenger : le nom de la table `T_USER_USR` n'est pas déclaré normatif dans la ligne (le code l'écrit, le CDC ne l'exige pas) ; faut-il l'exiger, comme US-001 exige l'adresse et le port ? Tant qu'Olivier n'a pas décidé, ne compter que sur le sens de la ligne et sur le code `0`.

## #67 — Le seuil de couverture est global au projet, appliqué par la CI ; ce n'est plus un critère d'acceptance d'US

*`docs(specs): describe the real runtime and test tooling in the technical conventions` — `CONVENTIONS-TECHNIQUES.md` (stack, couverture, organisation des tests, ligne `SQLITE_DB_PATH`). Prolonge la décision #54 ; les décisions #1 à #66 ne sont pas modifiées.*

**Contexte.** Les conventions disaient « couverture ≥ 90 % pour chaque US, non négociable », mesurée par Jest, alors que la décision #54 avait retiré le CA de couverture d'US-001. Le seuil réel est global : `vitest.config.ts` fixe 90 sur les quatre métriques et la CI lance `npm run test:coverage`. Le document décrivait aussi un autre outillage (Jest, `@swc/jest`, `supertest`, Node 24, type stripping, ES Modules, `__tests__/`) que le réel (Vitest, `inject` de Fastify, Node 26, `tsx` en CommonJS, tests à côté du code).

**Décision.**
1. **Sur choix d'Olivier (2026-11-18)** : le seuil de couverture est **global au projet**, ≥ 90 % sur les quatre métriques, mesuré par Vitest (`npm run test:coverage`) et appliqué par la CI via `vitest.config.ts`. Ce n'est plus un critère d'acceptance de chaque US.
2. La règle « un CA = au moins un test, nom du test référençant le CA » est inchangée : c'est la méthode.
3. Les conventions décrivent l'outillage réel (renvoi à `package.json` et `.nvmrc` pour les versions).

**Conséquences.**
- Le code était déjà conforme : aucune modification sous `src/` ni de configuration.
- L'encadré « Exigence de couverture » et le CA de couverture restent dans les US existantes qui les portent, jusqu'à leur alignement (une session `docs(specs)` par lot) ; les conventions le disent sans prescrire de recopier l'encadré dans les nouvelles US.
- À challenger : tant que les encadrés subsistent, 21 US disent « Couverture globale ≥ 90 % » sans dire « du projet » ; le lien d'ancre `#-exigence-de-couverture-des-tests` reste valide.

## #68 — Le hub n'a pas de script `dev` : `npm start` est son seul script de lancement

*`docs(specs): drop the dev script from the startup scripts` — US-001 (bloc « Scripts npm »). Annule la décision du 2026-11-15 d'ajouter un script `dev` au code ; les décisions #1 à #67 ne sont pas modifiées.*

**Contexte.** `DEBTS.md` portait la dette « Script `dev` absent » : le 2026-11-15, il avait été décidé d'ajouter un script `dev` au code, et le bloc « Scripts npm » d'US-001 ne devait le lister qu'une fois ajouté. Ni le CDC ni le code n'ont jamais eu de script `dev`. Or `start` lance déjà `tsx src/index.ts`, sans étape de build ; `dev` ne ferait que `tsx watch src/index.ts`, c'est-à-dire relancer le hub à chaque sauvegarde. Ce rechargement sert à qui écrit lui-même le code et relance le hub en continu ; ici le code est écrit par Claude.

**Décision.**
1. **Sur choix d'Olivier (2026-11-18)** : pas de script `dev`, ni maintenant ni plus tard. La décision du 2026-11-15 est annulée.
2. `npm start` est le seul script de lancement du hub ; `npm run seed` est celui du seed.
3. Le bloc « Scripts npm » d'US-001 est inchangé ; une phrase le dit sous le bloc.

**Conséquences.**
- Aucune modification de code : rien sous `src/`, `package.json` et les configurations inchangés, comportement observable inchangé.
- La dette « Script `dev` absent » est soldée et supprimée de `DEBTS.md`.
- Si un besoin de rechargement à chaud apparaît, une nouvelle décision le rouvrira.

## #69 — Un fichier de base existant en lecture seule, qui contient déjà les tables du hub, n'est pas une erreur : le hub démarre et écoute ; ses écritures échouent ensuite, sans avertissement au démarrage : constat reporté

*`docs(specs): settle the start on a read-only database file` — US-001/CA-9 (liste « Cas qui ne sont pas des erreurs »), cellule du CA-9 du tableau, ligne « Base de données » des spécifications propres, note « Acceptés, sans refus » des deux diagrammes ; ligne `SQLITE_DB_PATH` de `CONVENTIONS-TECHNIQUES.md`. Prolonge les décisions #56, #58, #63 et #65 (« les permissions, non sondées ») ; les décisions #1 à #68 ne sont pas modifiées.*

**Contexte.** Le CA-9 d'US-001 dit que le hub refuse de démarrer quand la base « ne peut pas être ouverte ». Les décisions #56, #58 et #63 ont listé les cas qui n'en sont pas (fichier absent, fichier de zéro octet, `:memory:`) ; les permissions restaient « non sondées : session en root » (décisions #64 et #65, `DEBTS.md`). Sondé le 2026-11-18, Linux, compte non-root `probe` (hors dépôt, rien de committé ; Node 26.13.1 ; `tsx src/index.ts` et `tsx src/seed.ts`, environnement explicite, `JWT_SECRET` de 32 caractères, `BCRYPT_COST=4` ; les bases d'essai sont celles que le hub crée, trois tables `T_USER_USR`, `T_THEME_THM`, `T_QUESTION_QST`, puis onze comptes écrits par le seed). Résultats pour le hub :

| Cas | Résultat |
|---|---|
| (a) base existante avec les trois tables et onze comptes, `chmod 444` | le hub démarre et écoute (deux lignes de démarrage sur la sortie standard, sortie d'erreur vide, processus vivant jusqu'au délai) |
| (b) base inscriptible avec les trois tables, dans un dossier `chmod 555` | le hub démarre et écoute (même sortie) |
| (c) base existante `chmod 000` | code `1`, `Server starting failed: unable to open database file` |
| (d) fichier de zéro octet en lecture seule | code `1`, `Server starting failed: attempt to write a readonly database` (les tables ne peuvent pas y être créées) |
| (e) fichier absent dans un dossier `chmod 555` | code `1`, `Server starting failed: unable to open database file` |
| (f) base en lecture seule (`chmod 444`) qui ne contient que `T_USER_USR` (créée par le seed seul) | code `1`, `Server starting failed: attempt to write a readonly database` (les deux autres tables ne peuvent pas être créées) |
| (g) même base inscriptible dans un dossier `chmod 555` | code `1`, même message |
| (h) `listen EACCES` : port 80, compte non-root | code `1`, `Server starting failed: listen EACCES: permission denied 0.0.0.0:80` (CA-8, conforme) |

Sur les cas (a) et (b), le hub démarré (processus vivant, `GET /health` répond) a été éprouvé ensuite, avec le compte `admin` : `POST /api/v1/token` répond `200` et un token ; `GET /api/v1/themes` répond `200` (`{"data":[],"limit":20,"page":1,"total":0,"total_pages":0}`) ; `POST /api/v1/themes` (`{"name":"Musique"}`, token admin) répond `500`, corps standard `{"status":500,"error":"INTERNAL_SERVER_ERROR","message":"An unexpected error occurred. Please try again later."}` (le message de l'erreur SQLite n'est pas dans le corps) ; le hub écrit l'erreur technique (`SqliteError: attempt to write a readonly database`, niveau 50) dans ses lignes JSON sur la sortie standard et reste vivant. Les deux cas se comportent de la même façon : lecture possible, écriture en échec (dans le dossier en lecture seule, SQLite ne peut pas créer son fichier journal). Le CA-9 couvre déjà (c) à (g) : la base « ne peut pas être ouverte », ou la première instruction qui lui est adressée échoue (« Moment de l'erreur »).

**Décision.**
1. **Sur choix d'Olivier (2026-11-18, porte 1)** : constat reporté. Un fichier de base existant en lecture seule, ou inscriptible mais dans un dossier en lecture seule, n'est **pas une erreur** quand il contient déjà les tables du hub : le hub démarre et écoute, comme pour `:memory:` (#63), le fichier de zéro octet (#58) et le fichier orphelin (#65). Pas de refus, pas de changement de code.
2. **Condition sondée** : le fichier contient déjà les tables que le hub crée au démarrage. Un fichier qui doit en recevoir (zéro octet, ou base qui n'a pas les trois tables) n'est pas dans ce cas : les cas (d), (f) et (g) restent refusés, par le CA-9, sans règle nouvelle. La phrase d'Olivier (« existant mais en lecture seule ») est donc écrite avec cette condition, qui est un constat de la sonde et pas une restriction décidée.
3. **Ce que le hub fait ensuite, constaté** : lecture et émission de token fonctionnent ; une écriture répond `500` au corps standard, sans le message technique, et l'erreur est journalisée. Le CDC ne le prescrit pas : il le consigne comme constat daté (« sondé le 2026-11-18, Linux non-root »), sans en faire une règle d'US-001.
4. **Aucun avertissement au démarrage** : le hub n'affiche rien de plus quand la base est en lecture seule ; la sortie est celle d'un démarrage normal.
5. **Limite de la sonde** : le comportement sous Windows (attribut « lecture seule », droits NTFS) n'est PAS sondé ; le CDC le dit. Une sonde sur la machine Windows du propriétaire viendra plus tard.
6. **Seed** : hors périmètre, non spécifié. Constaté seulement (même sonde, `tsx src/seed.ts` comme `npm run seed`, onze `SEED_PASSWORD_*` valides) : base en lecture seule avec les onze comptes : code `0`, ligne « Seed ignoré » sur la sortie standard (le seed n'écrit rien) ; même chose pour une base inscriptible dans un dossier en lecture seule ; base en lecture seule avec les trois tables mais sans compte : code `1`, `User seeding failed: attempt to write a readonly database` ; fichier de zéro octet en lecture seule : code `1`, même message ; base inscriptible dans un dossier en lecture seule, sans compte : code `1`, même message. US-002 n'est pas touché.
7. Forme : une puce de plus dans la liste « Cas qui ne sont pas des erreurs » du CA-9, qui renvoie à cette décision ; la cellule du CA-9 du tableau, la ligne « Base de données » des spécifications propres, la ligne `SQLITE_DB_PATH` des conventions et la note « Acceptés, sans refus » des deux diagrammes le citent en une expression courte. Le texte des CA-8 et CA-10 n'est pas touché ; pas de nouveau CA ; numérotation conservée.

**Conséquences.**
- Le code est déjà conforme : aucun fix, rien n'est codé, aucune modification sous `src/`, aucune configuration modifiée. Le comportement observable du hub ne change pas.
- Dettes créées dans `DEBTS.md` : (a) un hub qui démarre sur une base en lecture seule voit ses écritures échouer en `500`, sans avertissement au démarrage ; (b) le seed sur base en lecture seule n'est pas spécifié (constaté au point 6) ; (c) le comportement sous Windows n'est pas sondé. Le point « permissions (non sondées : session en root) » de la dette `SQLITE_DB_PATH` est mis à jour : sondé en non-root sous Linux, reste à tester.
- Tests à prévoir, par processus enfant (`src/index.test.ts`, `test(startup)`) : une base en lecture seule qui contient les trois tables : le hub écoute, sortie d'erreur vide ; les refus (c) à (e) et `EACCES` du CA-8 ; sauts explicites sous root (les permissions n'y valent rien) et sous Windows.
- Condition de réouverture : une décision future de refuser le démarrage sur une base en lecture seule, ou d'avertir au démarrage (un `fix` ou un `feat` avec smoke test).
- À challenger : un hub qui annonce un démarrage normal alors qu'aucune écriture ne peut aboutir (création de thème, de question) est trompeur pour le maître du jeu ; accepté tant qu'Olivier n'a pas décidé autrement. La condition « contient déjà les tables du hub » rend la règle moins simple à énoncer que « un fichier en lecture seule n'est pas une erreur » : à confirmer.

## #70 — Le comportement sous Windows d'un fichier de base en lecture seule ou illisible, d'un dossier fermé et du port privilégié est sondé et consigné au CDC : constat reporté, pas une règle

*`docs(specs): record the Windows behaviour of a read-only or unreadable database file and of the privileged port` — US-001/CA-9 (liste « Cas qui ne sont pas des erreurs »), US-001/CA-8 (cellule du tableau). Lève la limite du point 5 de la décision #69 (« le comportement sous Windows n'est PAS sondé ») ; les décisions #1 à #69 ne sont pas modifiées.*

**Contexte.** La décision #69 a sondé la lecture seule sous Linux et dit que Windows ne l'était pas ; le CA-9 d'US-001 le disait aussi, et les tests de permissions de `src/index.test.ts` se sautent sous Windows sans que l'on sache ce qui s'y passe. Sondé le 2026-11-18 par Olivier, script PowerShell (constats, aucune assertion) : Windows 11 Famille build 26300, PowerShell 5.1, Node 26.13.0, npm 11.21.1, session non administrateur, dépôt à `95c22bc`, disque NTFS, dossier jetable dans `%TEMP%`, `tsx src/index.ts` (et `npm start` pour deux cas), environnement explicite. Résultats :

| Cas | Résultat |
|---|---|
| base à trois tables, attribut « lecture seule » du fichier | le hub démarre et écoute, sortie d'erreur sans échec de démarrage ; `GET /api/v1/themes` répond `200`, `POST /api/v1/themes` répond `500` au corps d'erreur standard, journal `attempt to write a readonly database` (comme Linux, #69) |
| base à trois tables, ACL qui refuse la lecture | code `1`, `Server starting failed: unable to open database file` (comme `chmod 000`) |
| fichier de zéro octet, attribut « lecture seule » | code `1`, `Server starting failed: attempt to write a readonly database` |
| fichier absent, dossier dont l'ACL refuse l'écriture et la création (`WD,AD`) | code `1`, `unable to open database file`, aucun fichier créé |
| base du seed seul (`T_USER_USR` seule, onze comptes), attribut « lecture seule » | code `1`, `attempt to write a readonly database`, fichier intact |
| attribut « lecture seule » posé sur le dossier | sans effet : un fichier peut y être créé, le hub démarre normalement |
| base à trois tables inscriptible, dossier dont l'ACL refuse (`WD,AD`) | le hub démarre et écoute ; `GET /api/v1/themes` `200` ; `POST /api/v1/themes` `500` au corps standard, mais cause journalisée `unable to open database file` et non `readonly` (le fichier journal ne peut pas être créé) : constat absent de #69 |
| port 80, compte non administrateur | le hub écoute (aucun `EACCES` sous Windows) |
| port dans une plage exclue administrée (`50000-50059`, port 50029) | le hub écoute (`EACCES` non reproduit par ce moyen) |
| port déjà occupé (écouteur .NET sur `0.0.0.0`) | code `1`, `Server starting failed: listen EADDRINUSE: address already in use 0.0.0.0:<port>` ; `npm start` identique, le code `1` traverse npm |
| nouvelle base dans un dossier existant | créée, trois tables, zéro compte ; `npm start` idem |

Hors spec : l'avertissement `DEP0205` (`tsx`, `module.register()`) précède toujours la ligne de refus sur la sortie d'erreur ; dette `chore(deps)` déjà connue. La sonde n'a laissé ni ACL ni attribut et n'a touché aucun fichier du dépôt.

**Décision.**
1. **Constat reporté, pas une règle** : le CDC consigne ces résultats comme constats datés (« sondé le 2026-11-18, Windows 11, compte non administrateur »), sans « le hub doit ». Pas de refus nouveau, pas de changement de code, pas de nouveau CA ; numérotation conservée.
2. **Pour le fichier, les issues sont celles de Linux** : l'attribut « lecture seule » du fichier tient lieu de `chmod 444`, une ACL qui refuse la lecture de `chmod 000`. Les refus restent ceux du CA-9 (la base « ne peut pas être ouverte » ou la première instruction qui lui est adressée échoue) ; le démarrage sur une base à trois tables en lecture seule reste le constat de #69.
3. **Pour le dossier, deux écarts avec Linux, écrits tels quels** : l'attribut « lecture seule » d'un dossier est sans effet sous Windows ; une ACL qui refuse l'écriture et la création dans le dossier donne les mêmes issues que `chmod 555` (fichier absent refusé, base à trois tables qui démarre), mais la cause journalisée de l'écriture en échec est `unable to open database file` et non `attempt to write a readonly database`.
4. **Port privilégié** : sous Windows, par ces moyens, le CA-8 ne rencontre pas `EACCES` (port 80 ouvrable sans droits d'administrateur, port d'une plage exclue ouvrable) ; le texte du CA-8 dit déjà « la cause que donne le système » et n'est pas durci. La sonde de la plage exclue n'est consignée qu'ici, pas en dette (choix d'Olivier).
5. **Limite de la sonde** : une seule machine, disque NTFS, compte non administrateur ; ni session administrateur, ni autre système de fichiers, ni autre version de Windows. Aucun test de permissions Windows en CI (la CI tourne sous Ubuntu). Les écarts documentés (points 3 et 4) valent pour cette machine, ils ne sont pas généralisés.
6. **Seed** : non sondé sous Windows (la sonde porte sur le hub, plus la base du seed seul comme fichier de départ) ; l'état du seed sur base en lecture seule reste celui de la dette qui lui est consacrée. US-002 n'est pas touché.
7. Forme : la phrase « Le comportement sous Windows n'est pas sondé » de la liste « Cas qui ne sont pas des erreurs » du CA-9 est remplacée par le constat condensé ; une phrase de plus dans la cellule du CA-8 du tableau. Les diagrammes ne sont pas concernés (leur contenu ne change pas).

**Conséquences.**
- Aucun changement de comportement : rien n'est codé. Un seul fichier de `src/` est touché, `src/index.test.ts`, pour un commentaire (« pas sondé » devient « sondé, voir #70 ») ; aucun test ajouté, retiré ou renommé.
- `DEBTS.md` : la dette « Comportement sous Windows non sondé » est supprimée (soldée) ; les dettes `SQLITE_DB_PATH` et « Hub qui démarre sur une base en lecture seule » disent que Windows est sondé ; une dette courte est créée : les tests de permissions se sautent sous Windows alors que la sonde montre qu'on pourrait les rejouer (attribut « lecture seule » et `icacls`).
- Condition de réouverture : une régression de permissions constatée sous Windows, une autre machine ou un autre compte qui donne un autre résultat, ou un besoin de couverture Windows (ce qui rouvrirait aussi la dette de test).
- À challenger : le constat « base inscriptible dans un dossier fermé : le hub écoute, l'écriture échoue en `500` » est le même risque de démarrage trompeur que #69, avec une cause journalisée différente ; une sonde sur une seule machine ne dit pas ce que fait un dossier réseau ou un disque non NTFS.

## #71 — Un `.env` écrit les blancs de `SQLITE_DB_PATH` comme la bibliothèque `dotenv` les lit : la règle du CA-10 s'applique à la valeur qu'elle produit : constat reporté, pas une règle

*`docs(specs): settle how a .env file writes the blanks of SQLITE_DB_PATH` — US-001/CA-10 (paragraphe « Origine de la valeur »), US-002/CA-8 (même paragraphe, en miroir), ligne « fichier `.env` » de `CONVENTIONS-TECHNIQUES.md`, limite dite de `ETAT-DES-LIEUX-socle-hub.md`. Lève le « non spécifié » laissé par les décisions #60, #61 et #63 ; les décisions #1 à #70 ne sont pas modifiées.*

**Contexte.** Les décisions #60 et #61 ont arrêté la règle de lecture de `SQLITE_DB_PATH` (blancs de bordure ignorés, refus du vide et des blancs seuls) et #63 le cas `:memory:`, en la disant portée sur « la valeur telle que le processus la reçoit ». La façon dont un `.env` écrit ces valeurs (guillemets, valeur non quotée) restait « non spécifiée » : sondée le 2026-11-14 pour deux cas, `DEBTS.md` listait le reste comme non sondé. Sondé le 2026-11-19 (hors dépôt, rien de committé ; Linux ; Node 26.13.1 ; `dotenv` 17.4.0 ; d'abord `dotenv.parse` puis `readDatabasePath` sur quatorze valeurs, puis `tsx src/index.ts` comme `npm start` sur quatre d'entre elles, dossier jetable, `JWT_SECRET` valide) :

| Écriture dans le `.env` | Valeur lue par `dotenv` | Issue |
|---|---|---|
| non quotée, blancs seuls (espaces, tabulations, U+3000) | vide | refus, message des blancs (hub réel : code `1`, aucun fichier créé) |
| entre `"`, `'` ou `` ` ``, blancs seuls, ou `"\n"` | blancs conservés | refus, même message |
| non quotée, blanc intérieur (`my data.db`) | conservée | acceptée, fichier `my data.db` créé (hub réel) |
| non quotée, blancs de bordure | rognée par `dotenv` | acceptée, chemin nettoyé |
| entre guillemets, blancs de bordure (`"  padded.db  "`) | conservés par `dotenv` | acceptée, rognée par la règle du CA-10, fichier `padded.db` créé (hub réel) |
| non quotée avec ` # note` (`real.db # note`) | `real.db` | acceptée, fichier `real.db` créé (hub réel) |
| `:memory:` non quotée, ou `" :memory: "` | `:memory:` | acceptée, base en mémoire |
| U+200B seul, non quoté | conservé | acceptée (n'est pas un blanc, décision #61) |

**Décision.**
1. **Sur choix d'Olivier (2026-11-19, porte 1)** : constat reporté. Le CDC écrit que le `.env` est lu par `dotenv`, que la valeur contrôlée est celle qu'elle produit, et il consigne les cas constatés ci-dessus. Il n'ajoute aucune règle d'écriture du `.env` ; le code ne change pas.
2. **Sur choix d'Olivier (2026-11-19, porte 1)** : le même paragraphe est ajouté en miroir à US-002/CA-8 : le seed charge `dotenv` de la même façon et lit la valeur par la même fonction. Les cas ont été sondés sur le hub seulement, ce que la phrase dit.
3. Le ` #` non quoté qui coupe la valeur est consigné comme les autres cas : il ne fait pas l'objet d'une règle.
4. Forme : le paragraphe « Origine de la valeur » d'US-001 remplace la phrase « n'est pas spécifiée » ; US-002 reçoit la phrase miroir ; une phrase de plus dans le paragraphe `.env` de `CONVENTIONS-TECHNIQUES.md` ; la « limite dite » de l'état des lieux est mise à jour. Pas de nouveau CA ; numérotation conservée.

**Conséquences.**
- Le code est déjà conforme : rien n'est codé, aucune modification sous `src/`. Le comportement observable ne change pas.
- `DEBTS.md` : le point (2) de la dette `SQLITE_DB_PATH` dit que ces écritures sont sondées et consignées ; reste un `test(startup)` de ces cas sur processus réel (nés verts, avec mutation), à planifier quand Olivier le décide.
- Condition de réouverture : une mise à jour de `dotenv` qui change l'un de ces constats, ou la décision de refuser un chemin dont `dotenv` a rogné ou coupé quelque chose (un `fix(startup)` avec smoke test).
- À challenger : (a) un chemin non quoté qui contient ` #` est coupé sans bruit, donc le hub peut démarrer sur un autre fichier que celui voulu, comme pour un `:memory:` laissé par erreur (#63) ; (b) le CDC s'appuie sur le comportement d'une bibliothèque sans le figer dans le code ; (c) les cas n'ont pas été sondés sur le seed lui-même.

## #72 — Un seed lancé contre une base SQLite en lecture seule : il réussit sans rien écrire quand les comptes existent, il refuse (code `1`) quand il devrait en écrire : constat reporté, pas une règle

*`docs(specs): specify how the seed behaves on a read-only database` — US-002/CA-9 (nouveau paragraphe « Base en lecture seule », en miroir du constat de la décision #69 pour le hub), workflow (étapes 1 et 2), périmètre. Lève le « non spécifié » du point 6 de la décision #69 ; les décisions #1 à #71 ne sont pas modifiées.*

**Contexte.** US-002 ne dit rien du seed lancé contre une base en lecture seule ; la décision #69 (point 6) n'a fait que constater, hors périmètre, la sortie du seed sur la sonde du hub, et la dette « Seed sur base en lecture seule : non spécifié » la gardait. Re-sondé le 2026-11-19, Linux, **utilisateur non-root** (uid 65534, `runuser -u nobody`, la session tournant en root, qui ignore les permissions), Node 26.13.1, `tsx src/seed.ts` comme `npm run seed`, répertoire de travail temporaire hors dépôt (donc aucun `.env` lu), environnement explicite (onze `SEED_PASSWORD_*` valides, `BCRYPT_COST=4`), bases jetables (rien n'est committé). Les résultats reprennent ceux du 2026-11-18 sans écart ; le fichier a été comparé (taille et date de modification) avant et après, et le contenu du dossier relevé :

| Cas | Résultat |
|---|---|
| (a) base en lecture seule (`chmod 444`) avec les onze comptes | code `0`, ligne « Seed ignoré — la table T_USER_USR contient déjà des comptes. » sur la sortie standard, sortie d'erreur vide, fichier inchangé, aucun autre fichier |
| (b) base inscriptible avec les onze comptes, dans un dossier en lecture seule (`chmod 555`) | même issue, dossier inchangé (le seul fichier est la base) |
| (c) base en lecture seule avec les trois tables et zéro compte | code `1`, `User seeding failed: attempt to write a readonly database` sur la sortie d'erreur, sortie standard vide, fichier inchangé, zéro compte |
| (d) base en lecture seule à la seule table `T_USER_USR` (celle qu'un seed refusé a laissée), zéro compte | même issue que (c) : pour le seed, seule compte la présence de `T_USER_USR` |
| (e) fichier de zéro octet en lecture seule | même issue que (c), le fichier reste vide |
| (f) base inscriptible avec les trois tables et zéro compte, dans un dossier en lecture seule | même issue que (c), fichier inchangé, dossier inchangé |
| (g) fichier absent dans un dossier en lecture seule | code `1`, `User seeding failed: unable to open database file`, rien n'est créé |
| (h) comme (a), avec un mot de passe invalide et `BCRYPT_COST=abc` | code `0`, ligne « Seed ignoré » : le CA-7 passe avant le CA-4 et le CA-6 |
| (i) comme (c) ou (d), avec un mot de passe invalide | code `1`, `User seeding failed: Invalid password for account admin` : le mot de passe est refusé avant toute écriture |
| (j) comme (c), avec `BCRYPT_COST=abc` et des mots de passe valides | code `1`, `User seeding failed: BCRYPT_COST must be an integer between 4 and 31.` |
| (k) comme (e), avec un mot de passe invalide | code `1`, `attempt to write a readonly database` : l'échec précède le contrôle des mots de passe |

Lecture de ces résultats : un seed qui trouve des comptes n'écrit rien (CA-7), donc une base en lecture seule n'y change rien ((a), (b), (h)) ; un seed qui doit écrire échoue, et c'est l'écriture qui échoue, à deux endroits : à la création de `T_USER_USR` quand elle manque ((e), (k) : première instruction adressée à la base, avant la vérification de la table, place que le CA-9 décrit déjà), sinon à la première insertion, après le contrôle des mots de passe et de `BCRYPT_COST` et après le hachage ((c), (d), (f), (i), (j)). Sondé aussi en root, pour mémoire : un fichier de zéro octet en `chmod 444` y est écrit, onze comptes, code `0` (les permissions n'y valent rien). Dans les cas sondés, la base n'est pas modifiée.

**Décision.**
1. **Sur choix d'Olivier (2026-11-19, porte 1)** : spécifier le comportement du seed sur une base en lecture seule, dans US-002 seulement ; périmètre figé (pas de nouveau CA, numérotation conservée, pas de code, pas d'autre US, pas de test). **Forme choisie par Claude, non par Olivier : constat reporté**, comme #65, #69, #70 et #71. Le comportement actuel est consigné comme constat daté (« sondé le 2026-11-19, Linux, non-root »), sans « le seed doit » ; le code est déjà conforme et ne change pas.
2. **Quand les comptes existent**, le seed n'écrit rien : la ligne du CA-7 et le code `0`, que la base soit en lecture seule ou dans un dossier en lecture seule ((a), (b), (h)). Pas de règle nouvelle : c'est le CA-7 et le CA-3.
3. **Quand il devrait écrire** (zéro compte), il refuse : code `1`, `User seeding failed: <cause>` sur la sortie d'erreur, même préfixe que les autres refus du seed, sortie standard vide, aucun compte créé, base intacte ((c) à (g)). La cause constatée est `attempt to write a readonly database` (ou `unable to open database file` pour un fichier absent dans un dossier fermé) ; le texte exact est celui que donne le système, comme au CA-9, et n'est pas imposé.
4. **Ordre** : constaté (cas (h) à (k), « Lecture de ces résultats ») ; le CA-7 passe avant le CA-4 et le CA-6, qui passent avant l'écriture à l'insertion ; l'échec de création de `T_USER_USR` (fichier de zéro octet ; une base qui a d'autres tables mais pas celle-ci n'est pas sondée) précède, lui, ces contrôles, comme le CA-9 le dit de toute première instruction qui échoue. Les phrases du CA-9 sur le fichier absent et le fichier de zéro octet (« le seed se déroule normalement ») valent pour un fichier ou un dossier où l'on peut écrire : le paragraphe le dit, sans modifier ces phrases.
5. **Condition sondée** : pour le seed, la table qui compte est `T_USER_USR` seule ; le hub, lui, a besoin des trois tables (#69). C'est un constat de la sonde, pas une restriction décidée.
6. **Limites** : Windows n'est pas sondé pour le seed (la décision #70 sonde le hub, point 6) ; le CDC le dit. Une seule machine Linux, un seul compte non-root. En root, les permissions sont ignorées et le seed écrit.
7. Forme : un paragraphe « Base en lecture seule » à la fin de la cellule du CA-9 d'US-002 (après « Base laissée par un refus ultérieur »), une ligne à l'étape 1 et une à l'étape 2 du workflow, une ligne au périmètre. Le texte des CA-4, CA-6, CA-7, CA-8 n'est pas touché. Les deux diagrammes ne montrent ni le CA-8 ni le CA-9 (ils ne montrent que le chemin nominal, le refus d'un mot de passe et l'arrêt idempotent) : aucun n'est faux, aucun n'est modifié. `CONVENTIONS-TECHNIQUES.md` (ligne `SQLITE_DB_PATH`) et l'état des lieux ne sont pas touchés : aucune phrase n'y devient fausse.

**Conséquences.**
- Le code est déjà conforme : rien n'est codé, aucune modification sous `src/`, aucune configuration modifiée. Le comportement observable ne change pas ; pas de smoke test.
- `DEBTS.md` : la dette « Seed sur base en lecture seule : non spécifié » devient « spécifié (décision #72, constat reporté), reste le test sur processus réel » ; la dette « Le seed n'affiche rien quand il réussit » note la demande d'Olivier du 2026-11-19 (message de l'étape 8), pour une session `docs(specs)` dédiée, rien d'autre.
- Tests à prévoir (`src/seed.test.ts`, `test(seed)`, processus enfant comme `npm run seed`) : les cas (a) à (g), l'ordre (h) à (k), la base laissée intacte ; nés verts, avec mutation ; sauts explicites en root et sous Windows.
- Condition de réouverture : une décision de donner au seed un message propre à la lecture seule (par exemple qui dise que la base n'est pas inscriptible), un constat sous Windows ou sur une autre machine qui diffère, une mise à jour de `better-sqlite3` ou de SQLite qui change la cause, ou la décision de refuser d'abord (avant le hachage) quand la base n'est pas inscriptible.
- À challenger : (a) un seed sur base en lecture seule, avec zéro compte, ne dit pas que c'est la lecture seule qui est en cause : `attempt to write a readonly database` est exact mais opaque pour l'administrateur ; accepté tant qu'il n'est pas tranché ; (b) quand `T_USER_USR` existe, le seed hache les onze mots de passe (coût 12 par défaut : plusieurs secondes) avant de découvrir qu'il ne peut pas écrire ; le refus est le même, seule la durée change, et le CDC ne la fixe pas ; (c) la forme « constat reporté » plutôt qu'une règle (« le seed refuse quand il ne peut pas écrire ») est le choix de Claude : une règle serait plus simple à tester mais engagerait le seed à un message et à un ordre que personne n'a demandés ; (d) le seed qui « réussit » sur une base pleine en lecture seule est cohérent avec le CA-7, mais l'administrateur peut croire qu'il a créé quelque chose : c'est le même défaut de visibilité que la dette sur le message de succès.


## #73 — Quand le seed crée les onze comptes, il affiche une ligne de succès sur la sortie standard (code `0`, sortie d'erreur vide) ; le texte de la ligne est un exemple, pas une règle

*`docs(specs): settle the message the seed prints when it creates the accounts` — US-002/CA-1 (résultat attendu), workflow (étape 8), périmètre, les trois endroits du CA-9 et du CA-8 qui disaient « sorties vides » pour une création réussie, références `seed.js` d'US-002 (script npm, structure des fichiers, workflow) et libellé du diagramme de séquence. Lève la contradiction entre l'étape 8 d'US-002 et le comportement décidé en #58, #63 et #64 ; les décisions #1 à #72 ne sont pas modifiées.*

**Contexte.** L'étape 8 d'US-002 disait : « Affichage du résultat : "Seed terminé — 11 comptes créés." », sans CA, sans flux de sortie, sans dire si le texte est normatif. Les décisions #58, #63 et #64 (et les phrases correspondantes des CA-8 et CA-9) décrivaient, elles, une création réussie avec « code de sortie `0`, sorties vides ». Le code est conforme à ces dernières : `seed()` rend `{ created: true }` et `seed.ts` n'affiche rien (seul le cas « table non vide » affiche une ligne, CA-7, décision #66) ; `src/seed.test.ts` fige les sorties vides sur les créations. Le CDC était donc contradictoire sur un comportement observable. Olivier a dit le 2026-11-19 vouloir ce message (dette « Le seed n'affiche rien quand il réussit »).

**Décision.**
1. **Sur choix d'Olivier (2026-11-19, porte 1)** : quand le seed crée les onze comptes, il affiche **une ligne de succès sur la sortie standard** ; la sortie d'erreur reste vide ; code de sortie `0`. Le texte `Seed terminé — 11 comptes créés.` est **un exemple, non normatif**, comme la ligne du CA-7 (décision #66).
2. **Ce que dit la partie normative : choix de Claude, non d'Olivier.** Par symétrie avec le CA-7 (« la ligne dit qu'aucun compte n'a été créé parce que la table n'est pas vide »), la ligne **dit que les onze comptes ont été créés**. Olivier a dit « exemple non normatif » sans préciser ce qui reste normatif : le sens est le seul point que j'ai fixé, ni la langue, ni le nombre en chiffres, ni la ponctuation. À challenger en revue.
3. **Où le CDC l'écrit** : le résultat attendu du CA-1 (pas de nouveau CA, numérotation conservée), l'étape 8 du workflow, une ligne au périmètre. Les phrases des CA-8 (`:memory:`) et CA-9 (fichier absent, fichier de zéro octet) qui disaient « sorties vides » pour une création réussie disent désormais « la ligne de succès du CA-1 sur la sortie standard et la sortie d'erreur vide ». Le sens des refus ne change pas (sortie standard vide, sortie d'erreur `User seeding failed: <cause>`) ni celui du CA-7.
4. **Décisions passées** : les « sorties vides » des constats des décisions #58, #62, #63 et #64 décrivent le comportement du code à leur date ; elles ne sont pas réécrites. Pour la sortie standard d'une création réussie, la présente décision prime.
5. **Références `seed.js`** (demandé par Olivier, même session) : le script npm d'US-002 devient `tsx src/seed.ts` (comme US-001 et `package.json`), la structure des fichiers cite `src/seed.ts`, `src/seed.test.ts` (processus réel), `src/users/seed-users.ts` et son test, le workflow cite `src/seed.ts`, le diagramme de séquence nomme « Script seed.ts » (PNG régénéré avec `mmdc`). Le diagramme de flux n'est pas modifié : « Seed terminé » n'y est pas faux.

**Conséquences.**
- **Le code n'est pas aligné** : rien n'est codé, aucune modification sous `src/`, aucune configuration modifiée. À ce jour, le CDC demande une ligne que le code n'écrit pas. `DEBTS.md` consigne le `fix(seed)` à faire (US-002 CA-1), un seul commit : le comportement observable change, donc smoke test et deux agents ; `src/seed.test.ts` met à jour dans le même commit ses assertions de sorties vides sur les créations.
- Condition de réouverture : une décision de rendre la ligne normative mot à mot, de l'envoyer sur la sortie d'erreur, ou de nommer les comptes créés.
- À challenger : (a) le sens normatif (point 2) est de Claude ; (b) le CDC est en avance sur le code jusqu'au `fix(seed)` : un smoke test lancé avant constaterait l'absence de la ligne ; (c) un seed qui crée sur `:memory:` affiche « 11 comptes créés » alors que rien ne survit au processus : cohérent avec #63 (« le seed réussit »), mais l'administrateur peut croire que les comptes existent ; (d) la dette de visibilité de la décision #72 (seed qui « réussit » sans rien écrire sur base pleine en lecture seule) reste : la ligne du CA-7 la dit déjà, ce n'est pas nouveau.


## #74 — Mot de passe du seed : de 12 à 72 caractères ASCII imprimables, pas uniquement des espaces ; `BCRYPT_COST` sans zéro en tête ; refus sur la sortie d'erreur ; le seed crée la table

*`docs(specs): settle the password rules and the open points of the seed errors` — US-002/CA-4 et CA-6, workflow (étapes 3 et 4), tableau « Politique de mot de passe », périmètre, sections « Dépendance avec US-003 » et « Facteur de coût bcrypt », variables `SEED_PASSWORD_*` et `BCRYPT_COST` de `CONVENTIONS-TECHNIQUES.md`. Solde la dette « US-002 : quatre points muets relevés par l'agent frais du smoke test CA-6 ». Fait suite aux décisions #42, #64, #65, #72 et #73 ; les décisions #1 à #73 ne sont pas modifiées.*

**Contexte.** Le CA-4 disait « 12 caractères minimum » (la borne de 72 et les caractères admis n'étaient que dans la politique et le workflow), sans dire quel flux porte le message, ce qui est normatif dans le message, ni ce que vaut un mot de passe fait de blancs. Le CA-6 listait six valeurs refusées et laissait quatre points muets, relevés par l'agent frais du smoke test : le flux du message, la valeur faite de blancs, les valeurs hors liste, et la phrase d'US-002 qui disait que le seed ne crée pas la table (`npm run migrate && npm run seed`), alors qu'aucun script `migrate` n'existe (`package.json`) et que le repository du code la crée à l'instanciation (décisions #64 et #72 : fichier absent ou de zéro octet, le seed réussit).

Constats sur le processus réel (`tsx src/seed.ts`, base jetable, `BCRYPT_COST=4` sauf mention, environnement propre ; relevés le 2026-11-19, le code n'est pas modifié) :
- `BCRYPT_COST` refusée avec `User seeding failed: BCRYPT_COST must be an integer between 4 and 31.` sur la sortie d'erreur, sortie standard vide, code `1` : `abc`, un blanc, une tabulation, `0`, `4.0`, `+5`, `٤`, `99999999999999999999`. Acceptée (code `0`) : `004` (lue comme 4, `readDigitsOnlyInteger` ne rejette que les non-chiffres) ; vide : code `0` (vaut 12).
- Mot de passe : `Abcdefghijé1` (12 caractères dont un hors ASCII), 11 caractères et 73 caractères ASCII refusés ; 72 caractères ASCII acceptés ; une tabulation à l'intérieur refusée ; variable définie mais vide : `Invalid password for account quiz_buzzer_03` ; **douze espaces acceptés** (code `0`, onze comptes créés) : `OwaspPasswordValidator` applique `/^[\x20-\x7E]+$/` et une longueur de 12 à 72, rien d'autre. Variable non définie : `Missing password for account <login>`.
- Le code nomme un seul compte : `readValidPasswords` parcourt `admin` puis `quiz_buzzer_01` à `quiz_buzzer_10` et s'arrête au premier refus. Le CDC ne fixait pas cet ordre ; il n'est pas écrit dans le CDC (voir « À challenger »).

**Décision.**
1. **Sur choix d'Olivier (2026-11-19, porte 1)** : un mot de passe fait de **12 à 72 caractères, tous de l'ASCII imprimable (U+0020 à U+007E)**. La règle est **normative** (CA-4). 72 caractères valent 72 octets, la limite de bcrypt.
2. **Sur choix d'Olivier** : un mot de passe fait **uniquement de blancs** (espaces U+0020, les seuls blancs de l'ASCII imprimable) est **interdit** : refusé comme tout mot de passe invalide, même s'il compte douze caractères ou plus.
3. **Sur choix d'Olivier** : message du CA-4. Seuls sont normatifs le préfixe `User seeding failed: `, le nom du compte concerné et l'absence du mot de passe dans le message ; sortie d'erreur, sortie standard vide, code `1`. `Missing password for account <login>` (variable non définie) et `Invalid password for account <login>` (tout autre refus, variable définie mais vide comprise) sont des **exemples non normatifs**, comme les lignes des décisions #66 et #73. Le message nomme **un seul compte** à la fois ; le CDC ne dit pas lequel quand plusieurs sont invalides (choix de Claude : ne pas écrire l'ordre du code, voir « À challenger »).
4. **Sur choix d'Olivier** : le message du refus de `BCRYPT_COST` (CA-6) va sur la **sortie d'erreur**, comme ceux des CA-8 et CA-9, avec le préfixe `User seeding failed: ` ; sortie standard vide, code `1`. Le libellé reste un exemple non normatif.
5. **Sur choix d'Olivier** : `BCRYPT_COST` faite de **blancs seuls est refusée** ; seule la chaîne vide (ou l'absence) vaut `12`.
6. **Sur choix d'Olivier** : sont refusés, en plus de `abc`, `12.5`, `3`, `32`, `-1` et ` 12` : `0`, `4.0`, `+5`, les chiffres non ASCII (par exemple arabo-indiens) et les entiers hors de la plage de lecture (par exemple vingt chiffres). **`004` est refusée aussi** : la règle devient « chiffres ASCII seulement, sans zéro en tête ». **`BCRYPT_COST` diffère donc de `PORT`** ([US-001](../specs/US-001-server-startup.md) CA-7, décision #46), qui accepte les zéros en tête (`08080` vaut 8080) : choix d'Olivier, `PORT` n'est pas modifié ; l'écriture d'un coût sans zéro en tête a été préférée à la tolérance de `PORT`, et le CDC l'écrit dans le CA-6 et la ligne `BCRYPT_COST` de `CONVENTIONS-TECHNIQUES.md`.
7. **Sur choix d'Olivier** : le seed **crée `T_USER_USR` si elle manque**, conformément aux décisions #64 et #72. La phrase « Cette US-002 ne crée pas la table : elle suppose que la base a déjà été initialisée (migration) » et la recommandation `npm run migrate && npm run seed` sont retirées ; aucun script `migrate` n'existe. La définition du schéma reste celle de l'US-003 (décision #43), le code la lui doit : `CREATE TABLE IF NOT EXISTS` dans `SqliteUserRepository`.
8. **Choix de Claude, à challenger** : le CDC n'ajoute pas de CA (numérotation conservée) ; les règles sont écrites dans le critère et le résultat attendu des CA-4 et CA-6, dans le tableau de la politique, au workflow et au périmètre ; la liste des valeurs refusées du CA-6 est dans la colonne « Critère », celle du CA-4 dans le résultat attendu.

**Conséquences.**
- **Le code n'est pas aligné sur deux points** : rien n'est codé, aucune modification sous `src/`, aucune configuration modifiée. À ce jour, le CDC refuse un mot de passe de douze espaces et `BCRYPT_COST=004` que le code accepte. `DEBTS.md` consigne le `fix(seed)` à faire, un pas séparé : le comportement observable change, donc smoke test et deux agents, à faire avant le `test(seed)` de CA-4 et CA-6 sur processus réel. Le reste est déjà conforme (flux, préfixe, valeurs hors liste, table créée, 72 caractères).
- Les décisions antérieures qui disent « chiffres seulement » (#42) ou citent `npm run migrate && npm run seed` (#42, contexte) décrivent l'état à leur date ; elles ne sont pas réécrites. Pour les zéros en tête et pour la table, la présente décision prime.
- US-003 (« Politique de mots de passe ») et ses diagrammes ne sont pas modifiés : voir « À challenger » (c).
- Condition de réouverture : une décision d'accepter d'autres caractères (accents, Unicode), de refuser aussi d'autres formes de mots de passe faibles, de rendre le libellé du message normatif, de nommer tous les comptes invalides, ou d'aligner `BCRYPT_COST` sur `PORT` (zéros en tête acceptés) ; un `fix(seed)` qui révélerait un cas non listé.
- À challenger : (a) `004` refusée et `08080` acceptée pour `PORT` : deux règles de lecture d'entier dans le dépôt, l'une stricte, l'autre tolérante ; assumé par Olivier ; (b) le CDC dit « un seul compte nommé » sans dire lequel (le code : le premier dans l'ordre `admin`, `quiz_buzzer_01` à `10`) ; un test sur processus réel avec deux mots de passe invalides ne pourrait fixer que ce que le CDC dit ; (c) US-003 écrit « Aucune règle de complexité imposée » et ne parle ni d'ASCII ni de blancs : cette décision ne vaut que pour le seed, pas pour un futur changement de mot de passe ; (d) la règle porte sur la valeur que le processus reçoit : via un `.env`, `dotenv` rogne les valeurs non quotées et coupe sur ` #` (décision #71, sondé pour `SQLITE_DB_PATH` seulement), donc un mot de passe de douze espaces non quoté y devient vide ; l'issue est la même (refus) mais le message est `Invalid`, et un mot de passe avec ` #` non quoté serait coupé : non sondé pour les mots de passe, non écrit ; (e) un mot de passe ASCII imprimable mais faible (`aaaaaaaaaaaa`, `            a`) est accepté : OWASP sans règle de complexité, comme US-003.


## #75 — Les placeholders du bloc dotenv d'US-002 valent `<a_changer>` (11 caractères) : un `.env` copié sans édition est refusé par le CA-4 ; choix de rédaction du modèle, pas une règle de comportement

*`docs(specs): make the .env example placeholders fail the password policy` — US-002 (bloc dotenv de « Format du fichier `.env` », note sous le bloc, point de vigilance « Sécurité des mots de passe »). Fait suite à la décision #74 (CA-4) ; les décisions #1 à #74 ne sont pas modifiées.*

**Contexte.** Le bloc dotenv d'US-002 donnait des placeholders du type `<mot_de_passe_admin_min_12_car>` (31 caractères). Ils passent la politique du CA-4 (12 à 72 caractères ASCII imprimables, pas uniquement des espaces) : un `.env` copié tel quel, sans édition, fait créer par le seed onze comptes dont les mots de passe sont publics (ils sont écrits dans le dépôt). Le `.env.example` introduit par la PR #161 (`chore(seed)`, fusionnée) reprend ces placeholders ; sa sonde du 2026-11-20 l'a constaté (`Seed terminé — 11 comptes créés.`, code `0`).

Sonde du 2026-11-20 (non committée), Linux, Node 22.23.5, root, dossier jetable hors dépôt, `env -i`, `.env` à onze variables `SEED_PASSWORD_*=<a_changer>`, `SQLITE_DB_PATH` vers une base jetable, `BCRYPT_COST=4`, `tsx src/seed.ts` : code `1`, sortie standard vide (0 octet), sortie d'erreur `User seeding failed: Invalid password for account admin` (le `.env` est bien lu : un fichier ignoré aurait donné `Missing password`), la base jetable est créée avec sa table `T_USER_USR` et zéro compte (CA-9, décision #65 : la base qu'a créée l'ouverture n'est pas supprimée).

**Décision.**
1. **Sur choix d'Olivier (2026-11-20, porte 1)** : chacune des onze variables du bloc dotenv prend le placeholder `<a_changer>`, qui compte 11 caractères, **un de moins que le minimum de 12 du CA-4**. Un `.env` copié du modèle sans être édité est refusé par le seed au titre du CA-4 : code `1`, sortie standard vide, sortie d'erreur `User seeding failed: ` et un message qui nomme un seul compte, aucun compte créé.
2. **Choix de rédaction du modèle, pas une règle de comportement** : le seed ne change pas, ne connaît pas ce placeholder et n'applique que le CA-4. Le CDC ne fige que ce que le CA-4 dit déjà (préfixe, un seul compte nommé, code `1`) ; `Invalid password for account admin` est le libellé constaté, un exemple non normatif, et le compte nommé (`admin`, le premier de l'ordre du code) n'est pas écrit.
3. **En-tête du bloc** : `# Mots de passe du seed — NE PAS VERSIONNER CE FICHIER` devient `# Modèle du .env du seed : copier en .env (non versionné), puis remplacer chaque valeur`. Le bloc est un modèle versionné (`.env.example`), pas le contenu du `.env` ; l'ancien en-tête s'adressait au mauvais fichier.
4. **Lien avec le minimum du CA-4** : 11 caractères valent un de moins que le minimum. Si le minimum du CA-4 change un jour, le placeholder doit changer avec lui (et rester plus court que le nouveau minimum). Le CDC le dit dans la note sous le bloc dotenv.
5. **Autres endroits alignés** : l'exemple du point de vigilance « Sécurité des mots de passe » d'US-002 cite `<a_changer>` (et renvoie à la note). `grep -rn "min_12_car\|NE PAS VERSIONNER" docs src` hors `docs/sessions` : plus aucune occurrence dans `docs/` ; il reste celles de `src/env-example.test.ts` et de `.env.example`, laissés à la session suivante (point 7). Les handoffs passés ne sont pas réécrits.
6. **Matrice CA × couches d'US-002 inchangée** : aucun test, aucun code ; le CA-4 est déjà prouvé sur processus réel.
7. **Suite prévue, non faite ici** : une session `chore(seed)` alignera `.env.example` (placeholders et en-tête) et `src/env-example.test.ts` (qui fige l'ancien en-tête et les placeholders `<mot_de_passe_<compte>_min_12_car>`). Tant qu'elle n'est pas faite, le CDC et `.env.example` divergent. `DEBTS.md` le consigne.

**Alternatives écartées.**
- **Accepter et assumer** (garder les placeholders de 31 caractères, compter sur l'édition de l'administrateur) : écartée, un `.env` copié et oublié crée onze comptes à mots de passe publics sans aucun signal, sur un hub dont c'est le seul jeu de comptes.
- **Règle « le seed refuse les valeurs de la forme `<...>` »** : écartée. Elle changerait le comportement observable du seed (nouveau refus, donc `fix`, smoke test, deux agents, nouveau CA) et refuserait des mots de passe légitimes que le CA-4 autorise, comme `<abcdefghijkl>` (14 caractères ASCII imprimables).
- **Placeholder vide (`SEED_PASSWORD_ADMIN=`)** : non retenu ; le modèle perd son indication de ce qu'il faut écrire, et un `.env` partiellement édité est moins lisible (la variable vide donne `Invalid`, comme `<a_changer>`, sans le signal visuel).

**Conséquences.**
- Aucune modification sous `src/`, aucun changement de comportement : pas de smoke test, un seul agent.
- `DEBTS.md` : nouvelle ligne « `.env.example` porte encore les placeholders de la PR #161 », avec le pas séparé `chore(seed)`.
- Condition de réouverture : un changement du minimum du CA-4 (le placeholder suit) ; la décision de faire refuser par le seed une forme de valeur (`<...>`) ou une liste de mots de passe faibles ; un `.env.example` qui reviendrait à des valeurs de longueur valide.
- À challenger : (a) le refus d'un `.env` non édité repose sur la longueur et non sur l'intention : c'est le CA-4 qui refuse, et le message dit « Invalid password », pas « modèle non édité » : l'administrateur doit comprendre que `<a_changer>` veut dire « à changer » ; (b) un administrateur qui n'édite que `SEED_PASSWORD_ADMIN` apprend une erreur à la fois (le seed nomme un compte, #74) : onze lancements au pire ; (c) le couplage « 11 < minimum » est un invariant écrit dans le CDC, que rien ne teste tant que `src/env-example.test.ts` n'est pas aligné et ne fige pas la longueur ; (d) le CDC et `.env.example` divergent jusqu'au `chore(seed)` ; (e) `US-003` (point de vigilance « .env ») dit « `.env.example` (sans valeurs) » : formulation différente d'US-002 (« valeurs fictives »), non touchée, hors périmètre.


## #76 — Le modèle `.env.example` couvre aussi le hub pour les variables JWT : `JWT_SECRET` sans valeur (une copie non éditée est refusée par le hub), `JWT_EXPIRATION` en ligne commentée ; choix de rédaction du modèle, pas une règle de comportement

*`docs(specs): settle what the .env.example template holds` — US-003 (point de vigilance « Fichier `.env` et sécurité »), US-002 (en-tête du bloc dotenv, note sous le bloc, point de vigilance « Sécurité des mots de passe » et encadré « Sécurité »). Solde le point (e) de « À challenger » de la décision #75 ; les décisions #1 à #75 ne sont pas modifiées.*

**Contexte.** US-003 écrivait « Un fichier `.env.example` (sans valeurs) est versionné comme template » ; US-002 écrivait « valeurs fictives » (décision #75 : placeholders `<a_changer>`, plus courts que le minimum du CA-4, donc refusés par le seed). Les deux phrases ne disent pas la même chose, et le `.env.example` réel (`chore(seed)`, #163) ne porte que les variables du seed : ni `JWT_SECRET` ni `JWT_EXPIRATION`. Un administrateur qui copie le modèle en `.env` n'apprend donc rien du secret du hub avant le refus du démarrage.

Règles déjà écrites, que la décision ne modifie pas : `JWT_SECRET` est obligatoire, sans défaut, de 32 caractères minimum ; absent, vide ou plus court, le hub refuse de démarrer (code `1`, message qui nomme `JWT_SECRET` et la règle, aucune écoute ; [US-001](../specs/US-001-server-startup.md) CA-1, [US-003](../specs/US-003-authentication-token.md) CA-19), et ce contrôle passe avant ceux de `PORT` et de la base. `JWT_EXPIRATION` : entier strictement positif en chiffres seulement ; **absente ou vide, elle vaut `3600`** (CA-4 et CA-20) ; renseignée autrement, le hub refuse de démarrer. Une chaîne vide vaut donc absente pour `JWT_EXPIRATION`, comme pour `BCRYPT_COST`, à la différence de `JWT_SECRET`, `PORT` et `SQLITE_DB_PATH`.

Sonde du 2026-11-20 (non committée), Linux, Node 22.23.5, root, dossier jetable hors dépôt, `env -i` avec environnement explicite (`SQLITE_DB_PATH` vers une base jetable, `PORT` libre), `tsx src/index.ts` (ce que lance `npm start`), `.env` = copie du `.env.example` de `main` (#163) plus `JWT_SECRET=` : code `1`, sortie standard vide (0 octet), sortie d'erreur `Server starting failed: JWT_SECRET is required and must contain at least 32 characters.`, connexion au port refusée après la sortie, la base jetable n'est pas créée (le contrôle précède la base). Avec `JWT_SECRET` de 32 caractères et `JWT_EXPIRATION` absente, le hub démarre et écoute ; il démarre aussi avec `JWT_EXPIRATION=` vide. La sonde ne lit pas la durée appliquée : le défaut `3600` n'est pas observé ici, il reste celui du CA-4 et des tests existants.

**Décision.**
1. **Sur choix d'Olivier (2026-11-20, porte 1)** : le modèle versionné `.env.example` couvre aussi le hub **pour les variables JWT**. `JWT_SECRET=` y figure avec une **valeur vide** : une copie non éditée est refusée par le hub au démarrage (US-001 CA-1 : `JWT_SECRET` absent ou vide refusé). C'est la même logique de refus que la décision #75, par l'absence de valeur au lieu d'un placeholder trop court : une copie non éditée du modèle ne démarre pas le hub avec un secret connu.
2. **`JWT_EXPIRATION` y figure en ligne commentée avec son défaut** (`# JWT_EXPIRATION=3600`), comme `BCRYPT_COST`. Une chaîne vide vaut absente pour cette variable (CA-20) : la ligne reste commentée parce que le modèle ne la fait varier que sur choix de l'administrateur, pas parce que sa valeur vide serait refusée.
3. **Phrase d'US-003 réécrite** : « (sans valeurs) » devient la description exacte du modèle : `JWT_SECRET` sans valeur, refusé tant qu'il n'est pas renseigné ; `JWT_EXPIRATION` commentée ; mots de passe du seed en placeholders `<a_changer>`, avec renvoi à US-002 (décision #75).
4. **US-002** : l'en-tête du bloc dotenv n'est plus celui du seul seed ; il devient `# Modèle du .env : copier en .env (non versionné), puis remplacer chaque valeur`. Une note sous le bloc dit que le modèle est partagé avec le hub, renvoie à la présente décision et à US-003 pour les lignes JWT ; le bloc ne montre que les lignes du seed. L'encadré « Sécurité » et le point de vigilance « Sécurité des mots de passe » ne disent plus « valeurs fictives » sans réserve : `JWT_SECRET` y est sans valeur.
5. **Hors périmètre** : les autres variables du hub (`PORT`, `MAX_REQUESTS_PER_MINUTE`) ne sont pas ajoutées au modèle par cette décision ; `SQLITE_DB_PATH` y figure déjà en ligne commentée. Voir « À challenger » (c).
6. **Choix de rédaction, pas une règle de comportement** : le hub ne change pas, ne connaît pas le modèle et n'applique que le CA-1 et le CA-19. Le CDC ne fige que ce que ces CA disent (code `1`, `JWT_SECRET` nommé, aucune écoute) ; le libellé constaté est un exemple non normatif.
7. **Suite prévue, non faite ici** : une session `chore(seed)` ou `chore(startup)` alignera `.env.example` (ligne `JWT_SECRET=` vide, ligne `# JWT_EXPIRATION=3600`) et `src/env-example.test.ts` (qui exige aujourd'hui « exactement les onze variables du seed et rien d'autre »), avec un test sur processus réel : copie de `.env.example` en `.env`, le hub refuse de démarrer (code `1`, `JWT_SECRET` nommé, aucune écoute). Tant qu'elle n'est pas faite, le CDC et `.env.example` divergent. `DEBTS.md` le consigne.
8. **Matrice CA × couches d'US-002 inchangée** : aucun test, aucun code.

**Alternatives écartées.**
- **Le modèle ne couvre que le seed ; on aligne seulement la phrase d'US-003** (« sans valeurs » devient « placeholders du seed ») : écartée. Elle ne coûte rien, mais un administrateur qui copie le modèle ne voit pas `JWT_SECRET` et n'apprend son existence que par le refus du démarrage.
- **`JWT_SECRET=<a_changer>`** (placeholder, comme le seed) : écartée, mais pas pour la raison d'un secret qui serait accepté : une règle de longueur est écrite (32 caractères minimum, CA-19), et `<a_changer>` (11 caractères) serait refusé par elle. Le refus reposerait alors sur un invariant « placeholder plus court que 32 » à tenir avec la règle du secret, comme la décision #75 le tient avec le minimum du CA-4 ; une valeur vide est refusée quelle que soit la règle de longueur, et ne peut jamais devenir un secret valide si ce minimum baisse.
- **`JWT_EXPIRATION=3600` non commentée** : écartée. Une copie non éditée fixerait la durée au lieu de laisser le défaut du CA-4 s'appliquer ; la ligne commentée la documente sans la figer, comme `BCRYPT_COST`.

**Conséquences.**
- Aucune modification sous `src/`, ni de `.env.example` : pas de smoke test, un seul agent.
- `DEBTS.md` : deux lignes dans « outillage » : « `.env.example` ne porte pas encore les lignes JWT du CDC » (pas séparé : `chore` et test sur processus réel du hub) et « le minimum du CA-4 (12) est écrit en dur dans `owasp-password-validator.ts`, non exporté » (pas séparé : `refactor(users)`).
- Condition de réouverture : un changement du comportement de `JWT_SECRET` vide (par exemple un secret généré au démarrage : le refus ne protégerait plus rien ; un changement du minimum de 32 ne touche pas le modèle, aucun invariant de longueur ne lui est lié) (par exemple un secret généré au démarrage : le refus ne protégerait plus rien) ; la décision d'ajouter d'autres variables du hub au modèle ; un hub qui lirait un secret par défaut.
- À challenger : (a) l'administrateur apprend les refus un à un et par processus : le hub nomme `JWT_SECRET`, le seed nomme un mot de passe à la fois (onze lancements au pire, #75) ; (b) le refus du hub dit « `JWT_SECRET is required` », pas « modèle non édité » : l'administrateur doit comprendre qu'une ligne vide veut dire « à renseigner » ; (c) le modèle couvre `JWT_*` mais pas `PORT` ni `MAX_REQUESTS_PER_MINUTE` (ni, pour le seed, rien de plus que `BCRYPT_COST` et `SQLITE_DB_PATH` commentées) : le modèle reste partiel pour le hub, non décidé ; (d) la sonde a porté sur le hub ; que le seed ignore `JWT_SECRET` quand il figure dans le `.env` n'est pas sondé ici ; (e) le fichier et `src/env-example.test.ts` divergent du CDC jusqu'au `chore`, et ce test exige aujourd'hui l'absence de toute variable autre que celles du seed : il rougira à l'alignement, comme prévu.


## #77 — Le seed est tout ou rien (onze comptes ou aucun, arrêt brutal compris) et l'instance perdante d'une course ne modifie rien, affiche la ligne du CA-7 et sort en code `0` ; la spec dit la garantie, pas le mécanisme

*`docs(specs): settle what the seed returns when a concurrent seed run wins the race` — US-002 (CA-3, CA-7, point de vigilance « Idempotence stricte », workflow étapes 2 et 7, périmètre, deux diagrammes). Solde le trou « que rend l'instance perdante ? » consigné par la dette « Seed (US-002) » ; les décisions #1 à #76 ne sont pas modifiées.*

**Contexte.** La spec écrivait, aux points de vigilance, que la vérification de la table « doit être atomique » pour les instances simultanées, sans dire ce que rend l'instance perdante ni ce que laisse un seed interrompu. `SeedUsers.seed` fait un `count()`, onze hachages, puis onze `insert` séparés, sans transaction ; la contrainte `USR_LOGIN UNIQUE` tient lieu de garde.

Sondes du 2026-11-21, hors dépôt (dossier `/tmp`, rien de committé), Linux, Node 22.23.5 (le dépôt demande Node 26), root, `BCRYPT_COST=4`, `tsx src/seed.ts`, onze `SEED_PASSWORD_*` valides :
- **Course** : deux seeds lancés ensemble sur une base neuve, avec des mots de passe **différents** (`AAAA-…` et `BBBB-…`), 20 essais ; chaque hash relu en base est rapproché des deux jeux par `compareSync` de bcryptjs. Résultat : **jamais de compte mélangé** (onze comptes, tous du même lancement, à chaque essai : 12 fois le lancement A, 8 fois le B ; aucun doublon). La perdante sort en code `1` avec `User seeding failed: UNIQUE constraint failed: T_USER_USR.USR_LOGIN` dans **15 essais** et en code `0` avec la ligne du CA-7 dans **5** ; le gagnant sort toujours en `0` avec la ligne du CA-1. Explication **lue dans le code, non prouvée** : l'ordre d'insertion est fixe (`quiz_buzzer_01` à `_10`, puis `admin`), donc les deux instances visent `quiz_buzzer_01` en premier et celle qui ne l'obtient pas échoue avant d'avoir écrit quoi que ce soit.
- **Arrêt brutal** : un module préchargé (`NODE_OPTIONS=--require`) enveloppe le `run()` des `INSERT INTO T_USER_USR` de `better-sqlite3` et envoie `SIGKILL` au processus juste après le N-ième `INSERT` réussi ; N de 1 à 10, 2 essais par N, **20 essais** ; puis un relancement normal sur la même base. Résultat, identique aux 20 essais : code 137, rien sur la sortie standard ; la base garde exactement **N comptes** (`quiz_buzzer_01` à `quiz_buzzer_N`, jamais l'admin) ; le relancement affiche la ligne du CA-7, code `0`, sortie d'erreur vide, et **ne crée pas les comptes manquants** (N lignes avant et après).
- Conclusion des sondes : « aucun compte partiel » ne tient aujourd'hui, pour la course, que par l'ordre d'insertion fixe, et elle est **fausse après un arrêt brutal** : l'administrateur se retrouve avec une base qui ne porte qu'une partie des comptes, sans que le seed la répare ni la signale.

**Décision.**
1. **Sur choix d'Olivier (2026-11-21, option 1 retenue après la remontée de la première sonde, puis après celle de l'arrêt brutal)** : **tout ou rien**. Quel que soit le moment où le processus du seed s'arrête, arrêt brutal compris, la table `T_USER_USR` contient ensuite les onze comptes ou aucun, jamais une partie. Un lancement qui suit un arrêt qui n'a rien laissé trouve la table vide et crée les onze comptes (CA-1). Écrit au CA-3 et aux points de vigilance.
2. **Course** : quand deux instances s'exécutent en même temps sur une table vide, une seule crée les onze comptes (code `0`, ligne du CA-1). La perdante ne modifie rien, affiche la ligne du CA-7 sur la **sortie standard** (même ligne, mêmes règles de flux que le CA-7, décision #66 : seul le sens est normatif), sort en code **`0`**, sortie d'erreur vide, **dans tous les cas** : plus de code `1` ni de `UNIQUE constraint failed` pour cette cause. Écrit au CA-7, dont la condition vise aussi la table remplie entre le contrôle de l'étape 2 et l'écriture.
3. **Les refus ne changent pas** : mot de passe (CA-4), `BCRYPT_COST` (CA-6), chemin et base (CA-8, CA-9) gardent leurs règles, leur ordre et leur code `1`. La table vide laissée par un refus reste (décision #65). Une instance qui voit la table vide à l'étape 2 et dont un mot de passe est invalide se refuse avant toute écriture, même si une autre instance a gagné entre-temps : la course ne se joue qu'à l'écriture. Le seed en lecture seule (décision #72) reste conforme : il n'écrit rien, donc zéro compte.
4. **Choix de rédaction, non observable : la spec n'impose pas de transaction unique.** Elle fixe la garantie (tout ou rien, perdante en `0` avec la ligne du CA-7) et laisse le mécanisme au `fix(seed)` ; une transaction qui englobe la vérification et les onze insertions est le moyen évident, mais seul le comportement est un critère. Ce choix ne s'observe pas ; le tenir est l'affaire du code.
5. **« Table non vide » reste vrai après le fix** : le tout ou rien garantit qu'une table non vide porte les onze comptes, donc le CA-7 (« au moins un compte ») et le CA-3 (« si les comptes existent déjà ») ne se contredisent pas ; le CA-7 garde son numéro, aucun CA n'est ajouté (comme la décision #66). **Constat reporté, pas une règle** : une base déjà laissée partielle par un seed antérieur à cette décision reste ignorée par le CA-7 comme toute table non vide ; ses comptes manquants ne sont pas créés (le CDC ne prévoit pas de réparation).
6. **Le code n'est pas aligné** : la décision décrit un comportement que `SeedUsers.seed` ne tient pas. `DEBTS.md` : le `fix(seed)` d'abord (comportement observable : smoke test d'Olivier et deux agents), puis le `test(seed)` de la course et de l'arrêt brutal sur processus réel (le test d'arrêt brutal peut s'appuyer sur un module préchargé de type `NODE_OPTIONS=--require`, ce que la spec n'impose pas). `ETAT-DES-LIEUX-socle-hub.md` : CA-3 et CA-7 d'US-002 passent de solides à partiels, le trou de CDC est retiré.
7. **Diagrammes** : séquence et flux d'US-002 montrent l'écriture des onze comptes « tout ou rien » et la sortie de la perdante (« Seed ignoré », code `0`). PNG régénérés avec `mmdc` et `google-chrome`.

**Alternatives écartées.**
- **Limiter la règle à la course** (laisser l'arrêt brutal hors spec, comme l'option « 1 » d'avant la seconde sonde) : écartée par Olivier, la sonde a montré des comptes partiels et un relancement qui ne les complète pas ; écrire « aucun compte partiel » en ne tenant que la course aurait annoncé une garantie fausse.
- **Spécifier la transaction unique** : écartée, elle fige un mécanisme que rien d'observable ne distingue d'un autre qui tiendrait les deux garanties.
- **Le seed complète une base partielle** (créer les comptes manquants au relancement) : non retenue ; elle ajoute une règle (quels comptes, avec quels hashs ?) que le tout ou rien rend inutile pour tout seed corrigé.
- **Perdante en code `1`** (message dédié) : écartée par Olivier, la perdante a le même effet qu'un seed lancé sur une table non vide (CA-7).

**Conséquences.**
- Aucune modification sous `src/`, aucun changement de comportement du code : pas de smoke test, un seul agent. Le comportement du seed est décrit, pas corrigé.
- `DEBTS.md` : la dette « atomicité … non spécifiée » est remplacée par « tout ou rien et perdante d'une course non tenus par le code » (pas séparé : `fix(seed)`, puis `test(seed)`).
- Condition de réouverture : un seed qui ne serait plus lancé par un administrateur seul (une instance par service, un orchestrateur qui relance après un arrêt) ; la décision de réparer une base partielle ; un moteur de base qui ne tiendrait pas le tout ou rien.
- À challenger : (a) « dans tous les cas » : la spec ne dit rien de l'attente d'un verrou d'écriture qui dépasse le délai de la base (`better-sqlite3`, 5 s par défaut) ; le comportement observable dans ce cas n'est pas décidé, le `fix(seed)` devra le sonder ; (b) la perdante dit que la table « contient déjà des comptes », ce qui est vrai à la fin de la course mais pas au moment où elle a lu la table ; (c) l'arrêt brutal peut manquer la ligne de succès du CA-1 alors que les onze comptes sont écrits : le lancement suivant affiche la ligne du CA-7, l'administrateur ne voit jamais « 11 comptes créés » ; (d) le tout ou rien ne couvre pas une base partielle laissée par un seed antérieur : aucun chemin de réparation, une table à vider à la main ; (e) la sonde de course est sur Linux, Node 22, root, une seule machine, base sur disque local ; non sondée sous Windows ni sur un disque réseau, où le verrouillage SQLite se comporte autrement ; (f) 20 essais de course ne prouvent pas l'absence de compte mélangé, seule la lecture du code l'explique.


## #78 — Le seed écrit ses onze comptes par une seule opération du repository qui prend le verrou d'écriture avant de recompter la table ; le hachage reste hors verrou

*`fix(seed): create the eleven accounts all or none and skip the run that loses a race` — US-002/CA-3 et CA-7 (partie course), décision #77. Choisit le mécanisme que la décision #77 laissait au `fix(seed)` ; les décisions #1 à #77 ne sont pas modifiées.*

**Contexte.** La décision #77 fixe deux garanties observables (tout ou rien, arrêt brutal compris ; la perdante d'une course ne modifie rien, affiche la ligne du CA-7, sort en code `0`) et laisse le mécanisme au `fix(seed)`. `SeedUsers.seed` faisait un `count()`, onze hachages, puis onze `insert` séparés sans transaction. Contraintes constatées en sondant sur processus réels (Linux, Node 22, base SQLite en fichier, mode de journal par défaut) : une transaction qui lit la table puis écrit (différée) fait échouer l'une des deux instances au lieu de la faire attendre (`database is locked`, code `1`) ; une transaction qui prend le verrou d'écriture dès son début fait attendre la seconde instance jusqu'au commit de la première, puis elle lit la table remplie ; un processus tué avant le `COMMIT` ne laisse aucun compte (SQLite annule la transaction à la réouverture du fichier).

**Décision.**
1. `UserRepository` gagne `insertAllIfEmpty(users): Promise<boolean>` : une transaction unique, dont le verrou d'écriture est pris dès le début (`immediate` de `better-sqlite3`), qui recompte la table, n'écrit rien et rend `false` si elle porte un compte, sinon écrit tous les utilisateurs et rend `true`. La vérification et les onze insertions forment ainsi un seul pas pour les autres connexions.
2. `SeedUsers.seed` garde son ordre : `count()` (CA-7, avant toute lecture de mot de passe), mots de passe (CA-4), `BCRYPT_COST` (CA-6), hachage des onze mots de passe, puis `insertAllIfEmpty`. Le hachage reste **hors verrou** : le verrou n'est tenu que le temps des onze insertions, pas celui de onze hachages bcrypt. Un `false` rend `{ created: false, message }` avec le message du CA-7 (le même que le `count()` initial). Un échec d'écriture (autre que le verrou) reste une erreur : code `1`, comme avant.
3. Le `count()` initial est conservé : il sert l'ordre des contrôles (une table non vide refuse avant les mots de passe) ; le recomptage dans la transaction ne le remplace pas, il ne sert que la course.
4. `insert` reste dans l'interface (tests, mocks) ; il n'a plus de consommateur de production (dette).

**Alternatives écartées.**
- **Transaction différée** (lire puis écrire) : la perdante échoue en `database is locked` (code `1`) dès que les deux instances lisent avant que l'une écrive ; sondé, 15 essais sur 15 avec une fenêtre élargie.
- **Attraper la violation d'unicité et la traduire en « perdante »** : écarte le message `UNIQUE` mais laisse un compte partiel possible après un arrêt brutal entre deux `insert` ; ne tient pas le tout ou rien.
- **Hacher dans la transaction** : tient le verrou pendant onze hachages au coût configuré (jusqu'à 31), sans bénéfice observable.
- **Une interface d'écriture propre au seed** (`authentication/` ne dépendrait pas de `insertAllIfEmpty`) : plus propre, plus large que ce `fix` ; consignée en dette.

**Conséquences.**
- Comportement observable : CA-3 et CA-7 tenus par le code (voir `DEBTS.md` pour ce qui est prouvé et non prouvé) ; aucun autre refus ni sortie ne change.
- **Hors périmètre, non décidé** : l'attente du verrou au-delà du délai de la base (5 s) : sondée, le seed sort en code `1` avec `User seeding failed: database is locked` ; aucun code dédié, aucun test (« À challenger (a) » de la décision #77, dette).
- Les mocks de `UserRepository` d'`authentication/` déclarent la nouvelle méthode (changement de type seulement).
- À challenger : le choix de l'`immediate` n'est tué par aucun test committé, seulement par la sonde de course à fenêtre élargie ; le `test(seed)` de la course doit le tuer. La perdante qui attend le verrou affiche la ligne du CA-7 après l'attente (jusqu'à 5 s) : sans conséquence observable pour la spec.


## #79 — La ligne de la perdante d'une course n'est normative que par son sens (pas d'égalité mot à mot avec celle d'un second lancement) ; l'existence de la table après un arrêt qui n'a rien laissé n'est pas imposée (constat reporté)

*`docs(specs): settle the skipped-seed line of a lost race and the table left by a killed seed` — US-002 (CA-3, CA-7). Solde les trous de CDC T1 et T10 consignés par `DEBTS.md` après le `test(seed)` de la course ; les décisions #1 à #78 ne sont pas modifiées.*

**Contexte.** Le CA-7 (décision #77) dit que la perdante d'une course « affiche cette même ligne » que le seed lancé sur une table non vide, alors que la décision #66 ne rend normatif que le sens de cette ligne : le CDC ne disait pas si l'égalité mot à mot était exigée (T1). Le CA-3 dit que la table contient « les onze comptes ou aucun » après un arrêt brutal, sans dire si la table `T_USER_USR` doit exister quand l'arrêt tombe avant tout compte (T10).

Sondes du 2026-11-21, hors dépôt (`/tmp/probe79`, rien de committé), Linux, Node 22.23.5 (le dépôt demande Node 26), root, `BCRYPT_COST=4`, `tsx src/seed.ts`, base neuve, `SIGKILL` : juste avant la création de la table, code 137, fichier de base présent **sans table** ; juste après la création, code 137, **table présente et vide** ; juste après le premier `INSERT` de l'écriture (module préchargé du `test(seed)`), code 137, table présente, **zéro compte**. Après chacun des deux premiers arrêts, un relancement crée les onze comptes (code `0`, ligne du CA-1).

**Décision.**
1. **T1, sur choix d'Olivier (2026-11-21)** : seul le **sens** de la ligne de la perdante est normatif, comme pour la ligne du CA-7 (décision #66) : une ligne sur la sortie standard qui dit qu'aucun compte n'a été créé parce que la table n'est pas vide. Le texte exact n'est pas imposé, ni son égalité avec la ligne d'un second lancement, ni sa différence avec celle du gagnant. Écrit au CA-7 (« même sens, pas forcément même texte »).
2. **T10, sur choix d'Olivier (2026-11-21), constat reporté, pas une règle** : le CDC n'impose pas que la table `T_USER_USR` existe après un arrêt avant tout compte. Constaté : elle peut être absente (fichier de base sans table) ou présente et vide ; dans les deux cas elle ne porte aucun compte et le lancement suivant crée la table si elle manque (CA-9) puis les onze comptes (CA-1). Écrit au CA-3.
3. **Aucun comportement ne change** : ni le code, ni un test, ni un diagramme. Aucun CA n'est ajouté.

**Alternatives écartées.**
- **Égalité mot à mot de la ligne de la perdante avec celle d'un second lancement** : écartée, elle ferait de l'exemple non normatif du CA-7 une règle de texte que la décision #66 a refusée.
- **Imposer que la table existe après un arrêt** : écartée, elle fige un moment de création de la table (à l'instanciation du repository, hors de la transaction d'écriture) que rien d'observable ne distingue de l'autre issue, pour le seul administrateur qui relance le seed.

**Conséquences.**
- `DEBTS.md` : les lignes T1 et T10 sont soldées et supprimées ; une ligne consigne que les deux issues de T10 ne sont pas assertées (le module préchargé ne sait pas arrêter le processus avant ou juste après la création de la table).
- Condition de réouverture : une exigence de message sur la perdante (par exemple un outil qui lirait la ligne), ou un consommateur qui lirait la table après un arrêt.
- À challenger : (a) les sondes sont sur Linux, Node 22, root, une machine, disque local ; non jouées sous Windows ni sur un disque réseau ; (b) « même sens » reste un jugement : aucun test ne peut le prouver mot à mot, comme pour la ligne du CA-7 (dette existante, décision #66).


## #80 — Ce que rend le seed quand son écriture n'obtient pas le verrou d'écriture de la base dans le délai n'est pas imposé (constat reporté)

*`docs(specs): settle what the seed returns when it cannot get the write lock` — US-002 (CA-7, étape 7 du flux). Solde « À challenger (a) » de la décision #77, consigné par la décision #78 et par `DEBTS.md` ; les décisions #1 à #79 ne sont pas modifiées.*

**Contexte.** La décision #77 garantit le tout ou rien et la perdante d'une course en code `0`, mais le CDC ne disait rien du cas où l'écriture du seed n'obtient pas le verrou d'écriture de la base dans le délai de celle-ci (`better-sqlite3`, 5 s par défaut). La décision #78 l'a laissé hors périmètre. Ce cas n'est pas la course : l'autre processus qui tient le verrou n'est pas forcément un seed gagnant, donc il n'y a pas de « perdante » au sens du CA-7.

Sondes du 2026-11-21, hors dépôt (`/tmp/probe_lock`, rien de committé), Linux, Node 22.23.5 (le dépôt demande Node 26), root, `BCRYPT_COST=4`, `tsx src/seed.ts`, base jetable dont la table `T_USER_USR` existe et est vide, un second processus Node qui tient `BEGIN IMMEDIATE` : verrou tenu 10 s, trois essais : code `1`, sortie standard vide, sortie d'erreur `User seeding failed: database is locked`, table vide, 5,59 s et 5,61 s au total (démarrage de `tsx` compris, environ 0,5 s sans verrou) pour deux d'entre eux, 7,9 s pour le premier, à froid ; verrou tenu 3 s, relâché avant la fin du délai : code `0`, ligne de succès du CA-1, sortie d'erreur vide, onze comptes, 3,0 s ; verrou tenu 9 s : code `1`, même sortie d'erreur, 5,5 s, table vide.

**Décision.**
1. **Sur choix d'Olivier (2026-11-21), constat reporté, pas une règle** : le CDC n'impose pas ce que rend le seed quand son écriture n'obtient pas le verrou d'écriture dans le délai de la base. Constaté : il attend, puis sort en code `1`, sortie standard vide, sortie d'erreur `User seeding failed: database is locked`, aucun compte écrit ; si le verrou est relâché avant la fin du délai, il réussit normalement. Écrit au CA-7 (à côté de la course) et à l'étape 7 du flux.
2. Le texte exact, la durée de l'attente et la cause sont ceux du système et de la base et ne sont pas imposés ; seul le préfixe `User seeding failed: ` suit la convention des autres refus (CA-4, CA-6, CA-8 et CA-9).
3. **Aucun comportement ne change** : ni le code, ni un test, ni un diagramme. Aucun CA n'est ajouté.

**Alternatives écartées.**
- **Imposer le code `1` et le message** : écartée, elle figerait le texte et le délai de la base, que rien n'impose à un administrateur qui relance le seed.
- **Faire du verrou tenu par un autre processus un cas du CA-7 (code `0`, ligne « ignoré »)** : écartée, le CA-7 décrit une table qui porte des comptes ; ici la table est vide et rien n'a été écrit, une sortie en code `0` annoncerait un état que le seed n'a pas atteint.
- **Un code ou un message dédié** : écartée, aucun besoin exprimé ; elle ajouterait une règle à tenir par le code et par un test.

**Conséquences.**
- `DEBTS.md` : la ligne de l'attente du verrou est soldée côté spec et supprimée ; une ligne consigne que ce constat n'est asserté par aucun test (`test(seed)` d'un verrou tenu par un autre processus, facultatif).
- `ETAT-DES-LIEUX-socle-hub.md` : la « Limite dite » de la section US-002 renvoie au CA-7 et à la décision #80 au lieu de la dette.
- Condition de réouverture : une exigence de message ou de délai sur ce refus (par exemple un orchestrateur qui relance le seed et qui lirait la sortie), ou un moteur de base dont le délai ne serait pas celui de `better-sqlite3`.
- À challenger : (a) sondes sur Linux, Node 22, root, une machine, disque local, mode de journal par défaut ; non jouées sous Windows ni sur un disque réseau, où le verrouillage SQLite se comporte autrement ; (b) le délai de 5 s est celui de `better-sqlite3` aujourd'hui ; une mise à jour de la bibliothèque ou un réglage du délai le changerait sans changer le constat de la spec ; (c) le verrou n'a été tenu que par `BEGIN IMMEDIATE` sur une table existante : un verrou exclusif, une base dont la table est à créer, ou un verrou tenu pendant la lecture initiale de la table ne sont pas sondés.


## #81 — US-003 n'exige que le contenu et le niveau des logs de connexion (CA-14, CA-15), pas leur format ; le format est celui d'US-022

*`docs(specs): require only the content of the login logs of US-003, not their format` — US-003 (CA-14, CA-15, section « Logging structuré », diagramme de flux), renvoi à US-022 (CA-6 à CA-8). Les décisions #1 à #80 ne sont pas modifiées.*

**Contexte.** US-003 CA-14 et CA-15 demandaient un « log structuré JSON » avec `timestamp`, et sa section « Logging structuré » donnait deux exemples (`timestamp` ISO, `level` en chaîne, `event` `LOGIN_SUCCESS` / `LOGIN_FAILURE`). Ce format est celui que définit US-022 (CA-6 : `timestamp`, `level`, `event` ; CA-7 : ISO 8601 UTC avec millisecondes ; CA-8 : `level` en chaîne), pour toute entrée de log. US-022 n'est pas implémentée : `src/` ne contient aucun logger singleton. Le code de `token-route.ts` écrit `request.log.warn` et `request.log.info` avec `{ username, ip }`, donc le format natif de pino (niveau numérique, `time`, `msg`, pas d'`event`). US-003 exigeait donc un format que seule US-022 peut produire : un test de CA-14 ou CA-15 ne pouvait pas être écrit sans inventer ce format ici.

**Décision.**
1. **Sur choix d'Olivier (2026-11-21)** : CA-14 et CA-15 n'exigent que le **contenu** et le **niveau** : une ligne de log portant le `username` (celui tenté pour un échec) et l'adresse IP de la requête, au niveau `INFO` pour une connexion réussie, `WARN` pour une connexion échouée. `timestamp` sort des deux CA.
2. La **forme** de la ligne (champs `timestamp`, `level`, `event`, représentation du niveau, ISO 8601) relève d'US-022, qui s'applique à toute entrée de log, celles-ci comprises. US-003 le dit sous les deux CA.
3. Les exemples JSON de la section « Logging structuré » deviennent des exemples **non normatifs** du format d'US-022 (renvoi à ses CA-6 à CA-8). Le diagramme de flux de US-003 ne nomme plus `LOGIN_SUCCESS` / `LOGIN_FAILURE` ni `timestamp` ; la ligne « Périmètre » de la section est reformulée de même.
4. **Aucun comportement ne change** : ni le code, ni un test. Aucun CA n'est ajouté ni retiré.

**Alternatives écartées.**
- **Garder l'exigence de format dans US-003** : écartée, elle est impossible à tenir avant US-022 et obligerait un test de CA-14 / CA-15 à figer un format qui n'est pas le sien (ou à rester rouge jusqu'à US-022).
- **Différer CA-14 et CA-15 à US-022** : écartée, le contenu et le niveau (`username`, IP, `INFO` / `WARN`) sont observables et testables dès maintenant ; les différer laisserait deux CA d'US-003 sans preuve pour une raison qui ne concerne que la forme.

**Conséquences.**
- `DEBTS.md` : la ligne des logs de CA-14 et CA-15 dit que le CDC n'exige plus que le contenu et le niveau ; le pas `test(authentication)` les prouvera sans asserter le format. La dette n'est pas soldée.
- Quand US-022 sera implémentée, le format des deux lignes suivra US-022 sans changer US-003 ; les tests de contenu de CA-14 et CA-15 ne devront pas dépendre du format (champs lus par leur contenu, pas par la forme de la ligne).
- `ETAT-DES-LIEUX-socle-hub.md` : aucun passage n'est devenu faux (il constate l'absence de test sur ces logs), non modifié.
- Condition de réouverture : une exigence d'exploitation qui imposerait le format des logs de connexion avant US-022 (par exemple un outil qui les lirait), ou une évolution d'US-022 qui exclurait ces lignes de CA-6 à CA-8.
- À challenger : (a) « une ligne de log porte le `username` et l'IP » laisse ouverte la forme de ces champs (un champ nommé, ou le texte du message) tant que US-022 n'est pas là : un test de contenu devra choisir un moyen de lire ces valeurs sans figer la forme ; (b) le diagramme de flux d'US-003 écrit toujours « > 5 req/min » alors que CA-13 dit 100 req/min : écart préexistant, non traité ici ; (c) le diagramme `US-003-authentication-token.png` a été régénéré avec `mmdc` sous Linux, pas sous la machine d'Olivier : la mise en page a pu bouger de quelques pixels.


## #82 — Un `Content-Type` absent ou vide est un type non conforme sur toute route avec corps ; `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`, corps natif (#11), corps vide ou non

*`docs(specs): settle what POST /api/v1/token answers when the Content-Type header is absent` — US-003 (CA-7), `SECURITE-TRANSVERSALE.md` (tableau « Content-Type obligatoire », CA-ContentType), `error-codes.md` (ligne du `415`). Solde la dette « `POST /api/v1/token` sans `Content-Type` » de `DEBTS.md` côté spec ; les décisions #1 à #81 ne sont pas modifiées.*

**Contexte.** US-003 CA-7 dit « le `Content-Type` doit être `application/json` », sinon `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`. Le CDC ne disait pas si l'absence d'en-tête relevait de ce CA. Le `fix(authentication)` du 2026-11-21 (`text/plain`, CA-7) l'a relevé sans le trancher. Constats du 2026-11-21 (sondes `app.inject` jetables des sessions précédentes et du cadrage, hors dépôt, rien de committé ; non rejouées dans cette session, qui n'a pas pu installer les dépendances) : sur Fastify nu, un `POST` avec corps et sans `Content-Type` répond `415` ; un `Content-Type` présent mais vide répond `415`, comportement natif ; sur le plugin de `POST /api/v1/token`, un `POST` sans corps et sans `Content-Type` répond `400 FST_ERR_VALIDATION` (« body must be object »).

**Décision.**
1. **Sur choix d'Olivier (2026-11-21)** : un `Content-Type` absent est un type non conforme. Un `POST` sans `Content-Type` répond `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`, que le corps soit vide ou non.
2. Un `Content-Type` présent mais vide est traité comme l'absence : même réponse `415`, avec ou sans corps.
3. La règle est **transversale** : elle vaut pour toute route avec corps (`POST`, `PUT`, `PATCH`). `GET` et `DELETE` ignorent toujours le `Content-Type`. Écrite dans `SECURITE-TRANSVERSALE.md` (tableau et CA-ContentType), reprise par une phrase au CA-7 d'US-003 ; `error-codes.md` dit « incorrect ou absent » sur la ligne du `415`.
4. Le corps de la réponse reste le corps natif de Fastify (décision #11).
5. **Aucun CA n'est ajouté, retiré ni renuméroté.** Aucun comportement ne change par cette session : ni le code, ni un test.

**Alternatives écartées.**
- **Traiter l'absence comme `application/json`** : écartée, CA-7 dit « doit être `application/json` » ; une requête sans en-tête ne le déclare pas, et le code natif de Fastify la refuse déjà quand elle porte un corps.
- **Distinguer l'absence de l'en-tête vide** : écartée, aucun besoin exprimé, et le comportement natif les confond ; deux réponses obligeraient à tenir deux règles pour un même constat.
- **Limiter la règle à `POST /api/v1/token`** : écartée, la règle de `SECURITE-TRANSVERSALE.md` porte déjà sur toutes les routes avec corps ; une exception ici contredirait le tableau.
- **Une note « Écart connu » dans la spec** : écartée sur choix d'Olivier, l'écart du code est consigné en dette seulement.

**Conséquences.**
- Le code est conforme, sauf `POST /api/v1/token` sans corps et sans `Content-Type` : `400 FST_ERR_VALIDATION` aujourd'hui, au lieu de `415`. Un `fix(authentication)` à venir le corrige ; il solde la dette (pas de pas séparé).
- `DEBTS.md` : la ligne `POST /api/v1/token` sans `Content-Type` est remplacée par ce constat ; deux lignes consignent que la conformité à #82 n'est pas sondée sur les thèmes et les questions (`POST`, `PUT`, `PATCH` sans `Content-Type`).
- Condition de réouverture : un client légitime qui enverrait un `POST` sans `Content-Type` et qu'il faudrait accepter, ou un changement de Fastify qui modifierait le traitement natif de l'absence d'en-tête.
- À challenger : (a) les constats viennent de sondes d'autres sessions sur Fastify nu et sur le plugin des tokens (Linux, Node 22), pas sous Windows ni sur le hub assemblé, et cette session ne les a pas rejouées ; thèmes et questions ne sont pas sondés (`better-sqlite3` ne s'installe pas dans l'environnement de Claude) ; (b) US-004 CA-8 et US-007 CA-18 disent encore « Content-Type incorrect » : ils restent vrais, la règle transversale précise leur lecture, non modifiés ici ; (c) `application/json; charset=utf-8` accepté ou non, et l'ordre `405` contre `415`, restent hors CDC.


## #83 — Une erreur inattendue sur `POST /api/v1/token` est journalisée au niveau `ERROR`, avec l'erreur technique (message et pile) dans le log seulement ; le code actuel n'y est pas conforme

*`docs(specs): settle what POST /api/v1/token logs when it answers 500` — US-003 (CA-17), renvoi à `SECURITE-TRANSVERSALE.md` (« Erreurs serveur (500) ») et à US-022 (format des logs). Solde côté spec le point (4) de la dette « `500` de `POST /api/v1/token` : quatre points que les CDC ne fixent pas » ; les décisions #1 à #82 ne sont pas modifiées. Fait suite à #34, qui laissait « Non décidé : le `500` du token ».*

**Contexte.** US-003 CA-17 dit « Erreur serveur inattendue → `500 INTERNAL_SERVER_ERROR` (aucun détail technique exposé) » et ne dit rien du journal. `SECURITE-TRANSVERSALE.md` (« Erreurs serveur ») veut les détails techniques « uniquement dans les logs serveur » ; son exemple `UNHANDLED_EXCEPTION` est non normatif. Le format des logs relève d'US-022 (CA-6 à CA-8), pas d'US-003 (décision #81 pour CA-14 et CA-15). Le code : `setErrorHandler` de `token-route.ts` répond le `500` standard à trois champs (#34) mais ne journalise rien, alors que `theme-route.ts` et `question-route.ts` appellent `reply.log.error(error)`. Le détail technique n'est donc ni exposé, ni tracé.

**Décision.**
1. **Sur choix d'Olivier (2026-11-22)** : une erreur inattendue sur `POST /api/v1/token` est journalisée au niveau `ERROR`, comme sur les thèmes et les questions.
2. **Contenu** : la ligne de log porte l'erreur technique (message et pile). Ces détails ne figurent que dans le log serveur, jamais dans la réponse, qui reste le `500` standard à trois champs (#34).
3. **Niveau** : `ERROR`.
4. Comme CA-14 et CA-15 (#81), CA-17 n'exige que le contenu et le niveau. La **forme** de la ligne (champs, événement, horodatage) relève d'US-022 ; US-003 ne l'exige pas. Rien d'autre n'est exigé : ni `username`, ni adresse IP, ni nom d'événement.
5. Écrit dans une note sous le tableau « Sécurité et transversalité » d'US-003, et dans la cellule du CA-17. **Aucun CA n'est ajouté, retiré ni renuméroté.**

**Alternatives écartées.**
- **Ne rien exiger du journal** (état actuel) : écartée, le `500` serait muet côté serveur, donc inexploitable, alors que `SECURITE-TRANSVERSALE.md` place les détails dans les logs.
- **Exiger aussi `username`, adresse IP ou un nom d'événement** : écartée, rien dans les CDC ne les demande pour une erreur inattendue (la requête a pu échouer avant toute lecture du body) ; l'événement et la forme sont ceux d'US-022.
- **Exiger le format de l'exemple `UNHANDLED_EXCEPTION`** : écartée, exemple non normatif, forme d'US-022.

**Conséquences.**
- Le code **n'est pas conforme** : le `500` de `token-route.ts` ne journalise pas l'erreur. Un `fix(authentication)` suit (test né rouge sur assertion : une ligne de niveau `error` capturée porte l'erreur, la réponse ne contient ni message ni pile). Il passera par deux agents et un smoke test.
- `DEBTS.md` : la ligne « l'erreur du `500` n'est pas journalisée » devient la dette du code, conforme au CDC décidé ; le point (4) de la ligne « quatre points » est retiré, les points (1) à (3) restent non tranchés.
- Condition de réouverture : US-022 livrée (le log du `500` suivra sa forme sans changer US-003), ou une exigence d'exploitation qui demanderait d'autres champs (`username`, IP, `correlation_id`).
- À challenger : (a) « message et pile » est ma lecture de « détails techniques » (`SECURITE-TRANSVERSALE.md` cite stack trace, message SQL, chemins internes, sans définir le contenu du log) ; (b) `username` et IP auraient pu aider à relier un `500` à une connexion, non ajoutés (aucun texte ne les demande) ; (c) « erreur inattendue » est, dans le code, toute erreur qui n'est pas un statut 4xx : le CA ne le dit pas autrement.


---

## #84 — `POST /api/v1/token` juge une requête dans un ordre fixe : limite de débit, méthode ou `Content-Type`, JSON, type, champ manquant, champ inconnu, identifiants

*`docs(specs): settle the order of the checks on POST /api/v1/token` — US-003 (CA-6, CA-7, CA-9 à CA-13, CA-16), diagrammes de flux et de séquence d'US-003. Solde la dette « Diagrammes d'US-003 : ordre des contrôles non identique… » et la ligne « `UNKNOWN_FIELDS` prime sur un champ manquant… » ; les décisions #1 à #83 ne sont pas modifiées (#9 et #10 restent celles des questions).*

**Contexte.** Une requête peut cumuler plusieurs erreurs, une réponse ne porte qu'un code. Les deux diagrammes d'US-003 divergeaient : le flux plaçait le rate limit en premier puis les champs inconnus avant les champs manquants (comme le code), la séquence plaçait `Content-Type`, `405`, rate limit, puis les champs manquants avant les inconnus (comme #9). Aucun CDC ne fixait l'ordre, et le code laissait un champ mal typé au corps natif de Fastify. `SECURITE-TRANSVERSALE.md` dit déjà que le `429` s'applique « y compris sur une méthode non supportée ».

**Décision.**
1. **Sur choix d'Olivier (2026-11-22)** : un champ manquant ou vide est signalé avant un champ inconnu (`400 VALIDATION_ERROR` avant `400 UNKNOWN_FIELDS`), comme #9 pour les questions et pour la même raison : une donnée manquante est prioritaire.
2. **Sur choix d'Olivier** : le `429` passe avant le `405` et le `415`. Toute requête compte dans la limite, y compris celle qui sera refusée plus loin. Le `405` (méthode autre que `POST`) et le `415` (`POST`) ne se cumulent jamais.
3. **Sur choix d'Olivier** : un champ `username` ou `password` présent mais qui n'est pas une chaîne répond `400 VALIDATION_ERROR`, avant le manquant et l'inconnu, comme #10.
4. **Sur choix d'Olivier** : l'ordre complet est inscrit dans un tableau « Ordre des contrôles » d'US-003 et dans les deux diagrammes (images régénérées) : 1 limite de débit ; 2 méthode ou `Content-Type` ; 3 JSON ; 4 type ; 5 manquant ou vide ; 6 inconnu ; 7 identifiants. Le JSON précède les champs parce qu'il faut un body lu pour juger ses champs : ordre non discuté, imposé par la lecture.
5. **Aucun CA n'est ajouté, retiré ni renuméroté.** Le texte du message de `VALIDATION_ERROR` quand les deux champs sont en échec n'est pas tranché ici.

**Alternatives écartées.**
- **L'inconnu avant le manquant** (état du code et du diagramme de flux) : écartée, divergerait de #9 sans raison métier consignée.
- **Ne fixer aucun ordre** (constat reporté) : écartée, un client ne saurait pas quelle erreur il obtient en premier et les deux diagrammes continueraient de se contredire.
- **Le `415` avant le `429`** : écartée, contredirait le CDC (le `429` s'applique à toutes les routes) et le code ; une requête au `Content-Type` invalide ne serait pas comptée.
- **Laisser le champ mal typé en corps natif, ou le placer après le manquant** : écartées, une seule forme de `400` pour ce cas, et l'ordre complet d'US-005 (#10, type d'abord) vaut aussi ici.

**Conséquences.**
- Le code **n'est pas conforme** sur deux points : `{ "username": "a", "foo": 1 }` répond `UNKNOWN_FIELDS` (attendu : `VALIDATION_ERROR`), `{ "username": 42, "password": "x" }` répond le corps natif de Fastify (attendu : `400 VALIDATION_ERROR`). Le reste de l'ordre est conforme d'après la lecture du code (non rejoué : cette session ne change aucun comportement). Un `fix(authentication)` suit, avec deux agents et un smoke test.
- `DEBTS.md` : les deux lignes sur l'ordre sont soldées côté spec ; une ligne consigne l'écart du code ; la ligne sur le message à deux champs manquants est mise à jour (le type est tranché, le body qui n'est pas un objet reste non fixé).
- Condition de réouverture : un client qui exigerait `UNKNOWN_FIELDS` d'abord, ou la migration des thèmes et des questions vers un ordre commun.
- À challenger : (a) l'ordre 4, 5, 6 repose sur l'analogie avec les questions (#9, #10) : les thèmes ont un ordre propre qui n'a pas été relu ; (b) le `429` compte les requêtes refusées plus loin : cela ouvre aux clients malformés un moyen d'épuiser leur propre quota, voulu par « toutes les routes » mais non discuté pour le `415` ; (c) « le code est conforme sur le reste » vient de la lecture de `token-route.ts`, pas d'une sonde rejouée.


---

## #85 — Les `400 VALIDATION_ERROR` de `POST /api/v1/token` ont un message normatif et ne nomment qu'un champ, `username` avant `password` ; un corps JSON qui n'est pas un objet y répond aussi

*`docs(specs): settle the message POST /api/v1/token answers when both fields are missing` — US-003 (CA-9, CA-10, tableau « Ordre des contrôles »). Précise #84 sur le texte des réponses ; #9, #10 et #84 ne sont pas modifiées.*

**Contexte.** #84 fixe l'ordre des contrôles et le code `VALIDATION_ERROR`, mais aucun CDC ne fixait le texte des messages ni le champ nommé quand plusieurs sont en échec. Le code répond `Username is required.` / `Password is required.` (libellés écrits par le code, jamais décidés) et ne nomme que `username` quand les deux manquent ; la dette affirmait à tort que les questions nomment tous les champs manquants : `rejectMissingFields` utilise `find` et n'en nomme qu'un. Un champ mal typé et un corps JSON qui n'est pas un objet répondent le corps natif de Fastify (`FST_ERR_VALIDATION`).

**Décision.**
1. **Sur choix d'Olivier (2026-11-22)** : une réponse `VALIDATION_ERROR` ne nomme qu'un champ ; si `username` et `password` sont tous deux manquants ou vides, c'est `username`, sans mentionner `password` (comme #10).
2. **Sur choix d'Olivier** : les messages sont normatifs mot à mot : `Username is required.`, `Password is required.`.
3. **Sur choix d'Olivier** : un corps JSON valide qui n'est pas un objet (`null`, tableau, chaîne, nombre, booléen) répond `400 VALIDATION_ERROR` au corps standard, message `Request body must be a JSON object.`, au rang 4 de #84.
4. **Sur choix d'Olivier** : un champ présent mais qui n'est pas une chaîne répond `Username must be a string.` ou `Password must be a string.`, `username` avant `password`.
5. Écrit dans les cellules de CA-9 et CA-10, le tableau « Ordre des contrôles » et une section « Messages de `VALIDATION_ERROR` » d'US-003. **Aucun CA n'est ajouté, retiré ni renuméroté.**

**Alternatives écartées.**
- **Nommer les deux champs dans un message** : écartée, diverge de #10 et des questions, change le code.
- **Seul le code normatif, ou seul le champ nommé** : écartées, un test ne pourrait pas asserter le message.
- **Corps non objet laissé au corps natif de Fastify** : écartée, un seul format de `400` (corps standard à trois champs) pour toute la route.

**Conséquences.**
- Le code **n'est pas conforme** pour le champ mal typé et le corps non objet (corps natif de Fastify). Les messages de CA-9 et CA-10 et le champ nommé quand les deux manquent le sont déjà, mais aucun test ne les asserte. Un `fix(authentication)` suit (avec celui de #84 : un seul commit, deux agents et smoke test).
- `DEBTS.md` : la ligne « Le `VALIDATION_ERROR` de CA-9 et CA-10 ne nomme qu'un champ… » est soldée côté spec ; la ligne de l'écart de #84 reprend le champ mal typé et le corps non objet.
- Condition de réouverture : un client qui voudrait tous les champs fautifs dans une réponse, ou des messages localisés.
- À challenger : (a) `Request body must be a JSON object.` et les deux `must be a string.` sont mes libellés, validés par Olivier sans variante proposée ; (b) un corps non objet au rang 4 : un `null` n'est pas « un champ mal typé », c'est un choix de regroupement ; (c) l'état du code est lu dans `token-route.ts`, non rejoué ici (Node 26 absent).


## #86 — Sur `POST /api/v1/token`, un `username` ou un `password` à `null` compte comme manquant ; `error-codes.md` garde `INVALID_BODY` avec l'exception du token

*`docs(specs): settle null as a field value and align error-codes with the validation order on POST /api/v1/token` — US-003 (CA-9, CA-10, tableau « Ordre des contrôles », section « Messages de `VALIDATION_ERROR` »), `error-codes.md`. Précise #84 et #85 ; elles ne sont pas modifiées.*

**Contexte.** Le CDC ne disait pas si `{"username":null}` est un champ « mal typé » (rang 4) ou « manquant » (rang 5). Le code répond « mal typé » (`Username must be a string.`). La décision #22 traite déjà `null` comme absent au `PUT` d'une question. Par ailleurs `error-codes.md` (ligne 17) donnait `400 INVALID_BODY` pour un corps JSON non objet, alors que #85 impose `400 VALIDATION_ERROR` au token ; `INVALID_BODY` reste écrit par la route des questions et cité par US-008 (CA-14) et US-010 (CA-13). Enfin US-003 disait à la fois « `username` avant `password` » et « le type d'abord » : pour `{"password":42}`, la première donne `Username is required.`, la seconde `Password must be a string.`.

**Décision.**
1. **Sur choix d'Olivier (2026-11-22)** : une valeur `null` pour `username` ou `password` compte comme **manquante** : rang 5, `400 VALIDATION_ERROR`, `Username is required.` / `Password is required.` (comme #22). Le `null` du corps entier reste un corps non objet (rang 4, #85).
2. **Sur choix d'Olivier** : `error-codes.md` garde `INVALID_BODY` et note l'exception de `POST /api/v1/token` (`VALIDATION_ERROR`, #85) ; aucun code touché.
3. **Sur choix d'Olivier (arbitrage du 2026-11-22, « le type d'abord »)** : « `username` avant `password` » ne joue qu'entre deux champs en échec au **même** rang de l'ordre des contrôles ; entre rangs, l'ordre des contrôles prévaut (`{"password":42}` → `Password must be a string.`).
4. Écrit dans les cellules de CA-9 et CA-10, le tableau « Ordre des contrôles », la section « Messages de `VALIDATION_ERROR` » et les deux diagrammes d'US-003 (PNG regénérés), et dans `error-codes.md`. **Aucun CA n'est ajouté, retiré ni renuméroté.**

**Alternatives écartées.**
- **`null` mal typé** : écartée, diverge de #22, et `Username is required.` est le message le plus utile à un client qui envoie un champ vide.
- **Retirer `INVALID_BODY` du catalogue** : écartée pour cette session (touche la route des questions et deux CDC) ; consignée en dette avec sa condition de réouverture.

**Conséquences.**
- Le code **n'est pas conforme** pour `null` (il répond « mal typé »). Un `fix(authentication)` suit (deux agents et smoke test), avec le test des deux champs manquants (dette existante). `DEBTS.md` : les « trois points de CDC » sont soldés, une ligne d'écart de code et une ligne `INVALID_BODY` les remplacent ; le titre collé d'US-003 est corrigé.
- Condition de réouverture de 2 : voir la dette `INVALID_BODY`.
- À challenger : (a) `null` = manquant s'écarte du mot « présent » du rang 4 (« présent, non `null` ») ; (b) `{"username":null,"password":42}` répond `Password must be a string.` (rang 4 avant rang 5) : conséquence de #84, non demandée explicitement ; (c) les PNG sont regénérés avec `mmdc` côté Claude, relus à l'œil ; (d) l'état du code est lu dans `token-route.ts`, non rejoué (Node 26 absent).

---

## #87 — Le `null` d'un champ de `POST /api/v1/token` passe le schéma Ajv et se lit comme manquant dans le gestionnaire de la route

*`fix(authentication): treat null as a missing username or password on POST /api/v1/token` — `token-route.ts`. Choix d'implémentation, non observable ; le comportement est celui de #86.*

**Contexte.** Le schéma Ajv de la route type `username` et `password` en `string`, donc un `null` y produisait une violation de type (rang 4), alors que #86 en fait un champ manquant (rang 5).

**Décision.** Le schéma type les deux champs `['string', 'null']` : un `null` n'est plus une violation de type, et `minLength` ne vise que les chaînes. Le gestionnaire lit le `null` dans le corps (`isNull`) et le compte comme manquant au rang 5, que le schéma ait par ailleurs une violation (champ inconnu, rang 6, qui passe après) ou aucune. Le contrôle de type (rang 4) reste celui d'Ajv, donc un champ d'un autre type prime sur le `null` de l'autre champ (`{"username":null,"password":42}` → `Password must be a string.`).

**Alternatives écartées.**
- **Retirer le `null` du corps avant validation** : écartée, elle réécrit l'entrée pour une règle de lecture, et un `null` retiré devient un `required` Ajv, dont l'ordre avec le champ inconnu est déjà celui de #84 mais que le code ne distinguerait plus d'un champ réellement absent.

**Conséquences.** Le `null` est lu à deux endroits du gestionnaire (avec les violations, puis seul quand le schéma ne trouve rien) ; la lecture partage `isNull` et `sendValidationError`. Dette d'écart de code de #86 soldée.

---

## #88 — Un login inconnu sur `POST /api/v1/token` déclenche une comparaison bcrypt factice contre un hash bidon de coût 12 constant

*`fix(authentication): keep the response time constant for an unknown username on POST /api/v1/token` — `jwt-authentication-service.ts`. Choix d'implémentation, non observable : la réponse (`401 INVALID_CREDENTIALS`, message générique) ne change pas.*

**Contexte.** Le CDC (US-003, « Temps de réponse constant (timing attack) » ; `SECURITE-TRANSVERSALE.md`, « Timing attacks ») veut une comparaison bcrypt factice quand le login n'existe pas. `authenticate` rendait `undefined` sans appeler `hasher.compare`. Le CDC ne fixe ni le hash bidon ni son coût.

**Décision.**
1. Pour un login inconnu, `authenticate` appelle `hasher.compare(password, DUMMY_PASSWORD_HASH)`, ignore le résultat (même un `true` ne donne jamais un utilisateur) et rend `undefined`.
2. `DUMMY_PASSWORD_HASH` est une constante nommée : un vrai hash bcrypt valide de **coût 12** (défaut du seed, `BCRYPT_COST=12`), engendré à partir d'un mot de passe sans lien avec un compte réel. Un hash invalide ferait rendre `false` à `compare` sans payer le coût.
3. Preuve : un test observe l'appel (mot de passe fourni, hash qui satisfait `^$2[aby]$12$` + 53 caractères), un test vérifie que le résultat reste `undefined`, un test vérifie qu'un login connu ne déclenche qu'une comparaison, contre le hash de l'utilisateur. Aucune mesure de durée.

**Alternatives écartées.**
- **Lire le coût d'un vrai hash** (par exemple celui d'un compte existant) : écartée, elle couple le hash bidon à une ligne de la base, absente sur une base vide, et la lecture d'un compte réel est une fuite de plus.
- **Dériver le coût de `BCRYPT_COST`** : écartée pour cette session (touche l'injection de configuration dans le service) ; consignée en dette.
- **Mesurer la durée** : écartée, flaky et sans valeur de CDC.

**Conséquences.** Dette « Login inconnu : pas de comparaison bcrypt factice » soldée (supprimée) ; une dette sur le coût figé et la preuve non mesurée la remplace. Le test existant « Login inexistant » passait `{} as Hasher` : il passe désormais un hasher complet.
- À challenger : (a) le coût 12 constant est mon choix, validé en porte 1 mais divergent dès que `BCRYPT_COST` change ; (b) l'égalité de temps n'est pas mesurée ; (c) code lu et testé sous Node 22, Node 26 non vérifié en local.


## #89 — Un `Content-Type` JSON est lu sans tenir compte de la casse ; `charset=utf-8` est conforme, un paramètre inconnu est ignoré, un autre `charset` répond `415` ; règle transversale

*`docs(specs): specify how POST /api/v1/token treats the charset and the case of Content-Type` — US-003 (CA-7), `SECURITE-TRANSVERSALE.md` (tableau « Content-Type obligatoire »). Solde côté spec la dette « `application/json; charset=utf-8` et la casse du type non spécifiés » de `DEBTS.md` ; les décisions #1 à #88 ne sont pas modifiées (elle précise #82).*

**Contexte.** CA-7 et #82 ne disent rien d'un paramètre `charset`, de la casse du type ni d'un autre paramètre ; #82 laissait « `charset=utf-8` accepté ou non » hors CDC. Sonde du 2026-11-23 (jetable, hors dépôt, rien de committé ; Fastify 5.8.4 nu, `app.inject`, Linux, Node 22) : `application/json`, `application/json; charset=utf-8`, `Application/JSON`, `charset=UTF-8`, `; foo=bar`, `APPLICATION/JSON; CHARSET=UTF-8`, mais aussi `charset=iso-8859-1` et `charset=utf-16` répondent tous `200`. Le hub décode toujours en `utf-8`.

**Décision.** Toutes sur choix d'Olivier (2026-11-23) :
1. `application/json; charset=utf-8` est conforme : traité comme `application/json`.
2. La casse du type est ignorée : `Application/JSON` est conforme (un type de média est insensible à la casse, RFC 9110). Par cohérence, `charset=UTF-8` est conforme aussi.
3. Un `charset` autre qu'`utf-8` (`iso-8859-1`, `utf-16`…) est un type non conforme : `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`, corps natif (#11). Le hub décodant toujours en `utf-8`, accepter un autre `charset` mentirait sur le décodage.
4. Un paramètre inconnu (`; foo=bar`) est ignoré : seul `charset` est interprété.
5. La règle est **transversale** : toute route avec corps (`POST`, `PUT`, `PATCH`), comme #82. `GET` et `DELETE` ignorent toujours le `Content-Type`. Écrite dans `SECURITE-TRANSVERSALE.md`, reprise par une phrase au CA-7 d'US-003.
6. **Aucun CA n'est ajouté, retiré ni renuméroté.** Aucun code ni test ne change dans cette session.

**Alternatives écartées.**
- **Refuser `charset=utf-8` (valeur exacte seule)** : écartée, casserait des clients courants sans gain.
- **Casse exacte exigée** : écartée, contraire à la RFC 9110 et à la décision 1.
- **Accepter tout `charset` en l'ignorant** : écartée, un corps `iso-8859-1` serait décodé en `utf-8` et donnerait des caractères faux.
- **Refuser tout paramètre autre que `charset=utf-8`** : écartée, rejette un en-tête légitime sans gain de sécurité.
- **Limiter la règle à `POST /api/v1/token`** : écartée, deux règles pour le même en-tête selon la route.
- **S'en remettre au comportement natif de Fastify** : écartée pour le `charset`, qu'il accepte quelle que soit la valeur.

**Conséquences.**
- Écart code/CDC : un `charset` autre qu'`utf-8` répond `200` au lieu de `415`. Dette dans `DEBTS.md` (« Content-Type : un `charset` autre qu'`utf-8` est accepté »), soldée par un `fix(authentication)` puis un `test(authentication)` des cinq cas ; la dette « charset et casse non spécifiés » est remplacée par elle.
- Les routes des thèmes et des questions ne sont pas sondées : même dette, même fix s'il est posé pour toutes les routes.
- Condition de réouverture : un client légitime qui enverrait un autre `charset` et qu'il faudrait accepter, ou un changement de Fastify qui modifierait le traitement natif des paramètres.
- À challenger : (a) la sonde porte sur Fastify nu (version exacte `5.8.4`, la plage du projet est `^5.8.4`), pas sur le hub assemblé ni sous Windows ; (b) le refus d'un autre `charset` est un choix strict que l'on peut juger inutile pour un hub de LAN ; (c) la lecture sans casse de `charset=UTF-8` est ma déduction de la décision 2, non tranchée séparément ; (d) US-004 CA-8 et US-007 CA-18 disent encore « Content-Type incorrect » : vrais, non modifiés.

## #90 — Une méthode autre que `POST` sur `/api/v1/token` répond `405` avant la lecture du corps, quel que soit ce corps

*`docs(specs): specify the answer of a method other than POST on /api/v1/token when the JSON body is invalid or empty` — US-003 (CA-16, « Ordre des contrôles »). Précise #84 ; les décisions #1 à #89 ne sont pas modifiées.*

**Contexte.** CA-16 dit `405` pour une méthode non supportée, et l'ordre des contrôles de #84 met le `405` au rang 2, avant le `400 INVALID_JSON` du rang 3 ; mais son intitulé parle d'« une requête `POST /api/v1/token` ». Sonde du 2026-11-23 (jetable, hors dépôt, `server.inject` sur `QuizServer` assemblé) : `PUT` ou `DELETE` avec `application/json` et un corps invalide (`{bad`) ou vide répondent `400` natif de Fastify (`FST_ERR_CTP_INVALID_JSON_BODY`, `FST_ERR_CTP_EMPTY_JSON_BODY`), sans `Allow` ; `GET` et `PUT` avec un corps valide répondent `405`, `Allow: POST`. Trois lectures des CDC étaient en conflit : l'ordre des contrôles (`405` d'abord), `SECURITE-TRANSVERSALE.md` (`405` direct), la dette D (`INVALID_JSON` propre au `POST`).

**Décision.** Toutes sur choix d'Olivier (2026-11-23) :
1. Toute méthode autre que `POST` sur `/api/v1/token` répond `405 METHOD_NOT_ALLOWED`, `Allow: POST`, quel que soit son corps : JSON invalide, vide ou valide. Le corps n'est jamais jugé pour ces méthodes.
2. L'ordre de #84 est confirmé tel quel : le `405` et le `415` ne se cumulent jamais ; le `405` prime donc aussi sur un `Content-Type` non conforme d'une méthode autre que `POST`.
3. La règle ne vaut que pour le token. `themes/` et `questions/` ne sont pas tranchés : leur `405` est jugé après l'authentification (#31), cas différent à sonder avant de trancher.
4. **Aucun CA n'est ajouté, retiré ni renuméroté.** Aucun code ni test ne change dans cette session.

**Alternatives écartées.**
- **`400` d'abord** : écartée, contredit l'ordre des contrôles et fait répondre un `400` natif sans `Allow` à une route qui ne supporte pas la méthode.
- **Distinguer `GET` (corps jamais lu) des autres méthodes** : écartée, plus de cas sans bénéfice pour le client.
- **Règle transversale à toutes les routes** : écartée, le cas des routes protégées (`401` avant `405`, #31) n'est pas sondé.

**Conséquences.**
- Écart code/CDC : `PUT` et `DELETE` avec un corps JSON invalide ou vide répondent `400` natif au lieu de `405`. Dette dans `DEBTS.md`, soldée par un `fix(authentication)` puis ses tests.
- Condition de réouverture de la portée : une sonde de `themes/` et `questions/` avec une méthode non supportée et un corps invalide.
- À challenger : (a) la sonde porte sur Linux et Node 22, `better-sqlite3` non compilé ; (b) `PATCH` n'a pas été sondé, il est couvert par le principe « toute méthode autre que `POST` » ; (c) le `HEAD` et l'`OPTIONS` ne sont pas sondés avec un corps.


---

## #91 — Le `500` de `POST /api/v1/token` suit la décision #34 : corps exact à trois champs, message constant, `Content-Type` JSON

*`docs(specs): specify the body, headers and technical details of the 500 answer of POST /api/v1/token` — US-003 (CA-17), renvoi à `SECURITE-TRANSVERSALE.md` (« Erreurs serveur (500) »), `error-codes.md` et à la décision #34, qui laissait « Non décidé : le `500` du token ».*

**Contexte.** La décision #34 fixe le corps du `500` des thèmes et des questions, et laisse le token « non décidé ». CA-17 d'US-003 dit « aucun détail technique exposé » sans le définir ; seule l'annexe `SECURITE-TRANSVERSALE.md` le fait (pas de pile, pas de message SQL, pas de chemin interne). Aucun CDC ne fixe le `Content-Type` ni les en-têtes du `500`. Le smoke test du `500` du token (17 PASS, 0 FAIL) reposait sur des marqueurs heuristiques de l'agent de smoke test pour ces trois points, faute de CDC.

**Décision.** Sur choix d'Olivier (2026-11-23, trois questions, option recommandée à chacune) :
1. **Corps** : la décision #34 vaut pour `POST /api/v1/token`. Un `500` répond `{ "status": 500, "error": "INTERNAL_SERVER_ERROR", "message": "An unexpected error occurred. Please try again later." }`, comme les autres routes ; `correlation_id` arrive avec US-022 (#34).
2. **« Aucun détail technique exposé »** : CA-17 renvoie à `SECURITE-TRANSVERSALE.md` (pas de pile, pas de message SQL, pas de chemin interne) et le corps est **exactement** les trois champs ci-dessus, le `message` étant constant et jamais issu de l'erreur. Un corps différent, quel qu'en soit l'écart, est un écart au CDC : l'égalité du corps est assertable sans heuristique.
3. **En-têtes** : le `Content-Type` est de type `application/json` ; son paramètre `charset` n'est pas imposé. Aucun autre en-tête n'est exigé.

**Alternatives écartées.**
- **Corps propre au token** : écartée, exception à `error-codes.md` sans besoin observable.
- **Attendre US-022** : écartée, le corps à trois champs est déjà conforme tant qu'US-022 n'est pas livrée (#34).
- **Renvoi à l'annexe seul / liste élargie dans CA-17** : écartées, la première laisse des marqueurs heuristiques, la seconde est plus stricte que l'annexe et oblige à aligner les autres US.
- **`application/json; charset=utf-8` exact** : écartée, dépend du comportement actuel de Fastify.

**Conséquences.**
- **Aucun CA n'est ajouté, retiré ni renuméroté.** Une note est ajoutée à CA-17 d'US-003 ; aucun code ni test ne change dans cette session.
- Les tests existants du `500` du token (`token-route.test.ts`) assertent déjà le corps à trois champs ; le `Content-Type` n'y est pas asserté : à vérifier à la prochaine session `test(authentication)`, sans trou de spec.
- Le contenu du log du `500` (CA17-8, `err.message` / `err.stack`) reste une autre dette, hors de cette décision.
- À challenger en revue : « message constant, jamais issu de l'erreur » est une lecture de « aucun détail technique » (corps exact) ; aucun texte ne la dit tel quel.

## #92 — Une méthode non supportée sur une route protégée répond `401`, `403` ou `405` sans jamais juger le corps, quel que soit ce corps ; règle transversale

*`docs(specs): specify the 405 answer of themes and questions for an invalid body` — US-004 (CA-35), US-005 (CA-53), `SECURITE-TRANSVERSALE.md` (« Méthodes HTTP non supportées », annexe CA-MethodNotAllowed). Étend #90 (point 3 révisé) ; précise #31 ; les décisions #1 à #91 ne sont pas modifiées.*

**Contexte.** #90 a posé « `405` avant la lecture du corps » pour `/api/v1/token` seul, en laissant `themes/` et `questions/` à sonder (#90, point 3, condition de réouverture). Sonde du 2026-11-23 (jetable, hors dépôt, `server.inject` sur `QuizServer` assemblé, Linux, Node 22 ; 336 cas : `PATCH`, `OPTIONS`, `HEAD` sur `themes/`, `themes/:id`, `questions/`, `questions/:id`, quatre appelants : anonyme, token invalide, `buzzer`, `admin` ; sept corps). `PATCH` et `OPTIONS` avec `application/json` et un corps invalide, vide ou `charset=latin1` invalide répondent le `400 Bad Request` natif de Fastify, sans `Allow`, pour les quatre appelants (24 cas chacun) : un anonyme reçoit `400` au lieu de `401`, un `buzzer` en écriture `400` au lieu de `403`, un `admin` `400` au lieu de `405`. Les corps valides, `text/plain`, `application/xml` et sans `Content-Type` répondent `401`, `403` ou `405` conformes. `HEAD` répond conformément dans tous les cas, corps invalide compris.

**Décision.** Toutes sur choix d'Olivier (2026-11-23, trois questions, option recommandée à chacune) :
1. **Ordre** : pour une méthode non supportée sur une route protégée, `401` (token absent, invalide ou expiré), puis `403` (`buzzer`, méthode d'écriture), puis `405` avec `Allow`. Le corps n'est jamais jugé : JSON invalide, vide, `Content-Type` non conforme, `charset` autre qu'`utf-8` ou corps valide ne produisent ni `400` ni `415` et ne changent aucun de ces trois résultats. Un `400 INVALID_JSON` ou un `415` ne se rend que sur une méthode supportée par la ressource.
2. **Portée** : transversale, écrite dans `SECURITE-TRANSVERSALE.md` ; elle vaut pour toute route protégée, des US futures comprises. Le point 3 de #90 (« la règle ne vaut que pour le token ») est révisé : #90 pour le token (route publique, sans `401` ni `403`) et #92 pour les routes protégées forment une seule règle.
3. **Forme** : une note sur CA-35 (US-004) et sur CA-53 (US-005), un paragraphe et quatre exemples dans `SECURITE-TRANSVERSALE.md`. Aucun CA n'est ajouté.

**Alternatives écartées.**
- **`401`/`403` d'abord, puis `400` pour un corps invalide, `405` ensuite** : écartée, un `admin` apprendrait un `400` sur une route qui ne supporte pas la méthode, sans `Allow` ; même raisonnement que #90.
- **Ne rien changer, assumer le `400` natif** : écartée, contredit #31 pour l'anonyme et le `buzzer`.
- **Règle limitée à `themes/` et `questions/`, ou aux seuls CA-35 et CA-53** : écartées, chaque US future devrait re-trancher.
- **Un nouveau CA par US** : écartée, comme pour #90 ; la note suffit tant que le `fix` n'a pas besoin d'un CA numéroté.

**Conséquences.**
- **Aucun CA n'est ajouté, retiré ni renuméroté.** Aucun code ni test ne change dans cette session.
- Écart code/CDC : `PATCH` et `OPTIONS` avec un corps JSON invalide ou vide répondent `400` natif au lieu de `401`, `403` ou `405` sur `themes/` et `questions/` (le `PATCH` des questions n'existe pas encore, US-007, et suivra la règle). Dette dans `DEBTS.md`, soldée par un `fix` puis ses tests, sur le serveur assemblé.
- `HEAD` est déjà conforme à la sonde ; `HEAD` et `OPTIONS` avec un corps sur `/api/v1/token` restent non décidés (hors périmètre, dette conservée).
- À challenger : (a) la sonde porte sur Linux, Node 22, `better-sqlite3` non compilé, comme #90 ; (b) `POST`, `PUT` et `DELETE` supportés avec un corps JSON invalide répondent aussi le `400` natif sur `themes/` et `questions/` : CA propres à chaque US, hors de #92 (dette `INVALID_JSON`, non sondée) ; (c) l'URL à segment vide (`PATCH /api/v1/themes/`) reste muette dans le CDC ; (d) « corps jamais jugé » est étendu aux autres méthodes non listées (`TRACE`, `CONNECT`, méthodes inconnues) par le principe, non sondées.

---

## #93 — `HEAD` et `OPTIONS` sur `/api/v1/token` répondent `405` sans juger le corps ; un segment vide est un `:id` vide jugé comme un `:id` mal formé

*`docs(specs): specify the HEAD and OPTIONS answers of the token route and the empty-segment URL` — US-003 (CA-16), US-004 (CA-35), US-005 (CA-53), `SECURITE-TRANSVERSALE.md` (annexe CA-MethodNotAllowed). Précise #90 et #92 ; les décisions #1 à #92 ne sont pas modifiées.*

**Contexte.** #90 pose « toute méthode autre que `POST` » sur `/api/v1/token` : `405`, `Allow: POST`, corps jamais jugé ; #32 pose que `HEAD` n'est jamais supporté. #90 notait pourtant que `HEAD` et `OPTIONS` n'étaient pas sondés avec un corps. En réel (lecture de `routes/not-found-route.ts`) : le hook `onRequest` ne traite que `GET`, `POST`, `PUT`, `PATCH`, `DELETE` sur une URL publique, donc `OPTIONS` + `{bad` répond le `400` natif (constat du handoff du 2026-11-23, test témoin). Pour l'URL à segment vide, les CDC sont muets ; le catalogue de routes transforme déjà `:id` en `[^/]*`, et une sonde jetable sur Fastify seul (hors dépôt) montre que `GET /api/v1/themes/` correspond à la route `themes/:id` avec `id = ""`.

**Décision.** Toutes sur choix d'Olivier (2026-11-23, trois questions, option recommandée à chacune) :
1. **Token** : lecture littérale de #90. `HEAD` et `OPTIONS` sur `/api/v1/token`, avec ou sans corps (JSON invalide, vide ou valide), répondent `405 METHOD_NOT_ALLOWED`, `Allow: POST`. Pas de décision propre à `OPTIONS` : l'écart du réel est un écart code/CDC, pas un trou de CDC.
2. **Segment vide** : sur une ressource à identifiant, un segment vide est un `:id` vide, jugé comme un `:id` mal formé (#30). Méthode supportée par la route `/:id` : `400 INVALID_UUID`. Méthode non supportée : `401`, `403` ou `405` avec le `Allow` de la route `/:id`, dans l'ordre de #92. Ce n'est pas la collection.
3. **Forme** : comme #92. Une note sur CA-16 (US-003), CA-35 (US-004) et CA-53 (US-005), deux paragraphes dans `SECURITE-TRANSVERSALE.md`. Aucun CA n'est ajouté, retiré ni renuméroté.

**Alternatives écartées.**
- **Décision propre à `OPTIONS` (ex. `204`)** : écartée, contredit #32 et #90 sans bénéfice.
- **Segment vide = la collection** : écartée, demande un changement de routage et contredit le réel.
- **Segment vide = route inconnue (`404`)** : écartée, demande un changement de routage et une règle de plus à tester.
- **Nouveaux CA dédiés** : écartée, comme pour #90 et #92.

**Conséquences.**
- **Aucun CA n'est ajouté, retiré ni renuméroté.** Aucun code ni test ne change dans cette session.
- Écart code/CDC : `OPTIONS` + corps invalide sur le token répond le `400` natif. Dette dans `DEBTS.md`, soldée par un `fix(errors)` puis ses tests ; le test témoin de `server.test.ts` (qui épingle le `400` natif) devra être inversé.
- À challenger : (a) `HEAD` du token avec un corps non sondé sur le hub réel (Fastify ne lit pas le corps d'un `HEAD`, supposé) ; (b) `GET`, `PUT`, `DELETE` à segment vide non sondés sur le hub réel, seulement sur Fastify seul ; (c) `/api/v1/themes//` (deux segments vides) reste muet ; (d) `docs/shared/SECURITE-TRANSVERSALE.md` est une copie partagée : les autres dépôts devront la recevoir (à vérifier) ; (e) la sonde porte sur Linux et Node 22.

## #94 — Une `MAX_REQUESTS_PER_MINUTE` définie qui n'est pas un entier de 1 à 2147483647 empêche le hub de démarrer, la chaîne vide comprise ; ordre des refus : `JWT_*`, `PORT`, `MAX_REQUESTS_PER_MINUTE`, base de données

*`docs(specs): specify the answer to an invalid MAX_REQUESTS_PER_MINUTE` — US-003 (CA-13, nouveau CA-21), US-001 (CA-1, CA-7, CA-9, CA-10, périmètre), tableau des variables de `CONVENTIONS-TECHNIQUES.md`, `SECURITE-TRANSVERSALE.md` (rate limiting). Fait suite à la décision #39, qui ne portait que sur le nom, et à la décision #45 (`PORT`) dont elle reprend la forme ; l'ordre des contrôles des décisions #49, #55, #56, #57, #60 et #61 gagne une étape. Les décisions #1 à #93 ne sont pas modifiées.*

**Contexte.** Le CDC dit le nom (#39), le défaut `100` et ce qui se passe au-delà du plafond (US-003 CA-13, `SECURITE-TRANSVERSALE.md`), mais rien d'une valeur invalide. Le code lit `parseInt(process.env.MAX_REQUESTS_PER_MINUTE ?? "100")` (`common/process-environment.ts`) et passe le résultat à `@fastify/rate-limit` sans contrôle. Sondé le 2026-11-24 (sonde jetable non committée, hors dépôt) : Fastify seul, `@fastify/rate-limit` 10.3.0, Node 22.23.5 (le dépôt exige Node 26), `max` = `parseInt(<valeur>)` comme le code, huit `GET` d'une même adresse dans la minute, via `inject`. Constat, sans décision :

| Valeur | `max` reçu | Réponses des huit requêtes |
|---|---|---|
| chaîne vide, `abc` | `NaN` | huit `200` : plus aucune limite, sans erreur ni message |
| `8080abc` | `8080` | huit `200` (lue comme 8080) |
| `1.5` | `1` | `200` puis sept `429` (lue comme 1) |
| `0` | `0` | huit `429` : toute requête refusée, la première comprise |
| `-1` | `-1` | huit `200` : plus aucune limite |
| `+5`, ` 5` | `5` | cinq `200` puis `429` (lues comme 5) |
| `2147483648` | `2147483648` | huit `200` (acceptée comme plafond énorme) |

Une valeur mal écrite fait donc, selon sa forme, soit disparaître la limite sans le dire (vide, non numérique, négatif), soit refuser toutes les requêtes (`0`), soit être lue autrement que ce qui est écrit (`8080abc`, `1.5`, `+5`). Le plugin ne borne pas `max` à 2147483647 : cette borne est un choix, pas une contrainte du plugin. Précédents : `PORT` (US-001 CA-7, #45 et #46), `JWT_EXPIRATION` (US-003 CA-20) et `BCRYPT_COST` (US-002 CA-6).

**Décision.** Toutes sur choix d'Olivier (2026-11-24) :
1. **Valeur invalide** : toute valeur qui n'est pas un entier compris entre 1 et 2147483647 (maximum d'un entier signé de 32 bits).
2. **Réaction** : le hub refuse de démarrer, comme pour `PORT` (#45) et `JWT_*` (US-003 CA-19 et CA-20) : le serveur n'écoute sur aucun port, le processus se termine avec le code de sortie `1`, la console affiche un message qui nomme `MAX_REQUESTS_PER_MINUTE` et sa règle et ne reprend jamais la valeur (US-001 CA-7).
3. **Forme** : chiffres ASCII seulement, sans signe, sans espace ni tabulation, sans préfixe ni séparateur, comme `PORT`, `JWT_EXPIRATION` et `BCRYPT_COST`. Les zéros en tête sont acceptés (`0100` vaut 100). Refusés : `+5`, les espaces ou tabulations, `1.5`, `1e3`, `8080abc`, `0`, les négatifs, `2147483648`.
4. **Vide** : définie mais vide (`MAX_REQUESTS_PER_MINUTE=`), la valeur est refusée, comme `PORT` et à la différence de `JWT_EXPIRATION`. Absente, la variable vaut `100`, inchangé. Une valeur faite uniquement de blancs est refusée par la règle de forme, comme pour `PORT` : aucun blanc n'est ignoré (à la différence de `SQLITE_DB_PATH`, US-001 CA-10, dont les blancs de bordure sont retirés).
5. **Message** : il nomme `MAX_REQUESTS_PER_MINUTE` et la règle (entier de 1 à 2147483647 écrit en chiffres seulement), sans la valeur reçue. Le libellé exact est un choix de rédaction (voir Conséquences).
6. **Ordre des refus de démarrage** (une seule erreur rapportée à la fois) : `JWT_*`, puis `PORT`, puis `MAX_REQUESTS_PER_MINUTE`, puis la base de données (`SQLITE_DB_PATH`, puis l'ouverture).

**Alternatives écartées.**
- **Repli sur `100` avec un `WARN`** : écartée, le hub tournerait avec un plafond que l'administrateur n'a pas demandé, et un avertissement se perd dans la console.
- **Repli silencieux sur `100`** : écartée, c'est le défaut actuel sous une autre forme, sans aucun signal.
- **Forme sans zéro en tête** (`0100` refusée, comme `BCRYPT_COST`) : écartée, `PORT` accepte les zéros en tête et la variable lui ressemble ; `00`, qui vaut 0, reste refusé.
- **Toute écriture d'entier acceptée, signe `+` et espaces compris** : écartée, c'est la lecture de `parseInt` qui a produit les surprises du constat (`+5`, ` 5`, `8080abc`).
- **Vide vaut absente** (comme `JWT_EXPIRATION`) : écartée, Olivier veut que `MAX_REQUESTS_PER_MINUTE=` refuse, comme `PORT=`.
- **Autres positions dans l'ordre** (avant `PORT`, avant `JWT_*`, ou après la base) : écartées. `MAX_REQUESTS_PER_MINUTE` passe après `PORT` : les variables qui décident de l'écoute et des tokens d'abord, puis le plafond, puis tout ce qui touche à la base.

**Conséquences.**
- **Nouveau CA-21 dans US-003** (numéro libre suivant : CA-18 est retiré, CA-19 et CA-20 existent, aucun CA-21 ne l'était), avec une section de détail sur le modèle du CA-7 d'US-001. CA-13 renvoie au CA-21. Aucun autre CA n'est retiré ni renuméroté. Les passages d'US-001 qui énoncent l'ordre (CA-1, CA-7, CA-9, CA-10, périmètre) et le tableau des variables de `CONVENTIONS-TECHNIQUES.md` sont alignés ; `SECURITE-TRANSVERSALE.md` renvoie à la règle.
- **Rien n'est codé dans cette session** : aucun code, aucun test. Écart code/CDC jusqu'au `fix(environment)` qui suit, consigné dans `DEBTS.md` : un rouge par règle (vide, non numérique, `8080abc`, décimal, `0`, `2147483648`, `+5`, ` 5`, ordre des refus), smoke test requis puisque le comportement observable change.
- Choix de Claude, à challenger en revue : le libellé du message est un exemple, `Server starting failed: MAX_REQUESTS_PER_MINUTE must be an integer between 1 and 2147483647, written with digits only.`, aligné sur `PORT must be an integer between 1 and 65535.` et sur `JWT_EXPIRATION must be a strictly positive integer, in seconds.` (le préfixe est celui que le hub affiche déjà) ; la numérotation en CA-21 et la section de détail ; la formulation de la règle de forme reprend celle d'US-001 CA-7 ; la liste des valeurs refusées du CA-21 est celle de la décision, complétée de `5 ` (espace en fin) et des blancs seuls, qui découlent de la règle de forme.
- Non décidé, inchangé : ce que fait le seed d'une valeur invalide (la règle est écrite pour le hub ; le seed instancie `ProcessEnvironment`, qui lit la variable sans l'utiliser : un contrôle placé dans son constructeur le ferait refuser, ce que le CDC ne dit pas) ; une valeur écrite dans un `.env` du répertoire de travail (non prouvée sur le hub réel, voir `DEBTS.md`) ; `trustProxy` ; le câblage du `429` sur les thèmes et les questions ; `.env.example`, qui ne porte pas cette variable. Les diagrammes d'US-001 et d'US-003 (images) ne montrent pas ce refus.
- Dans le code, l'ordre `JWT_*`, `PORT`, `SQLITE_DB_PATH` puis la base est déjà celui de `createServer` (`index.ts`) ; `MAX_REQUESTS_PER_MINUTE` est lue dans le constructeur de `ProcessEnvironment`, qui contrôle déjà `SQLITE_DB_PATH` : le `fix(environment)` devra faire passer le contrôle du plafond avant celui de `SQLITE_DB_PATH`.
- `ETAT-DES-LIEUX-socle-hub.md` (audit daté) cite encore la valeur invalide comme dette non décidée : non touché.

## #95 — Le seed ignore `MAX_REQUESTS_PER_MINUTE`, quelle que soit sa valeur : elle n'a aucun effet sur lui

*`docs(specs): specify the seed's answer to an invalid MAX_REQUESTS_PER_MINUTE` — US-002 (nouveau CA-10, workflow, Périmètre), US-003 (CA-21, « Portée »), tableau des variables et paragraphe `.env` de `CONVENTIONS-TECHNIQUES.md`. Complète la décision #94, qui ne réglait que le hub et laissait le seed « non décidé ». Les décisions #1 à #94 ne sont pas modifiées.*

**Contexte.** La décision #94 (US-003 CA-21, « Portée ») dit que le refus d'une `MAX_REQUESTS_PER_MINUTE` invalide est celui du hub (`npm start`) et que le seed n'utilise pas cette variable ; ce qu'il fait d'une valeur invalide n'était pas décidé. US-002 est muet sur cette variable, et `CONVENTIONS-TECHNIQUES.md` dit que le `.env` est lu par le hub et par le seed. Constat du `fix(environment)` du 2026-11-24, sondé le même jour (sonde jetable hors dépôt, non committée ; seule `MAX_REQUESTS_PER_MINUTE=abc` change) : `src/seed.ts` instancie `ProcessEnvironment`, dont le constructeur contrôle maintenant `MAX_REQUESTS_PER_MINUTE` avant `SQLITE_DB_PATH`. Le seed refuse donc aujourd'hui une valeur invalide (code `1`, `User seeding failed: MAX_REQUESTS_PER_MINUTE must be an integer between 1 and 2147483647, written with digits only.` sur la sortie d'erreur, aucun fichier de base créé), alors qu'avant ce fix le même seed réussissait (`Seed terminé — 11 comptes créés.`, code `0`). C'est une conséquence constatée du fix, pas un choix. Précédent : `JWT_*`, que le seed ne contrôle pas (US-003 CA-19).

**Décision.** Sur choix d'Olivier (2026-11-24) : le seed **ignore** `MAX_REQUESTS_PER_MINUTE`. Quelle que soit sa valeur (absente, valide, chaîne vide, blancs seuls, `abc`, `0`, hors plage, etc.), elle n'a aucun effet sur le seed : il réussit ou échoue exactement comme si elle n'existait pas, avec les mêmes sorties et le même code de sortie. Même principe que `JWT_SECRET` et `JWT_EXPIRATION` (US-003 CA-19 : le seed ne refuse ni un secret JWT absent ni une durée invalide). Le refus d'une valeur invalide reste celui du hub, inchangé (#94). Raison : une variable que le seed n'emploie pas ne doit pas le faire échouer ; la décision rétablit le comportement d'avant le `fix(environment)`.

**Conséquences.**
- **Nouveau CA-10 dans US-002** (CA-5 est retiré, CA-1 à CA-9 existent, aucun CA-10 ne l'était), sur le procédé de CA-8 et CA-9 : une règle observable est un CA numéroté. Le workflow du seed et le Périmètre d'US-002 le citent. **US-003 CA-21, « Portée »** : « non décidé » est remplacé par la règle, avec renvoi à #95 ; aucun CA n'est ajouté ni renuméroté dans US-003. Le tableau des variables et le paragraphe `.env` de `CONVENTIONS-TECHNIQUES.md` disent que le seed ne lit pas la variable.
- **Le code n'est pas aligné** : tant que `seed.ts` instancie `ProcessEnvironment` dont le constructeur contrôle le plafond, le seed refuse encore une valeur invalide (écart code/CDC, consigné dans `DEBTS.md` : « décidé le 2026-11-24 (#95), non codé »). Session suivante proposée : `fix(seed)` ou `refactor(environment)` (sortir la lecture du plafond du constructeur de `ProcessEnvironment`, ou la lire à la demande), avec un test sur le seed réel (processus enfant, `MAX_REQUESTS_PER_MINUTE` invalide, mêmes sorties et même code que sans la variable) ; le comportement observable change, donc smoke test à prévoir.
- **Aucun code, aucun test** dans cette session.
- Choix de Claude, à challenger en revue : CA-10 en nouveau CA plutôt qu'en note datée ; la règle est écrite « comme si absente » (mêmes sorties, même code de sortie), y compris quand le seed échoue pour une autre cause (mot de passe, `BCRYPT_COST`, base) ; elle vaut aussi pour une valeur écrite dans un `.env`.
- `ETAT-DES-LIEUX-socle-hub.md` (audit daté) n'est pas touché, comme pour #94.


## #96 — Une URL inconnue est soumise à la limite de débit (`429` avant le `404`) ; un seul compteur commun par adresse IP pour toute l'API, et toute requête y compte quelle que soit sa réponse

*`docs(specs): specify the answer of an unknown route to the rate limit` — annexe `CA-RateLimit` et tableau de la route inconnue de `SECURITE-TRANSVERSALE.md`, US-003 (CA-13). Complète la décision #35, qui laissait le `429` sur route inconnue « non décidé », et lève le « compteur par plugin » que #37 laissait « non décidé, inchangé ». Les décisions #36 (`Retry-After: 60`) et #37 (corps du `429`) s'appliquent telles quelles et ne sont pas modifiées. Les décisions #1 à #95 ne sont pas modifiées.*

**Contexte.** La décision #35 écrit : « Non décidé : le rate limiting (`429`) sur une route inconnue (l'annexe l'impose à "toutes les routes", mais le middleware est aujourd'hui branché route par route) ». L'annexe `CA-RateLimit` demande 100 requêtes par minute et par adresse IP sur « toutes les routes », et aucun texte ne dit ce que répond une URL inconnue au-delà de la limite, ni si le compteur est commun à toute l'API. Le code soumet déjà la route inconnue à une limite (`routes/not-found-route.ts` : `setNotFoundHandler` avec `preHandler: app.rateLimit()`), mais chaque plugin (jetons, thèmes, questions, route inconnue) enregistre son propre `@fastify/rate-limit` et donc son propre compteur : un client peut dépasser 100 requêtes au total. Constaté le 2026-11-24 (smoke test du `fix(environment)`, `DEBTS.md`) : sur `/api/v1/token`, les `GET` (réponse `405`, compteur de la route inconnue) et les `POST` (compteur des jetons) ne partagent pas le leur. Le CDC était muet sur ce point.

**Décision.** Sur choix d'Olivier (2026-11-25) :
1. **Une URL inconnue est soumise à la limite de débit.** Au-delà de la limite, elle répond `429 RATE_LIMIT_EXCEEDED` (corps de #37, `Retry-After: 60` de #36) ; ce `429` passe avant le `404` de #35. En dessous de la limite, elle répond `404 NOT_FOUND` comme avant. Choix : « Oui, 429 standard » (option recommandée, acceptée).
2. **Un seul compteur commun par adresse IP pour toute l'API**, route inconnue comprise : c'est la lettre de l'annexe (« limite globale », « toutes les routes »). Un client ne peut pas dépasser la limite en répartissant ses requêtes entre les jetons, les thèmes, les questions et les URL inconnues. Le code actuel, qui compte par plugin, est un écart à corriger (voir Conséquences).
3. **Toute requête compte dans la limite commune, quelle que soit sa réponse** (`200`, `400`, `401`, `403`, `404`, `405`) ; le `429` passe avant tout autre contrôle ou réponse : il est rendu avant l'authentification (`401`), le contrôle de rôle (`403`), le `405`, le `404` et le jugement du corps. Cela vaut aussi pour la requête qui est refusée.

Laissés ouverts volontairement, non décidés ici : (a) `GET /health` (US-020) et `/ws` (US-009) dans ou hors de la limite commune ; (b) fenêtre d'une minute fixe ou glissante ; (c) `trustProxy` (adresse IP vue par le hub derrière un proxy). Écartées : un `404` même au-delà de la limite (une URL inconnue deviendrait un moyen d'envoyer des requêtes sans limite, contraire à « toutes les routes ») ; un compteur par plugin ou par famille de routes (contredit « limite globale » de l'annexe) ; ne compter que les requêtes réussies ou authentifiées (une salve de `401` ou de `404` échapperait à la limite, ce que l'annexe veut justement borner).

**Conséquences.**
- **Rien n'est codé, aucun test n'est écrit** dans cette session : documentation seule.
- **Annexe `SECURITE-TRANSVERSALE.md`** : `CA-RateLimit` (tableau et exemple), tableau de la route inconnue et ordre des contrôles d'une méthode non supportée disent les trois règles et renvoient à #96. US-003 CA-13 précise que le compteur de `/token` est le compteur commun. Les autres CA « Rate limiting (voir annexe CA-RateLimit) » renvoient à l'annexe et restent exacts.
- **Code en écart (point 2), consigné dans `DEBTS.md`** : un `feat` séparé, à écrire après cette session, remplace les quatre `@fastify/rate-limit` par plugin par un seul compteur à la racine de l'application, hooks hérités par tous les plugins. Test rouge attendu : sur le serveur assemblé, avec une limite basse (par exemple 3), un client d'une même adresse envoie une requête à une route des jetons, une à une route des thèmes, une à une URL inconnue, puis une quatrième à n'importe laquelle de ces trois familles : la quatrième doit répondre `429` ; aujourd'hui chaque plugin repart de zéro et elle répond `200` ou `404`. Compléments : trois requêtes `401`, `400`, `404` ou `405` (réponses non `2xx`) comptent, la quatrième répond `429` sans jamais produire son `401`, `400`, `404` ou `405` ; une seconde adresse garde son propre compteur ; le `429` garde `Retry-After: 60` et le corps de #37. Le `feat` change un comportement observable : smoke test à prévoir. Le test du point 1 sur le hub réel (trois requêtes `404` d'une même adresse, la quatrième `429`) passe déjà avec un compteur par plugin ; il peut s'écrire sans attendre le `feat`.
- **Écart déjà constaté, soldé par ce `feat`** : les `GET` en `405` et les `POST` de `/api/v1/token` ne partagent pas leur compteur (`DEBTS.md`) ; le point 3 le tranche : ils le partagent.
- `ETAT-DES-LIEUX-socle-hub.md` (audit daté) n'est pas touché : aucune de ses lignes ne devient fausse.
- Choix de Claude, à challenger en revue : (1) **découpage** : une seule décision pour les trois points, parce qu'ils se décident ensemble (le point 3 n'a de sens que dans le compteur commun du point 2, et le `429` avant `404` du point 1 en est le cas particulier) ; trois entrées auraient dispersé les renvois, #94 groupe de même plusieurs règles d'une même variable ; (2) « toute requête compte » est lu « une fois » : une requête consomme une unité de la limite commune, jamais deux, quel que soit le nombre de contrôles qu'elle traverse (le hook du `405` et le gestionnaire de route inconnue appellent chacun la limite) ; aucune décision ne le dit mot pour mot, et le `feat` devra l'éviter ; (3) « le `429` passe avant tout » est étendu au jugement du corps (`400 INVALID_JSON`, `415`), que les décisions #90 et #92 écartent déjà pour une méthode non supportée mais pas pour une méthode supportée ; (4) la mention de la règle de `/token` dans US-003 CA-13 est une clarification, pas un changement : le plafond de `/token` reste 100 par adresse ; (5) le test du point 1 est dit indépendant du `feat`, parce qu'il ne dépend que du compteur de la route inconnue.
- Points muets relevés en passant, non décidés : US-009 (CA-26) fixe pour les connexions WebSocket une limite propre de 15 tentatives par minute et par adresse IP, destruction de la socket sans `429` ; elle n'est pas un compteur de la limite commune et ne dit pas si une tentative `/ws` y compte aussi (point (a) ci-dessus).

---

## #97 — La limite de débit compte l'adresse de la connexion (`trustProxy` désactivé) ; sa fenêtre d'une minute est fixe, ouverte à la première requête, et un refus ne la prolonge pas

*`docs(specs): specify the trusted proxy and the window of the rate limit` — annexe `CA-RateLimit` de `SECURITE-TRANSVERSALE.md`, US-003 (CA-13), US-009 (note sur le reverse proxy). Lève les points (b) et (c) que la décision #96 laissait ouverts ; le point (a) (`/health` et `/ws`) reste ouvert. Les décisions #1 à #96 ne sont pas modifiées.*

**Contexte.** La décision #96 laisse ouvert : « (b) fenêtre d'une minute fixe ou glissante ; (c) `trustProxy` (adresse IP vue par le hub derrière un proxy) ». L'annexe disait que les proxys « doivent transmettre `X-Forwarded-For` » sans dire si le hub s'y fie, et US-009 recommandait un reverse proxy en production, alors que `VISION.md` écrit que le dispositif fonctionne « exclusivement sur un réseau WiFi local ». Le code ne fait pas confiance au proxy (`Fastify({ logger: true, exposeHeadRoutes: false })`) et applique la fenêtre de `@fastify/rate-limit` 10.3.0 (`LocalStore`) : fixe, ouverte à la première requête de l'adresse, sans prolongation par les refus (`continueExceeding` absent).

**Décision.** Sur choix d'Olivier (2026-11-25), chaque fois l'option recommandée :
1. **L'adresse comptée est celle de la connexion au hub.** `trustProxy` est désactivé : `X-Forwarded-For` et les en-têtes de proxy sont ignorés, un client ne change pas d'adresse comptée en les falsifiant. Le hub n'est pas prévu derrière un proxy (`VISION.md`, réseau local uniquement) ; derrière un proxy, toutes les requêtes seraient vues sous une seule adresse. Écartées : l'adresse de `X-Forwarded-For` (falsifiable par n'importe quel client du réseau) et une variable d'environnement (une variable, un CA de démarrage et un défaut de plus pour un hub local).
2. **La fenêtre d'une minute est fixe, ouverte à la première requête comptée de l'adresse.** Le compteur repart de zéro une minute après cette requête, pas à la minute de l'horloge. Un client peut envoyer jusqu'à deux fois la limite autour d'un changement de fenêtre : écart assumé. Écartées : une fenêtre glissante (un `feat` avec un store personnalisé, pour un risque borné sur un réseau local) et une fenêtre alignée sur l'horloge (un `feat` pour le même effet de frontière).
3. **Une requête refusée en `429` compte mais ne prolonge pas la fenêtre.** Le client retrouve l'accès une minute après le début de la fenêtre, quel que soit le nombre de refus ; `Retry-After: 60` (#36) est donc toujours suffisant. Écartée : un refus qui rouvre une minute (`Retry-After: 60` faux pour un client qui réessaie trop tôt, et un `feat` de plus).

**Conséquences.**
- **Rien n'est codé, aucun test n'est écrit** dans cette session : documentation seule. Les trois règles décrivent le code actuel ; aucun écart de code n'est créé.
- **Non prouvé par un test** (consigné dans `DEBTS.md`) : `X-Forwarded-For` ignoré, fenêtre fixe, refus sans prolongation. Un `test(errors)` sur le serveur assemblé les prouverait, nés verts.
- **Annexe et specs** : `SECURITE-TRANSVERSALE.md` (trois lignes du tableau `CA-RateLimit`, paragraphe « Non décidé » réduit à `/health` et `/ws`), US-003 CA-13 (une phrase), US-009 (la note sur le reverse proxy est réécrite : il n'est pas prévu).
- Choix de Claude, à challenger en revue : (1) **une seule décision** pour les trois points, parce que la fenêtre et le refus se décident ensemble (le refus n'a de sens que dans la fenêtre fixe) et que l'adresse comptée en est l'entrée ; (2) le troisième point est une décision du CDC et non un détail du code : il est observable (la date à laquelle un client bloqué retrouve l'accès) ; (3) la note d'US-009 est réécrite, pas supprimée : elle disait le contraire de #97 ; (4) l'écart « jusqu'à deux fois la limite » est écrit dans l'annexe, pour qu'un futur test ne le prenne pas pour un bug.

---

## #98 — Les routes de thèmes contrôlent la forme de l'id, pas sa version ; `PUT` et `DELETE` répondent `400 INVALID_UUID` à un `:id` mal formé

*`docs(specs): settle the UUID version of theme ids` — US-004 (CA-5, CA-10, CA-11, CA-25a, CA-29a). Tranche la question laissée ouverte par la décision #1 (le `POST` exigeait v7 ; il a depuis été aligné pour les questions, décision #25). Les décisions #1 à #97 ne sont pas modifiées.*

**Contexte.** Le smoke test de la PR #246 (2026-11-25, PRE-3) a constaté que `GET /api/v1/themes/018e4f5a-0000-0000-0000-000000000000`, l'id de l'exemple de CA-10 (version `0`), répond `400 INVALID_UUID` au lieu du `404` écrit : `index.ts` donne `Uuidv7Validator` à `theme-route`, alors que les questions utilisent `UuidFormatValidator` (#1). Le CDC se contredisait : l'exemple de CA-10 n'est pas un UUIDv7 (CA-5, `CONVENTIONS-TECHNIQUES.md`) et CA-11 demande `400` pour un id « pas un UUID valide ». Par ailleurs `PUT` et `DELETE` n'appellent pas le validateur (`not-a-uuid` répond `404`), alors que `error-codes.md` et le diagramme d'US-004 (« UUID valide ? ») disent `400 INVALID_UUID`.

**Décision.** Sur choix d'Olivier (2026-11-25) :
1. **Forme seule en lecture.** `GET /themes/:id` contrôle la forme `8-4-4-4-12` hexadécimale, toute version (recommandé, accepté). Le producteur garantit la version 7 (CA-5) ; la contrainte ne fuit pas dans le contrat public. Écartée : exiger la version 7 en lecture.
2. **`PUT` et `DELETE` : `:id` mal formé → `400 INVALID_UUID`** (recommandé, accepté), comme le `GET` et comme les questions (#30). Deux CA nouveaux, `CA-25a` et `CA-29a`, numérotés ainsi pour ne pas renuméroter. Écartée : conserver le `404` actuel.
3. **L'id d'exemple d'US-004 devient un UUIDv7 valide** (`018e4f5a-8c3b-7d2e-9f1a-4b5c6d7e8f9a`) (choix d'Olivier, contre ma recommandation de le garder avec une note). Les autres US et les tests gardent l'ancien id : écart connu, en dette.
4. **`Uuidv7Validator` : sort décidé au `fix(themes)`** (recommandé, accepté), dette avec condition de réouverture.

**Conséquences.**
- **Rien n'est codé, aucun test n'est écrit** : documentation seule. Le code actuel diverge du CDC sur les points 1 et 2 ; un `fix(themes)` les alignera (comportement observable modifié : deux agents et un smoke test).
- **Spec** : US-004, lignes CA-10 et CA-11 précisées, CA-25a et CA-29a ajoutés (tableau et exemples `curl`), id d'exemple remplacé aux quatre endroits.
- **Hors périmètre, en dette** : l'ordre complet des contrôles du `PUT` des thèmes (`INVALID_UUID`, `ID_MISMATCH`, `Content-Type`, corps, décision #30 pour les questions) ; `ETAT-DES-LIEUX-socle-hub.md` (lignes ~815, 961 à 966, 1061 à 1065) décrit l'état actuel du code, à réaligner par une session `docs(specs)` après le `fix(themes)`.
- Choix de Claude, à challenger en revue : (1) **une seule décision** pour quatre points liés, parce qu'ils partagent le même fait déclencheur ; (2) suffixes `a` (`CA-25a`, `CA-29a`) plutôt qu'une renumérotation, sur le précédent de `CA-19a` ; (3) le diagramme d'US-004 n'est pas modifié : « UUID valide ? » reste exact avec la forme seule.


---

## #99 — `PUT /api/v1/themes/:id` juge une requête dans un ordre fixe : `415`, JSON, `:id` du chemin, corps non objet, `id` du corps, `name` mal typé, manquant, champ inconnu, forme du `name`, `404`, nom identique, `409`

*`docs(specs): settle the order of the checks of the theme update` — US-004 (CA-21 à CA-27, CA-25a), diagrammes de flux et de séquence d'US-004. Solde le point laissé ouvert par #98 (ordre complet des contrôles du `PUT` des thèmes) ; applique à ce `PUT` les décisions #9, #10, #23, #30 et #84. Les décisions #1 à #98 ne sont pas modifiées.*

**Contexte.** Une requête peut cumuler plusieurs erreurs, une réponse ne porte qu'un code. Le CDC d'US-004 ne fixait aucun ordre pour le `PUT`, et son diagramme de flux le contredisait : « UUID valide ? », puis `404`, puis `Content-Type`, JSON, champs inconnus, `ID_MISMATCH`, forme du nom. Le code (`theme-route.ts`, `default-theme-service.ts`, lus dans cette session, non rejoués) fait aujourd'hui : champs inconnus (à la route, avant le `try`), puis `ID_MISMATCH` (à la route), puis, au service, `404`, forme du nom, nom identique, `409`. Il n'appelle pas le validateur d'UUID au `PUT` : le `:id` mal formé et l'`id` du corps mal formé n'y sont pas contrôlés (un `id` du corps non chaîne et différent répond `ID_MISMATCH`). Un `name` absent ou mal typé fait lever `name.trim()` au service, après le `404` : `500` sur un thème existant, `404` sur un id inconnu (dette de `DEBTS.md`, sondée le 2026-11-25) ; un corps `null` lève avant le `try` (`500` au corps natif). Pour les questions, #30 (forme des ID), #10 (type avant manquant avant inconnu) et #23 (forme avant `404`, `404` avant `409`) fixent déjà l'ordre ; #84 le fixe pour le token et note que « les thèmes ont un ordre propre qui n'a pas été relu ».

**Décision.** Toutes sur choix d'Olivier (2026-11-25), chaque fois l'option recommandée :
1. **Forme avant `404`.** Un `name` de forme invalide (vide, trop long, caractères interdits) répond `400 VALIDATION_ERROR` même sur un id inconnu, comme les questions (#23) : un corps invalide ne révèle pas si le thème existe. Écartée : `404` avant la forme (code et diagramme actuels).
2. **`:id` du chemin mal formé (CA-25a)** : après le `415` et le JSON invalide, avant les contrôles du corps. Suit #84 (`415` et JSON d'abord, natifs de Fastify) et #30. Écartées : avant le `415` (demande un hook) ; après les contrôles du corps.
3. **Ordre des contrôles du corps** : type, puis manquant, puis inconnu (`400 VALIDATION_ERROR` mal typé, `400 VALIDATION_ERROR` manquant, `400 UNKNOWN_FIELDS`), comme #84, #9, #10. Écartée : champ inconnu d'abord (ordre actuel du code).
4. **`id` du corps** : juste après le `:id` du chemin, avant le reste du corps. `id` mal formé ou non chaîne → `400 INVALID_UUID` (même s'il diffère de l'URL) ; bien formé mais différent → `400 ID_MISMATCH`, comme #30. Un corps qui n'est pas un objet répond avant (on ne peut pas lire son `id`). Écartée : `id` du corps après type, manquant et inconnu.
5. **`404` avant `409`.** Après la forme du nom : `404`, puis nom identique à l'existant (`200` inchangé, CA-22), puis `409 THEME_ALREADY_EXISTS`. Écartée : `409` avant `404`.

**Ordre complet** (tableau « Ordre des contrôles du `PUT` » d'US-004, diagrammes alignés) : 1 limite de débit, authentification et rôle ; 2 `Content-Type` (`415`) ; 3 JSON invalide (`400`) ; 4 `:id` du chemin (`INVALID_UUID`) ; 5 corps non objet (`INVALID_BODY`) ; 6 `id` du corps (`INVALID_UUID`, puis `ID_MISMATCH`) ; 7 `name` mal typé ; 8 `name` manquant ; 9 champ inconnu ; 10 forme du `name` après normalisation (CA-21 : trim, collapse, regex) ; 11 `404` ; 12 nom identique (CA-22) ; 13 `409`. Le rang 1 n'est pas redécidé : le `429` passe avant l'authentification (#96), `401` puis `403` avant tout jugement du corps (#31, #92, annexe `SECURITE-TRANSVERSALE.md`). Le rang 5 est le code que `error-codes.md` donne à un JSON valide qui n'est pas un objet (`INVALID_BODY`, message du catalogue « Request body must be a JSON object. ») ; l'exception de ce catalogue ne vise que `POST /api/v1/token` (#85, #86).

**Alternatives écartées.**
- **`404` avant la forme du nom** (code et diagramme actuels) : écartée, révèle l'existence d'un thème à un corps invalide ; diverge de #23 sans raison métier.
- **`:id` du chemin avant le `415`** : écartée, demande un hook avant le parseur de Fastify ; diverge de #84 et du `415` natif (#11).
- **`:id` du chemin après les contrôles du corps** : écartée, un `:id` mal formé ne révélerait sa faute qu'une fois le corps corrigé ; diverge de #30.
- **Champ inconnu avant le manquant et le mal typé** (ordre actuel du code) : écartée, diverge de #9, #10 et #84 sans raison métier consignée.
- **`id` du corps après type, manquant et inconnu** : écartée, diverge de #30 (la forme des ID précède tout contrôle du corps).
- **`409` avant `404`** : écartée, un nom déjà pris sur un id inconnu dirait « existe déjà » d'un thème qui n'existe pas ; diverge de #23.

**Conséquences.**
- **Rien n'est codé, aucun test n'est écrit** : documentation seule. Le code diverge sur quatre points : champs inconnus avant tout, `:id` du chemin et `id` du corps non contrôlés, `name` absent ou mal typé en `500`, `404` avant la forme du nom (le service lit le thème avant `formatName`). Un `fix(themes)` aligné sur #98 et #99 suit : comportement observable modifié, donc deux agents et un smoke test.
- **Spec** : US-004, tableau « Ordre des contrôles du `PUT` » ; CA-21 à CA-27 et CA-25a précisés ; deux exemples `curl` (CA-23 avec un `id` du corps mal formé, CA-25 avec un nom invalide sur un id inconnu) ; **aucun CA n'est ajouté, retiré ni renuméroté** ; les deux diagrammes (`.mmd` et `.png` régénérés) suivent l'ordre. `ETAT-DES-LIEUX-socle-hub.md` n'est pas touché (audit daté, déjà en dette).
- **`DEBTS.md`** : les lignes « `:id` mal formé au `PUT` et au `DELETE` des thèmes » et « Thèmes : corps non objet, `name` absent ou mal typé répondent `500` » disent que le rang est tranché, pas le code ni le message ; quatre dettes nouvelles : `name: null`, texte des messages de `VALIDATION_ERROR` du `PUT`, ordre des contrôles du `POST` des thèmes, diagramme d'US-004 (en-tête de flux) encore dans l'ordre `401`, `403`, `429`.
- **Non décidé ici** : `name: null` (mal typé ou manquant ; même code, seul le message change, cf. #86 pour le token) ; le texte des messages de `VALIDATION_ERROR` du `PUT` ; l'ordre des contrôles du `POST` des thèmes (probablement le même rang, non tranché) ; le code de l'erreur du JSON invalide sur `themes/` (`INVALID_JSON` du catalogue ou corps natif de Fastify : dette « `INVALID_JSON` propre au plugin des tokens ») ; `GET` et `DELETE`.
- Condition de réouverture : un client qui voudrait `404` d'abord, ou la migration du `POST` des thèmes et des questions vers un ordre commun.
- Choix de Claude, à challenger en revue : (1) **le rang 1** : #84 ne porte que sur le token (route publique) et #31 sur la méthode non supportée ; que `401` et `403` passent avant le `415` et le JSON invalide d'une méthode supportée est écrit mot à mot nulle part, seulement impliqué par la note de CA-35 (« jugé après le `401` et le `403` »), #92 et le code (hooks `onRequest`) ; je l'ai renvoyé à ces textes sans le redécider ; (2) **le rang 3 en `400` sans code** : le brief le dit natif, le catalogue et l'ancien diagramme disent `INVALID_JSON` ; je n'ai pas tranché le code (dette existante) et laissé le nœud du diagramme à `400 INVALID_JSON` ; (3) **`id` du corps à `null`** : `INVALID_UUID`, lecture littérale de « non chaîne » et de #30, alors que #86 fait de `null` un champ manquant pour le token ; (4) **les rangs 7 et 8 ne se distinguent que par le message** (un seul champ, `name`) : l'ordre est celui demandé, non observable sauf pour `null` ; (5) **rang 12 dans le tableau** : un nom identique n'est pas un échec mais une réponse `200` ; je l'y ai laissé, pour que l'ordre complet 1 à 13 soit lisible ; (6) **rangs 3 et 5 sans numéro de CA** : aucun CA d'US-004 ne couvre un JSON invalide ni un corps non objet au `PUT`, et la règle interdit d'en ajouter ; (7) **un `:id` vide** est rangé au rang 4 (#93) ; (8) les PNG sont régénérés avec `mmdc` 11.16.0, largeur 784 comme les précédents.


---

## #100 — Sur `PUT /api/v1/themes/:id`, un `name` à `null` compte comme manquant ; les messages des `400 VALIDATION_ERROR` sont normatifs mot à mot

*`docs(specs): settle the messages and the null name of the theme update` — US-004 (CA-21, CA-27, tableau « Ordre des contrôles du `PUT` », section « Messages de `VALIDATION_ERROR` du `PUT` »), diagrammes de flux et de séquence d'US-004. Précise #99 sur les rangs 7, 8 et 10 ; #99 n'est pas modifiée, ni #1 à #98.*

**Contexte.** #99 fixe l'ordre et le code (`400 VALIDATION_ERROR`) des rangs 7 (`name` mal typé), 8 (`name` manquant) et 10 (forme du `name`), mais laisse deux points ouverts, consignés en dette : dans lequel des rangs 7 et 8 tombe `{"name":null}` (seul le message change, cf. #86 pour le token et #22 pour les questions), et le texte des messages. Le code répond aujourd'hui `500` pour `name` absent, `null` ou mal typé (`name.trim()` lève au service) ; pour la forme du nom, `default-theme-service.ts` (`formatName`, lu dans cette session, non rejoué) lève `Theme name must be 3 to 40 characters, start with an uppercase letter, end with a letter or digit, and contain only letters, digits, spaces, apostrophes and hyphens.`, message écrit par le code et jamais décidé.

**Décision.** Toutes sur choix d'Olivier (2026-11-25), chaque fois l'option recommandée :
1. **`{"name": null}` au `PUT` compte comme manquant** (rang 8 de #99), comme #22 (questions) et #86 (token). Le rang 7 ne vise donc qu'un `name` présent, non `null`, qui n'est pas une chaîne. Écartée : `null` mal typé (rang 7).
2. **Messages normatifs mot à mot**, `400 VALIDATION_ERROR`, corps standard à trois champs : rang 7 → `Theme name must be a string.` ; rang 8 (manquant ou `null`) → `Theme name is required.`. Écartées : « Name … » calqué sur les questions ; seul le code normatif.
3. **Le message du rang 10 devient normatif, tel que le code le dit** : `Theme name must be 3 to 40 characters, start with an uppercase letter, end with a letter or digit, and contain only letters, digits, spaces, apostrophes and hyphens.` Aucun changement de code pour ce message. Écartées : le reformuler ; le laisser libre.

**Alternatives écartées.**
- **`null` mal typé (rang 7)** : écartée, diverge de #22 et #86, et `Theme name is required.` est le message le plus utile à un client qui envoie un champ vide.
- **Un libellé « Name … » calqué sur les questions** (`Question title must be a string.`) : écartée, le message du rang 10 dit déjà `Theme name` ; un seul préfixe pour les trois messages du `PUT`.
- **Seul le code normatif** : écartée, un test ne pourrait pas asserter le message (comme #85).
- **Reformuler ou laisser libre le message du rang 10** : écartées, le texte actuel est clair et le reformuler ajouterait un changement de code sans bénéfice.

**Conséquences.**
- **Le code n'est pas conforme pour les rangs 7 et 8** (il répond `500`) ; il l'est pour le rang 10 (message identique, mais il n'est atteint qu'après le `404` aujourd'hui, ordre tranché par #99). Un `fix(themes)` aligné sur #98, #99 et cette décision suit : comportement observable modifié, donc deux agents et un smoke test. Il ne reste plus de trou de CDC sur le `PUT` des thèmes (hors code de l'erreur du JSON invalide, dette existante).
- **Le `POST` des thèmes n'est pas touché** : son message de forme est aujourd'hui identique à celui du rang 10, mais son ordre des contrôles n'est pas tranché (dette conservée) ; aucun message du `POST` n'est donc rendu normatif ici.
- **Spec** : US-004, cellules de CA-21 et CA-27, lignes 7, 8 et 10 du tableau « Ordre des contrôles du `PUT` », notes sous le tableau, section « Messages de `VALIDATION_ERROR` du `PUT` » (comme US-003). Les libellés des nœuds « name présent… » et « name manquant… » des deux diagrammes sont alignés sur `null` (PNG régénérés avec `mmdc`, largeur 784). **Aucun CA n'est ajouté, retiré ni renuméroté.**
- **`DEBTS.md`** : les lignes « `name: null` au `PUT` » et « Messages de `VALIDATION_ERROR` du `PUT` » sont soldées côté spec (supprimées) ; la ligne « Thèmes : corps non objet, `name` absent ou mal typé répondent `500` » ne garde que l'écart de code.
- Condition de réouverture : un client qui voudrait `null` distingué de l'absence, ou des messages localisés.
- À challenger : (a) `Theme name must be a string.` et `Theme name is required.` sont mes libellés, validés par Olivier sans variante proposée ; (b) `null` = manquant s'écarte de la lecture littérale de « présent » (rang 7), comme #86 ; (c) le rang 10 reste un message unique pour tous ses cas (vide, longueur, majuscule, caractères), sans message par cause ; (d) l'état du code est lu dans `default-theme-service.ts`, non rejoué (Node 22, tests non exécutés) ; (e) les libellés des nœuds de diagramme sont modifiés (le code des réponses ne change pas), les PNG relus à l'œil seulement.


---

## #101 — `POST /api/v1/themes` juge une requête dans l'ordre du `PUT` sans les rangs du chemin : `415`, JSON, corps non objet, `name` mal typé, manquant, champ inconnu, forme du `name`, `409` ; `null` compte comme manquant ; messages normatifs

*`docs(specs): settle the order of the checks of the theme creation` — US-004 (CA-3, CA-7, CA-8, tableau « Ordre des contrôles du `POST` », section « Messages de `VALIDATION_ERROR` du `POST` »), diagrammes de flux et de séquence d'US-004. Solde le point laissé ouvert par #99 et #100 (ordre des contrôles du `POST` des thèmes) ; applique au `POST` les décisions #99, #100, #9, #10, #84 et #86. Les décisions #1 à #100 ne sont pas modifiées.*

**Contexte.** #99 a fixé l'ordre du `PUT` des thèmes et #100 ses messages, en laissant le `POST` hors périmètre (dette « ordre des contrôles du `POST` des thèmes : non décidé »). Le diagramme d'US-004 disait `Content-Type`, JSON, champs inconnus, forme du nom, `409`, sans rang pour un `name` mal typé ou manquant. Le code (`theme-route.ts` et `default-theme-service.ts`, lus dans cette session, non rejoués) fait aujourd'hui : champs inconnus à la route (la route lit `Object.keys` du corps avant tout), puis au service la forme du nom (`formatName`), puis le `409` (`ensureNameIsFree`). `name` absent, `null` ou non chaîne fait lever `name.trim()` au service : `500` au corps standard ; un corps JSON non objet (`[]`, `42`) passe les champs inconnus puis lève de même (`500`), `"x"` répond `400 UNKNOWN_FIELDS` (clé `0`) et `null` lève avant le `try` (`500` au corps natif). `error-codes.md` dit pourtant `INVALID_BODY` (JSON valide qui n'est pas un objet) et `VALIDATION_ERROR` (champ manquant).

**Décision.** Toutes sur choix d'Olivier (2026-11-26), chaque fois l'option recommandée, sauf le point 4 :
1. **Ordre du `POST` = celui du `PUT` (#99) sans les rangs propres au chemin** (`:id` du chemin, `id` du corps, `404`, nom identique). Ordre : 1 limite de débit, puis authentification et rôle (non redécidé : #96, #31, #92) ; 2 `Content-Type` autre que `application/json` → `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` (CA-8) ; 3 corps non JSON → `400` (code non décidé, dette existante) ; 4 corps JSON non objet → `400 INVALID_BODY` ; 5 `name` présent, non `null`, non chaîne → `400 VALIDATION_ERROR` `Theme name must be a string.` ; 6 `name` manquant ou `null` → `400 VALIDATION_ERROR` `Theme name is required.` ; 7 champ inconnu → `400 UNKNOWN_FIELDS` (CA-7) ; 8 forme du `name` après normalisation (trim, collapse, regex de CA-3) → `400 VALIDATION_ERROR` avec le message de forme du `PUT` (rang 10 du `PUT`) ; 9 nom déjà pris (insensible à la casse, CA-4) → `409 THEME_ALREADY_EXISTS`. Raison : cohérence avec #99, #9, #10 et #84.
2. **`{"name": null}` au `POST` compte comme manquant** (rang 6), comme #100, #22 et #86.
3. **Messages des `400 VALIDATION_ERROR` du `POST` normatifs mot à mot, identiques à ceux du `PUT`.**
4. **Corps non objet : `400 INVALID_BODY`**, par le catalogue `error-codes.md` (message « Request body must be a JSON object. »), dont la seule exception est `POST /api/v1/token` (#85, #86). Consigné sans question posée à Olivier : le catalogue tranche.

**Alternatives écartées.**
- **L'ordre du diagramme actuel** : écartée, il n'a pas de rang pour un `name` mal typé ou manquant.
- **L'ordre du code actuel** (champs inconnus d'abord) : écartée, diverge de #9, #10 et #84 sans raison métier.
- **`null` mal typé** : écartée, diverge de #100, #22 et #86.
- **Libellés propres au `POST`** : écartée, un seul jeu de messages pour les deux écritures de thèmes.
- **Seul le code normatif** : écartée, un test ne pourrait pas asserter le message (comme #85 et #100).

**Conséquences.**
- **Rien n'est codé, aucun test n'est écrit** : documentation seule. Le code diverge sur trois points : champs inconnus avant tout (et `500` au corps natif pour `null`), `name` absent, `null` ou mal typé en `500`, corps non objet en `500` (`400 UNKNOWN_FIELDS` pour une chaîne). Le rang 8 et le rang 9 sont déjà dans l'ordre et au message du code (`formatName`, puis `ensureNameIsFree`). Un `fix(themes)` aligné sur cette décision suit : comportement observable modifié, donc deux agents et un smoke test. L'état du code est lu, non rejoué.
- **Spec** : US-004, tableau « Ordre des contrôles du `POST` », section « Messages de `VALIDATION_ERROR` du `POST` », cellules de CA-3, CA-7 et CA-8 précisées (jugements d'ordre), renvoi de la section du `PUT` vers celle du `POST`, deux exemples `curl` (CA-3 avec `name` manquant, CA-7 avec un champ inconnu et un nom invalide) ; **aucun CA n'est ajouté, retiré ni renuméroté**. Les deux diagrammes (`.mmd` et `.png` régénérés avec `mmdc` 11.16.0, largeur 784 comme les précédents) suivent l'ordre ; l'en-tête du diagramme de flux passe dans l'ordre `429`, `401`, `403` (#96), ce qui solde la dette correspondante.
- **`DEBTS.md`** : la ligne « Ordre des contrôles du `POST` des thèmes : non décidé » et la ligne « Diagramme de flux d'US-004 : en-tête dans l'ordre `401`, `403`, `429` » sont soldées (supprimées) ; la ligne « `POST` des thèmes : corps non objet, `name` absent ou mal typé répondent `500` » ne garde que l'écart de code.
- **Non décidé ici** : le code de l'erreur du JSON invalide sur `themes/` (`INVALID_JSON` du catalogue ou corps natif de Fastify ; dette « `INVALID_JSON` propre au plugin des tokens », inchangée).
- Condition de réouverture : un client qui voudrait `409` avant la forme du nom, `null` distingué de l'absence, ou la migration des thèmes et des questions vers un ordre commun.
- À challenger : (a) le rang 4 en `INVALID_BODY` n'a pas été soumis à Olivier : je me suis appuyé sur le catalogue, comme #99 pour le `PUT` ; (b) le rang 3 reste un `400` sans code (le nœud du diagramme dit `400 INVALID_JSON`, comme celui du `PUT`) ; (c) le `409` (rang 9) passe après la forme du nom, comme #23 pour les questions : un nom de forme invalide n'avertit pas qu'un thème de ce nom existe (il ne peut pas exister, la forme est la même à la création) ; (d) l'en-tête du diagramme de flux est réordonné (`429` d'abord) : c'est le seul changement de diagramme hors du `POST`, aligné sur #96, sans changement de réponse ; (e) les PNG sont relus à l'œil seulement ; (f) l'état du code est lu, non rejoué (Node 22, tests non exécutés).

---

## #102 — Les écritures de questions jugent une requête dans un ordre fixe : `415`, JSON, `:id` du chemin (`PUT`), corps non objet, `id` du corps (`PUT`), puis les contrôles du corps déjà décidés

*`docs(specs): specify the order of checks for question writes` — US-005 (CA-20, CA-38, CA-41, tableaux « Ordre des contrôles » du `POST` et du `PUT`). Solde le rang du `415`, du JSON invalide et du corps non objet sur `POST /api/v1/questions` et `PUT /api/v1/questions/:id`, que #18, #30 et #82 laissaient ouvert ; applique #84, #99 et #101 aux questions. Les décisions #1 à #101 ne sont pas modifiées.*

**Contexte.** CA-20 et CA-41 disent « Content-Type `application/json`, sinon `415` » sans rang. #30 place la forme des ID « avant tout autre contrôle du `PUT` » sans dire si le `415` natif de Fastify passe avant. Aucun texte ne fixait le rang du corps non objet (`INVALID_BODY`, `error-codes.md`) sur les questions. Pour les thèmes, #99 et #101 ont fixé cet ordre.

**Décision.** Toutes sur choix d'Olivier (2026-11-26), chaque fois l'option recommandée :
1. **Le `:id` du chemin passe après le `415` et le JSON invalide** (`PUT`). « Avant tout autre contrôle du `PUT` » (#30) se lit « avant les contrôles du corps » : le `415` et le JSON sont natifs de Fastify (#11, #84). Écartées : `:id` avant le `415` (demande un hook) ; `:id` entre le `415` et le JSON.
2. **Le corps non objet** (`400 INVALID_BODY`) **passe après le `:id` du chemin et avant l'`id` du corps** (`PUT`), car l'`id` d'un corps qui n'est pas un objet ne se lit pas. Écartée : avant le `:id` du chemin.
3. **`POST` : `415`, JSON invalide, corps non objet**, puis les contrôles du corps déjà décidés. Même rang que #101.

**Ordre complet.**
- `POST /api/v1/questions` : 1 limite de débit, authentification et rôle (#96, #92, CA-35 de US-004 ; non redécidé) ; 2 `Content-Type` (`415`) ; 3 JSON invalide (`400`) ; 4 corps non objet (`400 INVALID_BODY`) ; 5 et suivants : contrôles du corps dans l'ordre déjà décidé (#8, #9, #10, #25), non redécidés.
- `PUT /api/v1/questions/:id` : 1 comme ci-dessus ; 2 `415` ; 3 JSON invalide ; 4 `:id` du chemin (`400 INVALID_UUID`) ; 5 corps non objet (`400 INVALID_BODY`) ; 6 `id` du corps (`400 INVALID_UUID`, puis `400 ID_MISMATCH`, #30) ; 7 et suivants : contrôles du corps dans l'ordre déjà décidé (#19 à #29), non redécidés.

**Conséquences.**
- **Rien n'est codé, aucun test n'est écrit** : documentation seule. Le code lu (non rejoué, Node 22, `better-sqlite3` non installable) diverge au moins sur un point : au `PUT`, un corps `null` lève une `TypeError` à la lecture de `id` (réponse `500` attendue), au lieu de `400 INVALID_BODY`.
- **Spec** : US-005, deux tableaux « Ordre des contrôles » ; **aucun CA n'est ajouté, retiré ni renuméroté**. Les diagrammes `.mmd` et `.png` d'US-005 ne sont pas modifiés (dette).
- **`DEBTS.md`** : trois lignes ajoutées (code du `PUT` sur corps non objet, `INVALID_BODY` au `POST` non sondé, diagrammes d'US-005).
- **Non décidé ici** : le contrôle du `charset` sur les questions (le `fix(questions)` suivant s'appuie sur ce rang 2) ; le code de l'erreur du JSON invalide ; `PATCH` (US-007) ; `GET` et `DELETE`.
- Condition de réouverture : un client qui voudrait le `:id` avant le `415`, ou la migration des écritures vers un ordre commun.
- À challenger : (a) le rang 1 est renvoyé à #96, #92 et CA-35 sans être redécidé (non écrit mot à mot pour les questions) ; (b) le code du JSON invalide reste non tranché ; (c) l'état du code est lu, non rejoué ; (d) les rangs 5 et suivants renvoient aux décisions existantes sans les relire une à une avec Olivier.

---

## #103 — Le hub a quatre couches et un jeu de règles d'imports, écrits une seule fois dans `.dependency-cruiser.cjs`

*`chore(ci): fail the build on a dependency that crosses a layer` — hors US.*

**Contexte.** Aucun CDC n'écrit les couches du hub. Elles se lisaient dans le code (`CLAUDE.md`, `common/` et `infrastructure/` pour l'environnement, la composition dans `index.ts`), et un fichier les traversait : `question-route.ts` créait lui-même un `UuidFormatValidator` d'`infrastructure/`. Mesure sur `main` avec l'outil réel : un seul constat, aucun cycle, aucune arête de production vers un test.

**Décision.** Proposée par l'agent, à valider par Olivier à la revue (pas tranchée avec lui).
- **Composition** : `src/index.ts`, `seed.ts`, `quiz-server.ts`, `quiz-server-configuration.interface.ts` ; seule à importer tout, seule importée par personne d'autre. **Fonctionnalités** : `authentication`, `questions`, `themes`, `users`, `websocket`, `routes`. **`infrastructure`** : n'importe que `common`. **`common`** : n'importe rien d'autre.
- Une fonctionnalité n'importe pas `infrastructure` (les adaptateurs se câblent en composition) ; ni route ni service n'importe un `sqlite-*` ; une route n'importe pas un service concret, un service n'importe pas une route ; une fonctionnalité n'importe jamais un fichier concret d'une autre (`sqlite-*`, `default-*`, `*-service`, `*-route`) mais peut importer ses interfaces et ses modules simples.
- Aucun cycle, aucun import non résolu, aucun import depuis ou vers un fichier de `src/` hors de ces couches, aucun import d'un test par la production. Les tests (`*.test.ts`, `src/test-support`) sont hors des règles de couches : ils câblent de vrais adaptateurs.
- Écartées : tests soumis aux mêmes règles (8 arêtes à justifier une à une) ; composition limitée à trois fichiers (l'interface de configuration n'est importée que par elle et par des tests).

**Conséquences.** `question-route.ts` reçoit son `UuidValidator` par `QuestionRouteConfiguration` ; la dette « Validateur instancié en dur dans la route » est soldée. Un dossier ajouté sous `src/` doit être nommé dans `.dependency-cruiser.cjs`. Limites de la garde : `DEBTS.md`, zone outillage.
- Condition de réouverture : une fonctionnalité qui a besoin d'un fichier concret d'une autre (la déplacer dans `common/` ou l'injecter), ou un test de couche basse qui n'a pas besoin d'un vrai adaptateur.
- À challenger : (a) la liste de composition et le classement de `routes/` comme fonctionnalité ; (b) `*-service` ajouté aux fichiers concrets pour couvrir `jwt-authentication-service` ; (c) les tests hors règles.

---

## #104 — Un mutant qui survit dans un fichier de production modifié par la PR fait échouer la CI

*`chore(ci): fail the build on a surviving mutant in the changed files` — hors US.*

**Contexte.** Aucun CDC ne dit comment prouver qu'un test mord. Les mutants survivants se relevaient à la main, session par session, et les dettes les chiffraient sans garde : un test né vert pouvait ne rien prouver sans que la CI le voie.

**Décision.** Proposée par l'agent, à valider par Olivier à la revue (pas tranchée avec lui).
- **Outil** : Stryker 10.1.1 (`stryker.config.json`, exécuteur Vitest, vérificateur TypeScript, `coverageAnalysis: perTest`, `ignoreStatic`). Seuil `break` à 100, aucun fichier exclu hors `index.ts`, `seed.ts`, tests, `*.interface.ts` et `src/test-support`.
- **Périmètre de la garde** : les fichiers de production ajoutés, copiés, modifiés ou renommés entre la base de la PR et `HEAD` (`git diff --diff-filter=ACMR <base>...HEAD`). Survivant ou sans couverture = échec ; `Timeout` compte comme tué.
- **Interdit** : tout commentaire `Stryker disable` ou `Stryker restore` dans un fichier modifié, tout `ignorers`, tout seuil abaissé. Un mutant équivalent ou mort se règle en changeant le code (`refactor`, comportement observable inchangé).
- **Sur `main`** : la base est le `before` du push ; une PR est comparée à sa base.
- **Premier passage** : limité à 15 min (`dryRunTimeoutMinutes`, #272).
- **Écartées** : mutation de tout `src` à chaque PR (≈ 20 min sur 2 cœurs) ; seuil à 90 % (laisse passer un mutant) ; commentaires de désactivation tolérés avec justification.

**Conséquences.** La PR mesure tout `src` une fois et règle les 77 survivants relevés ; la garde est prouvée par `src/mutation-guard.test.ts` (dépôts jetables, Stryker simulé). Limites de la garde : `DEBTS.md`, zone outillage.
- Condition de réouverture : une durée de CI jugée trop longue (passer à un contrôle nocturne de tout `src` plus un contrôle des fichiers modifiés), ou un mutant que seul un changement de comportement peut tuer.
- À challenger : (a) Stryker comme outil ; (b) seuil 100 sans exclusion ; (c) détection par `base...HEAD` et `fetch-depth: 0` ; (d) base `before` sur `main` ; (e) durée ajoutée à la CI.

---

## #105 — « Insensible à la casse » veut dire : comparaison après `toLowerCase()`, sans autre repliement

*`docs: write the case rule, the login log messages and the delete body limit as the code applies them` — US-005 CA-9 et CA-10.*

**Contexte.** US-005 écrit « insensible à la casse » pour l'unicité des `choices` et pour la correspondance de `correct_answer` sans dire comment. Le code compare après `toLowerCase()` ; le mutant `toUpperCase` ne se distingue que pour des caractères comme `ß` (`"ß".toUpperCase()` donne `"SS"`). Constaté par la garde des mutants (#104).

**Décision.** Constat reporté d'office, comportement actuel conservé (la session n'ouvre pas de question à Olivier : aucune partie jouée n'est touchée, c'est le CRUD d'administration). La comparaison se fait après `toLowerCase()` ; `ß` et `SS` sont deux choix distincts. Écrit dans US-005 (CA-9, CA-10, section dédiée) et prouvé par un test (deux choix `ß` et `SS` acceptés).

**Conséquences.** Rien n'est changé dans le code. Condition de réouverture : un public pour qui `ß` et `SS` doivent être égaux (un repliement `localeCompare` ou `toLocaleLowerCase`).
- **Coexistence non tranchée** : l'unicité d'un nom de thème et d'un titre de question repose sur `COLLATE NOCASE` de SQLite, qui ne replie que l'ASCII (`sqlite-theme-repository.ts:44`, `sqlite-question-repository.ts:42` et `:87`, US-004 CA-4 et CA-22) ; les `choices` suivent `toLowerCase()`, qui replie davantage (`É` et `é` sont égaux ici, pas là-bas). Deux règles de casse coexistent ; dette nommée dans `DEBTS.md`, à décider.
- À challenger : (a) option A : ne rien fixer et refuser le repliement non ASCII (supprimerait le test) ; (b) `correct_answer` suit la même règle.

---

## #106 — Les messages de log d'une connexion réussie et d'une connexion échouée sont `Authentication successful` et `Authentication failed`

*`docs: write the case rule, the login log messages and the delete body limit as the code applies them` — US-003 CA-14 et CA-15.*

**Contexte.** CA-14 et CA-15 n'exigent que le contenu et le niveau de la ligne (#83, « jamais la forme »). Le code écrit le message `Authentication successful` (info) et `Authentication failed` (warn) ; un mutant qui vide le message survit sans qu'aucun CA ne l'interdise.

**Décision.** Constat reporté d'office, comportement actuel conservé : ces deux messages sont écrits dans US-003 (CA-14, CA-15) et testés. Le reste de la forme de la ligne relève d'US-022.

**Conséquences.** Rien n'est changé dans le code. Condition de réouverture : US-022 fixe un autre texte ou un `event` nommé (alors le message s'aligne).
- À challenger : option A : supprimer le message (changerait le journal, donc à décider) plutôt que le figer.

---

## #107 — Le `DELETE` ignore son body mais la limite de 1 MiB de Fastify s'applique : au-delà, `413` au corps d'erreur de Fastify

*`docs: write the case rule, the login log messages and the delete body limit as the code applies them` — US-004 CA-31 et US-005 CA-47.*

**Contexte.** CA-31 et CA-47 disent que le body d'un `DELETE` est ignoré sans parler de sa taille. Les deux routes lisent le body en chaîne (`parseAs: 'string'`), donc la limite par défaut de Fastify (1 MiB) s'applique ; sans cette option, le body ne serait pas lu et la réponse serait `204`. Sondé le 2026-11-27 sur le serveur assemblé : 1 048 576 octets → `204`/`404` selon la ressource, 1 048 577 octets → `413`.

**Décision.** Constat reporté d'office, comportement actuel conservé. Un body de plus de 1 MiB répond `413` ; le corps de la réponse est celui de Fastify (`{ statusCode, code: FST_ERR_CTP_BODY_TOO_LARGE, error: "Payload Too Large", message }`), **pas** le corps standard `{ status, error, message }` du hub. Écrit dans US-004 (CA-31), US-005 (CA-47, section dédiée) et testé (route et serveur assemblé).

**Conséquences.** Rien n'est changé dans le code. Deux écarts relevés, non décidés : (a) le corps du `413` ne suit pas le format standard des erreurs ; (b) le `DELETE` d'une question avec un `Content-Type` autre que JSON ou texte brut répond `415` (Fastify) alors que CA-47 dit que le body est ignoré. Défauts À DÉCIDER, aucun changement de comportement ici : (c) le corps du `413` de Fastify contredit `docs/shared/CONVENTIONS-TECHNIQUES.md:35` (format fixe `{ status, error, message }`) ; (d) asymétrie : le `DELETE` d'un thème accepte tout `Content-Type` (son hook retire l'en-tête) alors que celui d'une question répond `415` à un type autre que JSON ou texte brut, contre la décision #82 (dette déjà ouverte, zone questions). Dettes nommées dans `DEBTS.md`. Condition de réouverture : un client qui envoie un gros body à un `DELETE`, ou la mise en conformité du corps du `413` avec `error-codes.md`.
- À challenger : option A : retirer `parseAs: 'string'` (le body ne serait plus lu, `204` quelle que soit la taille) ; ou un `413` au corps standard.

---

## #108 — Un commentaire d'exclusion de jscpd dans `src`, ou un contrôle des tests qui ne fait plus échouer sur un bloc neuf, fait échouer la CI

*`chore(ci): fail the build when a duplication check is switched off` — hors US.*

**Contexte.** Aucun CDC n'écrit les contrôles de duplication. Deux faux verts relevés par sonde le 2026-11-27 (jscpd 5.4.3, binaire Rust, `node_modules/jscpd-linux-x64-gnu`) : une copie neuve entre `jscpd:ignore-start` et `jscpd:ignore-end` sort en code 0 des deux contrôles, production comprise ; et `.jscpd.tests.json` sans `failOnNewClones: 0` (clé absente, mal orthographiée, `1`) laisse passer une copie neuve en code 0. Sondes de cette session : jscpd ne reconnaît que ces deux marqueurs (`jscpd:ignore`, `-next-line`, `-line`, `jscpd: ignore-start` et la casse majuscule sont sans effet), par sous-chaîne, dans un commentaire de ligne ou de bloc, en fin de ligne de code, **et dans un littéral de chaîne** ; un `-start` sans `-end` n'exclut rien. Une clé inconnue est signalée (`unknown field 'failOnNewClone'`) mais le code de sortie reste 0 ; `"0"` ou `-1` sont refusés comme configuration (code 1, sans bloc `[NEW]`).

**Décision.** Proposée par l'agent, à valider par Olivier à la revue (pas tranchée avec lui).
- **Outil** : `scripts/duplication-guard.mjs` (`npm run duplication:guard`), étape de CI placée avant les deux contrôles de duplication, même forme que `scripts/mutation-guard.mjs` (#104). Prouvé par `src/duplication-guard.test.ts` sur des arbres jetables avec le vrai jscpd.
- **Marqueurs** : toute ligne d'un fichier de `src`, tests et `test-support` compris, qui contient la sous-chaîne `jscpd:ignore` fait échouer (`fichier:ligne switches a duplication check off`). Le motif est le préfixe, plus large que les deux marqueurs reconnus : il couvre aussi un marqueur d'une version ultérieure. Un test qui doit contenir le marqueur le construit à l'exécution (`src/dependency-layers.test.ts` le faisait en clair, dans une chaîne : corrigé).
- **Configuration des tests** : la garde ne lit pas la clé, elle prouve l'effet. Elle copie `.jscpd.tests.json` et son état de référence dans un dossier jetable, y écrit deux fichiers `*.test.ts` identiques et rejoue jscpd avec cette configuration : le contrôle doit sortir en code 1 et afficher un bloc `[NEW]`, sinon échec avec la sortie de jscpd. Cela couvre clé absente, mal orthographiée, valeur ≠ 0 ou de mauvais type. Le témoin est à la racine de `src` : une clé `ignore` (ou `pattern`, `path`, un seuil) qui retire des fichiers ou des blocs du vrai contrôle n'est pas vue (dette nommée). Le test pose que `duplication:tests` vaut `jscpd --config .jscpd.tests.json`, la commande que le témoin rejoue.
- **Écartées** : lire la clé `failOnNewClones` (ne voit ni une clé mal orthographiée acceptée ni une autre cause) ; exiger le code de sortie de jscpd seul (une configuration invalide sort aussi en 1, sans mordre) ; garder `exitCode` de `.jscpd.production.json` dans la même PR (hors des deux trous cadrés : dette nommée).

**Conséquences.** Aucun comportement du hub ne change. Dettes soldées : « Faux vert par commentaire d'exclusion de jscpd » et « La garde des tests dupliqués tient à la seule clé `failOnNewClones: 0` ». Dettes nommées : la clé `exitCode: 1` de `.jscpd.production.json` n'est pas gardée (sondée : retirée, `exitCod` ou `0` donnent un code 0) ; une clé `ignore` de `.jscpd.tests.json` échappe au témoin ; le mutant équivalent `status !== 0` du script. Dette étendue : le script n'est ni lu par lint, ni par jscpd, ni muté par Stryker.
- Condition de réouverture : une version de jscpd qui change ses marqueurs ou sa sortie `[NEW]` (la garde rougit alors, à adapter), ou un contrôle de duplication ajouté.
- À challenger : (a) le motif `jscpd:ignore` plus large que les marqueurs reconnus ; (b) rejouer le contrôle sur un témoin plutôt que lire la clé, au prix d'un trou sur `ignore` ; (c) l'étape de CI, que le test « this repository » rend redondante (il rejoue la garde à la racine pendant `test:coverage`) : elle donne une sortie directe et un échec avant les contrôles ; (d) `.jscpd.production.json` laissé hors garde ; (e) fichiers lus : tout fichier de `src`, pas seulement ceux que jscpd analyse.

---

## #109 — Un contrôle de duplication de la production qui ne sort plus en code 1 sur un bloc neuf fait échouer la CI

*`chore(ci): fail the build when the production duplication check is switched off` — hors US.*

**Contexte.** Dette nommée par #108 : `.jscpd.production.json` n'était pas gardé. Sondé le 2026-11-27 (jscpd 5.4.3) : sans la clé `exitCode` (ou avec `exitCod`, ou `0`), une copie neuve sort en code 0 ; avec `exitCode: 1`, en code 1. `npm run duplication:production` n'a pas d'état de référence : zéro tolérance. Pour la production, le témoin (deux fichiers `.ts` identiques de 54 jetons, 11 lignes) ne doit pas se terminer en `.test.ts` ni vivre dans `test-support` (ils seraient exclus par `ignore`). La sortie de jscpd affiche `Clone found (typescript)` pour tout bloc, `[NEW]` seulement avec un état de référence.

**Décision.** Proposée par l'agent, à valider par Olivier à la revue (pas tranchée avec lui).
- **Rejeu** : `scripts/duplication-guard.mjs` rejoue désormais les deux contrôles avec une seule fonction paramétrée par la liste `CHECKS` (configuration, fichiers copiés, noms des deux fichiers du témoin, marqueur de clone dans la sortie). Même exigence pour les deux : code de sortie 1 **et** marqueur dans la sortie. Tests : `[NEW]` (comportement de #108 inchangé) ; production : `Clone found`.
- **Preuve** : `src/duplication-guard.test.ts` fait mordre `exitCode` absent, mal orthographié, à 0 et à 2 (jscpd sort 2 : la CI attend 1), et un `ignore` qui cache le témoin (jscpd sort 1 sans bloc : « analyzed no files »). La configuration saine est celle du dépôt (cas « passes the guard » et « this repository »). Ces cas rendent le mutant `status !== 0` non équivalent : la dette correspondante de #108 est soldée.
- **Écartées** : lire la clé `exitCode` (ne voit pas `exitCod` accepté ni une autre cause, comme pour #108) ; un test sur `failOnEmpty` seul (n'éprouve pas l'effet « une copie neuve fait échouer ») ; accepter tout code non nul (un code 2 ne fait pas échouer la même chose qu'un bloc) ; une seconde fonction de rejeu pour la production (deux copies).
- **Marqueur** : `Clone found`, ligne que jscpd imprime pour tout bloc détecté. Choisi après lecture de la sortie réelle ; le seul autre signal (le tableau de comptes) est plus fragile. Un jscpd qui le renommerait fait rougir la garde.

**Conséquences.** Aucun comportement du hub ne change ; aucun fichier de production de `src` touché. Dette soldée : « La garde de duplication de la production tient à la seule clé `exitCode: 1` » ; dette soldée aussi : le mutant équivalent `status !== 0`. Dettes nommées : une clé `ignore`, `pattern`, `path`, ou un seuil de jetons entre 51 et 54, de l'une ou l'autre configuration, n'est pas vue par le témoin (entrée étendue, cible 2 du lot) ; mutant équivalent `[NEW]` remplacé par `Clone found` pour le contrôle des tests.
- Condition de réouverture : une version de jscpd qui change `Clone found`, `[NEW]` ou son code de sortie, ou un contrôle de duplication ajouté.
- À challenger : (a) `Clone found` comme marqueur ; (b) exiger le code 1 exactement (un `exitCode: 2` fait échouer la garde) ; (c) la liste `CHECKS` dans le script plutôt que dans un fichier de configuration.

---

## #110 — Un contrôle de duplication qui n'analyse pas le nombre attendu de fichiers de `src`, ou une clé de configuration hors liste, fait échouer la CI

*`chore(ci): fail the build when a duplication check stops analysing its files` — hors US.*

**Contexte.** Dette nommée par #108 et #109 : le témoin de `scripts/duplication-guard.mjs` (deux fichiers à la racine de `src`) ne voit ni `ignore`, ni `pattern`, ni `path`, ni un seuil. Sondé le 2026-11-27 (jscpd 5.4.3, Linux) : `--reporters json --output <dossier>` écrit `statistics.total.sources` ; aux seuils de la configuration jscpd ne compte pas les fichiers trop courts (tests 51, production 53 ; 48 fichiers de production sous 5 lignes ou 50 jetons), mais avec `-k 1 -l 1` en plus de `--config` la configuration (`path`, `ignore`, `pattern`) reste honorée et le compte devient exact : tests 51, production 101, égaux au compte indépendant. Un `"ignore": ["**/themes/**"]` ajouté à la production fait tomber le compte à 91. Ces appels sortent en code 1 (beaucoup de clones à un jeton) : le code n'est pas lu. Un fichier vide n'est pas compté ; `.d.ts`, commentaire seul et `export {}` le sont.

**Décision.** Proposée par l'agent, à valider par Olivier à la revue (pas tranchée avec lui).
- **Compte** : la garde lance jscpd avec la configuration réelle plus `-k 1 -l 1`, dans le dossier courant (le vrai `src`, pas un témoin), lit le rapport JSON et exige l'égalité avec un parcours de `src` : fichiers `.ts` et `.mjs`, chemins ramenés à `/` (pour les lancements sous Windows), propriété par la liste `CHECKS` (`owns` : tests = `*.test.ts` ou dossier `test-support`, à tout niveau ; production = le reste). Si jscpd n'écrit aucun rapport (configuration rejetée), la garde échoue avec sa sortie. Ce compte est calculé : il ne devient jamais périmé, et n'exige aucun nombre écrit en dur. Limite : c'est un nombre, pas un ensemble ; un échange à somme nulle (fichiers retirés et autant ajoutés) passe, le rapport de jscpd ne listant pas les fichiers.
- **Clés** : chaque contrôle a une liste de clés permises (`allowed`) ; toute autre clé fait échouer : tests `path`, `pattern`, `baseline`, `failOnNewClones`, `failOnEmpty` ; production `path`, `ignore`, `exitCode`, `failOnEmpty`. Cela ferme les seuils (`minTokens` entre 51 et 54 passait) et les clés mal écrites que jscpd accepte en code 0. Un seuil ou une clé nouvelle (lot : `ignoreIdentifiers`) se décide, et change la liste.
- **`failOnEmpty`** n'est pas exigée : un contrôle qui n'analyse plus rien est déjà vu par le compte (0 contre N), donc la clé retirée est sans effet.
- **Rejeu du témoin** conservé : il éprouve l'effet d'une copie neuve (`failOnNewClones`, `exitCode`), que le compte ne voit pas.
- **Commande** : `src/duplication-guard.test.ts` pose aussi la commande exacte de `duplication:production` (sans option de ligne de commande, comme les deux autres) ; la dette sur les options en ligne de commande est ainsi soldée.
- **Preuve** : `src/duplication-guard.test.ts`, six configurations qui retirent des fichiers (`ignore`, `pattern`, `path`, `test-support` perdu ou gagné), un arbre sain aux fichiers à la racine et en profondeur, la configuration rejetée, quatre seuils et une clé inconnue refusés ; mutants du script tués à la main.
- **Écartées** : égalité avec le compte de jscpd aux seuils réels (53 contre 101 : le compte échouerait aujourd'hui) ; un nombre de fichiers écrit dans le script ou dans un fichier (périmé à chaque fichier ajouté) ; lire `ignore`, `pattern` et `path` pour les reproduire (réimplémente les globs de jscpd) ; une garde de présence de `failOnEmpty` (redondante avec le compte).

**Conséquences.** Aucun comportement du hub ne change ; aucun fichier de production de `src` touché. Dette soldée : « Le témoin de la garde de duplication ne voit pas `ignore`, `pattern`, `path` ni un seuil des deux configurations ». Dettes nommées : fichier vide ou extension inconnue (faux rouge sans danger) ; séparateurs et lancements locaux sous Windows non éprouvés (mutant `split(sep).join('/')` équivalent sous Linux, la CI étant `ubuntu-latest` seul) ; compte = nombre, pas ensemble ; valeurs des clés permises non vérifiées ; règle « fichiers des tests » à quatre endroits. Inchangées : bloc copié entre production et tests, code hors de `src`, seuils par défaut de jscpd (50 jetons, 5 lignes), mutant équivalent `[NEW]` remplacé par `Clone found`.
- Condition de réouverture : une version de jscpd qui change `statistics.total.sources`, `-k`/`-l` ou le nom du rapport ; une extension nouvelle dans `src`.
- À challenger : (a) le mécanisme (compte indépendant contre lecture des clés `ignore`/`pattern`/`path`) ; (b) la liste de clés permises, qui rend tout changement de seuil explicite ; (c) `-k 1 -l 1` pour un compte exact, au prix d'un second passage de jscpd (0,5 s) ; (d) `failOnEmpty` non exigée ; (e) un fichier vide dans `src` fait échouer la garde ; (f) un compte de fichiers, pas un ensemble : l'échange à somme nulle passe.

## #111 — Un export ou un fichier de production que seuls des tests utilisent fait échouer la CI

*`chore(ci): fail the build on production code that only its tests use` — hors US.*

**Contexte.** Dette nommée le 2026-11-26 : les fichiers de test sont des points d'entrée de knip, donc `npm run knip` sort en code 0 pour un export gardé en vie par son seul test (sonde sur `ws-connection-policy.ts`). Mesuré le 2026-11-27 (knip 6.48.0, Linux) : `knip --production` seul sort en code 1 sur 10 fichiers inutilisés (les scripts lancés par `npm run`, `src/seed.ts` et sa chaîne, `admission-policy.ts`) et sur le binaire `tsx` (devDependency, non listée en mode production). Une fois ces entrées déclarées, deux constats restent : `admission-policy.ts` (dormant, US-009) et l'export `accountsCreatedMessage` de `seed-users.ts`, que seul son test importait. Knip désactive les indices de configuration en mode production (`isDisableConfigHints: true`) : `--treat-config-hints-as-errors` y est sans effet ; dans le passage complet, il fait échouer une entrée de `knip.jsonc` qu'aucun fichier ne satisfait.

**Décision.** Proposée par l'agent, mécanisme validé par Olivier le 2026-11-27 ; à confirmer à la revue.
- **Second passage** `npm run knip:production` = `knip --production --config knip.production.jsonc`, étape de CI juste après `npm run knip` (0,8 s). Le passage complet reste tel quel, plus `--treat-config-hints-as-errors` (ferme la dette « Entrée périmée de `knip.jsonc` non bloquante »).
- **Configuration séparée** `knip.production.jsonc` : quatre entrées `!` (trois scripts, `src/seed.ts`), `ignoreBinaries: ["tsx"]`, `project: ["src/**/*.ts!", "scripts/**/*.mjs!"]` (sans lui, `src/test-support` et `docs/specs/scripts` sortent en faux inutilisés), `ignoreIssues` pour `admission-policy.ts` seul (fichiers), option A d'Olivier. Chaque entrée porte son commentaire de raison.
- **Preuve** : `src/knip-production.test.ts`, arbres jetables (un export et un fichier que seul un test importe échouent ; chaque entrée, `project`, `ignoreBinaries` et `ignoreIssues` retirés font échouer ; une entrée périmée de `knip.jsonc` fait échouer le passage complet), figeage du script npm et de l'étape de CI, passage du dépôt réel ; figeage des clés de `knip.production.jsonc` (`entry`, `project`, `ignoreBinaries`, `ignoreIssues`), de l'unique exception et du seul binaire : `ignoreExportsUsedInFile`, `ignoreDependencies` ou une exception de plus rougissent le test alors que knip sort en 0 ; dix-sept mutants tués à la main (messages des commits).
- **Correction du constat** : `accountsCreatedMessage` perd son `export` (`refactor`, comportement inchangé) ; son test passe par `SeedUsers.seed` (3 et 42 comptes écrits).
- **Écartées** : une clé `production` dans `knip.jsonc` (knip n'en a pas ; les entrées `!` et `ignoreBinaries` y deviennent des indices « redondant » dans le passage complet, qui sort alors en code 1) ; `ignoreIssues` sur `seed-users.ts` (cache tous ses exports) ; `ignoreExportsUsedInFile` (affaiblit toute la garde) ; `--strict` (voir `ws`).

**Conséquences.** Aucun comportement du hub ne change ; un seul fichier de production touché (`seed-users.ts`, un mot, mutants : aucun survivant). Dette soldée : « Un export importé par un test seul passe le contrôle knip », « Entrée périmée de `knip.jsonc` non bloquante ». Dettes nommées : `AdmissionPolicy` écartée ; `ws` et `jscpd` en devDependencies ; quatre limites du passage production (exports des fichiers d'entrée, indices coupés en mode production, liste d'entrées tenue à la main, `--strict` non lancé).
- Condition de réouverture : une version de knip qui change les entrées `!`, `ignoreIssues` ou les indices en mode production ; US-009 (retrait de l'exception).
- À challenger : (a) configuration séparée plutôt qu'une clé de plus ; (b) `project` explicite ; (c) `--treat-config-hints-as-errors` sur le passage complet seulement ; (d) ordre des étapes (juste après `npm run knip`) ; (e) `ignoreIssues` pour `admission-policy.ts` plutôt qu'`ignoreFiles` ; (f) la liste d'entrées tenue à la main ; (g) les clés permises figées par un test et non par un script comme `duplication-guard.mjs` ; (h) la sortie vide exigée sur l'arbre propre (faux rouge possible à une montée de version de knip).

---

## #112 — SonarQube Cloud vient en complément des gardes de CI, d'abord en informatif, sur le hub seul

*`docs(specs): frame a free code quality service next to the CI guards` — hors US.*

**Contexte.** Les gardes de qualité du hub sont maison et locales : ESLint `complexity` (≤ 8), jscpd (#108 à #110), knip et `knip:production` (#111), dependency-cruiser (#103), Stryker (#104), couverture v8 (90 %). Elles ne mesurent ni la complexité cognitive (dette ouverte), ni les points de sécurité, ni la couverture et la duplication sur le seul code neuf. Un service gratuit pour dépôts publics peut les ajouter. Lectures du 2026-11-27 ; chaque affirmation porte son URL, ce qui n'a pas pu être lu est écrit « non vérifié ».

**Décision.** Cadrage tranché avec Olivier le 2026-11-27 (interview) ; la configuration est hors de cette PR.
1. **En complément, rien n'est retiré.** Les gardes locales sont déterministes et rejouables par les agents ; le service ajoute ce qu'elles ne mesurent pas : complexité cognitive, points de sécurité, couverture et duplication sur code neuf. Knip, dependency-cruiser et Stryker restent seuls à garder leur domaine (imports et exports morts, couches, mutants) : Sonar n'en couvre aucun. Le service ne remplace pas non plus jscpd (autre mesure, autre seuil) ni `complexity` ≤ 8.
2. **Service : SonarQube Cloud** (ex-SonarCloud).
3. **Informatif d'abord** : non bloquant, aucune étape de CI qui échoue, quelques PR en observation pour mesurer les faux positifs ; puis une session dédiée le rend bloquant. Raison : qu'une règle non calibrée ou une panne du service ne bloque pas les fusions.
4. **Hub seul pour l'essai** ; firmware (C++) et Angular suivent si l'essai convainc, une session par dépôt.
- **Même genre de faux vert** : un `// NOSONAR`, un `sonar.exclusions` (ou `sonar.coverage.exclusions`, `sonar.cpd.exclusions`) est à Sonar ce que `eslint-disable` et `jscpd:ignore` sont aux gardes maison. La mise en place devra le garder (une garde du même genre que `duplication-guard.mjs`, ou un test), et le remède reste un `refactor`, jamais une exclusion.

**Ce qui est vérifié (lu le 2026-11-27).**
- **Plan gratuit pour dépôts publics** : « Free forever », « Public, OSI-licensed repos », mêmes fonctions que le plan Pro (<https://www.sonarsource.com/pricing> ; la page `/plans-and-pricing/sonarqube-cloud/` n'a pas pu être lue). Le plan OSS analyse un nombre illimité de dépôts publics, aucun privé ; analyse de branches et de PR illimitée (<https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/subscription-plans>). Le plan Free (privé, 50k lignes) n'analyse que la branche principale et les PR qui la visent ; ce n'est pas le nôtre. Inscription : créer l'organisation, puis le lien « Get SonarQube for OSS » (<https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/signing-up-for-plan>). Annonce : « The plan is available for public projects » (<https://community.sonarsource.com/t/introducing-the-new-free-oss-plan-in-sonarqube-cloud/176923>). Limite de lignes du plan OSS : non vérifié.
- **Licence** : la page de tarification dit « OSI-licensed » sans lister de licence ; la formule « MIT, Apache-2.0, GPL, and more » n'a pas été retrouvée : non vérifié. ISC figure dans la liste de l'OSI (<https://opensource.org/licenses>). Le dépôt déclare `"license": "ISC"` dans `package.json` et n'a aucun fichier `LICENSE` : aucune page lue n'exige le fichier, ni ne dit comment Sonar juge la licence (non vérifié). Dette nommée.
- **Quality gate** : « Sonar way » est le gate par défaut, en lecture seule ; sur une PR, seules les conditions sur code neuf s'appliquent : fiabilité, sécurité et maintenabilité à A, points de sécurité revus, couverture ≥ 80 %, duplication ≤ 3 % (<https://docs.sonarsource.com/sonarqube-cloud/standards/managing-quality-gates/introduction-to-quality-gates> et <https://docs.sonarsource.com/sonarqube-cloud/improving/quality-gates>). **Gate personnalisé : les sources se contredisent.** La page des plans liste « Custom quality gates » dans la section OSS (sans valeur), l'annonce du plan écrit « Custom quality standards », mais la page des gates ne l'ouvre qu'aux plans « Team and Enterprise ». Non tranché ; on part du gate par défaut, et la mise en place le constate sur l'organisation réelle. Bloquer une fusion passe par la décoration de la PR (même page) ; un contrôle requis de GitHub : non vérifié.
- **PR de forks et `SONAR_TOKEN`** : GitHub restreint les secrets de l'événement `pull_request` (propos cité dans <https://community.sonarsource.com/t/securely-analyzing-prs-from-forks-in-github-actions-without-exposing-sonar-token/180838>, sans réponse officielle sur cette page). Un membre de Sonar écrit que l'analyse en CI des PR de forks expose le jeton, que l'analyse automatique les traite mieux mais sans couverture, et que les contournements sont compliqués et peu pris en charge (<https://community.sonarsource.com/t/no-sonarcloud-analysis-available-for-prs-from-fork/132569/2>). Le dépôt est public : l'étape devra se sauter sans jeton, sans jamais l'exposer ; pas de contournement `workflow_run` dans l'essai.
- **TypeScript** : ECMAScript jusqu'à 2026 et TypeScript jusqu'à 7 ; le scanner embarque son Node sur Linux x64 (v22.12+ ou v24+ en cas de Node externe) ; analyse des seuls `sonar.sources` ; `node_modules`, `dist` et `.d.ts` exclus par défaut (<https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/languages/javascript-typescript-css>). Couverture : tout rapport LCOV, propriété `sonar.javascript.lcov.reportPaths`, rapport produit avant le scanner ; Vitest et v8 ne sont pas cités (<https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/test-coverage/javascript-typescript-test-coverage/>). La règle `typescript:S3776` s'appelle « Cognitive Complexity » ; son seuil par défaut (15, de mémoire d'un modérateur) : non vérifié (<https://community.sonarsource.com/t/rule-typescript-s3776-does-not-work-on-vue-script-setup-files-with-lang-ts/138238>). Le traitement des fichiers de test (`sonar.tests`) : non vérifié.
- **Serveur MCP** : il existe, hébergé par SonarQube Cloud (`https://api.sonarcloud.io/mcp`), jeton utilisateur ou OAuth ; certains outils exigent un plan Team ou Enterprise ou l'abonnement Vortex ; gratuité de l'ensemble : non vérifié (<https://docs.sonarsource.com/sonarqube-cloud/ai-capabilities/sonarqube-mcp-server>, <https://docs.sonarsource.com/sonarqube-mcp-server/setup/sonarqube-cloud-hosted.md>). Hors de l'essai.

**Conditions à vérifier avant la session de mise en place.** (a) La licence : `LICENSE` ISC à la racine si l'organisation OSS le demande, sinon dette ouverte. (b) Le plan réel de l'organisation créée (OSS) et ses limites. (c) Le gate personnalisé, disponible ou non. (d) Un rapport LCOV : `vitest.config.ts` ne déclare pas le reporter `lcov` aujourd'hui ; l'ajouter est un changement de configuration de la session suivante. (e) Le comportement d'une PR de fork sans jeton.

**Conséquences.** Aucun comportement du hub ne change ; aucun code, test, CI ni configuration touché. Dettes nommées dans `DEBTS.md` : licence, gate personnalisé, mode informatif, firmware et Angular non couverts ; « Complexité cognitive non mesurée » renvoie ici.
- **Sessions suivantes proposées, à valider par Olivier** : `chore(ci): analyse the pull requests with SonarQube Cloud` (informatif, hub seul, `SONAR_TOKEN` en secret du dépôt, `sonar-project.properties`, aucune étape qui échoue, aucun nouveau garde bloquant) ; puis, après les PR observées, une session qui rend la porte bloquante.
- Condition de réouverture : la licence ou le plan OSS refusés pour ce dépôt ; un faux positif récurrent sans remède autre qu'une exclusion ; un service qui change de plan gratuit.
- À challenger : (a) garder toutes les gardes maison plutôt que retirer `complexity` au profit de la complexité cognitive ; (b) SonarQube Cloud plutôt qu'un service concurrent, non comparé ; (c) l'informatif d'abord, sans seuil de sortie chiffré (le nombre de PR observées reste à fixer) ; (d) le hub seul.

---

## #113 — Un contrôle de duplication de la production qui ne voit plus une copie à un nom près fait échouer la CI

*`chore(ci): fail the build on production code duplicated up to a name` — hors US.*

**Contexte.** Dette nommée par #110 : jscpd ne voit que les copies exactes. Mesuré le 2026-11-28 (jscpd 5.4.3) avec `--ignore-identifiers` sur la production : 4 blocs dans 7 fichiers, code de sortie 1 (la clé `ignoreIdentifiers: true` du JSON a le même effet que l'option, vérifié sur l'arbre réel ; valeurs permises : `true`, `false`, `"blind"`, `"consistent"`, autre chose refusé comme configuration). Sur les tests : 254 blocs aujourd'hui, 336 avec l'option (+82).

**Décision.** Proposée par l'agent, à valider par Olivier à la revue (pas tranchée avec lui).
- **Refactor d'abord** : les 4 blocs se règlent sans changer un comportement (`readBoundedInteger` pour `PORT` et `MAX_REQUESTS_PER_MINUTE`, messages inchangés ; `paginate` pour les deux services ; `sendPage` pour les deux `GET` de liste, corps `400` identique ; déstructuration dans `rowToQuestion`). Filet : Stryker à 100 % sur les 7 fichiers avant le premier `refactor`, puis sur les fichiers touchés.
- **Production seule** : `"ignoreIdentifiers": true` dans `.jscpd.production.json`. Pas dans `.jscpd.tests.json` : cela ferait échouer le contrôle des tests ou en régénérerait l'état avec 82 copies de plus.
- **Garde** : `ignoreIdentifiers` entre dans `allowed` de la production (et d'elle seule) ; le témoin de la production est désormais une copie dont tous les identifiants sont renommés : une clé absente, mal orthographiée ou à `false` laisse passer le témoin (code 0) et fait échouer la garde. Le témoin des tests reste une copie exacte. `src/duplication-guard.test.ts` porte quatre cas (clé absente, mal orthographiée, `false`, de mauvais type).
- **CI** : aucune étape ajoutée, `npm run duplication:production` couvre déjà ; le script npm reste sans option de ligne de commande.
- **Écartées** : l'option sur les tests ; `"consistent"` (mêmes 4 blocs aujourd'hui ; `true` correspond à l'option de la ligne de commande) ; un `ignore` des clones trouvés.

**Conséquences.** Aucun comportement du hub ne change. Dette réécrite : « Le contrôle de duplication ne voit que… » (seuils et littéraux restent ouverts) ; mise à jour : « Duplication des tests » (336 avec l'option) ; inchangées : valeurs des clés non vérifiées (étendue à `ignoreIdentifiers`), bloc copié entre production et tests.
- Condition de réouverture : une version de jscpd qui change `ignoreIdentifiers` ou ses valeurs ; un faux positif sans remède autre qu'une exclusion.
- À challenger : (a) `true` plutôt que `"consistent"` ; (b) témoin renommé seul pour la production ; (c) `readBoundedInteger` et `sendPage` extraits par la PR, deux sites chacun ; (d) l'option refusée aux tests.

---

## #114 — Introduire l'analyse SonarQube Cloud est une décision de conception

*`chore(ci): analyse the pull requests with SonarQube Cloud` — hors US.*

**Contexte.** #112 a cadré SonarQube Cloud (complément, informatif, hub seul) et laissé la mise en place à cette session. Le choix du mécanisme, de la configuration et de l'ordre des étapes est celui de l'agent, à valider par Olivier à la revue. Valeurs données par Olivier : organisation `odehel`, projet `ODehel_quiz-live-server`, plan **Free** de l'organisation (pas de gate personnalisé : « Sonar way »). Docs lues le 2026-11-28 : l'action officielle est `SonarSource/sonarqube-scan-action@v7` avec `SONAR_TOKEN` en `env`, la récupération complète de l'historique est conseillée (déjà `fetch-depth: 0`) (<https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/ci-based-analysis/github-actions-for-sonarcloud>). La page ne donne pas les noms des clés de `sonar-project.properties` : `sonar.organization` et `sonar.projectKey` sont ceux du scanner, non relus ici.

**Décision.**
1. **Mécanisme : deux étapes du job `verify`, après `npm run test:coverage`** (le rapport lcov doit exister). La première (`id: sonar-token`) lit le secret dans son `env` et écrit `present=true` si le jeton existe, sinon une notice, sans échouer. La seconde lance l'action si `present` et si la PR ne vient pas d'un fork, en `continue-on-error: true`. Un `if` ne lit pas `secrets` : d'où l'étape de test du jeton ; `env` de workflow ou de job est exclu par les tests qui figent `ci.yml`. Sans jeton (secret non posé, PR de fork, Dependabot), rien ne tourne et rien n'échoue ; dès que le secret est posé, la prochaine exécution analyse, sans nouvelle PR. Aucun contournement `workflow_run` (#112).
2. **Workflow séparé écarté** : il isole mieux une panne de Sonar, mais refait `npm ci` et les tests avec couverture (durée) ; `continue-on-error` donne le même résultat sur le résultat du job. Contrepartie : une analyse cassée laisse `verify` vert (dette).
3. **Informatif** : pas de `sonar.qualitygate.wait`, aucune étape qui échoue à cause de Sonar ; une garde le fige. Aucune garde maison retirée ni affaiblie.
4. **Configuration `sonar-project.properties` à la racine** : sources `src`, tests `src`, séparés par `sonar.test.inclusions` et un `sonar.exclusions` **de même valeur décidée** (`**/*.test.ts,src/test-support/**`, exigée telle quelle par la garde). Cette exclusion sépare : Sonar exige des ensembles disjoints, et les tests partagent `src` avec la production. `src/test-support` (3 `.mjs` d'aide aux tests, lancés en processus enfant) est classé en tests : ce n'est pas du code livré. La couverture est lue dans `coverage/lcov.info` ; `vitest.config.ts` garde `text` et ajoute `lcov`, retire les rapports clover et json que rien ne lit (le reporter `lcov` écrit aussi `coverage/lcov-report/`, au format html, ignoré par git) ; seuils de 90 % inchangés.
5. **Garde (#112)** : `src/sonar-guard.test.ts` (un test sous `src`, pas de script ni d'entrée knip) échoue sur `NOSONAR` dans les `.ts` et `.mjs` de `src`, sur `sonar.exclusions` ou `sonar.test.inclusions` différent de la valeur décidée, et sur `sonar.coverage.exclusions`, `sonar.cpd.exclusions`, `sonar.test.exclusions`, `sonar.global.exclusions`, `sonar.inclusions` et tout `sonar.issue.ignore.*` ; il fige l'étape de CI (place après les tests, `continue-on-error`, condition de fork, secret en deux endroits seulement) et le lien entre le rapport de Vitest et la propriété lcov.
6. **Prérequis côté Sonar, hors dépôt** : poser le secret `SONAR_TOKEN` ; **désactiver l'analyse automatique du projet** (avec elle, le scanner de la CI échoue : « You are running CI analysis while Automatic Analysis is enabled ») ; le job ne l'échouerait pas, grâce à `continue-on-error`, mais rien ne serait analysé.

**Constaté sur la PR #272** (secret posé par Olivier, run 46130550213, tentative 2, lu dans les logs du job) : « ANALYSIS SUCCESSFUL », « Pull request 272 for merge into main » (l'analyse automatique n'est plus active) ; « Excluded sources » et « Included tests » portent la valeur décidée, 157 fichiers indexés, aucune erreur « can't be indexed twice » ; `coverage/lcov.info` lu sans avertissement de chemin ; « Quality Gate passed », 0 nouveau constat. **Non constaté** : la couverture réellement importée (0,0 % sur code neuf, la PR ne touche aucun fichier de production) et la règle `typescript:S3776` (une PR n'analyse que les fichiers modifiés) ; à voir sur la première analyse de `main` (dettes). L'agent n'avait ni jeton ni accès à Sonar : ces constats sont ceux d'Olivier et du coordinateur.

**Conséquences.** Aucun comportement du hub ne change. Dettes : « Complexité cognitive non mesurée » (reste, mesure non prouvée), « Licence » (réécrite), « Gate personnalisé » (plan Free), « Informatif » (une analyse cassée ne se voit pas ; couverture importée à constater) et « garde Sonar : champ et contournements non gardés » (neuve) ; « firmware et Angular non couverts » inchangée.
- Condition de réouverture : une analyse qui contredit la séparation sources/tests ; une version de l'action ou du scanner qui change ses entrées ; un faux positif récurrent sans remède autre qu'une exclusion.
- À challenger : (a) deux étapes dans `verify` plutôt qu'un workflow séparé ; (b) `continue-on-error` qui rend une analyse cassée invisible ; (c) la valeur exacte de la séparation, figée par la garde ; (d) `src/test-support` classé en tests ; (e) `@v7` par étiquette, comme les autres actions, plutôt qu'épinglée par hachage ; (f) la couverture de la CI lue en lcov sans les `.mjs` de `src`.

---

## #115 — Les dépendances se mettent à jour par Dependabot, une fois par mois, les majeures une à une

*`chore(ci): update the dependencies automatically` — hors US.*

**Contexte.** Les dépendances n'avancent que lorsqu'une session les touche à la main (mise à jour du 2026-10-30 : 11 constats `npm audit` avant, 3 élevées de production). Plusieurs dettes attendent une montée de version (`esbuild` sous `vite`, `thread-stream`, `semver`). Le dépôt est public sur GitHub ; Dependabot n'y demande ni jeton ni service tiers. Docs lues le 2026-11-28 (<https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference>) : `cooldown` ne vaut que pour les mises à jour de version, pas celles de sécurité, avec `default-days` et un défaut de 3 jours sans configuration ; `groups.<nom>.applies-to` vaut `version-updates` ou `security-updates` (défaut : `version-updates`), `patterns` accepte `*`, `update-types` accepte `minor`, `patch`, `major` ; une dépendance hors de tout groupe a sa propre PR ; `monthly` s'exécute le premier jour du mois ; `open-pull-requests-limit` vaut 5 par défaut et ne régit pas les mises à jour de sécurité (limite fixe de 10) ; `commit-message.prefix` s'applique à tous les messages tant que `prefix-development` n'est pas posé.

**Décision.** Tranchée avec Olivier le 2026-11-28 ; la mise en place est `.github/dependabot.yml`.
1. **Mécanisme : Dependabot**, version 2, deux entrées à la racine (`directory: "/"`) : `npm` et `github-actions`. Rien d'autre que les clés ci-dessous (ni `assignees`, `reviewers`, `labels`, `versioning-strategy`).
2. **Mensuel pour tout** : `schedule.interval: "monthly"` aux deux entrées. Le rythme d'une entrée vaut aussi pour les majeures. Les mises à jour de sécurité de GitHub (alertes) passent hors de ce rythme.
3. **Majeures une par une** : `npm` n'a qu'un groupe, `minor-and-patch` (`applies-to: version-updates`, `patterns: ["*"]`, `update-types: ["minor", "patch"]`). Aucune majeure n'est dans un groupe : une PR par dépendance. `open-pull-requests-limit: 5` (la valeur par défaut, écrite pour être lue).
4. **Cooldown de 7 jours** (`cooldown.default-days: 7`) aux deux entrées : une version fraîchement publiée n'est proposée qu'après une semaine. Sans effet sur les alertes de sécurité.
5. **Préfixe `chore(deps)`** aux deux entrées. `prefix-development` n'est pas posé : la doc dit que `prefix` s'applique alors à tous les messages, dépendances de développement comprises.
6. **`@types/node` traité comme les autres majeures** : aucune règle `ignore`. Sa majeure arrive en PR ; Olivier la refuse à la revue si elle dépasse `.nvmrc`.
7. **Aucune garde** : pas de test de forme du fichier, pas de nouveau parseur YAML, pas d'entrée knip (YAGNI). GitHub signale une configuration invalide dans l'onglet Dependabot du dépôt, pas en CI.
- **Écartées** : Renovate (service et configuration de plus ; Dependabot suffit) ; le rythme hebdomadaire (trop de PR à relire pour un hub en TDD où chaque PR se relit) ; une règle `ignore` sur `@types/node` (une règle qui masque, à lever à la main) ; un test de forme de `dependabot.yml`.

**Conséquences.** Aucun comportement du hub ne change ; ni `ci.yml`, ni `package.json`, ni code, ni test touchés. Dettes nommées dans `DEBTS.md` : « Dependabot non prouvé avant la fusion » et « Les PR Dependabot n'ont pas le secret `SONAR_TOKEN` ». Chaque PR Dependabot passe la CI du dépôt comme les autres ; l'analyse SonarQube Cloud s'y saute sans jeton (#114).
- Condition de réouverture : un lockfile que Dependabot ne sait pas résoudre (`--legacy-peer-deps`) ; plus de PR que la revue n'en absorbe ; une majeure qui passe la revue sans que la CI l'arrête ; une option de Dependabot qui change de sens.
- À challenger : (a) le mensuel pour les majeures, qui retarde de jusqu'à un mois une majeure utile ; (b) 7 jours de cooldown, valeur non mesurée ; (c) `open-pull-requests-limit: 5` écrit alors que c'est le défaut ; (d) aucune garde : une configuration invalide ne se voit que dans l'onglet Dependabot ; (e) un seul groupe `minor-and-patch` qui mêle production et développement, une régression y devient une PR à bisecter.

---

## #116 — `POST /api/v1/games/:id/start` est la seule porte vers `OPEN` ; `PUT` et `PATCH` refusent `PENDING → OPEN`

*`docs(specs): frame the first playable game` — US-010 CA-23, 25, 36 ; jalon `docs/specs/JALON-premiere-partie-jouable.md`.*

**Contexte.** US-010 CA-23, 25 et 36 laissaient `PUT` et `PATCH` faire passer une partie de `PENDING` à `OPEN`, alors que seul `POST /start` assigne les buzzers aux participants (CA-65 à 67) et prévient la couche WebSocket (CA-61). Une partie ouverte par `PUT` n'aurait aucun `GPA_BUZZER_SUB` : toute réponse serait ignorée pour `UNKNOWN_PARTICIPANT` (US-011 CA-22). Le code ne contient encore aucune route de partie.

**Décision.** Sur choix d'Olivier (2026-11-28), recommandation de l'agent.
1. `PENDING → OPEN` ne passe que par `POST /start`. `PUT` ou `PATCH` avec `status: "OPEN"` sur une partie `PENDING` répond `422 INVALID_TRANSITION` (code existant, CA-26 à 29).
2. Via `PUT` et `PATCH`, seule `OPEN → COMPLETED` reste permise (CA-25, utilisée par la fin anticipée du smoke, décision #121).
3. CA-23, 25 et 36, le tableau de la machine à états, les curl et les corps d'exemple d'US-010 sont réécrits ; aucun CA n'est ajouté ni renuméroté.

- **Écartées** : `PUT`/`PATCH` vers `OPEN` qui fait la même assignation que `/start` (deux chemins à garder identiques, pour un usage que le CDC ne demande pas) ; livrer `/start` seul et repousser `PUT`/`PATCH` (le CDC de `PUT` serait resté faux).

**Conséquences.** `PUT` avec `status` égal au statut courant n'est pas dit par le CDC (constat dans `DEBTS.md`). Les diagrammes d'US-010 ne sont pas régénérés (`DEBTS.md`).
- Condition de réouverture : un besoin d'ouvrir une partie sans passer par `/start` (par exemple un outil d'administration).
- À challenger : (a) `422 INVALID_TRANSITION` plutôt qu'un code propre à la porte unique ; (b) le message de l'erreur n'est pas dit.

---

## #117 — Une partie active est une partie ni `COMPLETED` ni `IN_ERROR`, partout ; une seule partie active, sans `game_id` dans le pilotage

*`docs(specs): frame the first playable game` — US-010 CA-7, 52 ; US-008 CA-38, 39.*

**Contexte.** Trois définitions coexistaient : US-010 CA-7 « `PENDING` ou `OPEN` », US-008 CA-38 « pas `COMPLETED` » et US-010 CA-52 / US-011 (§ unicité) « `NOT IN ('COMPLETED', 'IN_ERROR')` ». Lue à la lettre, CA-7 laisse créer une seconde partie pendant `QUESTION_OPEN`, et le pilotage WebSocket, qui n'a pas de `game_id`, ne saurait plus laquelle piloter. US-010 CA-52 renvoyait en outre à « US-008 CA-31 », qui est le CA du `PUT` identique ; la garde est US-008 CA-38 et CA-39.

**Décision.** Sur choix d'Olivier (2026-11-28), recommandation de l'agent.
1. **Active** : statut ni `COMPLETED` ni `IN_ERROR` (`PENDING`, `OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `QUESTION_CLOSED`). Une seule à la fois (CA-7 réécrit, `409 ACTIVE_GAME_EXISTS`, requête `NOT IN ('COMPLETED', 'IN_ERROR')`).
2. Même définition pour la garde `QUIZ_IN_USE` : US-008 CA-38 (état ni `COMPLETED` ni `IN_ERROR`) et CA-39 (`COMPLETED` ou `IN_ERROR` seulement : `204`) alignés ; les renvois « CA-31 » d'US-010 et d'US-011 corrigés en CA-38 et CA-39.
3. **Pas de `game_id`** dans les messages de pilotage WebSocket : le hub résout la partie active.

- **Écartées** : garder « `PENDING` ou `OPEN` » et porter un `game_id` dans le pilotage (messages plus lourds pour un cas que l'unicité exclut) ; tenir `IN_ERROR` pour actif (la partie est finale, DELETE reste possible).

**Conséquences.** Une partie bloquée en `QUESTION_*` ou `OPEN` après un crash bloque `POST /games` tant qu'elle n'est pas supprimée (US-019 repoussée, `DEBTS.md`). Aucun CA n'est ajouté.
- Condition de réouverture : une seconde partie simultanée voulue (tournoi, deux salles).
- À challenger : (a) une partie `IN_ERROR` n'est pas active alors qu'elle n'est pas reprenable (US-019 CA-5) ; (b) les messages d'erreur de `409` et `403` ne changent pas.

---

## #118 — Assignation des buzzers par ordre de connexion ; la réponse de `POST /start` expose le `buzzer_username` de chaque participant

*`docs(specs): frame the first playable game` — US-010 CA-65 à 67, nouveau CA-68.*

**Contexte.** US-010 CA-65 assigne les buzzers connectés aux participants par ordre de connexion, mais ni la réponse de `/start`, ni `GET`, ni `game_state_sync` ne disent au maître quel buzzer est quel participant : il ne voit que des usernames (`buzz_locked.buzzer_username`, `connected_buzzers`). Le registre du code (`ws-route.ts`) n'a pas de `connectedAt`, et une reconnexion du même `sub` garde sa place dans la `Map`, alors que `connectedAt` serait renouvelé.

**Décision.** Sur choix d'Olivier (2026-11-28), recommandation de l'agent.
1. L'assignation reste celle d'US-010 CA-65 à 67 (par `connectedAt` croissant, parmi les buzzers).
2. **Nouveau CA-68** : la réponse de `POST /api/v1/games/:id/start` porte `buzzer_username` pour chaque participant, `null` s'il n'a pas de buzzer (CA-66). Format ajouté à US-010.
3. Les autres routes de parties ne portent pas ce champ.

- **Écartées** : exposition nulle (le maître ne peut pas dire qui tient quel buzzer) ; choix du buzzer de chaque participant par le maître (nouveau CA, nouveau message, non demandé).

**Conséquences.** Après un rechargement d'Angular, l'association n'est plus lisible (aucune route ne la rend) : constat dans `DEBTS.md`. Le registre doit porter `connectedAt` : tranche 6 du jalon. Le sens de `connectedAt` après reconnexion (nouvelle date, ou date de la première connexion) n'est pas dit par US-009 (`DEBTS.md`).
- Condition de réouverture : Angular a besoin de l'association après un rechargement (la rendre par `GET /games/:id` ou `game_state_sync`, US-019 CA-14).
- À challenger : (a) `buzzer_username` seulement dans la réponse de `/start` ; (b) un buzzer qui se connecte après `/start` n'est jamais assigné (US-011 CA-22) ; (c) l'ordre d'une reconnexion.

---

## #119 — Points d'une question : points entiers de la question, sans bonus ; classement : score décroissant puis temps cumulé croissant ; temps SPEED d'un non-gagnant = 0

*`docs(specs): frame the first playable game` — `docs/shared/VISION.md` (§ Points et classement), US-011 CA-24, US-012 CA-27, US-013 CA-3, US-014 CA-6.*

**Contexte.** Aucun CDC n'écrit la formule des points : les exemples (US-005, US-011, US-012) laissent lire « `points` de la question » sans le dire. US-014 CA-6 renvoie à des « règles de départage définies dans VISION.md » qui n'y étaient pas. En SPEED seul le gagnant a une ligne dans `T_GAME_ANSWER_GAA` (US-012 CA-27), donc le temps cumulé d'un non-gagnant ne compte rien pour la question.

**Décision.** Sur choix d'Olivier (2026-11-28), recommandation de l'agent. La règle s'écrit une fois, dans VISION.md, et les US y renvoient.
1. MCQ : `points` de la question pour une réponse égale à la bonne, `0` sinon. SPEED : `points` pour le joueur validé, `0` pour les autres. Pas de bonus de rapidité.
2. Score cumulé = somme des `points_earned` ; temps cumulé = somme des `GAA_TIME_MS` persistés (MCQ sans réponse : `time_limit * 1000` ; SPEED non-gagnant : `0`).
3. Classement : score décroissant, puis temps cumulé croissant (US-013 CA-3).

- **Écartées** : départage par le seul score avec rangs ex æquo (perd l'information de rapidité que les CDC persistent déjà) ; bonus de rapidité proportionnel sur MCQ (règle neuve, que les exemples ne montrent pas).

**Conséquences.** Deux participants au même score et au même temps : la règle n'existe pas (`DEBTS.md`). Un SPEED non gagné fait gagner du temps relatif à un MCQ raté (`time_limit * 1000`) : conséquence de l'asymétrie décidée par US-012 CA-27, assumée.
- Condition de réouverture : un bonus de rapidité demandé ; un départage jugé injuste en jeu réel.
- À challenger : (a) un joueur qui rate un MCQ cumule `time_limit * 1000` alors qu'un non-gagnant SPEED ne cumule rien, ce qui pénalise le MCQ en départage ; (b) l'égalité parfaite ; (c) la règle écrite dans VISION.md et non dans une US.

---

## #120 — Un message `game_completed` porte le classement final aux buzzers et à Angular ; US-013 reste repoussée

*`docs(specs): frame the first playable game` — US-011 CA-31 et format des messages, US-012 CA-33.*

**Contexte.** Aucun message n'était prévu à la transition vers `COMPLETED` (US-011 CA-31, US-012 CA-33) : les buzzers ne recevaient que leur score individuel (`question_result`), et US-014 CA-4 refuse `trigger_intermediate_ranking` en `COMPLETED`. Le classement final n'existait que par la route REST d'US-013, que le jalon repousse.

**Décision.** Sur choix d'Olivier (2026-11-28), recommandation de l'agent.
1. Après la dernière question, la partie passe en `COMPLETED` (écrit en base), puis le serveur diffuse `game_completed` à tous les buzzers connectés et à Angular.
2. Format : `{ "type": "game_completed", "ranking": [ { "rank", "participant_name", "cumulative_score", "total_time_ms" } ] }`, mêmes entrées et même ordre que le `ranking` de `question_result_summary` ; tous les participants y figurent ; le classement est calculé sur les scores persistés et selon la règle de la décision #119.
3. Le message vaut pour une dernière question MCQ et SPEED (US-012 CA-33 renvoie à US-011 CA-30 et CA-31). Aucun CA n'est ajouté : CA-31 est complété.
4. US-013 (REST) reste repoussée ; son CA-3 est la règle de tri commune.

- **Écartées** : US-013 dans le jalon (les buzzers n'auraient aucun signal de fin) ; `trigger_intermediate_ranking` en `QUESTION_CLOSED` avant la dernière question (US-014 dans le jalon, et toujours aucun message de fin).

**Conséquences.** Le format est une invention de cette session : le firmware et Angular doivent l'accepter (`DEBTS.md`). Un buzzer ou Angular déconnecté à cet instant ne reçoit rien ; US-013 ou US-019 le rattraperont.
- Condition de réouverture : le firmware ou Angular demandent un autre format ; US-013 livrée (le message et la route doivent alors donner le même classement).
- À challenger : (a) `participant_order` absent du classement, alors qu'US-013 CA-4 et US-014 CA-3 le portent ; (b) diffusion à tous les buzzers, participants ou non ; (c) le message n'est jamais redit.

---

## #121 — Le minimum de 10 questions par quiz est conservé pour le jalon

*`docs(specs): frame the first playable game` — US-008 CA-1 et 5, aucun CA modifié.*

**Contexte.** Le scénario voulu du jalon (une question MCQ puis une SPEED) tient en deux questions, alors qu'un quiz en exige au moins 10 (US-008 CA-1, CA-5, CA-29).

**Décision.** Sur choix d'Olivier (2026-11-28), recommandation de l'agent. Aucun CA ne change. Le smoke crée 10 questions mêlant MCQ et SPEED, crée un quiz, joue les deux premières, puis termine la partie tôt par `PUT` `OPEN → COMPLETED` (US-010 CA-25 ; la partie doit être revenue en `OPEN` après la dernière correction).

- **Écartées** : abaisser le minimum pour le jalon (CA-1, 5 et 29 à rouvrir puis à remonter) ; minimum configurable (CA neuf, non demandé).

**Conséquences.** Le smoke crée dix questions : un peu long, mais sans CA touché. Le `PUT OPEN → COMPLETED` depuis `QUESTION_*` n'est pas défini (`DEBTS.md`), donc la fin anticipée ne se fait qu'entre deux questions.
- Condition de réouverture : la création des 10 questions pèse trop pour jouer en famille (script de graine, minimum configurable).
- À challenger : (a) le smoke ne joue pas la partie jusqu'à la dernière question, donc `game_completed` après la 10e n'est prouvé que par un test du serveur assemblé (tranche 15) ; (b) une fin anticipée par `PUT` ne diffuse pas `game_completed` (le CDC ne le dit pas).

---

## #122 — Seuls les buzzers comptent contre le plafond de 10 connexions WebSocket

*`docs(specs): frame the first playable game` — US-009 CA-12, CA-16, code `4005` ; clôt la dette B.*

**Contexte.** `ws-route.ts` refuse (`4005`) toute entrée quand `registry.size >= maxConnections` (10 dans `index.ts`) et le registre contient l'admin : avec 10 buzzers, l'admin, onzième, est refusé (sondé le 2026-11-20). CA-12 dit « maximum 10 buzzers », CA-16 « maximum 1 admin », le tableau des codes dit « 10 buzzers » ; US-010 CA-8 permet 10 participants.

**Décision.** Sur choix d'Olivier (2026-11-28), recommandation de l'agent.
1. Le plafond de 10 compte les **buzzers** uniquement ; l'admin a son propre emplacement (CA-16) et n'est jamais refusé en `4005`.
2. Un buzzer qui se reconnecte avec le même `sub` ne prend pas de place de plus (comportement actuel).
3. US-009 CA-12, CA-16 et le code `4005` sont précisés. Le code n'est **pas** conforme : la tranche 14 du jalon, `fix(websocket): count only buzzers against the connection cap`, le corrige, avec un test à 10 buzzers et un admin.

- **Écartées** : 10 connexions au total, donc 9 joueurs au plus (US-010 CA-8 serait à abaisser à 9) ; laisser le CDC muet.

**Conséquences.** La dette B de `DEBTS.md` est reformulée : le CDC est tranché, le code reste à corriger.
- Condition de réouverture : plus de 10 buzzers physiques ; un second écran d'admin.
- À challenger : (a) l'admin est exclu du plafond mais le hub n'a aucune limite de mémoire autre que le débit par IP (15 connexions par minute) ; (b) la tranche 14 est indépendante : on peut la faire plus tôt.

---

## #123 — `quizzes/` est une fonctionnalité nommée dans `.dependency-cruiser.cjs` ; l'existence d'une question lui vient d'un port local

*`feat(quizzes): create a quiz from at least ten ordered questions` — US-008 CA-1 à 14 et 45 à 50, tranche 2 du jalon. Applique #103 (un dossier sous `src/` se nomme par une décision de conception) ; #1 à #122 ne sont pas modifiées.*

**Contexte.** #103 fait échouer `npm run layers` pour tout dossier de `src/` absent de la liste des couches. Le jalon (tranche 2) crée `src/quizzes/`. CA-8 exige qu'un quiz ne référence que des questions existantes : `quizzes/` doit les connaître sans importer un fichier concret de `questions/` (règle `feature-does-not-import-concrete-of-another-feature`).

**Décision.** Proposée par l'agent, à valider par Olivier à la revue (pas tranchée avec lui).
1. **`quizzes` rejoint la liste des fonctionnalités** de `.dependency-cruiser.cjs` (`FEATURES`) ; aucune règle n'est ajoutée ni relâchée. `src/dependency-layers.test.ts` gagne trois cas : `quizzes/` importe `common/` et les interfaces d'une autre fonctionnalité ; il n'importe pas un fichier concret d'une autre ; une autre n'importe pas un fichier concret de `quizzes/`.
2. **L'existence d'une question passe par un port de `quizzes/`** : `QuestionExistenceChecker.exists(questionId)`, implémenté par `QuestionRepositoryExistenceChecker` qui enveloppe l'interface `QuestionRepository` de `questions/` (même motif que `ThemeExistenceChecker`, #26). Écartées : le dépôt de quiz qui lit `T_QUESTION_QST` (il couplerait le dépôt aux tables d'une autre fonctionnalité) ; l'import du `SqliteQuestionRepository` (refusé par la couche).
3. **Le quiz et ses liaisons s'écrivent dans une transaction** (un seul `insert` du dépôt), comme le CDC le demande pour le `PUT` et le `DELETE` ; le `POST` ne le disait pas.
4. **Les erreurs de `quizzes/` sont locales** : `ValidationError` (3ᵉ occurrence après `themes/` et `questions/`) et `InvalidUuidError` (2ᵉ) ne sont pas migrées dans `common/` par cette PR, car la migration modifierait `themes/` et `questions/` (fichiers de production relus par la garde des mutants, #104). Dette nommée.
5. **Câblage** : `QuizServer` reçoit un sixième paramètre, `QuizRouteConfiguration` ; `index.ts` factorise `adminProtection` (validateur, décodeur, middleware) entre thèmes, questions et quiz, le contrôle de duplication de la production (#109, #113) ayant signalé la copie.

**Conséquences.** Le hub crée cinq tables au démarrage (`T_QUIZ_QUZ`, `T_QUIZ_QUESTION_QQN` en plus) : le test d'US-001 CA-9 (fichier de zéro octet) les attend. La DDL d'US-008 est reprise telle quelle, sans `ON DELETE CASCADE` : la suppression d'une question d'un quiz répond `500` (clé étrangère, activée par défaut sous `better-sqlite3`, sondé le 2026-11-28) tant que CA-43 est repoussé (`DEBTS.md`, `questions/` et `spec`).
- Condition de réouverture : une fonctionnalité qui doit lire autre chose d'une question que son existence (le résumé par niveau et type de CA-19 : une jointure, ou un second port) ; la 4ᵉ occurrence d'une erreur générique.
- À challenger : (a) le nom du port et sa forme (`exists` par identifiant, une requête par question) ; (b) les erreurs dupliquées plutôt que migrées ; (c) `adminProtection` partagée par trois configurations dont deux ne sont pas touchées par la tranche ; (d) les tests de bout en bout du `POST` vivent dans `src/quizzes/quiz-creation-server.test.ts` et non dans `server.test.ts`.

---

## #124 — Création d'un quiz : l'ordre des contrôles, les messages, `null`, la casse des noms et le JSON non parseable sont des constats reportés d'office

*`feat(quizzes): create a quiz from at least ten ordered questions` — US-008 (section « Création — constats reportés »), CA-4, CA-8 et CA-14. Applique #1, #10, #26, #82, #92, #96, #100, #101 et #105 ; #1 à #123 ne sont pas modifiées.*

**Contexte.** Le CDC d'US-008 ne dit pas dans quel ordre juger une requête qui cumule plusieurs défauts, ne prescrit aucun message de `400 VALIDATION_ERROR`, ne dit pas si `null` est un champ manquant, et se contredit en deux endroits : CA-14 (« body non parseable → `400 INVALID_BODY` ») contre le catalogue (`INVALID_JSON` pour un corps non parseable) ; CA-4 (`"CULTURE GÉNÉRALE"` refusé quand `"Culture générale"` existe, avec un `curl`) contre la DDL (`COLLATE NOCASE` ne replie que l'ASCII, #105). Aucun de ces cas n'est joué : le maître du jeu et les buzzers n'envoient jamais une requête à plusieurs défauts, un corps non parseable, ni deux noms qui ne diffèrent que par un accent.

**Décision.** Constat reporté d'office, la session n'ouvre pas de question à Olivier (comme #105). Le code fait ce que la section d'US-008 écrit :
1. **Ordre en treize rangs** : limite de débit, authentification et rôle, `415`, JSON non parseable, corps non objet (`INVALID_BODY`), champ mal typé, champ manquant ou `null`, champ inconnu (rangs de #10, #101), puis forme du nom, moins de 10 identifiants, doublon, forme des identifiants, question inconnue (`404`), nom déjà pris (`409`).
2. **Messages** de l'agent, du modèle de ceux des thèmes (`Quiz name must be a string.`, `Quiz name is required.`, et leurs équivalents pour `question_ids`, le nombre minimal et les doublons) ; `null` compte comme manquant (#22, #86, #100).
3. **CA-14** : `INVALID_BODY` pour le JSON valide qui n'est pas un objet (catalogue, #101) ; le corps natif de Fastify pour un JSON non parseable, comme `themes/` et `questions/` (dette `INVALID_JSON`).
4. **CA-4** : sur choix d'Olivier (revue de la PR), constat reporté ; `COLLATE NOCASE` de la DDL, reprise telle quelle, ASCII seul comme `themes/` et `questions/`. Le CDC est aligné sur le code : l'exemple de CA-4 et son `curl` passent à `"CULTURE générale"` (`409`) et notent que `"CULTURE GÉNÉRALE"` répond `201`. Le repli des accents est une dette commune aux thèmes, aux questions et aux quiz, à traiter dans une session dédiée.
5. **Identifiants** jugés par leur forme, toute version (#1) : l'identifiant d'exemple de CA-8 répond `404` ; comparés tels que reçus (casse comprise) ; premier identifiant inconnu nommé ; `QQN_ORDER` à partir de 0 ; aucun maximum de `question_ids`.

**Alternatives écartées.** Arrêter la session pour trancher chaque point (aucun n'est joué) ; l'unicité par `toLowerCase()` en JavaScript, qui satisferait l'ancien exemple de CA-4 mais s'écarterait de la DDL (une règle de casse de plus, #105) ; un `INVALID_JSON` sur le seul `POST` des quiz (un quatrième comportement pour le même défaut).

**Conséquences.**
- Les tests figent les rangs 4 à 7 (corps non objet, champ mal typé, manquant, inconnu, et leur ordre, #10 et #101) ; les rangs 8 à 13 ne sont pas figés entre eux, seul l'ordre du code les fixe.
- `DEBTS.md` : section `quizzes/` (ordre et messages, casse ASCII, maximum, erreurs dupliquées), lignes `questions/` et `spec` mises à jour (suppression d'une question d'un quiz, `Allow`, « trois tables »).
- Condition de réouverture : un client qui lit les messages ou l'ordre ; un public qui écrit des noms accentués en majuscules ; l'arbitrage de CA-14 avec `INVALID_JSON`.
- À challenger : (a) CA-4 n'est plus à valider (tranché par Olivier, CDC aligné) ; (b) CA-14 : corps natif et non `INVALID_BODY` pour le JSON non parseable ; (c) les libellés et l'ordre des rangs 8 à 13 sont de l'agent ; (d) `null` compte comme manquant, un élément de `question_ids` qui n'est pas une chaîne répond `INVALID_UUID` ; (e) `Allow: POST` seul tant que la lecture n'est pas livrée (CA-48 dit `GET, POST`) ; (f) `QQN_ORDER` à partir de 0.

---

## #125 — Lecture des quiz : le départage, le filtre `?name=`, les paramètres inconnus et le résumé des questions sont des constats reportés d'office

*`feat(quizzes): read a quiz and list quizzes` — US-008 CA-15 à 26, 45 à 49 (section « Lecture — constats reportés »), tranche 3 du jalon. Applique #1, #93, #105, #123 et #124 ; #1 à #124 ne sont pas modifiées.*

**Contexte.** Le CDC d'US-008 ne dit pas comment départager deux quiz de même `created_at`, ce que `?name=` fait d'un joker `%` ou `_`, d'un texte vide ou entouré de blancs, ni d'un paramètre de requête inconnu ; il ne dit pas non plus où se juge la forme de l'identifiant. Les listes de thèmes et de questions n'ont pas de filtre : seuls le tri et le paramètre inconnu se comparent. Aucun de ces cas n'est joué : ni le maître du jeu ni un buzzer ne lisent un quiz par ces routes.

**Décision.** Constat reporté d'office, la session n'ouvre pas de question à Olivier (comme #105 et #124). Le code fait ce que la section « Lecture — constats reportés » d'US-008 écrit :
1. **Départage** : `created_at DESC, id DESC`, comme thèmes et questions.
2. **`?name=`** : `instr(lower(nom), lower(texte)) > 0`. Les jokers sont littéraux, un texte vide ne filtre rien, les blancs sont gardés, un `name` répété est ignoré, la casse ne se replie que pour l'ASCII (comme CA-4, #105). Choix de l'agent : `LIKE '%' || texte || '%'` aurait traité `%` et `_` comme jokers, ce que CA-18 (« contient la chaîne ») ne dit pas ; `instr` n'a pas besoin d'échappement.
3. **Paramètre inconnu** : ignoré, comme thèmes et questions.
4. **Pagination** : `sendPage` (`common/`), partagé avec thèmes et questions ; `pageOffset` (`common/`) remplace le décalage `(page - 1) * limit` des deux dépôts existants, ce qui solde la dette « Décalage `(page - 1) * limit` et défauts de pagination écrits deux fois » (les défauts vivaient déjà dans `sendPage`).
5. **Résumé des questions (CA-19)** : une jointure du dépôt de quiz sur `T_QUESTION_QST`, une requête de résumé par quiz de la page (au plus 100), mise en forme (niveaux 1 à 5, deux types, zéros inclus) par `buildQuestionSummary`, fonction pure.
6. **Identifiant** : sa forme se juge au service (`getQuizById`), comme `rejectMalformedIds` du `POST`, avant la recherche, et il est comparé tel que reçu (casse comprise) ; l'absence lève le `NotFoundError` de `common/` (traduit en `404 NOT_FOUND` à la route).

**Alternatives écartées.** Un second port local (`QuestionSummaryReader`) à la place de la jointure (#123 l'envisageait : plus de code pour un seul consommateur, et le CDC demande « une jointure SQL ») ; `LIKE` avec échappement des jokers ; un `?name=` vide refusé en `400` (le CDC ne le dit pas) ; une seule requête groupée pour tous les quiz de la page (une construction de placeholders pour un gain non mesuré).

**Conséquences.**
- Le dépôt de quiz lit `T_QUESTION_QST` : c'est la condition de réouverture de #123, tranchée par la jointure. Le couplage au schéma des questions est nommé dans `DEBTS.md`.
- `Allow` : `GET, POST` sur `/api/v1/quizzes` ; `GET` seul sur `/api/v1/quizzes/:id` jusqu'à `PUT` et `DELETE`. Le test de bout en bout `quiz-creation-server.test.ts` devient `quiz-routes-server.test.ts` (#123 (d) le citait sous l'ancien nom) ; il n'était dans aucun état de la duplication.
- `DEBTS.md` : section `quizzes/` (filtre, départage, requête par quiz, jointure), dette du décalage soldée, ligne de la `page` géante étendue aux quiz, ligne du `405` mise à jour.
- Condition de réouverture : un client qui lit le filtre ou l'ordre ; un quiz de plusieurs centaines de questions ou une `limit` relevée (requête par quiz) ; un changement du schéma de `T_QUESTION_QST`.
- À challenger : (a) `instr` et non `LIKE` ; (b) un `name` répété ignoré plutôt que refusé ; (c) la jointure dans le dépôt de quiz plutôt qu'un second port ; (d) la requête de résumé par quiz ; (e) la forme de l'identifiant jugée au service, alors que `themes/` la juge à la route.

---

## #126 — La création d'une partie : `games/` rejoint les couches, le quiz se vérifie par un port local, l'ordre des contrôles, les messages et les noms de participants sont des constats reportés d'office

*`feat(games): create a game for a quiz and its participants` — US-010 CA-1 à 14 et 53 à 58 (section « Création — constats reportés »), tranche 4 du jalon. Applique #1, #10, #101, #103, #117, #123 et #124 ; #1 à #125 ne sont pas modifiées.*

**Contexte.** #103 fait échouer `npm run layers` pour tout dossier de `src/` absent de la liste des couches ; la tranche crée `src/games/`. CA-6 exige qu'un quiz existe : `games/` doit le savoir sans importer un fichier concret de `quizzes/`. Le CDC d'US-010 ne dit pas dans quel ordre juger une requête qui cumule plusieurs défauts, ne prescrit que trois messages, ne dit pas si `null` est un champ manquant, ne dit rien de la forme d'un nom de participant (blancs, casse, accents, longueur), se contredit sur CA-13 (comme CA-14 d'US-008) et renvoie `last_updated_at` sans que sa DDL ait la colonne. Aucun de ces cas n'est joué : le maître du jeu et les buzzers n'envoient ni requête à plusieurs défauts ni corps non parseable.

**Décision.** Proposée par l'agent, à valider par Olivier à la revue (pas tranchée avec lui) ; les points 5 et 6 sont des constats reportés d'office, comme #124.
1. **`games` rejoint la liste des fonctionnalités** de `.dependency-cruiser.cjs` (`FEATURES`) ; aucune règle n'est ajoutée ni relâchée. `src/dependency-layers.test.ts` gagne trois cas, sur le modèle de #123.
2. **L'existence du quiz passe par un port de `games/`** : `QuizExistenceChecker.exists(quizId)`, implémenté par `QuizRepositoryExistenceChecker` qui enveloppe `QuizRepository.getById` de `quizzes/` (interface seule, même motif que #123). Écartée : le dépôt de parties qui lit `T_QUIZ_QUZ` (couplage au schéma d'une autre fonctionnalité).
3. **Tables et transaction** : `T_GAME_GAM` (CHECK des huit statuts, `GAM_CURRENT_QUESTION_INDEX` à `0`) et `T_GAME_PARTICIPANT_GPA` sont créées au démarrage par le dépôt SQLite, comme `T_QUIZ_QUZ`. `insertIfNoActiveGame` contrôle la partie active (CA-7, #117) et écrit la partie et ses participants dans une seule transaction, et répond faux sans rien écrire quand une partie est active.
4. **`GAM_LAST_UPDATED_AT TEXT DEFAULT NULL`** est ajoutée à la DDL d'US-010 (comme `QUZ_LAST_UPDATED_AT`) : la réponse de création porte `last_updated_at: null`. La dette « `T_GAME_GAM` n'a pas de colonne `last_updated_at` » est soldée.
5. **Ordre en treize rangs** : limite de débit, authentification et rôle, `415`, JSON non parseable, corps non objet (`INVALID_BODY`), champ mal typé, champ manquant ou `null`, champ inconnu (rangs de #10 et #101), puis forme de `quiz_id`, nombre de participants, forme des noms, nom répété, quiz inexistant (`404`), partie active (`409`). Messages de l'agent, du modèle de ceux des quiz, sauf les trois messages normatifs du CDC. `null` compte comme manquant. CA-13 : corps natif de Fastify pour un JSON non parseable, `INVALID_BODY` pour du JSON qui n'est pas un objet (comme #124).
6. **Noms de participants** : comparés et stockés tels que reçus (comme la contrainte `UNIQUE` de la DDL) ; blancs de bordure, casse et accents non traités ; un nom de blancs seuls est accepté ; longueur en points de code Unicode ; un élément non chaîne répond `VALIDATION_ERROR`. `Allow: POST` seul sur `/api/v1/games` et aucune route `/api/v1/games/:id` jusqu'à la lecture (`404` générique).
7. **Deux fonctions dans `common/`** : `findBodyRefusal` (corps non objet, champ mal typé, manquant, inconnu, dans l'ordre du point 5) et `sendRefusal` (table de refus par type d'erreur, `500` standard journalisé sinon), parce que la route des parties copiait celle des quiz et que le contrôle de duplication de la production (#109, #113) l'a refusé. Seule la route des parties les emploie : celles des quiz, des questions et des thèmes ne sont pas touchées par la tranche.
8. **Erreurs locales** : `ValidationError` et `InvalidUuidError` sont recopiées dans `games/`, comme #123 pour `quizzes/` (la migration toucherait quatre dossiers de production relus par la garde des mutants, #104).

**Alternatives écartées.** Arrêter la session pour trancher chaque point (aucun n'est joué) ; trimmer et replier la casse des noms (une règle de plus que le CDC ne demande pas, #105) ; refuser un nom de blancs seuls (le CDC dit « non vide ») ; migrer `quizzes/quiz-route.ts` vers les deux fonctions communes (fichier non touché, filet de tests existant, mais hors tranche) ; un `INVALID_JSON` sur le seul `POST` des parties (un cinquième comportement pour le même défaut).

**Conséquences.**
- Le hub crée sept tables au démarrage (`T_GAME_GAM` et `T_GAME_PARTICIPANT_GPA` en plus) : le test d'US-001 CA-9 (fichier de zéro octet) les attend. `QuizServer` reçoit un septième paramètre, `GameRouteConfiguration` ; `index.ts` réutilise `adminProtection`.
- Les tests figent les rangs 4 à 7 (#10 et #101) et le rang du `404` avant le `409` ; les rangs 8 à 11 ne sont pas figés entre eux, seul l'ordre du code les fixe.
- `DEBTS.md` : section `games/`, dette de `last_updated_at` soldée, ligne `INVALID_BODY` complétée.
- Condition de réouverture : un client qui lit les messages ou l'ordre ; un public qui écrit des noms avec blancs, casse ou accents qui prêtent à confusion à l'écran ; la migration des routes de quiz, de questions et de thèmes vers `findBodyRefusal` et `sendRefusal` ; la lecture de la liste (`Allow: GET, POST`).
- À challenger : (a) le nom du port et le fait qu'il lise le quiz entier pour répondre oui ou non ; (b) `insertIfNoActiveGame` porte la règle CA-7 dans le dépôt (le contrôle et l'écriture doivent partager la transaction) ; (c) `findBodyRefusal` et `sendRefusal` n'ont qu'un consommateur et laissent la même règle écrite dans trois routes ; (d) les erreurs recopiées, 4ᵉ occurrence, condition de #123 atteinte ; (e) un nom comparé tel que reçu, un nom de blancs seuls accepté, la longueur en points de code ; (f) `Allow: POST` seul ; (g) les libellés et l'ordre des rangs 8 à 11 ; (h) `status` typé `string` plutôt que l'union des huit statuts.

---

## #127 — Lecture d'une partie par son identifiant : l'ordre des contrôles, le champ rendu, la casse et le segment vide sont des constats reportés d'office

*`feat(games): read a game by id` — US-010 CA-19 à 21 et 53 à 58 sur cette route (section « Lecture — constats reportés »), tranche 5 du jalon. Applique #1, #32, #96, #125 et #126 ; #1 à #126 ne sont pas modifiées.*

**Contexte.** Le CDC d'US-010 dit « tous les champs de la partie » (CA-19) sans lister ceux que la lecture rend, ne fixe aucun ordre entre les contrôles, ne dit pas si l'identifiant se compare avec ou sans la casse, ni ce que devient un segment vide. Les `Allow` de `/api/v1/games/:id` passent de « aucune route » (`404` générique) à `GET`. Aucun de ces cas n'est joué : l'administrateur relit une partie avec l'identifiant que le hub lui a rendu, et ni le maître du jeu ni un buzzer ne passent par cette route.

**Décision.** Constat reporté d'office, la session n'ouvre pas de question à Olivier (les champs rendus ont été validés avec le cadrage). Le code fait ce que la section « Lecture — constats reportés » d'US-010 écrit :
1. **Champs rendus** : les six champs de CA-1 et CA-18, participants triés par `GPA_ORDER` ; ni `GAM_CURRENT_QUESTION_INDEX` ni `buzzer_username` (CA-68 le réserve à `POST /start`).
2. **Ordre** : limite de débit, authentification, rôle ; puis forme de l'identifiant (`400 INVALID_UUID`) ; puis existence (`404 NOT_FOUND`, `The requested game was not found.`). Le service juge la forme puis lève le `NotFoundError` de `common/`, comme `getQuizById` (#125 point 6).
3. **Identifiant** comparé tel que reçu, casse comprise ; forme `8-4-4-4-12`, toute version (#1).
4. **Segment vide** : `GET /api/v1/games/` est un `:id` vide, `400 INVALID_UUID` ; `POST`, `PUT`, `PATCH` et `DELETE` sur `/api/v1/games/` répondent `405`, `Allow: GET` (`POST` répondait `404`), non testé.
5. **`Allow`** : `GET` sur `/api/v1/games/:id`, `POST` seul sur `/api/v1/games`.
6. **Dépôt** : `SqliteGameRepository.getById(id)` lit la partie puis ses participants (deux requêtes, `ORDER BY GPA_ORDER`) et rend `undefined` si aucune ligne ; le port `GameRepository` et `GameService` gagnent chacun une méthode, consommée par le service et par la route.

**Alternatives écartées.** Rendre `GAM_CURRENT_QUESTION_INDEX` (le CDC ne le liste pas) ; une jointure unique partie-participants (une construction de ligne en plus pour une partie de dix participants au plus) ; un `404` générique de la route (`The requested resource was not found.`) à la place du message nommé ; refuser la casse différente par un repli en minuscules (une règle de plus que le CDC ne demande pas, #105) ; un `NotFoundError` propre à `games/` (la classe de `common/` existe, la dette des erreurs locales ne grossit pas).

**Conséquences.**
- Le test qui exigeait le `404` générique sur `/api/v1/games/:id` est remplacé par les tests de lecture et de `Allow: GET` (`game-routes-server.test.ts`) ; `index.test.ts` relit la partie créée sur le hub lancé.
- `DEBTS.md` : section `games/` (champ d'index de question non rendu, deux requêtes, segment vide, `Allow`).
- Condition de réouverture : un client qui lit l'ordre des contrôles ou le message du `404` ; un lien ou un client qui envoie l'identifiant en majuscules ; la lecture de la liste, `PUT`, `PATCH` ou `DELETE` (`Allow`).
- À challenger : (a) les six champs, sans l'index de question courant ; (b) le message nommé `The requested game was not found.` ; (c) l'identifiant comparé tel que reçu ; (d) le segment vide jugé comme un identifiant mal formé, et le `405` de `POST`, `PUT`, `PATCH` et `DELETE` sur `/api/v1/games/` qui en découle ; (e) deux requêtes plutôt qu'une jointure ; (f) la table de refus de la route partagée entre `POST` et `GET` (`NotFoundError` y figure alors que le `POST` ne la lève pas).

---

## #128 — refactor(websocket): extract the connection registry and record the connection time

*Tranche 6 du jalon, US-009 § Registre des connexions (CA-29), US-010 CA-65. Applique #118 ; #1 à #127 ne sont pas modifiées.*

**Contexte.** Le registre des connexions vivait dans la fermeture de `wsRoute` (`Map<sub, { ws, role, username }>`), sans `connectedAt` que le CDC d'US-009 décrit. L'assignation des buzzers (US-010 CA-65) trie par `connectedAt`. Le CDC ne disait pas ce que devient `connectedAt` quand un même `sub` se reconnecte : la `Map` garde la place de la clé, `connectedAt` pouvait être renouvelée (point « à challenger (c) » de #118).

**Décision.** Sur choix d'Olivier (2026-11-28), recommandation de l'agent.
1. Le registre sort de `wsRoute` dans `ConnectionRegistry` (`src/websocket/connection-registry.ts`), qui prend l'horloge injectée ; chaque entrée porte `connectedAt` (ISO 8601 UTC).
2. **À la reconnexion d'un même `sub`, l'entrée garde sa place dans l'ordre et sa première `connectedAt`** ; seules la socket (et le reste de l'entrée) sont remplacées. C'est le comportement que la `Map` avait déjà : aucun comportement observable ne change.
3. L'admin qui se reconnecte avec le même `sub` suit le remplacement d'admin : l'ancienne entrée est retirée puis une neuve créée, à la nouvelle date (comportement du code, conservé ; personne ne lit `connectedAt` de l'admin).
4. Le plafond (`registry.size >= maxConnections`, admin compris) est inchangé : sa correction est une autre tranche (#122).

- **Écartées** : une nouvelle `connectedAt` à chaque reconnexion (changerait l'ordre vu aujourd'hui dans `connected_buzzers`, donc le comportement : ce serait un `fix`, et une coupure réseau d'un buzzer lui ferait perdre son rang d'assignation) ; une classe par rôle ou un registre générique (rien ne le demande) ; l'assignation des buzzers dans cette tranche (tranche suivante).

**Conséquences.**
- Le CDC d'US-009 (§ registre) écrit la règle ; US-010 CA-65 et son algorithme y renvoient. Lève le point « à challenger (c) » de #118.
- `ConnectionRegistry` n'expose que ce que `ws-route.ts` consomme (`register`, `get`, `size`, `delete`, `admin`, `players`, `removeAdmin`) ; la tranche d'assignation ajoutera ce dont elle a besoin.
- `connectedAt` n'atteint aucun client : le test de `wsRoute` la lit sur les joueurs que le registre rend à la route (espion sur le prototype), `DEBTS.md`.
- Condition de réouverture : l'assignation lit `connectedAt` (le test passe alors par la sortie réelle) ; un client qui lit l'ordre après une coupure ; un registre qui a besoin d'une autre clé que le `sub`.
- À challenger : (a) la date de l'admin reconnecté, neuve ; (b) l'interface du registre (`removeAdmin` qui retire et rend, `players()` qui rend des entrées) ; (c) les noms `ConnectionRegistry` et `players` ; (d) l'espion sur le prototype dans le test de `wsRoute`.


---

## #129 — feat(websocket): route authenticated messages by role and ignore the unknown

*Tranche 7 du jalon, US-011 CA-38, 39, 41, 42 et US-012 CA-35, 36, 38, 39. #1 à #128 ne sont pas modifiées.*

**Contexte.** `ws-route.ts` ne répondait qu'à `request_game_state` et laissait tout le reste passer sans trace. Le CDC demande qu'un message du mauvais rôle, de `type` inconnu ou en JSON invalide soit ignoré avec un `WARN`. Les CA US-011 CA-40 et US-012 CA-37 (« message d'un client non authentifié ignoré ») contredisent US-009 CA-10 et CA-11 et le code : le premier message qui n'est pas un `auth` valide ferme la connexion en `4001`.

**Décision.** Sur choix d'Olivier (2026-11-29), constat reporté d'office pour le point 4.
1. **Routage par rôle** : `classifyIncomingMessage` (`src/websocket/incoming-message.ts`) rend un verdict (`request_game_state`, `accepted`, `ignored` + raison) ; une table type → rôle émetteur (`trigger_title`, `trigger_choices`, `trigger_correction`, `trigger_next_question`, `validate_answer`, `invalidate_answer` : admin ; `answer`, `buzz` : buzzer) y ajoute un cas par une ligne. `request_game_state` reste ouvert aux deux rôles.
2. **« Ignoré »** : rien n'est renvoyé, la socket reste ouverte, `WsEventReporter.messageIgnored(ip, raison)` émet un `WARN` `WEBSOCKET_MESSAGE_IGNORED` ; les raisons sont `invalid_message` (texte non JSON, ou JSON qui n'est pas un objet : `null`, nombre, chaîne, tableau), `unknown_type` (objet sans `type` chaîne connu, `auth` compris) et `not_permitted_for_role`. Le `WARN` ne porte ni jeton ni contenu du message, ni même son `type`.
3. **Message bien formé du bon rôle** : accepté sans effet et sans `WARN` ; chaque tranche suivante y branche son traitement. Aucune logique de partie, aucune réponse `error` (US-011 CA-43 reste repoussé).
4. **CA-40 (US-011) et CA-37 (US-012)** alignés sur US-009 CA-10 et CA-11 : fermeture en `4001`, comportement conservé ; numérotation intacte.
5. **Dette `1011` conservée** : la fermeture de la socket de l'admin quand le traitement lève reste dans `DEBTS.md`, rouverte par `feat(games): announce the title of an MCQ question`.
6. Un message JSON valide mais non objet d'un client authentifié est traité comme invalide (`invalid_message`) ; le premier message `null` fermé en `1011` reste une dette distincte, intacte.

**Alternatives écartées.** Un `WARN` par raison (trois méthodes du reporter : surface plus large pour le même événement) ; journaliser le `type` reçu (contenu choisi par le client dans les logs) ; une raison propre au non-objet (aucun CA ne la distingue) ; une classe par rôle ou un gestionnaire par type (aucun traitement n'existe encore, #105).

**Conséquences.**
- `DEBTS.md` : dette `1011` mise à jour (condition de réouverture), « Messages WebSocket lus par `JSON.parse` » réduite à l'authentification, nouvelle dette sur les messages reçus pendant l'authentification, ligne US-022 précisée.
- Un `send` qui lèverait dans la réponse de `request_game_state` ferme désormais en `1011` au lieu d'être avalé en silence (un `catch` vide l'absorbait) ; `ws` ne lève pas sur une socket ouverte.
- Condition de réouverture : un pilotage qui lève ; un client qui lit la raison ou le `type` du `WARN` ; un message à ignorer avant la fin de l'authentification.
- À challenger : (a) trois raisons dans un seul événement ; (b) le `WARN` sans `type` ; (c) le JSON non objet classé `invalid_message` ; (d) `auth` reçu d'un client authentifié classé `unknown_type` ; (e) CA-40 et CA-37 réécrits plutôt que supprimés.


---

## #130 — feat(games): start a game and assign connected buzzers to participants

*Tranche 8 du jalon, US-010 CA-59, 60, 62 à 68 ; CA-61 (callback `onGameStatusChange`, `game_state_sync`) hors cible. Applique #116, #118 et #128 ; #1 à #129 ne sont pas modifiées.*

**Contexte.** Le code ne démarrait aucune partie : `POST /api/v1/games/:id/start`, seule porte vers `OPEN` (#116), n'existait pas, et le registre des connexions vivait dans la fermeture de `wsRoute` (#128), hors de portée du service de parties. Le CDC (CA-59 à 68, § Assignation) tranche tout ce qui s'observe : ordre par `connectedAt`, un buzzer reconnecté sans interruption garde sa place, `buzzer_username` dans la réponse de `/start` seule. Aucun trou de CDC sur un comportement observable n'a été rencontré ; les points ci-dessous sont des choix de structure et des constats reportés d'office (aucun CA n'est ajouté, retiré ni renuméroté).

**Décision.** Constats de l'agent CODE, reportés d'office.
1. **Registre partagé.** `index.ts` crée le `ConnectionRegistry` et le donne à `wsRoute` (`WsRouteConfiguration.registry`, obligatoire) et à l'adaptateur des parties ; `wsRoute` ne crée plus le sien. Chaque entrée porte son `sub` (déjà clé de la `Map`).
2. **Port dicté par le consommateur.** `ConnectedBuzzers.inConnectionOrder()` (`games/`) rend `{ sub, username }` des seuls buzzers (le rôle `PLAYER`), triés par `connectedAt` croissant (le tri est de l'adaptateur `ConnectionRegistryConnectedBuzzers`, qui lit le registre ; à égalité d'instant, l'ordre du registre). Le service n'importe rien de `websocket/`.
3. **`DefaultGameService.startGame(id)`** juge dans l'ordre : forme de l'id (`400 INVALID_UUID`, CA-64), partie inconnue (`404 NOT_FOUND`, CA-63), statut autre que `PENDING` (`422 INVALID_TRANSITION`, message `Cannot transition from <statut> to OPEN.`, code du catalogue d'US-010, CA-62) ; puis il lit les buzzers, assigne le N-ième au participant d'ordre N (CA-65), les participants sans buzzer gardent `NULL` (CA-66), les buzzers en trop ne sont pas assignés (CA-67), et fait écrire. La réponse est construite par le service (`StartedGame`), pas relue en base ; `last_updated_at` est la date du démarrage (l'exemple du CDC la montre non nulle).
4. **`GameRepository.start(id, startedAt, assignments)`** : le statut `OPEN`, `GAM_LAST_UPDATED_AT` et les `GPA_BUZZER_SUB` s'écrivent dans **une seule transaction** (tout ou rien).
5. **Corps ignoré (CA-60).** Le `POST /start` vit dans son plugin, dont le parseur `application/json` jette le corps (comme le `DELETE` de `questions/`) : corps absent, `{}`, vide annoncé JSON, ou à champs sont acceptés. Un corps JSON mal formé est donc ignoré lui aussi ; `text/plain` reste refusé en `415` (parseur retiré de `gameRoute`). Ces deux cas ne sont pas testés (le CDC ne les décrit pas).
6. **Tout statut autre que `PENDING` répond `422`**, `QUESTION_*` compris (CA-62 : « les mêmes règles de transition » ; la machine à états ne laisse atteindre `OPEN` que depuis `PENDING`). Testé pour `OPEN`, `COMPLETED` et `IN_ERROR` ; `QUESTION_*` n'est atteignable par aucun code livré.

- **Écartées** : donner le `ConnectionRegistry` lui-même au service (le service dépendrait d'un type concret de `websocket/` et de toute sa surface) ; trier dans le registre (une méthode de plus que `wsRoute` ne lit pas, #128) ; relire la partie après l'écriture (une requête de plus pour rendre ce que le service sait déjà) ; ajouter `buzzer_username` à `Game` (CA-68 le réserve à `/start`) ; typer `Game.status` en union maintenant (deux statuts lus, aucun troisième consommateur : `DEBTS.md`).

**Conséquences.**
- `DEBTS.md` : la dette de l'espion sur `ConnectionRegistry.prototype` est soldée (le test lit le registre injecté) ; trois dettes nouvelles (corps non JSON et `QUESTION_*` du démarrage, `sub` en double dans le registre, tri sur une chaîne ISO) et le CDC d'US-010 qui dit encore « livré à ce jour : `POST` et `GET` ».
- Le démarrage n'émet rien vers la couche WebSocket : `game_state_sync` de CA-61 reste repoussé (`DEBTS.md`). Un buzzer qui se connecte après `/start` n'est jamais assigné (#118 (b)).
- Condition de réouverture : CA-61 (une couche WebSocket qui doit apprendre le démarrage) ; un second consommateur du registre qui veut une autre vue (le port grossirait alors) ; un client qui lit le corps d'un `/start` mal formé.
- À challenger : (a) le port `ConnectedBuzzers` et son adaptateur dans `games/` plutôt que dans `websocket/` ; (b) `422 INVALID_TRANSITION` aussi pour `OPEN → OPEN` ; (c) `last_updated_at` écrit au démarrage ; (d) le `422` de `QUESTION_*`, jamais exercé ; (e) un corps JSON mal formé ignoré.

---

## #131 — feat(games): announce the title of an MCQ question

*Tranche 9 du jalon (première moitié), US-011 CA-1 (transition `OPEN → QUESTION_TITLE`), CA-2, CA-4 à CA-7 ; CA-3 et CA-8 hors cible. Applique #117 et #129 ; #1 à #130 ne sont pas modifiées.*

**Contexte.** `ws-route.ts` acceptait `trigger_title` sans effet (#129). Aucun code ne faisait sortir une partie de `OPEN` : le statut `QUESTION_TITLE` et `GAM_CURRENT_QUESTION_INDEX` existaient dans le schéma sans être lus ni écrits. Le CDC tranche ce qui s'observe : l'état exigé (`OPEN`), le message `question_title`, son destinataire, le refus `INVALID_STATE` à l'admin, l'index persisté. Il ne dit pas ce que devient `trigger_title` sans partie active, ni si `GAM_LAST_UPDATED_AT` suit la transition ; il dit de résoudre la partie active (#117) tout en rangeant `COMPLETED` et `IN_ERROR`, qui ne sont pas actives, parmi les refus de CA-7. Le CDC est donc muet sur « sans partie active » et sur `GAM_LAST_UPDATED_AT` : ce sont des constats reportés d'office (aucun client ne les observe en jeu), le comportement le plus simple est écrit tel quel (points 3 et 5), de même que le point 8 ; aucun CA n'est ajouté, retiré ni renuméroté.

**Décision.** Constats de l'agent CODE, reportés d'office pour les points 3, 5 et 8.
1. **Un pilote par port dicté par la route.** `GamePilot.announceTitle()` (`games/`) rend `announced` (avec `question_index`, `question_type`, `title`, `time_limit`) ou `invalid_state` ; `DefaultGamePilot` l'implémente sur deux ports : `GamePilotRepository` (`getActive()`, `transition(id, status, updatedAt)`, que `SqliteGameRepository` implémente en plus de `GameRepository`) et `QuizQuestions` (`questionAt(quizId, index)`, adaptateur `RepositoryQuizQuestions` sur les dépôts de quiz et de questions). `GameService` et `GameRepository` ne grossissent pas : la route REST et le service n'utilisent pas ces méthodes. `index.ts` compose le pilote et `WsRouteConfiguration.gamePilot` le donne à `wsRoute`.
2. **Routage.** Le verdict `accepted` de `classifyIncomingMessage` porte le `type` ; `wsRoute` appelle le pilote quand il vaut `trigger_title`. `question_title` part à tous les buzzers connectés (participants ou non, par le registre) et à la socket de l'admin qui a envoyé le message ; `error` `INVALID_STATE` (message de l'exemple du CDC, constante `INVALID_STATE` de `common/error-codes.ts`) ne va qu'à cette socket.
3. **Sans partie active, `INVALID_STATE`.** Le pilote résout la partie active (ni `COMPLETED` ni `IN_ERROR`, #117) ; s'il n'y en a pas, il répond comme pour une partie `COMPLETED` ou `IN_ERROR` (CA-7) : `invalid_state`. Rien n'est lu ni écrit.
4. **Index et contenu.** `question_index` est `GAM_CURRENT_QUESTION_INDEX` (la première question vaut `0`, comme `QQN_ORDER`) ; `title` et `time_limit` sont lus dans la question de ce rang du quiz au moment du message, avant l'écriture du statut. `question_type` vaut `"MCQ"` (voir 8).
5. **Écriture.** La transition écrit `GAM_STATUS` et `GAM_LAST_UPDATED_AT` (date du message, comme au démarrage, #130 (c)) ; l'index ne change qu'au passage à la question suivante (CA-30). Les deux écritures sont une seule instruction `UPDATE`.
6. **Exception du pilote : `1011` conservé.** Une exception levée par le pilote ferme la socket de l'admin en `1011` et appelle `internalError` (US-009 CA-24), comme tout traitement ; la dette est mise à jour et le comportement figé par un test. `INTERNAL_ERROR` (CA-36) et `INVALID_MESSAGE` (CA-43) restent repoussés.
7. **`GameStatus`.** L'union des huit statuts type `Game`, `StartedGame`, `ActiveGame` et les lectures du dépôt (dette « `Game.status` typé `string` » soldée : trois consommateurs, un premier `QUESTION_*` écrit).
8. **SPEED non traitée ici.** Le pilote ne lit pas le type de la question ; US-012 CA-4 (une SPEED saute `QUESTION_TITLE` et diffuse `question_open`) est la tranche SPEED. Une SPEED serait annoncée comme MCQ en attendant : dette nommée.

- **Écartées** : ajouter `announceTitle` à `GameService` et `getActive`/`transition` à `GameRepository` (la route REST et le service ne les lisent pas, I) ; un seul service pour le CRUD et le pilotage (une classe de plus à changer pour chaque message du pilotage, S) ; un `question_title` envoyé par `registry.admin()` (une chaîne optionnelle sur une connexion toujours présente, et un mutant que nul test ne distingue) ; une table de gestionnaires par type de message (un seul traitement, aucune abstraction sans deuxième cas, #129) ; une erreur de domaine `InvalidStateError` levée par le pilote et traduite par la route (une classe d'erreur partagée entre `games/` et `websocket/` pour un seul cas) ; une exception propre à CA-8 (inatteignable, #54).

**Conséquences.**
- `DEBTS.md` : dettes « `Game.status` typé `string` » et « `QUESTION_*` répond `422` sans test » soldées (le test de CA-62 couvre maintenant les quatre `QUESTION_*`) ; dette « 1011 » et dette CA-8 mises à jour ; `start()` et `transition()` partagent la dette de précondition ; cinq dettes nouvelles : une SPEED annoncée comme MCQ, un buzzer connecté après `question_title` qui ne reçoit pas le titre, un adaptateur qui prend deux dépôts entiers, `question_title` aux buzzers non assignés sans test dédié, `buzzer_connected` envoyé à l'admin pour sa propre connexion.
- `docs/specs/US-011-mcq-question-workflow.md` : un encadré sous les CA du titre écrit les points 3 à 5.
- CA-1 (hors `OPEN → QUESTION_TITLE`) n'est pas codé : une seule transition existe, la machine complète vient avec les suivantes. CA-3 (progression linéaire et irréversible) n'est pas testé en tant que tel : il porte sur l'ensemble des transitions, et une propriété « aucun retour » n'a de sens qu'avec au moins deux transitions. Ce que la tranche prouve s'en approche : d'un statut autre que `OPEN`, `trigger_title` ne déplace rien (CA-6, CA-7). La propriété d'ensemble se teste avec les transitions suivantes.
- Condition de réouverture : la tranche SPEED (point 8) ; un client qui lit `GAM_LAST_UPDATED_AT` ; un `trigger_title` sans partie active qui doit répondre autre chose ; le retry x3 et `IN_ERROR`.
- À challenger : (a) `INVALID_STATE` aussi sans aucune partie active (point 3) ; (b) `GAM_LAST_UPDATED_AT` écrit à chaque transition (point 5) ; (c) `question_title` aux buzzers non assignés à un participant ; (d) la socket de l'admin fermée en `1011` quand le pilote lève (point 6) ; (e) une SPEED annoncée comme MCQ jusqu'à la tranche SPEED (point 8) ; (f) trois ports (`GamePilot`, `GamePilotRepository`, `QuizQuestions`) pour un seul message.

---

## #132 — feat(games): reveal the choices of an MCQ question and time the answers

*Tranche 9 du jalon (seconde moitié), US-011 CA-9, CA-10, CA-12 (`timer_end`), CA-13 ; CA-11 (`timer_tick`) et la partie de CA-12 qui enregistre les non-répondants hors cible. Applique #131 ; #1 à #131 ne sont pas modifiées.*

**Contexte.** `trigger_choices` était accepté sans effet (#129) ; une partie en `QUESTION_TITLE` n'avait pas de suite. Le CDC tranche l'état exigé (`QUESTION_TITLE`), le message `question_choices`, le chrono, `timer_end` informatif et le refus `INVALID_STATE`. Il ne dit pas si `question_choices` porte l'index de la question (l'exemple du format ne le montre pas), ni à quel admin part `timer_end` quand l'admin a changé, et CA-12 demande d'enregistrer les non-répondants alors qu'aucune réponse n'est stockée avant CA-14.

**Décision.** Choix de l'agent CODE sur un brief qui fixe le contenu du message ; points 4 et 5 reportés d'office (aucun client ne les observe en jeu).
1. **Le pilote gagne `revealChoices()`.** `GamePilot` rend `revealed` (`question_index`, `choices`, `started_at`, `time_limit`) ou `invalid_state` ; `DefaultGamePilot` résout la partie active dans le statut `QUESTION_TITLE` (une fonction privée commune avec `announceTitle`, statut `OPEN`), lit la question du rang courant, écrit `QUESTION_OPEN` avec la date du message, puis rend cette même date comme `started_at`. Aucun port ne grossit en méthode : `QuizQuestions.questionAt` rend en plus `choices` (liste vide pour une SPEED, #131 point 8 : dette nommée).
2. **Le chrono vit dans la route, par le `Scheduler` existant.** Après la diffusion de `question_choices`, `wsRoute` confie à `config.scheduler` un rappel de `time_limit * 1000` ms. Le rappel diffuse `timer_end` à tous les buzzers connectés et à l'admin du registre à ce moment ; il ne change ni la partie ni le statut (CA-12 : le maître enverra `trigger_correction`). La poignée n'est pas gardée (dette : l'annulation vient avec la correction).
3. **Un seul envoi pour les trois diffusions.** `question_title`, `question_choices` et `timer_end` passent par une fonction qui prend l'admin destinataire (la socket de l'émetteur pour les deux premiers, l'admin alors connecté pour le troisième, aucun s'il est parti). Les traitements des messages de pilotage s'enregistrent dans une table par type (#131 l'annonçait au deuxième cas) ; un type accepté sans traitement reste sans effet.
4. **`question_index` dans `question_choices`.** Le brief de la tranche l'ajoute à l'exemple du CDC (type, propositions, `started_at`, `time_limit`) ; il est écrit dans l'encadré du CDC. `choices` reste la liste ordonnée de la question du quiz (A à D suivent l'ordre stocké, dette « correspondance lettre ↔ `choices` »).
5. **`timer_end` va à l'admin connecté à l'expiration.** Si l'admin a été remplacé ou est parti entre-temps, le nouvel admin le reçoit, et nul admin n'est un cas sans erreur (testé).
6. **CA-12, enregistrement des non-répondants : non codé.** Aucune réponse n'est stockée avant `answer` (CA-14) ; l'enregistrement avec `time_limit` comme temps de réponse viendra avec la mémoire des réponses : dette nommée.

- **Écartées** : un pilote qui programme lui-même le chrono (`games/` dépendrait de la diffusion WebSocket, ou d'un rappel passé en argument pour un seul appelant) ; une classe `QuestionTimer` (un `schedule` d'une ligne, aucun deuxième cas avant la correction, KISS) ; `timer_end` envoyé sur la socket de l'émetteur (elle peut être fermée à l'expiration) ; relire la partie à l'expiration pour ne diffuser que si elle est encore en `QUESTION_OPEN` (rien ne la fait sortir de cet état, YAGNI jusqu'à la correction) ; ajouter `choices` à une méthode de plus de `QuizQuestions` (une seule lecture par rang suffit).

**Conséquences.**
- `DEBTS.md` : deux dettes nouvelles (le chrono ni annulé ni rattaché à la partie ; les non-répondants non enregistrés) ; cinq entrées étendues à `trigger_choices` (SPEED, buzzer connecté après le message, deux dépôts lus, buzzers non assignés, `1011`) et la précondition de `transition()` précisée.
- `docs/specs/US-011-mcq-question-workflow.md` : un encadré sous les CA des propositions écrit les points 1, 2, 4, 5 et 6.
- Condition de réouverture : `trigger_correction` (annulation du chrono, CA-23) ; `answer` (non-répondants, CA-34) ; la tranche SPEED ; un client qui lit `question_index` dans `question_choices` ou le destinataire de `timer_end` quand l'admin change.
- À challenger : (a) `question_index` ajouté à `question_choices` ; (b) `timer_end` à l'admin connecté à l'expiration et non à l'émetteur ; (c) CA-12 en deux parties, l'enregistrement des non-répondants repoussé ; (d) le chrono dans la route et non dans le pilote ; (e) `choices: []` pour une SPEED jusqu'à la tranche SPEED ; (f) le test du hub réel qui attend 5 s.

---

## #133 — docs(specs): settle who must answer before the correction and how ties rank — les joueurs requis

*`docs(specs)` — US-011 CA-17, CA-23, CA-29, § « Buzzers non connectés en cours de partie » ; `JALON-premiere-partie-jouable.md` (ligne US-015). #1 à #132 ne sont pas modifiées.*

**Contexte.** CA-17 disait « tous les joueurs connectés », CA-23 et CA-29 « tous les joueurs » et « au moins un joueur », la section sur les buzzers non connectés traitait le déconnecté comme absent, et `JALON` disait qu'un fantôme empêche `all_answered`. Le code n'a ni `answer` ni `trigger_correction`.

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent.
1. Joueur requis = participant dont le buzzer est assigné (US-010 CA-65) **et** connecté au moment de l'évaluation. Un participant sans buzzer (CA-66) ou dont le buzzer est déconnecté ne bloque pas.
2. Un buzzer mort que le hub croit connecté (pas de heartbeat, US-015 repoussée) reste requis : il bloque `all_answered` et la correction jusqu'à `timer_end`.
3. Garde de `trigger_correction` (reporté d'office, le plus simple) : `timer_end` envoyé pour la question **ou** tous les joueurs requis ont répondu à cet instant, sinon `ANSWERS_PENDING` ; avec zéro joueur requis la garde est remplie. `all_answered` va à l'admin seul, comme `player_answered`.

- **Écartées** : tous les participants assignés, connectés ou non (un déconnecté bloquerait) ; photo des connectés au `trigger_choices` (un joueur qui rejoint est ignoré) ; tous les participants (un buzzer manquant bloque toujours).

**Conséquences.** CA-17, CA-23, CA-29, la table des transitions, le flux, § « Buzzers non connectés » et `JALON` sont alignés ; un encadré sous les CA de la correction écrit le point 3.
- Condition de réouverture : un fantôme qui gêne en jeu réel (heartbeat, US-015) ; un client qui lit `all_answered`.
- À challenger : (a) le fantôme bloque jusqu'à `timer_end` ; (b) `all_answered` à l'admin seul ; (c) la garde lit un drapeau « `timer_end` envoyé » et non l'horloge.

---

## #134 — docs(specs): settle who must answer before the correction and how ties rank — réévaluation et `all_answered`

*`docs(specs)` — US-011 CA-17.*

**Contexte.** CA-17 ne dit pas quand « tous ont répondu » se recalcule : à la seule réponse, un départ du dernier non-répondant ne débloquait rien ; sans joueur requis la condition est vide.

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent.
1. Réévaluer à chaque réponse acceptée et à chaque déconnexion ou reconnexion d'un buzzer.
2. `all_answered` est émis une seule fois par question.
3. Zéro joueur requis : pas d'émission, correction permise.

- **Écartées** : réévaluer à la seule réponse ; zéro requis qui refuse la correction avant l'expiration.

**Conséquences.** CA-17 écrit les trois points. Un buzzer qui se reconnecte sans avoir répondu redevient requis (§ « Buzzers non connectés »), sans que `all_answered` déjà émis soit retiré.
- Condition de réouverture : un maître qui veut un second signal quand un joueur se reconnecte.
- À challenger : (a) pas de message qui annule `all_answered` à la reconnexion ; (b) correction permise sans aucun joueur requis.

---

## #135 — docs(specs): settle who must answer before the correction and how ties rank — les absents enregistrés à la correction

*`docs(specs)` — US-011 CA-12, CA-34, section Chronomètre, flux, § « Buzzers non connectés ».*

**Contexte.** CA-12 enregistrait les non-répondants à `timer_end`, CA-34 « avant expiration » et CA-33 à la correction. Une correction avant l'expiration (tous les requis ont répondu) ne laissait personne enregistrer les absents, donc leur temps cumulé manquait.

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent.
1. À la correction, une ligne par participant de la partie : `answer: null`, `time_ms: time_limit * 1000`, `points_earned: 0` pour qui n'a pas de réponse (n'a pas répondu, buzzer déconnecté, sans buzzer).
2. `timer_end` n'est plus qu'un signal (et pose le drapeau de la garde, #133) : il n'enregistre personne.
3. À la correction (reporté d'office), `question_result` d'un absent porte `player_answer: null`, `correct: false`.

- **Écartées** : enregistrer à `timer_end` puis compléter à la correction (deux chemins d'écriture) ; un `time_ms` égal au temps écoulé pour les absents (avantage au départage).

**Conséquences.** La dette « Les joueurs sans réponse ne sont pas enregistrés à l'expiration » est soldée (le code est conforme : `timer_end` n'enregistre rien) ; l'enregistrement viendra avec la correction (tranche 10, CA-33, CA-34).
- Condition de réouverture : un client qui lit `timer_end` comme signal d'enregistrement.
- À challenger : (a) un participant qui n'a jamais eu de buzzer cumule `time_limit * 1000` par question ; (b) l'écriture d'une ligne par participant vaut pour le MCQ seulement (SPEED : #119).

---

## #136 — docs(specs): settle who must answer before the correction and how ties rank — les ex æquo

*`docs(specs)` — VISION.md (§ Points et classement), US-011 CA-26 et CA-31, US-013 CA-3, US-014 CA-6. Complète #119 (point 3).*

**Contexte.** #119 laissait l'égalité parfaite de score et de temps cumulé sans règle (`DEBTS.md`, section `spec`).

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent.
1. Deux participants au même score et au même temps cumulé portent le même `rank`, et le rang suivant saute les places prises (1, 1, 3) : `rank` = 1 + le nombre de participants strictement mieux classés.
2. Entre ex æquo, l'ordre d'affichage suit `participant_order` croissant ; ce troisième critère ne joue pas sur `rank`.
3. Même règle pour `question_result_summary`, `game_completed`, US-013 et US-014.

- **Écartées** : même rang sans saut (1, 1, 2) ; rang strict départagé par `participant_order` (un vainqueur arbitraire) ; un troisième critère (nombre de bonnes réponses), règle neuve.

**Conséquences.** La dette sur l'égalité parfaite est soldée ; VISION.md porte la règle, les US y renvoient.
- Condition de réouverture : un départage jugé injuste en jeu réel ; un client qui ne sait pas afficher deux premiers.
- À challenger : (a) `participant_order` n'est pas dans le classement de `game_completed` (dette) ; (b) l'ordre d'affichage entre ex æquo est invisible pour le joueur.

---

## #137 — docs(specs): settle who must answer before the correction and how ties rank — l'asymétrie MCQ / SPEED conservée

*`docs(specs)` — aucune spec modifiée. Réaffirme #119 (« à challenger (a) »).*

**Contexte.** Un MCQ raté ou sans réponse cumule `time_limit * 1000` au départage, un SPEED non gagné 0 (US-012 CA-27, seul le gagnant a une ligne).

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent : garder la règle de #119 telle quelle.

- **Écartées** : un non-gagnant SPEED qui cumule `time_limit * 1000` (une ligne par joueur en SPEED, qui casse la « Cohérence MCQ / SPEED » d'US-012) ; un temps cumulé qui ne compte que les MCQ.

**Conséquences.** Aucune spec ni dette changée.
- Condition de réouverture : celle de #119, un départage jugé injuste en jeu réel.
- À challenger : (a) un joueur qui rate beaucoup de MCQ perd le départage face à un non-gagnant SPEED ; (b) la règle est décidée sans partie jouée.

---

## #138 — feat(games): record an MCQ answer and acknowledge it

*Tranche 10 du jalon, cible 1 sur 5 : US-011 CA-14 à CA-16, CA-18 à CA-22 ; CA-17 (`all_answered`) et la persistance hors cible. Applique #129, #131, #132, #133 et #135 ; #1 à #137 ne sont pas modifiées.*

**Contexte.** `answer` était accepté sans effet (#129) : aucune réponse n'était lue, gardée ni accusée. Le CDC tranche ce qui s'observe : le rôle émetteur (CA-39), les valeurs (CA-20), les refus silencieux au `WARN` (CA-18 à CA-22), `answer_received` au buzzer seul, `player_answered` à l'admin, le chrono qui fait foi (CA-21), la résolution `sub → participant_order` par `GPA_BUZZER_SUB`. Il ne dit pas quel refus l'emporte quand plusieurs valent, ce que devient un `answer` sans `value` (CA-20 : ignoré ; CA-43 : `error` `INVALID_MESSAGE`), le nom des raisons du log (l'exemple porte « Duplicate answer » et `UNKNOWN_PARTICIPANT`), ni ce que donne une réponse après un redémarrage du hub en `QUESTION_OPEN`. Aucun client ne les observe en jeu : ce sont des constats reportés d'office (points 4, 5, 7 et 9) ; aucun CA n'est ajouté, retiré ni renuméroté.

**Décision.** Constats de l'agent CODE, reportés d'office pour les points 4, 5, 7 et 9.
1. **Le pilote gagne `recordAnswer(sub, value)` et `expireQuestion()`.** `recordAnswer` rend `recorded` (`participant_order`, `participant_name`, `answer`, `time_ms`) ou `ignored` (`reason`, `game_id` s'il y a une partie active, `participant_order` si le buzzer en a un) ; il ne journalise rien. `expireQuestion()` pose le drapeau « expiré » et ne touche ni le statut ni la base.
2. **Mémoire de la question : `QuestionAnswers`, tenue par le pilote.** Elle porte la date de révélation des propositions, le drapeau « expiré » et les participants qui ont répondu ; `revealChoices()` la remplace (écrite après la transition de statut), ce qui efface réponses et drapeau à chaque question. Rien n'est écrit en base (cible 3). Elle ne garde ni la valeur ni le temps (dette : un mutant sur une donnée que rien ne lit survivrait ; la correction les lira).
3. **Résolution par requête.** `GamePilotRepository.participantOfBuzzer(gameId, sub)` lit `T_GAME_PARTICIPANT_GPA` (ordre et nom, `GPA_BUZZER_SUB`) à chaque réponse : le `Map` `participantOrderBySub` du CDC n'est pas matérialisé (rien à reconstruire après un crash, rien à tenir à jour à une reconnexion).
4. **Ordre des refus.** Partie active en `QUESTION_OPEN` et question ouverte par ce hub (`INVALID_STATE`), participant résolu (`UNKNOWN_PARTICIPANT`), valeur (`INVALID_VALUE`), drapeau « expiré » (`TIMER_EXPIRED`), doublon (`DUPLICATE_ANSWER`) ; la raison du log est celle du premier refus.
5. **`answer` sans valeur ou à valeur non chaîne : ignoré, `INVALID_VALUE`.** CA-20 (« ignore silencieusement ») prime sur CA-43 (`error` `INVALID_MESSAGE`, repoussé, `DEBTS.md`). La valeur est comparée telle quelle à `A`, `B`, `C`, `D` (`a` ou `AB` sont refusées).
6. **`time_ms`.** Millisecondes entre la date de `question_choices` (`started_at`) et la réception de la réponse, lue sur l'horloge injectée.
7. **Le `WARN`.** `WsEventReporter.answerIgnored({ reason, game_id, participant_order, sub })` ; `PinoWsEventReporter` écrit `GAME_ANSWER_IGNORED` (`reason`, `participant_order`, `game_id`, `sub`). Les raisons sont les cinq identifiants du point 4 (le « Duplicate answer » de l'exemple du CDC n'est qu'illustratif) ; `sub` est toujours journalisé.
8. **Route.** Le verdict `accepted` de `classifyIncomingMessage` porte la `value` du message ; la table des traitements gagne `answer` : `answer_received` à la socket de l'émetteur, `player_answered` à l'admin du registre à cet instant (aucun s'il n'y en a pas, sans erreur). Le rappel du chrono appelle `expireQuestion()` avant de diffuser `timer_end`, dans le même appel synchrone : réponses et expiration se traitent dans la même boucle d'événements (CDC « traitement atomique »), le chrono d'une question restant celui de #132.
9. **Hub redémarré en `QUESTION_OPEN`.** La mémoire est vide : toute réponse est ignorée (`INVALID_STATE`) ; la reprise est US-019 (repoussée).

- **Écartées** : le `Map` du CDC construit au démarrage de la partie (état de plus à garder cohérent avec la base, pour un `SELECT` d'une ligne) ; garder la valeur et le temps dès maintenant (rien ne les lit avant la correction : mutants survivants que le CI refuse) ; juger l'expiration sur l'horloge (`started_at + time_limit`) plutôt que sur le drapeau (le CDC dit que `timer_end` fait foi) ; journaliser dans le pilote (`games/` dépendrait d'un reporter WebSocket) ; un `error` `INVALID_MESSAGE` pour une valeur absente (CA-43 repoussé).

**Conséquences.**
- `DEBTS.md` : six entrées nouvelles (réponse réduite au fait d'avoir répondu ; `SELECT` par réponse au lieu du `Map` ; refus `INVALID_STATE` sans participant dans le log ; mémoire perdue au redémarrage et drapeau sans identité de question ; `player_answered` non rejoué ; `subject as string`) ; quatre entrées précisées en une phrase (chrono, `1011`, routage, ligne US-011 du jalon).
- `docs/specs/US-011-mcq-question-workflow.md` : un encadré sous les CA de la réponse écrit les points 3 à 9. Le CDC garde une phrase périmée (« Clarification : Rôle de `timer_end` » dit encore que `timer_end` sert à « enregistrer les joueurs n'ayant pas répondu », contre #135) : non touchée ici.
- Condition de réouverture : `trigger_correction` (valeur et temps, annulation du chrono) ; un client qui lit les raisons du log ; la reprise après crash (US-019) ; un `answer` mal formé qui doit répondre `INVALID_MESSAGE` (CA-43).
- À challenger : (a) la mémoire ne garde que « a répondu », pas la valeur ; (b) le `Map` n'est pas matérialisé, un `SELECT` par réponse ; (c) `INVALID_VALUE` aussi pour une valeur absente, au lieu de `INVALID_MESSAGE` ; (d) les cinq raisons du log sont des identifiants, pas les libellés de l'exemple ; (e) l'ordre des refus (la raison journalisée dépend de lui, rien d'autre) ; (f) un hub redémarré ignore les réponses d'une question ouverte (point 9) ; (g) `player_answered` à l'admin connecté à cet instant seulement.

---

## #139 — feat(games): tell the admin once every required player has answered

*Tranche 10 du jalon, cible 2 sur 5 : US-011 CA-17. Applique #133, #134 et #138 ; #1 à #138 ne sont pas modifiées.*

**Contexte.** #138 laissait `all_answered` hors cible. Le CDC (#133, #134) dit qui est requis (buzzer assigné et connecté), quand on réévalue (réponse acceptée, déconnexion, reconnexion) et que le message part une fois par question à l'admin seul, sans émission quand personne n'est requis. Il ne disait pas où vit le calcul, ni ce que devient le « une fois » quand aucun admin n'est connecté au moment où la condition se remplit, ni si l'expiration du chrono l'arrête : l'agent CODE avait retenu un défaut (drapeau consommé sans admin, pas de garde d'expiration), Olivier a tranché autrement (points 3 et 4).

**Décision.** Point 1 à 2, 5 et 6 : constats de l'agent CODE ; points 3 et 4 : choix d'Olivier (2026-11-29) après revue.
1. **Le pilote gagne `announceAllAnswered(): boolean`.** Il rend `true` au plus une fois par question : quand la partie active est en `QUESTION_OPEN`, que ce hub a révélé la question, que son chrono n'est pas fini, qu'il y a au moins un joueur requis et que tous ont répondu. Un autre moment, ou une seconde fois, il rend `false`. Il consomme le « une fois » : l'appeler, c'est évaluer et, si c'est vrai, marquer.
2. **Joueurs requis calculés à l'appel.** Le pilote reçoit `ConnectedBuzzers` (l'abstraction que `DefaultGameService` lit déjà au démarrage de la partie, adossée à la même `ConnectionRegistry` que la route ; une seule instance dans `index.ts`) et résout le participant de chaque buzzer connecté par `participantOfBuzzer` ; un buzzer sans participant ne compte pas, un participant sans buzzer connecté non plus. Aucune photo des connectés, aucune méthode de dépôt de plus.
3. **Le « une fois » n'est consommé que si l'admin reçoit le message.** La route ne questionne le pilote que lorsqu'un admin est connecté ; elle lui envoie `all_answered` quand le pilote dit vrai, à lui seul et jamais aux buzzers. Sans admin, rien n'est consommé : l'admin qui s'authentifie ensuite (ou se reconnecte), alors que tous les joueurs requis ont déjà répondu à la question ouverte, reçoit le message, une fois ; ses reconnexions suivantes, comme celles d'un buzzer, ne le rejouent pas.
4. **Après `timer_end`, plus d'`all_answered` pour la question.** Le drapeau « expiré » (#138) ferme l'évaluation : une déconnexion d'un non-répondant après `timer_end` ne déclenche rien, et si `timer_end` arrive avant l'émission, elle n'a plus lieu pour cette question. La mémoire de la question, remplacée à chaque `trigger_choices`, rouvre l'évaluation pour la suivante.
5. **Réévaluation.** La route appelle `announceAllAnswered()` après chaque réponse acceptée (après `player_answered`), après la fermeture d'une connexion (après `buzzer_disconnected`) et après toute authentification réussie (après `buzzer_connected`), sans distinguer le rôle : l'authentification de l'admin est justifiée par le point 3 (c'est elle qui livre le message à l'admin qui arrive), celle d'un buzzer par #134. Une réponse ignorée ne réévalue rien. L'évaluation de la fermeture, hors du `try/catch` de `handleMessage` (le handler d'un événement n'a pas d'appelant), est rattrapée : une exception du pilote (SQLite) est rapportée par `WsEventReporter.internalError` et laisse le hub et les autres connexions en place ; sans cela elle serait une exception non rattrapée qui arrêterait le processus. Aucun message ne part aux clients dans ce cas (celui qui se ferme est déjà parti).
6. **Aucun message d'annulation.** Un buzzer qui se reconnecte sans avoir répondu redevient requis ; `all_answered` déjà émis n'est pas retiré (#134) et, le drapeau étant posé, n'est pas rejoué quand il répond.

- **Écartées** : calculer les requis au `trigger_choices` (un joueur qui rejoint est ignoré, #133) ; un second `Map` des buzzers requis tenu à jour par la route (état de plus, deux endroits pour la règle) ; la route qui compte les réponses (la règle métier sortirait du pilote) ; poser le drapeau même sans admin (le message serait perdu, choix de l'agent CODE avant revue) ; laisser `all_answered` partir après `timer_end` (idem) ; réévaluer seulement pour les buzzers (l'admin qui arrive ne serait jamais servi) ; laisser l'exception de la fermeture remonter (arrêt du processus).

**Conséquences.**
- `DEBTS.md` : l'entrée « US-011 CA-17 et CA-23 : « joueurs connectés » ou « tous les joueurs » ? » est soldée (supprimée) ; deux entrées précisées (buzzer qui se reconnecte ; un `SELECT` par réponse, désormais aussi par buzzer connecté à chaque évaluation). `player_answered` reste non rejoué à un admin qui revient (#138) : cette dette demeure.
- `docs/specs/US-011-mcq-question-workflow.md` : un encadré sous les CA de la réponse écrit les points 1 à 6 ; la phrase « `all_answered` (CA-17) n'est pas émis » de l'encadré de #138 est retirée.
- Condition de réouverture : `trigger_correction` (la garde `ANSWERS_PENDING` lira le même calcul des joueurs requis : l'extraire alors du pilote en une méthode dont les deux se servent) ; un fantôme (US-015) ; un client qui lit `all_answered`.
- À challenger : (a) un admin qui s'authentifie reçoit `all_answered` mais pas les `player_answered` qu'il a manqués (dette #138) ; (b) la route réévalue à toute authentification, buzzer ou admin ; (c) `announceAllAnswered()` évalue et consomme à la fois (une commande qui rend un booléen) ; (d) jusqu'à dix `SELECT` par évaluation ; (e) l'exception de la fermeture est seulement rapportée (`internalError`), `all_answered` n'est pas retenté ; (f) la connexion d'un buzzer n'est prouvée qu'au niveau de la route avec un pilote simulé, le hub réel prouvant la réponse, la déconnexion, l'arrivée de l'admin et `timer_end`.

---

## #140 — feat(games): correct a question and save every player's result

*Tranche 10 du jalon, cible 3 sur 5 : US-011 CA-23, CA-24 (calcul et persistance), CA-27, CA-28, CA-29, CA-33, CA-34 ; CA-25 et CA-26 (diffusion des résultats) et CA-35 et CA-36 (retry, `IN_ERROR`) hors cible. Applique #117, #119, #133, #135, #138 et #139 ; #1 à #139 ne sont pas modifiées.*

**Contexte.** `trigger_correction` était accepté sans effet (#129) : aucune partie ne sortait de `QUESTION_OPEN`, `T_GAME_ANSWER_GAA` n'existait pas, la mémoire de la question ne gardait ni la valeur ni le temps d'une réponse (#138) et le chrono, dont la poignée était jetée (#132), partait après la fin de la question. Le CDC tranche la garde (#133), les absents (#135), les points (#119), le schéma de la table et l'atomicité de l'écriture (section « Traitement atomique »). Il ne dit ni le libellé de `ANSWERS_PENDING`, ni comment une lettre A à D se compare à `correct_answer` (un texte, US-005 CA-10), ni ce que voit le client quand la correction réussit sans diffusion, ni ce que devient la partie quand l'écriture échoue sans retry : constats reportés d'office pour le libellé (point 8) ; la lettre se lit dans #132 (« A, B, C, D dans l'ordre stocké ») et US-005 CA-10 (point 4) ; le succès muet et l'échec sont le périmètre de la session (points 7 et 9).

**Décision.** Constats de l'agent CODE, reportés d'office pour les points 4 et 8.
1. **Le pilote gagne `correctQuestion()`.** `GamePilot` rend `corrected` (`game_id`, `question_index`, `participants_count`), `answers_pending` ou `invalid_state`. `DefaultGamePilot` reçoit un `UuidGenerator` (cinquième paramètre, composé dans `index.ts` avec `Uuidv7Generator`) et le dépôt `GamePilotRepository` deux méthodes dictées par lui : `participantScores(gameId)` (chaque participant avec ses points déjà enregistrés, une requête `LEFT JOIN` sur `T_GAME_ANSWER_GAA`) et `closeQuestion(gameId, results, closedAt)`.
2. **Ordre.** Partie active en `QUESTION_OPEN` et mémoire de la question présente (sinon `invalid_state`, rien lu) ; garde (sinon `answers_pending`, rien lu) ; lecture de la question du quiz ; lecture des scores ; écriture. Une `NotFoundError` de la lecture laisse la partie en `QUESTION_OPEN`, rien d'écrit.
3. **La règle des joueurs requis n'est pas dupliquée.** `requiredParticipants` du pilote (#139) sert la correction et `all_answered` ; « tous ont répondu » vit dans `QuestionAnswers.haveAllAnswered(required)` (vrai pour aucun requis), que `announceAllAnswered` lit aussi (« au moins un requis » reste de son côté). La garde est `question.isExpired() || haveAllAnswered(requis)`.
4. **La bonne lettre.** `correctAnswerOf(choices, correct_answer)` rend la lettre (A à D dans l'ordre stocké, #132) de la première proposition dont le texte égale `correct_answer` sans tenir compte de la casse (US-005 CA-10, #105), `undefined` s'il n'y en a pas (la liste vide d'une SPEED traitée comme un MCQ, dette) : personne ne marque alors, un participant sans réponse non plus (il n'est pas `given !== undefined`, sans quoi `undefined === undefined` lui donnerait les points). Écrit dans le CDC.
5. **La mémoire garde la valeur et le temps.** `QuestionAnswers` passe d'un ensemble à une table `participant_order → { answer, time_ms }` ; `recordAnswer` calcule `time_ms` une fois et le rend comme avant. Dette « une réponse ne garde que le fait d'avoir répondu » soldée.
6. **Score cumulé** : `participantScores` (somme des points déjà enregistrés pour la partie, règle de VISION.md) plus les points de la question ; pas de relecture du `GAA_CUMULATIVE_SCORE` de la ligne précédente (une seule source, la somme). Le pilote crée les lignes dans l'ordre des participants, un identifiant par ligne.
7. **Écriture atomique, succès muet.** `SqliteGameRepository.closeQuestion` insère toutes les lignes puis appelle `transition(..., "QUESTION_CLOSED", closedAt)` dans une seule `db.transaction` (la date est celle du message pour la ligne et pour `GAM_LAST_UPDATED_AT`). La table `T_GAME_ANSWER_GAA` est créée par `CREATE TABLE IF NOT EXISTS` dans le constructeur du dépôt, comme les deux autres, selon le schéma du CDC. Quand la correction réussit, la route n'envoie rien (CA-25 et CA-26 sont la cible suivante).
8. **`ANSWERS_PENDING`.** Constante de `common/error-codes.ts` ; `error` à la seule socket de l'admin, message « Some players have not answered yet. » (libellé de l'agent, le CDC n'en donne pas).
9. **Le chrono se garde dans la route et s'annule à la correction.** `wsRoute` tient `questionTimer` au niveau de la route, partagé par toutes les connexions : l'admin qui demande la correction n'est pas forcément celui qui a révélé les propositions. La poignée est annulée quand le pilote rend `corrected`, pas avant (une correction refusée ou qui échoue laisse le chrono courir). Dette « le chrono n'est ni annulé » réduite à ce qui reste (arrêt du hub, redémarrage).
10. **Journal.** `WsEventReporter.scoresSaved({ game_id, question_index, participants_count })` ; `PinoWsEventReporter` écrit `INFO` `GAME_QUESTION_SCORES_SAVED` (le motif de `answerIgnored` : le pilote ne journalise pas).
11. **Erreur SQLite : rien d'inventé.** L'exception du pilote suit le chemin existant (`1011` à l'admin, `internalError`, #131 point 6) ; les écritures sont annulées, la partie reste `QUESTION_OPEN`, le chrono court. Le retry x3 et `IN_ERROR` (CA-35, CA-36) restent à faire.

- **Écartées** : un module de calcul des points (une seule règle à un seul consommateur, une méthode privée suffit, YAGNI) ; relire le `GAA_CUMULATIVE_SCORE` de la ligne précédente (deux sources du score) ; la poignée du chrono tenue par le pilote (`games/` dépendrait du `Scheduler` et de la diffusion) ; poser le drapeau « expiré » à la correction (aucune réponse ne peut plus être acceptée, le statut suffit) ; un accusé `question_result` partiel pour que l'admin voie le succès (CA-25 et CA-26 sont la cible suivante, un format provisoire serait à défaire) ; le calcul des points en SQL (la règle serait à deux endroits).

**Conséquences.**
- `DEBTS.md` : dettes « une réponse ne garde que le fait d'avoir répondu » soldée ; « le chrono n'est ni annulé » et « mémoire des réponses » réduites ; « correspondance lettre ↔ `choices` » réduite à la SPEED ; « `start()` et `transition()` sans précondition » étendue à `closeQuestion` ; cinq dettes nouvelles (succès muet, échec SQLite, question relue à la correction et non figée à la révélation, `T_QUESTION_QST` créée avant `T_GAME_ANSWER_GAA`, libellé d'`ANSWERS_PENDING`) ; « mémoire des réponses » dit désormais que la correction est refusée après un redémarrage.
- `docs/specs/US-011-mcq-question-workflow.md` : un encadré sous les CA de la correction écrit les points 2 à 4 et 6 à 11 ; la phrase périmée de « Clarification : Rôle de `timer_end` » (« enregistrer les joueurs n'ayant pas répondu », contre #135) est corrigée.
- Une base où `SqliteGameRepository` écrit doit avoir `T_QUESTION_QST` (clé étrangère de `GAA_QUESTION_ID`) : `index.ts` crée le dépôt des questions avant celui des parties ; `game-routes-server.test.ts` crée désormais `SqliteQuestionRepository`.
- Condition de réouverture : `question_result` et `question_result_summary` (cible suivante) ; le retry x3 et `IN_ERROR` ; la tranche SPEED (point 4) ; un client qui lit le libellé d'`ANSWERS_PENDING` ; la reprise après crash.
- À challenger : (a) la bonne lettre se lit sans casse dans l'ordre stocké des propositions : le CDC ne l'écrivait pas pour le calcul, seulement pour l'affichage (point 4) ; (b) l'admin n'a aucun retour de succès tant que CA-25 et CA-26 ne sont pas livrés (point 7) ; (c) une erreur SQLite ferme la socket de l'admin en `1011` et laisse le chrono courir (point 11) ; (d) le libellé d'`ANSWERS_PENDING` (point 8) ; (e) le score cumulé est une somme relue à chaque correction, non le dernier `GAA_CUMULATIVE_SCORE` (point 6) ; (f) le chrono tenu au niveau de la route, hors du pilote (point 9) ; (g) un participant sans buzzer cumule `time_limit * 1000` par question, déjà signalé (#135 a) ; (h) la question est relue à la correction : un `PUT` de la question pendant la partie change points et bonne lettre (point 2).

---

## #141 — feat(games): send each player and the admin the result of the question

*Tranche 10 du jalon, cible 4 sur 5 : US-011 CA-25 et CA-26 (MCQ seulement). Applique #119, #136, #138, #139 et #140 ; #1 à #140 ne sont pas modifiées.*

**Contexte.** `trigger_correction` réussi écrivait les scores, annulait le chrono et journalisait `GAME_QUESTION_SCORES_SAVED` sans rien envoyer (#140 point 7) : l'admin n'avait pas de retour de succès et aucun buzzer ne connaissait son résultat. Le CDC tranche le contenu (CA-25, CA-26, format des messages), les absents (`player_answer: null`, `answer: null`, `time_limit * 1000`, CA-34), la bonne lettre (#140 point 4) et le classement (VISION.md, #136). Il ne dit pas ce que reçoit un participant dont le buzzer n'est pas connecté à la correction : choix d'Olivier du 29/11/2026, point 4.

**Décision.**
1. **Qui reçoit quoi, quand.** Une fois la transaction de correction validée, le pilote rend `corrected` avec le résultat de chaque participant ; la route envoie `question_result` à chaque buzzer connecté dont le `sub` est le `GPA_BUZZER_SUB` d'un participant, et `question_result_summary` à la socket de l'admin dont le `trigger_correction` vient d'être traité. Rien ne part en cas d'`invalid_state` ou d'`answers_pending`, ni si le pilote lève. L'écriture et le log `GAME_QUESTION_SCORES_SAVED` ne changent pas ; les envois suivent l'annulation du chrono et le log.
2. **Le pilote porte le calcul.** `corrected` gagne `correct_answer` (la lettre du calcul des points, `null` sans bonne lettre : une SPEED traitée comme un MCQ), `results` (par `participant_order` : `participant_name`, `buzzer_sub` ou `null`, `answer`, `time_ms`, `correct`, `points_earned`, `cumulative_score`) et `ranking`. `participants_count` reste (le log). La route ne fait que router : le `buzzer_sub` de chaque résultat désigne la connexion du registre, et n'est pas envoyé.
3. **Le classement est une fonction pure.** `rankParticipants` (`games/ranking.ts`) trie par score décroissant, temps cumulé croissant, `participant_order` croissant et calcule `rank` = 1 + le nombre de participants strictement mieux classés (#136). Le temps cumulé d'un participant est la somme des `GAA_TIME_MS` déjà enregistrés plus le temps de la question courante : `participantScores(gameId)` rend pour cela, en plus de `order` et `score`, `name`, `buzzer_sub` (`null` sans buzzer) et `total_time_ms`, dans la même requête (le nom du dépôt reste, `participantScores` ne portant plus seulement des scores). La fonction n'a que ce consommateur aujourd'hui ; `game_completed` (CA-30 à 32) s'en servira.
4. **Buzzer déconnecté ou absent : rien, rien rejoué (choix d'Olivier, 29/11/2026).** Un participant sans buzzer assigné, ou dont le buzzer est déconnecté à la correction, ne reçoit pas son `question_result` ; reconnecté plus tard, il ne le reçoit pas non plus. Son résultat est dans `question_result_summary` et en base. C'est le comportement actuel, écrit tel quel au CDC et en dette ; le rejeu est rattaché à US-019.
5. **`correct_answer: null` sans bonne lettre.** Une question sans proposition (SPEED traitée comme un MCQ) envoie `null` plutôt que d'omettre la clé : constat reporté d'office (hors MCQ joué) ; ce que porte un résultat de SPEED vrai (le texte, US-012) reste à dire.

- **Écartées** : calculer le classement dans la route (la règle métier sortirait du pilote, et `game_completed` la dupliquerait) ; un `Map` sub → socket dans le pilote (`games/` ne dépend pas du registre) ; un second appel du dépôt pour le classement (les mêmes lignes que les scores, une requête de plus) ; envoyer le résumé à l'admin connecté à cet instant plutôt qu'à l'émetteur (le CDC dit « l'admin dont le message vient d'être traité », et il n'y a qu'un admin) ; rejouer le résultat à la reconnexion (choix d'Olivier).

**Conséquences.**
- `DEBTS.md` : l'entrée « Une correction réussie ne répond rien au client (#140) » est soldée (supprimée) ; une dette nouvelle (un buzzer qui manque le résultat n'en reçoit rien à la reconnexion, réouverture US-019) ; l'entrée sur `correct_answer` d'une SPEED est précisée, sa condition inchangée.
- `docs/specs/US-011-mcq-question-workflow.md` : la précision « Aucun message n'est envoyé aux clients » devient la description de l'envoi et le constat reporté sur la reconnexion.
- Condition de réouverture : `game_completed` (le classement est réutilisé) ; la tranche SPEED (point 5) ; US-019 (rejeu) ; un client qui lit `null` comme bonne lettre.
- À challenger : (a) le classement vit dans le pilote (fonction pure), pas dans la route ni le dépôt ; (b) `participantScores` rend nom, buzzer et temps cumulé sans changer de nom ; (c) `correct_answer: null` pour une question sans bonne lettre ; (d) les buzzers sont servis avant l'admin ; (e) un participant sans buzzer cumule `time_limit * 1000` par question dans `total_time_ms` (déjà signalé, #135).

---

## #142 — feat(games): move to the next question or complete the game and tell everyone the final ranking

*Tranche 11 du jalon : US-011 CA-30, CA-31 et CA-32 (MCQ ; une SPEED est traitée comme un MCQ, dette). Applique #117, #120, #131, #136, #140 et #141 ; #1 à #141 ne sont pas modifiées.*

**Contexte.** `trigger_next_question` était accepté sans effet (#129) : aucune partie ne quittait `QUESTION_CLOSED`, `game_completed` (#120) n'était émis par personne et `rankParticipants` (#141) n'avait que la correction pour consommateur. Le CDC tranche les trois cas (CA-30 à 32), le format de `game_completed`, son classement (#136) et le fait que l'écriture de `COMPLETED` précède la diffusion. Il ne dit ni comment le hub sait qu'une question est la dernière, ni ce que l'admin reçoit quand il reste des questions (aucun message : CA-30 n'en prévoit pas), ni ce que devient la partie quand l'écriture échoue : constats reportés, écrits au CDC (accord d'Olivier sur le périmètre du 29/11/2026).

**Décision.**
1. **Le pilote gagne `moveToNextQuestion()`.** `GamePilot` rend `moved`, `completed` (avec `ranking`) ou `invalid_state`. La partie active doit être en `QUESTION_CLOSED` (#117, #131) : sinon `invalid_state`, rien n'est lu ni écrit (CA-32).
2. **« Dernière question » : `QuizQuestions.hasQuestionAt(quizId, index)`.** Le pilote demande si le quiz a une question au rang `GAM_CURRENT_QUESTION_INDEX + 1`. `RepositoryQuizQuestions` répond d'après la liste ordonnée du quiz (`question_ids[index]`), sans lire la question ; un quiz inconnu répond faux. Choix de l'agent CODE, non observable : une méthode booléenne dictée par ce seul consommateur (ISP, YAGNI) plutôt qu'un nombre de questions, qui obligerait le pilote à comparer, ou qu'un `try/catch` de `questionAt` (la `NotFoundError` n'est pas un signal de contrôle).
3. **CA-30 : une seule écriture.** `GamePilotRepository.moveToQuestion(id, index, updatedAt)` écrit `GAM_CURRENT_QUESTION_INDEX`, `GAM_STATUS = 'OPEN'` et `GAM_LAST_UPDATED_AT` (date du message) par un seul `UPDATE` : tout ou rien. Aucun message n'est envoyé, ni aux buzzers ni à l'admin.
4. **CA-31 : le classement lu avant `COMPLETED`, `COMPLETED` écrit avant la diffusion.** Le pilote lit `participantScores` (déjà persistés par la correction, ils ne changent pas) et classe par `rankParticipants` : la règle de #136 n'a toujours qu'un endroit ; puis il écrit `COMPLETED` par `transition` (l'index ne change pas) et rend le classement. Lire avant d'écrire évite une partie `COMPLETED`, donc plus active, dont le `game_completed` n'est jamais parti parce que la lecture a levé (revue de la PR). La route envoie `game_completed` à `registry.players()` (tous les buzzers connectés, assignés ou non) et à la socket de l'admin dont le message est traité ; l'envoi suit l'écriture, la route n'a pas la main sur l'ordre.
5. **Erreur SQLite : rien d'inventé.** Pas de retry, que la lecture des scores ou l'écriture échoue : la partie reste `QUESTION_CLOSED`. L'exception du pilote suit le chemin de `handleMessage` (`1011` à l'admin, `internalError`, #131 point 6), comme à la correction (#140 point 11). Constat reporté d'office.
6. **Le CDC ne décrit pas de message de succès à CA-30.** Écrit tel quel au CDC (l'admin n'a de retour que par la suite du jeu) et en dette.

- **Écartées** : un nombre de questions sur `QuizQuestions` (le pilote comparerait, la règle serait à deux endroits) ; attraper la `NotFoundError` de `questionAt` pour détecter la fin (un signal de contrôle par exception, et une question absente du dépôt passerait pour une fin de partie) ; `transition` puis écriture de l'index (deux écritures, une partie `OPEN` sur la mauvaise question si la seconde échoue) ; un `ranking` calculé dans la route (#141).

**Conséquences.**
- `DEBTS.md` : « `start()`, `transition()` et `closeQuestion()` sans précondition » étendue à `moveToQuestion()` ; une dette propre à l'erreur SQLite du passage à la question suivante ; une dette sur le journal `GAME_QUESTION_STATE_CHANGED`, qu'aucune transition n'émet ; « `game_completed` est une invention » mise à jour (le message est émis, le format reste à confirmer) ; deux dettes nouvelles (aucun message de succès à CA-30 ; `game_completed` non rejoué à un client déconnecté) ; « US-011 CA-8 est inatteignable » précisée (`hasQuestionAt` rend faux à la place de `NotFoundError` pour un rang absent).
- `docs/specs/US-011-mcq-question-workflow.md` : un encadré sous CA-30 à 32 écrit les points 1 à 5 et le constat du point 6.
- Condition de réouverture : la tranche SPEED (le pilote ne lit pas le type, #131, #132) ; US-019 (rejeu de `game_completed`, reprise) ; un client qui lit `game_completed` (firmware, Angular) ; CA-35 et CA-36 (retry, `IN_ERROR`).
- À challenger : (a) `hasQuestionAt` lit la liste du quiz, pas la question : une question retirée du dépôt mais listée ferait échouer le `trigger_title` suivant (`1011`) au lieu de finir la partie ; (b) l'admin n'a aucun retour de succès à CA-30 ; (c) une erreur SQLite ferme la socket de l'admin en `1011` et laisse la partie `QUESTION_CLOSED` (lecture des scores avant l'écriture, sur revue) ; (d) `game_completed` part aussi aux buzzers sans participant (CA-31 : « tous les buzzers ») ; (e) les buzzers sont servis avant l'admin, comme à la correction (#141).

---

## #143 — docs(specs): settle the SPEED question gaps — le chrono suspendu en `QUESTION_BUZZED`

*`docs(specs)` — US-012 CA-1, CA-10 à CA-13, CA-25, § Chronomètre, § Points de vigilance, § Logging ; JALON. #1 à #142 ne sont pas modifiées.*

**Contexte.** CA-11, le drapeau `timerExpiredDuringBuzz` et le « chrono expiré avant la décision » de CA-25 supposaient un chrono vivant en `QUESTION_BUZZED` ; CA-12, CA-13, CA-24 et le § Chronomètre (`clearTimeout` au buzze) le suspendent. Après un `clearTimeout`, l'expiration y est inatteignable.

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent.
1. Le chrono est entièrement suspendu en `QUESTION_BUZZED` : aucune expiration, aucun `timer_end` n'y part.
2. CA-11, le drapeau et l'événement de log `GAME_TIMER_EXPIRED_DURING_BUZZ` sont retirés ; le numéro CA-11 est conservé (JALON : aucun CA n'est renuméroté).
3. Un temps restant nul à l'invalidation ne rouvre pas la question : elle est close aussitôt, comme au CA-25 (0 point pour tous, résultats diffusés).
4. Une expiration en `QUESTION_OPEN` passe à `QUESTION_CLOSED` (CA-1 et le diagramme l'omettaient ; le tableau des transitions et CA-10 la portaient).

- **Écartées** : garder CA-11 comme cas de course (code que nul test ne peut atteindre) ; un chrono qui court pendant le jugement (CA-12, CA-13 et CA-24 à réécrire, le maître joue contre la montre).

**Conséquences.** `JALON` : CA-11 sort de la tranche 12. Aucune dette de code : rien n'est codé.
- Condition de réouverture : un maître qui veut limiter la durée du jugement.
- À challenger : (a) rien ne borne le temps de jugement du maître : un buzze suivi d'un maître absent bloque la question sans délai ; (b) « tranche 12 sans résultats à l'expiration » : la tranche 12 vise CA-10 (clôture sur expiration) alors que CA-28, CA-31 et CA-32 (pas de ligne, résultats) sont en tranche 13 ; le CDC écrit le comportement final, l'arbitrage de découpe reste à faire.

---

## #144 — docs(specs): settle the SPEED question gaps — le joueur disponible

*`docs(specs)` — US-012 CA-22, CA-25, § Points de vigilance (joueurs disponibles), machine à états. Prolonge #133.*

**Contexte.** CA-22 était circulaire (« non invalidés, non encore buzzés, ou pouvant buzzer à nouveau ») et le § Points de vigilance disait « pas encore invalidé ». #133 définit le joueur requis du MCQ (buzzer assigné et connecté) sans l'étendre à la SPEED.

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent.
1. Disponible = participant dont le buzzer est assigné (US-010 CA-65), connecté au moment de `invalidate_answer`, et non invalidé sur la question.
2. Le dernier joueur connecté invalidé clôt aussitôt la question à 0 point (CA-25), même si un participant déconnecté n'a pas été invalidé.
3. Un déconnecté ou un participant sans buzzer (CA-66) ne retient pas la question ; un participant qui se reconnecte après la clôture ne rouvre rien.

- **Écartées** : tout participant non invalidé (la question resterait ouverte jusqu'à l'expiration si les restants sont déconnectés) ; une réévaluation à chaque déconnexion avec clôture automatique (un second chemin de clôture sans geste du maître).

**Conséquences.** Le calcul « assigné et connecté » existe déjà pour le MCQ (`requiredParticipants`) : la tranche 13 le réutilise.
- Condition de réouverture : un fantôme (buzzer mort que le hub croit connecté, US-015 repoussée) qui retient une question.
- À challenger : (a) un buzzer qui se déconnecte pendant l'évaluation ne retient pas la question, mais l'état est évalué à l'instant du message seulement ; (b) un fantôme compte comme disponible jusqu'à la clôture par expiration.

---

## #145 — docs(specs): settle the SPEED question gaps — le temps du buzze, hors suspensions

*`docs(specs)` — US-012 CA-14, CA-27, CA-32, § Format (note sur `time_ms`).*

**Contexte.** CA-14 et CA-27 disaient « depuis `started_at` » (horloge murale) ; CA-13 dit que le temps passé en `QUESTION_BUZZED` n'est pas décompté. Un second buzzer après un long jugement pouvait afficher un temps supérieur à `time_limit * 1000`, et ce temps sert au départage.

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent. Le `time_ms` d'un buzze est `time_limit * 1000` moins le temps restant, hors suspensions. Celui du gagnant est persisté (CA-27) et entre dans `total_time_ms` (#119).

- **Écartées** : le temps mural depuis `started_at` (le temps du maître entre dans le départage) ; le temps depuis la dernière réouverture (il ne se cumule pas avec les buzzes précédents).

**Conséquences.** `QuestionAnswers.elapsedAt` (mural, MCQ) ne sert pas la SPEED : la tranche 12 mesure sur le chrono suspendu.
- Condition de réouverture : un temps de buzze jugé injuste en jeu réel.
- À challenger : (a) le temps d'un buzze dépend de la précision du chrono du hub (millisecondes entières du reste) ; (b) un buzze après une reprise n'a pas le même point d'origine que le MCQ (`started_at`).

---

## #146 — docs(specs): settle the SPEED question gaps — le premier buzze, sans compensation de latence

*`docs(specs)` — US-012 CA-14 ; VISION.md (§ Latence et temps réel).*

**Contexte.** CA-14 dit « timestamp serveur » ; VISION.md disait que la compensation de latence est « critique pour désigner le bon vainqueur ». US-015 exclut la mesure de RTT (YAGNI) et le jalon la repousse ; `buzz` ne porte aucun champ (`{ "type": "buzz" }`).

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent. Le premier buzze est le premier message traité par le hub, sans compensation ; des messages simultanés se départagent par l'ordre de traitement de la boucle d'événements. VISION.md est reformulé.

- **Écartées** : une compensation par RTT mesuré par buzzer (heartbeat avec RTT, US-015 exclut) ; un horodatage client dans `buzz` (format à changer, horloges des ESP32 non synchronisées).

**Conséquences.** Aucun code, aucune dépendance à US-015.
- Condition de réouverture : un départage jugé injuste en jeu réel (un buzzer lointain qui perd systématiquement).
- À challenger : (a) un joueur dont le WiFi est plus lent perd à égalité de geste ; (b) la règle est décidée sans partie jouée.

---

## #147 — docs(specs): settle the SPEED question gaps — `trigger_correction` refusé pour une SPEED

*`docs(specs)` — US-012 CA-41 (nouveau), US-011 CA-28.*

**Contexte.** Aucun CA ne disait ce que devient `trigger_correction` pendant une SPEED en `QUESTION_OPEN` ; US-011 CA-28 ne contrôle que l'état. Le code de `correctQuestion` ne lit que le statut et la mémoire de la question, qui n'est posée qu'à `trigger_choices` et jamais vidée : après un MCQ, il pourrait corriger une SPEED comme un MCQ (une ligne par participant, personne ne marque), contre CA-27 et CA-28.

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent. `trigger_correction` sur une SPEED en `QUESTION_OPEN` reçoit `INVALID_STATE`, rien n'est lu ni écrit (CA-41, numéro après CA-40). La seule sortie d'une SPEED sans buzze est l'expiration du chrono.

- **Écartées** : `trigger_correction` qui clôt la SPEED sans gagnant (un chemin de plus, `ANSWERS_PENDING` sans objet) ; un message de pilotage dédié (`close_question`, nouveau type à ajouter).

**Conséquences.** `JALON` : CA-41 en tranche 12. La tranche 12 lit le type de la question (`QuizQuestion` gagne un champ `type`, non observable).
- Condition de réouverture : un maître qui veut abréger une SPEED sans buzze (la durée va de 5 à 60 s).
- À challenger : (a) le maître attend toute la durée quand personne ne buzze ; (b) le refus repose sur le type de la question, que le hub doit lire à chaque message.

---

## #148 — docs(specs): settle the SPEED question gaps — le participant dans `buzz_locked`

*`docs(specs)` — US-012 CA-16, § Format.*

**Contexte.** `buzz_locked` ne portait que `buzzer_username`. Le lien username ↔ participant n'existe que dans la réponse de `POST /start` (US-010 CA-68, #118), perdu après un rechargement d'Angular, alors que le résumé parle en `participant_name`. Précédent : #132 a ajouté `question_index` à `question_choices`.

**Décision.** Sur choix d'Olivier (2026-11-29), recommandation de l'agent. `buzz_locked` ajoute `participant_order` et `participant_name` et garde `buzzer_username`.

- **Écartées** : `buzzer_username` seul (Angular doit mapper par la réponse de `/start`) ; `participant_name` à la place (casse le format de CA-16).

**Conséquences.** Les autres buzzers reçoivent aussi le nom du joueur qui a buzzé.
- Condition de réouverture : un firmware qui refuse un message à champs supplémentaires.
- À challenger : (a) les autres buzzers voient le nom du joueur verrouillé ; (b) le format est inventé par la session, ni le firmware ni Angular ne le connaissent.

---

## #149 — docs(specs): settle the SPEED question gaps — le `time_ms` d'un invalidé, valeur d'affichage hors cumul

*`docs(specs)` — US-012 CA-22, CA-32, § Format (note sur `time_ms`).*

**Contexte.** CA-22 et l'exemple mettent `time_limit * 1000` pour un invalidé ; #119 et #137 comptent 0 pour un non-gagnant SPEED dans le cumul, et rien n'est persisté (CA-27, CA-28). L'affichage et le classement divergeaient sans le dire.

**Décision.** Choix d'Olivier (2026-11-29), **contre la recommandation de l'agent** (le temps réel du buzze). `question_result_summary.buzzers[].time_ms` d'un invalidé vaut `time_limit * 1000` (CA-22 et l'exemple inchangés). Cette valeur n'est qu'affichée : elle n'entre dans aucun cumul (#119, #137).

- **Écartées** : le temps réel du buzze de l'invalidé (le maître voit quand chacun a buzzé) ; `null` (cohérent avec le cumul, mais l'affichage perd l'information).

**Conséquences.** Le maître ne lit pas à quel moment un invalidé a buzzé ; seul le gagnant a un temps réel.
- Condition de réouverture : un maître qui veut l'ordre ou l'heure des buzzes.
- À challenger : (a) 15000 s'affiche pour un invalidé qui a buzzé à 2300 ms ; (b) la valeur ressemble à un temps de réponse alors qu'elle n'en est pas un.

---

## #150 — docs(specs): settle the SPEED question gaps — les constats reportés d'office

*`docs(specs)` — US-012 § « Constats reportés d'office ». Aucun CA n'est ajouté, retiré ni renuméroté.*

**Contexte.** Le relevé de l'agent SPEED a trouvé des points que le CDC ne disait pas et qu'aucun client conforme n'observe en jeu (message d'un autre type de question, entrée sans émetteur, erreur SQLite, redémarrage).

**Décision.** Le comportement le plus simple est écrit au CDC, sans question à Olivier.
1. `answer` pendant une SPEED et `buzz` pendant un MCQ : ignorés, `WARN` ; `trigger_choices`, `validate_answer` et `invalidate_answer` hors de leur état : `INVALID_STATE` (déjà dit par les CA d'état).
2. Dernier joueur invalidé : `buzz_invalidated` part (CA-23 est sans condition), `buzz_unlocked` non ; les résultats suivent.
3. `question_result` d'une SPEED : `correct_answer` est le texte stocké, sans `player_answer` ; le résumé Angular ne porte pas `correct_answer` (le maître lit `GET /questions/:id`, JALON).
4. Buzzers sans participant : ils reçoivent les diffusions comme tout buzzer connecté (#131), leur `buzz` est ignoré (CA-18).
5. `GAM_LAST_UPDATED_AT` s'écrit à chaque transition ; la question est relue à la validation (#140).
6. Erreur SQLite sur un message : `1011` de l'émetteur, écritures annulées. Sur la clôture par le chrono : exception rapportée par `internalError`, partie `QUESTION_OPEN`, aucune connexion fermée (même motif que #139, point 5).
7. Hub redémarré en `QUESTION_OPEN` ou `QUESTION_BUZZED` : `buzz` ignoré, `validate_answer` et `invalidate_answer` refusés (`INVALID_STATE`) ; reprise à US-019 (#138, point 9).

- **Écartées** : un `error` `INVALID_MESSAGE` pour un message d'un autre type (CA-43 repoussé) ; fermer la socket du buzzer fautif.

**Conséquences.**
- `DEBTS.md` : le surplus du relevé (six points, section `spec`) est nommé ; deux dettes de code sont ajoutées dans `games/` et `websocket/` (clôture par le chrono sans `try/catch`, mémoire de la question non vidée) ; les entrées « renvois CA-26 / CA-27 » et « `correct_answer` lettre ou texte » sont soldées ou réduites.
- `US-005` CA-11 contre CA-19 (`choices` d'une SPEED) reste tel quel : c'est le `POST`, hors jeu (`DEBTS.md`).
- Condition de réouverture : un client qui envoie un message d'un autre type de question ; la tranche 13 (texte de `correct_answer`) ; US-019.
- À challenger : (a) `buzz_invalidated` envoyé au dernier invalidé avant les résultats (point 2) ; (b) `correct_answer` texte pour une SPEED, lettre pour un MCQ ; (c) une clôture par le chrono qui échoue laisse la question `QUESTION_OPEN` sans chrono ni message (point 6) ; (d) `buzz_locked`, avec le nom du joueur, envoyé à des buzzers sans participant.

---

## #151 — feat(games): open a SPEED question and lock on the first buzz

*Tranche 12 du jalon : US-012 CA-1, CA-2, CA-3 (par ses refus), CA-4 à CA-8, CA-10 (expiration sans buzz, clôture), CA-12, CA-14 à CA-18, CA-41 ; CA-9, CA-11 (retiré, #143), CA-13, CA-19 et CA-20 à CA-34 hors cible. Applique #131, #132, #138, #143 à #148 et #150 ; #1 à #150 ne sont pas modifiées.*

**Contexte.** `trigger_title` annonçait toute question comme un MCQ (#131, point 8), `buzz` était accepté sans effet (#129) et le pilote gardait la mémoire du dernier MCQ après sa correction (#147). Le CDC (US-012, #143 à #148, #150) tranche l'ouverture (`question_open`, `QUESTION_OPEN` d'emblée), le verrou au premier buzze, les destinataires, le chrono suspendu, la clôture sur expiration et le refus de `trigger_correction`. Il ne dit pas à qui sert l'enregistrement « en mémoire » des joueurs sans réponse (CA-10) ni celui du buzze (CA-14) tant que `validate_answer` n'existe pas, ni comment un buzz d'un joueur déjà invalidé (CA-19) peut arriver avant `invalidate_answer`, ni l'ordre de `timer_end` et de l'écriture quand celle-ci échoue (CA-10 contre #150, point 6) : points 6 et 7 ci-dessous.

**Décision.** Constats de l'agent CODE, sauf le périmètre (accord d'Olivier, 29/11/2026).
1. **Le pilote gagne `buzz(sub)` et `closeExpiredSpeedQuestion()`.** `announceTitle()` rend `opened` (`question_index`, `question_type: "SPEED"`, `title`, `started_at`, `time_limit`) pour une SPEED, `announced` pour un MCQ, `no_more_questions` si `hasQuestionAt` est faux au rang courant (CA-8), `invalid_state` sinon. `QuizQuestion` gagne `type` (#147) : le pilote lit le type de la question au rang courant, au seul `trigger_title`. Une SPEED écrit `QUESTION_OPEN` avec la date du message, qui est `started_at` (CA-4, CA-5).
2. **La mémoire du type de question suffit au refus de `trigger_correction` (CA-41, #147).** Le pilote garde `speedStartedAt` (la date d'ouverture) à côté de la mémoire du MCQ ; ouvrir une SPEED oublie celle du MCQ, révéler les propositions d'un MCQ oublie celle de la SPEED. `trigger_correction`, `answer` et `all_answered` (MCQ) ne trouvent plus de mémoire pendant une SPEED, `buzz` n'en trouve pas pendant un MCQ : INVALID_STATE, rien lu ni écrit, ignorés au `WARN` (#150, point 1). Un hub redémarré en `QUESTION_OPEN` n'a pas de mémoire : même refus (#150, point 7).
3. **`buzz` : `seatInOpenQuestion`.** Partie active `QUESTION_OPEN`, SPEED ouverte par ce hub (`INVALID_STATE`, CA-17), buzzer assigné à un participant de la partie (`UNKNOWN_PARTICIPANT`, CA-18) ; le pilote écrit `QUESTION_BUZZED` avec la date du buzze et rend `game_id`, `question_index`, `participant_order`, `participant_name` et `time_ms`. Le même contrôle sert `recordAnswer` (une seule règle d'entrée, refactor sous tests verts). `time_ms` est l'horloge injectée moins la date d'ouverture : sans suspension encore possible (l'invalidation est la tranche 13), c'est la formule de #145. Le premier message traité gagne, sans compensation (#146) ; un second `buzz` trouve `QUESTION_BUZZED` et est ignoré (CA-17).
4. **La route.** `question_open` part aux buzzers connectés et à l'admin dont le message est traité ; le chrono de `time_limit * 1000` ms est celui de la route (`questionTimer`, partagé comme pour le MCQ). `buzz` : `buzz_accepted` au seul buzzer, `buzz_locked` (`buzzer_username`, `participant_order`, `participant_name`, #148) à tous les autres buzzers connectés, assignés ou non (#150, point 4), et à l'admin connecté à cet instant ; le chrono est annulé (CA-12). `GAME_BUZZ_RECEIVED` (INFO : `game_id`, `question_index`, `participant_order`, `time_ms`) et `GAME_BUZZ_IGNORED` (WARN : `reason`, `participant_order`, `game_id`, `sub`) sont ceux de la section Logging d'US-012 ; les raisons sont les identifiants de #138.
5. **Expiration sans buzz (CA-10).** Le rappel du chrono demande la clôture au pilote, qui écrit `QUESTION_CLOSED` avec la date de l'expiration (#150, point 5) seulement pour la SPEED encore `QUESTION_OPEN` et ouverte par ce hub ; la route diffuse alors `timer_end` aux buzzers connectés et à l'admin alors connecté. Aucune ligne en base (CA-28), aucun point. Si le pilote lève : `internalError`, rien n'est diffusé, aucune connexion n'est fermée, la partie reste `QUESTION_OPEN` (#150, point 6). `timer_end` part **après** l'écriture, et non avant comme le dit CA-10 : un échec d'écriture ne doit pas annoncer à tous une question finie qui ne l'est pas.
6. **Non codés, faute de lecteur dans cette tranche (un test ne peut pas les exiger, un mutant les survivrait).** L'enregistrement en mémoire des joueurs sans réponse à l'expiration (CA-10, `answer: null`, `time_ms: time_limit * 1000`, 0 point) ; l'enregistrement en mémoire du buzze (CA-14) ; le temps restant (CA-12) ; l'ensemble des invalidés et donc le refus du buzz d'un invalidé (CA-19, inatteignable sans `invalidate_answer`). Dettes nommées. CA-3 (« aucune transition non documentée ») n'a pas de test d'ensemble : ses refus sont prouvés par statut (`buzz`, `trigger_title`, la clôture sur expiration) et par le hub réel.
7. **`NO_MORE_QUESTIONS` (CA-8) est codé** (renverse l'écartée de #131) : constante de `common/error-codes.ts`, `error` à la seule socket de l'admin, libellé « There is no more question to play. » (de l'agent, le CDC ne donne que le code). Le cas est inatteignable en production (dette).
8. **Erreur SQLite sur un message** (`buzz`) : chemin existant, `1011` à l'émetteur, `internalError`, partie inchangée (#150, point 6).

- **Écartées** : lire le type de la question à chaque message pour refuser `trigger_correction` (#147 l'envisageait ; la mémoire du pilote donne le même refus sans lecture et sans écriture) ; une classe `SpeedQuestion` (un champ date suffit tant que la tranche 13 n'y ajoute rien) ; garder le buzze, les invalidés et le temps restant dès maintenant (rien ne les lit, mutants survivants que la CI refuse) ; un pilote qui programme son chrono (`games/` dépendrait du `Scheduler`, #132) ; `timer_end` avant l'écriture (CA-10 à la lettre : une écriture en échec aurait déjà tout annoncé) ; un `INVALID_MESSAGE` pour un message d'un autre type (#150).

**Conséquences.**
- `DEBTS.md` : trois dettes soldées (une SPEED annoncée comme un MCQ ; la mémoire de la question jamais vidée ; la clôture par le chrono hors `try/catch`) ; « CA-8 inatteignable » réécrite (codé, inatteignable) ; quatre dettes nouvelles (une SPEED buzzée sans sortie avant la tranche 13 ; les joueurs sans réponse non enregistrés en mémoire ; le buzze, les invalidés et le temps restant non gardés ; `timer_end` après l'écriture) ; deux entrées étendues (chrono non rattaché, journal d'état, destinataires sans test dédié).
- Aucun CDC modifié : le périmètre de la session est le code ; les encadrés d'US-012 pour les points 3 à 7 restent à écrire (`docs(specs)`).
- Condition de réouverture : la tranche 13 (invalidation, reprise du chrono, résultats, CA-19, enregistrement en mémoire) ; un client qui lit `question_open`, `buzz_locked` ou les événements de journal ; une écriture de clôture qui échoue en jeu réel.
- À challenger : (a) `timer_end` après l'écriture, contre la lettre de CA-10 ; (b) CA-10 et CA-14 : l'enregistrement en mémoire n'est pas codé, faute de lecteur : faut-il le retirer du CDC, ou le coder avec la tranche 13 ? ; (c) une SPEED buzzée est une impasse tant que la tranche 13 n'est pas livrée (ne pas jouer de SPEED avant) ; (d) CA-8 codé alors que #131 l'avait écarté comme inatteignable ; (e) `buzz_locked` part aussi aux buzzers sans participant ; (f) le chrono annulé au buzz n'est observable que par le test de la route : sur le hub réel la garde du pilote rend l'expiration tardive inoffensive ; (g) le libellé de `NO_MORE_QUESTIONS` ; (h) le refus de `trigger_correction` repose sur la mémoire du pilote, non sur le type lu à chaque message (#147, #150).

---

## #152 — feat(games): validate or invalidate a SPEED answer and resume the clock — `remaining_seconds` de `buzz_unlocked` arrondi au supérieur

*Tranche 13 du jalon : US-012 CA-24, § Format. #1 à #151 ne sont pas modifiées.*

**Contexte.** CA-24 écrit `{ "type": "buzz_unlocked", "remaining_seconds": N }`. Le chrono du hub compte en millisecondes (10 900 ms restants à la reprise) et aucun CA, aucune décision ne dit comment passer aux secondes (dette « Surplus du relevé SPEED »). Le buzzer et Angular affichent cette valeur : un client qui ne peut pas la recalculer depuis `started_at` (le chrono a été suspendu) la lit telle quelle.

**Décision.** Sur choix d'Olivier (2026-11-30), recommandation de l'agent. `remaining_seconds` est le temps restant arrondi **au supérieur** à la seconde : 10 900 ms donnent 11, 10 000 ms donnent 10, 1 ms donne 1. `timer_tick` (CA-9, hors jalon) n'est pas décidé par cette entrée.

- **Écartées** : l'arrondi à l'inférieur (10 900 ms donnent 10 : le client afficherait 0 pendant la dernière seconde restante) ; l'arrondi au plus proche (le client pourrait afficher 0 alors qu'il reste 499 ms) ; une valeur fractionnaire (le format `N` du CDC et l'exemple `8` sont entiers).

**Conséquences.** `ws-route.ts` écrit `Math.ceil(remaining_ms / 1000)` ; le chrono relancé garde les millisecondes exactes. CDC : CA-24 reformulé.
- Condition de réouverture : un client qui affiche une seconde de trop ; `timer_tick` (CA-9) à écrire avec la même règle ou une autre.
- À challenger : (a) un client qui décompte depuis la valeur reçue affiche jusqu'à une seconde de plus que le temps réel ; (b) `timer_tick` pourrait arrondir autrement, sans décision.

---

## #153 — feat(games): validate or invalidate a SPEED answer and resume the clock — `buzzers[]` du résumé dans l'ordre des buzzes

*Tranche 13 du jalon : US-012 CA-32, § Format (note sur `buzzers`). #1 à #152 ne sont pas modifiées.*

**Contexte.** CA-32 et l'exemple de `question_result_summary` listent « tous les joueurs ayant buzzé » sans dire dans quel ordre. L'exemple (Alice invalidée, puis Charlie gagnant) est compatible avec l'ordre des participants comme avec celui des buzzes ; le `results` du MCQ est rangé par `participant_order` (US-011 CA-26).

**Décision.** Sur choix d'Olivier (2026-11-30), recommandation de l'agent. `buzzers` est rangé dans l'**ordre des buzzes** (chronologique) : les joueurs invalidés dans l'ordre où ils ont été invalidés, puis le gagnant, qui est toujours le dernier à avoir buzzé. Le `ranking` reste rangé par place (#136).

- **Écartées** : l'ordre de `participant_order` (cohérent avec le MCQ, mais le maître perd l'ordre dans lequel les joueurs ont buzzé).

**Conséquences.** `speedResultOf` (`speed-result.ts`) construit `buzzers` depuis les buzzes gardés en mémoire. CDC : note sous l'exemple et CA-32.
- Condition de réouverture : un client qui veut l'ordre des participants.
- À challenger : (a) deux listes d'ordre différent dans le même message (`buzzers` chronologique, `ranking` par place) ; (b) un joueur ne buzze qu'une fois par question (CA-19), donc l'ordre est sans ambiguïté.

---

## #154 — feat(games): validate or invalidate a SPEED answer and resume the clock — CA-29 comme le MCQ : écriture atomique, pas de retry

*Tranche 13 du jalon : US-012 CA-29, CA-30. #1 à #153 ne sont pas modifiées.*

**Contexte.** CA-29 dit « comportement identique à l'US-011 (CA-35) » : jusqu'à 3 tentatives avec délai exponentiel. Or le MCQ n'a pas de retry : US-011 CA-35 et CA-36 sont repoussés (JALON, `DEBTS.md`, US-011 encadrés) ; une erreur SQLite pendant la correction annule l'écriture et ferme la socket de l'admin en `1011` (#140). Le brief de la tranche 13 supposait un retry à réutiliser.

**Décision.** Sur choix d'Olivier (2026-11-30), recommandation de l'agent. La sauvegarde SPEED fait comme celle du MCQ : une seule écriture atomique (`closeQuestion`, la ligne du gagnant et `QUESTION_CLOSED` ensemble, ou rien), une erreur SQLite ferme la socket de l'admin en `1011`, l'état de la partie ne change pas et le message peut être rejoué. Aucun retry, aucun `IN_ERROR`, aucun `INTERNAL_ERROR` envoyé : CA-29 et CA-30 restent repoussés avec US-011 CA-35 et CA-36.

- **Écartées** : un retry x3 pour la SPEED seule (deux comportements de sauvegarde dans le même hub, et le retry du MCQ n'existe pas à réutiliser).

**Conséquences.** CDC : CA-29 et CA-30 précisés. `DEBTS.md` : l'entrée jalon « US-012 : `timer_tick` (CA-9), retry et `IN_ERROR` (CA-29, 30) » précise que la SPEED suit le MCQ.
- Condition de réouverture : celle d'US-011 CA-35 et CA-36 (une sauvegarde qui échoue en jeu réel).
- À challenger : (a) une erreur SQLite en pleine SPEED ferme la socket du maître ; (b) le retry, quand il viendra, devra couvrir le MCQ et la SPEED d'un coup.

---

## #155 — feat(games): validate or invalidate a SPEED answer and resume the clock

*Tranche 13 du jalon : US-012 CA-10 (ordre et résultats), CA-12, CA-13, CA-14, CA-19 et CA-20 à CA-28, CA-31, CA-32 ; CA-9, CA-29 et CA-30 hors cible. Applique #119, #131, #137, #143 à #151 ; #1 à #154 ne sont pas modifiées.*

**Contexte.** `validate_answer` et `invalidate_answer` étaient acceptés sans effet : une SPEED buzzée était une impasse (#151). Le CDC tranche ce qui s'observe (#143 à #150, #152 à #154). Il laissait trois points au code : à qui sert la mémoire du buzze et des joueurs sans réponse (CA-10, CA-14), l'ordre de `timer_end` et de l'écriture à l'expiration (CA-10 contre #150, point 6), la raison de journal d'un buzz d'invalidé (CA-19).

**Décision.** Constats de l'agent CODE, sauf #152 à #154 (Olivier, 2026-11-30).
1. **La mémoire de la question SPEED est une classe, `SpeedQuestion`.** Elle garde le temps que le chrono a couru avant sa dernière reprise, la date de cette reprise, le buzz qui tient la question et les buzzeurs invalidés dans l'ordre. Le temps d'un buzz est ce temps couru, suspensions exclues (#145) ; le temps restant est `time_limit * 1000` moins lui. Chaque ouverture crée une mémoire neuve : les invalidés d'une question ne passent pas à la suivante.
2. **Joueur disponible (#144) : `requiredParticipants` du MCQ, moins les invalidés.** Sans joueur disponible, ou avec un temps restant nul ou négatif, `invalidate_answer` clôt la question (CA-25) sans la rouvrir. Un temps restant d'une milliseconde rouvre.
3. **Une écriture par pas.** La validation écrit la seule ligne du gagnant (`SPEED_WIN`, temps de chrono, points de la question relue, #140) avec `QUESTION_CLOSED`, par `closeQuestion` ; une clôture sans gagnant (dernier joueur invalidé, temps nul, expiration) passe par le même `closeQuestion` avec zéro ligne (CA-28) : l'expiration n'écrit plus par `transition`. La reprise écrit `QUESTION_OPEN` par `transition`. La mémoire n'est modifiée qu'après l'écriture : une erreur laisse le message rejouable (#154).
4. **Envois.** `buzz_invalidated` part au buzzeur invalidé s'il est connecté, y compris le dernier (#150, point 2), avant les résultats. `buzz_unlocked` part, quand la question est rouverte seulement, à tous les buzzers connectés non invalidés (assignés ou non, #131) et à l'admin dont le message est traité ; le chrono est relancé avec les millisecondes restantes. Résultats : `question_result` à chaque buzzer connecté d'un participant (`correct_answer` = texte stocké, sans `player_answer`, #150 point 3), `question_result_summary` à l'admin (gagnant sans `status`, `buzzers` avec `status` `winner` ou `invalidated`, comme l'exemple ; `time_ms` d'un invalidé = `time_limit * 1000` de la question relue, #149 ; classement de #119 et #136). À l'expiration : écriture, puis `timer_end`, puis les résultats ; chaque destinataire reçoit donc `timer_end` avant ses résultats.
5. **CA-19.** Le buzz d'un joueur invalidé est ignoré avec la raison `ALREADY_INVALIDATED` (identifiant, comme #138), après les contrôles d'état et de participant ; il porte l'ordre du participant.
6. **Le journal des scores sauvegardés n'est écrit qu'à la validation** (une ligne) : une clôture sans ligne n'écrit pas « scores sauvegardés ».
7. **Le CDC s'aligne sur le code.** CA-10 : le hub écrit `QUESTION_CLOSED`, puis envoie `timer_end` (#151, à challenger (a)) ; l'enregistrement en mémoire des joueurs sans réponse (`answer: null`, `time_ms: time_limit * 1000`) est retiré, rien ne le lit : le résultat est calculé depuis les scores (CA-28, CA-31, CA-32). CA-14 : le « timestamp serveur » du buzze est retiré pour la même raison, le temps de chrono est gardé.
8. **Hub redémarré en `QUESTION_BUZZED`** : la mémoire est vide, `validate_answer` et `invalidate_answer` reçoivent `INVALID_STATE` (#150, point 7) ; de même quand la base dit `QUESTION_BUZZED` et que la mémoire ne connaît aucun buzz qui tienne la question.

- **Écartées** : coder l'enregistrement en mémoire des joueurs sans réponse (mutants survivants, aucun lecteur) ; garder l'ensemble des invalidés par `sub` seul sans l'ordre ni le nom (le résumé les lit) ; un second chemin d'écriture pour la clôture sur expiration (`transition`) ; le temps mural du buzz (#145).

**Conséquences.**
- `DEBTS.md` : sept dettes soldées (une SPEED buzzée sans sortie ; joueurs sans réponse non enregistrés en mémoire, retiré du CDC ; buzze, invalidés et temps restant non gardés ; `timer_end` après l'écriture, CDC aligné ; aucun résultat après l'expiration ; `correct_answer` d'un résultat SPEED ; suspension du chrono non prouvée sur le hub réel, prouvée par `index.test.ts`) ; deux nouvelles (temps limite lu deux fois ; clôture sans gagnant sans journal) ; « Surplus du relevé SPEED », « mémoire SPEED », « `GAME_BUZZ_IGNORED` », « hub redémarré », « retry et `IN_ERROR` », « buzzer qui manque le résultat » et « journal des transitions » réécrites ou étendues.
- Condition de réouverture : un client qui lit `buzz_unlocked`, le résumé ou `ALREADY_INVALIDATED` ; une sauvegarde qui échoue en jeu réel (#154) ; la tranche 15 (parcours complet sur le hub assemblé).
- À challenger : (a) CA-10 : `timer_end` part après l'écriture (déjà #151) ; (b) le temps limite du chrono est celui de l'ouverture, celui des invalidés affichés celui de la question relue : un `PUT` pendant la partie les sépare ; (c) `buzz_unlocked` part aussi aux buzzers sans participant ; (d) le « scores sauvegardés » du journal ne part pas à une clôture sans gagnant ; (e) une clôture par invalidation lit l'horloge deux fois (la date du message, puis celle de l'écriture).

---

## #156 — test(games): play a whole game on the assembled hub — la partie jouée se termine par sa dixième question, pas par un `PUT`

*Tranche 15 du jalon : dérogation à #121 (point sur la fin anticipée). US-008 CA-1, US-010 CA-59 et CA-68, US-011 CA-31, US-012 CA-33. #1 à #155 ne sont pas modifiées.*

**Contexte.** #121 prévoyait que le smoke crée dix questions, en joue deux, puis termine la partie par `PUT` `OPEN → COMPLETED` (US-010 CA-25). Or `PUT` et `PATCH` des parties sont repoussés après le jalon (CA-22 à 46, `DEBTS.md`, section `jalon`) : la route n'existe pas. La tranche 11 émet `game_completed` après la dixième question.

**Décision.** Sur choix d'Olivier (2026-11-30). Le parcours de la tranche 15 joue la partie **jusqu'à sa dixième question** : `trigger_next_question` après la dernière correction passe la partie en `COMPLETED` et diffuse `game_completed` (US-011 CA-31, US-012 CA-33, #120). Aucun `PUT`. Aucun CA ne change ; #121 garde le reste (minimum de 10 questions, quiz mêlant MCQ et SPEED).

- **Écartées** : implémenter `PUT` pour la seule fin anticipée (tranche de production, hors d'un `test`, et CA-22 à 46 entiers) ; un parcours de deux questions (le quiz en exige dix, #121).

**Conséquences.** Le test de `src/index.test.ts` (« a whole game on the assembled hub ») joue quatre MCQ et six SPEED sur le processus réel, en une trentaine de secondes : chaque MCQ attend son `timer_end` parce que deux participants, Bob et Dana, ont un buzzer et ne répondent jamais. Ce choix est le seul moyen d'un ex æquo sans horloge simulée : le temps d'une réponse MCQ ou d'une victoire SPEED est celui de l'horloge (#119), seul le temps d'une absence est fixe (`time_limit * 1000`, #135). Ils partagent donc le rang 3, rangés par `participant_order` (#136).
- Non prouvé par ce parcours : le saut de rang (1, 1, 3), parce qu'un joueur absent à toutes les questions MCQ est le dernier possible, donc aucun rang ne le suit (prouvé par `ranking.test.ts`) ; `all_answered`, qu'aucune question ne produit tant que des joueurs requis se taisent (prouvé par le test du `trigger_correction` de ce fichier, US-011 CA-17).
- Condition de réouverture : `PUT` des parties livré (fin anticipée à rejouer) ; une horloge injectable dans le hub assemblé (ex æquo sans attente).
- À challenger : (a) une trentaine de secondes dans `index.test.ts`, déjà long ; (b) le saut de rang n'est prouvé qu'en unité ; (c) le smoke doit jouer la partie par WebSocket : en REST seul il ne peut pas la finir.

---

## #157 — feat(games): delete a game

*Jalon « première partie jouable », juste après la tranche 15 (#156) : US-010 CA-47 à 51 (rangés « dans le code » par `JALON-premiere-partie-jouable.md`), `DELETE /api/v1/games/:id`, et le chrono d'une question rattaché à sa partie (dette #132, #140). #1 à #156 ne sont pas modifiées.*

**Contexte.** `DELETE` était repoussé après le jalon (`DEBTS.md`, section `jalon`). Angular s'en sert pour annuler un lobby et abandonner une partie en cours. La suppression rendait atteignable le défaut de la dette « le chrono d'une question n'est pas rattaché à la partie » : une partie abandonnée en pleine question, une nouvelle partie démarrée, sa première question ouverte avant le terme de l'ancien chrono, et l'ancien `timer_end` expirait la question de la nouvelle partie (`expireQuestion()` ne regardait que la mémoire du pilote) ; de même, une clôture SPEED en retard fermait la SPEED de la nouvelle partie. Le CDC (US-010, § « Nettoyage des ressources en mémoire ») prévoit un callback `onGameDeleted()` qui arrête les timers avant la suppression SQL. Aucun trou de CDC observable en partie jouée, hors les points ci-dessous, n'a été rencontré.

**Décision.** Constats de l'agent CODE, sauf le point 6 (Olivier, 2026-11-30, périmètre validé).
1. **Route, service, dépôt.** `DELETE /api/v1/games/:id` → `GameService.deleteGame(id)` → `GameRepository.delete(id): boolean` (un `DELETE … WHERE GAM_ID = ?`, `true` quand une ligne est partie). Le service juge la forme de l'id (`400 INVALID_UUID`), fait oublier la partie au pilote, supprime, et lève `NotFoundError` (`404 NOT_FOUND`) quand rien n'est parti. Tout statut est supprimable (CA-47). `204` sans corps.
2. **Cascade (CA-48).** `T_GAME_PARTICIPANT_GPA` et `T_GAME_ANSWER_GAA` déclarent `ON DELETE CASCADE` ; `better-sqlite3` active les clés étrangères par défaut et le code n'écrit aucun `PRAGMA foreign_keys` : la cascade est prouvée par le test du dépôt (participants et réponses disparaissent), qui rougirait si le défaut changeait.
3. **Corps ignoré (CA-51).** La route vit dans son plugin, avec un parseur qui jette le corps pour `application/json` et pour tout autre type (`*`), la fonction `dropBody` étant celle de `/start`. Un hook qui jette l'en-tête `Content-Type`, comme celui de `themes/`, couvrait aussi un type vide ; sa copie a fait échouer `duplication:production` (1 clone, 11 lignes) et a été retirée. L'écart qui en résulte (Fastify répond `415` à un `Content-Type` présent mais vide) n'est pas une règle du CDC : CA-51 et #82 (point 3) restent la seule règle, le `DELETE` ignore tout `Content-Type` ; l'écart est consigné en dette seule (`DEBTS.md`), comme pour `questions/`.
4. **Oubli de la mémoire.** Le port `GameMemory.forgetGame(gameId)` (`games/`) est implémenté par `DefaultGamePilot` ; le service l'appelle **avant** la suppression SQL, parce que le pilote lit la partie active en base : si c'est la partie supprimée, la mémoire du MCQ et celle de la SPEED sont oubliées, sinon rien (supprimer une partie terminée pendant qu'une autre se joue ne touche pas la question ouverte). `index.ts` crée un seul pilote, donné à la route WebSocket et au service.
5. **Chrono rattaché à sa question.** Le pilote rend, avec `question_choices`, `question_open` et la reprise après invalidation, la question pour laquelle un chrono est lancé (`OpenQuestion { game_id, question_index }`, champ `open`). La route WebSocket le rend au pilote au terme du chrono : `expireQuestion(open)` rend `false` et `closeExpiredSpeedQuestion(open)` rend `invalid_state` quand la partie active n'est pas celle de `open`, ou n'est pas à cette question, ou n'est pas `QUESTION_OPEN` ; la route n'envoie alors rien (ni `timer_end`, ni résultat). Le chrono d'une partie supprimée n'est pas arrêté : il court jusqu'à son terme sans effet. Cela couvre aussi toute sortie de `QUESTION_OPEN` autre que la correction : un chrono ne vise que sa question.
6. **Aucun message de suppression (Olivier).** Les buzzers et l'admin ne sont pas prévenus qu'une partie est supprimée : aucun nouveau message. Écrit tel quel au CDC (US-010, « Suppression — constats reportés »).
7. **`Allow`.** `/api/v1/games/:id` répond `GET, DELETE` (le catalogue des routes le déduit des routes enregistrées, #33) ; `PUT` et `PATCH` n'étant pas livrés, ils n'y figurent pas, et `HEAD` et `OPTIONS` n'y figurent jamais (#32). `DELETE /api/v1/games/` (barre finale) est jugé comme un id vide : `400 INVALID_UUID`, plus `405`.

- **Écartées** : le callback `onGameDeleted()` du CDC vers la route WebSocket (un couplage service → WebSocket, un port de plus, et l'arrêt du chrono ne dit pas à lui seul que le chrono d'une autre question ne peut pas agir) ; une identité (partie et question) rangée dans la mémoire du pilote (la base dit déjà quelle partie est active et à quelle question, une seule vérité) ; vider la mémoire quelle que soit la partie supprimée (effacerait la question en cours quand on supprime une vieille partie terminée) ; un message `game_deleted` (refusé, point 6) ; arrêter les chronos à la suppression (hors périmètre, `DEBTS.md`).

**Conséquences.**
- `DEBTS.md` : la dette du chrono est réécrite à ce qui reste (arrêt et redémarrage du hub, chrono d'une partie supprimée qui court jusqu'à son terme, CA-37) ; « mémoire des réponses perdue au redémarrage » et « SPEED sans sortie » sont mises à jour (le `DELETE` est la sortie) ; « `getById` en deux requêtes » dit pourquoi aucune suppression ne peut s'intercaler dans ce processus ; la dette « Livré à ce jour est périmé » est soldée ; trois dettes nouvelles (`Content-Type` vide, aucun message de suppression, hub assemblé du test d'abandon).
- Le CDC d'US-010 livre CA-47 à 51, la règle du chrono et le silence ; le jalon (`JALON-premiere-partie-jouable.md`) passe CA-47 à 51 dans le code.
- Condition de réouverture : Angular ou le firmware qui doit être prévenu d'une suppression ; un arrêt du hub qui doit être immédiat (chrono annulé) ; US-019 ; une factorisation des routes sans corps.
- À challenger : (a) aucun message aux buzzers ni à l'admin (point 6) ; (b) l'oubli de la mémoire (point 4) n'est observable qu'à l'unité : au hub, la mémoire d'une partie supprimée est de toute façon remplacée à l'ouverture de la question suivante, et c'est la comparaison du chrono à la base (point 5) qui empêche le brouillage ; (c) l'oubli passe avant la suppression : une erreur SQLite à la suppression laisserait la partie sans mémoire, comme après un redémarrage ; (d) les chronos des parties supprimées ne sont pas annulés ; (e) le port `GameMemory` : un second consommateur du pilote pour le service ; (f) le code répond `415` à un `Content-Type` présent mais vide sur le `DELETE`, ce que le CDC (CA-51, #82 point 3) ne prévoit pas : écart consigné en dette seule, sans test qui le fige, et non une règle ; (g) `DELETE /api/v1/games/` en `400` et non plus `405` ; (h) pas de test de la limite de débit propre au `DELETE` (le compteur est posé par `QuizServer`, aucun mutant ne la distingue) ; (i) le test du hub assemblé simule le `Scheduler`, donc il ne dit rien d'un chrono réel (la réussite du hub réel est prouvée par `index.test.ts` pour la seule suppression).

---

## #158 — fix(websocket): list the connected buzzers as usernames

*Jalon Angular, cible H1 (décision #131 d'Angular : le CDC fait foi). #1 à #157 ne sont pas modifiées.*

**Contexte.** `answerGameStateRequest` (`ws-route.ts`) répondait `connected_buzzers: [{ username }]`. US-010 CA-61 et US-019 CA-14 (exemples JSON compris) décrivent une liste de chaînes, les usernames des buzzers connectés issus du registre WebSocket. Angular, qui suit le CDC, ne pouvait pas lire le format du hub. Le CDC est net sur ce point : aucun trou rencontré.

**Décision.** `connected_buzzers` est la liste des usernames seuls (`["quiz_buzzer_01", ...]`), le CDC faisant foi, dans l'ordre du registre (inchangé : un buzzer qui se reconnecte garde sa place, #128). Quatre tests de `ws-route.test.ts` qui figeaient les objets sont réécrits ; le cinquième (liste vide) n'est pas touché, une liste vide ayant le même format.

- **Écartées** : garder les objets et corriger le CDC (le CDC fait foi, Angular et US-019 l'attendent) ; ajouter `game_id`, `status`, `question_index`, `quiz_id`, les scores ou l'émission de CA-61 (hors périmètre, restent en dette) ; modifier US-009 CA-29 et l'état des lieux (ils disent seulement « inclut `connected_buzzers` », sans contradiction).

**Conséquences.**
- `DEBTS.md` : la dette « trois formats » est réduite à ce qui reste (champs de CA-14, émission de CA-61).
- Condition de réouverture : US-019, ou l'émission de CA-61 au démarrage.
- À challenger : l'ordre exposé est celui du registre, donc de la première connexion, ce que le CDC ne précise pas pour `connected_buzzers`.

---

## #159 — feat(games): list the games

*Jalon Angular : écran des parties, US-010 CA-15 à 18c (liste paginée), CA-53 à 56 pour cette méthode. #1 à #158 ne sont pas modifiées.*

**Contexte.** `GET /api/v1/games` répondait `405`, `Allow: POST` (#127) : la liste était repoussée (`JALON-premiere-partie-jouable.md`). Le CDC la décrit entièrement (CA-15 à 18c) ; le dépôt des parties n'avait ni liste ni comptage.

**Décision.** Accord d'Olivier sur les points 1 à 4 ; points 5 à 7 : choix de Claude, à challenger.
1. **Contenu.** Chaque partie de `data` porte les six champs de CA-1 et CA-18, comme `GET /api/v1/games/:id` ; ni `buzzer_username` (CA-68 le réserve à `POST /start`) ni `GAM_CURRENT_QUESTION_INDEX`.
2. **Tri (CA-17).** `created_at` décroissant. **À égalité de `created_at`, le CDC est muet** : constat reporté d'office, le code départage par `id` décroissant, comme `sqlite-quiz-repository.ts`. Écrit tel quel au CDC (US-010, « Lecture de la liste — constats reportés »).
3. **Aucune partie.** `200`, `data: []`, `total: 0`, `total_pages: 0` (CA-16). Toutes les parties comptent, quel que soit le statut.
4. **`Allow`.** `/api/v1/games` répond `GET, POST` (le catalogue des routes le déduit des routes enregistrées, #33).
5. **Route, service, dépôt.** `GET /api/v1/games` passe par `sendPage` (`common/`, pagination des quiz et des questions : défaut `page=1`, `limit=20`, `limit` ≤ 100, `INVALID_PAGINATION`) vers `GameService.getAll(page, limit)`, qui est `paginate(gameRepository, page, limit)` ; `GameRepository` gagne `getAll(page, limit)` et `count()`. Le service n'ajoute aucune règle : l'enveloppe vient de `paginate`.
6. **Lecture d'une ligne partagée.** `getById` et `getAll` passent par une même méthode privée `toGame(row)` (la règle « participants triés par `order` » ne vit qu'à un endroit). Les participants se lisent une partie à la fois (dette `DEBTS.md`).
7. **Preuve sur le processus réel.** Un test de `index.test.ts` (liste vide, deux parties, ordre, page 2, `400`) et un second (`401`, `405` avec `Allow: GET, POST`). La première partie y est terminée par une écriture directe en base (`COMPLETED`), CA-7 n'autorisant qu'une partie active à la fois et la suppression retirant la partie de la liste ; aucun smoke test.

- **Écartées** : `buzzer_username` ou l'index de la question dans la liste (hors CDC) ; une requête groupée des participants (non mesurée plus rapide) ; un filtre par statut ou par quiz (hors périmètre, aucun CA) ; ne lister que les parties actives (CA-15 dit « toutes »).

**Conséquences.**
- `DEBTS.md` : « `GameRow` et `ParticipantRow` redéclarent le schéma » ne cite plus la liste comme condition de réouverture (la liste partage la lecture de `getById`) ; une dette nouvelle, les participants lus une partie à la fois.
- Le CDC d'US-010 livre CA-15 à 18c, l'ordre à égalité et `Allow: GET, POST` ; le jalon passe CA-15 à 18c dans le code.
- À challenger : (a) l'ordre `id` décroissant à égalité de `created_at`, que le CDC ne dit pas ; (b) la liste montre aussi les parties `COMPLETED` et `IN_ERROR` (CA-15 : « toutes ») ; (c) une requête de participants par partie de la page ; (d) le test du hub réel écrit un statut en base pour passer CA-7.

---

## #160 — feat(health): report the server health without a token

*Jalon : supervision (US-020, CA-1 à CA-8). #1 à #159 ne sont pas modifiées ; #38 et #96 sont précisées pour la santé.*

**Contexte.** Le hub servait `GET /health` : `{ status: "ok" }`, hors `/api/v1`, hors compteur, hors catalogue des routes. US-020 et `VISION.md` écrivent `/api/v1/health` avec `uptime_seconds`, `version` et `timestamp`, et un `405` pour toute autre méthode (`DEBTS.md`).

**Décision.** Points 1 à 3 : choix d'Olivier ; point 5 : choix d'Olivier, **qui dépasse CA-1 à CA-8** (un point de vigilance du CDC, sans CA) ; points 4, 6 et 7 : choix de Claude, à challenger.
1. **Déplacement.** La route est `GET /api/v1/health`, sans token, `200` : `status`, `uptime_seconds`, `version`, `timestamp`. `uptime_seconds` est `Math.round(process.uptime())` ; `timestamp` est l'instant de l'horloge injectée, en ISO 8601 UTC avec millisecondes.
2. **Compteur (#96) : constat reporté d'office.** La route reste enregistrée avant le plugin du compteur (`quiz-server.ts`) : `GET /api/v1/health` ne compte pas et n'est jamais refusée en `429`. Le `405` d'une méthode autre que `GET` passe par le gestionnaire de route inconnue du plugin `api`, donc **dans** le compteur : il compte, et le `429` passe avant lui. Le code ne change pas ; le CDC (US-020, `SECURITE-TRANSVERSALE.md`) l'écrit tel quel. Le paragraphe « Non décidé » de l'annexe ne garde que `/ws`.
3. **`/health` : constat reporté d'office.** L'ancienne URL n'existe plus : le `404` standard, compté dans le compteur (#35, #96), pour `GET` et `POST` (`HEAD` suit la même règle).
4. **Version.** Lue une fois à la composition (`index.ts`) depuis le `package.json` voisin de `src/`, trouvé depuis l'emplacement du module et non depuis le répertoire courant (le hub lancé d'un autre dossier répond la bonne version, prouvé sur le processus réel). Fichier absent, malformé, ou sans `version` de type chaîne : `"unknown"` et un `WARN` ; le CDC ne dit que « absent ou malformé », le reste est le choix de Claude.
5. **`500` standard (choix d'Olivier, hors CA-1 à 8).** Une erreur du handler répond le corps standard à trois champs (#34), sans détail technique, et est journalisée au niveau `error`. Avant, Fastify répondait son corps natif avec le message de l'erreur.
6. **Constats reportés d'office (CDC muet).** Chaîne de requête ignorée ; barre finale ou autre casse : `404` ; demi-seconde exacte d'uptime arrondie au supérieur. Écrits dans US-020 (« Constats reportés »).
7. **Preuve.** CA-1 à CA-8 sur le serveur assemblé (`routes/health-routes-server.test.ts`) ; le `500` sur le plugin seul (`routes/health-route.test.ts`) ; la version, le dossier de lancement, un `GET` à corps JSON invalide par une vraie socket sur le processus réel (`index.test.ts`) ; aucun smoke test.

- **Écartées** : garder `/health` en plus (deux URL à tenir, contre « déplace la route ») ; passer la santé dans le compteur (un monitoring serait refusé en `429` par la charge des autres routes) ; lire la version à chaque requête ou depuis le répertoire courant (contre US-020 et le hub lancé d'ailleurs) ; une vérification des dépendances (shallow check, YAGNI, US-020).

**Conséquences.**
- `QuizServerConfiguration` gagne `uptime` et `version` ; `Uptime` (`common/`), `ProcessUptime` et `readPackageVersion` (`infrastructure/`) ; aucun dossier de plus.
- `DEBTS.md` : les dettes « le test de CA-1 est couplé à `/health` » et « `GET /api/v1/health` absent » sont soldées ; « `405` » et « Rate limit » sont mises à jour (la santé est tranchée, `/ws` reste ouvert) ; deux dettes courtes sont ajoutées.
- À challenger : (a) la santé hors compteur et son `405` dedans, constat et non choix ; (b) le `500` livré au-delà de CA-1 à 8 sur demande d'Olivier ; (c) `"unknown"` aussi pour un JSON valide sans `version` chaîne ; (d) le texte du `WARN` et son logger `pino()` séparé ; (e) le chemin `src/../package.json`, lié à `tsx src/index.ts` ; (f) l'arrondi à mi-chemin et l'URL à barre finale, que le CDC ne dit pas.

---

## #161 — docs(specs): frame the second milestone on the hub — le sync d'une partie terminée

*Jalon « partie réelle fiable » (`JALON-partie-reelle-fiable.md`) : US-019 CA-10 et CA-15 ; US-011 CA-35 et CA-36, US-012 CA-29 et CA-30 restent repoussés (#154). #1 à #160 ne sont pas modifiées.*

**Contexte.** US-019 CA-15 et CA-20 disent « aucun sync pour `IN_ERROR`, `PENDING`, `COMPLETED` ». Angular perd le classement final au rechargement de `/pilot/results` (sa dette « Un rechargement de `/pilot/results` ramène au dashboard ») et ne reçoit jamais `IN_ERROR` (sa dette « Le chemin par lequel `status()` devient `IN_ERROR` n'est pas spécifié »). Le hub ne lit aucune partie terminée (`getActive()` les exclut, #117) et n'émet jamais `IN_ERROR` : une erreur SQLite ferme la socket de l'émetteur en `1011`.

**Décision.** Sur choix d'Olivier (2026-12-03), recommandation de l'agent.
1. À l'authentification de l'admin et sur `request_game_state`, quand **aucune partie active n'existe** et que la dernière partie est `COMPLETED` ou `IN_ERROR`, le hub envoie un `game_state_sync` complet de cette partie.
2. Pour `COMPLETED`, le sync porte `ranking` : même forme, même tri et mêmes ex æquo que celui de `game_completed` (#136), calculé sur les scores persistés.
3. `PENDING` reste sans sync : une partie `PENDING` est active (#117), donc aucune partie terminée n'est synchronisée. US-019 CA-20 est inchangé : les buzzers ne reçoivent rien pour `PENDING`, `COMPLETED` ni `IN_ERROR`.
4. Constat reporté d'office (C13) : « la dernière partie » est `ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC LIMIT 1`, comme la liste (#159).
5. **Aucun émetteur d'`IN_ERROR` dans le jalon.** Le sync sait lire ce statut, prouvé sur une base préparée. Retry x3 et `IN_ERROR` (US-011 CA-35 et CA-36, US-012 CA-29 et CA-30) restent repoussés ; les dettes d'Angular sur `IN_ERROR` restent ouvertes.

- **Écartées** : sync par `request_game_state` seulement, sans envoi à l'authentification (un message poussé de moins, mais CA-11 et CA-12 s'en écartent) ; rouvrir US-013 (`GET /games/:id/results`, 16 CA, hors thème) ; CA-14 sans `ranking` (Angular ne peut pas départager les ex æquo, le temps cumulé manque) ; poser `IN_ERROR` à la première erreur SQLite, ou livrer le retry x3 (une décision ou une tranche de plus, sans besoin constaté).

**Conséquences.**
- US-019 CA-10 est amendé et CA-15 réécrit ; aucun CA n'est supprimé ni renuméroté.
- Un admin qui rouvre Angular longtemps après la fin d'une partie reçoit ce sync tant qu'aucune nouvelle partie n'existe : Angular, qui navigue vers `/pilot/results` sur `COMPLETED` (US-ANG-010 CA-18), décide de ce qu'il en fait.
- Condition de réouverture : une sauvegarde qui échoue en jeu réel (`IN_ERROR`) ; un client qui ne veut plus du sync d'une vieille partie.
- À challenger : (a) pas de limite de durée sur le sync d'une partie terminée ; (b) `IN_ERROR` n'est atteint que par une écriture en base, donc aucun smoke ne le prouve ; (c) le tri de la dernière partie (C13), que le CDC ne dit pas.

---

## #162 — docs(specs): frame the second milestone on the hub — le contenu du sync

*US-019 CA-13, CA-14, format de `game_state_sync` ; US-010 CA-61 et CA-68 ; `DEBTS.md`. #161 est prolongée.*

**Contexte.** CA-13 donne `started_at` et `time_limit` pour recalculer le temps restant (`time_limit - (now - started_at)`). Pour une SPEED c'est faux : le chrono est suspendu pendant `QUESTION_BUZZED` et repris après une invalidation (#143), le hub le tient dans `SpeedQuestion` (`ranBeforeMs`, `runningSince`). `started_at` n'est pas persisté : il n'existe qu'en mémoire du pilote. L'association participant → buzzer n'est lisible que dans la réponse de `/start` (#118), et Angular s'en sert pour compter les joueurs assignés et connectés.

**Décision.** Sur choix d'Olivier (2026-12-03), recommandation de l'agent, sauf les points 4 et 5 (constats reportés d'office).
1. Le sync d'une SPEED en `QUESTION_OPEN` ou `QUESTION_BUZZED` porte, en plus de `started_at` et `time_limit` (gardés), `remaining_seconds`, calculé par le hub et arrondi au supérieur (#152). Une MCQ garde la formule de CA-13. US-ANG-010 CA-17 est à relire côté Angular.
2. Chaque participant du sync porte `buzzer_username` : le username du buzzer assigné, `null` pour un participant sans buzzer (CA-66). Un sync n'est pas une réponse de route REST : la restriction de CA-68 (« les autres routes de parties ne portent pas ce champ ») ne le vise pas ; elle est précisée.
3. **US-010 CA-61 reste repoussé** (émission d'un sync à `/start`) : Angular lit la réponse de `/start`, le firmware n'attend aucun message de démarrage.
4. Constat reporté d'office (C12) : un hub redémarré en `QUESTION_OPEN` ou `QUESTION_BUZZED` n'a plus `started_at` en mémoire : le sync omet `started_at`, `time_limit` et `remaining_seconds` (Angular les remet à `null`, sa décision #40). C'est la conséquence de la reprise après crash repoussée.
5. Constat reporté d'office (C14) : à l'authentification d'Angular, le sync poussé et la réponse à `request_game_state` qu'il envoie ensuite font deux syncs identiques ; inoffensif, gardé.

- **Écartées** : CA-13 tel quel (un temps faux après un buzz ou une invalidation) ; un `started_at` falsifié pour que la formule colle (un champ de date qui ment) ; CA-14 strict sans `buzzer_username` (après un rechargement, le total de joueurs attendus serait faux) ; émettre un sync à l'admin seul, ou à tous, à `/start` (aucun client ne l'attend).

**Conséquences.**
- Les entrées de `DEBTS.md` sur l'association participant–buzzer, `player_answered` non rejoué et `game_state_sync` réduit sont mises à jour.
- Condition de réouverture de CA-61 : un client qui doit être prévenu du démarrage sans l'avoir demandé.
- À challenger : (a) `remaining_seconds` en plus de CA-13 plutôt qu'à sa place ; (b) `buzzer_username` demande de résoudre un `sub` en username, une lecture de plus ; (c) l'omission des champs après un redémarrage ; (d) le sync ne porte ni titre ni propositions de la question (aucun rejeu, US-019 § « Pas de retransmission »).

---

## #163 — docs(specs): frame the second milestone on the hub — `game_resumed` et le refresh

*US-019 CA-17 à CA-20 ; US-021 CA-11. #161 et #162 sont prolongées.*

**Contexte.** CA-17 envoie `game_resumed` à tout buzzer qui s'authentifie pendant une partie active, mais CA-18 et CA-19 supposent un participant (« le score cumulé du buzzer concerné »). Un buzzer sans siège (connecté après `/start`, ou au-delà du nombre de participants, constat A1 du firmware) n'a pas de participant : ses `answer` et `buzz` sont ignorés en `UNKNOWN_PARTICIPANT`. Le firmware ignore les champs de `game_resumed` (US-FW-010 CA-5) et affiche « Partie en cours ». Par ailleurs, US-021 CA-11 répond à `auth_refresh` par un `auth_success` « identique » : réutiliser le chemin de l'authentification initiale renverrait `buzzer_connected` à l'admin et, avec US-019, un sync ou un `game_resumed` qui remplacerait l'écran d'un buzzer en pleine question.

**Décision.** Sur choix d'Olivier (2026-12-03), recommandation de l'agent.
1. `game_resumed` est envoyé aussi à un buzzer sans siège, avec `cumulative_score: 0` (CA-19) et le `status` réel de la partie.
2. Un buzzer ne reçoit rien pour une partie `PENDING`, `COMPLETED` ou `IN_ERROR` (CA-20 inchangé).
3. Après un `auth_refresh` réussi, le client reçoit **`auth_success` seul** : ni `game_state_sync`, ni `game_resumed`, ni `buzzer_connected` à l'admin, ni journal d'authentification. Le sync répond à une connexion, pas à un renouvellement de session (US-019 dit « se reconnecte »).

- **Écartées** : ne rien envoyer à un buzzer sans siège (il resterait sur « La partie va bientôt commencer », trompeur, firmware S2) ; `cumulative_score: null` (le CDC dit `0`, CA-19) ; rejouer le sync après un refresh (le buzzer perdrait sa question à l'écran).

**Conséquences.**
- Un buzzer qui s'authentifie entre `/start` et la première question reçoit `game_resumed` (partie `OPEN`, CA-17) : ce n'est pas une reconnexion, le CDC dit « partie active ».
- Condition de réouverture : un buzzer sans siège à qui l'écran « Partie en cours » induit une erreur ; un client qui veut un état après un refresh.
- À challenger : (a) le point 3 est un constat d'office (CDC en creux) ; (b) un score `0` pour un buzzer qui n'a pas de participant.

---

## #164 — docs(specs): frame the second milestone on the hub — le heartbeat

*US-015 CA-1 à CA-13, § journaux ; US-011 CA-17 (renvoi « US-015 repoussée »). #133, #134 et #144 sont croisées.*

**Contexte.** Un buzzer mort que le hub croit connecté reste un joueur requis (#133) et occupe un slot du plafond (#122). Aucun ping n'existe. Le `Scheduler` est à usage unique. À une fermeture `close(1000)` sur un pair mort, la bibliothèque `ws` attend le handshake de fermeture (délai de 30 s par défaut) avant d'émettre `close`, donc de retirer la connexion du registre. Le handler `close` fait un `return` anticipé pour une socket remplacée (`4004`). Un callback de timer est hors du `try/catch` de `handleMessage`. US-015 dit que `WEBSOCKET_DISCONNECTED` n'est pas journalisé après un heartbeat, alors que les compteurs de CA-10 n'existent que dans ce journal.

**Décision.** Sur choix d'Olivier (2026-12-03), recommandation de l'agent, sauf les points 3 à 5 (constats reportés d'office).
1. **Le CDC tel quel** : ping RFC 6455 toutes les 30 s après `auth_success`, fermeture après 3 pings sans pong, aucune variable d'environnement. Détection : environ 90 à 120 s après le dernier pong ; elle ne libère pas la question en cours (5 à 60 s), le maître passe par `timer_end` (#133), elle libère les suivantes.
2. **Fermeture** : `close(1000)` puis `terminate()` immédiat ; la connexion est retirée du registre et les compteurs recomptés aussitôt (CA-9, CA-10), `all_answered` réévalué (#134).
3. Le nettoyage des timers d'une connexion (heartbeat, jeton) précède le `return` anticipé du handler `close`, pour toute cause de fermeture, `4004` comprise (CA-3).
4. Un callback de timer qui lève est rapporté par `internalError` et la connexion concernée est fermée en `1011` (CA-12) ; il ne fait jamais tomber le processus.
5. Journaux : `WEBSOCKET_HEARTBEAT_TIMEOUT` (`WARN`), puis `WEBSOCKET_DISCONNECTED` (les compteurs de CA-10) ; la note d'US-015 est corrigée. Le répétiteur est une chaîne de `schedule` du `Scheduler` existant (le port n'est pas étendu).

- **Écartées** : 10 s x 3 (écart au CDC, plus de pongs à tenir pour l'ESP32) ; une variable d'environnement pour l'intervalle (règle de #39) ; `close(1000)` seul (retrait du registre retardé de 30 s environ) ; ne pas journaliser `WEBSOCKET_DISCONNECTED` (CA-10 ne serait observable nulle part).

**Conséquences.**
- Angular (`websocket.service.ts`) et le firmware (`ReconnectionPolicy`) reconnectent sur `1000` : aucun changement côté client. Un fantôme qui revient (même `sub`) remplace l'ancienne socket en `4004` et garde son siège et son rang (#128).
- Seul un buzzer réel prouve qu'un ESP32 répond aux pings (`DEBTS.md` du firmware) : smoke de la tranche.
- Condition de réouverture : une détection trop lente en jeu réel (intervalle plus court, variable d'environnement).
- À challenger : (a) `terminate()` après `close(1000)` : à vérifier sur `ws` à l'ouverture de la tranche ; (b) la détection ne sert pas la question en cours ; (c) les deux journaux ensemble, contre la note d'US-015.

---

## #165 — docs(specs): frame the second milestone on the hub — le jeton

*US-021 CA-1 à CA-21 ; `error-codes.md` ; `DEBTS.md`. #40, #41 et #42 sont croisées (`JWT_EXPIRATION` : 3600 par défaut, aucune borne haute).*

**Contexte.** Aucun timer de jeton n'existe : une session WebSocket ne s'arrête jamais. Avec `JWT_EXPIRATION <= 300`, chaque `auth_success` (initial ou après refresh) arme un délai de 0 pour `token_expiring_soon`, donc le client se rafraîchit en boucle. `setTimeout` borne son délai à 2^31-1 ms (environ 24,8 jours) : au-delà, il part aussitôt, et un hub lancé avec une `JWT_EXPIRATION` plus grande (contournement conseillé par `DEBTS.md`) fermerait chaque session en `4002` à l'authentification. Le hub ne lit jamais le `role` du jeton à l'authentification (il vient de la base).

**Décision.** Sur choix d'Olivier (2026-12-03), recommandation de l'agent, sauf les points 3 à 6 (constats reportés d'office).
1. Pour `JWT_EXPIRATION <= 300`, le CDC tel quel : `token_expiring_soon` part aussitôt (CA-1) ; noté au CDC « un refresh n'est utile que si `JWT_EXPIRATION > 300` ». Aucune nouvelle validation de la variable (#42 intacte).
2. Le hub **borne le délai** de chaque timer de jeton au plafond de `setTimeout` (2^31-1 ms) et **revérifie `exp`** à l'échéance : un jeton valide n'est jamais coupé.
3. `auth_refresh` d'un client non authentifié (CA-18) : le code ferme en `4001` (US-009 CA-11, première trame qui n'est pas `auth`) ; gardé, aucun client ne l'envoie.
4. `auth_refresh` est ouvert aux deux rôles (comme `request_game_state`). Les erreurs de CA-12, CA-14 et CA-15 sont un message `error` puis la fermeture ; `TOKEN_MISMATCH`, `TOKEN_EXPIRED` et `TOKEN_INVALID` entrent dans `error-codes.ts`.
5. Un `auth_refresh` mal formé (CA-16, CA-17) est ignoré comme tout message mal formé (`messageIgnored`, `WARN`).
6. Le contrôle du `role` du jeton (CA-13) est repoussé : le hub ne lit jamais ce claim et le rôle d'un `sub` ne change pas sans modifier la base.

- **Écartées** : refuser une `JWT_EXPIRATION` inférieure ou égale à 300 (contre #42) ; ne pas borner le délai (coupure immédiate des sessions) ; implémenter `INVALID_MESSAGE` pour le seul `auth_refresh` (aucun code de ce nom dans le hub, US-011 CA-43).

**Conséquences.**
- US-021 CA-13, CA-16 et CA-17 sont repoussés avec leur condition de réouverture (`DEBTS.md`). Le CDC est précisé aux CA-1, CA-11, CA-12 à CA-18.
- La tranche de coupure (`token_expired`, `4002`) vient après la tranche `auth_refresh` prouvée sur clients réels : sans refresh qui marche, elle introduirait une coupure à une heure qui n'existe pas aujourd'hui.
- Condition de réouverture : une route qui change le rôle d'un utilisateur (CA-13) ; un client qui envoie un `auth_refresh` mal formé ou `INVALID_MESSAGE` livré ailleurs (CA-16, CA-17).
- À challenger : (a) la boucle de refresh pour `JWT_EXPIRATION <= 300` est assumée, pas empêchée ; (b) `expires_in: 300` littéral dans `token_expiring_soon`, même si moins de 300 s restent ; (c) CA-12 à CA-15 sont livrés sans client qui les provoque.

---

## #166 — docs(specs): frame the second milestone on the hub — l'ordre des tranches et les repoussés

*`JALON-partie-reelle-fiable.md` ; `DEBTS.md`, section `jalon`. #161 à #165 sont prolongées.*

**Contexte.** Le thème « partie réelle fiable » (US-019 reprise et sync, US-021, US-015) a été choisi par Olivier le 2026-12-03 ; le hub, l'application Angular et le firmware ont terminé leur premier jalon.

**Décision.** Sur choix d'Olivier (2026-12-03), recommandation de l'agent.
1. **Ordre des tranches** : un `refactor(websocket)` d'abord (extraire la session d'une connexion de la route, comportement inchangé, aucune couche ni dossier nouveau, #103), puis la reprise (sync sur `request_game_state`, sync de l'admin à l'authentification, `game_resumed`, sync d'une partie terminée), puis le heartbeat, puis le jeton (`token_expiring_soon`, `auth_refresh`, `token_expired` et `4002`). Smoke seulement pour : le sync de l'admin réel (rechargement d'Angular en pleine partie), `game_resumed` sur un buzzer réel, le heartbeat (attente d'environ 2 minutes et pong d'un ESP32), `auth_refresh` sur clients réels.
2. **Repoussés** : US-019 CA-1 à 9 et 21 à 23 (reprise après crash), CA-24 et CA-25 (journaux, avec US-022) ; US-010 CA-61 ; US-021 CA-13, CA-16, CA-17 ; US-011 CA-35 et CA-36 et US-012 CA-29 et CA-30 (#154). **Couverture** (#54, aucune tranche) : US-015 CA-13, US-019 CA-26, US-021 CA-22. Chaque repoussé a sa condition de réouverture dans `DEBTS.md`.
3. Aucun CA n'est supprimé ni renuméroté.

- **Écartées** : ordre numérique (015, 019, 021 : le sync d'Angular est la douleur constatée, le jeton n'en est pas une aujourd'hui) ; commencer par la reprise après crash (décidé hors jalon) ; une tranche `IN_ERROR` (#161) ; un smoke pour chaque tranche (ce que les tests sur hub assemblé ou processus réel prouvent n'en demande pas).

**Conséquences.**
- Le jalon premier (`JALON-premiere-partie-jouable.md`) renvoie ses lignes US-015, US-019 et US-021 vers le nouveau jalon.
- À challenger : (a) la tranche de refactor est facultative, à confirmer à la porte 1 de sa session ; (b) la reprise après crash repoussée laisse une partie active bloquante après un crash (sortie : `DELETE`, #157).

---

## #167 — feat(websocket): answer a game state request with the state of the active game

*Tranche 3 de `JALON-partie-reelle-fiable.md` : US-019 CA-11 à CA-14, US-009 CA-29. #162 est mise en oeuvre ; #161 (partie terminée) et le sync à l'authentification restent aux tranches 6 et 4.*

**Contexte.** La réponse à `request_game_state` était réduite à `connected_buzzers`. Le jalon la veut complète : statut, question, scores, `buzzer_username` par participant, temps de la question ouverte (#162). L'état se lit dans la base (statut, index, participants, scores, `GPA_BUZZER_SUB`) et dans la mémoire du pilote (`started_at` et chrono, jamais persistés). Le username d'un buzzer assigné ne se lit que dans la table des utilisateurs : le registre ne connaît que les buzzers connectés.

**Décision.** Sur choix d'Olivier (2026-12-03), recommandation de l'agent, sauf les constats reportés d'office.
1. **Forme.** `GamePilot.gameState()` rend l'état de la partie en cours, ou `undefined` ; la route y ajoute `connected_buzzers`. La lecture vit dans le pilote, qui tient déjà les deux mémoires ; les tranches 4 et 6 l'appellent telle quelle.
2. **`PENDING`** : réponse réduite inchangée `{ type, connected_buzzers }` (le salon d'attente lit les buzzers ; CA-15 : pas de sync d'une partie `PENDING`). Sans partie en cours : même réponse réduite.
3. **`started_at` d'une SPEED** : la date d'origine (`question_open`), gardée dans `SpeedQuestion` ; `remaining_seconds` porte le temps juste (arrondi au supérieur, #152), chrono suspendu en `QUESTION_BUZZED`, repris après une invalidation. Une MCQ porte `started_at` (date du `trigger_choices`) et `time_limit`, sans `remaining_seconds`.
4. **`buzzer_username`** par un port étroit `BuzzerUsernames` (`sub` vers username) dans `games/`, adapté sur `UserRepository.retrieveById` et composé dans `index.ts` : un buzzer assigné et déconnecté garde son username ; `null` seulement pour un participant sans buzzer.
5. **SPEED en `QUESTION_BUZZED`** : rien de plus dans le format (dette `DEBTS.md`).
6. **Constats reportés d'office** : (C-a) sans partie en cours, réponse réduite (la partie terminée vient en tranche 6) ; (C-b) hub redémarré en `QUESTION_OPEN` ou `QUESTION_BUZZED` : `started_at`, `time_limit` et `remaining_seconds` omis (C12 de #162) ; (C-c) une question retirée du quiz pendant la partie lève `NotFoundError`, la socket se ferme en `1011` comme pour les autres chemins du pilote ; (C-d) `remaining_seconds` n'est pas borné à 0 ; (C-e) une clé sans valeur est omise, jamais `null` ; (C-f) le `time_limit` d'une MCQ est relu dans le quiz (même relecture que la dette sur la question relue) ; (C-g) pas de journal `GAME_STATE_SYNC_SENT` (CA-24 repoussé) ; (C-h) un `sub` assigné dont l'utilisateur n'existe plus (aucune route ne supprime un utilisateur) fait rejeter la lecture : `1011` ; (C-i, Q4) `request_game_state` est répondu de la même façon aux deux rôles (comportement conservé : aucun client buzzer connu ne l'envoie).

- **Écartées** : un `started_at` remis à la date de reprise après une invalidation (un champ de date qui ment, #162) ; un `LEFT JOIN` sur la table des utilisateurs dans `participantScores` (le module des parties lirait la table d'une autre fonctionnalité) ; le registre seul (un buzzer déconnecté aurait `null`, faux au regard de CA-14) ; une classe de lecture séparée du pilote (elle devrait exposer ses deux mémoires) ; un sync complet pour `PENDING` (contredit CA-15).

**Conséquences.**
- La lecture est asynchrone : `UserRepository.retrieveById` rend une promesse (la décision parlait de `getById`, qui n'existe pas). La route attend l'état dans le `try` du traitement d'un message : un rejet ferme la socket en `1011`. La base, la mémoire du pilote et l'horloge sont lues avant le premier `await` (celui des usernames), donc d'un seul bloc : un `buzz` ou une correction qui arrive pendant l'attente n'altère pas l'état rendu (un test du pilote le prouve).
- `src/test-support/assembled-hub.ts` partage le hub assemblé des tests de hub ; `knip.production.jsonc` écarte les `.ts` de `src/test-support` du projet de production (un cas de `knip-production.test.ts` le prouve).
- US-019 CA-11 à CA-14 sont livrés ; CA-10, CA-12 à l'authentification et CA-15 restent aux tranches 4 et 6.
- À challenger : (a) la lecture asynchrone dans le pilote alors que ses autres méthodes sont synchrones ; (b) `remaining_seconds` non borné ; (c) le sync d'une SPEED `QUESTION_BUZZED` sans le buzzer qui tient la question ; (d) l'exception de `knip.production.jsonc`.

---

## #168 — feat(websocket): send the game state to the admin when it authenticates

*Tranche 4 de `JALON-partie-reelle-fiable.md` : US-019 CA-10, CA-11, CA-12 et la part « à l'authentification » de CA-14. #162 et #167 sont mises en oeuvre ; #161 (partie terminée) reste à la tranche 6.*

**Contexte.** La tranche 3 (#167) a fait de `GamePilot.gameState()` la lecture de l'état de la partie en cours, rendue `undefined` sans partie en cours et pour une partie `PENDING` ; la réponse à `request_game_state` la complète par `connected_buzzers`. Un Angular rechargé en pleine partie n'avait donc l'état que s'il le demandait.

**Décision.** Sur accord d'Olivier (cadrage de la session).
1. **Déclencheur.** `ConnectionSession.authenticate`, pour le rôle `admin` seul, lit l'état par `config.gamePilot.gameState()` **avant** d'enregistrer la connexion ; de l'enregistrement à la fin de l'annonce rien n'est attendu (un seul bloc synchrone). `announce` envoie l'`auth_success`, puis l'état lu par un callback `sendGameState` que la route donne à la session (comme `announceAllAnswered`), puis `buzzer_connected` ; `all_answered` suit. Le sync part donc juste après l'`auth_success` (CA-11). Le chemin est celui de l'authentification initiale : un futur `auth_refresh` ne le partage pas, il répond à une connexion et non à un renouvellement (#163).
2. **Contenu.** Le même message que la réponse à `request_game_state` (un seul constructeur, `sendGameState`), `connected_buzzers` compris.
3. **Sans état, rien.** `gameState()` rend `undefined` (aucune partie en cours, ou `PENDING`) : aucun message, contrairement à la requête, qui répond toujours la forme réduite.
4. **Rejet.** La lecture est attendue dans le `try` du traitement du message, avant l'enregistrement et l'`auth_success` : un rejet laisse le registre intact, ferme la socket en `1011` et rapporte l'erreur interne (#167 C-h). Ce que l'admin reçoit avant la fermeture n'est pas fixé par le CDC : le choix le plus simple est de ne rien envoyer, pas même l'`auth_success` ; aucun test ne le fige (le test attend seulement la fermeture `1011` et le rapport). Conséquence : tant qu'un `sub` assigné à un participant n'a plus d'utilisateur (C-h de #167, aucune route ne supprime un utilisateur), aucun admin ne peut s'authentifier (avant, seule sa requête `request_game_state` échouait).
5. **Constats reportés d'office** : (C-a) l'ordre des messages de l'admin après le sync (`buzzer_connected` que l'admin reçoit de lui-même, comportement existant, puis `all_answered`) reste celui d'avant, non figé par un test ; (C-b) le double sync d'Angular (poussé, puis réponse à son `request_game_state`) est gardé (#162 point 5) ; (C-c) la lecture de l'état est une fenêtre asynchrone de plus dans l'authentification. Dans la passe 2, l'enregistrement la précédait : un buzzer qui se connectait pendant la lecture faisait recevoir à l'admin `buzzer_connected` avant son `auth_success`, et un second admin qui remplaçait le premier pendant la lecture recevait un `buzzer_connected` au nom du premier pendant que `authenticated` était rapporté pour une connexion fermée (sondes de la seconde revue ; le texte précédent de cette décision disait à tort « sans effet »). Correction : lire avant d'enregistrer, et ne rien enregistrer ni annoncer si la socket n'est plus ouverte une fois l'état lu. La lecture actuelle ne fait attendre que des microtâches, la fenêtre est étroite, mais l'invariant ne doit pas reposer sur ce détail caché derrière une interface `Promise`.

- **Écartées** : envoyer le sync après `buzzer_connected` et `all_answered`, sans attendre la lecture (premier essai : il contredisait « immédiatement après `auth_success` » de CA-11, et un amendement du CDC « ordre non fixé » avait été écrit pour le couvrir ; le smoke réel d'Olivier l'a constaté, 7 FAIL, et Olivier a décidé de corriger le code, pas le CDC) ; pousser aussi la forme réduite sans partie (Angular la lit déjà par sa requête, et CA-10 veut « aucun message ») ; pousser à tout client et laisser le buzzer l'ignorer (la tranche 5 lui envoie `game_resumed`, un autre message) ; une décision de rôle dans la route (la session connaît déjà le rôle du participant qu'elle enregistre) ; faire du push un événement du registre (une abstraction de plus pour un seul consommateur).

**Conséquences.**
- US-019 CA-10, CA-11, CA-12 et la part « à l'authentification » de CA-14 sont livrés ; CA-15 reste à la tranche 6, CA-16 à CA-20 à la tranche 5.
- `ConnectionSession` reçoit un cinquième paramètre de constructeur (`sendGameState`) ; la dette `DEBTS.md` « `game_state_sync` poussé à personne » est réécrite : il reste la partie terminée et CA-61.
- Le smoke de la tranche (rechargement d'Angular réel) dépend du code de la tranche Angular 4b pour constater le résultat côté client.
- À challenger : (a) l'historique de la branche : le premier essai plaçait le sync en dernier (sans `red:`), la passe 2 le place juste après l'`auth_success` en lisant l'état avant d'envoyer, la passe 3 lit l'état avant d'enregistrer ; (b) un callback de plus au constructeur de la session plutôt qu'un objet de dépendances ; (c) le rôle testé dans la session, pas dans la route ; (d) la requête répond la forme réduite sans partie, le push ne dit rien : deux comportements voisins ; (e) un rejet de la lecture ferme la socket avant l'`auth_success` : l'admin ne reçoit que la fermeture, et un `sub` orphelin bloque tout admin ; (f) l'état lu avant l'enregistrement peut être périmé si la lecture devient vraiment asynchrone (une base distante) : il est celui d'avant les événements qui arrivent pendant l'attente ; (g) deux admins qui s'authentifient pendant une lecture lente s'enregistrent dans l'ordre de fin de leur lecture, pas d'arrivée : le dernier enregistré gagne, ce qui peut être le premier arrivé (pas de test).

## #169 — feat(websocket): send the state of a finished game to the admin

*Tranche 6 de `JALON-partie-reelle-fiable.md` : US-019 CA-15 (réécrit par #161) et CA-10 amendé. #161 est mise en oeuvre ; #162, #167 et #168 sont prolongées.*

**Contexte.** Après les tranches 3 et 4, `GamePilot.gameState()` rend l'état de la partie en cours, `undefined` sans partie active et pour une partie `PENDING`. Une fois la partie terminée, Angular rechargé n'avait que la forme réduite et perdait le classement final.

**Décision.** Sur accord d'Olivier (cadrage de la session).
1. **Quand.** Seulement si `getActive()` est `undefined` (une partie `PENDING` est active, #117 : le repli ne s'applique pas) et que la dernière partie est `COMPLETED` ou `IN_ERROR`. La dernière partie est lue par `GamePilotRepository.getLast()` : `ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC LIMIT 1`, comme la liste (#161 point 4).
2. **À qui, et où.** À l'admin seul (CA-20, précisions du jalon). Le pilote gagne `adminGameState()` : l'état de la partie en cours (`gameState()`), ou, sans partie active, celui de la dernière partie terminée. `ConnectionSession.authenticate` l'appelle (pour l'admin, déjà seul concerné) dans l'unique `await` d'avant `register()` ; la route l'appelle pour un `request_game_state` dont le rôle de la session est `admin`, et garde `gameState()` pour tout autre rôle, ou un rôle encore inconnu. Le buzzer ne lit donc jamais la partie terminée.
3. **Contenu.** Les champs d'un sync de partie en cours (`stateOf`, partagé), sans `started_at`, `time_limit` ni `remaining_seconds`. `COMPLETED` porte `ranking`, calculé par `rankParticipants` et `standingOf` à partir de `participantScores` (même forme, même tri, mêmes ex æquo que `game_completed`, #136) ; `IN_ERROR` n'en porte pas. `question_index` est l'indice persisté de la partie (celui de sa dernière question, la partie terminée ne l'incrémente pas).
4. **`IN_ERROR`.** Aucun émetteur dans le jalon ; le sync le lit, prouvé par un test du hub assemblé qui pose le statut directement en base.
5. **Constats reportés d'office** : (C-a) `sub` sans utilisateur : le sync d'une partie terminée appelle `usernameOf` comme celui d'une partie en cours (#167 C-h) ; le rejet (`NotFoundError`) ferme la socket en `1011` avant l'`auth_success`, et aucun admin ne s'authentifie ; l'exposition, qui ne durait que le temps d'une partie en cours, dure maintenant jusqu'à la création d'une nouvelle partie, la dernière partie terminée restant lue. Aucune route ne supprime d'utilisateur, aucun client ne l'envoie : comportement inchangé, inscrit au CDC (`US-019`) et en `DEBTS.md` (entrée sur la fermeture en `1011`, avec sa condition de réouverture : une route qui supprime un utilisateur) ; (C-b) le sync d'une partie terminée n'est pas rejoué à un `auth_refresh` (US-021, hors périmètre) ; (C-c) deux lectures de dépôt (`getActive`, puis `getLast`) hors transaction : sans effet tant que la lecture est synchrone.

- **Écartées** : faire filtrer par la route un état dont le statut est terminé quand le rôle n'est pas `admin` (aucun changement de signature, mais la partie terminée est lue pour rien pour un buzzer, et CA-20 reposerait sur un filtre après lecture) ; passer le rôle à `gameState(role)` (un paramètre que le pilote interprète, alors que le choix de l'audience est celui de l'appelant) ; deux appels, `gameState()` puis la partie terminée, dans `authenticate` (une fenêtre asynchrone de plus, ce que #168 C-c veut éviter) ; une décision de rôle dans la session pour la requête (la requête est traitée par la route, qui connaît `session.role`) ; classer à nouveau les participants dans la route ou la session (la règle de #136 ne vit qu'à un endroit) ; un type `Game` complet pour la dernière partie (la date de création et les participants n'ont aucun consommateur ici).

**Conséquences.**
- US-019 CA-10 (amendé) et CA-15 sont livrés ; le jalon n'a plus que CA-16 à CA-20 (tranche 5) côté sync.
- `GamePilot` gagne `adminGameState()`, `GamePilotRepository` gagne `getLast()`, `GameState` gagne `ranking?`. Aucun paramètre n'est ajouté au constructeur de `ConnectionSession`.
- La dette `DEBTS.md` « `game_state_sync` : ni partie terminée, ni CA-61 » est réduite à CA-61 ; l'entrée sur la fermeture `1011` porte le constat C-a.
- Le sync d'une partie terminée survit à un redémarrage du hub : il ne lit que la base.
- Le smoke constate le classement final côté Angular après la tranche Angular 4b (code).
- À challenger : (a) la décision de rôle est dans la route pour la requête et dans la session (déjà réservée à l'admin) pour le push : deux endroits (dette `DEBTS.md`), alors que #168 avait écarté une décision de rôle dans la route ; (b) `getLast()` rendait un `ActiveGame` pour une partie qui peut être terminée : le type est renommé `PilotedGame` à la revue, `getActive()` le rend aussi ; (c) `adminGameState()` lit `getActive()` puis `gameState()` le relit ; (d) `question_index` d'une partie terminée est celui de sa dernière question, non « le nombre de questions » ; (e) une partie `PENDING` plus récente masque une partie terminée, par construction (#117) ; (f) un buzzer reçoit la forme réduite d'une partie terminée, comme sans partie ; (g) le rôle « inconnu » (message reçu pendant l'authentification) reçoit la forme réduite, par défaut.

## #170 — feat(websocket): tell a buzzer that the game is in progress when it authenticates

*Tranche 5 de `JALON-partie-reelle-fiable.md` : US-019 CA-16 à CA-20. #163 est mise en oeuvre ; #168 et #169 sont prolongées.*

**Contexte.** Un buzzer coupé puis reconnecté pendant une partie restait sur « La partie va bientôt commencer » : le hub ne lui disait rien (#163). Après les tranches 4 et 6, la session ne parle de la partie qu'à l'admin ; le `request_game_state` d'un buzzer garde la forme réduite.

**Décision.** Choix tranchés par le brief de la session ; le nommage (`resumptionOf`, `GameResumption`, `admit`) est tranché par l'agent, sans effet observable.
1. **Lecture propre au buzzer.** `GamePilot.resumptionOf(sub)` rend `{ question_index, cumulative_score, status }` ou `undefined`. Elle part de `getActive()` (qui ignore `COMPLETED` et `IN_ERROR`) et rend `undefined` sans partie et pour `PENDING` : CA-16 et CA-20 tiennent par construction, sans filtre après lecture. `cumulative_score` est le `score` du participant dont `buzzer_sub` est le `sub` du buzzer (`participantScores`, somme de `T_GAME_ANSWER_GAA`), `0` sans siège ou sans point (CA-19) ; chaque buzzer ne reçoit que le sien (CA-18). La lecture est synchrone et ne passe ni par `gameState()`, ni par `adminGameState()`, ni par `stateOf` : elle n'appelle pas `usernameOf`, le constat du `sub` orphelin (#169 C-a) ne l'atteint donc pas.
2. **Envoi.** `ConnectionSession.authenticate` lit la reprise pour tout rôle autre que `admin`, au même endroit que la lecture de l'état de l'admin (avant l'enregistrement), sans `await` de plus : le buzzer ne gagne aucune fenêtre asynchrone. `announce` envoie `{ type: "game_resumed", ... }` par la socket de la session juste après l'`auth_success`, avant le `buzzer_connected` de l'admin. Un buzzer refusé (`4005`) ou dont la socket s'est fermée pendant la résolution ne reçoit rien. Aucun paramètre n'est ajouté au constructeur de la session (#168, #169) ; la route n'est pas modifiée.
3. **Refresh.** Le chemin est celui de l'authentification initiale. Le non-rejeu après l'`auth_success` d'un `auth_refresh` (US-021 CA-11) n'est pas couvert : rien n'existe (tranche 9), c'est à elle de le tenir, comme la tranche 6 l'a fait pour le sync de l'admin.
4. **Extraction.** `authenticate` était à la complexité 8 : l'admission (socket fermée, plafond, enregistrement) est extraite en `admit` (`refactor:`, comportement inchangé, premier commit de la branche).
5. **Constats reportés d'office** : (C-a) une lecture qui lève (SQLite) ferme la socket en `1011` avant l'`auth_success`, registre intact, comme celle de l'admin (#168) ; la lecture précède l'admission : un buzzer destiné à un `4005` reçoit alors `1011` (contredit US-009 CA-27 dans ce cas), et un buzzer qui ne lisait rien avant peut être coupé ; un test fige ce `1011`, que le CDC ne décrit pas (`DEBTS.md`) ; (C-b) l'ordre `game_resumed` puis `buzzer_connected` de l'admin est dans le code (`announce`), mais deux sockets n'ont pas d'ordre qu'un client observe : seul l'ordre `auth_success`, `game_resumed` d'une même socket est prouvé ; (C-c) un buzzer qui se reconnecte avec le même `sub` reçoit un nouveau `game_resumed` (authentification initiale) ; (C-d) pas de journal `GAME_RESUMED_SENT` (CA-25 repoussé avec US-022) ; (C-e) pour une SPEED en `QUESTION_BUZZED`, `game_resumed` ne dit pas qui tient la question (comme le sync, `DEBTS.md`) ; (C-f) le buzzer qui s'authentifie entre `/start` et la première question reçoit `game_resumed` en `OPEN` (#163).

- **Écartées** : réutiliser `gameState()` et en extraire le score (la partie terminée serait lue pour un buzzer, CA-20 reposerait sur un filtre, `usernameOf` exposerait le buzzer au `sub` orphelin) ; un callback `sendGameResumed` de plus au constructeur de la session (#168 point b, #169) ; lire la reprise après l'enregistrement ou dans un `await` (une fenêtre de plus) ; faire décider le rôle par la route (la session le connaît) ; envoyer `game_state_sync` à un buzzer (CA-10 : seul l'admin).

**Conséquences.**
- US-019 CA-16 à CA-20 sont livrés ; CA-24 et CA-25 restent repoussés, avec les CA de la reprise après un crash.
- `GamePilot` gagne `resumptionOf(sub)` et le type `GameResumption`. `src/test-support/assembled-hub.ts` accepte `maxConnections` (défaut 10) pour prouver le `4005` sur le hub assemblé.
- Tests existants touchés : `src/index.test.ts` (hub réel) lisait sur un buzzer connecté en pleine partie des messages qui, depuis cette tranche, incluent `game_resumed`. Le `green:` d9ea2cc laisse donc la suite rouge (3 à 4 tests selon les rejeux : US-011 CA-17, CA-23, CA-28, CA-29 ; US-012 CA-1 à CA-5 et CA-14 à CA-18) jusqu'au `spec:` d45b517, qui répare l'assistant : il retire `game_resumed` de la boîte d'un buzzer qui se connecte pendant une partie (`connectBuzzerDuringGame`), comme celui de l'admin retire son sync. Aucune assertion n'a changé. Seul l'écart du nombre d'échecs entre deux rejeux dépend du paquet réseau où arrive la poussée.
- À challenger : (a) la décision de rôle de la session lit désormais deux choses selon le rôle (état de l'admin, reprise du buzzer) dans le même `authenticate` ; la dette « décision de rôle à deux endroits » dit sa réouverture à « un troisième rôle ou un troisième site qui lit l'état » : la reprise du buzzer n'est pas la lecture de l'état (`gameState`), le site reste la session, mais il porte maintenant deux branches de rôle (`DEBTS.md`, à trancher par Olivier, rien refactoré) ; (b) `resumptionOf` est synchrone alors que `gameState()` est asynchrone : deux lectures voisines de formes différentes ; (c) `game_resumed` et `game_state_sync` n'ont pas la même forme, voulu par le CDC ; (d) l'ordre avec `buzzer_connected` n'est pas prouvable de l'extérieur ; (e) la garde de socket fermée protège le buzzer sans test propre (dette existante, non aggravée : une lecture synchrone n'ouvre aucune fenêtre).

## #171 — feat(websocket): warn a client before its token expires

*Tranche 8 de `JALON-partie-reelle-fiable.md` : US-021 CA-1 à CA-4 et CA-19. #165 points 1 et 2 sont mis en oeuvre ; #164 (cycle de vie du heartbeat) est prolongée.*

**Contexte.** Aucun timer de jeton n'existait : une session WebSocket ne s'arrêtait jamais et aucun client ne savait que son jeton allait expirer (#165). Le `Scheduler` est à usage unique (`schedule(callback, delayMs)`) et le heartbeat en fait une chaîne ; `ConnectionSession` est à la garde de complexité 8.

**Décision.** Choix tranchés par le brief de la session ; le nommage (`startTokenExpiryWarning`, `TokenHolder`) est tranché par l'agent, sans effet observable.
1. **Calcul.** À l'`auth_success`, un rappel part à `exp - now - 300 s` (millisecondes, `exp` de `expirationExtractor`, `now` de `Clock`). Le délai est borné à 2^31-1 ms ; à l'échéance `exp` est relue : s'il reste plus de 300 s, le rappel est planifié de nouveau, un jeton valide n'est jamais averti trop tôt (#165 point 2). Quand il reste 300 s ou moins à l'authentification (`JWT_EXPIRATION <= 300` : le CDC tel quel, #165 point 1), le message part aussitôt, sans timer. `expires_in` vaut toujours `300`, même s'il reste moins. Le message est envoyé à la connexion seule (CA-3), jamais en diffusion.
2. **Forme.** Un fichier, `src/websocket/token-expiry-warning.ts` (dossier et couche existants) : `startTokenExpiryWarning(socket, scheduler, clock, reporter, holder)` rend un `CancelHandle` qui annule le dernier rappel planifié, sur le modèle de `heartbeat.ts`. `ConnectionSession` gagne un handle privé, le démarrage dans `announce` juste après celui du heartbeat, et l'annulation au tout début de `close()`, avant les retours anticipés (sujet inconnu, socket remplacée en `4004`), comme le heartbeat (#164 point 3) : CA-4 et CA-19, le cycle est indépendant du heartbeat, qui n'est ni lu ni modifié. Aucun `await` de plus dans l'ordre d'authentification.
3. **Gardes.** Aucun envoi sur une connexion dont `readyState` n'est pas `OPEN` (CA-4) ; le journal `WEBSOCKET_TOKEN_EXPIRING_SOON` (`INFO`, `username`, `role`, `expires_in`) n'est écrit que pour un envoi fait (`WsEventReporter.tokenExpiringSoon`). Le rappel est gardé : un envoi ou un journal qui lève est rapporté par `internalError(ip)` et la connexion **n'est pas fermée** : le code `1011` est déjà écrit deux fois (`DEBTS.md`, `websocket/`), un troisième site rouvrirait cette dette ; le heartbeat détecte un pair mort. La garde vaut aussi pour l'envoi immédiat de l'authentification.
4. **Constat reporté d'office.** Le CDC ne dit pas l'ordre du message d'avertissement par rapport à `game_state_sync` / `game_resumed` quand le délai est 0 ; comportement livré = envoyé juste après l'`auth_success` (avant `game_state_sync` et `game_resumed`), sans timer. Livré.

- **Écartées** : fermer en `1011` sur un rappel qui lève (troisième site, dette `websocket/`) ; un `setTimeout` direct (le `Scheduler` et la `Clock` sont les ports de l'environnement) ; une seconde méthode du `Scheduler` pour un rappel répété (le port n'est pas étendu, #164 point 5) ; armer le timer dans `register` ou `authenticate` (une `await` de plus ou un envoi avant que la connexion ne soit admise).

**Conséquences.**
- US-021 CA-1 à CA-4 et CA-19 sont livrés ; CA-5 à CA-9 (`token_expired`, `4002`), CA-10 à CA-12, CA-14 et CA-15 (`auth_refresh`) restent aux tranches 9 et 10 ; CA-13, CA-16 et CA-17 restent repoussés. Le lot restant est 9, 10.
- `WsEventReporter` gagne `tokenExpiringSoon` et le type `TokenExpiringSoon` ; ses doublures de test (`ws-route.test.ts`, `server.test.ts`, `src/test-support/assembled-hub.ts`) aussi. Dans `ws-route.test.ts`, la doublure de `expirationExtractor` rend désormais un jeton de 3600 s au lieu de `undefined` (un `exp` indéfini aurait armé un timer de délai `NaN` à chaque authentification) et l'assistant `delaysScheduled` écarte le délai du rappel du jeton (3 300 000 ms) comme il écarte celui du heartbeat : aucune assertion existante n'a changé.
- Preuve : un hub réel lancé avec `JWT_EXPIRATION=301` et un client `ws` réel (`src/index.test.ts`, timers réels, attente de 20 s, aucun ordre d'arrivée supposé) ; le reste sur un `Scheduler` et une `Clock` simulés. Aucun smoke : décision d'Olivier du 05/12/2026.
- À challenger : (a) l'ordre à délai 0, ci-dessus : le client reçoit l'avertissement avant son `game_state_sync` ou son `game_resumed` (aucun client ne les attend dans un ordre, mais un client qui se rafraîchit aussitôt répond avant d'avoir son état) ; (b) un rappel qui lève est rapporté sans fermer : une socket dont l'envoi lève reste enregistrée jusqu'au heartbeat (environ 90 à 120 s) ; (c) `expires_in: 300` littéral (#165 b) ; (d) avec `JWT_EXPIRATION <= 300`, la boucle de refresh de #165 démarre dès la tranche 9, rien ne l'empêche ici ; (e) l'avertissement d'une socket remplacée en `4004` dont le pair est mort : sa socket n'est plus `OPEN`, rien n'est envoyé ni journalisé, mais son rappel reste planifié jusqu'à l'événement `close` (comme le heartbeat, `DEBTS.md`).

## #172 — feat(websocket): renew the token of a connection without closing it

*Tranche 9 de `JALON-partie-reelle-fiable.md` : US-021 CA-10, CA-11, CA-12, CA-14, CA-15 (et CA-19, CA-21 prouvés pour `auth_refresh`). #163 (rien après un refresh qu'un `auth_success`) et #165 points 4 et 5 sont mis en oeuvre ; #171 est prolongée.*

**Contexte.** Le hub avertit un client que son jeton expire (#171) mais ne sait pas le renouveler : un client qui se rafraîchit n'a aucun moyen de le dire sans fermer sa socket et rejouer l'authentification, avec son annonce (`game_state_sync`, `game_resumed`, `buzzer_connected`). Le registre `ConnectionRegistry` ne porte aucune donnée de jeton ; il n'y a qu'un timer de jeton (l'avertissement), le timer d'expiration absolue est la tranche 10.

**Décision.** Choix tranchés par le brief de la session ; ceux marqués « constat reporté d'office » sont de l'agent, sans effet en partie.
1. **Message et rôles.** `{ "type": "auth_refresh", "token": "<jwt>" }` a son verdict dans `incoming-message.ts`, comme `request_game_state` (aucune entrée de `SENDER_BY_TYPE`, aucun rôle exigé) : l'admin et le buzzer l'envoient. Un `token` absent ou qui n'est pas une chaîne est ignoré comme tout message mal formé (`messageIgnored`, `invalid_message`, `WARN`, connexion maintenue) : CA-16 et CA-17 restent repoussés, aucun `INVALID_MESSAGE` (#165 point 5). Le champ mal typé est vu avant le rôle (décision #10).
2. **Examen du jeton.** Un petit module, `src/websocket/token-refresh.ts` (`refuseRenewal`, dossier et couche existants), rend le refus ou `undefined`, avec `tokenValidator.inspectToken` et `subjectExtractor.extract` : illisible ou signature invalide : `TOKEN_INVALID`, fermeture `4001` (« Invalid token. ») ; expiré : `TOKEN_EXPIRED`, `4002` (« Token expired. ») ; puis `sub` différent de celui de la session : `TOKEN_MISMATCH`, `4001`. Chaque refus est un message `error` (messages de `error-codes.md`, repris à la lettre) suivi de la fermeture ; le `close` existant libère le slot. Les trois codes entrent dans `src/common/error-codes.ts`. Les deux fermetures `4001` et `4002` sortent de `connection-session.ts` vers `src/websocket/ws-close-codes.ts` pour que l'authentification et le refresh les partagent (une seule écriture de chaque raison) ; aucun site de fermeture en `1011` n'est ajouté (CA-21 passe par `handleMessage`, prouvé par un test).
3. **Succès.** `ConnectionSession.refresh` annule l'avertissement en cours, envoie `auth_success` (`username`, `role`, `expires_in` du nouveau jeton, même forme et même code que l'authentification, `sendAuthSuccess`), relance l'avertissement sur le nouvel `exp` (`startTokenExpiryWarning`, handle remplacé : le `close` annule le dernier) et journalise `WEBSOCKET_TOKEN_REFRESHED` (`INFO`). Rien d'autre : ni `game_state_sync`, ni `game_resumed`, ni `buzzer_connected`, ni `authenticated`, ni lecture de l'état de la partie, ni passage par le résolveur de participants, ni écriture dans le registre ; le heartbeat n'est ni lu, ni annulé, ni relancé (CA-19). L'`exp` est lu avant toute annulation ou envoi : un extracteur qui lève ne laisse rien de fait avant le `1011`.
4. **Constats reportés d'office** (le CDC est muet ou ne s'applique pas) :
   - champs de `WEBSOCKET_TOKEN_REFRESHED` : ceux de `WEBSOCKET_TOKEN_EXPIRING_SOON` (`username`, `role`), qui sont aussi ceux de l'exemple de US-021 ; le CDC n'en dit pas plus ;
   - « met à jour le registre » (CA-11) : rien à mettre à jour, le registre ne porte aucune donnée de jeton ; il n'est pas touché ;
   - ordre d'examen des combinaisons que le CDC ne règle pas (jeton expiré ou illisible d'un autre `sub`) : invalide, puis expiré, puis `sub` ; l'identité d'un jeton qui n'est pas valide n'est pas regardée ;
   - `auth_refresh` reçu alors que la session n'est pas enregistrée (pendant l'`await` de l'authentification, dette « Messages reçus pendant l'authentification ») : ignoré, `messageIgnored` avec `not_permitted_for_role`, sans effet ;
   - `WEBSOCKET_TOKEN_REFRESH_FAILED` (`WARN`, exemple de US-021) n'est pas écrit : les trois refus ne sont journalisés que par la fermeture du `close` (`WEBSOCKET_DISCONNECTED`, `INFO`) d'une connexion enregistrée ; ni `invalidToken` ni `tokenExpired` ne sont réutilisés (ils disent « échec d'authentification » d'une IP, pas d'un compte connecté).

- **Écartées** : coder le refresh dans `ConnectionSession` seule (le fichier a déjà `authenticate`, `admit`, `register`, `announce`, `close`) ; une entrée de `SENDER_BY_TYPE` par rôle (deux entrées pour un même message, un troisième rôle les rouvrirait) ; réutiliser `announce` (il rejoue l'état de la partie, #163) ; ignorer le refresh d'une socket remplacée en `4004` (un test de plus pour une trame qu'aucun client n'envoie, voir (b)) ; implémenter `INVALID_MESSAGE` pour le seul `auth_refresh` (#165) ; `WEBSOCKET_TOKEN_REFRESH_FAILED` (aucun CA ne l'exige, aucun lecteur de ce journal).

**Conséquences.**
- US-021 CA-10, CA-11, CA-12, CA-14, CA-15 sont livrés, CA-19 et CA-21 prouvés pour `auth_refresh` ; CA-5 à CA-9 (`token_expired`, `4002` à l'échéance) restent à la tranche 10 (lot restant : 10) ; CA-13, CA-16 et CA-17 restent repoussés ; CA-18 est inchangé (première trame `auth_refresh` : `4001` par le chemin existant).
- `WsEventReporter` gagne `tokenRefreshed` et le type `TokenRefreshed` ; ses doublures de test (`ws-route.test.ts`, `server.test.ts`, `src/test-support/assembled-hub.ts`) aussi. L'état de `.jscpd.tests.baseline.json` change d'une empreinte : le bloc des doublures du reporter de `ws-route.test.ts` et de `server.test.ts`, retouché d'une ligne dans chacun.
- La dette « `game_resumed` : le non-rejeu à un `auth_refresh`… » est prouvée pour le non-rejeu (un buzzer d'une partie en cours et un admin avec une partie active ne reçoivent qu'`auth_success`, sans relecture de l'état) ; l'ordre `game_resumed` puis `buzzer_connected` reste non observable.
- Preuve : tests de route sur le `Scheduler` piloté déjà présent et les doublures de `ws-route.test.ts`, avec de vraies sockets `ws` ; aucun test sur processus réel. Le smoke (Angular et firmware réels, jamais observés sur un vrai hub) reste à lancer par Olivier ; aucun script n'est livré avec cette PR.
- À challenger : (a) un refus n'a aucun journal propre : un jeton refusé ne se voit que dans la fermeture ; (b) un `auth_refresh` reçu d'une socket déjà remplacée en `4004` mais pas encore fermée est traité comme celui d'une socket ouverte : sa réponse n'est pas envoyée (la socket n'est plus `OPEN`), mais `WEBSOCKET_TOKEN_REFRESHED` est écrit et un avertissement est armé jusqu'à son événement `close` ; (c) le refresh ne repasse pas par le résolveur : un compte supprimé ou dont le rôle change garde sa session jusqu'à l'expiration (CA-13 repoussé) ; (d) `not_permitted_for_role` est un motif approximatif pour un refresh reçu avant la fin de l'authentification (rôle encore inconnu) ; (e) avec `JWT_EXPIRATION <= 300`, la boucle de refresh de #165 démarre dès cette tranche : un nouvel avertissement part aussitôt après chaque `auth_success` de refresh.

## #173 — feat(websocket): close a connection whose token expired

*Tranche 10 de `JALON-partie-reelle-fiable.md` : US-021 CA-5 à CA-9 (et CA-11 pour le second timer, CA-19 gardé). #165 point 2 est mis en oeuvre pour l'expiration ; #171 et #172 sont prolongées.*

**Contexte.** Le hub avertit un client que son jeton expire (#171) et sait le renouveler (#172), mais une session WebSocket ne s'arrêtait toujours jamais : un client qui ne se rafraîchissait pas gardait sa connexion avec un jeton expiré. Le second timer de CA-5 n'existait pas ; l'avertissement portait seul la règle du délai (plafond de `setTimeout`, échéance relue).

**Décision.** Choix tranchés par le brief de la session ; ceux marqués « constat reporté d'office » sont de l'agent, hors partie jouée.
1. **Calcul et règle du délai.** À l'`auth_success`, un second timer part à `exp - now` (millisecondes, `exp` de `expirationExtractor`, `now` de `Clock`), indépendant de l'avertissement (CA-5). La règle de #165 point 2 vit désormais à un seul endroit, `runAtDeadline` (`src/websocket/token-deadline.ts`) : délai borné à 2^31-1 ms, échéance relue à chaque rappel (temps restant : le reste est planifié de nouveau, un jeton encore valide n'est jamais coupé), action immédiate quand l'échéance est déjà atteinte (`Math.max(0, …)` du CDC), rappel gardé (une exception est rapportée, le processus reste). `startTokenExpiryWarning` et le nouveau `startTokenExpiry` (`src/websocket/token-expiry.ts`) passent par `runBeforeTokenExpiry` (même fichier que `runAtDeadline`), qui porte aussi le reste commun aux deux timers : la conversion de `exp` en millisecondes, le type `TokenHolder` et le saut d'une connexion qui n'est plus `OPEN` ; chacun n'y passe que son avance (300 s ou 0) et son action.
2. **Échéance.** Sur une connexion `OPEN` : `{ "type": "token_expired" }`, puis aussitôt `close(4002, "Token expired.")` (`WS_CLOSE_TOKEN_EXPIRED`, constante existante), puis `WEBSOCKET_TOKEN_EXPIRED` (`WARN`, `username`, `role` : l'exemple « Logging structuré » de US-021) par `WsEventReporter.connectionExpired`. Le nom `tokenExpired` est déjà pris par l'échec d'authentification d'une IP (`WEBSOCKET_AUTH_FAILED`). Sur une connexion qui n'est pas `OPEN` : rien, ni envoi, ni fermeture, ni journal (CA-9).
3. **Nettoyage (CA-8).** La fermeture passe par le handler `close` existant (US-009) : retrait du registre, `buzzer_disconnected` à l'admin, `WEBSOCKET_DISCONNECTED`, recompte de `all_answered`. Le slot est rendu dès l'événement `close` : un nouveau buzzer est admis sur un serveur qui était plein, et un admin expiré quitte le registre (`WEBSOCKET_DISCONNECTED` sans admin).
4. **Cycle de vie.** `ConnectionSession` démarre les deux timers du jeton ensemble (`startTokenTimers`, dans `announce` après le heartbeat, et dans `refresh`) et les annule ensemble (`cancelTokenTimers`) : au tout début de `close()`, avant les retours anticipés (sujet inconnu, socket remplacée en `4004`), comme l'avertissement (#171) ; et à un `auth_refresh` réussi, qui les relance sur le nouvel `exp` (CA-11 : sans cela le refresh n'empêchait pas la coupure). Le heartbeat n'est ni lu ni modifié (CA-19).
5. **Course entre `token_expired` et `auth_refresh`** (US-021, « Points de vigilance »). `ws` émet encore `message` sur une socket en `CLOSING` : un `auth_refresh` lu après que l'expiration a fermé la connexion écrivait `WEBSOCKET_TOKEN_REFRESHED` et relançait les deux timers. `refresh` ignore désormais tout `auth_refresh` lu sur une connexion qui n'est plus `OPEN` : ni réponse, ni journal, ni timer. La même garde couvre la socket remplacée en `4004` (dette de #172), sans test propre (`DEBTS.md`).
6. **Constats reportés d'office** (le CDC est muet ; aucun client ne les provoque, ils demandent un jeton qui expire pendant sa propre authentification, comme avec `JWT_EXPIRATION=1`) :
   - les deux échéances atteintes au même instant (jeton expiré entre sa vérification et l'annonce, pendant l'`await` de la résolution du participant) : `auth_success`, `token_expiring_soon`, puis `token_expired` et la fermeture `4002`, dans cet ordre (l'avertissement démarre le premier) ; la fin de l'annonce continue sur la socket qui se ferme (`game_state_sync` ou `game_resumed` perdus, `ws` n'envoyant pas hors de l'état `OPEN`), l'admin reçoit `buzzer_connected` puis `buzzer_disconnected` ;
   - une socket remplacée en `4004` mais pas encore fermée garde son expiration planifiée jusqu'à son événement `close` ; à l'échéance elle n'est plus `OPEN` : rien n'est envoyé, fermé ni journalisé ; le nouveau venu a sa propre expiration (comme l'avertissement, #171 (e)) ;
   - une expiration dont l'envoi, la fermeture ou le journal lève est rapportée par `internalError(ip)`, sans autre fermeture (comme l'avertissement, #171 point 3) : si l'envoi lève, la connexion reste ouverte jusqu'au heartbeat. `ws` ne lève pas sur l'envoi d'une chaîne à une socket `OPEN`.

- **Écartées** : un `setTimeout` direct (le `Scheduler` et la `Clock` sont les ports de l'environnement) ; une copie de la règle du délai dans `token-expiry.ts` (une règle métier à deux endroits, réglée par le `refactor` de `runAtDeadline`) ; fermer quand même en `4002` si l'envoi lève (une branche de plus pour un cas que `ws` ne produit pas) ; un journal `WEBSOCKET_TOKEN_EXPIRED` réutilisant `tokenExpired(ip)` (il dit « échec d'authentification » et n'a pas le compte) ; un smoke (décision du brief : preuve sur processus réel).

**Conséquences.**
- US-021 CA-5 à CA-9 sont livrés ; avec #171 et #172, tous les CA d'US-021 retenus par le jalon le sont (CA-13, CA-16, CA-17 restent repoussés, CA-18 inchangé, CA-22 relève de la méthode). Le lot du jalon est épuisé.
- `WsEventReporter` gagne `connectionExpired` ; `tokenRefreshed` et lui prennent le même type `ClientIdentity` (`username`, `role`), que `TokenExpiringSoon` étend, à la place de `TokenRefreshed` ; ses doublures de test (`ws-route.test.ts`, `server.test.ts`, `src/test-support/assembled-hub.ts`) aussi. L'état de `.jscpd.tests.baseline.json` change d'une empreinte : le bloc des doublures du reporter de `ws-route.test.ts` et de `server.test.ts`, retouché d'une ligne dans chacun.
- Dans `ws-route.test.ts`, `delaysScheduled` écarte aussi les délais d'expiration ; le test « keeps the first connection time », qui avance l'horloge de sept mois, rend un jeton encore valide à ces heures ; les tests du refresh sur l'avertissement deviennent une table sur les deux timers du jeton.
- Preuve : un hub réel lancé avec `JWT_EXPIRATION=1`, login et client `ws` réels (`src/index.test.ts`) : `auth_success`, `token_expired` en dernier message, fermeture `4002` « Token expired. », `WEBSOCKET_TOKEN_EXPIRED` dans la sortie ; une authentification arrivée après l'expiration (`4002` sans `auth_success`) est rejouée par un login frais. Le reste sur un `Scheduler` et une `Clock` simulés et des sockets `ws` réelles. Aucun smoke.
- La condition du jalon « tranche 10 après la tranche 9 prouvée sur clients réels » est levée : Olivier a validé le 2026-12-05 tous les smokes du jalon, dont celui du refresh sur Angular et firmware réels (tranche 9).
- L'entrée de `DEBTS.md` sur le heartbeat d'une socket remplacée en `4004` est raccourcie et couvre les trois timers de la socket ; son historique est ici (point 6) et dans #164.
- À challenger : (a) les trois constats ci-dessus ; (b) `connectionExpired` est un nom choisi par l'agent.

---

## #174 — docs(specs): frame the quiz preparation milestone on the hub — le périmètre, les tranches et les dettes

*Jalon « préparer ses quiz depuis Angular » (`JALON-preparer-ses-quiz.md`), côté hub : US-008 CA-27 à 44, US-005 CA-44 et CA-44a, US-010 CA-52. #1 à #173 ne sont pas modifiées.*

**Contexte.** Le jalon « partie réelle fiable » est épuisé (#173). Un seul CrowPanel est disponible : le jalon « plusieurs vrais buzzers » est écarté. Angular ne sait ni modifier ni supprimer une question ou un quiz ; au hub, le `PUT` et le `DELETE` des quiz n'existent pas, et `DELETE /api/v1/questions/:id` d'une question en usage répond `500` (clé étrangère). Cadrage d'Olivier du 2026-12-05 (`grill-cadrage`, 13 questions, chacune sur la recommandation de l'agent).

**Décision.** Sur choix d'Olivier (2026-12-05), recommandation de l'agent.
1. **Périmètre B2 (Q2)** : créer, modifier, supprimer questions et quiz. Hors jalon : filtres (US-006), médias (US-016), `PATCH` des questions (US-007, Q3 : le formulaire d'Angular envoie un `PUT` complet).
2. **Tranches hub (Q10)**, dans cet ordre : 1 `fix(questions): refuse to delete a question that belongs to a quiz` (US-008 CA-43, 44 ; US-005 CA-44 ; `QUESTION_IN_GAME`, #177) ; 2 `feat(quizzes): update a quiz name and its questions` (US-008 CA-27 à 35) ; 3 `feat(quizzes): delete a quiz with its finished games` (US-008 CA-36 à 42, US-010 CA-52). **Smoke : non** pour les trois (prouvé sur une vraie base SQLite, le hub assemblé, `src/index.test.ts`). **Dépendances** : 1 avant 2 (le cas `QUESTION_IN_GAME` devient atteignable avec 2). Côté Angular : sa tranche 4 après hub 1, sa tranche 7 après hub 2, sa tranche 8 après hub 3.
3. **Dettes du jalon** (`DEBTS.md`) : pas de garde hub sur le `PUT` d'une question ou d'un quiz de la partie active (#176) ; cascade plutôt que `SET NULL` (#175) ; sync d'une partie plus ancienne après suppression (#178) ; lignes US-007, filtres et `QUIZ_IN_USE` reformulées ; `NO_MORE_QUESTIONS` reformulée (#179). Les dettes que les tranches 1 à 3 solderont (suppression sans garde, `T_QUIZ_QUESTION_QQN` sans cascade et `500`, futur `PUT` de quiz) restent ouvertes, avec la tranche qui les soldera. `limit=100` et les filtres d'Angular ne vont pas dans le `DEBTS.md` du hub.
4. **Ménage hors jalon** : la dette « le pong d'un ESP32 n'est prouvé par aucun test (#164) » est soldée (supprimée) : le smoke de la tranche 7 de `JALON-partie-reelle-fiable.md` (buzzer réel gardé plus de 2 minutes) est validé par Olivier le 2026-12-05.
5. Aucun CA n'est supprimé ni renuméroté ; un seul est ajouté, US-005 CA-44a (#177).

- **Écartées** : le jalon « plusieurs vrais buzzers » (un seul CrowPanel ; réouverture : un deuxième buzzer physique) ; livrer aussi les filtres (inutiles à quelques dizaines de questions) et les médias (le firmware ne joue aucun son) ; un smoke par tranche (ce que la base réelle et le hub assemblé prouvent n'en demande pas) ; l'ordre numérique (CA-27 avant CA-43 : le `PUT` rendrait atteignable un `500` que la garde n'aurait pas encore fermé).

**Conséquences.**
- Nouveau `docs/specs/JALON-preparer-ses-quiz.md` ; US-005, US-008, US-010, US-019 et `error-codes.md` amendés (#175 à #179).
- Condition de réouverture : un besoin de filtrer (plusieurs dizaines de quiz, des centaines de questions) ; un son joué par le firmware ; un besoin de modifier un seul champ d'une question.
- À challenger : (a) aucun smoke ; (b) le port qui lit `T_GAME_ANSWER_GAA` depuis `questions/` est à trancher à la porte 1 de la tranche 1 (`npm run layers`).

---

## #175 — docs(specs): frame the quiz preparation milestone on the hub — les parties terminées supprimées avec leur quiz

*US-008 CA-37 et CA-39 précisés, US-010 CA-52 (encadré). Q6 du cadrage. #117 et #157 sont prolongées.*

**Contexte.** US-008 CA-39 veut `204` pour un quiz que ne portent que des parties `COMPLETED` ou `IN_ERROR`, sans dire ce que deviennent ces parties. `T_GAME_GAM.GAM_QUIZ_ID` référence `T_QUIZ_QUZ` sans `ON DELETE`, et `better-sqlite3` applique les clés étrangères : un `DELETE` du quiz seul lèverait (`500`). CA-37 promet « en cascade » les liaisons de `T_QUIZ_QUESTION_QQN`, que la DDL ne déclare pas en cascade (dette de la section `spec`). US-013 (résultats d'une partie terminée) n'est pas livrée : une partie terminée n'a aucune valeur durable lisible par REST.

**Décision.** Sur choix d'Olivier (2026-12-05, Q6), recommandation de l'agent.
1. Supprimer un quiz que ne portent que des parties `COMPLETED` ou `IN_ERROR` supprime ces parties avec lui ; leurs participants et leurs réponses partent par l'`ON DELETE CASCADE` déjà déclaré sur `T_GAME_PARTICIPANT_GPA` et `T_GAME_ANSWER_GAA` (#157).
2. La cascade est faite **par le code**, dans une seule transaction (garde `QUIZ_IN_USE`, parties, liaisons, quiz) : ni migration ni `ON DELETE` ajouté au schéma. Les liaisons de CA-37 sont supprimées de même.
3. Confirmation côté Angular : « Supprimer le quiz et ses N parties terminées ? » ; le hub ne compte rien (#179).

- **Écartées** : `ON DELETE SET NULL` sur `GAM_QUIZ_ID` (une migration de la colonne `NOT NULL`, et des parties orphelines que rien ne lit) ; `ON DELETE CASCADE` dans la DDL (une base existante n'est pas migrée par `CREATE TABLE IF NOT EXISTS`) ; refuser le `DELETE` tant qu'une partie terminée existe (l'admin devrait supprimer chaque partie à la main) ; un quiz « archivé » (un état de plus, aucune lecture ne le demande).

**Conséquences.**
- US-008 CA-37 et CA-39 précisés, US-010 encadré avant CA-52 (renvoi CA-31 corrigé en CA-38 et CA-39).
- Les réponses des parties supprimées partent : leurs questions redeviennent supprimables (#177).
- Condition de réouverture : la livraison d'US-013 (un historique des résultats à garder), qui peut demander `SET NULL` ou un archivage (`DEBTS.md`).
- À challenger : (a) une suppression de quiz détruit des scores sans autre trace que la confirmation d'Angular.

---

## #176 — docs(specs): frame the quiz preparation milestone on the hub — pas de garde hub sur l'édition de la partie active

> **Remplacée par #317** : le hub refuse de modifier le quiz, les questions et les médias de la partie active.

*Q7 du cadrage. US-005 (PUT), US-008 CA-27 à 35. #140 (h) et #151 sont prolongées.*

**Contexte.** Le pilote relit la question de la partie active à chaque pas (titre, propositions, correction, validation SPEED, sync), par son rang dans la liste courante du quiz (`RepositoryQuizQuestions.questionAt`). Un `PUT` d'une question (déjà livré) ou du quiz (tranche 2) de la partie active change donc ce que la partie joue. Angular désactive les liens d'édition pendant une partie (guards).

**Décision.** Sur choix d'Olivier (2026-12-05, Q7), recommandation de l'agent : aucune garde au hub. Le `DELETE` reste gardé (`QUIZ_IN_USE`, `QUESTION_IN_QUIZ`) ; la dette porte en pratique sur les deux `PUT` (question et quiz de la partie active). Effets, relevés dans le code au HEAD `aa7293a` (constats reportés d'office) :
1. Un `PUT` du quiz actif qui réordonne la liste peut faire sauter ou répéter des questions ; entre le titre et la correction, il change la question en cours (titre, propositions, bonne réponse, points relus).
2. Un `PUT` qui réduit le quiz sous l'indice courant : en `OPEN`, `trigger_title` répond `NO_MORE_QUESTIONS` (la dette « codé, inatteignable », #151, devient fausse) ; en `QUESTION_TITLE` ou `QUESTION_OPEN`, la relecture lève `NotFoundError` : `trigger_choices`, `trigger_correction` ou la validation d'une SPEED ferment la socket de l'admin en `1011` (#140 point 11), le sync de l'admin d'une MCQ en `QUESTION_OPEN` échoue de même (`1011` à l'authentification), et l'expiration du chrono d'une SPEED est rapportée sans fermeture.
3. **Supprimer la question retirée ne mène pas à `1011`** : le pilote ne lit jamais une question par son identifiant, seulement par son rang dans la liste courante. Après un `PUT` qui la retire, la question n'est plus lue ; sa suppression est refusée si elle a des réponses enregistrées (`QUESTION_IN_GAME`, #177), acceptée sinon (question pas encore jouée, ou SPEED close sans gagnant), sans effet sur la partie. Le cas `1011` décrit ci-dessus n'est atteint que par la liste raccourcie.

- **Écartées** : une garde `409` sur le `PUT` d'une question ou d'un quiz de la partie active (un seul admin, Angular suffit, YAGNI) ; figer la question à la révélation (dette existante « question relue à la correction »).

**Conséquences.**
- `DEBTS.md` : dette nouvelle (réouverture : un second client d'administration ou un appel direct à l'API) ; la dette `NO_MORE_QUESTIONS` est reformulée.
- À challenger : (a) le `1011` d'une liste raccourcie en pleine question, que seul un appel direct produit.

---

## #177 — docs(specs): frame the quiz preparation milestone on the hub — une question jouée ne se supprime pas

*US-005 CA-44 précisé, CA-44a ajouté ; `error-codes.md` (`QUESTION_IN_GAME`) ; US-008 CA-44 et garde. Interview de cette session, décision A.*

**Contexte.** `T_GAME_ANSWER_GAA.GAA_QUESTION_ID` référence `T_QUESTION_QST` sans cascade. Avec le `PUT` d'un quiz (tranche 2), une question peut ne plus appartenir à aucun quiz tout en ayant des réponses enregistrées dans une partie : `QUESTION_IN_QUIZ` ne la protège plus, et son `DELETE` lèverait la clé étrangère (`500`).

**Décision.** Sur choix d'Olivier (2026-12-05, interview), recommandation de l'agent.
1. `DELETE /api/v1/questions/:id` d'une question hors de tout quiz qui a au moins une ligne dans `T_GAME_ANSWER_GAA` répond `409 QUESTION_IN_GAME`, message `Cannot delete this question: it was played in a game.` (libellé de l'agent, du modèle de `QUESTION_IN_QUIZ`) ; rien n'est supprimé, les scores passés restent intacts.
2. Contrôle jugé après `QUESTION_IN_QUIZ` (qui suit le `404`), avant la suppression. Livré dans la tranche 1, avant le `PUT` du quiz.
3. Pour débloquer : supprimer le quiz (cascade, #175) ou la partie (`DELETE /api/v1/games/:id`, #157).
4. Constat reporté d'office : une MCQ corrigée écrit une ligne par participant, une SPEED close n'écrit que celle de son gagnant ; une SPEED close sans gagnant n'a aucune ligne et se supprime une fois hors de tout quiz (aucun score n'en dépend).

- **Écartées** : supprimer les réponses avec la question (scores passés faussés en silence) ; `ON DELETE SET NULL` sur `GAA_QUESTION_ID` (migration, colonne `NOT NULL`) ; réutiliser `QUESTION_IN_QUIZ` (le message mentirait : la question n'est dans aucun quiz) ; ne rien faire (`500`).

**Conséquences.**
- US-005 CA-44a ajouté sans renuméroter (précédent : US-004 CA-25a) ; `QUESTION_IN_GAME` au catalogue ; la constante est à ajouter à `src/common/error-codes.ts` par la tranche 1.
- À signaler côté Angular : un nouveau `409` à afficher à la suppression d'une question.
- Condition de réouverture : US-013 (un historique qui ne doit plus dépendre des questions) ; un besoin de purger une question jouée sans supprimer sa partie.
- À challenger : (a) le libellé ; (b) le `409` (et non `403` comme `QUIZ_IN_USE`) : même famille que `QUESTION_IN_QUIZ`.

---

## #178 — docs(specs): frame the quiz preparation milestone on the hub — le sync après la suppression d'un quiz

*US-019 (précisions du jalon). Interview de cette session, décision B. #161 et #169 sont prolongées.*

**Contexte.** Le sync d'une partie terminée (#161, #169) lit la dernière partie (`ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC LIMIT 1`) quand aucune partie active n'existe. La cascade (#175) peut supprimer cette dernière partie : le sync lit alors une partie plus ancienne, comme après `DELETE /api/v1/games/:id` (#157).

**Décision.** Sur choix d'Olivier (2026-12-05, interview), recommandation de l'agent : comportement actuel, **aucun code**. Après la suppression, sans partie active, l'admin reçoit à son authentification et sur `request_game_state` le sync de la plus récente partie terminée restante, ou rien s'il n'en reste aucune. Aucun message n'est poussé à la suppression.

- **Écartées** : ne plus synchroniser une partie terminée après une suppression (un état « oublié » à tenir en base ou en mémoire) ; pousser un message de suppression (aucun client ne l'attend).

**Conséquences.**
- Une ligne dans US-019 ; une dette dans `DEBTS.md`.
- Condition de réouverture : un client qui doit ne plus voir de classement après la suppression.

---

## #179 — docs(specs): frame the quiz preparation milestone on the hub — les constats reportés d'office

*US-008 (blocs « Modification », « Suppression » et « Suppression d'une question — constats reportés »), US-005, US-010. Applique #1, #26, #30, #82, #93, #99, #117, #124, #157 et #159.*

**Contexte.** Le CDC d'US-008 ne fixe ni l'ordre des contrôles du `PUT` et du `DELETE`, ni la réponse d'une cascade, ni l'identité d'un `PUT` identique, ni l'atomicité. Aucun de ces cas n'est joué par le maître ni par les buzzers.

**Décision.** Constats reportés d'office, sur le brief de la session ; ils sont écrits dans US-008.
1. `QUIZ_IN_USE` reste en `403` (CA-38, CA-52, #117), seulement si la partie active (`PENDING` comprise) porte ce quiz ; rien n'est alors supprimé.
2. `DELETE` d'un quiz : `204` sans corps, même avec cascade ; pas de compteur.
3. « N parties terminées » de la confirmation d'Angular : le hub ne change pas ; Angular compte par `GET /api/v1/games` (`quiz_id`, `status`, #159), qui n'a pas de filtre par quiz.
4. Atomicité : le `PUT` (nom, `last_updated_at`, liaisons supprimées puis réinsérées) et le `DELETE` (garde, parties, liaisons, quiz) chacun dans une seule transaction.
5. Ordre du `PUT` : `429`, `401`, `403` ; `415` ; JSON illisible (corps natif de Fastify) ; `:id` mal formé `INVALID_UUID`, `/` final compris (#93) ; corps non objet `INVALID_BODY` ; `id` du corps mal formé, non chaîne ou `null` `INVALID_UUID`, puis différent de l'URL `ID_MISMATCH` (#30) ; champ mal typé ; champ manquant (`null` = manquant) ; champ inconnu (seuls `id`, `name`, `question_ids`) ; forme du nom ; moins de 10 questions ; doublon ; forme des identifiants ; quiz inconnu `404 NOT_FOUND` ; question inconnue `404 QUESTION_NOT_FOUND` ; requête identique `200` sans écriture ; nom pris par un autre quiz `409 QUIZ_ALREADY_EXISTS`. Relu contre #99 (chemin, corps non objet, `id` du corps, type, manquant, inconnu, forme, `404`, identique, `409`), #124 et le code du `POST` (`quiz-route.ts`, `default-quiz-service.ts`) : concordant. Le rang du quiz inconnu avant la question inconnue est un choix de l'agent (comme #26).
6. CA-28 : `question_ids` reste obligatoire (`PUT` complet).
7. CA-31 : identité = nom normalisé à la casse près + liste ordonnée ; un changement de casse de son propre nom est une écriture sans `409` ; `last_updated_at` = horloge à chaque écriture, `created_at` inchangé ; réponse au format de la création, avec `question_count`.
8. Ordre du `DELETE` d'un quiz : `429`, `401`, `403`, `:id` mal formé `400`, `404`, `403 QUIZ_IN_USE`, `204` ; corps et `Content-Type` ignorés (CA-42, #82) ; `Content-Type` présent et vide → `415` (dette existante, comme les questions et les parties).
9. `DELETE` d'une question : ordre actuel, puis `409 QUESTION_IN_QUIZ` après le `404`, puis `409 QUESTION_IN_GAME` ; une question d'un quiz dont toutes les parties sont terminées répond `409 QUESTION_IN_QUIZ`.
10. `Allow` de `/api/v1/quizzes/:id` : `GET, PUT` après la tranche 2, `GET, PUT, DELETE` après la tranche 3.
11. La dette de #176 porte sur les deux `PUT` ; ses effets sont écrits dans #176 (sauts, répétitions, `NO_MORE_QUESTIONS` atteignable, `1011` par une liste raccourcie, et non par la suppression d'une question retirée).
12. Filtres `name` (CA-18) et `question_summary` (CA-19) déjà livrés au hub (#125, PR #285) : la ligne du `DEBTS.md` qui les repoussait est périmée sur ce point ; la dette des filtres ne concerne qu'Angular.
13. Un `PUT` d'un quiz qui a des parties terminées ne touche pas ces parties.

- **Écartées** : la question inconnue avant le quiz inconnu (révélerait l'existence des questions avant de dire que le quiz n'existe pas ; s'écarte de #26) ; un corps `{ deleted_games }` au `DELETE` (CA-36 dit `204` sans corps) ; un filtre `quiz_id` sur `GET /api/v1/games` (aucune tranche, Angular peut compter) ; l'identité du `PUT` insensible à la casse comme celle des thèmes (le changement de casse voulu par l'admin serait ignoré en `200`).

**Conséquences.**
- Les tranches 2 et 3 figent ces rangs par des tests d'ordre ; les rangs du `PUT` repris du `POST` gardent ses messages.
- Condition de réouverture : un client qui lit l'ordre, un compteur de parties supprimées, ou une identité insensible à la casse.
- À challenger : (a) le rang quiz inconnu avant question inconnue (choix de l'agent) ; (b) l'identité du `PUT` est sensible à la casse, alors que celle du `PUT` des thèmes ne l'est pas (`localeCompare` en `sensitivity: 'base'`, `default-theme-service.ts`) : un `PUT` de thème qui ne change que la casse répond `200` sans écriture ; (c) le `1011` de #176 reformule l'hypothèse du brief (« question retirée puis supprimée »).

---

## #180 — fix(questions): refuse to delete a question that belongs to a quiz — la garde lit les dépôts de quiz et de partie par un port de `questions/`

*Tranche 1 de `JALON-preparer-ses-quiz.md`. Applique #177 ; non observable (aucun CA ne la décrit). #103 est prolongée.*

**Contexte.** La garde de `QUESTION_IN_QUIZ` lit `T_QUIZ_QUESTION_QQN` et celle de `QUESTION_IN_GAME` lit `T_GAME_ANSWER_GAA`, deux tables des dossiers `quizzes/` et `games/`. Le jalon laisse à la porte 1 le choix entre un import direct et un port injecté depuis `src/index.ts`.

**Décision.** Choix de l'agent, sur le modèle de `ThemeRepositoryExistenceChecker`.
1. `questions/` déclare le port `QuestionUsage` (`isInQuiz`, `hasAnswers`), que `DefaultQuestionService` consulte dans l'ordre de #177 : `404`, puis `QUESTION_IN_QUIZ`, puis `QUESTION_IN_GAME`, puis la suppression.
2. `RepositoriesQuestionUsage` (dans `questions/`) l'adapte à `QuizRepository.containsQuestion` et `GameRepository.hasAnswerFor`, deux méthodes ajoutées aux interfaces de dépôt et implémentées par les dépôts SQLite (une requête `EXISTS` chacune). `npm run layers` accepte l'import des interfaces d'une autre fonctionnalité (seuls ses fichiers concrets sont interdits) ; `src/index.ts` assemble l'adaptateur.
3. Aucun `PRAGMA`, aucune migration, aucun `ON DELETE` : la garde passe avant le `DELETE`, la clé étrangère ne lève plus.

- **Écartées** : une requête SQL dans le dépôt des questions sur les tables d'un autre dossier (couple `questions/` aux schémas de `quizzes/` et de `games/`) ; attraper l'erreur de clé étrangère et la traduire (deux causes indiscernables sans lire le message de SQLite) ; deux interfaces de dépôt de plus, une par méthode (YAGNI tant qu'aucun deuxième consommateur n'existe, dette dans `DEBTS.md`).

**Conséquences.**
- Une dette dans `DEBTS.md` : deux méthodes de dépôt qu'un seul consommateur utilise.
- Condition de réouverture : un troisième consommateur d'un de ces dépôts, ou une garde qui doit se faire dans la même transaction que la suppression (aujourd'hui sans objet : `better-sqlite3` est synchrone et le hub un seul processus).

---

## #181 — feat(quizzes): update a quiz name and its questions — le chemin jugé à la route, l'identité du `PUT` au service et un seul `isNameTaken` pour la création et la modification

*Tranche 2 de `JALON-preparer-ses-quiz.md`. Applique #179 (rangs, identité, horodatages, atomicité) ; les choix ci-dessous ne sont pas observables, sauf le texte d'`ID_MISMATCH`. #103 et #124 sont prolongées.*

**Contexte.** #179 fixe les rangs 1 à 18 du `PUT /api/v1/quizzes/:id`, mais pas leur répartition entre la route, le service et le dépôt. Le rang 4 (`:id` du chemin) précède les rangs 5 à 9 (corps), qui sont des contrôles de route, et suit les rangs 10 à 13, qui sont ceux du `POST` au service.

**Décision.** Choix de l'agent.
1. **Route** (`quiz-route.ts`) : `QuizRouteConfiguration` reçoit `uuidValidator`, branché par `src/index.ts`, comme `QuestionRouteConfiguration`. `findUpdateRefusal` juge dans l'ordre le chemin (rang 4), le corps non objet (5), l'`id` du corps puis `ID_MISMATCH` (6), puis les champs (7 à 9) par `findBodyRefusal` sur le corps privé de son `id`. Le `POST` passe lui aussi par `findBodyRefusal` (même ordre #10 et #101, mêmes messages, tests inchangés) ; `isJsonObject` en est exporté. `ID_MISMATCH` reprend le texte des thèmes et des questions.
2. **Service** : `updateQuiz(id, input)` suit les rangs 10 à 17 dans cet ordre (`validate` partagé avec `createQuiz`, quiz inconnu, question inconnue, identité, nom pris), puis écrit. La forme de l'`:id` est jugée une seconde fois par `getQuizById` (même validateur) : un contrôle de plus, sans effet observable, qui évite un `updateQuiz` sans garde pour un autre appelant. Identité : `stored.name === name` (casse comprise) et listes d'identifiants égales terme à terme.
3. **Dépôt** : `update(quiz)` écrit le nom, `last_updated_at`, supprime les liaisons et les réinsère dans une seule transaction (`insertLinks` partagé avec `insert`). `isNameTaken(name, exceptQuizId)` remplace `isNameTaken(name)` : une seule requête pour la création et la modification ; `createQuiz` passe l'identifiant qu'il vient de générer, que nul quiz ne porte.
4. Aucune migration, aucun `PRAGMA` ; `Allow` reste dérivé du catalogue des routes (`GET, PUT`).

- **Écartées** : juger le chemin au service seul (le rang 4 ne passerait plus avant le rang 5, jugé à la route) ; un `isNameTakenByAnother` à côté d'`isNameTaken` (deux requêtes à une clause près) ; un `exceptQuizId` optionnel (deux chemins de requête) ; relire le quiz après l'écriture pour répondre (la réponse se compose de ce qui vient d'être écrit) ; une garde sur la partie active (#176).

**Conséquences.**
- `DEBTS.md` : la ligne du `PUT` de quiz de « `PUT` des questions, body casté sans schéma » et celle d'US-008 sont soldées pour le `PUT` ; `createQuiz` et `updateQuiz` partagent la dette de signature trop large ; `NO_MORE_QUESTIONS` est atteignable depuis cette tranche (#176, sans garde).
- US-008 : `Allow` de `/api/v1/quizzes/:id` vaut `GET, PUT` ; le texte d'`ID_MISMATCH` est écrit. Aucun CA n'est ajouté, retiré ni renuméroté.
- Condition de réouverture : un `DELETE` de quiz (tranche 3 : `Allow` passe à `GET, PUT, DELETE`) ; un troisième appelant de `isNameTaken`.
- À challenger : (a) `createQuiz` passe un identifiant à `isNameTaken` qu'aucune règle n'exige : un générateur qui rendrait deux fois le même identifiant ferait lever la clé primaire au lieu de `409` (les tests du serveur assemblé, qui figeaient l'identifiant, ont dû en changer) ; (b) la forme de l'`:id` jugée à la route et au service ; (c) l'identité sensible à la casse du `PUT` (#179 b) ; (d) un `uuidValidator` qui accepterait tout n'est pas tué au hub réel (le service répond le même `INVALID_UUID`), seul l'ordre du chemin avant le corps le distingue, prouvé à la route.

---

## #182 — feat(quizzes): delete a quiz with its finished games — une transaction injectée, un port `QuizGames` que le dépôt de parties satisfait tel quel

*Tranche 3 de `JALON-preparer-ses-quiz.md`. Applique #175 (cascade par le code, une transaction) et #179 (ordre, `204`, corps ignoré) ; les choix ci-dessous ne sont pas observables. #103 et #180 sont prolongées.*

**Contexte.** #175 veut la garde `QUIZ_IN_USE`, la suppression des parties terminées, celle des liaisons et celle du quiz dans une seule transaction. Les parties sont dans les tables de `games/`, le quiz dans celles de `quizzes/` : une transaction ne peut s'écrire ni dans un dépôt seul (le dépôt de quiz lirait le schéma des parties et répéterait la définition de « partie active » de #117), ni dans le service sans une abstraction de la transaction (`better-sqlite3` est un détail de l'infrastructure).

**Décision.** Choix de l'agent.
1. **Transaction** : `common/` déclare `Transaction` (`run(work)`) ; `SqliteTransaction` (`infrastructure/`) l'adapte à `db.transaction`. `src/index.ts` l'injecte à `DefaultQuizService`. Les transactions propres aux dépôts (`update`, `delete` du quiz) s'imbriquent en point de sauvegarde : le dépôt reste atomique appelé seul.
2. **Port** : `quizzes/` déclare `QuizGames` (`hasActiveGameOf`, `deleteFinishedOf`), que `SqliteGameRepository` satisfait tel quel par ses deux méthodes nouvelles (`IS_ACTIVE` reste défini une fois, dans le dépôt de parties) ; `src/index.ts` lui passe le dépôt. Pas d'adaptateur : les noms sont ceux du port (contrairement à `RepositoriesQuestionUsage`, #180). `QuizRepository.delete(id)` supprime les liaisons puis le quiz.
3. **Service** : `deleteQuiz(id)` juge la forme et l'existence par `getQuizById` (`400`, `404`, hors de la transaction), puis, dans la transaction : garde `QuizInUseError`, parties terminées, quiz. La route traduit `QuizInUseError` en `403 QUIZ_IN_USE` (message du catalogue) ; `QUIZ_IN_USE` rejoint `error-codes.ts`.
4. **Corps ignoré** : `common/ignore-request-body.ts` donne au plugin du `DELETE` les parseurs qui jettent le corps (JSON et tout autre type) ; la route des parties l'utilise pour son `DELETE` (et `ignoreJsonBody` pour le démarrage), pour que `duplication:production` reste à zéro. Les routes des thèmes et des questions gardent leur mécanisme (`DEBTS.md`).
5. **Sync (#178)** : aucun code ; la lecture de la dernière partie après la cascade est prouvée au dépôt (`getLast` après `deleteFinishedOf`), non sur le hub assemblé (`DEBTS.md`).

- **Écartées** : une requête SQL sur `T_GAME_GAM` dans `SqliteQuizRepository` (couple `quizzes/` au schéma de `games/`, redéfinit la partie active) ; un `QuizRemoval` unique qui porterait garde et suppressions (la règle `QUIZ_IN_USE` quitterait le service) ; juger le `404` dans la transaction (aucun gain : `better-sqlite3` est synchrone et le hub un seul processus, #180) ; un adaptateur `RepositoryQuizGames` (renomme sans rien changer).

**Conséquences.**
- US-008 : `Allow` de `/api/v1/quizzes/:id` vaut `GET, PUT, DELETE` ; aucun CA n'est ajouté, retiré ni renuméroté (CA-36 à 42, US-010 CA-52 livrés).
- `DEBTS.md` : les lignes « US-008 : `DELETE` (CA-36 à 42) » et `T_QUIZ_QUESTION_QQN` sont soldées, la garde CA-52 sortie de la ligne d'US-010 ; deux dettes nouvelles (`Transaction` à un consommateur, deux méthodes de `GameRepository` à un consommateur) ; la dette du `415` d'un `Content-Type` vide couvre le `DELETE` des quiz.
- Condition de réouverture : un deuxième service qui écrit dans deux dépôts (`Transaction`), un deuxième consommateur de `hasActiveGameOf` ou `deleteFinishedOf`, US-013 (#175).
- À challenger : (a) `Transaction` dans `common/` pour un seul consommateur ; (b) `QuizGames` satisfait par le dépôt de parties sans adaptateur : un renommage d'une méthode du dépôt casse le port à la compilation, c'est voulu ; (c) le `404` jugé hors de la transaction.

---

## #183 — docs(specs): frame the game ambiance milestone on the hub — `game_started`, émis au démarrage, sans enchaîner sur la première question

*Jalon « ambiance de partie » (`JALON-ambiance-de-partie.md`) : US-010 CA-61 et CA-69 (nouveau). #162 est prolongée, #118 et #128 ne sont pas modifiées.*

**Contexte.** Le firmware attend un message pour l'écran de présentation de la partie (US-FW-019 CA-2, nom proposé `game_started`) ; aucun message du hub ne le porte : `POST /start` assigne les buzzers (CA-65) et répond, sans rien émettre (`DefaultGameService.startGame`). #162 avait gardé CA-61 repoussé parce qu'aucun client n'attendait un message de démarrage ; la condition de réouverture (un client prévenu du démarrage sans l'avoir demandé) est remplie par le buzzer. Le démarrage n'est atteignable que par `POST /start` : `PUT` et `PATCH` refusent `PENDING → OPEN` (#116), il n'y a donc pas de second chemin à couvrir.

**Décision.** Cadrage d'Olivier du 2026-12-06 (Q5, ses mots : le maître tient l'écran jusqu'au bouton), contrat écrit par l'agent.
1. `game_started` part à **chaque buzzer connecté**, avec ou sans participant, après l'écriture en base (statut `OPEN`, assignations) et avant la réponse du `POST`. Angular n'est pas destinataire : il lit la réponse de `/start`.
2. Il **n'enchaîne pas** sur la première question : le maître l'ouvre quand il veut par `trigger_title`, qui existe. Pas de durée en dur côté hub, pas de minuteur.
3. Il n'est **ni rejoué** (un buzzer qui se connecte après le démarrage reçoit `game_resumed`, US-019 CA-17) **ni envoyé** quand le démarrage est refusé (CA-62 à 64). Sans buzzer connecté, rien n'est envoyé et la réponse reste `200`.
4. CA-61 est réécrit : il vise `game_started`, non `game_state_sync` ; le sync à `/start` reste repoussé.

- **Écartées** : `game_state_sync` à `/start` (le firmware n'en lit pas le contenu, il lui faut un nom de quiz et deux nombres) ; enchaîner `question_title` après un délai du hub (le maître perd le rythme, Q5) ; rejouer `game_started` à la reconnexion (aucune demande, `game_resumed` existe) ; l'envoyer aussi à Angular (aucun besoin).

**Conséquences.**
- US-010 : CA-61 réécrit, CA-69 ajouté, format du message ; aucun CA renuméroté.
- `DEBTS.md` : la ligne CA-61 est reformulée ; « `game_started` rejoué » nouvelle dette.
- Condition de réouverture : un buzzer qui manque l'écran de présentation (le rejouer) ; un client qui lit un `game_state_sync` à `/start`.
- À challenger : (a) le message part avant la réponse du `POST` (un buzzer peut le recevoir avant qu'Angular lise la réponse) ; (b) le hub n'a pas de garde si le `send` d'un buzzer échoue : le démarrage reste acquis.

---

## #184 — docs(specs): frame the game ambiance milestone on the hub — le contenu de `game_started` : nom du quiz, nombre de questions, nombre de participants

*US-010 CA-69. #183 est prolongée.*

**Contexte.** US-FW-019 CA-2 lit `quiz_name` (texte non vide), `question_count` et `player_count` (entiers, au moins 1) ; son constat 1 propose que `player_count` compte les buzzers assignés. Le hub sait le nom du quiz (`quiz_id` de la partie) et le nombre de ses questions (US-008). Avec un seul CrowPanel, les buzzers assignés valent toujours 1 alors que la partie peut compter plusieurs participants.

**Décision.** Choix de l'agent faute de réponse contraire d'Olivier à la question posée dans la session : `player_count` est le **nombre de participants** de la partie (1 à 10, CA-8), non celui des buzzers assignés. Le message est `{ "type": "game_started", "quiz_name", "question_count", "player_count" }`, rien de plus (pas de nom de participant : voir #186).

- **Écartées** : les buzzers assignés (toujours 1 avec un seul CrowPanel, « 1 joueur » pour une famille de quatre) ; un thème ou un numéro de partie (le hub n'a ni l'un ni l'autre, US-FW-019 constat 3).

**Conséquences.**
- Le firmware (US-FW-019 constat 1) est à relire : son hypothèse « buzzers assignés » devient « participants ».
- À challenger : le hub lit le nom et le nombre de questions du quiz à chaque démarrage (une lecture de plus, au `POST /start`).

---

## #185 — docs(specs): frame the game ambiance milestone on the hub — le classement à la demande, seulement entre deux questions

*US-014 CA-1, 2, 4, 13. #119, #136 et #137 ne sont pas modifiées.*

**Contexte.** US-014 CA-2 autorise `trigger_intermediate_ranking` en pleine question (`QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`). Un buzzer armé verrait son écran de réponse remplacé ou ignorerait le message (US-FW-017 : ignoré quand il est armé) : le maître croirait avoir montré un classement que personne ne voit. Cadrage d'Olivier (Q4) : le classement est optionnel, **entre deux questions**, sur le bouton du maître.

**Décision.** Choix de l'agent faute de réponse contraire d'Olivier. `trigger_intermediate_ranking` est accepté en `OPEN` et `QUESTION_CLOSED` ; en `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED`, `PENDING`, `COMPLETED`, `IN_ERROR` ou sans partie active, l'admin reçoit `error` `INVALID_STATE`, rien n'est diffusé. Aucune transition d'état (CA-13). Le classement vient des scores persistés : en `OPEN` avant la première question, tous les participants à 0 (CA-5).

- **Écartées** : le CA-2 d'origine (diffusion en cours de question : un buzzer armé ignore le message) ; un état dédié (US-014 n'ajoute aucun état).

**Conséquences.**
- US-014 : CA-1, 2, 4, 13 réécrits, CA-15 repoussé (reprise après crash) ; aucun CA renuméroté.
- Condition de réouverture : un maître qui veut montrer le classement pendant une question (le firmware devrait l'accepter armé).
- À challenger : en `OPEN`, après `trigger_next_question`, le classement montre les scores de la question qui vient de se fermer, ce qui est voulu.

---

## #186 — docs(specs): frame the game ambiance milestone on the hub — chaque ligne du classement porte `buzzer_username`

*US-014 CA-3, 10, 12 et format. #136 et #118 sont prolongées.*

**Contexte.** Le cadrage (Q6) veut un podium plus la ligne du buzzer s'il est hors podium. Or aucun message ne dit au buzzer quel participant il est : noms libres (US-010 CA-9), buzzers assignés par ordre de connexion (CA-65), `game_resumed` sans nom (US-019 CA-18). `RankedParticipant` (`ranking.ts`) ne porte pas `participant_order`, contrairement au format d'US-014 CA-3. Le hub sait déjà, par participant, le `username` du buzzer assigné (`buzzer_username`, US-010 CA-68, `game_state_sync` US-019 CA-14) ; le buzzer connaît son `username` par `auth_success` (US-009 CA-6).

**Décision.** Choix d'Olivier (2026-12-06, carte de la session de cadrage firmware : « `buzzer_username` par ligne »), qui remplace la recommandation de l'agent (`your_participant_order` par buzzer). Chaque ligne de `intermediate_ranking` porte `participant_order` (US-014 CA-3) et `buzzer_username`, le username du buzzer assigné au participant, `null` pour un participant sans buzzer. Le message est **identique** pour les buzzers et Angular (CA-12 retrouve son sens d'origine). Un buzzer reconnaît sa ligne en comparant `buzzer_username` à son `username`, y compris après une reconnexion. `game_completed` et `question_result_summary` ne changent pas (lot B).

- **Écartées** : `your_participant_order` par buzzer (recommandation de l'agent : un envoi par buzzer, un message différent de celui d'Angular) ; le nom du participant dans `game_started` (perdu à la reconnexion, le hub ne le rejoue pas) ; le seul podium sans la ligne du buzzer ; `participant_order` ajouté à `RankedParticipant` (changerait `game_completed` et le résumé, hors jalon).

**Conséquences.**
- Le firmware (US-FW-017, US-FW-009 CA-2) lit `buzzer_username` : son constat « reconnaissance de la ligne du joueur » est soldé côté contrat.
- `DEBTS.md` : les usernames des autres joueurs sont visibles de chaque buzzer ; `participant_order` et `buzzer_username` dans `game_completed` et `question_result_summary`, au lot B.
- À challenger : le hub résout un username par participant à chaque classement (`BuzzerUsernames.usernameOf`, déjà utilisé par le sync) ; un buzzer assigné puis déconnecté garde sa ligne.

---

## #187 — docs(specs): frame the game ambiance milestone on the hub — `PATCH /games/:id` : le statut seul vers `COMPLETED`

*US-010 CA-36, 42, 43 ; `DEBTS.md`. #116 est appliquée, #157 et #159 ne sont pas modifiées.*

**Contexte.** `PUT` et `PATCH` d'une partie (CA-22 à 46) ne sont pas livrés : une partie ne devient `COMPLETED` que par le pilotage en direct, et les smokes d'Angular fabriquent leurs parties terminées en écrivant le statut dans la base jetable. Le cadrage (Q7) retient CA-36 en première tranche de code, contre la recommandation de l'agent du cadrage de le laisser en dette.

**Décision.** Choix d'Olivier (2026-12-06) pour la tranche ; le périmètre est de l'agent.
1. `PATCH /api/v1/games/:id` livre CA-36, 42, 43 (amendé), 44, 45, 46 : le statut seul, `OPEN → COMPLETED`. `PENDING → OPEN` : `422 INVALID_TRANSITION` (#116).
2. CA-37 à 41 (participants individuels, `quiz_id`) et le `PUT` (CA-22 à 35) restent repoussés ; `participants` et `quiz_id` répondent `400 UNKNOWN_FIELDS` d'ici là.
3. Constats reportés d'office (aucun client n'envoie `PATCH`) : une partie en `QUESTION_*` n'a pas de transition vers `COMPLETED` (machine à états : `OPEN → COMPLETED` seulement) : `422 INVALID_TRANSITION` ; aucun message WebSocket n'est émis (US-010 § Périmètre), `game_completed` n'est donc pas envoyé ; le pilote relit le statut en base, la partie n'est plus pilotée.

- **Écartées** : la dette seule (recommandation du cadrage, écartée par Olivier) ; le `PATCH` complet (CA-37 à 41 : aucun client en a besoin) ; émettre `game_completed` au `PATCH` (lot B).

**Conséquences.**
- `Allow` de `/api/v1/games/:id` : `GET, PATCH, DELETE`. `DEBTS.md` : la ligne « US-010 : `PUT` et `PATCH` » est reformulée.
- Condition de réouverture : un maître qui veut terminer une partie en pleine question ; le `PUT` ; la modification d'un participant.
- À challenger : (a) `PATCH` refusé en pleine question ; (b) aucun message émis : les buzzers ne savent pas que la partie est finie.

---

## #188 — docs(specs): frame the game ambiance milestone on the hub — l'ordre des tranches, les smokes et les repoussés

*`JALON-ambiance-de-partie.md` § 3 et 4 ; `DEBTS.md`.*

**Contexte.** Cadrage d'Olivier (Q7) : hub d'abord pour le contrat des messages, puis Angular et firmware en parallèle ; le test de la sync après `DELETE` (#178) hors lot.

**Décision.** Tranches du hub : 1 cette session ; 2 `feat(games): update a game with PATCH` ; 3 `feat(websocket): announce the game start to the buzzers` ; 4 `feat(websocket): send the intermediate ranking on demand` ; hors lot `test(websocket): read the admin sync after a quiz or game delete` (#178). **Smoke : non** aux tranches 2 à 4 (REST et WebSocket prouvés sur le serveur assemblé), à confirmer au temps (b) de chacune ; Angular et firmware gardent le leur. Les tranches 3 et 4 précèdent les boutons d'Angular et les écrans du firmware.

- **Écartées** : un smoke hub par tranche (le serveur assemblé le prouve) ; livrer `game_end` (lot B) ou les médias (lot C) dans ce jalon.

**Conséquences.**
- `DEBTS.md` : section « jalon (`JALON-ambiance-de-partie.md`) » avec les repoussés du § 4.
- Condition de réouverture : un message que le serveur assemblé ne prouve pas (un vrai ESP32).
- À challenger : (a) le test de #178 ne doit introduire aucun code de production ; s'il en demandait, son type changerait.

---

## #189 — feat(games): update a game with PATCH

*US-010 CA-36, 42 à 46 ; `JALON-ambiance-de-partie.md` § 3 et 5 ; `DEBTS.md`. #116, #157 et #187 sont appliquées, non modifiées.*

**Contexte.** La tranche 2 du jalon livre `PATCH /api/v1/games/:id` (#187). Le CDC fixe les transitions et les codes (CA-36, 42 à 46) mais pas l'ordre des contrôles, ni le sort d'un corps sans `status`, ni celui d'une valeur de statut qui n'est pas `COMPLETED`.

**Décision.** Le plus simple, hors partie jouée (aucun message ni état de partie ne change).
1. Ordre : limite, authentification, rôle ; `415` ; `400 INVALID_UUID` ; corps (`INVALID_BODY`, `status` mal typé, champ inconnu, `status` absent : `VALIDATION_ERROR`) ; `404 NOT_FOUND` ; `422 INVALID_TRANSITION`. C'est l'ordre du `PUT` des quiz et des questions ; l'identifiant est jugé à la route (`GameRouteConfiguration.uuidValidator`, comme `QuizRouteConfiguration`).
2. `UNKNOWN_FIELDS` précède `status` absent : un corps `participants` ou `quiz_id` seul répond `UNKNOWN_FIELDS` (CA-43, #187). Pour cela `BodyField` reçoit `optional` (jugé pour son type, jamais manquant) et la route juge l'absence de `status` après.
3. `status` est une chaîne quelconque transmise au service ; seule `OPEN → COMPLETED` passe, tout le reste (valeur inconnue comprise) répond `422 INVALID_TRANSITION`. `{}` et `{ "status": null }` : `400 VALIDATION_ERROR`.
4. `DefaultGameService.updateGame(id, { status })` ; l'écriture passe par `GameRepository.transition` (déjà implémentée par `SqliteGameRepository` pour le pilote, signature reprise telle quelle : pas de seconde requête SQL) avec la date de l'horloge injectée. Réponse : la partie sous la forme de `GET`.
5. `PATCH /api/v1/games/` (segment vide) : `400 INVALID_UUID` (`415` sans type JSON), comme le `DELETE` (#157) ; `POST` et `PUT` y restent `405`, `Allow: GET, PATCH, DELETE`.
6. Le contrôle du JALON § 5 est un test du hub assemblé : après le `PATCH`, rien n'est envoyé et le pilote refuse un contrôle du maître. Le CDC le décrit (#187), donc il est figé.

- **Écartées** : une méthode `complete(id, date)` dédiée du dépôt (doublon de `transition`) ; `status` inconnu en `400 VALIDATION_ERROR` (demande une liste de statuts à la route, le CDC ne la dit pas) ; `{}` en `200` sans effet (le CDC ne dit pas ce qu'un `PATCH` vide fait) ; juger le corps avant l'identifiant (contraire à l'ordre existant).

**Conséquences.**
- `Allow` de `/api/v1/games/:id` : `GET, PATCH, DELETE`. US-010 : section « Modification partielle — constats reportés », `Allow`, tableau des ressources. `error-codes.md` : aucun code nouveau.
- `GameRepository` porte `transition` en plus de `GamePilotRepository` : deux ports, une implémentation.
- Condition de réouverture : CA-37 à 41 ou le `PUT` (corps plus riche) ; un statut inconnu à distinguer d'un statut interdit.
- À challenger : (a) valeur de statut inconnue en `422` ; (b) `{}` refusé ; (c) `transition` partagé par deux ports ; (d) `UNKNOWN_FIELDS` avant `status` absent ; (e) test du pilote ajouté dans `abandoned-game-hub.test.ts` pour réutiliser son décor (jscpd).

---

## #190 — feat(websocket): announce the game start to the buzzers

*US-010 CA-61 (réécrit) et CA-69 ; `JALON-ambiance-de-partie.md` § 3 ; `DEBTS.md`. #183 et #184 sont appliquées, non modifiées.*

**Contexte.** La tranche 3 du jalon livre `game_started` (#183, #184). Le CDC fixe les destinataires, le contenu et le moment (après l'écriture, avant la réponse) ; il ne dit ni où vit le contrat du message dans le code, ni ce qu'un échec d'envoi à un buzzer fait au démarrage.

**Décision.** Le plus simple, sans dossier nouveau.
1. `DefaultGameService.startGame` reçoit deux ports minces de `games/` : `QuizSummaries` (nom et nombre de questions du quiz, adapté sur `QuizRepository` : `QuizRepositoryQuizSummaries`) et `GameStartAnnouncer` (`announce({ quiz_name, question_count, player_count })`, adapté sur `ConnectionRegistry.players()` : `ConnectionRegistryGameStartAnnouncer`, qui ajoute `type: "game_started"`). Les deux sont injectés depuis `index.ts` et `test-support/assembled-hub.ts`.
2. `player_count` est `game.participants.length`. Le résumé du quiz est lu avant l'écriture, le message part juste après `gameRepository.start` et avant le `return`.
3. Un `send` qui échoue sur un buzzer est avalé par l'adaptateur, buzzer par buzzer : le démarrage, déjà écrit en base, répond `200` et les autres buzzers sont prévenus. Rien n'est journalisé (dette).
4. `QuizSummaries.summaryOf` lève `NotFoundError` pour un quiz absent ; le cas est inatteignable pour une partie stockée (clé étrangère) et n'est prouvé qu'au niveau de l'adaptateur.
5. `src/index.test.ts` (le hub lancé en processus fils) ne lit plus `game_started` dans les boîtes de réception de ses buzzers : ce n'est pas son objet, le serveur assemblé le prouve.

- **Écartées** : un seul port qui lit et émet (deux raisons de changer) ; faire échouer le démarrage quand un `send` échoue (il est acquis en base, le maître relirait un `422`) ; émettre depuis `ws-route.ts` par un rappel de `onGameStatusChange` (CA-61 d'origine : la couche WebSocket n'a pas le nom du quiz) ; un test de l'ordre « message lu avant la réponse du `POST` » (`server.inject` n'a pas de réseau entre les deux : l'ordre est prouvé sur le service par l'ordre des appels).

**Conséquences.**
- US-010 : CA-61 et CA-69 déjà rédigés, aucun changement. `JALON-ambiance-de-partie.md` : tranche 3 livrée.
- `DEBTS.md` : ligne CA-61 soldée en partie, `game_started` rejoué reste dette, un envoi en échec non journalisé est une dette nouvelle.
- Condition de réouverture : un buzzer qui manque l'écran de présentation (journaliser ou rejouer) ; un client qui lit un `game_state_sync` à `/start`.
- À challenger : (a) `send` en échec avalé sans trace ; (b) message envoyé avant que le `POST` réponde ; (c) deux ports pour une seule raison métier ; (d) `index.test.ts` qui filtre `game_started`.

---

## #191 — feat(websocket): send the intermediate ranking on demand

*US-014 CA-1 à 14 et 16 à 21 ; `JALON-ambiance-de-partie.md` § 3 (tranche 4) ; `DEBTS.md`. #185 et #186 sont appliquées, non modifiées.*

**Contexte.** La tranche 4 livre `trigger_intermediate_ranking` et `intermediate_ranking`. Le CDC fixe l'émetteur, les états, les destinataires, le contenu et le journal ; il ne dit ni où le calcul vit, ni ce qu'un nom d'utilisateur illisible fait du message.

**Décision.** Le plus simple, sans dossier ni port nouveau.
1. `GamePilot.intermediateRanking()` (asynchrone : les usernames se lisent par `BuzzerUsernames`) lit l'état et les scores de la base, n'écrit rien, et rend `ranked` (partie, statut, lignes) ou `invalid_state` hors `OPEN` et `QUESTION_CLOSED`.
2. `ranking.ts` expose `placeParticipants` (rang et ordre conservés) dont `rankParticipants` reste le résultat sans ordre : `game_completed` et `question_result_summary` ne changent pas (#186).
3. `ws-route.ts` diffuse par `sendToBuzzersAnd` (tous les buzzers connectés, avec ou sans siège, et l'admin émetteur) : pas de port de diffusion, une seule diffusion ne justifie pas un adaptateur (YAGNI), contrairement à `game_started` qui part du service REST. `SENDER_BY_TYPE` donne le type à l'admin ; un buzzer est ignoré en `not_permitted_for_role`.
4. `WsEventReporter.intermediateRankingRequested` journalise `GAME_INTERMEDIATE_RANKING_REQUESTED` en INFO après le calcul, jamais sur un refus.
5. Un rejet du pilote suit le chemin commun : `internalError` et fermeture `1011` de l'admin, rien n'est diffusé.

- **Écartées** : un port `IntermediateRankingAnnouncer` sur le modèle de `game_started` (un seul appelant, déjà dans la couche WebSocket) ; calculer le classement dans la route (la règle métier vit dans `games/`) ; élargir `RankedParticipant` avec l'ordre (changerait `game_completed`, #186).

**Conséquences.**
- US-014 : aucun CA modifié. `DEBTS.md` : ligne US-014 réduite à CA-15, deux dettes nouvelles. `JALON-ambiance-de-partie.md` : tranche 4 livrée.
- Condition de réouverture : une seconde diffusion du même message (port), un buzzer supprimé en pleine partie.
- À challenger : (a) pas de port de diffusion ; (b) `usernameOf` en échec ferme le maître en `1011` ; (c) tests assemblés dans `game-state-sync-hub.test.ts` ; (d) `trigger_intermediate_ranking` accepté deux fois de suite, sans limite.

---

## #192 — docs(specs): frame the images and sounds milestone on the hub

*`JALON-images-et-sons.md` ; US-016, 017, 018 ; `DEBTS.md` (lot C). Choix d'Olivier, 2026-12-06 (cartes de la session de cadrage).*

**Contexte.** Le jalon « ambiance » repoussait les médias (lot C) après l'arrivée des CrowPanel Advanced. Olivier juge les images et les sons comme le principal trou avant une partie complète. Le Basic reste le seul matériel (partition 2 Mo sans OTA, flash 71 %).

**Décision.** Ordre : sons système (US-018, messages seuls, rien à stocker), puis upload et `question_media` (US-016), puis jingles (US-017). Le jalon tient sur le Basic.
- **Écartées** : images d'abord (stockage et décodeur d'image avant d'avoir un son) ; un seul jalon sans ordre.

**Conséquences.** `DEBTS.md` : le lot C n'est plus repoussé après les Advanced ; sa réouverture devient le jalon. US-016, 017, 018 : ligne de dette « tous les CA » à réduire tranche par tranche.

## #193 — Un fichier média se récupère par URL HTTP avec le jeton du buzzer

*US-016 (service des fichiers, `question_media`), US-017 CA-29 ; choix d'Olivier, 2026-12-06.*

**Contexte.** `VISION.md` : messages WebSocket légers, sons volumineux préchargés. US-017 CA-29 dit seulement « requête HTTP GET ».

**Décision.** `question_media` et `play_sound_url` portent une URL du hub ; le buzzer fait un `GET` avec son jeton `Bearer` (même authentification que le reste). Le hub gagne une route de service des fichiers protégée. Rien n'est stocké en flash par le buzzer, et aucun contenu ne passe par le WebSocket.
- **Écartées** : route ouverte sur le réseau local (fichiers lisibles par tout client du WiFi) ; base64 dans le message (messages lourds, mémoire du buzzer).

**Conséquences.** Le rôle `buzzer` doit pouvoir lire les fichiers, ce que ne dit pas encore `AUTHENTIFICATION.md` : à trancher à la tranche 4. Le jeton expire (US-021) : un téléchargement long peut échouer, à gérer côté firmware.
- À challenger : la forme exacte de l'URL (`SERVER_BASE_URL`, `CONVENTIONS-TECHNIQUES.md` l. 183) et le message `question_media`, non rédigés.

## #194 — L'upload n'accepte que jpeg et wav

*US-016 CA-1, 2, 9, 10 ; US-017 CA-1, 7 ; choix d'Olivier, 2026-12-06.*

**Contexte.** US-016 accepte jpeg, png, gif, webp (image) et mp3, wav, ogg (audio), 10 Mo. Un ESP32-S3 avec 2 Mo de flash ne décode pas tout cela.

**Décision.** Le hub accepte `image/jpeg` et `audio/wav` seulement ; tout autre type répond `400 INVALID_MEDIA_TYPE`. Pas de conversion côté hub (aucune dépendance native). La taille maximale (10 Mo aujourd'hui) est à réduire quand le cadrage firmware donnera son budget mémoire ; résolution et débit du wav ne sont pas vérifiés par le hub.
- **Écartées** : CDC tel quel (décodage de six formats sur le buzzer) ; conversion à l'upload (sharp, ffmpeg).

**Conséquences.** Les CA d'US-016 et d'US-017 sont amendés à la tranche qui les livre, pas avant. L'upload d'un mp3 par Angular échoue : l'interface doit le dire (cadrage Angular).
- À challenger : jpeg progressif ou non, taille maximale.

## #195 — Sons système : constats reportés d'office

*US-018 CA-7 et CA-8 ; `DEBTS.md`.*

**Contexte.** CA-7 envoie `GAME_START` « à la transition vers `OPEN` (démarrage) », au même moment que `game_started` (#183). CA-8 envoie `GAME_END` « à la transition vers `COMPLETED` », or `PATCH` vers `COMPLETED` n'émet rien (#187). Cas rares sans client qui les envoie aujourd'hui.

**Décision.** Le plus simple, écrit tel quel. `GAME_START` part juste après `game_started`, au `POST /start`. `GAME_END` part avec `game_completed` (pilotage en direct) ; un `PATCH` ne joue aucun son.

**Conséquences.** Aucun CA modifié. Réouverture : un maître qui termine par `PATCH` et veut le son.
- À challenger : l'ordre `game_started` puis son ; `play_system_sound` partagé entre WebSocket et REST (même problème que le `send` avalé de #190).

---

## #196 — feat(websocket): play system sounds on the buzzers on game events

*US-018 CA-1 à 9 ; `JALON-images-et-sons.md` (tranche 2) ; #195 appliquée telle quelle ; `DEBTS.md`.*

**Contexte.** Le CDC envoie `play_system_sound` « simultanément » au message de l'événement. Une socket n'envoie que dans l'ordre : « simultanément » ne se prouve qu'en ordre sur une même connexion. CA-4 et CA-5 disent `correct: true` / `correct: false` du `question_result` ; en SPEED, tout participant dont le buzzer est connecté reçoit un résultat, buzzé ou non.

**Décision.** Le plus simple, un module `websocket/system-sounds.ts` (le registre et le `WsEventReporter`), sans port nouveau.
1. Le son suit toujours le message de l'événement, sur la même connexion, aux buzzers seulement (jamais à l'admin) : `buzz_accepted` puis `BUZZ_PRESSED` ; `buzz_locked` puis `BUZZ_LOCKED` aux autres buzzers ; `buzz_invalidated` puis `BUZZ_INVALIDATED` ; `timer_end` puis `TIMER_END` (MCQ et SPEED, avant les résultats SPEED) ; chaque `question_result` puis `CORRECT_ANSWER` ou `WRONG_ANSWER` selon `correct` ; `game_started` puis `GAME_START` ; `game_completed` puis `GAME_END`. Un buzzer sans participant reçoit les sons de diffusion, pas ceux d'un résultat.
2. CA-5 appliqué à la lettre : en SPEED, un buzzer qui n'a pas buzzé, ou dont le buzz a été invalidé, reçoit `question_result` avec `correct: false` puis `WRONG_ANSWER`, même quand un autre a gagné ou que le chrono a expiré sans bonne réponse (`TIMER_END` précède alors `WRONG_ANSWER`).
3. Journal : `SYSTEM_SOUND_SENT` (INFO, `sound_id`, `trigger: "auto"`, `targets_reached`) par envoi ; `SYSTEM_SOUND_NO_TARGETS` (INFO) quand nul buzzer cible n'est connecté, y compris pour le résultat d'un participant dont le buzzer est parti ; `SYSTEM_SOUND_SEND_FAILED` (WARN, `sound_id`, `username`, `error`) par socket qui lève, sans propagation : les autres cibles reçoivent leur son, l'événement métier est déjà parti. `targets_reached` compte les envois réussis (0 possible, avec `SENT`).
4. Le catalogue du code ne porte que les huit identifiants de cette tranche ; `WAITING` et `SUSPENSE` entrent avec `trigger_system_sound` (CA-10 à 16), qui valide un `sound_id` reçu.
- **Écartées** : le son avant le message (le buzzer jouerait un son sans savoir pourquoi) ; un seul message portant le son (change `buzz_accepted` & co, contrat du firmware) ; `WRONG_ANSWER` aux seuls buzzers qui ont buzzé en SPEED (écart au CA-5, à trancher avec Olivier) ; un son à l'admin ; un module par événement.

**Conséquences.** Un son de plus par buzzer et par événement : les tests qui comptent les messages d'un buzzer l'attendent. Rien n'est rejoué à un buzzer qui se connecte après l'événement. Le jeton, le schéma SQL et les messages métier ne changent pas.
- À challenger : (a) CA-5 en SPEED, un buzzer qui n'a pas buzzé entend `WRONG_ANSWER` (et `CORRECT_ANSWER` n'est jamais joué à un perdant) ; (b) l'ordre message puis son ; (c) `NO_TARGETS` journalisé à chaque résultat d'un participant sans buzzer connecté (bruit possible) ; (d) `SENT` avec `targets_reached: 0` quand toutes les sockets lèvent ; (e) catalogue à huit identifiants.

---

## #197 — feat(websocket): play a system sound on the master's request

*US-018 CA-10 à 16, 19 ; `JALON-images-et-sons.md` (tranche 3) ; #195 et #196 ; décision #10 ; `DEBTS.md`.*

**Contexte.** `trigger_system_sound` (admin vers hub) fait jouer un son du catalogue aux buzzers. Le CDC dit « ignoré silencieusement » d'un client non authentifié (CA-16, CA-19), or le hub ferme la connexion de tout premier message qui n'est pas un `auth` valide en `4001` (US-009 CA-10 et CA-11, #129). Il ne dit pas quoi répondre à un `targets` qui n'est pas un tableau de chaînes, ni quoi faire d'un doublon, de l'admin ou d'un inconnu dans `targets`, ni si l'état de la partie compte, ni si l'admin reçoit un retour.

**Décision.** Le plus simple, écrit tel quel.
1. **CA-16 et CA-19 s'alignent sur US-009** : la connexion est fermée en `4001`, comportement actuel, sans code de plus. Aucun client n'envoie un message de jeu avant de s'authentifier. US-018 est amendée.
2. **`targets`** : absent ou `[]`, tous les buzzers connectés ; sinon un tableau de chaînes. Tout autre type, ou un élément qui n'est pas une chaîne, répond `error` `INVALID_MESSAGE`, message `Missing or invalid field: targets.`, à l'admin émetteur seul. Un doublon ne produit qu'un envoi par buzzer. Le username de l'admin, ou un username inconnu, vaut « non connecté » (CA-14) : `WARN SYSTEM_SOUND_TARGET_NOT_CONNECTED` une fois par username, les autres cibles reçoivent le son.
3. **Ordre des refus** (#10, type d'abord) : `sound_id` d'un autre type que chaîne, puis `targets` mal formé, puis `sound_id` absent ou vide, puis `sound_id` hors catalogue (`UNKNOWN_SYSTEM_SOUND`, `Unknown system sound identifier.`). `INVALID_MESSAGE` pour `sound_id` : `Missing or invalid field: sound_id.`. Les erreurs ne vont qu'à l'admin émetteur.
4. **Aucune restriction d'état de partie** et aucun retour à l'admin en cas de succès. Le son part sans message d'événement avant lui (#196 point 1 ne s'applique pas).
5. **Journal** : `SYSTEM_SOUND_SENT` (`trigger: "manual"`, `targets_reached`) ; `SYSTEM_SOUND_NO_TARGETS` (manual) quand aucun buzzer cible n'est connecté, après les `WARN` des cibles absentes ; échec d'envoi sur une socket comme en automatique (`SEND_FAILED`, sans propagation). Les envois automatiques ne changent pas.
6. **Catalogue à dix identifiants** (`WAITING` et `SUSPENSE` entrent, #196 point 4), un seul endroit : `system-sounds.ts`.
7. **Mise en oeuvre.** `SystemSounds.requested(soundId, usernames)` réutilise l'envoi et le journal de `play` ; `parseSoundRequest` (même fichier) valide les champs ; `INVALID_MESSAGE` et `UNKNOWN_SYSTEM_SOUND` entrent dans `error-codes.ts`. Le classifieur `incoming-message.ts` ne transmettait que `value` : le verdict `accepted` porte désormais `value`, `sound_id` et `targets` (`AcceptedFields`), et chaque traitement reçoit le verdict (choix d'implémentation non observable). CA-15 (buzzer émetteur) n'a pas de code : `trigger_system_sound` n'a que l'admin pour émetteur, le mécanisme `not_permitted_for_role` fait le reste.
- **Écartées** : « ignorer sans fermer » un client non authentifié (change US-009 et un comportement livré) ; ignorer silencieusement un `targets` mal formé (le maître ne saurait pas que son son n'est pas parti) ; refuser un `targets` qui nomme l'admin ; un accusé de succès à l'admin (aucun CA) ; un ciblage partagé avec `SystemSounds.toBuzzers` (critère différent, voir `DEBTS.md`).

**Conséquences.** Un `targets` dont tous les usernames sont absents journalise `NO_TARGETS` et répond rien à l'admin : il ne sait pas que le son n'est pas parti. Angular doit lire `connected_buzzers` de `game_state_sync`. Le jeton, le schéma SQL et les messages métier ne changent pas.
- À challenger : (a) CA-16 et CA-19 : `4001` au lieu de « ignoré » ; (b) `targets` mal formé répond `INVALID_MESSAGE` (CDC muet) ; (c) l'ordre des refus (type avant manquant) ; (d) pas d'accusé à l'admin quand aucune cible n'est connectée ; (e) aucune restriction d'état de partie : `WAITING` ou `SUSPENSE` peut être joué en pleine question ; (f) `AcceptedFields` porte trois champs pour tous les messages.

---

## #198 — feat(questions): upload and delete the media of a question

*US-016 CA-1 à 30 ; `JALON-images-et-sons.md` (tranche 4) ; #193, #194 ; décisions #10, #11, #82, #92 ; `DEBTS.md`.*

**Contexte.** Le CDC d'US-016 est écrit pour Express : `multer`, `express.static`, `415 UNSUPPORTED_MEDIA_TYPE`. Le hub est Fastify, et répond `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` (corps natif, #11) sur ses routes à corps. #194 réduit les formats à jpeg et wav. CA-24 suppose un `PATCH` qui accepte `image_path: null` : le hub n'en a pas (`405`), et le `PUT` refuse `image_path` et `audio_path` en `UNKNOWN_FIELDS` (US-005 CA-43). Le CDC ne dit rien de l'ordre des parties, d'un second fichier, ni de l'ordre des contrôles. Aucun trou ne touche la partie jouée.

**Décision.** Le plus simple, écrit tel quel dans US-016.
1. **`@fastify/multipart`** remplace `multer` : seule dépendance ajoutée. Le service des fichiers (`express.static`) est la tranche 5, hors de cette tranche.
2. **CA-14 : `415 FST_ERR_CTP_INVALID_MEDIA_TYPE`** natif, pour tout `Content-Type` qui n'est pas `multipart/form-data` avec un `boundary` (absent compris), après `401` et `403`. Le `charset` n'est pas jugé. `SECURITE-TRANSVERSALE.md` et `error-codes.md` le disent.
3. **Formats par les octets** : `image` accepte un JPEG (`FF D8 FF`, `image/jpeg`, stocké `.jpg`), `audio` un WAV (`RIFF`, 4 octets, `WAVE` ; `audio/wav`, stocké `.wav`). Le type annoncé par la partie `file` et les octets doivent tous deux correspondre au `type`, sinon `400 INVALID_MEDIA_TYPE` ; ni l'extension envoyée ni le nom du fichier ne servent. CA-1, 2, 9 et 10 sont amendés, la table des MIME aussi.
4. **Pas de `PATCH`** : CA-24 est sans objet. La suppression physique vit dans `MediaService.remove`, partagé par `DELETE …/media/:type` et prêt pour un `PATCH` ou `PUT` futur. Pas de code spéculatif.
5. **Parties** : ordre libre (`type` après `file` accepté) ; un seul `file` (un second : `400 VALIDATION_ERROR`) ; `type` répété : `400 VALIDATION_ERROR` ; champ inconnu ignoré ; `file` sans nom de fichier ou `type` envoyé comme fichier : « absent ».
6. **Ordre** : `429`, `401`, `403`, `415`, `INVALID_UUID` (avant la lecture du corps), puis `413` (pendant la lecture), `VALIDATION_ERROR` (`type` faux ou répété avant `type` absent avant `file` absent, #10), `INVALID_MEDIA_TYPE`, `404`. `DELETE` : corps ignoré (#82), `401`, `403`, `INVALID_UUID`, `VALIDATION_ERROR` (`:type`), `404`.
7. **Stockage** : `uploads/questions/<question_uuid>-<type>.<ext>`, relatif au répertoire de travail du hub (comme `SQLITE_DB_PATH`), créé au démarrage par `DiskMediaStorage` (port `MediaStorage` dans `common/`, adaptateur dans `infrastructure/`, câblage dans `index.ts`) ; `/uploads` dans `.gitignore`. Chemin stocké et retourné : `/uploads/questions/<nom>`. Taille maximale 10 Mo : `413 FILE_TOO_LARGE`, rien d'écrit.
8. **Remplacement** : l'ancien fichier est supprimé avant l'écriture du nouveau ; un échec de suppression est un `WARN` `MEDIA_DELETE_FILE_ERROR` et l'upload continue. Une suppression de média procède de même (chemin remis à `null`, `MEDIA_DELETED` émis, `WARN` en plus). `last_updated_at` de la question est renouvelé par un upload et par une suppression.
9. **Journal** (objets pino, clé `event`) : `MEDIA_UPLOADED` (premier fichier), `MEDIA_REPLACED` (au lieu de `MEDIA_UPLOADED` quand un fichier existait), `MEDIA_DELETED`, `MEDIA_DELETE_FILE_ERROR` (WARN).
10. **Mise en oeuvre.** `DefaultMediaService` (horloge, `QuestionRepository`, `MediaStorage`, `MediaReporter`) ; `MediaReporter` et `PinoMediaReporter` dans `questions/` (comme le reporter WebSocket dans `websocket/`, aucun dossier de plus sous `src/`) ; `SqliteQuestionRepository.update` écrit aussi `image_path` et `audio_path` (le `PUT` les conserve, il copie la question existante) ; les routes vivent dans `question-media-route.ts`, enregistré par `question-route.ts` (hooks d'authentification hérités), deux plugins (upload avec `multipart`, suppression qui ignore le corps), chacun avec son gestionnaire d'erreur qui laisse au gestionnaire hérité le `415` natif et le `429`. `QuestionRouteConfiguration` porte `mediaService`. `INVALID_MEDIA_TYPE` et `FILE_TOO_LARGE` entrent dans `error-codes.ts`.
- **Écartées** : `multer` ou un pont Express ; une détection par bibliothèque (`file-type`, dépendance de plus) ; juger l'extension ou le seul type annoncé ; un `PATCH` pour CA-24 (hors périmètre) ; ignorer le second `file` en silence ; un `404` de la question avant les contrôles de champs (#26 va dans l'autre sens pour le `PUT`, on suit le `PUT`) ; écrire le nouveau fichier avant de supprimer l'ancien (même nom : la suppression effacerait le nouveau) ; un dossier `uploads/` du côté de la base ; un module `media/` sous `src/` (aucune décision de couche).

**Conséquences.** Les seize tests de démarrage qui listaient le répertoire de travail du hub ignorent `uploads`, que le hub crée toujours. Le jeton, le schéma SQL et les messages WebSocket ne changent pas. Supprimer une question laisse ses fichiers (`DEBTS.md`). Rien n'est servi : un client ne peut pas lire les fichiers avant la tranche 5.
- À challenger : (a) CA-14 en `FST_ERR_CTP_INVALID_MEDIA_TYPE` au lieu de `UNSUPPORTED_MEDIA_TYPE` ; (b) octets magiques et type annoncé requis ensemble (un client qui annonce `application/octet-stream` pour un vrai JPEG est refusé) ; (c) CA-24 sans objet ; (d) un second `file` ou un `type` répété en `400` ; (e) `413` avant les erreurs de champs, `INVALID_UUID` avant le corps ; (f) `MEDIA_REPLACED` à la place de `MEDIA_UPLOADED`, `MEDIA_DELETED` même si le fichier n'a pas pu être supprimé ; (g) `last_updated_at` renouvelé par un upload et une suppression ; (h) répertoire `uploads/` relatif au répertoire de travail, sans variable d'environnement ; (i) lecture en mémoire et remplacement non atomique ; (j) le `404` d'une question sans ce média porte un message propre.

---

## #199 — docs(specs): specify announcing the media of a question to the buzzers

*US-016 CA-31 à 52, Périmètre ; `JALON-images-et-sons.md` (tranche 5) ; #193, #194, #197, #198 ; décisions #1, #10, #35 ; `AUTHENTIFICATION.md`, `SECURITE-TRANSVERSALE.md`, `CONVENTIONS-TECHNIQUES.md`, `error-codes.md` ; `DEBTS.md`. Firmware : décision #63, US-FW-020 CA-1 à 10, US-FW-021 CA-7.*

**Contexte.** US-016 est livrée (#198) : `image_path` et `audio_path` se renseignent, mais le hub ne sert aucun fichier et n'annonce rien aux buzzers. #193 fixe le moyen (URL HTTP, jeton du buzzer) sans rédiger ni le message, ni son déclencheur, ni la route, ni la forme de l'URL. Le firmware attend `question_media` (`question_index`, `media` `image` ou `sound`, `url`, nom « proposé ») et l'ignore quand le buzzer est armé. `QuizQuestion` (`games/`) ne porte ni `image_path` ni `audio_path` ; aucune route ne sert de fichier ; `SERVER_BASE_URL` n'existe que dans US-017 ; le middleware d'authentification n'accepte que le rôle `admin`.

**Décision.** Sur choix d'Olivier (2026-12-09), écrit dans US-016 (« Service des fichiers », « Annonce du média ») :
1. **Déclencheur** : message admin `trigger_media` (champ `media`), accepté en `OPEN` seulement (entre deux questions, avant le titre), renvoyable autant de fois que le maître veut. Hors `OPEN` ou sans partie active : `error` `INVALID_STATE` à l'admin, rien diffusé. `question_index` = `current_question_index` (la question à venir) ; plus de question : `NO_MORE_QUESTIONS`, comme `trigger_title`.
2. **Contenu** : un message par média, `{ "type": "question_media", "question_index": <entier ≥ 0>, "media": "image" | "sound", "url": "<URL absolue>" }`. Le hub traduit `audio` (upload) en `sound`. Contrat aligné sur le firmware.
3. **Destinataires** : tous les buzzers connectés et l'admin émetteur, comme `question_title`.
4. **Refus** : `error` à l'admin seul, rien diffusé. Nouveau code `MEDIA_NOT_FOUND` (`The question has no media of this type.`) pour un média absent de la question ; `INVALID_MESSAGE` (`Missing or invalid field: media.`) pour un `media` manquant ou hors `image` / `sound` ; type d'abord puis absence (#10, #197). Aucun code `MEDIA_NOT_FOUND` HTTP n'existait.
5. **URL absolue** : `SERVER_BASE_URL` facultative ; défaut `http://<première IPv4 non interne>:<PORT>`, même calcul que la ligne d'écoute du démarrage (`quiz-server.ts`, repli `localhost` compris) ; URL = base + chemin stocké `/uploads/questions/...`.
6. **Route** `GET /uploads/questions/:filename` : `Authorization: Bearer` (#193), rôles `admin` et `buzzer` (tout jeton valide). Première route lisible par le rôle `buzzer` (`AUTHENTIFICATION.md`).
7. **Emplacement** : deux sections nouvelles d'US-016 à partir de CA-31 ; le Périmètre bascule (service des fichiers et `question_media` inclus).
- **Constats reportés d'office** (hors partie jouée) : route enregistrée avec l'authentification et le compteur du `429` ; nom accepté par le motif strict `<uuid>-(image|audio).(jpg|wav)`, sinon `404` (aucune traversée) ; fichier absent `404 NOT_FOUND` ; catalogue des `405` limité à `/api/v1/` : une autre méthode répond `404`, laissé tel quel ; `Content-Type` selon l'extension et `Content-Length`, ni `Range` ni cache exigés, moyen laissé au temps CODE ; un jeton valide indécodable répond `403` comme ailleurs ; `substring(7)` sans vérification du préfixe, repris tel quel ; le fichier d'une question supprimée reste servi (la condition de réouverture de la dette « Supprimer une question laisse ses fichiers » est atteinte, sans correction) ; 10 Mo face à la mémoire du buzzer reste ouvert ; journal `INFO QUESTION_MEDIA_SENT` (`question_index`, `media`, `targets_reached`), une ligne par diffusion, sur le modèle de `GAME_INTERMEDIATE_RANKING_REQUESTED`, plus simple que celui de `SYSTEM_SOUND_SENT` (pas de `NO_TARGETS`, pas de capture par socket) ; `MEDIA_NOT_FOUND` jugé sur le chemin en base, pas sur le disque ; la décision D6 du firmware (le Basic ne reçoit pas les médias) est sans effet côté hub.
- **Écartées** : `question_media` envoyé de lui-même au `trigger_title` ou au `trigger_next_question` (le maître choisit le moment) ; un seul message portant les deux médias (le firmware attend un message par média) ; route ouverte sans jeton (#193) ; `SERVER_BASE_URL` obligatoire (le hub démarre aujourd'hui sans elle) ; restreindre le `GET` aux médias de la question en cours (repoussé, `DEBTS.md`).

**Conséquences.** Le temps CODE ajoute `image_path` et `audio_path` à la question lue par le pilote, un message `trigger_media` au classifieur (`SENDER_BY_TYPE`, `AcceptedFields`), `MEDIA_NOT_FOUND` à `error-codes.ts`, une route hors `/api/v1/` qui accepte les deux rôles, et `SERVER_BASE_URL` (et `.env.example` avec son test, hors de cette session). Laissé pour une session suivante (`DEBTS.md`, jalon images et sons) : un buzzer qui se reconnecte après `question_media` ne reçoit rien ; `game_state_sync` ne porte pas les médias ; aucun son système joint à l'annonce ; le `GET` sert tout fichier du répertoire à tout jeton valide.
- **Trous relevés à la rédaction, tranchés par Olivier (2026-12-09)** : ordre des refus `INVALID_MESSAGE`, `INVALID_STATE`, `NO_MORE_QUESTIONS`, `MEDIA_NOT_FOUND` (« message d'abord », US-016 CA-48) ; un chemin en base dont le fichier manque sur le disque est diffusé quand même, le buzzer reçoit un `404` et garde son écran (US-FW-020 CA-8). Constat reporté d'office : une `SERVER_BASE_URL` définie mais vide vaut absente ; une valeur mal formée n'est pas vérifiée.
- À challenger : (a) `404` (et non `405`) pour une autre méthode que `GET` ; (b) le motif strict accepte `image.wav` et `audio.jpg`, qui n'existent jamais et répondent `404` ; (c) le `404` d'un nom hors motif vient après le `401`, à la différence d'une route inconnue ; (d) `403` pour un jeton valide indécodable ; (e) le fichier d'une question supprimée reste servi ; (f) `MEDIA_NOT_FOUND` jugé en base seulement ; (g) `QUESTION_MEDIA_SENT` sans ligne d'échec d'envoi ; (h) `SERVER_BASE_URL` écrite telle quelle (une base finissant par `/` donne `//uploads`) ; (i) repli `localhost` du défaut, injoignable par un buzzer ; (j) le message de `MEDIA_NOT_FOUND` reprend celui du `DELETE` d'un média absent (#198 point 7).

---

## #200 — feat(websocket): announce the media of a question to the buzzers

*US-016 CA-31 à 52 ; `JALON-images-et-sons.md` (tranche 5) ; #193, #198, #199 ; décisions #1, #10, #35 ; `AUTHENTIFICATION.md`, `CONVENTIONS-TECHNIQUES.md`, `error-codes.md` ; `DEBTS.md`.*

**Contexte.** #199 a écrit la route `GET /uploads/questions/:filename`, le message `trigger_media`, la diffusion `question_media`, `MEDIA_NOT_FOUND`, `SERVER_BASE_URL` et le journal `QUESTION_MEDIA_SENT`. Le hub ne servait aucun fichier, le middleware d'authentification n'acceptait que le rôle `admin`, la question lue par le pilote ne portait pas ses médias. Aucun trou ne touche la partie jouée.

**Décision.** Le CDC codé à la lettre, constats reportés de #199 compris, sans les corriger : une autre méthode que `GET` répond `404` (CA-40) ; le fichier d'une question supprimée reste servi (CA-39) ; une base qui finit par `/` donne `//uploads` (CA-50) ; repli `localhost` du défaut (CA-51). Choix du temps CODE, hors partie jouée ou non observables :
1. **Route** : `media-file-route.ts` (`questions/`), enregistrée dans le plugin `api` après `questionRoute`, hérite du compteur du `429` et du `404` des routes inconnues. Paramètre `:filename(^.+$)` : `/uploads/questions/` sans nom n'atteint pas la route (`404` sans jeton, CA-37). Elle passe par `QuestionRouteConfiguration` (port `mediaFiles` ajouté), pas par un huitième argument de `QuizServer` : `questionRoute` ne lit pas `mediaFiles`, entorse au principe I nommée dans `DEBTS.md`.
2. **Rôles** : `readerAuthenticationMiddleware` (tout jeton valide et décodable) à côté du middleware admin ; les deux partagent `protect` (`401`, puis `403`). Importé directement par la route, alors que les autres routes reçoivent leur middleware injecté par leur configuration (`middleware`, que seuls `index.ts` et `test-support` importent) : entorse au principe D, nommée dans `DEBTS.md`.
3. **Lecture** : port `MediaFiles` (`common/`), implémenté par `DiskMediaStorage` (une seule instance, écriture et lecture, `index.ts`). Nom jugé par le motif `<uuid>-(image|audio).(jpg|wav)`, construit depuis `MEDIA_FORMATS` dans `media-format.ts`, à côté du nom qu'écrit l'upload ; UUID par `UuidFormatValidator` ; `ENOENT` : `404` ; autre erreur de lecture : `500` standard. Le fichier est lu en entier en mémoire (10 Mo au plus), sans `@fastify/static` (aucune dépendance ajoutée). Corps du `404` : celui d'une route inconnue (`NOT_FOUND`, `The requested resource was not found.`).
4. **Gestionnaire d'erreur** : les erreurs client (`429` du compteur) vont au gestionnaire hérité, comme les routes des médias de #198 (`isClientError`, partagé, `token-route.ts` compris) ; le `500` standard par `sendRefusal`.
5. **Annonce** : `DefaultGamePilot.questionMedia` partage avec `announceTitle` le calcul de la question à venir (`questionToCome`) ; `QuizQuestion` porte `image_path` et `audio_path`. `ws-route.ts` juge `media` avant d'appeler le pilote (CA-48), diffuse par `sendToBuzzersAnd`, qui rend le nombre de buzzers atteints pour `QUESTION_MEDIA_SENT`.
6. **Base de l'URL** : `readServerBaseUrl` (`common/`), lue une fois au démarrage (`index.ts`) ; le défaut réutilise `firstExternalIpv4`, extrait de la ligne d'écoute de `quiz-server.ts`. `.env.example` montre `SERVER_BASE_URL` en commentaire, avec son test.
- **Écartées** : `@fastify/static` (dépendance, et son `404` et ses en-têtes ne sont pas ceux du contrat) ; lecture en flux (plus de code, rien d'exigé) ; corriger les constats reportés (CA-39, CA-40, base finissant par `/`) ; recalculer la base à chaque annonce (l'adresse de la ligne d'écoute est elle aussi lue une fois) ; un middleware de lecture injecté (aucune autre implémentation).

**Conséquences.** US-016 est livrée en entier (#198, #200) ; la tranche 5 du jalon est faite, la suivante est la tranche 6 (jingles, US-017). La lecture en mémoire et la base lue une fois entrent dans `DEBTS.md` ; la dette « Supprimer une question laisse ses fichiers » est désormais observable (CA-39). `uploads/` reste relatif au répertoire de travail.
- À challenger : (a) corps du `404` d'un nom hors motif ou d'un fichier absent repris de la route inconnue ; (b) `500` standard pour un fichier illisible ; (c) lecture entière en mémoire ; (d) base de l'URL lue au démarrage seulement (une IPv4 qui change en cours de partie n'est pas suivie) ; (e) route branchée par `QuestionRouteConfiguration` ; (f) `readerAuthenticationMiddleware` importé, pas injecté, contrairement au middleware admin des autres routes ; (g) `sendToBuzzersAnd` rend un nombre ; (h) `questionToCome` partagé avec `announceTitle`.

---

## #201 — docs(specs): specify uploading and playing a jingle on the buzzers

*US-017 CA-1 à 45 ; `JALON-images-et-sons.md` (tranches 6 et 7) ; #193, #194, #197, #198, #199, #200 ; décisions #1, #10, #11, #35, #82, #93, #103 ; `AUTHENTIFICATION.md`, `SECURITE-TRANSVERSALE.md`, `CONVENTIONS-TECHNIQUES.md`, `error-codes.md` ; `DEBTS.md`.*

**Contexte.** US-017 était écrite pour Express (`multer`, `src/middlewares/upload.js`), avec mp3, wav et ogg, un `415 UNSUPPORTED_MEDIA_TYPE` et une `SERVER_BASE_URL` « obligatoire ». #194 réduit les formats au wav, #198 fixe `@fastify/multipart` et le `415` natif, #199 et #200 servent les médias des questions et lisent `SERVER_BASE_URL` (facultative, lue au démarrage). Le CDC ne disait pas comment le buzzer télécharge le jingle (CA-29), dans quel état `play_sound` est accepté, si l'admin reçoit un retour, ni où se juge `SOUND_NOT_FOUND`. Le hub n'a ni table, ni route, ni dossier `src/sounds/`.

**Décision.** Sur choix d'Olivier (2026-12-09), écrit dans US-017 :
1. **Téléchargement** : `GET /uploads/sounds/:filename`, calqué sur US-016 CA-31 à 40 : jeton `Bearer`, rôles `admin` et `buzzer`, nom accepté seulement s'il suit le motif `<uuid>.wav` (sinon `404`), dans le compteur du `429`, `404` pour une autre méthode (hors catalogue des `405`). L'`url` de `play_sound_url` = base + `/uploads/sounds/<uuid>.wav` (CA-37 à 45).
2. **États** : `play_sound` est accepté dans tous les états, avec ou sans partie active, comme `trigger_system_sound` (#197).
3. **Retour à l'admin** : rien en cas de succès, seulement une `error` en cas de refus (#197).
4. **`SOUND_NOT_FOUND`** jugé en base seulement (#199 point 9) : un fichier absent du disque n'empêche pas la diffusion, le buzzer reçoit un `404` au `GET` ; un `DELETE` après diffusion ne prévient pas les buzzers.
- **Constats reportés d'office** (hors partie jouée ou alignés sur un précédent) :
  1. Formats (#194, #198) : wav seul (`audio/wav`), type annoncé **et** octets `RIFF`…`WAVE`, sinon `400 INVALID_MEDIA_TYPE` ; stockage `<uuid>.wav`. `audio/x-wav` et `audio/wave` sont refusés (comparaison stricte).
  2. CA-10 : `415 FST_ERR_CTP_INVALID_MEDIA_TYPE` natif, comme US-016 CA-14.
  3. Multipart comme #198 : ordre libre, un seul `file` (second : `400 VALIDATION_ERROR`), `name` répété : `400`, champ inconnu ignoré, `file` sans nom de fichier ou `name` envoyé comme fichier : absent ; lecture en mémoire, 10 Mo au plus.
  4. Ordre du `POST` : `429`, `401`, `403`, `415`, `413` pendant la lecture, `VALIDATION_ERROR` (`name` répété ou invalide, puis `name` absent, puis `file` absent), `INVALID_MEDIA_TYPE`, `409 SOUND_ALREADY_EXISTS` ; rien sur le disque avant le contrôle du `409`.
  5. `DELETE` et `GET /:id` : corps ignoré (#82), `401`, `403`, `INVALID_UUID`, `404` (`The requested sound was not found.`). CA-21 : tout échec de suppression du fichier donne `WARN SOUND_DELETE_FILE_ERROR`, la ligne est supprimée, `204`.
  6. CA-27 non authentifié : fermeture `4001` (aligné sur US-009, comme #197). CA-26 rôle `buzzer` : `WARN WEBSOCKET_MESSAGE_IGNORED` `not_permitted_for_role`.
  7. Validation de `play_sound` sur le modèle de `parseSoundRequest` (#197) : `sound_id` non chaîne, puis `targets` mal formé (`Missing or invalid field: targets.`), puis `sound_id` absent, vide ou non UUID (`Missing or invalid field: sound_id.`), puis `SOUND_NOT_FOUND` ; erreurs à l'admin émetteur seul. `targets` : un doublon n'est envoyé qu'une fois, le username de l'admin ou un inconnu vaut « non connecté », `WARN SOUND_TARGET_NOT_CONNECTED` par username.
  8. Journal : `SOUND_PLAYED` (`targets_requested`, `targets_reached`) si au moins une cible, sinon `SOUND_NO_TARGETS` (ciblé sans aucune cible présente compris) ; socket qui lève : `WARN` sans propagation ; `play_sound_url` à tous les buzzers connectés, participants ou non.
  9. URL : le REST renvoie `url` relative ; `play_sound_url` porte l'URL absolue (`SERVER_BASE_URL` ou son défaut, lue au démarrage, #200).
  10. Table `T_SOUND_SND` créée par le dépôt en `CREATE TABLE IF NOT EXISTS` (pas de migrations) ; `COLLATE NOCASE` replie la casse ASCII seulement ; liste triée `created_at DESC, id DESC`.
  11. Couches (#103) : le nouveau dossier `src/sounds/` est nommé dans `.dependency-cruiser.cjs`, couche des fonctionnalités (décision de conception consignée ici) ; `ws-route` reçoit un port de lecture des jingles injecté par la composition ; une seconde instance de `DiskMediaStorage` pour `uploads/sounds/`, créée au démarrage.
  12. DRY : `@fastify/multipart` (pas `multer`) ; format wav et lecture du multipart à extraire vers `common/` plutôt que dupliqués (consigne pour la tranche de code, pas une obligation observable).
  13. Catalogue des `405` : `/api/v1/sounds` (`Allow: GET, POST`), `/api/v1/sounds/:id` (`Allow: GET, DELETE`) ; `/uploads/sounds/...` hors catalogue (`404`).
  14. `SOUND_ALREADY_EXISTS` (`409`) et `SOUND_NOT_FOUND` (WebSocket) entrent dans `error-codes.md` ; le message d'`INVALID_MEDIA_TYPE` est repris tel quel.
  15. CA-36 (couverture) reste.
  16. Le fichier servi est lu en mémoire, comme #200 ; 10 Mo face à la mémoire du buzzer reste ouvert (§ 4 du jalon).
- **Précisions de rédaction, non listées par Olivier** (à challenger) : `targets_requested` = nombre de usernames distincts demandés (0 pour tous) ; l'échec d'envoi se journalise `SOUND_SEND_FAILED` (`sound_id`, `username`, `error`), sur le modèle de `SYSTEM_SOUND_SEND_FAILED` ; `SOUND_DELETED` est émis même quand le fichier n'a pas pu être supprimé (comme `MEDIA_DELETED`, #198) ; le `404` de `/uploads/sounds/...` porte le corps d'une route inconnue (#200) ; les nouveaux critères sont CA-37 à 45 (US-017 n'est pas renumérotée).
- **Écartées** : route ouverte sans jeton (#193) ; refuser `play_sound` hors d'une partie (le maître anime aussi l'attente) ; un accusé de succès à l'admin ; vérifier le disque avant de diffuser ; `multer` ; mp3 et ogg (#194) ; `SERVER_BASE_URL` obligatoire (#199).

**Conséquences.** Deux tranches de code au lieu d'une (`JALON-images-et-sons.md`) : tranche 6 `feat(sounds): upload, list and delete the jingles` (CA-1 à 21, 31 à 35) ; tranche 7 `feat(websocket): play a jingle on the buzzers` (CA-22 à 30, 37 à 45). Smoke : non, la CI fait foi. Les diagrammes PNG d'US-017 ne sont pas réalignés (le texte fait foi). Laissé pour plus tard (`DEBTS.md`) : pas de `stop_sound` ; jingles absents de `game_state_sync` ; pas de rejeu à la reconnexion ; un buzzer peut télécharger tout jingle dont il connaît l'UUID ; un jeton qui expire pendant un long téléchargement (#193).
- À challenger : (a) `audio/x-wav` et `audio/wave` refusés ; (b) `COLLATE NOCASE` ASCII seulement (`générique` et `GÉNÉRIQUE` coexistent) ; (c) `SOUND_NOT_FOUND` en base seulement ; (d) `play_sound` accepté en pleine question ; (e) aucun retour à l'admin quand aucune cible n'est connectée ; (f) `404` (et non `405`) pour une autre méthode sur `/uploads/sounds/...` ; (g) un fichier dont la suppression a échoué reste servi ; (h) `SOUND_PLAYED` avec `targets_reached: 0` quand toutes les sockets lèvent ; (i) unité de longueur du `name` (1 à 100 « caractères ») non précisée, laissée au temps CODE.

---

## #202 — feat(sounds): upload, list and delete the jingles

*US-017 CA-1 à 21, 31 à 35 ; `JALON-images-et-sons.md` (tranche 6) ; #103, #194, #198, #201 ; décisions #10, #11, #82, #92, #93, #98 ; `error-codes.md` ; `DEBTS.md`.*

**Contexte.** #201 a écrit les routes REST des jingles (upload, liste, lecture, suppression) sur le modèle de l'upload des médias des questions (#198), avec la consigne de partager le format wav et la lecture du multipart plutôt que de les copier, et le nouveau dossier `src/sounds/` à nommer dans les couches. Le hub n'avait ni table, ni route, ni dossier des jingles. Aucun trou ne touche la partie jouée : ces routes ne servent que l'admin, hors des messages de la partie.

**Décision.** Le CDC codé à la lettre, sauf le constat 4 ci-dessous ; choix du temps CODE, hors partie jouée ou non observables :
1. **Couches** : `sounds` entre dans `FEATURES` de `.dependency-cruiser.cjs` (décision de conception de #201 point 11) ; `src/dependency-layers.test.ts` gagne trois cas (sounds importe `common` et les interfaces d'une autre fonctionnalité ; sounds importe un fichier concret d'une autre ; une autre importe un fichier concret de sounds).
2. **Fichiers** : `sounds/` tient la table `T_SOUND_SND` (`SqliteSoundRepository`, `CREATE TABLE IF NOT EXISTS`, schéma de l'US), `DefaultSoundService` (horloge, générateur d'UUIDv7, dépôt, `MediaStorage`, `SoundReporter`), `PinoSoundReporter` (`SOUND_UPLOADED`, `SOUND_DELETED`, `SOUND_DELETE_FILE_ERROR`), `sound-route.ts` (deux plugins : l'upload avec `@fastify/multipart`, la lecture et la suppression qui ignorent le corps). `QuizServer` prend une huitième configuration (`SoundRouteConfiguration`), enregistrée avec les autres ressources (compteur du `429`, catalogue des `405`, `404` des routes inconnues) ; `index.ts` crée `uploads/sounds/` au démarrage par une seconde instance de `DiskMediaStorage`.
3. **Partagé avec US-016 (DRY, `refactor` sous suite verte)** : `common/media-formats.ts` (formats jpeg et wav, `isOfFormat`, fichier reçu), `common/invalid-media-type-error.ts`, `common/multipart-upload.ts` (lecture d'un seul fichier de 10 Mo au plus, `415` natif, refus d'un upload : `INVALID_MEDIA_TYPE`, `413`, second fichier), `common/refusing-error-handler.ts` (gestionnaire d'erreur des plugins des médias), `common/normalize-name.ts` (règle d'US-004 CA-2, aussi pour les thèmes et les quiz), `findRefusal`, `validationRefusal` et `invalidUuidRefusal` dans `common/send-refusal.ts`. Côté tests, `test-support/upload-hub.ts` (hub, disque et vérifications communs aux tests des médias et des jingles).
4. **Constats reportés d'office** (écrits dans US-017, « Réalisation de la tranche 6 ») : `name` de 1 à 100 points de code Unicode après normalisation, comme les noms de thèmes ; messages `VALIDATION_ERROR` sur le modèle d'US-016 (`Sound name must be 1 to 100 characters.` pour un nom invalide ou répété, `Sound name is required.`, `Sound file is required.`, `Only one file can be uploaded.`) ; un fichier qui ne peut pas être écrit après le contrôle du `409` répond le `500` standard et rien n'est stocké (le fichier est écrit avant la ligne) ; le type annoncé est comparé après que le parseur multipart (`@fastify/busboy`) l'a mis en minuscules : `AUDIO/WAV` est accepté, comme `IMAGE/JPEG` et `AUDIO/WAV` pour les médias des questions ; le « comparé tel quel, sensible à la casse » d'US-017 (§ « Format accepté » et CA-7) et d'US-016 (§ « Format accepté ») est réécrit sur ce comportement, figé par des tests sur le serveur assemblé (`sound-routes-server.test.ts`, `question-media-routes-server.test.ts`). **Olivier a choisi d'accepter le 2026-12-09** (l'autre voie était de lire les en-têtes bruts de la partie, que le parseur n'expose pas) ; le corps de `GET /api/v1/sounds` est ignoré comme celui de `GET /:id` (#82) ; une panne de la base répond le `500` standard.
- **Écartées** : passer les jingles par `QuestionRouteConfiguration` (#200 l'a fait pour `mediaFiles`, au prix d'une entorse nommée ; les jingles sont une autre ressource) ; un service qui juge le nom (l'ordre du CDC veut le nom invalide avant le fichier absent : la route lit le nom, puis le fichier) ; l'`url` calculée en SQL ; comparer le type annoncé sur les en-têtes bruts de la partie (le parseur ne les expose pas).

**Conséquences.** US-017 CA-1 à 21 et 31 à 35 sont livrés ; `SOUND_ALREADY_EXISTS` est émis. La tranche 7 (`feat(websocket): play a jingle on the buzzers`, CA-22 à 30, 37 à 45) lira les jingles par un port injecté dans `ws-route` et servira `uploads/sounds/`. Les tests qui construisent `QuizServer` à la main lui donnent une huitième configuration ; l'état de `duplication:tests` est régénéré pour les empreintes déplacées de `server.test.ts` (dix retirées, dix ajoutées) et pour l'empreinte renouvelée d'un clone déjà connu de `ws-route.test.ts` (253 clones avant comme après). Dettes nommées dans `DEBTS.md`.
- À challenger : (a) `AUDIO/WAV` accepté (choix d'Olivier du 2026-12-09) ; (b) longueur en points de code ; (c) un nom répété répond le message d'un nom invalide ; (d) huitième argument positionnel de `QuizServer` ; (e) fichier orphelin si l'insertion échoue après l'écriture ; (f) le nom normalisé et borné à la route, pas au service.

---

## #203 — feat(websocket): play a jingle on the buzzers

*US-017 CA-22 à 30, 37 à 45 ; `JALON-images-et-sons.md` (tranche 7) ; #193, #197, #199, #200, #201, #202 ; décisions #1, #10, #35 ; `error-codes.md` ; `DEBTS.md`.*

**Contexte.** #201 a écrit `play_sound` (accepté dans tous les états, rien à l'admin en cas de succès, `SOUND_NOT_FOUND` jugé en base), `play_sound_url` avec l'URL absolue de `question_media`, ses quatre journaux et `GET /uploads/sounds/:filename` calqué sur la route des médias des questions (#200). #202 a livré la table, l'upload et la suppression. `play_sound` reprend le ciblage, l'ordre des refus et le journal de `trigger_system_sound` (#197), la route reprend celle de #200. Aucun trou ne touche la partie jouée.

**Décision.** Le CDC codé à la lettre ; choix du temps CODE, non observables ou hors partie jouée :
1. **Partagé avec les sons système (DRY, `refactor` sous suite verte)** : `websocket/buzzer-delivery.ts` tient le ciblage demandé par le maître (`requestedBuzzers` : tous les buzzers sans username, sinon les buzzers nommés, une fois chacun, chaque username absent signalé une fois) et l'envoi (`deliver` : une socket qui lève est signalée sans propagation, puis le nombre atteint ou l'absence de cible) ; `websocket/sound-request.ts` lit `sound_id` et `targets` (type d'abord, #10, #197). `SystemSounds` et `JinglePlayer` (`websocket/jingle-player.ts`) ne gardent que leur message et leur journal.
2. **Lecture du jingle** : port `JinglePaths` (`websocket/`), implémenté par `SoundRepositoryJinglePaths` (`sounds/`) sur le dépôt des jingles, une seule instance du dépôt pour la route et le WebSocket (`index.ts`). Il rend le chemin relatif de l'API (`soundUrl`, `sounds/sound-file.ts`, où vivent aussi le nom du fichier écrit et le motif servi) ; `ws-route.ts` écrit `mediaBaseUrl` devant, comme pour `question_media`. Le disque n'est pas lu (CA-25).
3. **Forme du `sound_id`** : `WsRouteConfiguration` reçoit un `UuidValidator` (`UuidFormatValidator` à la composition) ; ordre : `sound_id` mal typé, `targets` mal formé, `sound_id` absent, vide ou pas un UUID, puis `SOUND_NOT_FOUND` (nouveau dans `error-codes.ts`).
4. **Journaux** : `soundPlayed`, `soundNoTargets`, `soundTargetNotConnected`, `soundSendFailed` ajoutés à `WsEventReporter` (`SOUND_PLAYED`, `SOUND_NO_TARGETS`, `SOUND_TARGET_NOT_CONNECTED`, `SOUND_SEND_FAILED`). `targets_requested` compte les usernames distincts demandés, absents compris (0 pour tous). Les deux derniers reprennent les types `FailedSystemSound` et `UnreachedSystemSoundTarget` (`DEBTS.md`).
5. **Service des fichiers partagé (DRY, `refactor`)** : `routes/file-serving.ts` (`serveFiles`) tient le middleware lecteur, le gestionnaire d'erreur (`429` hérité, `500` standard) et la route `GET <url>:filename(^.+$)` ; `media-file-route.ts` et `sound-file-route.ts` ne donnent que leur URL et le type du contenu selon le nom. Le nom d'un jingle suit `<uuid>.wav` (motif de `sound-file.ts`, UUID par le validateur), sinon `404`. Rangé dans `routes/` : un fichier de `questions/` ne peut pas être importé par `sounds/`, et `common/` n'importe pas `authentication/`.
6. **Enregistrement** : `soundRoute` enregistre deux plugins, les routes de `/api/v1/sounds` sous le middleware de l'admin et la route du fichier sous le middleware lecteur ; `SoundRouteConfiguration` porte `soundFiles` (lu par la route du fichier). `QuizServer` garde huit configurations : pas de neuvième argument, et `soundRoute` lit tout ce que sa configuration porte (pas d'entorse I comme `mediaFiles`, #200) ; chacun des deux plugins n'en reçoit que ce qu'il lit (`Pick`).
- **Constats reportés d'office** (écrits dans US-017, « Réalisation de la tranche 7 ») : un `sound_id` en majuscules a la forme d'un UUID mais n'est pas trouvé en base (`SOUND_NOT_FOUND`) ; `GET /uploads/sounds/<UUID EN MAJUSCULES>.wav` dépend de la casse du disque, `.WAV` répond `404` ; une base qui finit par `/` donne `//uploads` ; ce qu'une socket lève sans être une `Error` est journalisé en texte.
- **Écartées** : la route du fichier enregistrée par `QuizServer` avec `soundRouteConfiguration` (copie de l'entorse I de `mediaFiles`) ou par un neuvième argument (aggrave la dette des arguments positionnels) ; `JinglePlayer` sans partage avec `SystemSounds` (copie refusée par `duplication:production`) ; vérifier le disque avant de diffuser (#201) ; un port qui juge aussi la forme de l'UUID (deux refus différents, `INVALID_MESSAGE` et `SOUND_NOT_FOUND`) ; `serveFiles` dans `common/` (couche qui n'importe rien d'autre).

**Conséquences.** US-017 est livrée en entier (#202, #203), la tranche 7 du jalon est faite : le lot des images et sons est épuisé côté hub. Les tests qui construisent `WsRouteConfiguration` ou `SoundRouteConfiguration` à la main leur donnent `jinglePaths`, `uuidValidator` et `soundFiles` ; le hub assemblé des tests lit les jingles dans sa base. L'état de `duplication:tests` est régénéré pour l'empreinte agrandie de la copie connue des mocks du reporter (`server.test.ts`, `ws-route.test.ts`). Dettes mises à jour dans `DEBTS.md` (middleware lecteur et gestionnaire d'erreur désormais dans `file-serving.ts`, base lue une fois, lien symbolique, SRP de `system-sounds.ts`, réduit au catalogue et à la diffusion depuis que la lecture des champs est dans `sound-request.ts` et l'envoi dans `buzzer-delivery.ts`, message d'une erreur écrit aussi dans `buzzer-delivery.ts`).
- À challenger : (a) `buzzer-delivery.ts` et `sound-request.ts` extraits de `system-sounds.ts` ; (b) `serveFiles` dans `routes/` ; (c) `soundRoute` qui enregistre la route du fichier au lieu de `QuizServer` ; (d) `WsRouteConfiguration` qui grossit de deux champs ; (e) les types des journaux des sons système repris pour les jingles ; (f) `targets_requested` qui compte les usernames absents.

---

## #204 — refactor: settle the debts of the jingles

*`DEBTS.md` (dettes de #200, #202 et #203) ; décisions #103, #108, #126, #200, #202, #203.*

**Contexte.** Trois dettes laissées par les médias et les jingles : `mediaFiles` porté par `QuestionRouteConfiguration` sans que `questionRoute` le lise (#200, principe I), pour éviter un huitième argument de `QuizServer` ; `readerAuthenticationMiddleware` importé par `routes/file-serving.ts` au lieu d'être injecté comme le middleware de l'admin des autres routes (#200, #203, principe D) ; `QuizServer` qui prend huit configurations positionnelles (#202), dont l'ajout de la huitième a touché 34 appels. Refactor pur : aucune réponse HTTP ou WebSocket, aucun journal, aucun ordre de refus ne change.

**Décision.**
1. **Configurations nommées** : `QuizServer` reçoit un seul objet `QuizServerConfigurations` (`quiz-server-configuration.interface.ts`, déjà dans la couche de composition) aux clés `server`, `token`, `theme`, `ws`, `question`, `mediaFile`, `quiz`, `game`, `sound`. Une route de plus ajoute une clé, sans toucher les appels qui ne la nomment pas.
2. **Route des fichiers des questions** : `MediaFileRouteConfiguration` (`questions/media-file-route-configuration.interface.ts`) porte `mediaFiles`, `uuidValidator`, le validateur et le décodeur du jeton et `middleware` ; `QuestionRouteConfiguration` perd `mediaFiles`. `QuizServer` enregistre `mediaFileRoute` avec sa propre configuration.
3. **Middleware lecteur injecté** : `serveFiles` reçoit le middleware qui protège les fichiers (type `FileMiddleware`, `routes/file-serving.ts`, `(app, options) => void` : il n'est pas attendu, comme l'appel direct qu'il remplace) et n'importe plus `authentication/`. `index.ts` donne `readerAuthenticationMiddleware` à `middleware` de la configuration des fichiers des questions et à `readerMiddleware` de `SoundRouteConfiguration` (dont `middleware` reste celui de l'admin, pour les routes de `/api/v1/sounds`).
4. **Tests** : `test-support/routes-protected-by.ts` (`routesProtectedBy`) donne à chaque route la seule protection et aux fichiers le middleware lecteur, comme la composition ; les tests qui assemblent le hub l'étalent puis nomment les routes qu'ils configurent (`quiz-server.test.ts`, `health-routes-server.test.ts`, `quiz-routes-server.test.ts`, `game-routes-server.test.ts`, `assembled-hub.ts`). `server.test.ts` étale un seul objet de mocks (`mockConfigurations`) et ne nomme que ce que chaque test change. Les montages de `questionRoute` seule ne donnent plus `mediaFiles`. Un test né vert à chacune des deux routes des fichiers prouve que le middleware de la configuration est celui qui protège (trois mutants tués à la main).
5. **Un pas pour deux dettes** : sans `readerMiddleware` dans `SoundRouteConfiguration`, `QuestionRouteConfiguration` privée de `mediaFiles` est une copie à un nom près de la configuration des jingles, que `duplication:production` refuse : la configuration propre des fichiers et l'injection du middleware sont un seul commit `refactor`.
- **Écartées** : une configuration propre à la route des fichiers des jingles (`soundRoute` lit déjà tout ce que sa configuration porte, #203 ; elle y gagne un seul champ) ; `middleware` de la configuration des jingles réutilisé pour les fichiers (il protège les écritures, rôle `admin`) ; le même type que `middleware` des autres configurations (`void | Promise<void>`, que `serveFiles` n'attendrait pas) ; un tableau ou une table des routes dans `QuizServer` (l'ordre d'enregistrement est porté par `registerResourceRoutes`, #126) ; un helper de test qui construit tout le serveur (il cacherait ce que chaque test configure).

**Conséquences.** Les dettes « `mediaFiles` porté par `QuestionRouteConfiguration` », « `readerAuthenticationMiddleware` importé » et « `QuizServer` prend huit configurations positionnelles » sont retirées de `DEBTS.md`. « Construction de `QuizServer` répétée » est réduite, non soldée : chaque construction ne nomme plus que ce qu'elle change, mais la configuration `server` reste recopiée (dette « Configuration `server` des tests de `QuizServer` recopiée »). L'état de `duplication:tests` est régénéré pour `server.test.ts` (dix empreintes retirées, dix ajoutées : neuf blocs déplacés ; un clone disparu, lignes 275–282 ↔ 302–309 avant le refactor ; un clone nouveau admis, les `beforeEach` des 429 protégés des thèmes et des questions, lignes 859–864 ↔ 963–968, dette « `beforeEach` des 429 protégés copiés dans `server.test.ts` ») et pour l'empreinte renouvelée d'un clone connu de `question-route.test.ts` (253 clones avant comme après). Dettes ajoutées : le middleware lecteur des jingles injecté par `index.ts` n'est prouvé sur aucun processus réel (`index.ts` est hors des mutants ; celui des médias des questions l'est, par le test US-016/CA-31 d'`index.test.ts` qui lit une image avec un jeton de buzzer) ; le nom du middleware des fichiers diffère selon la route (`middleware`, `readerMiddleware`) ; `FileMiddleware` est une troisième signature de middleware, ajoutée à la dette « Signature `rateLimitMiddleware` / `middleware` dupliquée ».
- À challenger : (a) les clés `server` et `mediaFile` (et `ws` plutôt que `webSocket`) ; (b) `readerMiddleware` dans `SoundRouteConfiguration` mais `middleware` dans `MediaFileRouteConfiguration` ; (c) `FileMiddleware` exporté par `routes/file-serving.ts` et importé par les deux configurations ; (d) `routesProtectedBy` qui pose le middleware lecteur sur les fichiers ; (e) la dette « Construction de `QuizServer` répétée » d'abord jugée soldée alors que chaque `beforeEach` construit encore son serveur (tranché à la revue : réduite, non soldée, voir les conséquences).

---

## #205 — fix(sounds): refuse a jingle uploaded twice at the same time

*US-017 CA-9 et CA-21, « Réalisation de la tranche 6 » point 3 ; #202 ; `DEBTS.md` (« Fichier d'un jingle orphelin si l'insertion échoue après l'écriture »).*

**Contexte.** `DefaultSoundService.upload` juge le nom (`isNameTaken`, synchrone), attend l'écriture du fichier, puis insère la ligne (#202). Deux `POST /api/v1/sounds` simultanés du même nom (casse ASCII ignorée) passent tous deux le contrôle pendant l'écriture : `SND_NAME UNIQUE COLLATE NOCASE` refuse l'insertion du second (`SQLITE_CONSTRAINT_UNIQUE`), la route répond `500` et le fichier du perdant reste seul dans `uploads/sounds/`. Constaté dans le réel. Route de l'admin seul : aucun trou ne touche la partie jouée.

**Décision.** L'ordre « fichier puis ligne » est gardé (aucun jingle listé sans fichier) :
1. **Verdict du dépôt** : `SoundRepository.insert` rend `boolean` ; `SqliteSoundRepository` insère avec `ON CONFLICT (SND_NAME) DO NOTHING` et rend `changes > 0`. Un nom pris ne lève rien ; tout autre refus de la base (id ou fichier déjà en base, panne) est levé comme avant. Le dépôt ne lit ni code ni message d'erreur SQLite, et ne connaît pas `SoundAlreadyExistsError`.
2. **Le service tranche** : sur `false`, il supprime le fichier écrit puis lève `SoundAlreadyExistsError` ; la table de refus de `sound-route.ts` répond `409 SOUND_ALREADY_EXISTS`, `"A sound with this name already exists."` (CA-9). Le gagnant (ligne et fichier) n'est pas touché.
3. **Suppression du fichier du perdant qui échoue** (CDC muet, constat reporté d'office au plus simple, écrit dans US-017) : le `409` part quand même, l'échec est journalisé par l'événement existant `SOUND_DELETE_FILE_ERROR` (`soundId` du perdant, jamais stocké), comme pour CA-21. `DefaultSoundService.removeFile` porte ce geste pour la suppression d'un jingle et pour ce refus (`refactor`).
4. **Preuve** : un test d'entrelacement au service (`default-sound-service.test.ts`) et un au hub assemblé (`sound-routes-server.test.ts`), avec un disque dont les deux écritures s'attendent (`test-support/calls-waiting-for-each-other.ts`) : les deux contrôles passent avant les insertions, sans minuterie. Pas de smoke test.
- **Écartées** : la ligne avant le fichier (un jingle listé, et servi aux buzzers, sans fichier pendant l'écriture) ; le dépôt qui lève `SoundAlreadyExistsError` en lisant le message `UNIQUE constraint failed: T_SOUND_SND.SND_NAME` (dépendance au texte de SQLite, exception pour un cas attendu) ; un verrou en mémoire par nom dans le service (ne vaut que pour un processus, et doublonne la contrainte de la base) ; supprimer le fichier sur toute insertion refusée (hors périmètre, dette).

**Conséquences.** Deux envois simultanés du même nom répondent `201` puis `409`, un seul fichier reste sur le disque. Les appels de `insert` hors du service (tests seuls) ignorent le booléen. La dette « Fichier d'un jingle orphelin si l'insertion échoue après l'écriture » est réduite : restent l'insertion refusée pour une autre raison (`500`, fichier laissé) et le fichier du perdant que le disque refuse de supprimer.
- À challenger : (a) le verdict `boolean` du dépôt plutôt qu'une exception métier levée par le dépôt ; (b) `ON CONFLICT (SND_NAME) DO NOTHING` plutôt que la lecture de l'erreur SQLite ; (c) `SOUND_DELETE_FILE_ERROR` réutilisé pour le fichier d'un jingle jamais stocké, et le `409` qui part malgré l'échec ; (d) le contrôle `isNameTaken` gardé avant l'écriture (il évite l'écriture dans le cas courant, CA-9 « jugé avant toute écriture »).

---

## #206 — refactor: settle the minor debts of the jingles

*`DEBTS.md` (dettes de #204) ; décisions #103, #108, #199, #201, #204.*

**Contexte.** La revue de #204 a laissé cinq dettes mineures : le middleware lecteur des jingles injecté par `index.ts` prouvé sur aucun processus réel ; la configuration `server` des tests de `QuizServer` recopiée dans sept fichiers ; le middleware des fichiers nommé `middleware` dans `MediaFileRouteConfiguration` et `readerMiddleware` dans `SoundRouteConfiguration` ; la signature du middleware recopiée dans cinq configurations de routes, plus `FileMiddleware` (`routes/file-serving.ts`) ; les `beforeEach` des 429 protégés copiés dans `server.test.ts`. Refactor pur : aucune réponse HTTP ou WebSocket, aucun journal, aucun ordre de refus ne change.

**Décision.**
1. **Filet d'abord** : un test du hub réel (`index.test.ts`, US-017 CA-38 et CA-39) lit le jingle envoyé par l'admin à son `url` avec un jeton de buzzer puis de l'admin (`200`, `audio/wav`, `Content-Length`, octets). Né vert, posé avant le renommage ; mutation à la main : `authenticationMiddleware` donné à `readerMiddleware` de la configuration des jingles dans `index.ts` → `403` au buzzer, le test rougit.
2. **Configuration `server` des tests** : `serverConfiguration(overrides)` et `rateLimitedTo(n)` (`test-support/server-configuration.ts`) ; le test ne nomme que ce qu'il change (horloge, réseau, port, limite, version).
3. **Nom** : `MediaFileRouteConfiguration.middleware` devient `readerMiddleware`, comme pour les jingles.
4. **Un type de middleware** : `ProtectionMiddleware` et `ProtectionOptions` (`authentication/protection-middleware.interface.ts`), `(app, { tokenValidator, tokenDecoder }) => void | Promise<void>`, portés par `middleware` des configurations des thèmes, questions, quiz, parties et jingles et par `readerMiddleware` des deux routes de fichiers ; `FileMiddleware` disparaît. `serveFiles` attend désormais le middleware, comme les autres routes : `serveFiles`, `mediaFileRoute` et `soundFileRoute` deviennent `async` (plugins enregistrés par `app.register`). Le type vit dans `authentication/` : il dépend de `TokenValidator` et `TokenDecoder`, que `common/` et `infrastructure/` ne peuvent importer (#103) ; aucun dossier nouveau.
5. **429 protégés** : `aLimitedServerProtecting(routes)` dans `server.test.ts` (serveur limité à trois requêtes, routes données derrière `authenticationMiddleware`) remplace six `beforeEach` ; `rateLimitedBody` et `unsupportedMediaType` deviennent des constantes du module.
6. **Itération après revue** : (a) l'attente du middleware par `serveFiles` et de `serveFiles` par les deux routes de fichiers est prouvée par un test de chaque route (`media-file-route.test.ts`, `sound-file-route.test.ts`) avec un middleware lecteur qui pose son hook après un `await` (`test-support/refusing-after-an-await.ts`) : refus, aucun fichier lu ; nés verts, les trois `await` retirés un à un les rougissent ; (b) `limitedTo(n)` et `aServerLimitedTo(n)` construisent les serveurs limités de `server.test.ts` (cinq copies retirées, 243 → 242 clones) ; (c) les middlewares simulés de `server.test.ts`, `websocket/ws-route.test.ts` et `themes/theme-route.test.ts` sont typés `ProtectionMiddleware` ; (d) `routesProtectedBy` et le hub assemblé ne donnent plus aux fichiers des questions que les jetons et le middleware des lecteurs : la clé `middleware` de l'admin, inerte, n'y est plus.
- **Écartées** : `rateLimitMiddleware` de `QuizServerConfiguration` sous le même type (une seule déclaration, sans options de jeton : un type générique ne servirait qu'à lui) ; garder `FileMiddleware` non attendu à côté du type partagé (la décision #204 l'écartait parce que `serveFiles` n'attendait pas ; avec les middlewares de la composition, qui posent leur hook de façon synchrone, l'attendre ne change rien d'observable ; un middleware asynchrone le rend nécessaire, ce que prouve le point 6 (a)) ; le type dans `routes/` (une route n'est pas l'endroit d'un contrat d'authentification, et les configurations l'importeraient d'un fichier de route) ; le helper des 429 étendu aux serveurs protégés sans limite (hors périmètre, dette).

**Conséquences.** Les dettes « middleware lecteur des jingles … prouvé sur aucun processus réel », « Signature `rateLimitMiddleware` / `middleware` dupliquée », « Nom du middleware des fichiers différent selon la route », « Configuration `server` des tests de `QuizServer` recopiée » et « `beforeEach` des 429 protégés copiés » sont retirées de `DEBTS.md`. Dette ajoutée : « Serveur protégé sans limite recopié dans `server.test.ts` ». L'état de `duplication:tests` est régénéré deux fois (253 → 249 → 243 clones) : seules des empreintes de clones connus de `server.test.ts`, aux bornes déplacées ou réduites par la retouche, sont ajoutées ; aucune copie neuve. Mutants des fichiers de production changés (`npm run mutation:changed`) : 79, aucun survivant. L'itération après revue (point 6) régénère l'état une troisième fois (243 → 242, une empreinte retirée, aucune ajoutée) et n'ajoute aucune dette.
- À challenger : (a) `ProtectionMiddleware` dans `authentication/` ; (b) le middleware de test qui pose son hook après un `await` (`setImmediate`) : il prouve un contrat du type (`void | Promise<void>`), qu'aucun middleware de la composition n'exerce ; (c) `rateLimitedTo` exporté à côté de `serverConfiguration` ; (d) `limitedTo` et `aServerLimitedTo` propres à `server.test.ts`, pas dans `test-support`.

---

## #207 — fix(questions): delete the media of a deleted question

*US-005 CA-44 et CA-44b ; US-016 CA-38 et CA-39 (réécrit) ; décisions #198, #199, #200 ; `DEBTS.md` (« Supprimer une question laisse ses fichiers sur le disque »).*

**Contexte.** `DELETE /api/v1/questions/:id` (US-005) ne passait pas par le service des médias : `uploads/questions/<id>-*` restait sur le disque sans question, et `GET /uploads/questions/:filename` le servait (US-016 CA-39, constat reporté de #199, livré tel quel par #200). Accord d'Olivier pour corriger. Comportement hors partie jouée (route de l'admin).

**Décision.** Choix du temps (b), écrits dans US-005 CA-44b et US-016 CA-39 :
1. La question est supprimée en base d'abord, puis ses fichiers (image et audio, seulement ceux dont le chemin est non nul).
2. Un fichier qui ne peut pas être supprimé (déjà absent, ou autre erreur) n'empêche pas la réponse `204` : log `WARN MEDIA_DELETE_FILE_ERROR` (`question_id`, `media_type`, `filename`, `error`), comme la suppression d'un média (US-016).
3. Log `INFO MEDIA_DELETED` (`question_id`, `media_type`, `filename`) pour chaque média de la question supprimée, émis aussi quand la suppression physique a échoué (même règle qu'US-016).
4. Une suppression refusée (`400 INVALID_UUID`, `404`, `409 QUESTION_IN_QUIZ`, `409 QUESTION_IN_GAME`, `401`, `403`, `429`) ne touche à aucun fichier.
5. Une question sans média : aucun accès au disque, aucun log de média.

Découpage (non observable) : `QuestionService.deleteQuestion` rend une promesse, que la route attend. `DefaultQuestionService` reçoit un `QuestionMediaRemover` (`questions/question-media-remover.interface.ts`, une méthode `removeMediaOf(question)`, qui ne refuse jamais) et l'attend après `QuestionRepository.delete`. `DefaultMediaService` l'implémente : pour chaque type de `MEDIA_FORMATS` au chemin non nul, `removeFile` (qui porte déjà le `WARN`) puis `reporter.deleted` ; la base n'est pas écrite. La composition (`index.ts`) donne au service des questions le même service des médias que la route.

Preuve : processus réel (`index.test.ts`, « US-005/CA-44 and CA-44b, US-016/CA-39 ») : image et audio envoyés, `204`, répertoire vide, `GET` des deux fichiers en `404`. Hub assemblé sur le vrai disque (`question-media-routes-server.test.ts`) : journaux, fichier déjà absent, `401` et `403` sans effet, question sans média. Tests unitaires des deux services (ordre base puis disque, attente du disque, refus `404`/`409` sans média supprimé). Pas de smoke test.
- **Écartées** : la route qui enchaîne les deux services (de la logique métier dans la route) ; `MediaStorage` et `MediaReporter` injectés dans `DefaultQuestionService` (la règle « supprimer, journaliser l'échec, journaliser la suppression » aurait vécu à deux endroits) ; une méthode de plus sur `MediaService` (ses clients, les routes, ne s'en servent pas : principe I) ; les fichiers avant la base (une question encore en base sans ses fichiers si la suppression en base échoue).

**Conséquences.** La dette « Supprimer une question laisse ses fichiers sur le disque (#198) » est retirée de `DEBTS.md`. Dette ajoutée : « Fichiers laissés par les suppressions de questions d'avant #207 » (aucun nettoyage des orphelins déjà sur le disque, ni de ceux d'un arrêt entre la base et le disque). Le constat 9 de #198 et le constat 4 de #199 (US-016) sont revus par cette décision.
- À challenger : (a) `QuestionMediaRemover` implémenté par `DefaultMediaService` plutôt que par une classe à part ; (b) `deleteQuestion` rendu `async` pour toutes ses implémentations (les doublures des tests restent synchrones) ; (c) les deux fichiers supprimés l'un après l'autre, pas en parallèle ; (d) aucun nettoyage des orphelins déjà sur le disque.

---

## #208 — fix(questions): keep the previous media when writing the new one fails

*US-016 CA-3, CA-4, CA-29, CA-37 et « Points de vigilance » (Suppression physique lors d'un remplacement, constat 8 de #198) ; US-017 CA-44 ; décisions #198, #202 ; `DEBTS.md` (« Médias : écriture non atomique, fichier en mémoire »).*

**Contexte.** Au remplacement d'un média (`POST /api/v1/questions/:id/media`), `DefaultMediaService.upload` supprimait l'ancien fichier puis écrivait le nouveau au même nom (`<uuid>-<type>.<ext>`) par un `writeFile` direct (`DiskMediaStorage`) : une écriture qui échouait (disque plein, par exemple) répondait `500`, la base gardait l'ancien chemin et le fichier avait disparu (ou restait à moitié écrit). Constat 8 de #198, dette « Médias : écriture non atomique ». Accord d'Olivier sur le lot ; comportement hors partie jouée (route de l'admin).

**Décision.**
1. `DiskMediaStorage.write` est atomique : les octets vont dans un fichier temporaire du même répertoire, au nom unique `<nom>.<uuid>.tmp` (ni `.jpg` ni `.wav` à la fin : hors du motif du `GET` des questions, CA-37, et de celui des jingles, US-017 CA-44, donc jamais servi), puis il est renommé sur le nom final, ce qui remplace l'éventuel fichier existant. Le contrat de `MediaStorage.write` (`common/media-storage.interface.ts`) le dit : sur refus, le fichier précédent de ce nom est intact et rien d'autre ne reste. Partagé avec les jingles : comportement observable inchangé pour eux.
2. Échec de l'écriture du temporaire ou du renommage : la promesse refuse avec l'erreur d'origine (la route répond `500`, CA-29), l'ancien fichier est intact, la base n'est pas écrite, le temporaire est effacé au mieux (un échec de cet effacement est tu).
3. Ordre de `DefaultMediaService.upload` : écrire le nouveau fichier, puis supprimer l'ancien s'il a un autre nom (`removeFile`, avec son `WARN MEDIA_DELETE_FILE_ERROR` en cas d'échec), puis la base, puis le log (`MEDIA_UPLOADED` ou `MEDIA_REPLACED`, inchangés). Un ancien fichier du même nom n'est pas supprimé à part : le renommage l'a remplacé. La suppression d'un ancien fichier d'un autre nom reste avant la base (CDC) et après l'écriture du nouveau (jamais perdu si le nouveau n'est pas écrit).
4. Constat reporté d'office (hors partie jouée) : un ancien fichier de même nom déjà absent au remplacement ne produit plus de `WARN MEDIA_DELETE_FILE_ERROR` ; l'upload répond `200` et `MEDIA_REPLACED` comme avant.

Preuve : `DiskMediaStorage` sur le vrai disque (`disk-media-storage.test.ts`) : disque plein simulé à mi-écriture (le `writeFile` réel de `node:fs/promises` écrit la moitié des octets puis refuse en `ENOSPC`, seul moyen portable de provoquer ce refus) : ancien contenu intact, aucun autre fichier ; nom final occupé par un répertoire (renommage refusé, sans simulation) : répertoire et contenu intacts, aucun autre fichier ; temporaire dans le même répertoire, hors des deux motifs servis (né vert, deux mutants tués à la main) ; deux écritures simultanées du même nom réussissent toutes deux. `DefaultMediaService` (stockage doublé qui refuse) : même nom et autre nom, refus propagé, aucun `removeFile`, base non écrite, aucun log ; ordre écriture puis base (même nom), écriture, suppression puis base (autre nom). Hub assemblé (`question-media-routes-server.test.ts`) : remplacement refusé par le disque (`500` standard, ancien fichier et chemin intacts, aucun log) ; ancien fichier déjà absent : `200`, `MEDIA_REPLACED`, aucun `WARN`. Pas de smoke test.
- **Écartées** : supprimer l'ancien fichier même de même nom après l'écriture (il serait effacé juste après avoir été remplacé) ; renommer l'ancien fichier en sauvegarde avant d'écrire puis le restaurer (deux renommages, et une restauration qui peut elle-même échouer) ; un générateur d'UUID injecté dans `DiskMediaStorage` pour le nom du temporaire (le nom n'est pas observable hors du stockage ; `node:crypto` reste dans `infrastructure/`, comme `node:fs`) ; un nettoyage des `*.tmp` à la construction du stockage (hors périmètre, dette).

**Conséquences.** La partie « écriture non atomique » de la dette #198 est soldée ; la dette devient « Médias : fichier en mémoire, répertoire supprimé pendant que le hub tourne (#198) ». Dette ajoutée : « Fichier temporaire d'un média laissé sur le disque (#208) » (arrêt brutal entre l'écriture et le renommage, ou temporaire que le disque refuse d'effacer). Le constat 8 de #198 (US-016) est revu par cette décision. La dette « Fichier d'un jingle orphelin si l'insertion échoue après l'écriture » n'est pas touchée (cible suivante du lot).
- À challenger : (a) le constat 4 (plus de `WARN` pour un ancien fichier de même nom déjà absent) ; (b) le disque plein simulé par un `writeFile` enveloppé (`vi.mock` de `node:fs/promises`), le reste du disque étant réel ; (c) l'effacement du temporaire tu en cas d'échec ; (d) le test des deux écritures simultanées, qui fige un comportement que le CDC ne décrit pas mais que le nom unique du temporaire exige.

---

## #209 — fix(sounds): delete the file of a refused jingle

*US-017 CA-21 et CA-35, « Réalisation de la tranche 6 » point 3 ; décisions #202, #205 ; `DEBTS.md` (« Fichier d'un jingle orphelin si l'insertion échoue après l'écriture »).*

**Contexte.** `DefaultSoundService.upload` écrit le fichier puis insère la ligne (#202). Depuis #205, un nom pris entre-temps (`insert` rend `false`) supprime le fichier et répond `409`. Toute autre insertion refusée (panne de la base) lève : la route répond le `500` standard (CA-35), mais le fichier restait seul dans `uploads/sounds/`, servi sous un UUID qu'aucune réponse n'a publié. Accord d'Olivier sur le lot ; comportement hors partie jouée (route de l'admin).

**Décision.** Choix figés par Olivier, écrits dans US-017 (« Réalisation de la tranche 6 » point 3, journal, « Suppression physique tolérante aux incohérences ») :
1. Une insertion qui lève après l'écriture : le fichier écrit est supprimé du disque, puis l'erreur d'origine remonte inchangée (réponse `500` standard, sans détail, CA-35). Aucun `SOUND_UPLOADED`.
2. Si cette suppression échoue : l'erreur d'origine remonte quand même (`500`), et l'échec est journalisé `WARN SOUND_DELETE_FILE_ERROR` (même chemin que `removeFile`, comme #205 et CA-21).
3. Rien d'autre ne change : le `409` du nom, l'ordre des contrôles, l'écriture.

Découpage (non observable) : `DefaultSoundService.insertOrRemoveFile` porte les deux refus de l'insertion (`false` changé en `SoundAlreadyExistsError`, ou erreur de la base) : `removeFile` puis l'erreur relevée. Le dépôt n'est pas touché.

Preuve : tests unitaires du service (`default-sound-service.test.ts`, dépôt SQLite réel dont `insert` est doublé pour lever) : erreur d'origine propagée, fichier supprimé, aucun log ; suppression qui échoue : erreur d'origine propagée, `SOUND_DELETE_FILE_ERROR`. Hub assemblé (`sound-routes-server.test.ts`, SQLite en mémoire et vrai disque) : un déclencheur SQLite (`RAISE(ABORT)` avant l'insertion) refuse la ligne après l'écriture : `500` standard, `uploads/sounds/` vide, aucun log. Pas de smoke test.
- **Écartées** : un id déjà en base au hub assemblé (générateur d'UUID qui rend deux fois le même id) comme preuve sur le vrai disque : le second envoi écrit au même nom de fichier que le jingle stocké, et la suppression effacerait le fichier de ce jingle, cas que des UUIDv7 rendent impossible et que le CDC ne décrit pas ; le dépôt qui supprime le fichier (il ne connaît pas le disque) ; un `try`/`catch` à part du `false` du nom (deux sites pour la même règle « refus de l'insertion, fichier supprimé »).

**Conséquences.** La partie « insertion refusée » de la dette « Fichier d'un jingle orphelin si l'insertion échoue après l'écriture » est soldée ; la dette devient « Fichier d'un jingle refusé que le disque refuse de supprimer (#202, #205, #209) » (le disque qui refuse, ou un arrêt du hub entre l'écriture et l'insertion). Dernière cible du lot « hub fichiers médias ».
- À challenger : (a) le `false` du dépôt changé en `SoundAlreadyExistsError` dans le `try`, attrapé par le même `catch` que l'erreur de la base ; (b) le déclencheur SQLite comme panne de la base au hub assemblé ; (c) un id déjà en base laissé sans preuve au hub assemblé (voir Écartées).

## #210 — test: keep each real hub test on its own hub

*`DEBTS.md` (« Tests qui écoutent sur un port fixe… », point (2)) ; run CI 48544838461 de `main` (2026-12-10).*

**Antécédent.** Le 2026-11-20 (run CI 44681047505 de `main`, squash de #158), trois tests de `src/server.test.ts` échouaient en `listen EADDRINUSE: address already in use 0.0.0.0:3000` : ils écoutaient tous sur 3000 pendant que `US-001/CA-5` de `index.test.ts` lançait un vrai hub sur 3000 dans un autre worker (sonde : 3000 tenu en externe, 44 échecs sur 48). Le `test(server)` « stop the server tests from colliding on port 3000 » a donné le port `0` à la configuration partagée de `server.test.ts` et remplacé `listen` par un doublon (`withoutListening`) dans les quatre tests qui lisent « 3000 » dans un message (CA-3 ×2, CA-4 ×2) : 48 verts avec 3000 tenu en externe, six mutants tués.

**Contexte.** `src/index.test.ts` lance de vrais hubs (`tsx src/index.ts`) sur un port que `freePort` a ouvert puis fermé. Entre la fermeture et le `listen` du hub, un autre serveur de la suite (autre worker Vitest, autre `JWT_SECRET`) peut prendre ce port : le hub s'arrête en `EADDRINUSE`, mais `waitUntilListening` ne faisait que se connecter au port, voyait l'autre serveur et rendait la main ; `US-004/CA-10` a ainsi reçu `401` au lieu de `404`.

**Décision.** Outillage de test seul, aucun code de production :
1. `waitUntilListening(hub, port)` ne rend la main qu'une fois que le hub lui-même a écrit, dans le log de Fastify sur sa sortie standard, `"Server listening at http://127.0.0.1:<port>"`, et échoue dès que le hub s'arrête avant. Ce signal plutôt que l'annonce de démarrage (US-001 CA-2/CA-3) : Fastify l'écrit depuis l'adresse réellement liée (`server.address().port`), alors que l'annonce répète le port de la configuration ; le cas `127.0.0.1` est présent sur toute machine, y compris sous `loopback-only-network.mjs`.
2. `startHubOnFreePort(overrides, nextPort = freePort)` sonde un port libre, lance le hub et attend son propre signal ; si le hub s'arrête en `EADDRINUSE`, il recommence sur un nouveau port libre, trois tentatives au plus, puis échoue en nommant ses tentatives. Toute autre panne est rendue aussitôt. `nextPort` n'existe que pour rendre la course déterministe dans les tests du helper.
3. Les 33 tests et helpers qui enchaînaient `freePort`, `startHub` et `waitUntilListening` passent par lui. Gardent leur logique : les tests du port 3000 (`DEFAULT_PORT`), d'un port occupé, d'un `PORT` invalide, d'un `PORT` lu dans `.env` (le port est écrit dans le fichier avant le lancement) et du test qui compare le `PORT` réel à celui du `.env` ; ceux-là profitent seulement du point 1 (échec franc, jamais un autre serveur). Les six cas `US-001/CA-10` d'un `SQLITE_DB_PATH` écrit dans un `.env` qui attendent l'écoute y passent aussi (correction après revue) : le `.env` n'y porte que `SQLITE_DB_PATH`, il est écrit une fois avant la première tentative et une relance le relit tel quel. Exception : les tests de refus (`.env` compris, `startRefusedWithEnvFile`), qui n'écoutent jamais, gardent `freePort` puis `startHub` : un port pris ne s'y distingue pas du refus ; leur contrôle « rien ne répond sur le port » peut rougir à tort si un autre serveur l'a pris (`DEBTS.md`, point (4)).

Preuve : `describe('real hub test support…')` de `index.test.ts`, la course rejouée de façon déterministe par un serveur étranger (`occupyPort`) qui tient le port avant le hub ; mutations à la main listées dans le commit `spec:`.

**Conséquences.** Point (2) de la dette des ports soldé pour `index.test.ts` ; restent `assembled-hub.ts`, `upload-hub.ts` et `CA-1` de `server.test.ts`, qui échouent franchement en `EADDRINUSE`.
- À challenger : (a) le log de Fastify, détail du framework et non comportement du CDC, comme signal d'écoute (une montée de Fastify qui en change le texte fait échouer tous les vrais hubs, franchement) ; (b) trois tentatives ; (c) le paramètre `nextPort`, qui n'a pour consommateur que les tests du helper.

## #211 — test: restart an in-process hub on another free port

*`DEBTS.md` (« Tests qui écoutent sur un port fixe… », point (2)) ; décision #210.*

**Contexte.** #210 a soldé la course du port sondé puis fermé pour les hubs lancés en processus fils (`index.test.ts`). Restaient les hubs lancés dans le processus des tests par `QuizServer.start()` sur un port que `freePort` (`assembled-hub.ts`) ou `reserveFreePort` (`server.test.ts`) avait ouvert puis fermé : `assembled-hub.ts` et ses appelants (`jingle-hub`, `media-file-routes-server`, `game-state-sync-hub`, `heartbeat-hub`, `abandoned-game-hub`), `upload-hub.ts`, et `CA-1`, `CA-3` « should display the configured port » et `CA-4` « should display the configured port within the fallback message » de `server.test.ts`. Un autre serveur du run qui prend le port entre la sonde et le `listen` fait rejeter `start()` en `EADDRINUSE` : échec franc, jamais un faux vert (contrairement à #210, rien ne pouvait parler au serveur d'un autre test).

**Décision.** Outillage de test seul, aucun code de production :
1. `startOnFreePort(build, nextPort = freePort)` (`src/test-support/hub-on-free-port.ts`) reçoit une fabrique `port => QuizServer`, sonde un port libre, construit le hub et le démarre ; si `start()` rejette, l'instance qui a échoué est arrêtée (`stop()`), puis : sur `EADDRINUSE`, un hub NEUF est construit sur un autre port libre (une instance Fastify qui a échoué au `listen` ne se réutilise pas), 3 tentatives au plus, puis échec « The hub of the test found its port taken on each of 3 attempts » avec le dernier `EADDRINUSE` pour cause ; toute autre erreur est relancée telle quelle, sans autre tentative. Il rend le hub démarré et son port. Même règle et même nombre de tentatives que `startHubOnFreePort` (#210) ; `nextPort` n'existe que pour rendre la course déterministe dans les tests du helper.
2. `freePort` passe de `assembled-hub.ts` à `hub-on-free-port.ts`, son seul utilisateur ; `reserveFreePort` de `server.test.ts` est supprimé.
3. Tous les démarrages cités au contexte passent par lui. `CA-1` démarre le serveur dans son `beforeEach` (ses deux tests n'appellent plus `start()`). Dans `game-state-sync-hub.test.ts`, les deux hubs redémarrés en cours de test prennent un nouveau port libre au lieu de celui du hub qu'ils remplacent : les clients passent par le port du module, qui suit.
- **Écarté** : le port `0`, qui supprimerait la course, parce que `QuizServer` n'expose pas le port réellement lié : ce serait un changement de production.

Preuve : `src/test-support/hub-on-free-port.test.ts`, la course rejouée par un serveur du test qui tient le port sur `0.0.0.0` avant le hub (`probeFinding`) : relance sur un autre port avec arrêt du hub qui a échoué, `ERR_SOCKET_BAD_PORT` (port `-1`) rendu tel quel sans second hub, abandon après 3 ports pris. Sept mutations à la main, toutes tuées (listées dans la PR). Pas de smoke test.

**Conséquences.** Point (2) de la dette des ports soldé ; restent le port fixe 3001 de `ws-route.test.ts`, `US-001/CA-5` sur 3000 et les tests de refus de `index.test.ts` (points (1), (3) et (4), numéros gardés).
- À challenger : (a) l'arrêt de l'instance qui a échoué aussi pour une erreur autre qu'`EADDRINUSE` (non dicté, rien ne la rendrait à l'appelant) ; (b) le redémarrage sur un autre port dans `game-state-sync-hub.test.ts` ; (c) deux helpers de même règle, `startHubOnFreePort` (processus fils) et `startOnFreePort` (processus des tests), qui ne partagent ni leur signal d'échec ni leur type de hub (duplication nommée dans `DEBTS.md`).

## #212 — test(websocket): start each websocket test hub on its own free port

*`DEBTS.md` (« Tests qui écoutent sur un port fixe… », point (1) ; « Mutants : faux « tués » par collision de port ») ; décision #211.*

**Contexte.** Le `beforeEach` de `src/websocket/ws-route.test.ts` démarrait un vrai hub (`QuizServer.start()`) sur le port fixe 3001 pour chacun de ses 303 tests. Si 3001 est tenu (autre fichier, machine, Stryker dans un seul processus), le démarrage rejette en `EADDRINUSE` et tout le fichier rougit ; sous Stryker, ces échecs pouvaient tuer des mutants à tort.

**Décision.** Outillage de test seul, aucun code de production : le `beforeEach` construit son hub par `startOnFreePort` (#211), la fabrique recevant le port pour la configuration serveur (`serverConfiguration({ ..., port })`) ; le port rendu alimente les URL `ws://localhost:${port}/ws`. La règle reste celle de #211 (hub neuf par tentative, `EADDRINUSE` seul, 3 tentatives).
- **Écarté** : le port `0`, pour la même raison qu'en #211 (`QuizServer` n'expose pas le port réellement lié : changement de production) ; un test gardé dans la suite qui tient 3001 (il ferait dépendre la suite d'un port fixe, ce qu'on retire, et ne prouverait qu'un détail d'outillage déjà prouvé par `hub-on-free-port.test.ts`).

Preuve : expérience à la main, un serveur `node:net` étranger tenant `0.0.0.0:3001` pendant tout le run : avant, 303 échecs sur 303 (`listen EADDRINUSE: address already in use 0.0.0.0:3001`) ; après, 303 verts, et suite complète verte (104 fichiers, 4154 tests, 22 sautés). Pas de smoke test.

**Conséquences.** Point (1) de la dette des ports soldé ; restent `US-001/CA-5` sur 3000 et les tests de refus de `index.test.ts` (points (3) et (4), numéros gardés). La cause connue des faux « tués » de Stryker est retirée, sans remesure complète : la dette reste ouverte jusqu'à la prochaine mesure.
- À challenger : (a) une preuve par expérience décrite plutôt que par un test de la suite ; (b) la configuration serveur construite dans la fabrique à chaque tentative, au lieu d'une fois.

## #213 — test(startup): prove the default port without opening port 3000

*`DEBTS.md` (« Tests qui écoutent sur un port fixe… », point (3)) ; décisions #210 à #212.*

**Contexte.** Trois tests de `src/index.test.ts` dépendaient du vrai port 3000 de la machine : `US-001/CA-5` (`PORT` absente) lançait un vrai hub sur 3000 et acceptait, si 3000 était tenu, l'échec `EADDRINUSE` qui nomme `:3000` (preuve faible) ; `US-001/CA-4 et CA-5` (repli `localhost:3000`) était sauté par une sonde (`defaultPortSkipReason`) dès que 3000 était occupé ; `US-001/CA-7` (`PORT` invalide) vérifiait que rien ne répond sur 3000, faux rouge dès qu'un autre processus (le hub local du développeur) le tient.

**Décision.** Outillage de test seul, aucun code de production : un module préchargé dans le hub en processus fils, `src/test-support/redirected-default-port.mjs`, sur le modèle de `loopback-only-network.mjs` (inerte sans sa variable, jamais chargé par la production, combinable avec lui : deux `--import` dans `NODE_OPTIONS`). Avec `REQUESTED_PORTS_FILE`, il enveloppe `net.Server.prototype.listen` : chaque port demandé sous forme d'objet d'options (la forme de Fastify, `server.listen({ port, host })`) est ajouté à ce fichier, une ligne par appel, rien sur la console ; un `listen` demandé sur 3000 lie le port `0`, choisi par le système. Les trois tests le préchargent : le premier vérifie le port demandé (`3000`), un port lié autre que 3000 et joignable, et l'annonce `:3000` ; le deuxième, le port demandé et le repli `localhost:3000`, sans saut ; le troisième, qu'aucun port n'est demandé. La sonde `defaultPortSkipReason` et ses constantes disparaissent.
- **Écarté** : un port libre sondé par le test puis passé au module, qui rouvrait la course du port sondé puis fermé (#210) sans rien prouver de plus ; le port `0` n'en a pas. Écarté aussi : passer le port par `PORT`, qui ne prouverait plus le défaut.

Preuve : mutations à la main décrites dans les commits `spec:` (défaut de `readPort` à 3001, redirection retirée, consignation retirée, repli sur `127.0.0.1`, module du réseau non combiné, validation de `PORT` retirée : ce dernier mutant survivait à l'ancien contrôle `canConnect(3000)`). Expérience à la main, un serveur `node:net` tenant `0.0.0.0:3000` : sur `main`, le premier test passe par l'échec `EADDRINUSE`, le deuxième est sauté, le troisième échoue (×2) ; sur la branche, les quatre cas passent. Pas de smoke test.

**Conséquences.** Point (3) de la dette des ports soldé ; reste le point (4). Aucun test de la suite n'ouvre plus le port 3000.
- Limite assumée : les tests prouvent le port que le hub **demande**, pas une écoute réelle sur 3000 ; que Node lie le port demandé n'est plus observé sur 3000. Le contrôle du troisième test ne regarde que la forme objet de `listen` : si Fastify en changeait, le premier test rougirait (rien de consigné), pas le troisième seul.
- Limite assumée (relevée par la revue de la PR #350) : la valeur 3000 est écrite deux fois, dans `src/test-support/redirected-default-port.mjs` (`DEFAULT_PORT`, le port redirigé) et dans `src/common/read-port.ts` (`DEFAULT_PORT`, le défaut de production). Si le défaut de production changeait, le module cesserait de rediriger sans le dire et les tests ouvriraient le vrai nouveau port le temps de leur exécution. Filet : les deux tests `US-001/CA-5` (`PORT` absente) et `US-001/CA-4 et CA-5` (repli) rougissent, puisqu'ils attendent 3000 demandé et annoncé (constaté avec le mutant « défaut de `readPort` à 3001 » : pas de faux vert). Dette nommée dans `DEBTS.md` (« Port 3000 écrit deux fois par les tests du port par défaut »).
- À challenger : (a) l'enveloppe de `net.Server.prototype.listen`, détail de Node et de Fastify et non comportement du CDC ; (b) le port `0` plutôt qu'un port libre fourni par le test ; (c) un fichier comme canal de consignation (une variable, un fichier par hub, dans le dossier de travail du test).

## #214 — refactor: share the restart rule of a hub on a free port

*`DEBTS.md` (« Relance d'un hub sur un autre port libre écrite deux fois ») ; décisions #210 et #211.*

**Contexte.** La règle de relance d'un hub des tests sur un autre port libre était écrite deux fois : `startHubOnFreePort` (`src/index.test.ts`, hub en processus fils, port pris lu sur sa sortie d'erreur, abandon « The hub found its port taken on each of 3 attempts. Last console: … ») et `startOnFreePort` (`src/test-support/hub-on-free-port.ts`, `QuizServer` du processus des tests, port pris lu sur le rejet de `start()`, abandon « The hub of the test found its port taken on each of 3 attempts »), chacune avec sa sonde `freePort` : celle d'`index.test.ts` sondait `127.0.0.1` et évitait 3000, celle de `test-support` sondait l'hôte par défaut et ne l'évitait pas. Les deux hubs écoutent pourtant sur `0.0.0.0` (`src/quiz-server.ts`).

**Décision** (choix d'Olivier). Outillage de test seul, aucun code de production :
1. La boucle et la sonde sont écrites une fois, dans `src/test-support/hub-on-free-port.ts`. `startOnFreePortWith(attemptOn, portTaken, nextPort = freePort)` décide relance, abandon ou relance interdite ; chaque type de hub lui donne sa tentative (`port => { hub, started }`, le démarrage sur ce port) et sa façon de reconnaître un port pris (`(hub, failure) => boolean`). Règle inchangée : 3 tentatives, `EADDRINUSE` seul relancé, toute autre panne rendue aussitôt. `startOnFreePort` lui donne un `QuizServer` arrêté par `stop()` quel que soit l'échec de son démarrage (garantie de #211 gardée) ; `startHubOnFreePort` d'`index.test.ts`, un hub fils attendu par `waitUntilListening` et reconnu par `EADDRINUSE` sur sa sortie d'erreur.
2. Une seule sonde `freePort` : elle écoute sur `0.0.0.0`, comme le vrai `listen` du hub, et ne rend jamais le port par défaut du hub (elle sonde à nouveau). Ce port est lu de la règle de production, `readPort({})`, et non écrit une troisième fois (dette « Port 3000 écrit deux fois », #213). Le `0` n'est pas filtré : un `listen` réussi sur le port `0` rend toujours un port attribué. La sonde locale d'`index.test.ts` disparaît ; ses tests de refus et `awaitedPort` prennent la sonde partagée.
3. Un seul message d'abandon pour les deux hubs, « The hub of the test found its port taken on each of 3 attempts », la dernière erreur en `cause` ; pour le hub fils, la console reste lisible dans la cause, l'erreur de `waitUntilListening` la contenant.

Preuve : `freePort` sous test avec une sonde du système injectée (`probe`, comme `nextPort`, n'existe que pour les tests du helper) : 3000 refusé puis 3001 rendu, 2999 et 3001 rendus tels quels ; le test d'abandon du hub fils (`describe('real hub test support…')`) exige le nouveau message et la console (`EADDRINUSE`) dans la cause. Mutations à la main, toutes tuées sauf l'hôte de la sonde (listées dans la PR). Pas de smoke test.

**Conséquences.** Dette « Relance d'un hub sur un autre port libre écrite deux fois » soldée.
- Limite assumée : l'hôte `0.0.0.0` de la sonde n'est prouvé par aucun test, le système choisissant le port ; le remettre sur l'hôte par défaut laisse la suite verte. Nommée dans `DEBTS.md` (« Hôte `0.0.0.0` de la sonde `freePort` prouvé par aucun test »).
- À challenger : (a) la tentative rendue comme `{ hub, started }` plutôt qu'une promesse du hub démarré, pour que la reconnaissance du port pris du hub fils lise sa sortie d'erreur sans que la boucle connaisse le type de hub ; (b) le paramètre `probe` de `freePort`, qui n'a pour consommateur que ses tests ; (c) `readPort({})` comme source du port à éviter, qui couple l'outillage de test à la règle de production.

## #215 — test(startup): prove that a refused hub never asks to listen

*`DEBTS.md` (« Tests qui écoutent sur un port fixe ou sur un port sondé puis fermé », point (4)) ; décisions #210 et #213.*

**Contexte.** Les tests de `src/index.test.ts` où le hub doit refuser de démarrer (US-001 CA-1, CA-7 par le `.env`, CA-9, CA-10, US-003 CA-20, CA-21, copie non éditée de `.env.example`) vérifiaient `canConnect(port)` faux sur un port que `freePort` avait ouvert puis fermé ; `US-001/CA-5` « prefers the PORT of the real environment to the PORT of the .env file » vérifiait de même que rien ne répond sur le port du `.env`. Un autre serveur du run qui prend ce port les fait rougir à tort (#210, point 3). Le contrôle était aussi faible : un hub refusé qui écoute puis sort en code `1` le passait, le port étant refermé avant la connexion du test.

**Décision** (choix d'Olivier). Outillage de test seul, aucun code de production :
1. Les quinze contrôles `canConnect(port)` faux sur port sondé lisent le hub lui-même, par le fichier des ports demandés que remplit le module préchargé de #213 : un hub refusé n'a demandé **aucun** port (`requestedPorts()` vide) ; pour `US-001/CA-5`, seul le port de l'environnement réel est demandé. Les hubs de ces tests sont lancés avec `withRequestedPortsRecorded(...)`, qui garde dans `NODE_OPTIONS` les modules déjà préchargés.
2. Le module sert désormais aux refus, où le port par défaut ne joue aucun rôle : `redirected-default-port.mjs` devient `src/test-support/requested-ports.mjs`, et le helper `withRedirectedDefaultPort` devient `withRequestedPortsRecorded` (choix de nommage de l'agent). Comportement du module inchangé (même variable `REQUESTED_PORTS_FILE`, même redirection de 3000).
3. Les tests de refus gardent `freePort` pour leur `PORT` : un mutant qui écouterait quand même ne prendrait pas le port d'un autre serveur. `canConnect` reste pour les contrôles positifs (`US-001/CA-1`, `US-001/CA-5` sur le port lié).
- **Hors périmètre** : `US-001/CA-8` sur le port privilégié 80, qui garde `canConnect(80)` : le test se saute en root et quand sa sonde voit 80 occupé, et seul root peut l'ouvrir, donc aucun serveur du run ne le prend entre la sonde et le test.
- **Écarté** : ajouter le module à tous les hubs de `startHub` (chaque hub des tests chargerait un module de test, y compris ceux qui prouvent le démarrage tel que `npm start` le fait) ; supprimer `freePort` des tests de refus au profit d'un port fixe (voir point 3).

Preuve : mutations à la main décrites dans le commit `spec:` (hub refusé qui écoute sur son `PORT` puis sort en code `1` : survivant à tous les anciens contrôles sur `main`, tué par les nouveaux, 63 cas en root et 5 de plus sous un compte non-root pour les quatre sites des permissions ; hub qui écoute aussi sur le port du `.env` : tué). Expérience à la main, chaque port rendu par `freePort` tenu par un serveur `node:net` étranger sur `0.0.0.0` (seul le port du `.env` pour `US-001/CA-5`) : sur `main`, les quinze sites rougissent (`expected true to be false`) ; sur la branche, ils passent. Pas de smoke test.

**Conséquences.** Point (4) soldé : la dette « Tests qui écoutent sur un port fixe ou sur un port sondé puis fermé » est retirée de `DEBTS.md`. Les tests qui lancent un hub par `startHub` sur un port sondé sans relance (heure de lancement, `US-001/CA-3`, `PORT` lu du `.env`, `US-001/CA-5` du `.env`) échouent franchement en `EADDRINUSE` (#210, point 1), sans faux vert : ce risque de faux rouge reste, nommé dans `DEBTS.md` (« Hubs de `index.test.ts` qui doivent écouter, lancés sur un port sondé sans relance », ajouté après la revue de la PR #352).
- Limite assumée : comme en #213, les tests prouvent le port que le hub **demande** par la forme objet de `listen` (celle de Fastify) ; un hub qui écouterait par une autre forme ne serait pas vu par ces contrôles.
- À challenger : (a) le renommage du module et du helper ; (b) `freePort` gardé pour le `PORT` d'un hub qui n'écoute jamais ; (c) l'absence du fichier des ports comme preuve du refus, qui suppose que le module est bien chargé (filet : les tests du port 3000 et `US-001/CA-5` exigent un port consigné avec le même helper).

## #216 — test(startup): restart the last startup hubs on another free port

*`DEBTS.md` (« Hubs de `index.test.ts` qui doivent écouter, lancés sur un port sondé sans relance », revue de la PR #352) ; décisions #210, #214 et #215.*

**Contexte.** Cinq cas de `src/index.test.ts` lançaient encore `startHub(String(port))` sur un port rendu par `freePort`, sans relance : `US-001/CA-2` (heure de lancement, deux fuseaux), `US-001/CA-3` (première IPv4 hors boucle locale) et les deux tests `US-001/CA-5` du `.env` (« reads the port from a .env file… », « prefers the PORT of the real environment… »). Un autre serveur du run qui prend le port entre la sonde et le `listen` les faisait rougir à tort (`EADDRINUSE`), jamais en faux vert. #210 (point 3) avait gardé les deux tests du `.env` hors de la relance parce que le port y est écrit dans le fichier avant le lancement ; `US-001/CA-2` et `US-001/CA-3` n'avaient pas de raison écrite.

**Décision** (choix d'Olivier). Outillage de test seul, aucun code de production :
1. `startHubOnFreePort` reçoit ses options dans un objet, `{ nextPort, beforeEachAttempt }` : `nextPort` (tests du helper seulement, #210) y passe de la position 2 à une clé nommée, et `beforeEachAttempt(port)`, rien par défaut, est appelé à chaque tentative, avec le port de la tentative, juste avant le lancement de son hub. Une seule règle de relance (`startOnFreePortWith`, #214) ; pas d'aide dédiée au `.env`.
2. `US-001/CA-2` et `US-001/CA-3` passent par `startHubOnFreePort` sans option. Pour `US-001/CA-2`, l'instant `before` est pris avant la première tentative : une relance n'élargit la fenêtre que de quelques secondes, loin des 11 heures au moins qui séparent les fuseaux du test d'UTC (UTC+14, UTC−11) ; l'assertion « pas en UTC » reste sûre.
3. « reads the port from a .env file » : `PORT` reste absent de l'environnement, le `.env` est réécrit à chaque tentative avec le port de la tentative.
4. « prefers the PORT of the real environment » : à chaque tentative, le fichier des ports demandés est vidé et le `.env` reçoit un port différent du port réel par construction (`anotherPortThan` : port + 1, port − 1 à 65535), jamais une seconde sonde qui pourrait rendre le même port. Ce port n'a pas besoin d'être libre : le hub ne doit jamais le demander, ce que `requestedPorts()` prouve toujours, strictement (`[port réel]`).
- **Écarté** : un troisième paramètre positionnel (chaque appel du `.env` aurait répété `freePort` pour atteindre le troisième rang) ; une aide propre au `.env` à côté de la relance (deux règles) ; un second `freePort` pour le port du `.env` (il peut rendre le port réel, et le test ne prouverait plus rien).

Preuve : un test rouge puis vert de `beforeEachAttempt` (`describe('real hub test support…')`, premier port tenu par un serveur étranger : appelé deux fois, avec le port de chaque tentative, avant son hub), trois mutants à la main tués (appel après `startHub`, port + 1, premier essai seul). Expérience à la main, patch temporaire non committé où chaque appel impair de `freePort` rend un port tenu par un serveur étranger sur `0.0.0.0`, chaque cas lancé seul : avant, les cinq cas rougissent (`EADDRINUSE`) ; après, ils passent. Mutants à la main tués : `index.ts` qui lit le `.env` avec `override`, `index.ts` qui ne lit pas le `.env`, et, sous le patch, le fichier des ports demandés non vidé avant chaque tentative. Pas de smoke test.

**Conséquences.** La dette « Hubs de `index.test.ts` qui doivent écouter, lancés sur un port sondé sans relance » est retirée de `DEBTS.md`. Tous les hubs de `index.test.ts` qui doivent écouter passent par la relance, sauf ceux qui prouvent un port occupé ou `waitUntilListening` lui-même.
- `anotherPortThan` est lui-même sous test (itération après revue) : un `it.each` de `describe('real hub test support…')` (1234 → 1235, 65535 → 65534) tue les deux mutants à la main, l'aide qui rend le port réel (« prefers the PORT of the real environment » passerait alors sans rien prouver) et la branche `port === MAX_PORT` retirée (65535 est un port éphémère possible sous Windows). La limite assumée d'abord est levée ; aucun faux vert connu ne reste.
- À challenger : (a) l'objet d'options, qui change les deux appels existants de `nextPort` ; (b) `beforeEachAttempt` synchrone ; (c) une preuve par expérience décrite plutôt que par un test de la suite (précédent de #212).

## #217 — test(startup): tell the preloaded module which default port to redirect

*`DEBTS.md` (« Port 3000 écrit deux fois par les tests du port par défaut », revue de la PR #350) ; décisions #213, #214 et #215.*

**Amendée par #219** : le module ne contrôle plus la plage 1..65535 (point 2 ci-dessous) mais seulement des chiffres ASCII ; `0` et 65536, refusés dans la Preuve ci-dessous, sont désormais chargés, et la plage recopiée nommée dans les Conséquences n'est plus une dette de `DEBTS.md`. Le texte ci-dessous décrit l'état d'avant #219.

**Contexte.** `src/test-support/requested-ports.mjs` redirigeait vers le port `0` un `listen` demandé sur 3000, écrit en dur (`DEFAULT_PORT`), alors que le défaut de production vit dans `src/common/read-port.ts` (`DEFAULT_PORT = "3000"`, non exporté). Un défaut de production changé aurait fait cesser la redirection sans le dire, et les tests du port par défaut auraient ouvert le vrai nouveau port le temps de leur rouge.

**Décision** (choix d'Olivier). Outillage de test seul, aucun code de production :
1. Source unique du port à rediriger : l'API publique `readPort({})`, comme la sonde `freePort` (#214). `DEFAULT_PORT` de `read-port.ts` n'est pas exporté : `npm run knip:production` refuserait un export lu par un test seul (#111).
2. Le module ne connaît plus aucun port : il redirige vers le port `0` le port nommé par une nouvelle variable, `REDIRECTED_PORT`, que `withRequestedPortsRecorded` (`src/index.test.ts`) passe à `String(readPort({}))`. Avec `REQUESTED_PORTS_FILE`, un `REDIRECTED_PORT` absent ou qui n'est pas un entier de 1 à 65535 écrit en chiffres arrête le processus au chargement, avec un message qui nomme `REDIRECTED_PORT` ; sans `REQUESTED_PORTS_FILE`, le module reste inerte.
3. Les assertions des tests `US-001/CA-5` (`PORT` absente) et `US-001/CA-4 et CA-5` (repli) gardent la valeur 3000 du CDC (`DEFAULT_PORT` d'`index.test.ts`) : c'est l'attendu de la spec, pas une duplication.
- **Écarté** : exporter `DEFAULT_PORT` de `read-port.ts` (refusé par `knip:production`, et un code de production changé pour un test) ; garder un défaut de 3000 dans le module quand `REDIRECTED_PORT` manque (la duplication resterait, en silence).

Preuve : tests nés verts dans `describe('real hub test support…')`, le module chargé seul par `node --import=<module>` :
- refus pour une valeur absente, `''`, `abc`, `3000x`, `' 3000'`, `0` et 65536 : code de sortie 1 (exception au chargement d'un `--import`, constaté sous Node v26.15.0) et une ligne de la sortie d'erreur qui commence par `Error: requested-ports.mjs: ` et nomme `REDIRECTED_PORT`. C'est la ligne du message, et non l'extrait de source que Node imprime avec le `throw`, qui nomme la variable quel que soit le message (revue de la PR #354 : les mutants « message sans le nom » et « `.trim()` » survivaient à l'assertion `toContain` d'abord écrite ; ils rougissent maintenant) ;
- chargement pour 1, 3000 et 65535 ; inerte sans `REQUESTED_PORTS_FILE` ;
- redirection du port donné, et d'aucun autre (ajoutée après la revue de la PR #354 : seul 3000 était jamais passé, et `=== 3000` remis en dur dans le module passait toute la suite) : un processus qui écoute comme Fastify sur un port P autre que 3000, tenu par un autre serveur, avec `REDIRECTED_PORT` valant P, lie un autre port sans `EADDRINUSE` et consigne P ; un port libre sondé par `freePort`, autre que `REDIRECTED_PORT`, est lié tel quel et consigné. Mutants tués à la main : `=== 3000`, toujours rediriger, `!==`, port lié consigné au lieu du port demandé.

Mutants de la première version tués à la main : six du module et un d'`index.test.ts` (listés dans le premier commit `spec:`). La suite prouve donc la source unique en deux temps : le module redirige le port qu'on lui donne (ci-dessus), et le helper lui donne `readPort({})`. Mutation à la main du défaut de `readPort` à 3001, de bout en bout, port 3001 tenu par un serveur `node:net` étranger sur `0.0.0.0` : les deux tests du port par défaut rougissent sur l'annonce attendue de 3000, le hub ayant lié un port choisi par le système, sans `EADDRINUSE` (3001 jamais ouvert). Pas de smoke test.

**Conséquences.** La dette « Port 3000 écrit deux fois par les tests du port par défaut » est retirée de `DEBTS.md`.
- Limite assumée : un `withRequestedPortsRecorded` qui oublierait `REDIRECTED_PORT` ferait refuser tous ses hubs au chargement ; les tests de refus (`requestedPorts()` vide) passeraient alors sans rien prouver. Filet, comme en #215 (c) : les tests du port 3000 et `US-001/CA-5` (environnement réel contre `.env`) exigent un port consigné avec le même helper (constaté pour `US-001/CA-5` « asks to listen on port 3000 », rouge avec le message du module).
- Cette limite et la plage 1..65535 recopiée dans le module (le `.mjs` ne peut pas importer `read-port.ts`) sont nommées dans `DEBTS.md`.
- À challenger : (a) une variable de plus plutôt qu'un argument du module ; (b) l'échec au chargement plutôt qu'un module inerte sans `REDIRECTED_PORT` ; (c) le test du module dans `index.test.ts` plutôt que dans un fichier de test à part.

## #218 — test(startup): prove the free port probe listens on the host of the hub

*`DEBTS.md` (« Hôte `0.0.0.0` de la sonde `freePort` prouvé par aucun test », revue de la PR #351) ; décision #214.*

**Contexte.** La sonde par défaut de `freePort` (`portFreeOnTheSystem`, `src/test-support/hub-on-free-port.ts`) écoute sur `0.0.0.0`, comme le `listen` du hub (`src/quiz-server.ts`). Le système choisissant le port, la remettre sur l'hôte par défaut laissait la suite verte : mutant survivant, nommé en #214.

**Décision** (choix d'Olivier, option A). Un test seul, aucune ligne de production touchée ni module nouveau :
1. Un `describe` voisin de celui de `freePort` (« the probe asks the system for a free port on every IPv4 interface, where the hub listens ») espionne `Server.prototype.listen` de `node:net` sans en changer l'effet (`vi.spyOn`, restauré en `afterEach`) et exige qu'un appel de `freePort()` sans sonde injectée demande le port `0` (choisi par le système) sur l'hôte `0.0.0.0`. Le port et l'hôte sont lus de chaque appel, qu'ils soient donnés à la suite (`listen(0, "0.0.0.0", <rappel>)`) ou en options (`listen({ port: 0, host: "0.0.0.0" }, <rappel>)`, la forme de `src/quiz-server.ts`) : une sonde réécrite dans l'autre forme, de comportement égal, laisse le test vert (revue de la PR #355 ; l'assertion positionnelle d'abord écrite y rougissait).
2. L'assertion porte sur l'appel demandé, pas sur un port observé : un port libre sur un autre hôte ne se distingue pas d'un port libre sur `0.0.0.0` par le résultat.
- **Écarté** : un module préchargé qui consigne l'hôte demandé, comme `requested-ports.mjs` (la sonde tourne dans le processus des tests, un espion suffit) ; l'hôte lu d'une source unique partagée avec `src/quiz-server.ts` (code de production touché, et un export lu par l'outillage de test seul).

Preuve : test né vert ; mutations à la main dans `portFreeOnTheSystem`, restaurées après chacune : hôte retiré (hôte par défaut), `127.0.0.1`, `::`, port 1234 au lieu de `0`, forme options sans hôte, forme options sur `127.0.0.1` : toutes rouges ; forme options sur `0.0.0.0` : verte, comme voulu. Pas de smoke test.

**Conséquences.** La dette « Hôte `0.0.0.0` de la sonde `freePort` prouvé par aucun test » est retirée de `DEBTS.md`.
- Limite assumée : le test fige l'hôte écrit dans la sonde, pas son égalité avec celui de `src/quiz-server.ts` ; un hub qui changerait d'hôte d'écoute laisserait ce test vert. Deux tests du hub rougiraient alors : « US-001/CA-1 (decision #51) asks for the address 0.0.0.0 » (`src/quiz-server.test.ts`, espion sur le `listen` de Fastify, jamais sauté) et le test du hub réel joint sur l'adresse réseau de la machine (`src/server.test.ts`, « CA-1 - Le serveur démarre sans erreur », `it.skipIf`, sauté sur une machine sans IPv4 non bouclée) ; ce test-ci serait à changer avec eux.
- Ce test prouve lui aussi un mécanisme (l'appel demandé, pas une écoute observée), comme celui que nomme la dette « `quiz-server.test.ts` teste le mécanisme » de `DEBTS.md`. Il n'y est pas rattaché et n'ouvre pas de dette : la sonde est de l'outillage de test, et l'observation réelle n'y est pas un pas différé mais impossible (point 2) ; le pas séparé de cette dette (écoute réelle du processus `index.ts`) prouverait l'hôte du hub sans rien changer à celui de la sonde.
- À challenger : (a) un espion sur le prototype de `Server` plutôt qu'une couture injectée (le paramètre `probe` remplace la sonde entière et ne peut donc pas la prouver) ; (b) `toHaveBeenCalledWith` plutôt qu'un appel unique exigé (la sonde sonde à nouveau si le système rend 3000).

## #219 — test(startup): stop copying the port range into the preloaded module

*`DEBTS.md` (« Plage de ports 1..65535 écrite une troisième fois dans `requested-ports.mjs` », revue de la PR #354) ; amende la décision #217.*

**Contexte.** Depuis #217, `src/test-support/requested-ports.mjs` refusait au chargement un `REDIRECTED_PORT` qui n'était pas un entier de 1 à 65535 : `HIGHEST_PORT` et le `1` en dur recopiaient, une troisième fois, la plage de `src/common/read-port.ts` (`LOWEST_PORT`, `HIGHEST_PORT`, non exportés) et de `src/index.test.ts` (`MAX_PORT`). Le `.mjs`, préchargé par `node --import` sans `tsx`, ne peut pas importer le TypeScript.

**Décision** (choix d'Olivier, option A). Outillage de test seul, aucune ligne de production :
1. Avec `REQUESTED_PORTS_FILE`, le module ne contrôle plus que la présence de `REDIRECTED_PORT` et qu'elle est faite de chiffres ASCII seulement (`/^[0-9]+$/`). Aucune plage n'y est écrite ; le message d'erreur nomme toujours `REDIRECTED_PORT`, sans plage.
2. Raison : la seule valeur passée vient de `String(readPort({}))` (`withRequestedPortsRecorded`, `src/index.test.ts`), déjà bornée par la règle de production ; rediriger un port hors plage ne changerait rien, aucun `listen` ne le demandant.
3. Le point 2 de #217 est amendé en ce sens ; le reste de #217 (source unique `readPort({})`, échec au chargement, module inerte sans `REQUESTED_PORTS_FILE`) est inchangé. `MAX_PORT` d'`index.test.ts` reste (valeur du CDC dans un test) ; `read-port.ts` n'est pas touché.
- **Écarté** : exporter les bornes de `read-port.ts` (refusé par `knip:production`, #111) ; garder la plage et la dette (copie sans effet observable).

Preuve (`describe('real hub test support…')` de `src/index.test.ts`) : `'0'` et `String(MAX_PORT + 1)` passent des refus aux chargements (« requested-ports.mjs loads when REQUESTED_PORTS_FILE is set and REDIRECTED_PORT is %j ») ; les refus restants sont une valeur absente, `''`, `abc`, `3000x`, `' 3000'`. Mutations à la main du module, restaurées après chacune : borne basse remise (`Number(value) < 1`) : le chargement de `"0"` rougit ; borne haute remise (`Number(value) > 65535`) : celui de `"65536"` rougit ; expression non ancrée : deux refus rougissent ; `\s*` en tête : le refus de `' 3000'` rougit ; message sans `REDIRECTED_PORT` : les cinq refus rougissent. Pas de smoke test.

**Conséquences.** La dette « Plage de ports 1..65535 écrite une troisième fois dans `requested-ports.mjs` » est retirée de `DEBTS.md`. La plage vit encore dans `read-port.ts` (règle) et dans `MAX_PORT` d'`index.test.ts` (attendu du CDC, US-001 CA-5 et CA-7).
- À challenger : un module qui accepte `0` ou `65536` sans broncher (une valeur que le helper ne donne jamais).

## #220 — docs(specs): specify replaying the current question to a reconnecting buzzer

*US-019 CA-17, CA-18 (amendés) et CA-27 à CA-40 (nouveaux) ; US-011, US-012, US-009, `JALON-partie-reelle-fiable.md` ; #131, #132, #138, #141, #152, #155, #162, #163, #167, #170, #171, #172 ; `DEBTS.md`.*

**Contexte.** Un buzzer qui s'authentifie en pleine partie ne reçoit que `game_resumed` (`question_index`, `cumulative_score`, `status`, #170). Il ne connaît ni le titre, ni les propositions, ni le chrono, ni son résultat ; il redevient pourtant « requis » (#139). Le CDC disait l'inverse de l'objectif : US-019 « Pas de retransmission des événements manqués » et la puce « Pas de rejeu » des Précisions du jalon. Les noms de messages et de champs ci-dessous ont été relus dans `connection-session.ts`, `ws-route.ts`, `default-game-pilot.ts` et `speed-question.ts` : `question_title`, `question_choices`, `question_open`, `question_result`, `answer_received`, `buzz_invalidated`, `buzz_accepted`, `buzz_locked`, `buzz_unlocked` existent tels quels ; `remaining_seconds` existe déjà dans `game_state_sync` et `buzz_unlocked`, mais pas dans `question_choices` ni `question_open` (champ ajouté au seul rejeu).

**Décision.** Sur choix d'Olivier (2026-12-12), écrit dans US-019 (CA-17 et CA-18 amendés sans renumérotation, CA-27 à CA-40 ajoutés ; **spécifié, code à venir** par `feat(websocket): replay the current question to a reconnecting buzzer`) :
1. **Q1, messages d'origine** : `question_title`, `question_choices`, `question_open`, `question_result` sont rejoués tels quels au seul buzzer qui s'authentifie, juste après `game_resumed` et avant `buzzer_connected` envoyé à l'admin ; `token_expiring_soon` reste devant, comme aujourd'hui.
2. **Q2, selon le statut** : `OPEN` rien de plus ; `QUESTION_TITLE` `question_title` ; `QUESTION_OPEN` MCQ `question_title` puis `question_choices` ; `QUESTION_OPEN` SPEED `question_open` (porte déjà le titre) ; `QUESTION_BUZZED` SPEED `question_open` puis l'état de buzz ; `QUESTION_CLOSED` `question_result`. Pas de titre rejoué en `OPEN` ni en `QUESTION_CLOSED`.
3. **Q3, chrono** : les messages de question ouverte rejoués portent `started_at` et `time_limit` d'origine et `remaining_seconds` calculé par le hub, arrondi au supérieur (#152), pour MCQ et SPEED ; MCQ au chrono expiré : `0` ; le chrono SPEED est suspendu en `QUESTION_BUZZED` (comme le sync admin, #162).
4. **Q4, résultat** : en `QUESTION_CLOSED`, `question_result` est rejoué à tout buzzer avec siège, reconstruit depuis la base et le quiz, renvoyé même déjà reçu (idempotent) ; perdants SPEED recalculés (`correct: false`, 0 point) ; MCQ : réponse, points, cumul, `correct_answer`.
5. **Q5, état personnel minimal** : MCQ déjà répondu `answer_received` ; SPEED invalidé `buzz_invalidated` ; détenteur du buzz en `QUESTION_BUZZED` `buzz_accepted` ; autres buzzers en `QUESTION_BUZZED` `buzz_locked`.
6. **Q6, buzzer sans siège** : il reçoit le rejeu de la question (titre, propositions, `question_open`, état de buzz = `buzz_locked`) mais aucun `question_result` ; `game_resumed` lui arrive déjà avec `cumulative_score: 0` (#163).

- **Constats reportés d'office** : (1) après `auth_refresh` aucun rejeu (US-021 CA-11, #163, #172) ; un remplacement en `4004` du même `sub` est une authentification initiale, donc un rejeu complet ; (2) ordre : après `game_resumed`, avant `buzzer_connected` ; aucun test à deux sockets ne fige l'ordre (dette #170) ; (3) hub redémarré : la mémoire du pilote est vide (ni `started_at`, ni `remaining_seconds`, ni réponses) : pas de rejeu de question, `game_resumed` seul, plus `question_result` en `QUESTION_CLOSED` car lisible en base ; la reprise après crash reste repoussée (CA-1 à 9) ; (4) `timer_tick` n'est pas émis, donc pas rejoué (contradiction existante US-011 CA-11 / US-012 CA-9 avec #132) ; (5) même `sub` reconnecté plusieurs fois : rejeu à chaque authentification initiale ; (6) une lecture qui lève ferme la socket en `1011` avant `auth_success`, sans enregistrement, même chemin que #170 ; (7) pas de journal de rejeu (CA-25, US-022 repoussé) ; (8) aucun code d'erreur nouveau ; (9) `all_answered` jamais rejoué ; (10) hors périmètre, restent des dettes : `game_completed`, `player_answered` à l'admin, `question_media`, jingles et sons, `intermediate_ranking`.
- **Précisions de rédaction, non listées par Olivier** (à challenger) : `buzz_locked` rejoué porte les champs d'origine (`buzzer_username`, `participant_order`, `participant_name` du détenteur) ; un buzzer invalidé en `QUESTION_BUZZED` derrière un autre détenteur reçoit `buzz_invalidated` puis `buzz_locked` ; `question_title` rejoué en `QUESTION_OPEN` MCQ garde ses champs d'origine, sans `remaining_seconds` ; `question_result` rejoué reprend la forme d'origine (MCQ avec `player_answer`, `null` sans réponse ; SPEED sans `player_answer`) ; l'état personnel part après le rejeu de la question ; les nouveaux critères sont CA-27 à CA-40 (US-019 n'est pas renumérotée) ; les diagrammes d'US-019 ne sont pas régénérés.
- **Écartées** : un message de synchronisation unique (`game_state_sync` pour buzzer) au lieu des messages d'origine ; rejouer aussi après `auth_refresh` ; rejouer `all_answered`, `player_answered` ou `timer_tick` ; un titre rejoué en `OPEN` ou `QUESTION_CLOSED` ; ne pas renvoyer `question_result` à un buzzer qui l'a déjà reçu.

**Conséquences.** Les trois dettes « Un buzzer connecté après `question_title` ne reçoit ni le titre ni les propositions », « Un buzzer qui se reconnecte en pleine question redevient requis sans connaître la question » et « Un buzzer qui manque le résultat n'en reçoit rien à la reconnexion » ne sont pas soldées : elles passent à « spécifié, code à venir par `feat(websocket): replay the current question to a reconnecting buzzer` » et ne se retirent qu'avec le code. Dettes nouvelles ou complétées dans `DEBTS.md` : choix de rédaction non tranchés par Olivier, ordre du rejeu avec `buzzer_connected`, #162 (qui tient la question), diagrammes d'US-019 non régénérés. US-011, US-012, US-009 et `JALON-partie-reelle-fiable.md` portent une mention. Aucun code de production, aucun test, aucun code d'erreur.
- À challenger : (a) rejouer les messages d'origine plutôt qu'un message de synchronisation propre aux buzzers ; (b) `remaining_seconds` ajouté au rejeu seul, le message d'origine ne le portant pas ; (c) `question_result` renvoyé même déjà reçu ; (d) aucun rejeu de question après un redémarrage du hub, y compris en `QUESTION_TITLE` où le quiz suffirait ; (e) le rejeu d'un buzzer sans siège.

## #221 — feat(websocket): replay the current question to a reconnecting buzzer

*US-019 CA-17, CA-18, CA-27 à CA-33, CA-36 à CA-40 (hors `question_result`) ; met en oeuvre #220 ; prolonge #170 et #172 ; `DEBTS.md`.*

**Contexte.** #220 a spécifié le rejeu, après `game_resumed`, de la question en cours et de l'état personnel à un buzzer qui s'authentifie. Olivier a coupé la tranche en deux PR : celle-ci rejoue la question et l'état personnel ; le `question_result` rejoué en `QUESTION_CLOSED` (CA-34, CA-35, part `question_result` de CA-37 et CA-38) revient à `feat(websocket): replay the question result to a reconnecting buzzer`. Constats d'office écrits dans le CDC par #220, non tranchés par Olivier, appliqués tels que le CDC les écrit : un buzzer invalidé derrière un autre détenteur reçoit `buzz_invalidated` puis `buzz_locked` ; `remaining_seconds` n'est ajouté qu'à `question_choices` et `question_open` rejoués ; aucun rejeu après un redémarrage du hub, même en `QUESTION_TITLE` (`DEBTS.md`, choix non tranchés de #220).

**Décision.** Le découpage et le nommage sont tranchés par l'agent, sans effet observable.
1. **Lecture.** `GamePilot.replayOf(sub)` rend la liste des messages à rejouer (`ReplayedMessage`, union de leurs formes d'origine, `type` compris), lue d'un trait, sans attente, comme `resumptionOf` (#170) : `QUESTION_TITLE` le titre ; `QUESTION_OPEN` MCQ titre, propositions avec `remaining_seconds` (arrondi au supérieur, `0` au plus bas), puis `answer_received` si le participant du buzzer a répondu ; `QUESTION_OPEN` ou `QUESTION_BUZZED` SPEED `question_open` avec `remaining_seconds` (suspendu au buzz), puis `buzz_invalidated` si le buzzer l'a été, puis `buzz_accepted` pour le détenteur ou `buzz_locked` pour tout autre buzzer, avec ou sans siège ; rien en `OPEN`, `QUESTION_CLOSED`, `PENDING`, sans partie.
2. **Mémoire du pilote.** Le rejeu ne lit que ce que ce hub a mis en jeu : le titre exige `titleAnnounced`, un drapeau posé par `announceTitle` d'une MCQ (un hub redémarré ne l'a pas, CA-38) ; la question ouverte exige la mémoire MCQ (`QuestionAnswers`) ou SPEED (`SpeedQuestion`) ; `started_at` et `time_limit` sont ceux de cette mémoire, le titre et les propositions ceux du quiz.
3. **Détenteur.** `buzz_locked` rejoué porte le `buzzer_username` du détenteur, qu'il soit connecté ou non : `GamePilot.buzz(sub)` devient `buzz({ sub, username })` (la route donne le nom de sa session) et `SpeedQuestion` garde le nom avec le buzz. `usernameOf` (asynchrone) n'est pas lu.
4. **Envoi.** `ConnectionSession.buzzerNews(sub)` lit `resumptionOf` puis, seulement si une partie est en cours, `replayOf`, avant l'enregistrement et sans `await` de plus ; `announce` envoie la liste dans l'ordre après l'`auth_success` (et `token_expiring_soon` dû), avant `buzzer_connected` à l'admin. L'admin ne lit pas le rejeu ; un `auth_refresh` ne le relit pas ; un remplacement en `4004` est une authentification initiale. Une lecture qui lève ferme en `1011` avant l'`auth_success`, sans enregistrement (CA-40, chemin de #170).
5. **Partage avec l'envoi d'origine.** Les champs de titre, de propositions et de `question_open` sont construits par les mêmes fonctions (`titleOf`, `choicesOf`, `speedOpenOf`) à l'annonce et au rejeu ; dans le pilote, les secondes restantes d'une MCQ et d'une SPEED sont arrondies par une seule fonction (`secondsLeftOf`, #152), pour l'état de l'admin et pour le rejeu. L'arrondi de `buzz_unlocked` reste écrit dans `ws-route.ts` (couche `websocket/`) : la règle vit donc à deux endroits (`DEBTS.md`).

- **Écartés** : étendre `GameResumption` (un test fige ses trois clés, et `game_resumed` ne change pas, CA-18) ; lire le nom du détenteur par `usernameOf` (une attente de plus avant l'enregistrement) ou dans le registre (un détenteur déconnecté n'y est plus) ; borner à `0` le `remaining_seconds` d'une SPEED (CA-33 ne le dit que de la MCQ ; même calcul que `game_state_sync`) ; un `kind` traduit en `type` par la session (une table d'identité).

Preuve : `default-game-pilot.test.ts` (rejeu par statut, bornes de `remaining_seconds` des deux côtés, état personnel, hub redémarré, lecture d'un trait), `ws-route.test.ts` (ordre après `game_resumed`, aucun journal de rejeu, rien sans `game_resumed`, rien à l'admin, rien après `auth_refresh`, `1011`), `game-state-sync-hub.test.ts` (hub assemblé : rejeu par statut, rejeu égal au message d'origine reçu plus `remaining_seconds`, détenteur, invalidé, hub redémarré, reconnexions répétées et `4004`), `index.test.ts` (hub réel). Mutants tués à la main pour chaque `spec:` (messages de commit) ; `npm run mutation:changed` sur les fichiers de production modifiés. Pas de smoke test.

**Conséquences.** Dettes retirées de `DEBTS.md` : « Un buzzer connecté après `question_title` ne reçoit ni le titre ni les propositions » et « Un buzzer qui se reconnecte en pleine question redevient requis sans connaître la question ». Mises à jour : #141 (pointe vers `feat(websocket): replay the question result to a reconnecting buzzer`), #162, #170 (ordre), choix non tranchés de #220 ((a) à (e), appliqués tels que le CDC les écrit), décision de rôle, `1011`, garde de socket fermée. Dettes nouvelles : messages rejoués écrits à deux endroits (route à l'origine, pilote au rejeu) ; arrondi de #152 à deux endroits (pilote, `buzz_unlocked` de la route). Tests provisoires : le test « US-019/CA-34, to come » du pilote et la ligne `QUESTION_CLOSED` de l'`it.each` CA-17 du hub assemblé figent l'absence de `question_result` et seront retournés par la session suivante (#141). Tests existants touchés : l'`it.each` CA-17/CA-18 du hub assemblé attend désormais le rejeu après `game_resumed` (CA-17 amendé) ; le test US-011/CA-17 du hub réel (`index.test.ts`) attend `question_title` et `question_choices` chez Bob revenu (le `green:` de l'envoi le laissait rouge jusqu'au `spec:` qui le suit) ; le test `1011` de CA-17 devient un `it.each` avec CA-40 (copie évitée).
- À challenger : (a) le `type` des messages écrit par le pilote (couche `games/`) ; (b) `buzz({ sub, username })` change une signature du pilote pour un seul consommateur, le rejeu ; (c) `titleAnnounced` n'est jamais remis à faux (seul un hub redémarré l'a faux ; toute partie `QUESTION_TITLE` lue ensuite a été écrite par ce hub) ; (d) le `remaining_seconds` d'une MCQ suit l'horloge, pas le drapeau « expiré » du chrono (les deux coïncident en jeu réel) ; (e) deux lectures de la partie active (`resumptionOf`, `replayOf`) dans le même tour synchrone.

## #222 — feat(websocket): replay the question result to a reconnecting buzzer

*US-019 CA-34, CA-35, part `question_result` de CA-37 et CA-38 ; met en oeuvre #220 (point 4) ; prolonge #221 ; US-011 CA-25, US-012 CA-31 ; solde la dette #141.*

**Contexte.** #221 a livré le rejeu de la question et de l'état personnel, et laissé le `question_result` rejoué en `QUESTION_CLOSED` à cette session ; deux tests figeaient son absence (« US-019/CA-34, to come » du pilote, ligne `QUESTION_CLOSED` de l'`it.each` CA-17/CA-27 du hub assemblé).

**Décision.** Le découpage et le nommage sont tranchés par l'agent, sans effet observable ; le comportement est celui que le CDC écrit (CA-34, CA-35).
1. **Lecture.** En `QUESTION_CLOSED`, `replayOf(sub)` rend le seul `question_result` du participant du buzzer : son siège et son score cumulé courant (`participantScores`, lu par `seatOf`, partagé avec `resumptionOf`), la question du quiz à l'index courant, et ce qui est enregistré pour lui sur cette question (`GamePilotRepository.savedResultOf`, nouvelle lecture de `T_GAME_ANSWER_GAA` : réponse et points, « aucune réponse, 0 point » sans ligne). Rien pour un buzzer sans siège (CA-37). Aucune mémoire du pilote n'est lue : le rejeu vaut aussi pour un hub redémarré (CA-38).
2. **Forme.** MCQ : `correct_answer` = lettre de la bonne proposition (`correctAnswerOf`, `null` sans bonne lettre), `player_answer` = réponse enregistrée (`null` sans réponse), `correct` = réponse égale à la bonne lettre. SPEED : `correct_answer` = texte stocké, `correct` = ligne `SPEED_WIN`, points enregistrés (0 pour tout perdant), pas de `player_answer`. `cumulative_score` = score courant du participant.
3. **Un seul constructeur.** `src/games/question-result.ts` construit les deux formes de `question_result` ; `ws-route.ts` (correction et clôture SPEED) et le pilote (rejeu) l'appellent. Ni son (`play_system_sound`) ni `question_result_summary` ne sont rejoués (CA-40).

- **Écartés** : relire `GAA_CUMULATIVE_SCORE` (égal au score courant en `QUESTION_CLOSED`, la question courante étant la dernière enregistrée ; le score courant sert déjà à `game_resumed`) ; un garde `isAnswerValue` sur la réponse MCQ (mutant équivalent, `DEBTS.md`) ; rendre `undefined` sans ligne et laisser le pilote choisir le défaut (une branche MCQ sans ligne, injouable).

Preuve : `sqlite-game-repository.test.ts` (`savedResultOf`, partie, question et participant, sans ligne), `default-game-pilot.test.ts` (MCQ juste, faux, sans réponse ; SPEED gagnant et perdant ; MCQ sans bonne lettre ; sans siège), `game-state-sync-hub.test.ts` (hub assemblé : `question_result` rejoué égal à celui d'origine pour une MCQ et une SPEED avec invalidation, aucun pour Carl sans siège, hub redémarré). Mutants tués à la main pour chaque `spec:` (messages de commit) ; `npm run mutation:changed`. Pas de smoke test.

**Conséquences.** Dette retirée de `DEBTS.md` : « Un buzzer qui manque le résultat n'en reçoit rien à la reconnexion (#141) ». Dettes nouvelles : `saved.answer as AnswerValue | null` dans le rejeu MCQ ; la règle « réponse juste » écrite deux fois, à la correction (`outcomeOf`, `speedResultOf`) et au rejeu (`replayedResult`), constat de la revue de la PR. Dette « Les messages rejoués à un buzzer sont écrits à deux endroits (#221) » : `question_result` n'en est pas pour sa forme, l'envoi d'origine et le rejeu passant par `question-result.ts` (point 3) ; la valeur de `correct` est en revanche calculée à deux endroits (dette ci-dessus). US-019 (statuts, version 1.3), US-011, US-012 et `JALON-partie-reelle-fiable.md` : mentions « à venir » remplacées. Les choix non tranchés de #220 ((a), (b), (d), (e)) ne sont pas touchés.
- À challenger : (a) `savedResultOf` rend « aucune réponse, 0 point » sans ligne (défaut dans le dépôt plutôt que dans le pilote) ; (b) `correct` d'une SPEED lu de `SPEED_WIN` plutôt que des points ; (c) le cumul lu du score courant plutôt que de `GAA_CUMULATIVE_SCORE`.

---

## #223 — feat(games): update a game with PUT

*US-010 CA-22 à CA-35 (CA-22 et CA-30 amendés) ; `error-codes.md` ; `DEBTS.md`. #116, #126, #187 et #189 sont appliquées, non modifiées.*

**Contexte.** `PUT /api/v1/games/:id` (CA-22 à 35) restait repoussé (#187). Le CDC laissait ouverts : la modification des participants d'une partie déjà démarrée (les buzzers sont assignés par ordre au `/start`, CA-65), un `status` égal au statut actuel (constat de #116), un corps sans `status` ni `participants`, et l'exemple de CA-23 (`{"status":"COMPLETED","participants":[...]}` sur une partie `OPEN`).

**Décision.** Points 1 à 3 : choix d'Olivier (2026-12-13). Points 4 à 7 : alignement de l'agent sur le `PATCH` (#189) et le `POST` (#126). Point 8 : constats reportés d'office par l'orchestrateur à l'itération de revue, Olivier absent, à challenger.
1. Les participants ne sont remplacés que sur une partie `PENDING` (la liste remplace l'ancienne, ordre 1-based, CA-30 ; règles et messages de la création, CA-31). Sur toute autre partie, la liste identique à celle stockée (mêmes noms, même ordre) est acceptée ; une autre liste répond `409 GAME_ALREADY_STARTED`, `Participants cannot be changed once the game has started.` (code nouveau, CA-22 amendé).
2. Un `status` égal au statut actuel répond `422 INVALID_TRANSITION` comme au `PATCH` : seule `OPEN → COMPLETED` passe.
3. Un corps sans `status` ni `participants` (`{}`, `quiz_id` seul, champs `null`) répond `400 VALIDATION_ERROR`, `Game status or participants is required.`
4. Ordre : limite, authentification, rôle ; `415` ; `INVALID_UUID` de l'id ; corps (`INVALID_BODY`, premier champ mal typé dans l'ordre `quiz_id`, `status`, `participants`, `UNKNOWN_FIELDS`, point 3) ; `404` ; `quiz_id` différent, mal formé compris (`400 IMMUTABLE_FIELD`, `quiz_id cannot be changed after creation.`, point 8) ; transition (`422`) ; participants (règles de la création, puis `409`). Tout contrôle précède toute écriture.
5. Un seul `DefaultGameService.updateGame(id, { quiz_id?, status?, participants? })` sert le `PATCH` et le `PUT` ; les deux routes partagent leur gestionnaire (`updateJudgedBy`) et leur garde de corps (`findUpdateBodyRefusal`), avec leurs champs et le message de leur changement manquant. Un champ `null` n'est pas transmis.
6. Écriture : le statut par `GameRepository.transition` (partie `OPEN`) ; la liste par `GameRepository.replaceParticipants(id, participants, updatedAt)` (partie `PENDING`, liste différente de la liste stockée, suppression puis insertion dans une transaction SQLite, avec `GAM_LAST_UPDATED_AT`). Les deux ne s'écrivent jamais ensemble ; `GPA_BUZZER_SUB` n'est jamais touché hors `PENDING`.
7. Constats d'office : aucun message WebSocket à la complétion par `PUT` (#187) ; une partie en `QUESTION_*` répond `422` (CA-42, #187) ; `Allow` de `/api/v1/games/:id` : `GET, PUT, PATCH, DELETE` ; `PUT /api/v1/games/` : `400 INVALID_UUID`.
8. Reportés d'office par l'orchestrateur (revue de la PR) : une liste identique à la liste stockée n'écrit rien, quel que soit le statut, `PENDING` compris (`last_updated_at` inchangé ; règle symétrique, la seule écriture de liste est un changement) ; un `quiz_id` présent qui n'est pas celui de la partie répond `400 IMMUTABLE_FIELD`, mal formé compris (CA-24 à la lettre ; un `quiz_id` qui n'est pas une chaîne reste jugé par son type à la route, rang 5).

- **Écartées** : remplacer la liste d'une partie démarrée en effaçant les buzzers (touche la partie jouée, sans demande) ; une seule méthode de dépôt qui écrit statut et liste (jamais les deux à la fois) ; une méthode `replaceGame` distincte de `updateGame` (même machine, mêmes contrôles) ; `200` sans effet pour un corps vide (refusé comme au `PATCH`) ; juger le `409` avant les règles de la liste (la forme avant l'état, comme la création).

Preuve : `sqlite-game-repository.test.ts` (remplacement, partie donnée seule, tout ou rien), `default-game-service.test.ts` (remplacement, CA-31, `409`, liste identique sans écriture sur les huit statuts, CA-23, ordre et tout ou rien, `quiz_id`), `game-route.test.ts` (corps, `415`, id, refus du service, `401`/`403`, `500`), `game-routes-server.test.ts` (serveur assemblé : chaque CA, rien d'écrit à chaque refus, `Allow`), `abandoned-game-hub.test.ts` (complétion par `PUT` annoncée à personne). Mutants tués à la main pour chaque `spec:` (messages de commit) ; `npm run mutation:changed` : aucun survivant. Pas de smoke test.

**Conséquences.**
- `error-codes.md` et US-010 : `GAME_ALREADY_STARTED` ajouté ; US-010 : CA-22 et CA-30 amendés, section « Modification complète — constats reportés », `Allow`, ressources livrées. `src/common/error-codes.ts` gagne `IMMUTABLE_FIELD` et `GAME_ALREADY_STARTED`.
- `DEBTS.md` : la dette #189 n'a plus le `PUT` pour réouverture ; la ligne du jalon « US-010 : `PUT` et `PATCH` » ne garde que CA-37 à 41 ; dettes nouvelles : choix hors CDC du `PUT`, entrée d'`updateGame` partagée par le `PATCH` et le `PUT`, `GameRepository` élargi par `replaceParticipants`, paramètre `field` d'`ImmutableFieldError` à une seule valeur.
- Itération de revue : liste identique sans écriture en `PENDING` aussi, `quiz_id` mal formé en `IMMUTABLE_FIELD` (point 8) ; la règle « autre liste seulement en `PENDING` » ne vit plus qu'à un endroit du service.
- Historique accepté sans réécriture : le `spec:` qui annonce à personne une partie complétée par `PUT` cassait `tsc` (réparé par le `refactor:` suivant, vitest restant vert) ; un `green:` de la garde du corps du `PUT` laissait une erreur de lint, soldée par le `refactor:` qui juge les corps du `PATCH` et du `PUT` par une seule fonction ; deux `red:` (participants d'une partie démarrée, quiz gardé à la modification) échouaient sur un import manquant plutôt que sur l'assertion.
- Condition de réouverture : un client qui modifie les participants d'une partie démarrée ; CA-37 à 41 (`PATCH` des participants, dont l'entrée diffère).
- À challenger : (a) liste identique sans écriture quel que soit le statut, `PENDING` compris, `last_updated_at` inchangé (choix de l'orchestrateur, point 8, non d'Olivier) ; (b) un `quiz_id` mal formé répond `IMMUTABLE_FIELD` plutôt qu'`INVALID_UUID` (choix de l'orchestrateur, point 8) ; (c) règles de la liste (`400`) avant `409` ; (d) le message de `GAME_ALREADY_STARTED` est de l'agent ; (e) aucun message WebSocket à la complétion par `PUT` ; (f) `PUT` refusé en pleine question.

## #224 — feat(games): rename a participant with PATCH

*US-010 CA-37 à CA-41 (CA-37 et CA-43 amendés) ; `error-codes.md` ; `DEBTS.md`. #10, #126, #187, #189 et #223 sont appliquées, non modifiées.*

**Contexte.** CA-37 à 41 (`PATCH` des participants individuels et de `quiz_id`) restaient repoussés (#187, #189, #223) ; le `PATCH` ne connaissait que `status`. Le CDC laissait ouverts : le renommage d'une partie déjà démarrée (les buzzers sont assignés par ordre au `/start`, CA-65), l'ordre des contrôles, la forme d'un élément de `participants`, l'unicité d'un nom quand plusieurs participants changent, et `status` avec `participants`.

**Décision.** Point 1 : choix d'Olivier (2026-12-13). Points 2 à 6 : constats reportés d'office par l'orchestrateur, à challenger. Points 7 et 8 : choix de l'agent.
1. Le renommage n'est permis que sur une partie `PENDING` (CA-37 amendé). Sur une autre partie, un nom différent du nom stocké répond `409 GAME_ALREADY_STARTED` (code de #223, son contexte élargi au `PATCH`) ; un nom identique répond `200` sans écriture.
2. Ordre, calqué sur le `PUT` : limite, authentification, rôle ; `415` ; `INVALID_UUID` ; corps (`INVALID_BODY`, premier champ mal typé dans l'ordre `quiz_id`, `status`, `participants`, `UNKNOWN_FIELDS`, ni `status` ni `participants` → `Game status or participants is required.`, CA-43 amendé) ; `404 NOT_FOUND` ; `quiz_id` différent → `400 IMMUTABLE_FIELD` (CA-41, règle du `PUT`) ; transition si `status` ; participants (`400` de forme, CA-39 et CA-40, puis `404 PARTICIPANT_NOT_FOUND`, CA-38, puis `409`) ; écriture. Tout contrôle précède toute écriture.
3. `400 VALIDATION_ERROR` pour un tableau vide, un élément qui n'est pas exactement `{ order, name }` (champ manquant, en trop ou mal typé, `null` comptant comme absent) et un `order` répété dans le corps ; `order` hors des entiers 1 à 10 → `400` (CA-39) ; entier 1 à 10 absent de la partie → `404`, `No participant found at order <n> for this game.` (catalogue).
4. CA-40 : règles et messages de la création (#126, noms comparés tels que reçus) ; l'unicité se juge sur la liste finale (participants de la partie avec leurs nouveaux noms, puis les `order` absents de la partie) : un échange `Alice ↔ Bob` dans un même corps passe.
5. Noms tous identiques aux noms stockés : `200` sans écriture, quel que soit le statut (`last_updated_at` inchangé), comme la liste identique du `PUT`. Sinon seuls les noms modifiés et `GAM_LAST_UPDATED_AT` s'écrivent, dans une transaction ; aucun message WebSocket.
6. `status` et `participants` ensemble : la transition d'abord ; ils ne réussissent jamais ensemble (statut sur `OPEN`, renommage sur `PENDING`) ; avec des noms identiques sur une partie `OPEN`, seul le statut s'écrit.
7. Ordre des `400` du renommage, chacun jugé sur toute la liste : tableau vide ; élément qui n'est pas un objet ; `order` présent mal typé ou hors bornes ; `name` présent hors des règles de la création ; champ manquant ou en trop (#10 : mal typé avant manquant ou inconnu) ; `order` répété ; nom répété dans la liste finale. Un `order` absent de la partie compte dans cette liste, donc un nom répété y répond `400` avant le `404`. Messages de l'agent : `Game participants must contain at least one entry.`, `Participant must be an object with an order and a name.`, `Participant order must be an integer from 1 to 10.`, `Participant order <n> is not unique.`
8. Service : `GameService.patchGame(id, PatchGameInput)` sert le `PATCH`, `updateGame(id, UpdateGameInput)` le `PUT` ; les deux passent par un `applyUpdate` privé (quiz, transition, changement des participants, garde `PENDING`, écriture) qui reçoit le changement propre à chaque méthode (remplacement ou renommage). `PatchGameInput.participants` est `unknown[]` : le service juge les éléments. Dépôt : `GameRepository.renameParticipants(id, participants, updatedAt)` supprime puis réinsère les lignes renommées (un `UPDATE` ligne à ligne viole `UNIQUE (GPA_GAME_ID, GPA_NAME)` dans un échange ; SQLite juge l'unicité ligne à ligne). La route juge un seul corps pour le `PATCH` et le `PUT` (`findUpdateBodyRefusal`, `UPDATE_FIELDS`). `ImmutableFieldError` perd son paramètre (`quiz_id` reste son seul champ).

- **Écartées** : renommer une partie démarrée (touche la partie jouée, refusé par Olivier) ; étendre `updateGame` à deux formes de `participants` (une entrée pour deux corps, la dette de #223) ; un `UPDATE` par ligne (refuse l'échange) ou un nom provisoire (une chaîne réservée que rien ne garantit hors du service) ; juger l'unicité des noms après le `404` (l'ordre du brief met tous les `400` avant) ; un `404` avant les `400` de forme.

Preuve : `sqlite-game-repository.test.ts` (renommage, échange, partie donnée seule, tout ou rien), `default-game-service.test.ts` (renommage, CA-38, CA-39 des deux côtés des bornes, forme, CA-40 des deux côtés de la borne, tableau vide, `order` répété, unicité finale, échange, casse, écriture des seuls noms modifiés, noms identiques sans écriture sur les huit statuts, `409` sur les sept statuts démarrés, ordre `quiz_id`/transition/participants), `game-route.test.ts` (un tableau de corps pour le `PATCH` et le `PUT`, `404 PARTICIPANT_NOT_FOUND`), `game-routes-server.test.ts` (serveur assemblé : chaque cas, rien d'écrit à chaque refus, buzzers gardés). Mutants tués à la main pour chaque `spec:` et chaque test né vert (messages de commit) ; `npm run mutation:changed` : aucun survivant. Pas de smoke test.

**Conséquences.**
- `error-codes.md` et US-010 : `GAME_ALREADY_STARTED` couvre le `PATCH` ; `PARTICIPANT_NOT_FOUND` émis. US-010 : CA-37 et CA-43 amendés, tableau d'ordre du `PATCH` réécrit (rangs 5 à 14), constats du renommage, ressources livrées, transactions. `src/common/error-codes.ts` gagne `PARTICIPANT_NOT_FOUND` ; `isPresent` est exporté par `common/find-body-refusal.ts`.
- `DEBTS.md` : dettes soldées « `UpdateGameInput` sert le `PATCH` et le `PUT` » et « `ImmutableFieldError(field)` » ; la ligne du jalon ne garde que le `game_state_sync` de `/start` ; « `GameRepository` élargi » nomme `renameParticipants` ; dettes nouvelles : choix hors CDC du renommage, lignes renommées réinsérées sans buzzer.
- Historique accepté sans réécriture : les `red:` qui demandent une méthode ou un champ neufs portent la signature nécessaire à `tsc` (propriété typée vide sur `SqliteGameRepository`, champs de `PatchGameInput`) ; le `spec:` de l'ordre du `PATCH` déclare `quiz_id` dans `PatchGameInput` (type seul, la valeur était déjà lue) ; quatre tests de bornes nés verts dans des `red:` sont mutés dans le `green:` suivant.
- Condition de réouverture : un client qui renomme une partie démarrée ; un client qui lit les messages ou l'ordre des `400` du renommage.
- À challenger : (a) l'ordre des contrôles calqué sur le `PUT` ; (b) les `400` de forme, de tableau vide et d'`order` répété, et leurs messages ; (c) l'`order` absent compté dans l'unicité des noms, avant le `404` ; (d) noms identiques sans écriture en tout statut ; (e) `status` et `participants` jugés dans l'ordre, jamais réussis ensemble ; (f) écriture par suppression et réinsertion des lignes renommées ; (g) aucun message WebSocket.

## #225 — refactor(games): extract the validation of a participant rename

*US-010 CA-8, CA-9, CA-9a, CA-31, CA-37 à CA-40 ; `DEBTS.md`. #10, #111, #126 et #224 sont appliquées, non modifiées.*

**Contexte.** La dette « Validation du renommage logée dans `DefaultGameService` » (revue de #224) : `renamingOf`, `renamesOf`, `rejectBadOrders`, `isRename` et `namesOnceRenamed` jugeaient la forme des entrées `{ order, name }` dans le service qui crée, démarre, met à jour, supprime et liste les parties (S de SOLID), et le garde `isRename` affirmait `order: number` et `name: string` en ne vérifiant que leur présence : il n'était juste que parce que `renamesOf` jugeait les `order` et les noms avant lui.

**Décision.** Périmètre et forme : choix d'Olivier (2026-12-13). Nommage et répartition : choix de l'agent.
1. Comportement observable inchangé : mêmes codes, messages, ordre des refus (#224 point 7), mêmes écritures. `default-game-service.test.ts`, `game-route.test.ts` et `game-routes-server.test.ts` ne sont pas modifiés.
2. Modules de fonctions pures, sans interface ni injection ; les erreurs restent des `ValidationError`.
   - `src/games/participant-rules.ts` : ce qu'est un participant et une liste de participants, partagé par la création, le `PUT` et le `PATCH` : bornes (`MIN_PARTICIPANTS`, `MAX_PARTICIPANTS`, `MAX_NAME_LENGTH`), `isParticipantOrder` (entier de 1 à 10, CA-39), `isParticipantName` (chaîne de 1 à 50 points de code, CA-9), le garde `isParticipant` (ex-`isRename`), `firstRepeated`, `rejectBadParticipants`, `rejectBadNames`, `rejectDuplicateNames`.
   - `src/games/participant-renames.ts` : `renamesOf` (forme des entrées d'un `PATCH`, dans l'ordre de #224 point 7 : tableau vide, élément non objet, `order`, nom, champ manquant ou en trop, `order` répété), `rejectBadOrders` (privé) et `namesOnceRenamed` (liste finale de #224 point 4).
   - Reste dans `DefaultGameService.renamingOf` ce qui dépend de la partie stockée : l'unicité sur la liste finale (`rejectDuplicateNames(namesOnceRenamed(...))`), `404 PARTICIPANT_NOT_FOUND`, la garde `PENDING` (`409`, dans `applyUpdate`) et l'écriture.
3. Le garde `isParticipant` vérifie ce qu'il affirme, appelé seul : clés exactement `order` et `name`, `isParticipantOrder(order)`, `isParticipantName(name)` ; il ne dépend plus de l'ordre des appels. Il refuse aussi un `order` hors bornes ou un nom vide, ce que `renamesOf` a déjà refusé avant lui : rien d'observable ne change.
4. Le garde vit dans `participant-rules.ts`, pas dans `participant-renames.ts` : exporté du module qui l'appelle, il n'aurait que son test pour consommateur et `knip:production` échouerait (#111) ; non exporté, il ne pourrait pas être testé seul.

- **Écartées** : une classe ou une interface `ParticipantRenameValidator` injectée (un seul consommateur, aucune dépendance à l'environnement : abstraction spéculative) ; un troisième module pour le seul garde (`participant-rename.ts`, un fichier d'une fonction pour satisfaire `knip:production`) ; le garde non exporté et prouvé par `renamesOf` seulement (ses vérifications de type n'y sont pas observables, l'ordre des appels les masque) ; `namesOnceRenamed` laissé dans le service (c'est la règle de #224 point 4, pure, sans la partie stockée hors de ses arguments) ; l'unicité finale déplacée dans `participant-renames.ts` (elle se juge avec la partie stockée, qui est l'affaire du service).

Preuve : les trois fichiers de tests existants verts sans modification ; `participant-rules.test.ts` (garde appelé seul : `order` 1.5 et `"1"`, `name` 42 refusés — `red:` vu rouge sur l'ancien garde —, participant accepté, troisième champ, nom manquant, `order` `null`) ; `participant-renames.test.ts` (ordre des refus de #224 point 7 sur une liste où la règle suivante refuserait aussi, renommages rendus dans l'ordre donné, liste finale de `namesOnceRenamed`). Mutants tués à la main pour chaque `spec:` (messages de commit) ; `npm run mutation:changed -- --base origin/main` : aucun survivant. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : dette soldée « Validation du renommage logée dans `DefaultGameService` » ; « Bornes et messages écrits deux fois » situe `MAX_PARTICIPANTS` dans `participant-rules.ts`.
- `DefaultGameService` ne garde plus de règle de forme d'un participant ; une règle de plus sur les entrées du renommage s'ajoute dans `participant-renames.ts`, une règle d'un participant dans `participant-rules.ts`.
- Condition de réouverture : un second appelant de `isParticipant` qui n'est pas un renommage, ou une règle de participant propre au `PATCH`.
- À challenger : (a) le garde rangé dans `participant-rules.ts` plutôt qu'avec le renommage (point 4) ; (b) le garde qui juge aussi les bornes, plus strict que le type affirmé (point 3) ; (c) `namesOnceRenamed` dans le module du renommage, l'appel de l'unicité finale dans le service.

## #226 — refactor(questions): narrow the game repository port of the question usage

*US-005 CA-44a, US-008 CA-43 ; `DEBTS.md`. #223, #224 et la décision d'US-005 sur `RepositoriesQuestionUsage` sont appliquées, non modifiées.*

**Contexte.** La dette « `GameRepository` élargi par `replaceParticipants` et `renameParticipants` » : `RepositoriesQuestionUsage` (`questions/`) recevait un `GameRepository` entier pour ne lui poser que `hasAnswerFor` (I de SOLID).

**Décision.** Périmètre : choix d'Olivier (2026-12-13, côté parties seulement). Nommage : choix de l'agent.
1. Comportement observable inchangé : mêmes réponses, mêmes refus de suppression d'une question.
2. `questions/question-answer-lookup.interface.ts` porte `hasAnswerFor`, sur le modèle de `QuizGames` (`quizzes/`) : le port est écrit côté consommateur, `SqliteGameRepository` le satisfait tel quel (même nom, pas d'adaptateur), `src/index.ts` ne change pas.
3. `RepositoriesQuestionUsage` ne connaît plus `GameRepository` ; `questions/` n'importe plus rien de `games/` (le test non plus : un simple objet `{ hasAnswerFor }` suffit).

- **Écartées** : le port dans `games/` à côté de `GameRepository` (contredit `QuizGames`) ; un port étroit pour `QuizRepository.containsQuestion` dans la même PR (autre dette, resterait une PR plus large).

Preuve : `repositories-question-usage.test.ts` change de double (objet du port), aucun test de comportement modifié ; suites de `questions/` et `index.test.ts` vertes ; `tsc`, `lint`, `layers`, `knip`, `knip:production`, duplications verts. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : dette soldée supprimée ; la dette `containsQuestion` ne garde que le côté quiz.
- Condition de réouverture : un second consommateur de `hasAnswerFor`.
- À challenger : (a) le port nommé `QuestionAnswerLookup` (et non `QuestionAnswers`, déjà une classe de `games/`) ; (b) le côté quiz laissé en dette.

## #227 — refactor(questions): narrow the quiz repository port of the question usage

*US-005 CA-44a, US-008 CA-43 ; `DEBTS.md`. #226 est appliquée, non modifiée.*

**Contexte.** La dette « `QuizRepository.containsQuestion` ne sert que la garde de suppression des questions » : `RepositoriesQuestionUsage` (`questions/`) recevait un `QuizRepository` entier pour ne lui poser que `containsQuestion` (I de SOLID). #226 avait laissé ce côté en dette.

**Décision.** Option « miroir de #226 » : choix d'Olivier (2026-12-13). Nommage : choix de l'agent.
1. Comportement observable inchangé : mêmes réponses, mêmes refus de suppression d'une question.
2. `questions/quiz-question-lookup.interface.ts` porte `containsQuestion`, écrit côté consommateur comme `QuestionAnswerLookup` : `SqliteQuizRepository` le satisfait tel quel (même nom, pas d'adaptateur), `src/index.ts` ne change pas.
3. `RepositoriesQuestionUsage` ne connaît plus `QuizRepository` ; `questions/` n'importe plus rien de `quizzes/`.

- **Écartées** : retirer `containsQuestion` de `QuizRepository` (touche `quizzes/` et ses doubles, hors du but) ; un autre nom de méthode côté port avec adaptateur dans `index.ts` (code de plus pour un gain de nommage).

Preuve : `repositories-question-usage.test.ts` change de double (objet du port), aucun test de comportement modifié ; suites de `questions/` et `index.test.ts`, `tsc`, `lint`, `layers`, `knip`, `knip:production` verts. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : dette soldée supprimée.
- À challenger : (a) le nom `QuizQuestionLookup` ; (b) `containsQuestion` reste sur `QuizRepository` (le service de quiz ne l'appelle toujours pas) ; (c) Stryker en local a rendu 2 erreurs et aucun mutant sur le fichier (espace de l'agent) : la CI fait foi.

## #228 — fix(authentication): reject an Authorization header without the Bearer prefix

*US-004 CA-32, `docs/shared/SECURITE-TRANSVERSALE.md` (CA-Bearer) ; `DEBTS.md`.*

**Contexte.** Les middlewares de protection (admin et lecteur) et le refus d'accès de la méthode non supportée (`not-found-route`) lisaient le jeton par `authorization?.substring(7)` : `XXXXXXX<jeton valide>` et `bearer <jeton>` répondaient comme un jeton valide, `Basic <jeton>` n'était refusé que par hasard. L'annexe exige `Authorization: Bearer <token_jwt>` et `401` pour un format incorrect.

**Décision.** Constat reporté d'office, accord d'Olivier (2026-12-13) : aucune partie jouée n'est touchée, aucun client n'envoie un autre format.
1. Une seule lecture, `authentication/read-bearer-token.ts`, partagée par les deux sites : l'en-tête commence par `Bearer ` exact (casse stricte, un seul espace) suivi d'un jeton non vide qui ne commence pas par un espace ; sinon pas de jeton, `401` au même corps qu'avant.
2. `Bearer  <jeton>` (deux espaces) est refusé : le jeton aurait un espace initial, invalide. Avant, le code passait ce jeton espacé au validateur, qui le refusait.
3. Le WebSocket n'est pas touché (jeton par message, US-009/US-021). L'expiration réelle d'un jeton reste en dette.

- **Écartées** : accepter `bearer` sans tenir compte de la casse (RFC 9110 : le schéma est insensible à la casse) ; couper les espaces autour du jeton.

Preuve : `authentication-middleware.test.ts` (middlewares admin et lecteur, 11 formats refusés chacun, jeton transmis au validateur) et `server.test.ts` (refus de la méthode non supportée, serveur assemblé) ; avant le correctif, 18 + 5 rouges.

**Conséquences.**
- `DEBTS.md` : la partie préfixe de la dette « Authentification » est supprimée ; reste l'expiration.
- `ETAT-DES-LIEUX-socle-hub.md` laissé tel quel (relevé daté du 2026-11-25).
- À challenger : (a) casse stricte et refus des deux espaces, choix d'Olivier et non du CDC ; (b) le test d'un jeton valide transmis au validateur est né vert (contrat du cas inchangé).

## #229 — refactor(authentication): share the signing of the test tokens

*`DEBTS.md` (jeton admin signé à la main dans `index.test.ts`).*

**Contexte.** Cinq blocs de `src/index.test.ts` signaient à la main le jeton d'un client du hub réel (`jwt.sign` avec `JWT_SECRET`, `HS256`, une heure de validité), dont le bloc de l'expiration réelle (`iat` et `exp` choisis). Aucun autre fichier de test ne recopie cette signature : les tests de `authentication/` signent avec leurs propres secrets pour prouver le générateur et le décodeur.

**Décision.** Comportement inchangé.
1. `src/test-support/signed-token.ts` : `signedToken(secret, role, timing?)` signe pour de vrai ; sans `timing`, une heure de validité ; avec `{ iat, exp }`, ces valeurs, pour un jeton déjà expiré. Le sujet est `a-<role>` (il était `an-admin` pour l'admin : aucun test ne le lit).
2. Les cinq sites d'`index.test.ts` l'appellent ; `jsonwebtoken` y reste pour `decode` et `verify`.

- **Écartées** : un helper local à `index.test.ts` (les autres fichiers de `test-support/` portent les aides partagées) ; garder `sub` à `an-admin` (paramètre de plus sans consommateur).

Preuve : `signed-token.test.ts` (4 tests, 4 mutants tués : durée, branche du `timing`, rôle, `expiresIn` ajouté au jeton à `exp` choisi) ; `index.test.ts` inchangé dans ses assertions, 256 verts. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : dette soldée supprimée.
- À challenger : (a) le sujet `a-admin` ; (b) le helper n'a pas de test d'un sujet explicite (aucun consommateur).

## #230 — refactor(tests): share the file permission probe of the startup and seed tests

*`DEBTS.md` (sonde de permissions et `restorePermissions` écrites deux fois).*

**Contexte.** `restorePermissions` et `filePermissionsSkipReason` étaient recopiées à l'identique dans `src/index.test.ts` et `src/seed.test.ts`, à un détail près : le préfixe du dossier temporaire de la sonde (`quiz-hub-permission-probe-` et `quiz-seed-permission-probe-`).

**Décision.** Comportement observable inchangé.
1. `src/test-support/file-permissions.ts` : `restorePermissions(path)` rend `0o755` aux dossiers (récursivement) et `0o644` aux fichiers, sans lever sur un chemin absent ; `filePermissionsSkipReason()` rend la raison de sauter (Windows, root, `chmod 000` encore lisible, fichier encore créable dans un dossier `chmod 555`) ou `undefined`. Messages inchangés. Préfixe unique `quiz-permission-probe-`.
2. Les deux fichiers de test l'importent ; leurs constantes (`FILE_PERMISSIONS_SKIP`, `console.warn` au préfixe `[index.test]` ou `[seed.test]`, `SKIPPED_PERMISSIONS`) restent locales : le préfixe et le libellé dépendent du fichier.
3. `.jscpd.tests.baseline.json` perd deux empreintes, celles des copies supprimées (revue du diff : aucune empreinte ajoutée).

- **Écartées** : passer le préfixe ou le libellé en paramètre (aucun consommateur ne les distingue) ; sortir aussi `FILE_PERMISSIONS_SKIP` et son `console.warn` (le préfixe de console reste propre à chaque fichier).

Preuve : `file-permissions.test.ts` (9 tests ; red constaté par l'import absent, puis green ; les quatre raisons et le nettoyage de la sonde atteints sur toute machine par stub de `process.platform`, de `process.getuid` et de `chmodSync` ; les tests d'effet réel se sautent explicitement sous root et Windows). Dix mutants tués, lancés en compte non-root : chmod du fichier non restauré, dossier non traité récursivement, `0o755` et `0o644` inversés, branche Windows retirée, branche root retirée, test d'écriture dans le dossier `555` retiré, test de lecture du fichier `000` retiré, préfixe changé, dossier de sonde non supprimé, chemin absent qui lève. Survivant équivalent : le `chmod 0o644` du fichier de sonde (le `finally` le refait). `index.test.ts` et `seed.test.ts` : verts, permissions actives (compte non-root). Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : dette soldée supprimée.
- À challenger : (a) le test de la sonde par `vi.mock("node:fs")` (un mock de module dans un fichier d'aide de test) ; (b) un `file-permissions.test.ts` qui, sous root, saute trois tests sur neuf : seul un compte non-root les exerce ; (c) le mutant équivalent laissé en place pour garder la sonde identique à ses copies.

## #231 — refactor(games): narrow the ports of the questions of a quiz

*`DEBTS.md` (`RepositoryQuizQuestions` dépend de deux dépôts entiers pour deux `getById`).*

**Contexte.** `RepositoryQuizQuestions` recevait `QuizRepository` et `QuestionRepository` entiers et n'appelait que `getById` sur chacun (#131, #132). Même forme que #226 et #227.

**Décision.** Comportement observable inchangé.
1. `src/games/quiz-question-order-lookup.interface.ts` : `QuizQuestionOrderLookup.getById(quizId)` rend `{ question_ids: string[] }` ou `undefined`.
2. `src/games/stored-question-lookup.interface.ts` : `StoredQuestionLookup.getById(questionId)` rend la question stockée ou `undefined`. Son type de retour est écrit dans le port (les champs de `QuizQuestion`, `choices` seulement pour `MCQ`) : `games/` n'importe ni `quizzes/` ni `questions/` pour lui.
3. `RepositoryQuizQuestions` dépend de ces deux ports ; `SqliteQuizRepository` et `SqliteQuestionRepository` les satisfont tels quels ; `src/index.ts` et `assembled-hub.ts` inchangés. Le test passe des objets `{ getById: vi.fn() }` sans `as unknown as`.
4. Aucune lecture économisée : le quiz reste lu deux fois (`hasQuestionAt` puis `questionAt`), `getById` relit toujours la liste des questions.

- **Écartées** : `Pick<QuizRepository, "getById">` et `Pick<QuestionRepository, "getById">` (le port serait dicté par le fournisseur et `games/` importerait `quizzes/` et `questions/`) ; une méthode unique rendant la question d'un quiz à une place (autre refactor, la dette #151 reste) ; exporter le type `StoredQuestion` (knip production le refuse, seul le test l'utiliserait).

Preuve : pas de red possible, un refactor de typage : `tsc` est le filet, et le test existant (inchangé dans ses assertions) reste vert. Stryker sur `repository-quiz-questions.ts` : score 100 %. Les `*.interface.ts` sont hors mutation. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : dette « deux dépôts entiers » supprimée ; motif de réouverture de « `trigger_title` lit le quiz deux fois » réécrit sans renvoi à elle.
- À challenger : (a) le type de retour de `StoredQuestionLookup` dérive de `QuizQuestion` par `Omit` : un champ ajouté à `QuizQuestion` s'y propage, seule la règle « `choices` pour un MCQ seulement » y est redite, et le port rend plus de champs que le seul besoin du consommateur (`QuizQuestion` est rendu tel quel) ; (b) les noms `QuizQuestionOrderLookup` et `StoredQuestionLookup`.

## #232 — refactor(games): write the rule of a correct answer once

*`DEBTS.md` (la règle « réponse juste » du `question_result` écrite à plusieurs endroits, #222).*

**Contexte.** La justesse d'une réponse était écrite à quatre endroits : `outcomeOf` (MCQ, correction), `replayedResult` (MCQ, rejeu), `speedResultOf` (SPEED, correction) et `replayedResult` (SPEED, rejeu), plus le littéral `"SPEED_WIN"` à l'enregistrement et dans le type de `QuestionResult`.

**Décision.** Comportement observable inchangé.
1. `src/games/correct-answer.ts` : constante `SPEED_WIN`, `isCorrectMcqAnswer(answer, correctAnswer)` (`answer` : lettre, `null` enregistré ou `undefined` en mémoire ; faux sans réponse, vrai seulement si la lettre est la bonne) et `isCorrectSpeedAnswer(answer)` (`answer === SPEED_WIN`).
2. `outcomeOf`, le rejeu MCQ, `speedResultOf` et le rejeu SPEED appellent ces fonctions ; `SPEED_WIN` est écrit une fois, l'enregistrement et le type de `QuestionResult.answer` (`typeof SPEED_WIN`) le reprennent.
3. Le rejeu MCQ recalcule toujours `correct` sur le quiz courant : une question modifiée par `PUT` entre la correction et la reconnexion rejoue `correct: true` avec `points_earned: 0` (CA-35, inchangé).
4. Le cast `saved.answer as AnswerValue | null` reste (dette voisine).

- **Écartées** : un `correct` enregistré avec la réponse (changerait le rejeu CA-35 et le schéma) ; une seule fonction pour MCQ et SPEED (les deux règles diffèrent : lettre comparée à la bonne réponse, ou marque de victoire) ; garder `savedTimeMs !== undefined` dans `speedResultOf` (la règle resterait écrite deux fois : `speedResultOf` en déduit la réponse qui sera enregistrée, puis la juge par la même fonction que le rejeu).

Preuve : red `correct-answer.test.ts` (module absent), green du module, refactor des sites sous les tests existants inchangés dans leurs assertions (4473 verts). Stryker sur `correct-answer.ts`, `speed-result.ts` et `default-game-pilot.ts` : score 100 %, aucun survivant ni NoCoverage. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : dette « réponse juste écrite deux fois » supprimée ; la dette du cast reste.
- À challenger : (a) `speedResultOf` déduit `answer` (`null` ou `SPEED_WIN`) pour appeler `isCorrectSpeedAnswer`, un détour pour garder une seule règle ; (b) `isCorrectMcqAnswer` accepte `null` et `undefined` pour servir les deux sites ; (c) les noms et le fichier `correct-answer.ts`.

## #233 — docs(specs): specify replaying the question media to a reconnecting buzzer

*US-019 CA-28, CA-38, CA-40 (amendés) et CA-41 à CA-48 (nouveaux) ; US-016 CA-41 à CA-52 ; US-FW-020 CA-5 ; US-FW-021 CA-7 ; #199, #220, #221, #222 ; `DEBTS.md`.*

**Contexte.** Un buzzer qui s'authentifie en `OPEN` après un `trigger_media` ne reçoit que `game_resumed` : il garde l'écran qu'il avait (dette #199). Le firmware remplace l'écran à chaque `question_media` et ne garde pas la photo après le titre (US-FW-020 CA-5, constat 6). Le hub ne retient rien aujourd'hui des médias annoncés (`questionMedia` ne fait que lire le chemin).

**Décision.** Sur choix d'Olivier (2026-12-14, trois cartes), écrit dans US-019 (CA-28, CA-38, CA-40 amendés sans renumérotation, CA-41 à CA-48 ajoutés ; **spécifié, code à venir** par `feat(websocket): replay the question media to a reconnecting buzzer`) :
1. **Q1, quoi rejouer** : le dernier média annoncé seulement (un seul `question_media`, image ou son), celui qu'ont les autres buzzers à l'écran.
2. **Q2, média changé depuis l'annonce** : le hub relit le chemin actuel du média de la question à venir au rejeu ; média supprimé ou absent : rien n'est rejoué, sans repli sur l'autre média ; fichier remplacé : l'URL du fichier actuel.
3. **Q3, alignement** : mêmes règles que le rejeu de la question (CA-27 à CA-40) : après `game_resumed`, avant `buzzer_connected` ; l'admin ne reçoit rien ; aucun rejeu après `auth_refresh` ; rejeu à chaque authentification initiale (dont le remplacement en `4004`) ; le buzzer sans siège le reçoit ; hub redémarré : rien.

- **Constats reportés d'office** : (1) hors `OPEN` aucun rejeu (le titre remplace l'écran du média côté firmware, déjà dans les CA de la question) ; (2) le média retenu vaut pour la question à venir seulement (index d'annonce = `current_question_index`), jamais pour une autre question ou une autre partie ; (3) une annonce faite sans buzzer connecté est retenue ; (4) pas de ligne `QUESTION_MEDIA_SENT` pour un rejeu, ni de journal de rejeu (CA-40) ; (5) un son rejoué est entendu de nouveau par le buzzer qui le reçoit (US-FW-021 CA-7) ; (6) `play_sound_url` reste non rejoué (dette #201), `game_state_sync` sans médias (dette #199).
- **Écartées** : rejouer tous les médias annoncés dans l'ordre ; rejouer l'image seule ; rejouer le message tel qu'annoncé (URL d'origine) même si le fichier n'existe plus ; rejouer le média après le titre ; ne rien rejouer à un buzzer sans siège.

**Conséquences.** La dette « Un buzzer qui se connecte après `question_media` ne reçoit rien » passe à « spécifié, code à venir » et ne se retire qu'avec le code. Aucun code de production, aucun test, aucun code d'erreur. Les diagrammes d'US-019 ne sont pas régénérés (dette existante).
- À challenger : (a) un seul média rejoué plutôt que tous (une question avec image et son voit l'image perdue après la reconnexion) ; (b) le son est rejoué à la reconnexion, sans option pour le taire ; (c) la relecture du chemin au rejeu, qui rend le rejeu muet si le média a été supprimé ; (d) l'annonce n'est retenue qu'en mémoire du pilote (hub redémarré : rien), alors que le quiz suffirait à reconstruire un média si l'on savait lequel a été annoncé.

## #234 — feat(websocket): replay the question media to a reconnecting buzzer

*US-019 CA-41 à CA-48, part média de CA-27, CA-28, CA-38 et CA-40 ; met en oeuvre #233 ; US-016 CA-41, CA-42, CA-50 à CA-52 ; prolonge #221 et #222 ; solde la dette « Un buzzer qui se connecte après `question_media` ne reçoit rien (#199) ».*

**Contexte.** #233 a spécifié le rejeu, après `game_resumed`, du dernier `question_media` annoncé et accepté pour la question à venir, à un buzzer qui s'authentifie en `OPEN`. Le pilote ne retenait rien des médias annoncés : `questionMedia` ne faisait que lire le chemin, et `ws-route.ts` écrivait seul la forme de `question_media`.

**Décision.** Le découpage et le nommage sont tranchés par l'agent, sans effet observable ; le comportement est celui que le CDC écrit (CA-41 à CA-48).
1. **Rétention.** `DefaultGamePilot.announceMedia(media)` (nommé `questionMedia` avant cette session : il écrit désormais en mémoire du pilote, comme `announceTitle`) retient, quand il trouve le fichier, le média annoncé avec la partie et le rang de la question à venir (`announcedMedia`, mémoire du pilote, perdue au redémarrage, CA-38). Un refus (`invalid_state`, `no_more_questions`, `media_not_found`) ne touche pas la rétention (CA-42) ; un `media` invalide n'atteint pas le pilote.
2. **Lecture.** `GamePilot.mediaToReplay()` (nouveau, sans `sub` : le média ne dépend pas du buzzer) relit la question à venir (`questionToCome`, comme l'annonce) et rend un `QuestionMediaFile` (`{ question_index, media, path }`, l'entrée de `questionMediaOf` à l'annonce comme au rejeu) seulement si la partie active est `OPEN`, est celle de l'annonce et est au même rang (`isAt`, la règle que `gameOpenAt` applique aux minuteurs, écrite une fois), et si la question a encore ce média ; sinon `undefined`, sans repli sur l'autre média (CA-43 à CA-45). Le chemin d'un média est lu par une seule fonction (`pathOf`), à l'annonce et au rejeu. `forgetGame` ne vide pas la rétention : la comparaison de la partie suffit (une partie supprimée n'est plus active, une nouvelle a un autre id).
3. **Envoi.** `ConnectionSession.buzzerNews(sub)` lit `mediaToReplay()` après `replayOf(sub)`, seulement si `game_resumed` est dû, avant l'enregistrement et sans attente : le média part après le rejeu de la question (vide en `OPEN`) et avant `buzzer_connected` à l'admin ; l'admin ne le lit pas ; `auth_refresh` ne le relit pas ; une lecture qui lève ferme en `1011` avant `auth_success` (chemin de #170). Aucun `QUESTION_MEDIA_SENT` au rejeu (CA-47).
4. **Une seule forme.** `src/websocket/question-media.ts` (`questionMediaOf`) construit `question_media`, URL = `mediaBaseUrl` + chemin (US-016 CA-50, CA-51), pour l'annonce (`ws-route.ts`) et le rejeu (`connection-session.ts`). Le pilote rend un chemin, pas une URL : la base des médias reste à la couche `websocket/`.

- **Écartés** : le `question_media` dans `ReplayedMessage` (le pilote devrait connaître `mediaBaseUrl`, ou le message rejoué porterait un `path` au lieu de l'`url` d'origine) ; retenir le chemin ou l'URL de l'annonce (CA-43 exige la relecture) ; vider la rétention dans `forgetGame` ou à `trigger_title` (la comparaison de partie et de rang le couvre ; aucun test ne le distinguerait).

Preuve : `default-game-pilot.test.ts` (dernier média accepté, refus qui ne remplace pas, rien sans annonce, média supprimé sans repli, question disparue, autre rang, autre partie, hors `OPEN`), `ws-route.test.ts` (ordre après `game_resumed`, URL, pas de `QUESTION_MEDIA_SENT`, rien sans `game_resumed`, rien à l'admin, rien après `auth_refresh`, `1011`), `game-state-sync-hub.test.ts` (hub assemblé : son après image, image gardée après un son refusé, buzzer sans siège, annonce sans buzzer connecté, reconnexions répétées et `4004`, fichier remplacé, média supprimé, après le titre, la correction, la question suivante, hub redémarré, nouvelle partie ; ni jingle ni son système rejoués, CA-48). Mutants tués à la main pour chaque `spec:` (messages de commit) ; `npm run mutation:changed`. Pas de smoke test (la CI fait foi).

**Conséquences.** Dette retirée de `DEBTS.md` : « Un buzzer qui se connecte après `question_media` ne reçoit rien (#199) ». Mises à jour : `play_sound_url` non rejoué (#201, ne renvoie plus à `question_media`), garde de socket fermée (#170, le média compris), ordre avec `buzzer_connected` (#170, le média compris). US-019 (statuts, version 1.5) et US-016 : mentions « code à venir » remplacées. Aucune dette nouvelle.
- À challenger : (a) `mediaToReplay()` et `replayOf(sub)` lisent chacun la partie active dans le même tour synchrone (trois lectures avec `resumptionOf`) ; (b) et (c), relevés par la revue, réglés : `ReplayedMedia` renommé `QuestionMediaFile` (il sert aussi à l'annonce), `questionMedia` renommé `announceMedia` (il écrit en mémoire du pilote) ; (d) `announceMedia` prolonge la famille `announceTitle`, mais rend un `MediaLookup` que `ws-route.ts` diffuse lui-même.

## #235 — refactor(games): write the conversion of the time limit once

*Limite de temps d'une question (`time_limit`, en secondes) ; chrono SPEED (`SpeedQuestion`) ; dette de l'arrondi des secondes restantes (#221), inchangée.*

**Contexte.** La conversion secondes ↔ millisecondes de la limite de temps d'une question était écrite huit fois : cinq dans `default-game-pilot.ts` (secondes restantes d'une MCQ rejouée, `time_limit` de l'état d'une SPEED, ouverture d'une SPEED, `speedOpenOf`, temps d'un participant sans réponse dans `outcomeOf`), une dans `speed-result.ts` (temps d'un invalidé) et deux dans `ws-route.ts` (chrono de la SPEED et de la MCQ). `SpeedQuestion` portait `timeLimitMs: number`.

**Décision.** Comportement observable inchangé ; choix d'Olivier (2026-12-15) : 1, 2, 3 ci-dessous.
1. **Value Object `TimeLimit`** (`src/games/time-limit.ts`) : constructeur privé, fabrique `TimeLimit.ofSeconds(seconds)`, accesseurs `seconds` (lecture seule) et `milliseconds` (calculé), immuable. **Aucun contrôle de bornes** : la règle 5..60 reste à l'entrée de l'API (un refactor ne change pas le comportement).
2. **Périmètre** : le VO vit dans le pilote et le chrono seulement. `QuizQuestion.time_limit`, la persistance SQLite et les messages du protocole (`QuestionTitle`, `QuestionOpen`, `QuestionChoices`, `time_limit` en secondes) restent des `number` ; la conversion se fait à la lecture par `TimeLimit.ofSeconds`. `SpeedQuestion` porte un `TimeLimit`.
3. **`ws-route.ts`** lit les millisecondes du chrono par `TimeLimit.ofSeconds(<annonce>.question.time_limit).milliseconds` : ni le type des annonces (`TitleAnnouncement`, `ChoicesRevelation`) ni les messages envoyés ne changent. `time-limit.ts` n'est pas un fichier concret pour `.dependency-cruiser.cjs` : `websocket/` peut l'importer (`npm run layers` vert).
4. **Hors périmètre** : l'arrondi au supérieur des secondes restantes (`secondsLeftOf`, `buzz_unlocked`), dette #221, n'est pas touché ; ses `/ 1000` convertissent un temps restant, pas la limite.

- **Écartées** : un invariant 5..60 dans le VO (changerait le comportement d'un quiz déjà stocké hors bornes) ; `TimeLimit` dans `QuizQuestion` ou dans les messages (élargit le diff aux repositories et au protocole, sérialisation à écrire) ; un champ `TimeLimit` de plus dans `TitleAnnouncement` et `ChoicesRevelation` pour `ws-route.ts` (change l'interface du pilote et ses doubles de test pour une conversion d'une ligne) ; de simples fonctions `secondsToMs` / `msToSeconds` (la limite redeviendrait un `number` dans `SpeedQuestion`, sans unité dans le type).

Preuve : red `time-limit.test.ts` (module absent), green ; red (accesseur `seconds` absent, assertions `undefined`), green ; refactor des huit sites sous les tests existants inchangés (4513 verts). `npm run mutation:changed -- --base origin/main` : aucun survivant ni NoCoverage dans `time-limit.ts`, `speed-question.ts`, `speed-result.ts`, `default-game-pilot.ts`, `ws-route.ts`. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : la dette de l'arrondi (#221) précise qu'elle reste hors de `TimeLimit`. Aucune dette nouvelle, aucune soldée.
- À challenger : (a) les noms `seconds` / `milliseconds` (propriété et accesseur, pas de méthode) ; (b) `ws-route.ts` construit un `TimeLimit` à partir des secondes du message, plutôt que de le recevoir du pilote ; (c) `replayedMcq` et `outcomeOf` construisent un `TimeLimit` jetable pour lire des millisecondes.

## #236 — refactor(games): type the answer saved for a question

*US-012 CA-27 et US-013 CA-6 (`GAA_ANSWER` : `SPEED_WIN` pour le gagnant d'une SPEED, la lettre pour un QCM, NULL sans réponse), stockage inchangé ; prolonge #232 ; solde la dette « `saved.answer as AnswerValue | null` dans le `question_result` rejoué d'une MCQ (#222) ».*

**Contexte.** `QuestionResult.answer` était typé `AnswerValue | typeof SPEED_WIN | null` : le port `GamePilotRepository` parlait la valeur de la colonne. Le rejeu d'une MCQ (`replayedResult`) la ramenait à une lettre par un cast `as AnswerValue | null`, et l'adaptateur SQLite rendait tel quel ce que la colonne contenait.

**Décision.** Comportement observable inchangé (protocole WebSocket, base, CA) ; choix d'Olivier (2026-12-15) : 1, 2, 3 ci-dessous.
1. **Value Object `RecordedAnswer`** (`src/games/recorded-answer.ts`), union discriminée par `kind` : `{ kind: "letter", letter }`, `{ kind: "speed_win" }`, `{ kind: "none" }`. Deux fonctions pures, chacune avec un consommateur : `recordedAnswerOf(given)` (la réponse d'une MCQ, lettre ou `null`, à la correction et à la lecture de la colonne) et `letterOf(answer)` (la lettre, `null` sans lettre, au rejeu MCQ). `isCorrectSpeedAnswer` juge un `RecordedAnswer` (`kind === "speed_win"`) au rejeu ; à la clôture d'une SPEED, `speedResultOf` tient le gagnant pour correct sans passer par lui (`correct: savedTimeMs !== undefined`, itération de revue), le `RecordedAnswer` jetable de #232 disparaît.
2. **Traduction dans l'adaptateur.** `QuestionResult.answer` et `SavedResult.answer` sont des `RecordedAnswer` ; `sqlite-game-repository.ts` seul écrit la colonne (`columnOf`, `switch` exhaustif sur `kind` : sans un cas, `tsc` refuse la fonction, TS2366) et la relit (`recordedAnswerOfColumn`). La constante `SPEED_WIN`, valeur de colonne, quitte `correct-answer.ts` pour l'adaptateur. Le cast du rejeu disparaît. `npm run layers` : l'adaptateur et le VO sont dans `games/`, aucune règle franchie.
3. **Valeur illisible.** Une valeur de `GAA_ANSWER` qui n'est ni une lettre `A` à `D`, ni `SPEED_WIN`, ni NULL lève `Error("Unreadable answer saved: <valeur JSON>")` à la lecture (`savedResultOf`).

- **Constats hors partie jouée** (seul le hub écrit la table, aucun cas joué ne les atteint) : (a) la valeur illisible de 3 ; levée au rejeu d'un buzzer, elle suit le chemin de toute exception de lecture (fermeture `1011`, dette « Toute exception du traitement d'un message ferme la socket en `1011` ») ; (b) une ligne MCQ portant `SPEED_WIN` se rejouerait sans lettre (`player_answer: null`, `correct: false`) au lieu de `player_answer: "SPEED_WIN"` avant cette décision ; une ligne SPEED portant une lettre se rejoue perdante, comme avant. La lecture n'est pas typée par type de question.
- **Écartées** : la traduction dans le pilote ou dans un module partagé (le port parlerait encore la colonne) ; une lecture illisible rendue comme `none` (une donnée corrompue passerait pour une absence de réponse) ; des constantes exportées `NO_ANSWER` / `SPEED_WIN_ANSWER` (les littéraux `{ kind: ... }` sont vérifiés par le compilateur, aucun second besoin) ; toucher `ParticipantOutcome.answer`, `GivenAnswer`, le protocole ou `correct_answer` (hors périmètre).

Preuve : red `recorded-answer.test.ts` (module absent), green ; refactor du port, de l'adaptateur, du pilote, de `speed-result.ts` et de `correct-answer.ts` sous suite verte (tests adaptés à la nouvelle forme du port, assertions de colonne inchangées) ; spec `SPEED_WIN` écrit en colonne (deux mutants tués à la main) ; red de la valeur illisible (`"E"`, `"a"`, `"speed_win"`, `""`, quatre échecs sur assertion), green. `npm run mutation:changed -- --base origin/main` : aucun survivant ni NoCoverage (`sqlite-game-repository.ts` 69 tués, `default-game-pilot.ts` 127, `speed-result.ts` 15, `correct-answer.ts` 10 ; les 13 mutants de `recorded-answer.ts` sont tous refusés par le compilateur). Itération de revue, deux `refactor` sous suite verte : les aides `NO_ANSWER`, `SPEED_WIN` et `letter()` des tests du pilote et de l'adaptateur passent dans `src/test-support/recorded-answers.ts` ; `speedResultOf` juge le gagnant sans `RecordedAnswer` (mutants à la main `true`, `false` et `===` tués ; `speed-result.ts` 15 tués au rejeu de `mutation:changed`). Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : dette du cast (#222) supprimée ; la dette `AnswerValue` importé d'un module concret (#140) nomme désormais `recorded-answer.ts`. Aucune dette nouvelle.
- À challenger : (a) les noms `letter` / `speed_win` / `none` et `recordedAnswerOf` / `letterOf` ; (b) « le gagnant est correct » s'écrit deux fois, `correct: savedTimeMs !== undefined` à la clôture et `kind === "speed_win"` au rejeu (le pilote enregistre `speed_win` pour le seul gagnant), au lieu du détour de #232 ; (c) le constat (b) ci-dessus, qui change la valeur rejouée d'un cas inatteignable ; (d) une `Error` nue plutôt qu'une classe d'erreur dédiée (aucun appelant ne la distingue).

## #237 — fix(websocket): close a first message that is JSON null with 4001

US-009 CA-11 : un premier message sans `type: "auth"` ni `token` ferme la connexion en `4001` « Invalid token. ». `readAuthToken` lisait `type` sur le JSON `null`, d'où une `TypeError` et `1011`.

**Décision.** `readAuthToken` ne retient l'analyse du JSON que si c'est un objet (`typeof ... === "object"`, sinon `null`) et lit `type` par chaînage optionnel : `null` est refusé comme tout premier message qui n'est pas une authentification. Pas de cast `as` sur l'entrée ; pas de validation de forme complète (la dette « Message d'authentification lu par `JSON.parse(...) as {...}` » reste, avec le `token` non chaîne).

**Preuve.** Sonde sur socket réelle : `null` donnait `1011` (le `red:` échoue sur `expected 1011 to be 4001`) ; `42`, `"x"` et `[]` donnaient déjà `4001` et ne tuent aucun mutant distinct de celui de `null` : pas de test pour eux. Test de `ws-route.test.ts` : `4001`, « Invalid token. » et `invalidToken` signalé. `npm run mutation:changed -- --base origin/main` : 186 mutants de `connection-session.ts`, aucun survivant ni NoCoverage (le chaînage optionnel retiré fait revenir le `1011` : tué par le test de `null`).

**Conséquences.** Aucun comportement du CDC n'a changé : le code rejoint US-009 CA-11. `DEBTS.md` : dette « Premier message `null` » supprimée ; la dette du `JSON.parse(...) as` ajuste son constat. Aucune dette nouvelle.

## #238 — refactor(websocket): check the shape of the authentication message

US-009 CA-7, CA-10, CA-11 : un premier message non JSON, ou sans `type: "auth"` et `token`, ferme la connexion en `4001` « Invalid token. ». `readAuthToken` affirmait le type du message (`{ type?: string, token?: string }`) : un `token` non chaîne allait au validateur de tokens, que `jsonwebtoken` refusait seul.

**Décision.** Comportement observable inchangé.
1. `readAuthToken` ne rend le token que si c'est une chaîne ; sinon `4001` sans consulter le validateur.
2. Le message d'un client se lit en un seul endroit : `parseClientMessage` (`src/websocket/client-message.ts`), partagé par `readAuthToken` et `classifyIncomingMessage`. Il rend un objet dont les champs connus du protocole (`type`, `token`, `value`, `sound_id`, `targets`, `media`) sont optionnels et `unknown`, ou `null` (texte non JSON, JSON qui n'est pas un objet, tableau compris).
3. Champs nommés plutôt qu'une signature d'index (`{ [field: string]: unknown }`) : `object` ne s'y affecte qu'avec un `as` ou un prédicat de type ; le type à champs optionnels s'affecte sans transtypage. Il ne refuse pas un tableau : le mutant qui retire `!Array.isArray` (ou le remplace par `true`) passe `npx tsc --noEmit` (code 0). Stryker le classe pourtant `CompileError`, à tort ; appliqué à la main, il est tué par `ws-route.test.ts` (`it.each` « valid JSON … that is not an object », cas `[]` et `[{"type":"request_game_state"}]` : `unknown_type` au lieu d'`invalid_message`). Les tableaux sont donc prouvés par ces tests, pas par le type.

**Conséquences.** Un tableau en premier message est désormais `null` dès l'analyse (il l'était déjà au test de `type`) : `4001` comme avant. Un champ nouveau du protocole s'ajoute au type de `client-message.ts`, et à `AcceptedFields` (`incoming-message.ts`) s'il est transmis. `DEBTS.md` : dette « Message d'authentification lu par `JSON.parse(...) as {...}` » supprimée ; dettes nouvelles : faux `CompileError` de Stryker comptés tués par la garde (zone outillage), champ du protocole écrit à deux endroits (zone websocket).

## #239 — chore(ci): replay Stryker compile errors under tsc

Contexte. `mutation-guard.mjs` (#104) accepte `Killed`, `Timeout`, `CompileError` et `Ignored` statique. Le vérificateur TypeScript de Stryker classe pourtant parfois `CompileError` un mutant que `npx tsc --noEmit` accepte (#238 : `!Array.isArray` retiré dans `client-message.ts`) : un vrai survivant pouvait passer la garde.

**Décision (Olivier).** Un mutant `CompileError` que tsc accepte (aucune erreur) est compté survivant : la garde échoue et le rapporte avec le statut `TscAccepted`, au format `fichier:ligne Statut Mutateur => remplacement`. Un `CompileError` que tsc refuse reste compté tué.
1. `scripts/tsc-replay.mjs` (nouveau, importé par la garde) : `withReplacement` applique `replacement` au texte du fichier entre `location.start` et `location.end` (colonne depuis 1, fin exclusive), en mémoire ; `createTscReplay` garde un `LanguageService` sur les options de `tsconfig.json`, remplace le texte d'un seul fichier par version incrémentée et rend les erreurs de TOUT le programme (comme Stryker, qui compte une erreur dans n'importe quel fichier). Le fichier muté est vérifié d'abord : une erreur y règle le mutant, sinon tout le programme est revérifié.
2. La garde ne charge rien s'il n'y a aucun `CompileError`. Sinon une sonde exige zéro erreur de tsc sur l'arbre propre (sinon elle échoue, sans rejouer) ; puis chaque `CompileError` est rejoué. Le disque n'est jamais écrit.
3. Écartées : lancer `tsc` en processus par mutant (≈ 4 s chacun, 120 mutants = 8 min) ; écrire le mutant sur le disque (corrompt l'arbre de travail si le processus est tué) ; ne vérifier que le fichier muté (un mutant qui change un type exporté casse un autre fichier : Stryker le compte).

Preuve. `src/mutation-guard.test.ts` (rapport injecté par un faux Stryker, sources réelles dans un dépôt jetable) : refusé par tsc = tué (valeur de mauvais type, corps vidé sur plusieurs lignes, erreur dans un autre fichier que le muté) ; accepté = `TscAccepted` nommé avec les autres survivants, et le disque et l'arbre de travail intacts ; arbre propre refusé par tsc = échec sans rejeu ; aucun rejeu sans `CompileError`. Mutants à la main tués : colonne de début décalée (+1, -1), fin de plage, version du fichier non incrémentée, sonde retirée, sortie anticipée retirée, vérification de tout le programme retirée. Équivalent par construction : ne pas vérifier d'abord le fichier muté (même résultat, plus lent). Autres équivalents par construction : le cache des sources lues par la garde (relire le fichier à chaque mutant donne le même texte, le disque n'étant jamais écrit) ; la sortie `own` de la vérification du fichier muté (retourner toujours les erreurs de tout le programme, qui contiennent celles du fichier, donne le même résultat) ; remplacer `overrides.delete(file)` par `overrides.set(file, undefined)` (le `??` de `getScriptSnapshot` retombe sur le disque). Mutants tués ensuite (itération de revue) : longueur du saut de ligne, motif sans `\r\n`, `\r`, U+2028 ou U+2029, fin de plage +1 et -1, remise à l'état retirée, version non incrémentée à la remise, écriture puis restauration du fichier muté. Positions confirmées sur le rapport réel de `client-message.ts` : les 10 `CompileError` reproduisent l'erreur citée par `statusReason`.

Audit unique (rapports réels de `npx stryker run --mutate <fichier>`, rejeu du module) : `connection-session.ts` 71 `CompileError`, tous refusés par tsc ; `incoming-message.ts` 49, tous refusés. Aucun `TscAccepted` : aucun survivant caché, rien à corriger. Le cas de `client-message.ts` (#238) n'existe plus dans le code actuel : ses 10 mutants sont refusés.

**Conséquences.**
- `DEBTS.md` : dette « faux `CompileError` … » soldée et supprimée ; le contournement `@ts-expect-error` n'est plus connu (le rejeu l'attrape) ; dettes nouvelles : positions de Stryker non recoupées avec `statusReason`, temps du rejeu.
- `CLAUDE.md` (« Mutants survivants ») : `CompileError` n'est tué que si tsc refuse le mutant.
- À challenger : (a) une sonde sur l'arbre propre qui fait échouer la garde si tsc a une erreur, au lieu de rejouer ; (b) `typescript` (devDependency) chargé par un script que la CI lance après `npm ci`.

## #240 — fix(questions): reject a non-object body on update

US-005 (tableau « Ordre des contrôles » du `PUT`, rang 5), #102 : un corps JSON qui n'est pas un objet répond `400 INVALID_BODY`, après le `:id` du chemin et avant l'`id` du corps. Le code lisait `id` sur le corps avant tout contrôle : `null` levait une `TypeError` (`500`), et `[]`, un nombre, une chaîne ou un booléen passaient au service.

**Décision.** La route du `PUT` contrôle la forme du corps (`isJsonObject` : objet non `null` et non tableau) juste après le `:id` du chemin et répond `400 INVALID_BODY` sans appeler le service ; le contrôle de l'`id` du corps, déjà écrit à l'identique par les thèmes, devient `rejectInvalidBodyId` (`common/reject-invalid-body-id.ts`), partagé par les deux routes (comportement inchangé ; la copie était aussi détectée par jscpd).

**Preuve.** Sonde par test rouge sur la route (service simulé) : `null` donnait `500`, les quatre autres `200` ; un test fixe le rang (`:id` mal formé avec corps `null` → `INVALID_UUID`). Hub réel non sondé.

**Conséquences.** `DEBTS.md` : la ligne de code non conforme retirée, le reste de la dette (rangs non sondés, ordre sur le serveur assemblé) conservé. Aucune dette nouvelle.

## #241 — test(websocket): publish the reference messages of the protocol

Contexte. Le protocole WebSocket est écrit trois fois : par le hub, par l'admin Angular et par le firmware des buzzers. Rien ne dit aux deux clients qu'un message du hub a changé de forme, ni au hub qu'un message d'un client a changé. Les messages du hub sont construits en ligne à leur site d'envoi (`ws-route.ts`, `connection-session.ts`, `default-game-pilot.ts`, `token-expiry*.ts`, `token-refresh.ts`, `jingle-player.ts`, `system-sounds.ts`, `question-media.ts`, `connection-registry-game-start-announcer.ts`).

**Décision (Olivier, choix 1 à 6 ; le reste tranché en session).**
1. Le hub publie `docs/protocol/messages.json`, un seul fichier versionné : `{ "messages": [ { "type", "from", "to", "example" } ] }`. `from` vaut `hub`, `admin` ou `buzzer` ; `to` vaut `hub` pour un message d'un client, `admin` ou `buzzer` pour un message du hub ; `example` est le message exact. Format et règle : `docs/protocol/README.md`.
2. Production par capture, sans code de production modifié : `src/websocket/protocol-messages.test.ts` joue une partie scriptée sur le hub assemblé (`buildHub`), horloge, `DrivenScheduler`, générateur d'UUID et jetons fixes ; l'extracteur d'expiration de `buildHub` lit l'horloge injectée (une heure après), la date du système n'est pas figée. La partie : admin et trois buzzers (Alice, Bob, un buzzer sans siège), état demandé avant la partie, à son ouverture, au titre du QCM, QCM ouvert, QCM clos, SPEED ouverte, SPEED tenue (admin et buzzer) et après la partie, démarrage, classement intermédiaire, image de la question annoncée, refus de chaque champ de son, de jingle et de média, son système et jingle, QCM (titre, choix, réponses, `ANSWERS_PENDING`, `all_answered`, fin du chrono, correction), SPEED (buzz, invalidation, remise en jeu, second buzz, validation), fin de partie, partie sans question (`NO_MORE_QUESTIONS`), trois reconnexions en cours de partie (média rejoué, QCM ouvert, SPEED tenue), trois refus de renouvellement (`TOKEN_MISMATCH`, `TOKEN_INVALID`, `TOKEN_EXPIRED`), deux renouvellements, avertissement et expiration des jetons de l'admin et d'un buzzer.
3. Une entrée par type, par destinataire et par forme (ensemble des clés de premier niveau, plus la valeur de `status` quand le message en a un : `game_state_sync`, `game_resumed`), la première reçue ; pour `error`, une entrée par code et par texte (`INVALID_MESSAGE` en a trois). Entrées triées : clients (ordre du fichier), puis admin, puis buzzers, dans l'ordre de réception. 84 entrées : 18 messages de clients, 35 reçus par l'admin, 31 par un buzzer. Le `buzzer_connected` que l'admin reçoit pour sa propre connexion, hors US-009 CA-27, est écarté (défaut connu de `DEBTS.md`, corrigé par un futur `fix(websocket)`) : la référence est l'arrivée d'un buzzer. Les messages que le CDC décrit et que le hub n'émet pas (`timer_tick`, #132) sont absents.
4. Les messages des clients sont écrits à la main dans le fichier, lus par le test et envoyés tels quels, ou avec un seul champ changé pour un autre cas (jeton des autres buzzers, champ refusé, seconde réponse) : le test n'écrit aucun message de client (`auth` passe par `authenticateWith` du support) ; un message de client du fichier que la partie n'envoie pas fait échouer le test. Le hub les accepte : chaque envoi attend la réponse que le CDC prescrit (pour `trigger_next_question`, le titre suivant).
5. Comparaison par `toMatchFileSnapshot` de Vitest : différence = rouge ; `npx vitest run src/websocket/protocol-messages.test.ts --update` réécrit les messages du hub et garde ceux des clients. La CI (`CI=true`) ne réécrit jamais (vérifié : fichier modifié, test rouge, fichier inchangé, avec et sans `CI`).
6. Garde d'exhaustivité : le test relève dans les sources de production (`src`, hors `*.test.ts` et `test-support`) les `type: "…"`, les `type: "error", code: …` (chaîne ou constante, dont le nom est la valeur), les `["…", UserRole.` et `.type ===` / `!==` `"…"` ; tout type ou code absent du fichier fait échouer. Les libellés de rôles (`admin`, `buzzer`, clés de `role-label.ts`) sont écartés par `toRoleLabel`. Douze cas synthétiques prouvent que la garde mord et ne mord pas à tort.
7. `assembled-hub.ts` (support de tests) prend deux options : `mediaBaseUrl` (URL absolue des médias et jingles, comme le hub réel) et `inspectToken` (jeton expiré ou invalide au renouvellement) ; `authenticateWith` envoie un message `auth` donné (`connectClient` l'utilise) ; l'expiration d'un jeton est lue sur l'horloge donnée. Défauts inchangés pour les autres tests (un jeton dure une heure).
8. Écartés : refactorer les constructeurs de messages en un module unique (production touchée, choix 1) ; un fichier par message ou un schéma JSON (lecture plus lourde côté ArduinoJson) ; un script npm de mise à jour (la commande Vitest suffit).

**Conséquences.**
- Une référence changée est un changement du protocole : la PR le dit et annonce une session dans quiz-live-angular et dans quiz-live-buzzer.
- Hors périmètre : codes de fermeture (`4001` à `4006`, `1011`) et consommation par les clients.
- `DEBTS.md` (zone websocket) : quatre dettes nouvelles (codes de fermeture absents, garde textuelle aveugle au destinataire, au texte des erreurs et aux formes non jouées, formes des chemins non joués, références pas encore lues par les clients) ; la dette du `buzzer_connected` de l'admin renvoie à #241.

## #242 — refactor(games): type the identifier of a game

*Identifiant d'une partie lu par le pilote (`PilotedGame.id`, `OpenQuestion.game_id`) ; prolonge les Value Objects de #235 et #236.*

**Contexte.** L'identifiant d'une partie circulait en `string` dans le pilote, au même titre que le `sub` d'un buzzer, l'id d'une question ou celui d'un quiz : le compilateur ne refusait pas l'un à la place de l'autre (`savedResultOf(gameId, questionId, …)`, `participantOfBuzzer(gameId, sub)`).

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; choix d'Olivier (2026-12-15) : 1, 2, 3 ci-dessous.
1. **Type marqué** (`src/games/game-id.ts`), équivalent d'un « strongly typed id » .NET : `type GameId = string & { readonly __brand: "GameId" }`, fait par `gameIdOf(value: string): GameId`, **sans contrôle** (la forme UUID est déjà jugée par la route et le service). Effacé à l'exécution : un `GameId` est une chaîne en lecture, aucune conversion vers JSON, SQL ou journaux.
2. **Périmètre : le pilote seulement.** `PilotedGame.id` ; le port `GamePilotRepository` (`transition`, `moveToQuestion`, `participantOfBuzzer`, `participantScores`, `savedResultOf`, `closeQuestion`) ; `GameMemory.forgetGame` ; les messages du pilote (`IgnoredMessage`, `BuzzOutcome`, `ClosedSpeedQuestion`, `CorrectedQuestion`, `OpenQuestion`, `GameState`, `IntermediateRankingOutcome`) ; `speedResultOf` ; `DefaultGamePilot`. Le `GameId` naît dans `sqlite-game-repository.ts` à la lecture d'une partie pilotée (`readPilotedGame`). Le CRUD (`Game`, `GameRepository`, `game-route.ts`, `default-game-service.ts`) et les journaux du WebSocket (`ws-event-reporter.interface.ts`, un `GameId` s'y affecte) gardent `string`.
3. **Frontières.** `DefaultGameService.deleteGame` convertit par `gameIdOf(id)` avant `forgetGame`, après le contrôle d'UUID. `transition`, déclarée par les deux ports, prend un `GameId` dans celui du pilote (son seul appelant y passe `game.id`) et une `string` dans celui du CRUD ; l'adaptateur la déclare `string` et satisfait les deux (tranché en session, au plus simple). Les méthodes propres au pilote sont déclarées `GameId` dans l'adaptateur.

- **Écartées** : une classe Value Object à la manière de `TimeLimit` (il faudrait la convertir à chaque sortie : JSON, SQL, journaux) ; une validation UUID dans `gameIdOf` (comportement nouveau, déjà fait à l'entrée) ; une marque par `unique symbol` (`declare const`) plutôt qu'une propriété fantôme (même effet pour le compilateur, une déclaration de plus) ; typer le CRUD dans la même PR (élargit le diff à la route, au service et à leurs tests).

Preuve : red `game-id.test.ts` (module absent ; tsc : module absent et `@ts-expect-error` inutilisé), green. Le test « une chaîne n'est pas un `GameId` » n'est prouvé que par `npx tsc --noEmit` (étape de CI) : mutant à la main `type GameId = string` → TS2578 (directive `@ts-expect-error` inutilisée) ; mutant `gameIdOf` qui rend une autre chaîne → test rouge. Refactor du pilote sous suite verte : les tests du pilote, de l'adaptateur et de la route WebSocket font leurs identifiants de partie par `gameIdOf`, aucune assertion changée. `npm run mutation:changed -- --base origin/main` : score 100 %, aucun survivant ni NoCoverage ni `TscAccepted` (`default-game-pilot.ts` 127 tués, `default-game-service.ts` 106, `sqlite-game-repository.ts` 69, `speed-result.ts` 15 ; le seul mutant de `game-id.ts`, corps vidé, est refusé par tsc). Pas de smoke test.

**Conséquences.**
- `DEBTS.md` (zone games/) : deux dettes nouvelles, le CRUD et les journaux en `string` (avec `transition` déclarée deux fois), les autres identifiants du pilote (`sub`, `question_id`, `quiz_id`) en `string`. Aucune dette soldée.
- À challenger : (a) le nom de la marque `__brand` et de la fabrique `gameIdOf` ; (b) `transition` typée différemment dans les deux ports ; (c) un test dont la preuve est le compilateur, pas Vitest.

## #243 — refactor(games): type the subject of a buzzer

*Sujet d'un buzzer lu par le pilote (`ParticipantScore.buzzer_sub`, `Buzz.sub`) ; prolonge #242.*

**Contexte.** Après #242, le `sub` d'un buzzer circulait encore en `string` dans le pilote : le compilateur ne refusait pas un id de partie, de question ou de quiz à sa place (`participantOfBuzzer(gameId, sub)`, `recordAnswer(sub, value)`), ni un `sub` à la place du `questionId` de `savedResultOf`.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; choix d'Olivier : 1, 2, 3 ci-dessous.
1. **Type marqué** (`src/games/buzzer-sub.ts`), sur le modèle de `game-id.ts` : `type BuzzerSub = string & { readonly __brand: "BuzzerSub" }`, fait par `buzzerSubOf(value: string): BuzzerSub`, **sans contrôle** (le sujet vient d'un JWT validé ou de la base). Effacé à l'exécution : aucune conversion vers JSON, SQL ou journaux.
2. **Périmètre : le pilote seulement** (« pilote seul »). `GamePilot` (`resumptionOf`, `replayOf`, `recordAnswer`, `buzz`) et `DefaultGamePilot` ; le port `GamePilotRepository` (`participantOfBuzzer`, `ParticipantScore.buzzer_sub: BuzzerSub | null`) ; les messages du pilote (`buzzer_sub` des résultats SPEED et MCQ, `invalidated_sub`, `invalidated_subs`) ; `SpeedQuestion` (`Buzz.sub`, `lock`, `hasInvalidated`, `lockedOn`) et par lui `speedResultOf`. `IgnoredMessage` ne porte pas de `sub`. Restent en `string` : `ConnectionRegistry` et ses clés (le registre sert aussi l'admin, un `BuzzerSub` y serait faux), `SystemSounds`, `sendToBuzzerOf`, `ConnectionSession.subject`, `SubjectExtractor`, `ParticipantResolver`, le JWT, `BuzzerAssignment.sub`, `ConnectedBuzzers`, `BuzzerUsernames.usernameOf`, les journaux et le CRUD des parties. Un `BuzzerSub` s'affecte à une `string` : les résultats du pilote passent au registre et aux sons sans conversion.
3. **Frontières.** Le `BuzzerSub` naît dans `sqlite-game-repository.ts` à la lecture de `GPA_BUZZER_SUB` (`participantScores`) ; dans `ws-route.ts` aux appels de `buzz` et `recordAnswer`, et dans `connection-session.ts` à l'appel du rejeu (`resumptionOf`, `replayOf`), une conversion par appel ; dans le pilote, à la lecture des buzzers connectés (`requiredParticipants`), puisque `ConnectedBuzzers` garde `string` (tranché en session, à challenger).

- **Écartées** : une classe Value Object (conversion à chaque sortie : JSON, SQL, registre, journaux) ; une validation dans `buzzerSubOf` (comportement nouveau) ; une marque par `unique symbol` (même effet, une déclaration de plus) ; typer le registre, les sons et la session (le registre range aussi l'admin) ; typer `ConnectedBuzzers` dans la même PR (élargit le diff à son adaptateur et à ses tests) ; convertir une fois dans `buzzerSubject()` de `ws-route.ts` (le `sub` des journaux et des sons deviendrait `BuzzerSub` sans le dire).

Preuve : red `buzzer-sub.test.ts` (module absent ; tsc : module absent et `@ts-expect-error` inutilisé), green. Le test « une chaîne n'est pas un `BuzzerSub` » n'est prouvé que par `npx tsc --noEmit` (étape de CI) : mutant à la main `type BuzzerSub = string` → TS2578 ; mutant `buzzerSubOf` qui rend une autre chaîne → test rouge. Refactor sous suite verte : les sujets donnés au pilote, à l'adaptateur et aux simulacres de la route WebSocket sont faits par `buzzerSubOf`, aucune assertion changée ; l'état de duplication des tests est inchangé. `npm run mutation:changed -- --base origin/main` : score 100 %, aucun survivant ni NoCoverage ni `TscAccepted` (`default-game-pilot.ts` 127 tués, `ws-route.ts` 202, `connection-session.ts` 117, `sqlite-game-repository.ts` 69, `speed-question.ts` 13 ; le reste refusé par tsc, dont les trois mutants de la condition de `participantScores` ; le seul mutant de `buzzer-sub.ts`, corps vidé, est refusé par tsc). Pas de smoke test.

**Conséquences.**
- `DEBTS.md` (zone games/) : une dette nouvelle (registre, sons, session WebSocket, authentification et journaux en `string`, cinq points de conversion) ; la dette « autres identifiants du pilote » de #242 est réduite à `question_id`, `quiz_id` et `QuestionResult.id`.
- À challenger : (a) le nom `buzzerSubOf` et la marque `__brand` ; (b) la conversion à la frontière WebSocket, au point d'appel du pilote, et celle du pilote sur `ConnectedBuzzers` ; (c) un test dont la preuve est le compilateur, pas Vitest.

## #244 — refactor(games): type the identifier of a question

*Identifiant d'une question lu par le pilote (`QuizQuestion.id`, `QuestionResult.question_id`, `savedResultOf`) ; prolonge #242 et #243.*

**Contexte.** Après #243, `savedResultOf(gameId, questionId, …)` acceptait encore un id de quiz ou de partie à la place du `questionId`.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; même modèle que #242 et #243, choisi par Olivier (« pilote seul », type marqué sans contrôle).
1. **Type marqué** (`src/games/question-id.ts`) : `type QuestionId = string & { readonly __brand: "QuestionId" }`, fait par `questionIdOf(value: string): QuestionId`, **sans contrôle** (l'id vient de la base). Effacé à l'exécution.
2. **Périmètre : le pilote seulement.** `QuizQuestion.id`, `QuestionResult.question_id`, `GamePilotRepository.savedResultOf`, `DefaultGamePilot.resultOf`. Restent en `string` : `Question.id`, `StoredQuestionLookup` (son `id` est redéclaré `string`), `QuizQuestionOrderLookup`, `Quiz.question_ids`, `QuestionAnswerLookup`, `QuestionUsage`, les médias et les journaux.
3. **Frontière.** Un seul point de conversion : `RepositoryQuizQuestions.questionAt` fait `questionIdOf(question.id)`. Le reste du pilote et l'adaptateur SQLite reçoivent un `QuestionId` sans conversion.

- **Écartées** : une classe Value Object ; une validation UUID dans `questionIdOf` ; typer `Question.id` et ses ports (élargit le diff au CRUD des questions, des quiz et des médias).

Preuve : red `question-id.test.ts` (module absent ; tsc : module absent et `@ts-expect-error` inutilisé), green. Le test « une chaîne n'est pas un `QuestionId` » n'est prouvé que par `npx tsc --noEmit` (étape de CI). Refactor sous suite verte : aucune assertion changée, les constantes de test sont faites par `questionIdOf`. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : une dette nouvelle (identifiant de question typé dans le pilote seulement) ; la dette « autres identifiants du pilote » est réduite à `quiz_id` et `QuestionResult.id`.
- À challenger : (a) `StoredQuestion` redéclare `id: string` pour rester satisfait par `QuestionRepository` ; (b) la conversion unique dans `RepositoryQuizQuestions`.

## #245 — refactor(games): type the identifier of a quiz

*Identifiant d'un quiz lu par le pilote (`PilotedGame.quiz_id`, `GameState.quiz_id`, `QuizQuestions`) ; prolonge #242, #243 et #244.*

**Contexte.** Après #244, `questionAt(quizId, …)` acceptait encore un id de partie ou de question à la place du `quizId`.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; même modèle que #242 à #244, choisi par Olivier (« pilote seul », type marqué sans contrôle).
1. **Type marqué** (`src/games/quiz-id.ts`) : `type QuizId = string & { readonly __brand: "QuizId" }`, fait par `quizIdOf(value: string): QuizId`, **sans contrôle** (l'id vient de la base). Effacé à l'exécution.
2. **Périmètre : le pilote seulement.** `PilotedGame.quiz_id`, `GameState.quiz_id`, `QuizQuestions.hasQuestionAt` et `questionAt`, leur implémentation `RepositoryQuizQuestions` et `DefaultGamePilot`. Restent en `string` : `Game.quiz_id`, `CreateGameInput`, `PatchGameInput`, `UpdateGameInput`, `StartedGame`, `GameRepository` (`deleteFinishedOf`, `hasActiveGameOf`), `QuizExistenceChecker`, `QuizSummaries`, `QuizQuestionOrderLookup`, les routes, les services du CRUD, `quizzes/` et les journaux.
3. **Frontière.** Un seul point de conversion de production : `quizIdOf(row.GAM_QUIZ_ID)` dans `readPilotedGame` (`sqlite-game-repository.ts`). `RepositoryQuizQuestions` passe le `QuizId` à `QuizQuestionOrderLookup.getById(string)` sans conversion (un `QuizId` est une `string`).

- **Écartées** : une classe Value Object ; une validation UUID dans `quizIdOf` ; typer `Game.quiz_id`, ses entrées et `GameRepository` (élargit le diff au CRUD des parties et aux quiz).

Preuve : red `quiz-id.test.ts` (module absent), green. Le test « une chaîne n'est pas un `QuizId` » n'est prouvé que par `npx tsc --noEmit` (étape de CI). Refactor sous suite verte : aucune assertion changée, les constantes et simulacres de test sont faits par `quizIdOf`. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : une dette nouvelle (identifiant de quiz typé dans le pilote seulement) ; la dette « autres identifiants du pilote » est réduite à `QuestionResult.id` et renommée en conséquence.
- À challenger : (a) un seul point de conversion, à la lecture SQLite de la partie pilotée ; (b) `QuizQuestionOrderLookup.getById(string)` reçoit un `QuizId` sans conversion, ce qui cache la frontière côté `quizzes/`.

## #246 — refactor(games): type the identifier of a question result

*Identifiant d'un résultat de question enregistré par le pilote (`QuestionResult.id`) ; prolonge #242 à #245 et solde la dette « autres identifiants du pilote ».*

**Contexte.** Après #245, `QuestionResult.id` était le dernier identifiant du pilote resté en `string` : il pouvait recevoir un id de partie, de question ou de quiz sans que le compilateur le voie.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; même modèle que #242 à #245, choisi par Olivier (« pilote seul », type marqué sans contrôle).
1. **Type marqué** (`src/games/question-result-id.ts`) : `type QuestionResultId = string & { readonly __brand: "QuestionResultId" }`, fait par `questionResultIdOf(value: string): QuestionResultId`, **sans contrôle** (l'id vient du générateur d'UUID du hub). Effacé à l'exécution.
2. **Périmètre.** `QuestionResult.id` (`game-pilot-repository.interface.ts`). Aucun CRUD ni journal ne porte cet id : rien d'autre ne reste en `string`.
3. **Frontière.** Un seul point de conversion de production : `DefaultGamePilot.resultOf` fait `questionResultIdOf(this.uuids.generate())`. L'adaptateur SQLite insère l'id sans conversion.

- **Écartées** : une classe Value Object ; une validation UUID dans `questionResultIdOf` ; typer `UuidGenerator.generate()` (partagé avec tout le hub).

Preuve : red `question-result-id.test.ts` (module absent), green. Le test « une chaîne n'est pas un `QuestionResultId` » n'est prouvé que par `npx tsc --noEmit` (étape de CI). Les fixtures de `sqlite-game-repository.test.ts` sont faites par `questionResultIdOf`, aucune assertion changée. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : la dette `QuestionResult.id` reste une `string` est supprimée (soldée) ; aucune dette nouvelle.
- À challenger : (a) un seul point de conversion, à la génération de l'id ; (b) le fichier n'a pas de mutant propre à tuer (comme `quiz-id.ts`).

## #247 — fix(websocket): log an exception thrown when a question timer ends

*Rappel du chrono d'une question QCM (`announceTimerEnd`) ; solde la dette de #132 ; même règle que #150 pour la SPEED.*

**Contexte.** Le rappel du chrono s'exécute dans le `Scheduler`, hors du gestionnaire de message qui ferme la socket en `1011`. Une exception du pilote (`expireQuestion`) ou d'un envoi y sortait non rattrapée, sans journal, alors que la SPEED (`closeSpeedQuestion`) la rattrape depuis #150.

**Décision** (choix d'Olivier, « rattraper et journaliser »). Comportement inchangé quand rien ne lève ; sinon `announceTimerEnd` rattrape l'exception et appelle `wsEventReporter.internalError(request.ip)`, comme `closeSpeedQuestion`. Rien d'autre n'est envoyé, aucune connexion n'est fermée. Si l'exception vient d'un envoi, le drapeau « expiré » est déjà posé : la partie reste `QUESTION_OPEN`, `trigger_correction` reste permis (CA-23).

- **Écartée** : isoler chaque destinataire dans `sendToBuzzersAnd` (un envoi qui lève n'empêcherait plus `timer_end` d'atteindre les autres buzzers) : touche tous les messages, session à part.

Preuve : red (test « pilote qui lève à l'expiration »), green ; mutation des lignes modifiées à 100 %. L'envoi qui lève n'a pas de test propre (même `catch` que le pilote).

**Conséquences.**
- `DEBTS.md` : la dette « le rappel du chrono n'a pas de garde d'exception » est supprimée (soldée).
- À challenger : (a) un envoi partiel (certains buzzers ont reçu `timer_end`, d'autres non) reste possible et n'est pas rejoué ; (b) aucun test n'exerce l'exception d'un envoi ; (c) si `expireQuestion` lève avant de poser le drapeau, la partie reste `QUESTION_OPEN`, le chrono est consommé, personne n'est prévenu et les réponses restent acceptées ; (d) pas de fermeture en `1011` (US-009 CA-24) : le chrono n'a pas de socket, comme la SPEED (#150) ; le CDC n'est pas amendé.


## #248 — fix(websocket): isolate each recipient of a broadcast

*Diffusion `sendToBuzzersAnd` (`ws-route.ts`) ; reprend l'option écartée de #247 ; réutilise `sendTo` de `buzzer-delivery.ts` (#196, #197).*

**Contexte.** `sendToBuzzersAnd` envoyait le message à chaque buzzer puis à l'admin dans une boucle sans garde : un `send` qui levait empêchait les destinataires suivants de le recevoir (`timer_end`, `question_media`, `buzz_locked`, `game_completed`, `intermediate_ranking`, `question_title`, `question_open`, `question_choices`, `buzz_unlocked`). #247 avait écarté « isoler chaque destinataire » (touche tous les messages, session à part) en notant qu'un troisième `try/catch` justifierait un refactor.

**Décision** (choix d'Olivier, « isoler chaque destinataire »).
1. **Isolement.** Chaque buzzer visé, puis la copie de l'admin, est envoyé séparément par `sendTo` (`buzzer-delivery.ts`, déjà utilisé par `SystemSounds` et `JinglePlayer`, exporté avec un destinataire `Recipient = { ws, username }` et le seul rapport `sendFailed`) : pas de nouveau `try/catch`. Un buzzer dont l'envoi lève n'empêche ni les autres buzzers ni l'admin ; l'envoi de l'admin n'empêche pas les buzzers (ils sont envoyés avant lui, comme avant). Rien n'est levé ni fermé.
2. **Journal.** Nouvel évènement `WsEventReporter.broadcastSendFailed({ message_type, username, error })` (`BROADCAST_SEND_FAILED`, `WARN`, sur le modèle de `soundSendFailed`) : `message_type` est le `type` du message, `username` celui du destinataire tel que le registre le connaît (pour l'admin, son propre `username`), `error` le message de l'erreur (texte de la valeur si ce n'est pas une `Error`).
3. **Compte.** `sendToBuzzersAnd` retourne le nombre de buzzers atteints, échecs exclus ; l'admin n'est pas compté, comme avant. `QUESTION_MEDIA_SENT.targets_reached` suit (US-016 CA-52 : « buzzers à qui le message est envoyé »).
4. **Destinataire admin.** `sendToBuzzersAnd` reçoit un `Recipient` et non plus une `WebSocket` : `registry.admin()` pour les rappels du chrono et `buzz_locked` ; la connexion courante (`socket` et `session.username`) pour les messages que l'admin a déclenchés. `sendSpeedResults` garde sa `WebSocket`.
5. **Périmètre.** Seul `sendToBuzzersAnd` change. Les envois à un seul destinataire (`sendToBuzzerOf`, `socket.send`, `registry.admin()?.ws.send` de `player_answered` et `all_answered`, `buzz_invalidated`, les résultats et le résumé) ne sont pas isolés.

- **Écartées** : rejouer le message manqué ; fermer la socket en `1011` ; un message d'erreur ou un évènement par destinataire ET par type ; isoler aussi les envois à un seul destinataire ; ajouter le `username` de l'admin au registre autrement que par `registry.admin()`.

Preuve : red `pino-ws-event-reporter.test.ts` (méthode absente), green ; red `ws-route.test.ts` (quatre tests, sockets dont `send` lève une fois : un buzzer qui lève à `timer_end` et à `question_media`, l'admin qui lève aux deux ; échecs constatés : messages manquants aux autres destinataires, évènement absent, socket du client fermée avant le `game_state_sync` pour le média), green. Mutation (Stryker, `src/websocket/ws-route.ts` lignes 56 à 72 et 90 à 108, `buzzer-delivery.ts`, `pino-ws-event-reporter.ts`) : aucun survivant ; les `CompileError` sont refusés aussi par `tsc` (rejoués avec `scripts/tsc-replay.mjs`). `ws-route.ts` entier n'a pas été muté (plus de dix minutes). Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : trois dettes nommées (message manqué non rejoué ; envois à un seul destinataire non isolés ; `expireQuestion` qui lève avant le drapeau) ; l'envoi partiel de #247 (a) est soldé pour les diffusions.
- CDC : aucun CA n'est contredit (US-011 CA-12 « à tous les buzzers », US-016 CA-52 « buzzers à qui le message est envoyé ») ; aucun CA ne décrit un envoi qui lève, l'évènement `BROADCAST_SEND_FAILED` n'est écrit dans aucune table de journal des US (constat reporté, pas de trou observable en partie jouée).
- `.jscpd.tests.baseline.json` : une empreinte remplacée (le simulacre du reporter de `server.test.ts` et `ws-route.test.ts`, retouché d'une ligne).
- À challenger : (a) un buzzer qui manque `timer_end` ou `question_media` ne le reçoit jamais (pas de rejeu) ; (b) l'admin d'un `registry.admin()` et celui de la connexion courante sont deux sources du `username` (identiques tant qu'un seul admin est enregistré) ; (c) `sendToBuzzersAnd` prend un `Recipient` alors que `sendSpeedResults` prend encore une `WebSocket` ; (d) pas de refactor séparé : `sendTo` est exporté avec un type plus étroit, sans duplication d'un `try/catch` ; (e) si `expireQuestion` lève avant de poser le drapeau (#247 c), rien n'a changé.


## #249 — refactor(games): type the identifiers of the games CRUD

*Identifiants d'une partie et de son quiz dans le CRUD des parties (`Game`, `StartedGame`, `GameRepository`) ; prolonge #242 et #245.*

**Contexte.** Après #242 et #245, le pilote lisait un `GameId` et un `QuizId`, mais `Game.id`, `Game.quiz_id` et le port `GameRepository` restaient en `string` : `transition` était déclarée deux fois (`GameId` côté pilote, `string` côté CRUD), et `deleteGame` convertissait par `gameIdOf` pour passer du CRUD au pilote.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; même modèle que #242 à #248, tranché en session (aucun cas nouveau : type marqué sans contrôle, effacé à l'exécution).
1. **Types.** `Game.id` et `StartedGame.id` sont des `GameId`, `Game.quiz_id` et `StartedGame.quiz_id` des `QuizId`. `GameRepository` lit, démarre, transitionne, renomme, remplace les participants et supprime par `GameId` ; `transition` n'est plus déclarée qu'avec un `GameId`.
2. **Frontières, quatre sites de conversion.** `DefaultGameService.validGameId` et `validQuizId` (après le contrôle d'UUID, qui reste dans le service) pour un id donné par un client ; `gameIdOf(uuidGenerator.generate())` pour une partie créée ; `identifiersOf` (`sqlite-game-repository.ts`) pour une ligne lue, commune à `toGame` et `readPilotedGame`. La conversion de `deleteGame` vers `forgetGame` disparaît.
3. **Ce qui reste en `string`.** L'API de `GameService` et la route HTTP (un id y est une valeur de client, jugée par le service), les corps `CreateGameInput`, `PatchGameInput`, `UpdateGameInput`, les journaux, et les ports de `quizzes/` (`QuizExistenceChecker`, `QuizSummaries`, `hasActiveGameOf`, `deleteFinishedOf`) : un `GameId` ou un `QuizId` s'y affecte.

- **Écartées** : `GameService` en `GameId` (la route devrait convertir, avec un second contrôle d'UUID ou sans lui) ; typer les ports de `quizzes/` dans la même PR (une session `refactor(quizzes)`).

Preuve : red `game-id.test.ts` et `quiz-id.test.ts` (cinq `@ts-expect-error` inutilisés pour `tsc --noEmit`, Vitest ne voit pas un type), green.

**Conséquences.**
- `DEBTS.md` : la dette « identifiant de partie typé dans le pilote seulement » (#242) est remplacée par une dette courte (`GameService`, route, journaux en `string`) ; celle du quiz (#245) est réduite aux corps de client et à `quizzes/`.
- À challenger : (a) `GameService` garde des `string` ; (b) `hasActiveGameOf` et `deleteFinishedOf` restent en `string` ; (c) tests dont la preuve est le compilateur.


## #250 — feat(websocket): make the WebSocket connection limit per IP configurable

*Plafond de tentatives de connexion WebSocket par minute et par adresse IP, réglable par `MAX_WS_CONNECTIONS_PER_MINUTE` (US-009, CA-26, code `4006`).*

**Contexte.** Le plafond de 15 tentatives par minute et par IP était une constante (`MAX_CONNECTIONS_PER_IP`) de `ws-connection-policy.ts`. Olivier veut le régler par l'environnement, sans changer le comportement quand rien n'est écrit.

**Décision.** Constats reportés d'office, tranchés avant la session (démarrage et configuration).
1. **Variable.** `MAX_WS_CONNECTIONS_PER_MINUTE` (nom choisi par Olivier), facultative, défaut `15`. Mêmes règles que `MAX_REQUESTS_PER_MINUTE` (#94) : entier de 1 à 2147483647, chiffres ASCII seulement, zéros en tête acceptés, chaîne vide et blancs seuls refusés. Même lecteur (`readBoundedInteger`) ; le message nomme la variable et la règle, sans reprendre la valeur.
2. **Refus au démarrage.** Code de sortie `1`, `Server starting failed: <cause>` (`exitWithStartupFailure`). Ordre dans `createServer` : `JWT_*`, `PORT`, `MAX_REQUESTS_PER_MINUTE`, `MAX_WS_CONNECTIONS_PER_MINUTE`, puis `SQLITE_DB_PATH` et la base ; une seule erreur rapportée.
3. **Injection.** `WsConnectionPolicy` reçoit son plafond par son constructeur, depuis `index.ts` ; fenêtre glissante de 60 secondes inchangée.
4. **Seed.** Il ne lit pas la variable (comme `MAX_REQUESTS_PER_MINUTE`, US-002 CA-10, #95) ; le CA-10 d'US-002 ne nomme que `MAX_REQUESTS_PER_MINUTE`, aucun test ni texte du seed n'est ajouté.

- **Écartées** : un nom préfixé `WS_` seul ou un plafond partagé avec `MAX_REQUESTS_PER_MINUTE` (la route `/ws` fixe sa propre limite, #96) ; un défaut dans le constructeur de `WsConnectionPolicy` (la valeur par défaut vit dans le lecteur, comme pour les requêtes).

Preuve : red/green du lecteur (`read-max-ws-connections-per-minute.test.ts`), de la politique, du démarrage sur processus réel (refus, ordre, 4e connexion fermée en `4006` avec un plafond de 3, 16e avec la variable absente) et de `.env.example`.

**Conséquences.**
- Docs : US-009 (CA-26, code `4006`, rate limiting), US-001 et US-003 (ordre des contrôles), `CONVENTIONS-TECHNIQUES.md` (tableau, ordre), `SECURITE-TRANSVERSALE.md`, `.env.example`.
- À challenger : (a) le seed n'a aucun test sur cette variable (le CA-10 d'US-002 ne la cite pas) ; (b) l'US-009 décrit `socket.destroy()` sans upgrade alors que le code ferme avec `4006` après l'upgrade (écart préexistant, non touché) ; (c) pas de test des guillemets, blancs et ` #` d'un `.env` pour cette variable (comme pour #94).


## #251 — refactor(quizzes): type the ports of the quizzes

*Identifiant de quiz dans les ports de `quizzes/` et dans les ports des parties sur un quiz ; prolonge #245 et #249.*

**Contexte.** Après #249, `Game.quiz_id` et le pilote portaient un `QuizId`, mais `QuizRepository`, `QuizGames`, `Quiz.id`, `GameRepository.hasActiveGameOf` et `deleteFinishedOf`, `QuizExistenceChecker`, `QuizSummaries` et `QuizQuestionOrderLookup` restaient en `string` : un identifiant de partie ou de question passait pour un quiz sans que le compilateur le dise.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; même modèle que #242 à #249, tranché en session (type marqué, sans contrôle, effacé à l'exécution).
1. **Déplacement.** `QuizId` et `quizIdOf` passent de `games/quiz-id.ts` à `quizzes/quiz-id.ts` : `games/` importait déjà `quizzes/`, jamais l'inverse ; le type suit son propriétaire.
2. **Types.** `Quiz.id`, `QuizRepository` (`delete`, `isNameTaken`, `getById`), `QuizGames` et `GameRepository` (`hasActiveGameOf`, `deleteFinishedOf`), `QuizExistenceChecker`, `QuizSummaries`, `QuizQuestionOrderLookup` prennent un `QuizId`.
3. **Frontières, conversions.** `DefaultQuizService.validQuizId` (après le contrôle d'UUID) et `quizIdOf(generate())` pour un quiz créé ; `SqliteQuizRepository.getById` pour une ligne lue ; `deleteQuiz` réutilise l'id du quiz lu (`quiz.id`) et ne reconvertit pas.
4. **Ce qui reste en `string`.** `QuizService` et la route (valeur de client), `CreatedQuiz.id`, `QuizListItem.id`, les corps de client et les journaux.

- **Écartées** : garder `QuizId` dans `games/` (`quizzes/` aurait importé `games/`, sens inverse de l'existant) ; typer `CreatedQuiz` et `QuizListItem` (réponses sérialisées, aucune confusion possible côté hub ; dette).

Preuve : red de `quiz-id.test.ts` (onze `@ts-expect-error` inutilisés pour `tsc --noEmit`, Vitest ne voit pas un type), green ; mutation à 100 % sur `default-quiz-service.ts`, `sqlite-quiz-repository.ts` et les deux adaptateurs de `games/`.

**Conséquences.**
- `DEBTS.md` : la dette #245/#249 est réécrite (corps de client, `QuizService`, réponses, journaux) avec la liste des cinq points de conversion.
- À challenger : (a) `QuizId` déplacé de `games/` vers `quizzes/` (dix-sept imports touchés) ; (b) `getById` de `SqliteQuizRepository` relit l'`id` en `string` avant de le convertir ; (c) tests dont la preuve est le compilateur ; (d) `quizzes/quiz-id.test.ts` importe sept fichiers de `games/` pour prouver les ports des deux dossiers (toléré par `layers`).

## #252 — refactor(quizzes): type the identifiers of the quiz answers

*Identifiant de quiz dans les réponses de `QuizService` ; prolonge #251.*

**Contexte.** Après #251, les ports de `quizzes/` portaient un `QuizId`, mais `CreatedQuiz.id` et `QuizListItem.id`, rendus par `QuizService`, restaient en `string`.

**Décision.** Comportement observable inchangé (HTTP, SQLite, journaux) ; même modèle que #251.
1. **Types.** `CreatedQuiz.id` et `QuizListItem.id` sont des `QuizId`. `DefaultQuizService.summarise` n'a rien à convertir : il lit `quiz.id`, déjà typé.
2. **Conversion.** `SqliteQuizRepository.getAll` convertit l'`id` de chaque ligne par `quizIdOf` (sixième point, avec `getById`).
3. **Ce qui reste en `string`.** Les paramètres `id` de `QuizService` (`updateQuiz`, `deleteQuiz`, `getQuizById`) : valeur de client que le service juge UUID avant de la convertir ; les typer exigerait de déplacer ce jugement dans la route (GET et DELETE ne l'y ont pas), ce qui change la frontière. Corps de client et journaux : inchangés.

- **Écartées** : typer les paramètres de `QuizService` en déplaçant `validQuizId` dans la route (frontière différente, route et service à réécrire, hors d'un refactor de types) ; convertir dans `summarise` (inutile, l'id est déjà un `QuizId`).

Preuve : red de `quiz-id.test.ts` (deux `@ts-expect-error` inutilisés pour `tsc --noEmit`), green ; mutation à 100 % sur `sqlite-quiz-repository.ts` et `default-quiz-service.ts`.

**Conséquences.**
- `DEBTS.md` : la dette #245/#249/#251 est réécrite (paramètres de `QuizService`, corps de client, journaux) ; six points de conversion.
- À challenger : (a) paramètres de `QuizService` laissés en `string` (la cible disait « typer `QuizService` ») ; (b) `getAll` relit l'`id` en `string` avant de le convertir.

## #253 — refactor(questions): type the identifier of a question

*Identifiant de question dans `questions/`, `quizzes/` et les ports des parties ; prolonge #244 et suit le modèle de #251 et #252.*

**Contexte.** Après #244, seul le pilote lisait un `QuestionId` : `BaseQuestion.id`, `QuestionRepository`, `Quiz.question_ids`, `QuizQuestionOrderLookup`, `QuestionAnswerLookup`, `QuizQuestionLookup`, `QuestionUsage` et `QuestionExistenceChecker` restaient en `string`, et un identifiant de quiz, de partie ou de thème passait pour une question sans que le compilateur le dise. `repository-quiz-questions.ts` convertissait seul, à la frontière du pilote.

**Décision.** Comportement observable inchangé (HTTP, SQLite, journaux) ; même modèle que #251 et #252 (type marqué, sans contrôle, effacé à l'exécution).
1. **Déplacement.** `QuestionId` et `questionIdOf` passent de `games/question-id.ts` à `questions/question-id.ts` : `games/` importe déjà `questions/`, jamais l'inverse ; le type suit son propriétaire (comme `QuizId`, #251). `npm run layers` reste vert.
2. **Types.** `BaseQuestion.id`, `QuestionRepository` (`getById`, `delete`), `Quiz.question_ids`, `QuizQuestionOrderLookup`, `StoredQuestionLookup` (`getById` et son `id`), `QuestionAnswerLookup` et `GameRepository.hasAnswerFor`, `QuizQuestionLookup`, `QuestionUsage`, `QuestionExistenceChecker` prennent ou rendent un `QuestionId`.
3. **Conversions, six points.** `DefaultQuestionService` (`questionIdOf(generate())` à la création, et `getExistingQuestion` pour l'`id` du client, jugé UUID par la route), `DefaultQuizService.validQuestionIds` (les `question_ids` du client, une fois jugés), `DefaultMediaService.getExistingQuestion` (l'`id` du client, qui lit le dépôt typé), `SqliteQuestionRepository.rowToQuestion` et `SqliteQuizRepository.getById` (lignes lues). Le point de `repository-quiz-questions.ts` disparaît : `question.id` est déjà typé. `deleteQuestion` réutilise `question.id` et ne reconvertit pas.
4. **Ce qui reste en `string`.** Les `id` de `QuestionService` et des routes (valeur de client), `CreateQuizInput.question_ids`, `MediaService`, `MediaReporter` et les journaux.

- **Écartées** : garder `QuestionId` dans `games/` (sens inverse de l'existant) ; ajouter une garde d'UUID dans `QuestionService` pour typer ses paramètres (la route juge déjà ; frontière à réécrire, hors d'un refactor de types) ; typer `MediaService` (hors du périmètre décidé ; son `getExistingQuestion` convertit seul, faute de pouvoir lire le dépôt typé autrement).

Preuve : red de `question-id.test.ts` (dix `@ts-expect-error` inutilisés pour `tsc --noEmit`, Vitest ne voit pas un type), green ; mutation à 100 % sur les fichiers de production modifiés (`mutation:changed`, 1318 mutants, aucun survivant).

**Conséquences.**
- `DEBTS.md` : la dette #244 est supprimée ; une dette #253 nomme ce qui reste en `string` et les six points de conversion.
- `.jscpd.tests.baseline.json` : treize empreintes remplacées par treize, sans changer le compte (231), les blocs de `default-question-service.test.ts` ayant bougé.
- À challenger : (a) `DefaultQuestionService` et `DefaultMediaService` convertissent l'`id` du client sans garde d'UUID propre (la route le juge) ; (b) `DefaultMediaService` convertit aussi, bien que les médias restent en `string` ; (c) `QuestionId` déplacé de `games/` vers `questions/` ; (d) tests dont la preuve est le compilateur ; (e) `question-id.test.ts` importe des ports de `quizzes/` et de `games/` (toléré par `layers`).

## #254 — refactor(quizzes): type the id parameters of the quiz service

*Frontière du jugement d'UUID des quiz ; solde la dette nommée par #252 (valeur de client jugée UUID par le service).*

**Contexte.** `QuizService` recevait l'`id` du client en `string` et le jugeait UUID (`validQuizId`) avant de le convertir en `QuizId`.

**Décision.** Comportement observable inchangé (statuts, corps, ordre des refus).
1. **La route juge.** `GET` et `DELETE /api/v1/quizzes/:id` refusent un `:id` mal formé par `400 INVALID_UUID` avant d'appeler le service ; le `PUT` le jugeait déjà (rang 4, #179). La route convertit par `quizIdOf` après son contrôle.
2. **Le service reçoit un `QuizId`.** `getQuizById`, `updateQuiz` et `deleteQuiz` ; `validQuizId` disparaît. Le contrôle des `question_ids` reste au service (corps de client).
3. **Tests.** Les refus d'`id` mal formé du service passent à la route (service jamais appelé).

Preuve : red (route, service appelé à tort), green ; mutation à 100 % sur les fichiers de production modifiés.

**Conséquences.**
- `DEBTS.md` : la dette #245/#249/#251/#252 est réécrite (le service n'y figure plus).
- À challenger : `QuizService` n'a plus de garde d'UUID propre ; un autre appelant que la route devrait juger lui-même.

## #255 — chore(deps): move ws to the production dependencies

*Solde la dette « `ws` et `jscpd` en `devDependencies` » (décision #111, passage production de knip).*

**Contexte.** `ws` est importé par 8 fichiers de production de `src/websocket/` (knip `--production --strict` en signale 8, la dette en citait 3) mais déclaré en `devDependencies`. Sonde du 2026-12-16 (Node 26.15, copie de `package.json` et du lockfile) : `npm ci --omit=dev` installe pourtant `ws` 8.23.0, **tirée par `@fastify/websocket`**. La dette disait « un `npm ci --omit=dev` casserait le hub » : c'est inexact pour `ws` ; le défaut réel est une dépendance directe non déclarée (sa version dépend d'un paquet tiers, un `@fastify/websocket` qui en changerait casserait l'import sans signal). Ce qui casse bien après `--omit=dev` est `tsx` (dette ajoutée).

**Décision.**
1. `ws` passe en `dependencies` (`^8.23.0`, inchangée) ; le lockfile ne change que l'entrée racine.
2. `jscpd` reste en `devDependencies` : il n'est importé que par `scripts/duplication-guard.mjs`, outil de CI sans effet sur le hub.
3. Garde : un test de `src/knip-production.test.ts` exige que tout paquet importé par un `.ts` de production soit en `dependencies`.

Comportement observable inchangé. Preuve : `red:` (échoue sur `ws`), `green:` ; `knip:production` et `knip` verts.

**Conséquences.**
- `DEBTS.md` : dette retirée ; `--strict` réécrite (ne signale plus que `jscpd`) ; deux dettes ajoutées (`tsx`, portée de la garde).
- À challenger : le commit est un `chore(deps)` malgré un test ajouté (la garde du manifeste, pas de code de production) ; `jscpd` laissé en dev.

## #256 — refactor(common): refuse a text/plain body from one place

*Solde la dette « `removeContentTypeParser('text/plain')` écrit sous trois formes ».*

**Contexte.** Le retrait du parseur `text/plain` (sans lui, Fastify lit le corps en chaîne et la route répond `400` au lieu du `415` du CDC : thèmes CA-8 et CA-26, questions CA-41 décision #18, tokens CA-7) était écrit cinq fois : plugin entier (`quizzes/`, `authentication/`, `games/`, `questions/`) ou instance encapsulée des écritures (`themes/`).

**Décision.** Comportement observable inchangé.
1. **Une fonction appelée par route.** `removeTextPlainParser(plugin)` dans `src/common/remove-text-plain-parser.ts`, de la même forme que `ignoreRequestBody` ; chaque route l'appelle sur sa portée actuelle (`app` pour quatre, l'`instance` des écritures pour les thèmes). Le choix « instance ou plugin entier » que la dette posait reste à la route, qui connaît ses méthodes sans corps.
2. **Hors périmètre.** Le mécanisme propre au `DELETE` des thèmes (hook `onRequest` et parseur `*`) et celui des questions ne bougent pas.

Preuve : test propre à la fonction (`red:` sur un stub inerte, `green:`), mutation à 100 % sur le nouveau fichier ; les tests de routes existants sont le filet.

**Conséquences.**
- `DEBTS.md` : la dette est supprimée.
- À challenger : une 6ᵉ route d'écriture doit penser à appeler la fonction ; rien ne le garantit (ni plugin commun, ni test d'ensemble).

## #257 — fix(websocket): cancel the timers of a replaced socket

*Solde la dette « Les timers d'une socket remplacée en `4004` dont le pair est mort tournent jusqu'à l'événement `close` » (#164, #171, #173).*

**Contexte.** Un buzzer ou un admin remplacé est fermé en `4004`, mais ses timers (heartbeat, avertissement et expiration du jeton) ne s'arrêtaient qu'à l'événement `close` de sa socket. Si le pair est mort, cet événement n'arrive qu'à l'abandon de la fermeture : le heartbeat pouvait journaliser un `WEBSOCKET_HEARTBEAT_TIMEOUT` pour un buzzer déjà revenu.

**Décision.** Comportement observable inchangé pour un pair vivant.
1. **Arrêt au remplacement.** Le registre garde, avec chaque connexion, un `release` optionnel fourni par sa session ; la session qui en remplace une l'appelle avant d'envoyer la fermeture `4004`, pour les deux chemins (second buzzer du même sujet, second admin).
2. **Arrêt unique.** Les trois poignées sont oubliées dès qu'elles sont annulées : le `close` qui suit n'annule pas une seconde fois.

Preuve : six cas de `ws-route.test.ts` (trois timers, deux chemins) avec un client dont la lecture est suspendue ; rouge (aucune annulation) puis vert ; mutation à 100 % sur les fichiers modifiés.

**Conséquences.**
- `DEBTS.md` : la dette est supprimée.
- Hors périmètre : l'`auth_refresh` d'une socket remplacée, déjà couvert par la garde `OPEN` (dette séparée).

## #258 — feat(questions): filter the questions by theme and type

*US-006 CA-1, CA-2, CA-7 (combinaison `theme_id` + `type`), CA-8 et CA-9, première PR d'un lot de deux. Applique #54 et #125 ; #1 à #257 ne sont pas modifiées.*

**Contexte.** `DEBTS.md` plaçait US-006 après les trous d'US-004 et l'audit d'US-005 (« Réouverture : fin du jalon, avant US-006 »). Le CDC d'US-006 ne dit pas ce que compte `total` d'une liste filtrée, ce que valent un `theme_id` mal formé, vide ou répété, ni un `type` vide ou répété, ni l'ordre entre une pagination et un filtre tous deux invalides. Aucun de ces cas n'est joué : ni le maître du jeu ni un buzzer ne lisent la liste des questions.

**Décision.**
1. **Ordre et lot (choix d'Olivier, 2026-12-17).** US-006 est lancée avant les trous d'US-004 et d'US-005, qui restent en dette non bloquante. Elle est livrée en deux PR : celle-ci (`theme_id`, `type`), puis `feat(questions): filter the questions by level, time limit and points` (CA-3 à 7, 10 à 12, sans smoke test).
2. **CA-18 retiré** (critère de couverture, #54), avec le bandeau « Exigence de couverture » ; la numérotation des autres CA est conservée.
3. **Constats reportés d'office** (choix d'Olivier : hors partie jouée), écrits dans la section « Filtrage — constats reportés » d'US-006 :
   1. `total` (et les champs de pagination) compte les questions filtrées, pas toutes les questions.
   2. `theme_id` mal formé (pas un UUID), vide (`?theme_id=`) ou répété (`?theme_id=a&theme_id=b`) → `400 INVALID_FILTER` ; même règle pour `type` vide ou répété.
   3. Paramètre inconnu ignoré (déjà dit par l'US).
   4. Pagination invalide jugée avant les filtres : `INVALID_PAGINATION` l'emporte sur `INVALID_FILTER`.
   5. Validation des filtres avant toute requête de liste ; l'existence du thème se vérifie par le `ThemeExistenceChecker` déjà employé par la création et la modification d'une question.
4. **Découpage (choix de l'agent, non observable).** La route passe toute la query au service, après `sendPage` (constat 4) ; `readQuestionFilter` (`questions/`) lit les filtres connus et lève `InvalidFilterError` (constat 5, SRP demandé par la spec) ; le dépôt reçoit un `QuestionFilter` validé et écrit une seule clause `WHERE` (conditions en ET) pour `getAll` et `count` (constat 1). La route de liste traduit `InvalidFilterError` en `400 INVALID_FILTER` (`Invalid filter parameters.`, `error-codes.md`) avant le `sendError` partagé. Contrairement au filtre `?name=` des quiz (#125), lu à la route (`readName`, `quiz-route.ts`), le filtre des questions se lit au service : la route n'a pas le `ThemeExistenceChecker`, et lire la forme à la route aurait coupé la règle de `theme_id` en deux (forme à la route, existence au service). La pagination reste celle de `sendPage`, inchangée pour thèmes, quiz, sons et parties.

**Conséquences.**
- `DEBTS.md` : la ligne US-006 ne garde que CA-3 à 6, 10 à 12 et la partie de CA-7 sur ces champs ; US-006 sort de la ligne des CA de couverture ; la condition de réouverture des trous d'US-004 et d'US-005 est réécrite.
- Hors périmètre : `level`, `level_min`/`level_max`, `time_limit_min`/`time_limit_max`, `points_min`/`points_max` sont encore ignorés comme des paramètres inconnus (`?level=7` répond toute la liste jusqu'à la seconde PR).

## #259 — fix(websocket): announce a connection fully before its token deadlines

*Solde les dettes « Deux échéances du jeton au même instant : ordre non dit par le CDC » (#173) et « L'ordre de `token_expiring_soon` avec `game_state_sync` et `game_resumed` n'est pas dit par le CDC » (#171). Applique #173 point 6 ; #1 à #258 ne sont pas modifiées.*

**Contexte.** `announce()` démarrait les timers du jeton avant `game_state_sync`, les rejeux et `buzzer_connected`. Un jeton déjà expiré à l'annonce (expiré pendant la résolution du participant, ex. `JWT_EXPIRATION=1`) exécute ses échéances de façon synchrone : `token_expiring_soon`, `token_expired` et la fermeture `4002` partaient avant le reste, perdu sur la socket qui se ferme.

**Décision** (Olivier a choisi le cadrage « fix direct, CDC écrit dans la PR » ; l'ordre « annonce complète puis échéances » (option A) est la recommandation de l'agent, non confirmée explicitement par Olivier : à challenger).
1. **Annonce complète d'abord.** `auth_success`, `game_state_sync` (admin) ou `game_resumed` et rejeux (buzzer), `buzzer_connected` à l'admin, journal `authenticated`, puis les timers du jeton. Ordre observable d'un jeton expiré : `auth_success`, [`game_state_sync` | `game_resumed` + rejeux], `token_expiring_soon`, `token_expired`, `4002`.
2. **Inchangés.** Le chemin `auth_refresh`, le heartbeat (CA-19), toute connexion dont le jeton n'est pas à l'échéance.
3. **Écartés.** (A) retenue : annonce puis échéances. (B) supprimer `token_expiring_soon` pour un jeton déjà expiré : écarté. (C) refuser l'authentification sans `auth_success` : écarté, le client ne saurait pas qu'il s'est authentifié.

Preuve : cas de `ws-route.test.ts` (admin avec `game_state_sync`, buzzer avec `game_resumed` et rejeux, jeton expiré) rouges puis verts ; un cas né vert (`spec:`) fige que le journal `authenticated` précède les échéances, un jeton expiré et un admin connecté ; un cas pour un jeton à 300 s non expiré avec `game_state_sync`. Résultat Stryker sur `connection-session.ts` : voir le corps de la PR.

**À challenger.** Le choix d'ordre (A), recommandation de l'agent, n'a pas été confirmé explicitement par Olivier ; un client qui reçoit `token_expiring_soon` et `token_expired` juste après son annonce reconnecte avec un login frais (inchangé).

**Conséquences.**
- `DEBTS.md` : les deux dettes sont supprimées.
- `docs/specs/US-021-token-refresh.md` : la règle est livrée, les constats (1) de #171 et #173 y renvoient.

## #260 — docs(specs): settle the auth_refresh of a replaced socket

*Solde la dette « L'`auth_refresh` d'une socket remplacée en `4004`, pas encore fermée, n'est ignoré par aucun test » (#172, #173). Précise US-021 (CA-23, CA-24) ; #1 à #259 ne sont pas modifiées.*

**Contexte.** La garde `OPEN` de `ConnectionSession.refresh` (#173) ignore un `auth_refresh` lu sur une connexion qui se ferme. Elle n'était prouvée que pour l'expiration du jeton. Le CDC ne disait rien du remplacement en `4004`, ni de l'`auth_refresh` lu tant que la nouvelle connexion n'est pas enregistrée.

**Décision** (choix d'Olivier, 2026-12-17, sur les recommandations de l'agent).
1. **Socket déjà remplacée (CA-23).** Ignoré en silence : ni `auth_success`, ni journal, ni timer ; la nouvelle connexion n'est pas touchée. Même règle que l'expiration. Un `messageIgnored` et une erreur avant fermeture sont écartés (aucun client ne lit cette socket).
2. **Remplaçant pas encore enregistré (CA-24).** L'ancienne connexion reste la session vivante : son `auth_refresh` est traité normalement ; la `4004` qui suit annule ses timers (#257). Écarté : un état « remplaçant en cours d'authentification » partagé entre sessions, pour une course de quelques millisecondes.
3. **Test dans la même PR** (choix d'Olivier) : la règle est déjà celle du code.

Preuve : quatre cas de `ws-route.test.ts` (CA-23 et CA-24, un buzzer et un admin), clients lus suspendus par `pause()` pour CA-23 et résolution du participant différée pour CA-24 ; nés verts ; CA-23 rougit (2 cas sur 2) sans la garde `OPEN` de `refresh`.

**Conséquences.**
- `DEBTS.md` : la dette est supprimée.
- Code de production inchangé.

## #261 — chore(ci): review every pull request against the Buzz'O'Live grid

*Hors US. Essai sur le hub seul ; Angular et firmware suivent si l'essai convainc, une session par dépôt.*

**Contexte.** La revue indépendante était lancée par la session de code elle-même, et sautée sur les petites PR (docs, dettes). Olivier veut une revue au niveau de la PR, systématique, même pour une PR de docs.

**Décision** (choix d'Olivier, 2026-12-17, sur les recommandations de l'agent sauf le modèle).
1. **Workflow maison** `.github/workflows/review.yml` avec `anthropics/claude-code-action@v1`, sur `opened`, `synchronize`, `reopened`, `ready_for_review` des PR vers `main`, brouillons et Dependabot exclus. Écarté : « Code Review » géré par Anthropic, réservé aux offres Team et Enterprise (<https://code.claude.com/docs/en/code-review>).
2. **Authentification par l'abonnement Claude d'Olivier** : secret `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`). Écartée : une clé API facturée à l'usage.
3. **La grille Buzz'O'Live** (`.claude/REVIEW.md`, tirée de la section 6 du standard de rigueur) plutôt que le plugin `code-review` officiel, qui ne cherche que les bugs et saute les PR qu'il juge triviales.
4. **Informative**, comme Sonar (#112) : le job ne rougit que si la revue n'a pas pu tourner.
5. **Modèle Sonnet 5.5** (choix d'Olivier ; l'agent recommandait Opus 5.5).
- **Grille lue sur la base.** L'action restaure `.claude/` et `CLAUDE.md` depuis la branche de base avant de lancer Claude (<https://github.com/anthropics/claude-code-action/blob/main/docs/security.md>) : une PR ne peut pas assouplir sa propre revue.
- **Outils en liste stricte** (`--permission-mode default`) : lecture du dépôt, `gh pr view`, `gh pr diff`, `gh pr comment`, `git log/show/diff`, commentaire en ligne. Aucun `npm` ni script : la CI fait foi pour les sorties.

**Conséquences.**
- `CLAUDE.md` : section « Revue automatique des PR ».
- `docs/method/WORKFLOW.md` (copie identique dans chaque dépôt) n'est pas modifié tant que l'essai n'est pas étendu.

## #262 — fix(websocket): log each game state sync sent

*Précise US-019 (CA-24) ; #1 à #261 ne sont pas modifiées. Lève le constat C-g de #162 (« pas de journal `GAME_STATE_SYNC_SENT` »).*

**Contexte.** CA-24 avait été repoussé avec US-022 (#166). Le journal pino du hub existe depuis (`PinoWsEventReporter`) ; le smoke d'Angular #240 (A19) a constaté l'absence de la ligne. Demande de la session de coordination du 2026-12-17.

**Décision** (constats reportés d'office : aucun comportement joué n'est touché, un journal n'est lu par aucun client).
1. **Un journal par `game_state_sync` envoyé qui nomme une partie** : `INFO GAME_STATE_SYNC_SENT` avec `game_id` et `status`, écrit une fois l'envoi fait (l'ordre n'est figé par aucun test : aucun CA ne l'exige). Un seul point d'envoi (`sendGameState` de `ws-route.ts`) couvre l'authentification de l'admin et `request_game_state`.
2. **Admin et buzzer** : la même ligne, sans champ de plus (CA-24 ne demande que `game_id` et `status`) ; le destinataire n'est pas journalisé.
3. **Sans partie** (aucune partie en cours, ou `PENDING`, CA-15 : le pilote rend alors `undefined`, seul cas que la route voit) : aucun journal, faute de `game_id` et de `status` à y mettre.
4. **Écarté** : un journal de la réponse sans partie avec des champs nuls (CA-24 les exige) ; l'identité du destinataire (non demandée, YAGNI).

Preuve : un cas de `pino-ws-event-reporter.test.ts` (forme de la ligne) ; deux cas de `ws-route.test.ts` (admin et buzzer journalisés, sans partie rien) ; le second est né vert et garde l'absence de journal sans partie.

**Conséquences.**
- `WsEventReporter` gagne `gameStateSyncSent` ; les doublures de test et `assembled-hub.ts` aussi.
- `DEBTS.md` : CA-24 n'y figure plus comme repoussé ; CA-25 reste.

## #263 — fix(websocket): log each game resumption sent

*Précise US-019 (CA-25) ; #1 à #262 ne sont pas modifiées. Prolonge #262 (même mécanisme : `WsEventReporter`).*

**Contexte.** CA-25 avait été repoussé avec US-022 (#166) ; #262 a livré CA-24 et laissé CA-25 pour la cible suivante. Demande de la session de coordination du 2026-12-17.

**Décision** (constats reportés d'office : aucun comportement joué n'est touché, un journal n'est lu par aucun client).
1. **Un journal par `game_resumed` envoyé** : `INFO GAME_RESUMED_SENT` avec `game_id` et `username`, écrit juste après l'envoi de `game_resumed` et avant le rejeu (l'ordre avec l'envoi n'est figé par aucun test : aucun CA ne l'exige).
2. **`username`** est celui du buzzer qui s'authentifie, tel que le registre le connaît ; un buzzer sans siège est journalisé aussi (CA-17, #163).
3. **Rien** quand le pilote n'a rien à dire (aucune partie active, ou `PENDING`), pour l'admin, pour un `auth_refresh` (US-021 CA-11) ni pour un buzzer refusé (`4005`) : aucun `game_resumed` n'est envoyé.
4. **Le `game_id` vient du pilote** : `resumptionOf` rend `{ game_id, resumption }` (choix d'Olivier, carte du 2026-12-17) ; seul `resumption` part sur le fil, le message `game_resumed` est inchangé. Écartés : une méthode `activeGameId()` (deux lectures par connexion) ; un `game_id` dans `GameResumption` (risque de fuite sur le fil).
5. **Écarté** : un journal du rejeu (`question_title`, `question_media`…), non demandé par CA-25.

Preuve : un cas de `pino-ws-event-reporter.test.ts` (forme de la ligne) ; trois cas nouveaux de `ws-route.test.ts` (journal avec `game_id` du pilote et `username` ; rien sans partie ; une fois, ni pour l'admin ni au renouvellement) et le test du serveur plein complété (rien pour un buzzer refusé) ; les quatre derniers sont nés verts ; `default-game-pilot.test.ts` (le pilote nomme la partie, à part).

**Conséquences.**
- `WsEventReporter` gagne `gameResumedSent` ; les doublures de test et `assembled-hub.ts` aussi ; `GamePilot.resumptionOf` change de forme de retour.
- `DEBTS.md` : CA-25 n'y figure plus comme repoussé ; reste l'ordre « journal écrit une fois l'envoi fait », non figé.

## #264 — refactor(games): type the subject of a connected buzzer

*Prolonge #243 (suite nommée dans `DEBTS.md`) ; #1 à #263 ne sont pas modifiées.*

**Contexte.** Après #243, le port `ConnectedBuzzers` et l'affectation `BuzzerAssignment` gardaient un `sub` en `string` : le pilote convertissait le sujet de chaque buzzer connecté (`requiredParticipants`), et le service passait au dépôt une affectation que le compilateur ne distinguait pas d'un autre identifiant.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; périmètre choisi par Olivier.
1. **Typés en `BuzzerSub`** : `ConnectedBuzzer.sub` (`connected-buzzers.interface.ts`) et `BuzzerAssignment.sub` (`buzzer-assignment.interface.ts`).
2. **Conversion à la frontière du registre** : `ConnectionRegistryConnectedBuzzers` fait le `BuzzerSub` par `buzzerSubOf` ; le pilote ne convertit plus. Le compte des points de conversion reste cinq (le pilote sort, l'adaptateur entre).
3. **Sans cast ailleurs** : `DefaultGameService.start` passe `buzzer.sub` du buzzer connecté à l'affectation, et `SqliteGameRepository.start` écrit `assignment.sub` en SQL, sans changement de code.
4. **Restent en `string`** : le registre WebSocket, la session WebSocket (dont son sujet, dette #138), l'authentification, les sons et les journaux.

- **Écartés** : convertir dans le registre (il range aussi l'admin, #243) ; un type de retour propre à l'adaptateur (le port suffit) ; un test de type dans un fichier à part (le test de `BuzzerSub` porte déjà ceux du type, sur le modèle de `quiz-id.test.ts`).

Preuve : red `buzzer-sub.test.ts` (deux `@ts-expect-error` inutilisés, TS2578 ; Vitest vert : la preuve est `npx tsc --noEmit`), green (interfaces, adaptateur, doublures de `default-game-pilot.test.ts`, `default-game-service.test.ts` et `sqlite-game-repository.test.ts` faites par `buzzerSubOf`, aucune assertion changée), refactor (conversion retirée du pilote). `npm run mutation:changed -- --base main` : « No surviving mutant in the changed files » (`default-game-pilot.ts` 127 tués, 417 refusés par tsc ; `connection-registry-connected-buzzers.ts` 1 tué, 4 refusés par tsc ; aucun `TscAccepted`). Pas de smoke test.

**Conséquences.**
- `DEBTS.md` (zone games/) : la dette #243 ne nomme plus que la suite `refactor(websocket)` ; le pilote n'y est plus un point de conversion, l'adaptateur du registre l'est.
- À challenger : (a) la conversion dans l'adaptateur plutôt qu'au registre ; (b) le test de type ajouté à `buzzer-sub.test.ts`.

## #265 — fix(pagination): refuse a page beyond the largest safe integer

**Contexte.** `?page=9223372036854775808` ou plus passait la regex de `isWrittenPaginationNumber` (chiffres seulement, décision #13) et faisait lever `SQLITE_MISMATCH` au dépôt : un `500` au corps natif au lieu d'un refus propre (dettes « `page` géante » des thèmes et des quiz). `sendPage` borne `limit` (CA-16) mais pas `page`.

**Décision (Olivier, 2026-12-18).** `400 INVALID_PAGINATION`, corps standard, service non appelé, pour toute `page` supérieure à `Number.MAX_SAFE_INTEGER` (9007199254740991). La borne est écrite une fois dans `common/send-page.ts` (`HIGHEST_PAGE`) : elle vaut pour thèmes, quiz, questions, sons et parties. `page=9007199254740991` reste accepté.

- **Écartés** : `200` avec liste vide (la borne se cacherait au dépôt) ; contrôler `(page - 1) * limit` (borne plus fine, non demandée).

Preuve : red `theme-route.test.ts` (trois pages refusées, la dernière valide acceptée), green `send-page.ts` ; mutants de `send-page.ts` : score 100 %.

**Conséquences.**
- `DEBTS.md` : les dettes « `page` géante des thèmes » et « de la liste des quiz » sont supprimées ; celle du `getAll` du dépôt (sans contrôle de `page` ni `limit`) reste, la route étant seule à garder.
- `DEBTS.md` : nouvelle dette « borne de `page` prouvée sur les thèmes seuls » (revue automatique).
- À challenger : (a) la borne 2^53-1 plutôt que 2^63-1 (au-delà de 2^53 `Number` perd la précision) ; (b) la preuve n'est écrite que sur les thèmes, la borne étant commune aux cinq routes.

## #266 — refactor(websocket): keep the subject of a buzzer apart from the admin's

*Prolonge #243 et #264 (suite nommée dans `DEBTS.md`) ; #1 à #265 ne sont pas modifiées.*

**Contexte.** Après #264, `ConnectionRegistry` rangeait l'admin et les buzzers dans la même `Map<string, Connection>` : un `BuzzerSub` y aurait été faux pour l'admin (#243). Le registre, les sons et les diffusions de la route gardaient donc des `string`, `ConnectionRegistryConnectedBuzzers` convertissait chaque sujet, et `admin()` comme `removeAdmin()` parcouraient la `Map` à la recherche du rôle.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; choix d'Olivier : 1 et 2.
1. **Registre à deux places** : les buzzers dans une `Map<BuzzerSub, …>` (ordre d'insertion et `connectedAt` de la première connexion gardés), l'admin dans un champ à part. `players()` rend des entrées dont le `sub` est un `BuzzerSub` ; `SystemSounds.toBuzzer`/`toBuzzers` (`exceptSubs`), `sendToBuzzerOf`, `sendResultTo` et `sendToBuzzersAnd` (`exceptSubs`) de `ws-route.ts` prennent des `BuzzerSub` ; `ConnectionRegistryConnectedBuzzers` ne convertit plus.
2. **Une place unique pour l'admin** : `registerAdmin` prend la place de l'admin précédent ; `admin()` et `removeAdmin()` lisent le champ, sans parcours.
3. **Tranché en session** : API séparée (`registerBuzzer(sub, ws, username, release?)`, `registerAdmin(ws, username, release?)`, `buzzer(sub)`, `deleteBuzzer(sub)`) ; l'admin n'a ni sujet ni `connectedAt` dans le registre (personne ne les lit) ; le `sub` n'est plus écrit dans la connexion rangée : `players()` le reprend de la clé (dette « `sub` écrit deux fois » soldée). `ConnectionSession` fait le `BuzzerSub` une fois, à l'enregistrement : le rejeu (`buzzerNews`), le registre et la route lisent celui-là. Elle le garde (`#buzzerSub`) pour retrouver sa place à la fermeture : `holdsItsPlace` compare la socket de la place (celle du buzzer, ou celle de l'admin) à la sienne, puis `leavePlace` la libère ; une connexion remplacée, ou jamais enregistrée (refusée en `4005`), ne touche donc ni à une autre place, ni aux annonces. Elle l'expose en lecture (`buzzerSub`, `BuzzerSub | undefined`) : `buzzerSubject()` de `ws-route.ts` le lit pour `buzz`, `recordAnswer`, les sons et les diffusions, sans reconvertir ; il ne reste qu'un `buzzerSubOf` côté WebSocket. Le cast `session.buzzerSub as BuzzerSub` reste (dette #138). Le getter `subject`, que plus rien ne lit, est retiré.
4. **Restent en `string`** : le sujet brut de la session (`#subject`, privé, pour `refresh`), l'authentification (`SubjectExtractor`, `ParticipantResolver`, JWT) et les journaux.

- **Écartés** : un `register` unique qui aiguille sur le rôle (le registre connaîtrait le rôle et convertirait le sujet) ; garder le sujet de l'admin pour la comparer à la fermeture (la socket suffit : une place n'est tenue que par la socket qui s'y est enregistrée) ; reconvertir le sujet dans la route (`buzzerSubOf(session.subject as string)`, première version de la PR : deux conversions d'un même sujet, retirée à la revue) ; une méthode du registre qui retire « si la socket est encore la sienne » (la comparaison reste dans la session, comme avant).

Preuve : red `connection-registry.test.ts` réécrit sur l'API nouvelle (Vitest : `registerBuzzer is not a function` ; tsc : TS2339, et TS2322 sur le `BuzzerSub` rendu par `players()` ; un `@ts-expect-error` refuse une chaîne nue à `registerBuzzer`), green (registre, session, route, sons ; doublures de `system-sounds.test.ts`, `ws-route.test.ts`, `heartbeat-hub.test.ts`, `game-routes-server.test.ts`, `connection-registry-connected-buzzers.test.ts` et `test-support/system-sound-buzzers.ts` faites par `buzzerSubOf` ou `registerAdmin`, aucune assertion changée), refactor (conversion retirée de l'adaptateur), refactor (vérifier la place, puis la quitter, en deux méthodes : dans une seule, le mutant `return false` => `return true` de `connection-session.ts:316` survivait, il sautait le retrait et n'ajoutait qu'un `buzzer_disconnected` que nul test ne lit ; séparées, la même mutation retire la connexion nouvelle et « keeps the new session of a buzzer when its replaced connection closes » rougit). Suite complète verte ; état de duplication des tests inchangé. `npm run mutation:changed -- --base origin/main` : « No surviving mutant in the changed files » (`ws-route.ts` 201 tués, `connection-session.ts` 134, `system-sounds.ts` 23, `connection-registry.ts` 4, `connection-registry-connected-buzzers.ts` 1 ; le reste refusé par tsc, aucun `TscAccepted` ; mêmes comptes après l'itération de revue, sur `origin/main` fusionné). Pas de smoke test.

Itération de revue : refactor (la route lit le `BuzzerSub` de la session) ; spec (deux tests nés verts, US-009 CA-12, CA-13 et CA-28 : une connexion remplacée qui se ferme n'annonce rien à l'admin ; un buzzer refusé en `4005` qui se ferme laisse l'admin à sa place et ne lui annonce rien ; chacun rougit sous les deux mutations à la main de `close()`, la garde réduite au retrait — l'ancien mutant de `leaveRegistry` —, et `holdsItsPlace` qui rend `true` : le mutant est désormais tué par un test du CDC, plus seulement par la forme du code) ; test (cas « the subject is the admin's » de `system-sounds.test.ts` retiré : l'admin n'a plus de sujet dans le registre, le cas doublait « the buzzer is not connected » ; que rien n'atteint l'admin reste vérifié par les autres cas).

**Conséquences.**
- `DEBTS.md` : la dette #243 (« Sujet de buzzer typé dans le pilote et ses ports seulement ») et la dette « `sub` écrit deux fois dans le registre » sont supprimées ; la dette #138 est réécrite courte (identité d'une session enregistrée lue par cast), son historique renvoyé ici et à #172, #221. Points de conversion : `connection-session.ts` (enregistrement : rejeu, registre et route), `sqlite-game-repository.ts`.
- Hypothèse : un sujet a un seul rôle (le compte est écrit une fois par le seed, aucun code ne change `USR_ROLE`). Un même sujet enregistré comme admin puis comme buzzer occuperait désormais les deux places, quand l'ancienne `Map` le remplaçait ; cas inatteignable sans écrire la base à la main.
- Dans les tests de la route, un participant sans rôle (`{ username }` seul) compte désormais comme buzzer (l'ancien `players()` filtrait `PLAYER`) ; inatteignable en production (`UserRole` n'a que deux valeurs), suite verte.
- À challenger : (a) les noms `registerBuzzer`, `registerAdmin`, `buzzer`, `deleteBuzzer` et le type `BuzzerEntry` ; (b) l'admin sans sujet ni `connectedAt` dans le registre ; (c) le getter `buzzerSub` de la session, lu par `buzzerSubject()` avec un cast, plutôt qu'une session enregistrée typée (dette #138) ; (d) `failNextSend` de `ws-route.test.ts`, qui reconnaît l'admin à son sujet `token-A`.

## #267 — refactor(websocket): type the session once registered

*Prolonge #266 (dette #138 « Identité d'une session enregistrée lue par cast ») ; #1 à #266 ne sont pas modifiées.*

**Contexte.** Après #266, `ConnectionSession` exposait trois getters indépendants (`buzzerSub`, `username`, `role`), tous `undefined` avant l'enregistrement : `buzzerSubject()` de `ws-route.ts` lisait `session.buzzerSub as BuzzerSub`, deux endroits `session.username as string`, et `refresh` `#username as string` et `#role as UserRole`. Les casts étaient vrais (un message de rôle ou un `auth_refresh` traité suit l'enregistrement) mais le compilateur ne le savait pas.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; choix d'Olivier : périmètre sujet, nom et rôle ; forme en union discriminée posée à l'enregistrement.
1. **Une identité, en union discriminée** (`src/websocket/session-identity.ts`) : `AdminIdentity` `{ role: ADMIN, username }` ou `BuzzerIdentity` `{ role: PLAYER, username, sub: BuzzerSub }`. `identityOf(participant, sujet)` la fait une fois, à l'authentification, avec le `buzzerSubOf` de #264. `ConnectionSession` la garde dans un seul champ `#identity` (posé par `registerAdmin` ou `registerBuzzer`, jamais pour une connexion refusée en `4005`) et l'expose par le getter `identity` (`undefined` avant l'enregistrement) ; les champs `#username`, `#role`, `#buzzerSub` et les getters `username`, `role`, `buzzerSub` sont retirés. La session lit aussi l'identité pour le rejeu, le registre, `announce`, et pour retrouver sa place à la fermeture (`close` rend la main sans identité).
2. **Tranché en session** : la lecture sans cast passe par le verdict. `classifyIncomingMessage` prend l'identité (et non le rôle) ; les verdicts `accepted` et `auth_refresh` la portent, déjà restreinte par le contrôle du rôle (`sender === identity?.role`) : aucun nouveau chemin « identité absente » à gérer. `wsRoute` a deux tables de traitements : celle de l'admin (`AdminTreatment`, `(message, admin: Recipient)` : `treat` fait le destinataire `{ ws, username }` du nom de `AdminIdentity`, d'où la disparition de `thisConnection()`) et celle du buzzer (`(message, buzzer: BuzzerIdentity)`, `recordBuzz` et `recordAnswer` en tirent `sub` et `username`) ; `treat` choisit la table par le rôle de l'identité. `buzzerSubject()` disparaît. `moveToNextQuestion` passe après `invalidateAnswer` : la signature des traitements, plus longue d'un jeton, faisait de la fin de `correctQuestion` suivie de son début une copie de celle de `announceTitle` et `revealChoices` (`duplication:production`) ; le remède est l'ordre, pas une exclusion. `refresh(token, identity)` reçoit l'identité du verdict.
3. **Écartés** : une garde `if (identity === undefined) return` dans chaque traitement ou dans `refresh` (chemin inatteignable par la route : un mutant équivalent, et du code mort que nul test ne peut atteindre) ; un `requireBuzzer()` qui jette (même défaut) ; garder les getters `username` et `role` à côté de `identity` (deux sources pour une même chose).

Preuve : refactor sous tests verts (aucune assertion changée) ; `tsc`, lint (complexité de `classifyIncomingMessage` ramenée à 8 par l'extraction de `classifyKnownType`), tests, `layers`, `knip` et `knip:production` verts. Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : la dette #138 « Identité d'une session enregistrée lue par cast » est supprimée.
- Le verdict `auth_refresh` et `refresh` portent l'identité alors que la session la détient : la session ne la relit pas elle-même pour n'avoir aucun chemin inatteignable.
- À challenger : (a) `refresh(token, identity)` qui reçoit ce que la session sait déjà ; (b) deux tables de traitements plutôt qu'une ; (c) les noms `AdminIdentity`, `BuzzerIdentity`, `SessionIdentity`, `identityOf`.

## #268 — feat(questions): update one field of a question with PATCH

*US-007 CA-1 à CA-13, CA-16 à CA-24. Applique #54, #102, #26 et #258 ; #1 à #267 ne sont pas modifiées.*

**Contexte.** Le `PUT` complet existe et Angular l'emploie (#174) ; le CDC d'US-007 attendait un besoin de modifier un seul champ, que rien n'établit côté Angular : la livraison est demandée par Olivier. Le CDC d'US-007 laissait ouverts l'ordre des contrôles, le sort des médias (CA-14 et CA-15 contredisent US-005 CA-42 et CA-43, où ils ne sont pas gérés par le `PUT`), le `409` sur le titre, et ce qu'un `PATCH` fait d'une question jouée.

**Décision.** Choix d'Olivier : 1, 2 et 3 ; le reste est reporté d'office. Le constat 6 touche des données de partie (une question déjà jouée ou dans un quiz reste modifiable, comme le `PUT`) : c'est un comportement du `PUT` repris tel quel, reporté d'office et à challenger, pas un constat hors partie jouée ; les autres ne la touchent pas.
1. **`image_path` et `audio_path` sont écartés du `PATCH` comme du `PUT`** : présents, quelle que soit la valeur (`null` compris), `400 UNKNOWN_FIELDS`. Les médias ne se gèrent que par les routes d'envoi d'US-016. CA-14 et CA-15 sont retirés d'US-007 (note datée, numérotation conservée).
2. **CA-25 (couverture) retiré** d'US-007 avec son bandeau, comme CA-18 d'US-006 (#54, #258).
3. **Une seule PR** pour les champs simples et les `choices`.
4. **Fusion JSON Merge Patch (RFC 7396)** : le service lit la question stockée, laisse les champs présents du body remplacer les siens, puis juge la question résultante par `updateQuestion`. Mêmes validateurs, mêmes messages, même `409`, même comparaison « identique à l'existant » que le `PUT` : aucune règle n'est écrite deux fois. `correct_answer` se juge donc sur les `choices` résultants (CA-12), `choices` sur une `SPEED` est un `VALIDATION_ERROR` (CA-11), et un patch vide ou identique ne fait aucun `UPDATE` ni changement de `last_updated_at` (CA-16, CA-19).
5. **Constats reportés d'office** (écrits dans « Ordre des contrôles du `PATCH` » d'US-007) :
   1. Ordre du `PUT` là où le CDC se tait : `415`, JSON, `:id` du chemin (`INVALID_UUID`), corps non objet (`INVALID_BODY`), puis, propres au `PATCH`, champs inconnus, `type`, `null`, `404`, contrôles de la question résultante (ordre du `PUT`, #26 pour le thème), `409`, absence de changement.
   2. L'`id` du body est un champ inconnu (CA-6), jamais `ID_MISMATCH` : `rejectInvalidBodyId` reste au `PUT` seul.
   3. Les champs inconnus passent avant `type`, `type` (même identique ou `null`) avant les `null` : CA-5 dit « immédiatement ».
   4. Un `null` sur un champ modifiable répond `VALIDATION_ERROR`, message « Question <champ> must not be null. » (le CDC ne donne pas de message).
   5. Le `404` passe avant les contrôles des valeurs (la question résultante demande la question stockée) ; le `PUT` les juge avant.
   6. Pas de refus sur une question déjà jouée ou dans un quiz, comme le `PUT`.
   7. `409 QUESTION_ALREADY_EXISTS` sur le titre d'une autre question (le CDC ne le liste pas, son diagramme le nomme).
6. **Découpage (choix de l'agent, non observable).** `patchQuestion(id, fields)` dans le service (l'ordre du CDC « utilitaire `mergeQuestion` » n'a pas été suivi : une méthode de deux lignes qui délègue, sans consommateur autre) ; la route partage avec le `PUT` la lecture du `:id` et du corps (`readUpdate`).
- **Écartés** : un utilitaire `mergeQuestion` et un second validateur (la règle serait à deux endroits) ; un `PATCH` qui refuse une question jouée (hors CDC, partie jouée) ; `ID_MISMATCH` sur l'`id` du body (contredit CA-6).

Preuve : red/green par groupes de refus (service, puis route) ; deux `spec:` nés verts (règles de la question résultante, hub assemblé) ; `mutation:changed` sur `question-route.ts` et `default-question-service.ts` : 676 mutants, score 100, aucun survivant ; `tsc`, lint, `layers`, `knip`, `knip:production`, `duplication:guard`, `duplication:tests` (état régénéré, voir plus bas) et tests verts.

**Conséquences.**
- `DEBTS.md` : la dette « US-007, `PATCH` des questions » est remplacée par « `PATCH` des questions : choix hors CDC (#268) » (dont : le besoin Angular n'est pas établi) et « Diagrammes d'US-007 non mis à jour » ; US-007 sort de la ligne des CA de couverture ; la ligne du `405` ne rouvre plus rien avec US-007.
- `.jscpd.tests.baseline.json` régénéré : quatre empreintes de `server.test.ts` et du double de `QuestionService` partagé avec `ws-route.test.ts` changent parce que leurs lignes sont retouchées (`PATCH` ajouté aux tables d'écriture, `patchQuestion` au double) ; cinq empreintes les remplacent sur ces mêmes lignes (+1 : une table, une fois allongée, se coupe en deux copies).
- `server.test.ts` : `PATCH` n'est plus la méthode non supportée de `/api/v1/questions/:id` (remplacé par `POST`) ; `Allow` vaut `GET, PUT, PATCH, DELETE`.
- Le `PATCH` peut changer le contenu d'une question jouée ou d'un quiz ; les réponses enregistrées gardent leur `question_id`. À rouvrir avec la partie jouée.
- À challenger : (a) le `404` avant les contrôles des valeurs (inverse du `PUT`) ; (b) le message des `null` ; (c) les médias écartés du `PATCH` malgré CA-14 et CA-15 (choix d'Olivier) ; (d) l'absence de refus d'une question jouée ; (e) le `409` sur le titre ; (f) `updateQuestion` relit la question que `patchQuestion` vient de lire (deux lectures SQLite, pour ne pas dupliquer la fin du `PUT`) ; (g) le besoin du `PATCH` côté Angular non établi.

## #269 — refactor(games): type the order of a participant

*Prolonge #242 à #246 et #264 ; #1 à #268 ne sont pas modifiées.*

**Contexte.** Après #264, l'ordre d'un participant (`order`, `participant_order`) était le dernier identifiant du pilote resté en `number` : il pouvait recevoir un index de question, un temps ou un score sans que le compilateur le voie.

**Décision.** Comportement observable inchangé (HTTP, WebSocket, SQLite, journaux) ; périmètre « pilote seul » choisi par Olivier, même modèle que #242 à #246.
1. **Type marqué** (`src/games/participant-order.ts`) : `type ParticipantOrder = number & { readonly __brand: "ParticipantOrder" }`, fait par `participantOrderOf(value: number): ParticipantOrder`, **sans contrôle**. Effacé à l'exécution.
2. **Typés** : `BuzzerParticipant.order`, `ParticipantScore.order`, `QuestionResult.participant_order` et le paramètre de `savedResultOf` (port `GamePilotRepository`) ; `QuestionAnswers` (`hasAnswered`, `haveAllAnswered`, `answerOf`, `recordAnswerOf`) ; `Buzz.participant_order` et `SpeedQuestion.lock` ; `Standing.participant_order` (`ranking.ts`) ; dans `game-pilot.interface.ts`, `recorded`, `locked`, `ignored`, `buzz_locked`, les buzzers et les résultats d'une question, la ligne du classement intermédiaire ; `ignored(..., participantOrder)` et `requiredParticipants` du pilote.
3. **Frontière.** Deux points de conversion de production, tous deux à la lecture SQLite : `participantOfBuzzer` et `participantScores`. `savedResultOf` et `closeQuestion` reçoivent un `ParticipantOrder`, assignable à `number` pour SQL : aucune conversion. `ws-route.ts` et les journaux compilent sans conversion (un type marqué est assignable à `number`).
4. **Restent en `number`** : le CRUD des participants, `Game.order`, `StartedGame.order`, `BuzzerAssignment.order`, `GameState.participants[].order`, `ParticipantNotFoundError`, les journaux (`DEBTS.md`).

- **Écartés** : une classe Value Object ; un contrôle (entier ≥ 1) dans `participantOrderOf` ; typer `GameState` (corps de message hors de la liste d'Olivier, et 25 doublures de plus dans `ws-route.test.ts`) ; convertir `participant.order - 1` dans le service (calcul d'index, hors pilote).

Preuve : red `participant-order.test.ts` (module absent + `@ts-expect-error` inutilisé, `npx tsc --noEmit`), green (module, port, pilote, adaptateur SQLite, doublures par `participantOrderOf`, aucune assertion changée). Pas de smoke test.

**Conséquences.**
- `DEBTS.md` : nouvelle dette « Ordre d'un participant en `number` hors du pilote (#269) ».
- À challenger : (a) `GameState.participants[].order` laissé en `number` ; (b) deux points de conversion, aux lectures SQLite ; (c) le test de type vit avec le type, comme `buzzer-sub.test.ts`.

## #270 — refactor(websocket): examine a token once

**Contexte.** L'examen d'un jeton (expiré, puis invalide, puis `sub`) était écrit dans `authenticate` (`connection-session.ts`) et dans `refuseRenewal` (`token-refresh.ts`). Dette #172 soldée.

**Décision.**
1. `examineToken(token, tokenValidator)` (`token-examination.ts`) rend `expired`, `invalid` ou `valid` ; un jeton expiré l'est quoi que dise sa validité, et avant tout autre refus.
2. `authenticate` et `refuseRenewal` l'appellent ; chacun garde ce qu'il fait de l'issue (journal, 4002 sans message d'un côté ; message `error` puis fermeture de l'autre). Le `sub` reste examiné par `refuseRenewal` seul, `authenticate` le lisant après l'examen puis passant par le résolveur.
3. Comportement observable inchangé : codes, messages, journaux et ordre.

**Preuve.** `red:`/`green:` du module (4 cas), `refactor:` des deux sites ; suite `websocket` et `index.test.ts` verte ; `mutation:changed` : aucun survivant ; `tsc`, lint, `layers`, `knip`, `knip:production`, duplication verts.

**Conséquences.** `DEBTS.md` : la dette « L'échelle d'examen d'un jeton est écrite deux fois (#172) » est supprimée. Reste, nommé en dette : la lecture du `sub`, que les deux sites n'utilisent pas de la même façon.

## #271 — feat(discovery): answer a buzzer looking for the hub

*US-023 (nouvelle) ; sources : US-FW-023 du firmware (« Contrat attendu du hub ») et décision firmware #239. Périmètre validé par Olivier avant la session.*

**Contexte.** Le hub tourne sur le PC de l'emprunteur, dont personne ne connaît l'adresse (décision firmware #239). Le buzzer la trouve par une demande UDP diffusée sur le réseau ; le hub doit y répondre. Aucun `dgram` n'existait dans `src/`.

**Décision.**
1. **Contrat** (US-023, CA-1 à CA-3) : écoute UDP sur `0.0.0.0` au port `DISCOVERY_PORT` ; les 13 octets ASCII `BUZZOLIVE?HUB`, comparés octet pour octet, reçoivent à l'adresse et au port source `{"service":"buzzolive-hub","port":<PORT>}` ; tout autre datagramme ne reçoit rien. Le port est réglable (choix d'Olivier ; US-FW-023 le proposait fixe).
2. **`DISCOVERY_PORT`** (CA-4, choix d'Olivier) : défaut `47000`, même règle que `PORT` (US-001 CA-7), écrite une seule fois (`readPortOf` de `src/common/read-port.ts`, que `readPort` et `readDiscoveryPort` appellent avec leur nom et leur défaut). Contrôlée juste après `MAX_WS_CONNECTIONS_PER_MINUTE`, avant `SQLITE_DB_PATH` ; une seule erreur rapportée.
3. **Écoute impossible** (CA-5, choix d'Olivier : refuser de démarrer) : `QuizServer.start` démarre la réponse avant `listen` ; son échec rejette le démarrage, `index.ts` sort en code `1` avec `Server starting failed: <cause>`, et l'HTTP n'est jamais demandé. La socket se ferme dans `QuizServer.stop`, après l'HTTP.
4. **Découpage** (choix de l'agent, non observable) : règle pure `answerToDiscovery` dans `src/common/discovery-answer.ts` ; abstraction `DiscoveryResponder` (`start`, `stop`) dans `src/common/` ; adaptateur `UdpDiscoveryResponder` (`node:dgram`) dans `src/infrastructure/`, qui ne fait que porter les datagrammes et reçoit la règle en fonction ; composition dans `index.ts` ; `QuizServerConfiguration.discovery`, un répondeur inerte dans la configuration de test (`serverConfiguration`). Aucun dossier nouveau sous `src/`, aucune règle de couche changée.
5. **Envoi échoué** : ignoré, sans journal ni nouvel essai (le buzzer redemande chaque seconde, US-FW-023 CA-2). Non observable.
6. **Outillage de test** : `requested-ports.mjs` consigne aussi le port UDP demandé par un `bind` sous forme d'options (`udp/<port>`, à part des ports de `listen`) et lie un port choisi par le système pour celui que nomme `REDIRECTED_DISCOVERY_PORT` (facultative ; chiffres ASCII seulement quand elle est donnée) ; `withRequestedPortsRecorded` y passe `readDiscoveryPort({})`, et aucun test n'ouvre le vrai 47000. `startHub` donne à `DISCOVERY_PORT` le numéro de `PORT` sauf si le test le nomme ou laisse `PORT` de côté ; le test du port privilégié 80 prend un port UDP libre, pour que son refus vienne encore de `listen`.

- **Constats reportés d'office** (US-023) : rien n'est affiché en console pour la découverte ; `DISCOVERY_PORT` peut valoir `PORT` (UDP et TCP distincts) ; la socket UDP se ferme à l'arrêt du serveur ; plusieurs hubs sur un réseau répondent tous.
- **Écartés** : un dossier `src/discovery/` (une décision de couche de plus pour deux fichiers sans dépendance) ; l'adaptateur qui importe la règle (il ne porterait plus seulement les datagrammes) ; ouvrir la socket UDP hors de `QuizServer`, dans `index.ts` (sa fermeture ne suivrait plus l'arrêt du serveur) ; journaliser les demandes (non demandé).

Preuve : `red:`/`green:` de `readDiscoveryPort` (table des variables de port de `read-port.test.ts`, 22 cas par variable), de `answerToDiscovery`, de l'adaptateur (vrais datagrammes en `127.0.0.1`, port pris, port libéré), de `QuizServer` (ordre `start` puis `listen`, échec sans `listen`, arrêt), du module préchargé, du processus réel (`index.test.ts`, 25 cas : CA-1 à CA-5, ordre des contrôles) et de `.env.example`. Tests nés verts : les quatre cas d'ordre (`JWT_SECRET`, `PORT`, `MAX_REQUESTS_PER_MINUTE`, `MAX_WS_CONNECTIONS_PER_MINUTE` avant `DISCOVERY_PORT`), mutés à la main (lecture de `DISCOVERY_PORT` déplacée en tête : 4 rouges ; avant `MAX_WS_CONNECTIONS_PER_MINUTE` : 1 rouge). Mutants d'`index.ts` tués à la main : réponse avec le port UDP au lieu du port HTTP, `DISCOVERY_PORT` non lue. Smoke test : script PowerShell 7 lancé par Olivier sur son PC Windows (réponse UDP), hors des commits de cette PR.

**Conséquences.**
- Docs : US-023 créée ; US-001 (trois paragraphes « Ordre des contrôles », périmètre) ; `CONVENTIONS-TECHNIQUES.md` (tableau des variables, ordre des refus) ; `.env.example` (ligne commentée).
- `DEBTS.md` : « Notice du pare-feu Windows du PC de l'emprunteur » ; « Port UDP des hubs de `index.test.ts` non sondé » ; « `DISCOVERY_PORT` réglable, 47000 fixe côté firmware » ; « Défaut 47000 prouvé par le port demandé ».
- Limite assumée, comme en #213 : le défaut `47000` est prouvé par le port **demandé**, pas par une écoute réelle sur 47000.
- À challenger : (a) la règle pure rangée dans `common/` plutôt que dans un dossier propre ; (b) `DISCOVERY_PORT` égal à `PORT` dans les hubs des tests ; (c) l'envoi échoué ignoré en silence ; (d) aucune ligne de console pour la découverte ; (e) `DiscoveryResponder` n'a qu'un adaptateur de production, l'autre étant le répondeur inerte des tests : l'abstraction vient de la règle D (le réseau passe par une abstraction injectée), comme `rateLimitMiddleware` ; (f) le `red:` de `QuizServer` n'a pas de `green:` propre : son vert est le `green:` commun avec le processus réel (le champ de configuration exigeait la composition pour que `tsc` passe).
- Revue automatique de la PR #427 : la copie `occupyUdpPort` / `heldUdpPort` est retirée (`refactor`, `src/test-support/held-udp-port.ts`) ; deux dettes ajoutées (`DISCOVERY_PORT` réglable contre 47000 fixe côté firmware ; défaut 47000 prouvé par le port demandé).

---

## #272 — chore(ci): allow a longer initial mutation test run

*Hors US. Périmètre validé par Olivier.*

**Contexte.** La CI de `main` a rougi après #427 : « Initial test run timed out! » (défaut de Stryker : 5 min). Le même premier passage avait réussi sur la PR en 4 min 23, après avoir déjà dépassé la limite une fois sur la PR #427 (run 50646244709, 5 min 03 avant l'arrêt).

**Décision.** `dryRunTimeoutMinutes: 15` dans `stryker.config.json`, figé par `src/mutation-guard.test.ts`. La lenteur n'est pas corrigée ici : dette dans `DEBTS.md` (`index.test.ts`).

**Mesure** (2026-12-22, local, 4 cœurs, `--dryRunOnly`). Les 4 fichiers de #427 : 313 s ; `read-port.ts` seul : 276 s ; les trois autres : 39 s. Dans `vitest related` sur les 4 fichiers (1 worker, 287 s de tests), `src/index.test.ts` en prend 248 (317 tests, médiane 0,5 s).
- `index.test.ts` est retenu pour `read-port.ts` par deux chemins : son import direct et `test-support/hub-on-free-port.ts`, qui importe `readPort`. Constaté avec `vitest related` sur une copie : sans les imports directs, il reste retenu ; sans celui du helper non plus, il ne l'est plus.
- Supposé, non mesuré : le coût vient des processus `index.ts` lancés par ces tests, et le dépassement en CI de la variation d'un runner à l'autre.

- **Écartées** : corriger la lenteur dans la même PR (hors périmètre) ; rejouer la CI sans rien changer (la durée reste au bord de la limite).

**Conséquences.** Un premier passage réellement bloqué met 15 min à échouer au lieu de 5. La CI de cette PR ne mute aucun fichier de production : elle ne prouve pas la nouvelle limite. En local, un premier passage de 313 s a réussi avec elle.

---

## #273 — feat(games): expose the results of a completed game

*US-013, CA-1 à CA-16. Périmètre validé par Olivier (2026-12-22) : US-013 complète en une PR.*

**Contexte.** US-013 était repoussée (#120) : le classement final ne passait que par `game_completed`, sans rien rejouer à un client déconnecté. Angular a besoin de relire une partie terminée après un rechargement.

**Décision.** `GET /api/v1/games/:id/results` (administrateur), d'après les réponses enregistrées (`T_GAME_ANSWER_GAA`) :
1. Contrôles dans l'ordre : identifiant mal formé (400 `INVALID_UUID`), partie inconnue (404 `NOT_FOUND`), partie qui n'est pas `COMPLETED` (409 `GAME_NOT_COMPLETED`).
2. `ranking` : les règles de `placeParticipants` (#136), mais avec les clés d'US-013 CA-4 (`rank`, `order`, `name`, `score`, `total_time_ms`).
3. `questions` : **toutes** les questions du quiz, dans l'ordre du quiz, chacune avec ses réponses par ordre de participant ; une question SPEED sans gagnant porte `answers: []` (exemple du CDC). Une partie terminée sur un quiz sans question donne `questions: []` (CA-10). Un quiz absent de la base est lu de même (cas inatteignable : supprimer un quiz supprime ses parties terminées) ; il n'est figé que par un test, pour tuer un mutant.
4. `answer` : la lettre d'une QCM, `"SPEED_WIN"` pour le gagnant d'une SPEED, `null` sans réponse.

**Lecture du CDC (à challenger).** Le « Points de vigilance » d'US-013 trie les réponses par `GAA_QUESTION_ID`, ce qui ne donne pas l'ordre du quiz (identifiants UUID v7 des questions, pas des positions) et ne produirait jamais la question 3 de l'exemple (`answers: []`, aucune ligne en base). L'ordre du quiz et la liste complète des questions l'emportent donc sur ce paragraphe.

- **Écartées** : lister seulement les questions qui ont au moins une ligne (l'exemple du CDC n'existerait pas) ; mettre `getResults` dans `GameService` (onze dépendances pour un service qui n'en lit que quatre).

**Conséquences.** `GameRouteConfiguration` porte un `gameResultsService` de plus. `SqliteGameRepository.answersOf` est nouveau. Le format de `game_completed` ne change pas (dette #120/#136 gardée, reformulée). Pas de smoke : l'écran Angular viendra dans une session suivante.

---

## #274 — chore(ci): fail the review job when no review is published

*Hors US. Précise #261.*

**Contexte.** Sur la PR #431, le job `review` a réussi sans publier de synthèse (10 tours, 4 appels refusés, exécution 51282221692). Les appels refusés ne sont pas lisibles dans le journal (`show_full_output: false`). Des refus existent aussi sur des passages qui ont publié (PR #430 : 4) : ils ne suffisent pas à expliquer l'absence. Supposé, non vérifié : le corps de `gh pr comment --body "…"`, multi-ligne et plein d'accents graves (lus par le shell comme une substitution de commande), a été refusé.

**Décision.**
1. Claude écrit la synthèse dans `revue-synthese.md` (seul fichier qu'il peut écrire) ; **le workflow la publie** avec `gh pr comment --body-file`. Plus aucun texte libre ne passe par le shell de Claude.
2. `scripts/review-guard.mjs` fait échouer le job si le fichier manque, n'ouvre pas par le titre de la revue ou ne nomme pas le commit relu.
3. Il écrit au journal les outils refusés (nom, et trois premiers mots d'une commande).

- **Écartées** : garder la publication par Claude et seulement vérifier ensuite qu'un commentaire existe (la panne resterait, visible) ; `show_full_output: true` (journal public, sorties d'outils comprises).

**Conséquences.** La synthèse est signée `github-actions[bot]` et non plus `claude[bot]` ; les commentaires en ligne ne changent pas. Une PR qui modifie `review.yml`, dont celle-ci, a désormais un job `review` rouge : l'action refuse de la relire. Les commentaires en ligne refusés ne font pas échouer le job.

---

## #275 — test(startup): split the real hub tests into files that run in parallel

*Hors US. Périmètre validé par Olivier (2026-12-23, carte « Scinder en 3 fichiers »). Solde la dette de #272.*

**Contexte.** `index.test.ts` (317 tests, 3 800 lignes) mettait 264 s en local pour 111 s de CPU : le reste est de l'attente (délais réels des questions, 5 s au moins). Dans le premier passage de Stryker, `vitest related` le retenait pour `read-port.ts` et il y pesait 248 s sur 287 (#272). Mesure par bloc (local, 4 cœurs) : `hub games` 112 s, les blocs de démarrage environ 80 s, le reste (jetons, limites, routes, médias) environ 70 s.

**Décision.** Les tests ne changent pas, ils changent de fichier :
1. `src/test-support/hub-process.ts` : le lancement d'un hub réel (processus enfant, répertoire de travail jetable, attentes, ports demandés, graine de comptes, requêtes d'administrateur). `useHubWorkDirectory()` pose le `beforeEach` et l'`afterEach` dans le fichier appelant.
2. `index.test.ts` (démarrage : variables d'environnement, ports, base, permissions, plus les tests du support), `hub-routes.test.ts` (jetons, limites de débit, découverte, thèmes, quiz, médias, jingles) et `hub-games.test.ts` (parties).
3. Vitest lance les trois fichiers dans des workers séparés : chaque test a déjà son propre hub, sa base et son port libre.

- **Écartées** : deux fichiers (gain moindre) ; `describe.concurrent` dans un seul fichier (`workDirectory` et `hubs` sont partagés, il faut les rendre propres à chaque test sur 3 800 lignes) ; rien faire (la limite de 15 min suffit, mais la CI reste lente).

**Mesure** (local, 4 cœurs). Les trois fichiers ensemble : 120 s au lieu de 264 s, 317 tests (307 exécutés, 10 sautés comme avant). `hub-games.test.ts` (112 s) borne désormais la durée ; le scinder encore est possible, non fait. Le premier passage de Stryker n'est pas remesuré ici. En CI (étape « Test with coverage », toute la suite avec couverture) : 3 min 50 s sur cette PR contre 4 min 07 sur `main` juste avant, soit un gain faible : le runner a peu de cœurs et la suite entière y est déjà serrée.

**Conséquences.** Un test de démarrage est cherché dans `index.test.ts`, une route dans `hub-routes.test.ts`, une partie dans `hub-games.test.ts`. Un fichier de plus de test-support importe `readPort` : `vitest related` retient donc les trois fichiers pour `read-port.ts`, en parallèle. Une empreinte de l'état de duplication des tests change (bloc déplacé), le compte reste 231. La dette « `index.test.ts` domine le premier passage de Stryker » est supprimée de `DEBTS.md`.

---

## #276 — feat(games): recover the game left in a question at startup

*US-019 CA-1 à CA-9 et CA-21 à CA-23. Cible choisie par Olivier le 2026-12-23 (carte « Reprise après crash (US-019) »), après un inventaire des CA non codés sur `main` (aucun code `GAME_RECOVER*`).*

**Contexte.** Un crash laisse une partie en `QUESTION_TITLE`, `QUESTION_OPEN`, `QUESTION_BUZZED` ou `QUESTION_CLOSED` : la partie reste active, bloque `POST /games` (#117) et seul `DELETE` (#157) en sort, en l'abandonnant.

**Décision.**
1. `GameRecovery.run()` (`src/games/game-recovery.ts`) tourne dans `createServer` (`index.ts`), avant la construction de `QuizServer` donc avant que le hub écoute (CA-8). Il lit la partie interrompue et la rouvre ; son journal est écrit une fois que le hub écoute (`server.start().then(...)`), car US-001 CA-8 veut une sortie standard vide quand le hub n'obtient pas son port (le test du port 80, sauté en root, a rougi en CI sur la première version). Journaux : `GAME_RECOVERED` (INFO, `game_id`, `old_status`, `new_question_index`), `GAME_RECOVERY_NONE` (INFO), `GAME_RECOVERY_FAILED` (ERROR, `game_id`, `error`). Il ne lève jamais, que la recherche de la partie ou sa réouverture échoue : un échec laisse la partie telle quelle et le hub démarre (CA-9). Quand c'est la recherche qui échoue, `GAME_RECOVERY_FAILED` ne porte pas de `game_id` (constat de la revue automatique, la partie est alors inconnue).
2. `SqliteGameRepository.reopen(id, updatedAt)` compte `COUNT(DISTINCT GAA_QUESTION_ID)` et écrit `OPEN` et l'indice dans une seule transaction, par `moveToQuestion`. Les statuts `PENDING`, `OPEN`, `COMPLETED` et `IN_ERROR` ne sont pas touchés (CA-5 à CA-7).
3. Le port est `GameRecoveryRepository` (`getInterrupted`, `reopen`), distinct de `GamePilotRepository` : le pilote n'a pas à connaître la reprise.

- **Écartées** : un paramètre de démarrage dans `QuizServer.start()` (toucherait toutes les configurations de test pour un appel que `index.ts` fait avant) ; compter les lignes de `T_GAME_ANSWER_GAA` divisées par le nombre de participants (faux pour une SPEED, qui n'enregistre que le gagnant) ; un `UPDATE` à sous-requête seul (le port rendrait l'indice par une seconde lecture).

**Constats d'office.** Une SPEED sans gagnant n'enregistre aucune ligne : sa question se rejoue. Une partie reprise en `QUESTION_CLOSED` sur la dernière question rouvre à un indice sans question. Les deux sont nommés dans `DEBTS.md`.

**Conséquences.** Les dettes « reprise après crash » des entrées #132, #140, #150 et #157 gardent leurs autres conditions (chrono et mémoire du pilote perdus au redémarrage : la partie rouverte en `OPEN` repart d'un titre, donc sans état à rejouer). Preuve sur processus réel : `src/hub-game-recovery.test.ts`.

---

## #277 — feat(games): retry a failed save three times, then put the game in error

*US-011 CA-35 et CA-36, US-012 CA-29 et CA-30, repoussés par #154 et #166. Cible choisie par Olivier le 2026-12-23 ; les quatre choix ci-dessous sont les siens (cartes de décision du jour).*

**Contexte.** Une écriture SQLite qui échouait fermait la socket de l'admin en `1011` et laissait la partie dans son état ; rien ne posait `IN_ERROR`.

**Décision.**
1. **Périmètre : toutes les écritures du pilote, par un point unique.** `RetryingGamePilotRepository` (`src/games/`) enveloppe `GamePilotRepository` ; `transition`, `moveToQuestion` et `closeQuestion` sont tentées jusqu'à 3 fois, MCQ et SPEED d'un coup. Les lectures passent telles quelles. `DefaultGamePilot` ne change pas.
2. **Après trois échecs.** La partie passe en `IN_ERROR` (avec la date de l'écriture) puis `GameInErrorError` est levée. `ws-route.ts` l'attrape (message, chrono ou événement) : le chrono de la question est annulé, `GAME_IN_ERROR` est journalisé en `ERROR` (`game_id`, `cause`), et l'admin connecté reçoit seul `error` `INTERNAL_ERROR`, sans fermeture. Les buzzers ne reçoivent rien (le CDC ne cite qu'Angular).
3. **Délais : 100 ms puis 200 ms**, par une abstraction `Pause` (`common/`), injectée depuis la racine de composition ; `SystemPause` attend par `Atomics.wait` (écritures synchrones, voir `DEBTS.md`).
4. **L'écriture d'`IN_ERROR` échoue aussi :** l'échec de la sauvegarde est levé tel quel, donc la fermeture `1011` existante (US-009 CA-24).

- **Écartées** : la correction seule (laisse SPEED et les transitions sur `1011`) ; rendre le pilote asynchrone pour attendre sans bloquer (gros remaniement de `GamePilot` et de `ws-route.ts`, nommé en dette) ; un message aux buzzers (protocole à inventer) ; rejouer aussi l'écriture d'`IN_ERROR`.

**Constats d'office.** Un échec qui survient au chrono (aucun émetteur) est annoncé à l'admin connecté, ce que le CDC ne disait pas ; l'admin absent ne reçoit rien et lira `IN_ERROR` à sa reconnexion (US-019 CA-15). La lecture des scores de `trigger_next_question` n'est pas rejouée (une lecture n'écrit rien). **Quand l'écriture d'`IN_ERROR` échoue aussi (choix 4)** : l'échec d'origine suit le chemin de son émetteur, sans que le CDC ne l'ait décidé pour les deux derniers cas : un message de l'admin ferme sa socket en `1011` (prouvé sur le hub assemblé) ; un message d'un buzzer ferme la socket de ce buzzer en `1011`, pas celle de l'admin (US-009 CA-24) ; un échec au chrono, sans émetteur, est seulement journalisé (`internalError`) et rien n'est fermé ni envoyé. Constat reporté d'office, dette nommée.

**Conséquences.** `INTERNAL_ERROR` est dans `docs/protocol/messages.json` (partie scriptée de `protocol-messages.test.ts`) : Angular doit afficher l'erreur et l'état `IN_ERROR`. La dette « aucun émetteur d'`IN_ERROR` » (#166) et les mentions de retry de #154 sont retirées de `DEBTS.md`. Preuve sur le hub assemblé : `src/games/game-in-error-hub.test.ts`, la base refusant l'écriture par un déclencheur SQLite.

---

## #278 — feat(http): trace every HTTP request with a correlation id

*US-022 CA-16 à CA-21 et CA-19, cible acceptée par Olivier le 2026-12-24. Les deux choix ci-dessous sont les siens (cartes de décision du jour).*

**Contexte.** US-022 est écrite pour Express (`middleware/correlationId.js`) ; le hub est en Fastify avec `logger: true` : ses lignes natives (« incoming request », « request completed ») portent `reqId` (`req-1`), pas de `correlation_id`.

**Décision.**
1. **L'identifiant de la requête est le `correlation_id`.** `genReqId` de Fastify appelle `UuidGenerator` (UUIDv7, `Uuidv7Generator`, injecté par `QuizServerConfiguration.requestIds`) ; `requestIdLogLabel: 'correlation_id'` l'écrit sur chaque ligne du journal de la requête (CA-10). Le header `X-Correlation-Id` d'un client est ignoré.
2. **Un hook `onRequest` et un hook `onResponse` (`src/common/http-journal.ts`)** posent le header (CA-18, sur toute réponse, 404 compris) et écrivent `HTTP_REQUEST` (méthode, URL, IP) et `HTTP_RESPONSE` (statut, `duration_ms`) en `INFO` (CA-20, CA-21).
3. **Choix d'Olivier : les lignes natives de Fastify sont remplacées** (`LogController` avec `disableRequestLogging`), pas gardées en doublon.
4. **Choix d'Olivier : le `500` porte `correlation_id` dans cette PR** (CA-19, #34) : `sendInternalError` (`src/common/`) écrit le corps aux six endroits qui l'écrivaient ; les tests du `500` partagent `INTERNAL_ERROR_BODY`.

**Constats d'office.** Le body n'est pas journalisé (CA-22) : le token porte un mot de passe (CA-32) et le niveau `DEBUG` n'existe pas. Un `500` hors route garde le corps natif. Le format des lignes reste celui de pino. Trois dettes dans `DEBTS.md`. La route `/ws` est dans le journal (la requête d'upgrade) ; le journal des messages WebSocket (CA-23 à CA-26) reste à faire.

**Écartées** : un `X-Correlation-Id` repris du client (identifiant forgeable) ; un middleware `correlationId` séparé du `genReqId` (deux identifiants par requête).

---

## #279 — fix(games): do not play again a closed SPEED question after a crash

*US-019 CA-3, dette « une SPEED sans gagnant se rejoue » (#276). Choix d'Olivier le 2026-12-24 (carte de décision).*

**Contexte.** `reopen` comptait `COUNT(DISTINCT GAA_QUESTION_ID)`. Une SPEED que personne ne gagne n'enregistre aucune ligne : la question terminée était rejouée, et l'indice était décalé dès qu'une telle SPEED précédait la question interrompue, pas seulement quand elle était la dernière.

**Décision.** `SqliteGameRepository.reopen` lit le statut et `GAM_CURRENT_QUESTION_INDEX` de la partie : `QUESTION_CLOSED` rouvre à l'indice + 1, `QUESTION_TITLE`, `QUESTION_OPEN` et `QUESTION_BUZZED` rouvrent à l'indice courant (la question est rejouée, ses réponses n'étant pas enregistrées). La lecture et l'écriture restent une transaction. Aucun changement de schéma.

- **Écartées** : une ligne enregistrée par question fermée, même sans gagnant (migration, temps et scores à neutraliser, `hasAnswerFor` modifié) ; laisser la dette.

**Conséquences.** CA-3 précisé. La dette « la dernière question fermée rouvre sans question » (#276) reste : l'indice dépasse le quiz. Preuve : `sqlite-game-repository.test.ts` (trois rouges sur assertion) et `hub-game-recovery.test.ts` sur processus réel ; mutation 100 %.

---

## #280 — feat(websocket): trace each WebSocket message with a correlation id

*US-022 CA-23, CA-24 et CA-10 côté WebSocket. Périmètre (CA-23 et CA-24 seulement) et mécanisme (contexte asynchrone) choisis par Olivier le 2026-12-24 (cartes de décision).*

**Contexte.** US-022 écrit la propagation par un objet `context` passé de fonction en fonction (`{ ...context, correlationId }`). Le journal WebSocket est écrit par `PinoWsEventReporter`, une trentaine de méthodes appelées depuis la route, la session, le battement et les minuteurs : y passer un identifiant changerait chacune de leurs signatures.

**Décision.**
1. **Chaque message reçu reçoit un UUIDv7** (CA-23) : `handleMessage` de `ws-route.ts` le demande à `WsRouteConfiguration.messageIds` (`UuidGenerator`, injecté comme `requestIds` côté HTTP, `Uuidv7Generator` à la composition) avant tout traitement, le message d'authentification, `auth_refresh` et la demande de `game_state` compris.
2. **Un contexte asynchrone porte l'identifiant** (CA-24) : `src/common/correlation-context.ts` (`AsyncLocalStorage`) entoure le traitement du message, `await` compris ; `PinoWsEventReporter` lit le contexte et ajoute `correlation_id` à chaque ligne quand il existe. Ni la signature du reporter ni les constructeurs ne changent.
3. **Hors message, pas d'identifiant** (CA-10) : `WEBSOCKET_CONNECTED`, `WEBSOCKET_RATE_LIMITED`, `WEBSOCKET_DISCONNECTED` ne sont pas écrits dans un message. Un minuteur planifié pendant un message hériterait du contexte avec `setTimeout` : `SystemScheduler` exécute ses callbacks hors contexte (`storage.exit`), donc le battement, l'expiration du jeton et le minuteur de question n'ont pas d'identifiant.
4. **Seul l'identifiant est ajouté** : aucun jeton, mot de passe ni contenu brut (CA-32) ; un test sur le hub assemblé prouve que le jeton du message d'authentification n'est sur aucune ligne.

**Écartées** : passer l'identifiant en paramètre du reporter (une trentaine de méthodes, et leurs appelants, modifiées) ; un reporter par message (un objet de plus par message, constructeurs modifiés) ; un `mixin` pino (le reporter reçoit un logger déjà construit, et le contexte est un détail du hub, pas du logger) ; laisser les minuteurs hériter (un `WEBSOCKET_HEARTBEAT_TIMEOUT` porterait l'identifiant du message qui l'a planifié, contre CA-10).

**Constats d'office.** Le contexte ne couvre que le reporter WebSocket : un journal écrit par un autre logger pendant un message (`pino()` des services, `PinoSoundReporter`) n'a pas d'identifiant ; ce n'est pas demandé par CA-24, qui parle des logs produits par le traitement du message, mais c'est une dette. CA-25 et CA-26 (contenu brut en `DEBUG`), CA-1 à CA-5, la rotation et le SQL restent à faire.

---

## #281 — fix(games): resume the last closed question after a crash

*US-019 CA-3, dette « la dernière question fermée rouvre sans question » (#276, #279). Choix d'Olivier le 2026-12-24 (cartes de décision).*

**Contexte.** `reopen` rouvre une partie `QUESTION_CLOSED` à l'indice + 1 sans regarder le quiz : sur la dernière question, l'indice dépassait le quiz et le titre répondait `NO_MORE_QUESTIONS` sans passer en `COMPLETED`.

**Décision.** `GameRecovery` demande à `QuizQuestions.hasQuestionAt(quiz, indice + 1)` : quand la partie est `QUESTION_CLOSED` et qu'il n'y a pas de question après, elle n'est pas rouverte. Elle reste `QUESTION_CLOSED` à son indice (le buzzer reconnecté reçoit son `question_result`, CA-34) et le maître passe à la suite, ce qui la termine par le chemin existant (`moveToNextQuestion`). Le journal reste `GAME_RECOVERED`, avec `old_status` `QUESTION_CLOSED` et l'indice de la dernière question. `InterruptedGame` porte `quiz_id` et `current_question_index`.

- **Écartées** : terminer la partie au démarrage (le hub inventerait une fin sans le maître) ; rouvrir la dernière question (scores déjà enregistrés, doublons) ; un événement de journal dédié.

**Conséquences.** CA-3 précisé (spec v1.8). Dette retirée de `DEBTS.md`. Preuve : `game-recovery.test.ts`, `sqlite-game-repository.test.ts`, `hub-game-recovery.test.ts` sur processus réel ; mutation 100 %. Un quiz supprimé ou réduit entre le crash et la reprise est traité comme « pas de question après » (partie laissée fermée).

## #282 — feat(games): free the SPEED question when the buzzer holding it disconnects

**Contexte.** En `QUESTION_BUZZED` le chrono est suspendu (#143) et seul `validate_answer` ou `invalidate_answer` du maître en sort. Si le buzzer détenteur se déconnecte (batterie, Wi-Fi), la question reste verrouillée : aucun autre joueur ne peut buzzer, et le maître doit invalider un joueur absent (DEBTS.md, « Surplus du relevé SPEED »).

**Décision.** Choix d'Olivier (carte du 2026-12-24) : la fermeture de la connexion du détenteur vaut `invalidate_answer` du maître (US-012 CA-26a). Le détenteur est invalidé, la question rouvre avec le temps restant ou se clôt faute de joueur disponible (CA-25). Le pilote reçoit le sujet du buzzer parti (`invalidateAnswer(heldBy)`) : un autre buzzer, ou un buzzer qui ne détient pas la question, ne change rien. Une connexion remplacée (`4004`) ne libère rien.

- **Écartées** : un délai de grâce avant de libérer (aucune horloge de plus à prouver, la reconnexion rejoue `buzz_invalidated`) ; laisser le maître décider seul (le verrou sans issue est le problème).

**Conséquences.** US-012 CA-26a. Dette « buzzer déconnecté en `QUESTION_BUZZED` » soldée dans `DEBTS.md`.

## #283 — feat(games): tolerate a brief disconnection of the buzzer holding the SPEED question

**Contexte.** La décision #282 invalide le détenteur dès la fermeture de sa connexion. Une coupure de quelques secondes (Wi-Fi, veille) lui fait perdre la question alors qu'il revient aussitôt ; #282 avait écarté un délai de grâce faute d'horloge à prouver, et la limite a été relevée sur la PR #440.

**Décision.** Choix d'Olivier (quatre cartes du 2026-12-24) : (1) délai de grâce de 5 secondes, constante, sans variable d'environnement ; (2) le chrono reste suspendu pendant le délai, comme en `QUESTION_BUZZED` (#143), aucune horloge de jeu ne repart ; (3) le détenteur qui revient dans le délai garde la question, sans nouveau message de protocole ; (4) `validate_answer` ou `invalidate_answer` du maître pendant le délai s'appliquent et l'annulent. À l'échéance, un détenteur toujours déconnecté est invalidé comme au CA-26a de #282.

- **Écartées** : délai configurable (YAGNI) ; chrono qui repart pendant le délai (réouverture partielle puis reverrouillage) ; message d'absence au maître (protocole à aligner côté Angular et firmware) ; décision du maître refusée pendant le délai.

**Conséquences.** US-012 CA-26a modifié, CA-26b et CA-26c ajoutés. Le délai est armé pour tout buzzer qui se déconnecte ; son échéance ne change rien si ce buzzer ne détient pas la question. Un départ de l'admin ne touche pas au délai.

## #284 — feat(websocket): announce the time left on buzz_locked

**Contexte.** Le chrono SPEED est suspendu au buzz (#143) et reprend à `buzz_unlocked`, qui porte `remaining_seconds` (#152). `buzz_locked` ne portait aucun temps : les autres buzzers et Angular ne le connaissaient qu'à la réouverture (dette du « surplus du relevé SPEED »).

**Décision.** Choix d'Olivier (deux cartes du 2026-12-24) : (1) `buzz_locked` porte `remaining_seconds`, temps restant au buzz arrondi au supérieur, même champ et même arrondi que `buzz_unlocked` ; pas de `remaining_ms` ; (2) le `buzz_locked` rejoué à une reconnexion (US-019 CA-36) porte la même valeur que l'original, le chrono étant figé pendant le verrou.

- **Écartées** : `remaining_ms` seul ou en plus (second format de temps) ; ne pas l'ajouter au rejeu (écart entre original et rejeu).

**Conséquences.** US-012 CA-16 et US-019 CA-36 modifiés ; champ additif, les clients actuels l'ignorent. Angular et firmware recopient `messages.json` (gardes CI) et affichent le temps dans des sessions à eux. La dette « `buzz_locked` sans temps restant » est retirée de DEBTS.md.

## #285 — feat(websocket): send timer_tick every five seconds while a question timer runs

**Contexte.** US-011 CA-11 et US-012 CA-9 prévoient un `timer_tick { remaining_seconds }` toutes les 5 s ; le hub ne l'émettait pas (décision #132, dette « `timer_tick` »). Les clients (Angular, firmware) comptent le temps depuis `started_at` et `time_limit`, et reçoivent `remaining_seconds` sur `buzz_locked` (#284), `buzz_unlocked` (#152) et le rejeu.

**Décision.** Choix d'Olivier (trois cartes du 2026-12-25) : (1) destinataires : tous les buzzers connectés et l'admin connecté, comme `timer_end` ; (2) cadence : le premier tick part 5 s après l'ouverture (`question_choices` ou `question_open`) ou après la reprise d'une SPEED (`buzz_unlocked`), puis toutes les 5 s ; aucun tick quand il ne reste aucun temps, `timer_end` ou la clôture le disent ; arrondi au supérieur (#152) ; (3) périmètre : MCQ et SPEED ensemble.

- Les ticks appartiennent au chrono de la question : ils s'arrêtent avec lui (correction, buzz, `IN_ERROR`) et au premier tick pour lequel le pilote n'a pas de temps à dire (chrono fini, suspendu par un buzz, ou d'une autre question). `GamePilot.secondsLeft(open)` répond.
- Aucun rejeu à une reconnexion (US-019 CA-40) : le rejeu porte déjà `remaining_seconds`.
- **Écartées** : un tick immédiat à l'ouverture (redondant avec `time_limit`) ; des ticks calés sur les multiples de 5 s après une reprise (intervalle irrégulier) ; un tick à 0 (`timer_end` le dit).

**Conséquences.** CDC : US-011 CA-11, US-012 CA-9 et CA-13, US-019 CA-40 modifiés. `docs/protocol/messages.json` reçoit `timer_tick` (hub vers admin et vers buzzer) : les gardes CI d'Angular et du firmware sont rouges jusqu'à la recopie du fichier. Les dettes `timer_tick` de DEBTS.md sont retirées.
- À challenger : la dérive des ticks, chacun étant programmé 5 s après le précédent, de quelques ms par tick ; sans effet à l'arrondi supérieur sur 60 s au plus.

## #286 — docs(specs): serve the hub over HTTPS with a pinned certificate

**Contexte.** Le firmware (US-FW-025, PR #330, décision #260) passe le buzzer en HTTPS : certificat auto-signé du hub, épinglé par son empreinte SHA-256 que le buzzer reçoit d'Angular à l'appairage Bluetooth. Il a écrit sa section « À reporter dans quiz-live-server » sans lire le code du hub. La porte Sonar du firmware (`cpp:S5332`) est rouge tant que le login est en HTTP.

**Décision.** Choix d'Olivier (cartes du 2026-12-25) : (1) **un seul port, tout en TLS** : le hub n'écoute plus en HTTP, `PORT` devient le port TLS, Angular, les e2e, les smokes et les tests passent en `https`/`wss` (Olivier a d'abord choisi deux ports, puis corrigé) ; (2) certificat généré par le hub avec la dépendance **`selfsigned`**. Décisions de l'agent, à challenger : route `GET /api/v1/certificate/fingerprint` réservée à l'`admin`, empreinte en hexadécimal minuscule du certificat DER ; dossier fixe `tls/` (hors versionnage, pas de variable d'environnement) ; clé et certificat réutilisés, **refus de démarrer** si un seul des deux fichiers existe ou s'ils ne vont pas ensemble (jamais de régénération silencieuse, qui changerait l'empreinte) ; contrôle du certificat avant la base ; empreinte affichée à la console pour la comparer à celle d'Angular ; RSA 2048 ; la découverte UDP (US-023) annonce le même `PORT`.

- **Écartées** : garder HTTP sur le même port ou en plus (les clients de test restaient intacts, mais le login admin restait en clair) ; `openssl` en sous-processus (absent sous Windows) ; certificat fourni à la main ; TLS sans vérification ; un nouveau champ `tls_port` dans la découverte (inutile avec un seul port).

**Conséquences.** CDC : US-024 créée ; US-001 CA-3 et CA-4, US-009 CA-2, US-016 CA-50 et CA-51, US-017 CA-37, US-023 CA-2, `CONVENTIONS-TECHNIQUES.md` (`SERVER_BASE_URL`) et `VISION.md` modifiés. DEBTS.md : quatre dettes ajoutées (dont les .png non régénérés des diagrammes d'US-001 et d'US-009) (l'état « cadrée, non codée » est suivi par US-024 et VISION, pas par une dette). Le code reste à faire : tranche 2 du découpage. Les tranches 2 (hub) et 3 (Angular) se déploient ensemble. À reporter : Angular (confiance au certificat, `https`/`wss`, lecture de l'empreinte), firmware (route et casse de l'empreinte, section « Impact sur les clients » d'US-024).
- À challenger : un port unique casse tout client resté en HTTP, y compris les scripts de smoke déjà écrits ; la première confiance du certificat reste manuelle ; le choix RSA 2048 n'est pas mesuré.

---

## #287 — feat(websocket): answer a malformed token renewal with an INVALID_MESSAGE error

*US-021 CA-16 et CA-17 ; US-011 CA-43 reste repoussé hors `auth_refresh`. Prolonge #165 point 5 et #172 point 1.*

**Contexte.** Un `auth_refresh` sans `token`, ou au `token` non chaîne, était ignoré (`WARN`, #172) ; le CDC demande `error` `INVALID_MESSAGE`, connexion maintenue. Aucun client du projet n'en envoie un.

**Décision.** Choix d'Olivier (cartes du 2026-12-25).
1. **Périmètre : `auth_refresh` seul.** `answer` sans valeur reste ignoré (`INVALID_VALUE`, CA-20 prime, #138) ; un type absent ou inconnu (CA-41) et un JSON invalide (CA-42) restent ignorés au `WARN`.
2. **Texte : `Missing or invalid field: token.`**, même forme que `sound_id`, `targets` et `media` ; `error-codes.md` est aligné (il disait `Missing or invalid 'token' field.`).
3. **Destinataire et rôles.** L'émetteur seul, admin ou buzzer ; le champ mal typé est vu avant le rôle et avant la fin de l'authentification (#10, #172). La connexion reste ouverte.
4. **Journal.** Le `WARN` `invalid_message` (`messageIgnored`) est conservé en plus de l'`error` : un message mal formé reste visible dans le journal.
5. **Mise en oeuvre.** `classifyIncomingMessage` rend le verdict `malformed_token` (au lieu de `ignored`) ; `ws-route.ts` envoie l'erreur.

- **Écartées** : étendre à `answer` (change CA-20, #138) ; un `INVALID_MESSAGE` générique pour tout message mal formé (change CA-41 et CA-42, session `docs(specs)`).

**Conséquences.** `docs/protocol/messages.json` reçoit l'`error` `INVALID_MESSAGE` « token » (hub vers buzzer) : les gardes CI d'Angular et du firmware sont rouges jusqu'à la recopie du fichier. Dette US-021 CA-16 et CA-17 soldée ; US-011 CA-43 raccourcie.
- À challenger : (a) le `WARN` gardé en plus de l'`error` ; (b) l'exemple du protocole n'est joué qu'avec un buzzer (l'admin reçoit la même erreur, prouvée à `ws-route.test.ts`).

## #288 — feat(websocket): tell the buzzer that holds a SPEED question the time left

*US-012 CA-15 ; US-019 CA-36. Solde la dette de #284 (« `buzz_accepted` ne porte pas le temps restant »).*

**Contexte.** `buzz_locked` porte `remaining_seconds` (#284) pour les autres buzzers et Angular ; le détenteur, lui, recevait `buzz_accepted` nu. Le firmware affiche le temps restant sur les écrans SPEED (PR #327, #328) et ne peut pas le montrer sur « À toi ! » sans cette valeur.

**Décision.** Choix d'Olivier (carte « Temps restant sur À toi ! » du 2026-12-25).
1. `buzz_accepted` porte `remaining_seconds`, **le même nombre que `buzz_locked`** : temps restant au buzz, arrondi au supérieur (#152), suspendu jusqu'à `buzz_unlocked` (#143).
2. Le **rejeu** de `buzz_accepted` à la reconnexion du détenteur (US-019 CA-36) porte le même champ, recalculé comme celui de `buzz_locked`.
3. Champ **obligatoire** côté hub : un client qui l'ignore (firmware ou Angular plus anciens) n'est pas gêné.

**Conséquences.** `docs/protocol/messages.json` change (`buzz_accepted` reçoit `remaining_seconds`) : les gardes CI d'Angular et du firmware sont rouges jusqu'à la recopie. Suite : firmware affiche le temps sur « À toi ! ».

## #289 — feat(tls): serve the hub over HTTPS with a pinned certificate

*US-024 CA-1 à CA-16, code de #286 (tranche 2 d'US-FW-025).*

**Contexte.** #286 a cadré le hub en TLS seul, sans code, et laissé à prouver les sorties de `selfsigned`, `X509Certificate.raw` et la fermeture d'une connexion HTTP en clair. Les trois sont confirmées.

**Décision.**
1. **Angular n'affiche pas l'empreinte** (choix d'Olivier, carte du 2026-12-26) : US-024 supposait l'inverse (CA-11, impact Angular, constat 2). La console du hub la donne toujours, pour le diagnostic.
2. **Certificat** (choix de l'agent) : `DiskHubCertificate` lit, crée ou refuse ; `selfSignedCertificate` génère. Écriture qui ne remplace jamais un fichier, clé lisible par son seul propriétaire (`0600`, sans effet sous Windows). Si l'écriture du certificat échoue, la clé qui vient d'être écrite est retirée. Un arrêt entre l'écriture de la clé et celle du certificat laisse une clé seule : refus au démarrage suivant, dont le message dit quoi faire (CA-3).
3. **Place du contrôle** : après `DISCOVERY_PORT` et avant `SQLITE_DB_PATH` (CA-16 à la lettre). Un premier démarrage refusé pour la base laisse donc un certificat, réutilisé ensuite.
4. **Tests** : un certificat jetable par exécution (`globalSetup` de Vitest), auquel les clients de test font confiance (`tls.setDefaultCACertificates`). Le TLS n'est désactivé nulle part, aucune clé n'est versionnée.

- **Écartées** : `NODE_TLS_REJECT_UNAUTHORIZED=0` dans les tests (ne verrait pas un mauvais certificat) ; une clé de test versionnée (secret dans le dépôt) ; un certificat par hub de test (une clé RSA à chaque démarrage).

**Conséquences.** Un client resté en `http://` ou `ws://` ne joint plus le hub : Angular (tranche 3) se fusionne juste après. `docs/protocol/messages.json` change (URL en `https`) : à recopier côté Angular et firmware. US-001 : ordre des contrôles complété.
- À challenger : la clé en `0600` et l'écriture sans remplacement, que le CDC ne demande pas.

## #290 — docs(install): guide the borrower through the Windows firewall

*US-023 constat 4, US-024 constat 3. Solde la dette « Notice du pare-feu Windows du PC de l'emprunteur » (#271).*

**Contexte.** Sur le PC de l'emprunteur, un réseau « Public » ou un refus donné à Windows laisse le hub injoignable, sans message. Perdre `tls/` oblige à réappairer tous les buzzers. Rien ne le disait.

**Décision.** Choix d'Olivier (carte de cadrage du 2026-12-27 : « Réseau complet + sauvegarde tls/ »).
1. Une notice, `docs/INSTALLATION-WINDOWS.md` : pare-feu, autres causes d'injoignabilité, sauvegarde de `tls/`.
2. Règles **par port**, sur le profil **privé** et limitées au sous-réseau local (choix de l'agent).

- **Écartées** : une règle pour `node.exe` (tout programme Node du PC) ; des règles sur le profil public ; un script à lancer (du code à maintenir pour quatre commandes).

**Conséquences.** La notice reprend les ports, les messages de la console et les écrans du buzzer : elle se met à jour avec eux.

## #291 — docs(architecture): describe the v2 network

> ⛔ **V2 future : ce n'est PAS la version à implémenter actuellement.** Cette décision ne change ni le code, ni une US, ni la v1 en vigueur. Aucune session ne s'en sert comme cible sans une demande explicite d'Olivier.

**Contexte.** En v1, chaque maison oblige à ressaisir le Wi-Fi, réappairer les buzzers et ouvrir le pare-feu du PC. Olivier veut décrire dès maintenant une v2 où un Raspberry Pi porte le hub, l'application et un Wi-Fi dédié.

**Décision.** Choix d'Olivier (cartes du 2026-12-27), numérotés comme dans [`docs/architecture/v2/reseau.md`](../architecture/v2/reseau.md) :
- **C1** : Réseau fermé et sécurisé, sans lien avec Internet ni avec la box ; maître du jeu toujours sur le Wi-Fi du kit. Remplace, pour la v2, le refus du 2026-12-19 (décision firmware #239).
- **C2** : Le Pi émet le Wi-Fi seul, si un essai à 12 appareils réussit ; sinon un routeur de voyage.
- **C3** : HTTPS avec le certificat actuel du hub, avertissement du navigateur accepté une fois par appareil.
- **C4** : Appairage Bluetooth gardé, une fois par buzzer, par Olivier.
- **C5** : Écran de connexion pour le maître du jeu.
- **C6** : Musique d'une question jouée une seule fois, par une enceinte branchée au Pi ; jingles et sons système gardés sur les buzzers.
- **C7** : Buzzer attribué à l'appel du joueur dans le lobby, et non plus par ordre d'allumage.
- **C8** : Buzzer qui réessaie sans fin quand il perd le Pi ; plus d'écran « Hors jeu ».
- **C9** : Blind test : musique pendant la question de rapidité, coupée au buzz, reprise après une mauvaise réponse.
- **C10** : Pas de page « spectateurs ».
- **C11** : Quiz préparés sur le PC d'Olivier, puis envoyés dans le kit.
- **C12** : Arrêt du kit par le bouton du boîtier seulement.
- **C13** : Couronne de LED possible sur le boîtier central, en option.
- **Forme** : un document dans ce dépôt, sans US v2, pour ne rien coder par erreur.

- **Écartées** : voir la section 3 du document.

**Conséquences.** La v1 reste seule en vigueur (US-023, US-024, notice Windows). Les points ouverts de la v2 restent dans son document et n'entrent pas dans `DEBTS.md`, qui ne tient que la v1.
- À challenger : les sections 4 à 7 (adresses, port 443, modèle du Pi) sont des propositions de l'agent.

## #292 — fix(startup): refuse to start on a read-only database

*US-001/CA-9 (cellule du tableau, détail, spécifications propres, périmètre, deux diagrammes `.mmd`), `CONVENTIONS-TECHNIQUES.md` (`SQLITE_DB_PATH`), US-002/CA-9 (la phrase sur le hub), `ETAT-DES-LIEUX-socle-hub.md`. **Remplace la décision #69** (points 1 à 4 et 7) et, dans la décision #70, les constats « le hub démarre » sur une base à tables en lecture seule ou dans un dossier fermé par ACL.*

**Contexte.** Par la décision #69, un hub dont la base contenait déjà ses tables démarrait en lecture seule, annonçait un démarrage normal, puis répondait `500` à chaque écriture : le maître du jeu ne l'apprenait qu'à la première écriture. Sondé le 2026-12-28 (Linux, compte non-root, better-sqlite3 du dépôt, journal `delete` et `WAL`) : `BEGIN IMMEDIATE` suivi d'un `ROLLBACK` **réussit** sur un fichier en lecture seule et dans un dossier en lecture seule ; une écriture (`PRAGMA user_version`) y échoue avec `attempt to write a readonly database`, et le fichier reste identique après le `ROLLBACK`.

**Décision.**
1. **Choix d'Olivier (2026-12-28)** : quand le hub ne peut pas écrire dans sa base (fichier existant en lecture seule, dossier non inscriptible, verrou d'écriture tenu par un autre programme), `npm start` refuse de démarrer : code `1`, `Server starting failed: <cause>`, rien n'écoute (ni TCP ni découverte UDP).
2. **Forme (choix de l'agent)** : `checkDatabaseWritable` écrit `user_version` dans une transaction toujours annulée, après la création des tables et avant la reprise de partie.
3. **Choix d'Olivier (2026-12-28)** : un verrou tenu par un autre programme est refusé aussi, après l'attente de SQLite (`Server starting failed: database is locked`) ; aucune exception pour `SQLITE_BUSY`.
4. Le seed ne change pas : la décision #72 reste en vigueur, et le seed diffère désormais du hub sur une base en lecture seule qui a ses comptes.
5. US-019 CA-9 ne change pas (un échec de la reprise n'arrête pas le démarrage) : une base non inscriptible est refusée avant la reprise, partie interrompue ou non.

**Conséquences.**
- Non sondé sous Windows depuis ce changement (smoke test d'Olivier demandé). D'après la décision #70, l'attribut « lecture seule » d'un dossier y est sans effet.
- Des droits retirés pendant que le hub tourne donnent toujours des `500`.
- Toute autre erreur d'écriture au démarrage (disque plein, erreur d'entrée-sortie) refuse aussi le démarrage : raisonné, non sondé.
- Les `.png` d'US-001 ne sont pas régénérés (dette existante).

## #293 — fix(websocket): isolate the sends to a single recipient

*`ws-route.ts` (`sendToOne`), US-009 CA-24 ; suite de #248, qui avait écarté ces envois de son périmètre.*

**Contexte.** Après #248, six envois à un seul destinataire levaient encore vers l'appelant : le résultat d'un participant, `buzz_invalidated`, `all_answered`, `player_answered` et les deux résumés de question. Celui qui était envoyé à l'admin émetteur fermait sa socket en `1011` (US-009 CA-24), les autres étaient rattrapés par `internalError` (#247).

**Décision** (choix d'Olivier, 2026-12-29, « 6 envois, journal seul »).
1. **Isolement.** Ces six envois passent par `sendToOne`, qui réutilise `sendTo` (`buzzer-delivery.ts`) : un `send` qui lève est journalisé (`BROADCAST_SEND_FAILED`, `message_type` = le `type` du message) et rien n'est jeté. Les autres envois du même évènement partent.
2. **Résumé à l'admin émetteur.** Il ne ferme plus la socket en `1011` : journal seul, comme pour la copie de l'admin dans une diffusion (#248). C'est l'amendement de US-009 CA-24 resté en suspens depuis #248, pour ces envois seulement.
3. **Hors périmètre.** Les réponses directes à l'émetteur (`answer_received`, `buzz_accepted`, erreurs) gardent le `1011` ; elles sont nommées en dette.

- **Écartées** : isoler aussi ces réponses (≈ 20 sites, et la socket de l'émetteur fermée n'est plus signalée) ; un évènement de journal par type de message.

Preuve : 8 tests nés rouges dans `ws-route.test.ts` (un par site, socket qui lève sur le type visé), verts après le fix ; `mutation:changed` sans survivant.

**Conséquences.**
- `DEBTS.md` : la dette des envois à un seul destinataire est supprimée ; une dette nomme les réponses directes à l'émetteur.
- US-009 CA-24 : le tableau des CA n'est pas modifié (aucun CA ne décrit un envoi qui lève).

## #294 — fix(websocket): close the socket of a buzzer that missed a message

*`ws-route.ts`, US-019 CA-49 ; suite de #248 et #293, dette « message manqué non rejoué ».*

**Contexte.** Un `send` qui lève vers un buzzer est journalisé (`BROADCAST_SEND_FAILED`) et les autres destinataires sont servis (#248, #293), mais la socket du buzzer manqué reste ouverte : il ne se reconnecte pas, donc le rejeu de US-019 (CA-27) ne lui parvient jamais.

**Décision** (choix d'Olivier, 2026-12-29, « fermer la socket en échec (1011) »).
1. Après le journal, le hub ferme la socket du buzzer dont l'envoi a levé, en `1011` ; il se reconnecte et reçoit le rejeu existant.
2. Hors périmètre : `timer_tick` (le suivant arrive), l'admin, les sons.
3. Une fermeture qui lève à son tour est avalée.
4. Le buzzer rejoue l'état courant (CA-27), pas le message perdu : un `timer_end` manqué se retrouve dans le `question_result` rejoué ; `buzz_unlocked` et `intermediate_ranking` ne sont pas rejoués (dette nommée).

- **Écartées** : réessayer l'envoi (ne traite pas la socket morte) ; étendre le rejeu à `buzz_unlocked` et `intermediate_ranking` (autre PR).

**Conséquences.**
- `DEBTS.md` : la dette « message manqué non rejoué » est supprimée ; une dette nomme `buzz_unlocked` et `intermediate_ranking` non rejoués.

## #295 — feat(websocket): replay the intermediate ranking to a reconnecting buzzer

*`default-game-pilot.ts`, US-019 CA-50 à CA-53, US-014 CA-10 ; solde la dette « `buzz_unlocked` et `intermediate_ranking` non rejoués » (#294).*

**Contexte.** Un buzzer fermé en `1011` après un envoi manqué (#294) se reconnecte et reçoit le rejeu de l'état courant (CA-27). Un `intermediate_ranking` manqué ne s'y retrouvait pas : ni en `OPEN`, ni après le `question_result`. `buzz_unlocked`, lui, remet en jeu par `question_open` rejoué (CA-31).

**Décision** (choix d'Olivier, 2026-12-29, « classement rejoué, `buzz_unlocked` prouvé »).
1. Le pilote retient le dernier `intermediate_ranking` envoyé (partie, rang, statut) ; il est rejoué au buzzer qui s'authentifie dans ce même statut, au même rang, après le reste du rejeu (en `QUESTION_CLOSED`, après le `question_result`).
2. Il n'est plus rejoué dès que le statut ou le rang change : pas de classement périmé. Mémoire vide après redémarrage : rien (comme CA-38).
3. `buzz_unlocked` n'est pas rejoué : un test prouve que `question_open` rejoué le couvre (CA-53).

- **Écartées** : rejouer aussi `buzz_unlocked` (doublon de `question_open`, message de plus à faire accepter au firmware) ; ne rien rejouer et clore la dette par le CDC.

**Conséquences.**
- `DEBTS.md` : la dette est supprimée.

## #296 — refactor(websocket): write buzzer targeting once

*`connection-registry.ts`, `ws-route.ts`, `system-sounds.ts` ; solde la dette « Ciblage des buzzers dupliqué ».*

**Contexte.** « Tous les buzzers connectés sauf ces sujets » et « le buzzer de ce sujet » s'écrivaient chacun à deux endroits : la route, pour les messages, et `SystemSounds`, pour les sons.

**Décision** (choix d'Olivier, « les deux paires, dans le registre »).
1. `ConnectionRegistry` porte les deux ciblages : `playersExcept(exceptSubs)` et `playersOf(sub)`.
2. `playersOf` rend une liste, vide quand le buzzer n'est pas connecté ou qu'aucun sujet n'est donné : la route et les sons la parcourent sans tester `null`, et `deliver` garde son type.
3. `buzzer(sub)` reste pour les lectures de connexion (session, délai de grâce), qui ne sont pas des envois.

- **Écartées** : une classe de ciblage à part (deux filtres sur la liste du registre) ; `buzzer(sub)` élargi à `null` pour les envois (le test de `null` serait un mutant équivalent) ; le filtre par `username` de `requestedBuzzers` (autre critère, inchangé).

**Conséquences.**
- `DEBTS.md` : la dette est supprimée. La mention d'un critère différent en #197 reste vraie pour le filtre par `username`.

---

## #297 — feat(results): serve partial results of a game in error

*US-013 CA-7 réécrit, CA-17 à CA-20 ajoutés. Choix d'Olivier le 2026-12-29 (cartes de décision) : seulement les questions jouées ; `200` avec des scores à zéro quand rien n'est enregistré.*

**Contexte.** Depuis #277 une partie peut finir `IN_ERROR`, mais `GET /api/v1/games/:id/results` la refusait en `409` (#273), alors que les questions clôturées avant l'erreur sont en base avec leurs scores. Angular ne pouvait pas livrer « Voir les résultats partiels » (US-ANG-010 CA-25).

**Décision.**
1. Une partie `IN_ERROR` répond `200`, au format de CA-1 ; `status` dit que les résultats sont partiels. Aucun champ ajouté.
2. `questions` ne liste que les questions jouées : rang avant `GAM_CURRENT_QUESTION_INDEX`, ou réponses enregistrées. Une partie `COMPLETED` garde toutes les questions du quiz (#273).
3. Aucune question enregistrée : `200`, participants à zéro, `questions: []` (comme CA-10).
4. Les autres statuts restent en `409 GAME_NOT_COMPLETED`. Le code ne change pas ; son message cite aussi les parties en erreur (choix de l'agent, constat d'office : l'ancien texte devenait faux).

- **Écartées** : toutes les questions du quiz (une question jamais posée se lirait comme une SPEED sans gagnant) ; un champ « jouée » par question (change aussi le format des parties terminées) ; `409` tant que rien n'est enregistré (un second cas à traiter pour Angular).

**Conséquences.** `GameResultsReader` porte `currentQuestionIndexOf`. Pas de migration. Une SPEED sans gagnant clôturée juste avant l'erreur n'est pas listée (dette nommée). Preuve : `default-game-results-service.test.ts`, et `game-in-error-hub.test.ts` sur le hub assemblé, la base refusant l'écriture par un déclencheur SQLite. Suite côté Angular : « Voir » d'une partie `IN_ERROR`.

---

## #298 — feat(games): tell each buzzer the name of its player

*US-010 CA-69 et US-019 CA-18 amendés. Choix d'Olivier le 2026-12-29 (carte de décision) : le hub envoie le nom, le buzzer ne le demande pas.*

**Contexte.** Le bandeau du buzzer montre `quiz_buzzer_NN` pendant la partie : le hub assigne les buzzers aux participants au démarrage (US-010 CA-65) sans dire à chacun son joueur, et `game_resumed` ne porte pas de nom. US-FW-009 CA-2 du firmware attendait ce message.

**Décision.**
1. `game_started` et `game_resumed` portent `participant_name`, le nom du participant de ce buzzer, tel que renommé avant le démarrage (CA-37).
2. Buzzer sans participant : `participant_name: null`, champ présent, comme `buzzer_username: null` ailleurs (choix de l'agent). Le buzzer sait ainsi qu'il doit quitter le nom d'une partie précédente.
3. Rien avant le démarrage : aucun buzzer n'a encore de participant.

- **Écartées** : le buzzer cherche sa ligne dans `game_state_sync` par `request_game_state` (un aller-retour et toute la liste des participants à lire sur la carte) ; un message nouveau (`game_started` et `game_resumed` partent déjà aux deux seuls moments où le nom est connu).

**Conséquences.** `game_started` n'est plus identique pour tous les buzzers : `GameStartAnnouncer.announce` reçoit les sièges de la partie (`PlayerSeat`). `docs/protocol/messages.json` change : ses copies dans quiz-live-buzzer et quiz-live-angular sont à mettre à jour, leur garde de CI est rouge d'ici là. Suite : le firmware affiche le nom (US-FW-009 CA-2).

---

## #299 — feat(games): announce an abandoned game to the buzzers and the admin

*US-010 CA-70 ajouté, constat « aucun message de suppression » levé (dette #157). Choix d'Olivier le 2026-12-30 (cartes de décision).*

**Contexte.** `DELETE /api/v1/games/:id` oubliait la partie côté pilote et la supprimait en base sans rien envoyer en WebSocket : un buzzer restait figé sur la dernière question, ses `answer` et `buzz` ignorés en `INVALID_STATE`, et le chrono de la partie supprimée continuait d'envoyer des `timer_tick`.

**Décision.**
1. Nouveau message `game_abandoned` `{ type, game_id }`, envoyé par le hub après l'écriture de la suppression.
2. Destinataires : chaque buzzer connecté (avec ou sans participant) et l'admin connecté, un second onglet compris.
3. Cas : le `DELETE` d'une partie démarrée et non terminée (`OPEN`, `QUESTION_*`). `PENDING` (aucun buzzer n'a reçu `game_started`), `COMPLETED` et `IN_ERROR` n'envoient rien (choix de l'agent) ; `PUT` `OPEN → COMPLETED` hors périmètre.
4. Le chrono de la question en cours est annulé avant l'envoi : plus de `timer_tick` après l'annonce.

- **Écartées** : `game_state_sync` sans partie (le firmware devrait distinguer « aucune partie » d'un état normal) ; fermer les sockets avec un code dédié (ressemble à une panne).

**Conséquences.** `docs/protocol/messages.json` change : ses copies dans quiz-live-buzzer et quiz-live-angular sont à mettre à jour. Le firmware devra décoder `game_abandoned`, quitter l'écran de la question, afficher « partie abandonnée » et revenir à l'attente d'une partie ; Angular devra réagir au message de l'admin (retour à la liste). Le message n'est pas rejoué à une reconnexion : après la suppression, `game_state_sync` ne porte aucune partie.

---

## #300 — feat(websocket): replay the final ranking to a reconnecting buzzer

*`default-game-pilot.ts`, `connection-session.ts`, US-019 CA-54 ajouté, CA-20 amendé ; solde la dette « client déconnecté à la fin de partie » (#120, #142). Choix d'Olivier le 2026-12-30 (cartes de décision).*

**Contexte.** Un buzzer qui se reconnecte après la fin de partie ne recevait rien : `resumptionOf` et `replayOf` ne lisent que la partie active, qu'une partie `COMPLETED` n'est plus (#117). S'il avait manqué `game_completed`, il restait sur sa dernière question.

**Décision.**
1. Un buzzer qui s'authentifie alors que la dernière partie est `COMPLETED` reçoit `game_completed` seul, après `auth_success` : le message d'origine, sans `game_resumed` (le firmware n'a pas à lire un statut `COMPLETED`), avec ou sans siège comme à l'origine.
2. Le classement est recalculé des scores en base, tant que la dernière partie est terminée : il survit à un redémarrage du hub et s'arrête dès qu'une partie plus récente existe.
3. Rien pour l'admin (son sync porte déjà `ranking`), rien à un `auth_refresh`, `1011` si la lecture lève (CA-40).

- **Écartées** : mémoire du pilote seule, comme #295 (perdue au redémarrage alors que la base suffit) ; une seule fois par buzzer (le hub ne retient pas ce qu'il a envoyé, CA-39) ; `game_resumed` au statut `COMPLETED` d'abord (nouveau cas pour le firmware, journal en plus) ; réserver le message aux buzzers avec siège (diffère de la diffusion d'origine).

**Conséquences.** `DEBTS.md` : la dette est supprimée. Le firmware et Angular reçoivent déjà `game_completed` : aucun changement de `docs/protocol/messages.json`. Un buzzer reconnecté longtemps après, tant qu'aucune autre partie n'est créée, reçoit encore le classement : le firmware doit l'accepter à tout moment (à vérifier côté firmware).

---

## #301 — feat(games): announce a game ended by force to the buzzers

*US-010 CA-71 ajouté, CA-36 amendé ; solde le « hors périmètre » de #299 pour `PUT`/`PATCH` `OPEN → COMPLETED`. Choix d'Olivier le 2026-12-31 (cartes de décision).*

**Contexte.** `PUT` ou `PATCH` d'une partie `OPEN` vers `COMPLETED` n'envoyait rien en WebSocket : un buzzer restait sur son dernier écran alors que la partie était finie (#299 l'avait laissé hors périmètre).

**Décision.**
1. Le message est `game_completed` avec le classement, celui de la fin normale : le buzzer affiche déjà l'écran de fin.
2. Destinataires : les buzzers connectés, avec ou sans participant ; pas l'admin, qui a la réponse du `PUT` ou du `PATCH`.
3. Envoyé après l'écriture en base ; un échec d'envoi ne fait pas échouer la requête. Pas de son `GAME_END` (choix de l'agent, non demandé).

- **Écartées** : `game_abandoned` (renverrait les joueurs en attente sans classement) ; un nouveau message (CI Angular et firmware rouges jusqu'à la recopie de `messages.json`).

**Conséquences.** `docs/protocol/messages.json` ne change pas : le firmware et Angular décodent déjà `game_completed`. Le classement est recalculé des scores enregistrés, comme le rejeu de #300.

---

## #302 — fix(themes): rename a theme when only its accents change

*US-004 CA-22 précisé ; solde la dette « Comparaison de `updateTheme` insensible aux accents ». Choix d'Olivier le 2026-12-31 (carte de décision).*

**Contexte.** `updateTheme` comparait le nouveau nom au nom actuel en `sensitivity: 'base'`, qui ignore la casse et les accents : renommer « Cafe » en « Café » répondait `200` sans rien changer, alors que CA-22 ne demande que l'insensibilité à la casse.

**Décision.** « Même nom » = égal à la casse près (Unicode) et aux accents près distincts : `sensitivity: 'accent'`. « Cafe » → « Café » renomme ; « Géographie » → « GÉOGRAPHIE » répond `200` inchangé.

- **Écartées** : casse ASCII seule (alignée sur `COLLATE NOCASE`, mais « Café » → « CAFÉ » renommerait alors que « Cafe » → « CAFE » ne ferait rien) ; tout changement de lettre renomme, casse comprise (contredit CA-22).

**Conséquences.** Le repli ASCII de l'unicité (`getByName`) reste la dette « Repli de casse des accents » : « Café » et « CAFÉ » restent deux thèmes à la création mais un seul au renommage.

---

## #303 — feat(websocket): send buzzer_username in game_completed

*US-011 CA-31, US-010 CA-71 et US-019 CA-54 précisés ; `docs/protocol/messages.json` change. Choix d'Olivier le 2027-01-01 (carte de décision).*

**Contexte.** Le firmware (quiz-live-buzzer, PR #350) affiche la ligne du buzzer sous le podium quand une ligne de `game_completed` porte son `buzzer_username` ; le hub ne l'envoyait pas, un joueur au-delà de la 3e marche restait invisible sur sa carte.

**Décision.**
1. Chaque ligne de `ranking` de `game_completed` porte `buzzer_username` : le compte du buzzer du participant, `null` sans siège (même forme que `intermediate_ranking`).
2. Un seul message pour tous : fin normale (buzzers et admin), fin forcée (#301) et rejeu (#300).
3. Les usernames sont lus avant l'écriture de `COMPLETED` : une lecture qui échoue laisse la partie `QUESTION_CLOSED`. À la fin forcée, où la partie est déjà écrite, elle ne fait pas échouer la requête : les buzzers manquent le message.
4. Comme `trigger_next_question` attend maintenant cette lecture, le statut `QUESTION_CLOSED` est rejugé après l'attente, sans autre attente, avant l'écriture : un second `trigger_next_question` rapproché reçoit `INVALID_STATE` et `game_completed` n'est émis qu'une fois (`default-game-pilot.test.ts`, « asked twice »).

- **Écartée** : un message distinct pour les buzzers (deux formes à maintenir pour un champ que l'admin ignore sans mal).

**Conséquences.** Les gardes `messages.json` d'Angular et du firmware rougissent jusqu'à la recopie du fichier. Le `game_state_sync` de l'admin garde son `ranking` sans username.

---

## #304 — fix(quizzes): keep game results when a quiz is deleted

*US-008 CA-37 et CA-39, US-010 CA-15 et CA-47, US-005 CA-44a amendés, US-013 CA-21 ajouté ; remplace la cascade de #175 et la conséquence #178. Choix d'Olivier le 2027-01-01 (carte de décision) : garder les résultats et masquer le quiz.*

**Contexte.** Supprimer un quiz effaçait ses parties terminées, donc leurs résultats (US-013, livrée depuis #273) : la condition de réouverture de #175 était remplie.

**Décision.**
1. Un quiz joué est masqué, pas effacé : il sort de toutes les lectures de l'administrateur et son nom redevient libre. Ses parties gardent des résultats complets, car leurs questions se lisent dans le quiz. Un quiz jamais joué est effacé, comme avant.
2. Stockage (choix de l'agent) : une colonne `QUZ_HIDDEN_NAME`, ajoutée au démarrage aux bases existantes par `ALTER TABLE ... ADD COLUMN`. Elle porte le nom et le marqueur ; `QUZ_NAME` prend l'identifiant pour libérer la contrainte `UNIQUE`.
3. `GET /api/v1/games` porte `quiz_name` (choix de l'agent) : Angular lisait ce nom dans la liste des quiz, où un quiz supprimé n'est plus ; il aurait affiché un identifiant.
4. Une question d'un quiz masqué ne se supprime pas (`409 QUESTION_IN_GAME`, choix de l'agent) ; le quiz masqué est effacé avec sa dernière partie, dans la même transaction, ce qui libère ses questions.

- **Écartées** : refuser la suppression d'un quiz joué (les vieux quiz encombrent la liste) ; `SET NULL` sur `GAM_QUIZ_ID` et copie du nom et des questions dans la partie (reconstruit la table des parties, et copie ce que le quiz tient déjà) ; un indicateur booléen seul (le nom resterait pris, ou la table du quiz serait à reconstruire).

**Conséquences.** Angular annonce encore « Supprimer le quiz et ses N parties terminées ? » et affiche l'identifiant d'un quiz supprimé tant qu'il ne lit pas `quiz_name` : session `fix` à faire dans `quiz-live-angular`. Une base ouverte par ce hub puis par une version antérieure montrerait les quiz masqués, nommés par leur identifiant.

---

## #305 — feat(websocket): sync votes and buzzer after a reload

*US-019 CA-13 et CA-14 amendés, CA-55 à CA-58 ajoutés ; solde les dettes « `player_answered` non rejoué à un admin qui se reconnecte » (#138) et « Le sync d'une SPEED en `QUESTION_BUZZED` ne dit pas quel buzzer tient la question » (#162) ; `docs/protocol/messages.json` change. Cible accordée par Olivier le 2027-01-01 ; la forme des champs est un choix de l'agent.*

**Contexte.** Angular reprend une partie démarrée après un F5 (sa décision #346), mais le sync ne portait ni les votes, ni le détenteur du buzz, ni la correction. Si tous avaient voté avant le F5, `all_answered` n'était jamais redit et le maître attendait la fin du chrono pour corriger. Le temps restant d'une MCQ se calculait sur l'horloge du poste d'Angular.

**Décision.**
1. Le `game_state_sync` de l'admin porte `player_answers` et `all_answered` (MCQ ouverte), `buzz_holder` et `invalidated_orders` (SPEED ouverte ou tenue), `question_result_summary` (question close). Chacun reprend les champs du message d'origine.
2. `remaining_seconds` vaut aussi pour une MCQ, dans tout sync, avec la règle du rejeu aux buzzers (CA-33) ; il vaut `0` dès que le chrono est fini, même si l'horloge lit encore quelques millisecondes.
3. Un buzzer qui demande l'état ne reçoit pas ces champs : `gameState()` ne change pas, seul `adminGameState()` les ajoute.
4. `all_answered` est l'état au moment du sync (un buzzer arrivé depuis le rend `false`), donc ce que `trigger_correction` accepterait ; ce n'est pas la mémoire du message déjà envoyé.
5. Le résultat est gardé tel qu'envoyé, en mémoire du pilote, et ne vaut que pour la partie et le rang où il a été rendu.

- **Écartées** : rejouer à l'admin les messages d'origine (`player_answered` un par un, `buzz_locked`, `question_result_summary`) : Angular demande un second sync à chaque authentification et compterait les votes deux fois ; reconstruire le résultat depuis la base : les buzzers invalidés d'une SPEED n'y sont pas ; porter le titre et les propositions : Angular les relit par REST.

**Conséquences.** Les gardes `messages.json` d'Angular et du firmware rougissent jusqu'à la recopie du fichier ; le firmware n'a rien d'autre à faire. Angular ignore les champs nouveaux jusqu'à sa session, sauf `remaining_seconds`, qu'il lit déjà.

---

## #306 — fix(authentication): accept only tokens signed with HS256

*US-009 CA-5 précisé, CA-7 et CA-8 prouvés par de vrais jetons. Cible n°3 du lot d'audit du hub, accordé par Olivier le 2027-01-01 ; elle y était titrée `test(websocket)`, mais une ligne de production change, donc `fix` (`CLAUDE.md`).*

**Contexte.** Aucun test n'envoyait de jeton falsifié : ceux de `JwtValidator` remplaçaient `jwt.verify`. De vrais jetons ont montré que le hub acceptait aussi HS384 et HS512, les deux autres algorithmes que `jsonwebtoken` permet par défaut à un secret. Il fallait connaître `JWT_SECRET` pour en profiter : c'est un écart au CA-5, pas une faille ouverte.

**Décision.**
1. La vérification n'accepte que HS256, pour l'API REST comme pour le WebSocket. L'algorithme est écrit une fois (`jwt-algorithm.ts`), lu par l'émission et par la vérification.
2. Constats reportés d'office (aucun client du projet n'envoie ces jetons ; le code ne change pas) : sur le WebSocket, le claim `role` n'est pas lu, le rôle vient du compte désigné par `sub` ; un jeton signé sans `exp` est accepté (`DEBTS.md`).

- **Écartée** : exiger `role` et `exp` dans la vérification (seul le hub signe des jetons, et il les écrit toujours).

**Conséquences.** Aucune pour les clients : tous les jetons émis par le hub sont signés en HS256.

---

## #307 — chore(deps): move tsx to the production dependencies

*Solde la dette nommée par #255 ; révise #111 sur un point (`ignoreBinaries`). Cible n°4 du lot d'audit du hub, accordé par Olivier le 2027-01-01.*

**Contexte.** Le hub n'est pas compilé : `npm start` et `npm run seed` lancent `tsx`, qui était en `devDependencies`. Sondé le 2027-01-02 (Linux, Node 26.15) : après `npm ci --omit=dev`, les deux s'arrêtent sur `tsx: not found`. `knip:production` le voyait, mais l'exception `ignoreBinaries: ["tsx"]` de #111 le taisait.

**Décision.**
1. `tsx` passe en `dependencies`, à la même version (4.23.16).
2. L'exception `ignoreBinaries` disparaît : `knip:production` échoue désormais si `tsx` redevient une `devDependency`.

- **Écartée** : compiler `src` vers `dist/` et démarrer avec `node`. Ni `tsx` ni `esbuild` en production, mais un build à tenir, et des chemins qui dépendent de `src/` (la version lue par la santé, `DEBTS.md`).

**Conséquences.** L'installation de production passe de 56 à 67 Mo (`tsx`, `esbuild`). Le code du hub ne change pas. Dette ajoutée : `npm ci` échoue hors d'un dépôt git.

---

## #308 — fix(questions): ignore the content type of a question delete

*Applique #82 (« `GET` et `DELETE` ignorent toujours le `Content-Type` ») à tous les `DELETE`. Cible n°5 du lot d'audit du hub, accordé par Olivier le 2027-01-01.*

**Contexte.** Le `DELETE` d'une question répondait `415` à tout `Content-Type` autre que JSON ou texte brut. Ceux d'une partie, d'un quiz, d'un média et d'un jingle répondaient `415` à un `Content-Type` vide ou qui n'est pas un type (`not a media type`) : Fastify le refuse avant de chercher un parseur, `*` compris. Seuls les thèmes étaient conformes, avec leur propre copie du remède.

**Décision.** `ignoreRequestBody` (`common/`) retire l'en-tête avant que Fastify le juge, puis jette le corps. Tous les `DELETE` passent par elle, thèmes et questions compris.

- **Écartée** : corriger la seule route des questions. Le même écart serait resté sur les autres, et la règle écrite à deux endroits.

**Conséquences.** Un `DELETE` répond `204` là où il répondait `415`. La limite de 1 MiB du corps (`413`, #107) ne change pas. Le démarrage d'une partie (`POST`, CA-60) n'est pas concerné : il n'ignore que le JSON.

---

## #309 — fix(games): refuse a status transition the game cannot make in the UPDATE

*US-011 CA-3, US-012 CA-3, US-010 CA-25 à CA-29. Précise #277 (trois tentatives puis `IN_ERROR`). Cible n°6 du lot d'audit du hub, accordé par Olivier le 2027-01-01.*

**Contexte.** La machine à états n'était gardée que par le service et le pilote : l'`UPDATE` du dépôt écrivait n'importe quel statut par-dessus n'importe quel autre, et un id absent ne changeait rien sans erreur. Une garde oubliée aurait rouvert une partie terminée en silence.

**Décision.** L'`UPDATE` filtre sur les statuts que la partie peut quitter pour le nouveau (`AND GAM_STATUS IN (…)`). Aucune ligne changée : `InvalidTransitionError` si la partie est dans un autre statut, `NotFoundError` si elle n'existe pas, et rien n'est écrit, participants et réponses compris.

- `transition()` n'accepte plus que les cinq statuts qu'elle pose seule (`TransitionTarget`) ; `PENDING`, `OPEN` et `QUESTION_CLOSED` ont chacun leur écriture.
- `* → IN_ERROR` : depuis tout statut actif, `PENDING` compris ; pas depuis `COMPLETED` ni `IN_ERROR` (US-010, « `COMPLETED → *` » interdit).
- Un refus n'est pas une panne d'écriture : il n'est ni rejoué, ni suivi d'un passage en `IN_ERROR`, sinon une commande de trop mettrait fin à une partie saine.
- **Écartée** : un retour booléen, que proposait la dette. Un appelant peut l'ignorer, et c'est le silence qu'on veut supprimer.

**Conséquences.** Aucun client n'observe de changement : le service et le pilote refusent toujours avant l'écriture (`422`, `INVALID_STATE`). Si leur garde manquait, une requête HTTP recevrait `422` ou `404`, et un message WebSocket fermerait la socket de l'émetteur en `1011` (US-009 CA-24). Les transitions permises sont écrites une seconde fois, dans le dépôt : c'est le but d'une défense en profondeur. Le remplacement et le renommage des participants ne sont pas filtrés (`DEBTS.md`).

## #310 — fix(websocket): isolate the direct replies to the sender

*`ws-route.ts` (`replyToBuzzer`, `sendToOne`), US-009 CA-24 et US-019 CA-49 ; suite de #293, qui avait laissé ces réponses en dette, et de #294.*

**Contexte.** `buzz_accepted`, `answer_received` et les erreurs à l'admin partaient par un `socket.send` nu. Un envoi qui levait arrêtait le traitement au milieu : la SPEED était verrouillée par le pilote, mais ni les autres buzzers ni l'admin ne recevaient `buzz_locked` ; la réponse MCQ était enregistrée, mais l'admin ne recevait pas `player_answered`.

**Décision** (session n°7 du lot d'audit du hub, accepté par Olivier).
1. **Buzzer émetteur.** `buzz_accepted` et `answer_received` suivent la règle de tout message à un buzzer (#294) : `WARN` `BROADCAST_SEND_FAILED`, sa socket fermée en `1011` pour qu'il se reconnecte et reçoive le rejeu. Le reste du traitement se fait.
2. **Admin émetteur.** Une erreur qui ne peut pas lui être envoyée est journalisée (`message_type` `error`), et sa socket reste ouverte, comme pour tout envoi à l'admin (#248, #293).
3. **Hors périmètre.** L'`error` `INVALID_MESSAGE` « token » et `game_state_sync` gardent le `1011` : l'émetteur peut ne pas être encore enregistré (#287 point 3), donc sans `username` à journaliser, et rien ne suit ces envois. Ils sont nommés en dette. Les messages de `connection-session.ts` (`auth_success`, refus d'un renouvellement) ne changent pas.

- **Écartées** : fermer aussi la socket de l'admin (règle différente de #248 et #293) ; répondre par `sendToBuzzerOf` (il passe par le registre : après un remplacement de session, la réponse irait à la nouvelle connexion).

Preuve : trois `red:` dans `ws-route.test.ts` (20 cas, une socket qui lève sur le type visé), chacun suivi de son `green:`.

**Conséquences.**
- `DEBTS.md` : la dette des réponses directes est remplacée par une plus petite (point 3).
- US-009 CA-24 et US-019 CA-49 précisés.

## #311 — test(pagination): prove the page bound on the quiz, question, sound and game lists

*Solde la dette laissée par #265. Cible n°8 du lot d'audit du hub, accordé par Olivier le 2027-01-01.*

**Contexte.** La borne de `page` (`9007199254740991`) vaut pour les cinq routes de liste, mais seuls les tests des thèmes la prouvaient : une autre route aurait pu perdre cette borne sans rien faire rougir.

**Décision.** Chaque route prouve les deux côtés de la borne : `page=9007199254740991` répond `200`, `page=9007199254740992` répond `400 INVALID_PAGINATION`. Aucun code de production ne change.

- **Écartée** : un test unique qui parcourt les cinq routes du serveur assemblé. Un échec n'y désignerait pas le dossier fautif, et les tests de chaque route ont déjà leur tableau de refus.

Preuve : tests nés verts. Sur chacune des quatre routes, une copie de `sendPage` sans la borne fait rougir le refus de cette route seule.

**Conséquences.** La dette est supprimée. US-008 disait encore la réponse à une `page` géante « à décider » : elle renvoie à #265.

---

## #312 — chore(deps): fix the cross-spawn and qs advisories

*Solde une partie de la dette `npm audit` relevée par la session n°12 du lot d'audit du hub.*

**Contexte.** `npm audit` signalait `cross-spawn` 7.0.6 (critique, injection de commande sous Windows) et `qs` 6.15.1 (modérée), tirés par ESLint et Stryker. `cross-spawn` a un correctif dans la plage déjà acceptée. `qs` non : Stryker demande `typed-rest-client` `~2.3.0`, et la 2.3.1 fige `qs` à 6.15.1 exactement.

**Décision.** Seul le lockfile change : `cross-spawn` 7.1.2, `typed-rest-client` ramené de 2.3.1 à 2.3.0, qui accepte `qs` `^6.14.1`, et `qs` 6.17.2. C'est ce que propose `npm audit fix` de npm 12 ; celui de npm 10.9.9 va au bout, mais ne corrige que `cross-spawn`. Entre 2.3.0 et 2.3.1, seul le `package.json` du paquet diffère.

- **Écartée** : un `overrides` sur `qs` dans `package.json`. Il garderait la 2.3.1, mais imposerait une version que le paquet refuse, et serait à retirer à la main plus tard.
- **Écartée** : monter aussi `minimatch` à 11.0.33, que `npm audit fix` propose dans le même geste. La version a deux jours, moins que le délai de 7 jours de Dependabot. Elle ne corrigerait que les copies d'ESLint et de `typescript-eslint` : celle de Stryker est bornée à `~10.2.4` (10.3.0 comprise), sans correctif, et npm ne propose qu'un retour de Stryker à la version 7 (`DEBTS.md`).

**Conséquences.** Aucun paquet de production ne change. Une montée groupée peut ramener `typed-rest-client` 2.3.1, donc la faille de `qs` : relire `npm audit` sur ces PR.

---

## #313 — fix(websocket): compare the role of a refreshed token with the session role

*US-021 CA-13 ; rouvre #165 point 6, qui l'avait repoussé. Cible n°9 du lot d'audit du hub, accordé par Olivier le 2027-01-01.*

**Contexte.** Le CDC demande `TOKEN_MISMATCH` et la fermeture `4001` quand le `role` du nouveau jeton n'est pas celui de la session. Le hub ne comparait que le `sub`. Aucune route ne change un rôle : le cas ne se produit qu'après une modification de la base. Le cap fixé par Olivier est de tenir tous les CA.

**Décision.**
1. Le `role` du jeton est comparé à celui de la session avec le `sub`, après la validité et l'expiration (ordre de #172) : même erreur, même fermeture.
2. Le rôle est lu par le `TokenDecoder` des routes HTTP : aucun port nouveau.
3. Un `role` absent ou inconnu n'est pas celui de la session : `TOKEN_MISMATCH`. Le CDC ne le dit pas ; le hub ne signe aucun jeton de ce genre.

- **Écartée** : relire le compte dans la base au refresh. C'est un autre besoin (compte supprimé), gardé en dette.

Preuve : un `red:` (buzzer et admin), et un vrai hub qui accepte le renouvellement d'un jeton du même rôle puis refuse l'autre.

**Conséquences.** La dette CA-13 est supprimée ; celle du résolveur de participants est réécrite. Le protocole ne change pas.

---

## #314 — fix(websocket): ignore request_game_state before the session is registered

*US-009 CA-22. Cible n°13 du lot d'audit du hub, accordé par Olivier le 2027-01-01.*

**Contexte.** Le premier message d'une connexion lance son authentification, qui attend des lectures (compte, état de la partie) avant l'enregistrement. Pendant cette attente, le hub ignorait le pilotage et `auth_refresh`, mais répondait à `request_game_state` : un client dont le compte n'était pas encore vérifié pouvait lire les joueurs connectés et l'état de la partie.

**Décision.**
1. `request_game_state` suit la règle d'`auth_refresh` (#172) : sans identité, il est ignoré avec `not_permitted_for_role`. Aucune réponse n'est mise en attente.
2. Le verdict porte l'identité de l'émetteur : la route choisit l'état à dire d'après elle, sans relire la session.

- **Écartée** : garder la demande et y répondre après l'`auth_success`. L'admin reçoit déjà l'état à son authentification (#168), et le CDC dit « ignoré ».
- **Écartée** : un motif de journal propre (« pas encore authentifié »). Il toucherait aussi `auth_refresh` et le pilotage ; gardé en dette.

Preuve : un `red:` (le hub répondait `game_state_sync` avant l'`auth_success`), et le pilotage (`trigger_title`) prouvé ignoré dans le même cas.

**Conséquences.** Angular n'envoie sa demande qu'après `auth_success` et le firmware ne l'envoie jamais : aucun client ne change. La dette des messages reçus pendant l'authentification se réduit au motif du journal.

---

## #315 — test(logging): prove that no secret reaches the HTTP journal

*US-022 CA-32 et US-024 CA-15. Cible n°14 du lot d'audit du hub, accordé par Olivier le 2027-01-01.*

**Contexte.** Le CDC interdit tout mot de passe, jeton ou secret dans le journal, et la clé privée dans le journal comme dans une réponse. Le code le respectait, mais seuls le jeton du message WebSocket et l'absence des mots « PRIVATE KEY » au premier démarrage étaient prouvés. CA-32 s'en remettait à la revue de code.

**Décision.** La preuve lit la console d'un vrai hub (`src/hub-secrets.test.ts`) : elle contient toutes les lignes, quel que soit l'objet qui les écrit. Sont cherchés les mots de passe bon et faux, le hash en base, la signature d'un jeton émis et d'un jeton refusé, `JWT_SECRET` et chaque ligne de la clé privée, sur des requêtes acceptées, refusées et en panne (`500`). Le refus de démarrer sur une clé illisible est couvert aussi. Aucun code de production ne change.

- **Écartée** : un test par route sur un journal capturé. Il ne verrait ni les autres journaux du hub, ni ce qu'écrit `index.ts`.
- **Écartée** : chercher le nom des champs (`password`, `authorization`). Un secret peut sortir sous un autre nom ; c'est sa valeur qui compte.

Preuve : tests nés verts, dix mutants tués à la main (en-têtes, corps, mot de passe, jeton, hash, secret ou clé ajoutés au journal, à un refus ou à une réponse).

**Conséquences.** Le nom de compte saisi reste journalisé (US-003 CA-14 et CA-15) : un mot de passe tapé par erreur dans ce champ y serait écrit. L'URL l'est aussi, paramètres compris (`DEBTS.md`). Le test lit le niveau par défaut : les lignes `DEBUG` à venir (US-022 CA-22, CA-25, CA-26) devront le rejouer au niveau `DEBUG`.

---

## #316 — chore(release): version the hub with release-please, starting at 0.1.0

*Demande d'Olivier du 2027-01-02 : un numéro de version conventionnel dans les trois dépôts.*

**Contexte.** Le hub avait un `version` de `package.json` à `1.0.0`, jamais monté, lu par `/health` (US-020) et affiché par Angular. Aucun tag, aucun journal des changements. Les commits sont déjà conventionnels.

**Décision.**
1. SemVer, version de départ `0.1.0` dans les trois dépôts (le projet n'est pas stable : `1.0.0` sera un jalon choisi). Versions **indépendantes** d'un dépôt à l'autre.
2. Montée **automatique** par release-please : à chaque fusion sur `main`, il ouvre ou met à jour une PR de release (`package.json`, `package-lock.json`, `CHANGELOG.md`, tag `vX.Y.Z` à la fusion de cette PR). Olivier fusionne la PR de release comme toute autre.
3. Tant que la version est en `0.x` : `feat` monte le mineur, un changement incompatible (`!` ou `BREAKING CHANGE`) monte aussi le mineur, `fix` monte le correctif. `chore`, `docs`, `refactor`, `test` ne montent rien.
4. `bootstrap-sha` : le SHA de `main` relevé à la dernière mise à jour de la PR ; le premier changelog ne couvre que les commits postérieurs. Ceux fusionnés entre ce SHA et cette PR y figurent aussi (sans effet sur la version s'ils sont `test`, `docs`, `refactor` ou `chore`).
5. Affichage : `/health` lit déjà `package.json`, rien à changer côté hub.

- **Écartée** : script manuel (`npm version`), CHANGELOG et tag à la charge d'Olivier.
- **Écartée** : aligner les trois dépôts sur un seul numéro (rythmes différents, firmware flashé à la main).

**Conséquences.** La PR de release est créée avec `GITHUB_TOKEN` : la CI n'y tourne pas d'elle-même (limite de GitHub). Elle ne touche que des fichiers de version ; à voir si un jeton dédié vaut la peine.

---

## #317 — fix(quizzes): refuse to update the quiz or the questions of the active game

*US-008 CA-35a, US-005 CA-43a, US-007 CA-19a, US-016 CA-14a et CA-21a. Cible n°2 du lot d'audit du hub. Remplace #176.*

**Contexte.** Le pilote relit le quiz, la question et ses médias à chaque étape de la partie. Seul Angular empêchait de les modifier pendant une partie : un appel direct à l'API pouvait changer la question en cours, ou réduire le quiz et fermer la connexion du maître du jeu en `1011`.

**Décision.** Choix d'Olivier (2027-01-02, carte) : tout le contenu joué est gardé, dès la partie créée.
1. `409` au `PUT` du quiz de la partie active (`QUIZ_IN_USE`), au `PUT` et au `PATCH` de ses questions, à l'ajout et au retrait de leurs médias (`QUESTION_IN_GAME`).
2. « Partie active » garde sa définition (#117, `PENDING` comprise) : la règle du `DELETE` du quiz.
3. Le refus est jugé en dernier, juste avant l'écriture : les autres erreurs gardent leur rang, et une requête identique reste en `200` (choix de l'agent, comme #223 et #224).
4. Les deux codes existants servent, avec un message propre à la modification (choix de l'agent). `QUIZ_IN_USE` reste en `403` au `DELETE` (CA-38).

- **Écartées par Olivier** : laisser les médias modifiables ; ne garder que la partie démarrée ; garder #176.
- **Écartée** : figer une copie du quiz au démarrage de la partie (migration, et le pilote lirait une autre source).

Preuve : un `red:` par garde, et un vrai hub qui refuse les modifications puis les accepte une fois la partie supprimée.

**Conséquences.** `NO_MORE_QUESTIONS` n'est plus atteignable, et un quiz ne peut plus être réduit entre un crash et la reprise. Une partie terminée ou en erreur ne garde rien. Un test du hub modifiait le quiz d'une partie active : il termine désormais la partie d'abord.

---

## #318 — fix(themes): compare theme names case-insensitively beyond ASCII

*US-004 CA-4 précisé, même règle que CA-22 (#302). Cible n°15 du lot d'audit du hub. Solde la part « thèmes » de la dette « Repli de casse des accents ». Choix d'Olivier le 2027-01-02 (carte de décision).*

**Contexte.** L'unicité passait par `COLLATE NOCASE`, qui ne replie que l'ASCII : « Géographie » et « GÉOGRAPHIE » étaient deux thèmes à la création, mais un seul nom au renommage (#302).

**Décision.** Une seule règle du « même nom » pour les thèmes, à la création comme au renommage : casse ignorée, lettres accentuées comprises, accents distincts. « GÉOGRAPHIE » répond `409` si « Géographie » existe ; « Geographie » est créé. La règle est écrite une fois (`is-same-theme-name.ts`) et le repository compare les noms en JavaScript (choix de l'agent : une lecture de la table, courte, sans migration).

- **Écartées par Olivier** : ignorer aussi les accents ; garder le repli ASCII.
- **Écartée** : une colonne du nom replié avec `UNIQUE` (migration, pour une course impossible dans un processus synchrone).

La locale de comparaison est fixée à `fr` : sous une locale turque, « Histoire » et « HISTOIRE » seraient deux noms.

**Conséquences.** Les doublons déjà en base restent : chacun garde son nom tant qu'on ne le renomme pas. Questions et quiz gardent `COLLATE NOCASE` (dette réduite à eux).

## #319 — fix(names): compare question titles and quiz names beyond ASCII

*US-005 CA-5 et US-008 CA-4 précisés, même règle que les thèmes (#318). Solde la dette « Repli de casse des accents : questions et quiz ».*

**Contexte.** `COLLATE NOCASE` ne replie que l'ASCII : « Où se trouve Édimbourg » et « OÙ SE TROUVE ÉDIMBOURG » étaient deux questions, « Culture générale » et « CULTURE GÉNÉRALE » deux quiz (CA-4 de US-008 le décrivait comme constat reporté). Les spécifications ne prescrivent pas l'inverse : elles renvoyaient ce repli à une session dédiée aux trois dossiers.

**Décision.** Même règle que les thèmes : casse ignorée, lettres accentuées comprises, accents distincts, locale `fr` fixe. La règle est écrite une fois (`common/is-same-name.ts`, ex `themes/is-same-theme-name.ts`) ; les repositories de questions et de quiz comparent en JavaScript, sans migration. Le repli de `COLLATE NOCASE` reste en base comme filet.

- **Choix de l'agent : l'extension aux questions et aux quiz.** Olivier a choisi la règle pour les thèmes (#318) ; elle vaut ici par la suite proposée par cette session, à corriger si Olivier la veut autre.
- **Coût.** Les questions peuvent être nombreuses : la recherche lit deux colonnes de toute la table (id et titre), sans schéma. Mesuré sur 10 000 titres : environ 6 ms avec un collator construit une fois (50 ms avec `localeCompare` à chaque comparaison, d'où le collator partagé). Écartée, tant que ce coût reste sous la dizaine de millisecondes pour quelques milliers de lignes : une colonne du titre replié avec `UNIQUE` (migration et échec possible sur des doublons déjà en base).
- Un quiz masqué tient son identifiant à la place de son nom : il n'est pas filtré, comme avant (aucun nom valide ne peut égaler un identifiant).

**Conséquences.** Les doublons déjà en base restent, comme pour les thèmes. La recherche `?name=` des quiz reste sensible aux accents et à la casse non ASCII (dette). Les `choices` d'une question suivent `toLowerCase()` (#105), qui donne le même résultat hors cas exotiques (`İ`).

## #320 — docs(specs): remove the coverage criteria and the obsolete CA texts

*Cible n°11 du lot d'audit du hub. Aligne dix-sept US sur #54 et #67 ; corrige des textes de CA que des décisions ultérieures avaient périmés. Aucun code, aucun test.*

**Contexte.** #54 avait retiré le CA de couverture d'US-001 et annoncé le retrait des autres « par lot », et #67 avait fait du seuil de 90 % un réglage global de la CI ; dix-sept US portaient encore un CA « Couverture ≥ 90 % », son bandeau et sa ligne de périmètre. L'audit du 2027-01-01 les comptait comme CA « sans test » : aucun `*.test.ts` ne peut les affirmer, le seuil est tenu par `vitest.config.ts`. D'autres CA disaient l'inverse du code livré ou renvoyaient à des images absentes.

**Décision.**
1. **Couverture retirée de toutes les US** (US-004 CA-37, US-005 CA-55, US-008 CA-50, US-009 CA-25, US-010 CA-58, US-011 CA-44, US-012 CA-40, US-013 CA-16, US-014 CA-21, US-015 CA-13, US-016 CA-30, US-017 CA-36, US-018 CA-21, US-019 CA-26, US-020 CA-9, US-021 CA-22, US-022 CA-33) : ligne du tableau, bandeau « Exigence de couverture », ligne du périmètre, et section de cas cURL d'US-005 CA-55. Une note datée sous chaque tableau dit que le CA est retiré ; **la numérotation est conservée**, comme pour US-001 (#54). « Timers injectables » (US-015 CA-13, US-021 CA-22) reste tenu par les ports `Scheduler` et `Clock`. `CONVENTIONS-TECHNIQUES.md` dit qu'aucune US ne porte plus l'encadré.
2. **Ordre de `token_expiring_soon` (US-019 CA-27, CA-41)** : il part après le rejeu, pas devant `game_resumed` (#259).
3. **US-014 CA-3** : `game_completed` porte `buzzer_username` (#303) ; `participant_order` reste propre à `intermediate_ranking`. **CA-18** : précisé par US-009 CA-22 (#314), le premier message qui n'authentifie pas ferme en `4001`.
4. **US-013 CA-10** : « aucune question jouée » liste toutes les questions du quiz avec `answers: []` (#273) ; `questions` est vide seulement pour un quiz sans question.
5. **US-021** : CA-16 et CA-17 sont livrés (#287) et figurent dans l'encadré.
6. **Liens d'images absents retirés** (couvertures et diagrammes d'US-011 et d'US-016 à US-022, 21 liens) ; les sources Mermaid d'US-019 à US-022 restent.

- **Écartées.** Garder un CA de couverture par US (contredit #67) ; générer les images manquantes (les sources d'US-019 et d'US-021 ne sont pas alignées, dette gardée).
- **Hors de cette décision** (choix d'Olivier, cible n°10) : JSON invalide au `POST`/`PUT` (US-008 CA-14, US-010 CA-13), `INVALID_MESSAGE` (US-011 CA-43), fermeture `4006` (US-009 CA-26), `auth_refresh` en première trame (US-021 CA-18).

**Conséquences.** `DEBTS.md` : la dette « Les autres US portent encore un CA de couverture » est supprimée ; celle des diagrammes est réduite aux sources d'US-019 et d'US-021 ; « Sons système » ne cite plus CA-21. Les références à ces CA dans les décisions passées et dans `ETAT-DES-LIEUX-socle-hub.md` (relevé daté) sont laissées en l'état. **À challenger** : le retrait des dix-sept d'un coup (l'audit ne demandait que les cinq sans test, mais #54 les avait tous annoncés).

## #321 — docs(specs): settle the invalid JSON body, INVALID_MESSAGE and 4006 rulings

*Cible n°10 du lot d'audit du hub. Quatre CA que le code ne tenait pas ou qui se contredisaient. Aucun code, aucun test.*

**Contexte.** L'audit du 2027-01-01 relevait quatre écarts que #320 avait laissés à Olivier : un JSON non parseable au `POST`/`PUT` (US-008 CA-14, US-010 CA-13), `INVALID_MESSAGE` (US-011 CA-43), la fermeture `4006` (US-009 CA-26) et un `auth_refresh` en première trame (US-021 CA-18). Chacun a été vérifié contre le code de `main` et les décisions avant d'être posé.

**Décision.**
1. **JSON non parseable : `400 INVALID_JSON`** (choix d'Olivier). US-008 CA-14 et US-010 CA-13 (et les rangs 3 de leurs tableaux d'ordre des contrôles) sont alignés sur le catalogue des codes et sur `POST /api/v1/token` (US-003 CA-11) ; `INVALID_BODY` reste le code du JSON valide qui n'est pas un objet. Le code ne le fait pas encore : un gestionnaire d'erreurs commun est un `fix` à part (`DEBTS.md`, entrée `INVALID_JSON`). Les entrées de dette par plugin (`quizzes/`, `games/`) sont supprimées, leur contenu tient dans celle-là.
2. **`INVALID_MESSAGE` : messages de pilotage invalides ignorés** (choix d'Olivier). US-011 CA-43 est réécrit : ignoré silencieusement avec un `WARN`, comme CA-41 et CA-42 ; CA-20 l'emportait déjà (#138). Les quatre messages qui reçoivent `INVALID_MESSAGE` sont nommés (`auth_refresh` sans `token`, #287 ; `trigger_system_sound`, `play_sound`, #203 ; `trigger_media`, #200). La dette « US-011 : `INVALID_MESSAGE` » est supprimée.
3. **`4006` : fermeture après l'upgrade** (aucun choix : le réel fait foi). US-009 CA-26 et son paragraphe de comportement disent ce que fait le code, `socket.close(4006, "Rate limit exceeded.")`, ce que la table des codes de fermeture de la même US disait déjà. L'écart (b) de #250 est soldé.
4. **`auth_refresh` en première trame : `4001`** (choix d'Olivier). US-021 CA-18 est précisé : en première trame, la connexion ferme en `4001` (US-009 CA-10 et CA-11) ; « ignoré, `WARN` » ne vaut que pour un `auth_refresh` lu après la première trame, session pas encore enregistrée.

- **Écartées.** Garder le corps natif de Fastify ou `INVALID_BODY` pour les deux cas (le catalogue et `/token` disent `INVALID_JSON`) ; émettre `INVALID_MESSAGE` pour tout message invalide (contredit CA-20, CA-41, CA-42 livrés, ouvre un oracle de réponse à un client non fiable) ; ignorer un `auth_refresh` en première trame (affaiblit CA-11, la connexion resterait ouverte jusqu'au délai d'authentification).

**Conséquences.** Rien ne change à l'exécution. Le `fix` du point 1 est une cible à proposer. Les références à ces CA dans les décisions passées sont laissées en l'état.

## #322 — docs(specs): keep only the hub journal that helps after an evening

*Recadre US-022. Aucun code, aucun test.*

**Contexte.** L'audit du 2027-01-01 comptait 21 CA d'US-022 non tenus, revérifiés sur `main` le 2027-01-02 : les 21 le sont encore. L'US visait un serveur en exploitation (environnements, `DEBUG`, rotation horaire, SQL) ; le hub sert une soirée, sur un PC. Olivier a choisi de la réduire à l'utile avant de coder. La relecture du code a montré un manque que l'audit ne comptait pas : `WEBSOCKET_DISCONNECTED` dit qu'un buzzer est parti sans dire lequel, alors que l'exemple d'US-009 porte son nom, et aucune étape d'une question n'est journalisée.

**Décision** (choix d'Olivier, quatre questions).
1. **Un fichier par démarrage du hub** dans `logs/`, à la place d'un fichier par heure.
2. **30 jours** de conservation, à la place de 7.
3. **Pas de mode `DEBUG`** : niveaux `INFO`, `WARN`, `ERROR`. Dix CA retirés : CA-1 à CA-4, CA-15, CA-22, CA-25 à CA-28.
4. **Événements ajoutés** : connexions nommées, questions, démarrage et plantage du hub (CA-34 à CA-41).

Onze des 21 CA restent à coder, dont CA-5, 6, 11, 12, 13 et 14 réécrits. Découpage en six PR dans l'US.

- **Écartées par Olivier** : un fichier par jour (coupe une soirée à minuit) ou par heure (dépendance `pino-roll`) ; garder 7 jours ou tout garder ; un `LOG_LEVEL=debug` pour les messages WebSocket ou les corps HTTP ; les fichiers sans événement nouveau, ou les connexions sans les questions.
- **Choix de l'agent, à corriger si Olivier les veut autres** : CA-41, la cause d'une erreur interne en partie (`WEBSOCKET_INTERNAL_ERROR` ne porte que l'IP et l'erreur attrapée est perdue, alors que c'est le cas de panne le plus probable) ; le logger est injecté, pas un module global (CA-5), comme le reste du hub ; `close_code` à la déconnexion (CA-37), pour distinguer une coupure Wi-Fi d'un départ propre ; un échec d'écriture en cours de soirée est dit une fois et n'arrête pas le hub (CA-14) ; les heures restent en UTC ; un démarrage refusé par la configuration ou la base ne laisse pas de fichier ; le début et la fin de partie n'ont pas d'événement propre.

**Conséquences.** `NODE_ENV` n'est demandée par aucune US (`CONVENTIONS-TECHNIQUES.md`). `DEBTS.md` : la dette du corps HTTP en `DEBUG` est supprimée, celles du journal renvoient à l'US. US-009, US-011, US-012 et US-021 pointent vers les CA qui livreront leurs exemples.

## #323 — feat(release): publish the hub image to GHCR at each release

*Première PR du chantier de livraison continue (2027-01-02). GitFlow est écarté : `main` reste la seule branche.*

**Contexte.** Le hub se lançait seulement depuis un clone, avec Node installé. Un essai sur le PC d'Olivier a montré un vrai buzzer authentifié auprès du hub en conteneur.

**Décision.**
1. À chaque release, `ghcr.io/odehel/quiz-live-server` est publiée sous sa version (`0.2.0`) et sous `latest`, **pour PC (amd64) et Raspberry Pi (arm64)** (choix d'Olivier).
2. **Image publique** (choix d'Olivier). GitHub la crée privée : Olivier la bascule une fois, à la main, et c'est irréversible. Elle ne contient ni `.env`, ni base, ni certificat : `.dockerignore` exclut tout sauf ce que le `Dockerfile` copie.
3. La publication est un job de `release-please.yml` : une release créée avec `GITHUB_TOKEN` ne déclenche aucun autre workflow.
4. `scripts/check-hub-image.sh` essaie l'image avec le `compose.yaml` livré (contenu, seed, `/health` et sa version, arrêt obéi, certificat gardé d'un conteneur à l'autre) : sur chaque PR, sur une machine amd64 et une arm64, puis avant chaque publication.

- **Choix de l'agent, à corriger si Olivier les veut autres** : `SERVER_BASE_URL` est obligatoire dans `compose.yaml` (le hub annoncerait l'adresse du conteneur) ; les deux limites par adresse IP y sont multipliées par 11, parce que Docker Desktop donne la même adresse à tous les appareils ; les valeurs par défaut du hub ne changent pas. Le `.env` est monté en lecture seule et lu par le hub, comme avec `npm start`. Pas de redémarrage automatique du conteneur.
- **Écartées.** Compiler `better-sqlite3` dans l'image (le paquet livre ses binaires pour les deux processeurs) ; émuler arm64 (aucune commande ne tourne dans l'étage final) ; les actions `docker/*` (les commandes `docker` de la machine suffisent, sans action tierce de plus avec `packages: write`) ; compiler le TypeScript (l'image lance le hub comme `npm start`).

**Conséquences.** Rien ne change dans `src`, ni pour `npm start`. Notice : `docs/INSTALLATION-DOCKER.md`.

## #324 — feat(logging): keep the journal of each hub start in a file

*Choix de conception de Claude (pas d'Olivier), à corriger si Olivier les veut autres. Mise en œuvre de #322, PR 2 sur 6.*

**Contexte.** #322 fixe le quoi (un fichier par démarrage dans `logs/`, `HUB_STARTED`, `HUB_CRASHED`, un échec du fichier qui n'arrête pas le hub). Il laisse le comment : quand ouvrir le fichier, quoi faire des lignes écrites avant, comment écrire, où poser le plantage.

**Décision.**
1. **Une destination maison, `JournalDestination`**, qui reçoit les lignes du logger unique et les écrit sur la console et dans le fichier, au lieu de `pino.multistream`. Elle porte l'ouverture différée, la reprise des lignes précoces et l'échec isolé du fichier, que `multistream` ne fournit pas.
2. **Le fichier s'ouvre après les contrôles de la configuration et de la base**, pour qu'un démarrage refusé ne laisse pas de fichier. Les lignes écrites avant l'ouverture sont gardées en mémoire (quelques lignes) puis rejouées dans le fichier, pour qu'il porte les mêmes lignes que la console. Un hub qui n'ouvre jamais le fichier ne les vide pas : la file est petite et le démarrage court.
3. **Écriture synchrone** dans le fichier (`writeSync`) : la ligne de `HUB_CRASHED` y est avant l'arrêt du processus. Le coût, une écriture bloquante par ligne, est jugé négligeable pour le débit d'une soirée ; à revoir si une ligne par battement ou par seconde devait un jour être écrite (US-022, « Points de vigilance »).
4. **Un échec du fichier l'arrête seul** : la cause est rapportée une fois (`LOGS_FILE_ERROR`, console seule), la console continue. Le paramètre d'écriture de `JournalDestination` est injectable uniquement pour prouver un disque plein, qui ne se reproduit pas de façon portable.
5. **`HUB_CRASHED` par `uncaughtExceptionMonitor`**, posé une fois le hub construit : la pile affichée et le code de sortie 1 ne changent pas. Une erreur levée pendant la construction reste un échec de démarrage (`exitWithStartupFailure`), qui ne passe pas par ce monitor.

- **Écartées.** `pino.multistream` (pas d'ouverture différée ni d'échec isolé) ; une écriture asynchrone (la ligne de plantage risquerait de se perdre) ; poser `HUB_CRASHED` dès la création du logger (aucune erreur non attrapée n'y est probable, et le démarrage refusé a déjà son message).

**Conséquences.** Aucune dépendance. `docs/INSTALLATION-WINDOWS.md` dit où sont les journaux et `docs/INSTALLATION-DOCKER.md` comment les copier hors du volume.

## #325 — feat(logging): delete the journals older than 30 days at startup

*Choix de conception de Claude (pas d'Olivier), à corriger si Olivier les veut autres. Mise en œuvre de #322, PR 3 sur 6. Les 30 jours sont le choix d'Olivier (#322).*

**Décision.**
1. **`JournalCleanup`** (`src/infrastructure/`) parcourt `logs/`, supprime les fichiers `hub-*.log` dont la dernière écriture (`mtime`) est **strictement** plus vieille que 30 jours (exactement 30 jours : gardé), et rapporte par un petit port (`done`, `failed`). La composition (`index.ts`) le branche sur le logger unique : `LOGS_CLEANUP_DONE`, `LOGS_CLEANUP_FILE_ERROR`.
2. **Âge = dernière écriture, pas la date du nom** : un fichier copié ou retouché à la main garde ses 30 jours à partir de là. Seuls les fichiers ordinaires au nom `hub-<quelque chose>.log` sont concernés (un dossier, un lien symbolique, un `.bak`, un autre nom, `hub-.log` restent : le nom réel porte toujours une date). Un journal qui disparaît ou dont la date est illisible entre la liste et la lecture est laissé, sans `WARN`.
3. **Le nettoyage passe après l'ouverture du fichier de ce démarrage** et avant l'écoute : sa ligne est dans le fichier du jour et dans la console, avant `HUB_STARTED`. Le fichier du démarrage est neuf, il n'est jamais candidat.
4. **`logs/` absent ou illisible (fichier à la place du dossier, droits) : rien à supprimer**, `deleted_count: 0`, sans `WARN` de plus : le cas d'un dossier inutilisable est déjà dit par `LOGS_FILE_ERROR` (CA-14) et un deuxième message dirait la même chose.
5. **Un échec de suppression n'arrête rien** : `WARN` avec `file` (le nom, pas le chemin) et `error`, fichier non compté.

- **Écartées.** Juger d'après la date du nom (un `touch` ou une copie fausserait la règle, et le CA dit « dernière écriture ») ; nettoyer avant l'ouverture du fichier (la ligne ne serait pas dans le fichier du jour) ; un minuteur qui nettoie pendant la soirée (YAGNI : un hub qui tourne plus de 30 jours est hors usage).

**Conséquences.** Aucune dépendance. `docs/INSTALLATION-WINDOWS.md` dit la durée de conservation. CA-31 est prouvé à l'unité (suppression injectée) et pas sur le hub réel : `DEBTS.md`.

## #327 — feat(application): serve the Angular build from the hub

*Étape 3 du chantier de livraison continue (2027-01-02). Nouvelle [US-025](../specs/US-025-application-serving.md).*

**Contexte.** L'application ne se lançait que par `ng serve`. But : une seule image à lancer, hub et application compris.

**Choix d'Olivier** (cartes du 2027-01-02).
1. **Trois PR, le hub d'abord** : le hub sait servir un build (celle-ci) ; Angular déduit ses adresses de la page et publie son build ; l'image du hub l'embarque.
2. **L'image du hub prendra le build dans une image Angular sur GHCR, à une version figée** que Dependabot fait monter. Écartés : un zip joint à la release, la compilation d'Angular dans l'image du hub.
3. **Le jeton durera 12 h dans l'image** (`JWT_EXPIRATION=43200` dans `compose.yaml`) ; `npm start` garde 1 h.

Les points 2 et 3 sont mis en œuvre par la troisième PR.

- **Choix de l'agent, à corriger si Olivier les veut autres.** Une variable `APPLICATION_DIRECTORY` plutôt qu'un dossier au nom fixe : le dossier courant du hub est le volume des données dans l'image, et un dossier fixe cacherait un oubli ; une valeur qui ne mène pas à un build arrête le démarrage. Les fichiers sont lus en mémoire au démarrage (trois fichiers, moins d'1 Mo) : chacun a sa route, aucun chemin reçu n'atteint le disque. Les fichiers sortent du compteur de requêtes, pas les adresses de l'application, qui passent par la réponse des URL inconnues.
- **Écartées.** `@fastify/static` (une dépendance de plus pour trois fichiers) ; un cache long des fichiers au nom haché (gain nul sur le réseau local).

**Conséquences.** Sans la variable, rien ne change. Aucune dépendance. La dette « Publication de l'image non prouvée (#323) » est retirée : l'image 0.2.0 est publiée.
