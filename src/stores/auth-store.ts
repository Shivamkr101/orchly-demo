import { create } from 'zustand';
import { User } from '@supabase/supabase-js';
import posthog from 'posthog-js';
import { supabase } from '../lib/supabase';

interface AuthState {
  user: User | null;
  loading: boolean;
  _initialized: boolean;
  setUser: (user: User | null) => void;
  setLoading: (loading: boolean) => void;
  initialize: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  loading: true,
  _initialized: false,
  setUser: (user) => {
    set({ user });
  },
  setLoading: (loading) => {
    set({ loading });
  },
  initialize: async () => {
    // Prevent duplicate initialization (and duplicate auth listeners)
    if (get()._initialized) return;
    set({ _initialized: true });

    try {
      const { data: { user } } = await supabase.auth.getUser();
      set({ user, loading: false });

      // Listen for auth changes (registered once)
      supabase.auth.onAuthStateChange((event, session) => {
        set({ user: session?.user || null });
      });
    } catch (error) {
      posthog.captureException(error, { source: 'auth-store' });
      set({ _initialized: false, loading: false });
    }
  },
}));