/**
 * A small XML reader for SVG documents: elements, attributes, text (for
 * <style>), comments, CDATA, doctype and processing instructions. Namespace
 * prefixes are dropped (`svg:path` is `path`, `xlink:href` is `href`).
 */
import { vectorError } from '../errors.ts';

export type XmlNode = {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Concatenated text directly inside the element. */
  text: string;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x')) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return String.fromCodePoint(Number(body.slice(1)));
    return ENTITIES[body] ?? whole;
  });
}

const local = (name: string): string => {
  const i = name.indexOf(':');
  return i < 0 ? name : name.slice(i + 1);
};

function fail(src: string, at: number, what: string): never {
  const line = src.slice(0, at).split('\n').length;
  throw vectorError('OMNI_VECTOR_BAD_SVG', `The SVG ${what} (line ${line}).`, { details: { position: at } });
}

/** Parse an XML document and return its root element. Throws OMNI_VECTOR_BAD_SVG. */
export function parseXml(src: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    const top = stack[stack.length - 1] as XmlNode;
    if (lt < 0) {
      top.text += decode(src.slice(i));
      break;
    }
    if (lt > i) top.text += decode(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end < 0) fail(src, lt, 'has an unterminated comment');
      i = end + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      if (end < 0) fail(src, lt, 'has an unterminated CDATA section');
      top.text += src.slice(lt + 9, end);
      i = end + 3;
    } else if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      if (end < 0) fail(src, lt, 'has an unterminated processing instruction');
      i = end + 2;
    } else if (src.startsWith('<!', lt)) {
      // A doctype may hold an internal subset in [...].
      let depth = 0;
      let j = lt + 2;
      for (; j < n; j++) {
        const c = src[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      if (j >= n) fail(src, lt, 'has an unterminated declaration');
      i = j + 1;
    } else if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt);
      if (end < 0) fail(src, lt, 'has an unterminated closing tag');
      const name = local(src.slice(lt + 2, end).trim());
      if (stack.length < 2 || (top as XmlNode).name !== name) fail(src, lt, `closes <${name}> that is not open`);
      stack.pop();
      i = end + 1;
    } else {
      // An opening or self-closing tag; attribute values may contain ">".
      let j = lt + 1;
      let quote = '';
      for (; j < n; j++) {
        const c = src[j] as string;
        if (quote !== '') {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
      }
      if (j >= n) fail(src, lt, 'has an unterminated tag');
      const selfClosing = src[j - 1] === '/';
      const body = src.slice(lt + 1, selfClosing ? j - 1 : j);
      const nameEnd = body.search(/[\s/]/);
      const name = local(nameEnd < 0 ? body : body.slice(0, nameEnd));
      if (name === '') fail(src, lt, 'has a tag without a name');
      const attrs: Record<string, string> = {};
      const re = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      const rest = nameEnd < 0 ? '' : body.slice(nameEnd);
      for (let m = re.exec(rest); m !== null; m = re.exec(rest)) {
        const key = m[1] as string;
        if (key === 'xmlns' || key.startsWith('xmlns:')) continue;
        attrs[local(key)] = decode((m[2] ?? m[3]) as string);
      }
      const element: XmlNode = { name, attrs, children: [], text: '' };
      top.children.push(element);
      if (!selfClosing) stack.push(element);
      i = j + 1;
    }
  }
  if (stack.length > 1) fail(src, n, `leaves <${(stack[stack.length - 1] as XmlNode).name}> open`);
  const first = root.children[0];
  if (first === undefined) fail(src, 0, 'has no root element');
  return first;
}
