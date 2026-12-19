export type AudioBusName = 'motor' | 'paper' | 'impact' | 'ui';

export const BUS_DEFAULT_GAINS: Readonly<Record<AudioBusName, number>> = {
  motor: 0.54,
  paper: 0.68,
  impact: 0.52,
  ui: 0.45,
};

export interface AudioMixGraphNodes {
  readonly context: BaseAudioContext;
  readonly masterGain: GainNode;
  readonly compressor: DynamicsCompressorNode;
  readonly buses: Readonly<Record<AudioBusName, GainNode>>;
  readonly mediaStreamDest: MediaStreamAudioDestinationNode | null;
}

/**
 * Builds the Shredly Web Audio mix graph:
 *   source -> voice gain/filter/pan -> bus (motor|paper|impact|ui)
 *          -> masterGain -> compressor -> destination (+ optional capture tap)
 */
export function createAudioMixGraph(
  context: BaseAudioContext,
  enableStreamTap = false,
): AudioMixGraphNodes {
  const masterGain = context.createGain();
  masterGain.gain.value = 0.5;

  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.14;

  const motor = context.createGain();
  const paper = context.createGain();
  const impact = context.createGain();
  const ui = context.createGain();

  motor.gain.value = BUS_DEFAULT_GAINS.motor;
  paper.gain.value = BUS_DEFAULT_GAINS.paper;
  impact.gain.value = BUS_DEFAULT_GAINS.impact;
  ui.gain.value = BUS_DEFAULT_GAINS.ui;

  motor.connect(masterGain);
  paper.connect(masterGain);
  impact.connect(masterGain);
  ui.connect(masterGain);

  masterGain.connect(compressor);
  compressor.connect(context.destination);

  let mediaStreamDest: MediaStreamAudioDestinationNode | null = null;
  if (
    enableStreamTap &&
    'createMediaStreamDestination' in context &&
    typeof (context as AudioContext).createMediaStreamDestination === 'function'
  ) {
    mediaStreamDest = (context as AudioContext).createMediaStreamDestination();
    compressor.connect(mediaStreamDest);
  }

  return {
    context,
    masterGain,
    compressor,
    buses: { motor, paper, impact, ui },
    mediaStreamDest,
  };
}

export function disconnectMixGraph(graph: AudioMixGraphNodes): void {
  try {
    graph.buses.motor.disconnect();
    graph.buses.paper.disconnect();
    graph.buses.impact.disconnect();
    graph.buses.ui.disconnect();
    graph.masterGain.disconnect();
    graph.compressor.disconnect();
    graph.mediaStreamDest?.disconnect();
  } catch {
    // Safe ignore if already disconnected
  }
}
