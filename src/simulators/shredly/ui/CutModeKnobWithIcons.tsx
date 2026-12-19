import type { CutMode, Language } from '../domain/types';

export interface CutModeKnobWithIconsProps {
  cutMode: CutMode;
  disabled: boolean;
  language: Language;
  onChange: (mode: CutMode) => void;
}

const MODE_ORDER: readonly CutMode[] = ['strip', 'cross', 'micro'];
const MODE_ANGLES: Readonly<Record<CutMode, number>> = {
  strip: -45,
  cross: 0,
  micro: 45,
};

function CutModeIcon({ mode }: { mode: CutMode }) {
  if (mode === 'strip') {
    // Original monochrome SVG: long parallel strip lines
    return (
      <svg viewBox="0 0 18 18" width="15" height="15" aria-hidden="true" className="lab-cut-svg">
        <line x1="3.5" y1="2.5" x2="3.5" y2="15.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <line x1="7.2" y1="2.5" x2="7.2" y2="15.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <line x1="10.8" y1="2.5" x2="10.8" y2="15.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <line x1="14.5" y1="2.5" x2="14.5" y2="15.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (mode === 'cross') {
    // Original monochrome SVG: staggered short rectangles (cross-cut)
    return (
      <svg viewBox="0 0 18 18" width="15" height="15" aria-hidden="true" className="lab-cut-svg">
        <rect x="2.5" y="2.5" width="3.5" height="5.5" rx="0.7" fill="currentColor" />
        <rect x="7.3" y="4.5" width="3.5" height="5.5" rx="0.7" fill="currentColor" />
        <rect x="12" y="2.5" width="3.5" height="5.5" rx="0.7" fill="currentColor" />
        <rect x="2.5" y="10" width="3.5" height="5.5" rx="0.7" fill="currentColor" />
        <rect x="7.3" y="11.5" width="3.5" height="4" rx="0.7" fill="currentColor" />
        <rect x="12" y="10" width="3.5" height="5.5" rx="0.7" fill="currentColor" />
      </svg>
    );
  }
  // Original monochrome SVG: fine micro particles / short chips
  return (
    <svg viewBox="0 0 18 18" width="15" height="15" aria-hidden="true" className="lab-cut-svg">
      <rect x="2.5" y="2.5" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
      <rect x="7.8" y="3" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
      <rect x="13" y="2.5" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
      <rect x="4.5" y="7.5" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
      <rect x="10.2" y="7.8" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
      <rect x="2.5" y="12.8" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
      <rect x="7.8" y="13.2" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
      <rect x="13" y="12.5" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
    </svg>
  );
}

/**
 * 3-position discrete detent cut-mode selector with original monochrome
 * texture icons (strip / cross / micro) around the rotary dial.
 */
export function CutModeKnobWithIcons({
  cutMode,
  disabled,
  language,
  onChange,
}: CutModeKnobWithIconsProps) {
  const isEn = language === 'en';
  const labels: Record<CutMode, string> = {
    strip: isEn ? 'Strip' : '条状',
    cross: isEn ? 'Cross' : '段切',
    micro: isEn ? 'Micro' : '微粒',
  };

  const cycleNext = () => {
    if (disabled) return;
    const idx = MODE_ORDER.indexOf(cutMode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length] ?? 'strip';
    onChange(next);
  };

  return (
    <div className="lab-cut-unit" data-testid="lab-cut-unit">
      <div className="lab-cut-icons-arc" role="group" aria-label={isEn ? 'Cut Mode' : '切割模式'}>
        {MODE_ORDER.map((m) => (
          <button
            key={m}
            type="button"
            className={`lab-cut-icon-btn${cutMode === m ? ' is-active' : ''}`}
            data-testid={`lab-cut-icon-${m}`}
            aria-label={labels[m]}
            aria-pressed={cutMode === m}
            title={labels[m]}
            disabled={disabled}
            onClick={() => {
              onChange(m);
            }}
          >
            <CutModeIcon mode={m} />
          </button>
        ))}
      </div>

      <button
        type="button"
        className="pd-knob lab-cut-knob"
        data-testid="lab-cut-knob"
        aria-label={`${isEn ? 'Cut mode dial' : '切法旋钮'}: ${labels[cutMode]}`}
        disabled={disabled}
        style={{ transform: `rotate(${String(MODE_ANGLES[cutMode])}deg)` }}
        onClick={cycleNext}
      >
        <span className="pd-knob-notch" aria-hidden="true" />
      </button>

      <span className="pd-knob-label">{labels[cutMode]}</span>
    </div>
  );
}
