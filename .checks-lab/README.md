Checks for three required checks that failed with nothing wrong in the change.
Part 1 asks what the test database's server does when a process in its container loses its parent and ends with code 2, with and without --init.
Part 2 runs the changed foundry case, plants a forbidden property name in the message the case reads, and runs the package's lint and typecheck.
