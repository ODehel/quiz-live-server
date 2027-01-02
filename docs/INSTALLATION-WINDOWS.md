# Buzz'O'Live sous Windows : réseau et sauvegarde

Cette notice s'adresse à la personne qui emprunte les buzzers et lance le hub sur son PC. Elle explique
pourquoi un buzzer ne trouve pas le hub, et quoi sauvegarder pour ne pas avoir à réappairer les buzzers.
Pour lancer le hub avec Docker : [INSTALLATION-DOCKER.md](INSTALLATION-DOCKER.md).

Dans les exemples, `192.168.1.42` est l'adresse du PC sur le Wi-Fi de la maison et `3000` le port du hub
(`PORT`). `47000` est le port de recherche du hub (`DISCOVERY_PORT`).

## 1. Avant de commencer

- Le PC et les buzzers sont sur **la même box**. Le PC peut y être relié par câble.
- Les buzzers ne savent utiliser que le Wi-Fi **2,4 GHz**. Une box qui n'émet qu'en 5 GHz ne convient pas.
- **Pas de réseau invité** : il isole souvent les appareils les uns des autres.
- Le PC ne doit pas se mettre **en veille** pendant la partie.

## 2. Pare-feu Windows

Le hub doit recevoir deux sortes de connexions :

| Port | Protocole | À quoi il sert |
|---|---|---|
| 47000 | UDP | les buzzers cherchent le hub |
| 3000 | TCP | les buzzers se connectent au hub (HTTPS) |

Ouvrir **PowerShell en tant qu'administrateur** pour les commandes de cette partie.

### 2.1 Classer le Wi-Fi de la maison en « privé »

Sur un réseau classé « Public », Windows bloque par défaut ce qui arrive des autres appareils.

```powershell
Get-NetConnectionProfile
```

Repérer la ligne du réseau de la maison. Si `NetworkCategory` vaut `Public`, reprendre son `InterfaceAlias` :

```powershell
Set-NetConnectionProfile -InterfaceAlias "Wi-Fi" -NetworkCategory Private
```

À faire seulement sur un réseau de confiance, comme celui de la maison.

### 2.2 Ouvrir les deux ports

```powershell
New-NetFirewallRule -Group "Buzz'O'Live" -DisplayName "Buzz'O'Live - recherche du hub" -Direction Inbound -Action Allow -Protocol UDP -LocalPort 47000 -Profile Private -RemoteAddress LocalSubnet
New-NetFirewallRule -Group "Buzz'O'Live" -DisplayName "Buzz'O'Live - hub" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3000 -Profile Private -RemoteAddress LocalSubnet
```

Les règles n'acceptent que les appareils du réseau local. Si `PORT` ou `DISCOVERY_PORT` ont été changés dans
`.env`, mettre ces valeurs à la place.

### 2.3 Retirer un ancien refus

Au premier lancement, Windows peut demander s'il faut autoriser Node.js. Répondre « Annuler » crée des règles
de **blocage**, qui l'emportent sur les règles ci-dessus
([documentation Microsoft](https://learn.microsoft.com/windows/security/operating-system-security/network-security/windows-firewall/rules)).

Les lister :

```powershell
$blocages = Get-NetFirewallRule -Direction Inbound -Action Block -Enabled True |
    Where-Object { ($_ | Get-NetFirewallApplicationFilter).Program -like '*\node.exe' }
$blocages | Format-Table DisplayName, Profile
```

Si la liste n'est pas vide, les désactiver :

```powershell
$blocages | Disable-NetFirewallRule
```

### 2.4 Après la soirée

Pour retirer les deux règles ajoutées :

```powershell
Remove-NetFirewallRule -Group "Buzz'O'Live"
```

## 3. Vérifier

1. Lancer le hub (`npm start`). Il affiche `Listening on https://192.168.1.42:3000`.
2. Sur un téléphone connecté au même Wi-Fi, ouvrir `https://192.168.1.42:3000/api/v1/health`.
   Accepter l'avertissement du navigateur : le certificat est fabriqué par le hub lui-même.
3. Une réponse qui contient `"status":"ok"` montre que le port 3000 est joignable. Elle ne dit rien du
   port 47000 : c'est le buzzer qui le montre, en quittant l'écran « Connexion… ».

## 4. Ça ne marche toujours pas

| Ce qu'on voit | Causes à vérifier |
|---|---|
| Le buzzer affiche « Appairage » | Il n'a pas rejoint le Wi-Fi (nom ou mot de passe faux, 5 GHz, box trop loin), ou il n'a jamais été appairé. Le réappairer depuis l'application : Buzzers > Ajouter |
| Le buzzer reste sur « Connexion… » et le téléphone n'obtient rien | Hub arrêté, PC en veille, réseau « Public », blocage de Node.js (2.3), réseau invité ou isolement des clients sur la box |
| Le buzzer reste sur « Connexion… » mais le téléphone obtient la réponse | Port UDP 47000 fermé (2.2), ou buzzer appairé avec un autre certificat (partie 5) : le réappairer |
| Le buzzer affiche « Connexion refusée » | Le hub est joignable mais refuse le compte du buzzer : vérifier le nom et le mot de passe saisis à l'appairage |
| Les buzzers jouent mais les jingles ou les médias n'arrivent pas | L'adresse affichée par `Listening on` n'est pas celle du Wi-Fi (voir ci-dessous) |
| Tout marchait, puis plus rien après un redémarrage du PC ou de la box | L'adresse du PC a pu changer : rallumer les buzzers |

**Mauvaise adresse annoncée.** Un PC peut avoir plusieurs cartes réseau (VPN, machine virtuelle, WSL), et le
hub prend la première. Trouver l'adresse du Wi-Fi avec `ipconfig`, puis l'écrire dans `.env` et relancer le hub :

```
SERVER_BASE_URL=https://192.168.1.42:3000
```

Si rien de tout cela n'aide : couper le VPN, et regarder si l'antivirus a son propre pare-feu.

## 5. Sauvegarder le certificat du hub

Au premier lancement, le hub crée le dossier `tls/` (deux fichiers, `hub-key.pem` et `hub-cert.pem`). Chaque
buzzer retient l'empreinte de ce certificat à l'appairage et ne parle qu'à un hub qui le présente.
**Si `tls/` est perdu, il faut réappairer tous les buzzers.**

Après le premier lancement, en copier les deux fichiers ailleurs, depuis le dossier du hub :

```powershell
Copy-Item -Recurse tls "$HOME\Documents\buzzolive-tls"
```

- Pour restaurer, ou pour changer de PC : remettre **les deux** fichiers dans `tls/` avant de lancer le hub.
- `hub-key.pem` est une clé secrète : ne pas l'envoyer par courriel ni la publier.
- Si un seul des deux fichiers est là, ou s'ils ne vont pas ensemble, le hub refuse de démarrer. Restaurer la
  sauvegarde ; à défaut, supprimer les deux fichiers et réappairer les buzzers.

## 6. Retrouver ce qui s'est passé pendant la soirée

À chaque démarrage, le hub écrit son journal dans un nouveau fichier du dossier `logs/`, à côté de `tls/` : par exemple
`logs/hub-2027-01-02T19-15-03Z.log`. Les lignes sont celles de la fenêtre du hub, une par événement, au format JSON.

- L'heure du nom et celles des lignes sont en **UTC** : en France, ajouter une heure l'hiver et deux l'été.
- Un fichier qui s'arrête sans ligne `HUB_CRASHED` veut dire : hub arrêté à la main, fenêtre fermée ou coupure de courant.
- Si le fichier ne peut pas être écrit (dossier interdit, disque plein), le hub continue et le dit une fois dans sa fenêtre
  (`LOGS_FILE_ERROR`) : la soirée n'est pas touchée.
- Au démarrage, le hub supprime les fichiers `hub-*.log` dont la dernière écriture a plus de **30 jours** et le dit
  (`LOGS_CLEANUP_DONE`, avec `deleted_count`). Un fichier à garder plus longtemps se copie ailleurs, ou se renomme hors du
  motif `hub-*.log` ; tout autre fichier du dossier est laissé en place.
