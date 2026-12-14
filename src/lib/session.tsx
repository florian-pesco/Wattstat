import { createContext, useContext } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { UserProfile } from '../types';

export interface SessionState {
  session: Session | null;
  profile: UserProfile | null;
  authLoading: boolean;
}

export const SessionContext = createContext<SessionState>({ session: null, profile: null, authLoading: false });

export function useSessionState(): SessionState {
  return useContext(SessionContext);
}
