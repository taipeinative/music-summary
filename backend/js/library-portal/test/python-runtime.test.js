const test = require('node:test');
const assert = require('node:assert/strict');
const { resolvePythonExecutable } = require('../src/python-runtime');

test('Python runtime honors explicit overrides before discovery, including invalid paths', async () => {
  const options = { platform: 'win32', exists: () => { throw new Error('Unexpected discovery'); }, documents: async () => { throw new Error('Unexpected discovery'); } };
  assert.equal(await resolvePythonExecutable({ ...options, env: { LIBRARY_PORTAL_PYTHON: 'custom-python', LIBRARY_MANAGER_PYTHON: 'manager-python' } }), 'custom-python');
  assert.equal(await resolvePythonExecutable({ ...options, env: { LIBRARY_MANAGER_PYTHON: 'missing-python' } }), 'missing-python');
});

test('Python runtime prefers Portal venv, then relocated Documents music environment, then profile Documents', async () => {
  const options = { env: { USERPROFILE: 'C:\\Users\\Tester' }, platform: 'win32', documents: async () => 'E:\\My Documents' };
  assert.match(await resolvePythonExecutable({ ...options, exists: () => true, documents: async () => { throw new Error('Unexpected discovery'); } }), /\.venv[\\/]Scripts[\\/]python\.exe$/);
  const relocated = 'E:\\My Documents\\Python\\music\\Scripts\\python.exe';
  assert.equal(await resolvePythonExecutable({ ...options, exists: (file) => file === relocated }), relocated);
  const legacy = 'C:\\Users\\Tester\\Documents\\Python\\music\\Scripts\\python.exe';
  assert.equal(await resolvePythonExecutable({ ...options, exists: (file) => file === legacy }), legacy);
  assert.equal(await resolvePythonExecutable({ ...options, exists: () => false, documents: async () => '' }), 'python');
});

test('Python runtime supports POSIX venv and PATH without Windows discovery', async () => {
  const options = { env: {}, platform: 'linux', documents: async () => { throw new Error('Unexpected Windows discovery'); } };
  assert.match(await resolvePythonExecutable({ ...options, exists: () => true }), /\.venv[\\/]bin[\\/]python$/);
  assert.equal(await resolvePythonExecutable({ ...options, exists: () => false }), 'python');
});
