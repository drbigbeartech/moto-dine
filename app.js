/* =====================================================================
   MOTO. DINE — Personal Zimbabwe Restaurant Discovery Logic
   Offline-first travel log persisted in localStorage.
   ===================================================================== */

(function () {
  'use strict';

  const DATA = window.MOTO_DINE_DATA;
  const STORAGE_KEY = 'moto_dine_personal_v1';

  const defaultState = {
    city: 'ALL',
    filter: 'ALL',
    sort: 'reviews',
    search: '',
    savedIds: [],
    visitedMap: {}, // { [id]: { rating: 1..5, note: string, visitedAt: string } }
    customSpots: []
  };

  let state = loadState();
  let toastTimer = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(defaultState);
      return { ...structuredClone(defaultState), ...JSON.parse(raw) };
    } catch {
      return structuredClone(defaultState);
    }
  }

  function saveState(skipCloud) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
    if (!skipCloud && currentUser && cloudDb) {
      cloudDb.collection('users').doc(currentUser.uid).set({
        savedIds: state.savedIds || [],
        visitedMap: state.visitedMap || {},
        customSpots: state.customSpots || [],
        updatedAt: new Date().toISOString()
      }, { merge: true }).catch(() => {});
    }
  }

  let currentUser = null;
  let cloudDb = null;
  let cloudUnsub = null;

  function mergeCloudData(cloud) {
    const cSaved = Array.isArray(cloud.savedIds) ? cloud.savedIds : [];
    const lSaved = Array.isArray(state.savedIds) ? state.savedIds : [];
    const mergedSaved = [...new Set([...lSaved, ...cSaved])];

    const cVisited = (cloud.visitedMap && typeof cloud.visitedMap === 'object') ? cloud.visitedMap : {};
    const mergedVisited = { ...(state.visitedMap || {}), ...cVisited };

    const cCustom = Array.isArray(cloud.customSpots) ? cloud.customSpots : [];
    const seenIds = new Set();
    const mergedCustom = [];
    for (const s of [...(state.customSpots || []), ...cCustom]) {
      if (s && s.id && !seenIds.has(s.id)) { seenIds.add(s.id); mergedCustom.push(s); }
    }

    state.savedIds = mergedSaved;
    state.visitedMap = mergedVisited;
    state.customSpots = mergedCustom;
    saveState(true);
    renderAll();
  }

  function updateAuthButton() {
    const btn = document.getElementById('btn-auth');
    if (!btn) return;
    if (currentUser) {
      const label = (currentUser.displayName || currentUser.email || 'SYNCED').split(' ')[0].toUpperCase();
      btn.textContent = `● ${label}`;
      btn.title = `Signed in as ${currentUser.email} — click to sign out`;
      btn.classList.add('is-authed');
    } else {
      btn.textContent = 'SIGN IN';
      btn.title = 'Sign in with Google to sync Saved & Log across devices';
      btn.classList.remove('is-authed');
    }
  }

  function initFirebase() {
    if (!window.firebase || !window.firebase.initializeApp) return;
    try {
      const app = firebase.initializeApp({
        apiKey: 'AIzaSyBoPe9XmRVJ5388amOIAgUv_LI56JyfTI4',
        authDomain: 'moto-dine-zw.firebaseapp.com',
        projectId: 'moto-dine-zw',
        storageBucket: 'moto-dine-zw.firebasestorage.app',
        messagingSenderId: '564376291638',
        appId: '1:564376291638:web:030e850dee14610c68cb97'
      });
      const auth = firebase.auth(app);
      cloudDb = firebase.firestore(app);

      auth.onAuthStateChanged(async (user) => {
        currentUser = user;
        updateAuthButton();
        if (cloudUnsub) { cloudUnsub(); cloudUnsub = null; }
        if (!user) return;

        const docRef = cloudDb.collection('users').doc(user.uid);
        try {
          const snap = await docRef.get();
          if (snap.exists) mergeCloudData(snap.data() || {});
          saveState(false); // push merged local + cloud state back
        } catch {}

        cloudUnsub = docRef.onSnapshot((snap) => {
          if (snap.exists) mergeCloudData(snap.data() || {});
        }, () => {});
      });

      document.getElementById('btn-auth')?.addEventListener('click', async () => {
        if (currentUser) {
          if (confirm(`Sign out of ${currentUser.email}? Your local copy stays on this device.`)) {
            await auth.signOut();
            showToast('Signed out');
          }
          return;
        }
        try {
          const provider = new firebase.auth.GoogleAuthProvider();
          await auth.signInWithPopup(provider);
          showToast('Signed in · Syncing across devices');
        } catch (err) {
          const msg = err?.code === 'auth/unauthorized-domain'
            ? 'Add this domain in Firebase Auth → Authorized domains'
            : 'Sign-in cancelled';
          showToast(msg);
        }
      });
    } catch {}
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function getAllSpots() {
    return [...(state.customSpots || []), ...(DATA.restaurants || [])];
  }

  function isSaved(id) {
    return (state.savedIds || []).includes(id);
  }

  function getVisit(id) {
    return (state.visitedMap || {})[id] || null;
  }

  function syncBodyLock() {
    const sheet = document.getElementById('detail-sheet');
    document.body.classList.toggle('is-scroll-locked', sheet && !sheet.hidden);
  }

  function getFilteredSpots() {
    const q = state.search.trim().toLowerCase();
    let list = getAllSpots().filter((r) => {
      if (state.city !== 'ALL' && r.city !== state.city) return false;

      if (state.filter === 'SAVED' && !isSaved(r.id)) return false;
      else if (state.filter === 'VISITED' && !getVisit(r.id)) return false;
      else if (state.filter === 'HAS MENU' && !(r.menu && r.menu.length > 0)) return false;
      else if (!['ALL', 'SAVED', 'VISITED', 'HAS MENU'].includes(state.filter)) {
        const hay = (r.cuisines || []).join(' ').toLowerCase();
        if (!hay.includes(state.filter.toLowerCase())) return false;
      }

      if (q) {
        const menuText = (r.menu || []).map((m) => m.item).join(' ');
        const blob = `${r.name} ${r.city} ${r.suburb} ${(r.cuisines || []).join(' ')} ${menuText} ${r.notes || ''}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });

    if (state.sort === 'rating') list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    else if (state.sort === 'menu') list.sort((a, b) => (b.menu?.length || 0) - (a.menu?.length || 0));
    else if (state.sort === 'alpha') list.sort((a, b) => a.name.localeCompare(b.name));
    else list.sort((a, b) => (b.reviews || 0) - (a.reviews || 0));

    return list;
  }

  function updateStats() {
    const all = getAllSpots();
    document.getElementById('stat-total').textContent = String(all.length);
    document.getElementById('stat-saved').textContent = String((state.savedIds || []).length);
    document.getElementById('stat-visited').textContent = String(Object.keys(state.visitedMap || {}).length);
  }

  function renderRails() {
    const cities = ['ALL', 'Harare', 'Bulawayo', 'Victoria Falls', 'Mutare', 'Gweru', 'Masvingo'];
    const cityRail = document.getElementById('city-rail');
    cityRail.innerHTML = cities.map((c) => `
      <button class="rail-btn ${state.city === c ? 'is-active' : ''}" data-city="${escapeHtml(c)}">
        ${c === 'ALL' ? 'ALL CITIES' : c === 'Victoria Falls' ? 'VIC FALLS' : escapeHtml(c).toUpperCase()}
      </button>
    `).join('');
    cityRail.querySelectorAll('[data-city]').forEach((b) => {
      b.addEventListener('click', () => {
        state.city = b.dataset.city;
        saveState();
        renderAll();
      });
    });

    const filters = ['ALL', 'SAVED', 'VISITED', 'HAS MENU', 'Grill', 'African', 'Cafe & Coffee', 'Breakfast', 'Fish', 'Pizza', 'Burgers', 'Sushi', 'Bar & Drinks'];
    const filterRail = document.getElementById('filter-rail');
    filterRail.innerHTML = filters.map((f) => `
      <button class="rail-btn ${state.filter === f ? 'is-active' : ''}" data-filter="${escapeHtml(f)}">${escapeHtml(f).toUpperCase()}</button>
    `).join('');
    filterRail.querySelectorAll('[data-filter]').forEach((b) => {
      b.addEventListener('click', () => {
        state.filter = b.dataset.filter;
        saveState();
        renderAll();
      });
    });
  }

  function renderGrid() {
    const list = getFilteredSpots();
    const label = document.getElementById('results-label');
    const clearBtn = document.getElementById('btn-clear-filters');
    const hasFilter = state.city !== 'ALL' || state.filter !== 'ALL' || state.search.trim().length > 0;
    label.textContent = `${list.length} ${list.length === 1 ? 'PLACE' : 'PLACES'}${state.city !== 'ALL' ? ` IN ${state.city.toUpperCase()}` : ' ACROSS ZIMBABWE'}`;
    clearBtn.hidden = !hasFilter;

    const grid = document.getElementById('restaurant-grid');
    if (list.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <div style="font-family:var(--font-display);font-size:1.3rem;">No matching spots.</div>
          <p class="mono-label">Try clearing a filter or adding a personal discovery.</p>
          <button class="btn-solid-sm" id="btn-empty-reset">RESET FILTERS</button>
        </div>
      `;
      grid.querySelector('#btn-empty-reset')?.addEventListener('click', resetFilters);
      return;
    }

    grid.innerHTML = list.map((r) => {
      const saved = isSaved(r.id);
      const visit = getVisit(r.id);
      const hasMenu = r.menu && r.menu.length > 0;
      const badgeText = visit ? `VISITED ${visit.rating ? `· ${visit.rating}★` : ''}` : (r.badge || '');
      const badgeCls = visit ? 'is-visited' : (r.badge && r.badge.includes('NEW') ? 'is-accent' : '');
      return `
        <article class="rest-card" data-open="${escapeHtml(r.id)}" role="button" tabindex="0">
          <div class="rest-media">
            <img src="${escapeHtml(r.image || './assets/dine-courtyard.jpg')}" alt="${escapeHtml(r.name)}" loading="lazy" />
            ${badgeText ? `<span class="badge-tl ${badgeCls}">${escapeHtml(badgeText)}</span>` : ''}
            <button class="save-dot ${saved ? 'is-saved' : ''}" data-save="${escapeHtml(r.id)}" type="button" aria-label="Save ${escapeHtml(r.name)}">
              ${saved ? 'SAVED' : 'SAVE'}
            </button>
          </div>
          <div class="rest-body">
            <div class="rest-meta-row">
              <span class="mono-label">${escapeHtml(r.city)} · ${escapeHtml(r.suburb || r.city)}</span>
              <span class="mono-label" style="color:var(--ink);">${escapeHtml(r.priceLevel || '$$')}</span>
            </div>
            <div class="rest-name">${escapeHtml(r.name)}</div>
            <div class="rest-cuisines">${escapeHtml((r.cuisines || []).join(', '))}</div>
            <div class="chip-row">
              ${hasMenu ? `<span class="chip is-menu">${r.menu.length} MENU ${r.menu.length === 1 ? 'ITEM' : 'ITEMS'}</span>` : ''}
              ${r.hours ? '<span class="chip">HOURS</span>' : ''}
            </div>
            <div class="rest-foot">
              <span class="rating-pill"><span>★</span> ${Number(r.rating || 4.0).toFixed(1)} <small class="mono-label">(${Number(r.reviews || 0).toLocaleString()})</small></span>
              <span class="mono-label" style="color:var(--accent);">OPEN →</span>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-save]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleSave(btn.dataset.save);
      });
    });

    grid.querySelectorAll('[data-open]').forEach((card) => {
      card.addEventListener('click', () => openSpotSheet(card.dataset.open));
    });
  }

  function toggleSave(id) {
    if (isSaved(id)) {
      state.savedIds = state.savedIds.filter((x) => x !== id);
      showToast('Removed from Saved');
    } else {
      state.savedIds = [id, ...(state.savedIds || [])];
      showToast('Saved to Want to Try');
    }
    saveState();
    updateStats();
    renderGrid();
  }

  function openSpotSheet(id) {
    const spot = getAllSpots().find((r) => r.id === id);
    if (!spot) return;

    const sheet = document.getElementById('detail-sheet');
    const backdrop = document.getElementById('sheet-backdrop');

    // Menu filter & order state scoped to this open sheet
    let menuQuery = '';
    let activeSection = 'ALL';
    const orderQty = {}; // index -> qty
    const menuItems = spot.menu || [];
    const sections = [];
    menuItems.forEach((m) => {
      const sec = m.section || 'Dish';
      if (!sections.includes(sec)) sections.push(sec);
    });

    const shortSec = (s) => String(s || 'Dish').replace(/\s*\([^)]*\)/g, '').trim() || String(s || 'Dish');
    const parsePrice = (raw) => {
      if (!raw) return null;
      const m = String(raw).match(/\$\s*(\d+(?:\.\d{1,2})?)/);
      return m ? parseFloat(m[1]) : null;
    };

    const renderMenuList = () => {
      const listEl = sheet.querySelector('#menu-list-body');
      const countEl = sheet.querySelector('#menu-count-label');
      const orderHost = sheet.querySelector('#order-bar-host');
      if (!listEl) return;

      const q = menuQuery.trim().toLowerCase();
      const filtered = [];
      menuItems.forEach((m, idx) => {
        const sec = m.section || 'Dish';
        if (activeSection !== 'ALL' && sec !== activeSection) return;
        if (q && !(`${m.item} ${sec}`.toLowerCase().includes(q))) return;
        filtered.push({ m, idx, sec });
      });

      if (countEl) {
        countEl.textContent = filtered.length === menuItems.length
          ? `${menuItems.length} ITEMS`
          : `${filtered.length} OF ${menuItems.length}`;
      }

      if (filtered.length === 0) {
        listEl.innerHTML = `<div class="mono-label" style="padding:14px;">No menu items match "${escapeHtml(menuQuery)}".</div>`;
      } else {
        listEl.innerHTML = filtered.map(({ m, idx, sec }) => {
          const qty = orderQty[idx] || 0;
          return `
            <div class="menu-row ${qty > 0 ? 'is-added' : ''}" data-menu-idx="${idx}">
              <div style="flex:1;min-width:0;">
                <span class="menu-item-sec">${escapeHtml(sec)}</span>
                <span>${escapeHtml(m.item)}</span>
              </div>
              <div class="menu-row-btn">
                <span class="menu-price">${m.price ? escapeHtml(m.price) : 'Ask venue'}</span>
                ${qty > 0 ? `<button type="button" class="menu-qty-btn is-solid" data-dec="${idx}">−</button><span class="mono-val" style="font-size:0.74rem;min-width:14px;text-align:center;">${qty}</span>` : ''}
                <button type="button" class="menu-qty-btn ${qty > 0 ? 'is-solid' : ''}" data-inc="${idx}" aria-label="Add ${escapeHtml(m.item)}">+</button>
              </div>
            </div>
          `;
        }).join('');
      }

      listEl.querySelectorAll('[data-inc]').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const i = Number(b.dataset.inc);
          orderQty[i] = (orderQty[i] || 0) + 1;
          renderMenuList();
        });
      });
      listEl.querySelectorAll('[data-dec]').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const i = Number(b.dataset.dec);
          if ((orderQty[i] || 0) <= 1) delete orderQty[i];
          else orderQty[i] -= 1;
          renderMenuList();
        });
      });

      if (orderHost) {
        let count = 0;
        let subtotal = 0;
        const lines = [];
        Object.entries(orderQty).forEach(([idxStr, qty]) => {
          const idx = Number(idxStr);
          const item = menuItems[idx];
          if (!item || qty <= 0) return;
          count += qty;
          const p = parsePrice(item.price);
          if (p !== null) subtotal += p * qty;
          lines.push(`${qty}× ${item.item} — ${p !== null ? `$${(p * qty).toFixed(2)}` : 'Ask venue'}`);
        });
        if (count === 0) {
          orderHost.innerHTML = '';
        } else {
          const msg = `${spot.name} — Order Estimate\n\n${lines.join('\n')}\n\n${subtotal > 0 ? `Est. Total: $${subtotal.toFixed(2)}` : ''}`.trim();
          orderHost.innerHTML = `
            <div class="order-bar">
              <span>${count} ${count === 1 ? 'ITEM' : 'ITEMS'} · ${subtotal > 0 ? `$${subtotal.toFixed(2)}` : 'ASK VENUE'}</span>
              <div style="display:flex;gap:8px;align-items:center;">
                <button type="button" id="btn-clear-order" class="mono-label" style="color:rgba(244,240,232,0.72);">CLEAR</button>
                <a href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WA ORDER →</a>
              </div>
            </div>
          `;
          orderHost.querySelector('#btn-clear-order')?.addEventListener('click', () => {
            Object.keys(orderQty).forEach((k) => delete orderQty[k]);
            renderMenuList();
          });
        }
      }
    };

    const render = () => {
      const saved = isSaved(spot.id);
      const visit = getVisit(spot.id);
      let draftRating = visit?.rating || 5;
      const gMaps = spot.lat && spot.lng
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${spot.lat},${spot.lng}`)}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${spot.name}, ${spot.address || `${spot.suburb}, ${spot.city}, Zimbabwe`}`)}`;
      const waText = `Check out ${spot.name} (${spot.suburb}, ${spot.city}) — ★ ${spot.rating} (${spot.reviews} reviews)${spot.address ? `\nAddress: ${spot.address}` : ''}`;
      const igUrl = spot.instagram || `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(`${spot.name} ${spot.city}`)}`;
      const ttUrl = spot.tiktok || `https://www.tiktok.com/search?q=${encodeURIComponent(`${spot.name} ${spot.city}`)}`;

      sheet.innerHTML = `
        <div class="sheet-top">
          <span class="mono-label">${escapeHtml(spot.city.toUpperCase())} / ${escapeHtml((spot.suburb || '').toUpperCase())}</span>
          <button class="mono-label" id="btn-close-sheet" style="color:var(--ink);font-weight:700;">CLOSE ✕</button>
        </div>
        <div class="sheet-scroll">
          <div class="sheet-hero">
            <img src="${escapeHtml(spot.image || './assets/dine-courtyard.jpg')}" alt="${escapeHtml(spot.name)}" />
          </div>
          <div class="sheet-body">
            <div>
              <span class="mono-label" style="color:var(--accent);">★ ${Number(spot.rating || 4.0).toFixed(1)} GOOGLE (${Number(spot.reviews || 0).toLocaleString()}) · ${escapeHtml(spot.priceLevel || '$$')}</span>
              <h2 style="font-family:var(--font-display);font-size:1.65rem;font-weight:800;letter-spacing:-0.03em;margin:4px 0 4px;">${escapeHtml(spot.name)}</h2>
              <div style="font-size:0.84rem;color:var(--ink-muted);">${escapeHtml((spot.cuisines || []).join(' · '))}</div>
            </div>

            ${spot.notes ? `<p style="margin:0;font-size:0.88rem;line-height:1.5;">${escapeHtml(spot.notes)}</p>` : ''}
            ${spot.hours ? `<div class="mono-label" style="color:var(--ink);">HOURS: ${escapeHtml(spot.hours)}</div>` : ''}
            ${spot.address ? `<div class="mono-label">ADDRESS: ${escapeHtml(spot.address)}</div>` : ''}

            <div class="action-pair">
              <button class="${saved ? 'btn-accent' : 'btn-solid-sm'}" id="btn-sheet-save" style="padding:10px;">${saved ? '★ SAVED' : '☆ SAVE TO LIST'}</button>
              <a class="btn-outline-sm" href="${gMaps}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none;padding:10px;">DIRECTIONS →</a>
            </div>
            <div class="action-strip">
              ${spot.phone ? `<a href="tel:${escapeHtml(spot.phone)}">CALL</a>` : `<span class="is-disabled">CALL</span>`}
              ${spot.whatsapp ? `<a href="${escapeHtml(spot.whatsapp)}" target="_blank" rel="noopener">WA</a>` : `<span class="is-disabled">WA</span>`}
              <a href="${igUrl}" target="_blank" rel="noopener" class="${spot.instagram ? 'is-hi' : ''}">${spot.instagram ? 'IG ↗' : 'IG'}</a>
              <a href="${ttUrl}" target="_blank" rel="noopener" class="${spot.tiktok ? 'is-hi' : ''}">${spot.tiktok ? 'TT ↗' : 'TIKTOK'}</a>
              <a href="https://wa.me/?text=${encodeURIComponent(waText)}" target="_blank" rel="noopener">SHARE</a>
            </div>

            ${menuItems.length > 0 ? `
              <div class="menu-box">
                <div class="menu-box-head">
                  <span class="mono-label">MENU</span>
                  <span class="mono-label" id="menu-count-label">${menuItems.length} ITEMS</span>
                </div>
                ${menuItems.length > 8 ? `
                  <div class="menu-search-row">
                    <input type="search" id="menu-search-input" class="menu-search-input" value="${escapeHtml(menuQuery)}" placeholder="Search dishes (e.g. steak, prawn, wine)…" autocomplete="off" />
                  </div>
                ` : ''}
                ${sections.length > 1 ? `
                  <div class="menu-sec-rail" id="menu-sec-rail">
                    <button type="button" class="menu-sec-pill ${activeSection === 'ALL' ? 'is-active' : ''}" data-sec="ALL">ALL</button>
                    ${sections.map((sec) => `<button type="button" class="menu-sec-pill ${activeSection === sec ? 'is-active' : ''}" data-sec="${escapeHtml(sec)}" title="${escapeHtml(sec)}">${escapeHtml(shortSec(sec))}</button>`).join('')}
                  </div>
                ` : ''}
                <div id="menu-list-body"></div>
              </div>
              <div id="order-bar-host"></div>
            ` : `
              <div class="mono-label" style="border:1px dashed var(--rule-soft);padding:12px;">
                No dish prices listed yet on themenu.co.zw — tap Directions or add your own notes below after visiting!
              </div>
            `}

            <!-- Personal Travel Log -->
            <div class="log-box">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="mono-label" style="color:var(--ink);">YOUR PERSONAL LOG</span>
                ${visit ? `<span class="mono-label" style="color:var(--ok);">VISITED ${escapeHtml(visit.visitedAt || '')}</span>` : ''}
              </div>
              <div class="star-picker">
                ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn ${n === draftRating ? 'is-active' : ''}" data-star="${n}">${n} ★</button>`).join('')}
              </div>
              <textarea id="log-note" class="field-input" rows="2" placeholder="Private note (e.g. best dish, solar/gen status, parking)…">${escapeHtml(visit?.note || '')}</textarea>
              <div class="action-pair">
                <button class="btn-solid-sm" id="btn-save-visit">${visit ? 'UPDATE LOG' : 'MARK VISITED'}</button>
                ${visit ? `<button class="btn-outline-sm" id="btn-remove-visit">UNMARK</button>` : `<button class="btn-outline-sm" id="btn-close-log">DONE</button>`}
              </div>
            </div>
          </div>
        </div>
      `;

      sheet.querySelector('#menu-search-input')?.addEventListener('input', (e) => {
        menuQuery = e.target.value;
        renderMenuList();
      });
      sheet.querySelectorAll('#menu-sec-rail [data-sec]').forEach((b) => {
        b.addEventListener('click', () => {
          activeSection = b.dataset.sec;
          sheet.querySelectorAll('#menu-sec-rail [data-sec]').forEach((x) => {
            x.classList.toggle('is-active', x.dataset.sec === activeSection);
          });
          renderMenuList();
        });
      });
      renderMenuList();

      sheet.querySelector('#btn-close-sheet').addEventListener('click', closeSheet);
      sheet.querySelector('#btn-close-log')?.addEventListener('click', closeSheet);
      sheet.querySelector('#btn-sheet-save').addEventListener('click', () => { toggleSave(spot.id); render(); });
      sheet.querySelectorAll('[data-star]').forEach((b) => {
        b.addEventListener('click', () => {
          draftRating = Number(b.dataset.star);
          sheet.querySelectorAll('[data-star]').forEach((x) => x.classList.toggle('is-active', Number(x.dataset.star) === draftRating));
        });
      });
      sheet.querySelector('#btn-save-visit').addEventListener('click', () => {
        const note = sheet.querySelector('#log-note').value.trim();
        state.visitedMap = state.visitedMap || {};
        state.visitedMap[spot.id] = {
          rating: draftRating,
          note,
          visitedAt: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        };
        saveState();
        updateStats();
        renderGrid();
        showToast('Saved to your personal log');
        render();
      });
      sheet.querySelector('#btn-remove-visit')?.addEventListener('click', () => {
        delete state.visitedMap[spot.id];
        saveState();
        updateStats();
        renderGrid();
        showToast('Removed visited mark');
        render();
      });
    };

    backdrop.hidden = false;
    sheet.hidden = false;
    syncBodyLock();
    render();
  }

  function openAddSpotSheet() {
    const sheet = document.getElementById('detail-sheet');
    const backdrop = document.getElementById('sheet-backdrop');
    sheet.innerHTML = `
      <div class="sheet-top">
        <span class="mono-label">ADD PERSONAL DISCOVERY</span>
        <button class="mono-label" id="btn-close-add" style="color:var(--ink);font-weight:700;">CLOSE ✕</button>
      </div>
      <div class="sheet-scroll">
        <div class="sheet-body">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div>
              <label class="mono-label">City</label>
              <select id="add-city" class="field-select" style="margin-top:4px;">
                <option value="Harare">Harare</option>
                <option value="Bulawayo">Bulawayo</option>
                <option value="Victoria Falls">Victoria Falls</option>
                <option value="Mutare">Mutare</option>
                <option value="Gweru">Gweru</option>
                <option value="Masvingo">Masvingo</option>
              </select>
            </div>
            <div>
              <label class="mono-label">Price</label>
              <select id="add-price" class="field-select" style="margin-top:4px;">
                <option value="$">$</option>
                <option value="$$" selected>$$</option>
                <option value="$$$">$$$</option>
              </select>
            </div>
          </div>
          <div>
            <label class="mono-label">Restaurant Name</label>
            <input id="add-name" class="field-input" style="margin-top:4px;" placeholder="e.g. Secret Garden Braai" />
          </div>
          <div>
            <label class="mono-label">Suburb</label>
            <input id="add-suburb" class="field-input" style="margin-top:4px;" placeholder="e.g. Chisipite" />
          </div>
          <div>
            <label class="mono-label">Cuisine (comma separated)</label>
            <input id="add-cuisine" class="field-input" style="margin-top:4px;" placeholder="Grill, African" />
          </div>
          <div>
            <label class="mono-label">Personal Note</label>
            <textarea id="add-note" class="field-input" style="margin-top:4px;" rows="2" placeholder="Why you want to visit or what to order…"></textarea>
          </div>
          <button class="btn-accent" id="btn-save-new-spot">ADD TO MY GUIDE</button>
        </div>
      </div>
    `;
    backdrop.hidden = false;
    sheet.hidden = false;
    syncBodyLock();

    sheet.querySelector('#btn-close-add').addEventListener('click', closeSheet);
    sheet.querySelector('#btn-save-new-spot').addEventListener('click', () => {
      const name = sheet.querySelector('#add-name').value.trim();
      const city = sheet.querySelector('#add-city').value;
      const suburb = sheet.querySelector('#add-suburb').value.trim() || city;
      const cuisines = (sheet.querySelector('#add-cuisine').value || 'Casual').split(',').map((s) => s.trim()).filter(Boolean);
      if (!name) { showToast('Enter a restaurant name'); return; }
      const newSpot = {
        id: `custom-${Date.now()}`,
        name,
        city,
        suburb,
        cuisines,
        rating: 5.0,
        reviews: 0,
        priceLevel: sheet.querySelector('#add-price').value,
        image: city === 'Bulawayo' ? './assets/dine-veranda.jpg' : './assets/dine-courtyard.jpg',
        badge: 'PERSONAL PIN',
        menu: [],
        notes: sheet.querySelector('#add-note').value.trim()
      };
      state.customSpots = [newSpot, ...(state.customSpots || [])];
      state.savedIds = [newSpot.id, ...(state.savedIds || [])];
      saveState();
      closeSheet();
      renderAll();
      showToast(`Added ${name}`);
    });
  }

  function closeSheet() {
    document.getElementById('sheet-backdrop').hidden = true;
    document.getElementById('detail-sheet').hidden = true;
    syncBodyLock();
  }

  function resetFilters() {
    state.city = 'ALL';
    state.filter = 'ALL';
    state.search = '';
    document.getElementById('search-input').value = '';
    saveState();
    renderAll();
  }

  function renderAll() {
    updateStats();
    renderRails();
    renderGrid();
  }

  // Event listeners
  document.getElementById('btn-home').addEventListener('click', resetFilters);
  document.getElementById('btn-clear-filters').addEventListener('click', resetFilters);
  document.getElementById('btn-add-spot').addEventListener('click', openAddSpotSheet);
  document.getElementById('sheet-backdrop').addEventListener('click', closeSheet);
  document.getElementById('search-input').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderGrid();
  });
  document.getElementById('sort-select').addEventListener('change', (e) => {
    state.sort = e.target.value;
    saveState();
    renderGrid();
  });
  document.getElementById('btn-surprise').addEventListener('click', () => {
    const list = getFilteredSpots();
    if (list.length === 0) { showToast('No spots to pick from'); return; }
    const pick = list[Math.floor(Math.random() * list.length)];
    openSpotSheet(pick.id);
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  document.getElementById('search-input').value = state.search || '';
  document.getElementById('sort-select').value = state.sort || 'reviews';
  renderAll();
  initFirebase();
})();
