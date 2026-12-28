// Move classification, win-percentage accuracy, and crisp SVG badges (Chess.com-style)

export const CLASS_META = {
  brilliant: {
    key: "brilliant",
    label: "Brilliant",
    color: "#1baca6",
    glyph: "!!",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><text x="12" y="17.5" text-anchor="middle" font-size="16" font-weight="900" font-family="system-ui,sans-serif">!!</text></svg>`
  },
  great: {
    key: "great",
    label: "Great",
    color: "#5c8bb0",
    glyph: "!",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><text x="12" y="18" text-anchor="middle" font-size="18" font-weight="900" font-family="system-ui,sans-serif">!</text></svg>`
  },
  best: {
    key: "best",
    label: "Best",
    color: "#96bc4b",
    glyph: "★",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.8l2.8 5.7 6.3.9-4.5 4.4 1.1 6.2L12 17l-5.7 3 1.1-6.2-4.5-4.4 6.3-.9z"/></svg>`
  },
  excellent: {
    key: "excellent",
    label: "Excellent",
    color: "#96bc4b",
    glyph: "✓",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.8 4.8L19 7"/></svg>`
  },
  good: {
    key: "good",
    label: "Good",
    color: "#96af8b",
    glyph: "✓",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.5l4 4L18 8"/></svg>`
  },
  book: {
    key: "book",
    label: "Book",
    color: "#a88865",
    glyph: "📖",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 5.5C4 4.7 4.7 4 5.5 4H11c1.1 0 2 .9 2 2v13.5c-.6-.4-1.3-.5-2-.5H5.5c-.8 0-1.5-.7-1.5-1.5v-12Zm16 0c0-.8-.7-1.5-1.5-1.5H13c-1.1 0-2 .9-2 2v13.5c.6-.4 1.3-.5 2-.5h5.5c.8 0 1.5-.7 1.5-1.5v-12Z"/></svg>`
  },
  inaccuracy: {
    key: "inaccuracy",
    label: "Inaccuracy",
    color: "#f7c631",
    glyph: "?!",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><text x="12" y="17.5" text-anchor="middle" font-size="14.5" font-weight="900" font-family="system-ui,sans-serif">?!</text></svg>`
  },
  mistake: {
    key: "mistake",
    label: "Mistake",
    color: "#e58f2a",
    glyph: "?",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><text x="12" y="18" text-anchor="middle" font-size="18" font-weight="900" font-family="system-ui,sans-serif">?</text></svg>`
  },
  miss: {
    key: "miss",
    label: "Miss",
    color: "#ee6b5e",
    glyph: "×",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>`
  },
  blunder: {
    key: "blunder",
    label: "Blunder",
    color: "#ca3431",
    glyph: "??",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><text x="12" y="17.5" text-anchor="middle" font-size="15.5" font-weight="900" font-family="system-ui,sans-serif">??</text></svg>`
  }
};

export const CLASS_ORDER = [
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "book",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder"
];

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/**
 * Convert an evaluation from White's POV ({ type: 'cp'|'mate', value: number })
 * into White's expected winning percentage in [0, 100].
 */
export function evalToWhiteWinPct(ev) {
  if (!ev) return 50;
  if (ev.type === "mate") {
    if (ev.value > 0) return 100;
    if (ev.value < 0) return 0;
    return 50;
  }
  const cp = Math.max(-1500, Math.min(1500, ev.value));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/**
 * Format an evaluation from White's POV for display (e.g., "+1.4", "-0.3", "M3").
 */
export function formatEvalWhite(ev) {
  if (!ev) return "0.0";
  if (ev.type === "mate") {
    return ev.value > 0 ? `M${ev.value}` : `-M${Math.abs(ev.value)}`;
  }
  const pawns = ev.value / 100;
  if (Math.abs(pawns) < 0.05) return "0.0";
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`;
}

/**
 * Compute per-move accuracy (0..100) using a realistic blend of
 * win-percentage drop AND raw centipawn loss (so hanging a queen while
 * already down -5 still lowers accuracy instead of scoring ~98%!).
 */
export function moveAccuracyFromDrop(winDrop, cpDrop = null) {
  const drop = Math.max(0, winDrop);
  const winAcc = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  const clampedWinAcc = Math.max(0, Math.min(100, winAcc));

  if (typeof cpDrop !== "number" || Number.isNaN(cpDrop)) {
    return clampedWinAcc;
  }

  // Raw centipawn loss decay — catches blunders even when win% sigmoid saturates
  const cpl = Math.max(0, Math.min(900, cpDrop));
  const cpAcc = 100 * Math.exp(-0.0038 * cpl);
  return Math.max(0, Math.min(100, clampedWinAcc * 0.52 + cpAcc * 0.48));
}

function evalToCappedCp(ev) {
  if (!ev) return 0;
  if (ev.type === "mate") {
    return ev.value > 0 ? 1200 : ev.value < 0 ? -1200 : 0;
  }
  return Math.max(-1200, Math.min(1200, ev.value));
}

/**
 * Calculate total material on the board for a given color ("w" or "b").
 */
export function countMaterial(chess, color) {
  let total = 0;
  const board = chess.board();
  for (const row of board) {
    for (const sq of row) {
      if (sq && sq.color === color) {
        total += PIECE_VALUES[sq.type] || 0;
      }
    }
  }
  return total;
}

/**
 * Detect whether a played move looks like a genuine piece sacrifice
 * (e.g., lands a non-pawn piece on a square attacked by an opponent piece of lower value,
 * or leaves a non-pawn piece hanging without capturing equal/more value).
 */
export function isRealSacrifice(chessBefore, chessAfter, move) {
  if (!move || move.piece === "p" || move.piece === "k") return false;
  const color = move.color;
  const opp = color === "w" ? "b" : "w";

  const movedVal = PIECE_VALUES[move.piece] || 0;
  const capturedVal = move.captured ? PIECE_VALUES[move.captured] || 0 : 0;

  // Immediate net capture gain — not a sacrifice
  if (capturedVal >= movedVal) return false;

  // Check if opponent can immediately capture our moved piece with something cheaper or undefended
  const oppMoves = chessAfter.moves({ verbose: true });
  const capturesOnTarget = oppMoves.filter((m) => m.to === move.to);
  if (capturesOnTarget.length > 0) {
    const cheapestAttacker = Math.min(...capturesOnTarget.map((m) => PIECE_VALUES[m.piece] || 10));
    if (cheapestAttacker < movedVal) {
      return true;
    }
    // Or moved piece is completely undefended after capture? Check if we have a recapture
    const matDiff = (countMaterial(chessAfter, color) - countMaterial(chessAfter, opp)) -
                    (countMaterial(chessBefore, color) - countMaterial(chessBefore, opp));
    if (matDiff <= -1) return true;
  }

  return false;
}

/**
 * Classify a single played move given before/after engine evaluations (both in White's POV).
 */
export function classifyMove({
  move,
  beforeEval,
  afterEval,
  bestUci,
  secondBestEval,
  isBookMove,
  prevClass,
  chessBefore,
  chessAfter
}) {
  const isWhite = move.color === "w";
  const playedUci = move.from + move.to + (move.promotion || "");
  const isEngineBest = bestUci && playedUci === bestUci;

  // Win % from mover's POV
  const beforeWhiteWin = evalToWhiteWinPct(beforeEval);
  const afterWhiteWin = evalToWhiteWinPct(afterEval);
  const winBefore = isWhite ? beforeWhiteWin : 100 - beforeWhiteWin;
  const winAfter = isWhite ? afterWhiteWin : 100 - afterWhiteWin;
  const winDrop = Math.max(0, winBefore - winAfter);

  // Raw centipawn loss from mover's POV (catches blunders in already-skewed games!)
  const cpBeforeWhite = evalToCappedCp(beforeEval);
  const cpAfterWhite = evalToCappedCp(afterEval);
  const cpBefore = isWhite ? cpBeforeWhite : -cpBeforeWhite;
  const cpAfter = isWhite ? cpAfterWhite : -cpAfterWhite;
  const cpDrop = Math.max(0, cpBefore - cpAfter);

  const accuracy = moveAccuracyFromDrop(winDrop, cpDrop);

  // Forced mate check for mover
  const hadForcedMate = beforeEval?.type === "mate" && (isWhite ? beforeEval.value > 0 : beforeEval.value < 0);
  const gaveForcedMate = afterEval?.type === "mate" && (isWhite ? afterEval.value < 0 : afterEval.value > 0);
  const deliveredMate = move.san.includes("#");

  let classification = "good";

  if (isBookMove) {
    classification = "book";
  } else if (deliveredMate) {
    classification = "best";
  } else {
    // Second-best drop (for detecting "Great" only-move!)
    let secondBestDrop = 0;
    if (secondBestEval) {
      const sbWhiteWin = evalToWhiteWinPct(secondBestEval);
      const sbMoverWin = isWhite ? sbWhiteWin : 100 - sbWhiteWin;
      secondBestDrop = Math.max(0, winBefore - sbMoverWin);
    }

    // Check Brilliant: genuine sacrifice + top/near-top move + not already lost or trivially winning
    if (
      winDrop <= 2.5 &&
      winAfter >= 45 &&
      winBefore <= 92 &&
      isRealSacrifice(chessBefore, chessAfter, move)
    ) {
      classification = "brilliant";
    } else if (
      (isEngineBest || winDrop <= 1.2) &&
      secondBestDrop >= 8.0 &&
      winAfter >= 42 &&
      winBefore <= 90
    ) {
      classification = "great";
    } else if (isEngineBest || winDrop <= 0.6) {
      classification = "best";
    } else if (winDrop <= 3.0) {
      classification = "excellent";
    } else if (winDrop <= 6.5) {
      classification = "good";
    } else if (winDrop <= 11.5) {
      classification = "inaccuracy";
    } else if (
      !gaveForcedMate && (
        ((prevClass === "blunder" || prevClass === "mistake") && winDrop >= 13 && winBefore >= 60) ||
        (hadForcedMate && afterEval?.type !== "mate" && winDrop >= 10)
      )
    ) {
      classification = "miss";
    } else if (winDrop <= 20.0 && !gaveForcedMate) {
      classification = "mistake";
    } else {
      classification = "blunder";
    }
  }

  return {
    classification,
    accuracy,
    winBefore,
    winAfter,
    winDrop,
    isEngineBest,
    playedUci
  };
}

/**
 * Generate a short, friendly Chess.com-style coach comment for a classified move.
 */
export function buildCoachComment({ san, moveNumber, color, classification, bestSan, openingName, isEngineBest }) {
  const prefix = color === "w" ? `${moveNumber}. ${san}` : `${moveNumber}... ${san}`;
  const label = CLASS_META[classification]?.label || "Move";

  switch (classification) {
    case "brilliant":
      return {
        title: `${prefix} is Brilliant!`,
        sub: "A bold sacrifice that keeps or improves your position!"
      };
    case "great":
      return {
        title: `${prefix} is a Great move!`,
        sub: "You found the one strong move that held or seized the advantage."
      };
    case "book":
      return {
        title: `${prefix} is a Book move`,
        sub: openingName ? `Known theory in the ${openingName}.` : "Standard opening theory."
      };
    case "best":
      return {
        title: `${prefix} is the Best move`,
        sub: san.includes("#") ? "Checkmate! Game over." : "Matches Stockfish's top choice."
      };
    case "excellent":
      return {
        title: `${prefix} is Excellent`,
        sub: bestSan && !isEngineBest ? `Almost identical to ${bestSan}.` : "A very strong move."
      };
    case "good":
      return {
        title: `${prefix} is Good`,
        sub: bestSan && !isEngineBest ? `Solid, though ${bestSan} was slightly sharper.` : "Keeps the game balanced."
      };
    case "inaccuracy":
      return {
        title: `${prefix} is an Inaccuracy`,
        sub: bestSan ? `Slightly loosens your position. ${bestSan} was better.` : "Slightly gives away momentum."
      };
    case "mistake":
      return {
        title: `${prefix} is a Mistake`,
        sub: bestSan ? `This drops evaluation. Try ${bestSan} instead.` : "Gives your opponent a clear opening."
      };
    case "miss":
      return {
        title: `${prefix} is a Miss`,
        sub: bestSan ? `Your opponent slipped, and ${bestSan} would have punished it!` : "Missed a big tactical chance."
      };
    case "blunder":
      return {
        title: `${prefix} is a Blunder`,
        sub: bestSan ? `A major slip! Better was ${bestSan}.` : "Significantly worsens your position."
      };
    default:
      return {
        title: `${prefix} (${label})`,
        sub: ""
      };
  }
}

/**
 * Aggregate per-side accuracy from an array of move records.
 */
export function computeSideAccuracy(moveRecords, color) {
  const nonBook = moveRecords.filter((m) => m.color === color && m.classification !== "book" && typeof m.accuracy === "number");
  const pool = nonBook.length > 0 ? nonBook : moveRecords.filter((m) => m.color === color && typeof m.accuracy === "number");
  if (pool.length === 0) return null;
  const sum = pool.reduce((acc, m) => acc + m.accuracy, 0);
  return Math.max(0, Math.min(100, sum / pool.length));
}

/**
 * Estimate a realistic single-game performance rating ("Game Rating") for a player.
 * Uses a stricter accuracy->Elo curve and anchors to the real table average rating
 * when ratings are known, so a 250-Elo game doesn't falsely show ~1500 Elo!
 * Rounded to the nearest 50.
 */
export function estimateGameElo(accuracy, ownEloRaw, oppEloRaw) {
  if (typeof accuracy !== "number" || Number.isNaN(accuracy)) return null;
  const accClamped = Math.max(0, Math.min(100, accuracy));
  // Strict curve: 45%->~210, 55%->~430, 65%->~760, 75%->~1170, 85%->~1660, 95%->~2220
  const rawAccElo = 100 + 2450 * Math.pow(Math.max(0, (accClamped - 30) / 70), 1.9);

  const own = Number(ownEloRaw);
  const opp = Number(oppEloRaw);
  const hasOwn = Number.isFinite(own) && own > 100;
  const hasOpp = Number.isFinite(opp) && opp > 100;

  let est = rawAccElo;
  if (hasOwn && hasOpp) {
    const tableAvg = (own + opp) / 2;
    const delta = Math.max(-450, Math.min(450, (rawAccElo - tableAvg) * 0.45));
    est = tableAvg + delta;
  } else if (hasOpp) {
    const delta = Math.max(-450, Math.min(450, (rawAccElo - opp) * 0.45));
    est = opp + delta;
  } else if (hasOwn) {
    const delta = Math.max(-450, Math.min(450, (rawAccElo - own) * 0.45));
    est = own + delta;
  }

  // Strict calibration: halve the final estimate as requested
  est = est / 2;

  const rounded = Math.round(est / 50) * 50;
  return Math.max(100, Math.min(3200, rounded));
}
