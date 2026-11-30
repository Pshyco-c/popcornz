/**
 * Custom cinema video player with inside-player Server & Quality popovers and HLS/MP4 playback.
 */

import { extractStreams } from "./api.js";
import { recordPlayback } from "./storage.js";
import { createEl } from "./ui.js";

const HLS_CDN = "https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js";
let hlsLoadPromise = null;

function loadHlsJs() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (!hlsLoadPromise) {
    hlsLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = HLS_CDN;
      script.async = true;
      script.onload = () => resolve(window.Hls);
      script.onerror = () => reject(new Error("Failed to load player engine"));
      document.head.appendChild(script);
    });
  }
  return hlsLoadPromise;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

function syncSliderCss(slider) {
  slider.style.setProperty("--attr-min", slider.min || "0");
  slider.style.setProperty("--attr-max", slider.max || "100");
  slider.style.setProperty("--control-value", slider.value);
}

function setHiddenAttr(el, shouldHide) {
  el.toggleAttribute("hidden", Boolean(shouldHide));
}

function formatBandwidth(bps) {
  if (!bps || bps <= 0) return "";
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`;
  return `${Math.round(bps / 1000)} kbps`;
}

export function parseMasterM3u8(m3u8Text, masterUrl) {
  const lines = m3u8Text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const qualities = [];
  const seen = new Set();

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.toUpperCase().startsWith("#EXT-X-STREAM-INF:")) continue;

    const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    const bwMatch = line.match(/BANDWIDTH=(\d+)/i);

    const width = resMatch ? Number(resMatch[1]) : 0;
    const height = resMatch ? Number(resMatch[2]) : 0;
    const bandwidth = bwMatch ? Number(bwMatch[1]) : 0;

    let nextLine = "";
    for (let j = i + 1; j < lines.length; j += 1) {
      if (!lines[j].startsWith("#")) {
        nextLine = lines[j];
        i = j;
        break;
      }
    }

    if (nextLine) {
      let fullUrl = "";
      try {
        fullUrl = new URL(nextLine, masterUrl).href;
      } catch {
        continue;
      }
      if (!seen.has(fullUrl)) {
        seen.add(fullUrl);
        qualities.push({
          label: height ? `${height}p` : (bandwidth ? `${Math.round(bandwidth / 1000)} kbps` : "Stream"),
          width,
          height,
          bandwidth,
          url: fullUrl,
        });
      }
    }
  }

  return qualities.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
}

export async function getQualities(masterUrl, signal) {
  const absoluteMaster = new URL(masterUrl, location.origin).href;
  const res = await fetch(absoluteMaster, { signal });
  if (!res.ok) return [];
  const text = await res.text();
  return parseMasterM3u8(text, res.url || absoluteMaster);
}

function positionPopoverFallback(panel, fallbackTrigger) {
  panel.addEventListener("toggle", (e) => {
    if (e.newState !== "open" || CSS.supports("position-area", "block-end")) return;
    const trigger = e.source || fallbackTrigger;
    if (!trigger) return;
    const tr = trigger.getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - pr.width - 8, tr.right - pr.width));
    const aboveTop = tr.top - pr.height - 8;
    const top = aboveTop >= 8 ? aboveTop : Math.min(window.innerHeight - pr.height - 8, tr.bottom + 8);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  });
}

export class CustomCinemaPlayer {
  constructor(els) {
    this.els = els;
    this.hls = null;
    this.extractAbort = null;
    this.sources = [];
    this.activeSourceIndex = 0;
    this.qualityOptions = [];
    this.selectedQualityKey = "auto";
    this.activeServerName = "";
    this.selectedServer = "auto";
    this.servers = [{ id: "auto", label: "Auto (Fastest)" }];
    this.lastRequest = null;
    this.isScrubbing = false;
    this.hideTimer = null;

    // Disable browser default controls now that custom player UI is active
    this.els.video.controls = false;
    if (document.pictureInPictureEnabled) {
      this.els.pipBtn.hidden = false;
    }

    syncSliderCss(this.els.seekSlider);
    syncSliderCss(this.els.volumeSlider);

    positionPopoverFallback(this.els.serverPanel, this.els.serverBtn);
    positionPopoverFallback(this.els.qualityPanel, this.els.qualityBtn);

    this.bindEvents();
    this.renderServerOptions();
  }

  setServers(serverList) {
    this.servers = [{ id: "auto", label: "Auto (Fastest)" }, ...(serverList || [])];
    this.renderServerOptions();
  }

  bindEvents() {
    const v = this.els.video;

    this.els.bigPlayBtn.addEventListener("click", () => {
      if (this.lastRequest) this.play(this.lastRequest);
    });

    this.els.cancelBtn.addEventListener("click", () => this.cancelExtraction());
    this.els.retryBtn.addEventListener("click", () => {
      if (this.lastRequest) this.play(this.lastRequest);
    });
    this.els.closeTrailerBtn.addEventListener("click", () => this.hideTrailer());

    // Play / Pause & Seek
    this.els.playBtn.addEventListener("click", () => this.togglePlay());
    v.addEventListener("click", () => {
      if (!this.els.root.classList.contains("is-idle")) this.togglePlay();
    });
    v.addEventListener("dblclick", () => this.toggleFullscreen());

    this.els.rewBtn.addEventListener("click", () => this.seekBy(-10));
    this.els.fwdBtn.addEventListener("click", () => this.seekBy(10));

    this.els.muteBtn.addEventListener("click", () => {
      v.muted = !v.muted;
      this.syncVolumeUI();
    });

    this.els.volumeSlider.addEventListener("input", () => {
      v.volume = Number(this.els.volumeSlider.value);
      if (v.volume > 0 && v.muted) v.muted = false;
      this.syncVolumeUI();
    });

    this.els.seekSlider.addEventListener("input", () => {
      this.isScrubbing = true;
      syncSliderCss(this.els.seekSlider);
      if (Number.isFinite(v.duration) && v.duration > 0) {
        const previewSec = (Number(this.els.seekSlider.value) / 1000) * v.duration;
        this.els.timeText.textContent = `${formatTime(previewSec)} / ${formatTime(v.duration)}`;
      }
    });

    this.els.seekSlider.addEventListener("change", () => {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        v.currentTime = (Number(this.els.seekSlider.value) / 1000) * v.duration;
      }
      this.isScrubbing = false;
    });

    this.els.pipBtn.addEventListener("click", async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await v.requestPictureInPicture();
      } catch {
        // Ignore PiP rejection
      }
    });

    this.els.fsBtn.addEventListener("click", () => this.toggleFullscreen());
    document.addEventListener("fullscreenchange", () => this.syncFullscreenUI());

    // Video state listeners
    v.addEventListener("play", () => this.syncPlayUI());
    v.addEventListener("pause", () => this.syncPlayUI());
    v.addEventListener("ended", () => this.syncPlayUI());
    v.addEventListener("volumechange", () => this.syncVolumeUI());
    v.addEventListener("loadedmetadata", () => this.syncProgressUI());
    v.addEventListener("timeupdate", () => this.syncProgressUI());
    v.addEventListener("progress", () => this.syncBufferedUI());

    // Auto-hide controls on idle pointer movement during playback
    const bumpActivity = () => {
      this.els.root.classList.remove("is-controls-hidden");
      clearTimeout(this.hideTimer);
      if (!v.paused && !v.ended) {
        this.hideTimer = setTimeout(() => {
          this.els.root.classList.add("is-controls-hidden");
        }, 2800);
      }
    };
    this.els.root.addEventListener("pointermove", bumpActivity);
    this.els.root.addEventListener("pointerdown", bumpActivity);
    this.els.root.addEventListener("mouseleave", () => {
      if (!v.paused && !v.ended) {
        clearTimeout(this.hideTimer);
        this.hideTimer = setTimeout(() => {
          this.els.root.classList.add("is-controls-hidden");
        }, 900);
      }
    });

    // Keyboard shortcuts when not typing in inputs
    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (this.els.root.classList.contains("is-idle") || !this.els.trailerStage.hidden) return;

      if (e.key === " " || e.key.toLowerCase() === "k") {
        if (tag === "BUTTON") return;
        e.preventDefault();
        this.togglePlay();
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        this.toggleFullscreen();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        v.muted = !v.muted;
        this.syncVolumeUI();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        this.seekBy(-10);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        this.seekBy(10);
      }
    });
  }

  togglePlay() {
    const v = this.els.video;
    if (v.paused || v.ended) v.play().catch(() => {});
    else v.pause();
  }

  seekBy(delta) {
    const v = this.els.video;
    if (!Number.isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta));
    this.syncProgressUI();
  }

  async toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await this.els.root.requestFullscreen();
    } catch {
      // Ignore fullscreen denial
    }
  }

  syncFullscreenUI() {
    const isFs = document.fullscreenElement === this.els.root;
    setHiddenAttr(this.els.iconFsEnter, isFs);
    setHiddenAttr(this.els.iconFsExit, !isFs);
  }

  syncPlayUI() {
    const playing = !this.els.video.paused && !this.els.video.ended;
    this.els.root.classList.toggle("is-playing", playing);
    setHiddenAttr(this.els.iconPlay, playing);
    setHiddenAttr(this.els.iconPause, !playing);
    this.els.playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
    if (!playing) {
      clearTimeout(this.hideTimer);
      this.els.root.classList.remove("is-controls-hidden");
    }
  }

  syncVolumeUI() {
    const v = this.els.video;
    const muted = v.muted || v.volume === 0;
    setHiddenAttr(this.els.iconVolOn, muted);
    setHiddenAttr(this.els.iconVolOff, !muted);
    this.els.muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
    this.els.volumeSlider.value = muted ? "0" : String(v.volume);
    syncSliderCss(this.els.volumeSlider);
  }

  syncProgressUI() {
    const v = this.els.video;
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    const cur = Number.isFinite(v.currentTime) ? v.currentTime : 0;
    if (!this.isScrubbing && dur > 0) {
      this.els.seekSlider.value = String(Math.round((cur / dur) * 1000));
      syncSliderCss(this.els.seekSlider);
    }
    this.els.timeText.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
  }

  syncBufferedUI() {
    const v = this.els.video;
    if (!Number.isFinite(v.duration) || v.duration <= 0 || !v.buffered.length) {
      this.els.bufferFill.style.setProperty("--buffered", "0%");
      return;
    }
    const end = v.buffered.end(v.buffered.length - 1);
    const pct = Math.min(100, Math.max(0, (end / v.duration) * 100));
    this.els.bufferFill.style.setProperty("--buffered", `${pct.toFixed(1)}%`);
  }

  destroyMedia() {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    const v = this.els.video;
    v.pause();
    v.removeAttribute("src");
    v.load();
    this.els.trailerIframe.removeAttribute("src");
    this.els.seekSlider.value = "0";
    syncSliderCss(this.els.seekSlider);
    this.els.bufferFill.style.setProperty("--buffered", "0%");
    this.els.timeText.textContent = "0:00 / 0:00";
    this.syncPlayUI();
  }

  setIdleRequest(request) {
    this.lastRequest = { ...request };
    const epTag = request.mediaType === "tv" ? ` · S${request.season} E${request.episode}` : "";
    this.els.topTitle.textContent = `${request.title}${epTag}`;
    this.els.bigPlayCaption.textContent =
      request.mediaType === "tv" ? `Watch S${request.season} E${request.episode}` : "Play Now";
  }

  showTrailer(youtubeKey) {
    if (!youtubeKey) return;
    if (this.extractAbort) {
      this.extractAbort.abort();
      this.extractAbort = null;
    }
    this.destroyMedia();
    this.els.loadingOverlay.hidden = true;
    this.els.errorOverlay.hidden = true;
    this.els.trailerStage.hidden = false;
    this.els.trailerIframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeKey)}?autoplay=1&rel=0`;
  }

  hideTrailer() {
    this.els.trailerIframe.removeAttribute("src");
    this.els.trailerStage.hidden = true;
  }

  cancelExtraction() {
    if (this.extractAbort) {
      this.extractAbort.abort();
      this.extractAbort = null;
    }
    this.destroyMedia();
    this.els.loadingOverlay.hidden = true;
    this.els.errorOverlay.hidden = true;
    this.els.posterOverlay.hidden = false;
    this.els.root.classList.add("is-idle");
  }

  renderServerOptions() {
    const frag = document.createDocumentFragment();
    for (const srv of this.servers) {
      const btn = createEl("button", "popover-option", srv.label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(srv.id === this.selectedServer));
      btn.addEventListener("click", () => {
        this.selectedServer = srv.id;
        this.els.serverLabel.textContent = `Server: ${srv.id === "auto" ? "Auto" : srv.label}`;
        this.renderServerOptions();
        if (typeof this.els.serverPanel.hidePopover === "function") {
          try { this.els.serverPanel.hidePopover(); } catch {}
        }
        if (this.lastRequest) {
          this.play({ ...this.lastRequest });
        }
      });
      frag.appendChild(btn);
    }
    this.els.serverList.replaceChildren(frag);
  }

  async buildQualityOptions(signal) {
    const options = [];
    const primarySource = this.sources[this.activeSourceIndex];

    // Prefer variants parsed from the master M3U8 (either pre-parsed by backend or via parseMasterM3u8)
    let masterVariants = [];
    if (primarySource && primarySource.media === "hls") {
      if (Array.isArray(primarySource.variants) && primarySource.variants.length) {
        masterVariants = primarySource.variants.map((v) => ({
          label: v.label,
          width: v.width || 0,
          height: v.height || 0,
          bandwidth: v.bandwidth || 0,
          url: new URL(v.stream, location.origin).href,
        }));
      } else {
        try {
          masterVariants = await getQualities(primarySource.stream, signal);
        } catch {
          masterVariants = [];
        }
      }
    }

    // Merge any additional HLS levels discovered by hls.js
    if (this.hls && Array.isArray(this.hls.levels) && this.hls.levels.length) {
      this.hls.levels.forEach((lvl, idx) => {
        const h = lvl.height || 0;
        const bw = lvl.bitrate || 0;
        const label = h ? `${h}p` : (bw ? `${Math.round(bw / 1000)} kbps` : `Level ${idx + 1}`);
        const exists = masterVariants.some((v) => v.height === h && (h > 0 || v.bandwidth === bw));
        if (!exists) {
          const lvlUrl = Array.isArray(lvl.url) ? lvl.url[0] : (lvl.url || primarySource.stream);
          masterVariants.push({
            label,
            width: lvl.width || 0,
            height: h,
            bandwidth: bw,
            url: new URL(lvlUrl, location.origin).href,
            hlsLevelIndex: idx,
          });
        }
      });
      masterVariants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    }

    if (masterVariants.length > 1) {
      options.push({
        key: "auto",
        label: "Auto",
        meta: "Adaptive",
        kind: "auto",
        sourceIndex: this.activeSourceIndex,
        url: new URL(primarySource.stream, location.origin).href,
      });
    }

    masterVariants.forEach((v, idx) => {
      options.push({
        key: `variant:${this.activeSourceIndex}:${idx}:${v.label}`,
        label: v.label,
        meta: formatBandwidth(v.bandwidth),
        kind: "hls-variant",
        sourceIndex: this.activeSourceIndex,
        height: v.height,
        bandwidth: v.bandwidth,
        hlsLevelIndex: v.hlsLevelIndex,
        url: v.url,
      });
    });

    // Include any additional distinct sources returned by /api/extract (multi-source HLS or MP4)
    this.sources.forEach((src, idx) => {
      if (idx === this.activeSourceIndex && masterVariants.length > 0) return;
      const srcUrl = new URL(src.stream, location.origin).href;
      if (options.some((opt) => opt.url === srcUrl)) return;
      options.push({
        key: `source:${idx}`,
        label: src.quality || `Source ${idx + 1}`,
        meta: src.media.toUpperCase(),
        kind: "source",
        sourceIndex: idx,
        media: src.media,
        url: srcUrl,
      });
    });

    this.qualityOptions = options;
    if (!options.some((o) => o.key === this.selectedQualityKey)) {
      this.selectedQualityKey = options[0]?.key || "auto";
    }
    this.renderQualityOptions();
  }

  renderQualityOptions() {
    const frag = document.createDocumentFragment();
    for (const opt of this.qualityOptions) {
      const btn = createEl("button", "popover-option");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(opt.key === this.selectedQualityKey));

      const labelSpan = createEl("span", "", opt.label);
      btn.appendChild(labelSpan);
      if (opt.meta) {
        btn.appendChild(createEl("span", "popover-option-meta", opt.meta));
      }

      btn.addEventListener("click", () => {
        this.selectQualityOption(opt);
        if (typeof this.els.qualityPanel.hidePopover === "function") {
          try { this.els.qualityPanel.hidePopover(); } catch {}
        }
      });
      frag.appendChild(btn);
    }

    this.els.qualityList.replaceChildren(frag);
    this.els.qualityBtn.hidden = this.qualityOptions.length === 0;
    this.syncQualityLabel();
  }

  syncQualityLabel(liveLevel = null) {
    const active = this.qualityOptions.find((o) => o.key === this.selectedQualityKey) || this.qualityOptions[0];
    if (!active) {
      this.els.qualityLabel.textContent = "Quality: Auto";
      return;
    }

    let display = active.label;
    if (active.kind === "auto" && liveLevel && liveLevel.height) {
      display = `Auto (${liveLevel.height}p)`;
    }
    this.els.qualityLabel.textContent = `Quality: ${display}`;

    if (this.activeServerName) {
      const mediaKind = (this.sources[this.activeSourceIndex]?.media || "hls").toUpperCase();
      this.els.activeBadge.textContent = `${this.activeServerName} · ${display} · ${mediaKind}`;
      this.els.activeBadge.hidden = false;
    }
  }

  findMatchingHlsLevel(opt) {
    if (!this.hls || !Array.isArray(this.hls.levels) || !this.hls.levels.length) return -1;
    if (typeof opt.hlsLevelIndex === "number" && this.hls.levels[opt.hlsLevelIndex]) {
      return opt.hlsLevelIndex;
    }
    return this.hls.levels.findIndex((lvl) => {
      const lvlUrls = Array.isArray(lvl.url) ? lvl.url : [lvl.url];
      if (opt.url && lvlUrls.some((u) => u && new URL(u, location.origin).href === opt.url)) {
        return true;
      }
      if (opt.height && lvl.height === opt.height) {
        return !opt.bandwidth || !lvl.bitrate || Math.abs(lvl.bitrate - opt.bandwidth) < 50_000;
      }
      return false;
    });
  }

  async selectQualityOption(opt) {
    this.selectedQualityKey = opt.key;
    this.renderQualityOptions();

    const source = this.sources[opt.sourceIndex];
    if (!source) return;

    // 1. Instant ABR switch when staying on the active master HLS stream via hls.js
    if (this.hls && opt.sourceIndex === this.activeSourceIndex) {
      if (opt.kind === "auto") {
        this.hls.currentLevel = -1;
        this.syncQualityLabel();
        return;
      }
      const levelIdx = this.findMatchingHlsLevel(opt);
      if (levelIdx >= 0) {
        this.hls.currentLevel = levelIdx;
        this.syncQualityLabel();
        return;
      }
    }

    // 2. Otherwise reload the target variant/source URL seamlessly while preserving timestamp
    const v = this.els.video;
    const resumeTime = Number.isFinite(v.currentTime) ? v.currentTime : 0;
    const shouldPlay = !v.paused && !v.ended;
    this.activeSourceIndex = opt.sourceIndex;
    await this.loadMediaStream(opt.url, opt.media || source.media, {
      resumeTime,
      shouldPlay,
      isMasterPlaylist: opt.kind === "auto",
    });
  }

  async play(request) {
    if (this.extractAbort) this.extractAbort.abort();
    this.hideTrailer();
    this.destroyMedia();

    this.lastRequest = { ...request };
    this.extractAbort = new AbortController();
    this.qualityOptions = [];
    this.selectedQualityKey = "auto";
    this.activeServerName = "";

    this.els.root.classList.remove("is-idle");
    this.els.posterOverlay.hidden = true;
    this.els.loadingOverlay.hidden = false;
    this.els.errorOverlay.hidden = true;
    this.els.activeBadge.hidden = true;
    this.els.qualityBtn.hidden = true;

    const epTag = request.mediaType === "tv" ? ` · S${request.season} E${request.episode}` : "";
    this.els.topTitle.textContent = `${request.title}${epTag}`;
    const chosenLabel =
      this.servers.find((s) => s.id === this.selectedServer)?.label || this.selectedServer;
    this.els.loadingText.textContent =
      this.selectedServer === "auto"
        ? `Finding best stream for ${request.title}${epTag}…`
        : `Connecting to ${chosenLabel} for ${request.title}${epTag}…`;
    this.els.liveStatus.textContent = `Loading ${request.title}${epTag}`;

    if (request.backdropUrl) {
      this.els.video.poster = request.backdropUrl;
    }

    try {
      const data = await extractStreams({
        mediaType: request.mediaType,
        id: request.id,
        season: request.season,
        episode: request.episode,
        city: this.selectedServer,
        signal: this.extractAbort.signal,
      });

      this.sources = data.sources || [];
      if (!this.sources.length) {
        throw new Error("No playable streams returned.");
      }

      this.activeServerName = data.server
        ? data.server.charAt(0).toUpperCase() + data.server.slice(1)
        : "Ready";
      this.els.serverLabel.textContent =
        this.selectedServer === "auto"
          ? `Server: Auto (${this.activeServerName})`
          : `Server: ${this.activeServerName}`;

      this.activeSourceIndex = 0;
      await this.buildQualityOptions(this.extractAbort.signal);
      const primary = this.sources[0];
      await this.loadMediaStream(primary.stream, primary.media, {
        resumeTime: 0,
        shouldPlay: true,
        isMasterPlaylist: true,
      });

      if (request.item) {
        recordPlayback(request.item, { season: request.season, episode: request.episode });
      }
      this.els.loadingOverlay.hidden = true;
      this.els.liveStatus.textContent = `Playing ${request.title}${epTag}`;
    } catch (err) {
      if (err.name === "AbortError") return;
      this.els.loadingOverlay.hidden = true;
      this.els.errorOverlay.hidden = false;
      this.els.errorMsg.textContent = err.message || "Stream unavailable.";
      this.els.liveStatus.textContent = `Stream error: ${err.message}`;
    } finally {
      this.extractAbort = null;
    }
  }

  async loadMediaStream(streamUrl, mediaType, { resumeTime = 0, shouldPlay = true, isMasterPlaylist = false } = {}) {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }

    const v = this.els.video;
    const seekAndPlay = () => {
      if (resumeTime > 0.5 && Number.isFinite(v.duration) && resumeTime < v.duration) {
        v.currentTime = resumeTime;
      }
      if (shouldPlay) v.play().catch(() => {});
    };

    if (mediaType === "mp4") {
      v.src = streamUrl;
      v.addEventListener("loadedmetadata", seekAndPlay, { once: true });
      if (shouldPlay) v.play().catch(() => {});
      return;
    }

    try {
      const HlsLib = await loadHlsJs();
      if (HlsLib && HlsLib.isSupported()) {
        this.hls = new HlsLib({
          enableWorker: true,
          lowLatencyMode: false,
          startPosition: resumeTime > 0.5 ? resumeTime : -1,
        });
        this.hls.loadSource(streamUrl);
        this.hls.attachMedia(v);
        this.hls.on(HlsLib.Events.MANIFEST_PARSED, (_, parsedData) => {
          if (isMasterPlaylist && parsedData.levels && parsedData.levels.length) {
            this.buildQualityOptions();
          }
          if (shouldPlay) v.play().catch(() => {});
        });
        this.hls.on(HlsLib.Events.LEVEL_SWITCHED, (_, levelData) => {
          const lvl = this.hls && this.hls.levels ? this.hls.levels[levelData.level] : null;
          this.syncQualityLabel(lvl);
        });
        this.hls.on(HlsLib.Events.ERROR, (_, eventData) => {
          if (eventData.fatal) {
            if (eventData.type === HlsLib.ErrorTypes.NETWORK_ERROR) this.hls.startLoad();
            else if (eventData.type === HlsLib.ErrorTypes.MEDIA_ERROR) this.hls.recoverMediaError();
          }
        });
        return;
      }
    } catch {
      // Fall back to native HLS check
    }

    if (v.canPlayType("application/vnd.apple.mpegurl")) {
      v.src = streamUrl;
      v.addEventListener("loadedmetadata", seekAndPlay, { once: true });
      if (shouldPlay) v.play().catch(() => {});
    } else {
      this.els.errorOverlay.hidden = false;
      this.els.errorMsg.textContent = "Your browser does not support HLS playback.";
    }
  }
}
