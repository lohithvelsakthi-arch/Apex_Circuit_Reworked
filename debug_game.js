const ws = new WebSocket("ws://localhost:9222/devtools/page/1C15397A5422AAC0882C4BA65833F2E9");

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
    if (text.includes("[DBG]") || text.includes("[ERR]") || text.includes("[COUNTDOWN]") || text.includes("FRAME") || text.includes("Race started") || text.includes("error") || text.includes("ReferenceError") || text.includes("TypeError") || text.includes("finishRace") || text.includes("finished")) {
      console.log(`[${entry.level}] ${text}`);
    }
    if (entry.level === "error" || text.includes("ReferenceError") || text.includes("TypeError") || text.includes("FRAME ERROR")) {
      errors.push(text);
    }
  }
}

ws.onopen = async () => {
  console.log("Connected to CDP");
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Log.enable");

  ws.onmessage = (event) => {
    try { dispatch(JSON.parse(event.data)); } catch (e) {}
  };

  await new Promise(r => setTimeout(r, 2000));

  console.log("Clicking Start Race button via document.click()...");
  try {
    const result = await send("Runtime.evaluate", {
      expression: "document.getElementById('start').click()",
      awaitPromise: true,
      returnByValue: true,
    });
    console.log("Click result:", JSON.stringify(result).substring(0, 300));
  } catch (e) {
    console.error("Click failed:", e.message);
  }

  await new Promise(r => setTimeout(r, 8000));

  console.log("\n=== ERRORS ===");
  errors.forEach(e => console.log(e));
  console.log("\nDone.");
  process.exit(0);
};

ws.onerror = (e) => { console.error("WS error", e); process.exit(1); };
