/* 大衛人生知識庫 — 外殼程式（內容不在這個 repo）
   門禁：Google 按鈕取得身分憑證 → signInWithIdToken（不需 Client Secret、不走轉址）→ dl_role() 查成員名單；
   RLS：owner 看全部、family 只看 audience='family'
   路由：#/ 首頁｜#/s/A0 子系統｜#/i/<id>?q= 文件｜#/search?q=｜#/cards｜#/admin（owner） */
(function () {
'use strict';
const SB_URL = 'https://cowljafosekwvxithwjd.supabase.co';
const SB_KEY = 'sb_publishable_YP57cbbDJSP7-PvBgtKivA_25uDcp5n';
const GOOGLE_CLIENT_ID = '383996846126-nnif0oek12u5iat0j61tst9hfsulv2t4.apps.googleusercontent.com';  // 公開識別碼，與同網域其他站共用
const DEV = window.DL_DEV || null;  // 本機預覽：直接吃內容包，不連資料庫
const sb = DEV ? null : supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'david-life-kb-auth' } });  // 同網域多站共用此 Supabase 專案，登入狀態分開存
const $ = (s, r) => (r || document).querySelector(s);
const app = $('#app');
const KIND = { decision: '決策頁', deck: '10 分鐘簡報', master: '主檔' };
const KORD = { decision: 0, deck: 1, master: 2 };
const GRP = { A: 'A 策略／專業', B: 'B 內在發展', C: 'C 日常營運' };
const S = { role: null, email: '', systems: [], items: [], cards: [], body: {} };

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const terms = (q) => (q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function hl(text, ts) {
  let h = esc(text);
  if (!ts.length) return h;
  const re = new RegExp('(' + ts.map((t) => reEsc(esc(t))).join('|') + ')', 'gi');
  return h.replace(re, '<mark>$1</mark>');
}
function snippet(text, ts, n) {
  const low = text.toLowerCase(); const out = []; let from = 0;
  for (const t of ts) {
    const i = low.indexOf(t, 0); if (i < 0) continue;
    const a = Math.max(0, i - 40), b = Math.min(text.length, i + t.length + 70);
    if (out.some((o) => a < o[1] && b > o[0])) continue;
    out.push([a, b]); if (out.length >= (n || 2)) break; from = b;
  }
  if (!out.length) return esc(text.slice(0, 120)) + '…';
  return out.map(([a, b]) => (a > 0 ? '…' : '') + hl(text.slice(a, b).replace(/\s+/g, ' '), ts) + (b < text.length ? '…' : '')).join('　');
}
const sysOf = (code) => S.systems.find((s) => s.code === code) || { code, name: code, summary: '' };
const itemsOf = (code) => S.items.filter((i) => i.code === code).sort((a, b) => KORD[a.kind] - KORD[b.kind] || a.sort - b.sort);
const cardsOf = (code) => S.cards.filter((c) => c.code === code);
const isOwner = () => S.role === 'owner';

/* ── 資料 ── */
async function loadAll() {
  if (DEV) {
    S.role = DEV.role || 'owner'; S.email = 'preview@local';
    S.systems = DEV.systems; S.cards = DEV.cards;
    S.items = DEV.items.filter((i) => S.role === 'owner' || i.audience === 'family').map((i) => { S.body[i.id] = i.body; const c = Object.assign({}, i); delete c.body; return c; });
    S.cards = S.cards.filter((c) => S.items.some((i) => i.id === c.item_id));
    if (S.role !== 'owner') S.systems = S.systems.filter((s) => S.items.some((i) => i.code === s.code));  // 和資料庫規則一致
    return;
  }
  const [sy, it, cd] = await Promise.all([
    sb.from('dl_systems').select('*').order('sort'),
    sb.from('dl_items').select('id,code,kind,title,audience,fmt,plain,slides,source,sort,updated_at').order('sort'),
    sb.from('dl_cards').select('*').order('sort'),
  ]);
  for (const r of [sy, it, cd]) if (r.error) throw r.error;
  S.systems = sy.data; S.items = it.data; S.cards = cd.data;
}
async function getBody(id) {
  if (S.body[id] != null) return S.body[id];
  const { data, error } = await sb.from('dl_items').select('body').eq('id', id).single();
  if (error) throw error;
  return (S.body[id] = data.body);
}

/* ── 門禁 ── */
function gate(msg, showBtn) {
  $('#top').hidden = true;
  app.innerHTML = `<div class="gate"><p class="eyebrow">大衛人生</p><h1>知識庫</h1>
    <p>給自己和家人用：每個子系統的決策頁、10 分鐘簡報、拍板卡，都能用關鍵字找。</p>
    <p class="muted">${msg || '請用 Google 帳號登入；只有加入成員名單的帳號看得到內容。'}</p>
    ${showBtn !== false ? '<div id="g-box"><span class="muted small">載入 Google 登入按鈕中…</span></div><p id="g-err" class="err small"></p>' : '<button id="g-out" class="ghost">換一個帳號</button>'}</div>`;
  if (showBtn !== false) initGoogle();
  const o = $('#g-out'); if (o) o.onclick = signOut;
}
/* nonce：Google 拿雜湊值、Supabase 拿原值，兩邊對得上才收這張憑證 */
async function makeNonce() {
  const b = new Uint8Array(32); crypto.getRandomValues(b);
  const raw = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return { raw, hashed: Array.from(new Uint8Array(h)).map((x) => x.toString(16).padStart(2, '0')).join('') };
}
async function initGoogle(attempt = 0) {
  const box = $('#g-box'); if (!box) return;
  if (!(window.google && google.accounts && google.accounts.id)) {
    if (attempt < 50) return void setTimeout(() => initGoogle(attempt + 1), 200);
    box.innerHTML = '<button id="g-retry">Google 按鈕沒載入，重新整理</button>'; $('#g-retry').onclick = () => location.reload(); return;
  }
  const n = await makeNonce();
  google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, nonce: n.hashed, callback: (r) => onGoogle(r, n.raw) });
  box.innerHTML = '';
  google.accounts.id.renderButton(box, { theme: 'filled_blue', size: 'large', text: 'signin_with', width: 320, locale: 'zh_TW' });
}
async function onGoogle(resp, nonce) {
  const { error } = await sb.auth.signInWithIdToken({ provider: 'google', token: resp.credential, nonce });
  if (error) { const e = $('#g-err'); if (e) e.textContent = '登入失敗：' + error.message; return initGoogle(); }
  await enter();
}
async function signOut() {
  if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
  if (sb) await sb.auth.signOut(); location.hash = ''; location.reload();
}

async function boot() {
  $('#logout').onclick = signOut;
  $('#qform').onsubmit = (e) => { e.preventDefault(); go('#/search?q=' + encodeURIComponent($('#q').value.trim())); };
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(() => { const v = $('#q').value.trim(); if (v) go('#/search?q=' + encodeURIComponent(v), true); }, 350); };
  if (!DEV) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return gate();
  }
  await enter();
}
async function enter() {
  if (!DEV) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return gate();
    S.email = session.user.email || '';
    const { data: role, error } = await sb.rpc('dl_role');
    if (error) return gate('讀取權限失敗：' + esc(error.message));
    if (!role) return gate(`這個帳號（${esc(S.email)}）還不在成員名單裡，請管理者加入後再登入。`, false);
    S.role = role;
  }
  try { await loadAll(); } catch (e) { return gate('載入內容失敗：' + esc(e.message || e)); }
  $('#top').hidden = false; $('#nav-admin').hidden = !isOwner();
  window.addEventListener('hashchange', route); route();
}
function go(h, replace) { if (replace) history.replaceState(null, '', h); else location.hash = h; route(); }

/* ── 路由 ── */
function parse() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?'); const p = new URLSearchParams(qs || '');
  return { parts: path.split('/').filter(Boolean), q: p.get('q') || '' };
}
function route() {
  const { parts, q } = parse();
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#/' + (parts[0] || '') || (a.getAttribute('href') === '#/' && !parts[0])));
  if (parts[0] !== 'search' && document.activeElement !== $('#q')) $('#q').value = q || '';
  window.scrollTo(0, 0);
  if (!parts[0]) return home();
  if (parts[0] === 's') return system(parts[1], null, q);
  if (parts[0] === 'i') { const it = S.items.find((x) => x.id === decodeURIComponent(parts[1])); return it ? system(it.code, it.id, q) : notFound(); }
  if (parts[0] === 'search') return search(q);
  if (parts[0] === 'cards') return cardsPage();
  if (parts[0] === 'admin' && isOwner()) return admin();
  notFound();
}
const notFound = () => { app.innerHTML = '<p class="empty">找不到這一頁，或你沒有權限看。<a href="#/">回首頁</a></p>'; };

/* ── 首頁：結論 → 數字 → 地圖 → 待拍板 ── */
function home() {
  const withItems = S.systems.filter((s) => itemsOf(s.code).length);
  const decks = S.items.filter((i) => i.kind === 'deck');
  const open = S.cards.filter((c) => c.status === 'open');
  const tile = (s) => {
    const its = itemsOf(s.code), cs = cardsOf(s.code);
    const n = (k) => its.filter((i) => i.kind === k).length;
    const chips = [n('decision') && `<span class="chip">決策頁</span>`, n('deck') && `<span class="chip a">簡報</span>`, n('master') && `<span class="chip">主檔 ${n('master')}</span>`,
      cs.length && `<span class="chip">拍板卡 ${cs.length}</span>`, cs.some((c) => c.status === 'open') && `<span class="chip w">待拍板</span>`,
      isOwner() && its.some((i) => i.audience === 'family') && `<span class="chip f">家庭可看</span>`].filter(Boolean).join('');
    return `<a class="tile${its.length ? '' : ' off'}" href="#/s/${s.code}"><span class="code">${esc(s.code)}</span><span class="nm">${esc(s.name)}</span>
      <span class="sm">${esc(s.summary || '')}</span><span class="chips">${chips || '<span class="chip">尚未收錄</span>'}</span></a>`;
  };
  app.innerHTML = `<p class="eyebrow">大衛人生｜知識庫</p>
    <h1>${isOwner() ? `${withItems.length} 個子系統的結論和推導收在一處，用關鍵字就找得到` : '家裡一起看的頁面收在這裡，用關鍵字就找得到'}</h1>
    <p class="lead">先看結論（決策頁），再看推導（簡報），要找哪句話直接搜尋。${isOwner() ? '' : '這裡是你可以看的家庭頁面。'}</p>
    <div class="rule"></div>
    <div class="kpis">
      <div class="kpi"><b>${withItems.length}${isOwner() ? `<small style="font-size:18px"> / ${S.systems.length}</small>` : ''}</b><span>${isOwner() ? '子系統已收錄' : '個主題'}</span></div>
      <div class="kpi a"><b>${decks.length}</b><span>份 10 分鐘簡報</span></div>
      <div class="kpi"><b>${S.items.filter((i) => i.kind !== 'deck').length}</b><span>份決策頁與主檔</span></div>
      <div class="kpi"><b>${S.cards.length}</b><span>張拍板卡（${open.length} 張待拍板）</span></div>
    </div>
    <h2>子系統地圖</h2>
    <div class="groups">${['A', 'B', 'C'].map((g) => `<div class="group"><h3>${GRP[g]}</h3>${S.systems.filter((s) => s.grp === g).map(tile).join('')}</div>`).join('')}</div>
    ${open.length ? `<h2>還在等拍板的事</h2>${open.slice(0, 10).map(cardHtml).join('')}` : ''}`;
}

function cardHtml(c, ts) {
  ts = ts || [];
  const it = S.items.find((i) => i.id === c.item_id);
  return `<div class="card${c.status === 'open' ? ' open' : ''}"><div class="d">${hl(c.decision, ts)}</div>${c.reason ? `<div class="r">${hl(c.reason, ts)}</div>` : ''}
    <div class="ft"><span class="chip">${esc(c.code)}</span>${c.status === 'open' ? '<span class="chip w">待拍板</span>' : ''}${c.on_date ? `<span class="chip">${esc(c.on_date)}</span>` : ''}
    ${it ? `<a class="small" href="#/i/${encodeURIComponent(it.id)}">${esc(it.title)}</a>` : ''}</div></div>`;
}

/* ── 子系統頁＋文件 ── */
async function system(code, itemId, q) {
  const s = sysOf(code), its = itemsOf(code);
  if (!S.systems.some((x) => x.code === code)) return notFound();
  const cur = its.find((i) => i.id === itemId) || its[0];
  const ts = terms(q);
  const cs = cardsOf(code);
  app.innerHTML = `<div class="sys-head"><div><p class="eyebrow">${esc(GRP[s.grp] || '')}</p><h1>${esc(s.code)}　${esc(s.name)}</h1><p class="lead">${esc(s.summary || '')}</p></div></div>
    <div class="tabs">${its.map((i) => `<a href="#/i/${encodeURIComponent(i.id)}${q ? '?q=' + encodeURIComponent(q) : ''}" class="${cur && i.id === cur.id ? 'on' : ''}">${esc(KIND[i.kind])}｜${esc(i.title)}</a>`).join('') || ''}</div>
    ${its.length ? `<div class="split"><section id="view"><p class="loading">載入中…</p></section>
      <aside class="cards"><h3 style="margin:0 0 10px">拍板卡 ${cs.length ? `<span class="muted small">${cs.length} 張，自動萃取</span>` : ''}</h3>${cs.map((c) => cardHtml(c, ts)).join('') || '<p class="empty small">這個子系統的文件裡還沒有寫明的拍板。</p>'}</aside></div>`
      : '<p class="empty">這個子系統還沒有收錄文件。</p>'}`;
  if (cur) await showItem(cur, ts);
}
async function showItem(it, ts) {
  const v = $('#view'); if (!v) return;
  let body; try { body = await getBody(it.id); } catch (e) { v.innerHTML = `<p class="err">讀取失敗：${esc(e.message)}</p>`; return; }
  const meta = `<div class="meta"><span class="chip ${it.kind === 'deck' ? 'a' : ''}">${KIND[it.kind]}</span>${it.slides ? `<span>${it.slides} 頁</span>` : ''}
    <span>來源：${esc(it.source || '')}</span>${it.updated_at ? `<span>更新 ${esc(String(it.updated_at).slice(0, 10))}</span>` : ''}
    ${isOwner() ? `<span>｜可見：<select id="aud"><option value="owner">只有我</option><option value="family">家庭可看</option></select></span>` : ''}</div>`;
  if (it.fmt === 'html') {
    v.innerHTML = meta + `<div class="deckbox"><iframe sandbox="allow-scripts" title="${esc(it.title)}"></iframe></div>
      <p class="muted small">點投影片右側下一頁、左側上一頁；鍵盤 ← → 翻頁，N 開講稿。${ts.length ? '已跳到第一個出現搜尋詞的頁面。' : ''}</p>`;
    const f = v.querySelector('iframe'); f.srcdoc = body;
    if (ts.length) f.onload = () => f.contentWindow.postMessage({ dlFind: ts }, '*');
  } else {
    v.innerHTML = meta + `<article class="doc">${DOMPurify.sanitize(marked.parse(body))}</article>`;
    if (ts.length) { markIn(v.querySelector('.doc'), ts); const m = v.querySelector('mark'); if (m) m.scrollIntoView({ block: 'center' }); }
  }
  const a = $('#aud'); if (a) { a.value = it.audience; a.onchange = () => setAudience(it, a.value); }
}
function markIn(root, ts) {
  const re = new RegExp('(' + ts.map(reEsc).join('|') + ')', 'gi');
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const nodes = [];
  while (w.nextNode()) if (re.test(w.currentNode.nodeValue)) nodes.push(w.currentNode);
  for (const n of nodes) { const span = document.createElement('span'); span.innerHTML = esc(n.nodeValue).replace(new RegExp('(' + ts.map((t) => reEsc(esc(t))).join('|') + ')', 'gi'), '<mark>$1</mark>'); n.replaceWith(span); }
}
async function setAudience(it, val) {
  if (DEV) { it.audience = val; return; }
  const { error } = await sb.from('dl_items').update({ audience: val }).eq('id', it.id);
  if (error) { alert('更新失敗：' + error.message); return; }
  it.audience = val;
}

/* ── 搜尋 ── */
function search(q) {
  const ts = terms(q);
  if (!ts.length) { app.innerHTML = '<p class="empty">輸入關鍵字開始搜尋。</p>'; return; }
  const has = (txt) => { const l = txt.toLowerCase(); return ts.every((t) => l.includes(t)); };
  const count = (txt) => { const l = txt.toLowerCase(); return ts.reduce((n, t) => n + l.split(t).length - 1, 0); };
  const its = S.items.map((i) => ({ i, txt: i.title + '\n' + (i.plain || '') })).filter((x) => has(x.txt))
    .map((x) => ({ ...x, score: count(x.txt) + (has(x.i.title) ? 50 : 0) })).sort((a, b) => b.score - a.score);
  const cs = S.cards.filter((c) => has(c.decision + ' ' + (c.reason || '') + ' ' + c.code));
  const sys = S.systems.filter((s) => has(s.code + ' ' + s.name + ' ' + (s.summary || '')));
  app.innerHTML = `<p class="eyebrow">搜尋</p><h1>「${esc(q)}」：${its.length} 份文件、${cs.length} 張拍板卡</h1>
    <p class="muted small">多個關鍵字用空格分開＝同時包含；大小寫不分。</p><div class="rule"></div>
    ${sys.length ? `<div class="chips" style="margin-bottom:14px">${sys.map((s) => `<a class="chip a" href="#/s/${s.code}">${esc(s.code)} ${esc(s.name)}</a>`).join('')}</div>` : ''}
    <div class="split"><section>${its.map(({ i, txt }) => `<a class="hit" href="#/i/${encodeURIComponent(i.id)}?q=${encodeURIComponent(q)}">
      <span class="chip">${esc(i.code)}</span> <span class="chip ${i.kind === 'deck' ? 'a' : ''}">${KIND[i.kind]}</span> <span class="t">${hl(i.title, ts)}</span>
      <div class="s">${snippet(txt, ts, 3)}</div></a>`).join('') || '<p class="empty">文件裡找不到同時包含這些字的段落。</p>'}</section>
    <aside class="cards"><h3 style="margin:0 0 10px">拍板卡</h3>${cs.map((c) => cardHtml(c, ts)).join('') || '<p class="empty small">沒有符合的拍板卡。</p>'}</aside></div>`;
}

/* ── 拍板卡總表 ── */
function cardsPage() {
  app.innerHTML = `<p class="eyebrow">拍板卡</p><h1>每一個拍板，連同它的理由</h1>
    <p class="lead">從決策頁與主檔自動萃取：含「拍板」的句子與「拍板｜理由」表格。要改內容，回原檔改，再重新匯入。</p><div class="rule"></div>
    <div class="filters"><select id="f-s"><option value="">全部子系統</option>${S.systems.filter((s) => cardsOf(s.code).length).map((s) => `<option value="${s.code}">${s.code} ${esc(s.name)}</option>`).join('')}</select>
    <select id="f-st"><option value="">全部狀態</option><option value="done">已拍板</option><option value="open">待拍板</option></select>
    <input id="f-q" placeholder="在拍板卡裡找…"></div><div id="c-list"></div>`;
  const draw = () => {
    const sc = $('#f-s').value, st = $('#f-st').value, ts = terms($('#f-q').value);
    const list = S.cards.filter((c) => (!sc || c.code === sc) && (!st || c.status === st) && ts.every((t) => (c.decision + ' ' + (c.reason || '')).toLowerCase().includes(t)));
    $('#c-list').innerHTML = `<p class="muted small">${list.length} 張</p>` + (list.map((c) => cardHtml(c, ts)).join('') || '<p class="empty">沒有符合的拍板卡。</p>');
  };
  ['#f-s', '#f-st'].forEach((s) => ($(s).onchange = draw)); $('#f-q').oninput = draw; draw();
}

/* ── 管理（owner）：成員、可見範圍、匯入內容包 ── */
async function admin() {
  app.innerHTML = `<p class="eyebrow">管理</p><h1>成員、可見範圍、匯入</h1><div class="rule"></div>
    <div class="box"><h3 style="margin-top:0">成員（用 Google 帳號登入）</h3>
      <p class="muted small">家人要能登入，Google 帳號除了加在這裡，也要加進 Google Cloud OAuth 同意畫面的「測試使用者」（應用程式仍在測試模式時）。</p>
      <div id="m-list"><p class="loading">載入中…</p></div>
      <div class="row" style="margin-top:12px"><input id="m-email" type="email" placeholder="Gmail 地址" style="min-width:260px"><input id="m-name" placeholder="稱呼（例：太太）">
      <select id="m-role"><option value="family">家人（只看「家庭可看」）</option><option value="owner">管理者（看全部）</option></select><button id="m-add">加入</button></div></div>
    <div class="box"><h3 style="margin-top:0">可見範圍</h3><p class="muted small">預設只有你看得到；標成「家庭可看」的文件，家人登入後才看得到（拍板卡跟著文件走）。</p><div id="v-list"></div></div>
    <div class="box"><h3 style="margin-top:0">匯入內容包</h3>
      <p class="muted small">在電腦執行 <code>david-life-kb-private\\build.py</code>，選 <code>out\\dl_bundle.json</code>。同一 id 會覆蓋；內容包裡沒有的文件會刪除。可見範圍以網站上目前的設定為準，不會被內容包蓋掉。</p>
      <div class="row"><input id="imp-file" type="file" accept=".json,application/json"><button id="imp-go" disabled>匯入</button></div><div id="log" hidden></div></div>`;
  drawVis();
  if (DEV) { $('#m-list').innerHTML = '<p class="muted small">（本機預覽不連資料庫）</p>'; return; }
  await drawMembers();
  $('#m-add').onclick = async () => {
    const email = $('#m-email').value.trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return alert('請輸入正確的 Email');
    const { error } = await sb.from('dl_members').upsert({ email, name: $('#m-name').value.trim() || null, role: $('#m-role').value, active: true });
    if (error) return alert('加入失敗：' + error.message);
    $('#m-email').value = ''; $('#m-name').value = ''; drawMembers();
  };
  const fi = $('#imp-file'); fi.onchange = () => ($('#imp-go').disabled = !fi.files.length);
  $('#imp-go').onclick = () => importBundle(fi.files[0]);
}
async function drawMembers() {
  const { data, error } = await sb.from('dl_members').select('*').order('created_at');
  if (error) { $('#m-list').innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  $('#m-list').innerHTML = `<table class="list"><tr><th>Email</th><th>稱呼</th><th>角色</th><th>狀態</th><th></th></tr>${data.map((m) => {
    const me = m.email === S.email.toLowerCase();
    return `<tr><td>${esc(m.email)}${me ? '（你）' : ''}</td><td>${esc(m.name || '')}</td><td>${m.role === 'owner' ? '管理者' : '家人'}</td>
      <td>${m.active ? '<span class="ok">啟用</span>' : '<span class="muted">停用</span>'}</td>
      <td>${me ? '' : `<button class="small ghost" data-t="${esc(m.email)}">${m.active ? '停用' : '啟用'}</button>`}</td></tr>`; }).join('')}</table>`;
  $('#m-list').querySelectorAll('button[data-t]').forEach((b) => (b.onclick = async () => {
    const m = data.find((x) => x.email === b.dataset.t);
    const { error: e } = await sb.from('dl_members').update({ active: !m.active }).eq('email', m.email);
    if (e) alert(e.message); drawMembers();
  }));
}
function drawVis() {
  $('#v-list').innerHTML = `<table class="list"><tr><th>子系統</th><th>文件</th><th>類型</th><th>可見</th></tr>${[...S.items].sort((a, b) => a.code.localeCompare(b.code) || KORD[a.kind] - KORD[b.kind]).map((i) =>
    `<tr><td>${esc(i.code)}</td><td><a href="#/i/${encodeURIComponent(i.id)}">${esc(i.title)}</a></td><td>${KIND[i.kind]}</td>
    <td><select data-v="${esc(i.id)}"><option value="owner"${i.audience === 'owner' ? ' selected' : ''}>只有我</option><option value="family"${i.audience === 'family' ? ' selected' : ''}>家庭可看</option></select></td></tr>`).join('')}</table>`;
  $('#v-list').querySelectorAll('select[data-v]').forEach((s) => (s.onchange = () => setAudience(S.items.find((i) => i.id === s.dataset.v), s.value)));
}
async function importBundle(file) {
  const log = $('#log'); log.hidden = false; log.textContent = '';
  const say = (t, cls) => { log.innerHTML += `<span class="${cls || ''}">${esc(t)}</span>\n`; log.scrollTop = log.scrollHeight; };
  const btn = $('#imp-go'); btn.disabled = true;
  try {
    const b = JSON.parse(await file.text());
    if (b.app !== 'david-life-kb' || !Array.isArray(b.items)) throw new Error('這不是知識庫內容包（app 欄位不符）');
    say(`內容包 ${b.built_at}：${b.systems.length} 個子系統、${b.items.length} 份文件、${b.cards.length} 張拍板卡`);
    let r = await sb.from('dl_systems').upsert(b.systems); if (r.error) throw r.error; say('子系統 ✓', 'ok');
    const { data: cur, error: ce } = await sb.from('dl_items').select('id,audience'); if (ce) throw ce;
    const aud = Object.fromEntries(cur.map((x) => [x.id, x.audience]));
    for (let k = 0; k < b.items.length; k += 4) {
      const chunk = b.items.slice(k, k + 4).map((i) => ({ ...i, audience: aud[i.id] || i.audience, updated_at: new Date().toISOString() }));
      r = await sb.from('dl_items').upsert(chunk); if (r.error) throw r.error;
      say(`文件 ${Math.min(k + 4, b.items.length)} / ${b.items.length}`);
    }
    const ids = new Set(b.items.map((i) => i.id)); const stale = cur.map((x) => x.id).filter((id) => !ids.has(id));
    if (stale.length) { r = await sb.from('dl_items').delete().in('id', stale); if (r.error) throw r.error; say(`刪除內容包裡沒有的文件 ${stale.length} 份`); }
    r = await sb.from('dl_cards').delete().in('item_id', [...ids]); if (r.error) throw r.error;
    for (let k = 0; k < b.cards.length; k += 200) { r = await sb.from('dl_cards').insert(b.cards.slice(k, k + 200)); if (r.error) throw r.error; }
    say(`拍板卡 ${b.cards.length} 張 ✓`, 'ok');
    S.body = {}; await loadAll(); say('完成，已重新載入。', 'ok'); drawVis();
  } catch (e) { say('匯入失敗：' + (e.message || e), 'err'); }
  btn.disabled = false;
}

boot().catch((e) => gate('啟動失敗：' + esc(e.message || e)));
})();
