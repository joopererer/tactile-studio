import type { DesktopBridge } from './bridge';
import { BrowserSimulationBridge } from './browserSimulationBridge';

export type { DesktopBridge, ImportFilesResult } from './bridge';
export { BrowserSimulationBridge } from './browserSimulationBridge';

/**
 * Pure browser simulation factory — Tactile Studio never bundles or invokes
 * Tauri or real filesystem deletion APIs.
 */
export function createDesktopBridge(): DesktopBridge {
  return new BrowserSimulationBridge();
}
