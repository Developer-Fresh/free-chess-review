// FreeReview: Auto-fill and submit imported Chess.com PGN on lichess.org/paste

(() => {
  const MAX_AGE_MS = 60 * 1000;

  function showBanner(text) {
    const existing = document.getElementById("fr-lichess-banner");
    if (existing) existing.remove();

    const banner = document.createElement("div");
    banner.id = "fr-lichess-banner";
    banner.textContent = text;
    Object.assign(banner.style, {
      position: "fixed",
      top: "16px",
      left: "50%",
      transform: "translateX(-50%)",
      padding: "10px 16px",
      borderRadius: "8px",
      background: "#10b981",
      color: "#ffffff",
      fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      fontSize: "13px",
      fontWeight: "700",
      boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
      zIndex: "2147483600"
    });
    document.body.appendChild(banner);
  }

  async function runAutoImport() {
    const data = await chrome.storage.local.get("pendingLichessImport");
    const pending = data?.pendingLichessImport;
    if (!pending || !pending.pgn) return;

    // Immediately clear so refreshes never double-submit
    await chrome.storage.local.remove("pendingLichessImport");

    if (Date.now() - Number(pending.createdAt || 0) > MAX_AGE_MS) {
      return;
    }

    const pgnField =
      document.querySelector('#form3-pgn, textarea[name="pgn"], form.form3 textarea') ||
      document.querySelector("main textarea");

    if (!pgnField) return;

    showBanner("Free Chess Review: Importing your Chess.com game...");

    pgnField.value = pending.pgn;
    pgnField.dispatchEvent(new Event("input", { bubbles: true }));
    pgnField.dispatchEvent(new Event("change", { bubbles: true }));

    // Check "Request a computer analysis" if requested and available (Lichess requires login for server analysis)
    if (pending.requestAnalysis) {
      const analyseCheckbox =
        document.querySelector('#form3-analyse, input[name="analyse"], input[id*="analyse"]') ||
        Array.from(document.querySelectorAll('form input[type="checkbox"]')).find((cb) =>
          /analysis|computer/i.test(cb.closest("label, div")?.textContent || "")
        );
      if (analyseCheckbox && !analyseCheckbox.disabled && !analyseCheckbox.checked) {
        analyseCheckbox.checked = true;
        analyseCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    const form = pgnField.closest("form");
    const submitBtn =
      form?.querySelector('button.submit, button[type="submit"], input[type="submit"]') ||
      document.querySelector('form button[type="submit"]');

    // Give Lichess UI a tick to register the textarea value before submitting
    setTimeout(() => {
      if (submitBtn) {
        submitBtn.click();
      } else if (form) {
        form.requestSubmit ? form.requestSubmit() : form.submit();
      }
    }, 150);
  }

  runAutoImport();
})();
