# T4 Mobile — journal des versions

## 8 décembre 2026 — 0.1.0 (37)

- Ajout de **Réglages → Notifications système** pour consulter l’autorisation
  iOS, la demander et copier le jeton APNs natif. Un appui sur une notification
  ouvre le fil connu. Au premier plan, les bandeaux T4 signalent les événements.
  L’émetteur des événements T3 reste à réaliser.
- Dans les listes récentes et HOT regroupées par projet, toucher un en-tête
  replie ou déplie ses fils. Les groupes sont ouverts au démarrage et le repli
  est conservé pendant la session.
- Build **37** livré par Xcode Cloud et confirmé **VALID / IN_BETA_TESTING** dans
  **T4 Interne**. L’IPA signée porte le droit APNs de production. La recette
  sur le Duo et l’envoi APNs réel restent à faire.
  [Preuves de livraison](T4-TESTFLIGHT-REPRISE.md#dernière-livraison--010-37-notifications-système-et-groupes-repliables).

## 5 décembre 2026 — 0.1.0 (36)

Mise à jour de T4 Mobile vers la Nightly T3 5706, en conservant les usages
personnels de Raoul, et livraison par Xcode Cloud pour éviter de compiler et
signer les builds de production sur le Mac.

- Conservation des filtres récents et de leur marge de six heures, de HOT,
  de Direction agentique, des bandeaux d’alerte, du statut Amphetamine et du composeur T4.
- Reprise des lignes de liste personnalisables et du choix des polices amont,
  avec les valeurs par défaut T4. Correction de l’affichage de la machine avec
  un seul environnement, des zones de sélection de 44 points et de l’aperçu des réglages.
- Xcode Cloud devient la voie normale de livraison vers **T4 Interne**.
  La signature locale renouvelée reste disponible en secours.
- Build **36** confirmé **VALID / IN_BETA_TESTING** dans **T4 Interne**.
  Les 461 tests du contrôle final et la recette native sur simulateur iPhone Duo
  ont réussi. Les performances sur le téléphone physique restent à mesurer.
- Nettoyage des anciens produits de compilation et des copies de travail,
  en conservant l’archive et l’IPA du build livré.

Sources, preuves de livraison et limites de la recette :
[T4-TESTFLIGHT-REPRISE.md](T4-TESTFLIGHT-REPRISE.md).
