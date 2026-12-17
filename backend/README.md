# Sillage local API

The Python standard-library server provides a phone-accessible story endpoint and a shared
SQLite cache. No ChatGPT OAuth is used. Users may configure provider credentials on the server
or enter them in the app's local testing settings; app-entered keys are sent over the LAN only
when an explicit nearby-story request is made.

## Run on a trusted local network

1. Put the phone and computer on the same trusted Wi-Fi.
2. Copy `.env.example` to `.env`; set `SILLAGE_API_TOKEN`, `SILLAGE_AI_PROVIDER`,
   `SILLAGE_AI_API_KEY`, and `SILLAGE_AI_MODEL`. Supported text providers are OpenAI,
   OpenAI-compatible chat completions, Mistral, Anthropic, and Gemini. Alternatively use the
   app settings to send a provider/key/model override. OpenAI/OpenAI-compatible TTS uses
   `OPENAI_TTS_MODEL` and `OPENAI_TTS_VOICE`; other text providers and TTS failures use local
   device speech. Never commit secrets; app-entered credentials are stored on that device.
3. Start the API from this directory:

   ```sh
   python server.py
   ```

   Linux may use `python3 server.py`. The server binds to `0.0.0.0`, listens on port `8787`
   by default, and prints detected LAN addresses. Set `SILLAGE_HOST` or `SILLAGE_PORT` to
   override those defaults.
4. In the app Settings, enter `http://<computer-LAN-IP>:8787`, the same API token if set,
   and tap **Tester la connexion**. Then enable **Recherche de récits** and explicitly
   request a nearby story.

On Windows, allow Python through Windows Defender Firewall on **Private networks**, or add an
inbound TCP rule for port 8787. On Linux, allow TCP port 8787 in the host firewall. Do not
expose this development service to public Wi-Fi or the internet. With a blank token, anyone on
the local network can use the service; use a token on shared networks.

## Sources and generation

- Nearby article introductions are retrieved from the French or English Wikipedia API.
- Without an OpenAI key, the API returns a clearly labelled source excerpt and caches it.
- Text generation sends cited source extracts to the configured provider. Generated text is
  an unreviewed draft and not a zero-hallucination guarantee.
- OpenAI-compatible TTS returns optional MP3 audio. The app plays it with `expo-audio` and
  falls back to on-device `expo-speech` if cloud speech fails. Audio itself is not cached.
- Text and source links are cached in SQLite for 30 days by a 3-decimal rounded location cell,
  language, theme, duration, and provider mode. Exact coordinates and user identity are not
  stored. The app rounds coordinates before sending; requests are made only after explicit
  consent.
- API request bodies are not logged. Wikimedia and OpenAI are external processors for the
  respective requests; users must be told before enabling server search.

The `.env` file and SQLite cache are ignored by Git.

## Endpoints

- `GET /api/health` — reports availability and whether server-side generation is configured.
- `POST /api/stories/nearby` — accepts rounded `latitude`, `longitude`, `theme`, `duration`,
  `language`, plus optional AI provider settings; returns a text draft, source links and
  `audioBase64` when OpenAI-compatible TTS succeeds. Keep request limits appropriate for local
  testing; this prototype is not hardened for public exposure.

App-entered API keys travel to the local backend over the configured connection. Do not expose
the development backend or use untrusted Wi-Fi. For compatible providers set the expected chat
completions URL root. ChatGPT subscription/OAuth credentials are not an API key.
