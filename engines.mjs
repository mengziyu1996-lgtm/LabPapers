import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

const windows = process.platform === 'win32';
const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const engines = ['codex', 'agy', 'claude'];
const outputLimit = 8 * 1024 * 1024;

function executable(file) {
  if (!file || !isAbsolute(file) || (windows && !/\.(exe|cmd)$/i.test(file))) return false;
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

// WindowsApps is not generally enumerable. Ask Windows for this user's
// installed package, not a hardcoded (and update-dependent) version.
let desktopPath;
let checkedAt = 0;
function desktopCodex() {
  if (Date.now() - checkedAt < 60_000 && (!desktopPath || executable(desktopPath))) return desktopPath;
  checkedAt = Date.now();
  desktopPath = null;
  try {
    const root = execFileSync(join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoLogo', '-NonInteractive', '-NoProfile', '-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation'
    ], { windowsHide: true, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const file = join(root, 'app', 'resources', 'codex.exe');
    if (isAbsolute(root) && executable(file)) desktopPath = file;
  } catch { /* Optional fallback if the Store app is not on PATH. */ }
  return desktopPath;
}

function locate(name) {
  const override = process.env['PAPER_' + name.toUpperCase() + '_BIN'];
  if (override) return executable(override) ? override : null;
  const dirs = (process.env.PATH || '').split(delimiter).map(dir => dir.replace(/^"|"$/g, ''));
  dirs.push(join(homedir(), '.local', 'bin'));
  if (windows) {
    const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
    dirs.push(join(local, 'agy', 'bin'), join(local, 'Microsoft', 'WindowsApps'),
      join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'npm'));
  }
  for (const dir of new Set(dirs.filter(isAbsolute))) {
    for (const ext of windows ? ['.exe', '.cmd'] : ['']) {
      const file = join(dir, name + ext);
      if (executable(file)) return file;
    }
  }
  return windows && name === 'codex' ? desktopCodex() : null;
}

export function detectEngines() {
  return Object.fromEntries(engines.map(name => [name, locate(name)]));
}

// Model names are one CLI argument, never a command. Allow display names,
// provider paths and context suffixes, but no shell syntax or option tokens.
export function validateModel(value = '', language = 'zh') {
  if (typeof value === 'string' && !/[^\p{L}\p{N} ._:@+\/()\[\]-]/u.test(value)) {
    const model = value.trim().replace(/ +/g, ' ');
    if (!model || (model.length <= 200 && /^[\p{L}\p{N}]/u.test(model) && !/ -/.test(model))) return model;
  }
  throw new Error(language === 'ja'
    ? 'モデル名または ID は、先頭を文字か数字にして 200 文字以内で入力してください。コマンドやオプションは指定できません。'
    : '模型名称或 ID 须以字母、汉字或数字开头，最长 200 个字符，请勿填写命令或选项。');
}

// Only constant arguments may appear here. Paper titles, abstracts and user
// instructions travel on stdin, even for npm's Windows .cmd wrappers.
const flags = {
  codex: ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config',
    '--sandbox', 'read-only', '--color', 'never', '-c', 'web_search=disabled',
    ...['shell_tool', 'apps', 'computer_use', 'hooks', 'plugins', 'image_generation', 'multi_agent']
      .flatMap(name => ['--disable', name]), '-'],
  agy: ['--input-format', 'stream-json', '--output-format', 'stream-json',
    '--disable-slash-commands', '--settings', '../settings.json'],
  claude: ['-p', '--output-format', 'text', '--permission-mode', 'dontAsk',
    '--no-session-persistence', '--disable-slash-commands', '--strict-mcp-config',
    '--setting-sources', '', '--tools', '']
};

function invoke(file, engine, cwd, t, model) {
  const options = { cwd, windowsHide: true, shell: false, stdio: 'pipe' };
  const argv = [...flags[engine]];
  if (model) argv.splice(engine === 'codex' ? argv.length - 1 : argv.length, 0, '--model', model);
  if (!windows || !/\.cmd$/i.test(file)) return spawn(file, argv, options);
  // Keep paths and validated model names out of the command string. cmd expands
  // each variable once inside double quotes, with delayed expansion disabled.
  if (/["\r\n]/.test(file)) throw new Error(t('无效的命令路径', 'CLI の実行ファイルのパスが無効です。'));
  const args = argv.map((arg,i) => argv[i - 1] === '--model' ? '"%PAPER_CLI_MODEL%"' : arg || '""').join(' ');
  return spawn(join(system, 'cmd.exe'), ['/d', '/v:off', '/s', '/c', '""%PAPER_CLI_PATH%" ' + args + '"'], {
    ...options, windowsVerbatimArguments: true, env: { ...process.env, PAPER_CLI_PATH: file, PAPER_CLI_MODEL: model }
  });
}

function stop(child) {
  if (!child.pid || child.exitCode !== null) return;
  // Stopping only cmd.exe can leave its node.exe child running.
  if (windows) spawnSync(join(system, 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'],
    { windowsHide: true, stdio: 'ignore', timeout: 3000 });
  child.kill('SIGKILL');
}

async function cleanup(root, retries = 4) {
  try {
    await rm(root, { force: true, recursive: true, maxRetries: 2 });
  } catch (err) {
    // Windows may retain a handle for a wrapper's child when taskkill is
    // blocked. A cleanup error should not obscure the original timeout.
    if (retries > 0 && ['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(err.code)) {
      setTimeout(() => cleanup(root, retries - 1), 2000 * (5 - retries)).unref();
    }
  }
}

function run(child, engine, input, timeoutMs, t) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, diagnostics = '', failure;
    function abort(message) {
      if (failure) return;
      failure = new Error(engine + ' ' + message);
      stop(child);
      for (const channel of child.stdio) channel?.destroy();
    }
    const timer = setTimeout(() => abort(t('响应超时', 'の応答がタイムアウトしました。')), timeoutMs);
    child.on('error', err => { failure ??= new Error(engine + t(' 启动失败 ', ' の起動に失敗しました。') + err.code); });
    child.stdout.on('data', data => {
      size += data.length;
      if (size > outputLimit) abort(t('输出超出大小限制', 'の出力が上限を超えました。'));
      else chunks.push(data);
    });
    child.stderr.setEncoding('utf8').on('data', data => { diagnostics = (diagnostics + data).slice(-4096); });
    child.stdin.on('error', err => { if (err.code !== 'EPIPE') abort(t('输入失败', 'に入力を送信できませんでした。')); });
    child.on('close', code => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      // Avoid logging stderr, which may contain the prompt or account details.
      if (code !== 0) {
        const detail = /authenticat|login|not logged|sign in|unauthori[sz]ed/i.test(diagnostics)
          ? t('请先在终端中登录', 'ターミナルでログインしてください。')
          : t('请在终端检查登录、额度和 CLI 版本', 'ターミナルでログイン状態、利用上限、CLI のバージョンを確認してください。');
        return reject(new Error(engine + t(' 调用失败 (' + code + ')，', ' の実行に失敗しました（終了コード ' + code + '）。') + detail));
      }
      resolve(Buffer.concat(chunks).toString('utf8').trim());
    });
    child.stdin.end(input, 'utf8');
  });
}

export async function askEngine({ engine, model, prompt, timeoutMs = 240000, language = 'zh' }) {
  const t = (zh, ja) => language === 'ja' ? ja : zh;
  if (!engines.includes(engine)) throw new Error(t('未知的模型引擎', '指定された CLI には対応していません。'));
  const modelName = validateModel(model, language);
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error(t('提示词不能为空', 'プロンプトを入力してください。'));
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
    throw new Error(t('超时时间无效', 'タイムアウトの設定が無効です。'));
  }
  const file = locate(engine);
  if (!file) {
    const key = 'PAPER_' + engine.toUpperCase() + '_BIN';
    throw new Error(t('找不到 ' + engine + '，请安装该 CLI 或指定 ' + key,
      engine + ' が見つかりません。CLI をインストールするか、環境変数 ' + key + ' に実行ファイルの絶対パスを指定してください。'));
  }
  let root;
  try {
    root = await mkdtemp(join(tmpdir(), 'papers-'));
    const cwd = join(root, 'empty');
    await mkdir(cwd);
    let input = prompt;
    if (engine === 'agy') {
      const deny = ['read_file', 'write_file', 'command', 'read_url', 'execute_url', 'download_url', 'mcp'];
      await writeFile(join(root, 'settings.json'), JSON.stringify({
        toolPermission: 'strict', permissions: { deny: deny.map(tool => tool + '(*)') }
      }), { mode: 0o600 });
      input = JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n';
    }
    let answer = await run(invoke(file, engine, cwd, t, modelName), engine, input, timeoutMs, t);
    if (engine === 'agy') {
      let result;
      try {
        for (const line of answer.split(/\r?\n/)) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          if (event.event === 'result') result = event.result;
        }
      } catch { throw new Error(t('agy 输出格式异常，请检查 CLI 版本', 'agy の出力形式が不正です。CLI のバージョンを確認してください。')); }
      if (result?.status !== 'SUCCESS') {
        throw new Error(t('agy 未成功完成请求，请检查登录或额度', 'agy の処理に失敗しました。ログイン状態と利用上限を確認してください。'));
      }
      answer = typeof result.response === 'string' ? result.response.trim() : '';
    }
    if (!answer) throw new Error(engine + t(' 没有返回内容', ' から応答がありませんでした。'));
    return answer;
  } catch (error) {
    if (!error.code) throw error;
    throw new Error(engine + t(' 无法准备或启动 CLI，请检查文件访问权限。', ' の準備または起動に失敗しました。ファイルのアクセス権限を確認してください。') + ' (' + error.code + ')');
  } finally {
    if (root) await cleanup(root);
  }
}
