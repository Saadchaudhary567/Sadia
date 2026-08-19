/* ============================================================
   SAAD Admin Panel — logic
   This panel edits content.json / themes.json by committing
   directly to your GitHub repo via the GitHub REST API.
   GitHub Pages then republishes automatically (usually <60s).
   Nothing here talks to a private server — your token stays
   only in this browser's localStorage.
   ============================================================ */

const LS_CREDS = 'saad_admin_creds';
const LS_GH = 'saad_admin_gh_config';
const DEFAULT_CREDS = { username: 'admin', password: 'Admin@123' };

let CONTENT = null, CONTENT_SHA = null;
let THEMES = null, THEMES_SHA = null;
let GH = null; // { owner, repo, branch, token }

/* ---------------- utils ---------------- */
function $(sel) { return document.querySelector(sel); }
function $all(sel) { return document.querySelectorAll(sel); }
function uid(prefix) { return prefix + Math.random().toString(36).slice(2, 8); }

function toast(msg, type) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (type ? ' ' + type : '');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => t.classList.remove('show'), 4200);
}

// UTF-8 safe base64 encode/decode (content.json contains emoji etc.)
function b64Encode(str) {
  return btoa(unescape(encodeURIComponent(str)));
}
function b64Decode(str) {
  return decodeURIComponent(escape(atob(str.replace(/\n/g, ''))));
}

function getCreds() {
  try { return JSON.parse(localStorage.getItem(LS_CREDS)) || DEFAULT_CREDS; }
  catch { return DEFAULT_CREDS; }
}
function setCreds(c) { localStorage.setItem(LS_CREDS, JSON.stringify(c)); }
function getGH() {
  try { return JSON.parse(localStorage.getItem(LS_GH)); }
  catch { return null; }
}
function setGH(c) { localStorage.setItem(LS_GH, JSON.stringify(c)); GH = c; }

/* ---------------- GitHub API ---------------- */
function ghHeaders() {
  return {
    'Authorization': 'Bearer ' + GH.token,
    'Accept': 'application/vnd.github+json'
  };
}
function ghUrl(path) {
  return `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}`;
}

async function ghGetFile(path) {
  const res = await fetch(ghUrl(path) + '?ref=' + encodeURIComponent(GH.branch), { headers: ghHeaders() });
  if (res.status === 404) return { content: null, sha: null };
  if (!res.ok) throw new Error('GitHub error ' + res.status + ' reading ' + path);
  const data = await res.json();
  return { content: b64Decode(data.content), sha: data.sha };
}

async function ghPutFile(path, textOrBase64, sha, message, isBase64) {
  const body = {
    message: message || ('Update ' + path + ' via Admin Panel'),
    content: isBase64 ? textOrBase64 : b64Encode(textOrBase64),
    branch: GH.branch
  };
  if (sha) body.sha = sha;
  const res = await fetch(ghUrl(path), {
    method: 'PUT',
    headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || ('GitHub error ' + res.status + ' writing ' + path));
  }
  return res.json();
}

async function ghTestConnection(cfg) {
  const res = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}`, {
    headers: { 'Authorization': 'Bearer ' + cfg.token, 'Accept': 'application/vnd.github+json' }
  });
  if (!res.ok) throw new Error('Could not reach that repository. Check the owner, repo name and token.');
  const repo = await res.json();
  const perms = repo.permissions || {};
  if (!perms.push) throw new Error('Your token can read this repo but not write to it. Make sure the token has "repo" (or "Contents: Read and write") permission.');
  return repo;
}

/* ---------------- Load site data ---------------- */
async function loadSiteData() {
  const [c, t] = await Promise.all([ghGetFile('content.json'), ghGetFile('themes.json')]);
  if (!c.content) throw new Error('content.json was not found in this repo/branch.');
  if (!t.content) throw new Error('themes.json was not found in this repo/branch.');
  CONTENT = JSON.parse(c.content); CONTENT_SHA = c.sha;
  THEMES = JSON.parse(t.content); THEMES_SHA = t.sha;
}

async function saveContent(commitMessage) {
  const res = await ghPutFile('content.json', JSON.stringify(CONTENT, null, 2), CONTENT_SHA, commitMessage);
  CONTENT_SHA = res.content.sha;
}

/* ==================================================================
   AUTH GATE
   ================================================================== */
function initLoginGate() {
  const form = $('#login-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const u = $('#login-user').value.trim();
    const p = $('#login-pass').value;
    const creds = getCreds();
    const err = $('#login-error');
    if (u === creds.username && p === creds.password) {
      err.style.display = 'none';
      sessionStorage.setItem('saad_admin_authed', '1');
      enterApp();
    } else {
      err.textContent = 'Incorrect username or password.';
      err.style.display = 'block';
    }
  });
}

function logout() {
  sessionStorage.removeItem('saad_admin_authed');
  location.reload();
}

/* ==================================================================
   GITHUB SETUP GATE
   ================================================================== */
function initGhSetupForm() {
  const form = $('#gh-setup-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cfg = {
      owner: $('#gh-owner').value.trim(),
      repo: $('#gh-repo').value.trim(),
      branch: $('#gh-branch').value.trim() || 'main',
      token: $('#gh-token').value.trim()
    };
    const btn = $('#gh-setup-btn');
    const err = $('#gh-setup-error');
    err.style.display = 'none';
    btn.disabled = true; btn.textContent = 'Connecting…';
    try {
      await ghTestConnection(cfg);
      setGH(cfg);
      await loadSiteData();
      toast('Connected to GitHub ✓', 'success');
      showDashboard();
    } catch (ex) {
      err.textContent = ex.message;
      err.style.display = 'block';
    } finally {
      btn.disabled = false; btn.textContent = 'Connect & Continue';
    }
  });
}

/* ==================================================================
   BOOT FLOW
   ================================================================== */
async function enterApp() {
  $('#gate-login').classList.add('hidden');
  GH = getGH();
  if (!GH) {
    $('#gate-gh-setup').classList.remove('hidden');
    return;
  }
  try {
    await loadSiteData();
    showDashboard();
  } catch (ex) {
    $('#gate-gh-setup').classList.remove('hidden');
    $('#gh-setup-error').textContent = 'Reconnecting needed: ' + ex.message;
    $('#gh-setup-error').style.display = 'block';
    if (GH) { $('#gh-owner').value = GH.owner; $('#gh-repo').value = GH.repo; $('#gh-branch').value = GH.branch; }
  }
}

function showDashboard() {
  $('#gate-gh-setup').classList.add('hidden');
  $('#app').classList.add('active');
  $('#gh-status-text').textContent = `${GH.owner}/${GH.repo} (${GH.branch})`;
  renderAll();
  goSection('home');
}

/* ==================================================================
   SIDEBAR NAV
   ================================================================== */
function goSection(name) {
  $all('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.section === name));
  $all('.section').forEach(el => el.classList.toggle('active', el.id === 'section-' + name));
  window.scrollTo({ top: 0 });
}

function initNav() {
  $all('.nav-item').forEach(el => {
    el.addEventListener('click', () => goSection(el.dataset.section));
  });
  $('#logout-btn').addEventListener('click', logout);
}

/* ==================================================================
   RENDER ALL FORMS FROM CONTENT
   ================================================================== */
function renderAll() {
  renderHomeForm();
  renderAboutForm();
  renderServices();
  renderPortfolio();
  renderAwards();
  renderContactForm();
  renderThemePicker();
}

/* ---------- Home ---------- */
function renderHomeForm() {
  const h = CONTENT.home;
  $('#home-eyebrow').value = h.eyebrow || '';
  $('#home-greeting').value = h.greeting || '';
  $('#home-name').value = h.name || '';
  $('#home-role').value = h.role || '';
  $('#home-tagline').value = h.tagline || '';
  $('#home-years').value = h.yearsExperience || '';
  $('#home-projects').value = h.projectsCompleted || '';
  $('#home-reply').value = h.typicalReply || '';
  setImgPreview('home-profile-preview', h.profileImage);
}
function bindHomeForm() {
  $('#home-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    CONTENT.home.eyebrow = $('#home-eyebrow').value;
    CONTENT.home.greeting = $('#home-greeting').value;
    CONTENT.home.name = $('#home-name').value;
    CONTENT.home.role = $('#home-role').value;
    CONTENT.home.tagline = $('#home-tagline').value;
    CONTENT.home.yearsExperience = $('#home-years').value;
    CONTENT.home.projectsCompleted = $('#home-projects').value;
    CONTENT.home.typicalReply = $('#home-reply').value;
    await commitSave('home-save-msg', 'Update Home page content');
  });
  bindImageInput('home-profile-input', 'home-profile-preview', async (path) => {
    CONTENT.home.profileImage = path;
    await commitSave('home-save-msg', 'Update Home profile photo');
  });
}

/* ---------- About ---------- */
function renderAboutForm() {
  const a = CONTENT.about;
  $('#about-since').value = a.sinceLabel || '';
  $('#about-eyebrow').value = a.eyebrow || '';
  $('#about-heading').value = a.heading || '';
  $('#about-p1').value = a.paragraph1 || '';
  $('#about-p2').value = a.paragraph2 || '';
  $('#about-quote').value = a.quote || '';
  $('#about-mission-eyebrow').value = a.missionEyebrow || '';
  $('#about-mission').value = a.mission || '';
  setImgPreview('about-profile-preview', a.aboutImage);
}
function bindAboutForm() {
  $('#about-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = CONTENT.about;
    a.sinceLabel = $('#about-since').value;
    a.eyebrow = $('#about-eyebrow').value;
    a.heading = $('#about-heading').value;
    a.paragraph1 = $('#about-p1').value;
    a.paragraph2 = $('#about-p2').value;
    a.quote = $('#about-quote').value;
    a.missionEyebrow = $('#about-mission-eyebrow').value;
    a.mission = $('#about-mission').value;
    await commitSave('about-save-msg', 'Update About page content');
  });
  bindImageInput('about-profile-input', 'about-profile-preview', async (path) => {
    CONTENT.about.aboutImage = path;
    await commitSave('about-save-msg', 'Update About page photo');
  });
}

/* ---------- Contact ---------- */
function renderContactForm() {
  const s = CONTENT.site;
  $('#contact-email').value = s.email || '';
  $('#contact-phone').value = s.phone || '';
  $('#contact-whatsapp').value = s.whatsapp || '';
  $('#contact-instagram').value = s.instagram || '';
  $('#contact-linkedin').value = s.linkedin || '';
  $('#contact-youtube').value = s.youtube || '';
}
function bindContactForm() {
  $('#contact-form-admin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const s = CONTENT.site;
    s.email = $('#contact-email').value.trim();
    s.phone = $('#contact-phone').value.trim();
    s.whatsapp = $('#contact-whatsapp').value.trim();
    s.instagram = $('#contact-instagram').value.trim();
    s.linkedin = $('#contact-linkedin').value.trim();
    s.youtube = $('#contact-youtube').value.trim();
    await commitSave('contact-save-msg', 'Update contact & social links');
  });
}

/* ---------- Generic image helpers ---------- */
function setImgPreview(elId, path) {
  const el = $('#' + elId);
  if (path) {
    el.innerHTML = `<img class="img-preview" src="../${path}">`;
  } else {
    el.innerHTML = `<div class="img-preview empty">No image set</div>`;
  }
}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
function bindImageInput(inputId, previewId, onUploaded) {
  $('#' + inputId).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const btn = e.target;
    btn.disabled = true;
    try {
      const base64 = await fileToBase64(file);
      const safeName = file.name.toLowerCase().replace(/[^a-z0-9.]+/g, '-');
      const path = 'images/' + uid('img-') + '-' + safeName;
      const existing = await ghGetFile(path);
      await ghPutFile(path, base64, existing.sha, 'Upload image via Admin Panel', true);
      setImgPreview(previewId, path);
      await onUploaded(path);
      toast('Image uploaded and live site updated ✓', 'success');
    } catch (ex) {
      toast('Upload failed: ' + ex.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

/* ---------- Services ---------- */
function renderServices() {
  const wrap = $('#services-list');
  wrap.innerHTML = '';
  CONTENT.services.forEach((s) => {
    const el = document.createElement('div');
    el.className = 'item-card';
    el.innerHTML = `
      <div class="item-card-head"><strong>${escapeHtml(s.title || 'Untitled service')}</strong>
        <div class="item-actions"><button type="button" class="btn-ghost btn-sm" data-act="remove">Remove</button></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Icon (single symbol)</label><input data-f="icon" value="${escapeAttr(s.icon)}"></div>
        <div class="field"><label>Price</label><input data-f="price" value="${escapeAttr(s.price)}" placeholder="e.g. $120 or $600/mo"></div>
      </div>
      <div class="field"><label>Title</label><input data-f="title" value="${escapeAttr(s.title)}"></div>
      <div class="field"><label>Description</label><textarea data-f="desc">${escapeHtml(s.desc || '')}</textarea></div>`;
    el.querySelectorAll('[data-f]').forEach(inp => {
      inp.addEventListener('input', () => { s[inp.dataset.f] = inp.value; });
    });
    el.querySelector('[data-act="remove"]').addEventListener('click', async () => {
      if (!confirm('Remove this service?')) return;
      CONTENT.services = CONTENT.services.filter(x => x.id !== s.id);
      renderServices();
      await commitSave('services-save-msg', 'Remove a service');
    });
    wrap.appendChild(el);
  });
}
function bindServicesForm() {
  $('#service-add-btn').addEventListener('click', () => {
    CONTENT.services.push({ id: uid('s'), icon: '◆', title: 'New Service', desc: '', price: '' });
    renderServices();
  });
  $('#services-save-btn').addEventListener('click', async () => {
    await commitSave('services-save-msg', 'Update services');
  });
}

/* ---------- Portfolio ---------- */
function renderPortfolio() {
  const wrap = $('#portfolio-list');
  wrap.innerHTML = '';
  CONTENT.portfolio.forEach((p) => {
    const el = document.createElement('div');
    el.className = 'item-card';
    const inputId = 'pf-img-' + p.id;
    el.innerHTML = `
      <div class="item-card-head"><strong>${escapeHtml(p.title || 'Untitled project')}</strong>
        <div class="item-actions"><button type="button" class="btn-ghost btn-sm" data-act="remove">Remove</button></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Category key</label><input data-f="category" value="${escapeAttr(p.category)}" placeholder="video / short / brand"></div>
        <div class="field"><label>Category label shown on card</label><input data-f="categoryLabel" value="${escapeAttr(p.categoryLabel)}"></div>
      </div>
      <div class="field"><label>Title</label><input data-f="title" value="${escapeAttr(p.title)}"></div>
      <div class="field"><label>Description</label><textarea data-f="desc">${escapeHtml(p.desc || '')}</textarea></div>
      <div class="field"><label>Thumbnail image</label>
        <div class="img-upload">
          <div id="preview-${p.id}"></div>
          <input type="file" id="${inputId}" accept="image/*">
        </div>
      </div>`;
    el.querySelectorAll('[data-f]').forEach(inp => {
      inp.addEventListener('input', () => { p[inp.dataset.f] = inp.value; });
    });
    el.querySelector('[data-act="remove"]').addEventListener('click', async () => {
      if (!confirm('Remove this project?')) return;
      CONTENT.portfolio = CONTENT.portfolio.filter(x => x.id !== p.id);
      renderPortfolio();
      await commitSave('portfolio-save-msg', 'Remove a portfolio project');
    });
    wrap.appendChild(el);
    setImgPreview('preview-' + p.id, p.image);
    bindImageInput(inputId, 'preview-' + p.id, async (path) => {
      p.image = path;
      await commitSave('portfolio-save-msg', 'Update project thumbnail');
    });
  });
}
function bindPortfolioForm() {
  $('#portfolio-add-btn').addEventListener('click', () => {
    CONTENT.portfolio.push({ id: uid('p'), category: 'video', categoryLabel: 'Video Editing', title: 'New Project', desc: '', image: '' });
    renderPortfolio();
  });
  $('#portfolio-save-btn').addEventListener('click', async () => {
    await commitSave('portfolio-save-msg', 'Update portfolio projects');
  });
}

/* ---------- Awards ---------- */
function renderAwards() {
  const wrap = $('#awards-list');
  wrap.innerHTML = '';
  if (!CONTENT.awards) CONTENT.awards = [];
  CONTENT.awards.forEach((a) => {
    const el = document.createElement('div');
    el.className = 'item-card';
    el.innerHTML = `
      <div class="item-card-head"><strong>${escapeHtml(a.title || 'Untitled award')}</strong>
        <div class="item-actions"><button type="button" class="btn-ghost btn-sm" data-act="remove">Remove</button></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Organization</label><input data-f="org" value="${escapeAttr(a.org)}"></div>
        <div class="field"><label>Year</label><input data-f="year" value="${escapeAttr(a.year)}"></div>
      </div>
      <div class="field"><label>Title</label><input data-f="title" value="${escapeAttr(a.title)}"></div>
      <div class="field"><label>Description</label><textarea data-f="desc">${escapeHtml(a.desc || '')}</textarea></div>`;
    el.querySelectorAll('[data-f]').forEach(inp => {
      inp.addEventListener('input', () => { a[inp.dataset.f] = inp.value; });
    });
    el.querySelector('[data-act="remove"]').addEventListener('click', async () => {
      if (!confirm('Remove this award?')) return;
      CONTENT.awards = CONTENT.awards.filter(x => x.id !== a.id);
      renderAwards();
      await commitSave('awards-save-msg', 'Remove an award');
    });
    wrap.appendChild(el);
  });
}
function bindAwardsForm() {
  $('#award-add-btn').addEventListener('click', () => {
    CONTENT.awards.push({ id: uid('a'), title: 'New Award', org: '', year: '', desc: '' });
    renderAwards();
  });
  $('#awards-save-btn').addEventListener('click', async () => {
    await commitSave('awards-save-msg', 'Update awards & achievements');
  });
}

/* ---------- Theme ---------- */
function renderThemePicker() {
  const wrap = $('#theme-grid');
  wrap.innerHTML = '';
  Object.entries(THEMES).forEach(([key, theme]) => {
    const el = document.createElement('div');
    el.className = 'theme-card' + (CONTENT.theme === key ? ' selected' : '');
    el.dataset.key = key;
    const v = theme.vars;
    el.innerHTML = `
      <div class="theme-swatch">
        <span style="background:${v['--bg']}"></span>
        <span style="background:${v['--surface']}"></span>
        <span style="background:${v['--orange']}"></span>
        <span style="background:${v['--blue']}"></span>
      </div>
      <div class="theme-card-body">
        <strong>${theme.label}</strong>
        <small>${key}</small>
        ${CONTENT.theme === key ? '<div class="theme-badge">✓ Active theme</div>' : ''}
      </div>`;
    el.addEventListener('click', async () => {
      CONTENT.theme = key;
      renderThemePicker();
      await commitSave('theme-save-msg', 'Switch theme to ' + theme.label);
    });
    wrap.appendChild(el);
  });
}

/* ---------- Settings: change password + GitHub reconnect ---------- */
function bindSettingsForm() {
  $('#password-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const creds = getCreds();
    const cur = $('#pw-current').value, nu = $('#pw-new-user').value.trim(), np = $('#pw-new-pass').value;
    const msg = $('#password-save-msg');
    if (cur !== creds.password) {
      msg.textContent = 'Current password is incorrect.'; msg.className = 'save-msg err'; msg.style.display = 'block';
      return;
    }
    if (!nu || !np || np.length < 6) {
      msg.textContent = 'Enter a username and a new password (6+ characters).'; msg.className = 'save-msg err'; msg.style.display = 'block';
      return;
    }
    setCreds({ username: nu, password: np });
    msg.textContent = 'Login credentials updated. Use the new username & password next time you log in.';
    msg.className = 'save-msg'; msg.style.display = 'block';
    $('#password-form').reset();
  });

  $('#gh-reconnect-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cfg = {
      owner: $('#set-gh-owner').value.trim(),
      repo: $('#set-gh-repo').value.trim(),
      branch: $('#set-gh-branch').value.trim() || 'main',
      token: $('#set-gh-token').value.trim() || GH.token
    };
    const msg = $('#gh-reconnect-msg');
    try {
      await ghTestConnection(cfg);
      setGH(cfg);
      await loadSiteData();
      renderAll();
      msg.textContent = 'Reconnected successfully.'; msg.className = 'save-msg'; msg.style.display = 'block';
      $('#gh-status-text').textContent = `${GH.owner}/${GH.repo} (${GH.branch})`;
    } catch (ex) {
      msg.textContent = ex.message; msg.className = 'save-msg err'; msg.style.display = 'block';
    }
  });

  if (GH) {
    $('#set-gh-owner').value = GH.owner;
    $('#set-gh-repo').value = GH.repo;
    $('#set-gh-branch').value = GH.branch;
  }
}

/* ---------- Save helper ---------- */
async function commitSave(msgElId, commitMessage) {
  const msg = $('#' + msgElId);
  try {
    await saveContent(commitMessage);
    if (msg) {
      msg.textContent = 'Saved — your live site will update in about a minute.';
      msg.className = 'save-msg'; msg.style.display = 'block';
      clearTimeout(msg._t); msg._t = setTimeout(() => msg.style.display = 'none', 5000);
    }
    toast('Saved to GitHub ✓ Live shortly.', 'success');
  } catch (ex) {
    if (msg) {
      msg.textContent = 'Save failed: ' + ex.message;
      msg.className = 'save-msg err'; msg.style.display = 'block';
    }
    toast('Save failed: ' + ex.message, 'error');
  }
}

/* ---------- tiny escaping helpers ---------- */
function escapeHtml(str) {
  return String(str || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}
function escapeAttr(str) {
  return String(str || '').replace(/"/g, '&quot;');
}

/* ==================================================================
   INIT
   ================================================================== */
document.addEventListener('DOMContentLoaded', () => {
  initLoginGate();
  initGhSetupForm();
  initNav();
  bindHomeForm();
  bindAboutForm();
  bindServicesForm();
  bindPortfolioForm();
  bindAwardsForm();
  bindContactForm();
  bindSettingsForm();

  if (sessionStorage.getItem('saad_admin_authed') === '1') {
    enterApp();
  }
});
