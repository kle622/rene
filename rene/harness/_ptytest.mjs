import * as pty from "node-pty";
const p = pty.spawn(process.execPath, ["-e", "process.stdout.write('hi TTY='+process.stdout.isTTY)"], { cols: 40, rows: 10 });
let buf = "";
p.onData(d => buf += d);
p.onExit(() => { console.log("PTY output:", JSON.stringify(buf)); });
