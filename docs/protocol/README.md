# Messages de référence du protocole WebSocket

`messages.json` est la référence des messages qu'échangent le hub, l'admin (quiz-live-angular) et les buzzers (quiz-live-buzzer) sur `/ws`.
Chaque exemple est **exact** : c'est la trame que le hub a réellement envoyée, ou acceptée, pendant une partie scriptée
(`src/websocket/protocol-messages.test.ts`), avec une horloge, des minuteurs, des identifiants et des jetons fixes.

## Format

Un objet JSON à une clé, `messages` : un tableau d'entrées, toutes de la même forme.

```json
{
  "messages": [
    { "type": "buzz", "from": "buzzer", "to": "hub", "example": { "type": "buzz" } },
    { "type": "buzz_accepted", "from": "hub", "to": "buzzer", "example": { "type": "buzz_accepted" } }
  ]
}
```

| Clé | Valeur |
|---|---|
| `type` | Le `type` du message, le même que celui de `example`. |
| `from` | Qui envoie : `"hub"`, `"admin"` ou `"buzzer"`. |
| `to` | Qui reçoit : `"hub"` pour un message d'un client ; `"admin"` ou `"buzzer"` pour un message du hub. |
| `example` | Le message exact, objet JSON, clés dans l'ordre où le hub les écrit. |

- Les chaînes, nombres, booléens, `null`, tableaux et objets sont du JSON standard : le fichier se lit avec `JSON.parse` en TypeScript
  et avec `deserializeJson` d'ArduinoJson en C++ (le fichier fait environ 28 Ko indenté).
- Les messages des clients viennent d'abord, dans l'ordre du fichier ; puis ceux que reçoit l'admin, dans l'ordre où il les a reçus ; puis ceux que reçoit
  un buzzer, connexion par connexion (dans l'ordre où elles se sont ouvertes), chacun là où il est arrivé la première fois.
- Un même `type` peut avoir **plusieurs entrées** pour un même destinataire, une par forme : par exemple `question_result` d'un QCM (avec `player_answer`)
  et d'une question SPEED (sans), `question_choices` diffusé ou rejoué à un buzzer qui revient (avec `remaining_seconds`), `game_state_sync` sans partie,
  à chaque statut de la partie ou partie terminée. La forme est l'ensemble des clés de premier niveau, plus la valeur de `status` quand le message en a un.
- Un consommateur distingue les entrées d'un même `type` et d'un même `to` ainsi, sans autre champ :
  - en général, par l'**ensemble des clés** de premier niveau d'`example` (`question_result` avec ou sans `player_answer`) ;
  - `game_state_sync` et `game_resumed`, par la valeur de **`status`** (`OPEN`, `QUESTION_TITLE`, `QUESTION_OPEN`…) puis par les clés : deux `QUESTION_OPEN`,
    celui d'un QCM et celui d'une SPEED (avec `remaining_seconds`) ;
  - `error`, par le couple **`code` et `message`**.
- `error` a **une entrée par code et par texte** que le hub envoie par WebSocket (`INVALID_MESSAGE` en a trois, une par champ refusé). Les codes de fermeture
  de la connexion (`4001`…`4006`, `1011`) n'y figurent pas : ce ne sont pas des messages (`DEBTS.md`).
- Le fichier ne contient que des exemples : les valeurs permises d'un champ (`media` : `image` ou `sound`, les sons système…) sont dans les CDC
  (`docs/specs`, US-009 à US-021), qui font foi. Les formes que la partie scriptée ne joue pas (valeurs `null`, statuts non atteints) sont listées
  dans `DEBTS.md` (« formes des chemins non joués »).
- Les messages que le CDC décrit mais que le hub n'émet pas encore (par exemple `timer_tick`, US-011 CA-11 et US-012 CA-9, hors cible depuis la décision #132)
  sont absents du fichier : il ne tient que ce que le hub envoie réellement.
- `buzzer_connected` a pour référence l'arrivée d'un buzzer (US-009 CA-27). Le hub envoie aussi ce message à l'admin pour sa propre connexion, hors CDC :
  c'est un défaut connu (`DEBTS.md`, zone websocket), écarté des références par le test et corrigé par un futur `fix(websocket)`. Un client ne s'y fie pas.
- Les jetons des exemples (`admin-token`, `buzzer-01-token`) sont ceux de la partie scriptée ; un vrai client envoie son JWT. L'URL de base des médias
  est `http://192.168.1.10:3000`.

## Ce que prouve le test

`src/websocket/protocol-messages.test.ts` :

1. lit les messages des clients du fichier et les envoie au hub assemblé (`src/test-support/assembled-hub.ts`) ; le hub y répond comme le CDC le dit,
   ce qui prouve qu'il les accepte. Le test n'écrit aucun message de client : chacun est un exemple du fichier, envoyé tel quel, ou avec un seul champ changé
   pour un autre cas (le `token` de `auth` et d'`auth_refresh` pour les autres buzzers et les refus de renouvellement, le champ que le hub refuse, la réponse
   `"B"` du second joueur). Un message de client du fichier que la partie n'envoie pas fait échouer le test ;
2. enregistre chaque trame reçue par l'admin et par les buzzers et en garde la première de chaque type et de chaque forme (sauf le `buzzer_connected` que
   l'admin reçoit pour lui-même) ;
3. compare le fichier ainsi produit à `messages.json` : **une différence fait échouer le test** ;
4. relève dans le code de production (`src`, hors tests et `test-support`) chaque `type: "…"` de message, chaque code d'`error` envoyé et chaque type de message
   de client lu : un type ou un code absent du fichier fait échouer le test. Cette garde est textuelle : elle ne voit ni le destinataire, ni le texte
   d'une erreur, ni la forme d'un message (`DEBTS.md`).

## Mettre à jour le fichier

Une modification volontaire d'un message (code du hub ou scénario) se reporte dans le fichier par :

```sh
npx vitest run src/websocket/protocol-messages.test.ts --update
```

Les messages des clients s'écrivent à la main dans le fichier ; la commande les garde tels quels et réécrit les messages du hub.
En CI, rien n'est jamais réécrit : sans `--update`, un fichier différent est une erreur.

## Règle

Une référence changée (entrée ajoutée, retirée ou modifiée) est un changement du protocole : la PR qui la change le dit, et annonce une session
dans quiz-live-angular et dans quiz-live-buzzer pour y reporter la nouvelle version du fichier.
