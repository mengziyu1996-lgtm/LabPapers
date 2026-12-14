import { spawn, spawnSync } from 'node:child_process';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { detectEngines } from './engines.mjs';

// 只调用目录命令，不启动对话。完整响应和错误流都不写入日志或文件。
const commands = { codex: ['debug', 'models'], agy: ['models'] };
const windows = process.platform === 'win32';
const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const maxBytes = 8 * 1024 * 1024;

function readCatalog(file, args) {
  return new Promise(resolveOutput => {
    if (!isAbsolute(file) || /["\r\n]/.test(file)) return resolveOutput('');
    const options = { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] };
    // npm 在 Windows 上安装的 .cmd 需要 cmd.exe。路径只通过环境变量传递，
    // 参数均为上面的固定常量，不接收用户填写的模型名、检索词或命令行参数。
    const wrapper = windows && /\.cmd$/i.test(file);
    const child = wrapper
      ? spawn(join(system, 'cmd.exe'), ['/d', '/v:off', '/s', '/c', '""%PAPER_CATALOG_PATH%" ' + args.join(' ') + '"'], {
          ...options, windowsVerbatimArguments: true, env: { ...process.env, PAPER_CATALOG_PATH: file },
        })
      : spawn(file, args, options);
    let size = 0, done = false;
    const chunks = [];
    const timer = setTimeout(abort, 8000);
    function finish(output) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolveOutput(output);
    }
    function abort() {
      if (done) return;
      finish('');
      child.stdout.destroy();
      if (wrapper && child.pid && child.exitCode === null) {
        spawnSync(join(system, 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'],
          { windowsHide: true, stdio: 'ignore', timeout: 1500 });
      }
      child.kill('SIGKILL');
    }
    child.once('error', () => finish(''));
    child.stdout.once('error', abort);
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) abort();
      else chunks.push(chunk);
    });
    child.once('close', code => {
      if (!done) finish(code === 0 ? Buffer.concat(chunks).toString('utf8') : '');
    });
  });
}

const safeId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,95}$/i.test(id);
const unique = values => [...new Set(values)].slice(0, 200);

export function codexModels(output) {
  try {
    const rows = JSON.parse(output.trim()).models;
    return unique(rows.filter(row => row?.visibility === 'list' && safeId(row.slug)).map(row => row.slug));
  } catch { return []; }
}

export function agyModels(output) {
  const ids = [];
  for (const raw of stripVTControlCharacters(output).split(/\r?\n/)) {
    const line = raw.trim().replace(/^[•*✓-]\s+/, '');
    const first = line.split(/\s+/, 1)[0];
    // agy models 优先使用首列 ID，不转发其余列、账号信息或错误消息。
    if (safeId(first) && /^(?:gemini|claude|gpt|gemma|deepseek|qwen|llama|mistral)-[a-z0-9]/i.test(first)
        && /\d|-(?:orchestrator|latest)(?:-|$)/i.test(first)) {
      ids.push(first);
      continue;
    }
    // 部分版本只输出可供 --model 使用的显示名。
    if (/^(?:Gemini \d+(?:\.\d+)? (?:Pro|Neon|Carbon|Hydrogen|Argon|Flash(?: Lite)?)|Claude (?:Sonnet|Opus|Haiku) \d+(?:\.\d+)?|GPT-OSS \d+B)(?: \(?(?:Low|Medium|High|XHigh|Extra High|Max|Thinking)\)?)?$/i.test(line)
        || /^Orchestrator \((?:Neon|Carbon)\)$/.test(line)) ids.push(line);
  }
  return unique(ids);
}

export async function modelList(engines = detectEngines(), read = readCatalog) {
  const result = { codex: [], agy: [], claude: engines.claude ? ['sonnet', 'opus', 'haiku'] : [] };
  await Promise.all(Object.entries(commands).map(async ([engine, args]) => {
    if (!engines[engine]) return;
    try {
      const output = await read(engines[engine], [...args]);
      result[engine] = engine === 'codex' ? codexModels(output) : agyModels(output);
    } catch { /* 未登录或版本不支持时，桌面仍可手填模型。 */ }
  }));
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await modelList().catch(() => ({ codex: [], agy: [], claude: [] }));
  process.stdout.write(JSON.stringify(result) + '\n', 'utf8');
}
