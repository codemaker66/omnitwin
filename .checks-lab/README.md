Measures ways of running CI's checks in less machine time (T-1056). Never merged.
`parts.json` names the jobs, `part.sh` says what each one times, `lanes.sh` runs several test runs on one machine,
each with a PostgreSQL of its own at the address the suites require.
