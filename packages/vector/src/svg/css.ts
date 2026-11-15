/**
 * Just enough CSS for SVG <style> blocks: rules with simple selectors (a tag,
 * `.class`, `#id`, `tag.class`, comma lists), applied in order of specificity.
 * Combinators, attributes and pseudo selectors are skipped.
 */
import type { XmlNode } from './xml.ts';

export type Rule = { selector: string; specificity: number; order: number; declarations: Record<string, string> };

export function parseCss(text: string): Rule[] {
  const rules: Rule[] = [];
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}@]+)\{([^{}]*)\}/g;
  let order = 0;
  for (let m = re.exec(clean); m !== null; m = re.exec(clean)) {
    const declarations: Record<string, string> = {};
    for (const part of (m[2] as string).split(';')) {
      const i = part.indexOf(':');
      if (i > 0)
        declarations[part.slice(0, i).trim()] = part
          .slice(i + 1)
          .replace(/!important/, '')
          .trim();
    }
    for (const raw of (m[1] as string).split(',')) {
      const selector = raw.trim();
      if (selector === '' || !/^(?:[a-zA-Z][\w-]*)?(?:[.#][\w-]+)*$/.test(selector)) continue;
      const ids = (selector.match(/#/g) ?? []).length;
      const classes = (selector.match(/\./g) ?? []).length;
      const tag = /^[a-zA-Z]/.test(selector) ? 1 : 0;
      rules.push({ selector, specificity: ids * 100 + classes * 10 + tag, order: order++, declarations });
    }
  }
  return rules;
}

function matches(selector: string, el: XmlNode): boolean {
  const tag = /^[a-zA-Z][\w-]*/.exec(selector)?.[0];
  if (tag !== undefined && tag !== el.name) return false;
  const classes = new Set((el.attrs.class ?? '').split(/\s+/).filter((c) => c !== ''));
  for (const m of selector.matchAll(/([.#])([\w-]+)/g)) {
    if (m[1] === '.' ? !classes.has(m[2] as string) : el.attrs.id !== m[2]) return false;
  }
  return true;
}

/** Apply the matching rules to `into`, most specific last. */
export function applyCss(rules: readonly Rule[], el: XmlNode, into: Record<string, string>): void {
  const hits = rules
    .filter((r) => matches(r.selector, el))
    .sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  for (const rule of hits) Object.assign(into, rule.declarations);
}
