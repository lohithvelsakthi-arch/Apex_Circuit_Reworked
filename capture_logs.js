// Connect to CDP page WebSocket directly to capture logs during countdown/race
const PAGE_WS_URL = "ws://127.0.0.1:9225/devtools/page/BD4585299D4EE25D84971ADB02018917";

const ws = new WebSocket(PAGE_WS_URL);
let seq = 0;
const pending = {};
const logs = [];
const errors = [];

function send(method, params) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending[id] = { resolve, reject };
    ws.send(JSON.stringify({ id, method, params }));
  });
}

function dispatch(msg) {
  if (msg.id && pending[msg.id]) {
    pending[msg.id].resolve(msg);
    delete pending[msg.id];
    return;
  }
  if (msg.method === "Log.entryAdded") {
    const entry = msg.params.entry;
    const text = entry.text || "";
    logs.push(`[${entry.level}] ${text}`);
    // Show important lines
    if (text.includes("[DBG]") || text.includes("[ERR]") || text.includes("[COUNTDOWN]") ||
        text.includes("FRAME") || text.includes("Race started") || text.includes("finished") ||
        text.includes("ReferenceError") || text.includes("TypeError") || text.includes("error") ||
        text.includes("Simulate") || text.includes("Car sim")) {
      console.log(`[${entry.level}] ${text}`);
    }
    if (entry.level === "error" || text.includes("ReferenceError") || text.includes("TypeError") || text.includes("FRAME ERROR")) {
      errors.push(text);
    }
  }
}

ws.onopen = async () => {
  console.log("Connected to page CDP");
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Log.enable");

  ws.onmessage = (event) => {
    try { dispatch(JSON.parse(event.data)); } catch (e) {}
  };

  await new Promise(r => setTimeout(r, 2000));

  console.log("\n--- Calling beginRace() ---\n");
  try {
    await send("Runtime.evaluate", {
      expression: "beginRace()",
      awaitPromise: true,
      returnByValue: true,
    });
    console.log("beginRace() called successfully");
  } catch (e) {
    console.error("beginRace() failed:", e.message);
  }

  await new Promise(r => setTimeout(r, 10000));

  console.log("\n=== ERRORS ===");
  if (errors.length === 0) console.log("(none)");
  errors.forEach(e => console.log(e));
  console.log("\nDone.");
  process.exit(0);
};

ws.onerror = (e) => { console.error("Page WS error", e); process.exit(1); };
