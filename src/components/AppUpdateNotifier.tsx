import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Sparkles, X } from 'lucide-react';

interface VersionInfo {
  version: string;
  updatedAt?: string;
  changes?: string[];
}

export const AppUpdateNotifier: React.FC = () => {
  const [currentVersion, setCurrentVersion] = useState<string>('v1.0.0');
  const [remoteVersionInfo, setRemoteVersionInfo] = useState<VersionInfo | null>(null);
  const [hasUpdate, setHasUpdate] = useState<boolean>(false);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [isUpdating, setIsUpdating] = useState<boolean>(false);

  const checkForUpdates = async () => {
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
          if (data.version !== storedBase) {
            setRemoteVersionInfo(data);
            setHasUpdate(true);
          }
        }
      }
    } catch {
      // Fallback
    }
  };

  useEffect(() => {
    checkForUpdates();
    const interval = setInterval(checkForUpdates, 3 * 60 * 1000);
    const handleFocus = () => checkForUpdates();
    window.addEventListener('focus', handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  const handleExecuteUpdate = async () => {
    setIsUpdating(true);
    try {
      if (remoteVersionInfo?.version) {
        localStorage.setItem('pos_app_base_version', remoteVersionInfo.version);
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
      // Proceed
    } finally {
      setIsUpdating(false);
      window.location.reload();
    }
  };

  return (
    <>
      {/* Discrete Build / Version Indicator Widget (Desktop) */}
      <div className="fixed bottom-2 left-2 z-40 hidden sm:flex items-center gap-1.5 rounded-md border border-slate-200 bg-white/95 px-2 py-1 text-[10px] font-mono text-slate-500 shadow-2xs backdrop-blur-xs select-none">
        <span className="h-1.5 w-1.5 rounded-full bg-[#76B900]" />
        <span>Build {currentVersion}</span>
        {hasUpdate && remoteVersionInfo && (
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="ml-1 rounded bg-[#76B900] px-1.5 py-0.5 text-[9px] font-bold text-slate-950 hover:bg-[#65a30d] cursor-pointer"
          >
            Actualizar {remoteVersionInfo.version}
          </button>
        )}
      </div>

      {/* Discrete Build / Version Indicator Widget (Mobile) */}
      <div className="sm:hidden fixed bottom-2 left-2 z-40">
        <button
          type="button"
          onClick={() => hasUpdate && setIsModalOpen(true)}
          className="flex items-center gap-1 rounded-md border border-slate-200 bg-white/95 px-2 py-1 text-[9px] font-mono text-slate-500 shadow-2xs backdrop-blur-xs cursor-pointer"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${hasUpdate ? 'bg-amber-500 animate-pulse' : 'bg-[#76B900]'}`} />
          <span>{hasUpdate ? `Actualizar ${remoteVersionInfo?.version}` : `Build ${currentVersion}`}</span>
        </button>
      </div>

      {/* Update Changelog Modal */}
      {isModalOpen && remoteVersionInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F7FEE7] text-[#76B900]">
                  <Download className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Actualización disponible</h3>
                  <p className="text-[11px] text-slate-500 font-mono">Versión {remoteVersionInfo.version}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {remoteVersionInfo.updatedAt && (
              <p className="text-[11px] text-slate-400">
                Publicado: {new Date(remoteVersionInfo.updatedAt).toLocaleString()}
              </p>
            )}

            {remoteVersionInfo.changes && remoteVersionInfo.changes.length > 0 && (
              <div className="space-y-2 rounded-xl bg-slate-50 p-3.5 border border-slate-100">
                <p className="text-xs font-bold text-slate-800">Novedades en esta versión:</p>
                <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                  {remoteVersionInfo.changes.map((change, idx) => (
                    <li key={idx}>{change}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Más tarde
              </button>
              <button
                type="button"
                disabled={isUpdating}
                onClick={handleExecuteUpdate}
                className="flex items-center gap-2 rounded-xl bg-[#76B900] px-4 py-2 text-xs font-bold text-slate-950 hover:bg-[#65a30d] transition-colors cursor-pointer shadow-sm disabled:opacity-50"
              >
                {isUpdating ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    <span>Actualizando...</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    <span>Actualizar y descargar ahora</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
