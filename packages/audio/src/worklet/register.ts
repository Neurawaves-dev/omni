/**
 * The AudioWorklet module: importing it inside an AudioWorkletGlobalScope
 * registers the "omni-mix" processor. Outside a worklet it does nothing.
 */
import { createMixProcessorClass, PROCESSOR_NAME, type ProcessorBase, type ProcessorClass } from './processor.ts';

type Scope = {
  sampleRate?: number;
  AudioWorkletProcessor?: ProcessorBase;
  registerProcessor?: (name: string, processor: ProcessorClass) => void;
};

const scope = globalThis as unknown as Scope;
if (typeof scope.registerProcessor === 'function' && typeof scope.AudioWorkletProcessor === 'function') {
  scope.registerProcessor(PROCESSOR_NAME, createMixProcessorClass(scope.AudioWorkletProcessor, scope.sampleRate ?? 0));
}

export { PROCESSOR_NAME };
