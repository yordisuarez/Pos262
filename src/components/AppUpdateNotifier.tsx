import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, Sparkles } from 'lucide-react';
import { formatShortVersion, isRemoteVersionNewer } from '../services/syncMerge';
import { isUpdateSnoozed, makeUpdateSnooze, parseUpdateSnooze } from '../utils/updateSnooze';

interface VersionInfo {
  version: string;
  updatedAt?: string;
  changes?: string[];
}

const SNOOZE_KEY = 'pos_update_snooze';

export const AppUpdateNotifier: React.FC = () => {
  const [currentVersion, setCurrentVersion] = useState<string>('v1.0.0');
  const [remoteVersionInfo, setRemoteVersionInfo] = useState<VersionInfo | null>(null);
  const [hasUpdate, setHasUpdate] = useState<boolean>(false);
  const [showFloating, setShowFloating] = useState<boolean>(false);
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [isUpdating, setIsUpdating] = useState<boolean>(false);
  const snoozeTimer = useRef<number | null>(null);

  const scheduleFloating = useCallback((version: string) => {
    if (snoozeTimer.current) window.clearTimeout(snoozeTimer.current);
    const snooze = parseUpdateSnooze(localStorage.getItem(SNOOZE_KEY));
    if (isUpdateSnoozed(snooze, version)) {
      setShowFloating(false);
      snoozeTimer.current = window.setTimeout(
        () => setShowFloating(true),
        Math.max(0, (snooze?.until ?? Date.now()) - Date.now()),
      );
    } else {
      setShowFloating(true);
    }
  }, []);

  const checkForUpdates = useCallback(async () => {
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) return;
      const data: VersionInfo = await res.json();
      if (data && data.version) {
        const storedBase = localStorage.getItem('pos_app_base_version');
        if (!storedBase) {
          localStorage.setItem('pos_app_base_version', data.version);
          setCurrentVersion(data.version);
        } else {
          setCurrentVersion(storedBase);
          if (isRemoteVersionNewer(storedBase, data.version)) {
            setRemoteVersionInfo(data);
            setHasUpdate(true);
            scheduleFloating(data.version);
          }
        }
      }
    } catch {
      // Fallback
    }
  }, [scheduleFloating]);

  useEffect(() => {
    checkForUpdates();
    const interval = setInterval(checkForUpdates, 3 * 60 * 1000);
    const handleFocus = () => checkForUpdates();
    window.addEventListener('focus', handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      if (snoozeTimer.current) window.clearTimeout(snoozeTimer.current);
    };
  }, [checkForUpdates]);

  // No interrumpir cobros ni modales: el flotante espera debajo y reaparece al cerrar.
  useEffect(() => {
    const detectModal = () => {
      setModalOpen(Boolean(document.querySelector('.fixed.inset-0')));
    };
    detectModal();
    const observer = new MutationObserver(detectModal);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const handleLater = () => {
    if (remoteVersionInfo?.version) {
      localStorage.setItem(SNOOZE_KEY, JSON.stringify(makeUpdateSnooze(remoteVersionInfo.version)));
      scheduleFloating(remoteVersionInfo.version);
    } else {
      setShowFloating(false);
    }
  };

  const handleExecuteUpdate = async () => {
    setIsUpdating(true);
    try {
      if (remoteVersionInfo?.version) {
        localStorage.setItem('pos_app_base_version', remoteVersionInfo.version);
        localStorage.removeItem(SNOOZE_KEY);
      }
      if (typeof caches !== 'undefined' && caches.keys) {
        const cacheKeys = await caches.keys();
        await Promise.all(cacheKeys.map((key) => caches.delete(key)));
      }
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((reg) => reg.update()));
      }
    } catch {
      // Proceed without touching IndexedDB
    } finally {
      setIsUpdating(false);
      window.location.reload();
    }
  };

  const shortRemote = formatShortVersion(remoteVersionInfo?.version ?? currentVersion);

  return (
    <>
      <button
        type="button"
        onClick={() => (hasUpdate ? setShowFloating(true) : checkForUpdates())}
        title={hasUpdate ? `Nueva versión ${shortRemote} disponible` : `Versión actual ${currentVersion} (Al día)`}
        className={`inline-flex max-w-[76px] items-center gap-1 overflow-hidden rounded-md border px-2 py-1 text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          hasUpdate
            ? 'pos-update-button border-[#76B900] bg-[#F7FEE7] text-[#3F6212] hover:bg-[#ECFCCB]'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
        }`}
      >
        <Sparkles className={`h-3 w-3 shrink-0 ${hasUpdate ? 'text-[#65a30d]' : 'text-slate-400'}`} />
        <span className="truncate">{hasUpdate ? shortRemote : formatShortVersion(currentVersion)}</span>
      </button>

      {hasUpdate && showFloating && !modalOpen && remoteVersionInfo && (
        <div className="pos-update-float" role="status" aria-live="polite">
          <p className="pos-update-float-title">Nueva versión disponible</p>
          <p className="pos-update-float-version">{shortRemote}</p>
          <div className="pos-update-float-actions">
            <button
              type="button"
              disabled={isUpdating}
              onClick={handleExecuteUpdate}
              className="pos-update-float-now"
            >
              {isUpdating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Actualizar
            </button>
            <button type="button" onClick={handleLater} className="pos-update-float-later">
              Después
            </button>
          </div>
        </div>
      )}
    </>
  );
};
