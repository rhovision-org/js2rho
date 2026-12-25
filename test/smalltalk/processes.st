"Processes and what coordinates them. The order of the results is part of the test: every node must get the same one."
| log note s q m mon p results lock |
log := OrderedCollection new.
note := [ :x | log add: x ].

"fork does not run the block yet; a process with a higher priority runs at once"
[ note value: 'forked' ] fork.
note value: 'main'.
[ note value: 'urgent' ] forkAt: Processor userInterruptPriority.
Processor yield.
Transcript show: log asArray printString. log removeAll.

"a process keeps its turn, so this needs no lock"
results := 0.
1 to: 5 do: [ :i | [ 1 to: 10 do: [ :k | results := results + 1 ] ] fork ].
(Delay forMilliseconds: 1) wait.
Transcript show: results printString.

"semaphores serve in order"
s := Semaphore new.
#(1 2 3) do: [ :i | [ s wait. note value: i ] fork ].
Processor yield.
3 timesRepeat: [ s signal ].
Processor yield.
Transcript show: log asArray printString. log removeAll.

"a producer and two consumers"
q := SharedQueue new.
#(a b) do: [ :name | [ [ | x | x := q next. note value: name -> x. x = 0 ] whileFalse ] fork ].
[ 1 to: 4 do: [ :i | q nextPut: i. (Delay forSeconds: 1) wait ]. q nextPut: 0; nextPut: 0 ] fork.
(Delay forSeconds: 10) wait.
Transcript show: log asArray printString. log removeAll.

"a mutex may be taken again by its owner, and an error gives it back"
m := Mutex new.
Transcript show: (m critical: [ m critical: [ 'twice' ] ]).
[ m critical: [ 1 / 0 ] ] on: ZeroDivide do: [ :e | e return ].
[ m critical: [ note value: 'free again' ] ] forkAt: 50.
Transcript show: log asArray printString. log removeAll.

"a monitor waits for a condition"
mon := Monitor new. results := 0.
[ mon critical: [ mon waitUntil: [ results >= 3 ]. note value: 'three' ] ] fork.
Processor yield.
3 timesRepeat: [ mon critical: [ results := results + 1. mon signalAll ]. Processor yield ].
Transcript show: log asArray printString. log removeAll.

"the clock moves only when every process waits; the shorter delay ends first"
[ (Delay forSeconds: 3600) wait. note value: 'an hour' ] fork.
[ 2 seconds wait. note value: 'two seconds' ] fork.
Transcript show: (Time millisecondsToRun: [ 1 day wait ]) printString.
Transcript show: log asArray printString. log removeAll.

"time limits"
Transcript show: (Semaphore new waitTimeoutSeconds: 5) printString.
Transcript show: ([ 1 hour wait. 'done' ] valueWithin: 1 minute onTimeout: [ 'too late' ]).
Transcript show: ([ 1 second wait. 'done' ] valueWithin: 1 minute onTimeout: [ 'too late' ]).
Transcript show: (q nextWithin: 1 second) printString.

"terminate runs the ensure: blocks, in the process that ends, and lets go of locks"
lock := Semaphore forMutualExclusion.
p := [ [ lock critical: [ 1 day wait ] ] ensure: [ note value: Processor activeProcess == p ] ] fork.
Processor yield.
p terminate.
Transcript show: { p isTerminated. lock isSignaled. log asArray } printString. log removeAll.

"suspend and resume"
p := [ note value: 1. Processor activeProcess suspend. note value: 2 ] fork.
Processor yield. note value: p state.
p resume. Processor yield. note value: p state.
Transcript show: log asArray printString. log removeAll.

"an error in one process does not stop the others"
[ self error: 'in a fork' ] fork.
Processor yield.

"a process left behind runs until it waits, and its delays never end"
[ Transcript show: 'left behind'. 1 second wait. Transcript show: 'never shown' ] fork.
'end'
