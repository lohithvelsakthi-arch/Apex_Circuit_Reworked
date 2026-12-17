const { execSync } = require("child_process");

// Launch Chrome headless with remote debugging and auto-close after capturing logs
const chromeCmd = `"C:/Program Files/Google/Chrome/Application/chrome.exe" --headless --remote-debugging-port=9223 "http://localhost:8765/index.html"`;
console.log("Starting Chrome...");
execSync(chromeCmd, { stdio: "ignore", detached: true });
setTimeout(() => { console.log("Chrome should be running"); }, 2000);
process.exit(0);
