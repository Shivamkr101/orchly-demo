import React, { createContext, useState, useMemo } from 'react';

type DateRange = '7d' | '30d' | '60d' | '90d';

interface OrganicContextType {
  dateRange: DateRange;
  setDateRange: (range: DateRange) => void;
  selectedMetrics: string[];
  setSelectedMetrics: React.Dispatch<React.SetStateAction<string[]>>;
}

// Provide default values instead of undefined
const defaultContext: OrganicContextType = {
  dateRange: '30d',
  setDateRange: () => {},
  selectedMetrics: ['clicks', 'impressions'],
  setSelectedMetrics: () => {},
};

const OrganicContext = createContext<OrganicContextType>(defaultContext);

interface OrganicProviderProps {
  children: React.ReactNode;
}

export const OrganicProvider: React.FC<OrganicProviderProps> = ({ children }) => {
  const [dateRange, setDateRange] = useState<DateRange>('30d');
  const [selectedMetrics, setSelectedMetrics] = useState<string[]>(['clicks', 'impressions']);

  // Memoized so consumers only re-render when the state actually changes;
  // the two setters are stable useState dispatchers.
  const value: OrganicContextType = useMemo(
    () => ({
      dateRange,
      setDateRange,
      selectedMetrics,
      setSelectedMetrics,
    }),
    [dateRange, selectedMetrics]
  );

  return (
    <OrganicContext.Provider value={value}>
      {children}
    </OrganicContext.Provider>
  );
}; 