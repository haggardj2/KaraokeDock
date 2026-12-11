import { useEffect, useId, useState, type FormEvent } from 'react'
import { api } from '../api'
import { describeLibraryFormat, previewTrackFilename, type LibraryParseMode } from '../trackFilename'
import MaterialIcon from './MaterialIcon'
import ProfileDialog from './ProfileDialog'
import './TrackToolsDialog.css'

/** A queued or library track (by ID), or a Karaoke Nerds result that was never queued. */
export type TrackToolsTarget =
  | { trackId: number; title?: string | null; artist?: string | null }
  | { external: { url: string; title: string; artist?: string | null; brand?: string | null } }

type TrackToolsInfo = {
  id: number
  source: string
  kind: string
  title: string | null
  artist: string | null
  discId: string | null
  fileName: string | null
  parseMode: LibraryParseMode | null
  usesDiscId: boolean
  canRename: boolean
  canMarkBad: boolean
  bad: { reason: string | null; markedAt: string; markedBy: string | null } | null
}

const REASONS = ['Corrupt or will not play', 'Incomplete or cuts off', 'Wrong song or lyrics', 'Video deleted or unavailable', 'Bad audio or out of sync']

/**
 * Host fixes for a track: rename its file(s) to the library's filename format, or mark it bad so
 * it is hidden from search until an admin restores it or deletes it.
 */
export default function TrackToolsDialog({ target, headers, onClose, onDone }: {
  target: TrackToolsTarget
  headers: Record<string, string>
  onClose: () => void
  onDone: (message: string) => void
}) {
  const formId = useId()
  const trackId = 'trackId' in target ? target.trackId : null
  const [info, setInfo] = useState<TrackToolsInfo | null>(null)
  const [loading, setLoading] = useState(trackId != null)
  const [view, setView] = useState<'menu' | 'rename' | 'bad'>(trackId == null ? 'bad' : 'menu')
  const [discId, setDiscId] = useState('')
  const [artist, setArtist] = useState('')
  const [title, setTitle] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const shownTitle = info?.title ?? ('external' in target ? target.external.title : target.title) ?? 'Unknown song'
  const shownArtist = info?.artist ?? ('external' in target ? target.external.artist : target.artist) ?? ''

  useEffect(() => {
    if (trackId == null) return
    const controller = new AbortController()
    api(`/api/tracks/${trackId}/tools`, { headers, signal: controller.signal })
      .then((result: TrackToolsInfo) => {
        setInfo(result)
        setDiscId(result.discId ?? '')
        setArtist(result.artist ?? '')
        setTitle(result.title ?? '')
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load this track.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [trackId, headers])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (view === 'rename' && info) {
        const result = await api(`/api/tracks/${info.id}/rename`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ discId, artist, title }),
        })
        onDone(result.unchanged ? 'The filename already matches.' : `Renamed to "${result.fileName}".`)
      } else if (view === 'bad') {
        if (trackId != null) {
          await api(`/api/tracks/${trackId}/bad`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason }),
          })
        } else if ('external' in target) {
          await api('/api/tracks/bad-external', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...target.external, reason }),
          })
        }
        onDone(`"${shownTitle}" was marked bad and is hidden from search. An admin can restore or delete it under Admin → Bad Tracks.`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const canRename = !!info?.canRename && !!info.parseMode
  const canMarkBad = trackId == null || (!!info?.canMarkBad && !info.bad)

  return (
    <ProfileDialog title="Track tools" className="track-tools-dialog" onClose={busy ? undefined : onClose}>
      <form id={formId} className="track-tools-form" onSubmit={(event) => void submit(event)}>
        <div className="track-tools-song">
          <strong>{shownTitle}</strong>
          {shownArtist && <span>{shownArtist}</span>}
          {info?.fileName && <code title="Current filename">{info.fileName}</code>}
        </div>

        {loading ? <p role="status">Loading…</p> : (
          <>
            {info?.bad && (
              <p className="track-tools-note">
                Marked bad{info.bad.markedBy ? ` by ${info.bad.markedBy}` : ''}{info.bad.reason ? `: ${info.bad.reason}` : ''}.
                It is hidden from search until an admin restores or deletes it.
              </p>
            )}

            {view === 'menu' && (
              <div className="track-tools-actions">
                <button type="button" disabled={!canRename} onClick={() => setView('rename')}>
                  <MaterialIcon name="drive_file_rename_outline" />
                  Rename file
                </button>
                <button type="button" className="danger" disabled={!canMarkBad} onClick={() => setView('bad')}>
                  <MaterialIcon name="report" />
                  Mark as bad
                </button>
                {info && !info.canRename && info.source === 'local' && (
                  <p className="track-tools-help">This track's file is missing, so it cannot be renamed.</p>
                )}
                {info && info.source !== 'local' && (
                  <p className="track-tools-help">Only local library files can be renamed.</p>
                )}
              </div>
            )}

            {view === 'rename' && info?.parseMode && (
              <>
                <p className="track-tools-help">
                  This library names files <strong>{describeLibraryFormat(info.parseMode)}</strong>. The file is renamed on
                  disk and the song keeps its queue and history.
                </p>
                {info.usesDiscId && (
                  <label>Disc ID
                    <input value={discId} onChange={(event) => setDiscId(event.target.value)} maxLength={200} autoComplete="off" required />
                  </label>
                )}
                <label>Artist
                  <input value={artist} onChange={(event) => setArtist(event.target.value)} maxLength={200} autoComplete="off" required autoFocus />
                </label>
                <label>Title
                  <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} autoComplete="off" required />
                </label>
                <p className="track-tools-preview">
                  New filename
                  <code>{previewTrackFilename(info.parseMode, { discId, artist, title }, info.fileName)}</code>
                </p>
              </>
            )}

            {view === 'bad' && (
              <>
                <p className="track-tools-help">
                  The song is hidden from search straight away and can't be requested. An admin can restore it or delete
                  its file under Admin → Bad Tracks. Songs already in the queue stay there; replace them if needed.
                </p>
                <div className="track-tools-reasons" role="group" aria-label="Common reasons">
                  {REASONS.map((option) => (
                    <button type="button" key={option} className={reason === option ? 'selected' : ''}
                      aria-pressed={reason === option} onClick={() => setReason(option)}>{option}</button>
                  ))}
                </div>
                <label>Reason (optional)
                  <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} autoComplete="off" />
                </label>
              </>
            )}
          </>
        )}

        {error && <p className="profile-error" role="alert">{error}</p>}
        <div className="track-tools-footer">
          {view !== 'menu' && trackId != null
            ? <button type="button" disabled={busy} onClick={() => { setView('menu'); setError('') }}>Back</button>
            : <button type="button" disabled={busy} onClick={onClose}>Close</button>}
          {view === 'rename' && <button type="submit" className="primary" disabled={busy}>{busy ? 'Renaming…' : 'Rename file'}</button>}
          {view === 'bad' && <button type="submit" className="primary danger" disabled={busy || !canMarkBad}>{busy ? 'Saving…' : 'Mark as bad'}</button>}
        </div>
      </form>
    </ProfileDialog>
  )
}
