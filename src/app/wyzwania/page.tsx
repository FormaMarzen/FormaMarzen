import { redirect } from 'next/navigation';
import { ZAKLADKA_WYZWANIA } from '@/lib/funkcjeKlubu';
import Wyzwania from './Wyzwania';

// Zakładka schowana (src/lib/funkcjeKlubu.ts) – wejście z adresu przenosi na stronę główną.
export default function Page() {
  if (!ZAKLADKA_WYZWANIA) redirect('/');
  return <Wyzwania />;
}
