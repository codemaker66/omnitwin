import pathlib
p = pathlib.Path("scripts/page-moves/measure.mjs"); s = p.read_text()
def put(old, new):
    global s
    assert s.count(old) == 1, (s.count(old), old); s = s.replace(old, new)
put('  await page.evaluate((dest) => { window.pageMoves.arm(dest); }, move.dest);\n', '''  await page.evaluate((dest) => { window.pageMoves.arm(dest); }, move.dest);
  await devtools.send("Performance.enable"); await devtools.send("Profiler.enable"); await devtools.send("Profiler.setSamplingInterval", { interval: 200 }); await devtools.send("Profiler.start");
''')
put('''    await page.mouse.up();
  }
  return timed(page);
}
''', '''    await page.mouse.up();
  }
  const took = await timed(page);
  const { profile: cpu } = await devtools.send("Profiler.stop");
  const metrics = (await devtools.send("Performance.getMetrics")).metrics; const origin = await page.evaluate(() => performance.timeOrigin);
  writeFileSync(join(out, `cpu-${String(Date.now())}.json`), JSON.stringify({ dest: move.dest.path, navigationStart: metrics.find((m) => m.name === "NavigationStart").value, origin, took, cpu }));
  return took;
}
''')
p.write_text(s)
