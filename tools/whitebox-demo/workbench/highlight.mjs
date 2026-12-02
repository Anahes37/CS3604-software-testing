// Small offline lexical highlighter. Tokens are always rendered with textContent.
// It colors source text only; it neither executes nor rewrites that text.
const quoted = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'`;
const number = String.raw`\b(?:0[xX][\da-fA-F]+|0[bB][01]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?n?)\b`;
const rules = {
  script: [
    ['comment', String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`],
    ['string', quoted + '|`(?:\\\\.|[^`\\\\])*`'],
    ['keyword', String.raw`\b(?:async|await|break|case|catch|class|const|continue|debugger|declare|default|delete|do|else|enum|export|extends|finally|for|from|function|if|implements|import|in|instanceof|interface|let|namespace|new|of|private|protected|public|readonly|return|static|super|switch|throw|try|type|typeof|var|void|while|with|yield|as|satisfies|abstract|keyof|infer)\b`],
    ['literal', String.raw`\b(?:true|false|null|undefined|NaN|Infinity)\b`],
    ['type', String.raw`\b(?:string|number|boolean|unknown|never|any|Promise|Array|Map|Set|Record|Date)\b`],
    ['number', number],
  ],
  python: [
    ['comment', String.raw`#[^\n]*`],
    ['string', String.raw`"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|` + quoted],
    ['keyword', String.raw`\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield|match|case)\b`],
    ['literal', String.raw`\b(?:True|False|None)\b`],
    ['type', String.raw`\b(?:str|int|float|bool|list|dict|set|tuple|self|print|len|range)\b`],
    ['number', number],
  ],
  yaml: [
    ['string', quoted], ['comment', String.raw`#[^\n]*`],
    ['property', String.raw`^[ \t-]*[\w.-]+(?=\s*:)`],
    ['literal', String.raw`\b(?:true|false|null|yes|no)\b`], ['number', number],
  ],
  json: [
    ['property', String.raw`"(?:\\.|[^"\\])*"(?=\s*:)`], ['string', quoted],
    ['literal', String.raw`\b(?:true|false|null)\b`], ['number', number],
  ],
  markup: [
    ['comment', String.raw`<!--[\s\S]*?(?:-->|$)`],
    ['string', quoted], ['keyword', String.raw`<\/?[\w:-]+|\/?>`],
    ['property', String.raw`[\w:-]+(?=\s*=)`], ['literal', String.raw`&[\w#]+;`],
  ],
  css: [
    ['comment', String.raw`\/\*[\s\S]*?(?:\*\/|$)`], ['string', quoted],
    ['property', String.raw`[\w-]+(?=\s*:)`], ['keyword', String.raw`@[\w-]+|![\w-]+`],
    ['number', String.raw`#[\da-fA-F]{3,8}\b|` + number],
  ],
};

export function highlightLines(source, path) {
  const extension = path?.split('.').at(-1)?.toLowerCase();
  const language = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs'].includes(extension) ? 'script'
    : extension === 'py' ? 'python' : ['yaml', 'yml'].includes(extension) ? 'yaml'
    : extension === 'json' ? 'json' : ['html', 'xml', 'svg'].includes(extension) ? 'markup'
    : ['css', 'scss'].includes(extension) ? 'css' : null;
  const text = source.replaceAll('\r\n', '\n');
  const lines = [[]];
  function append(value, type = null) {
    value.split('\n').forEach((part, index) => {
      if (index) lines.push([]);
      if (part) lines.at(-1).push({ text: part, type });
    });
  }
  if (!language) { append(text); return lines; }
  const grammar = rules[language];
  const expression = new RegExp(grammar.map(([type, pattern]) => `(?<${type}>${pattern})`).join('|'), 'gm');
  let offset = 0;
  for (const match of text.matchAll(expression)) {
    append(text.slice(offset, match.index));
    append(match[0], Object.keys(match.groups).find(type => match.groups[type] !== undefined));
    offset = match.index + match[0].length;
  }
  append(text.slice(offset));
  return lines;
}
