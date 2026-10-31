const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const fs = require('node:fs');

const execFileAsync = promisify(execFile);
let documentsPromise;
function readWindowsDocuments() {
  // Windows permits Documents to move to another drive; USERPROFILE does not follow it.
  if (!documentsPromise) {
    const powershell = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    documentsPromise = execFileAsync(powershell, ['-NoProfile', '-NonInteractive', '-Command', '[Environment]::GetFolderPath(\'MyDocuments\')'], { windowsHide: true, timeout: 5000, encoding: 'utf8' })
      .then(({ stdout }) => stdout.trim()).catch(() => '');
  }
  return documentsPromise;
}

async function resolvePythonExecutable({ env = process.env, platform = process.platform, exists = fs.existsSync, documents = readWindowsDocuments } = {}) {
  // Explicit configuration must never silently switch to a different interpreter.
  if (env.LIBRARY_PORTAL_PYTHON) return env.LIBRARY_PORTAL_PYTHON;
  if (env.LIBRARY_MANAGER_PYTHON) return env.LIBRARY_MANAGER_PYTHON;
  const localPython = path.resolve(__dirname, '../.venv', platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  if (exists(localPython)) return localPython;
  if (platform === 'win32') {
    const folders = [await documents(), env.USERPROFILE && path.win32.join(env.USERPROFILE, 'Documents')].filter(Boolean);
    for (const folder of new Set(folders)) {
      const executable = path.win32.join(folder, 'Python/music/Scripts/python.exe');
      if (exists(executable)) return executable;
    }
  }
  return 'python';
}

module.exports = { resolvePythonExecutable };
