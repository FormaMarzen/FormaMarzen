-- Cofnięcie 20261231200000_wydarzenia_usun_stara_liste.sql: odtwarza kolumnę wydarzenia.uczestnicy (JSON)
-- i wypełnia ją z tabeli wydarzenia_uczestnicy (te same pola co stara lista: id klienta, imię, nazwisko, e-mail, status).

alter table public.wydarzenia add column if not exists uczestnicy jsonb default '[]'::jsonb;

update public.wydarzenia w
   set uczestnicy = coalesce((
     select jsonb_agg(jsonb_build_object(
              'id', u.klient_id, 'imie', u.imie, 'nazwisko', u.nazwisko,
              'email', u.email, 'status_platnosci', u.status_platnosci)
            order by u.kolejnosc nulls last, u.id)
       from public.wydarzenia_uczestnicy u
      where u.wydarzenie_id = w.id), '[]'::jsonb);
