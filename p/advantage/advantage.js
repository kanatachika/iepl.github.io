/*
 * 优势在我 · ZIP 归档藏阁控制器（tachika）
 * - 三层数据源汇聚（同源优先）：
 *   1. ./files.json（站主手工登记的直链、中文标题、标签、置顶与备用线路）
 *   2. ./releases-cache.json（GitHub Actions 自动生成的同源 Releases 快照，零限流秒开）
 *   3. GitHub Releases API 实时核对（仅在用户主动刷新或两份同源快照均失败时调用）
 * - 安全约束：仅接受 HTTPS 链接（禁止凭证/非标准协议），全部文本经 textContent 安全写入 DOM。
 */
(function () {
    'use strict';

    var DEFAULT_REPO = 'kanatachika/iepl.github.io';
    var CACHE_KEY = 'tachika:advantage-releases:v1';
    var CACHE_TTL_MS = 5 * 60 * 1000;
    var FETCH_TIMEOUT_MS = 8000;

    var bjFormatter = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    });

    function isSafeHttpsUrl(value) {
        if (typeof value !== 'string') return false;
        var trimmed = value.trim();
        if (!trimmed) return false;
        try {
            var u = new URL(trimmed);
            return u.protocol === 'https:' && !u.username && !u.password && !u.port;
        } catch (e) {
            return false;
        }
    }

    function isZipName(name) {
        return typeof name === 'string' && /\.zip$/i.test(name.trim());
    }

    function isZipUrl(url) {
        if (!isSafeHttpsUrl(url)) return false;
        try {
            var u = new URL(url);
            return /\.zip$/i.test(decodeURIComponent(u.pathname || ''));
        } catch (e) {
            return /\.zip(?:[?#]|$)/i.test(url);
        }
    }

    function formatBytes(bytes) {
        if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
            return '';
        }
        if (bytes === 0) return '0 B';
        var units = ['B', 'KB', 'MB', 'GB', 'TB'];
        var idx = 0;
        var val = bytes;
        while (val >= 1024 && idx < units.length - 1) {
            val /= 1024;
            idx += 1;
        }
        var digits = idx >= 3 ? 2 : idx >= 2 ? 1 : 0;
        return val.toFixed(digits).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1') + ' ' + units[idx];
    }

    function formatBeijingTime(value) {
        if (!value) return '';
        var ms = Date.parse(value);
        if (!Number.isFinite(ms)) {
            return typeof value === 'string' ? value.trim() : '';
        }
        try {
            return bjFormatter.format(new Date(ms));
        } catch (e) {
            return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
        }
    }

    function normalizeSha256(raw) {
        if (typeof raw !== 'string') return '';
        var cleaned = raw.trim().replace(/^sha256:/i, '').trim();
        return /^[a-fA-F0-9]{64}$/.test(cleaned) ? cleaned.toLowerCase() : '';
    }

    function cleanString(value) {
        return typeof value === 'string' ? value.trim() : '';
    }

    function cleanTags(list) {
        if (!Array.isArray(list)) return [];
        var seen = Object.create(null);
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var t = cleanString(list[i]);
            if (t && !seen[t]) {
                seen[t] = true;
                out.push(t);
            }
        }
        return out;
    }

    function cleanMirrors(list) {
        if (!Array.isArray(list)) return [];
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var m = list[i];
            if (m && typeof m === 'object' && isSafeHttpsUrl(m.url)) {
                out.push({
                    label: cleanString(m.label) || '备用线路',
                    url: m.url.trim()
                });
            }
        }
        return out;
    }

    function deriveFilename(filename, url) {
        var direct = cleanString(filename);
        if (direct) return direct;
        try {
            var u = new URL(url);
            var seg = u.pathname.split('/').filter(Boolean).pop() || '';
            return decodeURIComponent(seg) || 'archive.zip';
        } catch (e) {
            return 'archive.zip';
        }
    }

    function normalizeProgress(value) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return null;
        var clamped = Math.min(100, Math.max(0, value));
        return Math.round(clamped * 10) / 10;
    }

    function normalizeManualItem(raw) {
        if (!raw || typeof raw !== 'object') return null;
        if (!isSafeHttpsUrl(raw.url)) return null;
        var url = raw.url.trim();
        var filename = deriveFilename(raw.filename, url);
        var sizeBytes = typeof raw.sizeBytes === 'number' && Number.isFinite(raw.sizeBytes) && raw.sizeBytes >= 0
            ? raw.sizeBytes
            : null;
        var sizeText = cleanString(raw.sizeText) || (sizeBytes !== null ? formatBytes(sizeBytes) : '');
        var title = cleanString(raw.title) || filename.replace(/\.zip$/i, '');
        return {
            id: cleanString(raw.id) || url,
            title: title,
            filename: filename,
            url: url,
            releaseUrl: isSafeHttpsUrl(raw.releaseUrl) ? raw.releaseUrl.trim() : '',
            version: cleanString(raw.version || raw.tag),
            sizeBytes: sizeBytes,
            sizeText: sizeText,
            updatedAt: cleanString(raw.updatedAt || raw.date),
            downloads: typeof raw.downloads === 'number' && Number.isFinite(raw.downloads) && raw.downloads >= 0
                ? Math.floor(raw.downloads)
                : null,
            sha256: normalizeSha256(raw.sha256),
            description: cleanString(raw.description),
            tags: cleanTags(raw.tags),
            mirrors: cleanMirrors(raw.mirrors),
            pinned: raw.pinned === true,
            progress: normalizeProgress(raw.progress),
            progressLabel: cleanString(raw.progressLabel) || '已完成进度',
            source: cleanString(raw.source) || '站内登记'
        };
    }

    function parseGitHubReleases(releases, options) {
        if (!Array.isArray(releases)) return [];
        var prefix = cleanString(options && options.releaseTagPrefix);
        var items = [];
        for (var i = 0; i < releases.length; i++) {
            var rel = releases[i];
            if (!rel || typeof rel !== 'object' || rel.draft === true) continue;
            var tag = cleanString(rel.tag_name);
            if (prefix && tag.indexOf(prefix) !== 0) continue;
            var assets = Array.isArray(rel.assets) ? rel.assets : [];
            var zipAssets = [];
            for (var j = 0; j < assets.length; j++) {
                var a = assets[j];
                if (!a || typeof a !== 'object') continue;
                if (a.state && a.state !== 'uploaded') continue;
                var url = cleanString(a.browser_download_url);
                var name = cleanString(a.name);
                if (!isSafeHttpsUrl(url)) continue;
                if (!isZipName(name) && !isZipUrl(url)) continue;
                zipAssets.push(a);
            }
            for (var k = 0; k < zipAssets.length; k++) {
                var asset = zipAssets[k];
                var assetName = deriveFilename(asset.name, asset.browser_download_url);
                var relName = cleanString(rel.name);
                var displayTitle = zipAssets.length === 1 && relName
                    ? relName
                    : assetName.replace(/\.zip$/i, '');
                var sizeBytes = typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size >= 0
                    ? asset.size
                    : null;
                var updatedAt = cleanString(asset.updated_at) || cleanString(rel.published_at) || cleanString(rel.created_at);
                items.push({
                    id: 'gh-' + (asset.id || asset.browser_download_url),
                    title: displayTitle,
                    filename: assetName,
                    url: asset.browser_download_url.trim(),
                    releaseUrl: isSafeHttpsUrl(rel.html_url) ? rel.html_url.trim() : '',
                    version: tag,
                    sizeBytes: sizeBytes,
                    sizeText: sizeBytes !== null ? formatBytes(sizeBytes) : '',
                    updatedAt: updatedAt,
                    downloads: typeof asset.download_count === 'number' && Number.isFinite(asset.download_count)
                        ? Math.floor(asset.download_count)
                        : null,
                    sha256: normalizeSha256(asset.digest),
                    description: cleanString(asset.label) || cleanString(rel.body),
                    tags: rel.prerelease ? ['预览版'] : [],
                    mirrors: [],
                    pinned: false,
                    source: 'GitHub Releases'
                });
            }
        }
        return items;
    }

    function dedupeKey(item) {
        return item.url.toLowerCase();
    }

    function mergeArchiveItems(manualItems, snapshotItems, liveItems) {
        var byUrl = Object.create(null);
        var byFilename = Object.create(null);

        function upsertAuto(list) {
            for (var i = 0; i < list.length; i++) {
                var item = list[i];
                if (!item || !isSafeHttpsUrl(item.url)) continue;
                var key = dedupeKey(item);
                byUrl[key] = Object.assign({}, item);
                byFilename[item.filename.toLowerCase()] = key;
            }
        }

        // 先载入快照，再用实时 API 覆盖（保留更新的下载计数与新发布资产）
        upsertAuto(snapshotItems || []);
        upsertAuto(liveItems || []);

        // 站主手工条目可新增任意外链，亦可按 URL 或文件名增强 GitHub Releases 资产的标题、说明、标签、置顶与备用线路
        var list = manualItems || [];
        for (var j = 0; j < list.length; j++) {
            var manual = list[j];
            if (!manual || !isSafeHttpsUrl(manual.url)) continue;
            var exactKey = dedupeKey(manual);
            var matchedKey = byUrl[exactKey] ? exactKey : byFilename[manual.filename.toLowerCase()];
            if (matchedKey && byUrl[matchedKey]) {
                var base = byUrl[matchedKey];
                byUrl[matchedKey] = {
                    id: base.id,
                    title: manual.title || base.title,
                    filename: manual.filename || base.filename,
                    url: manual.url || base.url,
                    releaseUrl: manual.releaseUrl || base.releaseUrl,
                    version: manual.version || base.version,
                    sizeBytes: base.sizeBytes !== null ? base.sizeBytes : manual.sizeBytes,
                    sizeText: manual.sizeText || base.sizeText,
                    updatedAt: manual.updatedAt || base.updatedAt,
                    downloads: base.downloads !== null ? base.downloads : manual.downloads,
                    sha256: manual.sha256 || base.sha256,
                    description: manual.description || base.description,
                    tags: cleanTags((manual.tags || []).concat(base.tags || [])),
                    mirrors: cleanMirrors((manual.mirrors || []).concat(base.mirrors || [])),
                    pinned: manual.pinned || base.pinned,
                    progress: manual.progress !== null && manual.progress !== undefined ? manual.progress : (base.progress !== undefined ? base.progress : null),
                    progressLabel: (manual.progress !== null && manual.progress !== undefined ? manual.progressLabel : base.progressLabel) || '已完成进度',
                    source: base.source
                };
            } else {
                byUrl[exactKey] = Object.assign({}, manual);
            }
        }

        return Object.keys(byUrl).map(function (k) {
            return byUrl[k];
        });
    }

    function sortArchiveItems(items, mode) {
        var copy = items.slice();
        copy.sort(function (a, b) {
            if (a.pinned !== b.pinned) {
                return a.pinned ? -1 : 1;
            }
            if (mode === 'size') {
                var sa = typeof a.sizeBytes === 'number' ? a.sizeBytes : -1;
                var sb = typeof b.sizeBytes === 'number' ? b.sizeBytes : -1;
                if (sb !== sa) return sb - sa;
            } else if (mode === 'name') {
                return a.title.localeCompare(b.title, 'zh-CN');
            }
            var ta = Date.parse(a.updatedAt || '') || 0;
            var tb = Date.parse(b.updatedAt || '') || 0;
            if (tb !== ta) return tb - ta;
            return a.title.localeCompare(b.title, 'zh-CN');
        });
        return copy;
    }

    function filterArchiveItems(items, query) {
        var q = cleanString(query).toLowerCase();
        if (!q) return items;
        return items.filter(function (item) {
            var haystack = [
                item.title,
                item.filename,
                item.version,
                item.description,
                item.source
            ].concat(item.tags || []).join(' ').toLowerCase();
            return haystack.indexOf(q) !== -1;
        });
    }

    // 导出纯函数供单元测试验证
    if (typeof window !== 'undefined') {
        window.TachikaAdvantageCore = {
            isSafeHttpsUrl: isSafeHttpsUrl,
            isZipName: isZipName,
            isZipUrl: isZipUrl,
            formatBytes: formatBytes,
            formatBeijingTime: formatBeijingTime,
            normalizeSha256: normalizeSha256,
            normalizeManualItem: normalizeManualItem,
            parseGitHubReleases: parseGitHubReleases,
            mergeArchiveItems: mergeArchiveItems,
            sortArchiveItems: sortArchiveItems,
            filterArchiveItems: filterArchiveItems
        };
    }

    /* ---------------- DOM 渲染与交互 ---------------- */

    function createSvg(paths, viewBox) {
        var ns = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', viewBox || '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        for (var i = 0; i < paths.length; i++) {
            var spec = paths[i];
            var node = document.createElementNS(ns, spec.tag);
            var attrs = spec.attrs || {};
            var keys = Object.keys(attrs);
            for (var k = 0; k < keys.length; k++) {
                node.setAttribute(keys[k], attrs[keys[k]]);
            }
            svg.appendChild(node);
        }
        return svg;
    }

    var ICONS = {
        zip: [
            { tag: 'path', attrs: { d: 'M14 3v4a1 1 0 0 0 1 1h4' } },
            { tag: 'path', attrs: { d: 'M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z' } },
            { tag: 'path', attrs: { d: 'M11 10h2' } },
            { tag: 'path', attrs: { d: 'M11 14h2' } },
            { tag: 'path', attrs: { d: 'M11 18h2' } }
        ],
        download: [
            { tag: 'path', attrs: { d: 'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2' } },
            { tag: 'polyline', attrs: { points: '7 11 12 16 17 11' } },
            { tag: 'line', attrs: { x1: '12', y1: '4', x2: '12', y2: '16' } }
        ],
        copy: [
            { tag: 'rect', attrs: { x: '8', y: '8', width: '12', height: '12', rx: '2' } },
            { tag: 'path', attrs: { d: 'M16 8v-2a2 2 0 0 0 -2 -2h-8a2 2 0 0 0 -2 2v8a2 2 0 0 0 2 2h2' } }
        ],
        calendar: [
            { tag: 'rect', attrs: { x: '4', y: '5', width: '16', height: '16', rx: '2' } },
            { tag: 'line', attrs: { x1: '16', y1: '3', x2: '16', y2: '7' } },
            { tag: 'line', attrs: { x1: '8', y1: '3', x2: '8', y2: '7' } },
            { tag: 'line', attrs: { x1: '4', y1: '11', x2: '20', y2: '11' } }
        ],
        external: [
            { tag: 'path', attrs: { d: 'M11 7h-5a2 2 0 0 0 -2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2 -2v-5' } },
            { tag: 'line', attrs: { x1: '10', y1: '14', x2: '20', y2: '4' } },
            { tag: 'polyline', attrs: { points: '15 4 20 4 20 9' } }
        ]
    };

    function makeEl(tag, className, text) {
        var el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined && text !== null) el.textContent = text;
        return el;
    }

    function copyText(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text);
        }
        return new Promise(function (resolve, reject) {
            try {
                var ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                var ok = document.execCommand('copy');
                document.body.removeChild(ta);
                if (ok) resolve();
                else reject(new Error('copy failed'));
            } catch (e) {
                reject(e);
            }
        });
    }

    function flashButtonLabel(btn, successText) {
        var span = btn.querySelector('[data-btn-label]') || btn;
        var orig = btn.dataset.origLabel || span.textContent;
        btn.dataset.origLabel = orig;
        span.textContent = successText;
        if (btn._flashTimer) window.clearTimeout(btn._flashTimer);
        btn._flashTimer = window.setTimeout(function () {
            span.textContent = orig;
            btn._flashTimer = null;
        }, 1800);
    }

    function renderCard(item, index) {
        var li = makeEl('li', 'advantage-card');
        if (item.pinned) li.setAttribute('data-pinned', 'true');

        var idxCol = makeEl('div', 'advantage-card__index');
        idxCol.setAttribute('aria-hidden', 'true');
        idxCol.appendChild(makeEl('span', 'advantage-card__num', String(index + 1).padStart(2, '0')));

        var body = makeEl('div', 'advantage-card__body');

        var badges = makeEl('div', 'advantage-card__badges');
        badges.appendChild(makeEl('span', 'advantage-badge advantage-badge--zip', 'ZIP'));
        if (item.pinned) {
            badges.appendChild(makeEl('span', 'advantage-badge advantage-badge--pinned', '置顶'));
        }
        if (item.version) {
            badges.appendChild(makeEl('span', 'advantage-badge', item.version));
        }
        if (item.sizeText) {
            badges.appendChild(makeEl('span', 'advantage-badge advantage-badge--size', item.sizeText));
        }
        for (var t = 0; t < (item.tags || []).length; t++) {
            badges.appendChild(makeEl('span', 'advantage-badge', item.tags[t]));
        }
        body.appendChild(badges);

        body.appendChild(makeEl('h4', 'advantage-card__title', item.title));

        var fileLine = makeEl('div', 'advantage-card__filename');
        fileLine.appendChild(createSvg(ICONS.zip));
        fileLine.appendChild(makeEl('span', '', item.filename));
        body.appendChild(fileLine);

        if (item.description) {
            var desc = makeEl('div', 'advantage-card__desc');
            var lines = item.description.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
            for (var l = 0; l < lines.length; l++) {
                desc.appendChild(makeEl('p', '', lines[l]));
            }
            body.appendChild(desc);
        }

        var meta = makeEl('div', 'advantage-card__meta');
        if (item.updatedAt) {
            var timeSpan = makeEl('span');
            timeSpan.appendChild(createSvg(ICONS.calendar));
            timeSpan.appendChild(makeEl('span', '', '更新：' + formatBeijingTime(item.updatedAt)));
            meta.appendChild(timeSpan);
        }
        if (typeof item.downloads === 'number') {
            meta.appendChild(makeEl('span', '', '下载次数：' + item.downloads.toLocaleString('zh-CN')));
        }
        if (item.source) {
            meta.appendChild(makeEl('span', '', '分发源：' + item.source));
        }
        if (meta.childNodes.length) {
            body.appendChild(meta);
        }

        if (item.sha256) {
            var cs = makeEl('div', 'advantage-checksum');
            cs.appendChild(makeEl('span', 'advantage-checksum__label', 'SHA-256'));
            cs.appendChild(makeEl('code', 'advantage-checksum__hash', item.sha256));
            var csBtn = makeEl('button', 'advantage-checksum__copy', '复制校验值');
            csBtn.type = 'button';
            csBtn.addEventListener('click', function () {
                copyText(item.sha256).then(function () {
                    flashButtonLabel(csBtn, '已复制 ✓');
                }).catch(function () {
                    flashButtonLabel(csBtn, '请手动复制');
                });
            });
            cs.appendChild(csBtn);
            body.appendChild(cs);
        }

        var actions = makeEl('div', 'advantage-card__actions');

        var dlLink = makeEl('a', 'advantage-btn-primary');
        dlLink.href = item.url;
        dlLink.setAttribute('download', item.filename);
        dlLink.setAttribute('rel', 'noopener noreferrer');
        dlLink.appendChild(createSvg(ICONS.download));
        var dlLabel = item.sizeText ? '下载压缩包 · ' + item.sizeText : '下载压缩包';
        dlLink.appendChild(makeEl('span', '', dlLabel));
        actions.appendChild(dlLink);

        var copyBtn = makeEl('button', 'advantage-btn-secondary');
        copyBtn.type = 'button';
        copyBtn.appendChild(createSvg(ICONS.copy));
        var copyTextSpan = makeEl('span', '', '复制直链');
        copyTextSpan.setAttribute('data-btn-label', '1');
        copyBtn.appendChild(copyTextSpan);
        copyBtn.addEventListener('click', function () {
            copyText(item.url).then(function () {
                flashButtonLabel(copyBtn, '直链已复制 ✓');
            }).catch(function () {
                flashButtonLabel(copyBtn, '复制失败');
            });
        });
        actions.appendChild(copyBtn);

        for (var m = 0; m < (item.mirrors || []).length; m++) {
            var mirror = item.mirrors[m];
            var mLink = makeEl('a', 'advantage-btn-link');
            mLink.href = mirror.url;
            mLink.target = '_blank';
            mLink.rel = 'noopener noreferrer';
            mLink.appendChild(makeEl('span', '', mirror.label));
            mLink.appendChild(createSvg(ICONS.external));
            actions.appendChild(mLink);
        }

        if (item.releaseUrl) {
            var relLink = makeEl('a', 'advantage-btn-link');
            relLink.href = item.releaseUrl;
            relLink.target = '_blank';
            relLink.rel = 'noopener noreferrer';
            relLink.appendChild(makeEl('span', '', 'Release 详情'));
            relLink.appendChild(createSvg(ICONS.external));
            actions.appendChild(relLink);
        }

        body.appendChild(actions);

        if (typeof item.progress === 'number' && Number.isFinite(item.progress)) {
            var pct = normalizeProgress(item.progress);
            var progLabel = cleanString(item.progressLabel) || '已完成进度';
            var progWrap = makeEl('div', 'advantage-progress');
            var progHead = makeEl('div', 'advantage-progress__head');
            progHead.appendChild(makeEl('span', 'advantage-progress__label', progLabel));
            progHead.appendChild(makeEl('strong', 'advantage-progress__value', pct + '%'));
            var progTrack = makeEl('div', 'advantage-progress__track silk-track');
            progTrack.setAttribute('role', 'progressbar');
            progTrack.setAttribute('aria-label', progLabel);
            progTrack.setAttribute('aria-valuemin', '0');
            progTrack.setAttribute('aria-valuemax', '100');
            progTrack.setAttribute('aria-valuenow', String(pct));
            var eyelet = makeEl('span', 'silk-track__eyelet');
            eyelet.setAttribute('aria-hidden', 'true');
            progTrack.appendChild(eyelet);
            var warp = makeEl('span', 'silk-track__warp');
            warp.setAttribute('aria-hidden', 'true');
            ['25', '50', '75'].forEach(function (mark) {
                var tick = makeEl('i', 'silk-track__tick silk-track__tick--' + mark);
                warp.appendChild(tick);
            });
            progTrack.appendChild(warp);
            var progFill = makeEl('div', 'advantage-progress__fill silk-fill' + (pct <= 0 ? ' is-empty' : '') + (pct >= 100 ? ' is-complete' : ''));
            progFill.style.width = pct + '%';
            var clip = makeEl('span', 'silk-fill__clip');
            clip.setAttribute('aria-hidden', 'true');
            var braid = makeEl('span', 'silk-braid');
            ['under', 'shadow', 'a', 'b', 'c', 'glint'].forEach(function (layer) {
                braid.appendChild(makeEl('i', 'silk-strand silk-strand--' + layer));
            });
            clip.appendChild(braid);
            clip.appendChild(makeEl('span', 'silk-fill__sheen'));
            progFill.appendChild(clip);
            var knot = makeEl('span', 'silk-fill__knot');
            knot.setAttribute('aria-hidden', 'true');
            progFill.appendChild(knot);
            progTrack.appendChild(progFill);
            progWrap.appendChild(progHead);
            progWrap.appendChild(progTrack);
            body.appendChild(progWrap);
        }

        li.appendChild(idxCol);
        li.appendChild(body);
        return li;
    }

    function fetchJsonWithTimeout(url, options) {
        var controller = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = controller ? window.setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS) : 0;
        var fetchOpts = Object.assign({
            credentials: 'omit',
            cache: 'no-cache'
        }, options || {});
        if (controller) fetchOpts.signal = controller.signal;
        return fetch(url, fetchOpts).then(function (res) {
            if (!res.ok) {
                var err = new Error('HTTP ' + res.status);
                err.status = res.status;
                throw err;
            }
            return res.json();
        }).finally(function () {
            if (timer) window.clearTimeout(timer);
        });
    }

    function readLiveCache(repo) {
        try {
            var raw = window.localStorage.getItem(CACHE_KEY);
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            if (!parsed || parsed.repo !== repo || !Array.isArray(parsed.releases)) return null;
            return parsed;
        } catch (e) {
            return null;
        }
    }

    function writeLiveCache(repo, releases) {
        try {
            window.localStorage.setItem(CACHE_KEY, JSON.stringify({
                repo: repo,
                fetchedAt: Date.now(),
                releases: releases
            }));
        } catch (e) {
            /* 隐私模式或配额不足时静默忽略 */
        }
    }

    function initVault() {
        var root = document.getElementById('advantage-app');
        if (!root) return;

        var countEl = document.getElementById('vault-count');
        var totalSizeEl = document.getElementById('vault-total-size');
        var syncedEl = document.getElementById('vault-synced');
        var statusEl = document.getElementById('vault-status');
        var toolbarEl = document.getElementById('vault-toolbar');
        var searchInput = document.getElementById('vault-search');
        var sortBtns = Array.prototype.slice.call(root.querySelectorAll('[data-sort]'));
        var listEl = document.getElementById('vault-list');
        var emptyEl = document.getElementById('vault-empty');
        var emptyTitleEl = document.getElementById('vault-empty-title');
        var emptyDescEl = document.getElementById('vault-empty-desc');
        var errorEl = document.getElementById('vault-error');
        var refreshBtn = document.getElementById('vault-refresh');
        var retryBtn = document.getElementById('vault-retry');
        var repoLinkEl = document.getElementById('vault-repo-releases-link');

        var repo = cleanString(root.dataset.repo) || DEFAULT_REPO;
        // Keep off-screen silk animations out of the incoming page snapshot.
        var progressObserver = window.IntersectionObserver && new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                entry.target.classList.toggle('is-offscreen', !entry.isIntersecting);
            });
        }, { rootMargin: '48px 0px' });
        var state = {
            items: [],
            sort: 'latest',
            query: '',
            loading: false
        };

        function setStatus(text, show) {
            if (!statusEl) return;
            statusEl.textContent = text || '';
            statusEl.hidden = !show || !text;
        }

        function updateLedger(items, syncedStamp) {
            if (countEl) {
                countEl.textContent = items.length + ' 卷';
            }
            if (totalSizeEl) {
                var sum = 0;
                var hasBytes = false;
                for (var i = 0; i < items.length; i++) {
                    if (typeof items[i].sizeBytes === 'number' && Number.isFinite(items[i].sizeBytes)) {
                        sum += items[i].sizeBytes;
                        hasBytes = true;
                    }
                }
                totalSizeEl.textContent = hasBytes && sum > 0 ? formatBytes(sum) : '—';
            }
            if (syncedEl) {
                syncedEl.textContent = syncedStamp || formatBeijingTime(new Date().toISOString());
            }
        }

        function renderView() {
            var total = state.items.length;
            if (toolbarEl) {
                toolbarEl.hidden = total < 2;
            }
            var filtered = filterArchiveItems(state.items, state.query);
            var sorted = sortArchiveItems(filtered, state.sort);

            if (progressObserver) progressObserver.disconnect();
            listEl.replaceChildren();
            if (sorted.length > 0) {
                var frag = document.createDocumentFragment();
                for (var i = 0; i < sorted.length; i++) {
                    frag.appendChild(renderCard(sorted[i], i));
                }
                listEl.appendChild(frag);
                if (progressObserver) {
                    listEl.querySelectorAll('.silk-track').forEach(function (track) {
                        track.classList.add('is-offscreen');
                        progressObserver.observe(track);
                    });
                }
                listEl.hidden = false;
                emptyEl.hidden = true;
            } else {
                listEl.hidden = true;
                emptyEl.hidden = false;
                if (total > 0 && state.query.trim()) {
                    if (emptyTitleEl) emptyTitleEl.textContent = '未检索到匹配归档';
                    if (emptyDescEl) emptyDescEl.textContent = '请更换关键词或清空检索框，以查看全部已封存的 ZIP 压缩包。';
                } else {
                    if (emptyTitleEl) emptyTitleEl.textContent = '档案阁静候封存';
                    if (emptyDescEl) emptyDescEl.textContent = '当前尚未上架可下载的 ZIP 文件。待站主上传压缩包后，此处会自动陈列文件体积、更新日期与直链下载入口。';
                }
            }
        }

        async function loadVault(forceLive) {
            if (state.loading) return;
            state.loading = true;
            if (refreshBtn) {
                refreshBtn.disabled = true;
                refreshBtn.classList.add('is-spinning');
            }
            errorEl.hidden = true;
            setStatus(forceLive ? '正在实时核对 GitHub Releases…' : '正在读取站内归档名录…', Boolean(forceLive));

            var manifest = null;
            var snapshot = null;
            var liveReleases = null;
            var hadAnySuccess = false;
            var liveNote = '';

            // 1. 并行读取同源 files.json 与 releases-cache.json（零限流、秒开）
            var localResults = await Promise.all([
                fetchJsonWithTimeout('./files.json', { cache: forceLive ? 'no-store' : 'no-cache' })
                    .then(function (data) { hadAnySuccess = true; return data; })
                    .catch(function () { return null; }),
                fetchJsonWithTimeout('./releases-cache.json', { cache: forceLive ? 'no-store' : 'no-cache' })
                    .then(function (data) { hadAnySuccess = true; return data; })
                    .catch(function () { return null; })
            ]);

            manifest = localResults[0];
            snapshot = localResults[1];
            var localSuccess = Boolean(manifest || snapshot);

            if (manifest && cleanString(manifest.repo)) {
                repo = cleanString(manifest.repo);
            } else if (snapshot && cleanString(snapshot.repo)) {
                repo = cleanString(snapshot.repo);
            }
            if (repoLinkEl) {
                repoLinkEl.href = 'https://github.com/' + repo + '/releases';
            }

            var tagPrefix = manifest ? cleanString(manifest.releaseTagPrefix) : '';
            var manualItems = manifest && Array.isArray(manifest.items)
                ? manifest.items.map(normalizeManualItem).filter(Boolean)
                : [];
            var snapshotItems = snapshot && Array.isArray(snapshot.items)
                ? snapshot.items.map(normalizeManualItem).filter(Boolean)
                : [];

            // 2. 仅在用户主动刷新 (forceLive) 或两份同源快照均失败时，才请求 GitHub Releases API
            var shouldCallLive = Boolean(forceLive) || !localSuccess;
            if (shouldCallLive) {
                var cached = readLiveCache(repo);
                var apiUrl = 'https://api.github.com/repos/' + repo + '/releases?per_page=30';
                try {
                    var res = await fetchJsonWithTimeout(apiUrl, {
                        cache: forceLive ? 'no-store' : 'no-cache',
                        headers: { 'Accept': 'application/vnd.github+json' }
                    });
                    if (Array.isArray(res)) {
                        liveReleases = res;
                        writeLiveCache(repo, res);
                        hadAnySuccess = true;
                    }
                } catch (err) {
                    if (cached && Array.isArray(cached.releases)) {
                        liveReleases = cached.releases;
                        hadAnySuccess = true;
                    }
                    if (err && (err.status === 403 || err.status === 429)) {
                        liveNote = '（实时接口触发频次限制，已优先展示站内同步名录）';
                    } else if (localSuccess) {
                        liveNote = '（实时核对失败，已保留站内同步名录）';
                    }
                }
            }

            var liveItems = liveReleases
                ? parseGitHubReleases(liveReleases, { releaseTagPrefix: tagPrefix })
                : [];

            if (!hadAnySuccess) {
                state.loading = false;
                if (refreshBtn) {
                    refreshBtn.disabled = false;
                    refreshBtn.classList.remove('is-spinning');
                }
                setStatus('', false);
                listEl.hidden = true;
                emptyEl.hidden = true;
                errorEl.hidden = false;
                return;
            }

            state.items = mergeArchiveItems(manualItems, snapshotItems, liveItems);
            var syncedIso = (liveReleases || !snapshot || !snapshot.syncedAt)
                ? new Date().toISOString()
                : snapshot.syncedAt;
            var syncedStamp = formatBeijingTime(syncedIso);
            updateLedger(state.items, syncedStamp);
            renderView();

            if (state.items.length > 0) {
                setStatus('名录已核对完毕，共收录 ' + state.items.length + ' 份可下载的 ZIP 归档。' + liveNote, Boolean(forceLive || liveNote));
            } else {
                setStatus(liveNote ? '名录已核对' + liveNote : '', Boolean(liveNote));
            }

            state.loading = false;
            if (refreshBtn) {
                refreshBtn.disabled = false;
                refreshBtn.classList.remove('is-spinning');
            }
        }

        if (searchInput) {
            searchInput.addEventListener('input', function () {
                state.query = searchInput.value || '';
                renderView();
            });
        }

        sortBtns.forEach(function (btn) {
            btn.addEventListener('click', function () {
                var nextSort = btn.dataset.sort || 'latest';
                state.sort = nextSort;
                sortBtns.forEach(function (b) {
                    b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
                });
                renderView();
            });
        });

        if (refreshBtn) {
            refreshBtn.addEventListener('click', function () {
                loadVault(true);
            });
        }

        if (retryBtn) {
            retryBtn.addEventListener('click', function () {
                loadVault(true);
            });
        }

        loadVault(false);
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initVault);
        } else {
            initVault();
        }
    }
})();
