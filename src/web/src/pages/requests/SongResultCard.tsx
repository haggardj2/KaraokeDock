import type { Dispatch, MouseEvent, RefObject, SetStateAction } from "react";
import { createPortal } from "react-dom";
import KarafunLogo from "../../components/KarafunLogo";
import { KaraokeNerdsIcon } from "../../components/SourceIcons";
import { MAX_KEY_ADJUSTMENT, MIN_KEY_ADJUSTMENT, formatCount, formatTrackKind } from "./helpers";
import type { KarafunTrack } from "./karafunTypes";
import type { CombinedSearchGroup, CombinedSearchTrack, KaraokeNerdsTrack, LyricsData, VersionPicker } from "./types";

// Everything a result card needs from the Request page, built once and shared by every card.
export type SongResultActions = {
  recentlyAdded: Set<string>;
  addingLocal: number | null;
  addingKaraokeNerds: string | null;
  addingKarafun: number | null;
  keyAdjustments: Map<string, number>;
  adjustKey: (trackKey: string, delta: number) => void;
  actionMenuOpen: string | null;
  setActionMenuOpen: Dispatch<SetStateAction<string | null>>;
  handleActionMenuToggle: (event: MouseEvent<HTMLButtonElement>, trackKey: string) => void;
  actionMenuRef: RefObject<HTMLDivElement | null>;
  setCombinedVersionPicker: Dispatch<SetStateAction<VersionPicker<CombinedSearchTrack> | null>>;
  enqueueLocal: (id: number, songTitle: string) => Promise<void>;
  enqueueKaraokeNerds: (track: KaraokeNerdsTrack) => Promise<void>;
  enqueueKarafun: (track: KarafunTrack) => Promise<void>;
  setLyricsPopupOpen: Dispatch<SetStateAction<string | null>>;
  lyricsData: LyricsData;
  fetchLyrics: (trackKey: string, artist: string, title: string) => Promise<void>;
};

// One song in the Search or Browse results: its versions, the request button and the options sheet.
export default function SongResultCard({ group, idx, actions }: {
  group: CombinedSearchGroup;
  idx: number;
  actions: SongResultActions;
}) {
  const {
    actionMenuOpen,
    actionMenuRef,
    addingKaraokeNerds,
    addingKarafun,
    addingLocal,
    adjustKey,
    enqueueKaraokeNerds,
    enqueueKarafun,
    enqueueLocal,
    fetchLyrics,
    handleActionMenuToggle,
    keyAdjustments,
    lyricsData,
    recentlyAdded,
    setActionMenuOpen,
    setCombinedVersionPicker,
    setLyricsPopupOpen,
  } = actions;
  const firstTrack = group.versions[0];
  const hasMultipleVersions =
    group.versions.length > 1;
  const hasExternal = group.versions.some(
    (track) => track.type !== "local",
  );
  const hasOnlineVideo = group.versions.some((track) => track.type === "online");
  const hasKarafun = group.versions.some((track) => track.type === "karafun");
  const isRecentlyAdded = group.versions.some(
    (track) => recentlyAdded.has(track.key),
  );
  const isAdding = group.versions.some((track) =>
    track.type === "local"
      ? addingLocal === track.track.id
      : track.type === "karafun"
        ? addingKarafun === track.track.songId
        : addingKaraokeNerds === track.track.url,
  );
  const trackKey = firstTrack.key;
  const currentKey =
    keyAdjustments.get(trackKey) ?? 0;
  // KaraFun is named by its logo after the text, so it is left out of the text itself.
  const versionText =
    firstTrack.type === "karafun"
      ? null
      : firstTrack.type === "online"
        ? firstTrack.brand || "Karaoke Version"
        : firstTrack.discId || "";
  // "Online" (Karaoke Nerds) is drawn with its icon in front, so it is kept out of this text.
  const metaLine = [
    group.artist || "Unknown Artist",
    versionText,
    firstTrack.type === "local" ? formatTrackKind(firstTrack.kind) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div key={group.key} className="result-card">
      <div className="result-number">{idx + 1}</div>
      <div className="result-info">
        <div className="result-title">
          {group.title || "Unknown Title"}
        </div>
        <div className="result-artist">
          {group.artist || "Unknown Artist"}
        </div>
        <div className="result-meta">
          {hasKarafun && (
            <span className="meta-tag karafun" title="KaraFun">
              <KarafunLogo height={12} />
            </span>
          )}
          {hasMultipleVersions || hasOnlineVideo ? (
            <span
              className={`meta-tag ${hasExternal ? "brand" : ""}`}
            >
              {hasOnlineVideo && <KaraokeNerdsIcon size={13} style={{ marginRight: 4 }} />}
              {formatCount(group.versions.length, "version")}
            </span>
          ) : (
            <>
              {firstTrack.type === "local" &&
                firstTrack.discId && (
                  <span className="meta-tag">
                    {firstTrack.discId}
                  </span>
                )}
              {firstTrack.type === "local" &&
                firstTrack.kind && (
                  <span className="meta-tag">
                    {formatTrackKind(firstTrack.kind)}
                  </span>
                )}
              {firstTrack.type === "online" &&
                firstTrack.brand && (
                  <span className="meta-tag brand">
                    {firstTrack.brand}
                  </span>
                )}
            </>
          )}
        </div>
      </div>
      <div className="button-container">
        <button
          className={`action-menu-button ${firstTrack.type !== "local" ? "karaoke-nerds" : ""} ${isRecentlyAdded ? "success" : ""}`}
          type="button"
          title={
            hasMultipleVersions
              ? "Choose version"
              : "Request this song"
          }
          aria-label={
            isRecentlyAdded
              ? "Added to your queue"
              : hasMultipleVersions
                ? "Choose a version to request"
                : "Request this song"
          }
          onClick={(e) => {
            if (isRecentlyAdded || isAdding) return;
            if (hasMultipleVersions) {
              setCombinedVersionPicker({
                title: group.title,
                artist: group.artist,
                versions: group.versions,
              });
            } else {
              handleActionMenuToggle(e, trackKey);
            }
          }}
          disabled={isAdding || isRecentlyAdded}
        >
          {isAdding ? (
            <div className="button-spinner"></div>
          ) : isRecentlyAdded ? (
            <span className="material-symbols-rounded" aria-hidden="true">check</span>
          ) : hasMultipleVersions ? (
            <span className="material-symbols-rounded" aria-hidden="true">add</span>
          ) : (
            <span className="material-symbols-rounded" aria-hidden="true">add</span>
          )}
        </button>
        {actionMenuOpen === trackKey &&
          createPortal(
            <>
              <div
                className="action-menu-overlay"
                onClick={() =>
                  setActionMenuOpen(null)
                }
              />
              <div
                className="action-menu"
                ref={actionMenuRef}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="action-menu-header">
                  <h3 className="action-menu-title">
                    {group.title || "Unknown Title"}{" "}
                    Options
                  </h3>
                  <button
                    className="action-menu-close"
                    type="button"
                    onClick={() =>
                      setActionMenuOpen(null)
                    }
                  >
                    Close
                  </button>
                </div>
                <div className="action-menu-body">
                  <p className="action-menu-meta">
                    {firstTrack.type === "online" ? (
                      <>
                        {group.artist || "Unknown Artist"}
                        {" · "}
                        <KaraokeNerdsIcon size={14} style={{ marginRight: 4 }} />
                        Online
                        {versionText ? ` · ${versionText}` : null}
                      </>
                    ) : metaLine}
                    {firstTrack.type === "karafun" && (
                      <>
                        {" · "}
                        <KarafunLogo height={13} />
                      </>
                    )}
                  </p>
                  {firstTrack.type === "local" && (
                    <div className="key-controls">
                      <span>
                        Key:{" "}
                        {currentKey > 0
                          ? `+${currentKey}`
                          : currentKey}
                      </span>
                      <button
                        className="secondary compact"
                        type="button"
                        onClick={() =>
                          adjustKey(trackKey, -1)
                        }
                        disabled={
                          currentKey <=
                          MIN_KEY_ADJUSTMENT
                        }
                      >
                        −
                      </button>
                      <button
                        className="secondary compact"
                        type="button"
                        onClick={() =>
                          adjustKey(trackKey, 1)
                        }
                        disabled={
                          currentKey >=
                          MAX_KEY_ADJUSTMENT
                        }
                      >
                        +
                      </button>
                    </div>
                  )}
                  <div className="action-menu-items">
                    <button
                      className="action-menu-item primary"
                      type="button"
                      onClick={() => {
                        setActionMenuOpen(null);
                        if (
                          firstTrack.type ===
                          "local"
                        ) {
                          void enqueueLocal(
                            firstTrack.track.id,
                            firstTrack.title ||
                              "Unknown",
                          );
                        } else if (firstTrack.type === "karafun") {
                          void enqueueKarafun(firstTrack.track);
                        } else {
                          void enqueueKaraokeNerds(
                            firstTrack.track,
                          );
                        }
                      }}
                    >
                      <span className="action-menu-item-icon">
                        +
                      </span>
                      <div className="action-menu-item-content">
                        <span className="action-menu-item-label">
                          Add to Queue
                        </span>
                        <span className="action-menu-item-description">
                          Request this song
                        </span>
                      </div>
                    </button>
                    <button
                      className="action-menu-item secondary"
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActionMenuOpen(null);
                        setLyricsPopupOpen(trackKey);
                        if (!lyricsData[trackKey]) {
                          fetchLyrics(
                            trackKey,
                            group.artist ||
                              "Unknown Artist",
                            group.title ||
                              "Unknown Title",
                          );
                        }
                      }}
                    >
                      <span className="action-menu-item-icon">
                        ♪
                      </span>
                      <div className="action-menu-item-content">
                        <span className="action-menu-item-label">
                          View Lyrics
                        </span>
                        <span className="action-menu-item-description">
                          See song words
                        </span>
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </>,
            document.body,
          )}
      </div>
    </div>
  );
}
