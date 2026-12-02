import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const DataRefreshContext = createContext(null);

/**
 * Signal global après enregistrement d'un paiement pour synchroniser
 * dashboard, alertes sidebar, et pages montées.
 */
export function DataRefreshProvider({ children }) {
  const [paymentTick, setPaymentTick] = useState(0);

  const notifyPaymentRecorded = useCallback(() => {
    setPaymentTick((t) => t + 1);
  }, []);

  return (
    <DataRefreshContext.Provider value={{ paymentTick, notifyPaymentRecorded }}>
      {children}
    </DataRefreshContext.Provider>
  );
}

export function useDataRefresh() {
  const ctx = useContext(DataRefreshContext);
  if (!ctx) {
    throw new Error('useDataRefresh must be used within DataRefreshProvider');
  }
  return ctx;
}

/** Exécute callback à chaque paiement enregistré (ignore le montage initial). */
export function usePaymentRefresh(callback) {
  const { paymentTick } = useDataRefresh();
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    if (paymentTick === 0) return;
    cbRef.current?.();
  }, [paymentTick]);
}
