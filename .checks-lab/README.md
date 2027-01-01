# Do shortened tests still ask the same?

Seventeen test files lose lines that they shared with one another or repeated in every case; three small helper files
hold them now. Here each of these files is played beside its form on the public master, on one machine: the same titles, all
green (where single cases were gathered into a table they may stand in another order, which the log says). Then small mistakes
are planted in the product's own code, one at a time, and the cases that go red must be the same ones in both forms. The tour's four browser files are played on the built site, which is built anew with each
mistake. The project's own check (lint, types, related tests) runs as well. Every file is put back.
Measuring only; this branch is never merged.
