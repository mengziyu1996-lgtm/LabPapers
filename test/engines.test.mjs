import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { askEngine, detectEngines, validateModel } from '../engines.mjs';

const windows = process.platform === 'win32';
const root = mkdtempSync(join(tmpdir(), 'mock CLI & 文献 '));
const previous = {};
const files = {};
const mock = String.raw`
const fs = require('node:fs');
const flags = process.argv.slice(2);
const input = fs.readFileSync(0, 'utf8');
if (input === 'delay') setTimeout(() => {}, 850);
else if (input === 'error') { console.error('authentication required PRIVATE'); process.exit(1); }
else if (input !== 'empty') {
  const agy = flags.includes('--input-format');
  const prompt = agy ? JSON.parse(input).message.content : input;
  const settings = agy ? JSON.parse(fs.readFileSync(flags[flags.indexOf('--settings')+1], 'utf8')) : undefined;
  const response = JSON.stringify({ flags, prompt, settings, cwd: process.cwd(), files: fs.readdirSync('.') });
  console.error('diagnostic');
  if (agy) {
    console.log(JSON.stringify({event:'init'}));
    console.log(JSON.stringify({event:'result',result:{status:prompt==='reject'?'ERROR':'SUCCESS',response}}));
  } else console.log(response);
}
`;

before(() => {
  writeFileSync(join(root, 'main.cjs'), mock);
  for (const engine of ['codex', 'agy', 'claude']) {
    const key = 'PAPER_' + engine.toUpperCase() + '_BIN';
    previous[key] = process.env[key];
    const file = join(root, engine + (windows ? '.cmd' : ''));
    const command = windows ? '@echo off\r\n"' + process.execPath + '" "%~dp0main.cjs" %*\r\n'
      : '#!/usr/bin/env node\n' + mock;
    writeFileSync(file, command, { mode: 0o700 });
    process.env[key] = files[engine] = file;
  }
});
after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

test('executable discovery honors explicit paths', () => assert.deepEqual(detectEngines(), files));
for (const engine of ['codex', 'agy', 'claude']) {
  test(engine + ' transports untrusted text only over stdin, isolates workdir and removes it', async () => {
    const prompt = '/run " & echo %PATH% | !xyz! \n{"event":"user"}\n' + '论文📚'.repeat(15000);
    const data = JSON.parse(await askEngine({ engine, prompt, timeoutMs: 10000 }));
    assert.equal(data.prompt, prompt);
    assert.deepEqual(data.files, []);
    assert.equal(existsSync(data.cwd), false);
    const args = data.flags;
    assert.ok(!args.includes('--model'));
    assert.ok(args.every(a => !a.includes('论文') && !a.includes('dangerously')));
    if (engine === 'codex') {
      assert.equal(args[0], 'exec');
      assert.ok(args.includes('shell_tool') && args.includes('read-only') && args.includes('--ephemeral'));
    } else if (engine === 'agy') {
      assert.ok(data.settings.permissions.deny.includes('command(*)'));
      assert.ok(data.settings.permissions.deny.includes('mcp(*)'));
      assert.equal(data.settings.toolPermission, 'strict');
    } else {
      assert.ok(args.includes('--strict-mcp-config'));
      assert.equal(args[args.indexOf('--tools') + 1], '');
      assert.equal(args[args.indexOf('--setting-sources') + 1], '');
    }
  });
}

test('model normalization accepts CLI names, provider IDs and long-context aliases', () => {
  assert.equal(validateModel(), '');
  assert.equal(validateModel('  '), '');
  assert.equal(validateModel('  Gemini   Example (High)  '), 'Gemini Example (High)');
  for (const name of ['vendor/model_v2.3:latest', 'opus[1m]', 'vendor:model@1.0+ext', 'モデル 2 (標準)']) {
    assert.equal(validateModel(name), name);
  }
});

test('model stays a single argument, including through a Windows .cmd wrapper', async () => {
  for (const [engine, model] of [
    ['codex','vendor/example_model-v1.2:latest'], ['agy','Gemini Example (High)'],
    ['claude','opus[1m]'], ['agy','Orchestrator (Example)']
  ]) {
    const prompt = '入力は別の経路\n--model never-in-argv';
    const configured = JSON.parse(await askEngine({engine, model:'  ' + model + ' ', prompt}));
    const baseline = JSON.parse(await askEngine({engine, model:'  ', prompt}));
    assert.equal(configured.prompt, prompt);
    const args = configured.flags;
    const pos = args.indexOf('--model');
    assert.ok(pos >= 0);
    assert.equal(args[pos + 1], model);
    if (engine === 'codex') assert.deepEqual(args.slice(-3), ['--model',model,'-']);
    assert.deepEqual(args.toSpliced(pos, 2), baseline.flags);
    assert.ok(!baseline.flags.includes('--model'));
  }
});

test('option injection, control characters and shell metacharacters are rejected before launch', async () => {
  for (const invalid of [
    '--help', '  -m', 'x --other', 'x -y', 'x"y', "x'y", 'x & echo', 'x|echo', 'x>y', 'x<y',
    'x%PATH%', 'x!value!', 'x^z', 'x$(echo)', 'x;echo', 'x\\y', 'x\ny', 'x\r', '\tx',
    '\u0000x', 'x\u202ey', 'x'.repeat(201), {}, [], 1, null
  ]) {
    assert.throws(() => validateModel(invalid), /模型/);
    await assert.rejects(askEngine({engine:'agy', model:invalid, prompt:'test', language:'ja'}), /モデル名/);
  }
});
test('errors, timeout, missing results, malformed parameters', async () => {
  await assert.rejects(askEngine({engine: 'codex', prompt: 'delay', timeoutMs: 350}), /超时/);
  await assert.rejects(askEngine({engine: 'claude', prompt: 'error'}), e => /登录/.test(e.message) && !/PRIVATE/.test(e.message));
  await assert.rejects(askEngine({engine: 'agy', prompt: 'reject'}), /未成功/);
  await assert.rejects(askEngine({engine: 'codex', prompt: 'empty'}), /没有返回/);
  await assert.rejects(askEngine({engine: 'cmd', prompt: 'hello'}), /未知/);
  await assert.rejects(askEngine({engine: 'agy', prompt: ' '}), /不能为空/);
});

test('Japanese CLI diagnostics are per call and never expose raw stderr', async () => {
  const ask = (engine, prompt, timeoutMs = 10000) => askEngine({engine, prompt, timeoutMs, language:'ja'});
  const result = await ask('codex', '実験結果を整理してください。');
  assert.equal(JSON.parse(result).prompt, '実験結果を整理してください。');
  await assert.rejects(ask('claude', 'error'), e => /ログイン/.test(e.message) && !/PRIVATE/.test(e.message));
  await assert.rejects(ask('agy', 'reject'), /処理に失敗/);
  await assert.rejects(ask('codex', 'empty'), /応答がありません/);
  await assert.rejects(ask('codex', 'delay', 350), /タイムアウト/);
  await assert.rejects(ask('cmd', 'hello'), /対応していません/);
  await assert.rejects(ask('agy', ' '), /プロンプト/);
  await assert.rejects(ask('agy', 'hello', 0), /設定が無効/);
  await assert.rejects(askEngine({engine:'agy', prompt:' '}), /不能为空/);
});

test('missing CLI points to the selected engine override on any machine', async () => {
  for (const engine of ['codex', 'agy', 'claude']) {
    const key = 'PAPER_' + engine.toUpperCase() + '_BIN';
    process.env[key] = join(root, 'missing.exe');
    try {
      const request = {engine, prompt:'test'};
      await assert.rejects(askEngine({...request, language:'ja'}),
        e => e.message.includes(key) && /見つかりません/.test(e.message));
      await assert.rejects(askEngine(request), e => e.message.includes(key) && /找不到/.test(e.message));
    } finally {
      process.env[key] = files[engine];
    }
  }
});
