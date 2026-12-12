// 目录写入：File System Access API（Chrome 扩展页支持 showDirectoryPicker）
export function supportsDirectoryPicker() {
  return typeof window.showDirectoryPicker === 'function';
}

export async function pickDirectory() {
  const root = await window.showDirectoryPicker({ id: 'feishu-wiki-export', mode: 'readwrite' });
  return new DirWriter(root);
}

export class DirWriter {
  constructor(root) {
    this.root = root;
    this.name = root.name || '已选目录';
    this.dirs = new Map();
  }

  async dir(rel) {
    if (!rel) return this.root;
    if (this.dirs.has(rel)) return this.dirs.get(rel);
    const parts = rel.split('/').filter(Boolean);
    let h = this.root;
    for (const p of parts) h = await h.getDirectoryHandle(p, { create: true });
    this.dirs.set(rel, h);
    return h;
  }

  async write(relPath, data) {
    const parts = String(relPath).split('/');
    const name = parts.pop();
    const d = await this.dir(parts.join('/'));
    const fh = await d.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    try {
      await w.write(data);
    } finally {
      await w.close();
    }
  }
}
