/*
  service_worker.js for Page Mail Extension (MV3)
  © John Navas 2025, All Rights Reserved
  Handles background actions, including opening compose windows with user options.
*/

console.log("Page Mail Service Worker starting up...");

const ext = typeof browser !== "undefined" ? browser : chrome;

const DIMMER_HOLD_MS = 1500;
const DIMMER_FADE_MS = 500;

/**
 * Core function to open the selected email service's compose window.
 * Uses script injection for mailto: to ensure compatibility with Windows 11
 * and direct external intent handling on Edge for Android.
 */
async function openComposeWindow() {
    console.log("Toolbar button clicked - initializing Page Mail...");
    try {
        const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
        if (!tab) {
            console.error("No active tab found.");
            return;
        }

        let selectedText = "";
        try {
            // Attempt to get selected text from the page
            const results = await ext.scripting.executeScript({
                target: { tabId: tab.id },
                func: () => window.getSelection().toString()
            });
            if (results && results[0] && results[0].result) {
                selectedText = results[0].result;
            }
        } catch (e) {
            // If the script fails (e.g., on restricted pages), show the error page
            console.warn("Scripting blocked on this page. Opening error page.", e);
            await ext.tabs.create({ url: ext.runtime.getURL("error.html") });
            return;
        }

        // Retrieve user preferences from storage
        const data = await ext.storage.sync.get(['subjectPrefix', 'emailService', 'selectedTextPos', 'blankLine']);

        const prefix = data.subjectPrefix || "";
        const service = data.emailService || "mailto";
        const selectedTextPos = data.selectedTextPos || "above";

        // Defaults to ON (true) unless the user explicitly saved it as OFF (false)
        const blankLine = data.blankLine !== false;

        let link = tab.url;
        let body = "";

        if (selectedText && selectedText.trim()) {
            if (selectedTextPos === "above") {
                body = selectedText + (blankLine ? "\n\n" : "\n") + link;
            } else {
                body = link + (blankLine ? "\n\n" : "\n") + selectedText;
            }
        } else {
            body = link;
        }

        const subject = `${prefix}${tab.title}`;

        // Compose URL construction
        let composeUrl;
        if (service === "outlook") {
            composeUrl = `https://outlook.live.com/mail/0/deeplink/compose?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        } else if (service === "mailto") {
            composeUrl = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        } else {
            composeUrl = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        }

        const isAndroid = /\bAndroid\b/i.test(navigator.userAgent);

        // Execution logic
        if (service === "gmail" || service === "outlook") {
            // Webmail requires a popup window
            await ext.windows.create({
                url: composeUrl,
                type: "popup",
                width: 800,
                height: 600
            });
        } else {
            // Inject the mailto trigger directly into the active tab
            console.log("Injecting mailto trigger into active tab...");
            await ext.scripting.executeScript({
                target: { tabId: tab.id },
                func: (url, isMobile, holdMs, fadeMs) => {
                    if (isMobile) {
                        if (window.__pageMailInvoked) {
                            alert("Reload page to retry Page Mail.");
                            return;
                        }
                        window.__pageMailInvoked = true;
                    }

                    const link = document.createElement('a');
                    link.href = url;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);

                    if (!isMobile) return;

                    const existing = document.getElementById('__page-mail-dimmer');
                    if (existing) existing.remove();

                    const dimmer = document.createElement('div');
                    dimmer.id = '__page-mail-dimmer';
                    dimmer.style.cssText = [
                        'position: fixed',
                        'inset: 0',
                        'z-index: 2147483647',
                        'background: rgba(0, 0, 0, 0.65)',
                        'pointer-events: none',
                        'opacity: 0',
                        `transition: opacity ${fadeMs}ms ease-out`
                    ].join(';');

                    let cleaned = false;
                    const cleanup = () => {
                        if (cleaned) return;
                        cleaned = true;
                        document.removeEventListener('visibilitychange', onAppSwitch);
                        window.removeEventListener('pointerdown', cleanup, true);
                        window.removeEventListener('touchstart', cleanup, true);
                        window.removeEventListener('scroll', cleanup, true);
                        clearTimeout(autoHide);
                        dimmer.style.opacity = '0';
                        setTimeout(() => dimmer.remove(), fadeMs);
                    };

                    const onAppSwitch = () => {
                        if (document.hidden) cleanup();
                    };

                    document.addEventListener('visibilitychange', onAppSwitch);
                    window.addEventListener('pointerdown', cleanup, true);
                    window.addEventListener('touchstart', cleanup, true);
                    window.addEventListener('scroll', cleanup, true);
                    const autoHide = setTimeout(cleanup, holdMs);

                    document.documentElement.appendChild(dimmer);
                    requestAnimationFrame(() => {
                        dimmer.style.opacity = '1';
                    });
                },
                args: [composeUrl, isAndroid, DIMMER_HOLD_MS, DIMMER_FADE_MS]
            });
        }
    } catch (error) {
        console.error("Page Mail Error:", error);
        await ext.tabs.create({ url: ext.runtime.getURL("error.html") });
    }
}

// Event Listeners (Must be at the top level)
ext.action.onClicked.addListener(openComposeWindow);

ext.commands.onCommand.addListener((command) => {
    if (command === "open-page-mail-popup") {
        openComposeWindow();
    }
});

ext.runtime.onInstalled.addListener((details) => {
    if (details.reason === "install" || details.reason === "update") {
        ext.tabs.create({ url: ext.runtime.getURL("onboarding.html") });
    }
});