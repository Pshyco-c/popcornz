/**
 * Reusable DOM builders and progressive-enhancement UI controllers.
 */

import { buildWatchUrl } from "./api.js";
import { isInWatchlist } from "./storage.js";

const FALLBACK_POSTER = "/assets/poster-fallback.svg";

// Conditional Popover polyfill for legacy browsers (vendored locally for strict CSP)
if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
  import("/assets/vendor/popover.min.js").catch(() => {});
}

export function createEl(tag, className = "", text = "") {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== "") el.textContent = text;
  return el;
}

export function createStarSvg() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "currentColor");
  svg.classList.add("rating-star");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m12 2.5 2.9 5.88 6.49.94-4.7 4.58 1.11 6.46L12 17.3l-5.8 3.06 1.11-6.46-4.7-4.58 6.49-.94L12 2.5Z");
  svg.appendChild(path);
  return svg;
}

function createBookmarkIcon(saved) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", saved ? "m5 13 4 4L19 7" : "M12 5v14M5 12h14");
  svg.appendChild(path);
  return svg;
}

/**
 * Create a semantic poster card (<article class="media-card">) that navigates to /watch/<type>/<id>.
 */
export function createPosterCard(item, { onToggleWatchlist, subtitleExtra = "", autoplay = false } = {}) {
  const article = createEl("article", "media-card");
  article.dataset.mediaType = item.mediaType;
  article.dataset.tmdbId = String(item.id);

  const img = document.createElement("img");
  const primarySrc = item.posterUrlSmall || item.posterUrl || FALLBACK_POSTER;
  img.src = primarySrc;
  if (item.posterUrlSmall && item.posterUrl) {
    img.srcset = `${item.posterUrlSmall} 342w, ${item.posterUrl} 500w`;
    img.sizes = "(max-width: 600px) 44vw, 200px";
  }
  img.alt = `${item.title} poster`;
  img.width = 342;
  img.height = 513;
  img.loading = "lazy";
  img.decoding = "async";
  img.addEventListener("error", () => {
    if (img.src !== location.origin + FALLBACK_POSTER) {
      img.removeAttribute("srcset");
      img.src = FALLBACK_POSTER;
    }
  });

  const saved = isInWatchlist(item.mediaType, item.id);
  const watchBtn = createEl("button", "card-watchlist-btn");
  watchBtn.type = "button";
  watchBtn.setAttribute("aria-pressed", String(saved));
  watchBtn.setAttribute(
    "aria-label",
    saved ? `Remove ${item.title} from My List` : `Add ${item.title} to My List`
  );
  watchBtn.appendChild(createBookmarkIcon(saved));
  watchBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (onToggleWatchlist) {
      const nowSaved = onToggleWatchlist(item);
      watchBtn.setAttribute("aria-pressed", String(nowSaved));
      watchBtn.setAttribute(
        "aria-label",
        nowSaved ? `Remove ${item.title} from My List` : `Add ${item.title} to My List`
      );
      watchBtn.replaceChildren(createBookmarkIcon(nowSaved));
    }
  });

  const heading = document.createElement("h3");
  const link = createEl("a", "card-link");
  link.href = buildWatchUrl(item, { autoplay });
  const titleSpan = createEl("span", "card-link-title", item.title);
  link.appendChild(titleSpan);
  heading.appendChild(link);

  const meta = createEl("div", "card-meta");
  const leftMeta = createEl("span", "", subtitleExtra || item.year || "—");
  const rightMeta = createEl("span", "");
  rightMeta.style.display = "inline-flex";
  rightMeta.style.alignItems = "center";
  rightMeta.style.gap = "0.35rem";

  if (item.rating > 0) {
    const ratingWrap = createEl("span");
    ratingWrap.style.display = "inline-flex";
    ratingWrap.style.alignItems = "center";
    ratingWrap.style.gap = "0.2rem";
    ratingWrap.append(createStarSvg(), document.createTextNode(item.rating.toFixed(1)));
    rightMeta.appendChild(ratingWrap);
  }

  const typeBadge = createEl("span", "card-type-tag", item.mediaType === "tv" ? "TV" : "Film");
  rightMeta.appendChild(typeBadge);
  meta.append(leftMeta, rightMeta);

  article.append(img, heading, meta, watchBtn);
  return article;
}

export function renderShelfCards(container, items, options = {}) {
  const frag = document.createDocumentFragment();
  for (const item of items) {
    const extra = item.mediaType === "tv" && item.season && item.episode
      ? `S${item.season} E${item.episode}`
      : "";
    frag.appendChild(createPosterCard(item, { ...options, subtitleExtra: extra }));
  }
  container.replaceChildren(frag);
}

export function renderShelfSkeletons(container, count = 8) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i += 1) {
    frag.appendChild(createEl("div", "skeleton-card skeleton-shimmer"));
  }
  container.replaceChildren(frag);
}

/**
 * Render Hero Carousel Slides using real navigation links to the Watch page.
 */
export function renderHeroSlides(trackEl, markersEl, items) {
  const slidesFrag = document.createDocumentFragment();
  const markersFrag = document.createDocumentFragment();
  const total = items.length;

  items.forEach((item, index) => {
    const slide = createEl("div", "hero-slide");
    slide.setAttribute("role", "group");
    slide.setAttribute("aria-roledescription", "slide");
    slide.setAttribute("aria-label", `${index + 1} of ${total}`);

    const img = document.createElement("img");
    img.className = "hero-backdrop";
    img.src = item.backdropUrl || item.backdropUrlSmall || item.posterUrl || FALLBACK_POSTER;
    if (item.backdropUrlSmall && item.backdropUrl) {
      img.srcset = `${item.backdropUrlSmall} 780w, ${item.backdropUrl} 1280w`;
      img.sizes = "100vw";
    }
    img.alt = "";
    img.width = 1280;
    img.height = 720;
    if (index === 0) {
      img.setAttribute("fetchpriority", "high");
      img.loading = "eager";
    } else {
      img.setAttribute("fetchpriority", "low");
      img.loading = "lazy";
    }

    const scrim = createEl("div", "hero-scrim");
    scrim.setAttribute("aria-hidden", "true");

    const content = createEl("div", "hero-content");
    const eyebrow = createEl("div", "hero-eyebrow");
    eyebrow.appendChild(createEl("span", "badge-pill badge-accent", item.mediaType === "tv" ? "Featured Series" : "Featured Film"));

    const metaInline = createEl("div", "hero-meta-inline");
    let hasMeta = false;
    if (item.rating > 0) {
      const ratingEl = createEl("span", "hero-meta-item");
      ratingEl.append(createStarSvg(), document.createTextNode(item.rating.toFixed(1)));
      metaInline.appendChild(ratingEl);
      hasMeta = true;
    }
    if (item.year) {
      if (hasMeta) metaInline.appendChild(createEl("span", "hero-meta-dot", "•"));
      metaInline.appendChild(createEl("span", "hero-meta-item", item.year));
      hasMeta = true;
    }
    if (hasMeta) metaInline.appendChild(createEl("span", "hero-meta-dot", "•"));
    metaInline.appendChild(createEl("span", "hero-meta-item", item.mediaType === "tv" ? "TV Series" : "Movie"));
    eyebrow.appendChild(metaInline);

    const titleEl = createEl(index === 0 ? "h1" : "h2", "hero-title", item.title);
    const overviewEl = createEl("p", "hero-overview", item.overview || "Stream instantly with TMDB metadata and adaptive HLS playback.");

    const actions = createEl("div", "hero-actions");
    const watchLink = createEl("a", "btn-primary btn-lg");
    watchLink.href = buildWatchUrl(item, { autoplay: true });
    const playSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    playSvg.setAttribute("aria-hidden", "true");
    playSvg.setAttribute("viewBox", "0 0 24 24");
    playSvg.setAttribute("width", "18");
    playSvg.setAttribute("height", "18");
    playSvg.setAttribute("fill", "currentColor");
    const playPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    playPath.setAttribute("d", "M8 5.14v14l11-7-11-7Z");
    playSvg.appendChild(playPath);
    watchLink.append(playSvg, createEl("span", "", "Watch Now"));

    const infoLink = createEl("a", "btn-secondary btn-lg", "More Info");
    infoLink.href = buildWatchUrl(item);

    actions.append(watchLink, infoLink);
    content.append(eyebrow, titleEl, overviewEl, actions);
    slide.append(img, scrim, content);
    slidesFrag.appendChild(slide);

    const marker = document.createElement("button");
    marker.type = "button";
    marker.setAttribute("aria-label", `Show ${item.title} (${index + 1} of ${total})`);
    if (index === 0) marker.setAttribute("aria-current", "true");
    markersFrag.appendChild(marker);
  });

  trackEl.replaceChildren(slidesFrag);
  markersEl.replaceChildren(markersFrag);
}

/**
 * Accessible endless Hero Carousel controller with CSS order parking, reduced-motion awareness, and auto-play.
 */
export function initHeroCarousel(carouselEl, trackEl, markersEl, statusEl) {
  const AUTOPLAY_MS = 4500;
  const hasSiblingCount = CSS.supports("order: sibling-count()");
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  let pendingIndex = null;
  let pendingStartLeft = null;
  let pendingReplayDir = 0;
  let inTripToMarker = false;
  let parkedIndex = null;
  let lastSettledIndex = 0;
  let activeMarkerIndex = 0;
  let announceOnSettle = false;
  let rafId = null;
  let scrollFallbackTimer = null;
  let autoPlayTimer = null;
  let unlockRaf1 = null;
  let unlockRaf2 = null;
  let isPausedByHover = false;
  let isPausedByFocus = false;
  let isPausedByPointer = false;

  const getSlides = () => Array.from(trackEl.children).filter((el) => el.classList.contains("hero-slide"));
  const getMarkers = () => Array.from(markersEl.querySelectorAll("button"));
  const getVisualSlides = (slides) => [...slides].sort((a, b) => a.offsetLeft - b.offsetLeft);

  function setActiveMarker(idx) {
    if (idx === activeMarkerIndex) return;
    activeMarkerIndex = idx;
    getMarkers().forEach((btn, i) => {
      if (i === idx) btn.setAttribute("aria-current", "true");
      else btn.removeAttribute("aria-current");
    });
  }

  function nearestSlideIndex() {
    const slides = getSlides();
    if (!slides.length) return 0;
    const center = trackEl.scrollLeft + trackEl.clientWidth / 2;
    let best = 0;
    let bestDist = Infinity;
    slides.forEach((slide, idx) => {
      const slideCenter = slide.offsetLeft + slide.offsetWidth / 2;
      const dist = Math.abs(slideCenter - center);
      if (dist < bestDist) {
        bestDist = dist;
        best = idx;
      }
    });
    return best;
  }

  function syncChildrenCount(slides) {
    if (!hasSiblingCount && slides.length) {
      trackEl.style.setProperty("--children-count", String(slides.length));
    }
  }

  function clearUnlockFrames() {
    if (unlockRaf1 !== null) cancelAnimationFrame(unlockRaf1);
    if (unlockRaf2 !== null) cancelAnimationFrame(unlockRaf2);
    unlockRaf1 = null;
    unlockRaf2 = null;
  }

  function applyParking(targetIdx, { lockOverflow = true, scrollToTarget = false } = {}) {
    const slides = getSlides();
    if (slides.length < 3) {
      parkedIndex = null;
      trackEl.style.removeProperty("--current");
      return;
    }

    clearUnlockFrames();
    const anchorIdx = targetIdx !== null ? targetIdx : nearestSlideIndex();
    const anchorSlide = slides[anchorIdx];
    const before = anchorSlide ? anchorSlide.offsetLeft : 0;

    trackEl.style.scrollSnapType = "none";
    if (lockOverflow) trackEl.style.overflowX = "hidden";

    if (targetIdx === null) {
      parkedIndex = null;
      trackEl.style.removeProperty("--current");
    } else {
      parkedIndex = targetIdx;
      trackEl.style.setProperty("--current", String(targetIdx));
    }

    const after = anchorSlide ? anchorSlide.offsetLeft : 0;
    if (scrollToTarget && targetIdx !== null) {
      trackEl.scrollTo({ left: after, behavior: "instant" });
    } else if (after !== before) {
      trackEl.scrollBy({ left: after - before, behavior: "instant" });
    }

    trackEl.style.scrollSnapType = "";
    if (lockOverflow) {
      unlockRaf1 = requestAnimationFrame(() => {
        unlockRaf1 = null;
        unlockRaf2 = requestAnimationFrame(() => {
          unlockRaf2 = null;
          trackEl.style.overflowX = "";
        });
      });
    } else {
      trackEl.style.overflowX = "";
    }
  }

  function clearAutoPlay() {
    if (autoPlayTimer !== null) {
      clearTimeout(autoPlayTimer);
      autoPlayTimer = null;
    }
  }

  function canAutoPlay() {
    return (
      !reducedMotionQuery.matches &&
      !isPausedByHover &&
      !isPausedByFocus &&
      !isPausedByPointer &&
      !inTripToMarker &&
      document.visibilityState === "visible" &&
      getSlides().length > 1 &&
      carouselEl.offsetParent !== null
    );
  }

  function scheduleAutoPlay() {
    clearAutoPlay();
    if (!canAutoPlay()) return;
    autoPlayTimer = setTimeout(() => {
      autoPlayTimer = null;
      if (canAutoPlay()) {
        stepBy(1, { fromUser: false });
      }
    }, AUTOPLAY_MS);
  }

  function scrollToDomSlide(slides, targetIdx, { fromUser = true } = {}) {
    if (!slides.length) return;
    const clamped = ((targetIdx % slides.length) + slides.length) % slides.length;
    const targetSlide = slides[clamped];
    if (!targetSlide) return;

    announceOnSettle = fromUser;
    pendingIndex = clamped;
    pendingStartLeft = trackEl.scrollLeft;
    setActiveMarker(clamped);

    const delta = targetSlide.offsetLeft - trackEl.scrollLeft;
    trackEl.scrollBy({ left: delta });
    scheduleAutoPlay();
  }

  function stepBy(dir, { fromUser = true } = {}) {
    const slides = getSlides();
    if (slides.length < 2) return;

    if (inTripToMarker) {
      pendingReplayDir = dir;
      return;
    }

    const baseIdx = pendingIndex !== null ? pendingIndex : nearestSlideIndex();
    if (slides.length < 3) {
      scrollToDomSlide(slides, baseIdx + dir, { fromUser });
      return;
    }

    // Re-sync parking before stepping if somehow unparked
    if (parkedIndex === null) {
      applyParking(baseIdx, { lockOverflow: false });
    }

    const visual = getVisualSlides(slides);
    const vIdx = visual.indexOf(slides[baseIdx]);
    const targetSlide = visual[vIdx + dir] || (dir > 0 ? visual[0] : visual[visual.length - 1]);
    const targetDomIdx = slides.indexOf(targetSlide);
    if (targetDomIdx >= 0) {
      scrollToDomSlide(slides, targetDomIdx, { fromUser });
    }
  }

  function jumpToMarker(targetIdx) {
    const slides = getSlides();
    if (!slides.length || targetIdx < 0 || targetIdx >= slides.length) return;
    const currentIdx = pendingIndex !== null ? pendingIndex : nearestSlideIndex();
    if (targetIdx === currentIdx && !inTripToMarker) return;

    pendingReplayDir = 0;
    if (slides.length >= 3) {
      inTripToMarker = true;
      applyParking(null, { lockOverflow: false });
    }
    scrollToDomSlide(slides, targetIdx, { fromUser: true });
  }

  function handleSettled() {
    const slides = getSlides();
    if (!slides.length) return;

    if (
      pendingIndex !== null &&
      pendingStartLeft !== null &&
      Math.abs(trackEl.scrollLeft - pendingStartLeft) < 2 &&
      Math.abs(slides[pendingIndex].offsetLeft - trackEl.scrollLeft) > 4
    ) {
      return;
    }

    const idx = pendingIndex !== null ? pendingIndex : nearestSlideIndex();
    pendingIndex = null;
    pendingStartLeft = null;
    setActiveMarker(idx);

    const wasTrip = inTripToMarker;
    inTripToMarker = false;

    if (slides.length >= 3 && (parkedIndex !== idx || wasTrip)) {
      applyParking(idx, { lockOverflow: !wasTrip && pendingReplayDir === 0 });
    }

    if (idx !== lastSettledIndex) {
      lastSettledIndex = idx;
      if (announceOnSettle) {
        statusEl.textContent = `Slide ${idx + 1} of ${slides.length}`;
      }
    }
    announceOnSettle = false;

    if (pendingReplayDir !== 0) {
      const dir = pendingReplayDir;
      pendingReplayDir = 0;
      stepBy(dir, { fromUser: true });
      return;
    }

    scheduleAutoPlay();
  }

  carouselEl.addEventListener("click", (e) => {
    const navBtn = e.target.closest("[data-direction]");
    if (navBtn) {
      const dir = navBtn.dataset.direction === "next" ? 1 : -1;
      stepBy(dir, { fromUser: true });
      return;
    }

    const markerBtn = e.target.closest(".carousel-markers button");
    if (markerBtn) {
      const idx = getMarkers().indexOf(markerBtn);
      if (idx >= 0) jumpToMarker(idx);
    }
  });

  carouselEl.addEventListener("pointerenter", () => {
    isPausedByHover = true;
    clearAutoPlay();
  });

  carouselEl.addEventListener("pointerleave", () => {
    isPausedByHover = false;
    scheduleAutoPlay();
  });

  carouselEl.addEventListener("focusin", () => {
    isPausedByFocus = true;
    clearAutoPlay();
  });

  carouselEl.addEventListener("focusout", (e) => {
    if (!carouselEl.contains(e.relatedTarget)) {
      isPausedByFocus = false;
      scheduleAutoPlay();
    }
  });

  trackEl.addEventListener("pointerdown", () => {
    isPausedByPointer = true;
    announceOnSettle = true;
    clearAutoPlay();
  }, { passive: true });

  const resumeAfterPointer = () => {
    if (!isPausedByPointer) return;
    isPausedByPointer = false;
    scheduleAutoPlay();
  };
  window.addEventListener("pointerup", resumeAfterPointer, { passive: true });
  window.addEventListener("pointercancel", resumeAfterPointer, { passive: true });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") clearAutoPlay();
    else scheduleAutoPlay();
  });

  if (typeof reducedMotionQuery.addEventListener === "function") {
    reducedMotionQuery.addEventListener("change", () => {
      if (reducedMotionQuery.matches) clearAutoPlay();
      else scheduleAutoPlay();
    });
  }

  trackEl.addEventListener("scroll", () => {
    if (pendingIndex === null && rafId === null) {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        setActiveMarker(nearestSlideIndex());
      });
    }
    if (!("onscrollend" in window)) {
      clearTimeout(scrollFallbackTimer);
      scrollFallbackTimer = setTimeout(handleSettled, 130);
    }
  }, { passive: true });

  if ("onscrollend" in window) {
    trackEl.addEventListener("scrollend", handleSettled);
  }

  let lastTrackWidth = trackEl.clientWidth;
  new ResizeObserver(() => {
    const nextWidth = trackEl.clientWidth;
    if (!nextWidth || nextWidth === lastTrackWidth) return;
    lastTrackWidth = nextWidth;
    const slides = getSlides();
    const target = slides[lastSettledIndex];
    if (target) {
      trackEl.scrollTo({ left: target.offsetLeft, behavior: "instant" });
    }
  }).observe(trackEl);

  return {
    reset() {
      clearAutoPlay();
      clearUnlockFrames();
      pendingIndex = null;
      pendingStartLeft = null;
      pendingReplayDir = 0;
      inTripToMarker = false;
      lastSettledIndex = 0;
      activeMarkerIndex = -1;
      announceOnSettle = false;

      const slides = getSlides();
      syncChildrenCount(slides);
      setActiveMarker(0);
      if (slides.length >= 3) {
        applyParking(0, { lockOverflow: false, scrollToTarget: true });
      } else {
        trackEl.style.removeProperty("--current");
        trackEl.scrollTo({ left: 0, behavior: "instant" });
      }
      statusEl.textContent = "";
      scheduleAutoPlay();
    },
    pause() {
      clearAutoPlay();
    },
    resume() {
      scheduleAutoPlay();
    },
  };
}

/**
 * Responsive site navigation following the navbar guide (ResizeObserver + popover toggle).
 */
export function initResponsiveNavbar(headerEl, menuEl) {
  const innerEl = headerEl.querySelector(".header-inner");
  let lastCollapsedWidth = 0;

  function syncLayout() {
    const hasPopoverSelector = CSS.supports("selector(:popover-open)");
    const wasOpen =
      (hasPopoverSelector && menuEl.matches(":popover-open")) ||
      menuEl.classList.contains(":popover-open");
    const currentlyWide = headerEl.classList.contains("is-wide");

    if (!currentlyWide && innerEl.clientWidth <= lastCollapsedWidth) {
      return;
    }

    headerEl.classList.add("is-measuring");
    headerEl.classList.add("is-wide");
    menuEl.removeAttribute("popover");

    const fitsInline = innerEl.scrollWidth <= innerEl.clientWidth + 2;

    if (!fitsInline) {
      lastCollapsedWidth = innerEl.clientWidth;
      headerEl.classList.remove("is-wide");
      menuEl.setAttribute("popover", "auto");
      if (wasOpen && typeof menuEl.showPopover === "function") {
        try {
          menuEl.showPopover();
        } catch {
          // Ignore if already open or unsupported
        }
      }
    } else {
      lastCollapsedWidth = 0;
    }

    requestAnimationFrame(() => {
      headerEl.classList.remove("is-measuring");
    });
  }

  const ro = new ResizeObserver(() => syncLayout());
  ro.observe(innerEl);
  ro.observe(menuEl);
  syncLayout();
  initScrollHideHeader(headerEl);
}

/**
 * Scroll-hide fallback for sticky header when CSS container scroll-state queries are unavailable.
 */
export function initScrollHideHeader(headerEl) {
  if (!headerEl || headerEl.dataset.scrollHideInit) return;
  headerEl.dataset.scrollHideInit = "1";
  if (CSS.supports("container-type", "scroll-state")) return;

  let lastY = scrollY;
  addEventListener(
    "scroll",
    () => {
      const y = Math.max(0, Math.min(scrollY, document.documentElement.scrollHeight - innerHeight));
      if (y === lastY) return;
      headerEl.classList.toggle("is-hidden", y > lastY && y > headerEl.offsetHeight);
      lastY = y;
    },
    { passive: true }
  );
}

/**
 * Accessible horizontal tablist controller with roving focus fallback and in-view scrolling.
 */
export function initShowcaseTabs(tablistEl, panelEl, onSelect) {
  if (!tablistEl) return;
  const tabs = Array.from(tablistEl.querySelectorAll('[role="tab"]'));
  if (!tabs.length) return;

  const hasNativeFocusGroup = Object.hasOwn(HTMLElement.prototype, "focusGroup");

  function syncTabState(selectedTab) {
    for (const tab of tabs) {
      const isSelected = tab === selectedTab;
      tab.setAttribute("aria-selected", String(isSelected));
      tab.toggleAttribute("focusgroupstart", isSelected);
      if (!hasNativeFocusGroup) {
        tab.tabIndex = isSelected ? 0 : -1;
      }
    }
    if (panelEl && selectedTab.id) {
      panelEl.setAttribute("aria-labelledby", selectedTab.id);
    }
    selectedTab.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
  }

  function activateTab(tab) {
    if (!tab) return;
    syncTabState(tab);
    if (onSelect) onSelect(tab.dataset.showcase || "");
  }

  if (!hasNativeFocusGroup) {
    const initial = tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0];
    syncTabState(initial);

    tablistEl.addEventListener("keydown", (e) => {
      const current = e.target.closest('[role="tab"]');
      if (!current) return;
      const idx = tabs.indexOf(current);
      if (idx < 0) return;

      const isRtl = getComputedStyle(tablistEl).direction === "rtl";
      const prevKey = isRtl ? "ArrowRight" : "ArrowLeft";
      const nextKey = isRtl ? "ArrowLeft" : "ArrowRight";

      let targetIdx = -1;
      if (e.key === nextKey) targetIdx = (idx + 1) % tabs.length;
      else if (e.key === prevKey) targetIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") targetIdx = 0;
      else if (e.key === "End") targetIdx = tabs.length - 1;

      if (targetIdx >= 0) {
        e.preventDefault();
        tabs[targetIdx].focus();
      }
    });
  }

  tablistEl.addEventListener("click", (e) => {
    const tab = e.target.closest('[role="tab"]');
    if (tab && tab.getAttribute("aria-selected") !== "true") {
      activateTab(tab);
    }
  });
}

/**
 * Scrollability edge fade fallback when scroll-driven animations are unavailable.
 */
export function initFadeScrollers(root = document) {
  if (CSS.supports("animation-timeline", "scroll()")) return;

  for (const scroller of root.querySelectorAll(".fade-scroller")) {
    if (scroller.dataset.fadeInit) continue;
    scroller.dataset.fadeInit = "1";

    const update = () => {
      const maxScroll = scroller.scrollWidth - scroller.clientWidth;
      scroller.classList.toggle("more-start", scroller.scrollLeft > 8);
      scroller.classList.toggle("more-end", maxScroll - scroller.scrollLeft > 8);
    };

    scroller.addEventListener("scroll", update, { passive: true });
    new ResizeObserver(update).observe(scroller);
    new MutationObserver(update).observe(scroller, { childList: true });
    update();
  }
}
