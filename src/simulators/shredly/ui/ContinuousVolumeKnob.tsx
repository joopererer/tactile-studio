import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { Language } from '../domain/types';

export interface ContinuousVolumeKnobProps {
  volume: number; // [0, 1]
  muted: boolean;
  language: Language;
  onVolumeChange: (nextVolume: number) => void;
  onToggleMute: () => void;
}

const MIN_ANGLE_DEG = -135;
const MAX_ANGLE_DEG = 135;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/**
 * Continuous 0-100% rotary volume knob with Pointer Events vertical/rotary drag,
 * keyboard accessibility, and an independent mute toggle that remembers the
 * last non-zero gain.
 */
export function ContinuousVolumeKnob({
  volume,
  muted,
  language,
  onVolumeChange,
  onToggleMute,
}: ContinuousVolumeKnobProps) {
  const isEn = language === 'en';
  const lastNonZeroRef = useRef<number>(volume > 0 ? volume : 0.5);
  const dragRef = useRef<{ pointerId: number; startY: number; startVol: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (volume > 0.01) {
      lastNonZeroRef.current = volume;
    }
  }, [volume]);

  const effectiveVol = muted ? 0 : volume;
  const pct = Math.round(effectiveVol * 100);
  const angleDeg = MIN_ANGLE_DEG + effectiveVol * (MAX_ANGLE_DEG - MIN_ANGLE_DEG);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startVol: effectiveVol,
    };
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    // Vertical drag: 120px = full 0 -> 100% sweep (clamped, no wrap-around jump)
    const dy = drag.startY - e.clientY;
    const next = Math.round(clamp01(drag.startVol + dy / 120) * 100) / 100;
    if (next > 0.01) {
      lastNonZeroRef.current = next;
    }
    onVolumeChange(next);
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      setIsDragging(false);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      next = clamp01(Math.round((effectiveVol + 0.05) * 100) / 100);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      next = clamp01(Math.round((effectiveVol - 0.05) * 100) / 100);
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = 1;
    }
    if (next !== null) {
      e.preventDefault();
      if (next > 0.01) lastNonZeroRef.current = next;
      onVolumeChange(next);
    }
  };

  const handleIndependentMute = () => {
    if (muted && volume <= 0.01) {
      onVolumeChange(lastNonZeroRef.current || 0.5);
    } else {
      onToggleMute();
    }
  };

  return (
    <div className="lab-vol-unit" data-testid="lab-volume-unit">
      <div
        role="slider"
        tabIndex={0}
        className={`lab-vol-knob${isDragging ? ' is-dragging' : ''}`}
        data-testid="lab-volume-knob"
        aria-label={isEn ? 'Master Volume' : '连续音量旋钮'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={muted ? (isEn ? 'Muted' : '已静音') : `${String(pct)}%`}
        title={isEn ? 'Drag up/down to adjust volume (0–100%)' : '上下拖动连续调节音量 (0–100%)'}
        style={{ transform: `rotate(${String(angleDeg)}deg)` }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={handleKeyDown}
      >
        <span
          className="pd-knob-notch"
          style={{ background: muted || pct === 0 ? '#76716a' : '#49b675' }}
          aria-hidden="true"
        />
      </div>

      <div className="lab-vol-footer">
        <span className="lab-vol-pct" data-testid="lab-volume-value">
          {muted ? (isEn ? 'MUTE' : '静音') : `${String(pct)}%`}
        </span>
        <button
          type="button"
          className={`lab-mute-mini${muted ? ' is-muted' : ''}`}
          data-testid="lab-mute-btn"
          aria-label={muted ? (isEn ? 'Unmute' : '取消静音') : isEn ? 'Mute' : '静音'}
          aria-pressed={muted}
          onClick={handleIndependentMute}
        >
          {muted ? '✕' : '♪'}
        </button>
      </div>
    </div>
  );
}
