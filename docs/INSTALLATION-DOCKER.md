# Buzz'O'Live avec Docker

Lancer le hub sans installer Node ni cloner le dépôt. Il faut Docker Desktop (Windows) ou Docker avec Compose (Raspberry Pi).
Le réseau et le pare-feu se règlent comme dans [INSTALLATION-WINDOWS.md](INSTALLATION-WINDOWS.md), parties 1 et 2.

Les commandes se lancent dans PowerShell, depuis un dossier à soi, par exemple `buzzolive`, qui contient deux fichiers :

- `compose.yaml`, copié de la racine de ce dépôt ;
- `.env`, copié de `.env.example` et rempli, **avec en plus** l'adresse du PC sur le Wi-Fi (`ipconfig`) :

```
SERVER_BASE_URL=https://192.168.1.42:3000
```

`PORT`, `DISCOVERY_PORT` et `SQLITE_DB_PATH` sont fixés par `compose.yaml` : leurs valeurs du `.env` sont ignorées.

## 1. Premier lancement

Une seule des deux parties, selon que l'on part de zéro ou d'un hub qui a déjà servi.

### 1.1 Hub neuf

```powershell
docker compose run --rm hub /app/src/seed.ts
docker compose up -d
```

La première commande crée les comptes, avec les mots de passe du `.env`.

### 1.2 Reprendre un hub existant

Pour garder les questions, les parties et les buzzers appairés. Arrêter d'abord l'ancien hub, et garder son `JWT_SECRET`
dans le nouveau `.env`. `$hub` est le dossier de l'ancien hub :

```powershell
$hub = "C:\chemin\vers\quiz-live-server"
docker compose create
docker compose cp "$hub\quiz.db" hub:/data/
docker compose cp "$hub\tls" hub:/data/
docker compose cp "$hub\uploads" hub:/data/
docker compose run --rm --user root --entrypoint chown hub -R node:node /data/quiz.db /data/tls /data/uploads
docker compose up -d
```

## 2. Vérifier

Ouvrir `https://192.168.1.42:3000/api/v1/health` : la réponse contient `"status":"ok"` et la version.
La ligne `Listening on` de `docker compose logs` montre l'adresse du conteneur : ce n'est pas celle à utiliser.

## 3. Tous les jours

| Pour | Commande |
|---|---|
| Arrêter le hub | `docker compose stop` |
| Le relancer | `docker compose up -d` |
| Lire son journal en direct | `docker compose logs -f` |
| Copier les journaux des soirées passées (un fichier par démarrage, supprimé après 30 jours sans écriture) | `docker compose cp hub:/data/logs .` |
| Passer à la dernière version | `docker compose pull`, puis `docker compose up -d` |
| Revenir à une version | ajouter `HUB_VERSION=0.2.0` au `.env`, puis `docker compose up -d` |

L'adresse du PC a changé : corriger `SERVER_BASE_URL`, puis `docker compose up -d`.

## 4. Sauvegarder

La base, les médias, le certificat et les journaux sont dans un volume Docker, pas dans le dossier. Hub arrêté :

```powershell
docker compose cp hub:/data "$HOME\Documents\buzzolive-data"
```

La copie contient la clé secrète du hub et, selon le système, le `.env` : ne pas la publier. **`docker compose down --volumes`
efface tout**, et il faudrait réappairer tous les buzzers ; `docker compose down`, sans `--volumes`, n'efface rien.
