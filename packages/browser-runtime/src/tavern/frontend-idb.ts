/**
 * Virtual IndexedDB shim emitted into the sandbox.
 *
 * A sandboxed iframe has an opaque origin, so the native IndexedDB API throws.
 * The shim implements the common open / createObjectStore / transaction / get /
 * put / delete / clear / deleteDatabase surface; record bytes travel through the
 * token-checked helper channel, never through the host origin's real database.
 */
export function indexedDbIframeSource(): string {
  return `(function (call, clone) {
  // The iframe has no same-origin storage; the shim keeps only the API shape
  // cards use and forwards keys/records over the helper channel.
  function idbRequest() {
    return {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null,
    };
  }
  function idbFire(request, result) {
    request.result = result;
    try { if (request.onsuccess) request.onsuccess({ target: request }); } catch (error) { console.error('[idb] onsuccess failed', error); }
  }
  function idbFail(request, error) {
    request.error = error;
    try { if (request.onerror) request.onerror({ target: request, error: error }); } catch (cause) { console.error('[idb] onerror failed', cause); }
  }
  // Rows written as plain objects are JSON-encoded by put() and tagged with
  // meta.format = 'json'. Binary rows keep their original key/bytes shape so
  // existing consumers (asset caches) are untouched.
  function decodeRecord(record) {
    if (record === null || typeof record !== 'object') return record;
    if (record.format !== 'json' || !(record.bytes instanceof ArrayBuffer)) return record;
    try {
      return JSON.parse(new TextDecoder().decode(new Uint8Array(record.bytes)));
    } catch (error) {
      console.error('[idb] failed to decode JSON record', error);
      return record;
    }
  }
  function indexKeyOf(record, keyPath) {
    if (keyPath === '' || record === null || typeof record !== 'object') return undefined;
    var path = String(keyPath).split('.');
    var cursor = record;
    for (var index = 0; index < path.length; index += 1) {
      if (cursor === null || typeof cursor !== 'object' || !(path[index] in cursor)) return undefined;
      cursor = cursor[path[index]];
    }
    return cursor;
  }
  function compareIdbKeys(left, right) {
    if (left === right) return 0;
    if (left === undefined) return 1;
    if (right === undefined) return -1;
    if (typeof left === 'number' && typeof right === 'number') return left - right;
    var leftText = String(left);
    var rightText = String(right);
    return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
  }
  function keyInRange(key, range) {
    if (range === undefined || range === null || typeof range !== 'object') return true;
    if (range.lower !== undefined) {
      var lower = compareIdbKeys(key, range.lower);
      if (lower < 0 || (range.lowerOpen === true && lower === 0)) return false;
    }
    if (range.upper !== undefined) {
      var upper = compareIdbKeys(key, range.upper);
      if (upper > 0 || (range.upperOpen === true && upper === 0)) return false;
    }
    return true;
  }
  function IdbKeyRange(lower, upper, lowerOpen, upperOpen) {
    this.lower = lower;
    this.upper = upper;
    this.lowerOpen = lowerOpen === true;
    this.upperOpen = upperOpen === true;
  }
  IdbKeyRange.only = function (value) { return new IdbKeyRange(value, value, false, false); };
  IdbKeyRange.lowerBound = function (value, open) { return new IdbKeyRange(value, undefined, open === true, true); };
  IdbKeyRange.upperBound = function (value, open) { return new IdbKeyRange(undefined, value, true, open === true); };
  IdbKeyRange.bound = function (lower, upper, lowerOpen, upperOpen) {
    return new IdbKeyRange(lower, upper, lowerOpen === true, upperOpen === true);
  };
  function readStoreEntries(db, storeName) {
    return call('idb.keys', { db: db.name, store: storeName }).then(function (value) {
      var keys = value && Array.isArray(value.keys) ? value.keys : [];
      return Promise.all(keys.map(function (key) {
        return call('idb.get', { db: db.name, store: storeName, key: key }).then(function (row) {
          var record = row && row.record !== undefined ? row.record : undefined;
          return { key: key, value: decodeRecord(record), raw: record };
        });
      }));
    });
  }
  function cursorEntries(db, storeName, indexKeyPath) {
    return readStoreEntries(db, storeName).then(function (entries) {
      var output = [];
      entries.forEach(function (entry) {
        var indexKey = indexKeyPath === '' ? entry.key : indexKeyOf(entry.value !== undefined ? entry.value : entry.raw, indexKeyPath);
        if (indexKey === undefined) return;
        output.push({ key: indexKey, primaryKey: entry.key, value: entry.value });
      });
      return output;
    });
  }
  function sortCursorEntries(entries, direction) {
    var sorted = entries.slice().sort(function (left, right) {
      return compareIdbKeys(left.key, right.key) || compareIdbKeys(left.primaryKey, right.primaryKey);
    });
    if (direction === 'prev' || direction === 'prevunique') sorted.reverse();
    if (direction === 'nextunique' || direction === 'prevunique') {
      var seen = {};
      sorted = sorted.filter(function (entry) {
        var key = String(entry.key);
        if (Object.prototype.hasOwnProperty.call(seen, key)) return false;
        seen[key] = true;
        return true;
      });
    }
    return sorted;
  }
  function IdbCursor(request, entries, direction, db, storeName, indexName, done) {
    var self = this;
    self.key = undefined;
    self.primaryKey = undefined;
    self.value = undefined;
    self.direction = direction || 'next';
    self._entries = sortCursorEntries(entries, self.direction);
    self._position = -1;
    self._request = request;
    function fire() {
      self._position += 1;
      if (self._position >= self._entries.length) {
        self.key = undefined;
        self.primaryKey = undefined;
        self.value = undefined;
        request.result = null;
        try { if (request.onsuccess) request.onsuccess({ target: request }); } catch (error) { console.error('[idb] cursor onsuccess failed', error); }
        if (typeof done === 'function') done();
        return;
      }
      var entry = self._entries[self._position];
      self.key = entry.key;
      self.primaryKey = entry.primaryKey;
      self.value = entry.value;
      request.result = self;
      try { if (request.onsuccess) request.onsuccess({ target: request }); } catch (error) { console.error('[idb] cursor onsuccess failed', error); }
    }
    self.continue = function () { fire(); };
    self.advance = function (count) {
      var steps = typeof count === 'number' && count > 0 ? count : 1;
      self._position += steps - 1;
      fire();
    };
    self.delete = function () {
      return call('idb.delete', { db: db.name, store: storeName, key: self.primaryKey });
    };
    self.update = function () {
      throw new Error('idb cursor.update is not supported in the virtual IndexedDB');
    };
    setTimeout(fire, 0);
  }
  function openIdbCursor(db, storeName, indexKeyPath, range, direction, transaction) {
    var request = idbRequest();
    var done = null;
    if (transaction) {
      transaction._track(new Promise(function (resolve) { done = resolve; }));
    }
    var promise = cursorEntries(db, storeName, indexKeyPath).then(function (entries) {
      var filtered = entries.filter(function (entry) { return keyInRange(entry.key, range); });
      new IdbCursor(request, filtered, direction, db, storeName, indexKeyPath, done);
    }, function (error) {
      idbFail(request, error);
    });
    if (transaction) transaction._track(promise);
    return request;
  }
  function IdbIndex(db, storeName, indexName, transaction) {
    var descriptor = db._stores[storeName] && db._stores[storeName].indexes ? db._stores[storeName].indexes[indexName] : undefined;
    this.db = db;
    this.storeName = storeName;
    this.name = indexName;
    this.transaction = transaction;
    this.keyPath = descriptor && typeof descriptor.keyPath === 'string' ? descriptor.keyPath : '';
    this.unique = descriptor ? descriptor.unique === true : false;
    this.multiEntry = descriptor ? descriptor.multiEntry === true : false;
  }
  IdbIndex.prototype.openCursor = function (range, direction) {
    return openIdbCursor(this.db, this.storeName, this.keyPath, range, direction, this.transaction);
  };
  IdbIndex.prototype._track = function (promise) {
    if (this.transaction) this.transaction._track(promise);
    return promise;
  };
  IdbIndex.prototype.openKeyCursor = function (range, direction) {
    var request = openIdbCursor(this.db, this.storeName, this.keyPath, range, direction, this.transaction);
    var original = request.onsuccess;
    request.onsuccess = function (event) {
      if (request.result) request.result.value = undefined;
      if (original) original(event);
    };
    return request;
  };
  IdbIndex.prototype.get = function (key) {
    var request = idbRequest();
    this._track(cursorEntries(this.db, this.storeName, this.keyPath).then(function (entries) {
      var hit = entries.filter(function (entry) { return compareIdbKeys(entry.key, key) === 0; })[0];
      idbFire(request, hit === undefined ? undefined : hit.value);
    }, function (error) { idbFail(request, error); }));
    return request;
  };
  IdbIndex.prototype.getAll = function (query, count) {
    var request = idbRequest();
    this._track(cursorEntries(this.db, this.storeName, this.keyPath).then(function (entries) {
      var values = entries.filter(function (entry) { return keyInRange(entry.key, query); }).map(function (entry) { return entry.value; });
      idbFire(request, typeof count === 'number' && count >= 0 ? values.slice(0, count) : values);
    }, function (error) { idbFail(request, error); }));
    return request;
  };
  IdbIndex.prototype.getAllKeys = function (query, count) {
    var request = idbRequest();
    this._track(cursorEntries(this.db, this.storeName, this.keyPath).then(function (entries) {
      var keys = entries.filter(function (entry) { return keyInRange(entry.key, query); }).map(function (entry) { return entry.key; });
      idbFire(request, typeof count === 'number' && count >= 0 ? keys.slice(0, count) : keys);
    }, function (error) { idbFail(request, error); }));
    return request;
  };
  IdbIndex.prototype.count = function (query) {
    var request = idbRequest();
    this._track(cursorEntries(this.db, this.storeName, this.keyPath).then(function (entries) {
      idbFire(request, entries.filter(function (entry) { return keyInRange(entry.key, query); }).length);
    }, function (error) { idbFail(request, error); }));
    return request;
  };
  function IdbDatabase(name) {
    var self = this;
    self.name = name;
    self.version = 0;
    self._stores = {};
    self._pending = [];
    self.objectStoreNames = {
      contains: function (storeName) { return Object.prototype.hasOwnProperty.call(self._stores, String(storeName)); },
      item: function (index) { return Object.keys(self._stores)[index] || null; },
      get length() { return Object.keys(self._stores).length; },
    };
  }
  function IdbStoreHandle(db, name) {
    this.db = db;
    this.name = name;
    this.keyPath = db._stores[name] && typeof db._stores[name].keyPath === 'string' ? db._stores[name].keyPath : '';
  }
  IdbStoreHandle.prototype.createIndex = function (indexName, keyPath, options) {
    var name = String(indexName);
    var descriptor = {
      keyPath: String(keyPath),
      unique: options && options.unique === true,
      multiEntry: options && options.multiEntry === true,
    };
    var store = this.db._stores[this.name];
    store.indexes[name] = descriptor;
    this.db._pending.push(call('idb.store.create', {
      db: this.db.name,
      store: this.name,
      keyPath: store.keyPath,
      indexes: store.indexes,
    }));
    return new IdbIndex(this.db, this.name, name, null);
  };
  IdbStoreHandle.prototype.deleteIndex = function (indexName) {
    var store = this.db._stores[this.name];
    delete store.indexes[String(indexName)];
    this.db._pending.push(call('idb.store.create', {
      db: this.db.name,
      store: this.name,
      keyPath: store.keyPath,
      indexes: store.indexes,
    }));
  };
  IdbDatabase.prototype.createObjectStore = function (storeName, options) {
    var name = String(storeName);
    var keyPath = options && typeof options.keyPath === 'string' ? options.keyPath : '';
    this._stores[name] = { keyPath: keyPath, indexes: {} };
    var dbName = this.name;
    var pending = call('idb.store.create', { db: dbName, store: name, keyPath: keyPath, indexes: {} });
    this._pending.push(pending);
    return new IdbStoreHandle(this, name);
  };
  IdbDatabase.prototype.transaction = function (storeNames, mode) {
    return new IdbTransaction(this, storeNames, mode);
  };
  IdbDatabase.prototype.close = function () {};
  function IdbTransaction(db, storeNames, mode) {
    var self = this;
    self.db = db;
    self.mode = mode === 'readwrite' ? 'readwrite' : 'readonly';
    self.oncomplete = null;
    self.onerror = null;
    self.onabort = null;
    self.error = null;
    self._pending = [];
    self._settled = false;
    self._drainQueued = false;
    self._storeNames = Array.isArray(storeNames) ? storeNames.map(String) : [String(storeNames)];
    self._schedule();
  }
  IdbTransaction.prototype._schedule = function () {
    var self = this;
    if (self._drainQueued || self._settled) return;
    self._drainQueued = true;
    // A macrotask gives the synchronous transaction body (objectStore().get/put
    // in a row, or get().onsuccess -> put()) time to register requests. The
    // drain loop re-checks after each batch, so follow-up puts are awaited too.
    setTimeout(function () {
      self._drainQueued = false;
      self._drain();
    }, 0);
  };
  IdbTransaction.prototype._drain = function () {
    var self = this;
    if (self._settled) return;
    if (self._pending.length === 0) {
      self._complete();
      return;
    }
    var batch = self._pending;
    self._pending = [];
    Promise.allSettled(batch).then(function (results) {
      if (self._settled) return;
      var failure = results.filter(function (result) { return result.status === 'rejected'; })[0];
      if (failure !== undefined) {
        self.error = failure.reason;
        self._settled = true;
        try { if (self.onerror) self.onerror({ target: self, error: self.error }); } catch (error) { console.error('[idb] tx onerror failed', error); }
        try { if (self.onabort) self.onabort({ target: self }); } catch (error) { console.error('[idb] tx onabort failed', error); }
        return;
      }
      self._drain();
    });
  };
  IdbTransaction.prototype._complete = function () {
    if (this._settled) return;
    this._settled = true;
    try { if (this.oncomplete) this.oncomplete({ target: this }); } catch (error) { console.error('[idb] tx oncomplete failed', error); }
  };
  IdbTransaction.prototype._track = function (promise) {
    this._pending.push(promise);
    this._schedule();
  };
  IdbTransaction.prototype.objectStore = function (storeName) {
    return new IdbObjectStore(this, String(storeName));
  };
  function IdbObjectStore(transaction, name) {
    this.transaction = transaction;
    this.name = name;
    var descriptor = transaction.db._stores[name];
    this.keyPath = descriptor && typeof descriptor.keyPath === 'string' ? descriptor.keyPath : '';
    this.indexNames = {
      contains: function (indexName) {
        return !!(descriptor && descriptor.indexes && descriptor.indexes[String(indexName)] !== undefined);
      },
      item: function (index) {
        var names = descriptor && descriptor.indexes ? Object.keys(descriptor.indexes) : [];
        return names[index] || null;
      },
      get length() { return descriptor && descriptor.indexes ? Object.keys(descriptor.indexes).length : 0; },
    };
  }
  IdbObjectStore.prototype.index = function (indexName) {
    return new IdbIndex(this.transaction.db, this.name, String(indexName), this.transaction);
  };
  IdbObjectStore.prototype.openCursor = function (range, direction) {
    return openIdbCursor(this.transaction.db, this.name, '', range, direction, this.transaction);
  };
  IdbObjectStore.prototype.openKeyCursor = function (range, direction) {
    var request = openIdbCursor(this.transaction.db, this.name, '', range, direction, this.transaction);
    var original = request.onsuccess;
    request.onsuccess = function (event) {
      if (request.result) request.result.value = undefined;
      if (original) original(event);
    };
    return request;
  };
  IdbObjectStore.prototype.get = function (key) {
    var request = idbRequest();
    var tx = this.transaction;
    var promise = call('idb.get', { db: tx.db.name, store: this.name, key: key }).then(function (value) {
      var record = value && value.record !== undefined ? value.record : undefined;
      idbFire(request, decodeRecord(record));
      return record;
    }, function (error) {
      idbFail(request, error);
      throw error;
    });
    tx._track(promise);
    return request;
  };
  // getAll / getAllKeys back ordinary object-store usage: some card frontends
  // keep their history table as plain rows (keyPath such as chatId / key)
  // instead of binary blobs.
  IdbObjectStore.prototype.getAll = function () {
    var request = idbRequest();
    var tx = this.transaction;
    var self = this;
    var promise = call('idb.keys', { db: tx.db.name, store: this.name }).then(function (value) {
      var keys = value && Array.isArray(value.keys) ? value.keys : [];
      return Promise.all(keys.map(function (key) {
        return call('idb.get', { db: tx.db.name, store: self.name, key: key }).then(function (row) {
          var record = row && row.record !== undefined ? row.record : undefined;
          return decodeRecord(record);
        });
      })).then(function (records) {
        idbFire(request, records);
        return records;
      });
    }, function (error) {
      idbFail(request, error);
      throw error;
    });
    tx._track(promise);
    return request;
  };
  IdbObjectStore.prototype.getAllKeys = function () {
    var request = idbRequest();
    var tx = this.transaction;
    var promise = call('idb.keys', { db: tx.db.name, store: this.name }).then(function (value) {
      var keys = value && Array.isArray(value.keys) ? value.keys : [];
      idbFire(request, keys);
      return keys;
    }, function (error) {
      idbFail(request, error);
      throw error;
    });
    tx._track(promise);
    return request;
  };
  IdbObjectStore.prototype.put = function (value, explicitKey) {
    var request = idbRequest();
    var tx = this.transaction;
    var record = value && typeof value === 'object' ? value : null;
    // Two record shapes share this bridge:
    // - binary rows (asset caches) carry an ArrayBuffer bytes field;
    // - ordinary object stores carry plain values with a keyPath such as
    //   chatId / key.
    // The host always persists bytes, so object rows are JSON-encoded and tagged
    // in metadata; get() decodes them back into the original value.
    var bytes = record !== null ? record.bytes : null;
    if (ArrayBuffer.isView(bytes)) bytes = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    var binary = bytes instanceof ArrayBuffer;
    var key = explicitKey;
    var meta = {};
    if (binary) {
      if (record !== null) {
        Object.keys(record).forEach(function (name) {
          if (name !== 'bytes') meta[name] = clone(record[name]);
        });
      }
      if (key === undefined && record !== null && record.key !== undefined) key = record.key;
    } else {
      if (record === null) {
        var typeError = new Error('idb.put requires an object record');
        idbFail(request, typeError);
        tx._track(Promise.reject(typeError));
        return request;
      }
      if (key === undefined && this.keyPath !== '') {
        var path = String(this.keyPath).split('.');
        var cursor = record;
        for (var index = 0; index < path.length; index += 1) {
          if (cursor === null || typeof cursor !== 'object' || !(path[index] in cursor)) { cursor = undefined; break; }
          cursor = cursor[path[index]];
        }
        key = cursor;
      }
      if (key === undefined || key === null || (typeof key !== 'string' && typeof key !== 'number')) {
        var keyError = new Error('idb.put requires a key (pass it directly or provide a valid keyPath)');
        idbFail(request, keyError);
        tx._track(Promise.reject(keyError));
        return request;
      }
      var encoded = new TextEncoder().encode(JSON.stringify(record));
      bytes = encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
      meta.format = 'json';
    }
    var promise = call('idb.put', { db: tx.db.name, store: this.name, key: key, meta: meta, bytes: bytes }, [bytes]).then(function (result) {
      idbFire(request, key);
      return result;
    }, function (cause) {
      idbFail(request, cause);
      throw cause;
    });
    tx._track(promise);
    return request;
  };
  IdbObjectStore.prototype.delete = function (key) {
    var request = idbRequest();
    var tx = this.transaction;
    var promise = call('idb.delete', { db: tx.db.name, store: this.name, key: key }).then(function (result) {
      idbFire(request, undefined);
      return result;
    }, function (error) {
      idbFail(request, error);
      throw error;
    });
    tx._track(promise);
    return request;
  };
  IdbObjectStore.prototype.clear = function () {
    var request = idbRequest();
    var tx = this.transaction;
    var promise = call('idb.clear', { db: tx.db.name, store: this.name }).then(function (result) {
      idbFire(request, undefined);
      return result;
    }, function (error) {
      idbFail(request, error);
      throw error;
    });
    tx._track(promise);
    return request;
  };
  var idbShim = {
    cmp: compareIdbKeys,
    open: function (name, version) {
      var request = idbRequest();
      var db = new IdbDatabase(String(name));
      call('idb.open', { name: String(name), version: version }).then(function (value) {
        db.version = value && typeof value.version === 'number' ? value.version : 0;
        var stores = value && Array.isArray(value.stores) ? value.stores : [];
        var keyPaths = value && value.storeKeyPaths && typeof value.storeKeyPaths === 'object' ? value.storeKeyPaths : {};
        var storeIndexes = value && value.storeIndexes && typeof value.storeIndexes === 'object' ? value.storeIndexes : {};
        stores.forEach(function (storeName) {
          var storeKeyPath = keyPaths[String(storeName)];
          var indexes = storeIndexes[String(storeName)];
          db._stores[String(storeName)] = {
            keyPath: typeof storeKeyPath === 'string' ? storeKeyPath : '',
            indexes: indexes && typeof indexes === 'object' ? indexes : {},
          };
        });
        var previousVersion = value && typeof value.previousVersion === 'number' ? value.previousVersion : 0;
        var requested = typeof version === 'number' && version > 0 ? version : 1;
        request.result = db;
        if (requested > previousVersion && request.onupgradeneeded) {
          try {
            request.onupgradeneeded({ target: request, oldVersion: previousVersion, newVersion: requested });
          } catch (error) {
            idbFail(request, error);
            return;
          }
        }
        Promise.all(db._pending).then(function () { idbFire(request, db); }, function (error) { idbFail(request, error); });
      }, function (error) { idbFail(request, error); });
      return request;
    },
    deleteDatabase: function (name) {
      var request = idbRequest();
      call('idb.delete-db', { db: String(name) }).then(function () { idbFire(request, undefined); }, function (error) { idbFail(request, error); });
      return request;
    },
  };
  try {
    Object.defineProperty(window, 'indexedDB', { value: idbShim, configurable: true });
  } catch (_) {
    try { window.indexedDB = idbShim; } catch (_) {}
  }
  try {
    Object.defineProperty(window, 'IDBKeyRange', { value: IdbKeyRange, configurable: true });
  } catch (_) {
    try { window.IDBKeyRange = IdbKeyRange; } catch (_) {}
  }

})(call, clone);
`
}
