const fs = require('node:fs');
const path = require('node:path');

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (['node_modules', '.git', '.openidea'].includes(entry.name)) return [];
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}

function withoutCode(source) {
  return source.replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1[^\n]*$/gm, '');
}

function anchors(source) {
  const result = new Set();
  const duplicates = new Map();
  for (const match of withoutCode(source).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const slug = match[1].toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '').replaceAll(' ', '-');
    const count = duplicates.get(slug) || 0;
    duplicates.set(slug, count + 1);
    result.add(slug + (count ? '-' + count : ''));
  }
  for (const match of source.matchAll(/(?:id|name)=["']([^"']+)["']/g)) result.add(match[1]);
  return result;
}

function checkDocs(root) {
  const files = [
    ...fs.readdirSync(root).filter(name => name.endsWith('.md')).map(name => path.join(root, name)),
    ...['apps', 'docs', '.agents/notes'].flatMap(name => walk(path.join(root, name))).filter(file => file.endsWith('.md'))
  ];
  const errors = [];
  let references = 0;
  for (const file of files) {
    const source = withoutCode(fs.readFileSync(file, 'utf8'));
    const targets = [...source.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]+>|(?:[^()\s]|\([^)]*\))+)(?:\s+["'][^\n]*?["'])?\s*\)/gm)].map(match => match[1]);
    targets.push(...[...source.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)/g)].map(match => match[1]));
    // Reference-style links: definitions carry the actual local destination.
    targets.push(...[...source.matchAll(/^\s*\[[^\]]+\]:\s*(<[^>]+>|\S+)/gm)].map(match => match[1]));
    for (let target of targets) {
      target = target.replace(/^<|>$/g, '');
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) continue;
      references++;
      try {
        const [pathname, fragment] = target.split('#');
        const destination = pathname ? path.resolve(path.dirname(file), decodeURIComponent(pathname)) : file;
        if (!fs.existsSync(destination)) errors.push(path.relative(root, file) + ': 目标不存在 ' + target);
        else if (fragment && destination.endsWith('.md') && !anchors(fs.readFileSync(destination, 'utf8')).has(decodeURIComponent(fragment))) {
          errors.push(path.relative(root, file) + ': 标题锚点不存在 ' + target);
        }
      } catch (error) { errors.push(path.relative(root, file) + ': 无效引用 ' + target + ' (' + error.message + ')'); }
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('文档校验通过: ' + files.length + ' 篇 / ' + references + ' 处引用');
}

function checkContracts(root) {
  for (const legacy of ['tool', 'chrome-extension']) {
    if (fs.existsSync(path.join(root, legacy))) throw new Error('禁止旧目录: ' + legacy);
  }
  const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const sorted = object => JSON.stringify(Object.entries(object || {}).sort(([a], [b]) => a.localeCompare(b)));
  const version = readJson('package.json').version;
  for (const directory of ['apps/local-tool', 'apps/chrome-extension']) {
    const pkg = readJson(directory + '/package.json');
    if (pkg.version !== version) throw new Error(directory + ': 包版本不一致');
    const lockPath = path.join(root, directory, 'package-lock.json');
    if (fs.existsSync(lockPath)) {
      const lock = readJson(directory + '/package-lock.json');
      const project = lock.packages[''];
      if (lock.version !== version || lock.name !== pkg.name || project.version !== version || project.name !== pkg.name ||
        sorted(project.dependencies) !== sorted(pkg.dependencies) || sorted(project.bin) !== sorted(pkg.bin)) throw new Error(directory + ': 锁文件与包配置不一致');
    }
  }
  for (const directory of ['apps/chrome-extension']) {
    const manifest = readJson(directory + '/manifest.json');
    if (manifest.version !== version) throw new Error(directory + ': Manifest 版本不一致');
    const resources = [manifest.background.service_worker, manifest.side_panel.default_path,
      ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon)];
    for (const resource of resources) if (!fs.existsSync(path.join(root, directory, resource))) throw new Error(directory + ': Manifest 资源缺失 ' + resource);
    for (const [size, resource] of Object.entries(manifest.icons)) {
      const png = fs.readFileSync(path.join(root, directory, resource));
      if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== Number(size) || png.readUInt32BE(20) !== Number(size)) throw new Error(directory + ': 图标尺寸不符 ' + resource);
    }
  }
  console.log('版本、锁文件和 Manifest 契约通过');
}

function checkResources(root) {
  const files = ['apps', 'scripts'].flatMap(directory => walk(path.join(root, directory)));
  const errors = [];
  let count = 0;
  for (const file of files) {
    if (file.includes(path.sep + 'tests' + path.sep) || file.endsWith('.min.js')) continue;
    const source = fs.readFileSync(file, 'utf8');
    if (file.endsWith('.json')) JSON.parse(source);
    let refs = [];
    if (/\.(?:js|cjs)$/.test(file)) {
      refs = [...source.matchAll(/(?:require\(\s*|\bfrom\s+|\bimport\s+)["'](\.[^"']+)["']/g)].map(match => match[1]);
    } else if (file.endsWith('.html')) {
      refs = [...source.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)].map(match => match[1]);
    } else if (file.endsWith('.css')) {
      refs = [...source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(match => match[1]);
    }
    for (const ref of refs) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref) || /[${}]/.test(ref)) continue;
      const target = ref.split(/[?#]/)[0];
      const destination = target.startsWith('/files/') ? path.join(root, target.slice(7)) : path.resolve(path.dirname(file), target);
      count++;
      if (![destination, destination + '.js', destination + '.cjs', path.join(destination, 'index.js')].some(candidate => fs.existsSync(candidate))) errors.push(path.relative(root, file) + ': 资源引用失效 ' + ref);
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('源码资源引用通过: ' + count + ' 处');
}

module.exports = { anchors, checkDocs, checkContracts, checkResources };
