# Notifications système T4 Mobile

Dans **Réglages → Notifications système**, activer l’autorisation iOS puis vérifier
**Enregistrement de l’appareil**. T4 affiche le nom du serveur, la confirmation
d’enregistrement auprès du Mac, l’état de la copie vers le serveur distant et la
dernière erreur. Les quatre interrupteurs règlent les validations, questions,
tours terminés et tours en échec pour cet iPhone. Ils sont activés par défaut.

T4 transmet le jeton APNs et les préférences en HTTPS quand l’iPhone accède au
Mac via Tailscale. L’app synchronise à l’ouverture, au retour au premier plan et
après un changement, et réessaie si le Mac ou la copie distante est indisponible.
Retirer l’autorisation iOS désinscrit l’appareil au prochain accès au Mac.
Le jeton est conservé dans le registre privé de l’émetteur.

Les notifications système sont réservées au bundle iOS de production EMAX
`fr.emaxconseils.t4`. Cette variante utilise APNs avec `aps-environment` à
`production`, et les connexions aux serveurs T3 restent directes. T3 Connect,
Clerk, Apple Sign-In, App Groups, domaines associés, Live Activities et widgets
restent désactivés. L’app ne demande pas le mode d’exécution en arrière-plan
`remote-notification`, dont les alertes visibles n’ont pas besoin.

Au premier plan, T4 désactive le son, la bannière et l’ajout au centre des
notifications pour les push distants. Les [bandeaux T4](../alertes-dans-l-app/README.md)
s’affichent à partir des événements des serveurs appairés. Quand on touche une
notification valide, T4 ouvre le fil si sa liste de fils le connaît. Au démarrage,
l’app laisse jusqu’à deux secondes à cette liste pour se charger. Un fil inconnu,
un environnement absent ou une charge invalide laisse l’app s’ouvrir normalement.

## Contrat APNs

Envoyer un `POST /3/device/<jeton>` à `https://api.push.apple.com` en HTTP/2,
avec `apns-topic: fr.emaxconseils.t4` et `apns-push-type: alert`.

```json
{
  "aps": {
    "alert": { "title": "Tour terminé", "body": "Mon fil T3" },
    "sound": "default",
    "thread-id": "mon-mac/fil-123"
  },
  "t4": {
    "v": 1,
    "environmentId": "mon-mac",
    "threadId": "fil-123",
    "kind": "completed"
  }
}
```

- `aps.alert.title` indique le type d’événement et `aps.alert.body` contient
  uniquement le titre du fil. Aucun extrait de message, de réponse ou de
  commande ne doit être transmis. iOS applique les préférences d’aperçu,
  de son et de concentration de l’utilisateur.
- `aps.thread-id` regroupe les notifications du même fil sur un même serveur.
  L’outil encode chaque identifiant avec `encodeURIComponent` et les relie par
  une barre oblique.
- `t4` se place à la racine du JSON. Les identifiants sont ceux du fil et de
  son environnement T3, sans espace initial ou final. Les quatre valeurs de
  `kind` sont `approval`, `question`, `completed` et `failed`. T4 lit
  `t4` dans le `trigger.payload` d’Expo, où iOS expose le contenu APNs original.

[Format des requêtes APNs chez Apple](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns)

## Envoi de recette

Apple permet d’activer Push sur un App ID par App Store Connect API.
La création de la clé APNs .p8 suit la procédure Apple Developer
**Certificates, Identifiers & Profiles → Keys**. La référence publique App Store
Connect et sa spécification OpenAPI 4.6.1 n’exposent pas d’opération de création
de cette clé. Pour T4, la clé doit
autoriser APNs **Production** pour `fr.emaxconseils.t4` dans l’équipe EMAX.
[Activation](https://developer.apple.com/documentation/appstoreconnectapi/post-v1-bundleidcapabilities) ·
[Référence API](https://developer.apple.com/documentation/appstoreconnectapi) ·
[Création d’une clé de service](https://developer.apple.com/help/account/keys/create-a-private-key)

Depuis le Mac, garder ces fichiers dans `~/.config/t4mobile/apns/`, hors dépôt,
avec des permissions `600` :

- `credentials.json`, avec les champs `keyId` et `teamId` renseignés avec
  les identifiants de la clé et de l’équipe EMAX.
- `AuthKey_<keyId>.p8`, téléchargé chez Apple.
- Un fichier d’essai, par exemple `duo-token.txt`, contenant uniquement le
  jeton obtenu lors de la recette du build 37 sur le Duo.

```bash
node scripts/t4/notifications/send.mjs \
  --token-file ~/.config/t4mobile/apns/duo-token.txt \
  --environment-id mon-mac --thread-id fil-123 \
  --thread-title "Mon fil T3" --kind completed
```

Le script signe un JWT ES256 et renvoie le statut HTTP, l’identifiant APNs et,
en cas de rejet, le motif Apple. Un HTTP 200 signifie qu’APNs a accepté la
requête. La recette iPhone vérifie séparément l’affichage sur l’écran verrouillé,
l’ouverture du fil, puis l’absence de bannière système au premier plan. La
notification de recette utilise une expiration immédiate pour éviter un envoi
retardé. Les tests hors réseau se lancent avec
`node --test scripts/t4/notifications/send.test.mjs`.

## Émetteur T4

Chaque instance suit la boucle locale de son T3 officiel. Le Mac reçoit les
inscriptions HTTPS et réplique les entrées par SSH vers le compte `agent` du
VPS. Le VPS n’ouvre aucun port supplémentaire et continue d’émettre avec le
dernier registre reçu quand le Mac est éteint. Un changement de jeton ou de
préférence attend la prochaine copie si la liaison SSH est indisponible.

L’installateur crée une session T3 révocable portant uniquement
`orchestration:read`. À chaque connexion, l’émetteur échange ce jeton contre
un ticket WebSocket de courte durée sur `/api/auth/websocket-ticket/rpc`, vérifie
l’identité de l’environnement puis s’abonne à `orchestration.subscribeShell`.
Renouveler la session avant son échéance et révoquer l’ancienne après vérification.
Le service n’a besoin d’aucun accès aux fichiers ni à la base de T3.

Sur le Mac, l’inscription exige l’identité `Tailscale-User-Login` fournie par
Serve pour le compte autorisé. Serve retire les en-têtes d’identité présentés
par le client. Le serveur HTTP écoute sur `127.0.0.1:18774` et fait confiance
aux processus locaux comme à Serve. Une route publiée par Funnel ou un autre
utilisateur du tailnet n’a pas accès. L’URL embarquée dans l’app ne confère
aucun droit. [En-têtes d’identité de Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve#identity-headers)

L’émetteur réutilise la projection du relais T3 pour les validations, les
questions et les fins de tour. Une fin manuellement interrompue, classée,
snoozée ou déjà visitée n’est pas notifiée.
Un fil dont le titre commence par le mot « Factory » ne l’est pas non plus, dans tous les projets, sauf celui du directeur produit : `shell.ts` garde une copie de la règle de l’app (`agents-home-sections.ts`). Le premier instantané est silencieux.
À la reconnexion, l’émetteur compare le dernier état connu à l’instantané
synchronisé. Il reprend uniquement les événements encore pertinents. Une
fin de tour réussie attend cinq secondes, comme dans T3. Les fins de plus de
deux minutes restent silencieuses. L’émetteur mémorise l’identifiant du run
ou de la demande et enregistre ses tentatives avant envoi. Si APNs coupe la
connexion après une acceptation possible, il s’abstient de renvoyer. Les push
ont une expiration immédiate et leur présentation dépend d’iOS.

Un rejet APNs `410 Unregistered` retire le jeton du registre et conserve
une empreinte, ce qui empêche la réplication de le réintroduire. Le Mac
récupère aussi les rejets du VPS. Inscrire à nouveau l’appareil quand iOS lui
a donné un nouveau jeton.

## Installer et vérifier sur le Mac

Depuis la racine du dépôt, avec Node 26 et Vite+ installés et T3 Nightly
démarré. Les fichiers d’état restent dans `~/.config/t4mobile/apns/`
avec le répertoire en `700` et les fichiers en `600`.

```bash
umask 077
cfg="$HOME/.config/t4mobile/apns"
install -d -m 700 "$cfg"
app="/Applications/T3 Code (Nightly).app"
session="$(mktemp "$cfg/.t3-session.XXXXXX")"
ELECTRON_RUN_AS_NODE=1 "$app/Contents/MacOS/T3 Code (Nightly)"   "$app/Contents/Resources/app.asar/apps/server/dist/bin.mjs" auth session issue   --base-dir "$HOME/.t3" --scope orchestration:read --ttl 180d   --label "T4 Mobile Push" --json > "$session"
jq -e '.scopes == ["orchestration:read"] and (.token | type == "string")' "$session" >/dev/null
mv "$session" "$cfg/t3-session.json"

env_id="$(curl -fsS http://127.0.0.1:3773/.well-known/t3/environment | jq -er .environmentId)"
login="$(tailscale status --json | jq -er '(.Self.UserID|tostring) as $id | .User[$id].LoginName')"
jq -n --arg id "$env_id" --arg login "$login"   '{role:"mac",environmentId:$id,tailnetLogin:$login}' > "$cfg/emitter.json"
bash scripts/t4/notifications/install-mac.sh
```

Utiliser le CLI de la version de T3 servie. Le CLI embarqué par Nightly convient
sur ce Mac. Lors d’un renouvellement, conserver l’identifiant de session
précédent (champ `sessionId`) hors dépôt pour pouvoir la révoquer. Ne jamais
afficher ni transmettre le JSON de session, même en cas d’erreur.

La route de l’émetteur utilise le même domaine et le même port HTTPS que
le [statut Amphetamine](../../../scripts/t4/amphetamine/README.md). Ajouter
seulement le sous-chemin `/t4-push`. Xcode Cloud reprend l’origine déjà
configurée dans son workflow. Un build local peut la surcharger avec
`T4_PUSH_ORIGIN` dans le `.env.local` ignoré.

```bash
tailscale serve --bg --https=18443 --set-path=/t4-push http://127.0.0.1:18774
tailscale serve status
launchctl print "gui/$(id -u)/fr.emaxconseils.t4.push"
tail -n 40 "$HOME/Library/Logs/T4Push/service.log"
```

Depuis un appareil Tailscale du compte autorisé, `GET /t4-push/v1/health`
sur cette origine doit renvoyer `t3: live`. `apns: ready` indique que la clé
permet de signer une requête. Seul un HTTP 200 après envoi prouve
l’acceptation par Apple. Pour la présentation iOS, lancer un tour dans un fil
de test, verrouiller l’iPhone avant la fin et observer la notification.
Recommencer avec T4 au premier plan pour contrôler l’absence de bannière
système. Les journaux n’enregistrent que des états et types d’événement.

Pour arrêter, garder la configuration et décharger le LaunchAgent. Pour
désinstaller, retirer le sous-chemin et ses fichiers de service, puis révoquer
la session T3 dédiée.

```bash
launchctl bootout "gui/$(id -u)/fr.emaxconseils.t4.push"
tailscale serve --https=18443 --set-path=/t4-push off
rm "$HOME/Library/LaunchAgents/fr.emaxconseils.t4.push.plist"
rm "$HOME/Library/Application Support/T4Push/service.mjs"
```

Révoquer la session avec `t3 auth session revoke --base-dir "$HOME/.t3" SESSION_ID`
en utilisant le même CLI. Supprimer ensuite les fichiers créés pour le service
(`emitter.json`, `t3-session.json`, `devices.json`, `invalid-tokens.json`,
`deliveries.json`) et son journal si nécessaire. Les fichiers de la clé APNs
servent aussi à l’envoi de recette et se gèrent séparément.

## Installer et vérifier sur le VPS

Dans l’espace de Raoul, sous `agent`. Utiliser le [skill
serveur-t3-remote](/Users/jrbmt/.agents/skills/serveur-t3-remote/SKILL.md) pour
l’IP dédiée, l’accès SSH et le journal d’intervention. Le service utilisateur
requiert une session systemd qui reste active après déconnexion, comme T3.

1. Relever l’environnement via `/.well-known/t3/environment` sur la boucle
   locale. Créer `~/.config/t4mobile/apns/emitter.json` avec
   `{"role":"remote","environmentId":"ID_DU_VPS"}`. Créer dans le même dossier la
   session `t3-session.json` avec le CLI officiel utilisé par le VPS.
   Copier uniquement `credentials.json` et la clé APNs `.p8` associée depuis le
   Mac par SSH/SCP. Ne pas copier la session du Mac ni la clé App Store Connect.
2. Copier `build/t4-push/service.mjs` dans `~/.local/share/t4-push/service.mjs`.
   Créer `~/.local/share/t4-push/node` comme lien vers Node avec `WebSocket`
   global. Node 22.23.3 (`/usr/bin/node`) a été vérifié sur ce VPS. Installer `scripts/t4/notifications/t4-push.service` dans
   `~/.config/systemd/user/`, puis exécuter `systemctl --user daemon-reload` et
   `systemctl --user enable --now t4-push.service`.
3. Sur le Mac, ajouter au JSON `emitter.json` la propriété
   `"replica":{"host":"agent@ADRESSE_SSH","environmentId":"ID_DU_VPS"}`.
   L’accès SSH du Mac doit déjà fonctionner sans interaction et la clé d’hôte
   doit être connue. Relancer le LaunchAgent avec
   `launchctl kickstart -k "gui/$(id -u)/fr.emaxconseils.t4.push"`.
   La route santé passe à `replica: registered` après la copie. Si le VPN du
   Mac n’est pas sur l’IP dédiée, le Mac garde le changement localement et
   réessaie. Le VPS conserve le dernier registre accepté.
4. Vérifier `systemctl --user is-active t4-push.service` et
   `journalctl --user -u t4-push.service -n 40`. Le marqueur
   « Flux du serveur T3 synchronisé » confirme l’abonnement. Faire la même
   recette sur l’iPhone verrouillé avec un fil du VPS.

Pour arrêter, exécuter `systemctl --user stop t4-push.service` sous `agent`.
Pour désinstaller, retirer d’abord la configuration `replica` du Mac et
redémarrer son émetteur. Sur le VPS, exécuter
`systemctl --user disable --now t4-push.service`, retirer l’unité, le bundle et
le lien Node, recharger systemd, révoquer la session T3 dédiée puis retirer du
dossier APNs le registre et les identifiants de cette instance. La clé retirée du
VPS reste utilisable par le Mac.

## Tests hors réseau

```bash
node --test scripts/t4/notifications/*.test.mjs
vp test run --config scripts/t4/notifications/vite.config.ts scripts/t4/notifications/shell.test.ts
(cd apps/mobile && vp test run --project unit src/features/system-push/systemPush.test.ts)
```
