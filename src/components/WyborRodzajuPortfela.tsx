'use client';
// Okienko wyboru przy zmianie portfela przez administratora: doładowanie (własne pieniądze) albo bonus od klubu.
import type { RodzajPortfela } from '@/lib/portfel';

export default function WyborRodzajuPortfela({
  wartosc,
  onZmiana,
}: {
  wartosc: RodzajPortfela;
  onZmiana: (r: RodzajPortfela) => void;
}) {
  const opcje: Array<{ r: RodzajPortfela; tytul: string; opis: string }> = [
    { r: 'doladowanie', tytul: '💵 Doładowanie', opis: 'Gotówka, przelew, zwrot – własne pieniądze klubowicza, nigdy się nie kasują.' },
    { r: 'bonus', tytul: '🎁 Bonus', opis: 'Nagroda od klubu (np. „+20 PLN” z „Twojego bonusu”) – wygasa przy utracie ciągłości karnetu.' },
  ];
  return (
    <div className="space-y-1" data-testid="wybor-rodzaju-portfela">
      <span className="font-bold text-slate-700">Rodzaj środków *</span>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {opcje.map(o => (
          <label
            key={o.r}
            className={`cursor-pointer rounded-xl border p-3 space-y-1 transition-colors ${
              wartosc === o.r ? 'border-amber-500 bg-amber-50' : 'border-slate-200 bg-white hover:border-amber-300'
            }`}
          >
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="rodzaj-portfela"
                value={o.r}
                checked={wartosc === o.r}
                onChange={() => onZmiana(o.r)}
              />
              <span className="font-black text-slate-800">{o.tytul}</span>
            </div>
            <div className="text-[10px] text-slate-500 leading-snug">{o.opis}</div>
          </label>
        ))}
      </div>
    </div>
  );
}
