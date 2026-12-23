import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const P = require('../lib/protocol.js');
const { OPEN_MODELS, ENGINE_PACKAGES } = require('../lib/catalog.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS', name);
  } catch (err) {
    console.error('  FAIL', name, '\n', err);
    process.exitCode = 1;
  }
}

console.log('Running protocol & catalog unit tests...');

test('normalizeBaseUrl handles trailing slashes, full chat URL and missing protocol', () => {
  assert.equal(P.normalizeBaseUrl('https://api.deepseek.com/'), 'https://api.deepseek.com');
  assert.equal(P.normalizeBaseUrl('https://api.deepseek.com/v1/chat/completions'), 'https://api.deepseek.com/v1');
  assert.equal(P.normalizeBaseUrl('127.0.0.1:11434/v1/'), 'http://127.0.0.1:11434/v1');
  assert.equal(P.chatCompletionsUrl('http://localhost:8080/v1'), 'http://localhost:8080/v1/chat/completions');
  assert.equal(P.modelsUrl('https://api.deepseek.com'), 'https://api.deepseek.com/models');
});

test('isOfficialDeepSeek only matches official domain (not fake lookalikes)', () => {
  assert.equal(P.isOfficialDeepSeek('https://api.deepseek.com'), true);
  assert.equal(P.isOfficialDeepSeek('https://api.deepseek.com.evil.com'), false);
  assert.equal(P.isOfficialDeepSeek('http://127.0.0.1:8080/v1'), false);
});

test('Official DeepSeek request body uses thinking/effort/web tools/title and omits forbidden params', () => {
  const body = P.buildChatRequest({
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    messages: [{ role: 'user', content: '你好' }],
    thinking: true,
    effort: 'max',
    webSearch: true,
    temperature: 1.3,
    titleEnabled: true
  });
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.stream, true);
  assert.deepEqual(body.thinking, { type: 'enabled' });
  assert.equal(body.reasoning_effort, 'max');
  assert.equal(body.temperature, undefined, 'thinking mode should omit temperature');
  assert.equal(body.tools.length, 2);
  assert.equal(body.tools[0].type, 'deepseek_web_search');
  assert.equal(body.tool_choice, undefined, 'must never send tool_choice with server tools');
  assert.equal(body.web_search_options, undefined);
  assert.deepEqual(body.title, { enabled: true });
});

test('Official non-thinking includes temperature and disabled thinking', () => {
  const body = P.buildChatRequest({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', messages: [{ role: 'user', content: 'hi' }], thinking: false, temperature: 0.9, webSearch: true });
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.equal(body.temperature, 0.9);
  assert.equal(body.reasoning_effort, undefined);
});

test('Non-official endpoints never receive DeepSeek private fields and server_tool_calls are stripped from history', () => {
  const messages = [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'hello', server_tool_calls: [{ id: 'x', signature: 'abc' }] },
    { role: 'user', content: 'next' }
  ];
  const body = P.buildChatRequest({ baseUrl: 'http://127.0.0.1:8080/v1', model: 'local-qwen', messages, thinking: true, webSearch: true, titleEnabled: true });
  assert.equal(body.thinking, undefined);
  assert.equal(body.tools, undefined);
  assert.equal(body.title, undefined);
  assert.equal(body.messages[1].server_tool_calls, undefined);
});

test('Official multi-turn history preserves full server_tool_calls (with signature) and never returns reasoning_content', () => {
  const tc = [{ id: 'call_1', type: 'deepseek_read_url', signature: 'sig-xyz' }];
  const messages = [
    { role: 'user', content: '查一下' },
    { role: 'assistant', content: '结果', reasoning: '我的思考过程', server_tool_calls: tc },
    { role: 'user', content: '继续' }
  ];
  const body = P.buildChatRequest({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', messages });
  assert.deepEqual(body.messages[1].server_tool_calls, tc);
  assert.equal(body.messages[1].reasoning_content, undefined);
});

test('Multimodal image content formatted as OpenAI image_url blocks when allowed', () => {
  const msgs = [{ role: 'user', content: '看图说话', images: [{ name: 'a.png', dataUrl: 'data:image/png;base64,AAAA' }], files: [{ name: 'a.txt', content: '文件内容' }] }];
  const body = P.buildChatRequest({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', messages: msgs, allowImages: true });
  const c = body.messages[0].content;
  assert.ok(Array.isArray(c));
  assert.equal(c[0].type, 'text');
  assert.ok(c[0].text.includes('文件内容'));
  assert.equal(c[1].type, 'image_url');
  assert.equal(c[1].image_url.url, 'data:image/png;base64,AAAA');
});

test('ThinkParser handles <think> tags split at every possible character boundary', () => {
  const input = '前言<think>这是思考过程\n第二行</think>正式回答**加粗**';
  for (let cut = 1; cut < input.length; cut++) {
    const p = P.createThinkParser();
    const r1 = p.step(input.slice(0, cut));
    const r2 = p.step(input.slice(cut));
    const f = p.flush();
    assert.equal(r1.reasoning + r2.reasoning + f.reasoning, '这是思考过程\n第二行', `reasoning mismatch at cut=${cut}`);
    assert.equal(r1.content + r2.content + f.content, '前言正式回答**加粗**', `content mismatch at cut=${cut}`);
  }
});

test('deriveTitle and friendlyHttpError behave sensibly', () => {
  assert.equal(P.deriveTitle('  帮我写一个 Python 爬虫脚本，抓取网页数据并保存成表格  ').length <= 24, true);
  assert.ok(P.friendlyHttpError(401, '{"error":{"message":"Invalid API key"}}').includes('401'));
  assert.ok(P.friendlyHttpError(402, '').includes('余额不足'));
});

test('All preset GGUF model entries have verified fields and positive sizes', () => {
  assert.ok(OPEN_MODELS.length >= 6);
  for (const m of OPEN_MODELS) {
    assert.ok(m.id && m.repo.includes('/') && m.fileName.endsWith('.gguf'));
    assert.ok(m.sizeBytes > 100000000);
  }
  assert.ok(ENGINE_PACKAGES['win32-x64-cpu'].url.includes('llama-b13645-bin-win-cpu-x64.zip'));
});

test('Markdown export includes reasoning inside details tag and answer body', () => {
  const md = P.formatMarkdownExport({ title: '测试对话', createdAt: 1700000000000, messages: [{ role: 'user', content: '问' }, { role: 'assistant', content: '答', reasoning: '想', versions: [{ content: '答', reasoning: '想' }], versionIndex: 0 }] });
  assert.ok(md.includes('<summary>深度思考过程</summary>'));
  assert.ok(md.includes('答'));
});

console.log(`\n${passed} tests passed.`);
