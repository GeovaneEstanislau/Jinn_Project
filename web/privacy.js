/**
 * Jinn OS Web Portal - Privacy Consent Manager (LGPD / Google Consent Mode v2)
 */
(function() {
  const CONSENT_STORAGE_KEY = 'jinn_privacy_consent_v1';

  let currentConsent = {
    necessary: true,
    analytics: false,
    advertising: false,
    timestamp: null
  };

  function loadConsent() {
    try {
      const stored = localStorage.getItem(CONSENT_STORAGE_KEY);
      if (stored) {
        currentConsent = JSON.parse(stored);
        return true;
      }
    } catch (e) {
      console.warn('[Privacy] Failed to load consent from localStorage:', e);
    }
    return false;
  }

  function saveConsent(consent) {
    currentConsent = { ...consent, timestamp: Date.now() };
    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(currentConsent));
    } catch (e) {
      console.warn('[Privacy] Failed to save consent:', e);
    }
    applyConsentToGtag(currentConsent);
  }

  function applyConsentToGtag(consent) {
    if (typeof window.gtag !== 'function') return;
    const statusAnalytics = consent.analytics ? 'granted' : 'denied';
    const statusAd = consent.advertising ? 'granted' : 'denied';

    window.gtag('consent', 'update', {
      analytics_storage: statusAnalytics,
      ad_storage: statusAd,
      ad_user_data: statusAd,
      ad_personalization: statusAd
    });
  }

  function injectStyles() {
    const style = document.createElement('style');
    style.textContent = `
      .jinn-privacy-banner {
        position: fixed;
        bottom: 80px;
        left: 50%;
        transform: translateX(-50%);
        width: min(92vw, 680px);
        background: rgba(15, 23, 42, 0.96);
        backdrop-filter: blur(16px);
        border: 1px solid rgba(56, 189, 248, 0.3);
        border-radius: 14px;
        padding: 20px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.75);
        z-index: 9999;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        color: #f8fafc;
        display: none;
      }
      .jinn-privacy-banner.visible {
        display: block;
        animation: jinnSlideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      }
      @keyframes jinnSlideUp {
        from { opacity: 0; transform: translate(-50%, 20px); }
        to { opacity: 1; transform: translate(-50%, 0); }
      }
      .jinn-privacy-modal {
        position: fixed;
        inset: 0;
        background: rgba(5, 8, 17, 0.85);
        backdrop-filter: blur(10px);
        z-index: 10000;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        display: none;
      }
      .jinn-privacy-modal.visible {
        display: flex;
        animation: jinnFadeIn 0.2s ease;
      }
      @keyframes jinnFadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      .jinn-privacy-modal-card {
        background: rgba(15, 23, 42, 0.98);
        border: 1px solid rgba(56, 189, 248, 0.35);
        border-radius: 16px;
        width: min(95vw, 540px);
        max-height: 90vh;
        overflow-y: auto;
        padding: 24px;
        box-shadow: 0 25px 60px rgba(0, 0, 0, 0.8);
      }
    `;
    document.head.appendChild(style);
  }

  function injectMarkup() {
    const container = document.createElement('div');
    container.innerHTML = `
      <!-- Privacy Banner -->
      <div id="jinn-privacy-banner" class="jinn-privacy-banner">
        <div class="flex items-start justify-between gap-3 mb-3">
          <div>
            <h3 class="text-base font-bold text-cyan-300 flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full bg-cyan-400"></span>
              Privacidade no Jinn OS
            </h3>
            <p class="text-xs text-slate-300 leading-relaxed mt-1">
              Respeitamos sua privacidade. Utilizamos tecnologias essenciais para o funcionamento do portal e, mediante sua escolha, métricas para compreender como o projeto é utilizado.
            </p>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
          <button id="jinn-btn-reject" class="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors border border-slate-700 cursor-pointer">
            Rejeitar opcionais
          </button>
          <button id="jinn-btn-customize" class="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 text-xs font-medium transition-colors border border-cyan-500/30 cursor-pointer">
            Personalizar
          </button>
          <button id="jinn-btn-accept-all" class="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition-colors shadow-lg shadow-cyan-950 cursor-pointer">
            Aceitar todos
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(container);
  }

