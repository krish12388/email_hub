// content-working.js — LinkedIn Profile Extractor v5.0
// Fetches emails directly from LinkedIn's internal API on hover.

console.log('✅ LinkedIn Profile Extractor v5.0 loading...');

// ─────────────────────────────────────────────────────
// CACHE  — keyed by username so each profile is separate
// ─────────────────────────────────────────────────────
// emailCache[username] = string | null
//   string → we have an email (or confirmed none from LinkedIn)
//   null   → confirmed: LinkedIn returned no email
//   undefined → not fetched yet
const emailCache = {};

let tooltipTimeout = null;

// ─────────────────────────────────────────────────────
// LINKEDIN VOYAGER API
// LinkedIn's own internal REST endpoint — works because:
//  • The content script runs on linkedin.com (same-origin)
//  • The user is already logged in → cookies sent automatically
//  • CSRF token is available in the JSESSIONID cookie
// ─────────────────────────────────────────────────────

function getCsrfToken() {
    // LinkedIn uses the JSESSIONID cookie value (stripped of quotes) as CSRF token
    const match = document.cookie.match(/JSESSIONID="?([^";]+)"?/);
    return match ? match[1] : '';
}

async function fetchLinkedInEmail(username) {
    // Return cached result immediately (null = confirmed no email; skip re-fetch)
    if (emailCache[username] !== undefined) {
        return emailCache[username];
    }

    const csrf = getCsrfToken();
    const url  = `https://www.linkedin.com/voyager/api/identity/profiles/${username}/profileContactInfo`;

    try {
        const res = await fetch(url, {
            credentials: 'include',          // send LinkedIn session cookies
            headers: {
                'accept':                      'application/vnd.linkedin.normalized+json+2.1',
                'csrf-token':                  csrf,
                'x-restli-protocol-version':   '2.0.0',
                'x-li-lang':                   'en_US',
            },
        });

        if (!res.ok) {
            console.warn(`⚠️ LinkedIn API ${res.status} for ${username}`);
            emailCache[username] = null;
            return null;
        }

        const data = await res.json();

        // The email field is at the top level in newer API responses,
        // or nested under data.* in some versions — check both.
        const email =
            data.emailAddress        ||
            data.data?.emailAddress  ||
            extractEmailFromContactElements(data) ||
            null;

        emailCache[username] = email;
        console.log(`📧 LinkedIn API → ${username}:`, email ?? '(no public email)');
        return email;

    } catch (err) {
        console.error('LinkedIn contact API error:', err);
        emailCache[username] = null;
        return null;
    }
}

// Some API responses embed email inside "elements" arrays
function extractEmailFromContactElements(data) {
    const elements = data.elements || data.data?.elements || [];
    for (const el of elements) {
        if (el.type === 'EMAIL' || el.$type?.includes('email')) {
            return el.address || el.emailAddress || null;
        }
    }
    return null;
}

// Fetch user profile details to extract their current company name programmatically
async function fetchLinkedInCompany(username) {
    const csrf = getCsrfToken();
    const url = `https://www.linkedin.com/voyager/api/identity/profiles/${username}/profileView`;

    try {
        const res = await fetch(url, {
            credentials: 'include',
            headers: {
                'accept': 'application/vnd.linkedin.normalized+json+2.1',
                'csrf-token': csrf,
                'x-restli-protocol-version': '2.0.0',
                'x-li-lang': 'en_US',
            },
        });

        if (!res.ok) {
            console.warn(`⚠️ LinkedIn profile API status ${res.status} for ${username}`);
            return null;
        }

        const data = await res.json();
        const included = data.included || [];

        // Look for Position elements
        for (const item of included) {
            if (item.$type === 'com.linkedin.voyager.identity.profile.Position' || 
                item.$type?.includes('Position')) {
                // If this is the current position (no endDate)
                if (item.timePeriod && !item.timePeriod.endDate) {
                    return item.companyName || null;
                }
            }
        }

        // Fallback to first position found in the array
        for (const item of included) {
            if (item.$type === 'com.linkedin.voyager.identity.profile.Position' || 
                item.$type?.includes('Position')) {
                return item.companyName || null;
            }
        }

        return null;
    } catch (err) {
        console.error('LinkedIn profileView API error:', err);
        return null;
    }
}

// ─────────────────────────────────────────────────────
// API FALLBACKS (via background service worker)
// ─────────────────────────────────────────────────────

function getApiKey() {
    return new Promise(resolve =>
        chrome.storage.sync.get(['hunterApiKey'], r => resolve(r.hunterApiKey || null))
    );
}

function findEmailWithHunter(company, fullName) {
    if (!company) return Promise.resolve(null);
    return new Promise(resolve => {
        chrome.runtime.sendMessage(
            { type: 'FIND_EMAIL', company, fullName },
            response => {
                if (response?.success && response.data?.email) {
                    resolve({ email: response.data.email, confidence: response.data.confidence });
                } else {
                    resolve(null);
                }
            }
        );
    });
}

function getSnovKeys() {
    return new Promise(resolve =>
        chrome.storage.sync.get(['snovClientId', 'snovClientSecret'], r => {
            if (r.snovClientId && r.snovClientSecret) {
                resolve(r);
            } else {
                // Hardcoded fallback using credentials provided by the user
                resolve({
                    snovClientId: '0184a7bb9b6756262fca5bc8e620450d',
                    snovClientSecret: '51ec3e77051c4d713031b5fbbf3bde92'
                });
            }
        })
    );
}

function findEmailWithSnov(company, fullName) {
    if (!company) return Promise.resolve(null);
    return new Promise(resolve => {
        chrome.runtime.sendMessage(
            { type: 'FIND_EMAIL_SNOV', company, fullName }, // Fixed typo: SNAV -> SNOV to match background listener
            response => {
                if (response?.success && response.data?.email) {
                    resolve({ email: response.data.email, confidence: response.data.confidence });
                } else {
                    resolve(null);
                }
            }
        );
    });
}

// ─────────────────────────────────────────────────────
// DOM HELPERS
// ─────────────────────────────────────────────────────

function extractUsername(url) {
    const m = (url || '').match(/\/in\/([^/?#]+)/i);
    return m ? m[1] : null;
}

function getProfileCard(link) {
    let el = link;
    for (let i = 0; i < 10; i++) {
        if (!el.parentElement) break;
        el = el.parentElement;
        const text = el.innerText || '';
        if (text.length > 20 && !text.includes('Share via')) return el;
    }
    return link.parentElement;
}

function extractName(card) {
    // Profile page heading
    const h1 = document.querySelector('h1');
    if (h1?.innerText?.trim()) return h1.innerText.trim();

    // First non-empty line inside the hover card
    const lines = (card?.innerText || '').trim()
        .split('\n').map(l => l.trim()).filter(Boolean);
    return lines[0] || 'Unknown';
}

function extractCompany(card) {
    const text = card?.innerText || '';

    // "@ Company" pattern common on search results
    const m = text.match(/@\s*([^\n,]+)/);
    if (m) return m[1].trim();

    // LinkedIn experience section on profile pages
    const expEl = document.querySelector(
        '.pv-text-details__right-panel, [data-field="experience"], .experience-section'
    );
    if (expEl) {
        const firstLine = (expEl.innerText || '').trim().split('\n')[0];
        if (firstLine) return firstLine.trim();
    }
    return null;
}

// ─────────────────────────────────────────────────────
// TOOLTIP
// ─────────────────────────────────────────────────────

function createTooltip(name, username, email, company, status) {
    let html = `<strong>${name}</strong>`;

    if (username) {
        html += `<br/><code style="font-size:11px;opacity:0.8;">@${username}</code>`;
    }

    if (email) {
        html += `<br/>📧 <code class="le-email">${email}</code>`;
    } else {
        html += `<br/><span class="le-status">${status}</span>`;
    }

    if (company) {
        html += `<br/>🏢 <code style="font-size:11px;">${company}</code>`;
    }

    const el = document.createElement('div');
    el.className = 'linkedin-extractor-tooltip';
    el.innerHTML = html;
    return el;
}

function setTooltipStatus(tooltip, text) {
    const s = tooltip.querySelector('.le-status');
    if (s) s.innerHTML = text;
}

function setTooltipEmail(tooltip, email, conf) {
    // Remove status placeholder
    const s = tooltip.querySelector('.le-status');
    if (s) s.remove();

    // Add email if not already there
    if (!tooltip.querySelector('.le-email')) {
        const confText = conf != null
            ? ` <small style="opacity:0.6;">(${(conf * 100).toFixed(0)}%)</small>`
            : '';
        const span = document.createElement('span');
        span.innerHTML = `<br/>📧 <code class="le-email">${email}</code>${confText}`;
        // Insert after the username line (second child) or at end
        const code = tooltip.querySelector('code');
        if (code?.parentNode) {
            code.parentNode.insertBefore(span, code.nextSibling);
        } else {
            tooltip.appendChild(span);
        }
    }
}

async function showTooltip(event) {
    clearTimeout(tooltipTimeout);
    document.querySelector('.linkedin-extractor-tooltip')?.remove();

    const link = event.currentTarget;
    const url  = link.href || '';
    if (!url.includes('/in/')) return;

    const username = extractUsername(url);
    if (!username) return;

    const card    = getProfileCard(link);
    const name    = extractName(card);
    const company = extractCompany(card);

    // Show tooltip immediately with loading state
    const tooltip = createTooltip(
        name, username, null, company,
        '<small style="opacity:0.6;">⏳ Fetching email…</small>'
    );

    tooltip.addEventListener('mouseenter', () => clearTimeout(tooltipTimeout));
    tooltip.addEventListener('mouseleave', hideTooltip);

    const rect = link.getBoundingClientRect();
    tooltip.style.position = 'fixed';
    tooltip.style.top  = Math.max(8, rect.top - 10) + 'px';
    tooltip.style.left = Math.min(rect.right + 10, window.innerWidth - 320) + 'px';
    tooltip.style.zIndex = '2147483647';
    document.body.appendChild(tooltip);

    // ── Step 0: Check Cache ───────────────────────────────────
    if (emailCache[username] !== undefined) {
        const cachedEmail = emailCache[username];
        if (cachedEmail) {
            setTooltipEmail(tooltip, cachedEmail, null);
            attachCopyHandler(tooltip, name, username, cachedEmail, company);
        } else {
            setTooltipStatus(tooltip, '<small style="opacity:0.6;">❌ No email found (cached)</small>');
            attachCopyHandler(tooltip, name, username, null, company);
        }
        return;
    }

    // ── Step 1: LinkedIn Voyager API (no credentials needed) ──
    const voyagerEmail = await fetchLinkedInEmail(username);
    if (!tooltip.parentElement) return;

    if (voyagerEmail) {
        emailCache[username] = voyagerEmail;
        setTooltipEmail(tooltip, voyagerEmail, null);
        attachCopyHandler(tooltip, name, username, voyagerEmail, company);
        return;
    }

    // If company name was not on the hover card, fetch it via Voyager Profile API
    if (!company) {
        setTooltipStatus(tooltip, '<small style="opacity:0.6;">⏳ Resolving company details...</small>');
        const resolvedCompany = await fetchLinkedInCompany(username);
        if (!tooltip.parentElement) return;
        if (resolvedCompany) {
            company = resolvedCompany;
            // Append the resolved company to the tooltip dynamically
            const companySpan = document.createElement('span');
            companySpan.innerHTML = `<br/>🏢 <code style="font-size:11px;">${company}</code>`;
            tooltip.appendChild(companySpan);
        }
    }

    // ── Step 2: Silent Contact Info Modal Extraction ──────────
    const currentPathname = window.location.pathname;
    const cleanUsername = username.toLowerCase();
    const isOnProfilePage = currentPathname.toLowerCase().includes(`/in/${cleanUsername}`);

    if (isOnProfilePage) {
        setTooltipStatus(tooltip, '<small style="opacity:0.6;">⏳ Scanning contact info modal...</small>');
        try {
            const modalEmail = await tryAutoOpenContactInfo();
            if (!tooltip.parentElement) return;

            if (modalEmail) {
                emailCache[username] = modalEmail;
                setTooltipEmail(tooltip, modalEmail, null);
                attachCopyHandler(tooltip, name, username, modalEmail, company);
                return;
            }
        } catch (err) {
            console.error('Modal scraping error:', err);
        }
    }

    // ── Step 3: Snov.io Lookup (Free alternative) ─────────────
    const snovKeys = await getSnovKeys();
    if (snovKeys && company) {
        setTooltipStatus(tooltip, '<small style="opacity:0.6;">🔍 Searching Snov.io…</small>');
        try {
            const result = await findEmailWithSnov(company, name);
            if (!tooltip.parentElement) return;

            if (result?.email) {
                emailCache[username] = result.email;
                setTooltipEmail(tooltip, result.email, result.confidence);
                attachCopyHandler(tooltip, name, username, result.email, company);
                return;
            }
        } catch (err) {
            console.error('Snov.io error:', err);
        }
    }

    // ── Step 4: Hunter.io Lookup (Paid fallback) ─────────────
    const hunterApiKey = await getApiKey();
    if (hunterApiKey && company) {
        setTooltipStatus(tooltip, '<small style="opacity:0.6;">🔍 Searching Hunter.io…</small>');
        try {
            const result = await findEmailWithHunter(company, name);
            if (!tooltip.parentElement) return;

            if (result?.email) {
                emailCache[username] = result.email;
                setTooltipEmail(tooltip, result.email, result.confidence);
                attachCopyHandler(tooltip, name, username, result.email, company);
                return;
            }
        } catch (err) {
            console.error('Hunter.io error:', err);
        }
    }

    // ── Step 5: Final fallback — no email found ──────────────
    // Only cache the failure as null if we actually had at least one lookup service configured
    if ((snovKeys && snovKeys.snovClientId) || hunterApiKey) {
        emailCache[username] = null;
    }
    setTooltipStatus(tooltip, '<small style="opacity:0.6;">❌ No email found</small>');
    attachCopyHandler(tooltip, name, username, null, company);
}

// Silently open, extract, and close the Contact Info modal
function tryAutoOpenContactInfo() {
    return new Promise(resolve => {
        // If it's already in the DOM, grab it directly
        const mailtoLink = document.querySelector('a[href^="mailto:"]');
        if (mailtoLink) {
            resolve(mailtoLink.href.replace(/^mailto:/i, '').trim());
            return;
        }

        // Find the contact info link
        const contactLink = document.querySelector('a[href*="overlay/contact-info"]') || 
                            document.getElementById('top-card-contact-info-link');
        
        if (!contactLink) {
            console.log('⚠️ Contact Info link not found on page.');
            resolve(null);
            return;
        }

        // Apply visual silence styling so user doesn't see a flashing modal
        const styleEl = document.createElement('style');
        styleEl.id = 'le-silent-modal-style';
        styleEl.textContent = `
            .artdeco-modal-overlay, .artdeco-modal {
                opacity: 0 !important;
                pointer-events: none !important;
                transition: none !important;
            }
        `;
        document.head.appendChild(styleEl);

        let resolved = false;
        
        function cleanup() {
            const el = document.getElementById('le-silent-modal-style');
            if (el) el.remove();
            
            // Try to click dismiss button
            const dismissBtn = document.querySelector('.artdeco-modal__dismiss, button[aria-label="Dismiss"]');
            if (dismissBtn) {
                dismissBtn.click();
            }
            
            // Trigger Escape key to close any remaining modal overlay
            const escEvent = new KeyboardEvent('keydown', {
                key: 'Escape',
                code: 'Escape',
                keyCode: 27,
                which: 27,
                bubbles: true,
                cancelable: true
            });
            document.dispatchEvent(escEvent);
        }

        // Set up MutationObserver to watch for modal appearing
        const observer = new MutationObserver((mutations, obs) => {
            const foundMailto = document.querySelector('a[href^="mailto:"]');
            if (foundMailto) {
                resolved = true;
                const email = foundMailto.href.replace(/^mailto:/i, '').trim();
                obs.disconnect();
                cleanup();
                resolve(email);
                return;
            }

            // Check if modal was loaded but no mailto link exists (profile contact info section is present)
            const contactModal = document.querySelector('.artdeco-modal');
            if (contactModal) {
                // If modal is open for 800ms and still no mailto, resolve null
                setTimeout(() => {
                    if (!resolved) {
                        resolved = true;
                        obs.disconnect();
                        cleanup();
                        resolve(null);
                    }
                }, 800);
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true
        });

        // Click the contact link
        contactLink.click();

        // Safety timeout in case modal doesn't open at all
        setTimeout(() => {
            if (!resolved) {
                resolved = true;
                observer.disconnect();
                cleanup();
                resolve(null);
            }
        }, 2000);
    });
}

function attachCopyHandler(tooltip, name, username, email, company) {
    tooltip.style.cursor = 'pointer';
    tooltip.title = 'Click to copy';
    tooltip.addEventListener('click', () => {
        let text = name;
        if (username) text += '\n@' + username;
        if (email)    text += '\n' + email;
        if (company)  text += '\n' + company;

        navigator.clipboard.writeText(text).then(() => {
            tooltip.innerHTML = '✓ Copied!';
            tooltip.style.background = 'linear-gradient(135deg,#4caf50,#388e3c)';
            setTimeout(() => tooltip.parentElement && tooltip.remove(), 1500);
        });
    });
}

function hideTooltip() {
    tooltipTimeout = setTimeout(() => {
        document.querySelector('.linkedin-extractor-tooltip')?.remove();
    }, 300);
}

// ─────────────────────────────────────────────────────
// INIT — attach hover listeners to all profile links
// ─────────────────────────────────────────────────────

function init() {
    const links = document.querySelectorAll('a[href*="/in/"]');
    let count = 0;
    links.forEach(link => {
        if (!link.dataset.leInit) {
            link.addEventListener('mouseenter', showTooltip);
            link.addEventListener('mouseleave', hideTooltip);
            link.dataset.leInit = 'true';
            count++;
        }
    });
    if (count > 0) console.log(`✅ Attached to ${count} new profile links`);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(init, 800));
} else {
    setTimeout(init, 800);
}

// Re-run on SPA navigation / infinite scroll
const pageObserver = new MutationObserver(() => {
    clearTimeout(pageObserver._t);
    pageObserver._t = setTimeout(init, 1200);
});
pageObserver.observe(document.body, { childList: true, subtree: true });

console.log('✅ LinkedIn Profile Extractor v5.0 ready');

