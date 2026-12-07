'use client';

import React, { createContext, useState, ReactNode, useCallback, useMemo } from 'react';

interface HeaderState {
  title: string;
  description: string;
  action?: ReactNode;
  actionButton?: { label: string; onClick: () => void } | null;
  tabs?: ReactNode;
}

interface HeaderContextType {
  headerState: HeaderState;
  updateHeader: (updates: Partial<HeaderState>) => void;
  resetHeader: () => void;
}

const defaultHeaderState: HeaderState = {
  title: '',
  description: '',
  action: null,
  actionButton: null,
  tabs: null,
};

const HeaderContext = createContext<HeaderContextType | undefined>(undefined);

interface HeaderProviderProps {
  children: ReactNode;
}

export const HeaderProvider: React.FC<HeaderProviderProps> = ({ children }) => {
  const [headerState, setHeaderState] = useState<HeaderState>(defaultHeaderState);

  const updateHeader = useCallback((updates: Partial<HeaderState>) => {
    setHeaderState(prev => ({ ...prev, ...updates }));
  }, []);

  const resetHeader = useCallback(() => {
    setHeaderState(defaultHeaderState);
  }, []);

  // Memoized so consumers only re-render when headerState actually changes;
  // updateHeader and resetHeader are stable useCallbacks.
  const value = useMemo(
    () => ({ headerState, updateHeader, resetHeader }),
    [headerState, updateHeader, resetHeader]
  );

  return (
    <HeaderContext.Provider value={value}>
      {children}
    </HeaderContext.Provider>
  );
}; 