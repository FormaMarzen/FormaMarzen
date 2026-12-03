import { redirect } from 'next/navigation';
import { ZAKLADKA_WYNIKI } from '@/lib/funkcjeKlubu';
import MojeWyniki from './MojeWyniki';

// Zakładka schowana (src/lib/funkcjeKlubu.ts) – wejście z adresu przenosi na stronę główną.
export default function Page() {
  if (!ZAKLADKA_WYNIKI) redirect('/');
  return <MojeWyniki />;
}
