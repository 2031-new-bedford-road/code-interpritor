# CodeBench

CodeBench is a static, browser-first playground for JavaScript, Python, and HTML. It does not send your source code to a backend and does not require an account.

## What it does

- **JavaScript:** runs in a sandboxed browser iframe. Console messages and errors appear in the output panel.
- **Python:** runs locally in a WebAssembly-powered Python runtime using Pyodide, inside a Web Worker so the editor stays responsive.
- **HTML:** renders in a sandboxed preview frame.
- **Bookmarks:** saves named code sessions in this browser's local storage. Select **Run** on a saved session to load and execute it immediately.
- **Import/export:** export bookmarks to a JSON file for backup or transfer, and import that file in another browser.
- **Offline app shell:** a service worker caches the editor files after the first visit.

## Browser-only means

The application itself is static. JavaScript, Python, and HTML code are executed by the user's browser; there is no server-side code runner. Session bookmarks are stored in local storage on the current browser and are not automatically synced to other devices.

The first Python run loads the Pyodide runtime from the version-pinned jsDelivr distribution. Pyodide then executes Python through WebAssembly in the browser. The first Python run therefore needs an internet connection. The editor shell can be cached for later visits, but Python runtime files are not bundled with this repository.

Python in WebAssembly is not identical to a full desktop Python installation: native extensions and operating-system features may be unavailable, and packages need compatible WebAssembly builds. The Python runtime is kept alive while the page is open, so variables can remain available between runs.

## Run it

Open the site over HTTPS (for example, using GitHub Pages) or from a local web server. Service workers and Web Workers are not available from every file URL, so opening index.html directly from the file manager is not the recommended way to run the full app.

## Publish with GitHub Pages

1. Open the repository's **Settings**.
2. Choose **Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**.
4. Select the **main** branch and the **root** folder, then save.
5. Open the Pages URL shown in Settings > Pages.

No build step, package install, backend, or cloud execution service is required.