(function () {
  'use strict';

  function svg(inner, opts = {}) {
    const size = opts.size || 18;
    const stroke = opts.stroke !== undefined ? opts.stroke : 1.8;
    const fill = opts.fill || 'none';
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${fill}" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  }

  // Original clean-room whale mark (authored vector shapes, not copied from official assets)
  function whaleLogo(size = 44) {
    return `<svg viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">
      <g fill="#4D6BFE">
        <circle cx="21" cy="13.5" r="2.1"/>
        <circle cx="29" cy="9.5" r="2.6"/>
        <circle cx="37" cy="13" r="2"/>
        <path d="M7 40.5C7 29.5 18.5 23 31.5 23C40 23 46 25.5 49.5 28.5L58 16.5L57.5 27.5L64 33.5L50 39C46.5 48 39 53 27.5 53C15.5 53 7 48.5 7 40.5Z"/>
      </g>
      <circle cx="19.5" cy="36" r="2.3" fill="#FFFFFF"/>
      <path d="M21.5 41.5C23.5 43.2 26.2 43.4 28.2 42" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"/>
    </svg>`;
  }

  const icons = {
    logo: whaleLogo,
    plus: (s) => svg('<path d="M12 5v14M5 12h14"/>', { size: s }),
    panel: (s) => svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>', { size: s }),
    search: (s) => svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', { size: s }),
    settings: (s) => svg('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.5 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H2.8a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.5a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V2.8a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15.5 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.16.37.36.7.6 1 .27.26.65.4 1.1.4h.1a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.7.6Z"/>', { size: s || 18, stroke: 1.6 }),
    send: (s) => svg('<path d="M12 19V5M5 12l7-7 7 7"/>', { size: s || 20, stroke: 2.2 }),
    stop: (s) => svg('<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>', { size: s || 18 }),
    attach: (s) => svg('<path d="m20.5 11.5-8.2 8.2a5 5 0 0 1-7.07-7.07l8.49-8.49a3.33 3.33 0 0 1 4.71 4.71l-8.49 8.49a1.67 1.67 0 0 1-2.36-2.36l7.78-7.78"/>', { size: s }),
    bulb: (s) => svg('<path d="M9 18h6M10 21h4"/><path d="M8.2 14.5A6 6 0 1 1 15.8 14.5c-.8.6-1.3 1.3-1.5 2.2h-4.6c-.2-.9-.7-1.6-1.5-2.2Z"/>', { size: s }),
    globe: (s) => svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', { size: s }),
    chevronDown: (s) => svg('<path d="m6 9 6 6 6-6"/>', { size: s }),
    chevronRight: (s) => svg('<path d="m9 6 6 6-6 6"/>', { size: s }),
    chevronUp: (s) => svg('<path d="m18 15-6-6-6 6"/>', { size: s }),
    left: (s) => svg('<path d="m15 18-6-6 6-6"/>', { size: s }),
    right: (s) => svg('<path d="m9 18 6-6-6-6"/>', { size: s }),
    copy: (s) => svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', { size: s }),
    check: (s) => svg('<path d="m5 12 4.5 4.5L19 7"/>', { size: s, stroke: 2.2 }),
    refresh: (s) => svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>', { size: s }),
    thumbUp: (s) => svg('<path d="M7 10v11H3.5A1.5 1.5 0 0 1 2 19.5v-8A1.5 1.5 0 0 1 3.5 10H7Zm0 0 4-7a2.5 2.5 0 0 1 2.5 2.5V9h5.2a2 2 0 0 1 2 2.4l-1.2 7A2 2 0 0 1 17.5 20H9a2 2 0 0 1-2-2"/>', { size: s }),
    thumbDown: (s) => svg('<path d="M17 14V3h3.5A1.5 1.5 0 0 1 22 4.5v8a1.5 1.5 0 0 1-1.5 1.5H17Zm0 0-4 7a2.5 2.5 0 0 1-2.5-2.5V15H5.3a2 2 0 0 1-2-2.4l1.2-7A2 2 0 0 1 6.5 4H15a2 2 0 0 1 2 2"/>', { size: s }),
    trash: (s) => svg('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5"/>', { size: s }),
    edit: (s) => svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>', { size: s }),
    pin: (s) => svg('<path d="m12 17-5 5M5 9l6-6 1 3 4 4 3 1-6 6-1-3-4-4-3-1Z"/>', { size: s }),
    more: (s) => svg('<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>', { size: s || 16 }),
    close: (s) => svg('<path d="m6 6 12 12M6 18 18 6"/>', { size: s || 18, stroke: 2 }),
    download: (s) => svg('<path d="M12 3v12m0 0-5-5m5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>', { size: s }),
    folder: (s) => svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>', { size: s }),
    external: (s) => svg('<path d="M14 4h6v6M20 4 10 14"/><path d="M19 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6"/>', { size: s }),
    code: (s) => svg('<path d="m8 6-6 6 6 6M16 6l6 6-6 6"/>', { size: s }),
    box: (s) => svg('<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Z"/><path d="m3 7 9 5 9-5M12 12v10"/>', { size: s }),
    zap: (s) => svg('<path d="M13 2 3 14h8l-1 8 10-12h-8l1-8Z"/>', { size: s }),
    shield: (s) => svg('<path d="M12 2 4 5v6c0 5.5 3.4 9.4 8 11 4.6-1.6 8-5.5 8-11V5l-8-3Z"/><path d="m8.5 12 2.5 2.5 4.5-4.5"/>', { size: s }),
    file: (s) => svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>', { size: s }),
    volume: (s) => svg('<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>', { size: s }),
    alert: (s) => svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/>', { size: s }),
    info: (s) => svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>', { size: s }),
    key: (s) => svg('<circle cx="8" cy="15" r="5"/><path d="m11.5 11.5 8-8M15 8l3 3M18 5l3 3"/>', { size: s }),
    cpu: (s) => svg('<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>', { size: s }),
    arrowDown: (s) => svg('<path d="M12 5v14m0 0-6-6m6 6 6-6"/>', { size: s }),
    share: (s) => svg('<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v14"/>', { size: s }),
    sparkle: (s) => svg('<path d="M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Z"/>', { size: s }),
    link: (s) => svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>', { size: s }),
    eye: (s) => svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>', { size: s }),
    eyeOff: (s) => svg('<path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 4.2A10.6 10.6 0 0 1 12 4c6.5 0 10 8 10 8a17 17 0 0 1-3.2 4.2M6.2 6.2A17.4 17.4 0 0 0 2 12s3.5 8 10 8c1.8 0 3.4-.5 4.8-1.2"/>', { size: s })
  };

  window.DSIcons = new Proxy(icons, {
    get(target, prop) {
      if (prop === 'logo') return whaleLogo;
      return target[prop] || target.info;
    }
  });
})();
