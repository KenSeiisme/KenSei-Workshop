let runtime, session, currentTier;
const digest = async (bytes) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
async function loadModel(model, id) {
  let cache;
  try {
    cache = await caches.open("kensei-image-models-v1");
  } catch {}
  const all = new Uint8Array(model.size);
  let offset = 0;
  for (const part of model.parts) {
    const url = new URL(
      "/vendor/image-engine/models/" + part.name,
      location.origin,
    ).href;
    let bytes;
    const cached = await cache?.match(url);
    if (cached) {
      const stored = new Uint8Array(await cached.arrayBuffer());
      if (stored.length === part.size && (await digest(stored)) === part.sha256)
        bytes = stored;
      else await cache.delete(url);
    }
    if (!bytes) {
      const control = new AbortController();
      let timer = setTimeout(() => control.abort(), 30000);
      try {
        const r = await fetch(url, {
          signal: control.signal,
          cache: "no-store",
        });
        if (!r.ok)
          throw Error(
            "The background model could not download. Retry the download.",
          );
        const reader = r.body.getReader(),
          chunks = [];
        let received = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          clearTimeout(timer);
          timer = setTimeout(() => control.abort(), 30000);
          received += value.length;
          if (received > part.size) {
            control.abort();
            throw Error(
              "Model checksum failed. Clear the model cache and retry.",
            );
          }
          chunks.push(value);
          postMessage({
            id,
            phase: "download",
            loaded: offset + received,
            total: model.size,
          });
        }
        bytes = new Uint8Array(received);
        let at = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, at);
          at += chunk.length;
        }
      } finally {
        clearTimeout(timer);
      }
      if (bytes.length !== part.size || (await digest(bytes)) !== part.sha256)
        throw Error("Model checksum failed. Clear the model cache and retry.");
      try {
        await cache?.put(
          url,
          new Response(bytes, {
            headers: { "Content-Type": "application/octet-stream" },
          }),
        );
      } catch {}
    }
    all.set(bytes, offset);
    offset += bytes.length;
    postMessage({ id, phase: "download", loaded: offset, total: model.size });
  }
  if ((await digest(all)) !== model.sha256)
    throw Error("Model checksum failed. Clear the model cache and retry.");
  return all;
}
onmessage = async ({ data: d }) => {
  let timer;
  try {
    const response = await fetch("/vendor/image-engine/models.json", {
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error("Model information could not load. Retry.");
    const manifest = await response.json(),
      model = manifest.models[d.tier];
    if (!model) throw Error("Choose a supported background model.");
    let backend = "wasm";
    if (!session || currentTier !== d.tier) {
      await session?.release();
      session = null;
      const bytes = await loadModel(model, d.id);
      postMessage({ id: d.id, phase: "initializing" });
      runtime ||= await import("/vendor/image-engine/ort/ort.webgpu.min.mjs");
      runtime.env.wasm.numThreads = 1;
      runtime.env.wasm.proxy = false;
      runtime.env.wasm.wasmPaths = "/vendor/image-engine/ort/";
      timer = setTimeout(() => postMessage({ id: d.id, phase: "slow" }), 10000);
      try {
        if (navigator.gpu) {
          session = await runtime.InferenceSession.create(bytes, {
            executionProviders: ["webgpu"],
            graphOptimizationLevel: "all",
          });
          backend = "webgpu";
        }
      } catch {
        session = null;
      }
      if (!session)
        session = await runtime.InferenceSession.create(bytes, {
          executionProviders: ["wasm"],
          graphOptimizationLevel: "all",
        });
      clearTimeout(timer);
      currentTier = d.tier;
      session.kenseiBackend = backend;
    }
    postMessage({
      id: d.id,
      phase: "inference",
      backend: session.kenseiBackend,
    });
    const side = model.side,
      count = side * side,
      input = new Float32Array(count * 3),
      rgb = d.pixels;
    let divisor = 255;
    if (d.tier === "lite") {
      divisor = 1;
      for (let i = 0; i < rgb.length; i++)
        if (i % 4 !== 3) divisor = Math.max(divisor, rgb[i]);
    }
    const mean = [0.485, 0.456, 0.406],
      std = [0.229, 0.224, 0.225];
    for (let i = 0; i < count; i++)
      for (let ch = 0; ch < 3; ch++)
        input[ch * count + i] =
          (rgb[i * 4 + ch] / divisor - mean[ch]) / std[ch];
    const tensor = new runtime.Tensor("float32", input, [1, 3, side, side]);
    const results = await session.run({ [session.inputNames[0]]: tensor });
    const raw = results[session.outputNames[0]].data,
      mask = new Uint8Array(count);
    let low = Infinity,
      high = -Infinity;
    if (d.tier === "lite")
      for (let i = 0; i < count; i++) {
        low = Math.min(low, raw[i]);
        high = Math.max(high, raw[i]);
      }
    for (let i = 0; i < count; i++)
      mask[i] = Math.round(
        255 *
          (d.tier === "high"
            ? 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, raw[i]))))
            : (raw[i] - low) / (high - low || 1)),
      );
    for (const value of Object.values(results)) value.dispose?.();
    tensor.dispose?.();
    postMessage(
      {
        id: d.id,
        phase: "complete",
        mask,
        side,
        backend: session.kenseiBackend,
      },
      [mask.buffer],
    );
  } catch (e) {
    clearTimeout(timer);
    const text = String(e.message || e);
    postMessage({
      id: d.id,
      error:
        /^(Model |The background model |Choose a supported|Model information)/.test(
          text,
        )
          ? text
          : "Background processing failed. Try the lightweight model or edit the mask manually.",
    });
  }
};
