/**
 * A small router: routes are a method and a path pattern whose `:name`
 * segments become params. Unknown paths are 404, a known path with another
 * method is 405 with an Allow header.
 */
import type { StudioConfig } from './config.ts';
import type { Env } from './env.ts';
import { studioError } from './errors.ts';

export type Context = {
  request: Request;
  env: Env;
  exec: ExecutionContext;
  url: URL;
  params: Record<string, string>;
  config: StudioConfig;
  /** Milliseconds since the epoch, read once per request. */
  now: number;
};

export type Handler = (ctx: Context) => Promise<Response> | Response;

type Route = { method: string; parts: string[]; handler: Handler };

export class Router {
  readonly #routes: Route[] = [];

  on(method: string, pattern: string, handler: Handler): this {
    this.#routes.push({ method, parts: pattern.split('/').filter(Boolean), handler });
    return this;
  }

  /** The handler and params for a request, or OMNI_STUDIO_NOT_FOUND / OMNI_STUDIO_METHOD. */
  match(method: string, path: string): { handler: Handler; params: Record<string, string> } {
    const segments = path.split('/').filter(Boolean);
    const allowed: string[] = [];
    for (const route of this.#routes) {
      const params = matchParts(route.parts, segments);
      if (params === null) continue;
      if (route.method === method || (method === 'HEAD' && route.method === 'GET'))
        return { handler: route.handler, params };
      allowed.push(route.method);
    }
    if (allowed.length > 0) {
      throw studioError('OMNI_STUDIO_METHOD', `${method} is not allowed here; use ${allowed.join(' or ')}.`, {
        details: { allow: allowed.join(', ') },
      });
    }
    throw studioError('OMNI_STUDIO_NOT_FOUND', `No route for ${path}.`);
  }
}

function matchParts(parts: string[], segments: string[]): Record<string, string> | null {
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] as string;
    const segment = segments[i] as string;
    if (part.startsWith(':')) {
      let value: string;
      try {
        value = decodeURIComponent(segment);
      } catch {
        return null;
      }
      params[part.slice(1)] = value;
    } else if (part !== segment) return null;
  }
  return params;
}
