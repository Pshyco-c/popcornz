/**
 * Client-side persistence for Watchlist ("My List") and Continue Watching.
 */

const WATCHLIST_KEY = "vidistream:watchlist:v1";
const HISTORY_KEY = "vidistream:history:v1";

function readList(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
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
