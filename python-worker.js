"use strict";

const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
let runtime = null;
let initialization = null;

async function startPython() {
  if (runtime) return runtime;
  if (!initialization) {
    initialization = (async function () {
      importScripts(PYODIDE_BASE + "pyodide.js");
      runtime = await loadPyodide({ indexURL: PYODIDE_BASE });
      const version = runtime.runPython("import sys; sys.version.split()[0]");
      self.postMessage({ type: "ready", version: version });
      return runtime;
    })().catch(function (error) {
      initialization = null;
      runtime = null;
      throw error;
    });
  }
  return initialization;
}

self.onmessage = async function (event) {
  const data = event.data || {};
  if (data.type === "init") {
    try {
      await startPython();
    } catch (error) {
      self.postMessage({ type: "fatal", message: error && error.message ? error.message : String(error) });
    }
    return;
  }
  if (data.type !== "run") return;
  try {
    const py = await startPython();
    py.setStdout({ batched: function (text) { self.postMessage({ type: "stdout", text: text }); } });
    py.setStderr({ batched: function (text) { self.postMessage({ type: "stderr", text: text }); } });
    const result = await py.runPythonAsync(String(data.code || ""));
    if (result !== undefined && result !== null) {
      let resultText = "";
      try {
        resultText = typeof result.toString === "function" ? result.toString() : String(result);
      } finally {
        if (result && typeof result.destroy === "function") result.destroy();
      }
      if (resultText && resultText !== "None") self.postMessage({ type: "result", text: resultText });
    }
    self.postMessage({ type: "done" });
  } catch (error) {
    self.postMessage({ type: "error", message: error && error.message ? error.message : String(error) });
  }
};