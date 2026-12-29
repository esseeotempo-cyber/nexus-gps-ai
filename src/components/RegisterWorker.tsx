"use client";

import { useEffect } from "react";

export default function RegisterWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let observer: PerformanceObserver | undefined;
    let disposed = false;
    navigator.serviceWorker.register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then(({ active }) => {
        if (disposed || !active) return;
        // Na primeira visita os arquivos carregam antes de o worker assumir a página;
        // informa quais foram usados para que o app abra sem rede já na próxima vez.
        const warm = (urls: string[]) => {
          const assets = urls.filter((url) => url.startsWith(`${location.origin}/_next/static/`));
          if (assets.length) active.postMessage({ type: "warm", urls: assets });
        };
        observer = new PerformanceObserver((list) => warm(list.getEntries().map((entry) => entry.name)));
        observer.observe({ type: "resource", buffered: true });
        active.postMessage({ type: "warm", urls: ["/", "/offline"] });
      })
      .catch(() => {});
    return () => {
      disposed = true;
      observer?.disconnect();
    };
  }, []);
  return null;
}
