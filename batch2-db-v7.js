
// db.js - IRA storage and backup (Step 1: storage foundation)
var IRADB = (function () {
  "use strict";

  var DB_NAME = "ira-delete-test-db";
  var DB_VERSION = 2;
  var STORE = "records"; // the original box: works exactly as before
  var BOXES = ["projects", "tasks", "history", "approvals", "reports"];
  var META = "meta"; // keeps this device's own ID (never put in backups)
  var FORMAT_VERSION = 2;
  var STATUSES = ["Draft", "Waiting for approval", "Approved", "Done"];
  var APPROVAL_STATUSES = ["Waiting for approval", "Approved"];
  var dbPromise = null;
  var deviceIdPromise = null;

  // ---------- opening the storage ----------

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error("Storage not supported"));
        return;
      }
      var req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        // Only ADD boxes. Existing boxes and their data are never touched.
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "key" });
        }
        BOXES.forEach(function (name) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: "id" });
          }
        });
        if (!db.objectStoreNames.contains(META)) {
          db.createObjectStore(META, { keyPath: "key" });
        }
      };
      req.onsuccess = function () {
        var db = req.result;
        db.onversionchange = function () {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () {
        reject(new Error("Please close other IRA tabs and try again."));
      };
    });
    dbPromise.catch(function () { dbPromise = null; });
    return dbPromise;
  }

  // ---------- small helpers ----------

  function two(n) { return n < 10 ? "0" + n : "" + n; }
  function nowISO() { return new Date().toISOString(); }
  function isPlainObject(x) {
    return x !== null && typeof x === "object" && !Array.isArray(x);
  }
  function isBox(name) { return BOXES.indexOf(name) !== -1; }
  function isDateText(s) {
    return typeof s === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(s) &&
      !isNaN(Date.parse(s));
  }
  function copyOf(obj) {
    var c = {};
    Object.keys(obj).forEach(function (k) { c[k] = obj[k]; });
    return c;
  }

  // ---------- unique IDs ----------

  function newId() {
    var c = window.crypto;
    if (c && typeof c.randomUUID === "function") {
      return c.randomUUID();
    }
    if (c && typeof c.getRandomValues === "function") {
      var b = new Uint8Array(16);
      c.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      var h = [];
      for (var i = 0; i < 16; i++) h.push((b[i] + 256).toString(16).slice(1));
      return h.slice(0, 4).join("") + "-" + h.slice(4, 6).join("") + "-" +
        h.slice(6, 8).join("") + "-" + h.slice(8, 10).join("") + "-" +
        h.slice(10, 16).join("");
    }
    throw new Error("This phone cannot make safe unique IDs, so nothing was saved.");
  }

  function getDeviceId() {
    if (deviceIdPromise) return deviceIdPromise;
    deviceIdPromise = open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(META, "readwrite");
        var store = tx.objectStore(META);
        var found = null;
        var req = store.get("device-id");
        req.onsuccess = function () {
          if (req.result && req.result.value) {
            found = req.result.value;
            return;
          }
          try {
            found = newId();
          } catch (e) {
            tx.abort();
            reject(e);
            return;
          }
          store.put({ key: "device-id", value: found });
        };
        tx.oncomplete = function () { resolve(found); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () {
          reject(tx.error || new Error("Could not save the device ID"));
        };
      });
    });
    deviceIdPromise.catch(function () { deviceIdPromise = null; });
    return deviceIdPromise;
  }

  // ---------- the original box (unchanged behaviour) ----------

  function save(key, value) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put({ key: key, value: value });
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function load(key) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
        req.onsuccess = function () {
          resolve(req.result ? req.result.value : null);
        };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function getAllFrom(name) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction(name, "readonly").objectStore(name).getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function loadAll() {
    return getAllFrom(STORE);
  }

  // ---------- the new boxes ----------

  function getRecord(box, id) {
    if (!isBox(box)) return Promise.reject(new Error("Unknown storage box: " + box));
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction(box, "readonly").objectStore(box).get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  // Lists records of one box, oldest first. Deleted ones are hidden
  // unless includeDeleted is true.
  function listRecords(box, includeDeleted) {
    if (!isBox(box)) return Promise.reject(new Error("Unknown storage box: " + box));
    return getAllFrom(box).then(function (list) {
      var out = list.filter(function (r) { return includeDeleted || !r.deleted; });
      out.sort(function (a, b) {
        if (a.createdAt < b.createdAt) return -1;
        if (a.createdAt > b.createdAt) return 1;
        return 0;
      });
      return out;
    });
  }

  // Adds a brand new record. Uses add(), so it can never overwrite
  // an existing record, even if two IDs were ever the same.
  function insert(box, fields) {
    return getDeviceId().then(function (deviceId) {
      var src = isPlainObject(fields) ? fields : {};
      var rec = copyOf(src);
      var now = nowISO();
      rec.id = newId();
      rec.createdAt = now;
      rec.updatedAt = now;
      rec.project = typeof src.project === "string" ? src.project : "";
      rec.deviceId = deviceId;
      rec.deleted = false;
      rec.deletedAt = null;
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(box, "readwrite");
          tx.objectStore(box).add(rec);
          tx.oncomplete = function () { resolve(rec); };
          tx.onerror = function () { reject(tx.error); };
          tx.onabort = function () {
            reject(tx.error || new Error("Could not save this record"));
          };
        });
      });
    });
  }

  // Changes one existing record inside a single safe step.
  function modify(box, id, mutate) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(box, "readwrite");
        var store = tx.objectStore(box);
        var result = null;
        var req = store.get(id);
        req.onsuccess = function () {
          if (!req.result) {
            tx.abort();
            reject(new Error("Record not found"));
            return;
          }
          try {
            result = mutate(copyOf(req.result));
          } catch (e) {
            tx.abort();
            reject(e);
            return;
          }
          store.put(result);
        };
        tx.oncomplete = function () { resolve(result); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () {
          reject(tx.error || new Error("Could not save this change"));
        };
      });
    });
  }

  function createRecord(box, fields) {
    if (!isBox(box)) return Promise.reject(new Error("Unknown storage box: " + box));
    if (box === "approvals") {
      return Promise.reject(new Error("Approvals are made only with requestApproval"));
    }
    var f = isPlainObject(fields) ? copyOf(fields) : {};
    if (box === "tasks") {
      if (f.status === undefined) f.status = "Draft";
      if (f.status !== "Draft") {
        return Promise.reject(new Error("A new task always starts as Draft"));
      }
    }
    return insert(box, f);
  }

  var LOCKED = ["id", "createdAt", "deviceId", "deleted", "deletedAt", "updatedAt"];

  function updateRecord(box, id, changes) {
    if (!isBox(box)) return Promise.reject(new Error("Unknown storage box: " + box));
    var c = isPlainObject(changes) ? changes : {};
    if (box === "tasks" && "status" in c) {
      return Promise.reject(new Error("Task status changes only through the approval steps"));
    }
    if (box === "approvals" && ("status" in c || "approvedAt" in c || "taskId" in c || "voided" in c)) {
      return Promise.reject(new Error("Approvals change only through the approval steps"));
    }
    return modify(box, id, function (r) {
      if (r.deleted) throw new Error("This record is deleted");
      Object.keys(c).forEach(function (k) {
        if (LOCKED.indexOf(k) === -1) r[k] = c[k];
      });
      r.updatedAt = nowISO();
      return r;
    });
  }

  // "Delete" only sets a mark. The record stays stored and in backups.
  function markDeleted(box, id) {
    if (!isBox(box)) return Promise.reject(new Error("Unknown storage box: " + box));
    return modify(box, id, function (r) {
      var now = nowISO();
      r.deleted = true;
      r.deletedAt = now;
      r.updatedAt = now;
      return r;
    });
  }

  // Bring back a hidden item. It never runs anything.
  // A task that was waiting or approved goes back to Draft.
  function restoreRecord(box, id) {
    if (["projects", "tasks", "reports"].indexOf(box) === -1) {
      return Promise.reject(new Error("This cannot be brought back"));
    }
    // For a project, first send its approved or waiting tasks back to Draft.
    // The project reappears only after that has worked.
    var first = Promise.resolve();
    if (box === "projects") {
      first = listRecords("tasks", true).then(function (tasks) {
        return tasks.filter(function (t) {
          return t.project === id &&
            (t.status === "Approved" || t.status === "Waiting for approval");
        }).reduce(function (chain, t) {
          return chain.then(function () {
            return modify("tasks", t.id, function (r) {
              r.status = "Draft";
              r.updatedAt = nowISO();
              return r;
            });
          });
        }, Promise.resolve());
      });
    }
    return first.then(function () { return modify(box, id, function (r) {
      r.deleted = false;
      r.deletedAt = null;
      if (box === "tasks" && (r.status === "Approved" || r.status === "Waiting for approval")) {
        r.status = "Draft";
      }
      r.updatedAt = nowISO();
      return r;
    }); });
  }

  // ---------- approvals and the approval gate ----------

  function requestApproval(taskId, description) {
    return Promise.all([getRecord("tasks", taskId), listRecords("projects", true)]).then(function (res) {
      var task = res[0];
      if (!task || task.deleted) throw new Error("Task not found");
      if (res[1].some(function (p) { return p.id === task.project && p.deleted; })) {
        throw new Error("The project is deleted");
      }
      if (task.status !== "Draft") {
        throw new Error("Only a Draft task can ask for approval");
      }
      return modify("tasks", taskId, function (r) {
        r.status = "Waiting for approval";
        r.updatedAt = nowISO();
        return r;
      }).then(function () {
        return insert("approvals", {
          project: task.project,
          taskId: taskId,
          description: typeof description === "string" ? description : "",
          status: "Waiting for approval",
          approvedAt: null
        });
      });
    });
  }

  // Only call this from a screen where the person taps "Approve".
  function approve(approvalId) { return decide(approvalId, "Approved"); }
  // A rejected request stays in history; its task goes back to Draft.
  function reject(approvalId) { return decide(approvalId, "Rejected"); }

  function decide(approvalId, verdict) {
    return getRecord("approvals", approvalId).then(function (a) {
      if (!a || a.deleted) throw new Error("Approval not found");
      if (a.voided) throw new Error("This request is from before an import. Ask again");
      if (a.status !== "Waiting for approval") {
        throw new Error("This approval is not waiting");
      }
      // Check everything before writing: only the newest request of a task
      // that is still waiting, in a project that is not deleted.
      return Promise.all([getRecord("tasks", a.taskId), listRecords("approvals", false),
        listRecords("projects", true)]).then(function (res) {
      var task = res[0];
      if (!task || task.deleted || task.status !== "Waiting for approval") {
        throw new Error("The task is not waiting for approval");
      }
      if (res[2].some(function (p) { return p.id === task.project && p.deleted; })) {
        throw new Error("The project is deleted");
      }
      if (res[1].some(function (o) {
        return !o.voided && o.taskId === a.taskId && o.id !== a.id && o.createdAt >= a.createdAt;
      })) {
        throw new Error("This is an old request. Approve the newest one");
      }
      return modify("approvals", approvalId, function (r) {
        var now = nowISO();
        r.status = verdict;
        r.approvedAt = verdict === "Approved" ? now : null;
        r.updatedAt = now;
        return r;
      }).then(function (done) {
        return modify("tasks", a.taskId, function (t) {
          if (t.deleted || t.status !== "Waiting for approval") {
            throw new Error("The task is not waiting for approval");
          }
          t.status = verdict === "Approved" ? "Approved" : "Draft";
          t.updatedAt = nowISO();
          return t;
        }).then(function () { return done; });
      });
      });
    });
  }

  // Fails closed: anything missing, wrong or unreadable means "not allowed".
  function checkGate(taskId) {
    function refuse(reason) { return { allowed: false, reason: reason }; }
    if (typeof taskId !== "string" || taskId === "") {
      return Promise.resolve(refuse("no task given"));
    }
    return Promise.all([getRecord("tasks", taskId), listRecords("approvals", false),
      listRecords("projects", true)])
      .then(function (res) {
        var task = res[0];
        if (task && res[2].some(function (p) { return p.id === task.project && p.deleted; })) {
          return refuse("project is deleted");
        }
        if (!task) return refuse("task not found");
        if (task.deleted) return refuse("task is deleted");
        if (task.status !== "Approved") {
          return refuse("task is not approved (status: " + task.status + ")");
        }
        var mine = res[1].filter(function (a) { return a.taskId === taskId && !a.voided; });
        if (!mine.length) return refuse("no approval record");
        mine.sort(function (a, b) {
          if (a.createdAt < b.createdAt) return 1;
          if (a.createdAt > b.createdAt) return -1;
          return 0;
        });
        var latest = mine[0];
        if (latest.status !== "Approved") return refuse("latest approval is not Approved");
        if (!isDateText(latest.approvedAt)) return refuse("approval has no valid time");
        return { allowed: true, reason: "approved at " + latest.approvedAt };
      })
      .catch(function () {
        return refuse("the check failed, so it was refused");
      });
  }

  // Runs an action only if the gate allows it. Otherwise it never runs.
  function runIfApproved(taskId, action) {
    return checkGate(taskId).then(function (g) {
      if (!g.allowed) throw new Error("Not allowed: " + g.reason);
      if (typeof action !== "function") throw new Error("No action was given");
      return Promise.resolve().then(action);
    });
  }

  // ---------- backup: export ----------

  function buildBackup() {
    var jobs = [getAllFrom(STORE), getDeviceId()];
    BOXES.forEach(function (n) { jobs.push(getAllFrom(n)); });
    return Promise.all(jobs).then(function (r) {
      var boxes = {};
      var count = r[0].length;
      BOXES.forEach(function (n, i) {
        boxes[n] = r[i + 2];
        count += r[i + 2].length;
      });
      return {
        data: {
          app: "IRA",
          formatVersion: FORMAT_VERSION,
          createdAt: new Date().toString(),
          deviceId: r[1],
          records: r[0],
          boxes: boxes
        },
        count: count
      };
    });
  }

  function downloadJson(data, prefix) {
    var d = new Date();
    var stamp = d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" +
      two(d.getDate()) + "_" + two(d.getHours()) + "-" + two(d.getMinutes());
    var blob = new Blob([JSON.stringify(data, null, 2)],
      { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = prefix + stamp + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return a.download;
  }

  function exportBackup() {
    return buildBackup().then(function (b) {
      var name = downloadJson(b.data, "TEST-IRA-backup-");
      return { fileName: name, count: b.count };
    });
  }

  // ---------- backup: import (checked first, then all-or-nothing) ----------

  function validateBoxRecord(box, r, i, seen) {
    var where = "Backup problem in " + box + ", item " + (i + 1) + ": ";
    if (!isPlainObject(r)) throw new Error(where + "not valid");
    if (typeof r.id !== "string" || r.id === "" || r.id.length > 100) {
      throw new Error(where + "missing ID");
    }
    if (seen[r.id]) throw new Error(where + "same ID used twice");
    seen[r.id] = true;
    if (!isDateText(r.createdAt) || !isDateText(r.updatedAt)) {
      throw new Error(where + "missing time");
    }
    if (typeof r.deleted !== "boolean") throw new Error(where + "missing deleted mark");
    if (r.deleted && !isDateText(r.deletedAt)) {
      throw new Error(where + "deleted without a time");
    }
    if (typeof r.project !== "string") throw new Error(where + "missing project");
    if (typeof r.deviceId !== "string" || r.deviceId === "") {
      throw new Error(where + "missing device");
    }
    if (box === "tasks" && STATUSES.indexOf(r.status) === -1) {
      throw new Error(where + "unknown status");
    }
    if (box === "approvals") {
      if (APPROVAL_STATUSES.indexOf(r.status) === -1 && r.status !== "Rejected") {
        throw new Error(where + "unknown approval status");
      }
      if (typeof r.taskId !== "string" || r.taskId === "") {
        throw new Error(where + "missing task");
      }
      if (r.status === "Approved" && !isDateText(r.approvedAt)) {
        throw new Error(where + "approved without a time");
      }
      if (r.status !== "Approved" && r.approvedAt !== null && r.approvedAt !== undefined) {
        throw new Error(where + "approval time without approval");
      }
    }
  }

  // Reads the whole file in memory and checks everything.
  // Nothing is saved here.
  function validateBackup(data) {
    var bad = "This is not an IRA backup file";
    if (!isPlainObject(data) || data.app !== "IRA") throw new Error(bad);
    var version = data.formatVersion === undefined ? 1 : data.formatVersion;
    if (typeof version !== "number" || version < 1 || Math.floor(version) !== version) {
      throw new Error(bad);
    }
    if (version > FORMAT_VERSION) {
      throw new Error("This backup is from a newer IRA. Please update IRA first.");
    }
    if (!Array.isArray(data.records)) throw new Error(bad);
    data.records.forEach(function (r, i) {
      if (!isPlainObject(r) || typeof r.key !== "string" || r.key === "" || !("value" in r)) {
        throw new Error("Backup problem in the original box, item " + (i + 1));
      }
    });
    var boxes = {};
    var count = data.records.length;
    if (version >= 2) {
      var given = data.boxes === undefined ? {} : data.boxes;
      if (!isPlainObject(given)) throw new Error(bad);
      Object.keys(given).forEach(function (n) {
        if (!isBox(n)) throw new Error("Backup problem: unknown box " + n);
      });
      BOXES.forEach(function (n) {
        var list = given[n];
        if (list === undefined) { boxes[n] = []; return; }
        if (!Array.isArray(list)) throw new Error("Backup problem in " + n);
        var seen = {};
        list.forEach(function (r, i) { validateBoxRecord(n, r, i, seen); });
        boxes[n] = list;
        count += list.length;
      });
    } else {
      BOXES.forEach(function (n) { boxes[n] = []; });
    }
    return { records: data.records, boxes: boxes, count: count };
  }

  function readFileText(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error("Could not read this file")); };
      reader.readAsText(file);
    });
  }

  // Saves a copy of the current data first. If this fails, the import stops.
  function safetyBackup() {
    return buildBackup().then(function (b) {
      if (b.count === 0) return false; // nothing on this phone to protect
      downloadJson(b.data, "TEST-IRA-safety-backup-");
      return true;
    }).catch(function () {
      throw new Error("Safety backup failed, so the import was cancelled. Nothing was changed.");
    });
  }

  // One single transaction: either everything is saved, or nothing is.
  function writeImport(parsed) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var failed = false;
        var skipped = 0;
        var tx;
        function fail() {
          if (failed) return;
          failed = true;
          try { tx.abort(); } catch (e) { /* already finished */ }
          reject(new Error("Import failed. Nothing was changed."));
        }
        try {
          tx = db.transaction([STORE].concat(BOXES), "readwrite");
          tx.oncomplete = function () {
            if (!failed) resolve({ skipped: skipped });
          };
          tx.onabort = function () {
            if (!failed) {
              failed = true;
              reject(new Error("Import failed. Nothing was changed."));
            }
          };
          var main = tx.objectStore(STORE);
          parsed.records.forEach(function (r) {
            main.put({ key: r.key, value: r.value });
          });
          BOXES.forEach(function (name) {
            var store = tx.objectStore(name);
            parsed.boxes[name].forEach(function (rec) {
              var g = store.get(rec.id);
              g.onsuccess = function () {
                try {
                  var cur = g.result;
                  // newer changed-time wins; older data never covers newer data
                  if (!cur || Date.parse(rec.updatedAt) > Date.parse(cur.updatedAt)) {
                    store.put(rec);
                  } else {
                    skipped++;
                  }
                } catch (e) {
                  fail(e);
                }
              };
            });
          });
          // After everything is written, take away all current permissions.
          // Same transaction: if this fails, the whole import is undone.
          var last = tx.objectStore("tasks").count();
          last.onsuccess = function () {
            clearPermissions("tasks", function (t) {
              if (APPROVAL_STATUSES.indexOf(t.status) === -1) return false;
              t.status = "Draft";
              t.updatedAt = nowISO();
              return true;
            });
            clearPermissions("approvals", function (a) {
              if (a.voided) return false;
              a.voided = true; // history (status and time) is kept
              return true;
            });
          };
          function clearPermissions(name, change) {
            var store = tx.objectStore(name);
            var all = store.getAll();
            all.onsuccess = function () {
              try {
                all.result.forEach(function (r) { if (change(r)) store.put(r); });
              } catch (e) {
                fail(e);
              }
            };
          }
        } catch (e) {
          fail(e);
        }
      });
    });
  }

  function importBackup(file) {
    return readFileText(file).then(function (text) {
      var data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        throw new Error("Could not read this file");
      }
      return validateBackup(data);
    }).then(function (parsed) {
      return safetyBackup().then(function (madeCopy) {
        return writeImport(parsed).then(function (res) {
          return { count: parsed.count, skipped: res.skipped, safetyCopy: madeCopy };
        });
      });
    });
  }

  function keepStorageSafe() {
    if (navigator.storage && navigator.storage.persist) {
      return navigator.storage.persist();
    }
    return Promise.resolve(false);
  }

  return {
    // original functions (same names as before)
    save: save,
    load: load,
    loadAll: loadAll,
    exportBackup: exportBackup,
    importBackup: importBackup,
    keepStorageSafe: keepStorageSafe,
    // new in Step 1
    newId: newId,
    getDeviceId: getDeviceId,
    createRecord: createRecord,
    getRecord: getRecord,
    listRecords: listRecords,
    restoreRecord: restoreRecord,
    updateRecord: updateRecord,
    markDeleted: markDeleted,
    requestApproval: requestApproval,
    approve: approve,
    reject: reject,
    checkGate: checkGate,
    runIfApproved: runIfApproved,
    STATUSES: STATUSES
  };
})();
