/**
 * Dedicated Watch Page controller (/watch/<mediaType>/<tmdbId>).
 */

import {
  buildWatchUrl,
  getHealth,
  getSeasonEpisodes,
  getTitleDetails,
  parseTargetInput,
} from "./api.js";
import { CustomCinemaPlayer } from "./player.js";
import { isInWatchlist, toggleWatchlist } from "./storage.js";
import {
  createEl,
  createStarSvg,
  initFadeScrollers,
  initResponsiveNavbar,
  renderShelfCards,
} from "./ui.js";

const FALLBACK_POSTER = "/assets/poster-fallback.svg";

function parseWatchRoute() {
  const parts = location.pathname.split("/").filter(Boolean);
  const mediaType = parts[1] === "tv" ? "tv" : "movie";
  const id = Number.parseInt(parts[2] || "0", 10);
  const qs = new URLSearchParams(location.search);
  const season = Math.max(1, Number.parseInt(qs.get("s") || "1", 10) || 1);
  const episode = Math.max(1, Number.parseInt(qs.get("e") || "1", 10) || 1);
  const autoplay = qs.get("autoplay") === "1";
  return { mediaType, id, season, episode, autoplay };
}

const route = parseWatchRoute();

const state = {
  detail: null,
  season: route.season,
  episode: route.episode,
  seasonAbort: null,
};

const els = {
  header: document.getElementById("site-header"),
  menu: document.getElementById("site-menu"),
  searchForm: document.getElementById("search-form"),
  searchInput: document.getElementById("search-input"),

  backdropImg: document.getElementById("watch-backdrop-img"),
  posterImg: document.getElementById("watch-poster-img"),
  title: document.getElementById("watch-title"),
  tagline: document.getElementById("watch-tagline"),
  metaRow: document.getElementById("watch-meta-row"),
  genres: document.getElementById("watch-genres"),
  overview: document.getElementById("watch-overview"),
  trailerBtn: document.getElementById("watch-trailer-btn"),
  watchlistBtn: document.getElementById("watch-watchlist-btn"),
  watchlistLabel: document.getElementById("watch-watchlist-label"),

  episodesSection: document.getElementById("episodes-section"),
  seasonSelect: document.getElementById("season-select"),
  episodesList: document.getElementById("episodes-list"),
  castSection: document.getElementById("cast-section"),
  castTrack: document.getElementById("cast-track"),
  recsSection: document.getElementById("recs-section"),
  recsTrack: document.getElementById("recs-track"),
  pageLiveStatus: document.getElementById("page-live-status"),
};

const player = new CustomCinemaPlayer({
  root: document.getElementById("custom-player"),
  video: document.getElementById("stream-video"),
  posterOverlay: document.getElementById("player-poster-overlay"),
  bigPlayBtn: document.getElementById("player-big-play"),
  bigPlayCaption: document.getElementById("big-play-caption"),
  trailerStage: document.getElementById("player-trailer-stage"),
  trailerIframe: document.getElementById("trailer-iframe"),
  closeTrailerBtn: document.getElementById("close-trailer-btn"),
  loadingOverlay: document.getElementById("player-loading"),
  loadingText: document.getElementById("player-loading-text"),
  errorOverlay: document.getElementById("player-error"),
  errorMsg: document.getElementById("player-error-msg"),
  cancelBtn: document.getElementById("cancel-extract-btn"),
  retryBtn: document.getElementById("retry-extract-btn"),
  topTitle: document.getElementById("player-top-title"),
  activeBadge: document.getElementById("player-active-badge"),
  bufferFill: document.getElementById("seek-buffer-fill"),
  seekSlider: document.getElementById("seek-slider"),
  playBtn: document.getElementById("player-play-btn"),
  iconPlay: document.getElementById("icon-play"),
  iconPause: document.getElementById("icon-pause"),
  rewBtn: document.getElementById("player-rew-btn"),
  fwdBtn: document.getElementById("player-fwd-btn"),
  muteBtn: document.getElementById("player-mute-btn"),
  iconVolOn: document.getElementById("icon-vol-on"),
  iconVolOff: document.getElementById("icon-vol-off"),
  volumeSlider: document.getElementById("volume-slider"),
  timeText: document.getElementById("player-time"),
  serverBtn: document.getElementById("player-server-btn"),
  serverLabel: document.getElementById("player-server-label"),
  serverPanel: document.getElementById("player-server-panel"),
  serverList: document.getElementById("player-server-list"),
  qualityBtn: document.getElementById("player-quality-btn"),
  qualityLabel: document.getElementById("player-quality-label"),
  qualityPanel: document.getElementById("player-quality-panel"),
  qualityList: document.getElementById("player-quality-list"),
  pipBtn: document.getElementById("player-pip-btn"),
  fsBtn: document.getElementById("player-fs-btn"),
  iconFsEnter: document.getElementById("icon-fs-enter"),
  iconFsExit: document.getElementById("icon-fs-exit"),
  liveStatus: els.pageLiveStatus,
});

function formatRuntime(minutes) {
  if (!minutes) return "";
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

function handleToggleWatchlist(item) {
  const added = toggleWatchlist(item);
  if (state.detail && Number(state.detail.id) === Number(item.id) && state.detail.mediaType === item.mediaType) {
    syncWatchlistButton(state.detail);
  }
  els.pageLiveStatus.textContent = added
    ? `${item.title} added to My List`
    : `${item.title} removed from My List`;
  return added;
}

function syncWatchlistButton(item) {
  const saved = isInWatchlist(item.mediaType, item.id);
  els.watchlistBtn.setAttribute("aria-pressed", String(saved));
  els.watchlistLabel.textContent = saved ? "In My List" : "My List";
}

function buildPlaybackRequest(detail) {
  return {
    item: detail,
    mediaType: detail.mediaType,
    id: detail.id,
    title: detail.title,
    season: state.season,
    episode: state.episode,
    backdropUrl: detail.backdropUrl || detail.posterUrl || "",
  };
}

async function loadSeasonEpisodes(tmdbId, seasonNum) {
  if (state.seasonAbort) state.seasonAbort.abort();
  state.seasonAbort = new AbortController();
  els.episodesList.replaceChildren(createEl("p", "browse-subtitle", "Loading episodes…"));

  try {
    const data = await getSeasonEpisodes(tmdbId, seasonNum, state.seasonAbort.signal);
    const frag = document.createDocumentFragment();
    for (const ep of data.episodes || []) {
      const btn = createEl("button", "episode-card");
      btn.type = "button";
      const isSelected =
        Number(seasonNum) === Number(state.season) &&
        Number(ep.episodeNumber) === Number(state.episode);
      if (isSelected) btn.setAttribute("aria-current", "true");

      const still = document.createElement("img");
      still.className = "episode-still";
      still.src = ep.stillUrl || (state.detail && state.detail.backdropUrl) || FALLBACK_POSTER;
      still.alt = "";
      still.width = 500;
      still.height = 281;
      still.loading = "lazy";

      const title = createEl("span", "episode-title", `E${ep.episodeNumber} · ${ep.name}`);
      const metaParts = [];
      if (ep.runtime) metaParts.push(formatRuntime(ep.runtime));
      if (ep.airDate) metaParts.push(ep.airDate);
      const meta = createEl("span", "episode-meta", metaParts.join(" · ") || "Episode");
      const overview = createEl("span", "episode-overview", ep.overview || "");

      btn.append(still, title, meta, overview);
      btn.addEventListener("click", () => {
        state.season = Number(seasonNum);
        state.episode = Number(ep.episodeNumber);
        Array.from(els.episodesList.children).forEach((c) => c.removeAttribute("aria-current"));
        btn.setAttribute("aria-current", "true");
        history.replaceState(null, "", buildWatchUrl({ mediaType: "tv", id: tmdbId, season: state.season, episode: state.episode }));
        if (state.detail) {
          player.play(buildPlaybackRequest(state.detail));
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      });
      frag.appendChild(btn);
    }
    els.episodesList.replaceChildren(frag);
  } catch (err) {
    if (err.name === "AbortError") return;
    els.episodesList.replaceChildren(createEl("p", "browse-subtitle", err.message));
  }
}

async function boot() {
  initResponsiveNavbar(els.header, els.menu);
  initFadeScrollers(document);

  if (!route.id) {
    els.title.textContent = "Invalid Title";
    els.overview.textContent = "Return to browse and pick a movie or TV series.";
    return;
  }

  player.setIdleRequest({
    mediaType: route.mediaType,
    id: route.id,
    title: "Loading…",
    season: route.season,
    episode: route.episode,
    backdropUrl: "",
  });

  getHealth()
    .then((health) => {
      if (Array.isArray(health.servers)) {
        player.setServers(health.servers);
      }
    })
    .catch(() => {});

  try {
    const res = await getTitleDetails(route.mediaType, route.id);
    const detail = res.item;
    state.detail = detail;

    document.title = `${detail.title} | Popcorn`;
    els.title.textContent = detail.title;
    if (detail.tagline) {
      els.tagline.textContent = detail.tagline;
      els.tagline.hidden = false;
    }
    els.overview.textContent = detail.overview || "No synopsis available.";
    els.posterImg.src = detail.posterUrl || FALLBACK_POSTER;
    els.posterImg.alt = `${detail.title} poster`;
    els.backdropImg.src = detail.backdropUrl || detail.posterUrl || FALLBACK_POSTER;
    syncWatchlistButton(detail);

    const metaFrag = document.createDocumentFragment();
    metaFrag.appendChild(createEl("span", "badge-pill badge-accent", detail.mediaType === "tv" ? "TV Series" : "Movie"));
    if (detail.year) metaFrag.appendChild(createEl("span", "badge-pill", detail.year));
    if (detail.runtime) metaFrag.appendChild(createEl("span", "badge-pill", formatRuntime(detail.runtime)));
    if (detail.mediaType === "tv" && detail.numberOfSeasons) {
      metaFrag.appendChild(
        createEl("span", "badge-pill", `${detail.numberOfSeasons} Season${detail.numberOfSeasons > 1 ? "s" : ""}`)
      );
    }
    if (detail.rating > 0) {
      const rBadge = createEl("span", "badge-pill");
      rBadge.append(createStarSvg(), document.createTextNode(`${detail.rating.toFixed(1)} (${detail.voteCount})`));
      metaFrag.appendChild(rBadge);
    }
    els.metaRow.replaceChildren(metaFrag);

    const genreFrag = document.createDocumentFragment();
    for (const g of detail.genres || []) {
      genreFrag.appendChild(createEl("span", "badge-pill", g.name));
    }
    els.genres.replaceChildren(genreFrag);

    if (detail.trailerKey) {
      els.trailerBtn.hidden = false;
      els.trailerBtn.addEventListener("click", () => {
        player.showTrailer(detail.trailerKey);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    if (detail.cast && detail.cast.length) {
      els.castSection.hidden = false;
      const castFrag = document.createDocumentFragment();
      for (const person of detail.cast) {
        const card = createEl("div", "cast-card");
        const img = document.createElement("img");
        img.src = person.profileUrl || FALLBACK_POSTER;
        img.alt = person.name;
        img.width = 88;
        img.height = 88;
        img.loading = "lazy";
        card.append(
          img,
          createEl("span", "cast-name", person.name),
          createEl("span", "cast-role", person.character)
        );
        castFrag.appendChild(card);
      }
      els.castTrack.replaceChildren(castFrag);
    }

    if (detail.recommendations && detail.recommendations.length) {
      els.recsSection.hidden = false;
      renderShelfCards(els.recsTrack, detail.recommendations, {
        onToggleWatchlist: handleToggleWatchlist,
      });
    }

    if (detail.mediaType === "tv" && detail.seasons && detail.seasons.length) {
      els.episodesSection.hidden = false;
      const seasonFrag = document.createDocumentFragment();
      for (const s of detail.seasons) {
        const opt = document.createElement("option");
        opt.value = String(s.seasonNumber);
        opt.textContent = `${s.name} (${s.episodeCount} ep)`;
        seasonFrag.appendChild(opt);
      }
      els.seasonSelect.replaceChildren(seasonFrag);
      if (!detail.seasons.some((s) => s.seasonNumber === state.season)) {
        state.season = detail.seasons[0].seasonNumber;
      }
      els.seasonSelect.value = String(state.season);
      loadSeasonEpisodes(detail.id, state.season);
    }

    const req = buildPlaybackRequest(detail);
    player.setIdleRequest(req);
    if (route.autoplay) {
      player.play(req);
    }
  } catch (err) {
    els.title.textContent = "Unable to load title";
    els.overview.textContent = err.message || "Metadata lookup failed.";
  }
}

els.watchlistBtn.addEventListener("click", () => {
  if (state.detail) handleToggleWatchlist(state.detail);
});

els.seasonSelect.addEventListener("change", () => {
  if (!state.detail) return;
  state.season = Number(els.seasonSelect.value);
  state.episode = 1;
  player.setIdleRequest(buildPlaybackRequest(state.detail));
  loadSeasonEpisodes(state.detail.id, state.season);
});

// Search bar from watch page navigates cleanly to home search or direct watch page
let lastCompositionEndAt = null;
els.searchInput.addEventListener("compositionend", (e) => {
  lastCompositionEndAt = e.timeStamp;
});
els.searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (e.isComposing || e.keyCode === 229) return;
    if (lastCompositionEndAt !== null && Math.abs(e.timeStamp - lastCompositionEndAt) < 50) return;
    els.searchForm.requestSubmit();
  }
});
els.searchForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const val = els.searchInput.value.trim();
  if (!val) return;
  const target = parseTargetInput(val);
  if (target) {
    location.href = buildWatchUrl(target, { autoplay: true });
  } else {
    location.href = `/?q=${encodeURIComponent(val)}`;
  }
});

boot();
