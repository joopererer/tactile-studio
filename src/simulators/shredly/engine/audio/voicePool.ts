import type { AudioBusName } from './mixGraph';

export const MAX_SIMULTANEOUS_VOICES = 16;

export type VoicePriority = 1 | 2 | 3 | 4;

export interface ActiveVoiceHandle {
  id: string;
  jobId: string;
  bus: AudioBusName;
  priority: VoicePriority;
  startedAtSec: number;
  source: AudioBufferSourceNode;
  gainNode: GainNode;
  extraNodes: readonly AudioNode[];
  stopped: boolean;
}

export interface VoicePoolTelemetry {
  activeVoices: number;
  peakVoices: number;
  droppedVoices: number;
  dropReasons: Readonly<Record<string, number>>;
}

/**
 * Tracks all playing AudioBufferSourceNodes up to MAX_SIMULTANEOUS_VOICES (16).
 * Enforces priority eviction (motor/cut preserved over weak paper impacts) and
 * guarantees clean stop/disconnect on `onended`, cancel, empty, or dispose.
 */
export class AudioVoicePool {
  private readonly voices = new Map<string, ActiveVoiceHandle>();
  private readonly maxVoices: number;
  private peakVoices = 0;
  private droppedVoices = 0;
  private dropReasons: Record<string, number> = {};
  private voiceSeq = 0;

  constructor(maxVoices: number = MAX_SIMULTANEOUS_VOICES) {
    this.maxVoices = maxVoices;
  }

  get activeCount(): number {
    return this.voices.size;
  }

  getTelemetry(): VoicePoolTelemetry {
    return {
      activeVoices: this.voices.size,
      peakVoices: this.peakVoices,
      droppedVoices: this.droppedVoices,
      dropReasons: { ...this.dropReasons },
    };
  }

  resetPeakStats(): void {
    this.peakVoices = this.voices.size;
    this.droppedVoices = 0;
    this.dropReasons = {};
  }

  canAllocate(priority: VoicePriority): boolean {
    if (this.voices.size < this.maxVoices) return true;
    return this.findEvictableVoice(priority) !== null;
  }

  allocate(params: {
    jobId: string;
    bus: AudioBusName;
    priority: VoicePriority;
    startedAtSec: number;
    source: AudioBufferSourceNode;
    gainNode: GainNode;
    extraNodes?: readonly AudioNode[];
  }): ActiveVoiceHandle | null {
    if (this.voices.size >= this.maxVoices) {
      const victim = this.findEvictableVoice(params.priority);
      if (!victim) {
        this.recordDrop('pool_full_lower_priority');
        return null;
      }
      this.evictVoice(victim);
      this.recordDrop('evicted_for_higher_priority');
    }

    const id = `v-${String(++this.voiceSeq)}`;
    const handle: ActiveVoiceHandle = {
      id,
      jobId: params.jobId,
      bus: params.bus,
      priority: params.priority,
      startedAtSec: params.startedAtSec,
      source: params.source,
      gainNode: params.gainNode,
      extraNodes: params.extraNodes ?? [],
      stopped: false,
    };

    this.voices.set(id, handle);
    if (this.voices.size > this.peakVoices) {
      this.peakVoices = this.voices.size;
    }

    params.source.onended = () => {
      this.cleanupVoice(id);
    };

    return handle;
  }

  recordDrop(reason: string): void {
    this.droppedVoices += 1;
    this.dropReasons[reason] = (this.dropReasons[reason] ?? 0) + 1;
  }

  stopVoice(id: string, fadeOutSec = 0.025): void {
    const handle = this.voices.get(id);
    if (!handle || handle.stopped) return;
    handle.stopped = true;

    const ctx = handle.gainNode.context;
    const now = ctx.currentTime;
    try {
      handle.gainNode.gain.cancelScheduledValues(now);
      handle.gainNode.gain.setValueAtTime(handle.gainNode.gain.value, now);
      handle.gainNode.gain.linearRampToValueAtTime(0, now + fadeOutSec);
      handle.source.stop(now + fadeOutSec + 0.005);
    } catch {
      this.cleanupVoice(id);
    }
  }

  stopJobVoices(jobId: string, fadeOutSec = 0.03): void {
    for (const [id, handle] of this.voices.entries()) {
      if (handle.jobId === jobId) {
        this.stopVoice(id, fadeOutSec);
      }
    }
  }

  stopBusVoices(bus: AudioBusName, fadeOutSec = 0.03): void {
    for (const [id, handle] of this.voices.entries()) {
      if (handle.bus === bus) {
        this.stopVoice(id, fadeOutSec);
      }
    }
  }

  stopAll(fadeOutSec = 0.03): void {
    for (const id of Array.from(this.voices.keys())) {
      this.stopVoice(id, fadeOutSec);
    }
  }

  forceDisconnectAll(): void {
    for (const id of Array.from(this.voices.keys())) {
      const handle = this.voices.get(id);
      if (!handle) continue;
      handle.stopped = true;
      try {
        handle.source.onended = null;
        handle.source.stop(0);
      } catch {
        // Ignore if not started
      }
      this.cleanupVoice(id);
    }
  }

  private findEvictableVoice(incomingPriority: VoicePriority): ActiveVoiceHandle | null {
    let victim: ActiveVoiceHandle | null = null;
    for (const v of this.voices.values()) {
      if (v.priority < incomingPriority) {
        if (
          !victim ||
          v.priority < victim.priority ||
          (v.priority === victim.priority && v.startedAtSec < victim.startedAtSec)
        ) {
          victim = v;
        }
      }
    }
    return victim;
  }

  private evictVoice(victim: ActiveVoiceHandle): void {
    this.voices.delete(victim.id);
    victim.stopped = true;
    const ctx = victim.gainNode.context;
    const now = ctx.currentTime;
    try {
      victim.gainNode.gain.cancelScheduledValues(now);
      victim.gainNode.gain.setValueAtTime(victim.gainNode.gain.value, now);
      victim.gainNode.gain.linearRampToValueAtTime(0, now + 0.01);
      victim.source.onended = () => {
        this.disconnectHandle(victim);
      };
      victim.source.stop(now + 0.012);
    } catch {
      this.disconnectHandle(victim);
    }
  }

  private cleanupVoice(id: string): void {
    const handle = this.voices.get(id);
    if (!handle) return;
    this.voices.delete(id);
    this.disconnectHandle(handle);
  }

  private disconnectHandle(handle: ActiveVoiceHandle): void {
    try {
      handle.source.onended = null;
      handle.source.disconnect();
      handle.gainNode.disconnect();
      for (const node of handle.extraNodes) {
        node.disconnect();
      }
    } catch {
      // Safe ignore if already disconnected
    }
  }
}
