// Counting for privasys.id, from .operations/web-hosts/common/count-app.js
// (98ab7bc). Only the landing page "/" is counted, by that name, never by the
// address in the browser. Every other page sends nothing, and so does "/" with
// anything in its address other than a campaign (utm_source, utm_medium,
// utm_campaign). Sign-in, the wallet and the account are on no list.
// The CSP of "/" allows connect-src https://stats.privasys.org, and the
// privacy page linked in the footer names it.
(function () {
    var API = 'https://stats.privasys.org/event';
    // Exact path -> the name that is sent.
    var PAGES = { '/': '/' };
    var CAMPAIGN = ['utm_source', 'utm_medium', 'utm_campaign'];
    // Who asks not to be followed is not counted.
    if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1') return;
    var name = Object.prototype.hasOwnProperty.call(PAGES, location.pathname) ? PAGES[location.pathname] : null;
    if (name === null || location.hash) return;
    var q = new URLSearchParams(location.search), c = new URLSearchParams(), other = false;
    q.forEach(function (v, k) { if (CAMPAIGN.indexOf(k) < 0) other = true; });
    if (other) return;
    CAMPAIGN.forEach(function (k) { if (q.get(k)) c.set(k, q.get(k).slice(0, 80)); });
    var r = '';
    try { if (document.referrer && new URL(document.referrer).host !== location.host) r = new URL(document.referrer).origin; } catch (e) { /* none */ }
    fetch(API, { method: 'POST', keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ n: 'pageview', d: location.hostname, u: location.origin + name + (c.toString() ? '?' + c : ''), r: r }) }).catch(function () {});
})();
