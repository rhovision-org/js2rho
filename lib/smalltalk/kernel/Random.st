"Every node that runs a program must compute the same numbers, so a generator always starts from a
seed: the one it is given, or a count of the generators made so far in this program. Anyone can work
out the numbers in advance, so they are for tests and balanced data structures, not for lotteries."
Class { #name : 'Random', #superclass : 'Object', #instVars : [ 'seed' ], #classVars : [ 'Count', 'Default' ], #category : 'Random-Core' }
Random class >> seed: anInteger [ ^ self basicNew seed: anInteger ]
Random class >> new [ ^ self seed: self countedSeed ]
Random class >> countedSeed [ Count := (Count ifNil: [ 0 ]) + 1. ^ Count ]
Random class >> default [ ^ Default ifNil: [ Default := self new ] ]
Random >> seed: anInteger [ seed := anInteger asInteger \\ 2147483646 + 1. 3 timesRepeat: [ self nextState ] ]
Random >> seed [ ^ seed ]
"The Lehmer generator called MINSTD: a number from 1 to 2147483646."
Random >> nextState [ ^ seed := seed * 48271 \\ 2147483647 ]
"A Float from 0, included, to 1, not included."
Random >> next [ ^ (self nextState - 1) asFloat / 2147483646 ]
Random >> next: n [ ^ (1 to: n) asArray collect: [ :i | self next ] ]
Random >> nextInteger: n [ | range value |
	(n isInteger and: [ n > 0 ]) ifFalse: [ ^ self error: n printString , ' must be a positive integer' ].
	range := 1. value := 0.
	[ value := value * 2147483646 + (self nextState - 1). range := range * 2147483646. range < (n * 1000000) ] whileTrue.
	^ value \\ n + 1
]
Random >> nextIntegerBetween: a and: b [ ^ a - 1 + (self nextInteger: b - a + 1) ]
Random >> between: a and: b [ ^ self nextIntegerBetween: a and: b ]

Integer >> atRandom [ ^ self atRandom: Random default ]
Integer >> atRandom: aRandom [ ^ aRandom nextInteger: self ]
Collection >> atRandom [ ^ self atRandom: Random default ]
Collection >> atRandom: aRandom [ ^ self asArray atRandom: aRandom ]
Collection >> shuffled [ ^ self shuffledBy: Random default ]
Collection >> shuffledBy: aRandom [ ^ self asArray copy shuffleBy: aRandom ]
SequenceableCollection >> atRandom: aRandom [ self emptyCheck. ^ self at: (aRandom nextInteger: self size) ]
SequenceableCollection >> shuffledBy: aRandom [ ^ self copy shuffleBy: aRandom ]
SequenceableCollection >> shuffle [ ^ self shuffleBy: Random default ]
SequenceableCollection >> shuffleBy: aRandom [ self size to: 2 by: -1 do: [ :i | self swap: i with: (aRandom nextInteger: i) ] ]
