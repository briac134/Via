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

## Tester sur un téléphone Android (réseau local)

Pour appliquer les patchs à une copie propre du dépôt, depuis sa racine sur macOS :

```sh
git apply --check via-local-testing.patch
git apply via-local-testing.patch
git apply --check via-ai-voice-map.patch
git apply via-ai-voice-map.patch
npm install
npx expo install expo-audio expo-file-system
npx tsc --noEmit
```

Le patch `via-ai-voice-map.patch` est incrémental et doit être appliqué après `via-local-testing.patch`.
`via-full.patch` regroupe l’ensemble des deux patchs pour une copie propre.

Pour appliquer uniquement `via-local-testing.patch` (Windows PowerShell ou Linux) :

```sh
git apply --check via-local-testing.patch
git apply via-local-testing.patch
npm install
```

1. Mettre le téléphone et le Mac sur le même Wi-Fi. Depuis la racine du dépôt, lancer
   `cp backend/.env.example backend/.env`, puis définir dans `backend/.env` le jeton, fournisseur,
   clé et modèle si utilisés. La clé OpenAI reste uniquement sur le PC.
2. Lancer l’API depuis `backend/` : `python server.py` sous Windows ou `python3 server.py`
   sous Linux. Le serveur écoute sur `0.0.0.0:8787` et affiche les adresses LAN détectées.
   Le port par défaut est `8787`; `SILLAGE_HOST` et `SILLAGE_PORT` peuvent le modifier.
3. Autoriser les connexions entrantes TCP sur le port `8787` dans le pare-feu Windows (réseau
   privé) ou Linux. Ne pas exposer ce serveur de développement à Internet.
4. Dans Réglages de l’application, renseigner `http://<IP-LAN-du-PC>:8787` et, si configuré,
   le jeton du serveur, puis toucher **Tester la connexion**. Autoriser **Recherche de récits**
   et demander un récit pour tester le POST. Les réglages sont conservés sur l’appareil.

Construire un APK local (JDK et Android SDK requis ; HTTP local activé pour cette compilation) :

macOS (build APK release local, JDK/Android SDK requis):

```sh
SILLAGE_ALLOW_LOCAL_HTTP=1 EXPO_PUBLIC_API_URL=http://192.168.1.100:8787 npx expo run:android --variant release
```

Après modification des dépendances Expo, reconstruire/réinstaller l’application Android (il ne suffit pas de redémarrer Metro). Si Gradle local est déjà disponible, alternativement : `SILLAGE_ALLOW_LOCAL_HTTP=1 npx expo run:android --variant release`.

Windows PowerShell:

```powershell
$env:SILLAGE_ALLOW_LOCAL_HTTP = "1"
npx expo run:android --variant release
```

Pour préconfigurer l’URL dans le binaire, définir `EXPO_PUBLIC_API_URL` (ou `VIA_API_URL`)
avant la compilation. Le jeton mobile peut être préconfiguré par `EXPO_PUBLIC_API_TOKEN` (ou
`VIA_API_TOKEN`), mais une valeur embarquée dans un APK n’est pas secrète : saisir le jeton dans
Réglages est préférable. Ces valeurs sont également modifiables en cours d’exécution; l’URL et
le jeton se nomment **Adresse API** et **Jeton local (si configuré sur le serveur)**.

Alternative EAS : sur un poste configuré avec EAS et ses identifiants Android, définir
`SILLAGE_ALLOW_LOCAL_HTTP=1` et éventuellement `EXPO_PUBLIC_API_URL`, puis lancer
`npx eas-cli build --profile preview --platform android`. Sous PowerShell, définir les variables
avec `$env:SILLAGE_ALLOW_LOCAL_HTTP = "1"` et `$env:EXPO_PUBLIC_API_URL = "http://<IP-LAN-du-PC>:8787"`;
sous Linux, préfixer la commande par `SILLAGE_ALLOW_LOCAL_HTTP=1 EXPO_PUBLIC_API_URL=http://<IP-LAN-du-PC>:8787`.
Le profil `preview` produit un APK installable. Garder l’ordinateur allumé et l’application
ouverte pendant les tests; essayer à l’arrêt ou comme passager, car CarPlay, Android Auto et le
suivi en arrière-plan ne sont pas intégrés.

Le backend fonctionne en mode sources sans clé IA. Pour activer les brouillons IA, configurer
`OPENAI_API_KEY`, `OPENAI_MODEL` et `SILLAGE_API_TOKEN` dans `backend/.env`. Le même jeton doit
être saisi dans les réglages de l’application. Les récits IA sont des brouillons expérimentaux,
pas des contenus vérifiés sans hallucination; voir [backend/README.md](./backend/README.md).

## Fonctionnalités du prototype

- Interface compacte avec les onglets Écouter, Explorer et Réglages.
- Choix local du thème et du format de récit.
- Lecture optionnelle d’une narration MP3 générée par OpenAI TTS; repli sur les voix système du téléphone si l’audio cloud échoue.
- Lecture d’un extrait de démonstration sourcé par l’UNESCO.
- Récupération manuelle d’un contenu proche via le backend. Le premier mode s’appuie sur des introductions Wikipédia ; la génération OpenAI est facultative et s’exécute uniquement sur le serveur.
- Cache SQLite partagé indexé par cellule de localisation arrondie, langue, thème, durée et mode de génération.
- Suivi optionnel d’un seul repère de démonstration, près de la station Canal du Midi à Toulouse. Après consentement à la localisation et tant que l’application est ouverte, un passage dans un rayon de 300 m est compté une fois, avec un délai de 30 minutes entre deux passages. L’auto-lecture est un réglage distinct.
- Préférences et progression conservées localement. La recherche de récits est désactivée par défaut ; après consentement, seules des coordonnées arrondies sont envoyées au serveur au moment d’une demande, pas de suivi de trajet.

La carte est un schéma d’interface, pas une carte routière. Le suivi de proximité fonctionne uniquement au premier plan. L’extrait de démonstration reste disponible hors de la zone de démonstration et n’est pas un récit calculé depuis la position.

## État du prototype

- L’illustration de lieu est dessinée localement pour cette maquette ; les prochaines images devront provenir de sources licenciées et afficher leur attribution.
- La carte d’exploration affiche des tuiles OpenStreetMap sans SDK Google Maps ni clé Google ; elle requiert une connexion internet. Le point initial est celui de la démo et devient la position approximative après une demande consentie de récit.
- CarPlay et Android Auto ne sont pas intégrés. Une intégration voiture devra passer par leurs interfaces natives et validations de plateforme avant tout usage en conduite.
- L’application ne contient pas de clé de fournisseur IA. Un compte ChatGPT ou son OAuth ne fournit pas l’accès à l’API de génération ; voir [backend/README.md](./backend/README.md) pour le service local.

## Architecture envisagée

Expo / React Native fournit un socle iOS et Android commun. La génération se fait côté backend, avec une clé détenue côté serveur, des sources associées et une clé de cache stable (lieu arrondi, langue, thème, durée, mode). Les voix système permettent de garder la lecture gratuite côté appareil ; une voix distante éventuelle devra être mise en cache avec ses droits et son coût.

Le prototype demande explicitement le consentement avant d’envoyer une position approximative au backend. Celui-ci interroge Wikipédia, puis éventuellement OpenAI avec les extraits — pas la position. Il conserve uniquement le contenu partagé et ses sources ; ni enregistrement vocal ni historique nominatif des trajets ne sont requis.

## IA, voix et carte en test local

Aucune API publique ne permet de convertir une souscription ChatGPT en quota API tiers via OAuth. Aucun flux OAuth n’est implémenté. Le backend n’essaie pas de lire `~/.codex/auth.json`: ces identifiants sont destinés à Codex CLI et ne constituent pas une intégration publique stable pour une app mobile. Configurez une clé API de fournisseur ou utilisez le mode sources sans IA. Paramètres détaillés dans [backend/README.md](./backend/README.md).

La carte utilise des tuiles publiques OpenStreetMap sur internet; attribution conservée dans l’interface. Pour une distribution réelle, consulter la politique d’usage des tuiles OSM et envisager un fournisseur conforme.

Le business model proposé, avec hypothèses tarifaires à tester, est détaillé dans [BUSINESS_MODEL.md](./BUSINESS_MODEL.md).

All Rights Reserved.

No permission is granted to use, copy, modify, merge, publish, distribute,
sublicense, or sell copies of this software without explicit written
permission from the copyright holder.

