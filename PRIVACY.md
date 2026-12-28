# Privacy Policy — Free Chess Review

**Effective Date:** December 28, 2026

Free Chess Review is an unofficial Chrome extension for reviewing chess games played on Chess.com. Protecting your privacy is a core design principle: **we do not collect, store on external servers, sell, or share any personal data.**

## 1. Data Stored Locally on Your Device
FreeReview uses Chrome's built-in storage APIs solely to operate its features:
- **`chrome.storage.sync`**: Stores your extension preferences (which button mode to show, analysis depth, archive-row toggle, fallback pill toggle, background-tab preference, and an *optional* Lichess personal API token if you manually enter one).
- **`chrome.storage.local`**: Temporarily stores the PGN of the latest 15 games you choose to open in Free Chess Review so the review tab can load and refresh reliably, plus a short-lived payload (deleted immediately upon submit, or expiring after 60 seconds) when you click the optional **Lichess** button.

You can clear this data at any time by removing the extension or clearing extension storage in Chrome.

## 2. Network Requests (User-Initiated Only)
Free Chess Review does **not** run background tracking, analytics, ads, or telemetry. Network requests occur only when you click an analysis button:
- **Chess.com (`api.chess.com` and `www.chess.com/callback/*`)**: Used to retrieve the public game PGN/metadata of the game you clicked.
- **Free Chess Review (Local Stockfish 19)**: Runs **100% locally** inside your browser using WebAssembly. The game is **never sent to any Free Chess Review server** (Free Chess Review has no backend server).
- **Lichess (`lichess.org`)** *(optional — only if you click the Lichess button)*: Sends the game PGN directly to Lichess for import. Subject to Lichess's privacy policy.
- **Chessigma (`www.chessigma.com`)** *(optional — only if you click the Chessigma button)*: Sends the game PGN directly to Chessigma's public API to create an analysis link. Subject to Chessigma's privacy policy.

## 3. Data Sharing & Advertising
- We do **not** collect personally identifiable information, browsing history, or authentication credentials.
- We do **not** use analytics scripts, advertising SDKs, or third-party trackers.
- We do **not** sell or transfer user data to third parties.

## 4. Permissions Explained
- **`storage`**: Saves your button preferences and locally caches recent games for the review page.
- **`tabs`**: Opens the Free Chess Review tab (or Lichess / Chessigma tab) when you click a button and detects if the active tab is a Chess.com game page.
- **`clipboardWrite`**: Used only as a fallback to copy a game's PGN if an optional external import (such as Chessigma) temporarily hits a rate limit.
- **Host permissions (`chess.com`, `api.chess.com`, `lichess.org`, `chessigma.com`)**: Required to display inline buttons on Chess.com, fetch the selected game's PGN, and perform optional user-clicked imports.

## 5. Contact
For privacy questions or source code requests (GPLv3), please open an issue on the project's public GitHub repository.
