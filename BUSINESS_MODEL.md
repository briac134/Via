# Modèle économique proposé — Sillage

## Positionnement

Sillage est un compagnon audio de trajet, pas une application de navigation. Sa valeur vient de récits fiables, locaux et agréables à écouter, avec une source visible pour chaque histoire. Le modèle doit rester abordable, éviter les interruptions publicitaires en voiture et financer la constitution d’un corpus réutilisable.

## Sources de revenus

### Offre gratuite

- Écoute illimitée des récits déjà présents dans le catalogue partagé.
- Lecture par les voix de synthèse déjà disponibles sur le téléphone.
- Quelques demandes mensuelles de récits absents du catalogue ; la première génération validée est ensuite mise en cache et réutilisable par tous.
- Progression personnelle conservée localement.

Une limite initiale de **5 nouvelles demandes par mois** est une hypothèse à tester, et non une décision définitive. Une même histoire déjà en cache ne consomme pas de demande.

### Sillage Plus

Hypothèses de prix de lancement à tester en France :

- **4,99 € par mois** ou **39,99 € par an**.
- Davantage de nouvelles demandes de récits.
- Collections et trajets enregistrés hors ligne.
- Formats longs, filtres avancés et voix premium si leurs licences et coûts le permettent.

Le catalogue déjà financé et validé doit rester accessible gratuitement ; l’abonnement porte surtout sur le confort, l’usage hors ligne et le volume de nouveautés, pas sur la sécurité routière ou l’accès aux sources.

### Partenariats professionnels

- Offices de tourisme, collectivités, sites patrimoniaux et réseaux autoroutiers financent des collections locales, clairement identifiées.
- Une offre B2B peut inclure curation, contrôle éditorial renforcé, statistiques agrégées et intégration de marque.
- Les récits sponsorisés restent signalés et ne déclenchent pas de publicité audio intrusive pendant un trajet.

Les contributions d’habitants peuvent renforcer le catalogue, mais ne sont pas une source de revenus en soi. La rémunération éventuelle ou la licence de leurs apports devra être transparente et consentie.

## Coûts et architecture de marge

1. **Génération et vérification éditoriale** : chaque nouveau récit est produit une fois, à partir de documents identifiés, puis versionné et mis en cache. Les faits et leurs sources doivent rester liés pour faciliter les corrections.
2. **Voix** : commencer avec la synthèse locale du téléphone évite un coût audio par minute. Les voix serveur ne seront proposées qu’après comparaison de leur qualité, coût, droits d’usage et possibilité de mise en cache.
3. **Stockage et diffusion** : garder un texte léger et ses références en priorité ; stocker l’audio uniquement si sa qualité, ses droits et son coût justifient le cache.
4. **Cartographie et images** : sélectionner un fournisseur avec licence et conditions d’usage adaptées aux applications mobiles. Chaque image doit conserver sa source, son auteur et sa licence ; ne pas dépendre du service public de tuiles OpenStreetMap comme hébergement gratuit de production.
5. **Modération** : prévoir une revue des sources et des corrections avant publication, ainsi qu’un traitement des signalements et des retraits de contenu.

La clé de cache doit identifier au minimum le lieu ou point d’intérêt, la langue, le thème, le format et la version éditoriale. Éviter de créer une variante distincte pour chaque coordonnée GPS : cela nuirait à la qualité, à la mutualisation et à la confidentialité.

## Confidentialité et confiance

- Aucune clé d’API de génération dans l’application mobile ; les secrets restent côté serveur.
- L’authentification ChatGPT/OAuth n’est pas un mécanisme d’accès à l’API de génération et ne doit pas être présentée comme tel.
- Ne pas enregistrer d’audio utilisateur ni d’historique nominatif des trajets.
- Résoudre la proximité avec la précision minimale nécessaire, et n’envoyer une position qu’après consentement et information.
- Afficher les sources dans l’application ; conserver licences et provenance des textes et images.
- Les contributions locales sont facultatives, attribuées selon le choix du contributeur, contrôlées avant publication et révocables.

## Validation avant lancement

Tester d’abord en France, avec un corpus limité et vérifié. Mesurer :

- part des écoutes servies depuis le cache ;
- coût moyen d’un récit inédit accepté et coût de diffusion ;
- taux de passage du gratuit à Plus et préférence mensuel/annuel ;
- écoute terminée, retours par lieu et rétention après un trajet ;
- erreurs factuelles, signalements et délai de correction ;
- intérêt des collectivités et coût d’acquisition B2B.

Ne pas figer les tarifs ni acheter des voix, images ou tuiles cartographiques à grande échelle avant ces mesures. CarPlay et Android Auto sont des prérequis d’usage pour une version de conduite, mais leur implémentation et leur approbation doivent être planifiées séparément.
