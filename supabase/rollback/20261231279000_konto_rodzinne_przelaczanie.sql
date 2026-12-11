-- Cofnięcie: Konto rodzinne – część 2 (przełączanie kont).
-- KOLEJNOŚĆ JEST WAŻNA: najpierw wyłączamy strażnika zapytań (inaczej po usunięciu funkcji każde zapytanie do API kończyłoby się błędem),
-- dopiero potem usuwamy funkcje i wyzwalacz. Tabela sesji zostaje (historia przełączeń) – usuń ją ręcznie tylko, jeśli na pewno
-- nie jest potrzebna:  drop table public.konta_rodzinne_sesje;
-- Funkcję serwerową (Edge Function) „konto-rodzinne-przelacz” można zostawić – bez funkcji w bazie i tak nic nie przełączy;
-- usuwa się ją w panelu Supabase: Edge Functions → konto-rodzinne-przelacz → Delete.
alter role authenticator reset pgrst.db_pre_request;
notify pgrst, 'reload config';

-- trwające przełączenia: kończymy i wylogowujemy (sesje logowania na cudze konto)
do $$
declare r record;
begin
  for r in select session_id from public.konta_rodzinne_sesje where zakonczono_at is null loop
    begin
      delete from auth.sessions where id = r.session_id;
    exception when others then null;
    end;
  end loop;
  update public.konta_rodzinne_sesje set zakonczono_at = now(), powod = 'wycofanie_zmiany' where zakonczono_at is null;
end $$;

drop trigger if exists konta_rodzinne_po_zmianie on public.konta_rodzinne;
drop function if exists public.konta_rodzinne_po_zmianie();
drop function if exists public.konto_rodzinne_powrot();
drop function if exists public.konto_rodzinne_sesja();
drop function if exists public.konto_rodzinne_przelacz_zapisz(bigint, text, uuid, text);
drop function if exists public.konto_rodzinne_przelacz_start(bigint, text, text);
drop function if exists public.konto_rodzinne_zakoncz_sesje(bigint, text);
drop function if exists public.konto_rodzinne_straznik();
drop function if exists public.konto_rodzinne_id_sesji();
