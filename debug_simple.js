// Simple debug: evaluate expressions on the page via CDP
const PAGE_WS_URL = "ws://127.0.0.1:9225/devtools/page/BD4585299D4EE25D84971ADB02018917";

const ws = new WebSocket(PAGE_WS_URL);
let seq = 0;
const pending = {};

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
    console.log(`[${entry.level}] ${entry.text}`);
  }
}

ws.onopen = async () => {
  console.log("Connected to CDP");
  await send("Runtime.enable");
  await send("Log.enable");

  ws.onmessage = (event) => {
    try { dispatch(JSON.parse(event.data)); } catch (e) {}
  };

  await new Promise(r => setTimeout(r, 2000));

  // Check current mode
  const mode = await send("Runtime.evaluate", {
    expression: "mode",
    returnByValue: true,
  });
  console.log("Current mode:", mode.result.value);

  // Check if boot is done
  const bootDone = await send("Runtime.evaluate", {
    expression: "document.getElementById('boot').classList.contains('done')",
    returnByValue: true,
  });
  console.log("Boot done:", bootDone.result.value);

  // Check countdown element
  const countdownDisplay = await send("Runtime.evaluate", {
    expression: "document.getElementById('countdown').style.display",
    returnByValue: true,
  });
  console.log("Countdown display:", countdownDisplay.result.value);

  // Call beginRace
  console.log("\nCalling beginRace()...");
  await send("Runtime.evaluate", {
    expression: "beginRace()",
    returnByValue: true,
  });

  await new Promise(r => setTimeout(r, 1000));

  const mode2 = await send("Runtime.evaluate", {
    expression: "mode",
    returnByValue: true,
  });
  console.log("Mode after beginRace:", mode2.result.value);

  const countdownVal = await send("Runtime.evaluate", {
    expression: "countdown",
    returnByValue: true,
  });
  console.log("Countdown value:", countdownVal.result.value);

  const countdownDisplay2 = await send("Runtime.evaluate", {
    expression: "document.getElementById('countdown').style.display",
    returnByValue: true,
  });
  console.log("Countdown display after:", countdownDisplay2.result.value);

  const menuDisplay = await send("Runtime.evaluate", {
    expression: "document.getElementById('menu').style.display",
    returnByValue: true,
  });
  console.log("Menu display after:", menuDisplay.result.value);

  const hudDisplay = await send("Runtime.evaluate", {
    expression: "document.getElementById('hud').style.display",
    returnByValue: true,
  });
  console.log("HUD display after:", hudDisplay.result.value);

  process.exit(0);
};

ws.onerror = (e) => { console.error("WS error", e); process.exit(1); };
