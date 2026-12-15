'use strict';
const fs = require('fs');
const path = require('path');
const { mergeDoc } = require('../renderer/merge.js');

// 极简持久层：一个 JSON 数组，原子写入。
class Store {
  constructor(file) {
    this.file = file;
    this.docs = [];
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const j = JSON.parse(raw);
      this.docs = Array.isArray(j) ? j : (j && Array.isArray(j.docs) ? j.docs : []);
    } catch (e) {
      this.docs = [];
    }
    this.dedupe();
    return this.docs;
  }

  // 每日文档 id 由日期决定；同一天只留一篇
  dedupe() {
    const byId = new Map();
    for (const d of this.docs) {
      if (!d || !d.id) continue;
      if (d.daily) d.id = 'daily-' + d.daily;
      const old = byId.get(d.id);
      if (!old || (d.updatedAt || 0) > (old.updatedAt || 0)) byId.set(d.id, d);
    }
    const hasText = (arr) => (arr || []).some((n) => n.text && n.text.trim());
    const byDay = new Map();
    const out = [];
    for (const d of byId.values()) {
      if (!d.daily) { out.push(d); continue; }
      const old = byDay.get(d.daily);
      if (!old) { byDay.set(d.daily, d); out.push(d); continue; }
      const keep = (d.updatedAt || 0) > (old.updatedAt || 0) ? d : old;
      const other = keep === d ? old : d;
      if (!hasText(keep.nodes) && hasText(other.nodes)) keep.nodes = other.nodes;
      out[out.indexOf(old)] = keep;
      byDay.set(d.daily, keep);
    }
    this.docs = out;
  }

  get() {
    return this.docs;
  }

  save() {
    const dir = path.dirname(this.file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.docs), 'utf8');
    try {
      fs.renameSync(tmp, this.file);
    } catch (e) {
      fs.writeFileSync(this.file, JSON.stringify(this.docs), 'utf8');
    }
  }

  set(docs) {
    if (!Array.isArray(docs)) return;
    this.docs = docs;
    this.save();
  }

  // 两端同一篇都改过时逐条合并，不是整篇覆盖
  merge(incoming) {
    if (!Array.isArray(incoming) || !incoming.length) return false;
    const map = new Map(this.docs.map((d) => [d.id, d]));
    let changed = false;
    for (const doc of incoming) {
      if (!doc || !doc.id) continue;
      const old = map.get(doc.id);
      if (!old) {
        map.set(doc.id, doc);
        changed = true;
        continue;
      }
      const repo = Number(old.updatedAt || 0);
      const next = Number(doc.updatedAt || 0);
      if (next > repo) {
        const r = mergeDoc(old, doc);
        map.set(doc.id, r.doc);
        changed = true;
      }
    }
    if (changed) {
      this.docs = Array.from(map.values());
      this.dedupe();
      this.save();
    }
    return changed;
  }
}

module.exports = { Store };
