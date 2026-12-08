/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-02894ca7'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "registerSW.js",
    "revision": "1872c500de691dce40960bb85481de07"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "43353c3cf4e3e607d77deb1a50e7fe0d"
  }, {
    "url": "pwa-512x512.png",
    "revision": "5bdf13f6aaf3c013fb644f2d13fb60ec"
  }, {
    "url": "pwa-192x192.png",
    "revision": "b1a6ecf53a146ec5e48bd2c7d8b878cc"
  }, {
    "url": "offline.html",
    "revision": "a21cc03d3347e7d791d4a2cf06777c57"
  }, {
    "url": "index.html",
    "revision": "08e142318386c4cdb329d033182608e6"
  }, {
    "url": "favicon.ico",
    "revision": "fb4e722b9ddcee166b868f0e2d21b330"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "3f1ce2f76336dc6867da20151e64b05d"
  }, {
    "url": "app-icon.svg",
    "revision": "8ddb3438b88f65b848617535986a0f3c"
  }, {
    "url": "app-icon-maskable.svg",
    "revision": "1fbcbf60faa45c21ffbaa35b8bcf5fc8"
  }, {
    "url": "assets/web-vdgdZAuD.js",
    "revision": null
  }, {
    "url": "assets/web-hUbUiqKe.js",
    "revision": null
  }, {
    "url": "assets/web-DFGIfZwd.js",
    "revision": null
  }, {
    "url": "assets/web-DAgrpRWD.js",
    "revision": null
  }, {
    "url": "assets/web-COuKr0CL.js",
    "revision": null
  }, {
    "url": "assets/web-BFaHFZeZ.js",
    "revision": null
  }, {
    "url": "assets/web-BBl_Odoh.js",
    "revision": null
  }, {
    "url": "assets/index-CrTp9PPd.js",
    "revision": null
  }, {
    "url": "assets/index-BYxjTk9k.css",
    "revision": null
  }, {
    "url": "app-icon.svg",
    "revision": "8ddb3438b88f65b848617535986a0f3c"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "3f1ce2f76336dc6867da20151e64b05d"
  }, {
    "url": "favicon.ico",
    "revision": "fb4e722b9ddcee166b868f0e2d21b330"
  }, {
    "url": "offline.html",
    "revision": "a21cc03d3347e7d791d4a2cf06777c57"
  }, {
    "url": "pwa-192x192.png",
    "revision": "b1a6ecf53a146ec5e48bd2c7d8b878cc"
  }, {
    "url": "pwa-512x512.png",
    "revision": "5bdf13f6aaf3c013fb644f2d13fb60ec"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "43353c3cf4e3e607d77deb1a50e7fe0d"
  }, {
    "url": "manifest.webmanifest",
    "revision": "eea96552d77fa1b8f4f9cd8c12ab3895"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("/index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(/^\/api\/.*/i, new workbox.NetworkOnly(), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.StaleWhileRevalidate({
    "cacheName": "google-fonts-stylesheets",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 2592000
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-webfonts",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 20,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
