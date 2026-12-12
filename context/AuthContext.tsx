import {
    createContext,
    useContext,
    useEffect,
    useState,
  } from 'react';
  import { AppState, AppStateStatus } from 'react-native';

  import { Session } from '@supabase/supabase-js';
  import { supabase } from '../services/supabase';

  type AuthContextType = {
    session: Session | null;
    loading: boolean;
  };

  const AuthContext = createContext<AuthContextType>({
    session: null,
    loading: true,
  });

  export const AuthProvider = ({
    children,
  }: {
    children: React.ReactNode;
  }) => {
    const [session, setSession] = useState<Session | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
      let isMounted = true;
      let receivedAuthEvent = false;

      const syncRefreshWithAppState = (state: AppStateStatus) => {
        if (state === 'active') {
          void supabase.auth.startAutoRefresh();
        } else {
          void supabase.auth.stopAutoRefresh();
        }
      };

      syncRefreshWithAppState(AppState.currentState);
      const appStateSubscription = AppState.addEventListener(
        'change',
        syncRefreshWithAppState
      );

      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((_event, nextSession) => {
        receivedAuthEvent = true;
        if (!isMounted) return;
        setSession(nextSession);
        setLoading(false);
      });

      void supabase.auth.getSession().then(({ data, error }) => {
        if (!isMounted || receivedAuthEvent) return;
        if (error) {
          console.warn('Could not restore the saved session:', error.message);
          return;
        }
        setSession(data.session);
        setLoading(false);
      });

      return () => {
        isMounted = false;
        subscription.unsubscribe();
        appStateSubscription.remove();
        void supabase.auth.stopAutoRefresh();
      };
    }, []);

    return (
      <AuthContext.Provider value={{ session, loading }}>
        {children}
      </AuthContext.Provider>
    );
  };

  export const useAuth = () => useContext(AuthContext);
