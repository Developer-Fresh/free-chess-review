# Chrome Web Store Publishing Kit — Free Chess Review

Everything you need to copy-paste into the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/developer/dashboard).

---

## Before You Upload (Checklist)
- [ ] Pay the **one-time \$5** Chrome Web Store developer registration fee.
- [ ] Push this project to a **public GitHub repository** (required for GPLv3 compliance because Stockfish.js 19 is GPLv3).
- [ ] Enable **GitHub Pages** (or link directly to `PRIVACY.md` on GitHub) so you have a public Privacy Policy URL.
- [ ] Upload **`dist/free-chess-review-v1.1.0.zip`** (already packaged cleanly with only runtime + license files).
- [ ] Upload **`store-assets/promo-440x280.png`** (Small Promo Tile, 440×280).
- [ ] Take **1–3 screenshots** at **`1280×800`** (or `640×400`):
  1. Your Chess.com game page showing the compact **Review** button below Game Review.
  2. The **Free Chess Review** page showing the board, top eval bar, badges (`!!`, `★`, `??`), Accuracy %, and Coach Card.
  3. Dragging a piece in **What-If** mode with the settled green best-reply arrow.

---

## Store Listing Text

**Extension Name:**
```text
Free Chess Review — Unofficial for Chess.com
```

**Short Summary (max 132 characters):**
```text
Free local Stockfish 19 Game Review for Chess.com—top eval bar, move badges, accuracy & What-If lines. Optional Lichess/Chessigma.
```

**Category:** `Productivity` or `Games` (recommend **Productivity** or **Sports/Games**).

**Detailed Description:**
```text
Free Chess Review is an unofficial companion extension that adds a fast, minimalist, 100% local game review button directly inside Chess.com—powered by Stockfish 19 Lite (WebAssembly) running right in your browser. No server, no sign-up, and no daily review limits.

FEATURES
• Built-in Local Game Review (Default):
  - Clean, single-screen layout designed to fit your laptop or desktop without clutter or scrolling.
  - ChessBase-style horizontal evaluation bar right above the board.
  - Crisp move badges on the board, in the move list, and in the summary table: Brilliant (!!), Great (!), Best (★), Excellent, Good, Book (3,865+ real openings), Inaccuracy (?!), Mistake (?), Miss (×), and Blunder (??).
  - Plain-English Coach Card showing why a move worked or missed, plus a better-move arrow and "Show Best" preview.
  - White & Black accuracy percentages and a clickable evaluation graph.
  - Interactive What-If Mode: drag or click any piece for either side to explore alternative lines with settled Stockfish best-reply arrows.
  - Depth presets (Fast 10, Balanced 12, Deep 15), subtle move sounds, keyboard navigation (← → Home End Space F).

• Optional External Analyzers (switch anytime in the popup):
  - Lichess: Auto-fills lichess.org/paste with zero setup. (Important: you must be logged into a Lichess account in your browser for Lichess to import and run server-side computer analysis; local Review needs NO login.)
  - Chessigma: Uses Chessigma's free public API (no login needed; subject to Chessigma's shared global rate limit of ~30 requests/minute).

REQUIREMENTS & IMPORTANT NOTES
• Free Chess Review (default Review button) runs 100% locally—no login, no API key, no daily limits.
• Optional Lichess integration requires signing into your Lichess account for computer analysis requests.
• Optional Chess.com game import works best for finished games; bot/computer games and brand-new games fall back to extracting the PGN directly from the open Chess.com tab.
• Works on desktop Chrome (and Chromium browsers like Edge/Brave).
• Fair Play friendly: Review buttons only appear after a game has finished (never during active games).

PRIVACY & OPEN SOURCE
• Zero tracking, zero analytics, zero ads, and no Free Chess Review backend servers.
• Game analysis runs completely locally on your device.
• Free Chess Review bundles Stockfish.js 19 (GPLv3), chess.js v1.4.0 (BSD-2-Clause), and Lichess CC0 chess-openings.

Disclaimer: Free Chess Review is an independent, unofficial project and is not affiliated with, endorsed by, or sponsored by Chess.com, Lichess, or Chessigma.
```

---

## Privacy Practices Tab (Copy-Paste Answers)

**Single Purpose Description:**
```text
Adds a button on Chess.com game and archive pages to open the selected game in a local Stockfish 19 review interface (or optionally Lichess/Chessigma) without manually copying PGNs.
```

**Permission Justifications:**
- **`storage`**:
  ```text
  Stores user preferences (button mode, analysis depth, toggles, optional Lichess token) in chrome.storage.sync and caches the latest 15 opened game PGNs locally in chrome.storage.local so the extension's review page loads and refreshes reliably.
  ```
- **`tabs`**:
  ```text
  Opens the Free Chess Review tab (or optional Lichess/Chessigma tab) when the user clicks an analysis button, and lets the popup detect whether the active tab is a Chess.com game page.
  ```
- **`clipboardWrite`**:
  ```text
  Used only as a fallback to copy a game's PGN to the clipboard if an optional external import (such as Chessigma) temporarily hits a rate limit or error.
  ```
- **Host Permissions (`https://www.chess.com/*`, `https://api.chess.com/*`, `https://lichess.org/*`, `https://www.chessigma.com/*`)**:
  ```text
  chess.com and api.chess.com are used to display inline review buttons on game/archive pages and retrieve the selected game's PGN. lichess.org and chessigma.com are used solely when the user explicitly chooses to send a game to those optional external analyzers.
  ```

**Remote Code:** Select **"No, I am not using Remote code."** *(All JS, WASM, SVGs, and opening data are bundled inside the package.)*

**Data Usage Disclosures:**
- Leave **all** data collection checkboxes **unchecked** (no personal data collected, sold, or used for ads).
- Check the 3 certification boxes confirming compliance with Chrome Web Store Developer Program Policies.
- **Privacy Policy URL:** Paste the public URL to your hosted `PRIVACY.md`.

---

## Rebuilding the Upload ZIP (Whenever You Edit Code)
Run this from the project root in PowerShell:
```powershell
New-Item -ItemType Directory -Force -Path "dist" | Out-Null
$zipPath = "dist\free-chess-review-v1.1.0.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
$items = @('manifest.json','background.js','content-chess.js','content-chess.css','content-lichess.js','popup.html','popup.css','popup.js','review.html','review.css','review.js','lib','icons','LICENSE','THIRD_PARTY_NOTICES.md')
Compress-Archive -Path $items -DestinationPath $zipPath -Force
```
