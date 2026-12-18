import { createServer } from "node:http";

function isValidBeacon(value) {
  return value &&
    (value.phase === "start" || value.phase === "end" || value.phase === "reject" || value.phase === "throw" || value.phase === "heartbeat") &&
    typeof value.task === "string" &&
    value.task.length > 0 &&
    (typeof value.executionId === "number" || typeof value.executionId === "string");
}

export function summarizeSchedulerTaskBeacons(events = []) {
  const pending = new Map();
  let starts = 0;
  let ends = 0;
  let rejects = 0;
  let throws = 0;
  let heartbeatCount = 0;
  let lastHeartbeat = null;
  const taskEvents = [];

  for (const event of events) {
    if (event.phase === "heartbeat") {
      heartbeatCount++;
      lastHeartbeat = event;
      continue;
    }
    taskEvents.push(event);
    const key = String(event.executionId);
    if (event.phase === "start") {
      starts++;
      pending.set(key, event);
    } else if (event.phase === "end") {
      ends++;
      pending.delete(key);
    } else if (event.phase === "reject") {
      rejects++;
      pending.delete(key);
    } else if (event.phase === "throw") {
      throws++;
      pending.delete(key);
    }
  }

  return {
    eventCount: events.length,
    startCount: starts,
    endCount: ends,
    rejectCount: rejects,
    throwCount: throws,
    heartbeatCount,
    lastHeartbeat,
    heartbeatAgeMs: lastHeartbeat?.receivedAt
      ? Math.max(0, Date.now() - lastHeartbeat.receivedAt)
      : null,
    outstandingCount: pending.size,
    outstandingExecutions: [...pending.values()].slice(-20),
    lastTaskEvents: taskEvents.slice(-40),
    lastHeartbeatEvents: events.filter(event => event.phase === "heartbeat").slice(-12),
    lastEvents: events.slice(-40),
  };
}

/**
 * Node-side receiver for fire-and-forget browser scheduler beacons.
 * The HTTP server runs outside Chromium's renderer, so a synchronous page freeze
 * does not stop recording the last task that entered.
 */
export async function createSchedulerBeaconCollector({ maxEvents = 2_000 } = {}) {
  const events = [];
  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/scheduler-task") {
      response.statusCode = 404;
      response.end();
      return;
    }

    let body = "";
    request.setEncoding("utf8");
    request.on("data", chunk => {
      if (body.length < 4_096) body += chunk;
    });
    request.on("end", () => {
      try {
        const payload = JSON.parse(body);
        if (!isValidBeacon(payload)) {
          response.statusCode = 400;
          response.end();
          return;
        }
        events.push({
          phase: payload.phase,
          task: payload.task.slice(0, 160),
          executionId: payload.executionId,
          pageTimestamp: Number.isFinite(payload.pageTimestamp) ? payload.pageTimestamp : null,
          receivedAt: Date.now(),
          detail: typeof payload.detail === "string" ? payload.detail.slice(0, 400) : null,
        });
        if (events.length > maxEvents) events.splice(0, events.length - maxEvents);
        response.statusCode = 204;
        response.setHeader("Access-Control-Allow-Origin", "*");
        response.end();
      } catch {
        response.statusCode = 400;
        response.end();
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise(resolve => server.close(resolve));
    throw new Error("Scheduler beacon server failed to bind an IPv4 port");
  }

  return {
    url: `http://127.0.0.1:${address.port}/scheduler-task`,
    events,
    snapshot: () => summarizeSchedulerTaskBeacons(events),
    close: () => new Promise(resolve => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    }),
  };
}
