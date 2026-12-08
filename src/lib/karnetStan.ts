// Napis stanu karnetu dla ekranów (strona główna, Karnet, profil u administratora).
// Napis „Zawieszony…” zapisywany przy zawieszeniu pokazujemy tylko w trakcie zawieszenia:
// przed jego początkiem karnet działa normalnie (zawieszenie jest tylko zaplanowane), a po końcu
// serwer i tak zmienia napis na „Ważny do: …” (karnet_zawieszenia_zakoncz, co godzinę).

type KarnetStan = {
  statusTekst?: string | null;
  waznyDo?: string | null;
  rata?: string | null;
  zawieszonyOd?: string | null;
  zawieszonyDo?: string | null;
};

/** Czy zawieszenie trwa w podanym dniu (RRRR-MM-DD). */
export function zawieszenieTrwa(k: KarnetStan | null | undefined, dzis: string): boolean {
  if (!k?.zawieszonyOd) return false;
  if (k.zawieszonyOd > dzis) return false;
  return !k.zawieszonyDo || k.zawieszonyDo >= dzis;
}

/** Zawieszenie zaplanowane na później (jeszcze się nie zaczęło) albo null. */
export function zawieszenieZaplanowane(k: KarnetStan | null | undefined, dzis: string): { od: string; do: string | null } | null {
  if (!k?.zawieszonyOd || k.zawieszonyOd <= dzis) return null;
  return { od: k.zawieszonyOd, do: k.zawieszonyDo || null };
}

/** Napis stanu karnetu bez nieaktualnego „Zawieszony…”, gdy zawieszenie w tej chwili nie trwa. */
export function napisStanuKarnetu(k: KarnetStan, dzis: string): string {
  const tekst = k.statusTekst || (k.waznyDo ? `Ważny do: ${k.waznyDo}` : '');
  // „Zawieszony / Zawieszona” – nie „Bonus z zawieszenia” (to inny, aktualny stan umowy)
  if (!/zawieszon/i.test(tekst) || zawieszenieTrwa(k, dzis) || !k.waznyDo) return tekst;
  if (/umowa\s*12m/i.test(tekst)) return `Umowa 12M (Rata ${k.rata || '0 / 12'} • Ważny do: ${k.waznyDo})`;
  return `Ważny do: ${k.waznyDo}`;
}
