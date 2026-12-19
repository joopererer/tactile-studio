import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { QUALITY_PRESETS } from '../../../shared/quality/qualityPreset';
import { useResponsiveLayout } from '../../../shared/ui/useResponsiveLayout';
import type { QualityTier, SimulatorPageProps } from '../../../studio/types';
import { getCopy } from '../domain/i18n';
import {
  DEFAULT_PAPER_SCALE_PERCENT,
  PAPER_SCALE_MAX_PERCENT,
  PAPER_SCALE_MIN_PERCENT,
  PAPER_SCALE_STEP_PERCENT,
  PAPER_SIZE_ORDER,
  PAPER_SIZE_PRESETS,
} from '../domain/paperSize';
import type { CutMode, MaterialPreference, PaperSizePreset, StripWidthMm } from '../domain/types';
import { ContinuousVolumeKnob } from './ContinuousVolumeKnob';
import { CutModeKnobWithIcons } from './CutModeKnobWithIcons';
import { PendingCardPile } from './PendingCardPile';
import { useShredlyPlanD } from './useShredlyPlanD';
import './planD.css';

const CUT_MODE_OPTIONS: ReadonlyArray<{
  id: CutMode;
  zh: string;
  en: string;
}> = [
  { id: 'strip', zh: '条状', en: 'Strip' },
  { id: 'cross', zh: '段切', en: 'Cross' },
  { id: 'micro', zh: '微粒', en: 'Micro' },
];

const STRIP_WIDTH_OPTIONS: ReadonlyArray<{
  mm: StripWidthMm;
  zh: string;
  en: string;
  a4Hint: string;
}> = [
  { mm: 6, zh: '宽条 6mm', en: 'Wide 6mm', a4Hint: 'A4: 35 / 30 条' },
  { mm: 4, zh: '标准 4mm', en: 'Std 4mm', a4Hint: 'A4: 53 / 45 条' },
  { mm: 2, zh: '细条 2mm', en: 'Fine 2mm', a4Hint: 'A4: 105 / 90 条' },
];

const MATERIAL_OPTIONS: ReadonlyArray<{
  id: MaterialPreference;
  zh: string;
  en: string;
}> = [
  { id: 'auto', zh: '自动匹配', en: 'Auto Match' },
  { id: 'plain_paper', zh: '普通纸', en: 'Plain Paper' },
  { id: 'photo_paper', zh: '照片纸', en: 'Photo Paper' },
  { id: 'thermal_paper', zh: '热敏纸', en: 'Thermal' },
  { id: 'kraft_paper', zh: '牛皮纸', en: 'Kraft Paper' },
  { id: 'film', zh: '塑料薄膜', en: 'Plastic Film' },
];

const QUALITY_OPTIONS: readonly QualityTier[] = ['lite', 'standard', 'high'];

export default function ShredlyPlanD({ onBackHome }: SimulatorPageProps) {
  const {
    fileInputRef,
    feedCanvasRef,
    feedContainerRef,
    binCanvasRef,
    binContainerRef,
    headRef,
    rollerRef,
    state,
    actions,
  } = useShredlyPlanD();

  const viewport = useResponsiveLayout();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLElement | null>(null);
  const showVpDiag =
    __TACTILE_TEST_HOOKS__ &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('vpdiag') === '1';
  const [diagBoxes, setDiagBoxes] = useState<{ ws: string; dock: string }>({
    ws: '-',
    dock: '-',
  });

  useEffect(() => {
    if (!showVpDiag) return;
    const measure = () => {
      const ws = workspaceRef.current?.getBoundingClientRect();
      const dk = dockRef.current?.getBoundingClientRect();
      setDiagBoxes({
        ws: ws
          ? `${String(Math.round(ws.top))}→${String(Math.round(ws.bottom))} (${String(Math.round(ws.height))}px)`
          : 'none',
        dock: dk
          ? `${String(Math.round(dk.top))}→${String(Math.round(dk.bottom))} (${String(Math.round(dk.height))}px)`
          : 'none',
      });
    };
    measure();
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
    };
  }, [showVpDiag, viewport.effectiveHeight, viewport.width]);

  const {
    settings,
    currentJob,
    pendingQueue,
    lastErrorCode,
    lastErrorFile,
    isLoadingPreview,
    isPaused,
    isShredding,
    hasQueued,
    hasAnyPaper,
    binCapacity,
    binActionState,
    stats,
    isDragOver,
    qualityTier,
    audioUnlockStatus,
    dragFeed,
    ledStatus,
  } = state;

  const isEn = settings.language === 'en';
  const cutMode: CutMode = settings.cutMode ?? 'strip';
  const stripWidthMm: StripWidthMm = settings.stripWidthMm ?? 4;
  const paperSize: PaperSizePreset = settings.paperSize ?? 'auto';
  const paperScalePercent: number =
    settings.paperScalePercent ?? DEFAULT_PAPER_SCALE_PERCENT;
  const activePresetSpec = PAPER_SIZE_PRESETS[paperSize];
  const scaledWmm = Number(((activePresetSpec.widthMm * paperScalePercent) / 100).toFixed(1));
  const scaledHmm = Number(((activePresetSpec.heightMm * paperScalePercent) / 100).toFixed(2));
  const pct = binCapacity.capacityPercent;
  const binBusy = binActionState !== 'idle';
  const isMobileLayout = viewport.mode === 'mobile';
  const isCompactLandscape = viewport.mode === 'landscape-compact';
  const useThumbDock = isMobileLayout || isCompactLandscape;
  const showActiveQueueCard = Boolean(currentJob && isShredding);
  const showDesktopSideTray =
    !useThumbDock && (pendingQueue.length > 0 || showActiveQueueCard);

  const cutModeLabel =
    CUT_MODE_OPTIONS.find((m) => m.id === cutMode)?.[isEn ? 'en' : 'zh'] ??
    (isEn ? 'Strip' : '条状');

  // Keyboard shortcuts (Escape closes drawer first, then cancels active job)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'o') {
        e.preventDefault();
        actions.handleOpenPicker();
      } else if (key === 's') {
        e.preventDefault();
        actions.handleLoadSample();
      } else if (key === 'm') {
        e.preventDefault();
        actions.handleToggleMute();
      } else if (key === ' ') {
        if (isShredding) {
          e.preventDefault();
          actions.handleTogglePause();
        }
      } else if (key === 'enter') {
        if (hasQueued && !isShredding) {
          e.preventDefault();
          actions.handleStartShredOnly();
        }
      } else if (key === 'escape') {
        e.preventDefault();
        if (drawerOpen) {
          setDrawerOpen(false);
        } else if (hasQueued || isShredding) {
          actions.handleCancelOrClear();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [actions, drawerOpen, hasQueued, isShredding]);

  const errorBannerText = lastErrorCode
    ? `${lastErrorFile ? `${lastErrorFile}: ` : ''}${getCopy(settings.language).errors[lastErrorCode]}`
    : null;

  const settingsContent = (
    <div className="pd-drawer-body">
      {/* Cut mode */}
      <section className="pd-control-group">
        <div className="pd-control-head">
          <span>{isEn ? 'Cut Mode' : '切割模式'}</span>
          <span className="pd-control-meta">{cutModeLabel}</span>
        </div>
        <div className="pd-seg-group" role="group" aria-label={isEn ? 'Cut Mode' : '切割模式'}>
          {CUT_MODE_OPTIONS.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`pd-seg-btn${cutMode === m.id ? ' is-active' : ''}`}
              aria-pressed={cutMode === m.id}
              disabled={isShredding}
              data-testid={`pd-cut-${m.id}`}
              onClick={() => {
                actions.handleCutModeChange(m.id);
              }}
            >
              {isEn ? m.en : m.zh}
            </button>
          ))}
        </div>
        <p className="pd-hint-note">
          {isEn
            ? 'Changes apply to the next paper; active sheet mode stays frozen.'
            : '切换后下次进纸生效，当前正在切碎的纸张保持冻结。'}
        </p>

        {cutMode === 'strip' ? (
          <div style={{ marginTop: 10 }}>
            <div className="pd-control-head" style={{ marginBottom: 6 }}>
              <span>{isEn ? 'Strip Width' : '条状宽度'}</span>
              <span className="pd-control-meta">
                {String(stripWidthMm)} mm ·{' '}
                {stripWidthMm === 10
                  ? isEn
                    ? 'Legacy 10 mm'
                    : '旧版兼容 10 mm'
                  : (STRIP_WIDTH_OPTIONS.find((o) => o.mm === stripWidthMm)?.a4Hint ?? 'A4: 53 / 45 条')}
              </span>
            </div>
            <div
              className="pd-seg-group"
              role="group"
              aria-label={isEn ? 'Strip Width' : '条状宽度'}
            >
              {STRIP_WIDTH_OPTIONS.map((opt) => (
                <button
                  key={opt.mm}
                  type="button"
                  className={`pd-seg-btn${stripWidthMm === opt.mm ? ' is-active' : ''}`}
                  aria-pressed={stripWidthMm === opt.mm}
                  disabled={isShredding}
                  data-testid={`pd-strip-width-${String(opt.mm)}`}
                  onClick={() => {
                    actions.handleStripWidthChange(opt.mm);
                  }}
                >
                  {isEn ? opt.en : opt.zh}
                </button>
              ))}
            </div>
            <p className="pd-hint-note" style={{ marginTop: 4 }}>
              {stripWidthMm === 10
                ? isEn
                  ? 'Legacy 10 mm preserved; choose 6 / 4 / 2 mm above to switch.'
                  : '已保留旧版 10 mm 兼容档，点击上方 6 / 4 / 2 mm 可切换。'
                : isEn
                  ? 'A4 100% / 85% counts shown. Visual simulation only.'
                  : '显示 A4 100% / 85% 实际条数，仅作视觉模拟。'}
            </p>
          </div>
        ) : null}
      </section>

      {/* Virtual Paper Size Preset (220 mm throat, max default A4) */}
      <section className="pd-control-group">
        <div className="pd-control-head">
          <span>{isEn ? 'Virtual Paper Size' : '虚拟纸张尺寸'}</span>
          <span className="pd-control-meta">
            {PAPER_SIZE_PRESETS[paperSize].dimLabel}
          </span>
        </div>
        <div className="pd-chip-grid" role="group" aria-label={isEn ? 'Paper Size' : '虚拟纸张尺寸'}>
          {PAPER_SIZE_ORDER.map((id) => {
            const spec = PAPER_SIZE_PRESETS[id];
            return (
              <button
                key={id}
                type="button"
                className={`pd-chip-btn${paperSize === id ? ' is-active' : ''}`}
                aria-pressed={paperSize === id}
                disabled={isShredding}
                data-testid={`pd-size-${id}`}
                onClick={() => {
                  actions.handlePaperSizeChange(id);
                }}
              >
                {spec.label[settings.language]}
              </button>
            );
          })}
        </div>
        <p className="pd-hint-note">
          {isEn
            ? 'Fit bound anchored to 220 mm throat (default max A4). Preserves original image aspect ratio with no white margins, cropping, or stretching.'
            : '以 220 mm 有效进纸口为基准（默认最大 A4）。预设为“等比适配上限”，始终保持原图比例无白边、无裁切、无拉伸。'}
        </p>

        {/* Paper Scale (60-100%, step 5%, default 85%) */}
        <div style={{ marginTop: 10 }}>
          <div className="pd-control-head" style={{ marginBottom: 4 }}>
            <span>{isEn ? 'Paper Scale' : '纸张比例'}</span>
            <span className="pd-control-meta" data-testid="pd-paper-scale-meta">
              {String(paperScalePercent)}% · {String(scaledWmm)}×{String(scaledHmm)} mm
            </span>
          </div>
          <input
            type="range"
            className="pd-range"
            data-testid="pd-paper-scale-slider"
            aria-label={isEn ? 'Paper Scale' : '纸张比例'}
            min={PAPER_SCALE_MIN_PERCENT}
            max={PAPER_SCALE_MAX_PERCENT}
            step={PAPER_SCALE_STEP_PERCENT}
            disabled={isShredding}
            value={paperScalePercent}
            onChange={(e) => {
              actions.handlePaperScaleChange(Number(e.target.value));
            }}
          />
          <p className="pd-hint-note" style={{ marginTop: 2 }}>
            {isEn
              ? 'Paper preset sets the fit ceiling; scale shrinks proportionally inside it (100% matches W1.1d).'
              : '纸张规格为适配上限，比例调节在适配后的尺寸上等比缩放（100% 与 W1.1d 一致）。'}
          </p>
        </div>
      </section>

      {/* Material */}
      <section className="pd-control-group">
        <div className="pd-control-head">
          <span>{isEn ? 'Paper Material' : '纸张材质'}</span>
        </div>
        <div className="pd-chip-grid">
          {MATERIAL_OPTIONS.map((mat) => (
            <button
              key={mat.id}
              type="button"
              className={`pd-chip-btn${settings.material === mat.id ? ' is-active' : ''}`}
              aria-pressed={settings.material === mat.id}
              disabled={isShredding}
              data-testid={`pd-mat-${mat.id}`}
              onClick={() => {
                actions.handleMaterialChange(mat.id);
              }}
            >
              {isEn ? mat.en : mat.zh}
            </button>
          ))}
        </div>
      </section>

      {/* Speed */}
      <section className="pd-control-group">
        <div className="pd-control-head">
          <span>{isEn ? 'Feed Speed' : '进纸速度'}</span>
          <span className="pd-control-meta">{settings.speed.toFixed(2)}×</span>
        </div>
        <input
          type="range"
          className="pd-range"
          aria-label={isEn ? 'Feed Speed' : '进纸速度'}
          min={0.75}
          max={1.5}
          step={0.05}
          value={settings.speed}
          onChange={(e) => {
            actions.handleSpeedChange(Number(e.target.value));
          }}
        />
      </section>

      {/* Audio */}
      <section className="pd-control-group">
        <div className="pd-control-head">
          <span>{isEn ? 'Audio & Volume' : '声音与音量'}</span>
          <span className="pd-control-meta">
            {settings.muted
              ? isEn
                ? 'Muted'
                : '已静音'
              : `${String(Math.round(settings.volume * 100))}%`}
          </span>
        </div>
        <div className="pd-audio-row">
          <button
            type="button"
            className="pd-btn"
            data-testid="pd-drawer-mute"
            onClick={actions.handleToggleMute}
          >
            {settings.muted
              ? isEn
                ? 'Unmute'
                : '取消静音'
              : isEn
                ? 'Mute'
                : '静音'}
          </button>
          <input
            type="range"
            className="pd-range"
            aria-label={isEn ? 'Master Volume' : '主音量'}
            min={0}
            max={1}
            step={0.01}
            value={settings.muted ? 0 : settings.volume}
            onChange={(e) => {
              actions.handleVolumeChange(Number(e.target.value));
            }}
          />
        </div>
        {audioUnlockStatus === 'blocked' ? (
          <button
            type="button"
            className="pd-btn pd-btn-accent"
            style={{ width: '100%', marginTop: 6 }}
            onClick={actions.unlockAudio}
          >
            {isEn ? 'Tap to enable sound' : '点击启用浏览器声音'}
          </button>
        ) : null}
      </section>

      {/* Quality preset (DPR cap + P1 flex segments) */}
      <section className="pd-control-group">
        <div className="pd-control-head">
          <span>{isEn ? 'Render Quality' : '画质档位'}</span>
          <span className="pd-control-meta">
            {QUALITY_PRESETS[qualityTier].note[settings.language]}
          </span>
        </div>
        <div className="pd-seg-group" role="group" aria-label={isEn ? 'Render Quality' : '画质档位'}>
          {QUALITY_OPTIONS.map((q) => (
            <button
              key={q}
              type="button"
              className={`pd-seg-btn${qualityTier === q ? ' is-active' : ''}`}
              aria-pressed={qualityTier === q}
              data-testid={`pd-quality-${q}`}
              onClick={() => {
                actions.setQualityTier(q);
              }}
            >
              {QUALITY_PRESETS[q].label[settings.language]}
            </button>
          ))}
        </div>
      </section>

      {/* Reduced motion & Language */}
      <section className="pd-control-group">
        <div className="pd-toggle-row">
          <label className="pd-checkbox-label">
            <input
              type="checkbox"
              checked={settings.reducedMotion}
              onChange={(e) => {
                actions.handleReducedMotionChange(e.target.checked);
              }}
            />
            <span>{isEn ? 'Reduced motion' : '减少动态效果'}</span>
          </label>

          <button
            type="button"
            className="pd-btn pd-btn-sm"
            data-testid="pd-lang-toggle"
            onClick={() => {
              actions.handleLanguageChange(isEn ? 'zh-CN' : 'en');
            }}
          >
            {isEn ? '中文' : 'EN'}
          </button>
        </div>
      </section>

      {/* Queue summary */}
      {pendingQueue.length > 0 ? (
        <section className="pd-control-group">
          <div className="pd-control-head">
            <span>{isEn ? 'Pending Queue' : '待碎队列'}</span>
            <span className="pd-control-meta">{String(pendingQueue.length)}</span>
          </div>
          <ul className="pd-queue-list">
            {pendingQueue.map((job) => (
              <li key={job.id} className="pd-queue-item">
                {job.previewUrl ? (
                  <img src={job.previewUrl} alt="" className="pd-queue-thumb" />
                ) : null}
                <span>{job.name}</span>
                <small>
                  {String(job.width)}×{String(job.height)}
                </small>
                <button
                  type="button"
                  className="pd-queue-del"
                  aria-label={`${isEn ? 'Remove' : '移除'} ${job.name}`}
                  onClick={() => {
                    actions.handleRemovePendingCard(job.id);
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="pd-btn pd-btn-sm"
            data-testid="pd-clear-queue"
            onClick={actions.handleClearQueue}
          >
            {isEn ? 'Clear Queue' : '清空队列'}
          </button>
        </section>
      ) : null}

      {/* Privacy statement */}
      <div className="pd-privacy-box">
        <strong>{isEn ? 'Local Simulation Only' : '纯本地模拟 · 安全隐私'}</strong>
        <p>
          {isEn
            ? 'Images are decoded only in browser memory and released when emptied or closed. Original files are never modified, uploaded, or deleted.'
            : '图片仅在浏览器本地内存解码，清空或关闭后释放。绝不上传、修改或删除你的原始图片。'}
        </p>
      </div>
    </div>
  );

  return (
    <div
      className={`pd-root pd-layout-${viewport.mode}${showDesktopSideTray ? ' has-side-tray' : ''}`}
      data-layout-mode={viewport.mode}
      data-testid="shredly-plan-d"
      style={
        {
          '--ts-vvh': `${String(viewport.effectiveHeight)}px`,
        } as CSSProperties
      }
    >
      {/* Hidden local file input (strictly local memory, zero upload) */}
      <input
        ref={fileInputRef}
        className="sr-only"
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.png,.jpg,.jpeg,.webp,.heic,.heif"
        data-testid="pd-file-input"
        onChange={actions.handleFileInputChange}
      />

      {/* Top minimal studio bar */}
      <header className="pd-topbar">
        <div className="pd-topbar-left">
          <button
            type="button"
            className="pd-icon-btn"
            data-testid="pd-back-home"
            aria-label={isEn ? 'Back to Tactile Studio' : '返回 Tactile Studio 首页'}
            onClick={onBackHome}
          >
            ← <span className="pd-back-text">Tactile Studio</span>
          </button>
          <span className="pd-divider" aria-hidden="true" />
          <div className="pd-title-pill">
            <span className={`pd-led ${ledStatus}`} aria-hidden="true" />
            <strong>Shredly</strong>
            <span className="pd-mode-chip">
              {isEn ? 'Simulation' : '纯模拟'}
            </span>
          </div>
        </div>

        <div className="pd-topbar-right">
          {audioUnlockStatus === 'blocked' ? (
            <button
              type="button"
              className="pd-pill-btn is-warn"
              data-testid="pd-unlock-audio"
              onClick={actions.unlockAudio}
            >
              {isEn ? 'Enable Sound' : '启用声音'}
            </button>
          ) : null}

          {useThumbDock ? (
            <button
              type="button"
              className={`pd-icon-btn${settings.muted ? ' is-muted' : ''}`}
              data-testid="pd-mute"
              aria-label={settings.muted ? (isEn ? 'Unmute' : '取消静音') : isEn ? 'Mute' : '静音'}
              aria-pressed={settings.muted}
              onClick={actions.handleToggleMute}
            >
              {settings.muted ? (isEn ? 'Muted' : '静音') : isEn ? 'Sound' : '有声'}
            </button>
          ) : (
            <button
              type="button"
              className={`pd-icon-btn${drawerOpen ? ' is-active' : ''}`}
              data-testid="pd-toggle-drawer"
              aria-expanded={drawerOpen}
              aria-controls="pd-side-drawer"
              onClick={() => {
                setDrawerOpen((prev) => !prev);
              }}
            >
              {drawerOpen
                ? isEn
                  ? 'Hide Controls'
                  : '收起调节'
                : isEn
                  ? 'Controls'
                  : '调节'}
            </button>
          )}
        </div>
      </header>

      {/* Error feedback banner */}
      {errorBannerText ? (
        <div className="pd-error-toast" role="alert" data-testid="pd-error-banner">
          <span>{errorBannerText}</span>
          <button
            type="button"
            className="pd-toast-close"
            aria-label={isEn ? 'Dismiss notice' : '关闭提示'}
            onClick={() => {
              actions.setError(null);
            }}
          >
            ×
          </button>
        </div>
      ) : null}

      {/* Main Workspace: Optional External Side Tray (HMI B Desktop overlay) + Stable Machine Stage + Optional Collapsible Controls Drawer */}
      <div ref={workspaceRef} className="pd-workspace" data-testid="pd-workspace">
        {showDesktopSideTray ? (
          <aside
            className={`pd-side-tray${isDragOver ? ' is-drag-over' : ''}`}
            aria-label={isEn ? 'External pending paper tray' : '外部待碎纸堆托盘'}
            data-testid="pd-side-tray"
            onDragOver={actions.handleDragOver}
            onDragLeave={actions.handleDragLeave}
            onDrop={actions.handleDrop}
          >
            <div className="pd-tray-head">
              <strong>{isEn ? 'Paper Tray' : '待碎纸堆'}</strong>
              <span className="pd-control-meta">
                {String(pendingQueue.length)} {isEn ? 'queued' : '张'}
              </span>
            </div>

            <PendingCardPile
              pendingQueue={pendingQueue}
              activeJob={currentJob}
              isActiveProcessing={showActiveQueueCard}
              isPaused={isPaused}
              language={settings.language}
              variant="side-stack"
              isBusy={isShredding}
              onRemoveCard={actions.handleRemovePendingCard}
              onStartBatch={actions.handleStartShredOnly}
            />

            <div className="pd-tray-actions">
              <button
                type="button"
                className="pd-btn pd-btn-sm"
                disabled={isLoadingPreview}
                onClick={actions.handleOpenPicker}
              >
                {isEn ? '+ Add' : '+ 添加'}
              </button>
              <button
                type="button"
                className="pd-btn pd-btn-sm"
                data-testid="pd-tray-clear"
                onClick={actions.handleClearQueue}
              >
                {isEn ? 'Clear' : '清空队列'}
              </button>
            </div>
          </aside>
        ) : null}

        <main className="pd-stage-area" aria-label={isEn ? 'Shredly Machine' : 'Shredly 碎纸机主体'}>
          <div className="pd-machine">
            {/* 1. Slim Realistic Entry Neck — active/extracting canvas strictly ABOVE any waiting pile */}
            <section
              ref={feedContainerRef}
              className={`pd-feed-stage${hasQueued || isShredding ? ' has-paper' : ' is-slim'}${isDragOver ? ' is-drag-over' : ''}${dragFeed.latched ? ' is-drag-latched' : ''}`}
              data-testid="pd-feed-zone"
              aria-label={isEn ? 'Paper Feed Area' : '进纸区域'}
              onDragOver={actions.handleDragOver}
              onDragLeave={actions.handleDragLeave}
              onDrop={actions.handleDrop}
              onPointerDown={actions.handleFeedPointerDown}
              onPointerMove={actions.handleFeedPointerMove}
              onPointerUp={actions.handleFeedPointerUp}
              onPointerCancel={actions.handleFeedPointerCancel}
              onLostPointerCapture={actions.handleFeedPointerCancel}
            >
              {/* Mobile/Compact: Waiting queue + active card sits BELOW active extracting canvas layer */}
              {useThumbDock && (pendingQueue.length > 0 || showActiveQueueCard) ? (
                <PendingCardPile
                  pendingQueue={pendingQueue}
                  activeJob={currentJob}
                  isActiveProcessing={showActiveQueueCard}
                  isPaused={isPaused}
                  language={settings.language}
                  variant="compact-strip"
                  isBusy={isShredding}
                  onRemoveCard={actions.handleRemovePendingCard}
                />
              ) : null}

              {/* Active / Extracting Canvas Layer (strictly highest z-index inside entry neck) */}
              <canvas
                ref={feedCanvasRef}
                className="pd-canvas pd-active-extract-layer"
                style={{
                  transform:
                    dragFeed.offsetY > 0
                      ? `translateY(${String(dragFeed.offsetY)}px)`
                      : undefined,
                }}
                aria-hidden="true"
              />

              {/* Top feed status strip */}
              <div className="pd-feed-hud">
                <span className="pd-feed-label" data-testid="pd-feed-status">
                  {currentJob
                    ? `${currentJob.name}${pendingQueue.length > 0 ? ` (+${String(pendingQueue.length)})` : ''}`
                    : pendingQueue.length > 0
                      ? isEn
                        ? `Queue: ${String(pendingQueue.length)} image(s)`
                        : `待碎队列：${String(pendingQueue.length)} 张`
                      : isEn
                        ? 'Local simulation · Original files untouched'
                        : '本地模拟 · 不修改或删除原图'}
                </span>
                {hasQueued && !isShredding ? (
                  <button
                    type="button"
                    className="pd-mini-pill"
                    data-testid="pd-eject-paper"
                    onClick={actions.handleCancelOrClear}
                  >
                    {isEn ? 'Remove' : '移出纸张'}
                  </button>
                ) : null}
              </div>

              {/* Compact Idle Action Bar right above narrow slot (NO giant white preview box) */}
              {!hasQueued && !isShredding ? (
                <div className="pd-idle-strip">
                  <p className="pd-idle-title">
                    {isEn ? 'Drop images into the slot or try a sample' : '拖入图片至进纸槽，或载入示例'}
                  </p>
                  <div className="pd-idle-actions">
                    <button
                      type="button"
                      className="pd-btn pd-btn-accent pd-btn-sm"
                      data-testid="pd-load-sample"
                      disabled={isLoadingPreview}
                      onClick={actions.handleLoadSample}
                    >
                      {isEn ? 'Load Sample' : '载入示例'}
                    </button>
                    <button
                      type="button"
                      className="pd-btn pd-btn-sm"
                      data-testid="pd-pick-image"
                      disabled={isLoadingPreview}
                      onClick={actions.handleOpenPicker}
                    >
                      {isEn ? 'Choose Image' : '选择图片'}
                    </button>
                  </div>
                </div>
              ) : hasQueued && !isShredding ? (
                <div
                  className={`pd-swipe-cue${dragFeed.latched ? ' is-latched' : ''}`}
                  aria-live="polite"
                >
                  {dragFeed.latched
                    ? isEn
                      ? 'Release to feed into rollers'
                      : '松手即咬合进纸'
                    : isEn
                      ? '↓ Pull paper down to feed, or press Start'
                      : '↓ 向下拖纸入槽，或按主机开关'}
                </div>
              ) : null}
            </section>

            {/* 2. Industrial Hardware Head & Narrow Metal Throat */}
            <section ref={headRef} className="pd-head" aria-label={isEn ? 'Shredder Controls' : '机身实体面板'}>
              <div
                className={`pd-slot-bezel${isDragOver || isShredding || hasQueued || dragFeed.latched ? ' is-active' : ''}`}
              >
                <div className="pd-slot-throat">
                  <div ref={rollerRef} className="pd-roller-teeth" />
                </div>
              </div>

              {!useThumbDock ? (
                <div className="pd-hardware-deck">
                  {/* Left: Discrete Cut Mode Knob with Original Monochrome Texture Icons */}
                  <CutModeKnobWithIcons
                    cutMode={cutMode}
                    disabled={isShredding}
                    language={settings.language}
                    onChange={actions.handleCutModeChange}
                  />

                  {/* Center Rocker Switch + Quick Import / Cancel */}
                  <div className="pd-rocker-cluster">
                    <button
                      type="button"
                      className="pd-hw-key"
                      data-testid="pd-hw-import"
                      aria-label={isEn ? 'Choose local image' : '选择本地图片'}
                      title={isEn ? 'Choose image (O)' : '选择图片 (O)'}
                      disabled={isLoadingPreview}
                      onClick={actions.handleOpenPicker}
                    >
                      +
                    </button>

                    <button
                      type="button"
                      className={`pd-power-switch${isShredding ? ' is-active' : hasQueued ? ' is-primed' : ''}`}
                      data-testid="pd-start-shred"
                      onClick={actions.handleStartOrToggleShred}
                    >
                      <span className={`pd-led ${ledStatus}`} aria-hidden="true" />
                      <span>
                        {isShredding
                          ? isPaused
                            ? isEn
                              ? 'Resume'
                              : '继续'
                            : isEn
                              ? 'Pause'
                              : '暂停'
                          : hasQueued
                            ? isEn
                              ? 'Shred'
                              : '开始碎纸'
                            : isEn
                              ? 'Sample'
                              : '载入示例'}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="pd-hw-key"
                      data-testid="pd-cancel"
                      aria-label={isEn ? 'Cancel current job' : '取消当前任务'}
                      title={isEn ? 'Cancel / Eject (Esc)' : '取消 / 退纸 (Esc)'}
                      disabled={!hasQueued && !isShredding}
                      onClick={actions.handleCancelOrClear}
                    >
                      ×
                    </button>
                  </div>

                  {/* Right: Continuous 0–100% Rotary Volume Knob + Independent Mute */}
                  <ContinuousVolumeKnob
                    volume={settings.volume}
                    muted={settings.muted}
                    language={settings.language}
                    onVolumeChange={actions.handleVolumeChange}
                    onToggleMute={actions.handleToggleMute}
                  />
                </div>
              ) : (
                <div className="pd-mobile-head-strip">
                  <CutModeKnobWithIcons
                    cutMode={cutMode}
                    disabled={isShredding}
                    language={settings.language}
                    onChange={actions.handleCutModeChange}
                  />
                  <div className="pd-mobile-head-meta-center">
                    <span className="pd-head-brand">
                      {String(stats.simulationCount)}
                      {isEn ? ' runs' : ' 次'}
                    </span>
                    <span className="pd-cap-inline" data-testid="pd-capacity">
                      {isEn ? `Bin ${String(pct)}%` : `虚拟箱 ${String(pct)}%`}
                    </span>
                  </div>
                  <ContinuousVolumeKnob
                    volume={settings.volume}
                    muted={settings.muted}
                    language={settings.language}
                    onVolumeChange={actions.handleVolumeChange}
                    onToggleMute={actions.handleToggleMute}
                  />
                </div>
              )}
            </section>

            {/* 3. Translucent Polycarbonate Collector Bin */}
            <section
              ref={binContainerRef}
              className={`pd-bin${binCapacity.nearFull ? ' is-near-full' : ''}`}
              aria-label={isEn ? 'Virtual Collector Bin' : '透明虚拟收集箱'}
            >
              <canvas ref={binCanvasRef} className="pd-canvas" aria-hidden="true" />
              <div className="pd-bin-sheen" aria-hidden="true" />

              {!useThumbDock ? (
                <div className="pd-bin-footer">
                  <span className="pd-cap-pill" data-testid="pd-capacity">
                    {isEn
                      ? `Bin ${String(pct)}% · ${String(binCapacity.visualFragmentCount)} pcs`
                      : `容量 ${String(pct)}% · ${String(binCapacity.visualFragmentCount)} 片`}
                  </span>
                  <div className="pd-bin-actions">
                    <button
                      type="button"
                      className="pd-latch-btn"
                      data-testid="pd-shake"
                      disabled={!hasAnyPaper || isShredding || binBusy}
                      onClick={actions.handleShakeBin}
                    >
                      {isEn ? 'Shake' : '抖一抖'}
                    </button>
                    <button
                      type="button"
                      className="pd-latch-btn"
                      data-testid="pd-compact"
                      disabled={!hasAnyPaper || isShredding || binBusy}
                      onClick={actions.handleCompactBin}
                    >
                      {isEn ? 'Press' : '压一压'}
                    </button>
                    <button
                      type="button"
                      className="pd-latch-btn is-empty"
                      data-testid="pd-empty"
                      disabled={!hasAnyPaper || isShredding || binBusy}
                      onClick={actions.handleEmptyBin}
                    >
                      {isEn ? 'Empty Bin' : '清空虚拟箱'}
                    </button>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </main>

        {/* Desktop Collapsible Side Drawer (Plan A) */}
        {!useThumbDock && drawerOpen ? (
          <aside
            id="pd-side-drawer"
            className="pd-side-drawer"
            aria-label={isEn ? 'Shredly Controls' : '碎纸机参数调节'}
            data-testid="pd-side-drawer"
          >
            <div className="pd-drawer-header">
              <strong>{isEn ? 'Machine Controls' : '参数调节'}</strong>
              <button
                type="button"
                className="pd-icon-btn pd-btn-sm"
                onClick={() => {
                  setDrawerOpen(false);
                }}
              >
                {isEn ? 'Close' : '收起'}
              </button>
            </div>
            {settingsContent}
          </aside>
        ) : null}

        {/* Mobile / Compact Landscape One-Hand Thumb Dock — ALWAYS visible without scrolling */}
        {useThumbDock ? (
          <footer
            ref={dockRef}
            className="pd-thumb-dock"
            aria-label={isEn ? 'One-hand controls' : '单手控制坞'}
            data-testid="pd-thumb-dock"
          >
            <div className="pd-dock-primary">
              <button
                type="button"
                className="pd-thumb-btn"
                data-testid="pd-dock-pick"
                disabled={isLoadingPreview}
                onClick={actions.handleOpenPicker}
              >
                <span>{isEn ? 'Photo' : '选图'}</span>
                <small>{isEn ? 'Local' : '本地'}</small>
              </button>

              <button
                type="button"
                className={`pd-thumb-btn pd-thumb-main${isShredding ? ' is-running' : ''}`}
                data-testid="pd-start-shred"
                onClick={actions.handleStartOrToggleShred}
              >
                <span>
                  {isShredding
                    ? isPaused
                      ? isEn
                        ? 'Resume'
                        : '继续碎纸'
                      : isEn
                        ? 'Pause'
                        : '暂停碎纸'
                    : hasQueued
                      ? isEn
                        ? 'Start Shred'
                        : '开始碎纸'
                      : isEn
                        ? 'Try Sample'
                        : '载入示例'}
                </span>
                <small>
                  {isShredding
                    ? isEn
                      ? 'Tap to pause'
                      : '点击暂停/恢复'
                    : hasQueued
                      ? isEn
                        ? 'Or pull paper'
                        : '或下滑纸张'
                      : isEn
                        ? 'Synthetic'
                        : '合成示例'}
                </small>
              </button>

              {isShredding ? (
                <button
                  type="button"
                  className="pd-thumb-btn"
                  data-testid="pd-cancel"
                  onClick={actions.handleCancelOrClear}
                >
                  <span>{isEn ? 'Cancel' : '取消'}</span>
                  <small>{isEn ? 'Stop' : '中止'}</small>
                </button>
              ) : (
                <button
                  type="button"
                  className="pd-thumb-btn"
                  data-testid="pd-dock-sample"
                  disabled={isLoadingPreview}
                  onClick={actions.handleLoadSample}
                >
                  <span>{isEn ? 'Sample' : '示例'}</span>
                  <small>{isEn ? 'Next' : '换一张'}</small>
                </button>
              )}
            </div>

            <div className="pd-dock-secondary">
              <button
                type="button"
                className="pd-dock-chip"
                data-testid="pd-shake"
                disabled={!hasAnyPaper || isShredding || binBusy}
                onClick={actions.handleShakeBin}
              >
                {isEn ? 'Shake' : '抖一抖'}
              </button>
              <button
                type="button"
                className="pd-dock-chip"
                data-testid="pd-compact"
                disabled={!hasAnyPaper || isShredding || binBusy}
                onClick={actions.handleCompactBin}
              >
                {isEn ? 'Press' : '压一压'}
              </button>
              <button
                type="button"
                className="pd-dock-chip"
                data-testid="pd-empty"
                disabled={!hasAnyPaper || isShredding || binBusy}
                onClick={actions.handleEmptyBin}
              >
                {isEn ? 'Empty' : '清空箱'}
              </button>
              <button
                type="button"
                className="pd-dock-chip"
                data-testid="pd-open-sheet"
                aria-expanded={drawerOpen}
                onClick={() => {
                  setDrawerOpen(true);
                }}
              >
                {isEn ? 'Tune ▾' : '调节 ▾'}
              </button>
            </div>
          </footer>
        ) : null}
      </div>

      {/* Mobile Bottom Sheet Drawer */}
      {useThumbDock && drawerOpen ? (
        <div
          className="pd-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={isEn ? 'Shredly Controls' : '参数调节'}
          data-testid="pd-mobile-sheet"
          onClick={() => {
            setDrawerOpen(false);
          }}
        >
          <div
            className="pd-sheet"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <div className="pd-drawer-header">
              <strong>{isEn ? 'Machine Controls' : '参数调节'}</strong>
              <button
                type="button"
                className="pd-btn pd-btn-sm"
                data-testid="pd-close-sheet"
                onClick={() => {
                  setDrawerOpen(false);
                }}
              >
                {isEn ? 'Done' : '完成'}
              </button>
            </div>
            {settingsContent}
          </div>
        </div>
      ) : null}

      {/* Dev-only Viewport Diagnostic Overlay (never included in production build) */}
      {__TACTILE_TEST_HOOKS__ && showVpDiag ? (
        <div
          data-testid="pd-vp-diag"
          style={{
            position: 'fixed',
            top: 52,
            left: 8,
            zIndex: 60,
            padding: '6px 8px',
            borderRadius: 8,
            background: 'rgba(12, 12, 14, 0.88)',
            border: '1px solid rgba(73, 182, 117, 0.55)',
            color: '#b7f5cf',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            fontSize: 10,
            lineHeight: 1.35,
            pointerEvents: 'none',
            whiteSpace: 'pre',
          }}
        >
          {[
            `inner: ${String(viewport.width)}×${String(viewport.height)}`,
            `clientH: ${String(viewport.clientHeight)}`,
            `visualH: ${String(viewport.visualHeight)} (off ${String(viewport.visualOffsetTop)})`,
            `effectiveH: ${String(viewport.effectiveHeight)} [${viewport.mode}]`,
            `workspace: ${diagBoxes.ws}`,
            `dock: ${diagBoxes.dock}`,
          ].join('\n')}
        </div>
      ) : null}
    </div>
  );
}
