import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'X-TOOLS-Portable');
const APP_DIR = path.join(OUT_DIR, 'app');
const RUNTIME_DIR = path.join(OUT_DIR, 'runtime');
const DATA_DIR = path.join(OUT_DIR, 'data');
const EXT_SRC_DIR = path.join(ROOT, 'extension');
const EXT_OUT_DIR = path.join(OUT_DIR, 'extension');

// 这些依赖仅供 Vite 前端打包使用，已内联进 app/dist，后端运行时不需要
const FRONTEND_ONLY_DEPS = new Set(['react', 'react-dom', 'echarts', 'lucide-react']);

function moveToRecycleBinIfExists(targetPath) {
  if (!fs.existsSync(targetPath)) return;
  const escaped = targetPath.replace(/'/g, "''");
  const psScript = [
    'Add-Type -AssemblyName Microsoft.VisualBasic',
    `if (Test-Path -LiteralPath '${escaped}') {`,
    `  if ((Get-Item -LiteralPath '${escaped}').PSIsContainer) {`,
    `    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')`,
    '  } else {',
    `    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')`,
    '  }',
    '}',
  ].join('\n');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    stdio: 'pipe',
  });
}

function getDirStats(dirPath) {
  let bytes = 0;
  let files = 0;
  if (!fs.existsSync(dirPath)) return { bytes, files };
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    const entries = fs.readdirSync(cur, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files += 1;
        bytes += fs.statSync(full).size;
      }
    }
  }
  return { bytes, files };
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function toCRLF(text) {
  return text.replace(/\r?\n/g, '\r\n');
}

/**
 * 依据 package-lock.json（lockfileVersion 3）做离线依赖图遍历，
 * 仅提取后端运行所需的生产依赖（跳过 devDependencies 与前端专属依赖）
 */
function resolveBackendPackageKeys(pkgJson, lockJson) {
  const packages = lockJson.packages || {};
  const rootDeps = Object.keys(pkgJson.dependencies || {}).filter((name) => !FRONTEND_ONLY_DEPS.has(name));

  const visited = new Set();
  const queue = [];

  function findResolvedKey(parentKey, depName) {
    const candidates = [];
    if (parentKey) {
      // parentKey 形如 "node_modules/a/node_modules/b"
      const segments = parentKey.split('/node_modules/');
      for (let len = segments.length; len >= 1; len -= 1) {
        const prefix = segments.slice(0, len).join('/node_modules/');
        candidates.push(`${prefix}/node_modules/${depName}`);
      }
    }
    candidates.push(`node_modules/${depName}`);

    for (const key of candidates) {
      if (packages[key] && fs.existsSync(path.join(ROOT, key))) {
        return key;
      }
    }
    // 兜底：即使 lockfile 未登记（极少见），只要磁盘存在也纳入
    for (const key of candidates) {
      if (fs.existsSync(path.join(ROOT, key))) {
        return key;
      }
    }
    return null;
  }

  for (const depName of rootDeps) {
    const resolved = findResolvedKey('', depName);
    if (!resolved) {
      throw new Error(`未在本地 node_modules 找到必需的后端依赖: ${depName}`);
    }
    if (!visited.has(resolved)) {
      visited.add(resolved);
      queue.push(resolved);
    }
  }

  while (queue.length > 0) {
    const currentKey = queue.shift();
    const meta = packages[currentKey] || {};
    const depNames = new Set([
      ...Object.keys(meta.dependencies || {}),
      ...Object.keys(meta.optionalDependencies || {}),
      ...Object.keys(meta.peerDependencies || {}),
    ]);

    // 同步读取该包自身 package.json，避免 lockfile 遗漏动态依赖
    const pkgManifestPath = path.join(ROOT, currentKey, 'package.json');
    if (fs.existsSync(pkgManifestPath)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(pkgManifestPath, 'utf8'));
        for (const d of Object.keys(manifest.dependencies || {})) depNames.add(d);
        for (const d of Object.keys(manifest.optionalDependencies || {})) depNames.add(d);
      } catch {
        // ignore invalid nested manifest
      }
    }

    for (const depName of depNames) {
      if (FRONTEND_ONLY_DEPS.has(depName)) continue;
      const resolved = findResolvedKey(currentKey, depName);
      if (resolved && !visited.has(resolved)) {
        visited.add(resolved);
        queue.push(resolved);
      }
    }
  }

  return [...visited].sort();
}

function copyBackendNodeModules(pkgKeys) {
  let copiedCount = 0;
  for (const pkgKey of pkgKeys) {
    const srcRoot = path.join(ROOT, pkgKey);
    const destRoot = path.join(APP_DIR, pkgKey);
    if (!fs.existsSync(srcRoot)) continue;

    fs.mkdirSync(path.dirname(destRoot), { recursive: true });
    const isOnnxRuntime = pkgKey === 'node_modules/onnxruntime-node' || pkgKey.endsWith('/node_modules/onnxruntime-node');

    fs.cpSync(srcRoot, destRoot, {
      recursive: true,
      dereference: true,
      filter: (srcPath) => {
        if (srcPath === srcRoot) return true;
        const rel = path.relative(srcRoot, srcPath).replace(/\\/g, '/');
        // 嵌套 node_modules 由 BFS 列表按需单独复制，避免混入未引用的包
        if (rel === 'node_modules' || rel.startsWith('node_modules/')) {
          return false;
        }
        // 精简 onnxruntime-node 非 Windows x64 平台的二进制（节省 ~228 MB）
        if (isOnnxRuntime) {
          if (
            rel === 'bin/napi-v6/darwin' ||
            rel.startsWith('bin/napi-v6/darwin/') ||
            rel === 'bin/napi-v6/linux' ||
            rel.startsWith('bin/napi-v6/linux/') ||
            rel === 'bin/napi-v6/win32/arm64' ||
            rel.startsWith('bin/napi-v6/win32/arm64/')
          ) {
            return false;
          }
        }
        return true;
      },
    });
    copiedCount += 1;
  }
  return copiedCount;
}

function writeLaunchers() {
  // 1. 双击启动器（纯 ASCII + CRLF，完全兼容中文路径、空格路径和任意 Windows 代码页）
  const startBat = toCRLF(`@echo off
setlocal EnableExtensions
title X-TOOLS Personal Recruiting Workstation (Portable)

set "BASE_DIR=%~dp0"
if "%BASE_DIR:~-1%"=="\\" set "BASE_DIR=%BASE_DIR:~0,-1%"

set "HOST=127.0.0.1"
set "PORT=3100"
set "NODE_ENV=production"
set "NODE_OPTIONS="
set "NODE_EXE=%BASE_DIR%\\runtime\\node.exe"
set "APP_DIR=%BASE_DIR%\\app"
set "ENTRY_JS=%APP_DIR%\\dist-server\\server\\index.js"
set "XTOOLS_DATA_DIR=%BASE_DIR%\\data"
set "XTOOLS_DIST_DIR=%APP_DIR%\\dist"
set "XTOOLS_EXTENSION_DIR=%BASE_DIR%\\extension"
set "XTOOLS_WRITE_PID=1"
set "PATH=%BASE_DIR%\\runtime;%PATH%"

if not exist "%NODE_EXE%" (
  echo [ERROR] Embedded Node.js runtime not found:
  echo         %NODE_EXE%
  pause
  exit /b 1
)

if not exist "%ENTRY_JS%" (
  echo [ERROR] Compiled backend entry not found:
  echo         %ENTRY_JS%
  pause
  exit /b 1
)

echo ========================================================
echo   X-TOOLS Personal Recruiting Workstation (Portable)
echo   URL : http://127.0.0.1:%PORT%
echo   Data: %XTOOLS_DATA_DIR%
echo ========================================================

"%NODE_EXE%" -e "fetch('http://127.0.0.1:%PORT%/api/health').then(function(r){process.exit(r.ok?0:1)}).catch(function(){process.exit(1)})" >nul 2>nul
if %errorlevel%==0 (
  echo [INFO] X-TOOLS is already running on port %PORT%.
  echo [INFO] Opening browser...
  start "" "http://127.0.0.1:%PORT%"
  exit /b 0
)

echo [INFO] Starting local server (keep this window open while using)...
echo [INFO] To run without this window, use Start-X-TOOLS-Silent.vbs
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:%PORT%"

cd /d "%APP_DIR%"
"%NODE_EXE%" "%ENTRY_JS%"
set "EXIT_CODE=%errorlevel%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] Server exited with code %EXIT_CODE%.
  echo [TIP] If port %PORT% is occupied by another program, edit PORT=3100 in Start-X-TOOLS.bat.
  pause
)
endlocal
`);

  // 2. 静默无黑窗启动器（VBScript 原生支持 Unicode 中文路径）
  const silentVbs = toCRLF(`Option Explicit
Dim fso, shell, baseDir, nodeExe, appDir, entryJs, port, url, env, http, i, ready

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = baseDir & "\\runtime\\node.exe"
appDir = baseDir & "\\app"
entryJs = appDir & "\\dist-server\\server\\index.js"
port = "3100"
url = "http://127.0.0.1:" & port

If Not fso.FileExists(nodeExe) Then
  MsgBox "Missing embedded runtime: " & nodeExe, 16, "X-TOOLS"
  WScript.Quit 1
End If

If Not fso.FileExists(entryJs) Then
  MsgBox "Missing app entry: " & entryJs, 16, "X-TOOLS"
  WScript.Quit 1
End If

Function IsHealthy(checkUrl)
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  If Err.Number <> 0 Then
    Err.Clear
    Set http = CreateObject("MSXML2.XMLHTTP")
  End If
  http.open "GET", checkUrl, False
  http.send
  If Err.Number = 0 And http.status = 200 Then
    IsHealthy = True
  Else
    IsHealthy = False
  End If
  Err.Clear
  On Error GoTo 0
End Function

If IsHealthy(url & "/api/health") Then
  shell.Run url, 1, False
  WScript.Quit 0
End If

Set env = shell.Environment("Process")
env("HOST") = "127.0.0.1"
env("PORT") = port
env("NODE_ENV") = "production"
env("NODE_OPTIONS") = ""
env("XTOOLS_DATA_DIR") = baseDir & "\\data"
env("XTOOLS_DIST_DIR") = appDir & "\\dist"
env("XTOOLS_EXTENSION_DIR") = baseDir & "\\extension"
env("XTOOLS_WRITE_PID") = "1"
env("PATH") = baseDir & "\\runtime;" & env("PATH")

shell.CurrentDirectory = appDir
shell.Run """" & nodeExe & """ """ & entryJs & """", 0, False

ready = False
For i = 1 To 25
  WScript.Sleep 400
  If IsHealthy(url & "/api/health") Then
    ready = True
    Exit For
  End If
Next

shell.Run url, 1, False
`);

  // 3. 安全停止器（仅停止当前便携版进程，不误杀系统上其他 node.exe）
  const stopBat = toCRLF(`@echo off
setlocal EnableExtensions
title Stop X-TOOLS Portable

set "BASE_DIR=%~dp0"
if "%BASE_DIR:~-1%"=="\\" set "BASE_DIR=%BASE_DIR:~0,-1%"
set "PID_FILE=%BASE_DIR%\\data\\.xtools.pid"
set "STOPPED=0"

if exist "%PID_FILE%" (
  set /p XTOOLS_PID=<"%PID_FILE%"
  if defined XTOOLS_PID (
    echo [INFO] Stopping X-TOOLS process PID %XTOOLS_PID%...
    taskkill /FI "IMAGENAME eq node.exe" /PID %XTOOLS_PID% /T /F >nul 2>nul
    if %errorlevel%==0 set "STOPPED=1"
  )
)

if "%STOPPED%"=="0" (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*dist-server*index.js*' -and $_.CommandLine -like ('*' + $env:BASE_DIR + '*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Output ('Stopped PID ' + $_.ProcessId) }"
)

echo [OK] X-TOOLS Portable has been stopped.
timeout /t 2 /nobreak >nul
endlocal
`);

  // 4. 中文使用说明（UTF-8 with BOM + CRLF，Windows 记事本打开无乱码）
  const readmeTxt =
    '\uFEFF' +
    toCRLF(`============================================================
  X-TOOLS 个人招聘工作站（Windows 64位 独立免安装绿色版）
============================================================

【核心特点】
1. 零环境依赖：已内置官方签名 Node.js v24 运行时、微软 VC++ 运行库 DLL
   与离线中文 PaddleOCR 模型；任意 64 位 Windows 10 (1809+) / Windows 11
   电脑无需安装 Node.js、Python 或 VC++ 运行库，也不需要管理员权限，解压即用。
2. 免防火墙弹窗：默认仅绑定本机 127.0.0.1，不会触发 Windows 防火墙权限提示。
3. 全功能完整：支持 PDF / Word / 图片离线 OCR 解析、10维岗位打分、
   自定义招聘看板、本地简历库、Excel 批量导入导出、快照回滚与多设备同步。
4. 数据独立安全：所有简历、数据库和自动备份均保存在本目录的 data 文件夹中。

【使用步骤】
1. 将整个 X-TOOLS-Portable 文件夹复制到公司电脑任意位置（如 D:\\X-TOOLS-Portable）。
2. 启动工作站（二选一）：
   - 推荐首次使用：双击 Start-X-TOOLS.bat（带黑色日志窗口，会自动弹出浏览器）
   - 日常静默使用：双击 Start-X-TOOLS-Silent.vbs（无黑框后台运行，自动打开浏览器）
3. 浏览器访问地址：http://127.0.0.1:3100
4. 关闭工作站：
   - 如果用 Start-X-TOOLS.bat 启动，直接关闭黑框窗口即可；
   - 如果用静默版启动，双击 Stop-X-TOOLS.bat 即可安全停止后台服务。

【如何把家里的历史数据迁到公司电脑？】
方式一（推荐，最安全）：
  1) 在家里电脑打开工作站 -> 左侧「模型/对标/同步」-> 点击「导出全量同步包 (.zip)」；
  2) 把导出的 .zip 复制到公司电脑；
  3) 在公司电脑打开工作站 -> 左侧「模型/对标/同步」->「导入同步包恢复」。

方式二（直接拷贝目录）：
  直接将原电脑的 data 文件夹内容，复制到本目录的 data\\ 文件夹下（操作前请先关闭工作站）。

【常见问题】
Q1：首次图片 OCR 解析为什么需要 2~5 秒？
  首次识别图片时会加载本地 PaddleOCR ONNX 模型到内存，后续识别会明显加快。

Q2：如果 3100 端口被公司电脑其他软件占用了怎么办？
  用记事本打开 Start-X-TOOLS.bat，把第 7 行的 set "PORT=3100" 改成 3108 等其他端口即可。

Q3：以后代码升级后，如何重新打包绿色版？
  在开发电脑项目根目录运行：npm.cmd run pack:portable
  重新打包时会自动保留 X-TOOLS-Portable\\data 中的已有数据。
`);

  fs.writeFileSync(path.join(OUT_DIR, 'Start-X-TOOLS.bat'), startBat, 'ascii');
  fs.writeFileSync(path.join(OUT_DIR, 'Start-X-TOOLS-Silent.vbs'), silentVbs, 'ascii');
  fs.writeFileSync(path.join(OUT_DIR, 'Stop-X-TOOLS.bat'), stopBat, 'ascii');
  fs.writeFileSync(path.join(OUT_DIR, 'README-使用说明.txt'), readmeTxt, 'utf8');
}

async function maybeCreateZip() {
  if (!process.argv.includes('--zip')) return null;
  const { default: archiver } = await import('archiver');
  const releaseDir = path.join(ROOT, 'release');
  fs.mkdirSync(releaseDir, { recursive: true });
  const zipPath = path.join(releaseDir, 'X-TOOLS-Portable-win-x64.zip');

  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);
    // 安全隔离：压缩分发包绝不包含本机 data/ 中的数据库、简历原件或快照，仅写入空 data/ 目录
    archive.directory(OUT_DIR, 'X-TOOLS-Portable', (entry) => {
      const norm = String(entry.name || '').replace(/\\/g, '/');
      if (norm === 'data' || norm.startsWith('data/')) return false;
      return entry;
    });
    archive.append('', { name: 'X-TOOLS-Portable/data/' });
    archive.finalize();
  });

  return zipPath;
}

async function main() {
  const startTime = Date.now();
  console.log('🚀 开始打包 X-TOOLS Windows x64 独立绿色版...\n');

  const distSrc = path.join(ROOT, 'dist');
  const distServerSrc = path.join(ROOT, 'dist-server');
  if (!fs.existsSync(path.join(distSrc, 'index.html'))) {
    throw new Error('缺少前端构建产物 dist/index.html，请先执行 npm run build');
  }
  if (!fs.existsSync(path.join(distServerSrc, 'server', 'index.js'))) {
    throw new Error('缺少后端编译产物 dist-server/server/index.js，请先执行 npm run build:server');
  }

  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lockJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));

  // 1. 准备输出目录（若存在旧版代码目录则移入回收站重建，始终保留 data 目录！）
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const sub of [APP_DIR, RUNTIME_DIR, EXT_OUT_DIR]) {
    if (fs.existsSync(sub)) {
      console.log(`♻️  将旧版产物移入回收站: ${path.relative(ROOT, sub)}`);
      moveToRecycleBinIfExists(sub);
    }
  }
  fs.mkdirSync(APP_DIR, { recursive: true });
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });

  // 2. 复制当前官方签名 Node.js 运行时
  const nodeSrc = process.execPath;
  const nodeDest = path.join(RUNTIME_DIR, 'node.exe');
  console.log(`📦 内嵌 Node.js 运行时 (${process.version}) -> runtime/node.exe`);
  fs.copyFileSync(nodeSrc, nodeDest);

  // 3. 复制前后端构建产物
  console.log('📦 复制前端静态产物 -> app/dist');
  fs.cpSync(distSrc, path.join(APP_DIR, 'dist'), { recursive: true });

  console.log('📦 复制后端编译产物 -> app/dist-server');
  fs.cpSync(distServerSrc, path.join(APP_DIR, 'dist-server'), { recursive: true });

  // 4. 写入精简版 app/package.json
  const backendDeps = {};
  for (const [k, v] of Object.entries(pkgJson.dependencies || {})) {
    if (!FRONTEND_ONLY_DEPS.has(k)) backendDeps[k] = v;
  }
  const portablePkg = {
    name: pkgJson.name,
    version: pkgJson.version,
    private: true,
    type: 'module',
    main: 'dist-server/server/index.js',
    dependencies: backendDeps,
  };
  fs.writeFileSync(path.join(APP_DIR, 'package.json'), JSON.stringify(portablePkg, null, 2) + '\n', 'utf8');

  // 5. 复制精简后的 Windows x64 后端生产依赖
  console.log('🔍 解析后端生产依赖树（剔除 devDependencies 与前端打包专属依赖）...');
  const pkgKeys = resolveBackendPackageKeys(pkgJson, lockJson);
  console.log(`📦 复制 ${pkgKeys.length} 个后端生产依赖包（同步剔除非 Win-x64 原生二进制）...`);
  const copiedCount = copyBackendNodeModules(pkgKeys);

  // 5.5 内嵌微软 VC++ 2015-2022 运行库 DLL（确保纯净 Win10/11 裸机运行离线 OCR 不缺 DLL）
  const sys32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const msvcDlls = [
    'msvcp140.dll',
    'msvcp140_1.dll',
    'msvcp140_atomic_wait.dll',
    'vcruntime140.dll',
    'vcruntime140_1.dll',
  ];
  const ortWinDir = path.join(APP_DIR, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64');
  let bundledDlls = 0;
  for (const dll of msvcDlls) {
    const srcDll = path.join(sys32, dll);
    if (fs.existsSync(srcDll)) {
      fs.copyFileSync(srcDll, path.join(RUNTIME_DIR, dll));
      if (fs.existsSync(ortWinDir)) {
        fs.copyFileSync(srcDll, path.join(ortWinDir, dll));
      }
      bundledDlls += 1;
    }
  }
  console.log(`📦 内嵌微软 VC++ 运行库 DLL (${bundledDlls}/${msvcDlls.length} 个) -> runtime/ 与 onnxruntime-node/`);

  // 6. 复制可选浏览器扩展目录与 Word 使用说明书（如果存在）
  if (fs.existsSync(EXT_SRC_DIR)) {
    console.log('📦 复制配套浏览器扩展 -> extension/');
    fs.cpSync(EXT_SRC_DIR, EXT_OUT_DIR, { recursive: true });
  }
  const manualSrc = path.join(ROOT, 'X-TOOLS个人招聘工作站使用说明.docx');
  if (fs.existsSync(manualSrc)) {
    console.log('📦 复制 Word 使用说明书 -> X-TOOLS个人招聘工作站使用说明.docx');
    fs.copyFileSync(manualSrc, path.join(OUT_DIR, 'X-TOOLS个人招聘工作站使用说明.docx'));
  }

  // 7. 生成启动器与说明文档
  console.log('📝 生成一键启动器（有窗口/静默/停止）与中文说明文档...');
  writeLaunchers();

  // 8. 统计体积明细
  const runtimeStats = getDirStats(RUNTIME_DIR);
  const distStats = getDirStats(path.join(APP_DIR, 'dist'));
  const serverStats = getDirStats(path.join(APP_DIR, 'dist-server'));
  const nmStats = getDirStats(path.join(APP_DIR, 'node_modules'));
  const totalStats = getDirStats(OUT_DIR);

  const zipPath = await maybeCreateZip();
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log('\n✅ 独立绿色版打包完成！');
  console.log(`📁 输出目录: ${OUT_DIR}`);
  console.log(`⏱️  耗时: ${elapsed}s`);
  console.log('📊 体积构成:');
  console.log(`   - runtime/node.exe  : ${formatMB(runtimeStats.bytes)}`);
  console.log(`   - app/dist          : ${formatMB(distStats.bytes)} (${distStats.files} files)`);
  console.log(`   - app/dist-server   : ${formatMB(serverStats.bytes)} (${serverStats.files} files)`);
  console.log(`   - app/node_modules  : ${formatMB(nmStats.bytes)} (${copiedCount} pkgs, ${nmStats.files} files)`);
  console.log(`   - 合计总大小        : ${formatMB(totalStats.bytes)} (${totalStats.files} files)`);
  if (zipPath) {
    const zipBytes = fs.statSync(zipPath).size;
    console.log(`🗜️  压缩包已生成      : ${zipPath} (${formatMB(zipBytes)})`);
  }
}

main().catch((err) => {
  console.error('❌ 便携版打包失败:', err);
  process.exit(1);
});
