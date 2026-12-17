# Sillage local API

The Python standard-library server provides a phone-accessible story endpoint and a shared
SQLite cache. It uses no ChatGPT OAuth and has no API key in the mobile client.

## Run on a trusted local network

1. Make sure the phone and computer are connected to the same trusted Wi-Fi.
2. Start the server from the project root:

   ```sh
   npm run server
   ```

3. Configure the app with `http://<computer-LAN-IP>:8787` in Settings. The initial prototype
   default is the LAN address used during setup; edit it if the address changes.
4. In the app, enable **Recherche de récits** and explicitly request a nearby story.

The server binds to `0.0.0.0` so a phone can reach it. It is an unauthenticated, local-network
development service when `SILLAGE_API_TOKEN` is blank; do not use it on public Wi-Fi or expose
port 8787 to the internet. If an OpenAI API key is configured, a token is mandatory at startup.

## Sources and generation

- Nearby article introductions are retrieved from the French or English Wikipedia API.
- Without an OpenAI key, the API returns a clearly labelled source excerpt and caches it.
- With `OPENAI_API_KEY`, `OPENAI_MODEL`, and `SILLAGE_API_TOKEN` set in `backend/.env.local`,
  the API uses the OpenAI Responses API to create an **unreviewed draft** constrained to those
  extracts. This is not a zero-hallucination guarantee or an editorial publication pipeline.
- Text and source links are cached in SQLite for 30 days by a 3-decimal rounded location cell,
  language, theme, duration, and provider mode. Exact coordinates and user identity are not
  stored. The app rounds coordinates before sending; requests are made only after explicit
  consent.
- API requests are not logged with their bodies. Wikimedia and OpenAI are external processors
  for the respective requests; users must be told before enabling server search.

Copy `.env.example` to `.env.local` before adding local configuration. `.env.local` and the
SQLite cache are ignored by Git.

## Endpoints

- `GET /api/health` — reports availability and whether server-side generation is configured.
- `POST /api/stories/nearby` — accepts rounded `latitude`, `longitude`, `theme`, `duration`,
  and `language`; returns a text draft and source links.

The model name and API endpoint follow the
[OpenAI Responses API documentation](https://developers.openai.com/api/docs).
