// GitHub Pages + Vite startup bootstrap.
// Keep this as an external module entry so Vite can rewrite its dynamic import
// and emit the application graph into dist/ during production builds.
const host = window.location.hostname;
const isDevelopmentHost =
  host === "localhost" ||
  host === "127.0.0.1" ||
  host.endsWith(".run.app") ||
  host.includes("ais-dev") ||
  host.includes("ais-pre");

if ("serviceWorker" in navigator && isDevelopmentHost) {
  // Remove only this app's worker/cache on local preview hosts, never other apps'.
  try {
    const appWorkerUrl = new URL("./sw.js", document.baseURI).href;
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations
        .filter((registration) =>
          [registration.active, registration.installing, registration.waiting].some(
            (worker) => worker && worker.scriptURL === appWorkerUrl
          )
        )
        .map((registration) => registration.unregister())
    );
    if ("caches" in window) {
      const cacheKeys = await caches.keys();
      await Promise.all(
        cacheKeys
          .filter((key) => key.startsWith("logic-octopus-"))
          .map((key) => caches.delete(key))
      );
    }
  } catch (error) {
    console.warn("Development cache cleanup skipped:", error);
  }
} else if ("serviceWorker" in navigator) {
  try {
    await navigator.serviceWorker.register(new URL("./sw.js", document.baseURI).href, { updateViaCache: "none" });
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(resolve, 3000))
    ]);

    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          navigator.serviceWorker.removeEventListener("controllerchange", finish);
          resolve();
        };
        navigator.serviceWorker.addEventListener("controllerchange", finish, { once: true });
        if (navigator.serviceWorker.controller) finish();
        setTimeout(finish, 3000);
      });
    }
  } catch (error) {
    console.warn("Service worker registration unavailable; continuing online:", error);
  }
}

try {
  await import("./main.js");
} catch (error) {
  console.error("Logic Octopus startup failed:", error);
  const status = document.getElementById("ui-sys-text");
  if (status) status.textContent = `Startup failed: ${error.message || error}`;
}
