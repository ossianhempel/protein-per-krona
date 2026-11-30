const measurementId = 'G-TQBK0THX7Z';
const productionHost = 'protein-per-krona.plate-snap-admin.workers.dev';
const preferenceKey = 'analytics-consent';
const choice = document.querySelector('.analytics-choice');
const settings = document.querySelector('#analytics-settings');

function startAnalytics() {
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  gtag('consent', 'default', {
    analytics_storage: 'granted', ad_storage: 'denied',
    ad_user_data: 'denied', ad_personalization: 'denied',
  });
  gtag('js', new Date());
  gtag('config', measurementId, {
    cookie_domain: location.hostname,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: location.origin + location.pathname,
  });
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
  document.head.append(script);
}

if (location.hostname === productionHost) {
  function readPreference() {
    try { return localStorage.getItem(preferenceKey); } catch { return null; }
  }
  let preference = readPreference();
  let active = preference === 'allow';
  if (active) startAnalytics();
  choice.hidden = preference === 'allow' || preference === 'deny';
  settings.hidden = false;
  function refreshConsent() {
    const saved = readPreference();
    if (saved === preference) return;
    if (saved !== 'allow') window['ga-disable-' + measurementId] = true;
    location.reload();
  }
  window.addEventListener('storage', refreshConsent);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refreshConsent();
  });
  settings.addEventListener('click', () => {
    choice.hidden = false;
    document.querySelector('#analytics-allow').focus();
  });
  function choose(value) {
    preference = value;
    try { localStorage.setItem(preferenceKey, value); } catch {}
    choice.hidden = true;
    if (value === 'allow' && !active) {
      active = true;
      startAnalytics();
    } else if (value === 'deny' && active) {
      window['ga-disable-' + measurementId] = true;
      for (const name of ['_ga', '_ga_' + measurementId.slice(2)]) {
        document.cookie = name + '=; Max-Age=0; Path=/; Domain=' + location.hostname;
      }
      location.reload();
    }
  }
  document.querySelector('#analytics-allow').addEventListener('click', () => choose('allow'));
  document.querySelector('#analytics-deny').addEventListener('click', () => choose('deny'));
}
