/* 坚果云（WebDAV）增量双向同步引擎
   桌面端（Electron 主进程）和手机端（Android WebView）共用这一份，UMD 写法。

   云端目录结构（默认 /dav/gang/）：
   - snapshot.json     全量基线（首次初始化建一次，后续改动文档超过 60 篇时才压缩更新一次）
   - manifest.json     极小索引（几百字节）：{ v: 2, snapshotId, updatedAt, changed: { docId: updatedAt } }
   - docs/<id>.json    单篇变动文档（每次编辑只传改动的这一篇，通常 1~5 KB）

   优点：
   - 实时：编辑后 1.5s 增量推送，前台轻量 If-None-Match 轮询（无变化返回 304，0 字节）
   - 省电省流量：退到后台/最小化立即停止轮询；平时每次编辑只传单篇几 KB，不再重传整份 1MB+ 数据
   - 安全三路合并：记住每篇上次同步时间 syncedAt，单边删改直接同步不复活，双边并发改走逐条合并
*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./merge.js'));
  } else {
    root.GangSync = factory(root.GangMerge);
  }
})(typeof self !== 'undefined' ? self : this, function (GangMerge) {
  'use strict';

  var COMPACT_THRESHOLD = 60;

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function docFileName(id) {
    var s = String(id || '');
    if (/^[A-Za-z0-9._-]+$/.test(s)) return s + '.json';
    return 'u_' + encodeURIComponent(s).replace(/%/g, '_') + '.json';
  }

  function nodeHasContent(n) {
    if (!n) return false;
    if (String(n.text || '').trim()) return true;
    if (n.html && /<img\b/i.test(n.html)) return true;
    if (Array.isArray(n.imgs) && n.imgs.length) return true;
    var kids = n.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (nodeHasContent(kids[i])) return true;
    }
    return false;
  }

  function isEmptyDoc(d) {
    if (!d) return true;
    if (d.deleted) return false;
    if (d.imgs && Object.keys(d.imgs).length) return false;
    var arr = d.nodes || [];
    for (var i = 0; i < arr.length; i++) {
      if (nodeHasContent(arr[i])) return false;
    }
    return true;
  }

  function normalizeState(st) {
    var out = (st && typeof st === 'object') ? st : {};
    return {
      v: 2,
      snapshotId: String(out.snapshotId || ''),
      etag: String(out.etag || ''),
      manifest: (out.manifest && typeof out.manifest === 'object') ? out.manifest : null,
      syncedAt: (out.syncedAt && typeof out.syncedAt === 'object') ? Object.assign({}, out.syncedAt) : {},
      lastSyncAt: Number(out.lastSyncAt || 0)
    };
  }

  function normalizeDocsList(docs) {
    var byId = new Map();
    (docs || []).forEach(function (d) {
      if (!d || !d.id) return;
      if (d.daily) d.id = 'daily-' + d.daily;
      var old = byId.get(d.id);
      if (!old || Number(d.updatedAt || 0) > Number(old.updatedAt || 0)) {
        byId.set(d.id, d);
      }
    });
    return byId;
  }

  function isOkPut(code) {
    return code === 200 || code === 201 || code === 204;
  }

  function isAuthErr(code) {
    return code === 401 || code === 403;
  }

  function isConflict(code) {
    return code === 409 || code === 412;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  // 三路合并单篇文档：返回 { doc, remoteApplied, syncedValue }
  // syncedValue > 0 表示此文档已与云端对齐（不需要再推回）；0 表示合并产生了新版本需要推回云端
  function mergeOneDoc(local, remote, lastSynced) {
    var lt = Number((local && local.updatedAt) || 0);
    var rt = Number((remote && remote.updatedAt) || 0);
    var ls = Number(lastSynced || 0);

    if (!local) {
      return { doc: clone(remote), remoteApplied: true, syncedValue: rt };
    }
    if (lt === rt) {
      return { doc: local, remoteApplied: false, syncedValue: rt };
    }

    // 情况 1：本地自上次同步后没改过，云端更新 -> 直接采纳云端（删除节点/改序都能干净生效）
    if (ls > 0 && lt <= ls && rt > ls) {
      return { doc: clone(remote), remoteApplied: true, syncedValue: rt };
    }

    // 情况 2：云端自上次同步后没改过，本地改过 -> 保留本地，等待推送
    if (ls > 0 && rt <= ls && lt > ls) {
      return { doc: local, remoteApplied: false, syncedValue: ls };
    }

    // 情况 3：两边都有空文档（例如早上两边同时自动建了今天的空白每日文档）
    var lEmpty = isEmptyDoc(local);
    var rEmpty = isEmptyDoc(remote);
    if (lEmpty && !rEmpty && !local.deleted) {
      return { doc: clone(remote), remoteApplied: true, syncedValue: rt };
    }
    if (!lEmpty && rEmpty && !remote.deleted) {
      return { doc: local, remoteApplied: false, syncedValue: ls };
    }
    if (lEmpty && rEmpty && !local.deleted && !remote.deleted && local.daily && remote.daily) {
      return { doc: clone(remote), remoteApplied: false, syncedValue: rt };
    }

    // 情况 4：双边并发编辑（或首次升级接入、尚无 syncedAt 基线）-> 逐条节点合并，不丢任何一边的字
    if (GangMerge && GangMerge.mergeDoc) {
      var res = GangMerge.mergeDoc(clone(local), clone(remote));
      var merged = res.doc;
      var mt = Number(merged.updatedAt || 0);
      var alignedWithRemote = (mt === rt && !res.changed && rt >= lt);
      return {
        doc: merged,
        remoteApplied: true,
        syncedValue: alignedWithRemote ? rt : Math.min(ls, rt)
      };
    }

    // 兜底：无 mergeDoc 时按时间戳取新
    if (rt > lt) return { doc: clone(remote), remoteApplied: true, syncedValue: rt };
    return { doc: local, remoteApplied: false, syncedValue: ls };
  }

  function hasLocalDirtyDocs(localMap, state) {
    var dirty = false;
    localMap.forEach(function (d, id) {
      var lt = Number(d.updatedAt || 0);
      var ls = Number(state.syncedAt[id] || 0);
      if (lt > ls) dirty = true;
    });
    return dirty;
  }

  /**
   * 执行一次完整的坚果云增量同步。
   * opts:
   *   transport: { get(relPath, etag), put(relPath, body, etag), mkcol(relPath) }
   *   docs: 当前本地文档数组
   *   state: 上次保存的 syncState 对象
   *   forceFull: 可选，为 true 时忽略本地 etag 强制检查
   *
   * 返回 Promise<{
   *   ok: boolean,
   *   error?: string,
   *   code?: number,
   *   docs: Array,         // 同步后的文档数组
   *   state: Object,       // 新的 syncState（调用方持久化）
   *   remoteChanged: bool, // 是否有远端内容并入本地（需要刷新 UI 与落盘）
   *   uploaded: number,
   *   downloaded: number,
   *   notModified?: bool,
   *   bootstrapped?: bool
   * }>
   */
  function syncOnce(opts) {
    var transport = opts.transport;
    var state = normalizeState(opts.state);
    var localMap = normalizeDocsList(opts.docs || []);
    var forceFull = !!opts.forceFull;

    var attempt = 0;
    var ensuredDirs = false;

    function ensureDirs() {
      if (ensuredDirs) return Promise.resolve(true);
      return transport.mkcol('').then(function () {
        return transport.mkcol('docs');
      }).then(function () {
        ensuredDirs = true;
        return true;
      });
    }

    function putDocSafe(doc) {
      var rel = 'docs/' + docFileName(doc.id);
      var body = JSON.stringify(doc);
      return transport.put(rel, body, '').then(function (r) {
        if ((r.code === 404 || r.code === 409) && !ensuredDirs) {
          return ensureDirs().then(function () {
            return transport.put(rel, body, '');
          });
        }
        return r;
      });
    }

    function bootstrap() {
      var allDocs = Array.from(localMap.values());
      var snapshotId = 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      var manifest = {
        v: 2,
        snapshotId: snapshotId,
        updatedAt: Date.now(),
        changed: {}
      };
      return ensureDirs().then(function () {
        return transport.put('snapshot.json', JSON.stringify(allDocs), '');
      }).then(function (sr) {
        if (isAuthErr(sr.code)) return { ok: false, code: sr.code, error: '坚果云账号或应用密码不对' };
        if (!isOkPut(sr.code)) return { ok: false, code: sr.code, error: '初始化快照失败（' + sr.code + '）' };
        return transport.put('manifest.json', JSON.stringify(manifest), '').then(function (mr) {
          if (!isOkPut(mr.code)) return { ok: false, code: mr.code, error: '写入云端索引失败（' + mr.code + '）' };
          state.snapshotId = snapshotId;
          state.etag = mr.etag || '';
          state.manifest = manifest;
          state.syncedAt = {};
          allDocs.forEach(function (d) { state.syncedAt[d.id] = Number(d.updatedAt || 0); });
          state.lastSyncAt = Date.now();
          return {
            ok: true,
            docs: allDocs,
            state: state,
            remoteChanged: false,
            uploaded: allDocs.length,
            downloaded: 0,
            bootstrapped: true
          };
        });
      });
    }

    function runAttempt() {
      var localDirty = hasLocalDirtyDocs(localMap, state);
      var reqEtag = (forceFull || !state.manifest) ? '' : state.etag;

      return transport.get('manifest.json', reqEtag).then(function (gr) {
        if (isAuthErr(gr.code)) {
          return { ok: false, code: gr.code, error: '坚果云账号或应用密码不对', docs: Array.from(localMap.values()), state: state };
        }
        if (gr.code === 404) {
          return bootstrap();
        }
        if (gr.code === 304 && !localDirty) {
          state.lastSyncAt = Date.now();
          return {
            ok: true,
            docs: Array.from(localMap.values()),
            state: state,
            remoteChanged: false,
            uploaded: 0,
            downloaded: 0,
            notModified: true
          };
        }
        if (gr.code !== 200 && gr.code !== 304) {
          return {
            ok: false,
            code: gr.code,
            error: gr.error || ('连不上坚果云（' + gr.code + '）'),
            docs: Array.from(localMap.values()),
            state: state
          };
        }

        var manifest = null;
        var manifestEtag = '';
        if (gr.code === 304) {
          manifest = clone(state.manifest);
          manifestEtag = state.etag;
        } else {
          try {
            manifest = JSON.parse(gr.body || '{}');
          } catch (e) {
            return { ok: false, code: -2, error: '云端索引损坏，暂停覆盖', docs: Array.from(localMap.values()), state: state };
          }
          if (!manifest || typeof manifest !== 'object') manifest = {};
          if (!manifest.changed || typeof manifest.changed !== 'object') manifest.changed = {};
          manifestEtag = gr.etag || '';
        }

        var remoteChanged = false;
        var downloaded = 0;
        var uploaded = 0;

        // 第 1 步：若远端 snapshotId 与本机记录不同，先拉一次基线快照合并
        var snapPromise = Promise.resolve();
        if (manifest.snapshotId && state.snapshotId !== manifest.snapshotId) {
          snapPromise = transport.get('snapshot.json', '').then(function (sr) {
            if (sr.code === 200 && sr.body) {
              var snapDocs = [];
              try { snapDocs = JSON.parse(sr.body); } catch (e) { throw new Error('云端快照损坏'); }
              if (Array.isArray(snapDocs)) {
                snapDocs.forEach(function (rd) {
                  if (!rd || !rd.id) return;
                  if (rd.daily) rd.id = 'daily-' + rd.daily;
                  var ld = localMap.get(rd.id);
                  var m = mergeOneDoc(ld, rd, state.syncedAt[rd.id] || 0);
                  localMap.set(rd.id, m.doc);
                  if (m.syncedValue > 0) state.syncedAt[rd.id] = m.syncedValue;
                  if (m.remoteApplied) { remoteChanged = true; downloaded++; }
                });
              }
              state.snapshotId = manifest.snapshotId;
            } else if (sr.code !== 404) {
              throw new Error('拉取云端快照失败（' + sr.code + '）');
            }
          });
        }

        return snapPromise.then(function () {
          // 第 2 步：拉取 manifest.changed 中比本地更新或未同步的单篇文档
          var changedMap = manifest.changed || {};
          var toPull = [];
          Object.keys(changedMap).forEach(function (id) {
            var rt = Number(changedMap[id] || 0);
            var ld = localMap.get(id);
            var lt = Number((ld && ld.updatedAt) || 0);
            var ls = Number(state.syncedAt[id] || 0);
            if (!ld || (rt > ls && rt !== lt) || (ls === 0 && rt !== lt)) {
              toPull.push({ id: id, rt: rt });
            }
          });

          // 顺序（或小批次）拉取，避免瞬时高并发打爆连接数
          var pullChain = Promise.resolve();
          toPull.forEach(function (item) {
            pullChain = pullChain.then(function () {
              return transport.get('docs/' + docFileName(item.id), '').then(function (dr) {
                if (dr.code === 404) return;
                if (dr.code !== 200 || !dr.body) {
                  throw new Error('拉取文档失败（' + dr.code + '）');
                }
                var rd = null;
                try { rd = JSON.parse(dr.body); } catch (e) { return; }
                if (!rd || !rd.id) return;
                if (rd.daily) rd.id = 'daily-' + rd.daily;
                var ld = localMap.get(rd.id);
                var m = mergeOneDoc(ld, rd, state.syncedAt[rd.id] || 0);
                localMap.set(rd.id, m.doc);
                if (m.syncedValue > 0) state.syncedAt[rd.id] = m.syncedValue;
                if (m.remoteApplied) { remoteChanged = true; downloaded++; }
              });
            });
          });
          return pullChain;
        }).then(function () {
          // 第 3 步：找出本地脏文档并增量上传
          var nextChanged = Object.assign({}, manifest.changed || {});
          var toPush = [];
          localMap.forEach(function (d, id) {
            var lt = Number(d.updatedAt || 0);
            var ls = Number(state.syncedAt[id] || 0);
            var remoteU = Number(nextChanged[id] || 0);
            if (lt <= ls) return;
            if (remoteU === lt) {
              state.syncedAt[id] = lt;
              return;
            }
            toPush.push(d);
          });

          if (!toPush.length) {
            state.etag = manifestEtag;
            state.manifest = manifest;
            state.lastSyncAt = Date.now();
            return {
              ok: true,
              docs: Array.from(localMap.values()),
              state: state,
              remoteChanged: remoteChanged,
              uploaded: 0,
              downloaded: downloaded
            };
          }

          // 批量改动（例如首次合并 / 大量导入 >= 20 篇）：直接写一次全量 snapshot，避免发几百个 PUT 请求
          if (toPush.length >= 20) {
            var bulkDocs = Array.from(localMap.values());
            var bulkSnapId = 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
            var bulkManifest = {
              v: 2,
              snapshotId: bulkSnapId,
              updatedAt: Date.now(),
              changed: {}
            };
            return ensureDirs().then(function () {
              return transport.put('snapshot.json', JSON.stringify(bulkDocs), '');
            }).then(function (bsr) {
              if (isAuthErr(bsr.code)) return { ok: false, code: bsr.code, error: '坚果云账号或应用密码不对', docs: bulkDocs, state: state };
              if (!isOkPut(bsr.code)) return { ok: false, code: bsr.code, error: '上传全量快照失败（' + bsr.code + '）', docs: bulkDocs, state: state };
              return transport.put('manifest.json', JSON.stringify(bulkManifest), manifestEtag).then(function (bmr) {
                if (isConflict(bmr.code) && attempt < 3) {
                  attempt++;
                  state.etag = '';
                  return sleep(350 * attempt).then(runAttempt);
                }
                if (!isOkPut(bmr.code)) return { ok: false, code: bmr.code, error: '更新云端索引失败（' + bmr.code + '）', docs: bulkDocs, state: state };
                bulkDocs.forEach(function (d) { state.syncedAt[d.id] = Number(d.updatedAt || 0); });
                state.snapshotId = bulkSnapId;
                state.manifest = bulkManifest;
                state.etag = bmr.etag || '';
                state.lastSyncAt = Date.now();
                return {
                  ok: true,
                  docs: bulkDocs,
                  state: state,
                  remoteChanged: remoteChanged,
                  uploaded: toPush.length,
                  downloaded: downloaded
                };
              });
            });
          }

          var pushChain = Promise.resolve();
          toPush.forEach(function (d) {
            pushChain = pushChain.then(function () {
              return putDocSafe(d).then(function (pr) {
                if (isAuthErr(pr.code)) throw { code: pr.code, message: '坚果云账号或应用密码不对' };
                if (!isOkPut(pr.code)) throw { code: pr.code, message: '上传文档失败（' + pr.code + '）' };
                nextChanged[d.id] = Number(d.updatedAt || Date.now());
                uploaded++;
              });
            });
          });

          return pushChain.then(function () {
            var nextManifest = {
              v: 2,
              snapshotId: manifest.snapshotId || ('s-' + Date.now()),
              updatedAt: Date.now(),
              changed: nextChanged
            };
            return transport.put('manifest.json', JSON.stringify(nextManifest), manifestEtag).then(function (mr) {
              if (isConflict(mr.code) && attempt < 3) {
                attempt++;
                state.etag = '';
                return sleep(350 * attempt).then(runAttempt);
              }
              if (isAuthErr(mr.code)) {
                return { ok: false, code: mr.code, error: '坚果云账号或应用密码不对', docs: Array.from(localMap.values()), state: state };
              }
              if (!isOkPut(mr.code)) {
                return { ok: false, code: mr.code, error: '更新云端索引失败（' + mr.code + '）', docs: Array.from(localMap.values()), state: state };
              }

              toPush.forEach(function (d) {
                state.syncedAt[d.id] = Number(d.updatedAt || 0);
              });
              state.manifest = nextManifest;
              // 坚果云 PUT 不返回 ETag，清空后下次轮询 GET 一次约 300B 即可拿回最新 ETag
              state.etag = mr.etag || '';
              state.lastSyncAt = Date.now();

              // 可选压缩：改动文档数达到阈值时顺手更新一次 snapshot.json，保持 manifest 极小
              var allDocs = Array.from(localMap.values());
              var finishResult = {
                ok: true,
                docs: allDocs,
                state: state,
                remoteChanged: remoteChanged,
                uploaded: uploaded,
                downloaded: downloaded
              };

              if (Object.keys(nextChanged).length >= COMPACT_THRESHOLD) {
                var newSnapId = 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
                var compactManifest = {
                  v: 2,
                  snapshotId: newSnapId,
                  updatedAt: Date.now(),
                  changed: {}
                };
                return transport.put('snapshot.json', JSON.stringify(allDocs), '').then(function (csr) {
                  if (!isOkPut(csr.code)) return finishResult;
                  return transport.put('manifest.json', JSON.stringify(compactManifest), '').then(function (cmr) {
                    if (isOkPut(cmr.code)) {
                      state.snapshotId = newSnapId;
                      state.manifest = compactManifest;
                      state.etag = cmr.etag || '';
                    }
                    return finishResult;
                  });
                }).catch(function () { return finishResult; });
              }

              return finishResult;
            });
          });
        });
      }).catch(function (err) {
        return {
          ok: false,
          code: (err && err.code) || -1,
          error: (err && err.message) ? err.message : String(err || '同步出错'),
          docs: Array.from(localMap.values()),
          state: state
        };
      });
    }

    return runAttempt();
  }

  return {
    syncOnce: syncOnce,
    docFileName: docFileName,
    normalizeState: normalizeState,
    isEmptyDoc: isEmptyDoc
  };
});
