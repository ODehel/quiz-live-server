# US-025 — Servir l'application Angular depuis le hub

> **Statut : livré** par `feat(application): serve the Angular build from the hub` (décision #327). CA-1 à CA-7 sont dans le code et prouvés, CA-2, CA-4 et CA-7 sur le processus réel du hub (`src/hub-application.test.ts`).
>
> **Sources** : chantier « livraison continue » (2027-01-02), étape 3 : une seule image à lancer, hub et application compris. Première PR sur trois (section « Suites »).

## 📋 Contexte projet

Voir [VISION.md](../shared/VISION.md). Jusqu'ici, l'application Angular ne se lance que par `ng serve`, avec Node, un clone et un proxy vers le hub. Elle ne contient plus de mot de passe depuis son écran de connexion (US-ANG-014) : son build peut être servi à tous.

---

## 🎯 User Story

> **En tant que** maître du jeu,
> **quand** j'ouvre l'adresse du hub dans mon navigateur,
> **alors** l'application s'affiche, **sans rien lancer d'autre** que le hub.

---

## ✅ Critères d'acceptance

| # | Critère | Résultat attendu |
|---|---|---|
| CA-1 | `APPLICATION_DIRECTORY` est absente ou vide | Le hub ne sert pas l'application et se comporte comme avant cette US : `GET /` répond `404 NOT_FOUND` |
| CA-2 | `APPLICATION_DIRECTORY` nomme le dossier d'un build Angular (celui qui contient `index.html`) | Le hub lit tous ses fichiers, sous-dossiers compris, **une fois, au démarrage**. Un build remplacé est pris en compte au démarrage suivant |
| CA-3 | `GET` sur un fichier du build (`/main-ABC.js`) | `200`, **sans jeton** (le navigateur le demande avant la connexion), avec son contenu, `Cache-Control: no-cache` et le type de son extension : `.html`, `.js`, `.css`, `.ico`, sinon `application/octet-stream` |
| CA-4 | `GET` sur une adresse de l'application : `/`, `/login`, `/pilot/play`… ouverte ou rechargée dans le navigateur | `200` et `index.html`, sans jeton ; l'application affiche alors la page demandée. Est une adresse de l'application toute URL inconnue du hub, hors CA-5 |
| CA-5 | Une URL inconnue sous `/api`, `/uploads` ou `/ws`, un nom avec une extension (`/main-OLD.js`), ou une autre méthode que `GET` | `404 NOT_FOUND` comme avant : une erreur d'un client de l'API ne devient jamais une page en `200` |
| CA-6 | Limite de requêtes ([SECURITE-TRANSVERSALE](../shared/SECURITE-TRANSVERSALE.md)) | Les fichiers (CA-3) sont **hors** du compteur commun. Une adresse de l'application (CA-4) y compte, comme toute URL inconnue |
| CA-7 | `APPLICATION_DIRECTORY` nomme un dossier absent ou sans `index.html` | `npm start` refuse de démarrer : code de sortie `1`, la sortie d'erreur nomme la variable et la règle, rien n'écoute, rien n'est écrit. Ex, non normatif : `Server starting failed: APPLICATION_DIRECTORY must be the directory of an Angular build, the one that holds index.html.` |

**Ordre des contrôles.** `APPLICATION_DIRECTORY` est contrôlée après `DISCOVERY_PORT` ([US-023](US-023-buzzer-discovery.md)) et avant le certificat ([US-024](US-024-https-serving.md), CA-16) : une seule erreur est rapportée, et un refus ne laisse ni certificat ni base.

### Constats

1. **Avertissement du navigateur** : le certificat est auto-signé ([US-024](US-024-https-serving.md)). Il faut l'accepter dans chaque navigateur, ou installer le certificat sur le PC (à trancher avec la notice, suite 3). Chrome retient l'acceptation une semaine, par hôte.
2. **Le Bluetooth reste permis.** Sondé le 2027-01-02 dans Chromium 159 sous Linux avec un certificat identique : avertissement accepté, `isSecureContext` est vrai et `navigator.bluetooth` présent, sur `localhost` comme sur l'adresse IP ; `wss` passe aussi. Non essayé avec un vrai adaptateur, ni sous Windows.
3. **Le build actuel s'affiche mais ne joue pas** : son adresse de WebSocket est factice (`set-by-ci.invalid`). C'est l'objet de la suite 2.
4. **Polices** : l'application les demande à Google. Sans Internet, le navigateur prend une police de repli.

---

## Suites

| # | Dépôt | PR |
|---|---|---|
| 1 | hub | Celle-ci |
| 2 | Angular | Adresses du WebSocket et du hub déduites de la page ouverte ; fichiers du build publiés sur GHCR à chaque release |
| 3 | hub | L'image embarque le build Angular à une version figée, que Dependabot fait monter ; jeton de 12 h dans `compose.yaml` ; notice |
