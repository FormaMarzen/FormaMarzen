// Sprawdzenie listy startowej dla jednych zawodów i zapis wyniku w hyrox_zawody.
// Używa podanego połączenia z bazą: harmonogram – klucz serwera; przycisk admina – sesja administratora.
// Zasada: godziny wpisanej ręcznie (start_lista = null) nie zmieniamy; start znaleziony na liście aktualizujemy.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { znajdzStart, type WynikStartu } from '@/lib/hyroxStartlista';
import { opisDnia } from '@/lib/hyroxZawody';

export type WynikSprawdzenia = { ok: boolean; stan: string; komunikat: string };

const opisWyniku = (w: WynikStartu) =>
  `${w.dzien ? `${opisDnia(w.dzien)}, ` : ''}godz. ${w.godzina} – ${w.kategoria || w.dywizja}${w.numer ? `, nr ${w.numer}` : ''}`;

export async function sprawdzStartZawodow(db: SupabaseClient, zawodyId: number): Promise<WynikSprawdzenia> {
  const { data: z, error } = await db.from('hyrox_zawody')
    .select('id, klient_id, zrodlo, zrodlo_id, nazwa, data_od, data_do, kategoria, dzien_startu, godzina_startu, start_lista')
    .eq('id', zawodyId).maybeSingle();
  if (error || !z) return { ok: false, stan: 'blad', komunikat: 'Nie znaleziono zawodów.' };
  if (z.zrodlo !== 'hyroxpoland') return { ok: false, stan: 'reczne', komunikat: 'Lista startowa jest tylko dla zawodów z hyroxpoland.com.' };
  if (z.godzina_startu && !z.start_lista) {
    return { ok: true, stan: 'reczne', komunikat: 'Godzina startu jest wpisana ręcznie – automat jej nie zmienia (wyczyść godzinę, aby włączyć automat).' };
  }
  const { data: k } = await db.from('klienci').select('"Imię", "Nazwisko"').eq('id', z.klient_id).maybeSingle();
  const imie = String(k?.['Imię'] || '').trim();
  const nazwisko = String(k?.['Nazwisko'] || '').trim();
  if (!nazwisko) return { ok: false, stan: 'blad', komunikat: 'Zawodnik nie ma wpisanego nazwiska.' };

  const s = await znajdzStart({
    imie, nazwisko, zrodloId: z.zrodlo_id, nazwa: z.nazwa, dataOd: z.data_od, dataDo: z.data_do,
    kategoria: z.kategoria, dzien: z.dzien_startu,
  });

  const teraz = new Date().toISOString();
  const zmiany: Record<string, unknown> = { start_sprawdzono_at: teraz, start_kandydaci: null };
  const zastosuj = (w: WynikStartu, grupa: string) => {
    const dzienOk = w.dzien && w.dzien >= z.data_od && w.dzien <= (z.data_do || z.data_od);
    Object.assign(zmiany, {
      godzina_startu: w.godzina,
      dzien_startu: dzienOk ? w.dzien : z.dzien_startu,
      kategoria: w.kategoria || z.kategoria,
      start_lista: { ...w, grupa, znaleziono: teraz },
      start_komunikat: `Z listy startowej: ${opisWyniku(w)}.`,
      updated_at: teraz,
    });
  };

  let wynik: WynikSprawdzenia;
  if (s.stan === 'znaleziono') {
    zastosuj(s.wynik, s.grupa);
    wynik = { ok: true, stan: 'znaleziono', komunikat: `Znaleziono na liście startowej: ${opisWyniku(s.wynik)}.` };
  } else if (s.stan === 'kilka') {
    const numer = (z.start_lista as { numer?: string } | null)?.numer;
    const wybrany = numer ? s.kandydaci.find(c => c.numer === numer) : undefined;
    if (wybrany) {
      zastosuj(wybrany, s.grupa);
      wynik = { ok: true, stan: 'znaleziono', komunikat: `Zaktualizowano wybrany start: ${opisWyniku(wybrany)}.` };
    } else {
      zmiany.start_kandydaci = s.kandydaci;
      zmiany.start_komunikat = s.komunikat;
      wynik = { ok: true, stan: 'kilka', komunikat: s.komunikat };
    }
  } else {
    // nie zmieniamy wcześniej znalezionego startu (lista mogła chwilowo nie odpowiedzieć)
    zmiany.start_komunikat = s.komunikat;
    wynik = { ok: true, stan: s.stan, komunikat: s.komunikat };
  }

  const { error: e2 } = await db.from('hyrox_zawody').update(zmiany).eq('id', zawodyId);
  if (e2) return { ok: false, stan: 'blad', komunikat: `Nie udało się zapisać: ${e2.message}` };
  return wynik;
}
