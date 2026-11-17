/**
 * Renders what TypeDoc (Apache-2.0) read from TSDoc comments as compact
 * markdown: one section per export, a signature, and the comment, with no
 * source links and no repeated type pages. An agent that asks for a package's
 * API gets a page it can skim in one read.
 */
import {
  Comment,
  type CommentDisplayPart,
  type DeclarationReflection,
  type ParameterReflection,
  type ProjectReflection,
  ReflectionKind,
  type SignatureReflection,
} from 'typedoc';

const MAX_TYPE = 500;

type Member = DeclarationReflection;

const text = (parts: CommentDisplayPart[] | undefined): string =>
  parts === undefined ? '' : Comment.combineDisplayParts(parts).trim();

/** The first paragraph, on one line. */
const firstParagraph = (parts: CommentDisplayPart[] | undefined): string =>
  text(parts)
    .split(/\n\s*\n/)[0]
    ?.replace(/\s*\n\s*/g, ' ')
    .trim() ?? '';

const clip = (s: string, max = MAX_TYPE): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

const typeParams = (r: { typeParameters?: { name: string; type?: { toString(): string } }[] }): string =>
  r.typeParameters === undefined || r.typeParameters.length === 0
    ? ''
    : `<${r.typeParameters.map((t) => (t.type === undefined ? t.name : `${t.name} extends ${t.type.toString()}`)).join(', ')}>`;

const param = (p: ParameterReflection): string =>
  `${p.flags.isRest ? '...' : ''}${p.name}${p.flags.isOptional ? '?' : ''}: ${clip(p.type?.toString() ?? 'unknown', 200)}${p.defaultValue === undefined ? '' : ` = ${clip(p.defaultValue, 60)}`}`;

/** `name<T>(a: A, b?: B): R`. */
function signature(name: string, s: SignatureReflection, keyword = ''): string {
  const params = (s.parameters ?? []).map(param).join(', ');
  const returns = s.kind === ReflectionKind.ConstructorSignature ? '' : `: ${clip(s.type?.toString() ?? 'void')}`;
  return `${keyword}${name}${typeParams(s)}(${params})${returns}`;
}

function block(code: string): string {
  return `\`\`\`ts\n${code}\n\`\`\``;
}

function tags(comment: Comment | undefined): string[] {
  const lines: string[] = [];
  for (const tag of comment?.blockTags ?? []) {
    const body = text(tag.content);
    if (body === '') continue;
    if (tag.tag === '@returns') lines.push(`Returns: ${body.replace(/\s*\n\s*/g, ' ')}`);
    else if (tag.tag === '@throws') lines.push(`Throws: ${body.replace(/\s*\n\s*/g, ' ')}`);
    else if (tag.tag === '@deprecated') lines.push(`Deprecated: ${body.replace(/\s*\n\s*/g, ' ')}`);
    else if (tag.tag === '@example') lines.push(`Example:\n\n${body}`);
  }
  return lines;
}

function paramNotes(s: SignatureReflection): string[] {
  return (s.parameters ?? [])
    .map((p) => [p.name, firstParagraph(p.comment?.summary)] as const)
    .filter(([, note]) => note !== '')
    .map(([name, note]) => `- \`${name}\`: ${note}`);
}

function renderFunction(d: Member): string[] {
  const sigs = d.signatures ?? [];
  const out = [`### ${d.name}`, '', block(sigs.map((s) => signature(d.name, s, 'function ')).join('\n'))];
  const first = sigs.find((s) => text(s.comment?.summary) !== '') ?? sigs[0];
  if (first !== undefined) {
    const summary = text(first.comment?.summary);
    if (summary !== '') out.push('', summary);
    const notes = paramNotes(first);
    if (notes.length > 0) out.push('', ...notes);
    const extra = tags(first.comment);
    if (extra.length > 0) out.push('', ...extra.flatMap((l, i) => (i === 0 ? [l] : ['', l])));
  }
  return out;
}

const bullet = (name: string, code: string, note: string): string =>
  `- \`${name}\`${code === '' ? '' : `: \`${code}\``}${note === '' ? '' : ` ${note}`}`;

function memberLines(d: Member): string[] {
  const lines: string[] = [];
  for (const c of [...(d.children ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
    if (c.flags.isPrivate || c.flags.isProtected || c.name.startsWith('#')) continue;
    const note = firstParagraph(c.comment?.summary ?? c.signatures?.[0]?.comment?.summary);
    if (c.signatures !== undefined && c.signatures.length > 0) {
      const sig = signature(c.name, c.signatures[0] as SignatureReflection);
      lines.push(bullet(c.name, sig, note));
    } else {
      const optional = c.flags.isOptional ? '?' : '';
      const readonly = c.flags.isReadonly ? 'readonly ' : '';
      lines.push(
        bullet(c.name, `${readonly}${c.name}${optional}: ${clip(c.type?.toString() ?? 'unknown', 200)}`, note),
      );
    }
  }
  return lines;
}

function renderClass(d: Member): string[] {
  const ext = d.extendedTypes?.map((t) => t.toString()).join(', ');
  const impl = d.implementedTypes?.map((t) => t.toString()).join(', ');
  const head = `class ${d.name}${typeParams(d)}${ext === undefined || ext === '' ? '' : ` extends ${ext}`}${impl === undefined || impl === '' ? '' : ` implements ${impl}`}`;
  const ctors = (d.children ?? [])
    .filter((c) => c.kind === ReflectionKind.Constructor)
    .flatMap((c) => c.signatures ?? [])
    .map((s) => signature('new', s, '  '));
  const out = [`### ${d.name}`, '', block([head, ...ctors].join('\n'))];
  const summary = text(d.comment?.summary);
  if (summary !== '') out.push('', summary);
  const rest = { ...d, children: (d.children ?? []).filter((c) => c.kind !== ReflectionKind.Constructor) } as Member;
  const lines = memberLines(rest);
  if (lines.length > 0) out.push('', ...lines);
  return out;
}

function renderInterface(d: Member): string[] {
  const ext = d.extendedTypes?.map((t) => t.toString()).join(', ');
  const out = [
    `### ${d.name}`,
    '',
    block(`interface ${d.name}${typeParams(d)}${ext === undefined || ext === '' ? '' : ` extends ${ext}`}`),
  ];
  const summary = text(d.comment?.summary);
  if (summary !== '') out.push('', summary);
  const lines = memberLines(d);
  if (lines.length > 0) out.push('', ...lines);
  return out;
}

function renderTypeAlias(d: Member): string[] {
  const t = d.type;
  // TypeDoc keeps the properties of `type X = { ... }` on the alias itself, or on a reflection type.
  const literal =
    (d.children?.length ?? 0) > 0
      ? d
      : t?.type === 'reflection' && (t.declaration.children?.length ?? 0) > 0
        ? t.declaration
        : undefined;
  const body = literal === undefined ? clip(t?.toString() ?? 'unknown') : '{ ... }';
  const out = [`### ${d.name}`, '', block(`type ${d.name}${typeParams(d)} = ${body}`)];
  const summary = text(d.comment?.summary);
  if (summary !== '') out.push('', summary);
  const lines = literal === undefined ? [] : memberLines(literal);
  if (lines.length > 0) out.push('', ...lines);
  return out;
}

function renderVariable(d: Member): string[] {
  const out = [`### ${d.name}`, '', block(`const ${d.name}: ${clip(d.type?.toString() ?? 'unknown', 300)}`)];
  const summary = text(d.comment?.summary);
  if (summary !== '') out.push('', summary);
  return out;
}

function renderEnum(d: Member): string[] {
  const out = [`### ${d.name}`];
  const summary = text(d.comment?.summary);
  if (summary !== '') out.push('', summary);
  const members = (d.children ?? []).map((c) => bullet(c.name, '', firstParagraph(c.comment?.summary)));
  if (members.length > 0) out.push('', ...members);
  return out;
}

const SECTIONS: { title: string; kinds: ReflectionKind[]; render: (d: Member) => string[] }[] = [
  { title: 'Functions', kinds: [ReflectionKind.Function], render: renderFunction },
  { title: 'Classes', kinds: [ReflectionKind.Class], render: renderClass },
  { title: 'Interfaces', kinds: [ReflectionKind.Interface], render: renderInterface },
  { title: 'Types', kinds: [ReflectionKind.TypeAlias], render: renderTypeAlias },
  { title: 'Constants', kinds: [ReflectionKind.Variable], render: renderVariable },
  { title: 'Enums', kinds: [ReflectionKind.Enum], render: renderEnum },
];

/** The exports of one entry point as markdown sections. `importPath` is what a user writes after `from`. */
export function renderEntry(project: ProjectReflection, importPath: string): string {
  const exports = (project.children ?? []).map((c) => {
    const target = c.isReference() ? c.tryGetTargetReflection() : undefined;
    return (target ?? c) as Member;
  });
  const out = [`## \`${importPath}\``];
  for (const section of SECTIONS) {
    const members = exports
      .filter((d) => section.kinds.includes(d.kind))
      .sort((a, b) => a.name.localeCompare(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (members.length === 0) continue;
    out.push('', `### ${section.title}`);
    for (const d of members) {
      out.push('', ...section.render(d).map((line) => (line.startsWith('### ') ? `#${line}` : line)));
    }
  }
  return `${out.join('\n')}\n`;
}
