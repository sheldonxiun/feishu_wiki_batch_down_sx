const fs = require('fs');
const path = require('path');

const REPOSITORY_ROOT = path.resolve(__dirname, '../../..');

function runtimePaths(rootDir) {
  const root = path.resolve(rootDir);
  const localDir = path.join(root, '.local');
  return {
    localDir,
    cookieFile: path.join(localDir, 'cookie.txt'),
    legacyCookieFile: path.join(root, 'cookie.txt'),
    profileDir: path.join(localDir, 'feishu-login-profile'),
    legacyProfileDir: path.join(root, '.feishu-login-profile')
  };
}

function resolveCookieFile(rootDir, requested, repositoryRoot = REPOSITORY_ROOT) {
  const paths = runtimePaths(rootDir);
  if (!requested) {
    return fs.existsSync(paths.cookieFile) || !fs.existsSync(paths.legacyCookieFile)
      ? paths.cookieFile : paths.legacyCookieFile;
  }
  const resolved = path.resolve(rootDir, String(requested));
  if (fs.existsSync(resolved)) return resolved;
  // Old documented --cookie cookie.txt continues to work after local-data migration.
  for (const directory of [rootDir, repositoryRoot]) {
    const candidate = runtimePaths(directory);
    if (resolved === candidate.legacyCookieFile && fs.existsSync(candidate.cookieFile)) return candidate.cookieFile;
    if (resolved === candidate.cookieFile && fs.existsSync(candidate.legacyCookieFile)) return candidate.legacyCookieFile;
  }
  return resolved;
}

function resolveProfileDir(rootDir) {
  const paths = runtimePaths(rootDir);
  return fs.existsSync(paths.profileDir) || !fs.existsSync(paths.legacyProfileDir)
    ? paths.profileDir : paths.legacyProfileDir;
}

function migrateLocalData(rootDir, { includeProfile = true } = {}) {
  const paths = runtimePaths(rootDir);
  const entries = [['cookie', paths.legacyCookieFile, paths.cookieFile]];
  if (includeProfile) entries.push(['profile', paths.legacyProfileDir, paths.profileDir]);
  return entries.map(([kind, from, to]) => {
    const result = { kind, from, to };
    if (!fs.existsSync(from)) return { ...result, status: 'absent' };
    if (fs.existsSync(to)) return { ...result, status: 'existing' };
    try {
      if (kind === 'profile' && ['SingletonLock', 'lockfile'].some(name => fs.existsSync(path.join(from, name)))) {
        return { ...result, status: 'fallback', error: '浏览器配置可能正在使用，保留旧路径' };
      }
      fs.mkdirSync(paths.localDir, { recursive: true, mode: 0o700 });
      fs.renameSync(from, to);
      return { ...result, status: 'moved' };
    } catch (error) {
      // Never remove or merge credentials on failure. Runtime lookup keeps using legacy data.
      return { ...result, status: 'fallback', error: String(error.code || '迁移失败') };
    }
  });
}

module.exports = { REPOSITORY_ROOT, runtimePaths, resolveCookieFile, resolveProfileDir, migrateLocalData };
