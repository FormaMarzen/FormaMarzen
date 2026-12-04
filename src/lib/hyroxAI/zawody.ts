// Zawody zawodnika dla trenera AI (sekcja raportu pobierz_dane_hyrox).
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { dzisWarszawa } from '@/lib/hyrox';
import {
  poprawneZawody, podzielZawody, stanOdliczania, dniDo, dzienOdliczania, opisDat, opisDniTygodnia, opisDnia, godzina,
  oknaKategorii, tekstDni, tekstTygodni, RODZAJE_ZAWODOW, type Zawody,
} from '@/lib/hyroxZawody';

const rodzaj = (z: Zawody) => RODZAJE_ZAWODOW.find(r => r.klucz === z.rodzaj)?.nazwa || z.rodzaj;

const opis = (z: Zawody, dzis: string) => {
  const s = stanOdliczania(z, dzis);
  const ile = s.stan === 'przed' ? `za ${tekstDni(s.dni)} (${tekstTygodni(s.tygodnie)}${s.resztaDni ? ` i ${tekstDni(s.resztaDni)}` : ''})`
    : s.stan === 'dzis' ? 'DZIŚ' : s.stan === 'trwa' ? 'trwają' : 'zakończone';
  const start = [z.kategoria ? `kategoria ${z.kategoria}` : '', z.dzien_startu ? `start ${opisDnia(z.dzien_startu)}` : '', z.godzina_startu ? `godz. ${godzina(z.godzina_startu)}${z.start_lista ? ` (z oficjalnej listy startowej${z.start_lista.fala ? `, fala ${z.start_lista.fala}` : ''})` : ''}` : '']
    .filter(Boolean).join(', ');
  return `**${z.nazwa}** (${rodzaj(z)}) – ${opisDniTygodnia(z.data_od, z.data_do)}, ${opisDat(z.data_od, z.data_do)}${z.miejsce ? `, ${z.miejsce}` : ''}; ${ile}${start ? `; ${start}` : ''}`;
};

export async function sekcjaZawodow(klientId: number): Promise<string[]> {
  const pola = 'id, klient_id, rodzaj, zrodlo, zrodlo_id, nazwa, data_od, data_do, miejsce, link, kategoria, dzien_startu, godzina_startu, harmonogram, notatka';
  const pelne = await supabaseSerwer().from('hyrox_zawody').select(`${pola}, start_lista`).eq('klient_id', klientId).order('data_od');
  // baza bez kolumny start_lista (przed migracją) – odczyt bez niej
  const { data, error }: { data: unknown[] | null; error: unknown } = pelne.error
    ? await supabaseSerwer().from('hyrox_zawody').select(pola).eq('klient_id', klientId).order('data_od')
    : pelne;
  if (error) return [];
  const dzis = dzisWarszawa();
  const { glowne, nadchodzace, historia } = podzielZawody((data || []).map(poprawneZawody).filter((z): z is Zawody => !!z), dzis);
  const linie = ['', '## 0a. Zawody (cel przygotowań)'];
  if (!glowne) {
    linie.push('Brak zaplanowanych zawodów w aplikacji.');
  } else {
    linie.push(`Główne (najbliższe): ${opis(glowne, dzis)}.`);
    const dni = dniDo(dzienOdliczania(glowne), dzis);
    if (dni > 0) linie.push(`Do dnia startu zostało ${tekstDni(dni)} – uwzględnij to w periodyzacji (np. tapering przed startem).`);
    if (!glowne.godzina_startu && glowne.rodzaj === 'hyrox') linie.push('Dokładna godzina startu nie jest jeszcze znana (HYROX publikuje listę startową zwykle w poniedziałek w tygodniu zawodów).');
    const okna = oknaKategorii(glowne.harmonogram, glowne.kategoria, glowne.dzien_startu);
    if (okna.length && !glowne.godzina_startu) linie.push(`Planowe okna startu kategorii: ${okna.map(o => `${opisDnia(o.dzien)} ${o.od}${o.do ? `–${o.do}` : ''}`).join('; ')}.`);
    for (const z of nadchodzace.slice(1)) linie.push(`- Kolejne: ${opis(z, dzis)}.`);
  }
  if (historia.length) linie.push(`Minione: ${historia.slice(0, 5).map(z => `${z.nazwa} (${opisDat(z.data_od, z.data_do)})`).join('; ')}.`);
  return linie;
}
