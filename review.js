import { Chess } from "./lib/chess.js";
import { OPENINGS } from "./lib/openings.js";
import { PIECE_SVGS } from "./lib/pieces.js";
import {
  CLASS_META,
  CLASS_ORDER,
  buildCoachComment,
  classifyMove,
  computeSideAccuracy,
  estimateGameElo,
  evalToWhiteWinPct,
  formatEvalWhite
} from "./lib/classifier.js";

// ---------- Cross-environment storage & asset helpers (Chrome Extension + GitHub Pages) ----------
const IS_EXTENSION = Boolean(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);

function getAssetUrl(relPath) {
  if (IS_EXTENSION && chrome.runtime.getURL) {
    return chrome.runtime.getURL(relPath);
  }
  return `./${relPath.replace(/^\/+/, "")}`;
}

async function getSavedSetting(key, fallback) {
  if (IS_EXTENSION && chrome.storage?.sync) {
    const res = await chrome.storage.sync.get({ [key]: fallback });
    return res[key];
  }
  try {
    const raw = localStorage.getItem(`fcr_${key}`);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function setSavedSetting(key, value) {
  if (IS_EXTENSION && chrome.storage?.sync) {
    chrome.storage.sync.set({ [key]: value });
    return;
  }
  try {
    localStorage.setItem(`fcr_${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

async function getStoredReviewGame(reviewId) {
  if (IS_EXTENSION && chrome.storage?.local) {
    const stored = await chrome.storage.local.get("reviewGames");
    return stored?.reviewGames?.[reviewId] || null;
  }
  return null;
}

// ---------- DOM refs ----------
const elWorkspace = document.getElementById("workspace");
const elEmpty = document.getElementById("empty-state");
const elOpeningPill = document.getElementById("opening-pill");
const elProgressBar = document.getElementById("progress-bar");
const elStatusDot = document.getElementById("status-dot");
const elStatusText = document.getElementById("status-text");
const elStatusPct = document.getElementById("status-progress");
const elBoardGrid = document.getElementById("board-grid");
const elArrowLayer = document.getElementById("arrow-layer");
const elEvalFill = document.getElementById("eval-bar-fill");
const elEvalScore = document.getElementById("eval-bar-score");
const elMovesList = document.getElementById("moves-list");
const elCountsGrid = document.getElementById("counts-grid");
const elEvalGraph = document.getElementById("eval-graph");
const elAccWhite = document.getElementById("acc-white");
const elAccBlack = document.getElementById("acc-black");
const elEloEstWhite = document.getElementById("elo-est-white");
const elEloEstBlack = document.getElementById("elo-est-black");
const elAccLabelWhite = document.getElementById("acc-label-white");
const elAccLabelBlack = document.getElementById("acc-label-black");
const elCoachBadge = document.getElementById("coach-badge");
const elCoachTitle = document.getElementById("coach-title");
const elCoachSub = document.getElementById("coach-sub");
const elCoachEval = document.getElementById("coach-eval");
const elCoachBestRow = document.getElementById("coach-best-row");
const elCoachBestText = document.getElementById("coach-best-text");
const elBtnPreviewBest = document.getElementById("btn-preview-best");
const elCoachMateRow = document.getElementById("coach-mate-row");
const elMateLabel = document.getElementById("mate-label");
const elBtnShowMate = document.getElementById("btn-show-mate");
const elBtnEvalShowMate = document.getElementById("btn-eval-show-mate");
const elBtnMatePrev = document.getElementById("btn-mate-prev");
const elBtnMateNext = document.getElementById("btn-mate-next");
const elBtnMateAuto = document.getElementById("btn-mate-auto");
const elBtnMateExit = document.getElementById("btn-mate-exit");
const elCoachExploreRow = document.getElementById("coach-explore-row");
const elExploreLabel = document.getElementById("explore-label");
const elBtnExploreUndo = document.getElementById("btn-explore-undo");
const elBtnExploreExit = document.getElementById("btn-explore-exit");
const elPromoOverlay = document.getElementById("promo-overlay");
const elPromoBox = document.getElementById("promo-box");
const elDepthSelect = document.getElementById("depth-select");
const elBtnReanalyze = document.getElementById("btn-reanalyze");
const elBtnSound = document.getElementById("btn-sound");
const elBtnAutoplay = document.getElementById("btn-autoplay");

// ---------- State ----------
let gameMeta = { white: "White", black: "Black", whiteElo: "", blackElo: "", result: "*" };
let positions = []; // positions[0] = startpos, positions[i] = after ply i
let moves = [];     // moves[i-1] = info for ply i (move object, clocks, opening, eval, classification)
let currentPly = 0; // 0 .. moves.length
let flipped = false;
let soundEnabled = true;
let previewBestMove = false;
let autoplayTimer = null;
let engineWorker = null;
let analysisRunId = 0;
let activePgn = "";
let audioCtx = null;

// Interactive "What-If" exploration state (never mutates the real game!)
let exploreActive = false;
let exploreBranchPly = 0;
let exploreStack = []; // [{ fen, san, from, to, promotion, color, captured, eval, bestUci, bestSan, evalDepth, isEvaluating }]
let exploreIdx = -1;   // -1 means at branch root; 0..exploreStack.length-1
let selectedSquare = null;
let legalTargets = new Map(); // targetSq -> { isCapture, isPromotion }
let dragState = null; // { fromSq, ghostEl, startX, startY, moved }
let exploreEngine = null;
let exploreEvalRunId = 0;
let pendingMoveAnim = null; // [{ from, to }] — consumed once by renderBoard()

// Forced-checkmate step-through mode
let mateState = null; // { baseFen, winner, mateIn, steps: [{fen, san, from, to, promotion, color, captured}], idx, loadingNext, fromExplore, autoTimer }

// ---------- Audio (subtle Web Audio move sounds) ----------
function playSound(kind = "move") {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (kind === "capture") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(65, now + 0.085);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.095);
    } else if (kind === "check") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(740, now + 0.07);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.15);
    } else {
      osc.type = "sine";
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(120, now + 0.055);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.start(now);
      osc.stop(now + 0.065);
    }
  } catch {
    // Ignore audio errors
  }
}

// ---------- PGN Parsing & Opening Detection ----------
function extractClocksFromPgn(pgn) {
  const clocks = [];
  const hasClocks = /\{\s*\[%clk\s+[^\]]+\]\s*\}/.test(pgn);
  if (!hasClocks) return clocks;

  const stripped = String(pgn || "")
    .replace(/^\[[^\]]*\]\s*$/gm, "")
    .replace(/\r/g, " ");
  const moveClockPairs = stripped.matchAll(/(\S+)\s*(?:\{\s*\[%clk\s+([^\]]+)\][^}]*\})?/g);
  for (const m of moveClockPairs) {
    const tok = m[1];
    if (/^\d+\.+$/.test(tok) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok) || tok.startsWith("{") || tok.startsWith(";")) {
      continue;
    }
    clocks.push(m[2] ? formatClock(m[2].trim()) : "");
  }
  return clocks;
}

function formatClock(raw) {
  const m = raw.match(/^(\d+):(\d{2}):(\d{2})(?:\.\d+)?$/);
  if (!m) return raw;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = m[3];
  return h > 0 ? `${h}:${String(min).padStart(2, "0")}:${sec}` : `${min}:${sec}`;
}

function loadPgnGame(rawPgn) {
  const chess = new Chess();
  const cleanPgn = String(rawPgn || "").replace(/\r\n/g, "\n").trim();
  chess.loadPgn(cleanPgn, { strict: false });

  const headers = chess.getHeaders ? chess.getHeaders() : {};
  gameMeta = {
    white: headers.White || "White",
    black: headers.Black || "Black",
    whiteElo: headers.WhiteElo && headers.WhiteElo !== "?" ? headers.WhiteElo : "",
    blackElo: headers.BlackElo && headers.BlackElo !== "?" ? headers.BlackElo : "",
    result: headers.Result || "*"
  };

  const history = chess.history({ verbose: true });
  if (history.length === 0) {
    throw new Error("No moves found in PGN.");
  }

  const clocks = extractClocksFromPgn(cleanPgn);

  positions = [];
  moves = [];
  const replay = new Chess();
  positions.push({ fen: replay.fen(), eval: { type: "cp", value: 20 }, bestUci: null, secondBestEval: null });

  let sanSeq = [];
  let lastOpening = "";
  let inBook = true;

  for (let i = 0; i < history.length; i++) {
    const mv = history[i];
    const fenBefore = replay.fen();
    replay.move(mv);
    const fenAfter = replay.fen();

    sanSeq.push(mv.san);
    const key = sanSeq.join(" ");
    let isBook = false;
    let openingName = lastOpening;
    if (inBook && i < 24 && OPENINGS[key]) {
      const parts = OPENINGS[key].split("|");
      openingName = parts[1] || parts[0];
      lastOpening = openingName;
      isBook = true;
    } else if (inBook) {
      inBook = false;
    }

    positions.push({
      fen: fenAfter,
      eval: null,
      bestUci: null,
      secondBestEval: null
    });

    moves.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color: mv.color,
      san: mv.san,
      from: mv.from,
      to: mv.to,
      promotion: mv.promotion || "",
      captured: mv.captured || "",
      fenBefore,
      fenAfter,
      clock: clocks[i] || "",
      isBook,
      openingName: isBook ? openingName : lastOpening,
      classification: isBook ? "book" : null,
      accuracy: null,
      bestUci: null,
      bestSan: null,
      evalBefore: null,
      evalAfter: null
    });
  }

  activePgn = cleanPgn;
  currentPly = 0;
  previewBestMove = false;

  if (lastOpening) {
    elOpeningPill.textContent = lastOpening;
    elOpeningPill.hidden = false;
  } else {
    elOpeningPill.hidden = true;
  }

  elAccLabelWhite.textContent = gameMeta.white;
  elAccLabelBlack.textContent = gameMeta.black;
  elEmpty.hidden = true;
  elWorkspace.hidden = false;

  renderPlayerBars();
  renderCounts();
  renderMoveList();
  renderGraph();
  renderBoard();
  renderCoach();
  updateTransportButtons();
}

// ---------- Stockfish 19 Lite Web Worker ----------
class StockfishEngine {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.currentResolver = null;
    this.onProgress = null;
    this.lines = {};
    this.currentTurn = "w";
  }

  init() {
    return new Promise((resolve, reject) => {
      try {
        this.worker = new Worker(getAssetUrl("lib/stockfish-19-lite-single.js"));
      } catch (err) {
        reject(err);
        return;
      }

      const timeout = setTimeout(() => {
        if (!this.ready) reject(new Error("Stockfish failed to initialize in time."));
      }, 20000);

      this.worker.onmessage = (event) => {
        const line = typeof event.data === "string" ? event.data : "";
        if (!line) return;

        if (line === "readyok") {
          this.ready = true;
          clearTimeout(timeout);
          resolve();
          return;
        }

        if (line.startsWith("info ") && line.includes(" score ")) {
          const mpvMatch = line.match(/\bmultipv\s+(\d+)/);
          const pvIdx = mpvMatch ? Number(mpvMatch[1]) : 1;
          const depthMatch = line.match(/\bdepth\s+(\d+)/);
          const depth = depthMatch ? Number(depthMatch[1]) : 0;
          const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
          const pvMatch = line.match(/\bpv\s+([a-h1-8qrbn ]+)/);

          if (scoreMatch && depth >= 1) {
            const rawVal = Number(scoreMatch[2]);
            // Convert side-to-move score to White's POV
            const whiteVal = this.currentTurn === "w" ? rawVal : -rawVal;
            const prev = this.lines[pvIdx];
            if (!prev || depth >= prev.depth) {
              const pvMoves = pvMatch ? pvMatch[1].trim().split(/\s+/).filter((m) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)) : [];
              this.lines[pvIdx] = {
                depth,
                eval: { type: scoreMatch[1], value: whiteVal },
                uci: pvMoves[0] || null,
                pv: pvMoves
              };
              if (pvIdx === 1 && this.onProgress && depth >= 4) {
                this.onProgress({
                  depth,
                  eval: this.lines[1].eval,
                  bestUci: this.lines[1].uci,
                  pv: pvMoves
                });
              }
            }
          }
          return;
        }

        if (line.startsWith("bestmove ") && this.currentResolver) {
          const bmMatch = line.match(/^bestmove\s+(\S+)/);
          const bestMove = bmMatch && bmMatch[1] !== "(none)" ? bmMatch[1] : null;
          const resolver = this.currentResolver;
          this.currentResolver = null;
          this.onProgress = null;
          const line1 = this.lines[1];
          const fallbackPv = bestMove ? [bestMove] : [];
          resolver({
            bestUci: bestMove || line1?.uci || null,
            pv: line1?.pv?.length ? line1.pv : fallbackPv,
            eval: line1?.eval || { type: "cp", value: 0 },
            secondBestEval: this.lines[2]?.eval || null
          });
        }
      };

      this.worker.onerror = (err) => {
        clearTimeout(timeout);
        if (this.currentResolver) {
          const r = this.currentResolver;
          this.currentResolver = null;
          r({ bestUci: null, eval: { type: "cp", value: 0 }, secondBestEval: null });
        }
        if (!this.ready) reject(err);
      };

      this.worker.postMessage("uci");
      this.worker.postMessage("setoption name MultiPV value 2");
      this.worker.postMessage("isready");
    });
  }

  evaluate(fen, depth, onProgress = null) {
    return new Promise((resolve) => {
      if (!this.worker) {
        resolve({ bestUci: null, eval: { type: "cp", value: 0 }, secondBestEval: null });
        return;
      }
      this.lines = {};
      this.currentTurn = fen.split(" ")[1] === "b" ? "b" : "w";
      this.currentResolver = resolve;
      this.onProgress = onProgress;
      this.worker.postMessage(`position fen ${fen}`);
      this.worker.postMessage(`go depth ${depth}`);
    });
  }

  cancelSearch() {
    if (this.currentResolver) {
      const r = this.currentResolver;
      this.currentResolver = null;
      this.onProgress = null;
      if (this.worker) this.worker.postMessage("stop");
      r(null);
    }
  }

  stop() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
  }
}

function uciToSan(fen, uci) {
  if (!uci || uci.length < 4) return null;
  try {
    const c = new Chess(fen);
    const mv = c.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || undefined
    });
    return mv ? mv.san : null;
  } catch {
    return null;
  }
}

function getTerminalEval(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) {
    // Side to move is checkmated
    return c.turn() === "w" ? { type: "mate", value: 0 } : { type: "mate", value: 0 };
  }
  if (c.isDraw() || c.isStalemate() || c.isInsufficientMaterial()) {
    return { type: "cp", value: 0 };
  }
  return null;
}

async function runFullAnalysis(depth) {
  const runId = ++analysisRunId;
  if (engineWorker) {
    engineWorker.stop();
    engineWorker = null;
  }

  // Reset analysis fields
  moves.forEach((m) => {
    m.classification = m.isBook ? "book" : null;
    m.accuracy = null;
    m.bestUci = null;
    m.bestSan = null;
    m.evalBefore = null;
    m.evalAfter = null;
  });
  positions.forEach((p, idx) => {
    p.eval = idx === 0 ? { type: "cp", value: 20 } : null;
    p.bestUci = null;
    p.pv = [];
    p.secondBestEval = null;
  });

  elStatusDot.classList.add("busy");
  elStatusText.textContent = "Starting Stockfish 19...";
  elStatusPct.textContent = "0%";
  elProgressBar.style.width = "2%";
  renderCounts();
  renderMoveList();
  renderGraph();

  const engine = new StockfishEngine();
  engineWorker = engine;

  try {
    await engine.init();
  } catch (err) {
    elStatusDot.classList.remove("busy");
    elStatusText.textContent = "Engine error — try reloading page";
    console.error("Stockfish init failed:", err);
    return;
  }

  if (runId !== analysisRunId) return;

  const total = positions.length;

  for (let i = 0; i < total; i++) {
    if (runId !== analysisRunId) return;

    const pos = positions[i];
    const check = new Chess(pos.fen);
    let result;

    if (check.isCheckmate()) {
      // Side to move is checkmated -> the opposite side won!
      const whiteWon = check.turn() === "b";
      result = {
        bestUci: null,
        eval: { type: "mate", value: whiteWon ? 1 : -1 },
        secondBestEval: null
      };
    } else if (check.isDraw() || check.isStalemate() || check.isInsufficientMaterial()) {
      result = { bestUci: null, eval: { type: "cp", value: 0 }, secondBestEval: null };
    } else if (i === 0) {
      // Fast opening startpos eval
      result = await engine.evaluate(pos.fen, Math.min(depth, 10));
    } else {
      result = await engine.evaluate(pos.fen, depth);
    }

    if (runId !== analysisRunId) return;

    pos.eval = result.eval;
    pos.bestUci = result.bestUci;
    pos.pv = result.pv || (result.bestUci ? [result.bestUci] : []);
    pos.secondBestEval = result.secondBestEval;

    // Classify the move that LED to position i
    if (i > 0) {
      const m = moves[i - 1];
      const prevPos = positions[i - 1];
      const prevClass = i >= 2 ? moves[i - 2].classification : null;
      const chessBefore = new Chess(m.fenBefore);
      const chessAfter = new Chess(m.fenAfter);

      const classified = classifyMove({
        move: m,
        beforeEval: prevPos.eval,
        afterEval: pos.eval,
        bestUci: prevPos.bestUci,
        secondBestEval: prevPos.secondBestEval,
        isBookMove: m.isBook,
        prevClass,
        chessBefore,
        chessAfter
      });

      m.classification = classified.classification;
      m.accuracy = classified.accuracy;
      m.bestUci = prevPos.bestUci;
      m.bestSan = uciToSan(m.fenBefore, prevPos.bestUci);
      m.evalBefore = prevPos.eval;
      m.evalAfter = pos.eval;

      // Update UI incrementally so badges & graph appear live!
      updateAccuracyAndCounts();
      renderMoveRowUpdate(i - 1);
      renderGraph();
      if (currentPly === i) {
        renderBoard();
        renderCoach();
        renderEvalBar();
      }
    }

    const pct = Math.round(((i + 1) / total) * 100);
    elProgressBar.style.width = `${pct}%`;
    elStatusPct.textContent = `${pct}%`;
    elStatusText.textContent =
      i + 1 < total ? `Reviewing move ${Math.ceil(i / 2)} / ${Math.ceil(moves.length / 2)}...` : "Review complete";
  }

  if (runId !== analysisRunId) return;
  elStatusDot.classList.remove("busy");
  elStatusText.textContent = `Review complete (Depth ${depth})`;
  elProgressBar.style.width = "100%";
  updateAccuracyAndCounts();
  renderBoard();
  renderCoach();
  renderEvalBar();
  renderGraph();
}

// ---------- Rendering ----------
function renderPlayerBars() {
  const topIsWhite = flipped;
  const topColor = topIsWhite ? "white" : "black";
  const botColor = topIsWhite ? "black" : "white";

  document.getElementById("avatar-top").className = `player-avatar ${topColor}`;
  document.getElementById("avatar-top").textContent = topIsWhite ? "W" : "B";
  document.getElementById("name-top").textContent = topIsWhite ? gameMeta.white : gameMeta.black;
  document.getElementById("rating-top").textContent = topIsWhite
    ? gameMeta.whiteElo ? `(${gameMeta.whiteElo})` : ""
    : gameMeta.blackElo ? `(${gameMeta.blackElo})` : "";

  document.getElementById("avatar-bottom").className = `player-avatar ${botColor}`;
  document.getElementById("avatar-bottom").textContent = topIsWhite ? "B" : "W";
  document.getElementById("name-bottom").textContent = topIsWhite ? gameMeta.black : gameMeta.white;
  document.getElementById("rating-bottom").textContent = topIsWhite
    ? gameMeta.blackElo ? `(${gameMeta.blackElo})` : ""
    : gameMeta.whiteElo ? `(${gameMeta.whiteElo})` : "";

  updateClocks();
}

function updateClocks() {
  let whiteClock = "";
  let blackClock = "";
  for (let i = currentPly - 1; i >= 0; i--) {
    if (!whiteClock && moves[i].color === "w" && moves[i].clock) whiteClock = moves[i].clock;
    if (!blackClock && moves[i].color === "b" && moves[i].clock) blackClock = moves[i].clock;
    if (whiteClock && blackClock) break;
  }

  const topClockEl = document.getElementById("clock-top");
  const botClockEl = document.getElementById("clock-bottom");
  const topClock = flipped ? whiteClock : blackClock;
  const botClock = flipped ? blackClock : whiteClock;

  topClockEl.textContent = topClock;
  topClockEl.hidden = !topClock;
  botClockEl.textContent = botClock;
  botClockEl.hidden = !botClock;
}

// ---------- Forced Checkmate Step-Through Helpers ----------
function getCurrentMateSource() {
  if (exploreActive && exploreIdx >= 0 && exploreStack[exploreIdx]) {
    const e = exploreStack[exploreIdx];
    if (e.isEvaluating) return null;
    if (e.eval?.type === "mate" && Math.abs(e.eval.value) > 0 && !new Chess(e.fen).isCheckmate()) {
      return {
        fen: e.fen,
        eval: e.eval,
        pv: Array.isArray(e.pv) && e.pv.length ? e.pv : (e.bestUci ? [e.bestUci] : [])
      };
    }
    return null;
  }

  const pos = positions[currentPly];
  if (!pos || !pos.eval || pos.eval.type !== "mate" || Math.abs(pos.eval.value) === 0) return null;
  if (new Chess(pos.fen).isCheckmate()) return null;
  const pv = Array.isArray(pos.pv) && pos.pv.length ? pos.pv : (pos.bestUci ? [pos.bestUci] : []);
  if (pv.length === 0) return null;
  return { fen: pos.fen, eval: pos.eval, pv };
}

function buildStepsFromPv(startFen, uciList) {
  const c = new Chess(startFen);
  const steps = [];
  for (const uci of uciList) {
    if (!uci || uci.length < 4) break;
    try {
      const mv = c.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4] || undefined
      });
      if (!mv) break;
      steps.push({
        fen: c.fen(),
        san: mv.san,
        from: mv.from,
        to: mv.to,
        promotion: mv.promotion || "",
        color: mv.color,
        captured: mv.captured || ""
      });
      if (c.isCheckmate()) break;
    } catch {
      break;
    }
  }
  return steps;
}

function stopMateAuto() {
  if (mateState?.autoTimer) {
    clearInterval(mateState.autoTimer);
    mateState.autoTimer = null;
  }
  elBtnMateAuto.textContent = "⏯";
}

function exitMateMode(rerender = true) {
  if (!mateState) return;
  stopMateAuto();
  mateState = null;
  clearSelection();
  if (rerender) {
    renderBoard();
    renderCoach();
    updateTransportButtons();
  }
}

function enterMateMode() {
  const src = getCurrentMateSource();
  if (!src) return;
  stopAutoplay();
  clearSelection();
  previewBestMove = false;

  const steps = buildStepsFromPv(src.fen, src.pv);
  if (steps.length === 0) return;

  mateState = {
    baseFen: src.fen,
    baseEval: src.eval,
    winner: src.eval.value > 0 ? "White" : "Black",
    mateIn: Math.abs(src.eval.value),
    steps,
    idx: -1, // -1 = starting position, showing golden arrow for steps[0]
    loadingNext: false,
    autoTimer: null
  };

  renderBoard();
  renderCoach();
  updateTransportButtons();
}

function isMateSequenceFinished() {
  if (!mateState || mateState.idx < 0) return false;
  const cur = mateState.steps[mateState.idx];
  return Boolean(cur && cur.san.includes("#"));
}

async function extendMateLineIfNeeded() {
  if (!mateState || mateState.loadingNext) return false;
  const lastFen = mateState.idx >= 0 ? mateState.steps[mateState.idx].fen : mateState.baseFen;
  if (new Chess(lastFen).isCheckmate()) return false;

  mateState.loadingNext = true;
  renderCoach();

  if (!exploreEngine) {
    exploreEngine = new StockfishEngine();
    try {
      await exploreEngine.init();
    } catch {
      if (mateState) mateState.loadingNext = false;
      renderCoach();
      return false;
    }
  }

  const target = mateState;
  const res = await exploreEngine.evaluate(lastFen, Math.min(Number(elDepthSelect.value) || 12, 14));
  if (mateState !== target || !res) return false;

  target.loadingNext = false;
  const extraPv = Array.isArray(res.pv) && res.pv.length ? res.pv : (res.bestUci ? [res.bestUci] : []);
  const newSteps = buildStepsFromPv(lastFen, extraPv);
  if (newSteps.length > 0) {
    target.steps.push(...newSteps);
    return true;
  }
  renderCoach();
  return false;
}

async function stepMateNext() {
  if (!mateState) return;
  if (isMateSequenceFinished()) {
    stopMateAuto();
    return;
  }

  if (mateState.idx + 1 >= mateState.steps.length) {
    const extended = await extendMateLineIfNeeded();
    if (!extended || !mateState) {
      stopMateAuto();
      return;
    }
  }

  mateState.idx++;
  const step = mateState.steps[mateState.idx];
  clearSelection();
  queueMoveAnimation(step);

  if (step.san.includes("+") || step.san.includes("#")) playSound("check");
  else if (step.captured) playSound("capture");
  else playSound("move");

  if (step.san.includes("#")) stopMateAuto();

  renderBoard();
  renderCoach();
  updateTransportButtons();
}

function stepMatePrev() {
  if (!mateState || mateState.idx < 0) return;
  stopMateAuto();
  const undone = mateState.steps[mateState.idx];
  mateState.idx--;
  clearSelection();
  if (undone) pendingMoveAnim = [{ from: undone.to, to: undone.from }];
  renderBoard();
  renderCoach();
  updateTransportButtons();
}

function toggleMateAuto() {
  if (!mateState) return;
  if (mateState.autoTimer) {
    stopMateAuto();
    return;
  }
  if (isMateSequenceFinished()) {
    mateState.idx = -1;
    renderBoard();
    renderCoach();
  }
  elBtnMateAuto.textContent = "⏸";
  stepMateNext();
  mateState.autoTimer = setInterval(() => {
    if (!mateState || isMateSequenceFinished()) {
      stopMateAuto();
      return;
    }
    stepMateNext();
  }, 850);
}

function syncMateRowUI() {
  if (mateState) {
    elCoachMateRow.hidden = false;
    elBtnShowMate.hidden = true;
    elBtnMatePrev.hidden = false;
    elBtnMateNext.hidden = false;
    elBtnMateAuto.hidden = false;
    elBtnMateExit.hidden = false;
    elBtnMatePrev.disabled = mateState.idx < 0;
    const finished = isMateSequenceFinished();
    elBtnMateNext.disabled = finished || mateState.loadingNext;
    elBtnMateAuto.disabled = mateState.loadingNext;
    const totalShown = mateState.steps.length;
    elMateLabel.textContent = finished
      ? `Checkmate! (${mateState.winner})`
      : mateState.loadingNext
        ? "Finding next move..."
        : `M${mateState.mateIn} · ${mateState.idx + 1}/${totalShown}`;
    if (elBtnEvalShowMate) {
      elBtnEvalShowMate.hidden = false;
      elBtnEvalShowMate.textContent = "Exit Mate";
      elBtnEvalShowMate.classList.add("exit");
    }
    return;
  }

  const src = getCurrentMateSource();
  if (src) {
    const winner = src.eval.value > 0 ? "White" : "Black";
    const count = Math.abs(src.eval.value);
    elCoachMateRow.hidden = false;
    elMateLabel.textContent = `Mate in ${count} (${winner})`;
    elBtnShowMate.hidden = false;
    elBtnMatePrev.hidden = true;
    elBtnMateNext.hidden = true;
    elBtnMateAuto.hidden = true;
    elBtnMateExit.hidden = true;
    if (elBtnEvalShowMate) {
      elBtnEvalShowMate.hidden = false;
      elBtnEvalShowMate.textContent = `Show M${count}`;
      elBtnEvalShowMate.classList.remove("exit");
    }
  } else {
    elCoachMateRow.hidden = true;
    if (elBtnEvalShowMate) {
      elBtnEvalShowMate.hidden = true;
      elBtnEvalShowMate.classList.remove("exit");
    }
  }
}

// ---------- Interactive What-If Exploration Helpers ----------
function getCurrentDisplayFen() {
  if (mateState) {
    return mateState.idx >= 0 ? mateState.steps[mateState.idx].fen : mateState.baseFen;
  }
  if (exploreActive && exploreIdx >= 0 && exploreStack[exploreIdx]) {
    return exploreStack[exploreIdx].fen;
  }
  const activeMove = currentPly > 0 ? moves[currentPly - 1] : null;
  if (previewBestMove && activeMove?.bestUci) {
    try {
      const c = new Chess(activeMove.fenBefore);
      const bestMv = c.move({
        from: activeMove.bestUci.slice(0, 2),
        to: activeMove.bestUci.slice(2, 4),
        promotion: activeMove.bestUci[4] || undefined
      });
      if (bestMv) return c.fen();
    } catch {
      // Fallback to real position
    }
  }
  return positions[currentPly]?.fen || new Chess().fen();
}

function getCurrentEval() {
  if (mateState) {
    if (isMateSequenceFinished()) {
      return { type: "mate", value: mateState.winner === "White" ? 1 : -1 };
    }
    const remainingPlies = Math.max(1, mateState.steps.length - (mateState.idx + 1));
    const movesLeft = Math.ceil(remainingPlies / 2);
    return { type: "mate", value: mateState.winner === "White" ? movesLeft : -movesLeft };
  }
  if (exploreActive && exploreIdx >= 0 && exploreStack[exploreIdx]) {
    return exploreStack[exploreIdx].eval || positions[exploreBranchPly]?.eval || { type: "cp", value: 0 };
  }
  return positions[currentPly]?.eval || { type: "cp", value: 0 };
}

function clearSelection() {
  selectedSquare = null;
  legalTargets = new Map();
}

function selectSquareForMove(sqName) {
  const fen = getCurrentDisplayFen();
  const chess = new Chess(fen);
  const piece = chess.get(sqName);
  if (!piece || piece.color !== chess.turn()) {
    clearSelection();
    return false;
  }
  const legal = chess.moves({ square: sqName, verbose: true });
  selectedSquare = sqName;
  legalTargets = new Map();
  for (const mv of legal) {
    const prev = legalTargets.get(mv.to);
    legalTargets.set(mv.to, {
      isCapture: Boolean(mv.captured || prev?.isCapture),
      isPromotion: Boolean(mv.promotion || prev?.isPromotion)
    });
  }
  return true;
}

function askPromotion(color) {
  return new Promise((resolve) => {
    elPromoBox.innerHTML = "";
    const choices = ["q", "r", "b", "n"];
    for (const p of choices) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "promo-choice";
      btn.innerHTML = PIECE_SVGS[`${color}${p.toUpperCase()}`] || p.toUpperCase();
      btn.addEventListener("click", () => {
        elPromoOverlay.hidden = true;
        resolve(p);
      });
      elPromoBox.appendChild(btn);
    }
    elPromoOverlay.onclick = (e) => {
      if (e.target === elPromoOverlay) {
        elPromoOverlay.hidden = true;
        resolve(null);
      }
    };
    elPromoOverlay.hidden = false;
  });
}

function queueMoveAnimation(moveObj) {
  if (!moveObj || !moveObj.from || !moveObj.to) return;
  const anims = [{ from: moveObj.from, to: moveObj.to }];
  // Also glide the rook smoothly during castling!
  const san = moveObj.san || "";
  if (san.startsWith("O-O-O")) {
    const rank = moveObj.color === "w" ? "1" : "8";
    anims.push({ from: `a${rank}`, to: `d${rank}` });
  } else if (san.startsWith("O-O")) {
    const rank = moveObj.color === "w" ? "1" : "8";
    anims.push({ from: `h${rank}`, to: `f${rank}` });
  }
  pendingMoveAnim = anims;
}

function squareToGridCoords(sq) {
  const fileIdx = sq.charCodeAt(0) - 97;
  const rankIdx = Number(sq[1]) - 1;
  return {
    col: flipped ? 7 - fileIdx : fileIdx,
    row: flipped ? rankIdx : 7 - rankIdx
  };
}

function applyPendingPieceAnimations() {
  if (!pendingMoveAnim || pendingMoveAnim.length === 0) return;
  const anims = pendingMoveAnim;
  pendingMoveAnim = null;

  const movingPieces = [];
  for (const a of anims) {
    const targetSqEl = elBoardGrid.querySelector(`.square[data-sq="${a.to}"]`);
    const pieceEl = targetSqEl?.querySelector(".piece");
    if (!pieceEl) continue;

    const fromC = squareToGridCoords(a.from);
    const toC = squareToGridCoords(a.to);
    const dxPct = (fromC.col - toC.col) * 100;
    const dyPct = (fromC.row - toC.row) * 100;
    if (dxPct === 0 && dyPct === 0) continue;

    // Position at origin with no transition first
    pieceEl.style.transition = "none";
    pieceEl.style.transform = `translate(${dxPct}%, ${dyPct}%)`;
    pieceEl.classList.add("animating");
    movingPieces.push(pieceEl);
  }

  if (movingPieces.length === 0) return;
  // Force reflow so browser registers starting offset before transitioning
  void elBoardGrid.offsetWidth;
  requestAnimationFrame(() => {
    for (const el of movingPieces) {
      el.style.transition = "";
      el.style.transform = "translate(0%, 0%)";
      el.addEventListener(
        "transitionend",
        () => {
          el.classList.remove("animating");
          el.style.transform = "";
        },
        { once: true }
      );
    }
  });
}

async function tryPlayUserMove(fromSq, toSq, skipAnimation = false) {
  if (!fromSq || !toSq || fromSq === toSq) return false;
  const baseFen = getCurrentDisplayFen();
  const chess = new Chess(baseFen);
  const legal = chess.moves({ square: fromSq, verbose: true }).filter((m) => m.to === toSq);
  if (legal.length === 0) return false;

  let promotion = undefined;
  if (legal.some((m) => m.promotion)) {
    const picked = await askPromotion(chess.turn());
    if (!picked) {
      clearSelection();
      renderBoard();
      return false;
    }
    promotion = picked;
  }

  const mv = chess.move({ from: fromSq, to: toSq, promotion });
  if (!mv) return false;

  stopAutoplay();
  clearSelection();

  // If inside Mate Line mode and user plays the exact next mate move, advance smoothly!
  if (mateState) {
    const nextStep = mateState.steps[mateState.idx + 1];
    if (
      nextStep &&
      nextStep.from === mv.from &&
      nextStep.to === mv.to &&
      (nextStep.promotion || "") === (mv.promotion || "")
    ) {
      mateState.idx++;
      if (!skipAnimation) queueMoveAnimation(nextStep);
      if (nextStep.san.includes("+") || nextStep.san.includes("#")) playSound("check");
      else if (nextStep.captured) playSound("capture");
      else playSound("move");
      if (nextStep.san.includes("#")) stopMateAuto();
      renderBoard();
      renderCoach();
      updateTransportButtons();
      return true;
    }
    // User chose a different move — leave Mate Line mode and explore freely
    exitMateMode(false);
  }

  // If NOT exploring and user plays the exact main-line next move, simply advance!
  if (!exploreActive && !previewBestMove && currentPly < moves.length) {
    const nextMain = moves[currentPly];
    if (
      nextMain.from === mv.from &&
      nextMain.to === mv.to &&
      (nextMain.promotion || "") === (mv.promotion || "")
    ) {
      goToPly(currentPly + 1, false, !skipAnimation);
      return true;
    }
  }

  // Otherwise enter or extend What-If exploration mode!
  if (!exploreActive) {
    exploreActive = true;
    exploreBranchPly = currentPly;
    exploreStack = [];
    exploreIdx = -1;
    previewBestMove = false;
  } else if (exploreIdx < exploreStack.length - 1) {
    // Branching from an earlier point inside the What-If line
    exploreStack = exploreStack.slice(0, exploreIdx + 1);
  }

  const entry = {
    fen: chess.fen(),
    san: mv.san,
    from: mv.from,
    to: mv.to,
    promotion: mv.promotion || "",
    color: mv.color,
    captured: mv.captured || "",
    eval: null,
    bestUci: null,
    bestSan: null,
    evalDepth: 0,
    isEvaluating: true
  };

  exploreStack.push(entry);
  exploreIdx = exploreStack.length - 1;

  if (mv.san.includes("+") || mv.san.includes("#")) playSound("check");
  else if (mv.captured) playSound("capture");
  else playSound("move");

  if (!skipAnimation) queueMoveAnimation(mv);

  renderBoard();
  renderCoach();
  updateTransportButtons();

  evaluateExploreEntry(entry);
  return true;
}

async function evaluateExploreEntry(entry) {
  const myRunId = ++exploreEvalRunId;
  const startedAt = Date.now();
  const MIN_SETTLE_MS = 550;

  if (exploreEngine) {
    exploreEngine.cancelSearch();
  }

  const check = new Chess(entry.fen);
  if (check.isCheckmate()) {
    const whiteWon = check.turn() === "b";
    entry.eval = { type: "mate", value: whiteWon ? 1 : -1 };
    entry.bestUci = null;
    entry.bestSan = null;
    entry.isEvaluating = false;
    if (exploreActive && exploreStack[exploreIdx] === entry) {
      renderBoard();
      renderCoach();
    }
    return;
  }
  if (check.isDraw() || check.isStalemate() || check.isInsufficientMaterial()) {
    entry.eval = { type: "cp", value: 0 };
    entry.bestUci = null;
    entry.bestSan = null;
    entry.isEvaluating = false;
    if (exploreActive && exploreStack[exploreIdx] === entry) {
      renderBoard();
      renderCoach();
    }
    return;
  }

  if (!exploreEngine) {
    exploreEngine = new StockfishEngine();
    try {
      await exploreEngine.init();
    } catch (err) {
      entry.isEvaluating = false;
      console.error("Explore engine failed:", err);
      if (exploreActive && exploreStack[exploreIdx] === entry) renderCoach();
      return;
    }
  }

  if (myRunId !== exploreEvalRunId || !exploreActive) return;

  // Wait for Stockfish to finish completely (no mid-search jumping arrows!)
  const targetDepth = Math.min(Number(elDepthSelect.value) || 12, 13);
  const res = await exploreEngine.evaluate(entry.fen, targetDepth);

  if (myRunId !== exploreEvalRunId || !res || !exploreActive) return;

  // Ensure at least ~550ms elapsed so the final arrow settles calmly without flicker
  const remainingMs = MIN_SETTLE_MS - (Date.now() - startedAt);
  if (remainingMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, remainingMs));
    if (myRunId !== exploreEvalRunId || !exploreActive) return;
  }

  entry.eval = res.eval;
  entry.evalDepth = targetDepth;
  entry.bestUci = res.bestUci;
  entry.pv = res.pv || (res.bestUci ? [res.bestUci] : []);
  entry.bestSan = uciToSan(entry.fen, res.bestUci);
  entry.isEvaluating = false;

  if (exploreStack[exploreIdx] === entry) {
    renderBoard();
    renderCoach();
  }
}

function exitExploreMode() {
  if (!exploreActive) return;
  exploreEvalRunId++;
  if (exploreEngine) exploreEngine.cancelSearch();
  exploreActive = false;
  exploreStack = [];
  exploreIdx = -1;
  clearSelection();
  currentPly = exploreBranchPly;
  renderBoard();
  renderCoach();
  renderGraph();
  highlightActiveMoveButton();
  updateTransportButtons();
}

function stepExploreUndo() {
  if (!exploreActive) return;
  if (exploreIdx <= 0) {
    exitExploreMode();
    return;
  }
  const undone = exploreStack[exploreIdx];
  exploreIdx--;
  clearSelection();
  if (undone) pendingMoveAnim = [{ from: undone.to, to: undone.from }];
  renderBoard();
  renderCoach();
  updateTransportButtons();
}

function getSquareFromPoint(clientX, clientY) {
  const rect = elBoardGrid.getBoundingClientRect();
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
    return null;
  }
  const col = Math.floor(((clientX - rect.left) / rect.width) * 8);
  const row = Math.floor(((clientY - rect.top) / rect.height) * 8);
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  const files = "abcdefgh";
  const rankIdx = flipped ? row : 7 - row;
  const fileIdx = flipped ? 7 - col : col;
  return `${files[fileIdx]}${rankIdx + 1}`;
}

function handleBoardPointerDown(e) {
  if (e.button !== 0 && e.pointerType === "mouse") return;
  const sqEl = e.target.closest(".square[data-sq]");
  if (!sqEl) return;
  const sqName = sqEl.dataset.sq;

  // If a piece is already selected and user clicks a legal target dot/square -> smooth move!
  if (selectedSquare && legalTargets.has(sqName)) {
    e.preventDefault();
    tryPlayUserMove(selectedSquare, sqName, false);
    return;
  }

  // Otherwise try selecting this piece (and lift it immediately for dragging)
  const canDrag = selectSquareForMove(sqName);
  renderBoard();
  if (!canDrag) return;

  e.preventDefault();
  const fen = getCurrentDisplayFen();
  const pieceObj = new Chess(fen).get(sqName);
  if (!pieceObj) return;

  const originSqEl = elBoardGrid.querySelector(`.square[data-sq="${sqName}"]`);
  const sqRect = (originSqEl || sqEl).getBoundingClientRect();
  if (originSqEl) originSqEl.classList.add("drag-origin");

  const ghost = document.createElement("div");
  ghost.className = "drag-ghost";
  ghost.style.width = `${sqRect.width * 0.96}px`;
  ghost.style.height = `${sqRect.height * 0.96}px`;
  // Start slightly lifted at the piece center (snaps smoothly to cursor on move)
  ghost.style.left = `${e.clientX}px`;
  ghost.style.top = `${e.clientY - 4}px`;
  ghost.innerHTML = PIECE_SVGS[`${pieceObj.color}${pieceObj.type.toUpperCase()}`] || "";
  document.body.appendChild(ghost);

  dragState = {
    fromSq: sqName,
    originCenterX: sqRect.left + sqRect.width / 2,
    originCenterY: sqRect.top + sqRect.height / 2,
    ghostEl: ghost,
    startX: e.clientX,
    startY: e.clientY,
    moved: false,
    hoverEl: null
  };
}

function handleWindowPointerMove(e) {
  if (!dragState) return;
  const dist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
  if (!dragState.moved && dist > 6) {
    dragState.moved = true;
  }

  dragState.ghostEl.style.left = `${e.clientX}px`;
  dragState.ghostEl.style.top = `${e.clientY - 4}px`;

  if (dragState.hoverEl) {
    dragState.hoverEl.classList.remove("drag-over");
    dragState.hoverEl = null;
  }
  const sq = getSquareFromPoint(e.clientX, e.clientY);
  if (sq && legalTargets.has(sq)) {
    const hoverSq = elBoardGrid.querySelector(`.square[data-sq="${sq}"]`);
    if (hoverSq) {
      hoverSq.classList.add("drag-over");
      dragState.hoverEl = hoverSq;
    }
  }
}

function handleWindowPointerUp(e) {
  if (!dragState) return;
  const { fromSq, originCenterX, originCenterY, ghostEl, moved, hoverEl } = dragState;
  dragState = null;

  if (hoverEl) hoverEl.classList.remove("drag-over");

  const clearOriginDim = () => {
    const originSqEl = elBoardGrid.querySelector(`.square[data-sq="${fromSq}"]`);
    if (originSqEl) originSqEl.classList.remove("drag-origin");
  };

  if (!moved) {
    // Simple click: drop lifted ghost immediately, keep piece selected & dots shown!
    ghostEl.remove();
    clearOriginDim();
    return;
  }

  const dropSq = getSquareFromPoint(e.clientX, e.clientY);
  if (dropSq && legalTargets.has(dropSq)) {
    // Valid drop onto a legal dot/square -> commit move right where dropped!
    ghostEl.remove();
    tryPlayUserMove(fromSq, dropSq, true);
    return;
  }

  // Illegal drop -> smoothly snap the piece back to its origin square!
  ghostEl.classList.add("snap-back");
  void ghostEl.offsetWidth;
  ghostEl.style.left = `${originCenterX}px`;
  ghostEl.style.top = `${originCenterY}px`;
  let cleaned = false;
  const finishSnap = () => {
    if (cleaned) return;
    cleaned = true;
    ghostEl.remove();
    clearOriginDim();
  };
  ghostEl.addEventListener("transitionend", finishSnap, { once: true });
  setTimeout(finishSnap, 200);
}

function renderEvalBar() {
  const ev = getCurrentEval();
  const pct = evalToWhiteWinPct(ev);
  elEvalFill.style.width = `${Math.max(3, Math.min(97, pct))}%`;

  const scoreText = formatEvalWhite(ev);
  elEvalScore.textContent = scoreText;
  if (pct < 48) {
    elEvalScore.classList.add("black-adv");
  } else {
    elEvalScore.classList.remove("black-adv");
  }
}

function squareToBoardCenter(sq) {
  const file = sq.charCodeAt(0) - 97; // 0..7
  const rank = Number(sq[1]) - 1;     // 0..7
  const col = flipped ? 7 - file : file;
  const row = flipped ? rank : 7 - rank;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

function drawArrow(svgEl, fromSq, toSq, color, opacity = 0.85, strokeWidth = 18) {
  const start = squareToBoardCenter(fromSq);
  const end = squareToBoardCenter(toSq);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 10) return;

  const ux = dx / len;
  const uy = dy / len;
  const headLen = 34;
  const lineEndX = end.x - ux * (headLen * 0.72);
  const lineEndY = end.y - uy * (headLen * 0.72);

  const perpX = -uy;
  const perpY = ux;
  const headHalfW = 22;

  const p1 = `${end.x},${end.y}`;
  const p2 = `${lineEndX + perpX * headHalfW},${lineEndY + perpY * headHalfW}`;
  const p3 = `${lineEndX - perpX * headHalfW},${lineEndY - perpY * headHalfW}`;

  const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
  g.setAttribute("opacity", String(opacity));

  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("x1", String(start.x));
  line.setAttribute("y1", String(start.y));
  line.setAttribute("x2", String(lineEndX));
  line.setAttribute("y2", String(lineEndY));
  line.setAttribute("stroke", color);
  line.setAttribute("stroke-width", String(strokeWidth));
  line.setAttribute("stroke-linecap", "round");

  const head = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
  head.setAttribute("points", `${p1} ${p2} ${p3}`);
  head.setAttribute("fill", color);

  g.appendChild(line);
  g.appendChild(head);
  svgEl.appendChild(g);
}

function renderBoard() {
  const mateCurStep = mateState && mateState.idx >= 0 ? mateState.steps[mateState.idx] : null;
  const mateNextStep = mateState && mateState.idx + 1 < mateState.steps.length ? mateState.steps[mateState.idx + 1] : null;
  const exploreEntry = !mateState && exploreActive && exploreIdx >= 0 ? exploreStack[exploreIdx] : null;
  const activeMove = !mateState && !exploreActive && currentPly > 0 ? moves[currentPly - 1] : null;

  // Determine exact position to display
  let displayFen = getCurrentDisplayFen();
  let previewFrom = null;
  let previewTo = null;

  if (!mateState && !exploreActive && previewBestMove && activeMove?.bestUci) {
    try {
      const c = new Chess(activeMove.fenBefore);
      const bestMv = c.move({
        from: activeMove.bestUci.slice(0, 2),
        to: activeMove.bestUci.slice(2, 4),
        promotion: activeMove.bestUci[4] || undefined
      });
      if (bestMv) {
        displayFen = c.fen();
        previewFrom = bestMv.from;
        previewTo = bestMv.to;
      }
    } catch {
      // Ignore invalid preview
    }
  }

  const chess = new Chess(displayFen);
  const board = chess.board();
  const inCheck = chess.isCheck();
  const turn = chess.turn();

  elBoardGrid.innerHTML = "";
  const files = "abcdefgh";

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const rankIdx = flipped ? r : 7 - r;
      const fileIdx = flipped ? 7 - c : c;
      const sqName = `${files[fileIdx]}${rankIdx + 1}`;
      const isLight = (fileIdx + rankIdx) % 2 === 1;

      const sqDiv = document.createElement("div");
      sqDiv.className = `square ${isLight ? "light" : "dark"}`;
      sqDiv.dataset.sq = sqName;

      if (mateCurStep && (sqName === mateCurStep.from || sqName === mateCurStep.to)) {
        sqDiv.classList.add("last-move");
      } else if (exploreEntry && (sqName === exploreEntry.from || sqName === exploreEntry.to)) {
        sqDiv.classList.add("last-move");
      } else if (previewFrom && (sqName === previewFrom || sqName === previewTo)) {
        sqDiv.classList.add("last-move", "best-preview");
      } else if (activeMove && !previewFrom && (sqName === activeMove.from || sqName === activeMove.to)) {
        sqDiv.classList.add("last-move");
      }

      if (selectedSquare === sqName) {
        sqDiv.classList.add("selected");
      }

      const targetInfo = legalTargets.get(sqName);
      if (targetInfo) {
        sqDiv.classList.add(targetInfo.isCapture ? "legal-capture" : "legal-dot");
      }

      const pieceObj = board[7 - rankIdx][fileIdx];
      if (pieceObj && pieceObj.color === turn) {
        sqDiv.classList.add("draggable");
      }
      if (inCheck && pieceObj && pieceObj.type === "k" && pieceObj.color === turn) {
        sqDiv.classList.add("in-check");
      }

      // Coordinates on outer edges
      if (c === 0) {
        const rankSpan = document.createElement("span");
        rankSpan.className = "coord-rank";
        rankSpan.textContent = String(rankIdx + 1);
        sqDiv.appendChild(rankSpan);
      }
      if (r === 7) {
        const fileSpan = document.createElement("span");
        fileSpan.className = "coord-file";
        fileSpan.textContent = files[fileIdx];
        sqDiv.appendChild(fileSpan);
      }

      if (pieceObj) {
        const key = `${pieceObj.color}${pieceObj.type.toUpperCase()}`;
        const pieceEl = document.createElement("div");
        pieceEl.className = "piece";
        pieceEl.innerHTML = PIECE_SVGS[key] || "";
        sqDiv.appendChild(pieceEl);
      }

      // On-board classification badge icon (main game moves)
      if (!mateState && !exploreActive && !previewFrom && activeMove && sqName === activeMove.to && activeMove.classification) {
        const meta = CLASS_META[activeMove.classification];
        if (meta) {
          const badge = document.createElement("div");
          badge.className = "board-badge";
          badge.style.background = meta.color;
          badge.title = meta.label;
          badge.innerHTML = meta.svg;
          sqDiv.appendChild(badge);
        }
      }

      // King outcome badges for checkmate, stalemate, draw, or final game result (resign/timeout/draw)
      if (pieceObj && pieceObj.type === "k") {
        let outcome = null; // "win" | "mate-loss" | "loss" | "draw"
        if (chess.isCheckmate()) {
          outcome = pieceObj.color === turn ? "mate-loss" : "win";
        } else if (
          chess.isStalemate() ||
          chess.isInsufficientMaterial() ||
          chess.isDraw()
        ) {
          outcome = "draw";
        } else if (
          !mateState &&
          !exploreActive &&
          !previewFrom &&
          currentPly === moves.length &&
          moves.length > 0
        ) {
          if (gameMeta.result === "1-0") outcome = pieceObj.color === "w" ? "win" : "loss";
          else if (gameMeta.result === "0-1") outcome = pieceObj.color === "b" ? "win" : "loss";
          else if (gameMeta.result === "1/2-1/2") outcome = "draw";
        }

        if (outcome) {
          const kBadge = document.createElement("div");
          kBadge.className = `board-badge king-outcome king-${outcome}`;
          if (outcome === "win") {
            kBadge.title = "Winner";
            kBadge.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 18L4.5 7l4.5 4 3-6 3 6 4.5-4L21 18H3zm1 2h16v2H4v-2z"/></svg>`;
          } else if (outcome === "mate-loss") {
            kBadge.title = "Checkmated";
            kBadge.textContent = "#";
          } else if (outcome === "loss") {
            kBadge.title = "Lost";
            kBadge.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>`;
          } else {
            kBadge.title = chess.isStalemate() ? "Stalemate" : "Draw";
            kBadge.textContent = "½";
          }
          sqDiv.appendChild(kBadge);
        }
      }

      elBoardGrid.appendChild(sqDiv);
    }
  }

  // Draw crisp arrows (only after evaluation has completely settled — zero jumping!)
  elArrowLayer.innerHTML = "";
  if (mateState) {
    // Golden arrow pointing straight to the next move in the forced checkmate!
    if (mateNextStep) {
      drawArrow(elArrowLayer, mateNextStep.from, mateNextStep.to, "#f7c631", 0.94, 20);
    }
  } else if (exploreEntry) {
    if (!exploreEntry.isEvaluating && exploreEntry.bestUci && exploreEntry.bestUci.length >= 4) {
      drawArrow(elArrowLayer, exploreEntry.bestUci.slice(0, 2), exploreEntry.bestUci.slice(2, 4), "#81b64c", 0.9, 18);
    }
  } else if (previewFrom && previewTo) {
    drawArrow(elArrowLayer, previewFrom, previewTo, "#81b64c", 0.9, 18);
  } else if (activeMove && activeMove.classification) {
    const isError = ["inaccuracy", "mistake", "miss", "blunder"].includes(activeMove.classification);
    if (isError && activeMove.bestUci && activeMove.bestUci.length >= 4) {
      const meta = CLASS_META[activeMove.classification];
      drawArrow(elArrowLayer, activeMove.from, activeMove.to, meta.color, 0.55, 13);
      drawArrow(elArrowLayer, activeMove.bestUci.slice(0, 2), activeMove.bestUci.slice(2, 4), "#81b64c", 0.92, 18);
    }
  }

  renderEvalBar();
  updateClocks();
  applyPendingPieceAnimations();
}

function renderCounts() {
  elCountsGrid.innerHTML = "";
  for (const key of CLASS_ORDER) {
    const meta = CLASS_META[key];
    const row = document.createElement("div");
    row.className = "st-row st-class-row";
    row.innerHTML = `
      <span class="st-label">${meta.label}</span>
      <span class="st-count" id="cnt-w-${key}" style="color:${meta.color};">0</span>
      <span class="st-icon-col"><span class="badge-pill" style="background:${meta.color};">${meta.svg}</span></span>
      <span class="st-count" id="cnt-b-${key}" style="color:${meta.color};">0</span>
    `;
    elCountsGrid.appendChild(row);
  }
}

function updateAccuracyAndCounts() {
  const wAcc = computeSideAccuracy(moves, "w");
  const bAcc = computeSideAccuracy(moves, "b");
  elAccWhite.textContent = wAcc !== null ? `${wAcc.toFixed(1)}%` : "—";
  elAccBlack.textContent = bAcc !== null ? `${bAcc.toFixed(1)}%` : "—";

  const wEst = estimateGameElo(wAcc, gameMeta.whiteElo, gameMeta.blackElo);
  const bEst = estimateGameElo(bAcc, gameMeta.blackElo, gameMeta.whiteElo);
  elEloEstWhite.textContent = wEst !== null ? `~${wEst}` : "—";
  elEloEstBlack.textContent = bEst !== null ? `~${bEst}` : "—";

  const counts = { w: {}, b: {} };
  for (const k of CLASS_ORDER) {
    counts.w[k] = 0;
    counts.b[k] = 0;
  }
  for (const m of moves) {
    if (m.classification && counts[m.color][m.classification] !== undefined) {
      counts[m.color][m.classification]++;
    }
  }
  for (const k of CLASS_ORDER) {
    const wEl = document.getElementById(`cnt-w-${k}`);
    const bEl = document.getElementById(`cnt-b-${k}`);
    if (wEl) wEl.textContent = String(counts.w[k]);
    if (bEl) bEl.textContent = String(counts.b[k]);
  }
}

function renderCoach() {
  if (mateState) {
    const finished = isMateSequenceFinished();
    const nextStep = mateState.steps[mateState.idx + 1];
    elCoachBadge.style.background = finished ? "#81b64c" : "#f7c631";
    elCoachBadge.style.color = finished ? "#fff" : "#1f1e1b";
    elCoachBadge.textContent = finished ? "#" : "M";
    elCoachEval.textContent = formatEvalWhite(getCurrentEval());

    if (finished) {
      elCoachTitle.textContent = `Checkmate! ${mateState.winner} wins`;
      elCoachTitle.style.color = "#81b64c";
      elCoachSub.textContent = `Forced mate completed in ${mateState.steps.length} plies.`;
    } else if (nextStep) {
      const mover = nextStep.color === "w" ? "White" : "Black";
      elCoachTitle.textContent = `Mate in ${mateState.mateIn} · ${mover} to play`;
      elCoachTitle.style.color = "#fde68a";
      elCoachSub.textContent = `Follow the arrow: ${mover} plays ${nextStep.san} (or drag the piece).`;
    } else {
      elCoachTitle.textContent = `Mate in ${mateState.mateIn}`;
      elCoachTitle.style.color = "#fde68a";
      elCoachSub.textContent = mateState.loadingNext ? "Calculating continuation..." : "Click Next to continue.";
    }
    elCoachBestRow.hidden = true;
    elCoachBestText.textContent = "";
    elCoachExploreRow.hidden = true;
    syncMateRowUI();
    return;
  }

  elCoachBadge.style.color = "#ffffff";

  if (exploreActive && exploreIdx >= 0 && exploreStack[exploreIdx]) {
    const e = exploreStack[exploreIdx];
    const mover = e.color === "w" ? "White" : "Black";
    const opp = e.color === "w" ? "Black" : "White";
    elCoachBadge.style.background = "#1baca6";
    elCoachBadge.textContent = "↔";
    elCoachTitle.textContent = `What-If: ${mover} played ${e.san}`;
    elCoachTitle.style.color = "#6ee7e0";
    elCoachEval.textContent = e.eval ? formatEvalWhite(e.eval) : "...";

    if (e.san.includes("#")) {
      elCoachSub.textContent = `Checkmate for ${mover}!`;
    } else if (e.isEvaluating) {
      elCoachSub.textContent = "Analyzing best reply...";
    } else if (e.bestSan) {
      elCoachSub.textContent = `${opp}'s best reply: ${e.bestSan}`;
    } else {
      elCoachSub.textContent = "Keep moving either side to explore further!";
    }

    elCoachBestRow.hidden = true;
    elCoachBestText.textContent = "";
    elCoachExploreRow.hidden = false;
    const plyLine = exploreStack.slice(0, exploreIdx + 1).map((x) => x.san).join(" ");
    elExploreLabel.textContent = `Line: ${plyLine}`;
    syncMateRowUI();
    return;
  }

  elCoachExploreRow.hidden = true;

  if (currentPly === 0) {
    elCoachBadge.style.background = "#55524c";
    elCoachBadge.innerHTML = "▶";
    elCoachTitle.textContent = `${gameMeta.white} vs ${gameMeta.black}`;
    elCoachTitle.style.color = "";
    elCoachSub.textContent = "Drag any piece to test What-If moves, or press →.";
    elCoachEval.textContent = formatEvalWhite(positions[0]?.eval);
    elCoachBestRow.hidden = true;
    elCoachBestText.textContent = "";
    syncMateRowUI();
    return;
  }

  const m = moves[currentPly - 1];
  const evalText = formatEvalWhite(positions[currentPly]?.eval);
  elCoachEval.textContent = evalText;

  if (!m.classification) {
    elCoachBadge.style.background = "#55524c";
    elCoachBadge.textContent = "•";
    elCoachTitle.textContent = `${m.color === "w" ? `${m.moveNumber}.` : `${m.moveNumber}...`} ${m.san}`;
    elCoachTitle.style.color = "";
    elCoachSub.textContent = "Evaluating move with Stockfish 19...";
    elCoachBestRow.hidden = true;
    syncMateRowUI();
    return;
  }

  const meta = CLASS_META[m.classification];
  const comment = buildCoachComment({
    san: m.san,
    moveNumber: m.moveNumber,
    color: m.color,
    classification: m.classification,
    bestSan: m.bestSan,
    openingName: m.openingName,
    isEngineBest: m.bestUci === m.from + m.to + m.promotion
  });

  elCoachBadge.style.background = meta.color;
  elCoachBadge.innerHTML = meta.svg;
  elCoachTitle.textContent = comment.title;
  elCoachTitle.style.color = meta.color;
  elCoachSub.textContent = comment.sub;

  const isError = ["inaccuracy", "mistake", "miss", "blunder"].includes(m.classification);
  if (isError && m.bestSan) {
    elCoachBestRow.hidden = false;
    elCoachBestText.textContent = `Best move: ${m.bestSan}`;
    elBtnPreviewBest.textContent = previewBestMove ? "Back to Move" : "Show Best";
  } else {
    elCoachBestRow.hidden = true;
    elCoachBestText.textContent = "";
  }
  syncMateRowUI();
}

function renderMoveList() {
  elMovesList.innerHTML = "";
  for (let i = 0; i < moves.length; i += 2) {
    const row = document.createElement("div");
    row.className = "move-row";

    const num = document.createElement("span");
    num.className = "move-num";
    num.textContent = `${Math.floor(i / 2) + 1}.`;
    row.appendChild(num);

    row.appendChild(buildMoveButton(i));
    if (i + 1 < moves.length) {
      row.appendChild(buildMoveButton(i + 1));
    } else {
      row.appendChild(document.createElement("div"));
    }
    elMovesList.appendChild(row);
  }
  highlightActiveMoveButton();
}

function buildMoveButton(idx) {
  const m = moves[idx];
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "move-btn";
  btn.dataset.ply = String(idx + 1);
  updateMoveButtonContent(btn, m);
  btn.addEventListener("click", () => goToPly(idx + 1));
  return btn;
}

function updateMoveButtonContent(btn, m) {
  const meta = m.classification ? CLASS_META[m.classification] : null;
  const badgeHtml = meta
    ? `<span class="badge-pill" style="background:${meta.color};" title="${meta.label}">${meta.svg}</span>`
    : `<span style="width:18px;display:inline-block;"></span>`;
  const ev = positions[m.ply]?.eval;
  const evText = ev ? formatEvalWhite(ev) : "";
  btn.innerHTML = `${badgeHtml}<span>${m.san}</span><span class="move-eval">${evText}</span>`;
}

function renderMoveRowUpdate(idx) {
  const btn = elMovesList.querySelector(`.move-btn[data-ply="${idx + 1}"]`);
  if (btn) updateMoveButtonContent(btn, moves[idx]);
}

function highlightActiveMoveButton() {
  elMovesList.querySelectorAll(".move-btn.active").forEach((el) => el.classList.remove("active"));
  if (currentPly > 0) {
    const activeBtn = elMovesList.querySelector(`.move-btn[data-ply="${currentPly}"]`);
    if (activeBtn) {
      activeBtn.classList.add("active");
      // Scroll ONLY the internal move list container so the outer page never shifts!
      const listRect = elMovesList.getBoundingClientRect();
      const btnRect = activeBtn.getBoundingClientRect();
      if (btnRect.top < listRect.top) {
        elMovesList.scrollTop -= listRect.top - btnRect.top + 6;
      } else if (btnRect.bottom > listRect.bottom) {
        elMovesList.scrollTop += btnRect.bottom - listRect.bottom + 6;
      }
    }
  }
}

function renderGraph() {
  const W = 400;
  const H = 96;
  const maxIdx = Math.max(1, positions.length - 1);

  const pts = positions.map((p, i) => {
    const x = (i / maxIdx) * W;
    const winPct = p.eval ? evalToWhiteWinPct(p.eval) : 50;
    const y = H - (winPct / 100) * H;
    return { x, y, i, evaluated: Boolean(p.eval) };
  });

  const evalPts = pts.filter((p) => p.evaluated);
  const polyLine = evalPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath =
    evalPts.length > 0
      ? `M ${evalPts[0].x.toFixed(1)},${H} L ${polyLine} L ${evalPts[evalPts.length - 1].x.toFixed(1)},${H} Z`
      : "";

  const markerX = (currentPly / maxIdx) * W;

  elEvalGraph.innerHTML = `
    <rect x="0" y="0" width="${W}" height="${H / 2}" fill="rgba(255,255,255,0.03)" />
    <line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="rgba(255,255,255,0.18)" stroke-width="1" stroke-dasharray="3,3" />
    ${areaPath ? `<path d="${areaPath}" fill="rgba(241,240,236,0.88)" />` : ""}
    ${polyLine ? `<polyline points="${polyLine}" fill="none" stroke="#81b64c" stroke-width="1.6" />` : ""}
    <line x1="${markerX.toFixed(1)}" y1="0" x2="${markerX.toFixed(1)}" y2="${H}" stroke="#f7c631" stroke-width="2" />
  `;
}

// ---------- Navigation & Controls ----------
function goToPly(targetPly, silent = false, animate = true) {
  exitMateMode(false);
  if (exploreActive) {
    exploreEvalRunId++;
    if (exploreEngine) exploreEngine.cancelSearch();
    exploreActive = false;
    exploreStack = [];
    exploreIdx = -1;
  }
  clearSelection();

  const prevPly = currentPly;
  const clamped = Math.max(0, Math.min(moves.length, targetPly));
  const changed = clamped !== currentPly;
  currentPly = clamped;
  previewBestMove = false;

  if (animate && changed && currentPly > 0) {
    if (clamped === prevPly + 1) {
      queueMoveAnimation(moves[currentPly - 1]);
    } else if (clamped === prevPly - 1) {
      // Smooth slide backward too!
      const undone = moves[prevPly - 1];
      if (undone) pendingMoveAnim = [{ from: undone.to, to: undone.from }];
    }
  }

  if (changed && !silent && currentPly > 0) {
    const m = moves[currentPly - 1];
    if (m.san.includes("+") || m.san.includes("#")) playSound("check");
    else if (m.captured) playSound("capture");
    else playSound("move");
  }

  renderBoard();
  renderCoach();
  renderGraph();
  highlightActiveMoveButton();
  updateTransportButtons();
}

function updateTransportButtons() {
  if (mateState) {
    document.getElementById("btn-first").disabled = false;
    document.getElementById("btn-prev").disabled = mateState.idx < 0;
    document.getElementById("btn-next").disabled = isMateSequenceFinished() || mateState.loadingNext;
    document.getElementById("btn-last").disabled = isMateSequenceFinished();
    return;
  }
  if (exploreActive) {
    document.getElementById("btn-first").disabled = false;
    document.getElementById("btn-prev").disabled = false;
    document.getElementById("btn-next").disabled = exploreIdx >= exploreStack.length - 1;
    document.getElementById("btn-last").disabled = exploreIdx >= exploreStack.length - 1;
    return;
  }
  document.getElementById("btn-first").disabled = currentPly <= 0;
  document.getElementById("btn-prev").disabled = currentPly <= 0;
  document.getElementById("btn-next").disabled = currentPly >= moves.length;
  document.getElementById("btn-last").disabled = currentPly >= moves.length;
}

function stopAutoplay() {
  if (autoplayTimer) {
    clearInterval(autoplayTimer);
    autoplayTimer = null;
  }
  elBtnAutoplay.textContent = "⏯ Play";
}

function toggleAutoplay() {
  if (autoplayTimer) {
    stopAutoplay();
    return;
  }
  if (currentPly >= moves.length) goToPly(0, true);
  elBtnAutoplay.textContent = "⏸ Pause";
  autoplayTimer = setInterval(() => {
    if (currentPly >= moves.length) {
      stopAutoplay();
      return;
    }
    goToPly(currentPly + 1);
  }, 900);
}

// ---------- Event Listeners ----------
elBoardGrid.addEventListener("pointerdown", handleBoardPointerDown);
window.addEventListener("pointermove", handleWindowPointerMove);
window.addEventListener("pointerup", handleWindowPointerUp);
window.addEventListener("pointercancel", handleWindowPointerUp);
elBtnExploreUndo.addEventListener("click", stepExploreUndo);
elBtnExploreExit.addEventListener("click", exitExploreMode);
elBtnShowMate.addEventListener("click", enterMateMode);
if (elBtnEvalShowMate) {
  elBtnEvalShowMate.addEventListener("click", () => {
    if (mateState) exitMateMode(true);
    else enterMateMode();
  });
}
elBtnMatePrev.addEventListener("click", stepMatePrev);
elBtnMateNext.addEventListener("click", stepMateNext);
elBtnMateAuto.addEventListener("click", toggleMateAuto);
elBtnMateExit.addEventListener("click", () => exitMateMode(true));

document.getElementById("btn-first").addEventListener("click", () => {
  stopAutoplay();
  if (mateState) exitMateMode(true);
  else if (exploreActive) exitExploreMode();
  else goToPly(0);
});
document.getElementById("btn-prev").addEventListener("click", () => {
  stopAutoplay();
  if (mateState) stepMatePrev();
  else if (exploreActive) stepExploreUndo();
  else goToPly(currentPly - 1);
});
document.getElementById("btn-next").addEventListener("click", () => {
  stopAutoplay();
  if (mateState) {
    stepMateNext();
  } else if (exploreActive) {
    if (exploreIdx < exploreStack.length - 1) {
      exploreIdx++;
      clearSelection();
      queueMoveAnimation(exploreStack[exploreIdx]);
      renderBoard();
      renderCoach();
      updateTransportButtons();
    }
  } else {
    goToPly(currentPly + 1);
  }
});
document.getElementById("btn-last").addEventListener("click", () => {
  stopAutoplay();
  if (mateState) {
    stopMateAuto();
    mateState.idx = mateState.steps.length - 1;
    clearSelection();
    renderBoard();
    renderCoach();
    updateTransportButtons();
  } else if (exploreActive) {
    exploreIdx = exploreStack.length - 1;
    clearSelection();
    renderBoard();
    renderCoach();
    updateTransportButtons();
  } else {
    goToPly(moves.length);
  }
});
elBtnAutoplay.addEventListener("click", toggleAutoplay);

document.getElementById("btn-flip").addEventListener("click", () => {
  flipped = !flipped;
  renderPlayerBars();
  renderBoard();
});

elBtnPreviewBest.addEventListener("click", () => {
  previewBestMove = !previewBestMove;
  if (previewBestMove && currentPly > 0) {
    const m = moves[currentPly - 1];
    if (m?.bestUci && m.bestUci.length >= 4) {
      queueMoveAnimation({ from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4), color: m.color, san: m.bestSan || "" });
    }
  }
  renderBoard();
  renderCoach();
});

elBtnSound.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  elBtnSound.classList.toggle("active", soundEnabled);
  elBtnSound.textContent = soundEnabled ? "🔊 Sound" : "🔇 Muted";
});

elBtnReanalyze.addEventListener("click", () => {
  if (!activePgn) return;
  const depth = Number(elDepthSelect.value) || 12;
  setSavedSetting("reviewDepth", depth);
  runFullAnalysis(depth);
});

elDepthSelect.addEventListener("change", () => {
  const depth = Number(elDepthSelect.value) || 12;
  setSavedSetting("reviewDepth", depth);
});

document.getElementById("btn-paste-new").addEventListener("click", () => {
  stopAutoplay();
  exitMateMode(false);
  if (engineWorker) engineWorker.stop();
  if (exploreEngine) { exploreEngine.stop(); exploreEngine = null; }
  exploreActive = false;
  exploreStack = [];
  exploreIdx = -1;
  clearSelection();
  elWorkspace.hidden = true;
  elEmpty.hidden = false;
  elOpeningPill.hidden = true;
});

document.getElementById("btn-load-pgn").addEventListener("click", () => {
  const raw = document.getElementById("pgn-input").value.trim();
  if (!raw) return;
  try {
    loadPgnGame(raw);
    runFullAnalysis(Number(elDepthSelect.value) || 12);
  } catch (err) {
    showLoadError(`Could not load PGN: ${err.message}`);
  }
});

function showLoadError(msg) {
  const errEl = document.getElementById("load-error");
  if (errEl) {
    errEl.textContent = msg;
    errEl.hidden = false;
  } else {
    alert(msg);
  }
}

function clearLoadError() {
  const errEl = document.getElementById("load-error");
  if (errEl) {
    errEl.textContent = "";
    errEl.hidden = true;
  }
}

// ---------- Mobile Web Helpers (Chess.com Username Lookup + .pgn File + Share Target) ----------
function formatTimeClass(tc) {
  if (!tc) return "";
  return tc.charAt(0).toUpperCase() + tc.slice(1);
}

function formatGameDate(unixSec) {
  if (!unixSec) return "";
  const d = new Date(Number(unixSec) * 1000);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function getOutcomeForUser(game, usernameLower) {
  const wName = (game?.white?.username || "").toLowerCase();
  const isWhite = wName === usernameLower;
  const result = isWhite ? game?.white?.result : game?.black?.result;
  if (result === "win") return { code: "W", cls: "win" };
  if (["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"].includes(result)) {
    return { code: "D", cls: "draw" };
  }
  return { code: "L", cls: "loss" };
}

async function fetchRecentChessComGames(usernameRaw) {
  const username = String(usernameRaw || "").trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,30}$/.test(username)) {
    throw new Error("Please enter a valid Chess.com username.");
  }

  const now = new Date();
  const months = [];
  for (let i = 0; i < 2; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(`${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }

  let games = [];
  for (const ym of months) {
    const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${ym}`);
    if (!res.ok) {
      if (ym === months[0] && res.status === 404) throw new Error(`User "${username}" not found on Chess.com.`);
      continue;
    }
    const data = await res.json();
    if (Array.isArray(data?.games)) {
      games = data.games.concat(games);
    }
    if (games.length >= 15) break;
  }

  const withPgn = games.filter((g) => g && g.pgn && g.pgn.trim().length > 10);
  if (withPgn.length === 0) {
    throw new Error(`No recent public games found for "${username}".`);
  }

  return withPgn.sort((a, b) => (b.end_time || 0) - (a.end_time || 0)).slice(0, 15);
}

function initWebExtras() {
  const btnFetch = document.getElementById("btn-fetch-games");
  const userInput = document.getElementById("chesscom-username");
  const gamesList = document.getElementById("recent-games-list");
  const fileInput = document.getElementById("pgn-file-input");

  if (userInput) {
    getSavedSetting("chesscomUser", "").then((saved) => {
      if (saved) userInput.value = saved;
    });
  }

  const runFetch = async () => {
    if (!userInput || !gamesList || !btnFetch) return;
    clearLoadError();
    const u = userInput.value.trim();
    if (!u) {
      showLoadError("Enter your Chess.com username first.");
      return;
    }

    btnFetch.disabled = true;
    btnFetch.textContent = "Loading...";
    gamesList.innerHTML = "";
    gamesList.hidden = true;

    try {
      const games = await fetchRecentChessComGames(u);
      setSavedSetting("chesscomUser", u);
      const uLower = u.toLowerCase();

      for (const g of games) {
        const isWhite = (g.white?.username || "").toLowerCase() === uLower;
        const opp = isWhite ? g.black : g.white;
        const outcome = getOutcomeForUser(g, uLower);

        const row = document.createElement("button");
        row.type = "button";
        row.className = "recent-game-item";
        row.innerHTML = `
          <span class="rg-badge ${outcome.cls}">${outcome.code}</span>
          <span class="rg-main">
            <span class="rg-opp">vs ${opp?.username || "Opponent"}${opp?.rating ? ` (${opp.rating})` : ""}</span>
            <span class="rg-meta">${formatTimeClass(g.time_class)} · ${isWhite ? "White" : "Black"} · ${formatGameDate(g.end_time)}</span>
          </span>
          <span class="rg-go">Review →</span>
        `;
        row.addEventListener("click", () => {
          try {
            loadPgnGame(g.pgn);
            runFullAnalysis(Number(elDepthSelect.value) || 12);
          } catch (err) {
            showLoadError(`Could not parse game PGN: ${err.message}`);
          }
        });
        gamesList.appendChild(row);
      }

      gamesList.hidden = false;
    } catch (err) {
      showLoadError(err?.message || "Could not load games from Chess.com.");
    } finally {
      btnFetch.disabled = false;
      btnFetch.textContent = "Load Games";
    }
  };

  if (btnFetch) btnFetch.addEventListener("click", runFetch);
  if (userInput) {
    userInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runFetch();
      }
    });
  }

  if (fileInput) {
    fileInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      clearLoadError();
      try {
        const text = await file.text();
        document.getElementById("pgn-input").value = text;
        loadPgnGame(text);
        runFullAnalysis(Number(elDepthSelect.value) || 12);
      } catch (err) {
        showLoadError(`Could not read .pgn file: ${err.message}`);
      } finally {
        fileInput.value = "";
      }
    });
  }

  // Register lightweight PWA service worker on HTTPS web hosts
  if (!IS_EXTENSION && "serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

document.getElementById("graph-wrap").addEventListener("click", (e) => {
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const ply = Math.round(ratio * moves.length);
  stopAutoplay();
  goToPly(ply);
});

window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT" || elWorkspace.hidden) return;
  if (e.key === "Escape" && mateState) { e.preventDefault(); exitMateMode(true); }
  else if (e.key === "Escape" && exploreActive) { e.preventDefault(); exitExploreMode(); }
  else if (e.key === "ArrowLeft") {
    e.preventDefault();
    stopAutoplay();
    if (mateState) stepMatePrev();
    else if (exploreActive) stepExploreUndo();
    else goToPly(currentPly - 1);
  }
  else if (e.key === "ArrowRight") {
    e.preventDefault();
    stopAutoplay();
    if (mateState) {
      stepMateNext();
    } else if (exploreActive) {
      if (exploreIdx < exploreStack.length - 1) {
        exploreIdx++;
        clearSelection();
        queueMoveAnimation(exploreStack[exploreIdx]);
        renderBoard();
        renderCoach();
        updateTransportButtons();
      }
    } else {
      goToPly(currentPly + 1);
    }
  }
  else if (e.key === "ArrowUp" || e.key === "Home") { e.preventDefault(); stopAutoplay(); goToPly(0); }
  else if (e.key === "ArrowDown" || e.key === "End") { e.preventDefault(); stopAutoplay(); goToPly(moves.length); }
  else if (e.key === "f" || e.key === "F") { flipped = !flipped; renderPlayerBars(); renderBoard(); }
  else if (e.key === " ") {
    e.preventDefault();
    if (mateState) toggleMateAuto();
    else toggleAutoplay();
  }
});

// ---------- Startup ----------
async function boot() {
  const savedDepth = Number(await getSavedSetting("reviewDepth", 12)) || 12;
  elDepthSelect.value = String([10, 12, 15].includes(savedDepth) ? savedDepth : 12);

  initWebExtras();

  const params = new URLSearchParams(location.search);
  const reviewId = params.get("id");

  if (reviewId) {
    const entry = await getStoredReviewGame(reviewId);
    if (entry?.pgn) {
      try {
        loadPgnGame(entry.pgn);
        runFullAnalysis(Number(elDepthSelect.value) || 12);
        return;
      } catch (err) {
        console.error("Failed to load stored PGN:", err);
      }
    }
  }

  // Support Android Share Target / URL query (?pgn=... or ?text=...) on web
  const sharedPgn = params.get("pgn") || params.get("text") || "";
  if (sharedPgn && (sharedPgn.includes("1.") || sharedPgn.includes("[Event"))) {
    try {
      loadPgnGame(sharedPgn);
      runFullAnalysis(Number(elDepthSelect.value) || 12);
      return;
    } catch {
      const ta = document.getElementById("pgn-input");
      if (ta) ta.value = sharedPgn;
    }
  }

  elWorkspace.hidden = true;
  elEmpty.hidden = false;
}

boot();
