(() => {
  const GOOGLE_ADS_ID = 'AW-884426711';
  const ADS_CONVERSION_LABELS = Object.freeze({
    download_iso: '',
    github_click: '',
    contact_submit: '',
    deep_technical_read: ''
  });

  function trackEvent(eventName, parameters = {}, conversionAction) {
    if (typeof window.gtag !== 'function') return;

    window.gtag('event', eventName, {
      event_category: 'Engagement',
      ...parameters
    });

    const label = conversionAction && ADS_CONVERSION_LABELS[conversionAction];
    if (typeof label !== 'string' || !label.trim()) return;

    window.gtag('event', 'conversion', {
      send_to: `${GOOGLE_ADS_ID}/${label.trim()}`
    });
  }

  window.jinnTrackEvent = trackEvent;

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;

    const link = event.target.closest('a');
    if (!link) return;

    if (link.classList.contains('btn-download-iso')) {
      trackEvent('download_iso_click', { file: 'jinn.iso' }, 'download_iso');
      return;
    }

    if (new URL(link.href, window.location.href).hostname === 'github.com') {
      trackEvent('github_link_click', { link_domain: 'github.com' }, 'github_click');
    }
  });

  if (window.location.pathname.replace(/\/+$/, '') === '/engineering') {
    trackEvent('engineering_page_view', { page_path: '/engineering/' });
    initDeepReadTracking();
  }

  function initDeepReadTracking() {
    const architecture = document.getElementById('architecture');
    if (!architecture || typeof window.IntersectionObserver !== 'function') return;

    let sectionIsVisible = false;
    let alreadyTracked = false;
    let timerId;

    function updateTimer() {
      window.clearTimeout(timerId);
      if (!sectionIsVisible || alreadyTracked || document.visibilityState !== 'visible') return;

      timerId = window.setTimeout(() => {
        if (document.visibilityState !== 'visible') return;
        alreadyTracked = true;
        trackEvent('deep_technical_read', { page_path: '/engineering/#architecture' }, 'deep_technical_read');
      }, 30000);
    }

    const observer = new IntersectionObserver((entries) => {
      sectionIsVisible = entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.25);
      updateTimer();
    }, { threshold: [0, 0.25] });

    observer.observe(architecture);
    document.addEventListener('visibilitychange', updateTimer);
  }
})();
