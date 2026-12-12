/* ============================================================
   GetX — site behaviour
   Vanilla JS, no dependencies, no build step.
   ------------------------------------------------------------
   1. Theme (dark default, light preview, persisted)
   2. Mobile navigation
   3. Screenshot tabs (keyboard friendly)
   4. Scroll reveal + nav state + active section
   5. GitHub release wiring for the Download buttons
   6. Missing-screenshot graceful fallback
   ============================================================ */
(function () {
  "use strict";

  var REPO = "XN-25/GetX";
  var RELEASES_LATEST = "https://github.com/" + REPO + "/releases/latest";
  var API_LATEST = "https://api.github.com/repos/" + REPO + "/releases/latest";
  var CACHE_KEY = "getx:release:v1";
  var CACHE_TTL = 10 * 60 * 1000; // 10 minutes

  var doc = document;
  var root = doc.documentElement;
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ── 1. Theme ───────────────────────────────────────────── */
  var themeToggle = doc.getElementById("themeToggle");
  var stored = null;
  try { stored = localStorage.getItem("getx:theme"); } catch (e) {}

  function applyTheme(theme, announce) {
    var light = theme === "light";
    root.setAttribute("data-theme", light ? "light" : "dark");
    var meta = doc.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#fbfcfd" : "#07080a");
    if (themeToggle) {
      themeToggle.setAttribute("aria-pressed", light ? "true" : "false");
      themeToggle.setAttribute("aria-label", light ? "Switch to dark theme" : "Switch to light theme");
    }
    if (announce) {
      try { localStorage.setItem("getx:theme", theme); } catch (e) {}
    }
  }

  // Dark is the intended default for this site; a stored choice always wins.
  applyTheme(stored === "light" ? "light" : "dark", false);

  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
      applyTheme(next, true);
    });
  }

  /* ── 2. Mobile navigation ───────────────────────────────── */
  var burger = doc.getElementById("navBurger");
  var navLinks = doc.getElementById("navLinks");

  function closeNav() {
    if (!burger || !navLinks) return;
    navLinks.classList.remove("is-open");
    burger.setAttribute("aria-expanded", "false");
    burger.setAttribute("aria-label", "Open menu");
  }

  if (burger && navLinks) {
    burger.addEventListener("click", function () {
      var open = navLinks.classList.toggle("is-open");
      burger.setAttribute("aria-expanded", open ? "true" : "false");
      burger.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    });
    navLinks.addEventListener("click", function (ev) {
      if (ev.target.closest("a")) closeNav();
    });
    doc.addEventListener("click", function (ev) {
      if (!navLinks.contains(ev.target) && !burger.contains(ev.target)) closeNav();
    });
    doc.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") closeNav();
    });
  }

  /* ── 3. Screenshot tabs ─────────────────────────────────── */
  var tabs = Array.prototype.slice.call(doc.querySelectorAll('.tab[role="tab"]'));

  function activateTab(tab, focus) {
    if (!tab) return;
    tabs.forEach(function (t) {
      var selected = t === tab;
      t.classList.toggle("is-active", selected);
      t.setAttribute("aria-selected", selected ? "true" : "false");
      t.setAttribute("tabindex", selected ? "0" : "-1");
      var panel = doc.getElementById(t.getAttribute("aria-controls"));
      if (panel) {
        panel.classList.toggle("is-active", selected);
        panel.hidden = !selected;
      }
    });
    if (focus) tab.focus();
  }

  // Only one panel should start visible.
  tabs.forEach(function (t) {
    var panel = doc.getElementById(t.getAttribute("aria-controls"));
    var active = t.classList.contains("is-active");
    t.setAttribute("tabindex", active ? "0" : "-1");
    if (panel) panel.hidden = !active;
    t.addEventListener("click", function () { activateTab(t); });
    t.addEventListener("keydown", function (ev) {
      var idx = tabs.indexOf(t);
      var next = null;
      if (ev.key === "ArrowRight") next = tabs[(idx + 1) % tabs.length];
      else if (ev.key === "ArrowLeft") next = tabs[(idx - 1 + tabs.length) % tabs.length];
      else if (ev.key === "Home") next = tabs[0];
      else if (ev.key === "End") next = tabs[tabs.length - 1];
      if (next) { ev.preventDefault(); activateTab(next, true); }
    });
  });

  /* ── 4. Reveal, nav state, active link ──────────────────── */
  var revealEls = Array.prototype.slice.call(doc.querySelectorAll(".reveal"));

  if (!("IntersectionObserver" in window) || reduceMotion) {
    revealEls.forEach(function (el) { el.classList.add("is-in"); });
  } else {
    var revealObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-in");
        revealObs.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.06 });
    revealEls.forEach(function (el, i) {
      el.style.transitionDelay = Math.min(i % 4, 3) * 55 + "ms";
      revealObs.observe(el);
    });
  }

  var nav = doc.getElementById("nav");
  function onScroll() {
    if (nav) nav.classList.toggle("is-scrolled", window.scrollY > 8);
  }
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // Highlight the nav link of the section in view.
  var navAnchors = Array.prototype.slice.call(doc.querySelectorAll('.nav__links a[href^="#"]'));
  var sections = navAnchors
    .map(function (a) { return doc.querySelector(a.getAttribute("href")); })
    .filter(Boolean);

  if ("IntersectionObserver" in window && sections.length) {
    var sectionObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        navAnchors.forEach(function (a) {
          a.classList.toggle("is-current", a.getAttribute("href") === "#" + entry.target.id);
        });
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    sections.forEach(function (s) { sectionObs.observe(s); });
  }

  /* ── 5. GitHub release wiring ───────────────────────────── */
  var downloadLinks = Array.prototype.slice.call(doc.querySelectorAll(".download-link"));
  var versionTexts = Array.prototype.slice.call(doc.querySelectorAll("[data-version-text]"));
  var downloadMeta = doc.getElementById("downloadMeta");

  function scoreAsset(asset) {
    var name = String(asset.name || "").toLowerCase();
    if (!/\.(exe|msi)$/.test(name)) return -1;
    if (/\.sig$|\.sha|\.txt$|\.json$/.test(name)) return -1;
    var score = 10;
    if (/setup\.exe$/.test(name)) score += 12;      // Tauri NSIS installer
    if (/\.msi$/.test(name)) score += 8;
    if (/(x64|x86_64|amd64)/.test(name)) score += 6;
    if (/(arm64|aarch64)/.test(name)) score -= 9;
    if (/(armv7|i686|32-bit|x86[^_]|ia32)/.test(name)) score -= 6;
    if (/(portable)/.test(name)) score -= 2;
    return score;
  }

  function pickWindowsAsset(release) {
    var assets = Array.isArray(release && release.assets) ? release.assets.slice() : [];
    var scored = assets
      .map(function (a) { return { asset: a, score: scoreAsset(a) }; })
      .filter(function (x) { return x.score >= 0; })
      .sort(function (a, b) { return b.score - a.score; });
    return scored.length ? scored[0].asset : null;
  }

  function setVersion(version) {
    if (!version) return;
    versionTexts.forEach(function (el) { el.textContent = version; });
  }

  function wireRelease(release) {
    var asset = pickWindowsAsset(release);
    var href = asset && asset.browser_download_url ? asset.browser_download_url : RELEASES_LATEST;
    downloadLinks.forEach(function (link) {
      link.href = href;
      if (asset && asset.name) {
        link.setAttribute("title", "Download " + asset.name);
        link.setAttribute("download", asset.name);
      }
    });
    var tag = release && release.tag_name ? String(release.tag_name) : "";
    if (tag) setVersion(tag.charAt(0) === "v" ? tag : "v" + tag);
    if (downloadMeta && asset && asset.name) {
      downloadMeta.textContent = (tag || "Latest") + " · " + asset.name + " · Windows 10+ · MIT";
    }
    if (versionBadge && release && release.html_url) versionBadge.href = release.html_url;
  }

  var versionBadge = doc.getElementById("versionBadge");

  function readCache() {
    try {
      var raw = sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || Date.now() - parsed.t > CACHE_TTL) return null;
      return parsed.data;
    } catch (e) { return null; }
  }

  function writeCache(data) {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), data: data }));
    } catch (e) {}
  }

  function fail() {
    // Keep the static fallback: /releases/latest always resolves to the newest build.
    downloadLinks.forEach(function (link) { link.href = RELEASES_LATEST; });
    versionTexts.forEach(function (el) { el.textContent = "release"; });
    var badge = doc.getElementById("versionBadge");
    if (badge) badge.setAttribute("title", "Open the latest release on GitHub");
  }

  var cached = readCache();
  if (cached) {
    wireRelease(cached);
  } else if (window.fetch) {
    fetch(API_LATEST, { headers: { Accept: "application/vnd.github+json" } })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        writeCache(data);
        wireRelease(data);
      })
      .catch(fail);
  } else {
    fail();
  }

  /* ── 6. Missing screenshot fallback ─────────────────────── */
  // Each <img> also carries an inline onerror that flags its frame, so this
  // only catches images that failed before/without firing the event.
  Array.prototype.slice.call(doc.querySelectorAll(".shot__img")).forEach(function (img) {
    function check() {
      var failed = !img.complete || img.naturalWidth === 0;
      if (failed && img.parentNode) img.parentNode.classList.add("is-empty");
    }
    if (img.complete) check();
    img.addEventListener("error", function () {
      if (img.parentNode) img.parentNode.classList.add("is-empty");
    });
    img.addEventListener("load", function () {
      if (img.naturalWidth > 0 && img.parentNode) img.parentNode.classList.remove("is-empty");
    });
  });

  /* ── footer year ────────────────────────────────────────── */
  var year = doc.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());

  // Smooth-scroll for in-page anchors, offset by the sticky navbar height.
  doc.addEventListener("click", function (ev) {
    var a = ev.target.closest('a[href^="#"]');
    if (!a || a.getAttribute("href").length < 2) return;
    var target = doc.querySelector(a.getAttribute("href"));
    if (!target) return;
    ev.preventDefault();
    var top = target.getBoundingClientRect().top + window.scrollY - 76;
    window.scrollTo({ top: top, behavior: reduceMotion ? "auto" : "smooth" });
    if (history.replaceState) history.replaceState(null, "", a.getAttribute("href"));
  });
})();
