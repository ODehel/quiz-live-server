# US-024 — Servir le hub en HTTPS avec un certificat épinglé

> **Statut : Implémentée** (CA-1 à CA-16) le 2026-12-26 par `feat(tls): serve the hub over HTTPS with a pinned certificate` (décision #289). Cadrée le 2026-12-25 (décision #286).
>
> **Sources** : US-FW-025 du firmware (dépôt `quiz-live-buzzer`, PR #330, décision firmware #260, section « À reporter dans quiz-live-server », écrite sans lire le code du hub) et la décision #260 d'Olivier : certificat auto-signé du hub, **épinglé** par le buzzer, dont l'empreinte lui est donnée à l'appairage Bluetooth par Angular (US-FW-024). Cette US fait foi côté hub ; elle reprend le contrat du firmware et le corrige là où le code du hub l'impose.

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md). Le hub tourne sur le PC de l'emprunteur, **sur un réseau local**, à une adresse IP qui change d'un PC à l'autre : aucune autorité publique ne peut signer son certificat, et un certificat lié à une IP n'aurait pas de sens (US-FW-025, contexte).

---

## 🎯 User Story

> **En tant que** personne qui emprunte les buzzers,
> **quand** je lance le hub sur mon PC,
> **alors** tout ce qui passe entre le hub, mes buzzers et l'application Angular est **chiffré**, et un buzzer ne parle qu'à **mon** hub, **sans que je saisisse rien de plus** qu'aujourd'hui.

---

## Choix d'Olivier (décision #286)

1. **Un seul port, tout en TLS** (carte du 2026-12-25 : « Un seul port, tout en TLS »). Le hub n'écoute **plus en HTTP**. Le port est toujours `PORT` (défaut `3000`) et celui de la découverte UDP (US-023) : le firmware n'a rien à changer de ce côté. Angular, ses tests de bout en bout, les scripts de smoke et les tests du hub passent en `https://` et `wss://` (section « Impact sur les clients »). Écarté : garder HTTP sur un autre port ou en plus.
2. **Certificat généré par le hub**, avec la dépendance npm **`selfsigned`** (JavaScript pur : rien à installer sur le PC de l'emprunteur). Écartés : `openssl` (absent par défaut sous Windows) et un certificat fourni à la main.
3. Choix repris du firmware (décision #260) : auto-signé et **épinglé par l'empreinte SHA-256** ; TLS sans vérification et autorité locale flashée dans chaque buzzer écartés.

---

## ✅ Critères d'acceptance

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | Le hub démarre (`npm start`) et le dossier `tls/` du dossier de travail n'a ni certificat ni clé | Le hub génère une clé privée et un certificat auto-signé, les écrit en PEM dans `tls/hub-key.pem` et `tls/hub-cert.pem` (le dossier est créé s'il manque), puis écoute en TLS sur `PORT` |
| CA-2 | Le hub redémarre et `tls/hub-key.pem` et `tls/hub-cert.pem` existent et vont ensemble | Il **réutilise** ces fichiers sans les réécrire : l'empreinte (CA-9) est **identique** à celle du lancement précédent. Un hub qui change d'empreinte à chaque lancement obligerait à réappairer tous les buzzers |
| CA-3 | Un seul des deux fichiers existe, ou l'un n'est pas du PEM lisible, ou la clé n'est pas celle du certificat (contrôle : `X509Certificate.checkPrivateKey` de `node:crypto`) | `npm start` refuse de démarrer : code de sortie `1`, `Server starting failed: <cause>` sur la sortie d'erreur, la cause **nomme le fichier fautif** et dit quoi faire (restaurer la sauvegarde, ou supprimer **les deux** fichiers pour en générer un nouveau, ce qui oblige à réappairer les buzzers), rien n'écoute, **aucun fichier n'est écrit ni remplacé**. Jamais de régénération silencieuse : elle changerait l'empreinte (CA-2) |
| CA-4 | Le dossier `tls/` ne peut pas être créé, ou un fichier ne peut pas y être lu ou écrit | Même refus que CA-3 (code `1`, `Server starting failed: <cause>`, rien n'écoute) |
| CA-5 | Le certificat généré (CA-1) | Auto-signé ; signature **SHA-256** ; valable **au moins 10 ans** à partir de sa création ; sujet `CN=Buzz'O'Live hub` ; noms alternatifs `localhost` et `127.0.0.1` seulement (**aucune adresse du réseau** : elle change, et seule l'empreinte compte pour le buzzer) ; clé que le TLS 1.2 de l'ESP32 (mbedTLS du framework Arduino 2.0.17) sait utiliser, donc **RSA 2048** (choix de l'agent, à challenger, constat 3) |
| CA-6 | Le hub écoute | **HTTPS** sur `PORT`, toutes les interfaces IPv4 (`0.0.0.0`, US-001 CA-1). **Aucune écoute HTTP**, sur aucun port. Un client qui parle HTTP en clair à ce port n'obtient **aucune réponse HTTP** : la connexion est fermée (ni redirection, ni page d'erreur, constat 1) |
| CA-7 | Un client propose TLS 1.1 ou moins | Refusé à la poignée de main. TLS 1.2 est le minimum, TLS 1.3 accepté |
| CA-8 | Un client ouvre `/ws` (US-009) | En `wss://<ip>:<PORT>/ws` : mêmes messages, mêmes codes de fermeture, même limite par minute et par IP (US-009 CA-26) qu'avec `ws://` avant cette US |
| CA-9 | `GET /api/v1/certificate/fingerprint` avec un jeton `admin` valide | `200` et `{ "fingerprint": "<64 chiffres hexadécimaux en minuscules, sans séparateur>" }` : le SHA-256 du certificat **en DER** que le hub présente en TLS. Même empreinte que celle que calcule un client TLS sur le certificat reçu, c'est ce que le buzzer compare (US-FW-025 CA-7) |
| CA-10 | La même route sans jeton valide, ou avec un jeton `buzzer` | `401 UNAUTHORIZED`, ou `403 FORBIDDEN`, comme toute route protégée ([SECURITE-TRANSVERSALE](../shared/SECURITE-TRANSVERSALE.md)) ; elle compte dans le compteur commun de requêtes (décision #96). Une méthode autre que `GET` : `405` du gestionnaire de l'API |
| CA-11 | Au démarrage, une fois le hub à l'écoute | La console affiche, **sur la sortie standard**, l'empreinte, après la ligne d'écoute (CA-12). Ex, non normatif : `🔒 Certificate SHA-256: 3f…9a`. Normatif : l'empreinte, telle que CA-9 la donne. Angular ne l'affiche pas (choix d'Olivier, décision #289) : elle sert à diagnostiquer un buzzer qui refuse le hub (constat 2) |
| CA-12 | Ligne d'écoute du démarrage (US-001 CA-3, CA-4) | Le schéma est `https` : ex, non normatif, `📡 Listening on https://192.168.1.42:3000` et `⚠️ No network interface found, listening on https://localhost:3000` |
| CA-13 | `SERVER_BASE_URL` (US-016 CA-50, CA-51 ; US-017 CA-37) | **Définie** : inchangée, écrite telle quelle (une valeur `http://…` n'est pas vérifiée, #199 : les buzzers la refuseraient, US-FW-025 CA-3). **Absente** : `https://<première IPv4 non interne>:<PORT>`, repli `https://localhost:<PORT>` |
| CA-14 | Réponse à la découverte UDP (US-023 CA-2) | **Inchangée** : `{"service":"buzzolive-hub","port":<PORT>}` ; `<PORT>` est désormais le port **TLS** (le seul). Le firmware n'a rien à lire de plus |
| CA-15 | Le dossier `tls/` | **Jamais versionné** : `/tls` est dans `.gitignore`, un test le fige, sur le modèle de celui de `.env` (`src/env-git.test.ts` ; `/uploads` n'a pas de test équivalent). La clé privée ne sort ni dans un journal ni dans une réponse (`src/hub-secrets.test.ts`, décision #315) ; l'empreinte, elle, est publique et peut figurer dans un journal |
| CA-16 | Plusieurs contrôles du démarrage échouent ensemble | Une seule erreur est rapportée. Ordre : `JWT_*`, `PORT`, `MAX_REQUESTS_PER_MINUTE`, `MAX_WS_CONNECTIONS_PER_MINUTE`, `DISCOVERY_PORT`, `APPLICATION_DIRECTORY` ([US-025](US-025-application-serving.md), CA-7), **le certificat (CA-3, CA-4)**, puis la base (`SQLITE_DB_PATH`, US-001 CA-10, puis l'ouverture). Le certificat passe **avant** la base : un refus n'y laisse pas un fichier de base créé (US-001 CA-8, décision #65) |

---

## 🔧 Spécifications techniques

| Élément | Choix |
|---|---|
| Serveur | Fastify en HTTPS (`https: { key, cert, minVersion: 'TLSv1.2' }`) ; `@fastify/websocket` s'attache au même serveur, donc `wss://` sans autre code |
| Génération | Paquet `selfsigned` (dépendance de production, la seule ajoutée) ; appelée **seulement** quand `tls/` n'a aucun des deux fichiers (CA-1) |
| Emplacement | `tls/hub-key.pem` et `tls/hub-cert.pem`, relatifs au dossier de travail comme `uploads/` (US-016) et la base ; **aucune variable d'environnement** (YAGNI, constat 4) |
| Empreinte | SHA-256 du certificat DER (`X509Certificate.raw` de `node:crypto`), calculée une fois au démarrage, en hexadécimal minuscule |
| Route | `GET /api/v1/certificate/fingerprint`, derrière l'authentification `admin` et le compteur commun, comme les routes des ressources |
| Couche | La génération et la lecture des fichiers sont un adaptateur d'infrastructure derrière une interface, injecté depuis la composition (`src/index.ts`), comme `DiskMediaStorage` ; la route ne connaît que l'empreinte |

---

## 📐 Périmètre

| Inclus | Exclu |
|---|---|
| TLS sur `PORT`, plus aucun HTTP (CA-6, CA-7) | Le client TLS du buzzer, la comparaison d'empreinte, le refus sans empreinte (firmware, US-FW-025) |
| Génération, réutilisation et refus du certificat (CA-1 à CA-5, CA-15, CA-16) | Lecture de l'empreinte, confiance au certificat dans le navigateur, écriture au buzzer par Bluetooth (Angular, section ci-dessous) |
| Publication de l'empreinte : route et console (CA-9 à CA-11) | Renouvellement du certificat (constat 3) |
| URL absolues et ligne d'écoute en `https` (CA-12, CA-13) | Authentification des utilisateurs et des jetons (inchangées) |

---

## 🔁 Impact sur les clients du hub

**Application Angular** (session Angular parallèle du 2026-12-25) :
- Le navigateur refuse un certificat auto-signé tant que l'emprunteur n'a pas fait l'**exception** : ouvrir une fois `https://<ip>:<PORT>` et accepter, avant d'ouvrir Angular. Sans elle, `fetch` et `WebSocket` échouent **sans message utile** : l'écran de connexion devra le dire (cadrage Angular).
- `https://` et `wss://` partout ; l'URL du hub en dev et en e2e change. Les e2e Playwright doivent ignorer l'erreur de certificat (`ignoreHTTPSErrors`) ou épingler le certificat de leur hub jetable.
- À l'appairage (US-FW-024), Angular lit l'empreinte par CA-9 et l'écrit dans `hubFingerprint` (US-FW-025 CA-4 à CA-6). Il ne l'**affiche pas** (choix d'Olivier du 2026-12-26, décision #289).

**Firmware** : US-FW-025 telle quelle. Deux points à lui reporter : (a) l'empreinte est publiée **en minuscules** (la comparer sans tenir compte de la casse reste prudent) ; (b) la route est `GET /api/v1/certificate/fingerprint`, **admin seulement** (c'est Angular qui la lit, jamais le buzzer).

**Tests et scripts du hub** : les tests qui démarrent le vrai hub (`src/index.test.ts`, `src/test-support/hub-process.ts`, `hub-on-free-port`, `ws-route.test.ts`) et les scripts de smoke passent en `https`/`wss` avec un certificat jetable dans leur dossier de travail (constat 5) ; ceux qui passent par `inject` ne changent pas.

---

## 📝 Constats reportés d'office

1. **HTTP en clair sur le port TLS** : la connexion est fermée par la couche TLS, sans redirection ; comportement de Node, figé par un test (CA-6). Aucun client du projet n'envoie de HTTP en clair après cette US.
2. **Première confiance** : le premier `POST /api/v1/token` d'Angular passe sans que l'emprunteur ait pu vérifier l'empreinte ; un faux hub présent à ce moment verrait le mot de passe admin. Acceptable sur le Wi-Fi d'une maison (cible « soirée entre proches », comme le constat 5 d'US-023). Rien ne la réduit dans l'application : Angular n'affiche pas l'empreinte (décision #289). Dette nommée.
3. **Pas de renouvellement** : 10 ans de validité, aucun renouvellement. Si `tls/` est supprimé ou le hub change de PC, toutes les empreintes sont fausses : il faut réappairer chaque buzzer (US-FW-025 CA-9). La **sauvegarde de `tls/`** est la seule parade : décrite dans la [notice de l'emprunteur](../INSTALLATION-WINDOWS.md) (décision #290). Choix du type de clé : **RSA 2048** (compat. ESP32) ; une courbe elliptique serait plus légère pour le Basic, mais la prise en charge de `selfsigned` et de mbedTLS n'a pas été vérifiée : à mesurer à la tranche 1 du firmware.
4. **Pas de variable `TLS_DIRECTORY`** : le dossier est fixe. En ajouter une est une décision de conception si les tests d'un hub jetable l'exigent ; ils lancent le hub dans un dossier de travail à eux.
5. **Tests du hub** : un seul certificat jetable par exécution de Vitest (`globalSetup`), généré par le code du hub ; les clients de test (`fetch`, `ws`) lui font confiance et vérifient le TLS. Aucune clé privée n'est versionnée.
6. **Sondé à la tranche 2** : les sorties de `selfsigned` (CA-5), `X509Certificate.raw` (CA-9), la fermeture d'une connexion HTTP en clair (CA-6) et le refus de TLS 1.0 et 1.1 (CA-7) sont confirmés, aucun CA ne change.
7. **`messages.json`** : son exemple d'URL de base (`http://192.168.1.10:3000`) est en `https` depuis la tranche 2 ; aucun message n'est ajouté ni modifié, mais le fichier change : les gardes CI d'Angular et du firmware sont rouges jusqu'à sa recopie.

---

## 🧩 Découpage proposé (une PR par session)

| Tranche | Dépôt | Contenu |
|---|---|---|
| 1 | firmware | `chore(build)` essai : client TLS à empreinte sur le Basic, flash et tas mesurés (US-FW-025) |
| 2 | **hub** | `feat(tls)` : CA-1 à CA-16, avec la montée des tests et des scripts en `https` ; peut se couper en deux (génération et écoute, puis route et console) si la PR dépasse la limite de revue |
| 3 | Angular | `feat` : confiance au certificat, `https`/`wss`, lecture et écriture de l'empreinte à l'appairage |
| 4 | firmware | `feat(startup)` : CA-1 à CA-9 d'US-FW-025 câblés |

Les tranches 2 et 3 se **déploient ensemble** : un hub en TLS casse un Angular encore en HTTP.

---

## Sources

US-FW-025 (firmware, PR #330), décisions #260 (firmware) et #286, [US-001](US-001-server-startup.md), [US-009](US-009-websocket-connection.md), [US-016](US-016-media-upload-questions.md), [US-017](US-017-jingles-management.md), [US-023](US-023-buzzer-discovery.md), [SECURITE-TRANSVERSALE](../shared/SECURITE-TRANSVERSALE.md).
