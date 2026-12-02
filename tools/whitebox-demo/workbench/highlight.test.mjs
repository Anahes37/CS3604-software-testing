import test from 'node:test';
import assert from 'node:assert/strict';
import { highlightLines } from './highlight.mjs';

test('offline highlighting preserves text and line numbers across supported languages', () => {
  const examples = [
    ['sample.ts', '/* 多行\n注释 */\nconst value: string = "a\\\"b";\nconst text = `hello\n世界`;\n'],
    ['sample.py', '# 注释\ndef run():\n    text = """多行\n字符串"""\n    return True\n'],
    ['requirements.yaml', 'id: REQ-7.1\ntext: "<script>never execute</script>"\nenabled: true\n'],
    ['sample.json', '{"number": 12, "text": "</script>", "ok": false}'],
    ['sample.html', '<!-- note -->\n<div class="item">中文 &amp;</div>'],
    ['sample.css', '/* note */\n.item { color: #abcdef; width: 12px; }'],
  ];
  for (const [path, source] of examples) {
    const lines = highlightLines(source.replaceAll('\n', '\r\n'), path);
    assert.equal(lines.map(tokens => tokens.map(token => token.text).join('')).join('\n'), source);
    assert.ok(lines.flat().some(token => token.type));
  }
  const tokens = highlightLines('const text = "a\\\"b"; // comment', 'sample.ts').flat();
  assert.equal(tokens.find(token => token.type === 'keyword').text, 'const');
  assert.equal(tokens.find(token => token.type === 'string').text, '"a\\\"b"');
  assert.equal(tokens.find(token => token.type === 'comment').text, '// comment');
  assert.deepEqual(highlightLines('plain <text>\n', 'sample.txt').map(tokens => tokens.map(token => token.text).join('')), ['plain <text>', '']);
});
