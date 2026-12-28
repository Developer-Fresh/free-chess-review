// FreeReview: Chess.com to Lichess & Chessigma — Background Service Worker

const DEFAULT_SETTINGS = {
  mode: "freereview", // "freereview" | "all" | "both" | "lichess" | "chessigma"
  lichessMethod: "paste", // "paste" | "api"
  lichessRequestAnalysis: true,
  lichessToken: "",
  showArchiveButtons: true,
  showFloatingFallback: true,
  openInBackground: false,
  reviewDepth: 12
};

const pgnCache = new Map();
const archiveCache = new Map();
const MAX_PGN_CACHE = 40;
const MAX_ARCHIVE_CACHE = 12;
const ARCHIVE_TTL_MS = 2 * 60 * 1000;

function setBoundedCache(map, key, value, maxSize) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function getMonthKeysFromDate(dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = dateObj.getUTCMonth() + 1;
  return `${y}/${pad2(m)}`;
}

function getRecentMonths(baseDate = new Date(), count = 2) {
  const months = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() - i, 1));
    months.push(getMonthKeysFromDate(d));
  }
  return months;
}

function parseDateHintToMonths(dateHint) {
  if (!dateHint) return [];
  const results = new Set();

  // ISO / dot formats: 2026.12.28, 2026-12-28, 2026/12/28
  const numericMatch = String(dateHint).match(/\b(20\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})\b/);
  if (numericMatch) {
    const y = Number(numericMatch[1]);
    const m = Number(numericMatch[2]);
    if (m >= 1 && m <= 12) {
      results.add(`${y}/${pad2(m)}`);
      // Add adjacent month in case of timezone boundary
      const prev = new Date(Date.UTC(y, m - 2, 1));
      const next = new Date(Date.UTC(y, m, 1));
      results.add(getMonthKeysFromDate(prev));
      results.add(getMonthKeysFromDate(next));
      return Array.from(results);
    }
  }

  // Natural date formats: "Dec 28, 2026", "28 Dec 2026"
  const parsed = Date.parse(String(dateHint));
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    results.add(getMonthKeysFromDate(d));
    const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    results.add(getMonthKeysFromDate(prev));
    results.add(getMonthKeysFromDate(next));
  }

  return Array.from(results);
}

function sanitizeUsername(name) {
  if (!name || typeof name !== "string") return null;
  const cleaned = name.trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,30}$/.test(cleaned)) return null;
  return cleaned;
}

function isValidHttpUrl(url, allowedHosts) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    if (allowedHosts && !allowedHosts.includes(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMonthlyArchive(username, yearMonth, forceRefresh = false) {
  const cacheKey = `${username}:${yearMonth}`;
  const cached = archiveCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.ts < ARCHIVE_TTL_MS) {
    return cached.games;
  }

  const url = `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${yearMonth}`;
  const res = await fetchJsonWithTimeout(url, { headers: { Accept: "application/json" } }, 10000);
  if (!res.ok) {
    return null;
  }
  const data = await res.json();
  const games = Array.isArray(data?.games) ? data.games : [];
  setBoundedCache(archiveCache, cacheKey, { ts: Date.now(), games }, MAX_ARCHIVE_CACHE);
  return games;
}

function findGameInArchive(games, gameId) {
  if (!Array.isArray(games) || !gameId) return null;
  const targetSuffix = `/${gameId}`;
  for (let i = games.length - 1; i >= 0; i--) {
    const g = games[i];
    if (!g || !g.url) continue;
    const cleanUrl = String(g.url).split("?")[0].replace(/\/+$/, "");
    if (cleanUrl.endsWith(targetSuffix) || cleanUrl.includes(`/game/${gameId}`)) {
      if (g.pgn && typeof g.pgn === "string" && g.pgn.trim().length > 0) {
        return g.pgn;
      }
    }
  }
  return null;
}

async function fetchGameCallbackMetadata(gameId, gameType) {
  const typeOrder = gameType === "daily" ? ["daily", "live"] : ["live", "daily"];

  for (const type of typeOrder) {
    const url = `https://www.chess.com/callback/${type}/game/${encodeURIComponent(gameId)}`;
    try {
      const res = await fetchJsonWithTimeout(url, { headers: { Accept: "application/json" } }, 8000);
      if (!res.ok) continue;
      const data = await res.json();
      const game = data?.game;
      if (!game) continue;

      const usernames = [];
      const candidates = [
        data?.players?.top?.username,
        data?.players?.bottom?.username,
        game?.pgnHeaders?.White,
        game?.pgnHeaders?.Black
      ];
      for (const c of candidates) {
        const clean = sanitizeUsername(c);
        if (clean && !usernames.includes(clean)) usernames.push(clean);
      }

      const months = [];
      const dateHeader = game?.pgnHeaders?.Date || game?.pgnHeaders?.UTCDate;
      if (dateHeader) {
        months.push(...parseDateHintToMonths(dateHeader));
      }
      if (game?.endTime) {
        const d = new Date(Number(game.endTime) * 1000);
        if (!Number.isNaN(d.getTime())) {
          const mk = getMonthKeysFromDate(d);
          if (!months.includes(mk)) months.unshift(mk);
          const prev = getMonthKeysFromDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)));
          const next = getMonthKeysFromDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
          if (!months.includes(prev)) months.push(prev);
          if (!months.includes(next)) months.push(next);
        }
      }

      return { usernames, months, isFinished: Boolean(game?.isFinished || game?.endTime || game?.pgnHeaders?.Result !== "*") };
    } catch {
      // Try next callback type
    }
  }

  return { usernames: [], months: [], isFinished: true };
}

async function resolveChessComPgn({ gameId, gameType, usernames = [], dateHint = "" }) {
  if (!gameId) {
    return { ok: false, needsDomFallback: true, reason: "Missing game ID" };
  }

  if (pgnCache.has(gameId)) {
    return { ok: true, pgn: pgnCache.get(gameId), source: "cache" };
  }

  // Computer/bot games aren't stored in Chess.com's public monthly archives
  if (gameType === "computer") {
    return { ok: false, needsDomFallback: true, reason: "Computer game requires page extraction" };
  }

  const candidateUsers = [];
  for (const u of usernames) {
    const clean = sanitizeUsername(u);
    if (clean && !candidateUsers.includes(clean)) candidateUsers.push(clean);
  }

  const candidateMonths = [];
  for (const m of parseDateHintToMonths(dateHint)) {
    if (!candidateMonths.includes(m)) candidateMonths.push(m);
  }

  // Step 1: Query callback endpoint for accurate player usernames and exact game month
  const meta = await fetchGameCallbackMetadata(gameId, gameType);
  for (const m of meta.months) {
    if (!candidateMonths.includes(m)) candidateMonths.push(m);
  }
  for (const u of meta.usernames) {
    if (!candidateUsers.includes(u)) candidateUsers.push(u);
  }

  // Always include current & previous month as fallback if no date was discovered
  if (candidateMonths.length === 0) {
    for (const m of getRecentMonths(new Date(), 2)) {
      if (!candidateMonths.includes(m)) candidateMonths.push(m);
    }
  }

  // Step 2: Check monthly public archives (fast official PGN with full headers & clocks)
  const currentMonth = getMonthKeysFromDate(new Date());
  for (const user of candidateUsers.slice(0, 2)) {
    for (const month of candidateMonths.slice(0, 3)) {
      try {
        const forceRefresh = month === currentMonth;
        const games = await fetchMonthlyArchive(user, month, forceRefresh);
        const foundPgn = findGameInArchive(games, gameId);
        if (foundPgn) {
          setBoundedCache(pgnCache, gameId, foundPgn, MAX_PGN_CACHE);
          return { ok: true, pgn: foundPgn, source: "chess.com-pub-api" };
        }
      } catch {
        // Continue trying other months/users
      }
    }
  }

  return { ok: false, needsDomFallback: true, reason: "Game not yet indexed in Chess.com public archive" };
}

function ensureBasicPgnTags(rawPgn) {
  let pgn = String(rawPgn || "").replace(/\r\n/g, "\n").trim();
  if (!pgn) return "";

  const hasWhite = /\[White\s+"[^"]*"\]/i.test(pgn);
  const hasBlack = /\[Black\s+"[^"]*"\]/i.test(pgn);
  const hasResult = /\[Result\s+"[^"]*"\]/i.test(pgn);

  const missingHeaders = [];
  if (!hasWhite) missingHeaders.push('[White "Player 1"]');
  if (!hasBlack) missingHeaders.push('[Black "Player 2"]');

  let detectedResult = "*";
  const trailingResult = pgn.match(/\s(1-0|0-1|1\/2-1\/2|\*)\s*$/);
  if (trailingResult) detectedResult = trailingResult[1];
  if (!hasResult) missingHeaders.push(`[Result "${detectedResult}"]`);

  if (missingHeaders.length > 0) {
    if (pgn.startsWith("[")) {
      pgn = `${missingHeaders.join("\n")}\n${pgn}`;
    } else {
      pgn = `${missingHeaders.join("\n")}\n\n${pgn}`;
    }
  }

  // Ensure there is a blank line separating headers from movetext
  pgn = pgn.replace(/(\])\n(?!\[|\n)/, "$1\n\n");

  if (!/\s(1-0|0-1|1\/2-1\/2|\*)\s*$/.test(pgn)) {
    const headerResult = pgn.match(/\[Result\s+"(1-0|0-1|1\/2-1\/2|\*)"\]/i);
    pgn = `${pgn} ${headerResult ? headerResult[1] : "*"}`;
  }

  return pgn;
}

function normalizePgnForChessigma(rawPgn) {
  let pgn = ensureBasicPgnTags(rawPgn);
  if (pgn.length > 9800) {
    // Strip clock/annotation comments so very long games stay under Chessigma's 10,000-char limit
    pgn = pgn.replace(/\s*\{[^}]*\}/g, "").replace(/[ \t]{2,}/g, " ").trim();
  }
  return pgn;
}

async function openTab(url, openInBackground = false) {
  return chrome.tabs.create({ url, active: !openInBackground });
}

async function importToChessigma(rawPgn, settings) {
  const pgn = normalizePgnForChessigma(rawPgn);
  if (!pgn || pgn.length < 10) {
    return { ok: false, error: "Could not read a valid PGN for this game." };
  }

  if (pgn.length > 10000) {
    await openTab("https://www.chessigma.com/analysis", settings.openInBackground);
    return {
      ok: true,
      via: "fallback-clipboard",
      fallbackCopyPgn: pgn,
      message: "Game is too long for direct Chessigma API—PGN copied! Paste it in the opened tab."
    };
  }

  try {
    const res = await fetchJsonWithTimeout(
      "https://www.chessigma.com/public-api/v1/game",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pgn })
      },
      12000
    );

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        if (errBody?.message || errBody?.error) detail = errBody.message || errBody.error;
      } catch {
        // Ignore parse error
      }
      if (res.status === 429) {
        detail = "Chessigma rate limit reached—PGN copied to clipboard!";
      }
      await openTab("https://www.chessigma.com/analysis", settings.openInBackground);
      return {
        ok: true,
        via: "fallback-clipboard",
        fallbackCopyPgn: pgn,
        message: `${detail} Opening Chessigma—just press Ctrl+V.`
      };
    }

    const data = await res.json();
    const targetUrl = data?.url;
    if (isValidHttpUrl(targetUrl, ["www.chessigma.com", "chessigma.com"])) {
      await openTab(targetUrl, settings.openInBackground);
      return { ok: true, via: "chessigma-api", url: targetUrl, message: "Opened in Chessigma!" };
    }

    throw new Error("Unexpected response URL from Chessigma.");
  } catch (err) {
    await openTab("https://www.chessigma.com/analysis", settings.openInBackground);
    return {
      ok: true,
      via: "fallback-clipboard",
      fallbackCopyPgn: pgn,
      message: "Chessigma API unavailable—PGN copied! Press Ctrl+V in the opened tab."
    };
  }
}

async function importToLichessPaste(pgn, requestAnalysis, openInBackground) {
  await chrome.storage.local.set({
    pendingLichessImport: {
      pgn,
      requestAnalysis: Boolean(requestAnalysis),
      createdAt: Date.now()
    }
  });
  await openTab("https://lichess.org/paste", openInBackground);
  return {
    ok: true,
    via: "lichess-paste",
    message: requestAnalysis
      ? "Opening Lichess & auto-requesting computer analysis..."
      : "Opening Lichess analysis board..."
  };
}

async function importToLichessApi(pgn, token, openInBackground) {
  const headers = { "Content-Type": "application/x-www-form-urlencoded" };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  const res = await fetchJsonWithTimeout(
    "https://lichess.org/api/import",
    {
      method: "POST",
      headers,
      body: new URLSearchParams({ pgn })
    },
    10000
  );

  if (!res.ok) {
    return { ok: false, status: res.status };
  }

  const data = await res.json();
  const targetUrl = data?.url;
  if (!isValidHttpUrl(targetUrl, ["lichess.org"])) {
    return { ok: false, status: 500 };
  }

  await openTab(targetUrl, openInBackground);
  return { ok: true, via: "lichess-api", url: targetUrl, message: "Opened in Lichess!" };
}

async function importToLichess(rawPgn, settings) {
  const pgn = ensureBasicPgnTags(rawPgn);
  if (!pgn || pgn.length < 10) {
    return { ok: false, error: "Could not read a valid PGN for this game." };
  }

  if (settings.lichessMethod === "api") {
    try {
      const apiRes = await importToLichessApi(pgn, settings.lichessToken, settings.openInBackground);
      if (apiRes.ok) return apiRes;
    } catch {
      // Automatically fall back to /paste auto-submit
    }
  }

  return importToLichessPaste(pgn, settings.lichessRequestAnalysis, settings.openInBackground);
}

const MAX_REVIEW_GAMES = 15;

async function openInFreeReview(rawPgn, gameId, settings) {
  const pgn = ensureBasicPgnTags(rawPgn);
  if (!pgn || pgn.length < 10) {
    return { ok: false, error: "Could not read a valid PGN for this game." };
  }

  const reviewId = gameId ? `g_${gameId}` : `p_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const stored = await chrome.storage.local.get("reviewGames");
  const games = stored?.reviewGames && typeof stored.reviewGames === "object" ? { ...stored.reviewGames } : {};

  games[reviewId] = {
    id: reviewId,
    gameId: gameId || null,
    pgn,
    createdAt: Date.now()
  };

  // Prune oldest entries to keep storage lean
  const entries = Object.entries(games).sort((a, b) => (b[1]?.createdAt || 0) - (a[1]?.createdAt || 0));
  const trimmed = {};
  for (const [k, v] of entries.slice(0, MAX_REVIEW_GAMES)) {
    trimmed[k] = v;
  }

  await chrome.storage.local.set({ reviewGames: trimmed });
  const url = chrome.runtime.getURL(`review.html?id=${encodeURIComponent(reviewId)}`);
  await openTab(url, settings.openInBackground);
  return { ok: true, via: "freereview-local", url, message: "Opening Free Chess Review!" };
}

async function dispatchImport(pgn, target, settings, gameId = null) {
  if (target === "freereview") {
    return openInFreeReview(pgn, gameId, settings);
  }
  if (target === "chessigma") {
    return importToChessigma(pgn, settings);
  }
  return importToLichess(pgn, settings);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (!message || !message.type) {
        sendResponse({ ok: false, error: "Invalid message" });
        return;
      }

      if (message.type === "GET_SETTINGS") {
        const settings = await getSettings();
        sendResponse({ ok: true, settings });
        return;
      }

      if (message.type === "SAVE_SETTINGS") {
        const current = await getSettings();
        const next = { ...current, ...(message.settings || {}) };
        await chrome.storage.sync.set(next);
        sendResponse({ ok: true, settings: next });
        return;
      }

      if (message.type === "OPEN_TAB") {
        if (isValidHttpUrl(message.url)) {
          await openTab(message.url, false);
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: "Invalid URL" });
        }
        return;
      }

      if (message.type === "ANALYZE_GAME") {
        const settings = await getSettings();
        const defaultTarget =
          settings.mode === "chessigma"
            ? "chessigma"
            : settings.mode === "lichess"
              ? "lichess"
              : "freereview";
        const target = message.target || defaultTarget;

        if (message.pgn && message.pgn.trim().length > 10) {
          if (message.gameId) setBoundedCache(pgnCache, message.gameId, message.pgn, MAX_PGN_CACHE);
          const result = await dispatchImport(message.pgn, target, settings, message.gameId);
          sendResponse(result);
          return;
        }

        const pgnResult = await resolveChessComPgn({
          gameId: message.gameId,
          gameType: message.gameType,
          usernames: message.usernames || [],
          dateHint: message.dateHint || ""
        });

        if (!pgnResult.ok) {
          sendResponse(pgnResult);
          return;
        }

        const result = await dispatchImport(pgnResult.pgn, target, settings, message.gameId);
        sendResponse({ ...result, source: pgnResult.source });
        return;
      }

      if (message.type === "IMPORT_RAW_PGN") {
        const settings = await getSettings();
        const defaultTarget =
          settings.mode === "chessigma"
            ? "chessigma"
            : settings.mode === "lichess"
              ? "lichess"
              : "freereview";
        const target = message.target || defaultTarget;
        if (message.gameId && message.pgn) {
          setBoundedCache(pgnCache, message.gameId, message.pgn, MAX_PGN_CACHE);
        }
        const result = await dispatchImport(message.pgn, target, settings, message.gameId);
        sendResponse(result);
        return;
      }

      sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || "Unexpected extension error" });
    }
  })();

  return true; // keep async response channel open
});
