import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { File, Paths } from 'expo-file-system';
import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';
import { Image, useWindowDimensions } from 'react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

const themes = ['Préhistoire', 'Petite histoire', 'Architecture', 'Récits étonnants'];
const preferencesStorageKey = 'sillage.preferences.v1';
const settingsStorageKey = 'sillage.settings.v1';
const aiStorageKey = 'sillage.ai-settings.v1';
const progressStorageKey = 'sillage.progress.v1';
const configuredApiBaseUrl =
  typeof Constants.expoConfig?.extra?.apiBaseUrl === 'string'
    ? Constants.expoConfig.extra.apiBaseUrl
    : '';
const configuredApiToken =
  typeof Constants.expoConfig?.extra?.apiToken === 'string'
    ? Constants.expoConfig.extra.apiToken
    : '';
const visitRadiusMeters = 300;
const repeatVisitCooldownMs = 30 * 60 * 1000;
const sourceUrl = 'https://whc.unesco.org/fr/list/770/';
const mapUrl =
  'https://www.openstreetmap.org/?mlat=43.6154861&mlon=1.4345562#map=16/43.6154861/1.4345562';
const demoPlace = {
  latitude: 43.6154861,
  longitude: 1.4345562,
  name: 'Canal du Midi',
  area: 'Toulouse',
};
const storyText =
  "Long de 360 kilomètres navigables, le Canal du Midi relie la Méditerranée à l’Atlantique. Construit entre 1667 et 1694, le réseau compte 328 ouvrages : écluses, aqueducs, ponts et tunnels. L’UNESCO souligne que son concepteur, Pierre-Paul Riquet, veilla à l’esthétique architecturale et aux paysages créés : une prouesse technique qui est aussi une œuvre d’art.";

type Screen = 'listen' | 'explore' | 'settings';
type TrackingState = 'off' | 'starting' | 'active' | 'denied' | 'error';

type VisitProgress = {
  count: number;
  lastVisitAt: number | null;
};

type StorySource = {
  title: string;
  url: string;
  license: string;
};

type NearbyStory = {
  title: string;
  text: string;
  sources: StorySource[];
  generated: boolean;
  cached: boolean;
  notice: string;
  audioBase64?: string;
};

const initialProgress: VisitProgress = { count: 0, lastVisitAt: null };
const preferenceStorageError = 'Impossible d’enregistrer les réglages sur cet appareil.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseNearbyStory(value: unknown): NearbyStory | null {
  if (
    !isRecord(value) ||
    typeof value.title !== 'string' ||
    typeof value.text !== 'string' ||
    typeof value.generated !== 'boolean' ||
    typeof value.cached !== 'boolean' ||
    typeof value.notice !== 'string' ||
    !Array.isArray(value.sources)
  ) {
    return null;
  }

  const sources: StorySource[] = [];
  for (const source of value.sources) {
    if (
      !isRecord(source) ||
      typeof source.title !== 'string' ||
      typeof source.url !== 'string' ||
      typeof source.license !== 'string'
    ) {
      return null;
    }
    sources.push({
      title: source.title,
      url: source.url,
      license: source.license,
    });
  }

  if (sources.length === 0) return null;
  return {
    title: value.title,
    text: value.text,
    sources,
    generated: value.generated,
    cached: value.cached,
    notice: value.notice,
    ...(typeof value.audioBase64 === 'string' ? { audioBase64: value.audioBase64 } : {}),
  };
}

function distanceBetweenMeters(
  latitudeA: number,
  longitudeA: number,
  latitudeB: number,
  longitudeB: number,
) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const earthRadiusMeters = 6_371_000;
  const latitudeDifference = radians(latitudeB - latitudeA);
  const longitudeDifference = radians(longitudeB - longitudeA);
  const haversine =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(radians(latitudeA)) *
      Math.cos(radians(latitudeB)) *
      Math.sin(longitudeDifference / 2) ** 2;

  return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function formatDistance(meters: number) {
  return meters < 1000
    ? `${meters} m`
    : `${(meters / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`;
}

function splitSpeechText(text: string, maximumChunkLength = 3200) {
  const chunks: string[] = [];
  let chunk = '';
  for (const word of text.trim().split(/\s+/)) {
    if (chunk && chunk.length + word.length + 1 > maximumChunkLength) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk = chunk ? `${chunk} ${word}` : word;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('listen');
  const [selectedTheme, setSelectedTheme] = useState('Architecture');
  const [selectedDuration, setSelectedDuration] = useState<5 | 20>(5);
  const [voiceId, setVoiceId] = useState('');
  const [availableVoices, setAvailableVoices] = useState<Speech.Voice[]>([]);
  const [autoPlayEnabled, setAutoPlayEnabled] = useState(false);
  const [proximityTrackingEnabled, setProximityTrackingEnabled] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState(configuredApiBaseUrl);
  const [apiToken, setApiToken] = useState(configuredApiToken);
  const [aiProvider, setAiProvider] = useState('openai');
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState('https://api.openai.com/v1');
  const [ttsModel, setTtsModel] = useState('gpt-4o-mini-tts');
  const [ttsVoice, setTtsVoice] = useState('alloy');
  const [mapCenter, setMapCenter] = useState(demoPlace);
  const { width: viewportWidth } = useWindowDimensions();
  const audioPlayer = useAudioPlayer(null);

  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'doNotMix' });
  }, []);
  const [serverLocationConsent, setServerLocationConsent] = useState(false);
  const [serverHealthMessage, setServerHealthMessage] = useState('');
  const [serverHealthLoading, setServerHealthLoading] = useState(false);
  const [nearbyStory, setNearbyStory] = useState<NearbyStory | null>(null);
  const [storyRequestLoading, setStoryRequestLoading] = useState(false);
  const [storyRequestMessage, setStoryRequestMessage] = useState('');
  const [storyRequestError, setStoryRequestError] = useState('');
  const [dataReady, setDataReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [trackingState, setTrackingState] = useState<TrackingState>('off');
  const [trackingMessage, setTrackingMessage] = useState('');
  const [isLocating, setIsLocating] = useState(false);
  const [distanceToDemoPlace, setDistanceToDemoPlace] = useState<number | null>(null);
  const [visitCount, setVisitCount] = useState(0);
  const [lastVisitAt, setLastVisitAt] = useState<number | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [playbackMessage, setPlaybackMessage] = useState('');

  const autoPlayRef = useRef(false);
  const insidePlaceRef = useRef(false);
  const lastVisitAtRef = useRef<number | null>(null);
  const visitCountRef = useRef(0);
  const speechActiveRef = useRef(false);
  const selectedVoiceRef = useRef('');
  const subscriptionRef = useRef<
    Awaited<ReturnType<typeof Location.watchPositionAsync>> | null
  >(null);
  const trackedPositionHandlerRef = useRef<
    (position: Location.LocationObject, recordVisit?: boolean) => void
  >(
    () => undefined,
  );
  const playSampleRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let active = true;

    const loadData = async () => {
      try {
        const [savedPreferences, savedSettings, savedProgress, savedAiSettings] = await Promise.all([
          AsyncStorage.getItem(preferencesStorageKey),
          AsyncStorage.getItem(settingsStorageKey),
          AsyncStorage.getItem(progressStorageKey),
          AsyncStorage.getItem(aiStorageKey),
        ]);
        if (!active) return;

        if (savedPreferences) {
          const parsed: unknown = JSON.parse(savedPreferences);
          if (isRecord(parsed)) {
            if (typeof parsed.theme === 'string' && themes.includes(parsed.theme)) {
              setSelectedTheme(parsed.theme);
            }
            if (parsed.duration === 5 || parsed.duration === 20) {
              setSelectedDuration(parsed.duration);
            }
          }
        }

        if (savedSettings) {
          const parsed: unknown = JSON.parse(savedSettings);
          if (isRecord(parsed)) {
            if (typeof parsed.voiceId === 'string') setVoiceId(parsed.voiceId);
            const trackingEnabled = parsed.proximityTrackingEnabled === true;
            setProximityTrackingEnabled(trackingEnabled);
            setAutoPlayEnabled(parsed.autoPlayEnabled === true && trackingEnabled);
            if (typeof parsed.apiBaseUrl === 'string') setApiBaseUrl(parsed.apiBaseUrl);
            if (typeof parsed.apiToken === 'string') setApiToken(parsed.apiToken);
            if (typeof parsed.serverLocationConsent === 'boolean') {
              setServerLocationConsent(parsed.serverLocationConsent);
            }
          }
        }

        if (savedAiSettings) {
          const parsed: unknown = JSON.parse(savedAiSettings);
          if (isRecord(parsed)) {
            if (typeof parsed.provider === 'string') setAiProvider(parsed.provider);
            if (typeof parsed.apiKey === 'string') setAiApiKey(parsed.apiKey);
            if (typeof parsed.model === 'string') setAiModel(parsed.model);
            if (typeof parsed.baseUrl === 'string') setAiBaseUrl(parsed.baseUrl);
            if (typeof parsed.ttsModel === 'string') setTtsModel(parsed.ttsModel);
            if (typeof parsed.ttsVoice === 'string') setTtsVoice(parsed.ttsVoice);
          }
        }

        if (savedProgress) {
          const parsed: unknown = JSON.parse(savedProgress);
          if (isRecord(parsed)) {
            const count =
              typeof parsed.count === 'number' && Number.isFinite(parsed.count)
                ? Math.max(0, Math.floor(parsed.count))
                : 0;
            const lastVisit =
              typeof parsed.lastVisitAt === 'number' && Number.isFinite(parsed.lastVisitAt)
                ? parsed.lastVisitAt
                : null;
            setVisitCount(count);
            setLastVisitAt(lastVisit);
            visitCountRef.current = count;
            lastVisitAtRef.current = lastVisit;
          }
        }
      } catch {
        if (active) setStorageError(preferenceStorageError);
      } finally {
        if (active) setDataReady(true);
      }
    };

    void loadData();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    Speech.getAvailableVoicesAsync()
      .then((voices) => {
        if (active) setAvailableVoices(voices);
      })
      .catch(() => {
        if (active) {
          setSettingsError('Impossible de charger les voix disponibles sur cet appareil.');
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const frenchVoices = useMemo(
    () =>
      availableVoices
        .filter((voice) => voice.language.toLowerCase().startsWith('fr'))
        .sort((voiceA, voiceB) => {
          const qualityOrder =
            Number(voiceB.quality === Speech.VoiceQuality.Enhanced) -
            Number(voiceA.quality === Speech.VoiceQuality.Enhanced);
          if (qualityOrder !== 0) return qualityOrder;
          const localeOrder =
            Number(voiceB.language.toLowerCase().startsWith('fr-fr')) -
            Number(voiceA.language.toLowerCase().startsWith('fr-fr'));
          return localeOrder || voiceA.name.localeCompare(voiceB.name);
        }),
    [availableVoices],
  );
  const currentVoice = frenchVoices.find((voice) => voice.identifier === voiceId);
  selectedVoiceRef.current = currentVoice?.identifier ?? '';

  useEffect(() => {
    if (!dataReady || frenchVoices.length === 0) return;
    if (frenchVoices.some((voice) => voice.identifier === voiceId)) return;
    setVoiceId(frenchVoices[0].identifier);
  }, [dataReady, frenchVoices, voiceId]);

  useEffect(() => {
    if (!dataReady || storageError) return;
    AsyncStorage.setItem(
      preferencesStorageKey,
      JSON.stringify({ theme: selectedTheme, duration: selectedDuration }),
    ).catch(() => setStorageError(preferenceStorageError));
  }, [dataReady, selectedDuration, selectedTheme, storageError]);

  useEffect(() => {
    if (!dataReady || storageError) return;
    AsyncStorage.setItem(
      settingsStorageKey,
      JSON.stringify({
        voiceId,
        autoPlayEnabled,
        proximityTrackingEnabled,
        apiBaseUrl,
        apiToken,
        serverLocationConsent,
      }),
    ).catch(() => setStorageError(preferenceStorageError));
  }, [
    apiBaseUrl,
    apiToken,
    autoPlayEnabled,
    dataReady,
    proximityTrackingEnabled,
    serverLocationConsent,
    storageError,
    voiceId,
  ]);

  useEffect(() => {
    if (!dataReady || storageError) return;
    AsyncStorage.setItem(aiStorageKey, JSON.stringify({
      provider: aiProvider, apiKey: aiApiKey, model: aiModel, baseUrl: aiBaseUrl,
      ttsModel, ttsVoice,
    })).catch(() => setStorageError(preferenceStorageError));
  }, [aiApiKey, aiBaseUrl, aiModel, aiProvider, dataReady, storageError, ttsModel, ttsVoice]);

  useEffect(() => {
    if (!dataReady || storageError) return;
    AsyncStorage.setItem(
      progressStorageKey,
      JSON.stringify({ count: visitCount, lastVisitAt }),
    ).catch(() => setStorageError(preferenceStorageError));
  }, [dataReady, lastVisitAt, storageError, visitCount]);

  const playSample = () => {
    setPlaybackMessage('');
    speechActiveRef.current = true;
    setIsSpeaking(true);
    const speakLocally = () => {
    const chunks = splitSpeechText(nearbyStory?.text ?? storyText);
    const speakChunk = (index: number) => {
      try {
        Speech.speak(chunks[index], {
          language: 'fr-FR',
          voice: selectedVoiceRef.current || undefined,
          rate: 0.94,
          onDone: () => {
            if (!speechActiveRef.current) return;
            if (index + 1 < chunks.length) {
              speakChunk(index + 1);
              return;
            }
            speechActiveRef.current = false;
            setIsSpeaking(false);
          },
          onStopped: () => {
            speechActiveRef.current = false;
            setIsSpeaking(false);
          },
          onError: () => {
            speechActiveRef.current = false;
            setIsSpeaking(false);
            setPlaybackMessage('La lecture vocale a échoué. Réessaie dans un instant.');
          },
        });
      } catch {
        speechActiveRef.current = false;
        setIsSpeaking(false);
        setPlaybackMessage('La lecture vocale a échoué. Réessaie dans un instant.');
      }
    };

    if (chunks.length > 0) speakChunk(0);
    };
    const audio = nearbyStory?.audioBase64;
    if (audio) {
      void (async () => {
        try {
          const file = new File(Paths.cache, `sillage-narration-${Date.now()}.mp3`);
          file.create({ overwrite: true });
          await file.write(audio, { encoding: 'base64' });
          audioPlayer.replace({ uri: file.uri });
          audioPlayer.play();
          setIsSpeaking(true);
          const finish = audioPlayer.addListener('playbackStatusUpdate', (status) => {
            if (status.didJustFinish) {
              finish.remove();
              setIsSpeaking(false);
            }
          });
        } catch {
          setPlaybackMessage('Voix cloud indisponible ; lecture locale utilisée.');
          speakLocally();
        }
      })();
      return;
    }
    speakLocally();
  };
  playSampleRef.current = playSample;
  useEffect(() => {
    autoPlayRef.current = autoPlayEnabled;
  }, [autoPlayEnabled]);

  const stopSample = async () => {
    speechActiveRef.current = false;
    try {
      await Speech.stop();
      audioPlayer.pause();
      setIsSpeaking(false);
    } catch {
      setIsSpeaking(false);
      setPlaybackMessage('Impossible d’arrêter la lecture vocale.');
    }
  };

  const handleTrackedPosition = (
    position: Location.LocationObject,
    recordVisit = true,
  ) => {
    const { latitude, longitude, accuracy } = position.coords;
    const distance = Math.round(
      distanceBetweenMeters(
        latitude,
        longitude,
        demoPlace.latitude,
        demoPlace.longitude,
      ),
    );
    setDistanceToDemoPlace(distance);

    if (!recordVisit || accuracy === null || accuracy > 150) return;

    const inside = distance <= visitRadiusMeters;
    if (inside && !insidePlaceRef.current) {
      const now = Date.now();
      if (now - (lastVisitAtRef.current ?? 0) >= repeatVisitCooldownMs) {
        const nextCount = visitCountRef.current + 1;
        visitCountRef.current = nextCount;
        lastVisitAtRef.current = now;
        setVisitCount(nextCount);
        setLastVisitAt(now);
        if (autoPlayRef.current && !speechActiveRef.current) {
          playSampleRef.current();
        }
      }
    }
    insidePlaceRef.current = inside;
  };
  trackedPositionHandlerRef.current = handleTrackedPosition;

  const startTracking = async () => {
    if (subscriptionRef.current || trackingState === 'starting') return;
    setTrackingState('starting');
    setTrackingMessage('');

    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setProximityTrackingEnabled(false);
        setTrackingState('denied');
        setTrackingMessage('Autorise la position pour activer la détection à proximité.');
        return;
      }

      subscriptionRef.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.Balanced,
          distanceInterval: 50,
          timeInterval: 15_000,
        },
        (position) => trackedPositionHandlerRef.current(position),
        () => {
          subscriptionRef.current?.remove();
          subscriptionRef.current = null;
          setProximityTrackingEnabled(false);
          setAutoPlayEnabled(false);
          setTrackingState('error');
          setTrackingMessage('Le suivi de position a été interrompu.');
        },
      );
      setProximityTrackingEnabled(true);
      setTrackingState('active');
    } catch {
      setProximityTrackingEnabled(false);
      setTrackingState('error');
      setTrackingMessage('Impossible de démarrer le suivi de position.');
    }
  };

  useEffect(() => {
    if (!dataReady) return;
    if (proximityTrackingEnabled) {
      if (!subscriptionRef.current) void startTracking();
      return;
    }

    subscriptionRef.current?.remove();
    subscriptionRef.current = null;
    insidePlaceRef.current =
      distanceToDemoPlace !== null && distanceToDemoPlace <= visitRadiusMeters;
    setTrackingState((state) => (state === 'denied' || state === 'error' ? state : 'off'));
  }, [dataReady, proximityTrackingEnabled]);

  useEffect(
    () => () => {
      subscriptionRef.current?.remove();
      Speech.stop().catch((error: unknown) => {
        console.warn('Unable to stop speech when closing Sillage.', error);
      });
    },
    [],
  );

  const locate = async () => {
    setIsLocating(true);
    setTrackingMessage('');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setTrackingMessage('La position est nécessaire pour estimer la proximité des récits.');
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      handleTrackedPosition(position, false);
      setTrackingMessage('Position utilisée sur cet appareil uniquement.');
    } catch {
      setTrackingMessage('Impossible de récupérer la position. Réessaie dans un instant.');
    } finally {
      setIsLocating(false);
    }
  };

  const changeVoice = (identifier: string) => {
    setVoiceId(identifier);
    setSettingsError('');
  };

  const resetProgress = async () => {
    visitCountRef.current = 0;
    lastVisitAtRef.current = null;
    setVisitCount(0);
    setLastVisitAt(null);
    insidePlaceRef.current =
      distanceToDemoPlace !== null && distanceToDemoPlace <= visitRadiusMeters;
    setStorageError('');
    try {
      await AsyncStorage.setItem(
        progressStorageKey,
        JSON.stringify(initialProgress),
      );
    } catch {
      setStorageError(preferenceStorageError);
    }
  };

  const openExternalLink = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      setTrackingMessage('Impossible d’ouvrir ce lien sur cet appareil.');
    }
  };

  const requestHeaders = () => ({
    'Content-Type': 'application/json',
    ...(apiToken.trim() ? { Authorization: `Bearer ${apiToken.trim()}` } : {}),
  });

  const checkServerHealth = async () => {
    const baseUrl = apiBaseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/.+/i.test(baseUrl)) {
      setServerHealthMessage('Saisis une URL de serveur valide, avec http:// ou https://.');
      return;
    }

    setServerHealthLoading(true);
    setServerHealthMessage('');
    try {
      const response = await fetch(`${baseUrl}/api/health`, {
        headers: requestHeaders(),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          isRecord(result) && typeof result.message === 'string'
            ? result.message
            : `Le serveur a répondu ${response.status}.`;
        throw new Error(message);
      }
      if (!isRecord(result) || result.ok !== true) {
        throw new Error('Le serveur a renvoyé une réponse invalide.');
      }
      setServerHealthMessage(
        result.generationConfigured === true
          ? 'Serveur connecté · brouillons IA activés.'
          : 'Serveur connecté · mode sources, sans clé IA.',
      );
    } catch (error) {
      setServerHealthMessage(
        error instanceof Error
          ? `Serveur inaccessible : ${error.message}`
          : 'Serveur inaccessible. Vérifie le Wi-Fi et l’adresse du serveur.',
      );
    } finally {
      setServerHealthLoading(false);
    }
  };

  const fetchNearbyStory = async () => {
    if (!serverLocationConsent) {
      setStoryRequestError(
        'Active d’abord « Recherche de récits » dans les réglages pour envoyer une position approximative.',
      );
      return;
    }

    const baseUrl = apiBaseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/.+/i.test(baseUrl)) {
      setStoryRequestError('Saisis une URL de serveur valide dans les réglages.');
      return;
    }

    setStoryRequestLoading(true);
    setStoryRequestError('');
    setStoryRequestMessage('');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        throw new Error('Autorise la position pour chercher un récit à proximité.');
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const latitude = Math.round(position.coords.latitude * 1000) / 1000;
      const longitude = Math.round(position.coords.longitude * 1000) / 1000;
      setMapCenter({ latitude, longitude, name: 'Votre position', area: 'Position approximative' });
      const response = await fetch(`${baseUrl}/api/stories/nearby`, {
        method: 'POST',
        headers: requestHeaders(),
        body: JSON.stringify({
          latitude,
          longitude,
          theme: selectedTheme,
          duration: selectedDuration,
          language: 'fr',
          aiProvider, aiApiKey, aiModel, aiBaseUrl, ttsModel, ttsVoice,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          isRecord(result) && typeof result.message === 'string'
            ? result.message
            : `Le serveur a répondu ${response.status}.`;
        throw new Error(message);
      }

      const story = parseNearbyStory(result);
      if (!story) throw new Error('Le serveur a renvoyé un récit incomplet.');
      setNearbyStory(story);
      setMapCenter({ latitude, longitude, name: 'Votre position', area: 'Position approximative' });
      handleTrackedPosition(position, false);
      setStoryRequestMessage(
        story.cached ? 'Servi depuis le cache partagé.' : 'Nouveau contenu récupéré.',
      );
    } catch (error) {
      setStoryRequestError(
        error instanceof Error
          ? error.message
          : 'Impossible de récupérer un récit. Vérifie la connexion au serveur.',
      );
    } finally {
      setStoryRequestLoading(false);
    }
  };

  const mapZoom = 15;
  const mapScale = 2 ** mapZoom;
  const mapLatitudeRad = (mapCenter.latitude * Math.PI) / 180;
  const mapTileX = ((mapCenter.longitude + 180) / 360) * mapScale;
  const mapTileY = ((1 - Math.asinh(Math.tan(mapLatitudeRad)) / Math.PI) / 2) * mapScale;
  const mapTileOriginX = Math.floor(mapTileX);
  const mapTileOriginY = Math.floor(mapTileY);
  const mapViewWidth = Math.max(240, viewportWidth - 40);
  const mapTilesWide = Math.ceil(mapViewWidth / 256) + 2;
  const mapTilesHigh = 2;

  const rank =
    visitCount >= 5
      ? 'Connaisseur'
      : visitCount >= 3
        ? 'Habitué'
        : visitCount >= 1
          ? 'Repéré'
          : 'À découvrir';
  const progressRatio = Math.min(visitCount / 5, 1);
  const proximityLabel =
    distanceToDemoPlace === null
      ? 'Position non partagée'
      : distanceToDemoPlace <= visitRadiusMeters
        ? 'Tout près du lieu'
        : `${formatDistance(distanceToDemoPlace)} du repère`;
  const storyTitle = nearbyStory?.title ?? demoPlace.name;
  const storyLabel = nearbyStory
    ? nearbyStory.generated
      ? 'BROUILLON IA · À VÉRIFIER'
      : 'SOURCE DIRECTE · WIKIPÉDIA'
    : 'EXTRAIT SOURCÉ · DÉMO';

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView
        key={screen}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {screen === 'listen' ? (
          <View>
            <Header
              actionLabel="Actualiser la position"
              onAction={locate}
              loading={isLocating}
            />
            <Text style={styles.eyebrow}>LA ROUTE A DES HISTOIRES</Text>
            <Text style={styles.pageTitle}>
              Les lieux ont{'\n'}une <Text style={styles.titleAccent}>voix.</Text>
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={locate}
              style={styles.locationStrip}
            >
              <Text style={styles.locationPin}>⌖</Text>
              <View style={styles.locationCopy}>
                <Text style={styles.locationCaption}>VOTRE POSITION</Text>
                <Text style={styles.locationValue}>{proximityLabel}</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>

            <View style={styles.selectorSection}>
              <SectionHeading title="Votre curiosité" hint="THÈME" />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.themeRow}
              >
                {themes.map((theme) => {
                  const selected = theme === selectedTheme;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      disabled={!dataReady}
                      key={theme}
                      onPress={() => {
                        setSelectedTheme(theme);
                        setNearbyStory(null);
                        setStoryRequestMessage('');
                      }}
                      style={[styles.themeChip, selected && styles.themeChipSelected]}
                    >
                      <Text style={[styles.themeText, selected && styles.themeTextSelected]}>
                        {theme}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <View style={styles.durationRow}>
                {([5, 20] as const).map((duration) => {
                  const selected = duration === selectedDuration;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      disabled={!dataReady}
                      key={duration}
                      onPress={() => {
                        setSelectedDuration(duration);
                        setNearbyStory(null);
                        setStoryRequestMessage('');
                      }}
                      style={[styles.durationOption, selected && styles.durationOptionSelected]}
                    >
                      <Text style={[styles.durationText, selected && styles.durationTextSelected]}>
                        {duration} min
                      </Text>
                      <Text
                        style={[
                          styles.durationSubtext,
                          selected && styles.durationSubtextSelected,
                        ]}
                      >
                        {duration === 5 ? 'Escale' : 'Grand récit'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              disabled={storyRequestLoading}
              onPress={() => void fetchNearbyStory()}
              style={styles.fetchStoryButton}
            >
              {storyRequestLoading ? (
                <ActivityIndicator color={palette.forest} size="small" />
              ) : (
                <Text style={styles.fetchStoryIcon}>✦</Text>
              )}
              <Text style={styles.fetchStoryText}>
                {storyRequestLoading ? 'Recherche en cours…' : 'Trouver un récit ici'}
              </Text>
            </Pressable>
            {storyRequestError ? (
              <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                {storyRequestError}
              </Text>
            ) : null}
            {storyRequestMessage ? (
              <Text accessibilityLiveRegion="polite" style={styles.infoText}>
                {storyRequestMessage}
              </Text>
            ) : null}

            <View style={styles.storyCard}>
              <View style={styles.storyMetaRow}>
                <Text style={styles.storyEyebrow}>{storyLabel}</Text>
                <Text style={styles.storyDuration}>
                  {nearbyStory ? `≈ ${selectedDuration} MIN` : '~ 30 SEC'}
                </Text>
              </View>
              <Text style={styles.storyTitle}>{storyTitle}</Text>
              <Text style={styles.storyDescription}>
                {nearbyStory
                  ? `${nearbyStory.sources.length} source${nearbyStory.sources.length > 1 ? 's' : ''} · ${nearbyStory.cached ? 'cache partagé' : 'nouveau récit'}`
                  : 'Un paysage façonné par l’ingénierie, entre deux mers.'}
              </Text>
              {nearbyStory ? (
                <View style={[styles.artwork, styles.remoteArtwork]}>
                  <Text style={styles.remoteArtworkText}>RÉCIT LOCAL · SOURCES AFFICHÉES</Text>
                </View>
              ) : (
                <View style={styles.artwork} accessibilityElementsHidden>
                  <View style={styles.artworkSun} />
                  <View style={styles.artworkHillBack} />
                  <View style={styles.artworkHillFront} />
                  <View style={styles.artworkWater} />
                  <View style={styles.artworkBridge} />
                  <Text style={styles.artworkLabel}>OCCITANIE</Text>
                </View>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  isSpeaking ? 'Arrêter le récit' : 'Écouter le récit'
                }
                onPress={isSpeaking ? () => void stopSample() : playSample}
                style={styles.playButton}
              >
                <Text style={styles.playIcon}>{isSpeaking ? '■' : '▶'}</Text>
                <Text style={styles.playLabel}>{isSpeaking ? 'Arrêter' : 'Écouter l’extrait'}</Text>
                <Text style={styles.playVoice}>
                  {currentVoice ? currentVoice.name : 'Voix système'}
                </Text>
              </Pressable>
              {playbackMessage ? (
                <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                  {playbackMessage}
                </Text>
              ) : null}
              <View style={styles.sourceDivider} />
              {nearbyStory ? (
                nearbyStory.sources.map((source) => (
                  <Pressable
                    accessibilityRole="link"
                    key={source.url}
                    onPress={() => void openExternalLink(source.url)}
                    style={styles.sourceLink}
                  >
                    <View style={styles.sourceIcon}>
                      <Text style={styles.sourceIconText}>↗</Text>
                    </View>
                    <View style={styles.sourceCopy}>
                      <Text style={styles.sourceCaption}>
                        WIKIPÉDIA · {source.license}
                      </Text>
                      <Text numberOfLines={1} style={styles.sourceName}>
                        {source.title}
                      </Text>
                    </View>
                    <Text style={styles.sourceChevron}>↗</Text>
                  </Pressable>
                ))
              ) : (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => void openExternalLink(sourceUrl)}
                  style={styles.sourceLink}
                >
                  <View style={styles.sourceIcon}>
                    <Text style={styles.sourceIconText}>↗</Text>
                  </View>
                  <View style={styles.sourceCopy}>
                    <Text style={styles.sourceCaption}>SOURCE DU RÉCIT</Text>
                    <Text style={styles.sourceName}>UNESCO · Canal du Midi</Text>
                  </View>
                  <Text style={styles.sourceChevron}>↗</Text>
                </Pressable>
              )}
            </View>
            <Text style={styles.disclaimer}>
              {nearbyStory
                ? nearbyStory.notice
                : 'Démo locale : un récit de démonstration, sans génération IA.'}
            </Text>
            {storageError || trackingMessage ? (
              <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                {storageError || trackingMessage}
              </Text>
            ) : null}
          </View>
        ) : null}

        {screen === 'explore' ? (
          <View>
            <Header />
            <Text style={styles.eyebrow}>VOTRE CARNET DE ROUTE</Text>
            <Text style={styles.pageTitle}>Explorer.</Text>
            <Text style={styles.pageSubtitle}>
              Chaque passage ajoute une étape à votre découverte.
            </Text>
            <View style={styles.mapCard}>
              <View style={styles.mapArt}>
                {Array.from({ length: mapTilesHigh }, (_, row) =>
                  Array.from({ length: mapTilesWide }, (_, column) => {
                    const tileX = mapTileOriginX + column - Math.floor(mapTilesWide / 2);
                    const tileY = mapTileOriginY + row - Math.floor(mapTilesHigh / 2);
                    const normalizedX = ((tileX % mapScale) + mapScale) % mapScale;
                    return (
                      <Image
                        key={`${mapZoom}-${normalizedX}-${tileY}`}
                        source={{ uri: `https://tile.openstreetmap.org/${mapZoom}/${normalizedX}/${tileY}.png` }}
                        style={{ position: 'absolute', width: 256, height: 256,
                          left: (column - Math.floor(mapTilesWide / 2)) * 256 + mapViewWidth / 2 - (mapTileX % 1) * 256,
                          top: (row - Math.floor(mapTilesHigh / 2)) * 256 + 117 - (mapTileY % 1) * 256 }}
                      />
                    );
                  }),
                )}
                <View style={styles.mapPin}><Text style={styles.mapPinDot}>●</Text></View>
                <View style={styles.mapLabel}>
                  <Text style={styles.mapLabelTitle}>{mapCenter.name}</Text>
                  <Text style={styles.mapLabelDetail}>{mapCenter.area}</Text>
                </View>
              </View>
              <View style={styles.mapFooter}>
                <Text style={styles.mapCaption}>
                  {proximityLabel === 'Position non partagée'
                    ? 'Activez la position pour mesurer la proximité.'
                    : proximityLabel}
                </Text>
                <Pressable
                  accessibilityRole="link"
                  onPress={() => void openExternalLink(mapUrl)}
                >
                  <Text style={styles.mapLink}>© OpenStreetMap · tuiles en ligne ↗</Text>
                </Pressable>
              </View>
            </View>
            <View style={styles.progressCard}>
              <View style={styles.progressHeader}>
                <View>
                  <Text style={styles.cardEyebrow}>VOTRE PROGRESSION</Text>
                  <Text style={styles.progressRank}>{rank}</Text>
                </View>
                <View style={styles.visitCountBadge}>
                  <Text style={styles.visitCountNumber}>{visitCount}</Text>
                  <Text style={styles.visitCountLabel}>
                    {visitCount > 1 ? 'PASSAGES' : 'PASSAGE'}
                  </Text>
                </View>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${progressRatio * 100}%` }]} />
              </View>
              <Text style={styles.progressHint}>
                {visitCount >= 5
                  ? 'Niveau maximum atteint pour ce lieu de démonstration.'
                  : `${5 - visitCount} passage${5 - visitCount > 1 ? 's' : ''} avant le niveau Connaisseur`}
              </Text>
              <Text style={styles.progressPrivacy}>
                Compteur conservé sur cet appareil. Aucun historique de trajet.
              </Text>
            </View>
            <View style={styles.demoNotice}>
              <Text style={styles.demoNoticeIcon}>i</Text>
              <Text style={styles.demoNoticeText}>
                Prototype : ce schéma n’est pas une carte de navigation. Un seul repère est suivi,
                dans un rayon de 300 m, quand l’application est ouverte.
              </Text>
            </View>
            {trackingMessage ? (
              <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                {trackingMessage}
              </Text>
            ) : null}
          </View>
        ) : null}

        {screen === 'settings' ? (
          <View>
            <Header />
            <Text style={styles.eyebrow}>À VOTRE RYTHME</Text>
            <Text style={styles.pageTitle}>Réglages.</Text>
            <View style={styles.settingsCard}>
              <Text style={styles.cardEyebrow}>POSITION & ÉCOUTE</Text>
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Suivi de proximité</Text>
                  <Text style={styles.settingDescription}>
                    Compte les passages quand l’app est ouverte.
                  </Text>
                </View>
                {trackingState === 'starting' ? (
                  <ActivityIndicator color={palette.forest} />
                ) : (
                  <Switch
                    accessibilityLabel="Suivi de proximité"
                    disabled={!dataReady}
                    onValueChange={(enabled) => {
                      if (enabled) void startTracking();
                      else {
                        setProximityTrackingEnabled(false);
                        setAutoPlayEnabled(false);
                      }
                    }}
                    trackColor={{ false: '#D8DDD5', true: '#829B74' }}
                    thumbColor={proximityTrackingEnabled ? palette.forest : '#FFFDF8'}
                    value={proximityTrackingEnabled}
                  />
                )}
              </View>
              <View style={styles.settingDivider} />
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Lecture automatique</Text>
                  <Text style={styles.settingDescription}>
                    Lit l’extrait à l’arrivée au lieu démo.
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Lecture automatique à proximité"
                  disabled={!dataReady || !proximityTrackingEnabled}
                  onValueChange={setAutoPlayEnabled}
                  trackColor={{ false: '#D8DDD5', true: '#829B74' }}
                  thumbColor={autoPlayEnabled ? palette.forest : '#FFFDF8'}
                  value={autoPlayEnabled}
                />
              </View>
              <Text style={styles.settingFootnote}>
                La position est suivie au premier plan uniquement. Ni le suivi ni l’auto-lecture
                ne fonctionnent lorsque l’app est fermée ; ils ne remplacent pas CarPlay ou
                Android Auto.
              </Text>
              {trackingState === 'denied' || trackingState === 'error' ? (
                <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                  {trackingMessage}
                </Text>
              ) : null}
            </View>

            <View style={styles.settingsCard}>
              <Text style={styles.cardEyebrow}>SERVEUR DE TEST · RÉSEAU LOCAL</Text>
              <Text style={styles.settingDescription}>
                Le téléphone et l’ordinateur doivent être sur le même Wi-Fi. Le serveur doit
                rester lancé sur l’ordinateur. Les valeurs saisies sont conservées sur cet appareil.
              </Text>
              <Text style={styles.inputLabel}>Adresse API</Text>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                onChangeText={setApiBaseUrl}
                placeholder="http://192.168.x.x:8787"
                style={styles.textInput}
                value={apiBaseUrl}
              />
              <Text style={styles.inputLabel}>Jeton local (si configuré sur le serveur)</Text>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setApiToken}
                placeholder="Facultatif"
                secureTextEntry
                style={styles.textInput}
                value={apiToken}
              />
              <Text style={styles.inputLabel}>Fournisseur IA texte</Text>
              <TextInput autoCapitalize="none" onChangeText={setAiProvider} placeholder="openai, openai-compatible, mistral, anthropic, gemini" style={styles.textInput} value={aiProvider} />
              <Text style={styles.inputLabel}>Clé API IA (conservée sur cet appareil)</Text>
              <TextInput autoCapitalize="none" autoCorrect={false} onChangeText={setAiApiKey} placeholder="Facultatif — sinon utilise .env du serveur" secureTextEntry style={styles.textInput} value={aiApiKey} />
              <Text style={styles.inputLabel}>Modèle texte</Text>
              <TextInput autoCapitalize="none" onChangeText={setAiModel} placeholder="Ex. gpt-4.1-mini" style={styles.textInput} value={aiModel} />
              <Text style={styles.inputLabel}>URL API compatible OpenAI (si besoin)</Text>
              <TextInput autoCapitalize="none" autoCorrect={false} keyboardType="url" onChangeText={setAiBaseUrl} style={styles.textInput} value={aiBaseUrl} />
              <Text style={styles.inputLabel}>Modèle voix OpenAI et voix</Text>
              <TextInput autoCapitalize="none" onChangeText={setTtsModel} placeholder="gpt-4o-mini-tts ou tts-1" style={styles.textInput} value={ttsModel} />
              <TextInput autoCapitalize="none" onChangeText={setTtsVoice} placeholder="alloy" style={styles.textInput} value={ttsVoice} />
              <Text style={styles.settingFootnote}>Les clés saisies ici sont envoyées au backend sur votre réseau local pour la demande. Utilisez uniquement un Wi-Fi de confiance. Texte/voix cloud facultatifs : en cas d’échec de la voix cloud, la voix système prend le relais.</Text>
              <Pressable
                accessibilityRole="button"
                disabled={serverHealthLoading}
                onPress={() => void checkServerHealth()}
                style={styles.serverCheckButton}
              >
                {serverHealthLoading ? (
                  <ActivityIndicator color={palette.forest} size="small" />
                ) : (
                  <Text style={styles.serverCheckText}>Tester la connexion</Text>
                )}
              </Pressable>
              {serverHealthMessage ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={[
                    styles.serverStatus,
                    serverHealthMessage.startsWith('Serveur inaccessible') &&
                      styles.serverStatusError,
                  ]}
                >
                  {serverHealthMessage}
                </Text>
              ) : null}
              <View style={styles.settingDivider} />
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Recherche de récits</Text>
                  <Text style={styles.settingDescription}>
                    Autoriser l’envoi d’une position arrondie à environ 100 m, seulement quand tu
                    demandes un récit.
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Autoriser l’envoi de position pour rechercher un récit"
                  onValueChange={setServerLocationConsent}
                  trackColor={{ false: '#D8DDD5', true: '#829B74' }}
                  thumbColor={serverLocationConsent ? palette.forest : '#FFFDF8'}
                  value={serverLocationConsent}
                />
              </View>
              <Text style={styles.settingFootnote}>
                L’API utilise la position pour chercher des sources proches ; elle ne conserve pas
                les coordonnées exactes ni l’historique des demandes.
              </Text>
            </View>

            <View style={styles.settingsCard}>
              <Text style={styles.cardEyebrow}>VOIX GRATUITES DE L’APPAREIL</Text>
              <Text style={styles.settingDescription}>
                Les voix dépendent du moteur vocal installé sur votre téléphone.
              </Text>
              {frenchVoices.length > 0 ? (
                <View style={styles.voiceList}>
                  {frenchVoices.map((voice) => {
                    const selected = voice.identifier === voiceId;
                    return (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        key={voice.identifier}
                        onPress={() => changeVoice(voice.identifier)}
                        style={[styles.voiceOption, selected && styles.voiceOptionSelected]}
                      >
                        <View style={styles.voiceOptionCopy}>
                          <Text
                            style={[
                              styles.voiceName,
                              selected && styles.voiceNameSelected,
                            ]}
                          >
                            {voice.name}
                          </Text>
                          <Text
                            style={[
                              styles.voiceQuality,
                              selected && styles.voiceQualitySelected,
                            ]}
                          >
                            {voice.language} ·{' '}
                            {voice.quality === Speech.VoiceQuality.Enhanced
                              ? 'voix améliorée'
                              : 'voix standard'}
                          </Text>
                        </View>
                        <Text style={[styles.voiceCheck, selected && styles.voiceCheckSelected]}>
                          {selected ? '✓' : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Text style={styles.settingFootnote}>
                  Aucune voix française listée. La voix par défaut du système sera utilisée.
                </Text>
              )}
              {settingsError ? (
                <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                  {settingsError}
                </Text>
              ) : null}
            </View>

            <View style={styles.privacyCard}>
              <Text style={styles.cardEyebrow}>CONFIDENTIALITÉ & IA</Text>
              <Text style={styles.privacyTitle}>Le partage de position est à la demande.</Text>
              <Text style={styles.privacyBody}>
                Après consentement, l’application envoie au serveur local une position arrondie
                uniquement lorsqu’un récit est demandé. Le serveur consulte Wikipédia ; aucun
                trajet ni coordonnée exacte n’est conservé.
              </Text>
              <View style={styles.privacyDivider} />
              <Text style={styles.privacyBody}>
                Si une clé OpenAI est configurée côté serveur, le modèle reçoit les extraits
                sourcés, pas la position. La connexion ChatGPT/OAuth ne donne pas accès à l’API ;
                la clé de génération ne va jamais dans l’app.
              </Text>
            </View>

            <View style={styles.carCompatibilityCard}>
              <Text style={styles.cardEyebrow}>CONDUITE</Text>
              <Text style={styles.settingTitle}>CarPlay et Android Auto à intégrer</Text>
              <Text style={styles.settingDescription}>
                Ils nécessitent des composants natifs et des autorisations de plateforme. Cette
                version ne doit pas être utilisée comme interface de conduite.
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => void resetProgress()}
              style={styles.resetButton}
            >
              <Text style={styles.resetButtonText}>Effacer la progression locale</Text>
            </Pressable>
            {storageError ? (
              <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                {storageError}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.tabBar}>
        <TabButton
          active={screen === 'listen'}
          icon="◖"
          label="Écouter"
          onPress={() => setScreen('listen')}
        />
        <TabButton
          active={screen === 'explore'}
          icon="⌖"
          label="Explorer"
          onPress={() => setScreen('explore')}
        />
        <TabButton
          active={screen === 'settings'}
          icon="⋯"
          label="Réglages"
          onPress={() => setScreen('settings')}
        />
      </View>
    </View>
  );
}

function Header({
  actionLabel,
  onAction,
  loading = false,
}: {
  actionLabel?: string;
  onAction?: () => void;
  loading?: boolean;
}) {
  return (
    <View style={styles.header}>
      <View style={styles.brandMark}>
        <View style={styles.brandMarkLine} />
        <View style={[styles.brandMarkLine, styles.brandMarkLineShort]} />
        <View style={styles.brandMarkDot} />
      </View>
      <Text style={styles.brand}>SILLAGE</Text>
      {onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          style={styles.headerAction}
        >
          {loading ? (
            <ActivityIndicator color={palette.forest} size="small" />
          ) : (
            <Text style={styles.headerActionIcon}>⌖</Text>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

function SectionHeading({ title, hint }: { title: string; hint: string }) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={styles.sectionHint}>{hint}</Text>
    </View>
  );
}

function TabButton({
  active,
  icon,
  label,
  onPress,
}: {
  active: boolean;
  icon: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={styles.tabButton}
    >
      <Text style={[styles.tabIcon, active && styles.tabIconActive]}>{icon}</Text>
      <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{label}</Text>
    </Pressable>
  );
}

const palette = {
  paper: '#F6F4ED',
  white: '#FFFDF8',
  forest: '#173A32',
  deepForest: '#102D27',
  muted: '#7C877F',
  line: '#E5E3D8',
  lime: '#D5E78C',
  orange: '#D88455',
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: palette.paper,
  },
  content: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 26,
  },
  header: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 24,
  },
  brandMark: {
    width: 25,
    height: 25,
    justifyContent: 'center',
    marginRight: 9,
    position: 'relative',
  },
  brandMarkLine: {
    width: 19,
    height: 3,
    borderRadius: 2,
    backgroundColor: palette.forest,
    transform: [{ rotate: '-34deg' }],
    marginVertical: 2,
  },
  brandMarkLineShort: {
    width: 13,
    marginLeft: 5,
    backgroundColor: palette.orange,
  },
  brandMarkDot: {
    position: 'absolute',
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: palette.forest,
    right: 0,
    top: 2,
  },
  brand: {
    color: palette.forest,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 3.1,
  },
  headerAction: {
    width: 38,
    height: 38,
    borderRadius: 19,
    marginLeft: 'auto',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAE9DF',
  },
  headerActionIcon: {
    color: palette.forest,
    fontSize: 23,
    lineHeight: 26,
  },
  eyebrow: {
    color: palette.orange,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.8,
    marginBottom: 8,
  },
  pageTitle: {
    color: palette.forest,
    fontSize: 32,
    fontWeight: '700',
    letterSpacing: -1,
    lineHeight: 36,
    marginBottom: 18,
  },
  titleAccent: {
    color: palette.orange,
    fontFamily: 'Georgia',
    fontWeight: '400',
    fontStyle: 'italic',
  },
  pageSubtitle: {
    color: '#66736B',
    fontSize: 13,
    lineHeight: 19,
    marginTop: -10,
    marginBottom: 18,
  },
  locationStrip: {
    minHeight: 58,
    borderRadius: 16,
    backgroundColor: palette.white,
    borderWidth: 1,
    borderColor: '#ECEAE1',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    marginBottom: 22,
  },
  locationPin: {
    color: palette.forest,
    fontSize: 22,
    marginRight: 12,
  },
  locationCopy: {
    flex: 1,
  },
  locationCaption: {
    color: palette.muted,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginBottom: 3,
  },
  locationValue: {
    color: palette.forest,
    fontSize: 12,
    fontWeight: '600',
  },
  fetchStoryButton: {
    minHeight: 43,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 13,
    backgroundColor: '#E4E9D7',
    marginTop: -12,
    marginBottom: 18,
  },
  fetchStoryIcon: {
    color: palette.forest,
    fontSize: 14,
    fontWeight: '800',
  },
  fetchStoryText: {
    color: palette.forest,
    fontSize: 11,
    fontWeight: '700',
  },
  infoText: {
    color: '#526C5A',
    fontSize: 10,
    lineHeight: 15,
    marginTop: -8,
    marginBottom: 12,
  },
  chevron: {
    color: '#A1AAA1',
    fontSize: 24,
    marginLeft: 8,
  },
  selectorSection: {
    marginBottom: 18,
  },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: {
    color: palette.forest,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  sectionHint: {
    color: palette.muted,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1.3,
  },
  themeRow: {
    gap: 7,
    paddingBottom: 11,
  },
  themeChip: {
    borderWidth: 1,
    borderColor: '#E1E0D6',
    borderRadius: 24,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: 'transparent',
  },
  themeChipSelected: {
    backgroundColor: palette.forest,
    borderColor: palette.forest,
  },
  themeText: {
    color: '#5D6A62',
    fontSize: 10,
    fontWeight: '600',
  },
  themeTextSelected: {
    color: palette.white,
  },
  durationRow: {
    flexDirection: 'row',
    gap: 8,
  },
  durationOption: {
    flex: 1,
    minHeight: 51,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 13,
    borderRadius: 13,
    backgroundColor: '#ECEBE2',
    borderWidth: 1,
    borderColor: '#ECEBE2',
  },
  durationOptionSelected: {
    borderColor: palette.forest,
    backgroundColor: palette.forest,
  },
  durationText: {
    color: palette.forest,
    fontSize: 13,
    fontWeight: '700',
  },
  durationTextSelected: {
    color: palette.lime,
  },
  durationSubtext: {
    color: '#6E7A71',
    fontSize: 9,
  },
  durationSubtextSelected: {
    color: palette.white,
  },
  storyCard: {
    padding: 16,
    borderRadius: 21,
    backgroundColor: palette.forest,
    overflow: 'hidden',
  },
  storyMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  storyEyebrow: {
    color: '#D7E1C5',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  storyDuration: {
    color: palette.white,
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  storyTitle: {
    color: palette.white,
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.5,
    marginTop: 10,
  },
  storyDescription: {
    color: '#D4DDD1',
    fontSize: 11,
    lineHeight: 16,
    marginTop: 4,
    maxWidth: 250,
  },
  artwork: {
    height: 82,
    borderRadius: 13,
    backgroundColor: '#C9D8B6',
    marginTop: 13,
    marginBottom: 13,
    overflow: 'hidden',
    position: 'relative',
  },
  artworkSun: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderRadius: 15,
    right: 28,
    top: 13,
    backgroundColor: '#E9B879',
  },
  artworkHillBack: {
    position: 'absolute',
    width: 230,
    height: 76,
    borderRadius: 100,
    left: -40,
    top: 27,
    backgroundColor: '#899D77',
    transform: [{ rotate: '-8deg' }],
  },
  artworkHillFront: {
    position: 'absolute',
    width: 210,
    height: 74,
    borderRadius: 100,
    right: -45,
    top: 33,
    backgroundColor: '#687F65',
    transform: [{ rotate: '10deg' }],
  },
  artworkWater: {
    position: 'absolute',
    height: 17,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#739B9A',
    borderTopWidth: 2,
    borderTopColor: '#D6DDBA',
  },
  artworkBridge: {
    position: 'absolute',
    width: 88,
    height: 22,
    borderWidth: 5,
    borderBottomWidth: 0,
    borderColor: '#E3D0A7',
    borderTopLeftRadius: 45,
    borderTopRightRadius: 45,
    left: '38%',
    bottom: 13,
  },
  artworkLabel: {
    position: 'absolute',
    right: 10,
    bottom: 6,
    color: '#F4F2E8',
    fontSize: 7,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  remoteArtwork: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#DCE5D2',
  },
  remoteArtworkText: {
    color: palette.forest,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  playButton: {
    minHeight: 46,
    borderRadius: 13,
    backgroundColor: palette.lime,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
  },
  playIcon: {
    color: palette.forest,
    fontSize: 14,
    marginRight: 10,
  },
  playLabel: {
    color: palette.forest,
    fontSize: 12,
    fontWeight: '700',
  },
  playVoice: {
    color: '#53664A',
    fontSize: 9,
    marginLeft: 'auto',
    maxWidth: 105,
  },
  sourceDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.18)',
    marginTop: 13,
    marginBottom: 10,
  },
  sourceLink: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sourceIcon: {
    width: 27,
    height: 27,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 9,
  },
  sourceIconText: {
    color: palette.white,
    fontSize: 13,
  },
  sourceCopy: {
    flex: 1,
  },
  sourceCaption: {
    color: '#BECDBA',
    fontSize: 7,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  sourceName: {
    color: palette.white,
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
  },
  sourceChevron: {
    color: '#D7E1C5',
    fontSize: 14,
  },
  disclaimer: {
    color: palette.muted,
    fontSize: 9,
    lineHeight: 14,
    textAlign: 'center',
    marginTop: 11,
    paddingHorizontal: 4,
  },
  errorText: {
    color: '#9D402F',
    fontSize: 11,
    lineHeight: 16,
    marginTop: 10,
  },
  mapCard: {
    borderRadius: 20,
    backgroundColor: palette.white,
    borderWidth: 1,
    borderColor: '#ECEAE1',
    overflow: 'hidden',
    marginBottom: 14,
  },
  mapArt: {
    height: 235,
    backgroundColor: '#E8ECDD',
    overflow: 'hidden',
    position: 'relative',
  },
  mapBlockOne: {
    position: 'absolute',
    width: 125,
    height: 92,
    left: -14,
    top: 18,
    borderRadius: 20,
    backgroundColor: '#D8E0CC',
    transform: [{ rotate: '-13deg' }],
  },
  mapBlockTwo: {
    position: 'absolute',
    width: 130,
    height: 105,
    right: -16,
    top: 16,
    borderRadius: 25,
    backgroundColor: '#D8E0CC',
    transform: [{ rotate: '13deg' }],
  },
  mapBlockThree: {
    position: 'absolute',
    width: 180,
    height: 76,
    left: 85,
    bottom: -27,
    borderRadius: 24,
    backgroundColor: '#D6DFCA',
    transform: [{ rotate: '-7deg' }],
  },
  mapCanal: {
    position: 'absolute',
    width: 430,
    height: 26,
    left: -37,
    top: 113,
    borderRadius: 18,
    backgroundColor: '#84AAA5',
    transform: [{ rotate: '-23deg' }],
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: '#D5DCC6',
  },
  mapRoadOne: {
    position: 'absolute',
    width: 380,
    height: 9,
    left: -52,
    top: 64,
    backgroundColor: '#F9F7EE',
    transform: [{ rotate: '17deg' }],
  },
  mapRoadTwo: {
    position: 'absolute',
    width: 340,
    height: 8,
    left: 45,
    bottom: 43,
    backgroundColor: '#F9F7EE',
    transform: [{ rotate: '-33deg' }],
  },
  mapPin: {
    position: 'absolute',
    left: '47%',
    top: '39%',
    width: 38,
    height: 38,
    borderRadius: 20,
    borderWidth: 6,
    borderColor: 'rgba(23,58,50,0.18)',
    backgroundColor: palette.forest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapPinDot: {
    color: palette.lime,
    fontSize: 12,
  },
  mapLabel: {
    position: 'absolute',
    left: '54%',
    top: '36%',
    backgroundColor: palette.white,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    elevation: 2,
  },
  mapLabelTitle: {
    color: palette.forest,
    fontSize: 10,
    fontWeight: '700',
  },
  mapLabelDetail: {
    color: palette.muted,
    fontSize: 8,
    marginTop: 2,
  },
  mapCompass: {
    position: 'absolute',
    right: 14,
    top: 13,
    alignItems: 'center',
  },
  mapCompassText: {
    color: palette.forest,
    fontSize: 8,
    fontWeight: '800',
  },
  mapCompassArrow: {
    color: palette.forest,
    fontSize: 13,
    lineHeight: 14,
  },
  mapFooter: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 13,
  },
  mapCaption: {
    color: '#627067',
    fontSize: 9,
  },
  mapLink: {
    color: palette.forest,
    fontSize: 9,
    fontWeight: '700',
  },
  progressCard: {
    padding: 16,
    borderRadius: 18,
    backgroundColor: palette.white,
    borderWidth: 1,
    borderColor: '#ECEAE1',
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardEyebrow: {
    color: palette.muted,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginBottom: 6,
  },
  progressRank: {
    color: palette.forest,
    fontSize: 18,
    fontWeight: '700',
  },
  visitCountBadge: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 60,
    minHeight: 56,
    borderRadius: 14,
    backgroundColor: '#EDF1E3',
  },
  visitCountNumber: {
    color: palette.forest,
    fontSize: 19,
    fontWeight: '800',
    lineHeight: 22,
  },
  visitCountLabel: {
    color: palette.muted,
    fontSize: 7,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  progressTrack: {
    height: 7,
    borderRadius: 5,
    backgroundColor: '#E8E8DE',
    overflow: 'hidden',
    marginTop: 15,
  },
  progressFill: {
    height: '100%',
    borderRadius: 5,
    backgroundColor: '#829B74',
  },
  progressHint: {
    color: '#536259',
    fontSize: 10,
    marginTop: 8,
  },
  progressPrivacy: {
    color: palette.muted,
    fontSize: 9,
    lineHeight: 14,
    marginTop: 7,
  },
  demoNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 2,
    marginTop: 14,
  },
  demoNoticeIcon: {
    width: 16,
    height: 16,
    borderRadius: 8,
    color: palette.white,
    backgroundColor: '#879681',
    textAlign: 'center',
    overflow: 'hidden',
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 16,
    marginRight: 8,
  },
  demoNoticeText: {
    flex: 1,
    color: palette.muted,
    fontSize: 9,
    lineHeight: 14,
  },
  settingsCard: {
    padding: 15,
    borderRadius: 18,
    backgroundColor: palette.white,
    borderWidth: 1,
    borderColor: '#ECEAE1',
    marginBottom: 12,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
  },
  settingCopy: {
    flex: 1,
  },
  settingTitle: {
    color: palette.forest,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  settingDescription: {
    color: '#6F7A72',
    fontSize: 10,
    lineHeight: 15,
  },
  settingDivider: {
    height: 1,
    backgroundColor: '#ECEAE1',
    marginVertical: 12,
  },
  inputLabel: {
    color: '#65736A',
    fontSize: 9,
    fontWeight: '700',
    marginTop: 13,
    marginBottom: 5,
  },
  textInput: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: '#E2E3D9',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#FBFAF5',
    color: palette.forest,
    fontSize: 11,
  },
  serverCheckButton: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    backgroundColor: '#E9EDDF',
    marginTop: 11,
  },
  serverCheckText: {
    color: palette.forest,
    fontSize: 10,
    fontWeight: '700',
  },
  serverStatus: {
    color: '#526C5A',
    fontSize: 9,
    lineHeight: 14,
    marginTop: 8,
  },
  serverStatusError: {
    color: '#9D402F',
  },
  settingFootnote: {
    color: palette.muted,
    fontSize: 9,
    lineHeight: 14,
    marginTop: 10,
  },
  voiceList: {
    gap: 7,
    marginTop: 13,
  },
  voiceOption: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E7E7DE',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  voiceOptionSelected: {
    borderColor: palette.forest,
    backgroundColor: '#F0F2E9',
  },
  voiceOptionCopy: {
    flex: 1,
  },
  voiceName: {
    color: palette.forest,
    fontSize: 11,
    fontWeight: '700',
  },
  voiceNameSelected: {
    color: palette.deepForest,
  },
  voiceQuality: {
    color: palette.muted,
    fontSize: 8,
    marginTop: 3,
  },
  voiceQualitySelected: {
    color: '#63735E',
  },
  voiceCheck: {
    color: 'transparent',
    fontSize: 15,
    fontWeight: '800',
    marginLeft: 10,
  },
  voiceCheckSelected: {
    color: palette.forest,
  },
  privacyCard: {
    padding: 15,
    borderRadius: 18,
    backgroundColor: palette.forest,
    marginBottom: 12,
  },
  privacyTitle: {
    color: palette.white,
    fontSize: 14,
    fontWeight: '700',
    marginTop: 3,
  },
  privacyBody: {
    color: '#D7E1D2',
    fontSize: 10,
    lineHeight: 16,
    marginTop: 7,
  },
  privacyDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.2)',
    marginVertical: 10,
  },
  carCompatibilityCard: {
    padding: 15,
    borderRadius: 18,
    backgroundColor: '#ECEBE2',
    marginBottom: 12,
  },
  resetButton: {
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D7D8CF',
  },
  resetButtonText: {
    color: '#7A4637',
    fontSize: 10,
    fontWeight: '700',
  },
  tabBar: {
    minHeight: 65,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    backgroundColor: palette.white,
    borderTopWidth: 1,
    borderTopColor: '#E8E6DD',
    paddingHorizontal: 12,
    paddingBottom: 4,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
  },
  tabIcon: {
    color: '#89938B',
    fontSize: 19,
    lineHeight: 22,
  },
  tabIconActive: {
    color: palette.forest,
  },
  tabLabel: {
    color: '#89938B',
    fontSize: 8,
    fontWeight: '600',
    marginTop: 2,
  },
  tabLabelActive: {
    color: palette.forest,
    fontWeight: '800',
  },
});
