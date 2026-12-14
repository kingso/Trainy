# Codebase Improvements & Recommendations

Here is a review of the 3D Live Train Tracking application codebase, categorized into Client-Side (3D/UI) and Server-Side (Deno/Oak) improvements. 

## 1. Client-Side (3D & Performance)

### **A. Instanced Rendering (Critical)**
- **Issue:** `trains.js` and `tracks.js` currently create individual `THREE.Mesh` objects for every single train dot, train glow ring, station, and urban area label. Over typical UK network data, this results in thousands of separate draw calls per frame, severely degrading FPS.
- **Improvement:** Replace individual meshes with `THREE.InstancedMesh`. This allows you to draw all trains or all stations in a single draw call, scaling effortlessly to tens of thousands of objects.

### **B. Shared Materials & Geometries**
- **Issue:** In `trains.js`, `new THREE.CircleGeometry` and `new THREE.MeshBasicMaterial` are instantiated individually inside the `update` loop for every new train.
- **Improvement:** Instantiate geometries (`CircleGeometry`, `RingGeometry`) and base materials exactly once in the constructor. You can assign colors to individual instances via `InstancedMesh.setColorAt()`.

### **C. Geometry Merging**
- **Issue:** In `tracks.js`, the `renderRailNetwork` creates a separate `THREE.Line` for every feature/segment in the GeoJSON. 
- **Improvement:** Merge the line geometries into a single `THREE.BufferGeometry` and render it using a single `THREE.LineSegments`. Similarly, `renderCoastline` should ideally use `BufferGeometryUtils.mergeGeometries`.

### **D. Delta Time (dt) Capping**
- **Issue:** In `main.js`, `clock.getDelta()` is used for animation. If the user leaves the tab and returns later, `dt` will be massive, causing objects to shoot off-screen or freeze calculation abruptly.
- **Improvement:** Cap the delta time. E.g., `const dt = Math.min(clock.getDelta(), 0.1);`.

---

## 2. Server-Side (Deno / Data Management)

### **A. Memory Leaks in Cache**
- **Issue:** In `raildata-provider.ts`, `serviceCache` and `departureCache` store responses indefinitely in Maps. As long as the server runs, it continuously eats RAM for every new service discovered.
- **Improvement:** Implement a Map cleanup interval or an LRU (Least Recently Used) cache mechanism to periodically evict cache entries where `Date.now() - entry.ts > TTL`.

### **B. Polling Concurrency**
- **Issue:** `pollLiveTrains` uses a strict sequential `for` loop with a rigid `await delay(300)` for rate-limiting. This makes the polling cycle take unnecessarily long across many stations.
- **Improvement:** Implement a batching queue or concurrency-limited pool (e.g., `p-limit` conceptually) to fetch multiple boards simultaneously without exceeding the API rate limits.

### **C. Standardized Environment & Static Serving**
- **Issue:** `main.ts` includes custom `.env` parsing logic and custom static file serving complete with hardcoded MIME types.
- **Improvement:** 
  - Use Deno's standard `@std/dotenv` for loading environment variables.
  - Use Oak's built-in `send` utility for serving public files: 
    ```typescript
    app.use(async (ctx, next) => {
      try {
        await ctx.send({ root: `${projectRoot}public`, index: "index.html" });
      } catch {
        await next();
      }
    });
    ```

### **D. Async/Await and File I/O**
- **Issue:** When starting up the Deno server, data files (`uk-stations.json`, `wales-routes.json`) are pulled using `await Deno.readTextFile()` properly, however, the server startup sequence won't proceed until they finish loading. 
- **Improvement:** Execute data loaders via `Promise.all` during the startup phase to load all heavy JSON structures concurrently.
