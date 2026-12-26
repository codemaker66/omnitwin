// stand.mjs <label> <lanes at once> <minutes> <image> <folder>: opens a lane's PostgreSQL exactly as .github/scripts/lanes.mjs does, again and
// again. One that has not answered after STANDS_MS is looked at from outside while it stands: what runs in it, what each process waits in,
// what Docker says of it. Then it is watched on, touched once, and thrown away. Two ways of asking take turns, round by round, on the same
// machine: "exec" asks inside the lane every quarter of a second from the first moment, as lanes.mjs does; "log" asks nothing inside it until
// its log says that the server is up. A job of CI opens its lanes once, right after the image has come and while the installed packages are
// still on their way to the disk: 2,000 lanes opened warm, one round after another, never stood still. So every round is cold here: the image
// is taken away and unpacked again, nothing of it is left in memory, and some ten thousand small files are written beside the lanes.
import { execFile } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const [label, many, minutes, image, folder] = process.argv.slice(2);
const run = promisify(execFile), docker = async (...args) => (await run('docker', args, { timeout: 120_000 })).stdout.trim();
const sh = async (line) => { try { const { stdout, stderr } = await run('bash', ['-c', line], { timeout: 20_000, maxBuffer: 8e6 }); return `${stdout}${stderr}`.trimEnd(); } catch (error) { return `${error.stdout ?? ''}${error.stderr ?? ''} (exit ${error.code})`.trim(); } };
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
const PORT = 55476, STANDS_MS = 25_000, GIVEN_UP_MS = 75_000, end = Date.now() + Number(minutes) * 60_000;
const took = { exec: [], log: [] }, stood = [], refused = []; let round = 0, way = 'exec';
const say = (line) => { console.log(`LAB ${label}: ${line}`); };

async function look(name, why, file) {
  const write = (title, text) => { appendFileSync(file, `\n--- ${title}\n${text}\n`); };
  appendFileSync(file, `=== ${name}, round ${round}, ${new Date().toISOString()}\n`);
  write('the last answer of pg_isready', `code ${why?.code}, signal ${why?.signal}, ${why?.message ?? ''} ${why?.stdout ?? ''} ${why?.stderr ?? ''}`);
  const state = await sh(`docker inspect --format '{{json .State}}' ${name}`); write('state', state); say(`  state ${state}; pg_isready: code ${why?.code}, ${String(why?.stderr ?? why?.message ?? '').trim().slice(0, 200)}`);
  const top = await sh(`docker top ${name} -eo pid,ppid,user,stat,wchan:40,etimes,args`); write('what runs in it', top);
  const pids = top.split('\n').slice(1).map((line) => line.trim().split(/\s+/u)[0]).filter((pid) => /^\d+$/u.test(pid));
  for (const pid of pids) say(`  ${pid}: ${(await sh(`echo "$(sudo grep -E '^(Name|State|NSpid):' /proc/${pid}/status | tr '\\n\\t' '  ') wchan $(sudo cat /proc/${pid}/wchan) syscall $(sudo cat /proc/${pid}/syscall) stack $(sudo cat /proc/${pid}/stack | tr '\\n' ' ')"`)).slice(0, 900)}`);
  for (const pid of pids) write(`process ${pid}`, await sh(`sudo grep -E '^(Name|State|Pid|PPid|NSpid|SigQ|SigPnd|ShdPnd|SigBlk|SigIgn|SigCgt):' /proc/${pid}/status; echo "wchan $(sudo cat /proc/${pid}/wchan)"; echo "syscall $(sudo cat /proc/${pid}/syscall)"; sudo cat /proc/${pid}/stack; sudo ls -l /proc/${pid}/fd | cut -c40-`));
  write('its log', await sh(`docker logs --tail 12 ${name} 2>&1`));
  write('the end of the file that Docker keeps of it', await sh(`sudo tail -c 700 "$(docker inspect --format '{{.LogPath}}' ${name})"`));
  if (pids[0] !== undefined) write('its network', await sh(`sudo nsenter -t ${pids[0]} -n ip -br addr; sudo nsenter -t ${pids[0]} -n ss -ltnp`));
  write('its files', await sh(`docker exec ${name} sh -c 'ls -la /var/lib/postgresql/data | head -40; cat /var/lib/postgresql/data/postmaster.pid; ls -la /dev/shm; df -h /dev/shm /var/lib/postgresql/data'`));
  write('the machine', await sh('cat /proc/loadavg /proc/pressure/cpu /proc/pressure/memory /proc/pressure/io; free -m; ps -eo pid,ppid,stat,wchan:30,etimes,args --sort=-etimes | grep -E "docker|containerd|runc" | grep -v grep | head -30'));
  write('the kernel', await sh('sudo dmesg -T | tail -25')); write('docker and containerd', await sh('sudo journalctl -u docker -u containerd --since "-90s" --no-pager | tail -40'));
  return { top, pids };
}

async function open(name) {
  const began = Date.now(); let last = null, looked = null, touched = false;
  await docker('run', '--detach', '--name', name, '--network', 'none', '--init', '--shm-size=256m', '--tmpfs', '/var/lib/postgresql/data:rw,size=3g',
    '--env', 'POSTGRES_USER=postgres', '--env', 'POSTGRES_PASSWORD=postgres', '--env', 'POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256', image,
    '-c', `port=${PORT}`, '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off', '-c', 'max_wal_size=128MB', '-c', 'min_wal_size=32MB');
  for (;;) {
    if (way === 'log' && looked === null && Date.now() - began < STANDS_MS && !/init process complete[^]*ready to accept connections/u.test(await sh(`docker logs ${name} 2>&1`))) { await pause(250); continue; }
    try { await docker('exec', name, 'pg_isready', '--quiet', '--host=127.0.0.1', `--port=${PORT}`, '--username=postgres'); break; } catch (error) { last = error; }
    const ms = Date.now() - began;
    if (ms > STANDS_MS && looked === null && stood.length >= 6) looked = { file: '/dev/null', pids: [], top: '' };
    else if (ms > STANDS_MS && looked === null) {
      const file = join(folder, `stands-${label}-${round}-${name}.txt`); say(`${name} of round ${round} stands still`); looked = { file, ...await look(name, last, file) };
      for (const line of looked.top.split('\n')) say(`  | ${line.slice(0, 200)}`);
    } else if (ms > 50_000 && looked !== null && !touched) {
      // Would a signal wake it? A process that waits for the end of a child it has missed goes on when it is told once more.
      touched = true; appendFileSync(looked.file, `\n=== after 50 s: ${JSON.stringify(await sh(`docker top ${name} -eo pid,stat,wchan:40,args`))}\n`);
      for (const pid of looked.pids) await sh(`sudo kill -CHLD ${pid}`);
    } else if (ms > GIVEN_UP_MS) { stood.push({ way, round, name, ended: 'never' }); say(`${name} of round ${round} never answered`); return; }
    await pause(250);
  }
  const ms = Date.now() - began; took[way].push(ms);
  if (looked !== null) { stood.push({ way, round, name, ended: ms }); say(`${name} of round ${round} answered after ${ms} ms${touched ? ', once it had been touched' : ', by itself'}`); }
}

/** Takes the image away and unpacks it again, with nothing kept in memory. */
async function cool() {
  await sh(`docker rmi --force ${image}; sudo sh -c 'sync; echo 3 > /proc/sys/vm/drop_caches'`);
  await run('docker', ['load', '--quiet', '--input', '/mnt/lane/image.tar'], { timeout: 120_000 });
  void sh('sudo rm -rf /mnt/lane/files; mkdir /mnt/lane/files && tar -xf /mnt/lane/files.tar -C /mnt/lane/files');
}

while (Date.now() < end) {
  await cool();
  round += 1; way = round % 2 === 1 ? 'exec' : 'log'; const names = Array.from({ length: Number(many) }, (_, index) => `lane-${index + 1}`);
  await Promise.all(names.map((name) => open(name).catch((error) => { refused.push(name); say(`round ${round}, ${name}: ${String(error.message).split('\n')[0]}`); })));
  await Promise.allSettled(names.map((name) => docker('rm', '--force', '--volumes', name)));
  if (round % 10 === 0) say(`${round} rounds, ${took.exec.length + took.log.length} lanes, ${stood.length} stood still`);
}
for (const [asked, all] of Object.entries(took)) {
  const sorted = [...all].sort((a, b) => a - b), at = (part) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];
  say(`asked by ${asked}: ${all.length} lanes answered, half within ${at(0.5)} ms, 99 in 100 within ${at(0.99)} ms, 999 in 1000 within ${at(0.999)} ms, the slowest ${at(1)} ms`);
}
say(`${round} rounds; stood still: ${JSON.stringify(stood)}; could not be opened: ${refused.length}`);
writeFileSync(join(folder, `took-${label}.json`), JSON.stringify({ took, stood }));
