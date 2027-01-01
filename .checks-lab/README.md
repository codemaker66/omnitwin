# Who notices a small mistake in the hall's measured numbers?

Puts one small mistake at a time into a copy of the web app and runs today's tests over it, the nearest file first and
the others only while nobody has noticed. What nobody notices is then put into the code as it stood before a change to
the tests, and the old test file is asked: if that one noticed it, the change lost something. Every file is put back.
Measuring only; this branch is never merged.
