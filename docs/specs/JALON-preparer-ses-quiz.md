# Jalon — préparer ses quiz depuis Angular (hub)

> **Datation** : relevé du HEAD `aa7293a` (main, 2026-12-05). Le réel fait foi : re-confronter le code avant chaque tranche.
> Document de cadrage, pas une US : il ne crée aucun CA. Il dit quels CA d'US-008, d'US-005 et d'US-010 sont nécessaires pour que l'administrateur crée, modifie et supprime ses questions et ses quiz depuis Angular sans jamais recevoir de `500`, lesquels sont repoussés, et dans quel ordre les livrer côté hub. Suite de `JALON-partie-reelle-fiable.md` (terminé). Cadrage d'Olivier du 2026-12-05 (questions Q2, Q6, Q7 et Q10 pour le hub), puis interview de cette session (décisions #177 et #178).

## Objectif

Depuis Angular, l'administrateur prépare une soirée :
- il corrige une question existante (`PUT`, déjà livré) et supprime une question inutile : une question d'un quiz est refusée en `409 QUESTION_IN_QUIZ`, une question déjà jouée en `409 QUESTION_IN_GAME`, jamais en `500` ;
- il renomme un quiz et change ses questions et leur ordre (`PUT /api/v1/quizzes/:id`) ;
- il supprime un quiz : les parties terminées qui le portent partent avec lui (**remplacé par la décision #304** : elles restent, avec leurs résultats) ; le quiz de la partie active est refusé en `403 QUIZ_IN_USE`.

**Tout le reste est repoussé après le jalon** : filtres de la liste des questions (US-006), médias (US-016), `PATCH` des questions (US-007). Les filtres de la liste des quiz (US-008 CA-18 et CA-19) sont déjà livrés au hub ; c'est Angular qui ne les affiche pas (décision Q9 du cadrage, hors de ce dépôt).

## Règle entre l'ordre numérique et le jalon

Comme pour les deux jalons précédents : les US sont livrées par **tranches** (une session, une PR, un titre de commit), dans l'ordre de valeur du tableau § 3 et non dans l'ordre numérique. Une US n'est donc pas finie à la fin du jalon : ses CA repoussés sont inscrits dans `DEBTS.md` avec leur condition de réouverture. Aucun CA existant n'est supprimé ni renuméroté. Le CA de couverture (US-008 CA-50) ne se livre pas par tranche : la couverture relève de la méthode TDD (#54).

## 1. US candidates

État du code au HEAD `aa7293a` : `quiz-route.ts` sert `POST /api/v1/quizzes`, `GET /api/v1/quizzes` (avec `?name=` et `question_summary`, #125, PR #285) et `GET /api/v1/quizzes/:id` ; ni `PUT` ni `DELETE` (`Allow` de `/api/v1/quizzes/:id` : `GET`). `DELETE /api/v1/questions/:id` supprime sans garde d'usage : une question d'un quiz fait lever la clé étrangère de `T_QUIZ_QUESTION_QQN` (`better-sqlite3` les active par défaut), traduite en `500` ; une question qui n'est plus dans aucun quiz mais a des lignes dans `T_GAME_ANSWER_GAA` lève de même (`GAA_QUESTION_ID` référence `T_QUESTION_QST` sans cascade). `T_QUIZ_QUESTION_QQN` et `T_GAME_GAM.GAM_QUIZ_ID` référencent `T_QUIZ_QUZ` sans `ON DELETE` ; `T_GAME_PARTICIPANT_GPA` et `T_GAME_ANSWER_GAA` sont effacées avec leur partie (`ON DELETE CASCADE`, #157). Le pilote lit la question d'une partie par son rang dans la liste courante du quiz (`RepositoryQuizQuestions.questionAt`), jamais par son identifiant. Les codes `QUESTION_IN_QUIZ` et `QUIZ_IN_USE` sont au catalogue (`error-codes.md`) mais absents de `src/common/error-codes.ts`.

| US | Verdict | CA nécessaires | CA repoussés | Raison |
|---|---|---|---|---|
| US-008 garde de suppression des questions | **Nécessaire** | CA-43, 44 | | Une suppression en `500` est inacceptable (Q2). |
| US-005 suppression d'une question | **Nécessaire, amendée** | CA-44 (renvoi à US-008 CA-43), CA-44a (nouveau, `QUESTION_IN_GAME`, #177) | | Une question jouée puis retirée de tout quiz répondrait encore `500`. |
| US-008 modification d'un quiz | **Nécessaire** | CA-27 à 35 | | Corriger un quiz sans le recréer (Q2). |
| US-008 suppression d'un quiz | **Nécessaire, amendée** | CA-36 à 42 (CA-37 et CA-39 précisés, #175) | | Retirer un quiz, même déjà joué (Q6). |
| US-010 garde `QUIZ_IN_USE` | **Nécessaire, amendée** | CA-52 (encadré, #175) | | Livrée avec le `DELETE` du quiz. |
| US-008 filtres de la liste | Déjà livrés | CA-18, CA-19 (#125, PR #285) | | Le hub les sert ; Angular ne les affiche pas (Q9, hors de ce dépôt). |
| US-008 couverture | Méthode (#54) | | CA-50 | Ne se livre pas par tranche. |
| US-006 filtres des questions | Repoussée (Q2) | | CA-1 à 18 | Inutiles à quelques dizaines de questions. |
| US-007 `PATCH` des questions | Repoussée (Q3 du cadrage) | | CA-1 à 25 | Le formulaire d'Angular a la question entière : `PUT` complet. |
| US-016 médias | Repoussée (Q2) | | tous | Le firmware ne joue aucun son. |

CA déjà couverts par le code : US-008 CA-44 (une question hors de tout quiz et jamais jouée répond `204`), sauf la nuance de `QUESTION_IN_GAME` (#177).

## 2. Décisions du jalon

Q2, Q6, Q7 et Q10 tranchées par Olivier au cadrage du 2026-12-05, sur la recommandation de l'agent ; A et B tranchées dans l'interview de cette session, sur recommandation. Détail, options écartées et conditions de réouverture : `docs/decisions/DECISIONS.md`.

| # | Décision | Specs modifiées |
|---|---|---|
| #174 | Périmètre B2, tranches hub, smoke, dépendances, dettes ; dette du pong d'un ESP32 soldée | ce document, `DEBTS.md` |
| #175 | Q6 : supprimer un quiz supprime ses parties terminées, par le code, dans une transaction ; ni migration ni `ON DELETE` | US-008 CA-37, CA-39 ; US-010 CA-52 (encadré) |
| #176 | Q7 : pas de garde hub contre l'édition du contenu de la partie active (**remplacée par #317**) | `DEBTS.md` |
| #177 | A : `409 QUESTION_IN_GAME` pour une question hors de tout quiz qui a des réponses enregistrées | US-005 CA-44, CA-44a ; US-008 (garde) ; `error-codes.md` |
| #178 | B : après la suppression en cascade, le sync montre la plus récente partie terminée restante ; aucun code | US-019 ; `DEBTS.md` |
| #179 | Constats reportés d'office du `PUT` et du `DELETE` d'un quiz et du `DELETE` d'une question | US-008 (blocs de constats), US-010, US-005 |

## 3. Tranches ordonnées

Une ligne par tranche, une PR chacune. « Smoke » : `oui` = un bloc PowerShell 7 lancé par Olivier ; `non` = prouvé par tests sur une vraie base SQLite, le hub assemblé ou le processus réel.

| # | Titre de commit | Type | CA visés | Smoke | Dépend de |
|---|---|---|---|---|---|
| 0 | `docs(specs): frame the quiz preparation milestone on the hub` | docs | ce document, #174 à #179 | non | (cette PR) |
| 1 | `fix(questions): refuse to delete a question that belongs to a quiz` | fix | US-008 CA-43, 44 ; US-005 CA-44, CA-44a (`QUESTION_IN_GAME`, #177) | non : clés étrangères actives sur une vraie base SQLite et hub assemblé | 0 |
| 2 | `feat(quizzes): update a quiz name and its questions` | feat | US-008 CA-27 à 35 (#179) | non : prouvé sur le hub assemblé avec le vrai dépôt (transaction, `last_updated_at`) | 1 |
| 3 | `feat(quizzes): delete a quiz with its finished games` | feat | US-008 CA-36 à 42 (cascade, #175), US-010 CA-52 | non : cascade et transaction sur une vraie base SQLite, hub assemblé ; `src/index.test.ts` si la composition change | 0 (ordre du cadrage : après 2) |

Côté Angular (hors de ce dépôt, `docs(specs): frame the quiz preparation milestone on the Angular side`) : sa tranche 4 (supprimer une question) vient **après la tranche hub 1**, sa tranche 7 (modifier un quiz) **après la tranche hub 2**, sa tranche 8 (supprimer un quiz) **après la tranche hub 3**.

Remarques :
- **1 avant 2** : sans le `PUT` d'un quiz, une question jouée reste dans son quiz (les quiz n'étaient ni modifiables ni supprimables) et `QUESTION_IN_QUIZ` la protège ; le `PUT` rend atteignable une question jouée qui n'appartient plus à aucun quiz, que `QUESTION_IN_GAME` doit refuser avant que le `PUT` ne soit livré.
- La tranche 3 ne rend pas ce cas atteignable : supprimer un quiz supprime ses parties terminées **et leurs réponses** (`ON DELETE CASCADE` de `GAA_GAME_ID`) ; une question jouée dans la partie d'un autre quiz reste dans cet autre quiz, donc sous `QUESTION_IN_QUIZ`. Elle ne dépend que de la tranche 0 ; l'ordre 1, 2, 3 est celui du cadrage (Q10).
- Aucune tranche ne crée de migration : `T_QUIZ_QUESTION_QQN` et `T_GAME_GAM` gardent leur DDL ; les liaisons et les parties sont supprimées par le code (#175).
- Les nouveaux fichiers vivent sous `src/quizzes/`, `src/questions/` et `src/games/`, déjà nommés dans `.dependency-cruiser.cjs` : aucun dossier de plus. La garde de `QUESTION_IN_GAME` lit `T_GAME_ANSWER_GAA` depuis `questions/` : un port injecté depuis `src/index.ts`, comme `QuestionRouteConfiguration` le fait pour le validateur d'UUID, si `npm run layers` refuse l'import direct (à trancher à la porte 1 de la tranche 1).
- Le nombre de parties terminées affiché par la confirmation d'Angular (« Supprimer le quiz et ses N parties terminées ? », Q6) ne demande rien au hub : Angular le compte par `GET /api/v1/games` (`quiz_id`, `status`, #159), qui n'a pas de filtre par quiz.
