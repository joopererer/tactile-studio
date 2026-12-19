import { useState } from 'react';
import { useResponsiveLayout } from '../../shared/ui/useResponsiveLayout';
import type { CutMode, MaterialPreference } from '../../simulators/shredly/domain/types';
import { getCopy } from '../../simulators/shredly/domain/i18n';
import { ContinuousVolumeKnob } from '../../simulators/shredly/ui/ContinuousVolumeKnob';
import { CutModeKnobWithIcons } from '../../simulators/shredly/ui/CutModeKnobWithIcons';
import { PendingCardPile } from '../../simulators/shredly/ui/PendingCardPile';
import { useShredlyPlanD } from '../../simulators/shredly/ui/useShredlyPlanD';
import '../../simulators/shredly/ui/planD.css';
import './w11aLab.css';

export type HmiVariant = 'hmi-a' | 'hmi-b';

export interface ShredlyHmiLabProps {
  variant: HmiVariant;
  onNavigate: (path: string) => void;
}

const MATERIAL_OPTIONS: ReadonlyArray<{ id: MaterialPreference; zh: string; en: string }> = [
  { id: 'auto', zh: '自动', en: 'Auto' },
  { id: 'plain_paper', zh: '普通纸', en: 'Plain' },
  { id: 'photo_paper', zh: '照片纸', en: 'Photo' },
  { id: 'thermal_paper', zh: '热敏纸', en: 'Thermal' },
  { id: 'kraft_paper', zh: '牛皮纸', en: 'Kraft' },
  { id: 'film', zh: '薄膜', en: 'Film' },
];

export default function ShredlyHmiLab({ variant, onNavigate }: ShredlyHmiLabProps) {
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
    isDragOver,
    dragFeed,
    ledStatus,
  } = state;

  const isEn = settings.language === 'en';
  const cutMode: CutMode = settings.cutMode ?? 'strip';
  const pct = binCapacity.capacityPercent;
  const binBusy = binActionState !== 'idle';
  const isDesktop = viewport.mode === 'desktop';
  const isCompactLandscape = viewport.mode === 'landscape-compact';
  const useThumbDock = !isDesktop;

  const errorBannerText = lastErrorCode
    ? `${lastErrorFile ? `${lastErrorFile}: ` : ''}${getCopy(settings.language).errors[lastErrorCode]}`
    : null;

  const isHmiBDesktop = variant === 'hmi-b' && isDesktop;

  return (
    <div
      className={`lab-hmi-root lab-variant-${variant} lab-mode-${viewport.mode}`}
      data-testid={`lab-${variant}`}
      data-layout-mode={viewport.mode}
    >
      <input
        ref={fileInputRef}
        className="sr-only"
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.png,.jpg,.jpeg,.webp,.heic,.heif"
        data-testid="pd-file-input"
        onChange={actions.handleFileInputChange}
      />

      {/* Minimal W1.1a Lab Header */}
      <header className="lab-topbar">
        <div className="lab-topbar-left">
          <button
            type="button"
            className="pd-icon-btn"
            onClick={() => {
              onNavigate('/lab');
            }}
          >
            ← Lab
          </button>
          <span className="lab-proto-pill">
            {variant === 'hmi-a'
              ? isEn
                ? 'HMI A · Top Fan Pile + Narrow Slot'
                : 'HMI A · 顶部纸堆 + 狭长进纸槽'
              : isEn
                ? 'HMI B · External Side Pile + Larger Body'
                : 'HMI B · 外部纸堆 + 更大机身'}
          </span>
        </div>

        <nav className="lab-switcher" aria-label="W1.1a 原型切换">
          <button
            type="button"
            className={`lab-tab${variant === 'hmi-a' ? ' is-current' : ''}`}
            onClick={() => {
              onNavigate('/lab/hmi-a');
            }}
          >
            HMI A
          </button>
          <button
            type="button"
            className={`lab-tab${variant === 'hmi-b' ? ' is-current' : ''}`}
            onClick={() => {
              onNavigate('/lab/hmi-b');
            }}
          >
            HMI B
          </button>
          <button
            type="button"
            className="lab-tab"
            onClick={() => {
              onNavigate('/lab/paper-physics');
            }}
          >
            P0/P1/P2
          </button>
          <button
            type="button"
            className="lab-tab"
            data-testid="lab-toggle-drawer"
            onClick={() => {
              setDrawerOpen((v) => !v);
            }}
          >
            {isEn ? 'Tune' : '调节'}
          </button>
        </nav>
      </header>

      {errorBannerText ? (
        <div className="pd-error-toast" role="alert" data-testid="pd-error-banner">
          <span>{errorBannerText}</span>
          <button
            type="button"
            className="pd-toast-close"
            onClick={() => {
              actions.setError(null);
            }}
          >
            ×
          </button>
        </div>
      ) : null}

      {/* Main Content */}
      <div className="lab-workspace">
        {/* HMI B Desktop External Side Paper Tray (completely outside machine!) */}
        {isHmiBDesktop ? (
          <aside
            className={`lab-side-tray${isDragOver ? ' is-drag-over' : ''}`}
            aria-label={isEn ? 'External paper queue tray' : '外部待碎纸堆托盘'}
            onDragOver={actions.handleDragOver}
            onDragLeave={actions.handleDragLeave}
            onDrop={actions.handleDrop}
          >
            <div className="lab-tray-header">
              <strong>{isEn ? 'Paper Tray' : '外部待碎纸堆'}</strong>
              <span className="lab-tray-sub">
                {pendingQueue.length > 0
                  ? `${String(pendingQueue.length)} ${isEn ? 'queued' : '张待碎'}`
                  : currentJob
                    ? isEn
                      ? '1 at slot'
                      : '1 张就绪'
                    : isEn
                      ? 'Empty'
                      : '空闲'}
              </span>
            </div>

            <div className="lab-tray-actions">
              <button
                type="button"
                className="pd-btn pd-btn-accent pd-btn-sm"
                data-testid="pd-load-sample"
                disabled={isLoadingPreview}
                onClick={actions.handleLoadSample}
              >
                {isEn ? '+ Sample' : '+ 合成示例'}
              </button>
              <button
                type="button"
                className="pd-btn pd-btn-sm"
                data-testid="pd-pick-image"
                disabled={isLoadingPreview}
                onClick={actions.handleOpenPicker}
              >
                {isEn ? 'Choose Images' : '选择多图'}
              </button>
            </div>

            {pendingQueue.length > 0 ? (
              <PendingCardPile
                pendingQueue={pendingQueue}
                language={settings.language}
                variant="side-stack"
                isBusy={isShredding}
                onRemoveCard={actions.handleRemovePendingCard}
                onStartBatch={actions.handleStartShredOnly}
              />
            ) : (
              <div className="lab-tray-empty">
                <p>{isEn ? 'Drop 1–10 images here' : '拖入 1–10 张图片至此'}</p>
                <small>
                  {isEn
                    ? 'Cards queue externally & auto-align into the narrow slot.'
                    : '多图在机身外叠放，逐张抽出对齐送入狭长进纸槽。'}
                </small>
              </div>
            )}

            {pendingQueue.length > 0 ? (
              <button
                type="button"
                className="pd-btn pd-btn-sm"
                data-testid="pd-clear-queue"
                onClick={actions.handleClearQueue}
              >
                {isEn ? 'Clear Queue' : '清空队列'}
              </button>
            ) : null}
          </aside>
        ) : null}

        {/* Machine Column */}
        <main className="lab-machine-stage">
          <div className={`lab-machine-shell${isHmiBDesktop ? ' is-large' : ''}`}>
            {/* Realistic Paper Entry Neck (NO giant white preview box!) */}
            <section
              ref={feedContainerRef}
              className={`lab-entry-neck${hasQueued || isShredding ? ' has-paper' : ' is-slim'}${isDragOver ? ' is-drag-over' : ''}${dragFeed.latched ? ' is-drag-latched' : ''}`}
              data-testid="pd-feed-zone"
              onDragOver={actions.handleDragOver}
              onDragLeave={actions.handleDragLeave}
              onDrop={actions.handleDrop}
              onPointerDown={actions.handleFeedPointerDown}
              onPointerMove={actions.handleFeedPointerMove}
              onPointerUp={actions.handleFeedPointerUp}
              onPointerCancel={actions.handleFeedPointerCancel}
              onLostPointerCapture={actions.handleFeedPointerCancel}
            >
              <canvas
                ref={feedCanvasRef}
                className="pd-canvas"
                style={{
                  transform:
                    dragFeed.offsetY > 0
                      ? `translateY(${String(dragFeed.offsetY)}px)`
                      : undefined,
                }}
                aria-hidden="true"
              />

              {/* HMI A: Fan-stacked pile hovers cleanly above narrow slot */}
              {variant === 'hmi-a' && pendingQueue.length > 0 ? (
                <PendingCardPile
                  pendingQueue={pendingQueue}
                  language={settings.language}
                  variant="fan-top"
                  isBusy={isShredding}
                  onRemoveCard={actions.handleRemovePendingCard}
                />
              ) : null}

              {/* HMI B Mobile/Portrait: Compact horizontal strip above slot */}
              {variant === 'hmi-b' && !isDesktop && pendingQueue.length > 0 ? (
                <PendingCardPile
                  pendingQueue={pendingQueue}
                  language={settings.language}
                  variant="compact-strip"
                  isBusy={isShredding}
                  onRemoveCard={actions.handleRemovePendingCard}
                />
              ) : null}

              {/* Compact Idle Action Bar right above the narrow slot (no giant white box) */}
              {!hasQueued && !isShredding ? (
                <div className="lab-slot-prompt">
                  <span className="lab-slot-prompt-text">
                    {isEn
                      ? 'Drop images onto the slot · Local memory only'
                      : '拖入图片至进纸槽 · 纯本地模拟'}
                  </span>
                  {!isHmiBDesktop && !useThumbDock ? (
                    <div className="lab-slot-prompt-btns">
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
                        {isEn ? 'Choose Images' : '选择图片'}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : hasQueued && !isShredding ? (
                <div className={`pd-swipe-cue${dragFeed.latched ? ' is-latched' : ''}`}>
                  {dragFeed.latched
                    ? isEn
                      ? 'Release to feed'
                      : '松手咬合进纸'
                    : isEn
                      ? '↓ Pull paper into narrow slot'
                      : '↓ 向下拖纸入槽，或按主开关'}
                </div>
              ) : null}
            </section>

            {/* Realistic Industrial Shredder Head with Narrow Throat Slot */}
            <section ref={headRef} className="lab-chassis-head">
              <div className="lab-throat-housing">
                <div
                  className={`lab-narrow-slot${isDragOver || isShredding || hasQueued || dragFeed.latched ? ' is-active' : ''}`}
                >
                  <div ref={rollerRef} className="pd-roller-teeth" />
                </div>
              </div>

              {isDesktop ? (
                <div className="lab-faceplate-deck">
                  <CutModeKnobWithIcons
                    cutMode={cutMode}
                    disabled={isShredding}
                    language={settings.language}
                    onChange={actions.handleCutModeChange}
                  />

                  <div className="pd-rocker-cluster">
                    <button
                      type="button"
                      className="pd-hw-key"
                      aria-label={isEn ? 'Choose local images' : '选择本地图片'}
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
                      aria-label={isEn ? 'Cancel / Eject' : '取消或移出'}
                      disabled={!hasQueued && !isShredding}
                      onClick={actions.handleCancelOrClear}
                    >
                      ×
                    </button>
                  </div>

                  <ContinuousVolumeKnob
                    volume={settings.volume}
                    muted={settings.muted}
                    language={settings.language}
                    onVolumeChange={actions.handleVolumeChange}
                    onToggleMute={actions.handleToggleMute}
                  />
                </div>
              ) : (
                <div className="lab-mobile-head-strip">
                  <CutModeKnobWithIcons
                    cutMode={cutMode}
                    disabled={isShredding}
                    language={settings.language}
                    onChange={actions.handleCutModeChange}
                  />
                  <div className="lab-mobile-head-center">
                    <span className={`pd-led ${ledStatus}`} aria-hidden="true" />
                    <span data-testid="pd-capacity">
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

            {/* Translucent Polycarbonate Bin */}
            <section
              ref={binContainerRef}
              className={`lab-bin${binCapacity.nearFull ? ' is-near-full' : ''}`}
            >
              <canvas ref={binCanvasRef} className="pd-canvas" aria-hidden="true" />
              <div className="pd-bin-sheen" aria-hidden="true" />

              {isDesktop ? (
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

        {/* Mobile / Compact Landscape Fixed Bottom Thumb Dock — ALWAYS visible without scrolling */}
        {useThumbDock ? (
          <footer
            className={`lab-mobile-dock${isCompactLandscape ? ' is-side' : ''}`}
            data-testid="pd-thumb-dock"
          >
            <div className="lab-dock-row-main">
              <button
                type="button"
                className="pd-thumb-btn"
                data-testid="pd-dock-pick"
                disabled={isLoadingPreview}
                onClick={actions.handleOpenPicker}
              >
                <span>{isEn ? 'Photos' : '选图'}</span>
              </button>
              <button
                type="button"
                className="pd-thumb-btn pd-thumb-main"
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
              </button>
              <button
                type="button"
                className="pd-thumb-btn"
                data-testid="pd-dock-sample"
                disabled={isLoadingPreview}
                onClick={actions.handleLoadSample}
              >
                <span>{isEn ? 'Sample' : '示例'}</span>
              </button>
            </div>
            <div className="lab-dock-row-sub">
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
                data-testid="pd-cancel"
                disabled={!hasQueued && !isShredding}
                onClick={actions.handleCancelOrClear}
              >
                {isEn ? 'Cancel' : '取消'}
              </button>
            </div>
          </footer>
        ) : null}
      </div>

      {/* Collapsible Tune Drawer */}
      {drawerOpen ? (
        <div
          className="pd-sheet-backdrop"
          role="dialog"
          aria-modal="true"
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
              <strong>{isEn ? 'Material & Speed' : '材质与速度调节'}</strong>
              <button
                type="button"
                className="pd-btn pd-btn-sm"
                onClick={() => {
                  setDrawerOpen(false);
                }}
              >
                {isEn ? 'Done' : '完成'}
              </button>
            </div>
            <div className="pd-drawer-body">
              <div className="pd-chip-grid">
                {MATERIAL_OPTIONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`pd-chip-btn${settings.material === m.id ? ' is-active' : ''}`}
                    disabled={isShredding}
                    onClick={() => {
                      actions.handleMaterialChange(m.id);
                    }}
                  >
                    {isEn ? m.en : m.zh}
                  </button>
                ))}
              </div>
              <div className="pd-control-group">
                <div className="pd-control-head">
                  <span>{isEn ? 'Feed Speed' : '进纸速度'}</span>
                  <span className="pd-control-meta">{settings.speed.toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  className="pd-range"
                  min={0.75}
                  max={1.5}
                  step={0.05}
                  value={settings.speed}
                  onChange={(e) => {
                    actions.handleSpeedChange(Number(e.target.value));
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
