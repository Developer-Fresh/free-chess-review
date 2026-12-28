// FreeReview: Chess.com to Lichess & Chessigma — Chess.com Content Script

(() => {
  if (window.__freeReviewInitialized) return;
  window.__freeReviewInitialized = true;

  const DEFAULT_SETTINGS = {
    mode: "freereview",
    lichessMethod: "paste",
    lichessRequestAnalysis: true,
    lichessToken: "",
    showArchiveButtons: true,
    showFloatingFallback: true,
    openInBackground: false,
    reviewDepth: 12
  };

  let settings = { ...DEFAULT_SETTINGS };
  let lastUrl = location.href;
  let scanTimer = null;

  const ICONS = {
    freereview: `<img class="fr-ext-icon" src="${chrome.runtime.getURL("icons/icon32.png")}" alt="" />`,
    lichess: `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a7 7 0 0 0-7 7c0 3 1.5 5 3.5 6.5L8 21h8l-.5-4.5C17.5 15 19 13 19 10a7 7 0 0 0-7-7Z"/><path d="M12 7v4"/><path d="m14.5 9.5-5 0"/></svg>`,
    chessigma: `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18 5H7l6 7-6 7h11"/></svg>`
  };

  function safeSendMessage(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: "No response from extension" });
          }
        });
      } catch (err) {
        resolve({ ok: false, error: err?.message || "Extension context invalidated" });
      }
    });
  }

  function showToast(text, variant = "info", durationMs = 3400) {
    let container = document.querySelector(".fr-toast-container");
    if (!container) {
      container = document.createElement("div");
      container.className = "fr-toast-container";
      document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    toast.className = `fr-toast fr-toast-${variant}`;
    toast.textContent = text;
    container.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add("fr-visible"));
    setTimeout(() => {
      toast.classList.remove("fr-visible");
      setTimeout(() => toast.remove(), 220);
    }, durationMs);
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function waitForElement(selectorFn, timeoutMs = 1800, intervalMs = 60) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const el = selectorFn();
      if (el) return el;
      await sleep(intervalMs);
    }
    return null;
  }

  function parseGameUrl(urlString) {
    if (!urlString) return null;
    let pathname = "";
    try {
      const parsed = new URL(urlString, location.origin);
      if (!parsed.hostname.includes("chess.com")) return null;
      pathname = parsed.pathname;
    } catch {
      return null;
    }

    let match = pathname.match(/\/(?:analysis\/)?game\/(live|daily|computer)\/(\d+)/i);
    if (match) {
      return { gameType: match[1].toLowerCase(), gameId: match[2] };
    }

    match = pathname.match(/\/analysis\/game\/(\d+)/i);
    if (match) {
      return { gameType: "live", gameId: match[1] };
    }

    match = pathname.match(/\/game\/(\d+)/i);
    if (match) {
      return { gameType: "live", gameId: match[1] };
    }

    return null;
  }

  function getPageUsernames() {
    const names = [];
    const add = (raw) => {
      if (!raw) return;
      const cleaned = String(raw).trim().toLowerCase();
      if (/^[a-z0-9_-]{2,30}$/.test(cleaned) && !names.includes(cleaned)) {
        names.push(cleaned);
      }
    };

    const selectors = [
      '[data-test-element="user-tagline-username"]',
      ".user-username-component",
      ".player-component .username",
      ".game-over-player-name"
    ];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => add(el.textContent));
    }

    // Logged-in user from sidebar/nav profile link
    const memberMatch = location.pathname.match(/\/member\/([^/]+)/i);
    if (memberMatch) add(memberMatch[1]);

    const navProfile = document.querySelector('#sb a[href*="/member/"], .nav-user-link[href*="/member/"]');
    if (navProfile) {
      const m = navProfile.getAttribute("href")?.match(/\/member\/([^/?#]+)/i);
      if (m) add(m[1]);
    }

    return names;
  }

  async function extractPgnFromShareModal() {
    const shareSelectors = [
      '[data-cy="share-button"]',
      'button[aria-label="Share"]',
      'button[aria-label*="Share" i]',
      ".share-button-component",
      "button .icon-font-chess.share",
      ".game-buttons-component button[data-tooltip*='Share' i]",
      ".live-game-buttons-component button[aria-label*='Share' i]"
    ];

    let shareBtn = null;
    for (const sel of shareSelectors) {
      const found = document.querySelector(sel);
      if (found) {
        shareBtn = found.closest("button, a") || found;
        break;
      }
    }
    if (!shareBtn) return null;

    const existingModal = document.querySelector(".share-menu-modal, .share-menu-tab-pgn-textarea");
    const shouldClose = !existingModal;

    document.body.classList.add("fr-stealth-modal");
    try {
      if (shouldClose) shareBtn.click();

      // Switch to PGN tab if modal opened on a different tab
      const pgnTab = await waitForElement(() => {
        return (
          document.querySelector('#tab-pgn, [data-tab="pgn"], [data-cy="share-menu-tab-pgn"]') ||
          Array.from(
            document.querySelectorAll('[role="tab"], .share-menu-tab-selector-component button, .share-menu-tab-selector-tab')
          ).find((el) => el.textContent.trim().toUpperCase() === "PGN")
        );
      }, 1200);

      if (pgnTab && pgnTab.getAttribute("aria-selected") !== "true") {
        pgnTab.click();
      }

      const textarea = await waitForElement(() => {
        const direct = document.querySelector(
          ".share-menu-tab-pgn-textarea, textarea.share-menu-tab-pgn-textarea, .share-menu-tab-pgn-wrapper textarea"
        );
        if (direct && direct.value && direct.value.trim().length > 10) return direct;

        const candidates = document.querySelectorAll('[role="dialog"] textarea, .share-menu-modal textarea, textarea[readonly]');
        for (const ta of candidates) {
          const val = ta.value || "";
          if (val.includes("[Event") || /\b1\.\s+[a-hNBKRQO]/.test(val)) return ta;
        }
        return null;
      }, 1800);

      const pgn = textarea?.value?.trim() || null;

      if (shouldClose) {
        const closeBtn = document.querySelector(
          '.ui_outside-close-component, [role="dialog"] button[aria-label*="Close" i], .share-menu-modal button[aria-label*="Close" i], .cc-modal-close-button'
        );
        if (closeBtn) {
          closeBtn.click();
        } else {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
        }
      }

      return pgn && pgn.length > 10 ? pgn : null;
    } finally {
      await sleep(80);
      document.body.classList.remove("fr-stealth-modal");
    }
  }

  function extractSanFromNode(node) {
    if (!node) return "";
    // Chess.com encodes piece letters in a figurine span (data-figurine="N"/"B"/"R"/"Q"/"K")
    const clone = node.cloneNode(true);
    clone.querySelectorAll("[data-figurine]").forEach((el) => {
      const fig = el.getAttribute("data-figurine");
      if (fig) el.textContent = fig;
    });
    // Strip embedded timestamps if present
    clone.querySelectorAll(".node-time, .move-time, [class*='time']").forEach((el) => el.remove());
    return clone.textContent.replace(/\s+/g, "").trim();
  }

  function extractPgnFromMoveList() {
    const moveNodes = Array.from(
      document.querySelectorAll(
        "wc-simple-move-list .node .node-highlight-content, .move-list-wrapper .node .node-highlight-content, wc-simple-move-list [data-ply], .move-list [data-ply]"
      )
    );

    const uniqueNodes = [];
    const seenPlies = new Set();
    for (const n of moveNodes) {
      const plyAttr = n.getAttribute("data-ply") || n.closest("[data-ply]")?.getAttribute("data-ply");
      if (plyAttr) {
        if (seenPlies.has(plyAttr)) continue;
        seenPlies.add(plyAttr);
      }
      const san = extractSanFromNode(n);
      if (san && !/^\d+\.+$/.test(san) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(san)) {
        uniqueNodes.push(san);
      }
    }

    if (uniqueNodes.length < 2) return null;

    const pairs = [];
    for (let i = 0; i < uniqueNodes.length; i += 2) {
      const moveNum = Math.floor(i / 2) + 1;
      const white = uniqueNodes[i];
      const black = uniqueNodes[i + 1];
      pairs.push(black ? `${moveNum}. ${white} ${black}` : `${moveNum}. ${white}`);
    }

    const players = getPageUsernames();
    const isFlipped = Boolean(document.querySelector("wc-chess-board.flipped, .board.flipped"));
    let whiteName = players[1] || "White";
    let blackName = players[0] || "Black";
    if (isFlipped && players.length >= 2) {
      whiteName = players[0];
      blackName = players[1];
    }

    let result = "*";
    const resultText = document.querySelector(".game-result, .game-over-header-title, .move-list .result")?.textContent || "";
    if (/1\/2|draw|stalemate|repetition/i.test(resultText)) result = "1/2-1/2";
    else if (/\b1-0\b/.test(resultText)) result = "1-0";
    else if (/\b0-1\b/.test(resultText)) result = "0-1";

    const today = new Date();
    const dateStr = `${today.getUTCFullYear()}.${String(today.getUTCMonth() + 1).padStart(2, "0")}.${String(today.getUTCDate()).padStart(2, "0")}`;

    return [
      `[Event "Chess.com Game"]`,
      `[Site "Chess.com"]`,
      `[Date "${dateStr}"]`,
      `[White "${whiteName}"]`,
      `[Black "${blackName}"]`,
      `[Result "${result}"]`,
      ``,
      `${pairs.join(" ")} ${result}`
    ].join("\n");
  }

  async function tryCopyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  function setButtonLoading(btn, loading) {
    if (!btn) return;
    if (loading) {
      btn.disabled = true;
      btn.dataset.originalHtml = btn.innerHTML;
      const label = btn.dataset.short === "true" ? "..." : "Opening...";
      btn.innerHTML = `<span class="fr-spinner"></span><span>${label}</span>`;
    } else {
      btn.disabled = false;
      if (btn.dataset.originalHtml) {
        btn.innerHTML = btn.dataset.originalHtml;
      }
    }
  }

  async function handleAnalyzeClick({ gameId, gameType, usernames, dateHint, target, isCurrentPage, btn }) {
    setButtonLoading(btn, true);
    try {
      const targetName =
        target === "freereview" ? "FreeReview" : target === "chessigma" ? "Chessigma" : "Lichess";
      let res = await safeSendMessage({
        type: "ANALYZE_GAME",
        gameId,
        gameType,
        usernames: usernames || [],
        dateHint: dateHint || "",
        target
      });

      if (!res.ok && res.needsDomFallback && isCurrentPage) {
        showToast(`Fetching game from page for ${targetName}...`, "info", 2200);
        let domPgn = await extractPgnFromShareModal();
        if (!domPgn) {
          domPgn = extractPgnFromMoveList();
        }

        if (domPgn) {
          res = await safeSendMessage({
            type: "IMPORT_RAW_PGN",
            gameId,
            pgn: domPgn,
            target
          });
        } else {
          res = {
            ok: false,
            error: "Couldn't extract PGN yet. Make sure the game has started or try opening the Share menu once."
          };
        }
      }

      if (res.fallbackCopyPgn) {
        await tryCopyToClipboard(res.fallbackCopyPgn);
      }

      if (res.ok) {
        showToast(res.message || `Opened in ${targetName}!`, "success", 3000);
      } else {
        showToast(res.error || `Failed to open game in ${targetName}.`, "error", 4500);
      }
    } finally {
      setButtonLoading(btn, false);
    }
  }

  function getActiveTargets() {
    if (settings.mode === "freereview") return ["freereview"];
    if (settings.mode === "lichess") return ["lichess"];
    if (settings.mode === "chessigma") return ["chessigma"];
    if (settings.mode === "both") return ["lichess", "chessigma"];
    return ["freereview", "lichess", "chessigma"];
  }

  function getTargetLabel(target, compact = false) {
    if (target === "freereview") return "Review";
    if (target === "chessigma") return compact ? "Sigma" : "Chessigma";
    return "Lichess";
  }

  function getTargetTitle(target) {
    if (target === "freereview") return "Free Chess Review — Analyze locally with Stockfish 19";
    if (target === "chessigma") return "Free Stockfish review on Chessigma";
    return "Free analysis on Lichess";
  }

  function buildButtonGroup({ gameId, gameType, usernames, dateHint, isCurrentPage, compact = false }) {
    const group = document.createElement("div");
    group.className = `fr-action-group${compact ? " fr-compact" : ""}`;
    group.setAttribute("data-fr-injected", "true");
    group.setAttribute("data-fr-game-id", gameId);
    group.setAttribute("data-fr-mode", settings.mode);

    const targets = getActiveTargets();
    for (const target of targets) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `fr-btn fr-btn-${target}${compact ? " fr-btn-sm" : ""}`;
      btn.dataset.target = target;
      btn.dataset.short = compact ? "true" : "false";
      btn.title = getTargetTitle(target);

      const label = getTargetLabel(target, compact);

      btn.innerHTML = `<span class="fr-btn-icon">${ICONS[target]}</span><span>${label}</span>`;
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        handleAnalyzeClick({
          gameId,
          gameType,
          usernames: isCurrentPage ? getPageUsernames() : usernames,
          dateHint,
          target,
          isCurrentPage,
          btn
        });
      });
      group.appendChild(btn);
    }

    return group;
  }

  function findInlineGameAnchors() {
    const anchors = [];
    const selectors = [
      ".game-over-review-button-component",
      ".game-review-buttons-review",
      '[data-cy="review-game-button"]',
      ".analysis-view-review"
    ];

    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => {
        if (!el || el.offsetParent === null) return;
        const container = el.closest(".game-over-review-button-component, .game-review-buttons-component") || el;
        if (!anchors.includes(container)) anchors.push(container);
      });
    }

    // Fallback: locate a visible "Game Review" button/link by text
    if (anchors.length === 0) {
      const candidates = document.querySelectorAll('a[href*="/analysis/game/"], button, a');
      for (const el of candidates) {
        if (el.closest("[data-fr-injected], .fr-floating-dock")) continue;
        if (el.offsetParent === null) continue;
        const txt = el.textContent.replace(/\s+/g, " ").trim();
        if (/^(game\s*)?review$/i.test(txt)) {
          const parent = el.parentElement;
          // Avoid archive table rows here (handled separately)
          if (parent && !el.closest("tr")) {
            anchors.push(el);
          }
        }
      }
    }

    return anchors;
  }

  function resolveInsertionTarget(anchor) {
    // Avoid injecting inside a cramped horizontal flex toolbar (e.g. Chess.com's bottom icon strip).
    // Place our buttons cleanly on their own row right below it instead!
    let target = anchor;
    for (let depth = 0; depth < 3; depth++) {
      const parent = target?.parentElement;
      if (!parent || parent === document.body) break;
      const cs = window.getComputedStyle(parent);
      const isRowFlex =
        (cs.display === "flex" || cs.display === "inline-flex") &&
        cs.flexDirection.startsWith("row");
      const isGridRow = cs.display === "grid" && parent.getBoundingClientRect().height <= 72;
      if ((isRowFlex && parent.getBoundingClientRect().height <= 72) || isGridRow) {
        target = parent;
      } else {
        break;
      }
    }
    return target;
  }

  function isVisibleElement(el) {
    return Boolean(el && el.offsetParent !== null);
  }

  function isCurrentGameFinished() {
    // Dedicated analysis URLs are always finished/reviewable
    if (/^\/analysis\/game\//i.test(location.pathname)) {
      return true;
    }

    // Active-game controls (Resign / Draw / Abort) are only visible while a game is in progress
    const inProgressSelectors = [
      '[data-cy="resign-button"]',
      'button[aria-label*="Resign" i]',
      'button[aria-label*="Offer Draw" i]',
      'button[aria-label*="Abort" i]',
      ".resign-button-component",
      ".draw-button-component"
    ];
    const hasActiveControls = inProgressSelectors.some((sel) =>
      Array.from(document.querySelectorAll(sel)).some(isVisibleElement)
    );
    if (hasActiveControls) {
      return false;
    }

    // Strong positive signals that the game has concluded
    const finishedSelectors = [
      ".game-over-modal-content",
      ".game-over-header-component",
      ".game-over-header-title",
      ".game-over-review-button-component",
      ".game-review-buttons-review",
      ".game-over-buttons-component",
      ".modal-game-over-component",
      '[data-cy="review-game-button"]',
      ".analysis-view-review"
    ];
    if (finishedSelectors.some((sel) => Array.from(document.querySelectorAll(sel)).some(isVisibleElement))) {
      return true;
    }

    // Final check: explicit game result text rendered in move list / result panel
    const resultNodes = document.querySelectorAll(
      ".game-result, .move-list-wrapper .result, wc-simple-move-list .result-row, .result-row"
    );
    for (const node of resultNodes) {
      if (!isVisibleElement(node)) continue;
      const txt = node.textContent || "";
      if (/\b(1-0|0-1|1\/2-1\/2)\b|won|draw|checkmate|resign|timeout|aborted|stalemate|repetition/i.test(txt)) {
        return true;
      }
    }

    // When uncertain on /game/*, stay hidden so we never show Review during a live game
    return false;
  }

  function syncGamePageButtons() {
    const gameInfo = parseGameUrl(location.href);
    const existingDock = document.querySelector(".fr-floating-dock");

    if (!gameInfo || !isCurrentGameFinished()) {
      document.querySelectorAll('body > .fr-floating-dock, [data-fr-injected="true"]:not(tr [data-fr-injected="true"])').forEach((el) => el.remove());
      if (existingDock) existingDock.remove();
      return;
    }

    const rawAnchors = findInlineGameAnchors();
    const anchors = [];
    for (const raw of rawAnchors) {
      const resolved = resolveInsertionTarget(raw);
      if (resolved && !anchors.includes(resolved)) anchors.push(resolved);
    }

    let inlineVisibleCount = 0;

    for (const anchor of anchors) {
      const existing = anchor.nextElementSibling;
      if (
        existing &&
        existing.hasAttribute("data-fr-injected") &&
        existing.getAttribute("data-fr-game-id") === gameInfo.gameId &&
        existing.getAttribute("data-fr-mode") === settings.mode
      ) {
        inlineVisibleCount++;
        continue;
      }
      if (existing && existing.hasAttribute("data-fr-injected")) {
        existing.remove();
      }

      const group = buildButtonGroup({
        gameId: gameInfo.gameId,
        gameType: gameInfo.gameType,
        usernames: getPageUsernames(),
        dateHint: "",
        isCurrentPage: true,
        compact: false
      });
      anchor.insertAdjacentElement("afterend", group);
      inlineVisibleCount++;
    }

    // Manage floating fallback dock cleanly
    if (inlineVisibleCount === 0 && settings.showFloatingFallback) {
      if (
        !existingDock ||
        existingDock.getAttribute("data-fr-game-id") !== gameInfo.gameId ||
        existingDock.getAttribute("data-fr-mode") !== settings.mode
      ) {
        if (existingDock) existingDock.remove();
        const dock = document.createElement("div");
        dock.className = "fr-floating-dock";
        dock.setAttribute("data-fr-game-id", gameInfo.gameId);
        dock.setAttribute("data-fr-mode", settings.mode);

        const targets = getActiveTargets();
        for (const target of targets) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `fr-btn fr-btn-${target}`;
          btn.dataset.target = target;
          btn.innerHTML = `<span class="fr-btn-icon">${ICONS[target]}</span><span>${
            target === "freereview" ? "Review" : target === "chessigma" ? "Chessigma" : "Lichess"
          }</span>`;
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            handleAnalyzeClick({
              gameId: gameInfo.gameId,
              gameType: gameInfo.gameType,
              usernames: getPageUsernames(),
              dateHint: "",
              target,
              isCurrentPage: true,
              btn
            });
          });
          dock.appendChild(btn);
        }
        document.body.appendChild(dock);
      }
    } else if (existingDock) {
      existingDock.remove();
    }
  }

  function syncArchiveRows() {
    if (!settings.showArchiveButtons) {
      document.querySelectorAll("tr [data-fr-injected]").forEach((el) => el.remove());
      return;
    }

    // Avoid duplicating inside an active game board page unless archive table is present
    const rows = document.querySelectorAll("table tbody tr, .archive-games-table tr");
    for (const row of rows) {
      const gameLink = row.querySelector('a[href*="/game/live/"], a[href*="/game/daily/"], a[href*="/analysis/game/"]');
      if (!gameLink) continue;

      const gameInfo = parseGameUrl(gameLink.getAttribute("href"));
      if (!gameInfo) continue;

      const existing = row.querySelector("[data-fr-injected]");
      if (
        existing &&
        existing.getAttribute("data-fr-game-id") === gameInfo.gameId &&
        existing.getAttribute("data-fr-mode") === settings.mode
      ) {
        continue;
      }
      if (existing) existing.remove();

      const usernames = [];
      row.querySelectorAll('a[href*="/member/"]').forEach((a) => {
        const m = a.getAttribute("href")?.match(/\/member\/([^/?#]+)/i);
        if (m) {
          const u = m[1].toLowerCase();
          if (!usernames.includes(u)) usernames.push(u);
        }
      });

      const dateCell = row.querySelector('.archive-games-date-cell, td:last-child, [class*="date"]');
      const dateHint = dateCell?.textContent?.trim() || row.textContent;

      // Prefer placing right inside the Review/Analysis cell, otherwise last cell
      const targetCell =
        row.querySelector(".archive-games-analyze-cell, td.table-text-right, td:nth-last-child(2)") ||
        row.querySelector("td:last-child");

      if (!targetCell) continue;

      const group = buildButtonGroup({
        gameId: gameInfo.gameId,
        gameType: gameInfo.gameType,
        usernames,
        dateHint,
        isCurrentPage: false,
        compact: true
      });
      targetCell.appendChild(group);
    }
  }

  function runScan() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      document.querySelectorAll("[data-fr-injected], .fr-floating-dock").forEach((el) => el.remove());
    }
    syncGamePageButtons();
    syncArchiveRows();
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(runScan, 180);
  }

  function clearInjectedUi() {
    document.querySelectorAll("[data-fr-injected], .fr-floating-dock").forEach((el) => el.remove());
  }

  // Listen for settings changes from popup
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") return;
    let changed = false;
    for (const [key, val] of Object.entries(changes)) {
      if (key in DEFAULT_SETTINGS) {
        settings[key] = val.newValue;
        changed = true;
      }
    }
    if (changed) {
      clearInjectedUi();
      scheduleScan();
    }
  });

  // Listen for direct trigger from extension popup
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "GET_PAGE_GAME_INFO") {
      const gameInfo = parseGameUrl(location.href);
      sendResponse({
        gameInfo,
        isFinished: gameInfo ? isCurrentGameFinished() : false
      });
      return false;
    }

    if (msg?.type === "TRIGGER_CURRENT_GAME") {
      const gameInfo = parseGameUrl(location.href);
      if (!gameInfo) {
        sendResponse({ ok: false, error: "Open a Chess.com game page first." });
        return false;
      }
      if (!isCurrentGameFinished()) {
        sendResponse({ ok: false, error: "Review is only available after the game finishes." });
        return false;
      }
      handleAnalyzeClick({
        gameId: gameInfo.gameId,
        gameType: gameInfo.gameType,
        usernames: getPageUsernames(),
        dateHint: "",
        target: msg.target || (settings.mode === "chessigma" ? "chessigma" : settings.mode === "lichess" ? "lichess" : "freereview"),
        isCurrentPage: true,
        btn: null
      });
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  async function init() {
    const res = await safeSendMessage({ type: "GET_SETTINGS" });
    if (res?.ok && res.settings) {
      settings = { ...DEFAULT_SETTINGS, ...res.settings };
    }

    runScan();

    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true });

    // Catch SPA history navigations
    window.addEventListener("popstate", scheduleScan);
    setInterval(() => {
      if (location.href !== lastUrl) {
        scheduleScan();
      }
    }, 1000);
  }

  init();
})();
