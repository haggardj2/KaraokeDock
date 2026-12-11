import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import MaterialIcon from "../../components/MaterialIcon";

type CatalogStatus = {
  songCount: number;
  updatedAt: string | null;
  lastError: { at: string; message: string } | null;
  running: boolean;
  progress: { scannedThroughId: number; found: number } | null;
};

// Admin › KaraFun: a copy of the KaraFun song list. On Station it is kept for the Remote Requests
// Gateway, so singers there can search KaraFun songs without the Gateway holding the KaraFun login;
// elsewhere (the Docker server) there is no Gateway, so the card does not mention one.
export default function KarafunCatalogCard({ sessionToken, canRefresh, stationMode }: {
  sessionToken: string;
  canRefresh: boolean;
  stationMode: boolean;
}) {
  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setStatus(await api("/api/admin/karafun/catalog", { headers: { "x-session-token": sessionToken } }));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the catalog status.");
    }
  }, [sessionToken]);

  useEffect(() => {
    void load();
  }, [load]);

  // Follow a running download.
  useEffect(() => {
    if (!status?.running) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [status?.running, load]);

  async function refresh() {
    try {
      setStatus(await api("/api/admin/karafun/catalog/refresh", { method: "POST", headers: { "x-session-token": sessionToken } }));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the download.");
    }
  }

  return (
    <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--color-border)" }}>
      <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>
        <MaterialIcon name="cloud_sync" style={{ fontSize: 18, verticalAlign: "text-bottom", marginRight: 6 }} />
        {stationMode ? "Catalog for the Remote Requests Gateway" : "KaraFun Catalog"}
      </h3>
      <p style={{ margin: "0 0 10px", color: "var(--color-text-muted)", fontSize: 13 }}>
        {stationMode
          ? "Station downloads the KaraFun song list about once a week (it takes a few minutes) and sends it to the Gateway, so singers there can search KaraFun songs. Your KaraFun login stays on this Station."
          : "A copy of the full KaraFun song list, downloaded with your KaraFun login. Downloading it takes a few minutes."}
      </p>
      {error && <p style={{ margin: "0 0 8px", color: "var(--color-danger)", fontSize: 14 }}>{error}</p>}
      {status && (
        <p style={{ margin: "0 0 10px", fontSize: 14 }} role="status">
          {status.running
            ? `Downloading… ${status.progress ? `${status.progress.found.toLocaleString()} songs so far` : ""}`
            : status.updatedAt
              ? `${status.songCount.toLocaleString()} songs, downloaded ${new Date(status.updatedAt).toLocaleString()}.`
              : "Not downloaded yet."}
          {status.lastError && !status.running && (
            <span style={{ display: "block", color: "var(--color-danger)", marginTop: 4 }}>
              Last download failed ({new Date(status.lastError.at).toLocaleString()}): {status.lastError.message}
            </span>
          )}
        </p>
      )}
      <button className="btn" type="button" disabled={!canRefresh || !status || status.running} onClick={() => void refresh()}>
        <MaterialIcon name="refresh" />{status?.running ? "Downloading…" : "Download now"}
      </button>
    </div>
  );
}
