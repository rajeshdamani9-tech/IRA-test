
(function () {
  function start() {
    var screen = document.createElement("div");
    screen.hidden = true;
    document.body.appendChild(screen);

    function addSettingsTools(note, back) {
      note.textContent = "Backup and storage";

      var status = document.createElement("p");
      var taskStatus = document.createElement("p");

      var exportBtn = document.createElement("button");
      exportBtn.className = "card";
      exportBtn.dataset.action = "export";
      exportBtn.textContent = "Export Backup";

      var importBtn = document.createElement("button");
      importBtn.className = "card";
      importBtn.dataset.action = "import";
      importBtn.textContent = "Import Backup";

      var testBtn = document.createElement("button");
      testBtn.className = "card";
      testBtn.dataset.action = "test";
      testBtn.textContent = "Save Storage Test";

      var taskBtn = document.createElement("button");
      taskBtn.className = "card";
      taskBtn.dataset.action = "task-test";
      taskBtn.textContent = "Save Test Task";

      var delBtn = document.createElement("button");
      delBtn.className = "card";
      delBtn.dataset.action = "task-delete";
      delBtn.textContent = "Delete Test Task";

      var fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = ".json,application/json";
      fileInput.style.display = "none";

      screen.insertBefore(status, back);
      screen.insertBefore(taskStatus, back);
      screen.insertBefore(exportBtn, back);
      screen.insertBefore(importBtn, back);
      screen.insertBefore(testBtn, back);
      screen.insertBefore(taskBtn, back);
      screen.insertBefore(delBtn, back);
      screen.insertBefore(fileInput, back);

      if (!window.IRADB) {
        status.textContent = "Storage file (db.js) did not load.";
        return;
      }

      IRADB.keepStorageSafe();

      IRADB.load("storage-test").then(function (v) {
        status.textContent = v ? "Last test saved: " + v : "No test saved yet.";
      }, function () {
        status.textContent = "Storage is not available.";
      });

      // ----- test tasks (Step 1 check of the new storage boxes) -----

      var newTools = typeof IRADB.createRecord === "function";

      function showTaskCounts(prefix) {
        return IRADB.listRecords("tasks", true).then(function (list) {
          var mine = list.filter(function (t) { return t.title === "Test task"; });
          var deleted = mine.filter(function (t) { return t.deleted; }).length;
          taskStatus.textContent = (prefix ? prefix + " " : "") +
            "Test tasks: " + (mine.length - deleted) + " active, " +
            deleted + " deleted (kept in backup).";
        }, function () {
          taskStatus.textContent = "Test tasks could not be read.";
        });
      }

      if (!newTools) {
        taskStatus.textContent = "Please replace db.js with the new version.";
      } else {
        showTaskCounts("");
      }

      taskBtn.addEventListener("click", function () {
        if (!newTools) {
          taskStatus.textContent = "Please replace db.js with the new version.";
          return;
        }
        IRADB.createRecord("tasks", {
          project: "IRA test",
          title: "Test task",
          status: "Draft"
        }).then(function (task) {
          return IRADB.checkGate(task.id).then(function (g) {
            return showTaskCounts("Test task saved. Approval check: " +
              (g.allowed ? "ALLOWED (unexpected)" : "refused, as it should be") + ".");
          });
        }).catch(function (err) {
          taskStatus.textContent = "Test task could not be saved: " + err.message;
        });
      });

      delBtn.addEventListener("click", function () {
        if (!newTools) {
          taskStatus.textContent = "Please replace db.js with the new version.";
          return;
        }
        IRADB.listRecords("tasks", false).then(function (list) {
          var mine = list.filter(function (t) { return t.title === "Test task"; });
          if (!mine.length) {
            taskStatus.textContent = "No test task to delete.";
            return;
          }
          var last = mine[mine.length - 1];
          return IRADB.markDeleted("tasks", last.id).then(function () {
            return showTaskCounts("Test task marked deleted.");
          });
        }).catch(function (err) {
          taskStatus.textContent = "Could not delete the test task: " + err.message;
        });
      });

      // ----- backup and storage test (as before) -----

      exportBtn.addEventListener("click", function () {
        IRADB.exportBackup().then(function (r) {
          status.textContent = "Backup saved: " + r.fileName + " (" + r.count + " items)";
        }, function () {
          status.textContent = "Backup failed. Please try again.";
        });
      });

      importBtn.addEventListener("click", function () {
        fileInput.click();
      });

      fileInput.addEventListener("change", function () {
        var file = fileInput.files[0];
        if (!file) return;
        IRADB.importBackup(file).then(function (r) {
          var n = (r && typeof r === "object") ? r.count : r;
          var msg = "Backup imported: " + n + " items";
          if (r && r.skipped) {
            msg += " (" + r.skipped + " kept because newer data was already here)";
          }
          if (r && r.safetyCopy) {
            msg += ". A safety copy of your earlier data was saved first.";
          }
          status.textContent = msg;
          if (newTools) showTaskCounts("");
        }, function (err) {
          status.textContent = err.message;
        });
        fileInput.value = "";
      });

      testBtn.addEventListener("click", function () {
        var now = new Date().toString();
        IRADB.save("storage-test", now).then(function () {
          status.textContent = "Test saved: " + now;
        }, function () {
          status.textContent = "Test could not be saved.";
        });
      });
    }

    // ----- Batch 1: projects, tasks, notes, search (no database change) -----
    var openProject = null;
    var approvals = [];
    var showDeleted = false;
    var PROGRESS = ["Not started", "In progress", "Done"];

    function el(tag, text, parent) {
      var n = document.createElement(tag);
      if (text) n.textContent = text;
      if (parent) parent.appendChild(n);
      return n;
    }
    function btn(text, parent, fn) {
      var b = el("button", text, parent);
      b.dataset.action = "b1";
      b.addEventListener("click", fn);
      return b;
    }
    function field(hint, parent) {
      var i = el("input", "", parent);
      i.placeholder = hint;
      i.style.cssText = "width:100%;font-size:18px;padding:14px;margin:6px 0";
      return i;
    }
    function titleOf(x) {
      return typeof x.title === "string" && x.title.trim() ? x.title : "(no title)";
    }
    function failed(err) { alert("Not saved: " + (err && err.message || "storage problem")); }

    function workspace(name, back) {
      var box = document.createElement("div");
      screen.insertBefore(box, back);
      if (!window.IRADB) { el("p", "Storage file did not load.", box); return; }

      function draw() {
        Promise.all(["projects", "tasks", "reports", "approvals"].map(function (b) {
          return IRADB.listRecords(b, true);
        })).then(function (r) {
          approvals = r[3];
          var all = r[0].filter(function (p) { return p.workspace === name; });
          var allTasks = r[1], allNotes = r[2].filter(function (n) { return n.kind === "note"; });
          function live(x) { return !x.deleted; }
          var projects = all.filter(live), tasks = allTasks.filter(live), notes = allNotes.filter(live);
          box.innerHTML = "";
          var current = projects.filter(function (p) { return p.id === openProject; })[0];
          if (current) drawProject(current, tasks, notes);
          else {
            drawList(projects, tasks, notes);
            drawDeleted(all, allTasks, allNotes);
          }
        }).catch(function () { box.textContent = "Could not read storage."; });
      }

      function deleteButton(kind, store, item) {
        btn("Delete " + kind + ": " + titleOf(item), box, function () {
          if (!confirm("Are you sure you want to delete this " + kind + "?")) return;
          IRADB.markDeleted(store, item.id).then(function () {
            if (store === "projects") openProject = null;
            draw();
          }, failed);
        });
      }

      function drawDeleted(all, tasks, notes) {
        btn("Deleted items", box, function () { showDeleted = !showDeleted; draw(); });
        if (!showDeleted) return;
        var count = 0;
        function row(kind, store, item, parent) {
          if (!item.deleted) return;
          count++;
          el("p", kind + ": " + titleOf(item) + (parent ? " (" + titleOf(parent) + ")" : ""), box);
          btn("Bring back", box, function () {
            IRADB.restoreRecord(store, item.id).then(function () {
              if (parent && parent.deleted) alert("Bring back the project to see this");
              draw();
            }, failed);
          });
        }
        all.forEach(function (p) {
          row("Project", "projects", p);
          tasks.forEach(function (t) { if (t.project === p.id) row("Task", "tasks", t, p); });
          notes.forEach(function (n) { if (n.project === p.id) row("Note", "reports", n, p); });
        });
        if (!count) el("p", "Nothing deleted.", box);
      }

      function addRow(hint, label, parent, save) {
        var input = field(hint, parent);
        var b = btn(label, parent, function () {
          var text = input.value.trim();
          if (!text) return;
          b.disabled = true;
          save(text).then(draw, function (e) { b.disabled = false; failed(e); });
        });
      }

      function drawList(projects, tasks, notes) {
        var search = field("Search this workspace", box);
        var found = el("div", "", box);
        var list = el("div", "", box);
        el("h3", "Projects", list);
        if (!projects.length) el("p", "No projects yet.", list);
        projects.forEach(function (p) {
          btn(titleOf(p), list, function () { openProject = p.id; draw(); });
        });
        addRow("New project name", "Add project", list, function (t) {
          return IRADB.createRecord("projects", { title: t, workspace: name });
        });
        search.addEventListener("input", function () {
          var q = search.value.trim().toLowerCase();
          list.hidden = !!q;
          found.innerHTML = "";
          if (!q) return;
          projects.forEach(function (p) {
            var hits = [];
            if (titleOf(p).toLowerCase().indexOf(q) !== -1) hits.push("Project: " + titleOf(p));
            tasks.concat(notes).forEach(function (x) {
              if (x.project === p.id && titleOf(x).toLowerCase().indexOf(q) !== -1) {
                hits.push((x.kind === "note" ? "Note: " : "Task: ") + titleOf(x) + " (" + titleOf(p) + ")");
              }
            });
            hits.forEach(function (h) {
              btn(h, found, function () { openProject = p.id; draw(); });
            });
          });
          if (!found.children.length) el("p", "Nothing found.", found);
        });
      }

      function newestRequest(t) {
        return approvals.filter(function (a) { return a.taskId === t.id && !a.voided; })
          .sort(function (x, y) { return x.createdAt < y.createdAt ? 1 : -1; })[0];
      }

      function approvalControls(t) {
        function act(b, job) {
          b.disabled = true;
          job().then(draw, function (e) { alert(e.message || "Not saved"); draw(); });
        }
        if (t.status === "Approved") { el("p", "Approval: Approved", box); return; }
        if (t.status === "Draft") {
          var last = newestRequest(t);
          el("p", last && last.status === "Rejected" ? "Approval: Rejected" : "Approval: Not asked", box);
          var ask = btn("Ask approval: " + titleOf(t), box, function () {
            act(ask, function () { return IRADB.requestApproval(t.id, "Approve task: " + titleOf(t)); });
          });
          return;
        }
        el("p", "Approval: " + t.status, box);
        var request = newestRequest(t);
        if (t.status !== "Waiting for approval" || !request) return;
        var yes = btn("Approve: " + titleOf(t), box, function () {
          if (!confirm("Are you sure you want to approve this task?")) return;
          act(yes, function () { return IRADB.approve(request.id); });
        });
        if (request.status !== "Waiting for approval") return;
        var no = btn("Reject: " + titleOf(t), box, function () {
          if (!confirm("Are you sure you want to reject this request?")) return;
          act(no, function () { return IRADB.reject(request.id); });
        });
      }

      function drawProject(p, tasks, notes) {
        btn("All projects", box, function () { openProject = null; draw(); });
        el("h3", titleOf(p), box);
        el("h4", "Tasks", box);
        tasks.filter(function (t) { return t.project === p.id; }).forEach(function (t) {
          el("p", titleOf(t), box);
          var s = el("select", "", box);
          s.style.cssText = "width:100%;font-size:18px;padding:12px";
          PROGRESS.forEach(function (v) { el("option", v, s); });
          s.value = t.progress || PROGRESS[0];
          s.addEventListener("change", function () {
            IRADB.updateRecord("tasks", t.id, { progress: s.value })
              .then(draw, function (e) { failed(e); draw(); });
          });
          approvalControls(t);
          deleteButton("task", "tasks", t);
        });
        addRow("New task", "Add task", box, function (t) {
          return IRADB.createRecord("tasks", { project: p.id, title: t });
        });
        el("h4", "Notes", box);
        notes.filter(function (n) { return n.project === p.id; }).forEach(function (n) {
          el("p", titleOf(n), box);
          deleteButton("note", "reports", n);
        });
        addRow("New note", "Add note", box, function (t) {
          return IRADB.createRecord("reports", { kind: "note", project: p.id, title: t });
        });
        deleteButton("project", "projects", p);
      }

      draw();
    }

    function show() {
      var name = decodeURIComponent(location.hash.slice(1));
      Array.from(document.body.children).forEach(function (el) {
        if (el !== screen && el.tagName !== "SCRIPT") {
          el.style.display = name ? "none" : "";
        }
      });
      screen.hidden = !name;
      screen.innerHTML = "";
      if (!name) return;

      var title = document.createElement("h2");
      title.textContent = name;
      var note = document.createElement("p");
      note.textContent = "";
      openProject = null;
      var back = document.createElement("button");
      back.id = "ira-back";
      back.textContent = "Back";
      screen.append(title, note, back);
      if (name === "Settings") addSettingsTools(note, back);
      else workspace(name, back);
      window.scrollTo(0, 0);
    }

    document.addEventListener("click", function (e) {
      var btn = e.target.closest("button, a");
      if (!btn) return;
      if (btn.dataset.action || btn.hasAttribute("download")) return;
      e.preventDefault();
      var name = btn.textContent.trim();
      if (btn.id === "ira-back" || name === "Home") {
        location.hash = "";
      } else {
        location.hash = encodeURIComponent(name);
      }
    });

    window.addEventListener("hashchange", show);
    show();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
