import { callerModule } from './caller.ts';
import { didYouMean, OmniError } from './errors.ts';
import type { LayoutPass } from './evaluate/layout-pass.ts';
import type { ExprFn } from './expr.ts';
import type { BlendMode, LeafOp } from './frame-state.ts';
import type { AssetRef } from './ir/types.ts';
import type { Json, JsonObject } from './json.ts';
import type { Mat2D } from './matrix.ts';
import { BUILTIN_NODE_TYPES, COMMON_PROPS } from './nodes/builtins.ts';
import type { PropDef } from './props/kinds.ts';

/** What a node type's `emit` receives for one node at one time. */
export type EmitContext = {
  id: string;
  type: string;
  /** Every prop of the node, resolved and clamped. */
  props: Readonly<Record<string, unknown>>;
  /** World matrix: the node's local space to canvas pixels. */
  matrix: Mat2D;
  /** Opacity and blend for the node's own drawing (1 and "normal" when a begin op already applies them). */
  opacity: number;
  blend: BlendMode;
  /** Look up an asset; throws OMNI_CORE_UNKNOWN_ASSET. */
  asset(id: string): AssetRef;
};

/** What a node type's `scope` receives: the node's resolved props and world matrix, and the composition size. */
export type ScopeContext = EmitContext & {
  /** Composition size in pixels. */
  width: number;
  height: number;
};

/**
 * A scope effect for a node type (see ScopeFx). `opacity` and `blend` are the node's own values; in
 * "wrap" and "split" modes the begin op applies them, so the hook leaves them out of `data`. Modes:
 * - "wrap" (default): the node's content (itself and its children) is the one input.
 * - "split": each direct child is its own input, always in order, even when a child is hidden (then its input is empty).
 * - "below": the node's earlier siblings, and its parent's own drawing, are the input; the node's own children are not drawn.
 *   The begin op carries no opacity, blend or clip (read them from the context and put them in `data`). As a direct
 *   child of a "split" scope the node has nothing below it (each child of a split scope is its own input).
 */
export type ScopeSpec = { kind: string; data: Json; mode?: 'wrap' | 'split' | 'below' };

/**
 * Theme tokens as packs and expressions read them: a flat record by dotted key
 * (for example "color.accent" or "type.body"), each value plain JSON. The keys
 * are listed in docs/agents/themes.md.
 */
export type ThemeTokens = Readonly<Record<string, Json>>;

/**
 * Turns a composition's theme into its tokens, or throws an OmniError: for an
 * id it does not know, or for inline `tokens` (a theme definition carried in
 * the composition's `theme: { id, tokens }`) that are not a valid theme. It
 * gets `inline` only when the composition has it. @omni/themes installs it in
 * the default registry when imported.
 */
export type ThemeResolver = (id: string, inline?: JsonObject) => ThemeTokens;

export type NodeTypeDef = {
  /** Lower case, with optional "." or "-" separated parts, for example "chart.bar". */
  type: string;
  /** The type's own props. The common transform, opacity, visibility, zIndex and blend props are added. */
  props: Record<string, PropDef>;
  /**
   * Prop defaults taken from the active theme. Called once per composition,
   * only when it has a theme, with the theme's tokens; it returns a value for
   * each prop it wants themed. A node's own value for the prop always wins,
   * and a composition with no theme never calls it, so its frames do not
   * change.
   */
  themeDefaults?: (theme: ThemeTokens) => Readonly<Record<string, Json>>;
  /** Draw ops for the node itself; its children are drawn after, on top. */
  emit?: (ctx: EmitContext) => LeafOp | readonly LeafOp[] | null;
  /** A scope effect over the node's content, drawn by the scope drawer registered for its `kind` in the renderer. */
  scope?: (ctx: ScopeContext) => ScopeSpec | null;
  doc?: string;
};

export type NodeType = {
  type: string;
  /** Common props merged with the type's own props. */
  props: Readonly<Record<string, PropDef>>;
  emit: NonNullable<NodeTypeDef['emit']> | undefined;
  def: NodeTypeDef;
  /** URL of the module that registered the type, read from the call stack (best effort, for error messages); undefined for built-in types. */
  origin: string | undefined;
};

const TYPE_NAME = /^[a-z][a-z0-9]*([.-][a-z0-9]+)*$/;

/** This file, skipped when reading which module called into the registry. */
const OWN_URL = import.meta.url;

/**
 * An expression language other than TS. `compile` turns an expression's source
 * into a function of the expression context once, when a composition is
 * prepared; it throws an OmniError (syntax, unknown function) to reject it.
 * @omni/scene installs the safe "omni" language this way.
 */
export type ExprLanguage = {
  /** The `lang` field of expression props, for example "omni". "ts" is reserved. */
  lang: string;
  compile(src: string, path: string): ExprFn;
};

/** The node-type registry: packages add node types (and a layout pass) here without touching core. */
export class NodeTypeRegistry {
  readonly #types = new Map<string, NodeType>();
  readonly #languages = new Map<string, ExprLanguage>();
  #layout: LayoutPass | undefined;
  #layoutOrigin: string | undefined;
  #themes: ThemeResolver | undefined;
  #themesOrigin: string | undefined;

  /** Install an expression language. The same definition again is a no-op. */
  registerExprLanguage(language: ExprLanguage): void {
    if (language.lang === 'ts' || !TYPE_NAME.test(language.lang)) {
      throw new OmniError('OMNI_CORE_BAD_VALUE', `Expression language name "${language.lang}" is not valid.`, {
        hint: 'Use a lower-case name other than "ts", for example "omni".',
      });
    }
    const existing = this.#languages.get(language.lang);
    if (existing !== undefined && existing !== language) {
      throw new OmniError('OMNI_CORE_BAD_VALUE', `Expression language "${language.lang}" is already installed.`, {
        hint: 'Import one copy of the package that provides it, or use createRegistry() for an isolated registry.',
      });
    }
    this.#languages.set(language.lang, language);
  }

  /** The installed expression language with this name, if any. */
  exprLanguage(lang: string): ExprLanguage | undefined {
    return this.#languages.get(lang);
  }

  /** Names of the installed expression languages, "ts" not included. */
  exprLanguages(): string[] {
    return [...this.#languages.keys()].sort();
  }

  /** Install the layout pass that sets laid-out positions and sizes. One per registry; the same pass again is a no-op. */
  setLayoutPass(pass: LayoutPass): void {
    if (this.#layout !== undefined && this.#layout !== pass) {
      throw new OmniError('OMNI_CORE_BAD_VALUE', 'A different layout pass is already installed in this registry.', {
        hint: 'Import one copy of @omni/layout, or use createRegistry() for an isolated registry.',
      });
    }
    if (this.#layout === undefined) this.#layoutOrigin = callerModule(OWN_URL);
    this.#layout = pass;
  }

  /** The installed layout pass, if any. */
  get layoutPass(): LayoutPass | undefined {
    return this.#layout;
  }

  /** URL of the module that installed the layout pass, read from the call stack (best effort, for error messages). */
  get layoutPassOrigin(): string | undefined {
    return this.#layoutOrigin;
  }

  /** Install the resolver that maps a composition's `theme.id` to tokens. One per registry; the same resolver again is a no-op. */
  setThemeResolver(resolver: ThemeResolver): void {
    if (this.#themes !== undefined && this.#themes !== resolver) {
      throw new OmniError('OMNI_CORE_BAD_VALUE', 'A different theme resolver is already installed in this registry.', {
        hint: 'Import one copy of @omni/themes, or use createRegistry() for an isolated registry.',
      });
    }
    if (this.#themes === undefined) this.#themesOrigin = callerModule(OWN_URL);
    this.#themes = resolver;
  }

  /** The installed theme resolver, if any. */
  get themeResolver(): ThemeResolver | undefined {
    return this.#themes;
  }

  /** URL of the module that installed the theme resolver, read from the call stack (best effort, for error messages). */
  get themeResolverOrigin(): string | undefined {
    return this.#themesOrigin;
  }

  register(def: NodeTypeDef): void {
    if (!TYPE_NAME.test(def.type)) {
      throw new OmniError('OMNI_CORE_BAD_VALUE', `Node type name "${def.type}" is not valid.`, {
        hint: 'Use lower case letters and digits, with "." or "-" between parts, for example "chart.bar".',
      });
    }
    const existing = this.#types.get(def.type);
    if (existing !== undefined) {
      if (existing.def === def) return;
      throw new OmniError('OMNI_CORE_DUPLICATE_NODE_TYPE', `Node type "${def.type}" is already registered.`);
    }
    for (const name of Object.keys(def.props)) {
      if (name in COMMON_PROPS) {
        throw new OmniError('OMNI_CORE_BAD_VALUE', `Node type "${def.type}" redefines the common prop "${name}".`, {
          hint: 'Common props (transform, opacity, visible, zIndex, blend) come with every node type; remove it from the type.',
        });
      }
    }
    this.#types.set(def.type, {
      type: def.type,
      props: Object.freeze({ ...COMMON_PROPS, ...def.props }),
      emit: def.emit,
      def,
      // Built-in types come from core itself; reading the stack for them would name whoever made the registry.
      origin: BUILTIN_NODE_TYPES.includes(def) ? undefined : callerModule(OWN_URL),
    });
  }

  get(type: string): NodeType | undefined {
    return this.#types.get(type);
  }

  has(type: string): boolean {
    return this.#types.has(type);
  }

  /** The node type, or OMNI_CORE_UNKNOWN_NODE_TYPE. */
  require(type: string, path?: string): NodeType {
    const found = this.#types.get(type);
    if (found !== undefined) return found;
    throw new OmniError(
      'OMNI_CORE_UNKNOWN_NODE_TYPE',
      `No node type "${type}" is registered.${didYouMean(type, this.#types.keys())}`,
      {
        ...(path === undefined ? {} : { path }),
      },
    );
  }

  types(): string[] {
    return [...this.#types.keys()].sort();
  }
}

/** A new registry holding the built-in node types (group, rect, ellipse, path, image). */
export function createRegistry(): NodeTypeRegistry {
  const registry = new NodeTypeRegistry();
  for (const def of BUILTIN_NODE_TYPES) registry.register(def);
  return registry;
}

/** The registry evaluate() uses unless given another one. */
export const defaultRegistry: NodeTypeRegistry = createRegistry();

/** Register a node type in the default registry. */
export function registerNodeType(def: NodeTypeDef): void {
  defaultRegistry.register(def);
}
