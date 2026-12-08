# Notifications système T4 Mobile

Dans **Réglages → Notifications système**, T4 affiche l’autorisation iOS. Le bouton
**Autoriser les notifications** déclenche la demande. Si iOS l’a déjà refusée, le
bouton ouvre les réglages de l’app. Une fois l’autorisation accordée, T4 demande
à iOS le jeton APNs natif et affiche **Copier le jeton**. T4 renouvelle son
enregistrement auprès d’iOS au lancement si l’autorisation est déjà accordée.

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

- `credentials.json`, par exemple `{"keyId":"ABCDEFGHIJ","teamId":"GY9P9U75F3"}`
  avec l’identifiant réel de la clé.
- `AuthKey_<keyId>.p8`, téléchargé chez Apple.
- Un fichier d’essai, par exemple `duo-token.txt`, contenant uniquement le
  jeton copié dans T4 sur l’iPhone Duo.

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

## Raccordement du service

Le prochain lot créera l’émetteur T4, écoutera les serveurs T3 officiels et
enregistrera le jeton via Tailscale. Dans l’app, `publishDeviceToken` dans
[`deviceToken.ts`](../../../apps/mobile/src/features/system-push/deviceToken.ts)
est le point commun au premier jeton et à ses renouvellements. Le service pourra
s’abonner à cet état en tenant compte du retrait de l’autorisation. Le jeton
reste actuellement dans la mémoire de l’app et sa copie est manuelle.
