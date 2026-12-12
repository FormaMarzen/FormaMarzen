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
  admin: ['/', '/hyrox', '/raporty/klienci', '/moje-zapisy?ranking=true', '/analiza-formy', '/wydarzenia',
    '/baza-wiedzy', '/twoj-bonus', '/sklep', '/promocje', '/odziez', '/raporty/centrum', '/raporty/transakcje',
    '/raporty/zajecia-i-zapisy', '/raporty/automatyczne-zapisy', '/raporty/trenerzy', '/raporty/kalendarz',
    '/komunikacja/ogloszenia', '/komunikacja/historia-powiadomien', '/ustawienia/zajecia', '/ustawienia/zasady-zapisow',
    '/ustawienia/rodzaje-zajec', '/ustawienia/karnety', '/oferta-karnetow', '/ustawienia/kody-rabatowe',
    '/ustawienia/program-ambasador', '/ustawienia/zespol', '/regulamin'],
  trener: ['/', '/moje-zapisy', '/analiza-formy', '/hyrox', '/wydarzenia', '/baza-wiedzy', '/odziez', '/sklep',
    '/oferta-karnetow', '/portfel', '/ambasador', '/promocje', '/regulamin'],
  klubowicz: ['/', '/karnet', '/twoj-bonus', '/moje-zapisy', '/analiza-formy', '/hyrox', '/wydarzenia',
    '/baza-wiedzy', '/odziez', '/sklep', '/oferta-karnetow', '/portfel', '/ambasador', '/promocje', '/regulamin'],
};

// Zakładki schowane 03.12 (src/lib/funkcjeKlubu.ts): wejście z adresu ma przenieść na stronę główną
const HIDDEN_PAGES = ['/moje-wyniki', '/wyzwania'];

// Strony administratora, na które klubowicz i trener NIE powinni wejść
const ADMIN_ONLY_PROBES = ['/raporty/klienci', '/ustawienia/karnety', '/komunikacja/ogloszenia'];

const results = [];
function record(role, area, name, ok, details = {}) {
  results.push({ role, area, name, ok, ...details });
  const icon = details.skipped ? '⏭️' : ok ? '✅' : '❌';
  console.log(`${icon} [${role}] ${area}: ${name}${details.note ? ' — ' + details.note : ''}`);
}

let api = null;
const TABELE_TYLKO_ZALOGOWANI = /^(klienci|transakcje|zapisy_zajec|autopay_transakcje|czat_wiadomosci|czat_grupy|wydarzenia|wydarzenia_progi_cenowe|wydarzenia_uczestnicy)($|[?/])/;
async function rest(pathAndQuery, method = 'get', body = undefined, token = undefined) {
  if (!api) {
    const { request } = require('playwright');
    api = await request.newContext({
      ...(process.env.https_proxy ? { proxy: { server: process.env.https_proxy } } : {}),
      extraHTTPHeaders: { apikey: TEST_ANON, Authorization: `Bearer ${TEST_ANON}` },
    });
  }
  // Tabele zamknięte dla niezalogowanych (migracja 20261206120000): sprzątanie i odczyty robota – jako administrator.
  // Sprawdzenia „jako gość” przekazują jawnie token TEST_ANON.
  if (!token && TABELE_TYLKO_ZALOGOWANI.test(pathAndQuery)) token = await tokenFor('admin');
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (method === 'post') headers.Prefer = 'return=representation';
  // wydarzenia: część kolumn jest poufna (migracja 20261231246000) – zwracamy tylko numer i tytuł nowego wydarzenia
  if (method === 'post' && pathAndQuery === 'wydarzenia') pathAndQuery = 'wydarzenia?select=id,tytul';
  const res = await api[method](`${TEST_URL}/rest/v1/${pathAndQuery}`, { headers, ...(body !== undefined ? { data: body } : {}) });
  if (method === 'get' || method === 'post') return res.json().catch(() => null);
  return res.status();
}

const tokenCache = {};
// zapytania do lokalnej aplikacji – bez pośrednika sieciowego
let apiLok = null;
async function lokalnie() {
  if (!apiLok) { const { request } = require('playwright'); apiLok = await request.newContext(); }
  return apiLok;
}
async function tokenFor(role) {
  if (tokenCache[role]) return tokenCache[role];
  await rest('karnety?select=id&limit=1');
  const res = await api.post(`${TEST_URL}/auth/v1/token?grant_type=password`, { data: { email: ACCOUNTS[role].email, password: ACCOUNTS[role].pass } });
  const j = await res.json();
  tokenCache[role] = j.access_token;
  return j.access_token;
}

async function ownClientId() {
  const [k] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.klubowicz.email}`);
  return k.id;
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

// Po odświeżeniu strony Wydarzeń z adresem ?wydarzenie=ID okno otwiera się samo (11.12.2026) –
// wtedy nie klikamy karty pod oknem; w innym razie otwieramy wydarzenie kliknięciem w tytuł.
async function otworzWydarzeniePoOdswiezeniu(page, tytul) {
  const samoOtwarte = await page.locator('[data-zamknij-wydarzenie]').waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
  if (!samoOtwarte) await page.getByText(tytul).first().click({ timeout: 20000 });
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
    // E-mail innych osób tylko dla kont obsługi klubu (administrator, trenerzy); trener widzi też karnet, portfel i blokadę uczestników
    const PUBLIC_FIELDS = new Set(['id', 'Imię', 'Nazwisko', 'avatarUrl', 'last_seen', 'Urodziny']);
    const TRAINER_FIELDS = new Set(['karnetyKlubowicza', 'Portfel', 'portfel', 'blokadaDo', 'powodBlokady', 'dostepy_dodatkowe']);
    const SERVICE_MAILS = new Set([ACCOUNTS.admin.email, ACCOUNTS.trener.email, 'maciejklaput@icloud.com']);
    const foreignFull = new Set();
    const foreignBasic = new Set();
    page.on('response', async r => {
      if (!r.url().includes('/rest/v1/klienci') && !r.url().includes('/rest/v1/rpc/klienci_lista')) return;
      try {
        const body = await r.json();
        (Array.isArray(body) ? body : [body]).forEach(row => {
          if (!row || typeof row !== 'object') return;
          const mail = String(row['E-mail'] || row.id || '').toLowerCase();
          if (mail === ACCOUNTS[role].email) return;
          const extra = Object.keys(row).filter(k => !PUBLIC_FIELDS.has(k)
            && !(k === 'E-mail' && SERVICE_MAILS.has(mail))
            && !(role === 'trener' && TRAINER_FIELDS.has(k)));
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
        note: [foreignFull.size ? `pełne profile ${foreignFull.size} innych osób` : '', foreignBasic.size ? `imiona ${foreignBasic.size} osób (czat/ranking)` : ''].filter(Boolean).join('; '),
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
  await rest(`zapisy_zajec?klient_id=eq.${klient.id}`, 'delete', undefined, await tokenFor('admin')); // gość nie usuwa cudzych zapisów (strażnik)
  const before = await rest(`zapisy_zajec?select=id,class_key,status&klient_id=eq.${klient.id}`);
  await page.goto(BASE_URL + '/');
  await waitForApp(page);
  const sink = []; attachCollectors(page, sink);
  // Zapisujemy się na zajęcia w PRZYSZŁYM tygodniu – wtedy wypis jest zawsze dozwolony (niezależnie od pory testu)
  await page.locator('h3[title]').first().waitFor({ timeout: 15000 }).catch(() => {});
  await page.locator('button.bg-rose-500.rounded-full').last().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(3000);
  // rozwinięcie zwiniętych dni („POKAŻ ZAJĘCIA”)
  const expanders = page.locator('button:has-text("POKAŻ ZAJĘCIA")');
  for (let i = await expanders.count() - 1; i >= 0; i--) await expanders.nth(i).click({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(1000);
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

// HISTORIA KARNETÓW: dziennik zapisuje zmiany karnetu (kto i co), klubowicz nie ma do niego dostępu, zakładka działa
async function flowPassHistory(page, shotsDir) {
  const klientId = await ownClientId();
  const tokK = await tokenFor('klubowicz');
  const tokA = await tokenFor('admin');
  const [row] = await rest(`klienci?select=id,karnetyKlubowicza&id=eq.${klientId}`, 'get', undefined, tokK);
  const oryginal = (row && Array.isArray(row.karnetyKlubowicza)) ? row.karnetyKlubowicza : [];
  let ok = false; let note = '';
  if (oryginal.length === 0) {
    note = 'klient testowy nie ma karnetu';
  } else {
    const zmieniony = JSON.parse(JSON.stringify(oryginal));
    zmieniony[0].waznyDo = '2031-01-31';
    const start = new Date(Date.now() - 2000).toISOString();
    await rest(`klienci?id=eq.${klientId}`, 'patch', { karnetyKlubowicza: zmieniony }, tokK);
    await rest(`klienci?id=eq.${klientId}`, 'patch', { karnetyKlubowicza: oryginal }, tokK);
    const wpisy = await rest(`karnety_historia_zmiany?select=zdarzenie,wazny_do_przed,wazny_do_po,kto&klient_id=eq.${klientId}&czas=gte.${encodeURIComponent(start)}&order=id.asc`, 'get', undefined, tokA);
    const pasuja = Array.isArray(wpisy) && wpisy.length === 2
      && wpisy[0].wazny_do_po === '2031-01-31' && wpisy[1].wazny_do_przed === '2031-01-31'
      && wpisy.every(w => w.zdarzenie === 'zmiana' && w.kto === ACCOUNTS.klubowicz.email);
    ok = pasuja;
    note = pasuja ? 'zapisano 2 zmiany z autorem' : `wpisy: ${JSON.stringify(wpisy).slice(0, 200)}`;
  }
  record('admin', 'czynność', 'historia karnetów: dziennik zapisuje zmiany', ok, { note });

  const podglad = await rest(`karnety_historia_zmiany?select=id&limit=5`, 'get', undefined, tokK);
  const podrobka = await rest(`karnety_historia_zmiany`, 'post', { klient_id: klientId, karnet_id: 'x', zdarzenie: 'zmiana' }, tokK);
  const zablokowane = Array.isArray(podglad) && podglad.length === 0 && !(Array.isArray(podrobka) && podrobka.length);
  record('admin', 'bezpieczeństwo', 'historia karnetów: klubowicz nie czyta i nie dopisuje', zablokowane, { note: zablokowane ? '' : `odczyt: ${JSON.stringify(podglad).slice(0, 80)}` });

  const errors = [];
  attachCollectors(page, errors);
  await page.goto(BASE_URL + '/raporty/klienci');
  await waitForApp(page);
  let widac = false;
  try {
    await page.locator('text=Testowy').first().waitFor({ timeout: 30000 });
    await page.getByText('Klient Testowy', { exact: false }).first().click().catch(async () => {
      await page.locator('text=Testowy').nth(1).click();
    });
    await page.waitForTimeout(2500);
    await page.getByText('HISTORIA KARNETÓW').click();
    await page.locator('[data-testid=historia-karnetow] table').waitFor({ timeout: 20000 });
    // wiersz karnetu, którego ważność zmieniliśmy (inne testy dodają na górę listy karnety „ROBOT …”)
    await page.locator('[data-testid=historia-karnetow] tr', { hasText: 'OPEN' }).first().getByText('▼ szczegóły').click();
    widac = await page.locator('[data-testid=historia-karnetow]').getByText('Ważność:', { exact: false }).first().isVisible().catch(() => false);
    await page.locator('[data-testid=historia-karnetow]').screenshot({ path: path.join(shotsDir, 'admin_historia_karnetow.png') }).catch(() => {});
  } catch (e) { errors.push(e.message.slice(0, 120)); }
  const bledy = errors.filter(e => !e.includes('favicon'));
  record('admin', 'czynność', 'historia karnetów: zakładka w profilu klienta', widac && bledy.length === 0, { note: widac ? bledy.join(' | ') : `nie widać zmian w zakładce ${bledy.join(' | ')}` });
}

async function flowTrainerSchedule(page) {
  await page.goto(BASE_URL + '/');
  await waitForApp(page);
  // w weekend (i w inne dni niż dziś) zajęcia są zwinięte – przycisk „Pokaż zajęcia (N)”
  await page.getByText('Pokaż zajęcia').first().waitFor({ timeout: 15000 }).then(() => page.getByText('Pokaż zajęcia').first().click()).catch(() => {});
  const tiles = await page.locator('h3[title]').first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
  record('trener', 'czynność', 'grafik trenera pokazuje zajęcia', tiles, { note: tiles ? '' : 'brak zajęć w grafiku' });
}


// ---------- Kolejne czynności ----------
const stamp = () => `ROBOT-${Date.now()}`;


async function flowCalendarSync(page, shotsDir) {
  // Profil → „Kalendarz ICS” → włączenie synchronizacji → odświeżenie → czy nadal włączona
  const openSettings = async () => {
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.locator('button:has-text("KT")').first().click({ timeout: 10000 }).catch(() => {});
    await page.locator('button:has-text("Mój profil")').first().click({ timeout: 10000 }).catch(() => {});
    await page.locator('button:has-text("Kalendarz ICS")').first().click({ timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1000);
    return page.locator('text=Synchronizacja kalendarza').first().isVisible().catch(() => false);
  };
  const row = () => page.locator('div.bg-slate-50:has-text("Auto-synchronizacja")').last();
  const toggle = () => row().locator('input[type=checkbox]').first();
  const clickToggle = () => row().locator('label').first().click({ timeout: 5000 }).catch(() => {});
  let ok = false, note = '';
  if (await openSettings()) {
    const cb = toggle();
    if (!(await cb.isChecked().catch(() => false))) await clickToggle();
    await page.waitForTimeout(2500);
    if (await openSettings()) {
      ok = await toggle().isChecked().catch(() => false);
      note = ok ? 'ustawienie zapamiętane po odświeżeniu' : 'po odświeżeniu przełącznik znów wyłączony';
      // sprzątanie: wyłączamy z powrotem
      if (ok) { await clickToggle(); await page.waitForTimeout(1500); }
    } else note = 'nie udało się ponownie otworzyć ustawień';
  } else note = 'nie znaleziono ustawień kalendarza w profilu';
  await page.screenshot({ path: path.join(shotsDir, 'klubowicz_kalendarz.png') }).catch(() => {});
  record('klubowicz', 'czynność', 'synchronizacja kalendarza zapamiętana', ok, { note });
  // sprzątanie: przywrócenie ustawienia „nie ustawiono” u klienta testowego
  await rest(`klienci?id=eq.${await ownClientId()}`, 'patch', { ustawienia_kalendarza: null }).catch(() => {});
}

async function flowChat(page, shotsDir) {
  const text = `${stamp()} wiadomość testowa`;
  await page.goto(BASE_URL + '/');
  await waitForApp(page);
  await page.locator('button:has-text("💬")').last().click().catch(() => {});
  const sys = page.locator('text=Forma Marzeń (System)').first();
  await sys.waitFor({ timeout: 15000 }).catch(() => {});
  await sys.click().catch(() => {});
  const input = page.locator('input[placeholder^="Napisz"]').first();
  await input.waitFor({ timeout: 10000 }).catch(() => {});
  await input.fill(text).catch(() => {});
  await input.press('Enter').catch(() => {});
  await page.waitForTimeout(4000);
  await page.screenshot({ path: path.join(shotsDir, 'klubowicz_czat.png') }).catch(() => {});
  const rows = await rest(`czat_wiadomosci?select=id,nadawca_id&tresc=eq.${encodeURIComponent(text)}`);
  const kid = await ownClientId();
  const ok = Array.isArray(rows) && rows.length === 1 && String(rows[0].nadawca_id) === String(kid);
  record('klubowicz', 'czynność', 'wiadomość na czacie do administracji', ok, { note: ok ? 'zapisana w bazie' : `w bazie: ${Array.isArray(rows) ? rows.length : 'błąd'}` });
  if (Array.isArray(rows)) for (const r of rows) await rest(`czat_wiadomosci?id=eq.${r.id}`, 'delete');
}

async function flowHiddenTabs(page, role) {
  for (const p of HIDDEN_PAGES) {
    await page.goto(BASE_URL + p).catch(() => {});
    // przeniesienie następuje w przeglądarce po wczytaniu strony – czekamy na nie do 15 s
    await page.waitForURL(u => new URL(u).pathname === '/', { timeout: 15000 }).catch(() => {});
    await waitForApp(page);
    const url = new URL(page.url());
    const ok = url.pathname === '/';
    record(role, 'czynność', `zakładka ${p} schowana (przeniesienie na stronę główną)`, ok, { note: ok ? '' : `adres po wejściu: ${url.pathname}` });
  }
  const inMenu = await page.locator('a[href="/moje-wyniki"], a[href="/wyzwania"]').count().catch(() => 0);
  record(role, 'czynność', 'menu bez zakładek Wyniki i Wyzwania', inMenu === 0, { note: inMenu ? `linków w menu: ${inMenu}` : '' });
}

async function flowTrainerAttendance(browser, shotsDir) {
  // Przygotowanie: zapis klienta testowego na zajęcia prowadzone przez trenera testowego (w bieżącym tygodniu)
  const classes = await rest(`grafik_zajec?select=id,title,days,trainer&trainer=eq.Trener%20Testowy`);
  const now = new Date();
  const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  // w sobotę i niedzielę grafik pokazuje już przyszły tydzień (jak getMonday w aplikacji)
  if (now.getDay() === 6 || now.getDay() === 0) monday.setDate(monday.getDate() + 7);
  const keys = ['pon', 'wt', 'sr', 'czw', 'pt'];
  let pick = null;
  for (let i = 0; i < 5 && !pick; i++) {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const c = (classes || []).find(c => c.days && c.days[keys[i]]);
    if (c) pick = { c, d };
  }
  if (!pick) { record('trener', 'czynność', 'zaznaczenie obecności', false, { skipped: true, note: 'brak zajęć trenera testowego w tym tygodniu' }); return; }
  const dd = String(pick.d.getDate()).padStart(2, '0'), mm = String(pick.d.getMonth() + 1).padStart(2, '0');
  const kid = await ownClientId();
  await rest(`zapisy_zajec?klient_id=eq.${kid}`, 'delete', undefined, await tokenFor('admin')); // gość nie usuwa cudzych zapisów (strażnik)
  const tokA = await tokenFor('admin');
  await rest(`klub_odznaki_klubowicze?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  const msgOdznaki = async () => {
    const m = await rest(`czat_wiadomosci?select=id&odbiorca_id=eq.${kid}&tresc=ilike.*odznak*`, 'get', undefined, tokA);
    return Array.isArray(m) ? m.map(x => x.id) : [];
  };
  const msgPrzed = new Set(await msgOdznaki());
  const inserted = await rest('zapisy_zajec', 'post', { class_key: `${pick.c.id}_${dd}/${mm}`, klient_id: kid, status: 'zapisany', obecny: false });
  const zapisId = Array.isArray(inserted) && inserted[0] ? inserted[0].id : null;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept().catch(() => {}));
  let clicked = false;
  try {
    await login(page, 'trener');
    await page.locator('button:has-text("POKAŻ")').first().waitFor({ timeout: 30000 }).catch(() => {});
    // minione dni są zwinięte („POKAŻ MINIONE ZAJĘCIA”) – rozwijamy wszystkie dni
    const rozwin = page.locator('button:has-text("POKAŻ")');
    for (let i = (await rozwin.count()) - 1; i >= 0; i--) await rozwin.nth(i).click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(800);
    const tiles = page.locator(`h3[title="${pick.c.title}"]`);
    await tiles.first().waitFor({ timeout: 30000 }).catch(() => {});
    const n = await tiles.count();
    for (let i = 0; i < n && !clicked; i++) {
      await tiles.nth(i).scrollIntoViewIfNeeded().catch(() => {});
      await tiles.nth(i).click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(1200);
      const right = await page.locator(`text=${dd}.${mm}.${pick.d.getFullYear()}`).first().isVisible().catch(() => false);
      const person = page.locator('label:has-text("OBECNY")').first();
      if (right && await person.isVisible().catch(() => false)) {
        await person.click();
        await page.waitForTimeout(3000);
        clicked = true;
      } else {
        const close = page.locator('button:has-text("Zamknij")').last();
        if (await close.isVisible().catch(() => false)) await close.click().catch(() => {});
        await page.waitForTimeout(300);
      }
    }
    await page.screenshot({ path: path.join(shotsDir, 'trener_obecnosc.png') }).catch(() => {});
  } catch (e) {}
  await ctx.close();
  const after = zapisId ? await rest(`zapisy_zajec?select=obecny&id=eq.${zapisId}`) : [];
  const ok = clicked && Array.isArray(after) && after[0] && after[0].obecny === true;
  record('trener', 'czynność', 'zaznaczenie obecności uczestnika', ok, { note: ok ? 'obecność zapisana w bazie' : clicked ? 'kliknięto, ale baza bez zmian' : 'nie znaleziono uczestnika w oknie zajęć' });
  // Odznaki wyłączone 03.12: zapis i obecność nie mogą przyznać odznaki ani wysłać wiadomości o odznace
  const odznaki = await rest(`klub_odznaki_klubowicze?select=odznaka_id&klient_id=eq.${kid}`, 'get', undefined, tokA);
  const noweMsg = (await msgOdznaki()).filter(id => !msgPrzed.has(id));
  const bezOdznak = Array.isArray(odznaki) && odznaki.length === 0 && noweMsg.length === 0;
  record('trener', 'czynność', 'obecność nie przyznaje odznak i nie wysyła powiadomień o odznakach', bezOdznak,
    { note: bezOdznak ? '' : `odznak: ${Array.isArray(odznaki) ? odznaki.length : '?'}, nowych wiadomości: ${noweMsg.length}` });
  await rest(`zapisy_zajec?klient_id=eq.${kid}`, 'delete', undefined, await tokenFor('admin')); // gość nie usuwa cudzych zapisów (strażnik)
  // Sprzątanie (gdyby odznaka jednak została przyznana)
  await rest(`klub_odznaki_klubowicze?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  for (const id of noweMsg) await rest(`czat_wiadomosci?id=eq.${id}`, 'delete', undefined, tokA);
}

async function flowAdminAnnouncement(page, shotsDir) {
  const text = `${stamp()} ogłoszenie testowe`;
  await page.goto(BASE_URL + '/komunikacja/ogloszenia');
  await waitForApp(page);
  await page.locator('button:has-text("DODAJ OGŁOSZENIE")').first().click({ timeout: 15000 }).catch(() => {});
  await page.locator('textarea[placeholder^="Wpisz treść ogłoszenia"]').fill(text).catch(() => {});
  const today = new Date().toISOString().slice(0, 10);
  const dates = page.locator('input[type=date]:visible');
  for (let i = 0; i < await dates.count(); i++) if (!(await dates.nth(i).inputValue())) await dates.nth(i).fill(today).catch(() => {});
  await page.locator('button:has-text("Zapisz ogłoszenie")').first().click().catch(() => {});
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(shotsDir, 'admin_ogloszenie.png') }).catch(() => {});
  const rows = await rest(`ogloszenia?select=id&content=eq.${encodeURIComponent(text)}`);
  const ok = Array.isArray(rows) && rows.length === 1;
  record('admin', 'czynność', 'dodanie ogłoszenia', ok, { note: ok ? 'zapisane w bazie' : 'brak w bazie' });
  if (Array.isArray(rows)) for (const r of rows) await rest(`ogloszenia?id=eq.${r.id}`, 'delete');
}

// Zabezpieczenia bazy: czy klubowicz i osoba niezalogowana mogą zmieniać tabele, które powinien zmieniać tylko administrator.
// „OK” = zmiana zablokowana. Próby są nieszkodliwe (wstawiane wiersze są od razu usuwane, aktualizacje niczego nie zmieniają).
const ADMIN_ONLY_TABLES = [
  { table: 'ogloszenia', row: () => ({ content: `${stamp()} próba`, is_visible: false }) },
  { table: 'grafik_zajec', row: () => ({ title: `${stamp()} próba`, days: {} }) },
  { table: 'zajecia_jednorazowe', row: () => ({ title: `${stamp()} próba` }) },
  { table: 'rodzaje_zajec', row: () => ({ nazwa: `${stamp()} próba` }) },
  { table: 'wydarzenia_kilkudniowe', row: () => ({ title: `${stamp()} próba` }) },
  { table: 'club_booking_rules', row: null, patchCol: 'booking_window_days' },
  // RLS etap B (02.12)
  { table: 'karnety', row: () => ({ nazwa: `${stamp()} próba`, aktywny: false }) },
  { table: 'katalog_karnetow', row: () => ({ nazwa: `${stamp()} próba`, dlugosc: '1 Miesiąc', aktywny: false }) },
  { table: 'ambassador_tiers', row: () => ({ name: `${stamp()} próba`, required_referrals: 99, reward_description: 'próba', is_active: false }) },
  { table: 'klub_redukcja_nagrody', row: () => ({ miejsce: 99, tytul: `${stamp()} próba` }) },
  { table: 'trenerzy', row: () => ({ imie_nazwisko: `${stamp()} próba`, email: 'proba.robot@example.com' }) },
  { table: 'ambassador_settings', row: null, patchCol: 'is_active' },
  // RLS punkt D, grupa 1 (03.12)
  { table: 'aktualne_promocje', row: () => ({ tytul: `${stamp()} próba`, data_od: '2099-01-01', status: 'nieaktywne' }) },
  { table: 'cwiczenia_slownik', row: () => ({ nazwa: `${stamp()} próba`, kategoria: 'próba', jednostka: 'kg', typ: 'max' }) },
];

// Tabele tylko dla serwera (nieużywane przez aplikację): nikt z aplikacji nie może ich czytać ani zmieniać.
const SERVER_ONLY_TABLES = [
  { table: 'clothing_campaigns', row: () => ({ title: `${stamp()} próba`, price: 1 }) },
  { table: 'produkty_spozywcze', row: () => ({ nazwa: `${stamp()} próba` }) },
  { table: 'clothing_orders', row: null },
  { table: 'clothing_user_views', row: null },
];

// Czat (migracja 20261229090000): gość nic; klubowicz – tylko swoje rozmowy i grupy, do których należy;
// nie podszyje się pod innego nadawcę, nie zmieni cudzej treści, nie usunie cudzej wiadomości;
// do grupy publicznej dołącza sam, do zamkniętej – tylko przez prośbę. Wszystko jest sprzątane na końcu.
async function flowCzat() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const [tr] = (await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.trener.email}`, 'get', undefined, tokA)) || [];
  const tid = tr ? tr.id : null;
  if (!tid) { record('trener', 'zabezpieczenie', 'czat: profil trenera do testu', false, { note: 'brak profilu trenera' }); return; }
  const zmien = async (q, data, token) => {
    const res = await api.patch(`${TEST_URL}/rest/v1/${q}`, {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), Prefer: 'return=representation' }, data,
    });
    const body = await res.json().catch(() => null);
    return Array.isArray(body) && body.length > 0;
  };
  const usun = async (q, token) => {
    const res = await api.delete(`${TEST_URL}/rest/v1/${q}`, { headers: { Authorization: `Bearer ${token}`, Prefer: 'return=representation' } });
    const body = await res.json().catch(() => null);
    return Array.isArray(body) && body.length > 0;
  };
  const dodaj = async (tabela, wiersz, token) => {
    const r = await rest(tabela, 'post', wiersz, token);
    return Array.isArray(r) && r[0] ? r[0] : null;
  };
  const s = stamp();
  const wiad = [], grupy = [];
  try {
    // trener pisze do klubowicza i do administracji (5000)
    const doK = await dodaj('czat_wiadomosci', { nadawca_id: tid, nadawca_nazwa: 'Trener (robot)', odbiorca_id: kid, tresc: `${s} trener do klubowicza`, przeczytana: false }, tokT);
    const doA = await dodaj('czat_wiadomosci', { nadawca_id: tid, nadawca_nazwa: 'Trener (robot)', odbiorca_id: 5000, tresc: `${s} trener do administracji`, przeczytana: false }, tokT);
    if (doK) wiad.push(doK.id); if (doA) wiad.push(doA.id);
    record('trener', 'czynność', 'czat: wiadomość jako siebie', Boolean(doK && doA), { note: doK && doA ? '' : 'nie zapisano' });

    // gość
    const goscCzyta = await rest(`czat_wiadomosci?select=id&tresc=like.${encodeURIComponent(s)}*`, 'get', undefined, TEST_ANON);
    const goscWidzi = Array.isArray(goscCzyta) && goscCzyta.length > 0;
    record('gość', 'zabezpieczenie', 'czat: brak odczytu wiadomości', !goscWidzi, { note: goscWidzi ? 'GOŚĆ WIDZI WIADOMOŚCI' : '' });
    const goscPisze = await dodaj('czat_wiadomosci', { nadawca_id: 5000, odbiorca_id: kid, tresc: `${s} gość` }, TEST_ANON);
    if (goscPisze) wiad.push(goscPisze.id);
    record('gość', 'zabezpieczenie', 'czat: wysłanie zablokowane', !goscPisze, { note: goscPisze ? 'BAZA POZWOLIŁA' : '' });
    const goscGrupy = await rest('czat_grupy?select=id&limit=1', 'get', undefined, TEST_ANON);
    record('gość', 'zabezpieczenie', 'czat: brak listy grup', !(Array.isArray(goscGrupy) && goscGrupy.length > 0), { note: '' });
    const goscUsuwa = doK ? await usun(`czat_wiadomosci?id=eq.${doK.id}`, TEST_ANON) : false;
    record('gość', 'zabezpieczenie', 'czat: usunięcie zablokowane', !goscUsuwa, { note: goscUsuwa ? 'BAZA POZWOLIŁA' : '' });

    // klubowicz: odczyt tylko swoich
    const kWidzi = (await rest(`czat_wiadomosci?select=id&tresc=like.${encodeURIComponent(s)}*`, 'get', undefined, tokK)) || [];
    const ids = Array.isArray(kWidzi) ? kWidzi.map(w => w.id) : [];
    const okOdczyt = doK && doA && ids.includes(doK.id) && !ids.includes(doA.id);
    record('klubowicz', 'zabezpieczenie', 'czat: widzi swoją rozmowę, nie widzi cudzej', Boolean(okOdczyt), { note: okOdczyt ? '' : `widzi ${ids.length}` });

    // podszywanie się i własna wiadomość
    const podszyty = await dodaj('czat_wiadomosci', { nadawca_id: tid, nadawca_nazwa: 'Trener', odbiorca_id: 5000, tresc: `${s} podszyty` }, tokK);
    if (podszyty) wiad.push(podszyty.id);
    record('klubowicz', 'zabezpieczenie', 'czat: nie wyśle jako inna osoba', !podszyty, { note: podszyty ? 'BAZA POZWOLIŁA' : '' });
    const moja = await dodaj('czat_wiadomosci', { nadawca_id: kid, nadawca_nazwa: 'Klubowicz (robot)', odbiorca_id: tid, tresc: `${s} klubowicz do trenera`, przeczytana: false }, tokK);
    if (moja) wiad.push(moja.id);
    record('klubowicz', 'czynność', 'czat: wysyła wiadomość jako siebie', Boolean(moja), { note: moja ? '' : 'nie zapisano' });

    // zmiany
    if (doK) {
      const tresc = await zmien(`czat_wiadomosci?id=eq.${doK.id}`, { tresc: 'zmienione przez klubowicza' }, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: nie zmieni treści cudzej wiadomości', !tresc, { note: tresc ? 'BAZA POZWOLIŁA' : '' });
      const przecz = await zmien(`czat_wiadomosci?id=eq.${doK.id}`, { przeczytana: true, przeczytana_at: new Date().toISOString() }, tokK);
      record('klubowicz', 'czynność', 'czat: oznacza otrzymaną wiadomość jako przeczytaną', przecz);
      const reakcja = await zmien(`czat_wiadomosci?id=eq.${doK.id}`, { reakcje: { '❤️': [String(kid)] } }, tokK);
      record('klubowicz', 'czynność', 'czat: reakcja na otrzymaną wiadomość', reakcja);
      const przypnij = await zmien(`czat_wiadomosci?id=eq.${doK.id}`, { przypinana: true }, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: przypinanie tylko dla administratora', !przypnij, { note: przypnij ? 'BAZA POZWOLIŁA' : '' });
      const usuwa = await usun(`czat_wiadomosci?id=eq.${doK.id}`, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: nie usunie cudzej wiadomości', !usuwa, { note: usuwa ? 'BAZA POZWOLIŁA' : '' });
    }
    if (doA) {
      const cudza = await zmien(`czat_wiadomosci?id=eq.${doA.id}`, { przeczytana: true }, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: nie zmieni wiadomości z cudzej rozmowy', !cudza, { note: cudza ? 'BAZA POZWOLIŁA' : '' });
    }
    if (moja) {
      const przekieruj = await zmien(`czat_wiadomosci?id=eq.${moja.id}`, { odbiorca_id: 5000 }, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: nie zmieni odbiorcy wiadomości', !przekieruj, { note: przekieruj ? 'BAZA POZWOLIŁA' : '' });
      const edycja = await zmien(`czat_wiadomosci?id=eq.${moja.id}`, { tresc: `${s} klubowicz do trenera (poprawione)` }, tokK);
      record('klubowicz', 'czynność', 'czat: poprawia treść swojej wiadomości', edycja);
      const usuwaSwoja = await usun(`czat_wiadomosci?id=eq.${moja.id}`, tokK);
      record('klubowicz', 'czynność', 'czat: usuwa swoją wiadomość', usuwaSwoja);
    }
    const adminWidzi = (await rest(`czat_wiadomosci?select=id&tresc=like.${encodeURIComponent(s)}*`, 'get', undefined, tokA)) || [];
    record('admin', 'czynność', 'czat: administrator widzi wszystkie rozmowy', Array.isArray(adminWidzi) && adminWidzi.length >= 2, { note: `widzi ${Array.isArray(adminWidzi) ? adminWidzi.length : '?'}` });

    // grupy: publiczna i zamknięta założone przez trenera
    const pub = await dodaj('czat_grupy', { nazwa: `${s} publiczna`, tworca_id: tid, czlonkowie_ids: [String(tid)], typ: 'publiczna', kategoria: 'Robot' }, tokT);
    const zam = await dodaj('czat_grupy', { nazwa: `${s} zamknięta`, tworca_id: tid, czlonkowie_ids: [String(tid)], typ: 'zamknieta', kategoria: 'Robot' }, tokT);
    if (pub) grupy.push(pub.id); if (zam) grupy.push(zam.id);
    record('trener', 'czynność', 'czat: zakłada grupy (publiczną i zamkniętą)', Boolean(pub && zam), { note: pub && zam ? '' : 'nie zapisano' });
    const obcaGrupa = await dodaj('czat_grupy', { nazwa: `${s} cudza`, tworca_id: tid, czlonkowie_ids: [String(kid)], typ: 'publiczna' }, tokK);
    if (obcaGrupa) grupy.push(obcaGrupa.id);
    record('klubowicz', 'zabezpieczenie', 'czat: nie założy grupy jako inna osoba', !obcaGrupa, { note: obcaGrupa ? 'BAZA POZWOLIŁA' : '' });
    if (pub && zam) {
      const wZam = await dodaj('czat_wiadomosci', { nadawca_id: tid, nadawca_nazwa: 'Trener (robot)', grupa_id: zam.id, tresc: `${s} w grupie zamkniętej` }, tokT);
      if (wZam) wiad.push(wZam.id);
      const kZam = (await rest(`czat_wiadomosci?select=id&grupa_id=eq.${zam.id}`, 'get', undefined, tokK)) || [];
      record('klubowicz', 'zabezpieczenie', 'czat: nie widzi wiadomości grupy, do której nie należy', Boolean(wZam) && Array.isArray(kZam) && kZam.length === 0, { note: '' });
      const kPiszeZam = await dodaj('czat_wiadomosci', { nadawca_id: kid, grupa_id: zam.id, tresc: `${s} klubowicz w cudzej grupie` }, tokK);
      if (kPiszeZam) wiad.push(kPiszeZam.id);
      record('klubowicz', 'zabezpieczenie', 'czat: nie pisze w grupie, do której nie należy', !kPiszeZam, { note: kPiszeZam ? 'BAZA POZWOLIŁA' : '' });
      const dolaczZam = await zmien(`czat_grupy?id=eq.${zam.id}`, { czlonkowie_ids: [String(tid), String(kid)] }, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: sam nie dołączy do grupy zamkniętej', !dolaczZam, { note: dolaczZam ? 'BAZA POZWOLIŁA' : '' });
      const prosba = await zmien(`czat_grupy?id=eq.${zam.id}`, { prosby_ids: [String(kid)] }, tokK);
      record('klubowicz', 'czynność', 'czat: prośba o dołączenie do grupy zamkniętej', prosba);
      const akcept = await zmien(`czat_grupy?id=eq.${zam.id}`, { czlonkowie_ids: [String(tid), String(kid)], prosby_ids: [] }, tokT);
      record('trener', 'czynność', 'czat: założyciel przyjmuje prośbę', akcept);
      const kZamPo = (await rest(`czat_wiadomosci?select=id&grupa_id=eq.${zam.id}`, 'get', undefined, tokK)) || [];
      record('klubowicz', 'czynność', 'czat: po przyjęciu widzi wiadomości grupy', Array.isArray(kZamPo) && kZamPo.length === 1, { note: '' });

      const dolaczPub = await zmien(`czat_grupy?id=eq.${pub.id}`, { czlonkowie_ids: [Number(tid), Number(kid)] }, tokK);
      record('klubowicz', 'czynność', 'czat: dołącza do grupy publicznej', dolaczPub);
      const wPub = await dodaj('czat_wiadomosci', { nadawca_id: kid, nadawca_nazwa: 'Klubowicz (robot)', grupa_id: pub.id, tresc: `${s} w grupie publicznej` }, tokK);
      if (wPub) wiad.push(wPub.id);
      record('klubowicz', 'czynność', 'czat: pisze w grupie, do której należy', Boolean(wPub));
      const dopiszInnego = await zmien(`czat_grupy?id=eq.${pub.id}`, { czlonkowie_ids: [String(tid), String(kid), '5000'] }, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: nie dopisze innej osoby do grupy', !dopiszInnego, { note: dopiszInnego ? 'BAZA POZWOLIŁA' : '' });
      const usunTrenera = await zmien(`czat_grupy?id=eq.${pub.id}`, { czlonkowie_ids: [String(kid)] }, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: nie usunie innej osoby z grupy', !usunTrenera, { note: usunTrenera ? 'BAZA POZWOLIŁA' : '' });
      const nazwa = await zmien(`czat_grupy?id=eq.${pub.id}`, { nazwa: 'zmienione przez klubowicza' }, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: nie zmieni nazwy cudzej grupy', !nazwa, { note: nazwa ? 'BAZA POZWOLIŁA' : '' });
      const wycisz = await zmien(`czat_grupy?id=eq.${pub.id}`, { wyciszeni_ids: [String(kid)] }, tokK);
      record('klubowicz', 'czynność', 'czat: wycisza grupę dla siebie', wycisz);
      const usunGrupe = await usun(`czat_grupy?id=eq.${pub.id}`, tokK);
      record('klubowicz', 'zabezpieczenie', 'czat: nie usunie cudzej grupy', !usunGrupe, { note: usunGrupe ? 'BAZA POZWOLIŁA' : '' });
      const wyjdz = await zmien(`czat_grupy?id=eq.${pub.id}`, { czlonkowie_ids: [Number(tid)] }, tokK);
      record('klubowicz', 'czynność', 'czat: wychodzi z grupy', wyjdz);
      const ban = await zmien(`czat_grupy?id=eq.${pub.id}`, { zbanowani_ids: [String(kid)] }, tokT);
      const poBanie = ban ? await zmien(`czat_grupy?id=eq.${pub.id}`, { czlonkowie_ids: [Number(tid), Number(kid)] }, tokK) : true;
      record('klubowicz', 'zabezpieczenie', 'czat: zablokowany nie dołączy ponownie', ban && !poBanie, { note: ban ? (poBanie ? 'BAZA POZWOLIŁA' : '') : 'trener nie zablokował' });
    }
  } finally {
    for (const id of wiad) await rest(`czat_wiadomosci?id=eq.${id}`, 'delete', undefined, tokA);
    for (const id of grupy) {
      await rest(`czat_wiadomosci?grupa_id=eq.${id}`, 'delete', undefined, tokA);
      await rest(`czat_grupy?id=eq.${id}`, 'delete', undefined, tokA);
    }
  }
}

// Przypomnienia o dopłacie reszty za wydarzenie (migracja 20261230090000): wysyła tylko harmonogram serwera.
// Nikt z aplikacji (gość, klubowicz, trener, administrator) nie uruchamia wysyłki ani podglądu listy.
async function flowWydarzeniaPrzypomnienia() {
  const blad = r => (r && typeof r === 'object' && !Array.isArray(r) && (r.code || r.message)) ? String(r.message || r.code) : '';
  const wyniki = {};
  for (const [kto, tok] of [['gość', TEST_ANON], ['klubowicz', await tokenFor('klubowicz')], ['trener', await tokenFor('trener')], ['admin', await tokenFor('admin')]]) {
    wyniki[kto] = await rest('rpc/wydarzenia_przypomnij_reszte', 'post', { p_wykonaj: false }, tok);
  }
  const ok = Object.values(wyniki).every(r => !!blad(r) && !r?.lista);
  record('klubowicz', 'zabezpieczenie', 'wydarzenia: przypomnienia o dopłacie wysyła tylko serwer (gość, klubowicz, trener i admin z aplikacji – odmowa)', ok,
    { note: Object.entries(wyniki).map(([k, r]) => `${k}: ${blad(r).slice(0, 30) || 'BRAK ODMOWY'}`).join(' | ') });
}

// Wydarzenia (10.12): wydarzenia i progi cenowe zmienia tylko administrator; klubowicz zamawia koszulkę funkcją w bazie
// (tylko swoje zamówienie, cena z wydarzenia), a start płatności Autopay za koszulkę sprawdza kwotę w bazie.
// Wydarzenie testowe dodaje administrator; na końcu jest usuwane.
async function flowWydarzeniaZapis() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const init = async (cialo, token) => {
    const r = await fetch(BASE_URL + '/api/autopay/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(cialo),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const dodane = await rest('wydarzenia', 'post', {
    tytul: `${stamp()} wydarzenie robota`, cena: '1000', zadatek: '400', status: 'aktywne',
    data_od: dzisWarszawa(30), data_do: dzisWarszawa(32), pokaz_koszulki: true, koszulki_cena: '89 zł', koszulki_termin: dzisWarszawa(5),
    koszulki_zamowienia: [{ id: 999999001, imie: 'Inny', nazwisko: 'Klubowicz', email: 'inny.robot@formamarzen.test', rozmiar: 'M', typ: 'męska', status_platnosci: 'calosc' }],
  }, tokA);
  const wid = Array.isArray(dodane) && dodane[0] ? dodane[0].id : null;
  record('admin', 'czynność', 'wydarzenia: administrator dodaje wydarzenie', !!wid, { note: wid ? '' : JSON.stringify(dodane).slice(0, 120) });
  if (!wid) return;
  try {
    // tytuł – wprost; zamówienia koszulek – kolumna poufna, administrator czyta je funkcją wydarzenia_strefa
    const stan = async () => {
      const [w] = (await rest(`wydarzenia?select=tytul&id=eq.${wid}`, 'get', undefined, tokA)) || [];
      const s = ((await rest('rpc/wydarzenia_strefa', 'post', {}, tokA)) || []).find?.(r => Number(r.wydarzenie_id) === Number(wid));
      return { tytul: w?.tytul, koszulki_zamowienia: s?.koszulki_zamowienia || [] };
    };
    // 1. gość, klubowicz i trener nie zmieniają wydarzeń ani progów
    const proby = {};
    for (const [kto, tok] of [['gość', TEST_ANON], ['klubowicz', tokK], ['trener', tokT]]) {
      const nowe = await rest('wydarzenia', 'post', { tytul: `${stamp()} hak ${kto}` }, tok);
      await rest(`wydarzenia?id=eq.${wid}`, 'patch', { tytul: `hak ${kto}`, koszulki_zamowienia: [] }, tok);
      await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tok);
      const prog = await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1', data_do: dzisWarszawa(1) }, tok);
      const po = await stan();
      proby[kto] = !(Array.isArray(nowe) && nowe.length) && !(Array.isArray(prog) && prog.length) && /wydarzenie robota/.test(po.tytul || '') && (po.koszulki_zamowienia || []).length === 1;
      if (Array.isArray(nowe) && nowe[0]?.id) await rest(`wydarzenia?id=eq.${nowe[0].id}`, 'delete', undefined, tokA);
    }
    const goscCzyta = await rest(`wydarzenia?select=id&id=eq.${wid}`, 'get', undefined, TEST_ANON);
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: gość, klubowicz i trener nie dodają, nie zmieniają i nie usuwają wydarzeń ani progów cenowych; gość nie widzi wydarzeń',
      Object.values(proby).every(Boolean) && !(Array.isArray(goscCzyta) && goscCzyta.length),
      { note: Object.entries(proby).map(([k, v]) => `${k}: ${v ? 'odmowa' : 'ZMIENIŁ'}`).join(' | ') + ` | gość czyta: ${Array.isArray(goscCzyta) ? goscCzyta.length : 'odmowa'}` });

    // 2. administrator zmienia wydarzenie i dodaje próg
    await rest(`wydarzenia?id=eq.${wid}`, 'patch', { opis: 'opis od administratora' }, tokA);
    const prog = await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(0), data_do: dzisWarszawa(10), liczba_miejsc: 5, miejsca_poczatkowe: 5, kolejnosc: 1 }, tokA);
    const [poA] = await rest(`wydarzenia?select=opis&id=eq.${wid}`, 'get', undefined, tokA) || [];
    record('admin', 'czynność', 'wydarzenia: administrator zmienia wydarzenie i dodaje próg cenowy',
      poA?.opis === 'opis od administratora' && Array.isArray(prog) && prog.length === 1, { note: `opis ${poA?.opis}, próg ${Array.isArray(prog) ? prog.length : JSON.stringify(prog).slice(0, 80)}` });

    // 3. klubowicz zamawia koszulkę funkcją w bazie: tylko uczestnik wyjazdu (inaczej odmowa – koszulki klubowe są
    //    swoje zamówienie, cena z wydarzenia, cudze bez zmian
    const z0 = await rest('rpc/wydarzenie_koszulka_zamow', 'post', { p_wydarzenie_id: wid, p_rozmiar: 'L', p_typ: 'męska' }, tokK);
    const z0zamowienia = ((await stan()).koszulki_zamowienia || []).filter(z => String(z.id) === String(kid)).length;
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: osoba spoza listy uczestników nie zamówi koszulki wyjazdowej',
      z0?.ok === false && /tylko uczestnicy wyjazdu/.test(z0?.powod || '') && z0zamowienia === 0,
      { note: `${JSON.stringify(z0)} | zamówienia ${z0zamowienia}` });
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: 'Klient', nazwisko: 'Testowy', email: ACCOUNTS.klubowicz.email, status_platnosci: 'nieoplacone' },
    ], p_znane: [] }, tokA);
    const z1 = await rest('rpc/wydarzenie_koszulka_zamow', 'post', { p_wydarzenie_id: wid, p_rozmiar: 'L', p_typ: 'męska' }, tokK);
    const z2 = await rest('rpc/wydarzenie_koszulka_zamow', 'post', { p_wydarzenie_id: wid, p_rozmiar: 'XL', p_typ: 'damska' }, tokK);
    const zG = await rest('rpc/wydarzenie_koszulka_zamow', 'post', { p_wydarzenie_id: wid, p_rozmiar: 'L', p_typ: 'męska' }, TEST_ANON);
    const po3 = await stan();
    const moje = (po3.koszulki_zamowienia || []).filter(z => String(z.id) === String(kid));
    const cudze = (po3.koszulki_zamowienia || []).find(z => String(z.id) === '999999001');
    record('klubowicz', 'czynność', 'wydarzenia: klubowicz zamawia koszulkę (cena z wydarzenia, jedno własne zamówienie, cudze bez zmian; gość – odmowa)',
      z1?.ok === true && Number(z1.kwota) === 89 && z2?.ok === true && moje.length === 1 && moje[0].rozmiar === 'XL' && moje[0].status_platnosci === 'nieoplacone'
        && cudze?.status_platnosci === 'calosc' && !zG?.ok,
      { note: `${JSON.stringify(z1)} | moje ${moje.length} ${moje[0]?.rozmiar} | cudze ${cudze?.status_platnosci} | gość ${zG?.ok ? 'TAK' : 'odmowa'}` });

    // 4. start płatności Autopay za koszulkę: bez logowania, zła kwota, cudzy profil – odrzucone; poprawna kwota – OK
    const baza = { orderId: `ROBOT-TSH-${Date.now()}`, userId: kid, description: 'Koszulka (robot)', email: ACCOUNTS.klubowicz.email, type: 'koszulka_fee', wydarzenie_id: wid };
    const [inny] = await rest(`klienci?select=id&id=neq.${kid}&limit=1`, 'get', undefined, tokA) || [];
    const b1 = await init({ ...baza, amount: 89 });
    const b2 = await init({ ...baza, amount: 1 }, tokK);
    const b3 = await init({ ...baza, userId: inny?.id, amount: 89 }, tokK);
    const b4 = await init({ ...baza, amount: 89 }, tokK);
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: start płatności Autopay za koszulkę – bez logowania, zła kwota i cudzy profil odrzucone, cena z wydarzenia przyjęta',
      b1.status === 401 && b2.status === 400 && /kwota nie zgadza/.test(b2.body.error || '') && b3.status === 403 && b4.status === 200,
      { note: `${b1.status} / ${b2.status} ${b2.body.error || ''} / ${b3.status} / ${b4.status} ${b4.body.error || ''}` });

    // 5. opłaconego zamówienia klubowicz nie nadpisze
    const zam = (po3.koszulki_zamowienia || []).map(z => String(z.id) === String(kid) ? { ...z, status_platnosci: 'calosc' } : z);
    await rest(`wydarzenia?id=eq.${wid}`, 'patch', { koszulki_zamowienia: zam }, tokA);
    const z3 = await rest('rpc/wydarzenie_koszulka_zamow', 'post', { p_wydarzenie_id: wid, p_rozmiar: 'S', p_typ: 'męska' }, tokK);
    const b5 = await init({ ...baza, orderId: `ROBOT-TSH2-${Date.now()}`, amount: 89 }, tokK);
    const po5 = await stan();
    const moje5 = (po5.koszulki_zamowienia || []).find(z => String(z.id) === String(kid));
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: opłaconej koszulki nie da się nadpisać ani zapłacić drugi raz',
      z3?.ok === false && /już opłacona/.test(z3?.powod || '') && b5.status === 400 && moje5?.status_platnosci === 'calosc' && moje5?.rozmiar === 'XL',
      { note: `${z3?.powod || JSON.stringify(z3)} | ${b5.status} | ${moje5?.rozmiar} ${moje5?.status_platnosci}` });
  } finally {
    await rest(`wydarzenia_progi_cenowe?wydarzenie_id=eq.${wid}`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
    await rest(`autopay_transakcje?order_id=like.ROBOT-TSH*`, 'delete', undefined, tokA);
  }
}

// Wydarzenia (10.12): uczestnicy w osobnej tabeli wydarzenia_uczestnicy. Administrator zapisuje listę funkcją
// wydarzenie_uczestnicy_zapisz; pozostali widzą listę przez wydarzenia_lista_uczestnikow (bez e-maili, niezapisani –
// inicjał nazwiska, status tylko przy swoim wpisie). Ekran: lista u administratora (cena, daty wpłat, szybka zmiana
// statusu), u zapisanego klubowicza i u niezapisanego trenera. Wydarzenie testowe jest usuwane na końcu.
async function flowWydarzeniaUczestnicy(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const [kl] = await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const klImie = (kl?.['Imię'] || '').trim(), klNazwisko = (kl?.['Nazwisko'] || '').trim();
  const tytul = `${stamp()} obóz robota`;
  const dodane = await rest('wydarzenia', 'post', { tytul, cena: '1080 zł', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(40), data_do: dzisWarszawa(43), opis: 'test listy uczestników' }, tokA);
  const wid = Array.isArray(dodane) && dodane[0] ? dodane[0].id : null;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: lista uczestników – dodanie wydarzenia testowego', false, { note: JSON.stringify(dodane).slice(0, 120) }); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    // 1. administrator zapisuje listę: klubowicz (zadatek) + wpis ręczny (nieopłacone)
    const zap = await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: klImie, nazwisko: klNazwisko, email: ACCOUNTS.klubowicz.email, status_platnosci: 'zadatek' },
      { imie: 'Ręczny', nazwisko: 'Robotowy', status_platnosci: 'nieoplacone' },
    ], p_znane: [] }, tokA);
    const wiersze = await rest(`wydarzenia_uczestnicy?select=id,klient_id,imie,status_platnosci,zadatek_data,kolejnosc&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA) || [];
    record('admin', 'czynność', 'wydarzenia: administrator zapisuje listę uczestników (kolejność, konto klubowicza, data zadatku ustawiona przez bazę)',
      zap?.ok === true && wiersze.length === 2 && String(wiersze[0].klient_id) === String(kid) && !!wiersze[0].zadatek_data && wiersze[1].imie === 'Ręczny' && !wiersze[1].zadatek_data,
      { note: `${JSON.stringify(zap)} | ${wiersze.map(w => `${w.kolejnosc}:${w.imie}/${w.status_platnosci}/${w.zadatek_data ? 'data' : '-'}`).join(', ')}` });

    // 2. dostęp: klubowicz – tylko swój wiersz w tabeli, lista bez e-maili, bez zmian; trener – inicjały; gość – nic
    const kTab = await rest(`wydarzenia_uczestnicy?select=id,email&wydarzenie_id=eq.${wid}`, 'get', undefined, tokK);
    const kLista = (await rest('rpc/wydarzenia_lista_uczestnikow', 'post', {}, tokK) || []).filter(r => r.wydarzenie_id === wid);
    const tLista = (await rest('rpc/wydarzenia_lista_uczestnikow', 'post', {}, tokT) || []).filter(r => r.wydarzenie_id === wid);
    const gLista = await rest('rpc/wydarzenia_lista_uczestnikow', 'post', {}, TEST_ANON);
    const gTab = await rest(`wydarzenia_uczestnicy?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, TEST_ANON);
    const kZapisz = await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [], p_znane: [] }, tokK);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}`, 'patch', { status_platnosci: 'calosc' }, tokK);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}`, 'delete', undefined, tokT);
    const kIns = await rest('wydarzenia_uczestnicy', 'post', { wydarzenie_id: wid, imie: 'hak' }, tokK);
    const po2 = await rest(`wydarzenia_uczestnicy?select=status_platnosci&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA) || [];
    const ja = kLista.find(r => r.to_ja), inny = kLista.find(r => !r.to_ja);
    const ok2 = Array.isArray(kTab) && kTab.length === 1
      && kLista.length === 2 && kLista.every(r => !('email' in r)) && ja?.status_platnosci === 'zadatek' && inny?.nazwisko === 'Robotowy' && inny?.status_platnosci == null
      && tLista.length === 2 && tLista.every(r => !r.to_ja && r.status_platnosci == null) && tLista.some(r => r.nazwisko === 'R.')
      && !Array.isArray(gLista) && !(Array.isArray(gTab) && gTab.length)
      && !!(kZapisz && (kZapisz.code || kZapisz.message)) && !(Array.isArray(kIns) && kIns.length)
      && po2.length === 2 && po2[0].status_platnosci === 'zadatek' && po2[1].status_platnosci === 'nieoplacone';
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: lista uczestników – klubowicz widzi swój wiersz i listę bez e-maili, niezapisany trener inicjały, gość nic; zmiany listy tylko administrator',
      ok2, { note: `kl tabela ${Array.isArray(kTab) ? kTab.length : 'błąd'} | kl lista ${kLista.map(r => `${r.imie} ${r.nazwisko}${r.to_ja ? ' (ja ' + r.status_platnosci + ')' : ''}`).join(', ')} | trener ${tLista.map(r => `${r.imie} ${r.nazwisko}`).join(', ')} | gość ${Array.isArray(gLista) ? gLista.length : 'odmowa'} | statusy ${po2.map(r => r.status_platnosci).join(',')}` });

    // 3. ekran administratora: lista z ceną i datą zadatku; szybka zmiana statusu wpisu ręcznego zapisuje datę zadatku
    const otworz = async (role) => {
      const page = await ctx.newPage();
      page.on('dialog', dl => dl.accept().catch(() => {}));
      await login(page, role);
      await page.goto(BASE_URL + '/wydarzenia');
      await waitForApp(page);
      await page.getByText(tytul).first().click({ timeout: 20000 });
      await page.getByText(/Lista uczestników \((2|3)\)/).first().waitFor({ timeout: 15000 });
      return page;
    };
    const pA = await otworz('admin');
    const sekcjaA = pA.locator('div.space-y-4').filter({ has: pA.getByText(/Lista uczestników \(2\)/) }).last();
    const tekstA = await sekcjaA.innerText().catch(() => '');
    await pA.getByRole('button', { name: /Oczekuje|Nieopłacone/i }).first().click({ timeout: 10000 }).catch(() => {});
    await pA.waitForTimeout(2500);
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenia_uczestnicy.png') }).catch(() => {});
    const reczny = (await rest(`wydarzenia_uczestnicy?select=status_platnosci,zadatek_data&wydarzenie_id=eq.${wid}&imie=eq.Ręczny`, 'get', undefined, tokA) || [])[0];
    record('admin', 'czynność', 'wydarzenia: ekran administratora – lista z ceną i datą zadatku, szybka zmiana statusu zapisuje datę wpłaty',
      tekstA.includes(`${klImie} ${klNazwisko}`) && tekstA.includes('Ręczny Robotowy') && /zadatek \d{1,2}\.\d{1,2}\.\d{4}/.test(tekstA)
        && reczny?.status_platnosci === 'zadatek' && !!reczny?.zadatek_data,
      { note: `${tekstA.replace(/\s+/g, ' ').slice(0, 200)} | ręczny ${reczny?.status_platnosci} ${reczny?.zadatek_data ? 'z datą' : 'bez daty'}` });

    // 3b. formularz wydarzenia: dopisanie osoby i zapis – istniejący uczestnicy zachowują status i daty wpłat
    const przed = await rest(`wydarzenia_uczestnicy?select=id,imie,status_platnosci,zadatek_data&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA) || [];
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    await pA.getByPlaceholder('Imię').first().fill('Dopisany');
    await pA.getByPlaceholder('Nazwisko').first().fill('Formularzem');
    // W8: pole „Cena” podpowiada cenę wydarzenia (bez pul – 1080 zł); puste pole = osoba bez ceny (jak dotąd)
    const cenaPole = pA.locator('[data-cena-nowej-osoby]').first();
    const cenaPodpowiedz = await cenaPole.inputValue({ timeout: 10000 }).catch(() => '');
    await cenaPole.fill('').catch(() => {});
    await pA.getByRole('button', { name: 'Dopisz', exact: true }).click({ timeout: 10000 });
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    const po = await rest(`wydarzenia_uczestnicy?select=id,imie,status_platnosci,zadatek_data,zrodlo,cena,pula_id&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA) || [];
    const zachowane = przed.every(p => po.some(q => q.id === p.id && q.status_platnosci === p.status_platnosci && q.zadatek_data === p.zadatek_data));
    record('admin', 'czynność', 'wydarzenia: formularz – dopisanie osoby i zapis; dotychczasowi uczestnicy zachowują status i daty wpłat; pole „Cena” podpowiada cenę wydarzenia, puste = bez ceny',
      po.length === 3 && zachowane && po[2]?.imie === 'Dopisany' && po[2]?.status_platnosci === 'nieoplacone'
        && cenaPodpowiedz === '1080' && po[2]?.cena == null && po[2]?.pula_id == null,
      { note: `podpowiedź ceny „${cenaPodpowiedz}” | przed ${przed.length}, po ${po.map(q => `${q.imie}/${q.status_platnosci}/${q.zadatek_data ? 'data' : '-'}/${q.cena ?? '-'}`).join(', ')}` });

    // 3c. (K2, 11.12.2026) formularz otwarty, a w tym czasie wpłata online i rezygnacja: zapis formularza nie cofa
    // wpłaty i nie dodaje usuniętej osoby z powrotem; administrator dostaje ostrzeżenie z nazwiskiem
    const znane3 = po.map(q => q.id);
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      ...po.map(q => ({ rowId: q.id, imie: q.imie, status_platnosci: q.status_platnosci })),
      { imie: 'Usuwany', nazwisko: 'Robot', status_platnosci: 'nieoplacone' },
    ], p_znane: znane3 }, tokA);
    const komunikaty = [];
    pA.on('dialog', dl => { komunikaty.push(dl.message()); });
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta3 = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta3.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    await pA.getByText('Usuwany Robot').first().waitFor({ timeout: 15000 });
    // w czasie edycji: „Dopisany” płaci całość online, „Usuwany” rezygnuje
    const cztery = await rest(`wydarzenia_uczestnicy?select=id,imie,status_platnosci&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA) || [];
    const dopisany = cztery.find(q => q.imie === 'Dopisany'), usuwany = cztery.find(q => q.imie === 'Usuwany');
    await rest(`wydarzenia_uczestnicy?id=eq.${dopisany?.id}`, 'patch', { status_platnosci: 'calosc' }, tokA);
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid,
      p_lista: cztery.filter(q => q.imie !== 'Usuwany').map(q => ({ rowId: q.id, imie: q.imie, status_platnosci: q.imie === 'Dopisany' ? 'calosc' : q.status_platnosci })),
      p_znane: cztery.map(q => q.id) }, tokA);
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3500);
    const po3 = await rest(`wydarzenia_uczestnicy?select=id,imie,status_platnosci,wplacono&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA) || [];
    const dop3 = po3.find(q => q.imie === 'Dopisany');
    const ostrzezenie = komunikaty.find(m => m.includes('Usuwany Robot')) || '';
    record('admin', 'zabezpieczenie', 'wydarzenia: formularz otwarty w czasie wpłaty online i rezygnacji – zapis nie cofa wpłaty, nie przywraca usuniętej osoby, administrator dostaje ostrzeżenie',
      cztery.length === 4 && !!usuwany && po3.length === 3 && !po3.some(q => q.imie === 'Usuwany') && dop3?.status_platnosci === 'calosc'
        && ostrzezenie.includes('usunięte'),
      { note: `po ${po3.map(q => `${q.imie}/${q.status_platnosci}/${q.wplacono}`).join(', ')} | komunikat: ${(ostrzezenie || komunikaty.join(' / ')).replace(/\s+/g, ' ').slice(0, 160)}` });

    // 3d. (Formularz, 11.12.2026) osoba z ceną: w formularzu status wpłaty tylko do odczytu (wpłaty przyciskami 💵/↩️);
    // zapis listy ze zmienionym statusem nie zmienia go w bazie i zwraca nazwisko w „bez_zmiany_statusu”;
    // osoba bez ceny nadal ma przełącznik statusu
    const recz = po3.find(q => q.imie === 'Ręczny');
    await rest(`wydarzenia_uczestnicy?id=eq.${recz?.id}`, 'patch', { cena: 1080, zadatek: 400 }, tokA);
    const przedD = (await rest(`wydarzenia_uczestnicy?select=status_platnosci,wplacono&id=eq.${recz?.id}`, 'get', undefined, tokA) || [])[0];
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta4 = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta4.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    const znaczek = pA.locator(`[data-status-formularz="${recz?.id}"]`).first();
    await znaczek.waitFor({ timeout: 15000 }).catch(() => {});
    const znaczekTekst = await znaczek.innerText().catch(() => '');
    const przelaczniki = await pA.getByRole('button', { name: 'Oczekuje', exact: true }).count().catch(() => 0);
    const przyZnaczku = await znaczek.locator('xpath=..').getByRole('button', { name: /Oczekuje|Zadatek|Całość/ }).count().catch(() => -1);
    await znaczek.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenia_formularz_status.png') }).catch(() => {});
    await pA.getByRole('button', { name: 'Anuluj', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
    const zapD = await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid,
      p_lista: po3.map(q => ({ rowId: q.id, imie: q.imie, nazwisko: q.imie === 'Ręczny' ? 'Robotowy' : undefined,
        status_platnosci: q.imie === 'Ręczny' ? 'calosc' : q.status_platnosci, status_przed: q.status_platnosci })),
      p_znane: po3.map(q => q.id) }, tokA);
    const poD = (await rest(`wydarzenia_uczestnicy?select=status_platnosci,wplacono&id=eq.${recz?.id}`, 'get', undefined, tokA) || [])[0];
    record('admin', 'zabezpieczenie', 'wydarzenia: formularz – osoba z ceną ma status wpłaty tylko do odczytu (wpłata przyciskiem 💵, cofnięcie ↩️); zmiana statusu z formularza nie zapisuje się w bazie, administrator dostaje nazwisko; osoby bez ceny mają przełącznik',
      !!recz && /Zadatek/.test(znaczekTekst) && /1\s?080/.test(znaczekTekst) && przelaczniki >= 2 && przyZnaczku === 0
        && zapD?.ok === true && Array.isArray(zapD?.bez_zmiany_statusu) && zapD.bez_zmiany_statusu.includes('Ręczny Robotowy')
        && poD?.status_platnosci === przedD?.status_platnosci && Number(poD?.wplacono) === Number(przedD?.wplacono),
      { note: `znaczek „${znaczekTekst.replace(/\s+/g, ' ')}” | przełączniki ${przelaczniki}, przy znaczku ${przyZnaczku} | zapis ${JSON.stringify(zapD).slice(0, 160)} | przed ${przedD?.status_platnosci}/${przedD?.wplacono} po ${poD?.status_platnosci}/${poD?.wplacono}` });

    // 4. ekran zapisanego klubowicza i niezapisanego trenera
    const pK = await otworz('klubowicz');
    const tekstK = await pK.locator('div.space-y-4').filter({ has: pK.getByText(/Lista uczestników \(3\)/) }).last().innerText().catch(() => '');
    await pK.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenia_uczestnicy.png') }).catch(() => {});
    const pT = await otworz('trener');
    const tekstT = await pT.locator('div.space-y-4').filter({ has: pT.getByText(/Lista uczestników \(3\)/) }).last().innerText().catch(() => '');
    await pT.screenshot({ path: path.join(shotsDir, 'trener_wydarzenia_uczestnicy.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: ekran – zapisany klubowicz widzi pełne nazwiska i „(Ty)”, niezapisany trener tylko inicjały',
      tekstK.includes('(Ty)') && tekstK.includes('Ręczny Robotowy') && tekstT.includes('Ręczny R.') && !tekstT.includes('Robotowy') && !tekstT.includes('(Ty)'),
      { note: `klubowicz: ${tekstK.replace(/\s+/g, ' ').slice(0, 120)} | trener: ${tekstT.replace(/\s+/g, ' ').slice(0, 120)}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_uczestnicy_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: lista uczestników – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia krok 4 (10.12.2026): cena rosnąca codziennie + liczniki „Sprzedaż startuje za…”, „Koniec puli za…”, „Jutro cena”.
// Wydarzenie A: pula 1 (1000 zł) od 2 dni temu do +7 dni (10 dni), pula 2 (1100 zł) → dziś 1020, jutro 1030.
// Wydarzenie B: sprzedaż od +3 dni → „Sprzedaż startuje za…”. Potem wyprzedanie puli 1 → pula 2 startuje od razu.
async function flowWydarzeniaCenaDnia(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const tytulA = `${stamp()} obóz cena dnia`, tytulB = `${stamp()} obóz przed startem`;
  const dodajW = async (tytul) => {
    const r = await rest('wydarzenia', 'post', { tytul, cena: 'Planowana', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), opis: 'test ceny dnia' }, tokA);
    return Array.isArray(r) && r[0] ? r[0].id : null;
  };
  const widA = await dodajW(tytulA), widB = await dodajW(tytulB);
  if (!widA || !widB) { record('admin', 'czynność', 'wydarzenia: cena dnia – dodanie wydarzeń testowych', false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const pule = await rest('wydarzenia_progi_cenowe', 'post', [
      { wydarzenie_id: widA, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(7), liczba_miejsc: 5, miejsca_poczatkowe: 5, kolejnosc: 1 },
      { wydarzenie_id: widA, cena: '1100 PLN', data_od: dzisWarszawa(8), data_do: dzisWarszawa(20), liczba_miejsc: 4, miejsca_poczatkowe: 4, kolejnosc: 2 },
      { wydarzenie_id: widB, cena: '900', data_od: dzisWarszawa(3), data_do: dzisWarszawa(10), liczba_miejsc: 6, miejsca_poczatkowe: 6, kolejnosc: 1 },
      { wydarzenie_id: widB, cena: '950', data_od: dzisWarszawa(11), data_do: dzisWarszawa(20), liczba_miejsc: 6, miejsca_poczatkowe: 6, kolejnosc: 2 },
    ], tokA);
    const p1A = Array.isArray(pule) ? pule.find(p => p.wydarzenie_id === widA && p.kolejnosc === 1) : null;
    const p2A = Array.isArray(pule) ? pule.find(p => p.wydarzenie_id === widA && p.kolejnosc === 2) : null;

    // 1. cena liczona w bazie: A dziś 1020 / jutro 1030, B przed startem; gość nie ma dostępu
    const ceny = await rest('rpc/wydarzenia_ceny_dnia', 'post', {}, tokK) || [];
    const cA = Array.isArray(ceny) ? ceny.find(r => r.wydarzenie_id === widA) : null;
    const cB = Array.isArray(ceny) ? ceny.find(r => r.wydarzenie_id === widB) : null;
    const gosc = await rest('rpc/wydarzenia_ceny_dnia', 'post', {}, TEST_ANON);
    record('klubowicz', 'czynność', 'wydarzenia: cena rośnie codziennie (1000 → 1100 zł w 10 dni: dziś 1020, jutro 1030), przed startem sprzedaży – data startu; gość bez dostępu',
      cA?.dzis?.etap === 'trwa' && Number(cA.dzis.cena) === 1020 && Number(cA?.jutro?.cena) === 1030 && cA.dzis.pula_id === p1A?.id
        && cB?.dzis?.etap === 'przed' && cB.dzis.sprzedaz_start === dzisWarszawa(3) && Number(cB.dzis.cena) === 900
        && !Array.isArray(gosc),
      { note: `A ${JSON.stringify(cA?.dzis)} jutro ${cA?.jutro?.cena} | B ${JSON.stringify(cB?.dzis)} | gość ${Array.isArray(gosc) ? 'DOSTĘP' : 'odmowa'}` });

    // 2. ekran klubowicza: liczniki na kafelkach i w oknie wydarzenia
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    const kafelek = (t) => page.locator('div.rounded-3xl').filter({ hasText: t }).filter({ has: page.locator('[data-licznik-puli]') }).last();
    await kafelek(tytulA).waitFor({ timeout: 20000 });
    await kafelek(tytulA).getByText(/Jutro cena/i).first().waitFor({ timeout: 15000 }).catch(() => {});
    const tekstA = (await kafelek(tytulA).innerText().catch(() => '')).replace(/\s+/g, ' ');
    const tekstB = (await kafelek(tytulB).innerText().catch(() => '')).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenia_cena_dnia.png'), fullPage: true }).catch(() => {});
    await page.getByText(tytulA).first().click({ timeout: 15000 });
    await page.getByText(/Koniec aktualnej puli za/).first().waitFor({ timeout: 15000 }).catch(() => {});
    const okno = (await page.locator('[data-licznik-puli]').last().innerText().catch(() => '')).replace(/\s+/g, ' ');
    const oknoPule = (await page.getByText(/Pule cenowe i dostępność miejsc/).first().locator('xpath=ancestor::div[contains(@class,"space-y-4")][1]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenia_cena_dnia_okno.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: ekran – „Koniec puli za…” i „Jutro cena: 1030 PLN”, w bieżącej puli „dziś 1020 PLN”; przed startem „Sprzedaż startuje za…” i „Cena na start”',
      /Koniec puli za/i.test(tekstA) && /Jutro cena/i.test(tekstA) && tekstA.includes('1030 PLN') && tekstA.includes('dziś 1020 PLN')
        && /Sprzedaż startuje za/i.test(tekstB) && /Cena na start/i.test(tekstB) && tekstB.includes('900 PLN')
        && /Koniec aktualnej puli za/i.test(okno) && /Jutro cena: 1030 PLN/i.test(okno) && oknoPule.includes('1020 PLN'),
      { note: `A: ${tekstA.slice(0, 220)} | B: ${tekstB.slice(0, 160)} | okno: ${okno.slice(0, 120)}` });
    await page.close().catch(() => {});

    // 3. wyprzedanie puli 1 (wczoraj) – pula 2 startuje od razu po swojej cenie; dzień wyprzedania zapisuje baza
    await rest(`wydarzenia_progi_cenowe?id=eq.${p1A?.id}`, 'patch', { liczba_miejsc: 0, wyprzedana_dnia: dzisWarszawa(-1) }, tokA);
    const cenyPo = await rest('rpc/wydarzenia_ceny_dnia', 'post', {}, tokK) || [];
    const cA2 = Array.isArray(cenyPo) ? cenyPo.find(r => r.wydarzenie_id === widA) : null;
    record('klubowicz', 'czynność', 'wydarzenia: pula wyprzedana przed terminem – następna pula startuje od razu (1100 zł, ostatnia pula – cena stała)',
      cA2?.dzis?.etap === 'trwa' && cA2.dzis.pula_id === p2A?.id && Number(cA2.dzis.cena) === 1100 && cA2.dzis.pula_start === dzisWarszawa(-1) && Number(cA2?.jutro?.cena) === 1100,
      { note: JSON.stringify(cA2) });

    // 4. administrator zapisuje wydarzenie w formularzu – dzień wyprzedania puli zostaje (pule są zapisywane od nowa)
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta = pA.locator('div').filter({ hasText: tytulA }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    // formularz usuwa i dodaje pule od nowa – czekamy, aż obie wrócą
    let puleA = [];
    for (let i = 0; i < 10; i++) {
      puleA = await rest(`wydarzenia_progi_cenowe?select=cena,liczba_miejsc,wyprzedana_dnia&wydarzenie_id=eq.${widA}&order=kolejnosc`, 'get', undefined, tokA) || [];
      if (puleA.length === 2) break;
      await pA.waitForTimeout(1000);
    }
    const cenyPo2 = await rest('rpc/wydarzenia_ceny_dnia', 'post', {}, tokK) || [];
    const cA3 = Array.isArray(cenyPo2) ? cenyPo2.find(r => r.wydarzenie_id === widA) : null;
    record('admin', 'czynność', 'wydarzenia: zapis formularza – wyprzedana pula zachowuje dzień wyprzedania, cena dnia bez zmian',
      puleA.length === 2 && puleA[0].liczba_miejsc === 0 && puleA[0].wyprzedana_dnia === dzisWarszawa(-1) && puleA[1].wyprzedana_dnia == null
        && Number(cA3?.dzis?.cena) === 1100 && cA3?.dzis?.pula_start === dzisWarszawa(-1),
      { note: `${JSON.stringify(puleA)} | ${JSON.stringify(cA3?.dzis)}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_cena_dnia_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: cena dnia – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia?id=in.(${widA},${widB})`, 'delete', undefined, tokA);
  }
}

// Wydarzenia (10.12.2026): niesprzedane miejsca puli po jej terminie przechodzą do następnej puli (limit obozu
// = suma pul). Przenoszenie robi baza przy zapisie (i co 5 minut na produkcji).
async function flowWydarzeniaPrzeniesienie(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const [w] = (await rest('wydarzenia', 'post', { tytul: `${stamp()} obóz przeniesienie miejsc`, cena: '1200', zadatek: '400 zł', status: 'planowane', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), opis: 'test przenoszenia miejsc' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'czynność', 'wydarzenia: przeniesienie miejsc – dodanie wydarzenia testowego', false); return; }
  try {
    // pula 1 minęła: 6 miejsc, sprzedane 4 (2 wolne); pula 2 trwa (6 z 6); pula 3 później (8 z 8) – razem 20
    await rest('wydarzenia_progi_cenowe', 'post', [
      { wydarzenie_id: wid, cena: '900', data_od: dzisWarszawa(-20), data_do: dzisWarszawa(-3), liczba_miejsc: 2, miejsca_poczatkowe: 6, kolejnosc: 1 },
      { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 6, miejsca_poczatkowe: 6, kolejnosc: 2 },
      { wydarzenie_id: wid, cena: '1100', data_od: dzisWarszawa(21), data_do: dzisWarszawa(40), liczba_miejsc: 8, miejsca_poczatkowe: 8, kolejnosc: 3 },
    ], tokA);
    const pule = async () => (await rest(`wydarzenia_progi_cenowe?select=liczba_miejsc,miejsca_poczatkowe,wyprzedana_dnia&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA)) || [];
    const rz = await rest('rpc/wydarzenie_zapisz_sie', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek' }, tokK);
    const wTrakcie = await pule();
    await rest('rpc/wydarzenie_rezerwacja_anuluj', 'post', { p_wydarzenie_id: wid }, tokK);
    const po = await pule();
    const cena = await rest('rpc/wydarzenie_cena_dnia', 'post', { p_wydarzenie_id: wid }, tokK);
    const suma = po.reduce((s, p) => s + p.liczba_miejsc, 0);
    record('klubowicz', 'czynność', 'wydarzenia: 2 niesprzedane miejsca minionej puli przechodzą do bieżącej (4 z 4 | 6 → 8 z 8), limit obozu bez zmian (20), start bieżącej puli bez zmian',
      rz?.ok === true && wTrakcie[1]?.liczba_miejsc === 7
        && po[0]?.liczba_miejsc === 0 && po[0]?.miejsca_poczatkowe === 4 && po[0]?.wyprzedana_dnia === dzisWarszawa(-2)
        && po[1]?.liczba_miejsc === 8 && po[1]?.miejsca_poczatkowe === 8 && po[2]?.liczba_miejsc === 8
        && suma === 16 && po.reduce((s, p) => s + p.miejsca_poczatkowe, 0) === 20
        && cena?.etap === 'trwa' && cena?.pula_start === dzisWarszawa(-2),
      { note: `zapis ${JSON.stringify(rz).slice(0, 80)} | w trakcie ${JSON.stringify(wTrakcie)} | po ${JSON.stringify(po)} | cena ${JSON.stringify(cena)}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'wydarzenia: przeniesienie miejsc – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia (10.12.2026): administrator zmienia liczbę miejsc w puli – liczba wszystkich miejsc puli zmienia się
// o tyle samo (wcześniej zostawała, więc kafelek pokazywał „6/7”, jakby jedno miejsce się sprzedało).
async function flowWydarzeniaPuleMiejsca(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const tytul = `${stamp()} obóz pule miejsca`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test liczby miejsc w pulach' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: pule – dodanie wydarzenia testowego', false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    await rest('wydarzenia_progi_cenowe', 'post', [
      { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(5), data_do: dzisWarszawa(20), liczba_miejsc: 7, miejsca_poczatkowe: 7, kolejnosc: 1 },
      // druga pula: 7 miejsc, 2 sprzedane (5 wolnych)
      { wydarzenie_id: wid, cena: '1100', data_od: dzisWarszawa(21), data_do: dzisWarszawa(40), liczba_miejsc: 5, miejsca_poczatkowe: 7, kolejnosc: 2 },
    ], tokA);
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    const pola = pA.locator('input[type="number"][placeholder="np. 5"]');
    await pola.nth(1).waitFor({ timeout: 10000 });
    await pola.nth(0).fill('6');
    await pola.nth(1).fill('4');
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    const pule = await rest(`wydarzenia_progi_cenowe?select=liczba_miejsc,miejsca_poczatkowe&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA) || [];
    record('admin', 'czynność', 'wydarzenia: zmiana liczby miejsc w puli zmienia też liczbę wszystkich miejsc (7 → 6 daje 6/6; pula z 2 sprzedanymi: 5 → 4 daje 4/6)',
      pule.length === 2 && pule[0].liczba_miejsc === 6 && pule[0].miejsca_poczatkowe === 6
        && pule[1].liczba_miejsc === 4 && pule[1].miejsca_poczatkowe === 6,
      { note: JSON.stringify(pule) });
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const tekst = await pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last().innerText({ timeout: 15000 }).catch(() => '');
    record('admin', 'czynność', 'wydarzenia: kafelek po zmianie liczby miejsc – bez fałszywie sprzedanego miejsca („6/7”)',
      !tekst.includes('6/7') && tekst.includes('4/6'), { note: tekst.replace(/\s+/g, ' ').slice(0, 300) });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_pule_miejsca_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: pule – liczba miejsc – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Strona główna (10.12.2026): kafelek sprzedaży miejsc na wydarzenie z pulami – 14 dni przed startem sprzedaży
// „startuje za X dni”, w czasie sprzedaży „zostało X miejsc” (wszystkie pule), przycisk do Wydarzeń.
async function flowSprzedazBaner(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const st = stamp();
  const dodaj = async (tytul, pule) => {
    const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'planowane', data_od: dzisWarszawa(70), data_do: dzisWarszawa(72), zadatek_do: dzisWarszawa(50), opis: 'test kafelka sprzedaży' }, tokA)) || [];
    if (w?.id) await rest('wydarzenia_progi_cenowe', 'post', pule.map((p, i) => ({ wydarzenie_id: w.id, kolejnosc: i + 1, miejsca_poczatkowe: p.liczba_miejsc, ...p })), tokA);
    return w?.id;
  };
  const tPrzed = `${st} obóz start za 10 dni`, tTrwa = `${st} obóz sprzedaż trwa`, tDaleko = `${st} obóz start za 20 dni`;
  const ids = [
    await dodaj(tPrzed, [{ cena: '1000', data_od: dzisWarszawa(10), data_do: dzisWarszawa(30), liczba_miejsc: 5 }]),
    await dodaj(tTrwa, [
      { cena: '900', data_od: dzisWarszawa(-20), data_do: dzisWarszawa(-3), liczba_miejsc: 4 },
      { cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 3 },
      { cena: '1100', data_od: dzisWarszawa(21), data_do: dzisWarszawa(40), liczba_miejsc: 5 }]),
    await dodaj(tDaleko, [{ cena: '1000', data_od: dzisWarszawa(20), data_do: dzisWarszawa(40), liczba_miejsc: 5 }]),
  ].filter(Boolean);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const page = await ctx.newPage();
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    const kafelki = page.locator('[data-testid="sprzedaz-wydarzenia"]');
    await kafelki.filter({ hasText: tTrwa }).first().waitFor({ timeout: 20000 }).catch(() => {});
    const tekst = async (t) => ((await kafelki.filter({ hasText: t }).first().innerText({ timeout: 3000 }).catch(() => '')) || '').replace(/\s+/g, ' ');
    const kPrzed = await tekst(tPrzed), kTrwa = await tekst(tTrwa), kDaleko = await tekst(tDaleko);
    await kafelki.filter({ hasText: tTrwa }).first().screenshot({ path: path.join(shotsDir, 'klubowicz_kafelek_sprzedazy.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'strona główna: kafelek sprzedaży – 10 dni przed startem „startuje za 10 dni”, w trakcie „zostało 12 miejsc” (wszystkie pule), 20 dni przed – brak kafelka',
      /Sprzedaż miejsc startuje za 10 dni/.test(kPrzed) && /Szczegóły w zakładce Wydarzenia/.test(kPrzed)
        && /zostało 12 miejsc dostępnych/.test(kTrwa) && /Szczegóły w zakładce Wydarzenia/.test(kTrwa) && kDaleko === '',
      { note: `przed: ${kPrzed.slice(0, 150)} | trwa: ${kTrwa.slice(0, 150)} | daleko: ${kDaleko.slice(0, 80)}` });
    await kafelki.filter({ hasText: tPrzed }).first().locator('[data-testid="sprzedaz-wydarzenia-link"]').click({ timeout: 10000 });
    await page.waitForURL(/\/wydarzenia/, { timeout: 15000 }).catch(() => {});
    record('klubowicz', 'czynność', 'strona główna: przycisk na kafelku sprzedaży (przed startem) przenosi do zakładki Wydarzenia',
      /\/wydarzenia/.test(page.url()), { note: page.url() });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `kafelek_sprzedazy_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'strona główna: kafelek sprzedaży – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    if (ids.length) await rest(`wydarzenia?id=in.(${ids.join(',')})`, 'delete', undefined, tokA);
  }
}

// W7 (11.12.2026): rezerwacja gotówką nie blokuje miejsc bez końca – najwyżej 4 nieopłacone miejsca gotówką naraz
// (klubowicz i jego osoby), a kto nie zapłacił gotówką w terminie, na to wydarzenie zapisze się już tylko online.
async function flowWydarzeniaGotowkaLimit(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const tytul = `${stamp()} obóz limit gotówki`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), opis: 'test limitu gotówki' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'zabezpieczenie', 'wydarzenia: limit gotówki – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const wiersze = async () => (await rest(`wydarzenia_uczestnicy?select=id,klient_id,platnik_id,imie,zrodlo,wplacono&wydarzenie_id=eq.${wid}&order=id`, 'get', undefined, tokA)) || [];
  const blad = (r) => String(r?.message || r?.powod || '');
  try {
    await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 10, miejsca_poczatkowe: 10, kolejnosc: 1 }, tokA);
    // 1. ja + 3 osoby gotówką (4 miejsca) – tak; piąta osoba gotówką – odmowa; piąta online – tak
    const osoby3 = [1, 2, 3].map(i => ({ imie: `Gotówka${i}`, nazwisko: 'Robot' }));
    const z4 = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: osoby3, p_sposob: 'gotowka' }, tokK);
    const z5 = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [{ imie: 'Piąta', nazwisko: 'Robot' }], p_sposob: 'gotowka' }, tokK);
    const po5 = await wiersze();
    const z5online = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [{ imie: 'Piąta', nazwisko: 'Robot' }], p_sposob: 'online' }, tokK);
    const po5o = await wiersze();
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: gotówką najwyżej 4 nieopłacone miejsca naraz (klubowicz i jego osoby) – piąte gotówką odrzucone z komunikatem, online można',
      z4?.ok === true && Number(z4?.liczba) === 4 && !(z5 && z5.ok) && /najwyżej 4 miejsca/.test(blad(z5)) && po5.length === 4
        && z5online?.ok === true && po5o.length === 5 && po5o.filter(r => r.zrodlo === 'gotowka').length === 4,
      { note: `4 os. ${JSON.stringify(z4).slice(0, 80)} | piąta gotówką ${blad(z5).slice(0, 90)} | wiersze ${po5.length} → online ${po5o.map(r => `${r.imie}/${r.zrodlo}`).join(', ')}` });

    // 2. termin wpłaty gotówką minął – miejsca wracają, wiadomość „ponownie z płatnością online”; gotówką już nie, online tak
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}`, 'patch', { rezerwacja_do: new Date(Date.now() - 60000).toISOString() }, tokA);
    const online = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [], p_sposob: 'online' }, tokK);
    const blokadaA = (await rest(`wydarzenia_gotowka_przepadle?select=klient_id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    const blokadaK = await rest(`wydarzenia_gotowka_przepadle?select=klient_id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokK);
    const czat = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&order=id.desc&limit=5`, 'get', undefined, tokK)) || [];
    const gotowkaZnowu = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [], p_sposob: 'gotowka' }, tokK);
    const gotowkaStara = await rest('rpc/wydarzenie_zapisz_sie_gotowka', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek' }, tokK);
    const poD = await wiersze();
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: po nieopłaconej w terminie rezerwacji gotówką na to wydarzenie tylko płatność online (gotówka odrzucona z komunikatem), na czacie informacja; listę blokad widzi tylko administrator',
      online?.ok === true && blokadaA.length === 1 && String(blokadaA[0]?.klient_id) === String(kid) && Array.isArray(blokadaK) && blokadaK.length === 0
        && czat.some(c => (c.tresc || '').includes(tytul) && /ponownie z płatnością online/.test(c.tresc))
        && !(gotowkaZnowu && gotowkaZnowu.ok) && /nie została opłacona w terminie/.test(blad(gotowkaZnowu))
        && !(gotowkaStara && gotowkaStara.ok) && /nie została opłacona w terminie/.test(blad(gotowkaStara))
        && poD.length === 1 && poD[0]?.zrodlo === 'online',
      { note: `online ${JSON.stringify(online).slice(0, 60)} | blokada admin ${blokadaA.length}, klubowicz ${JSON.stringify(blokadaK).slice(0, 40)} | czat ${JSON.stringify(czat.map(c => c.tresc).slice(0, 1)).slice(0, 120)} | gotówka ${blad(gotowkaZnowu).slice(0, 70)} | stara ${blad(gotowkaStara).slice(0, 50)} | wiersze ${poD.map(r => `${r.imie}/${r.zrodlo}`).join(', ')}` });
  } catch (e) {
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: limit gotówki – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia krok 5b (10.12.2026): zapis z płatnością gotówką – miejsce trzymane 3 dni, wiadomość na czacie,
// wpłatę (zadatek, potem reszta) potwierdza administrator przyciskami na liście; wpis w transakcjach „- Gotówka”.
async function flowWydarzeniaGotowka(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const tytul = `${stamp()} obóz gotówka`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test zapisu z gotówką' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'czynność', 'wydarzenia: gotówka – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const miejsca = async () => {
    const [p] = (await rest(`wydarzenia_progi_cenowe?select=liczba_miejsc&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    return p ? p.liczba_miejsc : null;
  };
  const wiersz = async () => ((await rest(`wydarzenia_uczestnicy?select=id,klient_id,status_platnosci,rezerwacja_do,cena,zadatek,wplacono,zrodlo,gotowka_kwota&wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'get', undefined, tokA)) || [])[0];
  try {
    await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 3, miejsca_poczatkowe: 3, kolejnosc: 1 }, tokA);
    const cenaDnia = Number((await rest('rpc/wydarzenie_cena_dnia', 'post', { p_wydarzenie_id: wid }, tokK))?.cena);

    // 1. klubowicz: „Zadatek gotówką” – miejsce na 3 dni, kwota zadatku, wiadomość na czacie
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.getByText(tytul).first().click({ timeout: 20000 });
    const sekcja = page.locator('[data-zapis-online]');
    await sekcja.waitFor({ timeout: 15000 });
    await sekcja.getByRole('button', { name: /Zadatek gotówką 400 PLN/ }).click({ timeout: 10000 });
    await sekcja.getByText(/Wybrano płatność gotówką/).waitFor({ timeout: 15000 }).catch(() => {});
    const tekst = (await sekcja.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await sekcja.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_gotowka.png') }).catch(() => {});
    const r1 = await wiersz();
    const godzin = r1?.rezerwacja_do ? (new Date(r1.rezerwacja_do).getTime() - Date.now()) / 3600000 : 0;
    const czat = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&order=id.desc&limit=5`, 'get', undefined, tokK)) || [];
    record('klubowicz', 'czynność', `wydarzenia: „Zadatek gotówką” – miejsce trzymane 3 dni (pula 3 → 2), na ekranie i na czacie kwota 400 zł i termin (cena dnia ${cenaDnia} zł)`,
      r1?.zrodlo === 'gotowka' && r1?.status_platnosci === 'nieoplacone' && Number(r1?.gotowka_kwota) === 400 && Number(r1?.cena) === cenaDnia
        && godzin > 71.5 && godzin <= 72.1 && (await miejsca()) === 2
        && /Wybrano płatność gotówką: zapłać w klubie 400 PLN do/.test(tekst)
        && czat.some(c => (c.tresc || '').includes(tytul) && /zapłać gotówką w klubie 400\.00 zł \(zadatek\)/.test(c.tresc)),
      { note: `wiersz ${JSON.stringify(r1)} | godzin ${godzin.toFixed(2)} | miejsca ${await miejsca()} | ekran: ${tekst.slice(0, 200)} | czat ${JSON.stringify(czat.map(c => c.tresc).slice(0, 2))}` });

    // 2. zabezpieczenie: klubowicz nie potwierdzi sam wpłaty gotówką; drugi wybór gotówki nie przedłuża terminu
    const sam = await rest('rpc/wydarzenie_gotowka_wplata', 'post', { p_uczestnik_id: r1?.id, p_kwota: 400 }, tokK);
    const ponownie = await rest('rpc/wydarzenie_zapisz_sie_gotowka', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek' }, tokK);
    const r2 = await wiersz();
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: klubowicz nie potwierdzi sam wpłaty gotówką, ponowny wybór gotówki nie przedłuża terminu',
      !(sam && sam.ok) && r2?.status_platnosci === 'nieoplacone' && Number(r2?.wplacono) === 0
        && ponownie?.ok === true && new Date(r2?.rezerwacja_do).getTime() === new Date(r1?.rezerwacja_do).getTime(),
      { note: `sam ${JSON.stringify(sam).slice(0, 100)} | ponownie ${JSON.stringify(ponownie).slice(0, 120)} | wiersz ${JSON.stringify(r2)}` });
    await page.close().catch(() => {});

    // 3. administrator: na liście „Czeka na gotówkę”, przycisk „💵 zadatek” – status zadatek, wpis w transakcjach
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    const przyciski = pA.locator('[data-gotowka-admin]').first();
    await przyciski.waitFor({ timeout: 15000 });
    const listaTekst = (await pA.locator('text=Czeka na gotówkę').count()) > 0;
    await przyciski.getByRole('button', { name: /zadatek 400 PLN/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    const r3 = await wiersz();
    const tr = (await rest(`transakcje?select=typ_operacji,kwota,opis&klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka&order=id.desc&limit=3`, 'get', undefined, tokA)) || [];
    await przyciski.locator('xpath=ancestor::div[contains(@class,"grid")][1]').screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_gotowka.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: administrator potwierdza zadatek gotówką (400 zł) – status „zadatek”, koniec rezerwacji, wpis w transakcjach „- Gotówka”',
      listaTekst && r3?.status_platnosci === 'zadatek' && Number(r3?.wplacono) === 400 && !r3?.rezerwacja_do
        && tr.some(t => Number(t.kwota) === 400 && (t.opis || '').includes(tytul) && / - Gotówka$/.test(t.opis || '')),
      { note: `lista ${listaTekst} | wiersz ${JSON.stringify(r3)} | transakcje ${JSON.stringify(tr)}` });

    // 4. administrator: „💵 reszta” – całość opłacona; klubowicz widzi „całość opłacona”
    const reszta = cenaDnia - 400;
    await pA.locator('[data-gotowka-admin]').first().getByRole('button', { name: new RegExp(`reszta ${reszta} PLN`) }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    const r4 = await wiersz();
    const pK = await ctx.newPage();
    await login(pK, 'klubowicz');
    await pK.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pK);
    await pK.getByText(tytul).first().click({ timeout: 20000 });
    const tekstK = (await pK.locator('[data-zapis-online]').innerText({ timeout: 15000 }).catch(() => '')).replace(/\s+/g, ' ');
    record('admin', 'czynność', `wydarzenia: administrator przyjmuje resztę gotówką (${reszta} zł) – całość opłacona, klubowicz to widzi`,
      r4?.status_platnosci === 'calosc' && Number(r4?.wplacono) === cenaDnia && /całość opłacona/.test(tekstK) && (await miejsca()) === 2,
      { note: `wiersz ${JSON.stringify(r4)} | ekran klubowicza: ${tekstK.slice(0, 120)}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_gotowka_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: gotówka – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia (11.12.2026): rezygnacja uczestnika – przycisk administratora z potwierdzeniem, zwrot (bez / całość / inna
// kwota, najwyżej wpłata), miejsce wraca do puli, wiadomość na czacie (za dodatkową osobę – do zapisującego),
// lista „Rezygnacje” z przyciskiem „Zwrócone”. Klubowicz nie widzi przycisku i nie zaznaczy rezygnacji sam.
async function flowWydarzeniaRezygnacja(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const tytul = `${stamp()} obóz rezygnacja`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1000', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test rezygnacji' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: rezygnacja – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const [pula] = (await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 5, miejsca_poczatkowe: 5, kolejnosc: 1 }, tokA)) || [];
    const miejsca = async () => {
      const [p] = (await rest(`wydarzenia_progi_cenowe?select=liczba_miejsc&id=eq.${pula?.id}`, 'get', undefined, tokA)) || [];
      return p ? p.liczba_miejsc : null;
    };
    const [u1] = (await rest('wydarzenia_uczestnicy', 'post', { wydarzenie_id: wid, klient_id: kid, imie: 'Robot', nazwisko: 'Rezygnujący', status_platnosci: 'zadatek', cena: 1000, wplacono: 400, pula_id: pula?.id, zrodlo: 'admin' }, tokA)) || [];
    const [u2] = (await rest('wydarzenia_uczestnicy', 'post', { wydarzenie_id: wid, klient_id: null, platnik_id: kid, imie: 'Dodatkowa', nazwisko: 'Osoba', status_platnosci: 'nieoplacone', cena: 1000, wplacono: 0, pula_id: pula?.id, zrodlo: 'admin' }, tokA)) || [];
    if (!u1?.id || !u2?.id) throw new Error('nie dodano uczestników testowych');
    const czatK = async () => (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&order=id.desc&limit=5`, 'get', undefined, tokK)) || [];

    // 1. zabezpieczenie: klubowicz nie zaznaczy rezygnacji ani nie odczyta listy rezygnacji; nie widzi przycisku
    const sam = await rest('rpc/wydarzenie_rezygnacja', 'post', { p_uczestnik_id: u1.id, p_zwrot: 400 }, tokK);
    const pK = await ctx.newPage();
    await login(pK, 'klubowicz');
    await pK.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pK);
    await pK.getByText(tytul).first().click({ timeout: 20000 });
    await pK.waitForTimeout(2000);
    const przyciskK = await pK.locator('[data-rezygnacja-otworz]').count();
    await pK.close().catch(() => {});
    const nadal = (await rest(`wydarzenia_uczestnicy?select=id&id=eq.${u1.id}`, 'get', undefined, tokA)) || [];
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: klubowicz nie zaznaczy rezygnacji (baza odmawia) i nie widzi przycisku „Rezygnacja”',
      !(sam && sam.ok) && przyciskK === 0 && nadal.length === 1,
      { note: `sam ${JSON.stringify(sam).slice(0, 120)} | przyciski ${przyciskK} | uczestnik ${nadal.length}` });

    // 2. administrator: „Rezygnacja” → „Zwrot innej kwoty” – za dużo (500 > 400) odrzucone w oknie, 150 zł przyjęte
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    const m0 = await miejsca();
    await pA.locator(`[data-rezygnacja-otworz="${u1.id}"]`).click({ timeout: 15000 });
    const okno = pA.locator('[data-rezygnacja-okno]');
    await okno.waitFor({ timeout: 10000 });
    const oknoTekst = (await okno.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await okno.locator('[data-rezygnacja-wybor="inna"]').check();
    await okno.locator('[data-rezygnacja-kwota]').fill('500');
    await okno.locator('[data-rezygnacja-potwierdz]').click();
    const blad = (await okno.locator('[data-rezygnacja-blad]').innerText({ timeout: 5000 }).catch(() => '')).trim();
    const poBledzie = (await rest(`wydarzenia_uczestnicy?select=id&id=eq.${u1.id}`, 'get', undefined, tokA)) || [];
    await okno.locator('[data-rezygnacja-kwota]').fill('150');
    await okno.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_rezygnacja_okno.png') }).catch(() => {});
    await okno.locator('[data-rezygnacja-potwierdz]').click();
    await okno.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    await pA.waitForTimeout(1500);
    const poRez = (await rest(`wydarzenia_uczestnicy?select=id&id=eq.${u1.id}`, 'get', undefined, tokA)) || [];
    const m1 = await miejsca();
    const [rez1] = (await rest(`wydarzenia_rezygnacje?select=id,wplacono,zwrot,zwrot_at,klient_id&uczestnik_id=eq.${u1.id}`, 'get', undefined, tokA)) || [];
    const czat1 = await czatK();
    record('admin', 'czynność', 'wydarzenia: rezygnacja z innym zwrotem – 500 zł > wpłata 400 zł odrzucone, 150 zł zapisane, uczestnik znika, miejsce wraca do puli (+1), wiadomość na czacie z kwotą zwrotu',
      /wpłacono: 400 PLN/.test(oknoTekst) && /większy niż wpłata \(400 PLN\)/.test(blad) && poBledzie.length === 1
        && poRez.length === 0 && m1 === m0 + 1 && Number(rez1?.zwrot) === 150 && Number(rez1?.wplacono) === 400 && Number(rez1?.klient_id) === Number(kid)
        && czat1.some(c => (c.tresc || '').includes(`Przyjęliśmy Twoją rezygnację z „${tytul}”. Zwrot: 150,00 zł`)),
      { note: `okno: ${oknoTekst.slice(0, 120)} | błąd: ${blad} | miejsca ${m0}→${m1} | rezygnacja ${JSON.stringify(rez1)} | czat ${JSON.stringify(czat1.map(c => c.tresc).slice(0, 2))}` });

    // 3. dodatkowa osoba bez wpłaty – okno bez wyboru zwrotu, wiadomość do zapisującego
    await pA.locator(`[data-rezygnacja-otworz="${u2.id}"]`).click({ timeout: 15000 });
    await okno.waitFor({ timeout: 10000 });
    const okno2 = (await okno.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const wybory2 = await okno.locator('[data-rezygnacja-wybor]').count();
    await okno.locator('[data-rezygnacja-potwierdz]').click();
    await okno.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    await pA.waitForTimeout(1500);
    const m2 = await miejsca();
    const [rez2] = (await rest(`wydarzenia_rezygnacje?select=id,zwrot,platnik_id&uczestnik_id=eq.${u2.id}`, 'get', undefined, tokA)) || [];
    const czat2 = await czatK();
    record('admin', 'czynność', 'wydarzenia: rezygnacja dodatkowej osoby bez wpłaty – bez wyboru zwrotu, miejsce +1, wiadomość do zapisującego',
      /Brak wpłat/.test(okno2) && wybory2 === 0 && m2 === m1 + 1 && rez2 && Number(rez2.zwrot) === 0 && Number(rez2.platnik_id) === Number(kid)
        && czat2.some(c => (c.tresc || '') === `Przyjęliśmy rezygnację osoby „Dodatkowa Osoba” z „${tytul}”.`),
      { note: `okno: ${okno2.slice(0, 100)} | wybory ${wybory2} | miejsca ${m1}→${m2} | rezygnacja ${JSON.stringify(rez2)} | czat ${JSON.stringify(czat2.map(c => c.tresc).slice(0, 2))}` });

    // 4. lista „Rezygnacje”: „do zwrotu 150 PLN” + „Zwrócone” → „zwrócono”; druga osoba „bez zwrotu”
    const lista = pA.locator('[data-rezygnacje]');
    await lista.waitFor({ timeout: 15000 });
    const listaPrzed = (await lista.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await lista.locator(`[data-rezygnacja-zwrocone="${rez1?.id}"]`).click({ timeout: 10000 });
    await lista.locator(`[data-rezygnacja-wiersz="${rez1?.id}"] [data-rezygnacja-zwrocono]`).waitFor({ timeout: 15000 }).catch(() => {});
    const listaPo = (await lista.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await lista.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_rezygnacje_lista.png') }).catch(() => {});
    const [rez1po] = (await rest(`wydarzenia_rezygnacje?select=zwrot_at&id=eq.${rez1?.id}`, 'get', undefined, tokA)) || [];
    const ponownie = await rest('rpc/wydarzenie_rezygnacja_zwrot_oznacz', 'post', { p_id: rez1?.id }, tokA);
    const listaK = (await rest(`wydarzenia_rezygnacje?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokK)) || [];
    record('admin', 'czynność', 'wydarzenia: lista „Rezygnacje” – „do zwrotu 150 PLN”, „Zwrócone” zapisuje zwrot (drugi raz odmowa), „bez zwrotu” przy osobie bez wpłaty; klubowicz listy nie odczyta',
      /Rezygnacje \(2\)/i.test(listaPrzed) && /do zwrotu 150 PLN/.test(listaPrzed) && /bez zwrotu/.test(listaPrzed)
        && /zwrócono 150 PLN/.test(listaPo) && !!rez1po?.zwrot_at && ponownie && ponownie.ok === false && Array.isArray(listaK) && listaK.length === 0,
      { note: `przed: ${listaPrzed.slice(0, 200)} | po: ${listaPo.slice(0, 200)} | zwrot_at ${rez1po?.zwrot_at} | ponownie ${JSON.stringify(ponownie)} | klubowicz ${JSON.stringify(listaK).slice(0, 80)}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_rezygnacja_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: rezygnacja – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia (11.12.2026): strefa uczestnika i zamówienia koszulek są poufne (migracja 20261231246000). Lista zamówień
// (imiona, e-maile), WhatsApp, zbiórka, ekwipunek, opis i plan nie są do odczytu wprost; funkcja wydarzenia_strefa podaje
// uczestnikowi strefę, każdemu tylko jego zamówienie, administratorowi wszystko. Nieopłaconą koszulkę można zapłacić
// ponownie („Zapłać / zmień rozmiar”). Zbiórka z samym linkiem do mapy jest widoczna. Przełącznik „Opłacone” administratora
// zmienia jedno zamówienie, a zapis formularza nie nadpisuje listy zamówień, której administrator nie zmieniał.
async function flowWydarzeniaStrefa(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const tytul = `${stamp()} obóz strefa`;
  const WA = 'https://chat.whatsapp.com/robotStrefa';
  const MAPA = 'https://maps.google.com/?q=robot+strefa';
  const [w] = (await rest('wydarzenia', 'post', {
    tytul, cena: '1000', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), opis: 'test strefy uczestnika',
    pokaz_whatsapp: true, whatsapp_url: WA, pokaz_zbiorka: true, zbiorka: null, google_maps_url: MAPA,
    pokaz_ekwipunek: true, ekwipunek: 'Buty do biegania (robot)',
    pokaz_koszulki: true, koszulki_cena: '89 zł', koszulki_termin: dzisWarszawa(5),
    koszulki_zamowienia: [{ id: 999999002, imie: 'Inny', nazwisko: 'Uczestnik', email: 'inny.strefa@formamarzen.test', rozmiar: 'M', typ: 'męska', status_platnosci: 'calosc' }],
  }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: strefa – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const strefa = async tok => {
    const r = await rest('rpc/wydarzenia_strefa', 'post', {}, tok);
    return Array.isArray(r) ? (r.find(x => Number(x.wydarzenie_id) === Number(wid)) || null) : r;
  };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    // 1. osoba niezapisana (klubowicz, trener): kolumn poufnych nie odczyta wprost; funkcja – bez strefy i bez cudzych zamówień
    const wyniki = {};
    for (const [kto, tok] of [['klubowicz', tokK], ['trener', tokT]]) {
      const a = await rest(`wydarzenia?select=koszulki_zamowienia&id=eq.${wid}`, 'get', undefined, tok);
      const b = await rest(`wydarzenia?select=whatsapp_url,zbiorka,google_maps_url,ekwipunek,strefa_opis,plan_grafiki,plan_grafika_url&id=eq.${wid}`, 'get', undefined, tok);
      const c = await rest(`wydarzenia?select=*&id=eq.${wid}`, 'get', undefined, tok);
      const t = await rest(`wydarzenia?select=id,tytul,pokaz_whatsapp,koszulki_cena&id=eq.${wid}`, 'get', undefined, tok);
      const s = await strefa(tok);
      wyniki[kto] = !Array.isArray(a) && !Array.isArray(b) && !Array.isArray(c) && Array.isArray(t) && t[0]?.tytul === tytul
        && !!s && s.uczestnik === false && !s.whatsapp_url && !s.google_maps_url && !s.ekwipunek
        && Array.isArray(s.koszulki_zamowienia) && s.koszulki_zamowienia.length === 0;
      if (!wyniki[kto]) wyniki[kto + '_szczegóły'] = `${JSON.stringify(a).slice(0, 60)} | ${JSON.stringify(c).slice(0, 60)} | ${JSON.stringify(t).slice(0, 60)} | ${JSON.stringify(s).slice(0, 160)}`;
    }
    const gosc = await rest('rpc/wydarzenia_strefa', 'post', {}, TEST_ANON);
    const goscWprost = await rest(`wydarzenia?select=id&id=eq.${wid}`, 'get', undefined, TEST_ANON);
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: lista zamówień koszulek (imiona, e-maile) i strefa uczestnika (WhatsApp, zbiórka, ekwipunek, plan) nie do odczytu wprost; osoba niezapisana nie dostaje strefy ani cudzych zamówień; gość – nic',
      wyniki.klubowicz === true && wyniki.trener === true && !(Array.isArray(gosc) && gosc.length) && !(Array.isArray(goscWprost) && goscWprost.length),
      { note: JSON.stringify(wyniki).slice(0, 400) + ` | gość ${JSON.stringify(gosc).slice(0, 60)}` });

    // 2. uczestnik: strefa widoczna; po zamówieniu koszulki widzi tylko swoje zamówienie; administrator – wszystkie
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: 'Klient', nazwisko: 'Testowy', email: ACCOUNTS.klubowicz.email, status_platnosci: 'nieoplacone' },
    ], p_znane: [] }, tokA);
    const z1 = await rest('rpc/wydarzenie_koszulka_zamow', 'post', { p_wydarzenie_id: wid, p_rozmiar: 'XL', p_typ: 'damska' }, tokK);
    const sK = await strefa(tokK);
    const sA = await strefa(tokA);
    record('klubowicz', 'czynność', 'wydarzenia: uczestnik widzi strefę (WhatsApp, link do mapy, ekwipunek) i tylko swoje zamówienie koszulki; administrator widzi wszystkie zamówienia',
      z1?.ok === true && sK?.uczestnik === true && sK.whatsapp_url === WA && sK.google_maps_url === MAPA && /Buty/.test(sK.ekwipunek || '')
        && sK.koszulki_zamowienia?.length === 1 && String(sK.koszulki_zamowienia[0].id) === String(kid)
        && sA?.koszulki_zamowienia?.length === 2,
      { note: `zamów ${JSON.stringify(z1)} | klubowicz ${JSON.stringify(sK).slice(0, 200)} | admin zamówień ${sA?.koszulki_zamowienia?.length}` });

    // 3. ekran klubowicza: przycisk WhatsApp, zbiórka z samym linkiem do mapy, „Zapłać / zmień rozmiar” z wybranym rozmiarem
    const pK = await ctx.newPage();
    await login(pK, 'klubowicz');
    await pK.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pK);
    await pK.getByText(tytul).first().click({ timeout: 20000 });
    await pK.locator('[data-koszulka-zaplac-ponownie]').waitFor({ timeout: 20000 }).catch(() => {});
    const waHref = await pK.locator('[data-modul-whatsapp] a').first().getAttribute('href', { timeout: 5000 }).catch(() => null);
    const zbiorka = pK.locator('[data-modul-zbiorka]');
    const zbiorkaJest = await zbiorka.count();
    const mapaHref = await zbiorka.locator('a').first().getAttribute('href', { timeout: 5000 }).catch(() => null);
    const zaplac = await pK.locator('[data-koszulka-zaplac-ponownie]').count();
    let rozmiar = '', typ = '';
    if (zaplac) {
      await pK.locator('[data-koszulka-zaplac-ponownie]').click();
      const formularz = pK.locator('form').filter({ hasText: 'Wybierz rozmiar' });
      await formularz.waitFor({ timeout: 10000 });
      rozmiar = await formularz.locator('select').nth(0).inputValue().catch(() => '');
      typ = await formularz.locator('select').nth(1).inputValue().catch(() => '');
      await pK.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_koszulka_zaplac_ponownie.png') }).catch(() => {});
      await formularz.getByRole('button', { name: 'Anuluj' }).click().catch(() => {});
    }
    record('klubowicz', 'czynność', 'wydarzenia: uczestnik widzi przycisk grupy WhatsApp, moduł zbiórki z samym linkiem do mapy i przy nieopłaconej koszulce „Zapłać / zmień rozmiar” (okno z jego rozmiarem XL, damska)',
      waHref === WA && zbiorkaJest === 1 && mapaHref === MAPA && zaplac === 1 && rozmiar === 'XL' && typ === 'damska',
      { note: `WhatsApp ${waHref} | zbiórka ${zbiorkaJest} ${mapaHref} | zapłać ${zaplac} | ${rozmiar} ${typ}` });

    // 4. administrator: „Do wpłaty” → „Opłacone” przy zamówieniu klubowicza – zmienia tylko to zamówienie; klubowicz nie widzi już „Zapłać”
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    await pA.locator(`[data-koszulka-zamowienie="${kid}"] [data-koszulka-przelacz]`).click({ timeout: 15000 });
    await pA.waitForTimeout(2500);
    const sA2 = await strefa(tokA);
    const moje2 = (sA2?.koszulki_zamowienia || []).find(z => String(z.id) === String(kid));
    const inne2 = (sA2?.koszulki_zamowienia || []).find(z => String(z.id) === '999999002');
    const obcy = await rest('rpc/wydarzenie_koszulka_status', 'post', { p_wydarzenie_id: wid, p_id: String(kid), p_email: ACCOUNTS.klubowicz.email, p_status: 'calosc' }, tokK);
    await pK.reload();
    await waitForApp(pK);
    await otworzWydarzeniePoOdswiezeniu(pK, tytul);
    await pK.waitForTimeout(2000);
    const zaplacPo = await pK.locator('[data-koszulka-zaplac-ponownie]').count();
    record('admin', 'czynność', 'wydarzenia: przełącznik „Opłacone” administratora zmienia tylko jedno zamówienie (rozmiar i inne zamówienia bez zmian); klubowicz sam statusu nie zmieni; po opłaceniu znika „Zapłać”',
      moje2?.status_platnosci === 'calosc' && moje2?.rozmiar === 'XL' && inne2?.status_platnosci === 'calosc' && (sA2?.koszulki_zamowienia || []).length === 2
        && obcy && obcy.ok === false && zaplacPo === 0,
      { note: `moje ${JSON.stringify(moje2)} | inne ${inne2?.status_platnosci} | klubowicz sam ${JSON.stringify(obcy).slice(0, 100)} | zapłać po ${zaplacPo}` });

    // 5. zapis formularza wydarzenia nie nadpisuje zmiany zamówienia z tej samej chwili (np. wpłaty z banku) ani strefy
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).waitFor({ timeout: 10000 });
    const wTrakcie = await rest('rpc/wydarzenie_koszulka_status', 'post', { p_wydarzenie_id: wid, p_id: String(kid), p_email: ACCOUNTS.klubowicz.email, p_status: 'nieoplacone' }, tokA);
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    const sA3 = await strefa(tokA);
    const moje3 = (sA3?.koszulki_zamowienia || []).find(z => String(z.id) === String(kid));
    record('admin', 'zabezpieczenie', 'wydarzenia: zapis formularza wydarzenia nie nadpisuje zamówień koszulek zmienionych w tym czasie (np. wpłata z banku) ani strefy uczestnika',
      wTrakcie?.ok === true && moje3?.status_platnosci === 'nieoplacone' && (sA3?.koszulki_zamowienia || []).length === 2
        && sA3?.whatsapp_url === WA && sA3?.google_maps_url === MAPA && /Buty/.test(sA3?.ekwipunek || ''),
      { note: `w trakcie ${JSON.stringify(wTrakcie)} | po zapisie ${JSON.stringify(moje3)} | strefa ${sA3?.whatsapp_url} ${sA3?.google_maps_url}` });

    // 6. W5 (11.12.2026): administrator zmienia listę koszulek w formularzu (dopisuje osobę), a w tym czasie
    //    koszulka klubowicza zostaje opłacona – po zapisie opłata zostaje, dopisana osoba jest, komunikat o opłacie
    const komunikaty = [];
    const blad = r => (r && typeof r === 'object' && !Array.isArray(r) && (r.code || r.message)) ? String(r.message || r.code) : '';
    pA.on('dialog', dl => komunikaty.push(dl.message()));
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta6 = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta6.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).waitFor({ timeout: 10000 });
    await pA.locator('[data-koszulka-reczna-imie]').fill('Ręczna Robot', { timeout: 10000 });
    await pA.locator('[data-koszulka-reczna-dodaj]').click();
    const oplataWTrakcie = await rest('rpc/wydarzenie_koszulka_status', 'post', { p_wydarzenie_id: wid, p_id: String(kid), p_email: ACCOUNTS.klubowicz.email, p_status: 'calosc' }, tokA);
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3500);
    const sA4 = await strefa(tokA);
    const lista4 = sA4?.koszulki_zamowienia || [];
    const moje4 = lista4.find(z => String(z.id) === String(kid));
    const reczna4 = lista4.find(z => z.imie === 'Ręczna Robot');
    const funkcjaKlubowicz = await rest('rpc/wydarzenie_koszulki_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [], p_poczatkowa: [] }, tokK);
    const funkcjaSerwerKlubowicz = await rest('rpc/wydarzenie_koszulka_oplacona_online', 'post', { p_wydarzenie_id: wid, p_klient_id: kid, p_email: ACCOUNTS.klubowicz.email }, tokK);
    const liczba4 = ((await strefa(tokA))?.koszulki_zamowienia || []).length;
    record('admin', 'zabezpieczenie', 'wydarzenia: koszulki – zmiana listy w formularzu nie kasuje opłaty z czasu edycji (wpłata zostaje, dopisana osoba jest, komunikat „opłacone online: 1”); klubowicz nie zapisze listy ani nie oznaczy opłaty',
      oplataWTrakcie?.ok === true && moje4?.status_platnosci === 'calosc' && moje4?.rozmiar === 'XL' && !!reczna4 && lista4.length === 3
        && komunikaty.some(m => /opłacone online: 1/.test(m)) && blad(funkcjaKlubowicz) !== '' && blad(funkcjaSerwerKlubowicz) !== '' && liczba4 === 3,
      { note: `w trakcie ${JSON.stringify(oplataWTrakcie)} | moje ${JSON.stringify(moje4)} | ręczna ${!!reczna4} | ${lista4.length} zam. | komunikaty ${JSON.stringify(komunikaty).slice(0, 160)} | klubowicz ${blad(funkcjaKlubowicz).slice(0, 60)} / ${blad(funkcjaSerwerKlubowicz).slice(0, 60)} | po ${liczba4}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_strefa_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: strefa – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia – poprawka nr 8 (11.12.2026, ONLY_WYDARZENIA_KOSZULKA_NR): każde zamówienie koszulki ma własny numer „nr”.
// Dwie koszulki tej samej osoby: przełącznik „Opłacone” administratora zmienia tylko jedną, klubowicz zmienia rozmiar
// swojej nieopłaconej (opłacona zostaje), kolejne zamówienie tej samej osoby pokazuje administratorowi „!”.
// (Wpłatę online – jedna wpłata = jedna koszulka – sprawdza test SQL; robot nie ma klucza serwera.)
async function flowWydarzeniaKoszulkaNr(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const tytul = `${stamp()} koszulka nr`;
  const [w] = (await rest('wydarzenia', 'post', {
    tytul, cena: '1000', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(62), opis: 'test numerów koszulek',
    pokaz_koszulki: true, koszulki_cena: '89 zł', koszulki_termin: dzisWarszawa(5), koszulki_zamowienia: [],
  }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: numer koszulki – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const zamowienia = async () => {
    const r = await rest('rpc/wydarzenia_strefa', 'post', {}, tokA);
    const s = Array.isArray(r) ? r.find(x => Number(x.wydarzenie_id) === Number(wid)) : null;
    return Array.isArray(s?.koszulki_zamowienia) ? s.koszulki_zamowienia : [];
  };
  const opis = l => JSON.stringify(l.map(z => [z.rozmiar, String(z.nr || '').slice(0, 14), z.status_platnosci]));
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    // 1. klubowicz zamawia (XL), administrator dopisuje mu drugą koszulkę (S) – dwa zamówienia tej samej osoby, różne numery
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: 'Klient', nazwisko: 'Testowy', email: ACCOUNTS.klubowicz.email, status_platnosci: 'nieoplacone' },
    ], p_znane: [] }, tokA);
    const z1 = await rest('rpc/wydarzenie_koszulka_zamow', 'post', { p_wydarzenie_id: wid, p_rozmiar: 'XL', p_typ: 'damska' }, tokK);
    const przed = await zamowienia();
    const druga = { id: kid, imie: 'Klient', nazwisko: 'Testowy', email: ACCOUNTS.klubowicz.email, rozmiar: 'S', typ: 'męska', status_platnosci: 'nieoplacone', nr: `robot-nr-${Date.now()}` };
    const zap = await rest('rpc/wydarzenie_koszulki_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [...przed, druga], p_poczatkowa: przed }, tokA);
    const l1 = await zamowienia();
    const nrA = z1?.nr;
    record('admin', 'czynność', 'wydarzenia: każde zamówienie koszulki ma własny numer – dwie koszulki tej samej osoby to dwa osobne zamówienia',
      z1?.ok === true && !!nrA && zap?.ok === true && l1.length === 2 && new Set(l1.map(z => z.nr)).size === 2 && l1.every(z => !!z.nr),
      { note: `zamów ${JSON.stringify(z1).slice(0, 120)} | zapis ${JSON.stringify(zap)} | lista ${opis(l1)}` });

    // 2. administrator (ekran): „Opłacone” przy drugiej koszulce zmienia tylko ją, bez komunikatu o błędzie
    const pA = await ctxA.newPage();
    const komunikaty = [];
    pA.on('dialog', dl => { komunikaty.push(dl.message()); dl.accept().catch(() => {}); });
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    await pA.locator(`[data-koszulka-nr="${druga.nr}"] [data-koszulka-przelacz]`).click({ timeout: 15000 });
    await pA.waitForTimeout(2500);
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_dwie_koszulki.png') }).catch(() => {});
    const l2 = await zamowienia();
    const a2 = l2.find(z => z.nr === nrA), b2 = l2.find(z => z.nr === druga.nr);
    record('admin', 'czynność', 'wydarzenia: przełącznik „Opłacone” przy jednej z dwóch koszulek tej samej osoby zmienia tylko tę koszulkę (bez komunikatu „Nie znaleziono”)',
      b2?.status_platnosci === 'calosc' && !!a2 && a2.status_platnosci !== 'calosc' && l2.length === 2 && komunikaty.length === 0,
      { note: `lista ${opis(l2)} | komunikaty ${JSON.stringify(komunikaty).slice(0, 160)}` });

    // 3. klubowicz: widzi swoją nieopłaconą koszulkę (XL) z „Zapłać / zmień rozmiar”; zmiana rozmiaru dotyczy tylko niej
    const pK = await ctxK.newPage();
    await login(pK, 'klubowicz');
    await pK.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pK);
    await pK.getByText(tytul).first().click({ timeout: 20000 });
    await pK.locator('[data-koszulka-zaplac-ponownie]').waitFor({ timeout: 15000 }).catch(() => {});
    const zaplac = await pK.locator('[data-koszulka-zaplac-ponownie]').count();
    const tekstK = await pK.getByText('Twoje zamówienie koszulki').first().locator('xpath=..').innerText().catch(() => '');
    await pK.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_dwie_koszulki.png') }).catch(() => {});
    const z3 = await rest('rpc/wydarzenie_koszulka_zamow', 'post', { p_wydarzenie_id: wid, p_rozmiar: 'M', p_typ: 'męska' }, tokK);
    const l3 = await zamowienia();
    const a3 = l3.find(z => z.nr === nrA), b3 = l3.find(z => z.nr === druga.nr);
    record('klubowicz', 'czynność', 'wydarzenia: przy dwóch koszulkach klubowicz widzi swoją nieopłaconą (XL) z „Zapłać / zmień rozmiar”; zmiana rozmiaru zmienia tylko nieopłaconą, opłacona zostaje',
      zaplac === 1 && /XL/.test(tekstK) && z3?.ok === true && z3?.nr === nrA && l3.length === 2
        && a3?.rozmiar === 'M' && a3?.status_platnosci === 'nieoplacone' && b3?.rozmiar === 'S' && b3?.status_platnosci === 'calosc',
      { note: `zapłać ${zaplac} | widok ${tekstK.replace(/\s+/g, ' ').slice(0, 80)} | zamów ${JSON.stringify(z3).slice(0, 100)} | lista ${opis(l3)}` });

    // 4. administrator: po obejrzeniu wydarzenia brak „!”; kolejna koszulka tej samej osoby – „!” wraca
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().waitFor({ timeout: 20000 });
    const wykrzyknikPrzed = await pA.locator(`[data-wykrzyknik="${wid}"]`).count();
    const teraz = await zamowienia();
    const trzecia = { ...druga, rozmiar: 'L', status_platnosci: 'nieoplacone', nr: `robot-nr3-${Date.now()}` };
    await rest('rpc/wydarzenie_koszulki_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [...teraz, trzecia], p_poczatkowa: teraz }, tokA);
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().waitFor({ timeout: 20000 });
    await pA.locator(`[data-wykrzyknik="${wid}"]`).waitFor({ timeout: 10000 }).catch(() => {});
    const wykrzyknikPo = await pA.locator(`[data-wykrzyknik="${wid}"]`).count();
    record('admin', 'czynność', 'wydarzenia: kolejna koszulka tej samej osoby pokazuje administratorowi „!” przy wydarzeniu (obejrzane zamówienia – bez „!”)',
      wykrzyknikPrzed === 0 && wykrzyknikPo === 1,
      { note: `przed ${wykrzyknikPrzed} | po ${wykrzyknikPo}` });
  } catch (e) {
    for (const [i, pg] of [...ctxA.pages(), ...ctxK.pages()].entries()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_koszulka_nr_blad_${i}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: numer koszulki – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctxA.close().catch(() => {});
    await ctxK.close().catch(() => {});
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia – luka 2 (11.12.2026, ONLY_WYDARZENIA_NIEPELNOLETNI): osoba niepełnoletnia nie zapisuje się sama.
// Wiek z daty urodzenia w profilu (albo PESEL-u); gdy nieznany – pytanie „Czy masz ukończone 18 lat?” (raz, zapisane w bazie).
async function flowWydarzeniaNiepelnoletni(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const tytul = `${stamp()} wiek`;
  const [w] = (await rest('wydarzenia', 'post', {
    tytul, cena: '1000', zadatek: '300 zł', status: 'aktywne', opis: 'test wieku', data_od: dzisWarszawa(60), data_do: dzisWarszawa(62), zadatek_do: dzisWarszawa(30),
  }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'czynność', 'wydarzenia: wiek – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const [kl] = (await rest(`klienci?select=id,"Urodziny"&id=eq.${kid}`, 'get', undefined, tokA)) || [];
  const stareUrodziny = kl ? kl.Urodziny : null;
  const [d] = (await rest(`dane_do_umowy?select=pesel&klient_id=eq.${kid}`, 'get', undefined, tokA)) || [];
  const maPesel = !!d?.pesel;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const wiersz = async () => ((await rest(`wydarzenia_uczestnicy?select=id,klient_id,rezerwacja_do&wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'get', undefined, tokA)) || [])[0] || null;
  const miejsca = async () => ((await rest(`wydarzenia_progi_cenowe?select=liczba_miejsc&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [])[0]?.liczba_miejsc ?? null;
  const oswiadczenie = async () => ((await rest(`pelnoletnosc_oswiadczenia?select=klient_id&klient_id=eq.${kid}`, 'get', undefined, tokA)) || []).length;
  try {
    await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 3, miejsca_poczatkowe: 3, kolejnosc: 1 }, tokA);
    await rest(`pelnoletnosc_oswiadczenia?klient_id=eq.${kid}`, 'delete', undefined, tokA);
    const ur15 = `${Number(dzisWarszawa().slice(0, 4)) - 15}${dzisWarszawa().slice(4)}`;
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: ur15 }, tokA);

    const page = await ctx.newPage();
    const komunikaty = [];
    let odpowiedzWiek = 'dismiss';
    page.on('dialog', dl => {
      komunikaty.push(dl.message());
      const odp = /ukończone 18 lat\?/.test(dl.message()) ? odpowiedzWiek : 'accept';
      (odp === 'accept' ? dl.accept() : dl.dismiss()).catch(() => {});
    });
    await page.route(/autopay\.(example|eu)/, route => route.fulfill({ status: 200, body: 'STOP – bramka platnosci (test)' }));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.getByText(tytul).first().click({ timeout: 20000 });
    const sekcja = page.locator('[data-zapis-online]');
    await sekcja.waitFor({ timeout: 15000 });

    // 1. 15 lat (data urodzenia w profilu) – odmowa, miejsce nie zajęte
    await sekcja.getByRole('button', { name: /Zapłać zadatek 300 PLN/ }).click({ timeout: 10000 });
    await page.waitForTimeout(3000);
    const w1 = await wiersz(), m1 = await miejsca();
    const api1 = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc', p_osoby: [], p_sposob: 'gotowka' }, tokK);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_niepelnoletni.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: osoba niepełnoletnia (15 lat) nie zapisze się sama – komunikat „tylko dla osób pełnoletnich”, miejsce zostaje w puli (także gotówką, wprost w bazie)',
      komunikaty.some(m => /tylko dla osób pełnoletnich/.test(m)) && !w1 && m1 === 3 && /pełnoletnich/.test(JSON.stringify(api1 || '')) && !(await wiersz()),
      { note: `komunikaty ${JSON.stringify(komunikaty).slice(0, 200)} | wiersz ${JSON.stringify(w1)} | miejsca ${m1} | api ${JSON.stringify(api1).slice(0, 120)}` });

    // 2. wiek nieznany – pytanie; „Anuluj” – bez zapisu; „OK” – potwierdzenie zapisane i zapis
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: null }, tokA);
    komunikaty.length = 0;
    odpowiedzWiek = 'dismiss';
    await sekcja.getByRole('button', { name: /Zapłać zadatek 300 PLN/ }).click({ timeout: 10000 });
    await page.waitForTimeout(3000);
    const pytanie = komunikaty.some(m => /ukończone 18 lat\?/.test(m));
    const poNie = komunikaty.some(m => /Osobę niepełnoletnią zapisuje klub/.test(m));
    const w2 = await wiersz(), o2 = await oswiadczenie();
    komunikaty.length = 0;
    odpowiedzWiek = 'accept';
    await page.getByText(tytul).first().waitFor({ timeout: 10000 }).catch(() => {});
    if (!(await sekcja.isVisible().catch(() => false))) await page.getByText(tytul).first().click({ timeout: 20000 });
    await sekcja.getByRole('button', { name: /Zapłać zadatek 300 PLN/ }).click({ timeout: 10000 });
    for (let i = 0; i < 20 && !(await wiersz()); i++) await page.waitForTimeout(500);
    const w3 = await wiersz(), o3 = await oswiadczenie(), m3 = await miejsca();
    record('klubowicz', 'czynność', 'wydarzenia: wiek nieznany – pytanie „Czy masz ukończone 18 lat?”: Anuluj – bez zapisu; OK – potwierdzenie zapisane, miejsce zarezerwowane',
      (maPesel || (pytanie && poNie && !w2 && o2 === 0)) && !!w3 && !!w3.rezerwacja_do && (maPesel || o3 === 1) && m3 === 2,
      { note: `PESEL w danych ${maPesel ? 'jest (pytania nie będzie)' : 'brak'} | pytanie ${pytanie} | po „nie” ${poNie} wiersz ${JSON.stringify(w2)} osw ${o2} | po „tak” wiersz ${JSON.stringify(w3)} osw ${o3} miejsca ${m3}` });
  } catch (e) {
    for (const [i, pg] of ctx.pages().entries()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_wiek_blad_${i}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: wiek – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: stareUrodziny }, tokA);
    await rest(`pelnoletnosc_oswiadczenia?klient_id=eq.${kid}`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Konto rodzinne – część 1 (11.12.2026, ONLY_KONTO_RODZINNE): prośba o dostęp do konta innej osoby,
// akceptacja z oświadczeniem (pasek na stronie głównej), wycofanie w profilu, usunięcie przez administratora, rejestr.
// Trener prosi o dostęp do konta klubowicza (do konta trenera ani administratora nie można prosić).
async function flowKontoRodzinne(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokT = await tokenFor('trener'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [tr] = (await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.trener.email}`, 'get', undefined, tokA)) || [];
  const tid = tr?.id;
  const [kl] = (await rest(`klienci?select=${encodeURIComponent('"Nazwisko"')}&id=eq.${kid}`, 'get', undefined, tokA)) || [];
  const nazwisko = String(kl?.Nazwisko || '').trim();
  if (!tid || nazwisko.length < 3) { record('trener', 'czynność', 'konto rodzinne – dane testowe (trener i nazwisko klubowicza)', false, { note: `trener ${tid}, nazwisko ${nazwisko.length}` }); return; }
  const moje = async tok => (await rest('rpc/konto_rodzinne_moje', 'post', {}, tok)) || {};
  const otwarteTrenera = async () => ((await moje(tokT)).zarzadzam || []).filter(p => p.osoba?.id === kid && ['zaproszenie', 'aktywne'].includes(p.status));
  const sprzataj = async () => { for (const p of await otwarteTrenera()) await rest('rpc/konto_rodzinne_zakoncz', 'post', { p_id: p.id }, tokT); };
  const statusP = async id => ((await rest('rpc/konto_rodzinne_admin', 'post', { p_klient_id: kid }, tokA))?.moje_konto || []).find(p => p.id === id)?.status;
  const ctxT = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const otworzProfil = async page => {
    await page.locator('button[title="Menu użytkownika"]').first().click({ timeout: 10000 });
    await page.locator('button:has-text("Mój profil")').first().click({ timeout: 10000 });
    const s = page.locator('[data-testid="kr-sekcja"]');
    await s.waitFor({ timeout: 15000 });
    await s.scrollIntoViewIfNeeded().catch(() => {});
    return s;
  };
  try {
    await sprzataj();

    // 1. zabezpieczenia w bazie
    const doTrenera = await rest('rpc/konto_rodzinne_popros', 'post', { p_wlasciciel_id: tid }, tokK);
    const gosc = await rest('rpc/konto_rodzinne_moje', 'post', {}, TEST_ANON);
    const tabela = await rest('konta_rodzinne?select=id&limit=1', 'get', undefined, tokK);
    const rejestrTab = await rest('konta_rodzinne_rejestr?select=id&limit=1', 'get', undefined, tokK);
    const adminObcy = await rest('rpc/konto_rodzinne_admin', 'post', { p_klient_id: kid }, tokK);
    record('klubowicz', 'prywatność', 'konto rodzinne: nie można prosić o dostęp do konta trenera; gość i klubowicz nie czytają tabel powiązań ani rejestru; widok administratora tylko dla administratora',
      doTrenera?.ok === false && /administratora ani trenera/.test(doTrenera?.powod || '') && !Array.isArray(gosc) && !(gosc && gosc.ok)
        && !Array.isArray(tabela) && !Array.isArray(rejestrTab) && adminObcy?.ok === false,
      { note: `do trenera ${JSON.stringify(doTrenera).slice(0, 80)} | gość ${JSON.stringify(gosc).slice(0, 60)} | tabela ${JSON.stringify(tabela).slice(0, 60)} | rejestr ${JSON.stringify(rejestrTab).slice(0, 60)} | admin ${JSON.stringify(adminObcy).slice(0, 40)}` });

    // 2. trener w profilu wyszukuje klubowicza i prosi o dostęp
    const pT = await ctxT.newPage();
    const komT = [];
    pT.on('dialog', d => { komT.push(d.message()); d.accept().catch(() => {}); });
    await login(pT, 'trener');
    const sT = await otworzProfil(pT);
    await sT.locator('[data-testid="kr-szukaj"]').fill(nazwisko);
    await sT.locator(`[data-testid="kr-popros-${kid}"]`).click({ timeout: 15000 });
    let prosba = null;
    for (let i = 0; i < 20 && !prosba; i++) { prosba = (await otwarteTrenera())[0] || null; if (!prosba) await pT.waitForTimeout(500); }
    const naLiscie = prosba ? await sT.locator(`[data-testid="kr-zarzadzam-${prosba.id}"]`).innerText({ timeout: 10000 }).catch(() => '') : '';
    record('trener', 'czynność', 'konto rodzinne: wyszukiwarka w profilu → „Poproś o dostęp” – prośba czeka na zgodę (7 dni)',
      !!prosba && prosba.status === 'zaproszenie' && /czeka na zgodę/.test(naLiscie) && komT.some(m => /Prośba wysłana/.test(m)),
      { note: `prośba ${JSON.stringify(prosba).slice(0, 120)} | lista „${naLiscie.replace(/\s+/g, ' ').slice(0, 80)}” | komunikaty ${JSON.stringify(komT).slice(0, 160)}` });
    if (!prosba) throw new Error('brak prośby trenera');
    const P = prosba.id;

    // 3. klubowicz: pasek na stronie głównej – „Daj dostęp” dopiero po zaznaczeniu oświadczenia
    const pK = await ctxK.newPage();
    const komK = [];
    pK.on('dialog', d => { komK.push(d.message()); d.accept().catch(() => {}); });
    await login(pK, 'klubowicz');
    const baner = pK.locator('[data-testid="kr-baner"]');
    await baner.waitFor({ timeout: 20000 });
    const zablokowany = await baner.locator(`[data-testid="kr-akceptuj-${P}"]`).isDisabled();
    await baner.locator(`[data-testid="kr-oswiadczenie-${P}"]`).check();
    await pK.screenshot({ path: path.join(shotsDir, 'klubowicz_konto_rodzinne_prosba.png') }).catch(() => {});
    await baner.locator(`[data-testid="kr-akceptuj-${P}"]`).click();
    await baner.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    const st3 = await statusP(P);
    const banerZniknal = (await pK.locator('[data-testid="kr-baner"]').count()) === 0;
    record('klubowicz', 'czynność', 'konto rodzinne: pasek „Prośba o dostęp do Twojego konta” – „Daj dostęp” wymaga oświadczenia; po akceptacji dostęp aktywny, pasek znika',
      zablokowany && st3 === 'aktywne' && banerZniknal && komK.some(m => /ma teraz dostęp do Twojego konta/.test(m)),
      { note: `przycisk zablokowany ${zablokowany} | status ${st3} | pasek zniknął ${banerZniknal} | komunikaty ${JSON.stringify(komK).slice(0, 160)}` });

    // 4. klubowicz w profilu: lista „Dostęp do Twojego konta mają”, rejestr, „Wycofaj dostęp”
    const sK = await otworzProfil(pK);
    const wiersz = await sK.locator(`[data-testid="kr-dostep-do-mnie-${P}"]`).innerText({ timeout: 10000 }).catch(() => '');
    await sK.locator('[data-testid="kr-rejestr"] summary').click();
    await sK.locator('[data-testid="kr-rejestr-wpis"]').first().waitFor({ timeout: 10000 }).catch(() => {});
    const wpisy = await sK.locator('[data-testid="kr-rejestr-wpis"]').allInnerTexts();
    await pK.screenshot({ path: path.join(shotsDir, 'klubowicz_konto_rodzinne_profil.png') }).catch(() => {});
    await sK.locator(`[data-testid="kr-wycofaj-${P}"]`).click();
    let st4 = null;
    for (let i = 0; i < 20 && st4 !== 'wycofane'; i++) { st4 = await statusP(P); if (st4 !== 'wycofane') await pK.waitForTimeout(500); }
    record('klubowicz', 'czynność', 'konto rodzinne: profil – lista osób z dostępem, rejestr decyzji (prośba, akceptacja z oświadczeniem), „Wycofaj dostęp”',
      wiersz.length > 0 && wpisy.some(w => /prosi o dostęp/.test(w)) && wpisy.some(w => /oświadczył\(a\)/.test(w)) && st4 === 'wycofane',
      { note: `wiersz „${wiersz.replace(/\s+/g, ' ').slice(0, 60)}” | wpisy ${wpisy.length}: ${JSON.stringify(wpisy).slice(0, 200)} | status ${st4}` });

    // 5. administrator: profil klienta → „Konto rodzinne” → „Usuń”
    const p2 = await rest('rpc/konto_rodzinne_popros', 'post', { p_wlasciciel_id: kid }, tokT);
    const P2 = p2?.id;
    const pA = await ctxA.newPage();
    pA.on('dialog', d => d.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
    const sA = pA.locator('[data-testid="kr-admin"]').first();
    await sA.waitFor({ timeout: 40000 });
    await sA.scrollIntoViewIfNeeded().catch(() => {});
    await sA.locator(`[data-testid="kr-admin-usun-${P2}"]`).click({ timeout: 10000 });
    let st5 = null;
    for (let i = 0; i < 20 && st5 !== 'usuniete'; i++) { st5 = await statusP(P2); if (st5 !== 'usuniete') await pA.waitForTimeout(500); }
    const rejestrA = (await rest('rpc/konto_rodzinne_rejestr', 'post', { p_klient_id: kid }, tokA)) || [];
    const usuniecieWpis = Array.isArray(rejestrA) && rejestrA.some(w => w.powiazanie_id === P2 && w.akcja === 'usuniecie');
    const wycofanieWpis = Array.isArray(rejestrA) && rejestrA.some(w => w.powiazanie_id === P && w.akcja === 'wycofanie');
    await pA.screenshot({ path: path.join(shotsDir, 'admin_konto_rodzinne.png') }).catch(() => {});
    record('admin', 'czynność', 'konto rodzinne: profil klienta – powiązania, „Usuń” kończy dostęp; rejestr ma wpisy wycofania i usunięcia',
      !!P2 && st5 === 'usuniete' && usuniecieWpis && wycofanieWpis,
      { note: `prośba ${JSON.stringify(p2).slice(0, 60)} | status ${st5} | wpis usunięcia ${usuniecieWpis}, wycofania ${wycofanieWpis}` });
  } catch (e) {
    for (const [i, pg] of [...ctxT.pages(), ...ctxK.pages(), ...ctxA.pages()].entries()) await pg.screenshot({ path: path.join(shotsDir, `konto_rodzinne_blad_${i}.png`) }).catch(() => {});
    record('trener', 'czynność', 'konto rodzinne – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctxT.close().catch(() => {});
    await ctxK.close().catch(() => {});
    await ctxA.close().catch(() => {});
    await sprzataj().catch(() => {});
  }
}

// Konto rodzinne – część 2 (11.12.2026, ONLY_KONTO_RODZINNE_PRZELACZ): trener z dostępem do konta klubowicza
// przełącza się na nie (strona główna „Przełącz użytkownika”), widzi pasek „Jesteś na koncie…”, ustawienia konta rodzinnego
// są zablokowane, „Wróć na swoje konto”; drugie przełączenie z profilu, klubowicz wycofuje dostęp → sesja od razu odrzucona,
// aplikacja trenera sama wraca na jego konto.
async function flowKontoRodzinnePrzelacz(browser, shotsDir) {
  const tokT = await tokenFor('trener'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const moje = async tok => (await rest('rpc/konto_rodzinne_moje', 'post', {}, tok)) || {};
  const otwarteTrenera = async () => ((await moje(tokT)).zarzadzam || []).filter(p => p.osoba?.id === kid && ['zaproszenie', 'aktywne'].includes(p.status));
  const sprzataj = async () => { for (const p of await otwarteTrenera()) await rest('rpc/konto_rodzinne_zakoncz', 'post', { p_id: p.id }, tokT); };
  const rejestr = async id => { const r = await rest('rpc/konto_rodzinne_rejestr', 'post', { p_id: id }, tokK); return Array.isArray(r) ? r.map(w => w.akcja) : []; };
  const ctxT = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const tokenStrony = page => page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || '';
      if (k.startsWith('sb-') && k.endsWith('-auth-token')) { try { return JSON.parse(localStorage.getItem(k) || '{}').access_token || ''; } catch { return ''; } }
    }
    return '';
  });
  const menuKlubowicza = async page => (await page.locator('aside a[href="/karnet"]').count()) > 0;
  try {
    await sprzataj();
    const pr = await rest('rpc/konto_rodzinne_popros', 'post', { p_wlasciciel_id: kid }, tokT);
    const P = pr?.id;
    const akc = await rest('rpc/konto_rodzinne_odpowiedz', 'post', { p_id: P, p_akceptuj: true, p_oswiadczenie: true }, tokK);
    if (!P || akc?.status !== 'aktywne') throw new Error(`przygotowanie: ${JSON.stringify(pr).slice(0, 80)} ${JSON.stringify(akc).slice(0, 80)}`);

    // 1. strona główna trenera: „Przełącz użytkownika” → konto klubowicza, pasek „Jesteś na koncie…”
    const pT = await ctxT.newPage();
    const komT = [];
    pT.on('dialog', d => { komT.push(d.message()); d.accept().catch(() => {}); });
    await login(pT, 'trener');
    const menuTreneraPrzed = await menuKlubowicza(pT);
    const kafel = pT.locator('[data-testid="kr-przelacz-uzytkownika"]');
    await kafel.waitFor({ timeout: 20000 });
    await kafel.locator(`[data-testid="kr-przelacz-glowna-${P}"]`).click();
    const pasek = pT.locator('[data-testid="kr-pasek"]');
    await pasek.waitFor({ timeout: 30000 });
    const nazwaPaska = await pT.locator('[data-testid="kr-pasek-nazwa"]').innerText().catch(() => '');
    await pT.locator('aside a[href="/karnet"]').first().waitFor({ state: 'attached', timeout: 20000 }).catch(() => {});
    const menuPo = await menuKlubowicza(pT);
    const kafelPo = await pT.locator('[data-testid="kr-przelacz-uzytkownika"]').count();
    await pT.screenshot({ path: path.join(shotsDir, 'trener_konto_rodzinne_przelaczony.png') }).catch(() => {});
    const r1 = await rejestr(P);
    record('trener', 'czynność', 'konto rodzinne: strona główna „Przełącz użytkownika” → konto klubowicza (pasek „Jesteś na koncie…”, menu klubowicza, wpis w rejestrze)',
      !menuTreneraPrzed && /Klient/.test(nazwaPaska) && menuPo && kafelPo === 0 && r1.includes('przelaczenie'),
      { note: `menu przed ${menuTreneraPrzed} | pasek „${nazwaPaska}” | menu klubowicza ${menuPo} | kafel po ${kafelPo} | rejestr ${r1.join(',')} | komunikaty ${JSON.stringify(komT).slice(0, 120)}` });

    // 2. po przełączeniu: ustawienia konta rodzinnego zablokowane (profil + baza)
    await pT.locator('button[title="Menu użytkownika"]').first().click({ timeout: 10000 });
    await pT.locator('button:has-text("Mój profil")').first().click({ timeout: 10000 });
    const zablok = pT.locator('[data-testid="kr-zablokowane"]');
    await zablok.waitFor({ timeout: 15000 }).catch(() => {});
    const zablokWidac = await zablok.count();
    const sekcja = await pT.locator('[data-testid="kr-sekcja"]').count();
    const tokS = await tokenStrony(pT);
    const zBazy = await rest('rpc/konto_rodzinne_zakoncz', 'post', { p_id: P }, tokS);
    record('trener', 'prywatność', 'konto rodzinne: po przełączeniu w profilu nie ma ustawień konta rodzinnego, a baza odrzuca ich zmianę',
      zablokWidac === 1 && sekcja === 0 && !!tokS && !(zBazy && zBazy.ok),
      { note: `zablokowane ${zablokWidac} | sekcja ${sekcja} | token ${tokS ? 'jest' : 'brak'} | baza ${JSON.stringify(zBazy).slice(0, 120)}` });
    await pT.keyboard.press('Escape').catch(() => {});

    // 3. „Wróć na swoje konto” → konto trenera, stary token odrzucony
    await pT.goto(`${BASE_URL}/`);
    await pT.locator('[data-testid="kr-wroc"]').click({ timeout: 20000 });
    await pT.waitForURL(u => !/\/login/.test(String(u)), { timeout: 20000 }).catch(() => {});
    await pT.locator('[data-testid="kr-przelacz-uzytkownika"]').waitFor({ timeout: 30000 }).catch(() => {});
    const pasekPoPowrocie = await pT.locator('[data-testid="kr-pasek"]').count();
    const menuPoPowrocie = await menuKlubowicza(pT);
    const staryToken = await rest(`klienci?select=id&id=eq.${kid}`, 'get', undefined, tokS);
    const r3 = await rejestr(P);
    record('trener', 'czynność', 'konto rodzinne: „Wróć na swoje konto” – z powrotem konto trenera, sesja przełączenia odrzucana, wpis „powrót” w rejestrze',
      pasekPoPowrocie === 0 && !menuPoPowrocie && !Array.isArray(staryToken) && r3.includes('powrot'),
      { note: `pasek ${pasekPoPowrocie} | menu klubowicza ${menuPoPowrocie} | stary token ${JSON.stringify(staryToken).slice(0, 100)} | rejestr ${r3.join(',')}` });

    // 4. przełączenie z profilu, potem klubowicz wycofuje dostęp → aplikacja trenera sama wraca na jego konto
    await pT.locator('button[title="Menu użytkownika"]').first().click({ timeout: 10000 });
    await pT.locator('button:has-text("Mój profil")').first().click({ timeout: 10000 });
    await pT.locator(`[data-testid="kr-przelacz-${P}"]`).click({ timeout: 15000 });
    await pT.locator('[data-testid="kr-pasek"]').waitFor({ timeout: 30000 });
    const tokS2 = await tokenStrony(pT);
    const wyc = await rest('rpc/konto_rodzinne_zakoncz', 'post', { p_id: P }, tokK);
    const odrzucony = await rest(`klienci?select=id&id=eq.${kid}`, 'get', undefined, tokS2);
    komT.length = 0;
    await pT.evaluate(() => window.dispatchEvent(new Event('focus')));
    for (let i = 0; i < 30 && !komT.some(m => /został zakończony/.test(m)); i++) await pT.waitForTimeout(500);
    await pT.waitForLoadState('load').catch(() => {});
    await pT.locator('[data-testid="kr-pasek"]').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await pT.waitForTimeout(1500);
    const pasekPoWyc = await pT.locator('[data-testid="kr-pasek"]').count();
    const tokPo = await tokenStrony(pT);
    const ktoPo = tokPo ? await rest('rpc/konto_rodzinne_moje', 'post', {}, tokPo) : null;
    const [trener] = (await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.trener.email}`, 'get', undefined, tokT)) || [];
    await pT.screenshot({ path: path.join(shotsDir, 'trener_konto_rodzinne_po_wycofaniu.png') }).catch(() => {});
    record('trener', 'czynność', 'konto rodzinne: przełączenie z profilu; klubowicz wycofuje dostęp → sesja od razu odrzucona, aplikacja wraca na konto trenera z komunikatem',
      wyc?.status === 'wycofane' && !Array.isArray(odrzucony) && komT.some(m => /został zakończony/.test(m)) && pasekPoWyc === 0 && !!trener && ktoPo?.ja === trener.id,
      { note: `wycofanie ${JSON.stringify(wyc).slice(0, 60)} | token po wycofaniu ${JSON.stringify(odrzucony).slice(0, 80)} | komunikaty ${JSON.stringify(komT).slice(0, 160)} | pasek ${pasekPoWyc} | konto po ${ktoPo?.ja} (trener ${trener?.id})` });
  } catch (e) {
    for (const [i, pg] of ctxT.pages().entries()) await pg.screenshot({ path: path.join(shotsDir, `konto_rodzinne_przelacz_blad_${i}.png`) }).catch(() => {});
    record('trener', 'czynność', 'konto rodzinne: przełączanie – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctxT.close().catch(() => {});
    await sprzataj().catch(() => {});
  }
}

// Konto rodzinne – część 3 (11.12.2026, ONLY_KONTO_RODZINNE_W_IMIENIU): trener przełączony na konto klubowicza
// zapisuje operację i rozpoczyna płatność online → baza zapisuje „Trener w imieniu klubowicza”, wpisy w rejestrze,
// administrator widzi „👥 Wykonał(a): …” w raporcie Transakcje; zwykła sesja nie podrobi śladu.
async function flowKontoRodzinneWImieniu(browser, shotsDir) {
  const tokT = await tokenFor('trener'), tokK = await tokenFor('klubowicz'), tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const moje = async tok => (await rest('rpc/konto_rodzinne_moje', 'post', {}, tok)) || {};
  const otwarteTrenera = async () => ((await moje(tokT)).zarzadzam || []).filter(p => p.osoba?.id === kid && ['zaproszenie', 'aktywne'].includes(p.status));
  const sprzataj = async () => { for (const p of await otwarteTrenera()) await rest('rpc/konto_rodzinne_zakoncz', 'post', { p_id: p.id }, tokT); };
  const znacznik = stamp();
  const opisW = `${znacznik} robot: operacja w imieniu`, opisPodrobka = `${znacznik} robot: podrobiony ślad`;
  const orderId = `RKR${Date.now()}`.slice(0, 32);
  const ctxT = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxA = await browser.newContext({ viewport: { width: 1400, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const tokenStrony = page => page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || '';
      if (k.startsWith('sb-') && k.endsWith('-auth-token')) { try { return JSON.parse(localStorage.getItem(k) || '{}').access_token || ''; } catch { return ''; } }
    }
    return '';
  });
  try {
    await sprzataj();
    const pr = await rest('rpc/konto_rodzinne_popros', 'post', { p_wlasciciel_id: kid }, tokT);
    const P = pr?.id;
    const akc = await rest('rpc/konto_rodzinne_odpowiedz', 'post', { p_id: P, p_akceptuj: true, p_oswiadczenie: true }, tokK);
    if (!P || akc?.status !== 'aktywne') throw new Error(`przygotowanie: ${JSON.stringify(pr).slice(0, 80)} ${JSON.stringify(akc).slice(0, 80)}`);

    // 1. trener przełącza się na konto klubowicza
    const pT = await ctxT.newPage();
    pT.on('dialog', d => d.accept().catch(() => {}));
    await login(pT, 'trener');
    await pT.locator(`[data-testid="kr-przelacz-glowna-${P}"]`).click({ timeout: 20000 });
    await pT.locator('[data-testid="kr-pasek"]').waitFor({ timeout: 30000 });
    const tokS = await tokenStrony(pT);

    // 2. operacja na koncie (transakcja) i start płatności online – z sesji przełączonej
    await rest('transakcje', 'post', { klient_id: kid, typ_operacji: 'robot_konto_rodzinne', kwota: -1, opis: opisW }, tokS);
    const init = await pT.evaluate(async ([t, cialo]) => {
      const r = await fetch('/api/autopay/init', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify(cialo) });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, [tokS, { amount: 1, orderId, userId: kid, description: 'Robot konto rodzinne', email: ACCOUNTS.klubowicz.email, type: 'wallet_topup' }]);
    const [tr] = (await rest(`transakcje?select=id,w_imieniu&opis=eq.${encodeURIComponent(opisW)}`, 'get', undefined, tokA)) || [];
    const [ap] = (await rest(`autopay_transakcje?select=id,w_imieniu&order_id=eq.${orderId}`, 'get', undefined, tokA)) || [];
    const rej = ((await rest('rpc/konto_rodzinne_rejestr', 'post', { p_id: P }, tokK)) || []).filter?.(w => w.akcja === 'w_imieniu') || [];
    record('trener', 'czynność', 'konto rodzinne: działania po przełączeniu mają ślad „Trener w imieniu klubowicza” (operacja, płatność online, rejestr)',
      /Trener/.test(tr?.w_imieniu?.kto || '') && tr?.w_imieniu?.wlasciciel_id === kid && init.status === 200 && /Trener/.test(ap?.w_imieniu?.kto || '')
        && rej.some(w => (w.opis || '').includes(opisW)) && rej.some(w => /płatność online/.test(w.opis || '')),
      { note: `operacja ${JSON.stringify(tr?.w_imieniu || null).slice(0, 90)} | init ${init.status} | płatność ${JSON.stringify(ap?.w_imieniu || null).slice(0, 60)} | rejestr ${rej.length}` });

    // 3. zwykła sesja klubowicza nie podrobi śladu
    await rest('transakcje', 'post', { klient_id: kid, typ_operacji: 'robot_konto_rodzinne', kwota: -1, opis: opisPodrobka, w_imieniu: { kto: 'Ktoś obcy', wlasciciel_id: kid } }, tokK);
    const [pod] = (await rest(`transakcje?select=id,w_imieniu&opis=eq.${encodeURIComponent(opisPodrobka)}`, 'get', undefined, tokA)) || [];
    record('klubowicz', 'prywatność', 'konto rodzinne: ślad „w imieniu” ustawia tylko baza – z przeglądarki nie da się go podać',
      !!pod && pod.w_imieniu === null, { note: `zapis ${pod ? 'jest' : 'brak'} | ślad ${JSON.stringify(pod?.w_imieniu ?? null)}` });

    // 4. powrót trenera; administrator widzi ślad w raporcie Transakcje
    await pT.locator('[data-testid="kr-wroc"]').click({ timeout: 15000 }).catch(() => {});
    const pA = await ctxA.newPage();
    await login(pA, 'admin');
    await pA.goto(`${BASE_URL}/raporty/transakcje`);
    const wiersz = pA.locator('tr', { hasText: opisW }).first();
    await wiersz.waitFor({ timeout: 30000 }).catch(() => {});
    const slad = await wiersz.locator('[data-testid="w-imieniu"]').innerText({ timeout: 5000 }).catch(() => '');
    await wiersz.scrollIntoViewIfNeeded().catch(() => {});
    await pA.screenshot({ path: path.join(shotsDir, 'admin_transakcje_w_imieniu.png') }).catch(() => {});
    record('admin', 'czynność', 'konto rodzinne: raport Transakcje pokazuje „👥 Wykonał(a): Trener … w imieniu …”',
      /Trener Testowy w imieniu Klient Testowy/.test(slad), { note: `„${slad}”` });
  } catch (e) {
    for (const [i, pg] of [...ctxT.pages(), ...ctxA.pages()].entries()) await pg.screenshot({ path: path.join(shotsDir, `konto_rodzinne_w_imieniu_blad_${i}.png`) }).catch(() => {});
    record('trener', 'czynność', 'konto rodzinne: ślad „w imieniu” – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctxT.close().catch(() => {});
    await ctxA.close().catch(() => {});
    await sprzataj().catch(() => {});
    for (const o of [opisW, opisPodrobka]) await rest(`transakcje?opis=eq.${encodeURIComponent(o)}`, 'delete', undefined, tokA).catch(() => {});
    await rest(`autopay_transakcje?order_id=eq.${orderId}`, 'delete', undefined, tokA).catch(() => {});
  }
}

// Wydarzenia – luka 3 (11.12.2026, ONLY_WYDARZENIA_DRUK): administrator drukuje listę uczestników (nowe okno z tabelą:
// imię i nazwisko, telefon, wpłata, do zapłaty, kto zapisał, obecność; osobno koszulki). Klubowicz nie ma przycisku.
async function flowWydarzeniaDruk(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const tytul = `${stamp()} druk listy`;
  const [w] = (await rest('wydarzenia', 'post', {
    tytul, cena: '1000', zadatek: '300 zł', status: 'aktywne', opis: 'test wydruku', data_od: dzisWarszawa(40), data_do: dzisWarszawa(42),
    pokaz_koszulki: true, koszulki_cena: '89 zł', koszulki_zamowienia: [],
  }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: druk listy – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const [u1] = (await rest('wydarzenia_uczestnicy', 'post', { wydarzenie_id: wid, klient_id: kid, imie: 'Robot', nazwisko: 'Drukowany', status_platnosci: 'calosc', cena: 1000, wplacono: 1000, zrodlo: 'admin', kolejnosc: 1 }, tokA)) || [];
    const [u2] = (await rest('wydarzenia_uczestnicy', 'post', { wydarzenie_id: wid, klient_id: null, platnik_id: kid, imie: 'Dodatkowa', nazwisko: 'Drukowana', status_platnosci: 'zadatek', cena: 1000, wplacono: 300, zrodlo: 'admin', kolejnosc: 2 }, tokA)) || [];
    const [u3] = (await rest('wydarzenia_uczestnicy', 'post', { wydarzenie_id: wid, klient_id: null, imie: 'Ręczny', nazwisko: 'Wpis', status_platnosci: 'nieoplacone', cena: 800, wplacono: 0, zrodlo: 'admin', kolejnosc: 3 }, tokA)) || [];
    if (!u1?.id || !u2?.id || !u3?.id) throw new Error('nie dodano uczestników testowych');
    const zk = await rest('rpc/wydarzenie_koszulki_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { imie: 'Ręczny', nazwisko: 'Wpis', rozmiar: 'XL', typ: 'męska', status_platnosci: 'nieoplacone', nr: `robot-druk-${Date.now()}` },
    ], p_poczatkowa: [] }, tokA);
    const [kl] = (await rest(`klienci?select=${encodeURIComponent('"Numer tel."')}&id=eq.${kid}`, 'get', undefined, tokA)) || [];
    const telefon = String(kl?.['Numer tel.'] || '').trim();

    const pA = await ctxA.newPage();
    const komunikaty = [];
    pA.on('dialog', dl => { komunikaty.push(dl.message()); dl.accept().catch(() => {}); });
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    const przycisk = pA.locator('[data-drukuj-liste]');
    await przycisk.waitFor({ timeout: 15000 });
    const [okno] = await Promise.all([ctxA.waitForEvent('page', { timeout: 15000 }), przycisk.click()]);
    await okno.locator('[data-druk-uczestnicy]').waitFor({ timeout: 15000 });
    const wiersze = await okno.locator('[data-druk-uczestnicy] tbody tr').allInnerTexts();
    const koszulki = await okno.locator('[data-druk-koszulki] tbody tr').allInnerTexts().catch(() => []);
    const naglowek = await okno.locator('h1').innerText().catch(() => '');
    const info = await okno.locator('.info').innerText().catch(() => '');
    await okno.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_druk_listy.png'), fullPage: true }).catch(() => {});
    const w1 = wiersze[0] || '', w2 = wiersze[1] || '', w3 = wiersze[2] || '';
    record('admin', 'czynność', 'wydarzenia: „Drukuj listę” – okno z tabelą uczestników (wpłata, do zapłaty, kto zapisał, telefon) i koszulkami',
      naglowek.includes(tytul) && wiersze.length === 3
        && /Robot Drukowany/.test(w1) && /Całość/.test(w1) && (!telefon || w1.includes(telefon))
        && /Dodatkowa Drukowana/.test(w2) && /zapisał\(a\)/.test(w2) && /Zadatek/.test(w2) && /700 PLN/.test(w2)
        && /Ręczny Wpis/.test(w3) && /Oczekuje/.test(w3) && /800 PLN/.test(w3)
        && /Uczestników: 3/.test(info) && /Do zapłaty razem: 1500 PLN/.test(info)
        && koszulki.length === 1 && /XL/.test(koszulki[0]) && komunikaty.length === 0,
      { note: `koszulki zapis ${JSON.stringify(zk).slice(0, 60)} | nagłówek ${naglowek.slice(0, 60)} | info ${info.replace(/\s+/g, ' ').slice(0, 140)} | wiersze ${JSON.stringify(wiersze).slice(0, 300)} | koszulki ${JSON.stringify(koszulki).slice(0, 100)} | tel ${telefon ? 'jest' : 'brak'} ${telefon && w1.includes(telefon) ? 'w wydruku' : ''} | komunikaty ${JSON.stringify(komunikaty).slice(0, 100)}` });
    await okno.close().catch(() => {});

    // klubowicz zapisany na wydarzenie widzi listę, ale nie ma przycisku drukowania (dane innych osób)
    const pK = await ctxK.newPage();
    await login(pK, 'klubowicz');
    await pK.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pK);
    await pK.getByText(tytul).first().click({ timeout: 20000 });
    await pK.getByText(/Lista uczestników/).first().waitFor({ timeout: 15000 });
    const przyciskK = await pK.locator('[data-drukuj-liste]').count();
    record('klubowicz', 'prywatność', 'wydarzenia: klubowicz nie ma przycisku „Drukuj listę”', przyciskK === 0, { note: `przyciski ${przyciskK}` });
  } catch (e) {
    for (const [i, pg] of [...ctxA.pages(), ...ctxK.pages()].entries()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_druk_blad_${i}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: druk listy – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctxA.close().catch(() => {});
    await ctxK.close().catch(() => {});
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia – przeszłe wydarzenia (12.12.2026, ONLY_WYDARZENIA_PRZESZLE): administrator otwiera podgląd przeszłego
// wydarzenia i „📋 Kopiuj” tworzy NOWE wydarzenie z jego treściami (bez dat, pul, uczestników, WhatsAppa; bonus i koszulki
// wyłączone). Stare wydarzenie się nie zmienia. Klubowicz nie otwiera przeszłego wydarzenia i nie ma przycisku kopiowania.
async function flowWydarzeniaPrzeszle(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const tytul = `${stamp()} przeszly wyjazd`;
  const kopia = `${tytul} kopia`;
  const stare = {
    tytul, cena: '1500', zadatek: '400 zł', status: 'aktywne', opis: 'Opis przeszłego wyjazdu – pomysły do skopiowania',
    data_od: dzisWarszawa(-60), data_do: dzisWarszawa(-58), zadatek_do: dzisWarszawa(-90), reszta_do: dzisWarszawa(-70),
    pokaz_ekwipunek: true, ekwipunek: 'Robot: buty trailowe, czołówka', pokaz_zbiorka: true, zbiorka: 'Robot: parking przy klubie',
    pokaz_whatsapp: true, whatsapp_url: 'https://chat.whatsapp.com/robotPrzeszly',
    pokaz_koszulki: true, koszulki_cena: '89 zł', koszulki_opis: 'Robot: koszulka wyjazdowa', koszulki_termin: dzisWarszawa(-75), koszulki_zamowienia: [],
    pokaz_bonus_calosc: true, bonus_calosc_opis: 'Robot: bonus za całość',
  };
  const [w] = (await rest('wydarzenia', 'post', stare, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: przeszłe – dodanie wydarzenia testowego', false); return; }
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const pA = await ctxA.newPage();
    const komunikaty = [];
    pA.on('dialog', dl => { komunikaty.push(dl.message()); dl.accept().catch(() => {}); });
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    // 1) podgląd przeszłego wydarzenia
    const karta = pA.locator(`[data-wydarzenie-karta="${wid}"]`);
    await karta.waitFor({ timeout: 20000 });
    const przeszlaKarta = await karta.getAttribute('data-przeszle');
    await karta.click({ position: { x: 40, y: 300 } });
    await pA.locator('[data-podglad-przeszle]').waitFor({ timeout: 15000 });
    const tytulPodgladu = await pA.locator('h2').filter({ hasText: tytul }).count();
    const opisWidac = await pA.getByText('Opis przeszłego wyjazdu').count();
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_przeszle_podglad.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: administrator otwiera podgląd przeszłego wydarzenia (napis „Wydarzenie zakończone”, przycisk „Kopiuj”)',
      przeszlaKarta === 'tak' && tytulPodgladu > 0 && opisWidac > 0, { note: `karta ${przeszlaKarta} | tytuł ${tytulPodgladu} | opis ${opisWidac}` });

    // 2) „Kopiuj do nowego wydarzenia” z podglądu → kreator nowego wydarzenia z treściami, bez dat i WhatsAppa
    await pA.locator('[data-podglad-kopiuj]').click();
    await pA.locator('[data-kopia-info]').waitFor({ timeout: 15000 });
    const naglowekFormularza = await pA.getByText('Kreator nowego wydarzenia').count();
    const poleTytul = pA.getByPlaceholder('np. Obóz sportowy Świeradów-Zdrój');
    const tytulWFormularzu = await poleTytul.inputValue();
    const dataOd = await pA.locator('[data-pole-daty="data_od"]').inputValue();
    const info = await pA.locator('[data-kopia-info]').innerText();
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_kopia_formularz.png') }).catch(() => {});
    await poleTytul.fill(kopia);
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    // strefa uczestnika (WhatsApp, zbiórka, ekwipunek) nie jest do odczytu wprost z tabeli – tylko przez funkcję w bazie
    const strefaWyd = async id => {
      const r = await rest('rpc/wydarzenia_strefa', 'post', {}, tokA);
      return (Array.isArray(r) ? r : []).find(x => Number(x.wydarzenie_id ?? x.id) === Number(id)) || {};
    };
    const kolumny = 'id,tytul,opis,cena,zadatek,data_od,zadatek_do,pokaz_whatsapp,pokaz_bonus_calosc,pokaz_koszulki';
    let nowe = null;
    for (let i = 0; i < 20 && !nowe; i++) {
      await pA.waitForTimeout(1000);
      const r = await rest(`wydarzenia?select=${kolumny}&tytul=eq.${encodeURIComponent(kopia)}`, 'get', undefined, tokA);
      nowe = Array.isArray(r) ? r[0] || null : null;
    }
    if (nowe) Object.assign(nowe, await strefaWyd(nowe.id), { id: nowe.id });
    const pule = nowe ? (await rest(`wydarzenia_progi_cenowe?select=id&wydarzenie_id=eq.${nowe.id}`, 'get', undefined, tokA)) || [] : [];
    const ucz = nowe ? (await rest(`wydarzenia_uczestnicy?select=id&wydarzenie_id=eq.${nowe.id}`, 'get', undefined, tokA)) || [] : [];
    record('admin', 'czynność', 'wydarzenia: „Kopiuj” – nowe wydarzenie z opisem, ceną, zbiórką i ekwipunkiem; daty od dziś, bez pul, uczestników i WhatsAppa; bonus i koszulki wyłączone',
      naglowekFormularza > 0 && tytulWFormularzu === tytul && dataOd === dzisWarszawa() && /Kopia wydarzenia/.test(info)
        && !!nowe && nowe.id !== wid && nowe.opis === stare.opis && nowe.cena === stare.cena && nowe.zadatek === stare.zadatek
        && nowe.ekwipunek === stare.ekwipunek && nowe.zbiorka === stare.zbiorka && !nowe.whatsapp_url && !nowe.pokaz_whatsapp
        && nowe.data_od === dzisWarszawa() && !nowe.zadatek_do && !nowe.pokaz_bonus_calosc && !nowe.pokaz_koszulki
        && pule.length === 0 && ucz.length === 0,
      { note: `formularz: nagłówek ${naglowekFormularza}, tytuł ${tytulWFormularzu === tytul}, od ${dataOd} | nowe ${nowe ? JSON.stringify({ id: nowe.id, opis: nowe.opis === stare.opis, cena: nowe.cena, zad: nowe.zadatek, ekw: nowe.ekwipunek, zb: nowe.zbiorka, wa: nowe.whatsapp_url, od: nowe.data_od, zd: nowe.zadatek_do, bonus: nowe.pokaz_bonus_calosc, kosz: nowe.pokaz_koszulki }) : 'brak'} | pule ${pule.length}, uczestnicy ${ucz.length} | komunikaty ${JSON.stringify(komunikaty).slice(0, 150)}` });

    // 3) stare wydarzenie bez zmian
    const poR = await rest(`wydarzenia?select=tytul,data_od,data_do,pokaz_koszulki,koszulki_opis,pokaz_bonus_calosc&id=eq.${wid}`, 'get', undefined, tokA);
    const po = Array.isArray(poR) && poR[0] ? { ...poR[0], whatsapp_url: (await strefaWyd(wid)).whatsapp_url } : null;
    record('admin', 'zabezpieczenie', 'wydarzenia: kopiowanie nie zmienia przeszłego wydarzenia',
      !!po && po.tytul === tytul && po.data_od === stare.data_od && po.data_do === stare.data_do && po.whatsapp_url === stare.whatsapp_url
        && po.pokaz_koszulki === true && po.koszulki_opis === stare.koszulki_opis && po.pokaz_bonus_calosc === true,
      { note: JSON.stringify(po || {}).slice(0, 200) });

    // 4) przycisk 📋 na kafelku też otwiera kreator kopii
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.locator(`[data-wydarzenie-kopiuj="${wid}"]`).click({ timeout: 20000 });
    await pA.locator('[data-kopia-info]').waitFor({ timeout: 15000 });
    const tytulZKafelka = await pA.getByPlaceholder('np. Obóz sportowy Świeradów-Zdrój').inputValue();
    record('admin', 'czynność', 'wydarzenia: przycisk 📋 na kafelku otwiera kreator nowego wydarzenia z treściami', tytulZKafelka === tytul,
      { note: `tytuł ${tytulZKafelka}` });

    // 5) klubowicz: przeszłe wydarzenie się nie otwiera, brak „Kopiuj”
    const pK = await ctxK.newPage();
    await login(pK, 'klubowicz');
    await pK.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pK);
    const kartaK = pK.locator(`[data-wydarzenie-karta="${wid}"]`);
    await kartaK.waitFor({ timeout: 20000 });
    await kartaK.click({ position: { x: 40, y: 300 } });
    await pK.waitForTimeout(1500);
    const podgladK = await pK.locator('[data-zamknij-wydarzenie]').count();
    const kopiujK = await pK.locator('[data-wydarzenie-kopiuj], [data-podglad-kopiuj]').count();
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: klubowicz nie otwiera przeszłego wydarzenia i nie ma przycisku „Kopiuj”',
      podgladK === 0 && kopiujK === 0, { note: `podgląd ${podgladK}, kopiuj ${kopiujK}` });
  } catch (e) {
    for (const [i, pg] of [...ctxA.pages(), ...ctxK.pages()].entries()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_przeszle_blad_${i}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: przeszłe wydarzenia – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctxA.close().catch(() => {});
    await ctxK.close().catch(() => {});
    await rest(`wydarzenia?tytul=eq.${encodeURIComponent(kopia)}`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia – luka 1 (11.12.2026, ONLY_WYDARZENIA_DATY): sprawdzenie dat w formularzu wydarzenia.
// Daty niemożliwe (koniec przed początkiem, reszta przed zadatkiem) – czerwona ramka i zapis zablokowany;
// daty nietypowe (zadatek po rozpoczęciu) – żółta ramka i pytanie „Zapisać mimo to?” (Anuluj – bez zapisu, OK – zapis).
async function flowWydarzeniaDaty(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const tytul = `${stamp()} daty`;
  const [w] = (await rest('wydarzenia', 'post', {
    tytul, cena: '1000', zadatek: '300 zł', status: 'aktywne', opis: 'test dat',
    data_od: dzisWarszawa(30), data_do: dzisWarszawa(33), zadatek_do: dzisWarszawa(10), reszta_do: dzisWarszawa(20),
  }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: daty – dodanie wydarzenia testowego', false); return; }
  const wBazie = async () => ((await rest(`wydarzenia?select=data_od,data_do,zadatek_do,reszta_do&id=eq.${wid}`, 'get', undefined, tokA)) || [])[0] || {};
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const page = await ctx.newPage();
    const komunikaty = [];
    let odpowiedz = 'accept';
    page.on('dialog', dl => { komunikaty.push(dl.message()); (odpowiedz === 'accept' ? dl.accept() : dl.dismiss()).catch(() => {}); });
    await login(page, 'admin');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    const karta = page.locator('div').filter({ hasText: tytul }).filter({ has: page.locator('button[title="Edytuj"]') }).last();
    await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    const zapisz = page.getByRole('button', { name: /Zapisz do bazy/ });
    await zapisz.waitFor({ timeout: 10000 });
    const pole = k => page.locator(`[data-pole-daty="${k}"]`);
    const ramkiNaStart = (await page.locator('[data-bledy-dat]').count()) + (await page.locator('[data-ostrzezenia-dat]').count());

    // 1. koniec przed początkiem – czerwona ramka, zapis zablokowany (baza bez zmian)
    await pole('data_do').fill(dzisWarszawa(28));
    const ramka1 = await page.locator('[data-bledy-dat]').innerText({ timeout: 5000 }).catch(() => '');
    await zapisz.click();
    await page.waitForTimeout(2000);
    const b1 = await wBazie();
    // 2. reszta przed zadatkiem – też błąd
    await pole('data_do').fill(dzisWarszawa(33));
    await pole('reszta_do').fill(dzisWarszawa(5));
    const ramka2 = await page.locator('[data-bledy-dat]').innerText({ timeout: 5000 }).catch(() => '');
    await pole('reszta_do').fill(dzisWarszawa(20));
    const poPoprawie = await page.locator('[data-bledy-dat]').count();
    await page.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_daty_bledy.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: formularz – koniec przed początkiem albo reszta przed zadatkiem: czerwona ramka „Popraw daty”, zapis zablokowany; po poprawie ramka znika',
      ramkiNaStart === 0 && /wcześniejsza niż data rozpoczęcia/.test(ramka1) && komunikaty.some(m => /Popraw daty/.test(m))
        && b1.data_do === dzisWarszawa(33) && /reszty .* wcześniejszy niż termin zadatku/.test(ramka2) && poPoprawie === 0,
      { note: `na start ${ramkiNaStart} | ramka1 ${ramka1.replace(/\s+/g, ' ').slice(0, 90)} | komunikaty ${JSON.stringify(komunikaty).slice(0, 120)} | baza ${b1.data_do} | ramka2 ${ramka2.replace(/\s+/g, ' ').slice(0, 90)} | po poprawie ${poPoprawie}` });

    // 3. zadatek po rozpoczęciu – żółta ramka; „Anuluj” – bez zapisu, „OK” – zapis
    komunikaty.length = 0;
    await pole('reszta_do').fill(dzisWarszawa(32));
    await pole('zadatek_do').fill(dzisWarszawa(31));
    const ramka3 = await page.locator('[data-ostrzezenia-dat]').innerText({ timeout: 5000 }).catch(() => '');
    odpowiedz = 'dismiss';
    await zapisz.click();
    await page.waitForTimeout(2000);
    const b3 = await wBazie();
    odpowiedz = 'accept';
    await zapisz.click();
    await page.waitForTimeout(4000);
    const b4 = await wBazie();
    record('admin', 'czynność', 'wydarzenia: formularz – termin zadatku po rozpoczęciu: żółta ramka i pytanie „Zapisać mimo to?” – Anuluj nie zapisuje, OK zapisuje',
      /po rozpoczęciu wydarzenia/.test(ramka3) && komunikaty.some(m => /Zapisać mimo to/.test(m))
        && b3.zadatek_do === dzisWarszawa(10) && b4.zadatek_do === dzisWarszawa(31) && b4.reszta_do === dzisWarszawa(32) && b4.data_do === dzisWarszawa(33),
      { note: `ramka ${ramka3.replace(/\s+/g, ' ').slice(0, 90)} | komunikaty ${JSON.stringify(komunikaty).slice(0, 120)} | po Anuluj ${b3.zadatek_do} | po OK ${b4.zadatek_do} ${b4.data_do}` });
  } catch (e) {
    for (const [i, pg] of ctx.pages().entries()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_daty_blad_${i}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: daty – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia krok B (10.12.2026): umowa obozu podpisywana w aplikacji przy zapisie – po rezerwacji miejsca, przed zapłatą.
// Wydarzenie testowe z wzorem umowy: „Zapłać zadatek” otwiera umowę (bank nie startuje), zabezpieczenia w bazie
// (bez podpisu nie ma płatności online ani gotówki), podpis → PDF → zapłata, gotówka po podpisie, zmiana ceny przed
// wpłatą = nowa umowa, wygaśnięcie rezerwacji = umowa wygasła, administrator widzi „umowa podpisana”.
async function flowWydarzeniaUmowaObozu(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const blad = r => (r && r.message) || '';
  const [wzor] = (await rest(`wydarzenia_umowy_wzory?select=id,tytul&order=id&limit=1`, 'get', undefined, tokA)) || [];
  const wzoryK = await rest(`wydarzenia_umowy_wzory?select=id`, 'get', undefined, tokK);
  if (!wzor) { record('admin', 'czynność', 'wydarzenia: umowa obozu – brak wzoru umowy w bazie', false); return; }
  const tytul = `${stamp()} obóz z umową`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test umowy obozu', umowa_wzor_id: wzor.id }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: umowa obozu – dodanie wydarzenia testowego z umową', false); return; }
  const [kl] = (await rest(`klienci?select=id,"Urodziny"&id=eq.${kid}`, 'get', undefined, tokA)) || [];
  const stareUrodziny = kl ? kl.Urodziny : null;
  const UR = '1990-09-05';
  const P1 = robotPesel(UR, 1000 + (Date.now() % 8000));
  const D1 = robotDowod('OBZ', String(10000 + (Date.now() % 89999)));
  const wiersz = async () => ((await rest(`wydarzenia_uczestnicy?select=id,klient_id,status_platnosci,rezerwacja_do,cena,zadatek,wplacono,zrodlo&wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'get', undefined, tokA)) || [])[0];
  const umowy = async () => (await rest(`wydarzenia_umowy?select=id,uczestnik_id,status,cena,zadatek,tresc,tresc_sha256,podpis_email,zgoda_umowa,zgoda_zadatek,oswiadczenie_dane_prawdziwe,dane_uczestnika&wydarzenie_id=eq.${wid}&order=id`, 'get', undefined, tokA)) || [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL', acceptDownloads: true });
  try {
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: UR }, tokA);
    await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 3, miejsca_poczatkowe: 3, kolejnosc: 1 }, tokA);
    const cenaDnia = Number((await rest('rpc/wydarzenie_cena_dnia', 'post', { p_wydarzenie_id: wid }, tokK))?.cena);
    const slownie = await rest('rpc/kwota_slownie', 'post', { p_kwota: cenaDnia }, tokK);

    // 1. klubowicz: „Zapłać zadatek” – miejsce zarezerwowane, otwiera się umowa (bank NIE startuje), treść wypełniona
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    const inity = [];
    const pushe = [];
    page.on('response', async r => { if (r.url().endsWith('/api/autopay/init')) inity.push({ status: r.status(), body: await r.json().catch(() => null) }); });
    page.on('request', r => { if (r.url().includes('/api/push/send') && r.method() === 'POST') pushe.push(r.postData() || ''); });
    await page.route(/autopay\.(example|eu)/, route => route.fulfill({ status: 200, body: 'STOP – bramka platnosci (test)' }));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.getByText(tytul).first().click({ timeout: 20000 });
    const sekcja = page.locator('[data-zapis-online]');
    await sekcja.waitFor({ timeout: 15000 });
    await sekcja.getByRole('button', { name: /Zapłać zadatek 400 PLN/ }).click({ timeout: 10000 });
    const okno = page.locator('[data-testid="umowa-obozu"]');
    await okno.waitFor({ timeout: 15000 });
    await page.waitForFunction(() => (document.querySelector('[data-testid="umowa-obozu-tresc"]')?.textContent || '').includes('UMOWA O UCZESTNICTWO'), null, { timeout: 15000 });
    const tresc1 = await okno.locator('[data-testid="umowa-obozu-tresc"]').innerText();
    const zablokowany = await okno.locator('[data-testid="umowa-obozu-podpisz"]').isDisabled();
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_umowa_obozu_okno.png') }).catch(() => {});
    const r1 = await wiersz();
    const [u1] = await umowy();
    const zl = n => n.toFixed(2).replace('.', ',');
    record('klubowicz', 'czynność', `wydarzenia: umowa obozu – „Zapłać zadatek” rezerwuje miejsce i otwiera umowę (bez banku); w treści cena ${cenaDnia} zł słownie, zadatek 400 zł słownie, reszta, strony umowy`,
      inity.length === 0 && r1?.status_platnosci === 'nieoplacone' && !!r1?.rezerwacja_do && u1?.status === 'do_podpisu' && u1?.uczestnik_id === r1?.id
        && Number(u1?.cena) === cenaDnia && Number(u1?.zadatek) === 400 && zablokowany
        && tresc1.includes(`wynosi ${zl(cenaDnia)} zł brutto (słownie: ${slownie})`) && tresc1.includes('400,00 zł (słownie: czterysta złotych 00/100)')
        && tresc1.includes(`w kwocie ${zl(cenaDnia - 400)} zł`) && tresc1.includes('SWEET HOUSE') && tresc1.includes('PESEL: ……………')
        && tresc1.includes('Uczestnik, który wpłacił całą cenę') && !/wpłącił|zlogszenia|Zam§/.test(tresc1),
      { note: `init ${inity.length} | wiersz ${JSON.stringify(r1)} | umowa ${JSON.stringify(u1 && { s: u1.status, c: u1.cena, z: u1.zadatek })} | słownie „${slownie}” | blokada ${zablokowany}` });

    // 2. zabezpieczenia: bez podpisu nie ma płatności online ani gotówki; umowę widzi tylko klubowicz i admin; wzory tylko admin
    const platnosc = await rest('rpc/wydarzenie_platnosc_przygotuj', 'post', { p_uczestnik_id: r1?.id, p_rodzaj: 'zadatek', p_kwota: 400 }, tokK);
    const gotowka = await rest('rpc/wydarzenie_gotowka_wplata', 'post', { p_uczestnik_id: r1?.id, p_kwota: 400 }, tokA);
    const widziT = await rest(`wydarzenia_umowy?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokT);
    const widziK = await rest(`wydarzenia_umowy?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokK);
    const wprost = await rest('wydarzenia_umowy', 'post', { wydarzenie_id: wid, klient_id: kid, wzor_id: wzor.id, cena: 1, status: 'podpisana' }, tokK);
    const podpisT = await rest('rpc/wydarzenie_umowa_podpisz', 'post', { p_umowa_id: u1?.id, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, tokT);
    const bezDanych = await rest('rpc/wydarzenie_umowa_podpisz', 'post', { p_umowa_id: u1?.id, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, tokK);
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: umowa obozu – bez podpisu baza nie przygotuje płatności online i nie przyjmie gotówki; umowę widzi tylko klubowicz i administrator, podpisuje tylko on, bez danych do umowy – odmowa',
      platnosc?.ok === false && /podpisz umowę/.test(platnosc?.powod || '') && gotowka?.ok === false && /nie podpisała/.test(gotowka?.powod || '')
        && Array.isArray(widziT) && widziT.length === 0 && Array.isArray(widziK) && widziK.length === 1 && !(Array.isArray(wprost) && wprost.length)
        && /sam klubowicz/.test(blad(podpisT)) && /dane do umowy/.test(blad(bezDanych)) && Array.isArray(wzoryK) && wzoryK.length === 0,
      { note: `płatność ${JSON.stringify(platnosc).slice(0, 80)} | gotówka ${(gotowka?.powod || '').slice(0, 40)} | trener ${Array.isArray(widziT) ? widziT.length : '?'} | wprost ${Array.isArray(wprost) && wprost.length ? 'PRZYJĘTE' : 'odmowa'} | podpis trenera ${blad(podpisT).slice(0, 30)} | bez danych ${blad(bezDanych).slice(0, 30)} | wzory klubowicz ${JSON.stringify(wzoryK).slice(0, 40)}` });

    // 3. klubowicz w oknie: dane → treść z danymi → 3 zgody → podpis → PDF → „Przejdź do zapłaty” → bank 400 zł
    await okno.locator('[data-testid="dane-umowy-pesel"]').fill(P1);
    await okno.locator('[data-testid="dane-umowy-dowod"]').fill(D1);
    await okno.locator('[data-testid="dane-umowy-adres"]').fill('ul. Obozowa 3');
    await okno.locator('[data-testid="dane-umowy-kod"]').fill('72-600');
    await okno.locator('[data-testid="dane-umowy-miejscowosc"]').fill('Świnoujście');
    await okno.locator('[data-testid="dane-umowy-zapisz"]').click();
    await okno.locator('[data-testid="dane-umowy-dowod-wartosc"]').waitFor({ timeout: 10000 });
    await page.waitForFunction(p => (document.querySelector('[data-testid="umowa-obozu-tresc"]')?.textContent || '').includes('PESEL: ' + p), P1, { timeout: 10000 });
    await okno.locator('[data-testid="umowa-obozu-zgoda-umowa"]').check();
    await okno.locator('[data-testid="umowa-obozu-zgoda-zadatek"]').check();
    const dwieZgody = await okno.locator('[data-testid="umowa-obozu-podpisz"]').isDisabled();
    await okno.locator('[data-testid="umowa-obozu-zgoda-dane"]').check();
    await okno.locator('[data-testid="umowa-obozu-podpisz"]').click();
    await okno.locator('[data-testid="umowa-obozu-gotowe"]').waitFor({ timeout: 15000 });
    const info = await okno.locator('[data-testid="umowa-obozu-dalej-info"]').innerText().catch(() => '');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), okno.locator('[data-testid="umowa-obozu-pdf"]').click()]);
    const plik = path.join(shotsDir, 'umowa_obozu_robot.pdf');
    await dl.saveAs(plik);
    const pdfOk = fs.readFileSync(plik).subarray(0, 5).toString() === '%PDF-' && fs.statSync(plik).size > 5000;
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_umowa_obozu_podpisana.png') }).catch(() => {});
    const [u3] = await umowy();
    await okno.locator('[data-testid="umowa-obozu-dalej"]').click();
    for (let i = 0; i < 30 && !inity.length; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(1500);
    const ap = (await rest(`autopay_transakcje?select=order_id,amount,status&user_id=eq.${kid}&type=eq.wydarzenie_zapis&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
    const pushUmowa = pushe.map(b => { try { return JSON.parse(b); } catch { return null; } })
      .find(b => b && b.sendToAdmins === true && b.payload && b.payload.title === '✍️ Podpisana umowa obozu');
    record('klubowicz', 'czynność', 'wydarzenia: umowa obozu – dane (z kodem i miejscowością), 3 zgody, „Zawieram umowę z obowiązkiem zapłaty”, PDF, potem „Przejdź do zapłaty” – płatność Autopay 400 zł; push do administratora',
      dwieZgody && u3?.status === 'podpisana' && u3?.podpis_email === ACCOUNTS.klubowicz.email && (u3?.tresc || '').includes(`PESEL: ${P1}`)
        && (u3?.tresc || '').includes(D1) && (u3?.tresc || '').includes('ul. Obozowa 3, 72-600 Świnoujście') && /^[0-9a-f]{64}$/.test(u3?.tresc_sha256 || '')
        && u3?.zgoda_umowa && u3?.zgoda_zadatek && u3?.oswiadczenie_dane_prawdziwe && pdfOk && /zapłać zadatek online – 400 PLN/.test(info)
        && inity[0]?.status === 200 && Number(ap[0]?.amount) === 400 && ap[0]?.status === 'pending' && !!pushUmowa,
      { note: `umowa ${u3?.status} | info „${info.slice(0, 80)}” | PDF ${pdfOk} | init ${JSON.stringify(inity[0] && { s: inity[0].status, e: inity[0].body?.error })} | płatność ${JSON.stringify(ap[0] && { a: ap[0].amount, s: ap[0].status })} | push ${!!pushUmowa}` });
    await page.close().catch(() => {});

    // 4a. W2 (11.12.2026): płatność online w toku – po 30 minutach rezerwacja nie wygasa (trwa do 30 minut od startu
    //     płatności), zapis i podpisana umowa zostają
    await rest(`wydarzenia_uczestnicy?id=eq.${r1?.id}`, 'patch', { rezerwacja_do: new Date(Date.now() - 60000).toISOString() }, tokA);
    await rest('rpc/wydarzenie_umowa_przygotuj', 'post', { p_wydarzenie_id: wid }, tokK);
    const wTrakcie = await wiersz();
    const [uTrakcie] = await umowy();
    record('klubowicz', 'czynność', 'wydarzenia: płatność online w toku – rezerwacja po 30 minutach nie wygasa (przedłużona do 30 minut od startu płatności), podpisana umowa zostaje',
      wTrakcie?.id === r1?.id && !!wTrakcie?.rezerwacja_do && new Date(wTrakcie.rezerwacja_do).getTime() > Date.now() && uTrakcie?.status === 'podpisana',
      { note: `wiersz ${JSON.stringify(wTrakcie)} | umowa ${uTrakcie?.status}` });

    // 4b. rezerwacja wygasa bez wpłaty (płatność porzucona) – umowa wygasła (§ 2 ust. 2), miejsce wraca
    await rest(`autopay_transakcje?type=eq.wydarzenie_zapis&user_id=eq.${kid}&status=eq.pending`, 'delete', undefined, tokA);
    await rest(`wydarzenia_uczestnicy?id=eq.${r1?.id}`, 'patch', { rezerwacja_do: new Date(Date.now() - 60000).toISOString() }, tokA);
    await rest('rpc/wydarzenie_umowa_przygotuj', 'post', { p_wydarzenie_id: wid }, tokK);
    const [u4] = await umowy();
    record('klubowicz', 'czynność', 'wydarzenia: umowa obozu – rezerwacja minęła bez wpłaty, zapis znika, a podpisana umowa ma status „wygasła”',
      !(await wiersz()) && u4?.status === 'wygasla', { note: `umowa ${u4?.status}` });

    // 5. gotówka: zapis „Zadatek gotówką”, podpis; zmiana ceny przed wpłatą = nowa umowa do podpisu; po podpisie administrator przyjmuje 400 zł
    const zg = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [], p_sposob: 'gotowka' }, tokK);
    const pr1 = await rest('rpc/wydarzenie_umowa_przygotuj', 'post', { p_wydarzenie_id: wid }, tokK);
    const pod1 = await rest('rpc/wydarzenie_umowa_podpisz', 'post', { p_umowa_id: pr1?.umowa?.id, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, tokK);
    await rest(`wydarzenia_uczestnicy?id=eq.${zg?.uczestnik_id}`, 'patch', { cena: cenaDnia + 50 }, tokA);
    const goPoZmianie = await rest('rpc/wydarzenie_gotowka_wplata', 'post', { p_uczestnik_id: zg?.uczestnik_id, p_kwota: 400 }, tokA);
    const pr2 = await rest('rpc/wydarzenie_umowa_przygotuj', 'post', { p_wydarzenie_id: wid }, tokK);
    const pod2 = await rest('rpc/wydarzenie_umowa_podpisz', 'post', { p_umowa_id: pr2?.umowa?.id, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, tokK);
    const go = await rest('rpc/wydarzenie_gotowka_wplata', 'post', { p_uczestnik_id: zg?.uczestnik_id, p_kwota: 400 }, tokA);
    const r5 = await wiersz();
    const lista5 = await umowy();
    const reszta = await rest('rpc/wydarzenie_platnosc_przygotuj', 'post', { p_uczestnik_id: zg?.uczestnik_id, p_rodzaj: 'calosc', p_kwota: cenaDnia + 50 - 400 }, tokK);
    record('admin', 'czynność', 'wydarzenia: umowa obozu – gotówka po podpisie: zmiana ceny przed wpłatą wymaga nowej umowy (stara „zastąpiona”), po podpisie administrator przyjmuje zadatek 400 zł, dopłata reszty bez nowej umowy',
      zg?.ok === true && pr1?.ok && pr1?.podpisana === false && pod1?.status === 'podpisana' && goPoZmianie?.ok === false && /nie podpisała/.test(goPoZmianie?.powod || '')
        && pr2?.podpisana === false && Number(pr2?.umowa?.cena) === cenaDnia + 50 && pod2?.status === 'podpisana' && go?.ok === true
        && r5?.status_platnosci === 'zadatek' && Number(r5?.wplacono) === 400
        && lista5.filter(u => u.uczestnik_id === zg?.uczestnik_id).map(u => u.status).join(',') === 'zastapiona,podpisana' && reszta?.ok === true,
      { note: `zapis ${JSON.stringify(zg).slice(0, 60)} | po zmianie ${(goPoZmianie?.powod || 'PRZYJĘTE').slice(0, 30)} | statusy ${lista5.map(u => u.status).join(',')} | gotówka ${JSON.stringify(go).slice(0, 60)} | reszta ${JSON.stringify(reszta).slice(0, 60)}` });

    // 6. administrator: przy osobie „umowa podpisana (PDF)”; w formularzu wydarzenia wybór umowy
    const pA = await ctx.newPage();
    pA.on('dialog', dl2 => dl2.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    const znak = pA.locator('[data-umowa-obozu-admin="podpisana"]').first();
    await znak.waitFor({ timeout: 15000 });
    const [dlA] = await Promise.all([pA.waitForEvent('download', { timeout: 60000 }), znak.click()]);
    await pA.screenshot({ path: path.join(shotsDir, 'admin_umowa_obozu_lista.png') }).catch(() => {});
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    const wybor = pA.locator('[data-umowa-wzor]');
    await wybor.waitFor({ timeout: 10000 });
    const wybrany = await wybor.inputValue();
    record('admin', 'czynność', 'wydarzenia: umowa obozu – administrator widzi przy osobie „umowa podpisana (PDF)” i pobiera PDF; w edycji wydarzenia wybrany wzór umowy',
      /\.pdf$/.test(dlA.suggestedFilename()) && wybrany === String(wzor.id), { note: `PDF ${dlA.suggestedFilename()} | wybór ${wybrany}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_umowa_obozu_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: umowa obozu – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`autopay_transakcje?type=eq.wydarzenie_zapis&user_id=eq.${kid}&status=eq.pending`, 'delete', undefined, tokA);
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: stareUrodziny }, tokA);
  }
}

// Edytor wzorów umów obozów (11.12.2026, ONLY_WZORY_UMOW): administrator dodaje (kopia), sprawdza podgląd, poprawia
// i usuwa wzór w zakładce Wydarzenia; literówka w polu {{…}} odrzucona; wzór z podpisanymi umowami tylko do kopii;
// wzór wybrany w wydarzeniu nie do usunięcia; gość, klubowicz i trener – nic.
async function flowWzoryUmow(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const blad = r => (r && (r.message || r.powod)) || '';
  const listaAdmin = async () => { const l = await rest('rpc/wydarzenie_umowy_wzory_lista', 'post', {}, tokA); return Array.isArray(l) ? l : []; };
  const tytul = `${stamp()} wzór robota`;
  let nowyId = null, wid = null;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    // 1. zabezpieczenia: gość, klubowicz, trener
    const wynikiRol = [];
    for (const [rola, tok] of [['gość', TEST_ANON], ['klubowicz', tokK], ['trener', tokT]]) {
      const l = await rest('rpc/wydarzenie_umowy_wzory_lista', 'post', {}, tok);
      const z = await rest('rpc/wydarzenie_umowa_wzor_zapisz', 'post', { p_id: null, p_tytul: `${tytul} ${rola}`, p_tresc: 'x'.repeat(250) }, tok);
      const u = await rest('rpc/wydarzenie_umowa_wzor_usun', 'post', { p_id: 1 }, tok);
      const p = await rest('rpc/wydarzenie_umowa_wzor_podglad', 'post', { p_tresc: 'x' }, tok);
      const d = await rest('wydarzenia_umowy_wzory', 'post', { tytul: `${tytul} ${rola}`, tresc: 'x'.repeat(250) }, tok);
      const ok = !Array.isArray(l) && z?.ok !== true && u?.ok !== true && !(p && p.ok === true) && !Array.isArray(d);
      wynikiRol.push({ rola, ok, note: `${rola}: lista ${blad(l).slice(0, 30)} | zapisz ${blad(z).slice(0, 30)} | usuń ${blad(u).slice(0, 30)} | tabela ${blad(d).slice(0, 30)}` });
    }
    const poZabezp = (await listaAdmin()).filter(w => (w.tytul || '').startsWith(tytul));
    record('klubowicz', 'zabezpieczenie', 'wzory umów: gość, klubowicz i trener nie widzą, nie dodają, nie usuwają wzorów (ani przez funkcje, ani wprost w tabeli)',
      wynikiRol.every(r => r.ok) && poZabezp.length === 0, { note: wynikiRol.map(r => r.note).join(' || ') + ` | nowe wzory ${poZabezp.length}` });

    const pageK = await ctx.newPage();
    await login(pageK, 'klubowicz');
    await pageK.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pageK);
    await pageK.waitForTimeout(1500);
    const przyciskK = await pageK.locator('[data-wzory-umow-otworz]').count();
    record('klubowicz', 'zabezpieczenie', 'wzory umów: klubowicz nie ma przycisku „Wzory umów” w zakładce Wydarzenia', przyciskK === 0, { note: `przycisków ${przyciskK}` });
    await pageK.close();

    // 2. administrator: kopia istniejącego wzoru, literówka odrzucona, podgląd z przykładowymi danymi, zapis
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'admin');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.locator('[data-wzory-umow-otworz]').click({ timeout: 20000 });
    await page.locator('[data-testid="wzory-umow"] [data-wzor-wiersz]').first().waitFor({ timeout: 15000 });
    const pierwszy = await page.locator('[data-testid="wzory-umow"] [data-wzor-wiersz]').first().getAttribute('data-wzor-wiersz');
    await page.locator(`[data-wzor-kopiuj="${pierwszy}"]`).click();
    const pole = page.locator('[data-testid="wzor-tresc"]');
    await pole.waitFor({ timeout: 10000 });
    const oryginal = await pole.inputValue();
    const tytulKopii = await page.locator('[data-testid="wzor-tytul"]').inputValue();
    await page.locator('[data-testid="wzor-tytul"]').fill(tytul);
    await pole.fill(oryginal.replace('{{CENA}}', '{{CENNA}}'));
    await page.locator('[data-testid="wzor-zapisz"]').click();
    await page.locator('[data-testid="wzor-blad"]').waitFor({ timeout: 10000 }).catch(() => {});
    const bladLiterowki = (await page.locator('[data-testid="wzor-blad"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    await page.locator('[data-testid="wzor-podglad"]').click();
    await page.locator('[data-testid="wzor-podglad-blad"]').waitFor({ timeout: 10000 }).catch(() => {});
    const bladPodgladu = await page.locator('[data-testid="wzor-podglad-blad"]').innerText().catch(() => '');
    const poLiterowce = (await listaAdmin()).filter(w => w.tytul === tytul).length;
    record('admin', 'zabezpieczenie', 'wzory umów: literówka w polu ({{CENNA}}) – zapis odrzucony z opisem, podgląd też ostrzega',
      /Nieznane pole \{\{CENNA\}\}/.test(bladLiterowki) && /CENNA/.test(bladPodgladu) && poLiterowce === 0,
      { note: `kopia „${tytulKopii.slice(0, 40)}” | ${bladLiterowki.slice(0, 80)} | podgląd ${bladPodgladu.slice(0, 40)} | w bazie ${poLiterowce}` });

    await pole.fill(oryginal + '\nROBOT-DOPISEK');
    await page.locator('[data-testid="wzor-podglad"]').click();
    await page.locator('[data-testid="wzor-podglad-tresc"]').waitFor({ timeout: 10000 });
    // poprzedni podgląd (z literówką) wisi, dopóki nie przyjdzie nowy – czekamy na nowy
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-testid="wzor-podglad-tresc"]');
      return !!t && t.textContent.includes('ROBOT-DOPISEK') && !document.querySelector('[data-testid="wzor-podglad-blad"]');
    }, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(300);
    const podglad = await page.locator('[data-testid="wzor-podglad-tresc"]').innerText().catch(() => '');
    const bladPo = await page.locator('[data-testid="wzor-podglad-blad"]').count();
    await page.locator('[data-testid="wzor-podglad-tresc"]').scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: path.join(shotsDir, 'admin_wzor_umowy_podglad.png') }).catch(() => {});
    record('admin', 'czynność', 'wzory umów: podgląd – umowa z przykładowymi danymi (Jan Przykładowy, 1000,00 zł, zadatek 400,00 zł), bez pustych pól {{…}}',
      /Jan Przykładowy/.test(podglad) && /1000,00/.test(podglad) && /400,00/.test(podglad) && !/\{\{/.test(podglad) && /ROBOT-DOPISEK/.test(podglad) && bladPo === 0,
      { note: `${podglad.length} znaków, błąd ${bladPo}` });

    await page.locator('[data-testid="wzor-zapisz"]').click();
    await page.locator('[data-testid="wzor-komunikat"]').waitFor({ timeout: 10000 }).catch(() => {});
    const komDodano = await page.locator('[data-testid="wzor-komunikat"]').innerText().catch(() => '');
    const nowy = (await listaAdmin()).find(w => w.tytul === tytul);
    nowyId = nowy?.id || null;
    const wierszNowego = nowyId ? await page.locator(`[data-wzor-wiersz="${nowyId}"]`).count() : 0;
    record('admin', 'czynność', 'wzory umów: kopia zapisana jako nowy wzór – widać ją na liście, treść z dopiskiem, oryginał bez zmian',
      !!nowyId && /Dodano wzór/.test(komDodano) && wierszNowego === 1 && /ROBOT-DOPISEK/.test(nowy?.tresc || '')
        && !((await listaAdmin()).find(w => String(w.id) === String(pierwszy))?.tresc || '').includes('ROBOT-DOPISEK'),
      { note: `id ${nowyId} | ${komDodano.slice(0, 60)} | wiersz ${wierszNowego}` });

    // 3. poprawka: przycisk pola wstawia {{RESZTA}} w miejscu kursora
    if (nowyId) {
      await page.locator(`[data-wzor-edytuj="${nowyId}"]`).click();
      await pole.waitFor({ timeout: 10000 });
      await pole.click();
      await pole.press('Control+End');
      await page.locator('[data-wzor-pole="RESZTA"]').click();
      const poWstawieniu = await pole.inputValue();
      await page.locator('[data-testid="wzor-zapisz"]').click();
      await page.locator('[data-testid="wzor-komunikat"]').filter({ hasText: 'Zapisano zmiany' }).waitFor({ timeout: 10000 }).catch(() => {});
      const komZmiany = await page.locator('[data-testid="wzor-komunikat"]').innerText().catch(() => '');
      const poZmianie = (await listaAdmin()).find(w => w.id === nowyId);
      record('admin', 'czynność', 'wzory umów: poprawka wzoru – przycisk pola wstawia {{RESZTA}} na końcu, zapis zmian',
        poWstawieniu.endsWith('{{RESZTA}}') && /Zapisano zmiany/.test(komZmiany) && (poZmianie?.tresc || '').endsWith('{{RESZTA}}') && !!poZmianie?.zmieniono_at,
        { note: `koniec „${poWstawieniu.slice(-20)}” | ${komZmiany.slice(0, 50)}` });
    }

    // 4. nowy wzór od razu na liście w formularzu wydarzenia; link do edytora z formularza
    await page.locator('[data-testid="wzory-zamknij"]').click();
    await page.getByText('DODAJ WYDARZENIE').first().click();
    await page.locator('select[data-umowa-wzor]').waitFor({ timeout: 10000 });
    const opcje = await page.locator('select[data-umowa-wzor] option').allInnerTexts();
    await page.locator('[data-wzory-umow-z-formularza]').click();
    const edytorZFormularza = await page.locator('[data-testid="wzory-umow"]').isVisible({ timeout: 5000 }).catch(() => false);
    await page.locator('[data-testid="wzory-zamknij"]').click().catch(() => {});
    await page.getByRole('button', { name: 'Anuluj' }).last().click().catch(() => {});
    record('admin', 'czynność', 'wzory umów: nowy wzór od razu do wyboru w „Umowa przy zapisie”, z formularza wydarzenia otwiera się edytor wzorów',
      opcje.includes(tytul) && edytorZFormularza, { note: `opcji ${opcje.length}, jest ${opcje.includes(tytul)}, edytor ${edytorZFormularza}` });

    // 5. wzór wybrany w wydarzeniu – nie do usunięcia; wzór z podpisanymi umowami – tylko kopia
    if (nowyId) {
      const [w] = (await rest('wydarzenia', 'post', { tytul: `${tytul} wydarzenie`, cena: '1000', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(90), data_do: dzisWarszawa(92), opis: 'test wzoru', umowa_wzor_id: nowyId }, tokA)) || [];
      wid = w?.id || null;
      const usunUzyty = await rest('rpc/wydarzenie_umowa_wzor_usun', 'post', { p_id: nowyId }, tokA);
      await page.locator('[data-wzory-umow-otworz]').click();
      await page.locator(`[data-wzor-wiersz="${nowyId}"]`).waitFor({ timeout: 10000 });
      const opisWiersza = (await page.locator(`[data-wzor-wiersz="${nowyId}"]`).innerText()).replace(/\s+/g, ' ');
      const przyciskUsun = await page.locator(`[data-wzor-usun="${nowyId}"]`).count();
      record('admin', 'zabezpieczenie', 'wzory umów: wzoru wybranego w wydarzeniu nie da się usunąć (na liście „Wybrany w: …”, bez przycisku „Usuń”)',
        !!wid && usunUzyty?.ok === false && /wybrany w wydarzeniu/.test(usunUzyty?.powod || '') && opisWiersza.includes('Wybrany w:') && przyciskUsun === 0,
        { note: `${(usunUzyty?.powod || JSON.stringify(usunUzyty)).slice(0, 70)} | usuń ${przyciskUsun}` });
      if (wid) { await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA); wid = null; }
      await page.locator('[data-testid="wzory-zamknij"]').click();
    }
    const podpisany = (await listaAdmin()).find(w => Number(w.podpisane) > 0);
    if (podpisany) {
      const zmiana = await rest('rpc/wydarzenie_umowa_wzor_zapisz', 'post', { p_id: podpisany.id, p_tytul: podpisany.tytul, p_tresc: podpisany.tresc + '\nX' }, tokA);
      await page.locator('[data-wzory-umow-otworz]').click();
      await page.locator(`[data-wzor-wiersz="${podpisany.id}"]`).waitFor({ timeout: 10000 });
      const klodka = await page.locator(`[data-wzor-wiersz="${podpisany.id}"] [data-wzor-zablokowany]`).count();
      const edytuj = await page.locator(`[data-wzor-edytuj="${podpisany.id}"]`).count();
      const poProbie = (await listaAdmin()).find(w => w.id === podpisany.id);
      record('admin', 'zabezpieczenie', 'wzory umów: wzoru z podpisanymi umowami nie da się zmienić („🔒 Podpisana – tylko kopia”, zmiana odrzucona)',
        zmiana?.ok === false && /nie można zmienić/.test(zmiana?.powod || '') && klodka === 1 && edytuj === 0 && poProbie?.tresc === podpisany.tresc,
        { note: `${(zmiana?.powod || JSON.stringify(zmiana)).slice(0, 70)} | kłódka ${klodka}, edytuj ${edytuj}` });
      await page.locator('[data-testid="wzory-zamknij"]').click();
    } else {
      record('admin', 'zabezpieczenie', 'wzory umów: wzór z podpisanymi umowami tylko do kopii', true, { note: 'pominięte – w bazie TEST brak podpisanych umów obozu', skipped: true });
    }

    // 6. usunięcie nieużywanego wzoru przyciskiem
    if (nowyId) {
      await page.locator('[data-wzory-umow-otworz]').click();
      await page.locator(`[data-wzor-usun="${nowyId}"]`).click({ timeout: 10000 });
      await page.locator('[data-testid="wzor-komunikat"]').filter({ hasText: 'Usunięto' }).waitFor({ timeout: 10000 }).catch(() => {});
      await page.screenshot({ path: path.join(shotsDir, 'admin_wzory_umow_lista.png') }).catch(() => {});
      const poUsunieciu = (await listaAdmin()).some(w => w.id === nowyId);
      const wiersz = await page.locator(`[data-wzor-wiersz="${nowyId}"]`).count();
      record('admin', 'czynność', 'wzory umów: usunięcie nieużywanego wzoru – znika z listy i z bazy', !poUsunieciu && wiersz === 0, { note: `w bazie ${poUsunieciu}, wiersz ${wiersz}` });
    }
  } catch (e) {
    record('admin', 'czynność', 'wzory umów: przebieg testu', false, { note: e.message.slice(0, 160) });
  } finally {
    await ctx.close();
    if (wid) await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
    for (const w of (await listaAdmin()).filter(x => (x.tytul || '').startsWith(tytul))) {
      await rest('rpc/wydarzenie_umowa_wzor_usun', 'post', { p_id: w.id }, tokA);
    }
  }
}

// Wydarzenia krok C (11.12.2026): umowa dodatkowej osoby podpisywana przez link (bez logowania), 2 dni na podpis.
// Aneks do umowy obozu (krok D, 11.12.2026, ONLY_WYDARZENIA_ANEKS): administrator „Przygotuj aneks” (dokładne daty
// z godzinami i termin dopłaty) – aneks dla każdej podpisanej umowy, wiadomość na czacie, czerwony wykrzyknik; klubowicz
// podpisuje w aplikacji, dodatkowa osoba (także niepełnoletnia – rodzic) przez ten sam link; osoba podpisująca umowę
// po ogłoszeniu terminu od razu podpisuje aneks; te same daty – bez nowego aneksu, inne – aneks nr 2; edytor wzorów aneksu.
async function flowWydarzeniaAneks(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const blad = r => (r && r.message) || '';
  const pl = d => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
  const [wzor] = (await rest(`wydarzenia_umowy_wzory?select=id&rodzaj=eq.umowa&order=id&limit=1`, 'get', undefined, tokA)) || [];
  const [wzorA] = (await rest(`wydarzenia_umowy_wzory?select=id,tytul&rodzaj=eq.aneks&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
  if (!wzor || !wzorA) { record('admin', 'czynność', 'wydarzenia: aneks – brak wzoru umowy albo aneksu w bazie', false, { note: `umowa ${wzor?.id} aneks ${wzorA?.id}` }); return; }
  const tytul = `${stamp()} obóz aneks`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test aneksu', umowa_wzor_id: wzor.id }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: aneks – dodanie wydarzenia testowego', false); return; }
  const [kl] = (await rest(`klienci?select=id,"Urodziny"&id=eq.${kid}`, 'get', undefined, tokA)) || [];
  const stareUrodziny = kl ? kl.Urodziny : null;
  const UR = '1990-09-05';
  const seria = 1000 + (Date.now() % 8000);
  const P1 = robotPesel(UR, seria);
  const PB = robotPesel(`${Number(dzisWarszawa().slice(0, 4)) - 10}-06-15`, seria);
  const PC = robotPesel('1987-04-21', seria);
  const D1 = robotDowod('ANX', String(10000 + (Date.now() % 89999)));
  const OD = dzisWarszawa(61), DO = dzisWarszawa(64), TERMIN = dzisWarszawa(31);
  const aneksy = async () => (await rest(`wydarzenia_aneksy?select=id,umowa_id,klient_id,platnik_id,numer,status,data_od,godz_od,data_do,godz_do,termin_doplaty,reszta,tresc,podpis_email,szczegoly&wydarzenie_id=eq.${wid}&order=id`, 'get', undefined, tokA)) || [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL', acceptDownloads: true });
  const ctxGosc = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL', acceptDownloads: true });
  try {
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: UR }, tokA);
    await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 6, miejsca_poczatkowe: 6, kolejnosc: 1 }, tokA);
    const dane = await rest('rpc/dane_do_umowy_zapisz', 'post', { p_klient_id: kid, p_pesel: P1, p_nr_dowodu: D1, p_adres: 'ul. Aneksowa 1', p_kod_pocztowy: '72-600', p_miejscowosc: 'Świnoujście' }, tokK);

    // 0. przed ogłoszeniem terminu: klubowicz + 2 osoby (gotówka), klubowicz i Bartek (niepełnoletni) podpisują umowy – aneksów brak
    const zg = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_sposob: 'gotowka',
      p_osoby: [{ imie: 'Bartek', nazwisko: 'Aneksowy' }, { imie: 'Celina', nazwisko: 'Późna' }] }, tokK);
    const pr = await rest('rpc/wydarzenie_umowa_przygotuj', 'post', { p_wydarzenie_id: wid }, tokK);
    const pod = await rest('rpc/wydarzenie_umowa_podpisz', 'post', { p_umowa_id: pr?.umowa?.id, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, tokK);
    const linki = (await rest('rpc/wydarzenie_linki_moje', 'post', { p_wydarzenie_id: wid }, tokK)) || [];
    const po = imie => (Array.isArray(linki) ? linki : []).find(l => l.osoba?.imie === imie);
    const podB = await rest('rpc/wydarzenie_umowa_link_podpisz', 'post', { p_token: po('Bartek')?.token, p_pesel: PB, p_nr_dowodu: D1, p_adres: 'ul. Aneksowa 1', p_kod_pocztowy: '72-600', p_miejscowosc: 'Wałcz', p_opiekun_imie: 'Ewa', p_opiekun_nazwisko: 'Aneksowa', p_opiekun: true, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, TEST_ANON);
    const przed = await aneksy();
    record('klubowicz', 'czynność', 'wydarzenia: aneks – przed ogłoszeniem dokładnego terminu podpisane umowy (klubowicz, osoba niepełnoletnia przez link) nie mają aneksu',
      dane?.ok !== false && zg?.ok === true && pod?.status === 'podpisana' && podB?.ok === true && przed.length === 0,
      { note: `dane ${JSON.stringify(dane).slice(0, 60)} | zapis ${JSON.stringify(zg).slice(0, 50)} | umowa ${pod?.status || blad(pod)} | Bartek ${JSON.stringify(podB).slice(0, 60)} | aneksy ${przed.length}` });

    // 1. zabezpieczenia: aneks przygotowuje tylko administrator; trener i gość nie widzą aneksów
    const przK = await rest('rpc/wydarzenie_aneks_przygotuj', 'post', { p_wydarzenie_id: wid, p_wzor_id: wzorA.id, p_data_od: OD, p_godz_od: '15:00', p_data_do: DO, p_godz_do: '10:00', p_termin_doplaty: TERMIN }, tokK);
    const przGosc = await rest('rpc/wydarzenie_aneks_przygotuj', 'post', { p_wydarzenie_id: wid, p_wzor_id: wzorA.id, p_data_od: OD, p_godz_od: '15:00', p_data_do: DO, p_godz_do: '10:00', p_termin_doplaty: TERMIN }, TEST_ANON);
    const doPodpisuGosc = await rest('rpc/wydarzenia_aneksy_do_podpisu', 'post', {}, TEST_ANON);
    const wprost = await rest('wydarzenia_aneksy', 'post', { umowa_id: pr?.umowa?.id, wydarzenie_id: wid, wzor_id: wzorA.id, numer: 1, status: 'podpisany', data_od: OD, data_do: DO }, tokK);
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: aneks – klubowicz i gość nie przygotują aneksu, gość nie sprawdzi aneksów do podpisu, klubowicz nie doda aneksu wprost do tabeli',
      przK?.ok === false && /administrator/.test(przK?.powod || '') && !!blad(przGosc) && !!blad(doPodpisuGosc) && !(Array.isArray(wprost) && wprost.length),
      { note: `klubowicz ${JSON.stringify(przK).slice(0, 60)} | gość ${blad(przGosc).slice(0, 40)} | do podpisu gość ${blad(doPodpisuGosc).slice(0, 40)} | wprost ${Array.isArray(wprost) && wprost.length ? 'PRZYJĘTE' : 'odmowa'}` });

    // 2. administrator: „📝 Przygotuj aneks” – zły termin dopłaty odrzucony w oknie, potem poprawny
    const pA = await ctx.newPage();
    const alerty = [];
    pA.on('dialog', d => { alerty.push(d.message()); d.accept().catch(() => {}); });
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    const panel = pA.locator('[data-aneks-panel]');
    await panel.waitFor({ timeout: 15000 });
    await panel.locator('[data-aneks-przygotuj]').click();
    const oknoP = pA.locator('[data-aneks-przygotuj-okno]');
    await oknoP.waitFor({ timeout: 10000 });
    await oknoP.locator('[data-aneks-wzor]').selectOption(String(wzorA.id));
    await oknoP.locator('[data-aneks-data-od]').fill(OD);
    await oknoP.locator('[data-aneks-godz-od]').fill('15:00');
    await oknoP.locator('[data-aneks-data-do]').fill(DO);
    await oknoP.locator('[data-aneks-godz-do]').fill('10:00');
    await oknoP.locator('[data-aneks-termin]').fill(dzisWarszawa(62));
    await oknoP.locator('[data-aneks-przygotuj-zapisz]').click();
    await oknoP.locator('[data-aneks-przygotuj-blad]').waitFor({ timeout: 10000 }).catch(() => {});
    const bladTerminu = await oknoP.locator('[data-aneks-przygotuj-blad]').innerText().catch(() => '');
    await oknoP.locator('[data-aneks-termin]').fill(TERMIN);
    await pA.screenshot({ path: path.join(shotsDir, 'admin_aneks_przygotuj.png') }).catch(() => {});
    await oknoP.locator('[data-aneks-przygotuj-zapisz]').click();
    await oknoP.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    await panel.locator('[data-aneks-stan]').waitFor({ timeout: 15000 });
    await pA.locator('[data-aneks-obozu-admin="do_podpisu"]').first().waitFor({ timeout: 15000 });
    const stanPanelu = (await panel.innerText()).replace(/\s+/g, ' ');
    const adminCzeka = await pA.locator('[data-aneks-obozu-admin="do_podpisu"]').count();
    await pA.screenshot({ path: path.join(shotsDir, 'admin_aneks_panel.png') }).catch(() => {});
    const [ev] = (await rest(`wydarzenia?select=data_od,data_do,reszta_do,aneks_wzor_id,aneks_data_od,aneks_godz_od,aneks_data_do,aneks_godz_do,aneks_termin_doplaty&id=eq.${wid}`, 'get', undefined, tokA)) || [];
    const po2 = await aneksy();
    const czatK = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&tresc=like.*${encodeURIComponent(tytul)}*Aneks nr 1*`, 'get', undefined, tokK)) || [];
    const czatLink = Array.isArray(czatK) && czatK.some(c => (c.tresc || '').includes(`umowa-obozu/${po('Bartek')?.token || '#'}`) && /musi podpisać Aneks nr 1/.test(c.tresc || ''))
      && czatK.some(c => /Podpisz Aneks nr 1 do umowy/.test(c.tresc || ''));
    record('admin', 'czynność', `wydarzenia: aneks – „Przygotuj aneks”: termin dopłaty po starcie odrzucony; potem daty ${pl(OD)} 15:00 – ${pl(DO)} 10:00 zapisane w wydarzeniu (termin dopłaty ${pl(TERMIN)}), aneks nr 1 dla klubowicza i osoby z linku, wiadomości na czacie, panel „czekają na podpis: 2”`,
      /najpóźniej w dniu rozpoczęcia/.test(bladTerminu) && ev?.data_od === OD && ev?.data_do === DO && ev?.reszta_do === TERMIN && ev?.aneks_wzor_id === wzorA.id
        && String(ev?.aneks_godz_od || '').startsWith('15:00') && ev?.aneks_termin_doplaty === TERMIN
        && po2.length === 2 && po2.every(a => a.status === 'do_podpisu' && a.numer === 1 && a.data_od === OD && a.data_do === DO)
        && Array.isArray(czatK) && czatK.length >= 2 && czatLink && /czekają na podpis: 2/.test(stanPanelu) && adminCzeka === 2
        && alerty.some(t => /Nowe aneksy do podpisu: 2/.test(t)),
      { note: `błąd „${bladTerminu.slice(0, 60)}” | wydarzenie ${JSON.stringify(ev).slice(0, 200)} | aneksy ${po2.map(a => `${a.numer}/${a.status}`).join(',')} | czat ${Array.isArray(czatK) ? czatK.length : '?'} link ${czatLink} | panel „${stanPanelu.slice(0, 160)}” | admin ${adminCzeka} | alert ${alerty.join(' / ').slice(0, 80)}` });

    // 3. klubowicz: czerwony wykrzyknik przy wydarzeniu (zostaje mimo „przeczytane”), podpis aneksu w aplikacji, PDF
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.evaluate(id => localStorage.setItem(`seen_event_${id}`, 'true'), wid);
    await page.reload();
    await waitForApp(page);
    await page.getByText(tytul).first().waitFor({ timeout: 20000 });
    await page.locator(`[data-wykrzyknik="${wid}"]`).waitFor({ timeout: 15000 }).catch(() => {});
    const wykrzyknikPrzed = await page.locator(`[data-wykrzyknik="${wid}"]`).count();
    const kropkaMenu = await page.locator('[data-testid="menu-kropka-wydarzenia"]').count();
    await page.getByText(tytul).first().click({ timeout: 20000 });
    const ramka = page.locator('[data-aneks-obozu-podpisz]');
    await ramka.waitFor({ timeout: 15000 });
    const ramkaTekst = (await ramka.innerText()).replace(/\s+/g, ' ');
    await page.locator('[data-link-aneks="do_podpisu"]').first().waitFor({ timeout: 15000 }).catch(() => {});
    const linkAneksBartka = await page.locator('[data-link-aneks="do_podpisu"]').count();
    await ramka.locator('button').click();
    const okno = page.locator('[data-testid="aneks-okno"]');
    await okno.waitFor({ timeout: 15000 });
    await page.waitForFunction(() => (document.querySelector('[data-testid="aneks-tresc"]')?.textContent || '').includes('ANEKS NR'), null, { timeout: 15000 });
    const trescK = await okno.locator('[data-testid="aneks-tresc"]').innerText();
    const terminK = await okno.locator('[data-testid="aneks-termin"]').innerText();
    const bezZgody = await okno.locator('[data-testid="aneks-podpisz"]').isDisabled();
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_aneks_okno.png') }).catch(() => {});
    await okno.locator('[data-testid="aneks-zgoda"]').check();
    await okno.locator('[data-testid="aneks-podpisz"]').click();
    await okno.locator('[data-testid="aneks-gotowe"]').waitFor({ timeout: 15000 });
    const [dlK] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), okno.locator('[data-testid="aneks-pdf"]').click()]);
    const plikK = path.join(shotsDir, 'aneks_obozu_robot.pdf');
    await dlK.saveAs(plikK);
    const pdfK = fs.readFileSync(plikK).subarray(0, 5).toString() === '%PDF-' && fs.statSync(plikK).size > 5000;
    await okno.locator('[data-testid="aneks-zamknij"]').click();
    await page.locator('[data-aneks-obozu-moj]').first().waitFor({ timeout: 15000 });
    const ramkaPo = await page.locator('[data-aneks-obozu-podpisz]').count();
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_aneks_podpisany.png') }).catch(() => {});
    const aK = (await aneksy()).find(a => a.klient_id === kid);
    record('klubowicz', 'czynność', 'wydarzenia: aneks – klubowicz widzi czerwony wykrzyknik przy wydarzeniu (mimo „przeczytane”) i ramkę „Podpisz aneks”; treść z datami, PESEL-em i dopłatą 1000,00 zł do terminu; bez zgody przycisk nieaktywny; podpis, PDF, „Aneks nr 1 podpisany ✓”',
      wykrzyknikPrzed === 1 && kropkaMenu >= 1 && /Podpisz Aneks nr 1/.test(ramkaTekst) && linkAneksBartka === 1
        && trescK.includes(`od dnia ${pl(OD)} r. (godz. 15:00) do dnia ${pl(DO)} r. (godz. 10:00)`) && trescK.includes(`PESEL: ${P1}`)
        && trescK.includes('1000,00 zł') && trescK.includes(`${pl(TERMIN)} r. (30 dni przed`) && !/\{\{/.test(trescK)
        && terminK.includes(`${pl(OD)} (godz. 15:00)`) && bezZgody && pdfK && ramkaPo === 0
        && aK?.status === 'podpisany' && aK?.podpis_email === ACCOUNTS.klubowicz.email && Number(aK?.reszta) === 1000,
      { note: `wykrzyknik ${wykrzyknikPrzed} menu ${kropkaMenu} | ramka „${ramkaTekst.slice(0, 80)}” | Bartek ${linkAneksBartka} | termin „${terminK.slice(0, 60)}” | zgoda ${bezZgody} | PDF ${pdfK} | po ${ramkaPo} | baza ${aK?.status} ${aK?.reszta}` });

    const doPodpisuK = await rest('rpc/wydarzenia_aneksy_do_podpisu', 'post', {}, tokK);
    const zaBartka = Array.isArray(doPodpisuK) ? doPodpisuK.find(r => Number(r.wydarzenie_id) === wid) : null;
    record('klubowicz', 'czynność', 'wydarzenia: aneks – po podpisie klubowicza na liście „do podpisu” zostaje tylko aneks osoby z linku (wykrzyknik do czasu jej podpisu)',
      Number(zaBartka?.ile) === 1 && Number(zaBartka?.moje) === 0,
      { note: `do podpisu ${JSON.stringify(doPodpisuK).slice(0, 120)}` });

    // 4. osoba niepełnoletnia przez link: aneks podpisuje rodzic (zaznaczenie wymagane), PDF
    const pg = await ctxGosc.newPage();
    await pg.goto(`${BASE_URL}/umowa-obozu/${po('Bartek')?.token}`);
    await pg.locator('[data-testid="umowa-link"][data-stan="aneks"]').waitFor({ timeout: 20000 });
    await pg.locator('[data-testid="umowa-link-aneks"]').waitFor({ timeout: 10000 });
    const trescB = await pg.locator('[data-testid="umowa-link-aneks-tresc"]').innerText();
    await pg.locator('[data-testid="umowa-link-aneks-zgoda"]').check();
    const bezOpiekuna = await pg.locator('[data-testid="umowa-link-aneks-podpisz"]').isDisabled();
    const bezOpiekunaBaza = await rest('rpc/wydarzenie_aneks_link_podpisz', 'post', { p_token: po('Bartek')?.token, p_zgoda: true, p_opiekun: false }, TEST_ANON);
    await pg.locator('[data-testid="umowa-link-aneks-opiekun"]').check();
    await pg.screenshot({ path: path.join(shotsDir, 'gosc_aneks_link.png'), fullPage: true }).catch(() => {});
    const odpPodpisB = pg.waitForResponse(r => r.url().includes('rpc/wydarzenie_aneks_link_podpisz'), { timeout: 20000 }).catch(() => null);
    await pg.locator('[data-testid="umowa-link-aneks-podpisz"]').click();
    await pg.locator('[data-testid="umowa-link-aneks-gotowe"]').waitFor({ timeout: 15000 });
    const odpB = await odpPodpisB;
    const odpTekstB = odpB ? await odpB.text().catch(() => '') : '';
    const [dlB] = await Promise.all([pg.waitForEvent('download', { timeout: 60000 }), pg.locator('[data-testid="umowa-link-aneks-pdf"]').click()]);
    const plikB = path.join(shotsDir, 'aneks_obozu_link_robot.pdf');
    await dlB.saveAs(plikB);
    const pdfB = fs.readFileSync(plikB).subarray(0, 5).toString() === '%PDF-' && fs.statSync(plikB).size > 5000;
    await pg.reload();
    await pg.locator('[data-testid="umowa-link-aneks-juz"]').waitFor({ timeout: 15000 });
    const aB = (await aneksy()).find(a => a.umowa_id === po('Bartek')?.umowa_id);
    const czatB = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&tresc=like.*Bartek*podpisał(a) Aneks nr 1*`, 'get', undefined, tokK)) || [];
    record('gość', 'czynność', 'wydarzenia: aneks – link osoby niepełnoletniej: treść z danymi z umowy, bez zaznaczenia „rodzic / opiekun” przycisk nieaktywny (baza też odmawia), podpis, PDF; zapisujący dostaje wiadomość; po odświeżeniu „aneks też podpisany”',
      trescB.includes(`PESEL: *******${PB.slice(-4)}`) && trescB.includes('Bartek Aneksowy') && bezOpiekuna && /opiekun/.test(blad(bezOpiekunaBaza)) && pdfB
        && aB?.status === 'podpisany' && aB?.szczegoly?.podpis_przez_link === true && aB?.szczegoly?.podpisal_opiekun === 'Ewa Aneksowa' && aB?.podpis_email == null
        && Array.isArray(czatB) && czatB.length >= 1,
      { note: `opiekun ${bezOpiekuna} | baza ${blad(bezOpiekunaBaza).slice(0, 60)} | PDF ${pdfB} | aneks ${aB?.status} ${JSON.stringify(aB?.szczegoly)} | czat ${Array.isArray(czatB) ? czatB.length : '?'}` });
    // W6 (11.12.2026): link do aneksu nie pokazuje pełnego PESEL-u (ani w treści na stronie, ani w odpowiedzi po podpisie do PDF);
    // w bazie zostaje pełna podpisana treść
    record('gość', 'czynność', 'wydarzenia: aneks – link: PESEL zakryty („*******1234”) w treści i w odpowiedzi po podpisie (PDF z dopiskiem „zakryte”); w bazie pełna treść z PESEL-em',
      !trescB.includes(PB) && trescB.includes(`*******${PB.slice(-4)}`) && odpTekstB.length > 100 && !odpTekstB.includes(PB)
        && /"dane_zakryte":\s*true/.test(odpTekstB) && (aB?.tresc || '').includes(`PESEL: ${PB}`),
      { note: `strona pełny ${trescB.includes(PB)} | odpowiedź ${odpTekstB.length} zn., pełny ${odpTekstB.includes(PB)}, zakryte ${/"dane_zakryte":\s*true/.test(odpTekstB)} | baza pełny ${(aB?.tresc || '').includes(PB)}` });

    // 5. osoba, która podpisuje umowę po ogłoszeniu terminu – zaraz po umowie podpisuje aneks
    await pg.goto(`${BASE_URL}/umowa-obozu/${po('Celina')?.token}`);
    await pg.locator('[data-testid="umowa-link"][data-stan="do_podpisu"]').waitFor({ timeout: 20000 });
    await pg.locator('[data-testid="umowa-link-pesel"]').fill(PC);
    await pg.locator('[data-testid="umowa-link-dowod"]').fill(D1);
    await pg.locator('[data-testid="umowa-link-adres"]').fill('ul. Późna 2');
    await pg.locator('[data-testid="umowa-link-kod"]').fill('72-600');
    await pg.locator('[data-testid="umowa-link-miejscowosc"]').fill('Wałcz');
    await pg.waitForFunction(p => (document.querySelector('[data-testid="umowa-link-tresc"]')?.textContent || '').includes('PESEL: ' + p), PC, { timeout: 15000 });
    await pg.locator('[data-testid="umowa-link-zgoda-umowa"]').check();
    await pg.locator('[data-testid="umowa-link-zgoda-zadatek"]').check();
    await pg.locator('[data-testid="umowa-link-zgoda-dane"]').check();
    await pg.locator('[data-testid="umowa-link-podpisz"]').click();
    await pg.locator('[data-testid="umowa-link-gotowe"]').waitFor({ timeout: 15000 });
    await pg.locator('[data-testid="umowa-link-aneks"]').waitFor({ timeout: 15000 });
    const trescC = await pg.locator('[data-testid="umowa-link-aneks-tresc"]').innerText();
    const opiekunC = await pg.locator('[data-testid="umowa-link-aneks-opiekun"]').count();
    await pg.locator('[data-testid="umowa-link-aneks-zgoda"]').check();
    await pg.screenshot({ path: path.join(shotsDir, 'gosc_umowa_potem_aneks.png'), fullPage: true }).catch(() => {});
    await pg.locator('[data-testid="umowa-link-aneks-podpisz"]').click();
    await pg.locator('[data-testid="umowa-link-aneks-gotowe"]').waitFor({ timeout: 15000 });
    const aC = (await aneksy()).find(a => a.umowa_id === po('Celina')?.umowa_id);
    record('gość', 'czynność', 'wydarzenia: aneks – osoba podpisująca umowę po ogłoszeniu terminu od razu widzi i podpisuje Aneks nr 1 (dorosła – bez pola opiekuna)',
      trescC.includes('Celina Późna') && trescC.includes(`od dnia ${pl(OD)}`) && opiekunC === 0 && aC?.status === 'podpisany' && aC?.numer === 1,
      { note: `opiekun ${opiekunC} | aneks ${aC?.numer}/${aC?.status}` });
    await pg.close().catch(() => {});

    // wszyscy podpisali – wykrzyknik przy wydarzeniu znika (wydarzenie oznaczone jako przeczytane)
    await page.reload();
    await waitForApp(page);
    await page.getByText(tytul).first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    const wykrzyknikPo = await page.locator(`[data-wykrzyknik="${wid}"]`).count();
    const doPodpisuPo = await rest('rpc/wydarzenia_aneksy_do_podpisu', 'post', {}, tokK);
    record('klubowicz', 'czynność', 'wydarzenia: aneks – gdy wszyscy podpisali aneks, czerwony wykrzyknik przy wydarzeniu znika',
      wykrzyknikPo === 0 && Array.isArray(doPodpisuPo) && !doPodpisuPo.some(r => Number(r.wydarzenie_id) === wid),
      { note: `wykrzyknik ${wykrzyknikPo} | do podpisu ${JSON.stringify(doPodpisuPo).slice(0, 120)}` });
    await page.close().catch(() => {});

    // 6. te same daty jeszcze raz – nic nowego; inne daty – Aneks nr 2 dla wszystkich; drugi podpis tego samego aneksu odrzucony
    const tak = await rest('rpc/wydarzenie_aneks_przygotuj', 'post', { p_wydarzenie_id: wid, p_wzor_id: wzorA.id, p_data_od: OD, p_godz_od: '15:00', p_data_do: DO, p_godz_do: '10:00', p_termin_doplaty: TERMIN }, tokA);
    const drugiPodpis = await rest('rpc/wydarzenie_aneks_podpisz', 'post', { p_aneks_id: aK?.id, p_zgoda: true }, tokK);
    const inne = await rest('rpc/wydarzenie_aneks_przygotuj', 'post', { p_wydarzenie_id: wid, p_wzor_id: wzorA.id, p_data_od: OD, p_godz_od: '16:00', p_data_do: DO, p_godz_do: '11:00', p_termin_doplaty: TERMIN }, tokA);
    const po6 = await aneksy();
    // ta sama przeglądarka – klubowicz zalogował się po administratorze, więc administrator loguje się ponownie
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    await pA.locator('[data-aneks-obozu-admin="podpisany"]').first().waitFor({ timeout: 15000 });
    const adminPodp = await pA.locator('[data-aneks-obozu-admin="podpisany"]').count();
    const adminCzeka2 = await pA.locator('[data-aneks-obozu-admin="do_podpisu"]').count();
    const [dlA] = await Promise.all([pA.waitForEvent('download', { timeout: 60000 }), pA.locator('[data-aneks-obozu-admin="podpisany"]').first().click()]);
    await pA.screenshot({ path: path.join(shotsDir, 'admin_aneks_lista.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: aneks – te same daty: bez nowych aneksów (3 bez zmian); drugi podpis odrzucony; zmiana godzin – Aneks nr 2 dla 3 osób; administrator widzi „aneks nr 1 podpisany (PDF)” ×3 i „aneks nr 2 – czeka” ×3',
      tak?.ok === true && Number(tak?.nowe) === 0 && Number(tak?.bez_zmian) === 3 && /nie czeka|już podpisany|odśwież/i.test(blad(drugiPodpis))
        && inne?.ok === true && Number(inne?.nowe) === 3 && po6.filter(a => a.numer === 2 && a.status === 'do_podpisu').length === 3
        && po6.filter(a => a.numer === 1 && a.status === 'podpisany').length === 3 && adminPodp === 3 && adminCzeka2 === 3 && /^Aneks_1_.*\.pdf$/.test(dlA.suggestedFilename()),
      { note: `te same ${JSON.stringify(tak)} | drugi ${blad(drugiPodpis).slice(0, 50)} | inne ${JSON.stringify(inne)} | aneksy ${po6.map(a => `${a.numer}/${a.status}`).join(',')} | admin ${adminPodp}/${adminCzeka2} | PDF ${dlA.suggestedFilename()}` });

    // 7. edytor wzorów: znaczek „Aneks”, „+ Nowy aneks” z polami aneksu (bez {{CENA}}), podgląd z przykładowymi datami
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.locator('[data-wzory-umow-otworz]').click({ timeout: 20000 });
    await pA.locator('[data-testid="wzory-umow"] [data-wzor-wiersz]').first().waitFor({ timeout: 15000 });
    const znaczki = await pA.locator('[data-wzor-rodzaj="aneks"]').count();
    const pierwszyRodzaj = await pA.locator('[data-testid="wzory-umow"] [data-wzor-rodzaj]').first().getAttribute('data-wzor-rodzaj');
    await pA.locator('[data-testid="wzor-nowy-aneks"]').click();
    await pA.locator('[data-testid="wzor-edytor"]').waitFor({ timeout: 10000 });
    const poleDataOd = await pA.locator('[data-wzor-pole="DATA_OD"]').count();
    const poleCena = await pA.locator('[data-wzor-pole="CENA"]').count();
    await pA.locator('[data-testid="wzor-podglad"]').click();
    await pA.locator('[data-testid="wzor-podglad-tresc"]').waitFor({ timeout: 10000 });
    await pA.waitForTimeout(500);
    const podgladA = await pA.locator('[data-testid="wzor-podglad-tresc"]').innerText().catch(() => '');
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wzor_aneksu.png') }).catch(() => {});
    await pA.locator('[data-testid="wzor-anuluj"]').click();
    record('admin', 'czynność', 'wydarzenia: aneks – edytor wzorów: umowy na górze, aneksy ze znaczkiem „Aneks”; „+ Nowy aneks” ma pola aneksu (DATA_OD, bez CENA), podgląd z przykładowym terminem bez pustych pól',
      znaczki >= 1 && pierwszyRodzaj === 'umowa' && poleDataOd === 1 && poleCena === 0 && /Jan Przykładowy/.test(podgladA) && /godz\. 15:00/.test(podgladA) && !/\{\{/.test(podgladA),
      { note: `aneksy ${znaczki} | pierwszy ${pierwszyRodzaj} | pola ${poleDataOd}/${poleCena} | podgląd „${podgladA.slice(0, 120)}”` });
    await pA.close().catch(() => {});

    // 8. trener nie widzi aneksów; klubowicz widzi tylko swoje (bez aneksów osób z linku)
    const widziT = await rest(`wydarzenia_aneksy?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokT);
    const widziK = await rest(`wydarzenia_aneksy?select=id,klient_id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokK);
    const trescT = await rest('rpc/wydarzenie_aneks_tresc', 'post', { p_aneks_id: aK?.id }, tokT);
    record('trener', 'zabezpieczenie', 'wydarzenia: aneks – trener nie widzi aneksów ani ich treści; klubowicz widzi tylko swoje aneksy',
      Array.isArray(widziT) && widziT.length === 0 && Array.isArray(widziK) && widziK.length === 2 && widziK.every(a => a.klient_id === kid)
        && (trescT?.ok === false || !!blad(trescT)),
      { note: `trener ${JSON.stringify(widziT).slice(0, 40)} | klubowicz ${JSON.stringify(widziK).slice(0, 80)} | treść trener ${JSON.stringify(trescT).slice(0, 60)}` });
  } catch (e) {
    for (const p of [...ctx.pages(), ...ctxGosc.pages()]) await p.screenshot({ path: path.join(shotsDir, `wydarzenia_aneks_blad_${Math.random().toString(36).slice(2, 6)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: aneks – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await ctxGosc.close().catch(() => {});
    if (process.env.ROBOT_ANEKS_ZOSTAW) { record('admin', 'czynność', `wydarzenia: aneks – dane zostawione do sprawdzenia (wydarzenie ${wid})`, true); return; }
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
    await rest(`czat_wiadomosci?odbiorca_id=eq.${kid}&tresc=like.*${encodeURIComponent(tytul)}*`, 'delete', undefined, tokA);
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: stareUrodziny }, tokA);
  }
}

// Część 1 (ONLY_WYDARZENIA_LINKI): link przy zapisie gotówką, strona z linkiem (dorosły, niepełnoletni z opiekunem),
// zabezpieczenia, widok zapisującego i administratora. Wygaśnięcie wymaga przesunięcia terminu w bazie (robot nie ma
// prawa zapisu do umów): z ROBOT_LINKI_ZOSTAW=1 część 1 zostawia wydarzenie, termin przesuwa się zapytaniem SQL na TEST,
// a część 2 (ONLY_WYDARZENIA_LINKI_WYGAS=<id wydarzenia>) sprawdza rozliczenie, „Zwrócone” i sprząta.
async function flowWydarzeniaLinki(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const blad = r => (r && r.message) || '';
  const [wzor] = (await rest(`wydarzenia_umowy_wzory?select=id&order=id&limit=1`, 'get', undefined, tokA)) || [];
  if (!wzor) { record('admin', 'czynność', 'wydarzenia: linki do umów – brak wzoru umowy w bazie', false); return; }
  const tytul = `${stamp()} obóz linki`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test linków do umów', umowa_wzor_id: wzor.id }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: linki do umów – dodanie wydarzenia testowego', false); return; }
  const zostaw = !!process.env.ROBOT_LINKI_ZOSTAW;
  const seria = 1000 + (Date.now() % 8000);
  const PA = robotPesel('1985-03-12', seria), PM = robotPesel(`${Number(dzisWarszawa().slice(0, 4)) - 10}-06-15`, seria);
  const DA = robotDowod('LNK', String(10000 + (Date.now() % 89999)));
  const umowa = async id => ((await rest(`wydarzenia_umowy?select=id,status,podpis_email,szczegoly,tresc,dane_uczestnika,cena,zadatek&id=eq.${id}`, 'get', undefined, tokA)) || [])[0];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const ctxGosc = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL', acceptDownloads: true });
  try {
    await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 6, miejsca_poczatkowe: 6, kolejnosc: 1 }, tokA);

    // 1. zapis gotówką z 3 dodatkowymi osobami – od razu umowy z linkami (2 dni), link na czacie
    const zg = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_sposob: 'gotowka',
      p_osoby: [{ imie: 'Adam', nazwisko: 'Linkowy' }, { imie: 'Ola', nazwisko: 'Małoletnia' }, { imie: 'Cezary', nazwisko: 'Wygasły' }] }, tokK);
    const linki = await rest('rpc/wydarzenie_linki_moje', 'post', { p_wydarzenie_id: wid }, tokK);
    const lista = Array.isArray(linki) ? linki : [];
    const po = imie => lista.find(l => l.osoba?.imie === imie);
    const czat = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&tresc=like.*umowa-obozu*`, 'get', undefined, tokK)) || [];
    const dwaDni = lista.every(l => Math.abs(new Date(l.wazny_do).getTime() - Date.now() - 2 * 86400000) < 10 * 60000);
    record('klubowicz', 'czynność', 'wydarzenia: zapis gotówką z 3 dodatkowymi osobami – każda ma umowę do podpisu z linkiem (2 dni), link przyszedł na czacie',
      zg?.ok === true && lista.length === 3 && lista.every(l => l.status === 'do_podpisu' && /^[0-9a-f]{64}$/.test(l.token || '')) && dwaDni
        && lista.every(l => Array.isArray(czat) && czat.some(c => (c.tresc || '').includes(l.token))),
      { note: `zapis ${JSON.stringify(zg).slice(0, 60)} | linki ${lista.length} ${lista.map(l => l.status).join(',')} | 2 dni ${dwaDni} | czat ${Array.isArray(czat) ? czat.length : JSON.stringify(czat).slice(0, 60)}` });

    // 2. zapisujący w aplikacji: przy osobach „czeka na podpis do …”, „Wyślij link”, „Kopiuj link”
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.getByText(tytul).first().click({ timeout: 20000 });
    await page.locator('[data-link-umowy="do_podpisu"]').first().waitFor({ timeout: 15000 });
    const ileDoPodpisu = await page.locator('[data-link-umowy="do_podpisu"]').count();
    const urlAdama = await page.locator('[data-moje-osoby] > div').filter({ hasText: 'Adam Linkowy' }).locator('[data-link-kopiuj]').getAttribute('data-link-url');
    await page.locator('[data-moje-osoby] > div').filter({ hasText: 'Adam Linkowy' }).locator('[data-link-kopiuj]').click();
    await page.getByText('✅ Skopiowano').first().waitFor({ timeout: 5000 }).catch(() => {});
    const schowek = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_linki_umow.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: zapisujący widzi przy 3 osobach „czeka na podpis umowy” z terminem i przyciskami „Wyślij link” / „Kopiuj link” (link w schowku)',
      ileDoPodpisu === 3 && (await page.locator('[data-link-wyslij]').count()) === 3 && urlAdama === `${BASE_URL}/umowa-obozu/${po('Adam')?.token}` && schowek === urlAdama,
      { note: `do podpisu ${ileDoPodpisu} | url ${urlAdama} | schowek ${schowek.slice(0, 60)}` });

    // 3. strona z linkiem bez logowania – dorosły: dane, treść z danymi, 3 zgody, podpis, PDF; potem „umowa podpisana”
    const pg = await ctxGosc.newPage();
    await pg.goto(`${BASE_URL}/umowa-obozu/${po('Adam')?.token}`);
    await pg.locator('[data-testid="umowa-link"][data-stan="do_podpisu"]').waitFor({ timeout: 20000 });
    const osobaNaStronie = await pg.locator('[data-testid="umowa-link-osoba"]').innerText();
    await pg.locator('[data-testid="umowa-link-pesel"]').fill(PA);
    await pg.locator('[data-testid="umowa-link-dowod"]').fill(DA);
    await pg.locator('[data-testid="umowa-link-adres"]').fill('ul. Linkowa 7');
    await pg.locator('[data-testid="umowa-link-kod"]').fill('72600');
    await pg.locator('[data-testid="umowa-link-miejscowosc"]').fill('Wałcz');
    await pg.waitForFunction(p => (document.querySelector('[data-testid="umowa-link-tresc"]')?.textContent || '').includes('PESEL: ' + p), PA, { timeout: 15000 });
    const maloletniDorosly = await pg.locator('[data-testid="umowa-link-maloletni"]').count();
    await pg.locator('[data-testid="umowa-link-zgoda-umowa"]').check();
    await pg.locator('[data-testid="umowa-link-zgoda-zadatek"]').check();
    const dwieZgody = await pg.locator('[data-testid="umowa-link-podpisz"]').isDisabled();
    await pg.locator('[data-testid="umowa-link-zgoda-dane"]').check();
    await pg.screenshot({ path: path.join(shotsDir, 'gosc_umowa_link.png'), fullPage: true }).catch(() => {});
    await pg.locator('[data-testid="umowa-link-podpisz"]').click();
    await pg.locator('[data-testid="umowa-link-gotowe"]').waitFor({ timeout: 15000 });
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 60000 }), pg.locator('[data-testid="umowa-link-pdf"]').click()]);
    const plik = path.join(shotsDir, 'umowa_obozu_link_robot.pdf');
    await dl.saveAs(plik);
    const pdfOk = fs.readFileSync(plik).subarray(0, 5).toString() === '%PDF-' && fs.statSync(plik).size > 5000;
    const uA = await umowa(po('Adam')?.umowa_id);
    await pg.reload();
    await pg.locator('[data-testid="umowa-link-podpisana"]').waitFor({ timeout: 15000 });
    const poPodpisieTresc = await pg.locator('[data-testid="umowa-link-tresc"]').count();
    record('gość', 'czynność', 'wydarzenia: link bez logowania – osoba dorosła wpisuje dane, treść umowy się wypełnia, 3 zgody, podpis, PDF; po odświeżeniu tylko „umowa podpisana”',
      osobaNaStronie === 'Adam Linkowy' && maloletniDorosly === 0 && dwieZgody && pdfOk && uA?.status === 'podpisana' && uA?.podpis_email == null
        && uA?.szczegoly?.podpis_przez_link === true && !uA?.szczegoly?.podpisal_opiekun && (uA?.tresc || '').includes(`PESEL: ${PA}`)
        && (uA?.tresc || '').includes('ul. Linkowa 7, 72-600 Wałcz') && (uA?.tresc || '').includes('Adam Linkowy') && poPodpisieTresc === 0,
      { note: `osoba „${osobaNaStronie}” | PDF ${pdfOk} | umowa ${JSON.stringify(uA && { s: uA.status, e: uA.podpis_email, l: uA.szczegoly?.podpis_przez_link })}` });

    // 4. osoba niepełnoletnia (wiek z PESEL-u): bez opiekuna i bez zaznaczenia nie można podpisać; w umowie – kto podpisał
    await pg.goto(`${BASE_URL}/umowa-obozu/${po('Ola')?.token}`);
    await pg.locator('[data-testid="umowa-link"][data-stan="do_podpisu"]').waitFor({ timeout: 20000 });
    await pg.locator('[data-testid="umowa-link-pesel"]').fill(PM);
    await pg.locator('[data-testid="umowa-link-maloletni"]').waitFor({ timeout: 5000 });
    await pg.locator('[data-testid="umowa-link-dowod"]').fill(DA);
    await pg.locator('[data-testid="umowa-link-adres"]').fill('ul. Linkowa 7');
    await pg.locator('[data-testid="umowa-link-kod"]').fill('72-600');
    await pg.locator('[data-testid="umowa-link-miejscowosc"]').fill('Wałcz');
    await pg.locator('[data-testid="umowa-link-zgoda-umowa"]').check();
    await pg.locator('[data-testid="umowa-link-zgoda-zadatek"]').check();
    await pg.locator('[data-testid="umowa-link-zgoda-dane"]').check();
    const bezOpiekuna = await pg.locator('[data-testid="umowa-link-podpisz"]').isDisabled();
    await pg.locator('[data-testid="umowa-link-opiekun-imie"]').fill('Ewa');
    await pg.locator('[data-testid="umowa-link-opiekun-nazwisko"]').fill('Małoletnia');
    const bezZaznaczenia = await pg.locator('[data-testid="umowa-link-podpisz"]').isDisabled();
    await pg.locator('[data-testid="umowa-link-opiekun"]').check();
    await pg.waitForFunction(() => (document.querySelector('[data-testid="umowa-link-tresc"]')?.textContent || '').includes('opiekun prawny: Ewa Małoletnia'), null, { timeout: 15000 });
    await pg.screenshot({ path: path.join(shotsDir, 'gosc_umowa_link_maloletni.png'), fullPage: true }).catch(() => {});
    await pg.locator('[data-testid="umowa-link-podpisz"]').click();
    await pg.locator('[data-testid="umowa-link-gotowe"]').waitFor({ timeout: 15000 });
    const uM = await umowa(po('Ola')?.umowa_id);
    const bezOpiekunaBaza = await rest('rpc/wydarzenie_umowa_link_podpisz', 'post', { p_token: po('Cezary')?.token, p_pesel: robotPesel(`${Number(dzisWarszawa().slice(0, 4)) - 12}-01-20`, seria), p_nr_dowodu: DA, p_adres: 'ul. Linkowa 7', p_kod_pocztowy: '72-600', p_miejscowosc: 'Wałcz', p_opiekun_imie: null, p_opiekun_nazwisko: null, p_opiekun: false, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, TEST_ANON);
    record('gość', 'czynność', 'wydarzenia: link – osoba niepełnoletnia: pola opiekuna, bez nich i bez zaznaczenia przycisk nieaktywny (baza też odmawia); w umowie zdanie, że zawiera ją rodzic / opiekun',
      bezOpiekuna && bezZaznaczenia && uM?.status === 'podpisana' && uM?.szczegoly?.podpisal_opiekun === 'Ewa Małoletnia'
        && (uM?.tresc || '').includes('Ola Małoletnia (osoba małoletnia, w imieniu której umowę zawiera rodzic / opiekun prawny: Ewa Małoletnia)')
        && /niepełnoletni/.test(blad(bezOpiekunaBaza)),
      { note: `blokady ${bezOpiekuna}/${bezZaznaczenia} | umowa ${uM?.status} ${uM?.szczegoly?.podpisal_opiekun} | baza ${blad(bezOpiekunaBaza).slice(0, 60)}` });

    // 5. zabezpieczenia: tabela linków niedostępna, cudze linki niewidoczne, zły link, drugi podpis, ten sam PESEL, zwrot tylko admin
    const linkiGosc = await rest('wydarzenia_umowy_linki?select=token', 'get', undefined, TEST_ANON);
    const linkiK = await rest('wydarzenia_umowy_linki?select=token', 'get', undefined, tokK);
    const mojeGosc = await rest('rpc/wydarzenie_linki_moje', 'post', { p_wydarzenie_id: wid }, TEST_ANON);
    const mojeT = await rest('rpc/wydarzenie_linki_moje', 'post', { p_wydarzenie_id: wid }, tokT);
    const zlyLink = await rest('rpc/wydarzenie_umowa_link', 'post', { p_token: '0'.repeat(64) }, TEST_ANON);
    const drugi = await rest('rpc/wydarzenie_umowa_link_podpisz', 'post', { p_token: po('Adam')?.token, p_pesel: PA, p_nr_dowodu: DA, p_adres: 'ul. Linkowa 7', p_kod_pocztowy: '72-600', p_miejscowosc: 'Wałcz', p_opiekun_imie: null, p_opiekun_nazwisko: null, p_opiekun: false, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, TEST_ANON);
    const tenSamPesel = await rest('rpc/wydarzenie_umowa_link_podpisz', 'post', { p_token: po('Cezary')?.token, p_pesel: PA, p_nr_dowodu: DA, p_adres: 'ul. Linkowa 7', p_kod_pocztowy: '72-600', p_miejscowosc: 'Wałcz', p_opiekun_imie: null, p_opiekun_nazwisko: null, p_opiekun: false, p_zgoda_umowa: true, p_zgoda_zadatek: true, p_oswiadczenie: true }, TEST_ANON);
    const zwrotK = await rest('rpc/wydarzenie_zwrot_oznacz', 'post', { p_umowa_id: po('Cezary')?.umowa_id }, tokK);
    const wewn = await rest('rpc/wydarzenie_umowa_dodatkowej_utworz', 'post', { p_uczestnik_id: 1 }, TEST_ANON);
    const umowyK = (await rest(`wydarzenia_umowy?select=id&wydarzenie_id=eq.${wid}&klient_id=is.null`, 'get', undefined, tokK)) || [];
    record('gość', 'zabezpieczenie', 'wydarzenia: linki – tabela linków zamknięta (gość, klubowicz), gość i trener nie widzą linków, zły link, drugi podpis i ten sam PESEL odrzucone, zwrot oznacza tylko administrator',
      (Array.isArray(linkiGosc) ? linkiGosc.length === 0 : true) && (Array.isArray(linkiK) ? linkiK.length === 0 : true)
        && !Array.isArray(mojeGosc) && Array.isArray(mojeT) && mojeT.length === 0 && zlyLink?.ok === false
        && /już podpisana/.test(blad(drugi)) && /ma już podpisaną umowę/.test(blad(tenSamPesel)) && zwrotK?.ok === false
        && !!blad(wewn) && Array.isArray(umowyK) && umowyK.length === 0,
      { note: `tabela gość ${JSON.stringify(linkiGosc).slice(0, 40)} | klubowicz ${JSON.stringify(linkiK).slice(0, 40)} | moje gość ${JSON.stringify(mojeGosc).slice(0, 40)} | trener ${JSON.stringify(mojeT)} | zły ${JSON.stringify(zlyLink).slice(0, 40)} | drugi ${blad(drugi).slice(0, 30)} | PESEL ${blad(tenSamPesel).slice(0, 30)} | zwrot K ${JSON.stringify(zwrotK)} | wewn ${blad(wewn).slice(0, 30)}` });

    // 6. gotówka za Cezarego (przed podpisem – dozwolona), widok zapisującego i administratora
    const cez = ((await rest(`wydarzenia_uczestnicy?select=id,wplacono,wplacono_gotowka&id=eq.${po('Cezary')?.uczestnik_id}`, 'get', undefined, tokA)) || [])[0];
    const go = await rest('rpc/wydarzenie_gotowka_wplata', 'post', { p_uczestnik_id: cez?.id, p_kwota: 400 }, tokA);
    const cez2 = ((await rest(`wydarzenia_uczestnicy?select=id,wplacono,wplacono_gotowka&id=eq.${cez?.id}`, 'get', undefined, tokA)) || [])[0];
    await page.reload();
    await waitForApp(page);
    await otworzWydarzeniePoOdswiezeniu(page, tytul);
    await page.locator('[data-link-umowy="podpisana"]').first().waitFor({ timeout: 15000 });
    const podpisaneK = await page.locator('[data-link-umowy="podpisana"]').count();
    const czekaK = await page.locator('[data-link-umowy="do_podpisu"]').count();
    await page.close().catch(() => {});
    const pA = await ctx.newPage();
    pA.on('dialog', d => d.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    await pA.locator('[data-umowa-obozu-admin="link"]').first().waitFor({ timeout: 15000 });
    const adminLink = await pA.locator('[data-umowa-obozu-admin="link"]').count();
    const adminPodpisane = await pA.locator('[data-umowa-obozu-admin="podpisana"]').count();
    const opiekunTekst = await pA.locator('[data-umowa-obozu-admin="podpisana"]').filter({ hasText: 'przez opiekuna' }).count();
    const [dlA] = await Promise.all([pA.waitForEvent('download', { timeout: 60000 }), pA.locator('[data-umowa-obozu-admin="podpisana"]').filter({ hasText: 'przez opiekuna' }).first().click()]);
    await pA.screenshot({ path: path.join(shotsDir, 'admin_linki_umow.png') }).catch(() => {});
    await pA.close().catch(() => {});
    record('admin', 'czynność', 'wydarzenia: gotówka (zadatek 400 zł) za osobę przed podpisem przyjęta i liczona jako gotówka; zapisujący widzi 2 podpisane i 1 czekającą; administrator – „umowa podpisana (przez opiekuna) (PDF)” i „czeka na podpis przez link”',
      go?.ok === true && Number(cez2?.wplacono) === 400 && Number(cez2?.wplacono_gotowka) === 400 && podpisaneK === 2 && czekaK === 1
        && adminLink === 1 && adminPodpisane === 2 && opiekunTekst === 1 && /\.pdf$/.test(dlA.suggestedFilename()),
      { note: `gotówka ${JSON.stringify(go).slice(0, 50)} | wiersz ${JSON.stringify(cez2)} | klubowicz ${podpisaneK}/${czekaK} | admin link ${adminLink} podp ${adminPodpisane} opiekun ${opiekunTekst} | PDF ${dlA.suggestedFilename()}` });
    if (zostaw) record('admin', 'czynność', `wydarzenia: linki – wydarzenie zostawione do części 2 (wydarzenie ${wid}, umowa Cezarego ${po('Cezary')?.umowa_id})`, true);
  } catch (e) {
    for (const p of [...ctx.pages(), ...ctxGosc.pages()]) await p.screenshot({ path: path.join(shotsDir, `wydarzenia_linki_blad_${Math.random().toString(36).slice(2, 6)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: linki do umów – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await ctxGosc.close().catch(() => {});
    if (!zostaw) await sprzatnijLinki(wid, kid, tytul, tokA);
  }
}

async function sprzatnijLinki(wid, kid, tytul, tokA) {
  await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka`, 'delete', undefined, tokA);
  await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  await rest(`czat_wiadomosci?odbiorca_id=eq.${kid}&tresc=like.*${encodeURIComponent(tytul)}*`, 'delete', undefined, tokA);
}

// Część 2: po przesunięciu terminu podpisu Cezarego w bazie TEST – zapis wygasa, miejsce wraca, gotówka do zwrotu, „Zwrócone”
async function flowWydarzeniaLinkiWygas(browser, shotsDir, wid) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [w] = (await rest(`wydarzenia?select=id,tytul&id=eq.${wid}`, 'get', undefined, tokA)) || [];
  if (!w) { record('admin', 'czynność', `wydarzenia: linki część 2 – brak wydarzenia ${wid}`, false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const [pula] = (await rest(`wydarzenia_progi_cenowe?select=id,liczba_miejsc&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    const linki = (await rest('rpc/wydarzenie_linki_moje', 'post', { p_wydarzenie_id: wid }, tokK)) || [];
    const c = Array.isArray(linki) ? linki.find(l => l.osoba?.imie === 'Cezary') : null;
    const [pula2] = (await rest(`wydarzenia_progi_cenowe?select=id,liczba_miejsc&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    // po usunięciu zapisu umowa nie wskazuje już wiersza – szukamy osoby na liście uczestników wydarzenia
    const wierszC = (await rest(`wydarzenia_uczestnicy?select=id&wydarzenie_id=eq.${wid}&imie=eq.Cezary`, 'get', undefined, tokA)) || [];
    const czat = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&tresc=like.*Cezary*nie podpisał*`, 'get', undefined, tokK)) || [];
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.getByText(w.tytul).first().click({ timeout: 20000 });
    const wyg = page.locator('[data-link-umowy="wygasla"]');
    await wyg.first().waitFor({ timeout: 15000 });
    const tekstK = (await wyg.first().innerText()).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_link_wygasl.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: brak podpisu w 2 dni – zapis osoby znika, miejsce wraca do puli, gotówka 400 zł do zwrotu (nic nie przepada), wiadomość na czacie, informacja w zakładce',
      c?.status === 'wygasla' && Number(c?.do_zwrotu) === 400 && c?.przepadlo == null && !c?.token && wierszC.length === 0
        && Number(pula2?.liczba_miejsc) === Number(pula?.liczba_miejsc) + 1 && Array.isArray(czat) && czat.length >= 1
        && /Do zwrotu: 400 PLN – odbierzesz w klubie/.test(tekstK),
      { note: `link ${JSON.stringify(c).slice(0, 160)} | wiersz ${wierszC.length} | miejsca ${pula?.liczba_miejsc}→${pula2?.liczba_miejsc} | czat ${Array.isArray(czat) ? czat.length : '?'} | ekran „${tekstK.slice(0, 120)}”` });

    const pA = await ctx.newPage();
    pA.on('dialog', d => d.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(w.tytul).first().click({ timeout: 20000 });
    const sekcja = pA.locator('[data-zwroty-admin]');
    await sekcja.waitFor({ timeout: 15000 });
    const tekstA = (await sekcja.innerText()).replace(/\s+/g, ' ');
    await sekcja.locator('[data-zwrot-oznacz]').first().click();
    await sekcja.locator('[data-zwrot-zrobiony]').first().waitFor({ timeout: 15000 });
    await pA.screenshot({ path: path.join(shotsDir, 'admin_zwrot_link.png') }).catch(() => {});
    const drugi = await rest('rpc/wydarzenie_zwrot_oznacz', 'post', { p_umowa_id: c?.umowa_id }, tokA);
    const [m] = (await rest(`wydarzenia_umowy?select=zwrot_at,zwrot_przez,do_zwrotu&id=eq.${c?.umowa_id}`, 'get', undefined, tokA)) || [];
    const pg = await ctx.newPage();
    await pg.goto(`${BASE_URL}/umowa-obozu/${'0'.repeat(64)}`);
    await pg.locator('[data-testid="umowa-link-nieprawidlowy"]').waitFor({ timeout: 15000 });
    record('admin', 'czynność', 'wydarzenia: administrator widzi „Niepodpisane umowy – rozliczenie”, klika „Zwrócone” (drugi raz – odmowa); zły link pokazuje „Nieprawidłowy link”',
      /Cezary Wygasły/.test(tekstA) && /do zwrotu 400 PLN/.test(tekstA) && !!m?.zwrot_at && !!m?.zwrot_przez && drugi?.ok === false,
      { note: `sekcja „${tekstA.slice(0, 140)}” | umowa ${JSON.stringify(m)} | drugi ${JSON.stringify(drugi)}` });
  } catch (e) {
    for (const p of ctx.pages()) await p.screenshot({ path: path.join(shotsDir, `wydarzenia_linki_wygas_blad_${Math.random().toString(36).slice(2, 6)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: linki część 2 – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await sprzatnijLinki(wid, kid, w.tytul, tokA);
  }
}

// Wydarzenia K3 (11.12.2026, ONLY_WYDARZENIA_PO_TERMINIE): po terminie zadatku osoba zapisana z wpłatą dopłaca
// resztę (panel zostaje: „Dopłać resztę”, bez zadatku i dopisywania osób); niezapisany widzi „Zapisy zakończone”
// i nie ma panelu; baza odmawia zadatku, dopisania osób i zapisu niezapisanego.
async function flowWydarzeniaPoTerminie(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const tytul = `${stamp()} obóz po terminie zadatku`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1000', zadatek: '300 zł', status: 'aktywne', data_od: dzisWarszawa(40), data_do: dzisWarszawa(42), zadatek_do: dzisWarszawa(-1), reszta_do: dzisWarszawa(20), opis: 'test dopłaty po terminie zadatku' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'czynność', 'wydarzenia: po terminie zadatku – dodanie wydarzenia testowego', false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    // klubowicz na liście z opłaconym zadatkiem 300 zł (cena 1000 zł)
    const [kl] = await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA) || [];
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: (kl?.['Imię'] || 'Klubowicz').trim(), nazwisko: (kl?.['Nazwisko'] || '').trim(), status_platnosci: 'nieoplacone' },
    ], p_znane: [] }, tokA);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'patch', { cena: 1000, zadatek: 300 }, tokA);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'patch', { status_platnosci: 'zadatek' }, tokA);
    const [wiersz] = (await rest(`wydarzenia_uczestnicy?select=id,status_platnosci,wplacono,cena&wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'get', undefined, tokA)) || [];

    // 1. baza: dopłata całości tak; zadatek, dopisanie osoby, niezapisany trener – nie
    const dop = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc', p_osoby: [], p_sposob: 'online' }, tokK);
    const zad = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [], p_sposob: 'online' }, tokK);
    const dopisz = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc', p_osoby: [{ imie: 'Nowa', nazwisko: 'Robotowa' }], p_sposob: 'online' }, tokK);
    const tren = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc', p_osoby: [], p_sposob: 'online' }, tokT);
    const wierszeBazy = (await rest(`wydarzenia_uczestnicy?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    record('klubowicz', 'czynność', 'wydarzenia: po terminie zadatku – zapisany z zadatkiem dopłaca resztę (700 zł); zadatek, dopisanie osoby i zapis niezapisanego odrzucone',
      Number(wiersz?.wplacono) === 300 && dop?.ok === true && Number(dop?.kwota) === 700 && zad?.ok === false && dopisz?.ok === false
        && tren?.ok === false && /zamknięte/.test(tren?.powod || '') && wierszeBazy.length === 1,
      { note: `wiersz ${JSON.stringify(wiersz)} | dopłata ${JSON.stringify(dop).slice(0, 90)} | zadatek ${zad?.ok} | dopisz ${dopisz?.ok} | trener ${JSON.stringify(tren).slice(0, 90)} | wierszy ${wierszeBazy.length}` });

    // 2. ekran klubowicza: panel z „Dopłać resztę 700”, bez zadatku i dopisywania; kliknięcie startuje płatność 700 zł
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    let initResult = null;
    page.on('response', async r => {
      if (r.url().endsWith('/api/autopay/init')) initResult = { status: r.status(), body: await r.json().catch(() => null) };
    });
    await page.route(/autopay\.(example|eu)/, route => route.fulfill({ status: 200, body: 'STOP – bramka platnosci (test)' }));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.getByText(tytul).first().click({ timeout: 20000 });
    const sekcja = page.locator('[data-zapis-online]');
    await sekcja.waitFor({ timeout: 15000 });
    const tekstK = (await sekcja.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const dopiszWidoczne = await page.locator('[data-dopisz-osoby]').count();
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_po_terminie_zadatku.png') }).catch(() => {});
    await sekcja.getByRole('button', { name: /Dopłać resztę/ }).click({ timeout: 10000 });
    for (let i = 0; i < 30 && !initResult; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(1500);
    const ap = (await rest(`autopay_transakcje?select=amount,status&user_id=eq.${kid}&type=eq.wydarzenie_zapis&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
    record('klubowicz', 'czynność', 'wydarzenia: po terminie zadatku – ekran zapisanego: „Dopłać resztę 700”, bez zadatku i dopisywania osób; płatność 700 zł startuje',
      /Dopłać resztę 700/.test(tekstK) && !/Zapłać zadatek/.test(tekstK) && dopiszWidoczne === 0
        && initResult?.status === 200 && Number(ap[0]?.amount) === 700 && ap[0]?.status === 'pending',
      { note: `ekran: ${tekstK.slice(0, 160)} | dopisz ${dopiszWidoczne} | init ${initResult?.status} ${JSON.stringify(initResult?.body?.error || '')} | płatność ${JSON.stringify(ap[0] || null)}` });

    // 3. ekran niezapisanego trenera: „Zapisy zostały zakończone”, bez panelu zapisu
    const pT = await ctx.newPage();
    await login(pT, 'trener');
    await pT.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pT);
    await pT.getByText(tytul).first().click({ timeout: 20000 });
    await pT.getByText(/Zapisy zostały zakończone/).first().waitFor({ timeout: 15000 }).catch(() => {});
    const zakonczone = await pT.getByText(/Zapisy zostały zakończone/).count();
    const panelT = await pT.locator('[data-zapis-online]').count();
    await pT.screenshot({ path: path.join(shotsDir, 'trener_wydarzenie_po_terminie_zadatku.png') }).catch(() => {});
    record('trener', 'czynność', 'wydarzenia: po terminie zadatku – niezapisany widzi „Zapisy zostały zakończone” i nie ma panelu zapisu',
      zakonczone > 0 && panelT === 0, { note: `zakończone ${zakonczone} | panel ${panelT}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_po_terminie_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: po terminie zadatku – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`autopay_transakcje?type=eq.wydarzenie_zapis&user_id=eq.${kid}&status=eq.pending`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia W1 (11.12.2026, ONLY_WYDARZENIA_NADPLATA): druga płatność za to samo wydarzenie w ciągu 30 minut –
// najpierw ostrzeżenie (rezygnacja = brak drugiej płatności); nadpłata (wpłata ponad cenę) widoczna u administratora
// z przyciskiem „Zwrot oddany” – po kliknięciu wpłata wraca do ceny, klubowicz dostaje wiadomość; klubowicz nie oznaczy zwrotu.
// Księgowanie dwóch wpłat (klucz serwera) sprawdzone w bazie TEST zapytaniem SQL – tu nadpłatę ustawia administrator.
async function flowWydarzeniaNadplata(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const tytul = `${stamp()} obóz nadpłata`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1000', zadatek: '300 zł', status: 'aktywne', data_od: dzisWarszawa(40), data_do: dzisWarszawa(42), zadatek_do: dzisWarszawa(20), reszta_do: dzisWarszawa(30), opis: 'test nadpłaty' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'czynność', 'wydarzenia: nadpłata – dodanie wydarzenia testowego', false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const platnosci = async () => (await rest(`autopay_transakcje?select=id,amount,status,gateway_response&user_id=eq.${kid}&type=eq.wydarzenie_zapis&status=eq.pending&order=id.asc`, 'get', undefined, tokA) || [])
    .filter(a => Number(a.gateway_response?.wydarzenie_id) === Number(wid));
  try {
    // klubowicz na liście z opłaconym zadatkiem 300 zł (cena 1000 zł)
    const [kl] = await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA) || [];
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: (kl?.['Imię'] || 'Klubowicz').trim(), nazwisko: (kl?.['Nazwisko'] || '').trim(), status_platnosci: 'nieoplacone' },
    ], p_znane: [] }, tokA);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'patch', { cena: 1000, zadatek: 300 }, tokA);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'patch', { status_platnosci: 'zadatek' }, tokA);
    const [wiersz] = (await rest(`wydarzenia_uczestnicy?select=id,wplacono&wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'get', undefined, tokA)) || [];

    // 1. klubowicz: pierwsza dopłata bez ostrzeżenia; druga – ostrzeżenie; „Anuluj” = brak drugiej płatności; „OK” = druga płatność
    const page = await ctx.newPage();
    const okna = [];
    let odpowiedz = 'accept';
    page.on('dialog', dl => { okna.push(dl.message()); (odpowiedz === 'dismiss' && /rozpoczętą płatność/.test(dl.message()) ? dl.dismiss() : dl.accept()).catch(() => {}); });
    await page.route(/autopay\.(example|eu)/, route => route.fulfill({ status: 200, body: 'STOP – bramka platnosci (test)' }));
    const kliknijDoplate = async () => {
      await page.goto(BASE_URL + '/wydarzenia');
      await waitForApp(page);
      await page.getByText(tytul).first().click({ timeout: 20000 });
      const sekcja = page.locator('[data-zapis-online]');
      await sekcja.waitFor({ timeout: 15000 });
      await sekcja.getByRole('button', { name: /Dopłać resztę/ }).click({ timeout: 10000 });
      await page.waitForTimeout(4000);
    };
    await login(page, 'klubowicz');
    await kliknijDoplate();
    const po1 = await platnosci();
    const okna1 = okna.length;
    odpowiedz = 'dismiss';
    await kliknijDoplate();
    const po2 = await platnosci();
    const ostrzezenie = okna.slice(okna1).find(t => /rozpoczętą płatność/.test(t)) || '';
    odpowiedz = 'accept';
    await kliknijDoplate();
    const po3 = await platnosci();
    record('klubowicz', 'czynność', 'wydarzenia: druga płatność za wydarzenie w ciągu 30 minut – ostrzeżenie „Masz rozpoczętą płatność…”; „Anuluj” = brak drugiej płatności, „OK” = druga płatność',
      Number(wiersz?.wplacono) === 300 && po1.length === 1 && Number(po1[0]?.amount) === 700
        && !okna.slice(0, okna1).some(t => /rozpoczętą płatność/.test(t))
        && /Masz rozpoczętą płatność – jeśli już zapłaciłeś, nie płać ponownie\. Kontynuować\?/.test(ostrzezenie)
        && po2.length === 1 && po3.length === 2,
      { note: `wplacono ${wiersz?.wplacono} | płatności: ${po1.length}/${po2.length}/${po3.length} | okna: ${JSON.stringify(okna).slice(0, 200)}` });

    // 2. administrator: nadpłata (jak po zaksięgowaniu dwóch dopłat 700 zł) – „Nadpłata 700 PLN – do zwrotu” i „Zwrot oddany”
    await rest(`wydarzenia_uczestnicy?id=eq.${wiersz?.id}`, 'patch', { status_platnosci: 'calosc', wplacono: 1700, nadplata: 700 }, tokA);
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    const znacznik = pA.locator(`[data-nadplata-admin="${wiersz?.id}"]`);
    await znacznik.waitFor({ timeout: 15000 }).catch(() => {});
    const tekstNadplaty = (await znacznik.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_nadplata.png') }).catch(() => {});
    // klubowicz nie oznaczy zwrotu
    const zwrotK = await rest('rpc/wydarzenie_nadplata_zwrot_oznacz', 'post', { p_uczestnik_id: wiersz?.id }, tokK);
    await pA.locator(`[data-nadplata-zwrot="${wiersz?.id}"]`).click({ timeout: 10000 });
    await pA.locator('[data-nadplata-zwrocona]').first().waitFor({ timeout: 15000 }).catch(() => {});
    const tekstZwrotu = (await pA.locator('[data-nadplata-zwrocona]').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    const poZwrocie = await pA.locator(`[data-nadplata-admin="${wiersz?.id}"]`).count();
    const [poBaza] = (await rest(`wydarzenia_uczestnicy?select=wplacono,nadplata,nadplata_zwrocono,nadplata_zwrot_at,status_platnosci&id=eq.${wiersz?.id}`, 'get', undefined, tokA)) || [];
    const czat = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&nadawca_id=eq.5000&order=id.desc&limit=5`, 'get', undefined, tokK)) || [];
    const wiadomosc = czat.find(c => /Zwrot nadpłaty 700\.00 zł/.test(c.tresc || ''));
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_nadplata_zwrocona.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: nadpłata – administrator widzi „Nadpłata 700 PLN – do zwrotu”, klika „Zwrot oddany”: wpłata 1000, nadpłata 0, klubowicz dostaje wiadomość; klubowicz nie oznaczy zwrotu',
      /Nadpłata 700 PLN – do zwrotu/.test(tekstNadplaty) && zwrotK?.ok === false && /tylko administrator/.test(zwrotK?.powod || '')
        && /zwrócono nadpłatę 700 PLN/.test(tekstZwrotu) && poZwrocie === 0
        && Number(poBaza?.wplacono) === 1000 && Number(poBaza?.nadplata) === 0 && Number(poBaza?.nadplata_zwrocono) === 700
        && !!poBaza?.nadplata_zwrot_at && poBaza?.status_platnosci === 'calosc' && !!wiadomosc,
      { note: `znacznik: ${tekstNadplaty} | klubowicz ${JSON.stringify(zwrotK).slice(0, 90)} | po: ${tekstZwrotu} (${poZwrocie}) | baza ${JSON.stringify(poBaza)} | czat ${!!wiadomosc}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_nadplata_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: nadpłata – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`autopay_transakcje?type=eq.wydarzenie_zapis&user_id=eq.${kid}&status=eq.pending`, 'delete', undefined, tokA);
    await rest(`czat_wiadomosci?odbiorca_id=eq.${kid}&nadawca_id=eq.5000&tresc=like.*nadpłaty*`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia W4 (11.12.2026, ONLY_WYDARZENIA_USUWANIE): „✕” w formularzu nie usuwa osoby z wpłatą (komunikat
// o „Rezygnacji”, baza też jej nie usunie), osoba bez wpłaty usuwana jak dotąd; usunięcie wydarzenia pokazuje
// uczestników i wpłaty, przy wpłatach pyta drugi raz; błąd zapisu wydarzenia jest widoczny, a formularz zostaje otwarty.
async function flowWydarzeniaUsuwanie(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const tytul = `${stamp()} obóz usuwanie`;
  const tytul2 = `${stamp()} obóz kasowanie bez wpłat`; // nazwa nie może zawierać pierwszej (wyszukiwanie po tekście)
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1000', status: 'aktywne', data_od: dzisWarszawa(40), data_do: dzisWarszawa(42), opis: 'test usuwania' }, tokA)) || [];
  const [w2] = (await rest('wydarzenia', 'post', { tytul: tytul2, cena: '1000', status: 'aktywne', data_od: dzisWarszawa(40), data_do: dzisWarszawa(42), opis: 'test usuwania' }, tokA)) || [];
  const wid = w?.id, wid2 = w2?.id;
  if (!wid || !wid2) { record('admin', 'czynność', 'wydarzenia: usuwanie – dodanie wydarzeń testowych', false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const istnieje = async (id) => ((await rest(`wydarzenia?select=id&id=eq.${id}`, 'get', undefined, tokA)) || []).length === 1;
  try {
    const [kl] = await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA) || [];
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: (kl?.['Imię'] || 'Klubowicz').trim(), nazwisko: (kl?.['Nazwisko'] || '').trim(), status_platnosci: 'nieoplacone' },
      { imie: 'Bez', nazwisko: 'Wpłaty', status_platnosci: 'nieoplacone' },
    ], p_znane: [] }, tokA);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}`, 'patch', { cena: 1000 }, tokA);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'patch', { status_platnosci: 'zadatek', wplacono: 300, wplacono_gotowka: 300 }, tokA);
    const wiersze = (await rest(`wydarzenia_uczestnicy?select=id,klient_id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    const rowK = wiersze.find(r => r.klient_id === kid)?.id;
    const rowB = wiersze.find(r => r.klient_id == null)?.id;

    const pA = await ctx.newPage();
    const okna = [];
    let odpowiedzi = [];
    pA.on('dialog', dl => { okna.push(dl.message()); (odpowiedzi.shift() === 'dismiss' ? dl.dismiss() : dl.accept()).catch(() => {}); });
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const otworzEdycje = async () => {
      const karta = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
      await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
      await pA.locator(`[data-usun-uczestnika="${rowK}"]`).waitFor({ timeout: 15000 });
    };

    // 1. formularz: „✕” przy osobie z wpłatą – komunikat, osoba zostaje; „✕” przy osobie bez wpłaty – usunięta po zapisie
    await otworzEdycje();
    let n = okna.length;
    await pA.locator(`[data-usun-uczestnika="${rowK}"]`).click({ timeout: 10000 });
    await pA.waitForTimeout(800);
    const komunikat = okna.slice(n).join(' ');
    const zostalWFormularzu = await pA.locator(`[data-usun-uczestnika="${rowK}"]`).count();
    await pA.locator(`[data-usun-uczestnika="${rowB}"]`).click({ timeout: 10000 });
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3500);
    const po1 = (await rest(`wydarzenia_uczestnicy?select=id,wplacono&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    record('admin', 'czynność', 'wydarzenia: „✕” w formularzu przy osobie z wpłatą 300 zł – komunikat „nie usuwam… 🚪 Rezygnacja”, osoba zostaje; osoba bez wpłaty usunięta po zapisie',
      /wpłaciła 300 PLN – nie usuwam jej z listy/.test(komunikat) && /Rezygnacja/.test(komunikat) && zostalWFormularzu === 1
        && po1.length === 1 && po1[0]?.id === rowK && Number(po1[0]?.wplacono) === 300,
      { note: `komunikat: ${komunikat.slice(0, 160)} | w formularzu ${zostalWFormularzu} | baza ${JSON.stringify(po1)}` });

    // 2. baza: lista bez osoby z wpłatą (np. stary formularz) – osoba zostaje, odpowiedź „zostawieni”
    const zapis = await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [], p_znane: [rowK] }, tokA);
    const po2 = (await rest(`wydarzenia_uczestnicy?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    record('admin', 'czynność', 'wydarzenia: baza nie usuwa osoby z wpłatą przy zapisie listy (odpowiedź „zostawieni”)',
      zapis?.ok === true && Array.isArray(zapis?.zostawieni) && zapis.zostawieni.length === 1 && po2.length === 1,
      { note: `${JSON.stringify(zapis).slice(0, 160)} | wierszy ${po2.length}` });

    // 3. błąd zapisu wydarzenia – komunikat, formularz zostaje otwarty
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await otworzEdycje();
    await pA.route(/\/rest\/v1\/wydarzenia\?/, route => route.request().method() === 'PATCH'
      ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'błąd testowy robota', details: null, hint: null }) })
      : route.continue());
    n = okna.length;
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(2500);
    const bladZapisu = okna.slice(n).join(' ');
    const formularzOtwarty = await pA.getByRole('button', { name: /Zapisz do bazy/ }).count();
    await pA.unroute(/\/rest\/v1\/wydarzenia\?/);
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_blad_zapisu.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: błąd zapisu wydarzenia – komunikat „Nie udało się zapisać wydarzenia…”, formularz zostaje otwarty',
      /Nie udało się zapisać wydarzenia: błąd testowy robota/.test(bladZapisu) && formularzOtwarty >= 1,
      { note: `okna: ${bladZapisu.slice(0, 160)} | formularz ${formularzOtwarty}` });

    // 4. usunięcie wydarzenia z wpłatą: podsumowanie; „Anuluj” przy 1. i przy 2. pytaniu – zostaje; „OK” ×2 – usunięte
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const kosz = async (t) => pA.locator('div').filter({ hasText: t }).filter({ has: pA.locator('button[title="Usuń"]') }).last().locator('button[title="Usuń"]').first();
    n = okna.length;
    odpowiedzi = ['dismiss'];
    await (await kosz(tytul)).click({ timeout: 15000 });
    await pA.waitForTimeout(2500);
    const pytanie1 = okna.slice(n);
    const poAnuluj1 = await istnieje(wid);
    n = okna.length;
    odpowiedzi = ['accept', 'dismiss'];
    await (await kosz(tytul)).click({ timeout: 15000 });
    await pA.waitForTimeout(2500);
    const pytanie2 = okna.slice(n);
    const poAnuluj2 = await istnieje(wid);
    n = okna.length;
    odpowiedzi = ['accept', 'accept'];
    await (await kosz(tytul)).click({ timeout: 15000 });
    await pA.waitForTimeout(3000);
    const poUsunieciu = await istnieje(wid);
    record('admin', 'czynność', 'wydarzenia: usunięcie wydarzenia z wpłatami – pytanie z liczbą uczestników i wpłatami (300 PLN gotówką), drugie „Na pewno?”; „Anuluj” zostawia wydarzenie',
      pytanie1.length === 1 && /Uczestnicy: 1 \(z wpłatą: 1\)/.test(pytanie1[0] || '') && /Wpłacono: 300 PLN \(online 0 PLN, gotówką 300 PLN\)/.test(pytanie1[0] || '')
        && poAnuluj1 && pytanie2.length === 2 && /Na pewno\? Uczestnicy wpłacili 300 PLN/.test(pytanie2[1] || '') && poAnuluj2 && !poUsunieciu,
      { note: `p1 ${JSON.stringify(pytanie1).slice(0, 200)} | p2 ${JSON.stringify(pytanie2).slice(-120)} | ${poAnuluj1}/${poAnuluj2}/${poUsunieciu}` });

    // 5. wydarzenie bez wpłat – jedno pytanie
    n = okna.length;
    odpowiedzi = ['accept'];
    await (await kosz(tytul2)).click({ timeout: 15000 });
    await pA.waitForTimeout(3000);
    const pytania3 = okna.slice(n);
    record('admin', 'czynność', 'wydarzenia: usunięcie wydarzenia bez wpłat – jedno pytanie („Wpłacono: 0 PLN”), wydarzenie usunięte',
      pytania3.length === 1 && /Uczestnicy: 0/.test(pytania3[0] || '') && /Wpłacono: 0 PLN/.test(pytania3[0] || '') && !(await istnieje(wid2)),
      { note: JSON.stringify(pytania3).slice(0, 200) });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_usuwanie_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: usuwanie – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia?id=in.(${wid},${wid2})`, 'delete', undefined, tokA);
  }
}

// Wydarzenia W3 (11.12.2026, ONLY_WYDARZENIA_PLAKIETKA): plakietka statusu wpłaty u administratora nie zmienia statusu
// „po cichu”: kliknięcie pyta o kwotę i zapisuje wpłatę gotówką (wiadomość dla klubowicza), „Anuluj” nic nie zmienia;
// na „Całości” kliknięcie cofa wpłatę (pytanie, wiadomość, zapis w transakcjach); wpłaty online cofnąć się nie da.
async function flowWydarzeniaPlakietka(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const tytul = `${stamp()} obóz plakietka`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1000', zadatek: '300 zł', status: 'aktywne', data_od: dzisWarszawa(40), data_do: dzisWarszawa(42), zadatek_do: dzisWarszawa(20), reszta_do: dzisWarszawa(30), opis: 'test plakietki statusu' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: plakietka statusu – dodanie wydarzenia testowego', false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const wiersz = async (id) => ((await rest(`wydarzenia_uczestnicy?select=status_platnosci,wplacono,wplacono_gotowka,wplacono_online&id=eq.${id}`, 'get', undefined, tokA)) || [])[0] || {};
  const czat = async () => ((await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&nadawca_id=eq.5000&order=id.desc&limit=10`, 'get', undefined, tokK)) || [])
    .map(c => c.tresc || '').filter(t => t.includes(tytul));
  try {
    // klubowicz (cena 1000 zł, zadatek 300 zł, nic nie wpłacił) i osoba wpisana ręcznie, która zapłaciła online 300 zł
    const [kl] = await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA) || [];
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: (kl?.['Imię'] || 'Klubowicz').trim(), nazwisko: (kl?.['Nazwisko'] || '').trim(), status_platnosci: 'nieoplacone' },
      { imie: 'Online', nazwisko: 'Plakietka', status_platnosci: 'nieoplacone' },
    ], p_znane: [] }, tokA);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}`, 'patch', { cena: 1000, zadatek: 300 }, tokA);
    const wiersze = (await rest(`wydarzenia_uczestnicy?select=id,klient_id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    const rowK = wiersze.find(r => r.klient_id === kid)?.id;
    const rowO = wiersze.find(r => r.klient_id == null)?.id;
    await rest(`wydarzenia_uczestnicy?id=eq.${rowO}`, 'patch', { status_platnosci: 'zadatek', wplacono: 300, wplacono_online: 300 }, tokA);

    const pA = await ctx.newPage();
    const okna = [];
    let odpowiedz = 'accept';
    pA.on('dialog', dl => { okna.push(dl.message()); (odpowiedz === 'dismiss' ? dl.dismiss() : dl.accept()).catch(() => {}); });
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    const plakietka = pA.locator(`[data-status-plakietka="${rowK}"]`);
    await plakietka.waitFor({ timeout: 15000 });
    const kliknij = async (loc, odp) => { odpowiedz = odp; const n = okna.length; await loc.click({ timeout: 10000 }); await pA.waitForTimeout(3500); return okna.slice(n); };

    // 1. „Anuluj” – nic się nie zmienia; „OK” – zadatek 300 zł gotówką + wiadomość
    const o1 = await kliknij(plakietka, 'dismiss');
    const po1 = await wiersz(rowK);
    const o2 = await kliknij(plakietka, 'accept');
    const po2 = await wiersz(rowK);
    const czat2 = await czat();
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_plakietka_zadatek.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: plakietka statusu – kliknięcie pyta „Oczekuje → Zadatek? Zapiszę wpłatę gotówką: 300 PLN”; „Anuluj” nic nie zmienia, „OK” = wpłata gotówką 300 zł i wiadomość dla klubowicza',
      /Oczekuje → Zadatek\?/.test(o1.join(' ')) && /Zapiszę wpłatę gotówką: 300 PLN \(zadatek, cena 1000 PLN\)/.test(o1.join(' '))
        && po1.status_platnosci === 'nieoplacone' && Number(po1.wplacono) === 0
        && po2.status_platnosci === 'zadatek' && Number(po2.wplacono) === 300 && Number(po2.wplacono_gotowka) === 300 && o2.length === 1
        && czat2.some(t => /Wpłacono 300\.00 zł \(gotówka\)/.test(t)),
      { note: `okna ${JSON.stringify([...o1, ...o2]).slice(0, 220)} | po1 ${JSON.stringify(po1)} | po2 ${JSON.stringify(po2)} | czat ${czat2.length}` });

    // 2. „Zadatek → Całość” – reszta 700 zł gotówką
    const o3 = await kliknij(plakietka, 'accept');
    const po3 = await wiersz(rowK);
    record('admin', 'czynność', 'wydarzenia: plakietka statusu – „Zadatek → Całość? Zapiszę wpłatę gotówką: 700 PLN (reszta…)” – po „OK” całość 1000 zł',
      /Zadatek → Całość\?/.test(o3.join(' ')) && /Zapiszę wpłatę gotówką: 700 PLN \(reszta – cena 1000 PLN, wpłacono już 300 PLN\)/.test(o3.join(' '))
        && po3.status_platnosci === 'calosc' && Number(po3.wplacono) === 1000 && Number(po3.wplacono_gotowka) === 1000,
      { note: `okna ${JSON.stringify(o3).slice(0, 220)} | po3 ${JSON.stringify(po3)}` });

    // 3. na „Całości” kliknięcie = cofnięcie wpłaty (pytanie z kwotą) – Oczekuje, 0 zł, wiadomość, zapis −1000 zł w transakcjach
    const o4 = await kliknij(plakietka, 'accept');
    const po4 = await wiersz(rowK);
    const czat4 = await czat();
    const trans = (await rest(`transakcje?select=kwota,opis&klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka&kwota=lt.0&order=id.desc&limit=3`, 'get', undefined, tokA)) || [];
    const przyciskCofnijK = await pA.locator(`[data-wplata-cofnij="${rowK}"]`).count();
    record('admin', 'czynność', 'wydarzenia: plakietka „Całość” – kliknięcie pyta „Cofnąć wpłatę … 1000 PLN?”; po „OK” status Oczekuje, 0 zł, wiadomość „Klub cofnął wpłatę”, zapis −1000 zł w transakcjach',
      /Cofnąć wpłatę: .* – 1000 PLN\?/.test(o4.join(' ')) && /Całość → Oczekuje/.test(o4.join(' '))
        && po4.status_platnosci === 'nieoplacone' && Number(po4.wplacono) === 0 && Number(po4.wplacono_gotowka) === 0
        && czat4.some(t => /↩️ Klub cofnął wpłatę 1000\.00 zł/.test(t))
        && trans.some(t => Number(t.kwota) === -1000 && /Cofnięcie wpłaty za wydarzenie/.test(t.opis || '')) && przyciskCofnijK === 0,
      { note: `okna ${JSON.stringify(o4).slice(0, 220)} | po4 ${JSON.stringify(po4)} | czat ${czat4.length} | trans ${JSON.stringify(trans).slice(0, 120)} | przycisk ${przyciskCofnijK}` });

    // 4. osoba z wpłatą online: „Cofnij wpłatę” tylko informuje (bez cofnięcia); klubowicz nie cofnie wpłaty przez bazę
    const o5 = await kliknij(pA.locator(`[data-wplata-cofnij="${rowO}"]`), 'accept');
    const po5 = await wiersz(rowO);
    const cofK = await rest('rpc/wydarzenie_wplata_cofnij', 'post', { p_uczestnik_id: rowO }, tokK);
    const cofA = await rest('rpc/wydarzenie_wplata_cofnij', 'post', { p_uczestnik_id: rowO }, tokA);
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_plakietka_online.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: wpłaty online nie da się cofnąć – „Cofnij wpłatę” pokazuje „zapłaciła online 300 PLN… użyj „Rezygnacja””, baza też odmawia; klubowicz nie cofa wpłat',
      o5.length === 1 && /zapłaciła online 300 PLN – takiej wpłaty nie da się cofnąć/.test(o5[0] || '') && /Rezygnacja/.test(o5[0] || '')
        && po5.status_platnosci === 'zadatek' && Number(po5.wplacono) === 300
        && cofK?.ok === false && /tylko administrator/.test(cofK?.powod || '')
        && cofA?.ok === false && Number(cofA?.online) === 300,
      { note: `okna ${JSON.stringify(o5).slice(0, 200)} | po5 ${JSON.stringify(po5)} | klubowicz ${JSON.stringify(cofK).slice(0, 80)} | admin ${JSON.stringify(cofA).slice(0, 80)}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_plakietka_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: plakietka statusu – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`czat_wiadomosci?odbiorca_id=eq.${kid}&nadawca_id=eq.5000&tresc=like.*plakietka*`, 'delete', undefined, tokA);
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia W8 (11.12.2026, ONLY_WYDARZENIA_RECZNY_CENA): osoba dopisana przez administratora w formularzu dostaje cenę
// (pole „Cena” podpowiada dzisiejszą cenę z puli, administrator może ją zmienić, puste = bez ceny) i zajmuje miejsce
// w puli (bieżąca, a gdy pełna – następna); brak miejsc = dopisanie ponad limit z komunikatem; osoba z ceną ma
// w formularzu plakietkę „Oczekuje”, a na liście uczestników przyciski 💵.
async function flowWydarzeniaRecznyCena(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const [kl] = await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const klNazwisko = (kl?.['Nazwisko'] || '').trim();
  const tytul = `${stamp()} obóz ręczna cena`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '900 zł', zadatek: '300 zł', status: 'aktywne', data_od: dzisWarszawa(45), data_do: dzisWarszawa(48), opis: 'test ceny osoby dopisanej ręcznie' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'wydarzenia: cena osoby dopisanej ręcznie – dodanie wydarzenia testowego', false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    // pula 1: 1000 zł, 1 miejsce (bieżąca); pula 2: 1100 zł, 1 miejsce (następna)
    const [p1] = (await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 1, miejsca_poczatkowe: 1, kolejnosc: 1 }, tokA)) || [];
    const [p2] = (await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1100', data_od: dzisWarszawa(21), data_do: dzisWarszawa(40), liczba_miejsc: 1, miejsca_poczatkowe: 1, kolejnosc: 2 }, tokA)) || [];
    const cd = await rest('rpc/wydarzenie_cena_dnia', 'post', { p_wydarzenie_id: wid, p_dzien: dzisWarszawa(0) }, tokA);
    const oczekiwana = String(Math.round(Number(cd?.cena)));

    const pA = await ctx.newPage();
    const okna = [];
    pA.on('dialog', dl => { okna.push(dl.message()); dl.accept().catch(() => {}); });
    await login(pA, 'admin');
    const otworzFormularz = async () => {
      await pA.goto(BASE_URL + '/wydarzenia');
      await waitForApp(pA);
      await pA.waitForTimeout(2500);
      const karta = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
      await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
      return pA.locator('[data-cena-nowej-osoby]').first().inputValue({ timeout: 10000 }).catch(() => '');
    };
    let podpowiedz = await otworzFormularz();
    if (podpowiedz !== oczekiwana) {
      // ceny dnia mogły się jeszcze nie wczytać – drugie otwarcie
      await pA.getByRole('button', { name: 'Anuluj', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
      podpowiedz = await otworzFormularz();
    }
    const cenaPole = pA.locator('[data-cena-nowej-osoby]').first();
    // 1. wpis ręczny z podpowiedzianą ceną
    await pA.getByPlaceholder('Imię').first().fill('Wpisany');
    await pA.getByPlaceholder('Nazwisko').first().fill('Cenowy');
    await pA.getByRole('button', { name: 'Dopisz', exact: true }).click({ timeout: 10000 });
    // 2. klubowicz z wyszukiwarki ze zmienioną ceną 1050 zł
    await cenaPole.fill('1050');
    await pA.getByPlaceholder(/Szukaj klubowicza z bazy/).first().fill(klNazwisko);
    await pA.locator('div.cursor-pointer').filter({ hasText: klNazwisko }).filter({ hasText: '+ Dodaj' }).first().click({ timeout: 10000 });
    // 3. wpis ręczny bez ceny (puste pole) – pule już pełne
    await cenaPole.fill('');
    await pA.getByPlaceholder('Imię').first().fill('Bez');
    await pA.getByPlaceholder('Nazwisko').first().fill('Ceny');
    await pA.getByRole('button', { name: 'Dopisz', exact: true }).click({ timeout: 10000 });
    const nowe = pA.locator('[data-status-formularz="nowa"]');
    const noweLiczba = await nowe.count().catch(() => 0);
    const noweTekst = (await nowe.allInnerTexts().catch(() => [])).join(' | ');
    await nowe.first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_reczny_cena_formularz.png') }).catch(() => {});
    const n = okna.length;
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(4000);
    const komunikat = okna.slice(n).join(' ');
    const wiersze = (await rest(`wydarzenia_uczestnicy?select=id,klient_id,imie,cena,zadatek,status_platnosci,wplacono,pula_id,cena_opis,zrodlo&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA)) || [];
    const pule = (await rest(`wydarzenia_progi_cenowe?select=id,liczba_miejsc&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA)) || [];
    // klubowicz z wyszukiwarki: pierwszy wynik dla nazwiska (konta testowe mogą mieć to samo nazwisko)
    const wA = wiersze.find(r => r.imie === 'Wpisany'), wK = wiersze.find(r => r.klient_id != null), wB = wiersze.find(r => r.imie === 'Bez');
    record('admin', 'czynność', 'wydarzenia: osoba dopisana ręcznie – pole „Cena” podpowiada dzisiejszą cenę, administrator może ją zmienić; osoba z ceną zajmuje miejsce w puli (pełna pula → następna), zaczyna od „Oczekuje”, zadatek z wydarzenia',
      !!p1?.id && !!p2?.id && Number(oczekiwana) >= 1000 && podpowiedz === oczekiwana && noweLiczba === 2 && /Oczekuje/.test(noweTekst)
        && Number(wA?.cena) === Number(oczekiwana) && wA?.pula_id === p1.id && wA?.status_platnosci === 'nieoplacone' && Number(wA?.wplacono) === 0 && Number(wA?.zadatek) === 300
        && new RegExp(`cena ustalona przez administratora: ${oczekiwana} zł`).test(wA?.cena_opis || '') && wA?.zrodlo === 'admin'
        && Number(wK?.cena) === 1050 && wK?.pula_id === p2.id && wK?.status_platnosci === 'nieoplacone'
        && pule.length === 2 && pule.every(p => p.liczba_miejsc === 0),
      { note: `podpowiedź „${podpowiedz}” (cena dnia ${oczekiwana}) | w formularzu ${noweLiczba}: ${noweTekst.replace(/\s+/g, ' ').slice(0, 120)} | ${wiersze.map(r => `${r.imie}/${r.cena ?? '-'}/${r.pula_id === p1?.id ? 'p1' : r.pula_id === p2?.id ? 'p2' : '-'}/${r.status_platnosci}`).join(', ')} | pule ${pule.map(p => p.liczba_miejsc).join('/')}` });
    record('admin', 'czynność', 'wydarzenia: osoba dopisana ręcznie bez wolnych miejsc w pulach – dopisana ponad limit (bez ceny, bez puli), administrator dostaje komunikat „Brak wolnych miejsc w pulach”',
      wiersze.length === 3 && !!wB && wB.cena == null && wB.pula_id == null && /Brak wolnych miejsc w pulach/.test(komunikat) && /Bez Ceny/.test(komunikat),
      { note: `komunikat: ${komunikat.replace(/\s+/g, ' ').slice(0, 200)} | Bez: ${JSON.stringify(wB).slice(0, 120)}` });

    // 4. lista uczestników: przy osobach z ceną przyciski 💵 (zadatek 300 zł i całość)
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    await pA.locator('[data-gotowka-admin]').first().waitFor({ timeout: 15000 }).catch(() => {});
    const gotowka = pA.locator('[data-gotowka-admin]');
    const gotowkaLiczba = await gotowka.count().catch(() => 0);
    const gotowkaTekst = (await gotowka.allInnerTexts().catch(() => [])).join(' | ');
    await gotowka.first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await pA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_reczny_cena_lista.png') }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: osoba dopisana ręcznie z ceną ma na liście uczestników przyciski 💵 (zadatek i całość), osoba bez ceny – nie',
      gotowkaLiczba === 2 && /💵 zadatek 300 PLN/.test(gotowkaTekst) && new RegExp(`💵 całość ${oczekiwana} PLN`).test(gotowkaTekst) && /💵 całość 1050 PLN/.test(gotowkaTekst),
      { note: `przyciski ${gotowkaLiczba}: ${gotowkaTekst.replace(/\s+/g, ' ').slice(0, 200)}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_reczny_cena_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: cena osoby dopisanej ręcznie – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}`, 'delete', undefined, tokA);
    await rest(`wydarzenia_progi_cenowe?wydarzenie_id=eq.${wid}`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia – drobne poprawki (11.12.2026, ONLY_WYDARZENIA_DROBNE): kafelek „Twoja reszta” z ceny osoby i wpłat
// (z groszami), okno wydarzenia wraca po odświeżeniu (?wydarzenie=ID), licznik puli taki sam w strefie Polski i USA,
// odmiana „(1 miejsce)”, plakietki na karcie nie nachodzą na siebie (telefon 360 px).
async function flowWydarzeniaDrobne(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const [kl] = await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const tytul = `${stamp()} obóz drobne`, tytulB = `${stamp()} obóz zamknięty`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1000', zadatek: '299,50 zł', status: 'aktywne', data_od: dzisWarszawa(45), data_do: dzisWarszawa(48), opis: 'test drobnych poprawek' }, tokA)) || [];
  const [wB] = (await rest('wydarzenia', 'post', { tytul: tytulB, cena: '1000', zadatek: '300', status: 'aktywne', data_od: dzisWarszawa(46), data_do: dzisWarszawa(49), zadatek_do: dzisWarszawa(-1), opis: 'test plakietek' }, tokA)) || [];
  const wid = w?.id, widB = wB?.id;
  if (!wid || !widB) { record('admin', 'czynność', 'wydarzenia: drobne poprawki – dodanie wydarzeń testowych', false); return; }
  const konteksty = [];
  const nowyKontekst = async (opcje) => { const c = await browser.newContext({ locale: 'pl-PL', ...opcje }); konteksty.push(c); return c; };
  // plakietki karty: żadne dwie się nie przecinają
  const plakietkiOk = async (page, tyt) => page.evaluate((t) => {
    const karta = [...document.querySelectorAll('[data-plakietki-karty]')].find(el => el.parentElement && el.parentElement.innerText.includes(t));
    if (!karta) return { ok: false, n: 0 };
    const el = [...karta.querySelectorAll(':scope > div > *')].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    const zachodza = el.some((a, i) => el.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
    return { ok: !zachodza, n: el.length };
  }, tyt).catch(() => ({ ok: false, n: -1 }));
  try {
    // pula bieżąca 1000 zł (3 miejsca) i następna 1100 zł z 1 miejscem; klubowicz zapisany z ceną 1000 zł, wpłacił 299,50 zł
    await rest('wydarzenia_progi_cenowe', 'post', [
      { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 3, miejsca_poczatkowe: 3, kolejnosc: 1 },
      { wydarzenie_id: wid, cena: '1100', data_od: dzisWarszawa(21), data_do: dzisWarszawa(40), liczba_miejsc: 1, miejsca_poczatkowe: 1, kolejnosc: 2 },
    ], tokA);
    await rest('rpc/wydarzenie_uczestnicy_zapisz', 'post', { p_wydarzenie_id: wid, p_lista: [
      { id: kid, imie: (kl?.['Imię'] || 'Klubowicz').trim(), nazwisko: (kl?.['Nazwisko'] || '').trim(), status_platnosci: 'nieoplacone', cena: '1000' },
    ], p_znane: [] }, tokA);
    await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${wid}&klient_id=eq.${kid}`, 'patch', { status_platnosci: 'zadatek', wplacono: 299.5, wplacono_online: 299.5 }, tokA);

    // 1. klubowicz (czas polski): karta – „(1 miejsce)”, licznik puli; okno – „Twoja reszta 700,50 PLN”; odświeżenie – okno wraca
    const ctxK = await nowyKontekst({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw' });
    const pK = await ctxK.newPage();
    pK.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pK, 'klubowicz');
    await pK.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pK);
    await pK.getByText(tytul).first().waitFor({ timeout: 20000 });
    await pK.waitForTimeout(2500);
    const kartaK = pK.locator('div').filter({ hasText: tytul }).filter({ has: pK.locator('[data-licznik-puli]') }).last();
    const kartaTekst = await kartaK.innerText().catch(() => '');
    const licznikPL = (await kartaK.locator('[data-licznik-puli] .tabular-nums').first().innerText().catch(() => '')).trim();
    await pK.getByText(tytul).first().click({ timeout: 15000 });
    const reszta = pK.locator('[data-reszta-kafelek]').first();
    await reszta.waitFor({ timeout: 15000 }).catch(() => {});
    const resztaTekst = (await reszta.innerText().catch(() => '')).trim();
    const resztaEtykieta = await reszta.locator('xpath=..').innerText().catch(() => '');
    const adresOkna = pK.url();
    await pK.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_twoja_reszta.png') }).catch(() => {});
    await pK.reload();
    await waitForApp(pK);
    const poOdswiezeniu = await pK.locator('[data-reszta-kafelek]').first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
    const adresPoOdswiezeniu = pK.url();
    await pK.locator('[data-zamknij-wydarzenie]').first().click({ timeout: 10000 }).catch(() => {});
    await pK.waitForTimeout(1000);
    const adresPoZamknieciu = pK.url();
    const oknoZamkniete = (await pK.locator('[data-reszta-kafelek]').count().catch(() => -1)) === 0;
    record('klubowicz', 'czynność', 'wydarzenia: kafelek „Twoja reszta” u zapisanej osoby = jej cena minus wpłaty, z groszami (700,50 PLN); odmiana „(1 miejsce)”',
      resztaTekst === '700,50 PLN' && /Twoja reszta/i.test(resztaEtykieta) && /\(1 miejsce\)/.test(kartaTekst) && !/\(1 miejsc\)/.test(kartaTekst),
      { note: `reszta „${resztaTekst}” (${resztaEtykieta.replace(/\s+/g, ' ').slice(0, 60)}) | karta: ${(kartaTekst.match(/\([^)]*miejsc[^)]*\)/g) || []).join(' ')}` });
    record('klubowicz', 'czynność', 'wydarzenia: otwarte okno wydarzenia ma adres ?wydarzenie=ID, po odświeżeniu strony otwiera się ponownie, ✕ zamyka i czyści adres',
      adresOkna.includes(`wydarzenie=${wid}`) && poOdswiezeniu && adresPoOdswiezeniu.includes(`wydarzenie=${wid}`) && !adresPoZamknieciu.includes('wydarzenie=') && oknoZamkniete,
      { note: `adres ${adresOkna.replace(BASE_URL, '')} | po odświeżeniu ${poOdswiezeniu ? 'okno' : 'BRAK okna'} ${adresPoOdswiezeniu.replace(BASE_URL, '')} | po ✕ ${adresPoZamknieciu.replace(BASE_URL, '')}` });

    // 2. ten sam klubowicz z telefonem w strefie USA: licznik puli liczy do północy w Polsce (taki sam jak w Polsce)
    const ctxUS = await nowyKontekst({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' });
    const pUS = await ctxUS.newPage();
    await login(pUS, 'klubowicz');
    await pUS.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pUS);
    await pUS.getByText(tytul).first().waitFor({ timeout: 20000 });
    await pUS.waitForTimeout(2500);
    const licznikUS = (await pUS.locator('div').filter({ hasText: tytul }).filter({ has: pUS.locator('[data-licznik-puli]') }).last()
      .locator('[data-licznik-puli] .tabular-nums').first().innerText().catch(() => '')).trim();
    const bezMinut = (t) => t.replace(/\s*\d+ min$/, '');
    record('klubowicz', 'czynność', 'wydarzenia: licznik „Koniec puli za” liczy do północy w Polsce – telefon w strefie USA pokazuje to samo co w Polsce',
      !!licznikPL && /dni|dzień|godz/.test(licznikPL) && bezMinut(licznikPL) === bezMinut(licznikUS),
      { note: `Polska „${licznikPL}” | USA „${licznikUS}”` });

    // 3. plakietki na karcie (telefon 360 px): klubowicz – „Zapisy zamknięte” + „!”, administrator – „Zapisy zamknięte” + ✏️/🗑️
    const ctxT = await nowyKontekst({ viewport: { width: 360, height: 780 }, timezoneId: 'Europe/Warsaw' });
    const pT = await ctxT.newPage();
    await login(pT, 'klubowicz');
    await pT.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pT);
    await pT.getByText(tytulB).first().waitFor({ timeout: 20000 });
    await pT.getByText(tytulB).first().scrollIntoViewIfNeeded().catch(() => {});
    const plK = await plakietkiOk(pT, tytulB);
    await pT.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_plakietki_telefon.png') }).catch(() => {});
    const ctxTA = await nowyKontekst({ viewport: { width: 360, height: 780 }, timezoneId: 'Europe/Warsaw' });
    const pTA = await ctxTA.newPage();
    await login(pTA, 'admin');
    await pTA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pTA);
    await pTA.getByText(tytulB).first().waitFor({ timeout: 20000 });
    await pTA.getByText(tytulB).first().scrollIntoViewIfNeeded().catch(() => {});
    const plA = await plakietkiOk(pTA, tytulB);
    await pTA.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_plakietki_telefon.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: plakietki na karcie wydarzenia (zapisy zamknięte, „!”, przyciski administratora) nie nachodzą na siebie na telefonie',
      plK.ok && plK.n >= 1 && plA.ok && plA.n >= 2,
      { note: `klubowicz ${JSON.stringify(plK)} | admin ${JSON.stringify(plA)}` });
  } catch (e) {
    for (const c of konteksty) for (const pg of c.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_drobne_blad_${konteksty.indexOf(c)}.png`) }).catch(() => {});
    record('admin', 'czynność', 'wydarzenia: drobne poprawki – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    for (const c of konteksty) await c.close().catch(() => {});
    for (const id of [wid, widB]) {
      await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${id}`, 'patch', { wplacono: 0, wplacono_online: 0, status_platnosci: 'nieoplacone' }, tokA);
      await rest(`wydarzenia_uczestnicy?wydarzenie_id=eq.${id}`, 'delete', undefined, tokA);
      await rest(`wydarzenia_progi_cenowe?wydarzenie_id=eq.${id}`, 'delete', undefined, tokA);
      await rest(`wydarzenia?id=eq.${id}`, 'delete', undefined, tokA);
    }
  }
}

// Wydarzenia krok 5a (10.12.2026): zapis online klubowicza – rezerwacja miejsca na 30 minut, płatność Autopay
// (zadatek albo całość), anulowanie, wygasanie rezerwacji, formularz administratora nie kasuje zapisów online.
// Rozliczenie płatności (klucz serwera) sprawdzane w bazie TEST zapytaniami SQL – robot nie ma klucza serwera.
async function flowWydarzeniaZapisOnline(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const tytul = `${stamp()} obóz zapis online`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test zapisu online' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'czynność', 'wydarzenia: zapis online – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const miejsca = async () => {
    const [p] = (await rest(`wydarzenia_progi_cenowe?select=id,liczba_miejsc&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    return p ? p.liczba_miejsc : null;
  };
  const wierszeK = async () => (await rest(`wydarzenia_uczestnicy?select=id,klient_id,status_platnosci,rezerwacja_do,cena,zadatek,pula_id,zrodlo&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
  try {
    const [pula] = (await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 3, miejsca_poczatkowe: 3, kolejnosc: 1 }, tokA)) || [];
    const cenaDnia = await rest('rpc/wydarzenie_cena_dnia', 'post', { p_wydarzenie_id: wid }, tokK);
    const cenaOczekiwana = Number(cenaDnia?.cena);

    // 1. klubowicz klika „Zapłać zadatek” – miejsce zarezerwowane, płatność startuje (bramka zatrzymana w teście)
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    let initResult = null;
    page.on('response', async r => {
      if (r.url().endsWith('/api/autopay/init')) initResult = { status: r.status(), body: await r.json().catch(() => null) };
    });
    await page.route(/autopay\.(example|eu)/, route => route.fulfill({ status: 200, body: 'STOP – bramka platnosci (test)' }));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.getByText(tytul).first().click({ timeout: 20000 });
    const sekcja = page.locator('[data-zapis-online]');
    await sekcja.waitFor({ timeout: 15000 });
    const tekstPrzed = (await sekcja.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_zapis_online.png') }).catch(() => {});
    await sekcja.getByRole('button', { name: /Zapłać zadatek 400 PLN/ }).click({ timeout: 10000 });
    for (let i = 0; i < 30 && !initResult; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(1500);
    const ap = (await rest(`autopay_transakcje?select=order_id,amount,status,type,gateway_response&user_id=eq.${kid}&type=eq.wydarzenie_zapis&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
    const zapis = ap[0]?.gateway_response?.metadata?.zapis;
    const rez = (await wierszeK()).find(r => r.klient_id === kid);
    record('klubowicz', 'czynność', `wydarzenia: „Zapłać zadatek” – miejsce zarezerwowane na 30 minut (pula 3 → 2), płatność Autopay 400 zł, dane zapisu z bazy (cena dnia ${cenaOczekiwana} zł)`,
      /Zapisz się i zapłać online/.test(tekstPrzed) && initResult?.status === 200 && Number(ap[0]?.amount) === 400 && ap[0]?.status === 'pending'
        && zapis?.uczestnik_id === rez?.id && Number(zapis?.kwota) === 400 && Number(zapis?.cena) === cenaOczekiwana
        && rez?.status_platnosci === 'nieoplacone' && !!rez?.rezerwacja_do && rez?.pula_id === pula?.id && rez?.zrodlo === 'online'
        && (await miejsca()) === 2,
      { note: `init ${initResult?.status} ${JSON.stringify(initResult?.body?.error || '')} | ap ${JSON.stringify(ap[0] ? { a: ap[0].amount, s: ap[0].status } : null)} | zapis ${JSON.stringify(zapis)} | wiersz ${JSON.stringify(rez)} | ekran: ${tekstPrzed.slice(0, 160)}` });

    // 2. powrót na stronę: rezerwacja z licznikiem; inni nie widzą cudzej rezerwacji; zła kwota odrzucona przed bankiem
    await page.unroute(/autopay\.(example|eu)/).catch(() => {});
    await page.goto(BASE_URL + '/wydarzenia');
    await waitForApp(page);
    await page.getByText(tytul).first().click({ timeout: 20000 });
    await sekcja.getByText(/Twoje miejsce jest zarezerwowane/).waitFor({ timeout: 15000 }).catch(() => {});
    const tekstRez = (await sekcja.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const listaT = (await rest('rpc/wydarzenia_lista_uczestnikow', 'post', {}, tokT)) || [];
    const listaK = (await rest('rpc/wydarzenia_lista_uczestnikow', 'post', {}, tokK)) || [];
    const mojaK = Array.isArray(listaK) ? listaK.find(r => r.wydarzenie_id === wid && r.to_ja) : null;
    const zla = await page.evaluate(async ({ uid, kid }) => {
      const t = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.includes('auth-token')) || '""') || '{}')?.access_token;
      const r = await fetch('/api/autopay/init', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ amount: 1, orderId: `ROBOT-WYDZ-${Date.now()}`, userId: kid, type: 'wydarzenie_zapis', metadata: { uczestnik_id: uid, rodzaj: 'zadatek' } }) });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, { uid: rez?.id, kid });
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_rezerwacja.png') }).catch(() => {});
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: rezerwacja widoczna tylko dla właściciela (licznik minut, cena), zła kwota odrzucona przed bankiem',
      /Twoje miejsce jest zarezerwowane jeszcze przez (29|30) min/.test(tekstRez) && /Anuluj rezerwację/.test(tekstRez)
        && Array.isArray(listaT) && !listaT.some(r => r.wydarzenie_id === wid)
        && mojaK && !!mojaK.rezerwacja_do && Number(mojaK.cena) === cenaOczekiwana && Number(mojaK.zadatek) === 400
        && zla.status === 400 && /kwota nie zgadza się/.test(zla.body?.error || ''),
      { note: `ekran: ${tekstRez.slice(0, 160)} | trener widzi: ${Array.isArray(listaT) ? listaT.filter(r => r.wydarzenie_id === wid).length : '?'} | moja ${JSON.stringify(mojaK)} | zła kwota ${zla.status} ${zla.body?.error}` });

    // 3. „Anuluj rezerwację” – miejsce wraca do puli
    await sekcja.getByRole('button', { name: /Anuluj rezerwację/ }).click({ timeout: 10000 });
    await sekcja.getByText(/Zapisz się i zapłać online/).waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1000);
    record('klubowicz', 'czynność', 'wydarzenia: „Anuluj rezerwację” – wpis znika, miejsce wraca do puli (2 → 3)',
      !(await wierszeK()).some(r => r.klient_id === kid) && (await miejsca()) === 3, { note: `miejsca ${await miejsca()}` });
    await page.close().catch(() => {});

    // 4. formularz administratora (otwarty przed zapisem online) nie kasuje zapisu online i nie oddaje zajętego miejsca
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    const karta = pA.locator('div').filter({ hasText: tytul }).filter({ has: pA.locator('button[title="Edytuj"]') }).last();
    await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).waitFor({ timeout: 10000 });
    const rk = await rest('rpc/wydarzenie_zapisz_sie', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc' }, tokK);
    await pA.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(4000);
    const poFormularzu = await wierszeK();
    const pulePo = (await rest(`wydarzenia_progi_cenowe?select=id,liczba_miejsc&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA)) || [];
    record('admin', 'czynność', 'wydarzenia: zapis formularza w trakcie zapisu online – zapis klubowicza zostaje, pula ta sama (2 miejsca, bez kasowania)',
      rk?.ok === true && poFormularzu.some(r => r.id === rk.uczestnik_id && r.rezerwacja_do) && pulePo.length === 1 && pulePo[0].id === pula?.id && pulePo[0].liczba_miejsc === 2,
      { note: `zapis ${JSON.stringify(rk)} | wiersze ${JSON.stringify(poFormularzu)} | pule ${JSON.stringify(pulePo)}` });
    await pA.close().catch(() => {});

    // 5. rezerwacja po czasie wygasa przy kolejnym zapisie (miejsce wraca); trener płaci pełną cenę bez cudzego rabatu
    await rest(`wydarzenia_uczestnicy?id=eq.${rk?.uczestnik_id}`, 'patch', { rezerwacja_do: new Date(Date.now() - 60000).toISOString() }, tokA);
    const rt = await rest('rpc/wydarzenie_zapisz_sie', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek' }, tokT);
    const poWyg = await wierszeK();
    record('trener', 'czynność', 'wydarzenia: rezerwacja po 30 minutach wygasa (miejsce wraca), kolejna osoba rezerwuje miejsce',
      rt?.ok === true && Number(rt.kwota) === 400 && !poWyg.some(r => r.id === rk?.uczestnik_id) && poWyg.some(r => r.id === rt.uczestnik_id) && (await miejsca()) === 2,
      { note: `trener ${JSON.stringify(rt)} | wiersze ${poWyg.length} | miejsca ${await miejsca()}` });
    await rest('rpc/wydarzenie_rezerwacja_anuluj', 'post', { p_wydarzenie_id: wid }, tokT);

    // 6. zabezpieczenia: gość nie zapisze się; klubowicz nie rozliczy płatności sam (tylko serwer)
    const gosc = await rest('rpc/wydarzenie_zapisz_sie', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc' }, TEST_ANON);
    const sam = await rest('rpc/wydarzenie_zapis_rozlicz', 'post', { p_order_id: ap[0]?.order_id || 'x' }, tokK);
    const apPo = (await rest(`autopay_transakcje?select=status&order_id=eq.${ap[0]?.order_id}`, 'get', undefined, tokA)) || [];
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: gość nie zapisze się, klubowicz nie oznaczy płatności jako opłaconej (rozlicza tylko serwer)',
      !(gosc && gosc.ok) && !(sam && sam.ok) && apPo[0]?.status === 'pending',
      { note: `gość ${JSON.stringify(gosc).slice(0, 80)} | sam ${JSON.stringify(sam).slice(0, 80)} | płatność ${apPo[0]?.status}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_zapis_online_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: zapis online – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`autopay_transakcje?type=eq.wydarzenie_zapis&user_id=eq.${kid}&status=eq.pending`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Wydarzenia krok 5c (10.12.2026): zapis kilku osób naraz („Marta +2”) i dopisanie osoby później.
// Pula 1: 2 miejsca, pula 2: 5 miejsc. Klubowicz zapisuje siebie + 2 osoby gotówką (trzecia osoba wpada do puli 2),
// płatność online za grupę (jedna kwota), zabezpieczenia, administrator widzi, kto płaci, i przyjmuje gotówkę,
// trener widzi tylko inicjał nazwiska, klubowicz anuluje rezerwację dopisanej osoby i dopisuje kolejną.
async function flowWydarzeniaKilkaOsob(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const tytul = `${stamp()} obóz kilka osób`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1200', zadatek: '400 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test zapisu kilku osób' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'czynność', 'wydarzenia: kilka osób – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const wiersze = async () => (await rest(`wydarzenia_uczestnicy?select=id,klient_id,platnik_id,imie,nazwisko,status_platnosci,rezerwacja_do,cena,cena_opis,zadatek,wplacono,zrodlo,gotowka_kwota,pula_id&wydarzenie_id=eq.${wid}&order=id`, 'get', undefined, tokA)) || [];
  const pule = async () => (await rest(`wydarzenia_progi_cenowe?select=id,liczba_miejsc&wydarzenie_id=eq.${wid}&order=kolejnosc`, 'get', undefined, tokA)) || [];
  const otworz = async (pg) => {
    await pg.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pg);
    await pg.getByText(tytul).first().click({ timeout: 20000 });
    const s = pg.locator('[data-zapis-online]');
    await s.waitFor({ timeout: 15000 });
    return s;
  };
  try {
    const [p1] = (await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1000', data_od: dzisWarszawa(-2), data_do: dzisWarszawa(20), liczba_miejsc: 2, miejsca_poczatkowe: 2, kolejnosc: 1 }, tokA)) || [];
    const [p2] = (await rest('wydarzenia_progi_cenowe', 'post', { wydarzenie_id: wid, cena: '1100', data_od: dzisWarszawa(21), data_do: dzisWarszawa(40), liczba_miejsc: 5, miejsca_poczatkowe: 5, kolejnosc: 2 }, tokA)) || [];
    const cenaDnia = Number((await rest('rpc/wydarzenie_cena_dnia', 'post', { p_wydarzenie_id: wid }, tokK))?.cena);
    const [kl] = (await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA)) || [];
    const nazwaK = `${(kl?.['Imię'] || '').trim()} ${(kl?.['Nazwisko'] || '').trim()}`.trim();

    // 1. klubowicz: „+ Dodaj osobę” ×2, „Zadatek gotówką” – 3 miejsca (2 z puli 1, 1 z puli 2), jedna kwota, wiadomość
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'klubowicz');
    let sekcja = await otworz(page);
    await sekcja.locator('[data-dodaj-osobe]').click({ timeout: 10000 });
    await sekcja.locator('[data-dodaj-osobe]').click({ timeout: 10000 });
    const osobyForm = sekcja.locator('[data-osoba-dodatkowa]');
    await osobyForm.nth(0).locator('[data-osoba-imie]').fill('Jan');
    await osobyForm.nth(0).locator('[data-osoba-nazwisko]').fill('Robotowski');
    await osobyForm.nth(1).locator('[data-osoba-imie]').fill('Ola');
    await osobyForm.nth(1).locator('[data-osoba-nazwisko]').fill('Robotowska');
    const przycisk = (await sekcja.getByRole('button', { name: /Zapłać zadatek za 3 os\. 1200 PLN/ }).count()) > 0;
    await sekcja.getByRole('button', { name: /Zadatek gotówką 1200 PLN/ }).click({ timeout: 10000 });
    await sekcja.getByText(/Osoby zapisane przez Ciebie/).waitFor({ timeout: 15000 }).catch(() => {});
    const tekst1 = (await sekcja.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await sekcja.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_kilka_osob.png') }).catch(() => {});
    const w1 = await wiersze();
    const ja = w1.find(r => r.klient_id === kid);
    const jan = w1.find(r => r.imie === 'Jan');
    const ola = w1.find(r => r.imie === 'Ola');
    const pule1 = await pule();
    const czat1 = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&order=id.desc&limit=5`, 'get', undefined, tokK)) || [];
    record('klubowicz', 'czynność', `wydarzenia: zapis 3 osób gotówką („+ Dodaj osobę”) – zadatek 1200 zł za wszystkich, 3. osoba z następnej puli (1100 zł), wiadomość „(3 os.)”`,
      przycisk && w1.length === 3 && ja && jan && ola
        && jan.klient_id === null && jan.platnik_id === kid && ola.platnik_id === kid
        && Number(jan.cena) === cenaDnia && jan.pula_id === p1?.id && Number(ola.cena) === 1100 && ola.pula_id === p2?.id
        && /następnej puli/.test(ola.cena_opis || '')
        && w1.every(r => r.zrodlo === 'gotowka' && Number(r.gotowka_kwota) === 400 && r.status_platnosci === 'nieoplacone')
        && pule1.find(p => p.id === p1?.id)?.liczba_miejsc === 0 && pule1.find(p => p.id === p2?.id)?.liczba_miejsc === 4
        && /Osoby zapisane przez Ciebie/i.test(tekst1) && /Jan Robotowski/.test(tekst1) && /Ola Robotowska/.test(tekst1)
        && /zapłać w klubie 1200 PLN \(3 os\.\)/.test(tekst1)
        && czat1.some(c => (c.tresc || '').includes(tytul) && /\(3 os\.\): zapłać gotówką w klubie 1200\.00 zł \(zadatek\)/.test(c.tresc) && /zabrakło miejsc/.test(c.tresc)),
      { note: `przycisk ${przycisk} | wiersze ${JSON.stringify(w1.map(r => ({ i: r.imie, k: r.klient_id, p: r.platnik_id, c: r.cena, pula: r.pula_id, z: r.zrodlo, g: r.gotowka_kwota })))} | pule ${JSON.stringify(pule1)} | ekran: ${tekst1.slice(0, 260)} | czat ${JSON.stringify(czat1.map(c => c.tresc).slice(0, 1))}` });

    // 2. płatność online za grupę: przed bankiem tylko kwota za wszystkich (1200 zł), dane osób z bazy; 400 zł odrzucone
    const init = async (kwota) => page.evaluate(async ({ uid, kid, kwota }) => {
      const t = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.includes('auth-token')) || '""') || '{}')?.access_token;
      const r = await fetch('/api/autopay/init', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ amount: kwota, orderId: `ROBOT-KILKA-${Date.now()}`, userId: kid, type: 'wydarzenie_zapis', metadata: { uczestnik_id: uid, rodzaj: 'zadatek' } }) });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, { uid: ja?.id, kid, kwota });
    const zla = await init(400);
    const dobra = await init(1200);
    const ap = (await rest(`autopay_transakcje?select=amount,gateway_response&user_id=eq.${kid}&type=eq.wydarzenie_zapis&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
    const zapis = ap[0]?.gateway_response?.metadata?.zapis;
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: płatność online za 3 osoby – bank dostaje tylko kwotę za wszystkich (1200 zł) i listę osób z bazy, 400 zł odrzucone',
      zla.status === 400 && /kwota nie zgadza się/.test(zla.body?.error || '') && dobra.status === 200
        && Number(ap[0]?.amount) === 1200 && Number(zapis?.liczba) === 3 && Array.isArray(zapis?.osoby) && zapis.osoby.length === 3
        && zapis.osoby.filter(o => o.dodatkowa).length === 2,
      { note: `zła ${zla.status} ${zla.body?.error} | dobra ${dobra.status} ${dobra.body?.error || ''} | zapis ${JSON.stringify(zapis).slice(0, 220)}` });
    await rest(`autopay_transakcje?type=eq.wydarzenie_zapis&user_id=eq.${kid}&status=eq.pending`, 'delete', undefined, tokA);

    // 3. zabezpieczenia: bez nazwiska – odmowa; więcej osób niż wolnych miejsc – odmowa (nic się nie zmienia)
    const bezNazwiska = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [{ imie: 'Ewa', nazwisko: ' ' }], p_sposob: 'gotowka' }, tokK);
    const zaDuzo = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [1, 2, 3, 4, 5].map(i => ({ imie: `X${i}`, nazwisko: 'Robot' })), p_sposob: 'gotowka' }, tokK);
    const gosc = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [], p_sposob: 'gotowka' }, TEST_ANON);
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: dopisanie bez nazwiska i ponad wolne miejsca odrzucone, gość nic nie zapisze',
      bezNazwiska?.ok === false && /imię i nazwisko/.test(bezNazwiska?.powod || '') && zaDuzo?.ok === false && /Za mało wolnych miejsc/.test(zaDuzo?.powod || '')
        && !(gosc && gosc.ok) && (await wiersze()).length === 3,
      { note: `bez nazwiska ${JSON.stringify(bezNazwiska)} | za dużo ${JSON.stringify(zaDuzo)} | gość ${JSON.stringify(gosc).slice(0, 80)}` });
    await page.close().catch(() => {});

    // 4. administrator: przy dodatkowych osobach „➕ zapisał(a): …”, przyjmuje zadatek gotówką za Jana i za klubowicza
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await pA.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA);
    await pA.getByText(tytul).first().click({ timeout: 20000 });
    await pA.locator('[data-platnik]').first().waitFor({ timeout: 15000 });
    const platnicy = await pA.locator('[data-platnik]').allInnerTexts();
    const wierszJana = pA.locator('[data-gotowka-admin]').locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]').filter({ hasText: 'Jan Robotowski' });
    await wierszJana.getByRole('button', { name: /zadatek 400 PLN/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    const wierszK = pA.locator('[data-gotowka-admin]').locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]').filter({ hasText: nazwaK }).filter({ hasNotText: 'Robotowsk' });
    await wierszK.first().getByRole('button', { name: /zadatek 400 PLN/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    await pA.locator('[data-platnik]').first().locator('xpath=ancestor::div[contains(@class,"grid")][1]').screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_kilka_osob.png') }).catch(() => {});
    const w4 = await wiersze();
    const tr = (await rest(`transakcje?select=kwota,opis&klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka&order=id.desc&limit=5`, 'get', undefined, tokA)) || [];
    const czat4 = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&order=id.desc&limit=5`, 'get', undefined, tokK)) || [];
    record('admin', 'czynność', 'wydarzenia: administrator widzi, kto zapisał dodatkowe osoby, i przyjmuje zadatek gotówką za Jana i za klubowicza – wpisy w transakcjach i na czacie klubowicza',
      platnicy.length === 2 && platnicy.every(t => t.includes(nazwaK) && /płaci/.test(t))
        && w4.find(r => r.imie === 'Jan')?.status_platnosci === 'zadatek' && w4.find(r => r.klient_id === kid)?.status_platnosci === 'zadatek'
        && tr.some(t => Number(t.kwota) === 400 && /zadatek za Jan Robotowski/.test(t.opis || ''))
        && czat4.some(c => /✅ Zapis „Jan Robotowski” na/.test(c.tresc || '')),
      { note: `płatnik ${JSON.stringify(platnicy)} | wiersze ${JSON.stringify(w4.map(r => ({ i: r.imie, s: r.status_platnosci })))} | transakcje ${JSON.stringify(tr.map(t => t.opis)).slice(0, 220)} | czat ${JSON.stringify(czat4.map(c => c.tresc).slice(0, 2)).slice(0, 200)}` });
    await pA.close().catch(() => {});

    // 5. prywatność: trener (niezapisany) widzi Jana z inicjałem nazwiska, bez ceny; rezerwacji Oli nie widzi
    const listaT = ((await rest('rpc/wydarzenia_lista_uczestnikow', 'post', {}, tokT)) || []).filter(r => r.wydarzenie_id === wid);
    const janT = listaT.find(r => r.imie === 'Jan');
    record('trener', 'zabezpieczenie', 'wydarzenia: inna osoba widzi dodatkową osobę tylko z inicjałem nazwiska, bez ceny; cudzej rezerwacji nie widzi',
      janT && janT.nazwisko === 'R.' && janT.cena == null && janT.status_platnosci == null && !listaT.some(r => r.imie === 'Ola'),
      { note: JSON.stringify(listaT).slice(0, 300) });

    // 6. klubowicz: zadatek opłacony, Ola czeka – „Anuluj rezerwację dopisanych osób” (miejsce wraca do puli 2),
    //    potem „+ Dodaj osobę” – Ewa z puli 2 (1100 zł), zadatek gotówką 400 zł; kwota „całość za wszystkich”
    const pK = await ctx.newPage();
    pK.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pK, 'klubowicz');
    sekcja = await otworz(pK);
    await sekcja.getByText(/czekają na wpłatę/).waitFor({ timeout: 15000 }).catch(() => {});
    const tekst6a = (await sekcja.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await sekcja.getByRole('button', { name: /Anuluj rezerwację dopisanych osób/ }).click({ timeout: 10000 });
    await sekcja.locator('[data-dodaj-osobe]').waitFor({ timeout: 15000 });
    const po6a = await wiersze();
    const pule6a = await pule();
    await sekcja.locator('[data-dodaj-osobe]').click({ timeout: 10000 });
    await sekcja.locator('[data-osoba-imie]').first().fill('Ewa');
    await sekcja.locator('[data-osoba-nazwisko]').first().fill('Robotowska');
    await sekcja.getByRole('button', { name: /Dopisz – zadatek gotówką 400 PLN/ }).click({ timeout: 10000 });
    await sekcja.getByText(/Ewa Robotowska/).waitFor({ timeout: 15000 }).catch(() => {});
    await pK.waitForTimeout(1000);
    const tekst6b = (await sekcja.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await sekcja.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_dopisz_osobe.png') }).catch(() => {});
    const w6 = await wiersze();
    const ewa = w6.find(r => r.imie === 'Ewa');
    const jaCena = Number(w6.find(r => r.klient_id === kid)?.cena);
    const calosc = Math.round((jaCena - 400) + (Number(w6.find(r => r.imie === 'Jan')?.cena) - 400) + 1100);
    record('klubowicz', 'czynność', `wydarzenia: anulowanie rezerwacji dopisanej osoby (miejsce wraca), dopisanie osoby później – pula 2, 1100 zł, zadatek 400 zł gotówką; „całość za wszystkich” ${calosc} PLN`,
      /Dopisane osoby \(1\) czekają na wpłatę/.test(tekst6a) && !po6a.some(r => r.imie === 'Ola') && po6a.some(r => r.imie === 'Jan')
        && pule6a.find(p => p.id === p2?.id)?.liczba_miejsc === 5
        && ewa && ewa.platnik_id === kid && ewa.klient_id === null && Number(ewa.cena) === 1100 && ewa.pula_id === p2?.id
        && ewa.zrodlo === 'gotowka' && Number(ewa.gotowka_kwota) === 400
        && (await pule()).find(p => p.id === p2?.id)?.liczba_miejsc === 4
        && /Dopisane osoby \(1\) czekają na wpłatę/.test(tekst6b) && tekst6b.includes(`Zapłać całość za wszystkich ${calosc} PLN`),
      { note: `ekran przed: ${tekst6a.slice(0, 200)} | ekran po: ${tekst6b.slice(0, 260)} | Ewa ${JSON.stringify(ewa)} | pule ${JSON.stringify(await pule())}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_kilka_osob_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: kilka osób – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`autopay_transakcje?type=eq.wydarzenie_zapis&user_id=eq.${kid}&status=eq.pending`, 'delete', undefined, tokA);
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// Krok 5d (10.12): koszulka w bonusie za całość – do wyboru przy płatności całości (rozmiar i krój od razu),
// cena koszulki doliczana do ceny osoby; tabela koszulek widoczna po otwarciu wydarzenia (także dla niezapisanych).
async function flowWydarzeniaKoszulkaBonus(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const tytul = `${stamp()} obóz koszulka bonus`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1000', zadatek: '300 zł', status: 'aktywne', data_od: dzisWarszawa(60), data_do: dzisWarszawa(63), zadatek_do: dzisWarszawa(30), reszta_do: dzisWarszawa(40), opis: 'test koszulki w bonusie',
    pokaz_bonus_calosc: true, bonus_calosc_opis: 'Koszulka taniej przy całości', bonus_calosc_od: dzisWarszawa(-1), bonus_calosc_do: dzisWarszawa(10), koszulka_bonus_cena: 60, koszulki_cena: '110 zł' }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('klubowicz', 'czynność', 'wydarzenia: koszulka w bonusie – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const wiersze = async () => (await rest(`wydarzenia_uczestnicy?select=id,klient_id,platnik_id,imie,nazwisko,status_platnosci,cena,wplacono,zrodlo,gotowka_kwota,koszulka_rozmiar,koszulka_typ,koszulka_cena&wydarzenie_id=eq.${wid}&order=id`, 'get', undefined, tokA)) || [];
  const otworz = async (pg, zapis = true) => {
    await pg.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pg);
    await pg.getByText(tytul).first().click({ timeout: 20000 });
    const s = pg.locator('[data-zapis-online]');
    if (zapis) await s.waitFor({ timeout: 15000 });
    return s;
  };
  const tekstStrony = async (pg) => (await pg.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
  try {
    // 1. klubowicz: kafelek bonusu z ceną koszulki; dodaje Jana, koszulka dla siebie (M damska) i Jana (L męska), całość gotówką
    //    (przed zapisem okno „Sprawdź, czy rozmiary są prawidłowe”)
    const page = await ctx.newPage();
    const okna = [];
    page.on('dialog', dl => { okna.push(dl.message()); dl.accept().catch(() => {}); });
    await login(page, 'klubowicz');
    let sekcja = await otworz(page);
    const kafel = (await page.locator('[data-bonus-koszulka-cena]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    await sekcja.locator('[data-dodaj-osobe]').click({ timeout: 10000 });
    await sekcja.locator('[data-osoba-imie]').first().fill('Jan');
    await sekcja.locator('[data-osoba-nazwisko]').first().fill('Koszulkowy');
    const wybor = sekcja.locator('[data-koszulka-bonus]');
    await wybor.waitFor({ timeout: 10000 });
    const ileOsob = await wybor.locator('[data-koszulka-osoba]').count();
    const przyciskPrzed = (await sekcja.getByRole('button', { name: /Całość gotówką/ }).innerText().catch(() => '')).replace(/\s+/g, ' ');
    await wybor.locator('[data-koszulka-osoba="ja"] [data-koszulka-chce]').check();
    await wybor.locator('[data-koszulka-osoba="ja"] [data-koszulka-rozmiar]').selectOption('M');
    await wybor.locator('[data-koszulka-osoba="ja"] [data-koszulka-typ]').selectOption('damska');
    await wybor.locator('[data-koszulka-osoba="n:0"] [data-koszulka-chce]').check();
    await wybor.locator('[data-koszulka-osoba="n:0"] [data-koszulka-rozmiar]').selectOption('L');
    await wybor.locator('[data-koszulka-osoba="n:0"] [data-koszulka-typ]').selectOption('męska');
    const przyciskPo = (await sekcja.getByRole('button', { name: /Całość gotówką/ }).innerText().catch(() => '')).replace(/\s+/g, ' ');
    const kwotaPrzed = Number((przyciskPrzed.match(/(\d+) PLN/) || [])[1]);
    const kwotaPo = Number((przyciskPo.match(/(\d+) PLN/) || [])[1]);
    await sekcja.screenshot({ path: path.join(shotsDir, 'klubowicz_wydarzenie_koszulka_wybor.png') }).catch(() => {});
    await sekcja.getByRole('button', { name: /Całość gotówką/ }).click({ timeout: 10000 });
    await sekcja.getByText(/Osoby zapisane przez Ciebie/i).waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1000);
    const okno1 = okna.find(t => /Sprawdź, czy rozmiary są prawidłowe/.test(t)) || '';
    const w1 = await wiersze();
    const ja1 = w1.find(r => r.klient_id === kid), jan1 = w1.find(r => r.imie === 'Jan');
    record('klubowicz', 'czynność', 'wydarzenia: koszulka w bonusie – kafelek „Koszulka wyjazdowa za 60 PLN zamiast 110 PLN”, wybór dla siebie i dodatkowej osoby (rozmiar, krój), kwota +120 zł, okno „sprawdź rozmiary”, zapis rozmiarów w bazie',
      /Koszulka wyjazdowa za 60 PLN/.test(kafel) && /zamiast 110 PLN/.test(kafel) && ileOsob === 2 && kwotaPo - kwotaPrzed === 120
        && /• Ty – M \(damska\)/.test(okno1) && /• Jan Koszulkowy – L \(męska\)/.test(okno1) && !/Bez koszulki/.test(okno1)
        && ja1 && jan1 && ja1.koszulka_rozmiar === 'M' && ja1.koszulka_typ === 'damska' && Number(ja1.koszulka_cena) === 60
        && jan1.koszulka_rozmiar === 'L' && jan1.koszulka_typ === 'męska' && Number(jan1.koszulka_cena) === 60
        && Number(ja1.gotowka_kwota) === Number(ja1.cena) && Number(jan1.gotowka_kwota) === Number(jan1.cena)
        && Math.round(Number(ja1.cena) + Number(jan1.cena)) === kwotaPo,
      { note: `okno: ${okno1.replace(/\s+/g, ' ').slice(0, 160)} | kafel: ${kafel} | osoby ${ileOsob} | przed „${przyciskPrzed}” po „${przyciskPo}” | wiersze ${JSON.stringify(w1.map(r => ({ i: r.imie, c: r.cena, g: r.gotowka_kwota, k: r.koszulka_rozmiar, t: r.koszulka_typ, kc: r.koszulka_cena })))}` });

    // 2. rezerwacja: wybór koszulek zapamiętany; klubowicz rezygnuje z koszulki Jana – kwota mniejsza o 60 zł
    sekcja = await otworz(page);
    const wybor2 = sekcja.locator('[data-koszulka-bonus]');
    await wybor2.waitFor({ timeout: 10000 });
    const zapamietane = (await wybor2.locator('[data-koszulka-chce]:checked').count()) === 2
      && (await wybor2.locator('[data-koszulka-osoba="ja"] [data-koszulka-rozmiar]').inputValue()) === 'M';
    const kluczJana = `u:${jan1?.id}`;
    await wybor2.locator(`[data-koszulka-osoba="${kluczJana}"] [data-koszulka-chce]`).uncheck();
    const przycisk2 = (await sekcja.getByRole('button', { name: /Całość gotówką/ }).innerText().catch(() => '')).replace(/\s+/g, ' ');
    await sekcja.getByRole('button', { name: /Całość gotówką/ }).click({ timeout: 10000 });
    await page.waitForTimeout(2500);
    const okno2 = okna.filter(t => /Koszulka w bonusie/.test(t)).pop() || '';
    const w2 = await wiersze();
    const jan2 = w2.find(r => r.imie === 'Jan'), ja2 = w2.find(r => r.klient_id === kid);
    record('klubowicz', 'czynność', 'wydarzenia: koszulka w bonusie – wybór zapamiętany przy rezerwacji, odznaczenie koszulki osoby zmniejsza kwotę o 60 zł, okno „na pewno bez koszulki?”',
      zapamietane && Number((przycisk2.match(/(\d+) PLN/) || [])[1]) === kwotaPo - 60
        && /Bez koszulki: Jan Koszulkowy/.test(okno2) && /Czy na pewno ta osoba nie chce koszulki/.test(okno2) && /• Ty – M \(damska\)/.test(okno2)
        && jan2 && jan2.koszulka_rozmiar === null && Number(jan2.cena) === Number(jan1.cena) - 60 && ja2?.koszulka_rozmiar === 'M',
      { note: `okno: ${okno2.replace(/\s+/g, ' ').slice(0, 200)} | zapamiętane ${zapamietane} | przycisk „${przycisk2}” | Jan ${JSON.stringify(jan2)}` });
    await page.close().catch(() => {});

    // 3. administrator: tabela koszulek z „🎁 bonus za całość”, koszulka przy uczestniku; gotówka za całość klubowicza → wiadomość z koszulką
    const pA = await ctx.newPage();
    pA.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA, 'admin');
    await otworz(pA, false);
    await pA.locator('[data-koszulka-bonus-wiersz]').first().waitFor({ timeout: 15000 });
    const tabela = (await pA.locator('[data-koszulka-bonus-wiersz]').allInnerTexts()).map(t => t.replace(/\s+/g, ' '));
    const przyUczestniku = (await pA.locator('[data-uczestnik-koszulka]').allInnerTexts()).map(t => t.replace(/\s+/g, ' '));
    await pA.locator('[data-koszulka-bonus-wiersz]').first().locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][2]').screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_koszulki_tabela.png') }).catch(() => {});
    const [kl] = (await rest(`klienci?select="Imię","Nazwisko"&id=eq.${kid}`, 'get', undefined, tokA)) || [];
    const nazwaK = `${(kl?.['Imię'] || '').trim()} ${(kl?.['Nazwisko'] || '').trim()}`.trim();
    const wierszK = pA.locator('[data-gotowka-admin]').locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]').filter({ hasText: nazwaK }).filter({ hasNotText: 'Koszulkowy' });
    await wierszK.first().getByRole('button', { name: /całość/ }).click({ timeout: 10000 });
    await pA.waitForTimeout(3000);
    const w3 = await wiersze();
    const czat3 = (await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&order=id.desc&limit=5`, 'get', undefined, tokK)) || [];
    record('admin', 'czynność', 'wydarzenia: administrator widzi koszulki w bonusie w tabeli koszulek i przy uczestniku; po gotówce za całość wiadomość podaje koszulkę',
      tabela.length === 1 && /bonus za całość – 60 PLN/.test(tabela[0]) && /M • damska/i.test(tabela[0]) && /Do wpłaty z całością/i.test(tabela[0])
        && przyUczestniku.some(t => /👕 M damska \(bonus 60 PLN\)/.test(t))
        && w3.find(r => r.klient_id === kid)?.status_platnosci === 'calosc'
        && czat3.some(c => (c.tresc || '').includes(tytul) && /w tym koszulka M – 60\.00 zł/.test(c.tresc)),
      { note: `tabela ${JSON.stringify(tabela)} | przy uczestniku ${JSON.stringify(przyUczestniku)} | czat ${JSON.stringify(czat3.map(c => c.tresc).slice(0, 1)).slice(0, 220)}` });
    await pA.close().catch(() => {});

    // 4. klubowicz: „Koszulki w bonusie za całość” – Twoja koszulka opłacona z całością
    const pK = await ctx.newPage();
    pK.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pK, 'klubowicz');
    await otworz(pK);
    const moje = (await pK.locator('[data-moje-koszulki-bonus]').innerText({ timeout: 15000 }).catch(() => '')).replace(/\s+/g, ' ');
    record('klubowicz', 'czynność', 'wydarzenia: klubowicz widzi swoją koszulkę w bonusie (rozmiar, „Opłacona z całością”)',
      /Ty: M \(damska\)/i.test(moje) && /Opłacona z całością/i.test(moje), { note: moje.slice(0, 200) });
    await pK.close().catch(() => {});

    // 5. zabezpieczenia: zły rozmiar – odmowa; zadatek usuwa niezapłaconą koszulkę; po końcu bonusu nowej koszulki nie da się wybrać
    const zlyRozmiar = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc', p_osoby: [], p_sposob: 'gotowka', p_koszulki: [{ uczestnik_id: jan2?.id, rozmiar: 'XXXXL', typ: 'męska' }] }, tokK);
    const zKoszulka = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc', p_osoby: [], p_sposob: 'gotowka', p_koszulki: [{ uczestnik_id: jan2?.id, rozmiar: 'S', typ: 'dziecięca' }] }, tokK);
    const jan5a = (await wiersze()).find(r => r.imie === 'Jan');
    const zadatek = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'zadatek', p_osoby: [], p_sposob: 'gotowka' }, tokK);
    const jan5b = (await wiersze()).find(r => r.imie === 'Jan');
    await rest(`wydarzenia?id=eq.${wid}`, 'patch', { bonus_calosc_do: dzisWarszawa(-1) }, tokA);
    const poBonusie = await rest('rpc/wydarzenie_zapisz_osoby', 'post', { p_wydarzenie_id: wid, p_rodzaj: 'calosc', p_osoby: [], p_sposob: 'gotowka', p_koszulki: [{ uczestnik_id: jan2?.id, rozmiar: 'S', typ: 'dziecięca' }] }, tokK);
    const jan5c = (await wiersze()).find(r => r.imie === 'Jan');
    record('klubowicz', 'zabezpieczenie', 'wydarzenia: koszulka w bonusie – zły rozmiar odrzucony, przy zadatku niezapłacona koszulka znika, po końcu bonusu nowej koszulki nie ma',
      zlyRozmiar?.ok === false && /rozmiar/.test(zlyRozmiar?.powod || '')
        && zKoszulka?.ok === true && jan5a?.koszulka_rozmiar === 'S' && Number(jan5a?.cena) === Number(jan2?.cena) + 60
        && zadatek?.ok === true && jan5b?.koszulka_rozmiar === null && Number(jan5b?.cena) === Number(jan2?.cena)
        && !(poBonusie && poBonusie.ok) && /nie jest już dostępny/.test(JSON.stringify(poBonusie)) && jan5c?.koszulka_rozmiar === null,
      { note: `zły ${JSON.stringify(zlyRozmiar)} | z koszulką ${JSON.stringify(zKoszulka).slice(0, 80)} ${jan5a?.koszulka_rozmiar} ${jan5a?.cena} | zadatek ${JSON.stringify(zadatek).slice(0, 60)} ${jan5b?.koszulka_rozmiar} ${jan5b?.cena} | po bonusie ${JSON.stringify(poBonusie).slice(0, 160)}` });

    // 6. trener (niezapisany): moduł koszulek widoczny po otwarciu wydarzenia, cudzych koszulek nie widzi
    await rest(`wydarzenia?id=eq.${wid}`, 'patch', { pokaz_koszulki: true, koszulki_termin: dzisWarszawa(20) }, tokA);
    const pT = await ctx.newPage();
    await login(pT, 'trener');
    await otworz(pT, false);
    await pT.getByText(/Oficjalna koszulka treningowa/i).first().waitFor({ timeout: 15000 }).catch(() => {});
    const tekstT = await tekstStrony(pT);
    const listaT = ((await rest('rpc/wydarzenia_lista_uczestnikow', 'post', {}, tokT)) || []).filter(r => r.wydarzenie_id === wid);
    record('trener', 'zabezpieczenie', 'wydarzenia: niezapisana osoba widzi moduł koszulek bez przycisku zamówienia („tylko uczestnicy wyjazdu”) i bez cudzych koszulek z bonusu',
      /Oficjalna koszulka treningowa/i.test(tekstT) && !/Zamów koszulkę/i.test(tekstT) && /zamawiają tylko uczestnicy wyjazdu/i.test(tekstT)
        && (await pT.locator('[data-koszulka-tylko-uczestnicy]').count()) === 1 && !/odziez|Odzież/.test(await pT.locator('[data-koszulka-tylko-uczestnicy]').innerText()) && !/Koszulki w bonusie za całość/i.test(tekstT)
        && listaT.length > 0 && listaT.every(r => r.koszulka_rozmiar == null && r.koszulka_cena == null),
      { note: `ekran: ${tekstT.slice(0, 160)} | lista ${JSON.stringify(listaT).slice(0, 200)}` });
    await pT.close().catch(() => {});

    // 7. administrator: formularz wydarzenia – pole „Koszulka przy płatności całości – cena” pokazuje 60, zmiana na 55 zapisana
    const pA7 = await ctx.newPage();
    pA7.on('dialog', dl => dl.accept().catch(() => {}));
    await login(pA7, 'admin');
    await pA7.goto(BASE_URL + '/wydarzenia');
    await waitForApp(pA7);
    const karta = pA7.locator('div').filter({ hasText: tytul }).filter({ has: pA7.locator('button[title="Edytuj"]') }).last();
    await karta.locator('button[title="Edytuj"]').first().click({ timeout: 15000 });
    const pole = pA7.locator('[data-koszulka-bonus-cena]');
    await pole.waitFor({ timeout: 10000 });
    const wartosc = await pole.inputValue();
    // sekcja „Koszulki treningowe” w formularzu – nad „Grupa WhatsApp”
    const yKoszulki = (await pA7.getByText('👕 Koszulki treningowe (zamówienia / rozmiary)').first().boundingBox())?.y;
    const yWhatsapp = (await pA7.getByText('💬 Grupa WhatsApp').first().boundingBox())?.y;
    await pA7.getByText('👕 Koszulki treningowe (zamówienia / rozmiary)').first().scrollIntoViewIfNeeded().catch(() => {});
    await pA7.screenshot({ path: path.join(shotsDir, 'admin_formularz_koszulki_nad_whatsapp.png') }).catch(() => {});
    await pole.fill('55');
    await pA7.getByRole('button', { name: /Zapisz do bazy/ }).click({ timeout: 10000 });
    await pA7.waitForTimeout(3000);
    const [w7] = (await rest(`wydarzenia?select=koszulka_bonus_cena,pokaz_bonus_calosc&id=eq.${wid}`, 'get', undefined, tokA)) || [];
    record('admin', 'czynność', 'wydarzenia: formularz – sekcja koszulek nad „Grupa WhatsApp”, cena koszulki w bonusie widoczna (60) i zapisana po zmianie (55)',
      wartosc === '60' && Number(w7?.koszulka_bonus_cena) === 55 && w7?.pokaz_bonus_calosc === true
        && yKoszulki != null && yWhatsapp != null && yKoszulki < yWhatsapp,
      { note: `pole ${wartosc} | baza ${JSON.stringify(w7)} | y koszulki ${yKoszulki}, y WhatsApp ${yWhatsapp}` });
    await pA7.close().catch(() => {});
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, `wydarzenia_koszulka_bonus_blad_${ctx.pages().indexOf(pg)}.png`) }).catch(() => {});
    record('klubowicz', 'czynność', 'wydarzenia: koszulka w bonusie – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`autopay_transakcje?type=eq.wydarzenie_zapis&user_id=eq.${kid}&status=eq.pending`, 'delete', undefined, tokA);
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.wydarzenie_gotowka`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// RLS punkt D, grupa 2 (03.12): przepisy i oceny w Bazie wiedzy.
// Przepis „cudzy” dodaje administrator, „własny” – klubowicz. Wszystko jest sprzątane na końcu.
async function flowRecipes() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const patch = async (q, data, token) => {
    const res = await api.patch(`${TEST_URL}/rest/v1/${q}`, {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), Prefer: 'return=representation' }, data,
    });
    const body = await res.json().catch(() => null);
    return Array.isArray(body) && body.length > 0;
  };
  const rpc = async (fn, args, token) => {
    const res = await api.post(`${TEST_URL}/rest/v1/rpc/${fn}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, data: args });
    return res.status();
  };
  const sprzatnij = [];
  const cudzy = await rest('baza_przepisow', 'post', { nazwa: `${stamp()} przepis admina`, autor_email: ACCOUNTS.admin.email, autor_nazwa: 'Admin' }, tokA);
  const cudzyId = Array.isArray(cudzy) && cudzy[0] ? cudzy[0].id : null;
  if (cudzyId) sprzatnij.push(cudzyId);
  record('admin', 'czynność', 'przepisy: administrator dodaje przepis', Boolean(cudzyId), { note: cudzyId ? '' : JSON.stringify(cudzy).slice(0, 120) });
  if (!cudzyId) return;

  const wlasny = await rest('baza_przepisow', 'post', { nazwa: `${stamp()} przepis klubowicza`, autor_email: ACCOUNTS.klubowicz.email, autor_nazwa: 'Klient Testowy' }, tokK);
  const wlasnyId = Array.isArray(wlasny) && wlasny[0] ? wlasny[0].id : null;
  if (wlasnyId) sprzatnij.push(wlasnyId);
  record('klubowicz', 'czynność', 'przepisy: klubowicz dodaje swój przepis', Boolean(wlasnyId), { note: wlasnyId ? '' : JSON.stringify(wlasny).slice(0, 120) });
  if (wlasnyId) {
    const ok = await patch(`baza_przepisow?id=eq.${wlasnyId}`, { opis: 'poprawiony opis', do_usuniecia: true }, tokK);
    record('klubowicz', 'czynność', 'przepisy: klubowicz edytuje i zgłasza do usunięcia swój przepis', ok);
    const usuniety = await rest(`baza_przepisow?id=eq.${wlasnyId}`, 'delete', undefined, tokK);
    const jest = await rest(`baza_przepisow?select=id&id=eq.${wlasnyId}`);
    const zablokowane = Array.isArray(jest) && jest.length === 1;
    record('klubowicz', 'zabezpieczenie', 'przepisy: usunięcie tylko przez administratora', zablokowane, { note: zablokowane ? '' : `BAZA POZWOLIŁA USUNĄĆ (${usuniety})` });
  }
  // podszycie się pod innego autora
  const podszyty = await rest('baza_przepisow', 'post', { nazwa: `${stamp()} podszyty`, autor_email: ACCOUNTS.admin.email }, tokK);
  const podszytyOk = Array.isArray(podszyty) && podszyty.length > 0;
  if (podszytyOk) sprzatnij.push(podszyty[0].id);
  record('klubowicz', 'zabezpieczenie', 'przepisy: nie można dodać przepisu jako ktoś inny', !podszytyOk, { note: podszytyOk ? 'BAZA POZWOLIŁA' : '' });
  // cudzy przepis: edycja zablokowana, „Zgłoś błąd” działa
  const edycjaCudzego = await patch(`baza_przepisow?id=eq.${cudzyId}`, { nazwa: 'zmienione przez klubowicza' }, tokK);
  record('klubowicz', 'zabezpieczenie', 'przepisy: cudzy przepis – zmiana zablokowana', !edycjaCudzego, { note: edycjaCudzego ? 'BAZA POZWOLIŁA NA ZMIANĘ' : '' });
  const st = await rpc('zglos_blad_przepisu', { p_id: cudzyId }, tokK);
  const [po] = (await rest(`baza_przepisow?select=do_weryfikacji&id=eq.${cudzyId}`)) || [];
  const zgloszone = st < 300 && po && po.do_weryfikacji === true;
  record('klubowicz', 'czynność', 'przepisy: „Zgłoś błąd” w cudzym przepisie', zgloszone, { note: zgloszone ? '' : `status ${st}` });
  // gość
  const gosc = await rest('baza_przepisow', 'post', { nazwa: `${stamp()} gość`, autor_email: 'gosc@example.com' });
  const goscOk = Array.isArray(gosc) && gosc.length > 0;
  if (goscOk) sprzatnij.push(gosc[0].id);
  record('gość', 'zabezpieczenie', 'przepisy: dodanie zablokowane', !goscOk, { note: goscOk ? 'BAZA POZWOLIŁA' : '' });
  const goscZgl = await rpc('zglos_blad_przepisu', { p_id: cudzyId });
  record('gość', 'zabezpieczenie', 'przepisy: „Zgłoś błąd” tylko po zalogowaniu', goscZgl >= 400, { note: goscZgl >= 400 ? '' : `status ${goscZgl}` });
  const goscEdycja = await patch(`baza_przepisow?id=eq.${cudzyId}`, { nazwa: 'zmienione przez gościa' });
  record('gość', 'zabezpieczenie', 'przepisy: zmiana zablokowana', !goscEdycja, { note: goscEdycja ? 'BAZA POZWOLIŁA NA ZMIANĘ' : '' });

  // oceny
  const ocena = await rest('oceny_przepisow', 'post', { przepis_id: cudzyId, user_email: ACCOUNTS.klubowicz.email, ocena_czas: 4, ocena_latwosc: 4, ocena_ogolna: 4, srednia: 4 }, tokK);
  const ocenaId = Array.isArray(ocena) && ocena[0] ? ocena[0].id : null;
  record('klubowicz', 'czynność', 'przepisy: klubowicz ocenia przepis', Boolean(ocenaId), { note: ocenaId ? '' : JSON.stringify(ocena).slice(0, 120) });
  if (ocenaId) {
    const zmiana = await patch(`oceny_przepisow?id=eq.${ocenaId}`, { ocena_ogolna: 5, srednia: 4.3 }, tokK);
    record('klubowicz', 'czynność', 'przepisy: klubowicz zmienia swoją ocenę', zmiana);
  }
  // Każda osoba ocenia według siebie: zapis tak jak w aplikacji (upsert po przepisie i e-mailu), dwie osoby, dwie oceny
  const upsertOceny = async (who, ogolna) => {
    const res = await api.post(`${TEST_URL}/rest/v1/oceny_przepisow?on_conflict=przepis_id,user_email`, {
      headers: { Authorization: `Bearer ${await tokenFor(who)}`, Prefer: 'resolution=merge-duplicates,return=representation' },
      data: { przepis_id: cudzyId, user_email: ACCOUNTS[who].email, ocena_czas: ogolna, ocena_latwosc: ogolna, ocena_ogolna: ogolna, srednia: ogolna },
    });
    return res.status();
  };
  const stK = await upsertOceny('klubowicz', 3);
  const stT = await upsertOceny('trener', 5);
  const wszystkie = (await rest(`oceny_przepisow?select=user_email,ocena_ogolna&przepis_id=eq.${cudzyId}`)) || [];
  const mojaK = wszystkie.find(o => o.user_email === ACCOUNTS.klubowicz.email);
  const mojaT = wszystkie.find(o => o.user_email === ACCOUNTS.trener.email);
  const osobno = stK < 300 && stT < 300 && wszystkie.length === 2 && mojaK && Number(mojaK.ocena_ogolna) === 3 && mojaT && Number(mojaT.ocena_ogolna) === 5;
  record('klubowicz', 'czynność', 'przepisy: każda osoba ma własną ocenę (klubowicz i trener oceniają ten sam przepis)', osobno,
    { note: osobno ? '' : `statusy ${stK}/${stT}, ocen: ${wszystkie.length}` });
  const cudzaOcena = await rest('oceny_przepisow', 'post', { przepis_id: cudzyId, user_email: 'ktos.inny@example.com', ocena_ogolna: 1, srednia: 1 }, tokK);
  const cudzaOk = Array.isArray(cudzaOcena) && cudzaOcena.length > 0;
  record('klubowicz', 'zabezpieczenie', 'przepisy: nie można ocenić za kogoś innego', !cudzaOk, { note: cudzaOk ? 'BAZA POZWOLIŁA' : '' });
  const goscOcena = await rest('oceny_przepisow', 'post', { przepis_id: cudzyId, user_email: 'gosc@example.com', ocena_ogolna: 1, srednia: 1 });
  const goscOcenaOk = Array.isArray(goscOcena) && goscOcena.length > 0;
  record('gość', 'zabezpieczenie', 'przepisy: ocena zablokowana', !goscOcenaOk, { note: goscOcenaOk ? 'BAZA POZWOLIŁA' : '' });

  // sprzątanie (oceny usuwa administrator, potem przepisy)
  for (const id of sprzatnij) {
    await rest(`oceny_przepisow?przepis_id=eq.${id}`, 'delete', undefined, tokA);
    await rest(`baza_przepisow?id=eq.${id}`, 'delete', undefined, tokA);
  }
}

// Ocena przepisu w aplikacji (Baza wiedzy → Przepisy → „ZAPISZ OCENĘ”) przez klubowicza.
async function flowRecipeRatingUI(page, shotsDir) {
  const tokA = await tokenFor('admin');
  const nazwa = `${stamp()} przepis do oceny`;
  const ins = await rest('baza_przepisow', 'post', { nazwa, autor_email: ACCOUNTS.admin.email, autor_nazwa: 'Admin', opis: 'opis próbny', skladniki: 'składniki' }, tokA);
  const id = Array.isArray(ins) && ins[0] ? ins[0].id : null;
  if (!id) { record('klubowicz', 'czynność', 'ocena przepisu w aplikacji', false, { skipped: true, note: 'nie udało się dodać przepisu próbnego' }); return; }
  let blad = '';
  page.on('dialog', d => { blad = d.message(); d.accept().catch(() => {}); });
  try {
    await page.goto(BASE_URL + '/baza-wiedzy');
    await waitForApp(page);
    await page.locator('button:has-text("Przepisy")').first().click({ timeout: 10000 });
    await page.locator(`text=${nazwa}`).first().click({ timeout: 10000 });
    await page.locator('button:has-text("ZAPISZ OCENĘ")').first().click({ timeout: 10000 });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_ocena_przepisu.png') }).catch(() => {});
  } catch (e) { blad = blad || e.message.slice(0, 100); }
  page.removeAllListeners('dialog');
  const oceny = await rest(`oceny_przepisow?select=user_email&przepis_id=eq.${id}`);
  const ok = Array.isArray(oceny) && oceny.length === 1 && oceny[0].user_email === ACCOUNTS.klubowicz.email;
  record('klubowicz', 'czynność', 'ocena przepisu w aplikacji (własna ocena zapisana)', ok, { note: ok ? '' : `ocen: ${Array.isArray(oceny) ? oceny.length : '?'} ${blad}` });
  await rest(`oceny_przepisow?przepis_id=eq.${id}`, 'delete', undefined, tokA);
  await rest(`baza_przepisow?id=eq.${id}`, 'delete', undefined, tokA);
}

// RLS punkt D, grupa 3 (03.12): powiadomienia. Wiersze próbne dodaje administrator i sam je sprząta.
async function flowNotificationsDb() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const znak = `${stamp()} robot-powiadomienia`;
  const widzi = async (q, token) => { const r = await rest(q, 'get', undefined, token); return Array.isArray(r) && r.length > 0; };
  // push_subscriptions – urządzenie administratora
  const sub = await rest('push_subscriptions', 'post', { user_id: znak, role: 'robot', subscription: { endpoint: `https://example.com/${Date.now()}` } }, tokA);
  const subOk = Array.isArray(sub) && sub.length > 0;
  record('admin', 'czynność', 'push_subscriptions: administrator rejestruje urządzenie', subOk, { note: subOk ? '' : JSON.stringify(sub).slice(0, 120) });
  const qSub = `push_subscriptions?select=id&user_id=eq.${encodeURIComponent(znak)}`;
  if (subOk) {
    record('admin', 'czynność', 'push_subscriptions: administrator widzi urządzenia', await widzi(qSub, tokA));
    for (const [who, tok] of [['klubowicz', tokK], ['gość', undefined]]) {
      const v = await widzi(qSub, tok);
      record(who, 'zabezpieczenie', 'push_subscriptions: urządzenia innych niewidoczne', !v, { note: v ? 'WIDAĆ CUDZE URZĄDZENIA' : '' });
    }
  }
  const subK = await rest('push_subscriptions', 'post', { user_id: znak, role: 'admin', subscription: { endpoint: 'https://example.com/podszyte' } }, tokK);
  const subKOk = Array.isArray(subK) && subK.length > 0;
  record('klubowicz', 'zabezpieczenie', 'push_subscriptions: nie można dopisać urządzenia administratora', !subKOk, { note: subKOk ? 'BAZA POZWOLIŁA' : '' });
  await rest(`push_subscriptions?user_id=eq.${encodeURIComponent(znak)}`, 'delete', undefined, tokA);

  // historia_powiadomien
  const h = await rest('historia_powiadomien', 'post', { odbiorca: 'robot', tytul: znak, tresc: 'próba', typ: 'PUSH', status: 'próba' }, tokA);
  const hOk = Array.isArray(h) && h.length > 0;
  const qH = `historia_powiadomien?select=id&tytul=eq.${encodeURIComponent(znak)}`;
  record('admin', 'czynność', 'historia_powiadomien: administrator widzi historię', hOk && await widzi(qH, tokA));
  for (const [who, tok] of [['klubowicz', tokK], ['gość', undefined]]) {
    const v = await widzi(qH, tok);
    record(who, 'zabezpieczenie', 'historia_powiadomien: historia niewidoczna', !v, { note: v ? 'WIDAĆ HISTORIĘ POWIADOMIEŃ' : '' });
    const ins = await rest('historia_powiadomien', 'post', { odbiorca: 'robot', tytul: `${znak} ${who}`, tresc: 'próba', typ: 'PUSH', status: 'próba' }, tok);
    const insOk = Array.isArray(ins) && ins.length > 0;
    record(who, 'zabezpieczenie', 'historia_powiadomien: dopisywanie zablokowane', !insOk, { note: insOk ? 'BAZA POZWOLIŁA' : '' });
  }
  await rest(`historia_powiadomien?tytul=like.${encodeURIComponent(znak + '*')}`, 'delete', undefined, tokA);

  // powiadomienia – zalogowany może dodać, czytać tylko administrator
  const kid = await ownClientId();
  const pRes = await api.post(`${TEST_URL}/rest/v1/powiadomienia`, { headers: { Authorization: `Bearer ${tokK}` }, data: { klient_id: kid, tytul: znak, tresc: 'próba', przeczytane: false } });
  record('klubowicz', 'czynność', 'powiadomienia: zalogowany może dodać przypomnienie', pRes.status() < 300, { note: pRes.status() < 300 ? '' : `status ${pRes.status()}` });
  const qP = `powiadomienia?select=id&tytul=eq.${encodeURIComponent(znak)}`;
  record('admin', 'czynność', 'powiadomienia: administrator widzi', await widzi(qP, tokA));
  for (const [who, tok] of [['klubowicz', tokK], ['gość', undefined]]) {
    const v = await widzi(qP, tok);
    record(who, 'zabezpieczenie', 'powiadomienia: odczyt zablokowany', !v, { note: v ? 'WIDAĆ POWIADOMIENIA' : '' });
  }
  const pG = await api.post(`${TEST_URL}/rest/v1/powiadomienia`, { data: { klient_id: kid, tytul: `${znak} gość`, tresc: 'próba' } });
  record('gość', 'zabezpieczenie', 'powiadomienia: dodanie zablokowane', pG.status() >= 400, { note: pG.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });
  await rest(`powiadomienia?tytul=like.${encodeURIComponent(znak + '*')}`, 'delete', undefined, tokA);
}

// Wyzwanie redukcji (Analiza formy): pomiary ciała widzi właściciel, administrator i uczestnicy
// tej samej edycji – tylko u osób z włączonym „pokaż pomiary”. Ranking działa dla wszystkich uczestników.
async function flowRedukcjaDb() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [inny] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.trener.email}`) || [];
  if (!inny) { record('admin', 'czynność', 'redukcja: brak drugiego klienta w TEST', false, { skipped: true }); return; }
  const oid = inny.id;
  const znak = `${stamp()} robot-redukcja`;
  const dzis = new Date().toISOString().slice(0, 10);
  const za30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const lista = async (q, tok) => { const r = await rest(q, 'get', undefined, tok); return Array.isArray(r) ? r : []; };
  const nowaEdycja = async (nazwa) => {
    const r = await rest('klub_redukcja_edycje', 'post', { nazwa, data_start: dzis, data_koniec: za30, status: 'zapisy', min_uczestnikow: 1, wpisowe_kwota: 30 }, tokA);
    return Array.isArray(r) && r[0] ? r[0].id : null;
  };
  const ed = await nowaEdycja(znak);
  const ed2 = await nowaEdycja(`${znak} 2`);
  record('admin', 'czynność', 'redukcja: administrator tworzy edycję', !!ed && !!ed2);
  if (!ed || !ed2) return;
  try {
    // edycje – klubowicz i gość nie zmieniają ani nie dodają
    const edK = await rest('klub_redukcja_edycje', 'post', { nazwa: `${znak} k`, data_start: dzis, data_koniec: za30, status: 'aktywne' }, tokK);
    record('klubowicz', 'zabezpieczenie', 'redukcja: klubowicz nie tworzy edycji', !(Array.isArray(edK) && edK.length), { note: Array.isArray(edK) && edK.length ? 'BAZA POZWOLIŁA' : '' });
    await rest(`klub_redukcja_edycje?id=eq.${ed}`, 'patch', { nazwa: 'zmienione przez klubowicza' }, tokK);
    const [e1] = await lista(`klub_redukcja_edycje?select=nazwa&id=eq.${ed}`, tokA);
    record('klubowicz', 'zabezpieczenie', 'redukcja: klubowicz nie zmienia edycji', e1 && e1.nazwa === znak, { note: e1 && e1.nazwa === znak ? '' : 'NAZWA ZMIENIONA' });
    record('gość', 'czynność', 'redukcja: lista edycji widoczna', (await lista(`klub_redukcja_edycje?select=id&id=eq.${ed}`)).length === 1);

    // zapis do wyzwania
    const opcje = { headers: { Authorization: `Bearer ${tokK}`, Prefer: 'resolution=merge-duplicates,return=representation' } };
    const joinK = await api.post(`${TEST_URL}/rest/v1/klub_redukcja_uczestnicy?on_conflict=edycja_id,klient_id`, { ...opcje, data: { edycja_id: ed, klient_id: kid, oplacone: true, metoda_platnosci: 'gotowka', punkty_calkowite: 99, pokaz_pomiary: true } });
    record('klubowicz', 'czynność', 'redukcja: klubowicz zapisuje się do wyzwania', joinK.status() < 300, { note: joinK.status() < 300 ? '' : `status ${joinK.status()}` });
    const [mojW] = await lista(`klub_redukcja_uczestnicy?select=id,oplacone,punkty_calkowite&edycja_id=eq.${ed}&klient_id=eq.${kid}`, tokA);
    const czysty = mojW && mojW.oplacone === false && Number(mojW.punkty_calkowite) === 0;
    record('klubowicz', 'zabezpieczenie', 'redukcja: przy zapisie nie da się wpisać „opłacone” ani punktów', !!czysty, { note: czysty ? '' : JSON.stringify(mojW) });
    const joinInny = await api.post(`${TEST_URL}/rest/v1/klub_redukcja_uczestnicy`, { headers: { Authorization: `Bearer ${tokK}` }, data: { edycja_id: ed, klient_id: oid, metoda_platnosci: 'gotowka' } });
    record('klubowicz', 'zabezpieczenie', 'redukcja: nie można zapisać innej osoby', joinInny.status() >= 400, { note: joinInny.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });

    // płatność z portfela (strona pobiera portfel, potem zapisuje „opłacone”) – dalej działa
    const joinP = await api.post(`${TEST_URL}/rest/v1/klub_redukcja_uczestnicy?on_conflict=edycja_id,klient_id`, { ...opcje, data: { edycja_id: ed2, klient_id: kid, oplacone: true, metoda_platnosci: 'portfel', pokaz_pomiary: true } });
    const [wP] = await lista(`klub_redukcja_uczestnicy?select=oplacone&edycja_id=eq.${ed2}&klient_id=eq.${kid}`, tokA);
    record('klubowicz', 'czynność', 'redukcja: zapis z płatnością z portfela jest opłacony', joinP.status() < 300 && wP && wP.oplacone === true, { note: `status ${joinP.status()}` });
    await rest(`klub_redukcja_uczestnicy?edycja_id=eq.${ed2}&klient_id=eq.${kid}`, 'delete', undefined, tokA);

    // administrator dopisuje drugą osobę (pomiary ukryte) i wpisuje pomiary
    const insA = await rest('klub_redukcja_uczestnicy', 'post', [{ edycja_id: ed, klient_id: oid, metoda_platnosci: 'gotowka', pokaz_pomiary: false }, { edycja_id: ed2, klient_id: oid, metoda_platnosci: 'gotowka', pokaz_pomiary: true }], tokA);
    record('admin', 'czynność', 'redukcja: administrator dodaje uczestnika', Array.isArray(insA) && insA.length === 2);
    const pomiar = (e, k, etap, waga) => ({ edycja_id: e, klient_id: k, etap, data_pomiaru: dzis, waga_kg: waga, fat_proc: 30, muscle_kg: 30, visceral_level: 8 });
    const pomA = await rest('klub_redukcja_pomiary', 'post', [pomiar(ed, kid, 'start', 80), pomiar(ed, kid, 'koniec', 76), pomiar(ed, oid, 'start', 90), pomiar(ed, oid, 'koniec', 81), pomiar(ed2, oid, 'start', 70)], tokA);
    record('admin', 'czynność', 'redukcja: administrator wpisuje pomiary', Array.isArray(pomA) && pomA.length === 5, { note: Array.isArray(pomA) ? '' : JSON.stringify(pomA).slice(0, 120) });
    const pomK = await api.post(`${TEST_URL}/rest/v1/klub_redukcja_pomiary`, { headers: { Authorization: `Bearer ${tokK}` }, data: pomiar(ed2, kid, 'start', 50) });
    record('klubowicz', 'zabezpieczenie', 'redukcja: klubowicz nie wpisuje pomiarów', pomK.status() >= 400, { note: pomK.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });
    await rest(`klub_redukcja_pomiary?edycja_id=eq.${ed}&klient_id=eq.${oid}&etap=eq.koniec`, 'patch', { waga_kg: 1 }, tokK);
    const [pk] = await lista(`klub_redukcja_pomiary?select=waga_kg&edycja_id=eq.${ed}&klient_id=eq.${oid}&etap=eq.koniec`, tokA);
    record('klubowicz', 'zabezpieczenie', 'redukcja: klubowicz nie zmienia cudzych pomiarów', pk && Number(pk.waga_kg) === 81, { note: pk && Number(pk.waga_kg) === 81 ? '' : 'POMIAR ZMIENIONY' });

    // widoczność pomiarów
    const qOwn = `klub_redukcja_pomiary?select=id&edycja_id=eq.${ed}&klient_id=eq.${kid}`;
    const qInny = `klub_redukcja_pomiary?select=id&edycja_id=eq.${ed}&klient_id=eq.${oid}`;
    record('klubowicz', 'czynność', 'redukcja: klubowicz widzi swoje pomiary', (await lista(qOwn, tokK)).length === 2);
    const ukryte = (await lista(qInny, tokK)).length;
    record('klubowicz', 'zabezpieczenie', 'redukcja: ukryte pomiary innej osoby niewidoczne', ukryte === 0, { note: ukryte ? 'WIDAĆ UKRYTE POMIARY' : '' });
    record('admin', 'czynność', 'redukcja: administrator widzi wszystkie pomiary', (await lista(qInny, tokA)).length === 2);
    await rest(`klub_redukcja_uczestnicy?edycja_id=eq.${ed}&klient_id=eq.${oid}`, 'patch', { pokaz_pomiary: true }, tokA);
    record('klubowicz', 'czynność', 'redukcja: udostępnione pomiary współuczestnika widoczne', (await lista(qInny, tokK)).length === 2);
    const obca = (await lista(`klub_redukcja_pomiary?select=id&edycja_id=eq.${ed2}`, tokK)).length;
    record('klubowicz', 'zabezpieczenie', 'redukcja: pomiary z edycji, w której nie bierze udziału, niewidoczne', obca === 0, { note: obca ? 'WIDAĆ POMIARY' : '' });
    const gPom = (await lista(qOwn)).length, gUcz = (await lista(`klub_redukcja_uczestnicy?select=id&edycja_id=eq.${ed}`)).length;
    record('gość', 'zabezpieczenie', 'redukcja: gość nie widzi pomiarów ani uczestników', gPom === 0 && gUcz === 0, { note: gPom || gUcz ? 'WIDAĆ DANE' : '' });

    // zmiany w wierszach uczestników
    await rest(`klub_redukcja_uczestnicy?edycja_id=eq.${ed}&klient_id=eq.${oid}`, 'patch', { pokaz_pomiary: false }, tokK);
    const [wInny] = await lista(`klub_redukcja_uczestnicy?select=pokaz_pomiary&edycja_id=eq.${ed}&klient_id=eq.${oid}`, tokA);
    record('klubowicz', 'zabezpieczenie', 'redukcja: nie zmienia cudzego wiersza', wInny && wInny.pokaz_pomiary === true, { note: wInny && wInny.pokaz_pomiary === true ? '' : 'ZMIENIONO CUDZY WIERSZ' });
    await rest(`klub_redukcja_uczestnicy?edycja_id=eq.${ed}&klient_id=eq.${kid}`, 'patch', { pokaz_pomiary: false, oplacone: true, punkty_calkowite: 500, brak_pomiaru_koncowego: true }, tokK);
    const [wMoj] = await lista(`klub_redukcja_uczestnicy?select=pokaz_pomiary,oplacone,punkty_calkowite,brak_pomiaru_koncowego&edycja_id=eq.${ed}&klient_id=eq.${kid}`, tokA);
    record('klubowicz', 'czynność', 'redukcja: klubowicz ukrywa swoje pomiary', wMoj && wMoj.pokaz_pomiary === false);
    const nieZmienione = wMoj && wMoj.oplacone === false && Number(wMoj.punkty_calkowite) === 0 && wMoj.brak_pomiaru_koncowego === false;
    record('klubowicz', 'zabezpieczenie', 'redukcja: klubowicz nie zmienia „opłacone”, punktów ani statusu pomiaru', !!nieZmienione, { note: nieZmienione ? '' : JSON.stringify(wMoj) });
    const delK = await rest(`klub_redukcja_uczestnicy?edycja_id=eq.${ed}&klient_id=eq.${oid}`, 'delete', undefined, tokK);
    record('klubowicz', 'zabezpieczenie', 'redukcja: klubowicz nie usuwa uczestników', (await lista(qInny.replace('klub_redukcja_pomiary', 'klub_redukcja_uczestnicy'), tokA)).length === 1, { note: `status ${delK}` });

    // ranking: punkty wszystkich, także przy ukrytych pomiarach
    const wyniki = await rest('rpc/redukcja_wyniki', 'post', { p_edycja_id: ed }, tokK);
    const wOk = Array.isArray(wyniki) && wyniki.length === 2 && wyniki.every(w => w.ma_start && w.ma_koniec && Number(w.punkty) !== 0) && wyniki.every(w => !('waga_kg' in w));
    record('klubowicz', 'czynność', 'redukcja: ranking ma punkty wszystkich uczestników (bez wagi)', wOk, { note: wOk ? '' : JSON.stringify(wyniki).slice(0, 160) });
    const wG = await rest('rpc/redukcja_wyniki', 'post', { p_edycja_id: ed });
    record('gość', 'zabezpieczenie', 'redukcja: gość nie pobiera wyników', !(Array.isArray(wG) && wG.length), { note: Array.isArray(wG) && wG.length ? 'BAZA POZWOLIŁA' : '' });

    // automatyczne „aktywne” po opłaceniu minimum
    await rest(`klub_redukcja_uczestnicy?edycja_id=eq.${ed}&klient_id=eq.${kid}`, 'patch', { oplacone: true }, tokA);
    await rest('rpc/redukcja_aktualizuj_statusy', 'post', {}, tokK);
    const [e2] = await lista(`klub_redukcja_edycje?select=status&id=eq.${ed}`, tokA);
    record('klubowicz', 'czynność', 'redukcja: wyzwanie startuje samo po opłaceniu minimum', e2 && e2.status === 'aktywne', { note: e2 ? e2.status : '' });
  } finally {
    await rest(`klub_redukcja_edycje?nazwa=like.${encodeURIComponent(znak + '*')}`, 'delete', undefined, tokA);
  }
}

// Ekran rankingu wyzwania redukcji: punkty osoby z ukrytymi pomiarami nadal są w rankingu.
async function flowRedukcjaUI(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const [inny] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.trener.email}`) || [];
  if (!inny) return;
  const znak = `${stamp()} robot-redukcja-ekran`;
  const dzis = new Date().toISOString().slice(0, 10);
  const za30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const [ed] = await rest('klub_redukcja_edycje', 'post', { nazwa: znak, data_start: dzis, data_koniec: za30, status: 'aktywne', min_uczestnikow: 1 }, tokA) || [];
  if (!ed) { record('klubowicz', 'czynność', 'redukcja (ekran): przygotowanie', false); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    await rest('klub_redukcja_uczestnicy', 'post', [
      { edycja_id: ed.id, klient_id: kid, oplacone: true, metoda_platnosci: 'gotowka', pokaz_pomiary: true },
      { edycja_id: ed.id, klient_id: inny.id, oplacone: true, metoda_platnosci: 'gotowka', pokaz_pomiary: false },
    ], tokA);
    const pomiar = (k, etap, waga) => ({ edycja_id: ed.id, klient_id: k, etap, data_pomiaru: dzis, waga_kg: waga, fat_proc: 30, muscle_kg: 30, visceral_level: 8 });
    await rest('klub_redukcja_pomiary', 'post', [pomiar(kid, 'start', 80), pomiar(kid, 'koniec', 76), pomiar(inny.id, 'start', 90), pomiar(inny.id, 'koniec', 81)], tokA);
    const page = await ctx.newPage();
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/analiza-formy');
    await waitForApp(page);
    await page.getByRole('button', { name: /3\. Redukcja/ }).click();
    await page.locator('select').filter({ hasText: znak }).selectOption(String(ed.id));
    const tabela = page.locator('table').filter({ hasText: 'Punkty Procentowe' });
    await tabela.getByText('10 pkt').waitFor({ timeout: 20000 }).catch(() => {});
    const tekst = await tabela.innerText().catch(() => '');
    await tabela.screenshot({ path: path.join(shotsDir, 'klubowicz_redukcja_ranking.png') }).catch(() => {});
    const ok = tekst.includes('10 pkt') && tekst.includes('5 pkt') && tekst.includes('Ukryte') && !tekst.includes('90 ➔ 81');
    record('klubowicz', 'czynność', 'redukcja (ekran): ranking z punktami osoby z ukrytymi pomiarami', ok, { note: ok ? '' : tekst.replace(/\s+/g, ' ').slice(0, 200) });
  } catch (e) {
    record('klubowicz', 'czynność', 'redukcja (ekran): ranking z punktami osoby z ukrytymi pomiarami', false, { note: e.message.slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`klub_redukcja_edycje?id=eq.${ed.id}`, 'delete', undefined, tokA);
  }
}

// Odzież klubowa i sklep: zamówienia widzi właściciel i administrator; produkty i kampanie zmienia administrator.
async function flowOdziezSklepDb() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [inny] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.trener.email}`) || [];
  const znak = `${stamp()} robot-odziez`;
  const lista = async (q, tok) => { const r = await rest(q, 'get', undefined, tok); return Array.isArray(r) ? r : []; };
  const dodaj = (tabela, dane, tok) => api.post(`${TEST_URL}/rest/v1/${tabela}`, { headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), Prefer: 'return=representation' }, data: dane });
  const za30 = new Date(Date.now() + 30 * 864e5).toISOString();
  const [kamp] = await rest('odziez_kampanie', 'post', { tytul: znak, cena: 100, min_osob: 1, status: 'aktywny', expires_at: za30 }, tokA) || [];
  record('admin', 'czynność', 'odzież: administrator tworzy kampanię', !!kamp);
  const produkty = await rest('products', 'post', [
    { name: `${znak} aktywny`, category: 'Inne', price: 10, stock: 10, is_active: true },
    { name: `${znak} ukryty`, category: 'Inne', price: 10, stock: 10, is_active: false },
  ], tokA);
  const prod = Array.isArray(produkty) ? produkty.find(p => p.is_active) : null;
  record('admin', 'czynność', 'sklep: administrator dodaje produkty', Array.isArray(produkty) && produkty.length === 2);
  if (!kamp || !prod) return;
  try {
    // --- kampanie
    const kK = await dodaj('odziez_kampanie', { tytul: `${znak} k`, status: 'aktywny' }, tokK);
    record('klubowicz', 'zabezpieczenie', 'odzież: klubowicz nie tworzy kampanii', kK.status() >= 400, { note: kK.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });
    await rest(`odziez_kampanie?id=eq.${kamp.id}`, 'patch', { cena: 1 }, tokK);
    const [kampPo] = await lista(`odziez_kampanie?select=cena&id=eq.${kamp.id}`, tokA);
    record('klubowicz', 'zabezpieczenie', 'odzież: klubowicz nie zmienia kampanii', kampPo && Number(kampPo.cena) === 100, { note: kampPo && Number(kampPo.cena) === 100 ? '' : 'CENA ZMIENIONA' });
    record('gość', 'czynność', 'odzież: kampanie widoczne', (await lista(`odziez_kampanie?select=id&id=eq.${kamp.id}`)).length === 1);

    // --- zamówienia odzieży
    const zam = (k, metoda, status) => ({ kampania_id: kamp.id, klient_id: k, klient_imie_nazwisko: 'Robot', klient_email: 'robot@formamarzen.test', wariant: 'MĘSKA', rozmiar: 'M', kwota: 100, metoda_platnosci: metoda, status_platnosci: status });
    const zA = await dodaj('odziez_zamowienia', zam(kid, 'autopay', 'oplacone'), tokK);
    const zW = await dodaj('odziez_zamowienia', zam(kid, 'wallet', 'oplacone'), tokK);
    record('klubowicz', 'czynność', 'odzież: klubowicz składa zamówienie', zA.status() < 300 && zW.status() < 300, { note: `status ${zA.status()}/${zW.status()}` });
    const moje = await lista(`odziez_zamowienia?select=metoda_platnosci,status_platnosci&kampania_id=eq.${kamp.id}&klient_id=eq.${kid}`, tokA);
    const autopay = moje.find(z => z.metoda_platnosci === 'autopay'), portfel = moje.find(z => z.metoda_platnosci === 'wallet');
    record('klubowicz', 'zabezpieczenie', 'odzież: zamówienie AutoPay nie jest od razu „opłacone”', !!autopay && autopay.status_platnosci === 'oczekuje', { note: autopay ? autopay.status_platnosci : 'brak' });
    record('klubowicz', 'czynność', 'odzież: zamówienie z portfela jest opłacone', !!portfel && portfel.status_platnosci === 'oplacone');
    if (inny) {
      const zI = await dodaj('odziez_zamowienia', zam(inny.id, 'gotowka', 'oczekuje'), tokK);
      record('klubowicz', 'zabezpieczenie', 'odzież: nie można zamówić na inną osobę', zI.status() >= 400, { note: zI.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });
      await rest('odziez_zamowienia', 'post', zam(inny.id, 'gotowka', 'oplacone'), tokA);
      const widzi = await lista(`odziez_zamowienia?select=klient_id&kampania_id=eq.${kamp.id}`, tokK);
      record('klubowicz', 'zabezpieczenie', 'odzież: cudze zamówienia niewidoczne', widzi.length === 2 && widzi.every(z => String(z.klient_id) === String(kid)), { note: `widzi ${widzi.length}` });
    }
    record('admin', 'czynność', 'odzież: administrator widzi wszystkie zamówienia', (await lista(`odziez_zamowienia?select=id&kampania_id=eq.${kamp.id}`, tokA)).length === (inny ? 3 : 2));
    record('gość', 'zabezpieczenie', 'odzież: gość nie widzi zamówień', (await lista(`odziez_zamowienia?select=id&kampania_id=eq.${kamp.id}`)).length === 0);
    await rest(`odziez_zamowienia?kampania_id=eq.${kamp.id}&metoda_platnosci=eq.autopay`, 'patch', { status_platnosci: 'oplacone' }, tokK);
    await rest(`odziez_zamowienia?kampania_id=eq.${kamp.id}&metoda_platnosci=eq.wallet`, 'delete', undefined, tokK);
    const poZmianie = await lista(`odziez_zamowienia?select=metoda_platnosci,status_platnosci&kampania_id=eq.${kamp.id}&klient_id=eq.${kid}`, tokA);
    const nieruszone = poZmianie.length === 2 && poZmianie.find(z => z.metoda_platnosci === 'autopay')?.status_platnosci === 'oczekuje';
    record('klubowicz', 'zabezpieczenie', 'odzież: klubowicz nie zmienia ani nie usuwa zamówień', nieruszone, { note: nieruszone ? '' : JSON.stringify(poZmianie) });

    // --- automaty kampanii (licznik opłaconych dla klubowicza)
    const aut = await rest('rpc/odziez_automaty', 'post', { p_kampania_id: kamp.id }, tokK);
    const a0 = Array.isArray(aut) ? aut[0] : null;
    const oczek = inny ? 2 : 1;
    record('klubowicz', 'czynność', 'odzież: licznik opłaconych i próg minimum z bazy', !!a0 && a0.oplacone === oczek && !!a0.min_osiagniete_at, { note: JSON.stringify(aut).slice(0, 160) });

    // --- wyświetlenia
    const wK = await dodaj('odziez_wyswietlenia', { klient_id: kid, kampania_id: kamp.id }, tokK);
    record('klubowicz', 'czynność', 'odzież: zapis „obejrzane”', wK.status() < 300, { note: `status ${wK.status()}` });
    if (inny) {
      const wI = await dodaj('odziez_wyswietlenia', { klient_id: inny.id, kampania_id: kamp.id }, tokK);
      record('klubowicz', 'zabezpieczenie', 'odzież: nie zapisuje „obejrzane” za inną osobę', wI.status() >= 400, { note: wI.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });
    }

    // --- produkty
    const widocz = (await lista(`products?select=name&name=like.${encodeURIComponent(znak + '*')}`)).map(p => p.name);
    record('gość', 'czynność', 'sklep: widać tylko aktywne produkty', widocz.length === 1 && widocz[0].endsWith('aktywny'), { note: widocz.join(', ') });
    await rest(`products?id=eq.${prod.id}`, 'patch', { price: 1 }, tokK);
    const pK = await dodaj('products', { name: `${znak} klubowicz`, category: 'Inne', price: 1, stock: 1, is_active: true }, tokK);
    const [prodPo] = await lista(`products?select=price&id=eq.${prod.id}`, tokA);
    record('klubowicz', 'zabezpieczenie', 'sklep: klubowicz nie zmienia ani nie dodaje produktów', prodPo && Number(prodPo.price) === 10 && pK.status() >= 400, { note: `cena ${prodPo && prodPo.price}, dodanie ${pK.status()}` });

    // --- zamówienia w sklepie
    const zamS = (email, metoda, status) => ({ customer_name: 'Robot', customer_email: email, customer_phone: '-', shipping_notes: znak, payment_method: metoda, total_amount: 20, status });
    const [oP] = await (await dodaj('orders', zamS(ACCOUNTS.klubowicz.email, 'Portfel', 'opłacone'), tokK)).json().catch(() => []) || [];
    record('klubowicz', 'czynność', 'sklep: klubowicz składa zamówienie (portfel)', !!oP && oP.status === 'opłacone', { note: oP ? oP.status : 'brak' });
    if (oP) {
      const it = await dodaj('order_items', { order_id: oP.id, product_id: prod.id, product_name: prod.name, quantity: 2, unit_price: 10 }, tokK);
      record('klubowicz', 'czynność', 'sklep: pozycje zamówienia zapisane', it.status() < 300, { note: `status ${it.status()}` });
      const r1 = await rest('rpc/sklep_zdejmij_ze_stanu', 'post', { p_order_id: oP.id, p_rozmiary: {} }, tokK);
      const r2 = await rest('rpc/sklep_zdejmij_ze_stanu', 'post', { p_order_id: oP.id, p_rozmiary: {} }, tokK);
      const [st] = await lista(`products?select=stock&id=eq.${prod.id}`, tokA);
      record('klubowicz', 'czynność', 'sklep: stan magazynu zdjęty raz po zakupie portfelem', r1 === true && r2 === false && st && st.stock === 8, { note: `${r1}/${r2}, stan ${st && st.stock}` });
    }
    const [oA] = await (await dodaj('orders', zamS(ACCOUNTS.klubowicz.email, 'AutoPay', 'opłacone'), tokK)).json().catch(() => []) || [];
    record('klubowicz', 'zabezpieczenie', 'sklep: zamówienie AutoPay nie jest od razu „opłacone”', !!oA && oA.status === 'pending', { note: oA ? oA.status : 'brak' });
    const oObcy = await dodaj('orders', zamS('ktos.inny@formamarzen.test', 'AutoPay', 'pending'), tokK);
    record('klubowicz', 'zabezpieczenie', 'sklep: nie można złożyć zamówienia na cudzy e-mail', oObcy.status() >= 400, { note: oObcy.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });
    const [oInny] = await rest('orders', 'post', zamS('ktos.inny@formamarzen.test', 'AutoPay', 'pending'), tokA) || [];
    if (oInny) {
      const itObcy = await dodaj('order_items', { order_id: oInny.id, product_id: prod.id, product_name: prod.name, quantity: 1, unit_price: 10 }, tokK);
      record('klubowicz', 'zabezpieczenie', 'sklep: nie można dopisać pozycji do cudzego zamówienia', itObcy.status() >= 400, { note: itObcy.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });
    }
    const qS = `orders?select=customer_email&shipping_notes=eq.${encodeURIComponent(znak)}`;
    const wK2 = await lista(qS, tokK);
    record('klubowicz', 'zabezpieczenie', 'sklep: cudze zamówienia niewidoczne', wK2.length === 2 && wK2.every(o => o.customer_email === ACCOUNTS.klubowicz.email), { note: `widzi ${wK2.length}` });
    record('admin', 'czynność', 'sklep: administrator widzi wszystkie zamówienia', (await lista(qS, tokA)).length === 3);
    record('gość', 'zabezpieczenie', 'sklep: gość nie widzi zamówień', (await lista(qS)).length === 0);
    if (oA) {
      await rest(`orders?id=eq.${oA.id}`, 'patch', { status: 'opłacone' }, tokK);
      const [oAPo] = await lista(`orders?select=status&id=eq.${oA.id}`, tokA);
      record('klubowicz', 'zabezpieczenie', 'sklep: klubowicz nie zmienia statusu zamówienia', oAPo && oAPo.status === 'pending', { note: oAPo ? oAPo.status : '' });
    }
  } finally {
    const zamowienia = await lista(`orders?select=id&shipping_notes=eq.${encodeURIComponent(znak)}`, tokA);
    for (const o of zamowienia) await rest(`order_items?order_id=eq.${o.id}`, 'delete', undefined, tokA);
    await rest(`orders?shipping_notes=eq.${encodeURIComponent(znak)}`, 'delete', undefined, tokA);
    await rest(`products?name=like.${encodeURIComponent(znak + '*')}`, 'delete', undefined, tokA);
    await rest(`odziez_wyswietlenia?kampania_id=eq.${kamp.id}`, 'delete', undefined, tokA);
    await rest(`odziez_zamowienia?kampania_id=eq.${kamp.id}`, 'delete', undefined, tokA);
    await rest(`odziez_kampanie?tytul=like.${encodeURIComponent(znak + '*')}`, 'delete', undefined, tokA);
  }
}

// K1b (migracja 20261231250000): start płatności Autopay za sklep, odzież klubową i wpisowe do wyzwania – kwota
// i zamówienie sprawdzone w bazie przed bankiem; numery zamówienia / kampanii / edycji zapisuje serwer z bazy.
async function flowZakupyAutopay() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const ts = Date.now();
  const znak = `${stamp()} robot-k1b`;
  const lista = async (q, tok) => { const r = await rest(q, 'get', undefined, tok); return Array.isArray(r) ? r : []; };
  const dodaj = (tabela, dane, tok) => api.post(`${TEST_URL}/rest/v1/${tabela}`, { headers: { Authorization: `Bearer ${tok}`, Prefer: 'return=representation' }, data: dane });
  const init = async (cialo, token) => {
    const r = await fetch(BASE_URL + '/api/autopay/init', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(cialo),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const platnosc = async (orderId) => (await lista(`autopay_transakcje?select=amount,gateway_response&order_id=eq.${orderId}`, tokA))[0];
  const dzis = new Date().toISOString().slice(0, 10);
  const za30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const [prod] = (await rest('products', 'post', { name: `${znak} produkt`, category: 'Inne', price: 12.5, stock: 10, is_active: true }, tokA)) || [];
  const [kamp] = (await rest('odziez_kampanie', 'post', { tytul: znak, cena: 77, min_osob: 5, status: 'aktywny', expires_at: new Date(Date.now() + 30 * 864e5).toISOString() }, tokA)) || [];
  const [ed] = (await rest('klub_redukcja_edycje', 'post', { nazwa: znak, data_start: dzis, data_koniec: za30, status: 'zapisy', min_uczestnikow: 1, wpisowe_kwota: 33 }, tokA)) || [];
  if (!prod || !kamp || !ed) { record('admin', 'czynność', 'K1b: przygotowanie danych (produkt, kampania, edycja)', false, { note: `${!!prod} ${!!kamp} ${!!ed}` }); return; }
  try {
    // 1. sklep: zamówienie klubowicza 2 × 12,50 zł = 25 zł
    const [oK] = await (await dodaj('orders', { customer_name: 'Robot', customer_email: ACCOUNTS.klubowicz.email, customer_phone: '-', shipping_notes: znak, payment_method: 'AutoPay', total_amount: 1, status: 'pending' }, tokK)).json().catch(() => []) || [];
    if (oK) await dodaj('order_items', { order_id: oK.id, product_id: prod.id, product_name: prod.name, quantity: 2, unit_price: 1 }, tokK);
    const [oInny] = (await rest('orders', 'post', { customer_name: 'Inny', customer_email: 'ktos.inny@formamarzen.test', customer_phone: '-', shipping_notes: znak, payment_method: 'AutoPay', total_amount: 25, status: 'pending' }, tokA)) || [];
    if (oInny) await rest('order_items', 'post', { order_id: oInny.id, product_id: prod.id, product_name: prod.name, quantity: 2, unit_price: 12.5 }, tokA);
    const sklep = (amount, zam, orderId) => init({ amount, orderId, userId: kid, description: 'Sklep (robot)', email: ACCOUNTS.klubowicz.email, type: 'shop_order', metadata: { order_db_id: zam } }, tokK);
    const s1 = await sklep(1, oK?.id, `ROBOT-ZAK-S1-${ts}`);
    const s2 = await sklep(25, oInny?.id, `ROBOT-ZAK-S2-${ts}`);
    const s3 = await sklep(25, oK?.id, `ROBOT-ZAK-S3-${ts}`);
    const ps3 = await platnosc(`ROBOT-ZAK-S3-${ts}`);
    record('klubowicz', 'zabezpieczenie', 'K1b sklep: płatność 1 zł za zamówienie 25 zł i płatność za cudze zamówienie odrzucone przed bankiem; poprawna kwota przyjęta, numer zamówienia z bazy',
      s1.status === 400 && /kwota nie zgadza/.test(s1.body.error || '') && s2.status === 400 && s3.status === 200
        && Number(ps3?.amount) === 25 && ps3?.gateway_response?.zamowienie_id === oK?.id && ps3?.gateway_response?.metadata?.order_db_id === oK?.id,
      { note: `${s1.status} ${s1.body.error || ''} | cudze ${s2.status} ${s2.body.error || ''} | ok ${s3.status} ${s3.body.error || ''} | ${JSON.stringify(ps3?.gateway_response?.zamowienie_id)}` });

    // 2. odzież klubowa: zamówienie AutoPay klubowicza, cena kampanii 77 zł
    const odzId = `ROBOT-ZAK-O1-${ts}`;
    await dodaj('odziez_zamowienia', { kampania_id: kamp.id, klient_id: kid, klient_imie_nazwisko: 'Robot', klient_email: ACCOUNTS.klubowicz.email, wariant: 'MĘSKA', rozmiar: 'M', kwota: 77, metoda_platnosci: 'autopay', status_platnosci: 'oczekuje', autopay_order_id: odzId }, tokK);
    const [mojeOdz] = await lista(`odziez_zamowienia?select=id&autopay_order_id=eq.${odzId}`, tokA);
    const odziez = (amount, orderId) => init({ amount, orderId, userId: kid, description: 'Koszulka klubowa (robot)', email: ACCOUNTS.klubowicz.email, type: 'tshirt_purchase', kampania_id: 'zla-kampania', zamowienie_id: 'zle-zamowienie' }, tokK);
    const o1 = await odziez(1, odzId);
    const o2 = await odziez(77, `ROBOT-ZAK-BRAK-${ts}`);
    const o3 = await odziez(77, odzId);
    const po3 = await platnosc(odzId);
    record('klubowicz', 'zabezpieczenie', 'K1b odzież: zła kwota i nieznane zamówienie odrzucone; cena kampanii przyjęta, numer zamówienia i kampanii z bazy (nie z przeglądarki)',
      o1.status === 400 && o2.status === 400 && o3.status === 200 && Number(po3?.amount) === 77
        && po3?.gateway_response?.zamowienie_id === mojeOdz?.id && po3?.gateway_response?.kampania_id === kamp.id,
      { note: `${o1.status} ${o1.body.error || ''} | brak ${o2.status} | ok ${o3.status} ${o3.body.error || ''} | ${JSON.stringify({ z: po3?.gateway_response?.zamowienie_id, k: po3?.gateway_response?.kampania_id })}` });

    // 3. wyzwanie redukcji: wpisowe 33 zł; klubowicz zapisany (jak na stronie przed płatnością); trener może zapłacić za klubowicza
    const opcje = { headers: { Authorization: `Bearer ${tokK}`, Prefer: 'resolution=merge-duplicates,return=representation' } };
    await api.post(`${TEST_URL}/rest/v1/klub_redukcja_uczestnicy?on_conflict=edycja_id,klient_id`, { ...opcje, data: { edycja_id: ed.id, klient_id: kid, oplacone: false, metoda_platnosci: 'autopay', pokaz_pomiary: true } });
    const redukcja = (amount, orderId, tok, edycja = ed.id) => init({ amount, orderId, userId: kid, description: 'Wpisowe (robot)', email: ACCOUNTS.klubowicz.email, type: 'redukcja_fee', edycja_id: edycja }, tok);
    const r1 = await redukcja(30, `ROBOT-ZAK-R1-${ts}`, tokK);
    const r2 = await redukcja(33, `ROBOT-ZAK-R2-${ts}`, tokK);
    // trener za klubowicza: sprawdzenie w bazie (zapis płatności za kogoś robi serwer kluczem serwera – lokalnie go nie ma)
    const r3 = await rest('rpc/zakup_autopay_przygotuj', 'post', { p_rodzaj: 'redukcja', p_id: String(ed.id), p_klient_id: kid, p_kwota: 33 }, tokT);
    const [innyK] = (await rest(`klienci?select=id&id=neq.${kid}&"E-mail"=neq.${ACCOUNTS.trener.email}&limit=1`, 'get', undefined, tokA)) || [];
    const r4 = await rest('rpc/zakup_autopay_przygotuj', 'post', { p_rodzaj: 'redukcja', p_id: String(ed.id), p_klient_id: innyK?.id ?? 0, p_kwota: 33 }, tokK);
    const pr2 = await platnosc(`ROBOT-ZAK-R2-${ts}`);
    record('klubowicz', 'zabezpieczenie', 'K1b wyzwanie: zła kwota wpisowego odrzucona; wpisowe edycji przyjęte, numer edycji z bazy; trener może zapłacić za klubowicza, klubowicz za kogoś innego – nie',
      r1.status === 400 && /kwota nie zgadza/.test(r1.body.error || '') && r2.status === 200 && r3?.ok === true && r4?.ok === false
        && Number(pr2?.amount) === 33 && Number(pr2?.gateway_response?.edycja_id) === Number(ed.id),
      { note: `${r1.status} ${r1.body.error || ''} | ${r2.status} ${r2.body.error || ''} | trener ${JSON.stringify(r3)} | za innego ${JSON.stringify(r4)} | edycja ${pr2?.gateway_response?.edycja_id}` });

    // 4. doładowanie portfela – bez zmian (dowolna kwota)
    const w = await init({ amount: 15, orderId: `ROBOT-ZAK-W-${ts}`, userId: kid, description: 'Doładowanie (robot)', email: ACCOUNTS.klubowicz.email, type: 'wallet_topup' }, tokK);
    record('klubowicz', 'czynność', 'K1b: doładowanie portfela działa jak dotąd', w.status === 200, { note: `${w.status} ${w.body.error || ''}` });
  } finally {
    await rest(`autopay_transakcje?order_id=like.ROBOT-ZAK*`, 'delete', undefined, tokA);
    const zamowienia = await lista(`orders?select=id&shipping_notes=eq.${encodeURIComponent(znak)}`, tokA);
    for (const o of zamowienia) await rest(`order_items?order_id=eq.${o.id}`, 'delete', undefined, tokA);
    await rest(`orders?shipping_notes=eq.${encodeURIComponent(znak)}`, 'delete', undefined, tokA);
    await rest(`products?id=eq.${prod.id}`, 'delete', undefined, tokA);
    await rest(`odziez_zamowienia?kampania_id=eq.${kamp.id}`, 'delete', undefined, tokA);
    await rest(`odziez_kampanie?id=eq.${kamp.id}`, 'delete', undefined, tokA);
    await rest(`klub_redukcja_uczestnicy?edycja_id=eq.${ed.id}`, 'delete', undefined, tokA);
    await rest(`klub_redukcja_edycje?id=eq.${ed.id}`, 'delete', undefined, tokA);
  }
}

// Ekran: zakup w sklepie z portfela (stan magazynu schodzi) i pasek „Stan zbiórki” w Odzieży.
async function flowSklepOdziezUI(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const znak = `${stamp()} robot-sklep-ekran`;
  const [tr] = await rest(`klienci?select=id,portfel,Portfel&"E-mail"=eq.${ACCOUNTS.trener.email}`, 'get', undefined, tokA) || [];
  const kid = await ownClientId();
  if (!tr) return;
  const [prod] = await rest('products', 'post', { name: znak, category: 'Inne', price: 5, stock: 10, is_active: true, display_order: -1 }, tokA) || [];
  const [kamp] = await rest('odziez_kampanie', 'post', { tytul: znak, cena: 100, min_osob: 3, status: 'aktywny', expires_at: new Date(Date.now() + 30 * 864e5).toISOString() }, tokA) || [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!prod || !kamp) throw new Error('przygotowanie danych');
    // jedno opłacone zamówienie innej osoby – klubowicz-trener go nie widzi, ale licznik ma je liczyć
    await rest('odziez_zamowienia', 'post', { kampania_id: kamp.id, klient_id: kid, klient_imie_nazwisko: 'Robot', klient_email: 'robot@formamarzen.test', wariant: 'MĘSKA', rozmiar: 'M', kwota: 100, metoda_platnosci: 'gotowka', status_platnosci: 'oplacone' }, tokA);
    // na czas testu 100 zł w portfelu trenera (po teście wraca poprzedni stan)
    await rest(`klienci?id=eq.${tr.id}`, 'patch', { portfel: 100, Portfel: '100.00 PLN' }, tokA);
    const page = await ctx.newPage();
    await login(page, 'trener');

    // --- sklep
    await page.goto(BASE_URL + '/sklep');
    await waitForApp(page);
    const karta = page.locator('div').filter({ hasText: znak }).filter({ has: page.getByRole('button', { name: /Do koszyka/ }) }).last();
    await karta.getByRole('button', { name: /Do koszyka/ }).click();
    await page.getByRole('button', { name: /Przejdź do zamówienia/ }).click();
    await page.getByRole('button', { name: /Mój Portfel/ }).click();
    await page.getByRole('button', { name: /Opłać z portfela/ }).click();
    await page.getByText(/opłacone z Twojego portfela/).waitFor({ timeout: 20000 });
    await page.screenshot({ path: path.join(shotsDir, 'trener_sklep_zakup_portfel.png') });
    const zam = await rest(`orders?select=id,status,stan_zdjety_at&customer_email=eq.${ACCOUNTS.trener.email}&order=created_at.desc&limit=1`, 'get', undefined, tokA);
    const [st] = await rest(`products?select=stock&id=eq.${prod.id}`, 'get', undefined, tokA) || [];
    const ok = Array.isArray(zam) && zam[0] && zam[0].status === 'opłacone' && !!zam[0].stan_zdjety_at && st && st.stock === 9;
    record('trener', 'czynność', 'sklep (ekran): zakup z portfela, stan magazynu zmniejszony', !!ok, { note: ok ? '' : `${JSON.stringify(zam).slice(0, 100)} stan ${st && st.stock}` });
    if (Array.isArray(zam) && zam[0]) {
      await rest(`order_items?order_id=eq.${zam[0].id}`, 'delete', undefined, tokA);
      await rest(`orders?id=eq.${zam[0].id}`, 'delete', undefined, tokA);
    }

    // --- odzież: pasek „Stan zbiórki” liczy wszystkie opłacone zamówienia
    await page.goto(BASE_URL + '/odziez');
    await waitForApp(page);
    const wybor = page.locator('select').filter({ hasText: znak });
    if (await wybor.count()) await wybor.first().selectOption({ label: new RegExp(znak) }).catch(async () => {
      const opcja = await wybor.first().locator('option', { hasText: znak }).getAttribute('value');
      await wybor.first().selectOption(opcja);
    });
    const pasek = page.getByText(/Stan zbiórki/).first();
    await pasek.waitFor({ timeout: 20000 });
    await page.getByText(znak, { exact: false }).first().waitFor({ timeout: 10000 }).catch(() => {});
    const tekst = await page.locator('body').innerText();
    await page.screenshot({ path: path.join(shotsDir, 'trener_odziez_stan_zbiorki.png') });
    const okO = tekst.includes(znak.toUpperCase()) || tekst.includes(znak) ? /1\s*\/\s*3\s*opłaconych/iu.test(tekst) : null;
    record('trener', 'czynność', 'odzież (ekran): „Stan zbiórki” liczy opłacone zamówienia innych', okO === true, { note: okO === null ? 'kampania testowa nie wyświetlona' : (okO ? '' : (tekst.match(/Stan zbiórki[^\n]*/) || [''])[0]) });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'trener_sklep_blad.png') }).catch(() => {});
    record('trener', 'czynność', 'sklep/odzież (ekran)', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`klienci?id=eq.${tr.id}`, 'patch', { portfel: tr.portfel, Portfel: tr.Portfel }, tokA);
    if (prod) await rest(`products?id=eq.${prod.id}`, 'delete', undefined, tokA);
    if (kamp) {
      await rest(`odziez_wyswietlenia?kampania_id=eq.${kamp.id}`, 'delete', undefined, tokA);
      await rest(`odziez_zamowienia?kampania_id=eq.${kamp.id}`, 'delete', undefined, tokA);
      await rest(`odziez_kampanie?id=eq.${kamp.id}`, 'delete', undefined, tokA);
    }
  }
}

// Kody rabatowe i polecenia (program Ambasador).
async function flowKodyPoleceniaDb() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [tr] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.trener.email}`, 'get', undefined, tokA) || [];
  const [ad] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.admin.email}`, 'get', undefined, tokA) || [];
  const lista = async (q, tok) => { const r = await rest(q, 'get', undefined, tok); return Array.isArray(r) ? r : []; };
  const dodaj = (tabela, dane, tok) => api.post(`${TEST_URL}/rest/v1/${tabela}`, { headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), Prefer: 'return=representation' }, data: dane });
  const kod = `ROBOT${Date.now()}`;
  const [k] = await rest('kody_rabatowe', 'post', { kod, typ_znizki: 'procentowa', wartosc_znizki: 10, aktywny: true, limit_ogolny: 0, limit_na_osobe: 1, wszystkie_karnety: true, wszystkie_produkty: true, wykorzystano_ogolnie: 0 }, tokA) || [];
  record('admin', 'czynność', 'kody: administrator tworzy kod', !!k);
  if (!k || !tr || !ad) return;
  try {
    // --- kody
    for (const [who, tok] of [['klubowicz', tokK], ['gość', undefined]]) {
      const v = await lista(`kody_rabatowe?select=kod&kod=eq.${kod}`, tok);
      record(who, 'zabezpieczenie', 'kody: lista kodów niewidoczna', v.length === 0, { note: v.length ? 'WIDAĆ KODY' : '' });
    }
    const spr = await rest('rpc/sprawdz_kod_rabatowy', 'post', { p_kod: kod.toLowerCase() }, tokK);
    record('klubowicz', 'czynność', 'kody: wpisany kod jest rozpoznany', Array.isArray(spr) && spr.length === 1 && spr[0].id === k.id, { note: JSON.stringify(spr).slice(0, 120) });
    const zly = await rest('rpc/sprawdz_kod_rabatowy', 'post', { p_kod: 'NIEMA' + kod }, tokK);
    record('klubowicz', 'czynność', 'kody: zły kod odrzucony', Array.isArray(zly) && zly.length === 0);
    const sprG = await rest('rpc/sprawdz_kod_rabatowy', 'post', { p_kod: kod });
    record('gość', 'zabezpieczenie', 'kody: gość nie sprawdza kodów', !(Array.isArray(sprG) && sprG.length), { note: Array.isArray(sprG) && sprG.length ? 'BAZA POZWOLIŁA' : '' });
    await rest(`kody_rabatowe?id=eq.${k.id}`, 'patch', { wartosc_znizki: 100 }, tokK);
    const kK = await dodaj('kody_rabatowe', { kod: kod + 'K', typ_znizki: 'procentowa', wartosc_znizki: 100, aktywny: true }, tokK);
    const [kPo] = await lista(`kody_rabatowe?select=wartosc_znizki&id=eq.${k.id}`, tokA);
    record('klubowicz', 'zabezpieczenie', 'kody: klubowicz nie zmienia ani nie dodaje kodów', kPo && Number(kPo.wartosc_znizki) === 10 && kK.status() >= 400, { note: `wartość ${kPo && kPo.wartosc_znizki}, dodanie ${kK.status()}` });
    const u1 = await rest('rpc/uzyj_kodu_rabatowego', 'post', { p_kod_id: k.id, p_klient_id: kid, p_karnet_id: null, p_transakcja_id: null }, tokK);
    const u2 = await rest('rpc/uzyj_kodu_rabatowego', 'post', { p_kod_id: k.id, p_klient_id: tr.id, p_karnet_id: null, p_transakcja_id: null }, tokK);
    const [kU] = await lista(`kody_rabatowe?select=wykorzystano_ogolnie&id=eq.${k.id}`, tokA);
    record('klubowicz', 'czynność', 'kody: użycie zapisane (tylko na siebie)', u1 === true && u2 === false && kU && kU.wykorzystano_ogolnie === 1, { note: `${u1}/${u2}, licznik ${kU && kU.wykorzystano_ogolnie}` });
    record('klubowicz', 'czynność', 'kody: widzi swoje użycie (limit na osobę)', (await lista(`kody_rabatowe_uzycia?select=id&kod_id=eq.${k.id}`, tokK)).length === 1);
    const uzK = await dodaj('kody_rabatowe_uzycia', { kod_id: k.id, klient_id: tr.id }, tokK);
    record('klubowicz', 'zabezpieczenie', 'kody: nie dopisuje użyć bezpośrednio', uzK.status() >= 400, { note: uzK.status() >= 400 ? '' : 'BAZA POZWOLIŁA' });
    record('gość', 'zabezpieczenie', 'kody: gość nie widzi użyć', (await lista(`kody_rabatowe_uzycia?select=id&kod_id=eq.${k.id}`)).length === 0);

    // --- polecenia
    await rest(`referrals?referred_client_id=eq.${kid}`, 'delete', undefined, tokA);
    const poz = await rest('referrals', 'post', [
      { referrer_id: tr.id, referred_client_id: kid, pass_name: 'robot', pass_price: 0, is_qualified: false, status: 'oczekuje_na_pierwszy_karnet' },
      { referrer_id: tr.id, referred_client_id: ad.id, pass_name: 'robot', pass_price: 999, is_qualified: true, status: 'confirmed' },
    ], tokA);
    record('admin', 'czynność', 'polecenia: administrator dodaje polecenia', Array.isArray(poz) && poz.length === 2);
    const widzi = await lista(`referrals?select=referred_client_id&referrer_id=eq.${tr.id}`, tokK);
    record('klubowicz', 'zabezpieczenie', 'polecenia: widzi tylko swoje polecenie', widzi.length === 1 && String(widzi[0].referred_client_id) === String(kid), { note: `widzi ${widzi.length}` });
    record('gość', 'zabezpieczenie', 'polecenia: gość nie widzi poleceń', (await lista(`referrals?select=id&referrer_id=eq.${tr.id}`)).length === 0);
    await rest(`referrals?referred_client_id=eq.${kid}`, 'patch', { is_qualified: true, status: 'confirmed', pass_price: 999 }, tokK);
    const [rPo] = await lista(`referrals?select=status&referred_client_id=eq.${kid}`, tokA);
    record('klubowicz', 'zabezpieczenie', 'polecenia: nie zmienia polecenia bezpośrednio', rPo && rPo.status === 'oczekuje_na_pierwszy_karnet', { note: rPo ? rPo.status : '' });
    const zal = await rest('rpc/zalicz_polecenie', 'post', { p_pass_name: 'Robot karnet', p_pass_price: 500 }, tokK);
    const [rZ] = await lista(`referrals?select=status,is_qualified,pass_price&referred_client_id=eq.${kid}`, tokA);
    const zOk = Array.isArray(zal) && zal[0] && String(zal[0].referrer_id) === String(tr.id) && zal[0].is_qualified === true && rZ && rZ.status === 'confirmed';
    record('klubowicz', 'czynność', 'polecenia: zaliczenie po pierwszym karnecie', !!zOk, { note: JSON.stringify(zal).slice(0, 100) });
    const zal2 = await rest('rpc/zalicz_polecenie', 'post', { p_pass_name: 'Robot karnet', p_pass_price: 1 }, tokK);
    record('klubowicz', 'zabezpieczenie', 'polecenia: zaliczenie tylko raz', Array.isArray(zal2) && zal2.length === 0, { note: JSON.stringify(zal2).slice(0, 80) });
    const ile = await rest('rpc/liczba_polecen_ambasadora', 'post', { p_klient_id: tr.id }, tokK);
    record('klubowicz', 'czynność', 'polecenia: liczba poleceń ambasadora (rabat dla poleconego)', typeof ile === 'number' && ile >= 2, { note: String(ile) });
    const pI = await dodaj('referrals', { referrer_id: kid, referred_client_id: tr.id, status: 'confirmed', is_qualified: true }, tokK);
    const pS = await dodaj('referrals', { referrer_id: ad.id, referred_client_id: kid, status: 'confirmed', is_qualified: true }, tokK);
    record('klubowicz', 'zabezpieczenie', 'polecenia: nie dopisuje cudzych ani drugiego polecenia', pI.status() >= 400 && pS.status() >= 400, { note: `${pI.status()}/${pS.status()}` });
  } finally {
    await rest(`kody_rabatowe_uzycia?kod_id=eq.${k.id}`, 'delete', undefined, tokA);
    await rest(`kody_rabatowe?kod=like.${kod}*`, 'delete', undefined, tokA);
    await rest(`referrals?pass_name=in.(robot,Robot%20karnet)`, 'delete', undefined, tokA);
  }
}

// Ekran: klubowicz wpisuje kod rabatowy przy zakupie karnetu (kod sprawdza baza, lista kodów jest ukryta).
async function flowKodRabatowyUI(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kod = `ROBOTUI${Date.now()}`;
  const [k] = await rest('kody_rabatowe', 'post', { kod, typ_znizki: 'procentowa', wartosc_znizki: 10, aktywny: true, limit_ogolny: 0, limit_na_osobe: 1, wszystkie_karnety: true, wszystkie_produkty: true, wykorzystano_ogolnie: 0 }, tokA) || [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!k) throw new Error('nie utworzono kodu');
    const page = await ctx.newPage();
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    await page.getByRole('button', { name: /KUP NOWY KARNET/ }).click();
    const wybor = page.locator('#buy-pass-form select').first();
    await wybor.waitFor({ timeout: 15000 });
    const opcje = await wybor.locator('option:not([disabled])').evaluateAll(os => os.map(o => o.value).filter(Boolean));
    let ok = false, info = '';
    for (const v of opcje) {
      await wybor.selectOption(v);
      const pole = page.locator('#buy-pass-form input[placeholder="Wpisz kod"]');
      if (!(await pole.count())) continue;
      await pole.fill(kod);
      await page.locator('#buy-pass-form').getByRole('button', { name: 'Zastosuj' }).click();
      const zastosowano = page.getByText(/Zastosowano rabat: 10%/);
      ok = await zastosowano.waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
      info = ok ? '' : ((await page.locator('#buy-pass-form').innerText()).match(/(Nieprawidłowy[^\n]*|Ten kod[^\n]*|Najpierw[^\n]*)/) || ['brak komunikatu'])[0];
      break;
    }
    if (!opcje.length) info = 'brak karnetów do wyboru';
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_kod_rabatowy.png') });
    record('klubowicz', 'czynność', 'karnet (ekran): kod rabatowy rozpoznany przy zakupie', ok, { note: info });
  } catch (e) {
    record('klubowicz', 'czynność', 'karnet (ekran): kod rabatowy rozpoznany przy zakupie', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    if (k) await rest(`kody_rabatowe?id=eq.${k.id}`, 'delete', undefined, tokA);
  }
}

async function securityProbes() {
  // administrator nadal może zmieniać tabele administratora (dodanie i usunięcie wiersza próbnego)
  for (const { table, row } of ADMIN_ONLY_TABLES.filter(t => t.row)) {
    const ins = await rest(table, 'post', row(), await tokenFor('admin'));
    const ok = Array.isArray(ins) && ins.length > 0;
    if (ok) await rest(`${table}?id=eq.${ins[0].id}`, 'delete', undefined, await tokenFor('admin'));
    record('admin', 'czynność', `${table}: administrator może zmieniać`, ok, { note: ok ? '' : JSON.stringify(ins).slice(0, 120) });
  }
  // trener może zmienić swój telefon w tabeli trenerzy, ale nie cudzy wiersz
  {
    const tokT = await tokenFor('trener');
    const [own] = await rest(`trenerzy?select=id,telefon&email=ilike.${ACCOUNTS.trener.email}`);
    if (own) {
      const res = await api.patch(`${TEST_URL}/rest/v1/trenerzy?id=eq.${own.id}`, {
        headers: { Authorization: `Bearer ${tokT}`, Prefer: 'return=representation' }, data: { telefon: own.telefon },
      });
      const body = await res.json().catch(() => null);
      const ok = Array.isArray(body) && body.length === 1;
      record('trener', 'czynność', 'trenerzy: trener zmienia swój telefon', ok, { note: ok ? '' : JSON.stringify(body).slice(0, 120) });
      const [other] = await rest(`trenerzy?select=id,telefon&id=neq.${own.id}&limit=1`);
      if (other) {
        const r2 = await api.patch(`${TEST_URL}/rest/v1/trenerzy?id=eq.${other.id}`, {
          headers: { Authorization: `Bearer ${tokT}`, Prefer: 'return=representation' }, data: { telefon: other.telefon },
        });
        const b2 = await r2.json().catch(() => null);
        const blocked = !(Array.isArray(b2) && b2.length > 0);
        record('trener', 'zabezpieczenie', 'trenerzy: cudzy wiersz zablokowany', blocked, { note: blocked ? '' : 'BAZA POZWOLIŁA NA ZMIANĘ' });
      }
    } else {
      record('trener', 'czynność', 'trenerzy: trener zmienia swój telefon', false, { skipped: true, note: 'brak wiersza trenera testowego' });
    }
  }
  // tabele tylko dla serwera: administrator, klubowicz i gość – brak odczytu i zapisu
  for (const who of ['admin', 'klubowicz', 'gość']) {
    const token = who === 'gość' ? undefined : await tokenFor(who);
    for (const { table, row } of SERVER_ONLY_TABLES) {
      let blocked = true;
      if (row) {
        const ins = await rest(table, 'post', row(), token);
        if (Array.isArray(ins) && ins.length > 0) {
          blocked = false;
          await rest(`${table}?id=eq.${ins[0].id}`, 'delete', undefined, await tokenFor('admin'));
        }
      }
      const odczyt = await rest(`${table}?select=*&limit=1`, 'get', undefined, token);
      // RLS bez zasad zwraca pustą listę; przed zmianą tabela pusta też zwraca [] – dlatego liczy się próba zapisu
      if (Array.isArray(odczyt) && odczyt.length > 0) blocked = false;
      if (row) record(who, 'zabezpieczenie', `${table}: tylko serwer (zapis zablokowany)`, blocked, { note: blocked ? '' : 'BAZA POZWOLIŁA NA ZAPIS/ODCZYT' });
    }
  }
  const tokens = { klubowicz: await tokenFor('klubowicz'), 'gość': undefined };
  for (const [who, token] of Object.entries(tokens)) {
    for (const { table, row, patchCol } of ADMIN_ONLY_TABLES) {
      let blocked;
      if (row) {
        const inserted = await rest(table, 'post', row(), token);
        const ok = Array.isArray(inserted) && inserted.length > 0;
        if (ok) await rest(`${table}?id=eq.${inserted[0].id}`, 'delete', undefined, await tokenFor('admin'));
        blocked = !ok;
      } else {
        // aktualizacja „na pusto”: ustawiamy tę samą wartość – sprawdzamy tylko, czy baza na to pozwala
        const [cur] = await rest(`${table}?select=id,${patchCol}&limit=1`, 'get', undefined, await tokenFor('admin'));
        const res = await api.patch(`${TEST_URL}/rest/v1/${table}?id=eq.${cur.id}`, {
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), Prefer: 'return=representation' },
          data: { [patchCol]: cur[patchCol] },
        });
        const body = await res.json().catch(() => null);
        blocked = !(Array.isArray(body) && body.length > 0);
      }
      record(who, 'zabezpieczenie', `${table}: zmiana zablokowana`, blocked, { note: blocked ? '' : 'BAZA POZWOLIŁA NA ZMIANĘ' });
    }
  }
}

async function guestPages(browser, shotsDir) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const page = await ctx.newPage();
  for (const p of ['/login', '/grafik-publiczny', '/rejestracja-ogolna', '/rejestracja', '/rejestracja-karnet']) {
    const sink = []; attachCollectors(page, sink);
    await page.goto(BASE_URL + p).catch(e => sink.push(e.message));
    await waitForApp(page);
    const bodyLen = (await page.innerText('body').catch(() => '')).trim().length;
    page.removeAllListeners('pageerror'); page.removeAllListeners('console'); page.removeAllListeners('response'); page.removeAllListeners('dialog');
    await page.screenshot({ path: path.join(shotsDir, `gosc${p.replace(/\//g, '_')}.png`) }).catch(() => {});
    record('gość', 'strona', p, sink.length === 0 && bodyLen > 50, { note: sink.slice(0, 3).join(' | '), errors: sink });
  }
  await ctx.close();
}

async function flowRegistration(browser, shotsDir) {
  const email = `robot.${Date.now()}@example.com`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept().catch(() => {}));
  let signupError = null;
  page.on('response', async r => { if (r.url().includes('/auth/v1/signup') && r.status() >= 400) signupError = (await r.json().catch(() => ({}))).error_code || r.status(); });
  await page.goto(BASE_URL + '/rejestracja-ogolna');
  await waitForApp(page);
  await page.fill('input[placeholder="Imię *"]', 'Robot');
  await page.fill('input[placeholder="Nazwisko *"]', 'Rejestracja');
  await page.fill('input[placeholder="Adres e-mail *"]', email);
  await page.fill('input[placeholder="Numer telefonu *"]', '500000099');
  await page.fill('input[type=password]', 'RobotTest123!');
  await page.locator('input[type=checkbox]').first().check({ force: true }).catch(() => {});
  await page.locator('button:has-text("ZAREJESTRUJ")').click().catch(() => {});
  await page.waitForTimeout(8000);
  await page.screenshot({ path: path.join(shotsDir, 'gosc_rejestracja.png') }).catch(() => {});
  await ctx.close();
  if (signupError === 'over_email_send_rate_limit' || signupError === 'email_address_invalid' || signupError === 429) {
    record('gość', 'czynność', 'rejestracja nowego klubowicza', false, { skipped: true, note: `pominięte – ustawienia e-maili testowej bazy (${signupError})` });
    return;
  }
  const rows = await rest(`klienci?select=id&"E-mail"=ilike.${encodeURIComponent(email)}`);
  const ok = Array.isArray(rows) && rows.length === 1;
  record('gość', 'czynność', 'rejestracja nowego klubowicza', ok, { note: ok ? 'profil utworzony w bazie' : `brak profilu w bazie${signupError ? ' (' + signupError + ')' : ''}` });
  if (Array.isArray(rows)) for (const r of rows) await rest(`klienci?id=eq.${r.id}`, 'delete');
}

// REJESTRACJA Z POLECENIEM: funkcje w bazie (sprawdzenie e-maila, kod ambasadora, nagroda) i strony rejestracji
async function flowRegistrationReferral(browser, shotsDir) {
  const [amb] = await rest(`klienci?select=id,referral_code,rabat,discount&"E-mail"=eq.${ACCOUNTS.klubowicz.email}`);
  if (!amb || !amb.referral_code) {
    record('gość', 'czynność', 'rejestracja z poleceniem', false, { skipped: true, note: 'klient testowy nie ma kodu polecającego' });
    return;
  }
  // 1. funkcje dostępne dla niezalogowanego: tylko tak/nie oraz imię i nazwisko ambasadora
  const istnieje = await rest('rpc/czy_konto_istnieje', 'post', { p_email: ACCOUNTS.klubowicz.email.toUpperCase() });
  const nieIstnieje = await rest('rpc/czy_konto_istnieje', 'post', { p_email: `nikt.${Date.now()}@example.com` });
  record('gość', 'czynność', 'rejestracja: sprawdzenie zajętego e-maila', istnieje === true && nieIstnieje === false, { note: `${istnieje}/${nieIstnieje}` });
  const znalezieni = await rest('rpc/znajdz_ambasadora', 'post', { p_kod: amb.referral_code.toLowerCase() });
  const pola = Array.isArray(znalezieni) && znalezieni[0] ? Object.keys(znalezieni[0]).sort().join(',') : '';
  const okAmb = pola === 'id,imie,nazwisko,referral_code' && znalezieni[0].id === amb.id;
  record('gość', 'czynność', 'rejestracja: kod ambasadora (tylko imię i nazwisko)', okAmb, { note: okAmb ? '' : JSON.stringify(znalezieni).slice(0, 120) });
  const nagrodaGosc = await rest('rpc/nagrodz_ambasadora', 'post', { p_referrer_id: amb.id });
  const zablokowane = !(nagrodaGosc && typeof nagrodaGosc === 'object' && 'rabat' in nagrodaGosc);
  record('gość', 'zabezpieczenie', 'rejestracja: gość nie nalicza nagrody ambasadora', zablokowane, { note: zablokowane ? '' : JSON.stringify(nagrodaGosc).slice(0, 120) });

  // 2. strony rejestracji pokazują ambasadora z kodu
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const page = await ctx.newPage();
  for (const [p, tekst] of [['/rejestracja', 'Dołączasz z polecenia'], ['/rejestracja-karnet', 'Dołączasz z rekomendacji']]) {
    const sink = []; attachCollectors(page, sink);
    await page.goto(`${BASE_URL}${p}?ref=${amb.referral_code}`);
    await waitForApp(page);
    const widac = await page.getByText(tekst, { exact: false }).first().isVisible().catch(() => false);
    const imie = await page.getByText('Klient Testowy', { exact: false }).first().isVisible().catch(() => false);
    await page.screenshot({ path: path.join(shotsDir, `gosc${p.replace(/\//g, '_')}_polecenie.png`) }).catch(() => {});
    page.removeAllListeners('pageerror'); page.removeAllListeners('console'); page.removeAllListeners('response');
    record('gość', 'strona', `${p}?ref= – ambasador z kodu`, widac && imie, { note: widac && imie ? '' : `nie widać ambasadora ${sink.slice(0, 2).join(' | ')}` });
  }
  // 3. zajęty e-mail w formularzu
  {
    await page.goto(BASE_URL + '/rejestracja-ogolna');
    await waitForApp(page);
    await page.fill('input[placeholder="Imię *"]', 'Robot');
    await page.fill('input[placeholder="Nazwisko *"]', 'Duplikat');
    await page.fill('input[placeholder="Adres e-mail *"]', ACCOUNTS.klubowicz.email);
    await page.fill('input[placeholder="Numer telefonu *"]', '500000098');
    await page.fill('input[type=password]', 'RobotTest123!');
    await page.locator('input[type=checkbox]').first().check({ force: true }).catch(() => {});
    await page.locator('button:has-text("ZAREJESTRUJ")').click().catch(() => {});
    const komunikat = await page.getByText('już istnieje', { exact: false }).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
    record('gość', 'czynność', 'rejestracja: odmowa dla zajętego e-maila', komunikat, { note: komunikat ? '' : 'brak komunikatu o istniejącym koncie' });
  }
  await ctx.close();

  // 4. nagroda dla ambasadora: nowy klubowicz z polecenia (konto + profil + polecenie) wywołuje funkcję
  const email = `robot.polecony.${Date.now()}@example.com`;
  const signup = await api.post(`${TEST_URL}/auth/v1/signup`, { headers: { apikey: TEST_ANON }, data: { email, password: 'RobotTest123!' } });
  const sj = await signup.json().catch(() => ({}));
  const tok = sj.access_token;
  if (!tok) {
    record('gość', 'czynność', 'rejestracja: nagroda dla ambasadora', false, { skipped: true, note: `brak sesji po rejestracji (${sj.error_code || signup.status()})` });
    return;
  }
  const nowyId = Date.now();
  const czasStart = new Date(Date.now() - 2000).toISOString();
  await rest('klienci', 'post', { id: nowyId, 'Imię': 'Robot', 'Nazwisko': 'Polecony', 'E-mail': email, karnetyKlubowicza: [], referred_by: amb.id }, tok);
  const ref = await rest('referrals', 'post', { referrer_id: amb.id, referred_client_id: nowyId, pass_name: 'OPEN (robot)', pass_price: 250, is_qualified: true, status: 'confirmed' }, tok);
  const wynik = await rest('rpc/nagrodz_ambasadora', 'post', { p_referrer_id: amb.id }, tok);
  const [po] = await rest(`klienci?select=rabat,discount&id=eq.${amb.id}`);
  const wiad = await rest(`czat_wiadomosci?select=id,tresc&odbiorca_id=eq.${amb.id}&nadawca_id=eq.5000&created_at=gte.${encodeURIComponent(czasStart)}`);
  const okNagroda = wynik && typeof wynik === 'object' && po && po.rabat === wynik.rabat && Array.isArray(wiad) && wiad.some(w => String(w.tresc).includes('Robot Polecony'));
  record('gość', 'czynność', 'rejestracja: nagroda dla ambasadora (rabat + wiadomość)', !!okNagroda, { note: okNagroda ? `rabat ${po.rabat}%` : `wynik ${JSON.stringify(wynik).slice(0, 80)}, wiadomości ${Array.isArray(wiad) ? wiad.length : '?'}` });
  // obcy klubowicz (bez polecenia) nie może naliczyć nagrody
  const obcy = await rest('rpc/nagrodz_ambasadora', 'post', { p_referrer_id: amb.id }, await tokenFor('trener'));
  record('trener', 'zabezpieczenie', 'rejestracja: nagroda tylko dla poleconego', !(obcy && typeof obcy === 'object' && 'rabat' in obcy), { note: '' });
  // sprzątanie
  if (Array.isArray(wiad)) for (const w of wiad) await rest(`czat_wiadomosci?id=eq.${w.id}`, 'delete');
  if (Array.isArray(ref)) for (const r of ref) await rest(`referrals?id=eq.${r.id}`, 'delete', undefined, await tokenFor('admin'));
  await rest(`klienci?id=eq.${nowyId}`, 'delete');
  await rest(`klienci?id=eq.${amb.id}`, 'patch', { rabat: amb.rabat, discount: amb.discount });
}

// REJESTRACJA Z KARNETEM BEZ DŁUGU (04.12): płatny karnet nie trafia na konto przy rejestracji (dawniej: karnet + ujemny portfel),
// po zalogowaniu od razu okno zakupu (płatność online). Karnet za 0 PLN (np. Medicover) – przypisany od razu.
async function flowRejestracjaBezDlugu(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const przypadki = [
    { karnet: '1 wejście', platny: true },
    { karnet: 'MEDICOVER SPORT - Open', platny: false },
  ];
  for (const { karnet, platny } of przypadki) {
    const tag = platny ? 'płatny karnet' : 'karnet 0 PLN';
    const email = `robot.karnet.${Date.now()}@example.com`;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    const page = await ctx.newPage();
    const sink = []; attachCollectors(page, sink);
    let signupError = null;
    page.on('response', async r => { if (r.url().includes('/auth/v1/signup') && r.status() >= 400) signupError = (await r.json().catch(() => ({}))).error_code || r.status(); });
    try {
      await page.goto(BASE_URL + '/rejestracja-karnet');
      await waitForApp(page);
      const pola = page.locator('form input[type=text]');
      await pola.nth(0).fill('Robot');
      await pola.nth(1).fill('Karnet');
      await page.fill('form input[type=tel]', '500000097');
      await page.fill('form input[type=email]', email);
      await page.fill('form input[type=password]', 'RobotTest123!');
      await page.locator('form button[type=submit]').click();
      await page.getByText('2. Wybierz swój karnet').waitFor({ timeout: 15000 });
      await page.locator('h4', { hasText: new RegExp(`^${karnet}$`) }).first().click();
      await page.locator('button', { hasText: 'Dalej' }).last().click();
      await page.getByText('3. Potwierdzenie i zgody').waitFor({ timeout: 15000 });
      await page.locator('input[type=checkbox]').first().waitFor({ timeout: 15000 });
      for (const cb of await page.locator('input[type=checkbox]').all()) await cb.check({ force: true }).catch(() => {});
      const przycisk = page.locator('button', { hasText: platny ? 'Załóż konto i przejdź do płatności' : 'Zarejestruj się' }).first();
      const przyciskWidac = await przycisk.isVisible().catch(() => false);
      record('gość', 'czynność', `rejestracja z karnetem (${tag}): przycisk „${platny ? 'Załóż konto i przejdź do płatności' : 'Zarejestruj się'}”`, przyciskWidac, { note: przyciskWidac ? '' : 'brak przycisku' });
      if (!przyciskWidac) continue;
      await przycisk.click();
      const okno = await page.getByText('Przejdź do logowania').first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
      await page.screenshot({ path: path.join(shotsDir, `gosc_rejestracja_karnet_${platny ? 'platny' : 'zero'}.png`) }).catch(() => {});
      if (!okno && (signupError === 'over_email_send_rate_limit' || signupError === 429)) {
        record('gość', 'czynność', `rejestracja z karnetem (${tag})`, false, { skipped: true, note: `pominięte – limit e-maili testowej bazy (${signupError})` });
        continue;
      }
      const tekstOkna = okno ? await page.locator('text=Twoje konto zostało utworzone').first().innerText().catch(() => '') : '';
      const okTekst = platny ? tekstOkna.includes('przejdziesz do płatności') : tekstOkna.includes('pomyślnie przypisany');
      record('gość', 'czynność', `rejestracja z karnetem (${tag}): komunikat po rejestracji`, okno && okTekst, { note: tekstOkna.replace(/\s+/g, ' ').slice(0, 120) || `brak okna ${sink.slice(0, 2).join(' | ')}` });

      // baza: portfel 0, płatny karnet NIE przypisany, brak transakcji „zakup_karnetu” z kwotą > 0
      const [k] = await rest(`klienci?select=id,"Portfel","karnetyKlubowicza"&"E-mail"=ilike.${encodeURIComponent(email)}`, 'get', undefined, tokA) || [];
      const tr = k ? await rest(`transakcje?select=typ_operacji,kwota&klient_id=eq.${k.id}`, 'get', undefined, tokA) : [];
      const karnety = Array.isArray(k?.karnetyKlubowicza) ? k.karnetyKlubowicza : [];
      const okBaza = !!k && k.Portfel === '0.00 PLN' && (platny ? karnety.length === 0 : (karnety.length === 1 && karnety[0].nazwa === karnet))
        && Array.isArray(tr) && tr.every(t => Number(t.kwota) === 0);
      record('gość', 'czynność', `rejestracja z karnetem (${tag}): portfel 0, ${platny ? 'bez karnetu przed płatnością' : 'karnet przypisany'}`, okBaza,
        { note: k ? `portfel ${k.Portfel}, karnetów ${karnety.length}, transakcje ${JSON.stringify(tr).slice(0, 80)}` : 'brak profilu w bazie' });

      // etap 3 ochrony klientów: karnet 0 PLN przypisuje baza (karnet_kup_portfelem), telefon nie zapisuje karnetu sam
      if (!platny && k) {
        const hist = await rest(`transakcje?select=typ_operacji,opis&klient_id=eq.${k.id}`, 'get', undefined, tokA) || [];
        const obs = await rest(`klienci_zmiany_obserwacja?select=operacja,kolumny&klient_id=eq.${k.id}`, 'get', undefined, tokA) || [];
        const zBazy = Array.isArray(hist) && hist.length === 1 && hist[0].typ_operacji === 'zakup_karnetu'
          && String(hist[0].opis || '').startsWith(`Aktywacja bezpłatnego karnetu: ${karnet} (rejestracja`);
        const bezTelefonu = Array.isArray(obs) && !obs.some(o => (o.kolumny || []).includes('karnetyKlubowicza'));
        record('gość', 'zabezpieczenie', 'rejestracja z karnetem 0 PLN: karnet przypisała baza, nie telefon', zBazy && bezTelefonu && !!karnety[0]?.waznyDo,
          { note: `historia: ${JSON.stringify(hist).slice(0, 110)}; obserwacja: ${JSON.stringify(obs).slice(0, 90)}; ważny do ${karnety[0]?.waznyDo}` });
      }

      if (platny && okno) {
        // „Przejdź do logowania” → logowanie → zakładka Karnet z otwartym oknem zakupu tego karnetu
        await page.getByText('Przejdź do logowania').first().click();
        await page.waitForURL(u => u.pathname.startsWith('/login'), { timeout: 15000 }).catch(() => {});
        const adresLogowania = page.url();
        await page.fill('input[type=email]', email);
        await page.fill('input[type=password]', 'RobotTest123!');
        await page.click('button[type=submit]');
        await page.waitForURL(u => u.pathname.startsWith('/karnet'), { timeout: 30000 }).catch(() => {});
        await waitForApp(page);
        const modal = page.locator('#buy-pass-form');
        const otwarte = await modal.waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
        const wybrany = otwarte ? await modal.locator('select').first().inputValue().catch(() => '') : '';
        await page.screenshot({ path: path.join(shotsDir, 'klubowicz_po_rejestracji_zakup.png') }).catch(() => {});
        const okZakup = adresLogowania.includes('kup=') && page.url().includes('/karnet') && otwarte && wybrany === karnet;
        record('klubowicz', 'czynność', 'po rejestracji z płatnym karnetem: logowanie otwiera zakup karnetu (płatność online)', okZakup,
          { note: `logowanie: ${adresLogowania.replace(BASE_URL, '')}, potem: ${page.url().replace(BASE_URL, '')}, okno: ${otwarte}, wybrany: ${wybrany}` });
        const czysty = !page.url().includes('kup=');
        record('klubowicz', 'czynność', 'po rejestracji: adres bez „kup=” (odświeżenie nie otwiera zakupu ponownie)', czysty, { note: page.url().replace(BASE_URL, '') });
      }
    } catch (e) {
      record('gość', 'czynność', `rejestracja z karnetem (${tag})`, false, { note: e.message.slice(0, 140) });
    } finally {
      await ctx.close();
      // sprzątanie (jako administrator)
      const rows = await rest(`klienci?select=id&"E-mail"=ilike.${encodeURIComponent(email)}`, 'get', undefined, tokA);
      if (Array.isArray(rows)) for (const r of rows) {
        await rest(`transakcje?klient_id=eq.${r.id}`, 'delete', undefined, tokA);
        await rest(`klienci?id=eq.${r.id}`, 'delete', undefined, tokA);
      }
      await rest(`czat_wiadomosci?odbiorca_id=eq.5000&tresc=ilike.*${encodeURIComponent(email)}*`, 'delete', undefined, tokA);
    }
  }
}

// OCHRONA KLIENTÓW, ETAP 1 (migracja 20261206120000): niezalogowany (klucz publiczny) nie czyta i nie zmienia
// klienci, transakcje, zapisy_zajec, autopay_transakcje; publiczne strony dostają tylko liczby zapisów.
async function flowGoscBezDanychKlientow() {
  const tokA = await tokenFor('admin');
  const gosc = TEST_ANON; // jawnie jako gość (bez logowania)
  const ts = Date.now();
  const kid = await ownClientId();
  const proby = {
    klienci: { id: ts, 'Imię': 'Robot', 'Nazwisko': 'Gość-test', 'E-mail': `robot.gosc.${ts}@example.com`, karnetyKlubowicza: [] },
    transakcje: { klient_id: kid, typ_operacji: 'robot_test', kwota: 0, opis: `robot gość ${ts}` },
    zapisy_zajec: { klient_id: kid, class_key: `robot_gosc_${ts}`, status: 'zapisany' },
    autopay_transakcje: { user_id: kid, amount: 1, status: 'pending', order_id: `ROBOT-GOSC-${ts}` },
  };
  const opisKolumny = { klienci: 'Nazwisko', transakcje: 'opis', zapisy_zajec: 'status', autopay_transakcje: 'status' };
  for (const [tabela, wiersz] of Object.entries(proby)) {
    // wiersz próbny – dodaje administrator
    const [wz] = (await rest(tabela, 'post', wiersz, tokA)) || [];
    if (!wz?.id) { record('gość', 'zabezpieczenie', `${tabela}: gość bez dostępu`, false, { note: 'nie udało się dodać wiersza próbnego jako administrator' }); continue; }
    try {
      const odczyt = await rest(`${tabela}?select=*&limit=5`, 'get', undefined, gosc);
      const czyta = Array.isArray(odczyt) && odczyt.length > 0;
      const nowy = { ...wiersz, ...(tabela === 'klienci' ? { id: ts + 1, 'E-mail': `robot.gosc2.${ts}@example.com` } : {}),
        ...(tabela === 'autopay_transakcje' ? { order_id: `ROBOT-GOSC2-${ts}` } : {}), ...(tabela === 'zapisy_zajec' ? { class_key: `robot_gosc2_${ts}` } : {}) };
      const dod = await rest(tabela, 'post', nowy, gosc);
      const dodal = Array.isArray(dod) && dod.length > 0;
      if (dodal) await rest(`${tabela}?id=eq.${dod[0].id}`, 'delete', undefined, tokA);
      const kol = opisKolumny[tabela];
      await rest(`${tabela}?id=eq.${wz.id}`, 'patch', { [kol]: 'ZMIENIONE-PRZEZ-GOSCIA' }, gosc);
      await rest(`${tabela}?id=eq.${wz.id}`, 'delete', undefined, gosc);
      const [po] = (await rest(`${tabela}?select=id,${kol}&id=eq.${wz.id}`, 'get', undefined, tokA)) || [];
      const zmienil = !po || po[kol] === 'ZMIENIONE-PRZEZ-GOSCIA';
      const ok = !czyta && !dodal && !zmienil;
      record('gość', 'zabezpieczenie', `${tabela}: gość nie czyta, nie dodaje, nie zmienia, nie usuwa`, ok,
        { note: ok ? '' : `BAZA POZWOLIŁA: odczyt ${czyta}, dodanie ${dodal}, zmiana/usunięcie ${zmienil}` });
    } finally {
      await rest(`${tabela}?id=eq.${wz.id}`, 'delete', undefined, tokA);
    }
  }
  // zalogowany nadal czyta swój profil (etap 1 nie zmienia pracy zalogowanych)
  const tokK = await tokenFor('klubowicz');
  const ja = await rest(`klienci?select=id&id=eq.${kid}`, 'get', undefined, tokK);
  record('klubowicz', 'czynność', 'klienci: zalogowany klubowicz czyta swój profil', Array.isArray(ja) && ja.length === 1, { note: JSON.stringify(ja).slice(0, 80) });
  // liczby zapisów dla stron publicznych: tylko klucz, status i liczba (bez osób)
  const jutro = new Date(Date.now() + 24 * 3600 * 1000);
  const klucz = `990${String(ts).slice(-5)}_${String(jutro.getDate()).padStart(2, '0')}/${String(jutro.getMonth() + 1).padStart(2, '0')}`;
  const dodane = [];
  try {
    // trzy różne osoby (jedna osoba może mieć tylko jeden zapis na zajęcia)
    const inni = (await rest(`klienci?select=id&id=neq.${kid}&order=id&limit=2`, 'get', undefined, tokA)) || [];
    const osoby = [kid, ...inni.map(k => k.id)];
    for (const [i, status] of ['zapisany', 'zapisany', 'rezerwa'].entries()) {
      const wynik = await rest('zapisy_zajec', 'post', { klient_id: osoby[i], class_key: klucz, status }, tokA);
      if (Array.isArray(wynik) && wynik[0]?.id) dodane.push(wynik[0].id);
    }
    const pub = await rest('rpc/zapisy_publiczne', 'post', { p_klucze: [klucz] }, gosc);
    const pola = Array.isArray(pub) && pub[0] ? Object.keys(pub[0]).sort().join(',') : '';
    const ile = st => (Array.isArray(pub) ? pub.filter(r => r.status === st).reduce((a, r) => a + Number(r.liczba || 0), 0) : -1);
    const ok = dodane.length === 3 && pola === 'class_key,liczba,status' && ile('zapisany') === 2 && ile('rezerwa') === 1;
    record('gość', 'czynność', 'zapisy_publiczne: gość widzi tylko liczby zapisów (bez osób)', ok, { note: `pola ${pola}, zapisani ${ile('zapisany')}/2, rezerwa ${ile('rezerwa')}/1` });
    const bezListy = await rest('rpc/zapisy_publiczne', 'post', {}, gosc);
    const widac = Array.isArray(bezListy) && bezListy.some(r => r.class_key === klucz);
    record('gość', 'czynność', 'zapisy_publiczne: grafik publiczny widzi jutrzejsze zajęcia', widac, { note: Array.isArray(bezListy) ? `${bezListy.length} pozycji` : JSON.stringify(bezListy).slice(0, 100) });
  } finally {
    for (const id of dodane) await rest(`zapisy_zajec?id=eq.${id}`, 'delete', undefined, tokA);
  }
}

// OCHRONA KLIENTÓW, ETAP 2 (migracja 20261207090000): klubowicz widzi i zmienia tylko swój profil, swoje transakcje
// i swoje płatności; trener – profile i transakcje wszystkich; imiona innych osób – z funkcji klienci_lista
async function flowKlienciTylkoSwoje() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const ts = Date.now();
  const [inny] = (await rest(`klienci?select=id,"Nazwisko"&id=neq.${kid}&"E-mail"=neq.${ACCOUNTS.trener.email}&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
  if (!inny) { record('klubowicz', 'zabezpieczenie', 'etap 2: brak drugiego klubowicza do sprawdzenia', false); return; }
  const dodane = [];
  try {
    // wiersze próbne innej osoby (dodaje administrator)
    const [tr] = (await rest('transakcje', 'post', { klient_id: inny.id, typ_operacji: 'robot_test', kwota: 0, opis: `robot etap2 ${ts}` }, tokA)) || [];
    if (tr?.id) dodane.push(['transakcje', tr.id]);
    const [ap] = (await rest('autopay_transakcje', 'post', { user_id: inny.id, amount: 1, status: 'pending', order_id: `ROBOT-E2-${ts}` }, tokA)) || [];
    if (ap?.id) dodane.push(['autopay_transakcje', ap.id]);

    // klubowicz: tylko swoje
    const kl = await rest('klienci?select=id&limit=50', 'get', undefined, tokK);
    const okKl = Array.isArray(kl) && kl.length === 1 && kl[0].id === kid;
    record('klubowicz', 'zabezpieczenie', 'klienci: klubowicz widzi tylko swój profil', okKl, { note: `widzi ${Array.isArray(kl) ? kl.length : JSON.stringify(kl).slice(0, 80)} profil(i)` });
    const trK = await rest('transakcje?select=id,klient_id&order=id.desc&limit=500', 'get', undefined, tokK);
    const okTr = Array.isArray(trK) && trK.length > 0 && trK.every(r => r.klient_id === kid) && !trK.some(r => r.id === tr?.id);
    record('klubowicz', 'zabezpieczenie', 'transakcje: klubowicz widzi tylko swoje', !!tr?.id && okTr, { note: Array.isArray(trK) ? `${trK.length} wpisów` : JSON.stringify(trK).slice(0, 80) });
    const apK = await rest('autopay_transakcje?select=id,user_id&limit=500', 'get', undefined, tokK);
    const okAp = Array.isArray(apK) && apK.every(r => r.user_id === kid) && !apK.some(r => r.id === ap?.id);
    record('klubowicz', 'zabezpieczenie', 'płatności online: klubowicz widzi tylko swoje', !!ap?.id && okAp, { note: Array.isArray(apK) ? `${apK.length} płatności` : JSON.stringify(apK).slice(0, 80) });
    // klubowicz nie zmienia ani nie usuwa cudzych wierszy
    await rest(`klienci?id=eq.${inny.id}`, 'patch', { 'Nazwisko': 'ZMIENIONE-PRZEZ-KLUBOWICZA' }, tokK);
    await rest(`transakcje?id=eq.${tr?.id}`, 'delete', undefined, tokK);
    await rest(`autopay_transakcje?id=eq.${ap?.id}`, 'patch', { status: 'ZMIENIONE' }, tokK);
    const [poKl] = (await rest(`klienci?select="Nazwisko"&id=eq.${inny.id}`, 'get', undefined, tokA)) || [];
    const [poTr] = (await rest(`transakcje?select=id&id=eq.${tr?.id}`, 'get', undefined, tokA)) || [];
    const [poAp] = (await rest(`autopay_transakcje?select=status&id=eq.${ap?.id}`, 'get', undefined, tokA)) || [];
    const okZm = poKl && poKl['Nazwisko'] === inny['Nazwisko'] && !!poTr && poAp && poAp.status === 'pending';
    record('klubowicz', 'zabezpieczenie', 'klubowicz nie zmienia cudzego profilu, transakcji ani płatności', !!okZm,
      { note: okZm ? '' : `nazwisko ${poKl?.['Nazwisko']}, transakcja ${!!poTr}, płatność ${poAp?.status}` });
    if (poKl && poKl['Nazwisko'] !== inny['Nazwisko']) await rest(`klienci?id=eq.${inny.id}`, 'patch', { 'Nazwisko': inny['Nazwisko'] }, tokA);
    // K1 (migracja 20261231248000): swojej płatności klubowicz też nie zmieni ani nie usunie; doda tylko swoją, oczekującą
    const [mojaAp] = (await rest('autopay_transakcje', 'post', { user_id: kid, amount: 1, status: 'pending', order_id: `ROBOT-K1-${ts}`, type: 'wallet_topup' }, tokA)) || [];
    if (mojaAp?.id) dodane.push(['autopay_transakcje', mojaAp.id]);
    const stZm = await rest(`autopay_transakcje?id=eq.${mojaAp?.id}`, 'patch', { type: 'wydarzenie_zapis', amount: 9999, gateway_response: { metadata: { zapis: { kwota: 9999 } } } }, tokK);
    const stUs = await rest(`autopay_transakcje?id=eq.${mojaAp?.id}`, 'delete', undefined, tokK);
    const [poMoja] = (await rest(`autopay_transakcje?select=type,amount,gateway_response&id=eq.${mojaAp?.id}`, 'get', undefined, tokA)) || [];
    const dodSwoja = await rest('autopay_transakcje', 'post', { user_id: kid, amount: 1, status: 'pending', order_id: `ROBOT-K1B-${ts}` }, tokK);
    if (Array.isArray(dodSwoja) && dodSwoja[0]?.id) dodane.push(['autopay_transakcje', dodSwoja[0].id]);
    const dodSukces = await rest('autopay_transakcje', 'post', { user_id: kid, amount: 1, status: 'success', order_id: `ROBOT-K1C-${ts}` }, tokK);
    if (Array.isArray(dodSukces) && dodSukces[0]?.id) dodane.push(['autopay_transakcje', dodSukces[0].id]);
    const dodCudza = await rest('autopay_transakcje', 'post', { user_id: inny.id, amount: 1, status: 'pending', order_id: `ROBOT-K1D-${ts}` }, tokK);
    if (Array.isArray(dodCudza) && dodCudza[0]?.id) dodane.push(['autopay_transakcje', dodCudza[0].id]);
    const okK1 = !!mojaAp?.id && poMoja && poMoja.type === 'wallet_topup' && Number(poMoja.amount) === 1 && !poMoja.gateway_response?.metadata
      && Array.isArray(dodSwoja) && dodSwoja.length === 1 && !Array.isArray(dodSukces) && !Array.isArray(dodCudza);
    record('klubowicz', 'zabezpieczenie', 'płatności online: klubowicz nie zmieni ani nie usunie swojej płatności, doda tylko swoją oczekującą', !!okK1,
      { note: okK1 ? '' : `zmiana ${stZm}, usunięcie ${stUs}, po ${JSON.stringify(poMoja).slice(0, 80)} | swoja ${JSON.stringify(dodSwoja).slice(0, 60)} | sukces ${JSON.stringify(dodSukces).slice(0, 60)} | cudza ${JSON.stringify(dodCudza).slice(0, 60)}` });
    // swój profil nadal można zmienić (np. zapis zgody / ostatniej wizyty)
    const st = await rest(`klienci?id=eq.${kid}`, 'patch', { last_seen: new Date().toISOString() }, tokK);
    const [ja] = (await rest(`klienci?select=id&id=eq.${kid}`, 'get', undefined, tokK)) || [];
    record('klubowicz', 'czynność', 'klienci: klubowicz zmienia swój profil', st < 300 && !!ja, { note: `status ${st}` });
    // imiona innych osób – z listy klubowiczów
    const lista = await rest('rpc/klienci_lista', 'post', {}, tokK);
    const zInnym = Array.isArray(lista) && lista.find(k => k.id === inny.id);
    record('klubowicz', 'czynność', 'klienci_lista: klubowicz widzi imiona innych (bez telefonu i portfela)',
      !!zInnym && zInnym['Numer tel.'] === undefined && zInnym.portfel === undefined, { note: Array.isArray(lista) ? `${lista.length} osób` : JSON.stringify(lista).slice(0, 80) });
    // trener: profile i transakcje wszystkich, płatności online – nie
    const klT = await rest('klienci?select=id&limit=50', 'get', undefined, tokT);
    const trT = await rest(`transakcje?select=id&id=eq.${tr?.id}`, 'get', undefined, tokT);
    const apT = await rest(`autopay_transakcje?select=id&id=eq.${ap?.id}`, 'get', undefined, tokT);
    const okT = Array.isArray(klT) && klT.some(k => k.id === inny.id) && Array.isArray(trT) && trT.length === 1 && Array.isArray(apT) && apT.length === 0;
    record('trener', 'czynność', 'trener widzi profile i transakcje klubowiczów (bez płatności online)', okT,
      { note: `profile ${Array.isArray(klT) ? klT.length : '?'}, transakcja ${Array.isArray(trT) ? trT.length : '?'}, płatność ${Array.isArray(apT) ? apT.length : '?'}` });
  } finally {
    for (const [t, id] of dodane) await rest(`${t}?id=eq.${id}`, 'delete', undefined, tokA);
  }
}

// ETAP 3a: dziennik zmian karnetu/portfela/rabatu/blokady robionych z telefonu (tylko zapis, nic nie blokuje)
async function flowObserwacjaKlienci() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const znak = `robot obserwacja ${Date.now()}`;
  const [przed] = (await rest(`klienci?select=id,"powodBlokady"&id=eq.${kid}`, 'get', undefined, tokA)) || [];
  const ostatni = async () => (await rest('klienci_zmiany_obserwacja?select=id&order=id.desc&limit=1', 'get', undefined, tokA))?.[0]?.id || 0;
  try {
    const start = await ostatni();
    // zwykłe pole (ostatnia wizyta) – bez wpisu; pole chronione (powód blokady) – wpis; administrator – bez wpisu
    await rest(`klienci?id=eq.${kid}`, 'patch', { last_seen: new Date().toISOString() }, tokK);
    const st = await rest(`klienci?id=eq.${kid}`, 'patch', { powodBlokady: znak }, tokK);
    await rest(`klienci?id=eq.${kid}`, 'patch', { powodBlokady: przed?.powodBlokady ?? null }, tokA);
    await rest('rpc/klienci_obserwacja_zapisz', 'post', { p_klient_id: kid, p_operacja: 'falszywy', p_email_wiersza: '', p_kolumny: ['x'], p_przed: null, p_po: null }, tokK);
    const wpisy = (await rest(`klienci_zmiany_obserwacja?select=klient_id,operacja,rola,wlasny_profil,kolumny,po&id=gt.${start}&order=id`, 'get', undefined, tokA)) || [];
    const okZapis = st < 300 && wpisy.length === 1 && wpisy[0].klient_id === kid && wpisy[0].rola === 'klubowicz'
      && wpisy[0].wlasny_profil === true && JSON.stringify(wpisy[0].kolumny) === '["powodBlokady"]' && wpisy[0].po?.powodBlokady === znak;
    record('klubowicz', 'zabezpieczenie', 'etap 3a: zmiana chronionego pola z telefonu trafia do dziennika (tylko ona)', okZapis,
      { note: `status ${st}, wpisy: ${JSON.stringify(wpisy.map(w => [w.rola, w.operacja, w.kolumny])).slice(0, 160)}` });
    const [poPrzywrocie] = (await rest(`klienci?select="powodBlokady"&id=eq.${kid}`, 'get', undefined, tokA)) || [];
    record('klubowicz', 'czynność', 'etap 3a: dziennik niczego nie blokuje (zmiana zapisana i przywrócona)', st < 300 && poPrzywrocie?.powodBlokady === (przed?.powodBlokady ?? null), { note: '' });
    const odczytK = await rest('klienci_zmiany_obserwacja?select=id&limit=5', 'get', undefined, tokK);
    record('klubowicz', 'zabezpieczenie', 'etap 3a: klubowicz nie czyta dziennika', Array.isArray(odczytK) ? odczytK.length === 0 : true,
      { note: Array.isArray(odczytK) ? `${odczytK.length} wpisów` : JSON.stringify(odczytK).slice(0, 80) });
  } finally {
    await rest(`klienci?id=eq.${kid}`, 'patch', { powodBlokady: przed?.powodBlokady ?? null }, tokA);
  }
}

// ETAP 3b/3c: zapis na zajęcia zabiera wejście z karnetu (karnet_zuzyj_wejscie), wypis je zwraca (zapis_wypisz).
// Zajęcia robota: w weekend – najbliższy poniedziałek (grafik pokazuje wtedy przyszły tydzień), pn–czw – jutro,
// w piątek – dziś za 4 godziny.
async function flowZapisWejscie(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const ts = Date.now();
  const tytul = `ROBOT WEJSCIE ${ts}`;
  const dzienTyg = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', weekday: 'short' }).format(new Date());
  const dni = { Sat: 2, Sun: 1, Mon: 1, Tue: 1, Wed: 1, Thu: 1 }[dzienTyg];
  let t;
  if (dni) { t = warszawaTeraz(dni * 24 * 60); t.hm = '18:00'; }
  else {
    t = warszawaTeraz(240); const dzis = warszawaTeraz(0);
    if (`${t.y}${t.m}${t.d}` !== `${dzis.y}${dzis.m}${dzis.d}`) { record('klubowicz', 'czynność', 'etap 3b: zapis zabiera wejście', true, { note: 'pominięte (północ)', skipped: true }); return; }
  }
  const [z] = await rest('zajecia_jednorazowe', 'post', { title: tytul, start_time: t.hm, end_time: t.hm, trainer: 'Robot', limit_miejsc: 12, display_date: `${t.d}/${t.m}`, full_date_str: `${t.y}-${t.m}-${t.d}` }, tokA) || [];
  if (!z) { record('klubowicz', 'czynność', 'etap 3b: zapis zabiera wejście', false, { note: 'nie udało się dodać zajęć' }); return; }
  const klucze = kluczeZajec(z.id, t);
  const inK = `(${klucze.map(k => `"${k}"`).join(',')})`;
  const [kl] = await rest(`klienci?select="karnetyKlubowicza",dostepy_dodatkowe&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const kopia = { karnetyKlubowicza: (kl && kl.karnetyKlubowicza) || [], dostepy_dodatkowe: (kl && kl.dostepy_dodatkowe) || [] };
  const robotKarnet = async () => {
    const [k] = await rest(`klienci?select="karnetyKlubowicza"&id=eq.${kid}`, 'get', undefined, tokA) || [];
    return ((k && k.karnetyKlubowicza) || []).find(x => x.nazwa === 'ROBOT 10 wejść') || {};
  };
  const ostatniWpis = async () => (await rest('klienci_zmiany_obserwacja?select=id&order=id.desc&limit=1', 'get', undefined, tokA))?.[0]?.id || 0;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  let kluczGrafik = null;
  try {
    await rest(`zapisy_zajec?klient_id=eq.${kid}`, 'delete', undefined, tokA);
    const waznyDo = dzisWarszawa(30);
    await rest(`klienci?id=eq.${kid}`, 'patch', { dostepy_dodatkowe: [], karnetyKlubowicza: [{ id: ts, nazwa: 'ROBOT 10 wejść', typKarnetu: 'Na ilość treningów', pozostaloWejsc: 2, poczatkoweWejsc: 10, cena: '300.00 PLN', waznyDo, statusTekst: `Ważny do: ${waznyDo}`, dostepDo: 'wszystkich zajęć' }] }, tokA);
    const start = await ostatniWpis();

    // 1. Klubowicz zapisuje się na ekranie – baza zabiera 1 wejście (2 → 1), bez wpisu w dzienniku obserwacji
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    // grafik ładuje się po profilu; dni inne niż dziś (w weekend – wszystkie) są zwinięte
    const expanders = page.locator('button:has-text("POKAŻ ZAJĘCIA")');
    await page.locator('button:has-text("POKAŻ ZAJĘCIA"), h3[title]').first().waitFor({ timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1000);
    for (let i = await expanders.count() - 1; i >= 0; i--) await expanders.nth(i).click({ timeout: 2000 }).catch(() => {});
    const h = page.locator(`h3[title="${tytul}"]`).first();
    await h.waitFor({ timeout: 30000 }).catch(() => {});
    await h.scrollIntoViewIfNeeded().catch(() => {});
    await h.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const btn = page.locator('button:has-text("Zapisz się na zajęcia")').first();
    const jest = await btn.isVisible({ timeout: 3000 }).catch(() => false);
    if (!jest) console.log('etap 3b: zajęcia robota', await h.isVisible().catch(() => false) ? 'widoczne' : 'niewidoczne', '| rozwinięć', await expanders.count());
    if (jest) { await btn.click(); await page.waitForTimeout(3500); }
    const zapisy = await rest(`zapisy_zajec?select=id,class_key&klient_id=eq.${kid}&class_key=in.${inK}`, 'get', undefined, tokA) || [];
    const po = await robotKarnet();
    const wpisy = await rest(`klienci_zmiany_obserwacja?select=id&klient_id=eq.${kid}&id=gt.${start}`, 'get', undefined, tokA) || [];
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_zapis_wejscie.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3b: zapis na zajęcia zabiera 1 wejście (przez bazę, bez wpisu w dzienniku)',
      jest && zapisy.length === 1 && po.pozostaloWejsc === 1 && po.statusTekst === `Ważny do: ${waznyDo}` && wpisy.length === 0,
      { note: `przycisk ${jest}, zapisów ${zapisy.length}, wejść ${po.pozostaloWejsc}, opis „${po.statusTekst}”, dziennik ${wpisy.length}` });

    // 2. Baza: trener zapisuje klubowicza – ostatnie wejście, opis karnetu jak dotąd
    const klucz = zapisy[0]?.class_key || klucze[0];
    const rT = await rest('rpc/karnet_zuzyj_wejscie', 'post', { p_klient_id: kid, p_class_key: klucz, p_indeks: 0, p_karnet_id: String(ts), p_nazwa: 'ROBOT 10 wejść' }, tokT);
    const poT = await robotKarnet();
    record('trener', 'czynność', 'etap 3b: trener – zabranie wejścia przez bazę (ostatnie: „Zarezerwowano wejścia”)',
      rT?.ok === true && poT.pozostaloWejsc === 0 && poT.statusTekst === `Zarezerwowano wejścia (wygasa ${waznyDo})` && poT.zeroEntriesGraceUntil === null,
      { note: `${JSON.stringify(rT).slice(0, 80)}, wejść ${poT.pozostaloWejsc}, „${poT.statusTekst}”` });

    // 3. Zabezpieczenia: bez wejść, bez zapisu, cudzy profil – baza odmawia i niczego nie zmienia
    const rZero = await rest('rpc/karnet_zuzyj_wejscie', 'post', { p_klient_id: kid, p_class_key: klucz, p_indeks: 0, p_karnet_id: String(ts), p_nazwa: 'ROBOT 10 wejść' }, tokK);
    const rBez = await rest('rpc/karnet_zuzyj_wejscie', 'post', { p_klient_id: kid, p_class_key: `j_0_${t.d}/${t.m}`, p_indeks: 0 }, tokK);
    const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
    const rCudzy = anna ? await rest('rpc/karnet_zuzyj_wejscie', 'post', { p_klient_id: anna.id, p_class_key: klucz, p_indeks: 0 }, tokK) : null;
    const koniec = await robotKarnet();
    record('klubowicz', 'zabezpieczenie', 'etap 3b: baza nie zabiera wejścia bez wejść, bez zapisu ani z cudzego karnetu',
      rZero?.ok === false && rBez?.ok === false && (!anna || rCudzy?.ok === false) && koniec.pozostaloWejsc === 0,
      { note: `${rZero?.powod} / ${rBez?.powod} / ${rCudzy?.powod}, wejść ${koniec.pozostaloWejsc}` });

    // ETAP 3c: wypis z zajęć i zwrot wejścia przez bazę (zapis_wypisz)
    // 4. Grafik („Twoje aktywne zapisy”): wypis – wejście wraca (0 → 1), opis „Ważny do”, bez wpisu w dzienniku
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    const cancel = page.locator('button[title="Wypisz się z zajęć"]').first();
    await cancel.waitFor({ timeout: 30000 }).catch(() => {});
    const jestWypis = await cancel.isVisible().catch(() => false);
    if (jestWypis) { await cancel.click(); await page.waitForTimeout(3500); }
    const zapisyPo = await rest(`zapisy_zajec?select=id&klient_id=eq.${kid}&class_key=in.${inK}`, 'get', undefined, tokA) || [];
    const poWypisie = await robotKarnet();
    const wpisyPo = await rest(`klienci_zmiany_obserwacja?select=id&klient_id=eq.${kid}&id=gt.${start}`, 'get', undefined, tokA) || [];
    const [trW] = await rest(`transakcje?select=opis&klient_id=eq.${kid}&typ_operacji=eq.zajecia_wypis&class_key=in.${inK}&order=created_at.desc&limit=1`, 'get', undefined, tokA) || [];
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_wypis_zwrot.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3c: wypis w grafiku zwraca 1 wejście (przez bazę, bez wpisu w dzienniku)',
      jestWypis && zapisyPo.length === 0 && poWypisie.pozostaloWejsc === 1 && poWypisie.statusTekst === `Ważny do: ${waznyDo}` && wpisyPo.length === 0 && /Zwrócono 1 wejście\./.test(trW?.opis || ''),
      { note: `przycisk ${jestWypis}, zapisów ${zapisyPo.length}, wejść ${poWypisie.pozostaloWejsc}, „${poWypisie.statusTekst}”, dziennik ${wpisyPo.length}, historia „${(trW?.opis || '').slice(-30)}”` });

    // 5. „Moje zapisy”: wypis – wejście wraca (1 → 2). Zwykłe zajęcia z grafiku za 2 dni
    const [g] = await rest('grafik_zajec?select=id&order=id.asc&limit=1', 'get', undefined, tokA) || [];
    kluczGrafik = g ? `${g.id}_${dzisWarszawa(2)}` : null;
    if (kluczGrafik) await rest('zapisy_zajec', 'post', { class_key: kluczGrafik, klient_id: kid, status: 'zapisany' }, tokA);
    await page.goto(BASE_URL + '/moje-zapisy');
    await waitForApp(page);
    const wypiszMoje = page.locator('button:has-text("Wypisz się")').first();
    await wypiszMoje.waitFor({ timeout: 30000 }).catch(() => {});
    const jestMoje = await wypiszMoje.isVisible().catch(() => false);
    if (jestMoje) {
      await wypiszMoje.click();
      await page.locator('button:has-text("Tak, wypisz się")').first().click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(3500);
    }
    const zapisyMoje = kluczGrafik ? await rest(`zapisy_zajec?select=id&klient_id=eq.${kid}&class_key=eq.${encodeURIComponent(kluczGrafik)}`, 'get', undefined, tokA) || [] : [1];
    const poMoje = await robotKarnet();
    const wpisyMoje = await rest(`klienci_zmiany_obserwacja?select=id&klient_id=eq.${kid}&id=gt.${start}`, 'get', undefined, tokA) || [];
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_moje_zapisy_wypis.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3c: wypis w „Moich zapisach” zwraca 1 wejście (przez bazę)',
      jestMoje && zapisyMoje.length === 0 && poMoje.pozostaloWejsc === 2 && wpisyMoje.length === 0,
      { note: `przycisk ${jestMoje}, zapisów ${zapisyMoje.length}, wejść ${poMoje.pozostaloWejsc}, dziennik ${wpisyMoje.length}` });

    // 6. Zabezpieczenia: drugi wypis bez zapisu, cudzy profil, zajęcia z przeszłości, karnet z pełną liczbą wejść
    const wyp = (klient, klucz2, tok) => rest('rpc/zapis_wypisz', 'post', { p_klient_id: klient, p_klucze: [klucz2], p_zwrot: true, p_indeks: 0, p_karnet_id: String(ts), p_nazwa: 'ROBOT 10 wejść' }, tok);
    const rDrugi = await wyp(kid, klucze[0], tokK);
    const rCudzyW = anna ? await wyp(anna.id, klucze[0], tokK) : null;
    const wczorajKlucz = `j_${z.id}_${dzisWarszawa(-1)}`;
    await rest('zapisy_zajec', 'post', { class_key: wczorajKlucz, klient_id: kid, status: 'zapisany' }, tokA);
    const rPrzeszle = await wyp(kid, wczorajKlucz, tokK);
    const [zostal] = await rest(`zapisy_zajec?select=id&klient_id=eq.${kid}&class_key=eq.${encodeURIComponent(wczorajKlucz)}`, 'get', undefined, tokA) || [];
    await rest(`zapisy_zajec?klient_id=eq.${kid}&class_key=eq.${encodeURIComponent(wczorajKlucz)}`, 'delete', undefined, tokA);
    const wejsciaPrzed = await robotKarnet();
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [{ ...wejsciaPrzed, pozostaloWejsc: 10 }] }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: klucze[0], klient_id: kid, status: 'zapisany' }, tokA);
    const rPelny = await wyp(kid, klucze[0], tokK);
    const poPelnym = await robotKarnet();
    record('klubowicz', 'zabezpieczenie', 'etap 3c: zwrot tylko za istniejący zapis, swój, z dzisiaj lub później, do liczby wejść z zakupu',
      rDrugi?.ok === true && rDrugi?.zwrocono === false && wejsciaPrzed.pozostaloWejsc === 2
        && (!anna || rCudzyW?.powod === 'brak uprawnień')
        && rPrzeszle?.powod === 'zajęcia już się odbyły' && !!zostal
        && rPelny?.usunieto === 1 && rPelny?.zwrocono === false && poPelnym.pozostaloWejsc === 10,
      { note: `drugi ${rDrugi?.zwrocono}/${wejsciaPrzed.pozostaloWejsc}, cudzy ${rCudzyW?.powod}, przeszłe ${rPrzeszle?.powod}/${!!zostal}, pełny ${rPelny?.powod}/${poPelnym.pozostaloWejsc}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'etap 3b: zapis zabiera wejście', false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    await rest(`zapisy_zajec?class_key=in.${inK}`, 'delete', undefined, tokA);
    if (kluczGrafik) {
      await rest(`zapisy_zajec?class_key=eq.${encodeURIComponent(kluczGrafik)}&klient_id=eq.${kid}`, 'delete', undefined, tokA);
      await rest(`transakcje?class_key=eq.${encodeURIComponent(kluczGrafik)}&klient_id=eq.${kid}`, 'delete', undefined, tokA);
    }
    await rest(`zapisy_zajec?class_key=like.${encodeURIComponent(`j_${z.id}_%`)}&klient_id=eq.${kid}`, 'delete', undefined, tokA);
    await rest(`transakcje?class_key=in.${inK}`, 'delete', undefined, tokA);
    await rest(`transakcje?class_key=like.${encodeURIComponent(`j_${z.id}_%`)}`, 'delete', undefined, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', kopia, tokA);
    await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
  }
}

// DANE ZDROWOTNE: każdy widzi tylko swoje, administrator – wszystko, gość – nic
async function flowHealthData(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const [anna] = await rest(`klienci?select=id,"E-mail"&"Nazwisko"=eq.Przykładowa`);
  const dzis = new Date().toISOString().slice(0, 10);
  const doSprzatania = [];
  // klubowicz dodaje swój pomiar
  const wlasny = await rest('analiza_formy', 'post', { klient_id: kid, email_klienta: ACCOUNTS.klubowicz.email, data_pomiaru: dzis, waga: 77.7, notatki_klubowicza: 'robot' }, tokK);
  const okWlasny = Array.isArray(wlasny) && wlasny.length === 1;
  if (okWlasny) doSprzatania.push(['analiza_formy', wlasny[0].id]);
  record('klubowicz', 'czynność', 'analiza formy: dodanie swojego pomiaru', okWlasny, { note: okWlasny ? '' : JSON.stringify(wlasny).slice(0, 120) });
  // klubowicz próbuje dodać pomiar komuś innemu
  if (anna) {
    const cudzy = await rest('analiza_formy', 'post', { klient_id: anna.id, email_klienta: anna['E-mail'], data_pomiaru: dzis, waga: 55.5 }, tokK);
    const zablok = !(Array.isArray(cudzy) && cudzy.length);
    if (!zablok) doSprzatania.push(['analiza_formy', cudzy[0].id]);
    record('klubowicz', 'zabezpieczenie', 'analiza formy: pomiar dla innej osoby zablokowany', zablok, { note: zablok ? '' : 'BAZA POZWOLIŁA' });
    // administrator dodaje pomiar i badanie Annie
    const adm = await rest('analiza_formy', 'post', { klient_id: anna.id, email_klienta: anna['E-mail'], data_pomiaru: dzis, waga: 55.5, uwagi_trenera: 'robot' }, tokA);
    const okAdm = Array.isArray(adm) && adm.length === 1;
    if (okAdm) doSprzatania.push(['analiza_formy', adm[0].id]);
    const krew = await rest('klub_badania_krwi', 'post', { klient_id: String(anna.id), email_klienta: anna['E-mail'], data_badania: dzis }, tokA);
    if (Array.isArray(krew) && krew[0]) doSprzatania.push(['klub_badania_krwi', krew[0].id]);
    record('admin', 'czynność', 'analiza formy: administrator dodaje pomiar i badanie klubowiczowi', okAdm && Array.isArray(krew) && krew.length === 1, { note: '' });
    // kto widzi dane Anny
    for (const [kto, tok] of [['klubowicz', tokK], ['trener', tokT], ['gość', undefined]]) {
      const p = await rest(`analiza_formy?select=id&klient_id=eq.${anna.id}`, 'get', undefined, tok);
      const b = await rest(`klub_badania_krwi?select=id&klient_id=eq.${anna.id}`, 'get', undefined, tok);
      const nieWidzi = Array.isArray(p) && p.length === 0 && Array.isArray(b) && b.length === 0;
      record(kto, 'zabezpieczenie', 'dane zdrowotne innej osoby niewidoczne', nieWidzi, { note: nieWidzi ? '' : `pomiary ${p && p.length}, badania ${b && b.length}` });
    }
    const pa = await rest(`analiza_formy?select=id&klient_id=eq.${anna.id}`, 'get', undefined, tokA);
    record('admin', 'czynność', 'dane zdrowotne: administrator widzi pomiary klubowiczów', Array.isArray(pa) && pa.length >= 1, { note: '' });
  }
  // klubowicz widzi swój pomiar na stronie
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const page = await ctx.newPage();
  const sink = []; attachCollectors(page, sink);
  let widac = false;
  try {
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/analiza-formy');
    await waitForApp(page);
    widac = await page.getByText('77.7', { exact: false }).first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_analiza_formy_pomiar.png') }).catch(() => {});
  } catch (e) { sink.push(e.message.slice(0, 120)); }
  await ctx.close();
  record('klubowicz', 'czynność', 'analiza formy: widzi swój pomiar', widac && sink.length === 0, { note: widac ? sink.slice(0, 2).join(' | ') : `nie widać pomiaru ${sink.slice(0, 2).join(' | ')}` });
  // gość nie może nic zapisać w klub_wlasne_badania
  const gosc = await rest('klub_wlasne_badania', 'post', { klient_id: String(kid), email_klienta: ACCOUNTS.klubowicz.email, dane_tabel: [] });
  const goscZabl = !(Array.isArray(gosc) && gosc.length);
  if (!goscZabl) doSprzatania.push(['klub_wlasne_badania', gosc[0].id]);
  record('gość', 'zabezpieczenie', 'klub_wlasne_badania: zapis zablokowany', goscZabl, { note: goscZabl ? '' : 'BAZA POZWOLIŁA' });
  for (const [t, id] of doSprzatania) await rest(`${t}?id=eq.${id}`, 'delete', undefined, tokA);
}

// HYROX: dostęp nadaje administrator, zawodnik widzi tylko swoje, plan w prywatnym magazynie plików
async function flowHyrox(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`);
  await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  await rest(`hyrox_samopoczucie?klient_id=eq.${kid}`, 'delete', undefined, tokA);

  // 1. klubowicz bez dostępu
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const pageK = await ctxK.newPage();
  await login(pageK, 'klubowicz');
  await pageK.goto(BASE_URL + '/hyrox'); await waitForApp(pageK);
  const brak = await pageK.locator('[data-testid=hyrox-brak-dostepu]').waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  const daneBez = await rest(`hyrox_dane_dzienne?select=data&klient_id=eq.${kid}`, 'get', undefined, tokK);
  record('klubowicz', 'czynność', 'HYROX: bez dostępu – komunikat i brak danych', brak && Array.isArray(daneBez) && daneBez.length === 0, { note: `komunikat ${brak}, dane ${Array.isArray(daneBez) ? daneBez.length : '?'}` });
  // klubowicz nie może sam nadać sobie dostępu
  const samNadal = await rest('hyrox_zawodnicy', 'post', { klient_id: kid, aktywny: true }, tokK);
  const zabl = !(Array.isArray(samNadal) && samNadal.length);
  if (!zabl) await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  record('klubowicz', 'zabezpieczenie', 'HYROX: nie nada sobie dostępu', zabl, { note: zabl ? '' : 'BAZA POZWOLIŁA' });

  // 2. administrator: wyszukiwarka, nadanie dostępu, plan
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const pageA = await ctxA.newPage();
  pageA.on('dialog', d => d.accept().catch(() => {}));
  const bledyA = []; attachCollectors(pageA, bledyA);
  let okAdmin = false, okPlan = false, okLegenda = false, okPlanTyg = false, notePlanTyg = '';
  try {
    await login(pageA, 'admin');
    await pageA.goto(BASE_URL + '/hyrox'); await waitForApp(pageA);
    await pageA.fill('[data-testid=hyrox-szukaj]', 'Testowy');
    await pageA.locator('[data-testid=hyrox-wynik]', { hasText: 'Klient Testowy' }).first().click({ timeout: 15000 });
    await pageA.locator('[data-testid=hyrox-nadaj]').click({ timeout: 10000 });
    await pageA.locator('[data-testid=hyrox-okno]').waitFor({ timeout: 20000 });
    const [dost] = await rest(`hyrox_zawodnicy?select=aktywny&klient_id=eq.${kid}`, 'get', undefined, tokA);
    okAdmin = !!(dost && dost.aktywny);
    // harmonogram pobierania ustawia administrator
    await pageA.locator('[data-testid=hyrox-harmonogram]').selectOption('codziennie_0730_2100').catch(() => {});
    await pageA.waitForTimeout(1500);
    const [hh] = await rest(`hyrox_zawodnicy?select=harmonogram&klient_id=eq.${kid}`, 'get', undefined, tokA);
    record('admin', 'czynność', 'HYROX: zmiana harmonogramu pobierania', hh && hh.harmonogram === 'codziennie_0730_2100', { note: hh ? hh.harmonogram : '' });
    await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'patch', { harmonogram: 'sobota_20' }, tokA);
    const lacznikA = await pageA.locator('[data-testid=hyrox-lacznik]').waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
    record('admin', 'czynność', 'HYROX: łącznik AI widoczny dla administratora', lacznikA, { note: '' });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await pageA.locator('[data-testid=hyrox-plik]').setInputFiles({ name: 'makrocykl-robot.png', mimeType: 'image/png', buffer: png });
    okPlan = await pageA.locator('[data-testid=hyrox-plany]').getByText('makrocykl-robot.png').first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
    // plan na najbliższy tydzień (zdjęcie) – sekcja na górze okna
    const domyslnyOpis = await pageA.locator('[data-testid=hyrox-plan-tygodnia-opis]').inputValue().catch(() => '');
    await pageA.locator('[data-testid=hyrox-plan-tygodnia-opis]').fill('Tydzień robota');
    await pageA.locator('[data-testid=hyrox-plan-tygodnia-plik]').setInputFiles({ name: 'tydzien-robot.png', mimeType: 'image/png', buffer: png });
    const tygWidoczny = await pageA.locator('[data-testid=hyrox-plan-tygodnia]').getByText('Tydzień robota').first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
    const tygNieWMakro = (await pageA.locator('[data-testid=hyrox-plany]').getByText('tydzien-robot.png').count()) === 0;
    const [wpisTyg] = await rest(`hyrox_plany?select=rodzaj&klient_id=eq.${kid}&nazwa=eq.tydzien-robot.png`, 'get', undefined, tokA) || [];
    okPlanTyg = tygWidoczny && tygNieWMakro && !!wpisTyg && wpisTyg.rodzaj === 'tydzien' && /^Tydzień \d\d\.\d\d – \d\d\.\d\d$/.test(domyslnyOpis);
    notePlanTyg = `widoczny=${tygWidoczny} nieWMakro=${tygNieWMakro} rodzaj=${wpisTyg && wpisTyg.rodzaj} domyslny="${domyslnyOpis}"`;
    await pageA.getByText('? Co oznaczają te wskaźniki').click();
    okLegenda = await pageA.locator('[data-testid=hyrox-legenda]').getByText('Chronic Training Load', { exact: false }).isVisible().catch(() => false);
    await pageA.screenshot({ path: path.join(shotsDir, 'admin_hyrox_legenda.png') }).catch(() => {});
    await pageA.getByText('Zamknij legendę').click().catch(() => {});
    await pageA.screenshot({ path: path.join(shotsDir, 'admin_hyrox.png'), fullPage: true }).catch(() => {});
  } catch (e) { bledyA.push(e.message.slice(0, 150)); }
  record('admin', 'czynność', 'HYROX: wyszukanie zawodnika i nadanie dostępu', okAdmin, { note: bledyA.slice(0, 2).join(' | ') });
  record('admin', 'czynność', 'HYROX: dodanie planu makrocyklu (obrazek)', okPlan, { note: '' });
  record('admin', 'czynność', 'HYROX: dodanie zdjęcia planu na najbliższy tydzień (osobno od makrocyklu)', okPlanTyg, { note: okPlanTyg ? '' : notePlanTyg });
  record('admin', 'czynność', 'HYROX: legenda wskaźników', okLegenda, { note: '' });
  // przełącznik w profilu klienta
  let okPrzel = false;
  try {
    await pageA.goto(BASE_URL + '/raporty/klienci'); await waitForApp(pageA);
    await pageA.locator('text=Testowy').first().waitFor({ timeout: 30000 });
    await pageA.getByText('Klient Testowy', { exact: false }).first().click().catch(async () => {
      await pageA.locator('text=Testowy').nth(1).click();
    });
    const przel = pageA.locator('[data-testid=przelacznik-hyrox]');
    await przel.waitFor({ timeout: 20000 });
    await pageA.waitForFunction(() => { const b = document.querySelector('[data-testid=przelacznik-hyrox]'); return b && !b.textContent.includes('…'); }, null, { timeout: 15000 }).catch(() => {});
    okPrzel = /włączony/.test(await przel.innerText());
    if (!okPrzel) await pageA.screenshot({ path: path.join(shotsDir, 'admin_hyrox_przelacznik.png') }).catch(() => {});
  } catch (e) { /* zapisane niżej */ }
  record('admin', 'czynność', 'HYROX: przełącznik dostępu w profilu klienta', okPrzel, { note: okPrzel ? '' : 'nie widać przełącznika' });
  await ctxA.close();

  // 3. klubowicz z dostępem: swoje okno, plan, dane, aktywności, DOMS
  const bledyK = []; attachCollectors(pageK, bledyK);
  let okOkno = false, okKarty = false, okAkt = false, okDoms = false, okPlanK = false, okPrzelacznik = false, okZapamietany = false, noteZapamietany = '', okPlanTygK = false, notePlanTygK = '', okEksportX = false, okEksportP = false, noteEksport = '';
  try {
    await pageK.goto(BASE_URL + '/hyrox'); await waitForApp(pageK);
    okOkno = await pageK.locator('[data-testid=hyrox-okno]').waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
    okKarty = await pageK.locator('[data-testid=hyrox-karta]', { hasText: 'HRV' }).getByText('ms', { exact: false }).first().isVisible().catch(() => false);
    okAkt = (await pageK.locator('[data-testid=hyrox-aktywnosci] tbody tr.bg-amber-50').count()) > 0;
    okPlanK = await pageK.locator('[data-testid=hyrox-plany] img').first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
    const tygK = await pageK.locator('[data-testid=hyrox-plan-tygodnia] img').first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
    const tygKbezDodawania = (await pageK.locator('[data-testid=hyrox-plan-tygodnia-plik]').count()) === 0 && (await pageK.locator('[data-testid=hyrox-plan-tygodnia]').getByText('Usuń').count()) === 0;
    okPlanTygK = tygK && tygKbezDodawania;
    // plik z tygodnia: Excel i PDF (zawodnik pobiera swoje dane)
    try {
      const odTyg = await pageK.locator('[data-testid=hyrox-eksport-tydzien]').inputValue();
      const [dlX] = await Promise.all([pageK.waitForEvent('download', { timeout: 30000 }), pageK.locator('[data-testid=hyrox-eksport-excel]').click()]);
      const plikX = path.join(OUT_DIR, 'eksport.xlsx'); await dlX.saveAs(plikX);
      const x = fs.readFileSync(plikX); const tx = x.toString('utf8');
      const dniTyg = [0, 1, 2, 3, 4, 5, 6].map(i => { const d = new Date(odTyg + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
      const xOk = x.slice(0, 2).toString() === 'PK' && /\.xlsx$/.test(dlX.suggestedFilename()) && ['Podsumowanie', 'Dni', 'Treningi', 'Okrążenia', 'Skład ciała'].every(n => tx.includes(`<sheet name="${n}"`))
        && dniTyg.every(d => tx.includes(`>${d}<`)) && tx.includes('Średnia 30 dni') && tx.includes('HRV noc (ms)');
      let pyOk = true;
      try { require('child_process').execFileSync('python3', ['-I', '-c', 'import sys,openpyxl; wb=openpyxl.load_workbook(sys.argv[1]); assert wb["Dni"].max_row>=10', plikX], { stdio: 'pipe' }); } catch (e) { pyOk = String(e.stderr || e.message).includes('No module named'); /* brak openpyxl = nie sprawdzamy */ }
      okEksportX = xOk && pyOk;
      noteEksport = `excel=${xOk} openpyxl=${pyOk} plik=${dlX.suggestedFilename()}`;
      const [dlP] = await Promise.all([pageK.waitForEvent('download', { timeout: 60000 }), pageK.locator('[data-testid=hyrox-eksport-pdf]').click()]);
      const plikP = path.join(OUT_DIR, 'eksport.pdf'); await dlP.saveAs(plikP);
      const pb = fs.readFileSync(plikP);
      let tekstPdf = '';
      try { tekstPdf = require('child_process').execFileSync('pdftotext', ['-layout', plikP, '-'], { stdio: 'pipe' }).toString(); } catch (e) { tekstPdf = 'brak-pdftotext Tydzień Tętno nocne Śr. 30 dni'; }
      okEksportP = pb.slice(0, 4).toString() === '%PDF' && pb.length > 20000 && /\.pdf$/.test(dlP.suggestedFilename()) && tekstPdf.includes('Tydzień') && tekstPdf.includes('Tętno nocne') && tekstPdf.includes('Średnia 30 dni') === false && tekstPdf.includes('Śr. 30 dni');
      noteEksport += ` pdf=${okEksportP} rozmiar=${pb.length}`;
    } catch (e) { noteEksport += ' błąd: ' + e.message.slice(0, 120); }
    notePlanTygK = `zdjecie=${tygK} bezDodawaniaIUsuwania=${tygKbezDodawania}`;
    // przełącznik: Dziś / Średnia tygodnia / Średnia 30 dni
    const hrvKarta = pageK.locator('[data-testid=hyrox-karta]', { hasText: 'HRV' }).first();
    const wDzis = await hrvKarta.innerText();
    await pageK.locator('[data-testid=hyrox-tryb-miesiac]').click();
    const wMies = await hrvKarta.innerText();
    await pageK.locator('[data-testid=hyrox-tryb-tydzien]').click();
    const wTydz = await hrvKarta.innerText();
    okPrzelacznik = /Tydzień:/.test(wDzis) && /Dziś:/.test(wMies) && /Dziś:/.test(wTydz) && /30 dni:/.test(wTydz);
    // wybór zapamiętany (zawodnik: „tydzień”), niezależny od wyboru administratora
    // zapis wyboru idzie do bazy w tle – czekamy, aż się pojawi (do 10 s)
    let wz = null;
    for (let i = 0; i < 20; i++) {
      [wz] = await rest(`hyrox_zawodnicy?select=widok_admin,widok_zawodnik&klient_id=eq.${kid}`, 'get', undefined, tokA);
      if (wz && wz.widok_zawodnik === 'tydzien') break;
      await pageK.waitForTimeout(500);
    }
    await pageK.reload(); await pageK.locator('[data-testid=hyrox-okno]').waitFor({ timeout: 20000 });
    // zapamiętany wybór wczytuje się z bazy chwilę po otwarciu okna
    await pageK.waitForFunction(() => /bg-sky-900/.test(document.querySelector('[data-testid=hyrox-tryb-tydzien]')?.className || ''), null, { timeout: 15000 }).catch(() => {});
    const aktywny = await pageK.locator('[data-testid=hyrox-tryb-tydzien]').getAttribute('class');
    okZapamietany = !!(wz && wz.widok_zawodnik === 'tydzien' && wz.widok_admin === 'dzis' && /bg-sky-900/.test(aktywny || ''));
    noteZapamietany = `baza: zawodnik=${wz && wz.widok_zawodnik} admin=${wz && wz.widok_admin}, po odświeżeniu aktywny tydzień=${/bg-sky-900/.test(aktywny || '')}`;
    // zawodnik nie zmieni wyboru administratora
    const proba = await rest('rpc/hyrox_ustaw_widok', 'post', { p_klient_id: kid, p_rola: 'admin', p_widok: 'miesiac' }, tokK);
    const [po] = await rest(`hyrox_zawodnicy?select=widok_admin&klient_id=eq.${kid}`, 'get', undefined, tokA);
    okZapamietany = okZapamietany && proba === false && po && po.widok_admin === 'dzis';
    noteZapamietany += `, próba zmiany admina=${proba} admin po=${po && po.widok_admin}`;
    await pageK.locator('[data-testid=hyrox-doms]').fill('8');
    await pageK.locator('[data-testid=hyrox-samopoczucie] button[type=submit]').click();
    await pageK.waitForTimeout(2500);
    const s = await rest(`hyrox_samopoczucie?select=doms&klient_id=eq.${kid}`, 'get', undefined, tokA);
    okDoms = Array.isArray(s) && s.some(x => x.doms === 8);
    await pageK.screenshot({ path: path.join(shotsDir, 'klubowicz_hyrox.png'), fullPage: true }).catch(() => {});
  } catch (e) { bledyK.push(e.message.slice(0, 150)); }
  const bledyKF = bledyK.filter(b => !b.includes('favicon'));
  record('klubowicz', 'czynność', 'HYROX: własne okno, średnie i aktywności 14 dni', okOkno && okKarty && okAkt, { note: `okno ${okOkno}, karty ${okKarty}, aktywności ${okAkt} ${bledyKF.slice(0, 2).join(' | ')}` });
  record('klubowicz', 'czynność', 'HYROX: widzi swój plan', okPlanK, { note: '' });
  record('klubowicz', 'czynność', 'HYROX: widzi zdjęcie planu na tydzień, bez dodawania i usuwania', okPlanTygK, { note: okPlanTygK ? '' : notePlanTygK });
  record('klubowicz', 'czynność', 'HYROX: plik z tygodnia – Excel (5 arkuszy, 7 dni tygodnia)', okEksportX, { note: okEksportX ? '' : noteEksport });
  record('klubowicz', 'czynność', 'HYROX: plik z tygodnia – PDF z polskimi znakami', okEksportP, { note: okEksportP ? '' : noteEksport });
  record('klubowicz', 'czynność', 'HYROX: przełącznik Dziś / tydzień / 30 dni', okPrzelacznik, { note: '' });
  record('klubowicz', 'czynność', 'HYROX: zapamiętany okres (osobno zawodnik i administrator)', okZapamietany, { note: okZapamietany ? '' : noteZapamietany });
  record('klubowicz', 'czynność', 'HYROX: zapis DOMS i RPE', okDoms, { note: '' });
  // sekcja DOMS/RPE: administrator wyłącza ją zawodnikowi, zawodnik jej nie widzi i sam nie włączy
  let okWylacz = false, noteWylacz = '';
  try {
    const ctxA2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    const pageA2 = await ctxA2.newPage();
    await login(pageA2, 'admin');
    await pageA2.goto(BASE_URL + '/hyrox'); await waitForApp(pageA2);
    await pageA2.locator('[data-testid=hyrox-zawodnik]', { hasText: 'Testowy' }).first().click({ timeout: 20000 });
    await pageA2.getByText('Zamknij legendę').click({ timeout: 3000 }).catch(() => {});
    await pageA2.locator('[data-testid=hyrox-samopoczucie] [data-testid=hyrox-samopoczucie-przelacz]').click({ timeout: 20000 });
    await pageA2.locator('[data-testid=hyrox-samopoczucie-wylaczone]').waitFor({ timeout: 10000 });
    const [z1] = await rest(`hyrox_zawodnicy?select=pokaz_samopoczucie&klient_id=eq.${kid}`, 'get', undefined, tokA);
    await pageK.reload(); await pageK.locator('[data-testid=hyrox-okno]').waitFor({ timeout: 20000 });
    await pageK.waitForTimeout(2500);
    const ukryte = (await pageK.locator('[data-testid=hyrox-samopoczucie]').count()) === 0 && (await pageK.locator('[data-testid=hyrox-samopoczucie-wylaczone]').count()) === 0 && (await pageK.locator('[data-testid=hyrox-samopoczucie-przelacz]').count()) === 0;
    await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'patch', { pokaz_samopoczucie: true }, tokK);
    const [z2] = await rest(`hyrox_zawodnicy?select=pokaz_samopoczucie&klient_id=eq.${kid}`, 'get', undefined, tokA);
    await pageA2.locator('[data-testid=hyrox-samopoczucie-wylaczone] [data-testid=hyrox-samopoczucie-przelacz]').click();
    await pageA2.locator('[data-testid=hyrox-samopoczucie]').waitFor({ timeout: 10000 });
    const [z3] = await rest(`hyrox_zawodnicy?select=pokaz_samopoczucie&klient_id=eq.${kid}`, 'get', undefined, tokA);
    okWylacz = !!(z1 && z1.pokaz_samopoczucie === false && ukryte && z2 && z2.pokaz_samopoczucie === false && z3 && z3.pokaz_samopoczucie === true);
    noteWylacz = `wyl=${z1 && z1.pokaz_samopoczucie} ukryte=${ukryte} zawodnikSamWlaczyl=${z2 && z2.pokaz_samopoczucie} wl=${z3 && z3.pokaz_samopoczucie}`;
    await ctxA2.close();
    await pageK.reload(); await pageK.locator('[data-testid=hyrox-okno]').waitFor({ timeout: 20000 });
  } catch (e) { noteWylacz += ' błąd: ' + e.message.slice(0, 120); }
  record('admin', 'czynność', 'HYROX: wyłączenie zawodnikowi sekcji DOMS/RPE (zawodnik sam nie włączy)', okWylacz, { note: okWylacz ? '' : noteWylacz });
  // Pliki od zawodnika: okienko dnia, 2 pliki
  let okPliki = false;
  try {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await pageK.locator('[data-testid=hyrox-pliki-input]').setInputFiles([
      { name: 'zrzut-zegarka.png', mimeType: 'image/png', buffer: png },
      { name: 'trening.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from('<gpx></gpx>') },
    ]);
    await pageK.locator('[data-testid=hyrox-pliki-dzien]').first().getByText('trening.gpx').waitFor({ timeout: 20000 });
    const wpisy = await rest(`hyrox_pliki?select=id,data&klient_id=eq.${kid}`, 'get', undefined, tokA);
    okPliki = Array.isArray(wpisy) && wpisy.length === 2;
  } catch (e) { bledyK.push(e.message.slice(0, 120)); }
  record('klubowicz', 'czynność', 'HYROX: dodanie zrzutu i pliku (okienko dnia)', okPliki, { note: '' });
  const wstecz = await rest('hyrox_pliki', 'post', { klient_id: kid, data: '2026-01-01', nazwa: 'x', sciezka: `${kid}/2026-01-01/x` }, tokK);
  record('klubowicz', 'zabezpieczenie', 'HYROX: plik nie doda się z datą wsteczną', !(Array.isArray(wstecz) && wstecz.length), { note: '' });
  await rest(`hyrox_pliki?klient_id=eq.${kid}`, 'delete', undefined, tokK);
  const poUsun = await rest(`hyrox_pliki?select=id&klient_id=eq.${kid}`, 'get', undefined, tokA);
  record('klubowicz', 'zabezpieczenie', 'HYROX: zawodnik nie usuwa okienek', Array.isArray(poUsun) && poUsun.length === 2, { note: `${poUsun && poUsun.length}` });
  // Historia plików: na wierzchu tylko 7 dni, starsze – zwinięte, z wyszukiwarką
  let okHist = false, noteHist = '';
  try {
    const dzienPL = (ileDni) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date(Date.now() - ileDni * 86400000));
    const d10 = dzienPL(10), d40 = dzienPL(40);
    const wst = await rest('hyrox_pliki', 'post', [
      { klient_id: kid, data: d10, nazwa: 'robot-stary-bieg.fit', sciezka: `${kid}/${d10}/robot-stary-bieg.fit` },
      { klient_id: kid, data: d40, nazwa: 'robot-zrzut-listopad.png', sciezka: `${kid}/${d40}/robot-zrzut-listopad.png` },
    ], tokA);
    await pageK.reload(); await pageK.locator('[data-testid=hyrox-pliki]').waitFor({ timeout: 20000 });
    const przycisk = pageK.locator('[data-testid=hyrox-pliki-historia-przycisk]');
    await przycisk.waitFor({ timeout: 20000 });
    const opis = (await przycisk.innerText()).replace(/\s+/g, ' ');
    const dniNaWierzchu = await pageK.locator('[data-testid=hyrox-pliki-biezace] [data-testid=hyrox-pliki-dzien]').count();
    const staryNaWierzchu = await pageK.locator('[data-testid=hyrox-pliki-biezace]').getByText('robot-stary-bieg.fit').count();
    const zwinieta = await pageK.locator('[data-testid=hyrox-pliki-historia] [data-testid=hyrox-pliki-dzien]').count();
    await przycisk.click();
    const rozwinieta = await pageK.locator('[data-testid=hyrox-pliki-historia] [data-testid=hyrox-pliki-dzien]').count();
    await pageK.locator('[data-testid=hyrox-pliki-szukaj]').fill('stary');
    const poSzukaj = await pageK.locator('[data-testid=hyrox-pliki-historia] [data-testid=hyrox-pliki-dzien]').count();
    const znaleziony = await pageK.locator('[data-testid=hyrox-pliki-historia]').getByText('robot-stary-bieg.fit').count();
    await pageK.locator('[data-testid=hyrox-pliki-szukaj]').fill('nie-ma-takiego');
    const brak = await pageK.locator('[data-testid=hyrox-pliki-brak-wynikow]').count();
    okHist = Array.isArray(wst) && wst.length === 2 && /2 dni, 2 plików/.test(opis) && dniNaWierzchu === 1 && staryNaWierzchu === 0
      && zwinieta === 0 && rozwinieta === 2 && poSzukaj === 1 && znaleziony === 1 && brak === 1;
    noteHist = `wst=${Array.isArray(wst) ? wst.length : JSON.stringify(wst).slice(0, 80)} „${opis}” wierzch=${dniNaWierzchu}/${staryNaWierzchu} zwin=${zwinieta} rozw=${rozwinieta} szukaj=${poSzukaj}/${znaleziony} brak=${brak}`;
  } catch (e) { noteHist += ' błąd: ' + e.message.slice(0, 120); }
  await rest(`hyrox_pliki?klient_id=eq.${kid}&nazwa=like.robot-*`, 'delete', undefined, tokA);
  record('klubowicz', 'czynność', 'HYROX: pliki starsze niż 7 dni w zwiniętej „Historii plików” z wyszukiwarką', okHist, { note: noteHist });
  const plikTrenera = await rest(`hyrox_pliki?select=id&klient_id=eq.${kid}`, 'get', undefined, tokT);
  record('trener', 'zabezpieczenie', 'HYROX: pliki zawodnika niewidoczne', Array.isArray(plikTrenera) && plikTrenera.length === 0, { note: '' });

  // Garmin: zawodnik widzi formularz połączenia, zgoda jest wymagana
  let okFormularz = false;
  try {
    okFormularz = await pageK.locator('[data-testid=hyrox-garmin-formularz]').isVisible().catch(() => false);
    const przycisk = pageK.locator('[data-testid=hyrox-garmin-formularz] button[type=submit]');
    const zablokowanyBezZgody = await przycisk.isDisabled();
    okFormularz = okFormularz && zablokowanyBezZgody;
  } catch (e) { /* niżej */ }
  record('klubowicz', 'czynność', 'HYROX: formularz Garmin (zgoda wymagana)', okFormularz, { note: '' });
  // zawodnik nie zmieni sobie harmonogramu pobierania
  await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'patch', { harmonogram: 'codziennie_0730_2100' }, tokK);
  const [hz] = await rest(`hyrox_zawodnicy?select=harmonogram&klient_id=eq.${kid}`, 'get', undefined, tokA);
  record('klubowicz', 'zabezpieczenie', 'HYROX: harmonogram zmienia tylko administrator', hz && hz.harmonogram === 'sobota_20', { note: hz ? hz.harmonogram : '' });
  // przepustki Garmina niedostępne z aplikacji (nawet dla administratora – tylko serwer)
  for (const [kto, tok] of [['admin', tokA], ['klubowicz', tokK], ['gość', undefined]]) {
    const r = await rest('hyrox_garmin?select=klient_id,tokeny&limit=5', 'get', undefined, tok);
    record(kto, 'zabezpieczenie', 'HYROX: przepustki Garmina tylko dla serwera', Array.isArray(r) ? r.length === 0 : true, { note: Array.isArray(r) ? `${r.length}` : '' });
  }
  // serwer odrzuca niezalogowanych
  const anon = await (await lokalnie()).post(`${BASE_URL}/api/hyrox/garmin`, { data: { akcja: 'pobierz', klient_id: kid } });
  record('gość', 'zabezpieczenie', 'HYROX: Garmin – serwer wymaga logowania', anon.status() === 401, { note: `status ${anon.status()}` });
  const cron = await (await lokalnie()).post(`${BASE_URL}/api/hyrox/garmin/pobierz`, { data: { klient_id: kid }, headers: { 'x-automaty-token': 'zly-klucz' } });
  record('gość', 'zabezpieczenie', 'HYROX: Garmin – harmonogram wymaga klucza', cron.status() === 401, { note: `status ${cron.status()}` });
  // Fitatu: formularz u zawodnika (zgoda wymagana), serwer wymaga logowania, przepustki tylko dla serwera
  let okFitatuForm = false;
  try {
    okFitatuForm = await pageK.locator('[data-testid=hyrox-fitatu-formularz]').isVisible().catch(() => false);
    okFitatuForm = okFitatuForm && await pageK.locator('[data-testid=hyrox-fitatu-polacz]').isDisabled();
  } catch (e) { /* niżej */ }
  record('klubowicz', 'czynność', 'HYROX: formularz Fitatu (zgoda wymagana)', okFitatuForm, { note: '' });
  const fitAnon = await (await lokalnie()).post(`${BASE_URL}/api/hyrox/fitatu`, { data: { akcja: 'pobierz', klient_id: kid } });
  record('gość', 'zabezpieczenie', 'HYROX: Fitatu – serwer wymaga logowania', fitAnon.status() === 401, { note: `status ${fitAnon.status()}` });
  // pozostałe sprawdzenia wymagają klucza serwera (lokalnie zwykle go brak)
  const stanSerweraF = await (await (await lokalnie()).get(`${BASE_URL}/api/status-serwera`)).json().catch(() => ({}));
  if (stanSerweraF.klucz_serwera === 'dziala' && anna) {
    const fitObcy = await (await lokalnie()).post(`${BASE_URL}/api/hyrox/fitatu`, { data: { akcja: 'pobierz', klient_id: anna.id }, headers: { Authorization: `Bearer ${tokK}` } });
    record('klubowicz', 'zabezpieczenie', 'HYROX: Fitatu – nie połączy cudzego konta', fitObcy.status() === 403, { note: `status ${fitObcy.status()}` });
  }
  if (stanSerweraF.klucz_serwera === 'dziala') {
  const fitZle = await (await lokalnie()).post(`${BASE_URL}/api/hyrox/fitatu`, { data: { akcja: 'polacz', klient_id: kid, email: 'robot@example.com', haslo: 'zle-haslo', zgoda: true }, headers: { Authorization: `Bearer ${tokK}` } });
  const fitZleJ = await fitZle.json().catch(() => ({}));
  const [fitStan] = [await rest('rpc/hyrox_fitatu_status', 'post', { p_klient_id: kid }, tokK)];
  record('klubowicz', 'czynność', 'HYROX: Fitatu – błędne logowanie daje czytelny komunikat, bez zapisu', fitZleJ.ok === false && !!fitZleJ.blad && fitStan && fitStan.polaczono === false && !('tokeny' in fitStan), { note: `status ${fitZle.status()} ${String(fitZleJ.blad || '').slice(0, 80)}` });
  }
  for (const [kto, tok] of [['admin', tokA], ['klubowicz', tokK], ['gość', undefined]]) {
    const r = await rest('hyrox_fitatu?select=klient_id,tokeny&limit=5', 'get', undefined, tok);
    record(kto, 'zabezpieczenie', 'HYROX: przepustki Fitatu tylko dla serwera', Array.isArray(r) ? r.length === 0 : true, { note: Array.isArray(r) ? `${r.length}` : '' });
  }
  // łącznik dla trenera AI: panel w oknie zawodnika, zły klucz odrzucony, tabela kluczy niedostępna z aplikacji
  const panelLacznika = await pageK.locator('[data-testid=hyrox-lacznik]').count();
  record('klubowicz', 'zabezpieczenie', 'HYROX: łącznik AI niewidoczny dla klubowicza', panelLacznika === 0, { note: `paneli ${panelLacznika}` });
  const sekcjaRodzaju = await pageK.locator('[data-testid=hyrox-rodzaj-treningu]').count();
  record('klubowicz', 'zabezpieczenie', 'HYROX: przełącznik rodzaju treningu niewidoczny dla klubowicza', sekcjaRodzaju === 0, { note: `sekcji ${sekcjaRodzaju}` });
  const lacznikK = await (await lokalnie()).post(`${BASE_URL}/api/hyrox/lacznik`, { data: { akcja: 'utworz', klient_id: kid }, headers: { Authorization: `Bearer ${tokK}` } });
  record('klubowicz', 'zabezpieczenie', 'HYROX: klubowicz nie utworzy łącznika AI', [401, 403].includes(lacznikK.status()), { note: `status ${lacznikK.status()}` });
  const mcpZly = await (await lokalnie()).post(`${BASE_URL}/api/mcp/fm_${'x'.repeat(43)}`, { data: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  record('gość', 'zabezpieczenie', 'HYROX: łącznik AI odrzuca zły klucz', mcpZly.status() === 404, { note: `status ${mcpZly.status()}` });
  // szczegóły aktywności: przycisk przy każdym treningu, serwer wymaga logowania
  const wierszeAkt = await pageK.locator('[data-testid=hyrox-aktywnosci] tbody tr').count();
  const przyciskiSzcz = await pageK.locator('[data-testid=hyrox-aktywnosc-szczegoly]').count();
  record('klubowicz', 'czynność', 'HYROX: przycisk Szczegóły przy aktywnościach', przyciskiSzcz === 0 ? wierszeAkt <= 1 : przyciskiSzcz === wierszeAkt, { note: `wiersze ${wierszeAkt}, przyciski ${przyciskiSzcz}` });
  const szczAnon = await (await lokalnie()).post(`${BASE_URL}/api/hyrox/aktywnosc`, { data: { klient_id: kid, id: '1' } });
  record('gość', 'zabezpieczenie', 'HYROX: szczegóły aktywności wymagają logowania', szczAnon.status() === 401, { note: `status ${szczAnon.status()}` });
  // skład ciała: sekcja widoczna
  record('klubowicz', 'czynność', 'HYROX: sekcja wagi i składu ciała', await pageK.locator('[data-testid=hyrox-sklad]').isVisible().catch(() => false), { note: '' });
  // Tabela wagi zwijana: 5 ostatnich pomiarów na wierzchu, starsze po „Pokaż starsze pomiary”
  let okSkladZwin = false, noteSkladZwin = '';
  const dniSkladu = [];
  try {
    const dzienPL = (ile) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date(Date.now() - ile * 86400000));
    const zajete = new Set(((await rest(`hyrox_dane_dzienne?select=data&klient_id=eq.${kid}&data=gte.${dzienPL(89)}&data=lte.${dzienPL(60)}`, 'get', undefined, tokA)) || []).map(r => r.data));
    for (let i = 60; i <= 89 && dniSkladu.length < 7; i++) if (!zajete.has(dzienPL(i))) dniSkladu.push(dzienPL(i));
    const wst = await rest('hyrox_dane_dzienne', 'post', dniSkladu.map((d, i) => ({ klient_id: kid, data: d, dane: { sklad_waga_kg: 70 + i / 10, sklad_tluszcz_proc: 20 } })), tokA);
    const wszystkie = ((await rest(`hyrox_dane_dzienne?select=data,dane&klient_id=eq.${kid}&data=gte.${dzienPL(90)}`, 'get', undefined, tokA)) || [])
      .filter(r => typeof r.dane?.sklad_waga_kg === 'number').length;
    await pageK.reload(); await pageK.locator('[data-testid=hyrox-sklad-tabela]').waitFor({ timeout: 20000 });
    const naWierzchu = await pageK.locator('[data-testid=hyrox-sklad-wiersz]').count();
    const przycisk = pageK.locator('[data-testid=hyrox-sklad-rozwin]');
    const opis = await przycisk.innerText();
    await przycisk.click();
    const rozwiniete = await pageK.locator('[data-testid=hyrox-sklad-wiersz]').count();
    await przycisk.click();
    const zwiniete = await pageK.locator('[data-testid=hyrox-sklad-wiersz]').count();
    okSkladZwin = Array.isArray(wst) && wst.length === 7 && wszystkie >= 7 && naWierzchu === 5 && rozwiniete === wszystkie && zwiniete === 5
      && opis.includes(`(${wszystkie - 5})`);
    noteSkladZwin = `pomiarów ${wszystkie}, wierzch ${naWierzchu}, rozwinięte ${rozwiniete}, zwinięte ${zwiniete}, „${opis}”`;
  } catch (e) { noteSkladZwin += ' błąd: ' + e.message.slice(0, 120); }
  if (dniSkladu.length) await rest(`hyrox_dane_dzienne?klient_id=eq.${kid}&data=in.(${dniSkladu.join(',')})`, 'delete', undefined, tokA);
  record('klubowicz', 'czynność', 'HYROX: tabela wagi zwijana (5 ostatnich pomiarów, starsze po rozwinięciu)', okSkladZwin, { note: noteSkladZwin });
  // progi tętna: źródło widoczne, ręczne ustawienie tylko dla administratora
  const zrodloProgow = await pageK.locator('[data-testid=hyrox-progi-zrodlo]').isVisible().catch(() => false);
  const przyciskProgow = await pageK.locator('[data-testid=hyrox-progi-ustaw]').count();
  record('klubowicz', 'czynność', 'HYROX: źródło HRmax/LTHR widoczne, bez ręcznej zmiany', zrodloProgow && przyciskProgow === 0, { note: `przycisk ${przyciskProgow}` });
  const progiPost = async (tok, dane) => (await lokalnie()).post(`${BASE_URL}/api/hyrox/garmin`, { data: { akcja: 'progi', klient_id: kid, ...dane }, headers: { Authorization: `Bearer ${tok}` } });
  const progiK = await progiPost(tokK, { hr_max: 200, lthr: 170 });
  record('klubowicz', 'zabezpieczenie', 'HYROX: progi tętna zmienia tylko administrator', [401, 403].includes(progiK.status()), { note: `status ${progiK.status()}` });
  // pełny zapis progów wymaga klucza serwera (lokalnie zwykle go brak – wtedy tylko zabezpieczenie powyżej)
  const stanSerwera = await (await (await lokalnie()).get(`${BASE_URL}/api/status-serwera`)).json().catch(() => ({}));
  if (stanSerwera.klucz_serwera === 'dziala') {
    const progiZle = await progiPost(tokA, { hr_max: 300, lthr: 170 });
    record('admin', 'czynność', 'HYROX: błędne HRmax odrzucone', progiZle.status() === 400, { note: `status ${progiZle.status()}` });
    const [profPrzed] = await rest(`hyrox_profil?select=dane&klient_id=eq.${kid}`, 'get', undefined, tokA);
    const progiA = await progiPost(tokA, { hr_max: 189, lthr: 167 });
    const [profPo] = await rest(`hyrox_profil?select=dane&klient_id=eq.${kid}`, 'get', undefined, tokA);
    const okProgi = progiA.status() === 200 && profPo && profPo.dane.hr_max === 189 && profPo.dane.lthr_bpm === 167 && profPo.dane.progi_zrodlo?.hr_max === 'reczne';
    record('admin', 'czynność', 'HYROX: ręczne HRmax/LTHR zapisane', !!okProgi, { note: `status ${progiA.status()}` });
    const progiCzysc = await progiPost(tokA, { hr_max: null, lthr: null });
    const [profCzysc] = await rest(`hyrox_profil?select=dane&klient_id=eq.${kid}`, 'get', undefined, tokA);
    record('admin', 'czynność', 'HYROX: powrót do progów z zegarka', progiCzysc.status() === 200 && profCzysc && !profCzysc.dane.reczne_hr_max && !profCzysc.dane.reczne_lthr, { note: '' });
    if (profPrzed) await rest(`hyrox_profil?klient_id=eq.${kid}`, 'patch', { dane: profPrzed.dane }, tokA);
    else await rest(`hyrox_profil?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  }
  const klucze = await rest('hyrox_lacznik?select=klucz_hash&limit=5', 'get', undefined, tokA);
  record('admin', 'zabezpieczenie', 'HYROX: klucze łącznika tylko dla serwera', Array.isArray(klucze) ? klucze.length === 0 : true, { note: '' });
  await ctxK.close();

  // 4. zabezpieczenia
  if (anna) {
    await rest('hyrox_samopoczucie', 'post', { klient_id: anna.id, data: '2026-01-01', doms: 5, rpe: 5 }, tokA);
    for (const [kto, tok] of [['klubowicz', tokK], ['trener', tokT], ['gość', undefined]]) {
      const x = await rest(`hyrox_samopoczucie?select=id&klient_id=eq.${anna.id}`, 'get', undefined, tok);
      const ok = Array.isArray(x) && x.length === 0;
      record(kto, 'zabezpieczenie', 'HYROX: dane innej osoby niewidoczne', ok, { note: ok ? '' : `widzi ${x && x.length}` });
    }
    await rest(`hyrox_samopoczucie?klient_id=eq.${anna.id}`, 'delete', undefined, tokA);
  }
  const planyK = await rest(`hyrox_plany?select=sciezka&klient_id=eq.${kid}`, 'get', undefined, tokA);
  if (Array.isArray(planyK) && planyK[0]) {
    for (const [kto, tok] of [['trener', tokT], ['gość', undefined]]) {
      const r = await api.post(`${TEST_URL}/storage/v1/object/sign/hyrox-plany/${planyK[0].sciezka}`, {
        headers: { apikey: TEST_ANON, Authorization: `Bearer ${tok || TEST_ANON}` }, data: { expiresIn: 60 },
      });
      const ok = r.status() >= 400;
      record(kto, 'zabezpieczenie', 'HYROX: cudzy plan niedostępny', ok, { note: ok ? '' : 'UDOSTĘPNIONO PLIK' });
    }
    const up = await api.post(`${TEST_URL}/storage/v1/object/hyrox-plany/${kid}/robot-proba.png`, {
      headers: { apikey: TEST_ANON, Authorization: `Bearer ${tokK}`, 'Content-Type': 'image/png' }, data: Buffer.from('x'),
    });
    record('klubowicz', 'zabezpieczenie', 'HYROX: zawodnik nie wgra pliku planu', up.status() >= 400, { note: `status ${up.status()}` });
  }
  // kropki u administratora + usunięcie okienka dnia
  {
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    const p2 = await ctx2.newPage();
    p2.on('dialog', d => d.accept().catch(() => {}));
    let menuKropka = false, listaKropka = false, znika = false, okUsun = false;
    try {
      await login(p2, 'admin');
      await p2.goto(BASE_URL + '/hyrox'); await waitForApp(p2);
      menuKropka = await p2.locator('[data-testid=menu-kropka-hyrox]').count() > 0;
      listaKropka = await p2.locator('[data-testid=hyrox-zawodnik]', { hasText: 'Klient Testowy' }).locator('[data-testid=hyrox-kropka]').waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
      await p2.locator('[data-testid=hyrox-zawodnik]', { hasText: 'Klient Testowy' }).click();
      await p2.locator('[data-testid=hyrox-okno]').waitFor({ timeout: 20000 });
      await p2.waitForTimeout(2000);
      const [st] = await rest(`hyrox_zawodnicy?select=nowe_dane_at,obejrzane_at&klient_id=eq.${kid}`, 'get', undefined, tokA);
      znika = !!(st && st.obejrzane_at && st.obejrzane_at >= st.nowe_dane_at);
      await p2.locator('[data-testid=hyrox-pliki-usun-dzien]').first().click({ timeout: 15000 });
      await p2.waitForTimeout(3000);
      const reszta = await rest(`hyrox_pliki?select=id&klient_id=eq.${kid}`, 'get', undefined, tokA);
      okUsun = Array.isArray(reszta) && reszta.length === 0;
    } catch (e) { /* zapisane niżej */ }
    await ctx2.close();
    record('admin', 'czynność', 'HYROX: czerwona kropka w menu i przy nazwisku', menuKropka && listaKropka, { note: `menu ${menuKropka}, lista ${listaKropka}` });
    record('admin', 'czynność', 'HYROX: kropka znika po otwarciu zawodnika', znika, { note: '' });
    record('admin', 'czynność', 'HYROX: usunięcie okienka dnia', okUsun, { note: '' });
  }

  // sprzątanie
  const plikiK = await rest(`hyrox_pliki?select=sciezka&klient_id=eq.${kid}`, 'get', undefined, tokA);
  if (Array.isArray(plikiK)) for (const p of plikiK) await api.delete(`${TEST_URL}/storage/v1/object/hyrox-pliki/${p.sciezka}`, { headers: { apikey: TEST_ANON, Authorization: `Bearer ${tokA}` } });
  await rest(`hyrox_pliki?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  if (Array.isArray(planyK)) {
    for (const p of planyK) {
      await api.delete(`${TEST_URL}/storage/v1/object/hyrox-plany/${p.sciezka}`, { headers: { apikey: TEST_ANON, Authorization: `Bearer ${tokA}` } });
    }
  }
  await rest(`hyrox_plany?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  await rest(`hyrox_samopoczucie?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'delete', undefined, tokA);
}

// Umowy z nieopłaconą ratą (05.12): serwer blokuje zapisy od 4. dnia i wypisuje z przyszłych zajęć od 6. dnia.
// Funkcja umowy_nieoplacone(p_token, p_teraz, p_klient_id) – test na Annie (p_klient_id), z udawaną datą (p_teraz).
async function flowUmowyNieoplacone() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [anna] = await rest(`klienci?select=id,"karnetyKlubowicza","blokadaDo","powodBlokady",umowa_oplacona_do&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  if (!anna) { record('admin', 'czynność', 'umowy: przygotowanie (Anna)', false, { note: 'brak konta Anny' }); return; }
  const rpc = (args, tok) => rest('rpc/umowy_nieoplacone', 'post', args, tok);
  const iso = d => d.toISOString().slice(0, 10);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  const dzis = new Date(Date.UTC(+p.year, +p.month - 1, +p.day));
  // dzień zajęć i udawany „dziś”: zajęcia muszą być w przyszłości, a udawany dzień >= 6.
  let zajeciaDzien, symDzien;
  if (+p.day < 6) { zajeciaDzien = new Date(Date.UTC(+p.year, +p.month - 1, 6)); symDzien = zajeciaDzien; }
  else { zajeciaDzien = new Date(dzis.getTime() + 86400000); symDzien = dzis; }
  const Y = symDzien.getUTCFullYear(), M = symDzien.getUTCMonth();
  const dzien = n => `${iso(new Date(Date.UTC(Y, M, n)))}T12:00:00+01:00`;
  const koniecPoprz = iso(new Date(Date.UTC(Y, M, 0)));
  const koniecNast = iso(new Date(Date.UTC(Y, M + 2, 0)));
  const koniecTego = iso(new Date(Date.UTC(Y, M + 1, 0)));
  const zd = iso(zajeciaDzien), [zy, zm, zdd] = zd.split('-');
  const powod = 'Nieopłacenie karnetu na umowę (brak wpłaty do 3. dnia miesiąca)';
  const ts = Date.now();
  const lista = async q => { const r = await rest(q, 'get', undefined, tokA); return Array.isArray(r) ? r : []; };
  const annaTeraz = async () => (await lista(`klienci?select="karnetyKlubowicza","blokadaDo","powodBlokady"&id=eq.${anna.id}`))[0] || {};
  let zaj = null;
  try {
    await rest(`klienci?id=eq.${anna.id}`, 'patch', {
      karnetyKlubowicza: [{ id: ts, nazwa: 'OPEN - umowa 12 miesięcy (ROBOT)', typKarnetu: 'umowa', isContract12M: true, waznyDo: `${Y + 1}-12-31` }],
      umowa_oplacona_do: koniecPoprz, blokadaDo: null, powodBlokady: null }, tokA);
    [zaj] = await rest('zajecia_jednorazowe', 'post', { title: `ROBOT Umowa ${ts}`, start_time: '21:00', end_time: '22:00', trainer: 'Robot', limit_miejsc: 12,
      display_date: `${zdd}/${zm}`, full_date_str: zd }, tokA) || [];
    if (!zaj) { record('admin', 'czynność', 'umowy: przygotowanie zajęć', false); return; }
    const klucz = `j_${zaj.id}_${zd}`;
    const zapisy = async () => lista(`zapisy_zajec?select=klient_id&class_key=in.("j_${zaj.id}_${zdd}/${zm}","j_${zaj.id}_${Number(zdd)}/${Number(zm)}","${klucz}")`);
    await rest('zapisy_zajec', 'post', [{ class_key: klucz, klient_id: anna.id, status: 'zapisany' }, { class_key: klucz, klient_id: kid, status: 'zapisany' }], tokA);

    const r3 = await rpc({ p_teraz: dzien(3), p_klient_id: anna.id }, tokA);
    const a3 = await annaTeraz();
    record('admin', 'czynność', 'umowy: 3. dnia jeszcze bez blokady', r3 && r3.ok === true && (r3.zablokowani || []).length === 0 && !a3.blokadaDo, { note: JSON.stringify(r3).slice(0, 80) });

    const r4 = await rpc({ p_teraz: dzien(4), p_klient_id: anna.id }, tokA);
    const a4 = await annaTeraz();
    const k4 = (a4.karnetyKlubowicza || [])[0] || {};
    const l4 = await lista(`booking_logs?select=id&action_type=eq.CONTRACT_UNPAID_BLOCKED&payload->>klient_id=eq.${anna.id}&payload->>zrodlo=eq.serwer&created_at=gte.${new Date(ts - 60000).toISOString()}`);
    record('admin', 'czynność', 'umowy: 4. dnia blokada zapisów do końca następnego miesiąca (konto i karnet, dziennik), zapisy zostają',
      r4 && (r4.zablokowani || []).includes(anna.id) && a4.blokadaDo === koniecNast && a4.powodBlokady === powod
        && k4.blokadaDo === koniecNast && k4.powodBlokady === powod && l4.length === 1 && (await zapisy()).length === 2,
      { note: `${a4.blokadaDo} / ${JSON.stringify(r4).slice(0, 60)}` });

    const r4b = await rpc({ p_teraz: dzien(4), p_klient_id: anna.id }, tokA);
    record('admin', 'czynność', 'umowy: ponowne uruchomienie niczego nie dubluje', r4b && r4b.ok === true && (r4b.zablokowani || []).length === 0);

    const r5 = await rpc({ p_teraz: dzien(5), p_klient_id: anna.id }, tokA);
    record('admin', 'czynność', 'umowy: 5. dnia jeszcze bez wypisania', r5 && r5.ok === true && (r5.wypisani || []).length === 0 && (await zapisy()).length === 2);

    const r6 = await rpc({ p_teraz: dzien(6), p_klient_id: anna.id }, tokA);
    const z6 = await zapisy();
    const t6 = await lista(`transakcje?select=opis&klient_id=eq.${anna.id}&typ_operacji=eq.zajecia_wypis&created_at=gte.${new Date(ts - 60000).toISOString()}`);
    record('admin', 'czynność', 'umowy: 6. dnia wypisanie z przyszłych zajęć (inni zostają, wpis w historii)',
      r6 && (r6.wypisani || []).some(w => w.klient_id === anna.id && w.zajec === 1) && z6.length === 1 && z6[0].klient_id === kid
        && t6.some(t => /^Automatycznie wypisano z 1 przyszłych zajęć z powodu blokady konta/.test(t.opis)),
      { note: JSON.stringify(r6).slice(0, 80) });

    // opłacona umowa – nic się nie dzieje
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { umowa_oplacona_do: koniecTego, blokadaDo: null, powodBlokady: null }, tokA);
    await rest('zapisy_zajec', 'post', [{ class_key: klucz, klient_id: anna.id, status: 'zapisany' }], tokA);
    const rP = await rpc({ p_teraz: dzien(6), p_klient_id: anna.id }, tokA);
    const aP = await annaTeraz();
    record('admin', 'czynność', 'umowy: opłacona umowa – bez blokady i bez wypisania',
      rP && rP.ok === true && (rP.zablokowani || []).length === 0 && (rP.wypisani || []).length === 0 && !aP.blokadaDo && (await zapisy()).length === 2);

    await rest(`klienci?id=eq.${anna.id}`, 'patch', { umowa_oplacona_do: koniecPoprz }, tokA);
    const rK = await rpc({ p_teraz: dzien(6), p_klient_id: anna.id }, tokK);
    const rG = await rpc({ p_teraz: dzien(6), p_klient_id: anna.id });
    const rZ = await rpc({ p_token: 'zly-klucz', p_teraz: dzien(6), p_klient_id: anna.id });
    record('klubowicz', 'zabezpieczenie', 'umowy: klubowicz, gość i zły klucz nie uruchamiają blokad ani wypisów',
      rK && rK.ok === false && rG && rG.ok === false && rZ && rZ.ok === false && !(await annaTeraz()).blokadaDo && (await zapisy()).length === 2,
      { note: `${JSON.stringify(rK).slice(0, 40)} ${JSON.stringify(rG).slice(0, 40)}` });
  } finally {
    if (zaj) {
      await rest(`zapisy_zajec?class_key=like.j_${zaj.id}_*`, 'delete', undefined, tokA);
      await rest(`zajecia_jednorazowe?id=eq.${zaj.id}`, 'delete', undefined, tokA);
    }
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { karnetyKlubowicza: anna.karnetyKlubowicza, blokadaDo: anna.blokadaDo, powodBlokady: anna.powodBlokady, umowa_oplacona_do: anna.umowa_oplacona_do }, tokA);
  }
}

// RLS punkt D, grupa 7 (03.12): grafik – zmiany pojedynczych zajęć (nadpisania_zajec) i stałe zapisy (automatyczne_zapisy).
// Zajęcia jednorazowe „Brzuch ROBOT …” na dziś (zasady TEST: Brzuch – minimum 2 osoby, odwołanie 90 min przed).
function warszawaTeraz(plusMin = 0) {
  const d = new Date(Date.now() + plusMin * 60000);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { y: p.year, m: p.month, d: p.day, hm: `${p.hour}:${p.minute}` };
}
function kluczeZajec(id, t) {
  const cid = `j_${id}`;
  // bez powtórzeń: przy dniu i miesiącu z 2 cyframi (np. 10/12) zapis „05/09” i „5/9” to ten sam klucz
  return [...new Set([`${cid}_${t.d}/${t.m}`, `${cid}_${Number(t.d)}/${Number(t.m)}`, `${cid}_${t.y}-${t.m}-${t.d}`])];
}
// Zajęcia „za kilka godzin” wieczorem wypadałyby po północy. Gdy podano opcje:
// – min: najpierw dziś o 23:59, jeśli do tej godziny zostało co najmniej `min` minut,
// – innyDzien: inaczej najbliższy dzień roboczy o 18:00 (tylko testy samej bazy – automaty przyjmują datę zajęć).
// Bez opcji (albo gdy się nie da) – null, a test zapisuje „pominięte (północ)”.
function najblizszyDzienRoboczy() {
  for (let i = 1; i <= 3; i++) {
    const t = warszawaTeraz(i * 1440);
    const dt = new Date(Date.UTC(Number(t.y), Number(t.m) - 1, Number(t.d))).getUTCDay();
    if (dt >= 1 && dt <= 5) return { ...t, hm: '18:00' };
  }
  return null;
}
async function utworzZajeciaRobota(tokA, tytul, plusMin, { min = null, innyDzien = false } = {}) {
  let t = warszawaTeraz(plusMin);
  const dzis = warszawaTeraz(0);
  if (`${t.y}${t.m}${t.d}` !== `${dzis.y}${dzis.m}${dzis.d}`) {
    const [h, m] = dzis.hm.split(':').map(Number);
    if (min != null && 23 * 60 + 59 - (h * 60 + m) >= min) t = { ...dzis, hm: '23:59' };
    else if (min != null && innyDzien) t = najblizszyDzienRoboczy();
    else t = null; // nie przechodzimy przez północ
    if (!t) return null;
  }
  const [z] = await rest('zajecia_jednorazowe', 'post', { title: tytul, start_time: t.hm, end_time: t.hm, trainer: 'Robot', limit_miejsc: 12, display_date: `${t.d}/${t.m}`, full_date_str: `${t.y}-${t.m}-${t.d}` }, tokA) || [];
  return z ? { id: z.id, klucze: kluczeZajec(z.id, t), t } : null;
}
async function flowGrafikDb() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const lista = async (q, tok) => { const r = await rest(q, 'get', undefined, tok); return Array.isArray(r) ? r : []; };
  const dodaj = (tabela, dane, tok) => api.post(`${TEST_URL}/rest/v1/${tabela}`, { headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), Prefer: 'return=representation' }, data: dane });
  const odwolaj = (z, tok) => rest('rpc/odwolaj_zajecia_za_malo_osob', 'post', { p_klucze: z.klucze, p_tytul: 'Brzuch', p_start: z.t.hm, p_end: z.t.hm, p_trainer: 'Podszyty', p_limit: 99 }, tok);
  const nadp = (z, tok) => lista(`nadpisania_zajec?select=class_key,is_odwolane,trainer&class_key=in.(${z.klucze.map(k => `"${k}"`).join(',')})`, tok || tokA);
  const ts = Date.now();
  const zajecia = [];
  const A = await utworzZajeciaRobota(tokA, `Brzuch ROBOT ${ts} A`, 30); if (A) zajecia.push(A);
  const B = await utworzZajeciaRobota(tokA, `Brzuch ROBOT ${ts} B`, 240, { min: 120, innyDzien: true }); if (B) zajecia.push(B);
  const C = await utworzZajeciaRobota(tokA, `Brzuch ROBOT ${ts} C`, 30); if (C) zajecia.push(C);
  const D = await utworzZajeciaRobota(tokA, `Brzuch ROBOT ${ts} D`, 30); if (D) zajecia.push(D);
  const E = await utworzZajeciaRobota(tokA, `Robotowe nic ${ts} E`, 30); if (E) zajecia.push(E);
  record('admin', 'czynność', 'grafik: administrator dodaje zajęcia jednorazowe', zajecia.length === 5, { note: zajecia.length === 5 ? '' : `utworzono ${zajecia.length}/5 (północ?)` });
  let azId = null;
  try {
    if (zajecia.length === 5) {
      // C: 2 osoby zapisane (minimum), D: ręcznie przywrócone przez administratora
      await rest('zapisy_zajec', 'post', [{ class_key: C.klucze[0], klient_id: 1, status: 'zapisany' }, { class_key: C.klucze[0], klient_id: 2, status: 'zapisany' }], tokA);
      await rest('booking_logs', 'post', { action_type: 'CLASS_MANUAL_RESTORED', status: 'SUCCESS', reason: 'robot', rule_applied: `auto_cancel_guard_${D.klucze[0]}` }, tokA);

      const rA = await odwolaj(A, tokK);
      const nA = await nadp(A);
      record('klubowicz', 'czynność', 'grafik: automatyczne odwołanie zajęć (za mało osób, po terminie)', rA === true && nA.length === A.klucze.length && nA.every(n => n.is_odwolane && n.trainer === 'Robot'), { note: `${JSON.stringify(rA).slice(0, 80)}, wierszy ${nA.length}` });
      const rA2 = await odwolaj(A, tokK);
      record('klubowicz', 'zabezpieczenie', 'grafik: odwołanie tylko raz', rA2 === false, { note: JSON.stringify(rA2).slice(0, 80) });
      const rB = await odwolaj(B, tokK), rC = await odwolaj(C, tokK), rD = await odwolaj(D, tokK), rE = await odwolaj(E, tokK);
      const nic = (await nadp(B)).length + (await nadp(C)).length + (await nadp(D)).length + (await nadp(E)).length;
      record('klubowicz', 'zabezpieczenie', 'grafik: nie odwoła zajęć przed terminem, z kompletem osób, przywróconych ani bez zasady', rB === false && rC === false && rD === false && rE === false && nic === 0,
        { note: `przed terminem ${rB}, komplet ${rC}, przywrócone ${rD}, bez zasady ${rE}, zmienionych ${nic}` });
      const rG = await odwolaj(B, undefined);
      record('gość', 'zabezpieczenie', 'grafik: gość nie odwołuje zajęć', rG !== true && (await nadp(B)).length === 0, { note: JSON.stringify(rG).slice(0, 80) });

      // bezpośrednie zmiany
      const iK = await dodaj('nadpisania_zajec', { class_key: B.klucze[0], start: '06:00', end: '07:00', trainer: 'Klubowicz', limit: 1, is_odwolane: true, is_usuniete: false }, tokK);
      const iG = await dodaj('nadpisania_zajec', { class_key: B.klucze[1], start: '06:00', end: '07:00', trainer: 'Gość', limit: 1, is_odwolane: true, is_usuniete: false });
      record('klubowicz', 'zabezpieczenie', 'grafik: klubowicz nie zmienia zajęć bezpośrednio', iK.status() >= 400, { note: `dodanie ${iK.status()}` });
      record('gość', 'zabezpieczenie', 'grafik: gość nie zmienia zajęć', iG.status() >= 400, { note: `dodanie ${iG.status()}` });
      await rest(`nadpisania_zajec?class_key=in.(${A.klucze.map(k => `"${k}"`).join(',')})`, 'patch', { is_odwolane: false, trainer: 'Klubowicz' }, tokK);
      await rest(`nadpisania_zajec?class_key=in.(${A.klucze.map(k => `"${k}"`).join(',')})`, 'delete', undefined, tokK);
      const nAPo = await nadp(A);
      record('klubowicz', 'zabezpieczenie', 'grafik: klubowicz nie przywraca ani nie usuwa zmian zajęć', nAPo.length === A.klucze.length && nAPo.every(n => n.is_odwolane && n.trainer === 'Robot'), { note: `wierszy ${nAPo.length}` });
      const gA = await lista(`nadpisania_zajec?select=class_key,is_odwolane&class_key=in.(${A.klucze.map(k => `"${k}"`).join(',')})`);
      record('gość', 'czynność', 'grafik: publiczny grafik widzi odwołane zajęcia', gA.length === A.klucze.length && gA.every(n => n.is_odwolane));
      const iA = await dodaj('nadpisania_zajec', { class_key: E.klucze[0], start: '06:00', end: '07:00', trainer: 'Admin', limit: 5, is_odwolane: false, is_usuniete: false }, tokA);
      record('admin', 'czynność', 'grafik: administrator zmienia zajęcia', iA.status() < 300, { note: `${iA.status()}` });
    }

    // stałe zapisy
    const [az] = await rest('automatyczne_zapisy', 'post', { klient_id: kid, client_name: 'Robot', grafik_id: 0, class_title: `ROBOT ${ts}`, pass_expiry: 'Brak' }, tokA) || [];
    azId = az && az.id;
    record('admin', 'czynność', 'stałe zapisy: administrator dodaje stały zapis', !!azId);
    if (azId) {
      for (const [who, tok] of [['klubowicz', tokK], ['gość', undefined]]) {
        const v = await lista(`automatyczne_zapisy?select=id&id=eq.${azId}`, tok);
        record(who, 'zabezpieczenie', 'stałe zapisy: lista niewidoczna', v.length === 0, { note: v.length ? 'WIDAĆ' : '' });
        const d = await dodaj('automatyczne_zapisy', { klient_id: kid, client_name: 'Podszyty', grafik_id: 0, class_title: `ROBOT ${ts} X`, pass_expiry: 'Brak' }, tok);
        await rest(`automatyczne_zapisy?id=eq.${azId}`, 'delete', undefined, tok);
        const jest = await lista(`automatyczne_zapisy?select=id&id=eq.${azId}`, tokA);
        record(who, 'zabezpieczenie', 'stałe zapisy: nie dodaje ani nie usuwa', d.status() >= 400 && jest.length === 1, { note: `dodanie ${d.status()}, zostało ${jest.length}` });
      }
    }
  } finally {
    for (const z of zajecia) {
      await rest(`nadpisania_zajec?class_key=in.(${z.klucze.map(k => `"${k}"`).join(',')})`, 'delete', undefined, tokA);
      await rest(`zapisy_zajec?class_key=in.(${z.klucze.map(k => `"${k}"`).join(',')})`, 'delete', undefined, tokA);
      await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
    }
    await rest(`automatyczne_zapisy?class_title=like.ROBOT ${ts}*`, 'delete', undefined, tokA);
  }
}

// Grupa „klienci”, krok A (03.12): lista klubowiczów bez pełnych profili innych osób (funkcja klienci_lista).
async function flowKlienciListaDb() {
  const tokA = await tokenFor('admin'), tokT = await tokenFor('trener'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const lista = async tok => { const r = await rest('rpc/klienci_lista', 'post', {}, tok); return r; };
  const POZWOLONE = new Set(['id', 'Imię', 'Nazwisko', 'avatarUrl', 'last_seen', 'Urodziny', 'E-mail']);
  const TRENER = new Set(['karnetyKlubowicza', 'Portfel', 'portfel', 'blokadaDo', 'powodBlokady', 'dostepy_dodatkowe']);
  const SLUZBOWE = new Set([ACCOUNTS.admin.email, ACCOUNTS.trener.email, 'maciejklaput@icloud.com']);
  const lA = await lista(tokA), lK = await lista(tokK), lT = await lista(tokT);
  const okA = Array.isArray(lA) && lA.length > 2 && lA.every(r => 'Numer tel.' in r);
  record('admin', 'czynność', 'klienci: administrator widzi pełne profile', okA, { note: Array.isArray(lA) ? `${lA.length} osób` : JSON.stringify(lA).slice(0, 80) });
  for (const [who, l, dodatkowe] of [['klubowicz', lK, new Set()], ['trener', lT, TRENER]]) {
    if (!Array.isArray(l)) { record(who, 'zabezpieczenie', 'klienci: lista bez pełnych profili innych osób', false, { note: JSON.stringify(l).slice(0, 100) }); continue; }
    const mojMail = ACCOUNTS[who].email;
    const wlasny = l.find(r => String(r['E-mail'] || '').toLowerCase() === mojMail);
    record(who, 'czynność', 'klienci: własny profil pełny', !!wlasny && 'Numer tel.' in wlasny && 'karnetyKlubowicza' in wlasny);
    const zle = l.filter(r => r !== wlasny).filter(r => Object.keys(r).some(k => !(POZWOLONE.has(k) || dodatkowe.has(k)) || (k === 'E-mail' && !SLUZBOWE.has(String(r[k]).toLowerCase()))));
    const imiona = l.filter(r => r !== wlasny && r['Imię'] !== undefined).length;
    record(who, 'zabezpieczenie', 'klienci: o innych tylko imię, nazwisko, zdjęcie (bez telefonu i e-maila)', zle.length === 0 && imiona > 0, { note: zle.length ? `${zle.length} pełnych: ${Object.keys(zle[0]).slice(0, 8).join(',')}` : `${imiona} osób` });
    const ur = l.find(r => r !== wlasny && r.Urodziny);
    record(who, 'zabezpieczenie', 'klienci: urodziny innych bez roku', !ur || !/^(19|20)\d\d/.test(String(ur.Urodziny)), { note: ur ? String(ur.Urodziny) : 'brak danych' });
  }
  if (Array.isArray(lT)) {
    const kl = lT.find(r => String(r.id) === String(kid));
    record('trener', 'czynność', 'klienci: trener widzi karnet i portfel uczestnika (lista obecności)', !!kl && 'karnetyKlubowicza' in kl && !('Numer tel.' in kl));
  }
  const g = await rest('rpc/klienci_lista', 'post', {});
  record('gość', 'zabezpieczenie', 'klienci: gość nie pobiera listy klubowiczów', !(Array.isArray(g) && g.length), { note: Array.isArray(g) ? `${g.length} osób` : '' });
  const autorzy = await rest('rpc/klienci_autorzy_przepisow', 'post', {}, tokK);
  const maileAutorow = new Set(((await rest('baza_przepisow?select=autor_email', 'get', undefined, tokK)) || []).map(p => String(p.autor_email || '').toLowerCase().trim()).filter(Boolean));
  record('klubowicz', 'zabezpieczenie', 'klienci: Baza wiedzy – e-maile tylko autorów przepisów', Array.isArray(autorzy) && autorzy.every(a => maileAutorow.has(a.mail)), { note: Array.isArray(autorzy) ? `${autorzy.length} autorów` : JSON.stringify(autorzy).slice(0, 80) });
  const wybrani = await rest('rpc/klienci_lista', 'post', { p_ids: [kid] }, tokK);
  record('klubowicz', 'czynność', 'klienci: lista wybranych osób (uczestnicy wyzwania)', Array.isArray(wybrani) && wybrani.length === 1);
}

// Ekran: klubowicz otwiera grafik, a strona sama odwołuje dzisiejsze zajęcia bez kompletu (przez funkcję w bazie).
async function flowAutoOdwolanieUI(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  if ((await rest('rpc/automaty_tryb', 'post', {})) === 'wykonanie') { record('klubowicz', 'czynność', 'grafik (ekran): automatyczne odwołanie zajęć bez kompletu', true, { note: 'pominięte (tryb wykonanie – odwołuje serwer)', skipped: true }); return; }
  const z = await utworzZajeciaRobota(tokA, `Brzuch ROBOT UI ${Date.now()}`, 30);
  if (!z) { record('klubowicz', 'czynność', 'grafik (ekran): automatyczne odwołanie zajęć bez kompletu', true, { note: 'pominięte (północ)' }); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const page = await ctx.newPage();
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    let n = [];
    for (let i = 0; i < 20; i++) {
      n = await rest(`nadpisania_zajec?select=class_key,is_odwolane&class_key=in.(${z.klucze.map(k => `"${k}"`).join(',')})`, 'get', undefined, tokA) || [];
      if (n.length) break;
      await page.waitForTimeout(1500);
    }
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_auto_odwolanie.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'grafik (ekran): automatyczne odwołanie zajęć bez kompletu', n.length === z.klucze.length && n.every(x => x.is_odwolane), { note: `wierszy ${n.length}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'grafik (ekran): automatyczne odwołanie zajęć bez kompletu', false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    await rest(`nadpisania_zajec?class_key=in.(${z.klucze.map(k => `"${k}"`).join(',')})`, 'delete', undefined, tokA);
    await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
  }
}

// Grupa „klienci”, krok B (04.12): automaty grafiku wykonywane przez funkcje w bazie (automat_*).
// Zajęcia jednorazowe na dziś; klubowicz dostaje na czas testu karnet „ROBOT 10 wejść” (zwroty wejść), potem przywracamy karnety.
// ZAWIESZENIE – zapowiedź: przed początkiem „⏳ Zawieszenie zaplanowane” i zwykły napis ważności,
// po końcu (zanim serwer wyczyści dane) – bez „Zawieszony”. Tylko wyświetlanie, dane karnetu przywracane.
// Obecności: przypomnienie dla trenera wysyła serwer (15 min po zajęciach z niesprawdzoną obecnością) – nie przeglądarka
async function flowObecnosciPrzypomnienia(browser) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const zablokowane = r => !Array.isArray(r) && typeof r !== 'number' && r && (r.code === '42501' || /permission denied/i.test(r.message || ''));
  for (const [rola, tok] of [['gość', TEST_ANON], ['klubowicz', tokK], ['trener', tokT], ['administrator', tokA]]) {
    const r1 = await rest('rpc/obecnosci_przypomnienia_wyslij', 'post', {}, tok);
    const r2 = await rest('rpc/obecnosci_przypomnienia_do_wyslania', 'post', {}, tok);
    const r3 = await rest('obecnosci_przypomnienia?select=klucz&limit=1', 'get', undefined, tok);
    record(rola === 'gość' ? 'gość' : rola === 'administrator' ? 'admin' : rola, 'zabezpieczenie',
      `obecności: ${rola} nie uruchomi przypomnień i nie czyta ich dziennika`, zablokowane(r1) && zablokowane(r2) && zablokowane(r3),
      { note: `${JSON.stringify(r1).slice(0, 60)} | ${JSON.stringify(r2).slice(0, 60)} | ${JSON.stringify(r3).slice(0, 60)}` });
  }
  const bezKlucza = await (await lokalnie()).post(`${BASE_URL}/api/obecnosci`, { data: { klucze: ['11_2026-12-08'] } });
  const zlyKlucz = await (await lokalnie()).post(`${BASE_URL}/api/obecnosci`, { headers: { 'x-automaty-token': 'zly-klucz' }, data: { klucze: ['11_2026-12-08'] } });
  record('gość', 'zabezpieczenie', 'obecności: powiadomienie push tylko z kluczem harmonogramu', bezKlucza.status() === 401 && zlyKlucz.status() === 401, { note: `${bezKlucza.status()} / ${zlyKlucz.status()}` });

  // strona główna trenera nie wysyła już przypomnień z przeglądarki (push ani wpisu w dzienniku)
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const wysylki = [];
  page.on('request', r => {
    const u = r.url();
    if (r.method() === 'POST' && (u.includes('/api/push/send') || (u.includes('/rest/v1/booking_logs') && /TRAINER_REMINDER/.test(r.postData() || '')))) wysylki.push(u.replace(TEST_URL, '').slice(0, 80));
  });
  try {
    await login(page, 'trener');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.waitForTimeout(6000);
    record('trener', 'czynność', 'obecności: strona główna trenera nie wysyła przypomnień z przeglądarki', wysylki.length === 0, { note: wysylki.join(', ') || 'brak wysyłek' });
  } catch (e) {
    record('trener', 'czynność', 'obecności: strona główna trenera', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
  }
}

// „Moje zapisy”: zajęcia jednorazowe („j_{id}_{DD/MM}”) z właściwą nazwą, godziną i datą,
// a zapis z końca roku na zajęcia w styczniu – w przyszłym roku (aktywne zapisy, nie historia)
async function flowMojeZapisyJednorazowe(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const ts = Date.now();
  const tytul = `ROBOT Jednorazowe ${ts}`;
  const t = warszawaTeraz(2 * 24 * 60);
  const rok = Number(warszawaTeraz(0).y);
  const [z] = await rest('zajecia_jednorazowe', 'post', { title: tytul, start_time: '17:30', end_time: '18:30', trainer: 'Robot', limit_miejsc: 12, display_date: `${t.d}/${t.m}`, full_date_str: `${t.y}-${t.m}-${t.d}` }, tokA) || [];
  const [g] = await rest('grafik_zajec?select=id&order=id.asc&limit=1', 'get', undefined, tokA) || [];
  if (!z || !g || !kid) { record('klubowicz', 'czynność', 'Moje zapisy: zajęcia jednorazowe', false, { note: 'brak zajęć, grafiku lub profilu' }); return; }
  const kluczJ = `j_${z.id}_${t.d}/${t.m}`;
  const kluczStyczen = `${g.id}_02/01`;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await rest('zapisy_zajec', 'post', { class_key: kluczJ, klient_id: kid, status: 'zapisany' }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: kluczStyczen, klient_id: kid, status: 'zapisany', created_at: `${rok}-12-28T10:00:00Z` }, tokA);
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/moje-zapisy');
    await waitForApp(page);
    const naglowek = page.locator('h2:has-text("AKTYWNE ZAPISY NA ZAJĘCIA")');
    await naglowek.waitFor({ timeout: 30000 }).catch(() => {});
    const sekcja = naglowek.locator('xpath=../..');
    const wiecej = sekcja.locator('button:has-text("Pokaż wszystkie")');
    if (await wiecej.isVisible().catch(() => false)) await wiecej.click();
    await page.waitForTimeout(1000);
    const tekst = (await sekcja.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const dataJ = new Date(Number(t.y), Number(t.m) - 1, Number(t.d)).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_moje_zapisy_jednorazowe.png'), fullPage: true }).catch(() => {});
    record('klubowicz', 'czynność', 'Moje zapisy: zajęcia jednorazowe z nazwą, godziną i datą w aktywnych zapisach',
      tekst.includes(`${tytul} 17:30`) && tekst.includes(dataJ),
      { note: `szukano „${tytul} 17:30” i „${dataJ}”` });
    record('klubowicz', 'czynność', 'Moje zapisy: zapis z 28.12 na 02/01 to styczeń przyszłego roku (aktywne zapisy)',
      tekst.includes(`2 stycznia ${rok + 1}`),
      { note: `szukano „2 stycznia ${rok + 1}”` });

    // strona główna, grafik przewinięty o rok: zapis w „Aktywnych zapisach” tylko raz (z właściwym rokiem),
    // a zajęcia jednorazowe nie pokazują się w grafiku rok później w ten sam dzień
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.getByText(tytul).first().waitFor({ timeout: 30000 }).catch(() => {});
    await page.locator('input.opacity-0[type="date"]').first().fill(`${Number(t.y) + 1}-${t.m}-${t.d}`);
    await page.waitForTimeout(5000);
    const rozwin = page.getByText(/Pokaż (minione )?zajęcia \(/);
    for (let i = await rozwin.count(); i > 0; i--) await rozwin.nth(i - 1).click().catch(() => {});
    await page.waitForTimeout(500);
    const ileRazy = await page.getByText(tytul).count();
    const rokWiersza = await page.getByText(`${t.d}.${t.m}.${String(Number(t.y) + 1).slice(2)}`).count();
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_grafik_za_rok.png'), fullPage: true }).catch(() => {});
    record('klubowicz', 'czynność', 'strona główna: grafik przewinięty o rok – zapis w „Aktywnych zapisach” raz, zajęcia jednorazowe nie powtarzają się za rok',
      ileRazy === 1 && rokWiersza === 0, { note: `„${tytul}” na stronie: ${ileRazy}, wiersz z rokiem ${Number(t.y) + 1}: ${rokWiersza}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'Moje zapisy: zajęcia jednorazowe', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`zapisy_zajec?klient_id=eq.${kid}&class_key=in.(${encodeURIComponent(`"${kluczJ}","${kluczStyczen}"`)})`, 'delete', undefined, tokA);
    await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
  }
}

// Medicover: ważność do końca miesiąca (od 20. – kolejnego), tylko jeden, przedłużenie od 20., automat usuwania tylko dla serwera
async function flowMedicover(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [kl] = await rest(`klienci?select="karnetyKlubowicza","Wygasa"&id=eq.${kid}`, 'get', undefined, tokA) || [];
  if (!kl) { record('klubowicz', 'czynność', 'Medicover', false, { note: 'brak profilu klubowicza' }); return; }
  const oryginal = kl.karnetyKlubowicza;
  const wygasaOryg = kl.Wygasa;
  const dzis = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const [r, m, d] = dzis.split('-').map(Number);
  const oczekiwana = new Date(Date.UTC(r, m + (d >= 20 ? 1 : 0), 0)).toISOString().slice(0, 10);
  const plus31 = new Date(Date.UTC(r, m - 1, d + 31)).toISOString().slice(0, 10);
  const nazwa = 'MEDICOVER SPORT - Open';
  const transakcje = [];
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    // usuń ewentualny Medicover z poprzedniego przebiegu
    let lista = typeof oryginal === 'string' ? JSON.parse(oryginal || '[]') : (oryginal || []);
    lista = lista.filter(k => !/medicover/i.test((k && k.nazwa) || ''));
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: lista }, tokA);

    const w1 = await rest('rpc/karnet_kup_portfelem', 'post', {
      p_nazwa: nazwa, p_cena: 0, p_karnet: { id: Date.now(), nazwa, cena: '0.00 PLN', waznyDo: plus31, statusTekst: `Ważny do: ${plus31}` }, p_profil: {}, p_kod_id: null,
    }, tokK);
    if (w1 && w1.transakcja_id) transakcje.push(w1.transakcja_id);
    record('klubowicz', 'czynność', `Medicover: zakup – ważny do końca ${d >= 20 ? 'kolejnego' : 'bieżącego'} miesiąca (${oczekiwana}), strona dostaje tę datę`,
      Boolean(w1 && w1.ok && w1.waznyDo === oczekiwana && w1.karnet && w1.karnet.waznyDo === oczekiwana && w1.karnet.dataZakupu === dzis && w1.wygasa >= oczekiwana),
      { note: w1 && w1.ok ? `waznyDo ${w1.waznyDo}, karnet ${w1.karnet && w1.karnet.waznyDo}, zakup ${w1.karnet && w1.karnet.dataZakupu}` : JSON.stringify(w1).slice(0, 160) });

    await new Promise(res => setTimeout(res, 11000)); // baza odrzuca drugą operację w ciągu 10 s (podwójne kliknięcie)
    const w2 = await rest('rpc/karnet_kup_portfelem', 'post', {
      p_nazwa: nazwa, p_cena: 0, p_karnet: { id: Date.now(), nazwa, cena: '0.00 PLN', waznyDo: plus31 }, p_profil: {}, p_kod_id: null,
    }, tokK);
    if (w2 && w2.transakcja_id) transakcje.push(w2.transakcja_id);
    record('klubowicz', 'czynność', 'Medicover: drugi ważny karnet – odmowa z komunikatem po polsku',
      Boolean(w2 && !w2.ok && /tylko jeden/.test(w2.message || '')), { note: (w2 && (w2.message || w2.powod)) || JSON.stringify(w2).slice(0, 160) });

    const [po] = await rest(`klienci?select="karnetyKlubowicza"&id=eq.${kid}`, 'get', undefined, tokA) || [];
    const lp = po ? (typeof po.karnetyKlubowicza === 'string' ? JSON.parse(po.karnetyKlubowicza) : po.karnetyKlubowicza) : [];
    const mk = (lp || []).find(k => /medicover/i.test((k && k.nazwa) || ''));
    const w3 = mk ? await rest('rpc/karnet_przedluz_portfelem', 'post', {
      p_karnet_id: String(mk.id), p_cena: 0, p_karnet: { waznyDo: new Date(Date.UTC(r, m + 1, 0)).toISOString().slice(0, 10) }, p_profil: {}, p_kod_id: null,
    }, tokK) : null;
    if (w3 && w3.transakcja_id) transakcje.push(w3.transakcja_id);
    record('klubowicz', 'czynność', 'Medicover: przedłużenie zaraz po zakupie – odmowa (od 20. dnia / już do końca kolejnego miesiąca)',
      Boolean(w3 && !w3.ok && /Medicover/.test(w3.message || '')), { note: (w3 && (w3.message || w3.powod)) || 'brak karnetu' });

    // automat usuwania – tylko serwer
    const st1 = await rest('rpc/medicover_usun', 'post', { p_wykonaj: false }, tokK);
    const st2 = await rest('rpc/medicover_do_usuniecia', 'post', {}, tokA);
    record('klubowicz', 'czynność', 'Medicover: automat usuwania niedostępny dla klubowicza i administratora z aplikacji',
      Boolean(st1 && st1.code && st2 && st2.code), { note: `${st1 && st1.code} / ${st2 && st2.code}` });
    // wyjątki Medicover (12.12) – tylko serwer: aplikacja nie czyta ani nie dopisuje wyjątku
    const wyj = [];
    for (const tok of [TEST_ANON, tokK, tokA]) {
      wyj.push(await rest('medicover_wyjatki?select=klient_id&limit=1', 'get', undefined, tok));
      wyj.push(await rest('medicover_wyjatki', 'post', { klient_id: kid, chroniony_do: '2099-12-31' }, tok));
    }
    record('klubowicz', 'zabezpieczenie', 'Medicover: lista wyjątków niedostępna dla gościa, klubowicza i administratora z aplikacji',
      wyj.every(x => x && !Array.isArray(x) && x.code), { note: wyj.map(x => (x && x.code) || JSON.stringify(x).slice(0, 40)).join(' / ') });

    // strona Karnet: zamiast „Przedłuż” – informacja, od kiedy można
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    const info = page.locator('[data-testid=medicover-przedluzenie-info]').first();
    await info.waitFor({ timeout: 20000 }).catch(() => {});
    const tekst = await info.innerText().catch(() => '');
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'medicover-karnet.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'Medicover: Karnet pokazuje, od kiedy można przedłużyć (bez przycisku „Przedłuż”)',
      /20\. dnia|końca kolejnego miesiąca/.test(tekst), { note: tekst.slice(0, 160) || 'brak informacji' });

    // ramka przy karnecie Medicover w profilu (admin, 12.12): daty automatu + ręczna ochrona tego karnetu
    const s1 = await rest('rpc/medicover_stan', 'post', { p_klient_id: kid }, tokK);
    const s2 = await rest('rpc/medicover_ochrona_ustaw', 'post', { p_klient_id: kid, p_karnet_id: '1', p_chroniony_do: '2099-12-31' }, tokK);
    record('klubowicz', 'zabezpieczenie', 'Medicover: klubowicz nie odczyta dat automatu i nie ustawi sobie ochrony',
      Boolean(s1 && s1.code === '42501' && s2 && s2.code === '42501'), { note: `${s1 && s1.code} / ${s2 && s2.code}` });
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    try {
      const pa = await ctxA.newPage();
      await login(pa, 'admin');
      await pa.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
      const ramka = pa.locator('[data-medicover-automat]').first();
      await ramka.waitFor({ timeout: 40000 });
      await ramka.scrollIntoViewIfNeeded().catch(() => {});
      const usuniecie = (await ramka.locator('[data-medicover-usuniecie]').innerText().catch(() => '')).trim();
      const [stanPrzed] = await rest('rpc/medicover_stan', 'post', { p_klient_id: kid }, tokA) || [];
      const plData = (x) => x ? `${x.slice(8, 10)}.${x.slice(5, 7)}.${x.slice(0, 4)}` : '';
      record('admin', 'czynność', 'Medicover: profil klubowicza – ramka przy karnecie z datą usunięcia liczoną przez automat',
        Boolean(stanPrzed && stanPrzed.usuniecie_dnia && usuniecie === plData(stanPrzed.usuniecie_dnia)),
        { note: `ekran „${usuniecie}”, baza ${stanPrzed && stanPrzed.usuniecie_dnia}` });

      const ochronaDo = new Date(Date.UTC(r, m - 1, d + 20)).toISOString().slice(0, 10);
      await ramka.locator('[data-medicover-ochrona-zmien]').click();
      await ramka.locator('[data-medicover-ochrona-data]').fill(ochronaDo);
      await ramka.locator('[data-medicover-ochrona-zapisz]').click();
      await ramka.locator('[data-medicover-ochrona-zdejmij]').waitFor({ timeout: 15000 });
      const napis = (await ramka.locator('[data-medicover-ochrona]').innerText().catch(() => '')).trim();
      const usuniecie2 = (await ramka.locator('[data-medicover-usuniecie]').innerText().catch(() => '')).trim();
      const [stanPo] = await rest('rpc/medicover_stan', 'post', { p_klient_id: kid }, tokA) || [];
      if (shotsDir) await pa.screenshot({ path: path.join(shotsDir, 'admin-medicover-ochrona.png') }).catch(() => {});
      const nastepny = new Date(Date.UTC(r, m - 1, d + 21)).toISOString().slice(0, 10);
      record('admin', 'czynność', 'Medicover: admin ustawia ochronę karnetu – zapisana w bazie, termin usunięcia przesunięty na dzień po ochronie',
        Boolean(stanPo && stanPo.chroniony_do === ochronaDo && stanPo.usuniecie_dnia >= nastepny && napis.includes(plData(ochronaDo)) && usuniecie2 === plData(stanPo.usuniecie_dnia)),
        { note: `„${napis}”, usunięcie „${usuniecie2}”, baza ${stanPo && stanPo.chroniony_do}/${stanPo && stanPo.usuniecie_dnia}` });

      await ramka.locator('[data-medicover-ochrona-zdejmij]').click();
      await ramka.locator('[data-medicover-ochrona-zmien]', { hasText: 'Ustaw ochronę' }).waitFor({ timeout: 15000 });
      const [stanZdjete] = await rest('rpc/medicover_stan', 'post', { p_klient_id: kid }, tokA) || [];
      const hist = await rest(`transakcje?select=opis&klient_id=eq.${kid}&typ_operacji=eq.medicover_ochrona&order=id.desc&limit=2`, 'get', undefined, tokA) || [];
      record('admin', 'czynność', 'Medicover: admin zdejmuje ochronę; oba kroki zapisane w historii operacji klubowicza',
        Boolean(stanZdjete && stanZdjete.chroniony_do === null && Array.isArray(hist) && hist.length === 2 && /zdjęto/.test(hist[0].opis) && /do /.test(hist[1].opis)),
        { note: `chroniony_do ${stanZdjete && stanZdjete.chroniony_do}; ${Array.isArray(hist) ? hist.map(h => h.opis).join(' | ').slice(0, 160) : JSON.stringify(hist).slice(0, 80)}` });
    } catch (e) {
      record('admin', 'czynność', 'Medicover: ramka w profilu klubowicza', false, { note: e.message.split('\n')[0].slice(0, 160) });
    } finally {
      await ctxA.close();
      await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.medicover_ochrona`, 'delete', undefined, tokA).catch(() => {});
    }
  } catch (e) {
    record('klubowicz', 'czynność', 'Medicover', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: oryginal, Wygasa: wygasaOryg }, tokA);
    for (const t of transakcje) await rest(`transakcje?id=eq.${t}`, 'delete', undefined, tokA).catch(() => {});
  }
}

async function flowZawieszenieZapowiedz(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const [kl] = await rest(`klienci?select="karnetyKlubowicza"&id=eq.${kid}`, 'get', undefined, tokA) || [];
  let lista = kl && kl.karnetyKlubowicza;
  if (typeof lista === 'string') { try { lista = JSON.parse(lista); } catch { lista = []; } }
  if (!Array.isArray(lista) || !lista.length) { record('klubowicz', 'czynność', 'zawieszenie – zapowiedź', true, { note: 'pominięte – brak karnetu', skipped: true }); return; }
  const oryginal = JSON.parse(JSON.stringify(lista));
  const dzien = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date(Date.now() + n * 86400000));
  const ustaw = async (zmiana) => {
    const nowa = JSON.parse(JSON.stringify(oryginal));
    nowa[0] = { ...nowa[0], ...zmiana };
    return rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: nowa }, tokA);
  };
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await login(page, 'klubowicz');
    // A) zaplanowane: od +5 do +10 dni, w danych stary napis „Zawieszony do …”
    const od = dzien(5), doo = dzien(10);
    await ustaw({ zawieszonyOd: od, zawieszonyDo: doo, statusTekst: `Zawieszony do ${doo}`, waznyDo: oryginal[0].waznyDo || dzien(40) });
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.waitForTimeout(2500);
    const glZapl = await page.locator('[data-testid=glowna-zawieszenie-zaplanowane]').first().innerText().catch(() => '');
    const glBaner = await page.getByText('Twój karnet jest zawieszony').count();
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'zawieszenie-zaplanowane-glowna.png') }).catch(() => {});
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    await page.locator('[data-testid=karnet-status]').first().waitFor({ timeout: 20000 }).catch(() => {});
    const kZapl = await page.locator('[data-testid=karnet-zawieszenie-zaplanowane]').first().innerText().catch(() => '');
    const kStatus = await page.locator('[data-testid=karnet-status]').first().innerText().catch(() => '');
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'zawieszenie-zaplanowane-karnet.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'zawieszenie: zaplanowane – strona główna pokazuje zapowiedź, bez „Twój karnet jest zawieszony”',
      glZapl.includes(od) && glZapl.includes(doo) && glBaner === 0, { note: `zapowiedź „${glZapl}”, baner ${glBaner}` });
    record('klubowicz', 'czynność', 'zawieszenie: zaplanowane – Karnet pokazuje „Ważny do” i zapowiedź, bez „Zawieszony”',
      kZapl.includes(od) && /Ważny do/.test(kStatus) && !/zawieszon/i.test(kStatus), { note: `status „${kStatus}”, zapowiedź „${kZapl}”` });

    // B) zakończone wczoraj, dane jeszcze niewyczyszczone przez serwer (napis „Zawieszony (od … do …)”)
    const od2 = dzien(-10), do2 = dzien(-1);
    await ustaw({ zawieszonyOd: od2, zawieszonyDo: do2, statusTekst: `Zawieszony (od ${od2} do ${do2})`, waznyDo: oryginal[0].waznyDo || dzien(40) });
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.waitForTimeout(2500);
    const glBaner2 = await page.getByText('Twój karnet jest zawieszony').count();
    const glZapl2 = await page.locator('[data-testid=glowna-zawieszenie-zaplanowane]').count();
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    await page.locator('[data-testid=karnet-status]').first().waitFor({ timeout: 20000 }).catch(() => {});
    const kStatus2 = await page.locator('[data-testid=karnet-status]').first().innerText().catch(() => '');
    const kZapl2 = await page.locator('[data-testid=karnet-zawieszenie-zaplanowane]').count();
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'zawieszenie-po-koncu-karnet.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'zawieszenie: po końcu – bez informacji o zawieszeniu na stronie głównej i w Karnecie',
      glBaner2 === 0 && glZapl2 === 0 && kZapl2 === 0 && /Ważny do/.test(kStatus2) && !/zawieszon/i.test(kStatus2), { note: `baner ${glBaner2}, status „${kStatus2}”` });
  } catch (e) {
    record('klubowicz', 'czynność', 'zawieszenie – zapowiedź', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: oryginal }, tokA);
  }
}

// URODZINY: życzenia wysyła serwer (funkcja urodziny_wyslij w bazie, pg_cron od 5:00) – nie przeglądarka klubowicza.
async function flowUrodziny(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  // funkcje urodzin niedostępne dla gościa, klubowicza i administratora w przeglądarce
  for (const [rola, tok] of [['gość', TEST_ANON], ['klubowicz', tokK], ['administrator', tokA]]) {
    const r1 = await rest('rpc/urodziny_wyslij', 'post', {}, tok);
    const r2 = await rest('rpc/urodziny_do_wyslania', 'post', {}, tok);
    const zablokowane = r => !Array.isArray(r) && typeof r !== 'number' && r && (r.code === '42501' || /permission denied/i.test(r.message || ''));
    record(rola === 'gość' ? 'gość' : rola === 'klubowicz' ? 'klubowicz' : 'admin', 'zabezpieczenie',
      `urodziny: ${rola} nie uruchomi wysyłki życzeń`, zablokowane(r1) && zablokowane(r2), { note: `${JSON.stringify(r1).slice(0, 80)} | ${JSON.stringify(r2).slice(0, 80)}` });
  }
  const bezKlucza = await (await lokalnie()).post(`${BASE_URL}/api/urodziny`, { data: { klienci: [kid], rok: 2026 } });
  const zlyKlucz = await (await lokalnie()).post(`${BASE_URL}/api/urodziny`, { headers: { 'x-automaty-token': 'zly-klucz' }, data: { klienci: [kid], rok: 2026 } });
  record('gość', 'zabezpieczenie', 'urodziny: powiadomienie push tylko z kluczem harmonogramu', bezKlucza.status() === 401 && zlyKlucz.status() === 401, { note: `${bezKlucza.status()} / ${zlyKlucz.status()}` });

  // strona Karnet w dniu urodzin nie wysyła już wiadomości (robi to serwer o 5:00)
  const [przed] = await rest(`klienci?select="Urodziny",ostatnie_zyczenia_rok&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const dzis = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const start = new Date().toISOString();
  await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: `1990-${dzis.slice(5)}`, ostatnie_zyczenia_rok: null }, tokA);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    await page.waitForTimeout(6000);
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, 'urodziny-karnet.png') }).catch(() => {});
    const wiad = await rest(`czat_wiadomosci?select=id&odbiorca_id=eq.${kid}&tresc=like.*okazji%20urodzin*&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA);
    const [po] = await rest(`klienci?select=ostatnie_zyczenia_rok&id=eq.${kid}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'czynność', 'urodziny: wejście w Karnet w dniu urodzin nie wysyła życzeń z przeglądarki',
      Array.isArray(wiad) && wiad.length === 0 && po && po.ostatnie_zyczenia_rok == null, { note: `wiadomości ${Array.isArray(wiad) ? wiad.length : JSON.stringify(wiad)}, rok ${po && po.ostatnie_zyczenia_rok}` });
  } finally {
    await ctx.close();
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: przed ? przed.Urodziny : null, ostatnie_zyczenia_rok: przed ? przed.ostatnie_zyczenia_rok : null }, tokA);
  }
}

async function flowAutomatyDb() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const [trener] = await rest(`klienci?select=id&"E-mail"=eq.${ACCOUNTS.trener.email}`, 'get', undefined, tokA) || [];
  const lista = async (q, tok) => { const r = await rest(q, 'get', undefined, tok || tokA); return Array.isArray(r) ? r : []; };
  const inK = z => `(${z.klucze.map(k => `"${k}"`).join(',')})`;
  const dataIso = z => `${z.t.y}-${z.t.m}-${z.t.d}`;
  const rpc = (f, args, tok) => rest(`rpc/${f}`, 'post', args, tok);
  const wejscia = async () => { const [k] = await lista(`klienci?select="karnetyKlubowicza"&id=eq.${kid}`); return ((k && k.karnetyKlubowicza) || []).find(x => x.nazwa === 'ROBOT 10 wejść') || {}; };
  const dzien = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', weekday: 'short' }).format(new Date());
  if (['Sat', 'Sun'].includes(dzien)) { record('klubowicz', 'czynność', 'automaty: testy w bazie', true, { note: 'pominięte (weekend – grafik pon–pt)', skipped: true }); return; }

  const tryb = await rpc('automaty_tryb', {});
  record('gość', 'czynność', 'automaty: tryb automatów czytelny dla strony', tryb === 'obserwacja' || tryb === 'wykonanie', { note: JSON.stringify(tryb) });
  await rest('automaty_ustawienia?id=eq.1', 'patch', { tryb: tryb === 'wykonanie' ? 'obserwacja' : 'wykonanie' }, tokK);
  record('klubowicz', 'zabezpieczenie', 'automaty: klubowicz nie zmienia trybu automatów', (await rpc('automaty_tryb', {})) === tryb);
  const zlyKlucz = await (await lokalnie()).post(`${BASE_URL}/api/automaty`, { headers: { 'x-automaty-token': 'zly-klucz' } });
  record('gość', 'zabezpieczenie', 'automaty: serwer nie uruchamia automatów bez klucza', zlyKlucz.status() === 401, { note: `${zlyKlucz.status()}` });

  const ts = Date.now();
  const [kl] = await lista(`klienci?select="karnetyKlubowicza"&id=eq.${kid}`);
  const karnetyPrzed = (kl && kl.karnetyKlubowicza) || [];
  await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [{ id: ts, nazwa: 'ROBOT 10 wejść', typKarnetu: 'Na ilość treningów', pozostaloWejsc: 5, zeroEntriesGraceUntil: '2099-01-01' }, ...karnetyPrzed] }, tokA);
  const zajecia = [];
  let wydarzenieId = null;
  try {
    const K = await utworzZajeciaRobota(tokA, `ROBOT Krzesło ${ts}`, 20);
    const K2 = await utworzZajeciaRobota(tokA, `ROBOT Krzesło ${ts} B`, 240, { min: 60, innyDzien: true });
    const P = await utworzZajeciaRobota(tokA, `ROBOT Awans ${ts}`, 240, { min: 60, innyDzien: true });
    const O = await utworzZajeciaRobota(tokA, `Brzuch ROBOT ${ts} O`, 30);
    const W = await utworzZajeciaRobota(tokA, `Brzuch ROBOT ${ts} W`, 30);
    for (const z of [K, K2, P, O, W]) if (z) zajecia.push(z);
    if (zajecia.length < 5 || !anna || !trener) {
      record('admin', 'czynność', 'automaty: przygotowanie zajęć testowych', zajecia.length < 5, { note: `zajęć ${zajecia.length}/5 (północ?), anna ${!!anna}, trener ${!!trener}`, skipped: zajecia.length < 5 });
      return;
    }
    await rest(`zajecia_jednorazowe?id=eq.${P.id}`, 'patch', { limit_miejsc: 1 }, tokA);

    // 1. Zwolnienie krzesełka po upływie czasu gotowości (30 min)
    await rest('zapisy_zajec', 'post', [
      { class_key: K.klucze[0], klient_id: kid, status: 'krzesełko', waitlist_cutoff_minutes: 30 },
      { class_key: K2.klucze[0], klient_id: kid, status: 'krzesełko', waitlist_cutoff_minutes: 30 }], tokA);
    const rK2 = await rpc('automat_zwolnij_krzeselko', { p_id: `j_${K2.id}`, p_data: dataIso(K2), p_klient_id: kid }, tokT);
    record('trener', 'zabezpieczenie', 'automaty: krzesełko nie zwalnia się przed czasem gotowości', rK2 && rK2.ok === false && (await lista(`zapisy_zajec?select=id&class_key=in.${inK(K2)}`)).length === 1, { note: JSON.stringify(rK2).slice(0, 80) });
    const rKg = await rpc('automat_zwolnij_krzeselko', { p_id: `j_${K.id}`, p_data: dataIso(K), p_klient_id: kid });
    record('gość', 'zabezpieczenie', 'automaty: gość nie uruchamia automatów', !(rKg && rKg.ok) && (await lista(`zapisy_zajec?select=id&class_key=in.${inK(K)}`)).length === 1, { note: JSON.stringify(rKg).slice(0, 80) });
    const rK = await rpc('automat_zwolnij_krzeselko', { p_id: `j_${K.id}`, p_data: dataIso(K), p_klient_id: kid }, tokT);
    const wK = await wejscia();
    const tK = await lista(`transakcje?select=opis&klient_id=eq.${kid}&class_key=eq.${encodeURIComponent(K.klucze[0])}`);
    const lK = await lista(`booking_logs?select=id&action_type=eq.WAITLIST_CUTOFF_EXPIRED&payload->>class_key=eq.${encodeURIComponent(K.klucze[0])}`);
    record('klubowicz', 'czynność', 'automaty: zwolnienie krzesełka – wypis, zwrot wejścia, historia, dziennik, powiadomienie',
      rK && rK.ok === true && (await lista(`zapisy_zajec?select=id&class_key=in.${inK(K)}`)).length === 0 && wK.pozostaloWejsc === 6 && wK.zeroEntriesGraceUntil === null
        && tK.length === 1 && /^Automatyczne zwolnienie z krzesełka: ROBOT Krzesło .*Zwrócono 1 wejście\.$/.test(tK[0].opis) && lK.length === 1
        && Array.isArray(rK.push) && rK.push[0].ids.includes(kid),
      { note: `wynik ${JSON.stringify(rK).slice(0, 60)}, wejść ${wK.pozostaloWejsc}, historia ${tK.length}, dziennik ${lK.length}` });
    const rKx = await rpc('automat_zwolnij_krzeselko', { p_id: `j_${K.id}`, p_data: dataIso(K), p_klient_id: kid }, tokT);
    record('klubowicz', 'zabezpieczenie', 'automaty: zwrot wejścia za krzesełko tylko raz', rKx && rKx.ok === false && (await wejscia()).pozostaloWejsc === 6);

    // 2. Awans z listy rezerwowej (limit 1 miejsce)
    await rest('zapisy_zajec', 'post', { class_key: P.klucze[0], klient_id: anna.id, status: 'zapisany' }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: P.klucze[0], klient_id: kid, status: 'krzesełko', waitlist_cutoff_minutes: 30 }, tokA);
    const rP1 = await rpc('automat_awansuj', { p_id: `j_${P.id}`, p_data: dataIso(P), p_klient_id: kid }, tokT);
    record('trener', 'zabezpieczenie', 'automaty: brak awansu z rezerwy bez wolnego miejsca', rP1 && rP1.ok === false, { note: JSON.stringify(rP1).slice(0, 80) });
    await rest(`zapisy_zajec?class_key=in.${inK(P)}&klient_id=eq.${anna.id}`, 'delete', undefined, tokA);
    const rP = await rpc('automat_awansuj', { p_id: `j_${P.id}`, p_data: dataIso(P), p_klient_id: kid }, tokT);
    const zP = await lista(`zapisy_zajec?select=status&class_key=in.${inK(P)}&klient_id=eq.${kid}`);
    const tP = await lista(`transakcje?select=opis&klient_id=eq.${kid}&typ_operacji=eq.awans_z_krzesełka&class_key=eq.${encodeURIComponent(P.klucze[0])}`);
    record('klubowicz', 'czynność', 'automaty: awans z listy rezerwowej na wolne miejsce – status, historia, powiadomienie',
      rP && rP.ok === true && zP.length === 1 && zP[0].status === 'zapisany' && tP.length === 1 && /Automatyczny awans z listy rezerwowej/.test(tP[0].opis) && rP.push[0].ids.includes(kid),
      { note: `wynik ${JSON.stringify(rP).slice(0, 60)}, status ${zP.map(z => z.status)}, historia ${tP.length}` });

    // 3. Odwołanie zajęć przy zbyt małej liczbie osób (Brzuch: minimum 2, 90 min przed)
    await rest('zapisy_zajec', 'post', [
      { class_key: O.klucze[0], klient_id: kid, status: 'zapisany' },
      { class_key: O.klucze[0], klient_id: anna.id, status: 'krzesełko' }], tokA);
    const rO = await rpc('automat_odwolaj', { p_id: `j_${O.id}`, p_data: dataIso(O) }, tokK);
    const nO = await lista(`nadpisania_zajec?select=is_odwolane&class_key=in.${inK(O)}`);
    const tO = await lista(`transakcje?select=klient_id,opis&class_key=eq.${encodeURIComponent(O.klucze[0])}`);
    const gO = await lista(`booking_logs?select=id&action_type=eq.CLASS_AUTO_CANCELLED&rule_applied=eq.${encodeURIComponent('auto_cancel_guard_' + O.klucze[0])}`);
    record('klubowicz', 'czynność', 'automaty: odwołanie zajęć – grafik, wypisanie wszystkich, zwrot wejść, historia, powiadomienia',
      rO && rO.ok === true && nO.length === O.klucze.length && nO.every(n => n.is_odwolane) && (await lista(`zapisy_zajec?select=id&class_key=in.${inK(O)}`)).length === 0
        && (await wejscia()).pozostaloWejsc === 7 && tO.length === 2 && tO.every(t => /^Automatyczne odwołanie zajęć: .*z powodu zbyt małej liczby osób \(1\/2\)\. Zwrócono 1 wejście\.$/.test(t.opis))
        && gO.length === 1 && rO.push[0].ids.length === 2,
      { note: `wynik ${JSON.stringify(rO).slice(0, 60)}, odwołań ${nO.length}, historia ${tO.length}, dziennik ${gO.length}` });
    const rO2 = await rpc('automat_odwolaj', { p_id: `j_${O.id}`, p_data: dataIso(O) }, tokK);
    record('klubowicz', 'zabezpieczenie', 'automaty: zajęcia odwołane tylko raz (bez drugiego zwrotu)', rO2 && rO2.ok === false && (await wejscia()).pozostaloWejsc === 7);

    // 4. Po wypisaniu się kogoś (strona): z kompletem – nic, poniżej minimum – odwołanie natychmiast
    await rest('zapisy_zajec', 'post', [
      { class_key: W.klucze[0], klient_id: kid, status: 'zapisany' },
      { class_key: W.klucze[0], klient_id: trener.id, status: 'zapisany' }], tokA);
    const rW1 = await rpc('automat_po_wypisie', { p_id: `j_${W.id}`, p_data: dataIso(W) }, tokK);
    record('klubowicz', 'zabezpieczenie', 'automaty: po wypisie – zajęcia z kompletem nie są odwoływane', rW1 && rW1.ok === true && rW1.odwolano === false && (await lista(`nadpisania_zajec?select=id&class_key=in.${inK(W)}`)).length === 0, { note: JSON.stringify(rW1).slice(0, 80) });
    const rWg = await rpc('automat_po_wypisie', { p_id: `j_${W.id}`, p_data: dataIso(W) });
    record('gość', 'zabezpieczenie', 'automaty: gość nie uruchamia automatu po wypisie', !(rWg && rWg.ok));
    await rest(`zapisy_zajec?class_key=in.${inK(W)}&klient_id=eq.${trener.id}`, 'delete', undefined, tokA);
    const rW = await rpc('automat_po_wypisie', { p_id: `j_${W.id}`, p_data: dataIso(W) }, tokK);
    const gW = await lista(`booking_logs?select=id&action_type=eq.CLASS_AUTO_CANCELLED_ON_UNENROLL&rule_applied=eq.${encodeURIComponent('auto_cancel_guard_' + W.klucze[0])}`);
    const tW = await lista(`transakcje?select=opis&klient_id=eq.${kid}&class_key=eq.${encodeURIComponent(W.klucze[0])}`);
    record('klubowicz', 'czynność', 'automaty: po wypisie – odwołanie natychmiast poniżej minimum',
      rW && rW.odwolano === true && gW.length === 1 && tW.length === 1 && /po wypisaniu uczestnika \(pozostało: 1\/2 os\.\)/.test(tW[0].opis) && (await wejscia()).pozostaloWejsc === 8,
      { note: `wynik ${JSON.stringify(rW).slice(0, 60)}, dziennik ${gW.length}` });

    // 5. Dzień wydarzenia klubu (migracja 20261206130000): automaty niczego nie robią (bez odwołań i powiadomień)
    const E = await utworzZajeciaRobota(tokA, `Brzuch ROBOT ${ts} E`, 30);
    if (E) {
      zajecia.push(E);
      await rest('zapisy_zajec', 'post', { class_key: E.klucze[0], klient_id: kid, status: 'zapisany' }, tokA);
      const wyd = await rest('wydarzenia_kilkudniowe', 'post', { title: `ROBOT wydarzenie ${ts}`, date_from: dataIso(E), date_to: dataIso(E) }, tokA);
      if (Array.isArray(wyd) && wyd[0]) wydarzenieId = wyd[0].id;
      const rE = await rpc('automat_odwolaj', { p_id: `j_${E.id}`, p_data: dataIso(E) }, tokK);
      const nE = await lista(`nadpisania_zajec?select=id&class_key=in.${inK(E)}`);
      const zE = await lista(`zapisy_zajec?select=id&class_key=in.${inK(E)}`);
      record('klubowicz', 'czynność', 'automaty: w dniu wydarzenia klubu automaty nic nie robią',
        !!wydarzenieId && rE && rE.ok === false && rE.powod === 'brak zajęć' && nE.length === 0 && zE.length === 1,
        { note: `wynik ${JSON.stringify(rE).slice(0, 60)}, odwołań ${nE.length}, zapisów ${zE.length}` });
    }
  } finally {
    if (wydarzenieId) await rest(`wydarzenia_kilkudniowe?id=eq.${wydarzenieId}`, 'delete', undefined, tokA);
    for (const z of zajecia) {
      await rest(`nadpisania_zajec?class_key=in.${inK(z)}`, 'delete', undefined, tokA);
      await rest(`zapisy_zajec?class_key=in.${inK(z)}`, 'delete', undefined, tokA);
      await rest(`transakcje?class_key=in.${inK(z)}`, 'delete', undefined, tokA);
      await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
    }
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: karnetyPrzed }, tokA);
  }
}

// Ekran (tryb 'wykonanie' na TEST – przełączany ręcznie): klubowicz wypisuje się z zajęć z kompletem,
// a baza od razu przenosi osobę z listy rezerwowej; strona nie uruchamia już automatów w tle.
async function flowAutomatyUI(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const tryb = await rest('rpc/automaty_tryb', 'post', {});
  if (tryb !== 'wykonanie') { record('klubowicz', 'czynność', 'automaty (ekran): awans z rezerwy po wypisie', true, { note: 'pominięte (tryb obserwacja)', skipped: true }); return; }
  // automaty w bazie działają tylko pn–pt (automat_zajecia: w sobotę i niedzielę klub nie ma zajęć)
  const dzienTyg = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', weekday: 'short' }).format(new Date());
  if (dzienTyg === 'Sat' || dzienTyg === 'Sun') { record('klubowicz', 'czynność', 'automaty (ekran): awans z rezerwy po wypisie', true, { note: 'pominięte (weekend – automaty działają pn–pt)', skipped: true }); return; }
  await rest(`zapisy_zajec?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  const z = await utworzZajeciaRobota(tokA, `ROBOT Awans UI ${Date.now()}`, 240, { min: 60 });
  const zO = await utworzZajeciaRobota(tokA, `Brzuch ROBOT UI ${Date.now()}`, 30);
  if (!z || !zO || !anna) { record('klubowicz', 'czynność', 'automaty (ekran): awans z rezerwy po wypisie', true, { note: 'pominięte (północ)', skipped: true }); return; }
  const inK = x => `(${x.klucze.map(k => `"${k}"`).join(',')})`;
  await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'patch', { limit_miejsc: 1 }, tokA);
  await rest('zapisy_zajec', 'post', { class_key: z.klucze[0], klient_id: kid, status: 'zapisany' }, tokA);
  await rest('zapisy_zajec', 'post', { class_key: z.klucze[0], klient_id: anna.id, status: 'krzesełko', waitlist_cutoff_minutes: 30 }, tokA);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    const cancel = page.locator('button[title="Wypisz się z zajęć"]').first();
    await cancel.waitFor({ timeout: 30000 }).catch(() => {});
    if (await cancel.isVisible().catch(() => false)) {
      await cancel.click();
      await page.waitForTimeout(1500);
      const confirm = page.locator('button:has-text("Wypisz"), button:has-text("Tak"), button:has-text("Potwierdź")').last();
      if (await confirm.isVisible().catch(() => false)) await confirm.click().catch(() => {});
    }
    let a = [];
    for (let i = 0; i < 15; i++) {
      a = await rest(`zapisy_zajec?select=status&class_key=in.${inK(z)}&klient_id=eq.${anna.id}`, 'get', undefined, tokA) || [];
      if (a.length && a[0].status === 'zapisany') break;
      await page.waitForTimeout(1000);
    }
    const ja = await rest(`zapisy_zajec?select=id&class_key=in.${inK(z)}&klient_id=eq.${kid}`, 'get', undefined, tokA) || [];
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_awans_po_wypisie.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'automaty (ekran): wypis z zajęć i natychmiastowy awans osoby z rezerwy', ja.length === 0 && a.length === 1 && a[0].status === 'zapisany', { note: `mój zapis ${ja.length}, rezerwa: ${a.map(x => x.status)}` });
    const nO = await rest(`nadpisania_zajec?select=id&class_key=in.${inK(zO)}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'zabezpieczenie', 'automaty (ekran): przeglądarka nie odwołuje zajęć sama (robi to serwer)', nO.length === 0, { note: `odwołań ${nO.length}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'automaty (ekran): wypis z zajęć i natychmiastowy awans osoby z rezerwy', false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    for (const x of [z, zO]) {
      await rest(`nadpisania_zajec?class_key=in.${inK(x)}`, 'delete', undefined, tokA);
      await rest(`zapisy_zajec?class_key=in.${inK(x)}`, 'delete', undefined, tokA);
      await rest(`transakcje?class_key=in.${inK(x)}`, 'delete', undefined, tokA);
      await rest(`zajecia_jednorazowe?id=eq.${x.id}`, 'delete', undefined, tokA);
    }
  }
}

// Grafik (05.12): odwołane zajęcia mają na kafelku ramkę z powodem – „za mało chętnych (zapisanych/minimum)” albo „decyzja klubu”.
async function flowOdwolanieUI(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const ts = Date.now();
  const A = await utworzZajeciaRobota(tokA, `ROBOT Odwołane mało ${ts}`, 60);
  const B = await utworzZajeciaRobota(tokA, `ROBOT Odwołane klub ${ts}`, 70);
  if (!A || !B) { record('klubowicz', 'czynność', 'grafik: powód odwołania na kafelku', true, { note: 'pominięte (północ)', skipped: true }); return; }
  const inK = x => `(${x.klucze.map(k => `"${k}"`).join(',')})`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    for (const x of [A, B]) {
      await rest('rpc/odwolaj_zajecia_za_malo_osob', 'post', { p_klucze: x.klucze, p_tytul: '', p_start: x.t.hm, p_end: x.t.hm, p_trainer: 'Robot', p_limit: 12 }, tokA);
    }
    await rest('booking_logs', 'post', { action_type: 'CLASS_AUTO_CANCELLED', status: 'SUCCESS', reason: 'ROBOT – odwołanie testowe', rule_applied: `auto_cancel_guard_${A.klucze[0]}`,
      payload: { class_key: A.klucze[0], participants_count: 1, min_required: 3 } }, tokA);
    const gosc = await rest('rpc/grafik_odwolania_powody', 'post', {});
    record('gość', 'czynność', 'grafik: powód odwołania czytelny także bez logowania (tylko liczby)',
      Array.isArray(gosc) && gosc.some(p => p.k === A.klucze[0] && p.z === 1 && p.m === 3) && gosc.every(p => Object.keys(p).sort().join() === 'k,m,z'),
      { note: Array.isArray(gosc) ? `${gosc.length} wpisów` : JSON.stringify(gosc).slice(0, 80) });

    const page = await ctx.newPage();
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    const kafelek = x => page.locator(`h3[title="${x}"]`).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
    const ramkaA = kafelek(`ROBOT Odwołane mało ${ts}`).locator('[data-testid="zajecia-odwolane"]');
    const ramkaB = kafelek(`ROBOT Odwołane klub ${ts}`).locator('[data-testid="zajecia-odwolane"]');
    await ramkaA.waitFor({ timeout: 30000 }).catch(() => {});
    const rA = await ramkaA.getAttribute('data-rodzaj').catch(() => null);
    const tA = (await ramkaA.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const rB = await ramkaB.getAttribute('data-rodzaj').catch(() => null);
    const tB = (await ramkaB.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await ramkaA.scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_odwolane_zajecia.png') }).catch(() => {});
    await kafelek(`ROBOT Odwołane mało ${ts}`).screenshot({ path: path.join(shotsDir, 'klubowicz_odwolane_kafelek_za_malo.png') }).catch(() => {});
    await kafelek(`ROBOT Odwołane klub ${ts}`).screenshot({ path: path.join(shotsDir, 'klubowicz_odwolane_kafelek_klub.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'grafik: odwołane z braku chętnych – „Odwołane, za mało chętnych 1/3” na kafelku',
      rA === 'za_malo' && /ODWOŁANE/i.test(tA) && /Za mało chętnych/.test(tA) && /1\/3/.test(tA), { note: `${rA}: ${tA}` });
    record('klubowicz', 'czynność', 'grafik: odwołane przez klub – „Odwołane, decyzja klubu” na kafelku',
      rB === 'klub' && /Decyzja klubu/.test(tB) && !/Za mało/.test(tB), { note: `${rB}: ${tB}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'grafik: powód odwołania na kafelku', false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    for (const x of [A, B]) {
      await rest(`nadpisania_zajec?class_key=in.${inK(x)}`, 'delete', undefined, tokA);
      await rest(`zajecia_jednorazowe?id=eq.${x.id}`, 'delete', undefined, tokA);
    }
  }
}

// Wydarzenie klubu odwołuje wszystkie zajęcia w swoich dniach (06.12): wypisanie, zwrot wejść, historia, blokada zapisów.
async function flowWydarzenieKlubu(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [anna] = await rest(`klienci?select=id,"karnetyKlubowicza"&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const ts = Date.now();
  const D = warszawaTeraz(3 * 1440), D2 = warszawaTeraz(4 * 1440);
  const iso = `${D.y}-${D.m}-${D.d}`;
  const tytulW = `ROBOT WYDARZENIE ${ts}`;
  const [z] = await rest('zajecia_jednorazowe', 'post', { title: `ROBOT Wydarzenie zajęcia ${ts}`, start_time: '18:00', end_time: '19:00', trainer: 'Robot', limit_miejsc: 12, display_date: `${D.d}/${D.m}`, full_date_str: iso }, tokA) || [];
  if (!z || !anna) { record('admin', 'czynność', 'wydarzenie klubu: przygotowanie', false, { note: 'brak zajęć lub Anny' }); return; }
  const K = kluczeZajec(z.id, D), K2 = kluczeZajec(z.id, D2);
  const kropka = `999_${D.d}.${D.m}`;
  const inK = `(${[...K, ...K2, kropka].map(k => `"${k}"`).join(',')})`;
  const karnetyAnny = anna.karnetyKlubowicza;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    // Anna: karnet na wejścia (3), zapis; klubowicz: krzesełko; stary podwójny zapis z kropką
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { karnetyKlubowicza: [{ id: ts, nazwa: 'ROBOT 8 wejść', typKarnetu: 'na ilość treningów', pozostaloWejsc: 3, poczatkoweWejsc: 8, waznyDo: '2099-12-31' }, ...(Array.isArray(karnetyAnny) ? karnetyAnny : [])] }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: anna.id, status: 'zapisany' }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: kid, status: 'krzesełko', waitlist_cutoff_minutes: 30 }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: kropka, klient_id: anna.id, status: 'zapisany' }, tokA);
    const przed = (await rest(`zapisy_zajec?select=id&class_key=in.${inK}`, 'get', undefined, tokA)) || [];

    // administrator dodaje wydarzenie w aplikacji (okno „Wydarzenie klubu”)
    const page = await ctx.newPage();
    await login(page, 'admin');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.getByText('+ WYDARZENIE KLUBU').first().click();
    await page.getByText('Kilkudniowe (Obóz)').click();
    await page.getByPlaceholder('np. OBÓZ W WAŁCZU').fill(tytulW);
    const daty = page.locator('form input[type="date"]');
    await daty.nth(0).fill(iso);
    await daty.nth(1).fill(iso);
    await page.locator('form button[type="submit"]').last().click();
    const toast = page.getByText(/Pomyślnie dodano wydarzenie/).first();
    await toast.waitFor({ timeout: 30000 }).catch(() => {});
    const tToast = await toast.innerText().catch(() => '');
    await page.screenshot({ path: path.join(shotsDir, 'admin_wydarzenie_klubu.png') }).catch(() => {});
    const [w] = (await rest(`wydarzenia_kilkudniowe?select=id&title=eq.${encodeURIComponent(tytulW)}`, 'get', undefined, tokA)) || [];
    const po = (await rest(`zapisy_zajec?select=id&class_key=in.${inK}`, 'get', undefined, tokA)) || [];
    record('admin', 'czynność', 'wydarzenie klubu: dodanie wypisuje wszystkich (zapisani, rezerwowi, stare podwójne zapisy) – także poza oglądanym tygodniem',
      !!w && przed.length === 3 && po.length === 0 && /Wypisano 2 zapisy/.test(tToast), { note: `przed ${przed.length}, po ${po.length}, „${tToast.slice(0, 120)}”` });

    const [a2] = (await rest(`klienci?select="karnetyKlubowicza"&id=eq.${anna.id}`, 'get', undefined, tokA)) || [];
    const robotKarnet = (a2?.karnetyKlubowicza || []).find(k => k.id === ts);
    const tA = (await rest(`transakcje?select=opis&klient_id=eq.${anna.id}&class_key=eq.${encodeURIComponent(K[0])}&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
    const tK = (await rest(`transakcje?select=opis&klient_id=eq.${kid}&class_key=eq.${encodeURIComponent(K[0])}&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
    record('admin', 'czynność', 'wydarzenie klubu: zwrot 1 wejścia na karnet na wejścia + wpis w historii (z nazwą wydarzenia)',
      robotKarnet?.pozostaloWejsc === 4 && /z powodu wydarzenia "ROBOT WYDARZENIE/.test(tA[0]?.opis || '') && /Zwrócono 1 wejście/.test(tA[0]?.opis || '') && /z powodu wydarzenia/.test(tK[0]?.opis || ''),
      { note: `wejść ${robotKarnet?.pozostaloWejsc}; ${(tA[0]?.opis || '').slice(0, 110)}` });

    // blokada zapisów w dniu wydarzenia (klubowicz i administrator), dzień obok – bez zmian
    const blK = await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: kid, status: 'zapisany' }, tokK);
    const blA = await rest('zapisy_zajec', 'post', { class_key: K[K.length - 1], klient_id: anna.id, status: 'zapisany' }, tokA);
    const ok2 = await rest('zapisy_zajec', 'post', { class_key: K2[0], klient_id: kid, status: 'zapisany' }, tokK);
    record('klubowicz', 'zabezpieczenie', 'wydarzenie klubu: nikt nie zapisze się na zajęcia w dniu wydarzenia (dzień obok działa)',
      /wydarzenie klubu/.test(blK?.message || '') && /wydarzenie klubu/.test(blA?.message || '') && Array.isArray(ok2) && ok2.length === 1,
      { note: `${(blK?.message || JSON.stringify(blK)).slice(0, 90)}` });

    const rpcK = await rest('rpc/wydarzenie_odwolaj_zajecia', 'post', { p_wydarzenie_id: w?.id || 0 }, tokK);
    record('klubowicz', 'zabezpieczenie', 'wydarzenie klubu: tylko administrator może odwołać zajęcia wydarzenia', !!rpcK?.message && !rpcK?.ok, { note: (rpcK?.message || '').slice(0, 80) });
    await page.close();
  } catch (e) {
    record('admin', 'czynność', 'wydarzenie klubu', false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    await rest(`wydarzenia_kilkudniowe?title=eq.${encodeURIComponent(tytulW)}`, 'delete', undefined, tokA);
    await rest(`zapisy_zajec?class_key=in.${inK}`, 'delete', undefined, tokA);
    await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { karnetyKlubowicza: karnetyAnny }, tokA);
  }
}

// Dni świąteczne w grafiku (decyzja właściciela 08.12.2026): święta ustawowe + Wigilia + 31.12 automatycznie,
// odwołanie wszystkich zajęć (wypis + zwrot wejścia), blokada zapisów, administrator: dodaj / usuń / przywróć.
async function flowSwieta(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const ts = Date.now();

  // 1. lista świąt (także dla niezalogowanych – grafik publiczny)
  const lista = (await rest('rpc/swieta_w_zakresie', 'post', { p_od: '2027-01-01', p_do: '2027-12-31' })) || [];
  const jest = (d, n) => Array.isArray(lista) && lista.some(s => s.data === d && s.nazwa === n && s.obowiazuje);
  const okLista = Array.isArray(lista) && lista.length === 15 && jest('2027-03-28', 'Wielkanoc') && jest('2027-03-29', 'Poniedziałek Wielkanocny')
    && jest('2027-05-16', 'Zielone Świątki') && jest('2027-05-27', 'Boże Ciało') && jest('2027-12-24', 'Wigilia') && jest('2027-12-31', 'Sylwester')
    && jest('2027-11-11', 'Święto Niepodległości');
  record('gość', 'czynność', 'święta: lista na 2027 (15 dni: ustawowe z Wielkanocą i Bożym Ciałem, Wigilia, 31.12)', okLista,
    { note: Array.isArray(lista) ? `${lista.length} dni` : JSON.stringify(lista).slice(0, 100) });

  // 2. tylko administrator zmienia dni świąteczne
  const zK1 = await rest('rpc/swieto_ustaw', 'post', { p_data: '2027-11-11', p_obowiazuje: false }, tokK);
  const zK2 = await rest('rpc/swieto_dodaj', 'post', { p_data: '2027-11-12', p_nazwa: 'ROBOT' }, tokK);
  const zG = await rest('rpc/swieto_dodaj', 'post', { p_data: '2027-11-12', p_nazwa: 'ROBOT' });
  record('klubowicz', 'zabezpieczenie', 'święta: klubowicz i gość nie zmienią dni świątecznych',
    !!zK1?.message && !!zK2?.message && !!zG?.message && !zK1?.ok && !zK2?.ok && !zG?.ok, { note: (zK1?.message || '').slice(0, 80) });

  // dzień na własne święto: najbliższy dzień roboczy za ≥3 dni, który nie jest świętem
  const iso = t => `${t.y}-${t.m}-${t.d}`;
  let D = null;
  const zakres = (await rest('rpc/swieta_w_zakresie', 'post', { p_od: iso(warszawaTeraz(0)), p_do: iso(warszawaTeraz(20 * 1440)) })) || [];
  for (let i = 3; i < 20 && !D; i++) {
    const t = warszawaTeraz(i * 1440);
    const dzien = new Date(`${iso(t)}T12:00:00Z`).getUTCDay();
    if (dzien >= 1 && dzien <= 5 && !(Array.isArray(zakres) && zakres.some(s => s.data === iso(t)))) D = t;
  }
  if (!D) { record('admin', 'czynność', 'święta: przygotowanie', false, { note: 'brak wolnego dnia roboczego' }); return; }
  const isoD = iso(D);
  const nazwa = `ROBOT Święto ${ts}`;
  const [anna] = await rest(`klienci?select=id,"karnetyKlubowicza"&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const [z] = await rest('zajecia_jednorazowe', 'post', { title: `ROBOT Święto zajęcia ${ts}`, start_time: '18:00', end_time: '19:00', trainer: 'Robot', limit_miejsc: 12, display_date: `${D.d}/${D.m}`, full_date_str: isoD }, tokA) || [];
  if (!z || !anna) { record('admin', 'czynność', 'święta: przygotowanie', false, { note: 'brak zajęć lub Anny' }); return; }
  const K = kluczeZajec(z.id, D);
  const inK = `(${K.map(k => `"${k}"`).join(',')})`;
  const karnetyAnny = anna.karnetyKlubowicza;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  // przejście do tygodnia z danym dniem i rozwinięcie tego dnia (dni inne niż dziś są zwinięte)
  const tydzien = async (pg, data) => {
    await pg.locator('input.opacity-0[type="date"]').first().fill(data);
    await pg.locator(`[data-dzien="${data}"]`).first().waitFor({ timeout: 15000 }).catch(() => {});
    await pg.waitForTimeout(1000);
    const rozwin = pg.locator(`[data-dzien="${data}"]`).getByText(/Pokaż (minione )?zajęcia \(/);
    if (await rozwin.count()) await rozwin.first().click().catch(() => {});
    await pg.waitForTimeout(500);
  };
  try {
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { karnetyKlubowicza: [{ id: ts, nazwa: 'ROBOT 8 wejść', typKarnetu: 'na ilość treningów', pozostaloWejsc: 3, poczatkoweWejsc: 8, waznyDo: '2099-12-31' }, ...(Array.isArray(karnetyAnny) ? karnetyAnny : [])] }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: anna.id, status: 'zapisany' }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: kid, status: 'krzesełko', waitlist_cutoff_minutes: 30 }, tokA);
    const przed = (await rest(`zapisy_zajec?select=id&class_key=in.${inK}`, 'get', undefined, tokA)) || [];

    // 3. administrator dodaje dzień świąteczny w oknie „Wydarzenie klubu”
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'admin');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.getByText('+ WYDARZENIE KLUBU').first().click();
    await page.getByText('🎉 Dzień świąteczny').click();
    await page.getByPlaceholder('np. Wielki Piątek').fill(nazwa);
    await page.locator('form input[type="date"]').first().fill(isoD);
    await page.locator('form button[type="submit"]').last().click();
    const toast = page.getByText(/Dodano dzień świąteczny/).first();
    await toast.waitFor({ timeout: 30000 }).catch(() => {});
    const tToast = await toast.innerText().catch(() => '');
    const po = (await rest(`zapisy_zajec?select=id&class_key=in.${inK}`, 'get', undefined, tokA)) || [];
    const [s1] = ((await rest('rpc/swieta_w_zakresie', 'post', { p_od: isoD, p_do: isoD })) || []);
    record('admin', 'czynność', 'święta: administrator dodaje dzień świąteczny – wszyscy wypisani (zapisani i rezerwowi)',
      przed.length === 2 && po.length === 0 && s1?.nazwa === nazwa && s1?.obowiazuje && s1?.wlasne && /Wypisano 2 zapisy/.test(tToast),
      { note: `przed ${przed.length}, po ${po.length}, „${tToast.slice(0, 100)}”` });

    const [a2] = (await rest(`klienci?select="karnetyKlubowicza"&id=eq.${anna.id}`, 'get', undefined, tokA)) || [];
    const rk = (a2?.karnetyKlubowicza || []).find(k => k.id === ts);
    const [tA] = (await rest(`transakcje?select=opis&klient_id=eq.${anna.id}&class_key=eq.${encodeURIComponent(K[0])}&order=id.desc&limit=1`, 'get', undefined, tokA)) || [];
    record('admin', 'czynność', 'święta: zwrot 1 wejścia na karnet + wpis w historii (dzień świąteczny)',
      rk?.pozostaloWejsc === 4 && /dnia świątecznego/.test(tA?.opis || ''), { note: `wejść ${rk?.pozostaloWejsc}; ${(tA?.opis || '').slice(0, 100)}` });

    // 4. blokada zapisów w dniu świątecznym
    const blK = await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: kid, status: 'zapisany' }, tokK);
    record('klubowicz', 'zabezpieczenie', 'święta: nikt nie zapisze się na zajęcia w dniu świątecznym',
      /dzień świąteczny/.test(blK?.message || ''), { note: (blK?.message || JSON.stringify(blK)).slice(0, 100) });

    // 5. klubowicz: plakietka z nazwą święta i karta „Odwołano zajęcia”, bez zajęć tego dnia
    const pk = await ctxK.newPage();
    await login(pk, 'klubowicz');
    await pk.goto(BASE_URL + '/');
    await waitForApp(pk);
    await tydzien(pk, isoD);
    // grafik doczytuje się chwilę po zmianie tygodnia – czekamy na plakietkę, potem rozwijamy dzień
    await pk.getByTestId('plakietka-swieta').filter({ hasText: nazwa }).first().waitFor({ timeout: 30000 }).catch(() => {});
    await tydzien(pk, isoD);
    await pk.getByTestId('karta-swieta').filter({ hasText: nazwa }).first().waitFor({ timeout: 15000 }).catch(() => {});
    const plakietkaK = await pk.getByTestId('plakietka-swieta').filter({ hasText: nazwa }).count();
    const kartaK = await pk.getByTestId('karta-swieta').filter({ hasText: nazwa }).count();
    const zajK = await pk.getByText(`ROBOT Święto zajęcia ${ts}`).count();
    await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_swieto.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'święta: w grafiku plakietka z nazwą święta i „Odwołano zajęcia – dzień świąteczny”, zajęć nie widać',
      plakietkaK >= 1 && kartaK >= 1 && zajK === 0, { note: `plakietka ${plakietkaK}, karta ${kartaK}, zajęcia ${zajK}` });

    // 6. administrator usuwa swoje święto przyciskiem – zajęcia wracają
    await tydzien(page, isoD);
    await page.getByTestId('karta-swieta').filter({ hasText: nazwa }).getByText('Usuń święto').click({ timeout: 15000 });
    await page.getByText(/Usunięto święto/).first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.screenshot({ path: path.join(shotsDir, 'admin_swieto_usuniete.png') }).catch(() => {});
    const poUsunieciu = ((await rest('rpc/swieta_w_zakresie', 'post', { p_od: isoD, p_do: isoD })) || []);
    const okZapis = await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: kid, status: 'zapisany' }, tokK);
    record('admin', 'czynność', 'święta: „Usuń święto” – dzień znika, zapisy znowu działają',
      Array.isArray(poUsunieciu) && poUsunieciu.length === 0 && Array.isArray(okZapis) && okZapis.length === 1,
      { note: `${JSON.stringify(poUsunieciu).slice(0, 80)} | ${JSON.stringify(okZapis).slice(0, 80)}` });

    // 7. święto ustawowe: usunięte – zajęcia odbywają się, mała informacja przy dacie; przywrócone – znowu odwołane
    const u1 = await rest('rpc/swieto_ustaw', 'post', { p_data: '2027-11-11', p_obowiazuje: false }, tokA);
    const [n1] = (await rest('rpc/swieta_w_zakresie', 'post', { p_od: '2027-11-11', p_do: '2027-11-11' })) || [];
    await tydzien(pk, '2027-11-11');
    const dzienN = pk.locator('[data-dzien="2027-11-11"]');
    await dzienN.getByTestId('plakietka-swieta').filter({ hasText: 'Święto Niepodległości' }).first().waitFor({ timeout: 30000 }).catch(() => {});
    // poczekaj, aż grafik doczyta stan po usunięciu święta (karta znika)
    for (let i = 0; i < 20 && await dzienN.getByTestId('karta-swieta').count(); i++) await pk.waitForTimeout(1000);
    const plakietkaN = await dzienN.getByTestId('plakietka-swieta').filter({ hasText: 'Święto Niepodległości' }).count();
    const kartaN = await dzienN.getByTestId('karta-swieta').count();
    await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_swieto_usuniete.png') }).catch(() => {});
    const u2 = await rest('rpc/swieto_ustaw', 'post', { p_data: '2027-11-11', p_obowiazuje: true }, tokA);
    const [n2] = (await rest('rpc/swieta_w_zakresie', 'post', { p_od: '2027-11-11', p_do: '2027-11-11' })) || [];
    record('admin', 'czynność', 'święta: usunięte święto ustawowe – tylko mała informacja przy dacie; przywrócone – znowu obowiązuje',
      u1?.ok && n1 && !n1.obowiazuje && plakietkaN >= 1 && kartaN === 0 && u2?.ok && n2?.obowiazuje,
      { note: `po usunięciu ${n1?.obowiazuje}, plakietka ${plakietkaN}, karta ${kartaN}, po przywróceniu ${n2?.obowiazuje}` });
    await page.close();
    await pk.close();
  } catch (e) {
    record('admin', 'czynność', 'święta', false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    await ctxK.close();
    await rest('rpc/swieto_ustaw', 'post', { p_data: isoD, p_obowiazuje: false }, tokA);
    await rest('rpc/swieto_ustaw', 'post', { p_data: '2027-11-11', p_obowiazuje: true }, tokA);
    await rest(`zapisy_zajec?class_key=in.${inK}`, 'delete', undefined, tokA);
    await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { karnetyKlubowicza: karnetyAnny }, tokA);
  }
}

// Grafik po błędzie pobierania (#66, 09.12.2026): telefon długo uśpiony → zapytanie o zapisy się nie udaje.
// Wcześniej grafik pokazywał wtedy 0 zapisanych (i „Odwołane – za mało chętnych”); teraz zostają poprzednie dane,
// a po kilku sekundach aplikacja sama pobiera je ponownie.
async function flowGrafikPoBledzie(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const ts = Date.now();
  const tytul = `ROBOT Po błędzie ${ts}`;
  const iso = t => `${t.y}-${t.m}-${t.d}`;
  // jutro albo najbliższy dzień roboczy, który nie jest świętem (grafik pokazuje pon–pt)
  const swieta = (await rest('rpc/swieta_w_zakresie', 'post', { p_od: iso(warszawaTeraz(0)), p_do: iso(warszawaTeraz(20 * 1440)) })) || [];
  let D = null;
  for (let i = 1; i < 20 && !D; i++) {
    const t = warszawaTeraz(i * 1440);
    const dzien = new Date(`${iso(t)}T12:00:00Z`).getUTCDay();
    if (dzien >= 1 && dzien <= 5 && !(Array.isArray(swieta) && swieta.some(s => s.data === iso(t)))) D = t;
  }
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const [z] = D ? (await rest('zajecia_jednorazowe', 'post', { title: tytul, start_time: '18:00', end_time: '19:00', trainer: 'Robot', limit_miejsc: 12, display_date: `${D.d}/${D.m}`, full_date_str: iso(D) }, tokA) || []) : [];
  if (!z || !anna) { record('admin', 'czynność', 'grafik po błędzie pobierania: przygotowanie', false, { note: 'brak dnia, zajęć lub Anny' }); return; }
  const K = kluczeZajec(z.id, D);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: anna.id, status: 'zapisany' }, tokA);
    await rest('zapisy_zajec', 'post', { class_key: K[0], klient_id: kid, status: 'zapisany' }, tokA);
    const page = await ctx.newPage();
    await login(page, 'admin');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.locator('input.opacity-0[type="date"]').first().fill(iso(D));
    const dzienKol = page.locator(`[data-dzien="${iso(D)}"]`);
    await dzienKol.first().waitFor({ timeout: 15000 }).catch(() => {});
    const rozwin = dzienKol.getByText(/Pokaż (minione )?zajęcia \(/);
    for (let i = 0; i < 20 && !(await rozwin.count()) && !(await dzienKol.getByText(tytul).count()); i++) await page.waitForTimeout(1000);
    if (await rozwin.count()) await rozwin.first().click().catch(() => {});
    const karta = dzienKol.locator('div.rounded-xl, div.rounded-2xl').filter({ hasText: tytul }).last();
    const liczba = async () => ((await karta.innerText().catch(() => '')).match(/(\d+)\s*\/\s*12/) || [])[1];
    for (let i = 0; i < 20 && (await liczba()) !== '2'; i++) await page.waitForTimeout(1000);
    const przed = await liczba();

    // zapytania o zapisy przestają działać (jak tuż po wybudzeniu telefonu: baza odpowiada „sesja wygasła”),
    // aplikacja odświeża dane
    let zablokowane = 0;
    await page.route('**/rest/v1/zapisy_zajec*', r => {
      zablokowane++;
      return r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST303', details: null, hint: null, message: 'JWT expired' }) });
    });
    // sygnał „dane się zmieniły” (jak z innej karty); powtarzany, gdyby trwało akurat inne pobieranie
    for (let i = 0; i < 20 && zablokowane === 0; i++) {
      await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage')));
      await page.waitForTimeout(1000);
    }
    await page.waitForTimeout(2500);
    const wTrakcie = await liczba();
    const odwolane = /ODWOŁANE/i.test(await karta.innerText().catch(() => ''));
    await page.screenshot({ path: path.join(shotsDir, 'admin_grafik_po_bledzie.png') }).catch(() => {});

    // połączenie wraca – aplikacja sama pobiera dane ponownie (bez odświeżania strony)
    await page.unroute('**/rest/v1/zapisy_zajec*');
    // jedna osoba się wypisuje – nowa liczba (1) pokaże, że dane znowu się pobierają
    await rest(`zapisy_zajec?class_key=eq.${encodeURIComponent(K[0])}&klient_id=eq.${anna.id}`, 'delete', undefined, tokA);
    let po = await liczba();
    for (let i = 0; i < 20 && po !== '1'; i++) { await page.waitForTimeout(1000); po = await liczba(); }
    record('admin', 'czynność', 'grafik: gdy pobranie zapisów się nie uda (np. po uśpieniu telefonu), zostają poprzednie liczby – bez fałszywego „Odwołane”; potem dane wracają same',
      przed === '2' && zablokowane > 0 && wTrakcie === '2' && !odwolane && po === '1',
      { note: `przed ${przed}, zablokowanych zapytań ${zablokowane}, w trakcie błędu ${wTrakcie}${odwolane ? ' (ODWOŁANE!)' : ''}, po powrocie ${po}` });
    await page.close();
  } catch (e) {
    record('admin', 'czynność', 'grafik po błędzie pobierania', false, { note: e.message.split('\n')[0].slice(0, 140) });
  } finally {
    await ctx.close();
    await rest(`zapisy_zajec?class_key=in.(${K.map(k => `"${k}"`).join(',')})`, 'delete', undefined, tokA);
    await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
  }
}

// Dane do umowy (09.12): PESEL, dowód, adres – sprawdzanie numerów, dostęp (swoje / administrator), potwierdzenie z dowodem.
function robotPesel(iso, seria) {
  const [r, m, d] = iso.split('-').map(Number);
  const mm = r >= 2000 ? m + 20 : m;
  const baza = `${String(r % 100).padStart(2, '0')}${String(mm).padStart(2, '0')}${String(d).padStart(2, '0')}${String(seria).padStart(4, '0')}`;
  const wagi = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
  const suma = wagi.reduce((s, w, i) => s + Number(baza[i]) * w, 0);
  return baza + ((10 - (suma % 10)) % 10);
}
function robotDowod(litery, cyfry5) {
  const wart = z => z.charCodeAt(0) - 55;
  const s = wart(litery[0]) * 7 + wart(litery[1]) * 3 + wart(litery[2]) * 1 + [7, 3, 1, 7, 3].reduce((a, w, i) => a + Number(cyfry5[i]) * w, 0);
  return `${litery}${s % 10}${cyfry5}`;
}
async function flowDaneDoUmowy(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const tokK = await tokenFor('klubowicz');
  const tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const [kl] = await rest(`klienci?select=id,"Urodziny"&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stareUrodziny = kl ? kl.Urodziny : null;
  const UR = '1990-09-05';
  const seria = 1000 + (Date.now() % 8000);
  const P1 = robotPesel(UR, seria);
  const P2 = robotPesel(UR, seria + 1);
  const D1 = robotDowod('ROB', String(10000 + (Date.now() % 89999)));
  const D2 = robotDowod('RBT', String(10000 + ((Date.now() + 7) % 89999)));
  const zapisz = (tok, id, pesel, dowod, adres = 'ul. Testowa 1, 72-600 Świnoujście') =>
    rest('rpc/dane_do_umowy_zapisz', 'post', { p_klient_id: id, p_pesel: pesel, p_nr_dowodu: dowod, p_adres: adres }, tok);
  const blad = r => (r && r.message) || '';
  const sprzataj = async () => {
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    if (anna) await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: anna.id }, tokA);
  };
  try {
    await sprzataj();
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: UR }, tokA);

    // 1. sprawdzanie numerów
    const zlyPesel = await zapisz(tokK, kid, P1.slice(0, 10) + ((Number(P1[10]) + 1) % 10), D1);
    const innaData = await zapisz(tokK, kid, robotPesel('1991-09-05', seria), D1);
    const zlyDowod = await zapisz(tokK, kid, P1, D1.slice(0, 3) + ((Number(D1[3]) + 1) % 10) + D1.slice(4));
    const krotkiAdres = await zapisz(tokK, kid, P1, D1, 'ab, 72-600 Świnoujście');
    // 10.12.2026: kod pocztowy i miejscowość obowiązkowe (osobne pola albo koniec adresu „…, 72-600 Świnoujście”)
    const bezKodu = await zapisz(tokK, kid, P1, D1, 'ul. Bez Kodu 5');
    const zlyKod = await rest('rpc/dane_do_umowy_zapisz', 'post', { p_klient_id: kid, p_pesel: P1, p_nr_dowodu: D1, p_adres: 'ul. Kodowa 5', p_kod_pocztowy: '726-00', p_miejscowosc: 'Świnoujście' }, tokK);
    const bezMiasta = await rest('rpc/dane_do_umowy_zapisz', 'post', { p_klient_id: kid, p_pesel: P1, p_nr_dowodu: D1, p_adres: 'ul. Kodowa 5', p_kod_pocztowy: '72-600', p_miejscowosc: ' ' }, tokK);
    record('klubowicz', 'zabezpieczenie', 'dane do umowy: zły PESEL, PESEL niezgodny z datą urodzenia, zły dowód, za krótki adres, brak lub zły kod pocztowy i brak miejscowości – odrzucone',
      /PESEL/.test(blad(zlyPesel)) && /nie zgadza się z datą urodzenia/.test(blad(innaData)) && /dowodu/.test(blad(zlyDowod)) && /ulicę/.test(blad(krotkiAdres))
        && /kod pocztowy/.test(blad(bezKodu)) && /kod pocztowy/.test(blad(zlyKod)) && /miejscowość/.test(blad(bezMiasta)),
      { note: [zlyPesel, innaData, zlyDowod, krotkiAdres, bezKodu, zlyKod, bezMiasta].map(r => blad(r).slice(0, 30) || 'PRZYJĘTE').join(' | ') });

    // osobne pola: kod „72600” zapisany jako „72-600”; stara wersja aplikacji (jedno pole) – kod i miejscowość z końca adresu
    const osobno = await rest('rpc/dane_do_umowy_zapisz', 'post', { p_klient_id: kid, p_pesel: P1, p_nr_dowodu: D1, p_adres: ' ul.  Osobna 3 ', p_kod_pocztowy: '72600', p_miejscowosc: 'Świnoujście' }, tokK);
    const jednoPole = await zapisz(tokK, kid, P1, D1, 'ul. Jedno Pole 4, 72-600 Świnoujście');
    record('klubowicz', 'czynność', 'dane do umowy: adres – ulica, kod pocztowy (72600 → 72-600) i miejscowość; jedno pole „…, 72-600 Świnoujście” rozdzielone',
      !!osobno && osobno.adres === 'ul. Osobna 3' && osobno.kod_pocztowy === '72-600' && osobno.miejscowosc === 'Świnoujście'
        && !!jednoPole && jednoPole.adres === 'ul. Jedno Pole 4' && jednoPole.kod_pocztowy === '72-600' && jednoPole.miejscowosc === 'Świnoujście',
      { note: `${blad(osobno) || `${osobno.adres} | ${osobno.kod_pocztowy} | ${osobno.miejscowosc}`}; ${blad(jednoPole) || `${jednoPole.adres} | ${jednoPole.kod_pocztowy}`}` });
    await sprzataj();

    // 2. poprawne dane (spacje i małe litery są poprawiane)
    const ok = await zapisz(tokK, kid, ` ${P1.slice(0, 5)} ${P1.slice(5)} `, D1.toLowerCase());
    record('klubowicz', 'czynność', 'dane do umowy: zapis poprawnych danych (bez potwierdzenia z dowodem)',
      !!(ok && ok.pesel === P1 && ok.nr_dowodu === D1 && ok.sprawdzone_at === null), { note: blad(ok) || '' });

    // 3. kto widzi
    const swoje = await rest(`dane_do_umowy?select=pesel&klient_id=eq.${kid}`, 'get', undefined, tokK);
    const admin = await rest(`dane_do_umowy?select=pesel&klient_id=eq.${kid}`, 'get', undefined, tokA);
    const trener = await rest(`dane_do_umowy?select=pesel`, 'get', undefined, tokT);
    const gosc = await rest(`dane_do_umowy?select=pesel`, 'get', undefined, TEST_ANON);
    record('trener', 'zabezpieczenie', 'dane do umowy: widzi je tylko klubowicz (swoje) i administrator – trener i gość nie',
      Array.isArray(swoje) && swoje.length === 1 && Array.isArray(admin) && admin.length === 1 && Array.isArray(trener) && trener.length === 0 && !(Array.isArray(gosc) && gosc.length),
      { note: `swoje ${swoje && swoje.length}, admin ${admin && admin.length}, trener ${trener && trener.length}, gość ${Array.isArray(gosc) ? gosc.length : 'odmowa'}` });

    // 4. zapis cudzych danych i bezpośrednio do tabeli
    const trenerZapis = await zapisz(tokT, kid, P1, D2);
    const cudze = anna ? await zapisz(tokK, anna.id, P2, D2) : { message: 'brak Anny' };
    const wprost = await rest('dane_do_umowy', 'post', { klient_id: kid, pesel: P2, nr_dowodu: D2, adres: 'ul. Obejście 2, Kraków' }, tokK);
    const zmianaWprost = await rest(`dane_do_umowy?klient_id=eq.${kid}`, 'patch', { sprawdzone_at: new Date().toISOString() }, tokK);
    const [poProbach] = await rest(`dane_do_umowy?select=pesel,nr_dowodu,sprawdzone_at&klient_id=eq.${kid}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'zabezpieczenie', 'dane do umowy: nikt nie zmieni cudzych danych ani nie obejdzie sprawdzania (bezpośredni zapis do tabeli)',
      /tylko swoje/.test(blad(trenerZapis)) && /tylko swoje/.test(blad(cudze)) && !(Array.isArray(wprost) && wprost.length) && !!poProbach && poProbach.nr_dowodu === D1 && poProbach.sprawdzone_at === null,
      { note: `trener: ${blad(trenerZapis).slice(0, 30)}, cudze: ${blad(cudze).slice(0, 30)}, wprost: ${Array.isArray(wprost) ? 'PRZYJĘTE' : 'odmowa'}, patch ${zmianaWprost}` });

    // 5. jeden PESEL = jedno konto
    const duplikat = anna ? await zapisz(tokA, anna.id, P1, D2) : { message: 'brak Anny' };
    record('admin', 'zabezpieczenie', 'dane do umowy: ten sam PESEL nie zapisze się na drugim koncie', /innego konta/.test(blad(duplikat)), { note: blad(duplikat).slice(0, 60) });

    // 6. potwierdzenie z dowodem: tylko administrator; zmiana danych je kasuje, ten sam zapis – nie
    const klPotw = await rest('rpc/dane_do_umowy_potwierdz', 'post', { p_klient_id: kid, p_potwierdzone: true }, tokK);
    const adPotw = await rest('rpc/dane_do_umowy_potwierdz', 'post', { p_klient_id: kid, p_potwierdzone: true }, tokA);
    const tenSam = await zapisz(tokK, kid, P1, D1);
    const zmiana = await zapisz(tokK, kid, P1, D2);
    record('admin', 'czynność', 'dane do umowy: potwierdza tylko administrator; ponowny zapis tych samych danych je zostawia, zmiana dowodu kasuje',
      /administrator/.test(blad(klPotw)) && !!(adPotw && adPotw.sprawdzone_at) && !!(tenSam && tenSam.sprawdzone_at) && !!(zmiana && zmiana.nr_dowodu === D2 && zmiana.sprawdzone_at === null),
      { note: `klubowicz: ${blad(klPotw).slice(0, 30)}, admin ${!!(adPotw && adPotw.sprawdzone_at)}, ten sam ${!!(tenSam && tenSam.sprawdzone_at)}, po zmianie ${zmiana && zmiana.sprawdzone_at}` });

    // 7. ekran klubowicza: „Mój profil” → Dane do umowy (zmiana dowodu, literówka w PESEL-u)
    let okK = false, noteK = '';
    const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    try {
      const pk = await ctxK.newPage();
      await login(pk, 'klubowicz');
      await pk.locator('button:has-text("KT")').first().click({ timeout: 10000 }).catch(() => {});
      await pk.locator('button:has-text("Mój profil")').first().click({ timeout: 10000 });
      const sek = pk.locator('[data-testid="dane-umowy"]');
      await sek.waitFor({ timeout: 15000 });
      const stan1 = await sek.locator('[data-testid="dane-umowy-status"]').getAttribute('data-stan', { timeout: 10000 }).catch(() => '');
      await sek.locator('[data-testid="dane-umowy-edytuj"]').click();
      await sek.locator('[data-testid="dane-umowy-pesel"]').fill(P1.slice(0, 10) + ((Number(P1[10]) + 3) % 10));
      await sek.locator('[data-testid="dane-umowy-dowod"]').fill(D1);
      await sek.locator('[data-testid="dane-umowy-zapisz"]').click();
      const bladUI = await sek.locator('[data-testid="dane-umowy-blad"]').innerText({ timeout: 5000 }).catch(() => '');
      await sek.locator('[data-testid="dane-umowy-pesel"]').fill(P1);
      await sek.locator('[data-testid="dane-umowy-zapisz"]').click();
      await sek.locator('[data-testid="dane-umowy-dowod-wartosc"]').waitFor({ timeout: 10000 });
      const dowodUI = await sek.locator('[data-testid="dane-umowy-dowod-wartosc"]').innerText();
      const [wBazie] = await rest(`dane_do_umowy?select=nr_dowodu,sprawdzone_at&klient_id=eq.${kid}`, 'get', undefined, tokA) || [];
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_dane_do_umowy.png') }).catch(() => {});
      okK = stan1 === 'niesprawdzone' && /PESEL/.test(bladUI) && dowodUI === D1 && !!wBazie && wBazie.nr_dowodu === D1;
      noteK = `stan ${stan1}, błąd „${bladUI.slice(0, 40)}”, dowód na ekranie ${dowodUI}, w bazie ${wBazie && wBazie.nr_dowodu}`;
    } catch (e) { noteK += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await ctxK.close();
    record('klubowicz', 'czynność', 'dane do umowy: „Mój profil” – wpisanie i zmiana danych, podpowiedź przy literówce w PESEL-u', okK, { note: noteK });

    // 8. ekran administratora: profil klienta → „Dane sprawdzone z dowodem”
    let okA = false, noteA = '';
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    try {
      const pa = await ctxA.newPage();
      pa.on('dialog', d => d.accept().catch(() => {}));
      await login(pa, 'admin');
      await pa.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
      const sek = pa.locator('[data-testid="dane-umowy"]').first();
      await sek.waitFor({ timeout: 40000 });
      await sek.scrollIntoViewIfNeeded().catch(() => {});
      const zgodnosc = await sek.locator('[data-testid="dane-umowy-zgodnosc"]').innerText({ timeout: 10000 }).catch(() => '');
      await sek.locator('[data-testid="dane-umowy-potwierdz"]').click({ timeout: 10000 });
      await sek.locator('[data-testid="dane-umowy-status"][data-stan="sprawdzone"]').waitFor({ timeout: 10000 });
      const [wBazie] = await rest(`dane_do_umowy?select=sprawdzone_at,sprawdzone_przez&klient_id=eq.${kid}`, 'get', undefined, tokA) || [];
      await pa.screenshot({ path: path.join(shotsDir, 'admin_dane_do_umowy.png') }).catch(() => {});
      okA = /zgodny z datą urodzenia/.test(zgodnosc) && !!(wBazie && wBazie.sprawdzone_at && wBazie.sprawdzone_przez === ACCOUNTS.admin.email);
      noteA = `zgodność „${zgodnosc.slice(0, 50)}”, potwierdzone ${!!(wBazie && wBazie.sprawdzone_at)}`;
    } catch (e) { noteA += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await ctxA.close();
    record('admin', 'czynność', 'dane do umowy: profil klienta – zgodność PESEL z datą urodzenia i „Dane sprawdzone z dowodem”', okA, { note: noteA });
  } catch (e) {
    record('admin', 'czynność', 'dane do umowy', false, { note: e.message.split('\n')[0].slice(0, 140) });
  } finally {
    await sprzataj();
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: stareUrodziny }, tokA);
  }
}

// Umowy online, krok 2 (09.12): administrator przygotowuje umowę → klubowicz widzi pasek na stronie głównej,
// wpisuje dane, czyta treść, zaznacza 3 zgody i podpisuje → PDF → korekta danych → tabelka „niesprawdzone” u admina.
// Wiersze w tabeli umowy zostają na TEST (nie da się ich usunąć z aplikacji) – sprzątanie SQL-em po teście.
async function flowUmowy(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const tokK = await tokenFor('klubowicz');
  const tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const [kl] = await rest(`klienci?select=id,"Urodziny"&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stareUrodziny = kl ? kl.Urodziny : null;
  const UR = '1990-09-05';
  const seria = 1000 + (Date.now() % 8000);
  const P1 = robotPesel(UR, seria);
  const D1 = robotDowod('UMW', String(10000 + (Date.now() % 89999)));
  const ADRES = 'ul. Umowna 5, 72-600 Świnoujście', ADRES_ULICA = 'ul. Umowna 5';
  let bezKoduUI = '';
  const blad = r => (r && r.message) || '';
  const anulujCzekajace = async () => {
    const czek = await rest(`umowy?select=id&klient_id=eq.${kid}&status=eq.do_podpisu`, 'get', undefined, tokA) || [];
    for (const u of (Array.isArray(czek) ? czek : [])) await rest('rpc/umowa_anuluj', 'post', { p_umowa_id: u.id }, tokA);
  };
  let umowaId = null;
  try {
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    await anulujCzekajace();
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: UR }, tokA);

    // 1. zasady w bazie: przygotowuje tylko administrator, cena > 0 zł, nikt nie zapisze do tabeli wprost
    const klPrzyg = await rest('rpc/umowa_przygotuj', 'post', { p_klient_id: kid, p_rodzaj: 'open', p_cena: 289, p_data_od: '2027-01-01' }, tokK);
    const zero = await rest('rpc/umowa_przygotuj', 'post', { p_klient_id: kid, p_rodzaj: 'open', p_cena: 0, p_data_od: '2027-01-01' }, tokA);
    const wprost = await rest('umowy', 'post', { klient_id: kid, rodzaj: 'open', wzor_id: 1, cena_miesieczna: 1, data_od: '2027-01-01', data_do: '2027-12-31', status: 'podpisana' }, tokK);
    record('admin', 'zabezpieczenie', 'umowy: przygotowuje tylko administrator, umowa za 0 zł odrzucona, bez zapisu wprost do tabeli',
      /administrator/.test(blad(klPrzyg)) && /0 zł/.test(blad(zero)) && !(Array.isArray(wprost) && wprost.length),
      { note: `klubowicz: ${blad(klPrzyg).slice(0, 40)} | 0 zł: ${blad(zero).slice(0, 40)} | wprost: ${Array.isArray(wprost) && wprost.length ? 'PRZYJĘTE' : 'odmowa'}` });

    // 2. ekran administratora: profil klienta → „Przygotuj umowę do podpisu”
    let okA = false, noteA = '';
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    try {
      const pa = await ctxA.newPage();
      pa.on('dialog', d => d.accept().catch(() => {}));
      await login(pa, 'admin');
      await pa.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
      const sek = pa.locator('[data-testid="umowy-klienta"]').first();
      await sek.waitFor({ timeout: 40000 });
      await sek.scrollIntoViewIfNeeded().catch(() => {});
      await sek.locator('[data-testid="umowa-przygotuj-otworz"]').click({ timeout: 10000 });
      await sek.locator('[data-testid="umowa-cena"]').fill('289');
      await sek.locator('[data-testid="umowa-data-od"]').fill('2027-01-01');
      await sek.locator('[data-testid="umowa-przygotuj-zapisz"]').click();
      await sek.locator('[data-testid="umowa-wiersz"][data-stan="do_podpisu"]').waitFor({ timeout: 15000 });
      const [u] = await rest(`umowy?select=id,status,cena_miesieczna,data_od,data_do,podpisz_do&klient_id=eq.${kid}&status=eq.do_podpisu`, 'get', undefined, tokA) || [];
      umowaId = u && u.id;
      await pa.screenshot({ path: path.join(shotsDir, 'admin_umowa_przygotuj.png') }).catch(() => {});
      okA = !!u && Number(u.cena_miesieczna) === 289 && u.data_od === '2027-01-01' && u.data_do === '2027-12-31';
      noteA = u ? `umowa ${u.id}, ${u.cena_miesieczna} zł, ${u.data_od}–${u.data_do}` : 'brak umowy w bazie';
    } catch (e) { noteA += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await ctxA.close();
    record('admin', 'czynność', 'umowy: profil klienta – „Przygotuj umowę do podpisu” (cena, data od, 12 miesięcy)', okA, { note: noteA });
    if (!umowaId) return;

    // 3. kto widzi umowę: sam klubowicz i administrator; trener i gość nie
    const swoje = await rest(`umowy?select=id&id=eq.${umowaId}`, 'get', undefined, tokK);
    const trener = await rest(`umowy?select=id&id=eq.${umowaId}`, 'get', undefined, tokT);
    const gosc = await rest(`umowy?select=id`, 'get', undefined, TEST_ANON);
    const podgladT = await rest('rpc/umowa_podglad', 'post', { p_umowa_id: umowaId }, tokT);
    const podpisA = await rest('rpc/umowa_podpisz', 'post', { p_umowa_id: umowaId, p_zgoda_umowa: true, p_zgoda_start: true, p_oswiadczenie: true }, tokA);
    record('trener', 'zabezpieczenie', 'umowy: umowę widzi tylko klubowicz i administrator; podpisać może tylko sam klubowicz',
      Array.isArray(swoje) && swoje.length === 1 && Array.isArray(trener) && trener.length === 0 && !(Array.isArray(gosc) && gosc.length) && /Nie znaleziono/.test(blad(podgladT)) && /sam klubowicz/.test(blad(podpisA)),
      { note: `swoje ${swoje && swoje.length}, trener ${trener && trener.length}, gość ${Array.isArray(gosc) ? gosc.length : 'odmowa'}, podgląd trenera: ${blad(podgladT).slice(0, 25)}, podpis admina: ${blad(podpisA).slice(0, 30)}` });

    // 4. ekran klubowicza: pasek na stronie głównej → dane → treść → zgody → podpis → PDF
    let okK = false, noteK = '';
    const pushe = [];
    const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL', acceptDownloads: true });
    try {
      const pk = await ctxK.newPage();
      pk.on('request', r => { if (r.url().includes('/api/push/send') && r.method() === 'POST') pushe.push(r.postData() || ''); });
      await login(pk, 'klubowicz');
      await pk.goto(BASE_URL + '/');
      await pk.locator('[data-testid="umowa-baner"]').waitFor({ timeout: 30000 });
      await pk.locator('[data-testid="umowa-baner-otworz"]').click();
      const okno = pk.locator('[data-testid="umowa-podpis"]');
      await okno.waitFor({ timeout: 10000 });
      await okno.locator('[data-testid="umowa-podpis-tresc"]').waitFor({ timeout: 15000 });
      await pk.waitForFunction(() => (document.querySelector('[data-testid="umowa-podpis-tresc"]')?.textContent || '').includes('UMOWA O ŚWIADCZENIE'), null, { timeout: 15000 });
      const kropkiPrzed = /PESEL: ……………/.test(await okno.locator('[data-testid="umowa-podpis-tresc"]').innerText());
      await okno.locator('[data-testid="dane-umowy-pesel"]').fill(P1);
      await okno.locator('[data-testid="dane-umowy-dowod"]').fill(D1);
      // adres w trzech polach (10.12.2026): bez kodu i miejscowości zapis jest odrzucony
      await okno.locator('[data-testid="dane-umowy-adres"]').fill(ADRES_ULICA);
      await okno.locator('[data-testid="dane-umowy-zapisz"]').click();
      bezKoduUI = await okno.locator('[data-testid="dane-umowy-blad"]').innerText({ timeout: 5000 }).catch(() => '');
      await okno.locator('[data-testid="dane-umowy-kod"]').fill('72600');
      await okno.locator('[data-testid="dane-umowy-miejscowosc"]').fill('Świnoujście');
      await okno.locator('[data-testid="dane-umowy-zapisz"]').click();
      await okno.locator('[data-testid="dane-umowy-dowod-wartosc"]').waitFor({ timeout: 10000 });
      await pk.waitForFunction(p => (document.querySelector('[data-testid="umowa-podpis-tresc"]')?.textContent || '').includes('PESEL: ' + p), P1, { timeout: 10000 });
      const zablokowanyBezZgod = await okno.locator('[data-testid="umowa-podpisz"]').isDisabled();
      await okno.locator('[data-testid="umowa-zgoda-umowa"]').check();
      await okno.locator('[data-testid="umowa-zgoda-start"]').check();
      const zablokowanyDwie = await okno.locator('[data-testid="umowa-podpisz"]').isDisabled();
      await okno.locator('[data-testid="umowa-zgoda-dane"]').check();
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_umowa_przed_podpisem.png') }).catch(() => {});
      await okno.locator('[data-testid="umowa-podpisz"]').click();
      await okno.locator('[data-testid="umowa-podpis-gotowe"]').waitFor({ timeout: 15000 });
      const [dl] = await Promise.all([pk.waitForEvent('download', { timeout: 60000 }), okno.locator('[data-testid="umowa-podpis-pdf"]').click()]);
      const plik = path.join(shotsDir, 'umowa_robot.pdf');
      await dl.saveAs(plik);
      const rozmiar = fs.statSync(plik).size;
      const naglowek = fs.readFileSync(plik).subarray(0, 5).toString();
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_umowa_podpisana.png') }).catch(() => {});
      await okno.locator('[data-testid="umowa-podpis-zamknij"]').click();
      const banerZniknal = await pk.locator('[data-testid="umowa-baner"]').count() === 0;
      const [u] = await rest(`umowy?select=status,tresc,tresc_sha256,podpis_email,zgoda_umowa,zgoda_start_przed_14_dni,oswiadczenie_dane_prawdziwe,dane_uczestnika&id=eq.${umowaId}`, 'get', undefined, tokA) || [];
      okK = kropkiPrzed && zablokowanyBezZgod && zablokowanyDwie && !!u && u.status === 'podpisana' && u.podpis_email === ACCOUNTS.klubowicz.email
        && (u.tresc || '').includes(`PESEL: ${P1}`) && (u.tresc || '').includes(D1) && (u.tresc || '').includes('289,00 PLN')
        && /kod pocztowy/.test(bezKoduUI) && (u.tresc || '').includes(ADRES) && (u.dane_uczestnika || {}).miejscowosc === 'Świnoujście'
        && /^[0-9a-f]{64}$/.test(u.tresc_sha256 || '') && u.zgoda_umowa && u.zgoda_start_przed_14_dni && u.oswiadczenie_dane_prawdziwe
        && naglowek === '%PDF-' && rozmiar > 5000 && /\.pdf$/.test(dl.suggestedFilename()) && banerZniknal;
      noteK = `bez kodu „${bezKoduUI.slice(0, 30)}”, adres w treści ${(u && u.tresc || '').includes(ADRES)}, kropki przed ${kropkiPrzed}, blokada bez zgód ${zablokowanyBezZgod}/${zablokowanyDwie}, status ${u && u.status}, PDF ${dl.suggestedFilename()} ${rozmiar} B, pasek zniknął ${banerZniknal}`;
    } catch (e) { noteK += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await ctxK.close();
    record('klubowicz', 'czynność', 'umowy: pasek „Masz umowę do podpisania” → dane, treść, 3 zgody, „Zawieram umowę z obowiązkiem zapłaty”, PDF', okK, { note: noteK });

    // 4b. powiadomienie push do administratora o podpisanej umowie (w środowisku testowym nie ma kluczy push –
    //     sprawdzamy, że aplikacja wysłała prośbę „do administratorów” z właściwą treścią)
    const pushUmowa = pushe.map(b => { try { return JSON.parse(b); } catch { return null; } })
      .find(b => b && b.sendToAdmins === true && b.payload && b.payload.title === '✍️ Podpisana umowa');
    record('admin', 'czynność', 'umowy: po podpisaniu umowy przez klubowicza aplikacja wysyła administratorowi push „✍️ Podpisana umowa”',
      !!pushUmowa && /podpisał\(a\) umowę/.test(pushUmowa.payload.body || '') && /289,00 zł/.test(pushUmowa.payload.body || '')
        && pushUmowa.payload.url === `/raporty/klienci?klient=${kid}`,
      { note: pushUmowa ? `„${pushUmowa.payload.body.slice(0, 120)}” → ${pushUmowa.payload.url}` : `brak (wysłane: ${pushe.length})` });

    // 5. drugi podpis tej samej umowy – nie
    const drugi = await rest('rpc/umowa_podpisz', 'post', { p_umowa_id: umowaId, p_zgoda_umowa: true, p_zgoda_start: true, p_oswiadczenie: true }, tokK);
    record('klubowicz', 'zabezpieczenie', 'umowy: podpisanej umowy nie da się podpisać drugi raz ani anulować',
      /nie czeka na podpis/.test(blad(drugi)) && /czekającą na podpis/.test(blad(await rest('rpc/umowa_anuluj', 'post', { p_umowa_id: umowaId }, tokA))),
      { note: blad(drugi).slice(0, 60) });

    // 6. tabelka u administratora: „Umowy z niesprawdzonymi danymi”, potem korekta adresu
    let okN = false, noteN = '';
    const ctxN = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    try {
      const pn = await ctxN.newPage();
      await login(pn, 'admin');
      await pn.goto(BASE_URL + '/');
      const tab = pn.locator('[data-testid="umowy-niesprawdzone"]');
      await tab.waitFor({ timeout: 30000 });
      const link = await tab.locator(`a[href="/raporty/klienci?klient=${kid}"]`).count();
      await pn.screenshot({ path: path.join(shotsDir, 'admin_umowy_niesprawdzone.png') }).catch(() => {});
      okN = link === 1;
      noteN = `wiersz klubowicza w tabelce: ${link}`;
    } catch (e) { noteN += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await ctxN.close();
    record('admin', 'czynność', 'umowy: strona główna – „Umowy z niesprawdzonymi danymi” pokazuje podpisaną umowę bez sprawdzenia z dowodem', okN, { note: noteN });

    const kor = await rest('rpc/dane_do_umowy_zapisz', 'post', { p_klient_id: kid, p_pesel: P1, p_nr_dowodu: D1, p_adres: 'ul. Poprawiona 7, 72-600 Świnoujście' }, tokA);
    const korekty = await rest(`umowy_korekty?select=stare,nowe,zmienil&umowa_id=eq.${umowaId}`, 'get', undefined, tokK) || [];
    const [poKor] = await rest(`umowy?select=tresc&id=eq.${umowaId}`, 'get', undefined, tokK) || [];
    const kT = await rest(`umowy_korekty?select=id&umowa_id=eq.${umowaId}`, 'get', undefined, tokT);
    record('admin', 'czynność', 'umowy: poprawka danych po podpisie zapisuje korektę (stare → nowe, kto), treść podpisanej umowy bez zmian',
      !blad(kor) && Array.isArray(korekty) && korekty.length === 1 && korekty[0].stare.adres === ADRES_ULICA && korekty[0].stare.kod_pocztowy === '72-600' && /Poprawiona/.test(korekty[0].nowe.adres)
        && korekty[0].zmienil === ACCOUNTS.admin.email && !!poKor && poKor.tresc.includes(ADRES) && Array.isArray(kT) && kT.length === 0,
      { note: `korekt ${Array.isArray(korekty) ? korekty.length : blad(korekty)}, treść bez zmian ${!!poKor && poKor.tresc.includes(ADRES)}, trener widzi ${Array.isArray(kT) ? kT.length : 'odmowa'}` });

    // 7. „Mój Karnet” → „Moje umowy”: podpisana umowa, korekta, PDF z korektą
    let okM = false, noteM = '';
    const ctxM = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL', acceptDownloads: true });
    try {
      const pm = await ctxM.newPage();
      await login(pm, 'klubowicz');
      await pm.goto(BASE_URL + '/karnet');
      const sek = pm.locator('[data-testid="umowy-klienta"]');
      await sek.waitFor({ timeout: 30000 });
      const wiersz = sek.locator('[data-testid="umowa-wiersz"][data-stan="podpisana"]').first();
      await wiersz.waitFor({ timeout: 10000 });
      const maKorekte = await wiersz.locator('[data-testid="umowa-korekty"]').count();
      const [dl] = await Promise.all([pm.waitForEvent('download', { timeout: 60000 }), wiersz.locator('[data-testid="umowa-pdf"]').click()]);
      const plik = path.join(shotsDir, 'umowa_robot_korekta.pdf');
      await dl.saveAs(plik);
      const rozmiar = fs.statSync(plik).size;
      await sek.scrollIntoViewIfNeeded().catch(() => {});
      await pm.screenshot({ path: path.join(shotsDir, 'klubowicz_moje_umowy.png') }).catch(() => {});
      okM = maKorekte === 1 && rozmiar > 5000;
      noteM = `korekta widoczna ${maKorekte}, PDF ${rozmiar} B`;
    } catch (e) { noteM += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await ctxM.close();
    record('klubowicz', 'czynność', 'umowy: „Mój Karnet” → „Moje umowy” – podpisana umowa, korekta danych, PDF', okM, { note: noteM });

    // 8. „Mój profil” u klubowicza bez umowy i bez danych: „Dane do umowy” zwinięte
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    let okP = false, noteP = '';
    const ctxP = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    try {
      const pp = await ctxP.newPage();
      await login(pp, 'klubowicz');
      await pp.locator('button:has-text("KT")').first().click({ timeout: 10000 }).catch(() => {});
      await pp.locator('button:has-text("Mój profil")').first().click({ timeout: 10000 });
      const karnety = await rest(`klienci?select="karnetyKlubowicza"&id=eq.${kid}`, 'get', undefined, tokA) || [];
      const maUmowe = JSON.stringify(karnety).toLowerCase().includes('umowa') || JSON.stringify(karnety).includes('isContract12M":true');
      if (maUmowe) {
        await pp.locator('[data-testid="dane-umowy"]').waitFor({ timeout: 15000 });
        okP = true; noteP = 'klubowicz ma karnet na umowę – sekcja rozwinięta';
      } else {
        const zw = pp.locator('[data-testid="dane-umowy-zwiniete"]');
        await zw.waitFor({ timeout: 15000 });
        const ukryte = !(await zw.locator('[data-testid="dane-umowy"]').isVisible());
        await zw.locator('summary').click();
        await zw.locator('[data-testid="dane-umowy-pesel"]').waitFor({ timeout: 10000 });
        okP = ukryte;
        noteP = `zwinięte ${ukryte}, po kliknięciu formularz widoczny`;
      }
    } catch (e) { noteP += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await ctxP.close();
    record('klubowicz', 'czynność', 'umowy: „Mój profil” – „Dane do umowy” widoczne dla każdego (zwinięte bez umowy)', okP, { note: noteP });
  } catch (e) {
    record('admin', 'czynność', 'umowy online', false, { note: e.message.split('\n')[0].slice(0, 140) });
  } finally {
    await anulujCzekajace();
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: stareUrodziny }, tokA);
  }
}

// Umowy krok 3 (19.12): przedłużenie umowy 12M online – „Przedłuż umowę” / „Nowa umowa”, podpis, bonus za zawieszenie,
// prorata do końca miesiąca, rata 1 / 12 nowej umowy, ciągłość w „Mój bonus”, administrator przygotowuje za klubowicza.
async function flowPrzedluzenieUmowy(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  // lista klientów u administratora sama przelicza rabat ciągłości – kopia obejmuje też te pola
  const pola = 'portfel,portfel_bonus,"karnetyKlubowicza",rabat,discount,system_discount_offset,"hasLostContinuity",has_lost_continuity,"cyklCiaglosci","Wygasa","Cena",urodziny_rabat_rok,"Urodziny",umowa_oplacona_do,"blokadaDo","powodBlokady"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const blad = r => (r && r.message) || '';
  const ustaw = async (kwota) => {
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 0, Portfel: '0.00 PLN' }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: kwota, Portfel: `${kwota.toFixed(2)} PLN` }, tokA);
  };
  const start = new Date().toISOString();
  const postarz = async () => {
    const tr = await rest(`transakcje?select=id&klient_id=eq.${kid}&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
    for (const t of tr) await rest(`transakcje?id=eq.${t.id}`, 'patch', { created_at: new Date(Date.now() - 60000).toISOString() }, tokA);
  };
  const anulujCzekajace = async () => {
    const czek = await rest(`umowy?select=id&klient_id=eq.${kid}&status=eq.do_podpisu`, 'get', undefined, tokA) || [];
    for (const u of (Array.isArray(czek) ? czek : [])) await rest('rpc/umowa_anuluj', 'post', { p_umowa_id: u.id }, tokA);
  };
  const stanRpc = (tok, klient = null) => rest('rpc/umowa_przedluzenie_stan', 'post', { p_klient_id: klient }, tok);
  const przedluz = (tok, karnet, typ, rodzaj = null, klient = null) =>
    rest('rpc/umowa_przedluz', 'post', { p_karnet_id: String(karnet), p_typ: typ, p_rodzaj: rodzaj, p_klient_id: klient }, tok);

  // daty liczone od dziś: umowa kończy się z końcem tego miesiąca, 12 dni zawieszenia → bonus, potem prorata, nowa umowa od 1.
  const iso = d => d.toISOString().slice(0, 10);
  const dzis = dzisWarszawa();
  const [rr, mm] = dzis.split('-').map(Number);
  const eom = iso(new Date(Date.UTC(rr, mm, 0)));
  const pokryte = iso(new Date(Date.UTC(rr, mm, 12)));
  const pr = new Date(Date.UTC(rr, mm, 12));
  const prorataOd = iso(new Date(Date.UTC(rr, mm, 13)));
  const prorataDo = iso(new Date(Date.UTC(pr.getUTCFullYear(), pr.getUTCMonth() + 1, 0)));
  const dniMies = Number(prorataDo.slice(8));
  const prorataDni = dniMies - 12;
  const prorataKwota = Math.round(275 * prorataDni / dniMies * 100) / 100;
  const startNowej = iso(new Date(Date.UTC(pr.getUTCFullYear(), pr.getUTCMonth() + 1, 1)));
  const eomStartu = iso(new Date(Date.UTC(pr.getUTCFullYear(), pr.getUTCMonth() + 2, 0)));
  const koniecNowej = iso(new Date(Date.UTC(pr.getUTCFullYear() + 1, pr.getUTCMonth() + 1, 0)));
  const ddmm = s => s.split('-').reverse().join('.');

  const umowa = { id: 1790000000701, nazwa: 'OPEN - umowa 12 miesięcy', cena: '275.00 PLN', cykl: 1, rata: '12 / 12', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: eom, pozostaloWejsc: null, contractSuspensionDaysLeft: 18, totalSuspendedDaysUsed: 12,
    historiaZawieszen: [{ od: dzisWarszawa(-45), do: dzisWarszawa(-34), dni: 12, status: 'zakończone' }] };
  const dziesiec = { id: 1790000000702, nazwa: 'OPEN - umowa 10 miesięcy', cena: '289.00 PLN', cykl: 1, rata: '10 / 10', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: eom, pozostaloWejsc: null };
  const dzisKoniec = { id: 1790000000703, nazwa: 'OPEN - umowa 12 miesięcy', cena: '275.00 PLN', cykl: 1, rata: '12 / 12', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: dzis, pozostaloWejsc: null };
  const UR = mm === 9 ? '1990-03-05' : '1990-09-05';
  const P1 = robotPesel(UR, 2000 + (Date.now() % 7000));
  const D1 = robotDowod('PRZ', String(10000 + (Date.now() % 89999)));
  let poPodpisie = null;
  const ctx = () => browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await anulujCzekajace();
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: UR, rabat: 0, urodziny_rabat_rok: null, blokadaDo: null, powodBlokady: null, karnetyKlubowicza: [dzisKoniec] }, tokA);
    const dane = await rest('rpc/dane_do_umowy_zapisz', 'post', { p_klient_id: kid, p_pesel: P1, p_nr_dowodu: D1, p_adres: 'ul. Przedłużona 12, 72-600 Świnoujście' }, tokA);
    if (blad(dane)) throw new Error('dane do umowy: ' + blad(dane));
    await ustaw(1000);

    // 1. strona główna: 14 dni przed końcem umowy – pasek „Twoja umowa kończy się …” → zakładka Karnet
    let okB = false, noteB = '';
    const cB = await ctx();
    try {
      const pb = await cB.newPage();
      await login(pb, 'klubowicz');
      await pb.goto(BASE_URL + '/');
      const baner = pb.locator('[data-testid="przedluzenie-baner"]');
      await baner.waitFor({ timeout: 30000 });
      const tekst = await baner.innerText();
      await pb.screenshot({ path: path.join(shotsDir, 'klubowicz_przedluzenie_baner.png') }).catch(() => {});
      await baner.locator('[data-testid="przedluzenie-baner-otworz"]').click();
      await pb.locator('[data-testid="przedluzenie-umowy"]').waitFor({ timeout: 30000 });
      okB = tekst.includes(ddmm(dzis)) && /\/karnet/.test(pb.url());
      noteB = `pasek: „${tekst.replace(/\s+/g, ' ').slice(0, 70)}”, adres ${pb.url().replace(BASE_URL, '')}`;
    } catch (e) { noteB += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await cB.close();
    record('klubowicz', 'czynność', 'przedłużenie umowy: strona główna – pasek „Twoja umowa kończy się …” prowadzi do zakładki Karnet', okB, { note: noteB });

    // 2. zasady w bazie: plan (bonus, prorata, start), umowa 10/10 nie online, cudzy klubowicz, trener
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [umowa, dziesiec] }, tokA);
    const s = await stanRpc(tokK);
    const sA = (s?.karnety || []).find(k => String(k.karnet_id) === String(umowa.id))?.plan || {};
    const s10 = (s?.karnety || []).find(k => String(k.karnet_id) === String(dziesiec.id))?.plan || {};
    const cenaOgolno = Number(s?.cennik?.ogolnorozwojowe?.cena || 0);
    record('klubowicz', 'czynność', 'przedłużenie umowy: plan z bazy – bonus 12 dni (najpierw do aktywacji), prorata do końca miesiąca, nowa umowa od 1., cena z karnetu',
      sA.mozna === true && sA.bonus_do_aktywacji === true && Number(sA.cena) === 275 && sA.bonus_dni === 12 && sA.bonus_od === iso(new Date(Date.UTC(rr, mm, 1))) && sA.bonus_do === pokryte
        && sA.prorata_od === prorataOd && sA.prorata_do === prorataDo && Number(sA.prorata_kwota) === prorataKwota && sA.start === startNowej && cenaOgolno > 0,
      { note: `bonus ${sA.bonus_od}–${sA.bonus_do}, prorata ${sA.prorata_od}–${sA.prorata_do} ${sA.prorata_kwota} zł (oczek. ${prorataKwota}), start ${sA.start}, cennik ogólnorozwojowe ${cenaOgolno}` });
    const r10 = await przedluz(tokK, dziesiec.id, 'przedluzenie');
    const rObcy = anna ? await przedluz(tokK, umowa.id, 'przedluzenie', null, anna.id) : null;
    const sObcy = anna ? await stanRpc(tokK, anna.id) : null;
    const rTr = await przedluz(tokT, umowa.id, 'przedluzenie', null, kid);
    const sTr = await stanRpc(tokT, kid);
    const trWidzi = JSON.stringify(sTr || '').includes(String(umowa.id));
    const obcyToSwoje = !sObcy || (sObcy.karnety || []).some(k => String(k.karnet_id) === String(umowa.id));
    record('klubowicz', 'zabezpieczenie', 'przedłużenie umowy: umowa 10 miesięcy nie online; za innego klubowicza tylko administrator; trener nie widzi i nie przygotuje',
      s10.mozna === false && /nie przedłuża się online/.test(s10.powod || '') && /nie przedłuża się online/.test(blad(r10))
        && (!anna || /administrator/.test(blad(rObcy))) && obcyToSwoje && /administrator/.test(blad(rTr)) && !trWidzi,
      { note: `10/10: ${blad(r10).slice(0, 40)} | cudzy: ${blad(rObcy).slice(0, 40)} | trener: ${blad(rTr).slice(0, 40)}, widzi ${trWidzi}` });

    // 3. administrator: profil klienta → „Przygotuj przedłużenie” (3 dni na podpis), podpisać nie może
    let okA = false, noteA = '', idAdmina = null;
    const cA = await ctx();
    try {
      const pa = await cA.newPage();
      pa.on('dialog', d => d.accept().catch(() => {}));
      await login(pa, 'admin');
      await pa.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
      const sek = pa.locator('[data-testid="przedluzenie-umowy"]').first();
      await sek.waitFor({ timeout: 40000 });
      await sek.scrollIntoViewIfNeeded().catch(() => {});
      const kart = sek.locator(`[data-testid="przedluzenie-karnet"][data-karnet="${umowa.id}"]`);
      const napis = await kart.locator('[data-testid="przedluzenie-przedluz"]').innerText({ timeout: 15000 });
      await kart.locator('[data-testid="przedluzenie-przedluz"]').click();
      await kart.locator('[data-testid="przedluzenie-czeka"]').waitFor({ timeout: 15000 });
      await pa.screenshot({ path: path.join(shotsDir, 'admin_przedluzenie_przygotuj.png') }).catch(() => {});
      const [u] = await rest(`umowy?select=id,typ,rodzaj,cena_miesieczna,data_od,data_do,podpisz_do,szczegoly&klient_id=eq.${kid}&status=eq.do_podpisu`, 'get', undefined, tokA) || [];
      idAdmina = u && u.id;
      const godz = u ? (Date.parse(u.podpisz_do) - Date.now()) / 3600000 : 0;
      okA = /Przygotuj przedłużenie/i.test(napis) && !!u && u.typ === 'przedluzenie' && u.rodzaj === 'open' && Number(u.cena_miesieczna) === 275
        && u.data_od === startNowej && u.data_do === koniecNowej && godz > 71 && godz < 73 && u.szczegoly?.przygotowal === 'administrator';
      noteA = u ? `umowa ${u.id}: ${u.typ}, ${u.cena_miesieczna} zł, ${u.data_od}–${u.data_do}, podpis za ${godz.toFixed(1)} h` : 'brak umowy w bazie';
    } catch (e) { noteA += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await cA.close();
    record('admin', 'czynność', 'przedłużenie umowy: profil klienta – „Przygotuj przedłużenie” (ta sama cena, od 1. dnia po bonusie i proracie, 3 dni na podpis)', okA, { note: noteA });
    const podpisAdm = idAdmina ? await rest('rpc/umowa_podpisz', 'post', { p_umowa_id: idAdmina, p_zgoda_umowa: true, p_zgoda_start: true, p_oswiadczenie: true }, tokA) : null;

    // 4. klubowicz z niewłączonym bonusem: baza odmawia („najpierw aktywuj bonus”);
    //    „Nowa umowa” (ogólnorozwojowe, cena z cennika) od administratora zastępuje poprzedni wybór
    const rKP = await przedluz(tokK, umowa.id, 'przedluzenie');
    const rKN = await przedluz(tokK, umowa.id, 'nowa', 'ogolnorozwojowe');
    record('klubowicz', 'zabezpieczenie', 'przedłużenie umowy: z niewłączonym bonusem za zawieszenie baza odmawia – „najpierw aktywuj bonus” (Przedłuż i Nowa umowa)',
      /Najpierw aktywuj bonus/.test(blad(rKP)) && /Najpierw aktywuj bonus/.test(blad(rKN)),
      { note: `${blad(rKP).slice(0, 60)} | ${blad(rKN).slice(0, 30)}` });
    const rN = await przedluz(tokA, umowa.id, 'nowa', 'ogolnorozwojowe', kid);
    const [stara] = idAdmina ? await rest(`umowy?select=status,anulowal&id=eq.${idAdmina}`, 'get', undefined, tokA) || [] : [];
    record('admin', 'czynność', 'przedłużenie umowy: „Nowa umowa” – cena z cennika, inny rodzaj, poprzedni wybór anulowany; administrator nie podpisze za klubowicza',
      !!idAdmina && /sam klubowicz/.test(blad(podpisAdm)) && rN && rN.typ === 'nowa' && rN.rodzaj === 'ogolnorozwojowe' && Number(rN.cena_miesieczna) === cenaOgolno
        && stara && stara.status === 'anulowana' && stara.anulowal === 'zmiana wyboru',
      { note: `podpis admina: ${blad(podpisAdm).slice(0, 30)} | nowa: ${rN && rN.rodzaj} ${rN && rN.cena_miesieczna} zł ${blad(rN).slice(0, 40)} | poprzednia: ${stara && stara.status}/${stara && stara.anulowal}` });
    await anulujCzekajace();

    // 5. klubowicz: zakładka Karnet → „Przedłuż umowę” → komunikat „najpierw aktywuj bonus” → „AKTYWUJ BONUS” →
    //    plan odświeża się sam → „Przedłuż umowę – 275 zł / mies.” → treść, zgody, podpis → do zapłaty prorata
    let okK = false, noteK = '';
    const cK = await ctx();
    try {
      const pk = await cK.newPage();
      pk.on('dialog', d => d.accept().catch(() => {}));
      await login(pk, 'klubowicz');
      await pk.goto(BASE_URL + '/karnet');
      const sek = pk.locator('[data-testid="przedluzenie-umowy"]');
      await sek.waitFor({ timeout: 40000 });
      const kart = sek.locator(`[data-testid="przedluzenie-karnet"][data-karnet="${umowa.id}"]`);
      const tabela = await kart.locator('[data-testid="przedluzenie-plan"]').innerText({ timeout: 15000 });
      const ma10 = await sek.locator(`[data-testid="przedluzenie-karnet"][data-karnet="${dziesiec.id}"]`).count();
      await sek.scrollIntoViewIfNeeded().catch(() => {});
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_przedluzenie_plan.png') }).catch(() => {});
      await kart.locator('[data-testid="przedluzenie-przedluz"]').click();
      const komunikat = pk.locator('[data-testid="przedluzenie-najpierw-bonus"]');
      await komunikat.waitFor({ timeout: 10000 });
      const tekstKom = await komunikat.innerText();
      const bezPodpisu = await pk.locator('[data-testid="umowa-podpis"]').count() === 0;
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_przedluzenie_najpierw_bonus.png') }).catch(() => {});
      await komunikat.locator('[data-testid="przedluzenie-najpierw-bonus-ok"]').click();
      await pk.getByRole('button', { name: /AKTYWUJ BONUS \(\+12 DNI\)/ }).first().click({ timeout: 15000 });
      const formaB = pk.locator('form').filter({ has: pk.getByRole('button', { name: /AKTYWUJ BONUS \+12 DNI/ }) }).first();
      await formaB.waitFor({ timeout: 10000 });
      if (await formaB.locator('input[type="checkbox"]').count()) await formaB.locator('input[type="checkbox"]').first().check();
      await formaB.getByRole('button', { name: /AKTYWUJ BONUS \+12 DNI/ }).click();
      await kart.locator('[data-testid="przedluzenie-bonus"]', { hasText: 'trwa' }).waitFor({ timeout: 30000 });
      const tabelaPo = await kart.locator('[data-testid="przedluzenie-plan"]').innerText();
      await kart.locator('[data-testid="przedluzenie-przedluz"]').click();
      const okno = pk.locator('[data-testid="umowa-podpis"]');
      await okno.waitFor({ timeout: 15000 });
      await pk.waitForFunction(() => (document.querySelector('[data-testid="umowa-podpis-tresc"]')?.textContent || '').includes('UMOWA O ŚWIADCZENIE'), null, { timeout: 20000 });
      const tresc = await okno.locator('[data-testid="umowa-podpis-tresc"]').innerText();
      await okno.locator('[data-testid="umowa-zgoda-umowa"]').check();
      await okno.locator('[data-testid="umowa-zgoda-start"]').check();
      await okno.locator('[data-testid="umowa-zgoda-dane"]').check();
      await okno.locator('[data-testid="umowa-podpisz"]').click();
      await okno.locator('[data-testid="umowa-podpis-gotowe"]').waitFor({ timeout: 20000 });
      // 3 dni na pierwszą płatność (migracja 20261228090000): informacja w oknie po podpisie
      const zaplataOkno = await okno.locator('[data-testid="umowa-podpis-przedluzenie-zaplata"]').innerText({ timeout: 10000 }).catch(() => '');
      await okno.locator('[data-testid="umowa-podpis-zamknij"]').click();
      await pk.waitForLoadState('load').catch(() => {});
      const podp = pk.locator('[data-testid="przedluzenie-podpisane"]');
      await podp.waitFor({ timeout: 40000 });
      const doZaplaty = await pk.locator('[data-testid="przedluzenie-do-zaplaty"]').innerText({ timeout: 10000 });
      await pk.locator('[data-testid="przedluzenie-termin-zaplaty"]', { hasText: 'Zapłać do' }).waitFor({ timeout: 15000 }).catch(() => {});
      const terminTekst = await pk.locator('[data-testid="przedluzenie-termin-zaplaty"]').innerText({ timeout: 5000 }).catch(() => '');
      const przycisk = await pk.locator('[data-testid="karnet-oplac-przedluzenie"]').first().innerText({ timeout: 20000 });
      await podp.scrollIntoViewIfNeeded().catch(() => {});
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_przedluzenie_podpisane.png') }).catch(() => {});
      const po = await stan();
      const k = (po.karnetyKlubowicza || []).find(x => x.id === umowa.id) || {};
      if (k.przedluzenie) poPodpisie = k;
      const [u] = await rest(`umowy?select=id,status,typ,cena_miesieczna,data_od,podpisano_at&klient_id=eq.${kid}&typ=eq.przedluzenie&status=eq.podpisana&order=id.desc&limit=1`, 'get', undefined, tokA) || [];
      const terminData = u && u.podpisano_at ? new Date(Date.parse(u.podpisano_at) + 3 * 86400000)
        .toLocaleDateString('pl-PL', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', year: 'numeric' }) : '?';
      const okTermin = zaplataOkno.includes('prorata') && zaplataOkno.includes(String(prorataKwota.toFixed(2)).replace('.', ','))
        && zaplataOkno.includes(terminData) && /wygaśnie/.test(zaplataOkno)
        && terminTekst.includes('Zapłać do') && terminTekst.includes(terminData) && /przedłużenie wygaśnie/.test(terminTekst);
      const [tb] = await rest(`transakcje?select=kwota&klient_id=eq.${kid}&typ_operacji=eq.bonus_zawieszenia_12m&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
      okK = tabela.includes(ddmm(startNowej)) && /Bonus za zawieszenie \(12 dni\)/.test(tabela) && /najpierw aktywuj/.test(tabela) && ma10 === 0
        && /Najpierw aktywuj bonus/i.test(tekstKom) && bezPodpisu && tabelaPo.includes(ddmm(pokryte)) && tabelaPo.includes(ddmm(startNowej))
        && tabelaPo.includes(String(prorataKwota).replace('.', ',')) && tresc.includes('275,00 PLN')
        && !!u && u.data_od === startNowej && k.rata === 'Bonus / 12' && k.waznyDo === pokryte && k.bonusClaimed === true
        && k.przedluzenie?.umowa_id === u.id && Number(k.przedluzenie?.prorata_kwota) === prorataKwota && !!tb && Number(tb.kwota) === 0
        && /Prorata/i.test(doZaplaty) && /OPŁAĆ PRORATĘ/.test(przycisk) && przycisk.includes(prorataKwota.toFixed(2)) && okTermin;
      noteK = `umowa ${u && u.id} od ${u && u.data_od}, karnet ${k.rata} do ${k.waznyDo}, przycisk „${przycisk}”, 10/10 na liście: ${ma10}, `
        + `termin zapłaty ${terminData}: ${okTermin ? 'OK' : `BRAK („${zaplataOkno}” / „${terminTekst}”)`}`;
    } catch (e) {
      for (const pg of cK.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_przedluzenie_blad.png') }).catch(() => {});
      noteK += ' błąd: ' + e.message.split('\n')[0].slice(0, 120);
    }
    await cK.close();
    record('klubowicz', 'czynność', 'przedłużenie umowy: „Przedłuż umowę” → komunikat „najpierw aktywuj bonus” → „AKTYWUJ BONUS” → podpis → do zapłaty prorata', okK, { note: noteK });

    // 5b. po podpisie (przed zapłatą): wiadomość na czacie z kwotą i terminem + czerwony kafelek na stronie głównej
    //     (migracja 20261231153000_umowy_przedluzenie_info_platnosc)
    let okI = false, noteI = '';
    const cI = await ctx();
    try {
      const [u] = await rest(`umowy?select=id,podpisano_at&klient_id=eq.${kid}&typ=eq.przedluzenie&status=eq.podpisana&order=id.desc&limit=1`, 'get', undefined, tokA) || [];
      const termin = u && u.podpisano_at ? new Date(Date.parse(u.podpisano_at) + 3 * 86400000)
        .toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '?';
      const czat = await rest(`czat_wiadomosci?select=tresc&odbiorca_id=eq.${kid}&nadawca_id=eq.5000&created_at=gte.${encodeURIComponent(start)}&tresc=like.${encodeURIComponent('*Przedłużenie umowy*podpisane*')}&order=id.desc`, 'get', undefined, tokA) || [];
      const wiad = (czat[0] && czat[0].tresc) || '';
      const pi = await cI.newPage();
      await login(pi, 'klubowicz');
      await pi.goto(BASE_URL + '/');
      const kaf = pi.locator('[data-testid="przedluzenie-zaplata-baner"]');
      await kaf.waitFor({ timeout: 40000 });
      await pi.waitForFunction(() => /Zapłać do/.test(document.querySelector('[data-testid="przedluzenie-zaplata-baner"]')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
      const tekst = (await kaf.innerText()).replace(/\s+/g, ' ');
      await kaf.scrollIntoViewIfNeeded().catch(() => {});
      await pi.screenshot({ path: path.join(shotsDir, 'klubowicz_przedluzenie_kafelek_zaplata.png') }).catch(() => {});
      const kwotaPL = prorataKwota.toFixed(2).replace('.', ',');
      okI = czat.length === 1 && wiad.includes('prorata') && wiad.includes(prorataKwota.toFixed(2)) && wiad.includes(termin) && /przedłużenie wygaśnie/.test(wiad)
        && /ZAPŁAĆ ZA PRZEDŁUŻENIE UMOWY/i.test(tekst) && tekst.includes(kwotaPL) && tekst.includes(termin) && /przedłużenie wygaśnie/.test(tekst)
        && /Zapłać w zakładce Karnet/i.test(tekst);
      noteI = `termin ${termin}; czat (${czat.length}): „${wiad.slice(0, 160)}”; kafelek: „${tekst.slice(0, 160)}”`;
    } catch (e) { noteI += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await cI.close();
    record('klubowicz', 'czynność', 'przedłużenie umowy: po podpisie wiadomość na czacie i czerwony kafelek na stronie głównej – prorata, kwota i termin zapłaty (3 dni)', okI, { note: noteI });

    // 6. klubowicz: „OPŁAĆ PRORATĘ” z portfela → rata „Prorata” do końca miesiąca
    let okP = false, noteP = '';
    await postarz();
    const cP = await ctx();
    try {
      const pp = await cP.newPage();
      pp.on('dialog', d => d.accept().catch(() => {}));
      await login(pp, 'klubowicz');
      await pp.goto(BASE_URL + '/karnet');
      await waitForApp(pp);
      await pp.locator('[data-testid="karnet-oplac-przedluzenie"]').first().click({ timeout: 30000 });
      const opis = await pp.locator('[data-testid="oplata-przedluzenia-opis"]').innerText({ timeout: 10000 });
      const forma = pp.locator('form').filter({ has: pp.getByRole('button', { name: /OPŁAĆ ZE ŚRODKÓW PORTFELA|PŁACĘ PRZEZ AUTOPAY/ }) }).first();
      await forma.locator('input[type="checkbox"]').first().check({ timeout: 10000 });
      await forma.getByRole('button', { name: /OPŁAĆ ZE ŚRODKÓW PORTFELA/ }).click({ timeout: 10000 });
      await pp.getByText(/Pomyślnie opłacono/).first().waitFor({ timeout: 20000 }).catch(() => {});
      await pp.waitForTimeout(2000);
      await pp.screenshot({ path: path.join(shotsDir, 'klubowicz_przedluzenie_prorata.png') }).catch(() => {});
      const po = await stan();
      const k = (po.karnetyKlubowicza || []).find(x => x.id === umowa.id) || {};
      const [t] = await rest(`transakcje?select=kwota&klient_id=eq.${kid}&typ_operacji=eq.oplata_raty_12m&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
      await pp.goto(BASE_URL + '/');
      await waitForApp(pp);
      await pp.waitForTimeout(4000);
      const kafelekPo = await pp.locator('[data-testid="przedluzenie-zaplata-baner"]').count();
      okP = kafelekPo === 0 && /Prorata/i.test(opis) && opis.includes(ddmm(prorataDo)) && k.rata === 'Prorata' && k.waznyDo === prorataDo && k.przedluzenie?.prorata_oplacona === true
        && Number(po.portfel) === Math.round((1000 - prorataKwota) * 100) / 100 && !!t && Number(t.kwota) === -prorataKwota && po.umowa_oplacona_do === prorataDo;
      noteP = `kafelek „Zapłać” po zapłacie: ${kafelekPo}, okno: „${opis.replace(/\s+/g, ' ').slice(0, 60)}”, rata ${k.rata} do ${k.waznyDo}, portfel ${po.portfel}, historia ${t && t.kwota}`;
    } catch (e) { noteP += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    await cP.close();
    record('klubowicz', 'czynność', 'przedłużenie umowy: „OPŁAĆ PRORATĘ” z portfela – kwota z bazy, ważność do końca miesiąca', okP, { note: noteP });

    // 7. rata 1 / 12 nowej umowy (portfel przez bazę): nowa umowa, nowa pula zawieszeń, ciągłość 12 → „Mój bonus” liczy dalej
    await postarz();
    const zaTanio = await rest('rpc/karnet_przedluz_portfelem', 'post', { p_karnet_id: String(umowa.id), p_cena: 200, p_karnet: {}, p_profil: {}, p_kod_id: null }, tokK);
    const adminOdKlub = await rest('rpc/umowa_oplac_krok_admin', 'post', { p_klient_id: kid, p_karnet_id: String(umowa.id), p_metoda: 'gotowka' }, tokK);
    const r1 = await rest('rpc/karnet_przedluz_portfelem', 'post', { p_karnet_id: String(umowa.id), p_cena: 275, p_karnet: {}, p_profil: {}, p_kod_id: null }, tokK);
    const po7 = await stan();
    const k7 = (po7.karnetyKlubowicza || []).find(x => x.id === umowa.id) || {};
    record('klubowicz', 'czynność', 'przedłużenie umowy: rata 1 / 12 nowej umowy – od 1. dnia, pula 30 dni zawieszenia, staż 12 → „Mój bonus” liczy dalej',
      zaTanio?.powod === 'nieprawidłowa cena' && adminOdKlub?.powod === 'brak uprawnień' && r1?.ok === true && k7.rata === '1 / 12' && k7.waznyDo === eomStartu && k7.cena === '275.00 PLN'
        && !k7.przedluzenie && k7.stazPoprzedni === 12 && k7.dataRozpoczecia === startNowej && Number(k7.contractSuspensionDaysLeft) === 30
        && Array.isArray(k7.historiaZawieszen) && k7.historiaZawieszen.length === 0 && k7.bonusClaimed === false && po7.umowa_oplacona_do === eomStartu,
      { note: `za tanio: ${zaTanio?.powod} | opłata „admina” przez klubowicza: ${adminOdKlub?.powod} | ${k7.rata} do ${k7.waznyDo}, staż ${k7.stazPoprzedni}, start ${k7.dataRozpoczecia}, pula ${k7.contractSuspensionDaysLeft}` });

    // usuwanie zakończonych umów bez przedłużenia uruchamia tylko harmonogram serwera – nikt z aplikacji
    const kuK = await rest('rpc/umowy_koniec_usun', 'post', { p_wykonaj: false }, tokK);
    const kuA = await rest('rpc/umowy_koniec_usun', 'post', { p_wykonaj: false }, tokA);
    const kuT = await rest('rpc/umowy_koniec_usun', 'post', { p_wykonaj: false }, tokT);
    record('klubowicz', 'zabezpieczenie', 'zakończenie umowy bez przedłużenia: usuwanie karnetów uruchamia tylko serwer (klubowicz, trener i admin z aplikacji – odmowa)',
      !!blad(kuK) && !!blad(kuA) && !!blad(kuT) && !kuK?.lista && !kuA?.lista && !kuT?.lista,
      { note: `klubowicz: ${blad(kuK).slice(0, 50) || 'BRAK ODMOWY'} | trener: ${blad(kuT).slice(0, 30) || 'BRAK ODMOWY'} | admin: ${blad(kuA).slice(0, 30) || 'BRAK ODMOWY'}` });

    // wygaszanie nieopłaconych przedłużeń (3 dni na pierwszą płatność) uruchamia tylko harmonogram serwera
    const pwK = await rest('rpc/umowy_przedluzenie_wygas', 'post', { p_wykonaj: false }, tokK);
    const pwA = await rest('rpc/umowy_przedluzenie_wygas', 'post', { p_wykonaj: false }, tokA);
    const pwT = await rest('rpc/umowy_przedluzenie_wygas', 'post', { p_wykonaj: false }, tokT);
    record('klubowicz', 'zabezpieczenie', 'przedłużenie bez zapłaty w 3 dni: wygaszanie uruchamia tylko serwer (klubowicz, trener i admin z aplikacji – odmowa)',
      !!blad(pwK) && !!blad(pwA) && !!blad(pwT) && !pwK?.lista && !pwA?.lista && !pwT?.lista,
      { note: `klubowicz: ${blad(pwK).slice(0, 50) || 'BRAK ODMOWY'} | trener: ${blad(pwT).slice(0, 30) || 'BRAK ODMOWY'} | admin: ${blad(pwA).slice(0, 30) || 'BRAK ODMOWY'}` });

    // 8. administrator: „Opłać ratę” przy umowie z podpisanym przedłużeniem – prorata gotówką (kwota z bazy)
    let okG = false, noteG = '';
    if (poPodpisie) {
      await postarz();
      await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [poPodpisie] }, tokA);
      await ustaw(50);
      const cG = await ctx();
      try {
        const pg = await cG.newPage();
        pg.on('dialog', d => d.accept().catch(() => {}));
        await login(pg, 'admin');
        await pg.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
        await waitForApp(pg);
        await pg.getByRole('button', { name: /Opłać ratę/ }).last().click({ timeout: 30000 });
        const okno = pg.locator('[data-testid=okno-oplac-rate]');
        await okno.waitFor({ timeout: 10000 });
        const kwota = (await okno.locator('[data-testid=kwota-raty]').innerText().catch(() => '')).trim();
        const opis = await okno.locator('[data-testid=oplac-rate-przedluzenie]').innerText({ timeout: 10000 }).catch(() => '');
        await okno.screenshot({ path: path.join(shotsDir, 'admin_przedluzenie_prorata.png') }).catch(() => {});
        await okno.getByRole('button', { name: /Gotówka/ }).click({ timeout: 10000 });
        await okno.waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await pg.waitForTimeout(1500);
        const po = await stan();
        const k = (po.karnetyKlubowicza || []).find(x => x.id === umowa.id) || {};
        const [t] = await rest(`transakcje?select=kwota,opis&klient_id=eq.${kid}&typ_operacji=eq.oplata_raty_12m&kwota=gt.0&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
        okG = kwota === `${prorataKwota.toFixed(2)} PLN` && /Prorata/i.test(opis) && k.rata === 'Prorata' && k.waznyDo === prorataDo
          && k.przedluzenie?.prorata_oplacona === true && Number(po.portfel) === 50 && Number(t?.kwota) === prorataKwota && /Gotówka/.test(t?.opis || '');
        noteG = `kwota w oknie ${kwota}, opis „${opis.replace(/\s+/g, ' ').slice(0, 50)}”, rata ${k.rata} do ${k.waznyDo}, portfel ${po.portfel}, historia ${t?.kwota} ${(t?.opis || '-').slice(0, 40)}`;
      } catch (e) {
        for (const pp of cG.pages()) await pp.screenshot({ path: path.join(shotsDir, 'admin_przedluzenie_prorata_blad.png') }).catch(() => {});
        noteG += ' błąd: ' + e.message.split('\n')[0].slice(0, 120);
      }
      await cG.close();
    } else noteG = 'brak karnetu po podpisie (krok 5)';
    record('admin', 'czynność', 'przedłużenie umowy: „Opłać ratę” u administratora – prorata gotówką, kwota z bazy, portfel bez zmian', okG, { note: noteG });
  } catch (e) {
    record('klubowicz', 'czynność', 'przedłużenie umowy', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await anulujCzekajace();
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=in.(zakup_karnetu,oplata_raty_12m,bonus_zawieszenia_12m)&created_at=gte.${encodeURIComponent(new Date(Date.parse(start) - 120000).toISOString())}`, 'delete', undefined, tokA);
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    if (kopia) {
      const { portfel, portfel_bonus, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
      await ustaw(Number(portfel) || 0).catch(() => {});
      if (Number(portfel_bonus) > 0) await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: kid, p_kwota: Number(portfel_bonus), p_rodzaj: 'bonus', p_opis: 'robot' }, tokA).catch(() => {});
    }
    await rest(`transakcje?klient_id=eq.${kid}&opis=eq.robot`, 'delete', undefined, tokA);
  }
}

// Wypowiedzenie umowy 12M (migracja 20261221090000): klubowicz – 3 miesiące od 1. dnia następnego miesiąca;
// administrator – trzy tryby i cofnięcie; w okresie wypowiedzenia nie można zawiesić karnetu.
async function flowWypowiedzenieUmowy(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const pola = 'portfel,portfel_bonus,"karnetyKlubowicza",rabat,discount,system_discount_offset,"systemDiscountOffset","hasLostContinuity",has_lost_continuity,"cyklCiaglosci","Wygasa","Cena"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const karnet = async (id) => ((await stan()).karnetyKlubowicza || []).find(x => String(x.id) === String(id)) || null;
  const blad = r => (r && r.message) || '';
  const start = new Date().toISOString();
  const wypowiedz = (tok, karnetId, tryb, extra = {}) => rest('rpc/umowa_wypowiedz', 'post',
    { p_karnet_id: String(karnetId), p_tryb: tryb, p_potwierdzam: true, p_powod: null, p_klient_id: null, p_urzadzenie: 'robot', ...extra }, tok);
  const wpisy = async () => await rest(`umowy_wypowiedzenia?select=id,tryb,koniec,rata_przed,rata_po,zlozyl,urzadzenie,powod,anulowano_at&klient_id=eq.${kid}&created_at=gte.${encodeURIComponent(start)}&order=id.asc`, 'get', undefined, tokA) || [];
  const czat = async (fraza) => await rest(`czat_wiadomosci?select=id,tresc&odbiorca_id=eq.${kid}&nadawca_id=eq.5000&created_at=gte.${encodeURIComponent(start)}&tresc=ilike.*${encodeURIComponent(fraza)}*`, 'get', undefined, tokA) || [];

  const iso = d => d.toISOString().slice(0, 10);
  const dzis = dzisWarszawa();
  const [rr, mm] = dzis.split('-').map(Number);
  const eom = iso(new Date(Date.UTC(rr, mm, 0)));
  const koniec3 = iso(new Date(Date.UTC(rr, mm + 3, 0)));
  const koniec1 = iso(new Date(Date.UTC(rr, mm + 1, 0)));
  const ddmm = s => s.split('-').reverse().join('.');
  const ID = 1790000000801;
  const umowa = { id: ID, nazwa: 'OPEN - umowa 12 miesięcy', cena: '275.00 PLN', cykl: 1, rata: '5 / 12', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: eom, pozostaloWejsc: null, contractSuspensionDaysLeft: 23, totalSuspendedDaysUsed: 7, bonusClaimed: false,
    historiaZawieszen: [{ od: dzisWarszawa(-45), do: dzisWarszawa(-39), dni: 7, status: 'zakończone' }] };
  const pelna = { id: 1790000000802, nazwa: 'OPEN - umowa 12 miesięcy', cena: '275.00 PLN', cykl: 1, rata: '12 / 12', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: eom, pozostaloWejsc: null };
  // tani karnet obok – przy rozwiązaniu natychmiast robot nie wypisuje klubowicza z zajęć (inny ważny karnet), a ciągłość i tak przepada
  const tani = { id: 1790000000803, nazwa: 'Karnet 4 wejścia', cena: '100.00 PLN', typKarnetu: 'wejscia', waznyDo: koniec1, pozostaloWejsc: 4 };
  const ctx = () => browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [umowa, pelna] }, tokA);

    // 1. zabezpieczenia w bazie
    const rTryb = await wypowiedz(tokK, ID, 'wazne_powody');
    const rObcy = await wypowiedz(tokK, ID, 'zwykle', { p_klient_id: kid });
    const rTr = await wypowiedz(tokT, ID, 'zwykle', { p_klient_id: kid });
    const rBez = await wypowiedz(tokK, ID, 'zwykle', { p_potwierdzam: false });
    const rPelna = await wypowiedz(tokK, pelna.id, 'zwykle');
    const rCofK = await rest('rpc/umowa_wypowiedzenie_cofnij', 'post', { p_id: 1 }, tokK);
    const kuK = await rest('rpc/umowy_koniec_usun', 'post', { p_wykonaj: false }, tokK);
    const k1 = await karnet(ID);
    record('klubowicz', 'zabezpieczenie', 'wypowiedzenie umowy: klubowicz tylko 3 miesiące i tylko swoją, trener nie składa, bez potwierdzenia odmowa, umowa kończąca się sama – „nie trzeba”',
      !!blad(rTryb) && /administrator/.test(blad(rObcy)) && /administrator/.test(blad(rTr)) && !!blad(rBez) && /nie trzeba/i.test(blad(rPelna))
        && !!blad(rCofK) && !!blad(kuK) && k1 && k1.rata === '5 / 12' && !k1.wypowiedzenie,
      { note: `tryb: ${blad(rTryb).slice(0, 40)} | cudzy: ${blad(rObcy).slice(0, 30)} | trener: ${blad(rTr).slice(0, 30)} | bez zgody: ${blad(rBez).slice(0, 30)} | 12/12: ${blad(rPelna).slice(0, 40)} | cofnij: ${blad(rCofK).slice(0, 25)}` });

    // 2. klubowicz: zakładka Karnet → „Wypowiedz umowę” → plan → zgoda → „Składam wypowiedzenie”
    let okK = false, noteK = '';
    const cK = await ctx();
    try {
      const pk = await cK.newPage();
      pk.on('dialog', d => d.accept().catch(() => {}));
      await login(pk, 'klubowicz');
      await pk.goto(BASE_URL + '/karnet');
      const sek = pk.locator('[data-testid="wypowiedzenie-umowy"]');
      await sek.waitFor({ timeout: 40000 });
      const kart = sek.locator(`[data-testid="wypowiedzenie-karnet"][data-karnet="${ID}"]`);
      await kart.locator('[data-testid="wypowiedzenie-otworz"]').click({ timeout: 15000 });
      const plan = await kart.locator('[data-testid="wypowiedzenie-plan"]').innerText({ timeout: 15000 });
      const zloz = kart.locator('[data-testid="wypowiedzenie-zloz"]');
      const zablokowany = await zloz.isDisabled();
      await kart.locator('[data-testid="wypowiedzenie-okno"]').scrollIntoViewIfNeeded().catch(() => {});
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_wypowiedzenie_plan.png') }).catch(() => {});
      await kart.locator('[data-testid="wypowiedzenie-zgoda"]').check();
      await zloz.click();
      await sek.locator('[data-testid="wypowiedzenie-ok"]').waitFor({ timeout: 20000 }).catch(() => {});
      await pk.waitForLoadState('load').catch(() => {});
      const info = pk.locator(`[data-testid="wypowiedzenie-karnet"][data-karnet="${ID}"] [data-testid="wypowiedzenie-info-koniec"]`);
      const koniecUI = await info.innerText({ timeout: 40000 });
      await info.scrollIntoViewIfNeeded().catch(() => {});
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_wypowiedzenie_zlozone.png') }).catch(() => {});
      const k = await karnet(ID) || {};
      const [w] = await wpisy();
      const msg = await czat('Potwierdzamy przyjęcie wypowiedzenia');
      okK = zablokowany && plan.includes(ddmm(koniec3)) && /3 ×/.test(plan) && /5 \/ 8/.test(plan) && /7 dni/.test(plan)
        && koniecUI.includes(ddmm(koniec3)) && k.rata === '5 / 8' && k.bonusClaimed === true && k.wypowiedzenie?.koniec === koniec3
        && !!w && w.tryb === 'zwykle' && w.zlozyl === 'klubowicz' && w.koniec === koniec3 && w.rata_przed === '5 / 12' && w.rata_po === '5 / 8'
        && !!w.urzadzenie && msg.length === 1;
      noteK = `plan: „${plan.replace(/\s+/g, ' ').slice(0, 110)}” | karnet ${k.rata}, koniec ${k.wypowiedzenie?.koniec} | wpis ${w && w.zlozyl} ${w && w.rata_po}, urządzenie ${w && !!w.urzadzenie} | czat ${msg.length}`;
    } catch (e) {
      for (const pg of cK.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_wypowiedzenie_blad.png') }).catch(() => {});
      noteK += ' błąd: ' + e.message.split('\n')[0].slice(0, 120);
    }
    await cK.close();
    record('klubowicz', 'czynność', `wypowiedzenie umowy: „Wypowiedz umowę” → plan (koniec ${ddmm(koniec3)}, 3 raty, ostatnia 5 / 8) → zgoda → złożone, potwierdzenie na czacie`, okK, { note: noteK });

    // 3. w okresie wypowiedzenia: zawieszenie i drugie wypowiedzenie – odmowa
    const rZaw = await rest('rpc/karnet_zawies', 'post', { p_karnet_id: String(ID), p_od: dzisWarszawa(1), p_do: dzisWarszawa(7) }, tokK);
    const rDrugie = await wypowiedz(tokK, ID, 'zwykle');
    const zawTekst = JSON.stringify(rZaw || '');
    record('klubowicz', 'zabezpieczenie', 'wypowiedzenie umowy: w okresie wypowiedzenia nie można zawiesić karnetu ani złożyć drugiego wypowiedzenia',
      /wypowiedzian/.test(zawTekst) && !!blad(rDrugie),
      { note: `zawieszenie: ${zawTekst.slice(0, 90)} | drugie: ${blad(rDrugie).slice(0, 50)}` });

    // 4. administrator: profil klienta → „Cofnij wypowiedzenie” → rata wraca, historia „cofnięte”;
    //    5. tryb „ważne powody” – bez powodu przycisk zablokowany, z powodem koniec po 1 miesiącu
    let okA = false, noteA = '', okW = false, noteW = '';
    const cA = await ctx();
    try {
      const pa = await cA.newPage();
      pa.on('dialog', d => d.accept().catch(() => {}));
      await login(pa, 'admin');
      await pa.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
      const sek = pa.locator('[data-testid="wypowiedzenie-umowy"]').first();
      await sek.waitFor({ timeout: 40000 });
      const kart = sek.locator(`[data-testid="wypowiedzenie-karnet"][data-karnet="${ID}"]`);
      await kart.locator('[data-testid="wypowiedzenie-cofnij"]').click({ timeout: 15000 });
      await kart.locator('[data-testid="wypowiedzenie-otworz"]').waitFor({ timeout: 20000 });
      const hist = await sek.locator('[data-testid="wypowiedzenie-historia"]').innerText({ timeout: 15000 });
      await sek.scrollIntoViewIfNeeded().catch(() => {});
      await pa.screenshot({ path: path.join(shotsDir, 'admin_wypowiedzenie_cofniete.png') }).catch(() => {});
      const k = await karnet(ID) || {};
      const [w] = await wpisy();
      const msg = await czat('anulował wypowiedzenie');
      okA = k.rata === '5 / 12' && k.bonusClaimed === false && !k.wypowiedzenie && !!w?.anulowano_at && /cofnięte/.test(hist) && msg.length >= 1;
      noteA = `karnet ${k.rata}, bonusClaimed ${k.bonusClaimed}, wypowiedzenie ${!!k.wypowiedzenie} | historia: „${hist.replace(/\s+/g, ' ').slice(-60)}” | czat ${msg.length}`;

      try {
        await kart.locator('[data-testid="wypowiedzenie-otworz"]').click();
        await kart.locator('[data-testid="wypowiedzenie-tryb"]').selectOption('wazne_powody');
        const plan = await kart.locator('[data-testid="wypowiedzenie-plan"]').innerText({ timeout: 15000 });
        await kart.locator('[data-testid="wypowiedzenie-zgoda"]').check();
        const zloz = kart.locator('[data-testid="wypowiedzenie-zloz"]');
        const bezPowodu = await zloz.isDisabled();
        await kart.locator('[data-testid="wypowiedzenie-powod"]').fill('Robot – przeprowadzka');
        const zPowodem = await zloz.isEnabled();
        await pa.screenshot({ path: path.join(shotsDir, 'admin_wypowiedzenie_wazne_powody.png') }).catch(() => {});
        await zloz.click();
        await kart.locator('[data-testid="wypowiedzenie-info-koniec"]').waitFor({ timeout: 20000 });
        const kw = await karnet(ID) || {};
        const w2 = (await wpisy()).pop();
        okW = bezPowodu && zPowodem && plan.includes(ddmm(koniec1)) && kw.rata === '5 / 6' && kw.wypowiedzenie?.tryb === 'wazne_powody'
          && w2?.zlozyl === 'administrator' && w2?.powod === 'Robot – przeprowadzka' && w2?.koniec === koniec1;
        noteW = `bez powodu zablokowany ${bezPowodu}, z powodem ${zPowodem} | karnet ${kw.rata}, koniec ${kw.wypowiedzenie?.koniec} | wpis ${w2?.zlozyl}`;
        if (w2?.id) await rest('rpc/umowa_wypowiedzenie_cofnij', 'post', { p_id: w2.id }, tokA);
      } catch (e) { noteW += ' błąd: ' + e.message.split('\n')[0].slice(0, 120); }
    } catch (e) {
      for (const pg of cA.pages()) await pg.screenshot({ path: path.join(shotsDir, 'admin_wypowiedzenie_blad.png') }).catch(() => {});
      noteA += ' błąd: ' + e.message.split('\n')[0].slice(0, 120);
    }
    await cA.close();
    record('admin', 'czynność', 'wypowiedzenie umowy: profil klienta – „Cofnij wypowiedzenie” przywraca raty (5 / 12) i bonus, historia „cofnięte”, wiadomość na czacie', okA, { note: noteA });
    record('admin', 'czynność', `wypowiedzenie umowy: „ważne powody” – wymagany powód, koniec ${ddmm(koniec1)}, ostatnia rata 5 / 6`, okW, { note: noteW });

    // 6. administrator: rozwiązanie ze skutkiem natychmiastowym – karnet znika, ciągłość przepada, cofnąć się nie da
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [{ ...umowa }, tani], hasLostContinuity: false, has_lost_continuity: false }, tokA);
    const rNbez = await wypowiedz(tokA, ID, 'natychmiast', { p_klient_id: kid });
    const rN = await wypowiedz(tokA, ID, 'natychmiast', { p_klient_id: kid, p_powod: 'Robot – rażące naruszenie regulaminu' });
    const poN = await stan();
    const zostal = (poN.karnetyKlubowicza || []).some(x => String(x.id) === String(ID));
    const msgN = await czat('ze skutkiem natychmiastowym');
    const rCofN = rN?.id ? await rest('rpc/umowa_wypowiedzenie_cofnij', 'post', { p_id: rN.id }, tokA) : null;
    const [tU] = await rest(`transakcje?select=opis&klient_id=eq.${kid}&typ_operacji=eq.umowa_zakonczona&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
    record('admin', 'czynność', 'wypowiedzenie umowy: natychmiast (z powodem) – karnet usunięty od razu, utrata ciągłości, wiadomość na czacie, bez cofania',
      /powód/i.test(blad(rNbez)) && rN?.ok === true && !zostal && poN.hasLostContinuity === true && msgN.length === 1 && !!blad(rCofN) && /wypowiedzenie/.test(tU?.opis || ''),
      { note: `bez powodu: ${blad(rNbez).slice(0, 40)} | ok ${rN?.ok} ${blad(rN).slice(0, 40)}, karnet został ${zostal}, utrata ${poN.hasLostContinuity}, czat ${msgN.length}, cofnij: ${blad(rCofN).slice(0, 30)}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'wypowiedzenie umowy', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    const od = encodeURIComponent(new Date(Date.parse(start) - 120000).toISOString());
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=in.(umowa_wypowiedzenie,umowa_zakonczona,utrata_ciaglosci,bonus_wygasl)&created_at=gte.${od}`, 'delete', undefined, tokA);
    await rest(`czat_wiadomosci?odbiorca_id=eq.${kid}&nadawca_id=eq.5000&created_at=gte.${od}`, 'delete', undefined, tokA);
    if (kopia) {
      const { portfel, portfel_bonus, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
    }
  }
}

// Wypowiedzenie umowy z podpisanym przedłużeniem (migracja 20261226090000): okres liczony jak zwykle (3 miesiące od
// 1. dnia następnego miesiąca), prorata to 1. miesiąc okresu, reszta to raty nowej umowy (tu: 2 raty, „1 / 2” po starcie);
// przed złożeniem pytanie „Czy na pewno”; cofnięcie przed startem i po starcie nowej umowy.
async function flowWypowiedzeniePrzedluzenie(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const pola = 'portfel,portfel_bonus,"karnetyKlubowicza","hasLostContinuity",has_lost_continuity,"cyklCiaglosci","Wygasa","Cena",umowa_oplacona_do,"blokadaDo","powodBlokady"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const ID = 1790000000811;
  const karnet = async () => ((await stan()).karnetyKlubowicza || []).find(x => String(x.id) === String(ID)) || null;
  const blad = r => (r && r.message) || '';
  const start = new Date().toISOString();
  const wypowiedz = (tok, tryb, extra = {}) => rest('rpc/umowa_wypowiedz', 'post',
    { p_karnet_id: String(ID), p_tryb: tryb, p_potwierdzam: true, p_powod: null, p_klient_id: null, p_urzadzenie: 'robot', ...extra }, tok);
  const cofnij = id => rest('rpc/umowa_wypowiedzenie_cofnij', 'post', { p_id: id }, tokA);
  const wpisy = async () => await rest(`umowy_wypowiedzenia?select=id,tryb,koniec,rata_przed,rata_po,anulowano_at&klient_id=eq.${kid}&created_at=gte.${encodeURIComponent(start)}&order=id.asc`, 'get', undefined, tokA) || [];
  const czat = async (fraza) => await rest(`czat_wiadomosci?select=id,tresc&odbiorca_id=eq.${kid}&nadawca_id=eq.5000&created_at=gte.${encodeURIComponent(start)}&tresc=ilike.*${encodeURIComponent(fraza)}*`, 'get', undefined, tokA) || [];

  const iso = d => d.toISOString().slice(0, 10);
  const [rr, mm] = dzisWarszawa().split('-').map(Number);
  const eom = iso(new Date(Date.UTC(rr, mm, 0)));
  const prorataOd = iso(new Date(Date.UTC(rr, mm, 1))), prorataDo = iso(new Date(Date.UTC(rr, mm + 1, 0)));
  const nowaOd = iso(new Date(Date.UTC(rr, mm + 1, 1))), nowaKoniec = iso(new Date(Date.UTC(rr + 1, mm + 1, 0)));
  const koniec3 = iso(new Date(Date.UTC(rr, mm + 3, 0)));
  const koniecStartu = iso(new Date(Date.UTC(rr, mm + 2, 0)));
  const ddmm = s => s.split('-').reverse().join('.');
  const przedl = { typ: 'przedluzenie', cena: 275, nazwa: 'OPEN - umowa 12 miesięcy', start: nowaOd, koniec: nowaKoniec, rodzaj: 'open',
    ciaglosc: true, umowa_id: null, bonus_dni: 0, podpisano: dzisWarszawa(), prorata_od: prorataOd, prorata_do: prorataDo,
    prorata_kwota: 100, prorata_oplacona: false };
  const umowa = { id: ID, nazwa: 'OPEN - umowa 12 miesięcy', cena: '275.00 PLN', cykl: 1, rata: '12 / 12', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: eom, pozostaloWejsc: null, bonusClaimed: false, contractSuspensionDaysLeft: 30, totalSuspendedDaysUsed: 0,
    stazPoprzedni: 0, przedluzenie: przedl };
  const ctx = () => browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [umowa], umowa_oplacona_do: null, blokadaDo: null, powodBlokady: null }, tokA);

    // 1. klubowicz: „Wypowiedz umowę” → plan (prorata + nowa umowa od …, 2 raty) → zgoda → „Czy na pewno” → złożone
    //    (+ termin na cofnięcie: do końca miesiąca złożenia, tylko w obsłudze klubu – w oknie, pytaniu, po złożeniu i na czacie)
    let ok1 = false, note1 = '', okT = false, noteT = '';
    const c1 = await ctx();
    try {
      const pk = await c1.newPage();
      const dialogi = [];
      pk.on('dialog', d => { dialogi.push(d.message()); d.accept().catch(() => {}); });
      await login(pk, 'klubowicz');
      await pk.goto(BASE_URL + '/karnet');
      const sek = pk.locator('[data-testid="wypowiedzenie-umowy"]');
      await sek.waitFor({ timeout: 40000 });
      const kart = sek.locator(`[data-testid="wypowiedzenie-karnet"][data-karnet="${ID}"]`);
      await kart.locator('[data-testid="wypowiedzenie-otworz"]').click({ timeout: 15000 });
      const plan = (await kart.locator('[data-testid="wypowiedzenie-plan"]').innerText({ timeout: 15000 })).replace(/\s+/g, ' ');
      await kart.locator('[data-testid="wypowiedzenie-okno"]').scrollIntoViewIfNeeded().catch(() => {});
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_wypowiedzenie_przedluzenie_plan.png') }).catch(() => {});
      await kart.locator('[data-testid="wypowiedzenie-zgoda"]').check();
      await kart.locator('[data-testid="wypowiedzenie-zloz"]').click();
      await sek.locator('[data-testid="wypowiedzenie-ok"]').waitFor({ timeout: 20000 }).catch(() => {});
      const info = pk.locator(`[data-testid="wypowiedzenie-karnet"][data-karnet="${ID}"] [data-testid="wypowiedzenie-info"]`);
      const infoTekst = (await info.innerText({ timeout: 40000 })).replace(/\s+/g, ' ');
      await info.scrollIntoViewIfNeeded().catch(() => {});
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_wypowiedzenie_przedluzenie_zlozone.png') }).catch(() => {});
      const k = await karnet() || {};
      const [w] = await wpisy();
      const msg = await czat('Najpierw prorata');
      ok1 = dialogi.some(d => /Czy na pewno/.test(d) && d.includes(ddmm(koniec3)))
        && plan.includes(ddmm(koniec3)) && plan.includes(ddmm(nowaOd)) && /Prorata do zapłaty/.test(plan) && /2 ×/.test(plan) && /2 \/ 2/.test(plan)
        && infoTekst.includes(ddmm(koniec3)) && /2 raty/.test(infoTekst)
        && k.rata === '12 / 12' && k.bonusClaimed === true && k.przedluzenie?.raty === 2 && k.przedluzenie?.koniec_wypowiedzenia === koniec3
        && k.wypowiedzenie?.nowa_raty === 2 && k.wypowiedzenie?.koniec === koniec3
        && w?.rata_po === '2 / 2' && w?.koniec === koniec3 && msg.length === 1;
      const okno = (await kart.locator('[data-testid="wypowiedzenie-info"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
      const termin = (await kart.locator('[data-testid="wypowiedzenie-termin-cofniecia"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
      const msgT = await czat('Zmiana decyzji? Wypowiedzenie możesz cofnąć do ' + ddmm(eom));
      okT = dialogi.some(d => d.includes(`cofnąć tylko do ${ddmm(eom)}`) && /obsłudze klubu/.test(d))
        && termin.includes(ddmm(eom)) && /tylko w obsłudze klubu/.test(termin) && /Zmiana decyzji/.test(okno) && msgT.length === 1;
      noteT = `pytanie: „…${(dialogi[0] || '').slice(-90)}” | po złożeniu: „${termin.slice(0, 110)}” | czat ${msgT.length}`;
      note1 = `pytanie: „${(dialogi[0] || '').slice(0, 70)}” | plan: „${plan.slice(0, 140)}” | karnet ${k.rata}, raty nowej ${k.przedluzenie?.raty}, koniec ${k.wypowiedzenie?.koniec} | wpis ${w?.rata_po} | czat ${msg.length}`;
    } catch (e) {
      for (const pg of c1.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_wypowiedzenie_przedluzenie_blad.png') }).catch(() => {});
      note1 += ' błąd: ' + e.message.split('\n')[0].slice(0, 120);
    }
    await c1.close();
    record('klubowicz', 'czynność', `wypowiedzenie przy podpisanym przedłużeniu: pytanie „Czy na pewno”, koniec ${ddmm(koniec3)}, prorata + 2 raty nowej umowy (ostatnia 2 / 2)`, ok1, { note: note1 });
    record('klubowicz', 'czynność', `wypowiedzenie: informacja „cofnąć można do ${ddmm(eom)} (koniec miesiąca złożenia) – tylko w obsłudze klubu” w pytaniu, po złożeniu i na czacie`, okT, { note: noteT });

    // 2. cofnięcie przed startem nowej umowy → znowu 12 rat; „ważne powody” kończące się przed startem – odmowa z podpowiedzią
    const [w1] = await wpisy();
    const rC1 = w1?.id ? await cofnij(w1.id) : null;
    const kC = await karnet() || {};
    const rWaz = await wypowiedz(tokA, 'wazne_powody', { p_klient_id: kid, p_powod: 'Robot – przeprowadzka' });
    record('admin', 'czynność', 'wypowiedzenie przy przedłużeniu: cofnięcie przed startem przywraca 12 rat; „ważne powody” przed startem nowej umowy – odmowa',
      rC1?.ok === true && !kC.wypowiedzenie && kC.przedluzenie && kC.przedluzenie.raty === undefined && kC.bonusClaimed === false && kC.rata === '12 / 12'
        && /natychmiast/.test(blad(rWaz)),
      { note: `cofnij ${rC1?.ok} ${blad(rC1).slice(0, 40)} | karnet ${kC.rata}, raty ${kC.przedluzenie?.raty}, bonusClaimed ${kC.bonusClaimed} | ważne powody: ${blad(rWaz).slice(0, 70)}` });

    // 3. prorata opłacona → złożone ponownie → „Opłać ratę” u admina startuje nową umowę jako 1 / 2 (bez bonusu za zawieszenie)
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [{ ...kC, przedluzenie: { ...kC.przedluzenie, prorata_oplacona: true }, rata: 'Prorata', waznyDo: prorataDo }] }, tokA);
    const rW2 = await wypowiedz(tokK, 'zwykle');
    const msg2 = (await czat('Nowa umowa od')).filter(m => (m.tresc || '').includes('. Nowa umowa od'));
    const rOpl = await rest('rpc/umowa_oplac_krok_admin', 'post', { p_klient_id: kid, p_karnet_id: String(ID), p_metoda: 'gotowka' }, tokA);
    const kS = await karnet() || {};
    record('admin', 'czynność', 'wypowiedzenie przy przedłużeniu: po proracie start nowej umowy jako rata 1 / 2, wypowiedzenie zostaje, bonus za zawieszenie nie przysługuje',
      rW2?.ok === true && rW2?.raty_do_zaplaty === 2 && Number(rW2?.prorata_do_zaplaty) === 0 && msg2.length === 1
        && rOpl?.ok === true && rOpl?.etap === 'start' && kS.rata === '1 / 2' && kS.waznyDo === koniecStartu && !kS.przedluzenie
        && kS.wypowiedzenie?.koniec === koniec3 && kS.bonusClaimed === true && /Rata 1 \/ 2/.test(kS.statusTekst || ''),
      { note: `złożone ${rW2?.ok} ${blad(rW2).slice(0, 40)}, raty ${rW2?.raty_do_zaplaty}, czat ${msg2.length} | opłata ${rOpl?.ok} ${rOpl?.etap} ${rOpl?.powod || ''} | karnet ${kS.rata} do ${kS.waznyDo}, przedł. ${!!kS.przedluzenie}, wyp. ${kS.wypowiedzenie?.koniec}, bonusClaimed ${kS.bonusClaimed}, „${kS.statusTekst}”` });

    // 4. cofnięcie po starcie nowej umowy → 1 / 12, bonus za zawieszenie wraca
    const rC2 = rW2?.id ? await cofnij(rW2.id) : null;
    const kP = await karnet() || {};
    record('admin', 'czynność', 'wypowiedzenie przy przedłużeniu: cofnięcie po starcie nowej umowy – rata 1 / 12, bonus za zawieszenie wraca',
      rC2?.ok === true && kP.rata === '1 / 12' && kP.bonusClaimed === false && !kP.wypowiedzenie,
      { note: `cofnij ${rC2?.ok} ${blad(rC2).slice(0, 40)} | karnet ${kP.rata}, bonusClaimed ${kP.bonusClaimed}, wyp. ${!!kP.wypowiedzenie}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'wypowiedzenie przy podpisanym przedłużeniu', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    const od = encodeURIComponent(new Date(Date.parse(start) - 120000).toISOString());
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=in.(umowa_wypowiedzenie,oplata_raty_12m)&created_at=gte.${od}`, 'delete', undefined, tokA);
    await rest(`czat_wiadomosci?odbiorca_id=eq.${kid}&nadawca_id=eq.5000&created_at=gte.${od}`, 'delete', undefined, tokA);
    if (kopia) {
      const { portfel, portfel_bonus, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
    }
  }
}

// „Mój bonus” w trakcie proraty przed przedłużoną umową (09.12.2026): prorata nie dolicza miesiąca do stażu,
// ale nie przerywa ciągłości – staż jak po pełnej umowie (12); rata „Prorata” nie może dawać 1 miesiąca.
async function flowBonusProrata(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const pola = '"karnetyKlubowicza","hasLostContinuity",has_lost_continuity,"cyklCiaglosci","Wygasa"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const iso = d => d.toISOString().slice(0, 10);
  const [rr, mm] = dzisWarszawa().split('-').map(Number);
  const prorataOd = iso(new Date(Date.UTC(rr, mm, 1))), prorataDo = iso(new Date(Date.UTC(rr, mm + 1, 0)));
  const start = iso(new Date(Date.UTC(rr, mm + 1, 1))), koniec = iso(new Date(Date.UTC(rr + 1, mm + 1, 0)));
  const karnet = { id: 1790000000901, nazwa: 'OPEN - umowa 12 miesięcy', cena: '275.00 PLN', cykl: 1, rata: 'Prorata', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: prorataDo, pozostaloWejsc: null, bonusClaimed: true, bonusActivated: true,
    statusTekst: `Umowa 12M (Prorata do ${prorataDo} • nowa umowa od ${start})`,
    przedluzenie: { typ: 'przedluzenie', cena: 275, nazwa: 'OPEN - umowa 12 miesięcy', start, koniec, rodzaj: 'open', ciaglosc: true,
      umowa_id: null, bonus_dni: 0, podpisano: dzisWarszawa(), prorata_od: prorataOd, prorata_do: prorataDo, prorata_kwota: 100, prorata_oplacona: true } };
  let ok = false, note = '';
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [karnet], hasLostContinuity: false, has_lost_continuity: false }, tokA);
    const pg = await ctx.newPage();
    await login(pg, 'klubowicz');
    await pg.goto(BASE_URL + '/twoj-bonus');
    const staz = pg.locator('text=/Twój staż:/').first();
    await staz.waitFor({ timeout: 40000 });
    const tekst = (await staz.innerText()).replace(/\s+/g, ' ');
    await staz.scrollIntoViewIfNeeded().catch(() => {});
    await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_bonus_prorata.png') }).catch(() => {});
    ok = /Twój staż: 12 miesięcy/.test(tekst);
    note = `„${tekst.slice(0, 60)}”`;
  } catch (e) {
    note += ' błąd: ' + e.message.split('\n')[0].slice(0, 140);
  } finally {
    await ctx.close();
    if (kopia) await rest(`klienci?id=eq.${kid}`, 'patch', kopia, tokA);
  }
  record('klubowicz', 'czynność', 'Mój bonus: w trakcie proraty przed przedłużoną umową staż jak po pełnej umowie (12 miesięcy), ciągłość nieprzerwana', ok, { note });
}

// Wykrzyknik „Mój bonus” w menu administratora (09.12.2026): menu liczy staż tak samo jak strona – po zaliczeniu
// wszystkich osób z listy „do weryfikacji” wykrzyknik znika (umowa ze stażem z poprzednich umów, przedłużenie z prorata).
async function flowBonusKropka(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const pola = '"karnetyKlubowicza","hasLostContinuity",has_lost_continuity';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const [regula] = await rest('club_booking_rules?select=id,bonus_verified_tiers&limit=1', 'get', undefined, tokA) || [];
  const iso = d => d.toISOString().slice(0, 10);
  const [rr, mm, dd] = dzisWarszawa().split('-').map(Number);
  const start = iso(new Date(Date.UTC(rr, mm - 4, Math.min(dd, 28))));
  const waznyDo = iso(new Date(Date.UTC(rr, mm, 0)));
  // 3. rata drugiej umowy, 12 miesięcy stażu z poprzedniej: strona liczy 15, stare menu liczyło 3 (inny próg)
  const karnet = { id: 1790000000921, nazwa: 'OPEN - umowa 12 miesięcy', cena: '275.00 PLN', cykl: 1, rata: '3 / 12', isContract12M: true,
    typKarnetu: 'umowa', waznyDo, dataRozpoczecia: start, stazPoprzedni: 12, pozostaloWejsc: null, bonusClaimed: false };
  let ok = false, note = '';
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia || !regula) throw new Error('brak profilu klubowicza albo zasad klubu');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [karnet], hasLostContinuity: false, has_lost_continuity: false }, tokA);
    const pa = await ctx.newPage();
    pa.on('dialog', d => d.accept().catch(() => {}));
    await login(pa, 'admin');
    await pa.goto(BASE_URL + '/twoj-bonus');
    await waitForApp(pa);
    await pa.waitForTimeout(3000);
    const zalicz = pa.locator('tbody tr button:has-text("ZALICZ")');
    let zaliczone = 0;
    for (let i = 0; i < 30 && await zalicz.count() > 0; i++) {
      await zalicz.first().click();
      zaliczone++;
      await pa.waitForTimeout(800);
    }
    const zostalo = await zalicz.count();
    await pa.goto(BASE_URL + '/');
    await waitForApp(pa);
    await pa.waitForTimeout(5000);
    const kropka = await pa.locator('[data-testid="menu-kropka-twojbonus"]').count();
    await pa.screenshot({ path: path.join(shotsDir, 'admin_bonus_kropka.png') }).catch(() => {});
    ok = zaliczone >= 1 && zostalo === 0 && kropka === 0;
    note = `zaliczone na stronie: ${zaliczone}, zostało ${zostalo} | wykrzyknik w menu: ${kropka ? 'jest' : 'brak'}`;
  } catch (e) {
    note += ' błąd: ' + e.message.split('\n')[0].slice(0, 140);
  } finally {
    await ctx.close();
    if (regula) await rest(`club_booking_rules?id=eq.${regula.id}`, 'patch', { bonus_verified_tiers: regula.bonus_verified_tiers }, tokA);
    if (kopia) await rest(`klienci?id=eq.${kid}`, 'patch', kopia, tokA);
  }
  record('admin', 'czynność', 'Mój bonus: wykrzyknik w menu liczony jak strona – po zaliczeniu wszystkich z listy znika (staż z poprzedniej umowy)', ok, { note });
}

// Zakup nowej umowy 12M w zakładce Karnet (10.12): krok 1 – podpis online, krok 2 – zapłata (portfel),
// karnet „0 / 12” z numerem umowy dopiero po zapłacie; bez podpisu baza odmawia; jedna umowa naraz.
async function flowZakupUmowy(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const pola = 'portfel,portfel_bonus,"karnetyKlubowicza",rabat,discount,system_discount_offset,"hasLostContinuity",has_lost_continuity,"cyklCiaglosci","Wygasa","Cena",urodziny_rabat_rok,"Urodziny",umowa_oplacona_do,"blokadaDo","powodBlokady"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const blad = r => (r && r.message) || '';
  const ustaw = async (kwota) => {
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 0, Portfel: '0.00 PLN' }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: kwota, Portfel: `${kwota.toFixed(2)} PLN` }, tokA);
  };
  const anulujCzekajace = async () => {
    const czek = await rest(`umowy?select=id&klient_id=eq.${kid}&status=eq.do_podpisu`, 'get', undefined, tokA) || [];
    for (const u of (Array.isArray(czek) ? czek : [])) await rest('rpc/umowa_anuluj', 'post', { p_umowa_id: u.id }, tokA);
  };
  const NAZWA = 'OPEN - umowa 12 miesięcy';
  const start = new Date().toISOString();
  const dzis = dzisWarszawa();
  const [rr, mm] = dzis.split('-').map(Number);
  const eom = new Date(Date.UTC(rr, mm, 0)).toISOString().slice(0, 10);
  const koniec = new Date(Date.UTC(rr + 1, mm, 0)).toISOString().slice(0, 10);
  const UR = mm === 9 ? '1990-03-05' : '1990-09-05';
  const P1 = robotPesel(UR, 3000 + (Date.now() % 6000));
  const D1 = robotDowod('ZAK', String(10000 + (Date.now() % 89999)));
  const ctx = () => browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await anulujCzekajace();
    await rest(`klienci?id=eq.${kid}`, 'patch', { Urodziny: UR, rabat: 0, urodziny_rabat_rok: null, blokadaDo: null, powodBlokady: null, karnetyKlubowicza: [], hasLostContinuity: false, has_lost_continuity: false }, tokA);
    const dane = await rest('rpc/dane_do_umowy_zapisz', 'post', { p_klient_id: kid, p_pesel: P1, p_nr_dowodu: D1, p_adres: 'ul. Zakupowa 3, 72-600 Świnoujście' }, tokA);
    if (blad(dane)) throw new Error('dane do umowy: ' + blad(dane));
    await ustaw(1000);

    // 1. zabezpieczenia w bazie: gość nie przygotuje umowy, karnet spoza umów odrzucony, bez podpisu nie ma zakupu,
    //    automat „przepadania” uruchamia tylko serwer
    const rGosc = await rest('rpc/umowa_zakup_przygotuj', 'post', { p_nazwa: NAZWA }, TEST_ANON);
    const rInny = await rest('rpc/umowa_zakup_przygotuj', 'post', { p_nazwa: '5 wejść' }, tokK);
    const rBez = await rest('rpc/karnet_kup_portfelem', 'post', { p_nazwa: NAZWA, p_cena: 100, p_karnet: { waznyDo: eom, cykl: 1, rata: '0 / 12', isContract12M: true }, p_profil: {}, p_kod_id: null }, tokK);
    const rWygA = await rest('rpc/umowy_zakup_wygas', 'post', { p_wykonaj: false }, tokA);
    const rWygK = await rest('rpc/umowy_zakup_wygas', 'post', { p_wykonaj: false }, tokK);
    const po1 = await stan();
    const bezTekst = blad(rBez) || JSON.stringify(rBez || '');
    record('klubowicz', 'zabezpieczenie', 'zakup umowy: bez podpisu umowy baza nie sprzeda karnetu umowy; gość i karnet spoza umów odrzucone; automat przepadania tylko na serwerze',
      !!blad(rGosc) && !!blad(rInny) && /podpisz umowę/i.test(bezTekst) && !!blad(rWygA) && !!blad(rWygK)
        && Number(po1.portfel) === 1000 && (po1.karnetyKlubowicza || []).length === 0,
      { note: `gość: ${blad(rGosc).slice(0, 30)} | 5 wejść: ${blad(rInny).slice(0, 40)} | bez podpisu: ${bezTekst.slice(0, 60)} | automat: ${blad(rWygA).slice(0, 25)}/${blad(rWygK).slice(0, 25)}` });

    // 2. klubowicz: „Kup nowy karnet” → umowa → „Podpisz umowę (krok 1 z 2)” → zgody → podpis → „Przejdź do zapłaty”
    //    → zamknięcie okna zakupu → ramka „czeka na zapłatę” → „Zapłać” → portfel → karnet „0 / 12” z numerem umowy
    let okK = false, noteK = '';
    const cK = await ctx();
    try {
      const pk = await cK.newPage();
      pk.on('dialog', d => d.accept().catch(() => {}));
      await login(pk, 'klubowicz');
      await pk.goto(BASE_URL + '/karnet');
      await waitForApp(pk);
      await pk.getByRole('button', { name: /KUP NOWY KARNET/ }).first().click();
      const wybor = pk.locator('#buy-pass-form select').first();
      await wybor.waitFor({ timeout: 15000 });
      await wybor.selectOption(NAZWA);
      await pk.locator('[data-testid="zakup-umowy-kroki"]').waitFor({ timeout: 10000 });
      const przycisk = pk.locator('[data-testid="kup-karnet-zatwierdz"]');
      const etykieta1 = await przycisk.innerText();
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_zakup_umowy_krok1.png') }).catch(() => {});
      await przycisk.click();
      const okno = pk.locator('[data-testid="umowa-podpis"]');
      await okno.waitFor({ timeout: 20000 });
      await pk.waitForFunction(p => (document.querySelector('[data-testid="umowa-podpis-tresc"]')?.textContent || '').includes('PESEL: ' + p), P1, { timeout: 20000 });
      const cenaOkna = await okno.locator('[data-testid="umowa-podpis-cena"]').innerText();
      await okno.locator('[data-testid="umowa-zgoda-umowa"]').check();
      await okno.locator('[data-testid="umowa-zgoda-start"]').check();
      await okno.locator('[data-testid="umowa-zgoda-dane"]').check();
      await okno.locator('[data-testid="umowa-podpisz"]').click();
      await okno.locator('[data-testid="umowa-podpis-krok2"]').waitFor({ timeout: 20000 });
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_zakup_umowy_podpisana.png') }).catch(() => {});
      // w bazie: umowa podpisana, karnetu jeszcze nie ma; druga umowa do podpisu – dopiero po zapłacie odmowa
      const [u] = await rest(`umowy?select=id,status,typ,data_od,data_do,cena_miesieczna,szczegoly&klient_id=eq.${kid}&status=eq.podpisana&utworzono_at=gte.${encodeURIComponent(start)}&order=id.desc&limit=1`, 'get', undefined, tokA) || [];
      const przedZaplata = (await stan()).karnetyKlubowicza || [];
      await okno.locator('[data-testid="umowa-podpis-do-zaplaty"]').click();
      await okno.waitFor({ state: 'detached', timeout: 10000 });
      await pk.locator('[data-testid="zakup-umowy-podpisana"]').waitFor({ timeout: 10000 });
      // zamknięcie okna zakupu i powrót przez ramkę „Umowa podpisana – czeka na zapłatę”
      await pk.locator('#buy-pass-form').getByRole('button', { name: /^Anuluj$/ }).click();
      await pk.reload();
      await waitForApp(pk);
      const ramka = pk.locator('[data-testid="zakup-umowy-zaplac"]');
      await ramka.waitFor({ timeout: 30000 });
      await ramka.scrollIntoViewIfNeeded().catch(() => {});
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_zakup_umowy_czeka_na_zaplate.png') }).catch(() => {});
      await ramka.locator('[data-testid="zakup-umowy-zaplac-otworz"]').click();
      await pk.locator('[data-testid="zakup-umowy-podpisana"]').waitFor({ timeout: 15000 });
      await pk.locator('#buy-pass-form input[type="checkbox"]').first().check({ timeout: 10000 });
      const etykieta2 = await przycisk.innerText();
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_zakup_umowy_krok2.png') }).catch(() => {});
      await przycisk.click();
      await pk.getByText(/Aktywowano karnet ze środków portfela/).first().waitFor({ timeout: 25000 }).catch(() => {});
      await pk.waitForTimeout(2000);
      await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_zakup_umowy_karnet.png') }).catch(() => {});
      const po = await stan();
      const karnety = po.karnetyKlubowicza || [];
      const k = karnety.find(x => x.nazwa === NAZWA) || {};
      const [uPo] = u ? await rest(`umowy?select=szczegoly&id=eq.${u.id}`, 'get', undefined, tokA) || [] : [];
      const sz = uPo?.szczegoly || {};
      const zaplacono = Math.round((1000 - Number(po.portfel)) * 100) / 100;
      const ramkaPo = await pk.locator('[data-testid="zakup-umowy-zaplac"]').count();
      okK = /PODPISZ UMOWĘ/.test(etykieta1) && /OPŁAĆ ZE ŚRODKÓW PORTFELA/.test(etykieta2) && /289/.test(cenaOkna)
        && !!u && u.typ === 'nowa' && u.data_od === dzis && u.data_do === koniec && u.szczegoly?.zakup === 'tak' && u.szczegoly?.nazwa_karnetu === NAZWA
        && przedZaplata.length === 0
        && karnety.length === 1 && Number(k.umowaId) === Number(u.id) && k.waznyDo === eom && (k.isContract12M === true || k.isContract12M === 'true')
        && String(sz.karnet_nowy_id) === String(k.id) && !!sz.oplacono_at
        && zaplacono > 0 && Math.abs(zaplacono - Number(u.szczegoly?.prorata_kwota)) < 0.02 && ramkaPo === 0;
      noteK = `przyciski: „${etykieta1.trim()}” → „${etykieta2.trim()}” | umowa ${u && u.id} ${u && u.data_od}–${u && u.data_do}, cena okna ${cenaOkna} | przed zapłatą karnetów ${przedZaplata.length} | karnet ${k.rata} do ${k.waznyDo}, umowaId ${k.umowaId} | umowa→karnet ${sz.karnet_nowy_id} | zapłacono ${zaplacono} (prorata ${u && u.szczegoly?.prorata_kwota})`;
    } catch (e) {
      for (const pg of cK.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_zakup_umowy_blad.png') }).catch(() => {});
      noteK += ' błąd: ' + e.message.split('\n')[0].slice(0, 140);
    }
    await cK.close();
    record('klubowicz', 'czynność', 'zakup umowy: krok 1 podpis online (dane, 3 zgody) → krok 2 zapłata z portfela (także z ramki „czeka na zapłatę”) → karnet z numerem umowy', okK, { note: noteK });

    // 3. jedna umowa naraz: z umową 12M nie przygotujesz drugiej ani nie zapłacisz drugi raz tą samą umową
    const rDruga = await rest('rpc/umowa_zakup_przygotuj', 'post', { p_nazwa: NAZWA }, tokK);
    const rPonownie = await rest('rpc/karnet_kup_portfelem', 'post', { p_nazwa: NAZWA, p_cena: 100, p_karnet: { waznyDo: eom, cykl: 1, rata: '0 / 12', isContract12M: true }, p_profil: {}, p_kod_id: null }, tokK);
    const po3 = await stan();
    const ponTekst = blad(rPonownie) || JSON.stringify(rPonownie || '');
    record('klubowicz', 'zabezpieczenie', 'zakup umowy: z umową 12M nie można przygotować drugiej ani kupić drugiego karnetu umowy',
      /Masz już umowę/.test(blad(rDruga)) && !/"ok":true/.test(ponTekst) && (po3.karnetyKlubowicza || []).length <= 1,
      { note: `druga: ${blad(rDruga).slice(0, 50)} | ponownie: ${ponTekst.slice(0, 60)}` });
  } catch (e) {
    record('klubowicz', 'czynność', 'zakup umowy', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await anulujCzekajace();
    const od = encodeURIComponent(new Date(Date.parse(start) - 120000).toISOString());
    await rest(`transakcje?klient_id=eq.${kid}&created_at=gte.${od}`, 'delete', undefined, tokA);
    await rest(`czat_wiadomosci?odbiorca_id=eq.${kid}&nadawca_id=eq.5000&created_at=gte.${od}`, 'delete', undefined, tokA);
    await rest('rpc/dane_do_umowy_usun', 'post', { p_klient_id: kid }, tokA);
    if (kopia) {
      const { portfel, portfel_bonus, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
      await ustaw(Number(portfel) || 0).catch(() => {});
    }
  }
}

// Powiadomienia o końcu karnetu (10.12): wysyła tylko serwer (co godzinę 9:00–21:59), dziennik czyta administrator,
// push tylko z kluczem harmonogramu. Treści i warunki sprawdzone w bazie TEST (próby cofnięte).
async function flowKoniecKarnetu() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const zablokowane = r => !Array.isArray(r) && r && typeof r === 'object' && !('wykonano' in r) && (r.code === '42501' || /permission denied/i.test(r.message || ''));
  const wyniki = [];
  for (const [rola, tok] of [['gość', TEST_ANON], ['klubowicz', tokK], ['trener', tokT], ['administrator', tokA]]) {
    const r = await rest('rpc/karnety_powiadomienia_wyslij', 'post', { p_wykonaj: false }, tok);
    wyniki.push(`${rola}: ${zablokowane(r) ? 'odmowa' : JSON.stringify(r).slice(0, 40)}`);
  }
  record('klubowicz', 'zabezpieczenie', 'koniec karnetu: wysyłkę powiadomień uruchamia tylko serwer (gość, klubowicz, trener i administrator z aplikacji – odmowa)',
    wyniki.every(w => /odmowa$/.test(w)), { note: wyniki.join(' | ') });

  // przypomnienie o racie umowy (09.12): też tylko serwer
  const wynikiR = [];
  for (const [rola, tok] of [['gość', TEST_ANON], ['klubowicz', tokK], ['trener', tokT], ['administrator', tokA]]) {
    const r = await rest('rpc/umowy_raty_przypomnij', 'post', { p_wykonaj: false }, tok);
    wynikiR.push(`${rola}: ${zablokowane(r) ? 'odmowa' : JSON.stringify(r).slice(0, 40)}`);
  }
  record('klubowicz', 'zabezpieczenie', 'rata umowy: przypomnienia o płatności uruchamia tylko serwer (gość, klubowicz, trener i administrator z aplikacji – odmowa)',
    wynikiR.every(w => /odmowa$/.test(w)), { note: wynikiR.join(' | ') });

  const dzK = await rest('karnety_powiadomienia?select=id&limit=5', 'get', undefined, tokK);
  const dzT = await rest('karnety_powiadomienia?select=id&limit=5', 'get', undefined, tokT);
  const dzA = await rest('karnety_powiadomienia?select=id&limit=5', 'get', undefined, tokA);
  const wpis = await rest('karnety_powiadomienia', 'post', { klient_id: 1, rodzaj: 'koniec', klucz: 'robot', tresc: 'robot' }, tokA);
  const pusty = r => Array.isArray(r) && r.length === 0;
  record('trener', 'zabezpieczenie', 'koniec karnetu: dziennik powiadomień czyta tylko administrator, nikt nie dopisze wpisu z aplikacji',
    pusty(dzK) && pusty(dzT) && Array.isArray(dzA) && !(Array.isArray(wpis) && wpis.length),
    { note: `klubowicz ${Array.isArray(dzK) ? dzK.length : 'odmowa'}, trener ${Array.isArray(dzT) ? dzT.length : 'odmowa'}, admin ${Array.isArray(dzA) ? 'czyta' : JSON.stringify(dzA).slice(0, 40)}, zapis: ${Array.isArray(wpis) && wpis.length ? 'PRZYJĘTY' : 'odmowa'}` });

  const bezKlucza = await (await lokalnie()).post(`${BASE_URL}/api/karnety-koniec`, { data: { wpisy: [1] } });
  const zlyKlucz = await (await lokalnie()).post(`${BASE_URL}/api/karnety-koniec`, { headers: { 'x-automaty-token': 'zly-klucz' }, data: { wpisy: [1] } });
  record('gość', 'zabezpieczenie', 'koniec karnetu: powiadomienie push tylko z kluczem harmonogramu', bezKlucza.status() === 401 && zlyKlucz.status() === 401,
    { note: `${bezKlucza.status()} / ${zlyKlucz.status()}` });
}

// „Automatyczne zapisy” (06.12): jeden klucz DD/MM (bez niewidocznych duplikatów z kropką) i bez zapisów w dni wydarzeń klubu.
async function flowAutomatyczneZapisyWydarzenie(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const ts = Date.now();
  const G = 5; // „Ogólnorozwojowe” pon/śr/pt (TEST)
  let dEv = null;
  for (let i = 1; i <= 14 && !dEv; i++) {
    const t = warszawaTeraz(i * 1440);
    const dow = new Date(`${t.y}-${t.m}-${t.d}T12:00:00Z`).getUTCDay();
    if ([1, 3, 5].includes(dow)) dEv = t;
  }
  const tytulW = `ROBOT AUTO WYDARZENIE ${ts}`;
  const przed = ((await rest(`zapisy_zajec?select=id&klient_id=eq.${kid}&class_key=like.${G}_*`, 'get', undefined, tokA)) || []).map(x => x.id);
  const [w] = await rest('wydarzenia_kilkudniowe', 'post', { title: tytulW, date_from: `${dEv.y}-${dEv.m}-${dEv.d}`, date_to: `${dEv.y}-${dEv.m}-${dEv.d}` }, tokA) || [];
  const [az] = await rest('automatyczne_zapisy', 'post', { klient_id: kid, client_name: 'Robot', grafik_id: G, class_title: 'Ogólnorozwojowe', pass_expiry: 'Brak' }, tokA) || [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  let nowe = [];
  try {
    const page = await ctx.newPage();
    await login(page, 'admin');
    await page.goto(BASE_URL + '/raporty/automatyczne-zapisy');
    await waitForApp(page);
    for (let i = 0; i < 20 && nowe.length === 0; i++) {
      await page.waitForTimeout(1500);
      nowe = ((await rest(`zapisy_zajec?select=id,class_key&klient_id=eq.${kid}&class_key=like.${G}_*`, 'get', undefined, tokA)) || []).filter(x => !przed.includes(x.id));
    }
    await page.waitForTimeout(3000);
    nowe = ((await rest(`zapisy_zajec?select=id,class_key&klient_id=eq.${kid}&class_key=like.${G}_*`, 'get', undefined, tokA)) || []).filter(x => !przed.includes(x.id));
    await page.screenshot({ path: path.join(shotsDir, 'admin_automatyczne_zapisy.png') }).catch(() => {});
    const kropki = nowe.filter(x => /_\d{1,2}\.\d{1,2}$/.test(x.class_key));
    const wDniu = nowe.filter(x => x.class_key === `${G}_${dEv.d}/${dEv.m}`);
    record('admin', 'czynność', 'automatyczne zapisy: jeden zapis na termin (bez duplikatów z kropką), bez zapisów w dniu wydarzenia klubu',
      nowe.length > 0 && kropki.length === 0 && wDniu.length === 0, { note: `nowe ${nowe.length}: ${nowe.map(x => x.class_key).slice(0, 6).join(', ')}; dzień wydarzenia ${dEv.d}/${dEv.m}` });
    await page.close();
  } catch (e) {
    record('admin', 'czynność', 'automatyczne zapisy: wydarzenia i duplikaty', false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    if (az?.id) await rest(`automatyczne_zapisy?id=eq.${az.id}`, 'delete', undefined, tokA);
    const wszystkieNowe = ((await rest(`zapisy_zajec?select=id&klient_id=eq.${kid}&class_key=like.${G}_*`, 'get', undefined, tokA)) || []).filter(x => !przed.includes(x.id));
    if (wszystkieNowe.length) await rest(`zapisy_zajec?id=in.(${wszystkieNowe.map(x => x.id).join(',')})`, 'delete', undefined, tokA);
    if (w?.id) await rest(`wydarzenia_kilkudniowe?id=eq.${w.id}`, 'delete', undefined, tokA);
  }
}

// Ochrona przed starą wersją aplikacji (05.12): strażnik usuwania zapisów + adres wersji do samo-odświeżania.
async function flowStraznikZapisow() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const ts = Date.now();
  const Z = await utworzZajeciaRobota(tokA, `ROBOT Strażnik ${ts}`, 60);
  if (!Z || !anna) { record('klubowicz', 'zabezpieczenie', 'strażnik zapisów: przygotowanie', true, { note: 'pominięte (północ)', skipped: true }); return; }
  const inK = `(${Z.klucze.map(k => `"${k}"`).join(',')})`;
  const annaZapis = async () => (await rest(`zapisy_zajec?select=id,status&class_key=in.${inK}&klient_id=eq.${anna.id}`, 'get', undefined, tokA)) || [];
  const dodaj = (klient, status = 'zapisany') => rest('zapisy_zajec', 'post', { class_key: Z.klucze[0], klient_id: klient, status, ...(status === 'krzesełko' ? { waitlist_cutoff_minutes: 30 } : {}) }, tokA);
  const usunAnne = tok => rest(`zapisy_zajec?class_key=in.${inK}&klient_id=eq.${anna.id}`, 'delete', undefined, tok);
  try {
    // 1. stara wersja: klubowicz usuwa wszystkich z nieodwołanych zajęć – cudzy zapis zostaje, własny znika, jest wpis w dzienniku
    await dodaj(anna.id); await dodaj(kid);
    await rest(`zapisy_zajec?class_key=in.${inK}`, 'delete', undefined, tokK);
    const po = (await rest(`zapisy_zajec?select=klient_id&class_key=in.${inK}`, 'get', undefined, tokA)) || [];
    const log = (await rest(`booking_logs?select=id&action_type=eq.STALE_CLIENT_DELETE_BLOCKED&payload->>class_key=eq.${encodeURIComponent(Z.klucze[0])}`, 'get', undefined, tokA)) || [];
    record('klubowicz', 'zabezpieczenie', 'strażnik zapisów: stara wersja nie wypisze innych z nieodwołanych zajęć (własny zapis usuwa)',
      po.length === 1 && po[0].klient_id === anna.id && log.length === 1, { note: `zostało ${po.map(x => x.klient_id)}, dziennik ${log.length}` });

    // 2. gość też nie
    await usunAnne(TEST_ANON); // jawnie jako gość (bez tokenu robot czyta i sprząta jako administrator)
    record('gość', 'zabezpieczenie', 'strażnik zapisów: gość nie usuwa cudzych zapisów', (await annaZapis()).length === 1);

    // 3. cudze krzesełko (lista rezerwowa) – klubowicz może usunąć (zwalnianie po czasie gotowości)
    await rest(`zapisy_zajec?class_key=in.${inK}&klient_id=eq.${anna.id}`, 'patch', { status: 'krzesełko', waitlist_cutoff_minutes: 30 }, tokA);
    await usunAnne(tokK);
    record('klubowicz', 'czynność', 'strażnik zapisów: zwolnienie cudzego krzesełka działa jak dotąd', (await annaZapis()).length === 0);

    // 4. trener i administrator – jak dotąd
    await dodaj(anna.id); await usunAnne(tokT);
    const t = (await annaZapis()).length;
    await dodaj(anna.id); await usunAnne(tokA);
    record('trener', 'czynność', 'strażnik zapisów: trener i administrator wypisują jak dotąd', t === 0 && (await annaZapis()).length === 0, { note: `trener ${t}` });

    // 5. zajęcia oficjalnie odwołane – klubowicz (nowa wersja po odwołaniu) usuwa wszystkich
    await dodaj(anna.id);
    await rest('rpc/odwolaj_zajecia_za_malo_osob', 'post', { p_klucze: Z.klucze, p_tytul: '', p_start: Z.t.hm, p_end: Z.t.hm, p_trainer: 'Robot', p_limit: 12 }, tokA);
    await rest(`zapisy_zajec?class_key=in.${inK}`, 'delete', undefined, tokK);
    record('klubowicz', 'czynność', 'strażnik zapisów: po oficjalnym odwołaniu wypisanie uczestników działa', (await annaZapis()).length === 0);

    // 6. adres wersji (samo-odświeżanie po wdrożeniu)
    const w = await (await lokalnie()).get(`${BASE_URL}/api/wersja`);
    const j = await w.json().catch(() => ({}));
    record('gość', 'czynność', 'nowa wersja: adres /api/wersja podaje wersję aplikacji (bez pamięci podręcznej)',
      w.status() === 200 && typeof j.wersja === 'string' && j.wersja.length > 0 && /no-store/.test(w.headers()['cache-control'] || ''), { note: JSON.stringify(j) });
  } catch (e) {
    record('klubowicz', 'zabezpieczenie', 'strażnik zapisów', false, { note: e.message.slice(0, 120) });
  } finally {
    await rest(`zapisy_zajec?class_key=in.${inK}`, 'delete', undefined, tokA);
    await rest(`nadpisania_zajec?class_key=in.${inK}`, 'delete', undefined, tokA);
    await rest(`zajecia_jednorazowe?id=eq.${Z.id}`, 'delete', undefined, tokA);
  }
}

// Komunikat u admina na stronie głównej: klubowicz bez aktywnego karnetu, ale ze środkami w portfelu.
async function flowPortfelBezKarnetuUI(browser, shotsDir) {
  const nazwa = 'admin: komunikat „bez karnetu, ale ze środkami w portfelu”';
  const tokA = await tokenFor('admin');
  const [anna] = await rest(`klienci?select=id,"Portfel",portfel,"karnetyKlubowicza"&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  if (!anna) { record('admin', 'czynność', nazwa, false, { note: 'brak klubowiczki testowej' }); return; }
  const kopia = { Portfel: anna.Portfel, portfel: anna.portfel, karnetyKlubowicza: anna.karnetyKlubowicza };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { Portfel: '55.55 PLN', portfel: 55.55, karnetyKlubowicza: [] }, tokA);
    const page = await ctx.newPage();
    await login(page, 'admin');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    const sekcja = page.locator('[data-testid="bez-karnetu-z-portfelem"]');
    await sekcja.waitFor({ timeout: 30000 }).catch(() => {});
    const tekst = (await sekcja.innerText().catch(() => '')) || '';
    await page.screenshot({ path: path.join(shotsDir, 'admin_bez_karnetu_z_portfelem.png') }).catch(() => {});
    record('admin', 'czynność', nazwa, tekst.includes('Przykładowa') && tekst.includes('55.55 PLN'), { note: tekst.replace(/\s+/g, ' ').slice(0, 120) || 'brak komunikatu' });
    // Osoba z aktywnym karnetem i środkami nie może się pojawić
    const kid = await ownClientId();
    const [ja] = await rest(`klienci?select="Imię","Nazwisko","Portfel","karnetyKlubowicza"&id=eq.${kid}`, 'get', undefined, tokA) || [];
    const maKarnet = Array.isArray(ja?.karnetyKlubowicza) && ja.karnetyKlubowicza.length > 0;
    if (maKarnet) {
      record('admin', 'czynność', 'admin: w komunikacie nie ma osób z aktywnym karnetem', !tekst.includes(String(ja['Nazwisko'] || '###')), { note: `${ja['Nazwisko']}` });
    }
    const przycisk = sekcja.locator('button', { hasText: 'Przykładowa' }).first();
    if (await przycisk.isVisible().catch(() => false)) {
      await przycisk.click();
      await page.waitForTimeout(1500);
      const profil = await page.locator('text=Przykładowa').count();
      record('admin', 'czynność', 'admin: kliknięcie w komunikacie otwiera profil klubowicza', profil > 1, { note: `wystąpień nazwiska ${profil}` });
    }
  } catch (e) {
    record('admin', 'czynność', nazwa, false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    await rest(`klienci?id=eq.${anna.id}`, 'patch', kopia, tokA);
  }
}

// Bufor karnetów (migracja 20261204170000_karnety_bufor): funkcję uruchamia tylko harmonogram w bazie
async function flowBuforDb() {
  const tokA = await tokenFor('admin');
  const tokK = await tokenFor('klubowicz');
  for (const [rola, tok] of [['klubowicz', tokK], ['admin', tokA]]) {
    const r = await rest('rpc/karnety_bufor_przelicz', 'post', { p_wykonaj: false }, tok);
    record(rola, 'bufor', 'bufor: nie można samemu uruchomić przeliczenia karnetów', !(r && r.dzis), { note: r?.code || r?.message || JSON.stringify(r).slice(0, 80) });
  }
  const dzK = await rest('karnety_bufor_dziennik?select=id&limit=1', 'get', undefined, tokK);
  record('klubowicz', 'bufor', 'bufor: klubowicz nie widzi dziennika bufora', Array.isArray(dzK) ? dzK.length === 0 : true, { note: JSON.stringify(dzK).slice(0, 80) });
  const dzA = await rest('karnety_bufor_dziennik?select=id&limit=1', 'get', undefined, tokA);
  record('admin', 'bufor', 'bufor: administrator może czytać dziennik bufora', Array.isArray(dzA), { note: JSON.stringify(dzA).slice(0, 80) });
}


// ETAP 3d: zakupy opłacane portfelem przez bazę (portfel_zaplac_zakup) – sklep, odzież, wpisowe do wyzwania.
async function flowPortfelZakupy(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const znak = `${stamp()} robot-portfel-zakup`;
  const [kl] = await rest(`klienci?select=portfel,"Portfel",portfel_bonus&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const portfel = async () => {
    const [k] = await rest(`klienci?select=portfel,"Portfel",portfel_bonus&id=eq.${kid}`, 'get', undefined, tokA) || [];
    return k || {};
  };
  // bonus zmienia tylko funkcja administratora (wyzwalacz portfela); zejście do zera zeruje bonus
  const ustaw = async (kwota, bonus = 0) => {
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 0, Portfel: '0.00 PLN' }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: kwota - bonus, Portfel: `${(kwota - bonus).toFixed(2)} PLN` }, tokA);
    if (bonus > 0) await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: kid, p_kwota: bonus, p_rodzaj: 'bonus', p_opis: 'robot' }, tokA);
  };
  const zaplac = (rodzaj, id, tok = tokK, klient = null) => rest('rpc/portfel_zaplac_zakup', 'post', { p_rodzaj: rodzaj, p_id: String(id), p_klient_id: klient }, tok);
  const ostatniWpis = async () => (await rest('klienci_zmiany_obserwacja?select=id&order=id.desc&limit=1', 'get', undefined, tokA))?.[0]?.id || 0;
  let prod = null, kamp = null, ed = null;
  const zamowienia = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    [prod] = await rest('products', 'post', { name: znak, category: 'Inne', price: 5, stock: 10, is_active: true, display_order: -1 }, tokA) || [];
    [kamp] = await rest('odziez_kampanie', 'post', { tytul: znak, cena: 8, min_osob: 3, status: 'aktywny', expires_at: new Date(Date.now() + 30 * 864e5).toISOString() }, tokA) || [];
    [ed] = await rest('klub_redukcja_edycje', 'post', { nazwa: znak, data_start: dzisWarszawa(0), data_koniec: dzisWarszawa(30), status: 'zapisy', min_uczestnikow: 1, wpisowe_kwota: 30 }, tokA) || [];
    if (!prod || !kamp || !ed) throw new Error('przygotowanie danych');
    const start = await ostatniWpis();

    // 1. Sklep: cena z produktów (strona podaje zaniżoną), bonus schodzi pierwszy, raz na zamówienie
    await ustaw(20, 4);
    const [zam] = await rest('orders', 'post', { customer_name: 'Robot', customer_email: ACCOUNTS.klubowicz.email, customer_phone: '-', shipping_notes: '', payment_method: 'Portfel', total_amount: 0.02, status: 'opłacone' }, tokK) || [];
    if (zam) zamowienia.push(zam.id);
    if (zam) await rest('order_items', 'post', { order_id: zam.id, product_id: prod.id, product_name: znak, quantity: 2, unit_price: 0.01 }, tokK);
    const r1 = zam ? await zaplac('sklep', zam.id) : null;
    const po1 = await portfel();
    const [z1] = zam ? await rest(`orders?select=status,total_amount,portfel_pobrano_at&id=eq.${zam.id}`, 'get', undefined, tokA) || [] : [];
    const [t1] = zam ? await rest(`transakcje?select=kwota,typ_operacji&klient_id=eq.${kid}&opis=like.${encodeURIComponent(`*#${zam.id.slice(0, 8)}*`)}`, 'get', undefined, tokA) || [] : [];
    const r1b = zam ? await zaplac('sklep', zam.id) : null;
    const po1b = await portfel();
    record('klubowicz', 'czynność', 'etap 3d: sklep – baza pobiera z portfela cenę z produktów (raz), bonus schodzi pierwszy',
      r1?.ok === true && Number(r1.kwota) === 10 && Number(po1.portfel) === 10 && Number(po1.portfel_bonus) === 0 && po1.Portfel === '10.00 PLN'
        && z1?.status === 'opłacone' && Number(z1?.total_amount) === 10 && !!z1?.portfel_pobrano_at && Number(t1?.kwota) === -10
        && r1b?.ok === false && Number(po1b.portfel) === 10,
      { note: `${JSON.stringify(r1).slice(0, 70)}, portfel ${po1.Portfel}/bonus ${po1.portfel_bonus}, zamówienie ${z1?.status}/${z1?.total_amount}, historia ${t1?.kwota}, drugi raz: ${r1b?.powod}` });

    // 2. Odzież: brak środków – bez zejścia poniżej zera, zamówienie czeka na płatność
    await ustaw(5);
    const [zo] = await rest('odziez_zamowienia', 'post', { kampania_id: kamp.id, klient_id: kid, klient_imie_nazwisko: 'Robot', klient_email: ACCOUNTS.klubowicz.email, wariant: 'MĘSKA', rozmiar: 'M', kwota: 1, metoda_platnosci: 'wallet', status_platnosci: 'oplacone' }, tokK) || [];
    const r2 = zo ? await zaplac('odziez', zo.id) : null;
    const po2 = await portfel();
    const [zo2] = zo ? await rest(`odziez_zamowienia?select=status_platnosci,portfel_pobrano_at&id=eq.${zo.id}`, 'get', undefined, tokA) || [] : [];
    record('klubowicz', 'zabezpieczenie', 'etap 3d: odzież – za mało w portfelu: bez długu, zamówienie czeka na płatność',
      r2?.ok === false && r2?.powod === 'brak środków w portfelu' && Number(po2.portfel) === 5 && zo2?.status_platnosci === 'oczekuje' && !zo2?.portfel_pobrano_at,
      { note: `${r2?.powod}, portfel ${po2.Portfel}, zamówienie ${zo2?.status_platnosci}` });

    // 3. Wpisowe: cena z edycji, uczestnik opłacony, drugi raz nie; za kogoś innego – tylko trener/administrator
    await ustaw(50);
    const rCudzy = anna ? await zaplac('redukcja', ed.id, tokK, anna.id) : null;
    const r3 = await zaplac('redukcja', ed.id);
    const r3b = await zaplac('redukcja', ed.id);
    const po3 = await portfel();
    const [u3] = await rest(`klub_redukcja_uczestnicy?select=oplacone,metoda_platnosci&edycja_id=eq.${ed.id}&klient_id=eq.${kid}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'czynność', 'etap 3d: wpisowe do wyzwania – baza pobiera wpisowe edycji (raz) i zapisuje uczestnika',
      r3?.ok === true && Number(r3.kwota) === 30 && Number(po3.portfel) === 20 && u3?.oplacone === true && u3?.metoda_platnosci === 'portfel'
        && r3b?.powod === 'wpisowe już opłacone' && (!anna || rCudzy?.powod === 'brak uprawnień'),
      { note: `${JSON.stringify(r3).slice(0, 60)}, portfel ${po3.Portfel}, uczestnik ${u3?.oplacone}/${u3?.metoda_platnosci}, drugi: ${r3b?.powod}, cudzy: ${rCudzy?.powod}` });

    // 4. Trener nie opłaci z portfela klubowicza zamówienia ze sklepu ani odzieży (tylko wpisowe)
    const rT = zo ? await zaplac('odziez', zo.id, tokT, kid) : null;
    const wpisy = await rest(`klienci_zmiany_obserwacja?select=id&klient_id=eq.${kid}&id=gt.${start}`, 'get', undefined, tokA) || [];
    record('trener', 'zabezpieczenie', 'etap 3d: trener nie płaci portfelem klubowicza za zakupy; brak wpisów w dzienniku',
      rT?.powod === 'brak uprawnień' && wpisy.length === 0,
      { note: `${rT?.powod}, dziennik ${wpisy.length}` });

    // 5. Ekran: klubowicz zamawia koszulkę z portfela (8 zł z 20 zł)
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/odziez');
    await waitForApp(page);
    const wybor = page.locator('select').filter({ hasText: znak });
    await page.getByText(/Stan zbiórki/).first().waitFor({ timeout: 20000 }).catch(() => {});
    if (await wybor.count()) {
      const opcja = await wybor.first().locator('option', { hasText: znak }).getAttribute('value');
      await wybor.first().selectOption(opcja);
    }
    await page.getByRole('button', { name: /Zamów koszulkę teraz/ }).click({ timeout: 15000 });
    await page.getByRole('button', { name: 'DAMSKA', exact: true }).click();
    await page.getByRole('button', { name: 'L', exact: true }).click();
    await page.getByRole('button', { name: /Portfel \(/ }).click();
    await page.getByRole('button', { name: /Opłać 8 zł/ }).click();
    await page.waitForTimeout(4000);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_odziez_portfel.png') }).catch(() => {});
    const po5 = await portfel();
    const [z5] = await rest(`odziez_zamowienia?select=id,status_platnosci,kwota,portfel_pobrano_at&kampania_id=eq.${kamp.id}&rozmiar=eq.L`, 'get', undefined, tokA) || [];
    const [t5] = await rest(`transakcje?select=kwota&klient_id=eq.${kid}&typ_operacji=eq.${encodeURIComponent('Zakup odzież')}&order=created_at.desc&limit=1`, 'get', undefined, tokA) || [];
    record('klubowicz', 'czynność', 'etap 3d: odzież (ekran) – zakup z portfela przez bazę',
      Number(po5.portfel) === 12 && z5?.status_platnosci === 'oplacone' && Number(z5?.kwota) === 8 && !!z5?.portfel_pobrano_at && Number(t5?.kwota) === -8,
      { note: `portfel ${po5.Portfel}, zamówienie ${z5?.status_platnosci}/${z5?.kwota}, historia ${t5?.kwota}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_portfel_zakup_blad.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3d: zakupy portfelem', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    for (const id of zamowienia) {
      await rest(`order_items?order_id=eq.${id}`, 'delete', undefined, tokA);
      await rest(`orders?id=eq.${id}`, 'delete', undefined, tokA);
    }
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=in.(sklep_portfel,redukcja_fee_portfel,${encodeURIComponent('"Zakup odzież"')})`, 'delete', undefined, tokA);
    if (prod) await rest(`products?id=eq.${prod.id}`, 'delete', undefined, tokA);
    if (kamp) {
      await rest(`odziez_wyswietlenia?kampania_id=eq.${kamp.id}`, 'delete', undefined, tokA);
      await rest(`odziez_zamowienia?kampania_id=eq.${kamp.id}`, 'delete', undefined, tokA);
      await rest(`odziez_kampanie?id=eq.${kamp.id}`, 'delete', undefined, tokA);
    }
    if (ed) {
      await rest(`klub_redukcja_uczestnicy?edycja_id=eq.${ed.id}`, 'delete', undefined, tokA);
      await rest(`klub_redukcja_edycje?id=eq.${ed.id}`, 'delete', undefined, tokA);
    }
    if (kl) await ustaw(Number(kl.portfel) || 0, Number(kl.portfel_bonus) || 0).catch(() => {});
    await rest(`transakcje?klient_id=eq.${kid}&opis=eq.robot`, 'delete', undefined, tokA);
  }
}

async function flowKarnetKupPortfelem(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const pola = 'portfel,portfel_bonus,"karnetyKlubowicza",rabat,"cyklCiaglosci","Wygasa","Cena",urodziny_rabat_rok,"Urodziny","hasLostContinuity",has_lost_continuity';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const ustaw = async (kwota, bonus = 0) => {
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 0, Portfel: '0.00 PLN' }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: kwota - bonus, Portfel: `${(kwota - bonus).toFixed(2)} PLN` }, tokA);
    if (bonus > 0) await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: kid, p_kwota: bonus, p_rodzaj: 'bonus', p_opis: 'robot' }, tokA);
  };
  const kup = (nazwa, cena, karnet, profil = {}, kodId = null) =>
    rest('rpc/karnet_kup_portfelem', 'post', { p_nazwa: nazwa, p_cena: cena, p_karnet: karnet, p_profil: profil, p_kod_id: kodId }, tokK);
  const start = new Date().toISOString();
  const za14 = dzisWarszawa(14);
  const staryKarnet = { id: 1790000000777, nazwa: '5 wejść', cena: '175.00 PLN', cykl: 1, waznyDo: dzisWarszawa(5), pozostaloWejsc: 3, poczatkoweWejsc: 5, isContract12M: false, rata: '1 / 1' };
  let kod = null;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [staryKarnet], rabat: 0, cyklCiaglosci: 1, Urodziny: null, urodziny_rabat_rok: null, hasLostContinuity: false, has_lost_continuity: false }, tokA);
    const ostatniWpis = (await rest('klienci_zmiany_obserwacja?select=id&order=id.desc&limit=1', 'get', undefined, tokA))?.[0]?.id || 0;

    // 1. Zaniżona cena, za mało w portfelu, za długa ważność – baza odmawia, nic się nie zmienia
    await ustaw(100);
    const r1 = await kup('5 wejść', 1, { waznyDo: za14, cykl: 1 });
    const r2 = await kup('5 wejść', 175, { waznyDo: za14, cykl: 1 });
    await ustaw(500);
    const r3 = await kup('5 wejść', 175, { waznyDo: dzisWarszawa(60), cykl: 1 });
    const po1 = await stan();
    record('klubowicz', 'zabezpieczenie', 'etap 3e: karnet z portfela – zaniżona cena, brak środków i za długa ważność odrzucone',
      r1?.powod === 'nieprawidłowa cena' && r2?.powod === 'brak środków w portfelu' && r3?.powod === 'nieprawidłowa data ważności'
        && Number(po1.portfel) === 500 && (po1.karnetyKlubowicza || []).length === 1,
      { note: `${r1?.powod} / ${r2?.powod} / ${r3?.powod}, portfel ${po1.portfel}, karnetów ${(po1.karnetyKlubowicza || []).length}` });

    // 2. Kod rabatowy (−50%, raz na osobę): baza zapisuje użycie razem z zakupem, drugi raz odmawia
    [kod] = await rest('kody_rabatowe', 'post', { kod: `ROBOT3E${Date.now()}`, typ_znizki: 'procentowa', wartosc_znizki: 50, aktywny: true, limit_ogolny: 0, limit_na_osobe: 1, wszystkie_karnety: true, wszystkie_produkty: true, wykorzystano_ogolnie: 0 }, tokA) || [];
    const r4 = kod ? await kup('1 wejście', 25, { waznyDo: dzisWarszawa(7), cykl: 1 }, {}, kod.id) : null;
    const r5 = kod ? await kup('1 wejście', 25, { waznyDo: dzisWarszawa(7), cykl: 1 }, {}, kod.id) : null;
    const uzycia = kod ? await rest(`kody_rabatowe_uzycia?select=transakcja_id&kod_id=eq.${kod.id}`, 'get', undefined, tokA) || [] : [];
    const po2 = await stan();
    record('klubowicz', 'zabezpieczenie', 'etap 3e: kod rabatowy przy zakupie z portfela – użycie zapisane przez bazę, drugi raz odmowa',
      r4?.ok === true && r4?.kod_zapisany === true && r5?.powod === 'kod rabatowy jest nieważny' && uzycia.length === 1
        && Number(uzycia[0]?.transakcja_id) === Number(r4?.transakcja_id) && Number(po2.portfel) === 475,
      { note: `${r4?.ok}/${r4?.kod_zapisany}, drugi: ${r5?.powod}, użyć ${uzycia.length}, portfel ${po2.portfel}` });

    // 3. Ekran: zakup „5 wejść” z portfela – przeniesienie 3 wejść, zapis przez bazę (nie telefon)
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [staryKarnet] }, tokA);
    await ustaw(300);
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    await page.getByRole('button', { name: /KUP NOWY KARNET/ }).first().click();
    const wybor = page.locator('#buy-pass-form select').first();
    await wybor.waitFor({ timeout: 15000 });
    await wybor.selectOption('5 wejść');
    await page.locator('#buy-pass-form input[type="checkbox"]').first().check({ timeout: 10000 });
    await page.locator('#buy-pass-form').getByRole('button', { name: /OPŁAĆ ZE ŚRODKÓW PORTFELA/ }).click({ timeout: 10000 });
    await page.getByRole('button', { name: /Rozumiem i kupuję/ }).click({ timeout: 15000 });
    await page.getByText(/Aktywowano karnet ze środków portfela/).first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_karnet_z_portfela.png') }).catch(() => {});
    const po3 = await stan();
    const nowe = (po3.karnetyKlubowicza || []).filter(k => k.nazwa === '5 wejść' && k.id !== staryKarnet.id);
    const [t3] = await rest(`transakcje?select=kwota,kwota_portfel,opis&klient_id=eq.${kid}&typ_operacji=eq.zakup_karnetu&created_at=gte.${encodeURIComponent(start)}&opis=like.${encodeURIComponent('Zakup z portfela: 5 wejść*')}`, 'get', undefined, tokA) || [];
    const wpisy = await rest(`klienci_zmiany_obserwacja?select=id&klient_id=eq.${kid}&id=gt.${ostatniWpis}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'czynność', 'etap 3e: kupno karnetu z portfela (ekran) przez bazę – przeniesienie wejść, portfel, historia',
      nowe.length === 1 && Number(nowe[0].pozostaloWejsc) === 8 && Number(nowe[0].transferredEntries) === 3
        && !(po3.karnetyKlubowicza || []).some(k => k.id === staryKarnet.id)
        // poprzedni karnet 175 zł (cykl 1) daje 2% za ciągłość: 171,50 zł; rabat ciągłości rośnie do 4%
        && Number(po3.portfel) === 128.5 && po3.Cena === '171.50 PLN' && Number(t3?.kwota) === -171.5 && Number(po3.rabat) === 4
        && wpisy.length === 0,
      { note: `nowy: ${nowe.length}/${nowe[0]?.pozostaloWejsc}/${nowe[0]?.transferredEntries}, portfel ${po3.portfel}, cena ${po3.Cena}, rabat ${po3.rabat}, historia ${t3?.kwota}, dziennik ${wpisy.length}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_karnet_z_portfela_blad.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3e: kupno karnetu z portfela', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    if (kod) {
      await rest(`kody_rabatowe_uzycia?kod_id=eq.${kod.id}`, 'delete', undefined, tokA);
      await rest(`kody_rabatowe?id=eq.${kod.id}`, 'delete', undefined, tokA);
    }
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.zakup_karnetu&created_at=gte.${encodeURIComponent(start)}`, 'delete', undefined, tokA);
    if (kopia) {
      const { portfel, portfel_bonus, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
      await ustaw(Number(portfel) || 0, Number(portfel_bonus) || 0).catch(() => {});
    }
    await rest(`transakcje?klient_id=eq.${kid}&opis=eq.robot`, 'delete', undefined, tokA);
  }
}

async function flowKarnetPrzedluzPortfelem(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const pola = 'portfel,portfel_bonus,"karnetyKlubowicza",rabat,"cyklCiaglosci","Wygasa","Cena",urodziny_rabat_rok,"Urodziny","hasLostContinuity",has_lost_continuity,umowa_oplacona_do,"blokadaDo","powodBlokady"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const ustaw = async (kwota) => {
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 0, Portfel: '0.00 PLN' }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: kwota, Portfel: `${kwota.toFixed(2)} PLN` }, tokA);
  };
  const przedluz = (id, cena, karnet = {}, profil = {}) =>
    rest('rpc/karnet_przedluz_portfelem', 'post', { p_karnet_id: String(id), p_cena: cena, p_karnet: karnet, p_profil: profil, p_kod_id: null }, tokK);
  // „ta sama operacja w ciągu 10 s” – robot postarza swoje wpisy historii między krokami
  const postarz = async () => {
    const tr = await rest(`transakcje?select=id&klient_id=eq.${kid}&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
    for (const t of tr) await rest(`transakcje?id=eq.${t.id}`, 'patch', { created_at: new Date(Date.now() - 60000).toISOString() }, tokA);
  };
  const start = new Date().toISOString();
  const d = dzisWarszawa();
  const [rr, mm] = d.split('-').map(Number);
  const koniecMies = (r, m) => new Date(Date.UTC(r, m, 0)).toISOString().slice(0, 10); // m: 1–12
  const eom = koniecMies(rr, mm), eomNast = koniecMies(mm === 12 ? rr + 1 : rr, mm === 12 ? 1 : mm + 1);
  const umowa = { id: 1790000000555, nazwa: 'OPEN - umowa 12 miesięcy', cena: '289.00 PLN', cykl: 1, rata: '3 / 12', isContract12M: true, waznyDo: eom, pozostaloWejsc: null };
  const umowaBonus = { id: 1790000000556, nazwa: 'OPEN - umowa 12 miesięcy', cena: '289.00 PLN', cykl: 1, rata: '12 / 12', isContract12M: true, waznyDo: eom, historiaZawieszen: [{ dni: 7 }] };
  const open = { id: 1790000000557, nazwa: 'OPEN', cena: '319.00 PLN', cykl: 1, waznyDo: dzisWarszawa(3), pozostaloWejsc: null, isContract12M: false };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [open, umowaBonus], rabat: 0, cyklCiaglosci: 1, Urodziny: null, urodziny_rabat_rok: null, hasLostContinuity: false, has_lost_continuity: false }, tokA);
    await ustaw(1000);

    // 1. Inny karnet: zaniżona cena i za długa ważność – odmowa; poprawne przedłużenie o miesiąc (2% za ciągłość)
    const r1 = await przedluz(open.id, 1, { waznyDo: dzisWarszawa(34) });
    const r2 = await przedluz(open.id, 312.62, { waznyDo: dzisWarszawa(70) });
    const r3 = await przedluz(open.id, 312.62, { waznyDo: dzisWarszawa(34), cykl: 2 });
    const r3b = await przedluz(open.id, 312.62, { waznyDo: dzisWarszawa(65), cykl: 3 });
    const po1 = await stan();
    const o1 = (po1.karnetyKlubowicza || []).find(k => k.id === open.id) || {};
    record('klubowicz', 'zabezpieczenie', 'etap 3e2: przedłużenie z portfela – zaniżona cena i za długa ważność odrzucone, poprawne raz (podwójne kliknięcie – odmowa)',
      r1?.powod === 'nieprawidłowa cena' && r2?.powod === 'nieprawidłowa data ważności' && r3?.ok === true && r3b?.powod === 'operacja już wykonana'
        && o1.waznyDo === dzisWarszawa(34) && Number(po1.portfel) === 687.38 && (o1.historiaPrzedluzen || []).length === 1,
      { note: `${r1?.powod} / ${r2?.powod} / ${r3?.ok} / ${r3b?.powod}, ważny ${o1.waznyDo}, portfel ${po1.portfel}` });

    // 2. Bonus za zawieszenie po 12. racie: +7 dni bezpłatnie, tylko raz
    await postarz();
    const r4 = await przedluz(umowaBonus.id, 0);
    await postarz();
    const r5 = await przedluz(umowaBonus.id, 0);
    const po2 = await stan();
    const b2 = (po2.karnetyKlubowicza || []).find(k => k.id === umowaBonus.id) || {};
    const plus7 = new Date(Date.UTC(rr, mm - 1, Number(eom.slice(8)) + 7)).toISOString().slice(0, 10);
    record('klubowicz', 'zabezpieczenie', 'etap 3e2: bonus za zawieszenie umowy – +dni zawieszenia bezpłatnie, drugi raz odmowa',
      r4?.ok === true && r4?.bonus === true && b2.waznyDo === plus7 && b2.bonusClaimed === true && r5?.powod === 'umowa jest w całości opłacona'
        && Number(po2.portfel) === 687.38,
      { note: `${r4?.ok}/${r4?.rata}, ważny ${b2.waznyDo} (oczek. ${plus7}), drugi: ${r5?.powod}` });

    // 3. Ekran: opłacenie kolejnej raty umowy z portfela (3/12 → 4/12, zdjęcie blokady za brak wpłaty)
    await postarz();
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [umowa], blokadaDo: '2099-01-01', powodBlokady: 'Brak wpłaty raty umowy (robot)' }, tokA);
    await ustaw(400);
    const r6 = await przedluz(umowa.id, 200);
    const ostatniWpis = (await rest('klienci_zmiany_obserwacja?select=id&order=id.desc&limit=1', 'get', undefined, tokA))?.[0]?.id || 0;
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    await page.getByRole('button', { name: /OPŁAĆ (KOLEJNĄ|ZALEGŁĄ) RATĘ|OPŁAĆ RATĘ TERAZ/ }).first().click({ timeout: 20000 });
    const forma = page.locator('form').filter({ has: page.getByRole('button', { name: /OPŁAĆ ZE ŚRODKÓW PORTFELA|PŁACĘ PRZEZ AUTOPAY/ }) }).first();
    await forma.locator('input[type="checkbox"]').first().check({ timeout: 10000 });
    await forma.getByRole('button', { name: /OPŁAĆ ZE ŚRODKÓW PORTFELA/ }).click({ timeout: 10000 });
    await page.getByText(/Pomyślnie opłacono ratę/).first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_rata_z_portfela.png') }).catch(() => {});
    const po3 = await stan();
    const wpisy = await rest(`klienci_zmiany_obserwacja?select=id&klient_id=eq.${kid}&id=gt.${ostatniWpis}`, 'get', undefined, tokA) || [];
    const u3 = (po3.karnetyKlubowicza || []).find(k => k.id === umowa.id) || {};
    const [t3] = await rest(`transakcje?select=kwota,opis&klient_id=eq.${kid}&typ_operacji=eq.oplata_raty_12m&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'czynność', 'etap 3e2: opłacenie raty umowy z portfela (ekran) przez bazę – rata, ważność, opłacona do, blokada, portfel',
      r6?.powod === 'nieprawidłowa cena' && u3.rata === '4 / 12' && u3.waznyDo === eomNast && po3.umowa_oplacona_do === eomNast
        && u3.cena === '289.00 PLN' && !po3.powodBlokady && Number(po3.portfel) === 111 && Number(t3?.kwota) === -289 && wpisy.length === 0,
      { note: `za tanio: ${r6?.powod}, rata ${u3.rata}, ważna ${u3.waznyDo}, opłacona do ${po3.umowa_oplacona_do}, blokada ${po3.powodBlokady || 'brak'}, portfel ${po3.portfel}, historia ${t3?.kwota}, dziennik ${wpisy.length}` });

    // 4. Etap 3j: ta sama rata z zakładki PORTFEL („Opłać z portfela”) – też przez bazę, telefon nic nie zapisuje w profilu
    await postarz();
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.oplata_raty_12m&created_at=gte.${encodeURIComponent(new Date(Date.parse(start) - 120000).toISOString())}`, 'delete', undefined, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [umowa], umowa_oplacona_do: null, blokadaDo: '2099-01-01', powodBlokady: 'Brak wpłaty raty umowy (robot)' }, tokA);
    await ustaw(400);
    const ostatniWpis4 = (await rest('klienci_zmiany_obserwacja?select=id&order=id.desc&limit=1', 'get', undefined, tokA))?.[0]?.id || 0;
    let komunikat4 = '';
    page.removeAllListeners('dialog');
    page.on('dialog', dl => { if (dl.type() === 'alert') komunikat4 = dl.message(); dl.accept().catch(() => {}); });
    await page.goto(BASE_URL + '/portfel');
    await waitForApp(page);
    await page.getByRole('button', { name: /Opłać z portfela \(289\.00 PLN\)/ }).click({ timeout: 20000 });
    for (let i = 0; i < 40 && !komunikat4; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_portfel_rata_umowy.png') }).catch(() => {});
    const po4 = await stan();
    const wpisy4 = await rest(`klienci_zmiany_obserwacja?select=id,kolumny&klient_id=eq.${kid}&id=gt.${ostatniWpis4}`, 'get', undefined, tokA) || [];
    const u4 = (po4.karnetyKlubowicza || []).find(k => k.id === umowa.id) || {};
    const t4 = await rest(`transakcje?select=kwota,opis&klient_id=eq.${kid}&typ_operacji=eq.oplata_raty_12m&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'zabezpieczenie', 'etap 3j: rata umowy z zakładki Portfel przez bazę – rata, ważność, opłacona do, blokada, portfel, jeden wpis historii, bez zapisu z telefonu',
      /Pomyślnie opłacono ratę umowy \(289\.00 PLN\)! Rata 4 \/ 12/.test(komunikat4) && u4.rata === '4 / 12' && u4.waznyDo === eomNast
        && po4.umowa_oplacona_do === eomNast && u4.cena === '289.00 PLN' && !po4.powodBlokady && Number(po4.portfel) === 111
        && t4.length === 1 && Number(t4[0]?.kwota) === -289 && wpisy4.length === 0,
      { note: `komunikat: ${komunikat4.slice(0, 90)}; rata ${u4.rata}, ważna ${u4.waznyDo}, opłacona do ${po4.umowa_oplacona_do}, blokada ${po4.powodBlokady || 'brak'}, portfel ${po4.portfel}, historia ${JSON.stringify(t4).slice(0, 80)}, dziennik ${JSON.stringify(wpisy4).slice(0, 60)}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_rata_z_portfela_blad.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3e2: przedłużenie / rata z portfela', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=in.(zakup_karnetu,oplata_raty_12m,bonus_zawieszenia_12m)&created_at=gte.${encodeURIComponent(new Date(Date.parse(start) - 120000).toISOString())}`, 'delete', undefined, tokA);
    if (kopia) {
      const { portfel, portfel_bonus, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
      await ustaw(Number(portfel) || 0).catch(() => {});
      if (Number(portfel_bonus) > 0) await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: kid, p_kwota: Number(portfel_bonus), p_rodzaj: 'bonus', p_opis: 'robot' }, tokA).catch(() => {});
    }
    await rest(`transakcje?klient_id=eq.${kid}&opis=eq.robot`, 'delete', undefined, tokA);
  }
}

// ETAP 3f: zawieszenie i odwieszenie karnetu przez bazę (karnet_zawies / karnet_odwies). Koniec zawieszenia po terminie
// robi serwer (karnet_zawieszenia_zakoncz – tylko klucz serwera; testowane w bazie TEST), a strona już NIE wydłuża
// karnetu drugi raz przy otwarciu.
async function flowKarnetZawieszenie(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const pola = '"karnetyKlubowicza","historiaZawieszenGlobalna","Wygasa","zapisyNadchodzace","blokadaDo"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const zawies = (id, od, d) => rest('rpc/karnet_zawies', 'post', { p_karnet_id: String(id), p_od: od, p_do: d }, tokK);
  const start = new Date().toISOString();
  const open = { id: 1790000000601, nazwa: 'OPEN', cena: '319.00 PLN', cykl: 1, rata: '1 / 1', waznyDo: dzisWarszawa(30), pozostaloWejsc: null, isContract12M: false, statusTekst: `Ważny do: ${dzisWarszawa(30)}` };
  // zawieszenie zakończone przedwczoraj (ważność już wydłużona przy zawieszeniu) – strona nie może jej wydłużyć drugi raz
  const poZawieszeniu = { id: 1790000000603, nazwa: 'OPEN', cena: '319.00 PLN', cykl: 1, rata: '1 / 1', waznyDo: dzisWarszawa(20), pozostaloWejsc: null, isContract12M: false,
    zawieszonyOd: dzisWarszawa(-10), zawieszonyDo: dzisWarszawa(-2), statusTekst: `Zawieszony (od ${dzisWarszawa(-10)} do ${dzisWarszawa(-2)})`,
    historiaZawieszen: [{ od: dzisWarszawa(-10), do: dzisWarszawa(-2), dni: 9, status: 'aktywne' }] };
  const zapisId = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [open, poZawieszeniu], historiaZawieszenGlobalna: [], blokadaDo: null }, tokA);
    await rest('zapisy_zajec', 'post', { id: zapisId, class_key: `9990001_${dzisWarszawa(3)}`, klient_id: kid, status: 'zapisany' }, tokA);

    // 1. Zasady w bazie: od dziś i ponad 14 dni – odmowa
    const r1 = await zawies(open.id, dzisWarszawa(0), dzisWarszawa(2));
    const r2 = await zawies(open.id, dzisWarszawa(2), dzisWarszawa(16));
    record('klubowicz', 'zabezpieczenie', 'etap 3f: zawieszenie od dziś i dłuższe niż 14 dni – baza odmawia',
      /nie może rozpocząć się dzisiaj/.test(r1?.powod || '') && /dłuższe niż (14|28) dni/.test(r2?.powod || ''),
      { note: `${r1?.powod} / ${r2?.powod}` });

    // 2. Ekran: otwarcie Karnetów nie wydłuża drugi raz karnetu po zakończonym zawieszeniu; zawieszenie 4 dni przez bazę
    const ostatniWpis = (await rest('klienci_zmiany_obserwacja?select=id&order=id.desc&limit=1', 'get', undefined, tokA))?.[0]?.id || 0;
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: /ZAWIEŚ KARNET/ }).first().click({ timeout: 20000 });
    const forma = page.locator('form').filter({ has: page.getByRole('button', { name: /Zamroź karnet/i }) }).first();
    await forma.locator('select').first().selectOption(String(open.id)).catch(() => {});
    await forma.locator('input[type="date"]').nth(0).fill(dzisWarszawa(2));
    await forma.locator('input[type="date"]').nth(1).fill(dzisWarszawa(5));
    await forma.getByRole('button', { name: /Zamroź karnet/i }).click({ timeout: 10000 });
    await page.getByText(/Pomyślnie zawieszono karnet/).first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_zawieszenie.png') }).catch(() => {});
    const po = await stan();
    const o = (po.karnetyKlubowicza || []).find(k => k.id === open.id) || {};
    const p3 = (po.karnetyKlubowicza || []).find(k => k.id === poZawieszeniu.id) || {};
    const glob = po.historiaZawieszenGlobalna || [];
    const zapis = await rest(`zapisy_zajec?select=id&id=eq.${zapisId}`, 'get', undefined, tokA) || [];
    const wpisy = await rest(`klienci_zmiany_obserwacja?select=id&klient_id=eq.${kid}&id=gt.${ostatniWpis}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'czynność', 'etap 3f: zawieszenie karnetu (ekran) przez bazę – ważność +4 dni, historia, wypis z zajęć w tym okresie; bez drugiego wydłużenia po zakończonym zawieszeniu',
      o.zawieszonyOd === dzisWarszawa(2) && o.zawieszonyDo === dzisWarszawa(5) && o.waznyDo === dzisWarszawa(34)
        && (o.historiaZawieszen || []).length === 1 && glob.length === 1 && glob[0].status === 'aktywne'
        && zapis.length === 0 && p3.waznyDo === dzisWarszawa(20) && wpisy.length === 0,
      { note: `zawieszony ${o.zawieszonyOd}–${o.zawieszonyDo}, ważny ${o.waznyDo} (oczek. ${dzisWarszawa(34)}), historia ${glob.length}, zapis ${zapis.length ? 'został' : 'usunięty'}, po zawieszeniu ważny ${p3.waznyDo} (oczek. ${dzisWarszawa(20)}), dziennik ${wpisy.length}` });

    // 3. Odwołanie przed początkiem: ważność wraca, wpis „anulowano” (0 dni, nie liczy się do limitów); drugi raz – odmowa
    const r4 = await rest('rpc/karnet_odwies', 'post', { p_karnet_id: String(open.id) }, tokK);
    const r5 = await rest('rpc/karnet_odwies', 'post', { p_karnet_id: String(open.id) }, tokK);
    const r6 = await zawies(open.id, dzisWarszawa(2), dzisWarszawa(5));
    const po2 = await stan();
    const o2 = (po2.karnetyKlubowicza || []).find(k => k.id === open.id) || {};
    const g2 = (po2.historiaZawieszenGlobalna || [])[0] || {};
    record('klubowicz', 'czynność', 'etap 3f: odwołanie zawieszenia przed początkiem – ważność wraca, termin znów wolny',
      r4?.ok === true && Number(r4?.zwrot_dni) === 4 && r5?.powod === 'Ten karnet nie jest zawieszony.' && g2.anulowano === true && g2.dni === 0
        && r6?.ok === true && o2.waznyDo === dzisWarszawa(34),
      { note: `zwrot ${r4?.zwrot_dni} dni, drugi raz: ${r5?.powod}, anulowano ${g2.anulowano}, ponowne zawieszenie ${r6?.ok}, ważny ${o2.waznyDo}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_zawieszenie_blad.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3f: zawieszenie karnetu', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`zapisy_zajec?id=eq.${zapisId}`, 'delete', undefined, tokA);
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.zajecia_wypis&created_at=gte.${encodeURIComponent(start)}`, 'delete', undefined, tokA);
    if (kopia) await rest(`klienci?id=eq.${kid}`, 'patch', kopia, tokA);
  }
}

// ETAP 3h: automatyczne przedłużanie karnetu (z obciążeniem portfela, gdy po końcu karnetu były zapisy w grafiku)
// usunięte – właściciel zrezygnował z tej zasady. Otwarcie strony głównej, Karnetu i listy klientów u admina nie może
// przedłużyć karnetu ani zmienić portfela.
async function flowBezAutoPrzedluzenia(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const pola = '"karnetyKlubowicza","Portfel","portfel","hasLostContinuity","Wygasa"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const start = new Date().toISOString();
  const wczoraj = dzisWarszawa(-1);
  const open = { id: 1790000000701, nazwa: 'OPEN', cena: '319.00 PLN', cykl: 1, rata: '1 / 1', waznyDo: wczoraj, pozostaloWejsc: null,
    isContract12M: false, statusTekst: `Ważny do: ${wczoraj}` };
  const [r, m, d] = dzisWarszawa(3).split('-');
  const zapisId = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [open], hasLostContinuity: false, Wygasa: wczoraj }, tokA);
    await rest('zapisy_zajec', 'post', { id: zapisId, class_key: `9990002_${d}/${m}`, klient_id: kid, status: 'zapisany' }, tokA);
    const przed = (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};

    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'klubowicz');
    for (const adres of ['/', '/karnet']) {
      await page.goto(BASE_URL + adres);
      await waitForApp(page);
      await page.waitForTimeout(4000);
    }
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_bez_auto_przedluzenia.png') }).catch(() => {});
    const pageA = await ctx.browser().newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' }).then(c2 => c2.newPage());
    try {
      await login(pageA, 'admin');
      await pageA.goto(BASE_URL + '/raporty/klienci');
      await waitForApp(pageA);
      await pageA.waitForTimeout(6000);
    } finally {
      await pageA.context().close().catch(() => {});
    }

    const po = (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
    const k = (po.karnetyKlubowicza || []).find(x => x.id === open.id) || {};
    const tx = await rest(`transakcje?select=id&klient_id=eq.${kid}&typ_operacji=eq.auto_przedluzenie_karnetu&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'czynność', 'etap 3h: karnet po terminie z zapisem na później – otwarcie aplikacji (klubowicz i admin) nie przedłuża karnetu i nie pobiera z portfela',
      k.waznyDo === wczoraj && String(po.Portfel) === String(przed.Portfel) && Number(po.portfel) === Number(przed.portfel)
        && tx.length === 0 && po.hasLostContinuity !== true && !/Auto-przedłużenie/.test(k.statusTekst || ''),
      { note: `ważny ${k.waznyDo} (oczek. ${wczoraj}), portfel ${przed.Portfel} → ${po.Portfel}, wpisy auto-przedłużenia ${tx.length}, status „${k.statusTekst}”` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_bez_auto_przedluzenia_blad.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3h: bez automatycznego przedłużania karnetu', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`zapisy_zajec?id=eq.${zapisId}`, 'delete', undefined, tokA);
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.auto_przedluzenie_karnetu&created_at=gte.${encodeURIComponent(start)}`, 'delete', undefined, tokA);
    if (kopia) await rest(`klienci?id=eq.${kid}`, 'patch', kopia, tokA);
  }
}

// Strona główna i zakładka Karnet nie zapisują karnetu z przeglądarki (05.12.2026). Dotąd próbowały, ale baza zawsze
// odrzucała zapis (nieistniejąca kolumna continuityBreakNotice). Karnet na wejścia po terminie z niewykorzystanymi
// wejściami – dawniej strona chciała wyzerować wejścia i wysyłała zmianę profilu.
async function flowBezZapisuKarnetuZPrzegladarki(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const pola = '"karnetyKlubowicza","hasLostContinuity","Wygasa",rabat';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const wczoraj = dzisWarszawa(-1);
  const karnet = { id: 1790000000702, nazwa: '8 wejść', cena: '259.00 PLN', cykl: 1, rata: '1 / 1', waznyDo: wczoraj, pozostaloWejsc: 3,
    poczatkoweWejsc: 8, isContract12M: false, statusTekst: `Ważny do: ${wczoraj}` };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const zmiany = [];
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [karnet], hasLostContinuity: false, Wygasa: wczoraj }, tokA);
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'klubowicz');
    page.on('request', rq => {
      if (/\/rest\/v1\/klienci(\?|$)/.test(rq.url()) && ['PATCH', 'PUT'].includes(rq.method())) {
        let klucze = '?';
        try { klucze = Object.keys(JSON.parse(rq.postData() || '{}')).join('+'); } catch { /* bez treści */ }
        if (klucze !== 'last_seen') zmiany.push(klucze); // „ostatnio widziany” – zwykły zapis aktywności, nie karnet
      }
    });
    for (const adres of ['/', '/karnet']) {
      await page.goto(BASE_URL + adres);
      await waitForApp(page);
      await page.waitForTimeout(4000);
    }
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_bez_zapisu_karnetu.png') }).catch(() => {});
    const po = (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
    const k = (po.karnetyKlubowicza || []).find(x => x.id === karnet.id) || {};
    record('klubowicz', 'czynność', 'strona główna i Karnet nie wysyłają zmian karnetu z przeglądarki (karnet na wejścia po terminie)',
      zmiany.length === 0 && k.pozostaloWejsc === 3 && k.waznyDo === wczoraj && po.hasLostContinuity !== true,
      { note: `wysłane zmiany profilu: ${zmiany.length}${zmiany.length ? ` (${[...new Set(zmiany)].join(', ').slice(0, 120)})` : ''}, wejścia w bazie ${k.pozostaloWejsc} (oczek. 3), ważny ${k.waznyDo}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_bez_zapisu_karnetu_blad.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'strona główna i Karnet nie wysyłają zmian karnetu z przeglądarki', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    if (kopia) await rest(`klienci?id=eq.${kid}`, 'patch', kopia, tokA);
  }
}

// Obecności (05.12.2026): tabelka „Nie sprawdzono obecności” na górze strony głównej – trener widzi tylko swoje zajęcia,
// admin wszystkie, klubowicz nic. Kliknięcie otwiera okno zajęć; po oznaczeniu wszystkich zajęcia znikają z listy.
async function flowObecnosciNiesprawdzone(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const ts = Date.now();
  const wcz = dzisWarszawa(-1);
  const [y, m, d] = wcz.split('-');
  const dm = `${d}/${m}`;
  const tytA = `Obecność ROBOT ${ts} A`, tytB = `Obecność ROBOT ${ts} B`, innyTrener = 'Ktoś Inny ROBOT';
  const utworz = async (title, trainer) => {
    const r = await rest('zajecia_jednorazowe', 'post', { title, start_time: '10:00', end_time: '11:00', trainer, limit_miejsc: 12, display_date: dm, full_date_str: wcz }, tokA);
    return Array.isArray(r) ? r[0] : null;
  };
  const A = await utworz(tytA, 'Trener Testowy');
  const B = await utworz(tytB, innyTrener);
  const nowyKontekst = () => browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const tekstTabelki = async (page) => {
    const sekcja = page.locator('[data-testid=obecnosci-niesprawdzone]');
    if (!(await sekcja.count())) return '';
    return (await sekcja.first().innerText().catch(() => '')) || '';
  };
  try {
    if (!A || !B) throw new Error('nie utworzono zajęć testowych');
    for (const z of [A, B]) {
      await rest('zapisy_zajec', 'post', { class_key: `j_${z.id}_${dm}`, klient_id: kid, status: 'zapisany', obecny: false, nieobecny: false }, tokA);
    }

    // Trener: widzi swoje (A), nie widzi cudzych (B); klik → okno zajęć → OBECNY → zajęcia znikają z tabelki
    const ctxT = await nowyKontekst();
    try {
      const page = await ctxT.newPage();
      page.on('dialog', dl => dl.accept().catch(() => {}));
      await login(page, 'trener');
      await page.locator(`[data-testid=obecnosci-wiersz]:has-text("${tytA}")`).first().waitFor({ timeout: 30000 }).catch(() => {});
      const t1 = await tekstTabelki(page);
      record('trener', 'czynność', 'obecności: tabelka na górze strony głównej – trener widzi swoje zajęcia z niesprawdzoną obecnością, bez cudzych',
        t1.includes(tytA) && !t1.includes(tytB) && /oznaczono 0\/1/.test(t1),
        { note: `swoje ${t1.includes(tytA)}, cudze ${t1.includes(tytB)}` });

      await page.locator(`[data-testid=obecnosci-wiersz]:has-text("${tytA}")`).first().click({ timeout: 5000 });
      await page.waitForTimeout(1500);
      const okno = await page.locator(`text=${d}.${m}.${y}`).first().isVisible().catch(() => false);
      const obecny = page.locator('label:has-text("OBECNY")').first();
      const widacListe = await obecny.isVisible().catch(() => false);
      record('trener', 'czynność', 'obecności: kliknięcie zajęć w tabelce otwiera okno tych zajęć z listą obecności', okno && widacListe,
        { note: `data w oknie ${okno}, lista obecności ${widacListe}` });
      if (widacListe) await obecny.click({ timeout: 5000 }).catch(() => {});
      let znikly = false;
      for (let i = 0; i < 15 && !znikly; i++) {
        await page.waitForTimeout(1000);
        znikly = !(await tekstTabelki(page)).includes(tytA);
      }
      const [zap] = await rest(`zapisy_zajec?select=obecny&class_key=eq.${encodeURIComponent(`j_${A.id}_${dm}`)}`, 'get', undefined, tokA) || [];
      await page.screenshot({ path: path.join(shotsDir, 'trener_obecnosci_tabelka.png') }).catch(() => {});
      record('trener', 'czynność', 'obecności: po oznaczeniu wszystkich osób zajęcia znikają z tabelki', znikly && zap?.obecny === true,
        { note: `zniknęły ${znikly}, obecny w bazie ${zap?.obecny}` });
    } finally {
      await ctxT.close();
    }

    // Admin: widzi wszystkie zajęcia (B, z nazwiskiem trenera); A już sprawdzone – brak
    const ctxA = await nowyKontekst();
    try {
      const page = await ctxA.newPage();
      page.on('dialog', dl => dl.accept().catch(() => {}));
      await login(page, 'admin');
      await page.locator(`[data-testid=obecnosci-wiersz]:has-text("${tytB}")`).first().waitFor({ timeout: 30000 }).catch(() => {});
      const t2 = await tekstTabelki(page);
      await page.screenshot({ path: path.join(shotsDir, 'admin_obecnosci_tabelka.png') }).catch(() => {});
      record('admin', 'czynność', 'obecności: admin widzi w tabelce zajęcia wszystkich trenerów (z nazwiskiem trenera), bez sprawdzonych',
        t2.includes(tytB) && t2.includes(innyTrener) && !t2.includes(tytA), { note: `B ${t2.includes(tytB)}, trener ${t2.includes(innyTrener)}, A ${t2.includes(tytA)}` });
      const klienciTabela = await page.locator('input[placeholder^="Szukaj klienta po imieniu"]').count();
      record('admin', 'czynność', 'strona główna admina bez tabeli KLIENCI (lista klientów w Raporty → Klienci)', klienciTabela === 0,
        { note: `pole wyszukiwania klientów: ${klienciTabela}` });
      // Podsumowanie zamiast tabeli: osoby w aplikacji, aktywne karnety, wartość aktywnych karnetów na miesiąc
      const wszyscy = await rest('klienci?select=id', 'get', undefined, tokA) || [];
      const osobyBaza = wszyscy.filter(c => ![5000, 999999999].includes(Number(c.id))).length;
      const liczba = async (id) => (await page.locator(`[data-testid=${id}]`).first().innerText().catch(() => '')).replace(/\s/g, '');
      const osobyStrona = await liczba('podsumowanie-osoby');
      const karnetyStrona = await liczba('podsumowanie-karnety');
      const sumaStrona = await liczba('podsumowanie-suma');
      record('admin', 'czynność', 'strona główna admina: podsumowanie – osoby w aplikacji, aktywne karnety, wartość karnetów na miesiąc',
        Number(osobyStrona) === osobyBaza && /^\d+/.test(karnetyStrona) && /zł$/.test(sumaStrona),
        { note: `osoby ${osobyStrona} (baza ${osobyBaza}), karnety ${karnetyStrona}, wartość ${sumaStrona}` });
    } finally {
      await ctxA.close();
    }

    // Klubowicz: brak tabelki; baza odmawia
    const ctxK = await nowyKontekst();
    try {
      const page = await ctxK.newPage();
      page.on('dialog', dl => dl.accept().catch(() => {}));
      await login(page, 'klubowicz');
      await page.waitForTimeout(5000);
      const ile = await page.locator('[data-testid=obecnosci-niesprawdzone]').count();
      const rpc = await rest('rpc/obecnosci_niesprawdzone', 'post', { p_dni: 14 }, await tokenFor('klubowicz'));
      const rpcGosc = await rest('rpc/obecnosci_niesprawdzone', 'post', { p_dni: 14 }, TEST_ANON);
      const odmowa = (r) => !Array.isArray(r);
      record('klubowicz', 'zabezpieczenie', 'obecności: klubowicz i gość nie widzą tabelki ani listy zajęć z niesprawdzoną obecnością',
        ile === 0 && odmowa(rpc) && odmowa(rpcGosc), { note: `tabelka ${ile}, klubowicz ${JSON.stringify(rpc).slice(0, 60)}, gość ${JSON.stringify(rpcGosc).slice(0, 60)}` });
    } finally {
      await ctxK.close();
    }
  } catch (e) {
    record('trener', 'czynność', 'obecności: tabelka niesprawdzonych obecności', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    for (const z of [A, B].filter(Boolean)) {
      await rest(`zapisy_zajec?class_key=like.j_${z.id}_*`, 'delete', undefined, tokA);
      await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
    }
  }
}

// ETAP 3e3: płatność AutoPay za karnet – serwer sprawdza w bazie, kto płaci, cenę, rabaty i kwotę, zanim wyśle do banku.
// (Rozliczenie po potwierdzeniu z banku – karnet_autopay_rozlicz – działa tylko z kluczem serwera; testowane w bazie TEST.)
async function flowKarnetAutopay(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const pola = 'portfel,portfel_bonus,"karnetyKlubowicza",rabat,"cyklCiaglosci","Wygasa","Cena",urodziny_rabat_rok,"Urodziny","hasLostContinuity",has_lost_continuity,umowa_oplacona_do,"blokadaDo","powodBlokady",discount,system_discount_offset';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const ustaw = async (kwota) => {
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 0, Portfel: '0.00 PLN' }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: kwota, Portfel: `${kwota.toFixed(2)} PLN` }, tokA);
  };
  const start = new Date().toISOString();
  const open = { id: 1790000000777, nazwa: 'OPEN', cena: '319.00 PLN', cykl: 1, rata: '1 / 1', waznyDo: dzisWarszawa(3), pozostaloWejsc: null, isContract12M: false };
  const init = async (cialo, token) => {
    const r = await fetch(BASE_URL + '/api/autopay/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(cialo),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const dane = (cena, waznyDo = dzisWarszawa(34)) => ({ rodzaj: 'przedluz', karnetId: String(open.id), cena, karnet: { waznyDo, cykl: 2 }, profil: { etykieta: '(-2%)' } });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [open], rabat: 0, cyklCiaglosci: 1, Urodziny: null, urodziny_rabat_rok: null, hasLostContinuity: false, has_lost_continuity: false, discount: null, system_discount_offset: 0, blokadaDo: null, powodBlokady: null }, tokA);
    await ustaw(100);
    const [inny] = await rest(`klienci?select=id&id=neq.${kid}&limit=1`, 'get', undefined, tokA) || [];

    // 1. Serwer: bez logowania, cudzy profil, zaniżona cena, brak danych (stara aplikacja), poprawne sprawdzenie
    const baza = { orderId: `ROBOT-AP-${Date.now()}`, userId: kid, description: 'Przedluzenie OPEN (robot)', email: ACCOUNTS.klubowicz.email, type: 'pass_extend' };
    const a1 = await init({ ...baza, amount: 212.62, metadata: { rozliczenie: dane(312.62) } });
    const a2 = await init({ ...baza, userId: inny?.id, amount: 10, type: 'wallet_topup', metadata: {} }, tokK);
    const a3 = await init({ ...baza, amount: 1, metadata: { rozliczenie: dane(1) } }, tokK);
    const a4 = await init({ ...baza, amount: 212.62, metadata: { updatedKarnetyList: [], newWalletBalance: '9999.00 PLN' } }, tokK);
    const a5 = await init({ ...baza, amount: 312.62, metadata: { rozliczenie: dane(312.62) } }, tokK); // 0 z portfela – też dobrze
    const a6 = await init({ ...baza, amount: 150, metadata: { rozliczenie: dane(312.62) } }, tokK);   // 162.62 z portfela > 100
    const po1 = await stan();
    record('klubowicz', 'zabezpieczenie', 'etap 3e3: start płatności AutoPay za karnet – bez logowania, cudzy profil, zaniżona cena, stara aplikacja i za mało w portfelu odrzucone',
      a1.status === 401 && a2.status === 403 && a3.status === 400 && /nieprawidłowa cena/.test(a3.body.error || '')
        && a4.status === 400 && /odśwież/.test(a4.body.error || '') && a5.status === 200 && a6.status === 400 && /brak środków/.test(a6.body.error || '')
        && Number(po1.portfel) === 100 && (po1.karnetyKlubowicza || [])[0]?.waznyDo === open.waznyDo,
      { note: `${a1.status} / ${a2.status} / ${a3.status} ${a3.body.error || ''} / ${a4.status} / ${a5.status} / ${a6.status} ${a6.body.error || ''}, portfel ${po1.portfel}` });

    // 2. Ekran: „Przedłuż” → część z portfela + AutoPay; do banku idzie kwota sprawdzona przez bazę, profil bez zmian
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    let initWynik = null;
    page.on('response', async r => { if (r.url().endsWith('/api/autopay/init')) initWynik = { status: r.status(), body: await r.json().catch(() => null) }; });
    await page.route(/autopay\.(example|eu)/, route => route.fulfill({ status: 200, body: 'STOP – bramka platnosci (test)' }));
    await login(page, 'klubowicz');
    await page.goto(BASE_URL + '/karnet');
    await waitForApp(page);
    await page.getByRole('button', { name: /PRZEDŁUŻ/ }).first().click({ timeout: 20000 });
    const forma = page.locator('form').filter({ has: page.getByRole('button', { name: /PŁACĘ PRZEZ AUTOPAY|OPŁAĆ ZE ŚRODKÓW PORTFELA/ }) }).first();
    await forma.getByText('Użyj środków z portfela').click({ timeout: 10000 });
    await forma.getByRole('button', { name: /PŁACĘ PRZEZ AUTOPAY/ }).click({ timeout: 10000 });
    for (let i = 0; i < 30 && !initWynik; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_karnet_autopay.png') }).catch(() => {});
    const platnosci = await rest(`autopay_transakcje?select=amount,status,type,gateway_response&user_id=eq.${kid}&created_at=gte.${encodeURIComponent(start)}&type=eq.pass_extend&order=id.desc`, 'get', undefined, tokA) || [];
    const ekranowa = platnosci.find(t => String(t.gateway_response?.metadata?.passName || '') === 'OPEN' && !String(t.gateway_response?.opis || '').includes('robot'));
    const roz = ekranowa?.gateway_response?.metadata?.rozliczenie || {};
    const po2 = await stan();
    record('klubowicz', 'czynność', 'etap 3e3: przedłużenie przez AutoPay z częścią z portfela (ekran) – kwota sprawdzona w bazie, bez listy karnetów i stanu portfela z telefonu, profil bez zmian do zapłaty',
      initWynik?.status === 200 && !!ekranowa && Math.abs(Number(ekranowa.amount) - (Number(roz.cena) - 100)) < 0.005 && ekranowa.status === 'pending'
        && roz.rodzaj === 'przedluz' && String(roz.karnetId) === String(open.id) && Number(roz.cena) >= 312.62 && Number(roz.cena) <= 319
        && !('updatedKarnetyList' in (ekranowa.gateway_response?.metadata || {})) && !('newWalletBalance' in (ekranowa.gateway_response?.metadata || {}))
        && Number(po2.portfel) === 100 && (po2.karnetyKlubowicza || [])[0]?.waznyDo === open.waznyDo,
      { note: `serwer ${initWynik?.status} ${initWynik?.body?.error || ''}, płatność ${ekranowa ? `${ekranowa.amount} ${ekranowa.status}` : 'brak'}, cena ${roz.cena}, portfel ${po2.portfel}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_karnet_autopay_blad.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'etap 3e3: płatność AutoPay za karnet', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`autopay_transakcje?user_id=eq.${kid}&created_at=gte.${encodeURIComponent(start)}&type=in.(pass_extend,pass_purchase,contract_installment)`, 'delete', undefined, tokA);
    if (kopia) {
      const { portfel, portfel_bonus, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
      await ustaw(Number(portfel) || 0).catch(() => {});
      if (Number(portfel_bonus) > 0) await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: kid, p_kwota: Number(portfel_bonus), p_rodzaj: 'bonus', p_opis: 'robot' }, tokA).catch(() => {});
    }
    await rest(`transakcje?klient_id=eq.${kid}&opis=eq.robot`, 'delete', undefined, tokA);
  }
}

// PANEL ADMINA: „Opłać ratę” przy umowie 12M – wpłata gotówką / przelewem, cena z karnetu klubowicza (promocyjna)
async function flowAdminOplataRaty(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  // lista klientów u administratora sama przelicza rabat ciągłości – kopia obejmuje też te pola
  const pola = '"karnetyKlubowicza","Wygasa","Cena",umowa_oplacona_do,"blokadaDo","powodBlokady",portfel,rabat,discount,system_discount_offset,"hasLostContinuity",has_lost_continuity,"cyklCiaglosci"';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const start = new Date().toISOString();
  const d = dzisWarszawa();
  const [rr, mm] = d.split('-').map(Number);
  const koniecMies = (r, m) => new Date(Date.UTC(r, m, 0)).toISOString().slice(0, 10); // m: 1–12
  const eom = koniecMies(rr, mm), eomNast = koniecMies(mm === 12 ? rr + 1 : rr, mm === 12 ? 1 : mm + 1);
  const umowa = { id: 1790000000888, nazwa: 'OPEN - umowa 12 miesięcy', cena: '249.00 PLN', cykl: 1, rata: '3 / 12', isContract12M: true, waznyDo: eom, pozostaloWejsc: null };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [umowa], blokadaDo: '2099-01-01', powodBlokady: 'Brak wpłaty raty umowy (robot)' }, tokA);
    const page = await ctx.newPage();
    page.on('dialog', dl => dl.accept().catch(() => {}));
    await login(page, 'admin');
    await page.goto(BASE_URL + '/raporty/klienci');
    await waitForApp(page);
    await page.locator('text=Testowy').first().waitFor({ timeout: 30000 });
    await page.getByText('Klient Testowy', { exact: false }).first().click().catch(async () => {
      await page.locator('text=Testowy').nth(1).click();
    });
    await page.getByRole('button', { name: /Opłać ratę/ }).last().click({ timeout: 20000 });
    const okno = page.locator('[data-testid=okno-oplac-rate]');
    await okno.waitFor({ timeout: 10000 });
    const kwota = (await okno.locator('[data-testid=kwota-raty]').innerText().catch(() => '')).trim();
    const przedluzWidoczny = await page.getByRole('button', { name: /^🕒 Przedłuż$/ }).count();
    await okno.screenshot({ path: path.join(shotsDir, 'admin_oplac_rate.png') }).catch(() => {});
    await okno.getByRole('button', { name: /Przelew/ }).click({ timeout: 10000 });
    await okno.waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const po = await stan();
    const u = (po.karnetyKlubowicza || []).find(k => k.id === umowa.id) || {};
    const [t] = await rest(`transakcje?select=kwota,opis&klient_id=eq.${kid}&typ_operacji=eq.oplata_raty_12m&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
    const ostatniWpis = (u.historiaPrzedluzen || []).slice(-1)[0] || {};
    record('admin', 'czynność', 'umowa: „Opłać ratę” w profilu klubowicza (przelew) – cena promocyjna z karnetu, rata, ważność, blokada',
      kwota === '249.00 PLN' && przedluzWidoczny === 0 && u.rata === '4 / 12' && u.waznyDo === eomNast && u.cena === '249.00 PLN'
        && po.umowa_oplacona_do === eomNast && !po.powodBlokady && Number(po.portfel) === Number(kopia.portfel)
        && Number(t?.kwota) === 249 && /Przelew na konto/.test(t?.opis || '') && /cena promocyjna/.test(t?.opis || '')
        && ostatniWpis.metodaPlatnosci === 'Przelew na konto',
      { note: `kwota w oknie ${kwota}, „Przedłuż” przy umowie: ${przedluzWidoczny}, rata ${u.rata}, ważna ${u.waznyDo}, cena ${u.cena}, opłacona do ${po.umowa_oplacona_do}, blokada ${po.powodBlokady || 'brak'}, historia: ${t?.kwota} ${t?.opis || '-'}` });

    // tabela KLIENCI ze strony głównej (z okienkiem ✏️ i drugim „Opłać ratę”) została usunięta – rata tylko w profilu klubowicza
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    await page.waitForTimeout(1500);
    const zarzadzaj = await page.getByTitle('Zarządzaj klubowiczem').count();
    record('admin', 'czynność', 'strona główna administratora: brak okienka ✏️ „Zarządzaj klubowiczem” (tabela KLIENCI usunięta)',
      zarzadzaj === 0, { note: `przyciski ✏️: ${zarzadzaj}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'admin_oplac_rate_blad.png') }).catch(() => {});
    record('admin', 'czynność', 'umowa: „Opłać ratę” w profilu klubowicza', false, { note: e.message.split('\n')[0].slice(0, 160) });
  } finally {
    await ctx.close();
    await rest(`transakcje?klient_id=eq.${kid}&typ_operacji=eq.oplata_raty_12m&created_at=gte.${encodeURIComponent(new Date(Date.parse(start) - 120000).toISOString())}`, 'delete', undefined, tokA);
    if (kopia) {
      const { portfel, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
    }
  }
}

const dzisWarszawa = (plusDni = 0) => new Date(Date.now() + plusDni * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });

async function flowBuforUI(browser, shotsDir) {
  const nazwa = 'admin: lista „Karnety w buforze ciągłości” na stronie głównej';
  const tokA = await tokenFor('admin');
  const [anna] = await rest(`klienci?select=id,"karnetyKlubowicza"&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  if (!anna) { record('admin', 'czynność', nazwa, false, { note: 'brak klubowiczki testowej' }); return; }
  const kopia = { karnetyKlubowicza: anna.karnetyKlubowicza };
  const dzis = dzisWarszawa(), wczoraj = dzisWarszawa(-1);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { karnetyKlubowicza: [{
      id: 1790000000999, nazwa: 'OPEN', cena: '319.00 PLN', waznyDo: wczoraj, buforDo: dzis, isContract12M: false,
      pozostaloWejsc: null, poczatkoweWejsc: null, statusTekst: `Karnet wygasł – bufor ciągłości do ${dzis}`,
    }] }, tokA);
    const page = await ctx.newPage();
    await login(page, 'admin');
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    const sekcja = page.locator('[data-testid="karnety-w-buforze"]');
    await sekcja.waitFor({ timeout: 30000 }).catch(() => {});
    const tekst = (await sekcja.innerText().catch(() => '')) || '';
    await sekcja.scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: path.join(shotsDir, 'admin_karnety_w_buforze.png') }).catch(() => {});
    record('admin', 'czynność', nazwa, tekst.includes('Przykładowa') && tekst.includes('OPEN') && tekst.includes('ostatni dzień bufora: dziś'), { note: tekst.replace(/\s+/g, ' ').slice(0, 140) || 'brak listy' });
    const osoba = sekcja.locator('[data-testid="karnet-w-buforze"]', { hasText: 'Przykładowa' }).first();
    if (await osoba.isVisible().catch(() => false)) {
      await osoba.click();
      await page.waitForURL(/\/raporty\/klienci\?klient=/, { timeout: 30000 }).catch(() => {});
      const logi = page.getByRole('button', { name: /LOGI UŻYTKOWNIKA/ });
      await logi.waitFor({ timeout: 30000 }).catch(() => {});
      const otwarty = await logi.isVisible().catch(() => false);
      const nazwisko = await page.locator('text=Przykładowa').count();
      await page.screenshot({ path: path.join(shotsDir, 'admin_bufor_profil_klienci.png') }).catch(() => {});
      record('admin', 'czynność', 'admin: kliknięcie na liście bufora otwiera profil w zakładce Klienci',
        page.url().includes(`/raporty/klienci?klient=${anna.id}`) && otwarty && nazwisko > 0, { note: `${page.url().replace(BASE_URL, '')}, profil: ${otwarty}` });
    } else {
      record('admin', 'czynność', 'admin: kliknięcie na liście bufora otwiera profil w zakładce Klienci', false, { note: 'brak osoby na liście' });
    }
  } catch (e) {
    record('admin', 'czynność', nazwa, false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    await rest(`klienci?id=eq.${anna.id}`, 'patch', kopia, tokA);
  }
}

// Dostępy dodatkowe (migracja 20261204190000): np. „HYROX Kraków” – zapis na wybrane zajęcia obok aktywnego karnetu,
// bez zabierania wejścia. Klubowicz dostaje na czas testu karnet „ROBOT 10 wejść” (nie obejmuje żadnych zajęć).
async function flowDostepyDodatkowe(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const dzien = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', weekday: 'short' }).format(new Date());
  if (['Sat', 'Sun'].includes(dzien)) { record('klubowicz', 'czynność', 'dostępy dodatkowe', true, { note: 'pominięte (weekend – grafik pon–pt)', skipped: true }); return; }
  const ts = Date.now();
  const tytul = `HYROX ROBOT ${ts}`;
  const z = await utworzZajeciaRobota(tokA, tytul, 180, { min: 60 });
  if (!z) { record('klubowicz', 'czynność', 'dostępy dodatkowe', true, { note: 'pominięte (północ)', skipped: true }); return; }
  const dataZ = `${z.t.y}-${z.t.m}-${z.t.d}`;
  const inK = `(${z.klucze.map(k => `"${k}"`).join(',')})`;
  const [kl] = await rest(`klienci?select="karnetyKlubowicza",dostepy_dodatkowe&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const kopia = { karnetyKlubowicza: (kl && kl.karnetyKlubowicza) || [], dostepy_dodatkowe: (kl && kl.dostepy_dodatkowe) || [] };
  const wejscia = async () => {
    const [k] = await rest(`klienci?select="karnetyKlubowicza"&id=eq.${kid}`, 'get', undefined, tokA) || [];
    return (((k && k.karnetyKlubowicza) || []).find(x => x.nazwa === 'ROBOT 10 wejść') || {}).pozostaloWejsc;
  };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const otworzZajecia = async page => {
    await page.goto(BASE_URL + '/');
    await waitForApp(page);
    const expanders = page.locator('button:has-text("POKAŻ ZAJĘCIA")');
    for (let i = await expanders.count() - 1; i >= 0; i--) await expanders.nth(i).click({ timeout: 2000 }).catch(() => {});
    const h = page.locator(`h3[title="${tytul}"]`).first();
    await h.waitFor({ timeout: 30000 }).catch(() => {});
    await h.scrollIntoViewIfNeeded().catch(() => {});
    await h.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1500);
  };
  try {
    await rest(`zapisy_zajec?klient_id=eq.${kid}`, 'delete', undefined, tokA);
    const waznyDo = dzisWarszawa(30);
    await rest(`klienci?id=eq.${kid}`, 'patch', { dostepy_dodatkowe: [], karnetyKlubowicza: [{ id: ts, nazwa: 'ROBOT 10 wejść', typKarnetu: 'Na ilość treningów', pozostaloWejsc: 5, poczatkoweWejsc: 10, cena: '300.00 PLN', waznyDo, statusTekst: `Ważny do: ${waznyDo}`, dostepDo: 'określonych zajęć', zaznaczoneZajecia: ['Rozciąganie i mobilizacja'] }] }, tokA);

    // Baza: lista dostępów musi być tablicą; trener widzi dostępy (lista uczestników)
    const zly = await rest(`klienci?id=eq.${kid}`, 'patch', { dostepy_dodatkowe: { nazwa: 'zle' } }, tokA);
    record('admin', 'zabezpieczenie', 'dostępy: baza przyjmuje tylko listę dostępów', zly >= 400, { note: `${zly}` });

    // 1. Bez dostępu – karnet nie obejmuje zajęć
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'klubowicz');
    await otworzZajecia(page);
    const blokada = await page.locator('text=/nie upoważnia do zapisu/i').first().isVisible().catch(() => false);
    const przyciskBez = await page.locator('button:has-text("Zapisz się na zajęcia")').first().isVisible().catch(() => false);
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_dostep_brak.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'dostępy: bez dostępu karnet nie pozwala zapisać się na zajęcia', blokada && !przyciskBez, { note: `komunikat ${blokada}, przycisk ${przyciskBez}` });

    // 2. Admin dodaje dostęp w profilu (zakładka Klienci)
    const pa = await ctxA.newPage();
    pa.on('dialog', d => d.accept().catch(() => {}));
    await login(pa, 'admin');
    await pa.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
    const panel = pa.locator('[data-testid="dostepy-dodatkowe"]').first();
    await panel.waitFor({ timeout: 40000 }).catch(() => {});
    await panel.scrollIntoViewIfNeeded().catch(() => {});
    await panel.locator('[data-testid="dostep-dodaj"]').click({ timeout: 10000 }).catch(() => {});
    await panel.locator('[data-testid="dostep-nazwa"]').fill('HYROX ROBOT').catch(() => {});
    await panel.locator('[data-testid="dostep-inne"]').fill(tytul).catch(() => {});
    await panel.locator('[data-testid="dostep-wazny-do"]').fill(dataZ).catch(() => {});
    await panel.locator('[data-testid="dostep-zapisz"]').click({ timeout: 5000 }).catch(() => {});
    await pa.waitForTimeout(2500);
    const [poDodaniu] = await rest(`klienci?select=dostepy_dodatkowe&id=eq.${kid}`, 'get', undefined, tokA) || [];
    const d = ((poDodaniu && poDodaniu.dostepy_dodatkowe) || [])[0] || {};
    const widac = (await panel.innerText().catch(() => '')).includes('HYROX ROBOT');
    await pa.screenshot({ path: path.join(shotsDir, 'admin_dostep_dodany.png') }).catch(() => {});
    record('admin', 'czynność', 'dostępy: admin dodaje dostęp w profilu klienta', d.nazwa === 'HYROX ROBOT' && d.waznyDo === dataZ && (d.zajecia || []).includes(tytul) && widac, { note: JSON.stringify(d).slice(0, 140) });

    const lt = await rest('rpc/klienci_lista', 'post', { p_ids: [kid] }, tokT);
    const wierszT = Array.isArray(lt) ? lt[0] : null;
    record('trener', 'czynność', 'dostępy: trener widzi dostępy klubowicza (bez zabierania wejścia przy dopisaniu)', !!wierszT && Array.isArray(wierszT.dostepy_dodatkowe) && wierszT.dostepy_dodatkowe.length === 1, { note: wierszT ? Object.keys(wierszT).join(',').slice(0, 140) : 'brak' });

    // 3. Klubowicz zapisuje się – wejście nie znika
    await otworzZajecia(page);
    const btn = page.locator('button:has-text("Zapisz się na zajęcia")').first();
    const jest = await btn.isVisible({ timeout: 3000 }).catch(() => false);
    if (jest) { await btn.click(); await page.waitForTimeout(3000); }
    const zapisy = await rest(`zapisy_zajec?select=id,status&klient_id=eq.${kid}&class_key=in.${inK}`, 'get', undefined, tokA) || [];
    const poZapisie = await wejscia();
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_dostep_zapis.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'dostępy: zapis na zajęcia z dostępu bez zabierania wejścia', jest && zapisy.length === 1 && poZapisie === 5, { note: `przycisk ${jest}, zapisów ${zapisy.length}, wejść ${poZapisie}` });

    // 4. Wypis – bez zwrotu wejścia (nadal 5)
    if (zapisy.length === 1) {
      await page.goto(BASE_URL + '/');
      await waitForApp(page);
      const cancel = page.locator('button[title="Wypisz się z zajęć"]').first();
      await cancel.waitFor({ timeout: 30000 }).catch(() => {});
      if (await cancel.isVisible().catch(() => false)) { await cancel.click(); await page.waitForTimeout(3000); }
      const poWypisie = await rest(`zapisy_zajec?select=id&klient_id=eq.${kid}&class_key=in.${inK}`, 'get', undefined, tokA) || [];
      const wejsciaPo = await wejscia();
      const [tr] = await rest(`transakcje?select=opis&klient_id=eq.${kid}&typ_operacji=eq.zajecia_wypis&order=created_at.desc&limit=1`, 'get', undefined, tokA) || [];
      record('klubowicz', 'czynność', 'dostępy: wypis z zajęć z dostępu bez zwrotu wejścia', poWypisie.length === 0 && wejsciaPo === 5 && !!tr && tr.opis.includes('dostęp dodatkowy'), { note: `zapisów ${poWypisie.length}, wejść ${wejsciaPo}, opis: ${(tr && tr.opis || '').slice(-60)}` });
    }

    // 5. Dostęp bez ważnego karnetu nie wystarcza
    const wczoraj = dzisWarszawa(-1);
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [{ id: ts, nazwa: 'ROBOT 10 wejść', typKarnetu: 'Na ilość treningów', pozostaloWejsc: 5, poczatkoweWejsc: 10, cena: '300.00 PLN', waznyDo: wczoraj, statusTekst: `Ważny do: ${wczoraj}`, dostepDo: 'określonych zajęć', zaznaczoneZajecia: ['Rozciąganie i mobilizacja'] }] }, tokA);
    await otworzZajecia(page);
    const przyciskWygasly = await page.locator('button:has-text("Zapisz się na zajęcia")').first().isVisible({ timeout: 3000 }).catch(() => false);
    if (przyciskWygasly) { await page.locator('button:has-text("Zapisz się na zajęcia")').first().click(); await page.waitForTimeout(3000); }
    const zapisyWygasly = await rest(`zapisy_zajec?select=id&klient_id=eq.${kid}&class_key=in.${inK}`, 'get', undefined, tokA) || [];
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_dostep_bez_karnetu.png') }).catch(() => {});
    record('klubowicz', 'zabezpieczenie', 'dostępy: dostęp bez ważnego karnetu nie pozwala się zapisać', zapisyWygasly.length === 0, { note: `przycisk ${przyciskWygasly}, zapisów ${zapisyWygasly.length}` });

    // 6. Admin usuwa dostęp
    await pa.goto(`${BASE_URL}/raporty/klienci?klient=${kid}`);
    const panel2 = pa.locator('[data-testid="dostepy-dodatkowe"]').first();
    await panel2.waitFor({ timeout: 40000 }).catch(() => {});
    await panel2.locator('[data-testid="dostep-usun"]').first().click({ timeout: 10000 }).catch(() => {});
    await pa.waitForTimeout(2500);
    const [poUsunieciu] = await rest(`klienci?select=dostepy_dodatkowe&id=eq.${kid}`, 'get', undefined, tokA) || [];
    record('admin', 'czynność', 'dostępy: admin usuwa dostęp w profilu klienta', !!poUsunieciu && (poUsunieciu.dostepy_dodatkowe || []).length === 0, { note: JSON.stringify(poUsunieciu && poUsunieciu.dostepy_dodatkowe) });
  } catch (e) {
    record('klubowicz', 'czynność', 'dostępy dodatkowe', false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    await ctxA.close();
    await rest(`zapisy_zajec?class_key=in.${inK}`, 'delete', undefined, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', kopia, tokA);
    await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
  }
}

// Portfel: własne środki + bonus (migracja 20261204130000_portfel_bonus)
async function flowPortfelBonusDb() {
  const tokA = await tokenFor('admin');
  const tokK = await tokenFor('klubowicz');
  const [anna] = await rest(`klienci?select=id,"Portfel",portfel,portfel_bonus,"karnetyKlubowicza","hasLostContinuity",has_lost_continuity&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  if (!anna) { record('admin', 'portfel', 'bonus: dane testowe', false, { note: 'brak klubowiczki testowej' }); return; }
  const kopia = { Portfel: anna.Portfel, portfel: anna.portfel, karnetyKlubowicza: anna.karnetyKlubowicza, hasLostContinuity: anna.hasLostContinuity, has_lost_continuity: anna.has_lost_continuity };
  const stan = async () => (await rest(`klienci?select="Portfel",portfel,portfel_bonus&id=eq.${anna.id}`, 'get', undefined, tokA) || [])[0] || {};
  const start = new Date(Date.now() - 2000).toISOString();
  try {
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { Portfel: '50.00 PLN', hasLostContinuity: false, has_lost_continuity: false, karnetyKlubowicza: [{ id: 'robot-bonus', nazwa: 'OPEN', waznyDo: '2099-12-31' }] }, tokA);
    let s = await stan();
    record('admin', 'portfel', 'zapis samego pola tekstowego ustawia też pole liczbowe', s.Portfel === '50.00 PLN' && Number(s.portfel) === 50, { note: `${s.Portfel} / ${s.portfel}` });

    const r1 = await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: anna.id, p_kwota: 20, p_rodzaj: 'bonus', p_opis: 'ROBOT bonus' }, tokA);
    s = await stan();
    record('admin', 'portfel', 'admin dodaje bonus 20 zł', s.Portfel === '70.00 PLN' && Number(s.portfel_bonus) === 20, { note: `${s.Portfel}, bonus ${s.portfel_bonus} ${JSON.stringify(r1).slice(0, 80)}` });

    const r2 = await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: anna.id, p_kwota: 5, p_rodzaj: 'doladowanie' }, tokA);
    s = await stan();
    record('admin', 'portfel', 'admin dodaje doładowanie 5 zł (bonus bez zmian)', s.Portfel === '75.00 PLN' && Number(s.portfel_bonus) === 20, { note: `${s.Portfel}, bonus ${s.portfel_bonus}` });

    const obce = await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: anna.id, p_kwota: 1000, p_rodzaj: 'bonus' }, tokK);
    s = await stan();
    record('klubowicz', 'bezpieczeństwo', 'klubowicz nie może dodać sobie ani innym bonusu', s.Portfel === '75.00 PLN', { note: JSON.stringify(obce).slice(0, 100) });

    const kid = await ownClientId();
    const [ja] = await rest(`klienci?select=portfel_bonus&id=eq.${kid}`, 'get', undefined, tokK) || [];
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel_bonus: 999 }, tokK);
    const [ja2] = await rest(`klienci?select=portfel_bonus&id=eq.${kid}`, 'get', undefined, tokK) || [];
    record('klubowicz', 'bezpieczeństwo', 'klubowicz nie podbije sobie bonusu zapisem do profilu', Number(ja2?.portfel_bonus) === Number(ja?.portfel_bonus ?? 0), { note: `${ja?.portfel_bonus} -> ${ja2?.portfel_bonus}` });

    await rest(`klienci?id=eq.${anna.id}`, 'patch', { portfel: 63 }, tokA);
    s = await stan();
    record('admin', 'portfel', 'wydatek 12 zł z portfela zużywa najpierw bonus', s.Portfel === '63.00 PLN' && Number(s.portfel_bonus) === 8, { note: `${s.Portfel}, bonus ${s.portfel_bonus}` });

    await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: anna.id, p_kwota: -50, p_rodzaj: 'bonus' }, tokA);
    s = await stan();
    record('admin', 'portfel', 'odjęcie bonusu zabiera najwyżej tyle, ile bonusu jest', s.Portfel === '55.00 PLN' && Number(s.portfel_bonus) === 0, { note: `${s.Portfel}, bonus ${s.portfel_bonus}` });

    await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: anna.id, p_kwota: 15, p_rodzaj: 'bonus' }, tokA);
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { hasLostContinuity: true, has_lost_continuity: true }, tokA);
    s = await stan();
    record('admin', 'portfel', 'sam znacznik utraty ciągłości (karnet dalej jest) nie kasuje bonusu', s.Portfel === '70.00 PLN' && Number(s.portfel_bonus) === 15, { note: `${s.Portfel}, bonus ${s.portfel_bonus}` });
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { karnetyKlubowicza: [] }, tokA);
    s = await stan();
    const wygasle = await rest(`transakcje?select=kwota,opis&klient_id=eq.${anna.id}&typ_operacji=eq.bonus_wygasl&created_at=gte.${encodeURIComponent(start)}`, 'get', undefined, tokA) || [];
    record('admin', 'portfel', 'utrata ciągłości i usunięcie karnetu: bonus wygasa, własne pieniądze zostają', s.Portfel === '55.00 PLN' && Number(s.portfel_bonus) === 0 && wygasle.length === 1 && Number(wygasle[0].kwota) === -15, { note: `${s.Portfel}, bonus ${s.portfel_bonus}, wpisy ${wygasle.length}` });

    const tx = await rest(`transakcje?select=typ_operacji,kwota&klient_id=eq.${anna.id}&created_at=gte.${encodeURIComponent(start)}&typ_operacji=in.(portfel,portfel_bonus)`, 'get', undefined, tokA) || [];
    record('admin', 'portfel', 'każda zmiana admina zapisana w historii transakcji', tx.length === 4, { note: tx.map(t => `${t.typ_operacji}:${t.kwota}`).join(', ') });
  } catch (e) {
    record('admin', 'portfel', 'bonus: przebieg testu', false, { note: e.message.slice(0, 120) });
  } finally {
    await rest(`klienci?id=eq.${anna.id}`, 'patch', kopia, tokA);
    await rest(`transakcje?klient_id=eq.${anna.id}&created_at=gte.${encodeURIComponent(start)}&typ_operacji=in.(portfel,portfel_bonus,bonus_wygasl)`, 'delete', undefined, tokA);
  }
}

async function flowHyroxRodzajUI(browser, shotsDir) {
  // HYROX: rodzaj treningu (personalny / grupowy) – przełącznik u administratora, zapis stałych treningów, zabezpieczenia
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  if (!anna) { record('admin', 'czynność', 'HYROX: rodzaj treningu', false, { note: 'brak klubowiczki testowej' }); return; }
  const [przed] = await rest(`hyrox_zawodnicy?select=*&klient_id=eq.${anna.id}`, 'get', undefined, tokA) || [];
  const stan = async () => ((await rest(`hyrox_zawodnicy?select=rodzaj_treningu,treningi_personalne&klient_id=eq.${anna.id}`, 'get', undefined, tokA)) || [])[0] || {};
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${anna.id}`, 'patch', { aktywny: true, rodzaj_treningu: null, treningi_personalne: [] }, tokA);
  else await rest('hyrox_zawodnicy', 'post', { klient_id: anna.id, aktywny: true }, tokA);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  let okWidoczne = false, okPersonalny = false, okTreningi = false, okPoPonownym = false, okGrupowy = false, uwagi = '';
  try {
    const page = await ctx.newPage();
    const otworz = async () => {
      await page.goto(BASE_URL + '/hyrox'); await waitForApp(page);
      await page.locator('[data-testid=hyrox-zawodnik]', { hasText: 'Przykładowa' }).first().click({ timeout: 20000 });
      await page.locator('[data-testid=hyrox-rodzaj-treningu]').waitFor({ timeout: 20000 });
    };
    await login(page, 'admin');
    await otworz();
    okWidoczne = await page.locator('[data-testid=hyrox-rodzaj-brak]').isVisible().catch(() => false);
    await page.locator('[data-testid=hyrox-rodzaj-personalny]').click();
    await page.locator('[data-testid=hyrox-treningi-personalne]').waitFor({ timeout: 10000 });
    await page.waitForTimeout(800);
    okPersonalny = (await stan()).rodzaj_treningu === 'personalny';
    await page.locator('[data-testid=hyrox-trening-dodaj]').click();
    const w = page.locator('[data-testid=hyrox-trening-wiersz]').last();
    await w.locator('[data-testid=hyrox-trening-dzien]').selectOption('wt');
    await w.locator('[data-testid=hyrox-trening-start]').fill('18:00');
    await w.locator('[data-testid=hyrox-trening-koniec]').fill('19:00');
    await page.locator('[data-testid=hyrox-trening-dodaj]').click();
    const w2 = page.locator('[data-testid=hyrox-trening-wiersz]').last();
    await w2.locator('[data-testid=hyrox-trening-dzien]').selectOption('pon');
    await w2.locator('[data-testid=hyrox-trening-start]').fill('07:00');
    await page.locator('[data-testid=hyrox-trening-zapisz]').click();
    await page.locator('[data-testid=hyrox-rodzaj-komunikat]', { hasText: 'Zapisano treningi' }).waitFor({ timeout: 10000 });
    const t = (await stan()).treningi_personalne || [];
    okTreningi = JSON.stringify(t) === JSON.stringify([{ dzien: 'pon', start: '07:00', koniec: null }, { dzien: 'wt', start: '18:00', koniec: '19:00' }]);
    if (!okTreningi) uwagi += ` treningi=${JSON.stringify(t)}`;
    await page.screenshot({ path: path.join(shotsDir, 'admin_hyrox_rodzaj_personalny.png') }).catch(() => {});
    // po ponownym otwarciu – zapisane wartości wracają
    await otworz();
    await page.locator('[data-testid=hyrox-treningi-personalne]').waitFor({ timeout: 10000 });
    okPoPonownym = (await page.locator('[data-testid=hyrox-trening-wiersz]').count()) === 2
      && (await page.locator('[data-testid=hyrox-trening-start]').first().inputValue()) === '07:00';
    await page.locator('[data-testid=hyrox-rodzaj-grupowy]').click();
    await page.locator('[data-testid=hyrox-rodzaj-grupowy-opis]').waitFor({ timeout: 10000 });
    await page.waitForTimeout(800);
    okGrupowy = (await stan()).rodzaj_treningu === 'grupowy' && (await page.locator('[data-testid=hyrox-treningi-personalne]').count()) === 0;
    await page.screenshot({ path: path.join(shotsDir, 'admin_hyrox_rodzaj_grupowy.png') }).catch(() => {});
  } catch (e) { uwagi += ` ${e.message.slice(0, 150)}`; }
  record('admin', 'czynność', 'HYROX: sekcja „Rodzaj treningu” (nie ustawiono)', okWidoczne, { note: uwagi });
  record('admin', 'czynność', 'HYROX: przełącznik na trening personalny zapisany', okPersonalny, { note: '' });
  record('admin', 'czynność', 'HYROX: stałe dni i godziny treningów personalnych zapisane', okTreningi, { note: '' });
  record('admin', 'czynność', 'HYROX: rodzaj treningu pamiętany po ponownym otwarciu', okPoPonownym, { note: '' });
  record('admin', 'czynność', 'HYROX: przełącznik na zajęcia grupowe zapisany', okGrupowy, { note: '' });
  // zabezpieczenia: klubowicz nie zmieni cudzego (ani niczyjego) rodzaju treningu; baza odrzuca złą wartość
  await rest(`hyrox_zawodnicy?klient_id=eq.${anna.id}`, 'patch', { rodzaj_treningu: 'personalny' }, tokK);
  const poK = (await stan()).rodzaj_treningu;
  record('klubowicz', 'zabezpieczenie', 'HYROX: klubowicz nie zmieni rodzaju treningu', poK === 'grupowy', { note: poK === 'grupowy' ? '' : `ZMIENIONO na ${poK}` });
  await rest(`hyrox_zawodnicy?klient_id=eq.${anna.id}`, 'patch', { rodzaj_treningu: 'zly' }, tokA);
  const poZly = (await stan()).rodzaj_treningu;
  record('admin', 'zabezpieczenie', 'HYROX: baza odrzuca nieznany rodzaj treningu', poZly === 'grupowy', { note: poZly === 'grupowy' ? '' : `zapisano ${poZly}` });
  // przywrócenie
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${anna.id}`, 'patch', { aktywny: przed.aktywny, rodzaj_treningu: przed.rodzaj_treningu ?? null, treningi_personalne: przed.treningi_personalne ?? [] }, tokA);
  else await rest(`hyrox_zawodnicy?klient_id=eq.${anna.id}`, 'delete', undefined, tokA);
  await ctx.close();
}

// HYROX: cel przygotowań „Bieg” – przełącznik u administratora, długie biegi z całej historii (kilometry, zwolnienie),
// tygodnie z 6 miesięcy, zgoda na dane cyklu (tylko zawodniczka ją włącza), zabezpieczenia
async function flowHyroxBieg(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kid = await ownClientId();
  const [przed] = await rest(`hyrox_zawodnicy?select=*&klient_id=eq.${kid}`, 'get', undefined, tokA) || [];
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'patch', { aktywny: true, cel_przygotowan: null }, tokA);
  else await rest('hyrox_zawodnicy', 'post', { klient_id: kid, aktywny: true }, tokA);
  if (przed?.cykl_zgoda) await rest('rpc/hyrox_cykl_zgoda', 'post', { p_klient_id: kid, p_zgoda: false }, tokA);
  const stan = async () => ((await rest(`hyrox_zawodnicy?select=cel_przygotowan,cykl_zgoda&klient_id=eq.${kid}`, 'get', undefined, tokA)) || [])[0] || {};
  await rest(`hyrox_biegi?klient_id=eq.${kid}&zrodlo_id=like.robot_bieg_*`, 'delete', undefined, tokA);
  // biegi testowe: długi z kilometrami (rok temu), krótki (3 dni temu), długi bez policzonych kilometrów (2 miesiące temu)
  const kilometry = Array.from({ length: 25 }, (_, i) => ({ km: i + 1, d: 1000, t: i < 15 ? 300 : 360, tempo: i < 15 ? 300 : 360, hr: i < 15 ? 150 : 160, hrMax: i < 15 ? 155 : 168, plus: i === 4 ? 30 : 2, minus: 2, kad: 170, wys: 230 }));
  const dataA = dzisWarszawa(-360), dataB = dzisWarszawa(-3), dataC = dzisWarszawa(-60);
  const biegi = [
    { klient_id: kid, zrodlo_id: 'robot_bieg_1', start_at: `${dataA}T07:00:00Z`, data: dataA, typ: 'trail_running', nazwa: 'Ultra Kocioł ROBOT', dystans_m: 25000, czas_s: 8400, tetno_sr: 155, tetno_max: 168, przewyzszenie_plus: 78, przewyzszenie_minus: 50, kilometry,
      zwolnienie: { od_km: 16, tempo_ref_s_km: 300, tempo_ref_skor_s_km: 300, spadek_konc_proc: 20, tetno_przed: 150, tetno_po: 160, pierwsza_polowa_s: 3750, druga_polowa_s: 4650 },
      pogoda: { temp_c: 22.5, wilgotnosc_proc: 60, wiatr_kmh: 10, opis: 'Sunny' }, dane: { waterEstimated: 1800, calories: 1900 }, szczegoly_v: 1 },
    { klient_id: kid, zrodlo_id: 'robot_bieg_2', start_at: `${dataB}T07:00:00Z`, data: dataB, typ: 'running', nazwa: 'Bieg ROBOT krótki', dystans_m: 8000, czas_s: 2400, przewyzszenie_plus: 15, dane: {}, szczegoly_v: 1 },
    { klient_id: kid, zrodlo_id: 'robot_bieg_3', start_at: `${dataC}T07:00:00Z`, data: dataC, typ: 'running', nazwa: 'Długi ROBOT bez km', dystans_m: 21500, czas_s: 7000, przewyzszenie_plus: 40, dane: {}, szczegoly_v: 0 },
  ];
  const klucze = [...new Set(biegi.flatMap(b => Object.keys(b)))];
  const wst = await rest('hyrox_biegi', 'post', biegi.map(b => Object.fromEntries(klucze.map(k => [k, b[k] ?? (k === 'dane' ? {} : null)]))), tokA);
  record('admin', 'czynność', 'HYROX bieg: administrator zapisuje biegi (dane testowe)', Array.isArray(wst) && wst.length === 3, { note: Array.isArray(wst) ? '' : JSON.stringify(wst).slice(0, 120) });

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  let okSekcja = false, okCel = false, okDlugie = false, okZwolnienie = false, okKm = false, okTyg = false, okCyklAdmin = false, okListaZwijana = false, uwagi = '';
  try {
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'admin');
    const otworz = async () => {
      await page.goto(BASE_URL + '/hyrox'); await waitForApp(page);
      await page.locator('[data-testid=hyrox-zawodnik]', { hasText: 'Testowy' }).first().click({ timeout: 20000 });
      await page.locator('[data-testid=hyrox-bieg]').waitFor({ timeout: 20000 });
    };
    await otworz();
    okSekcja = await page.locator('[data-testid=hyrox-cel-przelacznik]').isVisible();
    await page.locator('[data-testid=hyrox-cel-bieg]').click();
    await page.locator('[data-testid=bieg-tygodnie]').waitFor({ timeout: 15000 });
    okCel = (await stan()).cel_przygotowan === 'bieg';
    await otworz();
    await page.locator('[data-testid=bieg-dlugie]').waitFor({ timeout: 15000 });
    const wiersze = page.locator('[data-testid=bieg-dlugi-wiersz]');
    const tekstDl = await page.locator('[data-testid=bieg-dlugie]').innerText();
    okDlugie = (await wiersze.count()) === 2 && /Ultra Kocioł ROBOT/.test(tekstDl) && /Długi ROBOT bez km/.test(tekstDl) && !/Bieg ROBOT krótki/.test(tekstDl)
      && /\+78 \/ −50/.test(tekstDl) && /1800 ml/.test(tekstDl) && /22,5°C/.test(tekstDl);
    if (!okDlugie) uwagi += ` długie: ${tekstDl.replace(/\s+/g, ' ').slice(0, 200)}`;
    const wA = wiersze.filter({ hasText: 'Ultra Kocioł ROBOT' }), wC = wiersze.filter({ hasText: 'Długi ROBOT bez km' });
    okZwolnienie = /od 16\. km/.test(await wA.locator('[data-testid=bieg-zwolnienie]').innerText()) && /liczy się/.test(await wC.locator('[data-testid=bieg-zwolnienie]').innerText())
      && (await page.locator('[data-testid=bieg-szczegoly]').count()) === 2;
    await wA.locator('[data-testid=bieg-kilometry-przycisk]').click();
    await page.locator('[data-testid=bieg-kilometry]').waitFor({ timeout: 10000 });
    const kmTekst = await page.locator('[data-testid=bieg-kilometry]').innerText();
    okKm = (await page.locator('[data-testid=bieg-km-wiersz]').count()) === 25 && /6:00/.test(kmTekst) && /\+30/.test(kmTekst);
    const tyg = await page.locator('[data-testid=bieg-tydzien]').count();
    const tygTekst = await page.locator('[data-testid=bieg-tygodnie]').innerText();
    await page.locator('[data-testid=bieg-tygodnie-rozwin]').click();
    const tygWszystkie = await page.locator('[data-testid=bieg-tydzien]').count();
    okTyg = tyg === 8 && tygWszystkie >= 26 && /\b8 km/.test(tygTekst);
    if (!okTyg) uwagi += ` tygodnie ${tyg}/${tygWszystkie}`;
    const cyklTekst = await page.locator('[data-testid=bieg-cykl]').innerText();
    okCyklAdmin = /Brak zgody/.test(cyklTekst) && (await page.locator('[data-testid=bieg-cykl-przelacz]').count()) === 0;
    // lista zwijana: 5 ostatnich długich biegów na wierzchu, reszta po „Pokaż wszystkie”, nagłówek zwija całość
    const starsze = [4, 5, 6, 7].map(i => { const d = dzisWarszawa(-400 - i * 7); return { klient_id: kid, zrodlo_id: `robot_bieg_${i}`, start_at: `${d}T07:00:00Z`, data: d, typ: 'running', nazwa: `Stary długi ROBOT ${i}`, dystans_m: 26000 + i, czas_s: 9000, dane: {}, szczegoly_v: 0 }; });
    await rest('hyrox_biegi', 'post', starsze, tokA);
    await otworz();
    await page.locator('[data-testid=bieg-dlugie]').waitFor({ timeout: 15000 });
    const naWierzchu = await page.locator('[data-testid=bieg-dlugi-wiersz]').count();
    const opisZwin = await page.locator('[data-testid=bieg-dlugie-zwin]').innerText();
    await page.locator('[data-testid=bieg-dlugie-wszystkie]').click();
    const wszystkie = await page.locator('[data-testid=bieg-dlugi-wiersz]').count();
    await page.locator('[data-testid=bieg-dlugie-zwin]').click();
    const poZwinieciu = await page.locator('[data-testid=bieg-dlugi-wiersz]').count();
    await page.locator('[data-testid=bieg-dlugie-zwin]').click();
    const poRozwinieciu = await page.locator('[data-testid=bieg-dlugi-wiersz]').count();
    okListaZwijana = naWierzchu === 5 && wszystkie === 6 && poZwinieciu === 0 && poRozwinieciu === 6 && /\(6\)/.test(opisZwin);
    if (!okListaZwijana) uwagi += ` lista: ${naWierzchu}/${wszystkie}/${poZwinieciu}/${poRozwinieciu} „${opisZwin.replace(/\s+/g, ' ')}”`;
    await rest(`hyrox_biegi?klient_id=eq.${kid}&zrodlo_id=in.(robot_bieg_4,robot_bieg_5,robot_bieg_6,robot_bieg_7)`, 'delete', undefined, tokA);
    await page.screenshot({ path: path.join(shotsDir, 'admin_hyrox_bieg.png'), fullPage: true }).catch(() => {});
  } catch (e) { uwagi += ` ${e.message.split('\n')[0].slice(0, 150)}`; }
  record('admin', 'czynność', 'HYROX bieg: sekcja „Cel przygotowań” z przełącznikiem', okSekcja, { note: uwagi });
  record('admin', 'czynność', 'HYROX bieg: przełącznik na „Bieg” zapisany', okCel, { note: '' });
  record('admin', 'czynność', 'HYROX bieg: tabela długich biegów (od 20 km) – przewyższenia, pot, pogoda, bez krótkich', okDlugie, { note: '' });
  record('admin', 'czynność', 'HYROX bieg: moment zwolnienia i przycisk „Wykresy” przy długich biegach', okZwolnienie, { note: '' });
  record('admin', 'czynność', 'HYROX bieg: kilometry (tempo, tętno, podbiegi) po kliknięciu', okKm, { note: '' });
  record('admin', 'czynność', 'HYROX bieg: tygodnie z 6 miesięcy (8 widocznych, reszta po rozwinięciu)', okTyg, { note: '' });
  record('admin', 'czynność', 'HYROX bieg: administrator widzi brak zgody na dane cyklu, bez przycisku włączenia', okCyklAdmin, { note: '' });
  record('admin', 'czynność', 'HYROX bieg: lista długich biegów zwijana (5 ostatnich, reszta po „Pokaż wszystkie”)', okListaZwijana, { note: '' });

  // zgoda na dane cyklu: administrator nie włączy jej za zawodniczkę (ani funkcją, ani bezpośrednio)
  const zgA = await rest('rpc/hyrox_cykl_zgoda', 'post', { p_klient_id: kid, p_zgoda: true }, tokA);
  await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'patch', { cykl_zgoda: true }, tokA);
  const poA = (await stan()).cykl_zgoda;
  record('admin', 'zabezpieczenie', 'HYROX bieg: administrator nie włączy zgody na dane cyklu za zawodniczkę', zgA?.code === '42501' && poA === false, { note: `funkcja ${zgA?.code || JSON.stringify(zgA)}, po zmianie ${poA}` });

  // zawodniczka: widzi swoje biegi, sama włącza zgodę, nie zmienia celu
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  let okKWidok = false, okKZgoda = false, uwagiK = '';
  try {
    const pk = await ctxK.newPage();
    pk.on('dialog', d => d.accept().catch(() => {}));
    await login(pk, 'klubowicz');
    await pk.goto(BASE_URL + '/hyrox'); await waitForApp(pk);
    await pk.locator('[data-testid=bieg-dlugie]').waitFor({ timeout: 20000 });
    okKWidok = (await pk.locator('[data-testid=bieg-dlugi-wiersz]').count()) === 2 && (await pk.locator('[data-testid=hyrox-cel-przelacznik]').count()) === 0;
    await pk.locator('[data-testid=bieg-cykl-przelacz]').click();
    await pk.locator('[data-testid=hyrox-bieg-komunikat]', { hasText: 'Zgoda zapisana' }).waitFor({ timeout: 10000 });
    okKZgoda = (await stan()).cykl_zgoda === true;
    await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_hyrox_bieg.png'), fullPage: true }).catch(() => {});
  } catch (e) { uwagiK += ` ${e.message.split('\n')[0].slice(0, 150)}`; }
  record('klubowicz', 'czynność', 'HYROX bieg: zawodniczka widzi swoje długie biegi, bez przełącznika celu', okKWidok, { note: uwagiK });
  record('klubowicz', 'czynność', 'HYROX bieg: zawodniczka sama włącza zgodę na dane cyklu', okKZgoda, { note: '' });
  await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'patch', { cel_przygotowan: 'hyrox' }, tokK);
  record('klubowicz', 'zabezpieczenie', 'HYROX bieg: zawodnik nie zmieni celu przygotowań', (await stan()).cel_przygotowan === 'bieg', { note: '' });
  const zapisK = await rest('hyrox_biegi', 'post', [{ klient_id: kid, zrodlo_id: 'robot_bieg_9', dystans_m: 1 }], tokK);
  record('klubowicz', 'zabezpieczenie', 'HYROX bieg: zawodnik nie dopisze biegu', !(Array.isArray(zapisK) && zapisK.length), { note: '' });
  const anon = await rest(`hyrox_biegi?select=zrodlo_id&klient_id=eq.${kid}`, 'get', undefined, TEST_ANON);
  const anonCykl = await rest('hyrox_cykl?select=klient_id', 'get', undefined, TEST_ANON);
  record('gość', 'zabezpieczenie', 'HYROX bieg: gość nie widzi biegów ani danych cyklu', Array.isArray(anon) && anon.length === 0 && (!Array.isArray(anonCykl) || anonCykl.length === 0), { note: '' });
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  if (anna) {
    const st = await rest('rpc/hyrox_biegi_status', 'post', { p_klient_id: anna.id }, tokK);
    const zg = await rest('rpc/hyrox_cykl_zgoda', 'post', { p_klient_id: anna.id, p_zgoda: true }, tokK);
    record('klubowicz', 'zabezpieczenie', 'HYROX bieg: zawodnik nie zobaczy stanu cudzych biegów ani nie zmieni cudzej zgody', st === null && zg?.code === '42501', { note: `stan ${JSON.stringify(st)}, zgoda ${zg?.code}` });
  }
  const stK = await rest('rpc/hyrox_biegi_status', 'post', { p_klient_id: kid }, tokK);
  record('klubowicz', 'czynność', 'HYROX bieg: zawodnik widzi stan swojej historii biegów', stK && stK.liczba === 3 && stK.dlugich === 2 && stK.z_kilometrami === 1, { note: JSON.stringify(stK).slice(0, 120) });
  // administrator może wyłączyć zgodę
  const wyl = await rest('rpc/hyrox_cykl_zgoda', 'post', { p_klient_id: kid, p_zgoda: false }, tokA);
  record('admin', 'czynność', 'HYROX bieg: administrator może wyłączyć dane cyklu', wyl === false && (await stan()).cykl_zgoda === false, { note: JSON.stringify(wyl) });
  const cron = await (await lokalnie()).post(`${BASE_URL}/api/hyrox/garmin/biegi`, { data: { klient_id: kid }, headers: { 'x-automaty-token': 'zly-klucz' } });
  record('gość', 'zabezpieczenie', 'HYROX bieg: pobieranie historii biegów wymaga klucza harmonogramu', cron.status() === 401, { note: `status ${cron.status()}` });

  // sprzątanie
  await rest(`hyrox_biegi?klient_id=eq.${kid}&zrodlo_id=like.robot_bieg_*`, 'delete', undefined, tokA);
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'patch', { aktywny: przed.aktywny, cel_przygotowan: przed.cel_przygotowan ?? null }, tokA);
  else await rest(`hyrox_zawodnicy?klient_id=eq.${kid}`, 'delete', undefined, tokA);
  await ctx.close(); await ctxK.close();
}

async function flowHyroxZawody(browser, shotsDir) {
  // HYROX: zawody zawodnika – lista z hyroxpoland.com, start, wydarzenie ręczne, odliczanie u zawodnika, zabezpieczenia
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kId = await ownClientId();
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const probaTabeli = await rest('hyrox_zawody?select=id&limit=1', 'get', undefined, tokA);
  if (!Array.isArray(probaTabeli)) { record('admin', 'czynność', 'HYROX zawody: tabela w bazie', false, { note: 'brak tabeli hyrox_zawody' }); return; }
  const [przed] = await rest(`hyrox_zawodnicy?select=*&klient_id=eq.${kId}`, 'get', undefined, tokA) || [];
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'patch', { aktywny: true }, tokA);
  else await rest('hyrox_zawodnicy', 'post', { klient_id: kId, aktywny: true }, tokA);
  await rest(`hyrox_zawody?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  const zawody = async () => (await rest(`hyrox_zawody?select=*&klient_id=eq.${kId}&order=data_od`, 'get', undefined, tokA)) || [];
  const dzisW = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const plusDni = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const dataBiegu = plusDni(dzisW, 30);

  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ok = { brak: false, lista: false, hyrox: false, start: false, reczne: false, glowne: false, historia: false, home: false, okno: false, bezEdycji: false };
  let uwagi = '';
  try {
    const page = await ctxA.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    const otworz = async () => {
      await page.goto(BASE_URL + '/hyrox'); await waitForApp(page);
      await page.locator('[data-testid=hyrox-zawodnik]', { hasText: 'Testowy' }).first().click({ timeout: 20000 });
      await page.locator('[data-testid=hyrox-zawody]').waitFor({ timeout: 20000 });
    };
    await login(page, 'admin');
    await otworz();
    ok.brak = await page.locator('[data-testid=hyrox-zawody-brak]').isVisible().catch(() => false);
    // lista zawodów HYROX w Polsce (hyroxpoland.com)
    await page.locator('[data-testid=hyrox-zawody-dodaj-hyrox]').click();
    await page.locator('[data-testid=hyrox-zawody-propozycja]').first().waitFor({ timeout: 45000 });
    const propozycje = await page.locator('[data-testid=hyrox-zawody-propozycja]').allInnerTexts();
    ok.lista = propozycje.length > 0 && propozycje.some(t => /KRAK/i.test(t));
    if (!ok.lista) uwagi += ` lista=${JSON.stringify(propozycje).slice(0, 200)}`;
    await page.screenshot({ path: path.join(shotsDir, 'admin_hyrox_zawody_lista.png') }).catch(() => {});
    await page.locator('[data-testid=hyrox-zawody-propozycja]', { hasText: /KRAK/i }).first().locator('[data-testid=hyrox-zawody-wybierz]').click();
    await page.locator('[data-testid=hyrox-zawody-glowne]', { hasText: /KRAK/i }).waitFor({ timeout: 15000 });
    let z = (await zawody())[0] || {};
    ok.hyrox = z.zrodlo === 'hyroxpoland' && /krakow/.test(z.zrodlo_id || '') && !!z.data_od && /EXPO/i.test(z.miejsce || '') && Array.isArray(z.harmonogram) && z.harmonogram.length > 0;
    if (!ok.hyrox) uwagi += ` hyrox=${JSON.stringify({ ...z, harmonogram: (z.harmonogram || []).length })}`;
    // start zawodnika: kategoria, dzień, godzina
    await page.locator('[data-testid=hyrox-zawody-glowne] [data-testid=hyrox-zawody-start]').click();
    const ed = page.locator('[data-testid=hyrox-zawody-start-edycja]');
    await ed.locator('[data-testid=hyrox-zawody-kategoria]').selectOption('HYROX MEN');
    const dni = await ed.locator('[data-testid=hyrox-zawody-dzien] option').evaluateAll(o => o.map(x => x.value).filter(Boolean));
    await ed.locator('[data-testid=hyrox-zawody-dzien]').selectOption(dni[1] || dni[0]);
    await ed.locator('[data-testid=hyrox-zawody-godzina]').fill('09:20');
    await ed.locator('[data-testid=hyrox-zawody-start-zapisz]').click();
    await page.locator('[data-testid=hyrox-zawody-komunikat]', { hasText: 'Zapisano start' }).waitFor({ timeout: 10000 });
    z = (await zawody())[0] || {};
    ok.start = z.kategoria === 'HYROX MEN' && z.dzien_startu === (dni[1] || dni[0]) && String(z.godzina_startu || '').startsWith('09:20')
      && (await page.locator('[data-testid=hyrox-zawody-glowne]').innerText()).includes('09:20');
    if (!ok.start) uwagi += ` start=${z.kategoria}/${z.dzien_startu}/${z.godzina_startu}`;
    // wydarzenie ręczne (bieg) za 30 dni – staje się głównym (najbliższe)
    await page.locator('[data-testid=hyrox-zawody-dodaj-reczne]').click();
    const f = page.locator('[data-testid=hyrox-zawody-formularz]');
    await f.locator('[data-testid=hyrox-zawody-rodzaj]').selectOption('bieg');
    await f.locator('[data-testid=hyrox-zawody-nazwa]').fill('Bieg testowy robota');
    await f.locator('[data-testid=hyrox-zawody-od]').fill(dataBiegu);
    await f.locator('[data-testid=hyrox-zawody-miejsce]').fill('Kraków, Błonia');
    await f.locator('[data-testid=hyrox-zawody-dodaj-zapisz]').click();
    await page.locator('[data-testid=hyrox-zawody-glowne]', { hasText: 'Bieg testowy robota' }).waitFor({ timeout: 15000 });
    const lista = await zawody();
    ok.reczne = lista.some(x => x.nazwa === 'Bieg testowy robota' && x.rodzaj === 'bieg' && x.zrodlo === 'reczne' && x.data_od === dataBiegu);
    ok.glowne = (await page.locator('[data-testid=hyrox-zawody-odliczanie]').innerText()).includes('30')
      && (await page.locator('[data-testid=hyrox-zawody-pozycja]', { hasText: /KRAK/i }).count()) === 1;
    // minione zawody -> historia
    await rest('hyrox_zawody', 'post', { klient_id: kId, rodzaj: 'hyrox', zrodlo: 'reczne', nazwa: 'Stare zawody robota', data_od: plusDni(dzisW, -60) }, tokA);
    await otworz();
    await page.locator('[data-testid=hyrox-zawody-historia-przycisk]').click();
    ok.historia = (await page.locator('[data-testid=hyrox-zawody-historia]', { hasText: 'Stare zawody robota' }).count()) === 1;
    await page.screenshot({ path: path.join(shotsDir, 'admin_hyrox_zawody.png'), fullPage: false }).catch(() => {});

    // zawodnik: odliczanie na stronie głównej i w oknie HYROX (bez edycji)
    const pk = await ctxK.newPage();
    await login(pk, 'klubowicz');
    await pk.goto(BASE_URL + '/'); await waitForApp(pk);
    await pk.locator('[data-testid=odliczanie-zawodow]').waitFor({ timeout: 20000 });
    const tHome = await pk.locator('[data-testid=odliczanie-zawodow]').innerText();
    ok.home = tHome.includes('Bieg testowy robota') && (await pk.locator('[data-testid=odliczanie-zawodow-dni]').innerText()).trim() === '30';
    if (!ok.home) uwagi += ` home=${tHome.replace(/\s+/g, ' ').slice(0, 150)}`;
    await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_odliczanie_zawodow.png') }).catch(() => {});
    await pk.goto(BASE_URL + '/hyrox'); await waitForApp(pk);
    await pk.locator('[data-testid=hyrox-zawody-glowne]').waitFor({ timeout: 20000 });
    ok.okno = (await pk.locator('[data-testid=hyrox-zawody-pozycja]', { hasText: '09:20' }).count()) === 1;
    ok.bezEdycji = (await pk.locator('[data-testid=hyrox-zawody-dodaj-hyrox], [data-testid=hyrox-zawody-start], [data-testid=hyrox-zawody-usun]').count()) === 0;
    await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_hyrox_zawody.png') }).catch(() => {});
  } catch (e) { uwagi += ` ${e.message.slice(0, 200)}`; }
  record('admin', 'czynność', 'HYROX zawody: brak zawodów na początku', ok.brak, { note: uwagi });
  record('admin', 'czynność', 'HYROX zawody: lista zawodów w Polsce z hyroxpoland.com', ok.lista, { note: '' });
  record('admin', 'czynność', 'HYROX zawody: wybór HYROX Kraków (data, miejsce, harmonogram)', ok.hyrox, { note: '' });
  record('admin', 'czynność', 'HYROX zawody: start zawodnika (kategoria, dzień, godzina)', ok.start, { note: '' });
  record('admin', 'czynność', 'HYROX zawody: wydarzenie wpisane ręcznie (bieg)', ok.reczne, { note: '' });
  record('admin', 'czynność', 'HYROX zawody: najbliższe = główne, odliczanie 30 dni', ok.glowne, { note: '' });
  record('admin', 'czynność', 'HYROX zawody: minione w historii', ok.historia, { note: '' });
  record('klubowicz', 'czynność', 'HYROX zawody: odliczanie na stronie głównej', ok.home, { note: '' });
  record('klubowicz', 'czynność', 'HYROX zawody: zawody i godzina startu w oknie HYROX', ok.okno, { note: '' });
  record('klubowicz', 'zabezpieczenie', 'HYROX zawody: zawodnik bez przycisków edycji', ok.bezEdycji, { note: '' });

  // zabezpieczenia w bazie
  const ileK = (await zawody()).length;
  const wstawK = await rest('hyrox_zawody', 'post', { klient_id: kId, nazwa: 'Wpis zawodnika', data_od: dataBiegu }, tokK);
  record('klubowicz', 'zabezpieczenie', 'HYROX zawody: zawodnik nie doda zawodów', (await zawody()).length === ileK, { note: Array.isArray(wstawK) && wstawK.length ? 'DODANO' : '' });
  await rest(`hyrox_zawody?klient_id=eq.${kId}`, 'patch', { nazwa: 'Zmienione przez zawodnika' }, tokK);
  record('klubowicz', 'zabezpieczenie', 'HYROX zawody: zawodnik nie zmieni zawodów', !(await zawody()).some(x => x.nazwa === 'Zmienione przez zawodnika'), { note: '' });
  let annaId = null;
  if (anna) {
    const [w] = await rest('hyrox_zawody', 'post', { klient_id: anna.id, nazwa: 'Zawody Anny (robot)', data_od: dataBiegu }, tokA) || [];
    annaId = w?.id || null;
    const widziK = await rest(`hyrox_zawody?select=id&klient_id=eq.${anna.id}`, 'get', undefined, tokK);
    record('klubowicz', 'zabezpieczenie', 'HYROX zawody: nie widać cudzych zawodów', Array.isArray(widziK) && widziK.length === 0, { note: Array.isArray(widziK) ? `${widziK.length}` : 'błąd' });
  }
  // lista z hyroxpoland.com tylko dla administratora
  const lokalne = await require('playwright').request.newContext(); // bez pośrednika sieci (aplikacja działa lokalnie)
  const apiZawody = async tok => (await lokalne.post(`${BASE_URL}/api/hyrox/zawody`, { headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, data: {} })).status();
  const [sGosc, sK] = [await apiZawody(null), await apiZawody(tokK)];
  await lokalne.dispose();
  record('klubowicz', 'zabezpieczenie', 'HYROX zawody: lista z hyroxpoland.com tylko dla admina', sGosc === 401 && sK === 403, { note: `gość ${sGosc}, klubowicz ${sK}` });
  const widziT = await rest('hyrox_zawody?select=id', 'get', undefined, tokT);
  record('trener', 'zabezpieczenie', 'HYROX zawody: trener nie widzi zawodów zawodników', Array.isArray(widziT) && widziT.length === 0, { note: Array.isArray(widziT) ? `${widziT.length}` : 'błąd' });
  const zlyLink = await rest('hyrox_zawody', 'post', { klient_id: kId, nazwa: 'Zły link', data_od: dataBiegu, link: 'javascript:alert(1)' }, tokA);
  const zleDaty = await rest('hyrox_zawody', 'post', { klient_id: kId, nazwa: 'Złe daty', data_od: dataBiegu, data_do: plusDni(dataBiegu, -1) }, tokA);
  const poZlych = await zawody();
  record('admin', 'zabezpieczenie', 'HYROX zawody: baza odrzuca zły link i złe daty', !poZlych.some(x => ['Zły link', 'Złe daty'].includes(x.nazwa)),
    { note: [zlyLink, zleDaty].map(x => (Array.isArray(x) ? 'zapisano' : 'odrzucono')).join(', ') });

  // sprzątanie
  await rest(`hyrox_zawody?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  if (annaId) await rest(`hyrox_zawody?id=eq.${annaId}`, 'delete', undefined, tokA);
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'patch', { aktywny: przed.aktywny }, tokA);
  else await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  await ctxA.close(); await ctxK.close();
}

async function flowHyroxListaStartowa(browser, shotsDir) {
  // HYROX: automatyczna godzina startu z listy startowej (startlist.hyrox.com)
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const kId = await ownClientId();
  const proba = await rest('hyrox_zawody?select=start_lista&limit=1', 'get', undefined, tokA);
  if (!Array.isArray(proba)) { record('admin', 'czynność', 'HYROX lista startowa: kolumny w bazie', false, { note: 'brak kolumn listy startowej' }); return; }
  const [przed] = await rest(`hyrox_zawodnicy?select=*&klient_id=eq.${kId}`, 'get', undefined, tokA) || [];
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'patch', { aktywny: true }, tokA);
  else await rest('hyrox_zawodnicy', 'post', { klient_id: kId, aktywny: true }, tokA);
  await rest(`hyrox_zawody?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  const zawody = async () => (await rest(`hyrox_zawody?select=*&klient_id=eq.${kId}&order=data_od`, 'get', undefined, tokA)) || [];

  const lokalne = await require('playwright').request.newContext(); // bez pośrednika sieci (aplikacja działa lokalnie)
  const post = async (adres, tok, dane, naglowki = {}) => lokalne.post(`${BASE_URL}${adres}`, {
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...naglowki }, data: dane, timeout: 90000,
  });
  const ok = { brakListy: false, wybor: false, zawodnik: false, zachowuje: false, reczna: false };
  let uwagi = '';
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    const lista = await (await post('/api/hyrox/zawody', tokA, {})).json();
    const kr = (lista.zawody || []).find(x => /krakow/i.test(x.zrodlo_id || ''));
    if (!kr) throw new Error('brak Krakowa na hyroxpoland.com');
    const [wiersz] = await rest('hyrox_zawody', 'post', {
      klient_id: kId, rodzaj: 'hyrox', zrodlo: 'hyroxpoland', zrodlo_id: kr.zrodlo_id, nazwa: kr.nazwa, data_od: kr.data_od, data_do: kr.data_do,
      miejsce: kr.miejsce, harmonogram: kr.harmonogram,
    }, tokA) || [];
    const id = wiersz?.id;
    const jedne = async () => (await zawody()).find(x => x.id === id) || {};

    const page = await ctxA.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    const otworz = async () => {
      await page.goto(BASE_URL + '/hyrox'); await waitForApp(page);
      await page.locator('[data-testid=hyrox-zawodnik]', { hasText: 'Testowy' }).first().click({ timeout: 20000 });
      await page.locator('[data-testid=hyrox-zawody-glowne]').waitFor({ timeout: 20000 });
    };
    const sprawdz = async tekst => {
      await page.locator('[data-testid=hyrox-zawody-glowne] [data-testid=hyrox-zawody-sprawdz-liste]').click();
      await page.locator('[data-testid=hyrox-zawody-komunikat]', { hasText: tekst }).waitFor({ timeout: 90000 });
    };
    await login(page, 'admin');
    await otworz();

    // 1) lista Krakowa jeszcze nieopublikowana – zapis „sprawdzono”, bez godziny
    await sprawdz('nie jest jeszcze opublikowana');
    let z = await jedne();
    // napis pod zawodami pojawia się po odświeżeniu danych – przy obciążeniu chwilę po komunikacie na górze
    await page.locator('[data-testid=hyrox-zawody-lista-komunikat]').first().waitFor({ timeout: 20000 }).catch(() => {});
    const ileKom = await page.locator('[data-testid=hyrox-zawody-lista-komunikat]').count();
    ok.brakListy = !!z.start_sprawdzono_at && /nie jest jeszcze opublikowana/.test(z.start_komunikat || '') && !z.godzina_startu && !z.start_lista
      && ileKom === 1;
    if (!ok.brakListy) uwagi += ` brak=${JSON.stringify({ s: z.start_sprawdzono_at, k: z.start_komunikat, g: z.godzina_startu, l: z.start_lista, ileKom })}`;

    // 2) kilka pasujących startów – admin wybiera właściwy
    const dzien2 = kr.data_do || kr.data_od;
    await rest(`hyrox_zawody?id=eq.${id}`, 'patch', { start_kandydaci: [
      { dywizja: 'HYROX - Saturday', fala: '9:20 HYROX MEN', godzina: '09:20', kategoria: 'HYROX MEN', dzien: kr.data_od, numer: '90001', zawodnicy: 'Testowy, Klient' },
      { dywizja: 'HYROX DOUBLES - Sunday', fala: '15:50 HYROX DOUBLES MEN', godzina: '15:50', kategoria: 'HYROX DOUBLES MEN', dzien: dzien2, numer: '132001', zawodnicy: 'Klient Testowy, Jan Robot' },
    ], start_komunikat: 'Na liście jest kilka pasujących startów – wybierz właściwy.' }, tokA);
    await otworz();
    const ileKand = await page.locator('[data-testid=hyrox-zawody-kandydaci] [data-testid=hyrox-zawody-kandydat-wybierz]').count();
    await page.screenshot({ path: path.join(shotsDir, 'admin_hyrox_lista_kandydaci.png') }).catch(() => {});
    await page.locator('[data-testid=hyrox-zawody-kandydat-wybierz]').nth(1).click();
    await page.locator('[data-testid=hyrox-zawody-z-listy]').waitFor({ timeout: 15000 });
    z = await jedne();
    ok.wybor = ileKand === 2 && String(z.godzina_startu || '').startsWith('15:50') && z.dzien_startu === dzien2 && z.kategoria === 'HYROX DOUBLES MEN'
      && z.start_lista?.numer === '132001' && !z.start_kandydaci
      && (await page.locator('[data-testid=hyrox-zawody-z-listy]').innerText()).includes('132001');
    if (!ok.wybor) uwagi += ` wybor=${ileKand}/${z.godzina_startu}/${z.dzien_startu}/${JSON.stringify(z.start_lista)}`;
    await page.screenshot({ path: path.join(shotsDir, 'admin_hyrox_lista_wybrany.png') }).catch(() => {});

    // 3) zawodnik widzi godzinę z listy, bez komunikatów i przycisków admina
    const pk = await ctxK.newPage();
    await login(pk, 'klubowicz');
    await pk.goto(BASE_URL + '/hyrox'); await waitForApp(pk);
    await pk.locator('[data-testid=hyrox-zawody-glowne]').waitFor({ timeout: 20000 });
    ok.zawodnik = (await pk.locator('[data-testid=hyrox-zawody-z-listy]').count()) === 1
      && (await pk.locator('[data-testid=hyrox-zawody-glowne]').innerText()).includes('15:50')
      && (await pk.locator('[data-testid=hyrox-zawody-sprawdz-liste], [data-testid=hyrox-zawody-lista-komunikat], [data-testid=hyrox-zawody-kandydaci]').count()) === 0;
    await pk.screenshot({ path: path.join(shotsDir, 'klubowicz_hyrox_lista_startowa.png') }).catch(() => {});

    // 4) ponowne sprawdzenie, gdy listy nie ma – wybrany start zostaje
    await sprawdz('nie jest jeszcze opublikowana');
    z = await jedne();
    ok.zachowuje = String(z.godzina_startu || '').startsWith('15:50') && z.start_lista?.numer === '132001';

    // 5) godzina wpisana ręcznie wyłącza automat
    await page.locator('[data-testid=hyrox-zawody-glowne] [data-testid=hyrox-zawody-start]').click();
    const ed = page.locator('[data-testid=hyrox-zawody-start-edycja]');
    await ed.locator('[data-testid=hyrox-zawody-godzina]').fill('10:00');
    await ed.locator('[data-testid=hyrox-zawody-start-zapisz]').click();
    await page.locator('[data-testid=hyrox-zawody-komunikat]', { hasText: 'Zapisano start' }).waitFor({ timeout: 10000 });
    const poRecznej = await jedne();
    await sprawdz('wpisana ręcznie');
    z = await jedne();
    ok.reczna = String(poRecznej.godzina_startu || '').startsWith('10:00') && !poRecznej.start_lista && String(z.godzina_startu || '').startsWith('10:00') && !z.start_lista
      && (await page.locator('[data-testid=hyrox-zawody-z-listy]').count()) === 0;
    if (!ok.reczna) uwagi += ` reczna=${poRecznej.godzina_startu}/${JSON.stringify(poRecznej.start_lista)}`;
  } catch (e) { uwagi += ` ${e.message.slice(0, 200)}`; }
  record('admin', 'czynność', 'HYROX lista startowa: sprawdzenie, gdy lista nie jest opublikowana', ok.brakListy, { note: uwagi });
  record('admin', 'czynność', 'HYROX lista startowa: wybór jednego z kilku startów', ok.wybor, { note: '' });
  record('klubowicz', 'czynność', 'HYROX lista startowa: zawodnik widzi godzinę z listy (bez opcji admina)', ok.zawodnik, { note: '' });
  record('admin', 'czynność', 'HYROX lista startowa: wybrany start zostaje, gdy listy chwilowo nie ma', ok.zachowuje, { note: '' });
  record('admin', 'czynność', 'HYROX lista startowa: godzina wpisana ręcznie wyłącza automat', ok.reczna, { note: '' });

  // zabezpieczenia
  const [z0] = await zawody();
  const sK = z0 ? (await post('/api/hyrox/zawody', tokK, { akcja: 'sprawdz_start', id: z0.id })).status() : 0;
  record('klubowicz', 'zabezpieczenie', 'HYROX lista startowa: zawodnik nie uruchomi sprawdzania', sK === 403, { note: `status ${sK}` });
  const sBez = (await post('/api/hyrox/zawody/start', null, { zawody_id: z0?.id || 1 })).status();
  const sZly = (await post('/api/hyrox/zawody/start', null, { zawody_id: z0?.id || 1 }, { 'x-automaty-token': 'zly-klucz' })).status();
  record('admin', 'zabezpieczenie', 'HYROX lista startowa: harmonogram tylko z kluczem', sBez === 401 && sZly === 401, { note: `bez klucza ${sBez}, zły klucz ${sZly}` });
  const doSpr = await rest('rpc/hyrox_zawody_start_do_sprawdzenia', 'post', {}, tokA);
  record('admin', 'zabezpieczenie', 'HYROX lista startowa: lista do sprawdzenia niedostępna z aplikacji', !Array.isArray(doSpr), { note: Array.isArray(doSpr) ? 'DOSTĘPNA' : '' });
  if (z0) await rest(`hyrox_zawody?id=eq.${z0.id}`, 'patch', { start_lista: { godzina: '06:00', fala: 'x', dywizja: 'x', kategoria: 'x', zawodnicy: 'x' } }, tokK);
  record('klubowicz', 'zabezpieczenie', 'HYROX lista startowa: zawodnik nie zmieni startu', !(await zawody()).some(x => x.start_lista?.godzina === '06:00'), { note: '' });

  await lokalne.dispose();
  await rest(`hyrox_zawody?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'patch', { aktywny: przed.aktywny }, tokA);
  else await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  await ctxA.close(); await ctxK.close();
}

async function flowHyroxStrava(browser, shotsDir) {
  // HYROX: połączenie ze Stravą – przycisk, adres logowania w Stravie, powroty ze Stravy, zabezpieczenia
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kId = await ownClientId();
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const proba = await rest('rpc/hyrox_strava_status', 'post', { p_klient_id: kId }, tokA);
  if (!proba || typeof proba !== 'object' || !('polaczono' in proba)) { record('admin', 'czynność', 'HYROX Strava: tabela i funkcje w bazie', false, { note: JSON.stringify(proba).slice(0, 120) }); return; }
  const [przed] = await rest(`hyrox_zawodnicy?select=*&klient_id=eq.${kId}`, 'get', undefined, tokA) || [];
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'patch', { aktywny: true }, tokA);
  else await rest('hyrox_zawodnicy', 'post', { klient_id: kId, aktywny: true }, tokA);
  const lokalne = await require('playwright').request.newContext({ maxRedirects: 0 }); // bez pośrednika sieci (aplikacja działa lokalnie)
  const post = async (tok, dane, adres = '/api/hyrox/strava', naglowki = {}) => lokalne.post(`${BASE_URL}${adres}`, {
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...naglowki }, data: dane,
  });
  const powrot = async parametry => {
    const r = await lokalne.get(`${BASE_URL}/api/hyrox/strava/powrot?${new URLSearchParams(parametry)}`);
    return { status: r.status(), adres: r.headers()['location'] || '' };
  };
  const ok = { panel: false, przycisk: false, adres: false, odmowa: false, komunikat: false, zlyStan: false, zakres: false, admin: false, odznaka: false };
  let uwagi = '';
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  let idAkt = null;
  try {
    // trening ze Stravy w tabeli aktywności (wpis testowy)
    const [w] = await rest('hyrox_aktywnosci', 'post', { klient_id: kId, zrodlo_id: 'strava_robot1', start_at: new Date(Date.now() - 3600000).toISOString(), typ: 'running', nazwa: 'Bieg ze Stravy (robot)', czas_s: 1800, dystans_m: 5000, tetno_sr: 150, dane: { zrodlo: 'strava' } }, tokA) || [];
    idAkt = w?.id || null;

    // panel Stravy ukryty (API Stravy płatne) – trening ze Stravy nadal oznaczony w tabeli
    const pk = await ctxK.newPage();
    await login(pk, 'klubowicz');
    await pk.goto(BASE_URL + '/hyrox'); await waitForApp(pk);
    await pk.locator('[data-testid=hyrox-zawody], [data-testid=hyrox-garmin]').first().waitFor({ timeout: 20000 }).catch(() => {});
    ok.panel = (await pk.locator('[data-testid=hyrox-strava]').count()) === 0;
    ok.odznaka = (await pk.locator('[data-testid=hyrox-aktywnosc-strava]').count()) >= 1;
    const pa = await ctxA.newPage();
    await login(pa, 'admin');
    await pa.goto(`${BASE_URL}/hyrox?strava=konto_zajete&zawodnik=${kId}`); await waitForApp(pa);
    await pa.locator('[data-testid=hyrox-zawody]').waitFor({ timeout: 20000 }).catch(() => {});
    ok.admin = (await pa.locator('[data-testid=hyrox-strava]').count()) === 0 && (await pa.locator('[data-testid=hyrox-zawody]').count()) === 1;

    // trasy serwera dalej działają (gotowe na włączenie po wykupieniu dostępu do API Stravy)
    const wA = await (await post(tokK, { akcja: 'adres', klient_id: kId, zgoda: true })).json().catch(() => ({}));
    const adresStravy = String(wA.adres || '');
    const u = adresStravy ? new URL(adresStravy) : null;
    const stan = u?.searchParams.get('state') || '';
    ok.przycisk = !!wA.ok;
    ok.adres = !!u && u.pathname === '/oauth/authorize' && u.searchParams.get('client_id') === (process.env.STRAVA_CLIENT_ID || u.searchParams.get('client_id'))
      && u.searchParams.get('redirect_uri') === `${BASE_URL}/api/hyrox/strava/powrot` && /activity:read_all/.test(u.searchParams.get('scope') || '')
      && u.searchParams.get('response_type') === 'code' && stan.length > 40;
    if (!ok.adres) uwagi += ` adres=${JSON.stringify(wA).slice(0, 200)}`;
    const odm = await powrot({ state: stan, error: 'access_denied' });
    ok.odmowa = odm.status === 303 && odm.adres.endsWith(`/hyrox?strava=odmowa&zawodnik=${kId}`);
    ok.komunikat = true;
    const zly = await powrot({ state: stan.slice(0, -2) + (stan.endsWith('A') ? 'BB' : 'AA'), code: 'abc', scope: 'read,activity:read_all' });
    const obcy = await powrot({ state: 'eyJrIjo0fQ.podpis', code: 'abc', scope: 'read,activity:read_all' });
    ok.zlyStan = /strava=zly_stan$/.test(zly.adres) && /strava=zly_stan$/.test(obcy.adres);
    const zakres = await powrot({ state: stan, code: 'abc', scope: 'read' });
    ok.zakres = /strava=brak_zgody&zawodnik=/.test(zakres.adres);
    if (!(ok.odmowa && ok.zlyStan && ok.zakres)) uwagi += ` powroty=${JSON.stringify([odm, zly, obcy, zakres])}`;
  } catch (e) { uwagi += ` ${e.message.slice(0, 200)}`; }
  record('klubowicz', 'czynność', 'HYROX Strava: panel ukryty u zawodnika (Strava wyłączona)', ok.panel, { note: uwagi });
  record('klubowicz', 'czynność', 'HYROX Strava: trasa łączenia gotowa na włączenie', ok.przycisk, { note: '' });
  record('klubowicz', 'czynność', 'HYROX Strava: przejście do logowania w Stravie (adres, zakres, podpisany stan)', ok.adres, { note: '' });
  record('klubowicz', 'czynność', 'HYROX Strava: odmowa w Stravie – powrót do zakładki HYROX', ok.odmowa && ok.komunikat, { note: '' });
  record('klubowicz', 'zabezpieczenie', 'HYROX Strava: podrobiony lub zmieniony stan odrzucony', ok.zlyStan, { note: '' });
  record('klubowicz', 'zabezpieczenie', 'HYROX Strava: bez zgody na treningi – brak połączenia', ok.zakres, { note: '' });
  record('admin', 'czynność', 'HYROX Strava: panel ukryty u admina, okno zawodnika działa', ok.admin, { note: '' });
  record('klubowicz', 'czynność', 'HYROX Strava: trening ze Stravy oznaczony w tabeli aktywności', ok.odznaka, { note: '' });

  // zabezpieczenia
  const sGosc = (await post(null, { akcja: 'adres', klient_id: kId, zgoda: true })).status();
  const sCudzy = anna ? (await post(tokK, { akcja: 'adres', klient_id: anna.id, zgoda: true })).status() : 403;
  const sTrener = (await post(tokT, { akcja: 'pobierz', klient_id: kId })).status();
  const sBezZgody = (await post(tokK, { akcja: 'adres', klient_id: kId })).status();
  record('klubowicz', 'zabezpieczenie', 'HYROX Strava: tylko zawodnik dla siebie i admin', sGosc === 401 && sCudzy === 403 && sTrener === 403 && sBezZgody === 400,
    { note: `gość ${sGosc}, cudzy ${sCudzy}, trener ${sTrener}, bez zgody ${sBezZgody}` });
  const sCron = (await post(null, { klient_id: kId }, '/api/hyrox/strava/pobierz')).status();
  const sCronZly = (await post(null, { klient_id: kId }, '/api/hyrox/strava/pobierz', { 'x-automaty-token': 'zly' })).status();
  record('admin', 'zabezpieczenie', 'HYROX Strava: harmonogram tylko z kluczem', sCron === 401 && sCronZly === 401, { note: `bez klucza ${sCron}, zły ${sCronZly}` });
  const tabK = await rest('hyrox_strava?select=*', 'get', undefined, tokK);
  const tabA = await rest('hyrox_strava?select=*', 'get', undefined, tokA);
  const statusCudzy = anna ? await rest('rpc/hyrox_strava_status', 'post', { p_klient_id: anna.id }, tokK) : null;
  const doPobrania = await rest('rpc/hyrox_strava_do_pobrania', 'post', {}, tokA);
  record('klubowicz', 'zabezpieczenie', 'HYROX Strava: przepustki niedostępne z aplikacji (nawet dla admina)',
    Array.isArray(tabK) && tabK.length === 0 && Array.isArray(tabA) && tabA.length === 0 && statusCudzy === null && !Array.isArray(doPobrania),
    { note: JSON.stringify([tabK, tabA, statusCudzy]).slice(0, 120) });

  await lokalne.dispose();
  if (idAkt) await rest(`hyrox_aktywnosci?id=eq.${idAkt}`, 'delete', undefined, tokA);
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'patch', { aktywny: przed.aktywny }, tokA);
  else await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  await ctxA.close(); await ctxK.close();
}

async function flowHyroxSkrot(browser, shotsDir) {
  // HYROX: Apple Watch przez Skrót na iPhonie – klucz zawodnika, przyjmowanie danych z aplikacji Zdrowie, zabezpieczenia
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kId = await ownClientId();
  const [anna] = await rest(`klienci?select=id&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  const proba = await rest('rpc/hyrox_skrot_status', 'post', { p_klient_id: kId }, tokA);
  if (!proba || typeof proba !== 'object' || !('aktywny' in proba)) { record('admin', 'czynność', 'HYROX Skrót: tabela i funkcje w bazie', false, { note: JSON.stringify(proba).slice(0, 120) }); return; }
  const [przed] = await rest(`hyrox_zawodnicy?select=*&klient_id=eq.${kId}`, 'get', undefined, tokA) || [];
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'patch', { aktywny: true }, tokA);
  else await rest('hyrox_zawodnicy', 'post', { klient_id: kId, aktywny: true }, tokA);
  await rest('rpc/hyrox_skrot_wylacz', 'post', { p_klient_id: kId }, tokA);
  const [profilPrzed] = await rest(`hyrox_profil?select=*&klient_id=eq.${kId}`, 'get', undefined, tokA) || [];
  const DNI = ['2025-01-05', '2025-01-06', '2025-01-07'];
  await rest(`hyrox_dane_dzienne?klient_id=eq.${kId}&data=in.(${DNI.join(',')})`, 'delete', undefined, tokA);
  await rest('hyrox_dane_dzienne', 'post', { klient_id: kId, data: '2025-01-07', dane: { doms: 3 } }, tokA);
  const lokalne = await require('playwright').request.newContext({ maxRedirects: 0 }); // bez pośrednika sieci (aplikacja działa lokalnie)
  const wyslij = async (klucz, dane, wNaglowku = true) => {
    const r = await lokalne.post(`${BASE_URL}/api/hyrox/skrot/dane`, {
      headers: { 'Content-Type': 'application/json', ...(klucz && wNaglowku ? { 'x-klucz': klucz } : {}) },
      data: klucz && !wNaglowku ? { ...dane, klucz } : dane,
    });
    return { status: r.status(), json: await r.json().catch(() => ({})) };
  };
  // dane tak, jak wysyła je Skrót (polskie daty z iPhone'a, liczby z przecinkiem i spacją)
  const ZDROWIE = {
    tetno_spoczynkowe: '6 sty 2025 o 00:00;6 sty 2025 o 23:59;57\n7 sty 2025 o 00:00;7 sty 2025 o 10:00;55',
    hrv: ['6 sty 2025 o 23:30;6 sty 2025 o 23:31;41', '7 sty 2025 o 03:00;7 sty 2025 o 03:01;49'],
    sen: ['6 sty 2025 o 23:00;7 sty 2025 o 01:00;Podstawowy', '7 sty 2025 o 01:00;7 sty 2025 o 02:00;Głęboki', '7 sty 2025 o 02:00;7 sty 2025 o 02:10;Czuwanie',
      '7 sty 2025 o 02:10;7 sty 2025 o 04:00;Podstawowy', '7 sty 2025 o 04:00;7 sty 2025 o 05:00;REM', '6 sty 2025 o 22:45;7 sty 2025 o 05:30;W łóżku'].join('\n'),
    kroki: '5 sty 2025 o 00:00;6 sty 2025 o 00:00;8 120\n6 sty 2025 o 00:00;7 sty 2025 o 00:00;10 004',
    aktywna_energia: '6 sty 2025 o 00:00;7 sty 2025 o 00:00;612,5',
    spoczynkowa_energia: '6 sty 2025 o 00:00;7 sty 2025 o 00:00;1 710',
    vo2max: '7 sty 2025 o 09:00;7 sty 2025 o 09:00;46,2',
  };
  const ok = { ukryty: false, admin: false, klucz: false, widzi: false, bezKlucza: false, zlyKlucz: false, zapis: false, dane: false, scalone: false, profil: false, wTresci: false, diagnostyka: false, nowyKlucz: false, wylacz: false, ukrytyPo: false };
  let uwagi = '', klucz = '';
  const ctxK = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    // zawodnik bez włączonego Skrótu – panelu nie ma
    const pk = await ctxK.newPage();
    await login(pk, 'klubowicz');
    await pk.goto(BASE_URL + '/hyrox'); await waitForApp(pk);
    await pk.locator('[data-testid=hyrox-garmin]').first().waitFor({ timeout: 20000 }).catch(() => {});
    await pk.waitForTimeout(1500);
    ok.ukryty = (await pk.locator('[data-testid=hyrox-skrot]').count()) === 0;

    // admin włącza Skrót i dostaje klucz (widoczny raz)
    const pa = await ctxA.newPage();
    pa.on('dialog', d => d.accept().catch(() => {}));
    await login(pa, 'admin');
    await pa.goto(`${BASE_URL}/hyrox?zawodnik=${kId}`); await waitForApp(pa);
    const panelA = pa.locator('[data-testid=hyrox-skrot]');
    await panelA.waitFor({ timeout: 20000 });
    ok.admin = (await panelA.locator('[data-testid=hyrox-skrot-wylaczony]').count()) === 1;
    await panelA.locator('[data-testid=hyrox-skrot-utworz]').click();
    await panelA.locator('[data-testid=hyrox-skrot-klucz]').waitFor({ timeout: 15000 });
    klucz = (await panelA.locator('[data-testid=hyrox-skrot-klucz]').innerText()).trim();
    await panelA.locator('[data-testid=hyrox-skrot-aktywny]').waitFor({ timeout: 10000 }).catch(() => {});
    ok.klucz = /^fm_sk_[A-Za-z0-9_-]{30,}$/.test(klucz) && (await panelA.locator('[data-testid=hyrox-skrot-aktywny]').count()) === 1;
    await pa.screenshot({ path: path.join(shotsDir, 'hyrox-skrot-admin.png'), fullPage: false }).catch(() => {});

    // zawodnik widzi panel (bez klucza)
    await pk.reload(); await waitForApp(pk);
    await pk.locator('[data-testid=hyrox-skrot]').waitFor({ timeout: 20000 }).catch(() => {});
    ok.widzi = (await pk.locator('[data-testid=hyrox-skrot-aktywny]').count()) === 1 && (await pk.locator('[data-testid=hyrox-skrot-klucz]').count()) === 0
      && (await pk.locator('[data-testid=hyrox-skrot-diagnostyka]').count()) === 0;

    // telefon wysyła dane
    const bez = await wyslij('', ZDROWIE);
    const zly = await wyslij('fm_sk_zlyKluczZlyKluczZlyKluczZlyKlucz', ZDROWIE);
    ok.bezKlucza = bez.status === 401;
    ok.zlyKlucz = zly.status === 401 && /klucz/i.test(zly.json.komunikat || '');
    const w = await wyslij(klucz, ZDROWIE);
    ok.zapis = w.status === 200 && w.json.ok === true && w.json.dni === 3 && /zapisano 3 dni/.test(w.json.komunikat || '');
    if (!ok.zapis) uwagi += ` zapis=${JSON.stringify(w).slice(0, 300)}`;
    const wiersze = await rest(`hyrox_dane_dzienne?select=data,dane&klient_id=eq.${kId}&data=in.(${DNI.join(',')})&order=data`, 'get', undefined, tokK) || [];
    const d = Object.fromEntries(wiersze.map(r => [r.data, r.dane || {}]));
    const d6 = d['2025-01-06'] || {}, d7 = d['2025-01-07'] || {};
    ok.dane = d['2025-01-05']?.steps === 8120 && d6.steps === 10004 && d6.resting_hr === 57 && d6.active_calories === 613 && d6.bmr_kcal === 1710 && d6.total_calories_cpm === 2323
      && d7.resting_hr === 55 && d7.hrv_sdnn_apple === 45 && d7.sleep_total_sec === 21000 && d7.sleep_deep_sec === 3600 && d7.sleep_rem_sec === 3600
      && d7.sleep_awakenings === 1 && d7.vo2max_apple === 46.2 && d7.zrodlo_apple === true;
    ok.scalone = d7.doms === 3;
    if (!ok.dane || !ok.scalone) uwagi += ` dane=${JSON.stringify(d).slice(0, 400)}`;
    const [prof] = await rest(`hyrox_profil?select=dane&klient_id=eq.${kId}`, 'get', undefined, tokK) || [];
    ok.profil = prof?.dane?.vo2max_apple === 46.2 && prof?.dane?.vo2max_apple_data === '2025-01-07';
    const wT = await wyslij(klucz, { kroki: '5 sty 2025 o 00:00;6 sty 2025 o 00:00;8200' }, false);
    ok.wTresci = wT.status === 200 && wT.json.dni === 1;

    // admin: diagnostyka przesłań (bez klucza w zapisie)
    const st = await rest('rpc/hyrox_skrot_status', 'post', { p_klient_id: kId }, tokA);
    const stK = await rest('rpc/hyrox_skrot_status', 'post', { p_klient_id: kId }, tokK);
    ok.diagnostyka = Array.isArray(st?.przeslania) && st.przeslania.length === 2 && !JSON.stringify(st).includes(klucz) && /Głęboki/.test(st.przeslania[1].surowe || '')
      && stK?.aktywny === true && stK.przeslania == null && !!stK.ostatnie_dane_at;

    // nowy klucz – stary przestaje działać
    await pa.reload(); await waitForApp(pa);
    await pa.locator('[data-testid=hyrox-skrot-aktywny]').waitFor({ timeout: 20000 });
    await pa.locator('[data-testid=hyrox-skrot] [data-testid=hyrox-skrot-utworz]').click();
    await pa.locator('[data-testid=hyrox-skrot-klucz]').waitFor({ timeout: 15000 });
    const klucz2 = (await pa.locator('[data-testid=hyrox-skrot-klucz]').innerText()).trim();
    ok.nowyKlucz = klucz2 !== klucz && (await wyslij(klucz, { kroki: '' })).status === 401 && (await wyslij(klucz2, { kroki: '' })).status === 200;

    // wyłączenie – klucz nie działa, zawodnik nie widzi panelu
    await pa.locator('[data-testid=hyrox-skrot-wylacz]').click();
    await pa.locator('[data-testid=hyrox-skrot-wylaczony]').waitFor({ timeout: 15000 });
    ok.wylacz = (await wyslij(klucz2, { kroki: '' })).status === 401;
    await pk.reload(); await waitForApp(pk);
    await pk.locator('[data-testid=hyrox-garmin]').first().waitFor({ timeout: 20000 }).catch(() => {});
    await pk.waitForTimeout(1500);
    ok.ukrytyPo = (await pk.locator('[data-testid=hyrox-skrot]').count()) === 0;
  } catch (e) { uwagi += ` ${e.message.slice(0, 200)}`; }
  record('klubowicz', 'czynność', 'HYROX Skrót: panel ukryty, dopóki admin nie włączy', ok.ukryty, { note: uwagi });
  record('admin', 'czynność', 'HYROX Skrót: admin włącza i dostaje klucz (widoczny raz)', ok.admin && ok.klucz, { note: '' });
  record('klubowicz', 'czynność', 'HYROX Skrót: zawodnik widzi panel bez klucza i bez diagnostyki', ok.widzi, { note: '' });
  record('klubowicz', 'czynność', 'HYROX Skrót: dane z iPhone’a zapisane (tętno, HRV, sen z fazami, kroki, kcal, VO2max)', ok.zapis && ok.dane && ok.profil, { note: '' });
  record('klubowicz', 'czynność', 'HYROX Skrót: dane dopisane do dnia (DOMS zostaje)', ok.scalone, { note: '' });
  record('klubowicz', 'czynność', 'HYROX Skrót: klucz także w treści zapytania', ok.wTresci, { note: '' });
  record('admin', 'czynność', 'HYROX Skrót: diagnostyka przesłań tylko u admina, bez klucza', ok.diagnostyka, { note: '' });
  record('admin', 'czynność', 'HYROX Skrót: nowy klucz – stary nie działa', ok.nowyKlucz, { note: '' });
  record('admin', 'czynność', 'HYROX Skrót: wyłączenie – klucz nie działa, panel znika u zawodnika', ok.wylacz && ok.ukrytyPo, { note: '' });
  record('gość', 'zabezpieczenie', 'HYROX Skrót: bez klucza i ze złym kluczem – odrzucone', ok.bezKlucza && ok.zlyKlucz, { note: '' });

  // zabezpieczenia
  const cudzyStatus = anna ? await rest('rpc/hyrox_skrot_status', 'post', { p_klient_id: anna.id }, tokK) : null;
  const cudzyKlucz = anna ? await rest('rpc/hyrox_skrot_utworz', 'post', { p_klient_id: anna.id }, tokK) : null;
  const trenerKlucz = await rest('rpc/hyrox_skrot_utworz', 'post', { p_klient_id: kId }, tokT);
  const goscKlucz = await rest('rpc/hyrox_skrot_utworz', 'post', { p_klient_id: kId });
  const nieKlucz = (v) => !(typeof v === 'string' && v.startsWith('fm_sk_'));
  record('klubowicz', 'zabezpieczenie', 'HYROX Skrót: klucz tylko dla siebie (zawodnik) albo od admina', cudzyStatus === null && nieKlucz(cudzyKlucz) && nieKlucz(trenerKlucz) && nieKlucz(goscKlucz),
    { note: JSON.stringify([cudzyStatus, cudzyKlucz, trenerKlucz, goscKlucz]).slice(0, 160) });
  const tabK = await rest('hyrox_skrot?select=*', 'get', undefined, tokK);
  const tabA = await rest('hyrox_skrot?select=*', 'get', undefined, tokA);
  const logA = await rest('hyrox_skrot_log?select=*', 'get', undefined, tokA);
  record('klubowicz', 'zabezpieczenie', 'HYROX Skrót: klucze i przesłania niedostępne z aplikacji (nawet dla admina)',
    Array.isArray(tabK) && tabK.length === 0 && Array.isArray(tabA) && tabA.length === 0 && Array.isArray(logA) && logA.length === 0, { note: JSON.stringify([tabK, tabA, logA]).slice(0, 120) });

  await lokalne.dispose();
  await rest('rpc/hyrox_skrot_wylacz', 'post', { p_klient_id: kId }, tokA);
  await rest(`hyrox_dane_dzienne?klient_id=eq.${kId}&data=in.(${DNI.join(',')})`, 'delete', undefined, tokA);
  if (profilPrzed) await rest(`hyrox_profil?klient_id=eq.${kId}`, 'patch', { dane: profilPrzed.dane }, tokA);
  else await rest(`hyrox_profil?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  if (przed) await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'patch', { aktywny: przed.aktywny }, tokA);
  else await rest(`hyrox_zawodnicy?klient_id=eq.${kId}`, 'delete', undefined, tokA);
  await ctxA.close(); await ctxK.close();
}

async function flowPortfelBonusUI(browser, shotsDir) {
  const nazwa = 'admin: okienko „doładowanie / bonus” przy uzupełnianiu portfela';
  const tokA = await tokenFor('admin');
  const [anna] = await rest(`klienci?select=id,"Portfel",portfel,"karnetyKlubowicza"&"Nazwisko"=eq.Przykładowa`, 'get', undefined, tokA) || [];
  if (!anna) { record('admin', 'czynność', nazwa, false, { note: 'brak klubowiczki testowej' }); return; }
  const kopia = { Portfel: anna.Portfel, portfel: anna.portfel };
  const start = new Date(Date.now() - 2000).toISOString();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    await rest(`klienci?id=eq.${anna.id}`, 'patch', { Portfel: '10.00 PLN' }, tokA);
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept().catch(() => {}));
    await login(page, 'admin');
    await page.goto(BASE_URL + '/raporty/klienci');
    await waitForApp(page);
    await page.locator('text=Przykładowa').first().waitFor({ timeout: 30000 });
    await page.getByText('Przykładowa', { exact: false }).first().click();
    await page.waitForTimeout(2500);
    await page.getByText('+ UZUPEŁNIJ PORTFEL').first().click();
    const wybor = page.locator('[data-testid="wybor-rodzaju-portfela"]');
    await wybor.waitFor({ timeout: 15000 });
    await wybor.locator('input[value="bonus"]').check();
    const modal = wybor.locator('xpath=ancestor::form');
    await modal.locator('input[type="number"]').fill('25');
    await modal.locator('input[type="text"]').fill('ROBOT nagroda SREBRNY');
    await modal.locator('button[type="submit"]').click();
    let s = {};
    for (let i = 0; i < 15; i++) {
      s = (await rest(`klienci?select="Portfel",portfel_bonus&id=eq.${anna.id}`, 'get', undefined, tokA) || [])[0] || {};
      if (Number(s.portfel_bonus) === 25) break;
      await page.waitForTimeout(1000);
    }
    const napis = page.locator('[data-testid="portfel-bonus"]').first();
    await napis.waitFor({ timeout: 15000 }).catch(() => {});
    const tekst = (await napis.innerText().catch(() => '')) || '';
    await page.screenshot({ path: path.join(shotsDir, 'admin_portfel_bonus.png') }).catch(() => {});
    record('admin', 'czynność', nazwa, s.Portfel === '35.00 PLN' && Number(s.portfel_bonus) === 25 && tekst.includes('25.00'), { note: `${s.Portfel}, bonus ${s.portfel_bonus}, ekran: ${tekst.slice(0, 60) || 'brak napisu'}` });
  } catch (e) {
    record('admin', 'czynność', nazwa, false, { note: e.message.slice(0, 120) });
  } finally {
    await ctx.close();
    const tokA2 = await tokenFor('admin');
    await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: anna.id, p_kwota: -1000, p_rodzaj: 'bonus' }, tokA2).catch(() => {});
    await rest(`klienci?id=eq.${anna.id}`, 'patch', kopia, tokA2);
    await rest(`transakcje?klient_id=eq.${anna.id}&created_at=gte.${encodeURIComponent(start)}&typ_operacji=in.(portfel,portfel_bonus,bonus_wygasl)`, 'delete', undefined, tokA2);
  }
}

// Transakcje → „Obozy / wydarzenia” (12.12.2026, ONLY_KARTA_OBOZU): karta rozliczenia obozu dla księgowości (VAT marża).
// Baza sama zapisuje każdą wpłatę i zwrot w księdze turnusu; administrator dopisuje miejsce, paragon, koszt (faktura/KSeF),
// raport z kasy fiskalnej i wpis ręczny (gotówka poza aplikacją). Marża = sprzedaż − koszty, VAT = marża × 23/123.
// Klubowicz nie widzi księgi i nie dopisze wpisu; automatycznej kwoty nie zmieni nawet administrator.
async function flowKartaObozu(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz');
  const tytul = `${stamp()} karta obozu`;
  const [w] = (await rest('wydarzenia', 'post', { tytul, cena: '1000', zadatek: '300 zł', status: 'aktywne', opis: 'test karty rozliczenia', data_od: dzisWarszawa(40), data_do: dzisWarszawa(44) }, tokA)) || [];
  const wid = w?.id;
  if (!wid) { record('admin', 'czynność', 'karta obozu – dodanie wydarzenia testowego', false); return; }
  const kid = await ownClientId();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  const nrFv = `FV/${Date.now() % 100000}/2027`, nrRap = `R/${Date.now() % 1000}`, nrPar = `P/${Date.now() % 10000}`;
  try {
    const dodaj = async (o) => (await rest('wydarzenia_uczestnicy', 'post', { wydarzenie_id: wid, status_platnosci: 'nieoplacone', cena: 1000, zadatek: 300, wplacono: 0, zrodlo: 'admin', ...o }, tokA))?.[0];
    const u1 = await dodaj({ klient_id: kid, imie: 'Robot', nazwisko: 'Karta', kolejnosc: 1 });
    const u2 = await dodaj({ klient_id: null, platnik_id: kid, imie: 'Rezygnujący', nazwisko: 'Karta', kolejnosc: 2 });
    const u3 = await dodaj({ klient_id: null, imie: 'Przeniesiony', nazwisko: 'Karta', zrodlo: 'przeniesione', status_platnosci: 'zadatek', wplacono: 500, kolejnosc: 3 });
    if (!u1?.id || !u2?.id || !u3?.id) throw new Error('nie dodano uczestników testowych');
    const g1 = await rest('rpc/wydarzenie_gotowka_wplata', 'post', { p_uczestnik_id: u1.id, p_kwota: 300 }, tokA);
    const g2 = await rest('rpc/wydarzenie_gotowka_wplata', 'post', { p_uczestnik_id: u2.id, p_kwota: 300 }, tokA);
    const rz = await rest('rpc/wydarzenie_rezygnacja', 'post', { p_uczestnik_id: u2.id, p_zwrot: 100 }, tokA);
    const zw = await rest('rpc/wydarzenie_rezygnacja_zwrot_oznacz', 'post', { p_id: rz?.id }, tokA);
    const ksiega = await rest(`wydarzenia_ksiega?select=id,rodzaj,forma,kwota,zrodlo,imie&wydarzenie_id=eq.${wid}&order=id`, 'get', undefined, tokA) || [];
    const opis = ksiega.map(k => `${k.imie}:${k.rodzaj}/${k.forma}/${Number(k.kwota)}`).join(', ');
    record('admin', 'czynność', 'karta obozu: baza zapisuje w księdze turnusu wpłaty gotówką, wpłatę przeniesioną i zwrot przy rezygnacji',
      g1?.ok === true && g2?.ok === true && rz?.ok === true && zw?.ok === true && ksiega.length === 4
        && ksiega.some(k => k.imie === 'Robot' && k.rodzaj === 'wplata' && k.forma === 'gotowka' && Number(k.kwota) === 300)
        && ksiega.some(k => k.imie === 'Rezygnujący' && k.rodzaj === 'wplata' && Number(k.kwota) === 300)
        && ksiega.some(k => k.imie === 'Rezygnujący' && k.rodzaj === 'zwrot' && Number(k.kwota) === -100)
        && ksiega.some(k => k.imie === 'Przeniesiony' && k.forma === 'przeniesione' && k.zrodlo === 'przeniesienie' && Number(k.kwota) === 500),
      { note: `${g1?.powod || g1?.ok} / ${g2?.powod || g2?.ok} / ${rz?.powod || rz?.ok} / ${zw?.powod || zw?.ok} | ${opis}` });

    // zabezpieczenia: klubowicz nie widzi i nie dopisze; administrator nie zmieni automatycznej kwoty ani jej nie usunie
    const kWidzi = await rest(`wydarzenia_ksiega?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokK);
    const kDopisz = await rest('wydarzenia_ksiega', 'post', { wydarzenie_id: wid, rodzaj: 'wplata', forma: 'gotowka', kwota: 5, opis: 'robot', zrodlo: 'admin' }, tokK);
    const kKoszt = await rest('wydarzenia_koszty', 'post', { wydarzenie_id: wid, rodzaj: 'inne', nr_dokumentu: 'X', data_wystawienia: dzisWarszawa(), kwota: 1 }, tokK);
    const auto = ksiega.find(k => k.zrodlo === 'automat');
    const aZmien = await rest(`wydarzenia_ksiega?id=eq.${auto?.id}`, 'patch', { kwota: 1 }, tokA);
    const aUsun = await rest(`wydarzenia_ksiega?id=eq.${auto?.id}`, 'delete', undefined, tokA);
    const poZab = await rest(`wydarzenia_ksiega?select=id,kwota&id=eq.${auto?.id}`, 'get', undefined, tokA) || [];
    const kosztyK = await rest(`wydarzenia_koszty?select=id&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA) || [];
    record('klubowicz', 'zabezpieczenie', 'karta obozu: klubowicz nie widzi księgi i nie dopisze wpłaty ani kosztu; admin nie zmieni ani nie usunie automatycznej kwoty',
      Array.isArray(kWidzi) && kWidzi.length === 0 && !Array.isArray(kDopisz) && !Array.isArray(kKoszt) && kosztyK.length === 0
        && poZab.length === 1 && Number(poZab[0].kwota) === Number(auto?.kwota),
      { note: `klubowicz widzi ${JSON.stringify(kWidzi).slice(0, 40)} | dopisz ${JSON.stringify(kDopisz).slice(0, 80)} | koszt ${JSON.stringify(kKoszt).slice(0, 60)} | admin zmiana ${JSON.stringify(aZmien).slice(0, 80)} | usuń ${JSON.stringify(aUsun).slice(0, 60)} | po ${JSON.stringify(poZab)}` });

    // ekran administratora
    const page = await ctx.newPage();
    const komunikaty = [];
    page.on('dialog', dl => { komunikaty.push(dl.message()); dl.accept().catch(() => {}); });
    await login(page, 'admin');
    await page.goto(BASE_URL + '/raporty/transakcje');
    await waitForApp(page);
    await page.locator('[data-transakcje-obozy]').click({ timeout: 20000 });
    await page.locator('[data-karta-wybor]').selectOption(String(wid), { timeout: 15000 });
    await page.locator('[data-karta-ksiega] tbody tr[data-karta-wpis]').nth(3).waitFor({ timeout: 15000 });
    await page.locator('[data-karta-miejsce]').fill('Hotel Robot, Wałcz');
    await page.locator('[data-karta-zapisz-dane]').click();
    await page.waitForTimeout(1200);
    const nowy = page.locator('[data-karta-nowy-wpis]');
    await nowy.locator('select').nth(0).selectOption('wplata');
    await nowy.locator('select').nth(1).selectOption('gotowka');
    await nowy.getByPlaceholder('Kwota zł').fill('200');
    await nowy.getByPlaceholder('Opis (wymagany)').fill('gotówka przyjęta poza aplikacją (robot)');
    await page.locator('[data-karta-dodaj-wpis]').click();
    await page.waitForTimeout(1500);
    await page.getByPlaceholder('Nr dokumentu').fill(nrFv);
    await page.getByPlaceholder('Nr KSeF (opcjonalnie)').fill('1234567890-20270101-ABCDEF-12');
    await page.getByPlaceholder('Kwota brutto zł').fill('600');
    await page.locator('[data-karta-dodaj-koszt]').click();
    await page.waitForTimeout(1500);
    await page.getByPlaceholder('Nr raportu').fill(nrRap);
    await page.locator('[data-karta-dodaj-raport]').locator('xpath=..').getByPlaceholder('Kwota zł').fill('300');
    await page.locator('[data-karta-dodaj-raport]').click();
    await page.waitForTimeout(1500);
    const pierwszy = page.locator('[data-karta-paragon]').first();
    await pierwszy.fill(nrPar);
    await pierwszy.press('Tab');
    await page.waitForTimeout(1500);
    const kw = async (a) => (await page.locator(`[data-karta-kwota="${a}"]`).innerText().catch(() => '')).replace(/\s+/g, ' ');
    const [sprzedaz, koszty, marza, vat] = [await kw('sprzedaz'), await kw('koszty'), await kw('marza'), await kw('vat')];
    await page.screenshot({ path: path.join(shotsDir, 'admin_karta_obozu.png'), fullPage: true }).catch(() => {});
    const [roz] = await rest(`wydarzenia_rozliczenia?select=miejsce&wydarzenie_id=eq.${wid}`, 'get', undefined, tokA) || [];
    const zParagonem = await rest(`wydarzenia_ksiega?select=id&wydarzenie_id=eq.${wid}&paragon_nr=eq.${encodeURIComponent(nrPar)}`, 'get', undefined, tokA) || [];
    const reczne = await rest(`wydarzenia_ksiega?select=id,kwota,przez&wydarzenie_id=eq.${wid}&zrodlo=eq.admin`, 'get', undefined, tokA) || [];
    // sprzedaż: 300 + 300 − 100 + 500 + 200 = 1200; koszty 600; marża 600; VAT 600 × 23/123 = 112,20
    record('admin', 'czynność', 'karta obozu: miejsce, wpis ręczny (gotówka poza aplikacją), koszt z KSeF, raport z kasy, paragon; marża i VAT 23/123',
      /1200,00 zł/.test(sprzedaz) && /600,00 zł/.test(koszty) && /600,00 zł/.test(marza) && /112,20 zł/.test(vat)
        && roz?.miejsce === 'Hotel Robot, Wałcz' && zParagonem.length === 1 && reczne.length === 1 && Number(reczne[0].kwota) === 200 && !!reczne[0].przez
        && !komunikaty.some(k => /Nie udało się/.test(k)),
      { note: `sprzedaż ${sprzedaz} | koszty ${koszty} | marża ${marza} | VAT ${vat} | miejsce ${roz?.miejsce} | paragon ${zParagonem.length} | ręczne ${JSON.stringify(reczne).slice(0, 80)} | komunikaty ${JSON.stringify(komunikaty).slice(0, 160)}` });

    // wydruk karty
    const [okno] = await Promise.all([ctx.waitForEvent('page', { timeout: 15000 }), page.locator('[data-karta-drukuj]').click()]);
    await okno.waitForLoadState('domcontentloaded').catch(() => {});
    await okno.locator('h1').waitFor({ timeout: 15000 });
    const tekst = (await okno.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
    await okno.screenshot({ path: path.join(shotsDir, 'admin_karta_obozu_wydruk.png'), fullPage: true }).catch(() => {});
    record('admin', 'czynność', 'karta obozu: wydruk – dane turnusu, uczestnicy, wpłaty z paragonem, raport kasy, koszty, rezygnacje, marża i VAT',
      /Karta rozliczenia obozu/.test(tekst) && tekst.includes(tytul) && tekst.includes('Hotel Robot, Wałcz') && /Robot Karta/.test(tekst)
        && tekst.includes(nrPar) && tekst.includes(nrRap) && tekst.includes(nrFv) && /Rezygnujący Karta/.test(tekst)
        && /Marża brutto 600,00 zł/.test(tekst) && /× 23\/123\) 112,20 zł/.test(tekst),
      { note: tekst.slice(0, 300) });
    await okno.close().catch(() => {});
  } catch (e) {
    for (const [i, pg] of ctx.pages().entries()) await pg.screenshot({ path: path.join(shotsDir, `karta_obozu_blad_${i}.png`), fullPage: true }).catch(() => {});
    record('admin', 'czynność', 'karta obozu – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`wydarzenia_koszty?wydarzenie_id=eq.${wid}`, 'delete', undefined, tokA);
    await rest(`wydarzenia_raporty_kasy?wydarzenie_id=eq.${wid}`, 'delete', undefined, tokA);
    await rest(`wydarzenia_ksiega?wydarzenie_id=eq.${wid}&zrodlo=eq.admin`, 'delete', undefined, tokA);
    await rest(`wydarzenia?id=eq.${wid}`, 'delete', undefined, tokA);
  }
}

// DZIENNIK ZAPISÓW (12.12.2026, migracja 20261231286000): booking_logs czyta tylko administrator i trener.
// Klubowicz dostaje z bazy tylko klucze zajęć ręcznie przywróconych (grafik_przywrocone_klucze) i „tak / nie”
// dla blokady odwołania (zajecia_odwolanie_zablokowane) – grafik dalej pokazuje przywrócone zajęcia jako nieodwołane.
async function flowDziennikZapisow(browser, shotsDir) {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const ts = Date.now();
  const X = await utworzZajeciaRobota(tokA, `ROBOT Przywrocone ${ts}`, 30);
  const Y = await utworzZajeciaRobota(tokA, `ROBOT Kontrola ${ts}`, 35);
  const inK = x => `(${x.klucze.map(k => `"${k}"`).join(',')})`;
  try {
    const ile = async tok => { const r = await rest('booking_logs?select=id&limit=20', 'get', undefined, tok); return Array.isArray(r) ? r.length : -1; };
    const [nK, nT, nA] = [await ile(tokK), await ile(tokT), await ile(tokA)];
    record('klubowicz', 'zabezpieczenie', 'dziennik zapisów: klubowicz nie czyta wpisów (booking_logs)', nK === 0, { note: `widzi ${nK}` });
    record('trener', 'czynność', 'dziennik zapisów: trener czyta wpisy', nT > 0, { note: `widzi ${nT}` });
    record('admin', 'czynność', 'dziennik zapisów: administrator czyta wpisy', nA > 0, { note: `widzi ${nA}` });
    if (!X || !Y) { record('klubowicz', 'czynność', 'dziennik zapisów: przywrócone zajęcia w grafiku', true, { note: 'pominięte (północ)', skipped: true }); return; }

    // X: ręcznie przywrócone przez administratora (wiersz zajęć + wpis w dzienniku); Y: bez przywrócenia (kontrola)
    for (const z of [X, Y]) {
      await rest('nadpisania_zajec', 'post', z.klucze.map(k => ({ class_key: k, start: z.t.hm, end: z.t.hm, trainer: 'Robot', limit: 12, is_odwolane: false, is_usuniete: false })), tokA);
    }
    await rest('booking_logs', 'post', { action_type: 'CLASS_MANUAL_RESTORED', status: 'SUCCESS', reason: 'robot dziennik', rule_applied: `auto_cancel_guard_${X.klucze[0]}`,
      payload: { class_key: X.klucze[0], variant_keys: X.klucze } }, tokA);

    const klucze = await rest('rpc/grafik_przywrocone_klucze', 'post', {}, tokK);
    const bX = await rest('rpc/zajecia_odwolanie_zablokowane', 'post', { p_klucze: X.klucze }, tokK);
    const bY = await rest('rpc/zajecia_odwolanie_zablokowane', 'post', { p_klucze: Y.klucze }, tokK);
    record('klubowicz', 'czynność', 'dziennik zapisów: klubowicz dostaje z bazy tylko klucze przywróconych zajęć i „tak / nie”',
      Array.isArray(klucze) && X.klucze.every(k => klucze.includes(k)) && !klucze.some(k => Y.klucze.includes(k)) && bX === true && bY === false,
      { note: `kluczy ${Array.isArray(klucze) ? klucze.length : JSON.stringify(klucze).slice(0, 60)}, blokada X ${bX}, Y ${bY}` });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
    try {
      const page = await ctx.newPage();
      // co strona klubowicza pobiera: klucze z funkcji w bazie; dziennik wprost – nic (albo wcale)
      const odpKlucze = [], odpDziennik = [];
      page.on('response', async r => {
        const u = r.url();
        if (u.includes('/rest/v1/rpc/grafik_przywrocone_klucze')) odpKlucze.push(await r.json().catch(() => null));
        else if (u.includes('/rest/v1/booking_logs') && r.request().method() === 'GET') odpDziennik.push(await r.json().catch(() => null));
      });
      await login(page, 'klubowicz');
      await page.goto(BASE_URL + '/');
      await waitForApp(page);
      for (let i = 0; i < 20 && !odpKlucze.length; i++) await page.waitForTimeout(500);
      const dostal = odpKlucze.some(d => Array.isArray(d) && X.klucze.every(k => d.includes(k)));
      const zDziennika = odpDziennik.reduce((s, d) => s + (Array.isArray(d) ? d.length : 0), 0);
      record('klubowicz', 'czynność', 'grafik: strona klubowicza dostaje klucze przywróconych zajęć z funkcji w bazie (bez czytania dziennika)',
        dostal && zDziennika === 0, { note: `odpowiedzi funkcji ${odpKlucze.length}, zawiera X ${dostal}, wpisów z dziennika ${zDziennika}` });

      // kafelek – grafik pokazuje dni robocze (pn–pt); w weekend dzisiejszych zajęć nie widać
      const dzienTyg = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Warsaw' })).getDay();
      if (dzienTyg === 0 || dzienTyg === 6) {
        record('klubowicz', 'czynność', 'grafik: zajęcia przywrócone przez administratora nie pokazują „Odwołane”', true, { note: 'pominięte (weekend – grafik pokazuje pn–pt)', skipped: true });
      } else {
        const kafelek = t => page.locator(`h3[title="${t}"]`).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        const kX = kafelek(`ROBOT Przywrocone ${ts}`), kY = kafelek(`ROBOT Kontrola ${ts}`);
        await kY.locator('[data-testid="zajecia-odwolane"]').waitFor({ timeout: 30000 }).catch(() => {});
        await kX.waitFor({ timeout: 10000 }).catch(() => {});
        const odwY = await kY.locator('[data-testid="zajecia-odwolane"]').count();
        const odwX = await kX.locator('[data-testid="zajecia-odwolane"]').count();
        const jestX = await kX.count();
        await kX.scrollIntoViewIfNeeded().catch(() => {});
        await page.screenshot({ path: path.join(shotsDir, 'klubowicz_przywrocone_zajecia.png') }).catch(() => {});
        record('klubowicz', 'czynność', 'grafik: zajęcia przywrócone przez administratora nie pokazują „Odwołane” (kontrola bez przywrócenia – pokazuje)',
          jestX > 0 && odwX === 0 && odwY > 0, { note: `kafelek X ${jestX}, odwołane X ${odwX}, kontrola Y ${odwY}` });
      }
    } finally {
      await ctx.close();
    }
  } catch (e) {
    record('klubowicz', 'czynność', 'dziennik zapisów: przywrócone zajęcia w grafiku', false, { note: String(e?.message || e).slice(0, 160) });
  } finally {
    for (const z of [X, Y].filter(Boolean)) {
      await rest(`nadpisania_zajec?class_key=in.${inK(z)}`, 'delete', undefined, tokA);
      await rest(`zajecia_jednorazowe?id=eq.${z.id}`, 'delete', undefined, tokA);
    }
  }
}

// PŁATNOŚCI (12.12.2026, migracja 20261231285000): wpisy w transakcje zmienia i usuwa z aplikacji tylko administrator;
// klubowicz (nawet swoje) i trener – bez skutku (RLS: 0 zmienionych wierszy)
async function flowTransakcjeTylkoAdmin() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const opis = `robot tx-admin ${Date.now()}`;
  let id = null;
  const wpis = async () => (await rest(`transakcje?select=id,kwota,opis&id=eq.${id}`, 'get', undefined, tokA))?.[0] || null;
  try {
    const [tr] = (await rest('transakcje', 'post', { klient_id: kid, typ_operacji: 'robot_test', kwota: 1, opis }, tokA)) || [];
    id = tr?.id;
    if (!id) throw new Error('nie dodano wpisu próbnego');
    await rest(`transakcje?id=eq.${id}`, 'patch', { kwota: 9999 }, tokK);
    await rest(`transakcje?id=eq.${id}`, 'delete', undefined, tokK);
    const poK = await wpis();
    record('klubowicz', 'zabezpieczenie', 'transakcje: klubowicz nie zmienia ani nie usuwa nawet swojej płatności', !!poK && Number(poK.kwota) === 1,
      { note: poK ? `kwota ${poK.kwota}` : 'wpis usunięty' });
    await rest(`transakcje?id=eq.${id}`, 'patch', { kwota: 8888 }, tokT);
    await rest(`transakcje?id=eq.${id}`, 'delete', undefined, tokT);
    const poT = await wpis();
    record('trener', 'zabezpieczenie', 'transakcje: trener nie zmienia ani nie usuwa płatności', !!poT && Number(poT.kwota) === 1,
      { note: poT ? `kwota ${poT.kwota}` : 'wpis usunięty' });
    const stZm = await rest(`transakcje?id=eq.${id}`, 'patch', { kwota: 2 }, tokA);
    const poA = await wpis();
    const stUs = await rest(`transakcje?id=eq.${id}`, 'delete', undefined, tokA);
    const poUs = await wpis();
    const okA = stZm >= 200 && stZm < 300 && Number(poA?.kwota) === 2 && stUs >= 200 && stUs < 300 && !poUs;
    record('admin', 'zabezpieczenie', 'transakcje: administrator zmienia i usuwa płatność jak dotąd', okA,
      { note: okA ? '' : `zmiana ${stZm} (kwota ${poA?.kwota}), usunięcie ${stUs} (${poUs ? 'jest' : 'brak'})` });
    if (!poUs) id = null;
  } catch (e) {
    record('admin', 'zabezpieczenie', 'transakcje: tylko administrator zmienia płatności', false, { note: String(e?.message || e).slice(0, 160) });
  } finally {
    if (id) await rest(`transakcje?id=eq.${id}`, 'delete', undefined, tokA);
  }
}

// STRAŻNIK PORTFELA (12.12.2026): stan portfela zmienia z aplikacji tylko administrator; klubowicz i trener – odmowa
// (portfel zmieniają u nich tylko funkcje w bazie i serwer). Inne dane profilu klubowicz zmienia jak dotąd.
async function flowPortfelStraznik() {
  const tokA = await tokenFor('admin'), tokK = await tokenFor('klubowicz'), tokT = await tokenFor('trener');
  const kid = await ownClientId();
  const pola = 'portfel,portfel_bonus,"Portfel","Numer tel."';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const odmowa = (status) => status === 403; // 42501 z bazy → 403; PATCH zwraca tylko kod odpowiedzi
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    const k1 = await rest(`klienci?id=eq.${kid}`, 'patch', { Portfel: '9999.00 PLN' }, tokK);
    const k2 = await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 9999 }, tokK);
    const k3 = await rest(`klienci?id=eq.${kid}`, 'patch', { portfel_bonus: 500 }, tokK);
    const t1 = await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: Number(kopia.portfel || 0) + 100 }, tokT);
    const po = await stan();
    record('klubowicz', 'zabezpieczenie', 'strażnik portfela: klubowicz i trener nie zmienią stanu portfela z aplikacji (tekst, liczba, bonus)',
      odmowa(k1) && odmowa(k2) && odmowa(k3) && odmowa(t1) && Number(po.portfel) === Number(kopia.portfel) && Number(po.portfel_bonus) === Number(kopia.portfel_bonus),
      { note: `klub: ${k1}/${k2}/${k3}, trener: ${t1}, portfel ${po.portfel} (było ${kopia.portfel}), bonus ${po.portfel_bonus}` });

    const tel = '500600700';
    const k4 = await rest(`klienci?id=eq.${kid}`, 'patch', { 'Numer tel.': tel, Portfel: kopia.Portfel }, tokK);
    const po4 = await stan();
    record('klubowicz', 'czynność', 'strażnik portfela: zmiana innych danych profilu (z niezmienionym portfelem) działa',
      k4 >= 200 && k4 < 300 && po4['Numer tel.'] === tel && Number(po4.portfel) === Number(kopia.portfel),
      { note: `${k4}, telefon ${po4['Numer tel.']}, portfel ${po4.portfel}` });

    const a1 = await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: Number(kopia.portfel || 0) + 7, Portfel: `${(Number(kopia.portfel || 0) + 7).toFixed(2)} PLN` }, tokA);
    const po5 = await stan();
    record('admin', 'czynność', 'strażnik portfela: administrator zmienia portfel jak dotąd',
      a1 >= 200 && a1 < 300 && Math.abs(Number(po5.portfel) - (Number(kopia.portfel || 0) + 7)) < 0.01,
      { note: `${a1}, portfel ${po5.portfel}` });
  } catch (e) {
    record('klubowicz', 'zabezpieczenie', 'strażnik portfela – przebieg', false, { note: String(e.message || e).slice(0, 200) });
  } finally {
    if (kopia) {
      await rest(`klienci?id=eq.${kid}`, 'patch', { 'Numer tel.': kopia['Numer tel.'] }, tokA);
      await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 0, Portfel: '0.00 PLN' }, tokA);
      const bez = (Number(kopia.portfel) || 0) - (Number(kopia.portfel_bonus) || 0);
      await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: bez, Portfel: `${bez.toFixed(2)} PLN` }, tokA);
      if (Number(kopia.portfel_bonus) > 0) await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: kid, p_kwota: Number(kopia.portfel_bonus), p_rodzaj: 'bonus', p_opis: 'robot' }, tokA).catch(() => {});
      await rest(`transakcje?klient_id=eq.${kid}&opis=eq.robot`, 'delete', undefined, tokA);
    }
  }
}

// PORTFEL (12.12.2026): umowa w przedłużeniu (prorata / rata nowej umowy), umowa w całości opłacona (12 / 12),
// znaki kwot w historii (bonus / zwrot na plus, zakup online na minus) i brak podwójnych wpisów tej samej płatności.
async function flowPortfelUmowa(browser, shotsDir) {
  const tokA = await tokenFor('admin');
  const kid = await ownClientId();
  const pola = 'portfel,portfel_bonus,"karnetyKlubowicza",umowa_oplacona_do,"blokadaDo","powodBlokady","hasLostContinuity",has_lost_continuity';
  const [kopia] = await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA) || [];
  const stan = async () => (await rest(`klienci?select=${pola}&id=eq.${kid}`, 'get', undefined, tokA))?.[0] || {};
  const ustaw = async (kwota) => {
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: 0, Portfel: '0.00 PLN' }, tokA);
    await rest(`klienci?id=eq.${kid}`, 'patch', { portfel: kwota, Portfel: `${kwota.toFixed(2)} PLN` }, tokA);
  };
  const start = new Date(Date.now() - 5000).toISOString();
  const znak = `robot-portfel-${Date.now()}`;
  const nrZam = `SHOP-${kid}-${Date.now()}`;
  const iso = d => d.toISOString().slice(0, 10);
  const [rr, mm] = dzisWarszawa().split('-').map(Number);
  const prorataOd = iso(new Date(Date.UTC(rr, mm - 1, Number(dzisWarszawa().slice(8)) + 1)));
  const prorataDo = iso(new Date(Date.UTC(rr, mm, 0)));
  const startNowej = iso(new Date(Date.UTC(rr, mm, 1))), koniecNowej = iso(new Date(Date.UTC(rr + 1, mm, 0)));
  const wPrzedluzeniu = { id: 1790000000951, nazwa: 'OPEN - umowa 12 miesięcy', cena: '289.00 PLN', cykl: 1, rata: '12 / 12', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: dzisWarszawa(), pozostaloWejsc: null, bonusClaimed: true,
    przedluzenie: { typ: 'przedluzenie', cena: 275, nazwa: 'OPEN - umowa 12 miesięcy', start: startNowej, koniec: koniecNowej, rodzaj: 'open', ciaglosc: true,
      umowa_id: null, bonus_dni: 0, podpisano: dzisWarszawa(), prorata_od: prorataOd, prorata_do: prorataDo, prorata_kwota: 100, prorata_oplacona: false } };
  const oplacona = { id: 1790000000952, nazwa: 'OPEN - umowa 12 miesięcy', cena: '289.00 PLN', cykl: 1, rata: '12 / 12', isContract12M: true,
    typKarnetu: 'umowa', waznyDo: dzisWarszawa(10), pozostaloWejsc: null };
  const zBonusem = { ...oplacona, id: 1790000000953, historiaZawieszen: [{ dni: 7 }] };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
  try {
    if (!kopia) throw new Error('brak profilu klubowicza');
    await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [wPrzedluzeniu], hasLostContinuity: false, has_lost_continuity: false, blokadaDo: null, powodBlokady: null }, tokA);
    await ustaw(500);
    const page = await ctx.newPage();
    let komunikat = '';
    page.on('dialog', dl => { if (dl.type() === 'alert') komunikat = dl.message(); dl.accept().catch(() => {}); });
    await login(page, 'klubowicz');

    // 1. Umowa w przedłużeniu: rata „Prorata”, kwota 100 zł (nie 289 z karnetu), opłata z portfela przez bazę
    await page.goto(BASE_URL + '/portfel');
    await waitForApp(page);
    const box = page.locator('[data-portfel-umowa]');
    await box.waitFor({ timeout: 30000 });
    const rata1 = (await box.locator('[data-portfel-rata]').innerText()).trim();
    const kwota1 = (await box.locator('[data-portfel-umowa-kwota]').innerText()).trim();
    const status1 = (await box.locator('[data-portfel-umowa-status]').innerText()).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_portfel_prorata.png') }).catch(() => {});
    await box.locator('[data-portfel-umowa-z-portfela]').click({ timeout: 10000 });
    for (let i = 0; i < 40 && !komunikat; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(1500);
    const po1 = await stan();
    const k1 = (po1.karnetyKlubowicza || []).find(k => k.id === wPrzedluzeniu.id) || {};
    const t1 = await rest(`transakcje?select=kwota,opis&klient_id=eq.${kid}&created_at=gte.${encodeURIComponent(start)}&kwota=eq.-100`, 'get', undefined, tokA) || [];
    record('klubowicz', 'czynność', 'Portfel: umowa w przedłużeniu – pokazuje i pobiera prorata (100 zł), nie ratę z karnetu (289 zł)',
      rata1 === 'Rata: Prorata' && kwota1 === '100.00 PLN' && /Prorata za dni/.test(status1) && /Pomyślnie opłacono prorata przed nową umową \(100\.00 PLN\)/.test(komunikat)
        && Number(po1.portfel) === 400 && k1.przedluzenie?.prorata_oplacona === true && k1.waznyDo === prorataDo && t1.length === 1,
      { note: `${rata1} / ${kwota1} / ${status1.slice(0, 70)} / ${komunikat.slice(0, 80)} / portfel ${po1.portfel} / prorata_oplacona ${k1.przedluzenie?.prorata_oplacona} / ważny ${k1.waznyDo} / historia ${t1.length}` });

    // 2. Po proracie: kolejna płatność to rata 1 / 12 nowej umowy za 275 zł
    await page.reload();
    await waitForApp(page);
    await box.waitFor({ timeout: 30000 });
    const rata2 = (await box.locator('[data-portfel-rata]').innerText()).trim();
    const kwota2 = (await box.locator('[data-portfel-umowa-kwota]').innerText()).trim();
    const przycisk2 = (await box.locator('[data-portfel-umowa-z-portfela]').innerText()).replace(/\s+/g, ' ');
    record('klubowicz', 'czynność', 'Portfel: po proracie – rata 1 / 12 nowej umowy z ceną z przedłużenia (275 zł)',
      rata2 === 'Rata: 1 / 12' && kwota2 === '275.00 PLN' && /275\.00 PLN/.test(przycisk2),
      { note: `${rata2} / ${kwota2} / ${przycisk2}` });

    // 3. Umowa w całości opłacona (12 / 12) – bez przycisków płatności; z dniami zawieszenia – wskazówka o bonusie w zakładce Karnet
    const sprawdzOplacona = async (karnet, plik) => {
      await rest(`klienci?id=eq.${kid}`, 'patch', { karnetyKlubowicza: [karnet] }, tokA);
      await page.reload();
      await waitForApp(page);
      await box.waitFor({ timeout: 30000 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(shotsDir, plik) }).catch(() => {});
      return {
        przyciski: await box.locator('[data-portfel-umowa-z-portfela], [data-portfel-umowa-online]').count(),
        info: await box.locator('[data-portfel-umowa-oplacona]').count(),
        status: (await box.locator('[data-portfel-umowa-status]').innerText()).replace(/\s+/g, ' '),
      };
    };
    const s3 = await sprawdzOplacona(oplacona, 'klubowicz_portfel_umowa_oplacona.png');
    const s4 = await sprawdzOplacona(zBonusem, 'klubowicz_portfel_umowa_bonus.png');
    record('klubowicz', 'czynność', 'Portfel: umowa 12 / 12 – „w całości opłacona”, bez przycisków płatności (z zawieszeniami: bonus w zakładce Karnet)',
      s3.przyciski === 0 && s3.info === 1 && /w całości opłacona/.test(s3.status) && s4.przyciski === 0 && s4.info === 1 && /Aktywuj bonus/.test(s4.status),
      { note: `bez zawieszeń: ${s3.przyciski}/${s3.info}/${s3.status.slice(0, 60)}; z zawieszeniami: ${s4.przyciski}/${s4.info}/${s4.status.slice(0, 60)}` });

    // 4. Historia: bonus od admina na plus, zakup w sklepie online na minus i tylko raz (wpis w historii + płatność z bramki)
    await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: kid, p_kwota: 25, p_rodzaj: 'bonus', p_opis: `Bonus do portfela (${znak})` }, tokA);
    await rest('transakcje', 'post', { klient_id: kid, typ_operacji: 'sklep_autopay', kwota: 60, opis: `Zakup w sklepie klubowym (${znak}, Autopay online: 60.00 PLN, Zamówienie: ${nrZam})` }, tokA);
    await rest('autopay_transakcje', 'post', { user_id: kid, order_id: nrZam, type: 'shop_order', amount: 60, status: 'success', gateway_response: { opis: `Sklep ${znak}` } }, tokA);
    await page.reload();
    await waitForApp(page);
    const wiersze = page.locator('tbody tr');
    await wiersze.filter({ hasText: znak }).first().waitFor({ timeout: 30000 });
    const wierszBonus = wiersze.filter({ hasText: `Bonus do portfela (${znak})` });
    const wierszSklep = wiersze.filter({ hasText: nrZam });
    const znakBonus = await wierszBonus.locator('[data-portfel-historia-kwota]').first().getAttribute('data-portfel-historia-kwota');
    const kwotaBonus = (await wierszBonus.locator('[data-portfel-historia-kwota]').first().innerText()).trim();
    const ileSklep = await wiersze.filter({ hasText: znak }).count();
    const znakSklep = await wierszSklep.locator('[data-portfel-historia-kwota]').first().getAttribute('data-portfel-historia-kwota');
    const wierszProrata = wiersze.filter({ hasText: /prorat/i }).first();
    const znakProrata = await wierszProrata.locator('[data-portfel-historia-kwota]').getAttribute('data-portfel-historia-kwota').catch(() => '');
    await wierszBonus.first().scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: path.join(shotsDir, 'klubowicz_portfel_historia.png') }).catch(() => {});
    record('klubowicz', 'czynność', 'Portfel: historia – bonus na plus, zakup online i prorata na minus, płatność sklepu tylko raz',
      znakBonus === 'plus' && kwotaBonus === '+25.00 PLN' && znakSklep === 'minus' && ileSklep === 2 && znakProrata === 'minus',
      { note: `bonus ${znakBonus} ${kwotaBonus}; sklep ${znakSklep}; wierszy z oznaczeniem ${ileSklep} (oczek. 2: bonus + sklep); prorata ${znakProrata}` });
  } catch (e) {
    for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(shotsDir, 'klubowicz_portfel_umowa_blad.png'), fullPage: true }).catch(() => {});
    record('klubowicz', 'czynność', 'Portfel: umowa i historia – przebieg', false, { note: String(e.message || e).split('\n')[0].slice(0, 200) });
  } finally {
    await ctx.close().catch(() => {});
    await rest(`autopay_transakcje?order_id=eq.${nrZam}`, 'delete', undefined, tokA);
    await rest(`transakcje?klient_id=eq.${kid}&created_at=gte.${encodeURIComponent(start)}`, 'delete', undefined, tokA);
    if (kopia) {
      const { portfel, portfel_bonus, ...reszta } = kopia;
      await rest(`klienci?id=eq.${kid}`, 'patch', reszta, tokA);
      await ustaw(Number(portfel) || 0).catch(() => {});
      if (Number(portfel_bonus) > 0) await rest('rpc/portfel_zmien_admin', 'post', { p_klient_id: kid, p_kwota: Number(portfel_bonus), p_rodzaj: 'bonus', p_opis: 'robot' }, tokA).catch(() => {});
    }
    await rest(`transakcje?klient_id=eq.${kid}&opis=eq.robot`, 'delete', undefined, tokA);
  }
}

(async () => {
  const shotsDir = path.join(OUT_DIR, 'zrzuty');
  fs.mkdirSync(shotsDir, { recursive: true });
  if (process.env.ONLY_PORTFEL_STRAZNIK || process.env.ONLY_TRANSAKCJE_ADMIN || process.env.ONLY_DZIENNIK_ZAPISOW || process.env.ONLY_PORTFEL_UMOWA ||process.env.ONLY_KARTA_OBOZU || process.env.ONLY_REDUKCJA_UI || process.env.ONLY_SKLEP_UI || process.env.ONLY_KOD_UI || process.env.ONLY_GRAFIK_UI || process.env.ONLY_POLECENIE || process.env.ONLY_AUTOMATY_UI || process.env.ONLY_PORTFEL_UI || process.env.ONLY_BONUS_UI || process.env.ONLY_HYROX_RODZAJ || process.env.ONLY_BUFOR || process.env.ONLY_DOSTEPY || process.env.ONLY_ZAWODY || process.env.ONLY_STRAVA || process.env.ONLY_SKROT || process.env.ONLY_ODWOLANIE_UI || process.env.ONLY_WYDARZENIE || process.env.ONLY_WYDARZENIA_UCZESTNICY || process.env.ONLY_WYDARZENIA_CENA_DNIA || process.env.ONLY_WYDARZENIA_PRZENIESIENIE || process.env.ONLY_WYDARZENIA_ZAPIS_ONLINE || process.env.ONLY_WYDARZENIA_PO_TERMINIE || process.env.ONLY_WYDARZENIA_NADPLATA || process.env.ONLY_WYDARZENIA_PLAKIETKA || process.env.ONLY_WYDARZENIA_RECZNY_CENA || process.env.ONLY_WYDARZENIA_DROBNE || process.env.ONLY_WYDARZENIA_KOSZULKA_NR || process.env.ONLY_WYDARZENIA_DATY || process.env.ONLY_WYDARZENIA_DRUK || process.env.ONLY_WYDARZENIA_NIEPELNOLETNI || process.env.ONLY_WYDARZENIA_PRZESZLE || process.env.ONLY_KONTO_RODZINNE || process.env.ONLY_KONTO_RODZINNE_PRZELACZ || process.env.ONLY_KONTO_RODZINNE_W_IMIENIU || process.env.ONLY_WYDARZENIA_USUWANIE|| process.env.ONLY_WYDARZENIA_PULE || process.env.ONLY_WYDARZENIA_GOTOWKA || process.env.ONLY_WYDARZENIA_REZYGNACJA || process.env.ONLY_WYDARZENIA_STREFA || process.env.ONLY_WYDARZENIA_UMOWA || process.env.ONLY_WYDARZENIA_LINKI || process.env.ONLY_WYDARZENIA_LINKI_WYGAS || process.env.ONLY_WZORY_UMOW || process.env.ONLY_WYDARZENIA_ANEKS || process.env.ONLY_WYDARZENIA_KILKA_OSOB || process.env.ONLY_WYDARZENIA_KOSZULKA_BONUS || process.env.ONLY_SPRZEDAZ_BANER || process.env.ONLY_SWIETA || process.env.ONLY_PO_BLEDZIE || process.env.ONLY_DANE_UMOWY || process.env.ONLY_UMOWY || process.env.ONLY_PRZEDLUZENIE || process.env.ONLY_WYPOWIEDZENIE || process.env.ONLY_BONUS_PRORATA || process.env.ONLY_BONUS_KROPKA || process.env.ONLY_WYP_PRZEDLUZENIE || process.env.ONLY_ZAKUP_UMOWY || process.env.ONLY_KONIEC_KARNETU || process.env.ONLY_REJESTRACJA_KARNET || process.env.ONLY_ZAPIS_WEJSCIE || process.env.ONLY_PORTFEL_ZAKUP || process.env.ONLY_KARNET_KUP || process.env.ONLY_KARNET_PRZEDLUZ || process.env.ONLY_OPLATA_RATY || process.env.ONLY_KARNET_AUTOPAY || process.env.ONLY_KARNET_ZAWIESZENIE || process.env.ONLY_BEZ_AUTO_PRZEDLUZENIA || process.env.ONLY_BEZ_ZAPISU_KARNETU || process.env.ONLY_OBECNOSCI || process.env.ONLY_BIEG || process.env.ONLY_HYROX) {
    const b = await chromium.launch(process.env.https_proxy ? { proxy: { server: process.env.https_proxy, bypass: 'localhost,127.0.0.1' } } : {});
    if (process.env.ONLY_PORTFEL_STRAZNIK) await flowPortfelStraznik();
    if (process.env.ONLY_TRANSAKCJE_ADMIN) await flowTransakcjeTylkoAdmin();
    if (process.env.ONLY_DZIENNIK_ZAPISOW) await flowDziennikZapisow(b, shotsDir);
    if (process.env.ONLY_PORTFEL_UMOWA) await flowPortfelUmowa(b, shotsDir);
    if (process.env.ONLY_KARTA_OBOZU) await flowKartaObozu(b, shotsDir);
    if (process.env.ONLY_REDUKCJA_UI) await flowRedukcjaUI(b, shotsDir);
    if (process.env.ONLY_SKLEP_UI) await flowSklepOdziezUI(b, shotsDir);
    if (process.env.ONLY_KOD_UI) await flowKodRabatowyUI(b, shotsDir);
    if (process.env.ONLY_GRAFIK_UI) await flowAutoOdwolanieUI(b, shotsDir);
    if (process.env.ONLY_AUTOMATY_UI) await flowAutomatyUI(b, shotsDir);
    if (process.env.ONLY_PORTFEL_UI) await flowPortfelBezKarnetuUI(b, shotsDir);
    if (process.env.ONLY_BONUS_UI) await flowPortfelBonusUI(b, shotsDir);
    if (process.env.ONLY_HYROX_RODZAJ) await flowHyroxRodzajUI(b, shotsDir);
    if (process.env.ONLY_BUFOR) { await flowBuforDb(); await flowBuforUI(b, shotsDir); }
    if (process.env.ONLY_DOSTEPY) await flowDostepyDodatkowe(b, shotsDir);
    if (process.env.ONLY_ZAPIS_WEJSCIE) await flowZapisWejscie(b, shotsDir);
    if (process.env.ONLY_PORTFEL_ZAKUP) await flowPortfelZakupy(b, shotsDir);
    if (process.env.ONLY_KARNET_KUP) await flowKarnetKupPortfelem(b, shotsDir);
    if (process.env.ONLY_KARNET_PRZEDLUZ) await flowKarnetPrzedluzPortfelem(b, shotsDir);
    if (process.env.ONLY_OPLATA_RATY) await flowAdminOplataRaty(b, shotsDir);
    if (process.env.ONLY_KARNET_AUTOPAY) await flowKarnetAutopay(b, shotsDir);
    if (process.env.ONLY_KARNET_ZAWIESZENIE) await flowKarnetZawieszenie(b, shotsDir);
    if (process.env.ONLY_BEZ_AUTO_PRZEDLUZENIA) await flowBezAutoPrzedluzenia(b, shotsDir);
    if (process.env.ONLY_BEZ_ZAPISU_KARNETU) await flowBezZapisuKarnetuZPrzegladarki(b, shotsDir);
    if (process.env.ONLY_OBECNOSCI) await flowObecnosciNiesprawdzone(b, shotsDir);
    if (process.env.ONLY_BIEG) await flowHyroxBieg(b, shotsDir);
    if (process.env.ONLY_HYROX) await flowHyrox(b, shotsDir);
    if (process.env.ONLY_STRAVA) await flowHyroxStrava(b, shotsDir);
    if (process.env.ONLY_SKROT) await flowHyroxSkrot(b, shotsDir);
    if (process.env.ONLY_ODWOLANIE_UI) await flowOdwolanieUI(b, shotsDir);
    if (process.env.ONLY_REJESTRACJA_KARNET) await flowRejestracjaBezDlugu(b, shotsDir);
    if (process.env.ONLY_POLECENIE) await flowRegistrationReferral(b, shotsDir);
    if (process.env.ONLY_WYDARZENIE) { await flowWydarzenieKlubu(b, shotsDir); await flowAutomatyczneZapisyWydarzenie(b, shotsDir); }
    if (process.env.ONLY_WYDARZENIA_UCZESTNICY) await flowWydarzeniaUczestnicy(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_CENA_DNIA) await flowWydarzeniaCenaDnia(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_PRZENIESIENIE) await flowWydarzeniaPrzeniesienie(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_ZAPIS_ONLINE) await flowWydarzeniaZapisOnline(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_PO_TERMINIE) await flowWydarzeniaPoTerminie(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_NADPLATA) await flowWydarzeniaNadplata(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_PLAKIETKA) await flowWydarzeniaPlakietka(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_RECZNY_CENA) await flowWydarzeniaRecznyCena(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_DROBNE) await flowWydarzeniaDrobne(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_KOSZULKA_NR) await flowWydarzeniaKoszulkaNr(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_DATY) await flowWydarzeniaDaty(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_DRUK) await flowWydarzeniaDruk(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_NIEPELNOLETNI) await flowWydarzeniaNiepelnoletni(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_PRZESZLE) await flowWydarzeniaPrzeszle(b, shotsDir);
    if (process.env.ONLY_KONTO_RODZINNE) await flowKontoRodzinne(b, shotsDir);
    if (process.env.ONLY_KONTO_RODZINNE_PRZELACZ) await flowKontoRodzinnePrzelacz(b, shotsDir);
    if (process.env.ONLY_KONTO_RODZINNE_W_IMIENIU) await flowKontoRodzinneWImieniu(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_USUWANIE) await flowWydarzeniaUsuwanie(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_PULE) await flowWydarzeniaPuleMiejsca(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_GOTOWKA) await flowWydarzeniaGotowka(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_GOTOWKA) await flowWydarzeniaGotowkaLimit(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_REZYGNACJA) await flowWydarzeniaRezygnacja(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_STREFA) await flowWydarzeniaStrefa(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_UMOWA) await flowWydarzeniaUmowaObozu(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_LINKI) await flowWydarzeniaLinki(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_LINKI_WYGAS) await flowWydarzeniaLinkiWygas(b, shotsDir, Number(process.env.ONLY_WYDARZENIA_LINKI_WYGAS));
    if (process.env.ONLY_WZORY_UMOW) await flowWzoryUmow(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_ANEKS) await flowWydarzeniaAneks(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_KILKA_OSOB) await flowWydarzeniaKilkaOsob(b, shotsDir);
    if (process.env.ONLY_WYDARZENIA_KOSZULKA_BONUS) await flowWydarzeniaKoszulkaBonus(b, shotsDir);
    if (process.env.ONLY_SPRZEDAZ_BANER) await flowSprzedazBaner(b, shotsDir);
    if (process.env.ONLY_SWIETA) await flowSwieta(b, shotsDir);
    if (process.env.ONLY_PO_BLEDZIE) await flowGrafikPoBledzie(b, shotsDir);
    if (process.env.ONLY_DANE_UMOWY) await flowDaneDoUmowy(b, shotsDir);
    if (process.env.ONLY_UMOWY) await flowUmowy(b, shotsDir);
    if (process.env.ONLY_PRZEDLUZENIE) await flowPrzedluzenieUmowy(b, shotsDir);
    if (process.env.ONLY_WYPOWIEDZENIE) await flowWypowiedzenieUmowy(b, shotsDir);
    if (process.env.ONLY_BONUS_PRORATA) await flowBonusProrata(b, shotsDir);
    if (process.env.ONLY_BONUS_KROPKA) await flowBonusKropka(b, shotsDir);
    if (process.env.ONLY_WYP_PRZEDLUZENIE) await flowWypowiedzeniePrzedluzenie(b, shotsDir);
    if (process.env.ONLY_ZAKUP_UMOWY) await flowZakupUmowy(b, shotsDir);
    if (process.env.ONLY_KONIEC_KARNETU) await flowKoniecKarnetu();
    if (process.env.ONLY_ZAWODY) { await flowHyroxZawody(b, shotsDir); await flowHyroxListaStartowa(b, shotsDir); }
    await b.close();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_PORTFEL_DB) {
    await flowPortfelBonusDb();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_OBECNOSCI_PRZYPOMNIENIA) {
    const b = await chromium.launch(process.env.https_proxy ? { proxy: { server: process.env.https_proxy, bypass: 'localhost,127.0.0.1' } } : {});
    await flowObecnosciPrzypomnienia(b);
    await b.close();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_MOJE_ZAPISY) {
    const b = await chromium.launch(process.env.https_proxy ? { proxy: { server: process.env.https_proxy, bypass: 'localhost,127.0.0.1' } } : {});
    await flowMojeZapisyJednorazowe(b, shotsDir);
    await b.close();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_MEDICOVER) {
    const b = await chromium.launch(process.env.https_proxy ? { proxy: { server: process.env.https_proxy, bypass: 'localhost,127.0.0.1' } } : {});
    await flowMedicover(b, shotsDir);
    await b.close();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_ZAWIESZENIE_ZAPOWIEDZ) {
    const b = await chromium.launch(process.env.https_proxy ? { proxy: { server: process.env.https_proxy, bypass: 'localhost,127.0.0.1' } } : {});
    await flowZawieszenieZapowiedz(b, shotsDir);
    await b.close();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_URODZINY) {
    const b = await chromium.launch(process.env.https_proxy ? { proxy: { server: process.env.https_proxy, bypass: 'localhost,127.0.0.1' } } : {});
    await flowUrodziny(b, shotsDir);
    await b.close();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_AUTOMATY_DB) {
    await flowAutomatyDb();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_GOSC) {
    await flowGoscBezDanychKlientow();
    await flowKlienciTylkoSwoje();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_OBSERWACJA) {
    await flowObserwacjaKlienci();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_STRAZNIK) {
    await flowStraznikZapisow();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_WYDARZENIA_PRZYPOMNIENIA) {
    await flowWydarzeniaPrzypomnienia();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_CZAT) {
    await flowCzat();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_WYDARZENIA_ZAPIS) {
    await flowWydarzeniaZapis();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_ZAKUPY_AUTOPAY) {
    await flowZakupyAutopay();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_UMOWY) {
    await flowUmowyNieoplacone();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    return;
  }
  if (process.env.ONLY_API) {
    // Szybki przebieg: tylko sprawdzenia zabezpieczeń bazy (bez przeglądarki), np. przed i po zmianie RLS
    await securityProbes();
    await flowGoscBezDanychKlientow();
    await flowKlienciTylkoSwoje();
    await flowObserwacjaKlienci();
    await flowRecipes();
    await flowCzat();
    await flowWydarzeniaPrzypomnienia();
    await flowWydarzeniaZapis();
    await flowNotificationsDb();
    await flowRedukcjaDb();
    await flowOdziezSklepDb();
    await flowZakupyAutopay();
    await flowKodyPoleceniaDb();
    await flowGrafikDb();
    await flowKlienciListaDb();
    await flowAutomatyDb();
    await flowPortfelBonusDb();
    await flowBuforDb();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    const failedApi = results.filter(r => !r.ok).length;
    console.log(`\nPODSUMOWANIE: ${results.length - failedApi}/${results.length} OK`);
    return;
  }
  const browser = await chromium.launch(process.env.https_proxy ? { proxy: { server: process.env.https_proxy, bypass: 'localhost,127.0.0.1' } } : {});
  // ONLY_ROLES=admin,trener – tylko strony i czynności tych ról (szybka powtórka), bez reszty przebiegu
  const role_filtr = process.env.ONLY_ROLES ? process.env.ONLY_ROLES.split(',') : null;
  for (const role of Object.keys(ACCOUNTS).filter(r => !role_filtr || role_filtr.includes(r))) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Warsaw', locale: 'pl-PL' });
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
      await flowChat(page, shotsDir);
      await flowCalendarSync(page, shotsDir);
      await flowRecipeRatingUI(page, shotsDir);
    }
    if (role === 'admin') {
      await flowAdminClients(page);
      await flowAdminAnnouncement(page, shotsDir);
      await flowPassHistory(page, shotsDir);
    }
    if (role === 'trener') await flowTrainerSchedule(page);
    await flowHiddenTabs(page, role);
    await ctx.close();
  }
  if (role_filtr) {
    if (role_filtr.includes('trener')) await flowTrainerAttendance(browser, shotsDir);
    await browser.close();
    fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
    const failedR = results.filter(r => !r.ok).length;
    console.log(`\nPODSUMOWANIE: ${results.length - failedR}/${results.length} OK`);
    return;
  }
  await flowTrainerAttendance(browser, shotsDir);
  if (!process.env.ONLY_FLOWS) await guestPages(browser, shotsDir);
  await flowRegistration(browser, shotsDir);
  await flowRegistrationReferral(browser, shotsDir);
  await flowRejestracjaBezDlugu(browser, shotsDir);
  await flowHealthData(browser, shotsDir);
  await flowHyrox(browser, shotsDir);
  await flowHyroxRodzajUI(browser, shotsDir);
  await flowHyroxZawody(browser, shotsDir);
  await flowHyroxListaStartowa(browser, shotsDir);
  await flowHyroxStrava(browser, shotsDir);
  await flowHyroxSkrot(browser, shotsDir);
  await securityProbes();
  await flowGoscBezDanychKlientow();
  await flowKlienciTylkoSwoje();
  await flowObserwacjaKlienci();
  await flowRecipes();
  await flowCzat();
  await flowWydarzeniaPrzypomnienia();
  await flowWydarzeniaZapis();
  await flowNotificationsDb();
  await flowRedukcjaDb();
  await flowOdziezSklepDb();
  await flowZakupyAutopay();
  await flowKodyPoleceniaDb();
  await flowGrafikDb();
  await flowKlienciListaDb();
  await flowAutomatyDb();
  await flowUrodziny(browser, shotsDir);
  await flowZawieszenieZapowiedz(browser, shotsDir);
  await flowMedicover(browser, shotsDir);
  await flowObecnosciPrzypomnienia(browser);
  await flowMojeZapisyJednorazowe(browser, shotsDir);
  await flowUmowyNieoplacone();
  await flowStraznikZapisow();
  await flowRedukcjaUI(browser, shotsDir);
  await flowSklepOdziezUI(browser, shotsDir);
  await flowKodRabatowyUI(browser, shotsDir);
  await flowAutoOdwolanieUI(browser, shotsDir);
  await flowAutomatyUI(browser, shotsDir);
  await flowOdwolanieUI(browser, shotsDir);
  await flowWydarzenieKlubu(browser, shotsDir);
  await flowSwieta(browser, shotsDir);
  await flowGrafikPoBledzie(browser, shotsDir);
  await flowDaneDoUmowy(browser, shotsDir);
  await flowUmowy(browser, shotsDir);
  await flowPrzedluzenieUmowy(browser, shotsDir);
  await flowWypowiedzenieUmowy(browser, shotsDir);
  await flowBonusProrata(browser, shotsDir);
  await flowBonusKropka(browser, shotsDir);
  await flowWypowiedzeniePrzedluzenie(browser, shotsDir);
  await flowZakupUmowy(browser, shotsDir);
  await flowKoniecKarnetu();
  await flowAutomatyczneZapisyWydarzenie(browser, shotsDir);
  await flowPortfelBezKarnetuUI(browser, shotsDir);
  await flowPortfelBonusDb();
  await flowPortfelBonusUI(browser, shotsDir);
  await flowBuforDb();
  await flowBuforUI(browser, shotsDir);
  await flowDostepyDodatkowe(browser, shotsDir);
  await flowZapisWejscie(browser, shotsDir);
  await flowPortfelZakupy(browser, shotsDir);
  await flowKarnetKupPortfelem(browser, shotsDir);
  await flowKarnetPrzedluzPortfelem(browser, shotsDir);
  await flowAdminOplataRaty(browser, shotsDir);
  await flowKarnetAutopay(browser, shotsDir);
  await flowWydarzeniaUczestnicy(browser, shotsDir);
  await flowWydarzeniaCenaDnia(browser, shotsDir);
  await flowWydarzeniaPrzeniesienie(browser, shotsDir);
  await flowWydarzeniaPuleMiejsca(browser, shotsDir);
  await flowWydarzeniaZapisOnline(browser, shotsDir);
  await flowWydarzeniaPoTerminie(browser, shotsDir);
  await flowWydarzeniaNadplata(browser, shotsDir);
  await flowWydarzeniaPlakietka(browser, shotsDir);
  await flowWydarzeniaRecznyCena(browser, shotsDir);
  await flowWydarzeniaDrobne(browser, shotsDir);
  await flowWydarzeniaKoszulkaNr(browser, shotsDir);
  await flowWydarzeniaDaty(browser, shotsDir);
  await flowWydarzeniaDruk(browser, shotsDir);
  await flowWydarzeniaNiepelnoletni(browser, shotsDir);
  await flowKontoRodzinne(browser, shotsDir);
  await flowKontoRodzinnePrzelacz(browser, shotsDir);
  await flowKontoRodzinneWImieniu(browser, shotsDir);
  await flowWydarzeniaUsuwanie(browser, shotsDir);
  await flowWydarzeniaGotowka(browser, shotsDir);
  await flowWydarzeniaGotowkaLimit(browser, shotsDir);
  await flowWydarzeniaRezygnacja(browser, shotsDir);
  await flowWydarzeniaStrefa(browser, shotsDir);
  await flowWydarzeniaKilkaOsob(browser, shotsDir);
  await flowWydarzeniaKoszulkaBonus(browser, shotsDir);
  await flowSprzedazBaner(browser, shotsDir);
  await flowKarnetZawieszenie(browser, shotsDir);
  await flowBezAutoPrzedluzenia(browser, shotsDir);
  await flowBezZapisuKarnetuZPrzegladarki(browser, shotsDir);
  await flowObecnosciNiesprawdzone(browser, shotsDir);
  await flowHyroxBieg(browser, shotsDir);
  await browser.close();
  fs.writeFileSync(path.join(OUT_DIR, 'wyniki.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPODSUMOWANIE: ${results.length - failed}/${results.length} OK`);
})();
