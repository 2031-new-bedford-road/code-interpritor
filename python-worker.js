"use strict";

import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs";

const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
let runtimePromise = null;

function startPython() {
  if (!runtimePromise) {
    runtimePromise = loadPyodide({ indexURL: PYODIDE_BASE })
      .then(function (py) {
        const version = py.runPython("import sys; sys.version.split()[0]");
        self.postMessage({ type: "ready", version: version });
        return py;
      })
      .catch(function (error) {
        runtimePromise = null;
        throw error;
      });
  }
  return runtimePromise;
}

self.onmessage = async function (event) {
  const data = event.data || {};

  if (data.type === "init") {
    try {
      await startPython();
    } catch (error) {
      self.postMessage({
        type: "fatal",
        message: "Could not download or initialize Pyodide. Check your connection to cdn.jsdelivr.net and try again. Details: " +
          (error && error.message ? error.message : String(error))
      });
    }
    return;
  }

  if (data.type !== "run") return;

  try {
    const py = await startPython();

    py.setStdout({
      batched: function (text) {
        self.postMessage({ type: "stdout", text: text });
      }
    });
    py.setStderr({
      batched: function (text) {
        self.postMessage({ type: "stderr", text: text });
      }
    });

    const result = await py.runPythonAsync(String(data.code || ""));
    if (result !== undefined && result !== null) {
      let resultText = "";
      try {
        resultText = typeof result.toString === "function" ? result.toString() : String(result);
      } finally {
        if (result && typeof result.destroy === "function") result.destroy();
      }
      if (resultText && resultText !== "None") {
        self.postMessage({ type: "result", text: resultText });
      }
    }
    self.postMessage({ type: "done" });
  } catch (error) {
    self.postMessage({
      type: "error",
      message: error && error.message ? error.message : String(error)
    });
  }
};