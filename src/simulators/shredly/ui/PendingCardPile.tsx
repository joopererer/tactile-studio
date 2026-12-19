import { type CSSProperties, useState } from 'react';
import { computeCardPilePose, MAX_VISIBLE_PILE_CARDS } from '../domain/cardPileLayout';
import type { JobView, Language } from '../domain/types';

export type CardPileVariant = 'stage' | 'fan-top' | 'side-stack' | 'compact-strip';

export interface PendingCardPileProps {
  pendingQueue: readonly JobView[];
  /** Independent display slot for the currently extracting/shredding job (NEVER re-inserted into pendingQueue) */
  activeJob?: JobView | null;
  isActiveProcessing?: boolean;
  isPaused?: boolean;
  language: Language;
  variant?: CardPileVariant;
  isBusy?: boolean;
  onRemoveCard: (jobId: string) => void;
  onStartBatch?: () => void;
}

/**
 * Renders layered thumbnail cards for pending multi-image queues with actual
 * decoded local Blob preview textures.
 *
 * Strictly preserves EVERY image's original aspect ratio (`object-fit: contain`
 * inside proportionally-fitted card frames) — zero cropping, zero stretching,
 * zero forced uniform squares across portrait/landscape/panorama/long screenshots.
 */
export function PendingCardPile({
  pendingQueue,
  activeJob = null,
  isActiveProcessing = false,
  isPaused = false,
  language,
  variant = 'stage',
  isBusy = false,
  onRemoveCard,
  onStartBatch,
}: PendingCardPileProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const isEn = language === 'en';
  const showActiveCard = Boolean(activeJob && isActiveProcessing);

  if (pendingQueue.length === 0 && !showActiveCard) return null;

  const visibleCards = pendingQueue.slice(0, MAX_VISIBLE_PILE_CARDS);
  const hiddenCount = Math.max(0, pendingQueue.length - MAX_VISIBLE_PILE_CARDS);

  if (variant === 'side-stack' || variant === 'compact-strip') {
    const isStrip = variant === 'compact-strip';
    const renderActiveCard = () => {
      if (!showActiveCard || !activeJob) return null;
      const safeW = Math.max(1, activeJob.width);
      const safeH = Math.max(1, activeJob.height);
      const aspect = safeW / safeH;
      const maxW = isStrip ? 72 : 96;
      const maxH = isStrip ? 52 : 104;
      let frameW = maxW;
      let frameH = frameW / aspect;
      if (frameH > maxH) {
        frameH = maxH;
        frameW = frameH * aspect;
      }
      return (
        <div
          key={`active:${activeJob.id}`}
          className={`pd-ext-card is-processing${isPaused ? ' is-paused' : ''}`}
          data-testid="pd-active-queue-card"
          data-job-id={activeJob.id}
          data-img-aspect={aspect.toFixed(4)}
          style={{
            width: `${frameW.toFixed(1)}px`,
            height: `${frameH.toFixed(1)}px`,
            aspectRatio: `${String(safeW)} / ${String(safeH)}`,
          }}
          title={activeJob.name}
        >
          {activeJob.previewUrl ? (
            <img
              src={activeJob.previewUrl}
              alt={activeJob.name}
              className="pd-pile-img"
              draggable={false}
            />
          ) : (
            <span className="pd-pile-fallback">{activeJob.name}</span>
          )}
          <span className="pd-pile-status-badge" data-testid="pd-active-queue-badge">
            {isPaused ? (isEn ? 'Paused' : '已暂停') : isEn ? 'Shredding' : '处理中'}
          </span>
        </div>
      );
    };

    return (
      <div
        className={`pd-ext-pile pd-ext-pile-${variant}`}
        data-testid="pd-pending-pile"
        aria-label={isEn ? 'Pending image queue' : '待碎图片队列'}
      >
        <div className="pd-ext-pile-head">
          <span className="pd-ext-pile-count" data-testid="pd-pile-count">
            {isEn
              ? `Pending · ${String(pendingQueue.length)}`
              : `待碎纸堆 · ${String(pendingQueue.length)} 张`}
          </span>
          {onStartBatch && !isBusy && pendingQueue.length > 0 ? (
            <button
              type="button"
              className="pd-ext-pile-go"
              data-testid="pd-pile-start-all"
              onClick={onStartBatch}
            >
              {isEn ? 'Feed All' : '连续进纸'}
            </button>
          ) : null}
        </div>

        <div className="pd-ext-pile-cards">
          {renderActiveCard()}
          {visibleCards.map((job, idx) => {
            const safeW = Math.max(1, job.width);
            const safeH = Math.max(1, job.height);
            const aspect = safeW / safeH;
            // Fit proportionally inside natural card frame without cropping or uniform squares
            const maxW = isStrip ? 72 : 96;
            const maxH = isStrip ? 52 : 104;
            let frameW = maxW;
            let frameH = frameW / aspect;
            if (frameH > maxH) {
              frameH = maxH;
              frameW = frameH * aspect;
            }
            const rotDeg = ((idx % 5) - 2) * 2.4;
            const cardStyle: CSSProperties = {
              width: `${frameW.toFixed(1)}px`,
              height: `${frameH.toFixed(1)}px`,
              aspectRatio: `${String(safeW)} / ${String(safeH)}`,
              transform: isStrip ? undefined : `rotate(${rotDeg.toFixed(1)}deg)`,
            };

            return (
              <div
                key={job.id}
                className={`pd-ext-card${idx === 0 ? ' is-next' : ''}${selectedId === job.id ? ' is-selected' : ''}`}
                data-testid={`pd-pile-card-${String(idx)}`}
                data-job-id={job.id}
                data-img-aspect={aspect.toFixed(4)}
                style={cardStyle}
                title={job.name}
                onClick={() => {
                  setSelectedId((prev) => (prev === job.id ? null : job.id));
                }}
              >
                {job.previewUrl ? (
                  <img
                    src={job.previewUrl}
                    alt={job.name}
                    className="pd-pile-img"
                    draggable={false}
                  />
                ) : (
                  <span className="pd-pile-fallback">{job.name}</span>
                )}
                <span className="pd-pile-idx" aria-hidden="true">
                  #{idx + 1}
                </span>
                <button
                  type="button"
                  className="pd-pile-remove"
                  data-testid={`pd-pile-remove-${String(idx)}`}
                  aria-label={`${isEn ? 'Remove' : '移除'} ${job.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveCard(job.id);
                  }}
                >
                  ×
                </button>
              </div>
            );
          })}
          {hiddenCount > 0 ? (
            <div className="pd-ext-overflow" data-testid="pd-pile-overflow">
              +{String(hiddenCount)}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // 'stage' or 'fan-top' (organic desk fan pile above narrow slot)
  return (
    <div
      className={`pd-stage-pile pd-stage-pile-${variant}`}
      data-testid="pd-pending-pile"
      aria-label={isEn ? 'Pending image pile' : '待碎图片纸堆'}
    >
      {visibleCards.map((job, idx) => {
        const safeW = Math.max(1, job.width);
        const safeH = Math.max(1, job.height);
        const pose = computeCardPilePose(
          job.id,
          idx,
          visibleCards.length,
          safeW,
          safeH,
          variant === 'fan-top' ? 2.8 : 1.85,
          variant === 'fan-top',
        );
        const isSelected = selectedId === job.id;
        return (
          <div
            key={job.id}
            className={`pd-pile-card${idx === 0 ? ' is-lead' : ''}${isSelected ? ' is-selected' : ''}`}
            data-testid={`pd-pile-card-${String(idx)}`}
            data-job-id={job.id}
            data-img-aspect={(safeW / safeH).toFixed(4)}
            style={{
              left: `${(pose.cxNorm * 100).toFixed(2)}%`,
              top: `${(pose.cyNorm * 100).toFixed(2)}%`,
              width: `${(pose.widthNorm * 100).toFixed(2)}%`,
              height: `${(pose.heightNorm * 100).toFixed(2)}%`,
              zIndex: isSelected ? 30 : pose.zIndex,
              transform: `translate(-50%, -50%) rotate(${String(pose.angleDeg)}deg) scale(${String(pose.scale)})`,
            }}
            onClick={() => {
              setSelectedId((prev) => (prev === job.id ? null : job.id));
            }}
          >
            {job.previewUrl ? (
              <img
                src={job.previewUrl}
                alt={job.name}
                className="pd-pile-img"
                draggable={false}
              />
            ) : (
              <span className="pd-pile-fallback">{job.name}</span>
            )}
            <span className="pd-pile-idx" aria-hidden="true">
              #{idx + 1}
            </span>
            <button
              type="button"
              className="pd-pile-remove"
              data-testid={`pd-pile-remove-${String(idx)}`}
              aria-label={`${isEn ? 'Remove' : '移除'} ${job.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemoveCard(job.id);
              }}
            >
              ×
            </button>
          </div>
        );
      })}

      {hiddenCount > 0 ? (
        <span className="pd-stage-overflow" data-testid="pd-pile-overflow">
          +{String(hiddenCount)} {isEn ? 'more' : '张'}
        </span>
      ) : null}
    </div>
  );
}
