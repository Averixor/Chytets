import { spawn } from 'node:child_process';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { availableParallelism } from 'node:os';
import assert from 'node:assert/strict';

// Only for a temporary, single-session benchmark. One pending job per client.
export async function preparePair(original) {
  const dir = original + '-pair';
  await cp(original, dir, { recursive: true });
  const worker = join(dir, 'worker.js');
  const wasm = await readFile(worker, 'utf8');
  assert.ok(wasm.includes('Math.min(4,'));
  await writeFile(worker, wasm.replace('Math.min(4,', 'Math.min(2,'));

  const path = join(dir, 'offscreen.js');
  const source = await readFile(path, 'utf8');
  const start = source.indexOf('  if (busy) return;', source.indexOf('function pump()'));
  const end = source.indexOf('\n}', start);
  assert.ok(start > 0 && end > start);
  const pump = source.slice(start, end);
  const pair = pump
    .replace('if (busy) return;', 'if (jobs.size >= 2) return;')
    .replace('if (!cache.has(j))', 'if (!cache.has(j) && !jobs.has(j))')
    .replace('client ??= new SynthClient();', `const lane = [...lanes].find(c => ![...jobs.values()].includes(c)) ?? new SynthClient();
  lanes.add(lane);
  jobs.set(next, lane);
  client = lane;`)
    .replace('client\n    .synth', 'lane\n    .synth')
    .replace('busy = false;', 'jobs.delete(next); busy = jobs.size > 0;')
    .replace('jobIndex = -1;', 'jobIndex = jobs.keys().next().value ?? -1;');
  for (const hook of ['lane\n    .synth', 'jobs.delete(next)', '!jobs.has(j)'])
    assert.ok(pair.includes(hook), 'Missing parallel hook ' + hook);
  const changed = source.slice(0, start) + pair + '\n  pump();' + source.slice(end);
  await writeFile(path, changed.replace('function pump() {', 'const lanes = new Set();\nconst jobs = new Map();\nfunction pump() {')
    .replace('client?.close();', 'for (const lane of lanes) lane.close(); lanes.clear(); jobs.clear();'));
  return dir;
}

export async function monitor(browser) {
  const cdp = await browser.browser().newBrowserCDPSession();
  // CDP supplies PIDs only for the test browser, including its renderers.
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    while ($null -ne ($line = [Console]::ReadLine())) {
      $total = (Get-Process -Id ([int[]]($line.Split(','))) -ErrorAction SilentlyContinue |
        Measure-Object WorkingSet64 -Sum).Sum
      [Console]::WriteLine([long]$total)
    }`], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: ps.stdout })[Symbol.asyncIterator]();
  const last = new Map();
  let cpu = 0;
  let peak = 0;
  let count = 0;
  async function sample() {
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    const time = performance.now();
    for (const p of processInfo) {
      cpu += Math.max(0, p.cpuTime - (last.get(p.id) ?? 0));
      last.set(p.id, p.cpuTime);
    }
    ps.stdin.write(processInfo.map(p => p.id).join(',') + '\n');
    const { value } = await lines.next();
    assert.ok(Number(value) > 0, 'Missing Chrome working set');
    peak = Math.max(peak, Number(value));
    count++;
    return time;
  }
  let timer;
  let pending;
  let sampleError;
  try {
    await sample();
    const start = await sample();
    const baseline = cpu;
    timer = setInterval(() => {
      if (!pending && !sampleError) {
        pending = sample()
          .catch(e => { sampleError = e; })
          .finally(() => { pending = null; });
      }
    }, 500);
    return async () => {
      clearInterval(timer);
      try {
        await pending;
        if (sampleError) throw sampleError;
        const elapsed = (await sample() - start) / 1000;
        const cpuSeconds = cpu - baseline;
        return { cpuSeconds: +cpuSeconds.toFixed(2),
          cpuPct: +(100 * cpuSeconds / elapsed / availableParallelism()).toFixed(1),
          peakRssMiB: Math.round(peak / 1048576), count };
      } finally {
        ps.stdin.end();
      }
    };
  } catch (e) {
    ps.stdin.end();
    throw e;
  }
}
