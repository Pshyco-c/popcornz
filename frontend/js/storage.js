/**
 * Client-side persistence for Watchlist ("My List") and Continue Watching.
 */

const WATCHLIST_KEY = "vidistream:watchlist:v1";
const HISTORY_KEY = "vidistream:history:v1";

function safeMediaUrl(raw) {
  if (typeof raw !== "string") return "";
  const val = raw.trim();
  if (val.startsWith("https://image.tmdb.org/") || val.startsWith("/assets/")) return val;
  return "";
}

function sanitizeStoredItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const mediaType = raw.mediaType === "tv" ? "tv" : (raw.mediaType === "movie" ? "movie" : "");
  const id = Number(raw.id);
  if (!mediaType || !Number.isInteger(id) || id <= 0) return null;
  return {
    ...raw,
    id,
    mediaType,
    title: typeof raw.title === "string" ? raw.title : "Untitled",
    year: typeof raw.year === "string" ? raw.year : "",
    rating: Number.isFinite(Number(raw.rating)) ? Number(raw.rating) : 0,
    posterPath: typeof raw.posterPath === "string" ? raw.posterPath : "",
    posterUrl: safeMediaUrl(raw.posterUrl),
    posterUrlSmall: safeMediaUrl(raw.posterUrlSmall) || safeMediaUrl(raw.posterUrl),
    backdropUrl: safeMediaUrl(raw.backdropUrl),
  };
}

function readList(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(sanitizeStoredItem).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function writeList(key, items) {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function compactItem(item) {
  return {
    id: item.id,
    mediaType: item.mediaType,
    title: item.title,
    year: item.year || "",
    rating: item.rating || 0,
    posterPath: item.posterPath || "",
    posterUrl: item.posterUrl || "",
    posterUrlSmall: item.posterUrlSmall || item.posterUrl || "",
    backdropUrl: item.backdropUrl || "",
  };
}

export function getWatchlist() {
  return readList(WATCHLIST_KEY);
}

export function isInWatchlist(mediaType, id) {
  return getWatchlist().some((entry) => entry.mediaType === mediaType && Number(entry.id) === Number(id));
}

export function toggleWatchlist(item) {
  const list = getWatchlist();
  const idx = list.findIndex((entry) => entry.mediaType === item.mediaType && Number(entry.id) === Number(item.id));
  let added = false;
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.unshift(compactItem(item));
    added = true;
  }
  writeList(WATCHLIST_KEY, list.slice(0, 100));
  return added;
}

export function getHistory() {
  return readList(HISTORY_KEY);
}

export function recordPlayback(item, { season = 1, episode = 1 } = {}) {
  const list = getHistory().filter(
    (entry) => !(entry.mediaType === item.mediaType && Number(entry.id) === Number(item.id))
  );
  list.unshift({
    ...compactItem(item),
    season,
    episode,
    updatedAt: Date.now(),
  });
  writeList(HISTORY_KEY, list.slice(0, 24));
}

export function clearHistory() {
  writeList(HISTORY_KEY, []);
}
