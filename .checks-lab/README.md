# Is a break in the server still noticed?

Puts one small break at a time into the server's code, runs the database suites that should notice it, and puts the code back. A break counts as noticed only when a named case fails that was
green just before. Each lane has a checkout and a PostgreSQL of its own on the machine, made for the run and thrown away with it. Measuring only; this branch is never merged.
