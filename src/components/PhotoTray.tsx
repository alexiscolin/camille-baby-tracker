import { useLayoutEffect, useRef } from 'react';
import { CircleAlert, ImagePlus, X } from 'lucide-react';
import styles from './VoiceMealInput.module.css';

/** A picked photo waiting to be sent; `id` keeps each one attached to its own thumbnail and button. */
export interface StagedPhoto { id: string; file: File }

interface PhotoTrayProps {
  photos: StagedPhoto[];
  max: number;
  disabled: boolean;
  /** Shown above the photos: a photo that could not be read stays here until removed. */
  error?: string;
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

/** What will be sent, exactly: nothing leaves the phone before Analyse. */
export function PhotoTray({ photos, max, disabled, error, onAdd, onRemove, onCancel, onAnalyse }: PhotoTrayProps) {
  const full = photos.length >= max;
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
              type="button"
              className={styles.thumbRemove}
              aria-label={`Remove photo ${i + 1}`}
              onClick={() => onRemove(photo.id)}
            >
              <X size={14} strokeWidth={2.5} aria-hidden="true" />
            </button>
          </li>
        ))}
        <li className={styles.thumb}>
          <button type="button" className={styles.thumbAdd} aria-label="Add photos" disabled={disabled || full} onClick={onAdd}>
            <ImagePlus size={20} aria-hidden="true" />
            <span aria-hidden="true">Add</span>
          </button>
        </li>
      </ul>
      {full && <p className={styles.trayNote}>{max} photos max</p>}
      <div className={styles.textActions}>
        <button type="button" className={styles.ghostBtn} onClick={onCancel}>Cancel</button>
        <button type="button" className={styles.solidBtn} disabled={disabled} onClick={onAnalyse}>
          {photos.length === 1 ? 'Analyse 1 photo' : `Analyse ${photos.length} photos`}
        </button>
      </div>
    </div>
  );
}
