import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import MaterialIcon from "../../components/MaterialIcon";
import ProfileDialog from "../../components/ProfileDialog";
import "./BadTracksSection.css";

type BadTrack = {
  id: number;
  source: string;
  kind: string;
  title: string | null;
  artist: string | null;
  discId: string | null;
  fileName: string | null;
  folder: string | null;
  externalUrl: string | null;
  reason: string | null;
  markedAt: string;
  markedBy: string | null;
  filesDeleted: boolean;
  queued: boolean;
};

const sourceLabel = (track: BadTrack) =>
  track.source === "local" ? (track.kind === "mp4" ? "Local video" : "Local CDG") : track.source === "karaoke-nerds" ? "Karaoke Nerds" : track.source;

/** The track's URL when it is a web link that is safe to open, otherwise null. */
function webLink(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

const formatMarkedDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

// Tracks hosts marked as not working. They stay hidden from search until restored here;
// deleting removes a local track's file(s) from disk.
export default function BadTracksSection({ sessionToken }: { sessionToken: string }) {
  const [tracks, setTracks] = useState<BadTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = tracks.find((track) => track.id === selectedId) ?? null;
  const headers = { "x-session-token": sessionToken };

  const load = useCallback(async () => {
    setError("");
    try {
      setTracks(await api("/api/admin/bad-tracks", { headers: { "x-session-token": sessionToken } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load bad tracks.");
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => { void load(); }, [load]);

  async function act(track: BadTrack, action: "restore" | "delete") {
    if (action === "delete" && !confirm(
      `Delete the file${track.kind === "cdgmp3" ? "s" : ""} for "${track.title ?? "this track"}" from disk?\n\n${track.fileName ?? ""}\n\nThis cannot be undone.`,
    )) return;
    setBusyId(track.id);
    setError("");
    setMessage("");
    try {
      const result = await api(`/api/admin/bad-tracks/${track.id}/${action}`, { method: "POST", headers });
      setMessage(action === "restore"
        ? `Restored "${track.title}". It shows in search again.`
        : result.removed
          ? `Deleted "${track.title}" and removed it from the library.`
          : `Deleted the file for "${track.title}". It stays hidden because past performances refer to it.`);
      setSelectedId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <h2><MaterialIcon name="report" style={{ fontSize: 24, verticalAlign: "text-bottom", marginRight: 8 }} />Bad Tracks</h2>
      </div>
      <div className="card-content">
        <p style={{ margin: "0 0 16px", color: "var(--color-text-muted)", fontSize: 14 }}>
          Songs a host marked as not working. They are hidden from search and cannot be requested. Restore a song to
          show it again, or delete a local song's file(s). Deleting needs the library folder mapped read/write in Docker.
        </p>
        {message && <div className="banner success">{message}</div>}
        {error && <div className="banner" role="alert">{error}</div>}
        {loading ? <p>Loading…</p> : tracks.length === 0 ? (
          <div className="empty-state">
            <MaterialIcon name="task_alt" className="empty-icon" />
            <div className="empty-text">No bad tracks</div>
          </div>
        ) : (
          <div className="bad-tracks-table-wrap">
            <table className="bad-tracks-table">
              <thead>
                <tr>
                  <th className="col-song">Song</th>
                  <th className="col-source">Source</th>
                  <th className="col-reason">Reason</th>
                  <th className="col-marked">Marked</th>
                  <th className="col-actions"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {tracks.map((track) => {
                  const link = webLink(track.externalUrl);
                  return (
                    <tr key={track.id} tabIndex={0} aria-label={`Details for ${track.title ?? "this track"}`}
                      onClick={() => setSelectedId(track.id)}
                      onKeyDown={(event) => {
                        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                          event.preventDefault();
                          setSelectedId(track.id);
                        }
                      }}>
                      <td className="col-song truncate" title={`${track.title ?? ""}${track.artist ? ` — ${track.artist}` : ""}`}>
                        <span className="song-title">{track.title ?? "Unknown title"}</span>
                        {track.artist && <span className="song-artist"> — {track.artist}</span>}
                        {track.queued && <span className="tag">In queue</span>}
                        {track.filesDeleted && <span className="tag">File deleted</span>}
                      </td>
                      <td className="col-source truncate">{sourceLabel(track)}</td>
                      <td className="col-reason truncate muted" title={track.reason ?? undefined}>{track.reason ?? "—"}</td>
                      <td className="col-marked truncate muted" title={new Date(track.markedAt).toLocaleString()}>
                        {formatMarkedDate(track.markedAt)}
                      </td>
                      <td className="col-actions" onClick={(event) => event.stopPropagation()}>
                        <span className="row-actions">
                          {link && (
                            <a className="btn-icon" href={link} target="_blank" rel="noopener noreferrer"
                              title="Open video" aria-label={`Open video for ${track.title}`}>
                              <MaterialIcon name="open_in_new" />
                            </a>
                          )}
                          <button className="btn-icon" title="Restore: show in search again" aria-label={`Restore ${track.title}`}
                            disabled={busyId != null || track.filesDeleted} onClick={() => void act(track, "restore")}>
                            <MaterialIcon name="undo" />
                          </button>
                          {track.source === "local" && !track.filesDeleted && (
                            <button className="btn-icon danger" title="Delete file(s) from disk" aria-label={`Delete ${track.title}`}
                              disabled={busyId != null || track.queued} onClick={() => void act(track, "delete")}>
                              <MaterialIcon name="delete" />
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {selected && <BadTrackDialog track={selected} busy={busyId != null} onClose={() => setSelectedId(null)} onAct={act} />}
    </div>
  );
}

function BadTrackDialog({ track, busy, onClose, onAct }: {
  track: BadTrack;
  busy: boolean;
  onClose: () => void;
  onAct: (track: BadTrack, action: "restore" | "delete") => Promise<void>;
}) {
  const link = webLink(track.externalUrl);
  const canDelete = track.source === "local" && !track.filesDeleted;
  return (
    <ProfileDialog title="Bad track" className="bad-track-dialog" onClose={busy ? undefined : onClose}>
      <dl className="bad-track-details">
        <dt>Song</dt>
        <dd>{track.title ?? "Unknown title"}{track.artist ? ` — ${track.artist}` : ""}</dd>
        {track.discId && (<><dt>Disc ID</dt><dd>{track.discId}</dd></>)}
        <dt>Source</dt>
        <dd>{sourceLabel(track)}</dd>
        <dt>Reason</dt>
        <dd className="bad-track-reason">{track.reason ?? "No reason given"}</dd>
        <dt>Marked</dt>
        <dd>{new Date(track.markedAt).toLocaleString()}{track.markedBy ? ` by ${track.markedBy}` : ""}</dd>
        {track.externalUrl && (
          <>
            <dt>Link</dt>
            <dd>{link ? <a href={link} target="_blank" rel="noopener noreferrer">{track.externalUrl}</a> : track.externalUrl}</dd>
          </>
        )}
        {track.fileName && (<><dt>File</dt><dd><code>{track.fileName}</code></dd></>)}
        {track.folder && (<><dt>Folder</dt><dd><code>{track.folder}</code></dd></>)}
        {(track.queued || track.filesDeleted) && (
          <>
            <dt>Status</dt>
            <dd>
              {track.queued && "Still in the queue. Remove it from the queue before deleting its file. "}
              {track.filesDeleted && "File deleted; kept for past performances."}
            </dd>
          </>
        )}
      </dl>
      <div className="bad-track-dialog-footer">
        {canDelete && (
          <button type="button" className="danger" disabled={busy || track.queued} onClick={() => void onAct(track, "delete")}>
            <MaterialIcon name="delete" /> Delete file{track.kind === "cdgmp3" ? "s" : ""}
          </button>
        )}
        <button type="button" disabled={busy || track.filesDeleted} onClick={() => void onAct(track, "restore")}>
          <MaterialIcon name="undo" /> Restore
        </button>
      </div>
    </ProfileDialog>
  );
}
