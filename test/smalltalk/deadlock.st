"Nothing can ever wake the main program."
| lock |
lock := Semaphore new.
[ lock wait ] fork.
lock wait.
'not reached'
