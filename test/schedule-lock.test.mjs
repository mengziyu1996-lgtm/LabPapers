import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { run } from '../main.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), '文献计划锁-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.writeFileSync(join(root, 'settings.json'), '{"language":"zh"}');
  const file = join(root, 'run.lock');
  const read = () => fs.readFileSync(file, 'utf8');
  const start = (onSearch = () => {}) => run({
    root, daily:true, now:new Date(2026, 4, 4, 12), log() {}, makeAI() {},
    async fetchPapers() {
      onSearch();
      throw Error('模拟断网');
    }
  });
  return {file, read, start};
}

test('已退出进程的新版锁立即回收，失败重试分配新的唯一标识', async t => {
  const {file, read, start} = fixture(t);
  const child = spawnSync(process.execPath, ['-e', ''], {windowsHide:true});
  assert.equal(child.status, 0);
  fs.writeFileSync(file, JSON.stringify({pid:child.pid, token:'interrupted'}));
  const tokens = new Set();
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(start(() => {
      const owner = JSON.parse(read());
      assert.equal(owner.pid, process.pid);
      assert.ok(owner.token && owner.token !== 'interrupted');
      tokens.add(owner.token);
    }), /模拟断网/);
    assert.equal(fs.existsSync(file), false);
  }
  assert.equal(tokens.size, 2);
});

test('运行时间超过半小时的活动锁不被清除，包括旧版纯数字锁', async t => {
  const {file, read, start} = fixture(t);
  const old = new Date(Date.now() - 3600000);
  for (const content of [String(process.pid), JSON.stringify({pid:process.pid, token:'active'})]) {
    fs.writeFileSync(file, content);
    fs.utimesSync(file, old, old);
    await assert.rejects(start(), /已有任务/);
    assert.equal(read(), content);
  }
});

test('退出时只释放自己的锁，同 PID 后继任务的锁必须保留', async t => {
  const {file, read, start} = fixture(t);
  const successor = JSON.stringify({pid:process.pid, token:'next-owner'});
  await assert.rejects(start(() => fs.writeFileSync(file, successor)), /模拟断网/);
  assert.equal(read(), successor);
});

test('外部已清理锁时，保留原始错误', async t => {
  const {file, start} = fixture(t);
  await assert.rejects(start(() => fs.unlinkSync(file)), /模拟断网/);
  assert.equal(fs.existsSync(file), false);
});
