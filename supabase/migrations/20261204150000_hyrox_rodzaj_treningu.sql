-- HYROX: rodzaj treningu zawodnika (04.12.2026)
--  * rodzaj_treningu: 'personalny' albo 'grupowy' (null = jeszcze nie ustawiono). Jeden naraz.
--  * treningi_personalne: stałe dni i godziny treningów personalnych, np.
--      [{"dzien":"pon","start":"18:00","koniec":"19:00"}, {"dzien":"czw","start":"07:00","koniec":null}]
--    (dzien: pon, wt, sr, czw, pt, sb, nd). Przy treningach grupowych grafik czyta serwer (łącznik trenera AI).
-- Zmienia tylko administrator (istniejąca zasada „hyrox_zawodnicy: admin”); zawodnik tylko czyta swój wpis.
alter table public.hyrox_zawodnicy add column if not exists rodzaj_treningu text;
alter table public.hyrox_zawodnicy add column if not exists treningi_personalne jsonb not null default '[]'::jsonb;

alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_rodzaj_treningu_check;
alter table public.hyrox_zawodnicy add constraint hyrox_zawodnicy_rodzaj_treningu_check
  check (rodzaj_treningu is null or rodzaj_treningu in ('personalny', 'grupowy'));

alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_treningi_personalne_check;
alter table public.hyrox_zawodnicy add constraint hyrox_zawodnicy_treningi_personalne_check
  check (jsonb_typeof(treningi_personalne) = 'array');
