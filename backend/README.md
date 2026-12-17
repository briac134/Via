# Sillage local API

The Python standard-library server provides a phone-accessible story endpoint and a shared
SQLite cache. It uses no ChatGPT OAuth and has no API key in the mobile client.

## Run on a trusted local network

1. Put the phone and computer on the same trusted Wi-Fi.
2. Optionally copy `.env.example` to `.env` in this directory and set `SILLAGE_API_TOKEN`.
   The API key and model are optional; set `OPENAI_API_KEY` and `OPENAI_MODEL` only to enable
   unreviewed AI draft generation. Never put the OpenAI key in the app.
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
- With `OPENAI_API_KEY`, `OPENAI_MODEL`, and `SILLAGE_API_TOKEN` set in `.env`, the API uses
  the OpenAI Responses API to create an **unreviewed draft** constrained to those extracts.
  This is not a zero-hallucination guarantee or an editorial publication pipeline.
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
  and `language`; returns a text draft and source links.

The model name and API endpoint follow the
[OpenAI Responses API documentation](https://developers.openai.com/api/docs).
