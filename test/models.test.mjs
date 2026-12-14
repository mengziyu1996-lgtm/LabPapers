import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { agyModels, codexModels, modelList } from '../models.mjs';

const empty = { codex: [], agy: [], claude: [] };
const codex = JSON.stringify({ models: [
  { slug: 'gpt-5.5', visibility: 'list', base_instructions: 'private metadata' },
  { slug: 'gpt-5.5', visibility: 'list' },
  { slug: 'internal', visibility: 'hide' },
  { slug: 'account@example.org', visibility: 'list' },
  { slug: 'invalid --flags', visibility: 'list' },
  { slug: 'gpt-5.4-mini', visibility: 'list' },
  null,
] });

test('Codex 只保留目录中可见标识，不传递配置、隐藏项和诊断信息', () => {
  assert.deepEqual(codexModels('\uFEFF' + codex), ['gpt-5.5', 'gpt-5.4-mini']);
  assert.deepEqual(codexModels('not logged in'), []);
  assert.deepEqual(codexModels('{"account":"private"}'), []);
});

test('Antigravity 兼容两列、带颜色的输出及旧版名称，并跳过账号和提示行', () => {
  const output = [
    'Available models:', 'User: hidden@example.org', 'C:\\private\\cache',
    '  \x1b[36mgemini-4-neon-xhigh\x1b[0m  Gemini 4 Neon (XHigh)',
    'gemini-4-neon-xhigh  Gemini 4 Neon (XHigh)',
    '* claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
    'Gemini 3.1 Pro (High)', 'Orchestrator (Carbon)',
    'gemini-user@example.org', 'Error: Please sign in to view available models.',
    'unknown message', 'gemini-3.1;echo injected',
  ].join('\r\n');
  assert.deepEqual(agyModels(output), [
    'gemini-4-neon-xhigh', 'claude-sonnet-5-5-medium', 'Gemini 3.1 Pro (High)', 'Orchestrator (Carbon)',
  ]);
});

test('仅执行已安装引擎的目录命令，不向 Claude 发送请求', async () => {
  const calls = [];
  const read = async (file, args) => {
    calls.push([file, ...args]);
    if (file === 'codex') return codex;
    throw new Error('secret diagnostic');
  };
  assert.deepEqual(await modelList({}, read), empty);
  assert.deepEqual(await modelList({ claude: 'claude' }, read), { ...empty, claude: ['sonnet', 'opus', 'haiku'] });
  assert.deepEqual(calls, []);
  assert.deepEqual(await modelList({ codex: 'codex', agy: 'agy' }, read),
    { ...empty, codex: ['gpt-5.5', 'gpt-5.4-mini'] });
  assert.deepEqual(calls, [['codex', 'debug', 'models'], ['agy', 'models']]);
});

test('独立运行仅写入一行 JSON，忽略额外命令行输入', () => {
  const file = fileURLToPath(new URL('../models.mjs', import.meta.url));
  const env = { ...process.env, PAPER_CODEX_BIN: 'missing', PAPER_AGY_BIN: 'missing', PAPER_CLAUDE_BIN: 'missing' };
  const output = spawnSync(process.execPath, [file, 'ignored'], {
    windowsHide: true, shell: false, timeout: 5000, encoding: 'utf8', env,
  });
  assert.equal(output.status, 0);
  assert.equal(output.stdout.replace(/\r\n/g, '\n'), JSON.stringify(empty) + '\n');
  assert.equal(output.stderr, '');
});
