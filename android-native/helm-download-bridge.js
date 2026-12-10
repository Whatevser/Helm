(function () {
  if (window.__helmDownloadBridgeInstalled) return;
  window.__helmDownloadBridgeInstalled = true;

  var CHUNK_CHARS = 180000;

  function hasNativeDownloader() {
    return Boolean(
      window.HelmDownloader &&
        typeof window.HelmDownloader.beginBlobDownload === 'function' &&
        typeof window.HelmDownloader.appendBlobChunk === 'function' &&
        typeof window.HelmDownloader.finishBlobDownload === 'function'
    );
  }

  function sanitizeFilename(name, mimeType) {
    var clean = (name || '').trim().replace(/[\\/:*?"<>|\u0000-\u001F]+/g, '_');
    if (clean) return clean;
    var ext = 'bin';
    if (mimeType) {
      var lower = mimeType.toLowerCase();
      if (lower.indexOf('json') >= 0) ext = 'json';
      else if (lower.indexOf('csv') >= 0) ext = 'csv';
      else if (lower.indexOf('text/plain') >= 0) ext = 'txt';
      else if (lower.indexOf('html') >= 0) ext = 'html';
      else if (lower.indexOf('pdf') >= 0) ext = 'pdf';
      else if (lower.indexOf('zip') >= 0) ext = 'zip';
      else if (lower.indexOf('gzip') >= 0 || lower.indexOf('x-gzip') >= 0) ext = 'gz';
      else if (lower.indexOf('tar') >= 0) ext = 'tar';
      else if (lower.indexOf('png') >= 0) ext = 'png';
      else if (lower.indexOf('jpeg') >= 0 || lower.indexOf('jpg') >= 0) ext = 'jpg';
      else if (lower.indexOf('svg') >= 0) ext = 'svg';
      else if (lower.indexOf('xml') >= 0) ext = 'xml';
    }
    return 'download-' + Date.now() + '.' + ext;
  }

  function estimateBase64Bytes(b64) {
    if (!b64) return 0;
    var len = b64.length;
    var pad = 0;
    if (len >= 2 && b64.charAt(len - 1) === '=') pad++;
    if (len >= 2 && b64.charAt(len - 2) === '=') pad++;
    return Math.max(0, Math.floor((len * 3) / 4) - pad);
  }

  function streamBase64ToNative(base64, filename, mimeType, totalBytesHint) {
    if (!hasNativeDownloader()) return false;
    var safeName = sanitizeFilename(filename, mimeType);
    var safeMime = mimeType || 'application/octet-stream';
    var totalBytes =
      typeof totalBytesHint === 'number' && totalBytesHint > 0
        ? Math.round(totalBytesHint)
        : estimateBase64Bytes(base64);

    var transferId =
      typeof window.HelmDownloader.beginBlobDownloadWithSize === 'function'
        ? window.HelmDownloader.beginBlobDownloadWithSize(safeName, safeMime, totalBytes)
        : window.HelmDownloader.beginBlobDownload(safeName, safeMime);
    if (!transferId) return false;

    var offset = 0;
    function pumpNext() {
      try {
        if (offset >= base64.length) {
          window.HelmDownloader.finishBlobDownload(transferId);
          return;
        }
        var ok = window.HelmDownloader.appendBlobChunk(
          transferId,
          base64.slice(offset, offset + CHUNK_CHARS)
        );
        if (!ok) {
          if (typeof window.HelmDownloader.abortBlobDownload === 'function') {
            window.HelmDownloader.abortBlobDownload(transferId, 'Download cancelled or write failed');
          }
          return;
        }
        offset += CHUNK_CHARS;
        if (offset < base64.length) {
          window.setTimeout(pumpNext, 0);
        } else {
          window.HelmDownloader.finishBlobDownload(transferId);
        }
      } catch (err) {
        if (typeof window.HelmDownloader.abortBlobDownload === 'function') {
          window.HelmDownloader.abortBlobDownload(
            transferId,
            err && err.message ? err.message : 'Download stream error'
          );
        }
      }
    }

    pumpNext();
    return true;
  }

  function handleDataUrl(dataUrl, filename, mimeHint) {
    var commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return false;
    var meta = dataUrl.slice(5, commaIdx);
    var payload = dataUrl.slice(commaIdx + 1);
    var mimeType = mimeHint || (meta.split(';')[0] || 'application/octet-stream');
    var isBase64 = /;base64/i.test(meta);
    var base64 = isBase64 ? payload.replace(/\s+/g, '') : btoa(unescape(encodeURIComponent(decodeURIComponent(payload))));
    return streamBase64ToNative(base64, filename, mimeType, estimateBase64Bytes(base64));
  }

  function fetchBlobAndSend(blobUrl, filename, mimeHint) {
    if (!hasNativeDownloader()) return;
    if (typeof blobUrl === 'string' && blobUrl.indexOf('data:') === 0) {
      handleDataUrl(blobUrl, filename, mimeHint);
      return;
    }
    fetch(blobUrl)
      .then(function (res) {
        var mimeType = mimeHint || res.headers.get('content-type') || '';
        return res.blob().then(function (blob) {
          return {
            blob: blob,
            size: typeof blob.size === 'number' ? blob.size : -1,
            mimeType: mimeType || blob.type || 'application/octet-stream',
          };
        });
      })
      .then(function (item) {
        return new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onloadend = function () {
            var resStr = typeof reader.result === 'string' ? reader.result : '';
            var commaIdx = resStr.indexOf(',');
            if (commaIdx < 0) {
              reject(new Error('Failed to encode blob'));
              return;
            }
            streamBase64ToNative(resStr.slice(commaIdx + 1), filename, item.mimeType, item.size);
            resolve();
          };
          reader.onerror = function () {
            reject(new Error('Failed to read blob'));
          };
          reader.readAsDataURL(item.blob);
        });
      })
      .catch(function (err) {
        if (window.HelmDownloader && typeof window.HelmDownloader.reportDownloadError === 'function') {
          window.HelmDownloader.reportDownloadError(
            filename || 'download',
            err && err.message ? err.message : 'Unable to fetch blob download'
          );
        }
      });
  }

  // Called by native DownloadListener when WebView intercepts a blob: or data: URL
  window.__helmFetchBlobForDownload = function (url, filename, mimeType) {
    fetchBlobAndSend(url, filename, mimeType);
  };

  function interceptAnchorClick(anchor) {
    if (!anchor || !hasNativeDownloader()) return false;
    var href = anchor.getAttribute('href') || anchor.href || '';
    if (!href) return false;
    var isBlob = href.indexOf('blob:') === 0;
    var isData = href.indexOf('data:') === 0;
    var hasDownloadAttr = anchor.hasAttribute('download');

    if (isBlob || (isData && hasDownloadAttr)) {
      var suggested = anchor.getAttribute('download') || '';
      fetchBlobAndSend(href, suggested, '');
      return true;
    }
    return false;
  }

  // Capture user-triggered <a download href="blob:..."> clicks
  document.addEventListener(
    'click',
    function (ev) {
      var target = ev.target;
      while (target && target !== document) {
        if (target.tagName && target.tagName.toUpperCase() === 'A') {
          if (interceptAnchorClick(target)) {
            ev.preventDefault();
            ev.stopPropagation();
          }
          break;
        }
        target = target.parentNode;
      }
    },
    true
  );

  // Capture programmatic a.click() on detached anchors (common in React/Cockpit plugins)
  var origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (interceptAnchorClick(this)) {
      return;
    }
    return origClick.apply(this, arguments);
  };
})();
