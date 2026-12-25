"Processes, and what they coordinate with. One process runs at a time, and it keeps its turn until it
waits, yields, ends, or makes a process with a higher priority ready. So code here that does none of
these needs no lock. lib/smalltalk/processes.js has the scheduler."

"The first ten instance variables are the scheduler's: FIELDS in processes.js. Then `block` and `arguments`, which it reads to start a process."
Class {
	#name : 'Process',
	#superclass : 'Object',
	#instVars : [ 'state', 'priority', 'resumer', 'answer', 'suspendedContext', 'myList', 'wokenBy', 'foreground', 'joiners', 'handlers',
		'block', 'arguments', 'name', 'env', 'terminating', 'effectiveProcess' ],
	#classVars : [ 'PSKeys', 'InheritablePSKeys' ],
	#category : 'Kernel-Processes'
}
Process class >> on: aBlock [ ^ self on: aBlock arguments: #() ]
Process class >> on: aBlock arguments: anArray [ | p |
	p := self new.
	p block: aBlock arguments: anArray rawList.
	Processor activeProcess installEnvIntoForked: p.
	^ p
]
Process class >> allocatePSKey: aVariable [ | index |
	PSKeys ifNil: [ PSKeys := OrderedCollection new ].
	index := PSKeys indexOf: aVariable.
	index = 0 ifTrue: [ PSKeys add: aVariable. index := PSKeys size ].
	aVariable isInheritable ifTrue: [
		InheritablePSKeys ifNil: [ InheritablePSKeys := Set new ].
		InheritablePSKeys add: index ].
	^ index
]
Process class >> updateInheritableKeys [
	InheritablePSKeys := Set new.
	PSKeys ifNotNil: [ PSKeys withIndexDo: [ :v :i | v isInheritable ifTrue: [ InheritablePSKeys add: i ] ] ]
]
Process class >> inheritableKeys [ ^ InheritablePSKeys ]
Process class >> variableAt: index [ ^ PSKeys at: index ]
Process >> initialize [ state := 'suspended'. priority := 40. terminating := false. self initializeLists ]
Process >> initializeLists [
	<rholang: 'match self { (_, o) => { for (@[a, b, c, d, e, f, g, h, _, _ ...rest], @el <- $state(o)) { $state(o)!([a, b, c, d, e, f, g, h, [], []] ++ rest, el) | ret!(self) } } }'>
]
Process >> block: aBlock arguments: aList [ block := aBlock. arguments := aList ]
Process >> state [ ^ state = 'running' ifTrue: [ #active ] ifFalse: [ state asSymbol ] ]
Process >> isActive [ ^ state = 'running' ]
Process >> isActiveProcess [ ^ state = 'running' ]
Process >> isReady [ ^ state = 'ready' ]
Process >> isWaiting [ ^ state = 'waiting' ]
Process >> isSuspended [ ^ state = 'suspended' ]
Process >> isTerminated [ ^ state = 'terminated' ]
Process >> isTerminating [ ^ terminating == true or: [ state = 'terminated' ] ]
Process >> suspendingList [ ^ myList isString ifTrue: [ nil ] ifFalse: [ myList ] ]
Process >> name [ ^ name ifNil: [ self hash printString ] ]
Process >> name: aString [ name := aString ]
Process >> printOn: aStream [ super printOn: aStream. aStream nextPutAll: ' ('; nextPutAll: self state; nextPut: $) ]
Process >> priority [ ^ priority ]
Process >> priority: anInteger [ | wasReady |
	(anInteger between: Processor lowestPriority and: Processor highestPriority)
		ifFalse: [ ^ self error: 'Invalid priority: ' , anInteger printString ].
	(wasReady := self isReady) ifTrue: [ self dequeue ].
	priority := anInteger.
	wasReady ifTrue: [ self enqueue ].
	self isActive ifTrue: [ Processor goToEndOfQueue ] ifFalse: [ Processor preempt ]
]
Process >> dequeue [ <rholang: '$rt("dequeue")!(self, *ret)'> ]
Process >> enqueue [ <rholang: '$rt("enqueue")!(self, *ret)'> ]
Process >> resume [ self makeReady. Processor preempt ]
Process >> makeReady [ <rholang: '$rt("resume")!(self, *ret)'> ]
Process >> suspend [ ^ self isActive ifTrue: [ self suspendActive ] ifFalse: [ self suspendOther ] ]
Process >> suspendActive [ <rholang: '$rt("block")!("suspended", *ret, Nil, Nil, ctx)'> ]
Process >> suspendOther [ <rholang: '$rt("suspendOther")!(self, *ret)'> ]
Process >> terminate [
	terminating := true.
	^ self isActive ifTrue: [ self terminateActive ] ifFalse: [ self terminateOther ]
]
Process >> terminateActive [ <rholang: '$rt("terminateSelf")!(ctx)'> ]
Process >> terminateOther [ <rholang: '$rt("terminateOther")!(self, ctx, *ret)'> ]
Process >> on: exceptionClass do: handlerBlock [
	<rholang: 'match self { (_, o) => { for (@[a, b, c, d, e, f, g, h, i, hs ...rest], @el <- $state(o)) {
		$state(o)!([a, b, c, d, e, f, g, h, i, hs ++ [(exceptionClass, handlerBlock)]] ++ rest, el) | ret!(self) } } }'>
]
Process >> effectiveProcess [ ^ effectiveProcess ifNil: [ self ] ]
Process >> effectiveProcess: aProcess [ effectiveProcess := aProcess ]
Process >> evaluate: aBlock onBehalfOf: aProcess [ | old |
	old := effectiveProcess.
	effectiveProcess := aProcess.
	^ aBlock ensure: [ effectiveProcess := old ]
]
Process >> psValueAt: index [ ^ env ifNotNil: [ env at: index ifAbsent: [ nil ] ] ]
Process >> psValueAt: index put: value [
	env ifNil: [ env := Dictionary new ].
	value isNil ifTrue: [ env removeKey: index ifAbsent: [ ] ] ifFalse: [ env at: index put: value ].
	^ value
]
Process >> resetPSValueAt: index [ self psValueAt: index put: nil ]
Process >> installEnvIntoForked: aProcess [ | keys |
	env ifNil: [ ^ self ].
	(keys := Process inheritableKeys) ifNil: [ ^ self ].
	keys do: [ :i | (self psValueAt: i) ifNotNil: [ :v | (Process variableAt: i) installValue: v intoForked: aProcess from: self ] ]
]

BlockClosure >> newProcess [ ^ Process on: self ]
BlockClosure >> newProcessWith: anArray [ ^ Process on: self arguments: anArray asArray ]
BlockClosure >> fork [ ^ self newProcess priority: Processor activePriority; resume; yourself ]
BlockClosure >> forkAt: anInteger [ ^ self newProcess priority: anInteger; resume; yourself ]
BlockClosure >> forkNamed: aString [ ^ self newProcess name: aString; priority: Processor activePriority; resume; yourself ]
BlockClosure >> forkAt: anInteger named: aString [ ^ self newProcess name: aString; priority: anInteger; resume; yourself ]
BlockClosure >> on: exceptionClass fork: handlerBlock [
	"The handler runs in a new process, and the exception goes on to outer handlers."
	^ self on: exceptionClass do: [ :e | [ handlerBlock cull: e ] fork. e pass ]
]
BlockClosure >> forkAndWait [ | done |
	done := Semaphore new.
	[ self ensure: [ done signal ] ] fork.
	done wait
]
BlockClosure >> valueWithin: aDuration onTimeout: timeoutBlock [ | done process result expired |
	done := Semaphore new.
	process := [ [ result := self value ] ensure: [ done signal ] ] fork.
	expired := done waitTimeoutMilliseconds: aDuration asMilliSeconds.
	^ expired ifTrue: [ process terminate. timeoutBlock value ] ifFalse: [ result ]
]

"`Processor` is the only one."
Class { #name : 'ProcessorScheduler', #superclass : 'Object', #category : 'Kernel-Processes' }
ProcessorScheduler >> realActiveProcess [ <rholang: 'for (@p <<- @(*st, "active")) { ret!(p) }'> ]
ProcessorScheduler >> activeProcess [ ^ self realActiveProcess effectiveProcess ]
ProcessorScheduler >> activePriority [ ^ self activeProcess priority ]
ProcessorScheduler >> yield [ <rholang: '$rt("yield")!(self, ctx, *ret)'> ]
"Let ready processes of higher priorities run."
ProcessorScheduler >> preempt [ <rholang: '$rt("preempt")!(self, ctx, *ret)'> ]
ProcessorScheduler >> goToEndOfQueue [ <rholang: '$rt("giveWay")!(self, ctx, *ret)'> ]
ProcessorScheduler >> terminateActive [ self activeProcess terminate ]
ProcessorScheduler >> terminateRealActive [ self realActiveProcess terminate ]
ProcessorScheduler >> sleep: aDuration [ aDuration wait ]
ProcessorScheduler >> waitingProcessesAt: aPriority [ ^ Array fromRaw: (self rawReadyAt: aPriority) ]
ProcessorScheduler >> rawReadyAt: p [ <rholang: 'for (@(q, _, _, _, _) <<- @(*st, "sched")) { ret!(q.getOrElse(p, [])) }'> ]
ProcessorScheduler >> timingPriority [ ^ 80 ]
ProcessorScheduler >> highIOPriority [ ^ 70 ]
ProcessorScheduler >> lowIOPriority [ ^ 60 ]
ProcessorScheduler >> userInterruptPriority [ ^ 50 ]
ProcessorScheduler >> userSchedulingPriority [ ^ 40 ]
ProcessorScheduler >> userBackgroundPriority [ ^ 30 ]
ProcessorScheduler >> systemBackgroundPriority [ ^ 20 ]
ProcessorScheduler >> systemRockBottomPriority [ ^ 10 ]
ProcessorScheduler >> lowestPriority [ ^ 10 ]
ProcessorScheduler >> highestPriority [ ^ 80 ]
ProcessorScheduler >> printOn: aStream [ aStream nextPutAll: 'Processor' ]

"The scheduler reads `excessSignals` and, in the indexed part, the processes that wait."
Class { #name : 'Semaphore', #superclass : 'Object', #instVars : [ 'excessSignals' ], #category : 'Kernel-Processes' }
Semaphore class >> new [ ^ self basicNew initSignals ]
Semaphore class >> forMutualExclusion [ ^ self new signal ]
Semaphore >> initSignals [ <rholang: 'match self { (_, o) => { for (@[_ ...iv], _ <- $state(o)) { $state(o)!([0] ++ iv, []) | ret!(self) } } }'> ]
Semaphore >> consumeAllSignals [ excessSignals := 0 ]
Semaphore >> isSignaled [ ^ excessSignals > 0 ]
Semaphore >> size [ ^ self basicSize ]
Semaphore >> isEmpty [ ^ self basicSize = 0 ]
Semaphore >> isEmptyOrNil [ ^ self isEmpty ]
Semaphore >> notEmpty [ ^ self basicSize > 0 ]
Semaphore >> signal [ self signalOnly. Processor preempt ]
Semaphore >> signalOnly [ <rholang: '$rt("semSignal")!(self, *ret)'> ]
Semaphore >> signalAll [ [ self isEmpty ] whileFalse: [ self signal ] ]
Semaphore >> wait [ <rholang: '$rt("semWait")!(self, self, ctx, *ret)'> ]
"Answers whether the time ran out."
Semaphore >> waitTimeoutMilliseconds: ms [ ^ self rawWait: (ms max: 0) truncated ]
Semaphore >> rawWait: ms [
	<rholang: 'match self { (_, o) => { for (@[n ..._], _ <<- $state(o)) { if (n > 0) { $rt("semWait")!(self, false, ctx, *ret) } else {
		for (@p <<- @(*st, "active")) { new r in { $rt("addTimer")!(("timeout", p, *ret), ms, *r) | for (_ <- r) { $rt("semWait")!(self, false, ctx, *ret) } } }
	} } } }'>
]
Semaphore >> waitTimeoutMSecs: ms [ ^ self waitTimeoutMilliseconds: ms ]
Semaphore >> waitTimeoutSeconds: n [ ^ self waitTimeoutMilliseconds: n * 1000 ]
Semaphore >> wait: aDuration [ ^ self waitTimeoutMilliseconds: aDuration asMilliSeconds ]
Semaphore >> waitTimeoutMilliseconds: ms onCompletion: completionBlock onTimeout: timeoutBlock [
	^ (self waitTimeoutMilliseconds: ms) ifTrue: [ timeoutBlock value ] ifFalse: [ completionBlock value ]
]
Semaphore >> waitTimeoutSeconds: n onCompletion: completionBlock onTimeout: timeoutBlock [
	^ self waitTimeoutMilliseconds: n * 1000 onCompletion: completionBlock onTimeout: timeoutBlock
]
"A process that is terminated between its signal and its turn gives the signal back, so this is safe."
Semaphore >> critical: aBlock [ self wait. ^ aBlock ensure: [ self signal ] ]
Semaphore >> critical: aBlock ifCurtailed: terminationBlock [ ^ self critical: [ aBlock ifCurtailed: terminationBlock ] ]
Semaphore >> critical: aBlock ifError: errorBlock [ | failure value |
	self critical: [ value := aBlock on: Error do: [ :e | failure := e. nil ] ].
	^ failure isNil ifTrue: [ value ] ifFalse: [ errorBlock cull: failure ]
]
Semaphore >> critical: aBlock ifLocked: lockedBlock [ ^ excessSignals = 0 ifTrue: [ lockedBlock value ] ifFalse: [ self critical: aBlock ] ]
Semaphore >> criticalReleasingOnError: aBlock [ | caught |
	self wait.
	caught := true.
	^ [ aBlock on: Exception do: [ :e | caught ifTrue: [ caught := false. self signal ]. e pass ] ] ensure: [ caught ifTrue: [ self signal ] ]
]
Semaphore >> resumeProcess: aProcess [ aProcess suspendingList == self ifTrue: [ aProcess suspend; resume ] ]
Semaphore >> terminateProcess [ self isEmpty ifFalse: [ (self basicAt: 1) terminate ] ]

"A lock that its owner may take again."
Class { #name : 'Mutex', #superclass : 'Object', #instVars : [ 'semaphore', 'owner' ], #category : 'Kernel-Processes' }
Mutex >> initialize [ semaphore := Semaphore forMutualExclusion ]
Mutex >> semaphore [ ^ semaphore ]
Mutex >> owner [ ^ owner ]
Mutex >> critical: aBlock [ | active |
	active := Processor activeProcess.
	active == owner ifTrue: [ ^ aBlock value ].
	semaphore wait.
	owner := active.
	^ aBlock ensure: [ owner := nil. semaphore signal ]
]

"A lock with conditions to wait for. Those who wait let others in."
Class { #name : 'Monitor', #superclass : 'Object', #instVars : [ 'mutex', 'ownerProcess', 'nestingLevel', 'queues' ], #category : 'Kernel-Processes' }
Monitor >> initialize [ mutex := Semaphore forMutualExclusion. nestingLevel := 0. queues := IdentityDictionary new ]
Monitor >> critical: aBlock [ self enter. ^ aBlock ensure: [ self exit ] ]
Monitor >> enter [
	Processor activeProcess == ownerProcess ifTrue: [ nestingLevel := nestingLevel + 1. ^ self ].
	mutex wait.
	ownerProcess := Processor activeProcess.
	nestingLevel := 1
]
Monitor >> exit [
	nestingLevel := nestingLevel - 1.
	nestingLevel < 1 ifTrue: [ ownerProcess := nil. mutex signal ]
]
Monitor >> isOwnerProcess [ ^ Processor activeProcess == ownerProcess ]
Monitor >> checkOwnerProcess [ self isOwnerProcess ifFalse: [ self error: 'Monitor access violation' ] ]
Monitor >> cleanup [ self checkOwnerProcess ]
Monitor >> queueFor: aSymbolOrNil [ ^ queues at: (aSymbolOrNil ifNil: [ #default ]) ifAbsentPut: [ OrderedCollection new ] ]
Monitor >> waitInQueue: aQueue maxMilliseconds: msOrNil [ | lock level me |
	lock := Semaphore new.
	aQueue addLast: lock.
	level := nestingLevel.
	me := ownerProcess.
	ownerProcess := nil.
	nestingLevel := 0.
	mutex signal.
	[ msOrNil isNil ifTrue: [ lock wait ] ifFalse: [ lock waitTimeoutMilliseconds: msOrNil ] ]
		ensure: [ aQueue remove: lock ifAbsent: [ ]. mutex wait. ownerProcess := me. nestingLevel := level ]
]
Monitor >> wait [ ^ self waitFor: nil maxMilliseconds: nil ]
Monitor >> waitFor: aSymbol [ ^ self waitFor: aSymbol maxMilliseconds: nil ]
Monitor >> waitFor: aSymbol maxMilliseconds: ms [ self checkOwnerProcess. self waitInQueue: (self queueFor: aSymbol) maxMilliseconds: ms ]
Monitor >> waitFor: aSymbol maxSeconds: n [ ^ self waitFor: aSymbol maxMilliseconds: (n * 1000) asInteger ]
Monitor >> waitMaxMilliseconds: ms [ ^ self waitFor: nil maxMilliseconds: ms ]
Monitor >> waitMaxSeconds: n [ ^ self waitFor: nil maxMilliseconds: (n * 1000) asInteger ]
Monitor >> waitWhile: aBlock [ ^ self waitWhile: aBlock for: nil maxMilliseconds: nil ]
Monitor >> waitWhile: aBlock for: aSymbol [ ^ self waitWhile: aBlock for: aSymbol maxMilliseconds: nil ]
Monitor >> waitWhile: aBlock maxMilliseconds: ms [ ^ self waitWhile: aBlock for: nil maxMilliseconds: ms ]
Monitor >> waitWhile: aBlock maxSeconds: n [ ^ self waitWhile: aBlock for: nil maxMilliseconds: (n * 1000) asInteger ]
Monitor >> waitWhile: aBlock for: aSymbol maxSeconds: n [ ^ self waitWhile: aBlock for: aSymbol maxMilliseconds: (n * 1000) asInteger ]
Monitor >> waitWhile: aBlock for: aSymbol maxMilliseconds: ms [
	self checkOwnerProcess.
	[ aBlock value ] whileTrue: [ self waitInQueue: (self queueFor: aSymbol) maxMilliseconds: ms ]
]
Monitor >> waitUntil: aBlock [ ^ self waitUntil: aBlock for: nil maxMilliseconds: nil ]
Monitor >> waitUntil: aBlock for: aSymbol [ ^ self waitUntil: aBlock for: aSymbol maxMilliseconds: nil ]
Monitor >> waitUntil: aBlock maxMilliseconds: ms [ ^ self waitUntil: aBlock for: nil maxMilliseconds: ms ]
Monitor >> waitUntil: aBlock maxSeconds: n [ ^ self waitUntil: aBlock for: nil maxMilliseconds: (n * 1000) asInteger ]
Monitor >> waitUntil: aBlock for: aSymbol maxSeconds: n [ ^ self waitUntil: aBlock for: aSymbol maxMilliseconds: (n * 1000) asInteger ]
Monitor >> waitUntil: aBlock for: aSymbol maxMilliseconds: ms [ ^ self waitWhile: [ aBlock value not ] for: aSymbol maxMilliseconds: ms ]
Monitor >> signal [ ^ self signal: nil ]
Monitor >> signal: aSymbol [ | queue |
	self checkOwnerProcess.
	queue := self queueFor: aSymbol.
	queue isEmpty ifTrue: [ queue := self queueFor: nil ].
	queue isEmpty ifFalse: [ queue removeFirst signal ]
]
Monitor >> signalAll [ ^ self signalAll: nil ]
Monitor >> signalAll: aSymbol [
	self checkOwnerProcess.
	self signalAllInQueue: (self queueFor: nil).
	aSymbol ifNotNil: [ self signalAllInQueue: (self queueFor: aSymbol) ]
]
Monitor >> signalReallyAll [ self checkOwnerProcess. queues do: [ :q | self signalAllInQueue: q ] ]
Monitor >> signalAllInQueue: aQueue [ [ aQueue isEmpty ] whileFalse: [ aQueue removeFirst signal ] ]

"Time passes only while every process waits: see docs/smalltalk.md."
Class {
	#name : 'Delay',
	#superclass : 'Object',
	#instVars : [ 'millisecondDelayDuration', 'delaySemaphore', 'resumptionTick' ],
	#category : 'Kernel-Processes'
}
Delay class >> forMilliseconds: n [ ^ self new setDelay: n forSemaphore: Semaphore new ]
Delay class >> forSeconds: n [ ^ self forMilliseconds: n * 1000 ]
Delay class >> forMinutes: n [ ^ self forMilliseconds: n * 60000 ]
Delay class >> forHours: n [ ^ self forMilliseconds: n * 3600000 ]
Delay class >> forDays: n [ ^ self forMilliseconds: n * 86400000 ]
Delay class >> forDuration: d [ ^ self forMilliseconds: d asMilliSeconds ]
Delay class >> timeoutSemaphore: aSemaphore afterMSecs: ms [ ^ (self new setDelay: ms forSemaphore: aSemaphore) schedule; yourself ]
"Milliseconds this program has waited so far."
Delay class >> clock [ <rholang: '$rt("elapsed")!(*ret)'> ]
Delay >> setDelay: ms forSemaphore: aSemaphore [
	millisecondDelayDuration := ms truncated.
	millisecondDelayDuration < 0 ifTrue: [ self error: 'delay times cannot be negative' ].
	delaySemaphore := aSemaphore
]
Delay >> asDelay [ ^ self ]
Delay >> delaySemaphore [ ^ delaySemaphore ]
Delay >> millisecondDelayDuration [ ^ millisecondDelayDuration ]
Delay >> duration [ ^ Duration milliSeconds: millisecondDelayDuration ]
Delay >> resumptionTick [ ^ resumptionTick ]
Delay >> millisecondsToGo [ ^ resumptionTick isNil ifTrue: [ 0 ] ifFalse: [ resumptionTick - Delay clock max: 0 ] ]
Delay >> beingWaitedOn [ ^ resumptionTick notNil and: [ Delay clock < resumptionTick ] ]
Delay >> isExpired [ ^ delaySemaphore isSignaled ]
Delay >> schedule [
	self beingWaitedOn ifTrue: [ ^ self error: 'This Delay has already been scheduled.' ].
	millisecondDelayDuration = 0 ifTrue: [ delaySemaphore signal. ^ self ].
	resumptionTick := self addTimer: delaySemaphore after: millisecondDelayDuration
]
Delay >> unschedule [
	resumptionTick ifNil: [ ^ self ].
	self removeTimer: delaySemaphore at: resumptionTick.
	resumptionTick := nil
]
Delay >> addTimer: aSemaphore after: ms [ <rholang: '$rt("addTimer")!(aSemaphore, ms, *ret)'> ]
Delay >> removeTimer: aSemaphore at: tick [ <rholang: '$rt("removeTimer")!(aSemaphore, tick, *ret)'> ]
Delay >> wait [ self schedule. [ delaySemaphore wait ] ifCurtailed: [ self unschedule ] ]
Delay >> printOn: aStream [ super printOn: aStream. aStream nextPut: $(; print: millisecondDelayDuration; nextPutAll: ' msecs)' ]

"Queues between processes: `next` waits until there is something."
Class { #name : 'SharedQueue', #superclass : 'Object', #instVars : [ 'items', 'available' ], #category : 'Collections-Sequenceable' }
SharedQueue class >> new: anInteger [ ^ self new ]
SharedQueue class >> withAll: aCollection [ | q | q := self new. aCollection do: [ :x | q nextPut: x ]. ^ q ]
SharedQueue >> initialize [ items := OrderedCollection new. available := Semaphore new ]
SharedQueue >> nextPut: anObject [
	items addLast: anObject.
	available isEmpty ifFalse: [ available signal ].
	^ anObject
]
SharedQueue >> nextPutAll: aCollection [ aCollection do: [ :x | self nextPut: x ]. ^ aCollection ]
SharedQueue >> next [ [ items isEmpty ] whileTrue: [ available wait ]. ^ items removeFirst ]
"Answers nil when nothing came in time."
SharedQueue >> nextWithin: aDuration [ | end left |
	end := Delay clock + aDuration asMilliSeconds.
	[ items isEmpty ] whileTrue: [
		left := end - Delay clock.
		left <= 0 ifTrue: [ ^ nil ].
		available waitTimeoutMilliseconds: left ].
	^ items removeFirst
]
SharedQueue >> nextOrNil [ ^ items isEmpty ifTrue: [ nil ] ifFalse: [ items removeFirst ] ]
SharedQueue >> nextIfNone: aBlock [ ^ items isEmpty ifTrue: [ aBlock value ] ifFalse: [ items removeFirst ] ]
SharedQueue >> nextOrNilSuchThat: aBlock [ | i |
	i := items findFirst: aBlock.
	^ i = 0 ifTrue: [ nil ] ifFalse: [ items removeAt: i ]
]
SharedQueue >> findFirst: aBlock [ ^ self nextOrNilSuchThat: aBlock ]
SharedQueue >> peek [ ^ items isEmpty ifTrue: [ nil ] ifFalse: [ items first ] ]
SharedQueue >> contents [ ^ items copy ]
SharedQueue >> items [ ^ items ]
SharedQueue >> size [ ^ items size ]
SharedQueue >> isEmpty [ ^ items isEmpty ]
SharedQueue >> notEmpty [ ^ items notEmpty ]
SharedQueue >> atEnd [ ^ items isEmpty ]
SharedQueue >> flush [ items := OrderedCollection new ]
SharedQueue >> removeAll [ self flush ]
SharedQueue >> flush: aBlock [ [ items isEmpty ] whileFalse: [ aBlock value: items removeFirst ] ]
SharedQueue >> flushAllSuchThat: aBlock [ items := items reject: aBlock ]
SharedQueue >> postCopy [ items := items copy. available := Semaphore new ]
SharedQueue >> printOn: aStream [ aStream nextPutAll: self class name; nextPutAll: ' with '; print: items size; nextPutAll: ' items' ]
Class { #name : 'AtomicSharedQueue', #superclass : 'SharedQueue', #category : 'Collections-Sequenceable' }
Class { #name : 'WaitfreeQueue', #superclass : 'SharedQueue', #category : 'Collections-Sequenceable' }

"Variables that have a value for each process."
Class { #name : 'ProcessSpecificVariable', #superclass : 'Object', #instVars : [ 'index' ], #classInstVars : [ 'soleInstance' ], #category : 'Kernel-Processes' }
ProcessSpecificVariable class >> new [ | v | v := super new. v index: (Process allocatePSKey: v). ^ v ]
ProcessSpecificVariable class >> soleInstance [ ^ soleInstance ifNil: [ soleInstance := self new ] ]
ProcessSpecificVariable class >> resetSoleInstance [ soleInstance := nil ]
ProcessSpecificVariable class >> isInheritable [ ^ false ]
ProcessSpecificVariable class >> value [ ^ self soleInstance value ]
ProcessSpecificVariable >> index [ ^ index ]
ProcessSpecificVariable >> index: anInteger [ index := anInteger ]
ProcessSpecificVariable >> default [ ^ nil ]
ProcessSpecificVariable >> isInheritable [ ^ self class isInheritable ]
ProcessSpecificVariable >> installValue: anObject intoForked: newProcess from: ownerProcess [ newProcess psValueAt: index put: anObject ]
ProcessSpecificVariable >> value [ ^ (Processor activeProcess psValueAt: index) ifNil: [ self default ] ]
ProcessSpecificVariable >> valueOrNil [ ^ Processor activeProcess psValueAt: index ]
Class { #name : 'ProcessLocalVariable', #superclass : 'ProcessSpecificVariable', #category : 'Kernel-Processes' }
ProcessLocalVariable class >> value: anObject [ ^ self soleInstance value: anObject ]
ProcessLocalVariable >> value: anObject [ ^ Processor activeProcess psValueAt: index put: anObject ]
Class { #name : 'DynamicVariable', #superclass : 'ProcessSpecificVariable', #category : 'Kernel-Processes' }
DynamicVariable class >> value: anObject during: aBlock [ ^ self soleInstance value: anObject during: aBlock ]
DynamicVariable >> value: anObject during: aBlock [ | process old |
	process := Processor activeProcess.
	old := process psValueAt: index.
	process psValueAt: index put: anObject.
	^ aBlock ensure: [ process psValueAt: index put: old ]
]
