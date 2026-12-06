"use strict";

(function () {
  const STORAGE_KEY = "codebench.sessions.v1";
  const DRAFT_PREFIX = "codebench.draft.";
  const LANGUAGES = {
    javascript: { label: "JavaScript", file: "main.js", note: "Browser JavaScript · sandboxed" },
    python: { label: "Python", file: "main.py", note: "Python WebAssembly · browser worker" },
    html: { label: "HTML", file: "index.html", note: "HTML preview · sandboxed" }
  };
  const STARTERS = {
    javascript: 'const greeting = "Hello from JavaScript!";\nconsole.log(greeting);\n\nconst total = [4, 8, 15, 16, 23, 42].reduce((sum, number) => sum + number, 0);\nconsole.log("The total is:", total);',
    python: 'name = "browser"\nprint(f"Hello from Python, {name}!")\n\nnumbers = [4, 8, 15, 16, 23, 42]\nprint("The total is:", sum(numbers))',
    html: '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>My page</title>\n  <style>\n    body { font-family: system-ui; padding: 2rem; color: #17251b; }\n    button { padding: .7rem 1rem; cursor: pointer; }\n  </style>\n</head>\n<body>\n  <h1>Hello, HTML!</h1>\n  <p>Edit this page and press Run to see your changes.</p>\n  <button onclick="document.querySelector(\'p\').textContent = \'It works!\'">Click me</button>\n</body>\n</html>'
  };

  const editor = document.getElementById("codeEditor");
  const workspaceTitle = document.getElementById("workspaceTitle");
  const fileName = document.getElementById("fileName");
  const languageNote = document.getElementById("languageNote");
  const languageStatus = document.getElementById("languageStatus");
  const lineInfo = document.getElementById("lineInfo");
  const saveIndicator = document.getElementById("saveIndicator");
  const sessionList = document.getElementById("sessionList");
  const sessionCount = document.getElementById("sessionCount");
  const outputContent = document.getElementById("outputContent");
  const previewColumn = document.getElementById("previewColumn");
  const previewFrame = document.getElementById("previewFrame");
  const runState = document.getElementById("runState");
  const runBtn = document.getElementById("runBtn");
  const stopBtn = document.getElementById("stopBtn");
  const saveDialog = document.getElementById("saveDialog");
  const saveForm = document.getElementById("saveForm");
  const sessionTitleInput = document.getElementById("sessionTitleInput");

  let language = "javascript";
  let activeSessionId = null;
  let sessions = readSessions();
  let pythonWorker = null;
  let pythonReady = false;
  let pendingPythonCode = null;
  let runtimeMode = null;
  let isRunning = false;

  function readSessions() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(function (item) {
        return item && typeof item.id === "string" && typeof item.title === "string" &&
          typeof item.code === "string" && Object.prototype.hasOwnProperty.call(LANGUAGES, item.language);
      });
    } catch (error) {
      return [];
    }
  }

  function persistSessions() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
      return true;
    } catch (error) {
      setSaveIndicator("Storage is full or unavailable");
      return false;
    }
  }

  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_PREFIX + language, editor.value);
      setSaveIndicator("Draft saved locally");
    } catch (error) {
      setSaveIndicator("Could not save draft");
    }
  }

  function setSaveIndicator(message) {
    saveIndicator.textContent = message;
  }

  function getDefaultTitle(lang) {
    return LANGUAGES[lang].label + " session";
  }

  function setLanguage(nextLanguage, loadDraft) {
    if (!Object.prototype.hasOwnProperty.call(LANGUAGES, nextLanguage)) return;
    if (language !== nextLanguage) saveDraft();
    language = nextLanguage;
    activeSessionId = null;
    const config = LANGUAGES[language];
    fileName.textContent = config.file;
    languageNote.textContent = config.note;
    languageStatus.textContent = config.label;
    workspaceTitle.textContent = "Untitled session";
    document.querySelectorAll(".language-tab").forEach(function (tab) {
      const active = tab.dataset.language === language;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (loadDraft !== false) {
      let draft = null;
      try { draft = localStorage.getItem(DRAFT_PREFIX + language); } catch (error) {}
      editor.value = draft === null ? STARTERS[language] : draft;
    }
    updateLineInfo();
    saveDraft();
  }

  function updateLineInfo() {
    const count = editor.value.length ? editor.value.split("\n").length : 1;
    lineInfo.textContent = count + (count === 1 ? " line" : " lines");
  }

  function clearOutput() {
    outputContent.replaceChildren();
  }

  function appendOutput(text, type) {
    const empty = outputContent.querySelector(".empty-output");
    if (empty) empty.remove();
    const line = document.createElement("div");
    line.className = "output-line " + (type || "log");
    line.textContent = String(text);
    outputContent.appendChild(line);
    outputContent.scrollTop = outputContent.scrollHeight;
  }

  function setRunState(label, mode) {
    runState.textContent = label;
    runState.className = "run-state" + (mode ? " " + mode : "");
  }

  function setRunning(running) {
    isRunning = running;
    stopBtn.disabled = !running;
    runBtn.disabled = running;
  }

  function formatFrameHook(code) {
    const lines = [
      "(function(){",
      "function printable(value){",
      "if(typeof value === 'string') return value;",
      "try { const json = JSON.stringify(value); return json === undefined ? String(value) : json; } catch(error) { return String(value); }",
      "}",
      "function send(type, values){",
      "parent.postMessage({__codebench: true, type: type, text: (values || []).map(printable).join(' ')}, '*');",
      "}",
      "['log','info','warn','error','debug'].forEach(function(method){",
      "console[method] = function(){ send(method, Array.prototype.slice.call(arguments)); };",
      "});",
      "window.onerror = function(message, source, line, column, error){ send('error', [error && error.stack ? error.stack : String(message) + ' (' + line + ':' + column + ')']); };",
      "window.addEventListener('unhandledrejection', function(event){ send('error', [event.reason && event.reason.stack ? event.reason.stack : String(event.reason)]); });"
    ];
    if (code !== null) {
      const safeCode = JSON.stringify(code).replace(/</g, "\\u003c");
      lines.push(
        "const userSource = " + safeCode + ";",
        "const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;",
        "(async function(){",
        "try { const result = await new AsyncFunction(userSource)(); if(result !== undefined) send('result', [result]); send('done', []); }",
        "catch(error) { send('error', [error && error.stack ? error.stack : error]); send('done', []); }",
        "})();"
      );
    }
    lines.push("})();");
    return lines.join("\n");
  }

  function makeJavaScriptDocument(code) {
    const hook = formatFrameHook(code);
    return "<!doctype html><html><head><meta charset=\"utf-8\"></head><body><script>" +
      hook + "</scr" + "ipt></body></html>";
  }

  function makeHtmlPreviewDocument(source) {
    const hook = "<script>" + formatFrameHook(null) + "</scr" + "ipt>";
    const headMatch = /<head\b[^>]*>/i.exec(source);
    if (headMatch) {
      const index = headMatch.index + headMatch[0].length;
      return source.slice(0, index) + hook + source.slice(index);
    }
    return hook + source;
  }

  function onFrameMessage(event) {
    if (event.source !== previewFrame.contentWindow) return;
    const data = event.data;
    if (!data || data.__codebench !== true) return;
    if (data.type === "done") {
      setRunning(false);
      setRunState("Finished");
      return;
    }
    if (data.type === "error") {
      appendOutput(data.text || "An error occurred.", "error");
      setRunState("Error", "error");
      return;
    }
    if (data.type === "result") appendOutput(data.text, "result");
    else appendOutput(data.text, data.type === "debug" ? "info" : data.type);
  }

  function stopExecution() {
    if (runtimeMode === "python" && pythonWorker) {
      pythonWorker.terminate();
      pythonWorker = null;
      pythonReady = false;
      pendingPythonCode = null;
    }
    previewFrame.srcdoc = "<!doctype html><html><body></body></html>";
    runtimeMode = null;
    setRunning(false);
    setRunState("Stopped");
    appendOutput("Execution stopped.", "system");
  }

  function ensurePythonWorker() {
    if (pythonWorker) return;
    pythonWorker = new Worker("./python-worker.js", { type: "module" });
    pythonWorker.onmessage = function (event) {
      const data = event.data || {};
      if (data.type === "ready") {
        pythonReady = true;
        appendOutput("Python " + data.version + " is ready in this browser.", "system");
        if (pendingPythonCode !== null) {
          const code = pendingPythonCode;
          pendingPythonCode = null;
          pythonWorker.postMessage({ type: "run", code: code });
        }
      } else if (data.type === "stdout") {
        appendOutput(data.text, "log");
      } else if (data.type === "stderr") {
        appendOutput(data.text, "stderr");
      } else if (data.type === "result") {
        appendOutput(data.text, "result");
      } else if (data.type === "done") {
        setRunning(false);
        setRunState("Finished");
      } else if (data.type === "error") {
        appendOutput(data.message || "Python error.", "error");
        setRunning(false);
        setRunState("Error", "error");
      } else if (data.type === "fatal") {
        appendOutput("Could not load Python: " + data.message, "error");
        setRunning(false);
        setRunState("Python unavailable", "error");
      }
    };
    pythonWorker.onerror = function (event) {
      appendOutput("Python worker could not start. Check that your network allows cdn.jsdelivr.net, then reload the page. Details: " + (event.message || "Unknown worker error"), "error");
      setRunning(false);
      setRunState("Python unavailable", "error");
    };
  }

  function runPython(code) {
    runtimeMode = "python";
    previewColumn.hidden = true;
    appendOutput("Starting the browser Python runtime. The first run downloads the runtime files.", "system");
    ensurePythonWorker();
    if (pythonReady) {
      pythonWorker.postMessage({ type: "run", code: code });
    } else {
      pendingPythonCode = code;
      pythonWorker.postMessage({ type: "init" });
    }
  }

  function runCode(lang, code) {
    if (isRunning) stopExecution();
    clearOutput();
    runtimeMode = lang;
    setRunning(true);
    setRunState("Running", "busy");

    if (lang === "javascript") {
      previewColumn.hidden = true;
      appendOutput("Running JavaScript in an isolated browser frame…", "system");
      previewFrame.srcdoc = makeJavaScriptDocument(code);
      return;
    }
    if (lang === "html") {
      previewColumn.hidden = false;
      appendOutput("HTML preview loaded in a sandboxed frame.", "system");
      previewFrame.srcdoc = makeHtmlPreviewDocument(code);
      setRunning(false);
      setRunState("Preview ready");
      return;
    }
    runPython(code);
  }

  function saveCurrentSession(title) {
    const now = new Date().toISOString();
    const existing = sessions.find(function (item) { return item.id === activeSessionId; });
    if (existing) {
      existing.title = title;
      existing.language = language;
      existing.code = editor.value;
      existing.updatedAt = now;
    } else {
      const id = window.crypto && typeof window.crypto.randomUUID === "function"
        ? window.crypto.randomUUID()
        : "session-" + Date.now() + "-" + Math.random().toString(16).slice(2);
      sessions.unshift({
        id: id,
        title: title,
        language: language,
        code: editor.value,
        createdAt: now,
        updatedAt: now
      });
      activeSessionId = id;
    }
    persistSessions();
    workspaceTitle.textContent = title;
    setSaveIndicator("Bookmark saved");
    renderSessions();
  }

  function openSession(session, shouldRun) {
    if (!session) return;
    language = session.language;
    activeSessionId = session.id;
    document.querySelectorAll(".language-tab").forEach(function (tab) {
      const active = tab.dataset.language === language;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });
    const config = LANGUAGES[language];
    fileName.textContent = config.file;
    languageNote.textContent = config.note;
    languageStatus.textContent = config.label;
    editor.value = session.code;
    workspaceTitle.textContent = session.title;
    updateLineInfo();
    saveDraft();
    if (shouldRun) runCode(session.language, session.code);
  }

  function renderSessions() {
    const query = (document.getElementById("sessionSearch").value || "").trim().toLowerCase();
    const visible = sessions
      .slice()
      .sort(function (a, b) { return String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")); })
      .filter(function (item) {
        return !query || item.title.toLowerCase().includes(query) ||
          item.language.toLowerCase().includes(query) || item.code.toLowerCase().includes(query);
      });
    sessionList.replaceChildren();
    sessionCount.textContent = String(sessions.length);
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "empty-sessions";
      empty.textContent = sessions.length ? "No sessions match that search." : "No bookmarks yet. Save a session and it will show up here.";
      sessionList.appendChild(empty);
      return;
    }

    visible.forEach(function (session) {
      const card = document.createElement("article");
      card.className = "session-card";
      const top = document.createElement("div");
      top.className = "session-card-top";
      const title = document.createElement("div");
      title.className = "session-name";
      title.textContent = session.title;
      title.title = session.title;
      const lang = document.createElement("span");
      lang.className = "session-lang";
      lang.textContent = session.language === "javascript" ? "JS" : session.language === "python" ? "PY" : "HTML";
      top.append(title, lang);

      const meta = document.createElement("div");
      meta.className = "session-meta";
      const date = session.updatedAt ? new Date(session.updatedAt) : null;
      meta.textContent = date && !Number.isNaN(date.getTime()) ? "Saved " + date.toLocaleDateString() : "Saved session";

      const snippet = document.createElement("div");
      snippet.className = "session-snippet";
      snippet.textContent = session.code.split("\n").join(" ").trim().slice(0, 100) || "Empty session";

      const controls = document.createElement("div");
      controls.className = "session-controls";
      const openButton = document.createElement("button");
      openButton.type = "button";
      openButton.className = "session-control";
      openButton.textContent = "Open";
      openButton.addEventListener("click", function () { openSession(session, false); });
      const runButton = document.createElement("button");
      runButton.type = "button";
      runButton.className = "session-control run-session";
      runButton.textContent = "▶ Run";
      runButton.addEventListener("click", function () { openSession(session, true); });
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "session-delete";
      deleteButton.textContent = "×";
      deleteButton.title = "Delete bookmark";
      deleteButton.setAttribute("aria-label", "Delete " + session.title);
      deleteButton.addEventListener("click", function () {
        if (!window.confirm("Delete the bookmark “" + session.title + "”?")) return;
        sessions = sessions.filter(function (item) { return item.id !== session.id; });
        if (activeSessionId === session.id) {
          activeSessionId = null;
          workspaceTitle.textContent = "Untitled session";
        }
        persistSessions();
        renderSessions();
      });
      controls.append(openButton, runButton, deleteButton);
      card.append(top, meta, snippet, controls);
      sessionList.appendChild(card);
    });
  }

  function openSaveDialog() {
    const current = sessions.find(function (item) { return item.id === activeSessionId; });
    sessionTitleInput.value = current ? current.title : getDefaultTitle(language);
    saveDialog.showModal();
    sessionTitleInput.focus();
    sessionTitleInput.select();
  }

  function exportSessions() {
    const data = JSON.stringify({ format: "codebench-sessions", version: 1, sessions: sessions }, null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "codebench-sessions.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function importSessions(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const incoming = Array.isArray(parsed) ? parsed : parsed.sessions;
        if (!Array.isArray(incoming)) throw new Error("This file does not contain a session list.");
        const valid = incoming.filter(function (item) {
          return item && typeof item.title === "string" && typeof item.code === "string" &&
            Object.prototype.hasOwnProperty.call(LANGUAGES, item.language);
        }).map(function (item) {
          return {
            id: typeof item.id === "string" ? item.id : "import-" + Date.now() + "-" + Math.random().toString(16).slice(2),
            title: item.title.slice(0, 70),
            language: item.language,
            code: item.code,
            createdAt: item.createdAt || new Date().toISOString(),
            updatedAt: item.updatedAt || new Date().toISOString()
          };
        });
        if (!valid.length) throw new Error("No valid JavaScript, Python, or HTML sessions were found.");
        const byId = new Map(sessions.map(function (item) { return [item.id, item]; }));
        valid.forEach(function (item) { byId.set(item.id, item); });
        sessions = Array.from(byId.values()).slice(0, 200);
        persistSessions();
        renderSessions();
        window.alert("Imported " + valid.length + " session" + (valid.length === 1 ? "" : "s") + ".");
      } catch (error) {
        window.alert("Could not import sessions: " + error.message);
      }
    };
    reader.onerror = function () { window.alert("The selected file could not be read."); };
    reader.readAsText(file);
  }

  document.querySelectorAll(".language-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      if (tab.dataset.language === language) return;
      stopExecution();
      setLanguage(tab.dataset.language, true);
    });
  });

  editor.addEventListener("input", function () {
    updateLineInfo();
    saveDraft();
    if (!activeSessionId) workspaceTitle.textContent = "Untitled session";
  });

  editor.addEventListener("keydown", function (event) {
    if (event.key === "Tab") {
      event.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.setRangeText("    ", start, end, "end");
      updateLineInfo();
      saveDraft();
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      runCode(language, editor.value);
    }
  });

  document.getElementById("runBtn").addEventListener("click", function () {
    runCode(language, editor.value);
  });
  document.getElementById("stopBtn").addEventListener("click", stopExecution);
  document.getElementById("clearBtn").addEventListener("click", function () {
    clearOutput();
    setRunState("Ready");
  });
  document.getElementById("saveBtn").addEventListener("click", openSaveDialog);
  document.getElementById("newSessionBtn").addEventListener("click", function () {
    stopExecution();
    setLanguage("javascript", true);
    workspaceTitle.textContent = "Untitled session";
  });
  document.getElementById("sessionSearch").addEventListener("input", renderSessions);
  document.getElementById("exportBtn").addEventListener("click", exportSessions);
  document.getElementById("importFile").addEventListener("change", function (event) {
    importSessions(event.target.files && event.target.files[0]);
    event.target.value = "";
  });
  document.getElementById("cancelSaveBtn").addEventListener("click", function () {
    saveDialog.close();
  });
  saveForm.addEventListener("submit", function (event) {
    event.preventDefault();
    const title = sessionTitleInput.value.trim();
    if (!title) return;
    saveCurrentSession(title);
    saveDialog.close();
  });
  window.addEventListener("message", onFrameMessage);

  setLanguage("javascript", true);
  renderSessions();
  previewFrame.srcdoc = "<!doctype html><html><body></body></html>";

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js").catch(function () {});
    });
  }
})();