"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { supabase } from '../app/raporty/klienci/supabase';
import { isAdminEmail, isAdminPath, PRIMARY_ADMIN_EMAIL } from '@/lib/admin';

type Regulation = {
  id: string;
  slug: string;
  title: string;
  content: string;
  force_accept_date: string;
};

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || '';
  
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [isChecking, setIsChecking] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  
  const [pendingRegulations, setPendingRegulations] = useState<Regulation[]>([]);
  const [isAccepting, setIsAccepting] = useState(false);

  // Sprawdzanie ścieżek publicznych bez odwoływania się do obiektu window
  const isPublicPath = (() => {
    const lowerPath = pathname.toLowerCase();
    return (
      lowerPath === '/login' || 
      lowerPath.startsWith('/rejestracja') || 
      lowerPath === '/grafik-publiczny' || 
      lowerPath.startsWith('/grafik-publiczny') ||
      lowerPath.startsWith('/umowa-obozu/')
    );
  })();

  useEffect(() => {
    let isMounted = true;

    const checkAuthAndRegulations = async () => {
      // Dla ścieżek publicznych od razu zwalniamy blokadę
      if (isPublicPath) {
        if (isMounted) {
          setIsChecking(false);
          setIsAuthorized(true);
        }
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      
      if (!session) {
        if (isMounted) {
          setIsChecking(false);
          router.replace('/login'); // Używamy replace, aby użytkownik nie mógł cofnąć się wstecz do chronionej strony
        }
        return;
      } 
      
      if (isMounted) {
        setUserId(session.user.id);
        setUserEmail(session.user.email ?? null);
      }
      
      let isAdmin = false;
      const email = session.user.email?.toLowerCase();
      
      // BEZPIECZEŃSTWO: rola administratora wynika wyłącznie z listy w src/lib/admin.ts.
      // (Wcześniej brana była też z user_metadata, które każdy użytkownik może sam sobie ustawić.)
      // Panele administracyjne (raporty, ustawienia, komunikacja): oba konta właściciela
      // Pomijanie wymuszonej akceptacji regulaminu: jak dotąd tylko konto główne
      isAdmin = (email || '') === PRIMARY_ADMIN_EMAIL;

      if (!isAdminEmail(email) && isAdminPath(pathname)) {
        if (isMounted) {
          setIsChecking(false);
          router.replace('/');
        }
        return;
      }

      if (!isAdmin) {
        const { data: forcedRegs } = await supabase
          .from('regulations')
          .select('*')
          .not('force_accept_date', 'is', null);

        if (forcedRegs && forcedRegs.length > 0) {
          const { data: userAcceptances } = await supabase
            .from('regulation_acceptances')
            .select('*')
            .eq('user_id', session.user.id)
            .order('accepted_at', { ascending: false });

          const toAccept = forcedRegs.filter(reg => {
            const acceptance = userAcceptances?.find(a => a.regulation_slug === reg.slug);
            if (!acceptance) return true;
            
            const forceDate = new Date(reg.force_accept_date).getTime();
            const acceptedDate = new Date(acceptance.accepted_at).getTime();
            return acceptedDate < forceDate; 
          });

          if (isMounted) {
            setPendingRegulations(toAccept);
          }
        }
      }
      
      if (isMounted) {
        setIsAuthorized(true);
        setIsChecking(false);
      }
    };
    
    checkAuthAndRegulations();

    // Nasłuchiwanie zmian sesji (np. wylogowanie w innej zakładce)
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session && !isPublicPath) {
        router.replace('/login');
      }
    });

    return () => {
      isMounted = false;
      authListener.subscription.unsubscribe();
    };
  }, [pathname, isPublicPath, router]);

  const handleAccept = async (slug: string) => {
    if (!userId) return;
    setIsAccepting(true);

    const { error } = await supabase
      .from('regulation_acceptances')
      .insert([{ 
        user_id: userId, 
        user_email: userEmail,
        regulation_slug: slug 
      }]);

    if (!error) {
      setPendingRegulations(prev => prev.filter(r => r.slug !== slug));
    } else {
      console.error(error);
      alert('Wystąpił błąd podczas akceptacji. Spróbuj ponownie.');
    }
    
    setIsAccepting(false);
  };

  // Warunkowe renderowanie
  if (isPublicPath) {
    return <>{children}</>;
  }

  if (isChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-400 font-bold uppercase tracking-wider text-xs">
        Weryfikacja dostępu...
      </div>
    );
  }

  // Jeśli użytkownik nie ma sesji, a nie jest to publiczna ścieżka (zabezpieczenie na wypadek mignięcia renderu)
  if (!isAuthorized) {
    return null; 
  }

  if (pendingRegulations.length > 0) {
    const currentReg = pendingRegulations[0]; 
    
    return (
      <div className="fixed inset-0 z-[99999] bg-slate-900/40 backdrop-blur-md flex items-center justify-center p-4 sm:p-8">
        <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
          
          <div className="p-6 border-b border-slate-100 bg-amber-500 text-slate-950">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-white/20 rounded-xl">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>
              </div>
              <div>
                <h2 className="text-xl font-black uppercase tracking-wider">Wymagana akceptacja dokumentu</h2>
                <p className="text-sm font-semibold text-slate-900/80">Aby kontynuować korzystanie z aplikacji, zapoznaj się ze zaktualizowanymi zasadami.</p>
              </div>
            </div>
          </div>
          
          <div className="p-6 md:p-8 overflow-y-auto flex-1 bg-slate-50">
            <h3 className="text-2xl font-bold text-slate-800 mb-6 pb-4 border-b border-slate-200">
              {currentReg.title}
            </h3>
            <div className="prose prose-slate max-w-none text-slate-700 whitespace-pre-wrap leading-relaxed text-sm">
              {currentReg.content || 'Brak treści regulaminu.'}
            </div>
          </div>
          
          <div className="p-6 border-t border-slate-100 bg-white flex flex-col sm:flex-row justify-between items-center gap-4 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)]">
            <div className="text-xs font-bold text-slate-500 flex items-center gap-2">
              <svg className="w-4 h-4 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
              Klikając "Akceptuję", potwierdzasz znajomość powyższego dokumentu.
            </div>
            <button 
              onClick={() => handleAccept(currentReg.slug)}
              disabled={isAccepting}
              className="w-full sm:w-auto px-8 py-3.5 text-slate-950 bg-amber-500 rounded-xl hover:bg-amber-600 transition-colors font-black shadow-sm disabled:opacity-50 flex items-center justify-center gap-2 uppercase tracking-wider cursor-pointer"
            >
              {isAccepting ? 'Przetwarzanie...' : 'Akceptuję zasady'}
              {!isAccepting && <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path></svg>}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
