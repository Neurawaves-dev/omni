import {
  type Composition,
  type CompositionInput,
  composition,
  evaluate,
  type FrameState,
  type LeafOp,
  type NodeSpec,
} from '../src/index.ts';

/** A 100x100, 10 fps, 10 s composition holding the given children. */
export function comp(children: NodeSpec[], extra: Partial<CompositionInput> = {}): Composition {
  return composition({ id: 'test', width: 100, height: 100, fps: 10, duration: 10, children, ...extra });
}

/** The leaf op drawn for a node id, if any. */
export function leaf(state: FrameState, id: string): LeafOp | undefined {
  return state.ops.find((op) => op.op !== 'begin' && op.op !== 'end' && op.id === id) as LeafOp | undefined;
}

/** The x translation of a node's world matrix at time t, or undefined when it is not drawn. */
export function xAt(ir: Composition, id: string, t: number): number | undefined {
  return leaf(evaluate(ir, t), id)?.matrix[4];
}
