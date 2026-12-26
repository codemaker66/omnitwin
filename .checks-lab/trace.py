import pathlib
p = pathlib.Path("scripts/page-moves/measure.mjs"); s = p.read_text()
def put(old, new):
    global s
    assert s.count(old) == 1, (s.count(old), old); s = s.replace(old, new)
put('    if (process.env.REAL_LINE' if 'process.env.REAL_LINE' in s else '    await devtools.send("Network.emulateNetworkConditions", {', '    if (process.env.REAL_LINE !== "1") await devtools.send("Network.emulateNetworkConditions", {')
put('server?.setNet({ rtt: profile.rtt - added,', 'server?.setNet({ rtt: process.env.REAL_LINE === "1" ? 0 : profile.rtt - added,')
put('  await page.evaluate((dest) => { window.pageMoves.arm(dest); }, move.dest);\n  const [x, y]', '''  await page.evaluate((dest) => { window.pageMoves.arm(dest); }, move.dest);
  if (process.env.TRACE_TO !== undefined) await browser.startTracing(page, { path: `${process.env.TRACE_TO}/${String(Date.now())}.json`, categories: ["devtools.timeline", "blink.user_timing", "disabled-by-default-devtools.timeline"] });
  const [x, y]''')
put('''    await page.mouse.up();
  }
  return timed(page);
}
''', '''    await page.mouse.up();
  }
  const took = await timed(page);
  if (process.env.TRACE_TO !== undefined) { await browser.stopTracing(); console.log(`traced ${JSON.stringify({ total: took.total, marks: took.marks })}`); }
  return took;
}
''')
p.write_text(s)
