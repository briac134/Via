# Sillage (Via)

Prototype mobile Expo / React Native d’un guide audio géolocalisé, pensé pour une
écoute mains libres.

## Lancer l’application

```sh
npm install
npm run ios
# ou npm run android / npm run web
```

Pour générer un APK Android localement (sans téléverser le code vers EAS) :

```sh
npm run build:apk
```

Le build local nécessite le JDK et l’Android SDK. Si Gradle ne trouve pas le SDK, définir `ANDROID_HOME` et `ANDROID_SDK_ROOT` vers son dossier ; sur la machine de développement actuelle, il se trouve dans `/opt/homebrew/share/android-commandlinetools`. Le profil de prévisualisation autorise HTTP pour joindre le serveur local sur le Wi-Fi ; cette configuration n’est pas adaptée à une publication. L’APK est signé avec le keystore de débogage généré par Expo et n’est pas destiné au Play Store.

## Tester sur un téléphone Android

1. Connecter le téléphone et l’ordinateur au même réseau Wi-Fi.
2. Démarrer l’API sur l’ordinateur :

   ```sh
   npm run server
   ```

3. Installer l’APK de test sur le téléphone. Dans Réglages, vérifier l’adresse du serveur, puis toucher **Tester la connexion**.
4. Activer **Recherche de récits**, revenir à Écouter et toucher **Trouver un récit ici**. La permission de localisation est demandée au premier usage.

L’adresse par défaut correspond au réseau utilisé pendant le prototype ; si elle change, la modifier dans Réglages (format `http://adresse-lan:8787`). Garder l’ordinateur allumé et l’application ouverte. Tester à l’arrêt ou comme passager : CarPlay, Android Auto et le suivi en arrière-plan ne sont pas intégrés.

Pour activer les brouillons IA, copier `backend/.env.example` vers `backend/.env.local`, puis y configurer `OPENAI_API_KEY`, `OPENAI_MODEL` et `SILLAGE_API_TOKEN`. La clé reste sur l’ordinateur. Saisir le même jeton dans les réglages de l’application. Sans clé, l’API renvoie un extrait Wikipédia clairement identifié. Les récits générés par IA sont des brouillons expérimentaux, pas des contenus vérifiés sans hallucination.

## Fonctionnalités du prototype

- Interface compacte avec les onglets Écouter, Explorer et Réglages.
- Choix local du thème et du format de récit.
- Sélection parmi les voix françaises exposées par la synthèse vocale du téléphone. Les voix améliorées dépendent des packs installés sur l’appareil.
- Lecture d’un extrait de démonstration sourcé par l’UNESCO.
- Récupération manuelle d’un contenu proche via le backend. Le premier mode s’appuie sur des introductions Wikipédia ; la génération OpenAI est facultative et s’exécute uniquement sur le serveur.
- Cache SQLite partagé indexé par cellule de localisation arrondie, langue, thème, durée et mode de génération.
- Suivi optionnel d’un seul repère de démonstration, près de la station Canal du Midi à Toulouse. Après consentement à la localisation et tant que l’application est ouverte, un passage dans un rayon de 300 m est compté une fois, avec un délai de 30 minutes entre deux passages. L’auto-lecture est un réglage distinct.
- Préférences et progression conservées localement. La recherche de récits est désactivée par défaut ; après consentement, seules des coordonnées arrondies sont envoyées au serveur au moment d’une demande, pas de suivi de trajet.

La carte est un schéma d’interface, pas une carte routière. Le suivi de proximité fonctionne uniquement au premier plan. L’extrait de démonstration reste disponible hors de la zone de démonstration et n’est pas un récit calculé depuis la position.

## État du prototype

- L’illustration de lieu est dessinée localement pour cette maquette ; les prochaines images devront provenir de sources licenciées et afficher leur attribution.
- Le repère de démonstration est issu d’une recherche OpenStreetMap ; la maquette ne charge pas de tuiles cartographiques.
- CarPlay et Android Auto ne sont pas intégrés. Une intégration voiture devra passer par leurs interfaces natives et validations de plateforme avant tout usage en conduite.
- L’application ne contient pas de clé de fournisseur IA. Un compte ChatGPT ou son OAuth ne fournit pas l’accès à l’API de génération ; voir [backend/README.md](./backend/README.md) pour le service local.

## Architecture envisagée

Expo / React Native fournit un socle iOS et Android commun. La génération se fait côté backend, avec une clé détenue côté serveur, des sources associées et une clé de cache stable (lieu arrondi, langue, thème, durée, mode). Les voix système permettent de garder la lecture gratuite côté appareil ; une voix distante éventuelle devra être mise en cache avec ses droits et son coût.

Le prototype demande explicitement le consentement avant d’envoyer une position approximative au backend. Celui-ci interroge Wikipédia, puis éventuellement OpenAI avec les extraits — pas la position. Il conserve uniquement le contenu partagé et ses sources ; ni enregistrement vocal ni historique nominatif des trajets ne sont requis.

Le business model proposé, avec hypothèses tarifaires à tester, est détaillé dans [BUSINESS_MODEL.md](./BUSINESS_MODEL.md).

All Rights Reserved.

No permission is granted to use, copy, modify, merge, publish, distribute,
sublicense, or sell copies of this software without explicit written
permission from the copyright holder.

