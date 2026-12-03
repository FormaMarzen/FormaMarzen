-- HYROX: administrator może wyłączyć zawodnikowi sekcję DOMS/RPE (suwaki) w oknie zawodnika.
-- Domyślnie włączona (jak dotychczas). Zmienia tylko administrator (istniejąca zasada „hyrox_zawodnicy: admin”);
-- zawodnik tylko czyta swój wpis. Dotychczasowe wpisy DOMS/RPE zostają w bazie.
alter table public.hyrox_zawodnicy add column if not exists pokaz_samopoczucie boolean not null default true;
