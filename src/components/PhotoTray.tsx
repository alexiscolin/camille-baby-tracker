import { useLayoutEffect, useRef } from 'react';
import { CircleAlert, ImagePlus, RotateCcw, X } from 'lucide-react';
import styles from './VoiceMealInput.module.css';

/** A picked photo waiting to be sent; `id` keeps each one attached to its own thumbnail and button. */
export interface StagedPhoto { id: string; file: File }

interface PhotoTrayProps {
  photos: StagedPhoto[];
  max: number;
  disabled: boolean;
  /** Shown above the photos: every error about this batch, so Cancel and Remove stay at hand. */
  error?: string;
  /** Given when the hook kept the prepared photos: the main button sends them again. */
  onRetry?: () => void;
  /** An error sending again cannot fix (sign-in, outdated app, unreadable photo): until the batch changes. */
  blocked?: boolean;
  onAdd: () => void;
  onRemove: (id: string) => void;
  onCancel: () => void;
  onAnalyse: () => void;
}

/** The URL lives only as long as the thumbnail: created and revoked with it, StrictMode included. */
function Thumbnail({ file, label }: { file: File; label: string }) {
  const ref = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const url = URL.createObjectURL(file);
    if (ref.current) ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={ref} alt={label} className={styles.thumbImg} />;
}

/**
 * Photos whose analysis failed (or a pick past the limit), exactly as they will be sent again: to
 * retry, remove, or add to. A first pick is sent as soon as it is made, with no tray.
 */
export function PhotoTray({ photos, max, disabled, error, onRetry, blocked = false, onAdd, onRemove, onCancel, onAnalyse }: PhotoTrayProps) {
  const full = photos.length >= max;
  // The tapped remove button leaves with its photo: focus the one that took its place (or the one
  // before, or Add), never the page. The parent takes over when the last photo goes.
  const removeRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const addRef = useRef<HTMLButtonElement>(null);
  const focusAfterRemoval = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = focusAfterRemoval.current;
    if (at === null) return;
    focusAfterRemoval.current = null;
    const target = removeRefs.current[Math.min(at, photos.length - 1)] ?? addRef.current;
    target?.focus({ preventScroll: true });
  }, [photos.length]);

  return (
    <div className={styles.tray}>
      {error && (
        <p className={styles.errorText}>
          <CircleAlert size={16} className={styles.errorIcon} aria-hidden="true" />
          {error}
        </p>
      )}
      <ul className={styles.thumbs} role="list">
        {photos.map((photo, i) => (
          <li key={photo.id} className={styles.thumb}>
            <Thumbnail file={photo.file} label={`Photo ${i + 1}`} />
            <button
              ref={(el) => { removeRefs.current[i] = el; }}
              type="button"
              className={styles.thumbRemove}
              aria-label={`Remove photo ${i + 1}`}
              onClick={() => {
                focusAfterRemoval.current = i;
                onRemove(photo.id);
              }}
            >
              <X size={14} strokeWidth={2.5} aria-hidden="true" />
            </button>
          </li>
        ))}
        <li className={styles.thumb}>
          <button ref={addRef} type="button" className={styles.thumbAdd} aria-label="Add photos" disabled={disabled || full} onClick={onAdd}>
            <ImagePlus size={20} aria-hidden="true" />
            <span aria-hidden="true">Add</span>
          </button>
        </li>
      </ul>
      {full && <p className={styles.trayNote}>{max} photos max</p>}
      <div className={styles.textActions}>
        <button type="button" className={styles.ghostBtn} onClick={onCancel}>Cancel</button>
        {onRetry ? (
          <button type="button" className={styles.solidBtn} disabled={disabled} onClick={onRetry}>
            <RotateCcw size={14} aria-hidden="true" />
            Retry
          </button>
        ) : (
          <button type="button" className={styles.solidBtn} disabled={disabled || blocked} onClick={onAnalyse}>
            {photos.length === 1 ? 'Analyse 1 photo' : `Analyse ${photos.length} photos`}
          </button>
        )}
      </div>
    </div>
  );
}
