# Jalon — images et sons (hub)

> **Datation** : relevé du HEAD `10fcf9a` (main, 2026-12-06). Le réel fait foi : re-confronter le code avant chaque tranche.
> Document de cadrage, pas une US : il ne crée aucun CA. Il dit quels CA d'US-016, US-017 et US-018 sont nécessaires pour qu'une partie ait des sons et des images, dans quel ordre les livrer côté hub, et les choix de contrat pris avec Olivier le 2026-12-06. Suite de `JALON-ambiance-de-partie.md` (hub terminé), qui repoussait les médias en lot C.

## Objectif

Une partie en famille avec des sons et des images : les buzzers jouent les sons de jeu (appui, bonne réponse, fin du chrono…), puis une question peut porter une image et un son, et le maître peut diffuser un jingle.

Aucun nouvel état de partie. Trois familles de messages, livrées dans cet ordre (#192) :
1. `play_system_sound` (US-018) : le hub nomme un son du catalogue, le buzzer joue le fichier qu'il a déjà en mémoire. Aucun fichier à stocker ni à servir côté hub.
2. Upload et service des fichiers (US-016), puis `question_media` : le hub envoie l'URL du fichier, le buzzer le télécharge (#193).
3. Jingles (US-017) : upload par le maître, `play_sound_url`.

## Contraintes matérielles

Buzzer Basic : partition 2 Mo sans OTA, flash à 71 %, `spiffs` gardé pour les sons ; un seul CrowPanel. Les CrowPanel Advanced (16 Mo) arriveront plus tard : le jalon ne les suppose pas. D'où : rien de volumineux dans les messages WebSocket (`VISION.md`), fichiers téléchargés à la demande (#193), formats minimaux (#194).

## 1. US candidates

| US | Verdict | CA nécessaires | CA repoussés | Raison |
|---|---|---|---|---|
| US-018 sons système | **Nécessaire, amendée** | CA-1 à 17 (CA-7 et CA-8 précisés, voir #195 ; CA-16 et CA-19 alignés sur US-009, voir #197) ; CA-18 reste une contrainte firmware | | Premier lot : messages seuls, aucun stockage. |
| US-016 upload médias | **Livrée (tranches 4 et 5, #198, #200)** | CA-1 à 30 (CA-1, 2, 9, 10, 14 amendés : jpeg et wav, `415` natif ; CA-24 sans objet : pas de `PATCH`) | | Le service des fichiers et `question_media` sont la tranche 5 (CA-31 à 52, #199), livrée (#200). |
| `question_media` | **Livrée (tranche 5, #200)** | US-016 CA-31 à 40 (`GET /uploads/questions/:filename`, rôles admin et buzzer) et CA-41 à 52 (`trigger_media`, `question_media`, `MEDIA_NOT_FOUND`, `SERVER_BASE_URL`) | Rejeu à la reconnexion (spécifié par la décision #233, code à venir : US-019 CA-41 à CA-48), médias dans `game_state_sync`, son système joint, `GET` restreint à la question en cours (`DEBTS.md`) | Écrite dans US-016 (« Service des fichiers », « Annonce du média »). |
| US-017 jingles | **Livrée (tranches 6 et 7, #202, #203)** | CA-1 à 45 : upload, liste, lecture, suppression (CA-1 à 21, 31 à 35, wav seul, `415` natif) ; `play_sound` dans tous les états, `SOUND_NOT_FOUND` jugé en base (CA-22 à 30) ; `GET /uploads/sounds/:filename` aux rôles admin et buzzer, URL absolue (CA-37 à 45) ; CA-36 (couverture) reste | `stop_sound`, jingles dans `game_state_sync`, rejeu à la reconnexion, `GET` restreint aux jingles diffusés (`DEBTS.md`) | Suit l'upload et le service de fichiers ; deux tranches (6 et 7). |

## 2. Décisions du jalon

| # | Décision | Specs modifiées |
|---|---|---|
| #192 | Ordre : sons système, upload et `question_media`, jingles (choix d'Olivier) | ce document |
| #193 | Un fichier est récupéré par le buzzer en HTTP `GET` sur une URL du hub, avec son jeton ; pas de contenu dans le WebSocket (choix d'Olivier) | US-016, US-017 CA-29, CA-37 à 45 |
| #194 | Formats acceptés à l'upload réduits à jpeg et wav (choix d'Olivier) | US-016 CA-1, 2, 9, 10 ; US-017 CA-1, 7 |
| #195 | Constats reportés d'office : sons système et `game_started`, `GAME_END` et `PATCH` | US-018 CA-7, 8 |
| #197 | Constats reportés d'office : `trigger_system_sound`, CA-16 et CA-19 alignés sur US-009, `targets` | US-018 CA-11, 14, 16, 19 |
| #198 | Upload et suppression des médias d'une question : `@fastify/multipart`, `415` natif, octets magiques, CA-24 sans objet, constats reportés | US-016 CA-1, 2, 9, 10, 14, 24, `error-codes.md`, `SECURITE-TRANSVERSALE.md` |
| #199 | Annonce du média d'une question : `trigger_media` en `OPEN`, `question_media` aux buzzers et à l'admin, `MEDIA_NOT_FOUND`, `SERVER_BASE_URL` facultative, `GET /uploads/questions/:filename` aux rôles admin et buzzer (choix d'Olivier) ; constats reportés | US-016 CA-31 à 52, Périmètre ; `AUTHENTIFICATION.md`, `SECURITE-TRANSVERSALE.md`, `CONVENTIONS-TECHNIQUES.md`, `error-codes.md`, US-017 (renvoi) |
| #200 | Service des fichiers et annonce du média livrés : CA-31 à 52 à la lettre, constats reportés de #199 tels quels ; `404` d'une route inconnue, `500` standard, lecture en mémoire, base de l'URL lue au démarrage | US-016 (Réalisation de la tranche 5), `error-codes.md`, `CONVENTIONS-TECHNIQUES.md` |
| #201 | Jingles : `GET /uploads/sounds/:filename` calqué sur US-016 CA-31 à 40, `play_sound` dans tous les états, rien à l'admin en cas de succès, `SOUND_NOT_FOUND` jugé en base (choix d'Olivier) ; constats reportés (wav seul, `415` natif, multipart et ordre de #198, `src/sounds/` nommé dans les couches) | US-017 CA-1 à 45 ; `AUTHENTIFICATION.md`, `SECURITE-TRANSVERSALE.md`, `CONVENTIONS-TECHNIQUES.md`, `error-codes.md` |
| #202 | Upload, liste, lecture et suppression des jingles livrés : `src/sounds/` dans les couches, format wav et lecture du multipart partagés avec US-016 ; constats reportés (longueur en points de code, messages, `AUDIO/WAV` accepté par le parseur, `500` sans ligne stockée) | US-017 (Réalisation de la tranche 6), `error-codes.md` |
| #203 | `play_sound` et `GET /uploads/sounds/:filename` livrés à la lettre : ciblage, envoi et journal partagés avec les sons système, service des fichiers partagé avec les médias des questions ; constats reportés (UUID en majuscules, base finissant par `/`) | US-017 (Réalisation de la tranche 7), `error-codes.md` |

## 3. Tranches ordonnées

Une PR chacune. « Smoke » : à fixer au temps (b) de chaque tranche ; les messages WebSocket se prouvent sur le serveur assemblé, le son réellement joué relève du firmware.

| # | Titre de commit | Type | CA visés | Smoke | Dépend de |
|---|---|---|---|---|---|
| 1 | `docs(specs): frame the images and sounds milestone on the hub` | docs | ce document, #192 à #195 | non | |
| 2 | `feat(websocket): play system sounds on the buzzers on game events` | feat | US-018 CA-1 à 9, 17 | non | 1 |
| 3 | `feat(websocket): play a system sound on the master's request` (livrée, #197) | feat | US-018 CA-10 à 16 | non | 2 |
| 4 | `feat(questions): upload and delete the media of a question` (livrée, #198) | feat | US-016 CA-1 à 30 | non (CI fait foi) | 1 |
| 5 | `feat(websocket): announce the media of a question to the buzzers` (livrée, #200) | feat | US-016 CA-31 à 52 | non (CI fait foi) | 4 |
| 6 | `feat(sounds): upload, list and delete the jingles` (livrée, #202) | feat | US-017 CA-1 à 21, 31 à 35 | non (CI fait foi) | 4 |
| 7 | `feat(websocket): play a jingle on the buzzers` (livrée, #203) | feat | US-017 CA-22 à 30, 37 à 45 (dont `GET /uploads/sounds/:filename`) | non (CI fait foi) | 5, 6 |

Firmware (lecteur de son, US-FW-021) et Angular (upload, déclenchement manuel) attendent les tranches 2-3 et 4-7 ; leur cadrage est dans leurs propres sessions.

## 4. Repoussés et points ouverts

| Point | Condition de réouverture |
|---|---|
| Taille maximale des fichiers | Le budget mémoire du buzzer, donné par le cadrage firmware ; 10 Mo (CA existant) tant qu'il n'est pas fixé |
| Résolution des images, fréquence et débit du wav | Le cadrage firmware ; le hub ne vérifie que le type MIME et la taille |
| Conversion côté hub (sharp, ffmpeg) | Un CrowPanel Advanced ou un besoin de formats libres |
| Formats png, gif, webp, mp3, ogg | Idem |
| Sons système personnalisables | Hors US-018 |
