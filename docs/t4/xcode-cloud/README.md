# Build Xcode Cloud — T4 Mobile

Demande de Raoul du 25 novembre 2026 : livrer un build TestFlight sans compiler ni
signer sur le Mac. Préparé sur la branche `t4-mobile-xcode-cloud`.

**Le build 70 (0.1.0) est disponible dans T4 Interne depuis le 2 janvier 2027 à
12 h 08 (Paris).** Le run `1764dbee-0d84-4bb2-b310-5f663cc850ae` a construit la
branche `t4-mobile-usage-ordre-fixe` à
`c1a6575bbbfa3e36c11e3908ddaab0632562f53e` avec Xcode 27.2. Le tag
`t4-mobile-build-70` pointe sur cette source. Apple a confirmé
**VALID / INTERNAL_ONLY / IN_BETA_TESTING** et l’attribution à **T4 Interne**.

**Le build 69 (0.1.0) est disponible dans T4 Interne depuis le 2 janvier 2027 à
10 h 21 (Paris).** Le run `4f929c50-8760-4c42-8d79-6fb2f2d7b25c` a construit la
branche `t4-mobile-direction-groupe-complet` à
`3732c475ccc2bee6c480b20033da5299f9bd50ef` avec Xcode 27.2. Le tag
`t4-mobile-build-69` pointe sur cette source. Apple a confirmé
**VALID / INTERNAL_ONLY / IN_BETA_TESTING** et l’attribution à **T4 Interne**.

**Le build 68 (0.1.0) est disponible dans T4 Interne depuis le 1er janvier 2027 à
22 h 23 (Paris).** Le run `a47fc6e8-4d8c-440f-bca7-96b1e95655b0` a construit la
branche `t4-mobile-7124` à `9ba84ddcd162a0e0a0aff4f39e2fe6e05725d3a8` avec
Xcode 27.2. Le tag `t4-mobile-build-68` pointe sur cette source. Apple a confirmé
**VALID / INTERNAL_ONLY / IN_BETA_TESTING** et l’attribution à **T4 Interne**.

**Le build 67 (0.1.0) est disponible dans T4 Interne depuis le 1er janvier 2027 à
19 h 47 (Paris).** Le run `91546389-4b30-40da-bca3-4d51351f8164` a construit la
branche `t4-mobile-groupes-direction` à `c3410fc469798c8f2ae4aab5b59543d2a7b525ee` avec
Xcode 27.2. Le tag `t4-mobile-build-67` pointe sur cette source. Apple a confirmé
**VALID / INTERNAL_ONLY / IN_BETA_TESTING** et l’attribution à **T4 Interne**.

**Le build 66 (0.1.0) est disponible dans T4 Interne depuis le 30 décembre 2026 à
11 h 18 (Paris).** Le run `552c5bde-8d61-4037-9d58-bbd27f3ac9e9` a construit la
branche `t4-mobile-projets-en-icones` à `7bb94b896575366bff06651682841c023399e7a3` avec
Xcode 27.2. Le tag `t4-mobile-build-66` pointe sur cette source. Apple a confirmé
**VALID / INTERNAL_ONLY / IN_BETA_TESTING** et l’attribution à **T4 Interne**.

**Le build 65 (0.1.0) est disponible dans T4 Interne depuis le 30 décembre 2026 à
10 h 45 (Paris).** Le run `7eb48a68-3f5e-4e2c-ada1-fa78a63654ba` a construit la même
branche à `1cc4be16b6bd04c756e49e9a0de7e266c457f110` avec Xcode 27.2. Le tag
`t4-mobile-build-65` pointe sur cette source.

**Le build 64 (0.1.0) est disponible dans T4 Interne depuis le 28 décembre 2026 à
16 h 28 (Paris).** Le run `a2f3ba2f-46a0-4d51-b377-b09f5fece2ce` a construit la
branche `t4-mobile-fils-agent` à `e215a7341b7bb8b0cc594c66130e83ee0c3533a1` avec
Xcode 27.2. Le tag `t4-mobile-build-64` pointe sur cette source. Apple a confirmé
**VALID / INTERNAL_ONLY / IN_BETA_TESTING** et l’attribution à **T4 Interne**.

**Le build 63 (0.1.0) est disponible dans T4 Interne depuis le 28 décembre 2026 à
14 h 45 (Paris).** Le run `26982167-3462-4275-83e1-fba5eea44d60` a construit la
branche `t4-mobile-voix-locale-ios` à `bae9730c7850df6e9213815b0738ffee6df0d402`
avec Xcode 27.2. Le tag `t4-mobile-build-63` pointe sur cette source. Apple a
confirmé **VALID / INTERNAL_ONLY / IN_BETA_TESTING** et l’attribution à
**T4 Interne**. [Livraison](../../../build/xcode-cloud/build-63/deployment.json) ·
[Groupe TestFlight](../../../build/xcode-cloud/build-63/testflight-group.json).

**Le build 41 est disponible dans T4 Interne depuis le 10 décembre 2026.** Le workflow
`TestFlight interne`, relié à `barmatr/t3code`, a produit l’archive et l’export signé
avec Xcode 27.2, en lancement manuel et audience `INTERNAL_ONLY`. L’association
du build 41 à T4 Interne a été vérifiée par l’API après validation Apple.
Les deux variables Amphetamine sont enregistrées comme secrets
et leur présence dans l’IPA a été vérifiée sans les afficher.
Preuves locales dans `build/xcode-cloud/build-41/`. `testflight-group.json`
confirme le groupe et la disponibilité Apple ;
`verification-ipa.json` détaille la signature et le droit APNs.

Le build 41 vient de `t4-mobile-snoozed-shelf` (source `fdde328262`). Il sépare
les veilles actives des groupes de travail hors HOT, même avec un filtre d’âge,
et conserve le déplacement manuel des projets du build 40. Les 119 tests ciblés
passent ; la recette native de ce correctif reste non vérifiée faute de simulateur
accessible dans Device. Livraison demandée directement par Raoul le 10 décembre.
Le prochain numéro sera **42 au minimum**. Le build 34 avait validé la chaîne
sur le code précédent ; le 33 avait échoué sur une valeur de remplissage.
Le compte Apple et la signature locale ont été renouvelés.
La chaîne locale de [T4-TESTFLIGHT-REPRISE.md](../../../T4-TESTFLIGHT-REPRISE.md)
reste disponible en repli.

Le run 36 a demandé 19 min 44 s écoulées et 16 min 58 s cumulées sur ses actions.
À cette cadence, 25 heures représentent environ 88 builds : c’est un ordre de
grandeur fondé sur ce run, sans déduire les échecs ni les autres workflows.
Le décompte facturé reste celui d’App Store Connect.

## Ce qui tourne où

| Étape                                   | Où                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------- |
| Lancer le build, suivre, prouver        | Mac, `node scripts/t4/xcode-cloud.mjs`                                      |
| Cloner `barmatr/t3code`                 | Xcode Cloud                                                                 |
| Node, pnpm, prebuild Expo, CocoaPods    | Xcode Cloud, [post-clone.sh](../../../scripts/t4/xcode-cloud/post-clone.sh) |
| Archive, signature, envoi à TestFlight  | Xcode Cloud, certificats gérés par Apple                                    |
| Association à T4 Interne, notifications | Mac, `scripts/t4/app-store-connect.mjs` appelé par la commande              |

Xcode Cloud ne lit ses scripts que dans `ci_scripts`, à côté du workspace. Or
`expo prebuild` efface `apps/mobile/ios` à chaque passage. Le plugin
[withXcodeCloudScripts.cjs](../../../apps/mobile/plugins/withXcodeCloudScripts.cjs)
repose donc le lanceur `ios/ci_scripts/ci_post_clone.sh`, seul fichier d’`ios/`
suivi par Git. Le lanceur passe la main au script hors d’`ios/`.

Apple demande un projet « présent en permanence » dans le dépôt et prévient qu’un
projet généré « peut échouer »
([Setting up your project](https://developer.apple.com/documentation/xcode/setting-up-your-project-to-use-xcode-cloud)).
Le projet n’est pas commité : la chaîne locale le réécrit à chaque build (numéro,
signature manuelle), et d’autres dépôts Expo publics construisent ainsi.
Le build 34 a confirmé que le script post-clone est exécuté avant la recherche
du workspace : cette génération fonctionne sur le workflow actuel.

## Livrer

Le commit à livrer doit être poussé sur `fork` : Xcode Cloud ne construit que ce
qui est sur GitHub, et ce fork est public.

```bash
node scripts/t4/xcode-cloud.mjs check
node scripts/t4/xcode-cloud.mjs deliver --dry-run
node scripts/t4/xcode-cloud.mjs deliver --confirm-app-id 6832960692
```

- `check` ne lit que : produit, workflows, dépôt relié, versions de Xcode proposées.
- `deliver --dry-run` fait tous les contrôles et affiche la requête sans l’envoyer.
- `deliver` lance le workflow sur la branche courante, suit le run, attend le
  traitement Apple, associe le build à **T4 Interne** s’il ne l’est pas, puis écrit
  `build/xcode-cloud/build-N/` : `xcode-cloud-run.json` (durées, actions),
  `apple-final-status.json` et `deployment.json`.
- `watch RUN_ID --confirm-app-id 6832960692` reprend un run déjà lancé.
- Dans un worktree, `T4_ASC_ENV_FILE` désigne le `.env.app-store-connect.local` du
  dépôt principal.

L’API ne sait ni créer le produit, ni annuler un run, ni lire ou écrire les
variables d’environnement et les post-actions d’un workflow.

## Numéro de build

Xcode Cloud numérote lui-même et remplace `CFBundleVersion` à l’envoi. Son compteur
part de 1 : le premier run a utilisé 33 le 5 décembre. Avant une livraison,
vérifier **Next Build Number**, supérieur au dernier build livré, dans App Store Connect
(fiche T4 Mobile → Xcode Cloud → Settings → Build Number). Chaque
run consomme un numéro, même en échec.

Les deux chaînes partagent la même suite. Après un build local, relever **Next
Build Number** au-dessus de son numéro ; avant un build local, choisir un numéro
supérieur au dernier run Xcode Cloud. `deliver` refuse de lancer un run dont le
numéro ne dépasserait pas le dernier build TestFlight.

## Réglages du workflow

- Workspace `apps/mobile/ios/T4Mobile.xcworkspace`, schéma `T4Mobile`.
- **Xcode 27.2**, fixé à la main : « Latest Release » a déjà basculé des projets
  Expo sans prévenir, et l’iPhone Duo exige Xcode 27.1 ou plus.
- Démarrage manuel seulement : un build à chaque push viderait les 25 heures.
- Action Archive, préparation **TestFlight (Internal Testing Only)**.
- Post-action **TestFlight Internal Testing**, groupe **T4 Interne** : c’est elle
  qui envoie le build à TestFlight. L’API ne la montre pas ; `deliver` constate son
  effet en attendant le build Apple du run.
- Variables **secrètes** `T4_AMPHETAMINE_STATUS_ORIGIN` et
  `T4_AMPHETAMINE_ENVIRONMENT_ID`, reprises de `.env.local`. Le script refuse de
  construire sans elles et ne les affiche jamais.

## Signature

Xcode Cloud archive avec une signature ad hoc, puis signe à l’export avec des
certificats gérés par Apple : ni le certificat ni le profil du Mac ne servent.

Depuis l’activation de Push sur l’App ID EMAX, l’IPA signée pour TestFlight
porte `aps-environment = production`. Le profil Apple embarqué porte la même
valeur. Les prochains exports doivent être vérifiés après signature.
[Configuration des notifications système](../notifications-push/README.md).

Le build 34 a confirmé la signature normale sur Xcode Cloud, sans
`T4_XCODE_CLOUD_UNSIGNED_ARCHIVE`. L’erreur d’archive ad hoc rencontrée lors de la
simulation locale n’a pas été reproduite dans le service Apple. Ne pas activer
ce contournement dans le workflow validé : l’export local de ce mode perdait le
droit explicite `keychain-access-groups`.

## Conserver les artefacts et nettoyer le Mac

Après la preuve **VALID / T4 Interne**, conserver aussi l’archive et l’IPA. La
commande `deliver` conserve les preuves JSON, mais ne télécharge pas ces deux
artefacts. Les récupérer dans les artefacts du run Xcode Cloud : l’archive
`.xcarchive.zip` et l’export `app-store.zip`. L’API expose les actions via
`ciBuildRuns/<run>/actions`, leurs artefacts via `ciBuildActions/<archive>/artifacts`
et le lien temporaire de téléchargement via `ciArtifacts/<id>` ; ne pas journaliser
ce lien.

Vérifier le bundle `fr.emaxconseils.t4`, le numéro du build, l’équipe EMAX et
les droits signés dans l’export. Extraire l’archive avec `ditto -x -k` sous
`~/Library/Developer/Xcode/Archives/<date>/` et conserver l’IPA dans
`build/ios-local/build-N/export/T4Mobile.ipa`. Le nettoyage existant peut alors
identifier la paire à garder :

```bash
T4_IOS_DELIVERED_BUILD=N vp run t4:ios:clean
```

Quand le disque du Mac est juste, extraire l’archive sur le SSD dans un dossier
`<archives>/build-N/` et donner `T4_IOS_ARCHIVES_DIR=<archives>` à la même commande
(vu au build 67).

Il retire les anciennes archives T4 et IPA, les Pods et les produits de compilation,
mais conserve la dernière paire livrée. Relever l’espace libre avant et après.

## Mettre à jour après un changement de dépendances

[Package.resolved](../../../scripts/t4/xcode-cloud/Package.resolved) fige les
paquets Swift (Clerk, Nuke, PhoneNumberKit). Xcode Cloud résout sans résolution
automatique : sans ce fichier, ou s’il ne correspond plus aux pods, le build
s’arrête à la résolution. Après une montée de version des dépendances natives,
recopier celui qu’un build local a produit dans
`apps/mobile/ios/T4Mobile.xcworkspace/xcshareddata/swiftpm/`.

Le run 59 (passage à la Nightly 6720, 27 décembre) s’est arrêté ainsi : le fichier
datait de la 5706. Le run 60 a réussi avec le fichier recopié.
