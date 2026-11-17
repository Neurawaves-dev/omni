// The part of markdown-it 14 (MIT) that the docs site uses. The package ships no types.
declare module 'markdown-it' {
  export interface Token {
    type: string;
    tag: string;
    nesting: number;
    content: string;
    level: number;
    attrs: [string, string][] | null;
    children: Token[] | null;
    attrGet(name: string): string | null;
    attrSet(name: string, value: string): void;
  }

  export interface Options {
    html?: boolean;
    linkify?: boolean;
    typographer?: boolean;
  }

  export default class MarkdownIt {
    constructor(options?: Options);
    options: Options;
    renderer: {
      rules: Record<string, unknown>;
      render(tokens: Token[], options: Options, env: unknown): string;
    };
    parse(src: string, env: unknown): Token[];
  }
}
