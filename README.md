# Free Chess Review — Unofficial Game Review for Chess.com

A zero-build, 100% local Chrome extension (Manifest V3) that adds a **built-in Chess.com-style game review** directly inside Chess.com—powered by **Stockfish 19 Lite (WebAssembly)** running completely in your browser—plus optional **Lichess** and **Chessigma** buttons.

> **Disclaimer:** Free Chess Review is an independent, unofficial project and is not affiliated with, endorsed by, or sponsored by Chess.com, Lichess, or Chessigma.

## Features

- **Default Button — `[Icon] Review` (Local Stockfish 19):**
  - Zero servers, zero daily limits, zero sign-up.
  - Responsive **3-column single-screen layout** (desktop fits in one screen with zero page scrolling; narrow/mobile stacks cleanly: Board → Stats Table → Coach/Graph/Moves):
    - **Left:** Compact Coach / What-If Card, large **Advantage Graph**, and scrollable Move List.
    - **Center:** Player bars, clocks, **ChessBase-style top horizontal evaluation bar**, interactive 8×8 chessboard (smooth slide animations, piece lift/scale drag, centered legal dots, snap-back on illegal drops), and transport controls.
    - **Right:** **2-Player Stats Table** comparing both players side-by-side (**Accuracy %**, **Game Rating**, and counts for Brilliant `!!`, Great `!`, Best `★`, Excellent `✓`, Good, Book **3,865+** openings, Inaccuracy `?!`, Mistake `?`, Miss `×`, and Blunder `??`).
  - **Interactive What-If Mode:** Drag or click any piece for either side to test alternative moves with settled live Stockfish best-reply arrows (no jumping arrows mid-search).
  - Keyboard shortcuts: `←` / `→` step moves, `Home`/`End` jump, `Space` autoplay, `F` flip board, `Escape` exit What-If mode.
- **Optional External Analyzers** (switch anytime in the popup between **Review**, **All 3**, **Lichess**, or **Sigma**; quick-launch shows **Local Review**, **Lichess**, **Sigma**):
  - **Lichess:** Auto-fills `lichess.org/paste` with zero setup. *(Important: sign into your Lichess account in Chrome to auto-request server-side computer analysis; the default local **Review** requires no login.)*
  - **Chessigma:** Uses Chessigma's free public API (`POST /public-api/v1/game`). *(No login needed; subject to Chessigma's shared global rate limit of ~30 req/min.)*
- **Archive Row Buttons:** 1-click review straight from your Chess.com game history table.

## How to Install Locally (Developer Mode)

1. Open `chrome://extensions/` and turn on **Developer mode** (top-right).
2. Click **Load unpacked** and select this folder.
3. Open any game on `chess.com` and click the **Review** button.

## Publishing to the Chrome Web Store

See [STORE_LISTING.md](./STORE_LISTING.md) for the complete copy-paste submission kit (store description, Single Purpose, permission justifications, checklist, and ZIP rebuild command) and [PRIVACY.md](./PRIVACY.md) for the Privacy Policy.

## License & Third-Party Notices

This project is distributed under the **GNU General Public License v3.0 (GPLv3)** — see [LICENSE](./LICENSE).

Bundled open-source components are listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md):
- **Stockfish.js 19 Lite** (GPLv3) — [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js)
- **chess.js v1.4.0** (BSD-2-Clause) — [jhlywa/chess.js](https://github.com/jhlywa/chess.js)
- **Lichess Chess Openings** (CC0 1.0 Public Domain) — [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings)
