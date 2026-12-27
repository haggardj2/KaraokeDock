import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../../api";
import "./SongWishes.css";

interface SongHit {
  id: number;
  title: string;
  artist: string;
  album: string;
  /** Set when the song is in the music folder already. */
  file?: string;
}

interface Wish {
  id: number;
  artist: string;
  title: string;
  requested_by: string | null;
  status: "new" | "searching" | "downloading" | "preparing" | "ready" | "failed";
  detail: string | null;
}

const STATUS_TEXT: Record<Wish["status"], string> = {
  new: "Waiting",
  searching: "Looking for it",
  downloading: "Downloading",
  preparing: "Making the karaoke version",
  ready: "Ready to sing",
  failed: "Failed",
};

/** Ask for a song that is not in the library; the server finds and prepares it (server/src/wishes). */
export default function SongWishes({
  searchText,
  requestedBy,
  singerUuid,
  headers,
}: {
  searchText: string;
  requestedBy: string;
  singerUuid: string | undefined;
  headers: Record<string, string>;
}) {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [wishes, setWishes] = useState<Wish[]>([]);
  const [text, setText] = useState("");
  const [hits, setHits] = useState<SongHit[] | null>(null);
  const [titlesFirst, setTitlesFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const state = await api("/api/wishes");
      setEnabled(state.enabled);
      setWishes(state.wishes);
    } catch {
      // Keep what is on screen; the next poll tries again.
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load]);

  if (!enabled) return null;

  async function search(titles: boolean) {
    if (!text.trim()) return;
    setBusy(true);
    setMessage("");
    try {
      setHits(await api(`/api/wishes/search?q=${encodeURIComponent(text.trim())}${titles ? "&titles=1" : ""}`));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function check(id: number) {
    setBusy(true);
    try {
      setMessage((await api(`/api/wishes/${id}/check`, { method: "POST", headers })).message);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
      await load();
      setTimeout(() => void load(), 3000);
    }
  }

  async function wish(hit: SongHit) {
    setBusy(true);
    try {
      await api("/api/wishes", {
        method: "POST",
        headers,
        body: JSON.stringify({ artist: hit.artist, title: hit.title, file: hit.file, requestedBy, singerUuid }),
      });
      setHits(null);
      setText("");
      setMessage(hit.file ? `${hit.title} is being prepared.` : `${hit.title} is on its way. This can take a while.`);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="song-wishes">
      <button
        type="button"
        className="song-wishes-toggle"
        aria-expanded={open}
        onClick={() => {
          if (!open && !text) setText(searchText);
          setOpen(!open);
        }}
      >
        Song not in the list? Ask for it
        {wishes.length > 0 && <span>{wishes.length}</span>}
      </button>
      {open && (
        <>
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void search(titlesFirst);
            }}
          >
            <input
              value={text}
              maxLength={200}
              placeholder="Artist and title"
              aria-label="Artist and title"
              onChange={(event) => setText(event.target.value)}
            />
            <button type="submit" className="add-btn" disabled={busy || !text.trim()}>
              {busy ? "…" : "Search"}
            </button>
          </form>
          <label className="song-wishes-titles">
            <input
              type="checkbox"
              checked={titlesFirst}
              disabled={busy}
              onChange={(event) => {
                setTitlesFirst(event.target.checked);
                if (hits) void search(event.target.checked);
              }}
            />
            Search titles first
          </label>
          {message && <p role="status">{message}</p>}
          {hits && (
            <ul>
              {hits.length === 0 && <li>No songs found</li>}
              {hits.map((hit) => (
                <li key={hit.id}>
                  <div>
                    <strong>{hit.title}</strong>
                    <small>{[hit.artist, hit.album].filter(Boolean).join(" · ")}</small>
                  </div>
                  {hit.file && <small className="song-wishes-status ready">In your music</small>}
                  <button type="button" className="add-btn" disabled={busy} onClick={() => void wish(hit)}>
                    Ask
                  </button>
                </li>
              ))}
            </ul>
          )}
          {wishes.length > 0 && !hits && (
            <ul>
              {wishes.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.title}</strong>
                    <small>{item.artist}{item.requested_by ? ` · for ${item.requested_by}` : ""}</small>
                  </div>
                  <small className={`song-wishes-status ${item.status}`}>
                    {item.detail && !/^\d+%$/.test(item.detail)
                      ? item.detail
                      : `${STATUS_TEXT[item.status]} ${item.detail ?? ""}`}
                  </small>
                  {item.status !== "ready" && (
                    <button
                      type="button"
                      className="song-wishes-check"
                      disabled={busy}
                      title={item.status === "failed" ? "Try again" : "Check now"}
                      aria-label={`${item.status === "failed" ? "Try again" : "Check now"}: ${item.title}`}
                      onClick={() => void check(item.id)}
                    >
                      ↻
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
