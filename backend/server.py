#!/usr/bin/env python3
import hashlib
import json
import math
import os
import socket
import secrets
import sqlite3
import ssl
import sys
import time
import traceback
from collections import defaultdict, deque
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


BACKEND_DIR = Path(__file__).resolve().parent
DATABASE_PATH = Path(os.environ.get("SILLAGE_CACHE_DB", BACKEND_DIR / "sillage-cache.sqlite3"))
CACHE_TTL_SECONDS = 30 * 24 * 60 * 60
MAX_REQUEST_BYTES = 16_384
RATE_LIMIT_REQUESTS = 12
RATE_LIMIT_WINDOW_SECONDS = 60
ALLOWED_THEMES = {
    "Préhistoire",
    "Petite histoire",
    "Architecture",
    "Récits étonnants",
}


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def load_local_environment() -> None:
    # Explicit process environment wins; .env.local overrides the shared .env template.
    for env_file in (BACKEND_DIR / ".env.local", BACKEND_DIR / ".env"):
        if not env_file.exists():
            continue
        for raw_line in env_file.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            name, value = line.split("=", 1)
            os.environ.setdefault(name.strip(), value.strip().strip("\"'"))


load_local_environment()
API_TOKEN = os.environ.get("SILLAGE_API_TOKEN", "").strip()
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "").strip()
OPENAI_MODEL = os.environ.get("OPENAI_MODEL", "").strip()
AI_PROVIDER = os.environ.get("SILLAGE_AI_PROVIDER", "openai").strip().lower()
AI_API_KEY = os.environ.get("SILLAGE_AI_API_KEY", OPENAI_API_KEY).strip()
AI_MODEL = os.environ.get("SILLAGE_AI_MODEL", OPENAI_MODEL).strip()
OPENAI_BASE_URL = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").strip().rstrip("/")
OPENAI_TTS_MODEL = os.environ.get("OPENAI_TTS_MODEL", "gpt-4o-mini-tts").strip()
OPENAI_TTS_VOICE = os.environ.get("OPENAI_TTS_VOICE", "alloy").strip()
HOST = os.environ.get("SILLAGE_HOST", "0.0.0.0")
PORT = int(os.environ.get("SILLAGE_PORT", "8787"))

if OPENAI_API_KEY and not OPENAI_MODEL:
    raise SystemExit("Set OPENAI_MODEL in backend/.env.local before enabling generation.")
if OPENAI_API_KEY and not API_TOKEN:
    raise SystemExit(
        "Set SILLAGE_API_TOKEN before enabling OpenAI: the API is reachable on the local network."
    )

VERIFY_TLS_CONTEXT = ssl.create_default_context()
VERIFY_PATHS = ssl.get_default_verify_paths()
if not (VERIFY_PATHS.cafile and Path(VERIFY_PATHS.cafile).is_file()):
    system_ca_bundle = Path("/etc/ssl/cert.pem")
    if system_ca_bundle.is_file():
        VERIFY_TLS_CONTEXT = ssl.create_default_context(cafile=str(system_ca_bundle))


def database_connection() -> sqlite3.Connection:
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS story_cache (
            cache_key TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL
        )
        """
    )
    connection.commit()
    return connection


def request_cache_key(
    latitude: float,
    longitude: float,
    theme: str,
    duration: int,
    language: str,
    settings: dict[str, str],
) -> tuple[str, float, float]:
    rounded_latitude = round(latitude, 3)
    rounded_longitude = round(longitude, 3)
    provider = f"{settings['provider']}:{settings['model']}:{settings['base_url']}"
    credential_fingerprint = hashlib.sha256(settings["key"].encode("utf-8")).hexdigest()
    identity = (
        f"{rounded_latitude:.3f}|{rounded_longitude:.3f}|"
        f"{theme}|{duration}|{language}|{provider}|{credential_fingerprint}"
    )
    return hashlib.sha256(identity.encode("utf-8")).hexdigest(), rounded_latitude, rounded_longitude


def validate_request(value: object) -> tuple[float, float, str, int, str]:
    if not isinstance(value, dict):
        raise ApiError(400, "invalid_request", "Expected a JSON object.")

    latitude = value.get("latitude")
    longitude = value.get("longitude")
    theme = value.get("theme")
    duration = value.get("duration")
    language = value.get("language", "fr")

    if (
        isinstance(latitude, bool)
        or not isinstance(latitude, (int, float))
        or not math.isfinite(latitude)
        or not -90 <= latitude <= 90
        or isinstance(longitude, bool)
        or not isinstance(longitude, (int, float))
        or not math.isfinite(longitude)
        or not -180 <= longitude <= 180
    ):
        raise ApiError(400, "invalid_location", "Valid latitude and longitude are required.")
    if not isinstance(theme, str) or theme not in ALLOWED_THEMES:
        raise ApiError(400, "invalid_theme", "Choose a supported story theme.")
    if isinstance(duration, bool) or not isinstance(duration, int) or duration not in (5, 20):
        raise ApiError(400, "invalid_duration", "Duration must be 5 or 20 minutes.")
    if not isinstance(language, str) or language not in ("fr", "en"):
        raise ApiError(400, "invalid_language", "Language must be fr or en.")

    return float(latitude), float(longitude), theme, duration, language


def fetch_json(url: str, *, timeout: int = 15, headers: dict[str, str] | None = None) -> dict:
    request_headers = {
        "Accept": "application/json",
        "User-Agent": "SillagePrototype/1.0 (local test build)",
    }
    if headers:
        request_headers.update(headers)
    request = Request(url, headers=request_headers)
    with urlopen(request, timeout=timeout, context=VERIFY_TLS_CONTEXT) as response:
        return json.loads(response.read().decode("utf-8"))


def fetch_wikipedia_sources(
    latitude: float,
    longitude: float,
    language: str,
) -> list[dict[str, str]]:
    wiki_host = "fr.wikipedia.org" if language == "fr" else "en.wikipedia.org"
    api_url = f"https://{wiki_host}/w/api.php"
    geosearch_query = urlencode(
        {
            "action": "query",
            "list": "geosearch",
            "gscoord": f"{latitude}|{longitude}",
            "gsradius": "10000",
            "gsnamespace": "0",
            "gslimit": "20",
            "format": "json",
        }
    )
    geosearch = fetch_json(f"{api_url}?{geosearch_query}")
    candidates = geosearch.get("query", {}).get("geosearch", [])
    page_ids = [str(item.get("pageid")) for item in candidates if item.get("pageid")]
    if not page_ids:
        return []

    pages_query = urlencode(
        {
            "action": "query",
            "pageids": "|".join(page_ids),
            "prop": "extracts|info",
            "exintro": "1",
            "explaintext": "1",
            "inprop": "url",
            "format": "json",
            "formatversion": "2",
        }
    )
    pages_result = fetch_json(f"{api_url}?{pages_query}")
    pages = {
        str(page.get("pageid")): page
        for page in pages_result.get("query", {}).get("pages", [])
    }

    sources: list[dict[str, str]] = []
    for candidate in candidates:
        page = pages.get(str(candidate.get("pageid")))
        if not page:
            continue
        extract = " ".join(str(page.get("extract", "")).split())
        if len(extract) < 280:
            continue
        sources.append(
            {
                "title": str(page.get("title", candidate.get("title", "Wikipédia"))),
                "url": str(page.get("fullurl", "")),
                "license": "CC BY-SA 4.0",
                "extract": extract[:3500],
            }
        )
        if len(sources) == 4:
            break
    return sources


def provider_settings(value: dict) -> dict[str, str]:
    """Resolve per-request testing overrides, otherwise use the server's .env defaults."""
    provider = str(value.get("aiProvider") or AI_PROVIDER).strip().lower()
    key = str(value.get("aiApiKey") or AI_API_KEY).strip()
    model = str(value.get("aiModel") or AI_MODEL).strip()
    base_url = str(value.get("aiBaseUrl") or OPENAI_BASE_URL).strip().rstrip("/")
    tts_model = str(value.get("ttsModel") or OPENAI_TTS_MODEL).strip()
    voice = str(value.get("ttsVoice") or OPENAI_TTS_VOICE).strip()
    allowed = {"openai", "openai-compatible", "mistral", "anthropic", "gemini"}
    if provider not in allowed:
        raise ApiError(400, "invalid_provider", "Unsupported AI provider.")
    for name, item, maximum in (("model", model, 160), ("voice", voice, 80), ("base URL", base_url, 500)):
        if len(item) > maximum:
            raise ApiError(400, "invalid_ai_settings", f"AI {name} is too long.")
    return {"provider": provider, "key": key, "model": model, "base_url": base_url,
            "tts_model": tts_model, "voice": voice}


def build_story_text(
    sources: list[dict[str, str]],
    theme: str,
    duration: int,
    language: str,
    settings: dict[str, str],
) -> tuple[str, bool]:
    if not settings["key"] or not settings["model"]:
        return sources[0]["extract"][:1800], False

    source_material = [
        {
            "reference": index,
            "title": source["title"],
            "url": source["url"],
            "facts": source["extract"],
        }
        for index, source in enumerate(sources, start=1)
    ]
    instructions = (
        "Tu écris un récit audio de découverte locale. Utilise exclusivement les faits des "
        "extraits fournis : n'ajoute aucune anecdote, date, causalité ou détail non sourcé. "
        "Ajoute [n] à la fin de chaque paragraphe factuel pour pointer vers la source n. "
        "Si les sources sont insuffisantes pour le thème demandé, dis-le clairement et reste "
        "factuel. N'invente jamais. Écris en français naturel, sans listes ni introduction "
        "de type assistant. Le texte est un brouillon expérimental, pas une publication validée."
    )
    if language == "en":
        instructions += " Write the narration in English."

    prompt = (f"Thème: {theme}\nDurée visée: {duration} minutes.\n"
              "Rédige un texte oral adapté au temps indiqué, sans dépasser les faits sourcés.\n"
              f"Sources:\n{json.dumps(source_material, ensure_ascii=False)}")
    provider = settings["provider"]
    if provider == "anthropic":
        url = "https://api.anthropic.com/v1/messages"
        body = {"model": settings["model"], "max_tokens": 3200,
                "system": instructions, "messages": [{"role": "user", "content": prompt}]}
        headers = {"x-api-key": settings["key"], "anthropic-version": "2023-06-01"}
    elif provider == "gemini":
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings['model']}:generateContent?key={settings['key']}"
        body = {"systemInstruction": {"parts": [{"text": instructions}]},
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"maxOutputTokens": 3200}}
        headers = {}
    else:
        url = ("https://api.mistral.ai/v1/chat/completions" if provider == "mistral" else
               f"{settings['base_url']}/chat/completions")
        body = {"model": settings["model"], "messages": [
            {"role": "system", "content": instructions}, {"role": "user", "content": prompt}],
            "max_tokens": 3200}
        headers = {"Authorization": f"Bearer {settings['key']}"}
    request = Request(url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                      headers={"Content-Type": "application/json", "Accept": "application/json", **headers},
                      method="POST")
    try:
        with urlopen(request, timeout=60, context=VERIFY_TLS_CONTEXT) as response:
            result = json.loads(response.read().decode("utf-8"))
    except (HTTPError, URLError, TimeoutError) as error:
        code = error.code if isinstance(error, HTTPError) else "connection"
        print(f"{provider} text API failed: {code}", file=sys.stderr)
        raise ApiError(502, "generation_failed", "The story provider could not generate a draft.") from error
    if provider == "anthropic":
        output = "\n".join(part.get("text", "") for part in result.get("content", []) if part.get("type") == "text")
    elif provider == "gemini":
        output = "\n".join(part.get("text", "") for part in result.get("candidates", [{}])[0].get("content", {}).get("parts", []))
    else:
        output = result.get("choices", [{}])[0].get("message", {}).get("content", "")
    output = output.strip()
    if len(output) < 40:
        raise ApiError(502, "empty_generation", "The story provider returned an empty draft.")
    return output[:18_000], True



def generate_speech(text: str, settings: dict[str, str]) -> str | None:
    """Generate optional MP3 audio; any TTS failure leaves text available for device TTS."""
    if not settings["key"] or settings["provider"] not in {"openai", "openai-compatible"}:
        return None
    body = {"model": settings["tts_model"], "input": text[:18_000],
            "voice": settings["voice"], "response_format": "mp3"}
    request = Request(f"{settings['base_url']}/audio/speech",
                      data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                      headers={"Authorization": f"Bearer {settings['key']}",
                               "Content-Type": "application/json", "Accept": "audio/mpeg"}, method="POST")
    try:
        with urlopen(request, timeout=90, context=VERIFY_TLS_CONTEXT) as response:
            import base64
            return base64.b64encode(response.read()).decode("ascii")
    except (HTTPError, URLError, TimeoutError, OSError) as error:
        print(f"{settings['provider']} TTS unavailable; app will use device speech: {error}", file=sys.stderr)
        return None

def create_story(
    latitude: float,
    longitude: float,
    theme: str,
    duration: int,
    language: str,
    settings: dict[str, str],
) -> dict:
    cache_key, rounded_latitude, rounded_longitude = request_cache_key(
        latitude, longitude, theme, duration, language, settings
    )
    now = int(time.time())
    with closing(database_connection()) as connection:
        row = connection.execute(
            "SELECT payload, created_at FROM story_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
    if row and now - row[1] < CACHE_TTL_SECONDS:
        cached_story = json.loads(row[0])
        cached_story["cached"] = True
        return cached_story

    try:
        sources = fetch_wikipedia_sources(rounded_latitude, rounded_longitude, language)
    except (HTTPError, URLError, TimeoutError) as error:
        raise ApiError(502, "sources_unavailable", "The source service is temporarily unavailable.") from error
    if not sources:
        raise ApiError(
            404,
            "no_sources",
            "No sufficiently detailed nearby Wikipedia source was found for this location.",
        )

    text, generated = build_story_text(sources, theme, duration, language, settings)
    payload = {
        "title": sources[0]["title"],
        "text": text,
        "sources": [
            {key: source[key] for key in ("title", "url", "license")}
            for source in sources
        ],
        "generated": generated,
        "cached": False,
        "notice": (
            "Brouillon IA expérimental, non vérifié par un éditeur."
            if generated
            else "Résumé direct d’un article Wikipédia, sans génération IA."
        ),
    }
    with closing(database_connection()) as connection:
        connection.execute(
            """
            INSERT OR REPLACE INTO story_cache (cache_key, payload, created_at)
            VALUES (?, ?, ?)
            """,
            (cache_key, json.dumps(payload, ensure_ascii=False), now),
        )
        connection.execute(
            "DELETE FROM story_cache WHERE created_at < ?",
            (now - CACHE_TTL_SECONDS,),
        )
        connection.commit()
    return payload


class SillageRequestHandler(BaseHTTPRequestHandler):
    rate_limits: dict[str, deque[float]] = defaultdict(deque)
    last_status = 200

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.last_status = status
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.end_headers()

    def do_GET(self) -> None:
        if self.path != "/api/health":
            self.send_json(404, {"error": "not_found", "message": "Endpoint not found."})
            return
        if not self.authorized():
            return
        self.send_json(
            200,
            {
                "ok": True,
                "generationConfigured": bool(OPENAI_API_KEY and OPENAI_MODEL),
                "sourceProvider": "Wikimedia",
            },
        )

    def do_POST(self) -> None:
        if self.path != "/api/stories/nearby":
            self.send_json(404, {"error": "not_found", "message": "Endpoint not found."})
            return
        if not self.authorized() or not self.within_rate_limit():
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"error": "invalid_content_length", "message": "Invalid request."})
            return
        if content_length <= 0 or content_length > MAX_REQUEST_BYTES:
            self.send_json(413, {"error": "invalid_body_size", "message": "Request body is too large or empty."})
            return

        try:
            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
            latitude, longitude, theme, duration, language = validate_request(payload)
            settings = provider_settings(payload)
            story = create_story(latitude, longitude, theme, duration, language, settings)
            story["audioBase64"] = generate_speech(story["text"], settings)
            self.send_json(200, story)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_json(400, {"error": "invalid_json", "message": "Request body must be valid UTF-8 JSON."})
        except ApiError as error:
            self.send_json(error.status, {"error": error.code, "message": error.message})
        except (HTTPError, URLError, TimeoutError):
            self.send_json(502, {"error": "upstream_unavailable", "message": "A source service is unavailable."})
        except Exception:
            traceback.print_exc()
            self.send_json(500, {"error": "internal_error", "message": "The story could not be prepared."})

    def authorized(self) -> bool:
        if not API_TOKEN:
            return True
        expected = f"Bearer {API_TOKEN}"
        if secrets.compare_digest(self.headers.get("Authorization", ""), expected):
            return True
        self.send_json(401, {"error": "unauthorized", "message": "A valid API token is required."})
        return False

    def within_rate_limit(self) -> bool:
        now = time.monotonic()
        client = self.client_address[0]
        requests = self.rate_limits[client]
        while requests and now - requests[0] > RATE_LIMIT_WINDOW_SECONDS:
            requests.popleft()
        if len(requests) >= RATE_LIMIT_REQUESTS:
            self.send_json(429, {"error": "rate_limited", "message": "Please wait before requesting another story."})
            return False
        requests.append(now)
        return True

    def log_message(self, format_string: str, *args: object) -> None:
        print(f"{self.command} {self.path} status={self.last_status}")


def lan_ipv4_addresses() -> list[str]:
    addresses: set[str] = set()
    try:
        for result in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            address = result[4][0]
            if not address.startswith("127."):
                addresses.add(address)
    except OSError:
        pass
    # A UDP connect discovers the interface selected for the default route without sending data.
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 9))
        address = probe.getsockname()[0]
        if not address.startswith("127."):
            addresses.add(address)
    except OSError:
        pass
    finally:
        probe.close()
    return sorted(addresses)


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), SillageRequestHandler)
    generation_status = f"enabled ({OPENAI_MODEL})" if OPENAI_API_KEY else "disabled (source-summary mode)"
    auth_status = "token required" if API_TOKEN else "no API token; trusted LAN only"
    print(f"Sillage API listening on {HOST}:{PORT}", flush=True)
    addresses = lan_ipv4_addresses()
    for address in addresses:
        print(f"LAN address: http://{address}:{PORT}", flush=True)
    if not addresses:
        print("LAN address: none detected; check the computer's network connection.", flush=True)
    print(f"Generation: {generation_status}; authentication: {auth_status}", flush=True)
    print(f"Shared story cache: {DATABASE_PATH}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Sillage API.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
