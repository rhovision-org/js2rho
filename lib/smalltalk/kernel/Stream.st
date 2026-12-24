Class { #name : 'Stream', #superclass : 'Object', #category : 'Collections-Streams' }
Stream >> isStream [ ^ true ]
Stream >> next: n [ | out | out := OrderedCollection new. n timesRepeat: [ out addLast: self next ]. ^ out asArray ]
Stream >> do: aBlock [ [ self atEnd ] whileFalse: [ aBlock value: self next ] ]
Stream >> nextPutAll: c [ c do: [ :e | self nextPut: e ]. ^ c ]
Stream >> next: n put: x [ n timesRepeat: [ self nextPut: x ]. ^ x ]
Stream >> next: n putAll: c startingAt: i [ self nextPutAll: (c copyFrom: i to: i + n - 1). ^ c ]
Stream >> next: n putAll: c [ ^ self next: n putAll: c startingAt: 1 ]
Stream >> print: x [ x printOn: self ]
Stream >> << x [ x isString ifTrue: [ self nextPutAll: x ] ifFalse: [ x isCharacter ifTrue: [ self nextPut: x ] ifFalse: [ x isCollection ifTrue: [ self nextPutAll: x ] ifFalse: [ self nextPutAll: x asString ] ] ] ]
Stream >> store: x [ x storeOn: self ]
Stream >> write: c [ c putOn: self ]
Stream >> cr [ self nextPut: Character cr ]
Stream >> lf [ self nextPut: Character lf ]
Stream >> crlf [ self cr; lf ]
Stream >> crtab [ self cr; tab ]
Stream >> tab [ self nextPut: Character tab ]
Stream >> tab: n [ n timesRepeat: [ self tab ] ]
Stream >> space [ self nextPut: $  ]
Stream >> space: n [ n timesRepeat: [ self space ] ]
Stream >> flush [ ]
Stream >> close [ ]
Stream >> closed [ ^ false ]
Stream >> binary [ ]
Stream >> ascii [ ]
Stream >> isBinary [ ^ false ]
Stream >> upToEnd [ | out | out := OrderedCollection new. [ self atEnd ] whileFalse: [ out addLast: self next ]. ^ out asArray ]
Stream >> collect: aBlock [ | out | out := OrderedCollection new. self do: [ :e | out add: (aBlock value: e) ]. ^ out asArray readStream ]
Stream >> select: aBlock [ | out | out := OrderedCollection new. self do: [ :e | (aBlock value: e) ifTrue: [ out add: e ] ]. ^ out asArray readStream ]

"collection, position and readLimit have the names and meaning they have in Pharo, because
libraries that subclass or extend streams use them."
Class { #name : 'PositionableStream', #superclass : 'Stream', #instVars : [ 'collection', 'position', 'readLimit' ], #category : 'Collections-Streams' }
PositionableStream class >> on: aCollection [ ^ self basicNew on: aCollection ]
PositionableStream class >> on: aCollection from: a to: b [ ^ self basicNew on: aCollection from: a to: b ]
PositionableStream >> on: aCollection [ collection := aCollection. readLimit := aCollection size. position := 0. self reset ]
PositionableStream >> on: aCollection from: a to: b [ self on: (aCollection copyFrom: a to: b) ]
PositionableStream >> collection [ ^ collection ]
PositionableStream >> contents [ ^ collection copyFrom: 1 to: readLimit ]
PositionableStream >> originalContents [ ^ collection ]
PositionableStream >> position [ ^ position ]
PositionableStream >> position: n [ (n >= 0 and: [ n <= readLimit ]) ifTrue: [ position := n ] ifFalse: [ self positionError ] ]
PositionableStream >> positionError [ ^ self error: 'Attempt to set the position of a PositionableStream out of bounds' ]
PositionableStream >> reset [ position := 0 ]
PositionableStream >> resetToStart [ self reset ]
PositionableStream >> setToEnd [ position := readLimit ]
PositionableStream >> size [ ^ readLimit ]
PositionableStream >> atEnd [ <rholang: 'match self { (_, o) => { for (@[_, pos, lim ..._], _ <<- $state(o)) { ret!(pos >= lim) } } }'> ]
PositionableStream >> isEmpty [ ^ self atEnd and: [ position = 0 ] ]
PositionableStream >> notEmpty [ ^ self isEmpty not ]
PositionableStream >> skip: n [ position := (position + n min: readLimit) max: 0 ]
PositionableStream >> peek [ | x | self atEnd ifTrue: [ ^ nil ]. x := self next. position := position - 1. ^ x ]
PositionableStream >> peekFor: x [ self atEnd ifTrue: [ ^ false ]. self next = x ifTrue: [ ^ true ]. position := position - 1. ^ false ]
PositionableStream >> back [ self position = 0 ifTrue: [ ^ self error: 'Cannot go back' ]. self skip: -1. ^ self peek ]
PositionableStream >> peekBack [ | x | x := self back. self next. ^ x ]
PositionableStream >> upTo: x [ ^ self species: [ :out | | e | [ self atEnd or: [ (e := self next) = x ] ] whileFalse: [ out nextPut: e ] ] ]
PositionableStream >> species: aBlock [ | out | out := WriteStream on: collection species new. aBlock value: out. ^ out contents ]
PositionableStream >> upToAny: xs [ ^ self species: [ :out | | e | [ self atEnd or: [ xs includes: (e := self next) ] ] whileFalse: [ out nextPut: e ] ] ]
PositionableStream >> upToAll: xs [ | start i |
	start := position. i := self indexOfAll: xs from: start + 1.
	i = 0 ifTrue: [ ^ self upToEnd ].
	position := i + xs size - 1.
	^ collection copyFrom: start + 1 to: i - 1
]
PositionableStream >> indexOfAll: xs from: i [ ^ collection indexOfSubCollection: xs startingAt: i ]
PositionableStream >> match: xs [ | i | i := self indexOfAll: xs from: position + 1. i = 0 ifTrue: [ self setToEnd. ^ false ]. position := i + xs size - 1. ^ true ]
PositionableStream >> skipTo: x [ [ self atEnd ] whileFalse: [ self next = x ifTrue: [ ^ true ] ]. ^ false ]
PositionableStream >> skipWhile: aBlock [ [ self atEnd not and: [ aBlock value: self peek ] ] whileTrue: [ self next ] ]
PositionableStream >> takeWhile: aBlock [ ^ self species: [ :out | [ self atEnd not and: [ aBlock value: self peek ] ] whileTrue: [ out nextPut: self next ] ] ]
PositionableStream >> skipSeparators [ [ self atEnd ] whileFalse: [ self next isSeparator ifFalse: [ position := position - 1. ^ self ] ] ]
PositionableStream >> nextLine [ | line | self atEnd ifTrue: [ ^ nil ].
	line := self species: [ :out | | c | [ self atEnd or: [ c := self next. c = Character cr or: [ c = Character lf ] ] ] whileFalse: [ out nextPut: c ].
		c = Character cr ifTrue: [ self peekFor: Character lf ] ].
	^ line
]
PositionableStream >> upToEnd [ | r | r := collection copyFrom: position + 1 to: readLimit. position := readLimit. ^ r ]
PositionableStream >> next: n [ | r end |
	end := position + n min: readLimit.
	r := collection copyFrom: position + 1 to: end.
	position := end.
	^ r
]
PositionableStream >> next: n into: buffer startingAt: i [ | r | r := self next: n. buffer replaceFrom: i to: i + r size - 1 with: r startingAt: 1. ^ buffer ]

Class { #name : 'ReadStream', #superclass : 'PositionableStream', #category : 'Collections-Streams' }
ReadStream >> next [
	<rholang: 'match self { (_, o) => { for (@[coll, pos, lim ...rest], @el <- $state(o)) {
		if (pos >= lim) { $state(o)!([coll, pos, lim] ++ rest, el) | ret!(Nil) } else { match coll {
			String => { $state(o)!([coll, pos + 1, lim] ++ rest, el) | ret!(("Character", coll.slice(pos, pos + 1))) }
			_ => { $state(o)!([coll, pos + 1, lim] ++ rest, el) | $send("at:")!(coll, pos + 1, ctx, *ret) }
		} }
	} } }'>
]
ReadStream >> peek [
	<rholang: 'match self { (_, o) => { for (@[coll, pos, lim ..._], _ <<- $state(o)) {
		if (pos >= lim) { ret!(Nil) } else { match coll {
			String => { ret!(("Character", coll.slice(pos, pos + 1))) }
			_ => { $send("at:")!(coll, pos + 1, ctx, *ret) }
		} }
	} } }'>
]
ReadStream >> peekFor: x [
	<rholang: 'match (self, x) { ((_, o), ("Character", c)) => { for (@[coll, pos, lim ...rest], @el <- $state(o)) { match (coll, pos < lim) {
		(_, false) => { $state(o)!([coll, pos, lim] ++ rest, el) | ret!(false) }
		(String, _) => { match coll.slice(pos, pos + 1) == c {
			true => { $state(o)!([coll, pos + 1, lim] ++ rest, el) | ret!(true) }
			_ => { $state(o)!([coll, pos, lim] ++ rest, el) | ret!(false) }
		} }
		_ => { $state(o)!([coll, pos, lim] ++ rest, el) | $fail }
	} } } _ => { $fail } }'>
	self atEnd ifTrue: [ ^ false ]. self next = x ifTrue: [ ^ true ]. position := position - 1. ^ false
]
ReadStream >> readStream [ ^ self ]
ReadStream >> nextPut: x [ ^ self shouldNotImplement ]
ReadStream >> collectionSpecies [ ^ collection species ]

"A stream being written keeps what was written, a Rholang string or list, in its indexed part."
Class { #name : 'WriteStream', #superclass : 'PositionableStream', #instVars : [ 'writeLimit' ], #category : 'Collections-Streams' }
WriteStream class >> with: aCollection [ ^ (self on: aCollection copyEmpty) nextPutAll: aCollection; yourself ]
WriteStream >> on: aCollection [ collection := aCollection. position := 0. readLimit := 0. writeLimit := 0. self rawBuffer: (aCollection isString ifTrue: [ '' ] ifFalse: [ #() rawList ]) ]
WriteStream >> rawBuffer: xs [ <rholang: 'match self { (_, o) => { for (@iv, _ <- $state(o)) { $state(o)!(iv, xs) | ret!(self) } } }'> ]
WriteStream >> rawBuffer [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { ret!(el) } } }'> ]
WriteStream >> nextPut: x [
	<rholang: 'match (self, x) { ((_, o), _) => { for (@[c, pos, r, w ...rest], @el <- $state(o)) { match (el, x) {
		(String, ("Character", ch)) => { if (pos == w) { $state(o)!([c, pos + 1, r, w + 1] ++ rest, el ++ ch) | ret!(x) } else { $state(o)!([c, pos, r, w] ++ rest, el) | $fail } }
		([..._], _) => { if (pos == w) { $state(o)!([c, pos + 1, r, w + 1] ++ rest, el ++ [x]) | ret!(x) } else { $state(o)!([c, pos, r, w] ++ rest, el) | $fail } }
		_ => { $state(o)!([c, pos, r, w] ++ rest, el) | $fail }
	} } } }'>
	(collection isString and: [ x isCharacter not ]) ifTrue: [ ^ self error: 'only characters can be written on this stream' ].
	self rawWrite: (collection isString ifTrue: [ x asString ] ifFalse: [ { x } rawList ]).
	^ x
]
WriteStream >> nextPutAll: c [
	<rholang: 'match (self, c) { ((_, o), String) => { for (@[k, pos, r, w ...rest], @el <- $state(o)) { match el {
		String => { if (pos == w) { match pos + c.length() { n => { $state(o)!([k, n, r, n] ++ rest, el ++ c) | ret!(c) } } } else { $state(o)!([k, pos, r, w] ++ rest, el) | $fail } }
		_ => { $state(o)!([k, pos, r, w] ++ rest, el) | $fail }
	} } } _ => { $fail } }'>
	c isCollection ifFalse: [ ^ super nextPutAll: c ].
	self rawWrite: (collection isString ifTrue: [ c isString ifTrue: [ c asNativeString ] ifFalse: [ (String withAll: c) ] ] ifFalse: [ c rawList ]).
	^ c
]
WriteStream >> rawWrite: xs [
	<rholang: 'match self { (_, o) => { for (@[k, pos, r, w ...rest], @el <- $state(o)) { match pos + xs.length() { n => {
		if (n < w) { $state(o)!([k, n, r, w] ++ rest, el.slice(0, pos) ++ xs ++ el.slice(n, w)) } else { $state(o)!([k, n, r, n] ++ rest, el.slice(0, pos) ++ xs) } | ret!(self) } } } } }'>
]
WriteStream >> contents [ readLimit := readLimit max: position. ^ self rawFirst: position ]
WriteStream >> rawFirst: n [ | s |
	collection isString ifTrue: [ ^ collection isSymbol ifTrue: [ (self rawTake: n) asSymbol ] ifFalse: [ self rawTake: n ] ].
	s := collection species.
	^ s fromRaw: (self rawTake: n)
]
WriteStream >> rawTake: n [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { ret!(el.slice(0, n)) } } }'> ]
WriteStream >> next [ ^ self shouldNotImplement ]
WriteStream >> size [ ^ writeLimit ]
WriteStream >> position: n [ readLimit := readLimit max: writeLimit. (n >= 0 and: [ n <= writeLimit ]) ifTrue: [ position := n ] ifFalse: [ self positionError ] ]
WriteStream >> reset [ readLimit := writeLimit. position := 0 ]
WriteStream >> setToEnd [ position := writeLimit ]
WriteStream >> resetContents [ position := 0. readLimit := 0. writeLimit := 0. self rawBuffer: (self rawTake: 0) ]
WriteStream >> skip: n [ self position: ((position + n max: 0) min: writeLimit) ]
WriteStream >> isEmpty [ ^ writeLimit = 0 ]
WriteStream >> readStream [ ^ ReadStream on: self contents ]
WriteStream >> cr [ self nextPut: Character cr ]
WriteStream >> lf [ self nextPut: Character lf ]
WriteStream >> space [ self nextPutAll: ' ' ]
WriteStream >> ensureASpace [ (writeLimit > 0 and: [ self last isSeparator ]) ifFalse: [ self space ] ]
WriteStream >> last [ ^ (self rawFirst: position) last ]

Class { #name : 'ReadWriteStream', #superclass : 'WriteStream', #category : 'Collections-Streams' }
ReadWriteStream >> contents [ ^ self rawFirst: writeLimit ]
ReadWriteStream >> atEnd [ ^ position >= writeLimit ]
ReadWriteStream >> next [ | x | position >= writeLimit ifTrue: [ ^ nil ]. x := self contents at: position + 1. position := position + 1. ^ x ]
ReadWriteStream >> next: n [ | r end | end := position + n min: writeLimit. r := self contents copyFrom: position + 1 to: end. position := end. ^ r ]
ReadWriteStream >> upToEnd [ ^ self next: writeLimit - position ]

Class { #name : 'Generator', #superclass : 'Stream', #category : 'Collections-Streams' }
