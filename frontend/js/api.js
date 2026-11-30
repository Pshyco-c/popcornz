/**
 * API client and input target parser for Popcorn backend.
 */

export function parseTargetInput(raw) {
  const value = (raw || "").trim();
  if (!value) return null;

  if (/^\d+$/.test(value)) {
    return {
      mediaType: "movie",
      id: Number(value),
      season: 1,
      episode: 1,
    };
  }

  try {
    const withScheme = value.includes("://") ? value : `https://${value}`;
    const url = new URL(withScheme);
    const looksLikeTarget =
      url.hostname.includes("themoviedb.org") ||
      /^(movie|tv)\/\d+/i.test(value);

    if (!looksLikeTarget) return null;

    const parts = url.pathname.split("/").filter(Boolean);
    for (let i = 0; i < parts.length; i += 1) {
      const seg = parts[i].toLowerCase();
      if (seg === "movie" && parts[i + 1] && /^\d+/.test(parts[i + 1])) {
        return {
          mediaType: "movie",
          id: Number.parseInt(parts[i + 1], 10),
          season: 1,
          episode: 1,
        };
      }
      if (seg === "tv" && parts[i + 1] && /^\d+/.test(parts[i + 1])) {
        const s = parts[i + 2] && /^\d+$/.test(parts[i + 2]) ? Number(parts[i + 2]) : 1;
        const e = parts[i + 3] && /^\d+$/.test(parts[i + 3]) ? Number(parts[i + 3]) : 1;
        return {
          mediaType: "tv",
          id: Number.parseInt(parts[i + 1], 10),
          season: s,
          episode: e,
        };
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function buildWatchUrl(item, { autoplay = false } = {}) {
  const base = `/watch/${encodeURIComponent(item.mediaType)}/${encodeURIComponent(item.id)}`;
  const params = new URLSearchParams();
  if (item.mediaType === "tv" && (item.season || item.episode)) {
    params.set("s", String(item.season || 1));
    params.set("e", String(item.episode || 1));
  }
  if (autoplay) params.set("autoplay", "1");
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

async function fetchJson(url, options = {}) {
  const resp = await fetch(url, options);
  let data = null;
  try {
    data = await resp.json();
  } catch {
    throw new Error(`Server returned HTTP ${resp.status}`);
  }
  if (!resp.ok || (data && data.ok === false)) {
    throw new Error((data && data.error) || `Request failed (HTTP ${resp.status})`);
  }
  return data;
}

export function getHealth() {
  return fetchJson("/api/health");
}

export function getHomeCatalog() {
  return fetchJson("/api/tmdb/home");
}

export function discoverTitles({ type = "movie", genre = "", company = "", sortBy = "popularity.desc", page = 1, signal } = {}) {
  const params = new URLSearchParams({ type, sort_by: sortBy, page: String(page) });
  if (genre) params.set("genre", String(genre));
  if (company) params.set("company", String(company));
  return fetchJson(`/api/tmdb/discover?${params.toString()}`, { signal });
}

export function searchTitles({ query, type = "multi", page = 1, signal } = {}) {
  const params = new URLSearchParams({ q: query, type, page: String(page) });
  return fetchJson(`/api/tmdb/search?${params.toString()}`, { signal });
}

export function getTitleDetails(mediaType, tmdbId, signal) {
  return fetchJson(`/api/tmdb/details/${encodeURIComponent(mediaType)}/${encodeURIComponent(tmdbId)}`, { signal });
}

export function getSeasonEpisodes(tmdbId, seasonNumber, signal) {
  return fetchJson(`/api/tmdb/tv/${encodeURIComponent(tmdbId)}/season/${encodeURIComponent(seasonNumber)}`, { signal });
}

export async function extractStreams({
  mediaType,
  id,
  season = 1,
  episode = 1,
  city = "auto",
  signal,
}) {
  const safeType = mediaType === "tv" ? "tv" : "movie";
  const params = new URLSearchParams({
    type: safeType,
    id: String(id),
    city,
  });
  if (safeType === "tv") {
    params.set("season", String(season));
    params.set("episode", String(episode));
  }
  const resp = await fetch(`/api/extract?${params.toString()}`, { signal });
  const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || `Stream unavailable (HTTP ${resp.status})`);
  }
  return data;
}
