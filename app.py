import base64
import hashlib
import json
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import quote, urljoin, urlparse

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from flask import Flask, Response, jsonify, request, send_from_directory, stream_with_context

try:
    from curl_cffi import requests as http_client
    USING_CURL_CFFI = True
except ImportError:
    import requests as http_client
    USING_CURL_CFFI = False

app = Flask(__name__)
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")


def load_env_file(path: str) -> None:
    """Load KEY=VALUE pairs from a local .env file without overriding process env."""
    if not os.path.isfile(path):
        return
    with open(path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key:
                os.environ.setdefault(key, val)


load_env_file(os.path.join(BASE_DIR, ".env"))

_raw_secret = os.environ.get("PROXY_SECRET", "").strip()
SECRET_KEY = (
    hashlib.sha256(_raw_secret.encode("utf-8")).digest()
    if _raw_secret
    else os.urandom(32)
)
AES = AESGCM(SECRET_KEY)

TMDB_API_KEY = os.environ.get("TMDB_API_KEY", "").strip()
if not TMDB_API_KEY:
    raise RuntimeError("TMDB_API_KEY is not configured. Set it in .env or environment variables.")

FALLBACK_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

DEFAULT_CITIES = [
    "miami", "boise", "paris", "vegas", "seattle", "atlanta", "dallas",
    "reno", "oakland", "phoenix", "portland", "austin", "tampa", "orlando",
    "boston", "denver", "munich", "berlin", "delhi", "cancun",
]

DEFAULT_ORIGIN = "https://www.vidy.st"
DEFAULT_REFERER = "https://www.vidy.st/"

TMDB_CACHE = {}
TMDB_API_CACHE = {}
TMDB_CACHE_LOCK = threading.Lock()
TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p"
COMPANY_CATEGORIES = {
    "vivamax": "149142|173083",
}


# ---------- Safe HTTP Helper ----------
def build_headers(extra: dict | None = None) -> dict:
    hdr = dict(extra or {})
    if not USING_CURL_CFFI:
        hdr.setdefault("User-Agent", FALLBACK_UA)
    return hdr


def http_request(method: str, url: str, retries: int = 1, timeout: int = 12, **kwargs):
    if USING_CURL_CFFI:
        kwargs.setdefault("impersonate", "chrome")

    last_err = None
    for attempt in range(retries + 1):
        try:
            return http_client.request(method, url, timeout=timeout, **kwargs)
        except Exception as exc:
            last_err = exc
            if attempt < retries:
                time.sleep(0.5)
    raise last_err


def read_preview(resp, max_bytes: int = 262144) -> bytes:
    buf = bytearray()
    try:
        for chunk in resp.iter_content(chunk_size=16384):
            if not chunk:
                continue
            buf.extend(chunk)
            if len(buf) >= max_bytes:
                break
    finally:
        resp.close()
    return bytes(buf)


# ---------- AES-256-GCM Token Helpers ----------
def encrypt_token(payload: dict) -> str:
    nonce = os.urandom(12)
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    ct = AES.encrypt(nonce, raw, None)
    return base64.urlsafe_b64encode(nonce + ct).rstrip(b"=").decode("ascii")


def decrypt_token(token: str) -> dict:
    padded = token + "=" * (-len(token) % 4)
    blob = base64.urlsafe_b64decode(padded.encode("ascii"))
    if len(blob) < 28:
        raise ValueError("Malformed token")
    nonce, ct = blob[:12], blob[12:]
    data = json.loads(AES.decrypt(nonce, ct, None).decode("utf-8"))
    if time.time() > data.get("e", 0):
        raise ValueError("Token expired")
    return data


# ---------- Input URL Parser ----------
def parse_input_url(raw: str) -> dict:
    raw = (raw or "").strip()
    if not raw:
        raise ValueError("Enter a vidy.st URL or TMDB ID")

    if raw.isdigit():
        return {"type": "movie", "id": raw, "season": "1", "episode": "1"}

    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    parts = [p for p in parsed.path.split("/") if p]

    for i, part in enumerate(parts):
        low = part.lower()
        if low == "movie" and i + 1 < len(parts) and parts[i + 1].isdigit():
            return {"type": "movie", "id": parts[i + 1], "season": "1", "episode": "1"}
        if low == "tv" and i + 1 < len(parts) and parts[i + 1].isdigit():
            s = parts[i + 2] if i + 2 < len(parts) and parts[i + 2].isdigit() else "1"
            e = parts[i + 3] if i + 3 < len(parts) and parts[i + 3].isdigit() else "1"
            return {"type": "tv", "id": parts[i + 1], "season": s, "episode": e}

    raise ValueError("Unsupported URL format. Example: https://www.vidy.st/movie/315162")


# ---------- TMDB Metadata Fetcher ----------
def fetch_tmdb_meta(media_type: str, tmdb_id: str) -> dict:
    cache_key = f"{media_type}:{tmdb_id}"
    if cache_key in TMDB_CACHE:
        return TMDB_CACHE[cache_key]

    url = (
        f"https://api.themoviedb.org/3/{media_type}/{tmdb_id}"
        f"?api_key={TMDB_API_KEY}&append_to_response=external_ids"
    )
    resp = http_request("GET", url, retries=1, timeout=10, headers=build_headers())
    if resp.status_code != 200:
        raise RuntimeError(f"TMDB lookup failed (HTTP {resp.status_code})")

    data = resp.json()
    title = data.get("title") or data.get("name") or ""
    date_str = data.get("release_date") or data.get("first_air_date") or ""
    year = date_str[:4] if len(date_str) >= 4 else ""
    imdb_id = data.get("imdb_id") or (data.get("external_ids") or {}).get("imdb_id") or ""
    poster = (
        f"https://image.tmdb.org/t/p/w780{data['backdrop_path']}"
        if data.get("backdrop_path")
        else ""
    )

    if not title:
        raise RuntimeError("TMDB response had no title")

    meta = {"title": title, "year": year, "imdb_id": imdb_id, "poster": poster}
    TMDB_CACHE[cache_key] = meta
    return meta


# ---------- TMDB Catalog & Browse Helpers ----------
def tmdb_image(path: str | None, size: str) -> str:
    return f"{TMDB_IMAGE_BASE}/{size}{path}" if path else ""


def tmdb_get(endpoint: str, params: dict | None = None, ttl: int = 900) -> dict:
    """Fetch JSON from TMDB v3 API with short-lived in-memory caching."""
    query = dict(params or {})
    cache_key = (endpoint, tuple(sorted((k, str(v)) for k, v in query.items())))
    now = time.time()

    with TMDB_CACHE_LOCK:
        cached = TMDB_API_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return cached[1]

    query["api_key"] = TMDB_API_KEY
    qs = "&".join(f"{quote(str(k))}={quote(str(v))}" for k, v in query.items() if v is not None and v != "")
    url = f"https://api.themoviedb.org/3{endpoint}?{qs}"
    resp = http_request("GET", url, retries=1, timeout=10, headers=build_headers())
    if resp.status_code != 200:
        raise RuntimeError(f"TMDB lookup failed (HTTP {resp.status_code})")

    data = resp.json()
    with TMDB_CACHE_LOCK:
        if len(TMDB_API_CACHE) > 400:
            TMDB_API_CACHE.clear()
        TMDB_API_CACHE[cache_key] = (now + ttl, data)
    return data


def normalize_tmdb_card(item: dict, fallback_type: str = "") -> dict | None:
    """Normalize a TMDB movie or TV summary object into a uniform card payload."""
    media_type = item.get("media_type") or fallback_type
    if media_type not in ("movie", "tv"):
        return None
    title = item.get("title") or item.get("name") or ""
    if not title:
        return None
    date_str = item.get("release_date") or item.get("first_air_date") or ""
    return {
        "id": item.get("id"),
        "mediaType": media_type,
        "title": title,
        "overview": item.get("overview") or "",
        "releaseDate": date_str,
        "year": date_str[:4] if len(date_str) >= 4 else "",
        "rating": round(float(item.get("vote_average") or 0), 1),
        "voteCount": item.get("vote_count") or 0,
        "genreIds": item.get("genre_ids") or [],
        "posterPath": item.get("poster_path") or "",
        "backdropPath": item.get("backdrop_path") or "",
        "posterUrl": tmdb_image(item.get("poster_path"), "w500"),
        "posterUrlSmall": tmdb_image(item.get("poster_path"), "w342"),
        "backdropUrl": tmdb_image(item.get("backdrop_path"), "w1280"),
        "backdropUrlSmall": tmdb_image(item.get("backdrop_path"), "w780"),
    }


def normalize_tmdb_list(results: list[dict], fallback_type: str = "", limit: int = 20) -> list[dict]:
    items = []
    for raw in results or []:
        card = normalize_tmdb_card(raw, fallback_type=fallback_type)
        if card and (card["posterPath"] or card["backdropPath"]):
            items.append(card)
        if len(items) >= limit:
            break
    return items


# ---------- Stream & Child-Level Header Auto-Probe ----------
def first_child_playlist(master_text: str, base_url: str) -> str | None:
    lines = master_text.splitlines()
    expect_uri = False
    for line in lines:
        s = line.strip()
        if not s:
            continue
        if s.upper().startswith("#EXT-X-STREAM-INF"):
            expect_uri = True
            continue
        if expect_uri and not s.startswith("#"):
            return urljoin(base_url, s)
    return None


def verify_child_playlist(child_url: str, hdr: dict) -> bool:
    for test_hdr in (hdr, {}):
        try:
            r = http_request(
                "GET",
                child_url,
                retries=0,
                timeout=7,
                headers=build_headers(test_hdr),
                stream=True,
            )
            status = r.status_code
            preview = read_preview(r, max_bytes=4096) if status == 200 else (r.close() or b"")
            if status == 200 and preview.lstrip().startswith(b"#EXTM3U"):
                return True
        except Exception:
            continue
    return False


def probe_stream_headers(stream_url: str, preferred_origin: str, preferred_referer: str):
    candidates = []
    if preferred_referer:
        candidates.append({"Origin": preferred_origin, "Referer": preferred_referer})
    candidates.extend([
        {"Origin": "https://www.vidy.st", "Referer": "https://www.vidy.st/"},
        {"Origin": "https://www.movy.bz", "Referer": "https://www.movy.bz/"},
        {},
    ])

    seen = set()
    for hdr in candidates:
        sig = (hdr.get("Origin", ""), hdr.get("Referer", ""))
        if sig in seen:
            continue
        seen.add(sig)

        try:
            r = http_request(
                "GET",
                stream_url,
                retries=0,
                timeout=8,
                headers=build_headers(hdr),
                stream=True,
            )
            status = r.status_code
            ct = (r.headers.get("Content-Type") or "").lower()
            final_url = str(getattr(r, "url", "") or stream_url)

            if status not in (200, 206):
                r.close()
                continue

            if "video/mp4" in ct or urlparse(final_url).path.lower().endswith(".mp4"):
                r.close()
                return True, hdr, "mp4", None

            preview = read_preview(r, max_bytes=262144)
            text = preview.decode("utf-8", errors="replace")
            if not text.lstrip().startswith("#EXTM3U"):
                continue

            child_url = first_child_playlist(text, final_url)
            if child_url and not verify_child_playlist(child_url, hdr):
                continue

            return True, hdr, "hls", {"text": text, "base_url": final_url}
        except Exception:
            continue

    return False, {"Origin": preferred_origin, "Referer": preferred_referer}, "hls", None


def parse_master_m3u8(text: str, master_url: str, headers: dict, exp: int) -> list[dict]:
    """Extract sorted quality variants from a master M3U8 playlist as encrypted /api/media tokens."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    qualities = []
    seen = set()

    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.upper().startswith("#EXT-X-STREAM-INF:"):
            i += 1
            continue

        res_match = re.search(r"RESOLUTION=(\d+)x(\d+)", line, re.IGNORECASE)
        bw_match = re.search(r"BANDWIDTH=(\d+)", line, re.IGNORECASE)

        width = int(res_match.group(1)) if res_match else 0
        height = int(res_match.group(2)) if res_match else 0
        bandwidth = int(bw_match.group(1)) if bw_match else 0

        next_line = ""
        for j in range(i + 1, len(lines)):
            if not lines[j].startswith("#"):
                next_line = lines[j]
                i = j
                break

        if next_line:
            full_url = urljoin(master_url, next_line)
            if full_url not in seen:
                seen.add(full_url)
                label = f"{height}p" if height else (f"{round(bandwidth / 1000)} kbps" if bandwidth else "Stream")
                tok = encrypt_token({"u": full_url, "h": headers, "e": exp})
                qualities.append({
                    "label": label,
                    "width": width,
                    "height": height,
                    "bandwidth": bandwidth,
                    "stream": f"/api/media?t={tok}",
                })
        i += 1

    qualities.sort(key=lambda q: (q["height"], q["bandwidth"]), reverse=True)
    return qualities


# ---------- HLS Playlist Rewriter ----------
def rewrite_m3u8(text: str, base_url: str, headers: dict, exp: int) -> str:
    out = []
    uri_re = re.compile(r'URI="([^"]+)"', re.IGNORECASE)

    def repl_uri(match):
        abs_url = urljoin(base_url, match.group(1))
        tok = encrypt_token({"u": abs_url, "h": headers, "e": exp})
        return f'URI="/api/media?t={tok}"'

    for line in text.splitlines():
        s = line.strip()
        if not s:
            out.append(line)
            continue
        if s.startswith("#"):
            out.append(uri_re.sub(repl_uri, line) if "uri=" in s.lower() else line)
            continue
        abs_url = urljoin(base_url, s)
        tok = encrypt_token({"u": abs_url, "h": headers, "e": exp})
        out.append(f"/api/media?t={tok}")

    return "\n".join(out) + "\n"


# ---------- Routes ----------
@app.after_request
def add_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    return response


@app.route("/")
def index():
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.route("/watch/<media_type>/<int:tmdb_id>")
def watch_page(media_type, tmdb_id):
    if media_type not in ("movie", "tv"):
        return Response("Not found", status=404)
    return send_from_directory(FRONTEND_DIR, "watch.html")


@app.route("/favicon.ico")
def favicon():
    return send_from_directory(FRONTEND_DIR, "favicon.ico", mimetype="image/vnd.microsoft.icon")


@app.route("/assets/<path:filename>")
def frontend_assets(filename):
    return send_from_directory(FRONTEND_DIR, filename)


@app.route("/api/health")
def api_health():
    return jsonify(
        ok=True,
        servers=[{"id": c, "label": c.capitalize()} for c in DEFAULT_CITIES],
    )


@app.route("/api/tmdb/home")
def api_tmdb_home():
    endpoints = {
        "trending": ("/trending/all/week", {}, ""),
        "nowPlaying": ("/movie/now_playing", {"page": 1}, "movie"),
        "topRated": ("/movie/top_rated", {"page": 1}, "movie"),
        "popularTv": ("/tv/popular", {"page": 1}, "tv"),
        "vivamax": ("/discover/movie", {"with_companies": COMPANY_CATEGORIES["vivamax"], "sort_by": "popularity.desc", "page": 1}, "movie"),
        "movieGenres": ("/genre/movie/list", {}, ""),
        "tvGenres": ("/genre/tv/list", {}, ""),
    }
    raw_results = {}
    errors = []

    with ThreadPoolExecutor(max_workers=len(endpoints)) as pool:
        future_map = {
            pool.submit(tmdb_get, ep, params, 1800): key
            for key, (ep, params, _) in endpoints.items()
        }
        for fut in as_completed(future_map):
            key = future_map[fut]
            try:
                raw_results[key] = fut.result()
            except Exception as exc:
                errors.append(f"{key}: {exc}")

    if not raw_results:
        return jsonify(ok=False, error="Catalog service temporarily unavailable"), 502

    trending = normalize_tmdb_list((raw_results.get("trending") or {}).get("results"), limit=20)
    return jsonify(
        ok=True,
        spotlight=[item for item in trending if item["backdropPath"]][:5],
        trending=trending,
        nowPlaying=normalize_tmdb_list((raw_results.get("nowPlaying") or {}).get("results"), "movie", 20),
        topRated=normalize_tmdb_list((raw_results.get("topRated") or {}).get("results"), "movie", 20),
        popularTv=normalize_tmdb_list((raw_results.get("popularTv") or {}).get("results"), "tv", 20),
        vivamax=normalize_tmdb_list((raw_results.get("vivamax") or {}).get("results"), "movie", 20),
        genres={
            "movie": (raw_results.get("movieGenres") or {}).get("genres") or [],
            "tv": (raw_results.get("tvGenres") or {}).get("genres") or [],
        },
    )


@app.route("/api/tmdb/discover")
def api_tmdb_discover():
    media_type = (request.args.get("type") or "movie").strip().lower()
    if media_type not in ("movie", "tv"):
        return jsonify(ok=False, error="Invalid media type"), 400

    genre = (request.args.get("genre") or "").strip()
    company = (request.args.get("company") or "").strip().lower()
    if company and company not in COMPANY_CATEGORIES:
        return jsonify(ok=False, error="Invalid category"), 400

    sort_by = (request.args.get("sort_by") or "popularity.desc").strip()
    allowed_sorts = {
        "popularity.desc",
        "vote_average.desc",
        "primary_release_date.desc",
        "first_air_date.desc",
    }
    if sort_by not in allowed_sorts:
        sort_by = "popularity.desc"
    if media_type == "tv" and sort_by == "primary_release_date.desc":
        sort_by = "first_air_date.desc"
    if media_type == "movie" and sort_by == "first_air_date.desc":
        sort_by = "primary_release_date.desc"

    try:
        page = max(1, min(20, int(request.args.get("page") or 1)))
    except ValueError:
        page = 1

    params = {"page": page, "sort_by": sort_by, "include_adult": "false"}
    if genre:
        params["with_genres"] = genre
    if company:
        params["with_companies"] = COMPANY_CATEGORIES[company]
    if sort_by == "vote_average.desc":
        params["vote_count.gte"] = 2 if company else 120

    try:
        data = tmdb_get(f"/discover/{media_type}", params, ttl=900)
        return jsonify(
            ok=True,
            page=data.get("page", page),
            totalPages=min(int(data.get("total_pages") or 1), 500),
            results=normalize_tmdb_list(data.get("results"), fallback_type=media_type, limit=20),
        )
    except Exception:
        return jsonify(ok=False, error="Catalog lookup failed"), 502


@app.route("/api/tmdb/search")
def api_tmdb_search():
    query = (request.args.get("q") or "").strip()
    if not query:
        return jsonify(ok=True, page=1, totalPages=1, results=[])

    media_type = (request.args.get("type") or "multi").strip().lower()
    if media_type not in ("multi", "movie", "tv"):
        media_type = "multi"

    try:
        page = max(1, min(20, int(request.args.get("page") or 1)))
    except ValueError:
        page = 1

    try:
        data = tmdb_get(
            f"/search/{media_type}",
            {"query": query, "page": page, "include_adult": "false"},
            ttl=600,
        )
        fallback = "" if media_type == "multi" else media_type
        return jsonify(
            ok=True,
            page=data.get("page", page),
            totalPages=min(int(data.get("total_pages") or 1), 500),
            results=normalize_tmdb_list(data.get("results"), fallback_type=fallback, limit=20),
        )
    except Exception:
        return jsonify(ok=False, error="Search lookup failed"), 502


@app.route("/api/tmdb/details/<media_type>/<int:tmdb_id>")
def api_tmdb_details(media_type, tmdb_id):
    if media_type not in ("movie", "tv"):
        return jsonify(ok=False, error="Unsupported media type"), 400

    try:
        data = tmdb_get(
            f"/{media_type}/{tmdb_id}",
            {"append_to_response": "credits,videos,recommendations,external_ids"},
            ttl=1800,
        )
    except Exception:
        return jsonify(ok=False, error="Details lookup failed"), 502

    title = data.get("title") or data.get("name") or ""
    date_str = data.get("release_date") or data.get("first_air_date") or ""
    runtime = data.get("runtime")
    if not runtime and isinstance(data.get("episode_run_time"), list) and data["episode_run_time"]:
        runtime = data["episode_run_time"][0]

    videos = (data.get("videos") or {}).get("results") or []
    trailer = next(
        (
            v for v in videos
            if v.get("site") == "YouTube" and v.get("type") in ("Trailer", "Teaser") and v.get("key")
        ),
        None,
    )

    cast = [
        {
            "id": p.get("id"),
            "name": p.get("name"),
            "character": p.get("character") or "",
            "profileUrl": tmdb_image(p.get("profile_path"), "w185"),
        }
        for p in ((data.get("credits") or {}).get("cast") or [])[:12]
        if p.get("name")
    ]

    seasons = [
        {
            "seasonNumber": s.get("season_number"),
            "name": s.get("name") or f"Season {s.get('season_number')}",
            "episodeCount": s.get("episode_count") or 0,
            "airDate": s.get("air_date") or "",
            "posterUrl": tmdb_image(s.get("poster_path"), "w342"),
        }
        for s in (data.get("seasons") or [])
        if (s.get("season_number") or 0) > 0
    ]

    recs = normalize_tmdb_list(
        (data.get("recommendations") or {}).get("results"),
        fallback_type=media_type,
        limit=12,
    )

    return jsonify(
        ok=True,
        item={
            "id": data.get("id"),
            "mediaType": media_type,
            "title": title,
            "tagline": data.get("tagline") or "",
            "overview": data.get("overview") or "",
            "releaseDate": date_str,
            "year": date_str[:4] if len(date_str) >= 4 else "",
            "runtime": runtime or 0,
            "status": data.get("status") or "",
            "rating": round(float(data.get("vote_average") or 0), 1),
            "voteCount": data.get("vote_count") or 0,
            "genres": data.get("genres") or [],
            "posterUrl": tmdb_image(data.get("poster_path"), "w500"),
            "backdropUrl": tmdb_image(data.get("backdrop_path"), "w1280"),
            "imdbId": data.get("imdb_id") or (data.get("external_ids") or {}).get("imdb_id") or "",
            "numberOfSeasons": data.get("number_of_seasons") or len(seasons),
            "numberOfEpisodes": data.get("number_of_episodes") or 0,
            "seasons": seasons,
            "cast": cast,
            "trailerKey": trailer.get("key") if trailer else "",
            "recommendations": recs,
        },
    )


@app.route("/api/tmdb/tv/<int:tmdb_id>/season/<int:season_num>")
def api_tmdb_season(tmdb_id, season_num):
    try:
        data = tmdb_get(f"/tv/{tmdb_id}/season/{season_num}", ttl=1800)
    except Exception:
        return jsonify(ok=False, error="Season lookup failed"), 502

    episodes = [
        {
            "episodeNumber": ep.get("episode_number"),
            "name": ep.get("name") or f"Episode {ep.get('episode_number')}",
            "overview": ep.get("overview") or "",
            "airDate": ep.get("air_date") or "",
            "runtime": ep.get("runtime") or 0,
            "rating": round(float(ep.get("vote_average") or 0), 1),
            "stillUrl": tmdb_image(ep.get("still_path"), "w500"),
        }
        for ep in (data.get("episodes") or [])
    ]
    return jsonify(
        ok=True,
        seasonNumber=data.get("season_number", season_num),
        name=data.get("name") or f"Season {season_num}",
        episodes=episodes,
    )


@app.route("/api/extract")
def api_extract():
    raw_url = request.args.get("url", "")
    req_city = (request.args.get("city") or "auto").strip().lower()
    if req_city != "auto" and req_city not in DEFAULT_CITIES:
        return jsonify(ok=False, error="Invalid server selection"), 400

    # 1. Parse URL
    try:
        parsed = parse_input_url(raw_url)
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400

    tmdb_id = parsed["id"]
    media_type = parsed["type"]
    season = parsed["season"]
    episode = parsed["episode"]

    # 2. Fetch TMDB Metadata
    try:
        meta = fetch_tmdb_meta(media_type, tmdb_id)
        title = meta["title"]
        year = meta["year"]
        imdb_id = meta["imdb_id"]
        poster = meta["poster"]
    except Exception:
        return jsonify(ok=False, error="Unable to resolve title metadata"), 502

    # 3. Fetch Seed
    api_headers = build_headers({"Origin": DEFAULT_ORIGIN, "Referer": DEFAULT_REFERER})
    try:
        r_seed = http_request(
            "GET",
            f"https://api.wecollege.net/seed?mediaId={tmdb_id}",
            retries=1,
            timeout=12,
            headers=api_headers,
        )
    except Exception:
        return jsonify(ok=False, error="Stream provider temporarily unreachable"), 502

    if r_seed.status_code != 200:
        return jsonify(ok=False, error="Stream provider unavailable right now"), 502

    try:
        seed = (r_seed.json() or {}).get("seed")
    except Exception:
        seed = None

    if not seed:
        return jsonify(ok=False, error="No stream sources available for this title"), 502

    # 4. Scan Cities in Parallel
    cities = DEFAULT_CITIES if req_city == "auto" else [req_city]
    exp = int(time.time()) + 3600
    double_title = quote(quote(title, safe=""), safe="")

    qs = (
        f"title={double_title}&mediaType={media_type}&year={quote(year, safe='')}"
        f"&totalSeasons=&seasonId={season}&episodeId={episode}&tmdbId={tmdb_id}"
        f"&imdbId={quote(imdb_id, safe='')}&enc=2&seed={quote(seed, safe='')}"
    )

    def try_city(city: str):
        city_headers = build_headers({"Origin": DEFAULT_ORIGIN, "Referer": DEFAULT_REFERER})

        try:
            r_src = http_request(
                "GET",
                f"https://api.wecollege.net/{city}/sources?{qs}",
                retries=0,
                timeout=10,
                headers=city_headers,
            )
            if r_src.status_code != 200 or not (r_src.text or "").strip():
                return None

            r_dec = http_request(
                "POST",
                "https://enc-dec.app/api/dec-videasy",
                retries=1,
                timeout=12,
                headers=build_headers({"Content-Type": "application/json"}),
                json={"text": r_src.text.strip(), "id": tmdb_id, "seed": seed},
            )
            dec_json = r_dec.json()
            if not isinstance(dec_json, dict) or dec_json.get("status") != 200:
                return None

            raw_sources = [
                s for s in ((dec_json.get("result") or {}).get("sources") or [])
                if isinstance(s, dict) and isinstance(s.get("url"), str) and s["url"].startswith("http")
            ]
            if not raw_sources:
                return None

            playable = []
            for idx, src in enumerate(raw_sources):
                src_url = src["url"]
                quality = src.get("quality") or f"Source {idx + 1}"
                ok_probe, chosen_headers, media_kind, playlist_info = probe_stream_headers(
                    src_url, DEFAULT_ORIGIN, DEFAULT_REFERER
                )
                if ok_probe:
                    tok = encrypt_token({"u": src_url, "h": chosen_headers, "e": exp})
                    variants = (
                        parse_master_m3u8(
                            playlist_info["text"],
                            playlist_info["base_url"],
                            chosen_headers,
                            exp,
                        )
                        if media_kind == "hls" and playlist_info
                        else []
                    )
                    playable.append({
                        "quality": quality,
                        "media": media_kind,
                        "stream": f"/api/media?t={tok}",
                        "variants": variants,
                    })

            if playable:
                return {"city": city, "sources": playable}

            return None
        except Exception:
            return None

    pool = ThreadPoolExecutor(max_workers=min(6, len(cities)))
    try:
        futures = [pool.submit(try_city, c) for c in cities]
        for fut in as_completed(futures):
            result = fut.result()
            if result:
                return jsonify(
                    ok=True,
                    title=title,
                    year=year,
                    poster=poster,
                    server=result["city"],
                    expiresAt=exp,
                    sources=result["sources"],
                )
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    return jsonify(
        ok=False,
        error="No playable stream found on the selected server. Try switching servers.",
    ), 502


@app.route("/api/media")
def api_media():
    token = request.args.get("t", "")
    if not token:
        return Response("Missing stream token", status=400)

    try:
        payload = decrypt_token(token)
    except Exception:
        return Response("Invalid or expired stream token", status=403)

    target_url = payload["u"]
    custom_headers = payload.get("h") or {}
    exp = payload["e"]

    req_headers = build_headers(custom_headers)
    if "Range" in request.headers:
        req_headers["Range"] = request.headers["Range"]

    try:
        upstream = http_request(
            "GET",
            target_url,
            retries=1,
            timeout=20,
            headers=req_headers,
            stream=True,
        )
    except Exception:
        return Response("Stream source unavailable", status=502)

    if upstream.status_code == 403 and custom_headers:
        upstream.close()
        fallback_headers = build_headers()
        if "Range" in request.headers:
            fallback_headers["Range"] = request.headers["Range"]
        try:
            upstream = http_request(
                "GET",
                target_url,
                retries=0,
                timeout=20,
                headers=fallback_headers,
                stream=True,
            )
            if upstream.status_code < 400:
                custom_headers = {}
        except Exception:
            return Response("Stream source unavailable", status=502)

    final_url = str(getattr(upstream, "url", "") or target_url)

    if upstream.status_code >= 400:
        upstream.close()
        return Response("Stream source unavailable", status=502)

    ct = (upstream.headers.get("Content-Type") or "").lower()
    path = urlparse(final_url).path.lower()
    likely_playlist = "mpegurl" in ct or path.endswith(".m3u8")

    iterator = upstream.iter_content(chunk_size=65536)
    try:
        first_chunk = next(iterator, b"")
    except Exception:
        upstream.close()
        return Response("Stream read failed", status=502)

    if likely_playlist or first_chunk.lstrip().startswith(b"#EXTM3U"):
        buf = bytearray(first_chunk)
        max_playlist_bytes = 5 * 1024 * 1024
        try:
            for chunk in iterator:
                buf.extend(chunk)
                if len(buf) > max_playlist_bytes:
                    break
        finally:
            upstream.close()

        text = buf.decode("utf-8", errors="replace")
        if text.lstrip().startswith("#EXTM3U"):
            rewritten = rewrite_m3u8(text, final_url, custom_headers, exp)
            return Response(
                rewritten,
                status=200,
                mimetype="application/vnd.apple.mpegurl",
                headers={"Cache-Control": "no-store"},
            )
        return Response(bytes(buf), status=200, content_type=ct or "application/octet-stream")

    out_headers = {"Cache-Control": "private, max-age=3600"}
    for h in ("Content-Length", "Content-Range", "Accept-Ranges"):
        if h in upstream.headers:
            out_headers[h] = upstream.headers[h]

    def generate():
        try:
            if first_chunk:
                yield first_chunk
            for chunk in iterator:
                if chunk:
                    yield chunk
        finally:
            upstream.close()

    return Response(
        stream_with_context(generate()),
        status=upstream.status_code,
        content_type=upstream.headers.get("Content-Type") or "video/mp2t",
        headers=out_headers,
    )


if __name__ == "__main__":
    host = os.environ.get("FLASK_HOST", "127.0.0.1")
    port = int(os.environ.get("FLASK_PORT", "5000"))
    debug = os.environ.get("FLASK_DEBUG", "0") == "1"
    print(f"Starting Popcorn server on http://{host}:{port}")
    app.run(host=host, port=port, debug=debug, threaded=True)