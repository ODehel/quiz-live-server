# Buzz'O'Live : méthode de travail

Détail complet : `docs/method/WORKFLOW.md` (source de vérité, copie identique dans chaque dépôt).

## Rôles
- Claude fait le code, les tests et les docs, crée la branche, commit, pousse et ouvre la PR.
- Olivier relit la PR, la fusionne en squash et lance les smoke tests. Il ne code pas.

## Une session = une PR unique
Le titre de la session est le titre de la PR et du commit de squash.
Branche `session/<titre-du-commit>`, sans parenthèses (ex. `session/test-questions-list-page-beyond-total`).

## Ouverture
`git status` et `git log -5`. Arbre non propre ou branche autre que `main` : stop et le dire.
Puis branche de session. Script : `scripts/session-open.ps1` (lecture seule).
Agent (espace Linux) : `sh scripts/prepare-agent-workspace.sh` depuis la racine, avant toute commande npm ; il active le hook pre-commit du clone.
Le `PATH` qu'il affiche se préfixe à CHAQUE commande : le shell d'un agent ne garde pas l'environnement d'une commande à l'autre.

## Les deux temps de validation
- **Porte 1 (cadrage)** : proposée par Claude, ≤ 10 lignes. Rien d'écrit avant l'accord.
- **Revue de PR** : Claude ouvre la PR (résumé par fichier, vérifications, points à challenger,
  « ce que j'aurais pu faire autrement et pourquoi j'ai tranché ainsi »). Puis il s'arrête :
  la fusion est faite par Olivier uniquement.

## Règles git
- Staging fichier par fichier, jamais `git add .`.
- Pas de force push, pas de commit direct sur `main`, jamais de fusion de PR par Claude.
- Une PR unique par session : plusieurs commits sur la branche sont acceptés, la PR est
  fusionnée en squash (un seul commit sur `main`).

## Smoke tests
Claude écrit un bloc PowerShell, Olivier le lance, la sortie va dans
`smoke-test-summary.txt` que Claude lit puis supprime.

## Duplication des tests
`npm run duplication:tests` échoue sur tout bloc absent de `.jscpd.tests.baseline.json` (chercher `[NEW]` dans la sortie).
- Régénérer l'état (`npm run duplication:tests:update-baseline`, fichier commité dans la même PR) seulement quand la PR
  retouche, supprime ou déplace un test porteur de blocs connus, ou renomme son fichier. Jamais pour une copie neuve.
- Revue du diff de l'état : chaque empreinte ajoutée correspond à une retouche ou à un déplacement visible dans le diff
  des tests ; un compteur qui augmente, ou un ajout sans cette contrepartie, est une copie admise.
- Pas de commentaire `jscpd:ignore` : il sort le code des deux contrôles de duplication.
- L'option `ignoreIdentifiers` n'est que dans `.jscpd.production.json` (#113) : activée pour les tests, elle compterait 336 blocs au lieu de 254, et casserait l'état ou l'élargirait de 82 copies (`DEBTS.md`). Une copie de test à un nom près passe donc ce contrôle.

## Garde des duplications
`npm run duplication:guard` (étape de CI avant les deux contrôles, décision #108) échoue sur ces faux verts de jscpd :
- une ligne de `src` (production, tests, `test-support`, même dans une chaîne) qui contient `jscpd:ignore` : la sortie dit `fichier:ligne`. Un test qui doit écrire ce marqueur le construit à l'exécution.
- une `.jscpd.tests.json` sous laquelle deux copies neuves ne font plus échouer le contrôle (clé `failOnNewClones` absente, mal orthographiée, ≠ 0 ou mal typée), ou une `.jscpd.production.json` sous laquelle deux copies neuves, dont l'une a tous ses identifiants renommés, ne sortent plus en code 1 (clé `exitCode` absente, mal orthographiée, à 0 ou à 2 ; clé `ignoreIdentifiers` absente, mal orthographiée, à `false` ou mal typée, décision #113) : la garde rejoue chaque contrôle sur un témoin à la racine de `src` (`[NEW]` exigé pour les tests, sur deux copies exactes ; `Clone found` pour la production, sur deux copies à un nom près) ; la sortie de jscpd est affichée.
- un contrôle qui analyse un autre nombre de fichiers de `src` que celui attendu (`ignore`, `pattern` ou `path` qui en retire, décision #110) : la garde lance jscpd avec `-k 1 -l 1` (sans seuil, il compte tous les fichiers que la configuration laisse passer) et compare `statistics.total.sources` à un compte indépendant des `.ts` et `.mjs` de `src` : tests = `*.test.ts` et `test-support/`, production = le reste. La sortie dit `analyses N files of src, M expected`. Un fichier vide dans `src`, ou une extension nouvelle que jscpd reconnaît, fait échouer ce compte. Le compte est un nombre, pas un ensemble : un échange à somme nulle (3 fichiers retirés, 3 ajoutés) passe (`DEBTS.md`).
- une clé de `.jscpd.tests.json` ou de `.jscpd.production.json` hors de la liste permise (`allowed` dans `scripts/duplication-guard.mjs`) : seuils (`minTokens`, `minLines`…) et clés inconnues, que jscpd accepte sans effet (code 0), sont refusés. Changer un seuil, ou ajouter une clé, est une décision de conception : la liste et un cas de test changent avec elle (`ignoreIdentifiers`, permise pour la production seule, en est le précédent, #113). Les valeurs des clés permises ne sont pas vérifiées (`DEBTS.md`). Les trois scripts npm de duplication sont figés sans option de ligne de commande par `src/duplication-guard.test.ts`.
- Remède : retirer le commentaire (la copie se règle par un `refactor`, jamais par une exclusion) ; remettre la configuration. Ne pas relâcher le motif ni le témoin.
- `src/duplication-guard.test.ts` prouve ces refus ; une option de `.jscpd.tests.json` ou de `.jscpd.production.json` ajoutée, retirée ou changée s'y accompagne d'un cas.

## Complexité des fonctions
`npm run lint` échoue sur toute fonction de complexité cyclomatique supérieure à 8 (seuil propre au hub), tests compris.
Remède : extraire des fonctions nommées, sous tests verts. Pas de commentaire `eslint-disable` ni de seuil relevé.
- `src/complexity-guard.test.ts` prouve que le seuil mord : une fonction de complexité 9 fait échouer le lint, une de 8 passe, en production comme en test. Un `max` changé ou une règle limitée aux fichiers hors test y rougit.

## Couches du hub
`npm run layers` échoue sur tout import qui traverse une couche ; les couches et leurs règles sont dans `.dependency-cruiser.cjs`
(décision #103). Le nom de la règle dans la sortie dit laquelle est enfreinte.
- Remède : déplacer le code, ou injecter l'abstraction depuis la composition (`src/index.ts`) comme le fait `QuestionRouteConfiguration`
  pour le validateur d'UUID. Pas de règle relâchée, pas de dossier ou de fichier ajouté à une couche pour faire passer.
- Un nouveau dossier sous `src/` échoue tant qu'il n'est pas nommé dans la liste des couches ; le nommer est une décision de conception
  (`docs/decisions/DECISIONS.md`), pas un geste de dépannage.
- Pas de `severity` autre que `error`, pas de `--ignore-known`, pas de fichier de violations connues. `src/dependency-layers.test.ts`
  prouve que chaque règle mord ; une règle ajoutée ou changée s'y accompagne d'un cas qui la fait échouer.

## Mutants survivants
`npm run mutation:changed -- --base <réf>` (étape de CI avant les tests, décision #104) échoue quand un mutant survit, ou qu'aucun test ne couvre, dans un fichier de production
modifié depuis `<réf>` : `src/**/*.ts` hors `*.test.ts`, `*.interface.ts`, `src/test-support`, `index.ts` et `seed.ts` (liste dans `stryker.config.json`). Un `Timeout` vaut tué.
Un `CompileError` n'est tué que si `tsc` refuse aussi le mutant : la garde le rejoue en mémoire (`scripts/tsc-replay.mjs`, décision #239) et compte `TscAccepted` un mutant que tsc accepte.
La sortie dit `fichier:ligne Statut Mutateur => remplacement`. Pour rejouer un fichier : `npx stryker run --mutate src/<dossier>/<fichier>.ts`.
- Remède : un test du comportement du CDC qui tue le mutant (le commit `spec:` cite le mutant tué). Un mutant équivalent, que nul test ne peut distinguer, se règle en changeant
  le code (`refactor`, comportement observable inchangé, suite verte). Un comportement que le CDC ne décrit pas ne se fige pas par un test pour tuer un mutant : le remonter.
- Interdit : `// Stryker disable` ou `restore` (la garde refuse le commentaire, même dans un fichier dont tous les mutants sont tués), `thresholds.break` abaissé, `ignorers`,
  fichier retiré de `mutate`. `src/mutation-guard.test.ts` prouve ces refus, dont celui d'un `CompileError` que tsc accepte ; une option de `stryker.config.json` ajoutée, retirée ou changée s'y accompagne d'un cas.

## Code de production que seuls ses tests utilisent
`npm run knip:production` (étape de CI juste après `npm run knip`, décision #111) échoue sur un export ou un fichier de production qu'aucun code de production n'atteint : un test qui l'importe ne le garde plus en vie. La sortie nomme l'export ou le fichier.
- Remède : retirer `export` (le test passe par l'API publique), brancher le code ou le supprimer. Pas de test qui importe un détail interne pour le garder en vie.
- Un script `npm run` ou un fichier lancé par `tsx` que le code n'importe pas se déclare dans `knip.production.jsonc` (entrée `!` avec sa raison). `admission-policy.ts` y est écarté jusqu'à US-009 (`DEBTS.md`).
- Interdit : `ignoreExportsUsedInFile`, `ignoreDependencies`, `ignoreFiles` ou une exception de plus dans `ignoreIssues` pour faire passer un constat, `--strict` retiré ou ajouté sans décision, `--production` ou `--config` retirés du script. `npm run knip` garde `--treat-config-hints-as-errors`.
- Une commande lancée par un script `npm run` de production (`tsx`) vient d'un paquet de `dependencies`, sinon le passage échoue (`Unlisted binaries`, décision #307) : pas d'`ignoreBinaries`.
- `knip.production.jsonc` ne tient que les clés `entry`, `project` et `ignoreIssues` (`admission-policy.ts`, type `files`) : un test les fige. Une clé ou une exception de plus est une décision de conception ; la liste et un cas changent avec elle.
- `src/knip-production.test.ts` prouve que la garde mord et fige le script et l'étape de CI ; il exige une sortie vide de knip sur l'arbre propre (faux rouge possible à une montée de version de knip) ; une option de `knip.production.jsonc` ajoutée, retirée ou changée s'y accompagne d'un cas.

## Analyse SonarQube Cloud
Informative, hub seul (décisions #112, #114) : aucune étape de CI n'échoue à cause de Sonar. Config : `sonar-project.properties`.
Deux étapes de `ci.yml` après `npm run test:coverage` ; elles se sautent sans `SONAR_TOKEN` (PR de fork) et ne partagent jamais le jeton.
- Exigence permanente côté Sonar : le secret `SONAR_TOKEN` du dépôt, et l'analyse automatique du projet désactivée (sinon le scanner échoue).
- `sonar.exclusions` et `sonar.test.inclusions` ne font que séparer les tests des sources (valeur décidée, #114) ; pas de `NOSONAR`, ni d'autre exclusion, inclusion ou `sonar.issue.ignore.*`, ni de `sonar.qualitygate.wait`.
  Le remède à un constat reste un `refactor`. `src/sonar-guard.test.ts` prouve le refus des clés et de la valeur ; `sonar.qualitygate.wait` n'y est gardé que par un cas sur le fichier réel.
- Un constat Sonar ne se règle pas par une règle désactivée dans l'interface de Sonar sans décision (`docs/decisions/DECISIONS.md`).

## Revue automatique des PR
Informative, hub seul pour l'essai (décision #261) : `.github/workflows/review.yml` lance Claude (Sonnet 5.5) sur chaque PR non brouillon vers `main`,
avec la grille de `.claude/REVIEW.md`. Il écrit une synthèse (une ligne par principe), que le workflow publie, et des commentaires en ligne ; il n'approuve ni ne bloque.
- Sans synthèse publiée, le job échoue (décision #274). C'est le cas attendu d'une PR qui modifie `review.yml` : l'action ne la relit pas.
- Exigence permanente : le secret `CLAUDE_CODE_OAUTH_TOKEN` du dépôt (abonnement Claude d'Olivier, `claude setup-token`) et l'application GitHub Claude installée.
- La grille est lue sur la branche de base : une PR qui la modifie est relue avec l'ancienne. La changer est une décision (`docs/decisions/DECISIONS.md`).
- Pour l'essai, elle tient lieu de revue indépendante : la session lit la synthèse publiée sur sa PR et règle chaque constat dans la même PR (correction, dette nommée ou désaccord argumenté), jamais en affaiblissant la grille.

## Le réel fait foi
Le handoff (`docs/sessions/`) est une hypothèse. On le confronte à l'état réel à chaque
ouverture ; en cas d'écart, le réel gagne.

## Conventions de commit
`feat` (atteignable en prod), `fix` (correction), `chore` (code dormant, outillage),
`refactor` (comportement inchangé), `test` (tests seuls, test-support compris ; jamais `test` si une ligne de production change),
`docs` (documentation seule).
Description à l'impératif, capacité observable, jamais le mécanisme.
