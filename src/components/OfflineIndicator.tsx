import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { subscribeNativeNetwork } from '../lib/native';

export function OfflineIndicator() {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const unsubNative = subscribeNativeNetwork((connected) => {
      setOnline(connected);
    });

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubNative();
    };
  }, []);

  if (online) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-amber-900 text-amber-50 px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 border-b border-amber-700"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
      <span>
        You are currently offline. Report downloads and cutting optimization require an active connection.
      </span>
    </div>
  );
}
