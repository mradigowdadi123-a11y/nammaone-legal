import { DEFAULT_FIREBASE_CONFIG } from './firebase-config.js';
import {
  SERVICE_CATEGORIES,
  BUSINESS_CATEGORIES,
  BENGALURU_LOCALITIES,
  TIME_SLOTS,
  COMMUNITY_CHANNELS,
  SAMPLE_PROVIDERS,
  SAMPLE_BUSINESSES,
  SAMPLE_POSTS,
  SAMPLE_CATALOG_ITEMS
} from './data.js';

const STORAGE_KEY = 'nammaone_webapp_state_v1';
const FB_CONFIG_KEY = 'nammaone_firebase_config_v1';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (m) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[m]));

const fmtInr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

function loadLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return null;
}

function defaultState() {
  return {
    dark: false,
    locality: 'Indiranagar',
    city: 'Bengaluru',
    gpsStatus: '',
    user: {
      userId: 'local_member',
      displayName: 'NammaOne Member',
      email: '',
      phone: '',
      address: '',
      photoUri: '',
      role: 'CUSTOMER',
      savedBusinessIds: []
    },
    roleProfiles: {
      customer: { name: '', photoUri: '', address: '', email: '', phone: '' },
      provider: {
        name: '', photoUri: '', address: '', email: '', phone: '',
        serviceType: 'Electrician', yearsOfExperience: '', serviceCharges: ''
      },
      business: {
        ownerName: '', photoUri: '', address: '', email: '', phone: '',
        businessName: '', businessType: 'Supermarket & Kirana', businessDetails: ''
      }
    },
    providers: structuredClone(SAMPLE_PROVIDERS),
    businesses: structuredClone(SAMPLE_BUSINESSES),
    posts: structuredClone(SAMPLE_POSTS),
    catalogItems: structuredClone(SAMPLE_CATALOG_ITEMS),
    bookings: [],
    reports: []
  };
}

let state = Object.assign(defaultState(), loadLocal() || {});
if (!state.roleProfiles) state.roleProfiles = defaultState().roleProfiles;
if (!Array.isArray(state.user.savedBusinessIds)) state.user.savedBusinessIds = [];

let route = 'home'; // home | services | catalog | community | bookings | profile | role_customer | role_provider | role_business | admin
let servicesTab = 'services'; // services | businesses
let servicesCategory = 'All';
let servicesQuery = '';
let homeQuery = '';
let catalogTab = 'browse'; // browse | mine
let catalogType = 'ALL'; // ALL | SERVICE | PRODUCT
let catalogCat = 'All';
let catalogQuery = '';
let communityChannel = 'ALL';
let bookingFilter = 'ALL';

// Firebase runtime handles
let fb = {
  connected: false,
  signedIn: false,
  isAdmin: false,
  auth: null,
  db: null,
  fns: null,
  unsubs: []
};

function saveLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('Could not save local state', e);
  }
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function getEffectiveFbConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(FB_CONFIG_KEY) || 'null');
    if (saved && saved.apiKey && saved.projectId) return saved;
  } catch {}
  return DEFAULT_FIREBASE_CONFIG;
}

function updateChrome() {
  document.body.classList.toggle('dark', Boolean(state.dark));
  document.getElementById('themeBtn').innerHTML = state.dark ? '&#9728;' : '&#127769;';
  document.getElementById('locLabel').textContent = state.locality;

  const badge = document.getElementById('syncBadge');
  if (fb.connected && fb.signedIn) {
    badge.textContent = 'Live Sync';
    badge.classList.add('live');
  } else if (fb.connected) {
    badge.textContent = 'Sign In';
    badge.classList.remove('live');
  } else {
    badge.textContent = 'Local Mode';
    badge.classList.remove('live');
  }

  document.getElementById('railAdminBtn').style.display = fb.isAdmin ? 'flex' : 'none';

  const navMap = {
    home: 'home',
    services: 'services',
    catalog: 'catalog',
    community: 'community',
    bookings: 'bookings',
    profile: 'profile',
    role_customer: 'profile',
    role_provider: 'profile',
    role_business: 'profile',
    admin: 'admin'
  };
  const activeKey = navMap[route] || 'home';
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === activeKey);
  });

  const titles = {
    home: 'Home',
    services: 'Services & Local Businesses',
    catalog: 'Catalog & PDF Export',
    community: 'Community Feed',
    bookings: 'Bookings & Enquiries',
    profile: 'Profile & Account Roles',
    role_customer: 'Customer Profile',
    role_provider: 'Service Provider Profile',
    role_business: 'Business Owner Profile',
    admin: 'Admin Dashboard'
  };
  document.getElementById('pageHeading').textContent = titles[route] || 'NammaOne';
}

function navigate(nextRoute, opts = {}) {
  route = nextRoute;
  if (opts.catalogTab) catalogTab = opts.catalogTab;
  if (opts.servicesTab) servicesTab = opts.servicesTab;
  if (opts.servicesQuery !== undefined) servicesQuery = opts.servicesQuery;
  updateChrome();
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- Firebase Integration (Optional Live Sync with Android App) ----------
async function initFirebase() {
  const cfg = getEffectiveFbConfig();
  if (!cfg.apiKey || !cfg.appId || !cfg.projectId) {
    updateChrome();
    return;
  }
  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js')
    ]);
    const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp({
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain || `${cfg.projectId}.firebaseapp.com`,
      projectId: cfg.projectId,
      storageBucket: cfg.storageBucket || `${cfg.projectId}.firebasestorage.app`,
      messagingSenderId: cfg.messagingSenderId || '',
      appId: cfg.appId
    });
    const auth = authMod.getAuth(app);
    const databaseId = cfg.databaseId || 'ai-studio-android-nammaone-564a0969-060d-43e7-8405-7e31bfdca50b';
    const db = fsMod.getFirestore(app, databaseId);

    fb.connected = true;
    fb.auth = auth;
    fb.db = db;
    fb.fns = { ...authMod, ...fsMod };

    authMod.onAuthStateChanged(auth, async (u) => {
      fb.unsubs.forEach((fn) => fn && fn());
      fb.unsubs = [];
      if (!u) {
        fb.signedIn = false;
        fb.isAdmin = false;
        updateChrome();
        render();
        return;
      }
      fb.signedIn = true;
      state.user.userId = u.uid;
      state.user.displayName = u.displayName || state.user.displayName;
      state.user.email = u.email || state.user.email;
      if (u.photoURL && !state.user.photoUri) state.user.photoUri = u.photoURL;
      saveLocal();

      // Check admin status safely
      try {
        const admSnap = await fsMod.getDoc(fsMod.doc(db, 'admins', u.uid));
        fb.isAdmin = admSnap.exists();
      } catch { fb.isAdmin = false; }

      attachFirestoreListeners(u.uid);
      updateChrome();
      render();
    });
    updateChrome();
  } catch (err) {
    console.error('Firebase init error:', err);
    showToast('Firebase connection failed. Check config.');
  }
}

function attachFirestoreListeners(uid) {
  const { doc, collection, query, where, onSnapshot } = fb.fns;
  const db = fb.db;

  const sub = (ref, cb) => {
    const u = onSnapshot(ref, cb, (err) => console.warn('Firestore listener:', err.message));
    fb.unsubs.push(u);
  };

  sub(doc(db, 'users', uid), (snap) => {
    if (snap.exists()) {
      const d = snap.data();
      state.user = {
        ...state.user,
        displayName: d.displayName || state.user.displayName,
        email: d.email || state.user.email,
        phone: d.phone || '',
        address: d.address || '',
        photoUri: d.photoUri || state.user.photoUri,
        role: d.role || 'CUSTOMER',
        savedBusinessIds: Array.isArray(d.savedBusinessIds) ? d.savedBusinessIds : []
      };
      if (d.locality) state.locality = d.locality;
      if (d.city) state.city = d.city;
      state.roleProfiles.customer = {
        name: state.user.displayName,
        photoUri: state.user.photoUri,
        address: state.user.address,
        email: state.user.email,
        phone: state.user.phone
      };
      saveLocal();
      updateChrome();
      if (['profile', 'role_customer'].includes(route)) render();
    }
  });

  sub(collection(db, 'service_providers'), (snap) => {
    const live = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const mine = live.find((p) => p.ownerId === uid);
    if (mine) {
      state.roleProfiles.provider = {
        id: mine.id,
        name: mine.ownerName || '',
        photoUri: mine.photoUri || '',
        address: mine.address || '',
        email: mine.contactEmail || '',
        phone: mine.contactPhone || '',
        serviceType: mine.category || 'Electrician',
        yearsOfExperience: mine.yearsOfExperience != null ? String(mine.yearsOfExperience) : '',
        serviceCharges: mine.priceEstimateInr != null ? String(mine.priceEstimateInr) : ''
      };
    }
    state.providers = [...live, ...SAMPLE_PROVIDERS];
    if (['home', 'services', 'role_provider', 'admin'].includes(route)) render();
  });

  sub(collection(db, 'businesses'), (snap) => {
    const live = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const mine = live.find((b) => b.ownerId === uid);
    if (mine) {
      state.roleProfiles.business = {
        id: mine.id,
        ownerName: mine.ownerName || '',
        photoUri: mine.photoUri || '',
        address: mine.address || '',
        email: mine.contactEmail || '',
        phone: mine.contactPhone || '',
        businessName: mine.name || '',
        businessType: mine.category || 'Supermarket & Kirana',
        businessDetails: mine.description || ''
      };
    }
    state.businesses = [...live, ...SAMPLE_BUSINESSES];
    if (['services', 'profile', 'role_business', 'admin'].includes(route)) render();
  });

  sub(collection(db, 'catalog_items'), (snap) => {
    const live = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.catalogItems = [...live, ...SAMPLE_CATALOG_ITEMS];
    if (['catalog', 'home', 'profile'].includes(route)) render();
  });

  sub(collection(db, 'community_posts'), (snap) => {
    const live = snap.docs.map((d) => ({ id: d.id, comments: [], ...d.data() }));
    state.posts = [...live, ...SAMPLE_POSTS];
    if (['community', 'profile', 'admin'].includes(route)) render();
  });

  sub(query(collection(db, 'bookings'), where('customerId', '==', uid)), (snap) => {
    const live = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.bookings = live;
    if (route === 'bookings') render();
  });
}

async function signInWithGoogle() {
  if (!fb.connected) {
    openFirebaseConfigModal();
    return;
  }
  try {
    const provider = new fb.fns.GoogleAuthProvider();
    await fb.fns.signInWithPopup(fb.auth, provider);
    showToast('Signed in with Google!');
  } catch (err) {
    showToast(err.message || 'Google Sign-In failed');
  }
}

async function signOutUser() {
  if (!fb.connected) return;
  await fb.fns.signOut(fb.auth);
  fb.signedIn = false;
  fb.isAdmin = false;
  showToast('Signed out');
  updateChrome();
  render();
}

async function upsertUserRemote(fields) {
  if (!fb.connected || !fb.signedIn) return;
  const { doc, setDoc, serverTimestamp } = fb.fns;
  await setDoc(doc(fb.db, 'users', state.user.userId), {
    userId: state.user.userId,
    displayName: state.user.displayName,
    email: state.user.email,
    role: state.user.role,
    locality: state.locality,
    city: state.city,
    updatedAt: serverTimestamp(),
    ...fields
  }, { merge: true });
}

// ---------- Modals ----------
function openModal(html) {
  document.getElementById('modalBox').innerHTML = html;
  document.getElementById('modalBackdrop').classList.add('open');
}
function closeModal() {
  document.getElementById('modalBackdrop').classList.remove('open');
}
document.getElementById('modalBackdrop').addEventListener('click', (e) => {
  if (e.target.id === 'modalBackdrop') closeModal();
});

function openLocationModal() {
  const buttons = BENGALURU_LOCALITIES.map((l) => `
    <button class="loc-btn ${state.locality === l.name ? 'active' : ''}" data-pick-loc="${esc(l.name)}">
      ${state.locality === l.name ? '&#10003; ' : ''}${esc(l.name)}
    </button>
  `).join('');

  openModal(`
    <div class="modal-hdr">
      <h3>Choose Your Neighbourhood</h3>
      <button class="icon-btn" id="closeModalBtn">&#10005;</button>
    </div>
    <p class="card-sub">Allow current GPS location to auto-detect your nearest Bengaluru neighbourhood, or choose manually.</p>
    <button class="btn btn-primary btn-block" id="useGpsBtn" style="margin:10px 0 6px;">&#128205; Use Current GPS Location</button>
    ${state.gpsStatus ? `<div class="card-sub" style="text-align:center;">${esc(state.gpsStatus)}</div>` : ''}
    <div class="loc-list">${buttons}</div>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('useGpsBtn').onclick = detectGpsLocality;
  document.querySelectorAll('[data-pick-loc]').forEach((b) => {
    b.onclick = async () => {
      state.locality = b.dataset.pickLoc;
      state.gpsStatus = '';
      saveLocal();
      await upsertUserRemote({ locality: state.locality, city: state.city }).catch(() => {});
      closeModal();
      updateChrome();
      render();
      showToast('Location set to ' + state.locality);
    };
  });
}

function detectGpsLocality() {
  if (!navigator.geolocation) {
    showToast('GPS not supported in this browser.');
    return;
  }
  state.gpsStatus = 'Detecting current location...';
  openLocationModal();
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude } = pos.coords;
      let nearest = BENGALURU_LOCALITIES[0];
      let best = Infinity;
      for (const loc of BENGALURU_LOCALITIES) {
        const d = Math.hypot(loc.lat - latitude, loc.lng - longitude);
        if (d < best) { best = d; nearest = loc; }
      }
      state.locality = nearest.name;
      state.gpsStatus = `GPS detected near ${nearest.name}`;
      saveLocal();
      await upsertUserRemote({ locality: state.locality, city: state.city }).catch(() => {});
      closeModal();
      updateChrome();
      render();
      showToast('GPS set to ' + nearest.name);
    },
    () => {
      state.gpsStatus = 'Location permission denied. Choose a neighbourhood below.';
      openLocationModal();
    }
  );
}

function openFirebaseConfigModal() {
  const cfg = getEffectiveFbConfig();
  openModal(`
    <div class="modal-hdr">
      <h3>Connect Firebase Cloud Sync</h3>
      <button class="icon-btn" id="closeModalBtn">&#10005;</button>
    </div>
    <p class="card-sub">Paste your Web SDK values from <strong>Firebase Console &rarr; Project Settings &rarr; Web apps</strong> to sync live with your Android app.</p>
    <form id="fbCfgForm">
      <div class="field"><label>API Key</label><input id="fbApiKey" value="${esc(cfg.apiKey)}" placeholder="AIza..." required /></div>
      <div class="field"><label>Project ID</label><input id="fbProjId" value="${esc(cfg.projectId)}" required /></div>
      <div class="field"><label>Auth Domain</label><input id="fbAuthDom" value="${esc(cfg.authDomain)}" required /></div>
      <div class="field"><label>App ID</label><input id="fbAppId" value="${esc(cfg.appId)}" placeholder="1:...:web:..." required /></div>
      <div class="field"><label>Firestore Database ID</label><input id="fbDbId" value="${esc(cfg.databaseId)}" required /></div>
      <div style="display:flex; gap:8px; margin-top:12px;">
        <button type="submit" class="btn btn-primary" style="flex:1;">Save &amp; Connect</button>
        <button type="button" class="btn btn-outline" id="fbResetBtn">Clear</button>
      </div>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('fbResetBtn').onclick = () => {
    localStorage.removeItem(FB_CONFIG_KEY);
    closeModal();
    showToast('Cleared custom Firebase config');
  };
  document.getElementById('fbCfgForm').onsubmit = (e) => {
    e.preventDefault();
    const next = {
      apiKey: document.getElementById('fbApiKey').value.trim(),
      projectId: document.getElementById('fbProjId').value.trim(),
      authDomain: document.getElementById('fbAuthDom').value.trim(),
      storageBucket: document.getElementById('fbProjId').value.trim() + '.firebasestorage.app',
      appId: document.getElementById('fbAppId').value.trim(),
      databaseId: document.getElementById('fbDbId').value.trim()
    };
    localStorage.setItem(FB_CONFIG_KEY, JSON.stringify(next));
    closeModal();
    initFirebase();
    showToast('Connecting to Firebase...');
  };
}

// ---------- PDF Catalog Export (Clean A4 Print Window) ----------
function exportCatalogPdf(items, title) {
  if (!items.length) {
    showToast('No items to export yet. Add items first!');
    return;
  }
  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) {
    showToast('Please allow popups to generate the PDF.');
    return;
  }
  const cardsHtml = items.map((it) => `
    <div class="pdf-card">
      <div class="pdf-top">
        <div>
          <span class="badge ${it.itemType === 'PRODUCT' ? 'prod' : 'serv'}">${esc(it.itemType)}</span>
          <span class="badge ${it.available ? 'ok' : 'no'}">${it.available ? 'AVAILABLE' : 'UNAVAILABLE'}</span>
          <span class="badge cat">${esc(it.category)}</span>
        </div>
        <div class="price">${fmtInr(it.priceInr)} <small>${esc(it.priceUnit || '')}</small></div>
      </div>
      <h3>${esc(it.title)}</h3>
      <div class="meta">${esc(it.listingName || it.ownerName)} &bull; ${esc(it.locality)}, ${esc(it.city || 'Bengaluru')}</div>
      <p>${esc(it.description || '')}</p>
      <div class="foot"><span>Provider: ${esc(it.ownerName)}</span><strong>Call: ${esc(it.contactPhone || 'N/A')}</strong></div>
    </div>
  `).join('');

  win.document.write(`<!DOCTYPE html><html><head><title>NammaOne - ${esc(title)}</title><style>
    body { font-family: Arial, sans-serif; margin: 0; padding: 0; color: #182422; }
    .hdr { background: #0b5d51; color: #fff; padding: 22px 28px; border-bottom: 4px solid #d96b27; display: flex; justify-content: space-between; align-items: center; }
    .hdr h1 { margin: 0; font-size: 22px; }
    .hdr p { margin: 4px 0 0; font-size: 12px; color: #dff2ef; }
    .wrap { padding: 20px 28px; }
    .pdf-card { border: 1px solid #d4e1df; border-left: 4px solid #0b5d51; border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; break-inside: avoid; }
    .pdf-top { display: flex; justify-content: space-between; align-items: center; }
    .badge { font-size: 9px; font-weight: 700; padding: 2px 7px; border-radius: 99px; margin-right: 4px; display: inline-block; }
    .serv { background: #e0f2f0; color: #0b5d51; } .prod { background: #fceee4; color: #d96b27; }
    .ok { background: #e3f5e8; color: #1f6b36; } .no { background: #fdeaea; color: #a62626; } .cat { background: #edf3f2; color: #546865; }
    .price { font-size: 16px; font-weight: 800; color: #0b5d51; } .price small { font-size: 10px; font-weight: 400; color: #546865; }
    h3 { margin: 8px 0 3px; font-size: 14px; } .meta { font-size: 11px; color: #546865; }
    p { font-size: 11.5px; margin: 6px 0 8px; }
    .foot { border-top: 1px solid #d4e1df; padding-top: 6px; display: flex; justify-content: space-between; font-size: 10.5px; color: #546865; }
    .foot strong { color: #0b5d51; }
    @page { size: A4; margin: 10mm; }
  </style></head><body>
    <div class="hdr">
      <div><h1>NAMMAONE</h1><p>${esc(title)} &bull; ${esc(state.locality)}, ${esc(state.city)}</p></div>
      <div style="text-align:right;font-size:11px;">${items.length} item(s)<br/>${new Date().toLocaleDateString()}</div>
    </div>
    <div class="wrap">${cardsHtml}</div>
    <script>window.onload = () => setTimeout(() => window.print(), 250);</script>
  </body></html>`);
  win.document.close();
}

// ---------- Views ----------
function renderHome(root) {
  const featured = state.providers.filter((p) => p.featured || p.verified).slice(0, 4);
  root.innerHTML = `
    <div class="hero-banner">
      <div>
        <h2>Namaskara, ${esc(state.user.displayName.split(' ')[0] || 'Neighbour')}!</h2>
        <p>Zero-commission neighbourhood services, trusted local shops, digital PDF catalogs, and community updates in <strong>${esc(state.locality)}, ${esc(state.city)}</strong>.</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-secondary" id="homeCatalogBtn">&#128230; Open Catalog</button>
        <button class="btn btn-outline" style="color:#fff;border-color:rgba(255,255,255,0.4);" id="homeGpsBtn">&#128205; Update Location</button>
      </div>
    </div>

    <div class="search-bar">
      <span>&#128269;</span>
      <input id="homeSearchInput" placeholder="Search electricians, plumbers, kirana, events..." value="${esc(homeQuery)}" />
      <button class="btn btn-primary btn-sm" id="homeSearchGo">Search</button>
    </div>

    <div class="section-hdr"><h3>Quick Categories</h3></div>
    <div class="quick-grid">
      <button class="quick-tile" data-qcat="Electrician"><span class="qt-ico">&#9889;</span>Electrician</button>
      <button class="quick-tile" data-qcat="Plumber"><span class="qt-ico">&#128295;</span>Plumber</button>
      <button class="quick-tile" data-qcat="AC Repair"><span class="qt-ico">&#10052;</span>AC Repair</button>
      <button class="quick-tile" data-qcat="Home Cleaning"><span class="qt-ico">&#129529;</span>Cleaning</button>
      <button class="quick-tile" data-qcat="Carpenter"><span class="qt-ico">&#128296;</span>Carpenter</button>
      <button class="quick-tile" data-qcat="Mechanic"><span class="qt-ico">&#128663;</span>Mechanic</button>
      <button class="quick-tile" id="quickBizTile"><span class="qt-ico">&#127978;</span>Local Shops</button>
      <button class="quick-tile" id="quickCatTile"><span class="qt-ico">&#128196;</span>Catalog PDF</button>
    </div>

    <div class="section-hdr">
      <h3>Featured Local Providers</h3>
      <button class="btn btn-outline btn-sm" id="seeAllSvcBtn">View All &rarr;</button>
    </div>
    <div class="card-grid">
      ${featured.map(providerCardHtml).join('')}
    </div>
  `;

  document.getElementById('homeCatalogBtn').onclick = () => navigate('catalog', { catalogTab: 'browse' });
  document.getElementById('homeGpsBtn').onclick = openLocationModal;
  document.getElementById('seeAllSvcBtn').onclick = () => navigate('services', { servicesTab: 'services' });
  document.getElementById('quickBizTile').onclick = () => navigate('services', { servicesTab: 'businesses' });
  document.getElementById('quickCatTile').onclick = () => navigate('catalog', { catalogTab: 'browse' });

  const doSearch = () => {
    homeQuery = document.getElementById('homeSearchInput').value.trim();
    servicesCategory = 'All';
    navigate('services', { servicesTab: 'services', servicesQuery: homeQuery });
  };
  document.getElementById('homeSearchGo').onclick = doSearch;
  document.getElementById('homeSearchInput').onkeydown = (e) => { if (e.key === 'Enter') doSearch(); };
  document.querySelectorAll('[data-qcat]').forEach((el) => {
    el.onclick = () => {
      servicesCategory = el.dataset.qcat;
      servicesQuery = '';
      navigate('services', { servicesTab: 'services' });
    };
  });
  bindProviderCardActions(root);
}

function providerCardHtml(p) {
  return `
    <div class="card card-accent">
      <div class="card-top">
        <div>
          <div class="pill-row">
            <span class="pill service">${esc(p.category)}</span>
            ${p.verified ? '<span class="pill ok">Verified</span>' : ''}
            ${p.featured ? '<span class="pill featured">Featured</span>' : ''}
          </div>
          <h4 class="card-title" style="margin-top:6px;">${esc(p.businessName)}</h4>
          <div class="card-sub">${esc(p.ownerName)} &bull; ${esc(p.locality)} &bull; &#9733; ${esc(p.rating || 4.8)} (${esc(p.reviewCount || 0)})</div>
        </div>
        <div class="card-price">${fmtInr(p.priceEstimateInr)}<small>${esc(p.priceUnit || 'per visit')}</small></div>
      </div>
      <div class="card-desc">${esc(p.description || '')}</div>
      <div class="card-sub">&#128337; ${esc(p.workingHours || '09:00 AM - 08:00 PM')}</div>
      <div class="card-actions">
        <button class="btn btn-primary btn-sm" data-book-id="${esc(p.id)}">&#128197; Book</button>
        <a class="btn btn-outline btn-sm" href="tel:${esc((p.contactPhone || '').replace(/\s+/g, ''))}">&#128222; Call</a>
      </div>
    </div>
  `;
}

function businessCardHtml(b) {
  const saved = state.user.savedBusinessIds.includes(b.id);
  return `
    <div class="card card-accent-orange">
      <div class="card-top">
        <div>
          <div class="pill-row">
            <span class="pill product">${esc(b.category)}</span>
            ${b.verified ? '<span class="pill ok">Verified</span>' : ''}
          </div>
          <h4 class="card-title" style="margin-top:6px;">${esc(b.name)}</h4>
          <div class="card-sub">${esc(b.locality)} &bull; &#128337; ${esc(b.workingHours)}</div>
        </div>
        <button class="icon-btn" data-save-biz="${esc(b.id)}" title="${saved ? 'Remove bookmark' : 'Save business'}">${saved ? '&#128278;' : '&#128279;'}</button>
      </div>
      <div class="card-desc">${esc(b.description || '')}</div>
      ${b.specialOffer ? `<div class="offer-box">&#127873; ${esc(b.specialOffer)}</div>` : ''}
      <div class="card-actions">
        <button class="btn btn-secondary btn-sm" data-enquire-id="${esc(b.id)}">&#128172; Enquire</button>
        <a class="btn btn-outline btn-sm" href="tel:${esc((b.contactPhone || '').replace(/\s+/g, ''))}">&#128222; Call</a>
      </div>
    </div>
  `;
}

function bindProviderCardActions(root) {
  root.querySelectorAll('[data-book-id]').forEach((btn) => {
    btn.onclick = () => {
      const p = state.providers.find((x) => x.id === btn.dataset.bookId);
      if (p) openBookingModal(p, 'BOOKING');
    };
  });
  root.querySelectorAll('[data-enquire-id]').forEach((btn) => {
    btn.onclick = () => {
      const b = state.businesses.find((x) => x.id === btn.dataset.enquireId);
      if (b) openBookingModal(b, 'ENQUIRY');
    };
  });
  root.querySelectorAll('[data-save-biz]').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.saveBiz;
      const set = new Set(state.user.savedBusinessIds);
      if (set.has(id)) { set.delete(id); showToast('Removed from Saved Businesses'); }
      else { set.add(id); showToast('Saved to Profile!'); }
      state.user.savedBusinessIds = [...set];
      saveLocal();
      await upsertUserRemote({ savedBusinessIds: state.user.savedBusinessIds }).catch(() => {});
      render();
    };
  });
}

function openBookingModal(target, type) {
  const isBiz = type === 'ENQUIRY';
  const name = isBiz ? target.name : target.businessName;
  const price = isBiz ? 0 : (target.priceEstimateInr || 0);
  const today = new Date().toISOString().slice(0, 10);
  openModal(`
    <div class="modal-hdr">
      <h3>${isBiz ? 'Send Enquiry' : 'Book Service'} — ${esc(name)}</h3>
      <button class="icon-btn" id="closeModalBtn">&#10005;</button>
    </div>
    <form id="bookingForm">
      <div class="field"><label>Preferred Date</label><input type="date" id="bkDate" value="${today}" required /></div>
      <div class="field"><label>Time Slot</label><select id="bkSlot">${TIME_SLOTS.map((s) => `<option>${esc(s)}</option>`).join('')}</select></div>
      <div class="field"><label>Your Address</label><input id="bkAddr" value="${esc(state.user.address || state.locality)}" required /></div>
      <div class="field"><label>${isBiz ? 'Enquiry Message' : 'Service Details / Notes'}</label><textarea id="bkNote" rows="3" placeholder="Describe what you need..." required></textarea></div>
      <button type="submit" class="btn btn-primary btn-block">${isBiz ? 'Send Enquiry' : `Confirm Booking (${fmtInr(price)} est.)`}</button>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('bookingForm').onsubmit = async (e) => {
    e.preventDefault();
    const record = {
      id: 'bk_' + Date.now(),
      customerId: state.user.userId,
      customerName: state.user.displayName,
      providerId: target.id,
      providerName: name,
      providerOwnerId: target.ownerId || '',
      category: target.category,
      serviceTitle: name,
      locality: state.locality,
      address: document.getElementById('bkAddr').value.trim(),
      scheduledDate: document.getElementById('bkDate').value,
      scheduledSlot: document.getElementById('bkSlot').value,
      notes: document.getElementById('bkNote').value.trim(),
      estimatedPriceInr: price,
      bookingType: type,
      status: 'PENDING',
      createdAt: new Date().toISOString()
    };
    if (fb.connected && fb.signedIn) {
      try {
        const { collection, addDoc, serverTimestamp } = fb.fns;
        const { id, createdAt, ...payload } = record;
        await addDoc(collection(fb.db, 'bookings'), { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      } catch (err) {
        showToast(err.message || 'Could not save booking');
        return;
      }
    } else {
      state.bookings.unshift(record);
      saveLocal();
    }
    closeModal();
    showToast(isBiz ? 'Enquiry sent!' : 'Booking confirmed!');
    navigate('bookings');
  };
}

function renderServices(root) {
  const cats = ['All', ...(servicesTab === 'services' ? SERVICE_CATEGORIES : BUSINESS_CATEGORIES)];
  const q = servicesQuery.toLowerCase();
  const list = servicesTab === 'services'
    ? state.providers.filter((p) =>
      (servicesCategory === 'All' || p.category === servicesCategory) &&
      (!q || `${p.businessName} ${p.ownerName} ${p.category} ${p.locality} ${p.description}`.toLowerCase().includes(q))
    )
    : state.businesses.filter((b) =>
      (servicesCategory === 'All' || b.category === servicesCategory) &&
      (!q || `${b.name} ${b.category} ${b.locality} ${b.description}`.toLowerCase().includes(q))
    );

  root.innerHTML = `
    <div class="tabs-bar">
      <button class="tab-seg ${servicesTab === 'services' ? 'active' : ''}" id="tabSvcBtn">Local Services (${state.providers.length})</button>
      <button class="tab-seg ${servicesTab === 'businesses' ? 'active' : ''}" id="tabBizBtn">Local Businesses (${state.businesses.length})</button>
    </div>

    <div class="search-bar">
      <span>&#128269;</span>
      <input id="svcSearchInput" placeholder="Search ${servicesTab === 'services' ? 'electricians, plumbers...' : 'shops, pharmacies, cafes...'}" value="${esc(servicesQuery)}" />
      <button class="btn btn-outline btn-sm" id="svcCatBtn">&#128230; Catalog</button>
    </div>

    <div class="chip-scroll">
      ${cats.map((c) => `<button class="chip ${servicesCategory === c ? 'active' : ''}" data-scat="${esc(c)}">${esc(c)}</button>`).join('')}
    </div>

    ${list.length ? `<div class="card-grid">${list.map(servicesTab === 'services' ? providerCardHtml : businessCardHtml).join('')}</div>`
      : `<div class="empty-state">No matching ${servicesTab} found. Try clearing your filter.</div>`}
  `;
  document.getElementById('tabSvcBtn').onclick = () => { servicesTab = 'services'; servicesCategory = 'All'; render(); };
  document.getElementById('tabBizBtn').onclick = () => { servicesTab = 'businesses'; servicesCategory = 'All'; render(); };
  document.getElementById('svcCatBtn').onclick = () => navigate('catalog', { catalogTab: 'browse' });
  document.getElementById('svcSearchInput').oninput = (e) => {
    servicesQuery = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const inp = document.getElementById('svcSearchInput');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  };
  root.querySelectorAll('[data-scat]').forEach((b) => { b.onclick = () => { servicesCategory = b.dataset.scat; render(); }; });
  bindProviderCardActions(root);
}

function renderCatalog(root) {
  const myItems = state.catalogItems.filter((it) => it.ownerId === state.user.userId);
  const q = catalogQuery.toLowerCase();
  const browseItems = state.catalogItems.filter((it) =>
    (catalogType === 'ALL' || it.itemType === catalogType) &&
    (catalogCat === 'All' || it.category === catalogCat) &&
    (!q || `${it.title} ${it.category} ${it.ownerName} ${it.description}`.toLowerCase().includes(q))
  );
  const cats = ['All', ...new Set(state.catalogItems.map((i) => i.category))];
  const shown = catalogTab === 'browse' ? browseItems : myItems;

  root.innerHTML = `
    <div class="tabs-bar">
      <button class="tab-seg ${catalogTab === 'browse' ? 'active' : ''}" id="catBrowseTab">Browse Catalog (${state.catalogItems.length})</button>
      <button class="tab-seg ${catalogTab === 'mine' ? 'active' : ''}" id="catMineTab">My Catalog (${myItems.length})</button>
    </div>

    <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between; margin-bottom:14px;">
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        ${catalogTab === 'browse' ? `
          <button class="chip ${catalogType === 'ALL' ? 'active' : ''}" data-ctype="ALL">All</button>
          <button class="chip ${catalogType === 'SERVICE' ? 'active' : ''}" data-ctype="SERVICE">Services</button>
          <button class="chip ${catalogType === 'PRODUCT' ? 'active' : ''}" data-ctype="PRODUCT">Products</button>
        ` : `<button class="btn btn-primary btn-sm" id="addCatItemBtn">+ Add Item</button>`}
      </div>
      <div style="display:flex; gap:8px;">
        <button class="btn btn-secondary btn-sm" id="exportPdfBtn">&#128196; Export PDF (${shown.length})</button>
      </div>
    </div>

    ${catalogTab === 'browse' ? `
      <div class="search-bar">
        <span>&#128269;</span>
        <input id="catSearchInp" placeholder="Search catalog services & products..." value="${esc(catalogQuery)}" />
      </div>
      <div class="chip-scroll">
        ${cats.map((c) => `<button class="chip ${catalogCat === c ? 'active' : ''}" data-ccat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
    ` : ''}

    ${shown.length ? `
      <div class="card-grid">
        ${shown.map((it) => `
          <div class="card ${it.itemType === 'PRODUCT' ? 'card-accent-orange' : 'card-accent'}">
            ${it.photoUri ? `<img class="cat-thumb" src="${esc(it.photoUri)}" alt="${esc(it.title)}" />` : ''}
            <div class="card-top">
              <div>
                <div class="pill-row">
                  <span class="pill ${it.itemType === 'PRODUCT' ? 'product' : 'service'}">${esc(it.itemType)}</span>
                  <span class="pill ${it.available ? 'ok' : 'bad'}">${it.available ? 'Available' : 'Unavailable'}</span>
                  <span class="pill">${esc(it.category)}</span>
                </div>
                <h4 class="card-title" style="margin-top:6px;">${esc(it.title)}</h4>
                <div class="card-sub">${esc(it.listingName || it.ownerName)} &bull; ${esc(it.locality)}</div>
              </div>
              <div class="card-price">${fmtInr(it.priceInr)}<small>${esc(it.priceUnit || '')}</small></div>
            </div>
            <div class="card-desc">${esc(it.description || '')}</div>
            <div class="card-actions">
              ${catalogTab === 'mine' ? `
                <button class="btn btn-outline btn-sm" data-edit-cat="${esc(it.id)}">Edit</button>
                <button class="btn btn-outline btn-sm" data-toggle-cat="${esc(it.id)}">${it.available ? 'Mark Unavailable' : 'Mark Available'}</button>
                <button class="btn btn-danger btn-sm" data-del-cat="${esc(it.id)}">Delete</button>
              ` : `
                <a class="btn btn-primary btn-sm" href="tel:${esc((it.contactPhone || '').replace(/\s+/g, ''))}">&#128222; Call Seller</a>
              `}
            </div>
          </div>
        `).join('')}
      </div>
    ` : `<div class="empty-state">${catalogTab === 'mine' ? 'Your catalog is empty. Click <strong>+ Add Item</strong> to publish your first service or product.' : 'No catalog items match your search.'}</div>`}
  `;

  document.getElementById('catBrowseTab').onclick = () => { catalogTab = 'browse'; render(); };
  document.getElementById('catMineTab').onclick = () => { catalogTab = 'mine'; render(); };
  document.getElementById('exportPdfBtn').onclick = () => exportCatalogPdf(shown, catalogTab === 'mine' ? 'My Catalog' : 'NammaOne Local Catalog');
  const addBtn = document.getElementById('addCatItemBtn');
  if (addBtn) addBtn.onclick = () => openCatalogEditor(null);

  const searchInp = document.getElementById('catSearchInp');
  if (searchInp) {
    searchInp.oninput = (e) => {
      catalogQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = document.getElementById('catSearchInp');
      if (el) { el.focus(); el.setSelectionRange(pos, pos); }
    };
  }
  root.querySelectorAll('[data-ctype]').forEach((b) => { b.onclick = () => { catalogType = b.dataset.ctype; render(); }; });
  root.querySelectorAll('[data-ccat]').forEach((b) => { b.onclick = () => { catalogCat = b.dataset.ccat; render(); }; });
  root.querySelectorAll('[data-edit-cat]').forEach((b) => {
    b.onclick = () => {
      const it = state.catalogItems.find((x) => x.id === b.dataset.editCat);
      if (it) openCatalogEditor(it);
    };
  });
  root.querySelectorAll('[data-toggle-cat]').forEach((b) => {
    b.onclick = async () => {
      const it = state.catalogItems.find((x) => x.id === b.dataset.toggleCat);
      if (!it) return;
      it.available = !it.available;
      if (fb.connected && fb.signedIn && !it.demoSample) {
        const { doc, updateDoc, serverTimestamp } = fb.fns;
        await updateDoc(doc(fb.db, 'catalog_items', it.id), { available: it.available, updatedAt: serverTimestamp() });
      } else { saveLocal(); }
      render();
      showToast(it.available ? 'Marked Available' : 'Marked Unavailable');
    };
  });
  root.querySelectorAll('[data-del-cat]').forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.delCat;
      if (!confirm('Delete this catalog item?')) return;
      if (fb.connected && fb.signedIn) {
        const { doc, deleteDoc } = fb.fns;
        await deleteDoc(doc(fb.db, 'catalog_items', id));
      } else {
        state.catalogItems = state.catalogItems.filter((x) => x.id !== id);
        saveLocal();
      }
      render();
      showToast('Item deleted');
    };
  });
}

function openCatalogEditor(existing) {
  let photoData = existing?.photoUri || '';
  const allCats = [...SERVICE_CATEGORIES, ...BUSINESS_CATEGORIES];
  openModal(`
    <div class="modal-hdr">
      <h3>${existing ? 'Edit Catalog Item' : 'Add Catalog Item'}</h3>
      <button class="icon-btn" id="closeModalBtn">&#10005;</button>
    </div>
    <form id="catForm">
      <div class="field"><label>Type</label><select id="cfType"><option value="SERVICE" ${existing?.itemType !== 'PRODUCT' ? 'selected' : ''}>Service</option><option value="PRODUCT" ${existing?.itemType === 'PRODUCT' ? 'selected' : ''}>Product</option></select></div>
      <div class="field"><label>Title</label><input id="cfTitle" value="${esc(existing?.title || '')}" placeholder="e.g., Ceiling Fan Installation" required /></div>
      <div class="field"><label>Category</label><select id="cfCat">${allCats.map((c) => `<option ${existing?.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="form-grid">
        <div class="field"><label>Price (₹)</label><input type="number" id="cfPrice" value="${esc(existing?.priceInr ?? '')}" min="0" required /></div>
        <div class="field"><label>Unit</label><input id="cfUnit" value="${esc(existing?.priceUnit || 'per visit')}" placeholder="per visit / per pack" /></div>
      </div>
      <div class="field"><label>Contact Phone</label><input id="cfPhone" value="${esc(existing?.contactPhone || state.user.phone)}" placeholder="+91 98..." /></div>
      <div class="field"><label>Description</label><textarea id="cfDesc" rows="3">${esc(existing?.description || '')}</textarea></div>
      <div class="field"><label>Optional Photo</label><input type="file" id="cfPhoto" accept="image/*" /></div>
      <button type="submit" class="btn btn-primary btn-block">${existing ? 'Update Item' : 'Save to My Catalog'}</button>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('cfPhoto').onchange = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { photoData = String(reader.result || ''); };
    reader.readAsDataURL(f);
  };
  document.getElementById('catForm').onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      ownerId: state.user.userId,
      ownerName: state.user.displayName,
      itemType: document.getElementById('cfType').value,
      title: document.getElementById('cfTitle').value.trim(),
      category: document.getElementById('cfCat').value,
      priceInr: Number(document.getElementById('cfPrice').value || 0),
      priceUnit: document.getElementById('cfUnit').value.trim() || 'per item',
      contactPhone: document.getElementById('cfPhone').value.trim(),
      description: document.getElementById('cfDesc').value.trim(),
      photoUri: photoData,
      locality: state.locality,
      city: state.city,
      available: existing ? existing.available : true
    };
    if (fb.connected && fb.signedIn) {
      const { collection, addDoc, doc, updateDoc, serverTimestamp } = fb.fns;
      if (existing) {
        await updateDoc(doc(fb.db, 'catalog_items', existing.id), { ...payload, updatedAt: serverTimestamp() });
      } else {
        await addDoc(collection(fb.db, 'catalog_items'), { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      }
    } else {
      if (existing) {
        const idx = state.catalogItems.findIndex((x) => x.id === existing.id);
        if (idx >= 0) state.catalogItems[idx] = { ...existing, ...payload };
      } else {
        state.catalogItems.unshift({ id: 'cat_' + Date.now(), ...payload });
      }
      saveLocal();
    }
    closeModal();
    render();
    showToast(existing ? 'Catalog item updated!' : 'Added to My Catalog!');
  };
}

function renderCommunity(root) {
  const list = state.posts.filter((p) => communityChannel === 'ALL' || p.category === communityChannel);
  root.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:12px;">
      <h3 style="margin:0;">Neighbourhood Updates (${list.length})</h3>
      <button class="btn btn-primary btn-sm" id="newPostBtn">+ New Post</button>
    </div>
    <div class="chip-scroll">
      ${COMMUNITY_CHANNELS.map((c) => `<button class="chip ${communityChannel === c.key ? 'active' : ''}" data-cchan="${esc(c.key)}">${esc(c.label)}</button>`).join('')}
    </div>
    <div class="card-grid">
      ${list.map((p) => `
        <div class="card">
          <div class="card-top">
            <div>
              <span class="pill info">${esc(p.category.replace('_', ' '))}</span>
              <h4 class="card-title" style="margin-top:6px;">${esc(p.title)}</h4>
              <div class="card-sub">${esc(p.authorName)} &bull; ${esc(p.locality)}</div>
            </div>
          </div>
          <div class="card-desc">${esc(p.content)}</div>
          <div class="card-actions">
            <button class="btn btn-outline btn-sm" data-like-post="${esc(p.id)}">&#128077; ${Number(p.likesCount || 0)}</button>
            <button class="btn btn-outline btn-sm" data-comment-post="${esc(p.id)}">&#128172; ${Number(p.commentsCount || p.comments?.length || 0)}</button>
            <button class="btn btn-outline btn-sm" data-report-post="${esc(p.id)}">&#128681; Report</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
  root.querySelectorAll('[data-cchan]').forEach((b) => { b.onclick = () => { communityChannel = b.dataset.cchan; render(); }; });
  document.getElementById('newPostBtn').onclick = () => {
    openModal(`
      <div class="modal-hdr"><h3>Create Community Post</h3><button class="icon-btn" id="closeModalBtn">&#10005;</button></div>
      <form id="postForm">
        <div class="field"><label>Channel</label><select id="pfChan">${COMMUNITY_CHANNELS.filter((c) => c.key !== 'ALL').map((c) => `<option value="${esc(c.key)}">${esc(c.label)}</option>`).join('')}</select></div>
        <div class="field"><label>Title</label><input id="pfTitle" placeholder="Short headline..." required /></div>
        <div class="field"><label>Details</label><textarea id="pfBody" rows="4" placeholder="Share news, events, jobs, help needed..." required></textarea></div>
        <button type="submit" class="btn btn-primary btn-block">Publish Post</button>
      </form>
    `);
    document.getElementById('closeModalBtn').onclick = closeModal;
    document.getElementById('postForm').onsubmit = async (e) => {
      e.preventDefault();
      const post = {
        authorId: state.user.userId,
        authorName: state.user.displayName,
        authorRole: `Resident • ${state.locality}`,
        category: document.getElementById('pfChan').value,
        locality: state.locality,
        city: state.city,
        title: document.getElementById('pfTitle').value.trim(),
        content: document.getElementById('pfBody').value.trim(),
        likesCount: 0,
        commentsCount: 0,
        moderationStatus: 'ACTIVE',
        comments: []
      };
      if (fb.connected && fb.signedIn) {
        const { collection, addDoc, serverTimestamp } = fb.fns;
        const { comments, ...payload } = post;
        await addDoc(collection(fb.db, 'community_posts'), { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      } else {
        state.posts.unshift({ id: 'post_' + Date.now(), ...post });
        saveLocal();
      }
      closeModal();
      render();
      showToast('Post published!');
    };
  };
  root.querySelectorAll('[data-like-post]').forEach((b) => {
    b.onclick = () => {
      const p = state.posts.find((x) => x.id === b.dataset.likePost);
      if (p) { p.likesCount = Number(p.likesCount || 0) + 1; saveLocal(); render(); }
    };
  });
  root.querySelectorAll('[data-comment-post]').forEach((b) => {
    b.onclick = () => {
      const p = state.posts.find((x) => x.id === b.dataset.commentPost);
      if (!p) return;
      p.comments = p.comments || [];
      openModal(`
        <div class="modal-hdr"><h3>Comments</h3><button class="icon-btn" id="closeModalBtn">&#10005;</button></div>
        <div style="max-height:240px;overflow-y:auto;margin-bottom:12px;">
          ${p.comments.length ? p.comments.map((c) => `<div style="padding:8px 10px;border-bottom:1px solid var(--border);"><strong>${esc(c.authorName)}</strong><div class="card-sub">${esc(c.text)}</div></div>`).join('') : '<p class="card-sub">No comments yet.</p>'}
        </div>
        <form id="cmtForm" style="display:flex;gap:8px;">
          <input id="cmtInput" style="flex:1;padding:9px 11px;border:1px solid var(--border);border-radius:10px;background:var(--bg);color:var(--text);" placeholder="Write a comment..." required />
          <button class="btn btn-primary btn-sm" type="submit">Send</button>
        </form>
      `);
      document.getElementById('closeModalBtn').onclick = closeModal;
      document.getElementById('cmtForm').onsubmit = (e) => {
        e.preventDefault();
        p.comments.push({ id: 'c_' + Date.now(), authorName: state.user.displayName, text: document.getElementById('cmtInput').value.trim() });
        p.commentsCount = (p.commentsCount || 0) + 1;
        saveLocal();
        closeModal();
        render();
        showToast('Comment added!');
      };
    };
  });
  root.querySelectorAll('[data-report-post]').forEach((b) => {
    b.onclick = () => {
      state.reports.push({ id: 'rep_' + Date.now(), postId: b.dataset.reportPost, status: 'OPEN' });
      saveLocal();
      showToast('Post reported for Admin review.');
    };
  });
}

function renderBookings(root) {
  const filters = ['ALL', 'PENDING', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
  const list = state.bookings.filter((b) => bookingFilter === 'ALL' || b.status === bookingFilter);
  root.innerHTML = `
    <div class="chip-scroll">
      ${filters.map((f) => `<button class="chip ${bookingFilter === f ? 'active' : ''}" data-bflt="${esc(f)}">${esc(f.replace('_', ' '))}</button>`).join('')}
    </div>
    ${list.length ? `
      <div class="card-grid">
        ${list.map((b) => `
          <div class="card card-accent">
            <div class="card-top">
              <div>
                <div class="pill-row">
                  <span class="pill ${b.bookingType === 'ENQUIRY' ? 'product' : 'service'}">${esc(b.bookingType)}</span>
                  <span class="pill ${b.status === 'COMPLETED' ? 'ok' : b.status === 'CANCELLED' ? 'bad' : 'info'}">${esc(b.status.replace('_', ' '))}</span>
                </div>
                <h4 class="card-title" style="margin-top:6px;">${esc(b.providerName)}</h4>
                <div class="card-sub">${esc(b.scheduledDate)} &bull; ${esc(b.scheduledSlot)} &bull; ${esc(b.locality)}</div>
              </div>
              ${b.estimatedPriceInr ? `<div class="card-price">${fmtInr(b.estimatedPriceInr)}</div>` : ''}
            </div>
            <div class="card-desc">${esc(b.notes || '')}</div>
            ${b.status === 'PENDING' ? `<div class="card-actions"><button class="btn btn-danger btn-sm" data-cancel-bk="${esc(b.id)}">Cancel</button></div>` : ''}
          </div>
        `).join('')}
      </div>
    ` : `<div class="empty-state">No bookings or enquiries yet. Open <strong>Services &amp; Shops</strong> to book your first service.</div>`}
  `;
  root.querySelectorAll('[data-bflt]').forEach((b) => { b.onclick = () => { bookingFilter = b.dataset.bflt; render(); }; });
  root.querySelectorAll('[data-cancel-bk]').forEach((b) => {
    b.onclick = async () => {
      const bk = state.bookings.find((x) => x.id === b.dataset.cancelBk);
      if (!bk) return;
      bk.status = 'CANCELLED';
      if (fb.connected && fb.signedIn) {
        const { doc, updateDoc, serverTimestamp } = fb.fns;
        await updateDoc(doc(fb.db, 'bookings', bk.id), { status: 'CANCELLED', updatedAt: serverTimestamp() });
      } else { saveLocal(); }
      render();
      showToast('Booking cancelled');
    };
  });
}

function renderProfile(root) {
  const myCatalogCount = state.catalogItems.filter((i) => i.ownerId === state.user.userId).length;
  const savedBiz = state.businesses.filter((b) => state.user.savedBusinessIds.includes(b.id));
  const myPosts = state.posts.filter((p) => p.authorId === state.user.userId);
  const initials = (state.user.displayName || 'N').trim().charAt(0).toUpperCase();

  root.innerHTML = `
    <div class="card" style="background:linear-gradient(120deg, var(--primary-soft), var(--surface)); margin-bottom:14px;">
      <div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
        ${state.user.photoUri ? `<img class="avatar" src="${esc(state.user.photoUri)}" alt="Profile" />` : `<div class="avatar">${esc(initials)}</div>`}
        <div style="flex:1; min-width:160px;">
          <h3 style="margin:0;">${esc(state.user.displayName)}</h3>
          <div class="card-sub">${esc(state.user.role.replace('_', ' '))} &bull; ${esc(state.locality)}</div>
          ${state.user.email ? `<div class="card-sub">${esc(state.user.email)}</div>` : ''}
        </div>
        <button class="btn btn-primary btn-sm" id="editMainProfileBtn">&#9998; Edit Profile</button>
      </div>
    </div>

    <div class="section-hdr"><h3>Account Role (Separate Pages)</h3></div>
    <button class="role-card ${state.user.role === 'CUSTOMER' ? 'active' : ''}" id="openCustomerRole">
      <div class="rc-ico">&#128100;</div>
      <div class="rc-body"><strong>Customer</strong><span>Name, Photo, Address, Email ID, Contact Number</span></div>
      <span>&rarr;</span>
    </button>
    <button class="role-card ${state.user.role === 'SERVICE_PROVIDER' ? 'active' : ''}" id="openProviderRole">
      <div class="rc-ico">&#128295;</div>
      <div class="rc-body"><strong>Service Provider</strong><span>Service type, years of experience, charges &amp; My Catalog</span></div>
      <span>&rarr;</span>
    </button>
    <button class="role-card ${state.user.role === 'BUSINESS_OWNER' ? 'active' : ''}" id="openBusinessRole">
      <div class="rc-ico">&#127978;</div>
      <div class="rc-body"><strong>Business Owner</strong><span>Business name, type, details &amp; My Catalog</span></div>
      <span>&rarr;</span>
    </button>

    <button class="role-card" id="openProfileCatalog" style="margin-top:12px;">
      <div class="rc-ico">&#128230;</div>
      <div class="rc-body"><strong>Catalog (Services &amp; Products)</strong><span>${myCatalogCount} item(s) in your catalog &bull; Add items &amp; export PDF</span></div>
      <span>&rarr;</span>
    </button>

    <div class="card-grid" style="margin-top:12px;">
      <div class="card">
        <h4 class="card-title">&#128278; Saved Businesses (${savedBiz.length})</h4>
        <div class="card-sub">${savedBiz.length ? savedBiz.map((b) => esc(b.name)).join(' &bull; ') : 'Bookmark neighbourhood shops from Services & Shops.'}</div>
      </div>
      <div class="card">
        <h4 class="card-title">&#128221; My Community Posts (${myPosts.length})</h4>
        <div class="card-sub">${myPosts.length ? myPosts.map((p) => esc(p.title)).join(' &bull; ') : 'Posts you publish in Community appear here.'}</div>
      </div>
    </div>

    <div class="card" style="margin-top:14px;">
      <h4 class="card-title">Firebase Account &amp; Cloud Sync</h4>
      <div class="card-sub">${fb.connected && fb.signedIn ? 'Connected to live Cloud Firestore (same database as your Android app).' : fb.connected ? 'Firebase configured. Sign in with Google to sync your live data.' : 'Running in Local Mode. Connect your Firebase Web config to enable real Google Sign-In & live sync.'}</div>
      <div class="card-actions">
        ${fb.connected && fb.signedIn
          ? `<button class="btn btn-outline btn-sm" id="signOutBtn">Sign Out</button>`
          : `<button class="btn btn-primary btn-sm" id="googleSignInBtn">Sign in with Google</button>`}
        <button class="btn btn-outline btn-sm" id="cfgFbBtn">&#9881; Configure Firebase</button>
      </div>
    </div>
  `;

  document.getElementById('editMainProfileBtn').onclick = openEditMainProfileModal;
  document.getElementById('openCustomerRole').onclick = () => navigate('role_customer');
  document.getElementById('openProviderRole').onclick = () => navigate('role_provider');
  document.getElementById('openBusinessRole').onclick = () => navigate('role_business');
  document.getElementById('openProfileCatalog').onclick = () => navigate('catalog', { catalogTab: 'mine' });
  document.getElementById('cfgFbBtn').onclick = openFirebaseConfigModal;
  const gBtn = document.getElementById('googleSignInBtn');
  if (gBtn) gBtn.onclick = signInWithGoogle;
  const sOut = document.getElementById('signOutBtn');
  if (sOut) sOut.onclick = signOutUser;
}

function openEditMainProfileModal() {
  let photo = state.user.photoUri || '';
  openModal(`
    <div class="modal-hdr"><h3>Edit Profile</h3><button class="icon-btn" id="closeModalBtn">&#10005;</button></div>
    <form id="editProfForm">
      <div class="field"><label>Full Name</label><input id="epName" value="${esc(state.user.displayName)}" required /></div>
      <div class="field"><label>Email ID</label><input type="email" id="epEmail" value="${esc(state.user.email)}" /></div>
      <div class="field"><label>Contact Number</label><input id="epPhone" value="${esc(state.user.phone)}" /></div>
      <div class="field"><label>Address</label><input id="epAddr" value="${esc(state.user.address)}" /></div>
      <div class="field"><label>Profile Photo</label><input type="file" id="epPhoto" accept="image/*" /></div>
      <button type="submit" class="btn btn-primary btn-block">Save / Update Profile</button>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('epPhoto').onchange = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { photo = String(r.result || ''); };
    r.readAsDataURL(f);
  };
  document.getElementById('editProfForm').onsubmit = async (e) => {
    e.preventDefault();
    state.user.displayName = document.getElementById('epName').value.trim();
    state.user.email = document.getElementById('epEmail').value.trim();
    state.user.phone = document.getElementById('epPhone').value.trim();
    state.user.address = document.getElementById('epAddr').value.trim();
    state.user.photoUri = photo;
    saveLocal();
    await upsertUserRemote({
      displayName: state.user.displayName,
      email: state.user.email,
      phone: state.user.phone,
      address: state.user.address,
      photoUri: photo
    }).catch((err) => showToast(err.message));
    closeModal();
    render();
    showToast('Profile updated!');
  };
}

function renderRoleCustomer(root) {
  const d = state.roleProfiles.customer;
  let photo = d.photoUri || state.user.photoUri || '';
  root.innerHTML = `
    <button class="btn btn-outline btn-sm" id="backProf" style="margin-bottom:14px;">&larr; Back to Profile</button>
    <div class="form-card">
      <h2 style="margin-top:0;">Customer Account Details</h2>
      <form id="custRoleForm">
        <div class="form-grid">
          <div class="field"><label>Name *</label><input id="crName" value="${esc(d.name || state.user.displayName)}" required /></div>
          <div class="field"><label>Contact Number *</label><input id="crPhone" value="${esc(d.phone || state.user.phone)}" required /></div>
          <div class="field"><label>Email ID *</label><input type="email" id="crEmail" value="${esc(d.email || state.user.email)}" required /></div>
          <div class="field"><label>Profile Photo</label><input type="file" id="crPhoto" accept="image/*" /></div>
          <div class="field form-full"><label>Address *</label><textarea id="crAddr" rows="3" required>${esc(d.address || state.user.address)}</textarea></div>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Save / Update Customer Profile</button>
      </form>
    </div>
  `;
  document.getElementById('backProf').onclick = () => navigate('profile');
  document.getElementById('crPhoto').onchange = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { photo = String(r.result || ''); };
    r.readAsDataURL(f);
  };
  document.getElementById('custRoleForm').onsubmit = async (e) => {
    e.preventDefault();
    const rec = {
      name: document.getElementById('crName').value.trim(),
      phone: document.getElementById('crPhone').value.trim(),
      email: document.getElementById('crEmail').value.trim(),
      address: document.getElementById('crAddr').value.trim(),
      photoUri: photo
    };
    state.roleProfiles.customer = rec;
    state.user = { ...state.user, role: 'CUSTOMER', displayName: rec.name, phone: rec.phone, email: rec.email, address: rec.address, photoUri: photo };
    saveLocal();
    await upsertUserRemote({ role: 'CUSTOMER', displayName: rec.name, phone: rec.phone, email: rec.email, address: rec.address, photoUri: photo }).catch(() => {});
    showToast('Customer profile saved!');
    navigate('profile');
  };
}

function renderRoleProvider(root) {
  const d = state.roleProfiles.provider;
  let photo = d.photoUri || state.user.photoUri || '';
  root.innerHTML = `
    <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
      <button class="btn btn-outline btn-sm" id="backProf">&larr; Back to Profile</button>
      <button class="btn btn-secondary btn-sm" id="goMyCat">&#128230; Manage My Catalog</button>
    </div>
    <div class="form-card">
      <h2 style="margin-top:0;">Service Provider Details</h2>
      <form id="provRoleForm">
        <div class="form-grid">
          <div class="field"><label>Name *</label><input id="prName" value="${esc(d.name || state.user.displayName)}" required /></div>
          <div class="field"><label>Contact Number *</label><input id="prPhone" value="${esc(d.phone || state.user.phone)}" required /></div>
          <div class="field"><label>Email ID *</label><input type="email" id="prEmail" value="${esc(d.email || state.user.email)}" required /></div>
          <div class="field"><label>Profile Photo</label><input type="file" id="prPhoto" accept="image/*" /></div>
          <div class="field"><label>Type of Service Provider *</label><select id="prType">${SERVICE_CATEGORIES.map((c) => `<option ${d.serviceType === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
          <div class="field"><label>Years of Experience *</label><input type="number" min="0" id="prExp" value="${esc(d.yearsOfExperience)}" required /></div>
          <div class="field"><label>Service Charges (₹) *</label><input type="number" min="0" id="prCharges" value="${esc(d.serviceCharges)}" required /></div>
          <div class="field form-full"><label>Address *</label><textarea id="prAddr" rows="3" required>${esc(d.address || state.user.address)}</textarea></div>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Save / Update Service Provider</button>
      </form>
    </div>
  `;
  document.getElementById('backProf').onclick = () => navigate('profile');
  document.getElementById('goMyCat').onclick = () => navigate('catalog', { catalogTab: 'mine' });
  document.getElementById('prPhoto').onchange = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { photo = String(r.result || ''); };
    r.readAsDataURL(f);
  };
  document.getElementById('provRoleForm').onsubmit = async (e) => {
    e.preventDefault();
    const rec = {
      name: document.getElementById('prName').value.trim(),
      phone: document.getElementById('prPhone').value.trim(),
      email: document.getElementById('prEmail').value.trim(),
      serviceType: document.getElementById('prType').value,
      yearsOfExperience: document.getElementById('prExp').value.trim(),
      serviceCharges: document.getElementById('prCharges').value.trim(),
      address: document.getElementById('prAddr').value.trim(),
      photoUri: photo
    };
    state.roleProfiles.provider = { ...d, ...rec };
    state.user = { ...state.user, role: 'SERVICE_PROVIDER', displayName: rec.name, phone: rec.phone, email: rec.email, address: rec.address, photoUri: photo };
    saveLocal();
    await upsertUserRemote({ role: 'SERVICE_PROVIDER', displayName: rec.name, phone: rec.phone, email: rec.email, address: rec.address, photoUri: photo }).catch(() => {});
    if (fb.connected && fb.signedIn) {
      const { collection, addDoc, doc, updateDoc, serverTimestamp } = fb.fns;
      const payload = {
        ownerId: state.user.userId, ownerName: rec.name, businessName: `${rec.name} (${rec.serviceType})`,
        category: rec.serviceType, locality: state.locality, city: state.city, address: rec.address,
        contactPhone: rec.phone, contactEmail: rec.email, photoUri: photo,
        yearsOfExperience: Number(rec.yearsOfExperience || 0), priceEstimateInr: Number(rec.serviceCharges || 0),
        priceUnit: 'per visit', available: true, approvalStatus: 'APPROVED', subscriptionPlan: 'BASIC'
      };
      if (d.id) await updateDoc(doc(fb.db, 'service_providers', d.id), { ...payload, updatedAt: serverTimestamp() });
      else await addDoc(collection(fb.db, 'service_providers'), { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
    showToast('Service Provider profile saved!');
    navigate('profile');
  };
}

function renderRoleBusiness(root) {
  const d = state.roleProfiles.business;
  let photo = d.photoUri || state.user.photoUri || '';
  root.innerHTML = `
    <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
      <button class="btn btn-outline btn-sm" id="backProf">&larr; Back to Profile</button>
      <button class="btn btn-secondary btn-sm" id="goMyCat">&#128230; Manage My Catalog</button>
    </div>
    <div class="form-card">
      <h2 style="margin-top:0;">Business Owner Details</h2>
      <form id="bizRoleForm">
        <div class="form-grid">
          <div class="field"><label>Business Owner Name *</label><input id="brOwner" value="${esc(d.ownerName || state.user.displayName)}" required /></div>
          <div class="field"><label>Contact Number *</label><input id="brPhone" value="${esc(d.phone || state.user.phone)}" required /></div>
          <div class="field"><label>Email ID *</label><input type="email" id="brEmail" value="${esc(d.email || state.user.email)}" required /></div>
          <div class="field"><label>Profile Photo</label><input type="file" id="brPhoto" accept="image/*" /></div>
          <div class="field"><label>Business Name *</label><input id="brName" value="${esc(d.businessName)}" required /></div>
          <div class="field"><label>Business Type *</label><select id="brType">${BUSINESS_CATEGORIES.map((c) => `<option ${d.businessType === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
          <div class="field form-full"><label>Address *</label><input id="brAddr" value="${esc(d.address || state.user.address)}" required /></div>
          <div class="field form-full"><label>Business-Related Details *</label><textarea id="brDetails" rows="4" required>${esc(d.businessDetails)}</textarea></div>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Save / Update Business Owner</button>
      </form>
    </div>
  `;
  document.getElementById('backProf').onclick = () => navigate('profile');
  document.getElementById('goMyCat').onclick = () => navigate('catalog', { catalogTab: 'mine' });
  document.getElementById('brPhoto').onchange = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { photo = String(r.result || ''); };
    r.readAsDataURL(f);
  };
  document.getElementById('bizRoleForm').onsubmit = async (e) => {
    e.preventDefault();
    const rec = {
      ownerName: document.getElementById('brOwner').value.trim(),
      phone: document.getElementById('brPhone').value.trim(),
      email: document.getElementById('brEmail').value.trim(),
      businessName: document.getElementById('brName').value.trim(),
      businessType: document.getElementById('brType').value,
      address: document.getElementById('brAddr').value.trim(),
      businessDetails: document.getElementById('brDetails').value.trim(),
      photoUri: photo
    };
    state.roleProfiles.business = { ...d, ...rec };
    state.user = { ...state.user, role: 'BUSINESS_OWNER', displayName: rec.ownerName, phone: rec.phone, email: rec.email, address: rec.address, photoUri: photo };
    saveLocal();
    await upsertUserRemote({ role: 'BUSINESS_OWNER', displayName: rec.ownerName, phone: rec.phone, email: rec.email, address: rec.address, photoUri: photo }).catch(() => {});
    if (fb.connected && fb.signedIn) {
      const { collection, addDoc, doc, updateDoc, serverTimestamp } = fb.fns;
      const payload = {
        ownerId: state.user.userId, ownerName: rec.ownerName, name: rec.businessName,
        category: rec.businessType, locality: state.locality, city: state.city, address: rec.address,
        description: rec.businessDetails, contactPhone: rec.phone, contactEmail: rec.email, photoUri: photo,
        workingHours: '09:00 AM - 09:00 PM', subscriptionPlan: 'BASIC', approvalStatus: 'APPROVED'
      };
      if (d.id) await updateDoc(doc(fb.db, 'businesses', d.id), { ...payload, updatedAt: serverTimestamp() });
      else await addDoc(collection(fb.db, 'businesses'), { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
    showToast('Business Owner profile saved!');
    navigate('profile');
  };
}

function renderAdmin(root) {
  const pendingProv = state.providers.filter((p) => p.approvalStatus === 'PENDING');
  const pendingBiz = state.businesses.filter((b) => b.approvalStatus === 'PENDING');
  root.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><strong>${state.providers.length}</strong><span>Service Providers</span></div>
      <div class="kpi-card"><strong>${state.businesses.length}</strong><span>Local Businesses</span></div>
      <div class="kpi-card"><strong>${pendingProv.length + pendingBiz.length}</strong><span>Pending Review</span></div>
      <div class="kpi-card"><strong>${state.reports.length}</strong><span>Open Reports</span></div>
    </div>
    <div class="card"><h4 class="card-title">Moderation Queue</h4><div class="card-sub">${pendingProv.length + pendingBiz.length === 0 ? 'All listings are up to date.' : `${pendingProv.length} provider(s) and ${pendingBiz.length} business(es) awaiting approval.`}</div></div>
  `;
}

function render() {
  const root = document.getElementById('viewRoot');
  if (route === 'home') renderHome(root);
  else if (route === 'services') renderServices(root);
  else if (route === 'catalog') renderCatalog(root);
  else if (route === 'community') renderCommunity(root);
  else if (route === 'bookings') renderBookings(root);
  else if (route === 'profile') renderProfile(root);
  else if (route === 'role_customer') renderRoleCustomer(root);
  else if (route === 'role_provider') renderRoleProvider(root);
  else if (route === 'role_business') renderRoleBusiness(root);
  else if (route === 'admin') renderAdmin(root);
}

// ---------- Wire Global Controls ----------
document.querySelectorAll('[data-nav]').forEach((btn) => {
  btn.onclick = () => navigate(btn.dataset.nav);
});
document.getElementById('locBtn').onclick = openLocationModal;
document.getElementById('syncBadge').onclick = () => {
  if (fb.connected && !fb.signedIn) signInWithGoogle();
  else openFirebaseConfigModal();
};
document.getElementById('themeBtn').onclick = () => {
  state.dark = !state.dark;
  saveLocal();
  updateChrome();
};

updateChrome();
render();
initFirebase();
