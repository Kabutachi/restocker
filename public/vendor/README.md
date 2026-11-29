# Vendored libraries

`bg-removal.js` is `@imgly/background-removal` 1.7.0 with its dependencies (including `onnxruntime-web` 1.21.0) bundled into one ES module, so the site keeps working without a build step. It runs inside `bg-worker.js`, a Web Worker that starts only when someone switches on **White background** for a new photo. The Worker serves `bg-worker.js` with its own Content-Security-Policy (`WORKER_CSP` in `src/index.ts`), because the library needs `unsafe-eval` and WebAssembly.

The model and WebAssembly files are not in the repo. The browser downloads them from `https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/` the first time (about 44 MB for the small model).

License: `@imgly/background-removal` is AGPL-3.0, `onnxruntime-web` is MIT.

To rebuild (for example after a version bump, keep both versions in step with `BG_DATA` in `public/app.js`):

```sh
mkdir /tmp/bg && cd /tmp/bg && npm init -y
npm i @imgly/background-removal@1.7.0 onnxruntime-web@1.21.0 esbuild
echo 'export { removeBackground } from "@imgly/background-removal";' > entry.js
npx esbuild entry.js --bundle --format=esm --minify --outfile=bg-removal.js
```
