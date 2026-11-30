/**
 * Home & Browse page controller.
 */

import {
  buildWatchUrl,
  discoverTitles,
  getHomeCatalog,
  parseTargetInput,
  searchTitles,
} from "./api.js";
import {
  clearHistory,
  getHistory,
  getWatchlist,
  toggleWatchlist,
} from "./storage.js";
import {
  createEl,
  createPosterCard,
  initFadeScrollers,
  initHeroCarousel,
  initResponsiveNavbar,
  initShowcaseTabs,
  renderHeroSlides,
  renderShelfCards,
  renderShelfSkeletons,
} from "./ui.js";

const SHOWCASE_CONFIG = {
  trending: { mediaType: "movie", company: "", sortBy: "popularity.desc", homeKey: "trending", jumpView: "movie", jumpLabel: "Explore Movies" },
  popular: { mediaType: "movie", company: "", sortBy: "popularity.desc", homeKey: "", jumpView: "movie", jumpLabel: "Explore Movies" },
  now_playing: { mediaType: "movie", company: "", sortBy: "primary_release_date.desc", homeKey: "nowPlaying", jumpView: "movie", jumpLabel: "Explore Movies" },
  top_rated: { mediaType: "movie", company: "", sortBy: "vote_average.desc", homeKey: "topRated", jumpView: "movie", jumpLabel: "Explore Movies" },
  tv: { mediaType: "tv", company: "", sortBy: "popularity.desc", homeKey: "popularTv", jumpView: "tv", jumpLabel: "Explore TV" },
  vivamax: { mediaType: "movie", company: "vivamax", sortBy: "popularity.desc", homeKey: "vivamax", jumpView: "vivamax", jumpLabel: "Explore Vivamax" },
};

const state = {
  view: "home",
  vivamaxType: "movie",
  homeCatalog: null,
  showcaseTab: "trending",
  showcaseGenre: "",
  showcaseAbort: null,
  genres: { movie: [], tv: [] },
  activeGenre: "",
  sortBy: "popularity.desc",
  page: 1,
  totalPages: 1,
  searchQuery: "",
  searchAbort: null,
  discoverAbort: null,
};

const els = {
  header: document.getElementById("site-header"),
  menu: document.getElementById("site-menu"),
  navButtons: Array.from(document.querySelectorAll(".nav-link")),

  searchForm: document.getElementById("search-form"),
  searchInput: document.getElementById("search-input"),
  searchClear: document.getElementById("search-clear"),

  viewHome: document.getElementById("view-home"),
  viewBrowse: document.getElementById("view-browse"),

  heroCarousel: document.getElementById("hero-carousel"),
  heroTrack: document.getElementById("hero-track"),
  heroMarkers: document.getElementById("hero-markers"),
  heroLiveStatus: document.getElementById("hero-live-status"),

  showcaseTablist: document.getElementById("showcase-tablist"),
  showcaseGenres: document.getElementById("showcase-genres"),
  showcasePanel: document.getElementById("showcase-panel"),
  showcaseJumpBtn: document.getElementById("showcase-jump-btn"),
  trackShowcase: document.getElementById("track-showcase"),

  shelfContinue: document.getElementById("shelf-continue"),
  trackContinue: document.getElementById("track-continue"),
  clearHistoryBtn: document.getElementById("clear-history-btn"),
  trackTopRated: document.getElementById("track-top-rated"),
  trackPopularTv: document.getElementById("track-popular-tv"),
  trackVivamax: document.getElementById("track-vivamax"),

  browseTitle: document.getElementById("browse-title"),
  browseSubtitle: document.getElementById("browse-subtitle"),
  vivamaxTypeBar: document.getElementById("vivamax-type-bar"),
  sortGroup: document.getElementById("sort-group"),
  sortSelect: document.getElementById("sort-select"),
  genreBar: document.getElementById("genre-bar"),
  browseGrid: document.getElementById("browse-grid"),
  browseEmpty: document.getElementById("browse-empty"),
  browseEmptyCopy: document.getElementById("browse-empty-copy"),
  loadMoreBtn: document.getElementById("load-more-btn"),
  directBanner: document.getElementById("direct-extract-banner"),
  directBannerDesc: document.getElementById("direct-banner-desc"),
  directBannerLink: document.getElementById("direct-banner-link"),

  pageLiveStatus: document.getElementById("page-live-status"),
};

let heroController = null;

function updateContinueShelf() {
  const history = getHistory();
  if (!history.length) {
    els.shelfContinue.hidden = true;
    els.trackContinue.replaceChildren();
    return;
  }
  els.shelfContinue.hidden = false;
  renderShelfCards(els.trackContinue, history, {
    onToggleWatchlist: handleToggleWatchlist,
    autoplay: true,
  });
}

function handleToggleWatchlist(item) {
  const added = toggleWatchlist(item);
  if (state.view === "watchlist") {
    renderWatchlistView();
  }
  els.pageLiveStatus.textContent = added
    ? `${item.title} added to My List`
    : `${item.title} removed from My List`;
  return added;
}

function syncNavCurrent(viewName) {
  els.navButtons.forEach((btn) => {
    if (btn.dataset.view === viewName) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
}

async function switchView(viewName, { query = "", updateUrl = true } = {}) {
  state.view = viewName;
  syncNavCurrent(viewName === "search" ? "" : viewName);

  if (updateUrl) {
    const params = new URLSearchParams();
    if (viewName === "search" && query) params.set("q", query);
    else if (viewName !== "home") params.set("view", viewName);
    const qs = params.toString();
    history.replaceState(null, "", qs ? `/?${qs}` : "/");
  }

  if (els.menu.hasAttribute("popover") && typeof els.menu.hidePopover === "function") {
    try { els.menu.hidePopover(); } catch {}
  }

  if (viewName === "home") {
    els.viewHome.hidden = false;
    els.viewBrowse.hidden = true;
    document.title = "Popcorn — Watch Movies & TV";
    updateContinueShelf();
    heroController?.resume();
    return;
  }

  heroController?.pause();
  els.viewHome.hidden = true;
  els.viewBrowse.hidden = false;
  els.directBanner.hidden = true;
  els.browseEmpty.hidden = true;
  els.loadMoreBtn.hidden = true;
  els.browseSubtitle.hidden = false;

  if (viewName === "watchlist") {
    document.title = "My List | Popcorn";
    els.browseTitle.textContent = "My List";
    els.browseSubtitle.textContent = "";
    els.browseSubtitle.hidden = true;
    els.vivamaxTypeBar.hidden = true;
    els.sortGroup.hidden = true;
    els.genreBar.hidden = true;
    renderWatchlistView();
    return;
  }

  if (viewName === "search") {
    state.searchQuery = query;
    document.title = `Search: ${query} | Popcorn`;
    els.browseTitle.textContent = `Results for “${query}”`;
    els.browseSubtitle.textContent = "Matches from TMDB movies and TV shows.";
    els.vivamaxTypeBar.hidden = true;
    els.sortGroup.hidden = true;
    els.genreBar.hidden = true;
    await loadSearchResults(query, 1, false);
    return;
  }

  state.activeGenre = "";
  state.sortBy = "popularity.desc";
  els.sortSelect.value = "popularity.desc";
  els.sortGroup.hidden = false;
  els.genreBar.hidden = false;

  if (viewName === "vivamax") {
    state.vivamaxType = "movie";
    els.vivamaxTypeBar.hidden = false;
    Array.from(els.vivamaxTypeBar.querySelectorAll("[data-vivamax-type]")).forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.vivamaxType === "movie"));
    });
    els.browseTitle.textContent = "Vivamax";
    els.browseSubtitle.textContent = "Vivamax original films and series.";
    document.title = "Vivamax | Popcorn";
    renderGenreChips("movie");
    await loadDiscoverPage(1, false);
    return;
  }

  els.vivamaxTypeBar.hidden = true;
  els.browseTitle.textContent = viewName === "tv" ? "TV Shows" : "Movies";
  els.browseSubtitle.textContent =
    viewName === "tv"
      ? "Browse trending series, season guides, and stream episodes."
      : "Explore popular, top-rated, and newly released cinema.";
  document.title = `${els.browseTitle.textContent} | Popcorn`;

  renderGenreChips(viewName);
  await loadDiscoverPage(1, false);
}

function renderChipGroup(containerEl, genres, activeId, onPick) {
  const frag = document.createDocumentFragment();

  const allChip = createEl("button", "genre-chip", "All");
  allChip.type = "button";
  allChip.setAttribute("aria-pressed", String(activeId === ""));
  allChip.addEventListener("click", () => onPick(""));
  frag.appendChild(allChip);

  for (const g of genres) {
    const chip = createEl("button", "genre-chip", g.name);
    chip.type = "button";
    chip.dataset.genreId = String(g.id);
    chip.setAttribute("aria-pressed", String(activeId === String(g.id)));
    chip.addEventListener("click", () => onPick(String(g.id)));
    frag.appendChild(chip);
  }
  containerEl.replaceChildren(frag);
}

function syncChipPressed(containerEl, genreId) {
  Array.from(containerEl.children).forEach((chip) => {
    chip.setAttribute("aria-pressed", String((chip.dataset.genreId || "") === genreId));
  });
}

function renderGenreChips(mediaType) {
  renderChipGroup(els.genreBar, state.genres[mediaType] || [], state.activeGenre, selectGenre);
}

async function selectGenre(genreId) {
  state.activeGenre = genreId;
  syncChipPressed(els.genreBar, genreId);
  await loadDiscoverPage(1, false);
}

function renderShowcaseGenres(mediaType) {
  renderChipGroup(els.showcaseGenres, state.genres[mediaType] || [], state.showcaseGenre, selectShowcaseGenre);
}

async function selectShowcaseTab(tabKey) {
  const nextKey = SHOWCASE_CONFIG[tabKey] ? tabKey : "trending";
  state.showcaseTab = nextKey;
  state.showcaseGenre = "";
  const cfg = SHOWCASE_CONFIG[nextKey];
  if (els.showcaseJumpBtn) {
    els.showcaseJumpBtn.dataset.jumpView = cfg.jumpView;
    els.showcaseJumpBtn.textContent = cfg.jumpLabel;
  }
  renderShowcaseGenres(cfg.mediaType);
  await loadShowcase();
}

async function selectShowcaseGenre(genreId) {
  state.showcaseGenre = genreId;
  syncChipPressed(els.showcaseGenres, genreId);
  await loadShowcase();
}

async function loadShowcase() {
  if (!els.trackShowcase) return;
  if (state.showcaseAbort) state.showcaseAbort.abort();

  const cfg = SHOWCASE_CONFIG[state.showcaseTab] || SHOWCASE_CONFIG.trending;
  const cardOpts = { onToggleWatchlist: handleToggleWatchlist };

  if (!state.showcaseGenre && cfg.homeKey && state.homeCatalog && Array.isArray(state.homeCatalog[cfg.homeKey])) {
    renderShelfCards(els.trackShowcase, state.homeCatalog[cfg.homeKey], cardOpts);
    els.trackShowcase.scrollTo({ left: 0, behavior: "instant" });
    return;
  }

  const controller = new AbortController();
  state.showcaseAbort = controller;
  renderShelfSkeletons(els.trackShowcase, 8);

  try {
    const data = await discoverTitles({
      type: cfg.mediaType,
      company: cfg.company,
      genre: state.showcaseGenre,
      sortBy: cfg.sortBy,
      page: 1,
      signal: controller.signal,
    });
    renderShelfCards(els.trackShowcase, data.results || [], cardOpts);
    els.trackShowcase.scrollTo({ left: 0, behavior: "instant" });
  } catch (err) {
    if (err.name === "AbortError") return;
    els.trackShowcase.replaceChildren(
      createEl("div", "empty-state", err.message || "Unable to load showcase titles.")
    );
  }
}

async function loadDiscoverPage(page, append) {
  if (state.discoverAbort) state.discoverAbort.abort();
  const controller = new AbortController();
  state.discoverAbort = controller;
  state.page = page;
  if (!append) renderShelfSkeletons(els.browseGrid, 12);
  els.loadMoreBtn.disabled = true;

  try {
    const isVivamax = state.view === "vivamax";
    const data = await discoverTitles({
      type: isVivamax ? state.vivamaxType : state.view,
      company: isVivamax ? "vivamax" : "",
      genre: state.activeGenre,
      sortBy: state.sortBy,
      page,
      signal: controller.signal,
    });
    state.totalPages = data.totalPages || 1;
    if (!append) els.browseGrid.replaceChildren();

    const frag = document.createDocumentFragment();
    for (const item of data.results || []) {
      frag.appendChild(createPosterCard(item, { onToggleWatchlist: handleToggleWatchlist }));
    }
    els.browseGrid.appendChild(frag);
    els.browseEmpty.hidden = els.browseGrid.children.length > 0;
    els.loadMoreBtn.hidden = state.page >= state.totalPages;
  } catch (err) {
    if (err.name === "AbortError") return;
    els.browseGrid.replaceChildren();
    els.browseEmpty.hidden = false;
    els.browseEmptyCopy.textContent = err.message || "Unable to fetch titles from TMDB.";
  } finally {
    if (state.discoverAbort === controller) {
      els.loadMoreBtn.disabled = false;
    }
  }
}

async function loadSearchResults(query, page, append) {
  if (state.searchAbort) state.searchAbort.abort();
  state.searchAbort = new AbortController();
  state.page = page;

  const target = parseTargetInput(query);
  if (target) {
    els.directBanner.hidden = false;
    els.directBannerDesc.textContent =
      target.mediaType === "tv"
        ? `TMDB TV ID ${target.id} (Season ${target.season}, Episode ${target.episode})`
        : `TMDB Movie ID ${target.id}`;
    els.directBannerLink.href = buildWatchUrl(target, { autoplay: true });
  } else {
    els.directBanner.hidden = true;
  }

  if (!append) renderShelfSkeletons(els.browseGrid, 8);

  try {
    const searchQ = target ? String(target.id) : query;
    const data = await searchTitles({
      query: searchQ,
      type: "multi",
      page,
      signal: state.searchAbort.signal,
    });
    state.totalPages = data.totalPages || 1;
    if (!append) els.browseGrid.replaceChildren();

    const frag = document.createDocumentFragment();
    for (const item of data.results || []) {
      frag.appendChild(createPosterCard(item, { onToggleWatchlist: handleToggleWatchlist }));
    }
    els.browseGrid.appendChild(frag);
    els.browseEmpty.hidden = els.browseGrid.children.length > 0 || Boolean(target);
    els.loadMoreBtn.hidden = state.page >= state.totalPages;
  } catch (err) {
    if (err.name === "AbortError") return;
    els.browseGrid.replaceChildren();
    els.browseEmpty.hidden = Boolean(target);
    els.browseEmptyCopy.textContent = err.message || "Search failed.";
  }
}

function renderWatchlistView() {
  const list = getWatchlist();
  els.browseGrid.replaceChildren();
  if (!list.length) {
    els.browseEmpty.hidden = false;
    els.browseEmptyCopy.textContent = "Titles you add via the + button appear here.";
    return;
  }
  els.browseEmpty.hidden = true;
  renderShelfCards(els.browseGrid, list, { onToggleWatchlist: handleToggleWatchlist });
}

async function boot() {
  initResponsiveNavbar(els.header, els.menu);
  initFadeScrollers(document);
  heroController = initHeroCarousel(els.heroCarousel, els.heroTrack, els.heroMarkers, els.heroLiveStatus);
  initShowcaseTabs(els.showcaseTablist, els.showcasePanel, (tabKey) => {
    selectShowcaseTab(tabKey);
  });

  renderShelfSkeletons(els.trackShowcase);
  renderShelfSkeletons(els.trackVivamax);
  renderShelfSkeletons(els.trackPopularTv);
  renderShelfSkeletons(els.trackTopRated);
  updateContinueShelf();

  const params = new URLSearchParams(location.search);
  const initialQuery = (params.get("q") || "").trim();
  const initialView = params.get("view") || "";

  try {
    const home = await getHomeCatalog();
    state.homeCatalog = home;
    state.genres = home.genres || { movie: [], tv: [] };

    if (home.spotlight && home.spotlight.length) {
      renderHeroSlides(els.heroTrack, els.heroMarkers, home.spotlight);
      heroController.reset();
    }

    const cardOpts = { onToggleWatchlist: handleToggleWatchlist };
    await selectShowcaseTab("trending");
    renderShelfCards(els.trackVivamax, home.vivamax || [], cardOpts);
    renderShelfCards(els.trackPopularTv, home.popularTv || [], cardOpts);
    renderShelfCards(els.trackTopRated, home.topRated || [], cardOpts);
  } catch (err) {
    els.heroTrack.replaceChildren(
      createEl("div", "empty-state", `Catalog error: ${err.message}`)
    );
  }

  if (initialQuery) {
    els.searchInput.value = initialQuery;
    els.searchClear.hidden = false;
    await switchView("search", { query: initialQuery, updateUrl: false });
  } else if (["movie", "tv", "vivamax", "watchlist"].includes(initialView)) {
    await switchView(initialView, { updateUrl: false });
  }
}

document.addEventListener("click", (e) => {
  const navBtn = e.target.closest("[data-view]");
  if (navBtn) {
    switchView(navBtn.dataset.view);
    return;
  }

  const jumpBtn = e.target.closest("[data-jump-view]");
  if (jumpBtn) {
    switchView(jumpBtn.dataset.jumpView);
    return;
  }

  const vivamaxTypeBtn = e.target.closest("[data-vivamax-type]");
  if (vivamaxTypeBtn) {
    const nextType = vivamaxTypeBtn.dataset.vivamaxType === "tv" ? "tv" : "movie";
    if (nextType === state.vivamaxType) return;
    state.vivamaxType = nextType;
    state.activeGenre = "";
    Array.from(els.vivamaxTypeBar.querySelectorAll("[data-vivamax-type]")).forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.vivamaxType === nextType));
    });
    renderGenreChips(nextType);
    loadDiscoverPage(1, false);
    return;
  }

  const logo = e.target.closest("[data-nav='home']");
  if (logo) {
    e.preventDefault();
    switchView("home");
    return;
  }

  const shelfArrow = e.target.closest(".shelf-arrow");
  if (shelfArrow) {
    const track = document.getElementById(shelfArrow.dataset.shelf);
    if (track) {
      const dir = Number(shelfArrow.dataset.dir) || 1;
      const step = Math.max(300, track.clientWidth * 0.78);
      track.scrollBy({ left: dir * step });
    }
  }
});

let lastCompositionEndAt = null;
let searchDebounce = null;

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

els.searchInput.addEventListener("input", () => {
  const val = els.searchInput.value.trim();
  els.searchClear.hidden = val.length === 0;
  clearTimeout(searchDebounce);
  if (!val) {
    if (state.view === "search") switchView("home");
    return;
  }
  searchDebounce = setTimeout(() => {
    switchView("search", { query: val });
  }, 420);
});

els.searchForm.addEventListener("submit", (e) => {
  e.preventDefault();
  clearTimeout(searchDebounce);
  const val = els.searchInput.value.trim();
  if (!val) return;
  const target = parseTargetInput(val);
  if (target) {
    location.href = buildWatchUrl(target, { autoplay: true });
  } else {
    switchView("search", { query: val });
  }
});

els.searchClear.addEventListener("click", () => {
  els.searchInput.value = "";
  els.searchClear.hidden = true;
  if (state.view === "search") switchView("home");
  els.searchInput.focus();
});

els.sortSelect.addEventListener("change", () => {
  state.sortBy = els.sortSelect.value;
  loadDiscoverPage(1, false);
});

els.loadMoreBtn.addEventListener("click", () => {
  if (state.view === "search") {
    loadSearchResults(state.searchQuery, state.page + 1, true);
  } else {
    loadDiscoverPage(state.page + 1, true);
  }
});

els.clearHistoryBtn.addEventListener("click", () => {
  clearHistory();
  updateContinueShelf();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "/") return;
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  e.preventDefault();
  els.searchInput.focus();
});

boot();
