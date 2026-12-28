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

const saveIndicator = document.getElementById("save-indicator");
let saveTimer = null;

function flashSaved(text = "Saved!") {
  saveIndicator.textContent = text;
  saveIndicator.style.color = "#10b981";
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveIndicator.textContent = "Settings saved automatically";
    saveIndicator.style.color = "";
  }, 1400);
}

async function savePartial(partial) {
  await chrome.storage.sync.set(partial);
  flashSaved();
}

async function detectCurrentGameTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url || !tab.url.includes("chess.com")) return null;

    const res = await chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_GAME_INFO" });
    if (res?.gameInfo?.gameId && res.isFinished) {
      return { tabId: tab.id, gameInfo: res.gameInfo };
    }
  } catch {
    // Content script not ready or non-Chess.com page
  }
  return null;
}

async function init() {
  const settings = { ...DEFAULT_SETTINGS, ...(await chrome.storage.sync.get(DEFAULT_SETTINGS)) };

  // Mode radio
  const modeRadio = document.querySelector(`input[name="mode"][value="${settings.mode}"]`);
  if (modeRadio) modeRadio.checked = true;
  document.querySelectorAll('input[name="mode"]').forEach((radio) => {
    radio.addEventListener("change", () => savePartial({ mode: radio.value }));
  });

  // Toggles
  const checkboxIds = ["lichessRequestAnalysis", "showArchiveButtons", "showFloatingFallback", "openInBackground"];
  for (const id of checkboxIds) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.checked = Boolean(settings[id]);
    el.addEventListener("change", () => savePartial({ [id]: el.checked }));
  }

  // Advanced Lichess API
  const useApiEl = document.getElementById("useLichessApi");
  const tokenEl = document.getElementById("lichessToken");
  useApiEl.checked = settings.lichessMethod === "api";
  tokenEl.value = settings.lichessToken || "";

  useApiEl.addEventListener("change", () => {
    savePartial({ lichessMethod: useApiEl.checked ? "api" : "paste" });
  });

  let tokenTimer = null;
  tokenEl.addEventListener("input", () => {
    if (tokenTimer) clearTimeout(tokenTimer);
    tokenTimer = setTimeout(() => savePartial({ lichessToken: tokenEl.value.trim() }), 300);
  });

  // Quick-action bar if currently on a Chess.com game page
  const active = await detectCurrentGameTab();
  if (active) {
    const section = document.getElementById("quick-actions");
    const statusEl = document.getElementById("quick-status");
    section.hidden = false;

    const trigger = async (target) => {
      const label = target === "freereview" ? "Local Review" : target === "chessigma" ? "Chessigma" : "Lichess";
      statusEl.textContent = `Sending game #${active.gameInfo.gameId} to ${label}...`;
      try {
        const res = await chrome.tabs.sendMessage(active.tabId, { type: "TRIGGER_CURRENT_GAME", target });
        if (res && res.ok === false) {
          statusEl.textContent = res.error || "Finish the game before reviewing.";
          return;
        }
        setTimeout(() => window.close(), 350);
      } catch {
        statusEl.textContent = "Reload the Chess.com tab and try again.";
      }
    };

    document.getElementById("btn-now-review").addEventListener("click", () => trigger("freereview"));
    document.getElementById("btn-now-lichess").addEventListener("click", () => trigger("lichess"));
    document.getElementById("btn-now-chessigma").addEventListener("click", () => trigger("chessigma"));
  }
}

init();
