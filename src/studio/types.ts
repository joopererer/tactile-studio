import type { ComponentType } from 'react';

export type QualityTier = 'lite' | 'standard' | 'high';

export type StudioLanguage = 'zh-CN' | 'en';

export type PauseReason = 'user' | 'hidden' | 'route';

export interface Lifecycle {
  pause(reason: PauseReason): void;
  resume(): void;
  resize(width: number, height: number, dpr: number): void;
  dispose(): void; // idempotent
}

export interface SimulatorPageProps {
  onBackHome: () => void;
}

export interface SimulatorEntry {
  id: string;
  titleKey: string;
  routePath: string;
  status: 'playable' | 'planned';
  name: Record<StudioLanguage, string>;
  tagline: Record<StudioLanguage, string>;
  description: Record<StudioLanguage, string>;
  load?: () => Promise<{ default: ComponentType<SimulatorPageProps> }>;
}

/**
 * Reserved cross-simulator virtual artifact contract (DEVELOPMENT.md §6).
 * Type-only in W1.0; no cross-simulator transfer is implemented yet.
 */
export interface ArtifactDraft {
  schemaVersion: 1;
  id: string;
  sourceSimulator: string;
  kind: 'paper-fragments' | 'printed-solid' | 'debris';
  materialId: string;
  color: string;
  sizeMm: [number, number, number];
  approximateMassG?: number;
  seed: number;
  geometryRef?: string;
}
