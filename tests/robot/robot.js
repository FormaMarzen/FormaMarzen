// Robot testujący aplikację Forma Marzeń na TESTOWEJ bazie danych.
// Loguje się jako administrator, trener i klubowicz, przechodzi przez wszystkie strony z menu
// danej roli i wykonuje najważniejsze czynności. Zbiera błędy i zrzuty ekranu.
//
// Uruchomienie (aplikacja musi działać lokalnie z .env.local wskazującym na projekt TEST):
//   BASE_URL=http://localhost:3100 TEST_URL=... TEST_ANON=... PASS_ADMIN=... PASS_TRENER=... PASS_KLIENT=... \
//   OUT_DIR=/tmp/robot node tests/robot/robot.js
//
// NIGDY nie uruchamiaj robota na prawdziwej bazie – sprawdzane jest to poniżej.

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3100';
const TEST_URL = process.env.TEST_URL || '';
const TEST_ANON = process.env.TEST_ANON || '';
const OUT_DIR = process.env.OUT_DIR || '/tmp/robot';
const PROD_REF = 'doooczvpurvypmzmbeiv';

if (!TEST_URL.includes('ypognkhsibobapmcesxd') || TEST_URL.includes(PROD_REF)) {
  console.error('STOP: robot działa wyłącznie na testowej bazie (FormaMarzen - TEST).');
  process.exit(2);
}

const ACCOUNTS = {
  admin: { email: 'maciejklaput@gmail.com', pass: process.env.PASS_ADMIN },
  trener: { email: 'trener.test@formamarzen.test', pass: process.env.PASS_TRENER },
  klubowicz: { email: 'klient.test@formamarzen.test', pass: process.env.PASS_KLIENT },
};

// Strony z menu każdej roli (src/app/layout.tsx)
const PAGES = {
  admin: ['/', '/raporty/klienci', '/moje-wyniki', '/moje-zapisy?ranking=true', '/analiza-formy', '/wydarzenia', '/wyzwania',
    '/baza-wiedzy', '/twoj-bonus', '/sklep', '/promocje', '/odziez', '/raporty/centrum', '/raporty/transakcje',
    '/raporty/zajecia-i-zapisy', '/raporty/automatyczne-zapisy', '/raporty/trenerzy', '/raporty/kalendarz',
    '/komunikacja/ogloszenia', '/komunikacja/historia-powiadomien', '/ustawienia/zajecia', '/ustawienia/zasady-zapisow',
    '/ustawienia/rodzaje-zajec', '/ustawienia/karnety', '/oferta-karnetow', '/ustawienia/kody-rabatowe',
    '/ustawienia/program-ambasador', '/ustawienia/zespol', '/regulamin'],
  trener: ['/', '/moje-zapisy', '/moje-wyniki', '/analiza-formy', '/wydarzenia', '/wyzwania', '/baza-wiedzy', '/odziez', '/sklep',
    '/oferta-karnetow', '/portfel', '/ambasador', '/promocje', '/regulamin'],
  klubowicz: ['/', '/karnet', '/twoj-bonus', '/moje-zapisy', '/moje-wyniki', '/analiza-formy', '/wydarzenia', '/wyzwania',
    '/baza-wiedzy', '/odziez', '/sklep', '/oferta-karnetow', '/portfel', '/ambasador', '/promocje', '/regulamin'],
};

// Strony administratora, na które klubowicz i trener NIE powinni wejść
const ADMIN_ONLY_PROBES = ['/raporty/klienci', '/ustawienia/karnety', '/komunikacja/ogloszenia'];

const results = [];
function record(role, area, name, ok, details = {}) {
  results.push({ role, area, name, ok, ...details });
  console.log(`${ok ? '✅' : '❌'} [${role}] ${area}: ${name}${details.note ? ' — ' + details.note : ''}`);
}

let api = null;
async function rest(pathAndQuery, method = 'get') {
  if (!api) {
    const { request } = require('playwright');
    api = await request.newContext({
      ...(process.env.https_proxy ? { proxy: { server: process.env.https_proxy } } : {}),
      extraHTTPHeaders: { apikey: TEST_ANON, Authorization: `Bearer ${TEST_ANON}` },
    });
  }
  const res = await api[method](`${TEST_URL}/rest/v1/${pathAndQuery}`);
  return method === 'get' ? res.json() : res.status();
}

function attachCollectors(page, sink) {
  page.on('pageerror', e => sink.push(`Błąd strony: ${e.message.slice(0, 200)}`));
  page.on('console', m => { if (m.type() === 'error') sink.push(`Konsola: ${m.text().slice(0, 200)}`); });
  page.on('response', r => {
    const u = r.url();
    if (r.status() >= 400 && (u.includes('/rest/v1/') || u.includes('/api/') || u.startsWith(BASE_URL))) {
      sink.push(`HTTP ${r.status()}: ${u.replace(TEST_URL, '').slice(0, 160)}`);
    }
  });
  page.on('dialog', d => d.accept().catch(() => {}));
}

async function waitForApp(page) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  for (let i = 0; i < 30; i++) {
    const loading = await page.locator('text=/Ładowanie/i').first().isVisible().catch(() => false);
    if (!loading) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1500);
}

async function login(page, role) {
  const { email, pass } = ACCOUNTS[role];
  await page.goto(BASE_URL + '/login');
  await page.fill('input[type=email]', email);
  await page.fill('input[type=password]', pass);
  await page.click('button[type=submit]');
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 30000 });
  await waitForApp(page);
}

async function visitPages(page, role, shotsDir) {
  for (const p of PAGES[role]) {
    const errors = [];
    const sink = [];
    // PRYWATNOŚĆ: jakie adresy e-mail klientów trafiły do przeglądarki na tej stronie
    // Dane „publiczne” w klubie (imię, nazwisko, zdjęcie – np. czat, ranking) vs pełny profil (telefon, portfel, karnety…)
    const PUBLIC_FIELDS = new Set(['id', 'Imię', 'Nazwisko', 'E-mail', 'avatarUrl', 'last_seen']);
    const foreignFull = new Set();
    const foreignBasic = new Set();
    page.on('response', async r => {
      if (!r.url().includes('/rest/v1/klienci')) return;
      try {
        const body = await r.json();
        (Array.isArray(body) ? body : [body]).forEach(row => {
          if (!row || typeof row !== 'object') return;
          const mail = String(row['E-mail'] || row.id || '').toLowerCase();
          if (mail === ACCOUNTS[role].email) return;
          const extra = Object.keys(row).filter(k => !PUBLIC_FIELDS.has(k));
          (extra.length ? foreignFull : foreignBasic).add(mail);
        });
      } catch (e) {}
    });
    const handlerPage = e => sink.push(e);
    attachCollectors(page, sink);
    let finalPath = '';
    let bodyLen = 0;
    try {
      const resp = await page.goto(BASE_URL + p, { timeout: 45000 });
      await waitForApp(page);
      finalPath = new URL(page.url()).pathname;
      bodyLen = (await page.innerText('body').catch(() => '')).trim().length;
      if (resp && resp.status() >= 400) errors.push(`Strona zwróciła ${resp.status()}`);
      const crash = await page.locator('text=/Application error|Unhandled Runtime Error|This page could not be found/i').first().isVisible().catch(() => false);
      if (crash) errors.push('Strona pokazuje komunikat błędu');
    } catch (e) {
      errors.push(`Nie udało się otworzyć: ${e.message.slice(0, 120)}`);
    }
    page.removeAllListeners('pageerror'); page.removeAllListeners('console'); page.removeAllListeners('response'); page.removeAllListeners('dialog');
    const all = [...errors, ...sink];
    const file = `${role}${p.replace(/[/?=&]/g, '_')}.png`;
    await page.screenshot({ path: path.join(shotsDir, file) }).catch(() => {});
    const redirected = finalPath && finalPath !== p.split('?')[0];
    if (role !== 'admin') {
      record(role, 'prywatność', `${p} – brak pełnych profili innych klientów`, foreignFull.size === 0, {
        note: [foreignFull.size ? `pełne profile ${foreignFull.size} innych osób` : '', foreignBasic.size ? `imiona/e-maile ${foreignBasic.size} osób (czat/ranking)` : ''].filter(Boolean).join('; '),
      });
    }
    record(role, 'strona', p, all.length === 0 && bodyLen > 50 && !redirected, {
      note: [redirected ? `przekierowano na ${finalPath}` : '', bodyLen <= 50 ? 'pusta strona' : '', ...all.slice(0, 5)].filter(Boolean).join(' | '),
      errors: all, finalPath, screenshot: file,
    });
  }
}

async function accessProbes(page, role) {
  if (role === 'admin') return;
  for (const p of ADMIN_ONLY_PROBES) {
    await page.goto(BASE_URL + p).catch(() => {});
    await waitForApp(page);
    const finalPath = new URL(page.url()).pathname;
    record(role, 'dostęp', `blokada panelu ${p}`, finalPath !== p, { note: `wynik: ${finalPath}`, finalPath });
  }
}

async function flowBooking(page, shotsDir) {
  const role = 'klubowicz';
  const [klient] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.klubowicz.email}`);
  // Sprzątanie po poprzednich uruchomieniach (tylko testowa baza)
  await rest(`zapisy_zajec?klient_id=eq.${klient.id}`, 'delete');
  const before = await rest(`zapisy_zajec?select=id,class_key,status&klient_id=eq.${klient.id}`);
  await page.goto(BASE_URL + '/');
  await waitForApp(page);
  const sink = []; attachCollectors(page, sink);
  const titles = page.locator('h3[title]');
  await titles.first().waitFor({ timeout: 15000 }).catch(() => {});
  const n = await titles.count();
  let booked = false;
  for (let i = 0; i < n && !booked; i++) {
    await titles.nth(i).scrollIntoViewIfNeeded().catch(() => {});
    await titles.nth(i).click({ timeout: 3000 }).catch(() => {});
    const btn = page.locator('button:has-text("Zapisz się na zajęcia")').first();
    if (await btn.isVisible({ timeout: 1500 }).catch(() => false) && await btn.isEnabled().catch(() => false)) {
      await btn.click();
      await page.waitForTimeout(3000);
      booked = true;
    } else {
      const close = page.locator('button:has-text("Zamknij")').last();
      if (await close.isVisible().catch(() => false)) await close.click().catch(() => {});
      else await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(300);
    }
  }
  await page.screenshot({ path: path.join(shotsDir, 'klubowicz_zapis.png') }).catch(() => {});
  const after = await rest(`zapisy_zajec?select=id,class_key,status&klient_id=eq.${klient.id}`);
  const newRows = after.filter(a => !before.some(b => b.id === a.id));
  record(role, 'czynność', 'zapis na trening', booked && newRows.length === 1, {
    note: booked ? `nowe zapisy w bazie: ${newRows.length}` : 'nie znaleziono zajęć z przyciskiem zapisu', errors: sink.slice(0, 5),
  });

  if (newRows.length === 1) {
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    const cancel = page.locator('button[title="Wypisz się z zajęć"]').first();
    await cancel.waitFor({ timeout: 30000 }).catch(() => {});
    if (await cancel.isVisible().catch(() => false)) {
      await cancel.click();
      await page.waitForTimeout(1500);
      const confirm = page.locator('button:has-text("Wypisz"), button:has-text("Tak"), button:has-text("Potwierdź")').last();
      if (await confirm.isVisible().catch(() => false)) await confirm.click().catch(() => {});
      await page.waitForTimeout(3000);
    }
    const final = await rest(`zapisy_zajec?select=id,status&id=eq.${newRows[0].id}`);
    record(role, 'czynność', 'wypis z treningu', final.length === 0 || (final[0].status && final[0].status !== 'zapisany'), {
      note: final.length === 0 ? 'zapis usunięty z bazy' : `status w bazie: ${final[0].status}`,
    });
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_wypis.png') }).catch(() => {});
  }
}

async function flowWalletTopup(page, shotsDir) {
  const role = 'klubowicz';
  await page.goto(BASE_URL + '/portfel');
  await waitForApp(page);
  let initResult = null;
  const startedAt = new Date(Date.now() - 5000).toISOString();
  page.on('response', async r => {
    if (r.url().endsWith('/api/autopay/init')) initResult = { status: r.status(), body: await r.json().catch(() => null) };
  });
  // Nie wychodzimy do bramki Autopay – zatrzymujemy przejście na zewnętrzny adres
  await page.route(/autopay\.(example|eu)/, route => route.fulfill({ status: 200, body: 'STOP – bramka platnosci (test)' }));
  const btn = page.locator('button:has-text("Doładuj portfel")').first();
  await btn.waitFor({ timeout: 30000 }).catch(() => {});
  if (await btn.isVisible().catch(() => false)) {
    await btn.click().catch(() => {});
    const amountInput = page.locator('input[placeholder*="50"]').first();
    if (await amountInput.isVisible({ timeout: 3000 }).catch(() => false)) await amountInput.fill('10');
    await page.locator('button:has-text("PRZEJDŹ DO PŁATNOŚCI")').first().click({ timeout: 3000 }).catch(() => {});
    for (let i = 0; i < 20 && !initResult; i++) await page.waitForTimeout(500);
  }
  await page.screenshot({ path: path.join(shotsDir, 'klubowicz_doladowanie.png') }).catch(() => {});
  await page.unroute(/autopay\.(example|eu)/);
  const [k] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.klubowicz.email}`);
  const pending = await rest(`autopay_transakcje?select=id,amount,status&user_id=eq.${k.id}&created_at=gte.${startedAt}`);
  const ok = !!initResult && initResult.status === 200 && pending.some(t => Number(t.amount) === 10 && t.status === 'pending');
  record(role, 'czynność', 'start płatności Autopay (doładowanie portfela)', ok, {
    note: initResult ? `odpowiedź serwera ${initResult.status}, płatność w bazie: ${pending.length ? 'tak' : 'nie'}` : 'płatność nie wystartowała',
  });
}

async function flowAdminClients(page) {
  await page.goto(BASE_URL + '/raporty/klienci');
  await waitForApp(page);
  const visible = await page.locator('text=Testowy').first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
  record('admin', 'czynność', 'lista klientów pokazuje klientów', visible, { note: visible ? '' : 'nie widać klienta testowego' });
}

async function flowTrainerSchedule(page) {
  await page.goto(BASE_URL + '/');
  await waitForApp(page);
  const tiles = await page.locator('h3[title]').first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
  record('trener', 'czynność', 'grafik trenera pokazuje zajęcia', tiles, { note: tiles ? '' : 'brak zajęć w grafiku' });
}

(async () => {
  const shotsDir = path.join(OUT_DIR, 'zrzuty');
  fs.mkdirSync(shotsDir, { recursive: true });
  const browser = await chromium.launch(process.env.https_proxy ? { proxy: { server: process.env.https_proxy, bypass: 'localhost,127.0.0.1' } } : {});
  for (const role of Object.keys(ACCOUNTS)) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    try {
      await login(page, role);
      record(role, 'logowanie', 'logowanie', true);
    } catch (e) {
      record(role, 'logowanie', 'logowanie', false, { note: e.message.slice(0, 120) });
      await ctx.close();
      continue;
    }
    if (!process.env.ONLY_FLOWS) await visitPages(page, role, shotsDir);
    await accessProbes(page, role);
    if (role === 'klubowicz') {
      await flowBooking(page, shotsDir);
      await flowWalletTopup(page, shotsDir);
    }
    if (role === 'admin') await flowAdminClients(page);
    if (role === 'trener') await flowTrainerSchedule(page);
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPODSUMOWANIE: ${results.length - failed}/${results.length} OK`);
})();
